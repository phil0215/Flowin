/* 随心流 Flowin · 应用启动层（boot）：主题预应用 → UI / 快捷键 / 后台服务 → 路由 → 离线缓存与安装提示
 * 启动顺序固定：先让闹钟 / 计时器后台 tick 跑起来，再启动路由，最后挂 PWA。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util, store = F.store;

  F.app = {
    booted: false,
    swState: 'unsupported',   // unsupported / dev / pending / registered / ready / failed
    installPrompt: null
  };

  function byId(id) { return document.getElementById(id); }

  /* 顶栏 / 底栏高亮：data-nav 与路由名一一对应（focus / clock / flip / analytics / settings） */
  function markActive(ctx) {
    var name = ctx && ctx.name ? ctx.name : 'focus';
    U.$$('[data-nav]').forEach(function (el) {
      var active = el.getAttribute('data-nav') === name;
      el.classList.toggle('active', active);
      if (active) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
  }

  function syncChrome() {
    var btn = byId('btnTheme');
    if (btn) {
      var dark = F.theme.resolved() === 'dark';
      btn.innerHTML = dark
        ? '<svg class="ico-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.2M12 19.8V22M2 12h2.2M19.8 12H22M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M19.1 4.9l-1.6 1.6M6.5 17.5l-1.6 1.6"/></svg>'
        : '<svg class="ico-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/></svg>';
      var label = dark ? '切换为浅色模式' : '切换为深色模式';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
    var btnP = byId('btnPalette');
    if (btnP) btnP.setAttribute('title', '快速跳转（Ctrl / ⌘ + K）');
  }

  function registerSW() {
    var sw = F.app.swState;
    if (!(global.navigator && 'serviceWorker' in global.navigator)) {
      sw = 'unsupported';
    } else {
      var host = '';
      try { host = global.location.hostname || ''; } catch (e) {}
      var proto = '';
      try { proto = global.location.protocol || ''; } catch (e) {}
      if (proto === 'file:' || host === 'localhost' || host === '127.0.0.1' || host === '') {
        sw = 'dev';
      } else {
        try {
          global.navigator.serviceWorker.register('sw.js', { scope: './' }).then(function () {
            F.app.swState = 'registered';
            F.bus.emit('sw:state', F.app.swState);
            if (global.navigator.serviceWorker.ready && typeof global.navigator.serviceWorker.ready.then === 'function') {
              global.navigator.serviceWorker.ready.then(function () {
                if (F.app.swState === 'registered') {
                  F.app.swState = 'ready';
                  F.bus.emit('sw:state', F.app.swState);
                }
              }, function () {});
            }
          }, function () {
            F.app.swState = 'failed';
            F.bus.emit('sw:state', F.app.swState);
          });
          sw = 'pending';
        } catch (e) { sw = 'failed'; }
      }
    }
    if (sw !== 'pending') { F.app.swState = sw; F.bus.emit('sw:state', sw); }
  }

  function bindGlobalEvents() {
    // 存储写入失败（配额满 / 隐私模式 / localStorage 不可用）不能静默吞掉：节流提示，避免用户以为已保存
    var lastStorageWarnAt = 0;
    F.bus.on('storage:failed', function () {
      var now = Date.now();
      if (now - lastStorageWarnAt < 8000) return;
      lastStorageWarnAt = now;
      try { F.ui.toast('本地存储写入失败，刚才的更改可能无法保存', { type: 'warn', duration: 4000 }); } catch (e) {}
    });
    // 离开页面 / 切到后台：立刻落盘
    function flushAll() {
      try { store.saveNow(); } catch (e) {}
      // 心流 / 秒表的运行会话也立刻落盘（刷新/关页不丢进度）
      // 第二十三轮：走 _flushSession——磁盘键已被别的标签页清空/导入时不把旧会话复活，秒表先吸收另一页最新快照再写
      try {
        if (F.pages && F.pages.focus) {
          if (F.pages.focus._flushSession) F.pages.focus._flushSession();
          else if (F.pages.focus._saveSession) F.pages.focus._saveSession(true);
        }
      } catch (e) {}
      try {
        if (F.pages && F.pages.stopwatch) {
          if (F.pages.stopwatch._flushSession) F.pages.stopwatch._flushSession();
          else if (F.pages.stopwatch._saveSession) F.pages.stopwatch._saveSession(true);
        }
      } catch (e) {}
    }
    F.bus.on('theme:change', function () { syncChrome(); });
    global.addEventListener('pagehide', function () {
      flushAll();
      // 第二十三轮：真正关页/刷新时在写完会话快照之后再释放心流拥有权，另一标签页可无缝接手继续跑
      try { if (F.pages && F.pages.focus && F.pages.focus._releaseOwner) F.pages.focus._releaseOwner(); } catch (e) {}
      // 第二十四轮：闹钟/计时器响铃租约同样在关页时释放（响铃快照保留），其他标签页立即接手，不静音也不双响
      try { if (F.pages && F.pages.alarm && F.pages.alarm._releaseOwner) F.pages.alarm._releaseOwner(); } catch (e) {}
      try { if (F.pages && F.pages.timer && F.pages.timer._releaseOwner) F.pages.timer._releaseOwner(); } catch (e) {}
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flushAll();
    });

    // 安装到桌面（PWA）
    global.addEventListener('beforeinstallprompt', function (e) {
      try { if (e.preventDefault) e.preventDefault(); } catch (err) {}
      F.app.installPrompt = e;
      F.bus.emit('install:available', true);
    });
    global.addEventListener('appinstalled', function () {
      F.app.installPrompt = null;
      F.bus.emit('install:available', false);
    });

    var tBtn = byId('btnTheme');
    if (tBtn) tBtn.addEventListener('click', function () {
      F.theme.setMode(F.theme.resolved() === 'dark' ? 1 : 2);
    });
    var pBtn = byId('btnPalette');
    if (pBtn) pBtn.addEventListener('click', function () { F.ui.palette(); });
    var skip = document.querySelector('.skip-link');
    if (skip) skip.addEventListener('click', function (e) {
      if (e.preventDefault) e.preventDefault();
      var main = byId('app');
      if (!main) return;
      try { main.focus({ preventScroll: true }); } catch (err) { try { main.focus(); } catch (err2) {} }
      try { main.scrollIntoView({ block: 'start' }); } catch (err3) {}
    });
  }

  /* 清空全部数据 / 导入备份后：停止页面内存中的运行态（心流心跳、秒表、响铃浮层、常亮锁） */
  function resetRuntime() {
    var pages = F.pages || {};
    try { if (pages.focus && pages.focus.resetForDataReset) pages.focus.resetForDataReset(); } catch (e) { F.errors.push('err', 'reset focus: ' + ((e && e.message) || e), '', 0); }
    try { if (pages.stopwatch && pages.stopwatch.resetForDataReset) pages.stopwatch.resetForDataReset(); } catch (e) { F.errors.push('err', 'reset stopwatch: ' + ((e && e.message) || e), '', 0); }
    try { if (pages.timer && pages.timer.resetRuntime) pages.timer.resetRuntime(); } catch (e) { F.errors.push('err', 'reset timer: ' + ((e && e.message) || e), '', 0); }
    try { if (pages.alarm && pages.alarm.resetRuntime) pages.alarm.resetRuntime(); } catch (e) { F.errors.push('err', 'reset alarm: ' + ((e && e.message) || e), '', 0); }
    // 常亮锁按 owner 计数：心流只是其中一项；清空 / 导入后兜底全清，避免其他 owner 残留把屏幕锁死
    try { if (F.wake && F.wake.releaseAll) F.wake.releaseAll(); } catch (e) { F.errors.push('err', 'reset wake: ' + ((e && e.message) || e), '', 0); }
  }

  function buildRoutes() {
    function wrap(name) {
      return { mount: function (el, ctx) { return F.pages[name].mount(el, ctx); } };
    }
    return {
      focus: { title: '心流', mount: wrap('focus').mount },
      clock: { title: '时钟', mount: wrap('clock').mount },
      flip: { title: '叶片时钟', mount: wrap('flip').mount },
      analytics: { title: '专注分析', mount: wrap('analytics').mount },
      settings: { title: '设置', mount: wrap('settings').mount }
    };
  }

  function boot() {
    if (F.app.booted) return;
    F.app.booted = true;
    try { F.theme.init(); } catch (e) { F.errors.push('err', 'theme init: ' + ((e && e.message) || e), '', 0); }
    F.ui.init();
    F.keys.init();
    F.keys.on('mod+k', function () { F.ui.palette(); return true; });

    // 后台服务：闹钟 / 计时器每秒（每 250ms）判定，跨路由有效
    F.pages.alarm.init();
    F.pages.timer.init();
    // 第十轮：启动即恢复心流 / 秒表运行会话。旧实现只各自 mount 时恢复：如果直接打开
    // 分析/设置等路由，模块仍是默认空态，pagehide 的 flushAll 会把空会话写回覆盖存档。
    try { if (F.pages.focus && F.pages.focus._restoreSession) F.pages.focus._restoreSession(); } catch (e) { F.errors.push('err', 'restore focus: ' + ((e && e.message) || e), '', 0); }
    try { if (F.pages.stopwatch && F.pages.stopwatch._restoreSession) F.pages.stopwatch._restoreSession(); } catch (e) { F.errors.push('err', 'restore stopwatch: ' + ((e && e.message) || e), '', 0); }

    // 任意分片变更 → 只立即落盘该分片（第十五轮由 saveNow 全量 7 分片改为 flushOne，拖滑杆不再整库写）
    // 第十九轮：deferFlush 的连续输入（滑杆）由 store 的防抖定时器合并写一次，这里不抢跑逐次落盘
    store.subscribe('*', function (name) { try { if (!store.isDeferred(name)) store.flushOne(name); } catch (e) {} });
    store.subscribe('settings', function () { syncChrome(); });

    bindGlobalEvents();

    F.router.configure({
      container: byId('app'),
      routes: buildRoutes(),
      aliases: { '': 'focus', 'index': 'focus', 'home': 'focus', 'clock': 'clock/alarm' },
      onChange: function (ctx) { markActive(ctx); }
    });

    // 隐藏骨架屏，显示应用外框
    var sk = byId('bootSkeleton');
    if (sk && sk.parentNode) sk.parentNode.removeChild(sk);
    var shell = byId('appShell');
    if (shell) shell.hidden = false;

    F.router.start();
    syncChrome();
    registerSW();
  }

  F.app = Object.assign(F.app, {
    boot: boot, markActive: markActive, syncChrome: syncChrome, registerSW: registerSW,
    buildRoutes: buildRoutes, resetRuntime: resetRuntime
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);