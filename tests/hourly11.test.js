'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #11（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 心流：点击/键盘激活模式页签后焦点跟随新页签；rAF 每帧不再无条件重写时间/状态文本
 * 2 世界时钟：删除副城市不再把焦点强行拽到主城卡；删最后一座城市落到添加按钮；添加城市后焦点落到新城市；
 *   搜索框补 aria-label；对已添加城市回车给出「已添加过」提示；500ms 刷新文本没变不写 DOM
 * 3 设置：没有心流记录时禁用「清空心流记录」；清空后焦点交给导出备份按钮，不悬空
 * 4 叶片时钟：全屏请求被拒/退出失败有 toast，不再静默吞错；全屏与常亮按钮同步 aria-pressed
 * 5 闹钟/计时器响铃 alertdialog 补 aria-describedby，读屏能读到响铃内容与时长
 * 6 闹钟保存/删除后焦点接回对应编辑区（或下一个闹钟/添加按钮），不再因列表重绘掉回 body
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function toastText(c) { const els = c.$$('#toasts .toast'); return els.length ? els[els.length - 1].textContent : ''; }

function createApp(hash, setup, afterBoot) {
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
  ctx.flushFrame = () => { const cbs = Array.from(ctx.rafs.values()); ctx.rafs.clear(); for (const cb of cbs) { try { cb(fakeNow); } catch (e) { pageErrors.push('raf: ' + e.message); } } };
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
  ctx.key = (k, target, extra) => {
    const e = new window.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, extra || {}));
    (target || ctx.doc.body).dispatchEvent(e);
    return e;
  };
  if (typeof afterBoot === 'function') afterBoot(ctx);
  return ctx;
}

