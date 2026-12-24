'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十五轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 闹钟：storage 事件即时交接/停声，不再等后台被节流的 1 秒 tick。
 * 2 闹钟：外部拥有者接管或共享响铃快照被跨页清除时，旧页立刻停声关层且不写回。
 * 3 计时器：storage 事件即时交接/停声/清快照不复活。
 * 4 计时器铃声设置即时生效：本页与另一标签页修改 timerRingtone 后，正在响铃的页面立刻静音/恢复铃声；
 *   修改无关设置或未响铃时不误触发音频。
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
function seedAlarm(w) {
  put(w, 'alarms', [{
    id: 1, label: '起床', hour: 7, minute: 0, repeatMode: 1, repeatDays: [], date: '',
    enabled: true, ringtone: '', snoozeMinutes: 5, snoozeTimes: 3
  }]);
}
function seedDueTimer(w) {
  const due = Date.now() + 1000;
  put(w, 'timers', [{ id: 1, totalSec: 300, running: true, endAt: due, remainMs: 1000 }]);
}
const BASE_MS = new Date(2026, 11, 24, 7, 0, 5, 0).getTime();

async function run() {
  /* 1. 闹钟：拥有者关页释放 → storage 事件让第二页立即接手（不调用 tick/checkAlarms） */
  {
    const c1 = createApp('#/alarm', seedAlarm);
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    let n1 = BASE_MS, n2 = BASE_MS;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const A1 = c1.F.pages.alarm, A2 = c2.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    ok(A1._test.ringing() && A1._test.ringing().alarm.id === 1, '1 第一页闹钟已响');
    sync(c1, c2);
    eq(A2._test.ringing(), null, '1 第二页收到快照但仍静默（外部租约有效）');
    c1.F.pages.alarm._releaseOwner();
    sync(c1, c2, P + 'alarmRingOwner');
    ok(A2._test.ringing() && A2._test.ringing().alarm.id === 1, '1 租约移除事件后第二页立即接手响铃（无需 checkAlarms）');
    eq(a2.start.length, 1, '1 接手页只启动一次铃声');
    ok(c2.$('#alarmRingOverlay'), '1 接手页显示响铃浮层');
    eq(A1._test.ringing().alarm.id, 1, '1 已关页的第一页内存不参与判断（无 tick 不操作它）');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '1 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 2. 闹钟：新拥有者接管 → 旧拥有者仅凭 storage 事件立即停声关层，不写回不抢租约 */
  {
    const c1 = createApp('#/alarm', seedAlarm);
    const c2 = createApp('#/alarm', (w) => cloneAll(c1.window, w));
    let n1 = BASE_MS, n2 = BASE_MS;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const A1 = c1.F.pages.alarm, A2 = c2.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    sync(c1, c2);
    eq(A2._test.ringing(), null, '2 第二页初始静默');
    c1.F.pages.alarm._releaseOwner();
    sync(c1, c2, P + 'alarmRingOwner');
    const owner2 = read(c2.window, 'alarmRingOwner');
    ok(A2._test.ringing() && owner2 && owner2.id, '2 第二页接手并持有新租约');
    const start2 = a2.start.length;
    // 把新拥有者的共享状态同步到旧页并触发 storage 事件；旧页不调用任何 tick
    cloneAll(c2.window, c1.window);
    fireStorage(c1, P + 'alarmRingOwner');
    eq(A1._test.ringing(), null, '2 旧页仅凭 storage 事件立即停声');
    ok(a1.stop.length >= 1, '2 旧页调用停止铃声');
    ok(!c1.$('#alarmRingOverlay'), '2 旧页浮层立即关闭');
    eq(read(c1.window, 'alarmRingOwner').id, owner2.id, '2 旧页不抢回租约');
    ok(!!read(c1.window, 'alarmRing') && read(c1.window, 'alarmRing').ringing.alarmId === 1, '2 旧页不抹共享响铃快照');
    eq(A2._test.ringing().alarm.id, 1, '2 新拥有者不受影响继续响');
    eq(a2.start.length, start2, '2 新拥有者不重复起铃');
    // 无关 storage 事件不应把正常响铃的页面停掉
    fireStorage(c2, P + 'settings');
    ok(A2._test.ringing() && A2._test.ringing().alarm.id === 1, '2 无关 storage 事件不影响响铃');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '2 无页面错误');
  }

  /* 3. 闹钟：共享响铃快照被另一个标签页清除 → 旧拥有者仅凭 storage 事件立即停声且不复活 */
  {
    const c1 = createApp('#/alarm', seedAlarm);
    let n1 = BASE_MS;
    c1.window.Date.now = () => n1;
    const a1 = spyAudio(c1);
    const A1 = c1.F.pages.alarm;
    A1._test.checkAlarms(new Date(n1));
    ok(A1._test.ringing() && A1._test.ringing().alarm.id === 1, '3 闹钟已响');
    // 模拟其他标签页清空响铃：共享存储里 alarmRing 被删，旧页收到 storage 事件
    c1.window.localStorage.removeItem(P + 'alarmRing');
    fireStorage(c1, P + 'alarmRing');
    eq(A1._test.ringing(), null, '3 共享快照清除事件后立即停声');
    ok(a1.stop.length >= 1, '3 调用停止铃声');
    ok(!c1.$('#alarmRingOverlay'), '3 浮层关闭');
    eq(c1.window.localStorage.getItem(P + 'alarmRing'), null, '3 旧页不写回空响铃快照');
    n1 = BASE_MS + 61000;
    A1._test.checkAlarms(new Date(n1));
    eq(c1.window.localStorage.getItem(P + 'alarmRing'), null, '3 下一分钟 tick 仍不复活');
    eq(c1.pageErrors.length, 0, '3 无页面错误 ' + c1.pageErrors.join('|'));
  }

  /* 4. 计时器：storage 事件即时交接；新拥有者接管后旧页立即停声；清共享快照立即停声 */
  {
    const c1 = createApp('#/timer', seedDueTimer);
    const c2 = createApp('#/timer', (w) => cloneAll(c1.window, w));
    const T0 = Date.now();
    let n1 = T0 + 5000, n2 = n1;
    c1.window.Date.now = () => n1; c2.window.Date.now = () => n2;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const T1 = c1.F.pages.timer, T2 = c2.F.pages.timer;
    T1.tick();
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '4 第一页计时器已响');
    sync(c1, c2);
    eq(T2._test.ringing(), null, '4 第二页初始静默');
    c1.F.pages.timer._releaseOwner();
    sync(c1, c2, P + 'timerRingOwner');
    ok(T2._test.ringing() && T2._test.ringing().id === 1, '4 租约移除事件后第二页立即接手（无需 tick）');
    eq(a2.start.length, 1, '4 接手页启动一次铃声');
    ok(c2.$('#timerRingOverlay'), '4 接手页显示浮层');
    const owner2 = read(c2.window, 'timerRingOwner');
    cloneAll(c2.window, c1.window);
    fireStorage(c1, P + 'timerRingOwner');
    eq(T1._test.ringing(), null, '4 旧页仅凭 storage 事件立即停声');
    ok(a1.stop.length >= 1, '4 旧页调用停止铃声');
    ok(!c1.$('#timerRingOverlay'), '4 旧页浮层关闭');
    eq(read(c1.window, 'timerRingOwner').id, owner2.id, '4 旧页不抢租约');
    ok(!!read(c1.window, 'timerRing') && read(c1.window, 'timerRing').ringing.id === 1, '4 旧页不抹共享快照');
    // 共享快照被清除 → 新拥有者也即时停声
    c2.window.localStorage.removeItem(P + 'timerRing');
    fireStorage(c2, P + 'timerRing');
    eq(T2._test.ringing(), null, '4 共享快照清除事件后立即停声');
    ok(!c2.$('#timerRingOverlay'), '4 浮层关闭');
    eq(c2.window.localStorage.getItem(P + 'timerRing'), null, '4 不写回空快照');
    T2.tick();
    eq(c2.window.localStorage.getItem(P + 'timerRing'), null, '4 后续 tick 仍不复活');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '4 无页面错误');
  }

  /* 5. 计时器铃声即时生效：本页改设置立即停/启正在响的铃声；无关设置不误触发；另一标签页改设置本页即时生效 */
  {
    const c1 = createApp('#/timer', seedDueTimer);
    const T0 = Date.now();
    let n1 = T0 + 5000;
    c1.window.Date.now = () => n1;
    const a1 = spyAudio(c1);
    const T1 = c1.F.pages.timer;
    const setTone = (c, tone) => c.F.store.set('settings', Object.assign({}, c.F.store.get('settings'), { timerRingtone: tone }));
    // 未响铃时改铃声不触发任何音频调用
    setTone(c1, '无铃声');
    eq(a1.start.length, 0, '5 未响铃切静音不启铃');
    eq(a1.stop.length, 0, '5 未响铃切静音不停铃');
    T1.tick();
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '5 静音设置下计时器仍正常进入响铃状态（浮层可见）');
    eq(a1.start.length, 0, '5 静音起响不启动音频');
    ok(c1.$('#timerRingOverlay'), '5 静音仍有响铃浮层');
    // 响铃中改为系统铃声 → 立即开始播放
    setTone(c1, '系统铃声');
    eq(a1.start.length, 1, '5 响铃中改系统铃声立即起铃');
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '5 改铃声不打断响铃浮层');
    // 无关设置变化不重复起铃/停铃
    c1.F.store.set('settings', Object.assign({}, c1.F.store.get('settings'), { fontScale: 1 }));
    eq(a1.start.length, 1, '5 无关设置不重复起铃');
    eq(a1.stop.length, 0, '5 无关设置不停铃');
    // 响铃中改静音 → 立即停止音频
    setTone(c1, '无铃声');
    eq(a1.stop.length, 1, '5 响铃中改静音立即停铃');
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '5 静音后响铃状态与浮层保留');
    setTone(c1, '系统铃声');
    eq(a1.start.length, 2, '5 静音改回系统铃声再次立即起铃');
    T1._test.stopRinging();
    setTone(c1, '无铃声');
    eq(a1.start.length, 2, '5 停止响铃后改设置不再起铃');
    eq(c1.pageErrors.length, 0, '5 无页面错误 ' + c1.pageErrors.join('|'));
  }

  /* 6. 跨标签页改计时器铃声：另一页修改 settings 后，正在响铃的拥有者页立即停声/恢复 */
  {
    const c1 = createApp('#/timer', seedDueTimer);
    const c2 = createApp('#/timer', (w) => cloneAll(c1.window, w));
    const T0 = Date.now();
    let n1 = T0 + 5000;
    c1.window.Date.now = () => n1;
    const a1 = spyAudio(c1), a2 = spyAudio(c2);
    const T1 = c1.F.pages.timer;
    T1.tick();
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '6 第一页计时器已响');
    eq(a1.start.length, 1, '6 默认铃声启动一次');
    sync(c1, c2);
    eq(c2.F.pages.timer._test.ringing(), null, '6 第二页保持跟随静默');
    const setTone = (c, tone) => {
      c.F.store.set('settings', Object.assign({}, c.F.store.get('settings'), { timerRingtone: tone }));
      c.F.store.saveNow();
    };
    // 第二页切静音并同步共享存储 → 第一页通过 storage 事件刷新设置并立即停铃
    setTone(c2, '无铃声');
    cloneAll(c2.window, c1.window);
    fireStorage(c1, P + 'settings');
    eq(a1.stop.length, 1, '6 另一页切静音后拥有页立即停铃');
    ok(T1._test.ringing() && T1._test.ringing().id === 1, '6 拥有页响铃状态保留');
    eq(a2.start.length, 0, '6 跟随页不因设置变化起铃');
    // 第二页切回系统铃声 → 拥有页立即恢复响铃音频
    setTone(c2, '系统铃声');
    cloneAll(c2.window, c1.window);
    fireStorage(c1, P + 'settings');
    eq(a1.start.length, 2, '6 另一页恢复铃声后拥有页立即起铃');
    eq(a2.start.length, 0, '6 跟随页始终不抢响铃');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '6 无页面错误');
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
    ok(HTML.indexOf('?v=2.6.9.14.7') < 0, '7 index.html 无旧版本引用');
    eq(c.pageErrors.length, 0, '7 无页面错误');
  }

  console.log((fail ? '  ' : '') + '本地深度复查第二十五轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });