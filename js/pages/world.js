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

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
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
      ref.analog.set(p.h, p.mi, p.s, showSecond);
      // 500ms 刷新一次：文本没变就不写 DOM（隐藏秒时每分钟才需要改数字，时差/地区/日期同理）
      if (ref.digital) setText(ref.digital, digits(p, showSecond));
      if (ref.diff) setText(ref.diff, U.fmt.offsetDesc(cityOff, lo, p.dayLabel));
      if (ref.date) setText(ref.date, p.y + ' 年 ' + p.m + ' 月 ' + p.d + ' 日 ' + p.weekday);
      if (ref.region) setText(ref.region, [ref.city.region, ref.city.tzName, U.fmt.utcOffset(cityOff)].filter(Boolean).join(' · '));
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
    // 第二十二轮（H19-2）：添加城市走 store.update 读最新分片，另一标签页刚添加的城市不会丢；id 也按最新列表取最大 +1。
    // 重复/上限也在最新分片上判定，避免本页内存还没收到 storage 事件就误判或放过边界。
    var newId = 0, setAsMain = false, reason = '';
    var all = global.FLOWIN_CITIES || [], seed = null;
    for (var i = 0; i < all.length; i++) if (all[i].name === name) { seed = all[i]; break; }
    if (!seed) return false;
    store.update('cities', function (cur) {
      var cities = (cur || []).slice();
      if (cities.some(function (c) { return c.name === name; })) { reason = 'dup'; return cities; }
      if (cities.length >= DATA.cityLimit) { reason = 'full'; return cities; }
      var maxId = 0;
      cities.forEach(function (c) { if (c.id > maxId) maxId = c.id; });
      setAsMain = cities.length === 0;
      newId = maxId + 1;
      cities.push({
        id: newId, name: seed.name, region: seed.region || '', offset: seed.offset,
        tzName: seed.tzName || '', pinyin: seed.pinyin || ''
      });
      return cities;
    });
    if (reason === 'dup') { F.ui.toast('已添加过 ' + name, { type: 'warn' }); return false; }
    if (reason === 'full') { F.ui.toast('最多添加 ' + DATA.cityLimit + ' 个城市', { type: 'warn' }); return false; }
    if (!newId) return false;
    if (setAsMain) {
      // 空列表首城设为主城；基于最新 mainCityId 合并，不覆盖另一标签页刚设的主城
      store.update('mainCityId', function (cur) { return cur || newId; });
    }
    F.ui.toast('已添加 ' + name, { type: 'ok' });
    if (typeof close === 'function') close();
    // 新城市渲染后，弹层关闭时原「添加城市」按钮可能已被重绘移除：焦点明确落到新城市（或新主城卡）
    if (view && view.mounted) {
      if (setAsMain) {
        focusHero();
        if (!view.el.querySelector('.world-hero')) focusCityButton(newId);
      } else {
        focusCityButton(newId);
      }
    }
    return true;
  }

  function openAddCity() {
    F.ui.modal({
      title: '添加城市', size: 'lg',
      content: '<input type="text" id="citySearch" class="input" placeholder="搜索城市 / 拼音 / 地区，如 东京 / dongjing / 日本" autocomplete="off" spellcheck="false" aria-label="搜索城市">' +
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
          if (first) { first.click(); return; }
          var added = host.querySelector('.city-row.added');
          if (added) { F.ui.toast('已添加过 ' + added.getAttribute('data-name'), { type: 'warn' }); return; }
          // 搜不到任何城市时按回车以前完全静默：用户以为键盘/搜索坏了
          F.ui.toast('没有匹配的城市', { type: 'warn' });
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

  function focusEl(el) {
    if (!el || !el.focus) return false;
    try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) {} }
    return true;
  }
  function focusHero() {
    if (!view || !view.mounted) return false;
    return focusEl(view.el.querySelector('.world-hero'));
  }
  function focusCityButton(id) {
    if (!view || !view.mounted) return false;
    var btn = view.el.querySelector('.city-card[data-cid="' + id + '"] .city-main-btn');
    return focusEl(btn);
  }
  function focusAddButton() {
    if (!view || !view.mounted) return false;
    return focusEl(view.el.querySelector('.empty-state [data-act="add-city"]') || view.el.querySelector('[data-act="add-city"]'));
  }

  function deleteCity(id) {
    var out = { target: null, next: [], wasMain: false, delPos: -1 };
    // 第二十二轮（H19-2）：删除城市同样基于磁盘最新列表计算删除位置/新主城，另一标签页刚添加/设置的主城不被旧数组覆盖
    store.update('cities', function (cur) {
      var cities = (cur || []).slice();
      var target = null;
      for (var ci = 0; ci < cities.length; ci++) if (cities[ci].id === id) { target = cities[ci]; break; }
      if (!target) return cities;
      // 记录删除前谁是主城（兼容 mainCityId 失效时页面按首城显示主城的兜底）
      var mainId = store.get('mainCityId');
      var mainCity = null;
      for (var mi = 0; mi < cities.length; mi++) if (cities[mi].id === mainId) { mainCity = cities[mi]; break; }
      if (!mainCity && cities.length) mainCity = cities[0];
      var wasMain = !!(mainCity && mainCity.id === id);
      // 删除前在「其他城市」里的位置（不把主城算进去），删除后按同一槽位接住下一张卡，
      // 不能直接拿完整 cities 下标去索引 others，否则删第一张副城市会跳过紧跟的那张。
      var othersBefore = cities.filter(function (c) { return !mainCity || c.id !== mainCity.id; });
      var delPos = -1;
      for (var oi = 0; oi < othersBefore.length; oi++) if (othersBefore[oi].id === id) { delPos = oi; break; }
      out.target = target;
      out.wasMain = wasMain;
      out.delPos = delPos;
      out.next = cities.filter(function (c) { return c.id !== id; });
      return out.next;
    });
    var target = out.target, next = out.next, wasMain = out.wasMain, delPos = out.delPos;
    if (!target) return;
    // 每次删除都按最新 cities 重算并校正 mainCityId（store.update 会先清洗：失效主城自动落到剩余首城），
    // 即使另一标签页刚好改过主城也不会留下悬空 id；主城未变时值保持不变。
    store.update('mainCityId', function (cur) { return cur; });
    // 删除后原按钮已从 DOM 移除，焦点不能掉回 body，也不能把删除副城市的用户强行拽去主城卡：
    // 删主城 → 新主城卡；删副城市 → 邻近城市卡的主城按钮；只剩空列表 → 添加城市按钮。
    if (wasMain) {
      if (!focusHero()) focusAddButton();
    } else {
      var otherBtn = view && view.mounted ? view.el.querySelector('.city-card .city-main-btn') : null;
      var targetId = otherBtn ? Number(otherBtn.closest('.city-card').getAttribute('data-cid')) : 0;
      // 优先按原位置挑邻近的剩余副城市，避免每次都跳回第一张卡
      if (view && view.mounted && next.length > 1) {
        var mainNow = store.get('mainCityId');
        var others = next.filter(function (c) { return c.id !== mainNow; });
        if (others.length) {
          var pick = others[Math.min(delPos < 0 ? 0 : delPos, others.length - 1)];
          if (!focusCityButton(pick.id)) focusCityButton(others[0].id);
        } else focusAddButton();
      } else if (targetId) focusCityButton(targetId);
      else focusAddButton();
    }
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
  /* 隐藏标签页/设备休眠期间 500ms 定时器会被浏览器节流，回到前台立刻按当前时刻校准一次 */
  function onWorldVisible() {
    try { if (global.document && global.document.visibilityState === 'hidden') return; } catch (e) {}
    updateClocks();
  }
  function onKeyDown(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var card = e.target && e.target.closest ? e.target.closest('.city-card[data-cid]') : null;
    // 保留历史键盘兜底（hourly3 回归按卡片本身派发 Enter）；卡内删除按钮/主城按钮由各自原生键盘激活处理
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
    if (global.document && global.document.addEventListener) global.document.addEventListener('visibilitychange', onWorldVisible);
    if (global.addEventListener) {
      global.addEventListener('focus', onWorldVisible);
      global.addEventListener('pageshow', onWorldVisible);
    }
    return function cleanup() {
      if (!view) return;
      view.mounted = false;
      clearInterval(view.timer);
      if (global.document && global.document.removeEventListener) global.document.removeEventListener('visibilitychange', onWorldVisible);
      if (global.removeEventListener) {
        global.removeEventListener('focus', onWorldVisible);
        global.removeEventListener('pageshow', onWorldVisible);
      }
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