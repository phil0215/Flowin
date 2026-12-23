/* 随心流 Flowin · 键盘快捷键层（全局组合键 + 页面级快捷键）
 * 全局：Ctrl/⌘+K 快速跳转（app.js 注册）；页面：Space 开始/暂停（focus / stopwatch）
 * 输入框聚焦或弹层打开时页面级快捷键不触发。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util;
  var globalBindings = {};
  var pageBindings = [];

  function comboOf(e) {
    var parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('mod');
    if (e.altKey) parts.push('alt');
    if (e.shiftKey) parts.push('shift');
    var k = e.key;
    if (k === ' ' || k === 'Spacebar') k = 'Space';
    else if (k && k.length === 1) k = k.toLowerCase();
    parts.push(k);
    return parts.join('+');
  }

  function modalOpen() {
    return !!(F.ui && typeof F.ui.modalCount === 'function' && F.ui.modalCount() > 0);
  }

  /* 焦点在按钮 / 链接 / 表单控件上时，Space/Enter 属于该控件自身，页面级快捷键不得抢占 */
  function interactiveTarget(t) {
    if (!t || typeof t.closest !== 'function') return false;
    return !!t.closest('button, a[href], input, textarea, select, summary, [contenteditable="true"], [role="button"], [role="tab"], [role="option"]');
  }

  function onKey(e) {
    var combo = comboOf(e);
    if (globalBindings[combo]) {
      var r;
      try { r = globalBindings[combo](e, combo); } catch (err) { r = undefined; }
      if (r === true && e.preventDefault) e.preventDefault();
      return;
    }
    if (modalOpen()) return;
    if (combo === 'Escape') return;
    if (U.isTyping(e.target)) return;
    if (interactiveTarget(e.target)) return;
    for (var i = 0; i < pageBindings.length; i++) {
      if (pageBindings[i].combo === combo) {
        var res;
        try { res = pageBindings[i].fn(e); } catch (err2) { res = undefined; }
        if (res === true && e.preventDefault) e.preventDefault();
        return;
      }
    }
  }

  var keys = (F.keys = {
    init: function () {
      if (keys._inited) return;
      keys._inited = true;
      global.addEventListener('keydown', onKey);
    },
    on: function (combo, fn) { globalBindings[combo] = fn; },
    off: function (combo) { delete globalBindings[combo]; },
    page: function (combo, fn) {
      var b = { combo: combo, fn: fn };
      pageBindings.push(b);
      return function () {
        var i = pageBindings.indexOf(b);
        if (i >= 0) pageBindings.splice(i, 1);
      };
    },
    clearPage: function () { pageBindings = []; },
    comboOf: comboOf,
    _inited: false
  });
})(window);