/* 随心流 Flowin · 通用 UI 组件层（toast / 模态框 / 确认框 / 全屏浮层 / 命令面板）
 * 所有页面共用，不直接操作业务状态。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util;
  var modals = [];
  var overlays = {};
  var overlayFocus = {};

  /* 弹层打开时锁住背景页面滚动，关闭最后一层后恢复（不依赖具体页面） */
  function syncBodyLock() {
    try {
      if (!document.body || !document.body.classList) return;
      var locked = modals.length > 0 || Object.keys(overlays).length > 0;
      document.body.classList.toggle('modal-open', locked);
    } catch (e) {}
  }

  /* ---------------- Toast ---------------- */
  function toast(msg, opts) {
    opts = opts || {};
    var host = document.getElementById('toasts');
    if (!host) return null;
    var el = document.createElement('div');
    el.className = 'toast' + (opts.type ? ' toast-' + opts.type : '');
    el.setAttribute('role', 'status');
    el.textContent = String(msg == null ? '' : msg);
    host.appendChild(el);
    while (host.children.length > 3) host.removeChild(host.firstChild);
    var dur = opts.duration == null ? 2200 : opts.duration;
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, dur);
    return el;
  }

  function usableFocus(el) {
    if (!el || typeof el.focus !== 'function' || !document.contains(el)) return false;
    // body/documentElement 虽然能 focus()，但拿不回可见焦点；若把它当“可恢复焦点”，关闭弹层后就会跳过页标题兜底。
    if (el === document.body || el === document.documentElement) return false;
    if (el.disabled) return false;
    try { if (el.closest && el.closest('.hidden, [hidden]')) return false; } catch (e) {}
    return true;
  }
  function focusPageFallback() {
    var target = document.querySelector('#app h1[tabindex="-1"]') || document.querySelector('#app .page-title[tabindex="-1"]') || document.getElementById('app');
    if (!target || typeof target.focus !== 'function') return false;
    try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) { return false; } }
    return document.activeElement === target;
  }

  /* ---------------- 模态框 ---------------- */
  function modal(opts) {
    opts = opts || {};
    var root = document.getElementById('modalRoot') || document.body;
    var lastFocus = document.activeElement;
    var wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    var sizeCls = opts.size ? ' modal-' + opts.size : '';
    wrap.innerHTML =
      '<div class="modal' + sizeCls + '" role="dialog" aria-modal="true" aria-label="' + U.esc(opts.title || '对话框') + '">' +
        '<div class="modal-head"><h3 class="modal-title">' + U.esc(opts.title || '') + '</h3>' +
          (opts.dismissible === false ? '' : '<button type="button" class="icon-btn modal-close" aria-label="关闭">✕</button>') +
        '</div>' +
        '<div class="modal-body"></div>' +
        (opts.footer ? '<div class="modal-foot"></div>' : '') +
      '</div>';
    var box = wrap.querySelector('.modal');
    var body = wrap.querySelector('.modal-body');
    if (typeof opts.content === 'string') body.innerHTML = opts.content;
    else if (opts.content) body.appendChild(opts.content);
    if (opts.footer) {
      var foot = wrap.querySelector('.modal-foot');
      if (typeof opts.footer === 'string') foot.innerHTML = opts.footer;
      else foot.appendChild(opts.footer);
    }

    var entry = { wrap: wrap, box: box, opts: opts, close: close };
    function close(result) {
      var i = modals.indexOf(entry);
      if (i < 0) return;
      modals.splice(i, 1);
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      syncBodyLock();
      if (typeof opts.onClose === 'function') { try { opts.onClose(result); } catch (e) {} }
      var restored = false;
      try {
        if (usableFocus(lastFocus)) {
          lastFocus.focus();
          restored = document.activeElement === lastFocus;
        }
      } catch (e) {}
      // 打开弹层时的触发按钮可能已被隐藏（如安装到桌面）或随列表重绘被移除；焦点不能悬空掉回 body。
      if (!restored && document.activeElement === document.body) focusPageFallback();
    }
    wrap.addEventListener('mousedown', function (e) { if (e.target === wrap && opts.dismissible !== false) close(); });
    var closeBtn = wrap.querySelector('.modal-close');
    if (closeBtn) closeBtn.addEventListener('click', function () { close(); });
    root.appendChild(wrap);
    modals.push(entry);
    syncBodyLock();
    if (typeof opts.onMount === 'function') {
      try { opts.onMount(box, close, entry); }
      catch (e) { F.errors && F.errors.push('err', 'modal onMount: ' + ((e && e.message) || e), '', 0); }
    }
    try {
      var first = box.querySelector('input:not([type=hidden]):not([disabled]), select, textarea, button:not(.modal-close)');
      if (first && first.focus) first.focus();
    } catch (e) {}
    return entry;
  }

  /* 路由切换时统一关闭仍开着的模态框（自顶向下，确认框按 onClose 解析为 false） */
  function closeModals() {
    while (modals.length) {
      var top = modals[modals.length - 1];
      try { top.close(); } catch (e) { modals.pop(); }
    }
    syncBodyLock();
  }

  /* ---------------- 确认框（Promise<boolean>） ---------------- */
  function confirmDialog(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var settled = false;
      var m = modal({
        title: opts.title || '请确认', size: 'sm', dismissible: true,
        content: '<p class="confirm-text">' + U.esc(opts.body || '') + '</p>',
        footer: '<button type="button" class="btn ghost" data-act="cancel">' + U.esc(opts.cancelText || '取消') + '</button>' +
                '<button type="button" class="btn ' + (opts.danger ? 'danger' : 'primary') + '" data-act="ok">' + U.esc(opts.okText || '确定') + '</button>',
        onClose: function () { if (!settled) { settled = true; resolve(false); } }
      });
      var ok = m.wrap.querySelector('[data-act="ok"]');
      var cancel = m.wrap.querySelector('[data-act="cancel"]');
      if (ok) ok.addEventListener('click', function () { settled = true; m.close(true); resolve(true); });
      if (cancel) cancel.addEventListener('click', function () { m.close(); });
    });
  }

  /* ---------------- 全屏浮层（闹钟响铃 / 计时器结束，可跨页面存在） ---------------- */
  function overlay(id, html, onMount) {
    overlayClose(id);
    var prevFocus = document.activeElement;
    var host = document.getElementById('overlays');
    if (!host) return null;
    var el = document.createElement('div');
    el.id = id;
    el.className = 'overlay-layer';
    el.innerHTML = html;
    host.appendChild(el);
    overlays[id] = el;
    overlayFocus[id] = prevFocus;
    syncBodyLock();
    if (typeof onMount === 'function') {
      try { onMount(el, function () { overlayClose(id); }); }
      catch (e) { F.errors && F.errors.push('err', 'overlay ' + id + ': ' + ((e && e.message) || e), '', 0); }
    }
    // 全屏浮层（闹钟/计时器响铃）主动把焦点放到主按钮（停止），键盘 Enter/Space 可直接关闭
    try {
      var primary = el.querySelector('.btn.primary') || el.querySelector('button');
      if (primary && typeof primary.focus === 'function') primary.focus();
    } catch (e) {}
    return el;
  }
  function overlayClose(id) {
    var el = overlays[id];
    var prevFocus = overlayFocus[id] || null;
    if (!el) {
      el = document.getElementById(id);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    } else {
      if (el.parentNode) el.parentNode.removeChild(el);
      delete overlays[id];
    }
    delete overlayFocus[id];
    syncBodyLock();
    if (el) {
      var remaining = topOverlayEl();
      try {
        if (remaining) {
          var topBtn = remaining.querySelector('.btn.primary') || remaining.querySelector('button');
          if (topBtn && topBtn.focus) topBtn.focus();
        } else if (usableFocus(prevFocus)) {
          prevFocus.focus();
        }
        // 响铃时焦点在 body（快捷键打开、触屏/未聚焦按钮）或原按钮已被移除：关闭后不能让焦点悬空在 body。
        if (document.activeElement === document.body) {
          if (modals.length) {
            var modalFirst = focusablesIn(modals[modals.length - 1].box)[0];
            if (modalFirst && modalFirst.focus) modalFirst.focus();
          } else {
            focusPageFallback();
          }
        }
      } catch (e) {}
    }
  }
  function overlayGet(id) { return overlays[id] || document.getElementById(id); }
  function overlayCloseAll() {
    Object.keys(overlays).forEach(function (k) { overlayClose(k); });
    syncBodyLock();
  }

  /* ---------------- 命令面板（Ctrl/⌘ + K） ---------------- */
  function palette() {
    var existing = document.getElementById('paletteInput');
    if (existing) {
      try { existing.focus(); if (existing.select) existing.select(); } catch (e) {}
      return null;
    }
    // 第十轮：响铃等全屏浮层（z-index 高于弹层）正显示时不开面板，否则弹层被压在浮层底下看不见、焦点却被它锁住
    if (modals.length || topOverlayEl()) return null;
    var mode = (F.store ? F.store.get('settings').colorMode : 1);
    var dark = (F.theme && F.theme.resolved) ? F.theme.resolved() === 'dark' : mode === 2;
    var themeLabel = dark ? '切换为浅色模式' : '切换为深色模式';
    var SVG_OPEN = '<svg class="ico-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    function ico(body) { return SVG_OPEN + body + '</svg>'; }
    var items = [
      { label: '心流', hint: '专注 · 呼吸 · 休息', icon: ico('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>'), path: 'focus' },
      { label: '闹钟', hint: '时钟 · 闹钟', icon: ico('<circle cx="12" cy="13" r="7"/><path d="M12 9v4l2.5 1.5M5 3.5 7.5 6M19 3.5 16.5 6"/>'), path: 'clock/alarm' },
      { label: '世界时钟', hint: '时钟 · 283 个城市', icon: ico('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.4 3.8 5.2 3.8 8.5s-1.3 6.1-3.8 8.5M12 3.5C9.5 5.9 8.2 8.7 8.2 12s1.3 6.1 3.8 8.5"/>'), path: 'clock/world' },
      { label: '秒表', hint: '时钟 · 计次', icon: ico('<circle cx="12" cy="13" r="7"/><path d="M12 9.5V13l2.5 1.5M9.5 2.5h5M12 2.5V6M18.5 6.5 20 5"/>'), path: 'clock/stopwatch' },
      { label: '计时器', hint: '时钟 · 多计时器', icon: ico('<path d="M6 3.5h12M6 20.5h12M7 3.5c0 5 5 5.5 5 8.5s-5 3.5-5 8.5M17 3.5c0 5-5 5.5-5 8.5s5 3.5 5 8.5"/>'), path: 'clock/timer' },
      { label: '叶片时钟', hint: '翻页时钟', icon: ico('<rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M4 10h16M4 14h16M12 3.5v17"/>'), path: 'flip' },
      { label: '专注分析', hint: '统计 · 热力图 · 记录', icon: ico('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'), path: 'analytics' },
      { label: '设置', hint: '外观 · 数据 · 关于', icon: ico('<path d="M4 7h10M18 7h2M4 12h2M10 12h10M4 17h7M15 17h5"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="13" cy="17" r="2"/>'), path: 'settings' },
      { label: themeLabel, hint: '外观', icon: ico(dark ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.2M12 19.8V22M2 12h2.2M19.8 12H22M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M19.1 4.9l-1.6 1.6M6.5 17.5l-1.6 1.6"/>' : '<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/>'), action: function () { F.theme.setMode(dark ? 1 : 2); } },
      { label: '跟随系统外观', hint: '外观', icon: ico('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'), action: function () { F.theme.setMode(0); } }
    ];
    return modal({
      title: '快速跳转', size: 'sm',
      content: '<input id="paletteInput" class="input" type="text" placeholder="搜索页面或操作…" autocomplete="off" spellcheck="false" role="combobox" aria-label="搜索页面或操作" aria-expanded="true" aria-controls="paletteList" aria-autocomplete="list">' +
               '<ul id="paletteList" class="palette-list" role="listbox" aria-label="快速跳转结果"></ul>',
      onMount: function (box, close) {
        var input = box.querySelector('#paletteInput');
        var list = box.querySelector('#paletteList');
        var sel = 0, view = [];
        function render() {
          var q = String(input.value || '').trim().toLowerCase();
          view = items.filter(function (it) {
            if (!q) return true;
            return (it.label + ' ' + (it.hint || '')).toLowerCase().indexOf(q) >= 0;
          });
          if (sel >= view.length) sel = Math.max(0, view.length - 1);
          if (!view.length) { list.innerHTML = '<li class="palette-empty">没有匹配项</li>'; input.removeAttribute('aria-activedescendant'); return; }
          list.innerHTML = view.map(function (it, i) {
            return '<li id="palette-opt-' + i + '" class="palette-item' + (i === sel ? ' active' : '') + '" data-i="' + i + '" role="option" aria-selected="' + (i === sel ? 'true' : 'false') + '">' +
              '<span class="palette-ico" aria-hidden="true">' + it.icon + '</span><span class="palette-label">' + U.esc(it.label) + '</span>' +
              '<span class="palette-hint">' + U.esc(it.hint || '') + '</span></li>';
          }).join('');
          input.setAttribute('aria-activedescendant', 'palette-opt-' + sel);
        }
        function run(it) {
          if (!it) return;
          close();
          if (typeof it.action === 'function') it.action();
          else if (it.path && F.router) {
            F.router.navigate(it.path);
            // 从快捷键/页面空白处打开面板时旧焦点是 body，切换路由后给新页一个明确焦点落点
            if (document.activeElement === document.body) {
              var target = document.querySelector('#app .page-title[tabindex]') || document.getElementById('app');
              if (target && target.focus) { try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) {} } }
            }
          }
        }
        input.addEventListener('input', function () { sel = 0; render(); });
        input.addEventListener('keydown', function (e) {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'ArrowDown') { if (view.length) sel = Math.min(view.length - 1, sel + 1); render(); if (e.preventDefault) e.preventDefault(); }
          else if (e.key === 'ArrowUp') { if (view.length) sel = Math.max(0, sel - 1); render(); if (e.preventDefault) e.preventDefault(); }
          else if (e.key === 'Enter') { if (view[sel]) { if (e.preventDefault) e.preventDefault(); run(view[sel]); } }
        });
        list.addEventListener('click', function (e) {
          var li = e.target && e.target.closest ? e.target.closest('[data-i]') : null;
          if (li) run(view[Number(li.getAttribute('data-i'))]);
        });
        render();
      }
    });
  }

  function topOverlayEl() {
    var keys = Object.keys(overlays);
    for (var i = keys.length - 1; i >= 0; i--) {
      var el = overlays[keys[i]];
      if (el && el.parentNode) return el;
    }
    return null;
  }
  function focusablesIn(root) {
    if (!root || !root.querySelectorAll) return [];
    var nodes = root.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])');
    return Array.prototype.filter.call(nodes, function (el) {
      if (el.getAttribute('aria-hidden') === 'true' || el.hidden) return false;
      var p = el;
      while (p && p !== root) {
        if (p.classList && p.classList.contains('hidden')) return false;
        p = p.parentNode;
      }
      return true;
    });
  }
  function trapFocus(root, e) {
    var list = focusablesIn(root);
    if (!list.length) { if (e.preventDefault) e.preventDefault(); try { root.focus(); } catch (err) {} return; }
    var first = list[0], last = list[list.length - 1];
    var active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !root.contains(active)) {
        if (e.preventDefault) e.preventDefault();
        try { last.focus(); } catch (err) {}
      }
    } else if (active === last || !root.contains(active)) {
      if (e.preventDefault) e.preventDefault();
      try { first.focus(); } catch (err) {}
    }
  }

  function init() {
    if (init._done) return;
    init._done = true;
    global.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      // 全屏浮层（响铃）z-index 800 高于模态框 200，键盘焦点陷阱与 Esc 必须先作用于最上层浮层；
      // 否则弹层下还开着确认框时闹钟/计时器响起，Tab 会把焦点抢到浮层底下，Esc 关掉的是被遮住的模态框。
      var ov = topOverlayEl();
      if (e.key === 'Tab') {
        if (ov) { trapFocus(ov, e); return; }
        if (modals.length) {
          var topM = modals[modals.length - 1];
          trapFocus(topM.box, e);
        }
        return;
      }
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      if (ov) {
        if (e.preventDefault) e.preventDefault();
        // 响铃等全屏浮层：Esc 等价于点击主按钮（停止），不绕过业务停止逻辑
        var primary = ov.querySelector('.btn.primary') || ov.querySelector('button');
        if (primary) primary.click();
        else overlayClose(ov.id);
        return;
      }
      if (modals.length) {
        var top = modals[modals.length - 1];
        if (top.opts && top.opts.dismissible === false) return;
        if (e.preventDefault) e.preventDefault();
        top.close();
      }
    });
  }

  F.ui = {
    toast: toast, modal: modal, confirm: confirmDialog, closeModals: closeModals,
    overlay: overlay, overlayClose: overlayClose, overlayGet: overlayGet, overlayCloseAll: overlayCloseAll,
    palette: palette, init: init,
    modalCount: function () { return modals.length; }
  };
})(window);