/* 随心流 Flowin · 备份 / 恢复层（JSON 导出、校验、导入覆盖） */
(function (global) {
  'use strict';
  var F = (global.FLOWIN = global.FLOWIN || {});
  var U = F.util, DATA = F.DATA;

  var backup = (F.backup = {
    exportData: function () {
      var st = F.store.state;
      return {
        app: 'Flowin',
        schema: DATA.schema,
        version: F.VERSION,
        exportedAt: new Date().toISOString(),
        data: U.clone({
          settings: st.settings, records: st.records, cities: st.cities, mainCityId: st.mainCityId,
          alarms: st.alarms, snooze: st.snooze, timers: st.timers
        })
      };
    },
    exportText: function () { return JSON.stringify(backup.exportData(), null, 2); },
    filename: function (now) {
      var d = new Date(now || Date.now());
      return 'flowin-backup-' + d.getFullYear() + U.pad(d.getMonth() + 1) + U.pad(d.getDate()) + '-' + U.pad(d.getHours()) + U.pad(d.getMinutes()) + '.json';
    },
    validate: function (obj) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: '备份内容不是对象' };
      if (obj.app !== 'Flowin') return { ok: false, error: '不是 Flowin（随心流）备份文件' };
      if (Number(obj.schema) !== DATA.schema) return { ok: false, error: '备份版本不匹配（需要 schema ' + DATA.schema + '）' };
      if (!obj.data || typeof obj.data !== 'object' || Array.isArray(obj.data)) return { ok: false, error: '备份缺少 data 字段' };
      // 第十轮：空 data / 乱结构不能算合法备份。旧实现只看 typeof data === 'object'，
      // 一个 {"app":"Flowin","schema":2,"data":{}} 或 {foo:1} 会被导入并把整套数据清空。
      var d = obj.data;
      var hasCore = ['settings', 'records', 'cities', 'mainCityId', 'alarms', 'snooze', 'timers'].some(function (k) {
        return Object.prototype.hasOwnProperty.call(d, k);
      });
      if (!hasCore) return { ok: false, error: '备份不包含可导入的数据' };
      if (d.settings !== undefined && (!d.settings || typeof d.settings !== 'object' || Array.isArray(d.settings))) return { ok: false, error: '备份 settings 格式错误' };
      if (d.records !== undefined && !Array.isArray(d.records)) return { ok: false, error: '备份 records 格式错误' };
      if (d.cities !== undefined && !Array.isArray(d.cities)) return { ok: false, error: '备份 cities 格式错误' };
      if (d.alarms !== undefined && !Array.isArray(d.alarms)) return { ok: false, error: '备份 alarms 格式错误' };
      if (d.timers !== undefined && !Array.isArray(d.timers)) return { ok: false, error: '备份 timers 格式错误' };
      if (d.snooze !== undefined && !Array.isArray(d.snooze)) return { ok: false, error: '备份 snooze 格式错误' };
      return { ok: true };
    },
    importData: function (obj) {
      var v = backup.validate(obj);
      if (!v.ok) return v;
      try {
        F.store.applyData(obj.data);
        var st = F.store.state;
        var applied = [];
        ['settings', 'records', 'cities', 'mainCityId', 'alarms', 'snooze', 'timers'].forEach(function (k) {
          if (obj.data[k] !== undefined) applied.push(k);
        });
        // 只有导入会影响运行中会话的依赖分片时才需要复位；仅导入城市/主城的残缺备份不应掐断正在跑的专注与秒表
        var rtKeys = ['settings', 'records', 'alarms', 'snooze', 'timers'];
        var affectsRuntime = applied.some(function (k) { return rtKeys.indexOf(k) >= 0; });
        return { ok: true, applied: applied, affectsRuntime: affectsRuntime, counts: { records: st.records.length, alarms: st.alarms.length, cities: st.cities.length } };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    },
    importText: function (text) {
      var obj;
      try { obj = JSON.parse(String(text == null ? '' : text)); }
      catch (e) { return { ok: false, error: 'JSON 解析失败' }; }
      return backup.importData(obj);
    },
    download: function () { return U.download(backup.filename(), backup.exportText(), 'application/json;charset=utf-8'); },
    copy: function () { return U.copyText(backup.exportText()); }
  });
})(window);