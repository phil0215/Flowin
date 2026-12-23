'use strict';
/* 随心流 Flowin v2 · 会话恢复独立验证（刷新不丢心流 / 秒表进度）
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/session_restore.test.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPTS = [];
HTML.replace(/<script\s+src="([^"]+)"/g, function (_m, src) { SCRIPTS.push(src.split('?')[0]); return _m; });
const BASE = new Date(2026, 11, 23, 10, 0, 0, 0).getTime();
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; return; } fail++; console.log('  ✗ ' + m); }
function eq(a, e, m) { if (JSON.stringify(a) === JSON.stringify(e)) { pass++; return; } fail++; console.log('  ✗ ' + m + ' => 期望 ' + JSON.stringify(e) + '，实际 ' + JSON.stringify(a)); }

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
  if (typeof preload === 'function') preload(window);
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  ctx.F = window.FLOWIN;
  if (ctx.F && ctx.F.app && !ctx.F.app.booted) { try { ctx.F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  ctx.doc = window.document;
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  return ctx;
}
function put(w, key, val) { w.localStorage.setItem('flowin.v2.' + key, typeof val === 'string' ? val : JSON.stringify(val)); }

/* 1. 暂停态恢复：继续按钮 + 剩余时间 */
{
  const c = createApp((w) => put(w, 'focusSession', { mode: 0, running: false, elapsedMs: 300000, durationMs: 1500000, rhythmIndex: 0, moodIndex: 4, tag: '学习', savedAt: BASE - 3600000 }));
  const F = c.F, rt = F.pages.focus._rt;
  c.F.router.navigate('focus');
  eq(rt.mode, 0, '1 恢复模式 专注');
  eq(rt.elapsedMs, 300000, '1 恢复 elapsed 5min');
  eq(rt.remainMs, 1200000, '1 恢复 remain 20min');
  eq(c.$('#flowTime').textContent, '20:00', '1 显示 20:00');
  eq(c.$('#btnFlowToggle').textContent, '继续', '1 按钮 继续');
  ok(c.$('#flowStatus').textContent.indexOf('已暂停') === 0, '1 状态行 已暂停');
  eq(rt.tag, '学习', '1 标签恢复');
  eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
}

/* 2. 运行中计时型：离开 60s，挂载即补算完毕（第九轮修复：清理/保存不再发生在补算之前） */
{
  const c = createApp((w) => put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 60000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 60000 }));
  const F = c.F, rt = F.pages.focus._rt;
  c.F.router.navigate('focus');
  eq(rt.running, true, '2 恢复运行');
  eq(rt.elapsedMs, 120000, '2 挂载时 elapsed 已含离开 60s = 120s');
  eq(rt.remainMs, 480000, '2 挂载时 remain=480s');
  const snap = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
  ok(snap && snap.elapsedMs === 120000 && snap.savedAt === BASE, '2 恢复后立刻写回补算 elapsed，防重复补算');
  c.flushRaf(); // 第一帧：lastTickAt=0 初始化，不重复加离开时间
  c.flushRaf();
  eq(rt.running, true, '2 仍保持运行');
  eq(rt.elapsedMs, 120000, '2 后续帧不重复补算 elapsed');
  eq(rt.remainMs, 480000, '2 remain 保持 480s');
  eq(c.$('#btnFlowToggle').textContent, '暂停', '2 按钮 暂停');
  eq((F.store.get('records') || []).length, 0, '2 未到点不记完成');
  eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
}

/* 3. 运行中离开期间已到点：恢复即补记一条（ts=真实完成时刻），不重复 */
{
  const savedAt = BASE - 700000; // 离开 700s，duration 600s，elapsed 120s → 离完成差 480s，完成时刻 = savedAt+480s
  const c = createApp((w) => put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 120000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '工作', savedAt }));
  const F = c.F, rt = F.pages.focus._rt;
  c.F.router.navigate('focus');
  c.flushRaf(); c.flushRaf();
  const recs = F.store.get('records') || [];
  eq(rt.running, false, '3 已到点停止');
  eq(rt.remainMs, 0, '3 remain 0');
  eq(rt.breathText, '完 成', '3 状态 完 成');
  eq(recs.length, 1, '3 补记 1 条');
  eq(recs[0] && recs[0].minutes, 10, '3 记录 10 分钟');
  eq(recs[0] && recs[0].mode, 0, '3 记录 mode 0');
  eq(recs[0] && recs[0].tag, '工作', '3 记录 tag 工作');
  eq(recs[0] && recs[0].ts, savedAt + 480000, '3 ts=预计完成时刻');
  eq(c.$('#btnFlowToggle').textContent, '开始', '3 完成后按钮 开始（可重新开轮）');
  eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  // 再刷新一次：不应再重复补记
  const saved2 = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
  eq(saved2.running, false, '3 完成后落盘 running=false');
  const c2 = createApp((w) => put(w, 'focusSession', saved2));
  c2.F.router.navigate('focus'); c2.flushRaf(); c2.flushRaf();
  eq((c2.F.store.get('records') || []).length, 0, '3 再次启动不重复记');
}

/* 4. 非计时型（深呼吸）运行中恢复：elapsed 含离开时间 */
{
  const c = createApp((w) => put(w, 'focusSession', { mode: 1, running: true, elapsedMs: 4000, durationMs: 600000, rhythmIndex: 1, moodIndex: 2, tag: '专注', savedAt: BASE - 6000 }));
  const F = c.F, rt = F.pages.focus._rt;
  c.F.router.navigate('focus'); c.flushRaf(); c.flushRaf();
  eq(rt.mode, 1, '4 模式 深呼吸');
  eq(rt.running, true, '4 仍在运行');
  eq(rt.elapsedMs, 10000, '4 elapsed=4s+离开6s');
  eq(rt.rhythmIndex, 1, '4 节奏恢复');
  eq(c.$('#btnFlowToggle').textContent, '暂停', '4 按钮 暂停');
  eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
}

/* 5. 坏会话不崩：非法 mode / 坏 JSON 回退默认 */
{
  const c = createApp((w) => put(w, 'focusSession', { mode: 99, running: true, elapsedMs: -5, durationMs: 'x', savedAt: 'bad' }));
  const rt = c.F.pages.focus._rt;
  c.F.router.navigate('focus');
  eq(rt.mode, 0, '5 非法 mode 忽略');
  eq(rt.running, false, '5 不进入运行');
  eq(c.$('#flowTime').textContent, '25:00', '5 默认 25:00');
  eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  const c2 = createApp((w) => put(w, 'focusSession', '{not-json'));
  c2.F.router.navigate('focus');
  eq(c2.$('#flowTime').textContent, '25:00', '5 坏 JSON 默认 25:00');
  ok(Object.keys(c2.window.localStorage).some((k) => k.indexOf('flowin.v2.bad.focusSession.') === 0), '5 坏 JSON 隔离到 bad.*');
}

/* 6. 秒表：刷新后运行中按真实时间继续，计次保留 */
{
  const c = createApp((w) => put(w, 'swSession', { running: true, startedAt: BASE - 8000, elapsedMs: 2000, laps: [{ n: 1, lapMs: 2000, totalMs: 2000 }], lapStart: 2000, savedAt: BASE - 5000 }));
  const F = c.F, sw = F.pages.stopwatch._state;
  F.router.navigate('clock/stopwatch');
  eq(sw.running, true, '6 秒表恢复运行');
  eq(sw.laps.length, 1, '6 计次恢复 1 条');
  eq(F.pages.stopwatch._elapsed(BASE), 10000, '6 elapsed=2s+(BASE-(BASE-8s))=10s');
  eq(c.$('#swTime').textContent, '00:10.00', '6 显示 00:10.00');
  eq(c.$('#swToggle').textContent, '暂停', '6 按钮 暂停');
  eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  c.advance(1500); c.flushRaf();
  eq(c.$('#swTime').textContent, '00:11.50', '6 继续走 00:11.50');
  c.$('#swToggle').click();
  eq(sw.running, false, '6 可暂停');
  const saved = JSON.parse(c.window.localStorage.getItem('flowin.v2.swSession'));
  eq(saved.running, false, '6 暂停后落盘');
}

/* 7. 正常路径仍会写会话：开始→暂停→落盘字段正确；重置写空会话 */
{
  const c = createApp();
  const F = c.F, rt = F.pages.focus._rt;
  F.router.navigate('focus');
  c.$('#btnFlowToggle').click();
  c.flushRaf(); c.advance(3000); c.flushRaf();
  c.$('#btnFlowToggle').click();
  const s = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
  eq(s.running, false, '7 暂停会话落盘 running=false');
  eq(Math.round(s.elapsedMs / 1000), 3, '7 落盘 elapsed≈3s');
  eq(s.durationMs, 1500000, '7 落盘 duration 25min');
  eq(c.$('#btnFlowToggle').textContent, '继续', '7 暂停后按钮 继续');
  c.$('#btnFlowReset').click();
  ok(!!c.$('#modalRoot [data-act="cancel"]'), '7 暂停重置需确认');
  c.$('#modalRoot [data-act="cancel"]').click();
  eq(c.$('#btnFlowToggle').textContent, '继续', '7 取消重置仍处于暂停');
  F.pages.focus._reset();
  const s2 = JSON.parse(c.window.localStorage.getItem('flowin.v2.focusSession'));
  eq(s2.elapsedMs, 0, '7 重置后落盘 elapsed=0');
  eq(c.$('#btnFlowToggle').textContent, '开始', '7 重置后按钮 开始');
  eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
}

console.log('会话恢复独立验证：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);