'use strict';

/* =====================================================================
 * 随心流 Flowin 网页版
 * 与鸿蒙端 /entry/src/main/ets 的 FlowModels / Theme / Fmt / AnalyticsStore / Store 对齐：
 *  - 心流六模式（专注/深呼吸/休息/放松/睡眠/情绪），计时型 [专注, 休息, 睡眠]
 *  - 呼吸节奏四方案，情绪五选项
 *  - 时钟四功能：闹钟 / 世界时钟 / 秒表 / 计时器
 *  - 叶片时钟（时间翻页 + 日期翻页）
 *  - 专注分析页（今日/本周/累计、近 7 天柱状图、模式分布、清空）
 *  - 设置（深浅模式、进度条样式、默认呼吸节奏、默认专注时长、秒显示、数据管理、关于）
 * 数据全部保存在本机 localStorage（对应鸿蒙端 Preferences）。
 * ===================================================================== */

/* ---------------- 常量 ---------------- */
var WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
var MODE_NAMES = ['专注', '深呼吸', '休息', '放松', '睡眠', '情绪'];
var SUBTITLES = [
  '沉浸当下，一次只做一件事',
  '跟随光晕，调整你的呼吸',
  '短暂充电，恢复精力',
  '松开紧绷，回到此刻',
  '放下今天，安然入睡',
  '觉察情绪，与它共处'
];
var RHYTHM_NAMES = ['4-4-6 平衡', '4-7-8 助眠', '5-5-5 平息', '4-4-4-4 箱式'];
var RHYTHM_INHALE = [4, 4, 5, 4];
var RHYTHM_HOLD = [4, 7, 5, 4];
var RHYTHM_EXHALE = [6, 8, 5, 4];
var RHYTHM_HOLD2 = [0, 0, 0, 4];
var MOOD_NAMES = ['焦虑', '愤怒', '低落', '疲惫', '平静'];
var MOOD_TIPS = [
  '把注意力放到呼气，慢慢拉长它',
  '承认这份愤怒，让呼吸带走热度',
  '允许自己低落，它终会流过去',
  '什么都不用做，只是安静地休息',
  '保持这份平静，停留一会儿'
];
var MOOD = 5;
var TIMED_MODES = [0, 2, 4];
var PROGRESS_MODES = ['逐点累积', '单点', '多圈尾迹'];
var RINGTONE_SYSTEM = '系统铃声';
var RINGTONE_SILENT = '无铃声';
var RINGTONES = [RINGTONE_SYSTEM, RINGTONE_SILENT];
var QUICK_MINUTES = [1, 2, 3, 5, 10, 15, 20, 30];
var DAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];
var DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
var ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
var ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';

function timed(mode) { return mode === 0 || mode === 2 || mode === 4; }

var LS = {
  settings: 'flowin.settings.v1',
  records: 'flowin.records.v1',
  cities: 'flowin.cities.v1',
  mainCity: 'flowin.mainCityId.v1',
  alarms: 'flowin.alarms.v1',
  snooze: 'flowin.snooze.v1',  // 稍后提醒队列（后勤补：刷新/锁屏回收标签页后不丢）
  session: 'flowin.session.v1',   // 心流当前会话（刷新不丢）
  timer: 'flowin.timer.v1',       // 计时器当前会话
  stopwatch: 'flowin.stopwatch.v1', // 秒表当前会话
  mood: 'flowin.mood.v1'          // 上次选择的情绪
};
var DEFAULT_SETTINGS = {
  colorMode: 1,        // 0=跟随系统 1=浅色 2=深色
  rhythm: 0,
  focusMin: 25,
  restMin: 5,
  sleepMin: 30,
  progressMode: 0,     // 0=逐点累积 1=单点 2=多圈尾迹
  showSecond: true,
  timerRingtone: RINGTONE_SYSTEM
};

/* ---------------- 基础工具 ---------------- */
function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
function clampInt(v, lo, hi) {
  var n = Math.floor(Number(v));
  if (!Number.isFinite(n)) n = lo;
  return Math.max(lo, Math.min(hi, n));
}
function loadJSON(key, fallback) {
  try {
    var raw = localStorage.getItem(key);
    if (raw === null || raw === '') return fallback;
    var v = JSON.parse(raw);
    return v === null || v === undefined ? fallback : v;
  } catch (e) { return fallback; }
}
function saveJSON(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* 存储不可用时不影响当次使用 */ }
}
function fmtYMD(d) {
  return d.getFullYear() + '-' + Fmt.pad(d.getMonth() + 1) + '-' + Fmt.pad(d.getDate());
}

/* Fmt：与鸿蒙端 common/Theme.ets 尾部 Fmt 一一对应 */
var Fmt = {
  pad: function (n) { return n < 10 ? '0' + n : String(n); },
  stopwatch: function (ms) {
    var totalCs = Math.floor(ms / 10);
    var cs = totalCs % 100;
    var totalSec = Math.floor(totalCs / 100);
    var sec = totalSec % 60;
    var min = Math.floor(totalSec / 60);
    return Fmt.pad(min) + ':' + Fmt.pad(sec) + '.' + Fmt.pad(cs);
  },
  clock: function (ms) {
    var totalSec = Math.max(0, Math.floor(ms / 1000));
    var sec = totalSec % 60;
    var min = Math.floor(totalSec / 60) % 60;
    var hour = Math.floor(totalSec / 3600);
    return Fmt.pad(hour) + ':' + Fmt.pad(min) + ':' + Fmt.pad(sec);
  },
  countdown: function (ms) {
    var totalSec = Math.max(0, Math.ceil(ms / 1000));
    var sec = totalSec % 60;
    var min = Math.floor(totalSec / 60) % 60;
    var hour = Math.floor(totalSec / 3600);
    return Fmt.pad(hour) + ':' + Fmt.pad(min) + ':' + Fmt.pad(sec);
  },
  wallClock: function (hour, minute, second, showSecond) {
    if (showSecond === undefined) showSecond = true;
    var hm = Fmt.pad(hour) + ':' + Fmt.pad(minute);
    return showSecond ? hm + ':' + Fmt.pad(second) : hm;
  },
  weekday: function (date) { return WEEKDAYS[date.getDay()]; },
  offsetDesc: function (offset, localOffset, dayLabel) {
    if (dayLabel === undefined) dayLabel = '今天';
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
  repeatText: function (mode, days) {
    if (mode === 0) return '单次';
    if (mode === 1) return '每天';
    if (mode === 2) return '法定工作日';
    if (mode === 3) return '周末';
    days = days || [];
    var selected = DAY_ORDER.filter(function (d) { return days.indexOf(d) >= 0; });
    if (selected.length === 0) return '单次';
    return '每周' + selected.map(function (d) { return DAY_LABELS[d]; }).join('、');
  }
};

/* ---------------- 全局状态 ---------------- */
var settings = Object.assign({}, DEFAULT_SETTINGS);
var records = [];
var cities = [];
var citySeq = 0;
var mainCityId = 0;
var alarms = [];
var alarmSeq = 0;
var state = { section: 'flow', clockTab: 'alarm' };

/* 心流状态（对应 FlowStore） */
var flow = {
  mode: 0, running: false, elapsedMs: 0,
  durationMs: 25 * 60000, remainMs: 25 * 60000,
  breathScale: 1.0, breathText: '准备', cycleProgress: 0,
  lastTickAt: 0, rhythmIndex: 0, moodIndex: 4
};

/* 秒表状态 */
var sw = { running: false, baseMs: 0, startedAt: 0, elapsedMs: 0, laps: [], lapStart: 0 };

/* 计时器状态 */
var timer = {
  hour: 0, minute: 2, second: 0,
  totalMs: 2 * 60000, remainMs: 2 * 60000,
  started: false, running: false, finished: false,
  targetAt: 0, ringtone: RINGTONE_SYSTEM
};

/* 闹钟运行态 */
var ringing = null;          // { alarm, left }
var snoozeQueue = [];        // { fireAt, alarm, left }，始终按 fireAt 升序（enqueueSnooze 维护）
var pendingRings = [];       // { alarm, left } 同一分钟命中但当前正在响铃，等关掉/稍后后依次接上
var lastAlarmMinuteKey = '';
var editingAlarmId = null;

/* 叶片时钟 */
var leafState = { timeStr: '', dateStr: '' };
var leafTimeDigits = [];
var leafDateDigits = [];

/* 心流进度点阵 */
var ringDots = [];
var ringLastN = -1;
var ringLastMode = -1;

/* ---------------- 持久化 ---------------- */
function saveSettings() { saveJSON(LS.settings, settings); }
function saveRecords() { saveJSON(LS.records, records); }
function saveCities() { saveJSON(LS.cities, cities); saveJSON(LS.mainCity, mainCityId); }
function saveAlarms() { saveJSON(LS.alarms, alarms); }

function loadAll() {
  var s = loadJSON(LS.settings, {});
  if (!s || typeof s !== 'object') s = {};
  settings = Object.assign({}, DEFAULT_SETTINGS, s);
  settings.colorMode = clampInt(settings.colorMode, 0, 2);
  settings.rhythm = clampInt(settings.rhythm, 0, RHYTHM_NAMES.length - 1);
  settings.focusMin = clampInt(settings.focusMin, 1, 120);
  settings.restMin = clampInt(settings.restMin, 1, 120);
  settings.sleepMin = clampInt(settings.sleepMin, 1, 120);
  settings.progressMode = clampInt(settings.progressMode, 0, 2);
  settings.showSecond = settings.showSecond !== false;
  settings.timerRingtone = settings.timerRingtone === RINGTONE_SILENT ? RINGTONE_SILENT : RINGTONE_SYSTEM;

  var rawRecords = loadJSON(LS.records, []);
  records = [];
  if (Array.isArray(rawRecords)) {
    for (var i = 0; i < rawRecords.length; i++) {
      var r = rawRecords[i];
      if (!r || !Number.isFinite(r.ts) || !Number.isFinite(r.minutes)) continue;
      if (!Number.isInteger(r.mode) || r.mode < 0 || r.mode > 5) continue;
      if (r.minutes < 0 || r.minutes > 1440) continue;
      records.push({ ts: r.ts, mode: r.mode, minutes: r.minutes });
    }
  }

  var rawCities = loadJSON(LS.cities, null);
  cities = [];
  citySeq = 0;
  if (Array.isArray(rawCities)) {
    for (var j = 0; j < rawCities.length; j++) {
      var ci = rawCities[j];
      if (!ci || typeof ci.name !== 'string' || ci.name.length === 0 || !Number.isFinite(ci.offset)) continue;
      var cid = (Number.isInteger(ci.id) && ci.id > 0 && ci.id > citySeq) ? ci.id : 0;
      if (cid === 0) cid = ++citySeq; else if (cid > citySeq) citySeq = cid;
      cities.push({
        id: cid, name: ci.name,
        region: typeof ci.region === 'string' ? ci.region : '',
        offset: ci.offset,
        tzName: typeof ci.tzName === 'string' ? ci.tzName : '',
        pinyin: typeof ci.pinyin === 'string' ? ci.pinyin : ''
      });
    }
  } else {
    var defaults = ['北京', '伦敦', '巴黎'];
    for (var k = 0; k < defaults.length; k++) {
      var seed = (window.FLOWIN_CITIES || []).find(function (c) { return c.name === defaults[k]; });
      if (seed) {
        cities.push({ id: ++citySeq, name: seed.name, region: seed.region, offset: seed.offset, tzName: seed.tzName, pinyin: seed.pinyin });
      }
    }
  }
  var mid = loadJSON(LS.mainCity, 0);
  mainCityId = (typeof mid === 'number' && cities.some(function (c) { return c.id === mid; })) ? mid : (cities.length ? cities[0].id : 0);

  var rawAlarms = loadJSON(LS.alarms, null);
  alarms = [];
  alarmSeq = 0;
  if (Array.isArray(rawAlarms)) {
    for (var a = 0; a < rawAlarms.length; a++) {
      var ai = rawAlarms[a];
      if (!ai || !Number.isFinite(ai.hour) || !Number.isFinite(ai.minute)) continue;
      var aid = (Number.isInteger(ai.id) && ai.id > 0 && ai.id > alarmSeq) ? ai.id : 0;
      if (aid === 0) aid = ++alarmSeq; else if (aid > alarmSeq) alarmSeq = aid;
      alarms.push({
        id: aid,
        hour: clampInt(ai.hour, 0, 23),
        minute: clampInt(ai.minute, 0, 59),
        enabled: ai.enabled === true,
        repeatMode: (Number.isInteger(ai.repeatMode) && ai.repeatMode >= 0 && ai.repeatMode <= 4) ? ai.repeatMode : 0,
        repeatDays: Array.isArray(ai.repeatDays) ? ai.repeatDays.filter(function (d) { return Number.isInteger(d) && d >= 0 && d <= 6; }) : [],
        label: typeof ai.label === 'string' && ai.label ? ai.label : '闹钟',
        ringtone: ai.ringtone === RINGTONE_SILENT ? RINGTONE_SILENT : RINGTONE_SYSTEM,
        snoozeMinutes: Number.isFinite(ai.snoozeMinutes) ? clampInt(ai.snoozeMinutes, 1, 30) : 10,
        snoozeTimes: Number.isFinite(ai.snoozeTimes) ? clampInt(ai.snoozeTimes, 0, 10) : 3,
        date: typeof ai.date === 'string' ? ai.date : ''
      });
    }
  } else {
    // 首次使用不预置任何假闹钟：空状态 +「添加闹钟」引导（大厂时钟都不会替用户编 3 个闹钟）
    alarms = [];
  }

  // 稍后提醒队列：按 alarmId 找回闹钟对象；超过 1 小时的过期项丢弃（避免隔天重开页面突然响）
  snoozeQueue = [];
  pendingRings = [];
  var rawSnooze = loadJSON(LS.snooze, []);
  if (Array.isArray(rawSnooze)) {
    var nowSnooze = Date.now();
    for (var s = 0; s < rawSnooze.length; s++) {
      var si = rawSnooze[s];
      if (!si || !Number.isFinite(si.fireAt) || !Number.isFinite(si.alarmId)) continue;
      if (si.fireAt < nowSnooze - 3600000) continue;
      var targetAlarm = null;
      for (var t = 0; t < alarms.length; t++) { if (alarms[t].id === si.alarmId) targetAlarm = alarms[t]; }
      if (!targetAlarm) continue;
      snoozeQueue.push({ fireAt: si.fireAt, alarm: targetAlarm, left: clampInt(si.left, 0, 10) });
    }
    if (snoozeQueue.length > 1) {
      snoozeQueue.sort(function (x, y) { return x.fireAt - y.fireAt; });
    }
  }

  flow.mode = 0;
  flow.running = false;
  flow.elapsedMs = 0;
  flow.durationMs = settings.focusMin * 60000;
  flow.remainMs = flow.durationMs;
  flow.rhythmIndex = settings.rhythm;
  flow.moodIndex = 4;
  timer.ringtone = settings.timerRingtone;

  // —— 会话恢复：刷新 / 误关页面后接着用 ——
  var savedMood = loadJSON(LS.mood, 4);
  flow.moodIndex = (Number.isInteger(savedMood) && savedMood >= 0 && savedMood < MOOD_NAMES.length) ? savedMood : 4;
  restoreFlowSession();
  restoreTimerSession();
  restoreStopwatchSession();
}

/* ---------------- 会话持久化（刷新不丢） ---------------- */
function saveFlowSession() {
  saveJSON(LS.session, {
    mode: flow.mode, running: flow.running, elapsedMs: flow.elapsedMs,
    durationMs: flow.durationMs, savedAt: Date.now()
  });
}
function restoreFlowSession() {
  var sv = loadJSON(LS.session, null);
  if (!sv || typeof sv !== 'object') return;
  var mode = (Number.isInteger(sv.mode) && sv.mode >= 0 && sv.mode < MODE_NAMES.length) ? sv.mode : 0;
  var elapsed = (Number.isFinite(sv.elapsedMs) && sv.elapsedMs > 0) ? sv.elapsedMs : 0;
  var running = sv.running === true;
  if (running && Number.isFinite(sv.savedAt) && sv.savedAt > 0) {
    var gap = Date.now() - sv.savedAt;
    if (gap > 0 && gap < 24 * 3600000) elapsed += gap;
  }
  flow.mode = mode;
  if (timed(mode)) {
    var dur = (Number.isFinite(sv.durationMs) && sv.durationMs >= 60000 && sv.durationMs <= 120 * 60000) ? sv.durationMs : defaultMinutesFor(mode) * 60000;
    flow.durationMs = dur;
    if (running && elapsed >= dur) {
      flow.running = false; flow.elapsedMs = dur; flow.remainMs = 0; flow.breathText = '完 成';
      recordComplete(mode, dur);
      return;
    }
    flow.elapsedMs = Math.min(elapsed, dur);
    flow.remainMs = dur - flow.elapsedMs;
    flow.running = running;
    if (running) {
      var b = computeBreath(flow.elapsedMs);
      flow.breathScale = b.breathScale; flow.cycleProgress = b.cycleProgress; flow.breathText = b.breathText;
    } else {
      flow.breathText = flow.elapsedMs > 0 ? '已暂停' : '准备';
    }
  } else {
    flow.durationMs = defaultMinutesFor(mode) * 60000;
    flow.elapsedMs = elapsed;
    flow.running = running;
    var b2 = computeBreath(elapsed);
    flow.cycleProgress = b2.cycleProgress;
    flow.breathScale = running ? b2.breathScale : 1.0;
    flow.breathText = running ? b2.breathText : (elapsed > 0 ? '已暂停' : '准备');
  }
  flow.lastTickAt = 0;
}
function saveTimerSession() {
  saveJSON(LS.timer, {
    hour: timer.hour, minute: timer.minute, second: timer.second,
    totalMs: timer.totalMs, remainMs: tmDisplayMs(), started: timer.started,
    running: timer.running, finished: timer.finished, targetAt: timer.targetAt,
    ringtone: timer.ringtone, savedAt: Date.now()
  });
}
function restoreTimerSession() {
  var sv = loadJSON(LS.timer, null);
  if (!sv || typeof sv !== 'object') return;
  timer.hour = clampInt(sv.hour, 0, 23);
  timer.minute = clampInt(sv.minute, 0, 59);
  timer.second = clampInt(sv.second, 0, 59);
  timer.totalMs = (timer.hour * 3600 + timer.minute * 60 + timer.second) * 1000;
  if (!(timer.totalMs > 0)) { timer.hour = 0; timer.minute = 2; timer.second = 0; timer.totalMs = 120000; timer.remainMs = 120000; return; }
  timer.ringtone = sv.ringtone === RINGTONE_SILENT ? RINGTONE_SILENT : RINGTONE_SYSTEM;
  timer.started = sv.started === true;
  timer.running = sv.running === true;
  timer.finished = sv.finished === true;
  timer.targetAt = Number.isFinite(sv.targetAt) ? sv.targetAt : 0;
  if (timer.running && timer.targetAt > 0) {
    var remain = timer.targetAt - Date.now();
    if (remain <= 0) {
      timer.running = false; timer.started = false; timer.finished = true; timer.remainMs = 0;
      timer.restoreDone = true;
    } else {
      timer.remainMs = remain;
    }
  } else {
    timer.remainMs = timer.finished ? 0 : clamp(Number.isFinite(sv.remainMs) ? sv.remainMs : timer.totalMs, 0, timer.totalMs);
  }
}
function saveStopwatchSession() {
  saveJSON(LS.stopwatch, {
    running: sw.running, elapsedMs: swNow(), laps: sw.laps,
    lapStart: sw.lapStart, savedAt: Date.now()
  });
}
function restoreStopwatchSession() {
  var sv = loadJSON(LS.stopwatch, null);
  if (!sv || typeof sv !== 'object') return;
  var running = sv.running === true;
  var elapsed = (Number.isFinite(sv.elapsedMs) && sv.elapsedMs > 0) ? sv.elapsedMs : 0;
  if (running && Number.isFinite(sv.savedAt) && sv.savedAt > 0) {
    var gap = Date.now() - sv.savedAt;
    if (gap > 0) elapsed += gap;
  }
  sw.running = running;
  sw.elapsedMs = elapsed;
  sw.baseMs = elapsed;
  sw.startedAt = running ? Date.now() : 0;
  sw.laps = [];
  if (Array.isArray(sv.laps)) {
    for (var i = 0; i < sv.laps.length && i < 200; i++) {
      var l = sv.laps[i];
      if (!l || !Number.isFinite(l.lapMs) || !Number.isFinite(l.totalMs)) continue;
      sw.laps.push({ n: Number.isInteger(l.n) ? l.n : sw.laps.length + 1, lapMs: l.lapMs, totalMs: l.totalMs });
    }
  }
  sw.lapStart = Number.isFinite(sv.lapStart) ? Math.min(Math.max(0, sv.lapStart), elapsed) : 0;
}

/* ---------------- 主题 ---------------- */
var darkMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
function applyTheme() {
  var dark;
  if (settings.colorMode === 2) dark = true;
  else if (settings.colorMode === 1) dark = false;
  else dark = !!(darkMq && darkMq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#1D2129' : '#F5F6F8');
}
if (darkMq) {
  var onSchemeChange = function () { if (settings.colorMode === 0) applyTheme(); };
  if (darkMq.addEventListener) darkMq.addEventListener('change', onSchemeChange);
  else if (darkMq.addListener) darkMq.addListener(onSchemeChange);
}

/* ---------------- 提示音（Web Audio，无需外部音频文件） ---------------- */
var audioCtx = null;
var ringTimer = null;
function ensureAudio() {
  try {
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') { audioCtx.resume(); }
    return audioCtx;
  } catch (e) { return null; }
}
function playTone(ctx, freq, startAt, dur, vol, type) {
  var o = ctx.createOscillator();
  var g = ctx.createGain();
  o.type = type || 'sine';
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, startAt);
  g.gain.exponentialRampToValueAtTime(vol, startAt + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
  o.connect(g);
  g.connect(ctx.destination);
  o.start(startAt);
  o.stop(startAt + dur + 0.05);
}
function chimeDone() {
  var ctx = ensureAudio();
  if (!ctx) return;
  try {
    var t = ctx.currentTime + 0.02;
    playTone(ctx, 660, t, 0.35, 0.16, 'sine');
    playTone(ctx, 880, t + 0.18, 0.5, 0.16, 'sine');
  } catch (e) { /* 忽略音频失败 */ }
}
function startRingtone() {
  stopRingtone();
  var round = 0;
  var loop = function () {
    var ctx = ensureAudio();
    if (!ctx) return;
    round++;
    var v = Math.min(1, 0.55 + round * 0.12); // 音量逐轮渐强，避免一上来吓一跳
    try {
      var t = ctx.currentTime + 0.02;
      for (var i = 0; i < 3; i++) {
        playTone(ctx, 880, t + i * 0.26, 0.16, 0.16 * v, 'triangle');
        playTone(ctx, 660, t + i * 0.26 + 0.13, 0.16, 0.13 * v, 'triangle');
      }
    } catch (e) { /* 忽略音频失败 */ }
  };
  loop();
  ringTimer = setInterval(loop, 1600);
}
function stopRingtone() {
  if (ringTimer) { clearInterval(ringTimer); ringTimer = null; }
}
function notify(title, body) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body: body, icon: 'assets/logo.png' });
    }
  } catch (e) { /* 忽略通知失败 */ }
}

/* ---------------- 通用 UI 辅助 ---------------- */
var toastTimer = null;
function toast(msg) {
  var t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1800);
}
function syncOverlayLock() {
  var any = document.querySelector('.overlay:not(.hidden)');
  document.body.classList.toggle('overlay-open', !!any);
}
function openOverlay(id) { $(id).classList.remove('hidden'); syncOverlayLock(); }
function closeOverlay(id) { $(id).classList.add('hidden'); syncOverlayLock(); }

var confirmCb = null;
function showConfirm(msg, cb, okText) {
  $('confirmMsg').textContent = msg;
  $('confirmOk').textContent = okText || '确认';
  confirmCb = cb;
  openOverlay('confirmOverlay');
}

/* 动态单选弹层（计时器铃声等） */
var dynCb = null;
function ensureDynOverlay() {
  var ov = document.createElement('div');
  ov.className = 'overlay center hidden';
  ov.id = 'dynOverlay';
  ov.innerHTML = '<div class="modal" id="dynModal"></div>';
  document.body.appendChild(ov);
  ov.addEventListener('click', function (e) {
    if (e.target === ov) { closeDyn(); return; }
    var b = e.target.closest('[data-choice]');
    if (b) {
      var v = b.dataset.choice;
      var cb = dynCb;
      dynCb = null;
      ov.classList.add('hidden');
      syncOverlayLock();
      if (cb) cb(v);
    }
  });
}
function closeDyn() { $('dynOverlay').classList.add('hidden'); syncOverlayLock(); dynCb = null; }
function openChoice(title, options, current, cb) {
  dynCb = cb;
  $('dynModal').innerHTML =
    '<div class="sheet-title" style="text-align:center;padding:6px 0 14px">' + esc(title) + '</div>' +
    options.map(function (o) {
      return '<button class="opt-item ' + (o === current ? 'active' : '') + '" data-choice="' + esc(o) + '" style="display:block;width:100%;padding:13px 0;margin-bottom:8px;border-radius:12px">' + esc(o) + '</button>';
    }).join('');
  openOverlay('dynOverlay');
}

/* =====================================================================
 * 心流
 * ===================================================================== */
function defaultMinutesFor(mode) {
  if (mode === 0) return settings.focusMin;
  if (mode === 2) return settings.restMin;
  if (mode === 4) return settings.sleepMin;
  return 10;
}
function syncTimedDefault(mode, minutes) {
  if (mode === 0) settings.focusMin = minutes;
  else if (mode === 2) settings.restMin = minutes;
  else if (mode === 4) settings.sleepMin = minutes;
  else return;
  saveSettings();
}
function hintText() {
  if (flow.mode === MOOD) return MOOD_TIPS[flow.moodIndex];
  return SUBTITLES[flow.mode];
}
function flowRhythmParams() {
  if (timed(flow.mode)) return { inhale: 4, hold: 2, exhale: 6, hold2: 0 };
  var i = flow.rhythmIndex;
  return { inhale: RHYTHM_INHALE[i], hold: RHYTHM_HOLD[i], exhale: RHYTHM_EXHALE[i], hold2: RHYTHM_HOLD2[i] };
}
function rhythmText() {
  var p = flowRhythmParams();
  var text = '吸 ' + p.inhale + ' · 屏 ' + p.hold + ' · 呼 ' + p.exhale;
  if (p.hold2 > 0) text += ' · 屏 ' + p.hold2;
  return text;
}
function flowProgress() {
  if (timed(flow.mode)) {
    if (flow.durationMs <= 0) return 0;
    return clamp(1 - flow.remainMs / flow.durationMs, 0, 1);
  }
  return clamp(flow.cycleProgress, 0, 1);
}
function flowTimeText() {
  var isTimed = timed(flow.mode);
  var totalMs = isTimed ? flow.remainMs : flow.elapsedMs;
  var total = isTimed ? Math.ceil(totalMs / 1000) : Math.floor(totalMs / 1000);
  var m = Math.floor(total / 60);
  var s = total % 60;
  return Fmt.pad(m) + ':' + Fmt.pad(s);
}
function computeBreath(elapsedMs) {
  var p = flowRhythmParams();
  var cycleMs = (p.inhale + p.hold + p.exhale + p.hold2) * 1000;
  var inhaleMs = p.inhale * 1000;
  var holdMs = p.hold * 1000;
  var exhaleMs = p.exhale * 1000;
  var inCycle = cycleMs === 0 ? 0 : elapsedMs % cycleMs;
  var scale, text;
  if (inCycle < inhaleMs) {
    var a = inhaleMs === 0 ? 0 : inCycle / inhaleMs;
    var ea = (1 - Math.cos(Math.PI * a)) / 2;
    scale = 0.86 + 0.30 * ea;
    text = '吸 气';
  } else if (inCycle < inhaleMs + holdMs) {
    scale = 1.16;
    text = '屏 息';
  } else if (inCycle < inhaleMs + holdMs + exhaleMs) {
    var b = exhaleMs === 0 ? 0 : (inCycle - inhaleMs - holdMs) / exhaleMs;
    var eb = (1 - Math.cos(Math.PI * b)) / 2;
    scale = 1.16 - 0.30 * eb;
    text = '呼 气';
  } else {
    scale = 0.86;
    text = '屏 息';
  }
  return { breathScale: scale, breathText: text, cycleProgress: cycleMs === 0 ? 0 : inCycle / cycleMs };
}

function resetFlow() {
  flow.running = false;
  flow.elapsedMs = 0;
  var def = defaultMinutesFor(flow.mode);
  if (!Number.isFinite(def) || def < 1 || def > 120) def = 25;
  flow.durationMs = def * 60000;
  flow.remainMs = flow.durationMs;
  flow.breathScale = 1.0;
  flow.breathText = '准备';
  flow.cycleProgress = 0;
  flow.lastTickAt = 0;
  syncFlowStatic();
  saveFlowSession();
}
function setFlowMode(mode) {
  if (mode < 0 || mode >= MODE_NAMES.length) return;
  if (mode === flow.mode) return;
  flow.mode = mode;
  resetFlow();
}
function toggleFlow() {
  if (flow.running) {
    flow.running = false;
    flow.lastTickAt = 0;
    flow.breathText = '已暂停';
  } else {
    if (timed(flow.mode) && flow.remainMs <= 0 && flow.elapsedMs > 0) {
      flow.elapsedMs = 0;
      flow.remainMs = flow.durationMs;
      flow.breathScale = 1.0;
      flow.breathText = '准备';
      flow.cycleProgress = 0;
    } else if (flow.elapsedMs > 0) {
      var b = computeBreath(flow.elapsedMs);
      flow.breathScale = b.breathScale;
      flow.breathText = b.breathText;
      flow.cycleProgress = b.cycleProgress;
    }
    ensureAudio();
    flow.running = true;
    flow.lastTickAt = 0;
  }
  syncFlowStatic();
  saveFlowSession();
}
function adjustFlowMinutes(delta) {
  var next = flow.durationMs + delta * 60000;
  if (delta > 0 && flow.durationMs <= 60000) next = 5 * 60000;
  if (delta < 0 && next < 5 * 60000) next = 60000;
  if (next < 60000) next = 60000;
  if (next > 120 * 60000) next = 120 * 60000;
  flow.durationMs = next;
  flow.remainMs = next - flow.elapsedMs;
  if (flow.remainMs <= 0) {
    flow.elapsedMs = 0;
    flow.remainMs = next;
    flow.lastTickAt = 0;
    flow.breathScale = 1.0;
    flow.breathText = '准备';
    flow.cycleProgress = 0;
  }
  var changedMin = Math.round(flow.durationMs / 60000);
  syncTimedDefault(flow.mode, changedMin);
  syncFlowStatic();
  saveFlowSession();
  toast(MODE_NAMES[flow.mode] + '默认时长已设为 ' + changedMin + ' 分钟');
}
function setRhythmDefault(idx) {
  if (idx < 0 || idx >= RHYTHM_NAMES.length) return;
  settings.rhythm = idx;
  saveSettings();
  flow.rhythmIndex = idx;
  // 非计时模式换节奏从头开始一个呼吸循环；计时模式只换节奏数组、不动倒计时相位
  if (!timed(flow.mode)) {
    flow.elapsedMs = 0;
    flow.breathText = '准备';
    flow.cycleProgress = 0;
  }
  syncFlowStatic();
}

function tickFlow(nowMs) {
  if (!flow.running) return;
  if (flow.lastTickAt <= 0) { flow.lastTickAt = nowMs; return; }
  var delta = nowMs - flow.lastTickAt;
  flow.lastTickAt = nowMs;
  if (delta <= 0) return;
  flow.elapsedMs += delta;
  var b = computeBreath(flow.elapsedMs);
  flow.breathScale = b.breathScale;
  flow.breathText = b.breathText;
  flow.cycleProgress = b.cycleProgress;
  if (timed(flow.mode)) {
    flow.remainMs = flow.durationMs - flow.elapsedMs;
    if (flow.remainMs <= 0) {
      flow.remainMs = 0;
      flow.running = false;
      flow.lastTickAt = 0;
      flow.breathText = '完 成';
      recordComplete(flow.mode, flow.durationMs);
      chimeDone();
      syncFlowStatic();
      saveFlowSession();
    }
  }
}

function buildRingDots() {
  var svg = $('orbRingSvg');
  var NS = 'http://www.w3.org/2000/svg';
  var frag = document.createDocumentFragment();
  for (var i = 1; i <= 60; i++) {
    var a = i * 6 * Math.PI / 180;
    var c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', (100 + 95 * Math.sin(a)).toFixed(2));
    c.setAttribute('cy', (100 - 95 * Math.cos(a)).toFixed(2));
    c.setAttribute('r', '2.1');
    c.style.fill = 'var(--tick)';
    c.style.opacity = '0.55';
    frag.appendChild(c);
    ringDots.push(c);
  }
  svg.appendChild(frag);
}
function updateRingDots() {
  var n = Math.round(flowProgress() * 60);
  var mode = settings.progressMode;
  if (n === ringLastN && mode === ringLastMode) return;
  ringLastN = n;
  ringLastMode = mode;
  for (var i = 1; i <= 60; i++) {
    var dot = ringDots[i - 1];
    if (!dot) continue;
    var color = 'var(--tick)';
    var op = '0.55';
    if (mode === 1) {
      var f = Math.max(1, n);
      if (i === f) { color = 'var(--primary)'; op = '1'; }
    } else if (mode === 2) {
      if (n > 0 && i <= n) {
        color = 'var(--primary)';
        var t = i / n;
        op = (0.12 + 0.88 * t * t).toFixed(2);
      }
    } else {
      if (n > 0 && i <= n) { color = 'var(--primary)'; op = '1'; }
    }
    dot.style.fill = color;
    dot.style.opacity = op;
  }
}
function updateFlowLive() {
  var ot = $('orbTime');
  if (ot) ot.textContent = flowTimeText();
  var ob = $('orbBreath');
  if (ob) ob.textContent = flow.breathText;
  var ol = $('orbLogo');
  if (ol) ol.style.transform = 'scale(' + flow.breathScale.toFixed(4) + ')';
  updateRingDots();
}
function renderFlowPanel() {
  var host = $('flowPanel');
  if (timed(flow.mode)) {
    var m = Math.round(flow.durationMs / 60000);
    host.innerHTML =
      '<div class="panel-card">' +
        '<div class="panel-title">' + MODE_NAMES[flow.mode] + '时长</div>' +
        '<div class="panel-value">' + m + ' 分钟</div>' +
        '<div class="stepper-row">' +
          '<button class="round-btn" data-act="minus" aria-label="减少 5 分钟">-</button>' +
          '<button class="round-btn" data-act="plus" aria-label="增加 5 分钟">+</button>' +
        '</div>' +
      '</div>';
  } else if (flow.mode === MOOD) {
    host.innerHTML =
      '<div class="panel-card">' +
        '<div class="panel-title">此刻的情绪</div>' +
        '<div class="mood-row">' +
          MOOD_NAMES.map(function (n, i) {
            return '<button class="mood-item ' + (flow.moodIndex === i ? 'active' : '') + '" data-act="mood" data-idx="' + i + '" aria-pressed="' + (flow.moodIndex === i) + '"><span class="mood-dot"></span>' + n + '</button>';
          }).join('') +
        '</div>' +
      '</div>';
  } else {
    host.innerHTML =
      '<div class="panel-card">' +
        '<div class="panel-title">呼吸节奏</div>' +
        '<div class="rhythm-list">' +
          RHYTHM_NAMES.map(function (n, i) {
            return '<button class="rhythm-item ' + (flow.rhythmIndex === i ? 'active' : '') + '" data-act="rhythm" data-idx="' + i + '" aria-pressed="' + (flow.rhythmIndex === i) + '">' + n + '</button>';
          }).join('') +
        '</div>' +
      '</div>';
  }
}
function syncFlowStatic() {
  var chips = document.querySelectorAll('#modeChips .mode-chip');
  for (var i = 0; i < chips.length; i++) {
    var on = +chips[i].dataset.mode === flow.mode;
    chips[i].classList.toggle('active', on);
    chips[i].setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  $('flowModeName').textContent = MODE_NAMES[flow.mode];
  $('flowHint').textContent = hintText();
  renderFlowPanel();
  var flowHasProgress = flow.elapsedMs > 0 && !(timed(flow.mode) && flow.remainMs <= 0);
  $('flowToggleText').textContent = flow.running ? '暂停' : (flowHasProgress ? '继续' : '开始');
  $('flowToggleIcon').innerHTML = flow.running ? ICON_PAUSE : ICON_PLAY;
  $('flowToggle').setAttribute('aria-pressed', flow.running ? 'true' : 'false');
  $('orbBtn').setAttribute('aria-label', flow.running ? '暂停' : (flowHasProgress ? '继续' : '开始'));
  $('flowRhythm').textContent = rhythmText();
  $('flowCount').textContent = '已完成 ' + records.length + ' 次 ›';
  updateFlowLive();
}
function initFlow() {
  $('modeChips').innerHTML = MODE_NAMES.map(function (n, i) {
    return '<button class="mode-chip" type="button" data-mode="' + i + '" aria-pressed="false">' + n + '</button>';
  }).join('');
  $('modeChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-mode]');
    if (b) { ensureAudio(); setFlowMode(+b.dataset.mode); }
  });
  buildRingDots();
  $('flowPanel').addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    var act = t.dataset.act;
    if (act === 'minus') adjustFlowMinutes(-5);
    else if (act === 'plus') adjustFlowMinutes(5);
    else if (act === 'rhythm') setRhythmDefault(+t.dataset.idx);
    else if (act === 'mood') { flow.moodIndex = clampInt(+t.dataset.idx, 0, MOOD_NAMES.length - 1); saveJSON(LS.mood, flow.moodIndex); syncFlowStatic(); }
  });
  $('orbBtn').addEventListener('click', toggleFlow);
  $('flowToggle').addEventListener('click', toggleFlow);
  $('flowReset').addEventListener('click', requestResetFlow);
  $('flowCount').addEventListener('click', openAnalytics);
}
function requestResetFlow() {
  var hasProgress = flow.elapsedMs > 0 && !(timed(flow.mode) && flow.remainMs <= 0);
  if (hasProgress) {
    showConfirm('确定重置这次' + MODE_NAMES[flow.mode] + '吗？当前进度将清空。', function () { resetFlow(); }, '重置');
  } else {
    resetFlow();
  }
}

/* =====================================================================
 * 专注分析
 * ===================================================================== */
function analyticsStats() {
  var now = new Date();
  var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  var weekStart = todayStart - ((now.getDay() + 6) % 7) * 86400000;
  var totalMin = 0, todayMin = 0, weekMin = 0;
  for (var i = 0; i < records.length; i++) {
    var r = records[i];
    totalMin += r.minutes;
    if (r.ts >= todayStart) todayMin += r.minutes;
    if (r.ts >= weekStart) weekMin += r.minutes;
  }
  return { totalMin: totalMin, totalCount: records.length, todayMin: todayMin, weekMin: weekMin };
}
function last7Days() {
  var out = [];
  var now = new Date();
  var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (var i = 6; i >= 0; i--) {
    var dayStart = todayStart - i * 86400000;
    var dayEnd = dayStart + 86400000;
    var d = new Date(dayStart);
    var min = 0;
    for (var j = 0; j < records.length; j++) {
      if (records[j].ts >= dayStart && records[j].ts < dayEnd) min += records[j].minutes;
    }
    out.push({ label: (d.getMonth() + 1) + '/' + d.getDate(), minutes: min, isToday: i === 0 });
  }
  return out;
}
function modeMinutes() {
  var out = [0, 0, 0, 0, 0, 0];
  for (var i = 0; i < records.length; i++) {
    var r = records[i];
    if (r.mode >= 0 && r.mode < out.length) out[r.mode] += r.minutes;
  }
  return out;
}
function recordComplete(mode, durationMs) {
  records.unshift({ ts: Date.now(), mode: mode, minutes: Math.round(durationMs / 60000) });
  saveRecords();
  saveFlowSession();
  var fc = $('flowCount');
  if (fc) fc.textContent = '已完成 ' + records.length + ' 次 ›';
}
function clearAllRecords() {
  records = [];
  saveRecords();
  var fc = $('flowCount');
  if (fc) fc.textContent = '已完成 0 次 ›';
  if (!$('analyticsOverlay').classList.contains('hidden')) renderAnalytics();
  if (!$('settingsOverlay').classList.contains('hidden')) renderSettings();
  toast('已清空专注记录');
}
function renderAnalytics() {
  var s = analyticsStats();
  var days = last7Days();
  var mm = modeMinutes();
  var bars = days.map(function (d) {
    var h = d.minutes > 0 ? Math.max(6, Math.min(120, d.minutes * 2)) : 4;
    return '<div class="bar-col" title="' + d.label + '：' + d.minutes + ' 分钟">' +
      '<div class="bar-val">' + (d.minutes > 0 ? d.minutes : '') + '</div>' +
      '<div class="bar ' + (d.isToday ? 'today' : '') + '" style="height:' + h + 'px"></div>' +
      '<div class="bar-label">' + d.label + '</div>' +
    '</div>';
  }).join('');
  var timedIdx = [0, 2, 4];
  var timedTotal = mm[0] + mm[2] + mm[4];
  var dist = timedIdx.map(function (i) {
    var pct = timedTotal > 0 ? Math.round(mm[i] / timedTotal * 100) : 0;
    return '<div class="dist-row">' +
      '<span class="dist-name">' + MODE_NAMES[i] + '</span>' +
      '<div class="dist-track"><div class="dist-fill" style="width:' + pct + '%"></div></div>' +
      '<span class="dist-val">' + mm[i] + ' 分钟 · ' + pct + '%</span>' +
    '</div>';
  }).join('');
  $('analyticsBody').innerHTML =
    '<div class="stat-grid">' +
      '<div class="stat-card"><div class="stat-value">' + s.todayMin + '<span class="stat-unit">分钟</span></div><div class="stat-label">今日</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + s.weekMin + '<span class="stat-unit">分钟</span></div><div class="stat-label">本周</div></div>' +
      '<div class="stat-card"><div class="stat-value">' + s.totalMin + '<span class="stat-unit">分钟</span></div><div class="stat-label">累计</div></div>' +
    '</div>' +
    '<div class="an-sub">累计完成 ' + s.totalCount + ' 次</div>' +
    '<div class="an-card"><div class="an-card-title">近 7 天</div><div class="bar-chart">' + bars + '</div></div>' +
    '<div class="an-card"><div class="an-card-title">模式分布</div>' + dist + '</div>' +
    '<button class="an-clear" data-clear-records>清空记录</button>';
}
function openAnalytics() {
  renderAnalytics();
  openOverlay('analyticsOverlay');
}

/* =====================================================================
 * 模拟表盘（SVG）
 * ===================================================================== */
var CLOCK_TICKS_SVG = (function () {
  var parts = [];
  for (var i = 0; i < 60; i++) {
    var major = i % 5 === 0;
    var r1 = 88;
    var r2 = major ? 78 : 82;
    var a = i * 6 * Math.PI / 180;
    var x1 = 100 + r1 * Math.sin(a), y1 = 100 - r1 * Math.cos(a);
    var x2 = 100 + r2 * Math.sin(a), y2 = 100 - r2 * Math.cos(a);
    parts.push('<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" class="' + (major ? 'tk-major' : 'tk-minor') + '"></line>');
  }
  return parts.join('');
})();
function clockHTML(withProgress) {
  return '<svg class="dial-svg" viewBox="0 0 200 200" aria-hidden="true">' +
    '<circle class="dial-face" cx="100" cy="100" r="98"></circle>' +
    (withProgress ? '<circle class="dial-progress" cx="100" cy="100" r="93"></circle>' : '') +
    '<g class="dial-ticks">' + CLOCK_TICKS_SVG + '</g>' +
    '<line class="dh dh-hour" x1="100" y1="112" x2="100" y2="54"></line>' +
    '<line class="dh dh-minute" x1="100" y1="114" x2="100" y2="34"></line>' +
    '<line class="dh dh-second" x1="100" y1="120" x2="100" y2="26"></line>' +
    '<circle class="dial-cap" cx="100" cy="100" r="4.5"></circle>' +
  '</svg>';
}
function setRot(root, sel, deg) {
  if (!root) return;
  var el = root.querySelector(sel);
  if (el) el.setAttribute('transform', 'rotate(' + (deg % 360).toFixed(2) + ' 100 100)');
}
function setHandsFromParts(root, h, m, s) {
  setRot(root, '.dh-hour', ((h % 12) + m / 60 + s / 3600) * 30);
  setRot(root, '.dh-minute', (m + s / 60) * 6);
  setRot(root, '.dh-second', s * 6);
}

/* =====================================================================
 * 闹钟
 * ===================================================================== */
function nextDateStr(h, m) {
  var now = new Date();
  var d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return fmtYMD(d);
}
function alarmMetaText(a) {
  var rep = Fmt.repeatText(a.repeatMode, a.repeatDays);
  var dateTxt = '';
  if (a.repeatMode === 0) {
    var ds = a.date || nextDateStr(a.hour, a.minute);
    dateTxt = ' · ' + ds.slice(5).replace('-', '/');
  }
  return rep + dateTxt + ' · ' + (a.label || '闹钟');
}
function renderAlarmList() {
  var host = $('alarmList');
  if (alarms.length === 0) {
    host.innerHTML = '<div class="empty-tip">还没有闹钟，点击下方「添加闹钟」</div>';
    return;
  }
  var sorted = alarms.slice().sort(function (a, b) {
    return (a.hour * 60 + a.minute) - (b.hour * 60 + b.minute);
  });
  host.innerHTML = sorted.map(function (a) {
    return '<div class="alarm-card ' + (a.enabled ? '' : 'off') + '" data-alarm-card="' + a.id + '" tabindex="0" role="button" aria-label="编辑闹钟 ' + Fmt.pad(a.hour) + ':' + Fmt.pad(a.minute) + '">' +
      '<div class="alarm-info">' +
        '<div class="alarm-time">' + Fmt.pad(a.hour) + ':' + Fmt.pad(a.minute) + '</div>' +
        '<div class="alarm-meta">' + esc(alarmMetaText(a)) + '</div>' +
      '</div>' +
      '<button class="switch ' + (a.enabled ? 'on' : '') + '" data-toggle-alarm="' + a.id + '" role="switch" aria-checked="' + a.enabled + '" aria-label="开启或关闭闹钟"><span></span></button>' +
    '</div>';
  }).join('');
}
function renderAlarmHero() {
  var on = 0;
  for (var i = 0; i < alarms.length; i++) if (alarms[i].enabled) on++;
  var sub;
  if (alarms.length === 0) sub = '还没有闹钟';
  else if (on === 0) sub = alarms.length + ' 个闹钟 · 所有闹钟已关闭';
  else sub = alarms.length + ' 个闹钟 · 已开启 ' + on + ' 个';
  $('alarmNowSub').textContent = sub;
}
function updateAlarmLive() {
  var now = new Date();
  var nt = $('alarmNowTime');
  if (nt) nt.textContent = Fmt.wallClock(now.getHours(), now.getMinutes(), now.getSeconds(), settings.showSecond);
  setHandsFromParts($('alarmDial'), now.getHours(), now.getMinutes(), now.getSeconds());
}
function toggleAlarm(id) {
  var a = null;
  for (var i = 0; i < alarms.length; i++) if (alarms[i].id === id) a = alarms[i];
  if (!a) return;
  a.enabled = !a.enabled;
  if (a.enabled && a.repeatMode === 0) a.date = nextDateStr(a.hour, a.minute);
  // 用户手动关掉闹钟 = 连同它排队中的稍后提醒/待接上的响铃一起取消
  if (!a.enabled) dropSnoozeForAlarm(a.id);
  saveAlarms();
  renderAlarmList();
  renderAlarmHero();
}

/* ---- 闹钟编辑弹层 ---- */
function setSelectValue(sel, val) {
  val = String(val);
  var exists = false;
  for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value === val) { exists = true; break; }
  if (!exists) {
    var o = document.createElement('option');
    o.value = val;
    o.textContent = val + ' 分钟';
    sel.appendChild(o);
  }
  sel.value = val;
}
function renderEditorDays(selected) {
  $('aeDays').innerHTML = DAY_ORDER.map(function (d) {
    return '<button type="button" class="day-chip ' + (selected.indexOf(d) >= 0 ? 'active' : '') + '" data-day="' + d + '">' + DAY_LABELS[d] + '</button>';
  }).join('');
}
function updateEditorVisibility() {
  var mode = +$('aeRepeat').value;
  $('aeDaysRow').classList.toggle('hidden', mode !== 4);
  $('aeDateRow').classList.toggle('hidden', mode !== 0);
}
function openAlarmEditor(a) {
  editingAlarmId = a ? a.id : null;
  $('aeTitle').textContent = a ? '编辑闹钟' : '添加闹钟';
  var h = a ? a.hour : 7;
  var m = a ? a.minute : 0;
  $('aeTime').value = Fmt.pad(h) + ':' + Fmt.pad(m);
  setSelectValue($('aeRepeat'), String(a ? a.repeatMode : 0));
  // 重复下拉的 value 是 0..4，补丁：setSelectValue 只在缺项时追加，不会破坏原选项
  renderEditorDays(a ? (a.repeatDays || []) : []);
  $('aeDate').value = (a && a.date) ? a.date : fmtYMD(new Date());
  $('aeLabel').value = a ? (a.label || '') : '';
  $('aeRingtone').value = a ? (a.ringtone === RINGTONE_SILENT ? RINGTONE_SILENT : RINGTONE_SYSTEM) : RINGTONE_SYSTEM;
  setSelectValue($('aeSnoozeMin'), String(a ? a.snoozeMinutes : 10));
  setSelectValue($('aeSnoozeTimes'), String(a ? a.snoozeTimes : 3));
  $('aeDelete').classList.toggle('hidden', !a);
  updateEditorVisibility();
  openOverlay('alarmEditorOverlay');
}
function saveAlarmEditor() {
  var tv = $('aeTime').value;
  if (!tv || !/^\d{1,2}:\d{2}/.test(tv)) { toast('请选择时间'); return; }
  var hm = tv.split(':');
  var hh = parseInt(hm[0], 10);
  var mm = parseInt(hm[1], 10);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) { toast('时间无效'); return; }
  var repeatMode = +$('aeRepeat').value;
  if (!(repeatMode >= 0 && repeatMode <= 4)) repeatMode = 0;
  var dayBtns = document.querySelectorAll('#aeDays .day-chip.active');
  var days = [];
  for (var i = 0; i < dayBtns.length; i++) days.push(+dayBtns[i].dataset.day);
  if (repeatMode === 4 && days.length === 0) { toast('请选择重复的星期'); return; }
  var date = '';
  var pushedToTomorrow = false;
  if (repeatMode === 0) {
    var now = new Date();
    var dv = $('aeDate').value;
    var picked = null;
    if (dv && /^\d{4}-\d{2}-\d{2}$/.test(dv)) {
      var dp = dv.split('-');
      picked = new Date(+dp[0], +dp[1] - 1, +dp[2], hh, mm, 0, 0);
    }
    if (!picked || isNaN(picked.getTime())) picked = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
    // 单次：今天已过 → 明天（明确告知，不静默顺延）
    if (picked.getTime() <= now.getTime()) { picked.setDate(picked.getDate() + 1); pushedToTomorrow = true; }
    date = fmtYMD(picked);
  }
  var label = ($('aeLabel').value || '').trim() || '闹钟';
  var fields = {
    hour: hh, minute: mm, repeatMode: repeatMode,
    repeatDays: repeatMode === 4 ? days : [],
    label: label,
    ringtone: $('aeRingtone').value === RINGTONE_SILENT ? RINGTONE_SILENT : RINGTONE_SYSTEM,
    snoozeMinutes: clampInt($('aeSnoozeMin').value, 1, 30),
    snoozeTimes: clampInt($('aeSnoozeTimes').value, 0, 10),
    date: date
  };
  if (editingAlarmId !== null) {
    for (var j = 0; j < alarms.length; j++) {
      if (alarms[j].id === editingAlarmId) {
        Object.assign(alarms[j], fields);
        break;
      }
    }
  } else {
    alarms.push(Object.assign({ id: ++alarmSeq, enabled: true }, fields));
  }
  saveAlarms();
  closeOverlay('alarmEditorOverlay');
  renderAlarmList();
  renderAlarmHero();
  toast(pushedToTomorrow ? ('该时间已过，已设为明天 ' + Fmt.pad(hh) + ':' + Fmt.pad(mm)) : '闹钟已保存');
}
function deleteEditingAlarm() {
  if (editingAlarmId === null) return;
  dropSnoozeForAlarm(editingAlarmId);
  alarms = alarms.filter(function (a) { return a.id !== editingAlarmId; });
  saveAlarms();
  closeOverlay('alarmEditorOverlay');
  renderAlarmList();
  renderAlarmHero();
  toast('已删除');
}

/* ---- 稍后提醒队列（后勤补强：排序 / 持久化 / 关掉或删除闹钟时同步取消） ---- */
function saveSnooze() {
  var out = [];
  for (var i = 0; i < snoozeQueue.length; i++) {
    out.push({ fireAt: snoozeQueue[i].fireAt, alarmId: snoozeQueue[i].alarm.id, left: snoozeQueue[i].left });
  }
  saveJSON(LS.snooze, out);
}
function enqueueSnooze(fireAt, alarm, left) {
  snoozeQueue.push({ fireAt: fireAt, alarm: alarm, left: left });
  // 必须按 fireAt 升序：checkAlarms 只看队首；乱序会让先到点的提醒一直不响、到后面还被挤掉
  snoozeQueue.sort(function (a, b) { return a.fireAt - b.fireAt; });
  saveSnooze();
}
function dropSnoozeForAlarm(id) {
  var before = snoozeQueue.length;
  snoozeQueue = snoozeQueue.filter(function (q) { return q.alarm.id !== id; });
  pendingRings = pendingRings.filter(function (p) { return p.alarm.id !== id; });
  if (snoozeQueue.length !== before) saveSnooze();
}

/* ---- 到点判定与响铃 ---- */
function alarmMatchesToday(a, now) {
  switch (a.repeatMode) {
    case 0: {
      var expect = a.date || nextDateStr(a.hour, a.minute);
      return expect === fmtYMD(now);
    }
    case 1: return true;
    case 2: { var w1 = now.getDay(); return w1 >= 1 && w1 <= 5; }
    case 3: { var w2 = now.getDay(); return w2 === 0 || w2 === 6; }
    case 4: return a.repeatDays.indexOf(now.getDay()) >= 0;
  }
  return false;
}
function startRinging(alarm, left, snoozeFireAt) {
  ringing = { alarm: alarm, left: left };
  // 稍后提醒响铃：显示实际响铃的时分并标注「稍后提醒」，而不是原闹钟时间
  var when = snoozeFireAt ? new Date(snoozeFireAt) : null;
  $('ringTime').textContent = when
    ? (Fmt.pad(when.getHours()) + ':' + Fmt.pad(when.getMinutes()))
    : (Fmt.pad(alarm.hour) + ':' + Fmt.pad(alarm.minute));
  $('ringLabel').textContent = (alarm.label || '闹钟') + (when ? ' · 稍后提醒' : '') + ' · ' + Fmt.repeatText(alarm.repeatMode, alarm.repeatDays);
  $('ringSnooze').textContent = '稍后提醒（' + alarm.snoozeMinutes + ' 分钟）';
  $('ringSnooze').classList.toggle('hidden', left <= 0);
  openOverlay('ringOverlay');
  if (alarm.ringtone !== RINGTONE_SILENT) startRingtone();
  try { if (navigator.vibrate) navigator.vibrate([400, 200, 400]); } catch (e) { /* 忽略 */ }
  notify('随心流 · 闹钟', $('ringTime').textContent + ' ' + (alarm.label || '闹钟'));
}
function disableOnceAlarm(alarm) {
  if (alarm.repeatMode !== 0) return;
  alarm.enabled = false;
  saveAlarms();
  renderAlarmList();
  renderAlarmHero();
}
function stopRinging() {
  if (!ringing) return;
  var a = ringing.alarm;
  ringing = null;
  stopRingtone();
  closeOverlay('ringOverlay');
  disableOnceAlarm(a);
  drainRings();
}
function snoozeRinging() {
  if (!ringing) return;
  var cur = ringing;
  ringing = null;
  stopRingtone();
  closeOverlay('ringOverlay');
  if (cur.left > 0) {
    enqueueSnooze(Date.now() + cur.alarm.snoozeMinutes * 60000, cur.alarm, cur.left - 1);
    toast('已稍后提醒，' + cur.alarm.snoozeMinutes + ' 分钟后再响');
  }
  disableOnceAlarm(cur.alarm);
  drainRings();
}
/** 把排队的响铃（同分钟其他闹钟 / 已到点的稍后提醒）依次接上；正在响时什么都不动。 */
function drainRings(nowMs) {
  if (ringing) return;
  if (pendingRings.length) {
    var p = pendingRings.shift();
    startRinging(p.alarm, p.left);
    return;
  }
  if (nowMs === undefined) nowMs = Date.now();
  while (!ringing && snoozeQueue.length && nowMs >= snoozeQueue[0].fireAt) {
    var item = snoozeQueue.shift();
    saveSnooze();
    startRinging(item.alarm, item.left, item.fireAt);
  }
}
function checkAlarms(now) {
  var key = fmtYMD(now) + ' ' + Fmt.pad(now.getHours()) + ':' + Fmt.pad(now.getMinutes());
  if (key !== lastAlarmMinuteKey) {
    lastAlarmMinuteKey = key;
    for (var i = 0; i < alarms.length; i++) {
      var a = alarms[i];
      if (!a.enabled) continue;
      if (a.hour !== now.getHours() || a.minute !== now.getMinutes()) continue;
      if (!alarmMatchesToday(a, now)) continue;
      // 同一分钟多个闹钟：当前正在响/已有排队的，先入队，关掉或稍后当前这个后由 drainRings 依次接上
      if (ringing || pendingRings.length) pendingRings.push({ alarm: a, left: a.snoozeTimes });
      else startRinging(a, a.snoozeTimes);
    }
  }
  drainRings(now.getTime());
}
function renderNotifyBtn() {
  var btn = $('notifyBtn');
  if (!('Notification' in window)) { btn.classList.add('hidden'); return; }
  btn.classList.toggle('hidden', Notification.permission !== 'default');
}
function requestNotify() {
  if (!('Notification' in window)) return;
  try {
    Notification.requestPermission().then(function () {
      renderNotifyBtn();
      if (Notification.permission === 'granted') toast('已开启浏览器通知');
    }).catch(function () {});
  } catch (e) { /* 忽略 */ }
}

function initAlarm() {
  $('alarmDial').innerHTML = clockHTML(false);
  $('alarmAddBtn').addEventListener('click', function () { openAlarmEditor(null); });
  $('aeCancel').addEventListener('click', function () { closeOverlay('alarmEditorOverlay'); });
  $('aeSave').addEventListener('click', saveAlarmEditor);
  $('aeDelete').addEventListener('click', function () {
    if (editingAlarmId === null) return;
    showConfirm('确定删除这个闹钟吗？', deleteEditingAlarm, '删除');
  });
  $('aeRepeat').addEventListener('change', updateEditorVisibility);
  $('aeDays').addEventListener('click', function (e) {
    var b = e.target.closest('.day-chip');
    if (b) b.classList.toggle('active');
  });
  function openAlarmEditorById(id) {
    var a = null;
    for (var i = 0; i < alarms.length; i++) if (alarms[i].id === id) a = alarms[i];
    if (a) openAlarmEditor(a);
  }
  $('alarmList').addEventListener('click', function (e) {
    var swBtn = e.target.closest('[data-toggle-alarm]');
    if (swBtn) { toggleAlarm(+swBtn.dataset.toggleAlarm); return; }
    var card = e.target.closest('[data-alarm-card]');
    if (card) openAlarmEditorById(+card.dataset.alarmCard);
  });
  $('alarmList').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('[data-toggle-alarm]')) return;
    var card = e.target.closest('[data-alarm-card]');
    if (!card) return;
    e.preventDefault();
    openAlarmEditorById(+card.dataset.alarmCard);
  });
  $('ringSnooze').addEventListener('click', snoozeRinging);
  $('ringStop').addEventListener('click', stopRinging);
  $('notifyBtn').addEventListener('click', requestNotify);
  renderAlarmList();
  renderAlarmHero();
  updateAlarmLive();
  renderNotifyBtn();
}

/* =====================================================================
 * 世界时钟
 * ===================================================================== */
function localOffsetHours() { return -new Date().getTimezoneOffset() / 60; }
function dayIndexOf(offset) { return Math.floor((Date.now() + offset * 3600000) / 86400000); }
function cityParts(offset) {
  var d = new Date(Date.now() + offset * 3600000);
  return {
    h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(),
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    weekday: WEEKDAYS[d.getUTCDay()]
  };
}
function citySub(offset) {
  var local = localOffsetHours();
  var dl = dayIndexOf(local);
  var dc = dayIndexOf(offset);
  var dayLabel = dc === dl ? '今天' : (dc < dl ? '昨天' : '明天');
  return Fmt.offsetDesc(offset, local, dayLabel);
}
function mainCity() {
  for (var i = 0; i < cities.length; i++) if (cities[i].id === mainCityId) return cities[i];
  return cities.length ? cities[0] : null;
}
function renderWorldMain() {
  var host = $('worldMain');
  var c = mainCity();
  if (!c) {
    host.innerHTML = '<div class="empty-tip" style="width:100%;padding:24px 0">还没有城市，点击下方「添加城市」</div>';
    return;
  }
  host.innerHTML =
    '<div class="dial" id="worldMainDial">' + clockHTML(false) + '</div>' +
    '<div class="world-main-info">' +
      '<div class="world-main-time" id="worldMainTime"></div>' +
      '<div class="world-main-sub" id="worldMainSub"></div>' +
    '</div>';
  updateWorldLive();
}
function renderCityList() {
  var host = $('cityList');
  if (cities.length === 0) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML = cities.map(function (c) {
    var isMain = c.id === mainCityId;
    return '<div class="city-card ' + (isMain ? 'is-main' : '') + '" data-city-card="' + c.id + '" tabindex="0" role="button" aria-label="设为主城市 ' + esc(c.name) + '">' +
      '<div class="city-info">' +
        '<div class="city-name">' + esc(c.name) + '<span class="city-region">（' + esc(c.region || '') + '）</span></div>' +
        '<div class="city-time" data-city-time="' + c.id + '"></div>' +
        '<div class="city-sub" data-city-sub="' + c.id + '"></div>' +
      '</div>' +
      '<div class="city-dial" data-city-dial="' + c.id + '">' + clockHTML(false) + '</div>' +
      '<button class="city-del" data-del-city="' + c.id + '" aria-label="删除' + esc(c.name) + '" title="删除">×</button>' +
    '</div>';
  }).join('');
  updateWorldLive();
}
function updateWorldLive() {
  var c = mainCity();
  if (c) {
    var p = cityParts(c.offset);
    var t = $('worldMainTime');
    if (t) t.textContent = Fmt.wallClock(p.h, p.m, p.s, settings.showSecond);
    var sub = $('worldMainSub');
    if (sub) sub.textContent = c.tzName + '  ' + p.month + '月' + p.day + '日 ' + p.weekday;
    var d = $('worldMainDial');
    if (d) setHandsFromParts(d, p.h, p.m, p.s);
  }
  for (var i = 0; i < cities.length; i++) {
    var city = cities[i];
    var cp = cityParts(city.offset);
    var ct = document.querySelector('[data-city-time="' + city.id + '"]');
    if (ct) ct.textContent = Fmt.wallClock(cp.h, cp.m, cp.s, settings.showSecond);
    var cs = document.querySelector('[data-city-sub="' + city.id + '"]');
    if (cs) cs.textContent = citySub(city.offset);
    var cd = document.querySelector('[data-city-dial="' + city.id + '"]');
    if (cd) setHandsFromParts(cd, cp.h, cp.m, cp.s);
  }
}
function setMainCity(id) {
  if (mainCityId === id) return;
  if (!cities.some(function (c) { return c.id === id; })) return;
  mainCityId = id;
  saveCities();
  renderCityList();
  renderWorldMain();
  var mc = mainCity();
  if (mc) toast('已设为主城市：' + mc.name);
}
function deleteCity(id) {
  var victim = null;
  for (var i = 0; i < cities.length; i++) if (cities[i].id === id) victim = cities[i];
  cities = cities.filter(function (c) { return c.id !== id; });
  if (!cities.some(function (c) { return c.id === mainCityId; })) {
    mainCityId = cities.length ? cities[0].id : 0;
  }
  saveCities();
  renderCityList();
  renderWorldMain();
  if (victim) toast('已删除 ' + victim.name);
}
function requestDeleteCity(id) {
  var c = null;
  for (var i = 0; i < cities.length; i++) if (cities[i].id === id) c = cities[i];
  if (!c) return;
  showConfirm('确定删除城市「' + c.name + '」吗？', function () { deleteCity(id); }, '删除');
}
function addCityByName(name) {
  var seed = (window.FLOWIN_CITIES || []).find(function (c) { return c.name === name; });
  if (!seed) return;
  if (cities.some(function (c) { return c.name === name; })) {
    toast('已添加过 ' + name);
    return;
  }
  var c = { id: ++citySeq, name: seed.name, region: seed.region, offset: seed.offset, tzName: seed.tzName, pinyin: seed.pinyin };
  cities.push(c);
  saveCities();
  closeOverlay('cityOverlay');
  renderCityList();
  renderWorldMain();
}
function renderCityResults(q) {
  q = (q || '').trim().toLowerCase();
  var all = window.FLOWIN_CITIES || [];
  var list = all;
  if (q) {
    list = all.filter(function (c) {
      return c.name.toLowerCase().indexOf(q) >= 0 || (c.pinyin || '').indexOf(q) >= 0 || (c.region || '').indexOf(q) >= 0;
    });
  }
  if (list.length === 0) {
    $('cityResults').innerHTML = '<div class="empty-tip">没有找到匹配的城市</div>';
    return;
  }
  var html = '';
  var lastKey = '';
  for (var i = 0; i < list.length; i++) {
    var c = list[i];
    if (c.key !== lastKey) {
      lastKey = c.key;
      html += '<div class="city-group-letter">' + esc(c.key) + '</div>';
    }
    var p = cityParts(c.offset);
    var added = cities.some(function (x) { return x.name === c.name; });
    html += '<button class="city-res-item' + (added ? ' is-added' : '') + '" data-add-city="' + esc(c.name) + '">' +
      '<span><span class="city-res-name">' + esc(c.name) + '</span> <span class="city-res-sub">' + esc(c.region) + '</span></span>' +
      '<span class="city-res-time">' + Fmt.wallClock(p.h, p.m, p.s, false) + (added ? '<span class="city-added-tag">已添加</span>' : '') + '</span>' +
    '</button>';
  }
  $('cityResults').innerHTML = html;
}
function initWorld() {
  $('cityAddBtn').addEventListener('click', function () {
    $('citySearch').value = '';
    renderCityResults('');
    openOverlay('cityOverlay');
    setTimeout(function () { try { $('citySearch').focus(); } catch (e) { /* 忽略 */ } }, 60);
  });
  $('citySearch').addEventListener('input', function (e) { renderCityResults(e.target.value); });
  $('cityResults').addEventListener('click', function (e) {
    var b = e.target.closest('[data-add-city]');
    if (b) addCityByName(b.dataset.addCity);
  });
  $('cityList').addEventListener('click', function (e) {
    var del = e.target.closest('[data-del-city]');
    if (del) { e.stopPropagation(); requestDeleteCity(+del.dataset.delCity); return; }
    var card = e.target.closest('[data-city-card]');
    if (card) setMainCity(+card.dataset.cityCard);
  });
  $('cityList').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var card = e.target.closest('[data-city-card]');
    if (!card || e.target.closest('[data-del-city]')) return;
    e.preventDefault();
    setMainCity(+card.dataset.cityCard);
  });
  renderCityList();
  renderWorldMain();
}

/* =====================================================================
 * 秒表
 * ===================================================================== */
function swNow() {
  if (sw.running) return sw.baseMs + (Date.now() - sw.startedAt);
  return sw.elapsedMs;
}
function updateSwButtons() {
  $('swToggle').textContent = sw.running ? '暂停' : (sw.elapsedMs > 0 ? '继续' : '开始');
  $('swLap').disabled = !sw.running;
  $('swReset').disabled = !sw.running && sw.elapsedMs <= 0;
}
function updateStopwatchLive() {
  var ms = swNow();
  var st = $('swTime');
  if (st) st.textContent = Fmt.stopwatch(ms);
  var dial = $('swDial');
  if (dial) {
    var sec = ms / 1000;
    setRot(dial, '.dh-hour', ((sec / 3600) % 12) * 30);
    setRot(dial, '.dh-minute', ((sec / 60) % 60) * 6);
    setRot(dial, '.dh-second', (sec % 60) * 6);
  }
}
function swToggle() {
  if (sw.running) {
    sw.elapsedMs = swNow();
    sw.running = false;
  } else {
    sw.baseMs = sw.elapsedMs;
    sw.startedAt = Date.now();
    sw.running = true;
  }
  updateSwButtons();
  updateStopwatchLive();
  saveStopwatchSession();
}
function swReset() {
  sw.running = false;
  sw.baseMs = 0;
  sw.elapsedMs = 0;
  sw.lapStart = 0;
  sw.laps = [];
  renderSwLaps();
  updateSwButtons();
  updateStopwatchLive();
  saveStopwatchSession();
}
function swLap() {
  if (!sw.running) return;
  var now = swNow();
  var lapMs = now - sw.lapStart;
  sw.lapStart = now;
  sw.laps.unshift({ n: sw.laps.length + 1, lapMs: lapMs, totalMs: now });
  renderSwLaps();
  saveStopwatchSession();
}
function renderSwLaps() {
  var host = $('swLaps');
  if (sw.laps.length === 0) { host.innerHTML = ''; return; }
  var minLap = Infinity, maxLap = -Infinity;
  if (sw.laps.length >= 2) {
    for (var i = 0; i < sw.laps.length; i++) {
      if (sw.laps[i].lapMs < minLap) minLap = sw.laps[i].lapMs;
      if (sw.laps[i].lapMs > maxLap) maxLap = sw.laps[i].lapMs;
    }
  }
  host.innerHTML =
    '<li class="lap-item lap-head"><span class="lap-no">计次</span><span class="lap-lap">单段</span><span class="lap-total">总计</span></li>' +
    sw.laps.map(function (l) {
      var tag = '';
      if (sw.laps.length >= 2) {
        if (l.lapMs === minLap) tag = '<em class="lap-tag">最快</em>';
        else if (l.lapMs === maxLap) tag = '<em class="lap-tag worst">最慢</em>';
      }
      return '<li class="lap-item"><span class="lap-no">计次 ' + l.n + tag + '</span><span class="lap-lap">' + Fmt.stopwatch(l.lapMs) + '</span><span class="lap-total">' + Fmt.stopwatch(l.totalMs) + '</span></li>';
    }).join('');
}
function requestSwReset() {
  if (sw.running || sw.elapsedMs > 0 || sw.laps.length > 0) {
    showConfirm('确定重置秒表吗？计次记录会一起清空。', swReset, '重置');
  } else {
    swReset();
  }
}
function initStopwatch() {
  $('swDial').innerHTML = clockHTML(false);
  $('swToggle').addEventListener('click', function () { ensureAudio(); swToggle(); });
  $('swReset').addEventListener('click', requestSwReset);
  $('swLap').addEventListener('click', swLap);
  updateSwButtons();
  updateStopwatchLive();
}

/* =====================================================================
 * 计时器
 * ===================================================================== */
function tmTotalMs() { return (timer.hour * 3600 + timer.minute * 60 + timer.second) * 1000; }
function tmDisplayMs() {
  if (timer.started) return timer.remainMs;
  return timer.finished ? 0 : timer.totalMs;
}
function setTimerFromInputs() {
  if (timer.started) return;
  var rawH = Number($('tmHourInput').value);
  var rawM = Number($('tmMinInput').value);
  var rawS = Number($('tmSecInput').value);
  timer.hour = clampInt($('tmHourInput').value, 0, 23);
  timer.minute = clampInt($('tmMinInput').value, 0, 59);
  timer.second = clampInt($('tmSecInput').value, 0, 59);
  if (rawH > 23) toast('小时最大 23，已按 23 计算');
  else if (rawM > 59) toast('分钟最大 59，已按 59 计算');
  else if (rawS > 59) toast('秒最大 59，已按 59 计算');
  timer.finished = false;
  timer.totalMs = tmTotalMs();
  timer.remainMs = timer.totalMs;
  renderTimer();
  saveTimerSession();
}
function updateTimerLive() {
  var disp = tmDisplayMs();
  var tt = $('tmTime');
  if (tt) tt.textContent = Fmt.countdown(disp);
  var dial = $('tmDial');
  if (!dial) return;
  var total = timer.totalMs;
  var ratio = total > 0 ? clamp(disp / total, 0, 1) : 0;
  var arc = dial.querySelector('.dial-progress');
  if (arc) {
    var C = 2 * Math.PI * 93;
    arc.style.strokeDasharray = C.toFixed(2);
    arc.style.strokeDashoffset = (C * (1 - ratio)).toFixed(2);
    arc.style.opacity = (timer.started || timer.finished) ? (ratio > 0 ? '1' : '0') : '0';
  }
  var sec = disp / 1000;
  setRot(dial, '.dh-hour', ((sec / 3600) % 12) * 30);
  setRot(dial, '.dh-minute', ((sec / 60) % 60) * 6);
  setRot(dial, '.dh-second', (sec % 60) * 6);
}
function renderTimer() {
  $('tmSetup').classList.toggle('hidden', timer.started);
  $('tmToggle').textContent = timer.running ? '暂停' : (timer.started ? '继续' : '开始');
  $('tmState').textContent = timer.running ? '正在计时' : (timer.started ? '已暂停' : (timer.finished ? '计时结束' : ''));
  if (!timer.started) {
    $('tmHourInput').value = Fmt.pad(timer.hour);
    $('tmMinInput').value = Fmt.pad(timer.minute);
    $('tmSecInput').value = Fmt.pad(timer.second);
  }
  updateTimerLive();
}
var timerRingTimer = null;
function stopTimerAlarmSound() {
  if (timerRingTimer) { clearInterval(timerRingTimer); timerRingTimer = null; }
}
function timerLabelText() {
  var parts = [];
  if (timer.hour > 0) parts.push(timer.hour + ' 小时');
  if (timer.minute > 0) parts.push(timer.minute + ' 分钟');
  if (timer.second > 0) parts.push(timer.second + ' 秒');
  return parts.length ? parts.join(' ') : '0 秒';
}
function showTimerDone() {
  $('timerDoneTime').textContent = Fmt.countdown(timer.totalMs);
  $('timerDoneLabel').textContent = '计时结束 · ' + timerLabelText();
  openOverlay('timerDoneOverlay');
  if (timer.ringtone !== RINGTONE_SILENT) {
    stopTimerAlarmSound();
    var beep = function () {
      var ctx = ensureAudio();
      if (!ctx) return;
      try {
        var t = ctx.currentTime + 0.02;
        for (var i = 0; i < 3; i++) {
          playTone(ctx, 880, t + i * 0.3, 0.2, 0.16, 'sine');
          playTone(ctx, 660, t + i * 0.3 + 0.15, 0.2, 0.13, 'sine');
        }
      } catch (e) { /* 忽略音频失败 */ }
    };
    beep();
    timerRingTimer = setInterval(beep, 2200); // 循环响铃直到用户点「停止」，不再只嘀一声
  }
  try { if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]); } catch (e) { /* 忽略 */ }
  notify('随心流 · 计时器', '计时结束');
}
function dismissTimerDone() {
  stopTimerAlarmSound();
  closeOverlay('timerDoneOverlay');
}
function finishTimer() {
  timer.running = false;
  timer.started = false;
  timer.finished = true;
  timer.remainMs = 0;
  renderTimer();
  showTimerDone();
  toast('计时结束');
  saveTimerSession();
  updateTitle();
}
function timerToggle() {
  if (!timer.started) {
    if (timer.totalMs <= 0) { toast('请设置计时时长'); return; }
    dismissTimerDone();
    timer.finished = false;
    timer.remainMs = timer.totalMs;
    timer.targetAt = Date.now() + timer.remainMs;
    timer.started = true;
    timer.running = true;
  } else if (timer.running) {
    timer.remainMs = Math.max(0, timer.targetAt - Date.now());
    timer.running = false;
    if (timer.remainMs <= 0) { finishTimer(); return; }
  } else {
    if (timer.remainMs <= 0) { timer.started = false; timer.finished = true; renderTimer(); return; }
    timer.targetAt = Date.now() + timer.remainMs;
    timer.running = true;
  }
  renderTimer();
  saveTimerSession();
}
function timerReset() {
  dismissTimerDone();
  timer.running = false;
  timer.started = false;
  timer.finished = false;
  timer.remainMs = timer.totalMs;
  renderTimer();
  saveTimerSession();
}
function initTimer() {
  $('tmDial').innerHTML = clockHTML(true);
  $('tmQuick').innerHTML = QUICK_MINUTES.map(function (m) {
    return '<button class="quick-btn" data-quick="' + m + '"><span class="quick-num">' + m + '</span><span class="quick-unit">分钟</span></button>';
  }).join('');
  $('tmQuick').addEventListener('click', function (e) {
    var b = e.target.closest('[data-quick]');
    if (!b) return;
    timer.hour = 0;
    timer.minute = +b.dataset.quick;
    timer.second = 0;
    timer.finished = false;
    timer.totalMs = tmTotalMs();
    timer.remainMs = timer.totalMs;
    renderTimer();
    saveTimerSession();
  });
  ['tmHourInput', 'tmMinInput', 'tmSecInput'].forEach(function (id) {
    $(id).addEventListener('input', setTimerFromInputs);
    $(id).addEventListener('change', setTimerFromInputs);
  });
  $('tmToggle').addEventListener('click', function () { ensureAudio(); timerToggle(); });
  $('tmReset').addEventListener('click', timerReset);
  $('tmRing').addEventListener('click', function () {
    openChoice('计时器铃声', RINGTONES, timer.ringtone, function (v) {
      timer.ringtone = v;
      settings.timerRingtone = v;
      saveSettings();
      saveTimerSession();
      toast('铃声：' + v);
    });
  });
  $('timerDoneStop').addEventListener('click', dismissTimerDone);
  renderTimer();
  if (timer.restoreDone) { timer.restoreDone = false; showTimerDone(); }
}

/* =====================================================================
 * 叶片时钟
 * ===================================================================== */
function buildFlipRow(host, count, seps) {
  var elems = [];
  host.innerHTML = '';
  for (var i = 0; i < count; i++) {
    var el = document.createElement('div');
    el.className = 'flip';
    el.dataset.digit = '0';
    el.innerHTML = '<div class="flip-top"><span>0</span></div>' +
      '<div class="flip-bottom"><span>0</span></div>' +
      '<div class="flip-seam"></div>' +
      '<div class="flip-flap flap-top"><span>0</span></div>' +
      '<div class="flip-flap flap-bottom"><span>0</span></div>';
    host.appendChild(el);
    elems.push(el);
    if (seps[i] !== undefined) {
      var s = document.createElement('span');
      s.className = 'flip-sep';
      s.textContent = seps[i];
      host.appendChild(s);
    }
  }
  return elems;
}
function flipTo(el, next) {
  var cur = el.dataset.digit || '0';
  if (cur === next) return;
  if (el._flipping) { el._pending = next; return; }
  el._flipping = true;
  var topStatic = el.querySelector('.flip-top span');
  var botStatic = el.querySelector('.flip-bottom span');
  var flapTop = el.querySelector('.flap-top');
  var flapBot = el.querySelector('.flap-bottom');
  var ftSpan = flapTop.querySelector('span');
  var fbSpan = flapBot.querySelector('span');
  topStatic.textContent = cur;
  botStatic.textContent = cur;
  ftSpan.textContent = cur;
  fbSpan.textContent = next;
  flapTop.style.transition = 'none';
  flapTop.style.transform = 'rotateX(0deg)';
  flapTop.style.opacity = '1';
  flapBot.style.transition = 'none';
  flapBot.style.transform = 'rotateX(90deg)';
  flapBot.style.opacity = '1';
  void flapTop.offsetHeight; // 强制回流，让起始状态生效
  flapTop.style.transition = 'transform .15s ease-in';
  flapTop.style.transform = 'rotateX(-90deg)';
  setTimeout(function () {
    topStatic.textContent = next;
    botStatic.textContent = next;
    flapTop.style.opacity = '0';
    flapBot.style.transition = 'transform .15s ease-out';
    flapBot.style.transform = 'rotateX(0deg)';
    setTimeout(function () {
      el.dataset.digit = next;
      flapBot.style.opacity = '0';
      el._flipping = false;
      if (el._pending !== undefined) {
        var p = el._pending;
        el._pending = undefined;
        if (p !== next) flipTo(el, p);
      }
    }, 165);
  }, 150);
}
function applyDigits(elems, str, immediate) {
  for (var i = 0; i < elems.length; i++) {
    var el = elems[i];
    var ch = str[i] || '0';
    if (immediate) {
      el.dataset.digit = ch;
      var spans = el.querySelectorAll('span');
      for (var j = 0; j < spans.length; j++) spans[j].textContent = ch;
    } else {
      flipTo(el, ch);
    }
  }
}
function updateLeaf(now, immediate) {
  var tStr = Fmt.pad(now.getHours()) + Fmt.pad(now.getMinutes()) + Fmt.pad(now.getSeconds());
  var yStr = String(now.getFullYear());
  while (yStr.length < 4) yStr = '0' + yStr;
  var dStr = yStr + Fmt.pad(now.getMonth() + 1) + Fmt.pad(now.getDate());
  $('leafWeek').textContent = WEEKDAYS[now.getDay()];
  $('leafDateLine').textContent = now.getFullYear() + ' 年 ' + Fmt.pad(now.getMonth() + 1) + ' 月 ' + Fmt.pad(now.getDate()) + ' 日';
  if (tStr !== leafState.timeStr) {
    applyDigits(leafTimeDigits, tStr, !!immediate);
    leafState.timeStr = tStr;
  }
  if (dStr !== leafState.dateStr) {
    applyDigits(leafDateDigits, dStr, !!immediate);
    leafState.dateStr = dStr;
  }
}
function initLeaf() {
  leafTimeDigits = buildFlipRow($('leafTimeRow'), 6, { 1: ':', 3: ':' });
  leafDateDigits = buildFlipRow($('leafDateRow'), 8, { 3: '/', 5: '/' });
  updateLeaf(new Date(), true);
}

/* =====================================================================
 * 设置
 * ===================================================================== */
function renderSettings() {
  var s = settings;
  var an = analyticsStats();
  var sheet = $('settingsSheet');
  var sc = sheet.scrollTop;
  var colorNames = ['跟随系统', '浅色', '深色'];
  var html = '';
  html += '<div class="set-group">' +
    '<div class="set-group-title">外观</div>' +
    '<div class="set-row col"><div class="set-label">深浅模式</div><div class="seg">' +
      colorNames.map(function (n, i) {
        return '<button class="seg-item ' + (s.colorMode === i ? 'active' : '') + '" data-color-mode="' + i + '" aria-pressed="' + (s.colorMode === i) + '">' + n + '</button>';
      }).join('') +
    '</div></div>' +
    '<div class="set-row col"><div class="set-label">进度条样式</div><div class="seg">' +
      PROGRESS_MODES.map(function (n, i) {
        return '<button class="seg-item ' + (s.progressMode === i ? 'active' : '') + '" data-progress-mode="' + i + '" aria-pressed="' + (s.progressMode === i) + '">' + n + '</button>';
      }).join('') +
    '</div></div>' +
  '</div>';

  html += '<div class="set-group">' +
    '<div class="set-group-title">心流</div>' +
    '<div class="set-row col"><div class="set-label">默认呼吸节奏</div><div class="opt-list">' +
      RHYTHM_NAMES.map(function (n, i) {
        return '<button class="opt-item ' + (s.rhythm === i ? 'active' : '') + '" data-rhythm="' + i + '" aria-pressed="' + (s.rhythm === i) + '">' + n + '</button>';
      }).join('') +
    '</div></div>' +
    '<div class="set-row"><div class="set-label">默认专注时长</div>' +
      '<div class="stepper"><button data-focus-delta="-5" aria-label="减少 5 分钟">-</button><span>' + s.focusMin + ' 分钟</span><button data-focus-delta="5" aria-label="增加 5 分钟">+</button></div>' +
    '</div>' +
    '<div class="set-row"><div class="set-label">默认休息时长</div>' +
      '<div class="stepper"><button data-duration-kind="restMin" data-duration-delta="-5" aria-label="减少 5 分钟">-</button><span>' + s.restMin + ' 分钟</span><button data-duration-kind="restMin" data-duration-delta="5" aria-label="增加 5 分钟">+</button></div>' +
    '</div>' +
    '<div class="set-row"><div class="set-label">默认睡眠时长</div>' +
      '<div class="stepper"><button data-duration-kind="sleepMin" data-duration-delta="-5" aria-label="减少 5 分钟">-</button><span>' + s.sleepMin + ' 分钟</span><button data-duration-kind="sleepMin" data-duration-delta="5" aria-label="增加 5 分钟">+</button></div>' +
    '</div>' +
    '<div class="set-row"><div class="set-label">秒显示</div>' +
      '<button class="switch ' + (s.showSecond ? 'on' : '') + '" data-toggle-second role="switch" aria-checked="' + s.showSecond + '" aria-label="秒显示开关"><span></span></button>' +
    '</div>' +
  '</div>';

  html += '<div class="set-group">' +
    '<div class="set-group-title">数据管理</div>' +
    '<div class="set-row"><div class="set-label">专注记录</div><span class="set-value">已记录 ' + an.totalCount + ' 次 · 累计 ' + an.totalMin + ' 分钟</span></div>' +
    '<button class="set-btn-row" data-export-data>导出数据（JSON 备份）</button>' +
    '<button class="danger-row" data-clear-records>清空全部专注记录</button>' +
  '</div>';

  html += '<div class="set-about">' +
    '<img src="assets/logo.png" alt="">' +
    '<div class="about-name">随心流</div>' +
    '<div class="about-sub">Flowin · 专注 · 呼吸 · 状态调整</div>' +
    '<div class="about-sub">版本 1.0.0 · 开发者 Flowin Studio</div>' +
    '<div class="about-copy">© 2024-2026 随心流. All rights reserved.</div>' +
  '</div>';

  $('settingsBody').innerHTML = html;
  sheet.scrollTop = sc;
}
function stepDurationValue(cur, delta) {
  var next = cur + delta;
  if (delta > 0 && cur <= 1) next = 5;
  if (delta < 0 && next < 5) next = 1;
  return clamp(next, 1, 120);
}
function adjustDurationSetting(kind, delta) {
  if (kind !== 'focusMin' && kind !== 'restMin' && kind !== 'sleepMin') return;
  settings[kind] = stepDurationValue(settings[kind], delta);
  saveSettings();
  var modeForKind = kind === 'focusMin' ? 0 : (kind === 'restMin' ? 2 : 4);
  if (flow.mode === modeForKind && !flow.running) resetFlow();
}
function adjustFocusSetting(delta) { adjustDurationSetting('focusMin', delta); }
function exportData() {
  try {
    if (!window.URL || typeof window.URL.createObjectURL !== 'function' || typeof Blob === 'undefined') { toast('当前浏览器不支持导出'); return; }
    var data = {
      app: '随心流 Flowin', version: '1.0.0', exportedAt: new Date().toISOString(),
      settings: settings, records: records, cities: cities, mainCityId: mainCityId, alarms: alarms,
      snooze: snoozeQueue.map(function (q) { return { fireAt: q.fireAt, alarmId: q.alarm.id, left: q.left }; })
    };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var url = window.URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'flowin-backup-' + fmtYMD(new Date()) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { try { window.URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ } }, 2000);
    toast('已导出备份');
  } catch (e) { toast('导出失败'); }
}
function openSettings() {
  renderSettings();
  openOverlay('settingsOverlay');
}
function initSettings() {
  $('gearBtn').addEventListener('click', openSettings);
  $('settingsBody').addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-color-mode')) {
      settings.colorMode = clampInt(+t.dataset.colorMode, 0, 2);
      saveSettings();
      applyTheme();
      renderSettings();
    } else if (t.hasAttribute('data-progress-mode')) {
      settings.progressMode = clampInt(+t.dataset.progressMode, 0, 2);
      saveSettings();
      ringLastN = -1;
      updateRingDots();
      renderSettings();
    } else if (t.hasAttribute('data-rhythm')) {
      setRhythmDefault(+t.dataset.rhythm);
      renderSettings();
    } else if (t.hasAttribute('data-focus-delta')) {
      adjustFocusSetting(+t.dataset.focusDelta);
      renderSettings();
    } else if (t.hasAttribute('data-duration-kind')) {
      adjustDurationSetting(t.dataset.durationKind, +t.dataset.durationDelta);
      renderSettings();
    } else if (t.hasAttribute('data-export-data')) {
      exportData();
    } else if (t.hasAttribute('data-toggle-second')) {
      settings.showSecond = !settings.showSecond;
      saveSettings();
      renderSettings();
      updateAlarmLive();
      updateWorldLive();
    } else if (t.hasAttribute('data-clear-records')) {
      showConfirm('确定清空全部专注记录吗？清空后无法恢复。', clearAllRecords, '清空');
    }
  });
}

/* =====================================================================
 * 导航与主循环
 * ===================================================================== */
function writeHash() {
  var h = '#/' + state.section + (state.section === 'clock' ? '/' + state.clockTab : '');
  if (location.hash !== h) {
    try { history.replaceState(null, '', h); } catch (e) { /* 忽略 */ }
  }
}
function applyHash() {
  var raw = (location.hash || '').replace(/^#\/?/, '');
  var parts = raw.split('/');
  var sec = parts[0] || 'flow';
  var tab = parts[1] || 'alarm';
  switchSection(sec, true);
  if (state.section === 'clock') switchClockTab(tab, true);
}
function switchSection(sec, fromHash) {
  if (sec !== 'flow' && sec !== 'clock' && sec !== 'leaf') sec = 'flow';
  if (sec === state.section) { if (!fromHash) writeHash(); return; }
  state.section = sec;
  var secs = document.querySelectorAll('#app .section');
  for (var i = 0; i < secs.length; i++) secs[i].classList.toggle('active', secs[i].id === 'section-' + sec);
  var tabs = document.querySelectorAll('.tab');
  for (var j = 0; j < tabs.length; j++) tabs[j].classList.toggle('active', tabs[j].dataset.section === sec);
  onSectionVisible();
  if (!fromHash) writeHash();
}
function switchClockTab(tab, fromHash) {
  if (tab !== 'alarm' && tab !== 'world' && tab !== 'stopwatch' && tab !== 'timer') tab = 'alarm';
  if (tab === state.clockTab) { if (!fromHash) writeHash(); return; }
  state.clockTab = tab;
  var subs = document.querySelectorAll('.subtab');
  for (var i = 0; i < subs.length; i++) subs[i].classList.toggle('active', subs[i].dataset.clock === tab);
  var panes = document.querySelectorAll('.clock-pane');
  for (var j = 0; j < panes.length; j++) panes[j].classList.toggle('active', panes[j].id === 'pane-' + tab);
  onClockVisible();
  if (!fromHash) writeHash();
}
function onClockVisible() {
  if (state.clockTab === 'alarm') { updateAlarmLive(); }
  else if (state.clockTab === 'world') { updateWorldLive(); }
  else if (state.clockTab === 'stopwatch') { updateSwButtons(); updateStopwatchLive(); }
  else if (state.clockTab === 'timer') { renderTimer(); }
}
function onSectionVisible() {
  if (state.section === 'flow') syncFlowStatic();
  else if (state.section === 'clock') onClockVisible();
  else if (state.section === 'leaf') updateLeaf(new Date(), false);
}

function bindShell() {
  var tabs = document.querySelectorAll('.tab');
  for (var i = 0; i < tabs.length; i++) {
    (function (b) {
      b.addEventListener('click', function () { switchSection(b.dataset.section); });
    })(tabs[i]);
  }
  var subs = document.querySelectorAll('.subtab');
  for (var j = 0; j < subs.length; j++) {
    (function (b) {
      b.addEventListener('click', function () { switchClockTab(b.dataset.clock); });
    })(subs[j]);
  }
  var closes = document.querySelectorAll('[data-close]');
  for (var k = 0; k < closes.length; k++) {
    (function (b) {
      b.addEventListener('click', function () { closeOverlay(b.dataset.close); });
    })(closes[k]);
  }
  ['settingsOverlay', 'analyticsOverlay', 'cityOverlay', 'alarmEditorOverlay'].forEach(function (id) {
    $(id).addEventListener('click', function (e) { if (e.target === $(id)) closeOverlay(id); });
  });
  $('confirmCancel').addEventListener('click', function () {
    closeOverlay('confirmOverlay');
    confirmCb = null;
  });
  $('confirmOk').addEventListener('click', function () {
    closeOverlay('confirmOverlay');
    var cb = confirmCb;
    confirmCb = null;
    if (cb) cb();
  });
  $('analyticsBody').addEventListener('click', function (e) {
    var t = e.target.closest('[data-clear-records]');
    if (t) showConfirm('确定清空全部专注记录吗？清空后无法恢复。', clearAllRecords, '清空');
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === ' ' || e.code === 'Space') {
      // 空格：心流页开始/暂停（输入控件聚焦或有弹层时不拦截）
      if (state.section === 'flow' && !document.querySelector('.overlay:not(.hidden)')) {
        var ae = document.activeElement;
        var tag = ae && ae.tagName ? ae.tagName.toLowerCase() : '';
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && tag !== 'button') {
          e.preventDefault();
          toggleFlow();
          return;
        }
      }
    }
    if (e.key !== 'Escape') return;
    // 响铃弹层与确认框必须走明确的按钮，不响应 Esc
    if (!$('dynOverlay').classList.contains('hidden')) closeDyn();
    ['settingsOverlay', 'analyticsOverlay', 'cityOverlay', 'alarmEditorOverlay'].forEach(function (id) {
      if (!$(id).classList.contains('hidden')) closeOverlay(id);
    });
  });
}

var BASE_TITLE = '随心流 · Flowin';
var lastTitle = '';
function updateTitle() {
  var t = BASE_TITLE;
  if (flow.running) t = flowTimeText() + ' · ' + MODE_NAMES[flow.mode] + ' · 随心流';
  else if (timer.running) t = Fmt.countdown(tmDisplayMs()) + ' · 计时器 · 随心流';
  else if (timer.finished) t = '⏰ 计时结束 · 随心流';
  else if (sw.running) t = Fmt.stopwatch(swNow()) + ' · 秒表 · 随心流';
  if (t !== lastTitle) { lastTitle = t; document.title = t; }
}
var lastSecond = -1;
function onTickSecond(nowMs) {
  var d = new Date(nowMs);
  if (state.section === 'clock' && state.clockTab === 'alarm') updateAlarmLive();
  if (state.section === 'clock' && state.clockTab === 'world') updateWorldLive();
  if (state.section === 'leaf') updateLeaf(d, false);
  if (state.section === 'flow') updateFlowLive();
  checkAlarms(d);
  updateTitle();
}
/* 核心心跳：rAF（前台流畅动画）+ setInterval（后台标签页继续走时/判定闹钟，不再因 rAF 停摆而哑火） */
function heartbeat(nowMs) {
  if (flow.running) tickFlow(nowMs);
  if (state.section === 'flow') updateFlowLive();
  if (state.section === 'clock' && state.clockTab === 'stopwatch' && sw.running) updateStopwatchLive();
  if (timer.running) {
    timer.remainMs = Math.max(0, timer.targetAt - Date.now());
    if (Date.now() >= timer.targetAt) finishTimer();
    else if (state.section === 'clock' && state.clockTab === 'timer') updateTimerLive();
  }
  var sec = Math.floor(nowMs / 1000);
  if (sec !== lastSecond) {
    lastSecond = sec;
    onTickSecond(Date.now());
  }
  updateTitle();
}
function loop(nowMs) {
  heartbeat(nowMs);
  requestAnimationFrame(loop);
}

function init() {
  loadAll();
  applyTheme();
  ensureDynOverlay();
  initFlow();
  initAlarm();
  initWorld();
  initStopwatch();
  initTimer();
  initLeaf();
  initSettings();
  bindShell();
  syncFlowStatic();
  renderSettings();
  applyHash();
  window.addEventListener('hashchange', applyHash);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      lastSecond = -1; // 回前台立刻补一次整秒刷新与闹钟判定
      heartbeat(performance.now());
    }
  });
  setInterval(function () { heartbeat(performance.now()); }, 300);
  requestAnimationFrame(loop);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}