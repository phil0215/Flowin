/* 随心流 Flowin · 图表渲染（纯 HTML 字符串：7 天柱状图 / 84 天热力图 / 分布条） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util;

  function barChart(days) {
    var max = 1;
    for (var i = 0; i < days.length; i++) if (days[i].minutes > max) max = days[i].minutes;
    var html = '<div class="bars" role="img" aria-label="近 7 天专注分钟">';
    for (var j = 0; j < days.length; j++) {
      var d = days[j];
      var h = d.minutes > 0 ? Math.max(8, Math.round(d.minutes / max * 100)) : 2;
      html += '<div class="bar-col' + (d.isToday ? ' today' : '') + '" title="' + U.esc(d.date + ' · ' + d.minutes + ' 分钟') + '">' +
        '<div class="bar-val">' + (d.minutes > 0 ? d.minutes : '') + '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="height:' + h + '%"></div></div>' +
        '<div class="bar-label">' + U.esc(d.label) + '</div></div>';
    }
    return html + '</div>';
  }

  function heatmap(hm) {
    var html = '<div class="heat-wrap">' +
      '<div class="heat-weekdays"><span style="grid-row:1">一</span><span style="grid-row:3">三</span><span style="grid-row:5">五</span><span style="grid-row:7">日</span></div>' +
      '<div class="heat-grid" role="img" aria-label="近 ' + hm.days.length + ' 天专注热力图">';
    for (var i = 0; i < hm.days.length; i++) {
      var d = hm.days[i];
      var cls = d.future ? 'heat-future' : ('heat-lv' + d.level);
      html += '<span class="heat-cell ' + cls + '" data-date="' + d.date + '" title="' + U.esc(d.date + (d.future ? ' · 未到' : ' · ' + d.minutes + ' 分钟')) + '"></span>';
    }
    html += '</div><div class="heat-legend"><span>少</span><i class="heat-cell heat-lv0"></i><i class="heat-cell heat-lv1"></i><i class="heat-cell heat-lv2"></i><i class="heat-cell heat-lv3"></i><i class="heat-cell heat-lv4"></i><span>多</span></div></div>';
    return html;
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