'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十八轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 秒表外部清空（localStorage.clear 的 key=null storage 事件）立即复位并上锁，关页不复活旧会话。
 * 2 没收到 storage 事件也识别磁盘会话已被删除：点计次/重置不把过期内存写回，点开始则从零重新开始。
 * 3 秒表操作前读取最新快照后同步刷新界面：另一页新增计次/暂停后，本页点暂停、计次、复制、重置立即反映真实状态。
 * 4 秒表计次导出 .txt 文件（含导出时间、已计时长、逐条单段/总计），下载不支持时自动降级为复制文本。
 * 5 世界时钟隐藏/休眠回前台（visibilitychange/focus/pageshow）立即校准，不再等被节流的 500ms 定时器。
 * 6 H20-2：闹钟/计时器响铃拥有页切后台瞬间把租约 vis 改 false，可见页立即接手/隐藏页单独仍响，回前台租约立即恢复。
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
const pad = (n) => String(n).padStart(2, '0');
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
function copySwRaw(srcWin, dstWin) {
  const raw = srcWin.localStorage.getItem(P + 'swSession');
  if (raw == null) dstWin.localStorage.removeItem(P + 'swSession');
  else dstWin.localStorage.setItem(P + 'swSession', raw);
}
function fireStorage(c, key) {
  const ev = new c.window.Event('storage');
  Object.defineProperty(ev, 'key', { value: key });
  c.window.dispatchEvent(ev);
}
function createApp(hash, seed) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin' + (hash || '#/clock/stopwatch'), pretendToBeVisual: true, virtualConsole: vc });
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
  ctx.$$ = (sel) => Array.from(ctx.doc.querySelectorAll(sel));
  return ctx;
}
const T0 = new Date(2026, 11, 24, 10, 20, 30, 0).getTime();

