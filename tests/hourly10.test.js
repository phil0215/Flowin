'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #10（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 心流模式栏补齐 WAI-ARIA 页签语义与键盘导航（roving tabindex / 方向键循环 / Home End / 焦点跟随 / 有进度仍走确认）
 * 2 闹钟列表不再让 role=button 包住开关 checkbox；编辑区与开关各自可聚焦，开关上的空格不误触编辑
 * 3 世界时钟设为主城/删除主城后焦点接到新的主城卡，不再掉回 body
 * 4 分析页只有存在可见心流记录时才显示「清空全部」，未来脏记录不再造成“说没有记录却有清空按钮”
 * 5 设置页隐藏导入文件输入补充 accessible name
 * 6 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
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
  ctx.flushFrame = () => { const cbs = Array.from(ctx.rafs.values()); ctx.rafs.clear(); for (const cb of cbs) { try { cb(fakeNow); } catch (e) { pageErrors.push('raf: ' + e.message); } } };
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
  return ctx;
}

async function run() {
  /* 1. 心流模式页签：ARIA 关联 + roving tabindex + 方向键/Home/End + 有进度确认 + 焦点跟随 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const tabs = c.$$('#focusModes [role="tab"]');
    eq(tabs.length, 6, '1 六个模式页签');
    eq(tabs[0].id, 'focusMode-0', '1 页签有稳定 id');
    eq(tabs.map((t) => t.getAttribute('aria-controls')).join(','), 'focusStage,focusStage,focusStage,focusStage,focusStage,focusStage', '1 每个页签 aria-controls 指向心流面板');
    eq(tabs.map((t) => t.getAttribute('tabindex')).join(','), '0,-1,-1,-1,-1,-1', '1 roving tabindex：仅当前模式可 Tab 聚焦');
    const stage = c.$('#focusStage');
    eq(stage && stage.getAttribute('role'), 'tabpanel', '1 心流舞台 role=tabpanel');
    eq(stage && stage.getAttribute('aria-labelledby'), 'focusMode-0', '1 舞台 aria-labelledby 指向当前页签');

    const t0 = c.$('#focusModes [data-mode="0"]');
    t0.focus();
    c.key('ArrowRight', t0);
    eq(F.pages.focus._rt.mode, 1, '1 ArrowRight 切到深呼吸');
    eq(c.doc.activeElement, c.$('#focusModes [data-mode="1"]'), '1 切换后焦点落在新激活页签');
    eq(c.$('#focusModes [data-mode="1"]').getAttribute('tabindex'), '0', '1 新页签 tabindex=0');
    eq(c.$('#focusModes [data-mode="0"]').getAttribute('tabindex'), '-1', '1 旧页签 tabindex=-1');
    eq(c.$('#focusStage').getAttribute('aria-labelledby'), 'focusMode-1', '1 舞台 aria-labelledby 跟随');
    ok(!c.$('#panelRhythm').classList.contains('hidden'), '1 深呼吸显示呼吸节奏面板');
    ok(c.$('#panelDuration').classList.contains('hidden'), '1 深呼吸隐藏时长面板');

    c.key('ArrowLeft', c.doc.activeElement);
    eq(F.pages.focus._rt.mode, 0, '1 ArrowLeft 回专注');
    eq(c.doc.activeElement, c.$('#focusModes [data-mode="0"]'), '1 左移后焦点回专注页签');
    c.key('End', c.doc.activeElement);
    eq(F.pages.focus._rt.mode, 5, '1 End 到情绪模式');
    eq(c.doc.activeElement, c.$('#focusModes [data-mode="5"]'), '1 End 后焦点在情绪页签');
    ok(!c.$('#panelMood').classList.contains('hidden'), '1 情绪模式显示情绪面板');
    c.key('Home', c.doc.activeElement);
    eq(F.pages.focus._rt.mode, 0, '1 Home 回专注模式');
    eq(c.doc.activeElement, c.$('#focusModes [data-mode="0"]'), '1 Home 后焦点在专注页签');

    // 运行中方向键切模式必须先弹确认；取消焦点回当前页签，确认后焦点落到新模式页签
    c.$('#btnFlowToggle').click();
    ok(F.pages.focus._rt.running === true, '1 开始专注');
    const cur = c.$('#focusModes [data-mode="0"]');
    cur.focus();
    c.key('ArrowRight', cur);
    eq(F.ui.modalCount(), 1, '1 运行中方向键切模式弹确认');
    eq(F.pages.focus._rt.mode, 0, '1 确认前模式不变');
    eq(F.pages.focus._rt.running, true, '1 确认前仍在运行');
    c.$('#modalRoot [data-act="cancel"]').click();
    await wait();
    eq(F.pages.focus._rt.mode, 0, '1 取消后模式不变');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'focusMode-0', '1 取消后焦点回当前页签');
    const cur2 = c.$('#focusModes [data-mode="0"]');
    cur2.focus();
    c.key('ArrowRight', cur2);
    eq(F.ui.modalCount(), 1, '1 再次方向键弹确认');
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.pages.focus._rt.mode, 1, '1 确认后切到深呼吸');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'focusMode-1', '1 确认后焦点落在新激活页签');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 闹钟列表语义：编辑区 role=button 与开关 checkbox 是兄弟节点，不再嵌套交互控件 */
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    const alarm = { id: 41, hour: 7, minute: 0, enabled: true, missed: false, repeatMode: 1, repeatDays: [], label: '起床', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' };
    F.store.set('alarms', [alarm]);
    const item = c.$('.alarm-item[data-id="41"]');
    ok(!!item, '2 闹钟列表项渲染');
    eq(c.$$('.alarm-item[role="button"]').length, 0, '2 列表项容器不再 role=button 包住开关');
    eq(c.$$('.alarm-item[tabindex]').length, 0, '2 列表项容器不再占 Tab 焦点');
    const main = c.$('.alarm-item[data-id="41"] .alarm-main');
    eq(main && main.getAttribute('role'), 'button', '2 编辑区是独立 role=button');
    eq(main && main.getAttribute('tabindex'), '0', '2 编辑区可 Tab 聚焦');
    eq(main && main.getAttribute('aria-label'), '编辑闹钟 07:00', '2 编辑区有可访问名称');
    eq(main.querySelectorAll('button,input,select,textarea,a[href]').length, 0, '2 编辑区内部不含交互控件');
    const cb = c.$('.alarm-toggle[data-id="41"]');
    ok(!!cb && !main.contains(cb) && !!cb.closest('.switch'), '2 开关 checkbox 是编辑区外的独立控件');

    item.click();
    eq(F.ui.modalCount(), 1, '2 鼠标点列表项仍打开编辑');
    c.$('#aeCancel').click();
    await wait();
    main.focus();
    c.key('Enter', main);
    eq(F.ui.modalCount(), 1, '2 编辑区 Enter 打开编辑');
    c.$('#aeCancel').click();
    await wait();
    const main2 = c.$('.alarm-item[data-id="41"] .alarm-main');
    main2.focus();
    c.key(' ', main2);
    eq(F.ui.modalCount(), 1, '2 编辑区 Space 打开编辑');
    c.$('#aeCancel').click();
    await wait();
    const cb2 = c.$('.alarm-toggle[data-id="41"]');
    cb2.focus();
    const ev = c.key(' ', cb2);
    eq(ev.defaultPrevented, false, '2 开关上的 Space 不被列表编辑快捷键吞掉');
    eq(F.ui.modalCount(), 0, '2 开关上按 Space 不打开编辑框');
    cb2.checked = false;
    cb2.dispatchEvent(new c.window.Event('change', { bubbles: true }));
    await wait();
    eq(F.store.get('alarms')[0].enabled, false, '2 开关关闭真实生效');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 世界时钟：设为主城 / 删除主城后焦点接到新的主城卡 */
  {
    const c = createApp('#/clock/world');
    const F = c.F;
    const btn = c.$('.city-card[data-cid="2"] .city-main-btn');
    ok(!!btn, '3 伦敦城市卡有设为主城按钮');
    btn.focus();
    btn.click();
    eq(F.store.get('mainCityId'), 2, '3 伦敦设为主城');
    eq(c.$('.world-name').textContent, '伦敦', '3 主城显示伦敦');
    eq(c.doc.activeElement, c.$('.world-hero'), '3 设为主城后焦点接到新主城卡');
    eq(c.$('.world-hero').getAttribute('tabindex'), '-1', '3 主城卡程序可聚焦');
    eq(c.$('.world-hero').getAttribute('aria-label'), '主城市 伦敦', '3 主城卡有可访问名称');

    c.$('.world-hero .world-del').click();
    eq(F.ui.modalCount(), 1, '3 删除主城弹确认');
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    ok(!F.store.get('cities').some((x) => x.id === 2), '3 伦敦已删除');
    ok(c.doc.activeElement && c.doc.activeElement.classList && c.doc.activeElement.classList.contains('world-hero'), '3 删除主城后焦点接回新主城卡');
    ok(c.doc.activeElement.getAttribute('data-cid') === String(F.store.get('mainCityId')), '3 焦点落在当前新主城');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 分析页：未来记录不展示时，也不显示「清空全部」按钮 */
  {
    const c = createApp('#/analytics');
    const F = c.F;
    F.store.set('records', [{ ts: BASE + 3600000, mode: 0, minutes: 25, tag: '专注' }]);
    eq(F.store.get('records').length, 1, '4 当天稍后的未来记录可暂存于 store');
    eq(c.$('.rec-list'), null, '4 未来记录不进入最近记录');
    eq(c.$('#btnClearRecords'), null, '4 没有可见记录时不显示清空全部');
    F.store.set('records', [{ ts: BASE - 60000, mode: 0, minutes: 25, tag: '专注' }]);
    ok(!!c.$('.rec-list'), '4 有合法过去记录时渲染列表');
    ok(!!c.$('#btnClearRecords'), '4 有可见记录时显示清空全部');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 设置页隐藏导入文件输入有可访问名称 */
  {
    const c = createApp('#/settings');
    eq(c.$('#importFile').getAttribute('aria-label'), '选择备份文件', '5 隐藏文件输入有 aria-label');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 版本与资源一致 */
  {
    eq(HTML.indexOf('js/app.js?v=2.6.9.14.9.1.1.1.2') >= 0, true, '6 index 资源带 v2.6.9.14.9.1.1.1.2');
    const F = createApp('#/focus').F;
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '6.1 F.VERSION=2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6.2 sw 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '6.3 离线清单版本 2.6.9.14.9.1.1.1.2');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(readme.indexOf('2.6.9.14.9.1.1.1.2') >= 0 && readme.indexOf('hourly10.test.js') >= 0, '6.4 README 版本与 hourly10 说明更新');
  }

  console.log((fail ? 'FAIL' : 'PASS') + ' hourly10: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });
