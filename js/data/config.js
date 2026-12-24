/* 随心流 Flowin · 数据配置层
 * 模式 / 呼吸节奏 / 情绪 / 标签 / 环境音 / 铃声 / 重复规则 / 默认设置 / 档位表 / 存储键。
 * 口径与鸿蒙端 entry/src/main/ets/model/FlowModels.ets、common/Theme.ets 对齐。
 */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});

  F.VERSION = '2.6.9.14.9.1.1.1.2';

  F.DATA = {
    appName: '随心流',
    appNameEn: 'Flowin',
    tagline: '专注 · 呼吸 · 状态调整',
    storagePrefix: 'flowin.v2.',
    schema: 2,
    // v1 遗留键：只读取不删除，迁移后继续保留，防止回退旧版丢数据
    legacyKeys: {
      settings: 'flowin.settings.v1',
      records: 'flowin.records.v1',
      cities: 'flowin.cities.v1',
      mainCity: 'flowin.mainCityId.v1',
      alarms: 'flowin.alarms.v1',
      snooze: 'flowin.snooze.v1'
    },
    modes: [
      { id: 0, key: 'focus', name: '专注', subtitle: '沉浸当下，一次只做一件事', timed: true, minKey: 'focusMin' },
      { id: 1, key: 'breath', name: '深呼吸', subtitle: '跟随光晕，调整你的呼吸', timed: false },
      { id: 2, key: 'rest', name: '休息', subtitle: '短暂充电，恢复精力', timed: true, minKey: 'restMin' },
      { id: 3, key: 'relax', name: '放松', subtitle: '松开紧绷，回到此刻', timed: false },
      { id: 4, key: 'sleep', name: '睡眠', subtitle: '放下今天，安然入睡', timed: true, minKey: 'sleepMin' },
      { id: 5, key: 'mood', name: '情绪', subtitle: '觉察情绪，与它共处', timed: false }
    ],
    timedModes: [0, 2, 4],
    rhythms: [
      { name: '4-4-6 平衡', inhale: 4, hold: 4, exhale: 6, hold2: 0 },
      { name: '4-7-8 助眠', inhale: 4, hold: 7, exhale: 8, hold2: 0 },
      { name: '5-5-5 平息', inhale: 5, hold: 5, exhale: 5, hold2: 0 },
      { name: '4-4-4-4 箱式', inhale: 4, hold: 4, exhale: 4, hold2: 4 }
    ],
    timedRhythm: { inhale: 4, hold: 2, exhale: 6, hold2: 0 },
    moods: [
      { name: '焦虑', tip: '把注意力放到呼气，慢慢拉长它' },
      { name: '愤怒', tip: '承认这份愤怒，让呼吸带走热度' },
      { name: '低落', tip: '允许自己低落，它终会流过去' },
      { name: '疲惫', tip: '什么都不用做，只是安静地休息' },
      { name: '平静', tip: '保持这份平静，停留一会儿' }
    ],
    defaultMoodIndex: 4,
    tags: ['专注', '学习', '工作', '阅读', '运动', '其他'],
    quickMinutes: [1, 5, 10, 15, 25, 30, 45, 60],
    progressModes: ['逐点累积', '单点', '多圈尾迹'],
    soundscapes: [
      { key: 'none', name: '无' },
      { key: 'rain', name: '雨声' },
      { key: 'waves', name: '海浪' },
      { key: 'white', name: '白噪音' },
      { key: 'fire', name: '篝火' }
    ],
    ringtoneSystem: '系统铃声',
    ringtoneSilent: '无铃声',
    ringtones: ['系统铃声', '无铃声'],
    repeatModes: [
      { id: 0, name: '单次' },
      { id: 1, name: '每天' },
      { id: 2, name: '周一至周五' },
      { id: 3, name: '周末' },
      { id: 4, name: '自定义' }
    ],
    dayLabels: ['日', '一', '二', '三', '四', '五', '六'],
    dayOrder: [1, 2, 3, 4, 5, 6, 0],
    weekdays: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'],
    snoozeMinOptions: [5, 10, 15, 20, 30],
    snoozeTimesOptions: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    timerQuickMinutes: [1, 2, 3, 5, 10, 15, 20, 30],
    timerMax: 5,
    dailyGoalRange: { min: 15, max: 480, step: 15 },
    alarmDefault: {
      hour: 7, minute: 0, enabled: false, missed: false, repeatMode: 0, repeatDays: [],
      label: '闹钟', ringtone: '系统铃声', snoozeMinutes: 10, snoozeTimes: 3, date: ''
    },
    defaultAlarms: [], // 新用户默认无预置闹钟（不再塞 07:00/09:00/14:00 三条关着的假闹钟）
    defaultCities: ['北京', '伦敦', '巴黎'],
    cityLimit: 60,
    defaultSettings: {
      colorMode: 1,        // 0=跟随系统 1=浅色 2=深色
      rhythm: 0,           // 默认呼吸节奏下标 0..3
      focusMin: 25,
      restMin: 5,
      sleepMin: 30,
      progressMode: 0,     // 0=逐点累积 1=单点 2=多圈尾迹
      showSecond: true,
      timerRingtone: '系统铃声',
      dailyGoal: 60,       // 每日心流目标（分钟，统计专注/休息/睡眠等全部计时记录）
      soundEnabled: true,  // 完成提示音
      vibrate: true,       // 震动
      soundscape: 'none',  // 环境音
      soundVolume: 0.5,
      fontScale: 0         // 0=标准 1=大
    }
  };

  F.timed = function (mode) { return F.DATA.timedModes.indexOf(mode) >= 0; };

  /* 时长档位表：1 / 5 / 6 / … / 120（分钟）。
   * 减到 5 以下落在 1 分钟；从 1 分钟加回 5 分钟，避免 1→6→11 错档。
   * 与鸿蒙端 FlowModels.adjustMinutes 完全一致（面板与设置页共用）。 */
  F.adjustMinutes = function (cur, delta) {
    cur = Number(cur) || 1;
    delta = delta > 0 ? 1 : -1;
    var next = cur + delta;
    if (delta > 0 && cur <= 1) next = 5;
    if (delta < 0 && next < 5) next = 1;
    if (next < 1) next = 1;
    if (next > 120) next = 120;
    return next;
  };
})(window);