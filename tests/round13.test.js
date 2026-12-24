'use strict';
/* 随心流 Flowin v2 · 后勤第十三轮（云主机网页端复查，v2.6.6 → v2.6.9.14.9.1.1.1.2）
 * 每条都先在 v2.6.6 代码上跑探针复现「修复前必败」（/tmp/probe13.js），再修，再固化到这里：
 *  1 设置页改默认时长 / 默认节奏 → 回到心流立即生效（旧实现只在心流页挂着时才同步）；暂停中 / 已完成状态不被覆盖
 *  2 心流页「已完成 N 次心流」角标与 stats.scoped 口径一致（不再把今天稍后的脏记录算进去）
 *  3 落盘补时：开始/继续即以此刻为锚点、saveSession 按 lastTickAt 补齐；关页/节流/点暂停都不再吃掉真实时间；计时型封顶
 *  4 运行中心流跨页改设置（设置页恢复默认 / 关声音 / 换环境音）即时作用到正在播放的环境音（模块级订阅）
 *  5 陈年「计时结束」响铃存档（>6 小时 / 未来时间 / 无 savedAt）不再补弹补响，且清掉脏 key；新鲜存档仍恢复
 *  6 平板 600–860px 不再被当作手机抬高 toast；只保留 ≤599 让位底部导航
 *  7 死代码清理（U.debounce / bus.once / bus.listeners / keys.off / keys.clearPage / router.refresh / router.routes / store.persist / store.flush）
 *  8 版本 2.6.9.14.9.1.1.1.2 与资源清单一致；断点与脚本数量口径不变
 * 运行：NODE_PATH=/home/user/flowin_web/node_modules node tests/round13.test.js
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
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0 };
  let fakeNow = BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function () { return 1; }; // 不自动跑帧：测试自己调用 _tick / 心跳
  window.cancelAnimationFrame = function () {};
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.setNow = (ts) => { fakeNow = ts; };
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
const put = (w, k, v) => w.localStorage.setItem('flowin.v2.' + k, JSON.stringify(v));

async function run() {
  /* 1. 设置页改默认值 → 回到心流立即生效（旧实现：心流页未挂载时不同步） */
  {
    const c = createApp(null, '#/settings');
    const F = c.F, rt = F.pages.focus._rt;
    F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 30 }));
    c.nav('focus');
    eq(rt.durationMs, 1800000, '1 设置页改默认专注 30 分钟 → 回到心流 durationMs=30 分钟');
    eq(c.$('#durVal').textContent, '30 分钟', '1 时长显示 30 分钟');
    eq(c.$('#flowTime').textContent, '30:00', '1 倒计时初值 30:00');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp(null, '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    eq(c.$('#durVal').textContent, '25 分钟', '1 初始默认 25 分钟');
    F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 45 }));
    eq(rt.durationMs, 2700000, '1 挂着心流页时改默认 45 分钟仍即时生效');
    eq(c.$('#flowTime').textContent, '45:00', '1 倒计时初值同步 45:00');
  }
  {
    // 暂停中还有进度：改默认不能悄悄清掉本次进度
    const c = createApp((w) => put(w, 'focusSession', { mode: 0, running: false, elapsedMs: 60000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 1000 }), '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 30 }));
    eq(rt.durationMs, 600000, '1 暂停中：时长仍为本次会话 10 分钟');
    eq(rt.remainMs, 540000, '1 暂停中：剩余 9 分钟不被重置');
    eq(rt.elapsedMs, 60000, '1 暂停中：已走 1 分钟不变');
  }
  {
    // 已完成：改默认不能把完成态变回“准备”
    const c = createApp((w) => put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 10000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 1000000 }), '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    eq(rt.running, false, '1 已完成会话恢复后不再运行');
    eq(rt.remainMs, 0, '1 已完成会话 remain=0');
    F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 30 }));
    eq(rt.remainMs, 0, '1 已完成：改默认时长后仍保持完成态');
    eq(rt.breathText, '完 成', '1 已完成：状态文案仍为 完 成');
    eq(F.store.get('records').length, 1, '1 已完成：补记记录仍 1 条');
  }
  {
    // 休息默认时长：在设置页改，进心流切到「休息」立即生效
    const c = createApp(null, '#/settings');
    const F = c.F, rt = F.pages.focus._rt;
    F.store.update('settings', (s) => Object.assign({}, s, { restMin: 15 }));
    c.nav('focus');
    F.pages.focus._setMode(2);
    eq(rt.durationMs, 900000, '1 休息默认时长 15 分钟 → 切到休息后 15 分钟');
    eq(c.$('#durVal').textContent, '15 分钟', '1 休息时长显示 15 分钟');
  }
  {
    // 默认呼吸节奏：设置页改后回到已恢复的深呼吸会话，节奏立即跟随
    const c = createApp((w) => put(w, 'focusSession', { mode: 1, running: false, elapsedMs: 0, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 1000 }), '#/settings');
    const F = c.F, rt = F.pages.focus._rt;
    F.store.update('settings', (s) => Object.assign({}, s, { rhythm: 2 }));
    c.nav('focus');
    eq(rt.mode, 1, '1 恢复的深呼吸会话 mode=1');
    eq(rt.rhythmIndex, 2, '1 默认节奏改为 2 → 回到心流 rhythmIndex=2');
    const chips = c.$$('#rhythmSeg .chip');
    ok(chips.length === 4 && chips[2].classList.contains('active'), '1 节奏面板第 3 个筹码高亮 5-5-5 平息');
  }
  {
    // 运行中的深呼吸会话：默认节奏变更不打断当前会话
    const c = createApp((w) => put(w, 'focusSession', { mode: 1, running: true, elapsedMs: 5000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 1000 }), '#/settings');
    const F = c.F, rt = F.pages.focus._rt;
    F.store.update('settings', (s) => Object.assign({}, s, { rhythm: 2 }));
    c.nav('focus');
    eq(rt.running, true, '1 深呼吸恢复为运行中');
    eq(rt.rhythmIndex, 0, '1 运行中的会话节奏不被默认值覆盖');
  }

  /* 2. 「已完成 N 次心流」角标与统计口径一致 */
  {
    const c = createApp((w) => put(w, 'records', [
      { ts: BASE + 7200000, mode: 0, minutes: 25, tag: '专注' },   // 今天稍后的脏记录
      { ts: BASE - 3600000, mode: 0, minutes: 25, tag: '专注' }    // 今天早些时候的真实记录
    ]), '#/focus');
    eq(c.$('#fTodayMin').textContent, '25', '2 今日心流只计已发生的 25 分钟');
    eq(c.$('#fOpenAnalytics').textContent, '已完成 1 次心流 ›', '2 角标只数 1 次（不含今天稍后的脏记录）');
    const c2 = createApp((w) => put(w, 'records', [
      { ts: BASE - 3600000, mode: 0, minutes: 25, tag: '专注' },
      { ts: BASE - 7200000, mode: 2, minutes: 5, tag: '休息' }
    ]), '#/focus');
    eq(c2.$('#fOpenAnalytics').textContent, '已完成 2 次心流 ›', '2 两条真实记录 → 已完成 2 次');
    // 动态追加一条未来记录：角标也不应变化
    c2.F.store.update('records', (l) => [{ ts: BASE + 600000, mode: 0, minutes: 25, tag: '专注' }].concat(l));
    eq(c2.$('#fOpenAnalytics').textContent, '已完成 2 次心流 ›', '2 追加今天稍后记录后角标仍为 2 次');
    eq(c2.F.stats.scoped(c2.F.store.get('records'), BASE).length, 2, '2 与 stats.scoped 口径一致');
  }

  /* 3. 落盘补时：后台节流 / 关页 / 点暂停都不吃真实时间 */
  {
    const c = createApp(null, '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    F.pages.focus._start();
    c.advance(30000); // 30s 内没有任何 tick（模拟后台节流）
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    const s = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
    eq(s.elapsedMs, 30000, '3 开始后无 tick 30s 关页：落盘 elapsed=30000（按开始锚点补齐）');
    eq(s.savedAt, BASE + 30000, '3 落盘 savedAt=关页时刻');
    eq(s.running, true, '3 落盘仍为运行中');
    ok(rt.elapsedMs === 0, '3 内存态未被 saveSession 篡改（elapsed 仍 0，等 tick 正常推进）');
  }
  {
    const c = createApp(null, '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    F.pages.focus._start();
    c.advance(10000);
    F.pages.focus._tick(BASE + 10000); // 第一次 tick 只锚定（不重复加）
    c.advance(20000);
    c.window.dispatchEvent(new c.window.Event('pagehide')); // 距上次 tick 又过 20s
    const s = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
    eq(s.elapsedMs, 30000, '3 距上次 tick 20s 后关页：落盘 elapsed=10000+20000=30000');
  }
  {
    // 点暂停也会先把「上次 tick → 暂停」结算掉
    const c = createApp(null, '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    F.pages.focus._start();
    c.advance(5000);
    F.pages.focus._pause();
    eq(rt.running, false, '3 暂停后 running=false');
    eq(rt.elapsedMs, 5000, '3 暂停前未 tick 的 5s 已结算进 elapsed');
    F.pages.focus._start();
    c.advance(3000);
    F.pages.focus._pause();
    eq(rt.elapsedMs, 8000, '3 继续 3s 后再暂停：elapsed=8000（暂停期间不计时）');
  }
  {
    // 暂停那一刻正好到点：由 tick 内 complete 收尾，状态为完成并记 1 条
    const c = createApp(null, '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    F.pages.focus._start();
    c.advance(rt.durationMs);
    F.pages.focus._pause();
    eq(rt.running, false, '3 到点暂停：running=false');
    eq(rt.remainMs, 0, '3 到点暂停：remain=0');
    eq(rt.breathText, '完 成', '3 到点暂停：状态 完 成');
    eq(F.store.get('records').length, 1, '3 到点暂停：补记 1 条完成记录');
    const rec = F.store.get('records')[0];
    eq(rec.ts, BASE + rt.durationMs, '3 完成记录时间=到点时刻');
    eq(rec.minutes, 25, '3 记录 25 分钟');
  }
  {
    // 计时型封顶 + 恢复时按完成时刻补记（不产生未来记录）
    const c = createApp(null, '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    F.pages.focus._start();
    c.advance(1600000); // 超过 25 分钟
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    const s = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
    eq(s.elapsedMs, 1500000, '3 计时型落盘封顶到 durationMs=1500000');
    const c2 = createApp((w) => put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 1500000, durationMs: 1500000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 60000 }), '#/focus');
    const rt2 = c2.F.pages.focus._rt;
    eq(rt2.running, false, '3 刷新恢复：离期已超时 → 不再运行');
    eq(rt2.remainMs, 0, '3 刷新恢复：remain=0');
    const recs = c2.F.store.get('records');
    eq(recs.length, 1, '3 刷新恢复：按完成时刻补记 1 条');
    eq(recs[0].ts, BASE - 60000, '3 补记时间=存盘时刻（已到点，不产生未来记录）');
    eq(recs[0].minutes, 25, '3 补记 25 分钟');
  }

  /* 4. 运行中心流跨页改设置：环境音即时同步（模块级订阅） */
  {
    const c = createApp(null, '#/focus');
    const F = c.F;
    F.pages.focus._start();
    F.store.update('settings', (s) => Object.assign({}, s, { soundscape: 'rain', soundEnabled: true }));
    eq(F.audio.currentAmbient(), 'rain', '4 心流页里选雨声 → 环境音 rain');
    c.nav('settings');
    F.store.set('settings', F.util.clone(F.DATA.defaultSettings));
    eq(F.audio.currentAmbient(), 'none', '4 在设置页恢复默认（soundscape=none）→ 运行中的环境音立刻停');
    F.store.update('settings', (s) => Object.assign({}, s, { soundscape: 'waves' }));
    eq(F.audio.currentAmbient(), 'waves', '4 在设置页改环境音 waves → 运行中的环境音立刻换成 waves');
    F.store.update('settings', (s) => Object.assign({}, s, { soundEnabled: false }));
    eq(F.audio.currentAmbient(), 'none', '4 关掉声音 → 环境音立刻停');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 没在运行：改环境音设置不应自己响
    const c = createApp(null, '#/focus');
    const F = c.F;
    F.store.update('settings', (s) => Object.assign({}, s, { soundscape: 'rain', soundEnabled: true }));
    eq(F.audio.currentAmbient(), 'none', '4 未开始心流：改环境音设置不会自动播放');
  }

  /* 5. 陈年「计时结束」响铃存档不再补弹补响 */
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 1, totalSec: 300 }, pending: [], savedAt: BASE - 3 * DAY }), '#/focus');
    eq(c.$('#timerRingOverlay'), null, '5 三天前的响铃存档：不再弹响铃浮层');
    eq(c.F.audio.alarmActive(), false, '5 三天前的响铃存档：不启动响铃循环');
    eq(c.window.localStorage.getItem('flowin.v2.timerRing'), null, '5 陈年脏 key 已清除');
  }
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 2, totalSec: 300 }, pending: [{ id: 3, totalSec: 60 }], savedAt: BASE - 5 * 60000 }), '#/focus');
    ok(c.$('#timerRingOverlay') !== null, '5 5 分钟前刚结束的响铃：仍然恢复浮层');
    ok(c.$('#timerRingOverlay').textContent.indexOf('5 分钟') >= 0, '5 浮层显示 5 分钟');
    eq(c.F.audio.alarmActive(), true, '5 新鲜响铃仍启动响铃循环');
    c.$('#timerRingStop').click();
    ok(c.$('#timerRingOverlay') !== null && c.$('#timerRingOverlay').textContent.indexOf('1 分钟') >= 0, '5 停止第一个后接着响排队的 1 分钟');
    c.$('#timerRingStop').click();
    eq(c.$('#timerRingOverlay'), null, '5 全部停止后浮层关闭');
    eq(c.window.localStorage.getItem('flowin.v2.timerRing'), null, '5 全部停止后 key 清理');
  }
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 4, totalSec: 120 }, pending: [], savedAt: BASE - 6 * 3600000 }), '#/focus');
    ok(c.$('#timerRingOverlay') !== null, '5 恰好 6 小时：边界内仍恢复');
  }
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 5, totalSec: 120 }, pending: [], savedAt: BASE - 6 * 3600000 - 1 }), '#/focus');
    eq(c.$('#timerRingOverlay'), null, '5 超过 6 小时 1ms：判为陈年不再响');
  }
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 6, totalSec: 120 }, pending: [], savedAt: BASE + 3600000 }), '#/focus');
    eq(c.$('#timerRingOverlay'), null, '5 savedAt 跑到未来 1 小时（时钟异常）：不补响');
    eq(c.window.localStorage.getItem('flowin.v2.timerRing'), null, '5 未来 savedAt 的脏 key 已清除');
  }
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 7, totalSec: 120 }, pending: [] }), '#/focus');
    eq(c.$('#timerRingOverlay'), null, '5 缺少 savedAt 的旧格式存档：不补响');
    eq(c.window.localStorage.getItem('flowin.v2.timerRing'), null, '5 缺 savedAt 的旧 key 已清除');
  }

  /* 6. 平板 toast 规则（600–860px 不再被当成手机抬高） */
  {
    const css = fs.readFileSync(path.join(ROOT, 'css/components.css'), 'utf8');
    ok(!/@media\s*\(max-width:\s*860px\)\s*\{\s*\.toast-host/.test(css), '6 components.css 不再有 860px 的 toast 上移规则');
    eq((css.match(/\.toast-host\s*\{\s*bottom:\s*calc\(var\(--bottom-h\)/g) || []).length, 1, '6 让位底部导航的 toast 规则只剩 1 条（≤599 手机档）');
    ok(/@media\s*\(max-width:\s*599px\)\s*\{\s*\.toast-host\s*\{/.test(css), '6 ≤599 手机档规则仍在');
    ok(/\.toast-host \{[^}]*bottom:\s*28px/.test(css), '6 桌面 / 平板档 toast 仍为底部 28px');
  }

  /* 7. 死代码已清（运行时不暴露、源码里也不再残留定义） */
  {
    const c = createApp(null, '#/focus');
    const F = c.F;
    eq(typeof F.util.debounce, 'undefined', '7 U.debounce 已删');
    eq(typeof F.bus.once, 'undefined', '7 bus.once 已删');
    eq(typeof F.bus.listeners, 'undefined', '7 bus.listeners 已删');
    eq(typeof F.keys.clearPage, 'undefined', '7 keys.clearPage 已删');
    eq(typeof F.keys.off, 'undefined', '7 keys.off 已删');
    eq(typeof F.router.refresh, 'undefined', '7 router.refresh 已删');
    eq(typeof F.router.routes, 'undefined', '7 router.routes 已删');
    eq(typeof F.store.persist, 'undefined', '7 store.persist 已删');
    eq(typeof F.store.flush, 'undefined', '7 store.flush 已删');
    eq(typeof F.bus.on, 'function', '7 bus.on 保留');
    eq(typeof F.keys.on, 'function', '7 keys.on 保留（Ctrl/⌘+K 在用）');
    eq(typeof F.store.saveNow, 'function', '7 store.saveNow 保留');
    const src = ['js/core/util.js', 'js/core/bus.js', 'js/core/keys.js', 'js/core/router.js', 'js/core/store.js'].map((p) => fs.readFileSync(path.join(ROOT, p), 'utf8')).join('\n');
    ['U.debounce =', 'once: function', 'listeners: function', 'clearPage:', 'off: function (combo)', 'refresh: function', 'routes: function', 'persist: persistNow', 'flush: function () { store.saveNow(); }'].forEach(function (needle) {
      ok(src.indexOf(needle) < 0, '7 源码不再包含 ' + needle);
    });
  }

  /* 8. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致；断点与脚本数量口径不变 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '8 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.6') < 0, '8 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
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

  console.log('\n后勤第十三轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}

run().catch(function (e) { console.error(e); process.exit(1); });