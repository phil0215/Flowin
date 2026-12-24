'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十七轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 叶片时钟遵守「显示秒」设置：默认 6 位每秒翻页；关闭后 4 位 HHMM、每分钟翻页，提示与读屏文案同步。
 * 2 设置即时生效：本页与跨标签页修改「显示秒」立即重建叶片；主题/字号等无关设置不动叶片节点。
 * 3 隐藏标签页/设备休眠回前台（visibilitychange/focus/pageshow）立刻校准叶片时间。
 * 4 版本与离线清单一致（2.6.9.14.9.1.1.1.2）。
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
const P = 'flowin.v2.';
const put = (w, k, v) => w.localStorage.setItem(P + k, JSON.stringify(v));
function cloneAll(srcWin, dstWin) {
  const s = srcWin.localStorage, d = dstWin.localStorage;
  for (let i = d.length - 1; i >= 0; i--) {
    const k = d.key(i);
    if (k && k.indexOf(P) === 0) d.removeItem(k);
  }
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k && k.indexOf(P) === 0) d.setItem(k, s.getItem(k));
  }
}
function fireStorage(c, key) {
  const ev = new c.window.Event('storage');
  Object.defineProperty(ev, 'key', { value: key });
  c.window.dispatchEvent(ev);
}
function createApp(hash, seed) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin' + (hash || '#/flip'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  if (seed) seed(window);
  const ctx = { dom, window, pageErrors };
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.requestAnimationFrame = function () { return 1; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function () { return 1; };
  window.clearInterval = function () {};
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
const T0 = new Date(2026, 11, 24, 10, 20, 30, 0).getTime();
const pad = (n) => String(n).padStart(2, '0');
function flipTime(c) { return c.$$('#flipClock .flip-time .flip-num').map((e) => e.textContent).join(''); }
function flipDate(c) { return c.$$('#flipClock .flip-date .flip-num').map((e) => e.textContent).join(''); }
function seedVisibleFalse(w) { put(w, 'settings', { showSecond: false }); }

async function run() {
  /* 1. 默认显示秒：6 位每秒翻页、提示与读屏完整 */
  {
    const c = createApp('#/flip', (w) => { w.Date.now = () => T0; });
    eq(c.$$('#flipClock .flip-time .flip-card').length, 6, '1 默认时间 6 片');
    eq(c.$$('#flipClock .flip-date .flip-card').length, 8, '1 日期 8 片');
    eq(c.$$('#flipClock .flip-time .flip-sep').length, 2, '1 时分/分秒两个冒号');
    eq(flipTime(c), '102030', '1 初始时间叶片 HHMMSS');
    eq(flipDate(c), '20261224', '1 初始日期叶片 YYYYMMDD');
    eq(c.$('#flipHint').textContent, '24 小时制 · 每秒翻页', '1 提示文案每秒翻页');
    const a = c.$('#flipA11y').textContent;
    ok(a.indexOf('10 时 20 分 30 秒') >= 0, '1 读屏含秒: ' + a);
    ok(a.indexOf('2026') >= 0 && a.indexOf('星期四') >= 0, '1 读屏含中文日期与星期: ' + a);
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 关闭显示秒：4 位 HHMM、每分钟翻页、读屏不读秒 */
  {
    let n = T0;
    const c = createApp('#/flip', (w) => { seedVisibleFalse(w); w.Date.now = () => n; });
    eq(c.$$('#flipClock .flip-time .flip-card').length, 4, '2 关闭显示秒后时间 4 片');
    eq(c.$$('#flipClock .flip-date .flip-card').length, 8, '2 日期仍 8 片');
    eq(c.$$('#flipClock .flip-time .flip-sep').length, 1, '2 仅保留时分之间一个冒号');
    eq(flipTime(c), '1020', '2 时间叶片只显示 HHMM');
    eq(c.$('#flipHint').textContent, '24 小时制 · 每分钟翻页', '2 提示文案每分钟翻页');
    const a1 = c.$('#flipA11y').textContent;
    ok(a1.indexOf('10 时 20 分') >= 0 && a1.indexOf('秒') < 0, '2 读屏只读时分不读秒: ' + a1);
    // 同一分钟内秒变化：不重写叶片
    c.$$('#flipClock .flip-time .flip-card').forEach((x) => x.classList.remove('flipping'));
    n = T0 + 1000;
    c.window.dispatchEvent(new c.window.Event('focus'));
    eq(flipTime(c), '1020', '2 同一分钟内 10:20:31 仍显示 1020');
    eq(c.$$('#flipClock .flip-time .flip-card.flipping').length, 0, '2 同分钟不重复翻页（无新 flipping 类）');
    // 跨分钟：立即更新到 HHMM
    n = T0 + 35000; // 10:21:05
    c.window.dispatchEvent(new c.window.Event('focus'));
    eq(flipTime(c), '1021', '2 跨分钟立即显示 1021');
    const a2 = c.$('#flipA11y').textContent;
    ok(a2.indexOf('10 时 21 分') >= 0 && a2.indexOf('秒') < 0, '2 跨分钟后读屏仍不读秒: ' + a2);
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 本页设置即时生效 + 无关设置不重建叶片 */
  {
    const c = createApp('#/flip', (w) => { w.Date.now = () => T0; });
    const st = c.F.store;
    st.update('settings', (s) => Object.assign({}, s, { showSecond: false }));
    eq(c.$$('#flipClock .flip-time .flip-card').length, 4, '3 本页关闭显示秒立即变 4 片');
    eq(flipTime(c), '1020', '3 即时重建后显示 HHMM');
    eq(c.$('#flipHint').textContent, '24 小时制 · 每分钟翻页', '3 提示立即更新');
    eq(c.$('#flipA11y').textContent.indexOf('秒'), -1, '3 读屏立即去秒');
    st.update('settings', (s) => Object.assign({}, s, { showSecond: true }));
    eq(c.$$('#flipClock .flip-time .flip-card').length, 6, '3 重新打开显示秒立即变 6 片');
    eq(flipTime(c), '102030', '3 恢复 HHMMSS');
    eq(c.$('#flipHint').textContent, '24 小时制 · 每秒翻页', '3 提示恢复每秒翻页');
    eq(c.$('#flipA11y').textContent.indexOf('10 时 20 分 30 秒') >= 0, true, '3 读屏恢复读秒');
    // 无关设置（主题/字号/计时器铃声）不重建叶片节点
    const firstCard = c.$('#flipClock .flip-time .flip-card');
    st.update('settings', (s) => Object.assign({}, s, { colorMode: 2, fontScale: 1, timerRingtone: '无铃声' }));
    eq(c.$('#flipClock .flip-time .flip-card'), firstCard, '3 无关设置不重建叶片节点');
    eq(c.$$('#flipClock .flip-time .flip-card').length, 6, '3 无关设置叶片数仍 6');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 跨标签页改「显示秒」：叶片页立即跟随，不靠重新进页面 */
  {
    const c1 = createApp('#/flip', (w) => { w.Date.now = () => T0; });
    const c2 = createApp('#/settings', (w) => { cloneAll(c1.window, w); w.Date.now = () => T0; });
    eq(c1.$$('#flipClock .flip-time .flip-card').length, 6, '4 第一页初始 6 片');
    c2.F.store.update('settings', (s) => Object.assign({}, s, { showSecond: false }));
    c2.F.store.saveNow();
    cloneAll(c2.window, c1.window);
    fireStorage(c1, P + 'settings');
    eq(c1.$$('#flipClock .flip-time .flip-card').length, 4, '4 另一页关闭显示秒后立即 4 片');
    eq(flipTime(c1), '1020', '4 跨页重建显示 HHMM');
    eq(c1.$('#flipHint').textContent, '24 小时制 · 每分钟翻页', '4 跨页提示更新');
    c2.F.store.update('settings', (s) => Object.assign({}, s, { showSecond: true }));
    c2.F.store.saveNow();
    cloneAll(c2.window, c1.window);
    fireStorage(c1, P + 'settings');
    eq(c1.$$('#flipClock .flip-time .flip-card').length, 6, '4 另一页恢复显示秒后立即 6 片');
    eq(flipTime(c1), '102030', '4 跨页恢复 HHMMSS');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '4 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 5. 隐藏标签页/休眠回来立刻校准时间（无需等 200ms 定时器） */
  {
    let n = T0;
    const c = createApp('#/flip', (w) => { seedVisibleFalse(w); w.Date.now = () => n; });
    eq(flipTime(c), '1020', '5 初始 1020');
    Object.defineProperty(c.doc, 'visibilityState', { value: 'hidden', configurable: true });
    n = T0 + 65000; // 10:21:35
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    eq(flipTime(c), '1020', '5 隐藏态收到 visibilitychange 不刷新');
    Object.defineProperty(c.doc, 'visibilityState', { value: 'visible', configurable: true });
    c.doc.dispatchEvent(new c.window.Event('visibilitychange'));
    eq(flipTime(c), '1021', '5 可见态立即校准 1021');
    n = T0 + 96000; // 10:22:06
    c.window.dispatchEvent(new c.window.Event('pageshow'));
    eq(flipTime(c), '1022', '5 pageshow 立即校准 1022');
    n = T0 + 183000; // 10:23:33
    c.window.dispatchEvent(new c.window.Event('focus'));
    eq(flipTime(c), '1023', '5 focus 立即校准 1023');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 版本与离线清单一致 */
  {
    const c = createApp('#/flip', (w) => { w.Date.now = () => T0; });
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '6 F.VERSION=2.6.9.14.9.1.1.1.2');
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(m.version, '2.6.9.14.9.1.1.1.2', '6 manifest.version=2.6.9.14.9.1.1.1.2');
    ok(Array.isArray(m.assets) && m.assets.length === 40, '6 manifest 资源 40 项');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(/CACHE_VERSION\s*=\s*'flowin-v2\.6\.9\.14\.9\.1\.1\.1\.2'/.test(sw), '6 sw CACHE_VERSION=flowin-v2.6.9.14.9.1.1.1.2');
    ok(/<script[^>]+src="[^"]+\?v=2\.6\.9\.14\.9\.1\.1\.1\.2"/.test(HTML), '6 index.html 引用 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9"') < 0, '6 index.html 无旧 .14.9 查询串');
    eq(c.pageErrors.length, 0, '6 无页面错误');
  }

  console.log((fail ? '  ' : '') + '本地深度复查第二十七轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });