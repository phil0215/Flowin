/* 随心流 Flowin · 时钟页外壳（4 个子页签：闹钟 / 世界时钟 / 秒表 / 计时器，对应路由 #/clock/:tab） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, U = F.util;

  var TABS = [
    { key: 'alarm', name: '闹钟' },
    { key: 'world', name: '世界时钟' },
    { key: 'stopwatch', name: '秒表' },
    { key: 'timer', name: '计时器' }
  ];

  function mount(el, ctx) {
    var tab = ctx && ctx.params ? ctx.params.tab : 'alarm';
    var valid = TABS.some(function (t) { return t.key === tab; });
    if (!valid) {
      F.router.navigate('clock/alarm', { replace: true });
      return;
    }
    el.innerHTML =
      '<div class="page-head"><h1 class="page-title">时钟</h1></div>' +
      '<div class="tabs" role="tablist" aria-label="时钟功能">' +
        TABS.map(function (t) {
          return '<button type="button" role="tab" class="tab' + (t.key === tab ? ' active' : '') + '" data-tab="' + t.key + '" aria-selected="' + (t.key === tab) + '">' + U.esc(t.name) + '</button>';
        }).join('') +
      '</div>' +
      '<div id="clockHost" class="clock-host"></div>';

    el.querySelector('.tabs').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-tab]') : null;
      if (b) F.router.navigate('clock/' + b.getAttribute('data-tab'));
    });

    var sub = F.pages[tab];
    var cleanup = sub && typeof sub.mount === 'function' ? sub.mount(el.querySelector('#clockHost'), ctx) : null;
    return function () { if (typeof cleanup === 'function') cleanup(); };
  }

  F.pages = F.pages || {};
  F.pages.clock = { mount: mount, TABS: TABS };
})(window);