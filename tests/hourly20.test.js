'use strict';
/* 随心流 Flowin v2 · 每小时整改 #20（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 隐藏标签页可先响；可见标签页看到隐藏租约会立即接管共享响铃并弹层，隐藏旧主经 storage 事件立即停声。
 * 2 只有隐藏标签页时仍能正常响铃，不被“可见优先”误静音。
 * 3 两个可见标签页仍只由先到者独占响铃，后者不抢租约、不重复响铃；旧版无 vis 字段租约兼容为可见。
 * 4 计时器同样：隐藏到点先响 -> 可见页接手；隐藏旧主立即停声；停止后共享快照/租约清除。
 * 5 外部清空响铃快照后，隐藏拥有者经 storage 事件立即停声；专注分析热力图/柱状图小字提升到 0.75rem，版本 2.6.9.14.9.1.1.1.2。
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
const P = 'flowin.v2.';
const put = (w, k, v) => w.localStorage.setItem(P + k, JSON.stringify(v));
const read = (w, k) => JSON.parse(w.localStorage.getItem(P + k));
function cloneAll(srcWin, dstWin) {
  const s = srcWin.localStorage, d = dstWin.localStorage;
  for (let i = d.length - 1; i >= 0; i--) {
    const k = d.key(i);
    if (k && k.indexOf(P) === 0) d.removeItem(k);
  }
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k && k.indexOf(P) === 0) d.setItem(k, s.getItem(k));
  }
}
function fireStorage(c, key) {
  const ev = new c.window.Event('storage');
  Object.defineProperty(ev, 'key', { value: key });
  c.window.dispatchEvent(ev);
}
function syncEvents(from, to, names) {
  cloneAll(from.window, to.window);
  (names || [null]).forEach((n) => fireStorage(to, n === null ? null : P + n));
}
function createApp(hash, seed, hidden) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/clock/alarm'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  Object.defineProperty(window.document, 'visibilityState', { get: function () { return hidden ? 'hidden' : 'visible'; }, configurable: true });
  Object.defineProperty(window.document, 'hidden', { get: function () { return !!hidden; }, configurable: true });
  if (seed) seed(window);
  const ctx = { dom, window, pageErrors };
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.requestAnimationFrame = function () { return 1; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function () { return 1; };
  window.clearInterval = function () {};
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) { try { F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  ctx.F = F; ctx.doc = window.document;
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  return ctx;
}
function spyAudio(c) {
  const calls = { start: [], stop: [] };
  c.F.audio.startAlarmLoop = function (kind) { calls.start.push(kind); };
  c.F.audio.stopAlarmLoop = function (kind) { calls.stop.push(kind); };
  return calls;
}
function seedAlarm() {
  return function (w) {
    put(w, 'alarms', [{
      id: 1, label: '起床', hour: 7, minute: 0,
      repeatMode: 1, repeatDays: [], date: '',
      enabled: true, ringtone: '', snoozeMinutes: 5, snoozeTimes: 3
    }]);
  };
}
function seedDueTimer() {
  const due = Date.now() + 1000;
  return function (w) { put(w, 'timers', [{ id: 1, totalSec: 300, running: true, endAt: due, remainMs: 1000 }]); };
}
// 2026-12-24 07:00:05 本地时间
const BASE_MS = new Date(2026, 11, 24, 7, 0, 5, 0).getTime();

async function run() {
  /* 1. 隐藏页先响 -> 可见页主动接管，隐藏旧主经 storage 立即停声 */
  {
    const h = createApp('#/clock/alarm', seedAlarm(), true);
    const v = createApp('#/clock/alarm', (w) => cloneAll(h.window, w), false);
    let nh = BASE_MS, nv = BASE_MS;
    h.window.Date.now = () => nh; v.window.Date.now = () => nv;
    const ah = spyAudio(h), av = spyAudio(v);
    const AH = h.F.pages.alarm, AV = v.F.pages.alarm;
    AH._test.checkAlarms(new Date(nh));
    eq(AH._test.ringing() && AH._test.ringing().alarm.id, 1, '1 隐藏页先到点能正常响铃');
    ok(!!h.$('#alarmRingOverlay'), '1 隐藏页先显示自己的响铃浮层');
    const hiddenOwner = read(h.window, 'alarmRingOwner');
    eq(hiddenOwner.vis, false, '1 隐藏页租约明确标记 vis=false');
    syncEvents(h, v, ['alarmRingOwner', 'alarmRing']);
    ok(AV._test.ringing() && AV._test.ringing().alarm.id === 1, '1 可见页经 storage 事件立即接手隐藏页正在响的闹钟');
    ok(!!v.$('#alarmRingOverlay'), '1 可见页显示闹钟响铃浮层');
    eq(av.start.length, 1, '1 可见接手页启动 1 次铃声');
    nv = BASE_MS + 1000;
    AV._test.checkAlarms(new Date(nv));
    ok(AV._test.ringing() && AV._test.ringing().alarm.id === 1, '1 可见新主下个 tick 续租后保持响铃');
    const visibleOwner = read(v.window, 'alarmRingOwner');
    ok(visibleOwner && visibleOwner.id !== hiddenOwner.id && visibleOwner.vis === true, '1 可见页抢占后租约换主且 vis=true');
    // 真实浏览器中其它标签页立即收到 storage 事件；隐藏旧主收到后应立刻停声、关浮层
    syncEvents(v, h, ['alarmRingOwner', 'alarmRing']);
    eq(AH._test.ringing(), null, '1 隐藏旧主经 storage 事件立即停铃');
    ok(!h.$('#alarmRingOverlay'), '1 隐藏旧主浮层立即关闭');
    ok(ah.stop.indexOf('alarm') >= 0, '1 隐藏旧主停止闹钟铃声');
    ok(!!read(v.window, 'alarmRing') && read(v.window, 'alarmRing').ringing.alarmId === 1, '1 可见新主共享快照保持完好');
    AV._test.stopRing();
    eq(read(v.window, 'alarmRing'), null, '1 可见新主停止后快照清除');
    eq(read(v.window, 'alarmRingOwner'), null, '1 可见新主停止后租约释放');
    syncEvents(v, h, ['alarmRingOwner', 'alarmRing']);
    nh = BASE_MS + 2000;
    AH._test.checkAlarms(new Date(nh));
    eq(AH._test.ringing(), null, '1 隐藏旧主停止后不复活');
    eq(h.pageErrors.length + v.pageErrors.length, 0, '1 无页面错误 ' + h.pageErrors.concat(v.pageErrors).join('|'));
  }

  /* 2. 只有隐藏页时仍保持响铃；外部清空响铃快照后立即停声 */
  {
    const h = createApp('#/clock/alarm', seedAlarm(), true);
    let nh = BASE_MS;
    h.window.Date.now = () => nh;
    const ah = spyAudio(h);
    const AH = h.F.pages.alarm;
    AH._test.checkAlarms(new Date(nh));
    ok(AH._test.ringing() && !!h.$('#alarmRingOverlay'), '2 只有隐藏页时闹钟照常响铃弹层');
    nh = BASE_MS + 1000;
    AH._test.checkAlarms(new Date(nh));
    ok(AH._test.ringing() && !!h.$('#alarmRingOverlay'), '2 隐藏页续租后仍保持响铃');
    eq(read(h.window, 'alarmRingOwner').vis, false, '2 隐藏页续租保持 vis=false');
    h.window.localStorage.removeItem(P + 'alarmRing');
    h.window.localStorage.removeItem(P + 'alarmRingOwner');
    fireStorage(h, P + 'alarmRing');
    eq(AH._test.ringing(), null, '2 外部清空响铃快照后隐藏拥有者立即停铃');
    ok(!h.$('#alarmRingOverlay'), '2 外部清空后隐藏页浮层关闭');
    ok(ah.stop.indexOf('alarm') >= 0, '2 外部清空停止闹钟铃声');
    eq(h.pageErrors.length, 0, '2 无页面错误 ' + h.pageErrors.join('|'));
  }

  /* 3. 两个可见页仍只响一次；旧版无 vis 租约兼容为可见，不被抢占 */
  {
    const c1 = createApp('#/clock/alarm', seedAlarm(), false);
    const c2 = createApp('#/clock/alarm', (w) => cloneAll(c1.window, w), false);
    let n1 = BASE_MS, n2 = BASE_MS;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const A1 = c1.F.pages.alarm, A2 = c2.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    syncEvents(c1, c2, ['alarmRingOwner', 'alarmRing']);
    A2._test.checkAlarms(new Date(n2));
    eq(A1._test.ringing().alarm.id, 1, '3 可见先到页拥有闹钟');
    eq(A2._test.ringing(), null, '3 可见后到页不重复响铃');
    eq(a2.start.length, 0, '3 可见后到页零铃声');
    ok(!c2.$('#alarmRingOverlay'), '3 可见后到页不弹层');
    eq(read(c2.window, 'alarmRingOwner').id, read(c1.window, 'alarmRingOwner').id, '3 可见后到页不抢租约');
    // 旧版租约没有 vis 字段：按可见处理，后到页不抢占
    const legacyOwner = { id: 'alarm-legacy-visible', at: n1 };
    put(c1.window, 'alarmRingOwner', legacyOwner);
    cloneAll(c1.window, c2.window);
    // c2 不再有响铃，直接看它是否把旧版租约当可见租约
    c2.F.pages.alarm.resetRuntime();
    // resetRuntime 会清除共享键，重新写入旧版租约与快照
    const snap = { ringing: { alarmId: 1, left: 3, snoozeAt: 0 }, pending: [], savedAt: n2 };
    put(c1.window, 'alarmRingOwner', legacyOwner);
    put(c1.window, 'alarmRing', snap);
    cloneAll(c1.window, c2.window);
    A2._test.checkAlarms(new Date(n2));
    eq(A2._test.ringing(), null, '3 旧版无 vis 字段租约按可见处理不抢占');
    eq(read(c2.window, 'alarmRingOwner').id, 'alarm-legacy-visible', '3 旧版租约保持原主');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '3 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 4. 计时器隐藏页先到点 -> 可见页接手；隐藏旧主立即停声 */
  {
    const h = createApp('#/clock/timer', seedDueTimer(), true);
    const v = createApp('#/clock/timer', (w) => cloneAll(h.window, w), false);
    const T0 = Date.now();
    let nh = T0 + 5000, nv = nh;
    h.window.Date.now = () => nh; v.window.Date.now = () => nv;
    const ah = spyAudio(h), av = spyAudio(v);
    const TH = h.F.pages.timer, TV = v.F.pages.timer;
    TH.tick();
    ok(TH._test.ringing() && TH._test.ringing().id === 1, '4 隐藏页计时器到点先响');
    ok(!!h.$('#timerRingOverlay'), '4 隐藏页显示计时器响铃浮层');
    const hiddenOwner = read(h.window, 'timerRingOwner');
    eq(hiddenOwner.vis, false, '4 隐藏计时器租约 vis=false');
    syncEvents(h, v, ['timerRingOwner', 'timerRing']);
    ok(TV._test.ringing() && TV._test.ringing().id === 1, '4 可见页经 storage 事件立即接手正在响的计时器');
    ok(!!v.$('#timerRingOverlay'), '4 可见页显示计时器响铃浮层');
    eq(av.start.length, 1, '4 可见接手页启动 1 次计时器铃声');
    nv = T0 + 5100;
    TV.tick();
    ok(TV._test.ringing() && TV._test.ringing().id === 1, '4 可见新主下个 tick 续租后保持响铃');
    const visibleOwner = read(v.window, 'timerRingOwner');
    ok(visibleOwner && visibleOwner.id !== hiddenOwner.id && visibleOwner.vis === true, '4 可见页抢占计时器租约换主 vis=true');
    syncEvents(v, h, ['timerRingOwner', 'timerRing']);
    eq(TH._test.ringing(), null, '4 隐藏旧主经 storage 立即停止计时器响铃');
    ok(!h.$('#timerRingOverlay'), '4 隐藏旧主计时器浮层关闭');
    ok(ah.stop.indexOf('timer') >= 0, '4 隐藏旧主停止计时器铃声');
    TV._test.stopRinging();
    eq(read(v.window, 'timerRing'), null, '4 可见新主停止后计时器快照清除');
    eq(read(v.window, 'timerRingOwner'), null, '4 可见新主停止后计时器租约释放');
    eq(h.pageErrors.length + v.pageErrors.length, 0, '4 无页面错误 ' + h.pageErrors.concat(v.pageErrors).join('|'));
  }

  /* 5. 只有隐藏页的计时器照常响铃 */
  {
    const h = createApp('#/clock/timer', seedDueTimer(), true);
    const T0 = Date.now();
    h.window.Date.now = () => T0 + 5000;
    spyAudio(h);
    h.F.pages.timer.tick();
    ok(h.F.pages.timer._test.ringing() && !!h.$('#timerRingOverlay'), '5 只有隐藏页时计时器照常响铃');
    eq(read(h.window, 'timerRingOwner').vis, false, '5 隐藏计时器租约 vis=false');
    eq(h.pageErrors.length, 0, '5 无页面错误 ' + h.pageErrors.join('|'));
  }

  /* 6. 热力图与柱状图小字可读性 + 版本一致性 */
  {
    const css = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    function rule(sel) {
      const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp('(?:^|\\n)\\s*' + esc + '\\s*\\{([^}]*)\\}').exec(css);
      return m ? m[1] : '';
    }
    ok(/font-size:\s*0\.75rem/.test(rule('.heat-weekdays')), '6 热力图星期标签使用 0.75rem（标准 12px / 大字号 13.5px）');
    ok(!/font-size:\s*0\.625rem/.test(rule('.heat-weekdays')), '6 热力图星期标签不再使用 10px');
    ok(/font-size:\s*0\.75rem/.test(rule('.heat-legend')), '6 热力图图例使用 0.75rem');
    ok(/font-size:\s*0\.75rem/.test(rule('.bar-val')), '6 柱状图数值使用 0.75rem');
    ok(!/font-size:\s*0\.6875rem/.test(rule('.heat-legend') + rule('.bar-val')), '6 图例与柱值不再使用 11px');
    const c1 = createApp('#/analytics', null, false);
    eq(c1.F.VERSION, '2.6.9.14.9.1.1.1.2', '6 版本号 2.6.9.14.9.1.1.1.2');
    ok(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').indexOf("flowin-v2.6.9.14.9.1.1.1.2") >= 0, '6 Service Worker 缓存版本同步');
    ok(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0, '6 index.html 资源版本同步');
    eq(c1.pageErrors.length, 0, '6 无页面错误 ' + c1.pageErrors.join('|'));
  }

  console.log('\n每小时整改 #20（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run();