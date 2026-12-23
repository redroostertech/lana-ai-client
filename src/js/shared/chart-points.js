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

  // A chart's { label, value } rows (pie slices, bars): the metric's own
  // list when it has one (kept as sent), else the chart's inline data (a
  // custom query sends { label, value } with numeric strings). Inline rows
  // with no label or no value are left out. Returns null when the chart has
  // no data of either kind.
  function chartRows(vizData, metricCurrent) {
    if (Array.isArray(metricCurrent)) return metricCurrent;
    if (!Array.isArray(vizData)) return null;
    return vizData.map(function (row) {
      var label = row && row.label !== null && row.label !== undefined ? String(row.label) : '';
      var n = row ? value(row.value) : null;
      return label && n !== null ? { label: label, value: n } : null;
    }).filter(Boolean);
  }

  // A trend chart over a single period has no line to draw: its numbers as
  // [{ key, label, text }] (the metric's name and the server's formatted
  // value; metrics with no value are left out), else null when there are two
  // or more periods or nothing to show.
  function singlePeriodRows(timeSeries, metricKeys, metrics) {
    if (!Array.isArray(timeSeries) || timeSeries.length !== 1 || !Array.isArray(metricKeys)) return null;
    var list = Array.isArray(metrics) ? metrics : [];
    var point = (timeSeries[0] && timeSeries[0].metrics) || [];
    var rows = metricKeys.map(function (key) {
      var metric = list.filter(function (m) { return m && m.key === key; })[0];
      var item = point.filter(function (m) { return m && m.key === key; })[0];
      var label = (metric && metric.name) || (item && item.name) || '';
      // No value (null current, or "N/A" text) is left out: the report's
      // tiles already say why it is missing.
      var number = metric ? value(metric.current) : null;
      if (number === null && item) number = value(item.value);
      if (number === null) return null;
      var text = (metric && value(metric.current) !== null && metric.formattedCurrent) || (item && item.formattedValue) || String(number);
      return label ? { key: key, label: String(label), text: String(text) } : null;
    }).filter(Boolean);
    return rows.length ? rows : null;
  }

  return { value: value, firstValue: firstValue, chartRows: chartRows, singlePeriodRows: singlePeriodRows };
});
