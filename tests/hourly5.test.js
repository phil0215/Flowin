'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #5 回归（基于 v2.5.0 基线，v2.6.0）
 * 覆盖：
 *  1 稍后提醒队列参与下次闹钟摘要/列表展示（单次与周期闹钟都不再显示空「下次」/「暂无开启的闹钟」）
 *  2 错过的单次闹钟标记 missed，与手动关闭区分；重开/停止/编辑后清除 missed
 *  3 编辑带稍后提醒的闹钟会清掉旧 snooze 队列，避免按旧时刻多响一次
 *  4 世界时钟主城市可删除、支持删到空列表；城市卡使用独立主城按钮，去除嵌套交互 role
 *  5 计时器响铃刷新恢复时补发系统通知；ring overlay aria-modal
 *  6 设置页用量随记录/闹钟等 store 变化实时刷新
 *  7 跳转主内容链接不再把路由从设置踢回心流首页
 *  8 命令面板不叠加重复弹层；跟随系统深色时切换主题文案/行为正确；listbox/combobox 语义
 *  9 计时器快捷分钟 chip 有选中态与 aria-pressed
 * 10 版本 2.6.0 与资源清单一致
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/hourly5.test.js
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

function createApp(preload) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/', pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, rafQueue: new Map(), rafSeq: 0, intervals: new Map(), intervalSeq: 0 };
  let fakeNow = BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafQueue.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafQueue.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.setNow = (ts) => { fakeNow = ts; };
  ctx.flushRaf = function () { const l = Array.from(ctx.rafQueue.values()); ctx.rafQueue.clear(); for (const cb of l) cb(fakeNow); };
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
  ctx.toastTexts = () => ctx.$$('#toasts .toast').map((e) => e.textContent);
  ctx.key = (key, target, opts) => {
    const e = new window.KeyboardEvent('keydown', Object.assign({ key: key, bubbles: true, cancelable: true }, opts || {}));
    (target || ctx.doc.body).dispatchEvent(e);
    return e;
  };
  return ctx;
}

