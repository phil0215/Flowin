'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十二轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 计时器：开始/暂停/取消/到点清理全部基于磁盘最新分片做读-改-写，另一标签页刚新增的计时器不被旧内存覆盖；
 *   5 个上限与 id 基于最新列表判定，不复用 id；到点响铃仍正常触发。
 * 2 世界时钟：添加/删除城市、首城设主城、删主城重算全部基于最新分片合并，另一标签页新增城市与主城不被覆盖；
 *   重复添加/满额以最新磁盘为准（不再被旧内存误判），删主城后 mainCityId 不悬空。
 * 3 闹钟：稍后提醒新增/停止/删除/到点弹出/过期清理由 store.update 合并；开关与编辑保存以最新分片里的目标闹钟为基底，
 *   保留另一标签页对其它闹钟的增删改。
 * 4 版本 2.6.9.14.9.1.1.1.2 与资源清单一致。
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const put = (w, k, v) => w.localStorage.setItem('flowin.v2.' + k, JSON.stringify(v));
const read = (w, k) => JSON.parse(w.localStorage.getItem('flowin.v2.' + k));
const city = (id, name) => ({ id, name, region: '测试', offset: id, tzName: 'Asia/Shanghai', pinyin: name });
const timerObj = (id, running, endAt, remainMs) => ({ id, totalSec: 600, remainMs: remainMs, endAt: running ? endAt : 0, running: !!running });
const alarmObj = (id, label, hour, minute, extra) => Object.assign({ id, hour, minute, enabled: true, missed: false, repeatMode: 1, repeatDays: [], label, ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }, extra || {});
function fireStorage(c, key, area) {
  const ev = new c.window.Event('storage');
  Object.defineProperty(ev, 'key', { value: key });
  if (area) Object.defineProperty(ev, 'storageArea', { value: area });
  c.window.dispatchEvent(ev);
}

