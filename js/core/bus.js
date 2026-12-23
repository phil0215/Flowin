/* 随心流 Flowin · 事件总线（模块间解耦通信） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var handlers = {};
  F.bus = {
    on: function (evt, fn) {
      (handlers[evt] = handlers[evt] || []).push(fn);
      return function () { F.bus.off(evt, fn); };
    },
    once: function (evt, fn) {
      var un = F.bus.on(evt, function (p) { un(); fn(p); });
      return un;
    },
    off: function (evt, fn) {
      var a = handlers[evt]; if (!a) return;
      var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
    },
    emit: function (evt, payload) {
      var a = (handlers[evt] || []).slice();
      for (var i = 0; i < a.length; i++) {
        try { a[i](payload); } catch (e) { /* 订阅者异常不能影响主流程 */ }
      }
    },
    listeners: function (evt) { return (handlers[evt] || []).length; }
  };
})(window);