/* 随心流 Flowin · 主题层（深浅模式 / 跟随系统 / 字号档 / theme-color 同步） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util;
  var mq = null;

  function settings() { return F.store ? F.store.get('settings') : F.DATA.defaultSettings; }

  function resolved(mode) {
    if (mode === undefined || mode === null) mode = settings().colorMode;
    if (mode === 2) return 'dark';
    if (mode === 0) {
      try { return (global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light'; } catch (e) { return 'light'; }
    }
    return 'light';
  }

  function apply() {
    var s = settings();
    var t = resolved(s.colorMode);
    var html = document.documentElement;
    html.dataset.theme = t;
    html.dataset.font = s.fontScale === 1 ? 'lg' : 'std';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#1D2129' : '#FFFFFF');
    // 跟随系统时系统深浅切换不会触发 settings 变更，必须由主题层广播，顶栏图标 / 无障碍标签才会同步
    try { if (F.bus) F.bus.emit('theme:change', t); } catch (e) {}
    return t;
  }

  F.theme = {
    resolved: resolved,
    apply: apply,
    setMode: function (mode) {
      mode = U.clampInt(mode, 0, 2);
      F.store.update('settings', function (s) { return Object.assign({}, s, { colorMode: mode }); });
      return mode;
    },
    modeName: function (mode) { return ['跟随系统', '浅色', '深色'][U.clampInt(mode, 0, 2)]; },
    init: function () {
      apply();
      try {
        if (global.matchMedia) {
          mq = global.matchMedia('(prefers-color-scheme: dark)');
          var handler = function () { if (settings().colorMode === 0) apply(); };
          if (mq.addEventListener) mq.addEventListener('change', handler);
          else if (mq.addListener) mq.addListener(handler);
        }
      } catch (e) {}
      F.store.subscribe('settings', function () { apply(); });
    }
  };
})(window);