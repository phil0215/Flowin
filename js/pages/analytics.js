/* 随心流 Flowin · 专注分析页（今日/本周/连续/累计 四卡 + 7 天柱状图 + 84 天热力图 + 模式/时段/标签分布 + 最近记录管理 + 小结） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, U = F.util, store = F.store;

  function recWhen(ts, nowMs) {
    var d = new Date(ts);
    var now = new Date(nowMs == null ? Date.now() : nowMs);
    var yearPrefix = d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '-';
    return yearPrefix + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate()) + ' ' + U.pad(d.getHours()) + ':' + U.pad(d.getMinutes());
  }
  function pctOf(min, total) { return total > 0 ? Math.round(min / total * 100) : 0; }

  function buildHtml() {
    var records = store.get('records') || [];
    var s = store.get('settings');
    var now = Date.now();
    var sum = F.stats.summary(records, now);
    var goal = s.dailyGoal || 60;
    var goalPct = Math.min(100, Math.round(sum.todayMinutes / goal * 100));
    var total = sum.totalMinutes || 0;

    var modeItems = DATA.modes.map(function (m, i) {
      var min = sum.modeMinutes[i] || 0, pct = pctOf(min, total);
      return { name: m.name, minutes: min, pct: pct, text: min + ' 分钟 · ' + pct + '%' };
    });
    var hourItems = sum.hours.map(function (h) {
      var pct = pctOf(h.minutes, total);
      return { name: h.name, minutes: h.minutes, pct: pct, text: h.minutes + ' 分钟 · ' + pct + '%' };
    });
    var tagItems = sum.tags.map(function (t) {
      var pct = pctOf(t.minutes, total);
      return { name: t.tag, minutes: t.minutes, pct: pct, text: t.minutes + ' 分钟 · ' + t.count + ' 次 · ' + pct + '%' };
    });

    // 最近记录也必须过滤未来时间戳（与统计口径一致），否则脏数据会霸占第一屏并显示未来日期；
    // data-i 保留原始数组下标，删除时定位仍准确。validCount 统计全部过去记录，超过 20 条时明确告知截断与清空范围。
    var recent = [], validCount = 0;
    for (var ri = 0; ri < records.length; ri++) {
      var rr = records[ri];
      if (!rr || !isFinite(rr.ts) || rr.ts > now) continue;
      validCount++;
      if (recent.length < 20) recent.push({ r: rr, i: ri });
    }
    var recHtml = '';
    if (!recent.length) {
      recHtml = '<div class="empty-state small"><p class="empty-hint">还没有心流记录，去心流页开始第一次吧</p></div>';
    } else {
      var limitHint = validCount > recent.length
        ? '<p class="rec-limit-hint">共 ' + validCount + ' 条记录，这里只显示最近 ' + recent.length + ' 条；「清空全部」会删除全部 ' + validCount + ' 条。</p>' : '';
      recHtml = limitHint + '<div class="rec-list">' + recent.map(function (item) {
        var r = item.r;
        var m = DATA.modes[r.mode] || DATA.modes[0];
        var delLabel = '删除 ' + recWhen(r.ts, now) + ' ' + m.name + ' ' + r.minutes + ' 分钟记录';
        return '<div class="rec-row">' +
          '<span class="rec-when">' + recWhen(r.ts, now) + '</span>' +
          '<span class="rec-mode">' + U.esc(m.name) + '</span>' +
          '<span class="rec-min">' + r.minutes + ' 分钟</span>' +
          '<span class="rec-tag">' + U.esc(r.mode === 0 ? (r.tag || '专注') : (r.tag && r.tag !== '专注' ? r.tag : m.name)) + '</span>' +
          '<button type="button" class="icon-btn rec-del" data-i="' + item.i + '" aria-label="' + U.esc(delLabel) + '">✕</button>' +
        '</div>';
      }).join('') + '</div>';
    }

    var busyText = sum.busiest ? sum.busiest.name : '暂无';
    var insight = sum.count > 0
      ? '累计完成 ' + sum.count + ' 次心流，共 ' + sum.totalMinutes + ' 分钟；平均每次 ' + sum.avgMinutes + ' 分钟，最常心流时段：' + busyText + '；当前连续 ' + sum.streak.current + ' 天，历史最长 ' + sum.streak.longest + ' 天。'
      : '还没有记录。完成一次计时型心流（专注 / 休息 / 睡眠）后，这里会自动生成统计。';

    return '' +
      '<div class="page-head"><h1 class="page-title" tabindex="-1">专注分析</h1></div>' +
      '<div class="stat-grid">' +
        '<div class="card stat-card">' +
          '<div class="stat-label">今日心流</div>' +
          '<div class="stat-num"><b>' + sum.todayMinutes + '</b> 分钟</div>' +
          '<div class="goal-line small"><div class="goal-bar"><i style="width:' + goalPct + '%"></i></div><span>目标 ' + goal + ' 分钟 · ' + goalPct + '%</span></div>' +
        '</div>' +
        '<div class="card stat-card"><div class="stat-label">本周心流</div><div class="stat-num"><b>' + sum.weekMinutes + '</b> 分钟</div><div class="stat-sub">本周 ' + sum.weekCount + ' 次</div></div>' +
        '<div class="card stat-card"><div class="stat-label">连续天数</div><div class="stat-num"><b>' + sum.streak.current + '</b> 天</div><div class="stat-sub">最长 ' + sum.streak.longest + ' 天</div></div>' +
        '<div class="card stat-card"><div class="stat-label">累计</div><div class="stat-num"><b>' + sum.count + '</b> 次</div><div class="stat-sub">共 ' + sum.totalMinutes + ' 分钟 · 平均 ' + sum.avgMinutes + ' 分钟</div></div>' +
      '</div>' +
      '<div class="stat-two analytics-trends">' +
        '<div class="card"><h2 class="section-title">近 7 天</h2>' + F.charts.barChart(sum.days) + '</div>' +
        '<div class="card"><h2 class="section-title">近 84 天</h2>' + F.charts.heatmap(sum.heatmap) + '</div>' +
      '</div>' +
      '<div class="stat-two">' +
        '<div class="card"><h2 class="section-title">模式分布</h2>' + F.charts.distBars(modeItems, 'fill-focus') + '</div>' +
        '<div class="card"><h2 class="section-title">时段分布</h2>' + F.charts.distBars(hourItems, 'fill-hour') + '</div>' +
      '</div>' +
      '<div class="card"><h2 class="section-title">标签分布</h2>' + F.charts.distBars(tagItems, 'fill-tag') + '</div>' +
      '<div class="card"><h2 class="section-title">小结</h2><p class="insight-text">' + U.esc(insight) + '</p></div>' +
      '<div class="card">' +
        '<div class="section-bar"><h2 class="section-title">最近记录</h2>' +
          (recent.length ? '<button type="button" id="btnClearRecords" class="btn danger-text sm">清空全部</button>' : '') +
        '</div>' + recHtml +
      '</div>';
  }

  function mount(el, ctx) {
    var unsubs = [];
    var cleared = false;
    var recPending = false;

    function render() { el.innerHTML = buildHtml(); }
    function recordCount() { return (store.get('records') || []).length; }

    function focusAfterRender(target) {
      if (target && target.focus) { try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) {} } }
    }
    function focusRecordsContext(prevPos) {
      var rows = U.$$('.rec-del', el);
      if (rows.length) {
        focusAfterRender(rows[Math.min(Math.max(prevPos, 0), rows.length - 1)]);
        return;
      }
      focusAfterRender(el.querySelector('.page-title'));
    }

    function onClick(e) {
      var t = e.target;
      if (!t.closest) return;
      var del = t.closest('.rec-del');
      if (del) {
        var idx = Number(del.getAttribute('data-i'));
        var target = (store.get('records') || [])[idx];
        if (!target || recPending) return;
        var prevPos = U.$$('.rec-del', el).indexOf(del);
        recPending = true;
        F.ui.confirm({
          title: '删除这条记录',
          body: '将删除 ' + recWhen(target.ts, Date.now()) + ' 的「' + (DATA.modes[target.mode] || DATA.modes[0]).name + ' · ' + target.minutes + ' 分钟」，统计数据会同步更新，且无法恢复。',
          okText: '删除', danger: true
        }).then(function (ok) {
          recPending = false;
          if (!ok) return;
          var removed = false;
          store.update('records', function (list) {
            return (list || []).filter(function (r) {
              if (!removed && r.ts === target.ts && r.mode === target.mode && r.minutes === target.minutes && r.tag === target.tag) {
                removed = true; return false;
              }
              return true;
            });
          });
          F.ui.toast('已删除该条记录');
          // store 订阅已同步重绘列表，旧删除按钮失效：焦点接回同位置记录，删空则落到页标题
          focusRecordsContext(prevPos);
        });
        return;
      }
      if (t.closest('#btnClearRecords')) {
        if (cleared) return;
        cleared = true;
        F.ui.confirm({ title: '清空全部心流记录', body: '删除后无法恢复，所有心流统计都会归零。', okText: '清空', danger: true })
          .then(function (ok) {
            cleared = false;
            if (!ok) return;
            store.set('records', []);
            F.ui.toast('已清空心流记录');
            // 清空后按钮已随列表消失，焦点落到可聚焦页标题而不是 body
            focusAfterRender(el.querySelector('.page-title'));
          });
      }
    }

    el.addEventListener('click', onClick);
    unsubs.push(store.subscribe('records', render));
    unsubs.push(store.subscribe('settings', render));
    render();

    // 跨午夜自动刷新：统计页整夜挂在平板上，过了 0 点「今日 / 本周 / 近 7 天 / 热力图」必须切到新的一天；
    // 隐藏标签页/设备休眠时 15 秒定时器会被浏览器节流甚至冻结，回前台瞬间必须立刻校验并重算，不能继续显示昨天
    var lastDay = U.fmt.ymd(new Date(Date.now()));
    function checkDay() {
      var k = U.fmt.ymd(new Date(Date.now()));
      if (k !== lastDay) { lastDay = k; render(); }
    }
    function onVisible() {
      try { if (global.document && global.document.visibilityState === 'hidden') return; } catch (e) {}
      checkDay();
    }
    var dayTimer = setInterval(checkDay, 15000);
    if (global.document && global.document.addEventListener) global.document.addEventListener('visibilitychange', onVisible);
    if (global.addEventListener) {
      global.addEventListener('focus', onVisible);
      global.addEventListener('pageshow', onVisible);
    }

    return function cleanup() {
      clearInterval(dayTimer);
      if (global.document && global.document.removeEventListener) global.document.removeEventListener('visibilitychange', onVisible);
      if (global.removeEventListener) {
        global.removeEventListener('focus', onVisible);
        global.removeEventListener('pageshow', onVisible);
      }
      el.removeEventListener('click', onClick);
      unsubs.forEach(function (fn) { try { fn(); } catch (e) {} });
    };
  }

  F.pages = F.pages || {};
  F.pages.analytics = { mount: mount, _buildHtml: buildHtml };
})(window);