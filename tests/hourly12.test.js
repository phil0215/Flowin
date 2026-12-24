'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #12（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 心流面板：时长预设/节奏/情绪/标签/环境音 chip 原地更新，点击后焦点不丢；音量拖动不重建按钮与模式页签
 * 2 时钟标签：鼠标点击子页签后焦点落到新激活标签；重复点当前标签焦点仍保留
 * 3 计时器：暂停/继续/移除后焦点接回同一计时器控件或开始按钮；按钮补上下文 aria-label；结束时不被列表抢焦点
 * 4 闹钟：开关切换/非法自定义重复被拒后焦点仍在新复选框；开关 aria-label 带时间与标签；每秒刷新文本未变不重写
 * 5 专注分析：删除/清空后焦点接回同位置记录或页标题；删除按钮 aria-label 带日期/模式/时长；页标题可聚焦
 * 6 秒表：重置确认后焦点交给开始/暂停按钮；第 200 次计次按钮禁用时焦点交给开始/暂停按钮
 * 7 设置：步进器 aria-label 带具体设置项名称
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

async function run() {
  /* 1. 心流面板：点击 chip 后节点复用与焦点不丢；音量拖动不重建按钮/页签 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    const durBtn = c.$('#durPresets [data-min="15"]');
    durBtn.focus(); durBtn.click();
    eq(c.doc.activeElement, durBtn, '1 点击时长预设后焦点仍在该预设按钮');
    eq(durBtn.getAttribute('aria-pressed'), 'true', '1 时长预设 aria-pressed 同步为 true');
    eq(c.$('#durVal').textContent, '15 分钟', '1 时长预设更新为 15 分钟');

    const m1 = c.$('#focusModes [data-mode="1"]');
    m1.focus(); m1.click();
    eq(c.doc.activeElement, c.$('#focusModes [data-mode="1"]'), '1 切到深呼吸后焦点跟随页签');
    const rhythmBtn = c.$$('#rhythmSeg [data-rhythm]').filter((b) => !b.classList.contains('active'))[0];
    rhythmBtn.focus(); rhythmBtn.click();
    eq(c.doc.activeElement, rhythmBtn, '1 点击节奏 chip 后焦点不落回 body');
    eq(rhythmBtn.getAttribute('aria-pressed'), 'true', '1 节奏 chip aria-pressed 同步');
    c.$('#ambVol').value = '30';
    c.$('#ambVol').dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(c.doc.activeElement, c.$('#ambVol'), '1 拖动音量后焦点仍在滑块');
    eq(rhythmBtn.parentNode, c.$('#rhythmSeg'), '1 音量变化后节奏按钮未被重建');
    eq(durBtn.parentNode, c.$('#durPresets'), '1 音量变化后时长预设未被重建');
    eq(F.store.get('settings').soundVolume, 0.3, '1 音量设置已写入 store');

    // 切到「发呆」模式展示情绪面板
    const mode5 = c.$('#focusModes [data-mode="5"]');
    mode5.click();
    const moodBtn = c.$$('#moodSeg [data-mood]').filter((b) => !b.classList.contains('active'))[0];
    moodBtn.focus(); moodBtn.click();
    eq(c.doc.activeElement, moodBtn, '1 点击情绪 chip 后焦点不丢');
    eq(moodBtn.getAttribute('aria-pressed'), 'true', '1 情绪 chip aria-pressed 同步');

    const tagBtn = c.$$('#tagSeg [data-tag]').filter((b) => !b.classList.contains('active'))[0];
    tagBtn.focus(); tagBtn.click();
    eq(c.doc.activeElement, tagBtn, '1 点击标签 chip 后焦点不丢');
    eq(tagBtn.getAttribute('aria-pressed'), 'true', '1 标签 chip aria-pressed 同步');

    const ambBtn = c.$$('#ambSeg [data-amb]').filter((b) => !b.classList.contains('active'))[0];
    ambBtn.focus(); ambBtn.click();
    eq(c.doc.activeElement, ambBtn, '1 点击环境音 chip 后焦点不丢');
    eq(ambBtn.getAttribute('aria-pressed'), 'true', '1 环境音 chip aria-pressed 同步');
    eq(F.store.get('settings').soundscape, ambBtn.getAttribute('data-amb'), '1 环境音写入 store');

    const modeNode = c.$('#focusModes [data-mode="5"]');
    c.$('#ambVol').value = '55';
    c.$('#ambVol').dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(modeNode.parentNode, c.$('#focusModes'), '1 音量变化后模式页签 DOM 节点复用');
    eq(c.$('#focusModes [data-mode="5"]'), modeNode, '1 模式页签仍是原节点');
    eq(c.$('#ambSeg [data-amb="' + ambBtn.getAttribute('data-amb') + '"]'), ambBtn, '1 环境音按钮节点复用');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 时钟子页签：鼠标点击后焦点落到新激活标签 */
  {
    const c = createApp('#/clock/alarm');
    const w = c.$('#clockTab-world');
    w.focus(); w.click();
    const nw = c.$('#clockTab-world');
    eq(c.doc.activeElement, nw, '2 点击世界时钟标签后焦点在新标签');
    eq(nw.id, 'clockTab-world', '2 新标签 id 正确');
    eq(nw.getAttribute('aria-selected'), 'true', '2 新标签 aria-selected=true');
    eq(c.$('#clockHost').getAttribute('aria-labelledby'), 'clockTab-world', '2 面板 aria-labelledby 同步');
    const sw = c.$('#clockTab-stopwatch');
    sw.focus(); sw.click();
    eq(c.doc.activeElement, c.$('#clockTab-stopwatch'), '2 点击秒表标签后焦点跟随');
    // 重复点击当前标签：不重建，焦点仍留在该标签
    const cur = c.$('#clockTab-stopwatch');
    cur.focus(); cur.click();
    eq(c.doc.activeElement, cur, '2 重复点击当前标签后焦点保留');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 计时器：暂停/继续/移除焦点、上下文 aria-label、结束响铃不被列表抢焦点 */
  {
    const c = createApp('#/clock/timer');
    const F = c.F;
    c.$('#btnTimerStart').click();
    let p = c.$('.timer-item [data-act="pause"]');
    ok(/5 分钟/.test(p.getAttribute('aria-label') || '') && /暂停/.test(p.getAttribute('aria-label') || ''), '3 暂停按钮 aria-label 带时长与动作');
    p.focus(); p.click();
    const p2 = c.$('.timer-item [data-act="pause"]');
    eq(c.doc.activeElement, p2, '3 暂停后焦点接回同一计时器按钮');
    eq(p2.textContent, '继续', '3 暂停后按钮文案变为继续');
    ok(/继续/.test(p2.getAttribute('aria-label') || '') && /5 分钟/.test(p2.getAttribute('aria-label') || ''), '3 继续按钮 aria-label 同步动作');
    const cancel1 = c.$('.timer-item [data-act="cancel"]');
    ok(/移除/.test(cancel1.getAttribute('aria-label') || '') && /5 分钟/.test(cancel1.getAttribute('aria-label') || ''), '3 移除按钮 aria-label 带时长');

    // 再加一个 3 分钟计时器，移除第 2 个后焦点应落到剩余第 1 个计时器的控件
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '3'; c.$('#tmSec').value = '0';
    c.$('#btnTimerStart').click();
    eq(c.$$('#timerList .timer-item').length, 2, '3 同时存在 2 个计时器');
    const cancel2 = c.$('.timer-item[data-id="2"] [data-act="cancel"]');
    cancel2.focus(); cancel2.click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(c.$$('#timerList .timer-item').length, 1, '3 移除后剩 1 个计时器');
    eq(c.doc.activeElement, c.$('.timer-item[data-id="1"] [data-act="pause"]'), '3 移除第 2 个后焦点落到邻近剩余计时器按钮');

    // 移除最后一个后焦点落到开始计时按钮
    const lastCancel = c.$('.timer-item[data-id="1"] [data-act="cancel"]');
    lastCancel.focus(); lastCancel.click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(c.doc.activeElement, c.$('#btnTimerStart'), '3 移除最后一个计时器后焦点落到开始计时');

    // 到点结束：弹响铃浮层时列表重绘不得把焦点从停止按钮抢走
    c.$('#tmHour').value = '0'; c.$('#tmMin').value = '1'; c.$('#tmSec').value = '0';
    c.$('#btnTimerStart').click();
    c.advance(61000);
    const finishBtn = c.$('.timer-item [data-act="pause"]');
    finishBtn.focus(); finishBtn.click();
    ok(!!c.$('#timerRingOverlay'), '3 到点点击暂停触发响铃浮层');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'timerRingStop', '3 响铃浮层焦点留在停止按钮不被列表抢走');
    c.$('#timerRingStop').click();
    F.pages.timer._test.reset();
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 闹钟：开关焦点与 aria-label；非法自定义重复回滚；每秒刷新不重写未变文本 */
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    F.store.set('alarms', [{ id: 1, hour: 7, minute: 0, repeatMode: 1, repeatDays: [], label: '起床', enabled: true, date: '', ringtone: '系统默认', snoozeMinutes: 10, snoozeTimes: 3 }]);
    let cb = c.$('.alarm-toggle[data-id="1"]');
    eq(cb.getAttribute('aria-label'), '开关闹钟 07:00 起床', '4 开关 aria-label 带时间与标签');
    cb.focus(); cb.checked = false;
    cb.dispatchEvent(new c.window.Event('change', { bubbles: true }));
    await wait();
    cb = c.$('.alarm-toggle[data-id="1"]');
    eq(c.doc.activeElement, cb, '4 关闭闹钟后焦点仍在同一条闹钟开关');
    eq(cb.checked, false, '4 关闭后复选框未勾选');
    eq(F.store.get('alarms')[0].enabled, false, '4 关闭状态写入 store');
    cb.focus(); cb.checked = true;
    cb.dispatchEvent(new c.window.Event('change', { bubbles: true }));
    await wait();
    eq(c.doc.activeElement, c.$('.alarm-toggle[data-id="1"]'), '4 重新开启后焦点仍在开关');

    // 自定义重复一天未选：拒绝开启、恢复未勾选、焦点不丢
    F.store.set('alarms', [{ id: 1, hour: 7, minute: 0, repeatMode: 4, repeatDays: [], label: '起床', enabled: false, date: '', ringtone: '系统默认', snoozeMinutes: 10, snoozeTimes: 3 }]);
    const bad = c.$('.alarm-toggle[data-id="1"]');
    bad.focus(); bad.checked = true;
    bad.dispatchEvent(new c.window.Event('change', { bubbles: true }));
    await wait();
    ok(toastText(c).indexOf('请先编辑闹钟选择每周重复日') >= 0, '4 非法自定义重复给出提示');
    eq(c.$('.alarm-toggle[data-id="1"]').checked, false, '4 非法自定义重复复选框恢复未勾选');
    eq(c.doc.activeElement, c.$('.alarm-toggle[data-id="1"]'), '4 拒绝后焦点仍在开关');

    // 秒刷新文本缓存：同一分钟内重复 refresh 不重写文本节点
    F.store.set('alarms', [{ id: 1, hour: 7, minute: 0, repeatMode: 1, repeatDays: [], label: '起床', enabled: true, date: '', ringtone: '系统默认', snoozeMinutes: 10, snoozeTimes: 3 }]);
    const when = c.$('.alarm-when');
    const whenNode = when.firstChild;
    const nowNode = c.$('#alarmNow').firstChild;
    const dateNode = c.$('#alarmDate').firstChild;
    F.pages.alarm.refresh(); F.pages.alarm.refresh();
    eq(c.$('.alarm-when').firstChild, whenNode, '4 重复刷新未变时下次响铃文本节点不重建');
    eq(c.$('#alarmNow').firstChild, nowNode, '4 重复刷新未变时闹钟当前时间文本节点不重建');
    eq(c.$('#alarmDate').firstChild, dateNode, '4 重复刷新未变时日期文本节点不重建');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 专注分析：删除/清空焦点落点与上下文 aria-label */
  {
    const c = createApp('#/analytics');
    const F = c.F;
    F.store.set('records', [
      { ts: BASE - 1000, mode: 0, minutes: 25, tag: '专注' },
      { ts: BASE - 2000, mode: 1, minutes: 5, tag: '深呼吸' },
      { ts: BASE - 3000, mode: 2, minutes: 15, tag: '放松' }
    ]);
    eq(c.$$('.rec-del').length, 3, '5 有 3 条记录可删');
    ok(/删除 .*专注 25 分钟记录/.test(c.$$('.rec-del')[0].getAttribute('aria-label') || ''), '5 删除按钮 aria-label 带日期/模式/时长');
    ok(/删除 .*深呼吸 5 分钟记录/.test(c.$$('.rec-del')[1].getAttribute('aria-label') || ''), '5 第二条删除按钮 aria-label 有区分');
    const second = c.$$('.rec-del')[1];
    second.focus(); second.click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(c.$$('.rec-del').length, 2, '5 删除后剩 2 条');
    eq(c.doc.activeElement, c.$$('.rec-del')[1], '5 删除后焦点落到同位置下一条记录');
    eq(c.doc.activeElement.tagName, 'BUTTON', '5 删除后焦点在按钮而非 body');

    // 逐条删空：删除最后一条后焦点落页标题
    c.$$('.rec-del')[0].click(); c.$('#modalRoot [data-act="ok"]').click(); await wait();
    c.$$('.rec-del')[0].click(); c.$('#modalRoot [data-act="ok"]').click(); await wait();
    eq(c.$$('.rec-del').length, 0, '5 全部记录已删完');
    eq(c.doc.activeElement, c.$('.page-title'), '5 删空后焦点落到页标题');
    eq(c.$('.page-title').getAttribute('tabindex'), '-1', '5 页标题可编程聚焦');
    eq(c.$('#btnClearRecords'), null, '5 无记录时清空按钮隐藏');

    // 清空全部：按钮消失后焦点落页标题
    F.store.set('records', [{ ts: BASE - 1000, mode: 0, minutes: 25, tag: '专注' }, { ts: BASE - 2000, mode: 0, minutes: 10, tag: '专注' }]);
    c.$('#btnClearRecords').focus(); c.$('#btnClearRecords').click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('records').length, 0, '5 清空全部后记录为 0');
    eq(c.doc.activeElement, c.$('.page-title'), '5 清空全部后焦点落到页标题不悬空');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 秒表：重置与计次上限后焦点落点 */
  {
    const c = createApp('#/clock/stopwatch');
    const sw = c.F.pages.stopwatch;
    c.$('#swToggle').click();
    const r = c.$('#swReset');
    r.focus(); r.click();
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(c.doc.activeElement, c.$('#swToggle'), '6 重置确认后焦点交回开始按钮');
    eq(c.$('#swReset').disabled, true, '6 重置后重置按钮禁用');
    eq(c.$('#swTime').textContent, '00:00.00', '6 重置后时间归零');

    // 第 200 次计次后「计次」按钮禁用，焦点转向开始/暂停
    c.$('#swToggle').click();
    sw._state.laps = Array.from({ length: 199 }, (_, i) => ({ n: i + 1, lapMs: 1000, totalMs: (i + 1) * 1000 }));
    sw._state.lapStart = 199000;
    const lapBtn = c.$('#swLap');
    lapBtn.focus(); lapBtn.click();
    eq(sw._state.laps.length, 200, '6 计次达到 200 上限');
    eq(lapBtn.disabled, true, '6 计满后计次按钮禁用');
    eq(c.doc.activeElement, c.$('#swToggle'), '6 计满后焦点交给开始/暂停按钮');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 7. 设置步进器可访问名称带设置项 */
  {
    const c = createApp('#/settings');
    const minus = c.$('.stepper[data-step="focusMin"] [data-delta="-1"]');
    const plusGoal = c.$('.stepper[data-step="dailyGoal"] [data-delta="1"]');
    eq(minus.getAttribute('aria-label'), '减少默认专注时长', '7 专注时长减少按钮有上下文名称');
    eq(plusGoal.getAttribute('aria-label'), '增加每日目标', '7 每日目标增加按钮有上下文名称');
    const before = c.F.store.get('settings').dailyGoal;
    plusGoal.focus(); plusGoal.click();
    eq(c.F.store.get('settings').dailyGoal, before + 15, '7 每日目标按 15 分钟档位增加');
    eq(c.doc.activeElement, plusGoal, '7 步进器点击后焦点保留');
    eq(c.pageErrors.length, 0, '7 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 8. 版本与资源一致 */
  {
    const config = fs.readFileSync(path.join(ROOT, 'js/data/config.js'), 'utf8');
    ok(/F\.VERSION\s*=\s*'2\.6\.9\.14\.9\.1\.1\.1\.2'/.test(config), '8 config 版本 2.6.9.14.9.1.1.1.2');
    ok(!/\?v=2\.6\.9\.8/.test(HTML) && HTML.indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0, '8 index 无旧版本引用且全部 2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(/flowin-v2\.6\.9\.14\.9\.1\.1\.1\.2/.test(sw), '8 sw 缓存版本 2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '8 离线清单版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '8 离线清单 40 个资源');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(/2\.6\.9\.14\.9\.1\.1\.1\.2/.test(readme), '8 README 同步版本号');
  }

  console.log((fail === 0 ? 'PASS ' : 'FAIL ') + 'hourly12: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });