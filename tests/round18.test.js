'use strict';
/* 随心流 Flowin v2 · 云主机第十八轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 本轮只修功能地基，不改颜色 / 模板：
 *  1 坏数据隔离区有界：同键最多留 3 份、全部坏键最多 20 份，配额满时先淘汰最旧坏键，不再反复损坏吃满存储
 *  2 配额满时非 records 分片写入失败：同步裁剪内存记录到 600 条、落盘并重试原分片一次，设置/闹钟不再静默丢写
 *  3 跟随系统的深浅切换：主题层广播 theme:change，顶栏月亮/太阳图标与无障碍标签不再停留在旧系统态
 *  4 世界时钟窄屏日期：星期三不再被拆成孤零零的一个字换行
 *  5 残缺备份仅含城市/主城时不掐断正在运行的专注与秒表；含设置/记录/闹钟/计时器时仍按原逻辑复位
 *  6 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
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

function createApp(preload, hash, startNow) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || ''), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, intervals: new Map(), intervalSeq: 0, rafs: new Map(), rafSeq: 0 };
  let fakeNow = startNow || BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafs.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.advance = (ms) => { fakeNow += ms; };
  ctx.flushFrame = () => { const cbs = Array.from(ctx.rafs.values()); ctx.rafs.clear(); for (const cb of cbs) { try { cb(fakeNow); } catch (e) { pageErrors.push('raf: ' + e.message); } } };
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
  return ctx;
}
const wait = () => new Promise((r) => setTimeout(r, 0));

async function run() {
  /* 1. 坏数据隔离区有界 */
  {
    const c = createApp();
    const F = c.F;
    for (let i = 0; i < 5; i++) { c.advance(1); F.storage.quarantine('settings', '{bad' + i); }
    const keys = F.storage.scan().keys.filter((k) => k.indexOf('flowin.v2.bad.settings.') === 0).sort();
    eq(keys.length, 3, '1 同一键最多保留最近 3 份坏数据');
    eq(keys.map((k) => c.window.localStorage.getItem(k)), ['{bad2', '{bad3', '{bad4'], '1.1 保留的是最新 3 份坏数据');
    for (let i = 0; i < 25; i++) { c.advance(1); F.storage.quarantine('k' + i, '{x'); }
    const all = F.storage.scan().keys.filter((k) => k.indexOf('flowin.v2.bad.') === 0);
    eq(all.length, 20, '1.2 全部坏键上限 20 份，不会无限增长');
    c.window.localStorage.setItem('flowin.v2.records', '{oops');
    eq(F.storage.get('records', []), [], '1.3 坏数据读取仍回退默认值');
    const all2 = F.storage.scan().keys.filter((k) => k.indexOf('flowin.v2.bad.') === 0);
    ok(all2.length <= 20, '1.4 隔离新坏数据后仍不超过 20 份');
    ok(c.pageErrors.length === 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 配额满：设置写失败 → 裁剪记录 600 条落盘 → 重试设置成功 */
  {
    const c = createApp();
    const F = c.F;
    const recs = [];
    for (let i = 0; i < 1000; i++) recs.push({ ts: BASE - (i + 1) * 1000, mode: 0, minutes: 1, tag: '专注' });
    F.store.set('records', recs, { silent: true });
    F.store.flushOne('records');
    const origSet = F.storage.set;
    const calls = [];
    let failSettings = 1;
    F.storage.set = function (name, val) {
      calls.push(name + ':' + (Array.isArray(val) ? val.length : 'x'));
      if (name === 'settings' && failSettings > 0) { failSettings--; return false; }
      if (name === 'records' && Array.isArray(val) && val.length > 600) return false;
      return origSet.call(F.storage, name, val);
    };
    F.store.set('settings', Object.assign({}, F.store.get('settings'), { soundEnabled: false }));
    eq(calls.slice(0, 3), ['settings:x', 'records:600', 'settings:x'], '2 设置写失败后先落盘 600 条记录再重试设置一次');
    eq(F.store.get('records').length, 600, '2.1 内存记录同步裁剪到 600 条');
    eq(F.storage.get('settings').soundEnabled, false, '2.2 重试后设置真实落盘，刷新不回退');
    eq(F.storage.get('records').length, 600, '2.3 存储记录也为 600 条');
    eq(F.store.get('records')[0].ts, BASE - 1000, '2.4 保留最新记录在队首');
    calls.length = 0;
    F.store.set('records', recs.slice(0, 10), { silent: true });
    F.store.flushOne('records');
    calls.length = 0;
    F.storage.set = function (name, val) {
      calls.push(name + ':' + (Array.isArray(val) ? val.length : 'x'));
      if (name === 'settings') return false;
      return origSet.call(F.storage, name, val);
    };
    F.store.set('settings', Object.assign({}, F.store.get('settings'), { showSecond: false }));
    eq(calls, ['settings:x'], '2.5 记录 ≤600 条时设置写失败不重复裁剪或盲目重试');
    eq(F.store.get('records').length, 10, '2.6 记录保持 10 条');
    F.storage.set = origSet;
    ok(c.pageErrors.length === 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 跟随系统 → 深色：图标与无障碍标签同步 */
  {
    const c = createApp();
    const F = c.F;
    eq(c.$('#btnTheme').getAttribute('aria-label'), '切换为深色模式', '3 初始浅色，按钮提示切深色');
    F.store.update('settings', (s) => Object.assign({}, s, { colorMode: 0 }));
    c.window.matchMedia = function (q) { return { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
    F.theme.init();
    eq(c.doc.documentElement.dataset.theme, 'dark', '3.1 系统深色生效');
    eq(c.$('#btnTheme').getAttribute('aria-label'), '切换为浅色模式', '3.2 顶栏按钮标签同步为切换浅色');
    eq(c.$('#btnTheme').getAttribute('title'), '切换为浅色模式', '3.3 顶栏按钮 title 同步');
    eq(c.$('meta[name="theme-color"]').getAttribute('content'), '#1D2129', '3.4 theme-color 同步深色');
    ok(c.pageErrors.length === 0, '3 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 世界时钟窄屏日期不拆开「星期三」 */
  {
    const css = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    ok(/\.world-date\s*\{\s*word-break:\s*keep-all;\s*\}/.test(css), '4 世界时钟主城日期设置 keep-all，星期三不会被拆成单字换行');
  }

  /* 5. 残缺备份仅含城市：不停止运行中的专注 / 秒表；含设置时仍复位 */
  {
    const c = createApp(undefined, '#/focus');
    const F = c.F, rt = F.pages.focus._rt;
    c.$('#btnFlowToggle').click();
    ok(rt.running === true, '5 专注已开始');
    c.nav('clock/stopwatch');
    const sw = F.pages.stopwatch._state;
    c.$('#swToggle').click();
    ok(sw.running === true, '5 秒表已开始');
    F.pages.focus._saveSession(true);
    F.pages.stopwatch._saveSession(true);
    c.nav('settings');
    const b = F.backup.exportData();
    const partial = { app: 'Flowin', schema: b.schema, data: { cities: b.data.cities.slice(0, 2) } };
    const toasts = [];
    const origToast = F.ui.toast;
    F.ui.toast = function (msg, opts) { toasts.push(String(msg)); return origToast.call(F.ui, msg, opts); };
    F.pages.settings._activeImport(JSON.stringify(partial));
    c.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(F.store.get('cities').length, 2, '5.1 城市按残缺备份导入 2 个');
    ok(rt.running === true, '5.2 仅导入城市不会停止正在运行的专注');
    ok(sw.running === true, '5.3 仅导入城市不会停止正在运行的秒表');
    ok(c.window.localStorage.getItem('flowin.v2.focusSession') !== null, '5.4 focusSession 会话键保留');
    ok(c.window.localStorage.getItem('flowin.v2.swSession') !== null, '5.5 swSession 会话键保留');
    ok(toasts.some((t) => t.indexOf('仅导入：城市') >= 0), '5.6 toast 仍标明仅导入城市');
    ok(c.pageErrors.length === 0, '5 无页面错误 ' + c.pageErrors.join('|'));

    const c2 = createApp(undefined, '#/focus');
    const F2 = c2.F, rt2 = F2.pages.focus._rt;
    c2.$('#btnFlowToggle').click();
    c2.nav('settings');
    const b2 = F2.backup.exportData();
    const partial2 = { app: 'Flowin', schema: b2.schema, data: { settings: b2.data.settings } };
    F2.pages.settings._activeImport(JSON.stringify(partial2));
    c2.$('#modalRoot [data-act="ok"]').click();
    await wait();
    eq(rt2.running, false, '5.7 仅导入设置仍按原逻辑复位运行中的专注');
    eq(c2.window.localStorage.getItem('flowin.v2.focusSession'), null, '5.8 仅导入设置清除旧 focusSession');
    const r = F2.backup.importData({ app: 'Flowin', schema: b2.schema, data: { cities: b2.data.cities.slice(0, 1) } });
    ok(r.ok && r.affectsRuntime === false, '5.9 importData 标记城市备份不影响运行态');
    ok(/主城、闹钟、稍后提醒/.test(fs.readFileSync(path.join(ROOT, 'js/pages/settings.js'), 'utf8')), '5.10 设置说明/确认文案含主城，分片清单如实');
    ok(c2.pageErrors.length === 0, '5.11 无页面错误 ' + c2.pageErrors.join('|'));
  }

  /* 6. 版本与资源一致 */
  {
    eq(SCRIPTS.length > 0 && HTML.indexOf('js/app.js?v=2.6.9.14.9.1.1.1.2') >= 0, true, '6 index 资源带 v2.6.9.14.9.1.1.1.2');
    const F = createApp().F;
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '6.1 F.VERSION=2.6.9.14.9.1.1.1.2');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("'flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '6.2 sw 缓存版本 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '6.3 离线清单版本 2.6.9.14.9.1.1.1.2');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok(readme.indexOf('2.6.9.14.9.1.1.1.2') >= 0 && readme.indexOf('round18.test.js') >= 0, '6.4 README 版本与 round18 说明更新');
  }

  console.log((fail ? 'FAIL' : 'PASS') + ' round18: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });
