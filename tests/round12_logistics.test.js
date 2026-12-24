'use strict';
/* 随心流 Flowin v2 · 后勤第十二轮（网页端 v2.6.9.14.9.1.1.1.2，基于 v2.6.6 基线）
 * 覆盖：
 *  1 环境音调音量只平滑改增益、不重建噪声源（同 key 不重播）；换 key 才重建；音量 0 合法
 *  2 心流页环境音音量拖到 0 后 syncPanels 不再把滑块弹回 50%
 *  3 计时型心流完成后切模式不再弹「还有进度」确认；有进度时仍会确认
 *  4 恢复运行中的心流会话回到心流页会重新申请屏幕常亮
 *  5 跨午夜自动刷新：心流头部「今日心流 / 连续」与专注分析页过 0 点后自动切到新一天
 *  6 计时器响铃存档损坏（只有排队没有正在响）不再整队丢失：队首提为正在响并显示浮层
 *  7 自定义重复未选日如实显示「未选重复日」；世界时钟搜索框回车直接添加首个匹配城市
 *  8 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 * 运行：node tests/round12_logistics.test.js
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
  if (typeof preload === 'function') preload(window, ctx);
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

/* 假 AudioContext：记录建了多少个噪声源 / 起了几次 / 增益目标值，用来证明「调音量不重建」 */
function makeFakeAudio() {
  const log = { buffers: 0, starts: 0, stops: 0, oscs: 0, targets: [] };
  function FakeGain() {
    const g = {
      value: 0,
      setTargetAtTime: function (v) { g.value = v; log.targets.push(v); },
      setValueAtTime: function (v) { g.value = v; },
      exponentialRampToValueAtTime: function (v) { g.value = v; }
    };
    return { gain: g, connect: function () {}, disconnect: function () {} };
  }
  function FakeAC() {
    this.currentTime = 0;
    this.sampleRate = 8000;
    this.state = 'running';
    this.destination = {};
    this.createGain = function () { return FakeGain(); };
    this.createBiquadFilter = function () { return { type: '', frequency: { value: 0 }, Q: { value: 0.7 }, connect: function () {} }; };
    this.createBufferSource = function () {
      log.buffers++;
      return { buffer: null, loop: false, connect: function () {}, start: function () { log.starts++; }, stop: function () { log.stops++; }, disconnect: function () {} };
    };
    this.createBuffer = function (ch, len) { return { getChannelData: function () { return new Float32Array(len); } }; };
    this.createOscillator = function () { log.oscs++; return { type: '', frequency: { value: 0 }, connect: function () {}, start: function () {}, stop: function () {} }; };
    this.resume = function () { return Promise.resolve(); };
  }
  return { FakeAC, log };
}

async function run() {
  /* 1. 环境音：同 key 调音量只平滑改增益、不重建噪声源；换 key 才重建；音量 0 合法 */
  {
    const aud = makeFakeAudio();
    const c = createApp((w) => { w.AudioContext = aud.FakeAC; });
    const F = c.F, A = F.audio, log = aud.log;
    ok(A.supported === true, '1 假 AudioContext 已识别');
    A.setAmbient('rain', 0.5);
    eq(A.currentAmbient(), 'rain', '1 环境音 = rain');
    ok(A.isPlaying() === true, '1 正在播放');
    eq(log.buffers, 1, '1 首次设置构建 1 个噪声源');
    eq(log.starts, 1, '1 首次 start 1 次');

    A.setAmbient('rain', 0.2);
    eq(log.buffers, 1, '1 同 key 改音量不再新建噪声源');
    eq(log.starts, 1, '1 同 key 改音量不再从头 start');
    ok(A.volume() === 0.2, '1 音量记录为 0.2');
    ok(Math.abs(log.targets[log.targets.length - 1] - 0.11) < 1e-9, '1 增益平滑目标 = 0.2 × 0.55');

    A.setVolume(0.8);
    eq(log.buffers, 1, '1 setVolume 也不重建噪声源');
    eq(log.starts, 1, '1 setVolume 不重新 start');
    ok(Math.abs(log.targets[log.targets.length - 1] - 0.44) < 1e-9, '1 setVolume(0.8) 增益目标 = 0.8 × 0.55');

    A.setAmbient('waves', 0.8);
    eq(log.buffers, 2, '1 换 waves 才重建噪声源');
    eq(log.starts, 2, '1 换 waves 才重新 start');
    ok(log.oscs >= 1, '1 waves 建立 LFO');
    A.setVolume(0.4);
    eq(log.buffers, 2, '1 waves 调音量不重建');
    ok(Math.abs(log.targets[log.targets.length - 1] - 0.4 * 0.28) < 1e-9, '1 waves LFO 增益也同步平滑下调 = 0.4 × 0.28');

    A.setVolume(0);
    ok(Math.abs(log.targets[log.targets.length - 1] - 0.0001) < 1e-9, '1 音量 0 增益夹到 0.0001 不抛错');
    ok(A.isPlaying() === true, '1 音量 0 仍在播（静音而非停播）');

    A.setAmbient('none');
    ok(A.isPlaying() === false && A.currentAmbient() === 'none', '1 切回 none 停止');
    ok(log.stops >= 1, '1 none 停掉旧噪声源');
    A.setAmbient('bogus-key');
    eq(A.currentAmbient(), 'none', '1 非法 key 归 none');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 心流页：环境音音量拖到 0（静音）后，settings 订阅触发的 syncPanels 不再把滑块弹回 50% */
  {
    const c = createApp();
    const F = c.F, P = F.pages.focus;
    c.nav('focus');
    const vol = c.$('#ambVol');
    ok(!!vol, '2 音量滑块存在');
    vol.value = '0';
    vol.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(F.store.get('settings').soundVolume, 0, '2 拖到 0 写入设置 soundVolume=0');
    eq(String(vol.value), '0', '2 拖到 0 后滑块不回弹');
    F.store.update('settings', function (s) { return Object.assign({}, s, { theme: s.theme }); });
    eq(String(c.$('#ambVol').value), '0', '2 任意 settings 更新重绘面板后仍是 0');
    F.store.update('settings', function (s) { return Object.assign({}, s, { soundVolume: 0.35 }); });
    eq(String(c.$('#ambVol').value), '35', '2 其他音量正常显示 35');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 计时型心流完成后切模式不再弹「还有进度」确认；暂停且有进度时仍弹 */
  {
    const c = createApp();
    const F = c.F, P = F.pages.focus, rt = P._rt;
    c.nav('focus');
    P._setMode(0); // 专注 25 分钟
    P._start();
    P._tick(BASE);
    c.advance(25 * 60000);
    P._tick(BASE + 25 * 60000);
    ok(rt.running === false && rt.remainMs === 0, '3 计时心流已自然完成');
    ok(F.store.get('records').length === 1, '3 完成写入 1 条记录');
    c.$('#focusModes [data-mode="1"]').click();
    ok(c.$('.modal-backdrop') === null, '3 已完成会话切模式不弹确认框');
    eq(rt.mode, 1, '3 直接切到呼吸模式');

    // 有进度（暂停中）仍应确认（用当前假时钟作基准：上一段已把时间推进 25 分钟）
    P._setMode(0);
    P._start();
    var t0 = c.window.Date.now();
    P._tick(t0);
    c.advance(60000);
    P._tick(t0 + 60000);
    P._pause();
    ok(rt.running === false && rt.elapsedMs > 0 && rt.remainMs > 0, '3 暂停保留进度');
    c.$('#focusModes [data-mode="2"]').click();
    ok(c.$('.modal-backdrop') !== null, '3 有进度时切模式仍弹确认框');
    const cancel = c.$('.modal-foot [data-act="cancel"]') || c.$('.modal-foot button');
    if (cancel) cancel.click();
    eq(rt.mode, 0, '3 取消后模式不变');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 恢复运行态（刷新 / 重开）回到心流页会重新申请屏幕常亮 */
  {
    const requests = [];
    let c;
    c = createApp((w) => {
      Object.defineProperty(w.navigator, 'wakeLock', {
        configurable: true,
        value: { request: function () { const st = { released: false, release() { this.released = true; }, addEventListener() {} }; requests.push(st); return Promise.resolve(st); } }
      });
      put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 60000, durationMs: 600000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: BASE - 60000 });
    });
    const F = c.F, rt = F.pages.focus._rt;
    ok(F.wake.supported === true, '4 wakeLock 支持已识别');
    ok(rt.running === true, '4 恢复为运行态');
    await wait(10);
    ok(requests.length >= 1, '4 恢复运行态挂载心流页后已申请屏幕常亮');
    ok(F.wake.active('focus') === true, '4 心流页持有常亮');
    ok(requests.length === 1, '4 同一次运行只申请 1 次（不重复请求）');
    F.pages.focus._reset();
    await wait(10);
    ok(F.wake.active('focus') === false, '4 重置后释放常亮');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 跨午夜自动刷新：心流头部 + 专注分析页 */
  {
    const LATE = new Date(2026, 11, 23, 23, 59, 30, 0).getTime();
    const recs = [
      { ts: new Date(2026, 11, 23, 23, 0, 0, 0).getTime(), mode: 0, minutes: 25, tag: '专注' },
      { ts: new Date(2026, 11, 22, 22, 0, 0, 0).getTime(), mode: 0, minutes: 30, tag: '专注' }
    ];
    const c = createApp((w, ctx) => { put(w, 'records', recs); ctx.setNow(LATE); });
    c.nav('focus');
    eq(c.$('#fTodayMin').textContent, '25', '5a 午夜前今日心流 25');
    eq(c.$('#fStreak').textContent, '连续 2 天', '5a 午夜前连续 2 天');
    c.advance(60 * 1000); // 次日 00:00:30
    c.flushRaf();
    eq(c.$('#fTodayMin').textContent, '0', '5a 过 0 点后心流头部今日心流自动归 0');
    eq(c.$('#fStreak').textContent, '连续 2 天', '5a 过 0 点后天没记录，连续天数按昨天口径仍为 2 天');
    eq(c.pageErrors.length, 0, '5a 无页面错误 ' + c.pageErrors.join('|'));

    const c2 = createApp((w, ctx) => { put(w, 'records', recs); ctx.setNow(LATE); });
    c2.nav('analytics');
    const todayNum = () => (c2.$('.stat-card .stat-num b') || {}).textContent;
    eq(todayNum(), '25', '5b 午夜前统计页今日心流 25');
    const dayTimer = Array.from(c2.intervals.values()).find((it) => it.ms === 15000);
    ok(!!dayTimer, '5b 统计页已挂跨午夜检查定时器');
    c2.advance(60 * 1000); // 次日 00:00:30
    dayTimer.fn();
    eq(todayNum(), '0', '5b 过 0 点统计页今日心流自动归 0');
    c2.nav('settings');
    ok(!Array.from(c2.intervals.values()).some((it) => it.ms === 15000), '5b 离开统计页后定时器已清理');
  }

  /* 6. 计时器响铃存档损坏：只有排队没有正在响 → 队首提为正在响，不丢提示 */
  {
    const c = createApp((w) => put(w, 'timerRing', { ringing: null, pending: [{ id: 3, totalSec: 300 }, { id: 4, totalSec: 60 }], savedAt: BASE }));
    const T = c.F.pages.timer._test;
    ok(!!c.$('#timerRingOverlay'), '6 只有排队的损坏存档也显示响铃浮层');
    ok(T.ringing() && T.ringing().id === 3 && T.ringing().totalSec === 300, '6 队首提升为正在响');
    eq(T.pending().length, 1, '6 剩余 1 个仍在排队');
    ok(T.pending()[0].id === 4 && T.pending()[0].totalSec === 60, '6 排队项原样保留');
    // 再触发「停止」应接着响下一个
    T.stopRinging();
    ok(T.ringing() && T.ringing().id === 4, '6 停止后接着响队里下一个');
    T.stopRinging();
    ok(T.ringing() === null && T.pending().length === 0, '6 全部响完清空');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 自定义重复未选日文案；世界时钟搜索回车直接添加 */
  {
    const c = createApp();
    const F = c.F, U = F.util;
    eq(U.fmt.repeatText(4, []), '未选重复日', '7 自定义重复未选日不再谎称「单次」');
    eq(U.fmt.repeatText(0, []), '单次', '7 真单次仍是「单次」');
    eq(U.fmt.repeatText(4, [1, 3]), '每周一、三', '7 自定义正常显示');
    const dirty = F.store.get('alarms').concat([{ id: 9, hour: 8, minute: 0, enabled: false, missed: false, repeatMode: 4, repeatDays: [], label: '空重复', ringtone: '无铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }]);
    const cleaned = F.store.set('alarms', dirty);
    ok(cleaned.some((a) => a.id === 9 && a.repeatMode === 4), '7 清洗保留自定义空重复（禁用态）闹钟');
    c.nav('clock/alarm');
    const html = c.$('#alarmList') ? c.$('#alarmList').textContent : c.doc.body.textContent;
    ok(html.indexOf('未选重复日') >= 0, '7 闹钟列表如实显示「未选重复日」');

    c.nav('clock/world');
    const addBtn = c.$('[data-act="add-city"]');
    ok(!!addBtn, '7 添加城市按钮存在');
    addBtn.click();
    const input = c.$('#citySearch');
    ok(!!input, '7 搜索框出现');
    input.value = '东京';
    input.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    input.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    ok(F.store.get('cities').some((x) => x.name === '东京'), '7 搜索框回车直接添加首个匹配城市「东京」');
    ok(c.$('#citySearch') === null, '7 添加后弹层已关闭');

    // 空搜索词按回车不应误加城市
    c.$('[data-act="add-city"]').click();
    const input2 = c.$('#citySearch');
    const before = F.store.get('cities').length;
    input2.value = '';
    input2.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    eq(F.store.get('cities').length, before, '7 空搜索词回车不误加城市');
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 8. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '8 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.5') < 0, '8 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '8 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '8 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '8 offline-manifest 资源数量 >= 40');
  }

  console.log('\n后勤第十二轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });