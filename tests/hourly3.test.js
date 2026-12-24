'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改回归 #3
 * 覆盖：键盘快捷键不抢控件按键、世界时钟嵌套按钮 Enter、心流重置确认与暂停锁定时长、
 *       计时器取消确认、闹钟默认刻度/稍后实际再响时刻/删除确认、分析页删除确认与心流文案、
 *       SW 逐项缓存源码检查。
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/hourly3.test.js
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
  ctx.runIntervals = function (ms) { for (const it of Array.from(ctx.intervals.values())) if (it.ms === ms) it.fn(); };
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
  ctx.key = (k, target, extra) => {
    const e = new window.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, extra || {}));
    (target || ctx.doc.body).dispatchEvent(e);
    return e;
  };
  return ctx;
}

async function run() {
  /* 1. 键盘快捷键不抢按钮 / 链接 / 卡片内按钮；世界时钟 Enter 只作用于卡片自身 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('focus');
    const resetBtn = c.$('#btnFlowReset');
    c.key(' ', resetBtn);
    eq(F.pages.focus._rt.running, false, '1 焦点在重置按钮时 Space 不启动心流');
    c.key(' ', c.doc.body);
    eq(F.pages.focus._rt.running, true, '1 焦点在页面空白时 Space 正常启动心流');
    F.pages.focus._reset();

    c.nav('clock/stopwatch');
    c.$('#swToggle').click();
    c.flushRaf(); c.advance(1200); c.flushRaf();
    c.$('#swToggle').click(); // 暂停
    eq(F.pages.stopwatch._state.running, false, '1 秒表已暂停');
    c.key(' ', c.$('#swReset'));
    eq(F.pages.stopwatch._state.running, false, '1 焦点在秒表重置按钮时 Space 不继续计时');
    c.key(' ', c.doc.body);
    eq(F.pages.stopwatch._state.running, true, '1 焦点在空白时 Space 恢复秒表');
    F.pages.stopwatch._reset();

    c.nav('clock/world');
    const mainBefore = F.store.get('mainCityId');
    eq(mainBefore, 1, '1 默认主城北京');
    const del = c.$('.city-card[data-cid="2"] .city-del');
    c.key('Enter', del);
    eq(F.store.get('mainCityId'), mainBefore, '1 焦点在城市删除按钮时 Enter 不改主城');
    ok(!c.$('#modalRoot .modal'), '1 删除按钮的 Enter 不会被卡片 keydown 吞掉（原生按钮点击由浏览器负责）');
    const card = c.$('.city-card[data-cid="2"]');
    c.key('Enter', card);
    eq(F.store.get('mainCityId'), 2, '1 焦点在城市卡本身时 Enter 设为主城');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 心流：未完成进度重置需确认；暂停中锁定时长/档位不可静默清空；完成后重置不打扰 */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    c.$('#durPresets [data-min="1"]').click();
    c.$('#btnFlowToggle').click();
    c.flushRaf(); c.advance(1300); c.flushRaf();
    c.$('#btnFlowToggle').click(); // 暂停
    ok(rt.elapsedMs >= 1000 && rt.running === false, '2 暂停且已有进度');
    ok(c.$('#durPresets [data-min="5"]').disabled, '2 暂停时档位禁用');
    ok(c.$('#durPlus').disabled && c.$('#durMinus').disabled, '2 暂停时时长步进禁用');
    F.pages.focus._applyDuration(5);
    eq(rt.durationMs, 60000, '2 暂停时直接调 applyDuration 也不改时长');
    eq(Math.round(rt.elapsedMs / 1000), 1, '2 暂停时进度仍保留');

    c.$('#btnFlowReset').click();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '2 暂停有进度点重置弹确认框');
    ok(c.$('#modalRoot .confirm-text').textContent.indexOf('专注') >= 0, '2 确认框说明当前模式与进度将清空');
    c.$('#modalRoot [data-act="cancel"]').click();
    await wait();
    ok(rt.elapsedMs > 0, '2 取消重置保留进度');
    ok(!c.$('#modalRoot .modal'), '2 取消后弹层关闭');

    c.$('#btnFlowReset').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(rt.elapsedMs, 0, '2 确认重置后进度归零');
    ok(!c.$('#durPresets [data-min="5"]').disabled, '2 重置后档位恢复可用');
    eq(rt.durationMs, 60000, '2 重置恢复默认 focusMin 1 分钟');

    // 完成后重置不弹确认
    c.$('#btnFlowToggle').click();
    c.flushRaf(); c.advance(60000); c.runIntervals(250); c.flushRaf();
    eq(rt.running, false, '2 1 分钟心流已完成');
    eq(c.$('#flowStatus').textContent, '已完成', '2 完成后状态');
    c.$('#btnFlowReset').click();
    await wait();
    ok(!c.$('#modalRoot .modal'), '2 已完成状态重置不弹确认');
    eq(rt.elapsedMs, 0, '2 完成后重置成功');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 计时器取消需确认，取消保留 / 确认移除 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('clock/timer');
    c.$('#tmQuick [data-qmin="3"]').click();
    c.$('#btnTimerStart').click();
    eq(F.store.get('timers').length, 1, '3 计时器已创建');
    c.$('.timer-item [data-act="cancel"]').click();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '3 取消计时器弹确认框');
    ok(c.$('#modalRoot .confirm-text').textContent.indexOf('剩余 3 分钟') >= 0, '3 确认框显示剩余时长: ' + c.$('#modalRoot .confirm-text').textContent);
    c.$('#modalRoot [data-act="cancel"]').click();
    await wait();
    eq(F.store.get('timers').length, 1, '3 取消确认后计时器保留');
    c.$('.timer-item [data-act="cancel"]').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('timers').length, 0, '3 确认后计时器移除');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 闹钟：默认下一个 5 分钟刻度（跨零点顺延）、稍后显示实际再响时间、删除需确认 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('clock/alarm');
    c.$('#btnAddAlarm').click();
    eq(c.$('#aeTime').value, '10:05', '4 上午 10:00 新增默认 10:05');
    eq(c.$('#aeDate').value, '2026-12-23', '4 默认日期今天');
    c.$('#aeCancel').click();

    c.setNow(new Date(2026, 11, 23, 23, 58, 0, 0).getTime());
    c.$('#btnAddAlarm').click();
    eq(c.$('#aeTime').value, '00:05', '4 23:58 新增默认 00:05');
    eq(c.$('#aeDate').value, '2026-12-24', '4 跨零点默认日期明天');
    c.$('#aeCancel').click();

    c.setNow(BASE);
    const alarm = { id: 9, hour: 10, minute: 0, enabled: true, repeatMode: 1, repeatDays: [], label: '提醒', ringtone: '无铃声', snoozeMinutes: 15, snoozeTimes: 3, date: '' };
    F.pages.alarm._test.startRinging(alarm, 3);
    ok(c.$('#ringSnooze').textContent.indexOf('10:15 再响') >= 0, '4 稍后提醒显示实际再响时刻 10:15: ' + c.$('#ringSnooze').textContent);
    ok(c.$('#ringSnooze').textContent.indexOf('剩 3 次') >= 0, '4 稍后提醒显示剩余次数');
    F.pages.alarm._test.stopRing();

    F.store.set('alarms', [{ id: 11, hour: 7, minute: 0, enabled: true, repeatMode: 1, repeatDays: [], label: '起床', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }]);
    c.nav('clock/alarm');
    c.$('.alarm-item[data-id="11"]').click();
    c.$('#aeDelete').click();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '4 删除闹钟弹确认框');
    c.$('#modalRoot [data-act="cancel"]').click();
    await wait();
    eq(F.store.get('alarms').length, 1, '4 取消删除保留闹钟');
    ok(!!c.$('#aeTime'), '4 取消删除后编辑弹层仍在');
    c.$('#aeDelete').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('alarms').length, 0, '4 确认删除移除闹钟');
    eq(c.$('#aeTime'), null, '4 删除后编辑弹层关闭');
    eq(c.toastTexts().slice(-1)[0], '已删除', '4 删除 toast');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 分析页：今日/本周心流文案、趋势图并排容器、单条删除确认 + 并发新增记录时仍删对目标 */
  {
    const c = createApp();
    const F = c.F, st = F.store;
    const seed = [
      { ts: new Date(2026, 11, 23, 9, 0).getTime(), mode: 4, minutes: 60, tag: '其他' },
      { ts: new Date(2026, 11, 23, 8, 0).getTime(), mode: 0, minutes: 25, tag: '学习' }
    ];
    st.set('records', seed);
    c.nav('focus');
    eq(c.$('.goal-label').textContent, '今日心流', '5 首页目标文案为今日心流');
    eq(c.$('#fTodayMin').textContent, '85', '5 首页今日分钟保留全部计时口径 85');
    c.nav('analytics');
    eq(c.$$('#app .stat-card .stat-label')[0].textContent, '今日心流', '5 分析卡 今日心流');
    eq(c.$$('#app .stat-card .stat-label')[1].textContent, '本周心流', '5 分析卡 本周心流');
    const insight = c.$('.insight-text').textContent;
    ok(insight.indexOf('累计完成 2 次心流') >= 0 && insight.indexOf('最常心流时段') >= 0, '5 小结改为心流措辞: ' + insight);
    ok(insight.indexOf('次专注') < 0 && insight.indexOf('最常专注') < 0, '5 小结不再把休息/睡眠称作专注');
    ok(!!c.$('.analytics-trends'), '5 7 天与 84 天趋势图有并排容器');
    eq(c.$$('.analytics-trends > .card').length, 2, '5 趋势容器内两张卡');
    eq(c.$$('.analytics-trends .bars .bar-col').length, 7, '5 7 天柱仍为 7 根');
    eq(c.$$('.analytics-trends .heat-grid .heat-cell').length, 84, '5 热力图仍为 84 格');

    // 打开删除确认后，模拟后台心流完成插入一条新记录，确认后应删原目标而不是新记录
    c.$('.rec-del[data-i="0"]').click();
    ok(!!c.$('#modalRoot [data-act="ok"]'), '5 删除单条记录弹确认框');
    ok(c.$('#modalRoot .confirm-text').textContent.indexOf('睡眠 · 60 分钟') >= 0, '5 确认框写明目标记录: ' + c.$('#modalRoot .confirm-text').textContent);
    st.update('records', (list) => [{ ts: new Date(2026, 11, 23, 9, 30).getTime(), mode: 0, minutes: 5, tag: '工作' }].concat(list));
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(st.get('records').length, 2, '5 并发新增一条后删除 1 条仍剩 2 条');
    ok(st.get('records').every((r) => r.mode !== 4), '5 被删的是原目标睡眠记录');
    ok(st.get('records').some((r) => r.ts === new Date(2026, 11, 23, 9, 30).getTime() && r.minutes === 5), '5 后台新增的 5 分钟记录未被误删');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 版本与 SW 兼容性源码检查 */
  {
    ok(HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0 && HTML.indexOf('?v=2.4.1') < 0, '6 index 全部资源版本 2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6 SW 缓存版本 2.6.9.14.9.1.1.1.2');
    ok(sw.indexOf('cacheAll(cache, absUrls(assets))') >= 0 && sw.indexOf('cache.addAll') < 0, '6 SW 改逐项缓存而非原子 addAll');
    ok(sw.indexOf('fetchAsset(url, 2)') >= 0 && sw.indexOf('fetchAsset(manifestUrl, 3)') >= 0, '6 SW 单资源与清单均带重试');
    const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
    ok(app.indexOf("swState = 'ready'") >= 0, '6 SW ready 后状态升级为已启用');
  }

  console.log('每小时吐槽整改 #3：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail > 0) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });