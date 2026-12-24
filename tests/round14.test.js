'use strict';
/* 随心流 Flowin v2 · 后勤第十四轮独立复检（云主机网页端，v2.6.7 → v2.6.9.14.9.1.1.1.2；与并行 round12_logistics 同版互补）
 * 每条都先在 v2.6.7 代码上跑探针复现「修复前必败」（/tmp/probe14.js → /tmp/probe14.before.json），再对最终合流的 v2.6.9.14.9.1.1.1.2 实现固化：
 *  1 环境音音量拖到 0 不再被 `|| 0.5` 回弹到 50（设置回填 / input 事件 / 重进页面都守住 0）
 *  2 心流完成后切模式不再弹「还有进度…会清零」确认（暂停中 / 运行中仍拦，防误清进度）
 *  3 刷新 / 崩溃恢复为运行中的心流重新申请屏幕常亮（暂停 / 已完成恢复不申请）
 *  4 心流页挂着跨午夜：头部「今日心流」等按新自然日重算
 *  5 专注分析页挂着跨午夜：今日 / 本周 / 连续自动重算（15s 日键检查，卸载清定时器）
 *  6 计时器响铃快照只剩 pending 时提升队首恢复响铃，不再整份丢弃清 key
 *  7 世界时钟添加城市：回车添加首个未添加的匹配城市；空查询回车不误加；已添加城市回车不重复加；普通按键不触发
 *  8 版本 2.6.9.14.9.1.1.1.2 与资源清单一致；断点与脚本数量口径不变
 * 运行：NODE_PATH=<jsdom 所在 node_modules> node tests/round14.test.js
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
const DAY = 86400000;

function createApp(preload, hash) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || ''), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0, rafCb: null };
  let fakeNow = BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { ctx.rafCb = cb; return 1; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.setNow = (ts) => { fakeNow = ts; };
  ctx.runIntervals = (ms) => { for (const it of Array.from(ctx.intervals.values())) if (it.ms === ms) it.fn(); };
  ctx.flushRaf = () => { const cb = ctx.rafCb; ctx.rafCb = null; if (cb) cb(fakeNow); };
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
const wait = () => new Promise((r) => setTimeout(r, 0));
const put = (w, k, v) => w.localStorage.setItem('flowin.v2.' + k, JSON.stringify(v));

async function run() {
  /* 1. 环境音音量 0 不被回弹（旧实现 `(s.soundVolume || 0.5)` 把 0 当缺省） */
  {
    const c = createApp((w) => put(w, 'settings', { soundVolume: 0 }), '#/focus');
    eq(c.$('#ambVol').value, '0', '1 存档 soundVolume=0 → 滑块显示 0（不再回弹 50）');
    eq(c.F.store.get('settings').soundVolume, 0, '1 store 音量仍为 0');
  }
  {
    const c = createApp(null, '#/focus');
    const inp = c.$('#ambVol');
    eq(inp.value, '50', '1 默认音量滑块 50');
    inp.value = '35';
    inp.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(c.F.store.get('settings').soundVolume, 0.35, '1 拖到 35 → store 0.35');
    eq(c.$('#ambVol').value, '35', '1 拖到 35 后回填仍 35');
    inp.value = '0';
    inp.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(c.F.store.get('settings').soundVolume, 0, '1 拖到 0 → store 0');
    eq(c.$('#ambVol').value, '0', '1 拖到 0 后设置回填不回弹（旧实现变 50）');
    c.F.store.update('settings', (s) => Object.assign({}, s, { showSecond: false }));
    eq(c.$('#ambVol').value, '0', '1 改其它设置触发回填，滑块仍 0');
    c.nav('settings'); c.nav('focus');
    eq(c.$('#ambVol').value, '0', '1 离开再回心流页，滑块仍 0');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 完成后切模式不弹确认；暂停中 / 运行中仍弹确认 */
  {
    const c = createApp((w) => put(w, 'settings', { focusMin: 1, restMin: 1, sleepMin: 1, soundEnabled: false }), '#/focus');
    const F = c.F, FOCUS = F.pages.focus;
    c.$('#btnFlowToggle').click();
    c.runIntervals(250);
    c.advance(60000);
    c.runIntervals(250);
    c.flushRaf();
    eq(FOCUS._rt.running, false, '2 专注 1 分钟完成');
    eq(F.store.get('records').length, 1, '2 完成后记录已入库');
    ok(!FOCUS._hasActiveProgress(), '2 完成后无未完成进度');
    c.$('[data-mode="2"]').click();
    await wait();
    ok(!c.$('#modalRoot [data-act="ok"]'), '2 完成后切模式不再弹确认（旧实现弹「还有进度…会清零」）');
    eq(FOCUS._rt.mode, 2, '2 直接切到休息模式');
    eq(FOCUS._rt.tag, '休息', '2 休息模式默认标签「休息」');
    eq(F.store.get('records').length, 1, '2 切模式不动已完成记录');

    // 守门：暂停中仍有未完成进度 → 仍要弹确认
    c.$('#btnFlowToggle').click(); c.runIntervals(250);
    c.advance(10000); c.runIntervals(250);
    c.$('#btnFlowToggle').click(); // 暂停
    ok(FOCUS._hasActiveProgress(), '2 暂停中仍有进度');
    c.$('[data-mode="4"]').click();
    await wait();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '2 暂停中切模式仍弹确认（不悄悄清进度）');
    eq(FOCUS._rt.mode, 2, '2 未确认前模式不变');
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(FOCUS._rt.mode, 4, '2 确认后切到睡眠');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 刷新恢复运行中的心流 → 重新申请屏幕常亮 */
  {
    const c = createApp((w) => {
      const st = {
        released: false, listeners: [],
        addEventListener(type, fn) { if (type === 'release') this.listeners.push(fn); },
        release() { if (this.released) return; this.released = true; this.listeners.slice().forEach((fn) => fn()); }
      };
      const requests = [];
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: function () { requests.push(st); return Promise.resolve(st); } } });
      w.__wakeTest = { st, requests };
      put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 10000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 5000 });
    }, '#/focus');
    await wait();
    const F = c.F, W = c.window.__wakeTest;
    eq(F.pages.focus._rt.running, true, '3 恢复为运行中');
    ok(F.wake.active('focus'), '3 恢复后持有 focus 常亮（旧实现 owners=[]）');
    eq(W.requests.length, 1, '3 重新向系统申请 1 次屏幕锁');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 暂停态恢复：不该申请常亮
    const c = createApp((w) => {
      const requests = [];
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: function () { requests.push(1); return Promise.reject(new Error('no')); } } });
      w.__wakeReq = requests;
      put(w, 'focusSession', { mode: 0, running: false, elapsedMs: 10000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 5000 });
    }, '#/focus');
    await wait();
    eq(c.F.pages.focus._rt.running, false, '3 暂停态恢复仍为暂停');
    eq(c.window.__wakeReq.length, 0, '3 暂停态恢复不申请常亮');
    ok(!c.F.wake.active('focus'), '3 暂停态无 focus 常亮持有');
  }
  {
    // 离开期间已到点（补记完成）：恢复成已完成，不该申请常亮
    const c = createApp((w) => {
      const requests = [];
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: function () { requests.push(1); return Promise.resolve({ release() {} }); } } });
      w.__wakeReq = requests;
      put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 10000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 1000000 });
    }, '#/focus');
    await wait();
    eq(c.F.pages.focus._rt.running, false, '3 离开期间到点 → 恢复为已完成');
    eq(c.window.__wakeReq.length, 0, '3 已完成恢复不申请常亮');
  }

  /* 4. 心流页挂着跨午夜 → 头部按新自然日重算 */
  {
    const c = createApp((w) => put(w, 'records', [{ ts: BASE - 3600000, mode: 0, minutes: 25, tag: '专注' }]), '#/focus');
    const F = c.F, FOCUS = F.pages.focus;
    eq(c.$('#fTodayMin').textContent, '25', '4 当天：今日心流 25 分钟');
    c.flushRaf();
    eq(c.$('#fTodayMin').textContent, '25', '4 同日 flushRaf 不改变今日心流');
    c.flushRaf();
    eq(c.$('#fTodayMin').textContent, '25', '4 同日多次 flushRaf 仍不误改今日心流');
    c.advance(DAY); // 12-24 10:00
    c.flushRaf();
    eq(c.$('#fTodayMin').textContent, '0', '4 跨午夜：今日心流归 0（旧实现仍 25）');
    eq(c.$('#fStreak').textContent, '连续 1 天', '4 跨午夜：昨日记录仍保住连续 1 天（宽容口径）');
    c.flushRaf();
    eq(c.$('#fTodayMin').textContent, '0', '4 新的一天内再 flushRaf 不再重绘、数值稳定');
    // 新的一天完成一次 → 正常累加
    c.$('#btnFlowToggle').click();
    c.runIntervals(250);
    c.advance(25 * 60000);
    c.runIntervals(250);
    c.flushRaf();
    eq(c.$('#fTodayMin').textContent, '25', '4 新的一天完成 25 分钟 → 今日 25');
    eq(c.$('#fStreak').textContent, '连续 2 天', '4 新的一天完成 → 连续 2 天');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 专注分析页挂着跨午夜 → 自动重算 */
  {
    const c = createApp((w) => put(w, 'records', [{ ts: BASE - 3600000, mode: 0, minutes: 25, tag: '专注' }]), '#/analytics');
    eq(c.$('.stat-num').textContent, '25 分钟', '5 当天：今日心流 25 分钟');
    c.runIntervals(15000);
    eq(c.$('.stat-num').textContent, '25 分钟', '5 同日 15s 检查不重绘（数值不变）');
    c.advance(DAY);
    c.runIntervals(15000);
    eq(c.$('.stat-num').textContent, '0 分钟', '5 跨午夜：今日心流 0 分钟（旧实现仍 25）');
    ok(c.$('#app').textContent.indexOf('昨日') < 0, '5 跨午夜无脏文案');
    c.nav('settings');
    ok(!Array.from(c.intervals.values()).some((it) => it.ms === 15000), '5 离开分析页后 15s 定时器已清');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 计时器响铃快照只剩 pending → 提升队首恢复响铃 */
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: null, pending: [{ id: 1, totalSec: 60 }], savedAt: BASE - 2000 }), '#/clock/timer');
    await wait();
    const T = c.F.pages.timer._test;
    ok(!!c.$('#timerRingOverlay'), '6 只剩 pending 的存档 → 恢复响铃浮层（旧实现丢弃）');
    ok(c.$('#timerRingOverlay') && c.$('#timerRingOverlay').textContent.indexOf('计时结束') >= 0, '6 浮层文案为「计时结束」');
    eq(T.ringing(), { id: 1, totalSec: 60 }, '6 队首提升为当前响铃');
    eq(T.pending(), [], '6 队列清空');
    ok(c.window.localStorage.getItem('flowin.v2.timerRing') !== null, '6 响铃 key 未被误删');
    T.stopRinging();
    ok(!c.$('#timerRingOverlay'), '6 点停止后浮层关闭');
    ok(c.window.localStorage.getItem('flowin.v2.timerRing') === null, '6 停止后存档清理');
    ok(c.pageErrors.length === 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // ringing 正常 + pending 有货：维持原语义（ringing 为主，pending 排队）
    const c = createApp((w) => put(w, 'timerRing', {
      ringing: { id: 2, totalSec: 120 }, pending: [{ id: 3, totalSec: 60 }], savedAt: BASE - 2000
    }), '#/clock/timer');
    await wait();
    const T = c.F.pages.timer._test;
    eq(T.ringing(), { id: 2, totalSec: 120 }, '6 ringing+pending：当前响铃保持原项');
    eq(T.pending(), [{ id: 3, totalSec: 60 }], '6 ringing+pending：队列保持');
  }
  {
    // 只剩非法 pending：仍是坏存档 → 不弹、清 key
    const c = createApp((w) => put(w, 'timerRing', { ringing: null, pending: [{ id: 'x' }, null], savedAt: BASE - 2000 }), '#/clock/timer');
    await wait();
    ok(!c.$('#timerRingOverlay'), '6 非法 pending：不恢复浮层');
    ok(c.window.localStorage.getItem('flowin.v2.timerRing') === null, '6 非法 pending：清掉坏 key');
    eq(c.F.pages.timer._test.ringing(), null, '6 非法 pending：ringing 为空');
  }

  /* 7. 世界时钟添加城市：回车行为（电脑 / 2in1 键盘流） */
  {
    const c = createApp(null, '#/clock/world');
    const cityCount = () => (c.F.store.get('cities') || []).length;
    const base = cityCount(); // 默认已有 北京 / 伦敦 / 巴黎
    eq(base, 3, '7 默认 3 个城市');

    // 空查询回车：不误加任何城市，弹层不关
    c.$('#btnAddCity').click();
    await wait();
    let inp = c.$('#citySearch');
    inp.value = '';
    inp.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait();
    eq(cityCount(), base, '7 空查询回车不加任何城市');
    ok(!!c.$('#citySearch'), '7 空查询回车后弹层仍开着');

    // 普通按键不触发添加
    inp.value = '札幌';
    inp.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    inp.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
    await wait();
    eq(cityCount(), base, '7 普通按键不触发添加');

    // 多匹配回车：添加列表中首个未添加城市（东京，按分组键排序排最前）
    inp.value = '日本';
    inp.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    const multi = c.doc.querySelectorAll('#cityResults .city-row').length;
    ok(multi > 1, '7 查询「日本」命中多城 ' + multi);
    inp.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait();
    eq(cityCount(), base + 1, '7 回车即添加首个匹配城市（旧实现回车无反应）');
    const tokyo = (c.F.store.get('cities') || [])[cityCount() - 1];
    eq(tokyo && tokyo.name, '东京', '7 添加的是分组排首位的东京');
    eq(tokyo && tokyo.offset, 9, '7 东京偏移 +9');
    ok(!c.$('#citySearch'), '7 添加成功后弹层关闭');

    // 已添加过的城市再次回车：没有未添加项可点 → 不重复加，弹层不关
    c.$('#btnAddCity').click();
    await wait();
    inp = c.$('#citySearch');
    inp.value = '东京';
    inp.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(c.doc.querySelectorAll('#cityResults .city-row').length, 1, '7 再次查询「东京」仍唯一（带已添加标记）');
    ok(c.$('#cityResults .city-row').classList.contains('added'), '7 已添加城市行带 added 标记');
    inp.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait();
    eq(cityCount(), base + 1, '7 已添加城市回车不重复加');
    ok(!!c.$('#citySearch'), '7 已添加城市回车后弹层仍开着');

    // 换一个未添加城市回车 → 正常添加并关弹层
    inp.value = '大阪';
    inp.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    inp.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait();
    eq(cityCount(), base + 2, '7 回车添加第二个城市大阪');
    ok(!c.$('#citySearch'), '7 第二个城市添加后弹层关闭');
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 8. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致；断点与脚本数量口径不变 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '8 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.7') < 0, '8 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '8 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '8 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '8 offline-manifest 资源数量 >= 40');
    eq((HTML.match(/<script\s+src=/g) || []).length, 30, '8 index.html 外部脚本 30 个');
    const layout = fs.readFileSync(path.join(ROOT, 'css/layout.css'), 'utf8');
    ['min-width: 1600px', 'min-width: 900px', 'min-width: 600px', 'max-width: 599px'].forEach(function (q) {
      ok(layout.indexOf(q) >= 0, '8 layout.css 仍含断点 ' + q);
    });
    ok(c.pageErrors.length === 0, '8 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n后勤第十四轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}

run().catch(function (e) { console.error(e); process.exit(1); });