'use strict';
/* 随心流 Flowin v2 · 本地深度复查第二十三轮（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 心流多标签页：同一浏览器两个标签页不会各自恢复运行、各自到点 complete()；
 *   拥有者用短租约推进/结算/响铃/写记录，第二页只做只读镜像，不写盘不重复响铃不重复记录。
 * 2 心流观察者：刷新时已过期会话不越权补记记录；观察者本地外推秒数不落盘；点暂停/开始/改模式先接管拥有权。
 * 3 心流交接：拥有者关页释放租约后观察者无缝接手继续跑；拥有者崩溃租约过期后观察者接手；空闲页看到另一页开跑自动跟随。
 * 4 跨标签页清空/导入：会话键被删即停表复位，pagehide 不得把旧会话/空会话写回复活。
 * 5 秒表多标签页：storage 事件镜像运行/计次/暂停；操作前读取-改-写不丢另一页计次；关页不覆盖最新快照、清空后不复活。
 * 6 版本 2.6.9.14.9.1.1.1.2 与资源清单一致。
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
const P = 'flowin.v2.';
const put = (w, k, v) => w.localStorage.setItem(P + k, JSON.stringify(v));
const read = (w, k) => JSON.parse(w.localStorage.getItem(P + k));
function fireStorage(c, key) {
  const ev = new c.window.Event('storage');
  Object.defineProperty(ev, 'key', { value: key });
  c.window.dispatchEvent(ev);
}
function cloneAll(srcWin, dstWin) {
  const s = srcWin.localStorage, d = dstWin.localStorage;
  for (let i = d.length - 1; i >= 0; i--) {
    const k = d.key(i);
    if (k && k.indexOf(P) === 0) d.removeItem(k);
  }
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k && k.indexOf(P) === 0) d.setItem(k, s.getItem(k));
  }
}
function copyRaw(srcC, dstC, key, fire) {
  const raw = srcC.window.localStorage.getItem(key);
  if (raw === null) dstC.window.localStorage.removeItem(key);
  else dstC.window.localStorage.setItem(key, raw);
  if (fire) fireStorage(dstC, key);
}
function createApp(hash, seed) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  if (seed) seed(window);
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
  /* 1. 心流拥有者/观察者：第二页不重复完成、不重复响铃、不重复记录 */
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    eq(P1._rt.running, true, '1 拥有者已开始心流');
    eq(P1._heartbeatActive(), true, '1 拥有者心跳运行');
    const owner1 = read(c1.window, 'focusOwner');
    ok(owner1 && owner1.id === P1._tabId(), '1 拥有者获得 focusOwner 租约');
    eq(read(c1.window, 'focusSession').durationMs, 60000, '1 拥有者会话 1 分钟');

    const c2 = createApp('#/focus', (w) => cloneAll(c1.window, w));
    const F2 = c2.F, P2 = F2.pages.focus;
    c2.window.Date.now = () => base + 500;
    eq(P2._spectator(), true, '1 第二标签页降级为观察者');
    eq(P2._heartbeatActive(), false, '1 观察者不挂后台心跳');
    eq(P2._rt.running, true, '1 观察者镜像运行态');
    eq(F2.store.get('records').length, 0, '1 观察者启动无记录');

    let chime1 = 0, chime2 = 0, toast2 = [];
    F1.audio.chime = function () { chime1++; };
    F2.audio.chime = function () { chime2++; };
    F2.ui.toast = function (msg) { toast2.push(String(msg)); };

    c1.window.Date.now = () => base + 60000;
    P1._tick(base + 60000);
    eq(F1.store.get('records').length, 1, '1 拥有者到点只写 1 条记录');
    eq(chime1, 1, '1 拥有者响铃 1 次');
    eq(read(c1.window, 'focusSession').running, false, '1 拥有者会话收口为完成态');

    c2.window.Date.now = () => base + 120000;
    P2._advanceFollower(base + 60000);
    P2._advanceFollower(base + 120000);
    eq(F2.store.get('records').length, 0, '1 观察者外推到到点也不结算记录');
    eq(chime2, 0, '1 观察者不重复响铃');
    ok(!toast2.some((t) => t.indexOf('完成一次') >= 0), '1 观察者不重复弹完成提示');
    eq(read(c2.window, 'focusSession').running, true, '1 观察者不写盘（旧快照未被覆盖）');

    copyRaw(c1, c2, P + 'focusSession', true);
    copyRaw(c1, c2, P + 'records', true);
    eq(P2._rt.running, false, '1 同步拥有者完成态后观察者显示完成');
    eq(F2.store.get('records').length, 1, '1 观察者同步到唯一一条记录');
    eq(chime2, 0, '1 同步完成态不再触发第二次响铃');
    ok((c2.$('#flowStatus').textContent || '').indexOf('已完成') >= 0, '1 观察者界面状态显示已完成');
    eq(P2._spectator(), true, '1 拥有者仍持租约时观察者保持跟随');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '1 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 2. 刷新时运行会话已到点 + 门外有拥有者：观察者不得越权补记记录；之后本页点开始可正常接管 */
  {
    const now = Date.now();
    const c = createApp('#/focus', (w) => {
      put(w, 'focusOwner', { id: 'tab-other', at: now });
      put(w, 'focusSession', { mode: 0, running: true, elapsedMs: 10000, durationMs: 60000, rhythmIndex: 0, moodIndex: 4, tag: '专注', savedAt: now - 60000 });
    });
    const F = c.F, Ps = F.pages.focus;
    c.window.Date.now = () => now + 100;
    eq(Ps._spectator(), true, '2 刷新时已有外部拥有者 → 观察者');
    eq(Ps._rt.running, false, '2 已过期的运行会话不显示运行中');
    eq(Ps._rt.remainMs, 0, '2 过期会话剩余时间 0');
    eq(F.store.get('records').length, 0, '2 观察者不得补写完成记录');
    eq(read(c.window, 'focusSession').running, true, '2 不覆盖拥有者磁盘会话');
    eq(read(c.window, 'focusOwner').id, 'tab-other', '2 不抢走外部拥有者租约');
    c.$('#btnFlowToggle').click();
    eq(Ps._spectator(), false, '2 本页点开始先接管拥有权');
    eq(Ps._rt.running, true, '2 接管后开始新一轮');
    eq(Ps._heartbeatActive(), true, '2 接管后心跳运行');
    eq(read(c.window, 'focusOwner').id, Ps._tabId(), '2 租约转到本标签页');
    eq(F.store.get('records').length, 0, '2 新一轮开始不产生幽灵记录');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 观察者实时跟随 + 本地外推 + 点暂停接管；原拥有者随 storage 事件自动让位，不再继续跑/写记录 */
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    const c2 = createApp('#/focus', (w) => cloneAll(c1.window, w));
    const F2 = c2.F, P2 = F2.pages.focus;

    c1.window.Date.now = () => base + 10000;
    P1._tick(base + 10000);
    eq(read(c1.window, 'focusSession').elapsedMs, 10000, '3 拥有者推进到 10 秒');
    c2.window.Date.now = () => base + 10000;
    copyRaw(c1, c2, P + 'focusSession', true);
    eq(P2._rt.elapsedMs, 10000, '3 观察者镜像 10 秒');
    eq(P2._rt.remainMs, 50000, '3 观察者镜像剩余 50 秒');
    ok((c2.$('#flowTime').textContent || '').indexOf('00:50') >= 0, '3 观察者界面时间同步 00:50');

    c1.window.Date.now = () => base + 12000;
    P1._tick(base + 12000);
    c2.window.Date.now = () => base + 12000;
    copyRaw(c1, c2, P + 'focusSession', true);
    eq(P2._rt.elapsedMs, 12000, '3 观察者跟随 12 秒');
    c2.window.Date.now = () => base + 13000;
    P2._advanceFollower(base + 13000);
    P2._advanceFollower(base + 15000);
    eq(P2._rt.elapsedMs, 14000, '3 观察者本地外推 2 秒到 14 秒');
    eq(read(c2.window, 'focusSession').elapsedMs, 12000, '3 观察者外推不写盘');
    eq(P2._heartbeatActive(), false, '3 观察者始终不挂心跳');

    c2.window.Date.now = () => base + 15000;
    c2.$('#btnFlowToggle').click();
    eq(P2._spectator(), false, '3 观察者点暂停接管拥有权');
    eq(P2._rt.running, false, '3 本页暂停生效');
    eq(P2._heartbeatActive(), false, '3 暂停后本页心跳停止');
    eq(read(c2.window, 'focusOwner').id, P2._tabId(), '3 租约转给本页');
    const paused = read(c2.window, 'focusSession');
    eq(paused.running, false, '3 暂停会话已落盘');
    eq(paused.elapsedMs, 14000, '3 暂停按本页已外推进度收口');

    // 模拟共享存储：把暂停后的拥有权/会话送到原拥有者标签页
    c2.window.localStorage.setItem(P + 'focusOwner', c2.window.localStorage.getItem(P + 'focusOwner'));
    copyRaw(c2, c1, P + 'focusOwner', false);
    copyRaw(c2, c1, P + 'focusSession', false);
    c1.window.Date.now = () => base + 15000;
    fireStorage(c1, P + 'focusOwner');
    fireStorage(c1, P + 'focusSession');
    eq(P1._spectator(), true, '3 原拥有者收到新租约后降级观察者');
    eq(P1._heartbeatActive(), false, '3 原拥有者心跳停止');
    eq(P1._rt.running, false, '3 原拥有者镜像暂停态');
    eq(F1.store.get('records').length, 0, '3 原拥有者不写记录');
    P1._tick(base + 30000);
    eq(F1.store.get('records').length, 0, '3 降级后旧 tick 不再结算');
    eq(read(c1.window, 'focusSession').running, false, '3 旧标签页不覆盖已暂停会话');

    c1.$('#btnFlowToggle').click();
    eq(P1._spectator(), false, '3 原页面再点开始可重新接管');
    eq(P1._rt.running, true, '3 原页面重新运行');
    eq(read(c1.window, 'focusOwner').id, P1._tabId(), '3 租约转回原页面');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '3 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 4. 拥有者关页：先落盘再释放租约，观察者无缝接手继续跑并在到点只记一次 */
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    const c2 = createApp('#/focus', (w) => cloneAll(c1.window, w));
    const F2 = c2.F, P2 = F2.pages.focus;
    let chime2 = 0;
    F2.audio.chime = function () { chime2++; };

    c1.window.Date.now = () => base + 5000;
    P1._tick(base + 5000);
    c2.window.Date.now = () => base + 5000;
    copyRaw(c1, c2, P + 'focusSession', true);
    eq(P2._rt.elapsedMs, 5000, '4 观察者跟进到 5 秒');

    c1.window.Date.now = () => base + 5000;
    c1.window.dispatchEvent(new c1.window.Event('pagehide'));
    eq(read(c1.window, 'focusOwner'), null, '4 关页后拥有者释放 focusOwner');
    eq(read(c1.window, 'focusSession').running, true, '4 关页前会话仍以运行态落盘');
    eq(read(c1.window, 'focusSession').elapsedMs, 5000, '4 关页快照保留 5 秒进度');

    copyRaw(c1, c2, P + 'focusSession', true);
    copyRaw(c1, c2, P + 'focusOwner', true); // 删除并派发 storage 事件
    eq(P2._spectator(), false, '4 拥有者离开后观察者接手');
    eq(P2._heartbeatActive(), true, '4 接手后心跳运行');
    eq(P2._rt.running, true, '4 接手后继续运行');
    eq(P2._rt.elapsedMs, 5000, '4 接手不丢进度');
    eq(read(c2.window, 'focusOwner').id, P2._tabId(), '4 新拥有者写入自己的租约');
    P2._tick(base + 65000);
    eq(F2.store.get('records').length, 1, '4 接手后到点只写 1 条记录');
    eq(chime2, 1, '4 接手后到点只响铃 1 次');
    eq(P2._heartbeatActive(), false, '4 完成后心跳停止');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '4 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 5. 拥有者崩溃（租约过期）：观察者 watchdog 接手，不重复写记录；过期会话按真实完成时刻只补一次 */
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    const c2 = createApp('#/focus', (w) => cloneAll(c1.window, w));
    const F2 = c2.F, P2 = F2.pages.focus;
    // 观察者视角：租约已过期 9 秒（拥有者崩溃未续期），会话快照仍是运行中
    put(c2.window, 'focusOwner', { id: read(c1.window, 'focusOwner').id, at: base - 9000 });
    c2.window.Date.now = () => base + 9000;
    const took = P2._maybeTakeOver(base + 9000);
    eq(took, true, '5 租约过期后观察者 watchdog 接手');
    eq(P2._spectator(), false, '5 接手后不再是观察者');
    eq(P2._heartbeatActive(), true, '5 接手后心跳运行');
    eq(P2._rt.running, true, '5 会话继续运行');
    eq(P2._rt.elapsedMs, 9000, '5 接手补算失联期间 9 秒');
    eq(F2.store.get('records').length, 0, '5 接手过程不写幽灵记录');
    eq(read(c2.window, 'focusOwner').id, P2._tabId(), '5 租约转到本页');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '5 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 6. 空闲标签页看到另一页开跑：自动跟随；在本页暂停后反向接管，旧页让位 */
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const c2 = createApp('#/focus');
    const F2 = c2.F, P2 = F2.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c2.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    copyRaw(c1, c2, P + 'focusOwner', false);
    copyRaw(c1, c2, P + 'focusSession', false);
    fireStorage(c2, P + 'focusOwner');
    fireStorage(c2, P + 'focusSession');
    eq(P2._spectator(), true, '6 空闲页发现外页拥有者后转入跟随');
    eq(P2._heartbeatActive(), false, '6 跟随页不挂心跳');
    eq(P2._rt.running, true, '6 跟随页镜像运行态');
    eq((c2.$('#btnFlowToggle').textContent || '').trim(), '暂停', '6 跟随页按钮同步为暂停');
    eq(F2.store.get('records').length, 0, '6 跟随页无记录');

    c2.$('#btnFlowToggle').click();
    eq(P2._spectator(), false, '6 跟随页点暂停接管');
    eq(P2._rt.running, false, '6 跟随页暂停会话');
    eq(read(c2.window, 'focusOwner').id, P2._tabId(), '6 租约转到跟随页');
    copyRaw(c2, c1, P + 'focusOwner', false);
    copyRaw(c2, c1, P + 'focusSession', false);
    fireStorage(c1, P + 'focusOwner');
    fireStorage(c1, P + 'focusSession');
    eq(P1._spectator(), true, '6 原页面收到新租约后降级');
    eq(P1._heartbeatActive(), false, '6 原页面心跳停止');
    eq(P1._rt.running, false, '6 原页面镜像暂停');
    P1._tick(base + 30000);
    eq(F1.store.get('records').length, 0, '6 原页面不结算不写记录');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '6 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 7. 跨标签页清空/导入：会话键被删即复位，pagehide 不复活旧会话或空会话 */
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    const c2 = createApp('#/focus', (w) => cloneAll(c1.window, w));
    const P2 = c2.F.pages.focus;
    c2.window.localStorage.removeItem(P + 'focusSession');
    c2.window.localStorage.removeItem(P + 'focusOwner');
    fireStorage(c2, P + 'focusSession');
    eq(P2._spectator(), false, '7 会话被清后观察者身份解除');
    eq(P2._rt.running, false, '7 会话被清后本页停止运行');
    eq(P2._rt.elapsedMs, 0, '7 会话被清后进度归零');
    c2.window.dispatchEvent(new c2.window.Event('pagehide'));
    eq(c2.window.localStorage.getItem(P + 'focusSession'), null, '7 观察者关页不复活 focusSession');
    eq(c2.window.localStorage.getItem(P + 'focusOwner'), null, '7 观察者关页不复活 focusOwner');

    F1.storage.clearAll();
    F1.app.resetRuntime();
    c1.window.dispatchEvent(new c1.window.Event('pagehide'));
    eq(c1.window.localStorage.getItem(P + 'focusSession'), null, '7 本页清空后关页不复活 focusSession');
    eq(c1.window.localStorage.getItem(P + 'swSession'), null, '7 本页清空后关页不复活 swSession');
    eq(P1._rt.running, false, '7 清空后心流停止');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '7 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 8. 跨标签页清空：仍在运行的标签页不把旧秒表/心流写回；flushSession 兜底不复活 */
  {
    const c1 = createApp('#/focus');
    const F1 = c1.F, P1 = F1.pages.focus;
    const base = c1.window.Date.now();
    c1.window.Date.now = () => base;
    c1.$('#durPresets [data-min="1"]').click();
    c1.$('#btnFlowToggle').click();
    const c2 = createApp('#/focus', (w) => cloneAll(c1.window, w));
    const F2 = c2.F, P2 = F2.pages.focus;
    // 另一页（c1）清空数据，c2 还没来得及收到 owner 事件，先删 focusSession 并通知
    c2.window.localStorage.removeItem(P + 'focusSession');
    c2.window.localStorage.removeItem(P + 'focusOwner');
    fireStorage(c2, P + 'focusSession');
    eq(P2._rt.running, false, '8 运行中标签页收到会话删除后停表');
    eq(P2._heartbeatActive(), false, '8 运行中标签页心跳停止');
    eq(read(c2.window, 'focusOwner'), null, '8 运行中标签页释放租约');
    c2.window.dispatchEvent(new c2.window.Event('pagehide'));
    eq(c2.window.localStorage.getItem(P + 'focusSession'), null, '8 关页不写回已清空的 focusSession');
    eq(F1.pages.focus._rt.running, true, '8 原拥有者独立状态不受另一份模拟存储影响');
    eq(c1.pageErrors.length + c2.pageErrors.length, 0, '8 无页面错误 ' + c1.pageErrors.concat(c2.pageErrors).join('|'));
  }

  /* 9. 秒表多标签页：storage 镜像、操作前读取-改-写不丢计次、暂停同步、关页不写旧快照 */
  {
    const cA = createApp('#/clock/stopwatch');
    const FA = cA.F, SWA = FA.pages.stopwatch;
    const t0 = cA.window.Date.now();
    cA.window.Date.now = () => t0;
    cA.$('#swToggle').click();
    cA.window.Date.now = () => t0 + 5000;
    cA.$('#swLap').click();
    let snapA = read(cA.window, 'swSession');
    eq(SWA._state.running, true, '9 A 秒表运行');
    eq(snapA.laps.length, 1, '9 A 落盘 1 条计次');
    eq(snapA.laps[0].totalMs, 5000, '9 A 第 1 条计次 5 秒');

    const cB = createApp('#/clock/stopwatch', (w) => cloneAll(cA.window, w));
    const FB = cB.F, SWB = FB.pages.stopwatch;
    cB.window.Date.now = () => t0 + 5000;
    eq(SWB._state.running, true, '9 B 启动镜像运行态');
    eq(SWB._state.laps.length, 1, '9 B 启动镜像计次');
    eq(Math.round(SWB._elapsed(t0 + 5000)), 5000, '9 B 启动计时与 A 一致');
    eq((cB.$('#swToggle').textContent || '').trim(), '暂停', '9 B 按钮同步为暂停');

    cA.window.Date.now = () => t0 + 8000;
    cA.$('#swLap').click();
    snapA = read(cA.window, 'swSession');
    eq(snapA.laps.length, 2, '9 A 新增第 2 条计次');
    cB.window.Date.now = () => t0 + 8000;
    copyRaw(cA, cB, P + 'swSession', true);
    eq(SWB._state.laps.length, 2, '9 B 通过 storage 事件实时同步计次');
    eq(SWB._state.laps[1].totalMs, 8000, '9 B 第 2 条计次总计 8 秒');
    eq(cB.$$('#swLaps .lap-row').length, 2, '9 B 计次列表实时渲染 2 条');
    eq(Math.round(SWB._elapsed(t0 + 8000)), 8000, '9 B 用时同步 8 秒');

    // A 再记第 3 条；B 没收到 storage 事件就点计次 → 必须先吸收磁盘最新快照再追加
    cA.window.Date.now = () => t0 + 11000;
    cA.$('#swLap').click();
    eq(read(cA.window, 'swSession').laps.length, 3, '9 A 新增第 3 条计次');
    copyRaw(cA, cB, P + 'swSession', false); // 只写共享存储，不派发 storage 事件
    cB.window.Date.now = () => t0 + 11000;
    cB.$('#swLap').click();
    eq(SWB._state.laps.length, 4, '9 B 计次前读取最新快照，不丢 A 的第 3 条');
    eq(SWB._state.laps[2].totalMs, 11000, '9 B 保留 A 的第 3 条计次内容');
    eq(SWB._state.laps[3].n, 4, '9 B 新计次编号 4');
    eq(read(cB.window, 'swSession').laps.length, 4, '9 B 合并后的 4 条计次已落盘');

    // B 合并结果同步给 A，A 暂停
    copyRaw(cB, cA, P + 'swSession', true);
    cA.window.Date.now = () => t0 + 12000;
    cA.$('#swToggle').click();
    snapA = read(cA.window, 'swSession');
    eq(snapA.running, false, '9 A 暂停已落盘');
    eq(Math.round(snapA.elapsedMs), 12000, '9 A 暂停用时 12 秒');
    eq(snapA.laps.length, 4, '9 A 暂停保留全部 4 条计次');
    copyRaw(cA, cB, P + 'swSession', true);
    cB.window.Date.now = () => t0 + 12000;
    eq(SWB._state.running, false, '9 B 通过 storage 事件同步暂停态');
    eq(Math.round(SWB._elapsed(t0 + 12000)), 12000, '9 B 暂停用时 12 秒');
    eq((cB.$('#swToggle').textContent || '').trim(), '继续', '9 B 按钮同步为继续');
    eq(cB.$$('#swLaps .lap-row').length, 4, '9 B 暂停后计次列表仍为 4 条');
    cB.window.dispatchEvent(new cB.window.Event('pagehide'));
    const snapB = read(cB.window, 'swSession');
    ok(snapB && snapB.running === false && snapB.laps.length === 4 && Math.round(snapB.elapsedMs) === 12000, '9 B 关页不覆盖最新暂停快照与计次');
    eq(cA.pageErrors.length + cB.pageErrors.length, 0, '9 无页面错误 ' + cA.pageErrors.concat(cB.pageErrors).join('|'));
  }

  /* 10. 秒表跨页清空：不复活；开始/暂停/计次按键仍正常 */
  {
    const c = createApp('#/clock/stopwatch');
    const F = c.F, SW = F.pages.stopwatch;
    const t0 = c.window.Date.now();
    c.window.Date.now = () => t0;
    c.$('#swToggle').click();
    c.window.Date.now = () => t0 + 2000;
    c.$('#swLap').click();
    eq(SW._state.laps.length, 1, '10 秒表已有 1 条计次');
    c.window.localStorage.removeItem(P + 'swSession');
    fireStorage(c, P + 'swSession');
    eq(SW._state.running, false, '10 收到会话删除后停止');
    eq(SW._state.elapsedMs, 0, '10 收到会话删除后归零');
    eq(SW._state.laps.length, 0, '10 收到会话删除后清空计次');
    eq((c.$('#swTime').textContent || '').trim(), '00:00.00', '10 界面时间归零');
    eq((c.$('#swToggle').textContent || '').trim(), '开始', '10 界面按钮回到开始');
    c.window.dispatchEvent(new c.window.Event('pagehide'));
    eq(c.window.localStorage.getItem(P + 'swSession'), null, '10 关页不复活 swSession');
    c.window.Date.now = () => t0 + 3000;
    c.$('#swToggle').click();
    c.window.Date.now = () => t0 + 4000;
    c.$('#swToggle').click();
    const snap = read(c.window, 'swSession');
    ok(snap && snap.running === false && Math.round(snap.elapsedMs) === 1000, '10 清空后再次开始/暂停仍正常保存');
    eq(c.pageErrors.length, 0, '10 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 11. 版本与离线清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '11 F.VERSION=2.6.9.14.9.1.1.1.2');
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(m.version, '2.6.9.14.9.1.1.1.2', '11 manifest.version=2.6.9.14.9.1.1.1.2');
    eq(c.pageErrors.length, 0, '11 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log((fail ? '  ' : '') + '本地深度复查第二十三轮（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exit(1);
}
run().catch((e) => { console.error(e); process.exit(1); });