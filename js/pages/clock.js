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
      '<div class="page-head"><h1 class="page-title" tabindex="-1">时钟</h1></div>' +
      '<div class="tabs" role="tablist" aria-label="时钟功能">' +
        TABS.map(function (t) {
          var active = t.key === tab;
          return '<button type="button" role="tab" id="clockTab-' + t.key + '" class="tab' + (active ? ' active' : '') +
            '" data-tab="' + t.key + '" aria-selected="' + active + '" aria-controls="clockHost" tabindex="' + (active ? '0' : '-1') + '">' +
            U.esc(t.name) + '</button>';
        }).join('') +
      '</div>' +
      '<div id="clockHost" class="clock-host" role="tabpanel" aria-labelledby="clockTab-' + tab + '"></div>';

    var tabsEl = el.querySelector('.tabs');
    tabsEl.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-tab]') : null;
      if (!b) return;
      var nextKey = b.getAttribute('data-tab');
      F.router.navigate('clock/' + nextKey);
      // 路由重挂后旧标签按钮已移除：焦点接回新激活标签，键盘与读屏不丢位置
      var nb = el.querySelector ? el.querySelector('.tabs [data-tab="' + nextKey + '"]') : null;
      if (nb && nb.focus) nb.focus();
    });
    // WAI-ARIA 标签页键盘规范：左右方向键在四个子页间循环切换、Home/End 到首尾，焦点跟随新激活标签
    tabsEl.addEventListener('keydown', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-tab]') : null;
      if (!b) return;
      var key = b.getAttribute('data-tab');
      var idx = -1;
      for (var i = 0; i < TABS.length; i++) if (TABS[i].key === key) { idx = i; break; }
      if (idx < 0) return;
      var next = -1;
      if (e.key === 'ArrowRight') next = (idx + 1) % TABS.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + TABS.length) % TABS.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = TABS.length - 1;
      if (next < 0) return;
      if (e.preventDefault) e.preventDefault();
      var nextKey = TABS[next].key;
      if (nextKey === key) return;
      F.router.navigate('clock/' + nextKey);
      var nb = el.querySelector ? el.querySelector('.tabs [data-tab="' + nextKey + '"]') : null;
      if (!nb) nb = document.querySelector('.tabs [data-tab="' + nextKey + '"]');
      if (nb && nb.focus) nb.focus();
    });

    var sub = F.pages[tab];
    var cleanup = sub && typeof sub.mount === 'function' ? sub.mount(el.querySelector('#clockHost'), ctx) : null;
    return function () { if (typeof cleanup === 'function') cleanup(); };
  }

  F.pages = F.pages || {};
  F.pages.clock = { mount: mount, TABS: TABS };
})(window);