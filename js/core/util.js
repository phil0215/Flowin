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
  /* 严格日期校验：仅接受真实存在的 YYYY-MM-DD（拒绝 2026-02-31、2026-1a-01 等脏串） */
  U.isValidDateStr = function (s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var y = Number(s.slice(0, 4)), m = Number(s.slice(5, 7)), d = Number(s.slice(8, 10));
    if (y < 1000 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    var dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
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
      if (mode === 2) return '周一至周五';
      if (mode === 3) return '周末';
      days = days || [];
      var selected = DATA.dayOrder.filter(function (d) { return days.indexOf(d) >= 0; });
      // 自定义重复未选任何一天时不能显示成“单次”（会误导用户以为是一次性闹钟）
      if (selected.length === 0) return '未选重复日';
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

  /* 城市时区：常见城市映射到 IANA 时区，支持夏令时；未覆盖城市回退固定 offset。
   * 不写进存储，按城市名称/地区在运行时解析，旧数据与新添加城市都能生效。 */
  var TZ_BY_NAME = {
    '菲尼克斯': 'America/Phoenix', '檀香山': 'Pacific/Honolulu', '安克雷奇': 'America/Anchorage',
    '布里斯班': 'Australia/Brisbane', '黄金海岸': 'Australia/Brisbane',
    '珀斯': 'Australia/Perth', '阿德莱德': 'Australia/Adelaide', '达尔文': 'Australia/Darwin',
    '悉尼': 'Australia/Sydney', '墨尔本': 'Australia/Sydney', '堪培拉': 'Australia/Sydney',
    '莫斯科': 'Europe/Moscow', '圣彼得堡': 'Europe/Moscow', '喀山': 'Europe/Moscow',
    '符拉迪沃斯托克': 'Asia/Vladivostok'
  };
  var TZ_BY_REGION = {
    '英国': 'Europe/London', '爱尔兰': 'Europe/Dublin', '葡萄牙': 'Europe/Lisbon',
    '法国': 'Europe/Paris', '德国': 'Europe/Berlin', '意大利': 'Europe/Rome',
    '西班牙': 'Europe/Madrid', '荷兰': 'Europe/Amsterdam', '比利时': 'Europe/Brussels',
    '瑞士': 'Europe/Zurich', '奥地利': 'Europe/Vienna', '捷克': 'Europe/Prague',
    '匈牙利': 'Europe/Budapest', '波兰': 'Europe/Warsaw', '瑞典': 'Europe/Stockholm',
    '挪威': 'Europe/Oslo', '丹麦': 'Europe/Copenhagen', '芬兰': 'Europe/Helsinki',
    '希腊': 'Europe/Athens', '保加利亚': 'Europe/Sofia', '罗马尼亚': 'Europe/Bucharest',
    '塞尔维亚': 'Europe/Belgrade', '克罗地亚': 'Europe/Zagreb', '斯洛文尼亚': 'Europe/Ljubljana',
    '斯洛伐克': 'Europe/Bratislava', '立陶宛': 'Europe/Vilnius', '拉脱维亚': 'Europe/Riga',
    '爱沙尼亚': 'Europe/Tallinn', '乌克兰': 'Europe/Kyiv', '马耳他': 'Europe/Malta',
    '卢森堡': 'Europe/Luxembourg', '冰岛': 'Atlantic/Reykjavik', '埃及': 'Africa/Cairo',
    '摩洛哥': 'Africa/Casablanca', '以色列': 'Asia/Jerusalem', '黎巴嫩': 'Asia/Beirut',
    '约旦': 'Asia/Amman', '叙利亚': 'Asia/Damascus', '智利': 'America/Santiago',
    '巴拉圭': 'America/Asuncion', '古巴': 'America/Havana', '新西兰': 'Pacific/Auckland'
  };
  var TZ_US_OFFSET = {
    '-5': 'America/New_York', '-6': 'America/Chicago', '-7': 'America/Denver',
    '-8': 'America/Los_Angeles', '-9': 'America/Anchorage', '-10': 'Pacific/Honolulu'
  };
  var TZ_CA_OFFSET = {
    '-5': 'America/Toronto', '-6': 'America/Winnipeg', '-7': 'America/Edmonton', '-8': 'America/Vancouver'
  };
  var tzFormatters = {};

  function tzIdForCity(city) {
    if (!city || typeof city !== 'object') return '';
    if (typeof city.tzId === 'string' && city.tzId) return city.tzId;
    var name = String(city.name || '');
    if (TZ_BY_NAME[name]) return TZ_BY_NAME[name];
    var region = String(city.region || '');
    if (TZ_BY_REGION[region]) return TZ_BY_REGION[region];
    var off = Number(city.offset) || 0;
    if (region === '美国') return TZ_US_OFFSET[String(off)] || '';
    if (region === '加拿大') return TZ_CA_OFFSET[String(off)] || '';
    if (region === '墨西哥') return off === -6 ? 'America/Mexico_City' : off === -5 ? 'America/Cancun' : '';
    return '';
  }
  function zoneParts(now, tzId) {
    var dtf = tzFormatters[tzId];
    if (!dtf) {
      dtf = tzFormatters[tzId] = new global.Intl.DateTimeFormat('en-US', {
        timeZone: tzId, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
      });
    }
    var parts = {};
    dtf.formatToParts(new Date(now)).forEach(function (p) { if (p.type) parts[p.type] = p.value; });
    var y = Number(parts.year), m = Number(parts.month), d = Number(parts.day);
    var h = Number(parts.hour), mi = Number(parts.minute), s = Number(parts.second);
    if (!(y && m && d) || !isFinite(h)) throw new Error('invalid timezone parts');
    if (h === 24) h = 0;
    return { y: y, m: m, d: d, h: h, mi: mi, s: s };
  }
  function zoneOffset(now, tzId) {
    var p = zoneParts(now, tzId);
    var asUTC = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
    var truncated = Math.floor(now / 1000) * 1000;
    return Math.round(((asUTC - truncated) / 3600000) * 100) / 100;
  }
  U.tzIdForCity = tzIdForCity;
  U.cityOffset = function (city, now) {
    now = now || Date.now();
    if (!city || typeof city !== 'object') return Number(city) || 0;
    var tz = tzIdForCity(city);
    if (tz) {
      try { return zoneOffset(now, tz); } catch (e) {}
    }
    return Number(city.offset) || 0;
  };

  /* 城市当地时间：支持 IANA 时区（含夏令时）；传数字 offset 时保持原固定偏移口径。
   * dayLabel 为「昨天 / 今天 / 明天」。 */
  U.cityParts = function (now, offsetOrCity) {
    now = now || Date.now();
    var tz = '', offset = 0;
    if (offsetOrCity && typeof offsetOrCity === 'object') {
      tz = tzIdForCity(offsetOrCity);
      offset = Number(offsetOrCity.offset) || 0;
    } else {
      offset = Number(offsetOrCity) || 0;
    }
    var y, mo, da, h, mi, s, wd;
    if (tz) {
      try {
        var z = zoneParts(now, tz);
        y = z.y; mo = z.m - 1; da = z.d; h = z.h; mi = z.mi; s = z.s;
        wd = new Date(Date.UTC(y, mo, da)).getUTCDay();
      } catch (e) { tz = ''; }
    }
    if (!tz) {
      var d = new Date(now + offset * 3600 * 1000);
      y = d.getUTCFullYear(); mo = d.getUTCMonth(); da = d.getUTCDate();
      h = d.getUTCHours(); mi = d.getUTCMinutes(); s = d.getUTCSeconds(); wd = d.getUTCDay();
    }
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
    var prev = document.activeElement;
    try {
      var ta = document.createElement('textarea');
      ta.value = String(text);
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
      document.body.appendChild(ta);
      try { ta.focus({ preventScroll: true }); } catch (e0) { try { ta.focus(); } catch (e00) {} }
      ta.select();
      try { if (ta.setSelectionRange) ta.setSelectionRange(0, ta.value.length); } catch (eSel) {}
      var ok = false;
      try { ok = document.execCommand && document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
    finally {
      // 兜底复制借用了临时 textarea 的焦点；移除后把焦点还给触发复制的按钮，键盘/读屏不被甩回 body
      try { if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true }); }
      catch (eR) { try { if (prev && prev.focus && document.contains(prev)) prev.focus(); } catch (eR2) {} }
    }
  }
})(window);