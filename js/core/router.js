/* 随心流 Flowin · 哈希路由层（#/focus、#/clock/alarm、#/flip、#/analytics、#/settings…）
 * 支持别名、两段路由（clock/:tab）、query 解析、页面卸载清理、重定向与文档标题更新。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var bus = F.bus, U = F.util;

  var table = {}, aliases = {}, container = null, onChange = null;
  var started = false, lastHash = null, current = null, cleanup = null;

  function parse(hash) {
    hash = String(hash || '').replace(/^#\/?/, '');
    var qi = hash.indexOf('?'), query = {}, path = hash;
    if (qi >= 0) {
      var qs = hash.slice(qi + 1);
      path = hash.slice(0, qi);
      qs.split('&').forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf('=');
        var k = i >= 0 ? kv.slice(0, i) : kv, v = i >= 0 ? kv.slice(i + 1) : '';
        try { query[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) {}
      });
    }
    path = path.replace(/\/+$/, '');
    return { path: path, query: query };
  }

  function resolve(path) {
    if (Object.prototype.hasOwnProperty.call(aliases, path)) path = aliases[path];
    if (!path) path = 'focus';
    if (table[path]) return { name: path, path: path, params: {} };
    var parts = path.split('/');
    if (parts.length === 2 && table[parts[0]]) {
      return { name: parts[0], path: path, params: { tab: parts[1] } };
    }
    return null;
  }

  function titleFor(ctx) {
    var r = table[ctx.name], title = r && r.title ? r.title : '';
    if (ctx.name === 'clock' && ctx.params && ctx.params.tab) {
      var map = { alarm: '闹钟', world: '世界时钟', stopwatch: '秒表', timer: '计时器' };
      if (map[ctx.params.tab]) title = '时钟 · ' + map[ctx.params.tab];
    }
    return (title ? title + ' · ' : '') + (F.DATA ? F.DATA.appName : '随心流') + ' Flowin';
  }

  function focusRouteHeading() {
    if (!container) return;
    var target = container.querySelector('h1[tabindex="-1"]') || container.querySelector('.page-title[tabindex="-1"]') || container;
    if (!target || typeof target.focus !== 'function') return;
    try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) {} }
  }

  function render(force) {
    if (!container) return;
    var hash = location.hash || '';
    if (hash === lastHash && !force) return;
    var hadRoute = lastHash !== null;
    lastHash = hash;
    var info = parse(hash);
    var m = resolve(info.path);
    if (!m) { router.navigate('focus', { replace: true }); return; }
    // 别名规范化（#/clock → #/clock/alarm、#/index → #/focus 等），让地址栏与页面标题口径一致
    if (m.path !== info.path && !Object.keys(info.query).length) {
      var canon = '#/' + m.path;
      try { global.history.replaceState(null, '', canon); } catch (e) { try { location.hash = canon; } catch (e2) {} }
      hash = canon;
      lastHash = canon;
    }

    // 浏览器前进/后退或改 hash 切路由时，上一页打开的编辑器/确认框/诊断弹层不能继续悬在新页面上；
    // 先按正常 close 流程关掉（确认框会 resolve false），再清理旧页，避免旧表单盖着新页面、关闭后焦点掉 body。
    if (hadRoute && F.ui && typeof F.ui.closeModals === 'function') {
      try { F.ui.closeModals(); } catch (e) { F.errors && F.errors.push('err', 'route close modals: ' + ((e && e.message) || e), '', 0); }
    }
    if (typeof cleanup === 'function') {
      try { cleanup(); } catch (e) { F.errors && F.errors.push('err', 'route cleanup: ' + ((e && e.message) || e), '', 0); }
    }
    cleanup = null;
    container.innerHTML = '';
    var ctx = { path: m.path, name: m.name, params: m.params, query: info.query };
    current = ctx;
    try { document.title = titleFor(ctx); } catch (e) {}
    var mountHash = hash;
    var res;
    try {
      res = table[m.name].mount(container, ctx);
    } catch (e) {
      F.errors && F.errors.push('err', 'mount ' + m.name + ': ' + ((e && e.message) || e), '', 0);
      container.innerHTML = '<div class="card empty-state"><p>页面加载失败：' + U.esc(String((e && e.message) || e)) + '</p><p class="empty-hint">请刷新页面重试，或清空数据后重新进入。</p></div>';
    }
    // 第九轮：页面在 mount 内同步触发重定向时，内层 render 已接管并挂好新页 cleanup；
    // 这里若还覆盖 cleanup=旧页返回函数，会把新页的监听/定时器泄漏到下一次路由。
    // 旧页自己返回的 cleanup 立即执行（它刚挂上的监听/定时器就地释放），然后交回内层 render。
    if (location.hash !== mountHash) {
      if (typeof res === 'function') {
        try { res(); } catch (e) { F.errors && F.errors.push('err', 'route cleanup: ' + ((e && e.message) || e), '', 0); }
      }
      return;
    }
    if (typeof res === 'function') cleanup = res;
    if (typeof onChange === 'function') { try { onChange(ctx); } catch (e) {} }
    bus.emit('route:change', ctx);
    try { global.scrollTo(0, 0); } catch (e) {}
    // 路由切换会移除旧页 DOM，浏览器前进/后退、改 hash、命令面板/按钮跳转后焦点会掉到 body；
    // 仅当焦点确实丢了才接到新页标题（没有标题的页落 #app），不抢顶栏/子页签等仍然有效的焦点。
    if (hadRoute && location.hash === mountHash && current === ctx && document.activeElement === document.body) focusRouteHeading();
  }

  var router = (F.router = {
    configure: function (opts) {
      opts = opts || {};
      table = opts.routes || {};
      container = opts.container || null;
      onChange = opts.onChange || null;
      aliases = opts.aliases || { '': 'focus', 'index': 'focus' };
    },
    start: function () {
      if (started) return;
      started = true;
      global.addEventListener('hashchange', function () { render(false); });
      if (!location.hash) {
        try { global.history.replaceState(null, '', '#/focus'); } catch (e) { location.hash = '#/focus'; }
      }
      render(true);
    },
    navigate: function (path, opts) {
      opts = opts || {};
      var target = '#/' + String(path == null ? '' : path).replace(/^#?\/?/, '');
      if (target === location.hash && !opts.force) {
        if (opts.replace) return;
        return;
      }
      if (opts.replace) {
        try { global.history.replaceState(null, '', target); } catch (e) { location.hash = target; }
      } else {
        location.hash = target;
      }
      render(true);
    },
    current: function () { return current; },
    parse: parse,
    resolve: resolve
  });
})(window);