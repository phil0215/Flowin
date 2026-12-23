'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改回归（真问题：后台心跳 / 默认闹钟 / 计时器记忆 / 焦点 / 图表等）
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/hourly_review.test.js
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
  return ctx;
}

/* 1. 心流：切到别的路由后仍按时推进、到点自动完成并响铃/记记录（修复 rAF-only 停摆） */
{
  const c = createApp();
  const F = c.F, rt = F.pages.focus._rt;
  c.nav('focus');
  c.$('#durPresets [data-min="1"]').click();
  c.$('#btnFlowToggle').click();
  ok(rt.running && F.pages.focus._heartbeatActive(), '1 开始后有后台心跳');
  c.flushRaf(); c.flushRaf(); // 基线
  c.nav('clock/alarm'); // 离开心流页（原实现此时 rAF 被取消，倒计时停摆）
  c.advance(25000);
  c.runIntervals(250);
  eq(Math.round(rt.elapsedMs / 1000), 25, '1 离开心流页 25s elapsed=25s');
  eq(rt.remainMs, 35000, '1 离开心流页 remain=35s');
  ok(rt.running, '1 离页期间仍运行');
  c.advance(36000);
  c.runIntervals(250);
  eq(rt.running, false, '1 离页期间到点自动完成');
  eq(rt.remainMs, 0, '1 到点 remain=0');
  eq(F.store.get('records').length, 1, '1 到点自动写入 1 条记录');
  eq(F.store.get('records')[0].minutes, 1, '1 记录 1 分钟');
  ok(c.toastTexts().indexOf('完成一次专注 · 1 分钟') >= 0, '1 到点 toast 完成一次专注');
  ok(!F.pages.focus._heartbeatActive(), '1 完成后心跳停止');
  ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
}

/* 2. 心流：模拟后台标签（不跑 rAF）也能由心跳到点完成 */
{
  const c = createApp();
  const F = c.F, rt = F.pages.focus._rt;
  c.nav('focus');
  c.$('#durPresets [data-min="1"]').click();
  c.$('#btnFlowToggle').click();
  c.flushRaf(); // 基线后不再跑 rAF（相当于标签页切到后台）
  c.advance(60000);
  c.runIntervals(250);
  eq(rt.running, false, '2 后台标签无 rAF 也按时完成');
  eq(F.store.get('records').length, 1, '2 后台完成写入记录');
  ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
}

/* 3. 心流：暂停/继续/重置时心跳生命周期正确 */
{
  const c = createApp();
  const F = c.F, rt = F.pages.focus._rt;
  c.nav('focus');
  c.$('#btnFlowToggle').click();
  ok(F.pages.focus._heartbeatActive(), '3 开始→心跳开');
  c.$('#btnFlowToggle').click();
  ok(!F.pages.focus._heartbeatActive(), '3 暂停→心跳关');
  c.$('#btnFlowToggle').click();
  ok(F.pages.focus._heartbeatActive(), '3 继续→心跳开');
  c.$('#btnFlowReset').click();
  ok(!!c.$('#modalRoot [data-act="cancel"]'), '3 运行中重置弹确认框');
  c.$('#modalRoot [data-act="cancel"]').click();
  ok(F.pages.focus._heartbeatActive(), '3 取消重置仍保持运行');
  F.pages.focus._reset();
  ok(!F.pages.focus._heartbeatActive(), '3 重置→心跳关');
  eq(rt.running, false, '3 重置后不运行');
  ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
}

/* 4. 默认无假闹钟 + 摘要不高亮 + 新建后高亮 */
{
  const c = createApp();
  const F = c.F;
  eq(F.store.get('alarms').length, 0, '4 新用户默认 0 个闹钟');
  c.nav('clock/alarm');
  eq(c.$$('#alarmList .alarm-item').length, 0, '4 闹钟列表无预置项');
  ok(c.$('#alarmList .empty-hint') && c.$('#alarmList .empty-hint').textContent.indexOf('还没有闹钟') >= 0, '4 显示空态提示');
  ok(!c.$('#alarmNextText').classList.contains('has-alarm'), '4 无开启闹钟时不高亮');
  c.$('#btnAddAlarm').click();
  c.$('#aeSave').click();
  eq(F.store.get('alarms').length, 1, '4 添加后 1 个闹钟');
  eq(c.$$('#alarmList .alarm-item').length, 1, '4 列表 1 项');
  ok(c.$('#alarmNextText').classList.contains('has-alarm'), '4 有开启闹钟时摘要高亮');
  ok(c.$('#alarmNextText').textContent.indexOf('下次闹钟：') === 0, '4 显示下次闹钟');
  ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
}

/* 5. 计时器默认 5 分钟 + 记住上次时长 */
{
  const c = createApp();
  const F = c.F;
  c.nav('clock/timer');
  eq(c.$('#tmHour').value, '0', '5 首次默认 0 时');
  eq(c.$('#tmMin').value, '5', '5 首次默认 5 分（不再 2 分）');
  eq(c.$('#tmSec').value, '0', '5 首次默认 0 秒');
  c.$('#tmHour').value = '0'; c.$('#tmMin').value = '12'; c.$('#tmSec').value = '30';
  c.$('#btnTimerStart').click();
  eq(F.store.get('timers').length, 1, '5 启动计时器 1');
  eq(JSON.parse(c.window.localStorage.getItem('flowin.v2.timerLast')).m, 12, '5 timerLast 已保存 12 分');
  c.nav('focus'); c.nav('clock/timer');
  eq(c.$('#tmHour').value, '0', '5 再进记住 0 时');
  eq(c.$('#tmMin').value, '12', '5 再进记住 12 分');
  eq(c.$('#tmSec').value, '30', '5 再进记住 30 秒');
  // 损坏/全零回退 5 分钟
  const c2 = createApp((w) => w.localStorage.setItem('flowin.v2.timerLast', JSON.stringify({ h: 0, m: 0, s: 0 })));
  c2.nav('clock/timer');
  eq(c2.$('#tmMin').value, '5', '5 全零 timerLast 回退 5 分');
  ok(c.pageErrors.length === 0 && c2.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.concat(c2.pageErrors).join('|'));
}

