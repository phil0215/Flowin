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
  var lastRingSaveAt = 0;
  /* 跨刷新可恢复的新鲜度：沿用云主机第十三轮的 6 小时口径，任何超过 6 小时的残留快照都视为陈年旧响。
   * 正在响铃 / 排队时 tick 每 30 秒心跳续写 savedAt，所以持续响铃再久也不会被误判过期；
   * 只有关掉页面后隔了很久才重开的残留快照才会过期，避免几天后突然在耳边响。 */
  var RING_STALE_MS = 6 * 3600 * 1000;
  var RING_FUTURE_TOL_MS = 60 * 1000;
  var MAX_RING_PENDING = DATA.timerMax || 5;

  /* 第二十四轮：计时器响铃跨标签页租约。
   * 到点移除计时器与响铃原本各自跑在每个标签页：同一计时器两页会同时响/弹层/通知；
   * 拥有者独占音频/震动/通知/浮层与到点清理，跟随页只更新倒计时，拥有者关页或失联后自动接手。 */
  var RING_OWNER_KEY = 'timerRingOwner';
  var RING_OWNER_TTL_MS = 8000;
  var RING_OWNER_RENEW_MS = 2000;
  var RING_OWNER_FUTURE_TOL_MS = 60000;
  var TAB_ID = 'timer-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  var lastOwnerRenewAt = 0;

  /* 可见页优先：隐藏页可以先响（用户只开了它），但一旦有可见的随心流标签页，响铃浮层/声音必须回到用户眼前；
   * 租约记录 vis，可见页可抢占隐藏页租约并接手共享快照，隐藏页收到 storage 事件立即停声不复活。 */
  function pageVisible() {
    try { return !global.document || global.document.visibilityState !== 'hidden'; } catch (e) { return true; }
  }
  function readRingOwner() {
    try {
      var o = F.storage ? F.storage.get(RING_OWNER_KEY, null) : null;
      if (!o || typeof o !== 'object') return null;
      var id = String(o.id || ''), at = Number(o.at);
      if (!id || !isFinite(at) || at <= 0) return null;
      return { id: id, at: at, vis: o.vis !== false };
    } catch (e) { return null; }
  }
  function foreignRingOwner(now) {
    var o = readRingOwner();
    if (!o || o.id === TAB_ID) return null;
    var n = now == null ? nowFn() : now;
    if (o.at - n > RING_OWNER_FUTURE_TOL_MS) return null;
    if (n - o.at >= RING_OWNER_TTL_MS) return null;
    if (!o.vis && pageVisible()) return null;
    return o;
  }
  function claimRingOwner(now, force) {
    if (!F.storage) return true;
    var n = now == null ? nowFn() : now;
    var o = readRingOwner();
    if (o && o.id === TAB_ID) {
      var visNow = pageVisible();
      // 第二十八轮（H20-2）：即使还没到 2 秒续期点，只要本页可见性变了就立刻写回租约 vis，
      // 让另一可见标签页在下一个 storage 事件就不必等 8 秒 TTL 直接接手。
      if (!force && n >= lastOwnerRenewAt && n - lastOwnerRenewAt < RING_OWNER_RENEW_MS && o.vis === visNow) return true;
      try { lastOwnerRenewAt = n; F.storage.set(RING_OWNER_KEY, { id: TAB_ID, at: n, vis: visNow }); } catch (e) {}
      return true;
    }
    if (o && o.vis && o.at - n <= RING_OWNER_FUTURE_TOL_MS && n - o.at < RING_OWNER_TTL_MS) return false;
    try { lastOwnerRenewAt = n; F.storage.set(RING_OWNER_KEY, { id: TAB_ID, at: n, vis: pageVisible() }); } catch (e) { return true; }
    var back = readRingOwner();
    return !!back && back.id === TAB_ID;
  }
  function releaseRingOwner() {
    var o = readRingOwner();
    if (!o || o.id !== TAB_ID) return;
    try { if (F.storage) F.storage.remove(RING_OWNER_KEY); } catch (e) {}
    lastOwnerRenewAt = 0;
  }
  function releaseRingOwnerIfIdle() {
    if (ringing || pending.length) return;
    releaseRingOwner();
  }
  function demoteLocalRing() {
    F.audio.stopAlarmLoop('timer');
    F.ui.overlayClose('timerRingOverlay');
    ringing = null;
    pending = [];
    lastRingSaveAt = 0;
  }
  function enforceRingOwnership(now) {
    if (!ringing && !pending.length) return true;
    var n = now == null ? nowFn() : now;
    if (foreignRingOwner(n)) {
      demoteLocalRing();
      return false;
    }
    var disk = null;
    try { disk = F.storage ? F.storage.get(RING_KEY, null) : null; } catch (e) {}
    if (!disk) { demoteLocalRing(); return false; }
    if (!claimRingOwner(n, false)) { demoteLocalRing(); return false; }
    return true;
  }
  function maybeAdoptRing(now) {
    if (ringing || pending.length) return false;
    var n = now == null ? nowFn() : now;
    if (foreignRingOwner(n)) return false;
    var saved = null;
    try { saved = F.storage ? F.storage.get(RING_KEY, null) : null; } catch (e) {}
    if (!saved) return false;
    restoreRingState();
    return !!(ringing || pending.length);
  }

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
  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  /* 响铃状态持久化：计时器到点会先从 timers 移除，如果此时刷新/崩溃，浮层与排队会一起丢；
   * 把正在响的与排队的计时器存到 flowin.v2.timerRing，下次启动恢复浮层，避免「计时结束了但没人告诉我」。 */
  function saveRingState() {
    try {
      if (!F.storage) return;
      if (!ringing && !pending.length) {
        lastRingSaveAt = 0;
        var o = readRingOwner();
        if (!o || o.id === TAB_ID) {
          F.storage.remove(RING_KEY);
          if (o && o.id === TAB_ID) releaseRingOwner();
        }
        return;
      }
      var nowMs = nowFn();
      // 跟随页绝不写入/续租共享响铃快照，避免覆盖拥有者队列
      if (!claimRingOwner(nowMs, false)) return;
      lastRingSaveAt = nowMs;
      F.storage.set(RING_KEY, {
        ringing: ringing ? { id: ringing.id, totalSec: ringing.totalSec } : null,
        pending: pending.map(function (t) { return { id: t.id, totalSec: t.totalSec }; }),
        savedAt: nowMs
      });
    } catch (e) {}
  }
  function pendingHas(id) {
    for (var i = 0; i < pending.length; i++) if (pending[i].id === id) return true;
    return false;
  }
  function sanitizeRingTimer(t) {
    if (!t || typeof t !== 'object') return null;
    var id = Number(t.id), totalSec = Math.floor(Number(t.totalSec));
    if (!isFinite(id) || Math.floor(id) !== id || id <= 0) return null;
    if (!isFinite(totalSec) || totalSec <= 0) return null;
    return { id: id, totalSec: Math.max(1, Math.min(86400, totalSec)) };
  }
  function restoreRingState() {
    var saved = null;
    var nowMs = nowFn();
    try { saved = F.storage ? F.storage.get(RING_KEY, null) : null; } catch (e) {}
    if (!saved || typeof saved !== 'object') return;
    // 另一个标签页正在响：只跟随等待，不重复播放/弹层/改共享快照
    if (foreignRingOwner(nowMs)) return;
    var savedAt = Number(saved.savedAt);
    if (!isFinite(savedAt) || !(savedAt > 0) || nowMs - savedAt > RING_STALE_MS || savedAt - nowMs > RING_FUTURE_TOL_MS) {
      try { F.storage.remove(RING_KEY); } catch (e) {}
      return;
    }
    var r = sanitizeRingTimer(saved.ringing);
    var pend = [], seen = {};
    if (r) seen[r.id] = true;
    if (Array.isArray(saved.pending)) {
      for (var i = 0; i < saved.pending.length && pend.length < MAX_RING_PENDING; i++) {
        var p = sanitizeRingTimer(saved.pending[i]);
        if (!p || seen[p.id]) continue;
        seen[p.id] = true;
        pend.push(p);
      }
    }
    // 旧快照若 ringing 缺失但 pending 有效：提升队首继续响，不丢弃整队提醒
    if (!r && pend.length) r = pend.shift();
    if (!r) {
      try { F.storage.remove(RING_KEY); } catch (e) {}
      return;
    }
    if (!claimRingOwner(nowMs, false)) return;
    ringing = r;
    pending = pend;
    lastRingSaveAt = savedAt;
    // 规范化后的快照立即回写（清理坏 id / 超界时长 / 重复排队），同时开始心跳计时
    saveRingState();
    var s = store.get('settings');
    if (s.timerRingtone !== DATA.ringtoneSilent) F.audio.startAlarmLoop('timer');
    F.notify.show('计时结束', U.fmt.durationText(ringing.totalSec), { tag: 'flowin-timer' });
    renderRingOverlay();
  }

  /* ---------------- 响铃 ---------------- */
  function startRinging(t) {
    // 租约被其他标签页持有：不重复响铃/弹层/通知
    if (!claimRingOwner(nowFn(), false)) return false;
    ringing = { id: t.id, totalSec: t.totalSec };
    saveRingState();
    var s = store.get('settings');
    if (s.timerRingtone !== DATA.ringtoneSilent) F.audio.startAlarmLoop('timer');
    F.notify.vibrate([200, 100, 200]);
    F.notify.show('计时结束', U.fmt.durationText(t.totalSec), { tag: 'flowin-timer' });
    F.ui.toast('计时结束', { type: 'ok', duration: 3000 });
    renderRingOverlay();
    return true;
  }
  function renderRingOverlay() {
    if (!ringing) { F.ui.overlayClose('timerRingOverlay'); return; }
    var queueHtml = '';
    if (pending.length) {
      var queueText = pending.map(function (p) { return U.fmt.durationText(p.totalSec); }).join('、');
      queueHtml = '<div class="ring-date ring-queue" id="timerRingQueue">接下来还有 ' + pending.length + ' 个计时器：' + U.esc(queueText) + '</div>';
    }
    var describedBy = pending.length ? 'timerRingLabel timerRingQueue' : 'timerRingLabel';
    var html = '<div class="ring-screen" role="alertdialog" aria-modal="true" aria-label="计时结束" aria-describedby="' + describedBy + '">' +
      '<div class="ring-clock">计时结束</div>' +
      '<div class="ring-label" id="timerRingLabel">' + U.esc(U.fmt.durationText(ringing.totalSec)) + '</div>' +
      queueHtml +
      '<div class="ring-actions"><button type="button" class="btn primary lg" id="timerRingStop">停止</button></div>' +
      '</div>';
    F.ui.overlay('timerRingOverlay', html, function (el) {
      var b = el.querySelector('#timerRingStop');
      if (b) b.addEventListener('click', stopRinging);
    });
  }
  /* 响铃期间新到点的计时器只更新队列文字，不重建浮层，避免焦点从「停止」按钮跳走 */
  function refreshRingQueue() {
    if (!ringing) return;
    var overlay = F.ui.overlayGet('timerRingOverlay');
    if (!overlay) return;
    var screen = overlay.querySelector('.ring-screen');
    if (!screen) return;
    var old = overlay.querySelector('#timerRingQueue');
    if (!pending.length) {
      if (old && old.parentNode) old.parentNode.removeChild(old);
      screen.setAttribute('aria-describedby', 'timerRingLabel');
      return;
    }
    var queueText = '接下来还有 ' + pending.length + ' 个计时器：' + pending.map(function (p) { return U.fmt.durationText(p.totalSec); }).join('、');
    if (old) {
      if (old.textContent !== queueText) old.textContent = queueText;
    } else {
      var row = document.createElement('div');
      row.className = 'ring-date ring-queue';
      row.id = 'timerRingQueue';
      row.textContent = queueText;
      var actions = overlay.querySelector('.ring-actions');
      if (actions && actions.parentNode) actions.parentNode.insertBefore(row, actions);
      else screen.appendChild(row);
    }
    screen.setAttribute('aria-describedby', 'timerRingLabel timerRingQueue');
  }
  function queuePending(done) {
    if (pending.length >= MAX_RING_PENDING || pendingHas(done.id)) return false;
    pending.push(done);
    refreshRingQueue();
    return true;
  }
  function stopRinging() {
    if (!ringing) return;
    F.audio.stopAlarmLoop('timer');
    F.ui.overlayClose('timerRingOverlay');
    ringing = null;
    if (pending.length) { startRinging(pending.shift()); return; }
    saveRingState();
    // 响铃前焦点在暂停按钮上时，计时器到点被移除会让焦点掉回 body；没有下一轮响铃时接回可用控件
    if (document.activeElement === document.body) focusTimerControl(0);
  }
  function resetRuntime() {
    F.audio.stopAlarmLoop('timer');
    F.ui.overlayClose('timerRingOverlay');
    ringing = null;
    pending = [];
    cancelPending = {};
    lastRingSaveAt = 0;
    lastOwnerRenewAt = 0;
    try {
      if (F.storage) {
        F.storage.remove(RING_KEY);
        F.storage.remove(RING_OWNER_KEY);
      }
    } catch (e) {}
  }

  /* ---------------- 计时推进 ---------------- */
  function tick() {
    var now = nowFn();
    // 跟随页不碰 timers 队列/响铃：拥有者统一清理到点计时器；自己失租立即停本地声音与浮层
    if (foreignRingOwner(now)) {
      if (ringing || pending.length) demoteLocalRing();
      if (view && view.mounted) updateCountdowns(now);
      return;
    }
    if (ringing || pending.length) {
      if (!enforceRingOwnership(now)) {
        if (view && view.mounted) updateCountdowns(now);
        return;
      }
    } else {
      maybeAdoptRing(now);
    }
    var local = list(), anyDue = false, i;
    for (i = 0; i < local.length; i++) {
      if (local[i].running && local[i].endAt <= now) { anyDue = true; break; }
    }
    var finished = [];
    // 第二十二轮（H19-1）：到点清理走 store.update 读回最新分片再移除，避免另一标签页刚新增/修改的计时器被旧数组覆盖
    if (anyDue) {
      store.update('timers', function (cur) {
        var keep = [];
        (cur || []).forEach(function (t) {
          if (t.running && t.endAt <= now) finished.push(t);
          else keep.push(t);
        });
        return keep;
      });
    }
    for (var j = 0; j < finished.length; j++) {
      var done = sanitizeRingTimer(finished[j]);
      if (!done) continue;
      if (ringing) queuePending(done);
      else startRinging(done);
    }
    if (finished.length) saveRingState();
    // 正在响 / 排队中每 30 秒心跳续期：跨刷新仍能恢复，而关页过久的残留会自然过期
    if ((ringing || pending.length) && now - lastRingSaveAt >= 30000) saveRingState();
    if (view && view.mounted) updateCountdowns(now);
  }
  function init() {
    if (tickTimer) return;
    restoreRingState();
    tickTimer = setInterval(tick, 250);
    // 第二十六轮：后台标签页被节流/休眠后回到前台、获得焦点或从往返缓存恢复时立即补一次 tick，
    // 到点计时器与倒计时立刻收口，不再等下一次被节流的 setInterval。
    if (document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') {
          // 第二十八轮（H20-2）：响铃拥有页切到后台立刻把租约标成 vis=false，不必等下次续期或 8 秒 TTL。
          if (ringing || pending.length) {
            var o = readRingOwner();
            if (o && o.id === TAB_ID && o.vis) { try { claimRingOwner(nowFn(), true); } catch (e) {} }
          }
          return;
        }
        try { tick(); } catch (e) {}
      });
    }
    if (global.addEventListener) {
      global.addEventListener('focus', function () { try { tick(); } catch (e) {} });
      global.addEventListener('pageshow', function () { try { tick(); } catch (e) {} });
    }
  }

  /* ---------------- 页面 ---------------- */
  function q(id) { return view.el.querySelector('#' + id); }

  function focusTimerControl(id) {
    if (!view || !view.mounted) return;
    var b = id ? view.el.querySelector('.timer-item[data-id="' + id + '"] [data-act="pause"]') : null;
    if (!b) b = view.el.querySelector('.timer-item [data-act="pause"]');
    if (!b) b = q('btnTimerStart');
    if (b && b.focus) { try { b.focus({ preventScroll: true }); } catch (e) { try { b.focus(); } catch (e2) {} } }
  }

  function focusTimerAfterCancel(pos) {
    if (!view || !view.mounted) return;
    var arr = list();
    var target = arr.length ? arr[Math.min(Math.max(pos, 0), arr.length - 1)] : null;
    focusTimerControl(target ? target.id : 0);
  }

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
      var label = U.esc(U.fmt.durationText(t.totalSec));
      return '<div class="card timer-item" data-id="' + t.id + '" data-total="' + t.totalSec + '">' +
        '<div class="timer-main">' +
          '<div class="timer-time" data-remain="' + t.id + '">' + U.fmt.countdown(remainOf(t, nowFn())) + '</div>' +
          '<div class="timer-total">共 ' + label + '</div>' +
        '</div>' +
        '<div class="timer-bar"><i class="timer-fill" style="width:0%"></i></div>' +
        '<div class="timer-actions">' +
          '<button type="button" class="btn ghost sm" data-act="pause" data-id="' + t.id + '" aria-label="' + (t.running ? '暂停 ' : '继续 ') + label + '计时器">' + (t.running ? '暂停' : '继续') + '</button>' +
          '<button type="button" class="btn ghost sm" data-act="cancel" data-id="' + t.id + '" aria-label="移除 ' + label + '计时器">取消</button>' +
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
      if (timeEl) setText(timeEl, U.fmt.countdown(remain));
      var fill = item.querySelector('.timer-fill');
      if (fill) {
        var ratio = t.totalSec > 0 ? remain / (t.totalSec * 1000) : 0;
        var width = U.clamp(1 - ratio, 0, 1) * 100 + '%';
        if (fill.style.width !== width) fill.style.width = width;
      }
      var btn = item.querySelector('[data-act="pause"]');
      if (btn) setText(btn, t.running ? '暂停' : '继续');
    });
  }

  function readPicker() {
    var h = U.clampInt(q('tmHour').value, 0, 23);
    var m = U.clampInt(q('tmMin').value, 0, 59);
    var s = U.clampInt(q('tmSec').value, 0, 59);
    return { h: h, m: m, s: s, total: h * 3600 + m * 60 + s };
  }

  /* 输入超出范围（如 75 分钟）时，实际启动被夹到 59 分，输入框也必须回填真实生效值，避免界面与计时器不一致 */
  function normalizePicker() {
    if (!view || !view.mounted) return null;
    var p = readPicker();
    var hv = String(p.h), mv = String(p.m), sv = String(p.s);
    if (q('tmHour').value !== hv) q('tmHour').value = hv;
    if (q('tmMin').value !== mv) q('tmMin').value = mv;
    if (q('tmSec').value !== sv) q('tmSec').value = sv;
    return p;
  }

  function startFromPicker() {
    var p = normalizePicker();
    if (!p) return null;
    if (p.total <= 0) { F.ui.toast('请设置计时时长', { type: 'warn' }); return null; }
    var now = nowFn(), timer = null, full = false;
    // 第二十二轮（H19-1）：基于磁盘最新 timers 分配 id 并检查 5 个上限，另一标签页刚启动的计时器不会被覆盖
    store.update('timers', function (cur) {
      var arr = (cur || []).slice();
      if (arr.length >= DATA.timerMax) { full = true; return arr; }
      var maxId = 0; arr.forEach(function (t) { if (t.id > maxId) maxId = t.id; });
      if (ringing && ringing.id > maxId) maxId = ringing.id;
      for (var pi = 0; pi < pending.length; pi++) if (pending[pi].id > maxId) maxId = pending[pi].id;
      timer = { id: maxId + 1, totalSec: p.total, remainMs: p.total * 1000, endAt: now + p.total * 1000, running: true };
      arr.push(timer);
      return arr;
    });
    if (full) { F.ui.toast('最多同时运行 ' + DATA.timerMax + ' 个计时器', { type: 'warn' }); return null; }
    rememberPicker(p);
    F.audio.unlock();
    return timer;
  }

  function toggleTimer(id) {
    var now = nowFn(), finished = null, found = false;
    // 第二十二轮（H19-1）：暂停/继续同样读最新分片再改目标 id，不覆盖另一标签页的计时器变更
    store.update('timers', function (cur) {
      var arr = (cur || []).slice();
      for (var i = 0; i < arr.length; i++) {
        var t = arr[i];
        if (t.id !== id) continue;
        found = true;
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
      return arr;
    });
    if (!found) return false;
    if (finished) {
      var done = sanitizeRingTimer(finished);
      if (done) {
        if (ringing) {
          if (queuePending(done)) saveRingState();
        } else startRinging(done);
      }
    }
    return true;
  }

  function cancelTimer(id) {
    var beforePending = pending.length;
    pending = pending.filter(function (t) { return t.id !== id; });
    // 第二十二轮（H19-1）：只移除目标计时器，保留另一标签页新写入的计时器
    store.update('timers', function (cur) {
      return (cur || []).filter(function (t) { return t.id !== id; });
    });
    if (ringing && ringing.id === id) stopRinging();
    else {
      if (ringing && pending.length !== beforePending) refreshRingQueue();
      saveRingState();
    }
  }

  function requestCancelTimer(id) {
    var t = findTimer(id);
    if (!t) return;
    if (cancelPending[id]) return;
    cancelPending[id] = true;
    var arrBefore = list(), removeAt = 0;
    for (var i = 0; i < arrBefore.length; i++) if (arrBefore[i].id === id) { removeAt = i; break; }
    F.ui.confirm({
      title: '移除计时器',
      body: '将移除这个计时器（剩余 ' + U.fmt.durationText(Math.ceil(remainOf(t, nowFn()) / 1000)) + '），无法恢复。',
      okText: '移除', cancelText: '保留', danger: true
    }).then(function (ok) {
      delete cancelPending[id];
      if (!ok) return;
      cancelTimer(id);
      focusTimerAfterCancel(removeAt);
    });
  }

  function onListClick(e) {
    var b = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!b) return;
    var id = Number(b.getAttribute('data-id'));
    var act = b.getAttribute('data-act');
    if (act === 'pause') {
      toggleTimer(id);
      // 列表重绘后旧按钮已被移除，焦点接回同一计时器控件；若恰好结束并弹出响铃浮层，让浮层自己接管焦点
      if (!F.ui.overlayGet('timerRingOverlay')) focusTimerControl(id);
    } else if (act === 'cancel') requestCancelTimer(id);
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
    q('timerPicker').addEventListener('change', function (e) {
      if (!e.target || !e.target.classList || !e.target.classList.contains('num')) return;
      normalizePicker();
      syncQuickActive();
    });
    // 数字输入框按 Enter 直接开始计时，不必再移动到按钮；输入法组合中的 Enter 不抢
    q('timerPicker').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      var t = e.target;
      if (!t || !t.classList || !t.classList.contains('num')) return;
      if (e.preventDefault) e.preventDefault();
      var created = startFromPicker();
      if (created && created.id) focusTimerControl(created.id);
    });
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

  /* 第二十五轮：storage 事件驱动计时器响铃交接/停声，避免后台节流期间旧拥有者继续响；
   * 同时计时器铃声设置修改后立即作用于正在响铃的页面（无需等下一轮响铃）。 */
  function onTimerRingStorage(e) {
    if (!F.storage) return;
    var key = e && e.key;
    if (key != null) {
      if (typeof key !== 'string') return;
      var prefix = F.storage.prefix || DATA.storagePrefix || 'flowin.v2.';
      if (key !== prefix + RING_KEY && key !== prefix + RING_OWNER_KEY) return;
    }
    var now = nowFn();
    if (ringing || pending.length) enforceRingOwnership(now);
    else maybeAdoptRing(now);
  }
  if (global.addEventListener) global.addEventListener('storage', onTimerRingStorage);

  var lastRingtone = null;
  function syncRingtoneFromSettings() {
    var s = store ? store.get('settings') : null;
    var tone = s ? s.timerRingtone : null;
    if (tone === lastRingtone) return;
    lastRingtone = tone;
    if (!ringing) return;
    if (tone === DATA.ringtoneSilent) F.audio.stopAlarmLoop('timer');
    else F.audio.startAlarmLoop('timer');
  }
  if (store) {
    var initSettings = store.get('settings');
    lastRingtone = initSettings ? initSettings.timerRingtone : null;
    if (store.subscribe) store.subscribe('settings', syncRingtoneFromSettings);
  }

  F.pages = F.pages || {};
  F.pages.timer = {
    mount: mount, init: init, tick: tick, _defaultPicker: defaultPicker, resetRuntime: resetRuntime,
    _releaseOwner: releaseRingOwner,
    _test: {
      startFromPicker: startFromPicker, toggleTimer: toggleTimer, cancelTimer: cancelTimer,
      requestCancelTimer: requestCancelTimer,
      stopRinging: stopRinging, ringing: function () { return ringing; },
      pending: function () { return pending.slice(); },
      reset: function () {
        ringing = null; pending = []; lastRingSaveAt = 0; lastOwnerRenewAt = 0;
        if (F.storage) { F.storage.remove(RING_KEY); F.storage.remove(RING_OWNER_KEY); }
      }
    }
  };
})(window);