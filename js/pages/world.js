/* 随心流 Flowin · 世界时钟（主城市大表盘 + 城市卡 + 283 城搜索添加 + 重复提示 + 主城持久化）
 * 城市数据来自 js/data/cities.js（与鸿蒙端 CityData.ALL 逐条对齐）。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, U = F.util, store = F.store;
  var view = null;
  var clockRefs = [];

  function localOffset(now) { return -new Date(now).getTimezoneOffset() / 60; }
  function digits(p, showSecond) {
    return U.pad(p.h) + ':' + U.pad(p.mi) + (showSecond ? ':' + U.pad(p.s) : '');
  }

  function updateClocks() {
    if (!view || !view.mounted) return;
    var now = Date.now();
    var showSecond = store.get('settings').showSecond !== false;
    var lo = localOffset(now);
    for (var i = 0; i < clockRefs.length; i++) {
      var ref = clockRefs[i];
      var cityOff = U.cityOffset(ref.city, now);
      var p = U.cityParts(now, ref.city);
      ref.analog.set(p.h, p.mi, p.s);
      if (ref.digital) ref.digital.textContent = digits(p, showSecond);
      if (ref.diff) ref.diff.textContent = U.fmt.offsetDesc(cityOff, lo, p.dayLabel);
      if (ref.date) ref.date.textContent = p.y + ' 年 ' + p.m + ' 月 ' + p.d + ' 日 ' + p.weekday;
      if (ref.region) ref.region.textContent = [ref.city.region, ref.city.tzName, U.fmt.utcOffset(cityOff)].filter(Boolean).join(' · ');
    }
  }

  function render() {
    if (!view || !view.mounted) return;
    var cities = store.get('cities') || [];
    var mainId = store.get('mainCityId');
    var main = null, i;
    for (i = 0; i < cities.length; i++) if (cities[i].id === mainId) { main = cities[i]; break; }
    if (!main && cities.length) main = cities[0];
    var others = cities.filter(function (c) { return !main || c.id !== main.id; });
    // 第十五轮：≥1000px 宽屏下用「左主城大表盘 + 右其他城市网格」仪表盘布局（CSS 依赖 has-main 才切网格）
    view.el.classList.toggle('has-main', !!main);

    var html = '';
    if (main) {
      var mainOff = U.cityOffset(main, Date.now());
      html += '<div class="card world-hero" data-cid="' + main.id + '" tabindex="-1" aria-label="主城市 ' + U.esc(main.name) + '">' +
        '<button type="button" class="icon-btn world-del" data-del="' + main.id + '" aria-label="删除主城市 ' + U.esc(main.name) + '">✕</button>' +
        '<div class="world-analog" id="worldMainAnalog"></div>' +
        '<div class="world-info">' +
          '<div class="world-name-line"><h2 class="world-name">' + U.esc(main.name) + '</h2><span class="badge">主城市</span></div>' +
          '<div class="world-region" id="worldRegion">' + U.esc([main.region, main.tzName, U.fmt.utcOffset(mainOff)].filter(Boolean).join(' · ')) + '</div>' +
          '<div class="world-digital" id="worldDigital">--:--</div>' +
          '<div class="world-date" id="worldDate"></div>' +
          '<div class="world-diff" id="worldDiff"></div>' +
        '</div></div>';
    } else {
      html += '<div class="card empty-state"><p>还没有城市</p><p class="empty-hint">添加城市后即可查看当地时间</p>' +
        '<button type="button" class="btn primary sm" data-act="add-city">＋ 添加城市</button></div>';
    }
    html += '<div class="section-bar"><h2 class="section-title">' + (main ? '其他城市' : '城市列表') + '</h2>' +
      '<button type="button" class="btn primary sm" data-act="add-city" id="btnAddCity">＋ 添加城市</button></div>';
    if (main && others.length) {
      html += '<div class="city-grid" id="cityGrid">' + others.map(function (c) {
        return '<div class="card city-card" data-cid="' + c.id + '">' +
          '<button type="button" class="city-main-btn" data-main="' + c.id + '" aria-label="将 ' + U.esc(c.name) + ' 设为主城市"></button>' +
          '<div class="city-analog" data-analog="' + c.id + '"></div>' +
          '<div class="city-info">' +
            '<div class="city-name">' + U.esc(c.name) + '</div>' +
            '<div class="city-region">' + U.esc(c.region || '') + '</div>' +
            '<div class="city-digital" data-digital="' + c.id + '">--:--</div>' +
            '<div class="city-diff" data-diff="' + c.id + '"></div>' +
          '</div>' +
          '<button type="button" class="icon-btn city-del" data-del="' + c.id + '" aria-label="删除 ' + U.esc(c.name) + '">✕</button>' +
        '</div>';
      }).join('') + '</div>';
    } else if (main) {
      html += '<div class="card empty-state small"><p class="empty-hint">还没有其他城市，点「添加城市」添加</p></div>';
    }
    view.el.innerHTML = html;

    clockRefs = [];
    if (main) {
      var big = F.analog.create(176, { className: 'main' });
      var host = view.el.querySelector('#worldMainAnalog');
      if (host) host.appendChild(big.el);
      clockRefs.push({
        city: main, analog: big,
        digital: view.el.querySelector('#worldDigital'),
        diff: view.el.querySelector('#worldDiff'),
        date: view.el.querySelector('#worldDate'),
        region: view.el.querySelector('#worldRegion')
      });
      for (i = 0; i < others.length; i++) {
        var c = others[i];
        var mini = F.analog.create(46, { className: 'mini' });
        var slot = view.el.querySelector('[data-analog="' + c.id + '"]');
        if (slot) slot.appendChild(mini.el);
        clockRefs.push({
          city: c, analog: mini,
          digital: view.el.querySelector('[data-digital="' + c.id + '"]'),
          diff: view.el.querySelector('[data-diff="' + c.id + '"]')
        });
      }
    }
    updateClocks();
  }

  function addCityByName(name, close) {
    var cities = (store.get('cities') || []).slice();
    if (cities.some(function (c) { return c.name === name; })) {
      F.ui.toast('已添加过 ' + name, { type: 'warn' });
      return false;
    }
    if (cities.length >= DATA.cityLimit) {
      F.ui.toast('最多添加 ' + DATA.cityLimit + ' 个城市', { type: 'warn' });
      return false;
    }
    var all = global.FLOWIN_CITIES || [], seed = null;
    for (var i = 0; i < all.length; i++) if (all[i].name === name) { seed = all[i]; break; }
    if (!seed) return false;
    var maxId = 0;
    cities.forEach(function (c) { if (c.id > maxId) maxId = c.id; });
    var wasEmpty = cities.length === 0;
    cities.push({
      id: maxId + 1, name: seed.name, region: seed.region || '', offset: seed.offset,
      tzName: seed.tzName || '', pinyin: seed.pinyin || ''
    });
    store.set('cities', cities);
    if (wasEmpty || !store.get('mainCityId')) store.set('mainCityId', maxId + 1);
    F.ui.toast('已添加 ' + name, { type: 'ok' });
    if (typeof close === 'function') close();
    return true;
  }

  function openAddCity() {
    F.ui.modal({
      title: '添加城市', size: 'lg',
      content: '<input type="text" id="citySearch" class="input" placeholder="搜索城市 / 拼音 / 地区，如 东京 / dongjing / 日本" autocomplete="off" spellcheck="false">' +
               '<div id="cityResults" class="city-results"></div>',
      onMount: function (box, close) {
        var input = box.querySelector('#citySearch');
        var host = box.querySelector('#cityResults');
        function draw() {
          var q = String(input.value || '').trim().toLowerCase();
          var all = global.FLOWIN_CITIES || [];
          var groups = {}, keys = [];
          for (var i = 0; i < all.length; i++) {
            var c = all[i];
            var hay = (c.name + ' ' + (c.pinyin || '') + ' ' + (c.region || '')).toLowerCase();
            if (q && hay.indexOf(q) < 0) continue;
            var k = c.key || '#';
            if (!groups[k]) { groups[k] = []; keys.push(k); }
            groups[k].push(c);
          }
          keys.sort();
          if (!keys.length) { host.innerHTML = '<p class="empty-hint">没有匹配的城市</p>'; return; }
          var addedNames = {};
          (store.get('cities') || []).forEach(function (c) { addedNames[c.name] = true; });
          host.innerHTML = keys.map(function (k) {
            return '<div class="city-group"><div class="city-group-title">' + U.esc(k) + '</div>' + groups[k].map(function (c) {
              var added = !!addedNames[c.name];
              return '<button type="button" class="city-row' + (added ? ' added' : '') + '" data-name="' + U.esc(c.name) + '" aria-label="' + U.esc(c.name + ' ' + (c.region || '') + ' ' + U.fmt.utcOffset(U.cityOffset(c, Date.now())) + (added ? ' 已添加' : '')) + '">' +
                '<span class="city-row-name">' + U.esc(c.name) + '</span>' +
                '<span class="city-row-meta">' + U.esc(c.region || '') + ' · ' + U.esc(U.fmt.utcOffset(U.cityOffset(c, Date.now()))) + (added ? ' · 已添加' : '') + '</span></button>';
            }).join('') + '</div>';
          }).join('');
        }
        input.addEventListener('input', draw);
        input.addEventListener('keydown', function (e) {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (!String(input.value || '').trim()) return;
          var first = host.querySelector('.city-row:not(.added)');
          if (first) first.click();
        });
        host.addEventListener('click', function (e) {
          var row = e.target.closest ? e.target.closest('[data-name]') : null;
          if (row) addCityByName(row.getAttribute('data-name'), close);
        });
        draw();
        try { input.focus(); } catch (e) {}
      }
    });
  }

  function focusHero() {
    if (!view || !view.mounted) return;
    var hero = view.el.querySelector('.world-hero');
    if (hero && hero.focus) {
      try { hero.focus({ preventScroll: true }); } catch (e) { try { hero.focus(); } catch (e2) {} }
    }
  }

  function deleteCity(id) {
    var cities = (store.get('cities') || []).slice();
    var target = null;
    var next = cities.filter(function (c) { if (c.id === id) { target = c; return false; } return true; });
    if (!target) return;
    store.set('cities', next);
    if (store.get('mainCityId') === id) store.set('mainCityId', next.length ? next[0].id : 0);
    // 删除后原按钮已从 DOM 移除，键盘/读屏焦点不能掉回 body：接到新的主城卡上
    focusHero();
    F.ui.toast('已删除 ' + target.name);
  }
  function requestDeleteCity(id) {
    var cities = store.get('cities') || [];
    var target = null;
    for (var i = 0; i < cities.length; i++) if (cities[i].id === id) { target = cities[i]; break; }
    if (!target) return;
    F.ui.confirm({
      title: '删除城市',
      body: '将从世界时钟移除「' + target.name + '」，删除后无法恢复。',
      okText: '删除', danger: true
    }).then(function (ok) { if (ok) deleteCity(id); });
  }

  function setMain(id) {
    if (store.get('mainCityId') === id) return;
    store.set('mainCityId', id);
    // 设为主城会整块重绘世界时钟；焦点从被移除的城市按钮接到新的主城卡，键盘用户不会瞬间丢焦点
    focusHero();
  }

  function onClick(e) {
    var t = e.target;
    var del = t.closest ? t.closest('[data-del]') : null;
    if (del) { e.stopPropagation(); requestDeleteCity(Number(del.getAttribute('data-del'))); return; }
    var add = t.closest ? t.closest('[data-act="add-city"]') : null;
    if (add) { openAddCity(); return; }
    var card = t.closest ? t.closest('.city-card[data-cid]') : null;
    if (card) setMain(Number(card.getAttribute('data-cid')));
  }
  function onKeyDown(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var card = e.target && e.target.closest ? e.target.closest('.city-card[data-cid]') : null;
    // 只有城市卡本身聚焦时才设为主城；卡内的删除按钮/链接交给它们自己的键盘激活
    if (!card || e.target !== card) return;
    if (e.preventDefault) e.preventDefault();
    setMain(Number(card.getAttribute('data-cid')));
  }

  function mount(el, ctx) {
    view = { el: el, mounted: true, timer: 0, unsubs: [] };
    el.classList.add('world-pane');
    el.addEventListener('click', onClick);
    el.addEventListener('keydown', onKeyDown);
    view.unsubs.push(store.subscribe('cities', render));
    view.unsubs.push(store.subscribe('mainCityId', render));
    view.unsubs.push(store.subscribe('settings', function () { updateClocks(); }));
    render();
    view.timer = setInterval(updateClocks, 500);
    return function cleanup() {
      if (!view) return;
      view.mounted = false;
      clearInterval(view.timer);
      el.removeEventListener('click', onClick);
      el.removeEventListener('keydown', onKeyDown);
      view.unsubs.forEach(function (fn) { try { fn(); } catch (e) {} });
      el.classList.remove('world-pane', 'has-main');
      view = null;
    };
  }

  F.pages = F.pages || {};
  F.pages.world = {
    mount: mount, _addCityByName: addCityByName, _deleteCity: deleteCity, _requestDeleteCity: requestDeleteCity,
    _setMain: setMain, _updateClocks: updateClocks
  };
})(window);