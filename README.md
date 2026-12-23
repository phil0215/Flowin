# 随心流 · Flowin（网页版 v2）

Flowin（中文名：随心流）的网页端，与鸿蒙端同一套功能口径与颜色令牌（纯色底、统一圆角、单一主题色蓝，无渐变）。v2 采用分层大架构：核心层（数据/路由/存储/统计/备份/主题/音频/通知/常亮/快捷键）→ 组件层（弹层/环形/模拟表盘/叶片/图表）→ 页面层（心流/闹钟/世界时钟/秒表/计时器/叶片/分析/设置），静态部署 + PWA 离线可用。

- 站点：https://phil0215.github.io/Flowin/
- 开发日志：https://github.com/phil0215/Flowin/tree/main/logs
- 鸿蒙端工程（本地，不在本仓库）：`/storage/Users/currentUser/Documents/DevEcoStudioProjects/Flowin`
- 本地网页端工作副本：`/storage/Users/currentUser/Documents/FlowinWeb/`

## 功能（v2）

- **心流**：专注 / 深呼吸 / 休息 / 放松 / 睡眠 / 情绪 六模式；计时型（专注、休息、睡眠）倒计时 + 时长档位（1/5/10/…/120 分钟，步进记忆默认值）+ 标签（专注/学习/工作/阅读/运动/其他）；深呼吸 / 放松按 4-4-6 平衡、4-7-8 助眠、5-5-5 平息、4-4-4-4 箱式节奏驱动心流球呼吸动画（暂停显示「继续」）；情绪五选项（焦虑/愤怒/低落/疲惫/平静）+ 引导语；进度环三样式（逐点累积 / 单点 / 多圈尾迹）；完成后写入专注记录并 toast 提示；跨路由保留运行态；页面级空格键开始/暂停。
- **时钟**（hash 子路由 `#/clock/alarm|world|stopwatch|timer`）：
  - **闹钟**：实时钟 + 日期 + 下次闹钟摘要 + 通知授权 + 列表（开关/点击编辑）；新增/编辑弹层（时间、单次或每天/法定工作日/周末/自定义星期、单次日期今天已过自动顺延明天、标签、铃声系统铃声/无铃声、稍后提醒 5–30 分钟与 0–10 次）；到点全屏响铃层（稍后提醒显示剩余时刻/次数、系统铃声循环、震动、浏览器通知）；同分钟多闹钟依次接响；单次响后自动关闭。
  - **世界时钟**：283 城搜索（中文 / 拼音 / 地区分组）、添加/重复提示、主城模拟表盘 + 数字时间 + 时差描述（今天/昨天，早/晚 N 小时 N 分钟）、城市卡（模拟表盘/数字/日期/时差）、设主城、删除。
  - **秒表**：开始/暂停/继续/计次/重置、模拟表盘、单段与总计、最快最慢标记、最新在前、空格快捷键、跨路由保持。
  - **计时器**：时/分/秒输入 + 快捷分钟（1/2/3/5/10/15/20/30）、最多同时 5 个、暂停/继续/取消、进度条、到点全屏响铃层（循环铃声 + 停止，多个同时到点依次排队）。
- **叶片时钟**：6 片时间（HH:MM:SS）+ 8 片日期（YYYY/MM/DD）翻页动画 + 星期 + 中文日期 + 全屏 + 屏幕常亮（不支持时 toast 提示）。
- **专注分析**：累计/本周/今日专注分钟、完成次数、每日目标进度、当前/最长连续天数、近 7 天柱状图、近 84 天热力图、模式/时段/标签分布、洞察文案、最近 20 条记录（可删除）、清空记录。
- **设置**：外观（深浅色跟随系统/浅色/深色、大字号、进度样式）、心流（默认节奏/专注/休息/睡眠时长）、时钟（显示秒、声音、震动）、数据与备份（导出 JSON 文件/复制到剪贴板/导入校验/清空记录/恢复默认设置/清空全部数据/存储用量/诊断信息复制/安装到桌面）、关于（版本 2.0.1、快捷键表）。
- **全局**：hash 路由 + 别名规范化、顶栏/移动端底栏导航、`Ctrl/⌘+K` 命令面板、Esc 关闭顶层弹层、本地存储 `flowin.v2.*` 分片带坏数据隔离与 v1 数据只读迁移、错误日志（sessionStorage，可由诊断导出）、PWA（manifest + Service Worker 预缓存全部静态资源 + offline.html 离线兜底）、首屏主题预应用防闪烁、深浅色同步。

## 屏幕适配（电脑 / 平板，特别针对华为设备）

按「平板、电脑为主，手机兜底」设计，断点按窗口 CSS 宽度（不是设备型号），所以 MateBook 2in1 自由窗口、MatePad 分屏/平行视界、鸿蒙 PC 窗口缩放都能落到正确版式：