function alarm(o) {
  return Object.assign({ id: 41, hour: 10, minute: 0, enabled: true, missed: false, repeatMode: 0, repeatDays: [], label: '测试', ringtone: 'none', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-23' }, o || {});
}

async function run() {
  /* 1. 稍后提醒后摘要/列表必须显示实际再响时间（单次 & 周期） */
  {
    const c = createApp();
    const F = c.F, AT = F.pages.alarm._test;
    c.nav('clock/alarm');
    F.store.set('alarms', [alarm({ id: 41 })]);
    F.store.set('snooze', []);
    AT.reset();
    AT.checkAlarms(new Date(BASE));
    ok(!!AT.ringing() && AT.ringing().alarm.id === 41, '1 单次闹钟到点响铃');
    AT.snoozeRing();
    AT.checkAlarms(new Date(BASE + 1000));
    eq(F.store.get('alarms')[0].enabled, true, '1 稍后提醒后单次闹钟仍开启');
    ok(c.$('#alarmNextText').textContent.indexOf('今天 10:10') >= 0, '1 摘要显示稍后提醒的 10:10: ' + c.$('#alarmNextText').textContent);
    ok(c.$('#alarmNextText').textContent.indexOf('还有') >= 0, '1 摘要带倒计时');
    const when = c.$('.alarm-item[data-id="41"] .alarm-when').textContent;
    ok(when.indexOf('下次 今天 10:10') === 0, '1 列表显示下次今天 10:10 而非空「下次」: ' + when);
    eq(AT.nextActiveAt(alarm({ id: 41 }), BASE + 1000), BASE + 10 * 60000, '1 nextActiveAt 取 snooze 队列时刻');
    // 周期闹钟：原定明天 08:00，但 snooze 10:10 更早
    F.store.set('alarms', [alarm({ id: 42, hour: 8, minute: 0, repeatMode: 1, date: '' })]);
    F.store.set('snooze', [{ fireAt: BASE + 10 * 60000, alarmId: 42, left: 2 }]);
    ok(AT.nextAlarmSummary(BASE).indexOf('今天 10:10') >= 0, '1 周期闹钟 snooze 优先于明天 08:00: ' + AT.nextAlarmSummary(BASE));
    eq(AT.nextDesc(alarm({ id: 42, hour: 8, minute: 0, repeatMode: 1, date: '' }), BASE), '今天 10:10 · 还有 10 分钟', '1 nextDesc 格式化 snooze 时间');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 错过的单次闹钟与手动关闭区分，missed 标记生命周期 */
  {
    const c = createApp();
    const F = c.F, AT = F.pages.alarm._test;
    c.nav('clock/alarm');
    F.store.set('alarms', [alarm({ id: 43, hour: 7, date: '2026-12-20' })]);
    F.store.set('snooze', []);
    AT.reset();
    AT.checkAlarms(new Date(BASE));
    const a = F.store.get('alarms')[0];
    eq(a.enabled, false, '2 过期单次自动关闭');
    eq(a.missed, true, '2 过期单次标记 missed=true');
    eq(c.$('.alarm-item[data-id="43"] .alarm-when').textContent, '已错过 · 原定 12-20 07:00', '2 列表明确显示已错过与原定时间');
    // 手动重新开启 → 清 missed 并重排期
    AT.toggleAlarm(43, true);
    const a2 = F.store.get('alarms')[0];
    eq(a2.enabled, true, '2 重新开启');
    eq(a2.missed, false, '2 重新开启清 missed');
    eq(a2.date, '2026-12-24', '2 10:00 重开 07:00 → 明天');
    // 手动关闭 → 显示已关闭而非已错过
    AT.toggleAlarm(43, false);
    eq(F.store.get('alarms')[0].missed, false, '2 手动关闭清 missed');
    eq(c.$('.alarm-item[data-id="43"] .alarm-when').textContent, '已关闭', '2 手动关闭显示已关闭');
    // 真正响铃后停止 → 已关闭，不是已错过
    F.store.set('alarms', [alarm({ id: 44, hour: 10 })]);
    F.store.set('snooze', []);
    AT.reset();
    AT.checkAlarms(new Date(BASE));
    ok(!!AT.ringing(), '2 单次 10:00 响铃');
    AT.stopRing();
    eq(F.store.get('alarms')[0].enabled, false, '2 停止后关闭');
    eq(F.store.get('alarms')[0].missed, false, '2 停止后不算错过');
    eq(c.$('.alarm-item[data-id="44"] .alarm-when').textContent, '已关闭', '2 停止后显示已关闭');
    // store 清洗：非单次不保留 missed；单次保留
    F.store.set('alarms', [alarm({ id: 45, missed: true }), alarm({ id: 46, repeatMode: 1, date: '', missed: true })]);
    eq(F.store.get('alarms')[0].missed, true, '2 清洗保留单次 missed');
    eq(F.store.get('alarms')[1].missed, false, '2 清洗忽略非单次 missed');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 编辑带稍后提醒的闹钟会清掉旧 snooze */
  {
    const c = createApp();
    const F = c.F, AT = F.pages.alarm._test;
    c.nav('clock/alarm');
    F.store.set('alarms', [alarm({ id: 51, hour: 10, date: '2026-12-23' })]);
    F.store.set('snooze', [{ fireAt: BASE + 5 * 60000, alarmId: 51, left: 2 }]);
    AT.reset();
    ok(c.$('.alarm-item[data-id="51"]') !== null, '3 闹钟列表渲染');
    c.$('.alarm-item[data-id="51"]').click();
    ok(c.$('#aeTime') !== null, '3 打开编辑弹层');
    c.$('#aeTime').value = '11:00';
    c.$('#aeSave').click();
    await wait();
    const a = F.store.get('alarms')[0];
    eq(a.hour, 11, '3 保存新时间 11:00');
    eq(a.missed, false, '3 保存后 missed=false');
    eq(F.store.get('snooze').length, 0, '3 编辑保存清掉旧稍后提醒队列');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 世界时钟主城市可删除 + 城市卡不再嵌套交互 role */
  {
    const c = createApp();
    const F = c.F;
    c.nav('clock/world');
    ok(c.$('.world-hero .world-del') !== null, '4 主城卡片有删除按钮');
    eq(c.$$('.city-card[role="button"]').length, 0, '4 城市卡不再用 role=button 包裹删除按钮');
    eq(c.$$('.city-card .city-main-btn').length, 2, '4 城市卡各有独立主城按钮');
    c.$('.city-card[data-cid="2"] .city-main-btn').click();
    eq(F.store.get('mainCityId'), 2, '4 点主城按钮设为主城');
    eq(c.$('.world-name').textContent, '伦敦', '4 主城切到伦敦');
    const before = F.store.get('cities').length;
    c.$('.world-hero .world-del').click();
    eq(F.ui.modalCount(), 1, '4 删除主城弹确认');
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('cities').length, before - 1, '4 确认后主城删除');
    ok(!F.store.get('cities').some((x) => x.name === '伦敦'), '4 伦敦已移除');
    ok(!!F.store.get('mainCityId'), '4 自动选出新主城');
    // 删到空列表
    F.store.get('cities').slice().forEach((city) => F.pages.world._deleteCity(city.id));
    eq(F.store.get('cities').length, 0, '4 城市可全部删除');
    eq(F.store.get('mainCityId'), 0, '4 空列表主城归零');
    ok(c.$('.world-hero') === null, '4 空列表不显示主城卡');
    ok(c.$('.empty-state [data-act="add-city"]') !== null, '4 空列表有添加城市入口');
    c.$('.empty-state [data-act="add-city"]').click();
    ok(c.$('#citySearch') !== null, '4 空列表添加按钮打开搜索弹层');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 计时器响铃刷新恢复补发系统通知 */
  {
    const c = createApp(function (w) {
      w.__notes = [];
      function FN(title, opts) { w.__notes.push({ title: title, body: opts && opts.body, tag: opts && opts.tag, icon: opts && opts.icon }); }
      FN.permission = 'granted';
      FN.requestPermission = function () { return Promise.resolve('granted'); };
      w.Notification = FN;
      w.localStorage.setItem('flowin.v2.timerRing', JSON.stringify({ ringing: { id: 7, totalSec: 90 }, pending: [], savedAt: BASE }));
    });
    const F = c.F;
    ok(c.$('#timerRingOverlay') !== null, '5 刷新恢复计时器响铃浮层');
    eq(c.window.__notes.length, 1, '5 恢复时补发 1 条系统通知');
    eq(c.window.__notes[0].title, '计时结束', '5 通知标题');
    eq(c.window.__notes[0].body, '1 分钟 30 秒', '5 通知正文');
    eq(c.window.__notes[0].tag, 'flowin-timer', '5 通知 tag 复用');
    eq(c.$('#timerRingOverlay .ring-screen').getAttribute('aria-modal'), 'true', '5 计时器响铃 aria-modal=true');
    c.$('#timerRingStop').click();
    await wait();
    ok(c.$('#timerRingOverlay') === null, '5 停止后浮层关闭');
    eq(F.storage.get('timerRing', null), null, '5 停止后清掉 timerRing 存储');
    eq(c.window.__notes.length, 1, '5 停止不会重复通知');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 设置页存储用量随数据变化刷新 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('settings');
    eq(c.$('#usageText').textContent.indexOf('0 条心流记录') >= 0, true, '6 初始 0 条记录');
    F.store.set('records', [{ ts: BASE, mode: 0, minutes: 25, tag: '专注' }]);
    ok(c.$('#usageText').textContent.indexOf('1 条心流记录') >= 0, '6 记录新增后用量实时变 1 条: ' + c.$('#usageText').textContent);
    F.store.set('alarms', [alarm({ id: 61 })]);
    ok(c.$('#usageText').textContent.indexOf('1 个闹钟') >= 0, '6 闹钟新增后用量实时变 1 个');
    c.$('#btnClearRecords').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('records').length, 0, '6 已清空记录');
    ok(c.$('#usageText').textContent.indexOf('0 条心流记录') >= 0, '6 清空后用量实时回 0 条: ' + c.$('#usageText').textContent);
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 跳转主内容链接不改变路由，只聚焦 #app */
  {
    const c = createApp();
    c.nav('settings');
    eq(c.window.location.hash, '#/settings', '7 起始在设置路由');
    const skip = c.$('.skip-link');
    ok(!!skip, '7 存在跳转主内容链接');
    skip.click();
    await wait();
    eq(c.window.location.hash, '#/settings', '7 点击跳转链接后仍停留在设置路由');
    eq(c.doc.activeElement, c.$('#app'), '7 焦点落到 #app');
    ok(c.$('.page-title').textContent === '设置', '7 页面仍是设置页');
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 8. 命令面板：不叠加、跟随系统深色文案与行为、listbox 语义 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('focus');
    c.$('#btnPalette').click();
    eq(F.ui.modalCount(), 1, '8 首次打开面板 1 层');
    F.ui.palette();
    eq(F.ui.modalCount(), 1, '8 再次调用 palette 仍 1 层');
    eq(c.doc.activeElement.id, 'paletteInput', '8 重复调用聚焦已有输入框');
    if (c.doc.activeElement && c.doc.activeElement.blur) c.doc.activeElement.blur();
    c.key('k', c.doc.body, { ctrlKey: true });
    eq(F.ui.modalCount(), 1, '8 Ctrl+K 不叠加第二层');
    eq(c.$('#paletteList').getAttribute('role'), 'listbox', '8 结果列表 role=listbox');
    eq(c.$('#paletteInput').getAttribute('role'), 'combobox', '8 输入框 role=combobox');
    eq(c.$('.palette-item.active').getAttribute('aria-selected'), 'true', '8 当前项 aria-selected=true');
    c.key('Escape', c.doc.body);
    eq(F.ui.modalCount(), 0, '8 Esc 关闭面板');
    // 其它弹层存在时 Ctrl+K / palette 不叠加
    const p = F.ui.confirm({ title: '占用弹层', body: '测试' });
    F.ui.palette();
    eq(F.ui.modalCount(), 1, '8 确认框打开时 palette 不叠加');
    ok(c.$('#paletteInput') === null, '8 确认框打开时不出现命令面板');
    c.$('#modalRoot [data-act="cancel"]').click();
    await wait();
    // 跟随系统深色：标签应为切换为浅色，点击后 colorMode=1 且主题变浅
    c.window.matchMedia = function (q) { return { matches: q.indexOf('prefers-color-scheme: dark') >= 0, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
    F.store.set('settings', Object.assign({}, F.store.get('settings'), { colorMode: 0 }));
    F.theme.apply();
    eq(c.doc.documentElement.dataset.theme, 'dark', '8 跟随系统深色生效');
    F.ui.palette();
    const labels = c.$$('.palette-label').map((e) => e.textContent);
    ok(labels.indexOf('切换为浅色模式') >= 0 && labels.indexOf('切换为深色模式') < 0, '8 深色系统下文案为切换为浅色模式: ' + labels.slice(-2).join(','));
    const item = c.$$('.palette-item').find((e) => e.textContent.indexOf('切换为浅色模式') >= 0);
    item.click();
    await wait();
    eq(F.store.get('settings').colorMode, 1, '8 点击后显式切到浅色 colorMode=1');
    eq(c.doc.documentElement.dataset.theme, 'light', '8 点击后主题变浅');
    eq(c.pageErrors.length, 0, '8 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 9. 计时器快捷分钟 chip 选中态 */
  {
    const c = createApp();
    c.nav('clock/timer');
    const chip = (m) => c.$('#tmQuick [data-qmin="' + m + '"]');
    ok(chip(5).classList.contains('active'), '9 默认 5 分钟 chip 高亮');
    eq(chip(5).getAttribute('aria-pressed'), 'true', '9 默认 chip aria-pressed=true');
    chip(10).click();
    ok(chip(10).classList.contains('active') && !chip(5).classList.contains('active'), '9 点 10 分钟切换高亮');
    eq(c.$('#tmMin').value, '10', '9 分钟输入同步 10');
    eq(chip(10).getAttribute('aria-pressed'), 'true', '9 10 分钟 aria-pressed=true');
    c.$('#tmHour').value = '1';
    c.$('#tmHour').dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(c.$$('#tmQuick .chip.active').length, 0, '9 手改小时为非 0 后无快捷 chip 高亮');
    c.$('#tmHour').value = '0';
    c.$('#tmHour').dispatchEvent(new c.window.Event('input', { bubbles: true }));
    ok(chip(10).classList.contains('active'), '9 改回 0 小时恢复 10 分钟高亮');
    eq(c.pageErrors.length, 0, '9 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 10. 版本 2.6.0 与资源清单一致 */
  {
    const c = createApp();
    const F = c.F;
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '10 F.VERSION = 2.6.9.14.9.1.1.1.2');
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.5.0') < 0, '10 index.html 全部资源 ?v=2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '10 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    eq(manifest.version, '2.6.9.14.9.1.1.1.2', '10 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(manifest.assets.length, 40, '10 离线清单 40 个资源');
    ok(c.pageErrors.length === 0, '10 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n每小时吐槽整改 #5：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });
