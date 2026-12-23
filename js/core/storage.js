/* 随心流 Flowin · 存储层（借鉴 SAT-Math big-store.js / storage-guard.js 的容错思路）
 * - 所有键带命名空间前缀 flowin.v2.，与 v1 键隔离
 * - JSON 读写全程 try/catch；解析失败的数据隔离到 flowin.v2.bad.<key>.<ts> 后再回退默认值
 * - 写入失败（配额满/隐私模式）不抛错，发 bus 事件并尝试裁剪旧记录兜底
 * - 提供用量统计与 v1 遗留键只读访问（给迁移用）
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA || {};
  var PREFIX = DATA.storagePrefix || 'flowin.v2.';
  var failures = 0;
  var QUOTA_LIMIT = 5 * 1024 * 1024;
  var MAX_BAD_TOTAL = 20;
  var MAX_BAD_SAME = 3;

  function ls() { try { return global.localStorage; } catch (e) { return null; } }

  function fail(key, err) {
    failures++;
    var detail = { key: String(key), error: String((err && err.message) || err || 'write failed'), count: failures, at: Date.now() };
    try { if (F.bus) F.bus.emit('storage:failed', detail); } catch (e) {}
  }

  var storage = (F.storage = {
    prefix: PREFIX,
    getAllPrefix: PREFIX,
    get: function (key, fallback) {
      var s = ls(); if (!s) return fallback;
      var raw;
      try { raw = s.getItem(PREFIX + key); } catch (e) { return fallback; }
      if (raw === null || raw === '') return fallback;
      try { return JSON.parse(raw); } catch (e) { storage.quarantine(key, raw); return fallback; }
    },
    set: function (key, value) {
      var s = ls(); if (!s) { fail(key, 'localStorage 不可用'); return false; }
      var str;
      try { str = JSON.stringify(value); } catch (e) { fail(key, e); return false; }
      try { s.setItem(PREFIX + key, str); return true; } catch (e) { fail(key, e); return false; }
    },
    remove: function (key) {
      var s = ls(); if (!s) return false;
      try { s.removeItem(PREFIX + key); return true; } catch (e) { return false; }
    },
    has: function (key) {
      var s = ls(); if (!s) return false;
      try { return s.getItem(PREFIX + key) !== null; } catch (e) { return false; }
    },
    quarantine: function (key, raw) {
      var s = ls(); if (!s) return;
      var prefix = PREFIX + 'bad.' + String(key) + '.';
      var newKey = prefix + Date.now();
      var val = String(raw).slice(0, 5000);
      function badKeys() {
        var arr = [];
        try {
          for (var i = 0; i < s.length; i++) {
            var k = s.key(i);
            if (k && k.indexOf(PREFIX + 'bad.') === 0) arr.push(k);
          }
        } catch (e) {}
        return arr.sort();
      }
      try {
        // 隔离区必须有界：同一个键最多留最近 3 份、全部坏数据最多 20 份，避免反复损坏把 localStorage 配额吃满
        var same = badKeys().filter(function (k) { return k.indexOf(prefix) === 0; });
        while (same.length >= MAX_BAD_SAME) { var v1 = same.shift(); try { s.removeItem(v1); } catch (e1) {} }
        var all = badKeys();
        while (all.length >= MAX_BAD_TOTAL) { var v2 = all.shift(); try { s.removeItem(v2); } catch (e2) {} }
        s.setItem(newKey, val);
      } catch (e) {
        // 配额已满：再淘汰最旧坏数据重试，仍失败则放弃隔离，不阻塞读取回退
        try {
          var rest = badKeys();
          for (var t = 0; t < 3 && rest.length; t++) {
            try { s.removeItem(rest.shift()); } catch (e3) {}
            try { s.setItem(newKey, val); return; } catch (e4) {}
          }
        } catch (e5) {}
      }
    },
    legacyHas: function (legacyName) {
      var s = ls(), lk = (DATA.legacyKeys || {})[legacyName];
      if (!s || !lk) return false;
      try { return s.getItem(lk) !== null; } catch (e) { return false; }
    },
    legacyGet: function (legacyName, fallback) {
      var s = ls(), lk = (DATA.legacyKeys || {})[legacyName];
      if (!s || !lk) return fallback;
      try {
        var raw = s.getItem(lk);
        if (raw === null || raw === '') return fallback;
        return JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    scan: function () {
      var s = ls(), bytes = 0, items = 0, keys = [];
      if (!s) return { bytes: 0, items: 0, keys: [] };
      try {
        for (var i = 0; i < s.length; i++) {
          var k = s.key(i);
          if (k && k.indexOf(PREFIX) === 0) {
            var v = s.getItem(k) || '';
            bytes += (k.length + v.length) * 2;
            items++;
            keys.push(k);
          }
        }
      } catch (e) {}
      return { bytes: bytes, items: items, keys: keys };
    },
    usage: function () {
      var r = storage.scan();
      return { bytes: r.bytes, items: r.items, limit: QUOTA_LIMIT, percent: Math.min(100, Math.round(r.bytes / QUOTA_LIMIT * 1000) / 10) };
    },
    failures: function () { return failures; },
    dumpAll: function () {
      var out = {}, r = storage.scan();
      for (var i = 0; i < r.keys.length; i++) {
        var k = r.keys[i], name = k.slice(PREFIX.length);
        if (name.indexOf('bad.') === 0) continue;
        out[name] = storage.get(name, null);
      }
      return out;
    },
    clearAll: function (keepMeta) {
      var r = storage.scan();
      for (var i = 0; i < r.keys.length; i++) {
        var name = r.keys[i].slice(PREFIX.length);
        if (name.indexOf('bad.') === 0) continue;
        if (keepMeta && name === 'meta') continue;
        storage.remove(name);
      }
    }
  });

  /* 写入失败兜底：配额满时优先裁剪最旧的心流记录，给设置/闹钟让路 */
  if (F.bus) {
    F.bus.on('storage:failed', function (d) {
      try {
        if (!d || d.key === 'records') return;
        var rec = storage.get('records', null);
        if (Array.isArray(rec) && rec.length > 600) storage.set('records', rec.slice(0, 600));
      } catch (e) {}
    });
  }
})(window);