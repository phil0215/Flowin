'use strict';
/* 随心流 Flowin v2 · 冒烟测试（jsdom）
 * 运行：NODE_PATH=/tmp/flowin_test/node_modules node tests/smoke.test.js
 * 覆盖：启动、数据/默认值、统计/工具/备份纯函数、设置页、命令面板、主题、心流全流程、秒表、
 *       闹钟（增删改/校验/响铃/稍后提醒/停止/单次自动关闭/重复规则）、世界时钟（283 城搜索/重复/主城/删除）、
 *       多计时器（上限/暂停继续/到点响铃排队/跨页面）、叶片时钟、专注分析（图表/删除/清空）、
 *       错误日志与存储隔离、v1 → v2 迁移。
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPTS = [];
HTML.replace(/<script\s+src="([^"]+)"/g, function (_m, src) { SCRIPTS.push(src.split('?')[0]); return _m; });

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg) {
  if (cond) { pass++; return true; }
  fail++; failures.push(msg);
  console.log('  ✗ ' + msg);
  return false;
}
function eq(actual, expected, msg) {
  const a = typeof actual === 'object' && actual !== null ? JSON.stringify(actual) : actual;
  const e = typeof expected === 'object' && expected !== null ? JSON.stringify(expected) : expected;
  if (a === e) { pass++; return true; }
  const m = msg + ' => 期望 ' + e + '，实际 ' + a;
  fail++; failures.push(m);
  console.log('  ✗ ' + m);
  return false;
}
function section(name) { console.log('\n▶ ' + name); }

function createApp(preload) {
  const vc = new VirtualConsole();
  const pageErrors = [];
  vc.on('jsdomError', (e) => {
    const m = String((e && e.message) || e);
    if (/Not implemented: window\.scrollTo/.test(m)) return;
    pageErrors.push(m + (e && e.detail ? ' :: ' + String(e.detail).slice(0, 300) : ''));
  });
  const dom = new JSDOM(HTML, {
    runScripts: 'outside-only',
    url: 'https://phil0215.github.io/Flowin/',
    pretendToBeVisual: true,
    virtualConsole: vc
  });
  const window = dom.window;
  const ctx = { dom, window, pageErrors, rafQueue: new Map(), rafSeq: 0, intervals: new Map(), intervalSeq: 0, now: 0 };
  let fakeNow = new Date(2026, 11, 23, 10, 0, 0, 0).getTime(); // 本地时间 2026-12-23（周三）10:00:00
  ctx.now = fakeNow;
  ctx.advance = (ms) => { fakeNow += ms; ctx.now = fakeNow; return fakeNow; };
  ctx.setNow = (ts) => { fakeNow = ts; ctx.now = ts; return ts; };

  window.scrollTo = function () {};
  window.matchMedia = function (q) {
    return { matches: false, media: q, addEventListener: function () {}, removeEventListener: function () {}, addListener: function () {}, removeListener: function () {} };
  };
  window.Date.now = function () { return fakeNow; };
  window.requestAnimationFrame = function (cb) { const id = ++ctx.rafSeq; ctx.rafQueue.set(id, cb); return id; };
  window.cancelAnimationFrame = function (id) { ctx.rafQueue.delete(id); };
  window.setInterval = function (fn, ms) { const id = ++ctx.intervalSeq; ctx.intervals.set(id, { fn, ms }); return id; };
  window.clearInterval = function (id) { ctx.intervals.delete(id); };
  ctx.flushRaf = function (ts) {
    const list = Array.from(ctx.rafQueue.values());
    ctx.rafQueue.clear();
    for (const cb of list) cb(ts === undefined ? fakeNow : ts);
  };
  ctx.runIntervals = function (ms) {
    for (const it of Array.from(ctx.intervals.values())) if (it.ms === ms) it.fn();
  };

  // 让 HTML 里“未带 src 的内联主题预应用脚本”按无脚本环境跳过（outside-only 模式本来就不执行）

  if (typeof preload === 'function') preload(window);

  const t0 = Date.now();
  for (const s of SCRIPTS) {
    const full = path.join(ROOT, s);
    const code = fs.readFileSync(full, 'utf8');
    try {
      window.eval(code + '\n//# sourceURL=' + s);
    } catch (e) {
      pageErrors.push('eval ' + s + ' 失败: ' + ((e && e.stack) || e));
    }
  }
  ctx.evalMs = Date.now() - t0;
  const F = window.FLOWIN;
  if (F && F.app && !F.app.booted) {
    try { F.app.boot(); } catch (e) { pageErrors.push('boot 失败: ' + ((e && e.stack) || e)); }
  }
  ctx.F = F;
  ctx.doc = window.document;
  return ctx;
}

function helpers(ctx) {
  const { window, doc, F } = ctx;
  const $ = (sel, root) => (root || doc).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || doc).querySelectorAll(sel));
  const click = (target, root) => {
    const el = typeof target === 'string' ? $(target, root) : target;
    if (!el) throw new Error('找不到元素: ' + target);
    el.click();
    return el;
  };
  const setVal = (el, v, evt) => {
    if (typeof el === 'string') el = $(el);
    el.value = String(v);
    el.dispatchEvent(new window.Event(evt || 'input', { bubbles: true }));
    return el;
  };
  const choose = (el, v) => {
    if (typeof el === 'string') el = $(el);
    el.value = String(v);
    el.dispatchEvent(new window.Event('change', { bubbles: true }));
    return el;
  };
  const check = (el, val) => {
    el.checked = !!val;
    el.dispatchEvent(new window.Event('change', { bubbles: true }));
    return el;
  };
  const fire = (el, type) => { el.dispatchEvent(new window.Event(type, { bubbles: true })); return el; };
  const key = (k, target, extra) => {
    const e = new window.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, extra || {}));
    (target || doc.body).dispatchEvent(e);
    return e;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
  const toasts = () => $$('#toasts .toast').map((e) => e.textContent);
  const lastToast = () => { const t = toasts(); return t.length ? t[t.length - 1] : ''; };
  const nav = (p) => { F.router.navigate(p); };
  return { $, $$, click, setVal, choose, check, fire, key, wait, toasts, lastToast, nav };
}

async function main() {
  section('一、启动与默认状态');
  const ctx = createApp();
  const { window, doc, F } = ctx;
  const H = helpers(ctx);
  const { $, $$, click, setVal, choose, check, fire, key, wait, lastToast, nav } = H;
  const rt = () => F.pages.focus._rt;

  ok(!!F, 'window.FLOWIN 已创建');
  eq(F.VERSION, '2.6.9.14.9.1.1.1.2', '版本号 2.6.9.14.9.1.1.1.2');
  ok(F.app.booted === true, 'boot 已执行');
  ok(!doc.getElementById('bootSkeleton'), '骨架屏 #bootSkeleton 已移除');
  ok(!doc.getElementById('appShell').hasAttribute('hidden'), '#appShell 已显示');
  eq(doc.documentElement.dataset.theme, 'light', '默认浅色主题');
  eq(doc.documentElement.dataset.font, 'std', '默认标准字号');
  eq(window.location.hash, '#/focus', '默认路由 #/focus');
  ok(doc.title.indexOf('心流') >= 0 && doc.title.indexOf('Flowin') >= 0, '标题含 心流 / Flowin: ' + doc.title);
  eq($$('[data-nav="focus"].active').length, 2, '顶栏 + 底栏高亮 focus');
  ok($('#btnTheme') && $('#btnPalette'), '顶栏按钮存在');

  const st = F.store;
  eq(st.get('settings').focusMin, 25, '默认 focusMin 25');
  eq(st.get('settings').restMin, 5, '默认 restMin 5');
  eq(st.get('settings').sleepMin, 30, '默认 sleepMin 30');
  eq(st.get('settings').colorMode, 1, '默认 colorMode 1');
  eq(st.get('settings').dailyGoal, 60, '默认 dailyGoal 60');
  eq(st.get('settings').soundscape, 'none', '默认 soundscape none');
  eq(st.get('records').length, 0, '默认无记录');
  eq(st.get('cities').map((c) => c.name).join(','), '北京,伦敦,巴黎', '默认三座城市');
  eq(st.get('mainCityId'), st.get('cities')[0].id, '主城市默认第一座');
  eq(st.get('alarms').length, 0, '默认无预置闹钟');
  eq(st.get('snooze').length, 0, '默认 snooze 空');
  eq(st.get('timers').length, 0, '默认 timers 空');
  ok(Array.from(ctx.intervals.values()).every((i) => i.ms === 1000 || i.ms === 250), '后台定时器：闹钟 1s + 计时器 250ms');
  ok(!ctx.pageErrors.length, '启动无页面错误: ' + ctx.pageErrors.slice(0, 3).join(' | '));

  st.saveNow();
  ok(window.localStorage.getItem('flowin.v2.settings') !== null, 'v2 settings 已落盘');
  ok(window.localStorage.getItem('flowin.v2.cities') !== null, 'v2 cities 已落盘');
  eq(window.localStorage.getItem('flowin.settings.v1'), null, '未写入 v1 键');

  section('二、纯函数：工具 / 统计 / 备份 / 城市');
  const U = F.util, S = F.stats, D = F.DATA;
  eq(F.adjustMinutes(1, 1), 5, '时长档 1 +→ 5');
  eq(F.adjustMinutes(5, 1), 6, '时长档 5 +→ 6');
  eq(F.adjustMinutes(5, -1), 1, '时长档 5 -→ 1');
  eq(F.adjustMinutes(1, -1), 1, '时长档 1 -→ 1');
  eq(F.adjustMinutes(120, 1), 120, '时长档 120 封顶');
  eq(F.adjustMinutes(2, -1), 1, '时长档 2 -→ 1');
  eq(U.fmt.stopwatch(1234), '00:01.23', 'stopwatch 格式');
  eq(U.fmt.stopwatch(3723456), '62:03.45', 'stopwatch 62 分');
  eq(U.fmt.countdown(61000), '00:01:01', 'countdown 向上取整');
  eq(U.fmt.countdown(59001), '00:01:00', 'countdown 59.001s → 00:01:00');
  eq(U.fmt.durationText(3661), '1 小时 1 分钟 1 秒', 'durationText');
  eq(U.fmt.durationText(0), '0 秒', 'durationText 0');
  eq(U.fmt.humanLeft(90 * 60000), '1 小时 30 分钟', 'humanLeft 90 分');
  eq(U.fmt.humanLeft(3 * 86400000 + 2 * 3600000), '3 天 2 小时', 'humanLeft 天');
  eq(U.fmt.repeatText(0, []), '单次', 'repeatText 单次');
  eq(U.fmt.repeatText(2, []), '周一至周五', 'repeatText 工作日（仅周一至周五，无节假日调休数据）');
  eq(U.fmt.repeatText(4, [1, 3, 5]), '每周一、三、五', 'repeatText 自定义');
  eq(U.fmt.repeatText(4, [6, 0]), '每周六、日', 'repeatText 自定义排序');
  eq(U.fmt.utcOffset(5.5), 'UTC+5:30', 'utcOffset 5.5');
  eq(U.fmt.utcOffset(0), 'UTC±0', 'utcOffset 0');
  eq(U.fmt.utcOffset(-3), 'UTC-3', 'utcOffset -3');
  eq(U.fmt.offsetDesc(9, 8, '今天'), '今天，早1小时', 'offsetDesc 早 1 小时');
  eq(U.fmt.offsetDesc(5, 8, '昨天'), '昨天，晚3小时', 'offsetDesc 晚 3 小时');
  eq(U.fmt.offsetDesc(5.5, 8, '今天'), '今天，晚2小时30分钟', 'offsetDesc 30 分钟');
  eq(U.fmt.offsetDesc(8, 8, '今天'), '今天，与本地相同', 'offsetDesc 相同');
  eq(U.fmt.weekday(new Date(2026, 11, 23)), '星期三', 'weekday 星期三');
  eq(U.fmt.dateCN(new Date(2026, 11, 23)), '2026 年 12 月 23 日', 'dateCN');
  eq(U.fmt.ymd(new Date(2026, 0, 5)), '2026-01-05', 'ymd 补零');
  eq(U.fmt.wallClock(9, 5, 7, true), '09:05:07', 'wallClock 带秒');
  eq(U.fmt.wallClock(9, 5, 7, false), '09:05', 'wallClock 不带秒');
  eq(U.bytes(2048), '2.0 KB', 'bytes KB');
  eq(U.clampInt('abc', 0, 10), 0, 'clampInt 非数字回退 lo');
  eq(U.esc('<a b="c">'), '&lt;a b=&quot;c&quot;&gt;', 'esc 转义');
  const cparts = U.cityParts(Date.UTC(2026, 11, 23, 2, 0, 0), 8);
  eq(cparts.h, 10, 'cityParts 东京/北京 10 时');
  eq(cparts.y + '-' + cparts.m + '-' + cparts.d, '2026-12-23', 'cityParts 日期');

  const T = ctx.now; // 2026-12-23 10:00 本地
  const recs = [
    { ts: new Date(2026, 11, 23, 9, 0).getTime(), mode: 0, minutes: 25, tag: '学习' },
    { ts: new Date(2026, 11, 23, 8, 0).getTime(), mode: 2, minutes: 10, tag: '其他' },
    { ts: new Date(2026, 11, 22, 21, 0).getTime(), mode: 0, minutes: 15, tag: '工作' },
    { ts: new Date(2026, 11, 21, 14, 0).getTime(), mode: 4, minutes: 30, tag: '工作' }
  ];
  const sum = S.summary(recs, T);
  eq(sum.todayMinutes, 35, 'stats 今日 35');
  eq(sum.totalMinutes, 80, 'stats 累计 80');
  eq(sum.count, 4, 'stats 次数 4');
  eq(sum.avgMinutes, 20, 'stats 平均 20');
  eq(sum.streak.current, 3, 'stats 连续 3 天');
  eq(sum.streak.longest, 3, 'stats 最长 3 天');
  eq(sum.streak.todayDone, true, 'stats 今日已完成');
  eq(sum.weekMinutes, 80, 'stats 本周 80');
  eq(sum.weekCount, 4, 'stats 本周 4 次');
  eq(sum.days.length, 7, '近 7 天 7 项');
  ok(sum.days[6].isToday, '近 7 天最后一项是今天');
  eq(sum.days[6].minutes, 35, '今天 35 分钟');
  eq(sum.days[5].minutes, 15, '昨天 15 分钟');
  eq(sum.modeMinutes.length, 6, '模式分布 6 项');
  eq(sum.modeMinutes[0], 40, '模式 0 共 40');
  eq(sum.modeMinutes[4], 30, '模式 4 共 30');
  eq(sum.tags[0].tag, '工作', '标签排行第一 工作');
  eq(sum.tags[0].minutes, 45, '工作 45 分钟');
  eq(sum.tags[0].count, 2, '工作 2 次');
  eq(sum.hours.length, 4, '时段 4 桶');
  eq(sum.hours[0].minutes, 0, '深夜 0');
  eq(sum.hours[1].minutes, 35, '上午 35');
  eq(sum.hours[2].minutes, 30, '下午 30');
  eq(sum.hours[3].minutes, 15, '晚间 15');
  eq(sum.busiest.name, '上午 6–11 时', '最常时段 上午');
  eq(sum.heatmap.days.length, 84, '热力图 84 格');
  const hmToday = sum.heatmap.days.filter((d) => !d.future).pop();
  eq(hmToday.minutes, 35, '热力图今天 35');
  eq(hmToday.level, 3, '热力图 level 30–59 → 3');
  eq(S.levelOf(0), 0, 'levelOf 0');
  eq(S.levelOf(14), 1, 'levelOf 14 → 1');
  eq(S.levelOf(15), 2, 'levelOf 15 → 2');
  eq(S.levelOf(30), 3, 'levelOf 30 → 3');
  eq(S.levelOf(60), 4, 'levelOf 60 → 4');
  eq(S.streak([
    { ts: new Date(2026, 11, 20, 9, 0).getTime(), mode: 0, minutes: 10, tag: '专注' },
    { ts: new Date(2026, 11, 21, 9, 0).getTime(), mode: 0, minutes: 10, tag: '专注' }
  ], T).current, 0, '昨天前天有记录今天没有 → current 0（按 streak 规则：今天无记录看昨天起算）');
  const st2 = S.streak([
    { ts: new Date(2026, 11, 21, 9, 0).getTime(), mode: 0, minutes: 10, tag: '专注' },
    { ts: new Date(2026, 11, 22, 9, 0).getTime(), mode: 0, minutes: 10, tag: '专注' }
  ], T);
  eq(st2.current, 2, '截止昨天连续 2 天');
  eq(st2.longest, 2, '历史最长 2 天');

  const bk = F.backup.exportData();
  eq(bk.app, 'Flowin', '备份 app Flowin');
  eq(bk.schema, 2, '备份 schema 2');
  ok(F.backup.validate(bk).ok, '备份 validate 通过');
  ok(!F.backup.validate({}).ok, '备份空对象不通过');
  ok(!F.backup.validate({ app: 'Other', schema: 2, data: {} }).ok, '备份 app 不符不通过');
  ok(!F.backup.validate({ app: 'Flowin', schema: 1, data: {} }).ok, '备份 schema 不符不通过');
  eq(F.backup.filename(new Date(2026, 11, 23, 9, 5)), 'flowin-backup-20261223-0905.json', '备份文件名');
  ok(F.backup.importText('{bad').ok === false, 'importText 坏 JSON');
  eq(F.backup.importText('{bad').error, 'JSON 解析失败', 'importText 坏 JSON 错误文案');
  ok(F.backup.validate(JSON.parse(F.backup.exportText())).ok, 'exportText → validate 通过');
  eq((window.FLOWIN_CITIES || []).length, 283, '城市库 283 城');

  section('三、设置页：外观 / 步进 / 开关 / 备份 / 清空 / 诊断 / 安装');
  nav('settings');
  eq(F.router.current().name, 'settings', '路由到 settings');
  ok(doc.title.indexOf('设置') >= 0, '设置页标题');
  eq($$('#app .set-card').length, 5, '设置页 5 张卡片');
  ok($('#usageText').textContent.indexOf('条心流记录') >= 0, '用量统计文案');
  ok($('.about-name').textContent.indexOf('随心流 · Flowin') >= 0, '关于名称');
  const aboutAll = $$('.about-desc').map((e) => e.textContent).join(' | ');
  ok(aboutAll.indexOf('2.6.9.14.9.1.1.1.2') >= 0 && aboutAll.indexOf('Flowin Studio') >= 0 && aboutAll.indexOf('2024-2026') >= 0, '关于版本 / 开发者 / 版权: ' + aboutAll);
  eq($('#swStatus').textContent, '离线缓存：当前浏览器不支持', 'SW 状态 unsupported');

  click('.seg[data-key="colorMode"] button[data-val="2"]');
  eq(st.get('settings').colorMode, 2, '主题→深色');
  eq(doc.documentElement.dataset.theme, 'dark', 'html data-theme dark');
  eq($('meta[name="theme-color"]').getAttribute('content'), '#1D2129', 'theme-color 深色');
  ok($('.seg[data-key="colorMode"] button[data-val="2"]').classList.contains('active'), '深色分段 active');
  click('.seg[data-key="colorMode"] button[data-val="0"]');
  eq(doc.documentElement.dataset.theme, 'light', '跟随系统（matchMedia false → light）');
  eq($('meta[name="theme-color"]').getAttribute('content'), '#FFFFFF', 'theme-color 浅色');
  click('.seg[data-key="colorMode"] button[data-val="1"]');

  click('.seg[data-key="fontScale"] button[data-val="1"]');
  eq(doc.documentElement.dataset.font, 'lg', '字号大');
  click('.seg[data-key="fontScale"] button[data-val="0"]');
  eq(doc.documentElement.dataset.font, 'std', '字号标准');

  click('[data-step="focusMin"] button[data-delta="-1"]');
  eq(st.get('settings').focusMin, 24, 'focusMin 24');
  eq($('[data-val-for="focusMin"]').textContent, '24 分钟', 'focusMin 显示 24 分钟');
  click('[data-step="focusMin"] button[data-delta="1"]');
  eq(st.get('settings').focusMin, 25, 'focusMin 25');
  click('[data-step="dailyGoal"] button[data-delta="1"]');
  eq(st.get('settings').dailyGoal, 75, 'dailyGoal 75');
  eq($('[data-val-for="dailyGoal"]').textContent, '75 分钟', 'dailyGoal 显示 75 分钟');
  click('[data-step="dailyGoal"] button[data-delta="-1"]');
  eq(st.get('settings').dailyGoal, 60, 'dailyGoal 60');
  choose($('select[data-select="rhythm"]'), '2');
  eq(st.get('settings').rhythm, 2, '默认呼吸节奏 2');
  click('.seg[data-key="progressMode"] button[data-val="2"]');
  eq(st.get('settings').progressMode, 2, '进度样式 2');
  click('.seg[data-key="progressMode"] button[data-val="0"]');
  check($('input[data-bool="showSecond"]'), false);
  eq(st.get('settings').showSecond, false, 'showSecond false');
  check($('input[data-bool="showSecond"]'), true);
  check($('input[data-bool="soundEnabled"]'), false);
  eq(st.get('settings').soundEnabled, false, 'soundEnabled false');
  check($('input[data-bool="soundEnabled"]'), true);
  choose($('select[data-select="timerRingtone"]'), '无铃声');
  eq(st.get('settings').timerRingtone, '无铃声', 'timerRingtone 无铃声');
  choose($('select[data-select="timerRingtone"]'), '系统铃声');

  const bkMod = F.backup;
  const origDl = bkMod.download, origCopy = bkMod.copy;
  bkMod.download = function () { return true; };
  click('#btnExport');
  eq(lastToast(), '已导出备份文件', '导出备份 toast');
  bkMod.download = function () { return false; };
  click('#btnExport');
  eq(lastToast(), '导出失败', '导出失败 toast');
  bkMod.copy = function () { return Promise.resolve(true); };
  click('#btnCopy');
  await wait();
  eq(lastToast(), '已复制备份到剪贴板', '复制备份 toast');
  bkMod.download = origDl; bkMod.copy = origCopy;

  // 导入：先造一份改过的备份
  const importObj = {
    app: 'Flowin', schema: 2, version: '2.1.0', exportedAt: new Date(T).toISOString(),
    data: {
      settings: Object.assign({}, D.defaultSettings, { focusMin: 45, dailyGoal: 90 }),
      records: [{ ts: T - 60000, mode: 0, minutes: 45, tag: '导入' }],
      cities: [{ id: 1, name: '东京', region: '日本', offset: 9, tzName: 'Asia/Tokyo', pinyin: 'dongjing' }],
      mainCityId: 1, alarms: [], snooze: [], timers: []
    }
  };
  F.pages.settings._activeImport('{bad');
  eq(lastToast(), 'JSON 解析失败', '导入坏 JSON toast');
  F.pages.settings._activeImport(JSON.stringify({ app: 'X', schema: 2, data: {} }));
  ok(lastToast().indexOf('不是 Flowin') >= 0, '导入 app 不符 toast: ' + lastToast());
  F.pages.settings._activeImport(JSON.stringify(importObj));
  ok($('#modalRoot [data-act="ok"]'), '导入确认框弹出');
  click('#modalRoot [data-act="ok"]');
  await wait();
  eq(st.get('settings').focusMin, 45, '导入后 focusMin 45');
  eq(st.get('records').length, 1, '导入后记录 1 条');
  eq(st.get('records')[0].tag, '导入', '导入标签');
  eq(st.get('cities').length, 1, '导入后城市 1 座');
  eq(st.get('cities')[0].name, '东京', '导入城市 东京');
  eq(st.get('mainCityId'), 1, '导入主城市 1');
  eq($('[data-val-for="focusMin"]').textContent, '45 分钟', '导入后设置页控件同步');
  ok(lastToast().indexOf('已导入备份：1 条记录 · 0 个闹钟 · 1 个城市') >= 0, '导入成功 toast: ' + lastToast());

  // 恢复默认设置：取消不生效，确认才生效
  click('[data-step="focusMin"] button[data-delta="1"]');
  eq(st.get('settings').focusMin, 46, 'focusMin 46');
  click('#btnResetSettings');
  ok($('#modalRoot [data-act="cancel"]'), '恢复默认确认框');
  click('#modalRoot [data-act="cancel"]');
  eq(st.get('settings').focusMin, 46, '取消后不变 46');
  click('#btnResetSettings');
  click('#modalRoot [data-act="ok"]');
  await wait();
  eq(st.get('settings').focusMin, 25, '恢复默认后 focusMin 25');
  eq(st.get('settings').dailyGoal, 60, '恢复默认后 dailyGoal 60');
  eq(lastToast(), '已恢复默认设置', '恢复默认 toast');
  eq(st.get('records').length, 1, '恢复默认设置不动记录');

  click('#btnClearRecords');
  click('#modalRoot [data-act="ok"]');
  await wait();
  eq(st.get('records').length, 0, '设置页清空记录');
  eq(lastToast(), '已清空心流记录', '清空记录 toast');

  // 清空全部数据
  st.set('records', [{ ts: T, mode: 0, minutes: 10, tag: 'x' }]);
  click('[data-step="focusMin"] button[data-delta="1"]');
  eq(st.get('settings').focusMin, 26, '清空前 focusMin 26');
  click('#btnClearAll');
  click('#modalRoot [data-act="ok"]');
  await wait();
  eq(st.get('records').length, 0, '清空全部后记录 0');
  eq(st.get('settings').focusMin, 25, '清空全部后设置默认');
  eq(st.get('cities').map((c) => c.name).join(','), '北京,伦敦,巴黎', '清空全部后城市默认');
  eq(st.get('alarms').length, 0, '清空全部后闹钟为空');
  eq(lastToast(), '已清空全部数据', '清空全部 toast');

  // 诊断信息
  F.errors.push('err', '测试异常 boom', 'app.js', 12);
  ok(F.errors.count() >= 1 && F.errors.dump().indexOf('boom') >= 0, '错误日志已记录');
  click('#btnDiagnostics');
  const diag = $('#diagPre');
  ok(!!diag && diag.textContent.indexOf('boom') >= 0 && diag.textContent.indexOf('存储占用') >= 0, '诊断弹窗含错误与存储占用');
  click('#modalRoot [data-act="close"]');
  eq($('#diagPre'), null, '诊断弹窗已关闭');

  // 安装到桌面
  let prompted = 0;
  const bip = new window.Event('beforeinstallprompt', { cancelable: true });
  bip.prompt = function () { prompted++; };
  bip.userChoice = Promise.resolve({ outcome: 'accepted' });
  window.dispatchEvent(bip);
  eq(F.app.installPrompt, bip, 'installPrompt 已记录');
  await wait();
  ok(!$('#btnInstall').classList.contains('hidden'), '安装按钮可见');
  click('#btnInstall');
  await wait();
  eq(prompted, 1, '安装 prompt 已调用');
  ok($('#btnInstall').classList.contains('hidden'), '安装后按钮隐藏');
  eq(lastToast(), '已添加到桌面', '安装 toast');

  // 命令面板与 Esc
  key('k', doc.body, { ctrlKey: true });
  ok(!!$('#paletteInput'), 'Ctrl+K 打开命令面板');
  eq($$('#paletteList .palette-item').length, 10, '命令面板 10 项');
  setVal($('#paletteInput'), '叶片', 'input');
  eq($$('#paletteList .palette-item').length, 1, '搜索 叶片 1 项');
  key('Enter', $('#paletteInput'));
  eq(F.router.current().name, 'flip', '命令面板跳转 flip');
  eq(window.location.hash, '#/flip', 'hash #/flip');
  eq(F.ui.modalCount(), 0, '面板已关闭');
  click('#btnPalette');
  eq(F.ui.modalCount(), 1, '按钮打开命令面板');
  key('Escape', window);
  eq(F.ui.modalCount(), 0, 'Esc 关闭命令面板');

  // 顶栏主题切换按钮
  click('#btnTheme');
  eq(doc.documentElement.dataset.theme, 'dark', '按钮切到深色');
  ok($('#btnTheme').innerHTML.indexOf('<svg') >= 0 && /浅色模式/.test($('#btnTheme').getAttribute('aria-label')), '深色下按钮图标为太阳并提示切换浅色');
  click('#btnTheme');
  eq(doc.documentElement.dataset.theme, 'light', '按钮切回浅色');
  ok($('#btnTheme').innerHTML.indexOf('<svg') >= 0 && /深色模式/.test($('#btnTheme').getAttribute('aria-label')), '浅色下按钮图标为月亮并提示切换深色');

  section('四、心流页：六模式 / 面板切换 / 时长 / 呼吸 / 完成写记录 / 落盘');
  nav('focus');
  eq(F.router.current().name, 'focus', '路由到 focus');
  eq($$('#orbRing .ring-dot').length, 60, '进度环 60 点');
  eq($$('#orbRing .ring-dot.on').length, 0, '初始 0 点亮');
  eq($$('#focusModes .mode-chip').length, 6, '六个模式');
  eq($('#flowTime').textContent, '25:00', '默认 25:00');
  eq($('#btnFlowToggle').textContent, '开始', '初始按钮 开始');
  eq($('#fTodayMin').textContent, '0', '今日 0 分钟');
  eq($('#fGoal').textContent, '60', '目标 60');
  eq(rt().mode, 0, '默认模式 0');

  click('#focusModes [data-mode="1"]');
  eq(rt().mode, 1, '切到 深呼吸');
  ok($('#panelDuration').classList.contains('hidden'), '深呼吸隐藏时长面板');
  ok(!$('#panelRhythm').classList.contains('hidden'), '深呼吸显示呼吸节奏');
  ok($('#panelTag').classList.contains('hidden'), '深呼吸隐藏标签');
  ok($('#panelMood').classList.contains('hidden'), '深呼吸隐藏情绪');
  click('#rhythmSeg [data-rhythm="3"]');
  eq(rt().rhythmIndex, 3, '节奏 3');
  eq(st.get('settings').rhythm, 3, '默认节奏写入 settings');
  ok($('#rhythmInfo').textContent.indexOf('4-4-4-4') >= 0, '节奏信息 4-4-4-4');

  click('#focusModes [data-mode="5"]');
  eq(rt().mode, 5, '切到 情绪');
  ok(!$('#panelMood').classList.contains('hidden'), '情绪模式显示情绪面板');
  ok($('#panelTag').classList.contains('hidden'), '情绪模式隐藏标签（标签仅计时型模式显示）');
  ok($('#panelRhythm').classList.contains('hidden'), '情绪模式隐藏节奏');
  click('#moodSeg [data-mood="0"]');
  eq(rt().moodIndex, 0, '情绪 0');
  ok($('#moodTip').textContent.indexOf('呼气') >= 0, '情绪提示语: ' + $('#moodTip').textContent);
  eq($('#hintText').textContent, D.moods[0].tip, '情绪模式提示同步到主区');

  click('#focusModes [data-mode="0"]');
  eq(rt().mode, 0, '回到 专注');
  ok(!$('#panelDuration').classList.contains('hidden'), '专注显示时长');
  ok($('#panelRhythm').classList.contains('hidden'), '专注隐藏节奏');
  ok(!$('#panelTag').classList.contains('hidden'), '专注显示标签');
  click('#tagSeg [data-tag="学习"]');
  eq(rt().tag, '学习', '标签 学习');
  ok($('#tagSeg [data-tag="学习"]').classList.contains('active'), '标签 学习 active');
  eq($('#durVal').textContent, '25 分钟', '时长显示 25 分钟');
  click('#durPresets [data-min="1"]');
  eq(rt().durationMs, 60000, '预设 1 分钟');
  eq($('#flowTime').textContent, '01:00', '显示 01:00');
  eq(st.get('settings').focusMin, 1, '预设写入 focusMin 1');
  click('#durPlus');
  eq(rt().durationMs, 300000, '1 → 5 分钟');
  eq($('#flowTime').textContent, '05:00', '显示 05:00');
  click('#durPlus');
  eq(rt().durationMs, 360000, '5 → 6 分钟');
  click('#durMinus');
  click('#durMinus');
  eq(rt().durationMs, 60000, '6 → 5 → 1 分钟');
  eq($('#durVal').textContent, '1 分钟', '时长回 1 分钟');

  click('#ambSeg [data-amb="rain"]');
  eq(st.get('settings').soundscape, 'rain', '环境音 雨声');
  ok($('#ambSeg [data-amb="rain"]').classList.contains('active'), '雨声 chip active');

  click('#btnFlowToggle');
  eq(rt().running, true, '开始运行');
  eq($('#btnFlowToggle').textContent, '暂停', '运行中按钮 暂停');
  eq(F.audio.currentAmbient(), 'rain', '运行中环境音 rain');
  ok($('#durPlus').disabled, '运行中禁用时长步进');
  ctx.flushRaf(ctx.now); // rAF 基线帧
  ctx.flushRaf(ctx.now);
  ctx.advance(25000);
  ctx.flushRaf(ctx.now);
  eq(rt().remainMs, 35000, '剩余 35s');
  eq($('#flowTime').textContent, '00:35', '显示 00:35');
  ok($$('#orbRing .ring-dot.on').length > 0, '进度环有点亮');
  ok(['吸 气', '屏 息', '呼 气'].indexOf(rt().breathText) >= 0, '呼吸文案: ' + rt().breathText);

  // Space 快捷键暂停
  key(' ', doc.body);
  eq(rt().running, false, 'Space 暂停');
  eq(F.audio.currentAmbient(), 'none', '暂停停止环境音');
  eq($('#btnFlowToggle').textContent, '继续', '暂停后按钮 继续');
  click('#btnFlowToggle');
  eq(rt().running, true, '继续运行');
  ctx.flushRaf(ctx.now); // lastTickAt 重置后的基线
  ctx.advance(36000);
  ctx.flushRaf(ctx.now);
  eq(rt().running, false, '完成后停止');
  eq(rt().remainMs, 0, '完成后 remain 0');
  eq($('#flowStatus').textContent, '已完成', '状态 已完成');
  eq(st.get('records').length, 1, '写入 1 条记录');
  const rec0 = st.get('records')[0];
  eq(rec0.mode, 0, '记录 mode 0');
  eq(rec0.minutes, 1, '记录 minutes 1');
  eq(rec0.tag, '学习', '记录 tag 学习');
  eq(lastToast(), '完成一次专注 · 1 分钟', '完成 toast');
  eq(F.audio.currentAmbient(), 'none', '完成停止环境音');
  eq($$('#orbRing .ring-dot.on').length, 60, '完成时 60 点全亮');
  eq($('#fTodayMin').textContent, '1', '首页今日 1 分钟');
  const savedRecs = JSON.parse(window.localStorage.getItem('flowin.v2.records'));
  eq(savedRecs.length, 1, '记录已落盘 localStorage');
  eq(savedRecs[0].minutes, 1, '落盘 minutes 1');
  eq(window.localStorage.getItem('flowin.v2.records').indexOf('学习') >= 0, true, '落盘含标签');

  click('#btnFlowReset');
  eq(rt().remainMs, 60000, '重置后按 focusMin 1 分钟');
  eq($('#flowTime').textContent, '01:00', '重置显示 01:00');
  st.update('settings', (s) => Object.assign({}, s, { focusMin: 25 }));
  eq($('#flowTime').textContent, '25:00', 'focusMin 改回 25 后空闲自动同步 25:00');

  click('#focusModes [data-mode="2"]');
  eq($('#durVal').textContent, '5 分钟', '休息默认 5 分钟');
  eq($('#flowTime').textContent, '05:00', '休息显示 05:00');
  click('#focusModes [data-mode="4"]');
  eq($('#durVal').textContent, '30 分钟', '睡眠默认 30 分钟');
  click('#focusModes [data-mode="0"]');
  eq($('#durVal').textContent, '25 分钟', '专注默认 25 分钟');

  // 非计时模式呼吸相位
  click('#focusModes [data-mode="1"]');
  click('#rhythmSeg [data-rhythm="0"]'); // 4-4-6 平衡
  click('#btnFlowToggle');
  eq(rt().running, true, '呼吸开始');
  ctx.flushRaf(ctx.now);
  ctx.advance(2000);
  ctx.flushRaf(ctx.now);
  eq(rt().breathText, '吸 气', 't=2s 吸气');
  ok(rt().breathScale > 0.86 && rt().breathScale < 1.16, '吸气 scale 介于 0.86~1.16: ' + rt().breathScale);
  ctx.advance(3000);
  ctx.flushRaf(ctx.now);
  eq(rt().breathText, '屏 息', 't=5s 屏息');
  ctx.advance(3000);
  ctx.flushRaf(ctx.now);
  eq(rt().breathText, '呼 气', 't=8s 呼气');
  eq($('#flowTime').textContent, '00:08', '非计时显示已用时长 00:08');
  click('#btnFlowToggle');
  eq(rt().running, false, '呼吸暂停');
  eq($('#btnFlowToggle').textContent, '继续', '呼吸暂停后 继续');
  click('#btnFlowReset');
  ok(!!$('#modalRoot [data-act="ok"]'), '呼吸暂停重置需确认');
  click('#modalRoot [data-act="ok"]');
  await wait();
  eq(rt().elapsedMs, 0, '呼吸重置');

  // 进度样式 1 / 2（单点 / 多圈尾迹）
  st.update('settings', (s) => Object.assign({}, s, { progressMode: 1 }));
  click('#focusModes [data-mode="0"]');
  click('#btnFlowToggle');
  ctx.flushRaf(ctx.now);
  ctx.advance(5 * 60000);
  ctx.flushRaf(ctx.now);
  eq($$('#orbRing .ring-dot.on').length, 1, '单点样式只亮 1 点');
  ok($('#orbRing .ring-dot.head'), '单点样式 head 存在');
  click('#btnFlowToggle'); // 暂停
  click('#btnFlowReset');
  ok(!!$('#modalRoot [data-act="ok"]'), '专注暂停重置需确认');
  click('#modalRoot [data-act="ok"]'); await wait();
  st.update('settings', (s) => Object.assign({}, s, { progressMode: 2 }));
  click('#btnFlowToggle');
  ctx.flushRaf(ctx.now);
  ctx.advance(10 * 60000);
  ctx.flushRaf(ctx.now);
  ok($$('#orbRing .ring-dot.lv1, #orbRing .ring-dot.lv2, #orbRing .ring-dot.lv3, #orbRing .ring-dot.lv4').length >= 3, '尾迹样式有渐变层级');
  click('#btnFlowToggle');
  click('#btnFlowReset');
  ok(!!$('#modalRoot [data-act="ok"]'), '尾迹暂停重置需确认');
  click('#modalRoot [data-act="ok"]'); await wait();
  st.update('settings', (s) => Object.assign({}, s, { progressMode: 0, focusMin: 25, rhythm: 0, soundscape: 'none' }));
  click('#focusModes [data-mode="0"]');

  section('五、秒表：计时 / 计次 / 最快最慢 / Space / 重置 / 跨页面保持');
  nav('clock/stopwatch');
  eq(F.router.current().name, 'clock', 'clock 外壳');
  eq(F.router.current().params.tab, 'stopwatch', 'tab stopwatch');
  eq($$('.tabs .tab').length, 4, '4 个页签');
  ok($('.tab[data-tab="stopwatch"]').classList.contains('active'), 'stopwatch 页签高亮');
  eq($('#swTime').textContent, '00:00.00', '秒表初始 00:00.00');
  ok($('#swLap').disabled && $('#swReset').disabled, '初始计次/重置禁用');
  click('#swToggle');
  eq(F.pages.stopwatch._state.running, true, '秒表开始');
  eq($('#swToggle').textContent, '暂停', '秒表按钮 暂停');
  ctx.advance(1234);
  ctx.flushRaf(ctx.now);
  eq($('#swTime').textContent, '00:01.23', '秒表 1.234s 显示 00:01.23');
  click('#swLap');
  eq(F.pages.stopwatch._state.laps.length, 1, '计次 1');
  eq($$('#swLaps .lap-row').length, 1, '计次列表 1 行');
  eq($('#swLapCount').textContent, '共 1 次', '计次计数');
  ctx.advance(2000);
  ctx.flushRaf(ctx.now);
  click('#swLap');
  eq(F.pages.stopwatch._state.laps.length, 2, '计次 2');
  eq($$('#swLaps .lap-row').length, 2, '计次列表 2 行');
  eq($$('.lap-badge').length, 2, '两段有最快/最慢标记');
  ok($('.lap-badge.best') && $('.lap-badge.worst'), 'best / worst 均存在');
  ok($('#swLaps').textContent.indexOf('计次 2') >= 0, '列表新→旧：首行计次 2');
  key(' ', doc.body);
  eq(F.pages.stopwatch._state.running, false, 'Space 暂停秒表');
  eq($('#swToggle').textContent, '继续', '暂停后 继续');
  click('#swReset');
  ok(!!$('#modalRoot [data-act="ok"]'), '秒表重置弹出确认框');
  click('#modalRoot [data-act="ok"]');
  await wait();
  eq(F.pages.stopwatch._state.elapsedMs, 0, '重置 elapsed 0');
  eq(F.pages.stopwatch._state.laps.length, 0, '重置 laps 空');
  eq($('#swTime').textContent, '00:00.00', '重置显示 00:00.00');
  ok($('#swLaps .empty-hint'), '重置后计次空提示');
  // 跨页面保持
  click('#swToggle');
  ctx.advance(500);
  click('#swToggle'); // pause at 500ms
  nav('focus');
  nav('clock/stopwatch');
  eq($('#swTime').textContent, '00:00.50', '跨页面回来保持 00:00.50');
  click('#swReset');
  click('#modalRoot [data-act="ok"]');
  await wait();

  section('六、闹钟：初始 / 添加 / 校验 / 单次顺延 / 自定义 / 响铃 / 稍后 / 停止 / 编辑 / 删除 / 重复规则');
  // 前面测试推进过假时钟：先对齐到下一个整分钟再测闹钟
  const curD = new Date(ctx.now);
  const nextMinTs = new Date(curD.getFullYear(), curD.getMonth(), curD.getDate(), curD.getHours(), curD.getMinutes() + 1, 0, 0).getTime();
  ctx.advance(nextMinTs - ctx.now);
  const nowD = new Date(ctx.now);
  const todayYmd = U.fmt.ymd(nowD);
  const nowHM = U.fmt.hm(nowD.getHours(), nowD.getMinutes());
  const fireD = new Date(ctx.now + 60000);
  const fireHM = U.fmt.hm(fireD.getHours(), fireD.getMinutes());
  const tomorrowYmd = U.fmt.ymd(new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate() + 1));
  nav('clock/alarm');
  eq($('#alarmNow').textContent, nowHM, '闹钟页当前时间 ' + nowHM);
  eq($('#alarmNowSec').textContent, ':00', '闹钟页秒 :00');
  ok($('#alarmDate').textContent.indexOf(U.fmt.dateCN(nowD)) >= 0, '闹钟页日期');
  ok($('#alarmDate').textContent.indexOf(D.weekdays[nowD.getDay()]) >= 0, '闹钟页星期');
  eq($('#alarmNextText').textContent, '暂无开启的闹钟', '初始无开启闹钟');
  eq($$('#alarmList .alarm-item').length, 0, '初始无预置闹钟项');
  ok($('#alarmList .empty-hint') !== null, '初始空态提示');
  ok(!$('#alarmNextText').classList.contains('has-alarm'), '无开启闹钟时摘要不高亮');
  // 预置 3 条关闭的基础闹钟，供后续添加 / 开关 / 编辑 / 删除用例沿用原 id 序列
  st.set('alarms', [
    { id: 1, hour: 7, minute: 0, enabled: false, repeatMode: 0, repeatDays: [], label: '闹钟', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' },
    { id: 2, hour: 9, minute: 0, enabled: false, repeatMode: 0, repeatDays: [], label: '闹钟', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' },
    { id: 3, hour: 14, minute: 0, enabled: false, repeatMode: 0, repeatDays: [], label: '闹钟', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }
  ]);
  eq($$('#alarmList .alarm-item').length, 3, '预置 3 条后列表 3 项');
  ok($$('#alarmList .alarm-toggle').every((c) => !c.checked), '预置开关全关');

  const next5Raw = Math.ceil((nowD.getHours() * 60 + nowD.getMinutes() + 5) / 5) * 5;
  const next5D = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate(), Math.floor(next5Raw / 60), next5Raw % 60);
  const next5HM = U.fmt.hm(next5D.getHours(), next5D.getMinutes());
  const next5Ymd = U.fmt.ymd(next5D);
  const snoozeHM = (t) => { const d = new Date(t + 10 * 60000); return U.fmt.hm(d.getHours(), d.getMinutes()); };
  // 添加 10:01 单次今天
  click('#btnAddAlarm');
  ok($('#aeTime') && $('#aeRepeat'), '添加闹钟弹层打开');
  eq($('#aeTime').value, next5HM, '新增默认至少 5 分钟后的下一个 5 分钟刻度 ' + next5HM);
  eq($('#aeDate').value, next5Ymd, '新增默认单次日期跟随默认时刻');
  setVal($('#aeTime'), fireHM, 'change');
  setVal($('#aeDate'), todayYmd, 'change');
  setVal($('#aeLabel'), '测试闹钟', 'input');
  click('#aeSave');
  eq($('#aeTime'), null, '保存后弹层关闭');
  eq(st.get('alarms').length, 4, ' alarms 4 条');
  const a4 = st.get('alarms')[3];
  eq(a4.hour, fireD.getHours(), 'a4 hour');
  eq(a4.minute, fireD.getMinutes(), 'a4 minute');
  eq(a4.enabled, true, '新闹钟默认开启');
  eq(a4.repeatMode, 0, 'a4 单次');
  eq(a4.date, todayYmd, 'a4 日期今天');
  eq(a4.label, '测试闹钟', 'a4 标签');
  eq($$('#alarmList .alarm-item').length, 4, '列表 4 项');
  ok($('.alarm-item[data-id="4"]').textContent.indexOf('测试闹钟') >= 0, '列表项显示标签');
  eq($('#alarmNextText').textContent.indexOf('下次闹钟：今天 ' + fireHM) === 0, true, '下次闹钟：今天 ' + fireHM + '，实际 ' + $('#alarmNextText').textContent);
  ok($('[data-when="4"]').textContent.indexOf('今天 ' + fireHM) >= 0, 'alarm-when 文案');

  // 单次今天已过 → 自动顺延明天
  click('#btnAddAlarm');
  setVal($('#aeTime'), '09:00', 'change');
  setVal($('#aeDate'), todayYmd, 'change');
  setVal($('#aeLabel'), '过期单次', 'input');
  click('#aeSave');
  eq(st.get('alarms').length, 5, '顺延单次已保存');
  eq(st.get('alarms')[4].date, tomorrowYmd, '单次今天已过 → 明天 ' + tomorrowYmd);
  // 删除该闹钟
  click('.alarm-item[data-id="5"]');
  ok($('#aeDelete'), '编辑弹层有删除');
  click('#aeDelete');
  ok(!!$('#modalRoot [data-act="ok"]'), '删除闹钟需确认');
  click('#modalRoot [data-act="ok"]'); await wait();
  eq(st.get('alarms').length, 4, '删除后 4 条');
  eq(lastToast(), '已删除', '删除 toast');

  // 过去日期校验
  click('#btnAddAlarm');
  setVal($('#aeTime'), '11:00', 'change');
  setVal($('#aeDate'), '2026-12-01', 'change');
  click('#aeSave');
  eq(lastToast(), '请选择今天或之后的日期', '过去日期 toast');
  ok($('#aeSave') !== null, '过去日期弹层未关闭');
  click('#aeCancel');
  eq($('#aeSave'), null, '取消关闭编辑弹层');

  // 自定义未选天校验
  click('#btnAddAlarm');
  choose($('#aeRepeat'), '4');
  ok($('#aeDateField').classList.contains('hidden'), '自定义隐藏日期');
  ok(!$('#aeDaysField').classList.contains('hidden'), '自定义显示星期');
  eq($$('#aeDays .day-btn').length, 7, '星期 7 个按钮');
  click('#aeSave');
  eq(lastToast(), '请至少选择一天', '自定义未选天 toast');
  ok($('#aeSave') !== null, '自定义未选天弹层未关闭');
  click('#aeDays [data-day="1"]');
  click('#aeDays [data-day="3"]');
  setVal($('#aeTime'), '06:30', 'change');
  setVal($('#aeLabel'), '周一三', 'input');
  click('#aeSave');
  eq(st.get('alarms').length, 5, '自定义闹钟已添加');
  const a5 = st.get('alarms')[4];
  eq(a5.repeatMode, 4, 'a5 repeatMode 4');
  eq(JSON.stringify(a5.repeatDays), '[1,3]', 'a5 repeatDays [1,3]');
  eq(a5.date, '', 'a5 date 空');
  ok($('.alarm-item[data-id="5"]').textContent.indexOf('每周一、三') >= 0, '列表显示 每周一、三');
  click('.alarm-item[data-id="5"]');
  click('#aeDelete');
  click('#modalRoot [data-act="ok"]'); await wait();
  eq(st.get('alarms').length, 4, '自定义闹钟删除后 4 条');

  // 开关默认闹钟 1（07:00，已过 → 明天）
  const cb1 = $('.alarm-toggle[data-id="1"]');
  check(cb1, true);
  eq(st.get('alarms')[0].enabled, true, '闹钟 1 开启');
  ok($('.alarm-item[data-id="1"]').classList.contains('on'), '闹钟 1 样式 on');
  ok($('[data-when="1"]').textContent.indexOf('明天 07:00') >= 0, '闹钟 1 when 明天 07:00: ' + $('[data-when="1"]').textContent);
  eq($('#alarmNextText').textContent.indexOf('下次闹钟：今天 ' + fireHM) === 0, true, '有更近的闹钟 4 时仍显示 ' + fireHM);
  check($('.alarm-toggle[data-id="1"]'), false);
  eq(st.get('alarms')[0].enabled, false, '闹钟 1 关闭');
  ok(!$('.alarm-item[data-id="1"]').classList.contains('on'), '闹钟 1 样式 off');

  // 重复规则纯函数
  const AT = F.pages.alarm._test;
  const wed = new Date(2026, 11, 23), sat = new Date(2026, 11, 26), sun = new Date(2026, 11, 27);
  ok(AT.alarmMatchesDate({ repeatMode: 2, repeatDays: [] }, wed), '工作日 周三 true');
  ok(!AT.alarmMatchesDate({ repeatMode: 2, repeatDays: [] }, sat), '工作日 周六 false');
  ok(AT.alarmMatchesDate({ repeatMode: 3, repeatDays: [] }, sun), '周末 周日 true');
  ok(!AT.alarmMatchesDate({ repeatMode: 3, repeatDays: [] }, wed), '周末 周三 false');
  ok(AT.alarmMatchesDate({ repeatMode: 4, repeatDays: [1, 3] }, wed), '自定义 周三 true');
  ok(!AT.alarmMatchesDate({ repeatMode: 4, repeatDays: [1, 3] }, sun), '自定义 周日 false');
  ok(AT.alarmMatchesDate({ repeatMode: 0, date: '2026-12-23' }, wed), '单次 日期匹配');
  ok(!AT.alarmMatchesDate({ repeatMode: 0, date: '2026-12-24' }, wed), '单次 日期不匹配');
  ok(AT.alarmMatchesDate({ repeatMode: 1, repeatDays: [] }, sun), '每天 任意 true');
  eq(AT.nextRingAt({ hour: 10, minute: 5, enabled: true, repeatMode: 1, repeatDays: [], date: '' }, T), new Date(2026, 11, 23, 10, 5).getTime(), 'nextRingAt 每天 今天 10:05');
  eq(AT.nextRingAt({ hour: 9, minute: 5, enabled: true, repeatMode: 0, repeatDays: [], date: '2026-12-20' }, T), null, 'nextRingAt 单次已过期 → null（不再偷偷滚到明天）');
  eq(AT.nextRingAt({ hour: 10, minute: 5, enabled: true, repeatMode: 0, repeatDays: [], date: '2026-12-20' }, T), null, 'nextRingAt 过期单次哪怕今日时刻未到也是 null（日期已过）');
  eq(AT.nextRingAt({ hour: 10, minute: 5, enabled: true, repeatMode: 0, repeatDays: [], date: '' }, T), new Date(2026, 11, 23, 10, 5).getTime(), 'nextRingAt 无日期兜底：今日 10:05 未到 → 今天');
  eq(AT.nextRingAt({ hour: 10, minute: 5, enabled: false, repeatMode: 1, repeatDays: [], date: '' }, T), null, 'nextRingAt 关闭 → null');
  eq(AT.nextRingAt({ hour: 10, minute: 0, enabled: true, repeatMode: 2, repeatDays: [], date: '' }, new Date(2026, 11, 25, 10, 0).getTime()), new Date(2026, 11, 28, 10, 0).getTime(), 'nextRingAt 工作日周五 10:00 过后 → 下周一 10:00');

  // 到点响铃：下一分钟的单次闹钟 4
  ctx.advance(60000); // 到 fireHM:00
  F.pages.alarm.tick();
  ok(!!$('#alarmRingOverlay'), '到点弹出响铃浮层');
  eq(F.audio.alarmActive(), true, '闹钟铃声播放中');
  eq(AT.ringing().alarm.id, 4, '响铃是闹钟 4');
  eq(AT.ringing().left, 3, '剩余稍后次数 3');
  ok($('#ringSnooze').textContent.indexOf(snoozeHM(ctx.now) + ' 再响') >= 0 && $('#ringSnooze').textContent.indexOf('剩 3 次') >= 0, '稍后按钮显示 ' + snoozeHM(ctx.now) + ' 再响与剩余次数: ' + $('#ringSnooze').textContent);
  ok(!!$('#ringStop'), '停止按钮存在');
  eq($('#alarmNow').textContent, fireHM, '闹钟页时钟刷新 ' + fireHM);
  F.pages.alarm.tick(); // 同一分钟重复 tick 不重复响
  eq($('#alarmRingOverlay') !== null, true, '同分钟 tick 不重复入队');
  eq(AT.pending().length, 0, 'pending 为空');

  // 稍后提醒
  click('#ringSnooze');
  eq($('#alarmRingOverlay'), null, '稍后提醒后浮层关闭');
  eq(F.audio.alarmActive(), false, '稍后提醒停止铃声');
  eq(AT.ringing(), null, 'ringing 清空');
  eq(st.get('snooze').length, 1, 'snooze 队列 1 项');
  eq(st.get('snooze')[0].alarmId, 4, 'snooze alarmId 4');
  eq(st.get('snooze')[0].left, 2, 'snooze left 2');
  eq(st.get('snooze')[0].fireAt, ctx.now + 10 * 60000, 'snooze fireAt +10 分钟');
  ctx.advance(10 * 60000); // 10:11
  F.pages.alarm.tick();
  ok(!!$('#alarmRingOverlay'), '稍后提醒到点再次响铃');
  eq(AT.ringing().left, 2, '第二次响铃剩 2 次');
  eq(st.get('snooze').length, 0, 'snooze 已消费');
  ok($('#ringSnooze').textContent.indexOf(snoozeHM(ctx.now) + ' 再响') >= 0 && $('#ringSnooze').textContent.indexOf('剩 2 次') >= 0, '稍后按钮更新为 ' + snoozeHM(ctx.now) + ' 再响、剩 2 次: ' + $('#ringSnooze').textContent);
  click('#ringStop');
  eq($('#alarmRingOverlay'), null, '停止后浮层关闭');
  eq(F.audio.alarmActive(), false, '停止后铃声关');
  eq(st.get('alarms')[3].enabled, false, '单次闹钟响后自动关闭');
  eq(st.get('snooze').length, 0, '停止后 snooze 清空');
  eq($('#alarmNextText').textContent, '暂无开启的闹钟', '单次关闭后无开启闹钟');

  // 编辑闹钟 1
  click('.alarm-item[data-id="1"]');
  ok(!!$('#aeTime'), '点击列表项打开编辑弹层');
  eq($('#aeTime').value, '07:00', '编辑回填 07:00');
  eq($('#aeLabel').value, '闹钟', '编辑回填标签 闹钟');
  choose($('#aeRepeat'), '1');
  ok($('#aeDateField').classList.contains('hidden'), '每天隐藏日期');
  setVal($('#aeTime'), '06:30', 'change');
  setVal($('#aeLabel'), '早起', 'input');
  click('#aeSave');
  const a1 = st.get('alarms')[0];
  eq(a1.hour, 6, '闹钟 1 hour 6');
  eq(a1.minute, 30, '闹钟 1 minute 30');
  eq(a1.repeatMode, 1, '闹钟 1 每天');
  eq(a1.label, '早起', '闹钟 1 标签 早起');
  eq(a1.enabled, false, '编辑保留开启状态（关）');
  eq(lastToast(), '已保存', '编辑保存 toast');
  check($('.alarm-toggle[data-id="1"]'), true);
  eq($('#alarmNextText').textContent.indexOf('下次闹钟：明天 06:30') === 0, true, '每天 06:30 已过 → 明天 06:30: ' + $('#alarmNextText').textContent);
  check($('.alarm-toggle[data-id="1"]'), false);
  // 删除闹钟 4 还原默认 3 个
  click('.alarm-item[data-id="4"]');
  click('#aeDelete');
  click('#modalRoot [data-act="ok"]'); await wait();
  eq(st.get('alarms').length, 3, '删除后回到 3 个默认闹钟');
  // 还原闹钟 1 默认值
  click('.alarm-item[data-id="1"]');
  setVal($('#aeTime'), '07:00', 'change');
  choose($('#aeRepeat'), '0');
  setVal($('#aeLabel'), '闹钟', 'input');
  click('#aeSave');
  eq(st.get('alarms')[0].label, '闹钟', '闹钟 1 还原标签');
  eq(st.get('alarms')[0].repeatMode, 0, '闹钟 1 还原单次');

  section('七、世界时钟：主城 / 城市卡 / 283 城搜索 / 重复提示 / 设主城 / 删除');
  nav('clock/world');
  ok(/^\d{2}:\d{2}:\d{2}$/.test($('#worldDigital').textContent), '主城数字时间格式: ' + $('#worldDigital').textContent);
  const pMain = U.cityParts(ctx.now, 8);
  eq($('#worldDigital').textContent, U.pad(pMain.h) + ':' + U.pad(pMain.mi) + ':' + U.pad(pMain.s), '主城北京数字时间');
  ok(!!$('#worldMainAnalog .analog svg'), '主城模拟表盘 SVG');
  eq($('.world-name').textContent, '北京', '主城 北京');
  eq($('#worldDiff').textContent, U.fmt.offsetDesc(8, -new Date(ctx.now).getTimezoneOffset() / 60, pMain.dayLabel), '主城时差文案');
  eq($$('#cityGrid .city-card').length, 2, '其他城市 2 座');
  eq($$('#cityGrid .city-card')[0].textContent.indexOf('伦敦') >= 0, true, '第一张城市卡 伦敦');
  eq($$('#cityGrid .analog').length, 2, '城市卡模拟表盘 2 个');

  // 添加东京
  click('#btnAddCity');
  ok(!!$('#citySearch'), '添加城市弹层打开');
  eq($$('#cityResults .city-row').length, 283, '默认列出 283 城');
  setVal($('#citySearch'), '东京', 'input');
  ok(!!$('#cityResults .city-row[data-name="东京"]'), '搜索 东京 有结果');
  eq($$('#cityResults .city-row').length, 1, '搜索 东京 1 条');
  click('#cityResults .city-row[data-name="东京"]');
  eq(st.get('cities').length, 4, '添加后 4 座城市');
  eq(lastToast(), '已添加 东京', '添加城市 toast');
  eq($('#citySearch'), null, '添加成功后弹层关闭');
  eq($$('#cityGrid .city-card').length, 3, '城市卡 3 张');
  const tokyo = st.get('cities').find((c) => c.name === '东京');
  ok(tokyo && tokyo.offset === 9, '东京 offset 9');

  // 重复添加北京
  click('#btnAddCity');
  setVal($('#citySearch'), '北京', 'input');
  ok(!!$('#cityResults .city-row[data-name="北京"]'), '搜索 北京 有结果');
  click('#cityResults .city-row[data-name="北京"]');
  eq(lastToast(), '已添加过 北京', '重复添加 toast');
  ok(!!$('#citySearch'), '重复添加不关闭弹层');
  eq(st.get('cities').length, 4, '重复添加不增城市');
  click('#modalRoot .modal-close');
  eq($('#citySearch'), null, '关闭添加城市弹层');

  // 设东京为主城
  click('.city-card[data-cid="' + tokyo.id + '"]');
  eq(st.get('mainCityId'), tokyo.id, '东京设为主城');
  eq($('.world-name').textContent, '东京', '主城切到 东京');
  eq($$('#cityGrid .city-card').length, 3, '原主城北京进入城市卡');
  // 删除巴黎
  const paris = st.get('cities').find((c) => c.name === '巴黎');
  click('.city-del[data-del="' + paris.id + '"]');
  ok(!!$('#modalRoot [data-act="ok"]'), '删除城市弹出确认框');
  click('#modalRoot [data-act="ok"]');
  await wait();
  eq(st.get('cities').length, 3, '删除巴黎后 3 城');
  eq(lastToast(), '已删除 巴黎', '删除城市 toast');
  // 删除主城东京 → 主城顺延（主城在页面顶部 hero 中不提供直接删除按钮，走模块 API 校验顺延逻辑）
  F.pages.world._deleteCity(tokyo.id);
  eq(lastToast(), '已删除 东京', '删除主城 toast');
  eq(st.get('cities').length, 2, '删除主城后 2 城');
  eq(st.get('mainCityId'), st.get('cities')[0].id, '删主城顺延首城');
  eq($('.world-name').textContent, '北京', '主城回到 北京');
  // 搜索无结果
  click('#btnAddCity');
  setVal($('#citySearch'), 'zzzz不存在', 'input');
  ok($('#cityResults').textContent.indexOf('没有匹配的城市') >= 0, '搜索无结果提示');
  click('#modalRoot .modal-close');
  // 搜索拼音与地区
  click('#btnAddCity');
  setVal($('#citySearch'), 'dongjing', 'input');
  ok(!!$('#cityResults .city-row[data-name="东京"]'), '拼音搜索 dongjing → 东京');
  click('#modalRoot .modal-close');
  // 还原默认城市
  st.set('cities', D.defaultCities.map((name, i) => {
    const seed = window.FLOWIN_CITIES.find((c) => c.name === name);
    return { id: i + 1, name: seed.name, region: seed.region, offset: seed.offset, tzName: seed.tzName, pinyin: seed.pinyin, key: seed.key };
  }));
  st.set('mainCityId', 1);

  section('八、多计时器：初始 / 校验 / 快捷 / 上限 5 / 暂停继续 / 到点响铃排队 / 跨页面');
  nav('clock/timer');
  eq($('#tmHour').value, '0', '计时器默认 0 时');
  eq($('#tmMin').value, '5', '计时器首次默认 5 分');
  eq($('#tmSec').value, '0', '计时器默认 0 秒');
  ok($('#timerList .empty-hint') !== null, '初始空提示');
  setVal($('#tmHour'), '0'); setVal($('#tmMin'), '0'); setVal($('#tmSec'), '0');
  click('#btnTimerStart');
  eq(lastToast(), '请设置计时时长', '0 时长校验 toast');
  eq(st.get('timers').length, 0, '0 时长不创建');
  click('#tmQuick [data-qmin="3"]');
  eq($('#tmMin').value, '3', '快捷 3 分钟');
  eq($('#tmHour').value, '0', '快捷重置 0 时');
  eq($('#tmSec').value, '0', '快捷重置 0 秒');
  click('#btnTimerStart');
  eq(st.get('timers').length, 1, '计时器 1');
  eq($('#timerCount').textContent, '共 1 个', '计时器计数 1');
  eq($$('#timerList .timer-item').length, 1, '列表 1 项');
  eq($('.timer-item .timer-time').textContent, '00:03:00', '显示 00:03:00');
  eq(JSON.parse(window.localStorage.getItem('flowin.v2.timers')).length, 1, '计时器持久化');
  // 再加 4 个 30 秒 → 5 个上限
  for (let i = 0; i < 4; i++) {
    setVal($('#tmHour'), '0'); setVal($('#tmMin'), '0'); setVal($('#tmSec'), '30');
    click('#btnTimerStart');
  }
  eq(st.get('timers').length, 5, '5 个计时器');
  eq($('#timerCount').textContent, '共 5 个', '计数 共 5 个');
  eq($$('#timerList .timer-item').length, 5, '列表 5 项');
  setVal($('#tmHour'), '0'); setVal($('#tmMin'), '1'); setVal($('#tmSec'), '0');
  click('#btnTimerStart');
  eq(lastToast(), '最多同时运行 5 个计时器', '上限 toast');
  eq(st.get('timers').length, 5, '上限不增');
  // 暂停第 1 个
  click('.timer-item[data-id="1"] [data-act="pause"]');
  eq(st.get('timers')[0].running, false, '计时器 1 暂停');
  eq($('.timer-item[data-id="1"] [data-act="pause"]').textContent, '继续', '暂停后按钮 继续');
  ctx.advance(5000);
  F.pages.timer.tick();
  eq(st.get('timers').length, 5, '暂停的不归零');
  eq(st.get('timers')[0].remainMs, 180000, '暂停保持剩余 180000ms');
  click('.timer-item[data-id="1"] [data-act="pause"]');
  eq(st.get('timers')[0].running, true, '继续计时');
  eq(st.get('timers')[0].endAt, ctx.now + 180000, '继续后 endAt 重算');
  // 取消 2..5，只留计时器 1
  for (let id = 2; id <= 5; id++) {
    click('.timer-item[data-id="' + id + '"] [data-act="cancel"]');
    ok(!!$('#modalRoot [data-act="ok"]'), '计时器 ' + id + ' 取消需确认');
    click('#modalRoot [data-act="ok"]');
    await wait();
  }
  eq(st.get('timers').length, 1, '取消后只剩计时器 1');
  // 到点响铃
  ctx.advance(180000);
  F.pages.timer.tick();
  eq(st.get('timers').length, 0, '到点自动移除');
  ok(!!$('#timerRingOverlay'), '计时结束浮层');
  eq($('#timerRingOverlay').textContent.indexOf('计时结束') >= 0, true, '浮层文案 计时结束');
  eq(F.audio.alarmActive(), true, '计时器响铃中');
  eq(lastToast(), '计时结束', '计时结束 toast');
  click('#timerRingStop');
  eq($('#timerRingOverlay'), null, '停止后浮层关闭');
  eq(F.audio.alarmActive(), false, '停止后铃声关');
  // 两个同时到点 → 排队依次响
  setVal($('#tmHour'), '0'); setVal($('#tmMin'), '0'); setVal($('#tmSec'), '30');
  click('#btnTimerStart');
  click('#btnTimerStart');
  eq(st.get('timers').length, 2, '两个 30 秒计时器');
  ctx.advance(30000);
  F.pages.timer.tick();
  eq(st.get('timers').length, 0, '两个同时到点');
  ok(!!$('#timerRingOverlay'), '第一个响铃浮层');
  ok(F.pages.timer._test.ringing() && F.pages.timer._test.ringing().id === 1, '先响第一个');
  eq(F.pages.timer._test.pending().length, 1, '第二个在等待队列');
  click('#timerRingStop');
  ok(!!$('#timerRingOverlay'), '第一个停止后第二个自动响');
  ok(F.pages.timer._test.ringing().id === 2, '第二个响铃');
  click('#timerRingStop');
  eq($('#timerRingOverlay'), null, '全部停止后浮层关闭');
  // 跨页面响铃
  click('#tmQuick [data-qmin="1"]');
  click('#btnTimerStart');
  eq(st.get('timers').length, 1, '启动 1 分钟计时器');
  nav('focus');
  eq(F.router.current().name, 'focus', '切到 focus');
  ctx.advance(60000);
  F.pages.timer.tick();
  ok(!!$('#timerRingOverlay'), '跨页面到点仍响铃');
  click('#timerRingStop');
  nav('clock/timer');
  ok($('#timerList .empty-hint') !== null, '回来后计时器已结束');
  // 时钟别名与非法 tab
  nav('clock');
  eq(F.router.current().path, 'clock/alarm', 'clock 别名 → clock/alarm');
  eq(window.location.hash, '#/clock/alarm', 'hash #/clock/alarm');
  nav('clock/nope');
  eq(F.router.current().path, 'clock/alarm', '非法 tab 重定向 clock/alarm');
  eq(window.location.hash, '#/clock/alarm', '非法 tab hash');

  section('九、叶片时钟：6+8 位叶片 / 翻页 / 全屏与常亮降级 / 清理定时器');
  const hms6 = (ts) => { const d = new Date(ts); return U.pad(d.getHours()) + U.pad(d.getMinutes()) + U.pad(d.getSeconds()); };
  const ymd8 = (ts) => { const d = new Date(ts); return String(d.getFullYear()) + U.pad(d.getMonth() + 1) + U.pad(d.getDate()); };
  const flipNums = (sel) => $$('#flipClock ' + sel + ' .flip-num').map((e) => e.textContent).join('');
  const f0 = new Date(ctx.now);
  nav('flip');
  eq(F.router.current().name, 'flip', '路由到 flip');
  eq($$('#flipClock .flip-time .flip-card').length, 6, '时间 6 片');
  eq($$('#flipClock .flip-date .flip-card').length, 8, '日期 8 片');
  eq(flipNums('.flip-time'), hms6(ctx.now), '初始时间叶片 ' + hms6(ctx.now));
  eq(flipNums('.flip-date'), ymd8(ctx.now), '初始日期叶片 ' + ymd8(ctx.now));
  eq($('#flipWeekday').textContent, D.weekdays[f0.getDay()], '星期');
  eq($('#flipDateCN').textContent, U.fmt.dateCN(f0), '中文日期');
  ok(Array.from(ctx.intervals.values()).some((i) => i.ms === 200), '200ms 刷新定时器已启动');
  ctx.advance(1000);
  ctx.runIntervals(200);
  eq(flipNums('.flip-time'), hms6(ctx.now), '1 秒后时间叶片 ' + hms6(ctx.now));
  ok($$('#flipClock .flip-card.flipping').length >= 1, '变化卡片带 flipping 类');
  ctx.advance(59000);
  ctx.runIntervals(200);
  eq(flipNums('.flip-time'), hms6(ctx.now), '1 分钟后时间叶片 ' + hms6(ctx.now));
  ctx.advance(86400000);
  ctx.runIntervals(200);
  eq(flipNums('.flip-date'), ymd8(ctx.now), '跨日日期叶片 ' + ymd8(ctx.now));
  eq($('#flipDateCN').textContent, U.fmt.dateCN(new Date(ctx.now)), '跨日中文日期');
  click('#flipFullscreen');
  eq(lastToast(), '当前浏览器不支持全屏', '全屏降级 toast');
  click('#flipWake');
  eq(lastToast(), '当前浏览器不支持屏幕常亮', '常亮降级 toast');
  eq($('#flipWake').textContent, '保持常亮', '常亮按钮文案');
  nav('settings');
  ok(!Array.from(ctx.intervals.values()).some((i) => i.ms === 200), '离开 flip 后 200ms 定时器已清理');

  section('十、专注分析：统计卡 / 7 天柱 / 热力 84 格 / 模式·时段·标签分布 / 记录删除与清空');
  ctx.setNow(new Date(2026, 11, 23, 10, 0, 0, 0).getTime());
  const seed = [
    { ts: new Date(2026, 11, 23, 9, 0).getTime(), mode: 0, minutes: 25, tag: '学习' },
    { ts: new Date(2026, 11, 23, 8, 0).getTime(), mode: 2, minutes: 10, tag: '其他' },
    { ts: new Date(2026, 11, 23, 9, 30).getTime(), mode: 0, minutes: 5, tag: '工作' },
    { ts: new Date(2026, 11, 22, 20, 0).getTime(), mode: 4, minutes: 30, tag: '其他' }
  ];
  st.set('records', seed);
  nav('analytics');
  eq(F.router.current().name, 'analytics', '路由到 analytics');
  eq($$('#app .stat-card').length, 4, '4 张统计卡');
  const statNums = $$('#app .stat-card .stat-num b').map((e) => e.textContent);
  eq(statNums.join(','), '40,70,2,4', '今日 40 / 本周 70 / 连续 2 / 累计 4');
  ok($('.stat-grid .goal-line.small').textContent.indexOf('目标 60 分钟 · 67%') >= 0, '目标进度 67%: ' + $('.stat-grid .goal-line.small').textContent);
  eq($$('#app .bars .bar-col').length, 7, '近 7 天 7 柱');
  eq($('.bar-col.today .bar-val').textContent, '40', '今日柱 40');
  eq($$('#app .heat-grid .heat-cell').length, 84, '热力图 84 格');
  eq($$('#app .heat-legend .heat-cell').length, 5, '热力图图例 5 格');
  const dists = $$('#app .dist-list');
  eq(dists.length, 3, '3 组分布（模式/时段/标签）');
  eq(dists[0].querySelectorAll('.dist-row').length, 6, '模式分布 6 行');
  eq(dists[1].querySelectorAll('.dist-row').length, 4, '时段分布 4 行');
  eq(dists[2].querySelectorAll('.dist-row').length, 3, '标签分布 3 行');
  eq(dists[0].querySelectorAll('.dist-val')[0].textContent, '30 分钟 · 43%', '模式 专注 30 分钟 · 43%');
  eq(dists[1].querySelectorAll('.dist-val')[1].textContent, '40 分钟 · 57%', '时段 上午 40 分钟 · 57%');
  eq(dists[2].querySelectorAll('.dist-name')[0].textContent, '其他', '标签第一 其他');
  eq(dists[2].querySelectorAll('.dist-val')[0].textContent, '40 分钟 · 2 次 · 57%', '标签 其他 40 分钟 2 次 57%');
  eq($$('#app .rec-row').length, 4, '最近记录 4 条');
  eq($('.rec-row .rec-when').textContent, '12-23 09:30', '最近记录第一条时间（按 ts 倒序）');
  const insight = $('.insight-text').textContent;
  ok(insight.indexOf('累计完成 4 次心流') >= 0 && insight.indexOf('最常心流时段：上午 6–11 时') >= 0, '小结文案: ' + insight);

  // 删除第一条记录
  click('.rec-del[data-i="0"]');
  ok(!!$('#modalRoot [data-act="ok"]'), '删除单条记录需确认');
  click('#modalRoot [data-act="cancel"]'); await wait();
  eq(st.get('records').length, 4, '取消删除保留 4 条');
  click('.rec-del[data-i="0"]');
  click('#modalRoot [data-act="ok"]'); await wait();
  eq(st.get('records').length, 3, '删除后 3 条');
  eq(lastToast(), '已删除该条记录', '删除记录 toast');
  eq($$('#app .rec-row').length, 3, '重渲染 3 行');
  eq($$('#app .stat-card .stat-num b').map((e) => e.textContent)[0], '35', '删除最新一条后今日 35 分钟');
  // 外部变更自动重渲染
  st.set('records', seed);
  eq($$('#app .rec-row').length, 4, '外部改 records 自动重渲染');
  // 清空确认
  click('#btnClearRecords');
  ok(!!$('#modalRoot [data-act="ok"]'), '清空确认框弹出');
  click('#modalRoot [data-act="ok"]');
  await wait();
  eq(st.get('records').length, 0, '清空后 records 0');
  eq(lastToast(), '已清空心流记录', '清空记录 toast');
  eq($$('#app .rec-row').length, 0, '记录列表空');
  ok($('#app .empty-hint') !== null, '显示空提示');
  eq($('#btnClearRecords'), null, '无记录时隐藏清空按钮');
  eq($$('#app .stat-card .stat-num b').map((e) => e.textContent).join(','), '0,0,0,0', '清空后统计全 0');
  eq($$('#app .heat-grid .heat-cell').length, 84, '无记录仍有热力图 84 格');

  section('十一、错误日志 / 存储用量与坏数据隔离');
  F.errors.clear();
  eq(F.errors.count(), 0, '错误日志 clear');
  F.errors.push('err', '第二条错误 boom2', 'x.js', 3);
  eq(F.errors.count(), 1, '错误日志 push 计数');
  ok(F.errors.dump().indexOf('boom2') >= 0, 'dump 含 boom2');
  ok(window.sessionStorage.getItem('flowin.v2.errlog').indexOf('boom2') >= 0, '错误日志写 sessionStorage');
  const usage = F.storage.usage();
  ok(usage.items > 0 && usage.bytes > 0, '存储用量 items/bytes');
  eq(usage.limit, 5 * 1024 * 1024, '存储上限 5MB');
  window.localStorage.setItem('flowin.v2.broken', '{not-json');
  eq(F.storage.get('broken', 'fallback'), 'fallback', '坏数据回退 fallback');
  ok(Object.keys(window.localStorage).some((k) => k.indexOf('flowin.v2.bad.broken.') === 0), '坏数据隔离到 bad.*');
  F.storage.remove('broken');
  const dump = F.storage.dumpAll();
  ok(dump && dump.settings && dump.records && dump.cities, 'dumpAll 含各分片');
  F.errors.clear();

  // 顶栏导航按钮高亮跟随路由
  nav('focus');
  eq($$('[data-nav="focus"].active').length, 2, 'focus 高亮恢复');
  eq($$('.nav-link.active').length, 1, '顶栏仅一个激活');

  eq(ctx.pageErrors.length, 0, '主窗口运行期无 pageErrors: ' + ctx.pageErrors.slice(0, 4).join(' || '));
  const strayErrors = F.errors.list().filter((e) => String(e.m || '').indexOf('测试异常') < 0);
  eq(strayErrors.length, 0, '运行期 F.errors 只有测试注入项: ' + JSON.stringify(strayErrors).slice(0, 400));

  section('十二、v1 → v2 迁移（新窗口预置 v1 遗留键）');
  const mig = createApp(function (w) {
    w.localStorage.setItem('flowin.settings.v1', JSON.stringify({
      focusMin: 30, restMin: 10, sleepMin: 40, colorMode: 2, dailyGoal: 90, progressMode: 2,
      showSecond: false, timerRingtone: '无铃声', soundEnabled: false, vibrate: false,
      soundscape: 'fire', soundVolume: 0.8, fontScale: 1, rhythm: 2
    }));
    w.localStorage.setItem('flowin.records.v1', JSON.stringify([{ ts: 1798000000000, mode: 0, minutes: 30, tag: '旧' }]));
    w.localStorage.setItem('flowin.cities.v1', JSON.stringify([{ id: 1, name: '北京', region: '中国', offset: 8, tzName: 'Asia/Shanghai', pinyin: 'beijing' }]));
    w.localStorage.setItem('flowin.mainCityId.v1', '1');
    w.localStorage.setItem('flowin.alarms.v1', JSON.stringify([{ id: 1, hour: 8, minute: 15, enabled: true, repeatMode: 1, repeatDays: [], label: '旧闹钟', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: '' }]));
    w.localStorage.setItem('flowin.snooze.v1', '[]');
  });
  const MF = mig.F;
  const ml = MF.store.migrated();
  ok(['settings', 'records', 'cities', 'mainCityId', 'alarms', 'snooze'].every((n) => ml.indexOf(n) >= 0), '迁移记录名: ' + ml.join(','));
  eq(MF.store.get('settings').focusMin, 30, '迁移 focusMin 30');
  eq(MF.store.get('settings').colorMode, 2, '迁移 colorMode 2');
  eq(MF.store.get('settings').dailyGoal, 90, '迁移 dailyGoal 90');
  eq(MF.store.get('settings').timerRingtone, '无铃声', '迁移 timerRingtone');
  eq(MF.store.get('settings').soundscape, 'fire', '迁移 soundscape fire');
  eq(MF.store.get('settings').showSecond, false, '迁移 showSecond false');
  eq(MF.store.get('settings').fontScale, 1, '迁移 fontScale 1');
  eq(MF.store.get('settings').rhythm, 2, '迁移 rhythm 2');
  eq(MF.store.get('records').length, 1, '迁移 records 1');
  eq(MF.store.get('records')[0].minutes, 30, '迁移记录 30 分钟');
  eq(MF.store.get('cities').length, 1, '迁移 cities 1');
  eq(MF.store.get('cities')[0].name, '北京', '迁移城市 北京');
  eq(MF.store.get('mainCityId'), 1, '迁移主城 1');
  eq(MF.store.get('alarms').length, 1, '迁移 alarms 1');
  eq(MF.store.get('alarms')[0].label, '旧闹钟', '迁移闹钟标签');
  eq(MF.store.get('alarms')[0].hour, 8, '迁移闹钟 8 时');
  eq(MF.store.get('alarms')[0].enabled, true, '迁移闹钟开启');
  const meta = JSON.parse(mig.window.localStorage.getItem('flowin.v2.meta'));
  eq(meta.schema, 2, 'meta schema 2');
  ok(Array.isArray(meta.migratedFromV1) && meta.migratedFromV1.indexOf('settings') >= 0, 'meta.migratedFromV1 记录');
  ok(mig.window.localStorage.getItem('flowin.settings.v1') !== null, 'v1 键保留不删');
  ok(mig.window.localStorage.getItem('flowin.v2.settings') !== null, 'v2 settings 已写入');
  eq(JSON.parse(mig.window.localStorage.getItem('flowin.v2.settings')).focusMin, 30, 'v2 落盘 focusMin 30');
  eq(mig.doc.documentElement.dataset.theme, 'dark', '迁移后深色主题生效');
  eq(mig.doc.documentElement.dataset.font, 'lg', '迁移后大字号生效');
  eq(mig.F.errors.list().length, 0, '迁移窗口无 F.errors: ' + mig.F.errors.dump().slice(0, 300));
  eq(mig.pageErrors.length, 0, '迁移窗口无 pageErrors: ' + mig.pageErrors.slice(0, 3).join(' | '));
  nav && H.nav('focus');
  // 清理定时器，避免 Node 事件循环悬挂
  try { ctx.window.close(); } catch (e) {}
  try { mig.window.close(); } catch (e) {}

  console.log('\n================================================');
  console.log('结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) {
    console.log('失败项：');
    failures.forEach((f) => console.log(' - ' + f));
  }
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('测试脚本异常：', e);
  process.exit(2);
});