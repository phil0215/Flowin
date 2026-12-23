/* 随心流 Flowin · 叶片翻页时钟组件（6 位时间 + 8 位日期，数字变化时触发 3D 翻页动画） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});

  function makeCard() {
    var card = document.createElement('span');
    card.className = 'flip-card';
    card.innerHTML = '<span class="flip-face"><span class="flip-num">0</span></span>';
    return card;
  }

  function build(root, spec) {
    spec = spec || { time: 6, date: 8 };
    root.innerHTML = '';
    var refs = { time: [], date: [] };
    ['time', 'date'].forEach(function (group) {
      var row = document.createElement('div');
      row.className = 'flip-row flip-' + group;
      var count = spec[group] || (group === 'time' ? 6 : 8);
      for (var i = 0; i < count; i++) {
        if (group === 'time' && (i === 2 || i === 4)) {
          var sep = document.createElement('span'); sep.className = 'flip-sep'; sep.textContent = ':'; row.appendChild(sep);
        }
        if (group === 'date' && (i === 4 || i === 6)) {
          var sep2 = document.createElement('span'); sep2.className = 'flip-sep date-sep'; sep2.textContent = '/'; row.appendChild(sep2);
        }
        var card = makeCard();
        card.dataset.idx = String(i);
        row.appendChild(card);
        refs[group].push(card);
      }
      root.appendChild(row);
    });
    root._flip = refs;
    return refs;
  }

  /* 传入纯数字串（time: HHMMSS，date: YYYYMMDD），返回本次变化的卡片数 */
  function set(root, group, digits) {
    var refs = root._flip;
    if (!refs || !refs[group]) return 0;
    var cards = refs[group], changed = 0;
    digits = String(digits == null ? '' : digits);
    for (var i = 0; i < cards.length && i < digits.length; i++) {
      var ch = digits.charAt(i), card = cards[i], num = card.querySelector('.flip-num');
      if (!num) continue;
      if (card.dataset.val !== ch) {
        card.dataset.val = ch;
        num.textContent = ch;
        changed++;
        if (card.classList) {
          card.classList.remove('flipping');
          try { void card.offsetWidth; } catch (e) {}
          card.classList.add('flipping');
        }
      }
    }
    return changed;
  }

  F.flip = { build: build, set: set };
})(window);