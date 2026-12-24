'use strict';
/* 随心流 Flowin v2 · 后勤本地第十五轮（合流云主机 v2.6.8 后增量 v2.6.9.14.9.1.1.1.2）
 * 说明：本套与云主机 round12_logistics / round14 并存；云主机代码与测试在合并前存在「分析页跨日检查 15s vs 30s」冲突，
 *      合并时统一为 15s，并修正 round14 的 30000ms 断言；本套另加 stats 归一 / setMode 拦截 / 6 小时边界心跳 / 5 条排队上限。
 * 本轮只修功能地基与电脑 / 平板适配，不改颜色 / 模板：
 *  1 心流环境音音量 = 0 不再被 || 吞成 50，滑杆可真正拖到 0 并即时生效（回归锁定，云主机第十四轮已修）
 *  2 stats 公开函数省略 / 坏 now 统一走当前时刻；字符串 minutes 不再把统计拼成字符串
 *  3 心流 setMode 拒绝小数 / 非法 mode（不会写出 1.5 这种导致页面空索引的脏 mode）
 *  4 心流页 / 分析页挂夜跨 0 点自动刷新（今日心流、目标条、四卡与图表不再停在昨天）
 *  5 timerRing 6 小时 TTL + 30 秒心跳续期 + id 正整数 / totalSec 夹 1..86400 / pending 去重上限 5 / pending-only 提升队首
 *  6 清空 / 导入数据时 resetRuntime 兜底 releaseAll 常亮锁
 *  7 平板心流侧栏最后一张环境音卡整行全宽（消灭孤卡空洞、滑杆更好拖）
 *  8 版本 2.6.9.14.9.1.1.1.2 与资源清单 / 断点口径一致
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

function createApp(preload, hash, startNow) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || ''), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0, rafs: new Map(), rafSeq: 0 };
  let fakeNow = startNow || BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafs.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.setNow = (ts) => { fakeNow = ts; };
  ctx.flushFrame = () => {
    const cbs = Array.from(ctx.rafs.values());
    ctx.rafs.clear();
    for (const cb of cbs) { try { cb(fakeNow); } catch (e) { pageErrors.push('raf: ' + e.message); } }
  };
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
  return ctx;
}
const put = (w, k, v) => w.localStorage.setItem('flowin.v2.' + k, JSON.stringify(v));
const fireInput = (c, el, value) => {
  el.value = String(value);
  el.dispatchEvent(new c.window.Event('input', { bubbles: true }));
};

async function run() {
  /* 1. 心流环境音音量 = 0：滑杆不弹回 50，0 立即落盘 */
  {
    const c = createApp(null, '#/focus');
    const F = c.F;
    F.store.update('settings', (s) => Object.assign({}, s, { soundscape: 'rain', soundVolume: 0 }));
    eq(F.store.get('settings').soundVolume, 0, '1 设置 soundVolume=0 保留 0');
    eq(c.$('#ambVol').value, '0', '1 soundVolume=0 时滑杆显示 0（不再被 || 吞成 50）');
    fireInput(c, c.$('#ambVol'), 0);
    eq(c.$('#ambVol').value, '0', '1 拖到 0 后设置订阅同步不把滑杆弹回 50');
    eq(F.store.get('settings').soundVolume, 0, '1 拖到 0 后 store 仍为 0');
    fireInput(c, c.$('#ambVol'), 35);
    eq(c.$('#ambVol').value, '35', '1 拖到 35 即时显示 35');
    eq(F.store.get('settings').soundVolume, 0.35, '1 拖到 35 写入 0.35');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. stats 纯函数：now 缺省 / 坏值不再 Invalid Date，字符串 minutes 不拼接 */
  {
    const c = createApp();
    const st = c.F.stats;
    const recs = [
      { ts: BASE - 3600000, mode: 0, minutes: 25, tag: '专注' },  // 今天 09:00
      { ts: BASE - DAY, mode: 0, minutes: 30, tag: '专注' }       // 昨天 10:00
    ];
    eq(st.todayMinutes(recs), 25, '2 todayMinutes 省略 now 仍统计今天');
    eq(st.weekMinutes(recs), 55, '2 weekMinutes 省略 now 仍统计本周');
    eq(st.streak(recs).current, 2, '2 streak 省略 now 连续 2 天');
    eq(st.last7Days(recs)[6].minutes, 25, '2 last7Days 省略 now 最后一天=今天 25');
    eq(st.last7Days(recs)[6].isToday, true, '2 last7Days 最后一天 isToday');
    eq(st.last7Days(recs)[5].minutes, 30, '2 last7Days 昨天 30');
    eq(st.heatmap(recs).days.filter((d) => !d.future && d.minutes > 0).length, 2, '2 heatmap 省略 now 今天/昨天有数据');
    eq(st.dayMap(recs)[st.ymd(BASE)].minutes, 25, '2 dayMap 省略 now 今天 25');
    const sum = st.summary(recs);
    eq(sum.todayMinutes, 25, '2 summary 省略 now 今日 25');
    eq(sum.weekMinutes, 55, '2 summary 省略 now 本周 55');
    eq(sum.count, 2, '2 summary 省略 now 共 2 条');
    eq(st.todayMinutes(recs, 'bad'), 25, '2 坏 now 字符串回退当前时刻');
    eq(st.weekMinutes(recs, NaN), 55, '2 坏 now=NaN 回退当前时刻');
    eq(st.todayMinutes(recs, undefined), 25, '2 now=undefined 回退当前时刻');
    // 字符串 minutes：旧实现 0 + '25' => '025'，dayMap/modeMinutes/tagMinutes/hourBuckets/todayMinutes 全被污染
    const dirty = [{ ts: BASE - 1000, mode: '0', minutes: '25', tag: '专注' }];
    eq(st.todayMinutes(dirty), 25, '2 字符串 minutes todayMinutes=25');
    eq(typeof st.todayMinutes(dirty), 'number', '2 字符串 minutes todayMinutes 返回 number');
    eq(st.weekMinutes(dirty), 25, '2 字符串 minutes weekMinutes=25');
    eq(st.dayMap(dirty)[st.ymd(BASE)].minutes, 25, '2 字符串 minutes dayMap=25');
    eq(typeof st.dayMap(dirty)[st.ymd(BASE)].minutes, 'number', '2 字符串 minutes dayMap 为 number');
    eq(st.modeMinutes(dirty)[0], 25, '2 字符串 minutes/mode modeMinutes[0]=25');
    eq(typeof st.modeMinutes(dirty)[0], 'number', '2 字符串 minutes/mode modeMinutes 为 number');
    eq(st.tagMinutes(dirty)[0].minutes, 25, '2 字符串 minutes tagMinutes=25');
    eq(st.hourBuckets(dirty).reduce((a, b) => a + b.minutes, 0), 25, '2 字符串 minutes hourBuckets 合计 25');
    ok(st.hourBuckets(dirty).every((b) => typeof b.minutes === 'number'), '2 字符串 minutes hourBuckets 每桶为 number');
    const sm = st.summary(dirty);
    eq(sm.totalMinutes, 25, '2 字符串 minutes summary.totalMinutes=25');
    eq(sm.todayMinutes, 25, '2 字符串 minutes summary.todayMinutes=25');
    eq(sm.avgMinutes, 25, '2 字符串 minutes summary.avgMinutes=25');
    eq(sm.avgFocus, 25, '2 字符串 minutes summary.avgFocus=25');
    eq(sm.modeMinutes[0], 25, '2 字符串 minutes summary.modeMinutes[0]=25');
    eq(sm.days[6].minutes, 25, '2 字符串 minutes summary.days[6]=25');
    eq(sm.hours.reduce((a, b) => a + b.minutes, 0), 25, '2 字符串 minutes summary.hours 合计 25');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 心流 setMode：非法 / 小数 mode 不得写入 rt */
  {
    const c = createApp(null, '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    eq(rt.mode, 0, '3 初始 mode=0');
    const dur0 = rt.durationMs;
    F.pages.focus._setMode(1.5);
    eq(rt.mode, 0, '3 setMode(1.5) 被拒绝，mode 仍 0');
    F.pages.focus._setMode(NaN);
    eq(rt.mode, 0, '3 setMode(NaN) 被拒绝');
    F.pages.focus._setMode(Number('abc'));
    eq(rt.mode, 0, '3 setMode(非法字符串) 被拒绝');
    eq(rt.durationMs, dur0, '3 非法切模式不清空原时长');
    F.pages.focus._setMode(1);
    eq(rt.mode, 1, '3 setMode(1) 合法生效');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 跨午夜：心流页 / 分析页自动刷新到新一天 */
  {
    const rec = { ts: BASE, mode: 0, minutes: 25, tag: '专注' };
    const late = new Date(2026, 11, 23, 23, 59, 30).getTime();
    const c = createApp((w) => put(w, 'records', [rec]), '#/settings');
    c.setNow(late);
    c.nav('focus');
    eq(c.$('#fTodayMin').textContent, '25', '4 心流页挂载于 23:59:30：今日 25');
    eq(c.$('#fGoalBar').style.width, '42%', '4 心流目标条 42%');
    c.advance(61000); // 次日 00:00:31
    c.flushFrame();
    eq(c.$('#fTodayMin').textContent, '0', '4 心流页跨 0 点后今日心流自动归零');
    eq(c.$('#fGoalBar').style.width, '0%', '4 心流页跨 0 点后目标条自动归零');
    ok(c.$('#fOpenAnalytics').textContent.indexOf('1 次心流') >= 0, '4 累计已完成角标仍为 1 次');
    ok(c.pageErrors.length === 0, '4a 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const rec = { ts: BASE, mode: 0, minutes: 25, tag: '专注' };
    const c = createApp((w) => put(w, 'records', [rec]), '#/analytics');
    eq(c.$('.stat-card .stat-num b').textContent, '25', '4 分析页挂载时今日 25');
    c.advance(DAY); // 次日 10:00
    const dayInterval = Array.from(c.intervals.values()).find((v) => v.ms === 15000);
    ok(!!dayInterval, '4 分析页挂载后注册 15 秒跨日检查定时器');
    if (dayInterval) dayInterval.fn();
    eq(c.$('.stat-card .stat-num b').textContent, '0', '4 分析页跨午夜后今日心流四卡自动归零');
    c.nav('settings');
    ok(!Array.from(c.intervals.values()).some((v) => v.ms === 15000), '4 离开分析页后跨日定时器已清理');
    ok(c.pageErrors.length === 0, '4b 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. timerRing：6 小时 TTL + 心跳、字段规范化、pending 提升与去重上限 */
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 1, totalSec: 300 }, pending: [], savedAt: BASE - 6 * 3600000 }), '#/focus');
    ok(!!c.$('#timerRingOverlay'), '5 恰好 6 小时边界内仍恢复浮层');
    const c2 = createApp((w) => put(w, 'timerRing', { ringing: { id: 1, totalSec: 300 }, pending: [], savedAt: BASE - 6 * 3600000 - 1 }), '#/focus');
    eq(c2.$('#timerRingOverlay'), null, '5 超过 6 小时 1ms：判陈年不恢复');
    eq(c2.window.localStorage.getItem('flowin.v2.timerRing'), null, '5 陈年 key 已清理');
    const c3 = createApp((w) => put(w, 'timerRing', { ringing: { id: 1, totalSec: 300 }, pending: [], savedAt: BASE + 60000 }), '#/focus');
    ok(!!c3.$('#timerRingOverlay'), '5 未来 60 秒容差边界内仍恢复');
    const c4 = createApp((w) => put(w, 'timerRing', { ringing: { id: 1, totalSec: 300 }, pending: [], savedAt: BASE + 60001 }), '#/focus');
    eq(c4.$('#timerRingOverlay'), null, '5 未来超过 60 秒：不恢复且清理');
  }
  {
    const big = [];
    for (let i = 1; i <= 60; i++) big.push({ id: 10 + i, totalSec: i });
    const c = createApp((w) => put(w, 'timerRing', { ringing: { id: 'bad', totalSec: 300 }, pending: big, savedAt: BASE - 1000 }), '#/focus');
    const t = c.F.pages.timer._test;
    eq(t.ringing().id, 11, '5 ringing 坏 id 时提升队首 pending(id=11) 继续响');
    eq(t.ringing().totalSec, 1, '5 提升队首保留 totalSec=1');
    eq(t.pending().length, 4, '5 排队上限 5：提升一个后剩 4');
    const ids = [t.ringing().id].concat(t.pending().map((p) => p.id));
    eq(new Set(ids).size, 5, '5 恢复后的在响+排队 id 全部唯一且不超 5 条');
    const c2 = createApp((w) => put(w, 'timerRing', { ringing: { id: 5, totalSec: 120 }, pending: [{ id: 5, totalSec: 120 }, { id: 6, totalSec: 60 }, { id: 6, totalSec: 60 }], savedAt: BASE - 1000 }), '#/focus');
    eq(c2.F.pages.timer._test.pending().map((p) => p.id), [6], '5 pending 去重并剔除与 ringing 重复的 id');
    const c3 = createApp((w) => put(w, 'timerRing', { ringing: { id: 7, totalSec: 1e308 }, pending: [], savedAt: BASE - 1000 }), '#/focus');
    eq(JSON.parse(c3.window.localStorage.getItem('flowin.v2.timerRing')).ringing.totalSec, 86400, '5 totalSec 1e308 夹到 86400');
    const c4 = createApp((w) => put(w, 'timerRing', { ringing: { id: 1.5, totalSec: 60 }, pending: [{ id: 2, totalSec: 0.2 }, { id: 3, totalSec: 60 }], savedAt: BASE - 1000 }), '#/focus');
    eq(c4.F.pages.timer._test.ringing().id, 3, '5 小数 id / 小于 1 秒项被拒收，提升合法队首 id=3');
    eq(c4.F.pages.timer._test.pending().length, 0, '5 非法 pending 项清理后无残留');
  }
  {
    const c = createApp(null, '#/focus');
    const F = c.F;
    F.store.set('timers', [{ id: 1, totalSec: 1, remainMs: 1000, endAt: BASE + 1000, running: true }]);
    c.setNow(BASE + 1000);
    F.pages.timer.tick();
    ok(!!c.$('#timerRingOverlay'), '5 计时器到点出现响铃浮层');
    let snap = JSON.parse(c.window.localStorage.getItem('flowin.v2.timerRing'));
    eq(snap.savedAt, BASE + 1000, '5 到点初始 savedAt=到点时刻');
    c.advance(40000);
    F.pages.timer.tick();
    snap = JSON.parse(c.window.localStorage.getItem('flowin.v2.timerRing'));
    eq(snap.savedAt, BASE + 41000, '5 持续响铃 30 秒心跳续期 savedAt');
    for (let i = 0; i < 24; i++) { c.advance(30000); F.pages.timer.tick(); }
    const raw = c.window.localStorage.getItem('flowin.v2.timerRing');
    const savedAt = JSON.parse(raw).savedAt;
    eq(savedAt, BASE + 761000, '5 持续响铃 12 分 41 秒后心跳仍保持新鲜');
    const c2 = createApp((w) => w.localStorage.setItem('flowin.v2.timerRing', raw), '#/focus', savedAt);
    ok(!!c2.$('#timerRingOverlay'), '5 持续响铃 12 分 41 秒后刷新仍恢复浮层（心跳保持 savedAt 新鲜）');
    c.advance(7 * 3600000);
    F.pages.timer.tick();
    const refreshed = JSON.parse(c.window.localStorage.getItem('flowin.v2.timerRing'));
    eq(refreshed.savedAt, BASE + 761000 + 7 * 3600000, '5 运行超过 6 小时后心跳把 savedAt 续到当下');
    const c3 = createApp((w) => w.localStorage.setItem('flowin.v2.timerRing', JSON.stringify(refreshed)), '#/focus', refreshed.savedAt);
    ok(!!c3.$('#timerRingOverlay'), '5 超过 6 小时仍在响的计时器刷新后依旧恢复（心跳续期，不是陈旧快照）');
    ok(c.pageErrors.length === 0 && c2.pageErrors.length === 0 && c3.pageErrors.length === 0, '5 无页面错误 ' + (c.pageErrors.concat(c2.pageErrors, c3.pageErrors)).join('|'));
  }

  /* 6. resetRuntime 兜底释放全部常亮 owner */
  {
    const lock = { released: false, release() { this.released = true; }, addEventListener() {} };
    const c = createApp((w) => {
      Object.defineProperty(w.navigator, 'wakeLock', { configurable: true, value: { request: () => Promise.resolve(lock) } });
    }, '#/focus');
    const F = c.F;
    eq(F.wake.supported, true, '6 mock 环境 wakeLock 受支持');
    eq(await F.wake.request('focus'), true, '6 申请 focus 常亮成功');
    eq(await F.wake.request('manual'), true, '6 追加 manual owner 成功');
    eq(F.wake.owners().sort(), ['focus', 'manual'], '6 两个 owner 并存');
    F.app.resetRuntime();
    eq(F.wake.owners(), [], '6 resetRuntime 后全部 owner 清空');
    eq(F.wake.active(), false, '6 resetRuntime 后常亮锁已释放');
    eq(lock.released, true, '6 底层 sentinel.release 被调用');
    ok(c.pageErrors.length === 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 平板心流侧栏：环境音卡整行全宽（不改颜色模板） */
  {
    const pages = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    ok(/@media \(max-width: 819px\) \{[\s\S]*?\.focus-side\.side-ambient-wide > \.side-card:last-child \{ grid-column: 1 \/ -1; \}/.test(pages), '7 ≤819 心流侧栏环境音卡按可见卡片奇偶整行规则在位');
    const comp = fs.readFileSync(path.join(ROOT, 'css/components.css'), 'utf8');
    ok(comp.indexOf('max-width: 860px') < 0, '7 800–860 误抬 toast 的旧规则不存在');
  }

  /* 8. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '8 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.8') < 0, '8 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '8 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '8 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '8 offline-manifest 资源数量 >= 40');
    const scripts = (HTML.match(/<script\s+src=/g) || []).length;
    eq(scripts, 30, '8 index.html 外部脚本数量保持 30');
    ok(c.pageErrors.length === 0, '8 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n后勤本地第十五轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run().catch((e) => { console.error(e); process.exit(1); });