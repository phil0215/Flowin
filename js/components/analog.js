/* 随心流 Flowin · 模拟表盘组件（SVG：12 大刻度 + 12 小刻度 + 时分秒针，无外部依赖） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var NS = 'http://www.w3.org/2000/svg';

  function makeLine(cls, width, y2) {
    var l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', '50'); l.setAttribute('y1', '50');
    l.setAttribute('x2', '50'); l.setAttribute('y2', String(y2));
    l.setAttribute('class', cls);
    l.setAttribute('stroke-width', String(width));
    l.setAttribute('stroke-linecap', 'round');
    return l;
  }

  function create(size, opts) {
    opts = opts || {};
    var wrap = document.createElement('div');
    wrap.className = 'analog' + (opts.className ? ' ' + opts.className : '');
    // 尺寸由外层容器 CSS 控制（例如 .world-analog 在电脑/平板档位放大到 220px），SVG viewBox 自适应缩放
    if (size) wrap.setAttribute('data-size', String(size));
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('class', 'analog-svg');
    svg.setAttribute('aria-hidden', 'true');

    for (var i = 0; i < 12; i++) {
      var major = document.createElementNS(NS, 'line');
      var am = i * 30 * Math.PI / 180;
      major.setAttribute('x1', (50 + Math.sin(am) * 40).toFixed(2));
      major.setAttribute('y1', (50 - Math.cos(am) * 40).toFixed(2));
      major.setAttribute('x2', (50 + Math.sin(am) * 45).toFixed(2));
      major.setAttribute('y2', (50 - Math.cos(am) * 45).toFixed(2));
      major.setAttribute('class', 'analog-tick major');
      major.setAttribute('stroke-width', '2.2');
      svg.appendChild(major);
      var minor = document.createElementNS(NS, 'line');
      var as = (i * 30 + 15) * Math.PI / 180;
      minor.setAttribute('x1', (50 + Math.sin(as) * 42).toFixed(2));
      minor.setAttribute('y1', (50 - Math.cos(as) * 42).toFixed(2));
      minor.setAttribute('x2', (50 + Math.sin(as) * 45).toFixed(2));
      minor.setAttribute('y2', (50 - Math.cos(as) * 45).toFixed(2));
      minor.setAttribute('class', 'analog-tick minor');
      minor.setAttribute('stroke-width', '1.1');
      svg.appendChild(minor);
    }
    var handH = makeLine('analog-hand hour', 3.6, 29);
    var handM = makeLine('analog-hand minute', 2.4, 18);
    var handS = makeLine('analog-hand second', 1.2, 12);
    var pin = document.createElementNS(NS, 'circle');
    pin.setAttribute('cx', '50'); pin.setAttribute('cy', '50'); pin.setAttribute('r', '2.6');
    pin.setAttribute('class', 'analog-pin');
    svg.appendChild(handH); svg.appendChild(handM); svg.appendChild(handS); svg.appendChild(pin);
    wrap.appendChild(svg);

    var lastRot = { h: '', m: '', s: '' };
    var showSecond = true;
    function rotate(line, deg, key) {
      var tf = 'rotate(' + deg.toFixed(2) + ' 50 50)';
      if (lastRot[key] === tf) return;
      lastRot[key] = tf;
      line.setAttribute('transform', tf);
    }
    return {
      el: wrap,
      svg: svg,
      set: function (h, m, s, showSec) {
        var ha = ((h % 12) + m / 60 + (s || 0) / 3600) * 30;
        var ma = (m + (s || 0) / 60) * 6;
        var sa = (s || 0) * 6;
        var secOn = showSec !== false;
        if (secOn !== showSecond) {
          showSecond = secOn;
          wrap.classList.toggle('no-second', !secOn);
        }
        rotate(handH, ha, 'h');
        rotate(handM, ma, 'm');
        if (secOn) rotate(handS, sa, 's');
      }
    };
  }

  F.analog = { create: create };
})(window);