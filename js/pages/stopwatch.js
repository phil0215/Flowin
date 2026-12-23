/* 随心流 Flowin · 秒表（mm:ss.cs / 计次 / 最快最慢标记 / Space 快捷键；运行态跨页面保留） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util;
  var raf = (global.requestAnimationFrame || function (cb) { return setTimeout(function () { cb(Date.now()); }, 100); }).bind(global);
  var caf = (global.cancelAnimationFrame || clearTimeout).bind(global);

  var sw = { running: false, startedAt: 0, elapsedMs: 0, laps: [], lapStart: 0 };
  var view = null;
  var MAX_LAPS = 200;

  /* 会话持久化（刷新/重开浏览器不丢）：键 flowin.v2.swSession；running 用绝对 startedAt，刷新后按真实时间继续走 */
  var SW_KEY = 'swSession';
  var MAX_SAVED_MS = 999 * 3600 * 1000; // 存档上限约 41 天：坏 JSON 的 1e308 不能把秒表撑成不可读天文数字
  var lastSaveAt = 0;
  var restored = false;

  function saveSession(force) {
    if (!F.storage) return;
    // 平行第十一轮：未恢复过不得把默认空态写回 swSession，避免在别的页面切后台时冲掉运行中的秒表
    if (!restored) return;
    var now = Date.now();
    if (!force && now - lastSaveAt < 1000) return;
    lastSaveAt = now;
    F.storage.set(SW_KEY, {
      running: sw.running, startedAt: sw.startedAt, elapsedMs: sw.elapsedMs,
      laps: sw.laps, lapStart: sw.lapStart, savedAt: now
    });
  }

  function restoreSession() {
    if (restored) return;
    restored = true;
    if (!F.storage) return;
    var s = F.storage.get(SW_KEY, null);
    if (!s || typeof s !== 'object') return;
    var now = Date.now();
    var elapsedSaved = Number(s.elapsedMs);
    sw.elapsedMs = (isFinite(elapsedSaved) && elapsedSaved >= 0) ? Math.min(elapsedSaved, MAX_SAVED_MS) : 0;
    sw.running = s.running === true;
    var startedAt = Number(s.startedAt);
    sw.startedAt = 0;
    if (sw.running) {
      if (isFinite(startedAt) && startedAt > 0) {
        // 系统时钟回拨/存档里 startedAt 跑到未来：夹到当前时刻，秒表继续走而不是被冻住，
        // 更不能因为 startedAt 非法就把运行中的秒表悄悄降级成暂停态。
        sw.startedAt = startedAt > now ? now : startedAt;
      } else {
        sw.startedAt = now;
      }
    }
    var lapStart = Number(s.lapStart);
    sw.lapStart = (isFinite(lapStart) && lapStart >= 0) ? Math.min(lapStart, MAX_SAVED_MS) : 0;
    var laps = [];
    if (Array.isArray(s.laps)) {
      s.laps.slice(0, 200).forEach(function (l) {
        if (!l || typeof l !== 'object') return;
        var lapMs = Number(l.lapMs), totalMs = Number(l.totalMs);
        if (!isFinite(lapMs) || !isFinite(totalMs) || lapMs < 0 || totalMs < 0) return;
        laps.push({ n: laps.length + 1, lapMs: Math.min(lapMs, MAX_SAVED_MS), totalMs: Math.min(totalMs, MAX_SAVED_MS) });
      });
    }
    sw.laps = laps;
  }

  function elapsed(now) {
    now = now || Date.now();
    var v = sw.running ? sw.elapsedMs + Math.max(0, now - sw.startedAt) : sw.elapsedMs;
    return isFinite(v) && v > 0 ? Math.min(v, MAX_SAVED_MS) : 0;
  }

  function toggle() {
    if (sw.running) {
      sw.elapsedMs = elapsed();
      sw.running = false;
      sw.startedAt = 0;
    } else {
      sw.startedAt = Date.now();
      sw.running = true;
    }
    saveSession(true);
    syncButtons();
  }
  function lap() {
    if (!sw.running) return;
    if (sw.laps.length >= MAX_LAPS) {
      F.ui.toast('计次已达上限 ' + MAX_LAPS + ' 次', { type: 'warn' });
      return;
    }
    var total = elapsed();
    sw.laps.push({ n: sw.laps.length + 1, lapMs: Math.max(0, total - sw.lapStart), totalMs: total });
    sw.lapStart = total;
    renderLaps();
    syncButtons();
    saveSession(true);
  }
  function reset() {
    sw.running = false;
    sw.startedAt = 0;
    sw.elapsedMs = 0;
    sw.laps = [];
    sw.lapStart = 0;
    saveSession(true);
    if (view && view.mounted) {
      view.el.querySelector('#swTime').textContent = U.fmt.stopwatch(0);
      renderLaps();
      syncButtons();
    }
  }
  function requestReset() {
    if (!sw.running && sw.elapsedMs === 0 && sw.laps.length === 0) return;
    F.ui.confirm({
      title: '重置秒表',
      body: '将清空已计时时长和全部计次，无法恢复。',
      okText: '重置', danger: true
    }).then(function (ok) {
      if (!ok) return;
      reset();
      // 重置后「重置」按钮随即禁用，焦点交给稳定的开始/继续按钮，不留在禁用控件上
      var t = view && view.mounted ? q('swToggle') : null;
      if (t && t.focus) { try { t.focus({ preventScroll: true }); } catch (e) { try { t.focus(); } catch (e2) {} } }
    });
  }
  /* 清空全部数据 / 导入备份后：复位运行态，不把旧会话写回存储 */
  function resetForDataReset() {
    sw.running = false;
    sw.startedAt = 0;
    sw.elapsedMs = 0;
    sw.laps = [];
    sw.lapStart = 0;
    lastSaveAt = 0;
    if (view && view.mounted) {
      view.el.querySelector('#swTime').textContent = U.fmt.stopwatch(0);
      renderLaps();
      syncButtons();
    }
  }
  function lapsText() {
    var lines = [];
    for (var i = 0; i < sw.laps.length; i++) {
      var l = sw.laps[i];
      lines.push('计次 ' + l.n + '  单段 ' + U.fmt.stopwatch(l.lapMs) + '  总计 ' + U.fmt.stopwatch(l.totalMs));
    }
    return lines.join('\n');
  }
  function copyLaps() {
    if (!sw.laps.length) return;
    U.copyText(lapsText()).then(function (ok) {
      F.ui.toast(ok ? '已复制 ' + sw.laps.length + ' 条计次' : '复制失败，请手动选择计次文本', { type: ok ? 'ok' : 'warn' });
    });
  }

  function q(id) { return view.el.querySelector('#' + id); }

  function syncButtons() {
    if (!view || !view.mounted) return;
    var t = q('swToggle'), l = q('swLap'), r = q('swReset');
    t.textContent = sw.running ? '暂停' : (sw.elapsedMs > 0 ? '继续' : '开始');
    l.disabled = !sw.running || sw.laps.length >= MAX_LAPS;
    r.disabled = !sw.running && sw.elapsedMs === 0 && sw.laps.length === 0;
    q('swLapCount').textContent = sw.laps.length ? '共 ' + sw.laps.length + ' 次' : '';
    var cp = q('swCopyLaps');
    if (cp) cp.disabled = !sw.laps.length;
  }

  function renderLaps() {
    if (!view || !view.mounted) return;
    var host = q('swLaps');
    if (!sw.laps.length) { host.innerHTML = '<p class="empty-hint">点「计次」记录分段</p>'; return; }
    var minMs = Infinity, maxMs = -Infinity;
    sw.laps.forEach(function (l) { if (l.lapMs < minMs) minMs = l.lapMs; if (l.lapMs > maxMs) maxMs = l.lapMs; });
    var many = sw.laps.length >= 2 && maxMs > minMs;
    var html = '';
    for (var i = sw.laps.length - 1; i >= 0; i--) {
      var l = sw.laps[i];
      var badge = '';
      if (many && l.lapMs === minMs) badge = '<em class="lap-badge best">最快</em>';
      else if (many && l.lapMs === maxMs) badge = '<em class="lap-badge worst">最慢</em>';
      html += '<div class="lap-row"><span class="lap-n">计次 ' + l.n + '</span>' +
        '<span class="lap-seg">单段 ' + U.fmt.stopwatch(l.lapMs) + badge + '</span>' +
        '<span class="lap-total">总计 ' + U.fmt.stopwatch(l.totalMs) + '</span></div>';
    }
    host.innerHTML = html;
  }

  function mount(el, ctx) {
    restoreSession();
    el.innerHTML =
      '<div class="sw-layout">' +
        '<section class="card stopwatch-card">' +
          '<div id="swTime" class="stopwatch-time" role="timer" aria-live="off" aria-label="秒表用时">' + U.fmt.stopwatch(elapsed()) + '</div>' +
          '<div class="stopwatch-actions">' +
            '<button type="button" id="swToggle" class="btn primary lg">开始</button>' +
            '<button type="button" id="swLap" class="btn ghost lg" disabled>计次</button>' +
            '<button type="button" id="swReset" class="btn ghost lg" disabled>重置</button>' +
          '</div>' +
        '</section>' +
        '<div class="sw-side">' +
          '<div class="section-bar"><h2 class="section-title">计次</h2><span class="lap-head-right"><span id="swLapCount" class="section-meta" aria-live="polite" aria-atomic="true"></span><button type="button" id="swCopyLaps" class="link-btn" aria-label="复制全部计次" disabled>复制</button></span></div>' +
          '<div id="swLaps" class="lap-list"></div>' +
        '</div>' +
      '</div>';

    view = { el: el, mounted: true, raf: 0 };
    q('swToggle').addEventListener('click', toggle);
    q('swLap').addEventListener('click', function () {
      lap();
      // 第 200 次计次后「计次」按钮变为禁用，焦点交给开始/暂停按钮
      var l = q('swLap');
      if (l && l.disabled) {
        var t = q('swToggle');
        if (t && t.focus) { try { t.focus({ preventScroll: true }); } catch (e) { try { t.focus(); } catch (e2) {} } }
      }
    });
    q('swReset').addEventListener('click', requestReset);
    q('swCopyLaps').addEventListener('click', copyLaps);
    var unKey = F.keys.page('Space', function () { toggle(); return true; });
    syncButtons();
    renderLaps();

    function frame() {
      if (!view || !view.mounted) return;
      var t = q('swTime');
      var text = U.fmt.stopwatch(elapsed());
      if (t && t.textContent !== text) t.textContent = text;
      if (sw.running) saveSession(false);
      view.raf = raf(frame);
    }
    view.raf = raf(frame);

    return function cleanup() {
      if (!view) return;
      view.mounted = false;
      try { caf(view.raf); } catch (e) {}
      try { unKey(); } catch (e) {}
      saveSession(true);
      view = null;
    };
  }

  F.pages = F.pages || {};
  F.pages.stopwatch = {
    mount: mount, _state: sw, _elapsed: elapsed, _toggle: toggle, _lap: lap, _reset: reset,
    resetForDataReset: resetForDataReset, _requestReset: requestReset, _lapsText: lapsText,
    _maxLaps: MAX_LAPS, _saveSession: saveSession, _restoreSession: restoreSession
  };
})(window);