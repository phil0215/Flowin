/* 随心流 Flowin · 设置页（外观 / 心流 / 时钟 / 数据与备份 / 关于 与 诊断）
 * 控件全部用 data-* 驱动 + syncControls 从 store 回填，导入备份 / 清空数据后自动刷新。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var DATA = F.DATA, U = F.util, store = F.store;
  var NUM_KEYS = { colorMode: 1, progressMode: 1, fontScale: 1, rhythm: 1 };
  var MAX_IMPORT_BYTES = 8 * 1024 * 1024; // 备份文件读取上限：先挡在 FileReader 之前，避免超大/误选文件把标签页读卡死

  function setSetting(key, val) {
    store.update('settings', function (s) { var o = Object.assign({}, s); o[key] = val; return o; });
  }
  function optionList(list, value) {
    return list.map(function (o) {
      return '<option value="' + U.esc(String(o.value)) + '"' + (String(o.value) === String(value) ? ' selected' : '') + '>' + U.esc(o.label) + '</option>';
    }).join('');
  }

  function template() {
    return '' +
      '<div class="page-head"><h1 class="page-title" tabindex="-1">设置</h1></div>' +
      '<div class="settings-page"><div class="set-col">' +

        '<section class="card set-card">' +
          '<h2 class="section-title">外观</h2>' +
          '<div class="set-row"><span class="set-label">主题</span>' +
            '<div class="seg" data-key="colorMode" role="group" aria-label="主题"><button type="button" data-val="0">跟随系统</button><button type="button" data-val="1">浅色</button><button type="button" data-val="2">深色</button></div></div>' +
          '<div class="set-row"><span class="set-label">字号</span>' +
            '<div class="seg" data-key="fontScale" role="group" aria-label="字号"><button type="button" data-val="0">标准</button><button type="button" data-val="1">大</button></div></div>' +
        '</section>' +

        '<section class="card set-card">' +
          '<h2 class="section-title">心流</h2>' +
          '<div class="set-row"><span class="set-label">默认专注时长</span>' + stepper('focusMin', 1, '默认专注时长') + '</div>' +
          '<div class="set-row"><span class="set-label">默认休息时长</span>' + stepper('restMin', 1, '默认休息时长') + '</div>' +
          '<div class="set-row"><span class="set-label">默认睡眠时长</span>' + stepper('sleepMin', 1, '默认睡眠时长') + '</div>' +
          '<div class="set-row"><span class="set-label">每日目标</span>' + stepper('dailyGoal', 15, '每日目标') + '</div>' +
          '<div class="set-row"><span class="set-label">默认呼吸节奏</span>' +
            '<select class="input slim" data-select="rhythm" aria-label="默认呼吸节奏">' + optionList(DATA.rhythms.map(function (r, i) { return { value: i, label: r.name }; }), 0) + '</select></div>' +
          '<div class="set-row"><span class="set-label">进度条样式</span>' +
            '<div class="seg" data-key="progressMode" role="group" aria-label="进度条样式"><button type="button" data-val="0">逐点</button><button type="button" data-val="1">单点</button><button type="button" data-val="2">尾迹</button></div></div>' +
          '<div class="set-row"><span class="set-label">提示音与环境音</span><label class="switch"><input type="checkbox" data-bool="soundEnabled" aria-label="提示音与环境音"><span class="switch-track"></span></label></div>' +
          '<p class="set-desc">关闭后完成提示音与环境音都不播放。</p>' +
          '<div class="set-row"><span class="set-label">震动反馈</span><label class="switch"><input type="checkbox" data-bool="vibrate" aria-label="震动反馈"><span class="switch-track"></span></label></div>' +
        '</section>' +
        '</div><div class="set-col">' +

        '<section class="card set-card">' +
          '<h2 class="section-title">时钟</h2>' +
          '<div class="set-row"><span class="set-label">显示秒</span><label class="switch"><input type="checkbox" data-bool="showSecond" aria-label="显示秒"><span class="switch-track"></span></label></div>' +
          '<div class="set-row"><span class="set-label">计时器铃声</span>' +
            '<select class="input slim" data-select="timerRingtone" aria-label="计时器铃声">' + optionList(DATA.ringtones.map(function (r) { return { value: r, label: r }; }), DATA.ringtoneSystem) + '</select></div>' +
        '</section>' +

        '<section class="card set-card">' +
          '<h2 class="section-title">数据与备份</h2>' +
          '<p class="set-desc" id="usageText"></p>' +
          '<div class="btn-row wrap">' +
            '<button type="button" class="btn ghost sm" id="btnExport">导出备份</button>' +
            '<button type="button" class="btn ghost sm" id="btnCopy">复制备份</button>' +
            '<button type="button" class="btn ghost sm" id="btnImport">导入备份</button>' +
            '<button type="button" class="btn ghost sm" id="btnClearRecords">清空心流记录</button>' +
            '<button type="button" class="btn ghost sm" id="btnResetSettings">恢复默认设置</button>' +
            '<button type="button" class="btn danger-text sm" id="btnClearAll">清空全部数据</button>' +
          '</div>' +
          '<input type="file" id="importFile" accept=".json,application/json" class="hidden" aria-label="选择备份文件">' +
          '<p class="set-desc">备份格式为 JSON（schema ' + DATA.schema + '，v2），包含设置、心流记录、城市、主城、闹钟、稍后提醒与计时器；导入只替换备份中包含的分片，未包含的分片保持当前数据；单个备份文件上限 8 MB。</p>' +
        '</section>' +

        '<section class="card set-card">' +
          '<h2 class="section-title">关于</h2>' +
          '<div class="about-head"><img class="about-logo" src="assets/logo.png" alt="随心流 logo" width="44" height="44"><div>' +
            '<div class="about-name">随心流 · Flowin</div>' +
            '<div class="about-desc">' + U.esc(DATA.tagline) + '</div>' +
            '<div class="about-desc">版本 ' + U.esc(F.VERSION) + ' · 开发者 Flowin Studio</div>' +
            '<div class="about-desc">© 2024-2026 随心流. All rights reserved.</div>' +
          '</div></div>' +
          '<div class="about-shortcuts">' +
            '<div class="set-row"><span class="set-label">心流 / 秒表：开始或暂停</span><kbd>Space</kbd></div>' +
            '<div class="set-row"><span class="set-label">快速跳转</span><kbd>Ctrl / ⌘ + K</kbd></div>' +
            '<div class="set-row"><span class="set-label">关闭弹层</span><kbd>Esc</kbd></div>' +
          '</div>' +
          '<p class="set-desc" id="swStatus">离线缓存：检测中…</p>' +
          '<div class="btn-row wrap">' +
            '<button type="button" class="btn ghost sm hidden" id="btnInstall">安装到桌面</button>' +
            '<button type="button" class="btn ghost sm" id="btnDiagnostics">诊断信息</button>' +
          '</div>' +
        '</section>' +
        '</div>' +
      '</div>';
  }

  function stepper(key, size, label) {
    return '<div class="stepper sm" data-step="' + key + '" data-step-size="' + size + '">' +
      '<button type="button" data-delta="-1" aria-label="' + U.esc('减少' + (label || '')) + '">−</button>' +
      '<span class="stepper-val" data-val-for="' + key + '" aria-live="polite" aria-atomic="true"></span>' +
      '<button type="button" data-delta="1" aria-label="' + U.esc('增加' + (label || '')) + '">+</button></div>';
  }

  function openDiagnostics() {
    var usage = F.storage.usage();
    var text = F.errors.dump() + '\n\n存储占用: ' + U.bytes(usage.bytes) + '（' + usage.items + ' 项）\n离线缓存: ' + ((F.app && F.app.swState) || 'unknown');
    F.ui.modal({
      title: '诊断信息', size: 'lg',
      content: '<pre class="diag-pre" id="diagPre">' + U.esc(text) + '</pre>',
      footer: '<button type="button" class="btn ghost" data-act="close">关闭</button>' +
              '<button type="button" class="btn primary" id="btnCopyDiag">复制诊断信息</button>',
      onMount: function (box, close) {
        var c = box.querySelector('[data-act="close"]');
        if (c) c.addEventListener('click', function () { close(); });
        var cp = box.querySelector('#btnCopyDiag');
        if (cp) cp.addEventListener('click', function () {
          U.copyText(text).then(function (ok) { F.ui.toast(ok ? '已复制诊断信息' : '复制失败', { type: ok ? 'ok' : 'warn' }); });
        });
      }
    });
  }

  function mount(el, ctx) {
    el.innerHTML = template();
    var unsubs = [];

    function q(sel) { return el.querySelector(sel); }

    function syncControls() {
      var s = store.get('settings');
      U.$$('.seg[data-key]', el).forEach(function (seg) {
        var k = seg.getAttribute('data-key');
        U.$$('button[data-val]', seg).forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-val') === String(s[k]));
          b.setAttribute('aria-pressed', b.getAttribute('data-val') === String(s[k]) ? 'true' : 'false');
        });
      });
      U.$$('[data-bool]', el).forEach(function (cb) { cb.checked = s[cb.getAttribute('data-bool')] !== false; });
      U.$$('[data-select]', el).forEach(function (sel) { sel.value = String(s[sel.getAttribute('data-select')]); });
      U.$$('[data-val-for]', el).forEach(function (sp) {
        var k = sp.getAttribute('data-val-for');
        sp.textContent = s[k] + ' 分钟';
      });
      // 步进器到边界时真正禁用按钮，不再显示可点却点了没反应
      U.$$('.stepper[data-step]', el).forEach(function (wrap) {
        var k = wrap.getAttribute('data-step');
        var cur = Number(s[k]);
        var min = k === 'dailyGoal' ? DATA.dailyGoalRange.min : 1;
        var max = k === 'dailyGoal' ? DATA.dailyGoalRange.max : 120;
        var minus = wrap.querySelector('[data-delta="-1"]');
        var plus = wrap.querySelector('[data-delta="1"]');
        if (minus) minus.disabled = cur <= min;
        if (plus) plus.disabled = cur >= max;
      });
      var st = store.state, usage = F.storage.usage();
      var ut = q('#usageText');
      if (ut) ut.textContent = '已用 ' + U.bytes(usage.bytes) + '（' + st.records.length + ' 条心流记录 · ' + st.alarms.length + ' 个闹钟 · ' + st.cities.length + ' 个城市 · ' + st.timers.length + ' 个计时器）';
      // 没有记录时「清空心流记录」无可清内容：与专注分析页同口径，禁用而不是弹一个删空气的确认框
      var clearRec = q('#btnClearRecords');
      if (clearRec) clearRec.disabled = st.records.length === 0;
      var sw = q('#swStatus');
      if (sw) {
        var map = {
          ready: '离线缓存：已启用', registered: '离线缓存：已注册', failed: '离线缓存：注册失败',
          pending: '离线缓存：注册中…',
          unsupported: '离线缓存：当前浏览器不支持', dev: '离线缓存：本地调试未启用'
        };
        sw.textContent = map[(F.app && F.app.swState) || 'unsupported'] || '离线缓存：未启用';
      }
      var inst = q('#btnInstall');
      if (inst) inst.classList.toggle('hidden', !(F.app && F.app.installPrompt));
    }

    function handleImportText(text) {
      var obj;
      try { obj = JSON.parse(String(text == null ? '' : text)); }
      catch (e) { F.ui.toast('JSON 解析失败', { type: 'warn' }); return; }
      var v = F.backup.validate(obj);
      if (!v.ok) { F.ui.toast(v.error, { type: 'warn' }); return; }
      F.ui.confirm({ title: '导入备份', body: '导入只覆盖备份中包含的分片（设置、心流记录、城市、主城、闹钟、稍后提醒、计时器），未包含的分片保持当前数据。确定继续？', okText: '导入', danger: true })
        .then(function (ok) {
          if (!ok) return;
          // 第九轮：先导入、成功后再停止当前运行态并清会话键。
          // 旧顺序无论导入是否成功都先 resetRuntime，导入失败会把正在跑的专注/秒表也一并掐掉。
          var res = F.backup.importData(obj);
          if (res.ok) {
            // 仅导入城市/主城的备份不碰运行会话，避免无谓掐断正在进行的专注与秒表
            if (res.affectsRuntime !== false) {
              F.storage.remove('focusSession');
              F.storage.remove('swSession');
              if (F.app && F.app.resetRuntime) F.app.resetRuntime();
            }
            var allShards = ['settings', 'records', 'cities', 'mainCityId', 'alarms', 'snooze', 'timers'];
            var labels = { settings: '设置', records: '心流记录', cities: '城市', mainCityId: '主城', alarms: '闹钟', snooze: '稍后提醒', timers: '计时器' };
            var applied = (res.applied || []).filter(function (k) { return allShards.indexOf(k) >= 0; });
            var partial = applied.length > 0 && applied.length < allShards.length
              ? '（仅导入：' + applied.map(function (k) { return labels[k]; }).join('、') + '）' : '';
            F.ui.toast('已导入备份：' + res.counts.records + ' 条记录 · ' + res.counts.alarms + ' 个闹钟 · ' + res.counts.cities + ' 个城市' + partial, { type: 'ok', duration: 3200 });
          } else F.ui.toast('导入失败：' + res.error, { type: 'warn' });
        });
    }

    F.pages.settings._activeImport = handleImportText;

    function onClick(e) {
      var t = e.target;
      if (!t.closest) return;
      var segBtn = t.closest('.seg[data-key] button[data-val]');
      if (segBtn) {
        var key = segBtn.closest('.seg').getAttribute('data-key');
        var raw = segBtn.getAttribute('data-val');
        setSetting(key, NUM_KEYS[key] ? Number(raw) : raw);
        return;
      }
      var stepBtn = t.closest('[data-step] button[data-delta]');
      if (stepBtn) {
        var wrap = stepBtn.closest('[data-step]');
        var sk = wrap.getAttribute('data-step');
        var delta = Number(stepBtn.getAttribute('data-delta'));
        var size = Number(wrap.getAttribute('data-step-size')) || 1;
        var cur = store.get('settings')[sk];
        // 每日目标按 15 分钟档位对齐：导入/旧数据里出现 17 这类非整档值时，点 + / - 也回到 30 / 15，不会在 17、32、47 间游走
        var next = sk === 'dailyGoal'
          ? U.clamp(Math.round(cur / size) * size + delta * size, DATA.dailyGoalRange.min, DATA.dailyGoalRange.max)
          : F.adjustMinutes(cur, delta);
        setSetting(sk, next);
        return;
      }
      if (t.closest('#btnExport')) {
        var ok = F.backup.download();
        F.ui.toast(ok ? '已导出备份文件' : '导出失败', { type: ok ? 'ok' : 'warn' });
        return;
      }
      if (t.closest('#btnCopy')) {
        F.backup.copy().then(function (ok) { F.ui.toast(ok ? '已复制备份到剪贴板' : '复制失败，请改用导出备份', { type: ok ? 'ok' : 'warn' }); });
        return;
      }
      if (t.closest('#btnImport')) {
        var file = q('#importFile');
        if (file) file.click();
        return;
      }
      if (t.closest('#btnClearRecords')) {
        if (store.get('records').length === 0) return;
        F.ui.confirm({ title: '清空心流记录', body: '将删除全部心流记录与统计数据，设置和闹钟不受影响。', okText: '清空', danger: true })
          .then(function (ok) {
            if (!ok) return;
            store.set('records', []);
            F.ui.toast('已清空心流记录');
            // 记录清空后该按钮会被禁用，焦点不能留在被禁用按钮上掉回 body；交给稳定的相邻操作「导出备份」
            var next = q('#btnExport');
            if (next && next.focus) { try { next.focus({ preventScroll: true }); } catch (e) { try { next.focus(); } catch (e2) {} } }
          });
        return;
      }
      if (t.closest('#btnResetSettings')) {
        F.ui.confirm({ title: '恢复默认设置', body: '外观、心流、时钟等设置会恢复为初始值，记录与闹钟不受影响。', okText: '恢复默认' })
          .then(function (ok) {
            if (!ok) return;
            store.set('settings', U.clone(DATA.defaultSettings));
            F.ui.toast('已恢复默认设置', { type: 'ok' });
          });
        return;
      }
      if (t.closest('#btnClearAll')) {
        F.ui.confirm({ title: '清空全部数据', body: '所有设置、心流记录、闹钟、城市和计时器都会恢复为初始状态，且无法恢复。', okText: '全部清空', danger: true })
          .then(function (ok) {
            if (!ok) return;
            store.clearAll();
            if (F.app && F.app.resetRuntime) F.app.resetRuntime();
            F.ui.toast('已清空全部数据', { type: 'ok' });
          });
        return;
      }
      if (t.closest('#btnDiagnostics')) { openDiagnostics(); return; }
      if (t.closest('#btnInstall')) {
        if (!(F.app && F.app.installPrompt)) return;
        var promptEvent = F.app.installPrompt;
        F.app.installPrompt = null;
        try {
          promptEvent.prompt();
          if (promptEvent.userChoice && promptEvent.userChoice.then) {
            promptEvent.userChoice.then(function (c) {
              F.ui.toast(c && c.outcome === 'accepted' ? '已添加到桌面' : '已取消安装');
              syncControls();
            });
          }
        } catch (err) { F.ui.toast('安装提示不可用', { type: 'warn' }); }
        syncControls();
        // 安装提示只能使用一次：同步后按钮被隐藏，焦点若留在隐藏按钮上会掉回 body；交给相邻的诊断按钮。
        var instBtn = q('#btnInstall');
        if (instBtn && instBtn.classList.contains('hidden')) {
          var diagBtn = q('#btnDiagnostics');
          if (diagBtn && diagBtn.focus) { try { diagBtn.focus({ preventScroll: true }); } catch (err2) { try { diagBtn.focus(); } catch (err3) {} } }
        }
        return;
      }
    }

    function onChange(e) {
      var t = e.target;
      if (!t) return;
      if (t.matches && t.matches('input[data-bool]')) {
        setSetting(t.getAttribute('data-bool'), !!t.checked);
        return;
      }
      if (t.matches && t.matches('select[data-select]')) {
        var key = t.getAttribute('data-select');
        setSetting(key, NUM_KEYS[key] ? Number(t.value) : String(t.value));
        return;
      }
      if (t.id === 'importFile') {
        var f = t.files && t.files[0];
        if (!f) return;
        if (typeof f.size === 'number' && f.size > MAX_IMPORT_BYTES) {
          F.ui.toast('备份文件过大（上限 8 MB）', { type: 'warn' });
          try { t.value = ''; } catch (err) {}
          return;
        }
        if (typeof global.FileReader === 'function') {
          var reader = new global.FileReader();
          reader.onload = function () { handleImportText(String(reader.result || '')); };
          reader.onerror = function () { F.ui.toast('文件读取失败', { type: 'warn' }); };
          reader.readAsText(f);
        } else {
          F.ui.toast('当前环境不支持读取文件', { type: 'warn' });
        }
        try { t.value = ''; } catch (err) {}
      }
    }

    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
    unsubs.push(store.subscribe('*', syncControls));
    unsubs.push(F.bus.on('sw:state', syncControls));
    unsubs.push(F.bus.on('install:available', syncControls));
    syncControls();

    return function cleanup() {
      el.removeEventListener('click', onClick);
      el.removeEventListener('change', onChange);
      unsubs.forEach(function (fn) { try { fn(); } catch (e) {} });
      if (F.pages.settings._activeImport === handleImportText) F.pages.settings._activeImport = null;
    };
  }

  F.pages = F.pages || {};
  F.pages.settings = { mount: mount, _activeImport: null };
})(window);