/* 随心流 Flowin · 通知 / 震动层（浏览器通知 + vibrate，全部带兜底） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var N = global.Notification || null;

  F.notify = {
    supported: !!N,
    permission: function () {
      try { return N ? N.permission : 'unsupported'; } catch (e) { return 'unsupported'; }
    },
    request: function () {
      if (!N || typeof N.requestPermission !== 'function') return Promise.resolve('unsupported');
      try {
        var p = N.requestPermission();
        if (p && typeof p.then === 'function') return p.catch(function () { return 'denied'; });
        return Promise.resolve(N.permission || 'denied');
      } catch (e) { return Promise.resolve('denied'); }
    },
    show: function (title, body, opts) {
      if (!N || N.permission !== 'granted') return false;
      try {
        var o = Object.assign({ body: body || '', icon: 'assets/logo.png', tag: 'flowin' }, opts || {});
        var n = new N(title, o);
        return n;
      } catch (e) { return false; }
    },
    vibrate: function (pattern) {
      try {
        var on = F.store ? F.store.get('settings').vibrate : true;
        if (on && global.navigator && typeof global.navigator.vibrate === 'function') global.navigator.vibrate(pattern || 200);
      } catch (e) {}
    }
  };
})(window);