/* 随心流 Flowin · 屏幕常亮（Wake Lock API，带降级） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var sentinel = null, on = false;

  function emit() { try { F.bus && F.bus.emit('wake:change', on); } catch (e) {} }

  var wake = (F.wake = {
    supported: !!(global.navigator && global.navigator.wakeLock && typeof global.navigator.wakeLock.request === 'function'),
    active: function () { return on; },
    request: function () {
      if (!wake.supported) return Promise.resolve(false);
      if (sentinel) return Promise.resolve(true);
      try {
        return global.navigator.wakeLock.request('screen').then(function (s) {
          sentinel = s; on = true; emit();
          try {
            s.addEventListener('release', function () {
              if (sentinel === s) { sentinel = null; on = false; emit(); }
            });
          } catch (e) {}
          return true;
        }, function () { return false; });
      } catch (e) { return Promise.resolve(false); }
    },
    release: function () {
      if (sentinel) { try { sentinel.release(); } catch (e) {} }
      sentinel = null;
      if (on) { on = false; emit(); }
    }
  });
})(window);