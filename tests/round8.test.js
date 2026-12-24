'use strict';
/* 随心流 Flowin v2 · 后勤第八轮（网页端 v2.6.9.14.9.1.1.1.2，基于 v2.6.0 基线）
 * 覆盖：
 *  1 响铃浮层停留很久（如 40 分钟）后才点「稍后提醒」：snooze 的 createdAt 作锚点，
 *    下一秒不被过期清理误关，到点仍再次响铃（v2.6.0 会被 expireOnceAlarms 当过期清掉，toast 说会响实际不响）
 *  2 当天已错过的单次闹钟（enabled=false, missed=true, date=今天）：打开编辑日期回填到明天，
 *    保存后自动恢复开启（含改时间保存 / 不改直接保存）；手动关闭的闹钟编辑保存仍保持关闭
 *  3 snooze 队列持久化清洗（store.set('snooze', ...)）保留 createdAt；旧数据无 createdAt 照常工作，
 *    无 createdAt 且超出原目标尾巴的陈旧 snooze 仍判过期（不破坏 v2.5.0 的过期语义）
 *  4 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/round8.test.js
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

function createApp() {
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

function alarm(o) {
  return Object.assign({
    id: 61, hour: 10, minute: 0, enabled: true, missed: false, repeatMode: 0, repeatDays: [],
    label: '测试', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-23'
  }, o || {});
}

async function run() {
  /* 1. 响铃浮层挂很久后才点稍后提醒：仍能再响 */
  {
    const c = createApp();
    const F = c.F, AT = F.pages.alarm._test;
    c.nav('clock/alarm');
    F.store.set('snooze', []);
    F.store.set('alarms', [alarm({ id: 61 })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE));
    ok(!!AT.ringing() && AT.ringing().alarm.id === 61, '1 10:00 单次闹钟响铃');
    const late = BASE + 40 * 60000; // 睡过头 40 分钟才点稍后提醒
    c.setNow(late);
    AT.checkAlarms(new Date(late));
    ok(!!AT.ringing(), '1 响铃浮层挂 40 分钟仍保持响铃（未被 tick 关掉）');
    AT.snoozeRing();
    const sn = F.store.get('snooze');
    eq(sn.length, 1, '1 稍后提醒已入队');
    eq(sn[0].fireAt, late + 10 * 60000, '1 再响时刻 = 点击时刻 + 10 分钟');
    eq(sn[0].left, 2, '1 剩余次数 2');
    eq(sn[0].createdAt, late, '1 snooze 带 createdAt = 点击时刻');
    const tx = c.toastTexts().join(' | ');
    ok(tx.indexOf('已稍后提醒') >= 0, '1 toast 提示已稍后提醒');
    // 下一秒心跳：v2.6.0 这里会把单次闹钟判过期并清掉 snooze
    AT.checkAlarms(new Date(late + 1000));
    let a = F.store.get('alarms')[0];
    eq(a.enabled, true, '1 下一秒不误关单次闹钟');
    eq(a.missed, false, '1 下一秒不误标 missed');
    eq(F.store.get('snooze').length, 1, '1 稍后提醒队列保留');
    // 持久化清洗后 createdAt 仍在
    F.store.set('snooze', F.store.get('snooze'));
    eq(F.store.get('snooze')[0].createdAt, late, '1 store 清洗保留 createdAt');
    // 到点再次响铃
    c.setNow(late + 10 * 60000);
    AT.checkAlarms(new Date(late + 10 * 60000));
    ok(!!AT.ringing() && AT.ringing().alarm.id === 61, '1 到点再次响铃');
    eq(AT.ringing().left, 2, '1 再次响铃剩余次数 2');
    eq(F.store.get('snooze').length, 0, '1 再响时队列已出队');
    AT.stopRing();
    eq(F.store.get('alarms')[0].enabled, false, '1 停止后单次闹钟关闭');
    eq(F.store.get('alarms')[0].missed, false, '1 停止后不算错过');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 当天错过的单次闹钟：编辑保存恢复开启 */
  {
    const c = createApp();
    const F = c.F, AT = F.pages.alarm._test;
    c.nav('clock/alarm');
    F.store.set('snooze', []);
    F.store.set('alarms', [alarm({ id: 71, hour: 7, minute: 0 })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE)); // 10:00 → 07:00 已过 → 自动关闭并标 missed
    let a = F.store.get('alarms')[0];
    eq(a.enabled, false, '2 10:00 时 07:00 单次自动关闭');
    eq(a.missed, true, '2 自动关闭标 missed');
    eq(c.$('.alarm-item[data-id="71"] .alarm-when').textContent, '已错过 · 原定 12-23 07:00', '2 列表显示已错过');
    c.$('.alarm-item[data-id="71"]').click();
    await wait(5);
    ok(c.$('#aeTime') !== null, '2 打开编辑弹层');
    eq(c.$('#aeDate').value, '2026-12-24', '2 已错过的当天单次：日期回填到明天（不再显示已过去的今天）');
    eq(c.$('#aeTime').value, '07:00', '2 时间回填 07:00');
    // 改到 20:00 保存 → 应为明天 20:00 且开启
    c.$('#aeTime').value = '20:00';
    c.$('#aeSave').click();
    await wait(5);
    a = F.store.get('alarms')[0];
    eq(a.enabled, true, '2 改时间保存后自动恢复开启');
    eq(a.missed, false, '2 保存后清 missed');
    eq(a.date, '2026-12-24', '2 保存日期 明天');
    eq(a.hour, 20, '2 保存 hour 20');
    ok(c.$('.alarm-item[data-id="71"] .alarm-when').textContent.indexOf('明天 20:00') >= 0, '2 列表显示 下次 明天 20:00: ' + c.$('.alarm-item[data-id="71"] .alarm-when').textContent);
    ok(c.$('#alarmNextText').textContent.indexOf('明天 20:00') >= 0, '2 下次闹钟摘要含 明天 20:00: ' + c.$('#alarmNextText').textContent);

    // 不改时间直接点保存 → 也应是明天 07:00 且开启
    F.store.set('alarms', [alarm({ id: 72, hour: 7, minute: 0 })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE));
    eq(F.store.get('alarms')[0].missed, true, '2 72 号错过');
    c.$('.alarm-item[data-id="72"]').click();
    await wait(5);
    c.$('#aeSave').click();
    await wait(5);
    const b = F.store.get('alarms')[0];
    eq(b.enabled, true, '2 不改内容直接保存也恢复开启');
    eq(b.date, '2026-12-24', '2 直接保存日期 明天');
    eq(b.hour, 7, '2 直接保存 hour 7');

    // 手动关闭的单次闹钟编辑保存仍保持关闭（不误开）
    F.store.set('alarms', [alarm({ id: 73, hour: 7, minute: 0, enabled: false, missed: false })]);
    c.$('.alarm-item[data-id="73"]').click();
    await wait(5);
    c.$('#aeTime').value = '20:00';
    c.$('#aeSave').click();
    await wait(5);
    const d = F.store.get('alarms')[0];
    eq(d.enabled, false, '2 手动关闭的闹钟编辑保存仍保持关闭');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. snooze 兼容与边界 */
  {
    const c = createApp();
    const F = c.F, AT = F.pages.alarm._test;
    c.nav('clock/alarm');
    AT.reset();
    // 无 createdAt 的旧 snooze：超出原目标尾巴 → 仍判过期（v2.5.0 语义不变）
    F.store.set('alarms', [alarm({ id: 81, date: '2026-12-20', hour: 7 })]);
    F.store.set('snooze', [{ fireAt: BASE + 5 * 60000, alarmId: 81, left: 1 }]);
    AT.checkAlarms(new Date(BASE));
    eq(F.store.get('alarms')[0].enabled, false, '3 无 createdAt 的陈旧 snooze 仍判过期');
    eq(F.store.get('snooze').length, 0, '3 过期清掉 snooze');
    // 有 createdAt 但 fireAt 超出 anchor+maxTail → 仍判过期
    F.store.set('alarms', [alarm({ id: 82, date: '2026-12-20', hour: 7, enabled: true, missed: false })]);
    const tgt = new Date(2026, 11, 20, 7, 0, 0, 0).getTime();
    F.store.set('snooze', [{ fireAt: BASE + 90 * 60000, alarmId: 82, left: 2, createdAt: BASE }]);
    // createdAt = BASE > target；maxTail = (10*3+5) 分钟 = 35 分钟 → BASE+90 分 超出
    AT.checkAlarms(new Date(BASE));
    eq(F.store.get('alarms')[0].enabled, false, '3 createdAt 锚点外（超出 maxTail）仍判过期');
    ok(tgt < BASE, '3 基线自检');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '4 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.0') < 0, '4 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '4 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '4 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n后勤第八轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });