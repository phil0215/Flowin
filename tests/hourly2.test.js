'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改回归 #2
 * 覆盖：清空/导入复位运行态、破坏性操作确认、弹层焦点陷阱与 Esc、常亮引用计数、
 *       秒表计次上限/复制、世界时钟夏令时、计时器 320px 适配（CSS 真机另验）。
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/hourly2.test.js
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));

function createApp(preload) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/', pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, rafQueue: new Map(), rafSeq: 0, intervals: new Map(), intervalSeq: 0 };
  let fakeNow = BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafQueue.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafQueue.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.flushRaf = function () { const l = Array.from(ctx.rafQueue.values()); ctx.rafQueue.clear(); for (const cb of l) cb(fakeNow); };
  ctx.runIntervals = function (ms) { for (const it of Array.from(ctx.intervals.values())) if (it.ms === ms) it.fn(); };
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
  ctx.toastTexts = () => ctx.$$('#toasts .toast').map((e) => e.textContent);
  ctx.key = (k, target, extra) => {
    const e = new window.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, extra || {}));
    (target || ctx.doc.body).dispatchEvent(e);
    return e;
  };
  return ctx;
}

async function run() {
  /* 1. 清空全部数据：停掉心流心跳 / 秒表 / 响铃浮层，且旧会话不会写回 */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    c.$('#durPresets [data-min="1"]').click();
    c.$('#btnFlowToggle').click();
    c.flushRaf();
    c.advance(5000); c.runIntervals(250);
    ok(rt.elapsedMs >= 5000 && F.pages.focus._heartbeatActive(), '1 心流运行中且有进度');
    c.nav('clock/stopwatch');
    c.$('#swToggle').click();
    c.advance(1234); c.flushRaf();
    c.$('#swLap').click();
    ok(F.pages.stopwatch._state.laps.length === 1, '1 秒表有 1 条计次');
    c.nav('clock/timer');
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '1';
    c.$('#btnTimerStart').click();
    c.advance(1000); F.pages.timer.tick();
    F.pages.alarm._test.startRinging({ id: 9, hour: 7, minute: 0, enabled: true, repeatMode: 1, repeatDays: [], label: '起床', ringtone: '无铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }, 3);
    ok(!!c.$('#timerRingOverlay') && !!c.$('#alarmRingOverlay'), '1 两个响铃浮层都开着');
    c.nav('settings');
    c.$('#btnClearAll').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(rt.running, false, '1 清空后心流不运行');
    eq(rt.elapsedMs, 0, '1 清空后心流进度 0');
    eq(rt.mode, 0, '1 清空后心流模式回 0');
    ok(!F.pages.focus._heartbeatActive(), '1 清空后心流心跳停止');
    eq(F.pages.stopwatch._state.running, false, '1 清空后秒表不运行');
    eq(F.pages.stopwatch._state.elapsedMs, 0, '1 清空后秒表进度 0');
    eq(F.pages.stopwatch._state.laps.length, 0, '1 清空后秒表计次清空');
    ok(!c.$('#timerRingOverlay'), '1 清空后计时器响铃浮层关闭');
    ok(!c.$('#alarmRingOverlay'), '1 清空后闹钟响铃浮层关闭');
    ok(F.pages.timer._test.ringing() === null && F.pages.alarm._test.ringing() === null, '1 响铃状态清空');
    eq(c.window.localStorage.getItem('flowin.v2.focusSession'), null, '1 清空后 focusSession 不残留');
    eq(c.window.localStorage.getItem('flowin.v2.swSession'), null, '1 清空后 swSession 不残留');
    c.advance(10000); c.runIntervals(250); c.flushRaf();
    eq(c.window.localStorage.getItem('flowin.v2.focusSession'), null, '1 清空后心跳不会写回 focusSession');
    eq(F.store.get('records').length, 0, '1 清空后无补记记录');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 导入备份：同样复位运行态，旧会话不会复活 */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    c.$('#btnFlowToggle').click();
    c.flushRaf(); c.advance(3000); c.runIntervals(250);
    c.nav('clock/stopwatch');
    c.$('#swToggle').click(); c.advance(500); c.flushRaf(); c.$('#swLap').click();
    c.nav('settings');
    const backup = F.backup.exportData();
    backup.data.records = [{ ts: c.window.Date.now(), mode: 0, minutes: 25, tag: '学习' }];
    F.pages.settings._activeImport(JSON.stringify(backup));
    ok(!!c.$('#modalRoot [data-act="ok"]'), '2 导入确认框弹出');
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('records').length, 1, '2 导入后记录 1 条');
    eq(rt.running, false, '2 导入后心流停止');
    ok(!F.pages.focus._heartbeatActive(), '2 导入后心流心跳停止');
    eq(F.pages.stopwatch._state.running, false, '2 导入后秒表停止');
    eq(F.pages.stopwatch._state.laps.length, 0, '2 导入后秒表计次清空');
    eq(c.window.localStorage.getItem('flowin.v2.focusSession'), null, '2 导入后 focusSession 清除');
    eq(c.window.localStorage.getItem('flowin.v2.swSession'), null, '2 导入后 swSession 清除');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 破坏性操作确认：切模式 / 秒表重置 / 删城市（取消保留，确认才执行） */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    c.$('#durPresets [data-min="1"]').click();
    c.$('#btnFlowToggle').click();
    c.flushRaf(); c.advance(2000); c.runIntervals(250);
    c.$('.mode-chip[data-mode="1"]').click();
    eq(F.ui.modalCount(), 1, '3 运行中切模式弹出确认');
    eq(rt.mode, 0, '3 未确认前模式不变');
    eq(rt.running, true, '3 未确认前仍在运行');
    c.$('#modalRoot [data-act="cancel"]').click();
    await wait();
    eq(rt.mode, 0, '3 取消后模式不变');
    eq(rt.running, true, '3 取消后仍运行');
    c.$('.mode-chip[data-mode="1"]').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(rt.mode, 1, '3 确认后切到深呼吸');
    eq(rt.running, false, '3 确认后原专注结束');
    ok(!F.pages.focus._heartbeatActive(), '3 切模式后心跳停止');

    c.nav('clock/stopwatch');
    c.$('#swToggle').click(); c.advance(1000); c.flushRaf(); c.$('#swLap').click(); c.$('#swToggle').click();
    c.$('#swReset').click();
    eq(F.ui.modalCount(), 1, '3 秒表重置弹出确认');
    c.$('#modalRoot [data-act="cancel"]').click();
    await wait();
    eq(F.pages.stopwatch._state.laps.length, 1, '3 取消重置保留计次');
    ok(F.pages.stopwatch._state.elapsedMs >= 1000, '3 取消重置保留时长');
    c.$('#swReset').click(); c.$('#modalRoot [data-act="ok"]').click(); await wait();
    eq(F.pages.stopwatch._state.laps.length, 0, '3 确认重置清空计次');
    eq(F.pages.stopwatch._state.elapsedMs, 0, '3 确认重置清空时长');

    c.nav('clock/world');
    const before = F.store.get('cities').length;
    c.$('.city-del').click();
    eq(F.ui.modalCount(), 1, '3 删除城市弹出确认');
    c.$('#modalRoot [data-act="cancel"]').click(); await wait();
    eq(F.store.get('cities').length, before, '3 取消删除城市数量不变');
    c.$('.city-del').click(); c.$('#modalRoot [data-act="ok"]').click(); await wait();
    eq(F.store.get('cities').length, before - 1, '3 确认删除城市减 1');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 弹层焦点陷阱 + Esc：modal / 计时器响铃 / 闹钟响铃 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('settings');
    c.$('#btnClearAll').click();
    const modal = c.$('#modalRoot .modal');
    ok(!!modal, '4 确认弹层打开');
    const okBtn = c.$('#modalRoot [data-act="ok"]');
    const closeBtn = c.$('#modalRoot .modal-close');
    okBtn.focus();
    c.key('Tab', c.doc.body);
    ok(c.doc.activeElement === closeBtn && modal.contains(c.doc.activeElement), '4 modal 最后一项 Tab 回到第一项（关闭按钮）');
    closeBtn.focus();
    c.key('Tab', c.doc.body, { shiftKey: true });
    eq(c.doc.activeElement.getAttribute('data-act'), 'ok', '4 modal 第一项 Shift+Tab 回到最后一项');
    c.key('Escape', c.doc.body);
    eq(F.ui.modalCount(), 0, '4 Esc 关闭确认弹层');

    c.nav('clock/timer');
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '1';
    c.$('#btnTimerStart').click(); c.advance(1000); F.pages.timer.tick();
    ok(!!c.$('#timerRingOverlay'), '4 计时器响铃浮层打开');
    eq(c.doc.activeElement.id, 'timerRingStop', '4 计时器停止按钮聚焦');
    c.key('Tab', c.doc.body);
    ok(c.$('#timerRingOverlay').contains(c.doc.activeElement), '4 计时器浮层 Tab 不逃出');
    c.key('Escape', c.doc.body);
    ok(!c.$('#timerRingOverlay'), '4 Esc 关闭计时器响铃浮层');
    eq(F.pages.timer._test.ringing(), null, '4 Esc 后计时器 ringing 清空');

    F.pages.alarm._test.startRinging({ id: 3, hour: 7, minute: 0, enabled: true, repeatMode: 1, repeatDays: [], label: '起床', ringtone: '无铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }, 3);
    const ov = c.$('#alarmRingOverlay');
    ok(!!ov, '4 闹钟响铃浮层打开');
    eq(c.doc.activeElement.id, 'ringStop', '4 闹钟停止按钮聚焦');
    c.$('#ringStop').focus();
    c.key('Tab', c.doc.body);
    eq(c.doc.activeElement.id, 'ringSnooze', '4 闹钟浮层最后一项 Tab 回到第一项');
    c.$('#ringSnooze').focus();
    c.key('Tab', c.doc.body, { shiftKey: true });
    eq(c.doc.activeElement.id, 'ringStop', '4 闹钟浮层第一项 Shift+Tab 回到最后一项');
    c.key('Escape', c.doc.body);
    ok(!c.$('#alarmRingOverlay'), '4 Esc 关闭闹钟响铃浮层');
    eq(F.pages.alarm._test.ringing(), null, '4 Esc 后闹钟 ringing 清空');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 屏幕常亮引用计数：focus 持有时进入叶片、释放叶片不会误关 focus 的锁 */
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
    });
    const F = c.F, W = c.window.__wakeTest;
    ok(F.wake.supported, '5 wakeLock 支持已识别');
    c.nav('focus'); c.$('#btnFlowToggle').click(); await wait();
    ok(F.wake.active('focus') && F.wake.active(), '5 心流启动持有常亮');
    eq(W.requests.length, 1, '5 只申请 1 次系统锁');
    c.nav('flip'); await wait();
    c.$('#flipWake').click(); await wait();
    ok(F.wake.active('flip') && F.wake.active('focus'), '5 叶片再申请后两方共享同一把锁');
    eq(W.requests.length, 1, '5 共享锁不重复申请');
    c.$('#flipWake').click(); await wait();
    ok(F.wake.active('focus') && F.wake.active(), '5 叶片关闭常亮后 focus 仍有锁');
    eq(W.st.released, false, '5 释放叶片不释放系统锁');
    c.nav('focus'); await wait(); // flip cleanup 再次 release('flip') 不应影响 focus
    eq(W.st.released, false, '5 离开叶片后 focus 常亮仍在');
    c.$('#btnFlowToggle').click(); await wait(); // 暂停心流 → 所有持有者释放
    eq(W.st.released, true, '5 心流暂停后系统锁释放');
    ok(!F.wake.active() && F.wake.owners().length === 0, '5 无持有者且常亮关闭');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 秒表：计次上限 200 + 复制计次 */
  {
    const c = createApp((w) => {
      Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: { writeText: function (t) { w.__copied = t; return Promise.resolve(); } } });
    });
    const F = c.F, SW = F.pages.stopwatch;
    c.nav('clock/stopwatch');
    c.$('#swToggle').click(); c.advance(1234); c.flushRaf(); c.$('#swLap').click();
    c.advance(2000); c.flushRaf(); c.$('#swLap').click();
    eq(SW._state.laps.length, 2, '6 秒表 2 条计次');
    eq(c.$('#swCopyLaps').disabled, false, '6 有计次时复制按钮可用');
    const text = SW._lapsText();
    ok(text.indexOf('计次 1') === 0 && text.indexOf('单段 00:01.23') >= 0 && text.indexOf('总计 00:03.23') >= 0, '6 计次文本格式: ' + text);
    c.$('#swCopyLaps').click(); await wait();
    eq(c.window.__copied, text, '6 复制内容与计次文本一致');
    ok(c.toastTexts().some((t) => t.indexOf('已复制 2 条计次') >= 0), '6 复制成功 toast');
    // 上限 200
    const sw = SW._state;
    sw.running = true; sw.startedAt = c.window.Date.now(); sw.elapsedMs = 0; sw.lapStart = 0;
    sw.laps = Array.from({ length: 200 }, (_, i) => ({ n: i + 1, lapMs: 1000, totalMs: (i + 1) * 1000 }));
    SW._lap();
    eq(sw.laps.length, 200, '6 超过 200 条不再追加');
    ok(c.toastTexts().some((t) => t.indexOf('计次已达上限 200 次') >= 0), '6 达上限 toast 提示');
    ok(c.pageErrors.length === 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 世界时钟夏令时：伦敦/巴黎/纽约/悉尼/东京/菲尼克斯，及世界时钟页输出 */
  {
    const c = createApp();
    const F = c.F, U = F.util;
    const july = Date.UTC(2026, 6, 15, 12, 0, 0), jan = Date.UTC(2026, 0, 15, 12, 0, 0);
    const london = { name: '伦敦', region: '英国', offset: 0, tzName: '格林尼治标准时间' };
    const paris = { name: '巴黎', region: '法国', offset: 1, tzName: '中欧时间' };
    const ny = { name: '纽约', region: '美国', offset: -5, tzName: '美国东部时间' };
    const sydney = { name: '悉尼', region: '澳大利亚', offset: 10, tzName: '澳大利亚东部时间' };
    const tokyo = { name: '东京', region: '日本', offset: 9, tzName: '日本标准时间' };
    const phoenix = { name: '菲尼克斯', region: '美国', offset: -7, tzName: '美国山地时间' };
    eq(U.cityOffset(london, july), 1, '7 伦敦 7 月 UTC+1');
    eq(U.cityOffset(london, jan), 0, '7 伦敦 1 月 UTC+0');
    eq(U.cityOffset(paris, july), 2, '7 巴黎 7 月 UTC+2');
    eq(U.cityOffset(paris, jan), 1, '7 巴黎 1 月 UTC+1');
    eq(U.cityOffset(ny, july), -4, '7 纽约 7 月 UTC-4');
    eq(U.cityOffset(ny, jan), -5, '7 纽约 1 月 UTC-5');
    eq(U.cityOffset(sydney, july), 10, '7 悉尼 7 月 UTC+10');
    eq(U.cityOffset(sydney, jan), 11, '7 悉尼 1 月 UTC+11');
    eq(U.cityOffset(tokyo, july), 9, '7 东京全年 UTC+9');
    eq(U.cityOffset(phoenix, july), -7, '7 菲尼克斯全年 UTC-7（无夏令时）');
    eq(U.cityParts(july, london).h, 13, '7 伦敦 7 月 12:00Z → 13 时');
    eq(U.cityParts(jan, london).h, 12, '7 伦敦 1 月 12:00Z → 12 时');

    c.nav('clock/world');
    c.window.Date.now = function () { return july; };
    F.store.set('mainCityId', 2); // 伦敦设为主城
    eq(c.$('#worldDigital').textContent, '13:00:00', '7 世界时钟伦敦 7 月显示 13:00:00');
    ok(c.$('#worldRegion').textContent.indexOf('UTC+1') >= 0, '7 世界时钟伦敦 7 月标注 UTC+1: ' + c.$('#worldRegion').textContent);
    c.window.Date.now = function () { return jan; };
    F.pages.world._updateClocks();
    eq(c.$('#worldDigital').textContent, '12:00:00', '7 世界时钟伦敦 1 月显示 12:00:00');
    ok(c.$('#worldRegion').textContent.indexOf('UTC±0') >= 0, '7 世界时钟伦敦 1 月标注 UTC±0');
    ok(c.pageErrors.length === 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('每小时吐槽整改回归 #2：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail > 0) process.exit(1);
}

run().catch((e) => { console.error('测试脚本异常：', e); process.exit(2); });
