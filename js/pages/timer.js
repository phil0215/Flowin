/* 随心流 Flowin · 计时器（多计时器并行，最多 5 个 / 时分秒输入 + 快捷分钟 / 暂停·继续·取消 / 进度条 / 结束响铃浮层 / 持久化）
 * 运行态保存在 store.timers：running 时用 endAt 时间戳计算剩余，刷新页面后仍能继续倒计时。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, U = F.util, store = F.store;

  var ringing = null;      // { id, totalSec }
  var pending = [];        // 同时到点的其他计时器
  var cancelPending = {};
  var tickTimer = 0;
  var view = null;
  var nowFn = function () { return Date.now(); };
  var LAST_KEY = 'timerLast';
  var RING_KEY = 'timerRing';

  /* 记住上次设置的计时时长；首次使用默认 5 分钟（不再写死 2:00） */
  function defaultPicker() {
    var last = null;
    try { last = F.storage.get(LAST_KEY, null); } catch (e) {}
    if (last && typeof last === 'object') {
      var h = U.clampInt(last.h, 0, 23), m = U.clampInt(last.m, 0, 59), s = U.clampInt(last.s, 0, 59);
      if (h * 3600 + m * 60 + s > 0) return { h: h, m: m, s: s };
    }
    return { h: 0, m: 5, s: 0 };
  }
  function rememberPicker(p) {
    try { F.storage.set(LAST_KEY, { h: p.h, m: p.m, s: p.s }); } catch (e) {}
  }

  function list() { return store.get('timers') || []; }
  function findTimer(id) {
    var arr = list();
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }
  function remainOf(t, now) {
    return t.running ? Math.max(0, t.endAt - now) : Math.max(0, t.remainMs);
  }

  /* 响铃状态持久化：计时器到点会先从 timers 移除，如果此时刷新/崩溃，浮层与排队会一起丢；
   * 把正在响的与排队的计时器存到 flowin.v2.timerRing，下次启动恢复浮层，避免「计时结束了但没人告诉我」。 */
  function saveRingState() {
    try {
      if (!F.storage) return;
      if (!ringing && !pending.length) { F.storage.remove(RING_KEY); return; }
      F.storage.set(RING_KEY, {
        ringing: ringing ? { id: ringing.id, totalSec: ringing.totalSec } : null,
        pending: pending.map(function (t) { return { id: t.id, totalSec: t.totalSec }; }),
        savedAt: nowFn()
      });
    } catch (e) {}
  }
  var RING_STALE_MS = 6 * 3600 * 1000; // 第十三轮：超过 6 小时的「计时结束」存档视为陈年旧响，不再补弹补响
  function restoreRingState() {
    var saved = null;
    try { saved = F.storage ? F.storage.get(RING_KEY, null) : null; } catch (e) {}
    if (!saved || typeof saved !== 'object') return;
    var savedAt = Number(saved.savedAt);
    var nowMs = Date.now();
    if (!isFinite(savedAt) || !(savedAt > 0) || nowMs - savedAt > RING_STALE_MS || savedAt - nowMs > 600000) {
      try { F.storage.remove(RING_KEY); } catch (e) {}
      return;
    }
    function sanitize(t) {
      if (!t || typeof t !== 'object') return null;
      var id = Number(t.id), totalSec = Math.floor(Number(t.totalSec));
      if (!isFinite(id) || !isFinite(totalSec) || totalSec <= 0) return null;
      return { id: id, totalSec: totalSec };
    }
    var r = sanitize(saved.ringing);
    if (!r) {
      // 第十四轮：快照里只剩 pending（ringing 字段缺失/损坏，或上一次写快照时只落下了队列）时，
      // 旧实现把整份快照当坏数据丢掉并清 key——排队等响的计时器就此无声消失。
      // 现在把队首提升为当前响铃，其余继续排队；只有队列也空才判定为坏存档。
      var promoted = [];
      if (Array.isArray(saved.pending)) {
        for (var pj = 0; pj < saved.pending.length; pj++) {
          var pitem = sanitize(saved.pending[pj]);
          if (pitem) promoted.push(pitem);
        }
      }
      if (!promoted.length) { try { F.storage.remove(RING_KEY); } catch (e) {} return; }
      r = promoted.shift();
      saved = { ringing: r, pending: promoted };
    }
    ringing = r;
    pending = [];
    if (Array.isArray(saved.pending)) {
      for (var i = 0; i < saved.pending.length; i++) {
        var p = sanitize(saved.pending[i]);
        if (p) pending.push(p);
      }
    }
    var s = store.get('settings');
    if (s.timerRingtone !== DATA.ringtoneSilent) F.audio.startAlarmLoop();
    F.notify.show('计时结束', U.fmt.durationText(ringing.totalSec), { tag: 'flowin-timer' });
    renderRingOverlay();
  }

  /* ---------------- 响铃 ---------------- */
  function startRinging(t) {
    ringing = { id: t.id, totalSec: t.totalSec };
    saveRingState();
    var s = store.get('settings');
    if (s.timerRingtone !== DATA.ringtoneSilent) F.audio.startAlarmLoop();
    F.notify.vibrate([200, 100, 200]);
    F.notify.show('计时结束', U.fmt.durationText(t.totalSec), { tag: 'flowin-timer' });
    F.ui.toast('计时结束', { type: 'ok', duration: 3000 });
    renderRingOverlay();
  }
  function renderRingOverlay() {
    if (!ringing) { F.ui.overlayClose('timerRingOverlay'); return; }
    var html = '<div class="ring-screen" role="alertdialog" aria-modal="true" aria-label="计时结束">' +
      '<div class="ring-clock">计时结束</div>' +
      '<div class="ring-label">' + U.esc(U.fmt.durationText(ringing.totalSec)) + '</div>' +
      '<div class="ring-actions"><button type="button" class="btn primary lg" id="timerRingStop">停止</button></div>' +
      '</div>';
    F.ui.overlay('timerRingOverlay', html, function (el) {
      var b = el.querySelector('#timerRingStop');
      if (b) b.addEventListener('click', stopRinging);
    });
  }
  function stopRinging() {
    F.audio.stopAlarmLoop();
    F.ui.overlayClose('timerRingOverlay');
    ringing = null;
    if (pending.length) startRinging(pending.shift());
    else saveRingState();
  }
  function resetRuntime() {
    F.audio.stopAlarmLoop();
    F.ui.overlayClose('timerRingOverlay');
    ringing = null;
    pending = [];
    cancelPending = {};
    try { if (F.storage) F.storage.remove(RING_KEY); } catch (e) {}
  }

  /* ---------------- 计时推进 ---------------- */
  function tick() {
    var now = nowFn();
    var arr = list(), keep = [], finished = [], changed = false;
    for (var i = 0; i < arr.length; i++) {
      var t = arr[i];
      if (t.running && t.endAt <= now) { finished.push(t); changed = true; }
      else keep.push(t);
    }
    if (changed) store.set('timers', keep);
    for (var j = 0; j < finished.length; j++) {
      if (ringing) pending.push(finished[j]);
      else startRinging(finished[j]);
    }
    if (finished.length) saveRingState();
    if (view && view.mounted) updateCountdowns(now);
  }
  function init() {
    if (tickTimer) return;
    restoreRingState();
    tickTimer = setInterval(tick, 250);
  }

  /* ---------------- 页面 ---------------- */
  function q(id) { return view.el.querySelector('#' + id); }

  function renderList() {
    if (!view || !view.mounted) return;
    var arr = list();
    var host = q('timerList');
    if (!host) return;
    var count = q('timerCount');
    if (count) count.textContent = arr.length ? '共 ' + arr.length + ' 个' : '';
    if (!arr.length) {
      host.innerHTML = '<div class="card empty-state small"><p class="empty-hint">没有正在计时的计时器</p></div>';
      return;
    }
    host.innerHTML = arr.map(function (t) {
      return '<div class="card timer-item" data-id="' + t.id + '" data-total="' + t.totalSec + '">' +
        '<div class="timer-main">' +
          '<div class="timer-time" data-remain="' + t.id + '">' + U.fmt.countdown(remainOf(t, nowFn())) + '</div>' +
          '<div class="timer-total">共 ' + U.esc(U.fmt.durationText(t.totalSec)) + '</div>' +
        '</div>' +
        '<div class="timer-bar"><i class="timer-fill" style="width:0%"></i></div>' +
        '<div class="timer-actions">' +
          '<button type="button" class="btn ghost sm" data-act="pause" data-id="' + t.id + '">' + (t.running ? '暂停' : '继续') + '</button>' +
          '<button type="button" class="btn ghost sm" data-act="cancel" data-id="' + t.id + '">取消</button>' +
        '</div>' +
      '</div>';
    }).join('');
    updateCountdowns(nowFn());
  }

  function updateCountdowns(now) {
    if (!view || !view.mounted) return;
    U.$$('.timer-item', view.el).forEach(function (item) {
      var id = Number(item.getAttribute('data-id'));
      var t = findTimer(id);
      if (!t) return;
      var remain = remainOf(t, now);
      var timeEl = item.querySelector('.timer-time');
      if (timeEl) timeEl.textContent = U.fmt.countdown(remain);
      var fill = item.querySelector('.timer-fill');
      if (fill) {
        var ratio = t.totalSec > 0 ? remain / (t.totalSec * 1000) : 0;
        fill.style.width = U.clamp(1 - ratio, 0, 1) * 100 + '%';
      }
      var btn = item.querySelector('[data-act="pause"]');
      if (btn) btn.textContent = t.running ? '暂停' : '继续';
    });
  }

  function readPicker() {
    var h = U.clampInt(q('tmHour').value, 0, 23);
    var m = U.clampInt(q('tmMin').value, 0, 59);
    var s = U.clampInt(q('tmSec').value, 0, 59);
    return { h: h, m: m, s: s, total: h * 3600 + m * 60 + s };
  }

  function startFromPicker() {
    var p = readPicker();
    if (p.total <= 0) { F.ui.toast('请设置计时时长', { type: 'warn' }); return null; }
    var arr = list().slice();
    if (arr.length >= DATA.timerMax) { F.ui.toast('最多同时运行 ' + DATA.timerMax + ' 个计时器', { type: 'warn' }); return null; }
    var maxId = 0; arr.forEach(function (t) { if (t.id > maxId) maxId = t.id; });
    var now = nowFn();
    var timer = { id: maxId + 1, totalSec: p.total, remainMs: p.total * 1000, endAt: now + p.total * 1000, running: true };
    arr.push(timer);
    rememberPicker(p);
    store.set('timers', arr);
    F.audio.unlock();
    return timer;
  }

  function toggleTimer(id) {
    var arr = list().slice(), now = nowFn(), finished = null;
    for (var i = 0; i < arr.length; i++) {
      var t = arr[i];
      if (t.id !== id) continue;
      if (t.running) {
        var remain = Math.max(0, t.endAt - now);
        // 倒计时恰好归零时点「暂停」：旧实现存成 remain=0 的暂停态，永不响；直接按结束处理
        if (remain <= 0) { finished = t; arr.splice(i, 1); break; }
        arr[i] = Object.assign({}, t, { running: false, remainMs: remain, endAt: 0 });
      } else {
        if (!(t.remainMs > 0)) { finished = t; arr.splice(i, 1); break; }
        arr[i] = Object.assign({}, t, { running: true, endAt: now + t.remainMs });
      }
      break;
    }
    store.set('timers', arr);
    if (finished) {
      var done = Object.assign({}, finished, { running: false, remainMs: 0, endAt: 0 });
      if (ringing) { pending.push(done); saveRingState(); }
      else startRinging(done);
    }
  }

  function cancelTimer(id) {
    var arr = list().filter(function (t) { return t.id !== id; });
    pending = pending.filter(function (t) { return t.id !== id; });
    store.set('timers', arr);
    if (ringing && ringing.id === id) stopRinging();
    else saveRingState();
  }

  function requestCancelTimer(id) {
    var t = findTimer(id);
    if (!t) return;
    if (cancelPending[id]) return;
    cancelPending[id] = true;
    F.ui.confirm({
      title: '移除计时器',
      body: '将移除这个计时器（剩余 ' + U.fmt.durationText(Math.ceil(remainOf(t, nowFn()) / 1000)) + '），无法恢复。',
      okText: '移除', cancelText: '保留', danger: true
    }).then(function (ok) {
      delete cancelPending[id];
      if (ok) cancelTimer(id);
    });
  }

  function onListClick(e) {
    var b = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!b) return;
    var id = Number(b.getAttribute('data-id'));
    var act = b.getAttribute('data-act');
    if (act === 'pause') toggleTimer(id);
    else if (act === 'cancel') requestCancelTimer(id);
  }

  function syncQuickActive() {
    if (!view || !view.mounted) return;
    var p = readPicker();
    U.$$('#tmQuick [data-qmin]', view.el).forEach(function (b) {
      var on = p.h === 0 && p.s === 0 && Number(b.getAttribute('data-qmin')) === p.m;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function mount(el, ctx) {
    var dp = defaultPicker();
    el.innerHTML =
      '<div class="timer-layout">' +
        '<section class="card timer-picker" id="timerPicker">' +
          '<h2 class="section-title">计时器</h2>' +
          '<div class="timer-inputs">' +
            '<label class="timer-input"><input id="tmHour" class="input num" type="number" min="0" max="23" value="' + dp.h + '" inputmode="numeric" aria-label="小时"><span>时</span></label>' +
            '<label class="timer-input"><input id="tmMin" class="input num" type="number" min="0" max="59" value="' + dp.m + '" inputmode="numeric" aria-label="分钟"><span>分</span></label>' +
            '<label class="timer-input"><input id="tmSec" class="input num" type="number" min="0" max="59" value="' + dp.s + '" inputmode="numeric" aria-label="秒"><span>秒</span></label>' +
          '</div>' +
          '<div class="chip-row" id="tmQuick">' + DATA.timerQuickMinutes.map(function (m) {
            return '<button type="button" class="chip" data-qmin="' + m + '">' + m + ' 分钟</button>';
          }).join('') + '</div>' +
          '<button type="button" id="btnTimerStart" class="btn primary lg block">开始计时</button>' +
        '</section>' +
        '<div class="timer-side">' +
          '<div class="section-bar"><h2 class="section-title">正在计时</h2><span id="timerCount" class="section-meta"></span></div>' +
          '<div id="timerList" class="timer-list"></div>' +
        '</div>' +
      '</div>';

    view = { el: el, mounted: true, unsubs: [] };
    q('btnTimerStart').addEventListener('click', startFromPicker);
    q('tmQuick').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-qmin]') : null;
      if (!b) return;
      q('tmHour').value = '0';
      q('tmMin').value = b.getAttribute('data-qmin');
      q('tmSec').value = '0';
      syncQuickActive();
    });
    q('timerPicker').addEventListener('input', syncQuickActive);
    q('timerList').addEventListener('click', onListClick);
    view.unsubs.push(store.subscribe('timers', function () { renderList(); }));
    renderList();
    syncQuickActive();
    return function cleanup() {
      if (!view) return;
      view.mounted = false;
      view.unsubs.forEach(function (fn) { try { fn(); } catch (e) {} });
      view = null;
    };
  }

  F.pages = F.pages || {};
  F.pages.timer = {
    mount: mount, init: init, tick: tick, _defaultPicker: defaultPicker, resetRuntime: resetRuntime,
    _test: {
      startFromPicker: startFromPicker, toggleTimer: toggleTimer, cancelTimer: cancelTimer,
      requestCancelTimer: requestCancelTimer,
      stopRinging: stopRinging, ringing: function () { return ringing; },
      pending: function () { return pending.slice(); },
      reset: function () { ringing = null; pending = []; }
    }
  };
})(window);