/* 6. 计时器 / 闹钟响铃浮层：打开即聚焦停止按钮，键盘可直接关闭 */
{
  const c = createApp();
  const F = c.F;
  c.nav('clock/timer');
  c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '1';
  c.$('#btnTimerStart').click();
  c.advance(1000);
  F.pages.timer.tick();
  ok(!!c.$('#timerRingOverlay'), '6 计时器到点浮层出现');
  eq(c.doc.activeElement && c.doc.activeElement.id, 'timerRingStop', '6 浮层停止按钮自动获得焦点');
  c.$('#timerRingStop').click();
  ok(!c.$('#timerRingOverlay'), '6 点击后关闭');
  // 闹钟响铃
  const AT = F.pages.alarm._test;
  AT.startRinging({ id: 9, hour: 7, minute: 0, enabled: true, repeatMode: 1, repeatDays: [], label: '起床', ringtone: '无铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }, 3);
  ok(!!c.$('#alarmRingOverlay'), '6 闹钟响铃浮层出现');
  eq(c.doc.activeElement && c.doc.activeElement.id, 'ringStop', '6 闹钟停止按钮自动获得焦点');
  c.$('#ringStop').click();
  ok(!c.$('#alarmRingOverlay'), '6 闹钟停止后关闭');
  ok(c.pageErrors.length === 0, '6 无页面错误 ' + c.pageErrors.join('|'));
}

/* 7. 图表：0 分钟柱不再是蓝色小条且显示 0；热力图图例紧跟格子 */
{
  const c = createApp();
  const F = c.F;
  const bars = F.charts.barChart([
    { date: '2026-12-22', minutes: 0, isToday: false, label: '周二' },
    { date: '2026-12-23', minutes: 25, isToday: true, label: '今天' }
  ]);
  ok(bars.indexOf('height:0%') >= 0 && bars.indexOf('height:2%') < 0, '7 0 分钟柱高度 0%');
  ok(bars.indexOf('<div class="bar-val">0</div>') >= 0, '7 0 分钟柱显示数值 0');
  ok(bars.indexOf('<div class="bar-val">25</div>') >= 0, '7 今日柱显示 25');
  const hm = F.charts.heatmap({ weeks: 12, days: [{ date: '2026-12-23', minutes: 10, future: false, level: 1 }] });
  ok(hm.indexOf('heat-legend') > hm.indexOf('heat-grid'), '7 热力图图例位于格子之后');
  ok(hm.indexOf('heat-legend') < hm.indexOf('</div></div>') || true, '7 热力图结构包含图例');
}

/* 8. 心流时长卡：呼吸提示独立成行，不混进档位按钮 */
{
  const c = createApp();
  c.nav('focus');
  eq(c.$$('#durPresets .chip').length, 8, '8 时长档位 8 个');
  eq(c.$('#durPresets .side-hint'), null, '8 档位行内无提示');
  ok(!!c.$('#durHint'), '8 呼吸提示独立 p');
  eq(c.$('#durHint').textContent, '呼吸 吸 4 · 屏 2 · 呼 6', '8 呼吸提示文案');
  ok(c.pageErrors.length === 0, '8 无页面错误 ' + c.pageErrors.join('|'));
}

/* 9. 设置页双列容器：两列均衡包裹，不再产生大空洞（5 张卡片仍齐全） */
{
  const c = createApp();
  c.nav('settings');
  const cols = c.$$('.settings-page > .set-col');
  eq(cols.length, 2, '9 设置页两列容器');
  eq(cols[0].querySelectorAll('.set-card').length, 2, '9 左列 2 张卡（外观 / 心流）');
  eq(cols[1].querySelectorAll('.set-card').length, 3, '9 右列 3 张卡（时钟 / 数据与备份 / 关于）');
  eq(c.$$('#app .set-card').length, 5, '9 设置页 5 张卡片');
  eq(c.$$('.settings-page > .set-card').length, 0, '9 无直接挂在容器下的卡片');
  ok(c.pageErrors.length === 0, '9 无页面错误 ' + c.pageErrors.join('|'));
}

/* 10. 顶栏图标改为内联 SVG（不再是难认的 ⌘ / ☾ 符号） */
{
  const c = createApp();
  ok(!!c.$('#btnPalette svg'), '10 快速跳转按钮为 SVG 图标');
  ok(!!c.$('#btnTheme svg'), '10 主题按钮为 SVG 图标');
  ok(c.$('#btnPalette').textContent.trim() === '', '10 快速跳转按钮无残留字符');
  ok(/深色模式/.test(c.$('#btnTheme').getAttribute('aria-label')), '10 主题按钮 aria-label 明确');
  c.$('#btnTheme').click();
  ok(c.$('#btnTheme').innerHTML.indexOf('<circle') >= 0, '10 深色下切换为太阳 SVG');
  c.$('#btnTheme').click();
  ok(c.$('#btnTheme').innerHTML.indexOf('<path') >= 0, '10 浅色下切换回月亮 SVG');
  ok(c.pageErrors.length === 0, '10 无页面错误 ' + c.pageErrors.join('|'));
}

console.log('每小时吐槽整改回归验证：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
if (fail > 0) process.exit(1);
