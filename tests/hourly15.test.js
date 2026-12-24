'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #15（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 计时器：数字输入框按 Enter 直接开始，并把焦点交给新计时器的暂停按钮；输入法组合中的 Enter 不抢
 * 2 闹钟：标签输入框按 Enter 保存；重复选项「法定工作日」改名「周一至周五」，与仅周一至周五的实际逻辑一致
 * 3 闹钟：单次闹钟停止后列表重绘，焦点接回该闹钟卡片，不再掉回 body
 * 4 计时器：到点移除当前焦点所在的暂停按钮后，停止响铃时焦点接回可用计时器控件/开始按钮
 * 5 专注分析：超过 20 条记录明确提示只显示最近 20 条且清空全部会删除全部；跨年记录显示年份
 * 6 秒表：复制按钮有明确可访问名称「复制全部计次」，计次数量 aria-live=polite 报读
 * 7 步进器：禁用外观与 :hover 修正；心流时长到 1/120 边界、设置步进器到边界真正禁用按钮
 * 8 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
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
function lastToast(c) { const els = c.$$('#toasts .toast'); return els.length ? els[els.length - 1].textContent : ''; }

function createApp(hash, setup, baseTs) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0, rafs: new Map(), rafSeq: 0 };
  let fakeNow = baseTs || BASE;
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
function key(c, el, k, opts) {
  el.dispatchEvent(new c.window.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, opts || {})));
}

