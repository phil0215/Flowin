'use strict';
/* 随心流 Flowin v2 · 每小时整改 #19（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 storage 事件：别的标签页落盘的闹钟/设置实时进入本页内存与界面，且不回写 localStorage
 * 2 派生依赖：远端删主城自动重算主城市；远端删闹钟清掉悬空稍后提醒
 * 3 本页防抖未落盘（环境音滑杆）时不被远端设置覆盖；落盘后恢复接收
 * 4 store.update 先读磁盘最新分片再应用修改（读-改-写），不与另一个标签页互相覆盖
 * 5 闹钟弹层新增走 store.update：即便远端写入的 storage 事件还没送达，也保留另一标签页刚保存的闹钟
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const put = (w, k, v) => w.localStorage.setItem('flowin.v2.' + k, JSON.stringify(v));
const read = (w, k) => JSON.parse(w.localStorage.getItem('flowin.v2.' + k));
const alarm = (id, label, hour, minute) => ({ id, hour, minute, enabled: true, missed: false, repeatMode: 1, repeatDays: [], label, ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' });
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
  return ctx;
}

async function run() {
  /* 1. 远端 alarms 落盘 → storage 事件实时同步状态、列表 DOM 与焦点，不回写 */
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    F.store.saveNow();
    const writes = [];
    const orig = F.storage.set;
    F.storage.set = function (name, v) { writes.push(name); return orig.call(F.storage, name, v); };
    put(c.window, 'alarms', [alarm(1, '另一页', 6, 30)]);
    fireStorage(c, 'flowin.v2.alarms');
    eq(F.store.get('alarms').map((a) => a.label), ['另一页'], '1 本页内存同步另一标签页的闹钟');
    eq(c.$$('#alarmList .alarm-item').length, 1, '1 当前闹钟列表实时重绘');
    ok(c.$('#alarmList').textContent.indexOf('另一页') >= 0, '1 闹钟列表文案显示另一页新增的闹钟');
    eq(writes, [], '1 同步事件不触发回写，不会形成回声写');
    eq(F.store.isDirty('alarms'), false, '1 已同步分片不再标记待写');
    // 连续第二次远端更新覆盖为新列表
    put(c.window, 'alarms', [alarm(1, '另一页', 6, 30), alarm(2, '第二只', 7, 45)]);
    fireStorage(c, 'flowin.v2.alarms');
    eq(c.$$('#alarmList .alarm-item').length, 2, '1 后续远端更新继续实时同步 2 只闹钟');
    // 无关键与会话存储事件不处理
    put(c.window, 'alarms', []);
    fireStorage(c, 'flowin.v2.unrelated');
    eq(F.store.get('alarms').length, 2, '1 无关 storage 键不影响业务分片');
    fireStorage(c, 'flowin.v2.alarms', c.window.sessionStorage);
    eq(F.store.get('alarms').length, 2, '1 sessionStorage 事件不影响 localStorage 分片');
    // 坏远端数据清洗后回退默认，不抛错
    c.window.localStorage.setItem('flowin.v2.alarms', '{bad');
    fireStorage(c, 'flowin.v2.alarms');
    eq(F.store.get('alarms').length, 0, '1 坏 JSON 远端更新清洗为空列表且不抛错');
    eq(writes, [], '1 全程同步事件 0 次回写');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 远端 settings / cities / alarms 触发主题、主城与稍后提醒依赖同步 */
  {
    const c = createApp('#/settings');
    const F = c.F;
    F.store.saveNow();
    const base = Object.assign({}, F.store.get('settings'));
    put(c.window, 'settings', Object.assign({}, base, { colorMode: 2, fontScale: 1, dailyGoal: 90 }));
    fireStorage(c, 'flowin.v2.settings');
    eq(F.store.get('settings').dailyGoal, 90, '2 远端设置值进入本页内存');
    eq(c.doc.documentElement.dataset.theme, 'dark', '2 远端切换深色后本页主题同步');
    eq(c.doc.documentElement.dataset.font, 'lg', '2 远端大字号同步');
    eq(c.$('#btnTheme').getAttribute('aria-label'), '切换为浅色模式', '2 顶栏主题按钮无障碍标签同步');
    eq(c.$('.stepper[data-step="dailyGoal"] .stepper-val').textContent, '90 分钟', '2 设置页每日目标读数同步');

    // 远端 mainCityId=2 → 2 被移除后自动重算为剩余首城
    put(c.window, 'cities', [
      { id: 1, name: '北京', region: '中国', offset: 8, tzName: 'Asia/Shanghai', pinyin: 'beijing' },
      { id: 2, name: '伦敦', region: '英国', offset: 0, tzName: 'Europe/London', pinyin: 'lundun' }
    ]);
    put(c.window, 'mainCityId', 2);
    fireStorage(c, 'flowin.v2.mainCityId');
    eq(F.store.get('mainCityId'), 2, '2 远端主城市 id 同步为 2');
    put(c.window, 'cities', [
      { id: 1, name: '北京', region: '中国', offset: 8, tzName: 'Asia/Shanghai', pinyin: 'beijing' }
    ]);
    fireStorage(c, 'flowin.v2.cities');
    eq(F.store.get('mainCityId'), 1, '2 远端删掉当前主城后主城市自动重算为剩余首城 1');

    // 稍后提醒引用被远端删除的闹钟 → 过滤悬空引用
    put(c.window, 'alarms', [alarm(1, '将上稍后提醒', 8, 0)]);
    fireStorage(c, 'flowin.v2.alarms');
    put(c.window, 'snooze', [{ fireAt: Date.now() + 60000, alarmId: 1, left: 2 }]);
    fireStorage(c, 'flowin.v2.snooze');
    eq(F.store.get('snooze').length, 1, '2 远端稍后提醒在闹钟存在时保留');
    put(c.window, 'alarms', [alarm(2, '新闹钟', 8, 0)]);
    fireStorage(c, 'flowin.v2.alarms');
    eq(F.store.get('snooze').length, 0, '2 远端删掉闹钟 1 后引用它的稍后提醒被清掉');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 本页滑杆防抖未落盘时不让远端 settings 覆盖；落盘后恢复同步 */
  {
    const c = createApp('#/focus');
    const F = c.F;
    F.store.saveNow();
    const slider = c.$('#ambVol');
    slider.value = '25';
    slider.dispatchEvent(new c.window.Event('input', { bubbles: true }));
    eq(F.store.get('settings').soundVolume, 0.25, '3 本页拖动环境音音量即时为 0.25');
    eq(F.store.isDeferred('settings'), true, '3 settings 处于防抖未落盘状态');
    put(c.window, 'settings', Object.assign({}, F.store.get('settings'), { soundVolume: 0.9, dailyGoal: 90, colorMode: 2 }));
    fireStorage(c, 'flowin.v2.settings');
    eq(F.store.get('settings').soundVolume, 0.25, '3 防抖窗口内本页音量不被远端覆盖');
    eq(F.store.get('settings').dailyGoal, 60, '3 防抖窗口内该分片整体暂不收远端值');
    F.store.flushOne('settings');
    eq(read(c.window, 'settings').soundVolume, 0.25, '3 松手/兜底落盘写入本页音量');
    // 落盘后本地锁解除，下一条远端事件恢复同步
    put(c.window, 'settings', Object.assign({}, read(c.window, 'settings'), { dailyGoal: 75 }));
    fireStorage(c, 'flowin.v2.settings');
    eq(F.store.get('settings').dailyGoal, 75, '3 本页落盘后恢复接收远端 settings');
    eq(c.pageErrors.length, 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. store.update 先读磁盘最新分片：同刻另一页已写盘但事件未到时也不丢对方数据 */
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    F.store.saveNow();
    put(c.window, 'alarms', [alarm(5, '别页已落盘', 6, 30)]);
    F.store.update('alarms', (list) => list.concat([alarm(6, '本页追加', 7, 45)]));
    eq(F.store.get('alarms').map((a) => a.label), ['别页已落盘', '本页追加'], '4 update 基于磁盘最新列表追加，不覆盖别页闹钟');
    eq(read(c.window, 'alarms').map((a) => a.label), ['别页已落盘', '本页追加'], '4 合并结果落盘');
    eq(c.pageErrors.length, 0, '4 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 5. 闹钟弹层新增：未收到 storage 事件也能合并另一页落盘的闹钟；事件已到也保留弹层与双方闹钟 */
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    F.store.saveNow();
    c.$('#btnAddAlarm').click();
    await wait(0);
    put(c.window, 'alarms', [alarm(5, '别页闹钟', 6, 30)]);
    // 故意不派发 storage：模拟同一刻两页先后落盘、事件还没送达
    c.$('#aeTime').value = '07:45';
    c.$('#aeRepeat').value = '1';
    c.$('#aeLabel').value = '本页闹钟';
    c.$('#aeSave').click();
    await wait(0);
    eq(F.store.get('alarms').map((a) => a.label), ['别页闹钟', '本页闹钟'], '5 弹层保存保留别页已落盘闹钟并追加本页闹钟');
    eq(F.store.get('alarms').map((a) => a.id), [5, 6], '5 新闹钟 id 基于最新列表最大 id+1，不复用别页 id');
    eq(read(c.window, 'alarms').map((a) => a.label), ['别页闹钟', '本页闹钟'], '5 两页合并结果已落盘');
    eq(c.$('#modalRoot').querySelector('.modal-backdrop'), null, '5 保存后弹层关闭');
    eq(c.doc.activeElement && c.doc.activeElement.getAttribute('data-id'), '6', '5 焦点接到新保存的闹钟卡片');
  }
  {
    const c = createApp('#/clock/alarm');
    const F = c.F;
    F.store.saveNow();
    c.$('#btnAddAlarm').click();
    await wait(0);
    // 弹层打开期间收到远端更新：弹层不被关闭，底表同步；保存后两只都在
    put(c.window, 'alarms', [alarm(2, '远端先到', 8, 0)]);
    fireStorage(c, 'flowin.v2.alarms');
    eq(c.$('#modalRoot').querySelector('.modal-backdrop') !== null, true, '5 弹层打开期间远端更新不关闭弹层');
    c.$('#aeTime').value = '09:15';
    c.$('#aeRepeat').value = '1';
    c.$('#aeLabel').value = '弹层后存';
    c.$('#aeSave').click();
    await wait(0);
    eq(F.store.get('alarms').map((a) => a.label), ['远端先到', '弹层后存'], '5 弹层打开期间远端新增与本页新增都保留');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 6. 版本 2.6.9.14.9.1.1.1.2 与资源清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '6 F.VERSION 为 2.6.9.14.9.1.1.1.2');
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    eq((idx.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length, 35, '6 index.html 35 处引用 2.6.9.14.9.1.1.1.2');
    ok(idx.indexOf('src="js/data/config.js?v=2.6.9.14.9.1.1.1.2"') >= 0, '6 config.js 查询串已更新');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0 || sw.indexOf("CACHE_VERSION='flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6 sw.js 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '6 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(readme.indexOf('hourly19.test.js') >= 0 && readme.indexOf('2.6.9.14.9.1.1.1.2') >= 0, '6 README 同步版本与 hourly19 说明');
    eq(c.pageErrors.length, 0, '6 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('每小时整改 #19（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error('测试脚本异常：', e); process.exit(2); });