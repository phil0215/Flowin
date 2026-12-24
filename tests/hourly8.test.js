'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #8（网页端 v2.6.9.14.9.1.1.1.2，基于并行 v2.6.9.14.9.1.1.1.2）
 * 本轮只做与并行更新不重复的增量修复：
 *  1 闹钟与多计时器同时响铃：铃声按 owner 引用计数，停任一方不把另一方静音（双向验证）
 *  2 闹钟响铃浮层停留后「稍后提醒」目标时刻与日期实时刷新（含跨午夜）
 *  3 计时器响铃快照 30 秒心跳续期（既有 6 小时 TTL 内刷新不丢响铃）与超长时长夹到 24 小时
 *  4 命令面板 combobox 可访问名称 + aria-activedescendant 随方向键/无结果同步
 *  5 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/hourly8.test.js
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

function createApp(preload, hash, baseTs) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || ''), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, rafSeq: 0, intervals: new Map(), intervalSeq: 0 };
  let fakeNow = baseTs || BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function () { const id = ++ctx.rafSeq; return id; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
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
  ctx.runIntervals = (ms) => { Array.from(ctx.intervals.values()).filter((iv) => iv.ms === ms).forEach((iv) => iv.fn()); };
  ctx.click = (sel) => { const el = ctx.$(sel); if (!el) throw new Error('missing ' + sel); el.click(); };
  return ctx;
}
function put(w, key, val) { w.localStorage.setItem('flowin.v2.' + key, typeof val === 'string' ? val : JSON.stringify(val)); }
function alarm(o) {
  return Object.assign({
    id: 1, hour: 10, minute: 0, enabled: true, missed: false, repeatMode: 1, repeatDays: [],
    label: '起床', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: ''
  }, o || {});
}

/* 1. 铃声 owner 引用计数 */
{
  const c = createApp();
  const A = c.F.audio;
  A.startAlarmLoop('alarm');
  eq(A.alarmActive(), true, '1 闹钟开始响铃');
  A.startAlarmLoop('timer');
  eq(A.alarmActive(), true, '1 计时器加入响铃');
  A.stopAlarmLoop('timer');
  eq(A.alarmActive(), true, '1 停计时器后闹钟仍在响');
  A.stopAlarmLoop('alarm');
  eq(A.alarmActive(), false, '1 最后停闹钟才静音');
  A.startAlarmLoop();
  A.stopAlarmLoop();
  eq(A.alarmActive(), false, '1 无 owner 旧调用仍可开停');
}

/* 1b. 真实页面：先闹钟后计时器 */
{
  const c = createApp((w) => put(w, 'alarms', [alarm()]));
  const F = c.F;
  F.pages.alarm._test.checkAlarms(new Date(BASE));
  ok(!!c.$('#alarmRingOverlay'), '1b 10:00 闹钟响起');
  eq(F.audio.alarmActive(), true, '1b 闹钟铃声开');
  F.store.set('timers', [{ id: 9, totalSec: 60, remainMs: 60000, endAt: BASE, running: true }]);
  F.pages.timer.tick();
  ok(!!c.$('#timerRingOverlay') && !!c.$('#alarmRingOverlay'), '1b 双浮层并存');
  c.click('#timerRingStop');
  ok(!c.$('#timerRingOverlay') && !!c.$('#alarmRingOverlay'), '1b 停计时器后闹钟浮层还在');
  eq(F.audio.alarmActive(), true, '1b 停计时器不会把闹钟静音');
  c.click('#ringStop');
  ok(!c.$('#alarmRingOverlay'), '1b 停掉闹钟');
  eq(F.audio.alarmActive(), false, '1b 全部停止后铃声关');
}

/* 1c. 真实页面：先计时器后闹钟，停闹钟不把计时器静音 */
{
  const c = createApp((w) => put(w, 'alarms', [alarm()]));
  const F = c.F;
  F.store.set('timers', [{ id: 7, totalSec: 60, remainMs: 60000, endAt: BASE, running: true }]);
  F.pages.timer.tick();
  ok(!!c.$('#timerRingOverlay'), '1c 计时器先响');
  eq(F.audio.alarmActive(), true, '1c 计时器铃声开');
  F.pages.alarm._test.checkAlarms(new Date(BASE));
  ok(!!c.$('#alarmRingOverlay') && !!c.$('#timerRingOverlay'), '1c 闹钟加入后双浮层');
  c.click('#ringStop');
  ok(!c.$('#alarmRingOverlay') && !!c.$('#timerRingOverlay'), '1c 停闹钟后计时器浮层还在');
  eq(F.audio.alarmActive(), true, '1c 停闹钟不会把计时器静音');
  c.click('#timerRingStop');
  ok(!c.$('#timerRingOverlay'), '1c 停掉计时器');
  eq(F.audio.alarmActive(), false, '1c 全部停止后铃声关');
}

