'use strict';
/* 随心流 Flowin v2 · 后勤第十轮（网页端 v2.6.9.14.9.1.1.1.2，基于 v2.6.2 基线）
 * 覆盖：
 *  1 启动即恢复心流/秒表会话：直接打开分析/设置路由后触发 pagehide，也不能把运行会话覆盖成空态
 *  2 秒表暂停会话直开其他路由 + pagehide 后仍保留 elapsed 与计次
 *  3 计时器坏 endAt 按总时长夹取；归零瞬间点暂停/继续按结束收口，不再停在 0 或重置整段
 *  4 备份校验拒绝空 data / 错类型 data，且当前数据不被清空；repeatText 自定义空白日不再显示“单次”
 *  5 闹钟 100 条上限明确拒绝并 toast，不写入后被清洗却提示“已添加”
 *  6 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/round10.test.js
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
  ctx.click = (sel) => { const el = ctx.$(sel); if (!el) throw new Error('missing ' + sel); el.click(); };
  ctx.setVal = (el, val, ev) => { el.value = val; el.dispatchEvent(new window.Event(ev || 'input', { bubbles: true })); };
  ctx.choose = (el, val) => { el.value = val; el.dispatchEvent(new window.Event('change', { bubbles: true })); };
  ctx.lastToast = () => { const t = ctx.toastTexts(); return t.length ? t[t.length - 1] : ''; };
  return ctx;
}
function put(w, key, val) { w.localStorage.setItem('flowin.v2.' + key, typeof val === 'string' ? val : JSON.stringify(val)); }
function alarm(o) {
  return Object.assign({
    id: 1, hour: 10, minute: 0, enabled: true, missed: false, repeatMode: 0, repeatDays: [],
    label: '测试', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-23'
  }, o || {});
}

async function run() {
  /* 1. 启动即恢复心流/秒表：直开分析页后 pagehide 不得把运行会话覆盖成空态 */
  {
    const c = createApp((w) => {
      w.location.hash = '#/analytics';
      put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 60000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 60000 });
      put(w, 'swSession', { running: true, startedAt: BASE - 20000, elapsedMs: 10000, laps: [], lapStart: 0, savedAt: BASE - 20000 });
    });
    const F = c.F, rt = F.pages.focus._rt, sw = F.pages.stopwatch._state;
    eq(F.router.current() && F.router.current().name, 'analytics', '1 直开落在分析页');
    eq(rt.elapsedMs, 120000, '1 启动即补算心流离开时间 elapsed=120000');
    eq(rt.remainMs, 480000, '1 启动即补算 remain=480000');
    ok(rt.running === true, '1 心流仍为运行态');
    eq(F.pages.stopwatch._elapsed(BASE), 30000, '1 启动即恢复秒表 elapsed=30000');
    ok(sw.running === true, '1 秒表仍为运行态');
    // 切后台/关页（未进过心流或秒表页）：flushAll 不能把空态写回
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    const fsSnap = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
    ok(fsSnap && fsSnap.running === true && Math.round(fsSnap.elapsedMs) === 120000 && fsSnap.savedAt === BASE, '1 pagehide 后 focusSession 仍保留 120000/运行态');
    const swSnap = JSON.parse(c.window.localStorage.getItem('flowin.v2.swSession'));
    ok(swSnap && swSnap.running === true && swSnap.startedAt === BASE - 20000 && swSnap.elapsedMs === 10000, '1 pagehide 后 swSession 仍保留原始 startedAt/elapsed');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 秒表暂停会话直开设置页 + pagehide：elapsed 与计次不丢 */
  {
    const c = createApp((w) => {
      w.location.hash = '#/settings';
      put(w, 'swSession', { running: false, startedAt: 0, elapsedMs: 65000, laps: [{ lapMs: 1000, totalMs: 1000 }], lapStart: 65000, savedAt: BASE - 5000 });
    });
    const F = c.F, sw = F.pages.stopwatch._state;
    eq(F.router.current() && F.router.current().name, 'settings', '2 直开落在设置页');
    eq(sw.elapsedMs, 65000, '2 启动恢复暂停秒表 elapsed=65000');
    eq(sw.laps.length, 1, '2 启动恢复计次 1 条');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    const snap = JSON.parse(c.window.localStorage.getItem('flowin.v2.swSession'));
    ok(snap && snap.running === false && snap.elapsedMs === 65000 && snap.laps.length === 1, '2 pagehide 后暂停秒表与计次仍在');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 计时器坏 endAt 夹取 + 归零瞬间暂停/继续不重置整段 */
  {
    const c = createApp((w) => put(w, 'timers', [
      { id: 3, totalSec: 300, remainMs: 1, running: true, endAt: BASE + 999999999 },
      { id: 4, totalSec: 60, remainMs: 1, running: true, endAt: BASE - 5000 },
      { id: 5, totalSec: 60, remainMs: 999999999, running: false, endAt: 0 }
    ]));
    const F = c.F;
    c.nav('clock/timer');
    const arr = F.store.get('timers');
    eq(arr.length, 3, '3 三个计时器均保留');
    const t3 = arr.filter((t) => t.id === 3)[0];
    eq(t3.remainMs, 300000, '3 超大 endAt 按总时长夹取 remain=300000');
    ok(t3.endAt === BASE + 300000, '3 endAt 重新锚定到 now+300000（实际 ' + t3.endAt + '）');
    const t4 = arr.filter((t) => t.id === 4)[0];
    ok(t4.remainMs === 0 && t4.endAt === BASE && t4.running === true, '3 已过期运行计时器 remain=0 保留待收口');
    const t5 = arr.filter((t) => t.id === 5)[0];
    eq(t5.remainMs, 60000, '3 暂停态超大 remain 夹到 60000');

    const T = F.pages.timer._test;
    T.reset();
    F.store.set('timers', [{ id: 1, totalSec: 60, remainMs: 0, endAt: 0, running: false }]);
    T.toggleTimer(1);
    eq(F.store.get('timers').length, 0, '3 暂停态 remain=0 点继续：移除计时器直接收口');
    let ring = T.ringing();
    ok(ring && ring.id === 1 && ring.totalSec === 60, '3 立即进入响铃覆盖层');
    T.stopRinging();
    ok(T.ringing() === null, '3 停止响铃后清空');

    F.store.set('timers', [{ id: 2, totalSec: 120, remainMs: 120000, endAt: BASE - 10, running: true }]);
    T.toggleTimer(2);
    eq(F.store.get('timers').length, 0, '3 运行态恰好归零点暂停：按结束收口而非存成 0 暂停');
    ring = T.ringing();
    ok(ring && ring.id === 2 && ring.totalSec === 120, '3 运行归零响铃 id=2');
    T.stopRinging();
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 备份校验拒绝空/错类型 data；repeatText 自定义空白日 */
  {
    const c = createApp();
    const F = c.F;
    F.store.set('records', [{ ts: BASE - 1000, mode: 0, minutes: 25, tag: '专注' }]);
    let r = F.backup.importText(JSON.stringify({ app: 'Flowin', schema: 2, data: {} }));
    eq(r.ok, false, '4 空 data 备份被拒绝');
    eq(r.error, '备份不包含可导入的数据', '4 空 data 错误文案');
    eq(F.store.get('records').length, 1, '4 拒绝空备份后现有记录未被清空');
    r = F.backup.importText(JSON.stringify({ app: 'Flowin', schema: 2, data: { records: 'oops' } }));
    eq(r.ok, false, '4 records 非数组被拒绝');
    eq(r.error, '备份 records 格式错误', '4 records 错误文案');
    ok(!F.backup.validate({ app: 'Flowin', schema: 2, data: [] }).ok, '4 data 为数组被拒绝');
    ok(!F.backup.validate({ app: 'Flowin', schema: 2, data: { alarms: {} } }).ok, '4 alarms 非数组被拒绝');
    const ex = F.backup.exportData();
    ok(F.backup.validate(ex).ok, '4 正常导出备份仍通过校验');
    eq(F.util.fmt.repeatText(4, []), '未选重复日', '4 自定义无重复日不再显示“单次”');
    eq(F.util.fmt.repeatText(4, [0, 3]), '每周三、日', '4 正常自定义重复文案不变');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 闹钟 100 条上限：明确拒绝，不写入后被清洗却提示“已添加” */
  {
    const c = createApp();
    const F = c.F;
    c.nav('clock/alarm');
    const list = [];
    for (let i = 1; i <= 100; i++) list.push(alarm({ id: i, hour: i % 24, minute: i % 60, repeatMode: 1, repeatDays: [] }));
    F.store.set('alarms', list);
    eq(F.store.get('alarms').length, 100, '5 预置 100 条闹钟');
    c.click('#btnAddAlarm');
    c.choose(c.$('#aeRepeat'), '1');
    c.setVal(c.$('#aeTime'), '10:30', 'change');
    c.setVal(c.$('#aeLabel'), '第101个', 'input');
    c.click('#aeSave');
    eq(c.lastToast(), '闹钟数量已达上限（最多 100 个）', '5 满 100 条 toast 上限');
    eq(F.store.get('alarms').length, 100, '5 闹钟数量保持 100');
    ok(c.$('#aeSave') !== null, '5 上限拦截后编辑弹层未关闭');
    c.click('#aeCancel');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '6 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.2') < 0, '6 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '6 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '6 offline-manifest 资源数量 >= 40');
  }

  console.log('\n后勤第十轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });