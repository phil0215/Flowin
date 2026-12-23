/* 随心流 Flowin · 60 点进度环组件（三种样式：逐点累积 / 单点 / 多圈尾迹） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var NS = 'http://www.w3.org/2000/svg';
  var COUNT = 60, CX = 120, CY = 120, R = 108;

  function build(svg) {
    if (!svg) return;
    svg.innerHTML = '';
    for (var i = 0; i < COUNT; i++) {
      var a = (i / COUNT) * Math.PI * 2 - Math.PI / 2;
      var c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', (CX + Math.cos(a) * R).toFixed(2));
      c.setAttribute('cy', (CY + Math.sin(a) * R).toFixed(2));
      c.setAttribute('r', '3.2');
      c.setAttribute('class', 'ring-dot');
      svg.appendChild(c);
    }
    svg._ringKey = '';
  }

  function update(svg, progress, style) {
    if (!svg) return;
    if (!svg.children || svg.children.length !== COUNT) build(svg);
    var dots = svg.children;
    progress = Math.max(0, Math.min(1, Number(progress) || 0));
    style = style === 1 ? 1 : style === 2 ? 2 : 0;
    var n = progress <= 0 ? 0 : Math.min(COUNT, Math.max(1, Math.round(progress * COUNT)));
    if (progress >= 1) n = COUNT;
    var key = n + ':' + style;
    if (svg._ringKey === key) return;
    svg._ringKey = key;
    for (var i = 0; i < COUNT; i++) {
      var cls = 'ring-dot';
      if (style === 1) {
        if (n > 0 && i === n - 1) cls += ' on head';
      } else if (style === 2) {
        if (i < n) {
          var ratio = (i + 1) / n;
          var lv = ratio < 0.35 ? 1 : ratio < 0.6 ? 2 : ratio < 0.85 ? 3 : 4;
          cls += ' on lv' + lv;
          if (i === n - 1) cls += ' head';
        }
      } else {
        if (i < n) cls += ' on';
        if (n > 0 && n < COUNT && i === n - 1) cls += ' head';
      }
      dots[i].setAttribute('class', cls);
    }
  }

  F.ring = { build: build, update: update, COUNT: COUNT };
})(window);