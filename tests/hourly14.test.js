'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #14（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 备份：只含 mainCityId / snooze 分片的合法部分备份不再被校验拒绝（与“导入只替换包含的分片”文案一致）
 * 2 世界时钟：添加城市搜索无结果按 Enter 有明确 toast，不再静默
 * 3 叶片时钟：视觉翻页卡片 aria-hidden，新增读屏专用 timer 语义（完整时分秒 + 日期 + 星期），aria-live=off 不刷屏
 * 4 命令面板：10 项图标从 Unicode 字符改为统一线性 SVG，和底栏/顶栏一致，避免缺字方框
 * 5 复制兜底：fallbackCopy 聚焦临时 textarea 后恢复原焦点，键盘/读屏不落回 body
 * 6 文案：设置-关于快捷键改为「心流 / 秒表：开始或暂停」，不再让计时器/闹钟页误以为 Space 可用
 * 7 读屏：心流时间 / 秒表用时补 role=timer、aria-live=off、aria-label；心流按计时/正计时动态标注
 * 8 旧版单次闹钟无 date：首次响铃锚定当天日期并写回，忽略后次日不再每天重复响，过期标 missed
 * 9 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPTS = [];
HTML.replace(/<script\s+src="([^"]+)"/g, function (_m, src) { SCRIPTS.push(src.split('?')[0]); return _m; });

let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; return; } fail++; console.log('  ✗ ' + m); }
function eq(a, e, m) { if (JSON.stringify(a) === JSON.stringify(e)) { pass++; return; } fail++; console.log('  ✗ ' + m + ' => 期望 ' + JSON.stringify(e) + '，实际 ' + JSON.stringify(a)); }
const BASE = new Date(2026, 11, 24, 10, 0, 0, 0).getTime();
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function lastToast(c) { const els = c.$$('#toasts .toast'); return els.length ? els[els.length - 1].textContent : ''; }

