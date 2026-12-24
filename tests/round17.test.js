'use strict';
/* 随心流 Flowin v2 · 后勤本地第十七轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 本轮只修功能地基与电脑/平板布局，不改颜色 / 模板：
 *  1 记录写盘配额失败自愈：裁剪最旧一半到 600 条、内存与存储同步并重试，不再每次写盘都失败
 *  2 中文输入法组合键保护：世界时钟回车添加、命令面板 Enter/方向键、全局 Esc/Tab、页面 Space 不再抢占输入法
 *  3 残缺备份导入提示如实：设置说明/确认文案改为只替换所带分片；toast 标出本次导入的分片
 *  4 平板双列心流侧栏：仅可见卡片为奇数时环境音卡整行，未计时模式 2 张卡不再留半行空洞
 *  5 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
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
const BASE = new Date(2026, 11, 23, 10, 0, 0, 0).getTime();

function createApp(preload, hash, startNow) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || ''), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0, rafs: new Map(), rafSeq: 0 };
  let fakeNow = startNow || BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafs.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.setNow = (ts) => { fakeNow = ts; };
  ctx.flushFrame = () => {
    const cbs = Array.from(ctx.rafs.values());
    ctx.rafs.clear();
    for (const cb of cbs) { try { cb(fakeNow); } catch (e) { pageErrors.push('raf: ' + e.message); } }
  };
  if (typeof preload === 'function') preload(window);
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) { try { F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  ctx.F = F; ctx.doc = window.document;
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  ctx.$$ = (sel) => Array.from(ctx.doc.querySelectorAll(sel));
  ctx.nav = (p) => F.router.navigate(p);
  return ctx;
}
function keyEvent(c, key, opts) {
  const ev = new c.window.KeyboardEvent('keydown', Object.assign({ key, bubbles: true, cancelable: true }, opts || {}));
  if (opts && opts.composing) {
    Object.defineProperty(ev, 'isComposing', { value: true });
    Object.defineProperty(ev, 'keyCode', { value: 229 });
  }
  return ev;
}

async function run() {
  /* 1. 记录写盘配额失败自愈（内存与存储同步裁剪到 600 条并重试） */
  {
    const c = createApp();
    const F = c.F;
    const recs = [];
    for (let i = 0; i < 1000; i++) recs.push({ ts: BASE - (i + 1) * 1000, mode: 0, minutes: 1, tag: '专注' });
    const origSet = F.storage.set;
    const calls = [];
    F.storage.set = function (name, val) {
      calls.push(name + ':' + (Array.isArray(val) ? val.length : 'x'));
      if (name === 'records' && Array.isArray(val) && val.length > 600) return false;
      return origSet.call(F.storage, name, val);
    };
    F.store.set('records', recs, { silent: true });
    F.store.flushOne('records');
    eq(calls.slice(0, 2), ['records:1000', 'records:600'], '1 首次写 1000 失败后自动以 600 条重试一次');
    ok(calls.slice(2).every((x) => x === 'records:600'), '1.0 裁剪后订阅回写仍为 600 条（不会退回全量）');
    eq(F.store.get('records').length, 600, '1.1 内存记录同步裁剪到 600 条');
    eq((F.storage.get('records') || []).length, 600, '1.2 存储落盘 600 条，与内存一致');
    eq(F.store.get('records')[0].ts, BASE - 1000, '1.3 保留最新记录（ts 倒序队首）');
    eq(F.store.get('records')[599].ts, BASE - 600000, '1.4 保留最新 600 条，裁掉更旧记录');
    calls.length = 0;
    F.store.set('records', recs.slice(0, 10), { silent: true });
    F.store.flushOne('records');
    eq(calls, ['records:10'], '1.5 记录数 ≤600 写失败时不重复裁剪重试');
    F.storage.set = origSet;
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 中文输入法组合键保护 */
  {
    // 2a 命令面板：组合态 Enter 不执行跳转；正常 Enter 正常跳转
    const c = createApp(undefined, '#/focus');
    const F = c.F;
    F.ui.palette();
    const input = c.$('#paletteInput');
    ok(!!input, '2a 命令面板输入框存在');
    input.value = '设置';
    input.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    input.dispatchEvent(keyEvent(c, 'Enter', { composing: true }));
    eq(F.ui.modalCount(), 1, '2a.1 输入法组合态 Enter 不触发命令面板执行');
    ok(c.window.location.hash.indexOf('settings') < 0, '2a.2 组合态 Enter 不误跳设置页');
    input.dispatchEvent(keyEvent(c, 'Enter'));
    eq(F.ui.modalCount(), 0, '2a.3 正常 Enter 关闭命令面板');
    ok(c.window.location.hash.indexOf('settings') >= 0, '2a.4 正常 Enter 跳转到设置页');
    ok(c.pageErrors.length === 0, '2a 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 2b 全局 Esc：组合态不关弹层，正常 Esc 关闭
    const c = createApp();
    const F = c.F;
    F.ui.modal({ title: 'IME 测试', content: '<p>ok</p>' });
    eq(F.ui.modalCount(), 1, '2b 弹层已打开');
    c.doc.body.dispatchEvent(keyEvent(c, 'Escape', { composing: true }));
    eq(F.ui.modalCount(), 1, '2b.1 输入法组合态 Esc 不关闭弹层');
    c.doc.body.dispatchEvent(keyEvent(c, 'Escape'));
    eq(F.ui.modalCount(), 0, '2b.2 正常 Esc 关闭弹层');
    ok(c.pageErrors.length === 0, '2b 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 2c 世界时钟搜索：组合态 Enter 不误添加城市；正常 Enter 添加首个匹配
    const c = createApp(undefined, '#/clock/world');
    const F = c.F;
    const before = F.store.get('cities').length;
    c.$('[data-act="add-city"]').click();
    const input = c.$('#citySearch');
    ok(!!input, '2c 添加城市搜索框存在');
    input.value = 'dongjing';
    input.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    const targetName = c.$('#cityResults .city-row:not(.added)').getAttribute('data-name');
    input.dispatchEvent(keyEvent(c, 'Enter', { composing: true }));
    eq(F.store.get('cities').length, before, '2c.1 输入法组合态 Enter 不误添加城市');
    ok(!!c.$('#citySearch'), '2c.2 组合态 Enter 搜索框仍在弹层内');
    input.dispatchEvent(keyEvent(c, 'Enter'));
    eq(F.store.get('cities').length, before + 1, '2c.3 正常 Enter 添加 1 个城市');
    eq(F.store.get('cities')[before].name, targetName, '2c.4 添加的是首个未添加匹配城市');
    eq(c.$('#citySearch'), null, '2c.5 添加成功后弹层关闭');
    ok(c.pageErrors.length === 0, '2c 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 2d 心流页 Space 快捷键：组合态不误起跑；正常 Space 开始
    const c = createApp(undefined, '#/focus');
    const F = c.F;
    const btn = c.$('#btnFlowToggle');
    eq(btn.textContent, '开始', '2d 心流初始为「开始」');
    const e1 = keyEvent(c, ' ', { composing: true });
    c.doc.body.dispatchEvent(e1);
    eq(F.pages.focus._rt.running, false, '2d.1 输入法组合态 Space 不触发起跑');
    eq(btn.textContent, '开始', '2d.2 按钮仍为「开始」');
    const e2 = keyEvent(c, ' ');
    c.doc.body.dispatchEvent(e2);
    eq(e2.defaultPrevented, true, '2d.3 正常 Space 被页面快捷键接管');
    eq(btn.textContent, '暂停', '2d.4 正常 Space 起跑');
    ok(c.pageErrors.length === 0, '2d 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 残缺备份导入提示如实 + backup.importData 返回 applied */
  {
    const c = createApp(undefined, '#/settings');
    const F = c.F;
    const r1 = F.backup.importData({ app: 'Flowin', schema: F.DATA.schema, data: { settings: F.store.get('settings') } });
    eq(r1.ok, true, '3 仅 settings 备份导入成功');
    eq(r1.applied, ['settings'], '3.1 返回 applied 只含 settings');
    const r2 = F.backup.importData(F.backup.exportData());
    eq(r2.ok, true, '3.2 全量备份导入成功');
    eq(r2.applied, ['settings', 'records', 'cities', 'mainCityId', 'alarms', 'snooze', 'timers'], '3.3 全量备份 applied 列出 7 个分片');
    const src = fs.readFileSync(path.join(ROOT, 'js/pages/settings.js'), 'utf8');
    ok(src.indexOf('导入会整体覆盖当前数据') < 0, '3.4 不再写「导入会整体覆盖当前数据」');
    ok(src.indexOf('导入只替换备份中包含的分片，未包含的分片保持当前数据') >= 0, '3.5 设置页说明如实描述只替换所带分片');
    ok(src.indexOf('未包含的分片保持当前数据。确定继续？') >= 0, '3.6 导入确认文案如实');
    // 残缺备份 toast 标出「仅导入：设置」；全量备份保持原计数提示
    const toasts = [];
    F.ui.confirm = () => Promise.resolve(true);
    F.ui.toast = (msg) => { toasts.push(String(msg)); };
    F.pages.settings._activeImport(JSON.stringify({ app: 'Flowin', schema: F.DATA.schema, data: { settings: {} } }));
    await Promise.resolve(); await Promise.resolve();
    ok(toasts.some((t) => t.indexOf('仅导入：设置') >= 0), '3.7 残缺备份导入 toast 标明仅导入分片: ' + toasts.join('|'));
    toasts.length = 0;
    F.pages.settings._activeImport(JSON.stringify(F.backup.exportData()));
    await Promise.resolve(); await Promise.resolve();
    ok(toasts.some((t) => t.indexOf('仅导入') < 0 && t.indexOf('已导入备份：') >= 0), '3.8 全量备份 toast 不显示「仅导入」: ' + toasts.join('|'));
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 平板双列心流侧栏：奇数可见卡片（3）才整行，未计时模式 2 张卡不留半行空洞 */
  {
    const c = createApp(undefined, '#/focus');
    const aside = c.$('#focusSide');
    ok(!!aside, '4 心流侧栏 id=focusSide 存在');
    const vis = () => Array.from(aside.querySelectorAll('.side-card')).filter((x) => !x.classList.contains('hidden')).length;
    eq(vis(), 3, '4.1 专注模式可见 3 张侧栏卡');
    eq(aside.classList.contains('side-ambient-wide'), true, '4.2 3 张卡为奇数 → 环境音卡整行');
    c.$('[data-mode="1"]').click();
    eq(vis(), 2, '4.3 深呼吸模式可见 2 张侧栏卡');
    eq(aside.classList.contains('side-ambient-wide'), false, '4.4 2 张卡为偶数 → 不再整行留空洞');
    c.$('[data-mode="5"]').click();
    eq(vis(), 2, '4.5 情绪模式可见 2 张侧栏卡');
    eq(aside.classList.contains('side-ambient-wide'), false, '4.6 情绪模式同样不整行');
    c.$('[data-mode="2"]').click();
    eq(vis(), 3, '4.7 休息模式可见 3 张侧栏卡');
    eq(aside.classList.contains('side-ambient-wide'), true, '4.8 计时模式恢复环境音整行');
    const pages = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    ok(/@media \(max-width: 819px\) \{[\s\S]*?\.focus-side\.side-ambient-wide > \.side-card:last-child \{ grid-column: 1 \/ -1; \}/.test(pages), '4.9 CSS 仅对 side-ambient-wide 应用整行规则');
    ok(pages.indexOf('.focus-side > .side-card:last-child') < 0, '4.10 无条件的 last-child 整行旧规则已移除');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '5 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.9.3') < 0, '5 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '5 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '5 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '5 offline-manifest 资源数量 >= 40');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n后勤本地第十七轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run().catch((e) => { console.error(e); process.exit(1); });