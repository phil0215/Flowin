'use strict';
/* 随心流 Flowin v2 · 每小时吐槽整改 #17（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 弹层焦点兜底：从 body（Ctrl/⌘+K、触屏或未聚焦按钮）打开模态框/响铃浮层，关闭后不再把 body 当成可恢复焦点，焦点落到当前页标题/#app
 * 2 对比度令牌：浅/深色 secondary/tertiary、蓝色文字与实心按钮、红色危险按钮与成功文字均达到 WCAG AA 4.5:1；实心控件拆用 --primary-fill / --danger-fill
 * 3 超窄屏（≤380px）时钟四页签紧凑规则，避免大字号下文字顶出药丸
 * 4 版本 2.6.9.14.9.1.1.1.2 与资源清单一致
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPTS = [];
HTML.replace(/<script\s+src="([^"]+)"/g, function (_m, src) { SCRIPTS.push(src.split('?')[0]); return _m; });

let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; return; } fail++; console.log('  ✗ ' + m); }
function eq(a, e, m) { if (JSON.stringify(a) === JSON.stringify(e)) { pass++; return; } fail++; console.log('  ✗ ' + m + ' => 期望 ' + JSON.stringify(e) + '，实际 ' + JSON.stringify(a)); }
const BASE = new Date(2026, 11, 24, 10, 0, 0, 0).getTime();
const wait = () => new Promise((r) => setTimeout(r, 0));

function createApp(hash, setup) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/focus'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors };
  let fakeNow = BASE;
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.Date.now = function () { return fakeNow; };
  let seq = 0;
  window.requestAnimationFrame = function () { return ++seq; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function () { return ++seq; };
  window.clearInterval = function () {};
  if (typeof setup === 'function') setup(window);
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) { try { F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  ctx.F = F; ctx.doc = window.document;
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  ctx.$$ = (sel) => Array.from(ctx.doc.querySelectorAll(sel));
  ctx.go = (hash) => { window.location.hash = hash; window.dispatchEvent(new window.HashChangeEvent('hashchange')); };
  return ctx;
}

/* ---------------- WCAG 对比度工具 ---------------- */
function hexLum(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return NaN;
  const v = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  const lin = v.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrast(a, b) {
  const la = hexLum(a), lb = hexLum(b);
  if (!isFinite(la) || !isFinite(lb)) return 0;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function themeTokens(name) {
  const css = fs.readFileSync(path.join(ROOT, 'css/tokens.css'), 'utf8');
  const re = new RegExp(':root\\[data-theme="' + name + '"\\]\\s*\\{([\\s\\S]*?)\\}');
  const m = re.exec(css);
  const out = {};
  if (!m) return out;
  m[1].replace(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{6})/g, function (_x, k, v) { out[k] = v; return _x; });
  return out;
}

async function run() {
  /* 1. 模态框/命令面板从 body 打开：关闭焦点落页标题，不只依赖 body 假恢复 */
  {
    const c = createApp('#/settings');
    eq(c.doc.activeElement, c.doc.body, '1 首屏焦点在 body');
    c.F.ui.palette();
    eq(c.F.ui.modalCount(), 1, '1 从 body 打开命令面板');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'paletteInput', '1 命令面板初始焦点在搜索框');
    c.$('#paletteInput').dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    eq(c.F.ui.modalCount(), 0, '1 Esc 关闭命令面板');
    eq(c.doc.activeElement, c.$('.page-title'), '1 命令面板从 body 打开后关闭，焦点落到设置页标题而非 body');

    // 直接 modal 从 body 打开再 Esc 关闭
    c.doc.activeElement.blur();
    eq(c.doc.activeElement, c.doc.body, '1 失焦后焦点在 body');
    c.F.ui.modal({ title: '焦点探针', content: '<p>探针</p>', footer: '<button type="button" class="btn primary" id="probeOk">好</button>' });
    eq(c.F.ui.modalCount(), 1, '1 探针模态框已打开');
    c.$('#probeOk').dispatchEvent(new c.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    eq(c.F.ui.modalCount(), 0, '1 Esc 关闭探针模态框');
    eq(c.doc.activeElement, c.$('.page-title'), '1 从 body 打开的模态框关闭后焦点落页标题');

    // 正常按钮触发仍回原按钮，不被页标题兜底抢走
    const trig = c.$('#btnDiagnostics');
    trig.focus(); trig.click();
    eq(c.F.ui.modalCount(), 1, '1 诊断弹层已打开');
    c.$('#modalRoot .modal-close').click();
    eq(c.doc.activeElement, trig, '1 正常触发按钮关闭弹层后焦点回到原按钮');
    eq(c.pageErrors.length, 0, '1 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 响铃浮层从 body 打开：关闭后焦点落页标题；从触发按钮打开仍回原按钮 */
  {
    const c = createApp('#/settings');
    c.doc.activeElement.blur();
    eq(c.doc.activeElement, c.doc.body, '2 响铃前焦点在 body');
    c.F.ui.overlay('probe17Body', '<button type="button" class="btn primary" id="probe17Stop">停止</button>', function (el, close) {
      el.querySelector('#probe17Stop').addEventListener('click', close);
    });
    eq(c.doc.activeElement && c.doc.activeElement.id, 'probe17Stop', '2 浮层打开后焦点在停止按钮');
    c.$('#probe17Stop').click();
    eq(c.F.ui.overlayGet('probe17Body'), null, '2 浮层已关闭');
    eq(c.doc.activeElement, c.$('.page-title'), '2 从 body 打开的响铃浮层关闭后焦点落页标题而非 body');

    const trig = c.$('#btnResetSettings');
    trig.focus();
    c.F.ui.overlay('probe17Trig', '<button type="button" class="btn primary" id="probe17Stop2">停止</button>', function (el, close) {
      el.querySelector('#probe17Stop2').addEventListener('click', close);
    });
    eq(c.doc.activeElement && c.doc.activeElement.id, 'probe17Stop2', '2 第二层浮层打开后焦点在停止按钮');
    c.$('#probe17Stop2').click();
    eq(c.doc.activeElement, trig, '2 从可见按钮处响铃，关闭后焦点回原按钮');

    // 双层浮层：关闭上层后焦点交给剩余浮层主按钮
    c.F.ui.overlay('probe17A', '<button type="button" class="btn primary" id="probe17AStop">停止 A</button>');
    c.F.ui.overlay('probe17B', '<button type="button" class="btn primary" id="probe17BStop">停止 B</button>');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'probe17BStop', '2 后开的浮层获得焦点');
    c.F.ui.overlayClose('probe17B');
    eq(c.doc.activeElement && c.doc.activeElement.id, 'probe17AStop', '2 关闭上层浮层后焦点交给剩余浮层主按钮');
    c.F.ui.overlayClose('probe17A');
    eq(c.pageErrors.length, 0, '2 无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 3. 对比度令牌静态核算：WCAG AA（普通文本 4.5:1） */
  {
    const L = themeTokens('light'), D = themeTokens('dark');
    ok(Object.keys(L).length >= 20 && Object.keys(D).length >= 20, '3 能解析浅色/深色令牌定义');
    eq(L['primary-fill'], '#0A59F7', '3 浅色 --primary-fill 已定义');
    eq(D['primary-fill'], '#2F70E0', '3 深色 --primary-fill 改为较深的可承白字蓝');
    ok(L['danger-fill'] && D['danger-fill'], '3 浅/深色 --danger-fill 均已定义');
    ok(L['danger-press'] && D['danger-press'], '3 浅/深色 --danger-press 均已定义');
    eq(L['primary'], '#0A59F7', '3 浅色文字主色保持单一品牌蓝');
    eq(D['primary'], '#6EA6FF', '3 深色文字主色提到 AA 对比');
    eq(L['text-secondary'], '#525B69', '3 浅色次级文字改用更深的灰');
    eq(L['text-tertiary'], '#636C7A', '3 浅色三级文字改用 AA 灰');
    eq(D['text-secondary'], '#B2B6BF', '3 深色次级文字提亮');
    eq(D['text-tertiary'], '#9CA3B1', '3 深色三级文字提亮');
    const pairs = [
      ['浅色主文字/卡片', '#1D2129', L['card-bg']],
      ['浅色次级文字/卡片', L['text-secondary'], L['card-bg']],
      ['浅色次级文字/页面', L['text-secondary'], L['page-bg']],
      ['浅色次级文字/surface-2', L['text-secondary'], L['surface-2']],
      ['浅色三级文字/卡片', L['text-tertiary'], L['card-bg']],
      ['浅色三级文字/页面', L['text-tertiary'], L['page-bg']],
      ['浅色三级文字/surface-2', L['text-tertiary'], L['surface-2']],
      ['深色主文字/卡片', D['text-primary'], D['card-bg']],
      ['深色次级文字/卡片', D['text-secondary'], D['card-bg']],
      ['深色次级文字/surface-2', D['text-secondary'], D['surface-2']],
      ['深色三级文字/卡片', D['text-tertiary'], D['card-bg']],
      ['深色三级文字/页面', D['text-tertiary'], D['page-bg']],
      ['深色三级文字/surface-2', D['text-tertiary'], D['surface-2']],
      ['浅色实心蓝底白字', L['primary-ink'], L['primary-fill']],
      ['浅色实心蓝 hover 白字', L['primary-ink'], L['primary-press']],
      ['深色实心蓝底白字', D['primary-ink'], D['primary-fill']],
      ['深色实心蓝 hover 白字', D['primary-ink'], D['primary-press']],
      ['浅色蓝色文字/卡片', L['primary'], L['card-bg']],
      ['浅色蓝色文字/浅蓝底', L['primary'], L['primary-light']],
      ['深色蓝色文字/卡片', D['primary'], D['card-bg']],
      ['深色蓝色文字/浅蓝底', D['primary'], D['primary-light']],
      ['浅色红色实心底白字', '#FFFFFF', L['danger-fill']],
      ['浅色红色 hover 白字', '#FFFFFF', L['danger-press']],
      ['深色红色实心底白字', '#FFFFFF', D['danger-fill']],
      ['深色红色 hover 白字', '#FFFFFF', D['danger-press']],
      ['浅色红色文字/卡片', L['accent-red'], L['card-bg']],
      ['浅色红色文字/浅红底', L['accent-red'], L['accent-red-light']],
      ['深色红色文字/卡片', D['accent-red'], D['card-bg']],
      ['深色红色文字/浅红底', D['accent-red'], D['accent-red-light']],
      ['浅色成功文字/浅绿底', L['ok'], L['ok-light']],
      ['深色成功文字/浅绿底', D['ok'], D['ok-light']],
      ['浅色警示文字/浅橙底', L['warn'], L['warn-light']],
      ['深色警示文字/浅橙底', D['warn'], D['warn-light']],
      ['浅色心流球文字/球底', L['orb-ink'], L['orb-bg']],
      ['深色心流球文字/球底', D['orb-ink'], D['orb-bg']],
      ['浅色翻页副文字/翻页底', L['flip-sub'], L['flip-bg']],
      ['深色翻页副文字/翻页底', D['flip-sub'], D['flip-bg']]
    ];
    for (const [label, fg, bg] of pairs) {
      const r = contrast(fg, bg);
      ok(r >= 4.5, '3 ' + label + ' 对比 ' + (Math.round(r * 100) / 100) + ':1 应 ≥4.5（' + fg + ' on ' + bg + '）');
    }
  }

  /* 4. 样式接线：实心控件走填充令牌，文字型主色仍用 --primary；超窄屏页签紧凑 */
  {
    const base = fs.readFileSync(path.join(ROOT, 'css/base.css'), 'utf8');
    const comp = fs.readFileSync(path.join(ROOT, 'css/components.css'), 'utf8');
    const pages = fs.readFileSync(path.join(ROOT, 'css/pages.css'), 'utf8');
    ok(/\.skip-link\s*\{[^}]*background:\s*var\(--primary-fill\)/.test(base), '4 跳转链接背景用 --primary-fill');
    ok(/\.btn\.primary\s*\{\s*background:\s*var\(--primary-fill\)/.test(comp), '4 主按钮背景用 --primary-fill');
    ok(/\.btn\.danger\s*\{\s*background:\s*var\(--danger-fill\)/.test(comp), '4 危险按钮背景用 --danger-fill');
    ok(/\.btn\.danger:hover:not\(:disabled\)\s*\{\s*background:\s*var\(--danger-press\);\s*opacity:\s*1;/.test(comp), '4 危险按钮 hover 用深一档底色而非整体降透明度');
    ok(/\.switch input:checked \+ \.switch-track\s*\{\s*background:\s*var\(--primary-fill\)/.test(comp), '4 开关开启态用 --primary-fill');
    ok(/\.day-btn\.active\s*\{[^}]*background:\s*var\(--primary-fill\)[^}]*border-color:\s*var\(--primary-fill\)/.test(comp), '4 星期选中态用 --primary-fill');
    ok(/\.mode-chip\.active\s*\{[^}]*background:\s*var\(--primary-fill\)[^}]*border-color:\s*var\(--primary-fill\)/.test(pages), '4 心流模式选中态用 --primary-fill');
    ok(/\.goal-bar i\s*\{[^}]*background:\s*var\(--primary-fill\)/.test(pages), '4 目标进度条用 --primary-fill');
    ok(/\.timer-fill\s*\{[^}]*background:\s*var\(--primary-fill\)/.test(pages), '4 计时器进度条用 --primary-fill');
    ok(/\.bar-col\.today \.bar-fill\s*\{\s*background:\s*var\(--primary-fill\)/.test(pages), '4 今日柱状图用 --primary-fill');
    ok(/\.dist-fill\s*\{[^}]*background:\s*var\(--primary-fill\)/.test(pages), '4 时长分布条用 --primary-fill');
    ok(/\.tab\.active\s*\{\s*background:\s*var\(--card-bg\);\s*color:\s*var\(--primary\)/.test(comp), '4 页签激活态为浅底蓝字，继续用 --primary 文字色');
    ok(/@media \(max-width: 380px\)\s*\{\s*\.tabs\s*\{\s*padding:\s*3px;\s*gap:\s*2px;\s*\}\s*\.tab\s*\{\s*min-width:\s*0;\s*padding:\s*0 8px;\s*font-size:\s*0\.8125rem;\s*\}\s*\}/.test(comp), '4 ≤380px 时钟页签紧凑规则存在');
    ok(/\.tab\s*\{\s*flex:\s*1 1 0;\s*min-width:\s*64px;/.test(comp), '4 默认页签规则保持不变');
  }

  /* 5. 版本与资源清单一致 */
  {
    const c = createApp('#/focus');
    eq(c.F.VERSION, '2.6.9.14.9.1.1.1.2', '5 F.VERSION 为 2.6.9.14.9.1.1.1.2');
    eq(c.F.VERSION === '2.6.9.13', false, '5 旧版号 2.6.9.13 已替换');
    const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    eq((idx.match(/\?v=2\.6\.9\.14\.9\.1\.1\.1\.2/g) || []).length, 35, '5 index.html 35 处引用 2.6.9.14.9.1.1.1.2');
    eq(idx.indexOf('?v=2.6.9.13') >= 0, false, '5 index.html 无 2.6.9.13 旧引用');
    eq(idx.indexOf('src="js/data/config.js?v=2.6.9.14.9.1.1.1.2"') >= 0, true, '5 config.js 查询串已更新');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    ok(sw.indexOf("CACHE_VERSION = 'flowin-v2.6.9.14.9.1.1.1.2'") >= 0 || sw.indexOf("CACHE_VERSION='flowin-v2.6.9.14.9.1.1.1.2'") >= 0, '5 sw.js 缓存版本为 flowin-v2.6.9.14.9.1.1.1.2');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8'));
    eq(man.version, '2.6.9.14.9.1.1.1.2', '5 offline-manifest 版本 2.6.9.14.9.1.1.1.2');
    eq(man.assets.length, 40, '5 离线清单 40 个资源');
    ok(man.assets.indexOf('tests/hourly17.test.js') < 0, '5 离线清单不包含测试文件');
    eq(c.pageErrors.length, 0, '5 无页面错误 ' + c.pageErrors.join('|'));
  }

  console.log('PASS hourly17: ' + pass + ' passed' + (fail ? ', ' + fail + ' failed' : ''));
  if (fail) process.exitCode = 1;
}
run().catch(function (e) { console.error(e); process.exitCode = 1; });