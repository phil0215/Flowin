'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十四轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 闹钟多标签页：同一分钟到点只有一个标签页取得响铃租约（alarmRingOwner），独占音频/震动/通知/浮层；
 *   跟随页不重复响铃、不抹掉共享快照、不误判单次闹钟过期。
 * 2 闹钟交接：拥有者关页释放租约后其他标签页立即恢复共享快照接手；拥有者失联租约过期后自动接管并让旧页停声；稍后提醒只由拥有者弹出、过期后由接手页响一次。
 * 3 跨标签页重置：清空/导入调用 resetRuntime 后旧拥有者停声且不把空响铃快照写回复活。
 * 4 计时器多标签页：到点只有一个标签页领取响铃租约（timerRingOwner），不双响；关页/失联交接；重置不复活。
 * 5 版本与离线清单一致（2.6.9.14.9.1.1.1.2）。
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
function sync(from, to) {
  try { from.F.store.saveNow(); } catch (e) {}
  cloneAll(from.window, to.window);
  fireStorage(to, null);
}
function readStore(c, k) {
  try { c.F.store.saveNow(); } catch (e) {}
  return read(c.window, k);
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
function seedAlarm(oneshot) {
  return function (w) {
    put(w, 'alarms', [{
      id: 1, label: '起床', hour: 7, minute: 0,
      repeatMode: oneshot ? 0 : 1, repeatDays: [], date: oneshot ? '2026-12-24' : '',
      enabled: true, ringtone: '', snoozeMinutes: 5, snoozeTimes: 3
    }]);
  };
}
function seedDueTimer(extra) {
  const due = Date.now() + 1000;
  const arr = [{ id: 1, totalSec: 300, running: true, endAt: due, remainMs: 1000 }];
  if (extra) arr.push({ id: 2, totalSec: 120, running: true, endAt: due, remainMs: 1000 });
  return function (w) { put(w, 'timers', arr); };
}
// 2026-12-24 07:00:05 本地时间
const BASE_MS = new Date(2026, 11, 24, 7, 0, 5, 0).getTime();

async function run() {
  /* 1. 闹钟：同一分钟两标签页只响一次；跟随页不写坏共享快照、不误关单次闹钟 */
  {
    const c1 = createApp('#/alarm', seedAlarm(false));
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    let n1 = BASE_MS, n2 = BASE_MS;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const A1 = c1.F.pages.alarm, A2 = c2.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    sync(c1, c2);
    A2._test.checkAlarms(new Date(n2));
    eq(A1._test.ringing().alarm.id, 1, '1 拥有者响铃闹钟 1');
    eq(A1._test.ringing().left, 3, '1 拥有者剩余稍后次数 3');
    ok(c1.$('#alarmRingOverlay'), '1 拥有者显示响铃浮层');
    eq(a1.start.length, 1, '1 拥有者只启动 1 次闹钟铃声');
    const owner = read(c1.window, 'alarmRingOwner');
    ok(owner && owner.id && owner.id !== 'alarm-other', '1 写入闹钟响铃租约');
    eq(A2._test.ringing(), null, '1 跟随页不响铃');
    eq(a2.start.length, 0, '1 跟随页不启动铃声');
    ok(!c2.$('#alarmRingOverlay'), '1 跟随页不显示响铃浮层');
    ok(!!read(c2.window, 'alarmRing') && read(c2.window, 'alarmRing').ringing.alarmId === 1, '1 跟随页不抹掉共享响铃快照');
    eq(read(c2.window, 'alarmRingOwner').id, owner.id, '1 跟随页不篡改租约');
    sync(c2, c1);
    ok(!!read(c1.window, 'alarmRing') && read(c1.window, 'alarmRingOwner').id === owner.id, '1 跟随页检查后共享快照与租约仍完好');
    // 拥有者停止：单次/日常都收口，租约与快照一起清掉，跟随页不再补响
    A1._test.stopRing();
    eq(A1._test.ringing(), null, '1 拥有者停止后无响铃');
    eq(read(c1.window, 'alarmRing'), null, '1 停止后共享响铃快照清除');
    eq(read(c1.window, 'alarmRingOwner'), null, '1 停止后响铃租约释放');
    eq(a1.stop.length, 1, '1 停止时关闭闹钟铃声');
    ok(!c1.$('#alarmRingOverlay'), '1 停止后浮层关闭');
    sync(c1, c2);
    n2 = BASE_MS + 1000;
    A2._test.checkAlarms(new Date(n2));
    eq(A2._test.ringing(), null, '1 停止同步后跟随页不补响');
    eq(a2.start.length, 0, '1 跟随页全程零响铃');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '1 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 2. 单次闹钟响铃期间：跟随页不得把闹钟当过期关掉；拥有者停止后正常关闭 */
  {
    const c1 = createApp('#/alarm', seedAlarm(true));
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    let n1 = BASE_MS, n2 = BASE_MS;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    spyAudio(c1); spyAudio(c2);
    const A1 = c1.F.pages.alarm, A2 = c2.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    eq(A1._test.ringing().alarm.id, 1, '2 单次闹钟拥有者已响');
    sync(c1, c2);
    A2._test.checkAlarms(new Date(n2));
    eq(c2.F.store.get('alarms')[0].enabled, true, '2 跟随页不误关正在响的单次闹钟');
    ok(!c2.F.store.get('alarms')[0].missed, '2 跟随页不标记 missed');
    eq(A2._test.ringing(), null, '2 跟随页不响');
    // 拥有者先点稍后提醒：单次闹钟必须保留 enabled 与 snooze 条目
    A1._test.snoozeRing();
    eq(read(c1.window, 'alarmRing'), null, '2 稍后提醒后浮层快照清除');
    eq(read(c1.window, 'alarmRingOwner'), null, '2 稍后提醒后租约释放');
    const sq = readStore(c1, 'snooze');
    ok(Array.isArray(sq) && sq.length === 1 && sq[0].alarmId === 1 && sq[0].left === 2, '2 写下一条稍后提醒（剩 2 次）');
    eq(readStore(c1, 'alarms')[0].enabled, true, '2 稍后提醒期间单次闹钟保持启用');
    sync(c1, c2);
    n2 = BASE_MS + 1000;
    A2._test.checkAlarms(new Date(n2));
    eq(readStore(c2, 'alarms')[0].enabled, true, '2 跟随页同步稍后提醒后不误关单次闹钟');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '2 无页面错误');
  }

  /* 3. 闹钟关页释放租约 → 另一页立即接手；稍后提醒到点也是单页响一次 */
  {
    const c1 = createApp('#/alarm', seedAlarm(false));
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    let n1 = BASE_MS, n2 = BASE_MS;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const A1 = c1.F.pages.alarm, A2 = c2.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    sync(c1, c2);
    A2._test.checkAlarms(new Date(n2));
    eq(A2._test.ringing(), null, '3 拥有者在线时第二页保持静默');
    // 模拟拥有者 pagehide：释放租约但保留响铃快照
    c1.F.pages.alarm._releaseOwner();
    ok(c1.window.localStorage.getItem(P + 'alarmRing') !== null, '3 关页只释租约，响铃快照仍在');
    eq(c1.window.localStorage.getItem(P + 'alarmRingOwner'), null, '3 关页后租约键移除');
    sync(c1, c2);
    n2 = BASE_MS + 1000;
    A2._test.checkAlarms(new Date(n2));
    ok(A2._test.ringing() && A2._test.ringing().alarm.id === 1, '3 关页后第二页接手响铃');
    eq(a2.start.length, 1, '3 接手页启动 1 次闹钟铃声');
    ok(c2.$('#alarmRingOverlay'), '3 接手页显示响铃浮层');
    ok(read(c2.window, 'alarmRingOwner') && read(c2.window, 'alarmRingOwner').id !== read(c1.window, 'alarmRingOwner'), '3 接手页写入自己的租约');
    ok(!!read(c2.window, 'alarmRing') && read(c2.window, 'alarmRing').ringing.alarmId === 1, '3 接手页维护共享响铃快照');
    // 稍后提醒：接手页响铃中点稍后，5 分钟后由另一页（或原地新开的一页）单页再响一次
    A2._test.snoozeRing();
    const sq = readStore(c2, 'snooze');
    ok(sq && sq.length === 1, '3 接手页点稍后写入队列');
    const fireAt = sq[0].fireAt;
    eq(fireAt, n2 + 300000, '3 稍后提醒 5 分钟后');
    eq(A2._test.ringing(), null, '3 稍后提醒后当前响铃停止');
    eq(read(c2.window, 'alarmRing'), null, '3 稍后提醒后共享快照清除');
    eq(read(c2.window, 'alarmRingOwner'), null, '3 稍后提醒后租约释放');
    // 模拟原来关掉的第一页新开回来（同存储、无内存响铃），与接手页一起到点
    c2.F.store.saveNow();
    const c3 = createApp('#/alarm', (w) => cloneAll(c2.window, w));
    let n3 = fireAt;
    c3.window.Date.now = () => n3;
    const a3 = spyAudio(c3);
    const A3 = c3.F.pages.alarm;
    c2.window.Date.now = () => fireAt;
    const before = a2.start.length + a3.start.length;
    A2._test.checkAlarms(new Date(fireAt));
    sync(c2, c3);
    A3._test.checkAlarms(new Date(n3));
    const ringA = A2._test.ringing(), ringB = A3._test.ringing();
    eq((ringA ? 1 : 0) + (ringB ? 1 : 0), 1, '3 稍后提醒到点只有一个标签页在响');
    eq(a2.start.length + a3.start.length - before, 1, '3 稍后提醒只启动一次铃声');
    const rNow = ringA || ringB;
    ok(rNow && rNow.alarm.id === 1 && rNow.left === 2 && rNow.snoozeAt === fireAt, '3 稍后提醒剩余次数与目标时刻正确');
    eq(c1.pageErrors.length + c2.pageErrors.length + c3.pageErrors.length, 0, '3 无页面错误');
  }

  /* 4. 闹钟拥有者失联租约过期：跟随页接管，旧页恢复后自动停声降级 */
  {
    const c1 = createApp('#/alarm', seedAlarm(false));
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    let n1 = BASE_MS, n2 = BASE_MS;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const A1 = c1.F.pages.alarm, A2 = c2.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    sync(c1, c2);
    A2._test.checkAlarms(new Date(n2));
    eq(A2._test.ringing(), null, '4 初始仅第一页响铃');
    // 9 秒 > 8 秒租约 TTL，第一页无心跳（模拟崩溃/被系统冻结）
    n1 = BASE_MS + 9000; n2 = BASE_MS + 9000;
    A2._test.checkAlarms(new Date(n2));
    ok(A2._test.ringing() && A2._test.ringing().alarm.id === 1, '4 租约过期后第二页接管响铃');
    eq(a2.start.length, 1, '4 接管页启动铃声');
    ok(read(c2.window, 'alarmRingOwner') && read(c2.window, 'alarmRingOwner').id !== read(c1.window, 'alarmRingOwner'), '4 租约换主');
    const newOwner = read(c2.window, 'alarmRingOwner').id;
    sync(c2, c1);
    n1 = BASE_MS + 10000;
    A1._test.checkAlarms(new Date(n1));
    eq(A1._test.ringing(), null, '4 旧拥有者恢复检测到新租约后停声');
    ok(a1.stop.length >= 1, '4 旧拥有者调用 stopAlarmLoop');
    ok(!c1.$('#alarmRingOverlay'), '4 旧拥有者浮层关闭');
    eq(read(c1.window, 'alarmRingOwner').id, newOwner, '4 旧拥有者不抢回租约');
    ok(!!read(c1.window, 'alarmRing') && read(c1.window, 'alarmRing').ringing.alarmId === 1, '4 旧拥有者不抹掉共享快照');
    eq(A2._test.ringing().alarm.id, 1, '4 新拥有者继续响铃');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '4 无页面错误');
  }

  /* 5. 跨标签页重置/导入：清掉响铃与租约，旧拥有者停声且不复活空快照 */
  {
    const c1 = createApp('#/alarm', seedAlarm(false));
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    let n1 = BASE_MS, n2 = BASE_MS;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const A1 = c1.F.pages.alarm, A2 = c2.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    sync(c1, c2);
    A2._test.checkAlarms(new Date(n2));
    A2.resetRuntime(); // 另一标签页清空/导入
    eq(c2.window.localStorage.getItem(P + 'alarmRing'), null, '5 重置页清除响铃快照');
    eq(c2.window.localStorage.getItem(P + 'alarmRingOwner'), null, '5 重置页清除响铃租约');
    sync(c2, c1);
    n1 = BASE_MS + 1000;
    A1._test.checkAlarms(new Date(n1));
    eq(A1._test.ringing(), null, '5 旧拥有者收到共享快照消失后停声');
    ok(a1.stop.length >= 1, '5 旧拥有者停声调用');
    ok(!c1.$('#alarmRingOverlay'), '5 旧拥有者浮层关闭');
    eq(c1.window.localStorage.getItem(P + 'alarmRing'), null, '5 旧拥有者不写回空响铃快照');
    eq(c1.window.localStorage.getItem(P + 'alarmRingOwner'), null, '5 旧拥有者不写回租约');
    n1 = BASE_MS + 61000; // 下一分钟再检查一次，不能复活
    A1._test.checkAlarms(new Date(n1));
    eq(c1.window.localStorage.getItem(P + 'alarmRing'), null, '5 下一分钟仍不复活响铃快照');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '5 无页面错误');
  }

  /* 6. 计时器：同时到点只响一次；排队仍在同一拥有者内完成 */
  {
    const c1 = createApp('#/timer', seedDueTimer(true));
    const c2 = createApp('#/timer', (w) => cloneAll(c1.window, w));
    const T0 = Date.now();
    let n1 = T0 + 5000, n2 = n1;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const T1 = c1.F.pages.timer, T2 = c2.F.pages.timer;
    T1.tick();
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '6 拥有者计时器 1 响铃');
    eq(T1._test.pending().length, 1, '6 第二个到点计时器进入排队');
    eq(c1.F.store.get('timers').length, 0, '6 拥有者清理到点计时器');
    ok(c1.$('#timerRingOverlay'), '6 拥有者显示计时器浮层');
    eq(a1.start.length, 1, '6 拥有者启动 1 次计时器铃声');
    const owner = read(c1.window, 'timerRingOwner');
    ok(owner && owner.id, '6 写入计时器响铃租约');
    sync(c1, c2);
    T2.tick();
    eq(T2._test.ringing(), null, '6 跟随页不响铃');
    eq(T2._test.pending().length, 0, '6 跟随页不排队');
    eq(a2.start.length, 0, '6 跟随页不启动铃声');
    ok(!c2.$('#timerRingOverlay'), '6 跟随页不显示浮层');
    ok(!!read(c2.window, 'timerRing') && read(c2.window, 'timerRing').ringing.id === 1 && read(c2.window, 'timerRing').pending.length === 1, '6 跟随页不破坏共享响铃快照');
    eq(read(c2.window, 'timerRingOwner').id, owner.id, '6 跟随页不篡改租约');
    sync(c2, c1);
    // 拥有者停止第一个 → 自动响第二个，仍在同一页
    T1._test.stopRinging();
    ok(T1._test.ringing() && T1._test.ringing().id === 2, '6 停止后自动响排队的计时器 2');
    eq(T1._test.pending().length, 0, '6 排队清空');
    eq(a1.start.length, 2, '6 同一拥有者接着启动第二次铃声');
    T1._test.stopRinging();
    eq(T1._test.ringing(), null, '6 全部停止后无响铃');
    eq(read(c1.window, 'timerRing'), null, '6 全部停止后共享快照清除');
    eq(read(c1.window, 'timerRingOwner'), null, '6 全部停止后租约释放');
    sync(c1, c2);
    T2.tick();
    eq(T2._test.ringing(), null, '6 停止同步后跟随页不补响');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '6 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 7. 计时器关页释放租约 → 另一页接手；失联租约过期 → 接管并让旧页停声 */
  {
    const c1 = createApp('#/timer', seedDueTimer(false));
    const c2 = createApp('#/timer', (w) => cloneAll(c1.window, w));
    const T0 = Date.now();
    let n1 = T0 + 5000, n2 = n1;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const T1 = c1.F.pages.timer, T2 = c2.F.pages.timer;
    T1.tick();
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '7 第一页计时器已响');
    sync(c1, c2);
    T2.tick();
    eq(T2._test.ringing(), null, '7 第二页保持静默');
    c1.F.pages.timer._releaseOwner();
    eq(c1.window.localStorage.getItem(P + 'timerRingOwner'), null, '7 关页释放计时器租约');
    ok(c1.window.localStorage.getItem(P + 'timerRing') !== null, '7 关页保留计时器响铃快照');
    sync(c1, c2);
    n2 = T0 + 5100;
    T2.tick();
    ok(T2._test.ringing() && T2._test.ringing().id === 1, '7 关页后第二页接手计时器响铃');
    eq(a2.start.length, 1, '7 接手页启动铃声');
    ok(c2.$('#timerRingOverlay'), '7 接手页显示浮层');
    ok(read(c2.window, 'timerRingOwner') && read(c2.window, 'timerRingOwner').id !== read(c1.window, 'timerRingOwner'), '7 接手页写入自己的租约');
    sync(c2, c1);
    const newOwner = read(c2.window, 'timerRingOwner').id;
    n1 = T0 + 5200;
    T1.tick();
    eq(T1._test.ringing(), null, '7 旧页收到新租约后停声');
    ok(a1.stop.length >= 1, '7 旧页调用 stopAlarmLoop');
    ok(!c1.$('#timerRingOverlay'), '7 旧页浮层关闭');
    eq(read(c1.window, 'timerRingOwner').id, newOwner, '7 旧页不抢租约');
    eq(T2._test.ringing().id, 1, '7 新拥有者继续响铃');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '7 无页面错误');
  }

  /* 8. 计时器租约过期接管：9 秒无心跳后另一页接手，旧页恢复即降级；停止后不复活 */
  {
    const c1 = createApp('#/timer', seedDueTimer(false));
    const c2 = createApp('#/timer', (w) => cloneAll(c1.window, w));
    const T0 = Date.now();
    let n1 = T0 + 5000, n2 = n1;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const T1 = c1.F.pages.timer, T2 = c2.F.pages.timer;
    T1.tick();
    sync(c1, c2);
    T2.tick();
    eq(T2._test.ringing(), null, '8 初始仅第一页响铃');
    n1 = T0 + 14000; n2 = T0 + 14000;
    T2.tick();
    ok(T2._test.ringing() && T2._test.ringing().id === 1, '8 租约过期后第二页接手计时器');
    eq(a2.start.length, 1, '8 第二页启动铃声');
    ok(read(c2.window, 'timerRingOwner') && read(c2.window, 'timerRingOwner').id !== read(c1.window, 'timerRingOwner'), '8 租约换主');
    const newOwner = read(c2.window, 'timerRingOwner').id;
    sync(c2, c1);
    n1 = T0 + 14500;
    T1.tick();
    eq(T1._test.ringing(), null, '8 旧页检测到新租约后停声');
    ok(a1.stop.length >= 1, '8 旧页停声调用');
    ok(!c1.$('#timerRingOverlay'), '8 旧页浮层关闭');
    eq(read(c1.window, 'timerRingOwner').id, newOwner, '8 旧页不抢租约');
    ok(!!read(c1.window, 'timerRing') && read(c1.window, 'timerRing').ringing.id === 1, '8 旧页不抹掉共享响铃快照');
    T2._test.stopRinging();
    eq(T2._test.ringing(), null, '8 新拥有者停止后无响铃');
    eq(read(c2.window, 'timerRing'), null, '8 停止后共享快照清除');
    eq(read(c2.window, 'timerRingOwner'), null, '8 停止后租约释放');
    sync(c2, c1);
    T1.tick();
    eq(T1._test.ringing(), null, '8 旧页不再补响');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '8 无页面错误');
  }

  /* 9. 跨标签页重置计时器：清掉 timerRing/租约，旧拥有者停声且不复活 */
  {
    const c1 = createApp('#/timer', seedDueTimer(false));
    const c2 = createApp('#/timer', (w) => cloneAll(c1.window, w));
    const T0 = Date.now();
    let n1 = T0 + 5000, n2 = n1;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const T1 = c1.F.pages.timer, T2 = c2.F.pages.timer;
    T1.tick();
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '9 第一页计时器已响');
    sync(c1, c2);
    T2.tick();
    T2.resetRuntime();
    eq(c2.window.localStorage.getItem(P + 'timerRing'), null, '9 重置页清除计时器响铃快照');
    eq(c2.window.localStorage.getItem(P + 'timerRingOwner'), null, '9 重置页清除计时器响铃租约');
    sync(c2, c1);
    n1 = T0 + 5500;
    T1.tick();
    eq(T1._test.ringing(), null, '9 旧拥有者收到共享快照消失后停声');
    ok(a1.stop.length >= 1, '9 旧拥有者停声调用');
    ok(!c1.$('#timerRingOverlay'), '9 旧拥有者浮层关闭');
    eq(c1.window.localStorage.getItem(P + 'timerRing'), null, '9 旧拥有者不写回空快照');
    eq(c1.window.localStorage.getItem(P + 'timerRingOwner'), null, '9 旧拥有者不写回租约');
    n1 = T0 + 6000;
    T1.tick();
    eq(c1.window.localStorage.getItem(P + 'timerRing'), null, '9 后续 tick 仍不复活');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '9 无页面错误');
  }

  /* 10. 版本与离线清单一致 */
  {
    const c = createApp('#/alarm');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '10 F.VERSION=2.6.9.14.9.1.1.1.2');
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(m.version, '2.6.9.14.9.1.1.1.2', '10 manifest.version=2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(m.assets) && m.assets.length === 40, '10 manifest 资源 40 项');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(/CACHE_VERSION\s*=\s*'flowin-v2\.6\.9\.14\.9\.1\.1\.1\.2'/.test(sw), '10 sw CACHE_VERSION=2.6.9.14.9.1.1.1.2');
    ok(/<script[^>]+src="[^"]+\?v=2\.6\.9\.14\.9\.1\.1\.1\.2"/.test(HTML), '10 index.html 引用 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.6') < 0, '10 index.html 无旧版本引用');
    eq(c.pageErrors.length, 0, '10 无页面错误');
  }

  console.log((fail ? '  ' : '') + '本地深度复查第二十四轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });