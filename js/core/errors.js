/* 随心流 Flowin · 前端错误日志（借鉴 SAT-Math error-journal.js）
 * 捕获 window error / 资源加载失败 / unhandledrejection，去噪去重后留最近 15 条到 sessionStorage，
 * 设置页「诊断信息」可一键复制给后勤排查。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var KEY = 'flowin.v2.errlog';
  var MAX = 15;
  var list = [];

  function load() {
    try {
      var raw = global.sessionStorage.getItem(KEY);
      if (!raw) return;
      var arr = JSON.parse(raw);
      if (Array.isArray(arr)) list = arr.slice(-MAX);
    } catch (e) {}
  }
  function save() {
    try { global.sessionStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch (e) {}
  }
  function isNoise(msg) {
    return /^(Script error\.?|ResizeObserver loop)/i.test(msg) || /^The operation was aborted/i.test(msg);
  }
  function push(kind, msg, src, line) {
    try {
      msg = String(msg == null ? '' : msg).replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!msg || isNoise(msg)) return;
      var last = list[list.length - 1];
      if (last && last.k === kind && last.m === msg && Date.now() - (last.t || 0) < 4000) return;
      list.push({
        t: Date.now(), k: kind, m: msg,
        s: String(src || '').split(/[?#]/)[0].split('/').pop().slice(0, 60),
        l: Number(line) || 0
      });
      if (list.length > MAX) list = list.slice(-MAX);
      save();
    } catch (e) {}
  }
  function stamp(ts) {
    var d = new Date(ts || Date.now());
    var p = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  load();
  if (global.addEventListener) {
    global.addEventListener('error', function (e) {
      try {
        var t = e && e.target;
        if (t && t !== global && t.tagName) {
          var u = t.src || t.href || '';
          if (u) push('res', t.tagName.toLowerCase() + ' 加载失败', u, 0);
          return;
        }
        push('err', (e && e.message) || 'unknown error', (e && e.filename) || '', (e && e.lineno) || 0);
      } catch (err) {}
    }, true);
    global.addEventListener('unhandledrejection', function (e) {
      try {
        var r = e && e.reason;
        push('prom', (r && (r.message || r)) || 'unhandled rejection', '', 0);
      } catch (err) {}
    });
  }

  F.errors = {
    push: push,
    count: function () { return list.length; },
    list: function () { return list.slice(); },
    clear: function () { list = []; save(); },
    dump: function () {
      var html = document.documentElement || {};
      var lines = [
        '随心流 Flowin 诊断信息',
        '版本: ' + (F.VERSION || '?'),
        '时间: ' + stamp(Date.now()),
        '页面: ' + String(global.location && global.location.href || ''),
        '主题: ' + ((html.dataset && html.dataset.theme) || '?'),
        'UA: ' + String((global.navigator && global.navigator.userAgent) || '?'),
        '错误: ' + list.length
      ];
      for (var i = 0; i < list.length; i++) {
        var x = list[i];
        lines.push('- [' + stamp(x.t) + '] ' + x.k + ' ' + x.m + (x.s ? ' @' + x.s + (x.l ? ':' + x.l : '') : ''));
      }
      return lines.join('\n');
    }
  };
})(window);