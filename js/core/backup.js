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
      if (!obj.data || typeof obj.data !== 'object') return { ok: false, error: '备份缺少 data 字段' };
      return { ok: true };
    },
    importData: function (obj) {
      var v = backup.validate(obj);
      if (!v.ok) return v;
      try {
        F.store.applyData(obj.data);
        var st = F.store.state;
        return { ok: true, counts: { records: st.records.length, alarms: st.alarms.length, cities: st.cities.length } };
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