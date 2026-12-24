'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十六轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 闹钟：另一标签页关闭正在响铃的闹钟 → 响铃页立刻停声关层、释放共享快照且后续 tick 不复活。
 * 2 闹钟：另一标签页删除当前响铃闹钟、还有排队的有效闹钟 → 立刻切到下一条继续响，不丢队列。
 * 3 闹钟：另一标签页只关闭排队中的闹钟 → 当前响铃不中断，共享快照移除失效排队项。
 * 4 闹钟：隐藏标签页回来（visibilitychange/focus/pageshow）立刻补判，不再干等被节流的定时器；
 *   重复 focus 不会重复起铃。
 * 5 计时器：隐藏标签页回来（visibilitychange/focus/pageshow）立刻收口到点计时器并响铃。
 * 6 闹钟单次关闭流程不受 alarms 订阅误停影响（stopRing 正常关闭、不复活）。
 * 7 版本与离线清单一致（2.6.9.14.9.1.1.1.2）。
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
function sync(from, to, key) {
  try { from.F.store.saveNow(); } catch (e) {}
  cloneAll(from.window, to.window);
  fireStorage(to, key == null ? null : key);
}
function createApp(hash, seed) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/alarm'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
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
function mkAlarm(id, label, extra) {
  return Object.assign({
    id: id, label: label || ('闹钟' + id), hour: 7, minute: 0, repeatMode: 1, repeatDays: [], date: '',
    enabled: true, ringtone: '', snoozeMinutes: 5, snoozeTimes: 3
  }, extra || {});
}
function seedAlarm(w) { put(w, 'alarms', [mkAlarm(1, '起床')]); }
function seedTwoAlarms(w) { put(w, 'alarms', [mkAlarm(1, '第一个'), mkAlarm(2, '第二个')]); }
function seedDueTimer(w) {
  const due = Date.now() + 1000;
  put(w, 'timers', [{ id: 1, totalSec: 300, running: true, endAt: due, remainMs: 1000 }]);
}
const BASE_MS = new Date(2026, 11, 24, 7, 0, 5, 0).getTime();

