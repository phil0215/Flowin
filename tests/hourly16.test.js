'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #16（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 路由切换焦点兜底：浏览器前进/后退、改 hash、按钮/面板跳转后旧页 DOM 被移除，焦点不再掉 body，而是落到新页 h1（没有则 #app）；顶栏/子页签等仍有效的焦点不被抢
 * 2 路由切换关闭遗留模态框：旧页的闹钟编辑器/确认框/诊断弹层不悬在新页面上；确认框关闭按取消 resolve(false)，关闭后焦点不悬空
 * 3 模态框关闭焦点兜底：触发按钮被隐藏或随列表重绘移除、旧焦点不可用时，焦点落到当前页标题/#app，不回 body
 * 4 设置：安装到桌面提示只能使用一次，按钮隐藏后焦点交给相邻「诊断信息」按钮
 * 5 世界时钟：删除第一张副城市后焦点接住顺位的下一张（不再跳隔一座）；主城不变
 * 6 页面标题语义：心流/叶片时钟补读屏 h1，时钟/设置页标题可编程聚焦；心流状态与心流/设置步进器数值补 polite 实时播报
 * 7 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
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
const BASE = new Date(2026, 11, 24, 10, 0, 0, 0).getTime();
const wait = () => new Promise((r) => setTimeout(r, 0));

function createApp(hash, setup) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors };
  let fakeNow = BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  let seq = 0;
  window.requestAnimationFrame = function () { return ++seq; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function () { return ++seq; };
  window.clearInterval = function () {};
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
  ctx.go = (hash) => { window.location.hash = hash; window.dispatchEvent(new window.HashChangeEvent('hashchange')); };
  return ctx;
}

async function run() {
  /* 1. 路由切换后焦点兜底：丢失才接新页标题，不抢顶栏等仍有效焦点 */
  {
    const c = createApp('#/focus');
    eq(c.doc.activeElement, c.doc.body, '1 首屏加载不强行移动焦点');
    c.$('#btnFlowToggle').focus();
    c.go('#/settings');
    eq(c.window.location.hash, '#/settings', '1 改 hash 到设置');
    eq(c.$('.page-title').textContent, '设置', '1 设置页标题存在');
    eq(c.$('.page-title').getAttribute('tabindex'), '-1', '1 设置页标题可编程聚焦');
    eq(c.doc.activeElement, c.$('.page-title'), '1 旧页内按钮被移除后焦点接到新页标题，不掉 body');
    c.F.router.navigate('clock/timer');
    eq(c.$('.page-title').textContent, '时钟', '1 时钟子页标题为时钟');
    eq(c.doc.activeElement, c.$('.page-title'), '1 跳转时钟子页后焦点接到时钟标题');
    c.F.router.navigate('flip');
    eq(c.doc.activeElement, c.$('#app h1[tabindex="-1"]'), '1 跳转叶片时钟后焦点接到 h1');
    eq(c.doc.activeElement.textContent, '叶片时钟', '1 叶片时钟 h1 文案正确');
    ok(c.doc.activeElement.classList.contains('sr-only'), '1 叶片时钟 h1 为读屏可见的 sr-only');
    c.F.router.navigate('focus');
    eq(c.doc.activeElement, c.$('#app h1[tabindex="-1"]'), '1 跳回心流后焦点接到 h1');
    eq(c.doc.activeElement.textContent, '心流', '1 心流 h1 文案正确');
    c.F.router.navigate('analytics');
    eq(c.doc.activeElement, c.$('.page-title'), '1 跳转分析后仍落到可聚焦页标题');
    eq(c.doc.activeElement.textContent, '专注分析', '1 分析页标题不变');
    // 顶栏导航锚点仍有效时，路由切换不抢焦点
    const nav = c.$('.top-nav [data-nav="settings"]');
    nav.focus();
    c.go('#/settings');
    eq(c.doc.activeElement, nav, '1 顶栏被点击仍聚焦时路由不抢焦点');
    // 跳到主内容链接仍只聚焦 #app，不改路由
    c.F.router.navigate('settings');
    c.$('.skip-link').click();
    eq(c.window.location.hash, '#/settings', '1 跳主内容链接不改路由');
    eq(c.doc.activeElement, c.$('#app'), '1 跳主内容链接仍聚焦 #app');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 路由切换关闭遗留模态框；确认框按取消收口，关闭后焦点不丢 */
  {
    const c = createApp('#/clock/alarm');
    c.$('#btnAddAlarm').click();
    eq(c.F.ui.modalCount(), 1, '2 打开闹钟编辑器后模态框为 1');
    ok(!!c.$('#alarmForm'), '2 闹钟编辑器表单存在');
    c.go('#/settings');
    eq(c.F.ui.modalCount(), 0, '2 切路由后遗留编辑器被关闭');
    eq(c.$('#alarmForm'), null, '2 设置页上不再悬着旧页闹钟表单');
    eq(c.$('.page-title').textContent, '设置', '2 新页正常渲染');
    eq(c.doc.activeElement, c.$('.page-title'), '2 关闭弹层并清旧页后焦点落到新页标题');
    let resolved = 'pending';
    c.F.ui.confirm({ title: '确认切走', body: '切路由应等同取消' }).then(function (v) { resolved = v; });
    eq(c.F.ui.modalCount(), 1, '2 确认框已打开');
    c.go('#/focus');
    await wait();
    eq(resolved, false, '2 路由切走时确认框按取消 resolve(false)');
    eq(c.F.ui.modalCount(), 0, '2 路由切走后确认框关闭');
    eq(c.doc.activeElement, c.$('#app h1[tabindex="-1"]'), '2 确认框关闭后焦点落到心流标题');
    eq(c.doc.activeElement.textContent, '心流', '2 心流标题文案正确');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 模态框关闭焦点兜底：触发按钮随后台更新被移除 / 触发按钮隐藏 */
  {
    const c = createApp('#/analytics');
    c.F.store.set('records', [
      { ts: BASE - 60000, mode: 0, minutes: 25, tag: '专注' },
      { ts: BASE - 120000, mode: 0, minutes: 10, tag: '专注' }
    ]);
    const del = c.$('.rec-del');
    del.focus(); del.click();
    eq(c.F.ui.modalCount(), 1, '3 点删除打开确认框');
    // 确认框还开着时后台完成一次心流/记录变化 → 分析页重绘，旧删除按钮被移除
    c.F.store.set('records', c.F.store.get('records').concat([{ ts: BASE - 180000, mode: 2, minutes: 5, tag: '休息' }]));
    ok(!c.doc.contains(del), '3 后台记录更新后旧删除按钮已被重绘移除');
    c.$('#modalRoot [data-act="cancel"]').click();
    eq(c.F.ui.modalCount(), 0, '3 取消删除关闭确认框');
    eq(c.doc.activeElement, c.$('.page-title'), '3 触发按钮失效时取消后焦点落到页标题而非 body');
    eq(c.doc.activeElement.textContent, '专注分析', '3 焦点的确是分析页标题');
    eq(c.F.store.get('records').length, 3, '3 取消未删除记录');
    const c2 = createApp('#/settings');
    const hiddenFile = c2.$('#importFile');
    hiddenFile.focus();
    eq(c2.doc.activeElement, hiddenFile, '3 测试准备：隐藏文件输入先持有焦点');
    c2.F.ui.confirm({ title: '导入备份', body: 'x' });
    c2.$('#modalRoot [data-act="cancel"]').click();
    await wait();
    eq(c2.F.ui.modalCount(), 0, '3 取消导入确认框关闭');
    eq(c2.doc.activeElement, c2.$('.page-title'), '3 触发元素是隐藏文件框时关闭后落到设置标题');
    eq(c2.doc.activeElement.textContent, '设置', '3 焦点的确是设置页标题');
    eq(c.pageErrors.concat(c2.pageErrors).length, 0, '3 无页面错误 ' + c.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 4. 设置页安装按钮使用一次后隐藏，焦点交给诊断信息按钮 */
  {
    const c = createApp('#/settings');
    let prompted = 0;
    c.F.app.installPrompt = { prompt: function () { prompted++; }, userChoice: Promise.resolve({ outcome: 'dismissed' }) };
    c.F.bus.emit('install:available', true);
    const btn = c.$('#btnInstall');
    eq(btn.classList.contains('hidden'), false, '4 有安装提示时安装按钮可见');
    btn.focus();
    btn.click();
    await wait();
    eq(prompted, 1, '4 点击后调用一次安装提示');
    eq(c.F.app.installPrompt, null, '4 安装提示用后清空，不能复用');
    ok(btn.classList.contains('hidden'), '4 安装按钮随后隐藏');
    eq(c.doc.activeElement, c.$('#btnDiagnostics'), '4 焦点交给相邻诊断信息按钮而非隐藏在按钮上的焦点');
    eq(c.F.ui.modalCount(), 0, '4 未误解锁/弹出残留弹层');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 世界时钟：删第一张副城市后焦点接住顺位下一张，不跳隔一座 */
  {
    const c = createApp('#/clock/world');
    c.F.store.set('cities', [
      { id: 1, name: '北京', region: '中国', offset: 8, tzName: 'Asia/Shanghai', pinyin: 'beijing' },
      { id: 2, name: '伦敦', region: '英国', offset: 0, tzName: 'Europe/London', pinyin: 'london' },
      { id: 3, name: '巴黎', region: '法国', offset: 1, tzName: 'Europe/Paris', pinyin: 'paris' },
      { id: 4, name: '东京', region: '日本', offset: 9, tzName: 'Asia/Tokyo', pinyin: 'tokyo' }
    ]);
    c.F.store.set('mainCityId', 1);
    eq(c.$$('.city-card').length, 3, '5 四座城市时列表显示三张副城市卡');
    c.$('.city-card[data-cid="2"] .city-del').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(c.F.store.get('mainCityId'), 1, '5 删除副城市后主城仍是北京');
    eq(c.F.store.get('cities').map(function (x) { return x.name; }), ['北京', '巴黎', '东京'], '5 伦敦已删除');
    eq(c.doc.activeElement, c.$('.city-card[data-cid="3"] .city-main-btn'), '5 删首张副城市后焦点接住顺位的巴黎，不再跳到东京');
    ok(c.doc.activeElement !== c.$('.city-card[data-cid="4"] .city-main-btn'), '5 焦点不跳过紧邻的巴黎');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 标题语义与状态/步进器实时播报 */
  {
    const c = createApp('#/focus');
    const h = c.$('#app h1[tabindex="-1"]');
    ok(!!h && h.textContent === '心流' && h.classList.contains('sr-only'), '6 心流页有读屏 h1「心流」并可聚焦');
    const dv = c.$('#durVal'), st = c.$('#flowStatus');
    eq(dv.getAttribute('aria-live'), 'polite', '6 心流时长值 polite 实时播报');
    eq(dv.getAttribute('aria-atomic'), 'true', '6 心流时长值整段播报');
    eq(st.getAttribute('aria-live'), 'polite', '6 心流状态 polite 实时播报');
    const plus = c.$('#durPlus'); plus.focus(); plus.click();
    eq(dv.textContent, '26 分钟', '6 点增加时长后读屏数值文本同步为 26 分钟');
    eq(c.doc.activeElement, plus, '6 步进后焦点仍留在增加时长按钮');
    c.$('#btnFlowToggle').click();
    ok(/专注中/.test(st.textContent), '6 开始心流后状态文本更新为专注中');
    eq(st.getAttribute('aria-atomic'), 'true', '6 心流状态整段播报');
    const c2 = createApp('#/flip');
    const fh = c2.$('#app h1[tabindex="-1"]');
    ok(!!fh && fh.textContent === '叶片时钟' && fh.classList.contains('sr-only'), '6 叶片时钟页有读屏 h1「叶片时钟」');
    const c3 = createApp('#/settings');
    eq(c3.$('.page-title').textContent, '设置', '6 设置页标题文案不变');
    eq(c3.$('.page-title').getAttribute('tabindex'), '-1', '6 设置标题可编程聚焦');
    const vals = c3.$$('.stepper-val');
    ok(vals.length === 4 && vals.every(function (x) { return x.getAttribute('aria-live') === 'polite' && x.getAttribute('aria-atomic') === 'true'; }), '6 设置页四个步进器数值均 polite 实时播报');
    const wrap = c3.$('.stepper[data-step="focusMin"]');
    const p = wrap.querySelector('[data-delta="1"]');
    p.focus(); p.click();
    eq(wrap.querySelector('.stepper-val').textContent, '26 分钟', '6 设置页点增加默认专注时长后数值 26 分钟');
    eq(c3.doc.activeElement, p, '6 设置步进后焦点仍留在原按钮');
    eq(c.pageErrors.concat(c2.pageErrors, c3.pageErrors).length, 0, '6 无页面错误 ' + c.pageErrors.concat(c2.pageErrors, c3.pageErrors).join('|'));
  }

  /* 7. 版本与资源清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '7 F.VERSION 为 2.6.9.14.9.1.1.1.2');
    ok(c.F.VERSION !== '2.6.9.12', '7 旧版号 2.6.9.12 已替换，不会被 .1 前缀误匹配');
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    eq((idx.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length, 35, '7 index.html 35 处引用 2.6.9.14.9.1.1.1.2');
    eq(idx.indexOf('?v=2.6.9.12') >= 0, false, '7 index.html 无 2.6.9.12 旧引用');
    eq(idx.indexOf('src="js/data/config.js?v=2.6.9.14.9.1.1.1.2"') >= 0, true, '7 config.js 查询串已更新');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0 || sw.indexOf("CACHE_VERSION='flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '7 sw.js 缓存版本为 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '7 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '7 离线清单 40 个资源');
    ok(man.assets.indexOf('tests/hourly16.test.js') < 0, '7 离线清单不包含测试文件');
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('PASS hourly16: ' + pass + ' passed' + (fail ? ', ' + fail + ' failed' : ''));
  if (fail) process.exitCode = 1;
}
run().catch(function (e) { console.error(e); process.exitCode = 1; });