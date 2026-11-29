/**
 * Chart points (pure, no DOM).
 *
 * A chart value from the server: a number (or numeric string) passes
 * through and a real 0 stays 0; null, missing, empty or non-numeric values
 * are gaps (null), so a line breaks and no bar is drawn instead of a false
 * 0. Used by the Reports charts (report.js) and the time series renderer.
 * No regex (per Lex rules).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ChartPoints = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  function value(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'string' && raw.trim() === '') return null;
    if (typeof raw !== 'number' && typeof raw !== 'string') return null;
    var n = Number(raw);
    return isFinite(n) ? n : null;
  }

  // The first argument that is not a gap (a real 0 counts), else null.
  function firstValue() {
    for (var i = 0; i < arguments.length; i += 1) {
      var n = value(arguments[i]);
      if (n !== null) return n;
    }
    return null;
  }

  // A pie's slices: the metric's own list when it has one (kept as sent),
  // else the chart's inline data (a custom query sends { label, value } with
  // numeric strings). Rows with no label or no value are left out. Returns
  // null when the chart has no data of either kind.
  function pieSlices(vizData, metricCurrent) {
    if (Array.isArray(metricCurrent)) return metricCurrent;
    if (!Array.isArray(vizData)) return null;
    return vizData.map(function (row) {
      var label = row && row.label !== null && row.label !== undefined ? String(row.label) : '';
      var n = row ? value(row.value) : null;
      return label && n !== null ? { label: label, value: n } : null;
    }).filter(Boolean);
  }

  return { value: value, firstValue: firstValue, pieSlices: pieSlices };
});