function createApp(hash, setup, baseTs) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0, rafs: new Map(), rafSeq: 0 };
  let fakeNow = baseTs || BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafs.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.runIntervals = (ms) => { for (const it of Array.from(ctx.intervals.values())) if (it.ms === ms) it.fn(); };
  ctx.flushRaf = () => { const list = Array.from(ctx.rafs.values()); ctx.rafs.clear(); list.forEach((fn) => fn(fakeNow)); };
  if (typeof setup === 'function') setup(window);
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) { try { F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  ctx.F = F; ctx.doc = window.document;
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  ctx.$$ = (sel) => Array.from(ctx.doc.querySelectorAll(sel));
  return ctx;
}
const put = (w, k, v) => w.localStorage.setItem('flowin.v2.' + k, JSON.stringify(v));

async function run() {
  /* 1. 备份校验：仅 mainCityId / 仅 snooze 不再被拒，空对象仍拒绝 */
  {
    const c = createApp('#/settings');
    const F = c.F, B = F.backup;
    const v1 = B.validate({ app: 'Flowin', schema: F.DATA.schema, data: { mainCityId: F.store.get('mainCityId') } });
    eq(v1.ok, true, '1 仅含 mainCityId 的备份通过校验');
    const v2 = B.validate({ app: 'Flowin', schema: F.DATA.schema, data: { snooze: [] } });
    eq(v2.ok, true, '1 仅含 snooze 的备份通过校验');
    const v3 = B.validate({ app: 'Flowin', schema: F.DATA.schema, data: {} });
    eq(v3.ok, false, '1 空 data 备份仍被拒绝');
    const r = B.importText(JSON.stringify({ app: 'Flowin', schema: F.DATA.schema, data: { snooze: [] } }));
    eq(r.ok, true, '1 仅含 snooze 的备份可导入');
    ok(r.applied.indexOf('snooze') >= 0, '1 导入结果 applied 列出 snooze');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 世界时钟：搜索无匹配按 Enter 给出 toast 而不是静默 */
  {
    const c = createApp('#/clock/world');
    c.$('[data-act="add-city"]').click();
    const inp = c.$('#citySearch');
    inp.value = '火星';
    inp.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    const host = c.$('#cityResults');
    ok(host && host.textContent.indexOf('没有匹配的城市') >= 0, '2 无匹配时列表显示空提示');
    inp.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const toast = lastToast(c);
    ok(toast.indexOf('没有匹配的城市') >= 0, '2 无匹配按 Enter 弹出「没有匹配的城市」toast: ' + toast);
    ok(!!c.$('#citySearch'), '2 无匹配按 Enter 后弹层保持打开可改关键词');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 叶片时钟：视觉卡片隐藏、读屏专用 timer 完整语义、每秒更新且不 aria-live 刷屏 */
  {
    const c = createApp('#/flip');
    const FC = c.F;
    eq(c.$('#flipClock').getAttribute('aria-hidden'), 'true', '3 视觉翻页时钟 aria-hidden=true');
    eq(c.$('.flip-sub').getAttribute('aria-hidden'), 'true', '3 视觉星期/日期行 aria-hidden=true');
    const a = c.$('#flipA11y');
    ok(!!a, '3 存在读屏专用 #flipA11y');
    eq(a.getAttribute('role'), 'timer', '3 读屏时间节点 role=timer');
    eq(a.getAttribute('aria-live'), 'off', '3 读屏时间节点 aria-live=off 避免每秒播报');
    const t0 = a.textContent;
    ok(t0.indexOf('当前时间 10 时 00 分 00 秒') >= 0, '3 初始完整读屏时间: ' + t0);
    ok(t0.indexOf('2026') >= 0 && t0.indexOf('12 月 24 日') >= 0 && t0.indexOf('星期四') >= 0, '3 初始读屏含完整日期与星期: ' + t0);
    c.advance(1000);
    c.runIntervals(200);
    const t1 = c.$('#flipA11y').textContent;
    ok(t1.indexOf('当前时间 10 时 00 分 01 秒') >= 0, '3 1 秒后读屏时间更新为 10 时 00 分 01 秒: ' + t1);
    ok(t1 !== t0, '3 读屏文本随时间变化');
    eq(FC.util.fmt.dateCN(new Date(BASE)), '2026 年 12 月 24 日', '3 日期格式正常（基准日）');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 命令面板：10 项图标全部统一线性 SVG，无 Unicode 占位字符 */
  {
    const c = createApp('#/focus');
    c.F.ui.palette();
    const icos = c.$$('.palette-ico');
    eq(icos.length, 10, '4 命令面板 10 个图标');
    ok(icos.every((x) => x.querySelectorAll('svg').length === 1), '4 每个图标恰含 1 个 SVG');
    ok(icos.every((x) => x.textContent.trim() === ''), '4 图标内不再包含 Unicode 文字字符');
    ok(icos.every((x) => x.querySelector('svg').classList.contains('ico-svg')), '4 SVG 使用统一 .ico-svg 类');
    ok(icos.every((x) => x.getAttribute('aria-hidden') === 'true'), '4 图标对读屏隐藏，标签文本仍可读');
    eq(c.$$('.palette-item .palette-label').length, 10, '4 10 项标签文本完整');
    const inp = c.$('#paletteInput');
    inp.value = '叶片';
    inp.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(c.$$('#paletteList .palette-item').length, 1, '4 搜索过滤仍正常（叶片 1 项）');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 复制兜底：临时 textarea 获得焦点后移除，焦点归还触发按钮 */
  {
    const c = createApp('#/settings');
    Object.defineProperty(c.window.navigator, 'clipboard', { value: undefined, configurable: true });
    c.doc.execCommand = () => true;
    const oldSelect = c.window.HTMLTextAreaElement.prototype.select;
    c.window.HTMLTextAreaElement.prototype.select = function () { this.focus(); };
    const btn = c.$('#btnExport');
    ok(!!btn, '5 设置页存在导出按钮');
    btn.focus();
    let got = false;
    try { got = await c.F.util.copyText('hello'); } finally { c.window.HTMLTextAreaElement.prototype.select = oldSelect; }
    eq(got, true, '5 fallback 复制返回成功');
    eq(c.doc.activeElement, btn, '5 复制兜底后焦点回到触发按钮 #btnExport');
    eq(c.$$('textarea').length, 0, '5 临时 textarea 已从 DOM 移除');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 关于页快捷键文案：明确只适用于心流/秒表，不误导其它页面 */
  {
    const c = createApp('#/settings');
    const about = c.$$('.set-card').find((s) => s.querySelector('.section-title') && s.querySelector('.section-title').textContent === '关于');
    ok(!!about, '6 设置页存在「关于」卡片');
    const txt = about ? about.textContent : '';
    ok(txt.indexOf('心流 / 秒表：开始或暂停') >= 0, '6 关于页快捷键盘写明心流 / 秒表：开始或暂停');
    ok(txt.indexOf('开始 / 暂停Space') < 0 && txt.indexOf('开始 / 暂停 Space') < 0, '6 不再出现泛化的「开始 / 暂停 Space」');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 时间显示读屏语义：心流 role=timer + 动态剩余/已用标签；秒表 role=timer + 用时标签 */
  {
    const c = createApp('#/focus');
    const ft = c.$('#flowTime');
    eq(ft.getAttribute('role'), 'timer', '7 心流时间 role=timer');
    eq(ft.getAttribute('aria-live'), 'off', '7 心流时间 aria-live=off');
    eq(ft.getAttribute('aria-label'), '心流剩余时间', '7 计时模式心流标签=心流剩余时间');
    const m5 = c.$('#focusModes [data-mode="5"]');
    m5.click();
    c.flushRaf();
    eq(c.$('#flowTime').getAttribute('aria-label'), '心流已用时间', '7 切到非计时模式后心流标签=心流已用时间');
    eq(c.pageErrors.length, 0, '7 心流无页面错误 ' + c.pageErrors.join('|'));

    const c2 = createApp('#/clock/stopwatch');
    const sw = c2.$('#swTime');
    eq(sw.getAttribute('role'), 'timer', '7 秒表时间 role=timer');
    eq(sw.getAttribute('aria-live'), 'off', '7 秒表时间 aria-live=off');
    eq(sw.getAttribute('aria-label'), '秒表用时', '7 秒表时间 aria-label=秒表用时');
    eq(c2.pageErrors.length, 0, '7 秒表无页面错误 ' + c2.pageErrors.join('|'));
  }

  /* 8. 旧版单次闹钟无 date：首次响铃写回日期；忽略后次日不重复响、过期标 missed */
  {
    const day1 = new Date(2026, 11, 24, 7, 0, 5).getTime();
    const c = createApp('#/clock/alarm', (w) => put(w, 'alarms', [
      { id: 1, hour: 7, minute: 0, enabled: true, repeatMode: 0, repeatDays: [], label: '旧单次', date: '', missed: false }
    ]), day1);
    eq(c.F.store.get('alarms')[0].date, '', '8 旧数据初始 date 为空');
    c.runIntervals(1000);
    eq(c.$$('#alarmRingOverlay').length, 1, '8 day1 07:00 旧单次闹钟到点响铃');
    const a1 = c.F.store.get('alarms')[0];
    eq(a1.date, '2026-12-24', '8 响铃时把单次日期锚定为当天 2026-12-24');
    eq(a1.enabled, true, '8 响铃中 enabled 仍为 true');
    eq(c.pageErrors.length, 0, '8 day1 无页面错误 ' + c.pageErrors.join('|'));

    const saved = {};
    for (let i = 0; i < c.window.localStorage.length; i++) {
      const k = c.window.localStorage.key(i);
      saved[k] = c.window.localStorage.getItem(k);
    }
    const day2 = new Date(2026, 11, 25, 7, 0, 5).getTime();
    const c2 = createApp('#/clock/alarm', (w) => { for (const k in saved) w.localStorage.setItem(k, saved[k]); }, day2);
    c2.runIntervals(1000);
    eq(c2.$$('#alarmRingOverlay').length, 0, '8 day2 07:00 同一旧单次闹钟不再重复响');
    const a2 = c2.F.store.get('alarms')[0];
    eq(a2.date, '2026-12-24', '8 day2 date 仍锚定 2026-12-24 不被改写');
    eq(a2.enabled, false, '8 过期单次闹钟被自动关闭');
    eq(a2.missed, true, '8 忽略后的过期单次标 missed=true');
    eq(c2.pageErrors.length, 0, '8 day2 无页面错误 ' + c2.pageErrors.join('|'));
  }

  /* 9. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const config = fs.readFileSync(path.join(ROOT, 'js/data/config.js'), 'utf8');
    ok(/F\.VERSION\s*=\s*'2\.6\.9\.14\.9\.1\.1\.1\.2'/.test(config), '9 config 版本 2.6.9.14.9.1.1.1.2');
    const refs = (HTML.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length;
    eq(refs, 35, '9 index.html 35 处资源版本均为 2.6.9.14.9.1.1.1.2');
    ok(!/\?v=2\.6\.9\.10/.test(HTML), '9 index 无旧版本 2.6.9.10 引用');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(/flowin-v2\.6\.9\.14\.9\.1\.1\.1\.2/.test(sw), '9 sw 缓存版本 2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '9 离线清单版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '9 离线清单 40 个资源');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(/2\.6\.9\.14\.9\.1\.1\.1\.2/.test(readme), '9 README 同步版本号');
  }

  console.log((fail === 0 ? 'PASS ' : 'FAIL ') + 'hourly14: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });