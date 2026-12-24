/* 随心流 Flowin · 叶片时钟页（6 位时间翻页 + 8 位日期翻页 + 星期 + 中文日期 + 全屏 + 屏幕常亮） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, U = F.util;

  function mount(el, ctx) {
    el.innerHTML =
      '<h1 class="sr-only" tabindex="-1">叶片时钟</h1>' +
      '<div class="flip-page">' +
        '<div class="flip-clock" id="flipClock" aria-hidden="true"></div>' +
        '<div class="flip-sub" aria-hidden="true"><span id="flipWeekday"></span><span class="flip-dot">·</span><span id="flipDateCN"></span></div>' +
        '<div class="sr-only" id="flipA11y" role="timer" aria-live="off" aria-label="当前时间"></div>' +
        '<div class="flip-tools">' +
          '<button type="button" class="btn ghost sm" id="flipFullscreen" aria-pressed="false">全屏</button>' +
          '<button type="button" class="btn ghost sm" id="flipWake" aria-pressed="false">保持常亮</button>' +
        '</div>' +
        '<p class="flip-hint" id="flipHint">24 小时制 · 每秒翻页</p>' +
      '</div>';

    var clockEl = el.querySelector('#flipClock');
    var hintEl = el.querySelector('#flipHint');
    var showSecond = true;
    var lastSec = '', lastDate = '';

    function readShowSecond() {
      var s = F.store ? F.store.get('settings') : null;
      return !s || s.showSecond !== false;
    }
    /* 第二十七轮：设置「显示秒」此前只作用于世界时钟/闹钟，叶片时钟仍固执地摆 6 位并每秒翻页。
     * 按同一设置重建 6 位（HHMMSS）或 4 位（HHMM）时间叶片；只改叶片数量/提示文案，不改任何视觉令牌。 */
    function buildClock() {
      showSecond = readShowSecond();
      F.flip.build(clockEl, { time: showSecond ? 6 : 4, date: 8 });
      lastSec = ''; lastDate = '';
      if (hintEl) hintEl.textContent = showSecond ? '24 小时制 · 每秒翻页' : '24 小时制 · 每分钟翻页';
    }

    function tick() {
      var now = new Date(Date.now());
      var t = U.pad(now.getHours()) + U.pad(now.getMinutes()) + (showSecond ? U.pad(now.getSeconds()) : '');
      var d = String(now.getFullYear()) + U.pad(now.getMonth() + 1) + U.pad(now.getDate());
      if (t !== lastSec) {
        F.flip.set(clockEl, 'time', t);
        lastSec = t;
        var a11y = el.querySelector('#flipA11y');
        if (a11y) {
          var a11yText = '当前时间 ' + U.pad(now.getHours()) + ' 时 ' + U.pad(now.getMinutes()) + ' 分' +
            (showSecond ? ' ' + U.pad(now.getSeconds()) + ' 秒' : '') + '，' +
            U.fmt.dateCN(now) + ' ' + DATA.weekdays[now.getDay()];
          if (a11y.textContent !== a11yText) a11y.textContent = a11yText;
        }
      }
      if (d !== lastDate) {
        F.flip.set(clockEl, 'date', d);
        lastDate = d;
        el.querySelector('#flipWeekday').textContent = DATA.weekdays[now.getDay()];
        el.querySelector('#flipDateCN').textContent = U.fmt.dateCN(now);
      }
    }
    buildClock();
    tick();
    var timer = setInterval(tick, 200);

    // 设置即时生效：本页/另一标签页改「显示秒」后立即重建叶片；主题、字号等无关设置不改动叶片节点
    var unsubSettings = F.store && F.store.subscribe ? F.store.subscribe('settings', function () {
      var next = readShowSecond();
      if (next === showSecond) return;
      buildClock();
      tick();
    }) : null;

    // 隐藏标签页被节流或设备休眠后，回到前台/获得焦点/从往返缓存恢复时立刻校准当前时间
    function onVisibility() {
      if (document.visibilityState !== 'hidden') tick();
    }
    if (document.addEventListener) document.addEventListener('visibilitychange', onVisibility);
    if (global.addEventListener) {
      global.addEventListener('focus', tick);
      global.addEventListener('pageshow', tick);
    }

    var fsBtn = el.querySelector('#flipFullscreen');
    var wakeBtn = el.querySelector('#flipWake');

    function onFsChange() {
      if (!fsBtn) return;
      var on = !!document.fullscreenElement;
      fsBtn.textContent = on ? '退出全屏' : '全屏';
      fsBtn.setAttribute('aria-pressed', String(on));
    }
    fsBtn.addEventListener('click', function () {
      try {
        if (document.fullscreenElement) {
          if (document.exitFullscreen) {
            var ep = document.exitFullscreen();
            if (ep && typeof ep.then === 'function') ep.then(onFsChange, function () { F.ui.toast('退出全屏失败，请按 Esc 退出', { type: 'warn' }); });
          }
          return;
        }
        var root = document.documentElement;
        if (root && typeof root.requestFullscreen === 'function') {
          var p = root.requestFullscreen();
          // 旧实现把 reject 吞掉：点了「全屏」没反应也没提示，用户以为按钮坏了
          if (p && typeof p.then === 'function') {
            p.then(onFsChange, function () { F.ui.toast('无法进入全屏，请检查浏览器权限', { type: 'warn' }); });
          }
        } else {
          F.ui.toast('当前浏览器不支持全屏', { type: 'warn' });
        }
      } catch (e) { F.ui.toast('当前浏览器不支持全屏', { type: 'warn' }); }
    });
    document.addEventListener('fullscreenchange', onFsChange);

    function syncWakeBtn() {
      if (!wakeBtn) return;
      var on = F.wake.active('flip');
      wakeBtn.textContent = on ? '常亮已开' : '保持常亮';
      wakeBtn.setAttribute('aria-pressed', String(on));
    }
    wakeBtn.addEventListener('click', function () {
      if (F.wake.active('flip')) { F.wake.release('flip'); syncWakeBtn(); return; }
      if (!F.wake.supported) { F.ui.toast('当前浏览器不支持屏幕常亮', { type: 'warn' }); return; }
      F.wake.request('flip').then(function (ok) {
        syncWakeBtn();
        if (!ok) F.ui.toast('屏幕常亮开启失败', { type: 'warn' });
      });
    });
    var unWake = F.bus.on('wake:change', syncWakeBtn);

    return function cleanup() {
      clearInterval(timer);
      if (unsubSettings) { try { unsubSettings(); } catch (e) {} }
      if (document.removeEventListener) document.removeEventListener('visibilitychange', onVisibility);
      if (global.removeEventListener) {
        global.removeEventListener('focus', tick);
        global.removeEventListener('pageshow', tick);
      }
      document.removeEventListener('fullscreenchange', onFsChange);
      try { unWake(); } catch (e) {}
      F.wake.release('flip');
      try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch (e) {}
    };
  }

  F.pages = F.pages || {};
  F.pages.flip = { mount: mount };
})(window);