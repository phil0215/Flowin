'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 存储脏分片：首次 saveNow 仍写全 7 片；之后无改动反复切后台/关页不再全量重写
 * 2 滑杆 deferFlush 后 saveNow 只写 dirty 的 settings 分片，不连坐其余 6 片
 * 3 备份导入 applyData 已写 7 片后，emitAll 的 * 订阅不再重复写第二轮（7 次而非 14 次）
 * 4 Service Worker 静态资源先按精确 URL 命中，在线拉新版本脚本不被 ignoreSearch 旧缓存冒充；离线仍回退预缓存基址
 * 5 计时器排队行复用既有样式并补 overflow-wrap，320px 窄屏 / 长时长不撑破浮层；不改颜色令牌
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
const ORDER = ['settings', 'records', 'cities', 'mainCityId', 'alarms', 'snooze', 'timers'];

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

function makeSW() {
  const scope = 'https://example.test/Flowin/';
  const stores = new Map();
  const norm = (u) => { try { return new URL(typeof u === 'string' ? u : u.url, scope).href; } catch (e) { return String(u); } };
  const cacheObj = (name) => ({
    async put(req, res) { if (!stores.has(name)) stores.set(name, new Map()); stores.get(name).set(norm(req), res.clone()); },
    async match(req, opts) {
      const u = norm(req), map = stores.get(name) || new Map();
      if (map.has(u)) return map.get(u).clone();
      if (opts && opts.ignoreSearch) { const base = u.split('?')[0]; for (const [k, v] of map) if (k.split('?')[0] === base) return v.clone(); }
      return undefined;
    }
  });
  const caches = {
    async open(name) { return cacheObj(name); },
    async keys() { return Array.from(stores.keys()); },
    async delete(name) { return stores.delete(name); },
    async match(req, opts) { for (const name of stores.keys()) { const hit = await cacheObj(name).match(req, opts); if (hit) return hit; } return undefined; }
  };
  const handlers = {};
  let offline = false;
  const sandbox = {
    console, URL, Promise, setTimeout, Response, Headers, caches,
    self: { registration: { scope }, location: { origin: 'https://example.test' }, addEventListener(t, fn) { handlers[t] = fn; }, skipWaiting() {}, clients: { claim() {} } },
    fetch: async (req) => {
      const u = typeof req === 'string' ? req : req.url;
      if (offline) throw new Error('network down');
      if (u.indexOf('js/app.js') >= 0) return new Response('fresh-js', { status: 200 });
      return new Response('network-ok', { status: 200 });
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), sandbox);
  const cacheName = 'flowin-v2.6.9.14.9.1.1.1.2';
  stores.set(cacheName, new Map());
  const seed = (rel, body) => stores.get(cacheName).set(scope + rel, new Response(body, { status: 200 }));
  async function asset(rel) {
    const ev = { request: { method: 'GET', url: scope + rel, mode: 'no-cors', headers: { get: () => '' } }, respondWith(p) { this.p = Promise.resolve(p); } };
    handlers.fetch(ev);
    const res = await ev.p;
    return { status: res.status, body: await res.text() };
  }
  return { setOffline: (v) => { offline = v; }, seed, asset, stored: async (rel) => { const r = await cacheObj(cacheName).match(scope + rel); return r ? await r.text() : ''; } };
}

async function run() {
  /* 1. 首次 saveNow 写 7 片；无改动再次 saveNow 不写盘 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const calls = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { calls.push(name); return orig.call(F.storage, name, v); };
    F.store.saveNow();
    eq(calls.length, 7, '1 首次 saveNow 仍写全 7 个分片');
    eq(calls.slice().sort(), ORDER.slice().sort(), '1 首次写盘覆盖全部 7 个分片');
    ORDER.forEach((k) => eq(F.store.isDirty(k), false, '1 落盘成功后 ' + k + ' 不再 dirty'));
    calls.length = 0;
    F.store.saveNow();
    eq(calls, [], '1 无改动再次 saveNow 不重写任何分片');
    F.store.saveNow();
    eq(calls, [], '1 反复切后台/关页仍不空写');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 普通更新仍只立即写 dirty 分片；滑杆 deferFlush 后 saveNow 也只写 settings */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const calls = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { calls.push(name); return orig.call(F.storage, name, v); };
    F.store.saveNow(); calls.length = 0;
    F.store.update('settings', (s) => Object.assign({}, s, { showSecond: false }));
    eq(calls, ['settings'], '2 普通 update 立即只写 settings');
    eq(F.store.isDirty('settings'), false, '2 立即落盘后 settings 不再 dirty');
    calls.length = 0;
    const slider = c.$('#ambVol');
    for (const v of [25, 45, 65]) { slider.value = String(v); slider.dispatchEvent(new c.window.Event('input', { bubbles: true })); }
    eq(calls, [], '2 连续拖动阶段不写盘');
    eq(F.store.isDirty('settings'), true, '2 拖动后 settings 标记 dirty');
    F.store.saveNow();
    eq(calls, ['settings'], '2 saveNow 只补写 dirty 的 settings，不连坐其余 6 片');
    eq(F.store.isDirty('settings'), false, '2 saveNow 后 settings 清 dirty');
    eq(JSON.parse(c.window.localStorage.getItem('flowin.v2.settings')).soundVolume, 0.65, '2 saveNow 落盘音量 0.65');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. applyData 落盘 7 片后 emitAll 不再触发第二轮 7 片重复写 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const calls = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { calls.push(name); return orig.call(F.storage, name, v); };
    calls.length = 0;
    F.store.applyData({ settings: F.store.get('settings') });
    await wait(0);
    eq(calls.length, 7, '3 applyData + emitAll 总共只写 7 次，不再 persistNow + * 订阅写两轮');
    eq(calls.filter((n) => n === 'settings').length, 1, '3 settings 分片只写一次');
    ORDER.forEach((k) => eq(F.store.isDirty(k), false, '3 导入后 ' + k + ' 不 dirty'));
    calls.length = 0;
    F.store.saveNow();
    eq(calls, [], '3 导入后立刻切后台不重复写');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. Service Worker：版本查询串静态资源在线取新、离线精确命中新缓存、另版本离线回退基址 */
  {
    const sw = makeSW();
    sw.seed('js/app.js', 'precache-js');
    let r = await sw.asset('js/app.js?v=2.6.9.14.9.1.1.1.2');
    eq([r.status, r.body], [200, 'fresh-js'], '4 在线请求带版本查询串的脚本不被 ignoreSearch 旧预缓存冒充');
    await wait(10);
    eq(await sw.stored('js/app.js?v=2.6.9.14.9.1.1.1.2'), 'fresh-js', '4 在线新脚本写入精确版本缓存键');
    eq(await sw.stored('js/app.js'), 'precache-js', '4 原无查询串预缓存键保留不被覆盖');
    sw.setOffline(true);
    r = await sw.asset('js/app.js?v=2.6.9.14.9.1.1.1.2');
    eq([r.status, r.body], [200, 'fresh-js'], '4 离线时精确版本键优先命中新脚本');
    r = await sw.asset('js/app.js?v=9.9.9');
    eq([r.status, r.body], [200, 'precache-js'], '4 离线无精确键时回退无查询串预缓存基址');
    r = await sw.asset('js/missing.js?v=1');
    eq([r.status, r.body], [503, 'offline'], '4 离线且完全未缓存时仍给离线兜底响应');
  }

  /* 5. 排队浮层样式只加布局约束，不改颜色令牌 */
  {
    const timer = fs.readFileSync(path.join(ROOT, 'js/pages/timer.js'), 'utf8');
    ok(timer.indexOf('class="ring-date ring-queue" id="timerRingQueue"') >= 0, '5 排队行带 ring-queue 类复用既有 ring-date 样式');
    const css = fs.readFileSync(path.join(ROOT, 'css/components.css'), 'utf8');
    const m = /\.ring-queue\s*\{([^}]+)\}/.exec(css);
    ok(!!m, '5 components.css 定义 .ring-queue');
    const body = m ? m[1] : '';
    ok(/overflow-wrap:\s*anywhere/.test(body), '5 长时长与 320px 窄屏可断行不撑破浮层');
    ok(!/color\s*:/.test(body) && !/background/.test(body), '5 .ring-queue 不改颜色/背景令牌');
  }

  /* 6. 版本与资源清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '6 F.VERSION 为 2.6.9.14.9.1.1.1.2');
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    eq((idx.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length, 35, '6 index.html 35 处引用 2.6.9.14.9.1.1.1.2');
    eq(idx.indexOf('?v=2.6.9.14.1"') >= 0, false, '6 index.html 无 2.6.9.14.1 旧引用');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0 || sw.indexOf("CACHE_VERSION='flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '6 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '6 离线清单 40 个资源');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('本地深度复查第二十轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run().catch(function (e) { console.error(e); process.exitCode = 1; });