'use strict';
/* 随心流 Flowin v2 · 后勤第十一轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 覆盖：
 *  1 记录导入/坏顺序统一按 ts 倒序；未来记录不霸占“最近记录”，删除索引仍指向原记录
 *  2 秒表未来 startedAt 夹取继续走、Infinity 坏存档不污染、超长跨度夹到上限
 *  3 心流 Infinity/未来 savedAt 不误判完成；旧 savedAt 完成记录落回真实日期；非计时模式夹上限
 *  4 闹钟响铃/等待队列持久化：刷新后恢复浮层与排队，同分钟不重复入队，停止/过期/坏存档正确清理
 *  5 环境音拖音量只调增益不重建噪声源（不打断正在播的雨声/海浪）
 *  6 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/round11.test.js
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
function close(a, e, m) { ok(typeof a === 'number' && isFinite(a) && Math.abs(a - e) < 1e-6, m + ' => 期望约 ' + e + '，实际 ' + a); }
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

function FakeAudioContext() {
  const inst = {
    state: 'running', currentTime: 0, sampleRate: 8000, destination: {},
    gains: [], oscillators: [], sources: 0,
    createGain() {
      const g = { gain: { value: 0 }, connect() {}, disconnect() {} };
      inst.gains.push(g);
      return g;
    },
    createBufferSource() {
      inst.sources++;
      return { buffer: null, loop: false, connect() {}, disconnect() {}, start() {}, stop() {} };
    },
    createBiquadFilter() {
      return { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect() {}, disconnect() {} };
    },
    createOscillator() {
      const o = { type: 'sine', frequency: { value: 0 }, connect() {}, disconnect() {}, start() {}, stop() {} };
      inst.oscillators.push(o);
      return o;
    },
    createBuffer(ch, len) {
      const data = new Float32Array(len);
      return { getChannelData() { return data; } };
    },
    resume() {}
  };
  FakeAudioContext.last = inst;
  return inst;
}

async function run() {
  /* 1. 记录倒序 + 未来记录不进最近屏 + 删除索引准确 */
  {
    const pastOld = { ts: BASE - 3600000, mode: 0, minutes: 25, tag: '专注' };       // 09:00
    const pastNew = { ts: BASE - 1800000, mode: 0, minutes: 5, tag: '专注' };        // 09:30
    const yesterday = { ts: BASE - 26 * 3600000, mode: 1, minutes: 30, tag: '休息' };
    const future = { ts: BASE + 3600000, mode: 1, minutes: 60, tag: '休息' };
    const c = createApp((w) => put(w, 'records', [pastOld, yesterday, future, pastNew]));
    const F = c.F;
    eq(F.store.get('records').map((r) => r.ts), [future.ts, pastNew.ts, pastOld.ts, yesterday.ts], '1 记录加载后按 ts 倒序');
    c.nav('analytics'); await wait();
    eq(c.$$('#app .rec-row').length, 3, '1 最近记录只显示 3 条过去记录（未来记录被过滤）');
    eq(c.$('.rec-row .rec-when').textContent, '12-23 09:30', '1 最近记录第一条是最新的 09:30');
    ok(!c.$('#app .rec-list').textContent.includes('11:00'), '1 最近记录不出现未来时刻 11:00');
    const nums = c.$$('#app .stat-card .stat-num b').map((e) => e.textContent);
    eq(nums[0], '30', '1 今日心流只算过去记录 30 分钟');
    eq(nums[3], '3', '1 累计次数只算过去记录 3 次');
    ok(c.$('.insight-text').textContent.indexOf('累计完成 3 次心流，共 60 分钟') >= 0, '1 小结与过滤后的统计一致: ' + c.$('.insight-text').textContent);
    const del = c.$('.rec-del');
    eq(del.getAttribute('data-i'), '1', '1 删除按钮 data-i 保留原始下标（future 占 0，最新过去记录为 1）');
    del.click(); await wait();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '1 删除需确认');
    c.click('#modalRoot [data-act="ok"]'); await wait();
    eq(F.store.get('records').length, 3, '1 删除最新过去记录后剩 3 条（未来脏记录暂未混删）');
    eq(F.store.get('records').map((r) => r.ts), [future.ts, pastOld.ts, yesterday.ts], '1 删掉的是 data-i=1 对应的 09:30 记录');
    eq(c.$$('#app .rec-row').length, 2, '1 最近记录剩 2 条');
    eq(c.$('.rec-row .rec-when').textContent, '12-23 09:00', '1 删除后最近记录第一条回到 09:00');
    eq(c.$$('#app .stat-card .stat-num b').map((e) => e.textContent)[0], '25', '1 删除后今日 25 分钟');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 秒表：未来 startedAt 夹取继续走；Infinity 坏存档不污染；超长跨度夹上限 */
  {
    const c = createApp((w) => put(w, 'swSession', { running: true, startedAt: BASE + 60000, elapsedMs: 5000, lapStart: 0, laps: [], savedAt: BASE - 1000 }));
    const F = c.F, sw = F.pages.stopwatch._state;
    ok(sw.running === true, '2 未来 startedAt 仍保持运行态');
    eq(sw.startedAt, BASE, '2 未来 startedAt 夹到当前时刻');
    eq(F.pages.stopwatch._elapsed(BASE), 5000, '2 恢复时刻 elapsed 保留 5000');
    c.advance(1000);
    eq(F.pages.stopwatch._elapsed(BASE + 1000), 6000, '2 恢复后时钟继续走 elapsed=6000');
    eq(c.pageErrors.length, 0, '2a 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const raw = '{"running":true,"startedAt":' + (BASE - 1000) + ',"elapsedMs":1e309,"lapStart":1e309,"laps":[{"lapMs":1e309,"totalMs":1e309},{"lapMs":1000,"totalMs":1000}],"savedAt":' + BASE + '}';
    const c = createApp((w) => w.localStorage.setItem('flowin.v2.swSession', raw));
    const F = c.F, sw = F.pages.stopwatch._state;
    ok(sw.running === true && Number.isFinite(sw.elapsedMs), '2 Infinity elapsed 被收敛为有限数');
    eq(sw.elapsedMs, 0, '2 Infinity elapsed 归零');
    eq(sw.laps.length, 1, '2 Infinity 计次被丢弃，正常计次保留');
    eq(F.pages.stopwatch._elapsed(BASE), 1000, '2 elapsed 从 startedAt 正常累计 1000');
    eq(c.pageErrors.length, 0, '2b 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp((w) => put(w, 'swSession', { running: true, startedAt: 1, elapsedMs: 5000, lapStart: 0, laps: [], savedAt: BASE }));
    const F = c.F;
    eq(F.pages.stopwatch._elapsed(BASE), 999 * 3600 * 1000, '2 超长跨度夹到 999 小时上限');
    eq(c.pageErrors.length, 0, '2c 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 心流恢复：Infinity/未来 savedAt 不误完成；旧 savedAt 完成落真实日期；非计时夹上限 */
  {
    const bad = '{"mode":0,"running":true,"elapsedMs":1e309,"durationMs":600000,"rhythmIndex":0,"moodIndex":4,"tag":"专注","savedAt":' + (BASE + 999999999) + '}';
    const c = createApp((w) => w.localStorage.setItem('flowin.v2.focusSession', bad));
    const F = c.F, rt = F.pages.focus._rt;
    eq(rt.elapsedMs, 0, '3 Infinity elapsed 归零');
    eq(rt.remainMs, 600000, '3 未来 savedAt 不产生虚假离开时长，剩余 600000');
    ok(rt.running === true, '3 会话仍保持运行');
    eq(F.store.get('records').length, 0, '3 不写入完成记录');
    eq(c.pageErrors.length, 0, '3a 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp((w) => put(w, 'focusSession', {
      mode: 0, running: true, elapsedMs: 590000, durationMs: 600000,
      rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 3600000
    }));
    const F = c.F, rt = F.pages.focus._rt;
    eq(rt.elapsedMs, 600000, '3 离开期间到点：elapsed=600000');
    ok(rt.running === false, '3 到点后结束运行');
    const recs = F.store.get('records');
    eq(recs.length, 1, '3 补记 1 条完成记录');
    eq(recs[0].ts, BASE - 3600000 + 10000, '3 完成记录时间=存盘时刻+剩余 10 秒（非未来）');
    ok(recs[0].ts <= BASE, '3 完成记录不落在未来');
    eq(c.pageErrors.length, 0, '3b 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    ok(!createApp().F.timed(3), '3 mode=3 属于非计时模式');
    const c = createApp((w) => put(w, 'focusSession', {
      mode: 3, running: true, elapsedMs: 0, durationMs: 600000,
      rhythmIndex: 0, moodIndex: 4, tag: '放松', savedAt: BASE - 1e12
    }));
    const F = c.F, rt = F.pages.focus._rt;
    eq(rt.elapsedMs, 999 * 3600 * 1000, '3 非计时模式离开时长夹到 999 小时上限');
    ok(Number.isFinite(rt.elapsedMs), '3 非计时 elapsed 有限');
    eq(c.pageErrors.length, 0, '3c 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 闹钟响铃/等待队列持久化与恢复 */
  let savedRingRaw = '';
  {
    const c = createApp((w) => put(w, 'alarms', [alarm({ id: 1, label: '测试一' }), alarm({ id: 2, label: '测试二' })]));
    const F = c.F, T = F.pages.alarm._test;
    T.reset();
    T.checkAlarms(new Date(BASE));
    const ring = T.ringing();
    ok(ring && ring.alarm.id === 1, '4 同分钟两个闹钟：第一个进入响铃');
    eq(T.pending().map((p) => p.alarm.id), [2], '4 第二个进入等待队列');
    savedRingRaw = c.window.localStorage.getItem('flowin.v2.alarmRing');
    const snap = JSON.parse(savedRingRaw || 'null');
    ok(snap && snap.ringing && snap.ringing.alarmId === 1 && snap.pending.length === 1 && snap.pending[0].alarmId === 2, '4 alarmRing 快照写入响铃+队列');
    c.advance(31000);
    T.checkAlarms(new Date(BASE + 31000));
    const refreshed = JSON.parse(c.window.localStorage.getItem('flowin.v2.alarmRing') || 'null');
    ok(refreshed && refreshed.savedAt === BASE + 31000 && refreshed.ringing && refreshed.ringing.alarmId === 1, '4 响铃持续中每 30 秒刷新快照时间，避免长响被误判过期');
    eq(T.pending().length, 1, '4 心跳刷新不重复入队');
    eq(c.pageErrors.length, 0, '4a 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp((w) => {
      put(w, 'alarms', [alarm({ id: 1, label: '测试一' }), alarm({ id: 2, label: '测试二' })]);
      w.localStorage.setItem('flowin.v2.alarmRing', savedRingRaw);
    });
    const F = c.F, T = F.pages.alarm._test;
    ok(T.ringing() && T.ringing().alarm.id === 1 && T.ringing().left === 3, '4 刷新后恢复响铃浮层与剩余次数');
    eq(T.pending().map((p) => p.alarm.id), [2], '4 刷新后恢复等待队列');
    ok(c.$('#alarmRingOverlay') !== null && c.$('#ringStop') !== null, '4 刷新后响铃浮层 DOM 立即出现');
    ok(c.$('.ring-label').textContent.indexOf('测试一') >= 0, '4 浮层显示恢复的闹钟名');
    T.checkAlarms(new Date(BASE));
    eq(T.pending().length, 1, '4 恢复后同分钟再次 checkAlarms 不重复入队');
    c.click('#ringStop');
    ok(T.ringing() && T.ringing().alarm.id === 2, '4 停止第一个后自动开始排队的第二个');
    eq(T.pending().length, 0, '4 队列清空');
    const snap2 = JSON.parse(c.window.localStorage.getItem('flowin.v2.alarmRing') || 'null');
    ok(snap2 && snap2.ringing && snap2.ringing.alarmId === 2 && snap2.pending.length === 0, '4 推进后快照更新为第二个响铃');
    c.click('#ringStop');
    ok(T.ringing() === null, '4 停止第二个后无响铃');
    eq(c.window.localStorage.getItem('flowin.v2.alarmRing'), null, '4 全部停止后 alarmRing 快照被移除');
    eq(c.pageErrors.length, 0, '4b 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 仅剩 pending（原响铃闹钟被删/停用）：刷新后自动拉起排队中的闹钟，并夹取 left、去重
    const snap = { ringing: null, pending: [{ alarmId: 2, left: 99 }, { alarmId: 2, left: 1 }, { alarmId: 999, left: 1 }], savedAt: BASE - 5000 };
    const c = createApp((w) => {
      put(w, 'alarms', [alarm({ id: 2, label: '排队', snoozeTimes: 3 })]);
      put(w, 'alarmRing', snap);
    });
    const F = c.F, T = F.pages.alarm._test;
    ok(T.ringing() && T.ringing().alarm.id === 2, '4 pending-only 刷新后自动拉起响铃');
    eq(T.ringing().left, 3, '4 恢复 left 夹到 snoozeTimes 上限');
    eq(T.pending().length, 0, '4 重复/未知闹钟被去重清理');
    T.checkAlarms(new Date(BASE));
    eq(T.pending().length, 0, '4 拉起后同分钟不重复排队');
    c.click('#ringStop');
    eq(c.window.localStorage.getItem('flowin.v2.alarmRing'), null, '4 pending-only 停止后清理快照');
    eq(c.pageErrors.length, 0, '4c 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 隔夜过期快照不得复活昨天响铃
    const stale = { ringing: { alarmId: 1, left: 3 }, pending: [], savedAt: BASE - 11 * 60 * 1000 };
    const c = createApp((w) => {
      put(w, 'alarms', [alarm({ id: 1 })]);
      put(w, 'alarmRing', stale);
    });
    const F = c.F, T = F.pages.alarm._test;
    ok(T.ringing() === null, '4 超过 10 分钟的旧响铃快照不恢复');
    eq(c.window.localStorage.getItem('flowin.v2.alarmRing'), null, '4 过期快照被移除');
    eq(F.store.get('alarms')[0].enabled, true, '4 过期恢复不影响闹钟启用态');
    eq(c.pageErrors.length, 0, '4d 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    // 未来 savedAt / 已停用闹钟：不得恢复
    const futureSnap = { ringing: { alarmId: 1, left: 3 }, pending: [], savedAt: BASE + 3600000 };
    const c = createApp((w) => {
      put(w, 'alarms', [alarm({ id: 1 })]);
      put(w, 'alarmRing', futureSnap);
    });
    ok(c.F.pages.alarm._test.ringing() === null, '4 未来 savedAt 快照不恢复');
    eq(c.window.localStorage.getItem('flowin.v2.alarmRing'), null, '4 未来 savedAt 快照被移除');
    eq(c.pageErrors.length, 0, '4e 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp((w) => {
      put(w, 'alarms', [alarm({ id: 1, enabled: false })]);
      put(w, 'alarmRing', { ringing: { alarmId: 1, left: 3 }, pending: [], savedAt: BASE });
    });
    ok(c.F.pages.alarm._test.ringing() === null, '4 已停用闹钟的响铃快照不恢复');
    eq(c.window.localStorage.getItem('flowin.v2.alarmRing'), null, '4 已停用闹钟快照被移除');
    eq(c.pageErrors.length, 0, '4f 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 环境音音量平滑：不重建噪声源 */
  {
    const c = createApp((w) => { w.AudioContext = FakeAudioContext; w.webkitAudioContext = FakeAudioContext; });
    const F = c.F;
    ok(F.audio.supported === true, '5 Fake AudioContext 已生效');
    F.audio.setAmbient('rain', 0.5);
    const ac = FakeAudioContext.last;
    eq(ac.sources, 1, '5 开启雨声创建 1 个噪声源');
    ok(F.audio.isPlaying() === true, '5 雨声播放中');
    close(ac.gains[1].gain.value, 0.5 * 0.55, '5 初始雨声增益 0.275');
    F.audio.setAmbient('rain', 0.2);
    eq(ac.sources, 1, '5 同种环境音改音量不重建噪声源');
    close(ac.gains[1].gain.value, 0.2 * 0.55, '5 雨声增益更新为 0.11');
    F.audio.setVolume(0.8);
    eq(ac.sources, 1, '5 setVolume 不重建噪声源');
    close(ac.gains[1].gain.value, 0.8 * 0.55, '5 setVolume 更新雨声增益 0.44');
    F.audio.setAmbient('waves', 0.8);
    eq(ac.sources, 2, '5 切换海浪创建新噪声源');
    const waveGain = ac.gains[2], lfoGain = ac.gains[3];
    close(waveGain.gain.value, 0.8 * 0.55, '5 海浪初始增益 0.44');
    close(lfoGain.gain.value, 0.8 * 0.28, '5 海浪 LFO 初始增益 0.224');
    F.audio.setAmbient('waves', 0.4);
    eq(ac.sources, 2, '5 海浪改音量不重建噪声源');
    close(waveGain.gain.value, 0.4 * 0.55, '5 海浪增益更新 0.22');
    close(lfoGain.gain.value, 0.4 * 0.28, '5 海浪 LFO 更新 0.112');
    F.audio.setAmbient('none', 0.4);
    ok(F.audio.isPlaying() === false && F.audio.currentAmbient() === 'none', '5 关闭环境音');
    eq(ac.sources, 2, '5 关闭不额外创建噪声源');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 + 城市行溢出样式守卫 */
  {
    const css = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    ok(/\.city-row-name\s*\{[^}]*text-overflow:\s*ellipsis/.test(css), '6 城市行名称省略号防溢出样式存在');
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '6 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.4') < 0, '6 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '6 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '6 offline-manifest 资源数量 >= 40');
  }

  console.log('\n后勤第十一轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });
