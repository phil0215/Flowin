/* 随心流 Flowin · 屏幕常亮（Wake Lock API，带降级 + 持有者引用计数）
 * request(owner) / release(owner) 成对调用：多个页面同时需要常亮时，释放其中一个不会误关其他页面的锁。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var sentinel = null, on = false, pending = null;
  var owners = {};

  function emit() { try { F.bus && F.bus.emit('wake:change', on); } catch (e) {} }
  function hasOwners() { return Object.keys(owners).length > 0; }
  function releaseSentinel() {
    if (sentinel) {
      var s = sentinel;
      sentinel = null;
      try { s.release(); } catch (e) {}
    }
    if (on) { on = false; emit(); }
  }
  function acquire() {
    if (!wake.supported) return Promise.resolve(false);
    if (sentinel) return Promise.resolve(true);
    if (pending) return pending;
    try {
      pending = global.navigator.wakeLock.request('screen').then(function (s) {
        pending = null;
        if (!hasOwners()) { try { s.release(); } catch (e) {} return false; }
        sentinel = s; on = true; emit();
        try {
          s.addEventListener('release', function () {
            if (sentinel === s) {
              sentinel = null; on = false; emit();
              if (hasOwners()) acquire();
            }
          });
        } catch (e) {}
        return true;
      }, function () { pending = null; return false; });
      return pending;
    } catch (e) {
      pending = null;
      return Promise.resolve(false);
    }
  }

  var wake = (F.wake = {
    supported: !!(global.navigator && global.navigator.wakeLock && typeof global.navigator.wakeLock.request === 'function'),
    active: function (owner) {
      if (owner) return !!owners[owner];
      return on;
    },
    owners: function () { return Object.keys(owners); },
    request: function (owner) {
      owner = owner || 'default';
      if (!wake.supported) return Promise.resolve(false);
      owners[owner] = true;
      return acquire().then(function (ok) {
        if (!ok) {
          // 申请失败不能把持有者留在 owners 里：否则按钮显示「常亮已开」、再点只是释放而不会重试
          if (owners[owner]) {
            delete owners[owner];
            emit();
          }
          return false;
        }
        return true;
      });
    },
    release: function (owner) {
      owner = owner || 'default';
      delete owners[owner];
      if (!hasOwners()) {
        if (pending) {
          // 请求还在路上：等它返回后 acquire() 会发现无人持有并立刻释放
          pending.then(function () {
            if (!hasOwners()) releaseSentinel();
          }, function () {});
        } else {
          releaseSentinel();
        }
      }
    },
    releaseAll: function () {
      owners = {};
      releaseSentinel();
    }
  });
})(window);