/* 2. 闹钟响铃浮层稍后提醒时刻与日期刷新 */
{
  const c = createApp((w) => put(w, 'alarms', [alarm()]));
  const F = c.F;
  F.pages.alarm._test.checkAlarms(new Date(BASE));
  ok(!!c.$('#ringSnooze'), '2 稍后提醒按钮存在');
  ok(c.$('#ringSnooze').textContent.indexOf('10:10') >= 0, '2 起响时提示 10:10 再响: ' + c.$('#ringSnooze').textContent);
  ok(c.$('#ringDate').textContent.indexOf('12 月 23 日') >= 0, '2 日期显示 12 月 23 日');
  c.advance(5 * 60000);
  F.pages.alarm._test.checkAlarms(new Date(BASE + 5 * 60000));
  ok(c.$('#ringSnooze').textContent.indexOf('10:15') >= 0, '2 挂 5 分钟后提示 10:15 再响: ' + c.$('#ringSnooze').textContent);
  ok(c.$('#ringSnooze').textContent.indexOf('10:10') < 0, '2 不再残留过去时刻 10:10');
  F.pages.alarm._test.stopRing();
  eq(c.F.audio.alarmActive(), false, '2 停止后铃声关');
}
{
  const B2 = new Date(2026, 11, 23, 23, 55, 0, 0).getTime();
  const c = createApp((w) => put(w, 'alarms', [alarm({ hour: 23, minute: 55 })]), null, B2);
  const F = c.F;
  F.pages.alarm._test.checkAlarms(new Date(B2));
  ok(c.$('#ringSnooze').textContent.indexOf('00:05') >= 0, '2b 23:55 响铃提示次日 00:05: ' + c.$('#ringSnooze').textContent);
  c.advance(6 * 60000);
  F.pages.alarm._test.checkAlarms(new Date(B2 + 6 * 60000));
  ok(c.$('#ringDate').textContent.indexOf('12 月 24 日') >= 0, '2b 跨午夜后日期刷新为 12 月 24 日: ' + c.$('#ringDate').textContent);
  ok(c.$('#ringSnooze').textContent.indexOf('00:11') >= 0, '2b 跨午夜后目标时刻刷新为 00:11: ' + c.$('#ringSnooze').textContent);
  F.pages.alarm._test.stopRing();
}

/* 3. 计时器响铃心跳续期 + 超长时长夹取 */
{
  const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 1, totalSec: 300 }, pending: [], savedAt: BASE - 5 * 3600000 }));
  ok(!!c.$('#timerRingOverlay'), '3 5 小时前响铃快照在 6 小时 TTL 内恢复');
  eq(c.F.pages.timer._test.ringing().totalSec, 300, '3 恢复时长 300 秒');
  c.advance(31000);
  c.runIntervals(250);
  const saved = JSON.parse(c.window.localStorage.getItem('flowin.v2.timerRing'));
  eq(saved.savedAt, BASE + 31000, '3 响铃期间 30 秒心跳刷新 savedAt');
  c.click('#timerRingStop');
  eq(c.window.localStorage.getItem('flowin.v2.timerRing'), null, '3 停止后清理 timerRing');
}
{
  const c = createApp((w) => put(w, 'timerRing', {
    ringing: { id: 1, totalSec: 100000000 }, pending: [{ id: 2, totalSec: 100000000 }], savedAt: BASE - 1000
  }));
  ok(!!c.$('#timerRingOverlay'), '3b 超长时长快照可恢复');
  eq(c.F.pages.timer._test.ringing().totalSec, 86400, '3b 当前响铃时长夹到 24 小时');
  eq(c.F.pages.timer._test.pending()[0].totalSec, 86400, '3b 排队时长也夹到 24 小时');
  c.click('#timerRingStop');
  c.click('#timerRingStop');
  eq(c.$('#timerRingOverlay'), null, '3b 全部停止后关闭');
}

/* 4. 命令面板 combobox aria-activedescendant */
{
  const c = createApp();
  c.click('#btnPalette');
  const input = c.$('#paletteInput');
  ok(!!input, '4 打开命令面板');
  eq(input.getAttribute('aria-label'), '搜索页面或操作', '4 输入框有可访问名称');
  const active = c.$('#paletteList .palette-item.active');
  ok(!!active && !!active.id, '4 当前项有 id');
  eq(input.getAttribute('aria-activedescendant'), active.id, '4 aria-activedescendant 指向当前项');
  input.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  const active2 = c.$('#paletteList .palette-item.active');
  eq(input.getAttribute('aria-activedescendant'), active2.id, '4 方向键移动后同步 aria-activedescendant');
  input.value = 'zzzzzz-no-match';
  input.dispatchEvent(new c.window.Event('input', { bubbles: true }));
  eq(input.hasAttribute('aria-activedescendant'), false, '4 无结果时移除 aria-activedescendant');
}

/* 5. 版本与资源 */
{
  const c = createApp();
  eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '5 F.VERSION = 2.6.9.14.9.1.1.1.2');
  ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.8') < 0, '5 index 全部资源版本 2.6.9.14.9.1.1.1.2');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '5 SW 缓存版本 2.6.9.14.9.1.1.1.2');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
  eq(manifest.version, '2.6.9.14.9.1.1.1.2', '5 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
}

console.log('\n每小时吐槽整改 #8（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);