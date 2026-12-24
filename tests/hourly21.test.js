'use strict';
/* 随心流 Flowin v2 · 每小时整改 #21（网页端 v2.6.9.14.9.1.1.1.2）
 * 1 导入备份文件先看大小：超过 8 MB 在 FileReader 之前直接拒绝，提示明确，不进入确认框、不读文件、不动现有数据。
 * 2 恰好 8 MB / 7 MB / 无 size 元数据仍放行；正常小备份沿用原读取与确认流程，不误伤。
 * 3 设置页说明明确「单个备份文件上限 8 MB」；版本与离线清单一致。
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPTS = [];
HTML.replace(/<script\s+src="([^"]+)"/g, function (_m, src) { SCRIPTS.push(src.split('?')[0]); return _m; });
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; return; } fail++; console.log('  ✗ ' + m); }
function eq(a, e, m) { if (JSON.stringify(a) === JSON.stringify(e)) { pass++; return; } fail++; console.log('  ✗ ' + m + ' => 期望 ' + JSON.stringify(e) + '，实际 ' + JSON.stringify(a)); }

function createApp(hash) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => { const m = String((e && e.message) || e); if (!/Not implemented: window\.scrollTo/.test(m)) pageErrors.push(m); });
  const dom = new JSDOM(HTML, { runScripts: 'outside-only', url: 'https://phil0215.github.io/Flowin/' + (hash || '#/settings'), pretendToBeVisual: true, virtualConsole: vc });
  const window = dom.window;
  const ctx = { dom, window, pageErrors };
  window.scrollTo = function () {};
  window.matchMedia = function (q) { return { matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }; };
  window.requestAnimationFrame = function () { return 1; };
  window.cancelAnimationFrame = function () {};
  window.setInterval = function () { return 1; };
  window.clearInterval = function () {};
  for (const s of SCRIPTS) {
    try { window.eval(fs.readFileSync(path.join(ROOT, s), 'utf8') + '\n//# sourceURL=' + s); }
    catch (e) { pageErrors.push('eval ' + s + ': ' + ((e && e.stack) || e)); }
  }
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) { try { F.app.boot(); } catch (e) { pageErrors.push('boot: ' + e.message); } }
  ctx.F = F; ctx.doc = window.document;
  ctx.$ = (sel) => ctx.doc.querySelector(sel);
  ctx.toasts = () => Array.from(ctx.doc.querySelectorAll('#toasts .toast')).map((e) => e.textContent);
  ctx.lastToast = () => { const t = ctx.toasts(); return t.length ? t[t.length - 1] : ''; };
  return ctx;
}
function spyReader(c) {
  const state = { reads: [], loadResult: null };
  c.window.FileReader = function () {
    const self = this;
    this.readAsText = function (file) {
      state.reads.push(file);
      if (state.loadResult !== null) {
        self.result = state.loadResult;
        if (typeof self.onload === 'function') self.onload();
      }
    };
  };
  return state;
}
function pickFile(c, size, name) {
  const inp = c.$('#importFile');
  const f = { name: name || 'flowin-backup.json' };
  if (size !== undefined) f.size = size;
  Object.defineProperty(inp, 'files', { value: [f], configurable: true });
  inp.dispatchEvent(new c.window.Event('change', { bubbles: true }));
  return inp;
}

async function run() {
  const c = createApp('#/settings');
  const F = c.F;
  const reader = spyReader(c);
  let confirms = [];
  F.ui.confirm = function (opts) { confirms.push(opts); return Promise.resolve(false); };
  F.store.saveNow();
  const beforeRecords = F.store.get('records').length;
  const beforeAlarms = F.store.get('alarms').length;
  const beforeCities = F.store.get('cities').length;

  /* 1. 超过 8 MB：FileReader 之前拒绝，不读、不弹确认、不动数据 */
  {
    pickFile(c, MAX_IMPORT_BYTES + 1, '超大备份.json');
    eq(c.lastToast(), '备份文件过大（上限 8 MB）', '1 超限文件提示明确');
    eq(reader.reads.length, 0, '1 超限文件不进入 FileReader.readAsText');
    eq(confirms.length, 0, '1 超限文件不弹导入确认框');
    eq(F.store.get('records').length, beforeRecords, '1 超限文件不改动心流记录');
    eq(F.store.get('alarms').length, beforeAlarms, '1 超限文件不改动闹钟');
    eq(F.store.get('cities').length, beforeCities, '1 超限文件不改动城市');
    eq(c.doc.querySelectorAll('.modal-backdrop, [role="dialog"]').length, 0, '1 超限文件不产生任何确认弹层');
    pickFile(c, MAX_IMPORT_BYTES * 3, '再选超大.json');
    eq(c.lastToast(), '备份文件过大（上限 8 MB）', '1 重复选择超限文件仍提示');
    eq(reader.reads.length, 0, '1 重复超限仍不读取');
    eq(confirms.length, 0, '1 重复超限仍不弹确认框');
    eq(c.pageErrors.length, 0, '1 超限分支无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 2. 8 MB 边界与 7 MB、无 size 元数据仍放行 */
  {
    const toastsBefore = c.toasts().length;
    pickFile(c, MAX_IMPORT_BYTES, 'exact-8mb.json');
    eq(reader.reads.length, 1, '2 恰好 8 MB 允许读取');
    eq(c.toasts().length, toastsBefore, '2 恰好 8 MB 不新增过大提示');
    pickFile(c, 7 * 1024 * 1024, '7mb.json');
    eq(reader.reads.length, 2, '2 7 MB 允许读取');
    pickFile(c, undefined, 'no-size.json');
    eq(reader.reads.length, 3, '2 无 size 元数据的类 File 对象不误拒');
    eq(confirms.length, 0, '2 仅调用读取、未触发 onload 时不进入确认');
  }

  /* 3. 正常备份沿用原读取→确认流程，不被大小保护误伤 */
  {
    const backup = F.backup.exportData();
    reader.loadResult = JSON.stringify(backup);
    pickFile(c, 512, 'normal.json');
    eq(reader.reads.length, 4, '3 正常小备份进入 FileReader');
    eq(confirms.length, 1, '3 正常小备份弹出导入确认');
    eq(confirms[0] && confirms[0].title, '导入备份', '3 确认框标题保持导入备份');
    ok(confirms[0] && confirms[0].body.indexOf('导入只覆盖备份中包含的分片') >= 0, '3 确认框正文保持原口径');
    eq(c.pageErrors.length, 0, '3 正常路径无页面错误 ' + c.pageErrors.join('|'));
  }

  /* 4. 说明文案与版本/资源一致性 */
  {
    const src = fs.readFileSync(path.join(ROOT, 'js/pages/settings.js'), 'utf8');
    ok(src.indexOf('var MAX_IMPORT_BYTES = 8 * 1024 * 1024;') >= 0, '4 上限常量在 FileReader 之前定义');
    const desc = Array.from(c.doc.querySelectorAll('.set-desc')).map((e) => e.textContent).join('\n');
    ok(desc.indexOf('单个备份文件上限 8 MB') >= 0, '4 设置页明示单个备份文件上限 8 MB');
    eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '4 版本号 2.6.9.14.9.1.1.1.2');
    ok(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').indexOf("flowin-v2.6.9.14.9.1.1.1.2") >= 0, '4 Service Worker 缓存版本同步');
    ok(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').indexOf('?v=2.6.9.14.9.1.1.1.2') >= 0, '4 index.html 资源版本同步');
    ok(fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8').indexOf('"version": "2.6.9.14.9.1.1.1.2"') >= 0 || fs.readFileSync(path.join(ROOT, 'offline-manifest.json'), 'utf8').indexOf('"version":"2.6.9.14.9.1.1.1.2"') >= 0, '4 离线清单版本同步');
  }

  console.log('\n每小时整改 #21（网页端 v2.6.9.14.9.1.1.1.2）：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) process.exitCode = 1;
}
run();