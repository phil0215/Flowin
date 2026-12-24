'use strict';
/* 随心流 Flowin v2 · 后勤本地第十六轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 本轮只修功能地基，不改颜色 / 模板：
 *  1 残缺备份（只有部分分片）导入不再把缺失分片重置为默认——记录 / 闹钟 / 城市不会被静默清空
 *  2 缺失 mainCityId / snooze 时按新分片重算依赖，避免主城悬空、稍后提醒指向已删闹钟
 *  3 计时器新 id 避开 ringing / pending 中已结束计时的 id——不再复用造成误停 / 去重错乱
 *  4 篝火环境音 crackle 尊重音量 0（不再绕过 ambient.gain 发出峰值），峰值随音量缩放
 *  5 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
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

async function run() {
  /* 1. 残缺备份导入保留缺失分片，不静默清空记录 / 闹钟 / 稍后提醒 */
  {
    const c = createApp();
    const F = c.F, S = F.store, B = F.backup;
    const rec = { ts: BASE - 3600000, mode: 0, minutes: 25, tag: '专注' };
    const alarm = { id: 1, hour: 7, minute: 0, enabled: true, repeatMode: 0, repeatDays: [], label: '起床', date: '', ringtone: 'system', snoozeMinutes: 10, snoozeTimes: 3 };
    S.set('alarms', [alarm]);
    S.set('snooze', [{ fireAt: BASE + 60000, alarmId: 1, left: 1 }]);
    S.set('records', [rec]);
    const baseAlarms = S.get('alarms').length;
    eq(baseAlarms, 1, '1 预置 1 条闹钟');
    eq(S.get('snooze').length, 1, '1 预置 1 条稍后提醒');

    const setPatch = Object.assign({}, S.get('settings'), { rhythm: S.get('settings').rhythm === 3 ? 2 : 3 });
    const r1 = B.importText(JSON.stringify({ app: 'Flowin', schema: F.DATA.schema, data: { settings: setPatch } }));
    eq(r1.ok, true, '1 仅含 settings 的备份通过校验并导入');
    eq(S.get('records').length, 1, '1.1 仅 settings 导入不清空记录');
    eq(S.get('alarms').length, 1, '1.2 仅 settings 导入不清空闹钟');
    eq(S.get('snooze').length, 1, '1.3 仅 settings 导入不清空稍后提醒');
    eq(S.get('settings').rhythm, setPatch.rhythm, '1.4 存在的 settings 分片仍照常生效');

    const r2 = B.importText(JSON.stringify({ app: 'Flowin', schema: F.DATA.schema, data: { cities: [{ id: 99, name: '测试城', offset: 8, region: '测试', tzName: 'UTC+8' }] } }));
    eq(r2.ok, true, '1.5 仅含 cities 的备份导入成功');
    eq(S.get('mainCityId'), 99, '1.6 缺失 mainCityId 时按新城市重算，不悬空');
    eq(S.get('records').length, 1, '1.7 仅 cities 导入仍保留记录');

    const r3 = B.importText(JSON.stringify({ app: 'Flowin', schema: F.DATA.schema, data: { alarms: [] } }));
    eq(r3.ok, true, '1.8 仅含 alarms 的备份导入成功');
    eq(S.get('alarms').length, 0, '1.9 显式 alarms: [] 可清空闹钟');
    eq(S.get('snooze').length, 0, '1.10 缺失 snooze 时清掉指向已删闹钟的稍后提醒');
    eq(S.get('records').length, 1, '1.11 仅 alarms 导入不清空记录');

    // 全量备份仍能完整覆盖
    const full = JSON.parse(B.exportText());
    S.set('records', []);
    const r4 = B.importText(JSON.stringify(full));
    eq(r4.ok, true, '1.12 全量备份导入成功');
    eq(S.get('records').length, 1, '1.13 全量备份照常覆盖记录');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 计时器新 id 避开 ringing / pending 的已结束计时 */
  {
    const c = createApp(undefined, '#/clock/timer');
    const F = c.F, T = F.pages.timer, t = T._test;
    t.reset();
    const start1s = () => {
      c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '1';
      c.$('#btnTimerStart').click();
    };
    start1s();
    eq(F.store.get('timers').map((x) => x.id), [1], '2 第一个计时器 id = 1');
    c.advance(1000); T.tick();
    eq(t.ringing() && t.ringing().id, 1, '2.1 第一个计时结束进入响铃，id = 1');
    eq(F.store.get('timers').length, 0, '2.2 计时列表已空');

    start1s();
    eq(F.store.get('timers').map((x) => x.id), [2], '2.3 新计时器 id = 2，不复用响铃中的 id 1');
    c.advance(1000); T.tick();
    eq(t.ringing() && t.ringing().id, 1, '2.4 第二个计时结束时第一个仍在响铃（不被覆盖）');
    eq(t.pending().map((x) => x.id), [2], '2.5 第二个计时进入 pending 且 id = 2 未被去重吞掉');
    t.stopRinging();
    eq(t.ringing() && t.ringing().id, 2, '2.6 结束第一个响铃后接续 pending 的 id 2');
    t.stopRinging();
    eq(t.ringing(), null, '2.7 全部响铃结束');
    eq(t.pending().length, 0, '2.8 pending 清空');
    t.reset();
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 篝火 crackle 尊重音量 0 且峰值随音量缩放 */
  {
    function fakeAudio() {
      const log = { oscs: 0, gains: [], peaks: [] };
      const param = (v) => ({ value: v, setValueAtTime(x) { this.value = x; }, exponentialRampToValueAtTime(x) { log.peaks.push(x); }, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
      const node = (kind) => ({ kind, connect() { return this; }, disconnect() {}, start() {}, stop() {}, frequency: param(440), gain: param(0.1), Q: param(1), type: 'sine', buffer: null, loop: false });
      function AC() {
        this.currentTime = 0; this.destination = {}; this.state = 'running'; this.sampleRate = 44100;
        this.createOscillator = () => { log.oscs++; return node('osc'); };
        this.createGain = () => { const n = node('gain'); log.gains.push(n.gain); return n; };
        this.createBiquadFilter = () => node('filter');
        this.createBufferSource = () => node('buf');
        this.createBuffer = (ch, len, rate) => ({ length: len, sampleRate: rate, numberOfChannels: ch, getChannelData: () => new Float32Array(len) });
        this.resume = () => Promise.resolve();
        this.close = () => Promise.resolve();
      }
      return { AC, log };
    }
    const fa = fakeAudio();
    const c = createApp((w) => {
      w.AudioContext = fa.AC;
      w.Math.random = () => 0.1; // 必触发 crackle（0.1 < 0.55）
    });
    const F = c.F, A = c.window.FLOWIN.audio;
    A.setAmbient('fire', 0);
    const timers = Array.from(c.intervals.values()).filter((x) => x.ms === 260);
    eq(timers.length, 1, '3 篝火环境音挂载 260ms crackle 定时器');
    const before = fa.log.oscs;
    for (let i = 0; i < 8; i++) timers[0].fn();
    eq(fa.log.oscs - before, 0, '3.1 环境音音量 0 时 crackle 不再发声（不绕过 ambient.gain）');
    A.setVolume(0.5);
    const before2 = fa.log.oscs, gainsBefore = fa.log.gains.length;
    timers[0].fn();
    eq(fa.log.oscs - before2, 1, '3.2 音量 0.5 时 crackle 正常发声');
    ok(fa.log.peaks.some((v) => Math.abs(v - 0.5 * (0.06 + 0.5 * 0.08)) < 1e-9), '3.3 crackle 峰值随音量缩放 0.5→0.05');
    A.setAmbient('none', 0);
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '4 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.9.1"') < 0, '4 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '4 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '4 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(manifest.assets) && manifest.assets.length >= 40, '4 offline-manifest 资源数量 >= 40');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n后勤本地第十六轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run().catch((e) => { console.error(e); process.exit(1); });