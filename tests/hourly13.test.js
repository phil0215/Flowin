'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #13（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 世界时钟：关闭「显示秒」后模拟表盘秒针同步隐藏且不再空转属性；表针只在角度变化时写 transform
 * 2 计时器：超界输入（如 75 分）change / 开始计时时回填真实夹取值；暂停后 250ms tick 不再空写文本/进度条/按钮
 * 3 心流：时长档位补「N 分钟」读屏名称；「查看分析」整页切换后焦点落新页标题；命令面板键盘跳转给新页明确焦点落点
 * 4 闹钟：新增保存/删除只经 store 订阅重绘一次，不再第二次重建列表；既有焦点落点不回退
 * 5 存储：localStorage 写失败给节流 toast「本地存储写入失败…」，不再静默假装保存成功
 * 6 专注分析：7 天柱状图 / 84 天热力图保持原 aria-label，并通过 aria-describedby + 读屏摘要把数据念出来
 * 7 触屏热区：pages.css 末尾统一收口 pointer: coarse ≥44px，不再被后加载的 28/32/36px 规则覆盖；底部导航改统一线性 SVG 图标
 * 8 离线 PWA：导航请求遇到网络 503/4xx 非 ok 响应时回退离线缓存，而不是把 503 错误页直接甩给用户
 * 9 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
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
// 用 UTC 瞬时锁定北京时间 10:00，避免宿主时区（如 UTC+7）不同导致世界时钟断言漂移
const BASE = Date.UTC(2026, 11, 24, 2, 0, 0, 0);
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function toastText(c) { const els = c.$$('#toasts .toast'); return els.length ? els[els.length - 1].textContent : ''; }

function createApp(hash, setup) {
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
const put = (w, k, v) => w.localStorage.setItem('flowin.v2.' + k, JSON.stringify(v));

/* 在 Node 里用最小 CacheStorage / fetch mock 验证 sw.js 的导航请求分支 */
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
  let mode = '503';
  const sandbox = {
    console, URL, Promise, setTimeout, Response, Headers, caches,
    self: { registration: { scope }, location: { origin: 'https://example.test' }, addEventListener(t, fn) { handlers[t] = fn; }, skipWaiting() {}, clients: { claim() {} } },
    fetch: async (req) => {
      const u = typeof req === 'string' ? req : req.url;
      if (mode === '503') return new Response('<html>network503</html>', { status: 503 });
      if (mode === '404') return new Response('<html>404</html>', { status: 404 });
      if (u.endsWith('index.html') || u === scope) return new Response('<html>network-ok</html>', { status: 200 });
      return new Response('asset', { status: 200 });
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), sandbox);
  const cacheName = 'flowin-v2.6.9.14.9.1.1.1.2';
  stores.set(cacheName, new Map());
  const seed = (rel, body) => stores.get(cacheName).set(scope + rel, new Response(body, { status: 200 }));
  seed('index.html', '<html>cached-index</html>');
  seed('offline.html', '<html>offline-fallback</html>');
  async function nav(urlRel) {
    const ev = { request: { method: 'GET', url: scope + urlRel, mode: 'navigate', headers: { get: () => 'text/html' } }, respondWith(p) { this.p = Promise.resolve(p); } };
    handlers.fetch(ev);
    const res = await ev.p;
    return { status: res.status, body: await res.text() };
  }
  return { setMode: (m) => { mode = m; }, nav, cachedIndex: async () => { const r = await cacheObj(cacheName).match(scope + 'index.html'); return r ? await r.text() : ''; } };
}

async function run() {
  /* 1. 世界时钟：showSecond=false 秒针隐藏且不空转；默认显示秒仍正常转动；analog 角度未变不重写 transform */
  {
    const c = createApp('#/clock/world', (w) => put(w, 'settings', { showSecond: false, colorMode: 1 }));
    const second = c.$('.world-hero .analog-hand.second');
    const wrap = c.$('.world-hero .analog');
    ok(!!second && !!wrap, '1 关闭显示秒后主城表盘仍渲染（秒针节点隐藏而非移除）');
    ok(wrap.classList.contains('no-second'), '1 模拟表盘附带 no-second 类');
    eq(c.$('#worldDigital').textContent, '10:00', '1 数字时间隐藏秒');
    const tf1 = second.getAttribute('transform');
    c.advance(7000); c.runIntervals(500);
    eq(second.getAttribute('transform'), tf1, '1 showSecond=false 时秒针 transform 不随秒变化');
    eq(wrap.classList.contains('no-second'), true, '1 多次刷新仍保持 no-second');
    if (c.$$('.city-card .analog-hand.second').length) {
      ok(c.$$('.city-card .analog').every((el) => el.classList.contains('no-second')), '1 副城市小表盘同步隐藏秒针');
    }
    c.F.store.update('settings', (s) => Object.assign({}, s, { showSecond: true }));
    const wrap2 = c.$('.world-hero .analog');
    ok(!wrap2.classList.contains('no-second'), '1 重新开启显示秒后移除 no-second');
    ok(/^\d{2}:\d{2}:\d{2}$/.test(c.$('#worldDigital').textContent), '1 重新开启后数字时间带秒');
    const sec2 = c.$('.world-hero .analog-hand.second');
    const tf3 = sec2.getAttribute('transform');
    c.advance(3000); c.runIntervals(500);
    ok(sec2.getAttribute('transform') !== tf3, '1 重新开启后秒针继续转动');
    // 角度缓存：同一时刻重复 set 不重写 transform（用 setAttribute 调用计数验证）
    const a = c.F.analog.create(100);
    let writes = 0;
    const orig = a.svg.querySelector('.analog-hand.second').setAttribute.bind(a.svg.querySelector('.analog-hand.second'));
    const line = a.svg.querySelector('.analog-hand.second');
    line.setAttribute = function () { writes++; return orig.apply(this, arguments); };
    a.set(10, 20, 30); a.set(10, 20, 30); a.set(10, 20, 31);
    eq(writes, 2, '1 秒针角度未变不重复写 transform（3 次 set 仅写 2 次）');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 计时器：超界输入回填夹取值；暂停后 tick 不空写 DOM */
  {
    const c = createApp('#/clock/timer');
    const min = c.$('#tmMin');
    min.value = '75';
    min.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(min.value, '75', '2 输入过程中不打断用户改数字');
    min.dispatchEvent(new c.window.Event('change', { bubbles: true }));
    eq(min.value, '59', '2 change 后 75 分回填夹取上限 59');
    c.$('#btnTimerStart').click();
    eq(c.$('.timer-item').getAttribute('data-total'), '3540', '2 启动时长与回填后的 59 分一致');
    eq(min.value, '59', '2 启动后输入框仍与实际计时一致');
    eq(c.$('.timer-time').textContent, '00:59:00', '2 卡片显示 59:00');
    // 直接改超界点开始：点击前不派发 change，启动函数自己兜底规范化
    c.$('.timer-item [data-act="pause"]').click();
    const stopBtn = c.$('.timer-item [data-act="cancel"]');
    stopBtn.click(); c.$('#modalRoot [data-act="ok"]').click(); await wait();
    c.$('#tmHour').value = '99'; c.$('#tmMin').value = '-5'; c.$('#tmSec').value = '88';
    c.$('#btnTimerStart').click();
    eq([c.$('#tmHour').value, c.$('#tmMin').value, c.$('#tmSec').value], ['23', '0', '59'], '2 启动时同样回填 23:00:59 夹取结果');
    eq(c.$('.timer-item').getAttribute('data-total'), String(23 * 3600 + 59), '2 启动时长为 23:00:59');
    // 暂停后 tick 不应产生任何 DOM 变更
    c.$('.timer-item [data-act="pause"]').click();
    const item = c.$('.timer-item');
    const timeNode = item.querySelector('.timer-time').firstChild;
    const listEl = c.$('#timerList');
    const mo = new c.window.MutationObserver(() => {});
    mo.observe(listEl, { subtree: true, childList: true, attributes: true, characterData: true });
    c.advance(800); c.runIntervals(250);
    eq(mo.takeRecords().length, 0, '2 暂停状态 250ms tick 不空写文本/进度条/按钮');
    eq(item.querySelector('.timer-time').firstChild, timeNode, '2 暂停时时间文本节点不被替换');
    // 继续后时间变化仍会更新（暂停/继续会重绘卡片，重新取当前节点并清空点击造成的变更记录）
    const pausedText = item.querySelector('.timer-time').textContent;
    item.querySelector('[data-act="pause"]').click();
    mo.takeRecords();
    c.advance(2000); c.runIntervals(250);
    ok(c.$('.timer-time').textContent !== pausedText, '2 运行中剩余时间变化仍更新文本');
    ok(mo.takeRecords().length > 0, '2 运行中时间变化产生必要 DOM 更新');
    // 全零：提示且不启动
    c.$('.timer-item [data-act="cancel"]').click(); c.$('#modalRoot [data-act="ok"]').click(); await wait();
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '0';
    c.$('#btnTimerStart').click();
    eq(toastText(c), '请设置计时时长', '2 全零时长提示请设置计时时长');
    eq(c.$$('.timer-item').length, 0, '2 全零不启动计时器');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 心流：时长档位读屏名；查看分析 / 命令面板切换后的焦点落点 */
  {
    const c = createApp('#/focus');
    const b = c.$('#durPresets [data-min="15"]');
    eq(b.textContent, '15', '3 时长预设可见文案仍只显示数字 15');
    eq(b.getAttribute('aria-label'), '15 分钟', '3 时长预设读屏名称带单位「15 分钟」');
    ok(c.$$('#durPresets .chip').every((x) => /\d+ 分钟$/.test(x.getAttribute('aria-label') || '')), '3 8 个时长预设都带分钟单位');
    b.focus(); b.click();
    eq(c.doc.activeElement, b, '3 点 15 分钟档位后焦点仍留在按钮');
    eq(b.getAttribute('aria-pressed'), 'true', '3 档位 aria-pressed 同步为 true');
    c.$('#fOpenAnalytics').focus();
    c.$('#fOpenAnalytics').click();
    await wait();
    ok(c.window.location.hash.indexOf('analytics') >= 0, '3 点查看分析跳到 #/analytics');
    eq(c.doc.activeElement, c.$('.page-title'), '3 整页跳转后焦点落到新页标题');
    eq(c.doc.activeElement.tagName, 'H1', '3 新页焦点不是 body');
    // 命令面板从 body 打开并 Enter 跳转
    c.F.router.navigate('settings');
    if (c.doc.activeElement && c.doc.activeElement.blur) c.doc.activeElement.blur();
    eq(c.doc.activeElement, c.doc.body, '3 设置页空白态焦点在 body');
    c.F.ui.palette();
    const input = c.$('#paletteInput');
    input.value = '分析';
    input.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    input.dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait();
    ok(c.window.location.hash.indexOf('analytics') >= 0, '3 命令面板搜索分析并回车跳转');
    eq(c.doc.activeElement, c.$('.page-title'), '3 命令面板键盘跳转后焦点落到新页标题');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 闹钟：新增保存/删除仅触发一次列表重建 */
  {
    const c = createApp('#/clock/alarm');
    let added = 0;
    const mo = new c.window.MutationObserver((recs) => {
      recs.forEach((r) => r.addedNodes.forEach((n) => { if (n.nodeType === 1 && (n.classList.contains('alarm-item') || (n.querySelector && n.querySelector('.alarm-item')))) added++; }));
    });
    mo.observe(c.$('#alarmList'), { childList: true });
    c.$('#btnAddAlarm').click();
    await wait();
    c.$('#aeSave').click();
    await wait(); await wait();
    eq(c.$$('.alarm-item').length, 1, '4 新增闹钟保存成功');
    eq(added, 1, '4 新增保存只重建闹钟列表一次（不再 store 订阅后再手动重绘）');
    added = 0;
    c.$('.alarm-main[data-id]').click();
    await wait();
    c.$('#aeDelete').click();
    await wait();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait(); await wait();
    eq(c.$$('.alarm-item').length, 0, '4 删除唯一闹钟后列表为空');
    const emptied = c.$('#alarmList .empty-state');
    ok(!!emptied, '4 删除后展示空态');
    eq(added, 0, '4 删除到空列表不会重复插入闹钟卡');
    eq(c.doc.activeElement, c.$('#btnAddAlarm'), '4 删除唯一闹钟后焦点回到添加按钮');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 存储失败：节流 toast 明确告知用户 */
  {
    const c = createApp('#/settings');
    const F = c.F;
    const orig = c.window.Storage.prototype.setItem;
    c.window.Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); };
    try {
      F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 35 }));
      await wait();
      ok(c.$$('#toasts .toast').some((el) => el.textContent.indexOf('本地存储写入失败，刚才的更改可能无法保存') >= 0), '5 存储写入失败弹出明确警告 toast');
      eq(F.storage.failures() >= 1, true, '5 F.storage.failures 计数增加');
      F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 40 }));
      await wait();
      eq(c.$$('#toasts .toast').filter((el) => el.textContent.indexOf('本地存储写入失败') >= 0).length, 1, '5 8 秒内重复失败不刷屏 toast');
      c.advance(9000);
      F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 45 }));
      await wait();
      eq(c.$$('#toasts .toast').filter((el) => el.textContent.indexOf('本地存储写入失败') >= 0).length, 2, '5 超过 8 秒再次失败重新提示');
    } finally {
      c.window.Storage.prototype.setItem = orig;
    }
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 图表：保留原 aria-label，新增读屏摘要描述 */
  {
    const c = createApp('#/analytics', (w) => put(w, 'records', [{ ts: BASE - 600000, mode: 0, minutes: 25, tag: '专注' }]));
    const bars = c.$('#app .bars');
    const heat = c.$('#app .heat-grid');
    eq(bars.getAttribute('aria-label'), '近 7 天心流分钟', '6 柱状图原 aria-label 口径不变');
    eq(heat.getAttribute('aria-label'), '近 84 天心流热力图', '6 热力图原 aria-label 口径不变');
    eq(bars.getAttribute('aria-describedby'), 'barDesc', '6 柱状图 aria-describedby 指向摘要');
    eq(heat.getAttribute('aria-describedby'), 'heatDesc', '6 热力图 aria-describedby 指向摘要');
    const bd = c.$('#barDesc'), hd = c.$('#heatDesc');
    ok(!!bd && bd.classList.contains('sr-only'), '6 柱状图摘要为读屏专用文本');
    ok(!!bd && bd.textContent.indexOf('今天 25 分钟') >= 0 && (bd.textContent.match(/分钟/g) || []).length >= 7, '6 柱状图摘要列出 7 天数值');
    ok(!!hd && hd.classList.contains('sr-only'), '6 热力图摘要为读屏专用文本');
    ok(!!hd && hd.textContent.indexOf('共 1 天有记录') >= 0 && hd.textContent.indexOf('累计 25 分钟') >= 0 && hd.textContent.indexOf('最近 7 天 25 分钟') >= 0, '6 热力图摘要包含活跃天数/累计/近 7 天');
    const baseCss = fs.readFileSync(path.join(ROOT, 'css/base.css'), 'utf8');
    ok(baseCss.indexOf('.sr-only') >= 0, '6 base.css 定义 .sr-only');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 触屏热区统一 ≥44px；底部导航 SVG 图标统一 */
  {
    const pagesCss = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    const tail = pagesCss.slice(Math.max(0, pagesCss.indexOf('@media (pointer: coarse) {')));
    ok(pagesCss.indexOf('.analog.no-second .analog-hand.second { display: none; }') >= 0, '7 pages.css 隐藏 no-second 模式秒针');
    ok(tail.indexOf('.btn, .btn.sm { min-height: 44px; }') >= 0, '7 触屏 .btn/.btn.sm 不小于 44px');
    ok(tail.indexOf('.icon-btn, .world-del, .city-del, .rec-del { width: 44px; height: 44px; }') >= 0, '7 删除/关闭图标触屏 44×44');
    ok(tail.indexOf('.stepper button, .stepper.sm button, .stepper-btn { width: 44px; height: 44px; }') >= 0, '7 设置与心流步进器触屏 44×44');
    ok(tail.indexOf('.seg button, .chip, .tab, .mode-chip, .switch, .palette-item, .city-row { min-height: 44px; }') >= 0, '7 分段/chip/tab/开关/面板项/城市行触屏 ≥44px');
    ok(tail.indexOf('.day-btn { min-width: 44px; height: 44px; }') >= 0, '7 重复日按钮触屏 ≥44px');
    ok(pagesCss.indexOf('@media (pointer: coarse) and (min-width: 620px)') >= 0, '7 宽屏触屏最近记录列宽单独适配');
    const c = createApp('#/focus');
    const links = c.$$('.bottom-link');
    eq(links.length, 5, '7 底部导航 5 项');
    ok(links.every((a) => !!a.querySelector('.bottom-ico svg.ico-svg')), '7 底部导航 5 项都使用统一线性 SVG 图标');
    eq(links.map((a) => a.textContent), ['心流', '时钟', '叶片', '分析', '设置'], '7 底部导航文字不变');
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 8. Service Worker：导航遇到 503/404 回退缓存；200 时更新缓存 */
  {
    const sw = makeSW();
    sw.setMode('503');
    let r = await sw.nav('index.html');
    eq([r.status, r.body], [200, '<html>cached-index</html>'], '8 导航网络 503 时回退缓存 index，而非返回 503 错误页');
    sw.setMode('404');
    r = await sw.nav('index.html');
    eq([r.status, r.body], [200, '<html>cached-index</html>'], '8 导航网络 404 时同样回退缓存');
    sw.setMode('200');
    r = await sw.nav('index.html');
    eq([r.status, r.body], [200, '<html>network-ok</html>'], '8 导航网络 200 正常返回并更新');
    eq(await sw.cachedIndex(), '<html>network-ok</html>', '8 网络 200 页面写入缓存');
    sw.setMode('503');
    r = await sw.nav('index.html?cb=123');
    eq([r.status, r.body], [200, '<html>network-ok</html>'], '8 带查询参数导航回落最近缓存');
    r = await sw.nav('other/deep');
    eq([r.status, r.body], [200, '<html>network-ok</html>'], '8 未精确命中的导航也回落缓存 index.html');
  }

  /* 9. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const config = fs.readFileSync(path.join(ROOT, 'js/data/config.js'), 'utf8');
    ok(/F\.VERSION\s*=\s*'2\.6\.9\.14\.9\.1\.1\.1\.2'/.test(config), '9 config 版本 2.6.9.14.9.1.1.1.2');
    const refs = (HTML.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length;
    eq(refs, 35, '9 index.html 35 处资源版本均为 2.6.9.14.9.1.1.1.2');
    ok(!/\?v=2\.6\.9\.9/.test(HTML), '9 index 无旧版本 2.6.9.9 引用');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(/flowin-v2\.6\.9\.14\.9\.1\.1\.1\.2/.test(sw), '9 sw 缓存版本 2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '9 离线清单版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '9 离线清单 40 个资源');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(/2\.6\.9\.14\.9\.1\.1\.1\.2/.test(readme), '9 README 同步版本号');
  }

  console.log((fail === 0 ? 'PASS ' : 'FAIL ') + 'hourly13: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });