/* 随心流 Flowin · 状态存储层（响应式分片 store + 数据校验/清洗 + v1 → v2 迁移 + 持久化）
 * 分片：settings / records / cities / mainCityId / alarms / snooze / timers
 * 每次 set 都会校验并异步落盘，同时支持订阅（按分片或 '*' 全部）。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, S = F.storage, bus = F.bus, U = F.util;
  var CITIES = global.FLOWIN_CITIES || [];
  var PERSIST_DELAY = 120;

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function num(v, dflt) { var n = Number(v); return isFinite(n) ? n : dflt; }
  function intIn(v, lo, hi, dflt) {
    var n = Number(v);
    if (!isFinite(n)) n = dflt;
    n = Math.floor(n);
    return Math.max(lo, Math.min(hi, n));
  }

  /* ---------------- 各分片清洗函数 ---------------- */
  function soundscapeExists(key) {
    for (var i = 0; i < DATA.soundscapes.length; i++) if (DATA.soundscapes[i].key === key) return true;
    return false;
  }

  function sanitizeSettings(raw) {
    var d = DATA.defaultSettings;
    var m = Object.assign({}, d, isObj(raw) ? raw : {});
    var out = {};
    out.colorMode = intIn(m.colorMode, 0, 2, d.colorMode);
    out.rhythm = intIn(m.rhythm, 0, DATA.rhythms.length - 1, d.rhythm);
    out.focusMin = intIn(m.focusMin, 1, 120, d.focusMin);
    out.restMin = intIn(m.restMin, 1, 120, d.restMin);
    out.sleepMin = intIn(m.sleepMin, 1, 120, d.sleepMin);
    out.progressMode = intIn(m.progressMode, 0, 2, d.progressMode);
    out.showSecond = m.showSecond !== false;
    out.timerRingtone = m.timerRingtone === DATA.ringtoneSilent ? DATA.ringtoneSilent : DATA.ringtoneSystem;
    out.dailyGoal = intIn(m.dailyGoal, DATA.dailyGoalRange.min, DATA.dailyGoalRange.max, d.dailyGoal);
    out.soundEnabled = m.soundEnabled !== false;
    out.vibrate = m.vibrate !== false;
    out.soundscape = soundscapeExists(m.soundscape) ? m.soundscape : 'none';
    out.soundVolume = Math.max(0, Math.min(1, Math.round(num(m.soundVolume, d.soundVolume) * 100) / 100));
    out.fontScale = Number(m.fontScale) === 1 ? 1 : 0;
    return out;
  }

  function sanitizeRecords(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    // 第十轮（清 O14）：记录只能「落在今天及以前」——非正时间戳（1970/负数）与明天 0 点起的未来日期记录
    // 视为脏数据（时钟错乱、手改备份）直接拒收，避免污染总时长、今日/本周、连续天数与热力图。
    var nd = new Date(Date.now());
    var horizon = new Date(nd.getFullYear(), nd.getMonth(), nd.getDate() + 1).getTime();
    for (var i = 0; i < raw.length && out.length < 10000; i++) {
      var r = raw[i];
      if (!isObj(r)) continue;
      var ts = Number(r.ts), minutes = Number(r.minutes), mode = Math.floor(Number(r.mode));
      if (!isFinite(ts) || !isFinite(minutes)) continue;
      if (ts <= 0 || ts >= horizon) continue;
      if (!isFinite(mode) || mode < 0 || mode > 5) continue;
      if (minutes < 0 || minutes > 1440) continue;
      var defTag = mode === 0 ? '专注' : ((DATA.modes[mode] && DATA.modes[mode].name) || '专注');
      var tag = typeof r.tag === 'string' && r.tag.trim() ? r.tag.trim().slice(0, 8) : defTag;
      // 旧版本把休息/睡眠记录也标成「专注」：加载/导入时归一为模式名，避免污染标签分布
      if (mode !== 0 && tag === '专注') tag = defTag;
      out.push({ ts: ts, mode: mode, minutes: minutes, tag: tag });
    }
    // 后勤第十一轮：导入/旧存档里的记录顺序不可信，统一按时间倒序（新→旧），
    // 「最近记录」第一屏、单条删除索引与统计页顺序才对得上，不再取决于备份里的排列。
    out.sort(function (a, b) { return b.ts - a.ts; });
    return out;
  }

  function defaultCities() {
    var out = [], seq = 0;
    for (var i = 0; i < DATA.defaultCities.length; i++) {
      var seed = null;
      for (var j = 0; j < CITIES.length; j++) if (CITIES[j].name === DATA.defaultCities[i]) { seed = CITIES[j]; break; }
      if (seed) out.push(cityFromSeed(seed, ++seq));
    }
    return out;
  }
  function cityFromSeed(seed, id) {
    return {
      id: id, name: String(seed.name).slice(0, 30),
      region: String(seed.region || ''), offset: Number(seed.offset) || 0,
      tzName: String(seed.tzName || ''), pinyin: String(seed.pinyin || '')
    };
  }
  function loadCities(raw) {
    if (!Array.isArray(raw)) return defaultCities();
    var out = [], usedNames = {}, usedIds = {}, seq = 0, maxId = 0, i;
    for (i = 0; i < raw.length; i++) {
      var c = raw[i];
      if (!isObj(c) || typeof c.name !== 'string' || !c.name.trim()) continue;
      var name = c.name.trim().slice(0, 30);
      if (usedNames[name]) continue;
      var offset = Number(c.offset);
      if (!isFinite(offset)) continue;
      usedNames[name] = true;
      var id = (Number.isInteger(c.id) && c.id > 0) ? c.id : 0;
      if (id > maxId) maxId = id;
      out.push({ id: id, name: name, region: String(c.region || ''), offset: offset, tzName: String(c.tzName || ''), pinyin: String(c.pinyin || '') });
      if (out.length >= DATA.cityLimit) break;
    }
    for (i = 0; i < out.length; i++) {
      var cid = out[i].id;
      if (cid === 0 || usedIds[cid]) cid = ++maxId;
      usedIds[cid] = true;
      out[i].id = cid;
      if (cid > seq) seq = cid;
    }
    return out;
  }

  function resolveMainCity(raw, cities) {
    var id = Number(raw);
    if (Number.isInteger(id) && cities.some(function (c) { return c.id === id; })) return id;
    return cities.length ? cities[0].id : 0;
  }

  function defaultAlarms() {
    var out = [];
    for (var i = 0; i < DATA.defaultAlarms.length; i++) {
      var a = U.clone(DATA.alarmDefault);
      a.id = i + 1;
      a.hour = DATA.defaultAlarms[i][0];
      a.minute = DATA.defaultAlarms[i][1];
      out.push(a);
    }
    return out;
  }
  function sanitizeAlarm(raw) {
    if (!isObj(raw)) return null;
    if (!isFinite(Number(raw.hour)) || !isFinite(Number(raw.minute))) return null;
    var days = [];
    if (Array.isArray(raw.repeatDays)) {
      for (var i = 0; i < raw.repeatDays.length; i++) {
        var d = Number(raw.repeatDays[i]);
        if (Number.isInteger(d) && d >= 0 && d <= 6 && days.indexOf(d) < 0) days.push(d);
      }
    }
    var mode = intIn(raw.repeatMode, 0, 4, 0);
    // 第九轮：自定义重复但一天都没选 = 永远不会响；反向边界数据不能以“已开启”进列表/备份。
    var enabled = raw.enabled === true && !(mode === 4 && days.length === 0);
    var date = (mode === 0 && U.isValidDateStr(raw.date)) ? raw.date : '';
    return {
      id: 0,
      hour: intIn(raw.hour, 0, 23, 7),
      minute: intIn(raw.minute, 0, 59, 0),
      enabled: enabled,
      missed: mode === 0 && raw.missed === true,
      repeatMode: mode,
      repeatDays: days,
      label: (typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : '闹钟').slice(0, 24),
      ringtone: raw.ringtone === DATA.ringtoneSilent ? DATA.ringtoneSilent : DATA.ringtoneSystem,
      snoozeMinutes: intIn(raw.snoozeMinutes, 1, 30, 10),
      snoozeTimes: intIn(raw.snoozeTimes, 0, 10, 3),
      date: date
    };
  }
  function loadAlarms(raw) {
    if (!Array.isArray(raw)) return defaultAlarms();
    var out = [], used = {}, maxId = 0, i;
    for (i = 0; i < raw.length && out.length < 100; i++) {
      var a = sanitizeAlarm(raw[i]);
      if (!a) continue;
      var id = (Number.isInteger(raw[i].id) && raw[i].id > 0) ? raw[i].id : 0;
      if (id > maxId) maxId = id;
      a.id = id;
      out.push(a);
    }
    for (i = 0; i < out.length; i++) {
      var aid = out[i].id;
      if (aid === 0 || used[aid]) aid = ++maxId;
      used[aid] = true;
      out[i].id = aid;
    }
    return out;
  }

  function loadSnooze(raw, alarms) {
    if (!Array.isArray(raw)) return [];
    var out = [], now = Date.now();
    for (var i = 0; i < raw.length; i++) {
      var q = raw[i];
      if (!isObj(q) || !isFinite(Number(q.fireAt)) || !isFinite(Number(q.alarmId))) continue;
      if (Number(q.fireAt) < now - 3600000) continue;
      var exists = alarms.some(function (a) { return a.id === Number(q.alarmId); });
      if (!exists) continue;
      var item = { fireAt: Number(q.fireAt), alarmId: Number(q.alarmId), left: intIn(q.left, 0, 10, 0) };
      // createdAt：用户点「稍后提醒」的时刻（旧数据没有该字段，按缺失处理）
      var cAt = Number(q.createdAt);
      if (isFinite(cAt) && cAt > 0) item.createdAt = cAt;
      out.push(item);
    }
    out.sort(function (a, b) { return a.fireAt - b.fireAt; });
    return out.slice(0, 50);
  }

  function sanitizeTimers(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [], used = {}, maxId = 0, i;
    for (i = 0; i < raw.length && out.length < DATA.timerMax; i++) {
      var t = raw[i];
      if (!isObj(t)) continue;
      var total = Math.floor(Number(t.totalSec));
      if (!isFinite(total) || total < 1 || total > 86400) continue;
      var id = (Number.isInteger(t.id) && t.id > 0) ? t.id : 0;
      if (id > maxId) maxId = id;
      var running = t.running === true;
      var endAt = Number(t.endAt);
      var remain = Number(t.remainMs);
      if (!isFinite(remain)) remain = total * 1000;
      remain = Math.max(0, Math.min(total * 1000, remain));
      if (running) {
        if (!isFinite(endAt) || endAt <= 0) { running = false; endAt = 0; }
        else {
          // 剩余时间不得超过总时长：坏 endAt / 系统时钟回拨产生的「比总时长还长」倒计时
          // 以前原样进 UI，会出现 99:99 且进度环饱和；这里按总时长夹取并把 endAt 重新锚定。
          var nowTs = Date.now();
          remain = Math.max(0, Math.min(total * 1000, endAt - nowTs));
          endAt = nowTs + remain;
        }
      } else endAt = 0;
      out.push({ id: id, totalSec: total, remainMs: remain, endAt: running ? endAt : 0, running: running });
    }
    for (i = 0; i < out.length; i++) {
      var tid = out[i].id;
      if (tid === 0 || used[tid]) tid = ++maxId;
      used[tid] = true;
      out[i].id = tid;
    }
    return out;
  }

  var defs = {
    settings: { sanitize: sanitizeSettings, legacy: 'settings' },
    records: { sanitize: sanitizeRecords, legacy: 'records' },
    cities: { sanitize: loadCities, legacy: 'cities' },
    mainCityId: { sanitize: function (raw, all) { return resolveMainCity(raw, all.cities); }, legacy: 'mainCity' },
    alarms: { sanitize: loadAlarms, legacy: 'alarms' },
    snooze: { sanitize: function (raw, all) { return loadSnooze(raw, all.alarms); }, legacy: 'snooze' },
    timers: { sanitize: sanitizeTimers, legacy: null }
  };
  var ORDER = ['settings', 'records', 'cities', 'mainCityId', 'alarms', 'snooze', 'timers'];

  /* ---------------- 读取（含 v1 迁移） ---------------- */
  var migratedNames = [];

  function readRaw(name) {
    if (S.has(name)) return { raw: S.get(name, null), migrated: false };
    var leg = defs[name].legacy;
    if (leg && S.legacyHas(leg)) return { raw: S.legacyGet(leg, null), migrated: true };
    return { raw: undefined, migrated: false };
  }

  var state = {};
  function loadAll(silent) {
    migratedNames = [];
    localDirty = {};
    ORDER.forEach(function (name) { dirty[name] = true; });
    var raws = {};
    ORDER.forEach(function (name) {
      var r = readRaw(name);
      raws[name] = r.raw;
      if (r.migrated) migratedNames.push(name);
    });
    ORDER.forEach(function (name) {
      state[name] = defs[name].sanitize(raws[name], state);
    });
    if (migratedNames.length) {
      ORDER.forEach(function (name) { if (migratedNames.indexOf(name) >= 0) persistNow(name); });
      S.set('meta', { schema: DATA.schema, migratedFromV1: migratedNames.slice(), migratedAt: Date.now() });
    }
    if (!silent) emitAll();
  }

  /* ---------------- 订阅与持久化 ---------------- */
  var subs = {}, timers = {};
  /* 第十九轮：连续输入（如环境音滑杆 input）用 deferFlush 合并落盘。
   * 内存 state 与 UI 仍即时更新，但订阅里的 flushOne 先跳过，交给 PERSIST_DELAY 防抖定时器只写一次；
   * 普通 store.update/set 不带 deferFlush 时仍保持「立即落盘该分片」的既有契约。 */
  var deferred = {};
  /* 第二十轮：记录各分片是否有未落盘改动。
   * 以前 pagehide / visibilitychange 的 saveNow() 每次都全量写 7 个分片（含整份 records），
   * 导入 / 清空后 persistNow 已写过 7 片，emitAll 又让 * 订阅再写一轮；移动端切后台反复触发很浪费。
   * 现在只有 dirty 分片才写，首次加载仍保持旧行为（全部标 dirty，smoke 的首次 saveNow 仍写出 7 片）。 */
  var dirty = {};
  /* 第二十一轮：`dirty` 首次加载时全部为真（保持 smoke «首次 saveNow 写 7 片» 契约），不能拿来判断
   * “本页是否有尚未落盘的本地操作”。单独记录真正由本页 set 产生、还没成功写盘的改动：storage
   * 同步只在 localDirty 为真（或滑杆防抖窗口未结束）时让路，避免新开标签页因初始 dirty 拒收别的
   * 标签页更新，反而在关页时把旧默认值覆盖上去。 */
  var localDirty = {};

  /* 第二十一轮（H18-3）：多标签页同步（storage 事件）。
   * 同一浏览器的多个标签页以前各自抱着一份内存 state：B 页看不到 A 页刚加的闹钟，随后 B 页保存时
   * 又用旧数组整片写回，把 A 页的数据覆盖掉。这里把其他标签页落盘的分片重新清洗后写回内存并沿既有
   * 订阅刷新 UI；不回写 localStorage，避免回声写。本页有尚未落盘的本地改动（deferred/防抖窗口）时
   * 暂不覆盖，保留本页正在进行的操作，等本页落盘后再由别的标签页接收。 */
  function pendingLocal(name) { return !!(localDirty[name] || timers[name] || deferred[name]); }
  function refreshFromStorage(name) {
    if (!defs[name] || pendingLocal(name)) return false;
    state[name] = defs[name].sanitize(S.get(name, undefined), state);
    // 磁盘上已经是这份新值，本页不再需要回写该分片（首次加载留下的 dirty 一并清掉）
    delete dirty[name];
    delete localDirty[name];
    var extra = [];
    if (name === 'alarms') {
      var nextSnooze = loadSnooze(state.snooze, state.alarms);
      if (JSON.stringify(nextSnooze) !== JSON.stringify(state.snooze)) { state.snooze = nextSnooze; extra.push('snooze'); }
    } else if (name === 'cities') {
      var nextMain = resolveMainCity(state.mainCityId, state.cities);
      if (nextMain !== state.mainCityId) { state.mainCityId = nextMain; extra.push('mainCityId'); }
    } else if (name === 'snooze') {
      state.snooze = loadSnooze(state.snooze, state.alarms);
    }
    emit(name);
    for (var i = 0; i < extra.length; i++) emit(extra[i]);
    return true;
  }
  function onStorage(e) {
    if (!e) return;
    try { if (e.storageArea && global.localStorage && e.storageArea !== global.localStorage) return; } catch (err) {}
    if (e.key === null) {
      ORDER.forEach(function (name) { refreshFromStorage(name); });
      return;
    }
    var prefix = S.prefix || (DATA.storagePrefix || 'flowin.v2.');
    if (typeof e.key !== 'string' || e.key.indexOf(prefix) !== 0) return;
    var name = e.key.slice(prefix.length);
    if (ORDER.indexOf(name) < 0) return;
    refreshFromStorage(name);
  }

  function callSub(fn, args, label) {
    try { fn.apply(null, args); } catch (e) { F.errors && F.errors.push('err', 'store subscriber ' + label + ': ' + ((e && e.message) || e), '', 0); }
  }
  function emit(name) {
    var list = (subs[name] || []).slice();
    for (var i = 0; i < list.length; i++) callSub(list[i], [state[name], name], name);
    var all = (subs['*'] || []).slice();
    for (var j = 0; j < all.length; j++) callSub(all[j], [name, state[name]], '*');
    bus.emit(name + ':change', state[name]);
    bus.emit('store:change', { name: name, value: state[name] });
  }
  function emitAll() { ORDER.forEach(function (n) { emit(n); }); }
  function persistNow(name) {
    if (!defs[name]) return true;
    var ok = S.set(name, state[name]);
    // 配额满时：records 裁到最新 600 条腾出空间。records 自身失败则直接重试；设置/闹钟等分片失败则
    // 释放空间后重试一次原分片，同时把内存记录同步裁剪并刷新 UI，避免「界面已改、刷新回退旧值」
    if (!ok && Array.isArray(state.records) && state.records.length > 600) {
      state.records = state.records.slice(0, 600);
      var freed = S.set('records', state.records);
      if (freed) delete dirty.records;
      ok = name === 'records' ? freed : S.set(name, state[name]);
      emit('records');
    }
    if (ok) { delete dirty[name]; delete localDirty[name]; }
    return ok;
  }
  function schedulePersist(name) {
    if (timers[name]) clearTimeout(timers[name]);
    timers[name] = setTimeout(function () { delete timers[name]; delete deferred[name]; persistNow(name); }, PERSIST_DELAY);
  }
  function cancelPending() {
    Object.keys(timers).forEach(function (k) { clearTimeout(timers[k]); delete timers[k]; });
    deferred = {};
  }

  var store = (F.store = {
    state: state,
    order: ORDER,
    migrated: function () { return migratedNames.slice(); },
    sanitizeSettings: sanitizeSettings,
    sanitizeRecords: sanitizeRecords,
    get: function (name) { return state[name]; },
    set: function (name, value, opts) {
      if (!defs[name]) return value;
      opts = opts || {};
      state[name] = defs[name].sanitize(value, state);
      dirty[name] = true;
      localDirty[name] = true;
      if (opts.deferFlush) deferred[name] = true;
      else delete deferred[name];
      if (!opts.silentPersist) schedulePersist(name);
      if (!opts.silent) emit(name);
      return state[name];
    },
    isDeferred: function (name) { return !!deferred[name]; },
    isDirty: function (name) { return !!dirty[name]; },
    update: function (name, fn, opts) {
      // 第二十一轮：没有本页未落盘改动时，先读回磁盘上的最新分片再应用修改，避免用旧内存覆盖
      // 另一标签页刚写入的闹钟/记录/城市；deferred 滑杆或失败待重试（dirty）时继续以本页内存为准。
      if (defs[name] && !pendingLocal(name) && S.has(name)) {
        state[name] = defs[name].sanitize(S.get(name, state[name]), state);
      }
      var next = fn(state[name]);
      return store.set(name, next === undefined ? state[name] : next, opts);
    },
    subscribe: function (name, fn) {
      (subs[name] = subs[name] || []).push(fn);
      return function () { store.unsubscribe(name, fn); };
    },
    unsubscribe: function (name, fn) {
      var a = subs[name]; if (!a) return;
      var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
    },
    saveNow: function () { cancelPending(); ORDER.forEach(function (name) { if (dirty[name]) persistNow(name); }); },
    /* 第十五轮：只立即落盘指定分片（取消该分片的防抖定时器，不重写其它 6 个分片）。
     * 旧实现任意分片变更都 saveNow() 全量写 7 个分片 —— 拖一次音量滑杆要写 7 次 JSON。 */
    flushOne: function (name) {
      if (timers[name]) { clearTimeout(timers[name]); delete timers[name]; }
      delete deferred[name];
      if (defs[name] && dirty[name]) persistNow(name);
    },
    /* 备份导入：存在的分片替换，缺失的分片保留当前数据（残缺备份不能把记录/闹钟清空） */
    applyData: function (data) {
      if (!isObj(data)) throw new Error('备份数据格式错误');
      var incoming = {};
      ORDER.forEach(function (name) { incoming[name] = data[name]; });
      ORDER.forEach(function (name) {
        if (incoming[name] === undefined) return;
        state[name] = defs[name].sanitize(incoming[name], state);
      });
      // 主城市 / 稍后提醒依赖城市与闹钟：缺失时按新分片重算，避免悬空引用
      if (incoming.mainCityId === undefined) state.mainCityId = resolveMainCity(state.mainCityId, state.cities);
      if (incoming.snooze === undefined) state.snooze = loadSnooze(state.snooze, state.alarms);
      cancelPending();
      ORDER.forEach(function (name) { persistNow(name); });
      emitAll();
      return true;
    },
    /* 清空全部数据：删掉 v2 键（保留 bad 现场与 meta），重新载入默认值 */
    clearAll: function () {
      cancelPending();
      S.clearAll(false);
      ORDER.forEach(function (name) { state[name] = defs[name].sanitize(undefined, state); });
      ORDER.forEach(function (name) { persistNow(name); });
      emitAll();
      return true;
    },
    /* 仅测试/恢复用：从存储重新载入 */
    reload: function () { cancelPending(); loadAll(true); }
  });

  loadAll(true);
  store.state = state;
  if (typeof global.addEventListener === 'function') global.addEventListener('storage', onStorage);
})(window);