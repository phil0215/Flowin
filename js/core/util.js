/* 随心流 Flowin · 基础工具层（DOM 查询 / 格式化 / 城市时间 / 剪贴板 / 下载 / 输入判定） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA;
  var U = (F.util = {});

  U.$ = function (sel, root) {
    return typeof sel === 'string' ? (root || document).querySelector(sel) : sel;
  };
  U.$$ = function (sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  };
  U.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  U.clamp = function (n, lo, hi) { return Math.max(lo, Math.min(hi, n)); };
  U.clampInt = function (v, lo, hi) {
    var n = Math.floor(Number(v));
    if (!isFinite(n)) n = lo;
    return Math.max(lo, Math.min(hi, n));
  };
  U.pad = function (n) { n = Number(n) || 0; return n < 10 ? '0' + n : String(n); };
  U.clone = function (o) { return o == null ? o : JSON.parse(JSON.stringify(o)); };
  U.debounce = function (fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(self, args); }, ms || 120);
    };
  };
  U.isTyping = function (el) {
    el = el || document.activeElement;
    if (!el) return false;
    var tag = String(el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
  };
  U.bytes = function (n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  };

  /* ---------------- 时间格式化（与鸿蒙端 Fmt 对齐） ---------------- */
  U.fmt = {
    pad: U.pad,
    stopwatch: function (ms) {
      var totalCs = Math.floor(Math.max(0, ms) / 10);
      var cs = totalCs % 100;
      var totalSec = Math.floor(totalCs / 100);
      return U.pad(Math.floor(totalSec / 60)) + ':' + U.pad(totalSec % 60) + '.' + U.pad(cs);
    },
    clock: function (ms) {
      var totalSec = Math.max(0, Math.floor(ms / 1000));
      return U.pad(Math.floor(totalSec / 3600)) + ':' + U.pad(Math.floor(totalSec / 60) % 60) + ':' + U.pad(totalSec % 60);
    },
    countdown: function (ms) {
      var totalSec = Math.max(0, Math.ceil(ms / 1000));
      return U.pad(Math.floor(totalSec / 3600)) + ':' + U.pad(Math.floor(totalSec / 60) % 60) + ':' + U.pad(totalSec % 60);
    },
    wallClock: function (hour, minute, second, showSecond) {
      if (showSecond === undefined) showSecond = true;
      var hm = U.pad(hour) + ':' + U.pad(minute);
      return showSecond ? hm + ':' + U.pad(second) : hm;
    },
    weekday: function (date) { return DATA.weekdays[date.getDay()]; },
    dateCN: function (date) {
      return date.getFullYear() + ' 年 ' + (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日';
    },
    ymd: function (date) {
      return date.getFullYear() + '-' + U.pad(date.getMonth() + 1) + '-' + U.pad(date.getDate());
    },
    hm: function (hour, minute) { return U.pad(hour) + ':' + U.pad(minute); },
    offsetDesc: function (offset, localOffset, dayLabel) {
      if (dayLabel === undefined) dayLabel = '今天';
      if (localOffset === undefined) localOffset = -new Date().getTimezoneOffset() / 60;
      var diff = offset - localOffset;
      if (Math.abs(diff) < 0.01) return dayLabel + '，与本地相同';
      var sign = diff > 0 ? '早' : '晚';
      var totalMin = Math.round(Math.abs(diff) * 60);
      var h = Math.floor(totalMin / 60);
      var m = totalMin % 60;
      if (m === 0) return dayLabel + '，' + sign + h + '小时';
      if (h === 0) return dayLabel + '，' + sign + m + '分钟';
      return dayLabel + '，' + sign + h + '小时' + m + '分钟';
    },
    utcOffset: function (offset) {
      if (offset === 0) return 'UTC±0';
      var sign = offset > 0 ? '+' : '-';
      var abs = Math.abs(offset);
      var h = Math.floor(abs), m = Math.round((abs - h) * 60);
      return 'UTC' + sign + h + (m ? ':' + U.pad(m) : '');
    },
    repeatText: function (mode, days) {
      if (mode === 0) return '单次';
      if (mode === 1) return '每天';
      if (mode === 2) return '法定工作日';
      if (mode === 3) return '周末';
      days = days || [];
      var selected = DATA.dayOrder.filter(function (d) { return days.indexOf(d) >= 0; });
      if (selected.length === 0) return '单次';
      return '每周' + selected.map(function (d) { return DATA.dayLabels[d]; }).join('、');
    },
    durationText: function (sec) {
      sec = Math.max(0, Math.round(sec));
      var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
      var parts = [];
      if (h) parts.push(h + ' 小时');
      if (m) parts.push(m + ' 分钟');
      if (s || !parts.length) parts.push(s + ' 秒');
      return parts.join(' ');
    },
    humanLeft: function (ms) {
      var totalMin = Math.max(1, Math.round(ms / 60000));
      var d = Math.floor(totalMin / 1440), h = Math.floor((totalMin % 1440) / 60), m = totalMin % 60;
      if (d > 0) return d + ' 天 ' + h + ' 小时';
      if (h > 0) return h + ' 小时 ' + m + ' 分钟';
      return m + ' 分钟';
    }
  };

  /* 城市当地时间（用 UTC 字段 + 时区偏移，避开本机时区/夏令时干扰）
   * 对应鸿蒙端 world clock 的 offset 计算口径；dayLabel 为「昨天 / 今天 / 明天」。 */
  U.cityParts = function (now, offset) {
    now = now || Date.now();
    var d = new Date(now + offset * 3600 * 1000);
    var y = d.getUTCFullYear(), mo = d.getUTCMonth(), da = d.getUTCDate();
    var h = d.getUTCHours(), mi = d.getUTCMinutes(), s = d.getUTCSeconds(), wd = d.getUTCDay();
    var ld = new Date(now);
    var cityDay = Date.UTC(y, mo, da);
    var locDay = Date.UTC(ld.getFullYear(), ld.getMonth(), ld.getDate());
    var dayDiff = Math.round((cityDay - locDay) / 86400000);
    return {
      y: y, m: mo + 1, d: da, h: h, mi: mi, s: s, weekday: DATA.weekdays[wd],
      dayLabel: dayDiff < 0 ? '昨天' : dayDiff > 0 ? '明天' : '今天'
    };
  };

  /* ---------------- 下载 / 剪贴板（均带环境兜底） ---------------- */
  U.download = function (filename, text, mime) {
    try {
      var BlobCtor = global.Blob;
      var URL = global.URL || global.webkitURL;
      if (!BlobCtor || !URL || !URL.createObjectURL) return false;
      var blob = new BlobCtor([text], { type: mime || 'text/plain;charset=utf-8' });
      var href = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = href; a.download = filename; a.style.display = 'none';
      document.body.appendChild(a); a.click();
      document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(href); } catch (e) {} }, 1500);
      return true;
    } catch (e) { return false; }
  };

  U.copyText = function (text) {
    try {
      if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
        return global.navigator.clipboard.writeText(String(text)).then(function () { return true; }, function () { return fallbackCopy(text); });
      }
    } catch (e) {}
    return Promise.resolve(fallbackCopy(text));
  };
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = String(text);
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand && document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }
})(window);