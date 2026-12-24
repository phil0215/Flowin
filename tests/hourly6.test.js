'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #6（网页端 v2.6.9.14.9.1.1.1.2，基于 v2.6.1）
 * 覆盖：
 *  1 深呼吸暂停中切换节奏：保留已走时间并按新节奏重算呼吸相位（不再无确认清零）
 *  2 屏幕常亮申请失败：不残留持有者、叶片时钟按钮不谎报「常亮已开」，再次点击可重试
 *  3 单次闹钟非法日期（2026-02-31 等）：严格校验并清空，不再出现「摘要说明天/3 月 3 日、实际永不响」
 *  4 弹层打开锁背景滚动、关闭恢复；overlay 关闭后焦点归还触发元素
 *  5 运行中的心流在设置变更/切页返回后环境音与 settings 保持一致
 *  6 aria-pressed 同步（心流 chips / 设置分段按钮）
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/hourly6.test.js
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
  return ctx;
}

async function run() {
  /* 1. 深呼吸暂停中切换节奏：保留已走时间，按新节奏重算相位 */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt;
    c.nav('focus');
    c.$('#focusModes [data-mode="1"]').click();
    c.$('#btnFlowToggle').click(); // 开始深呼吸
    ok(rt.running === true, '1 深呼吸已开始');
    rt.elapsedMs = 18000;
    c.$('#btnFlowToggle').click(); // 暂停
    eq(rt.running, false, '1 已暂停');
    eq(rt.elapsedMs, 18000, '1 暂停时时间仍为 18s');
    c.$('#rhythmSeg [data-rhythm="2"]').click();
    eq(rt.rhythmIndex, 2, '1 切换节奏到 2');
    eq(rt.elapsedMs, 18000, '1 暂停中切节奏不丢已走时间');
    eq(rt.breathText, F.pages.focus._computeBreath(18000).breathText, '1 呼吸提示按新节奏重算');
    eq(rt.breathScale, F.pages.focus._computeBreath(18000).breathScale, '1 呼吸缩放按新节奏重算');
    eq(F.store.get('settings').rhythm, 2, '1 新节奏写入默认设置');
    eq(c.$('#rhythmSeg [data-rhythm="2"]').getAttribute('aria-pressed'), 'true', '1 节奏 aria-pressed 同步');
    eq(c.$('#rhythmSeg [data-rhythm="0"]').getAttribute('aria-pressed'), 'false', '1 非当前节奏 aria-pressed=false');
    eq(c.$('#btnFlowToggle').textContent, '继续', '1 暂停态按钮仍为 继续');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 屏幕常亮申请失败：不残留持有者，可重试 */
  {
    let requests = 0;
    const sentinel = { released: false, release: function () { this.released = true; return Promise.resolve(); } };
    const c = createApp(function (w) {
      Object.defineProperty(w.navigator, 'wakeLock', {
        configurable: true,
        value: {
          request: function () {
            requests++;
            if (requests === 1) return Promise.reject(new Error('denied'));
            return Promise.resolve(sentinel);
          }
        }
      });
    });
    const F = c.F;
    c.nav('flip');
    ok(F.wake.supported, '2 wakeLock 可用');
    c.$('#flipWake').click();
    await wait(5);
    eq(requests, 1, '2 首次申请发出一次');
    eq(F.wake.active('flip'), false, '2 失败后 active 为 false');
    eq(F.wake.owners(), [], '2 失败后 owners 为空');
    eq(c.$('#flipWake').textContent, '保持常亮', '2 失败后按钮不谎报常亮已开');
    ok(c.toastTexts().join(' | ').indexOf('屏幕常亮开启失败') >= 0, '2 失败 toast 可见');
    c.$('#flipWake').click();
    await wait(5);
    eq(requests, 2, '2 再次点击会重试申请');
    eq(F.wake.active('flip'), true, '2 重试成功后 active 为 true');
    eq(c.$('#flipWake').textContent, '常亮已开', '2 重试成功后按钮显示已开');
    c.$('#flipWake').click();
    await wait(5);
    eq(F.wake.active('flip'), false, '2 再点释放');
    ok(sentinel.released === true, '2 锁已释放');
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 单次闹钟非法日期拒收、摘要不再指向错误日期 */
  {
    const c = createApp();
    const F = c.F, U = F.util, AT = F.pages.alarm._test;
    eq(U.isValidDateStr('2028-02-29'), true, '3 闰年 2-29 合法');
    eq(U.isValidDateStr('2026-02-29'), false, '3 平年 2-29 非法');
    eq(U.isValidDateStr('2027-02-31'), false, '3 2-31 非法');
    eq(U.isValidDateStr('2026-13-01'), false, '3 13 月非法');
    eq(U.isValidDateStr('2026-1a-01'), false, '3 非数字非法');
    eq(AT.onceTarget({ date: '2027-02-31', hour: 7, minute: 0 }), null, '3 onceTarget 拒非法日期');
    c.nav('clock/alarm');
    F.store.set('alarms', [{
      id: 91, hour: 7, minute: 0, enabled: true, missed: false, repeatMode: 0, repeatDays: [],
      label: '坏日期', ringtone: '无铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '2027-02-31'
    }]);
    let a = F.store.get('alarms')[0];
    eq(a.date, '', '3 store 清洗非法日期为空');
    eq(AT.onceTarget(a), null, '3 清洗后无非法目标时刻');
    // 正常单次闹钟打开编辑器，写入一个不存在的日期（或浏览器归一化为空）再保存 → 拒绝且不落库
    F.store.set('alarms', [{
      id: 92, hour: 7, minute: 0, enabled: true, missed: false, repeatMode: 0, repeatDays: [],
      label: '正常', ringtone: '无铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '2026-12-24'
    }]);
    c.$('.alarm-item[data-id="92"]').click();
    await wait(5);
    ok(!!c.$('#aeDate'), '3 打开单次闹钟编辑器');
    c.$('#aeDate').value = '2027-02-31';
    c.$('#aeSave').click();
    await wait(5);
    a = F.store.get('alarms')[0];
    eq(a.date, '2026-12-24', '3 非法日期保存被拒，原日期保持不变');
    ok(c.toastTexts().join(' | ').indexOf('请选择有效日期') >= 0, '3 拒绝提示：请选择有效日期');
    ok(!!c.$('#aeTime'), '3 保存失败时编辑器仍打开');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 弹层锁背景滚动 / 关闭还原；overlay 关闭焦点归还 */
  {
    const c = createApp();
    const F = c.F, doc = c.doc;
    c.nav('focus');
    const btn = c.$('#btnFlowToggle');
    btn.focus();
    F.ui.modal({ title: '探测弹层', content: '<p>内容</p>' });
    ok(doc.body.classList.contains('modal-open'), '4 modal 打开时 body 锁滚动');
    c.$('#modalRoot .modal-close').click();
    await wait(5);
    ok(!doc.body.classList.contains('modal-open'), '4 modal 关闭后解锁');
    eq(doc.activeElement, btn, '4 modal 关闭焦点回到触发按钮');
    btn.focus();
    F.ui.overlay('probeOverlay', '<div class="ring-screen"><button type="button" id="probeStop" class="btn primary">停止</button></div>');
    ok(doc.body.classList.contains('modal-open'), '4 overlay 打开时 body 锁滚动');
    eq(doc.activeElement.id, 'probeStop', '4 overlay 主按钮聚焦');
    F.ui.overlayClose('probeOverlay');
    ok(!doc.body.classList.contains('modal-open'), '4 overlay 关闭后解锁');
    eq(doc.activeElement, btn, '4 overlay 关闭焦点回到触发按钮');
    ok(c.pageErrors.length === 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 运行中心流的运行环境音与 settings 一致性（切页去设置恢复默认后再回心流） */
  {
    const c = createApp();
    const F = c.F, rt = F.pages.focus._rt;
    const calls = [];
    let cur = 'none', vol = 0.5, playing = false;
    F.audio.currentAmbient = function () { return cur; };
    F.audio.volume = function () { return vol; };
    F.audio.isPlaying = function () { return playing; };
    F.audio.setAmbient = function (k, v) { calls.push('set:' + k + ':' + v); cur = k; vol = v; playing = true; };
    F.audio.stopAmbient = function () { calls.push('stop'); cur = 'none'; playing = false; };
    c.nav('focus');
    F.store.update('settings', function (s) { const o = Object.assign({}, s); o.soundscape = 'rain'; o.soundVolume = 0.4; return o; });
    c.$('#btnFlowToggle').click(); // 开始运行（应播放雨声）
    eq(rt.running, true, '5 心流运行中');
    ok(calls.indexOf('set:rain:0.4') >= 0, '5 开始时播放雨声 0.4');
    c.nav('settings');
    // 模拟在设置页把环境音恢复默认（none），随后返回心流
    F.store.update('settings', function (s) { const o = Object.assign({}, s); o.soundscape = 'none'; return o; });
    c.nav('focus');
    ok(calls.indexOf('stop') >= 0, '5 回到心流时停止已不在设置里的雨声');
    eq(F.audio.currentAmbient(), 'none', '5 环境音回到 none');
    eq(c.$('#ambSeg [data-amb="none"]').classList.contains('active'), true, '5 心流芯片显示无');
    eq(c.$('#ambSeg [data-amb="none"]').getAttribute('aria-pressed'), 'true', '5 环境音 aria-pressed 同步');
    // 运行中直接点心流芯片切雨声：订阅刷新即生效（不再靠点击处理器重复播两遍）
    c.$('#ambSeg [data-amb="rain"]').click();
    eq(F.audio.currentAmbient(), 'rain', '5 运行中切雨声生效');
    eq(playing, true, '5 播放标志为 true');
    const setCount = calls.filter(function (x) { return x.indexOf('set:rain') === 0; }).length;
    ok(setCount >= 2, '5 切雨声触发播放');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 设置分段按钮 aria-pressed 与版本号 */
  {
    const c = createApp();
    const F = c.F;
    c.nav('settings');
    const segs = c.$$('.seg[data-key] button[data-val]');
    ok(segs.length > 0 && segs.every(function (b) { return b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-pressed') === 'false'; }), '6 设置全部分段按钮均有 aria-pressed');
    const cur = c.$('.seg[data-key="colorMode"] button.active');
    eq(cur && cur.getAttribute('aria-pressed'), 'true', '6 当前主题按钮 aria-pressed=true');
    c.$('.seg[data-key="colorMode"] button[data-val="2"]').click();
    eq(c.$('.seg[data-key="colorMode"] button[data-val="2"]').getAttribute('aria-pressed'), 'true', '6 切深色后 aria-pressed 同步');
    eq(c.$('.seg[data-key="colorMode"] button[data-val="1"]').getAttribute('aria-pressed'), 'false', '6 旧选项 aria-pressed=false');
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '6 版本号 2.6.9.14.9.1.1.1.2');
    ok(c.pageErrors.length === 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('\n每小时吐槽整改 #6（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}

run().catch(function (e) { console.error(e); process.exit(1); });