async function run() {
  /* 1. 心流：激活页签后焦点跟随；rAF 不空写文本 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const t1 = c.$('#focusModes [data-mode="1"]');
    t1.focus();
    t1.click();
    eq(F.pages.focus._rt.mode, 1, '1 点击首页签切到深呼吸');
    eq(c.doc.activeElement, c.$('#focusModes [data-mode="1"]'), '1 点击激活后焦点仍在新页签，不落回 body');
    ok(!!c.doc.activeElement && c.doc.activeElement.id === 'focusMode-1', '1 新页签 id 正确');
    c.flushFrame();
    const timeNode = c.$('#flowTime').firstChild;
    const statusNode = c.$('#flowStatus').firstChild;
    c.flushFrame(); c.flushFrame();
    eq(c.$('#flowTime').firstChild, timeNode, '1 时间文案未变时 rAF 不重建文本节点');
    eq(c.$('#flowStatus').firstChild, statusNode, '1 状态文案未变时 rAF 不重建文本节点');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 世界时钟：删除副城市 / 删空 / 添加城市焦点；搜索框 aria-label；重复回车提示；文本缓存 */
  {
    const c = createApp('#/clock/world');
    const F = c.F;
    eq(F.store.get('cities').length, 3, '2 默认 3 座城市');
    // 删除副城市伦敦（id=2）：焦点落到邻近副城市巴黎（id=3），而不是主城 hero，也不改主城
    c.$('.city-card[data-cid="2"] .city-del').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('mainCityId'), 1, '2 删副城市后主城仍是北京');
    ok(!c.$('.world-hero') || c.doc.activeElement !== c.$('.world-hero'), '2 删副城市不再把焦点强行拽到主城卡');
    eq(c.doc.activeElement && c.doc.activeElement.className, 'city-main-btn', '2 删副城市后焦点落在剩余城市卡按钮');
    eq(c.doc.activeElement && c.doc.activeElement.closest('.city-card').getAttribute('data-cid'), '3', '2 焦点落到邻近的巴黎卡');

    // 搜索框可访问名称
    c.$('#btnAddCity').click();
    eq(c.$('#citySearch').getAttribute('aria-label'), '搜索城市', '2 搜索框有 aria-label');
    c.$('#citySearch').value = '东京';
    c.$('#citySearch').dispatchEvent(new c.window.Event('input', { bubbles: true }));
    const row = c.$('#cityResults .city-row:not(.added)');
    ok(!!row, '2 搜索东京有未添加结果');
    row.click();
    await wait();
    eq(c.$('#citySearch'), null, '2 添加后弹层关闭');
    const addedCity = F.store.get('cities').filter((x) => x.name === '东京')[0];
    ok(!!addedCity, '2 东京已添加');
    eq(c.doc.activeElement && c.doc.activeElement.className, 'city-main-btn', '2 添加城市后焦点落到新城市卡按钮');
    eq(c.doc.activeElement && c.doc.activeElement.closest('.city-card').getAttribute('data-cid'), String(addedCity.id), '2 焦点城市 id 与新城市一致');

    // 再次对已添加城市回车：给提示但不重复添加、不关弹层
    c.$('#btnAddCity').click();
    c.$('#citySearch').value = '东京';
    c.$('#citySearch').dispatchEvent(new c.window.Event('input', { bubbles: true }));
    c.key('Enter', c.$('#citySearch'));
    await wait();
    eq(toastText(c), '已添加过 东京', '2 已添加城市回车给出提示');
    ok(!!c.$('#citySearch'), '2 已添加城市回车不关弹层');
    c.$('#modalRoot .modal-close').click();

    // 刷新文本缓存：设置不变时连续 updateClocks 不重建文本节点
    const dig = c.$('.city-card .city-digital');
    const node = dig.firstChild;
    c.F.pages.world._updateClocks();
    c.F.pages.world._updateClocks();
    eq(dig.firstChild, node, '2 500ms 刷新文本未变时不重建 DOM 文本节点');

    // 删到空列表：最后一座城市删除后焦点落到空态「添加城市」按钮
    const left = F.store.get('cities').slice();
    left.forEach((city) => c.F.pages.world._deleteCity(city.id));
    eq(F.store.get('cities').length, 0, '2 城市已全部删除');
    ok(!!c.$('.empty-state [data-act="add-city"]'), '2 空态有添加城市按钮');
    eq(c.doc.activeElement, c.$('.empty-state [data-act="add-city"]'), '2 删空后焦点落在空态添加城市按钮');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 设置：无记录禁用清空；清空后焦点交给导出备份 */
  {
    const c = createApp('#/settings');
    const F = c.F;
    const btn = c.$('#btnClearRecords');
    eq(btn.disabled, true, '3 0 条记录时清空按钮禁用');
    btn.click();
    eq(F.ui.modalCount(), 0, '3 禁用状态点击不弹确认框');
    F.store.set('records', [{ ts: BASE - 60000, mode: 0, minutes: 25, tag: '专注' }]);
    eq(btn.disabled, false, '3 有记录后清空按钮启用');
    btn.click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('records').length, 0, '3 记录已清空');
    eq(btn.disabled, true, '3 清空后按钮回到禁用');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'btnExport', '3 清空后焦点交给导出备份按钮');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 叶片时钟：全屏失败提示 + aria-pressed 同步 */
  {
    const c = createApp('#/flip', function (w) {
      w.document.documentElement.requestFullscreen = function () { return Promise.reject(new Error('denied')); };
    });
    eq(c.$('#flipFullscreen').getAttribute('aria-pressed'), 'false', '4 全屏按钮初始 aria-pressed=false');
    c.$('#flipFullscreen').click();
    await wait();
    eq(toastText(c), '无法进入全屏，请检查浏览器权限', '4 全屏被拒有明确 toast');
    eq(c.$('#flipFullscreen').getAttribute('aria-pressed'), 'false', '4 全屏失败后 aria-pressed 仍为 false');
    eq(c.pageErrors.length, 0, '4a 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp('#/flip', function (w) {
      let fsEl = null;
      Object.defineProperty(w.document, 'fullscreenElement', { configurable: true, get: function () { return fsEl; } });
      w.document.documentElement.requestFullscreen = function () { fsEl = w.document.documentElement; return Promise.resolve(); };
      w.document.exitFullscreen = function () { fsEl = null; return Promise.resolve(); };
    });
    c.$('#flipFullscreen').click();
    await wait();
    eq(c.$('#flipFullscreen').textContent, '退出全屏', '4b 全屏成功后按钮改为退出全屏');
    eq(c.$('#flipFullscreen').getAttribute('aria-pressed'), 'true', '4b 全屏成功后 aria-pressed=true');
    c.$('#flipFullscreen').click();
    await wait();
    eq(c.$('#flipFullscreen').textContent, '全屏', '4b 退出全屏后按钮文案恢复');
    eq(c.$('#flipFullscreen').getAttribute('aria-pressed'), 'false', '4b 退出全屏后 aria-pressed=false');
    eq(c.pageErrors.length, 0, '4b 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 响铃浮层：alertdialog 有 aria-describedby 指向具体内容 */
  {
    const c = createApp(null, function (w) {
      w.localStorage.setItem('flowin.v2.timerRing', JSON.stringify({ ringing: { id: 7, totalSec: 125 }, pending: [], savedAt: BASE }));
    });
    const screen = c.$('#timerRingOverlay .ring-screen');
    ok(!!screen, '5 计时器响铃浮层存在');
    eq(screen.getAttribute('aria-describedby'), 'timerRingLabel', '5 计时器 alertdialog 关联描述');
    eq(c.$('#timerRingLabel') && c.$('#timerRingLabel').textContent, '2 分钟 5 秒', '5 描述节点写清计时时长');
    c.$('#timerRingStop').click();
    await wait();
    eq(c.pageErrors.length, 0, '5a 无页面错误 ' + c.pageErrors.join('|'));
  }
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    const alarm = { id: 61, hour: 7, minute: 30, enabled: true, missed: false, repeatMode: 1, repeatDays: [], label: '晨跑', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' };
    F.pages.alarm._test.startRinging(alarm, 3, 0);
    const screen = c.$('#alarmRingOverlay .ring-screen');
    ok(!!screen, '5 闹钟响铃浮层存在');
    eq(screen.getAttribute('aria-describedby'), 'ringLabel ringDate', '5 闹钟 alertdialog 关联标签与日期');
    ok((c.$('#ringLabel') && c.$('#ringLabel').textContent || '').indexOf('晨跑') >= 0, '5 #ringLabel 包含闹钟标签');
    ok(!!c.$('#ringDate'), '5 #ringDate 存在');
    F.pages.alarm._test.reset();
    await wait();
    eq(c.pageErrors.length, 0, '5b 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 闹钟：保存/删除后焦点接回列表或添加按钮 */
  {
    const list = [
      { id: 71, hour: 6, minute: 30, enabled: true, missed: false, repeatMode: 1, repeatDays: [], label: '早起', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' },
      { id: 72, hour: 7, minute: 0, enabled: true, missed: false, repeatMode: 1, repeatDays: [], label: '出门', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }
    ];
    const c = createApp('#/clock/alarm', function (w) { w.localStorage.setItem('flowin.v2.alarms', JSON.stringify(list)); });
    const F = c.F;
    const main = c.$('.alarm-main[data-id="71"]');
    main.focus();
    c.key('Enter', main);
    c.$('#aeTime').value = '06:45';
    c.$('#aeSave').click();
    await wait();
    eq(F.store.get('alarms').filter((x) => x.id === 71)[0].hour, 6, '6 编辑保存生效');
    eq(c.doc.activeElement && c.doc.activeElement.className, 'alarm-main', '6 保存后焦点回到闹钟编辑区');
    eq(c.doc.activeElement && c.doc.activeElement.getAttribute('data-id'), '71', '6 保存后焦点回到被编辑的闹钟');
    eq(c.doc.activeElement && c.doc.activeElement.getAttribute('aria-label'), '编辑闹钟 06:45', '6 新时间同步到可访问名称');

    // 删除 71 → 焦点落到剩余的第一个/邻近闹钟 72
    c.$('.alarm-main[data-id="71"]').focus();
    c.key('Enter', c.$('.alarm-main[data-id="71"]'));
    c.$('#aeDelete').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('alarms').length, 1, '6 删除后剩 1 个闹钟');
    eq(c.doc.activeElement && c.doc.activeElement.getAttribute('data-id'), '72', '6 删除后焦点落到剩余闹钟编辑区');

    // 新增闹钟 → 焦点落到新闹钟
    c.$('#btnAddAlarm').click();
    c.$('#aeTime').value = '09:15';
    c.$('#aeSave').click();
    await wait();
    const added = F.store.get('alarms').filter((x) => x.hour === 9 && x.minute === 15)[0];
    ok(!!added, '6 新闹钟已添加');
    eq(c.doc.activeElement && c.doc.activeElement.getAttribute('data-id'), String(added.id), '6 新增保存后焦点落到新闹钟编辑区');

    // 删光后 → 焦点落到添加闹钟按钮
    c.$('.alarm-main[data-id="72"]').focus();
    c.key('Enter', c.$('.alarm-main[data-id="72"]'));
    c.$('#aeDelete').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    c.$('.alarm-main[data-id="' + added.id + '"]').focus();
    c.key('Enter', c.$('.alarm-main[data-id="' + added.id + '"]'));
    c.$('#aeDelete').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('alarms').length, 0, '6 闹钟已清空');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'btnAddAlarm', '6 删光后焦点落到添加闹钟按钮');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 版本与资源清单一致 */
  {
    const F = createApp('#/focus').F;
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '7 F.VERSION=2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('js/app.js?v=2.6.9.14.9.1.1.1.2') >= 0, '7 index 资源带 v2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '7 sw 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '7 离线清单版本 2.6.9.14.9.1.1.1.2');
  }

  console.log((fail ? 'FAIL' : 'PASS') + ' hourly11: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });