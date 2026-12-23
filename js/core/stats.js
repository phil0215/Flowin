/* 随心流 Flowin · 统计计算层（纯函数，不碰 DOM，方便单测）
 * 输入 records: [{ts, mode, minutes, tag}]，输出分析页 / 首页目标进度所需全部指标。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util, DATA = F.DATA;

  /* 时间参数归一：所有公开统计函数在省略 / 传坏 now 时都按当前时刻计算，
   * 不能出现「scoped 用 Date.now()，函数体却拿 undefined 去 new Date(undefined)」的两套口径。 */
  function normalizeNow(now) {
    if (now == null) return Date.now();
    var n = Number(now);
    return isFinite(n) ? n : Date.now();
  }
  /* 分钟数归一：坏值按 0，字符串按数字解析，避免「0 + '25'」把统计拼成字符串。 */
  function numMinutes(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function startOfDay(ts) {
    var d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  function addDays(ts, n) {
    var d = new Date(ts);
    d.setDate(d.getDate() + n);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  function ymd(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate());
  }
  function parseYmd(key) {
    var p = String(key).split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getTime();
  }
  /* 第十轮（011-H + 011-I 合流，清 O14）：未来时间戳 / 非正时间戳的脏记录（导入脏数据、时钟错乱、手改备份）
   * 不得计入任何统计；口径与鸿蒙端一致：只统计 ts 落在 (0, now] 的记录，now 缺省取 Date.now()。 */
  function scoped(records, now) {
    if (!Array.isArray(records)) return [];
    var hi = normalizeNow(now);
    return records.filter(function (r) {
      if (!r) return false;
      var ts = Number(r.ts);
      return isFinite(ts) && ts > 0 && ts <= hi;
    });
  }
  function dayMap(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var m = {};
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var ts = Number(r.ts);
      var minutes = Number(r.minutes);
      if (!isFinite(ts) || !isFinite(minutes)) continue;
      var k = ymd(ts);
      var o = m[k] || (m[k] = { minutes: 0, count: 0 });
      o.minutes += minutes;
      o.count++;
    }
    return m;
  }

  function totalMinutes(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var sum = 0;
    for (var i = 0; i < records.length; i++) sum += numMinutes(records[i].minutes);
    return sum;
  }
  function todayMinutes(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var k = ymd(now), sum = 0;
    for (var i = 0; i < records.length; i++) {
      var ts = Number(records[i].ts);
      if (ts <= now && ymd(ts) === k) sum += numMinutes(records[i].minutes);
    }
    return sum;
  }
  function weekMinutes(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    // 周一为一周开始；未来时间戳的记录不计入本周（坏时钟/导入脏数据不能提前透支统计）
    var today = startOfDay(now);
    var dow = (new Date(today).getDay() + 6) % 7;
    var mon = addDays(today, -dow);
    var next = addDays(mon, 7);
    var sum = 0;
    for (var i = 0; i < records.length; i++) {
      var ts = Number(records[i].ts);
      if (ts >= mon && ts < next && ts <= now) sum += numMinutes(records[i].minutes);
    }
    return sum;
  }
  function weekCount(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var today = startOfDay(now);
    var dow = (new Date(today).getDay() + 6) % 7;
    var mon = addDays(today, -dow), next = addDays(mon, 7), n = 0;
    for (var i = 0; i < records.length; i++) {
      var ts = Number(records[i].ts);
      if (ts >= mon && ts < next && ts <= now) n++;
    }
    return n;
  }

  /* 连续专注天数：current 截止今天（今天没记录则算到昨天），longest 历史最长 */
  function streak(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var m = dayMap(records, now);
    var today = startOfDay(now);
    var cur = 0;
    var d = m[ymd(today)] ? today : addDays(today, -1);
    while (m[ymd(d)]) { cur++; d = addDays(d, -1); }
    var keys = Object.keys(m).sort().filter(function (k) { return parseYmd(k) <= today; });
    var longest = 0, run = 0, prev = null;
    for (var i = 0; i < keys.length; i++) {
      var dayTs = parseYmd(keys[i]);
      if (prev !== null && Math.round((dayTs - prev) / 86400000) === 1) run++;
      else run = 1;
      if (run > longest) longest = run;
      prev = dayTs;
    }
    if (cur > longest) longest = cur;
    return { current: cur, longest: longest, todayDone: !!m[ymd(today)] };
  }

  /* 近 7 天（旧 → 新） */
  function last7Days(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var m = dayMap(records, now);
    var today = startOfDay(now);
    var out = [];
    for (var i = 6; i >= 0; i--) {
      var ts = addDays(today, -i);
      var k = ymd(ts), o = m[k] || { minutes: 0, count: 0 };
      var d = new Date(ts);
      var wd = '日一二三四五六'.charAt(d.getDay());
      out.push({
        date: k, ts: ts, minutes: o.minutes, count: o.count, isToday: i === 0,
        weekShort: wd, label: i === 0 ? '今天' : '周' + wd, weekday: DATA.weekdays[d.getDay()]
      });
    }
    return out;
  }

  function levelOf(min) {
    if (min <= 0) return 0;
    if (min < 15) return 1;
    if (min < 30) return 2;
    if (min < 60) return 3;
    return 4;
  }

  /* 热力图：行 = 周一..周日，列 = 周，共 weeks 列，最后一天为今天（之后为 future） */
  function heatmap(records, now, weeks) {
    now = normalizeNow(now);
    weeks = weeks || 12;
    records = scoped(records, now);
    var m = dayMap(records, now);
    var today = startOfDay(now);
    var dow = (new Date(today).getDay() + 6) % 7; // 周一=0
    var thisMon = addDays(today, -dow);
    var start = addDays(thisMon, -(weeks - 1) * 7);
    var days = [];
    for (var i = 0; i < weeks * 7; i++) {
      var ts = addDays(start, i), k = ymd(ts);
      var future = ts > today;
      var o = future ? { minutes: 0, count: 0 } : (m[k] || { minutes: 0, count: 0 });
      days.push({ date: k, ts: ts, minutes: o.minutes, count: o.count, future: future, level: future ? -1 : levelOf(o.minutes) });
    }
    return { weeks: weeks, days: days, start: start, end: today };
  }

  /* 6 模式分钟分布（对应鸿蒙端 AnalyticsStore.modeMinutes） */
  function modeMinutes(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var out = [0, 0, 0, 0, 0, 0];
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var mode = Number(r.mode);
      if (isFinite(mode) && Math.floor(mode) === mode && mode >= 0 && mode < 6) out[mode] += numMinutes(r.minutes);
    }
    return out;
  }

  function modeNameOf(mode) {
    return (DATA.modes[mode] && DATA.modes[mode].name) || '专注';
  }
  /* 标签归一：旧版本把休息/睡眠记录也写成「专注」，统计时按模式名回退，与最近记录列保持同一口径 */
  function normalizedTag(r) {
    var mode = Number(r.mode);
    var tag = typeof r.tag === 'string' ? r.tag.trim() : '';
    if (!tag) return mode === 0 ? '专注' : modeNameOf(mode);
    if (mode !== 0 && mode >= 0 && mode < DATA.modes.length && tag === '专注') return modeNameOf(mode);
    return tag;
  }
  function tagMinutes(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var map = {}, out = [];
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var tag = normalizedTag(r);
      if (!map[tag]) { map[tag] = { tag: tag, minutes: 0, count: 0 }; out.push(map[tag]); }
      map[tag].minutes += numMinutes(r.minutes);
      map[tag].count++;
    }
    out.sort(function (a, b) { return b.minutes - a.minutes || b.count - a.count; });
    return out;
  }

  /* 时段分布：深夜 0–5 / 上午 6–11 / 下午 12–17 / 晚间 18–23 */
  function hourBuckets(records, now) {
    now = normalizeNow(now);
    records = scoped(records, now);
    var buckets = [
      { key: 'night', name: '深夜 0–5 时', minutes: 0, count: 0 },
      { key: 'morning', name: '上午 6–11 时', minutes: 0, count: 0 },
      { key: 'afternoon', name: '下午 12–17 时', minutes: 0, count: 0 },
      { key: 'evening', name: '晚间 18–23 时', minutes: 0, count: 0 }
    ];
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var h = new Date(Number(r.ts)).getHours();
      var idx = h < 6 ? 0 : h < 12 ? 1 : h < 18 ? 2 : 3;
      buckets[idx].minutes += numMinutes(r.minutes);
      buckets[idx].count++;
    }
    return buckets;
  }

  function summary(records, now) {
    now = normalizeNow(now);
    // 未来 / 非正时间戳的脏记录在入口统一剔除（与各分项函数的 scoped 同一口径）
    records = scoped(records, now);
    var totalMin = totalMinutes(records, now);
    var mm = modeMinutes(records, now);
    var tags = tagMinutes(records, now);
    var hours = hourBuckets(records, now);
    var busiest = null;
    for (var i = 0; i < hours.length; i++) {
      if (hours[i].minutes > 0 && (!busiest || hours[i].minutes > busiest.minutes)) busiest = hours[i];
    }
    var focusRecords = records.filter(function (r) { return Number(r.mode) === 0; });
    var focusTotal = 0;
    for (var j = 0; j < focusRecords.length; j++) focusTotal += numMinutes(focusRecords[j].minutes);
    return {
      totalMinutes: totalMin,
      count: records.length,
      todayMinutes: todayMinutes(records, now),
      weekMinutes: weekMinutes(records, now),
      weekCount: weekCount(records, now),
      streak: streak(records, now),
      modeMinutes: mm,
      tags: tags,
      hours: hours,
      busiest: busiest,
      avgMinutes: records.length ? Math.round(totalMin / records.length) : 0,
      avgFocus: focusRecords.length ? Math.round(focusTotal / focusRecords.length) : 0,
      days: last7Days(records, now),
      heatmap: heatmap(records, now, 12)
    };
  }

  F.stats = {
    startOfDay: startOfDay, addDays: addDays, ymd: ymd, dayMap: dayMap, scoped: scoped,
    totalMinutes: totalMinutes, todayMinutes: todayMinutes, weekMinutes: weekMinutes,
    streak: streak, last7Days: last7Days, levelOf: levelOf, heatmap: heatmap,
    modeMinutes: modeMinutes, tagMinutes: tagMinutes, hourBuckets: hourBuckets, summary: summary
  };
})(window);