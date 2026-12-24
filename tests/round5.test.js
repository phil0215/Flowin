'use strict';
/* 随心流 Flowin v2 · 后勤第五轮回归（基于 v2.4.1，与每小时吐槽整改 v2.4.0 增量合并后的验收）
 * 覆盖：
 *  1 单次闹钟过期语义：nextRingAt 过期返回 null、expireOnceAlarms 自动关闭并清稍后提醒、
 *    重新开启自动重排期（今天未过用今天 / 否则明天）、已错过单次编辑日期回填、列表显示已关闭、摘要不误报
 *  2 稍后提醒落地反馈 toast（再次响铃时刻 + 剩余次数）与响铃中状态文案
 *  3 心流记录标签语义（休息 / 睡眠默认记模式名，不冒用「专注」）、切模式标签跟随、分析页最近记录列
 *  4 完成时间戳回推（后台节流晚到 30 秒，记录写真实完成时刻）、恢复会话补记同样回推并保留模式标签
 *  5 版本 2.4.1 与资源清单一致
 * 运行：NODE_PATH=/opt/runtime/nodejs/node_modules node tests/round5.test.js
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

/* 切模式：有进度（含已完成但 elapsedMs>0）会弹确认框，点确定 */
async function switchMode(c, mode) {
  c.$('[data-mode="' + mode + '"]').click();
  const okBtn = c.$('#modalRoot [data-act="ok"]');
  if (okBtn) okBtn.click();
  await wait();
}

function mkAlarm(o) {
  return Object.assign({
    id: 31, hour: 7, minute: 0, enabled: true, repeatMode: 0, repeatDays: [],
    label: '过期单次', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 2, date: '2026-12-20'
  }, o || {});
}

