'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十九轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 秒表重置撤销（O11）：确认重置后 8 秒内可恢复时长与计次（恢复为暂停），继续计时/计次无缝衔接；
 *   撤销前先吸收磁盘最新快照，另一页改动/清空/启动或离开页面会使撤销失效；过期自动收起并把焦点交给开始按钮。
 * 2 秒表重置确认框打开期间另一页清空全部数据：确认后不再把空会话写回复活存储。
 * 3 心流完成/重置后先落盘结束态再释放 focusOwner 租约：另一标签页观察者立刻解除只读跟随，不等 8 秒 TTL。
 * 4 心流重置确认框打开期间另一页清空数据：确认后不写回空会话；空闲停在别的模式时收到清空事件也复位回专注并上锁。
 * 5 专注分析页跨午夜且标签页隐藏/平板休眠后回前台（visibilitychange/focus/pageshow）立即按新的一天重算今日/本周/近7天/热力图。
 * 6 版本与离线清单一致（2.6.9.14.9.1.1.1.2）。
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
function copyRaw(srcC, dstC, key, fire) {
  const raw = srcC.window.localStorage.getItem(key);
  if (raw === null) dstC.window.localStorage.removeItem(key);
  else dstC.window.localStorage.setItem(key, raw);
  if (fire) fireStorage(dstC, key);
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
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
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
const wait = () => new Promise((r) => setTimeout(r, 0));
const T0 = new Date(2026, 11, 24, 10, 20, 30, 0).getTime();

async function run() {
  /* 1. 秒表重置撤销：恢复时长/计次，继续计时与计次衔接，磁盘快照同步 */
  {
    let now = T0;
    const c = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => now; });
    const SW = c.F.pages.stopwatch;
    c.$('#swToggle').click();
    now = T0 + 5000;
    c.$('#swLap').click();
    now = T0 + 7000;
    c.$('#swReset').click();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '1 重置弹出确认框');
    ok((c.$('#modalRoot .confirm-text').textContent || '').indexOf('8 秒内可撤销') >= 0, '1 确认文案说明可撤销');
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(SW._state.elapsedMs, 0, '1 确认重置后归零');
    eq(SW._state.laps.length, 0, '1 确认重置后计次清空');
    eq(SW._hasUndo(), true, '1 重置后进入 8 秒撤销窗口');
    eq(SW._resetUndoMs, 8000, '1 撤销窗口 8000ms');
    const undoBtn = c.$('#swUndoReset');
    ok(undoBtn && !undoBtn.hidden && !undoBtn.disabled, '1 撤销按钮显示且可用');
    eq(c.doc.activeElement, c.$('#swToggle'), '1 重置确认后焦点先交回开始按钮');

    undoBtn.click();
    eq(SW._hasUndo(), false, '1 撤销后窗口关闭');
    eq(undoBtn.hidden, true, '1 撤销后按钮隐藏');
    eq(SW._state.running, false, '1 撤销后恢复为暂停态');
    eq(SW._state.elapsedMs, 7000, '1 撤销恢复 7 秒时长');
    eq(SW._state.laps.length, 1, '1 撤销恢复 1 条计次');
    eq(SW._state.laps[0].lapMs, 5000, '1 撤销恢复计次单段 5 秒');
    eq(SW._state.laps[0].totalMs, 5000, '1 撤销恢复计次总计 5 秒');
    eq((c.$('#swTime').textContent || '').trim(), '00:07.00', '1 撤销后界面时间 00:07.00');
    eq(c.$$('#swLaps .lap-row').length, 1, '1 撤销后计次列表恢复 1 行');
    eq(c.$('#swCopyLaps').disabled, false, '1 撤销后复制按钮可用');
    eq(c.$('#swExportLaps').disabled, false, '1 撤销后导出按钮可用');
    ok(c.doc.activeElement === c.$('#swReset') || c.doc.activeElement === c.$('#swToggle'), '1 撤销隐藏后焦点落在可用按钮上不悬空');
    const snap = read(c.window, 'swSession');
    ok(snap && snap.running === false && snap.elapsedMs === 7000 && snap.laps.length === 1 && snap.lapStart === 5000, '1 撤销后磁盘快照同步为恢复态');

    // 继续计时并计次：单段 = 距上次计次（5 秒）到当前总计 8 秒 = 3 秒
    now = T0 + 8000;
    c.$('#swToggle').click();
    eq(SW._state.running, true, '1 撤销后点继续恢复运行');
    now = T0 + 9000;
    c.$('#swLap').click();
    eq(SW._state.laps.length, 2, '1 撤销后续记第 2 条计次');
    eq(SW._state.laps[1].lapMs, 3000, '1 第 2 条单段 = 3 秒（承接撤销前进度）');
    eq(SW._state.laps[1].totalMs, 8000, '1 第 2 条总计 = 8 秒');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 撤销窗口的失效条件：另一页改动生效、过期收起焦点、跨标签清空 */
  {
    // 2.1 另一页写入新快照 → 本页撤销失效且不覆盖
    let now = T0;
    const c = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => now; });
    const SW = c.F.pages.stopwatch;
    c.$('#swToggle').click();
    now = T0 + 2000; c.$('#swLap').click();
    now = T0 + 3000; c.$('#swReset').click(); c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(SW._hasUndo(), true, '2.1 重置后可撤销');
    const ext = { running: true, startedAt: now, elapsedMs: 1000, laps: [], lapStart: 0, savedAt: now };
    c.window.localStorage.setItem(P + 'swSession', JSON.stringify(ext));
    fireStorage(c, P + 'swSession');
    eq(SW._hasUndo(), false, '2.1 另一页新快照到来后撤销失效');
    eq(c.$('#swUndoReset').hidden, true, '2.1 撤销按钮自动隐藏');
    eq(SW._state.running, true, '2.1 本页跟随另一页运行态');
    c.$('#swUndoReset').click();
    eq(SW._state.running, true, '2.1 失效后点撤销不覆盖另一页状态');
    eq(SW._state.elapsedMs, 1000, '2.1 另一页进度保持不变');
    eq(c.pageErrors.length, 0, '2.1 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 2.2 8 秒到期：按钮收起，焦点从撤销按钮移交给开始/继续按钮
    let now = T0, expiry = null;
    const c = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => now; });
    const origSetTimeout = c.window.setTimeout;
    c.window.setTimeout = function (fn, ms) {
      if (ms === 8000) { expiry = fn; return 777; }
      return origSetTimeout(fn, ms);
    };
    const SW = c.F.pages.stopwatch;
    c.$('#swToggle').click();
    now = T0 + 1500;
    c.$('#swReset').click(); c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    const u = c.$('#swUndoReset');
    u.focus();
    eq(c.doc.activeElement, u, '2.2 撤销按钮可获得焦点');
    ok(typeof expiry === 'function', '2.2 已安排 8 秒到期回调');
    expiry();
    eq(SW._hasUndo(), false, '2.2 到期后撤销失效');
    eq(u.hidden, true, '2.2 到期后按钮隐藏');
    eq(c.doc.activeElement, c.$('#swToggle'), '2.2 到期时焦点从隐藏按钮移到开始按钮');
    eq(c.pageErrors.length, 0, '2.2 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 2.3 外部清空数据：撤销按钮立即收起，之后关页不复活
    let now = T0;
    const c = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => now; });
    const SW = c.F.pages.stopwatch;
    c.$('#swToggle').click();
    now = T0 + 2000;
    c.$('#swReset').click(); c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(SW._hasUndo(), true, '2.3 重置后可撤销');
    c.window.localStorage.removeItem(P + 'swSession');
    fireStorage(c, null);
    eq(SW._hasUndo(), false, '2.3 外部清空后撤销立即失效');
    eq(c.$('#swUndoReset').hidden, true, '2.3 外部清空后撤销按钮隐藏');
    c.$('#swUndoReset').click();
    eq(SW._state.elapsedMs, 0, '2.3 外部清空后点撤销不复活');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    eq(c.window.localStorage.getItem(P + 'swSession'), null, '2.3 关页不写回 swSession');
    eq(c.pageErrors.length, 0, '2.3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 秒表重置确认框打开期间外部清空：确认后不把一个空会话写回复活存储 */
  {
    let now = T0;
    const c = createApp('#/clock/stopwatch', (w) => { w.Date.now = () => now; });
    const SW = c.F.pages.stopwatch;
    c.$('#swToggle').click();
    now = T0 + 2000;
    c.$('#swReset').click();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '3 重置确认框已打开');
    c.window.localStorage.removeItem(P + 'swSession');
    fireStorage(c, null);
    eq(SW._state.elapsedMs, 0, '3 外部清空事件已复位秒表');
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(SW._hasUndo(), false, '3 过期确认不进入撤销窗口');
    eq(c.window.localStorage.getItem(P + 'swSession'), null, '3 确认后不写回空 swSession 复活存储');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    eq(c.window.localStorage.getItem(P + 'swSession'), null, '3 关页也不复活');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 心流完成/重置后释放 focusOwner：另一标签页观察者立即解除跟随，不等 8 秒 TTL */
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    const c2 = createApp('#/focus', (w) => cloneAll(c1.window, w));
    const F2 = c2.F, P2 = F2.pages.focus;
    c2.window.Date.now = () => base + 5000;
    eq(P2._spectator(), true, '4 第二标签页初始为观察者');
    ok(read(c1.window, 'focusOwner') && read(c1.window, 'focusOwner').id === P1._tabId(), '4 拥有者租约在');

    c1.window.Date.now = () => base + 60000;
    P1._tick(base + 60000);
    eq(F1.store.get('records').length, 1, '4 到点只记 1 条记录');
    eq(P1._rt.running, false, '4 完成后拥有者停止运行');
    eq(read(c1.window, 'focusOwner'), null, '4 完成后拥有者立即释放 focusOwner');
    ok(read(c1.window, 'focusSession').running === false && read(c1.window, 'focusSession').elapsedMs === 60000, '4 完成态已先落盘再释放租约');

    c2.window.Date.now = () => base + 60000;
    copyRaw(c1, c2, P + 'focusSession', false);
    copyRaw(c1, c2, P + 'focusOwner', false);
    fireStorage(c2, P + 'focusSession');
    fireStorage(c2, P + 'focusOwner');
    eq(P2._spectator(), false, '4 观察者在拥有者完成/释放后立即解除只读跟随');
    eq(P2._rt.running, false, '4 观察者镜像完成态不重跑');
    eq(P2._rt.remainMs, 0, '4 观察者剩余时间为 0');
    c2.$('#btnFlowToggle').click();
    eq(P2._rt.running, true, '4 观察者无需等待即可开始新一轮');
    ok(read(c2.window, 'focusOwner') && read(c2.window, 'focusOwner').id === P2._tabId(), '4 新一轮租约归本页');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '4 完成场景无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    const c2 = createApp('#/focus', (w) => cloneAll(c1.window, w));
    const P2 = c2.F.pages.focus;
    c1.window.Date.now = () => base + 3000;
    P1._tick(base + 3000);
    c2.window.Date.now = () => base + 3000;
    eq(P2._spectator(), true, '4.2 第二标签页观察运行中');
    c1.window.Date.now = () => base + 4000;
    P1._reset();
    eq(read(c1.window, 'focusOwner'), null, '4.2 重置后立即释放 focusOwner');
    eq(read(c1.window, 'focusSession').running, false, '4.2 重置已落盘');
    eq(read(c1.window, 'focusSession').elapsedMs, 0, '4.2 重置进度归零');
    c2.window.Date.now = () => base + 4000;
    copyRaw(c1, c2, P + 'focusSession', false);
    copyRaw(c1, c2, P + 'focusOwner', false);
    fireStorage(c2, P + 'focusSession');
    fireStorage(c2, P + 'focusOwner');
    eq(P2._spectator(), false, '4.2 观察者在重置后立即解除只读跟随');
    eq(P2._rt.running, false, '4.2 观察者镜像重置态');
    eq(P2._rt.elapsedMs, 0, '4.2 观察者进度归零');
    c2.$('#btnFlowToggle').click();
    eq(P2._rt.running, true, '4.2 观察者可立刻开始新一轮');
    eq(F1.store.get('records').length, 0, '4.2 重置不产生记录');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '4.2 重置场景无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 5. 心流重置确认框期间外部清空不复活；空闲停在别模式时收到清空事件也复位 */
  {
    const c = createApp('#/focus');
    const P1 = c.F.pages.focus;
    c.$('#durPresets [data-min="1"]').click();
    c.$('#btnFlowToggle').click();
    c.$('#btnFlowReset').click();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '5 心流重置确认框已打开');
    c.window.localStorage.removeItem(P + 'focusSession');
    c.window.localStorage.removeItem(P + 'focusOwner');
    fireStorage(c, P + 'focusSession');
    eq(P1._rt.running, false, '5 外部清空事件已复位运行态');
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(c.window.localStorage.getItem(P + 'focusSession'), null, '5 过期确认后不写回空 focusSession 复活存储');
    eq(read(c.window, 'focusOwner'), null, '5 过期确认后不复活 focusOwner');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    eq(c.window.localStorage.getItem(P + 'focusSession'), null, '5 关页也不复活');
    c.$('#btnFlowToggle').click();
    eq(P1._rt.running, true, '5 清空后用户仍可正常开始新心流');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp('#/focus');
    const P1 = c.F.pages.focus;
    c.$('#focusModes [data-mode="1"]').click();
    eq(P1._rt.mode, 1, '5.2 空闲切到呼吸模式');
    ok(!!read(c.window, 'focusSession'), '5.2 空闲模式已落盘快照');
    c.window.localStorage.removeItem(P + 'focusSession');
    c.window.localStorage.removeItem(P + 'focusOwner');
    fireStorage(c, P + 'focusSession');
    eq(P1._rt.mode, 0, '5.2 空闲页收到会话删除后复位回专注模式');
    eq(P1._rt.running, false, '5.2 复位后未运行');
    ok(c.$('#focusModes [data-mode="0"]').classList.contains('active'), '5.2 模式栏回到专注高亮');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    eq(c.window.localStorage.getItem(P + 'focusSession'), null, '5.2 空闲页关页不写回旧模式快照');
    eq(c.pageErrors.length, 0, '5.2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 专注分析跨午夜回前台立即重算：hidden 忽略、visibilitychange/focus/pageshow 分别触发 */
  {
    const day1 = new Date(2026, 11, 24, 10, 0, 0, 0).getTime();
    const day2 = new Date(2026, 11, 25, 0, 0, 30, 0).getTime();
    const day3 = new Date(2026, 11, 26, 0, 0, 30, 0).getTime();
    let now = new Date(2026, 11, 24, 23, 59, 30, 0).getTime();
    const c = createApp('#/analytics', (w) => {
      w.Date.now = () => now;
      w.localStorage.setItem(P + 'records', JSON.stringify([{ ts: day1, mode: 0, minutes: 30, tag: '专注' }]));
    });
    const today = () => (c.$$('.stat-card')[0].querySelector('b').textContent || '').trim();
    eq(c.$('.page-title').textContent, '专注分析', '6 已进入专注分析页');
    eq(today(), '30', '6 12-24 23:59 今日心流 30 分钟');
    let vis = 'visible';
    Object.defineProperty(c.doc, 'visibilityState', { configurable: true, get: () => vis });

    now = new Date(2026, 11, 25, 0, 1, 0, 0).getTime();
    vis = 'hidden';
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    eq(today(), '30', '6 页面 hidden 时回前台事件不提前刷新（仍为旧渲染）');
    vis = 'visible';
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    eq(today(), '0', '6 visibilitychange 回前台立即按 12-25 新一天重算（昨日记录不再计入今日）');

    c.F.store.set('records', [{ ts: day2, mode: 0, minutes: 40, tag: '专注' }, { ts: day1, mode: 0, minutes: 30, tag: '专注' }]);
    eq(today(), '40', '6 12-25 当天新记录显示 40 分钟');
    now = new Date(2026, 11, 26, 0, 1, 0, 0).getTime();
    c.window.dispatchEvent(new c.window.Event('focus'));
    eq(today(), '0', '6 window focus 跨午夜后立即重算为 0 分钟');

    c.F.store.set('records', [{ ts: day3, mode: 0, minutes: 50, tag: '专注' }, { ts: day2, mode: 0, minutes: 40, tag: '专注' }]);
    eq(today(), '50', '6 12-26 当天新记录显示 50 分钟');
    now = new Date(2026, 11, 27, 0, 1, 0, 0).getTime();
    c.window.dispatchEvent(new c.window.Event('pageshow'));
    eq(today(), '0', '6 pageshow 跨午夜后立即重算为 0 分钟');

    // 离开分析页后监听器应已清理，不抛错
    c.F.router.navigate('focus');
    now = new Date(2026, 11, 28, 0, 1, 0, 0).getTime();
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    c.window.dispatchEvent(new c.window.Event('pageshow'));
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 版本与离线清单一致 */
  {
    const V = '2.6.9.14.9.1.1.1.2';
    const c = createApp('#/focus');
    eq(c.F.VERSION, V, '7 F.VERSION=' + V);
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(m.version, V, '7 manifest.version=' + V);
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(new RegExp("CACHE_VERSION\\s*=\\s*'flowin-v" + V.replace(/\./g, '\\.') + "'").test(sw), '7 sw CACHE_VERSION=flowin-v' + V);
    ok(HTML.indexOf('?v=' + V) >= 0, '7 index.html 引用 ?v=' + V);
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1"') < 0, '7 index.html 无旧 .14.9.1.1 查询串');
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log((fail ? '  ' : '') + '本地深度复查第二十九轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