async function run() {
  /* 1. 计时器数字框 Enter 开始计时，焦点到新计时器暂停按钮；输入法组合 Enter 忽略；0 时长提示 */
  {
    const c = createApp('#/clock/timer');
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '3'; c.$('#tmSec').value = '0';
    key(c, c.$('#tmMin'), 'Enter');
    eq(c.F.store.get('timers').length, 1, '1 Enter 后创建 1 个计时器');
    eq(c.F.store.get('timers')[0].totalSec, 180, '1 Enter 启动 3 分钟计时器');
    const pause = c.$('.timer-item [data-act="pause"]');
    eq(c.doc.activeElement, pause, '1 启动后焦点落到新计时器暂停按钮');
    c.$('#tmMin').value = '1';
    key(c, c.$('#tmMin'), 'Enter', { keyCode: 229 });
    eq(c.F.store.get('timers').length, 1, '1 输入法组合中的 Enter 不重复启动');
    const c2 = createApp('#/clock/timer');
    c2.$('#tmHour').value = '0'; c2.$('#tmMin').value = '0'; c2.$('#tmSec').value = '0';
    key(c2, c2.$('#tmMin'), 'Enter');
    eq(c2.F.store.get('timers').length, 0, '1 0 时长 Enter 不创建计时器');
    eq(lastToast(c2), '请设置计时时长', '1 0 时长 Enter 给出提示');
    eq(c.pageErrors.concat(c2.pageErrors).length, 0, '1 无页面错误 ' + c.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 2. 闹钟标签回车保存 + 重复选项不再冒充「法定工作日」 */
  {
    const c = createApp('#/clock/alarm');
    c.$('#btnAddAlarm').click();
    const lb = c.$('#aeLabel');
    lb.value = '回车保存';
    key(c, lb, 'Enter');
    eq(c.$('#aeSave'), null, '2 标签框 Enter 关闭编辑弹层');
    eq(c.F.store.get('alarms').length, 1, '2 标签框 Enter 保存闹钟');
    eq(c.F.store.get('alarms')[0].label, '回车保存', '2 闹钟标签保存为输入值');
    eq(c.doc.activeElement, c.$('.alarm-main[data-id="1"]'), '2 保存后焦点到新闹钟卡片');
    eq(c.F.DATA.repeatModes[2].name, '周一至周五', '2 重复选项显示周一至周五');
    eq(c.F.util.fmt.repeatText(2, []), '周一至周五', '2 重复文案与仅周一至周五逻辑一致');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 单次闹钟响铃停止后焦点不掉 body（列表重绘把旧卡片移除） */
  {
    const c = createApp('#/clock/alarm');
    c.F.store.set('alarms', [{ id: 1, hour: 10, minute: 1, enabled: true, missed: false, repeatMode: 0, repeatDays: [], label: '单次', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-24' }]);
    c.$('.alarm-main[data-id="1"]').focus();
    c.advance(61000); c.runIntervals(1000);
    ok(!!c.$('#alarmRingOverlay'), '3 单次闹钟到点响铃');
    c.$('#ringStop').click();
    eq(c.doc.activeElement, c.$('.alarm-main[data-id="1"]'), '3 停止后焦点回到关闭的闹钟卡片');
    eq(c.F.store.get('alarms')[0].enabled, false, '3 单次闹钟停止后自动关闭');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 计时器响铃停止后焦点不掉 body（响铃前焦点在将被移除的暂停按钮） */
  {
    const c = createApp('#/clock/timer');
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '0'; c.$('#tmSec').value = '1';
    c.$('#btnTimerStart').click();
    c.$('.timer-item [data-act="pause"]').focus();
    c.advance(1100); c.runIntervals(250);
    ok(!!c.$('#timerRingOverlay'), '4 计时器到点响铃');
    c.$('#timerRingStop').click();
    eq(c.doc.activeElement, c.$('#btnTimerStart'), '4 停止后焦点回开始计时按钮');
    eq(c.$$('.timer-item').length, 0, '4 计时器已从列表移除');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 专注分析：>20 条明确提示截断；跨年记录带年份 */
  {
    const c = createApp('#/analytics');
    const recs = [];
    for (let i = 0; i < 25; i++) recs.push({ ts: BASE - i * 60000, mode: 0, minutes: 5, tag: '专注' });
    c.F.store.set('records', recs);
    eq(c.$$('.rec-row').length, 20, '5 最近记录只渲染 20 条');
    const hint = c.$('.rec-limit-hint');
    ok(!!hint, '5 超过 20 条显示截断提示');
    ok(hint && hint.textContent.includes('共 25 条'), '5 提示包含总条数 25');
    ok(hint && hint.textContent.includes('只显示最近 20 条') && hint.textContent.includes('全部 25 条'), '5 提示说明显示范围与清空范围');
    const c2 = createApp('#/analytics');
    const oldTs = new Date(2025, 11, 24, 10, 0, 0, 0).getTime();
    c2.F.store.set('records', [{ ts: oldTs, mode: 0, minutes: 25, tag: '专注' }, { ts: BASE - 60000, mode: 0, minutes: 5, tag: '专注' }]);
    eq(c2.$$('.rec-row .rec-when').map((e) => e.textContent), ['12-24 09:59', '2025-12-24 10:00'], '5 跨年记录显示年份，当年记录保持月日');
    const oldDel = c2.$$('.rec-del')[1];
    ok(oldDel.getAttribute('aria-label').includes('2025-12-24 10:00'), '5 跨年删除确认标签带年份');
    eq(c.pageErrors.concat(c2.pageErrors).length, 0, '5 无页面错误 ' + c.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 6. 秒表：复制按钮可访问名称、计次数量播报 */
  {
    const c = createApp('#/clock/stopwatch');
    eq(c.$('#swCopyLaps').getAttribute('aria-label'), '复制全部计次', '6 复制按钮可访问名称明确');
    eq(c.$('#swLapCount').getAttribute('aria-live'), 'polite', '6 计次数量为 polite 实时区域');
    c.$('#swToggle').click(); c.advance(1200); c.$('#swLap').click();
    eq(c.$('#swLapCount').textContent, '共 1 次', '6 完成一次计次后播报文本更新');
    eq(c.$('#swCopyLaps').disabled, false, '6 有计次后复制按钮可用');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 步进器边界禁用与禁用外观 */
  {
    const cssC = fs.readFileSync(path.join(ROOT, 'css/components.css'), 'utf8');
    const cssP = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    ok(cssC.includes('.stepper button:disabled') && cssC.includes('.stepper button:hover:not(:disabled)'), '7 components.css 步进器有禁用外观且 hover 排除禁用');
    ok(cssP.includes('.stepper-btn:disabled') && cssP.includes('.stepper-btn:hover:not(:disabled)'), '7 pages.css 步进按钮有禁用外观且 hover 排除禁用');
    const c = createApp('#/focus');
    c.F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 1 }));
    eq(c.$('#durMinus').disabled, true, '7 心流 1 分钟边界禁用减号');
    eq(c.$('#durPlus').disabled, false, '7 心流 1 分钟边界加号仍可用');
    c.F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 120 }));
    eq(c.$('#durPlus').disabled, true, '7 心流 120 分钟边界禁用加号');
    eq(c.$('#durMinus').disabled, false, '7 心流 120 分钟边界减号仍可用');
    c.F.store.update('settings', (s) => Object.assign({}, s, { focusMin: 25 }));
    c.$('#btnFlowToggle').click();
    ok(c.$('#durMinus').disabled && c.$('#durPlus').disabled, '7 心流运行中两个时长按钮都禁用');
    const s = createApp('#/settings');
    const minus = s.$('.stepper[data-step="focusMin"] [data-delta="-1"]');
    const plusGoal = s.$('.stepper[data-step="dailyGoal"] [data-delta="1"]');
    eq(minus.disabled, false, '7 设置默认专注 25 时减号可用');
    eq(plusGoal.disabled, false, '7 设置每日目标 60 时加号可用');
    s.F.store.update('settings', (x) => Object.assign({}, x, { focusMin: 1, dailyGoal: 480 }));
    eq(minus.disabled, true, '7 设置默认专注 1 时减号禁用');
    eq(plusGoal.disabled, true, '7 设置每日目标 480 时加号禁用');
    const goalBefore = s.F.store.get('settings').dailyGoal;
    plusGoal.click();
    eq(s.F.store.get('settings').dailyGoal, goalBefore, '7 点击禁用加号不改每日目标');
    eq(c.pageErrors.concat(s.pageErrors).length, 0, '7 无页面错误 ' + c.pageErrors.concat(s.pageErrors).join('|'));
  }

  /* 8. 版本与资源清单一致 */
  {
    const config = fs.readFileSync(path.join(ROOT, 'js/data/config.js'), 'utf8');
    ok(/F\.VERSION\s*=\s*'2\.6\.9\.14\.9\.1\.1\.1\.2'/.test(config), '8 config 版本 2.6.9.14.9.1.1.1.2');
    ok(!/\?v=2\.6\.9\.11/.test(HTML) && HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0, '8 index 无旧版引用且为新版 2.6.9.14.9.1.1.1.2');
    eq((HTML.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length, 35, '8 index 35 处资源均带 2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(/flowin-v2\.6\.9\.14\.9\.1\.1\.1\.2/.test(sw), '8 sw 缓存版本 2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '8 离线清单版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '8 离线清单 40 个资源');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(/2\.6\.9\.14\.9\.1\.1\.1\.2/.test(readme), '8 README 同步版本号');
  }

  console.log('\n================================================');
  console.log('结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });
