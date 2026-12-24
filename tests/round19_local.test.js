'use strict';
/* 随心流 Flowin v2 · 本地深度复查第十九轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 环境音滑杆：连续 input 只在内存即时更新并试听，localStorage 合并防抖写一次；松手 change 立即兜底
 * 2 连续拖动停手后由 store 防抖定时器落盘一次，值正确且不再每次 input 整库/分片写入
 * 3 页面离开 saveNow() 兜底把未落盘的 deferFlush 分片写掉，不丢用户最后一次拖动
 * 4 普通 store.update('settings') 仍保持立即落盘契约，不被滑杆防抖拖慢
 * 5 计时器排队浮层列出后续计时器数量与时长，停止当前后自动更新队列与读屏描述
 * 6 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPTS = [];
HTML.replace(/<script\s+src="([^"]+)"/g, function (_m, src) { SCRIPTS.push(src.split('?')[0]); return _m; });

let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; return; } fail++; console.log('  ✗ ' + m); }
function eq(a, e, m) { if (JSON.stringify(a) === JSON.stringify(e)) { pass++; return; } fail++; console.log('  ✗ ' + m + ' => 期望 ' + JSON.stringify(e) + '，实际 ' + JSON.stringify(a)); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const put = (w, k, v) => w.localStorage.setItem('flowin.v2.' + k, JSON.stringify(v));

function createApp(hash, setup) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0, rafs: new Map(), rafSeq: 0 };
  const NOW = Date.now();
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return NOW; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafs.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  if (typeof setup === 'function') setup(window);
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) { try { F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  ctx.F = F; ctx.doc = window.document;
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  ctx.$$ = (sel) => Array.from(ctx.doc.querySelectorAll(sel));
  return ctx;
}

async function run() {
  /* 1. 环境音滑杆连续 input 合并落盘；松手 change 立即兜底 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const calls = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { calls.push(name); return orig.call(F.storage, name, v); };
    const slider = c.$('#ambVol');
    for (const v of [10, 20, 30, 40, 50, 55]) {
      slider.value = String(v);
      slider.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    }
    eq(calls, [], '1 连续 6 次 input 不逐次写盘');
    eq(F.store.get('settings').soundVolume, 0.55, '1 内存音量即时更新到 0.55');
    eq(slider.value, '55', '1 滑杆即时显示 55');
    eq(c.$('#ambVolVal').textContent, '55%', '1 音量读数即时 55%');
    eq(F.store.isDeferred('settings'), true, '1 settings 处于 deferFlush 合并态');
    slider.dispatchEvent(new c.window.Event('change', { bubbles: true }));
    eq(calls, ['settings'], '1 松手 change 立即只写一次 settings 分片');
    eq(F.store.isDeferred('settings'), false, '1 change 落盘后解除合并态');
    eq(JSON.parse(c.window.localStorage.getItem('flowin.v2.settings')).soundVolume, 0.55, '1 落盘音量值 0.55');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 连续拖动停手后：防抖定时器只落盘一次 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const calls = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { calls.push(name); return orig.call(F.storage, name, v); };
    const slider = c.$('#ambVol');
    for (const v of [20, 40, 70]) {
      slider.value = String(v);
      slider.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    }
    eq(calls, [], '2 input 阶段不写盘');
    await wait(190);
    eq(calls, ['settings'], '2 停手后只写一次 settings 分片');
    eq(F.store.isDeferred('settings'), false, '2 定时落盘后解除合并态');
    eq(JSON.parse(c.window.localStorage.getItem('flowin.v2.settings')).soundVolume, 0.7, '2 落盘最终值 0.7');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. saveNow 兜底未落盘的滑杆值 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const calls = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { calls.push(name); return orig.call(F.storage, name, v); };
    const slider = c.$('#ambVol');
    slider.value = '80';
    slider.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(calls.length, 0, '3 saveNow 前尚未落盘');
    F.store.saveNow();
    eq(calls.filter((n) => n === 'settings').length, 1, '3 saveNow 兜底写入 settings 一次');
    eq(F.store.isDeferred('settings'), false, '3 saveNow 后解除合并态');
    eq(JSON.parse(c.window.localStorage.getItem('flowin.v2.settings')).soundVolume, 0.8, '3 saveNow 落盘最终值 0.8');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 普通 settings 更新仍立即落盘（不破坏既有契约） */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const calls = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { calls.push(name); return orig.call(F.storage, name, v); };
    F.store.update('settings', (s) => Object.assign({}, s, { showSecond: false }));
    eq(calls, ['settings'], '4 普通 update 立即写 settings');
    eq(F.store.isDeferred('settings'), false, '4 普通 update 不进入合并态');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 计时器排队浮层：显示后续数量与时长，停止当前后队列递减 */
  {
    const now = Date.now();
    const c = createApp('#/clock/timer', (w) => put(w, 'timerRing', {
      ringing: { id: 1, totalSec: 90 },
      pending: [{ id: 2, totalSec: 60 }, { id: 3, totalSec: 300 }],
      savedAt: now - 1000
    }));
    await wait(20);
    const T = c.F.pages.timer._test;
    const dlg = c.$('#timerRingOverlay [role="alertdialog"]');
    ok(!!dlg, '5 恢复排队响铃浮层');
    eq(c.$('#timerRingLabel').textContent, '1 分钟 30 秒', '5 当前响铃时长 1 分钟 30 秒');
    const q1 = c.$('#timerRingQueue');
    ok(!!q1 && q1.textContent === '接下来还有 2 个计时器：1 分钟、5 分钟', '5 队列显示数量与各自时长');
    eq(dlg.getAttribute('aria-describedby'), 'timerRingLabel timerRingQueue', '5 读屏描述同时关联当前时长与队列');
    c.$('#timerRingStop').click();
    await wait(0);
    eq(T.ringing(), { id: 2, totalSec: 60 }, '5 停止当前后队首提升为下一项 id=2');
    eq(c.$('#timerRingLabel').textContent, '1 分钟', '5 下一项当前时长 1 分钟');
    ok(c.$('#timerRingQueue') && c.$('#timerRingQueue').textContent === '接下来还有 1 个计时器：5 分钟', '5 队列更新为剩 1 个 5 分钟');
    c.$('#timerRingStop').click();
    await wait(0);
    eq(T.ringing(), { id: 3, totalSec: 300 }, '5 再停止后提升 id=3');
    eq(c.$('#timerRingQueue'), null, '5 最后一项无剩余队列时不渲染队列行');
    eq(c.$('#timerRingOverlay [role="alertdialog"]').getAttribute('aria-describedby'), 'timerRingLabel', '5 无队列时读屏描述只关联当前时长');
    c.$('#timerRingStop').click();
    await wait(0);
    ok(!c.$('#timerRingOverlay'), '5 全部停止后浮层关闭');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 版本与资源清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '6 F.VERSION 为 2.6.9.14.9.1.1.1.2');
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    eq((idx.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length, 35, '6 index.html 35 处引用 2.6.9.14.9.1.1.1.2');
    eq(idx.indexOf('?v=2.6.9.14"') >= 0, false, '6 index.html 无 2.6.9.14 旧引用');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0 || sw.indexOf("CACHE_VERSION='flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '6 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '6 离线清单 40 个资源');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('本地深度复查第十九轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run().catch(function (e) { console.error(e); process.exitCode = 1; });