| 档位 | 窗口宽度（CSS px） | 典型设备 | 版式 |
| --- | --- | --- | --- |
| 手机 | ≤ 599 | 手机兜底 | 顶栏精简 + 底部导航，单列 |
| 平板竖屏 | 600–899 | MatePad 竖屏 / 分屏 / MateBook 高缩放 | 完整顶栏（紧凑），心流双栏（819 以下上下堆叠、侧栏 2 列），城市/计时器多列 |
| 平板横屏 | 900–1099 | MatePad 横屏、MateBook 14（约 250% 显示缩放） | 顶栏舒适间距，心流双栏 + 250px 心流球，宽屏卡片网格 |
| 电脑宽屏 | ≥ 1100 | MateBook 14 默认（约 1260px）、MatePad Pro 13.2 横屏、鸿蒙 PC | 内容区最大 1360px（≥1600 放到 1480px）；心流 1fr+360 侧栏 + 300px 心流球；秒表左右分栏；计时器左输入右卡片网格；闹钟/设置两列；叶片 96×138 大翻页片；热力图 16px 格；260px 世界时钟表盘放大到 220px |

- 触屏设备（`pointer: coarse`，华为平板等）自动放大热区：按钮 ≥42px、图标按钮 44px、分段/胶囊 ≥36–38px、导航 ≥44px。
- 手机 toast 上移让位底部导航；平板/电脑 toast 居中底部 28px。
- 字体栈首选 `HarmonyOS Sans SC` / `HarmonyOS Sans`，与鸿蒙端一致；深浅色、单色蓝、纯色底、统一圆角不变。

## 目录

- `index.html` — 单页骨架（骨架屏 → 应用壳 → 路由容器），按序加载 30 个脚本（全部 `?v=2.0.1` 版本查询串）
- `css/` — `tokens.css`（浅/深颜色令牌与圆角/字号）、`base.css`（reset/骨架屏/无障碍）、`layout.css`（顶栏/底栏/响应式）、`components.css`（按钮/卡片/表单/弹层/toast/命令面板/覆盖层）、`pages.css`（各页面与组件样式）
- `js/data/` — `config.js`（版本、常量、`timed()`、`adjustMinutes()`）、`cities.js`（283 城 `FLOWIN_CITIES`）
- `js/core/` — `util`（工具与格式化）、`bus`（事件总线）、`errors`（错误日志）、`storage`（分片存储/隔离/用量）、`store`（状态与持久化/迁移）、`theme`（主题）、`audio`（Web Audio 提示音/铃声/环境音）、`notify`（通知/震动）、`wake`（屏幕常亮）、`stats`（统计/连续天数/热力图/周数据）、`backup`（导出/校验/导入）、`router`（hash 路由）、`keys`（快捷键与页面级绑定）
- `js/components/` — `ui`（toast/modal/confirm/overlay/命令面板）、`ring`（60 点进度环）、`analog`（模拟表盘）、`flip`（翻页叶片）、`charts`（柱状图/热力图/分布条）
- `js/pages/` — `focus`、`stopwatch`、`alarm`、`world`、`timer`、`clock`（时钟子页壳）、`flip`、`analytics`、`settings`
- `js/app.js` — 启动引导（主题/UI/快捷键/间隔任务/全局事件/路由/Service Worker 注册）
- `manifest.webmanifest`、`sw.js`、`offline.html`、`offline-manifest.json` — PWA 与离线预缓存清单（由工具脚本生成）
- `tools/bump_assets.py` — 统一写入 `?v=<版本>`、更新 `sw.js` 缓存版本并生成 `offline-manifest.json`；`--check` 校验
- `tools/verify_site.py` — 本地校验（文件齐全/脚本顺序/`node --check`/JSON/清单）；`--remote` 逐文件 SHA-256 比对线上 Pages
- `tests/smoke.test.js` — jsdom 冒烟测试（12 个分节，567 项断言：启动/纯函数/设置/心流/秒表/闹钟/世界时钟/计时器/叶片/分析/错误日志与存储隔离/v1→v2 迁移）
- `assets/logo.png` — 品牌图标（与鸿蒙端 `logo_default.png` 相同）
- `logs/` — 开发日志（`YYYY-MM-DD.md`）与后勤复核记录，本地同步件在 `/storage/Users/currentUser/Documents/FlowinLogs/`
- `.nojekyll` — 关闭 Jekyll，保证 `logs/` 等原样发布

## 本地查看与校验

- 直接打开 `index.html`，或 `python3 -m http.server` 后访问 `http://localhost:8000/`（`localhost` 下 Service Worker 视为开发模式不注册）。
- 校验：`python3 tools/bump_assets.py --check && python3 tools/verify_site.py`；测试：`NODE_PATH=<jsdom 所在 node_modules> node tests/smoke.test.js`。
- 数据全部保存在浏览器 `localStorage`（v2 键 `flowin.v2.*`；v1 旧键只读迁移、不删除）。

## 已知限制（纯前端网页，无后端）

- 闹钟 / 计时器依赖页面开着（或安装在桌面后的独立窗口）：页面在前台或后台标签页时到点响铃 + 震动 + 浏览器通知；页面完全关闭后不会响（没有推送服务）。
- 手机浏览器要求先有一次点击才允许发声（Web Audio 自动播放限制）；通知需用户授权。
- 全屏 / 屏幕常亮 / 安装到桌面取决于浏览器支持，不支持时页面给出降级提示。