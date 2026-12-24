'use strict';
/* 随心流 Flowin v2 · 后勤第十一轮（云主机网页端全量复查，网页端 v2.6.9.14.9.1.1.1.2，基于 v2.6.4 / 记录 011-H 之上）
 * 覆盖（每条都先用探针在 v2.6.3/2.6.4 代码上复现「修复前必败」，再修）：
 *  1 直开非心流/非秒表路由：启动即恢复会话并写回快照；切后台 / 关页后 focusSession、swSession 仍不被空态覆盖
 *  1b 直开设置页同样启动即恢复并写回，恢复后正常落盘
 *  2 屏幕常亮：隐藏期间被系统释放的锁回到前台自动补申请；隐藏时不再空发必被拒的申请
 *  3 后台标签被节流跳过整分钟：闹钟补响（离该分钟起点 ≤2 分钟、两次判定间隔 ≤30 分钟）；迟到更久 / 长休眠不补响旧闹钟
 *  4 未来 / 非正时间戳脏记录：store 拒收（≥ 次日 0 点、≤ 0）+ stats 全口径 scoped（ts∈(0, now]）兜底（清 O14）
 *  5 计时器脏 endAt 按总时长夹取并重锚（与 011-H 同口径：过期运行态 remain=0、endAt=now 待收口）
 *  6 响铃浮层显示期间命令面板不打开（不再把弹层压在浮层底下）；死代码清理断言
 *  7 版本 2.6.9.14.9.1.1.1.2 与资源清单一致；电脑/平板适配补丁（--topbar-h≥900 同步 62px、620–999 档主城卡右侧留出 ✕ 空间）
 * 运行：NODE_PATH=/home/user/flowin_web/node_modules node tests/round11.test.js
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
const DAY = 86400000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));

function createApp(preload, hash) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || ''), pretendToBeVisual: true, virtualConsole: vc });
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
  return Object.assign({ id: 81, hour: 10, minute: 0, enabled: true, missed: false, repeatMode: 0, repeatDays: [], label: '测试', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-23' }, o || {});
}

async function run() {
  /* 1. 直开分析页：启动即恢复会话；切后台 / 关页后两份会话都不被空态覆盖 */
  {
    const c = createApp(function (w) {
      w.localStorage.setItem('flowin.v2.focusSession', JSON.stringify({ mode: 0, running: true, elapsedMs: 60000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 30000 }));
      w.localStorage.setItem('flowin.v2.swSession', JSON.stringify({ running: true, startedAt: BASE - 5000, elapsedMs: 0, laps: [{ n: 1, lapMs: 1000, totalMs: 1000 }], lapStart: 1000, savedAt: BASE - 1000 }));
    }, '#/analytics');
    const F = c.F, ls = c.window.localStorage;
    eq(F.router.current().name, 'analytics', '1 直接落在分析页启动（心流/秒表页从未挂载）');
    const rt = F.pages.focus._rt;
    ok(rt.running === true && rt.elapsedMs === 90000, '1 启动即恢复心流：running=true，elapsed=60000+离开 30000');
    let fs0 = JSON.parse(ls.getItem('flowin.v2.focusSession'));
    ok(fs0 && fs0.running === true && fs0.elapsedMs === 90000 && fs0.savedAt === BASE, '1 启动恢复后立刻把补算结果写回快照（elapsed=90000, savedAt=now）');
    let hiddenState = 'visible';
    Object.defineProperty(c.doc, 'visibilityState', { configurable: true, get: () => hiddenState });
    hiddenState = 'hidden';
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    let fs1 = JSON.parse(ls.getItem('flowin.v2.focusSession'));
    let sw1 = JSON.parse(ls.getItem('flowin.v2.swSession'));
    ok(fs1 && fs1.running === true && fs1.elapsedMs === 90000, '1 切后台：focusSession 仍为运行态 90000（未被空态覆盖）');
    ok(sw1 && sw1.running === true && sw1.laps.length === 1 && sw1.startedAt === BASE - 5000, '1 切后台：swSession 仍保留原 startedAt 与计次');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    fs1 = JSON.parse(ls.getItem('flowin.v2.focusSession'));
    sw1 = JSON.parse(ls.getItem('flowin.v2.swSession'));
    ok(fs1.running === true && fs1.elapsedMs === 90000, '1 关页(pagehide)：focusSession 仍保留');
    ok(sw1.running === true && sw1.startedAt === BASE - 5000 && sw1.laps.length === 1, '1 关页(pagehide)：swSession 仍保留');
    // 之后真的回到心流页：运行态与时间不丢、不重复补算
    c.nav('focus');
    eq(rt.running, true, '1 返回心流页：运行态恢复');
    eq(rt.elapsedMs, 90000, '1 返回心流页：elapsed 仍为 90000（不重复补算离开时间）');
    // 秒表页：恢复为运行中 5s、计次 1 条
    c.nav('clock/stopwatch');
    ok(c.$('#swTime') !== null && c.$('#swTime').textContent === '00:05.00', '1 秒表恢复运行中 00:05.00：' + (c.$('#swTime') && c.$('#swTime').textContent));
    eq(c.$$('#swLaps .lap-row').length, 1, '1 秒表计次 1 条恢复');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }
  /* 1b. 直开设置页：同样启动即恢复并写回，恢复后 _saveSession 正常落盘 */
  {
    const c = createApp(function (w) {
      w.localStorage.setItem('flowin.v2.focusSession', JSON.stringify({ mode: 0, running: true, elapsedMs: 60000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 30000 }));
      w.localStorage.setItem('flowin.v2.swSession', JSON.stringify({ running: false, startedAt: 0, elapsedMs: 65000, laps: [{ lapMs: 1000, totalMs: 1000 }], lapStart: 65000, savedAt: BASE - 5000 }));
    }, '#/settings');
    const F = c.F, ls = c.window.localStorage;
    eq(F.router.current().name, 'settings', '1b 直开落在设置页');
    eq(F.pages.focus._rt.running, true, '1b 设置页启动即恢复心流运行态');
    eq(F.pages.focus._rt.elapsedMs, 90000, '1b 设置页启动即补算 elapsed=90000');
    const fsnap = JSON.parse(ls.getItem('flowin.v2.focusSession'));
    ok(fsnap.running === true && fsnap.elapsedMs === 90000 && fsnap.savedAt === BASE, '1b 启动恢复后立刻写回快照');
    const swSnap = JSON.parse(ls.getItem('flowin.v2.swSession'));
    ok(swSnap.running === false && swSnap.elapsedMs === 65000 && swSnap.laps.length === 1, '1b 暂停的秒表会话未被空态覆盖');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    const swSnap2 = JSON.parse(ls.getItem('flowin.v2.swSession'));
    ok(swSnap2 && swSnap2.elapsedMs === 65000 && swSnap2.laps.length === 1 && swSnap2.running === false, '1b 关页后暂停秒表 elapsed 与计次仍在');
    F.pages.focus._saveSession(true);
    const afterF = JSON.parse(ls.getItem('flowin.v2.focusSession'));
    ok(afterF && afterF.running === true && afterF.mode === 0, '1b 恢复后 _saveSession(true) 正常落盘');
    ok(c.pageErrors.length === 0, '1b 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 屏幕常亮：隐藏期间系统释放锁 → 回到前台自动补申请；隐藏时不空发必被拒的申请 */
  {
    let state = 'visible', requests = 0;
    const rel = {};
    const mk = () => ({ released: false, release: function () { this.released = true; return Promise.resolve(); }, addEventListener: function (ev, fn) { rel[ev] = fn; } });
    const c = createApp(function (w) {
      Object.defineProperty(w.navigator, 'wakeLock', {
        configurable: true,
        value: { request: function () { requests++; if (state !== 'visible') return Promise.reject(new Error('hidden')); return Promise.resolve(mk()); } }
      });
      Object.defineProperty(w.document, 'visibilityState', { configurable: true, get: () => state });
    }, '#/flip');
    const F = c.F;
    c.nav('flip');
    eq(await F.wake.request('flip'), true, '2 首次申请常亮成功');
    eq(requests, 1, '2 首次申请发 1 次请求');
    eq(F.wake.active('flip'), true, '2 持有者 flip 生效');
    eq(F.wake.active(), true, '2 锁生效');
    eq(c.$('#flipWake').textContent, '常亮已开', '2 按钮显示常亮已开');
    // 切后台：系统强制释放锁（此刻页面不可见）
    state = 'hidden';
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    rel.release();
    await wait(5);
    eq(requests, 1, '2 隐藏时被系统释放：不空发必被拒的重申请');
    eq(F.wake.active(), false, '2 隐藏时锁确实已不在');
    eq(F.wake.active('flip'), true, '2 持有者意图仍保留（回到前台要自动补）');
    // 回到前台：自动补申请
    state = 'visible';
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    await wait(5);
    eq(requests, 2, '2 回到前台自动补申请 1 次');
    eq(F.wake.active(), true, '2 回到前台锁恢复生效');
    eq(c.$('#flipWake').textContent, '常亮已开', '2 按钮仍为常亮已开');
    // 释放后回前台不再申请
    F.wake.release('flip');
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    await wait(5);
    eq(requests, 2, '2 无人持有常亮时回前台不再申请');
    eq(F.wake.active(), false, '2 释放后锁关闭');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 后台节流跳过整分钟：闹钟补响；迟到更久 / 长时间休眠不补响旧闹钟 */
  {
    const c = createApp();
    const F = c.F, AT = F.pages.alarm._test;
    c.nav('clock/alarm');
    // (a) 每天 10:01 的闹钟：10:00:30 判过一次，下一次已到 10:02:00（10:01 被节流跳过）→ 补响
    F.store.set('snooze', []);
    F.store.set('alarms', [alarm({ id: 81, hour: 10, minute: 1, repeatMode: 1, date: '' })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE + 30000));
    ok(!AT.ringing(), '3a 10:00:30 未到点不响');
    AT.checkAlarms(new Date(BASE + 2 * 60000));
    ok(!!AT.ringing() && AT.ringing().alarm.id === 81, '3a 被跳过的 10:01 整分钟补响');
    AT.stopRing();
    eq(AT.ringing(), null, '3a 停止后不响');
    // (b) 迟到 2.5 分钟（≥2 分钟窗口外）不补响
    F.store.set('alarms', [alarm({ id: 82, hour: 10, minute: 1, repeatMode: 1, date: '' })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE + 30000));
    AT.checkAlarms(new Date(BASE + 3 * 60000 + 30000));
    ok(!AT.ringing(), '3b 10:01 已过去 150s 超过补响窗口，不补响');
    // (c) 长时间休眠（两次判定间隔 40 分钟）不补响旧闹钟
    F.store.set('alarms', [alarm({ id: 83, hour: 10, minute: 39, repeatMode: 1, date: '' })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE));
    AT.checkAlarms(new Date(BASE + 40 * 60000 + 15000));
    ok(!AT.ringing(), '3c 间隔 40 分钟的休眠回来不补响 10:39 旧闹钟');
    // (d) 当天单次闹钟被跳过整分钟：同样补响，停止后关闭且不算 missed
    F.store.set('alarms', [alarm({ id: 84, hour: 10, minute: 1, repeatMode: 0, date: '2026-12-23' })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE + 30000));
    AT.checkAlarms(new Date(BASE + 2 * 60000));
    ok(!!AT.ringing() && AT.ringing().alarm.id === 84, '3d 单次闹钟被跳过整分钟也补响');
    eq(F.store.get('alarms')[0].missed, false, '3d 响铃期间不误标 missed');
    AT.stopRing();
    eq(F.store.get('alarms')[0].enabled, false, '3d 停止后单次闹钟关闭');
    eq(F.store.get('alarms')[0].missed, false, '3d 停止后不算 missed');
    // (e) 同一被跳过的分钟里有两个闹钟：第一个响、第二个排队不丢
    F.store.set('alarms', [alarm({ id: 85, hour: 10, minute: 1, repeatMode: 1, date: '' }), alarm({ id: 86, hour: 10, minute: 1, repeatMode: 1, date: '' })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE + 30000));
    AT.checkAlarms(new Date(BASE + 2 * 60000));
    eq(AT.ringing() && AT.ringing().alarm.id, 85, '3e 第一个闹钟响');
    eq(AT.pending().length, 1, '3e 第二个闹钟进排队');
    AT.stopRing();
    eq(AT.ringing() && AT.ringing().alarm.id, 86, '3e 停止后第二个接着响');
    AT.stopRing();
    // (f) 正常整分钟跨分钟不重复触发
    F.store.set('alarms', [alarm({ id: 87, hour: 10, minute: 0, repeatMode: 1, date: '' })]);
    AT.reset();
    AT.checkAlarms(new Date(BASE));
    ok(!!AT.ringing() && AT.ringing().alarm.id === 87, '3f 10:00 正常触发');
    AT.checkAlarms(new Date(BASE + 59000));
    eq(AT.pending().length, 0, '3f 同分钟下一秒不重复入队');
    eq(AT.ringing().alarm.id, 87, '3f 仍只有同一个闹钟在响');
    AT.stopRing();
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 未来 / 非正时间戳脏记录：store 拒收 + stats 全口径 scoped（ts∈(0, now]）兜底（O14） */
  {
    const c = createApp();
    const F = c.F, st = F.stats;
    const midnight = new Date(2026, 11, 24).getTime();
    const dirty = [
      { ts: BASE + 5 * DAY, mode: 0, minutes: 25, tag: '未来1' },
      { ts: BASE, mode: 0, minutes: 25, tag: '今天' },
      { ts: 0, mode: 0, minutes: 25, tag: '零点' },
      { ts: -1000, mode: 0, minutes: 25, tag: '负数' },
      { ts: midnight, mode: 0, minutes: 25, tag: '明晚' },
      { ts: BASE + 2 * 3600000, mode: 0, minutes: 10, tag: '今天晚些' },
      { ts: BASE - DAY, mode: 0, minutes: 30, tag: '昨天' }
    ];
    F.store.set('records', dirty);
    eq(F.store.get('records').map((r) => r.tag), ['今天晚些', '今天', '昨天'], '4 store 拒收未来日期(≥明日 0 点)与非正时间戳，当日记录保留并按 ts 倒序');
    // 绕过 store 直接喂原始脏数据给统计层：所有口径都只认 ts∈(0, now]
    const sum = st.summary(dirty, BASE);
    eq(sum.totalMinutes, 55, '4 summary.totalMinutes 只算 25(今天)+30(昨天)，晚于此刻的「今天晚些」也不计入');
    eq(sum.count, 2, '4 summary.count 只算 2 条有效');
    eq(sum.todayMinutes, 25, '4 todayMinutes 25');
    eq(sum.weekMinutes, 55, '4 weekMinutes 55（不含未来）');
    eq(sum.weekCount, 2, '4 weekCount 2');
    eq(sum.streak, { current: 2, longest: 2, todayDone: true }, '4 streak 不被未来脏记录拉长');
    eq(sum.modeMinutes[0], 55, '4 modeMinutes 55');
    eq(sum.tags.reduce((s, t) => s + t.minutes, 0), 55, '4 标签分布合计 55');
    eq(sum.hours.reduce((s, h) => s + h.minutes, 0), 55, '4 时段分布合计 55');
    eq(sum.days[6].minutes, 25, '4 近 7 天今天列 25');
    eq(sum.avgMinutes, 28, '4 平均值按有效记录算（55/2）');
    eq(sum.heatmap.days.filter((d) => !d.future && d.minutes > 0).map((d) => d.date), ['2026-12-22', '2026-12-23'], '4 热力图只有昨天与今天有数据');
    ok(sum.heatmap.days.filter((d) => d.future).every((d) => d.minutes === 0 && d.level === -1), '4 热力图未来格一律 0 分钟 / level -1');
    eq(st.todayMinutes([{ ts: BASE + 3600000, mode: 0, minutes: 40, tag: '今但晚于此刻' }], BASE), 0, '4 今天但晚于此刻的时间戳同样不计入今日');
    const fut = [{ ts: BASE + DAY, mode: 0, minutes: 50, tag: '明天' }, { ts: 0, mode: 0, minutes: 50, tag: '零点' }, { ts: BASE + 1, mode: 0, minutes: 50, tag: '1ms后' }];
    eq(st.streak(fut, BASE), { current: 0, longest: 0, todayDone: false }, '4 只有未来记录时连续天数为 0');
    eq(st.totalMinutes(fut), 0, '4 totalMinutes 过滤未来/非正');
    eq(st.weekMinutes(fut, BASE), 0, '4 weekMinutes 过滤未来');
    eq(st.summary(fut, BASE).weekCount, 0, '4 weekCount 过滤未来');
    eq(st.todayMinutes(fut, BASE), 0, '4 todayMinutes 过滤未来');
    eq(st.modeMinutes(fut), [0, 0, 0, 0, 0, 0], '4 modeMinutes 过滤未来');
    eq(st.tagMinutes(fut), [], '4 tagMinutes 过滤未来');
    eq(st.hourBuckets(fut).map((b) => b.minutes), [0, 0, 0, 0], '4 hourBuckets 过滤未来');
    eq(st.heatmap(fut, BASE, 4).days.filter((d) => !d.future && d.minutes > 0).length, 0, '4 heatmap 过滤未来');
    eq(st.summary(fut, BASE).totalMinutes, 0, '4 summary 全脏数据时归零');
    eq(st.last7Days(fut, BASE).every((d) => d.minutes === 0 && d.count === 0), true, '4 last7Days 过滤未来');
    // 边界：恰好等于 now 保留；now+1ms、ts=0 剔除
    const edge = st.scoped([{ ts: BASE, minutes: 1 }, { ts: BASE + 1, minutes: 1 }, { ts: 0, minutes: 1 }], BASE);
    eq(edge.length, 1, '4 边界：ts===now 保留，now+1ms 与 ts=0 剔除');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 计时器脏 endAt：按总时长夹取并重锚（与 011-H 同口径） */
  {
    const c = createApp();
    const F = c.F;
    F.store.set('timers', [
      { id: 1, totalSec: 60, remainMs: 60000, endAt: BASE + 999 * DAY, running: true },
      { id: 2, totalSec: 120, remainMs: 999 * 1000, endAt: BASE + 999 * DAY, running: false },
      { id: 3, totalSec: 60, remainMs: 0, endAt: BASE - 5000, running: true },
      { id: 4, totalSec: 60, remainMs: 60000, endAt: BASE + 30000, running: true }
    ]);
    const ts = F.store.get('timers');
    eq(ts[0].endAt, BASE + 60000, '5 运行中脏 endAt 夹到 now + totalSec*1000（重锚）');
    eq(ts[0].remainMs, 60000, '5 运行中 remainMs 不超过总时长');
    eq(ts[0].running, true, '5 仍保持运行');
    eq(ts[1].remainMs, 120000, '5 暂停态 remainMs 夹到总时长');
    eq(ts[1].endAt, 0, '5 暂停态 endAt 归零');
    eq(ts[2].remainMs, 0, '5 已过点的运行中计时器 remainMs=0 等收口响铃');
    eq(ts[2].running, true, '5 已过点仍标记运行中（交由 tick 收口）');
    eq(ts[2].endAt, BASE, '5 已过点 endAt 重锚为 now');
    eq(ts[3].remainMs, 30000, '5 正常 endAt 不受影响');
    eq(ts[3].endAt, BASE + 30000, '5 正常 endAt 保持');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 响铃浮层期间命令面板不打开；死代码已清理 */
  {
    const c = createApp();
    const F = c.F;
    F.ui.overlay('probeRing', '<div class="ring-screen"><button type="button" class="btn primary">停止</button></div>');
    eq(F.ui.palette(), null, '6 浮层显示期间 palette() 返回 null');
    eq(c.$('#paletteInput'), null, '6 浮层显示期间不生成命令面板输入框');
    F.ui.overlayClose('probeRing');
    const pm = F.ui.palette();
    ok(!!pm && !!c.$('#paletteInput'), '6 浮层关闭后命令面板正常打开');
    if (pm && pm.close) pm.close();
    ok(typeof F.ui._done === 'undefined', '6 死属性 F.ui._done 已移除');
    ok(!('leftAt' in F.pages.focus._rt), '6 死字段 focus._rt.leftAt 已移除');
    ok(c.pageErrors.length === 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致；电脑 / 平板适配补丁在位 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '7 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.4') < 0, '7 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '7 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '7 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '7 offline-manifest 资源数量 >= 40');
    const layout = fs.readFileSync(path.join(ROOT, 'css/layout.css'), 'utf8');
    ok(/@media \(min-width: 900px\) \{[\s\S]*?:root \{ --topbar-h: 62px; \}/.test(layout), '7 ≥900 档 --topbar-h 同步为实际顶栏高 62px');
    const pages = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    ok(pages.indexOf('padding: 18px 52px 18px 18px') >= 0, '7 620–999 档主城卡右侧留出 ✕ 按钮空间');
    // 断点顺序未被破坏：仍保留 1600 / 900 / 600 / 599 档
    ['min-width: 1600px', 'min-width: 900px', 'min-width: 600px', 'max-width: 599px'].forEach(function (q) {
      ok(layout.indexOf(q) >= 0, '7 layout.css 仍含断点 ' + q);
    });
    // 脚本数量口径：index.html 按序加载 30 个外部脚本（另有 1 段首屏内联脚本）
    eq((HTML.match(/<script\s+src=/g) || []).length, 30, '7 index.html 外部脚本 30 个');
    ok(c.pageErrors.length === 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n后勤第十一轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}

run().catch(function (e) { console.error(e); process.exit(1); });