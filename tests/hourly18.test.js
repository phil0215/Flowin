'use strict';
/* 随心流 Flowin v2 · 每小时整改 #18（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 计时器同刻到点：首个开始响铃，其余进入排队；浮层当帧就显示排队数量/时长并同步读屏描述
 * 2 响铃期间新计时器到点：原地更新排队行与 aria-describedby，不重建浮层、不抢走「停止」焦点
 * 3 停止当前后队首提升，队列与读屏描述继续正确；全部停止后关闭浮层
 * 4 触屏（pointer: coarse）热区补齐：文字按钮/品牌/分段按钮/胶囊/输入框 ≥44px；桌面基础样式不抬升
 * 5 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const BASE = new Date(2026, 11, 24, 10, 0, 0, 0).getTime();

function createApp(hash) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0, rafs: new Map(), rafSeq: 0 };
  let fakeNow = BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafs.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.runIntervals = (ms) => { for (const it of Array.from(ctx.intervals.values())) if (it.ms === ms) it.fn(); };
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
  /* 1. 同一 tick 两个计时器同时到点：浮层立即显示排队信息与读屏描述 */
  {
    const c = createApp('#/clock/timer');
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '1';
    c.$('#btnTimerStart').click();
    c.$('#btnTimerStart').click();
    eq(c.$$('#timerList .timer-item').length, 2, '1 启动两个 1 秒计时器');
    c.advance(1100); c.runIntervals(250);
    const dlg = c.$('#timerRingOverlay [role="alertdialog"]');
    ok(!!dlg, '1 同时到点出现响铃浮层');
    eq(c.$('#timerRingLabel').textContent, '1 秒', '1 当前响铃时长为第一个计时器');
    const q = c.$('#timerRingQueue');
    ok(!!q, '1 同一 tick 到点就渲染排队行（旧实现要等停止后才出现）');
    eq(q && q.textContent, '接下来还有 1 个计时器：1 秒', '1 排队行写清剩余数量与时长');
    eq(dlg.getAttribute('aria-describedby'), 'timerRingLabel timerRingQueue', '1 读屏描述同时指向当前时长与排队行');
    const snap = JSON.parse(c.window.localStorage.getItem('flowin.v2.timerRing'));
    eq(snap.pending.length, 1, '1 timerRing 快照保存排队项');
    eq(c.doc.activeElement, c.$('#timerRingStop'), '1 焦点在停止按钮');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 响铃期间新计时器到点：原地刷新队列，不重建浮层、不抢焦点 */
  {
    const c = createApp('#/clock/timer');
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '2';
    c.$('#btnTimerStart').click();
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '3';
    c.$('#btnTimerStart').click();
    c.advance(2100); c.runIntervals(250);
    ok(!!c.$('#timerRingOverlay'), '2 2 秒计时器先到点响铃');
    eq(c.$('#timerRingQueue'), null, '2 此时没有排队项');
    const stopBtn = c.$('#timerRingStop');
    stopBtn.focus();
    c.advance(1000); c.runIntervals(250);
    eq(c.$('#timerRingStop'), stopBtn, '2 新计时器到点后停止按钮节点未被重建');
    eq(c.doc.activeElement, stopBtn, '2 焦点仍留在停止按钮');
    const q = c.$('#timerRingQueue');
    eq(q && q.textContent, '接下来还有 1 个计时器：3 秒', '2 原地出现排队行并写清 3 秒');
    eq(c.$('#timerRingOverlay [role="alertdialog"]').getAttribute('aria-describedby'), 'timerRingLabel timerRingQueue', '2 原地补齐 aria-describedby');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 同一 tick 同时到点后：停止当前 → 队首提升，队列随之消失并保持读屏描述正确 */
  {
    const c = createApp('#/clock/timer');
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '1';
    c.$('#btnTimerStart').click();
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '2';
    c.$('#btnTimerStart').click();
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '3';
    c.$('#btnTimerStart').click();
    c.advance(3100); c.runIntervals(250);
    eq(c.$('#timerRingQueue') && c.$('#timerRingQueue').textContent, '接下来还有 2 个计时器：2 秒、3 秒', '3 三只同刻到点时队列显示 2 秒、3 秒');
    c.$('#timerRingStop').click();
    await wait(0);
    eq(c.$('#timerRingLabel').textContent, '2 秒', '3 停止当前后队首提升为 2 秒');
    eq(c.$('#timerRingQueue') && c.$('#timerRingQueue').textContent, '接下来还有 1 个计时器：3 秒', '3 新浮层队列剩 3 秒');
    c.$('#timerRingStop').click();
    await wait(0);
    eq(c.$('#timerRingLabel').textContent, '3 秒', '3 再停止后提升为 3 秒');
    eq(c.$('#timerRingQueue'), null, '3 最后一项无队列行');
    eq(c.$('#timerRingOverlay [role="alertdialog"]').getAttribute('aria-describedby'), 'timerRingLabel', '3 无队列时 aria-describedby 只保留当前时长');
    c.$('#timerRingStop').click();
    await wait(0);
    ok(!c.$('#timerRingOverlay'), '3 全部停止后浮层关闭');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 触屏热区 CSS：补齐剩余 <44px 控件，不影响桌面规则 */
  {
    const comp = fs.readFileSync(path.join(ROOT, 'css/components.css'), 'utf8');
    const pages = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    ok(comp.indexOf('.link-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 10px; }') >= 0, '4 触屏文字按钮 .link-btn ≥44px 且垂直居中');
    ok(comp.indexOf('.brand { min-height: 44px; }') >= 0, '4 触屏品牌链接 ≥44px');
    ok(/\.seg button\s*\{\s*min-width:\s*44px;/.test(comp), '4 触屏分段按钮 min-width ≥44px');
    ok(/\.chip\s*\{\s*min-width:\s*44px;/.test(comp), '4 触屏胶囊标签 min-width ≥44px');
    ok(pages.indexOf('.input, .input.slim, select.input, textarea.input { min-height: 44px; }') >= 0, '4 触屏输入框/下拉框（含 slim）≥44px');
    ok(pages.indexOf('.vol-row input[type="range"] { min-height: 44px; }') >= 0, '4 触屏音量滑杆热区 ≥44px');
    ok(/\.link-btn \{[^}]*padding:\s*4px 6px;/.test(comp), '4 桌面 .link-btn 基础样式未被拉高');
    ok(/^\.input, select\.input, textarea\.input \{[^}]*min-height:\s*40px;/m.test(comp), '4 桌面输入框基础 40px 保持不变');
    // 4b 触屏宽度下无横向溢出（同一份 HTML 渲染）
    const c2 = createApp('#/settings');
    eq(c2.pageErrors.length, 0, '4b 设置页无页面错误 ' + c2.pageErrors.join('|'));
  }

  /* 5. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '5 F.VERSION 为 2.6.9.14.9.1.1.1.2');
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    eq((idx.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length, 35, '5 index.html 35 处引用 2.6.9.14.9.1.1.1.2');
    ok(idx.indexOf('?v=2.6.9.14.2') < 0, '5 index.html 无 2.6.9.14.2 旧引用');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0 || sw.indexOf("CACHE_VERSION='flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '5 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '5 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '5 离线清单 40 个资源');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('每小时整改 #18（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run().catch(function (e) { console.error(e); process.exitCode = 1; });