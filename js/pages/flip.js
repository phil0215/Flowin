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
        '<p class="flip-hint">24 小时制 · 每秒翻页</p>' +
      '</div>';

    var clockEl = el.querySelector('#flipClock');
    F.flip.build(clockEl, { time: 6, date: 8 });
    var lastSec = '', lastDate = '';

    function tick() {
      var now = new Date(Date.now());
      var t = U.pad(now.getHours()) + U.pad(now.getMinutes()) + U.pad(now.getSeconds());
      var d = String(now.getFullYear()) + U.pad(now.getMonth() + 1) + U.pad(now.getDate());
      if (t !== lastSec) {
        F.flip.set(clockEl, 'time', t);
        lastSec = t;
        var a11y = el.querySelector('#flipA11y');
        if (a11y) {
          var a11yText = '当前时间 ' + U.pad(now.getHours()) + ' 时 ' + U.pad(now.getMinutes()) + ' 分 ' + U.pad(now.getSeconds()) + ' 秒，' +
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
    tick();
    var timer = setInterval(tick, 200);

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
      document.removeEventListener('fullscreenchange', onFsChange);
      try { unWake(); } catch (e) {}
      F.wake.release('flip');
      try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); } catch (e) {}
    };
  }

  F.pages = F.pages || {};
  F.pages.flip = { mount: mount };
})(window);