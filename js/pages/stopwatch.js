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
  var UNDO_MS = 8000;
  var resetUndo = null;
  var undoTimer = 0;

  /* 会话持久化（刷新/重开浏览器不丢）：键 flowin.v2.swSession；running 用绝对 startedAt，刷新后按真实时间继续走 */
  var SW_KEY = 'swSession';
  var MAX_SAVED_MS = 999 * 3600 * 1000; // 存档上限约 41 天：坏 JSON 的 1e308 不能把秒表撑成不可读天文数字
  var lastSaveAt = 0;
  var restored = false;
  // 清空全部数据 / 导入备份后置真：在用户下一次真实操作前，pagehide/cleanup 不得把空秒表写回存储
  var dataResetGuard = false;
  // 最近一次已同步的磁盘快照签名：pullLatest 只应用「磁盘确实被另一页改过」的快照，避免浪费写入或无谓重建
  var lastKnownSig = '';

  function snapSig(s) {
    if (!s || typeof s !== 'object') return '';
    var laps = Array.isArray(s.laps) ? s.laps.map(function (l) { return (l && l.lapMs) + ':' + (l && l.totalMs); }).join(',') : '';
    return [s.savedAt, s.running ? '1' : '0', s.startedAt, s.elapsedMs, s.lapStart, Array.isArray(s.laps) ? s.laps.length : 0, laps].join('|');
  }

  function saveSession(force) {
    if (!F.storage) return;
    if (dataResetGuard) return;
    // 平行第十一轮：未恢复过不得把默认空态写回 swSession，避免在别的页面切后台时冲掉运行中的秒表
    if (!restored) return;
    var now = Date.now();
    if (!force && now - lastSaveAt < 1000) return;
    lastSaveAt = now;
    var snap = {
      running: sw.running, startedAt: sw.startedAt, elapsedMs: sw.elapsedMs,
      laps: sw.laps, lapStart: sw.lapStart, savedAt: now
    };
    F.storage.set(SW_KEY, snap);
    lastKnownSig = snapSig(snap);
  }

  /* 把一份存档快照校验后应用到内存：restoreSession、跨标签页 storage 同步、操作前刷新都走这里，口径一致 */
  function applySnapshot(s, force) {
    if (!s || typeof s !== 'object') return false;
    var sig = snapSig(s);
    if (!force && sig && sig === lastKnownSig) return false;
    clearUndo();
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
    lastKnownSig = sig;
    return true;
  }

  function restoreSession() {
    if (restored) return;
    restored = true;
    if (!F.storage) return;
    applySnapshot(F.storage.get(SW_KEY, null), true);
  }

  /* 多标签页：每次改秒表前先取磁盘最新快照；只有磁盘确实被另一页改过（签名变化）才覆盖本地，
   * 读取-改-写避免旧标签页用过期内存覆盖另一页刚记的计次/暂停态 */
  function pullLatest() {
    if (!F.storage) return false;
    var disk = F.storage.get(SW_KEY, null);
    if (!disk || typeof disk !== 'object') {
      // 未收到 storage 事件时发现磁盘会话已被外部清空：本页立刻复位并上锁，
      // 避免下一次计次/暂停把过期内存状态写回存储复活秒表。
      if (lastKnownSig) { resetForDataReset(); return true; }
      return false;
    }
    return applySnapshot(disk, false);
  }

  /* 关页/切后台兜底落盘：先吸收另一页更新的快照再写；磁盘键已被删（另一页清空/导入）则不复活旧秒表 */
  function flushSession() {
    if (!F.storage || dataResetGuard || !restored) return;
    var disk = F.storage.get(SW_KEY, null);
    if (disk && typeof disk === 'object') {
      applySnapshot(disk, false); // 磁盘确实被另一页改过才覆盖，避免抹掉本页刚做的操作
    } else if (lastKnownSig) {
      resetForDataReset();
      return;
    }
    saveSession(true);
  }

  function refreshView() {
    if (!view || !view.mounted) return;
    var t = view.el.querySelector('#swTime');
    if (t) {
      var text = U.fmt.stopwatch(elapsed());
      if (t.textContent !== text) t.textContent = text;
    }
    renderLaps();
    syncButtons();
  }

  function onSwStorage(e) {
    if (!e || !F.storage) return;
    try { if (e.storageArea && global.localStorage && e.storageArea !== global.localStorage) return; } catch (err) {}
    var prefix = F.storage.prefix || 'flowin.v2.';
    if (e.key === null) { resetForDataReset(); return; }
    if (typeof e.key !== 'string' || e.key.indexOf(prefix) !== 0) return;
    if (e.key.slice(prefix.length) !== SW_KEY) return;
    var s = F.storage.get(SW_KEY, null);
    // 另一标签页「清空全部数据 / 导入备份」删掉了会话键：本页必须复位，且不能再用旧内存把它写回去
    if (!s || typeof s !== 'object') { resetForDataReset(); return; }
    if (applySnapshot(s, true)) refreshView();
  }
  if (global.addEventListener) global.addEventListener('storage', onSwStorage);

  function elapsed(now) {
    now = now || Date.now();
    var v = sw.running ? sw.elapsedMs + Math.max(0, now - sw.startedAt) : sw.elapsedMs;
    return isFinite(v) && v > 0 ? Math.min(v, MAX_SAVED_MS) : 0;
  }

  function toggle() {
    pullLatest();
    clearUndo();
    dataResetGuard = false;
    if (sw.running) {
      sw.elapsedMs = elapsed();
      sw.running = false;
      sw.startedAt = 0;
    } else {
      sw.startedAt = Date.now();
      sw.running = true;
    }
    saveSession(true);
    refreshView();
  }
  function lap() {
    if (pullLatest()) refreshView();
    if (!sw.running) return;
    clearUndo();
    dataResetGuard = false;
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
  function clearUndo() {
    if (undoTimer) { clearTimeout(undoTimer); undoTimer = 0; }
    resetUndo = null;
    var u = view && view.mounted ? q('swUndoReset') : null;
    if (u) { u.hidden = true; u.disabled = true; }
  }
  function offerUndo(snap) {
    clearUndo();
    if (!snap) return;
    resetUndo = snap;
    var u = view && view.mounted ? q('swUndoReset') : null;
    if (u) { u.hidden = false; u.disabled = false; }
    undoTimer = setTimeout(function () {
      undoTimer = 0;
      var hadFocus = !!(u && global.document && global.document.activeElement === u);
      resetUndo = null;
      if (u) { u.hidden = true; u.disabled = true; }
      // 撤销窗口到期时焦点若还停在「撤销」上，交给稳定的开始/继续按钮，不能掉回 body
      if (hadFocus) {
        var t = view && view.mounted ? q('swToggle') : null;
        if (t && t.focus) { try { t.focus({ preventScroll: true }); } catch (e) { try { t.focus(); } catch (e2) {} } }
      }
    }, UNDO_MS);
  }
  function performReset(enableUndo) {
    var snap = null;
    if (enableUndo && restored && !dataResetGuard) {
      var now = Date.now();
      snap = {
        elapsedMs: elapsed(now),
        laps: sw.laps.map(function (l) { return { n: l.n, lapMs: l.lapMs, totalMs: l.totalMs }; }),
        lapStart: sw.lapStart
      };
    }
    clearUndo();
    dataResetGuard = false;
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
    if (snap) {
      offerUndo(snap);
      F.ui.toast('已重置，8 秒内可点「撤销」恢复', { type: 'ok', duration: 3600 });
    }
  }
  function reset() { performReset(false); }
  function undoReset() {
    if (!resetUndo) return;
    // 点撤销前先取磁盘最新快照：若另一页在撤销窗口内改了秒表（或清空了数据），
    // applySnapshot / resetForDataReset 会让 resetUndo 失效或置起守卫，此时不覆盖对方的新状态。
    if (pullLatest()) refreshView();
    if (!resetUndo || dataResetGuard) return;
    var snap = resetUndo;
    clearUndo();
    dataResetGuard = false;
    sw.running = false;
    sw.startedAt = 0;
    sw.elapsedMs = snap.elapsedMs;
    sw.laps = snap.laps.map(function (l) { return { n: l.n, lapMs: l.lapMs, totalMs: l.totalMs }; });
    sw.lapStart = snap.lapStart;
    saveSession(true);
    refreshView();
    F.ui.toast('已撤销重置（已恢复为暂停，可继续计时）', { type: 'ok' });
    // 「撤销」已隐藏：焦点交给重新可用的「重置」或稳定的「开始/继续」
    var r = view && view.mounted ? q('swReset') : null;
    var t = r && !r.disabled ? r : (view && view.mounted ? q('swToggle') : null);
    if (t && t.focus) { try { t.focus({ preventScroll: true }); } catch (e) { try { t.focus(); } catch (e2) {} } }
  }
  function requestReset() {
    if (pullLatest()) refreshView();
    if (!sw.running && sw.elapsedMs === 0 && sw.laps.length === 0) return;
    F.ui.confirm({
      title: '重置秒表',
      body: '将清空已计时时长和全部计次，8 秒内可撤销。',
      okText: '重置', danger: true
    }).then(function (ok) {
      if (!ok) return;
      // 确认框打开期间另一页可能改了秒表或清空了数据：先吸收最新磁盘，再决定能否重置；
      // 数据已被清空时 dataResetGuard=true，这里直接退出，绝不把空会话写回复活存储。
      if (pullLatest()) refreshView();
      if (dataResetGuard) return;
      performReset(true);
      // 重置后「重置」按钮随机禁用，焦点交给稳定的开始/继续按钮，不留在禁用控件上
      var t = view && view.mounted ? q('swToggle') : null;
      if (t && t.focus) { try { t.focus({ preventScroll: true }); } catch (e) { try { t.focus(); } catch (e2) {} } }
    });
  }
  /* 清空全部数据 / 导入备份后：复位运行态，不把旧会话写回存储 */
  function resetForDataReset() {
    clearUndo();
    dataResetGuard = true;
    sw.running = false;
    sw.startedAt = 0;
    sw.elapsedMs = 0;
    sw.laps = [];
    sw.lapStart = 0;
    lastSaveAt = 0;
    lastKnownSig = '';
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
  function lapsExportText() {
    var nowMs = Date.now();
    var d = new Date(nowMs);
    var lines = [
      '随心流 Flowin · 秒表计次',
      '导出时间：' + d.getFullYear() + '-' + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate()) + ' ' + U.pad(d.getHours()) + ':' + U.pad(d.getMinutes()) + ':' + U.pad(d.getSeconds()),
      '已计时长：' + U.fmt.stopwatch(elapsed(nowMs)),
      '计次数量：' + sw.laps.length + ' 条',
      ''
    ];
    for (var i = 0; i < sw.laps.length; i++) {
      var l = sw.laps[i];
      lines.push('计次 ' + l.n + '\t单段 ' + U.fmt.stopwatch(l.lapMs) + '\t总计 ' + U.fmt.stopwatch(l.totalMs));
    }
    return lines.join('\r\n') + '\r\n';
  }
  function copyLaps() {
    if (pullLatest()) refreshView();
    if (!sw.laps.length) return;
    U.copyText(lapsText()).then(function (ok) {
      F.ui.toast(ok ? '已复制 ' + sw.laps.length + ' 条计次' : '复制失败，请手动选择计次文本', { type: ok ? 'ok' : 'warn' });
    });
  }
  function exportLaps() {
    if (pullLatest()) refreshView();
    if (!sw.laps.length) return;
    var d = new Date(Date.now());
    var stamp = '' + d.getFullYear() + U.pad(d.getMonth() + 1) + U.pad(d.getDate()) + '-' + U.pad(d.getHours()) + U.pad(d.getMinutes()) + U.pad(d.getSeconds());
    var ok = U.download('flowin-stopwatch-' + stamp + '.txt', lapsExportText(), 'text/plain;charset=utf-8');
    if (ok) {
      F.ui.toast('已导出 ' + sw.laps.length + ' 条计次', { type: 'ok' });
      return;
    }
    U.copyText(lapsText()).then(function (copied) {
      F.ui.toast(copied ? '当前环境不支持下载，已复制计次文本' : '导出失败，请手动选择计次文本', { type: copied ? 'ok' : 'warn' });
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
    var ex = q('swExportLaps');
    if (ex) ex.disabled = !sw.laps.length;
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
    clearUndo();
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
          '<div class="section-bar"><h2 class="section-title">计次</h2><span class="lap-head-right"><span id="swLapCount" class="section-meta" aria-live="polite" aria-atomic="true"></span><button type="button" id="swUndoReset" class="link-btn" aria-label="撤销重置，恢复重置前的秒表和计次" hidden>撤销</button><button type="button" id="swCopyLaps" class="link-btn" aria-label="复制全部计次" disabled>复制</button><button type="button" id="swExportLaps" class="link-btn" aria-label="导出全部计次为文本文件" disabled>导出</button></span></div>' +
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
    q('swExportLaps').addEventListener('click', exportLaps);
    q('swUndoReset').addEventListener('click', undoReset);
    var unKey = F.keys.page('Space', function () { toggle(); return true; });
    syncButtons();
    renderLaps();

    function frame() {
      if (!view || !view.mounted) return;
      var t = q('swTime');
      var text = U.fmt.stopwatch(elapsed());
      if (t && t.textContent !== text) t.textContent = text;
      // 第二十三轮：运行态使用绝对 startedAt，刷新/重开即可按真实时间续走；不再每秒写盘，
      // 否则两个标签页会各写各的 elapsedMs 快照互相覆盖计次（开始/暂停/计次/重置/关页都会立即落盘）。
      view.raf = raf(frame);
    }
    view.raf = raf(frame);

    return function cleanup() {
      if (!view) return;
      clearUndo();
      view.mounted = false;
      try { caf(view.raf); } catch (e) {}
      try { unKey(); } catch (e) {}
      flushSession();
      view = null;
    };
  }

  F.pages = F.pages || {};
  F.pages.stopwatch = {
    mount: mount, _state: sw, _elapsed: elapsed, _toggle: toggle, _lap: lap, _reset: reset,
    resetForDataReset: resetForDataReset, _requestReset: requestReset, _undoReset: undoReset, _lapsText: lapsText,
    _hasUndo: function () { return !!resetUndo; }, _resetUndoMs: UNDO_MS,
    _lapsExportText: lapsExportText, _exportLaps: exportLaps,
    _maxLaps: MAX_LAPS, _saveSession: saveSession, _flushSession: flushSession, _restoreSession: restoreSession, _pullLatest: pullLatest
  };
})(window);