async function run() {
  /* 1. 外部清空 localStorage（key=null）：秒表复位并上锁，关页不复活 */
  {
    let now = T0;
    const c = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => now; });
    const SW = c.F.pages.stopwatch;
    c.$('#swToggle').click();
    now = T0 + 3000;
    c.$('#swLap').click();
    eq(SW._state.running, true, '1 清空前秒表运行中');
    eq(SW._state.laps.length, 1, '1 清空前已有 1 条计次');
    c.window.localStorage.clear();
    fireStorage(c, null);
    eq(SW._state.running, false, '1 key=null 清空事件后停止');
    eq(SW._state.elapsedMs, 0, '1 清空后用时归零');
    eq(SW._state.laps.length, 0, '1 清空后计次清空');
    eq(c.$$('#swLaps .lap-row').length, 0, '1 计次列表清空');
    eq((c.$('#swTime').textContent || '').trim(), '00:00.00', '1 界面时间归零');
    eq((c.$('#swToggle').textContent || '').trim(), '开始', '1 按钮回开始');
    eq(c.$('#swExportLaps').disabled, true, '1 导出按钮禁用');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    eq(c.window.localStorage.getItem(P + 'swSession'), null, '1 关页不复活 swSession');
    now = T0 + 5000;
    c.$('#swToggle').click();
    now = T0 + 6000;
    c.$('#swToggle').click();
    const snap = JSON.parse(c.window.localStorage.getItem(P + 'swSession'));
    ok(snap && snap.running === false && Math.round(snap.elapsedMs) === 1000 && snap.laps.length === 0, '1 清空后重新开始/暂停正常保存新会话');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 没收到 storage 事件但磁盘键已删除：计数/重置不复活，开始可重新起跑 */
  {
    let now = T0;
    const c = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => now; });
    const SW = c.F.pages.stopwatch;
    c.$('#swToggle').click();
    now = T0 + 2500;
    c.$('#swLap').click();
    c.window.localStorage.removeItem(P + 'swSession'); // 外部清空，不派发 storage 事件
    c.$('#swLap').click();
    eq(SW._state.running, false, '2 点计次前发现磁盘会话消失，秒表复位');
    eq(SW._state.elapsedMs, 0, '2 用时归零');
    eq(SW._state.laps.length, 0, '2 计次清空');
    eq(c.window.localStorage.getItem(P + 'swSession'), null, '2 计次不会把过期状态写回磁盘');
    eq((c.$('#swTime').textContent || '').trim(), '00:00.00', '2 界面立即归零');
    eq((c.$('#swToggle').textContent || '').trim(), '开始', '2 按钮回开始');
    eq(c.$('#swLap').disabled, true, '2 计次按钮禁用');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    eq(c.window.localStorage.getItem(P + 'swSession'), null, '2 关页不复活 swSession');
    c.$('#swToggle').click();
    eq(SW._state.running, true, '2 用户主动点开始可重新起跑');
    const snap = JSON.parse(c.window.localStorage.getItem(P + 'swSession'));
    ok(snap && snap.running === true && snap.laps.length === 0 && Math.round(snap.elapsedMs) === 0, '2 新会话从零开始');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 跨页无 storage 事件：暂停/计次/复制/重置前先吸收最新快照并同步刷新界面 */
  {
    let tA = T0, tB = T0 + 2000;
    const cA = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => tA; });
    cA.$('#swToggle').click();
    tA = T0 + 2000;
    cA.$('#swLap').click();
    const cB = createApp('#/clock/stopwatch', (w) => { cloneAll(cA.window, w); w.Date.now = () => tB; });
    const SA = cA.F.pages.stopwatch, SB = cB.F.pages.stopwatch;
    eq(SB._state.running, true, '3 B 初始镜像运行中');
    eq(SB._state.laps.length, 1, '3 B 初始镜像 1 条计次');

    // A 再记一条；不派发 storage 事件；B 点暂停 → 必须先吸收 A 的 2 条计次，再暂停并立即渲染 2 条计次
    tA = T0 + 5000;
    cA.$('#swLap').click();
    copySwRaw(cA.window, cB.window);
    tB = T0 + 5000;
    cB.$('#swToggle').click();
    eq(SB._state.running, false, '3 B 点暂停后状态为暂停');
    eq(SB._state.laps.length, 2, '3 B 暂停后保留 A 新增的第 2 条计次');
    eq(cB.$$('#swLaps .lap-row').length, 2, '3 B 暂停后计次列表立即渲染 2 条');
    eq((cB.$('#swTime').textContent || '').trim(), '00:05.00', '3 B 暂停后时间立即显示 5 秒');
    eq((cB.$('#swToggle').textContent || '').trim(), '继续', '3 B 按钮变为继续');
    const diskPaused = JSON.parse(cB.window.localStorage.getItem(P + 'swSession'));
    ok(diskPaused && diskPaused.running === false && Math.round(diskPaused.elapsedMs) === 5000 && diskPaused.laps.length === 2, '3 B 暂停快照含 2 条计次');

    // A 暂停后 B 仍显示运行中；不派发事件，B 点计次 → 先吸收 A 的暂停态并刷新界面，不再误记计次
    let tA2 = T0, tB2 = T0 + 2000;
    const cA2 = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => tA2; });
    cA2.$('#swToggle').click();
    tA2 = T0 + 2000;
    cA2.$('#swLap').click();
    const cB2 = createApp('#/clock/stopwatch', (w) => { cloneAll(cA2.window, w); w.Date.now = () => tB2; });
    const SB2 = cB2.F.pages.stopwatch;
    tA2 = T0 + 4000;
    cA2.$('#swToggle').click(); // A 暂停在 4 秒
    const rawPaused = cA2.window.localStorage.getItem(P + 'swSession');
    cB2.window.localStorage.setItem(P + 'swSession', rawPaused);
    tB2 = T0 + 4000;
    cB2.$('#swLap').click(); // B 还以为是运行中，点计次
    eq(SB2._state.running, false, '3.2 B 点计次前吸收 A 暂停态');
    eq(SB2._state.laps.length, 1, '3.2 B 没在暂停态误加第 2 条计次');
    eq((cB2.$('#swTime').textContent || '').trim(), '00:04.00', '3.2 B 界面立即显示暂停时间 4 秒');
    eq((cB2.$('#swToggle').textContent || '').trim(), '继续', '3.2 B 按钮立即同步为继续');
    eq(cB2.$('#swLap').disabled, true, '3.2 B 计次按钮立即禁用');
    eq(cB2.window.localStorage.getItem(P + 'swSession'), rawPaused, '3.2 B 不覆盖 A 的暂停快照');

    // 复制前先吸收最新快照：B 只看到 1 条计次时点击复制，实际复制 A 新增的第 2 条
    let tA3 = T0, tB3 = T0 + 2000;
    const cA3 = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => tA3; });
    cA3.$('#swToggle').click();
    tA3 = T0 + 2000;
    cA3.$('#swLap').click();
    const cB3 = createApp('#/clock/stopwatch', (w) => { cloneAll(cA3.window, w); w.Date.now = () => tB3; });
    tA3 = T0 + 5000;
    cA3.$('#swLap').click();
    cB3.window.localStorage.setItem(P + 'swSession', cA3.window.localStorage.getItem(P + 'swSession'));
    let copied = null;
    cB3.F.util.copyText = function (text) { copied = text; return Promise.resolve(true); };
    cB3.F.ui.toast = function () {};
    cB3.$('#swCopyLaps').click();
    await Promise.resolve();
    ok(copied && copied.indexOf('计次 2') >= 0, '3.3 复制前吸收最新快照，包含 A 新增第 2 条: ' + copied);
    eq(cB3.$$('#swLaps .lap-row').length, 2, '3.3 复制后界面计次列表同步为 2 条');

    // 重置前先吸收 A 的清空快照：B 过期非空也不弹确认、不覆盖
    let tA4 = T0, tB4 = T0 + 2000;
    const cA4 = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => tA4; });
    cA4.$('#swToggle').click();
    tA4 = T0 + 2000;
    cA4.$('#swLap').click();
    const cB4 = createApp('#/clock/stopwatch', (w) => { cloneAll(cA4.window, w); w.Date.now = () => tB4; });
    const SB4 = cB4.F.pages.stopwatch;
    tA4 = T0 + 3000;
    cA4.F.pages.stopwatch._reset();
    const rawEmpty = cA4.window.localStorage.getItem(P + 'swSession');
    cB4.window.localStorage.setItem(P + 'swSession', rawEmpty);
    let confirmCalls = 0;
    cB4.F.ui.confirm = function () { confirmCalls++; return Promise.resolve(false); };
    cB4.$('#swReset').click();
    eq(confirmCalls, 0, '3.4 B 重置前发现磁盘已清空，不再弹确认框');
    eq(SB4._state.laps.length, 0, '3.4 B 状态同步为空');
    eq((cB4.$('#swTime').textContent || '').trim(), '00:00.00', '3.4 B 界面归零');
    eq(cB4.$('#swReset').disabled, true, '3.4 B 重置按钮禁用');
    eq(cB4.window.localStorage.getItem(P + 'swSession'), rawEmpty, '3.4 B 不覆盖 A 的清空快照');
    eq(cA.pageErrors.length + cB.pageErrors.length + cA2.pageErrors.length + cB2.pageErrors.length + cA3.pageErrors.length + cB3.pageErrors.length + cA4.pageErrors.length + cB4.pageErrors.length, 0, '3 无页面错误');
  }

  /* 4. 计次导出 .txt：内容完整、文件名、降级复制 */
  {
    let now = T0;
    const c = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => now; });
    const SW = c.F.pages.stopwatch;
    eq(c.$('#swExportLaps').disabled, true, '4 无计次时导出禁用');
    c.$('#swToggle').click();
    now = T0 + 1234;
    c.$('#swLap').click();
    eq(c.$('#swExportLaps').disabled, false, '4 有计次后导出可用');
    now = T0 + 5678;
    c.$('#swLap').click();
    const text = SW._lapsExportText();
    ok(text.indexOf('随心流 Flowin · 秒表计次') === 0, '4 导出文本标题');
    ok(text.indexOf('导出时间：2026-12-24 10:20:35') >= 0, '4 导出时间使用本地时间');
    ok(text.indexOf('已计时长：00:05.67') >= 0, '4 导出文本含已计时长: ' + text);
    ok(text.indexOf('计次数量：2 条') >= 0, '4 导出文本含计次数量');
    ok(text.indexOf('计次 1\t单段 00:01.23\t总计 00:01.23') >= 0, '4 导出文本含第 1 条单段/总计');
    ok(text.indexOf('计次 2\t单段 00:04.44\t总计 00:05.67') >= 0, '4 导出文本含第 2 条单段/总计');
    ok(text.indexOf('\r\n') >= 0 && text.slice(-2) === '\r\n', '4 导出文本使用 Windows 记事本友好 CRLF');

    let dl = null;
    c.F.util.download = function (filename, content, mime) { dl = { filename: filename, content: content, mime: mime }; return true; };
    const toasts = [];
    c.F.ui.toast = function (msg) { toasts.push(msg); };
    c.$('#swExportLaps').click();
    ok(dl && dl.filename === 'flowin-stopwatch-20261224-102035.txt', '4 导出文件名含日期时间: ' + (dl && dl.filename));
    eq(dl && dl.content, text, '4 导出内容与文本一致');
    eq(dl && dl.mime, 'text/plain;charset=utf-8', '4 导出 MIME 为 UTF-8 文本');
    ok(toasts.length === 1 && toasts[0].indexOf('已导出 2 条计次') >= 0, '4 导出成功 toast');

    c.F.util.download = function () { return false; };
    let copiedText = null;
    c.F.util.copyText = function (t) { copiedText = t; return Promise.resolve(true); };
    toasts.length = 0;
    c.$('#swExportLaps').click();
    await Promise.resolve();
    await Promise.resolve();
    eq(copiedText, SW._lapsText(), '4 下载不可用时降级复制计次文本');
    ok(toasts.length === 1 && toasts[0].indexOf('已复制计次文本') >= 0, '4 降级提示 toast: ' + toasts.join('|'));

    c.F.util.download = function () { return false; };
    c.F.util.copyText = function () { return Promise.resolve(false); };
    toasts.length = 0;
    c.$('#swExportLaps').click();
    await Promise.resolve();
    await Promise.resolve();
    ok(toasts.length === 1 && toasts[0].indexOf('导出失败') >= 0, '4 下载与复制都失败时提示导出失败');

    SW._reset();
    eq(c.$('#swExportLaps').disabled, true, '4 重置后导出重新禁用');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 世界时钟回前台立即校准（隐藏标签页节流 500ms 定时器） */
  {
    let now = T0;
    const c = createApp('#/clock/world', (w) => { put(w, 'settings', { showSecond: false }); w.Date.now = () => now; });
    const mainId = c.F.store.get('mainCityId');
    const mainCity = c.F.store.get('cities').filter((x) => x.id === mainId)[0];
    const expectTime = (ts) => { const p = c.F.util.cityParts(ts, mainCity); return pad(p.h) + ':' + pad(p.mi); };
    const initial = c.$('#worldDigital').textContent;
    eq(initial, expectTime(T0), '5 初始主城数字时间');
    let vis = 'hidden';
    Object.defineProperty(c.doc, 'visibilityState', { configurable: true, get: () => vis });
    now = T0 + 2 * 3600000 + 5 * 60000; // 12:25:30
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    eq(c.$('#worldDigital').textContent, initial, '5 隐藏页 visibilitychange 不空刷');
    vis = 'visible';
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    eq(c.$('#worldDigital').textContent, expectTime(now), '5 回前台 visibilitychange 立即校准');
    now += 3 * 60000;
    c.window.dispatchEvent(new c.window.Event('focus'));
    eq(c.$('#worldDigital').textContent, expectTime(now), '5 window focus 立即校准');
    now += 4 * 60000;
    c.window.dispatchEvent(new c.window.Event('pageshow'));
    eq(c.$('#worldDigital').textContent, expectTime(now), '5 pageshow 立即校准');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. H20-2：响铃拥有页切后台立即把租约 vis 标 false，可见页无需等 8 秒 TTL 即可接手 */
  {
    const BASE_MS = new Date(2026, 11, 24, 7, 0, 5, 0).getTime();
    let nA = BASE_MS, nB = BASE_MS;
    const seed = (w) => {
      put(w, 'alarms', [{ id: 1, label: '起床', hour: 7, minute: 0, repeatMode: 1, repeatDays: [], date: '', enabled: true, ringtone: '', snoozeMinutes: 5, snoozeTimes: 3 }]);
      w.Date.now = () => nA;
    };
    const cA = createApp('#/clock/alarm', seed);
    const cB = createApp('#/clock/alarm', (w) => { cloneAll(cA.window, w); w.Date.now = () => nB; });
    const AA = cA.F.pages.alarm, AB = cB.F.pages.alarm;
    const audioB = { start: 0, stop: 0 };
    cB.F.audio.startAlarmLoop = function () { audioB.start++; };
    cB.F.audio.stopAlarmLoop = function () { audioB.stop++; };
    AA._test.checkAlarms(new Date(nA));
    ok(AA._test.ringing() && AA._test.ringing().alarm.id === 1, '6 闹钟可见拥有页到点响铃');
    let owner = JSON.parse(cA.window.localStorage.getItem(P + 'alarmRingOwner'));
    eq(owner.vis, true, '6 可见拥有页租约 vis=true');
    let hiddenA = false;
    Object.defineProperty(cA.doc, 'visibilityState', { configurable: true, get: () => hiddenA ? 'hidden' : 'visible' });
    hiddenA = true;
    nA = BASE_MS + 100;
    cA.doc.dispatchEvent(new cA.window.Event('visibilitychange'));
    owner = JSON.parse(cA.window.localStorage.getItem(P + 'alarmRingOwner'));
    eq(owner.vis, false, '6 拥有页切后台瞬间写回租约 vis=false');
    ok(AA._test.ringing() && !!cA.$('#alarmRingOverlay'), '6 只有隐藏页时继续响铃不误停');
    // 距离旧租约写入仅 100ms（远小于 8 秒 TTL），可见页 B 经 storage 事件就立即接手
    cB.window.localStorage.setItem(P + 'alarmRingOwner', cA.window.localStorage.getItem(P + 'alarmRingOwner'));
    cB.window.localStorage.setItem(P + 'alarmRing', cA.window.localStorage.getItem(P + 'alarmRing'));
    fireStorage(cB, P + 'alarmRingOwner');
    fireStorage(cB, P + 'alarmRing');
    nB = BASE_MS + 100;
    ok(AB._test.ringing() && AB._test.ringing().alarm.id === 1, '6 可见页 B 不用等 8 秒 TTL 立即接手');
    ok(!!cB.$('#alarmRingOverlay'), '6 可见页 B 显示响铃浮层');
    eq(audioB.start, 1, '6 可见页 B 只启动 1 次铃声');
    // 隐藏旧主 A 收到新主 storage 事件立即停铃关层
    cA.window.localStorage.setItem(P + 'alarmRingOwner', cB.window.localStorage.getItem(P + 'alarmRingOwner'));
    cA.window.localStorage.setItem(P + 'alarmRing', cB.window.localStorage.getItem(P + 'alarmRing'));
    fireStorage(cA, P + 'alarmRingOwner');
    fireStorage(cA, P + 'alarmRing');
    eq(AA._test.ringing(), null, '6 隐藏旧主 A 收到新租约立即停铃');
    ok(!cA.$('#alarmRingOverlay'), '6 隐藏旧主 A 浮层关闭');
    AB._test.stopRing();
    hiddenA = false;
    cA.doc.dispatchEvent(new cA.window.Event('visibilitychange'));
    eq(AA._test.ringing(), null, '6 A 回前台不复活已停止的响铃');
    eq(cA.pageErrors.length + cB.pageErrors.length, 0, '6 闹钟无页面错误 ' + cA.pageErrors.concat(cB.pageErrors).join('|'));

    // 计时器：可见页到点响铃 -> 切后台同步写 vis=false -> 回前台租约立即恢复 vis=true
    const hostNow = Date.now();
    const due = hostNow + 1000;
    const cT = createApp('#/clock/timer', (w) => { put(w, 'timers', [{ id: 1, totalSec: 300, running: true, endAt: due, remainMs: 1000 }]); });
    cT.F.audio.startAlarmLoop = function () {};
    cT.F.audio.stopAlarmLoop = function () {};
    let fakeT = due + 500;
    cT.window.Date.now = () => fakeT;
    cT.window.dispatchEvent(new cT.window.Event('focus'));
    ok(!!cT.$('#timerRingOverlay'), '6 计时器可见页到点响铃显示浮层');
    let tOwner = JSON.parse(cT.window.localStorage.getItem(P + 'timerRingOwner'));
    eq(tOwner.vis, true, '6 计时器可见拥有页租约 vis=true');
    let hiddenT = false;
    Object.defineProperty(cT.doc, 'visibilityState', { configurable: true, get: () => hiddenT ? 'hidden' : 'visible' });
    hiddenT = true;
    cT.doc.dispatchEvent(new cT.window.Event('visibilitychange'));
    tOwner = JSON.parse(cT.window.localStorage.getItem(P + 'timerRingOwner'));
    eq(tOwner.vis, false, '6 计时器拥有页切后台瞬间租约 vis=false');
    ok(!!cT.$('#timerRingOverlay'), '6 计时器单独隐藏继续响铃');
    hiddenT = false;
    cT.doc.dispatchEvent(new cT.window.Event('visibilitychange'));
    tOwner = JSON.parse(cT.window.localStorage.getItem(P + 'timerRingOwner'));
    eq(tOwner.vis, true, '6 计时器回前台租约立即恢复 vis=true，不等 2 秒续期');
    eq(cT.pageErrors.length, 0, '6 计时器无页面错误 ' + cT.pageErrors.join('|'));
  }

  /* 7. 版本与离线清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '7 F.VERSION=2.6.9.14.9.1.1.1.2');
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(m.version, '2.6.9.14.9.1.1.1.2', '7 manifest.version=2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(/CACHE_VERSION\s*=\s*'flowin-v2\.6\.9\.14\.9\.1\.1\.1\.2'/.test(sw), '7 sw CACHE_VERSION=flowin-v2.6.9.14.9.1.1.1.2');
    ok(/<script[^>]+src="[^"]+\?v=2\.6\.9\.14\.9\.1\.1\.1\.2"/.test(HTML), '7 index.html 引用 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1"') < 0, '7 index.html 无旧 .14.9.1 查询串');
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log((fail ? '  ' : '') + '本地深度复查第二十八轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
