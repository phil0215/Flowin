/* 随心流 Flowin · 图表渲染（纯 HTML 字符串：7 天柱状图 / 84 天热力图 / 分布条） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util;

  function barChart(days) {
    var max = 1;
    for (var i = 0; i < days.length; i++) if (days[i].minutes > max) max = days[i].minutes;
    var descParts = [];
    for (var di = 0; di < days.length; di++) descParts.push((days[di].label || days[di].date) + ' ' + days[di].minutes + ' 分钟');
    var html = '<div class="bars" role="img" aria-label="近 7 天心流分钟" aria-describedby="barDesc">';
    for (var j = 0; j < days.length; j++) {
      var d = days[j];
      var h = d.minutes > 0 ? Math.max(8, Math.round(d.minutes / max * 100)) : 0;
      html += '<div class="bar-col' + (d.isToday ? ' today' : '') + '" title="' + U.esc(d.date + ' · ' + d.minutes + ' 分钟') + '">' +
        '<div class="bar-val">' + d.minutes + '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="height:' + h + '%"></div></div>' +
        '<div class="bar-label">' + U.esc(d.label) + '</div></div>';
    }
    return html + '</div><p class="sr-only" id="barDesc">' + U.esc('近 7 天心流分钟：' + descParts.join('；') + '。') + '</p>';
  }

  function heatmap(hm) {
    var activeDays = 0, totalMin = 0, recentMin = 0;
    var days = hm.days || [];
    for (var si = 0; si < days.length; si++) {
      var sd = days[si];
      if (!sd.future && sd.minutes > 0) { activeDays++; totalMin += sd.minutes; }
      if (!sd.future && si >= days.length - 7) recentMin += sd.minutes;
    }
    var desc = '近 ' + days.length + ' 天心流热力图：共 ' + activeDays + ' 天有记录，累计 ' + totalMin + ' 分钟；最近 7 天 ' + recentMin + ' 分钟。';
    var html = '<div class="heat-wrap">' +
      '<div class="heat-weekdays"><span style="grid-row:1">一</span><span style="grid-row:3">三</span><span style="grid-row:5">五</span><span style="grid-row:7">日</span></div>' +
      '<div class="heat-grid" role="img" aria-label="近 ' + hm.days.length + ' 天心流热力图" aria-describedby="heatDesc">';
    for (var i = 0; i < hm.days.length; i++) {
      var d = hm.days[i];
      var cls = d.future ? 'heat-future' : ('heat-lv' + d.level);
      html += '<span class="heat-cell ' + cls + '" data-date="' + d.date + '" title="' + U.esc(d.date + (d.future ? ' · 未到' : ' · ' + d.minutes + ' 分钟')) + '"></span>';
    }
    html += '</div><div class="heat-legend"><span>少</span><i class="heat-cell heat-lv0"></i><i class="heat-cell heat-lv1"></i><i class="heat-cell heat-lv2"></i><i class="heat-cell heat-lv3"></i><i class="heat-cell heat-lv4"></i><span>多</span></div></div>';
    return html + '<p class="sr-only" id="heatDesc">' + U.esc(desc) + '</p>';
  }

  /* items: [{name, pct, text}] */
  function distBars(items, colorClass) {
    if (!items || !items.length) return '<p class="empty-hint">暂无数据</p>';
    var html = '<div class="dist-list">';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var pct = Math.max(0, Math.min(100, Number(it.pct) || 0));
      html += '<div class="dist-row"><span class="dist-name">' + U.esc(it.name) + '</span>' +
        '<span class="dist-bar"><i class="dist-fill ' + (colorClass || '') + '" style="width:' + pct + '%"></i></span>' +
        '<span class="dist-val">' + U.esc(it.text != null ? it.text : (it.minutes + ' 分钟')) + '</span></div>';
    }
    return html + '</div>';
  }

  F.charts = { barChart: barChart, heatmap: heatmap, distBars: distBars };
})(window);