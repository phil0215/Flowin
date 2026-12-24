/* 随心流 Flowin · 闹钟（增删改 / 五种重复 / 自定义星期 / 标签 / 铃声 / 稍后提醒间隔与次数 / 秒级到点判定 / 响铃浮层 / 稍后提醒队列持久化）
 * 口径与鸿蒙端 Flowin Alarm 对齐：单次今天已过 → 明天；单次响后自动关闭；稍后提醒队列按 fireAt 升序持久化。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, U = F.util, store = F.store;

  var ringing = null;      // { alarm, left }
  var pending = [];        // [{ alarm, left }] 同一分钟多个闹钟时排队
  var lastMinuteKey = '';
  var view = null;
  var tickTimer = 0;
  var nowFn = function () { return Date.now(); };
  var RING_KEY = 'alarmRing';
  var RING_TTL_MS = 10 * 60 * 1000; // 响铃/排队快照仅 10 分钟内可信：隔夜重开不能把昨天的响铃浮层复活
  var lastRingSaveAt = 0;
  var CATCHUP_MS = 2 * 60000;               // 被节流跳过的整分钟，只有离它起点 ≤2 分钟才补响（最多迟到约 2 分钟）
  var CATCHUP_MAX_GAP_MS = 30 * 60000;      // 两次判定间隔超过 30 分钟视为切后台/休眠很久，不补响旧闹钟

  /* 第二十四轮：多标签页响铃租约。闹钟/计时器原先每个标签页各自响铃，同一闹钟会在两页同时响、同时弹层、同时通知。
   * 响铃这种有声音/系统通知副作用的动作必须只由一个标签页执行：短租约拥有者独占音频、震动、通知与浮层，
   * 其他标签页只读共享快照等待接手；拥有者关页立即释放，崩溃则租约过期后由其他标签页自动接管。 */
  var RING_OWNER_KEY = 'alarmRingOwner';
  var RING_OWNER_TTL_MS = 8000;
  var RING_OWNER_RENEW_MS = 2000;
  var RING_OWNER_FUTURE_TOL_MS = 60000;
  var TAB_ID = 'alarm-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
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
    F.audio.stopAlarmLoop('alarm');
    F.ui.overlayClose('alarmRingOverlay');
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

  function dayKey(d) { return U.fmt.ymd(d); }
  function hm(a) { return U.fmt.hm(a.hour, a.minute); }
  function findAlarm(id) {
    var list = store.get('alarms') || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function alarmMatchesDate(a, date) {
    var dow = date.getDay(), key = dayKey(date);
    if (a.repeatMode === 0) return a.date ? key === a.date : true;
    if (a.repeatMode === 1) return true;
    if (a.repeatMode === 2) return dow >= 1 && dow <= 5;
    if (a.repeatMode === 3) return dow === 0 || dow === 6;
    if (a.repeatMode === 4) return (a.repeatDays || []).indexOf(dow) >= 0;
    return false;
  }

  /* 单次闹钟的目标时刻（date@hour:minute）；无 date、date 非法或不是真实日期返回 null */
  function onceTarget(a) {
    if (!a || !U.isValidDateStr(a.date)) return null;
    var p = String(a.date).split('-');
    var t = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), a.hour, a.minute, 0, 0).getTime();
    return isFinite(t) ? t : null;
  }

  /* 下一次响铃时间戳（找不到返回 null）
   * 单次：有 date → 只认该日期该时刻，已过期返回 null（错过的单次不再偷偷滚到明天，由 expireOnceAlarms 自动关闭）；
   *      无 date（旧数据兜底）→ 今天该时刻未过则今天，否则明天。
   * 周期：从今天起最多向后找 370 天，命中第一条匹配规则的日期。 */
  function nextRingAt(a, fromTs) {
    if (!a || !a.enabled) return null;
    var baseTs = fromTs == null ? nowFn() : fromTs;
    var base = new Date(baseTs);
    if (a.repeatMode === 0) {
      if (a.date) {
        var target = onceTarget(a);
        return (target !== null && target > baseTs) ? target : null;
      }
      var todayAt = new Date(base.getFullYear(), base.getMonth(), base.getDate(), a.hour, a.minute, 0, 0).getTime();
      if (todayAt > baseTs) return todayAt;
      return new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, a.hour, a.minute, 0, 0).getTime();
    }
    for (var d = 0; d < 370; d++) {
      var day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d);
      var at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), a.hour, a.minute, 0, 0).getTime();
      if (at <= baseTs) continue;
      if (alarmMatchesDate(a, day)) return at;
    }
    return null;
  }

  /* 稍后提醒队列里该闹钟最近一次的再响时刻（没有/已过返回 null） */
  function nextSnoozeAt(alarmId, fromTs) {
    var q = store.get('snooze') || [], best = null;
    for (var i = 0; i < q.length; i++) {
      if (q[i].alarmId !== alarmId) continue;
      var fireAt = Number(q[i].fireAt);
      if (!isFinite(fireAt) || fireAt < fromTs) continue;
      if (best === null || fireAt < best) best = fireAt;
    }
    return best;
  }

  /* 展示/摘要用的下一次响铃：原定计划与稍后提醒队列取更早者 */
  function nextActiveAt(a, fromTs) {
    var baseTs = fromTs == null ? nowFn() : fromTs;
    var at = nextRingAt(a, baseTs);
    var snoozeAt = nextSnoozeAt(a.id, baseTs);
    if (snoozeAt !== null && (at === null || snoozeAt < at)) return snoozeAt;
    return at;
  }

  function nextDesc(a, fromTs) {
    var baseTs = fromTs == null ? nowFn() : fromTs;
    var at = nextActiveAt(a, baseTs);
    if (at === null) return '';
    var now = new Date(baseTs), d = new Date(at);
    var dayDiff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000);
    var dayTxt = dayDiff === 0 ? '今天' : dayDiff === 1 ? '明天' : (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
    return dayTxt + ' ' + U.fmt.hm(d.getHours(), d.getMinutes()) + ' · 还有 ' + U.fmt.humanLeft(at - baseTs);
  }

  function nextAlarmSummary(fromTs) {
    if (fromTs == null) fromTs = nowFn();
    var list = store.get('alarms') || [];
    var best = null, bestA = null;
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a.enabled) continue;
      var at = nextActiveAt(a, fromTs);
      if (at !== null && (best === null || at < best)) { best = at; bestA = a; }
    }
    if (best === null) return '暂无开启的闹钟';
    var now = new Date(fromTs), d = new Date(best);
    var dayDiff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000);
    var dayTxt = dayDiff === 0 ? '今天' : dayDiff === 1 ? '明天' : (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
    return '下次闹钟：' + dayTxt + ' ' + U.fmt.hm(d.getHours(), d.getMinutes()) + ' · 还有 ' + U.fmt.humanLeft(best - fromTs);
  }

  /* ---------------- 响铃 / 稍后提醒 / 停止 ---------------- */
  function saveRingState() {
    if (!F.storage) return;
    if (!ringing && !pending.length) {
      lastRingSaveAt = 0;
      var o = readRingOwner();
      if (!o || o.id === TAB_ID) {
        try { F.storage.remove(RING_KEY); } catch (e) {}
        if (o && o.id === TAB_ID) releaseRingOwner();
      }
      return;
    }
    var nowMs = nowFn();
    // 非拥有者绝不覆盖/续写共享响铃快照；否则跟随页会把拥有者正在响的队列抹掉
    if (!claimRingOwner(nowMs, false)) return;
    lastRingSaveAt = nowMs;
    F.storage.set(RING_KEY, {
      ringing: ringing ? { alarmId: ringing.alarm.id, left: ringing.left, snoozeAt: ringing.snoozeAt || 0 } : null,
      pending: pending.map(function (p) { return { alarmId: p.alarm.id, left: p.left }; }),
      savedAt: lastRingSaveAt
    });
  }

  function clampRingLeft(alarm, raw) {
    var max = Number(alarm && alarm.snoozeTimes);
    if (!isFinite(max)) max = 3;
    max = Math.max(0, Math.min(10, Math.floor(max)));
    var n = Number(raw);
    if (!isFinite(n)) return max;
    return Math.max(0, Math.min(max, Math.floor(n)));
  }

  /* 刷新/闪退重开后恢复正在响铃的闹钟与同分钟排队：
   * 以前响铃状态只在内存里，闹钟刚响时误刷新页面 → 浮层消失、铃声停、单次闹钟还可能被当成过期关闭。 */
  function restoreRingState() {
    if (!F.storage) return;
    var saved = F.storage.get(RING_KEY, null);
    if (!saved || typeof saved !== 'object') return;
    var nowTs = nowFn();
    // 另一个标签页正在响：本页只做跟随者，不重复起响、也不清理/改动共享快照
    if (foreignRingOwner(nowTs)) return;
    var savedAt = Number(saved.savedAt);
    if (!isFinite(savedAt) || nowTs - savedAt > RING_TTL_MS || savedAt - nowTs > 60000) {
      F.storage.remove(RING_KEY);
      return;
    }
    var ringingId = 0;
    var restoredRinging = null;
    if (saved.ringing && typeof saved.ringing === 'object') {
      var ra = findAlarm(Number(saved.ringing.alarmId));
      if (ra && ra.enabled) {
        ringingId = ra.id;
        var sAt = Number(saved.ringing.snoozeAt);
        if (!isFinite(sAt) || sAt <= 0 || Math.abs(nowTs - sAt) > 86400000) sAt = 0;
        restoredRinging = { alarm: ra, left: clampRingLeft(ra, saved.ringing.left), snoozeAt: sAt };
      }
    }
    var restoredPending = [];
    if (Array.isArray(saved.pending)) {
      saved.pending.slice(0, 50).forEach(function (p) {
        if (!p || typeof p !== 'object') return;
        var pa = findAlarm(Number(p.alarmId));
        if (!pa || !pa.enabled || pa.id === ringingId) return;
        if (restoredPending.some(function (x) { return x.alarm.id === pa.id; })) return;
        restoredPending.push({ alarm: pa, left: clampRingLeft(pa, p.left) });
      });
    }
    if (restoredRinging) {
      if (!claimRingOwner(nowTs, false)) return;
      pending = restoredPending;
      lastMinuteKey = minuteKeyOf(new Date(nowTs));
      startRinging(restoredRinging.alarm, restoredRinging.left, restoredRinging.snoozeAt || 0);
      return;
    }
    if (restoredPending.length) {
      if (!claimRingOwner(nowTs, false)) return;
      pending = restoredPending;
      lastMinuteKey = minuteKeyOf(new Date(nowTs));
      saveRingState();
      drainRings(nowTs);
      return;
    }
    F.storage.remove(RING_KEY);
  }

  function startRinging(alarm, left, snoozeAt) {
    if (!alarm) return;
    // 抢占/续租失败说明另一个标签页正在响同一件事：不重复播放音频、震动、通知与浮层
    if (!claimRingOwner(nowFn(), false)) return;
    var sAt = Number(snoozeAt);
    if (!isFinite(sAt) || sAt <= 0) sAt = 0;
    ringing = { alarm: U.clone(alarm), left: left == null ? alarm.snoozeTimes : left, snoozeAt: sAt };
    if (ringing.alarm.ringtone !== DATA.ringtoneSilent) F.audio.startAlarmLoop('alarm');
    F.notify.vibrate([200, 100, 200, 100, 200]);
    var showAt = sAt ? new Date(sAt) : null;
    var showHM = showAt ? U.fmt.hm(showAt.getHours(), showAt.getMinutes()) : hm(alarm);
    F.notify.show('闹钟', showHM + ' · ' + alarm.label, { tag: 'flowin-alarm-' + alarm.id });
    renderRingOverlay();
    saveRingState();
  }

  function renderRingOverlay() {
    if (!ringing) { F.ui.overlayClose('alarmRingOverlay'); return; }
    var a = ringing.alarm;
    var now = new Date(nowFn());
    var canSnooze = ringing.left > 0 && a.snoozeMinutes > 0;
    var snoozeAt = canSnooze ? new Date(now.getTime() + a.snoozeMinutes * 60000) : null;
    var firedSnooze = Number(ringing.snoozeAt) > 0 ? new Date(Number(ringing.snoozeAt)) : null;
    var clockText = firedSnooze ? U.fmt.hm(firedSnooze.getHours(), firedSnooze.getMinutes()) : hm(a);
    var html = '<div class="ring-screen" role="alertdialog" aria-modal="true" aria-label="闹钟响铃" aria-describedby="ringLabel ringDate">' +
      '<div class="ring-clock">' + clockText + '</div>' +
      '<div class="ring-label" id="ringLabel">' + U.esc(a.label) + ' · ' + U.esc(U.fmt.repeatText(a.repeatMode, a.repeatDays)) + (firedSnooze ? ' · 稍后提醒' : '') + '</div>' +
      '<div class="ring-date" id="ringDate">' + U.esc(U.fmt.dateCN(now) + ' ' + U.fmt.weekday(now)) + '</div>' +
      '<div class="ring-actions">' +
        (canSnooze ? '<button type="button" class="btn ghost lg" id="ringSnooze">稍后提醒（' + U.fmt.hm(snoozeAt.getHours(), snoozeAt.getMinutes()) + ' 再响 · 剩 ' + ringing.left + ' 次）</button>' : '') +
        '<button type="button" class="btn primary lg" id="ringStop">停止</button>' +
      '</div></div>';
    F.ui.overlay('alarmRingOverlay', html, function (el) {
      var s = el.querySelector('#ringSnooze'); if (s) s.addEventListener('click', snoozeRing);
      var st = el.querySelector('#ringStop'); if (st) st.addEventListener('click', stopRing);
    });
  }

  /* 响铃浮层停留期间每秒刷新「稍后提醒」目标时刻与日期：旧实现只在起响时算一次，
   * 睡过头 20 分钟再点，按钮还写着已经过去的 07:10，和实际再响时间不符。 */
  function refreshRingOverlayTime(nowTs) {
    if (!ringing) return;
    var el = F.ui.overlayGet('alarmRingOverlay');
    if (!el) return;
    var now = new Date(nowTs);
    var dateEl = el.querySelector('#ringDate');
    if (dateEl) {
      var dt = U.fmt.dateCN(now) + ' ' + U.fmt.weekday(now);
      if (dateEl.textContent !== dt) dateEl.textContent = dt;
    }
    var btn = el.querySelector('#ringSnooze');
    if (btn && ringing.left > 0 && ringing.alarm.snoozeMinutes > 0) {
      var at = new Date(nowTs + ringing.alarm.snoozeMinutes * 60000);
      var txt = '稍后提醒（' + U.fmt.hm(at.getHours(), at.getMinutes()) + ' 再响 · 剩 ' + ringing.left + ' 次）';
      if (btn.textContent !== txt) btn.textContent = txt;
    }
  }

  function dropSnoozeForAlarm(id) {
    // 第二十二轮（H19-3）：稍后提醒队列全部走 store.update 读最新分片，只删/改目标闹钟条目，不覆盖另一标签页的稍后提醒
    store.update('snooze', function (q) {
      return (q || []).filter(function (x) { return x.alarmId !== id; });
    });
    pending = pending.filter(function (p) { return p.alarm.id !== id; });
    saveRingState();
  }

  function snoozeRing() {
    if (!ringing || ringing.left <= 0) return;
    var r = ringing;
    var fireAt = nowFn() + Math.max(1, r.alarm.snoozeMinutes) * 60000;
    // createdAt 记录「点击稍后提醒」的时刻：响铃浮层可能挂了很久（比如睡过头 40 分钟才点稍后），
    // 过期清理按点击时刻而不是原目标时刻起算合理窗口，见 expireOnceAlarms。
    var entry = { fireAt: fireAt, alarmId: r.alarm.id, left: r.left - 1, createdAt: nowFn() };
    store.update('snooze', function (cur) {
      var q = (cur || []).slice();
      q.push(entry);
      q.sort(function (a, b) { return a.fireAt - b.fireAt; });
      return q;
    });
    F.audio.stopAlarmLoop('alarm');
    F.ui.overlayClose('alarmRingOverlay');
    ringing = null;
    drainRings(nowFn());
    saveRingState();
    refreshPage();
    // 点了稍后提醒后给一个明确的落地反馈：再次响铃的具体时刻 + 剩余次数（浮层已关，不能静默）
    var nd = new Date(fireAt);
    F.ui.toast('已稍后提醒 · ' + U.fmt.hm(nd.getHours(), nd.getMinutes()) + ' 再次响铃（剩 ' + (r.left - 1) + ' 次）', { type: 'ok' });
  }

  /* 错过的单次闹钟自动关闭：目标时刻已过且不在响铃/排队/稍后提醒中 → enabled=false 并清掉它的稍后提醒，
   * 避免「昨天 07:00 的单次闹钟」明天又响，或永远显示「下次 明天 07:00」。
   * 注意：已经点过「稍后提醒」的单次闹钟仍活跃在 snooze 队列里，不能按原目标时刻判过期。 */
  function expireOnceAlarms(nowTs) {
    // 另一个标签页正持有响铃租约：过期清理也必须由拥有者统一做，
    // 否则跟随页没有本地 ringing，会把拥有者正在响/可稍后的单次闹钟误判过期关掉
    if (foreignRingOwner(nowTs)) return;
    var list = store.get('alarms') || [], expired = [];
    var snoozeQ = store.get('snooze') || [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a.enabled || a.repeatMode !== 0 || !a.date) continue;
      var target = onceTarget(a);
      if (target === null || target > nowTs) continue;
      if (ringing && ringing.alarm && ringing.alarm.id === a.id) continue;
      var inPending = false;
      for (var j = 0; j < pending.length; j++) if (pending[j].alarm.id === a.id) { inPending = true; break; }
      if (inPending) continue;
      var hasLiveSnooze = false;
      for (var k = 0; k < snoozeQ.length; k++) {
        if (snoozeQ[k].alarmId !== a.id) continue;
        // 只认挂在原目标时刻之后合理尾巴内的稍后提醒；几天前的陈旧 snooze 不能把过期单次闹钟“续命”。
        // 若是响铃浮层停留很久后才点的稍后提醒（createdAt > target），尾巴改从点击时刻起算，
        // 避免刚点完稍后提醒、下一秒就被过期清掉（toast 说会响，实际不响）。
        var maxTail = (Math.max(1, Number(a.snoozeMinutes) || 1) * Math.max(1, Number(a.snoozeTimes) || 1) + 5) * 60000;
        var fireAt = Number(snoozeQ[k].fireAt);
        var createdAt = Number(snoozeQ[k].createdAt);
        var anchor = (isFinite(createdAt) && createdAt > target) ? createdAt : target;
        if (isFinite(fireAt) && fireAt >= target - 60000 && fireAt <= anchor + maxTail) { hasLiveSnooze = true; break; }
      }
      if (hasLiveSnooze) continue;
      expired.push(a.id);
    }
    if (!expired.length) return;
    store.update('alarms', function (arr) {
      return (arr || []).map(function (x) { return expired.indexOf(x.id) >= 0 ? Object.assign({}, x, { enabled: false, missed: true }) : x; });
    });
    store.update('snooze', function (cur) {
      return (cur || []).filter(function (x) { return expired.indexOf(x.alarmId) < 0; });
    });
  }

  function stopRing() {
    if (!ringing) return;
    var r = ringing;
    F.audio.stopAlarmLoop('alarm');
    F.ui.overlayClose('alarmRingOverlay');
    ringing = null;
    store.update('snooze', function (cur) {
      return (cur || []).filter(function (x) { return x.alarmId !== r.alarm.id; });
    });
    pending = pending.filter(function (p) { return p.alarm.id !== r.alarm.id; });
    if (r.alarm.repeatMode === 0) setAlarmEnabled(r.alarm.id, false);
    drainRings(nowFn());
    saveRingState();
    refreshPage();
    // 单次闹钟停止后会自动关闭并重绘列表，旧焦点（闹钟卡片）被移除后掉到 body；接回刚关闭的那条
    if (document.activeElement === document.body) focusAlarmMain(r.alarm.id);
  }

  function resetRuntime() {
    F.audio.stopAlarmLoop('alarm');
    F.ui.overlayClose('alarmRingOverlay');
    ringing = null;
    pending = [];
    lastMinuteKey = '';
    lastRingSaveAt = 0;
    lastOwnerRenewAt = 0;
    try {
      if (F.storage) {
        F.storage.remove(RING_KEY);
        F.storage.remove(RING_OWNER_KEY);
      }
    } catch (e) {}
  }

  function drainRings(nowTs) {
    if (foreignRingOwner(nowTs)) return;
    if (ringing) return;
    if (pending.length) {
      var p = pending.shift();
      var alive = findAlarm(p.alarm.id);
      if (!alive || !alive.enabled) { drainRings(nowTs); releaseRingOwnerIfIdle(); return; }
      startRinging(alive, p.left);
      if (!ringing) releaseRingOwnerIfIdle();
      return;
    }
    var q = store.get('snooze') || [];
    if (q.length && q[0].fireAt <= nowTs) {
      // 先取得租约再弹出共享队列：没有租约的跟随页不能把稍后提醒条目弹走又不响
      if (!claimRingOwner(nowTs, false)) return;
      var entry = null;
      // 第二十二轮（H19-3）：只弹出最新分片里已到点的一条，保留另一标签页同时写入的其他稍后提醒
      store.update('snooze', function (cur) {
        var list = (cur || []).slice();
        if (list.length && list[0].fireAt <= nowTs) entry = list.shift();
        return list;
      });
      if (!entry) { releaseRingOwnerIfIdle(); return; }
      var alarm = findAlarm(entry.alarmId);
      if (alarm && alarm.enabled) startRinging(alarm, entry.left, entry.fireAt);
      else drainRings(nowTs);
      releaseRingOwnerIfIdle();
    }
  }

  function minuteKeyOf(d) { return dayKey(d) + ' ' + U.fmt.hm(d.getHours(), d.getMinutes()); }

  function parseMinuteKey(key) {
    var m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(key || ''));
    if (!m) return NaN;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0).getTime();
  }

  /* 某一分钟里该响的闹钟：逐个排入（正在响/已排队时进 pending，不丢闹钟） */
  function triggerMinute(minuteDate) {
    var list = store.get('alarms') || [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a.enabled) continue;
      if (a.hour !== minuteDate.getHours() || a.minute !== minuteDate.getMinutes()) continue;
      if (!alarmMatchesDate(a, minuteDate)) continue;
      // 旧版「单次」闹钟可能没有 date：nextRingAt 只给它排下一次今天/明天，但旧实现到点后不锚定日期，
      // 导致忽略响铃/关闭页面后第二天、第三天继续每天响；这里首次命中即把日期固定为当天，后续按过期规则收口。
      if (a.repeatMode === 0 && !a.date) {
        var firedDate = dayKey(minuteDate);
        a = Object.assign({}, a, { date: firedDate });
        store.update('alarms', function (arr) {
          return (arr || []).map(function (x) {
            return x.id === a.id && x.repeatMode === 0 && !x.date ? Object.assign({}, x, { date: firedDate }) : x;
          });
        });
      }
      if (ringing || pending.length) pending.push({ alarm: U.clone(a), left: a.snoozeTimes });
      else startRinging(a, a.snoozeTimes);
    }
  }

  function checkAlarms(now) {
    now = now || new Date(nowFn());
    var nowMs = now.getTime();
    // 先校验/接管租约：拥有者持续续租；跟随者在拥有者释放或失联后恢复共享快照接手响铃
    if (ringing || pending.length) enforceRingOwnership(nowMs);
    else maybeAdoptRing(nowMs);
    var key = minuteKeyOf(now);
    if (key !== lastMinuteKey) {
      var prevKey = lastMinuteKey;
      lastMinuteKey = key;
      var curStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes(), 0, 0).getTime();
      var prevStart = parseMinuteKey(prevKey);
      // 第十轮（O09）：后台标签的定时器会被浏览器节流到 1 分钟以上才回调，可能整分钟被跳过。
      // 对「刚过去 ≤2 分钟」的跳过整分钟补判一次；睡了几小时/关页重开都不补响旧闹钟。
      if (isFinite(prevStart) && prevStart < curStart && curStart - prevStart <= CATCHUP_MAX_GAP_MS) {
        for (var t = prevStart + 60000; t < curStart; t += 60000) {
          if (nowMs - t <= CATCHUP_MS) triggerMinute(new Date(t));
        }
      }
      triggerMinute(now);
      saveRingState();
    }
    drainRings(now.getTime());
    refreshRingOverlayTime(now.getTime());
    expireOnceAlarms(now.getTime());
    // 响铃/排队持续超过 10 分钟时每 30 秒续一次快照时间，避免用户一直看着响铃浮层后刷新被当成过期快照丢掉
    if ((ringing || pending.length) && now.getTime() - lastRingSaveAt >= 30000) saveRingState();
  }

  function setAlarmEnabled(id, enabled) {
    store.update('alarms', function (list) {
      return (list || []).map(function (a) { return a.id === id ? Object.assign({}, a, { enabled: !!enabled, missed: false }) : a; });
    });
    if (!enabled) dropSnoozeForAlarm(id);
  }

  function toggleAlarm(id, enabled) {
    var a = findAlarm(id);
    if (!a) return false;
    // 第九轮：自定义重复一天都没选，开启后永远不会响；明确拦住并告知，而不是显示“已开启”装能用。
    if (enabled && a.repeatMode === 4 && (!Array.isArray(a.repeatDays) || !a.repeatDays.length)) {
      F.ui.toast('请先编辑闹钟选择每周重复日', { type: 'warn' });
      return false;
    }
    var rejected = false, missing = false;
    // 第二十二轮（H19-3）：开关基于最新分片里的目标闹钟重算（单次重排期也以最新日期为准），不覆盖另一标签页对其它闹钟的增删改
    store.update('alarms', function (list) {
      var arr = (list || []).slice(), idx = -1;
      for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { idx = i; break; }
      if (idx < 0) { missing = true; return arr; }
      var cur = arr[idx];
      if (!enabled) { arr[idx] = Object.assign({}, cur, { enabled: false, missed: false }); return arr; }
      if (cur.repeatMode === 4 && (!Array.isArray(cur.repeatDays) || !cur.repeatDays.length)) { rejected = true; return arr; }
      var next = Object.assign({}, cur, { enabled: true, missed: false });
      if (cur.repeatMode === 0) {
        var at = nextRingAt(next, nowFn());
        // 已过期的单次闹钟重新打开：按「今天未过用今天，否则明天」重新排期
        if (at === null) at = nextRingAt(Object.assign({}, next, { date: '' }), nowFn());
        next.date = at ? dayKey(new Date(at)) : dayKey(new Date(nowFn() + 86400000));
      }
      arr[idx] = next;
      return arr;
    });
    if (rejected) { F.ui.toast('请先编辑闹钟选择每周重复日', { type: 'warn' }); return false; }
    if (missing) return false;
    if (!enabled) dropSnoozeForAlarm(id);
    return true;
  }

  /* ---------------- 页面 ---------------- */
  function q(id) { return view.el.querySelector('#' + id); }

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function missedDesc(a) {
    if (!U.isValidDateStr(a.date)) return '已错过';
    var p = String(a.date).split('-');
    return '已错过 · 原定 ' + Number(p[1]) + '-' + Number(p[2]) + ' ' + hm(a);
  }

  function updateWhen() {
    if (!view || !view.mounted) return;
    var nowTs = nowFn();
    U.$$('.alarm-when', view.el).forEach(function (el) {
      var a = findAlarm(Number(el.getAttribute('data-when')));
      if (!a) { setText(el, ''); return; }
      if (a.enabled && ringing && ringing.alarm && ringing.alarm.id === a.id) { setText(el, '响铃中'); return; }
      if (!a.enabled) {
        setText(el, (a.missed && a.repeatMode === 0) ? missedDesc(a) : '已关闭');
        return;
      }
      var desc = nextDesc(a, nowTs);
      setText(el, desc ? '下次 ' + desc : '已开启');
    });
  }

  function focusAlarmMain(id) {
    if (!view || !view.mounted) return;
    var target = id ? view.el.querySelector('.alarm-main[data-id="' + id + '"]') : null;
    if (!target) target = q('btnAddAlarm');
    if (target && target.focus) {
      try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) {} }
    }
  }

  function refreshPage() {
    if (!view || !view.mounted) return;
    var s = store.get('settings');
    var now = new Date(nowFn());
    var nowEl = q('alarmNow'); if (nowEl) setText(nowEl, U.fmt.hm(now.getHours(), now.getMinutes()));
    var secEl = q('alarmNowSec');
    if (secEl) {
      setText(secEl, ':' + U.pad(now.getSeconds()));
      var hideSec = s.showSecond === false;
      if (secEl.classList.contains('hidden') !== hideSec) secEl.classList.toggle('hidden', hideSec);
    }
    var dateEl = q('alarmDate'); if (dateEl) setText(dateEl, U.fmt.dateCN(now) + ' ' + U.fmt.weekday(now));
    var nextEl = q('alarmNextText');
    if (nextEl) {
      var nextTxt = nextAlarmSummary(now.getTime());
      setText(nextEl, nextTxt);
      var hasNext = nextTxt.indexOf('下次闹钟') === 0;
      if (nextEl.classList.contains('has-alarm') !== hasNext) nextEl.classList.toggle('has-alarm', hasNext);
    }
    updateWhen();
    var btn = q('btnNotify');
    if (btn) {
      var hideNotify = !(F.notify.supported && F.notify.permission() === 'default');
      if (btn.classList.contains('hidden') !== hideNotify) btn.classList.toggle('hidden', hideNotify);
    }
  }

  function renderList() {
    if (!view || !view.mounted) return;
    var list = store.get('alarms') || [];
    var host = q('alarmList');
    if (!host) return;
    if (!list.length) {
      host.innerHTML = '<div class="card empty-state small"><p class="empty-hint">还没有闹钟，点「添加闹钟」创建</p></div>';
      return;
    }
    host.innerHTML = list.map(function (a) {
      // 只有左侧编辑区承担 role=button，右侧开关是独立兄弟控件：避免 role=button 里嵌 checkbox 的非法语义，
      // 读屏不会把开关吞进整张卡片，键盘也能分别聚焦「编辑」与「开关」。
      return '<div class="card alarm-item' + (a.enabled ? ' on' : '') + '" data-id="' + a.id + '">' +
        '<div class="alarm-main" role="button" tabindex="0" data-id="' + a.id + '" aria-label="编辑闹钟 ' + hm(a) + '">' +
          '<div class="alarm-time">' + hm(a) + '</div>' +
          '<div class="alarm-meta"><span class="alarm-label">' + U.esc(a.label) + '</span><span class="alarm-repeat">' + U.esc(U.fmt.repeatText(a.repeatMode, a.repeatDays)) + '</span></div>' +
          '<div class="alarm-when" data-when="' + a.id + '"></div>' +
        '</div>' +
        '<label class="switch" title="开启 / 关闭"><input type="checkbox" class="alarm-toggle" data-id="' + a.id + '"' + (a.enabled ? ' checked' : '') + ' aria-label="' + U.esc('开关闹钟 ' + hm(a) + (a.label ? ' ' + a.label : '')) + '"><span class="switch-track"></span></label>' +
      '</div>';
    }).join('');
    updateWhen();
  }

  function options(list, value) {
    return list.map(function (o) {
      return '<option value="' + U.esc(String(o.value)) + '"' + (String(o.value) === String(value) ? ' selected' : '') + '>' + U.esc(o.label) + '</option>';
    }).join('');
  }

  function defaultSingleDate(hour, minute) {
    var now = new Date(nowFn());
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (hour * 60 + minute <= now.getHours() * 60 + now.getMinutes()) today.setDate(today.getDate() + 1);
    return dayKey(today);
  }

  /* 新增闹钟默认预填「至少 5 分钟后的下一个 5 分钟刻度」，不再写死 07:00（下午添加还要倒拨十几个小时） */
  function defaultNewAlarm() {
    var now = new Date(nowFn());
    var total = now.getHours() * 60 + now.getMinutes();
    var next = Math.ceil((total + 5) / 5) * 5;
    if (next >= 1440) next -= 1440;
    return { hour: Math.floor(next / 60), minute: next % 60 };
  }

  function openEditor(alarm) {
    var editing = !!alarm;
    var fresh = editing ? null : defaultNewAlarm();
    var initHour = editing ? alarm.hour : fresh.hour, initMin = editing ? alarm.minute : fresh.minute;
    var initRepeat = editing ? alarm.repeatMode : 0;
    var initDays = editing ? (alarm.repeatDays || []) : [];
    var initDate = editing && U.isValidDateStr(alarm.date) ? alarm.date : defaultSingleDate(initHour, initMin);
    // 已错过的单次闹钟（已自动关闭）再打开编辑时：日期回填为今天未过或明天，避免直接点保存报「请选择今天或之后」
    // 当天已错过的（日期=今天但时刻已过）同样回填到明天同一时刻，免得表单里显示一个已经过去的「今天 07:00」
    if (editing && initRepeat === 0) {
      var nowD = new Date(nowFn());
      var todayK = dayKey(nowD);
      if (initDate < todayK ||
        (alarm.missed === true && initDate === todayK && (initHour * 60 + initMin) <= (nowD.getHours() * 60 + nowD.getMinutes()))) {
        initDate = defaultSingleDate(initHour, initMin);
      }
    }
    var initLabel = editing ? (alarm.label || '') : '闹钟';
    var initRing = editing ? alarm.ringtone : DATA.ringtoneSystem;
    var initSm = editing ? alarm.snoozeMinutes : 10;
    var initSt = editing ? alarm.snoozeTimes : 3;

    var content =
      '<form id="alarmForm" class="form" autocomplete="off" novalidate>' +
        '<label class="field"><span class="field-label">时间</span><input class="input" type="time" id="aeTime" value="' + U.fmt.hm(initHour, initMin) + '" required></label>' +
        '<label class="field"><span class="field-label">重复</span><select class="input" id="aeRepeat">' +
          options(DATA.repeatModes.map(function (r) { return { value: r.id, label: r.name }; }), initRepeat) +
        '</select></label>' +
        '<div class="field hidden" id="aeDaysField"><span class="field-label">每周</span><div class="day-picker" id="aeDays">' +
          DATA.dayLabels.map(function (lb, d) {
            return '<button type="button" class="day-btn' + (initDays.indexOf(d) >= 0 ? ' active' : '') + '" data-day="' + d + '" aria-pressed="' + (initDays.indexOf(d) >= 0) + '">' + lb + '</button>';
          }).join('') +
        '</div></div>' +
        '<label class="field hidden" id="aeDateField"><span class="field-label">日期</span><input class="input" type="date" id="aeDate" value="' + U.esc(initDate) + '"></label>' +
        '<label class="field"><span class="field-label">标签</span><input class="input" type="text" id="aeLabel" maxlength="20" placeholder="闹钟" value="' + U.esc(initLabel) + '"></label>' +
        '<label class="field"><span class="field-label">铃声</span><select class="input" id="aeRingtone">' +
          options(DATA.ringtones.map(function (r) { return { value: r, label: r }; }), initRing) +
        '</select></label>' +
        '<div class="field-row">' +
          '<label class="field"><span class="field-label">稍后提醒间隔</span><select class="input" id="aeSnoozeMin">' +
            options(DATA.snoozeMinOptions.map(function (m) { return { value: m, label: m + ' 分钟' }; }), initSm) +
          '</select></label>' +
          '<label class="field"><span class="field-label">稍后提醒次数</span><select class="input" id="aeSnoozeTimes">' +
            options(DATA.snoozeTimesOptions.map(function (n) { return { value: n, label: n + ' 次' }; }), initSt) +
          '</select></label>' +
        '</div>' +
      '</form>';

    var footer = (editing ? '<button type="button" class="btn danger-text" id="aeDelete">删除</button>' : '') +
      '<span class="spacer"></span>' +
      '<button type="button" class="btn ghost" id="aeCancel">取消</button>' +
      '<button type="button" class="btn primary" id="aeSave">保存</button>';

    F.ui.modal({
      title: editing ? '编辑闹钟' : '添加闹钟', size: 'lg', content: content, footer: footer,
      onMount: function (box, close) {
        function syncFields() {
          var mode = Number(box.querySelector('#aeRepeat').value);
          box.querySelector('#aeDaysField').classList.toggle('hidden', mode !== 4);
          box.querySelector('#aeDateField').classList.toggle('hidden', mode !== 0);
        }
        box.querySelector('#aeRepeat').addEventListener('change', syncFields);
        box.querySelector('#aeDays').addEventListener('click', function (e) {
          var b = e.target.closest ? e.target.closest('[data-day]') : null;
          if (!b) return;
          var on = !b.classList.contains('active');
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        syncFields();

        function save() {
          var time = String(box.querySelector('#aeTime').value || '');
          var m = /^(\d{1,2}):(\d{2})/.exec(time);
          if (!m) { F.ui.toast('请选择时间', { type: 'warn' }); return; }
          var hour = U.clampInt(m[1], 0, 23), minute = U.clampInt(m[2], 0, 59);
          var repeatMode = U.clampInt(box.querySelector('#aeRepeat').value, 0, 4);
          var days = [];
          if (repeatMode === 4) {
            U.$$('.day-btn.active', box).forEach(function (b) { days.push(Number(b.getAttribute('data-day'))); });
            if (!days.length) { F.ui.toast('请至少选择一天', { type: 'warn' }); return; }
          }
          var date = '';
          var now = new Date(nowFn());
          var today = dayKey(now);
          if (repeatMode === 0) {
            date = String(box.querySelector('#aeDate').value || '');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !U.isValidDateStr(date)) { F.ui.toast('请选择有效日期', { type: 'warn' }); return; }
            if (date < today) { F.ui.toast('请选择今天或之后的日期', { type: 'warn' }); return; }
            if (date === today && hour * 60 + minute <= now.getHours() * 60 + now.getMinutes()) {
              var tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
              date = dayKey(tomorrow); // 单次今天已过 → 明天
            }
          }
          var label = String(box.querySelector('#aeLabel').value || '').trim().slice(0, 20) || '闹钟';
          var ringtone = box.querySelector('#aeRingtone').value === DATA.ringtoneSilent ? DATA.ringtoneSilent : DATA.ringtoneSystem;
          var snoozeMinutes = U.clampInt(box.querySelector('#aeSnoozeMin').value, 1, 30);
          var snoozeTimes = U.clampInt(box.querySelector('#aeSnoozeTimes').value, 0, 10);
          var base = { hour: hour, minute: minute, repeatMode: repeatMode, repeatDays: days, label: label, ringtone: ringtone, snoozeMinutes: snoozeMinutes, snoozeTimes: snoozeTimes, date: date, missed: false };
          if (editing) {
            var missing = false;
            // 第二十二轮（H19-3）：编辑保存以磁盘最新分片里的同一闹钟为基底合并，保留其它闹钟刚被另一标签页做的修改
            store.update('alarms', function (list) {
              var arr = (list || []).slice(), idx = -1;
              for (var i = 0; i < arr.length; i++) if (arr[i].id === alarm.id) { idx = i; break; }
              if (idx < 0) { missing = true; return arr; }
              var existing = arr[idx];
              var updated = Object.assign({}, existing, base);
              // 已错过的单次闹钟（被自动关闭）重新编辑保存：新日期已在未来，顺手恢复开启，免得用户以为改好了却不响
              // 含当天错过的（existing.date === today 但 missed === true，例如 07:00 没听见、10:00 改成 20:00 保存）
              if (repeatMode === 0 && (existing.missed === true || (existing.date && existing.date < today))) updated.enabled = true;
              if (repeatMode !== 0) updated.date = '';
              arr[idx] = updated;
              return arr;
            });
            if (missing) { close(); return; }
            // 改时间/日期/重复规则后，旧的稍后提醒队列不再对应当前设置，一并清掉，避免按旧时刻多响一次
            dropSnoozeForAlarm(alarm.id);
            F.ui.toast('已保存', { type: 'ok' });
          } else {
            // 第二十一轮（H18-3）：走 store.update 的「读最新分片再追加」，与另一标签页同时添加闹钟时
            // 不会因为本页内存里的旧数组整片覆盖掉对方刚保存的闹钟；id 也基于最新列表取最大 +1。
            var created = null, full = false;
            store.update('alarms', function (cur) {
              var list = (cur || []).slice();
              // 与 store.loadAlarms 的 100 条上限同口径：满载时明确拒绝，不能写入后被清洗掉却提示“已添加”
              if (list.length >= 100) { full = true; return list; }
              var maxId = 0; list.forEach(function (x) { if (x.id > maxId) maxId = x.id; });
              created = Object.assign({ id: maxId + 1, enabled: true }, base);
              list.push(created);
              return list;
            });
            if (full) { F.ui.toast('闹钟数量已达上限（最多 100 个）', { type: 'warn' }); return; }
            F.ui.toast('已添加闹钟 ' + U.fmt.hm(hour, minute), { type: 'ok' });
          }
          close();
          // 保存后列表已重绘（store 订阅已调用 renderList / refreshPage），modal 关闭时的 lastFocus 指向被移除的旧卡片，
          // 焦点会掉回 body：接到刚保存的闹钟；不再重复 renderList / refreshPage 重建第二遍。
          focusAlarmMain(editing && alarm ? alarm.id : (typeof created !== 'undefined' && created ? created.id : 0));
        }

        box.querySelector('#aeSave').addEventListener('click', save);
        box.querySelector('#aeCancel').addEventListener('click', function () { close(); });
        var del = box.querySelector('#aeDelete');
        var deletePending = false;
        if (del) del.addEventListener('click', function () {
          if (!editing || deletePending) return;
          deletePending = true;
          var targetLabel = alarm.label || '闹钟';
          F.ui.confirm({
            title: '删除闹钟',
            body: '将删除 ' + hm(alarm) + ' · ' + targetLabel + '，删除后无法恢复。',
            okText: '删除', danger: true
          }).then(function (ok) {
            deletePending = false;
            if (!ok) return;
            if (!findAlarm(alarm.id)) { close(); return; }
            var beforeList = store.get('alarms') || [];
            var removedAt = -1;
            for (var ai = 0; ai < beforeList.length; ai++) if (beforeList[ai].id === alarm.id) { removedAt = ai; break; }
            dropSnoozeForAlarm(alarm.id);
            store.update('alarms', function (list) { return (list || []).filter(function (x) { return x.id !== alarm.id; }); });
            F.ui.toast('已删除');
            close();
            var afterList = store.get('alarms') || [];
            var nextAlarm = afterList.length ? afterList[Math.min(removedAt < 0 ? 0 : removedAt, afterList.length - 1)] : null;
            focusAlarmMain(nextAlarm ? nextAlarm.id : 0);
          });
        });
        var form = box.querySelector('#alarmForm');
        if (form) {
          form.addEventListener('submit', function (e) { if (e.preventDefault) e.preventDefault(); save(); });
          // 表单没有提交按钮，多字段下浏览器不会因标签输入框回车而隐式提交；显式支持回车保存
          form.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
            if (!e.target || e.target.id !== 'aeLabel') return;
            if (e.preventDefault) e.preventDefault();
            save();
          });
        }
      }
    });
  }

  function onListClick(e) {
    var t = e.target;
    if (t.closest && t.closest('.switch')) return; // 交给 change 处理开关
    var item = t.closest ? t.closest('.alarm-item[data-id]') : null;
    if (!item) return;
    var a = findAlarm(Number(item.getAttribute('data-id')));
    if (a) openEditor(a);
  }
  function onListChange(e) {
    var t = e.target;
    if (!t || !t.classList || !t.classList.contains('alarm-toggle')) return;
    var id = Number(t.getAttribute('data-id'));
    var ok = toggleAlarm(id, !!t.checked);
    // 启用非法「自定义重复但一天没选」时 toggleAlarm 返回 false，需要重绘把复选框恢复原状态；
    // 正常切换由 store 订阅重绘。两种情况都把焦点接回新复选框，列表重绘不再把焦点甩回 body。
    if (!ok) { renderList(); refreshPage(); }
    if (!view || !view.mounted) return;
    var cb = view.el.querySelector('.alarm-toggle[data-id="' + id + '"]');
    if (cb && cb.focus) { try { cb.focus({ preventScroll: true }); } catch (e) { try { cb.focus(); } catch (e2) {} } }
  }
  function onListKeyDown(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var item = e.target && e.target.closest ? e.target.closest('.alarm-main[data-id]') : null;
    if (!item) return;
    if (e.preventDefault) e.preventDefault();
    var a = findAlarm(Number(item.getAttribute('data-id')));
    if (a) openEditor(a);
  }

  function mount(el, ctx) {
    el.innerHTML =
      '<section class="clock-pane alarm-pane">' +
        '<div class="card alarm-hero">' +
          '<div class="alarm-now"><span id="alarmNow">--:--</span><span id="alarmNowSec" class="alarm-sec"></span></div>' +
          '<div id="alarmDate" class="alarm-date"></div>' +
          '<div id="alarmNextText" class="alarm-next-text"></div>' +
          '<button type="button" id="btnNotify" class="btn ghost sm hidden">开启通知提醒</button>' +
        '</div>' +
        '<div class="section-bar"><h2 class="section-title">闹钟</h2>' +
          '<button type="button" id="btnAddAlarm" class="btn primary sm">＋ 添加闹钟</button></div>' +
        '<div id="alarmList" class="alarm-list"></div>' +
      '</section>';

    view = { el: el, mounted: true, unsubs: [] };
    var listEl = q('alarmList');
    listEl.addEventListener('click', onListClick);
    listEl.addEventListener('change', onListChange);
    listEl.addEventListener('keydown', onListKeyDown);
    q('btnAddAlarm').addEventListener('click', function () { openEditor(null); });
    var nb = q('btnNotify');
    if (nb) nb.addEventListener('click', function () {
      F.notify.request().then(function () {
        if (F.notify.permission() === 'granted') F.ui.toast('已开启通知提醒', { type: 'ok' });
        else F.ui.toast('未获得通知权限', { type: 'warn' });
        refreshPage();
      });
    });

    view.unsubs.push(store.subscribe('alarms', function () { renderList(); refreshPage(); }));
    view.unsubs.push(store.subscribe('settings', function () { refreshPage(); }));

    renderList();
    refreshPage();

    return function cleanup() {
      if (!view) return;
      view.mounted = false;
      listEl.removeEventListener('click', onListClick);
      listEl.removeEventListener('change', onListChange);
      listEl.removeEventListener('keydown', onListKeyDown);
      view.unsubs.forEach(function (fn) { try { fn(); } catch (e) {} });
      view = null;
    };
  }

  function tick() {
    var now = new Date(nowFn());
    checkAlarms(now);
    refreshPage();
  }

  function init() {
    if (tickTimer) return;
    restoreRingState();
    tickTimer = setInterval(tick, 1000);
    // 第二十六轮：隐藏标签页被浏览器节流后，回到前台/获得焦点/从往返缓存恢复时立刻补一次判定，
    // 不再干等下一次被节流的 setInterval；已经错过的分钟仍按 checkAlarms 的 ≤2 分钟补响口径处理。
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

  /* 第二十五轮：storage 事件驱动响铃交接/停声。
   * 后台标签页的 setInterval 可能被浏览器节流到一分钟一次，只靠各自 tick 校验租约会让旧拥有者继续响很久；
   * storage 事件在标签页间即时送达：拥有者关页/被接管/共享快照被清时旧页立刻停声，跟随便立刻接手。 */
  function onAlarmStorage(e) {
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
  if (global.addEventListener) global.addEventListener('storage', onAlarmStorage);

  /* 第二十六轮：闹钟列表在另一标签页被删除/关闭时，正在响铃的页面不能继续为已不存在的闹钟响下去。
   * 订阅 alarms 分片：当前响铃或排队项已不存在/已关闭 → 立即停声关层，清理失效排队项并让下一个有效闹钟继续；
   * 正常响铃期间单次闹钟尚未关闭（stopRing 先清 ringing 再关闭），不会误停。 */
  function reconcileRingingWithAlarms() {
    if (!ringing && !pending.length) return;
    var list = store.get('alarms') || [];
    var alive = {};
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].enabled) alive[list[i].id] = true;
    }
    var pendingChanged = false;
    if (pending.length) {
      var kept = [];
      for (var j = 0; j < pending.length; j++) {
        if (alive[pending[j].alarm.id]) kept.push(pending[j]);
        else pendingChanged = true;
      }
      pending = kept;
    }
    if (ringing && !alive[ringing.alarm.id]) {
      F.audio.stopAlarmLoop('alarm');
      F.ui.overlayClose('alarmRingOverlay');
      ringing = null;
      drainRings(nowFn());
      saveRingState();
      refreshPage();
      return;
    }
    if (pendingChanged) {
      saveRingState();
      refreshPage();
    }
  }
  if (store && store.subscribe) store.subscribe('alarms', reconcileRingingWithAlarms);

  F.pages = F.pages || {};
  F.pages.alarm = {
    mount: mount, init: init, tick: tick, refresh: refreshPage, resetRuntime: resetRuntime,
    _releaseOwner: releaseRingOwner,
    _test: {
      checkAlarms: checkAlarms, nextRingAt: nextRingAt, nextActiveAt: nextActiveAt, nextDesc: nextDesc, nextAlarmSummary: nextAlarmSummary,
      defaultNewAlarm: defaultNewAlarm,
      alarmMatchesDate: alarmMatchesDate, toggleAlarm: toggleAlarm, startRinging: startRinging,
      snoozeRing: snoozeRing, stopRing: stopRing, onceTarget: onceTarget, expireOnceAlarms: expireOnceAlarms,
      ringing: function () { return ringing; },
      pending: function () { return pending.slice(); },
      reset: function () {
        ringing = null; pending = []; lastMinuteKey = ''; lastRingSaveAt = 0; lastOwnerRenewAt = 0;
        if (F.storage) { F.storage.remove(RING_KEY); F.storage.remove(RING_OWNER_KEY); }
      }
    }
  };
})(window);