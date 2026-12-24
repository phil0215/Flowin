'use strict';
/* 随心流 Flowin v2 · 每小时验收整改 #9（网页端 v2.6.9.14.9.1.1.1.2，基于 v2.6.9.14.9.1.1.1.2）
 * 覆盖：
 *  1 响铃全屏浮层（z-index 800）盖在模态框（z-index 200）之上时，Tab 焦点陷阱与 Esc 先作用于浮层
 *  2 闹钟稍后提醒再次响铃：大时钟显示实际再响时刻、标签标注「稍后提醒」，快照刷新后仍保留
 *  3 时钟四子页标签页 ARIA 关联 + 左右方向键 / Home / End 切换并保持焦点
 *  4 设置：每日目标步进按 15 分钟档位对齐；「提示音与环境音」文案与实际行为一致；离线缓存 pending 状态文案
 *  5 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/hourly9.test.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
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
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/', pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  let fakeNow = startNow || BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function () { return 1; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function () { return 1; };
  window.clearInterval = function () {};
  if (hash) window.location.hash = hash;
  if (typeof preload === 'function') preload(window);
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) { try { F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  const ctx = { dom, window, pageErrors, F, doc: window.document };
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  ctx.$$ = (sel) => Array.from(ctx.doc.querySelectorAll(sel));
  ctx.click = (sel) => { const el = ctx.$(sel); if (!el) throw new Error('missing ' + sel); el.click(); };
  ctx.setNow = (ts) => { fakeNow = ts; };
  ctx.key = (key, target, opts) => {
    const ev = new window.KeyboardEvent('keydown', Object.assign({ key: key, bubbles: true, cancelable: true }, opts || {}));
    (target || ctx.doc.body).dispatchEvent(ev);
    return ev;
  };
  return ctx;
}
function put(w, key, val) { w.localStorage.setItem('flowin.v2.' + key, typeof val === 'string' ? val : JSON.stringify(val)); }
function alarm(o) {
  return Object.assign({
    id: 1, hour: 10, minute: 0, enabled: true, missed: false, repeatMode: 0, repeatDays: [],
    label: '起床', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-23'
  }, o || {});
}

async function run() {
  /* 1. 响铃浮层优先于底层模态框：Tab 聚焦陷阱、Esc 停止顺序 */
  {
    const c = createApp(null, '#/settings');
    const F = c.F;
    c.click('#btnClearAll');
    eq(F.ui.modalCount(), 1, '1 设置页清空全部打开确认模态框');
    const overlayEl = F.ui.overlay('probeOverlay',
      '<div class="ring-screen"><button type="button" class="btn primary" id="probeStop">停止</button></div>',
      function (el, close) { el.querySelector('#probeStop').addEventListener('click', close); });
    ok(!!overlayEl && !!c.$('#probeOverlay'), '1 全屏浮层覆盖在模态框上');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'probeStop', '1 浮层主按钮自动聚焦');
    // 修复前：modals.length 优先 → Tab 把焦点抢到被遮住的模态框按钮上
    c.key('Tab', c.doc.body);
    eq(c.doc.activeElement && c.doc.activeElement.id, 'probeStop', '1 Tab 焦点留在最上层浮层内');
    c.key('Tab', c.doc.body, { shiftKey: true });
    eq(c.doc.activeElement && c.doc.activeElement.id, 'probeStop', '1 Shift+Tab 焦点也留在最上层浮层内');
    // 修复前：Escape 先关闭底层模态框，响铃浮层继续挂着
    c.key('Escape', c.doc.body);
    ok(!c.$('#probeOverlay'), '1 Esc 先关闭最上层浮层');
    eq(F.ui.modalCount(), 1, '1 底层确认模态框保留未被误关');
    c.key('Escape', c.doc.body);
    eq(F.ui.modalCount(), 0, '1 再按 Esc 才关闭底层模态框');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 闹钟稍后提醒再次响铃：钟面/标签显示实际再响时刻，快照保存并在刷新后恢复 */
  {
    const c = createApp((w) => { w.location.hash = '#/clock/alarm'; put(w, 'alarms', [alarm()]); });
    const F = c.F, AT = F.pages.alarm._test;
    AT.reset();
    F.store.set('snooze', []);
    AT.checkAlarms(new Date(BASE));
    ok(!!c.$('#alarmRingOverlay'), '2 10:00 闹钟响起');
    eq(c.$('.ring-clock').textContent, '10:00', '2 起响时钟面 10:00');
    c.click('#ringSnooze');
    eq(F.store.get('snooze').length, 1, '2 稍后提醒入队');
    const due = BASE + 10 * 60000;
    c.setNow(due);
    AT.checkAlarms(new Date(due));
    ok(!!c.$('#alarmRingOverlay') && !!AT.ringing(), '2 10:10 稍后提醒再次响铃');
    eq(c.$('.ring-clock').textContent, '10:10', '2 再响时钟面显示实际 10:10，不是原定 10:00');
    ok(c.$('.ring-label').textContent.indexOf('起床') >= 0, '2 标签保留闹钟名「起床」');
    ok(c.$('.ring-label').textContent.indexOf('稍后提醒') >= 0, '2 标签标明「稍后提醒」');
    const snap = JSON.parse(c.window.localStorage.getItem('flowin.v2.alarmRing'));
    ok(snap && snap.ringing && snap.ringing.snoozeAt === due, '2 响铃快照记录稍后提醒时刻');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const due = BASE + 10 * 60000;
    const c = createApp((w) => {
      w.location.hash = '#/clock/alarm';
      put(w, 'alarms', [alarm()]);
      put(w, 'alarmRing', { ringing: { alarmId: 1, left: 2, snoozeAt: due }, pending: [], savedAt: due });
    }, null, due + 1000);
    ok(!!c.$('#alarmRingOverlay'), '2b 刷新后从快照恢复稍后提醒响铃浮层');
    eq(c.$('.ring-clock').textContent, '10:10', '2b 恢复后钟面仍是稍后提醒时刻 10:10');
    ok(c.$('.ring-label').textContent.indexOf('稍后提醒') >= 0, '2b 恢复后标签仍标明稍后提醒');
    c.click('#ringStop');
    ok(!c.$('#alarmRingOverlay'), '2b 停止后浮层关闭');
    eq(c.pageErrors.length, 0, '2b 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 时钟四子页标签页 ARIA 与方向键 / Home / End 键盘切换 */
  {
    const c = createApp(null, '#/clock/alarm');
    const F = c.F;
    const tabs = c.$$('.tabs [role="tab"]');
    eq(tabs.length, 4, '3 时钟四个角色为 tab 的按钮');
    eq(tabs[0].id, 'clockTab-alarm', '3 激活标签有 id');
    eq(tabs[0].getAttribute('aria-controls'), 'clockHost', '3 标签 aria-controls 指向面板');
    eq(tabs[0].getAttribute('tabindex'), '0', '3 激活标签可 Tab 聚焦');
    eq(tabs[1].getAttribute('tabindex'), '-1', '3 未激活标签 roving tabindex=-1');
    eq(c.$('#clockHost').getAttribute('role'), 'tabpanel', '3 子页容器 role=tabpanel');
    eq(c.$('#clockHost').getAttribute('aria-labelledby'), 'clockTab-alarm', '3 面板 aria-labelledby 指向当前标签');
    tabs[0].focus();
    c.key('ArrowRight', tabs[0]);
    eq(F.router.current() && F.router.current().params.tab, 'world', '3 右方向键切到世界时钟');
    eq(c.doc.activeElement && c.doc.activeElement.getAttribute('data-tab'), 'world', '3 切换后焦点留在世界时钟标签');
    eq(c.$('#clockHost').getAttribute('aria-labelledby'), 'clockTab-world', '3 面板 aria-labelledby 跟随更新');
    c.key('End', c.doc.activeElement);
    eq(F.router.current().params.tab, 'timer', '3 End 跳到最后一个标签计时器');
    eq(c.doc.activeElement && c.doc.activeElement.getAttribute('data-tab'), 'timer', '3 End 后焦点在计时器标签');
    c.key('ArrowRight', c.doc.activeElement);
    eq(F.router.current().params.tab, 'alarm', '3 末标签右方向键循环回闹钟');
    c.key('ArrowLeft', c.doc.activeElement);
    eq(F.router.current().params.tab, 'timer', '3 首标签左方向键循环到计时器');
    c.key('Home', c.doc.activeElement);
    eq(F.router.current().params.tab, 'alarm', '3 Home 回到第一个标签闹钟');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 设置：每日目标档位对齐、声音文案、离线缓存注册中文案 */
  {
    const c = createApp((w) => { w.location.hash = '#/settings'; put(w, 'settings', { dailyGoal: 17 }); });
    const F = c.F;
    eq(F.store.get('settings').dailyGoal, 17, '4 预置非整档每日目标 17');
    c.click('[data-step="dailyGoal"] button[data-delta="1"]');
    eq(F.store.get('settings').dailyGoal, 30, '4 17 点 + 对齐到 30 分钟档');
    eq(c.$('[data-val-for="dailyGoal"]').textContent, '30 分钟', '4 每日目标显示同步 30 分钟');
    c.click('[data-step="dailyGoal"] button[data-delta="-1"]');
    eq(F.store.get('settings').dailyGoal, 15, '4 30 点 - 回到 15 分钟档');
    const labels = c.$$('.set-label').map((e) => e.textContent);
    ok(labels.indexOf('提示音与环境音') >= 0, '4 开关文案为「提示音与环境音」');
    ok(labels.indexOf('完成提示音') < 0, '4 不再用只提完成提示音的旧文案');
    eq(c.$('input[data-bool="soundEnabled"]').getAttribute('aria-label'), '提示音与环境音', '4 开关 aria-label 同步新文案');
    F.app.swState = 'pending';
    F.bus.emit('sw:state', 'pending');
    eq(c.$('#swStatus').textContent, '离线缓存：注册中…', '4 pending 显示注册中而非未启用');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp(null, '#/settings');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '5 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.6.9.2') < 0, '5 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(SW.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '5 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(MANIFEST.version, '2.6.9.14.9.1.1.1.2', '5 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n每小时吐槽整改 #9（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });
