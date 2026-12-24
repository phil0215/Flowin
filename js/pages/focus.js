/* 随心流 Flowin · 心流页（六模式 / 呼吸节奏 / 情绪 / 情绪提示 / 时长档位 / 60 点进度环 / 环境音 / 标签 / 每日目标）
 * 计时与呼吸算法与鸿蒙端 FlowModels 对齐；运行态放在模块级，切换页面不丢。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, U = F.util, store = F.store;
  var raf = (global.requestAnimationFrame || function (cb) { return setTimeout(function () { cb(Date.now()); }, 200); }).bind(global);
  var caf = (global.cancelAnimationFrame || clearTimeout).bind(global);

  var rt = {
    mode: 0, running: false, elapsedMs: 0, durationMs: 25 * 60000, remainMs: 25 * 60000,
    breathScale: 1.0, breathText: '准备', cycleProgress: 0, lastTickAt: 0,
    rhythmIndex: 0, moodIndex: DATA.defaultMoodIndex, tag: '专注'
  };
  var view = null;

  /* 会话持久化（刷新/重开浏览器不丢）：键 flowin.v2.focusSession，与鸿蒙端 flowin_flow 快照同构 */
  var SESSION_KEY = 'focusSession';
  var lastSaveAt = 0;
  var restored = false;
  var hbTimer = 0;
  /* 第二十三轮：同一浏览器多标签页只允许一个「会话拥有者」推进心流并结算/响铃/写记录。
   * 旧实现每个标签页各自恢复运行会话、各自 tick 到点 complete()，两个标签页会同时响铃并把同一次专注写成两条记录。
   * 拥有者用 flowin.v2.focusOwner 短租约（每 2 秒续期，8 秒过期）；其他标签页降级为观察者：
   * 只按 owner 落盘的 focusSession 镜像界面、不落盘不结算；任何操作会先接管拥有权，关闭/刷新页面后另一页可无缝接手。 */
  var OWNER_KEY = 'focusOwner';
  var OWNER_TTL_MS = 8000;
  var OWNER_RENEW_MS = 2000;
  var OWNER_FUTURE_TOL_MS = 60000;
  var TAB_ID = 'tab-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  var spectator = false;
  var lastOwnerRenewAt = 0;
  var lastForeignOwnerId = '';
  var lastOwnershipCheckAt = 0;
  // 清空/导入后置真：在用户下一次真实操作前，pagehide/cleanup/订阅回调都不得把空会话重新写回存储
  var dataResetGuard = false;

  /* 后台心跳：心流计数不能只靠 rAF（切路由 / 后台标签 rAF 会被暂停），
   * 只要在运行就由 250ms 定时器按 Date.now 推进，跨路由与后台照样到点完成。 */
  function startHeartbeat() {
    if (hbTimer) return;
    hbTimer = setInterval(function () {
      if (rt.running) tick(Date.now());
    }, 250);
  }
  function stopHeartbeat() {
    if (hbTimer) { clearInterval(hbTimer); hbTimer = 0; }
  }

  /* ---------------- 跨标签页会话拥有权 ---------------- */
  function readOwner() {
    if (!F.storage) return null;
    var o = F.storage.get(OWNER_KEY, null);
    if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !o.id) return null;
    var at = Number(o.at);
    if (!isFinite(at) || at <= 0) return null;
    return { id: o.id, at: at };
  }
  function isForeignOwner(o, now) {
    if (!o || o.id === TAB_ID) return false;
    if (o.at > now + OWNER_FUTURE_TOL_MS) return false;
    return now - o.at <= OWNER_TTL_MS;
  }
  function foreignOwnerActive(now) {
    var o = readOwner();
    return isForeignOwner(o, now) ? o : null;
  }
  function enforceOwnership(now) {
    var o = foreignOwnerActive(now);
    if (o) { demoteToFollower(now, o); return false; }
    claimOwnership(now, false);
    return true;
  }
  function claimOwnership(now, force) {
    if (!F.storage) return;
    now = now || Date.now();
    spectator = false;
    var cur = readOwner();
    var mine = !!(cur && cur.id === TAB_ID);
    if (!force && mine && now >= lastOwnerRenewAt && now - lastOwnerRenewAt < OWNER_RENEW_MS) return;
    lastOwnerRenewAt = now;
    F.storage.set(OWNER_KEY, { id: TAB_ID, at: now });
  }
  function releaseOwnership() {
    if (!F.storage) return;
    var o = readOwner();
    if (o && o.id === TAB_ID) F.storage.remove(OWNER_KEY);
    lastOwnerRenewAt = 0;
  }
  function stopFocusSideEffects() {
    try { if (F.audio && F.audio.stopAmbient) F.audio.stopAmbient(); } catch (e) {}
    try { if (F.wake && F.wake.release) F.wake.release('focus'); } catch (e) {}
  }
  function readSessionRaw() {
    if (!F.storage) return null;
    var s = F.storage.get(SESSION_KEY, null);
    return (s && typeof s === 'object') ? s : null;
  }

  /* 把另一标签页落盘的会话镜像到本页：按 savedAt 外推运行中已用时间，只更新界面，不写记录、不响铃、不写盘 */
  function applyRemoteSession(s, now) {
    if (!s) return false;
    var mode = Number(s.mode);
    if (!(mode >= 0 && mode < DATA.modes.length) || Math.floor(mode) !== mode) return false;
    var dur = Number(s.durationMs);
    var dflt = defaultMinutesFor(mode);
    if (!isFinite(dflt) || dflt < 1 || dflt > 120) dflt = 25;
    if (!(dur >= 60000 && dur <= 120 * 60000)) dur = dflt * 60000;
    var MAX_SAVED_MS = 999 * 3600 * 1000;
    var rawElapsed = Number(s.elapsedMs);
    var elapsedSaved = (isFinite(rawElapsed) && rawElapsed >= 0) ? Math.min(rawElapsed, MAX_SAVED_MS) : 0;
    var savedAt = Number(s.savedAt);
    if (!isFinite(savedAt) || savedAt <= 0) savedAt = 0;
    if (savedAt > now) savedAt = now;
    var away = savedAt > 0 ? Math.min(MAX_SAVED_MS, Math.max(0, now - savedAt)) : 0;
    var beforeSig = [rt.mode, rt.durationMs, rt.rhythmIndex, rt.moodIndex, rt.tag].join('|');
    rt.mode = mode;
    rt.rhythmIndex = U.clampInt(Number(s.rhythmIndex) || 0, 0, DATA.rhythms.length - 1);
    rt.moodIndex = U.clampInt(Number(s.moodIndex) || 0, 0, DATA.moods.length - 1);
    var defTag = mode === 0 ? '专注' : modeName(mode);
    var savedTag = typeof s.tag === 'string' ? s.tag : '';
    if (mode !== 0 && savedTag === '专注') savedTag = '';
    rt.tag = (savedTag && (DATA.tags.indexOf(savedTag) >= 0 || savedTag === defTag)) ? savedTag : defTag;
    rt.durationMs = dur;
    var runningNow = s.running === true;
    var el = Math.min(MAX_SAVED_MS, elapsedSaved + (runningNow ? away : 0));
    rt.lastTickAt = 0;
    if (F.timed(mode)) {
      if (el >= dur) {
        rt.elapsedMs = dur;
        rt.remainMs = 0;
        rt.running = false;
        rt.breathText = '完 成';
        rt.breathScale = 1;
        rt.cycleProgress = 0;
      } else {
        rt.elapsedMs = el;
        rt.remainMs = dur - el;
        rt.running = runningNow;
        rt.breathText = '准备';
      }
    } else {
      rt.elapsedMs = el;
      rt.running = runningNow;
      rt.remainMs = dur;
      var b = computeBreath(el);
      rt.breathScale = b.breathScale;
      rt.breathText = b.breathText;
      rt.cycleProgress = b.cycleProgress;
    }
    return beforeSig !== [rt.mode, rt.durationMs, rt.rhythmIndex, rt.moodIndex, rt.tag].join('|');
  }
  function refreshFocusUI(panelsChanged) {
    if (!view || !view.mounted) return;
    if (panelsChanged) syncPanels();
    updateFrameUI();
  }
  function syncFollower(now) {
    if (!F.storage) return false;
    var changed = applyRemoteSession(readSessionRaw(), now || Date.now());
    refreshFocusUI(changed);
    return changed;
  }
  function demoteToFollower(now, owner) {
    stopHeartbeat();
    spectator = true;
    lastOwnerRenewAt = 0;
    lastOwnershipCheckAt = now;
    lastForeignOwnerId = owner ? owner.id : lastForeignOwnerId;
    stopFocusSideEffects();
    syncFollower(now);
  }
  /* 观察者本地推进显示（不落盘、不结算）：拥有者每 2 秒落盘快照，中间靠这里让读秒/呼吸动画保持连续 */
  function advanceFollower(now) {
    if (!spectator || !rt.running) return;
    if (!rt.lastTickAt) { rt.lastTickAt = now; return; }
    var delta = now - rt.lastTickAt;
    rt.lastTickAt = now;
    if (delta <= 0) return;
    rt.elapsedMs += delta;
    var b = computeBreath(rt.elapsedMs);
    rt.breathScale = b.breathScale;
    rt.breathText = b.breathText;
    rt.cycleProgress = b.cycleProgress;
    if (F.timed(rt.mode)) {
      rt.remainMs = rt.durationMs - rt.elapsedMs;
      if (rt.remainMs <= 0) {
        rt.remainMs = 0;
        rt.running = false;
        rt.lastTickAt = 0;
        rt.breathText = '完 成';
        rt.breathScale = 1;
      }
    }
  }
  /* 观察者接管：拥有者标签页关闭/失联（租约过期）时，由仍在心流页的观察者继续推进，不重开一轮也不丢进度 */
  function maybeTakeOverFromFollower(now) {
    if (!spectator) return false;
    if (foreignOwnerActive(now)) return false;
    var s = readSessionRaw();
    if (!s) { resetForDataReset(); return false; } // 会话键消失 = 另一页清空/导入数据，不能借 watchdog 复活
    if (s.running !== true) { spectator = false; lastForeignOwnerId = ''; return false; }
    var rawSavedAt = Number(s.savedAt);
    var savedAt = (isFinite(rawSavedAt) && rawSavedAt > 0) ? Math.min(rawSavedAt, now) : now;
    if (now - savedAt > OWNER_TTL_MS + 4000) { spectator = false; return false; }
    // 先把磁盘最新快照（含离开期间）补算进 rt，再接管拥有权
    var changed = applyRemoteSession(s, now);
    var dur = rt.durationMs;
    spectator = false;
    lastForeignOwnerId = '';
    if (F.timed(rt.mode) && rt.elapsedMs >= dur) {
      rt.elapsedMs = dur;
      rt.remainMs = 0;
      rt.running = true;
      var doneAt = savedAt + Math.max(0, dur - Math.min(Number(s.elapsedMs) || 0, dur));
      // 已到点时按真实完成时刻收口一次（此时才写记录、响铃一次）
      claimOwnership(now, true);
      rt.lastTickAt = 0;
      complete(doneAt);
      refreshFocusUI(changed);
      return true;
    }
    claimOwnership(now, true);
    if (rt.running) {
      rt.lastTickAt = now;
      startHeartbeat();
      try { if (F.wake && F.wake.request) F.wake.request('focus'); } catch (e) {}
      syncAmbient();
    }
    refreshFocusUI(changed);
    return true;
  }
  /* 本页要执行任何会改会话的操作前先接管；若原来是观察者，先把最新快照与本地外推对齐 */
  function takeOverForMutation(now) {
    now = now || Date.now();
    dataResetGuard = false;
    if (spectator) {
      advanceFollower(now);
      spectator = false;
      lastForeignOwnerId = '';
    }
    claimOwnership(now, true);
    if (rt.running) {
      if (!rt.lastTickAt) rt.lastTickAt = now;
      startHeartbeat();
      try { if (F.wake && F.wake.request) F.wake.request('focus'); } catch (e) {}
      syncAmbient();
    } else stopHeartbeat();
  }
  function onFocusStorage(e) {
    if (!e || !F.storage) return;
    try { if (e.storageArea && global.localStorage && e.storageArea !== global.localStorage) return; } catch (err) {}
    var prefix = F.storage.prefix || (DATA.storagePrefix || 'flowin.v2.');
    var key = e.key;
    if (key === null) {
      // localStorage.clear()：别的标签页清空全部数据，本页必须复位运行态/所选模式并上锁，之后不得写回旧快照
      resetForDataReset();
      return;
    }
    if (typeof key !== 'string' || key.indexOf(prefix) !== 0) return;
    var name = key.slice(prefix.length);
    if (name !== OWNER_KEY && name !== SESSION_KEY) return;
    var now = Date.now();
    if (name === OWNER_KEY) {
      var o = readOwner();
      if (o && o.id !== TAB_ID) {
        if (isForeignOwner(o, now)) {
          if (spectator && lastForeignOwnerId === o.id) return; // 只是拥有者每 2 秒续租，无需重算
          if (rt.running) stopHeartbeat();
          spectator = true;
          lastOwnerRenewAt = 0;
          lastOwnershipCheckAt = now;
          lastForeignOwnerId = o.id;
          stopFocusSideEffects();
          syncFollower(now);
        }
        return;
      }
      if (!o) {
        lastForeignOwnerId = '';
        if (spectator) {
          lastOwnershipCheckAt = now;
          if (!maybeTakeOverFromFollower(now)) { syncFollower(now); }
        } else if (rt.running) {
          // 本页正持有运行会话，拥有权却被另一页移除：只可能是那页清空/导入了数据，立刻停表复位
          resetForDataReset();
        }
      }
      return;
    }
    // SESSION_KEY 变化：会话键被删 = 另一页清空/导入数据，本页复位不复活；否则观察者镜像、空闲页发现外页开跑则降级跟随
    var diskSession = readSessionRaw();
    if (!diskSession) {
      // 会话键被删 = 另一页清空/导入数据：哪怕本页只是空闲停在某个模式，也回到初始模式并上锁不复活
      resetForDataReset();
      return;
    }
    if (spectator) {
      syncFollower(now);
      return;
    }
    if (!rt.running) {
      var fo = foreignOwnerActive(now);
      if (fo) {
        spectator = true;
        lastForeignOwnerId = fo.id;
        lastOwnershipCheckAt = now;
        stopHeartbeat();
        stopFocusSideEffects();
        syncFollower(now);
      }
    }
  }
  if (global.addEventListener) global.addEventListener('storage', onFocusStorage);

  function settings() { return store.get('settings'); }
  function modeOf(mode) { return DATA.modes[mode] || DATA.modes[0]; }
  function modeName(mode) { return modeOf(mode).name; }
  /* 记录标签：专注模式用用户选的专注标签；休息 / 睡眠不冒用「专注」，默认记模式名（休息 / 睡眠） */
  function recordTag(mode, tag) {
    if (typeof tag === 'string' && tag && !(mode !== 0 && tag === '专注')) return tag;
    return mode === 0 ? '专注' : modeName(mode);
  }
  /* 标签选项：专注模式用原标签表；休息/睡眠把模式名作为默认项显示出来，并去掉会误导的「专注」 */
  function tagsForMode(mode) {
    if (mode === 0) return DATA.tags;
    var def = modeName(mode);
    return [def].concat(DATA.tags.filter(function (t) { return t !== '专注' && t !== def; }));
  }

  function defaultMinutesFor(mode) {
    var s = settings();
    if (mode === 0) return U.clampInt(s.focusMin, 1, 120);
    if (mode === 2) return U.clampInt(s.restMin, 1, 120);
    if (mode === 4) return U.clampInt(s.sleepMin, 1, 120);
    return 10;
  }

  /* 计时型固定 吸 4 · 屏 2 · 呼 6；非计时型用所选节奏（含箱式第二段屏息） */
  function flowRhythmParams() {
    if (F.timed(rt.mode)) return DATA.timedRhythm;
    var i = U.clampInt(rt.rhythmIndex, 0, DATA.rhythms.length - 1);
    return DATA.rhythms[i];
  }
  function rhythmText(p) {
    p = p || flowRhythmParams();
    var text = '吸 ' + p.inhale + ' · 屏 ' + p.hold + ' · 呼 ' + p.exhale;
    if (p.hold2 > 0) text += ' · 屏 ' + p.hold2;
    return text;
  }
  function hintText() {
    if (rt.mode === 5) {
      var idx = U.clampInt(rt.moodIndex, 0, DATA.moods.length - 1);
      return DATA.moods[idx].tip;
    }
    return modeOf(rt.mode).subtitle;
  }
  function progress() {
    if (F.timed(rt.mode)) {
      if (rt.durationMs <= 0) return 0;
      return U.clamp(1 - rt.remainMs / rt.durationMs, 0, 1);
    }
    return U.clamp(rt.cycleProgress, 0, 1);
  }
  function timeText() {
    var timed = F.timed(rt.mode);
    var total = timed ? Math.ceil(rt.remainMs / 1000) : Math.floor(rt.elapsedMs / 1000);
    if (total < 0) total = 0;
    return U.pad(Math.floor(total / 60)) + ':' + U.pad(total % 60);
  }
  /* 与鸿蒙端 computeBreath 同款曲线：scale = 0.86 + 0.30 * ease，吸/屏/呼/第二段屏 */
  function computeBreath(elapsedMs) {
    var p = flowRhythmParams();
    var cycleMs = (p.inhale + p.hold + p.exhale + p.hold2) * 1000;
    var inhaleMs = p.inhale * 1000, holdMs = p.hold * 1000, exhaleMs = p.exhale * 1000;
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

  function statusText() {
    if (rt.running) return F.timed(rt.mode) ? modeName(rt.mode) + '中 · ' + rhythmText() : '进行中 · ' + rhythmText();
    if (F.timed(rt.mode) && rt.elapsedMs > 0 && rt.remainMs <= 0) return '已完成';
    if (rt.elapsedMs > 0) return '已暂停 · ' + rhythmText();
    return '准备开始 · ' + rhythmText();
  }

  /* ---------------- 会话持久化 ---------------- */
  function saveSession(force) {
    if (!F.storage) return;
    // 观察者只读跟随拥有者，任何情况下都不能回写会话（否则会用旧进度覆盖正在运行的那一页）
    if (spectator) return;
    // 清空全部数据 / 导入备份之后，空闲快照不得被 pagehide/cleanup 写回存储
    if (dataResetGuard) return;
    // 平行第十一轮：还没恢复过（直接落在别的页面）时 rt 只是默认空态，绝不能写回 focusSession
    if (!restored) return;
    var now = Date.now();
    if (!force && now - lastSaveAt < 2000) return;
    lastSaveAt = now;
    /* 第十三轮：后台标签被节流 / 合盖休眠 / 关页时，距离上一次 tick 可能已过了几十秒到几分钟。
     * 落盘不能再写滞后的 rt.elapsedMs（否则 savedAt=now 把这段真实时间吃掉，刷新恢复后凭空少一截）；
     * 按 lastTickAt 补上真实经过时间，计时型封顶到 durationMs（溢出由恢复时按完成时刻补记收口）。 */
    var elapsedOut = rt.elapsedMs;
    if (rt.running && rt.lastTickAt > 0) elapsedOut += Math.max(0, now - rt.lastTickAt);
    if (F.timed(rt.mode)) elapsedOut = Math.min(elapsedOut, rt.durationMs);
    if (!isFinite(elapsedOut) || elapsedOut < 0) elapsedOut = rt.elapsedMs;
    F.storage.set(SESSION_KEY, {
      mode: rt.mode, running: rt.running, elapsedMs: Math.round(elapsedOut), durationMs: rt.durationMs,
      rhythmIndex: rt.rhythmIndex, moodIndex: rt.moodIndex, tag: rt.tag, savedAt: now
    });
  }

  /* 关页/切后台兜底落盘：磁盘里已没有会话键（另一页清空/导入数据）时绝不把本页旧状态复活；
   * 空闲态也不额外制造空会话键，保持存储干净。 */
  function flushSession() {
    if (!F.storage || spectator || dataResetGuard || !restored) return;
    var disk = readSessionRaw();
    if (!disk) {
      if (rt.running || rt.elapsedMs > 0) resetForDataReset();
      return;
    }
    saveSession(true);
  }

  /* 刷新/重开浏览器后恢复上次会话：运行中的按真实离开时间补算；离开期间已到点则按完成时刻补记一条 */
  function restoreSession() {
    if (restored) return;
    restored = true;
    if (!F.storage) return;
    var s = F.storage.get(SESSION_KEY, null);
    if (!s || typeof s !== 'object') return;
    var mode = Number(s.mode);
    if (!(mode >= 0 && mode < DATA.modes.length) || Math.floor(mode) !== mode) return;
    var dur = Number(s.durationMs);
    var dflt = defaultMinutesFor(mode);
    if (!isFinite(dflt) || dflt < 1 || dflt > 120) dflt = 25;
    if (!(dur >= 60000 && dur <= 120 * 60000)) dur = dflt * 60000;
    // 坏存档防线：Infinity/NaN 不能进入计时与完成时刻；先夹到约 41 天上限，防 1e308 撑爆显示/日期。
    var nowTs = Date.now();
    var MAX_SAVED_MS = 999 * 3600 * 1000;
    var rawElapsed = Number(s.elapsedMs);
    var elapsedSaved = (isFinite(rawElapsed) && rawElapsed >= 0) ? Math.min(rawElapsed, MAX_SAVED_MS) : 0;
    var savedAt = Number(s.savedAt);
    if (!isFinite(savedAt) || savedAt <= 0) savedAt = 0;
    if (savedAt > nowTs) savedAt = nowTs; // 时钟回拨/未来 savedAt：夹到当前，不能让完成记录落到未来或把离开时长算成 0 锁死
    var away = savedAt > 0 ? Math.min(MAX_SAVED_MS, Math.max(0, nowTs - savedAt)) : 0;
    /* 第二十三轮：另一个标签页持有运行中的会话时，本页只做观察者——绝不重复挂心跳、到点重复 complete() */
    var followOwner = foreignOwnerActive(nowTs);
    spectator = !!(followOwner && s.running === true);
    lastForeignOwnerId = followOwner ? followOwner.id : '';
    lastOwnershipCheckAt = nowTs;
    lastOwnerRenewAt = 0;
    rt.mode = mode;
    rt.rhythmIndex = U.clampInt(Number(s.rhythmIndex) || 0, 0, DATA.rhythms.length - 1);
    rt.moodIndex = U.clampInt(Number(s.moodIndex) || 0, 0, DATA.moods.length - 1);
    var defTag = mode === 0 ? '专注' : modeName(mode);
    var savedTag = typeof s.tag === 'string' ? s.tag : '';
    if (mode !== 0 && savedTag === '专注') savedTag = ''; // 旧版本把休息/睡眠也记成「专注」标签，恢复时归一为模式名
    rt.tag = (savedTag && (DATA.tags.indexOf(savedTag) >= 0 || savedTag === defTag)) ? savedTag : defTag;
    rt.durationMs = dur;
    rt.lastTickAt = 0;
    rt.breathScale = 1;
    rt.cycleProgress = 0;
    if (F.timed(mode)) {
      if (s.running === true) {
        var elapsed = Math.min(MAX_SAVED_MS, elapsedSaved + away);
        if (elapsed >= dur) {
          rt.elapsedMs = dur;
          rt.remainMs = 0;
          rt.running = false;
          rt.lastTickAt = 0;
          rt.breathText = '完 成';
          if (!spectator) {
            // 观察者不结算：持有者会在毫秒级内完成并写记录；此刻重复写就是双记录
            var doneAt = savedAt > 0 ? savedAt + Math.max(0, dur - Math.min(elapsedSaved, dur)) : Date.now();
            var rec = { ts: doneAt, mode: mode, minutes: Math.max(1, Math.round(dur / 60000)), tag: recordTag(mode, rt.tag) };
            store.update('records', function (list) { return [rec].concat(list || []).slice(0, 10000); });
          }
        } else {
          // 第九轮：恢复即把离开期间算进 elapsedMs 并置 lastTickAt=0，随后正常 tick 只累计新时间；
          // 旧实现先保留旧 elapsed 并把 lastTickAt 设为 savedAt，若在首帧前切路由 cleanup 强行
          // saveSession(true)，会把「旧 elapsed + 新 savedAt」写回，等于把离开期间的时间抹掉。
          rt.elapsedMs = elapsed;
          rt.remainMs = dur - elapsed;
          rt.running = true;
          rt.lastTickAt = 0;
          rt.breathText = '准备';
        }
      } else {
        rt.elapsedMs = Math.min(elapsedSaved, dur);
        rt.remainMs = Math.max(0, dur - rt.elapsedMs);
        rt.running = false;
        rt.breathText = rt.remainMs <= 0 && elapsedSaved >= dur ? '完 成' : '准备';
      }
    } else {
      var el2 = Math.min(MAX_SAVED_MS, elapsedSaved + (s.running === true ? away : 0));
      rt.elapsedMs = el2;
      rt.running = s.running === true;
      rt.remainMs = dur;
      rt.breathText = '准备';
      if (rt.running) {
        var b = computeBreath(el2);
        rt.breathScale = b.breathScale;
        rt.breathText = b.breathText;
        rt.cycleProgress = b.cycleProgress;
      }
    }
    // 恢复为运行态时立刻挂上后台心跳（即使还没挂载 / 已切到别的路由也照常走）；
    // 并立刻写回补算后的 elapsed，避免下次刷新拿旧 savedAt 重复补算离开时间（与鸿蒙端一致）。
    // 观察者（另一标签页正在运行）不挂心跳、不写盘、不占音响/常亮。
    if (rt.running && !spectator) {
      claimOwnership(Date.now(), true);
      startHeartbeat();
    }
    if (!spectator) saveSession(true);
  }

  /* ---------------- 运行 ---------------- */
  function syncAll() {
    if (!view || !view.mounted) return;
    syncPanels();
    updateFrameUI();
  }

  function tick(now) {
    if (!rt.running || spectator) return;
    // 另一个标签页抢先接管（用户在那页点了暂停/重置/继续）时，本页在下一个 250ms 心跳就让位：
    // 停掉心跳/环境音/常亮，转为只读镜像，避免两页同时结算或同时响铃。
    if (!enforceOwnership(now)) return;
    if (!rt.lastTickAt) { rt.lastTickAt = now; return; }
    var delta = now - rt.lastTickAt;
    rt.lastTickAt = now;
    if (delta <= 0) return;
    rt.elapsedMs += delta;
    var b = computeBreath(rt.elapsedMs);
    rt.breathScale = b.breathScale;
    rt.breathText = b.breathText;
    rt.cycleProgress = b.cycleProgress;
    if (F.timed(rt.mode)) {
      rt.remainMs = rt.durationMs - rt.elapsedMs;
      if (rt.remainMs <= 0) {
        // 后台标签被节流（隐藏 >5 分钟回调可能晚到）：按溢出量回推真实完成时刻，记录时间不漂移
        var doneAt = now - Math.max(0, rt.elapsedMs - rt.durationMs);
        rt.remainMs = 0;
        complete(doneAt);
      }
    }
    saveSession(false);
  }

  function complete(doneAt) {
    rt.running = false;
    stopHeartbeat();
    rt.lastTickAt = 0;
    rt.remainMs = 0;
    rt.breathText = '完 成';
    rt.breathScale = 1;
    var s = settings();
    var minutes = Math.max(1, Math.round(rt.durationMs / 60000));
    var ts = (typeof doneAt === 'number' && isFinite(doneAt) && doneAt > 0) ? Math.round(doneAt) : Date.now();
    var rec = { ts: ts, mode: rt.mode, minutes: minutes, tag: recordTag(rt.mode, rt.tag) };
    store.update('records', function (list) { return [rec].concat(list || []).slice(0, 10000); });
    F.audio.stopAmbient();
    F.wake.release('focus');
    if (s.soundEnabled) F.audio.chime();
    F.notify.vibrate([60, 40, 60]);
    F.notify.show('心流完成', modeName(rt.mode) + ' · ' + minutes + ' 分钟', { tag: 'flowin-done' });
    F.ui.toast('完成一次' + modeName(rt.mode) + ' · ' + minutes + ' 分钟', { type: 'ok' });
    saveSession(true);
    // 先落盘结束态再释放租约：观察者收到后立刻解锁可操作，不会趁旧运行态误接管重跑一轮
    releaseOwnership();
    if (view && view.mounted) renderHead();
  }

  function startFlow() {
    if (rt.running) return;
    if (F.timed(rt.mode) && rt.elapsedMs > 0 && rt.remainMs <= 0) {
      // 第十五轮：完成态点「开始」重新来一轮时，按「当前设置里的默认时长」而不是上一轮的旧 durationMs，
      // 否则用户在设置页把默认专注 25→35 后再点开始，仍会跑 25 分钟（完成态展示本身保持不变）。
      var nextDef = defaultMinutesFor(rt.mode) * 60000;
      if (nextDef > 0) rt.durationMs = nextDef;
      rt.elapsedMs = 0; rt.remainMs = rt.durationMs;
      rt.breathText = '准备'; rt.breathScale = 1; rt.cycleProgress = 0;
    }
    // 可能是观察者在本页点「开始/继续」：先接管会话拥有权，另一页会在下个心跳自动让位
    dataResetGuard = false;
    if (spectator) { spectator = false; lastForeignOwnerId = ''; }
    claimOwnership(Date.now(), true);
    rt.running = true;
    // 第十三轮：开始/继续即以此刻为结算锚点（不再等首个 tick 才锚定）——
    // 刚点开始就切后台/关页时，saveSession 也能按 now - lastTickAt 把这段时间如实落盘。
    rt.lastTickAt = Date.now();
    startHeartbeat();
    var s = settings();
    F.audio.unlock();
    if (s.soundEnabled && s.soundscape !== 'none') F.audio.setAmbient(s.soundscape, s.soundVolume);
    F.wake.request('focus');
    saveSession(true);
    syncAll();
  }
  function pauseFlow() {
    if (!rt.running) return;
    // 观察者在本页点暂停：先接管拥有权，再按本页已外推的进度结算并落盘，原拥有者随心跳自动降级
    if (spectator) takeOverForMutation(Date.now());
    // 第十三轮：先把「上次 tick → 点击暂停」之间的真实时间结算掉（后台节流回来立刻点暂停 / rAF 还没跑到时也不能丢）；
    // 若这一步正好到点，tick 内 complete() 已把运行态收口并刷新界面，这里直接返回即可。
    if (rt.lastTickAt > 0) tick(Date.now());
    if (!rt.running) return;
    // tick 内若发现另一页已抢先接管，本页已被降级；用户此刻的暂停意图仍然有效，接管后继续收口
    if (spectator) takeOverForMutation(Date.now());
    rt.running = false;
    stopHeartbeat();
    rt.lastTickAt = 0;
    F.audio.stopAmbient();
    F.wake.release('focus');
    saveSession(true);
    syncAll();
  }
  function toggleFlow() { if (rt.running) pauseFlow(); else startFlow(); }

  /* 运行中心流的环境音必须始终与 settings 一致：
   * 例如在心流运行时去设置页「恢复默认设置」（soundscape=none）或从后台/别的页面改了设置，
   * 回到心流后不能出现「界面选着无、耳边还在下雨」；刷新恢复的运行会话也要把已选环境音接上。 */
  function syncAmbient() {
    if (spectator || !rt.running || !F.audio) return;
    var s = settings();
    var want = s.soundscape || 'none';
    if (want === 'none' || s.soundEnabled === false) {
      if (F.audio.currentAmbient() !== 'none' || F.audio.isPlaying()) F.audio.stopAmbient();
      return;
    }
    var vol = typeof s.soundVolume === 'number' && isFinite(s.soundVolume) ? s.soundVolume : 0.5;
    if (F.audio.currentAmbient() !== want || Math.abs(F.audio.volume() - vol) > 0.001) {
      F.audio.setAmbient(want, vol);
    }
  }

  /* 第十三轮：未开始（elapsed=0，未运行）时，心流的默认时长 / 默认呼吸节奏以 settings 为准。
   * 旧实现只在「心流页挂着且 settings 变化」时才同步——在设置页改完默认值再回心流（或直接落在设置页启动后去心流），
   * 会看到旧的 25 分钟 / 旧节奏，与设置页自相矛盾。mount 时调用一次，settings 订阅里也走这一份；
   * 暂停中（elapsed>0）与已完成（remain<=0）的状态一律不碰，保持原有进度/完成态语义。 */
  function syncIdleDefaults(s) {
    if (!s || rt.running || rt.elapsedMs !== 0) return;
    if (F.timed(rt.mode)) {
      var def = defaultMinutesFor(rt.mode) * 60000;
      if (def > 0 && def !== rt.durationMs) { rt.durationMs = def; rt.remainMs = def; }
    } else {
      rt.rhythmIndex = U.clampInt(s.rhythm, 0, DATA.rhythms.length - 1);
    }
  }

  /* 第十三轮：运行中的心流在别的页面改了设置（典型：设置页「恢复默认设置」把 soundscape 归零、关掉声音），
   * 旧实现只在心流页挂载时订阅 settings → 人在设置页时耳边还在下雨；这里在模块级再挂一份，任何页面改设置都即时同步。 */
  if (store && store.subscribe) store.subscribe('settings', function () { syncAmbient(); });

  function resetFlow() {
    dataResetGuard = false;
    // 观察者在别的页面点重置也要接管，否则只是本地清空、拥有者那页仍继续运行并回写
    if (spectator) { spectator = false; lastForeignOwnerId = ''; claimOwnership(Date.now(), true); }
    stopHeartbeat();
    rt.running = false;
    rt.lastTickAt = 0;
    rt.elapsedMs = 0;
    var def = defaultMinutesFor(rt.mode);
    if (!isFinite(def) || def < 1 || def > 120) def = 25;
    rt.durationMs = def * 60000;
    rt.remainMs = rt.durationMs;
    rt.breathScale = 1.0;
    rt.breathText = '准备';
    rt.cycleProgress = 0;
    F.audio.stopAmbient();
    F.wake.release('focus');
    saveSession(true);
    // 重置已落盘（running=false）后才释放租约，另一标签页观察者立即解除只读跟随，不必等 8 秒 TTL
    releaseOwnership();
    syncAll();
  }

  /* 当前是否有“未完成的本次进度”：运行中、非计时已走时间、或计时暂停且未到点 */
  function hasActiveProgress() {
    if (rt.running) return true;
    if (rt.elapsedMs <= 0) return false;
    return !F.timed(rt.mode) || rt.remainMs > 0;
  }
  var resetPending = false;
  function requestReset() {
    if (!hasActiveProgress()) { resetFlow(); return; }
    if (resetPending) return;
    resetPending = true;
    F.ui.confirm({
      title: '重置心流',
      body: '将清空本次「' + modeName(rt.mode) + '」的进度并恢复默认时长，无法恢复。',
      okText: '重置', danger: true
    }).then(function (ok) {
      resetPending = false;
      if (!ok) return;
      // 确认框打开期间另一页清空了全部数据：守卫已置起，不能再 resetFlow() 把空会话写回复活存储
      if (dataResetGuard) return;
      resetFlow();
    });
  }

  /* 清空全部数据 / 导入备份后：复位内存运行态，不把旧会话写回存储 */
  function resetForDataReset() {
    stopHeartbeat();
    releaseOwnership();
    dataResetGuard = true;
    spectator = false;
    lastForeignOwnerId = '';
    lastOwnerRenewAt = 0;
    rt.running = false;
    rt.mode = 0;
    rt.elapsedMs = 0;
    rt.lastTickAt = 0;
    rt.breathScale = 1.0;
    rt.breathText = '准备';
    rt.cycleProgress = 0;
    rt.rhythmIndex = 0;
    rt.moodIndex = DATA.defaultMoodIndex;
    rt.tag = '专注';
    var def = defaultMinutesFor(0);
    if (!isFinite(def) || def < 1 || def > 120) def = 25;
    rt.durationMs = def * 60000;
    rt.remainMs = rt.durationMs;
    lastSaveAt = 0;
    F.audio.stopAmbient();
    F.wake.release('focus');
    syncAll();
  }

  function setMode(mode) {
    mode = Number(mode);
    if (!(mode >= 0 && mode < DATA.modes.length) || Math.floor(mode) !== mode || mode === rt.mode) return;
    if (spectator) { spectator = false; lastForeignOwnerId = ''; claimOwnership(Date.now(), true); }
    rt.running = false;
    rt.mode = mode;
    // 切模式时标签回到该模式的默认语义：专注→专注；休息/睡眠→模式名，避免把休息记成「专注」标签
    rt.tag = mode === 0 ? '专注' : modeName(mode);
    if (!F.timed(mode)) rt.rhythmIndex = U.clampInt(settings().rhythm, 0, DATA.rhythms.length - 1);
    resetFlow();
  }
  function applyDuration(nextMinutes) {
    if (rt.running || !F.timed(rt.mode)) return;
    // 暂停中仍有未完成进度时不允许改时长，避免静默清空已走时间
    if (rt.elapsedMs > 0 && rt.remainMs > 0) return;
    dataResetGuard = false;
    if (spectator) { spectator = false; lastForeignOwnerId = ''; claimOwnership(Date.now(), true); }
    nextMinutes = U.clampInt(nextMinutes, 1, 120);
    rt.durationMs = nextMinutes * 60000;
    rt.remainMs = rt.durationMs;
    rt.elapsedMs = 0;
    rt.breathText = '准备';
    rt.breathScale = 1;
    rt.cycleProgress = 0;
    var key = modeOf(rt.mode).minKey;
    if (key) {
      store.update('settings', function (s) { var o = Object.assign({}, s); o[key] = nextMinutes; return o; });
    }
    saveSession(true);
    syncAll();
  }
  function stepDuration(delta) {
    if (rt.running || !F.timed(rt.mode)) return;
    applyDuration(F.adjustMinutes(Math.round(rt.durationMs / 60000), delta));
  }
  function selectRhythm(i) {
    if (F.timed(rt.mode)) return;
    dataResetGuard = false;
    if (spectator) takeOverForMutation(Date.now());
    i = U.clampInt(i, 0, DATA.rhythms.length - 1);
    rt.rhythmIndex = i;
    // 第九轮：换节奏不再把暂停中的正计时清零。保留 elapsedMs，只按新节奏重算当前相位；
    // 未开始（elapsed=0）才回到“准备”。运行中同样立即重算相位，避免等下一帧闪一下旧文案。
    if (rt.elapsedMs > 0) {
      var b = computeBreath(rt.elapsedMs);
      rt.breathScale = b.breathScale;
      rt.breathText = b.breathText;
      rt.cycleProgress = b.cycleProgress;
    } else {
      rt.breathText = '准备'; rt.breathScale = 1; rt.cycleProgress = 0;
    }
    store.update('settings', function (s) { var o = Object.assign({}, s); o.rhythm = i; return o; });
    saveSession(true);
    syncAll();
  }

  /* ---------------- 页面渲染 ---------------- */
  function renderModes() {
    var host = q('focusModes');
    if (!host) return;
    var sig = DATA.modes.map(function (m) { return m.id + ':' + m.name; }).join('\u0001');
    // 页签按钮原地更新，不再每次 syncPanels 都重建整组 DOM：既保留键盘焦点，也避免拖音量时反复重排。
    if (host.getAttribute('data-modes-sig') !== sig) {
      host.setAttribute('data-modes-sig', sig);
      host.innerHTML = DATA.modes.map(function (m) {
        return '<button type="button" role="tab" id="focusMode-' + m.id + '" class="mode-chip" data-mode="' + m.id + '" aria-controls="focusStage">' + U.esc(m.name) + '</button>';
      }).join('');
    }
    U.$$('button[role="tab"]', host).forEach(function (b, i) {
      var active = DATA.modes[i].id === rt.mode;
      if (b.classList.contains('active') !== active) b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
      b.setAttribute('tabindex', active ? '0' : '-1');
    });
    var stage = q('focusStage');
    if (stage) stage.setAttribute('aria-labelledby', 'focusMode-' + rt.mode);
  }

  /* 通用 chip 行：选项集合不变时只更新 active / disabled / aria-pressed，保留原按钮与焦点；
   * 避免滑一次音量就把时长、节奏、情绪、标签、环境音五组按钮全部 innerHTML 重写。 */
  function renderChipRow(host, attr, items) {
    if (!host) return;
    var sig = items.map(function (it) { return String(it.key); }).join('\u0001');
    if (host.getAttribute('data-chip-sig') !== sig) {
      host.setAttribute('data-chip-sig', sig);
      host.innerHTML = items.map(function (it) {
        return '<button type="button" class="chip" data-' + attr + '="' + U.esc(String(it.key)) + '"' +
          (it.ariaLabel ? ' aria-label="' + U.esc(it.ariaLabel) + '"' : '') + '>' + U.esc(it.label) + '</button>';
      }).join('');
    }
    U.$$('button[data-' + attr + ']', host).forEach(function (b, i) {
      var it = items[i];
      var on = !!it.active;
      if (b.classList.contains('active') !== on) b.classList.toggle('active', on);
      if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
      if (it.disabled !== undefined && b.disabled !== !!it.disabled) b.disabled = !!it.disabled;
      if (b.textContent !== it.label) b.textContent = it.label;
      if (it.ariaLabel && b.getAttribute('aria-label') !== it.ariaLabel) b.setAttribute('aria-label', it.ariaLabel);
    });
  }

  function syncPanels() {
    var timed = F.timed(rt.mode);
    var s = settings();
    var mins = Math.round(rt.durationMs / 60000);
    toggle(q('panelDuration'), timed);
    toggle(q('panelRhythm'), rt.mode === 1 || rt.mode === 3); // 呼吸节奏：深呼吸 / 放松
    toggle(q('panelMood'), rt.mode === 5);
    toggle(q('panelTag'), timed);
    // 平板双列侧栏：只有可见卡片为奇数时（3 张）才让环境音卡整行，避免未计时模式 2 张卡时右半边留空洞
    if (q('focusSide')) {
      var vis = 0;
      U.$$('.focus-side > .side-card', view.el).forEach(function (card) { if (!card.classList.contains('hidden')) vis++; });
      q('focusSide').classList.toggle('side-ambient-wide', vis % 2 === 1);
    }

    q('durVal').textContent = mins + ' 分钟';
    var lockDuration = rt.running || (rt.elapsedMs > 0 && (!timed || rt.remainMs > 0));
    q('durMinus').disabled = lockDuration || mins <= 1;
    q('durPlus').disabled = lockDuration || mins >= 120;
    renderChipRow(q('durPresets'), 'min', DATA.quickMinutes.map(function (m) {
      return { key: m, label: String(m), ariaLabel: m + ' 分钟', active: m === mins, disabled: lockDuration };
    }));
    q('durHint').textContent = '呼吸 ' + rhythmText(DATA.timedRhythm);

    renderChipRow(q('rhythmSeg'), 'rhythm', DATA.rhythms.map(function (r, i) {
      return { key: i, label: r.name, active: i === rt.rhythmIndex };
    }));
    q('rhythmInfo').textContent = '当前节奏：' + DATA.rhythms[U.clampInt(rt.rhythmIndex, 0, DATA.rhythms.length - 1)].name + '（' + rhythmText() + '）';

    renderChipRow(q('moodSeg'), 'mood', DATA.moods.map(function (m, i) {
      return { key: i, label: m.name, active: i === rt.moodIndex };
    }));
    q('moodTip').textContent = DATA.moods[U.clampInt(rt.moodIndex, 0, DATA.moods.length - 1)].tip;

    var tagTitle = q('tagTitle');
    if (tagTitle) tagTitle.textContent = rt.mode === 0 ? '专注标签' : '记录标签';
    renderChipRow(q('tagSeg'), 'tag', tagsForMode(rt.mode).map(function (t) {
      return { key: t, label: t, active: t === rt.tag };
    }));

    renderChipRow(q('ambSeg'), 'amb', DATA.soundscapes.map(function (sd) {
      return { key: sd.key, label: sd.name, active: sd.key === s.soundscape };
    }));
    // 不能用 || 兜底：音量拖到 0（静音）是合法值，`0 || 0.5` 会让滑块一跳回 50%
    var vol01 = typeof s.soundVolume === 'number' && isFinite(s.soundVolume) ? U.clamp(s.soundVolume, 0, 1) : 0.5;
    var volPct = Math.round(vol01 * 100);
    q('ambVol').value = volPct;
    if (q('ambVolVal')) q('ambVolVal').textContent = volPct + '%';
    renderModes();
  }

  function toggle(el, show) {
    if (!el) return;
    el.classList.toggle('hidden', !show);
  }

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }
  function updateFrameUI() {
    if (!view || !view.mounted) return;
    // rAF 每帧都会进来：只在文案/变换真的变了才写 DOM，暂停或未开始时不再空写 6 个节点
    setText(q('flowTime'), timeText());
    var ft = q('flowTime');
    var ftLabel = F.timed(rt.mode) ? '心流剩余时间' : '心流已用时间';
    if (ft && ft.getAttribute('aria-label') !== ftLabel) ft.setAttribute('aria-label', ftLabel);
    setText(q('breathText'), rt.breathText);
    var orb = q('orb');
    var tf = 'scale(' + rt.breathScale.toFixed(3) + ')';
    if (orb && orb.style.transform !== tf) orb.style.transform = tf;
    setText(q('flowStatus'), statusText());
    setText(q('hintText'), hintText());
    var paused = rt.elapsedMs > 0 && (!F.timed(rt.mode) || rt.remainMs > 0);
    setText(q('btnFlowToggle'), rt.running ? '暂停' : (paused ? '继续' : '开始'));
    F.ring.update(q('orbRing'), progress(), settings().progressMode);
  }

  function renderHead() {
    if (!view || !view.mounted) return;
    var records = store.get('records') || [];
    var s = settings();
    var now = Date.now();
    var today = F.stats.todayMinutes(records, now);
    var goal = s.dailyGoal || 60;
    var st = F.stats.streak(records, now);
    q('fTodayMin').textContent = String(today);
    q('fGoal').textContent = String(goal);
    q('fGoalBar').style.width = Math.min(100, Math.round(today / goal * 100)) + '%';
    // 第十五轮：今日目标达成时在数字旁亮出「已达成」徽标（原先达成与未达成只差一条等宽进度条，视觉上几乎无感）
    if (q('fGoalDone')) q('fGoalDone').classList.toggle('hidden', !(goal > 0 && today >= goal));
    q('fStreak').textContent = '连续 ' + st.current + ' 天';
    // 与统计口径一致：只数 ts ∈ (0, now] 的记录（store 允许「今天稍后」的脏记录暂存到次日 0 点，不能算成已完成）
    q('fOpenAnalytics').textContent = '已完成 ' + F.stats.scoped(records, now).length + ' 次心流 ›';
  }

  function q(id) { return view.el.querySelector('#' + id); }

  function mount(el, ctx) {
    restoreSession();
    syncIdleDefaults(settings());
    el.innerHTML =
      '<h1 class="sr-only" tabindex="-1">心流</h1>' +
      '<div class="focus-page">' +
        '<div class="card focus-head">' +
          '<div class="goal-info">' +
            '<div class="goal-line"><span class="goal-label">今日心流</span> <b id="fTodayMin">0</b> <span class="goal-of">/ <span id="fGoal">60</span> 分钟</span><span class="goal-done hidden" id="fGoalDone">已达成</span></div>' +
            '<div class="goal-bar"><i id="fGoalBar" style="width:0%"></i></div>' +
          '</div>' +
          '<div class="head-side">' +
            '<span class="streak-chip" id="fStreak">连续 0 天</span>' +
            '<button type="button" class="link-btn" id="fOpenAnalytics">已完成 0 次心流 ›</button>' +
          '</div>' +
        '</div>' +
        '<div class="mode-bar" id="focusModes" role="tablist" aria-label="心流模式"></div>' +
        '<div class="focus-grid">' +
          '<section class="card focus-stage" id="focusStage" role="tabpanel" aria-labelledby="focusMode-0">' +
            '<div class="orb-wrap">' +
              '<svg id="orbRing" class="orb-ring" viewBox="0 0 240 240" aria-hidden="true"></svg>' +
              '<div id="orb" class="orb"><span id="breathText">准备</span></div>' +
            '</div>' +
            '<div id="flowTime" class="flow-time" role="timer" aria-live="off" aria-label="' + (F.timed(rt.mode) ? '心流剩余时间' : '心流已用时间') + '">25:00</div>' +
            '<div id="flowStatus" class="flow-status" aria-live="polite" aria-atomic="true">准备开始</div>' +
            '<div id="hintText" class="flow-hint"></div>' +
            '<div class="flow-actions">' +
              '<button type="button" id="btnFlowToggle" class="btn primary lg">开始</button>' +
              '<button type="button" id="btnFlowReset" class="btn ghost lg">重置</button>' +
            '</div>' +
          '</section>' +
          '<aside class="focus-side" id="focusSide">' +
            '<section class="card side-card" id="panelDuration">' +
              '<h3 class="side-title">时长</h3>' +
              '<div class="stepper-row">' +
                '<button type="button" class="stepper-btn" id="durMinus" aria-label="减少时长">−</button>' +
                '<span class="stepper-val" id="durVal" aria-live="polite" aria-atomic="true">25 分钟</span>' +
                '<button type="button" class="stepper-btn" id="durPlus" aria-label="增加时长">+</button>' +
              '</div>' +
              '<div class="chip-row" id="durPresets"></div>' +
              '<p class="side-hint" id="durHint"></p>' +
            '</section>' +
            '<section class="card side-card" id="panelRhythm">' +
              '<h3 class="side-title">呼吸节奏</h3>' +
              '<div class="chip-row" id="rhythmSeg"></div>' +
              '<p class="side-hint" id="rhythmInfo"></p>' +
            '</section>' +
            '<section class="card side-card hidden" id="panelMood">' +
              '<h3 class="side-title">此刻的情绪</h3>' +
              '<div class="chip-row" id="moodSeg"></div>' +
              '<p class="side-hint" id="moodTip"></p>' +
            '</section>' +
            '<section class="card side-card" id="panelTag">' +
              '<h3 class="side-title" id="tagTitle">专注标签</h3>' +
              '<div class="chip-row" id="tagSeg"></div>' +
            '</section>' +
            '<section class="card side-card" id="panelAmbient">' +
              '<h3 class="side-title">环境音</h3>' +
              '<div class="chip-row" id="ambSeg"></div>' +
              '<label class="vol-row"><span>音量</span><input type="range" id="ambVol" min="0" max="100" step="5" value="50" aria-label="环境音音量"><span class="vol-val" id="ambVolVal">50%</span></label>' +
            '</section>' +
          '</aside>' +
        '</div>' +
      '</div>';

    view = { el: el, mounted: true, raf: 0, unsubs: [] };

    F.ring.build(q('orbRing'));

    var modeSwitchPending = false;
    q('focusModes').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-mode]') : null;
      if (!b) return;
      var next = Number(b.getAttribute('data-mode'));
      if (next === rt.mode) return;
      // 计时型已完成（remainMs=0）的会话没有可丢的进度：直接切，不再弹「还有进度」确认吓人
      if (!hasActiveProgress()) {
        setMode(next);
        // setMode 会重建模式栏按钮：鼠标点还行，键盘 Enter/Space 激活后旧按钮被移除，焦点会掉回 body；
        // 统一把焦点交给新激活的页签，和方向键切换保持同一焦点口径。
        var nb0 = el.querySelector('#focusModes [data-mode="' + rt.mode + '"]');
        if (nb0 && nb0.focus) nb0.focus();
        return;
      }
      if (modeSwitchPending) return;
      modeSwitchPending = true;
      F.ui.confirm({
        title: '切换模式',
        body: '当前「' + modeName(rt.mode) + '」还有进度，切换后会结束并清零本次进度。',
        okText: '切换', danger: true
      }).then(function (ok) {
        modeSwitchPending = false;
        if (ok) {
          setMode(next);
          // 确认框关闭后旧按钮已被重建：把焦点交给新激活的模式页签，键盘用户不再被丢回页面顶部
          var nb = el.querySelector('#focusModes [data-mode="' + next + '"]');
          if (nb && nb.focus) nb.focus();
        }
      });
    });
    // 心流模式栏沿用 WAI-ARIA tabs：方向键循环、Home/End 到首尾；有进度时仍走上面的确认框，不绕过业务确认
    q('focusModes').addEventListener('keydown', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-mode]') : null;
      if (!b || e.isComposing || e.keyCode === 229) return;
      var idx = -1;
      for (var i = 0; i < DATA.modes.length; i++) if (DATA.modes[i].id === rt.mode) { idx = i; break; }
      if (idx < 0) return;
      var nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % DATA.modes.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + DATA.modes.length) % DATA.modes.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = DATA.modes.length - 1;
      if (nextIdx < 0) return;
      if (e.preventDefault) e.preventDefault();
      var nextId = DATA.modes[nextIdx].id;
      if (nextId === rt.mode) return;
      var host = q('focusModes');
      var nextBtn = host && host.querySelector('[data-mode="' + nextId + '"]');
      if (!nextBtn) return;
      var modalBefore = F.ui.modalCount();
      nextBtn.click();
      // 无进度的直接切换会重建模式栏按钮；把焦点接回新激活页签。弹了确认框时保持弹层自己接管焦点。
      if (F.ui.modalCount() === modalBefore) {
        var activeBtn = q('focusModes').querySelector('[data-mode="' + rt.mode + '"]');
        if (activeBtn && activeBtn.focus) activeBtn.focus();
      }
    });
    q('btnFlowToggle').addEventListener('click', toggleFlow);
    q('btnFlowReset').addEventListener('click', requestReset);
    q('fOpenAnalytics').addEventListener('click', function () {
      F.router.navigate('analytics');
      // 触发按钮随旧页 DOM 被移除，路由本身不移动焦点：接到新页可聚焦标题，避免焦点掉回 body
      var title = document.querySelector('#app .page-title');
      if (title && title.focus) { try { title.focus({ preventScroll: true }); } catch (e) { try { title.focus(); } catch (e2) {} } }
    });
    q('durMinus').addEventListener('click', function () { stepDuration(-1); });
    q('durPlus').addEventListener('click', function () { stepDuration(1); });
    q('durPresets').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-min]') : null;
      if (b && !rt.running) applyDuration(Number(b.getAttribute('data-min')));
    });
    q('rhythmSeg').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-rhythm]') : null;
      if (b) selectRhythm(Number(b.getAttribute('data-rhythm')));
    });
    q('moodSeg').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-mood]') : null;
      if (!b) return;
      dataResetGuard = false;
      if (spectator) takeOverForMutation(Date.now());
      rt.moodIndex = U.clampInt(Number(b.getAttribute('data-mood')), 0, DATA.moods.length - 1);
      saveSession(true);
      syncPanels(); updateFrameUI();
    });
    q('tagSeg').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-tag]') : null;
      if (!b) return;
      dataResetGuard = false;
      if (spectator) takeOverForMutation(Date.now());
      rt.tag = b.getAttribute('data-tag');
      saveSession(true);
      syncPanels();
    });
    q('ambSeg').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-amb]') : null;
      if (!b) return;
      var key = b.getAttribute('data-amb');
      store.update('settings', function (s) { var o = Object.assign({}, s); o.soundscape = key; return o; });
      // 订阅里的 syncAmbient()/syncPanels() 会同步刷新（原先这里重复调用了一次 syncPanels）
    });
    q('ambVol').addEventListener('input', function (e) {
      var v = U.clamp(Number(e.target.value) / 100, 0, 1);
      // 连续拖动只更新内存与试听音量；localStorage 由 store 防抖合并写一次，松手 change 立即兜底落盘
      store.update('settings', function (s) { var o = Object.assign({}, s); o.soundVolume = v; return o; }, { deferFlush: true });
    });
    q('ambVol').addEventListener('change', function () {
      if (store.isDeferred('settings')) store.flushOne('settings');
    });

    view.unsubs.push(store.subscribe('settings', function (s) {
      if (!view || !view.mounted) return;
      syncIdleDefaults(s);
      syncAmbient();
      renderHead();
      syncPanels();
      updateFrameUI();
    }));
    view.unsubs.push(store.subscribe('records', function () { renderHead(); }));
    var unKey = F.keys.page('Space', function () { toggleFlow(); return true; });

    renderHead();
    syncAmbient();
    // 恢复运行态（刷新 / 重开浏览器）回到心流页时同样要守住屏幕常亮，不能只在 startFlow 里申请
    // 观察者（另一标签页是拥有者）不申请，避免两页重复持有常亮/环境音
    if (rt.running && !spectator && F.wake && F.wake.request) F.wake.request('focus');
    syncPanels();
    updateFrameUI();

    var headDay = U.fmt.ymd(new Date(Date.now()));
    function frame() {
      if (!view || !view.mounted) return;
      var now = Date.now();
      if (spectator) {
        advanceFollower(now);
        // 拥有者标签页崩溃/被强杀时不会触发 pagehide 释放租约：观察者每秒检查一次，过期即接手继续跑
        if (now - lastOwnershipCheckAt >= 1000) {
          lastOwnershipCheckAt = now;
          if (!foreignOwnerActive(now)) maybeTakeOverFromFollower(now);
        }
      } else if (rt.running) tick(now);
      // 跨午夜自动刷新「今日心流 / 连续天数」：夜里挂着页面过了 0 点，数字不能还停在昨天
      var todayKey = U.fmt.ymd(new Date(Date.now()));
      if (todayKey !== headDay) { headDay = todayKey; renderHead(); }
      updateFrameUI();
      view.raf = raf(frame);
    }
    view.raf = raf(frame);

    return function cleanup() {
      if (!view) return;
      view.mounted = false;
      try { caf(view.raf); } catch (e) {}
      view.unsubs.forEach(function (fn) { try { fn(); } catch (e) {} });
      try { unKey(); } catch (e) {}
      saveSession(true);
      view = null;
    };
  }

  F.pages = F.pages || {};
  F.pages.focus = {
    mount: mount,
    _rt: rt,
    _tick: tick,
    _computeBreath: computeBreath,
    _defaultMinutes: defaultMinutesFor,
    _rhythmParams: flowRhythmParams,
    _setMode: setMode,
    _toggle: toggleFlow,
    _reset: resetFlow,
    _requestReset: requestReset,
    _hasActiveProgress: hasActiveProgress,
    _start: startFlow,
    _pause: pauseFlow,
    _stepDuration: stepDuration,
    _applyDuration: applyDuration,
    _selectRhythm: selectRhythm,
    _saveSession: saveSession,
    _flushSession: flushSession,
    _restoreSession: restoreSession,
    resetForDataReset: resetForDataReset,
    _heartbeatActive: function () { return !!hbTimer; },
    _spectator: function () { return spectator; },
    _releaseOwner: releaseOwnership,
    _syncFollower: syncFollower,
    _advanceFollower: advanceFollower,
    _maybeTakeOver: maybeTakeOverFromFollower,
    _tabId: function () { return TAB_ID; }
  };
})(window);