async function run() {
  /* 1. 单次闹钟过期语义 */
  {
    const c = createApp();
    const F = c.F;
    const AT = F.pages.alarm._test;
    const tgt = AT.onceTarget({ hour: 7, minute: 0, date: '2026-12-20' });
    eq(tgt, new Date(2026, 11, 20, 7, 0, 0, 0).getTime(), '1 onceTarget 计算 date@hour:minute');
    eq(AT.onceTarget({ hour: 7, minute: 0, date: '' }), null, '1 onceTarget 无日期返回 null');
    eq(AT.nextRingAt(mkAlarm({ date: '2026-12-20' }), BASE), null, '1 nextRingAt 过期单次 → null（不再滚明天）');
    eq(AT.nextRingAt(mkAlarm({ hour: 10, minute: 5, date: '2026-12-20' }), BASE), null, '1 nextRingAt 过期单次即使今日时刻未到 → null');
    eq(AT.nextRingAt(mkAlarm({ hour: 11, minute: 0, date: '2026-12-23' }), BASE), new Date(2026, 11, 23, 11, 0, 0, 0).getTime(), '1 nextRingAt 今日未到的单次 → 今天');
    eq(AT.nextRingAt(mkAlarm({ hour: 7, minute: 0, date: '2026-12-23' }), BASE), null, '1 nextRingAt 今日已过的单次 → null');
    eq(AT.nextRingAt(mkAlarm({ hour: 11, minute: 0, date: '' }), BASE), new Date(2026, 11, 23, 11, 0, 0, 0).getTime(), '1 nextRingAt 空日期兜底：今天未到 → 今天');
    eq(AT.nextRingAt(mkAlarm({ hour: 7, minute: 0, date: '' }), BASE), new Date(2026, 11, 24, 7, 0, 0, 0).getTime(), '1 nextRingAt 空日期兜底：今天已过 → 明天');
    eq(AT.nextRingAt(mkAlarm({ repeatMode: 1, date: '', hour: 8, minute: 0 }), BASE), new Date(2026, 11, 24, 8, 0, 0, 0).getTime(), '1 nextRingAt 每天重复 → 明天 08:00');

    // 预置：过期单次 31、未来单次 32（12-24 09:30）、每天 33（08:00）
    F.store.set('alarms', [
      mkAlarm({ id: 31, date: '2026-12-20' }),
      mkAlarm({ id: 32, date: '2026-12-24', hour: 9, minute: 30, label: '明天单次' }),
      mkAlarm({ id: 33, repeatMode: 1, date: '', hour: 8, minute: 0, label: '每天早八' })
    ]);
    F.store.set('snooze', [
      { fireAt: BASE + 300000, alarmId: 31, left: 1 },
      { fireAt: BASE + 400000, alarmId: 33, left: 2 }
    ]);
    c.nav('clock/alarm');
    F.pages.alarm.tick();
    const list = F.store.get('alarms');
    eq(list.find((a) => a.id === 31).enabled, false, '1 checkAlarms/tick 自动关闭过期单次闹钟');
    eq(list.find((a) => a.id === 32).enabled, true, '1 未来单次保持开启');
    eq(list.find((a) => a.id === 33).enabled, true, '1 每天重复保持开启');
    const sn = F.store.get('snooze');
    eq(sn.some((x) => x.alarmId === 31), false, '1 过期单次的稍后提醒一并清除');
    eq(sn.some((x) => x.alarmId === 33), true, '1 其它闹钟的稍后提醒保留');
    eq(c.$('.alarm-item[data-id="31"] .alarm-when').textContent, '已错过 · 原定 12-20 07:00', '1 列表过期单次显示「已错过」与原因');
    ok(c.$('#alarmNextText').textContent.indexOf('今天 10:06') >= 0, '1 下次闹钟摘要跳过已过期单次，优先显示其它闹钟的稍后提醒: ' + c.$('#alarmNextText').textContent);

    // 重新开启过期单次：10:00 → 明天 07:00
    AT.toggleAlarm(31, true);
    let a31 = F.store.get('alarms').find((a) => a.id === 31);
    eq(a31.enabled, true, '1 重新开启过期单次');
    eq(a31.date, '2026-12-24', '1 10:00 重开 07:00 单次 → 日期顺延到明天');
    // 06:00 重开已过期（12-19）07:00 单次 → 今天 07:00
    F.store.update('alarms', (arr) => arr.map((x) => x.id === 31 ? Object.assign({}, x, { enabled: false, date: '2026-12-19' }) : x));
    c.setNow(new Date(2026, 11, 23, 6, 0, 0, 0).getTime());
    AT.toggleAlarm(31, true);
    a31 = F.store.get('alarms').find((a) => a.id === 31);
    eq(a31.date, '2026-12-23', '1 06:00 重开 07:00 过期单次 → 今天 07:00');
    eq(AT.nextRingAt(a31, new Date(2026, 11, 23, 6, 0, 0, 0).getTime()), new Date(2026, 11, 23, 7, 0, 0, 0).getTime(), '1 重开后下次响铃 = 今天 07:00');

    // 编辑已错过的单次：日期回填为今天未过或明天，保存不报错
    c.setNow(BASE);
    F.store.update('alarms', (arr) => arr.map((x) => x.id === 31 ? Object.assign({}, x, { enabled: false, date: '2026-12-20', hour: 7, minute: 0 }) : x));
    F.pages.alarm.refresh();
    c.$('.alarm-item[data-id="31"]').click();
    ok(!!c.$('#aeDate'), '1 打开单次闹钟编辑弹层');
    eq(c.$('#aeDate').value, '2026-12-24', '1 已过期单次编辑日期回填明天（10:00 看 07:00 已过）');
    c.$('#aeSave').click();
    await wait();
    ok(!c.$('#aeDate'), '1 保存后弹层关闭（无「请选择今天或之后」报错）');
    a31 = F.store.get('alarms').find((a) => a.id === 31);
    eq(a31.enabled, true, '1 保存后闹钟开启');
    eq(a31.date, '2026-12-24', '1 保存后的日期为明天');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 稍后提醒 toast + 响铃中状态文案 */
  {
    const c = createApp();
    const F = c.F;
    const AT = F.pages.alarm._test;
    F.store.set('alarms', [mkAlarm({ id: 31, date: '2026-12-23', hour: 10, minute: 0, snoozeMinutes: 10, snoozeTimes: 3 })]);
    F.store.set('snooze', []);
    c.nav('clock/alarm');
    AT.reset();
    AT.startRinging(F.store.get('alarms')[0], 3);
    eq(!!c.$('#ringSnooze'), true, '2 响铃浮层出现稍后提醒按钮');
    ok(c.$('#ringSnooze').textContent.indexOf('10:10 再响') >= 0, '2 按钮文案显示实际再响时刻: ' + c.$('#ringSnooze').textContent);
    F.pages.alarm.refresh();
    eq(c.$('.alarm-item[data-id="31"] .alarm-when').textContent, '响铃中', '2 响铃期间列表显示「响铃中」而非空白「下次」');
    c.$('#ringSnooze').click();
    await wait();
    ok(!AT.ringing(), '2 点稍后提醒后响铃结束');
    const sn = F.store.get('snooze');
    eq(sn.length, 1, '2 稍后提醒已入队');
    eq(sn[0].fireAt, BASE + 10 * 60000, '2 稍后提醒触发时刻 = +10 分钟');
    eq(sn[0].left, 2, '2 稍后提醒剩余次数 2');
    const tx = c.toastTexts().join(' | ');
    ok(tx.indexOf('已稍后提醒') >= 0 && tx.indexOf('10:10') >= 0 && tx.indexOf('剩 2 次') >= 0, '2 稍后提醒 toast 含再次响铃时刻与剩余次数: ' + tx);
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 心流记录标签语义 + 分析页展示 */
  {
    const c = createApp();
    const F = c.F;
    const FOCUS = F.pages.focus;
    F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 1, restMin: 1, sleepMin: 1, soundEnabled: false }));
    c.nav('focus');
    eq(FOCUS._rt.mode, 0, '3 初始模式专注');
    eq(FOCUS._rt.tag, '专注', '3 专注默认标签');
    c.$('#btnFlowToggle').click();
    c.runIntervals(250); // 锚定 lastTickAt
    c.advance(60000);
    c.runIntervals(250);
    c.flushRaf();
    eq(FOCUS._rt.running, false, '3 专注 1 分钟完成');
    let recs = F.store.get('records');
    eq(recs.length, 1, '3 写入 1 条记录');
    eq(recs[0].tag, '专注', '3 专注记录 tag=专注');
    eq(recs[0].mode, 0, '3 专注记录 mode=0');
    eq(recs[0].ts, BASE + 60000, '3 专注记录时间戳 = 完成时刻');

    // 切到休息（完成后 elapsedMs>0 仍会弹「切换模式」确认）
    await switchMode(c, 2);
    eq(FOCUS._rt.mode, 2, '3 切到休息模式');
    eq(FOCUS._rt.tag, '休息', '3 休息模式默认标签为「休息」');
    c.$('#btnFlowToggle').click();
    c.runIntervals(250);
    c.advance(60000);
    c.runIntervals(250);
    c.flushRaf();
    recs = F.store.get('records');
    eq(recs.length, 2, '3 休息完成写入第 2 条记录');
    eq(recs[0].tag, '休息', '3 休息记录 tag=休息（不冒用专注）');
    eq(recs[0].mode, 2, '3 休息记录 mode=2');

    // 切回专注：标签回到 专注
    await switchMode(c, 0);
    eq(FOCUS._rt.mode, 0, '3 切回专注');
    eq(FOCUS._rt.tag, '专注', '3 切回专注后标签回到专注');

    // 睡眠默认标签 睡眠
    await switchMode(c, 4);
    eq(FOCUS._rt.tag, '睡眠', '3 睡眠模式默认标签为「睡眠」');

    // 分析页：累计 2 次心流、最近记录标签列显示 专注 / 休息
    c.nav('analytics');
    const txt = c.$('#app').textContent || c.doc.body.textContent;
    ok(txt.indexOf('累计完成 2 次心流') >= 0, '3 分析页洞察「累计完成 2 次心流」');
    const tags = c.$$('.rec-tag').map((e) => e.textContent);
    ok(tags.indexOf('休息') >= 0 && tags.indexOf('专注') >= 0, '3 最近记录标签列显示 专注/休息: ' + tags.join(','));
    ok(tags.filter((t) => t === '休息').length === 1 && tags.filter((t) => t === '专注').length === 1, '3 最近记录每条标签各归其位');

    // 旧数据（休息记录 tag 误写「专注」）在分析页回退显示模式名「休息」
    F.store.update('records', (arr) => arr.map((r) => r.mode === 2 ? Object.assign({}, r, { tag: '专注' }) : r));
    F.pages.analytics.refresh ? F.pages.analytics.refresh() : c.nav('analytics');
    c.nav('focus'); c.nav('analytics');
    const tags2 = c.$$('.rec-tag').map((e) => e.textContent);
    ok(tags2.indexOf('休息') >= 0, '3 旧休息记录 tag=专注 回退显示模式名「休息」: ' + tags2.join(','));
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 完成时间戳回推 + 恢复会话补记 */
  {
    const c = createApp();
    const F = c.F;
    const FOCUS = F.pages.focus;
    F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 1, soundEnabled: false }));
    c.nav('focus');
    c.$('#btnFlowToggle').click();
    c.runIntervals(250);
    const anchor = BASE;
    // 模拟后台标签节流：一次心跳晚到 90 秒（时长 60 秒 → 溢出 30 秒）
    c.advance(90000);
    c.runIntervals(250);
    c.flushRaf();
    const recs = F.store.get('records');
    eq(recs.length, 1, '4 迟到完成写入 1 条记录');
    eq(recs[0].ts, anchor + 60000, '4 记录时间戳回推到真实完成时刻（now-30s）');
    eq((BASE + 90000) - recs[0].ts, 30000, '4 迟到 30 秒时 ts 比当前早 30 秒');
    eq(recs[0].tag, '专注', '4 迟到完成 tag=专注');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 恢复会话：休息运行中离开期间到点 → 补记时间回推且 tag=休息；旧会话 tag=专注 归一为模式名 */
  {
    const c = createApp((w) => {
      w.localStorage.setItem('flowin.v2.focusSession', JSON.stringify({
        mode: 2, running: true, elapsedMs: 0, durationMs: 60000,
        rhythmIndex: 0, moodIndex: 0, tag: '休息', savedAt: BASE - 120000
      }));
    });
    const F = c.F;
    const recs = F.store.get('records');
    eq(recs.length, 1, '5 离开期间到点的休息会话补记 1 条记录');
    eq(recs[0].mode, 2, '5 补记 mode=2');
    eq(recs[0].tag, '休息', '5 补记 tag=休息');
    eq(recs[0].ts, BASE - 60000, '5 补记时间戳 = savedAt + (dur - elapsedSaved) = 离开后 1 分钟');
    eq(recs[0].ts, BASE - 120000 + 60000, '5 补记时间戳按真实完成时刻回推');
    eq(F.pages.focus._rt.tag, '休息', '5 恢复会话当前模式标签 = 休息');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp((w) => {
      w.localStorage.setItem('flowin.v2.focusSession', JSON.stringify({
        mode: 4, running: false, elapsedMs: 30000, durationMs: 1800000,
        rhythmIndex: 0, moodIndex: 0, tag: '专注', savedAt: BASE - 10000
      }));
    });
    const F = c.F;
    eq(F.pages.focus._rt.mode, 4, '5 恢复睡眠会话');
    eq(F.pages.focus._rt.tag, '睡眠', '5 旧会话睡眠 tag=专注 归一为模式名「睡眠」');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 版本 2.4.1 与资源清单一致 */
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

  console.log('后勤第五轮回归验证：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail > 0) process.exit(1);
}

run().catch((e) => { console.error(e && e.stack || e); process.exit(1); });