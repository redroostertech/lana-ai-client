/* The builder and the tool picker share one tab-local handoff. */
(function (global) {
  'use strict';
  var key = 'lana_agents_pending_create';
  var fields = [
    'templateSlug', 'runMode', 'scheduleEnabled', 'scheduleCron', 'scheduleTimezone',
    'discoverable', 'visibility', 'visibilityMatterId', 'selectedTools', 'currentStep',
    'goal', 'firstTask', 'firstTaskMatterId', 'name', 'description'
  ];

  function clean(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    // Older imports may contain source text, even after switching paths.
    if (value.path !== 'import' && !value.imported && value.importVersion === undefined) return value;
    if (value.path !== 'import' || value.importVersion !== 1 || value.imported ||
        typeof value.templateSlug !== 'string' || !value.templateSlug) return null;
    var out = { path: 'import', importVersion: 1 };
    for (var i = 0; i < fields.length; i++) {
      var field = fields[i];
      if (!Object.prototype.hasOwnProperty.call(value, field)) continue;
      var input = value[field];
      if (field === 'selectedTools') {
        if (!Array.isArray(input) || !input.every(function (tool) { return typeof tool === 'string'; })) return null;
        out.selectedTools = input.slice();
      } else if (field === 'currentStep') {
        if (!Number.isInteger(input) || input < 1 || input > 4) return null;
        out.currentStep = input;
      } else if (field === 'discoverable' || field === 'scheduleEnabled') {
        if (typeof input !== 'boolean') return null;
        out[field] = input;
      } else {
        if (typeof input !== 'string') return null;
        out[field] = input;
      }
    }
    return out;
  }

  function write(app, value) {
    var snapshot = clean(value);
    if (app && app.state) app.state.pendingCreate = snapshot;
    try {
      if (snapshot) global.sessionStorage.setItem(key, JSON.stringify(snapshot));
      else global.sessionStorage.removeItem(key);
    } catch { /* storage may be disabled */ }
  }

  function read(app) {
    var raw = app && app.state && app.state.pendingCreate;
    if (!raw) {
      try { raw = JSON.parse(global.sessionStorage.getItem(key) || 'null'); }
      catch { write(app, null); return null; }
    }
    var snapshot = clean(raw);
    if (raw && (!snapshot || snapshot.path === 'import')) write(app, snapshot);
    return snapshot;
  }

  global.LanaAgentsApp = global.LanaAgentsApp || {};
  global.LanaAgentsApp.pendingDraft = { read: read, write: write };
})(window);