function createApp(hash) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors };
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.requestAnimationFrame = function () { return 1; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function () { return 1; };
  window.clearInterval = function () {};
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) { try { F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  ctx.F = F; ctx.doc = window.document;
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  ctx.$$ = (sel) => Array.from(ctx.doc.querySelectorAll(sel));
  ctx.lastToast = () => { const t = ctx.$('.toast'); return t ? t.textContent.trim() : ''; };
  ctx.startTimer = (h, m, s) => {
    ctx.$('#tmHour').value = String(h); ctx.$('#tmMin').value = String(m); ctx.$('#tmSec').value = String(s);
    ctx.$('#btnTimerStart').click();
  };
  return ctx;
}

async function run() {
  /* 1. 计时器多标签页合并 */
  {
    const c = createApp('#/clock/timer');
    const F = c.F;
    F.store.saveNow();
    const now = c.window.Date.now();
    // 另一标签页刚写入 id=5 的计时器（未派发 storage 事件）
    put(c.window, 'timers', [timerObj(5, true, now + 300000, 300000)]);
    c.startTimer(0, 1, 0);
    eq(F.store.get('timers').map((t) => t.id), [5, 6], '1 本页开始计时保留另一页刚写入的计时器并按最新最大 id+1 分配');
    eq(read(c.window, 'timers').map((t) => t.id), [5, 6], '1 合并结果已落盘（5、6 都在）');
    eq(c.$$('#timerList .timer-item').length, 2, '1 列表实时显示两个计时器');
    eq(F.pages.timer._test.ringing(), null, '1 新计时器未误触响铃');

    // 暂停/继续按最新分片合并
    put(c.window, 'timers', [timerObj(5, true, now + 300000, 300000), timerObj(6, true, now + 60000, 60000), timerObj(7, true, now + 120000, 120000)]);
    ok(F.pages.timer._test.toggleTimer(6), '1 toggleTimer 找到目标计时器');
    eq(F.store.get('timers').map((t) => t.id), [5, 6, 7], '1 暂停目标计时器时保留另一页新写入的 id=7');
    eq(F.store.get('timers').filter((t) => t.id === 6)[0].running, false, '1 目标计时器 6 已暂停');
    eq(read(c.window, 'timers').map((t) => t.running), [true, false, true], '1 暂停合并结果落盘且不误改 5/7');

    // 上限按最新磁盘 5 个判定：本地只有 3 个也不能再加成 6 个
    put(c.window, 'timers', [1, 2, 3, 4, 5].map((id) => timerObj(id, true, now + 300000, 300000)));
    c.startTimer(0, 2, 0);
    eq(F.store.get('timers').length, 5, '1 磁盘已有 5 个计时器时拒绝启动第 6 个');
    eq(c.lastToast().indexOf('最多同时运行 5 个计时器') >= 0, true, '1 满额提示明确');
    eq(read(c.window, 'timers').length, 5, '1 满额拒绝后磁盘仍保持 5 个');

    // 取消只删目标，保留另一页写入的其它计时器
    put(c.window, 'timers', [timerObj(2, true, now + 60000, 60000), timerObj(3, true, now + 90000, 90000), timerObj(4, true, now + 120000, 120000)]);
    F.pages.timer._test.cancelTimer(3);
    eq(F.store.get('timers').map((t) => t.id), [2, 4], '1 取消 3 时保留另一页的 2 与 4');
    eq(read(c.window, 'timers').map((t) => t.id), [2, 4], '1 取消合并结果落盘');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 1b. 到点清理读最新分片：清掉已到点的本页计时器、保留另一页刚新增的计时器并正常响铃 */
  {
    const c = createApp('#/clock/timer');
    const F = c.F;
    F.store.saveNow();
    const base = c.window.Date.now();
    c.startTimer(0, 0, 1);
    const own = F.store.get('timers');
    eq(own.length, 1, '1b 先启动 1 秒计时器');
    put(c.window, 'timers', [own[0], timerObj(9, true, base + 120000, 120000)]);
    c.window.Date.now = function () { return base + 5000; };
    F.pages.timer.tick();
    eq(F.store.get('timers').map((t) => t.id), [9], '1b 到点清理只移除已结束的 1 号，保留另一页新增的 9 号');
    eq(read(c.window, 'timers').map((t) => t.id), [9], '1b 清理结果落盘');
    ok(F.pages.timer._test.ringing() && F.pages.timer._test.ringing().id === 1, '1b 到点的 1 号进入响铃浮层');
    eq(c.$('#timerRingOverlay') !== null, true, '1b 响铃浮层已渲染');
    eq(c.pageErrors.length, 0, '1b 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 世界时钟多标签页合并 */
  {
    const c = createApp('#/clock/world');
    const F = c.F;
    const W = F.pages.world;
    F.store.saveNow();
    eq(F.store.get('cities').map((x) => x.name), ['北京', '伦敦', '巴黎'], '2 默认城市基线');

    // 另一页已删除伦敦（只剩北京），本页内存仍有伦敦：再次添加伦敦必须以磁盘为准，不能被旧内存误判为已添加
    put(c.window, 'cities', [city(1, '北京')]);
    put(c.window, 'mainCityId', 1);
    eq(W._addCityByName('伦敦'), true, '2 磁盘已删伦敦但本页内存残留时仍能重新添加');
    eq(F.store.get('cities').map((x) => x.name), ['北京', '伦敦'], '2 重新添加伦敦与磁盘北京合并');
    eq(F.store.get('cities').map((x) => x.id), [1, 2], '2 新城市 id 基于最新列表最大 id+1');
    eq(read(c.window, 'cities').map((x) => x.name), ['北京', '伦敦'], '2 城市合并结果落盘');
    eq(F.store.get('mainCityId'), 1, '2 非空列表添加城市不抢主城');

    // 另一页刚添加东京，本页再添纽约：保留东京且 id 不冲突
    put(c.window, 'cities', [city(1, '北京'), city(2, '东京')]);
    eq(W._addCityByName('纽约'), true, '2 另一页已加东京时本页添加纽约成功');
    eq(F.store.get('cities').map((x) => x.name), ['北京', '东京', '纽约'], '2 东京与纽约都保留');
    eq(F.store.get('cities').map((x) => x.id), [1, 2, 3], '2 纽约分配 id=3 不复用东京的 2');
    eq(c.$$('.city-card').length, 2, '2 主城北京下方显示东京与纽约两张卡');
    eq(c.$('.world-name').textContent, '北京', '2 主城仍为北京');

    // 空列表第一个城市自动成为主城（mainCityId 磁盘仍为 0 的边界）
    put(c.window, 'cities', []);
    put(c.window, 'mainCityId', 0);
    eq(W._addCityByName('巴黎'), true, '2 空列表添加巴黎成功');
    eq(F.store.get('cities').map((x) => x.name), ['巴黎'], '2 空列表合并后只有巴黎');
    eq(F.store.get('mainCityId'), 1, '2 首城巴黎自动成为主城');
    eq(read(c.window, 'mainCityId'), 1, '2 主城 id 落盘为 1');
    eq(c.$('.world-name').textContent, '巴黎', '2 界面主城卡显示巴黎');

    // 删除主城：另一页新增的东京必须在，且主城按剩余城市重算
    put(c.window, 'cities', [city(1, '北京'), city(2, '东京'), city(3, '巴黎')]);
    put(c.window, 'mainCityId', 1);
    W._deleteCity(1);
    eq(F.store.get('cities').map((x) => x.name), ['东京', '巴黎'], '2 删除北京时保留另一页新增的东京与巴黎');
    eq(read(c.window, 'cities').map((x) => x.name), ['东京', '巴黎'], '2 删除主城合并结果落盘');
    eq(F.store.get('mainCityId'), 2, '2 主城删除后 mainCityId 自动重算为剩余首城东京(2)');
    eq(read(c.window, 'mainCityId'), 2, '2 重算后的主城落盘');
    eq(c.$('.world-name').textContent, '东京', '2 界面主城卡切到东京');

    // 删除副城市：另一页新增/修改的其它城市保留
    put(c.window, 'cities', [city(2, '东京'), city(3, '巴黎'), city(4, '纽约')]);
    put(c.window, 'mainCityId', 2);
    W._deleteCity(3);
    eq(F.store.get('cities').map((x) => x.id), [2, 4], '2 删除副城市巴黎后东京与另一页的纽约保留');
    eq(F.store.get('mainCityId'), 2, '2 删除副城市不影响主城');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 闹钟稍后提醒与开关合并 */
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    const A = F.pages.alarm._test;
    F.store.set('alarms', [alarmObj(1, '本页响铃', 8, 0), alarmObj(9, '别页稍后', 9, 0)]);
    F.store.saveNow();
    const now = c.window.Date.now();
    A.startRinging(F.store.get('alarms')[0], 2);
    // 另一页刚写入 alarmId=9 的稍后提醒（未派发 storage 事件）
    put(c.window, 'snooze', [{ fireAt: now + 600000, alarmId: 9, left: 1, createdAt: now }]);
    A.snoozeRing();
    eq(A.ringing(), null, '3 点击稍后提醒后本页响铃结束');
    eq(F.store.get('snooze').map((x) => x.alarmId).sort(), [1, 9], '3 本页新增 alarmId=1 的稍后提醒并保留另一页的 alarmId=9');
    eq(read(c.window, 'snooze').map((x) => x.alarmId).sort(), [1, 9], '3 稍后提醒合并结果落盘');
    eq(F.store.get('snooze').filter((x) => x.alarmId === 1)[0].left, 1, '3 本页稍后提醒剩余次数正确（2→1）');

    // stopRing 只清当前闹钟的 snooze，另一页新加入的不受影响
    put(c.window, 'snooze', [
      { fireAt: now + 500000, alarmId: 1, left: 1, createdAt: now },
      { fireAt: now + 700000, alarmId: 9, left: 1, createdAt: now }
    ]);
    A.startRinging(F.store.get('alarms')[0], 1);
    A.stopRing();
    eq(A.ringing(), null, '3 停止响铃后 ringing 清空');
    eq(F.store.get('snooze').map((x) => x.alarmId), [9], '3 停止响铃只删 alarmId=1 的稍后提醒，保留 alarmId=9');
    eq(read(c.window, 'snooze').map((x) => x.alarmId), [9], '3 停止响铃后的 snooze 已落盘');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3b. 稍后提醒到点弹出：从最新分片只取到点的一条，保留另一页同时写入的未来提醒 */
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    const A = F.pages.alarm._test;
    const now = c.window.Date.now();
    const d = new Date(now);
    const farH = (d.getHours() + 5) % 24, farM = (d.getMinutes() + 37) % 60;
    F.store.set('alarms', [alarmObj(9, '到点闹钟', farH, farM), alarmObj(1, '未来稍后', (farH + 1) % 24, farM)]);
    F.store.set('snooze', [{ fireAt: now - 1000, alarmId: 9, left: 2, createdAt: now - 120000 }]);
    F.store.saveNow();
    // 另一页刚写入一条未来的 alarmId=1 稍后提醒到磁盘（未派发 storage 事件）
    put(c.window, 'snooze', [
      { fireAt: now - 1000, alarmId: 9, left: 2, createdAt: now - 120000 },
      { fireAt: now + 600000, alarmId: 1, left: 1, createdAt: now }
    ]);
    A.checkAlarms(new Date(now));
    ok(A.ringing() && A.ringing().alarm.id === 9, '3b 到点的 alarmId=9 稍后提醒进入响铃');
    eq(F.store.get('snooze').map((x) => x.alarmId), [1], '3b 弹出到点条目后保留另一页写入的未来 alarmId=1');
    eq(read(c.window, 'snooze').map((x) => x.alarmId), [1], '3b 剩余稍后提醒已落盘');
    eq(c.pageErrors.length, 0, '3b 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3c. 开关闹钟以最新分片为基底：保留另一页新增/删除的其它闹钟 */
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    const A = F.pages.alarm._test;
    F.store.set('alarms', [alarmObj(1, '本页旧一', 8, 0), alarmObj(2, '本页旧二', 9, 0)]);
    F.store.saveNow();
    put(c.window, 'alarms', [alarmObj(1, '别页改一', 8, 30), alarmObj(9, '别页新九', 10, 0)]);
    ok(A.toggleAlarm(1, false), '3c 关闭闹钟 1 返回成功');
    eq(F.store.get('alarms').map((x) => x.label), ['别页改一', '别页新九'], '3c 开关后保留另一页对闹钟 1 的改时与新增的闹钟 9');
    eq(F.store.get('alarms').filter((x) => x.id === 1)[0].enabled, false, '3c 闹钟 1 已关闭');
    eq(F.store.get('alarms').filter((x) => x.id === 1)[0].hour, 8, '3c 兼容旧字段');
    eq(F.store.get('alarms').filter((x) => x.id === 1)[0].minute, 30, '3c 以最新分片的 8:30 为基底，不退回旧的 8:00');
    eq(read(c.window, 'alarms').map((x) => x.label), ['别页改一', '别页新九'], '3c 开关合并结果落盘');
    eq(c.pageErrors.length, 0, '3c 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 版本与资源清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '4 F.VERSION 为 2.6.9.14.9.1.1.1.2');
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    eq((idx.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length, 35, '4 index.html 35 处引用 2.6.9.14.9.1.1.1.2');
    ok(idx.indexOf('?v=2.6.9.14.4"') < 0, '4 index.html 无旧版本查询串');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0 || sw.indexOf("CACHE_VERSION='flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '4 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '4 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '4 离线清单 40 个资源');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(readme.indexOf('round22_local.test.js') >= 0 && readme.indexOf('2.6.9.14.9.1.1.1.2') >= 0, '4 README 同步版本与 round22 说明');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('本地深度复查第二十二轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run().catch(function (e) { console.error(e); process.exitCode = 1; });