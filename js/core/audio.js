/* 随心流 Flowin · 声音层（Web Audio 合成：完成提示音 / 闹钟铃声循环 / 环境音）
 * 没有 AudioContext（如测试环境 / 老浏览器）时全部安全降级为 no-op；
 * 环境音的「选择状态」照常记录，方便界面同步与测试断言。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var AC = global.AudioContext || global.webkitAudioContext || null;
  var ctx = null, master = null;

  var ambient = { want: 'none', playing: false, volume: 0.5, stopFns: [], gain: null, lfoGain: null };
  var alarmTimer = null;
  var alarmOn = false;
  var alarmOwners = {};

  /* 闹钟与多计时器可能同时响铃：各自登记 owner，只停自己那份，避免停掉计时器把闹钟也静音 */
  function hasAlarmOwner() {
    for (var k in alarmOwners) if (Object.prototype.hasOwnProperty.call(alarmOwners, k) && alarmOwners[k]) return true;
    return false;
  }
  function syncAlarmLoop() {
    var shouldOn = hasAlarmOwner();
    if (shouldOn && !alarmOn) {
      alarmOn = true;
      ensure();
      alarmBurst();
      alarmTimer = setInterval(function () { try { alarmBurst(); } catch (e) {} }, 1500);
    } else if (!shouldOn && alarmOn) {
      alarmOn = false;
      if (alarmTimer) { clearInterval(alarmTimer); alarmTimer = null; }
    }
  }

  function ensure() {
    if (!AC) return null;
    if (!ctx) {
      try {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.7;
        master.connect(ctx.destination);
      } catch (e) { ctx = null; master = null; }
    }
    if (ctx && ctx.state === 'suspended' && ctx.resume) { try { ctx.resume(); } catch (e) {} }
    return ctx;
  }

  function now() { return ctx ? ctx.currentTime : 0; }

  function tone(freq, at, dur, type, peak) {
    var c = ensure(); if (!c) return;
    try {
      var o = c.createOscillator(), g = c.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak || 0.25), at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      o.connect(g); g.connect(master);
      o.start(at); o.stop(at + dur + 0.03);
    } catch (e) {}
  }

  /* ---- 系统铃声：三连音 × 2 ---- */
  function alarmBurst() {
    var c = ensure(); if (!c) return;
    var t = now();
    for (var k = 0; k < 2; k++) {
      tone(880, t + k * 0.62, 0.12, 'sine', 0.32);
      tone(1174.66, t + k * 0.62 + 0.15, 0.12, 'sine', 0.32);
      tone(880, t + k * 0.62 + 0.30, 0.2, 'sine', 0.28);
    }
  }

  /* ---- 环境音合成 ---- */
  function noiseBuffer(c, seconds) {
    var len = Math.max(1, Math.floor(c.sampleRate * seconds));
    var buf = c.createBuffer(1, len, c.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  function stopAmbientNodes() {
    for (var i = 0; i < ambient.stopFns.length; i++) {
      try { ambient.stopFns[i](); } catch (e) {}
    }
    ambient.stopFns = [];
    ambient.playing = false;
    ambient.gain = null;
    ambient.lfoGain = null;
  }

  /* 增益平滑过渡：20ms 内渐变到目标值，快速拖音量也不「啪」地跳；节点不支持 setTargetAtTime 时退回直接赋值 */
  function setGainSmooth(param, val) {
    if (!param) return;
    try {
      if (typeof param.setTargetAtTime === 'function' && ctx && typeof ctx.currentTime === 'number') param.setTargetAtTime(val, ctx.currentTime, 0.02);
      else param.value = val;
    } catch (e) { try { param.value = val; } catch (e2) {} }
  }
  /* 只调增益，不重建噪声源：拖动音量滑块时不再每次 input 都停止并重造 2.5s 噪声，避免断音/爆音 */
  function applyAmbientVolume() {
    if (!ambient.gain) return;
    setGainSmooth(ambient.gain.gain, Math.max(0.0001, ambient.volume * 0.55));
    if (ambient.lfoGain) setGainSmooth(ambient.lfoGain.gain, Math.max(0.0001, ambient.volume * 0.28));
  }

  function buildAmbient(key) {
    var c = ensure(); if (!c) return;
    stopAmbientNodes();
    var src = c.createBufferSource();
    src.buffer = noiseBuffer(c, 2.5);
    src.loop = true;
    var gain = c.createGain();
    gain.gain.value = Math.max(0.0001, ambient.volume * 0.55);
    ambient.gain = gain;
    var filter = c.createBiquadFilter();
    if (key === 'rain') { filter.type = 'bandpass'; filter.frequency.value = 1800; filter.Q.value = 0.6; }
    else if (key === 'waves') { filter.type = 'lowpass'; filter.frequency.value = 520; }
    else if (key === 'fire') { filter.type = 'lowpass'; filter.frequency.value = 780; }
    else { filter.type = 'lowpass'; filter.frequency.value = 6000; }
    src.connect(filter); filter.connect(gain); gain.connect(master);
    try { src.start(0); } catch (e) {}
    ambient.stopFns.push(function () { try { src.stop(); } catch (e) {} try { src.disconnect(); } catch (e) {} });
    if (key === 'waves') {
      // 缓慢起伏 0.12Hz
      try {
        var lfo = c.createOscillator(), lg = c.createGain();
        lfo.frequency.value = 0.12; lg.gain.value = Math.max(0.0001, ambient.volume * 0.28);
        ambient.lfoGain = lg;
        lfo.connect(lg); lg.connect(gain.gain);
        lfo.start(0);
        ambient.stopFns.push(function () { try { lfo.stop(); } catch (e) {} });
      } catch (e) {}
    }
    if (key === 'fire') {
      // 篝火噼啪：不规则短促高频噪声
      try {
        var crackle = setInterval(function () {
          if (!ambient.playing || !ctx || ambient.volume <= 0) return;
          if (Math.random() < 0.55) tone(140 + Math.random() * 90, ctx.currentTime, 0.05, 'triangle', Math.max(0.0002, ambient.volume * (0.06 + ambient.volume * 0.08)));
        }, 260);
        ambient.stopFns.push(function () { clearInterval(crackle); });
      } catch (e) {}
    }
    ambient.playing = true;
  }

  var audio = (F.audio = {
    supported: !!AC,
    unlock: function () { ensure(); },
    /* 完成提示音（上行三音） */
    chime: function () {
      var c = ensure(); if (!c) return;
      var t = now();
      tone(523.25, t, 0.5, 'sine', 0.22);
      tone(659.25, t + 0.16, 0.6, 'sine', 0.22);
      tone(783.99, t + 0.32, 0.9, 'sine', 0.2);
    },
    startAlarmLoop: function (owner) {
      alarmOwners[owner || 'default'] = true;
      syncAlarmLoop();
    },
    stopAlarmLoop: function (owner) {
      if (owner === undefined) alarmOwners = {};
      else delete alarmOwners[owner || 'default'];
      syncAlarmLoop();
    },
    alarmActive: function () { return alarmOn; },
    /* 环境音：key = none / rain / waves / white / fire */
    setAmbient: function (key, volume) {
      if (typeof volume === 'number' && isFinite(volume)) ambient.volume = Math.max(0, Math.min(1, volume));
      key = key || 'none';
      var valid = key === 'none';
      for (var i = 0; i < F.DATA.soundscapes.length; i++) if (F.DATA.soundscapes[i].key === key) valid = true;
      if (!valid) key = 'none';
      var prevWant = ambient.want;
      ambient.want = key;
      if (key === 'none') { stopAmbientNodes(); return; }
      if (!AC) { ambient.playing = false; return; }
      // 同一种环境音正在播：只改增益，不打断正在听的雨声/海浪
      if (ambient.playing && prevWant === key) { applyAmbientVolume(); return; }
      buildAmbient(key);
    },
    setVolume: function (v) {
      ambient.volume = Math.max(0, Math.min(1, Number(v) || 0));
      if (ambient.playing && ctx && ambient.want !== 'none') applyAmbientVolume();
    },
    stopAmbient: function () { ambient.want = 'none'; stopAmbientNodes(); },
    currentAmbient: function () { return ambient.want; },
    isPlaying: function () { return ambient.playing; },
    volume: function () { return ambient.volume; }
  });
})(window);