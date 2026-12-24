'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #4 回归（基于 v2.4.1 基线，v2.6.0）
 * 覆盖：
 *  1 单次闹钟「稍后提醒」后不能被过期清理误关（snooze 队列活跃时跳过 expire；真正错过的单次仍自动关闭）
 *  2 休息/睡眠记录标签：旧数据 tag=专注 在 store 清洗与 stats.tagMinutes 统一归一为模式名，标签分布与最近记录一致
 *  3 心流页标签面板：休息/睡眠显示默认模式名 chip 且标题为「记录标签」，不出现误导的「专注」选项
 *  4 图表无障碍文案与首页次数文案统一为「心流」
 *  5 计时器响铃状态持久化：到点/排队写入 timerRing，刷新后恢复浮层，停止后清理；清空/复位不残留
 *  6 版本 2.6.0 与资源清单一致
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/hourly4.test.js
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
  ctx.setNow = (ts) => { fakeNow = ts; };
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
  return ctx;
}

async function run() {
  /* 1. 单次闹钟稍后提醒不被过期清理误关 */
  {
    const c = createApp();
    const F = c.F;
    const AT = F.pages.alarm._test;
    F.store.set('snooze', []);
    F.store.set('alarms', [{
      id: 41, hour: 10, minute: 0, enabled: true, repeatMode: 0, repeatDays: [],
      label: '单次稍后', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-23'
    }]);
    AT.reset();
    AT.checkAlarms(new Date(BASE));
    ok(!!AT.ringing() && AT.ringing().alarm.id === 41, '1 10:00 单次闹钟到点响铃');
    AT.snoozeRing();
    eq(AT.ringing(), null, '1 点稍后提醒后浮层关闭');
    eq(F.store.get('snooze').length, 1, '1 稍后提醒入队 1 条');
    eq(F.store.get('alarms')[0].enabled, true, '1 点稍后提醒后闹钟仍开启');
    // 下一秒心跳：修复前这里会把单次闹钟判过期并清掉 snooze 队列
    AT.checkAlarms(new Date(BASE + 1000));
    eq(F.store.get('alarms')[0].enabled, true, '1 同分钟下一秒 checkAlarms 不误关单次闹钟');
    eq(F.store.get('snooze').length, 1, '1 稍后提醒队列保留');
    ok(!AT.ringing(), '1 未到再响时刻不重复响');
    c.setNow(BASE + 10 * 60000);
    AT.checkAlarms(new Date(BASE + 10 * 60000));
    ok(!!AT.ringing() && AT.ringing().alarm.id === 41, '1 10 分钟后稍后提醒再次响铃');
    eq(AT.ringing().left, 2, '1 再响剩余次数 2');
    eq(F.store.get('snooze').length, 0, '1 再响时队列已出队');
    AT.checkAlarms(new Date(BASE + 10 * 60000 + 1000));
    eq(F.store.get('alarms')[0].enabled, true, '1 再响期间不被过期清理误关');
    AT.stopRing();
    eq(F.store.get('alarms')[0].enabled, false, '1 停止后单次闹钟关闭');
    // 真正错过的单次仍自动关闭
    F.store.set('alarms', [{
      id: 42, hour: 7, minute: 0, enabled: true, repeatMode: 0, repeatDays: [],
      label: '真正错过', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 2, date: '2026-12-20'
    }]);
    F.store.set('snooze', []);
    AT.checkAlarms(new Date(BASE));
    eq(F.store.get('alarms')[0].enabled, false, '1 真正过期的单次闹钟仍自动关闭');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 旧记录标签归一：store 清洗 + stats.tagMinutes + 分析页分布一致 */
  {
    const c = createApp();
    const F = c.F;
    const clean = F.store.sanitizeRecords([
      { ts: BASE, mode: 2, minutes: 10, tag: '专注' },
      { ts: BASE - 1000, mode: 4, minutes: 30 },
      { ts: BASE - 2000, mode: 0, minutes: 25 },
      { ts: BASE - 3000, mode: 2, minutes: 5, tag: '学习' }
    ]);
    eq(clean.map((r) => r.tag), ['休息', '睡眠', '专注', '学习'], '2 sanitizeRecords 归一旧休息/睡眠标签');
    const tags = F.stats.tagMinutes([
      { ts: BASE, mode: 2, minutes: 10, tag: '专注' },
      { ts: BASE, mode: 0, minutes: 25, tag: '专注' },
      { ts: BASE, mode: 4, minutes: 30, tag: '' },
      { ts: BASE, mode: 2, minutes: 5, tag: '学习' }
    ]);
    eq(tags.map((t) => t.tag).sort(), ['休息', '学习', '睡眠', '专注'].sort(), '2 stats.tagMinutes 模式标签归一');
    eq(tags.find((t) => t.tag === '休息').minutes, 10, '2 旧休息记录归入「休息」');
    eq(tags.find((t) => t.tag === '睡眠').minutes, 30, '2 旧睡眠空标签归入「睡眠」');
    eq(tags.find((t) => t.tag === '专注').minutes, 25, '2 专注只算真正的专注记录');

    F.store.set('records', [
      { ts: BASE - 60000, mode: 2, minutes: 10, tag: '专注' },
      { ts: BASE - 120000, mode: 0, minutes: 25, tag: '专注' }
    ]);
    c.nav('analytics');
    const cards = c.$$('#app .card');
    const tagCard = cards.find((el) => el.querySelector('.section-title') && el.querySelector('.section-title').textContent === '标签分布');
    const names = Array.from(tagCard.querySelectorAll('.dist-name')).map((e) => e.textContent);
    eq(names, ['专注', '休息'], '2 标签分布显示 专注 / 休息 两行');
    eq(Array.from(tagCard.querySelectorAll('.dist-val')).map((e) => e.textContent), ['25 分钟 · 1 次 · 71%', '10 分钟 · 1 次 · 29%'], '2 标签分布比例正确');
    eq(c.$$('.rec-tag').map((e) => e.textContent), ['休息', '专注'], '2 最近记录标签与分布一致');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 心流页标签面板：休息/睡眠默认标签可见且无「专注」误导项 */
  {
    const c = createApp();
    const F = c.F;
    const FOCUS = F.pages.focus;
    F.store.update('settings', (s) => Object.assign({}, s, { restMin: 1, soundEnabled: false }));
    c.nav('focus');
    eq(c.$('#tagTitle').textContent, '专注标签', '3 专注模式标题「专注标签」');
    eq(c.$$('#tagSeg .chip').map((b) => b.textContent), ['专注', '学习', '工作', '阅读', '运动', '其他'], '3 专注模式保留原 6 个标签');
    eq(c.$$('#tagSeg .chip.active').map((b) => b.textContent), ['专注'], '3 专注默认选中「专注」');

    FOCUS._setMode(2);
    eq(FOCUS._rt.tag, '休息', '3 休息模式默认标签 休息');
    eq(c.$('#tagTitle').textContent, '记录标签', '3 休息模式标题「记录标签」');
    const restChips = c.$$('#tagSeg .chip').map((b) => b.textContent);
    eq(restChips, ['休息', '学习', '工作', '阅读', '运动', '其他'], '3 休息模式 chip 含默认「休息」且无「专注」');
    eq(c.$$('#tagSeg .chip.active').map((b) => b.textContent), ['休息'], '3 休息默认 chip 高亮可见');
    c.$('#tagSeg [data-tag="阅读"]').click();
    eq(FOCUS._rt.tag, '阅读', '3 休息模式可选其它标签 阅读');
    eq(c.$$('#tagSeg .chip.active').map((b) => b.textContent), ['阅读'], '3 阅读 chip 高亮');
    // 实际完成一条休息记录，验证自定义标签写入
    c.$('#btnFlowToggle').click();
    c.runIntervals(250);
    c.advance(60000);
    c.runIntervals(250);
    c.flushRaf();
    const recs = F.store.get('records');
    eq(recs.length, 1, '3 休息 1 分钟完成写 1 条记录');
    eq(recs[0].mode, 2, '3 记录 mode=2');
    eq(recs[0].tag, '阅读', '3 休息记录使用用户选的标签 阅读');
    eq(c.$('#fOpenAnalytics').textContent, '已完成 1 次心流 ›', '3 首页次数文案带「心流」');

    // 切睡眠（完成后有进度需确认；直接 API 切模式验证 UI）
    FOCUS._setMode(4);
    eq(FOCUS._rt.tag, '睡眠', '3 睡眠模式默认标签 睡眠');
    eq(c.$('#tagTitle').textContent, '记录标签', '3 睡眠模式标题「记录标签」');
    eq(c.$$('#tagSeg .chip.active').map((b) => b.textContent), ['睡眠'], '3 睡眠默认 chip 高亮可见');
    ok(c.$$('#tagSeg .chip').every((b) => b.textContent !== '专注'), '3 睡眠模式不出现「专注」选项');
    FOCUS._setMode(0);
    eq(c.$('#tagTitle').textContent, '专注标签', '3 切回专注标题恢复');
    eq(c.$$('#tagSeg .chip.active').map((b) => b.textContent), ['专注'], '3 切回专注默认「专注」高亮');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 图表无障碍标签与文案统一为心流 */
  {
    const c = createApp();
    const F = c.F;
    F.store.set('records', [{ ts: BASE - 60000, mode: 0, minutes: 25, tag: '专注' }]);
    c.nav('analytics');
    eq(c.$('#app .bars').getAttribute('aria-label'), '近 7 天心流分钟', '4 柱状图 aria-label 用「心流分钟」');
    eq(c.$('#app .heat-grid').getAttribute('aria-label'), '近 84 天心流热力图', '4 热力图 aria-label 用「心流热力图」');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 计时器响铃状态持久化与刷新恢复 */
  {
    // 5a 启动时恢复正在响 + 排队中的计时器
    const restored = createApp((w) => {
      w.localStorage.setItem('flowin.v2.timerRing', JSON.stringify({
        ringing: { id: 7, totalSec: 180 }, pending: [{ id: 8, totalSec: 60 }], savedAt: BASE - 5000
      }));
    });
    restored.nav('clock/timer');
    ok(!!restored.$('#timerRingOverlay'), '5a 刷新后恢复计时结束浮层');
    ok(restored.$('#timerRingOverlay').textContent.indexOf('3 分钟') >= 0, '5a 浮层显示 3 分钟: ' + restored.$('#timerRingOverlay').textContent);
    eq(restored.F.pages.timer._test.ringing().id, 7, '5a 当前响铃 id=7');
    eq(restored.F.pages.timer._test.pending().length, 1, '5a 恢复排队 1 个');
    restored.$('#timerRingStop').click();
    ok(!!restored.$('#timerRingOverlay') && restored.$('#timerRingOverlay').textContent.indexOf('1 分钟') >= 0, '5a 停止第一个后自动响第二个 1 分钟');
    restored.$('#timerRingStop').click();
    eq(restored.$('#timerRingOverlay'), null, '5a 全部停止后浮层关闭');
    eq(restored.window.localStorage.getItem('flowin.v2.timerRing'), null, '5a 全部停止后 timerRing 清理');
    ok(restored.pageErrors.length === 0, '5a 无页面错误 ' + restored.pageErrors.join('|'));

    // 5b 新计时器到点 → 写入 timerRing → 模拟刷新（新窗口带同一份存储）恢复
    const c = createApp();
    const F = c.F;
    c.nav('clock/timer');
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '1';
    c.$('#btnTimerStart').click();
    eq(F.store.get('timers').length, 1, '5b 启动 1 秒计时器');
    c.advance(1000);
    F.pages.timer.tick();
    ok(!!c.$('#timerRingOverlay'), '5b 到点出现浮层');
    const savedRaw = c.window.localStorage.getItem('flowin.v2.timerRing');
    ok(!!savedRaw && JSON.parse(savedRaw).ringing.totalSec === 1, '5b 到点写入 timerRing: ' + savedRaw);
    const c2 = createApp((w) => w.localStorage.setItem('flowin.v2.timerRing', savedRaw));
    c2.nav('clock/timer');
    ok(!!c2.$('#timerRingOverlay'), '5b 刷新后重新出现计时结束浮层');
    c2.$('#timerRingStop').click();
    eq(c2.window.localStorage.getItem('flowin.v2.timerRing'), null, '5b 停止后 timerRing 清空');
    ok(c.pageErrors.length === 0 && c2.pageErrors.length === 0, '5b 无页面错误');

    // 5c 清空全部数据 / resetRuntime 会清理 timerRing 与浮层
    const c3 = createApp((w) => {
      w.localStorage.setItem('flowin.v2.timerRing', JSON.stringify({ ringing: { id: 9, totalSec: 120 }, pending: [], savedAt: BASE }));
    });
    ok(!!c3.$('#timerRingOverlay'), '5c 预置 timerRing 启动恢复浮层');
    c3.F.store.clearAll();
    c3.F.app.resetRuntime();
    eq(c3.$('#timerRingOverlay'), null, '5c resetRuntime 关闭恢复的浮层');
    eq(c3.window.localStorage.getItem('flowin.v2.timerRing'), null, '5c resetRuntime 清理 timerRing');
    ok(c3.pageErrors.length === 0, '5c 无页面错误 ' + c3.pageErrors.join('|'));
  }

  /* 6. 版本 2.6.0 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '6 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.4.1') < 0, '6 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '6 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(manifest.assets.length, 40, '6 offline-manifest 40 个资源');
    ok(c.pageErrors.length === 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('每小时吐槽整改回归 #4：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail > 0) process.exit(1);
}

run().catch((e) => { console.error(e && e.stack || e); process.exit(1); });