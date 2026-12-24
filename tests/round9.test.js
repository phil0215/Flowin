'use strict';
/* 随心流 Flowin v2 · 后勤第九轮（网页端 v2.6.9.14.9.1.1.1.2，基于 v2.6.1 基线）
 * 覆盖：
 *  1 非计时模式换呼吸节奏保留已走时间（暂停/运行都不再清零），相位按新节奏立即重算
 *  2 计时型运行会话恢复：离开期间立刻计入 elapsed 并写回快照；首帧前切路由 cleanup 也不会抹掉离开时间
 *  3 自定义重复但未选任何重复日：数据清洗不得保留 enabled=true；toggleAlarm 明确拦截并 toast
 *  4 导入备份失败不掐掉当前运行中的专注/秒表；成功后清会话键并 resetRuntime
 *  5 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/round9.test.js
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
function put(w, key, val) { w.localStorage.setItem('flowin.v2.' + key, typeof val === 'string' ? val : JSON.stringify(val)); }

function alarm(o) {
  return Object.assign({
    id: 71, hour: 10, minute: 0, enabled: true, missed: false, repeatMode: 0, repeatDays: [],
    label: '测试', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-23'
  }, o || {});
}

async function run() {
  /* 1. 非计时模式换节奏保留 elapsed，并按新节奏重算相位 */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt, P = F.pages.focus;
    c.nav('focus');
    P._setMode(1);
    rt.elapsedMs = 5000; rt.running = false; rt.cycleProgress = 0; rt.breathText = '准备';
    P._selectRhythm(3); // 4-4-4-4 箱式，周期 16s，5s 落在第一个屏息段
    eq(rt.elapsedMs, 5000, '1 暂停中换节奏保留 elapsed=5000');
    eq(rt.rhythmIndex, 3, '1 rhythmIndex=3');
    eq(rt.cycleProgress, 5000 / 16000, '1 相位按 16s 箱式周期重算');
    eq(rt.breathText, '屏 息', '1 5s 处处于屏息段');
    eq(F.store.get('settings').rhythm, 3, '1 默认节奏写入设置');
    P._reset();
    P._start();
    P._tick(BASE); // 初始化 lastTickAt
    c.advance(1000);
    P._tick(BASE + 1000);
    eq(Math.round(rt.elapsedMs), 1000, '1 运行 1s 后 elapsed=1000');
    P._selectRhythm(2); // 5-5-5，周期 15s
    eq(Math.round(rt.elapsedMs), 1000, '1 运行中换节奏不清零 elapsed');
    eq(rt.rhythmIndex, 2, '1 运行中 rhythmIndex=2');
    eq(rt.cycleProgress, 1000 / 15000, '1 运行中相位按 15s 周期重算');
    eq(rt.breathText, '吸 气', '1 1s 处处于吸气段');
    P._pause();
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 计时型运行会话恢复：挂载即补算并写回，首帧前切路由不丢离开时间 */
  {
    const c = createApp((w) => put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 60000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 60000 }));
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    eq(rt.elapsedMs, 120000, '2 挂载时 elapsed 已补算=120000');
    eq(rt.remainMs, 480000, '2 挂载时 remain=480000');
    let snap = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
    ok(snap && snap.elapsedMs === 120000 && snap.savedAt === BASE && snap.running === true, '2 恢复后立刻写回快照');
    c.nav('analytics'); // 不 flushRaf，直接切路由触发 cleanup
    snap = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
    ok(snap && snap.elapsedMs === 120000 && snap.running === true, '2 首帧前切路由 cleanup 不抹掉离开时间');
    c.advance(30000);
    F.pages.focus._tick(BASE); // 恢复后首 tick 只初始化 lastTickAt，不补加离开时间
    F.pages.focus._tick(BASE + 30000);
    eq(rt.elapsedMs, 150000, '2 后续 30s 正常累计到 150000');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 自定义重复无重复日：清洗关闭 + 开关拦截 */
  {
    const c = createApp();
    const F = c.F, AT = F.pages.alarm._test;
    c.nav('clock/alarm');
    F.store.set('alarms', [alarm({ id: 71, repeatMode: 4, repeatDays: [], enabled: true })]);
    let a = F.store.get('alarms')[0];
    eq(a.enabled, false, '3 清洗自定义重复空白日：enabled=false');
    eq(a.date, '', '3 非单次闹钟不保留单次 date');
    eq(AT.toggleAlarm(71, true), false, '3 toggleAlarm 拒绝开启空白重复日');
    eq(F.store.get('alarms')[0].enabled, false, '3 拒绝开启后仍关闭');
    ok(c.toastTexts().some((t) => t.indexOf('请先编辑闹钟选择每周重复日') >= 0), '3 给出明确 toast');
    F.store.set('alarms', [alarm({ id: 72, repeatMode: 4, repeatDays: [1, 3], enabled: false })]);
    eq(AT.toggleAlarm(72, true), true, '3 有重复日可正常开启');
    eq(F.store.get('alarms')[0].enabled, true, '3 有重复日 enabled=true');
    F.store.set('alarms', [alarm({ id: 73, repeatMode: 1, date: '2026-12-23', enabled: true })]);
    eq(F.store.get('alarms')[0].date, '', '3 每天重复不保留旧 date');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 导入备份失败不掐掉正在跑的心流；成功后才清会话并 resetRuntime */
  {
    const c = createApp();
    const F = c.F, P = F.pages.focus, rt = P._rt;
    P._setMode(0);
    rt.elapsedMs = 30000; rt.durationMs = 600000;
    P._start();
    F.storage.set('swSession', { running: true, startedAt: BASE, elapsedMs: 0, laps: [], lapStart: 0, savedAt: BASE });
    ok(!!c.window.localStorage.getItem('flowin.v2.focusSession'), '4 导入前 focusSession 存在');
    c.nav('settings');
    ok(typeof F.pages.settings._activeImport === 'function', '4 设置页导入入口已挂载');
    F.ui.confirm = function () { return Promise.resolve(true); };
    F.backup.importData = function () { return { ok: false, error: '磁盘写入失败' }; };
    F.pages.settings._activeImport(JSON.stringify({ app: 'Flowin', schema: F.DATA.schema, data: { settings: F.store.get('settings') } }));
    await wait(10);
    ok(rt.running === true, '4 导入失败后运行中心流未被 resetRuntime 掐掉');
    ok(!!c.window.localStorage.getItem('flowin.v2.focusSession'), '4 导入失败后 focusSession 仍保留');
    ok(!!c.window.localStorage.getItem('flowin.v2.swSession'), '4 导入失败后 swSession 仍保留');
    ok(c.toastTexts().some((t) => t.indexOf('导入失败') >= 0), '4 提示导入失败');
    F.backup.importData = function () { return { ok: true, counts: { records: 0, alarms: 0, cities: 3 } }; };
    F.pages.settings._activeImport(JSON.stringify({ app: 'Flowin', schema: F.DATA.schema, data: { settings: F.store.get('settings') } }));
    await wait(10);
    ok(rt.running === false && rt.elapsedMs === 0, '4 导入成功后 resetRuntime 复位运行态');
    ok(c.window.localStorage.getItem('flowin.v2.focusSession') === null, '4 导入成功后移除 focusSession');
    ok(c.window.localStorage.getItem('flowin.v2.swSession') === null, '4 导入成功后移除 swSession');
    ok(c.toastTexts().some((t) => t.indexOf('已导入备份') >= 0), '4 提示导入成功');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '5 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.1') < 0, '5 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '5 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '5 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '5 offline-manifest 资源数量 >= 40');
  }

  console.log('\n后勤第九轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });