'use strict';
/* 随心流 Flowin v2 · 后勤第十五轮·云主机复查（网页端 v2.6.9.14.9.1.1.1.2，基线 v2.6.9.14.9.1.1.1.2，round15_logistics）
 * 覆盖（先复现「修复前必败」，再修）：
 *  1 设置页改「默认专注/休息/睡眠时长」后切回心流页：当前模式空闲时立即按新默认显示时长（守住 011-K syncIdleDefaults 语义）
 *  2 设置页改「默认呼吸节奏」后切回心流页：深呼吸/放松空闲时立即套用新节奏
 *  3 边界：暂停中/运行中不被默认值覆盖；完成后改默认保持完成态展示，但再点「开始」按当前默认时长起跑（本轮新增）；启动恢复的完成态不被冲掉
 *  4 环境音音量滑到 0% 不再被 syncPanels 弹回 50%；旁显示百分比读数
 *  5 未来脏记录（含「今天稍晚」）全口径不进 streak / last7Days / heatmap / 首页头部次数与连续天数
 *  6 今日目标达成显示「已达成」徽标，进度条封顶 100%
 *  7 任意分片变更只落盘该分片（flushOne），不再每次 saveNow 全量写 7 个分片
 *  8 世界时钟 has-main 类随主城切换；CSS 地基断言（宽屏闹钟/世界时钟仪表盘、心流侧栏网格、死规则清理、--topbar-h 同步）
 *  9 版本 2.6.9.14.9.1.1.1.2 与资源清单 / README 一致
 * 运行：NODE_PATH=/usr/lib/node_modules node tests/round15_logistics.test.js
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
  ctx.click = (sel) => { const el = ctx.$(sel); if (!el) throw new Error('missing ' + sel); el.click(); };
  ctx.setVal = (el, val, ev) => { el.value = val; el.dispatchEvent(new window.Event(ev || 'input', { bubbles: true })); };
  ctx.choose = (el, val) => { el.value = val; el.dispatchEvent(new window.Event('change', { bubbles: true })); };
  return ctx;
}
function put(w, key, val) { w.localStorage.setItem('flowin.v2.' + key, typeof val === 'string' ? val : JSON.stringify(val)); }

async function run() {
  /* 1. 设置页改默认专注/休息/睡眠时长 → 切回心流页立即生效 */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    eq(rt.durationMs, 25 * 60000, '1 初始专注 25 分钟');
    eq(c.$('#flowTime').textContent, '25:00', '1 初始显示 25:00');
    c.nav('settings');
    for (let i = 0; i < 5; i++) c.click('[data-step="focusMin"] button[data-delta="1"]');
    eq(F.store.get('settings').focusMin, 30, '1 设置页把默认专注调到 30');
    c.nav('focus');
    eq(rt.durationMs, 30 * 60000, '1 回心流页 durationMs 立即=30 分钟（修复前仍是 25）');
    eq(c.$('#durVal').textContent, '30 分钟', '1 时长读数 30 分钟');
    eq(c.$('#flowTime').textContent, '30:00', '1 大数字 30:00');
    eq(rt.elapsedMs, 0, '1 elapsed 0');
    eq(rt.breathText, '准备', '1 呼吸文案 准备');
    // 休息模式
    c.click('#focusModes [data-mode="2"]');
    eq(rt.durationMs, 5 * 60000, '1 休息模式默认 5 分钟');
    c.nav('settings');
    c.click('[data-step="restMin"] button[data-delta="1"]');
    eq(F.store.get('settings').restMin, 6, '1 restMin=6');
    c.nav('focus');
    eq(rt.mode, 2, '1 回到心流仍是休息模式');
    eq(rt.durationMs, 6 * 60000, '1 休息时长立即=6 分钟');
    eq(c.$('#flowTime').textContent, '06:00', '1 休息显示 06:00');
    // 睡眠模式
    c.click('#focusModes [data-mode="4"]');
    eq(rt.durationMs, 30 * 60000, '1 睡眠默认 30 分钟');
    c.nav('settings');
    c.click('[data-step="sleepMin"] button[data-delta="1"]');
    c.nav('focus');
    eq(rt.durationMs, 31 * 60000, '1 睡眠时长立即=31 分钟');
    eq(c.$('#flowTime').textContent, '31:00', '1 睡眠显示 31:00');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 设置页改默认呼吸节奏 → 切回心流页深呼吸/放松立即套用新节奏 */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    c.click('#focusModes [data-mode="1"]'); // 深呼吸
    eq(rt.rhythmIndex, 0, '2 初始节奏 0（4-4-6 平衡）');
    ok(c.$('#rhythmInfo').textContent.indexOf('4-4-6 平衡') >= 0, '2 初始节奏文案 4-4-6 平衡');
    c.nav('settings');
    c.choose(c.$('[data-select="rhythm"]'), '2');
    eq(F.store.get('settings').rhythm, 2, '2 设置页默认节奏=2（5-5-5 平息）');
    c.nav('focus');
    eq(rt.mode, 1, '2 回到心流仍是深呼吸');
    eq(rt.rhythmIndex, 2, '2 rhythmIndex 立即=2（修复前仍是 0）');
    ok(c.$('#rhythmInfo').textContent.indexOf('5-5-5 平息') >= 0, '2 节奏文案变为 5-5-5 平息');
    ok(c.$('#rhythmSeg [data-rhythm="2"]').classList.contains('active'), '2 chip 2 高亮');
    ok(!c.$('#rhythmSeg [data-rhythm="0"]').classList.contains('active'), '2 chip 0 不再高亮');
    eq(rt.elapsedMs, 0, '2 elapsed 0');
    eq(rt.breathText, '准备', '2 状态 准备');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 边界：暂停中不被覆盖；完成后页内改默认重置为新默认；启动恢复的完成态不被冲掉 */
  {
    const c = createApp();
    const F = c.F, P = F.pages.focus, rt = P._rt;
    c.nav('focus');
    P._start();
    P._tick(BASE);
    c.advance(60000);
    P._tick(BASE + 60000);
    P._pause();
    eq(Math.round(rt.elapsedMs), 60000, '3 暂停时已走 60s');
    c.nav('settings');
    for (let i = 0; i < 5; i++) c.click('[data-step="focusMin"] button[data-delta="1"]');
    c.nav('focus');
    eq(rt.durationMs, 25 * 60000, '3 暂停中改默认：durationMs 仍 25 分钟');
    eq(Math.round(rt.elapsedMs), 60000, '3 暂停中改默认：elapsed 仍 60s');
    eq(rt.remainMs, 24 * 60000, '3 暂停中改默认：remain 仍 24 分钟');
    eq(c.$('#btnFlowToggle').textContent, '继续', '3 按钮仍是继续');
    // 继续 → 跑完 → 完成
    P._start();
    P._tick(BASE + 70000);
    c.advance(24 * 60000);
    P._tick(BASE + 70000 + 24 * 60000);
    eq(rt.running, false, '3 到点停止');
    eq(rt.breathText, '完 成', '3 显示完成');
    // 页内（已挂载）把默认改成 35 → 完成态展示保持「完 成」（与 011-K round13 语义一致），
    // 但点「开始」重新来一轮时按当前默认 35 分钟起跑（旧实现沿用上一轮旧 durationMs=25）
    eq(F.store.get('settings').focusMin, 30, '3 暂停时调过的默认专注仍是 30');
    for (let i = 0; i < 5; i++) F.store.update('settings', (s) => Object.assign({}, s, { focusMin: s.focusMin + 1 }));
    eq(F.store.get('settings').focusMin, 35, '3 完成后改默认：settings.focusMin=35');
    eq(rt.breathText, '完 成', '3 完成后改默认：完成态展示保持不变');
    eq(rt.remainMs, 0, '3 完成后改默认：remain 仍 0');
    eq(rt.durationMs, 25 * 60000, '3 完成后改默认：未重新开始时 durationMs 仍为上一轮 25 分钟');
    P._start();
    eq(rt.running, true, '3 完成后再次开始：running=true');
    eq(rt.durationMs, 35 * 60000, '3 完成后再次开始：按当前默认 35 分钟起跑（修复前仍是 25）');
    eq(rt.remainMs, 35 * 60000, '3 完成后再次开始：remain=35 分钟');
    eq(rt.elapsedMs, 0, '3 完成后再次开始：elapsed 归零');
    eq(rt.breathText, '准备', '3 完成后再次开始：状态 准备');
    eq(c.$('#flowTime').textContent, '35:00', '3 显示 35:00');
    P._pause();
    eq(rt.running, false, '3 再次开始后暂停 running=false');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 启动恢复「离开期间已到点」的旧会话（duration 10 分钟 ≠ 当前默认 25）→ 保留完成态，不被默认值冲掉
    const savedAt = BASE - 700000;
    const c = createApp((w) => put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 120000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '工作', savedAt }));
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    eq(rt.remainMs, 0, '3b 恢复完成态 remain=0');
    eq(rt.breathText, '完 成', '3b 恢复完成态保持完成');
    eq((F.store.get('records') || []).length, 1, '3b 补记 1 条');
    // 恢复出的旧会话 (10 分钟) 与当前默认 25 分钟不一致：完成展示保留 10 分钟旧态，但点开始按当前默认 25 分钟起跑
    F.pages.focus._start();
    eq(rt.durationMs, 25 * 60000, '3b 恢复的完成态再开始：按当前默认 25 分钟起跑（不再沿用旧 10 分钟）');
    eq(rt.remainMs, 25 * 60000, '3b restarted remain=25 分钟');
    eq(c.$('#flowTime').textContent, '25:00', '3b 显示 25:00');
    eq(c.pageErrors.length, 0, '3b 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 环境音音量 0% 不被弹回 50%，并显示百分比 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('focus');
    eq(c.$('#ambVolVal').textContent, '50%', '4 初始音量读数 50%');
    c.setVal(c.$('#ambVol'), '0', 'input');
    eq(F.store.get('settings').soundVolume, 0, '4 settings.soundVolume=0');
    eq(c.$('#ambVol').value, '0', '4 滑杆停在 0（修复前被弹回 50）');
    eq(c.$('#ambVolVal').textContent, '0%', '4 读数 0%');
    c.setVal(c.$('#ambVol'), '35', 'input');
    eq(F.store.get('settings').soundVolume, 0.35, '4 settings.soundVolume=0.35');
    eq(c.$('#ambVol').value, '35', '4 滑杆 35');
    eq(c.$('#ambVolVal').textContent, '35%', '4 读数 35%');
    // 切走再回来：仍显示 35%
    c.nav('settings'); c.nav('focus');
    eq(c.$('#ambVol').value, '35', '4 切页回来滑杆仍 35');
    eq(c.$('#ambVolVal').textContent, '35%', '4 切页回来读数仍 35%');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 未来脏记录（今天稍晚 / 明天 / 后天）全口径不进统计与首页头部 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('focus');
    const recs = [
      { ts: BASE + 2 * 3600000, mode: 0, minutes: 30, tag: '专注' }, // 今天 12:00（未来）
      { ts: BASE - DAY, mode: 0, minutes: 20, tag: '专注' },          // 昨天
      { ts: BASE + 2 * DAY, mode: 0, minutes: 45, tag: '专注' }       // 后天
    ];
    eq(F.stats.scoped(recs, BASE).length, 1, '5 scoped 只留 1 条合法记录（其余入口同一口径）');
    F.store.set('records', recs);
    eq(F.stats.todayMinutes(F.store.get('records'), BASE), 0, '5 todayMinutes=0（今天稍晚不算今天）');
    const st = F.stats.streak(F.store.get('records'), BASE);
    eq(st.current, 1, '5 streak.current=1（只连到昨天）');
    eq(st.todayDone, false, '5 todayDone=false（修复前被今天稍晚记录点亮）');
    eq(st.longest, 1, '5 longest=1（修复前=2）');
    eq(F.stats.last7Days(F.store.get('records'), BASE).slice(-1)[0].minutes, 0, '5 last7Days 今天 0 分钟');
    const hm = F.stats.heatmap(F.store.get('records'), BASE, 12);
    const past = hm.days.filter((d) => !d.future);
    eq(past[past.length - 1].minutes, 0, '5 heatmap 今天格 0 分钟');
    const sum = F.stats.summary(F.store.get('records'), BASE);
    eq(sum.count, 1, '5 summary.count=1');
    eq(sum.totalMinutes, 20, '5 summary.totalMinutes=20');
    eq(c.$('#fTodayMin').textContent, '0', '5 首页今日 0');
    eq(c.$('#fStreak').textContent, '连续 1 天', '5 首页连续 1 天');
    eq(c.$('#fOpenAnalytics').textContent, '已完成 1 次心流 ›', '5 首页已完成 1 次（不算未来 2 条）');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 今日目标达成徽标 + 进度条封顶 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('focus');
    F.store.update('settings', (s) => Object.assign({}, s, { dailyGoal: 30 }));
    F.store.set('records', [{ ts: BASE - 1000, mode: 0, minutes: 20, tag: '专注' }]);
    ok(c.$('#fGoalDone').classList.contains('hidden'), '6 20/30 未达成：徽标隐藏');
    eq(c.$('#fGoalBar').style.width, '67%', '6 进度 67%');
    F.store.set('records', [{ ts: BASE - 1000, mode: 0, minutes: 30, tag: '专注' }]);
    ok(!c.$('#fGoalDone').classList.contains('hidden'), '6 30/30 已达成：徽标显示');
    eq(c.$('#fGoalDone').textContent, '已达成', '6 徽标文案 已达成');
    eq(c.$('#fGoalBar').style.width, '100%', '6 进度封顶 100%');
    F.store.set('records', [{ ts: BASE - 1000, mode: 0, minutes: 90, tag: '专注' }]);
    eq(c.$('#fGoalBar').style.width, '100%', '6 超额 90/30 仍 100%');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 任意分片变更只落盘该分片（不再全量写 7 个分片） */
  {
    const c = createApp();
    const F = c.F;
    const calls = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { calls.push(name); return orig.call(F.storage, name, v); };
    F.store.update('settings', (s) => Object.assign({}, s, { showSecond: false }));
    eq(calls, ['settings'], '7 settings 变更只写 settings 分片');
    calls.length = 0;
    F.store.update('records', (list) => list);
    eq(calls, ['records'], '7 records 变更只写 records 分片');
    calls.length = 0;
    F.store.set('cities', F.store.get('cities'));
    eq(calls, ['cities'], '7 cities 变更只写 cities 分片');
    F.storage.set = orig;
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 8. 世界时钟 has-main 类随主城切换 + CSS 地基静态断言 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('clock/world');
    const host = c.$('#clockHost');
    ok(host.classList.contains('world-pane'), '8 世界页容器带 world-pane');
    ok(host.classList.contains('has-main'), '8 默认有主城：容器带 has-main');
    F.store.set('cities', []);
    ok(!host.classList.contains('has-main'), '8 删空城市后 has-main 移除');
    F.store.set('cities', [{ id: 1, name: '北京', region: '中国', offset: 8, tzName: '', pinyin: 'beijing' }]);
    ok(host.classList.contains('has-main'), '8 重新添加城市后 has-main 回来');
    c.nav('focus');
    eq(c.pageErrors.length, 0, '8 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const pages = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    const comp = fs.readFileSync(path.join(ROOT, 'css/components.css'), 'utf8');
    const base = fs.readFileSync(path.join(ROOT, 'css/base.css'), 'utf8');
    const layout = fs.readFileSync(path.join(ROOT, 'css/layout.css'), 'utf8');
    ok(pages.indexOf('.world-pane.has-main {') >= 0 && pages.indexOf('grid-template-columns: 380px minmax(0, 1fr);') >= 0, '8 CSS 世界时钟宽屏仪表盘网格');
    ok(pages.indexOf('.alarm-pane {') >= 0 && pages.indexOf('grid-template-areas: "hero bar" "hero list";') >= 0, '8 CSS 闹钟宽屏双栏');
    ok(pages.indexOf('#durPresets { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }') >= 0, '8 CSS 时长预设 4×2 网格');
    ok(pages.indexOf('#tagSeg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }') >= 0, '8 CSS 标签 3×2 网格');
    ok(pages.indexOf('.focus-head .goal-bar { max-width: 340px; }') >= 0, '8 CSS 心流头部进度条限宽');
    ok(pages.indexOf('.goal-done {') >= 0, '8 CSS goal-done 徽标');
    ok(comp.indexOf('.chip:disabled { opacity: 0.45;') >= 0, '8 CSS chip:disabled 视觉可辨');
    ok(comp.indexOf('max-width: 860px') < 0, '8 CSS 移除 860px 错位 toast 规则');
    ok(base.indexOf('.world-main-time') < 0 && base.indexOf('.sw-time') < 0, '8 CSS 清理死选择器 world-main-time/sw-time');
    ok(base.indexOf('.center {') < 0 && base.indexOf('.inline {') < 0, '8 CSS 清理未用工具类 center/inline');
    ok(pages.indexOf('.world-name { font-size: 1.25rem; font-weight: 700; }') < 0, '8 CSS 删除重复的 .world-name 旧定义');
    ok(layout.indexOf('--topbar-h: 62px') >= 0, '8 CSS ≥900 顶栏高度变量同步 62px');
  }

  /* 9. 版本 2.6.5 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '9 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.8') < 0, '9 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '9 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '9 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(manifest.assets.length, 40, '9 offline-manifest 40 资源');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(readme.indexOf('版本 2.6.9.14.9.1.1.1.2') >= 0 && readme.indexOf('round15_logistics.test.js') >= 0, '9 README 版本与测试清单已更新');
  }
}

run().then(() => {
  console.log('后勤第十五轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail > 0) process.exitCode = 1;
}).catch((e) => { console.error(e); process.exitCode = 1; });