# Flowin · 随心流（网页版）

Flowin（中文名：随心流）的网页端，和鸿蒙端同一套功能与颜色令牌（纯色底、统一圆角、单一主题色蓝，无渐变）。

- 站点：https://phil0215.github.io/Flowin/
- 开发日志：https://github.com/phil0215/Flowin/tree/main/logs
- 鸿蒙端工程（本地，不在本仓库）：`/storage/Users/currentUser/Documents/DevEcoStudioProjects/Flowin`
- 本地网页端工作副本：`/storage/Users/currentUser/Documents/FlowinWeb/`

## 功能

- **心流**：专注 / 深呼吸 / 休息 / 放松 / 睡眠 / 情绪 六模式；计时型（专注、休息、睡眠）倒计时 + 时长档位（1/5/10/…/120 分钟）；呼吸型按 4-4-6 / 4-7-8 / 5-5-5 / 4-4-4-4 节奏驱动心流球缩放；情绪五选项 + 引导语；进度环三样式（逐点累积 / 单点 / 多圈尾迹）；完成后记录并计入专注分析。
- **时钟**：
  - 闹钟：单次 / 每天 / 法定工作日 / 周末 / 自定义；标签、铃声、稍后提醒（间隔与次数）、删除；页面内响铃（Web Audio）+ 震动 + 浏览器通知。
  - 世界时钟：283 城、搜索（中文 / 拼音 / 地区）添加、点卡片设主城市、删除、时差描述、模拟表盘。
  - 秒表：开始 / 暂停 / 继续 / 重置 / 计次（单段 + 总计，最新在前）+ 模拟表盘。
  - 计时器：时 / 分 / 秒输入 + 快捷分钟（1/2/3/5/10/15/20/30）+ 铃声（系统铃声 / 无铃声）+ 模拟表盘进度环。
- **叶片时钟**：翻页时间（HH:MM:SS）+ 翻页日期（YYYY/MM/DD）+ 星期 + 中文日期。
- **专注分析**：今日 / 本周 / 累计（分钟）、累计完成次数、近 7 天柱状图、模式分布（专注 / 休息 / 睡眠）、清空记录。
- **设置**：深浅模式（跟随系统 / 浅色 / 深色）、进度条样式、默认呼吸节奏、默认专注时长、秒显示、数据管理、关于。
- 数据全部保存在浏览器 `localStorage`（对应鸿蒙端 Preferences）。

## 目录

- `index.html` — 网页入口（单页应用，含心流 / 时钟 / 叶片时钟 / 弹层）
- `css/style.css` — 全部样式（浅色 / 深色共用一套 CSS 变量）
- `js/data.js` — 世界时钟 283 城数据（由鸿蒙端 `common/Theme.ets` 的 `CityData.ALL` 逐条解析生成）
- `js/app.js` — 心流 / 时钟 / 叶片时钟 / 分析 / 设置 全部逻辑
- `assets/logo.png` — 品牌图标（与鸿蒙端 `logo_default.png` 相同）
- `logs/` — 每次用户提出问题后的开发日志（`YYYY-MM-DD.md`），本地同步件在 `/storage/Users/currentUser/Documents/FlowinLogs/`
- `.nojekyll` — 关闭 Jekyll，保证 `logs/` 原样发布

## 本地查看

直接打开 `index.html` 即可；或 `python3 -m http.server` 后访问 `http://localhost:8000/`。

## 已知限制（纯前端网页，无后端）

- 闹钟依赖页面开着：页面在前台时到点响铃 + 震动 + 浏览器通知；页面关闭后不会响（没有 Service Worker / 推送服务）。
- 手机浏览器要求先有一次点击才允许发声（Web Audio 自动播放限制）。