async function run() {
  /* 1. 闹钟：另一标签页关闭正在响铃的闹钟 → 立即停声关层且不复活 */
  {
    const c1 = createApp('#/alarm', seedAlarm);
    let n1 = BASE_MS;
    c1.window.Date.now = () => n1;
    const a1 = spyAudio(c1);
    const A1 = c1.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    ok(A1._test.ringing() && A1._test.ringing().alarm.id === 1, '1 第一页闹钟响铃');
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    c2.F.store.update('alarms', (list) => (list || []).map((a) => a.id === 1 ? Object.assign({}, a, { enabled: false }) : a));
    sync(c2, c1, P + 'alarms');
    eq(A1._test.ringing(), null, '1 另一页关闭后响铃页立即停声');
    ok(!c1.$('#alarmRingOverlay'), '1 响铃浮层立即关闭');
    ok(a1.stop.length >= 1, '1 调用停止铃声');
    eq(read(c1.window, 'alarmRing'), null, '1 共享响铃快照清空');
    eq(read(c1.window, 'alarmRingOwner'), null, '1 共享租约释放');
    // 后续 tick 不会复活已关闭的闹钟
    n1 += 1000;
    A1._test.checkAlarms(new Date(n1));
    eq(A1._test.ringing(), null, '1 后续 tick 不复活');
    eq(read(c1.window, 'alarmRing'), null, '1 后续 tick 不写回快照');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '1 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 2. 闹钟：另一标签页删除当前响铃闹钟、排队项仍有效 → 立即切到下一条 */
  {
    const c1 = createApp('#/alarm', seedTwoAlarms);
    let n1 = BASE_MS;
    c1.window.Date.now = () => n1;
    const a1 = spyAudio(c1);
    const A1 = c1.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    eq(A1._test.ringing() && A1._test.ringing().alarm.id, 1, '2 第一页先响 id=1');
    ok(read(c1.window, 'alarmRing').pending.length === 1 && read(c1.window, 'alarmRing').pending[0].alarmId === 2, '2 共享快照排队 id=2');
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    c2.F.store.update('alarms', (list) => (list || []).filter((a) => a.id !== 1));
    sync(c2, c1, P + 'alarms');
    eq(A1._test.ringing() && A1._test.ringing().alarm.id, 2, '2 当前被删后立刻切到排队中的 id=2');
    ok(!!c1.$('#alarmRingOverlay'), '2 响铃浮层继续存在');
    eq(read(c1.window, 'alarmRing').ringing.alarmId, 2, '2 共享快照当前响铃 id=2');
    eq(read(c1.window, 'alarmRing').pending, [], '2 共享快照排队清空');
    ok(a1.stop.length >= 1, '2 旧闹钟先停声');
    ok(a1.start.length >= 2, '2 新闹钟重新起铃');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '2 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 3. 闹钟：另一标签页只关闭排队闹钟 → 当前响铃不中断，失效排队项移除 */
  {
    const c1 = createApp('#/alarm', seedTwoAlarms);
    const n1 = BASE_MS;
    c1.window.Date.now = () => n1;
    const a1 = spyAudio(c1);
    const A1 = c1.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    eq(A1._test.ringing() && A1._test.ringing().alarm.id, 1, '3 当前响 id=1');
    const startCount = a1.start.length, stopCount = a1.stop.length;
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    c2.F.store.update('alarms', (list) => (list || []).map((a) => a.id === 2 ? Object.assign({}, a, { enabled: false }) : a));
    sync(c2, c1, P + 'alarms');
    eq(A1._test.ringing() && A1._test.ringing().alarm.id, 1, '3 当前响铃保持不中断');
    eq(read(c1.window, 'alarmRing').pending, [], '3 共享快照移除关闭的排队项');
    eq(a1.start.length, startCount, '3 不重起当前铃声');
    eq(a1.stop.length, stopCount, '3 不误停当前铃声');
    ok(!!c1.$('#alarmRingOverlay'), '3 浮层保持');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '3 无页面错误');
  }

  /* 4. 闹钟：隐藏页回来后立即补判，重点 focus 不重起铃 */
  {
    const c1 = createApp('#/alarm', seedAlarm);
    let n1 = BASE_MS;
    c1.window.Date.now = () => n1;
    const a1 = spyAudio(c1);
    const A1 = c1.F.pages.alarm;
    c1.window.dispatchEvent(new c1.window.Event('focus'));
    ok(A1._test.ringing() && A1._test.ringing().alarm.id === 1, '4 focus 事件立即补判到点闹钟（不调用 tick/checkAlarms）');
    ok(!!c1.$('#alarmRingOverlay'), '4 focus 后响铃浮层出现');
    const startCount = a1.start.length;
    c1.window.dispatchEvent(new c1.window.Event('focus'));
    c1.window.dispatchEvent(new c1.window.Event('pageshow'));
    eq(A1._test.ringing().alarm.id, 1, '4 重复 focus/pageshow 后仍同一闹钟');
    eq(a1.start.length, startCount, '4 重复 focus/pageshow 不重复起铃');

    const c2 = createApp('#/alarm', seedAlarm);
    c2.window.Date.now = () => BASE_MS;
    const a2 = spyAudio(c2);
    const A2 = c2.F.pages.alarm;
    Object.defineProperty(c2.doc, 'visibilityState', { value: 'hidden', configurable: true });
    c2.doc.dispatchEvent(new c2.window.Event('visibilitychange'));
    eq(A2._test.ringing(), null, '4 隐藏态 visibilitychange 不触发');
    Object.defineProperty(c2.doc, 'visibilityState', { value: 'visible', configurable: true });
    c2.doc.dispatchEvent(new c2.window.Event('visibilitychange'));
    ok(A2._test.ringing() && A2._test.ringing().alarm.id === 1, '4 回到可见态 visibilitychange 立即响铃');
    ok(a2.start.length >= 1, '4 可见态起铃一次');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '4 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 5. 计时器：隐藏页回来后 focus / visibilitychange / pageshow 均立即收口到点计时器 */
  {
    const c1 = createApp('#/timer', seedDueTimer);
    c1.window.Date.now = () => Date.now() + 5000;
    const a1 = spyAudio(c1);
    const T1 = c1.F.pages.timer;
    c1.window.dispatchEvent(new c1.window.Event('focus'));
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '5 focus 事件立即让到点计时器响铃');
    ok(!!c1.$('#timerRingOverlay'), '5 focus 后计时器浮层出现');
    ok(a1.start.length >= 1, '5 focus 后启动计时器铃声');

    const c2 = createApp('#/timer', seedDueTimer);
    c2.window.Date.now = () => Date.now() + 5000;
    const a2 = spyAudio(c2);
    const T2 = c2.F.pages.timer;
    Object.defineProperty(c2.doc, 'visibilityState', { value: 'hidden', configurable: true });
    c2.doc.dispatchEvent(new c2.window.Event('visibilitychange'));
    eq(T2._test.ringing(), null, '5 隐藏态 visibilitychange 不触发计时器');
    Object.defineProperty(c2.doc, 'visibilityState', { value: 'visible', configurable: true });
    c2.doc.dispatchEvent(new c2.window.Event('visibilitychange'));
    ok(T2._test.ringing() && T2._test.ringing().id === 1, '5 回到可见态立即收口计时器');
    ok(!!c2.$('#timerRingOverlay'), '5 visibilitychange 后计时器浮层出现');

    const c3 = createApp('#/timer', seedDueTimer);
    c3.window.Date.now = () => Date.now() + 5000;
    const a3 = spyAudio(c3);
    const T3 = c3.F.pages.timer;
    c3.window.dispatchEvent(new c3.window.Event('pageshow'));
    ok(T3._test.ringing() && T3._test.ringing().id === 1, '5 pageshow 立即收口计时器');
    ok(a3.start.length >= 1, '5 pageshow 后启动计时器铃声');
    eq(c1.pageErrors.length + c2.pageErrors.length + c3.pageErrors.length, 0, '5 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors, c3.pageErrors).join('|'));
  }

  /* 6. 单次闹钟正常 stopRing：关闭自己时 alarms 订阅不误停、不复活、不影响下一条 */
  {
    const c1 = createApp('#/alarm', (w) => put(w, 'alarms', [mkAlarm(1, '单次', { repeatMode: 0, date: '2026-12-24' })]));
    const n1 = BASE_MS;
    c1.window.Date.now = () => n1;
    const a1 = spyAudio(c1);
    const A1 = c1.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    ok(A1._test.ringing() && A1._test.ringing().alarm.id === 1, '6 单次闹钟响铃');
    A1._test.stopRing();
    eq(A1._test.ringing(), null, '6 停止后无响铃');
    ok(!c1.$('#alarmRingOverlay'), '6 浮层关闭');
    eq(c1.F.store.get('alarms')[0].enabled, false, '6 单次闹钟自动关闭');
    eq(read(c1.window, 'alarmRing'), null, '6 共享快照清空');
    A1._test.checkAlarms(new Date(n1 + 1000));
    eq(A1._test.ringing(), null, '6 后续 tick 不复活');
    eq(c1.pageErrors.length, 0, '6 无页面错误 ' + c1.pageErrors.join('|'));
  }

  /* 7. 版本与离线清单一致 */
  {
    const c = createApp('#/alarm');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '7 F.VERSION=2.6.9.14.9.1.1.1.2');
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(m.version, '2.6.9.14.9.1.1.1.2', '7 manifest.version=2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(m.assets) && m.assets.length === 40, '7 manifest 资源 40 项');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(/CACHE_VERSION\s*=\s*'flowin-v2\.6\.9\.14\.9\.1\.1\.1\.2'/.test(sw), '7 sw CACHE_VERSION=2.6.9.14.9.1.1.1.2');
    ok(/<script[^>]+src="[^"]+\?v=2\.6\.9\.14\.9\.1\.1\.1\.2"/.test(HTML), '7 index.html 引用 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.8') < 0, '7 index.html 无旧版本引用');
    eq(c.pageErrors.length, 0, '7 无页面错误');
  }

  console.log((fail ? '  ' : '') + '本地深度复查第二十六轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });