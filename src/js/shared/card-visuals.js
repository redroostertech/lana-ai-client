/**
 * Card visuals (pure, no DOM).
 *
 * The 15-visual vocabulary for declared dashboard cards. A saved card names
 * its visual (card.visual); without one the card's kind decides, so the
 * server can add visuals later without breaking anything. This module maps
 * data to each visual's geometry and labels, and picks the fallback when a
 * card's rows cannot carry its visual (no dates for a timeline, no ages for
 * aging). Drawing lives in mini-charts.js. Never keyed by metric_key.
 * No regex (per Lex rules).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CardVisuals = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var VOCABULARY = ['hero', 'stat', 'gauge', 'ring', 'bullet', 'columns', 'ranked_bars', 'paired_columns', 'donut',
    'stacked_bar', 'funnel', 'compare', 'worklist', 'timeline', 'aging', 'month_bars', 'link', 'table',
    'stat_grid', 'combo_chart', 'stacked_columns', 'stacked_bars', 'forecast_lines', 'flag_list', 'controls', 'goal_inputs', 'note_line'];
  var BY_KIND = { headline: 'hero', number: 'stat', goal: 'ring', breakdown: 'columns', pair: 'compare', worklist: 'worklist' };
  var MS_PER_DAY = 86400000;
  var TIMELINE_DAYS = 14;
  var AGING_BUCKETS = [
    { label: '0 to 30 days', max: 30 }, { label: '31 to 60 days', max: 60 },
    { label: '61 to 90 days', max: 90 }, { label: 'Over 90 days', max: Infinity },
  ];

  function toNumber(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  function clamp(n, low, high) {
    return Math.min(high, Math.max(low, n));
  }

  function visualFor(def) {
    if (def && VOCABULARY.indexOf(def.visual) !== -1) return def.visual;
    if (def && def.kind === 'group') return def.chart === 'funnel' ? 'funnel' : 'ranked_bars';
    return (def && BY_KIND[def.kind]) || 'stat';
  }

  function endsWith(text, tail) {
    return text.length >= tail.length && text.slice(-tail.length) === tail;
  }

  function hasValue(rows, key) {
    return rows.some(function (row) { return row && row[key] !== null && row[key] !== undefined && row[key] !== ''; });
  }

  function keysOf(rows) {
    var keys = [];
    rows.forEach(function (row) {
      Object.keys(row || {}).forEach(function (key) { if (keys.indexOf(key) === -1) keys.push(key); });
    });
    return keys;
  }

  // The first field that names a date: ends in _at, _date, date, scheduled or hearing.
  function dateField(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var keys = keysOf(list);
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i].toLowerCase();
      var named = endsWith(k, '_at') || endsWith(k, 'date') || endsWith(k, 'scheduled') || endsWith(k, 'hearing');
      if (named && hasValue(list, keys[i])) return keys[i];
    }
    return null;
  }

  // A numeric field that holds an age in days.
  function ageField(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var keys = keysOf(list);
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i].toLowerCase();
      if ((k.indexOf('days') !== -1 || k === 'age' || endsWith(k, '_age')) && list.some(function (row) { return toNumber(row && row[keys[i]]) !== null; })) {
        return keys[i];
      }
    }
    return null;
  }

  function dayNumber(value) {
    if (!value) return null;
    var text = String(value).substring(0, 10);
    var time = Date.parse(text + 'T00:00:00Z');
    return isFinite(time) ? Math.floor(time / MS_PER_DAY) : null;
  }

  function rowLabel(row) {
    var keys = ['name', 'title', 'label', 'matter_name', 'client_name', 'type', 'meeting_type', 'event_type'];
    for (var i = 0; i < keys.length; i += 1) {
      if (row && row[keys[i]]) return String(row[keys[i]]);
    }
    return 'Item';
  }

  function timelineModel(rows, field, today) {
    var start = dayNumber(today);
    var dots = [];
    rows.forEach(function (row) {
      var day = dayNumber(row[field]);
      if (day === null || start === null) return;
      var index = day - start;
      if (index < 0 || index >= TIMELINE_DAYS) return;
      dots.push({ dayIndex: index, pct: round1(((index + 0.5) / TIMELINE_DAYS) * 100), label: rowLabel(row), row: row });
    });
    dots.sort(function (a, b) { return a.dayIndex - b.dayIndex; });
    return dots.length ? { days: TIMELINE_DAYS, dots: dots, field: field } : null;
  }

  function agingModel(rows, today) {
    var field = ageField(rows);
    var dated = field ? null : dateField(rows);
    if (!field && !dated) return null;
    var start = dayNumber(today);
    var counts = AGING_BUCKETS.map(function () { return 0; });
    var total = 0;
    rows.forEach(function (row) {
      var age = field ? toNumber(row[field]) : (dayNumber(row[dated]) === null || start === null ? null : start - dayNumber(row[dated]));
      if (age === null || age < 0) return;
      for (var i = 0; i < AGING_BUCKETS.length; i += 1) {
        if (age <= AGING_BUCKETS[i].max) { counts[i] += 1; total += 1; break; }
      }
    });
    if (!total) return null;
    var max = Math.max.apply(null, counts);
    return {
      total: total,
      buckets: AGING_BUCKETS.map(function (bucket, i) {
        return { label: bucket.label, count: counts[i], pct: max ? round1((counts[i] / max) * 100) : 0 };
      }),
    };
  }

  /** { visual, model, sort? }: the visual a rows-based card can draw, or its fallback. */
  function chooseRowsVisual(visual, rows, fallback, today) {
    var list = Array.isArray(rows) ? rows : [];
    var other = fallback && VOCABULARY.indexOf(fallback) !== -1 ? fallback : 'worklist';
    if (visual === 'timeline') {
      var field = dateField(list);
      var timeline = field ? timelineModel(list, field, today) : null;
      return timeline ? { visual: 'timeline', model: timeline } : { visual: other, model: null };
    }
    if (visual === 'aging') {
      var aging = agingModel(list, today);
      return aging ? { visual: 'aging', model: aging } : { visual: other, model: null, sort: 'oldest_first' };
    }
    return { visual: visual, model: null };
  }

  // A value at a dotted path ('label', 'values.2', 'metadata.total').
  function fieldValue(source, field) {
    return String(field).split('.').reduce(function (node, part) {
      return node === null || node === undefined ? null : node[part];
    }, source);
  }

  var TONES = { good: true, bad: true, muted: true, warning: true };
  var ROW_KINDS = { total: true, child: true, muted: true, note: true };

  function toneOf(value) {
    return TONES[value] ? value : '';
  }

  /**
   * The tone a signed number gets: 'change' reads up as good, 'change_inverse'
   * reads up as bad (a cost or a debt going up). Zero, empty or no mode: ''.
   */
  function signTone(value, mode) {
    var n = toNumber(value);
    if (n === null || n === 0 || (mode !== 'change' && mode !== 'change_inverse')) return '';
    return (n > 0) === (mode === 'change') ? 'good' : 'bad';
  }

  // A row's own change_tone: 'inverse' flips the column's mode, 'none' drops it.
  function rowToneMode(mode, rowTone) {
    if (rowTone === 'none') return '';
    if (rowTone === 'inverse') return mode === 'change' ? 'change_inverse' : (mode === 'change_inverse' ? 'change' : mode);
    return mode;
  }

  function cellTone(row, kind, column, value) {
    // tone_field names the row's tone, or a status the tone_map turns into one.
    if (column.tone_field) {
      var named = fieldValue(row, column.tone_field);
      var mapped = column.tone_map && named !== null && named !== undefined ? column.tone_map[String(named)] : null;
      return toneOf(mapped || named);
    }
    if (column.tone_map && value !== null && value !== undefined) return toneOf(column.tone_map[String(value)]);
    // Total rows stay plain, as a statement's totals do; a row that opts out
    // (change_tone 'none') and a zero change read muted.
    if (!column.tone || kind === 'total') return '';
    var mode = rowToneMode(column.tone, row && row.change_tone);
    var n = toNumber(value);
    if (n === null) return '';
    return !mode || n === 0 ? 'muted' : signTone(n, mode);
  }

  /**
   * A declared table: the server's rows in its order, one cell per declared
   * column ({ field, label, format, tone?, tone_map?, tone_field?,
   * label_field? }). A row's row_kind (total, child, muted, note) styles it;
   * a note row spans the table with its text. label_field takes a header
   * from the metric result (a date). Null with no rows or no columns, so the
   * card falls back to a list.
   */
  function tableModel(rows, columns, result) {
    if (!Array.isArray(rows) || !rows.length || !Array.isArray(columns) || !columns.length) return null;
    return {
      columns: columns.map(function (column) {
        var fromResult = column.label_field && result ? fieldValue(result, column.label_field) : null;
        return {
          label: fromResult !== null && fromResult !== undefined && fromResult !== '' ? String(fromResult) : (column.label || ''),
          format: column.format || 'text',
          numeric: (column.format || 'text') !== 'text',
        };
      }),
      rows: rows.map(function (row) {
        var kind = row && ROW_KINDS[row.row_kind] ? row.row_kind : '';
        var key = row && row.key !== null && row.key !== undefined ? String(row.key) : null;
        if (kind === 'note') return { key: key, kind: kind, text: row.text ? String(row.text) : '', cells: [] };
        return {
          key: key,
          kind: kind,
          cells: columns.map(function (column) {
            var value = fieldValue(row, column.field);
            value = value === undefined ? null : value;
            // A change column reads signed (+8.4%).
            return { value: value, format: column.format || 'text', tone: cellTone(row, kind, column, value), signed: !!column.tone };
          }),
        };
      }),
    };
  }

  /** Text parts with tones ([{ text, tone }]); empty parts dropped. */
  function partsModel(list) {
    return (Array.isArray(list) ? list : []).filter(function (part) {
      return part && part.text !== null && part.text !== undefined && String(part.text) !== '';
    }).map(function (part) {
      return { text: String(part.text), tone: toneOf(part.tone) };
    });
  }

  /** metadata.note: { parts, footnote } for "What this means", or null. */
  function noteModel(note) {
    if (!note || typeof note !== 'object') return null;
    var parts = partsModel(note.parts);
    var footnote = note.footnote ? String(note.footnote) : '';
    return parts.length || footnote ? { parts: parts, footnote: footnote } : null;
  }

  /**
   * A change line: direction, signed text ("+3.3%", "-10.3 pts") and tone.
   * toneMode: '' (up is good), 'inverse' (up is bad) or 'none' (muted).
   */
  function changeModel(value, kind, toneMode) {
    var n = toNumber(value);
    if (n === null) return null;
    var shown = round1(n);
    var direction = shown > 0 ? 'up' : (shown < 0 ? 'down' : 'flat');
    var text = (shown > 0 ? '+' : (shown < 0 ? '-' : '')) + Math.abs(shown).toFixed(1) + (kind === 'points' ? ' pts' : '%');
    var tone = toneMode === 'none' ? 'muted' : signTone(shown, toneMode === 'inverse' ? 'change_inverse' : 'change');
    return { direction: direction, text: text, tone: tone };
  }

  /** A bar toward a target with a marker (today's pace): pct of the target, clamped. */
  function progressModel(value, target, marker) {
    var v = toNumber(value);
    var t = toNumber(target);
    if (v === null || t === null || t <= 0) return null;
    var m = toNumber(marker);
    return { fillPct: round1(clamp((v / t) * 100, 0, 100)), markerPct: m === null ? null : round1(clamp((m / t) * 100, 0, 100)) };
  }

  // A step of 1, 2, 2.5 or 5 times a power of ten: about `count` steps.
  function niceStep(range, count) {
    var raw = range / (count || 4);
    var power = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var steps = [1, 2, 2.5, 5, 10];
    for (var k = 0; k < steps.length; k += 1) {
      if (steps[k] * power >= raw - 1e-9) return steps[k] * power;
    }
    return 10 * power;
  }

  /** An axis from min to max that always holds 0: { min, max, ticks }. */
  function niceAxis(low, high) {
    var lo = Math.min(0, toNumber(low) || 0);
    var hi = Math.max(0, toNumber(high) || 0);
    if (hi === lo) return { min: 0, max: 1, ticks: [0] };
    var step = niceStep(hi - lo, 4);
    var min = Math.floor(lo / step + 1e-9) * step;
    var max = Math.ceil(hi / step - 1e-9) * step;
    var ticks = [];
    for (var v = min; v <= max + step / 1000; v += step) ticks.push(Math.round(v * 1000) / 1000);
    return { min: min, max: max, ticks: ticks };
  }

  // Where a value sits on an axis: 0 at the bottom, 100 at the top.
  function axisPct(axis, value) {
    var n = toNumber(value);
    if (n === null) return null;
    return round1(((n - axis.min) / (axis.max - axis.min)) * 100);
  }

  function seriesList(series) {
    return (Array.isArray(series) ? series : []).filter(function (s) { return s && (s.field || s.key); });
  }

  // A series as the marks read it: label, order and an optional tone.
  function seriesOut(s, i) {
    var out = { label: s.label || s.key || '', index: i };
    if (s.key) out.key = s.key;
    if (TONES[s.tone]) out.tone = s.tone;
    return out;
  }

  /**
   * Paired columns: per row, one column per series (this period, the same
   * period last year), with label, sub_label and change_percent under it.
   */
  function pairedModel(rows, series) {
    var list = seriesList(series);
    if (!Array.isArray(rows) || !rows.length || !list.length) return null;
    var max = 0;
    var out = rows.map(function (row) {
      var values = list.map(function (s) { var n = toNumber(fieldValue(row, s.field)); if (n !== null && n > max) max = n; return n; });
      return { label: row.label ? String(row.label) : '', sub_label: row.sub_label ? String(row.sub_label) : '', values: values,
        change: changeModel(row.change_percent, 'percent', row.change_tone) };
    });
    var axis = niceAxis(0, max);
    out.forEach(function (row) { row.pcts = row.values.map(function (v) { return v === null ? 0 : axisPct(axis, v); }); });
    return { series: list.map(seriesOut), rows: out, axis: axis };
  }

  /** Grouped bars with a line on one axis; a negative line point is bad. */
  function comboModel(rows, bars, line) {
    var barList = seriesList(bars);
    if (!Array.isArray(rows) || !rows.length || !barList.length) return null;
    var lo = 0;
    var hi = 0;
    var take = function (n) { if (n !== null) { lo = Math.min(lo, n); hi = Math.max(hi, n); } return n; };
    var out = rows.map(function (row) {
      var lineValue = line && line.field ? take(toNumber(fieldValue(row, line.field))) : null;
      return { label: row.label ? String(row.label) : '', values: barList.map(function (s) { return take(toNumber(fieldValue(row, s.field))); }),
        line: lineValue, lineTone: lineValue !== null && lineValue < 0 ? 'bad' : '' };
    });
    var axis = niceAxis(lo, hi);
    return {
      series: barList.map(seriesOut),
      line: line && line.field ? { label: line.label || '' } : null,
      rows: out,
      axis: axis,
    };
  }

  /**
   * Stacked columns or bars: rows carry segments { key: n }; series name the
   * keys in order. Each row: its segments (only the positive ones), total,
   * pct of the largest total; the axis for columns.
   */
  function stackModel(rows, series) {
    var list = seriesList(series);
    if (!Array.isArray(rows) || !rows.length || !list.length) return null;
    var max = 0;
    var out = rows.map(function (row) {
      var segments = list.map(function (s, i) {
        var n = toNumber(row && row.segments ? row.segments[s.key] : null);
        return { key: s.key, label: s.label || s.key, index: i, value: n !== null && n > 0 ? n : 0 };
      });
      var total = segments.reduce(function (sum, seg) { return sum + seg.value; }, 0);
      if (total > max) max = total;
      return { label: row.label ? String(row.label) : '', sub_label: row.sub_label ? String(row.sub_label) : '', segments: segments, total: total };
    });
    var axis = niceAxis(0, max);
    out.forEach(function (row) {
      var at = 0;
      row.pctOfMax = max > 0 ? round1((row.total / max) * 100) : 0;
      row.segments.forEach(function (seg) {
        seg.start = at;
        seg.pct = round1((seg.value / axis.max) * 100);
        seg.share = row.total > 0 ? round1((seg.value / row.total) * 100) : 0;
        at = round1(at + seg.pct);
      });
    });
    return { series: list.map(seriesOut), rows: out, axis: axis, max: max };
  }

  /**
   * Forecast lines: rows in time order, projected rows marked. Each series
   * is drawn as runs: style solid (solid over actual rows, dashed over
   * projected ones, joined at the last actual point), line (solid
   * throughout), dashed, muted (dashed, gray). A null breaks a run.
   */
  var LINE_STYLES = { solid: true, line: true, dashed: true, muted: true };

  function forecastModel(rows, series) {
    var list = seriesList(series);
    if (!Array.isArray(rows) || !rows.length || !list.length) return null;
    var lo = 0;
    var hi = 0;
    var projected = rows.map(function (row) { return !!(row && row.projected); });
    var firstProjected = projected.indexOf(true);
    var out = list.map(function (s, index) {
      var style = LINE_STYLES[s.style] ? s.style : 'solid';
      var values = rows.map(function (row) {
        var n = toNumber(fieldValue(row, s.field));
        if (n !== null) { lo = Math.min(lo, n); hi = Math.max(hi, n); }
        return n;
      });
      var runs = [];
      var current = null;
      values.forEach(function (v, i) {
        var dashed = style === 'dashed' || style === 'muted' || (style === 'solid' && projected[i]);
        if (v === null) { current = null; return; }
        if (!current || current.dashed !== dashed) {
          var joinFrom = current ? current.points[current.points.length - 1] : null;
          current = { dashed: dashed, points: joinFrom ? [joinFrom] : [] };
          runs.push(current);
        }
        current.points.push({ i: i, v: v });
      });
      return Object.assign(seriesOut(s, index), { style: style, values: values, runs: runs });
    });
    return {
      labels: rows.map(function (row) { return row && row.label ? String(row.label) : ''; }),
      projected: projected,
      firstProjected: firstProjected,
      series: out,
      axis: niceAxis(lo, hi),
    };
  }

  /** Red flags (left) and levers (right). */
  function flagListModel(rows) {
    var pick = function (kind) {
      return (Array.isArray(rows) ? rows : []).filter(function (row) { return row && row.kind === kind; }).map(function (row) {
        return { title: row.title ? String(row.title) : '', text: row.text ? String(row.text) : '', value: toNumber(row.value),
          value_label: row.value_label ? String(row.value_label) : '',
          sources: Array.isArray(row.sources) ? row.sources.map(String) : [] };
      });
    };
    return { red: pick('red_flag'), levers: pick('lever') };
  }

  var CONTROL_KINDS = { segmented: true, slider: true, select: true };

  /**
   * Controls with their values: the picked value, else default_field in
   * the metric result, else default. Select options from options or
   * options_field ([{ value, label }] in the result).
   */
  function controlsModel(controls, result, picked) {
    var values = picked || {};
    return (Array.isArray(controls) ? controls : []).filter(function (c) { return c && c.param && CONTROL_KINDS[c.kind]; }).map(function (c) {
      var fromResult = c.default_field && result ? fieldValue(result, c.default_field) : null;
      var fallback = fromResult !== null && fromResult !== undefined ? fromResult : (c.default !== undefined ? c.default : null);
      var options = Array.isArray(c.options) ? c.options : (c.options_field && result ? fieldValue(result, c.options_field) : null);
      // A plain list of names reads as options whose value is the name.
      options = (Array.isArray(options) ? options : []).map(function (o) {
        return typeof o === 'string' || typeof o === 'number' ? { value: o, label: String(o) } : o;
      });
      var value = Object.prototype.hasOwnProperty.call(values, c.param) ? values[c.param] : fallback;
      if (c.kind === 'slider') {
        value = toNumber(value);
        fallback = toNumber(fallback);
      }
      return {
        param: String(c.param), kind: c.kind, label: c.label ? String(c.label) : '',
        options: options.filter(function (o) { return o && o.value !== undefined && o.value !== null; })
          .map(function (o) { return { value: String(o.value), label: o.label ? String(o.label) : String(o.value) }; }),
        min: toNumber(c.min), max: toNumber(c.max), step: toNumber(c.step) || 1,
        value: value === null || value === undefined ? null : value,
        defaultValue: fallback === undefined ? null : fallback,
        // unit 'percent' reads as the percent format.
        format: c.format ? String(c.format) : (c.unit === 'percent' ? 'percent' : 'number'),
        reset_label: c.reset_label ? String(c.reset_label) : '',
      };
    });
  }

  /**
   * The chapter's parameters after one control changes. A control with
   * presets_field (a scenario) drops the values its chosen preset sets, so the
   * backend's preset reads through default_field; a null value drops the param.
   */
  function nextParams(params, control, result, value) {
    var out = Object.assign({}, params || {});
    if (!control || !control.param) return out;
    var presets = control.presets_field && result ? fieldValue(result, control.presets_field) : null;
    var preset = presets && typeof presets === 'object' && value !== null ? presets[value] : null;
    if (preset && typeof preset === 'object') {
      Object.keys(preset).forEach(function (k) { delete out[k]; });
    }
    if (value === null || value === undefined) delete out[control.param];
    else out[control.param] = value;
    return out;
  }

  /** The parameters query value: the set params as a JSON object, keys sorted; '' when none. */
  function parametersQuery(params) {
    var keys = Object.keys(params || {}).filter(function (k) { return params[k] !== null && params[k] !== undefined && params[k] !== ''; }).sort();
    if (!keys.length) return '';
    var out = {};
    keys.forEach(function (k) { out[k] = params[k]; });
    return JSON.stringify(out);
  }

  // Short money: three significant digits ($836K, $1.25M, $9.5K, $50).
  function compactMoney(value, currency) {
    var n = toNumber(value);
    if (n === null) return '';
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD', notation: 'compact', maximumSignificantDigits: 3 }).format(n);
    } catch (_) {
      return String(n);
    }
  }

  // A card's share of a 12-column row.
  var WIDTH_SPANS = { full: 12, two_thirds: 8, half: 6, third: 4, quarter: 3, sixth: 2 };

  function widthSpan(width) {
    return WIDTH_SPANS[width] || 0;
  }

  function gaugeModel(value) {
    var n = toNumber(value);
    if (n === null) return null;
    var pct = round1(clamp(n, 0, 100));
    return { pct: pct, angle: round1(-90 + pct * 1.8) };
  }

  function donutModel(rows) {
    var parts = (rows || []).filter(function (row) { return toNumber(row.value) !== null && toNumber(row.value) > 0; });
    var total = parts.reduce(function (sum, row) { return sum + toNumber(row.value); }, 0);
    if (!(total > 0)) return null;
    var offset = 0;
    return {
      total: total,
      slices: parts.map(function (row) {
        var pct = round1((toNumber(row.value) / total) * 100);
        var slice = { label: row.label, value: toNumber(row.value), key: row.key || null, pct: pct, offset: round1(offset) };
        offset += pct;
        return slice;
      }),
    };
  }

  function rankedModel(rows) {
    var list = (rows || []).slice();
    var max = 0;
    list.forEach(function (row) { var n = toNumber(row.value); if (n !== null && n > max) max = n; });
    list.sort(function (a, b) {
      var av = a.waiting ? -Infinity : (toNumber(a.value) === null ? -Infinity : toNumber(a.value));
      var bv = b.waiting ? -Infinity : (toNumber(b.value) === null ? -Infinity : toNumber(b.value));
      return bv - av;
    });
    return list.map(function (row) {
      var n = toNumber(row.value);
      return Object.assign({}, row, { pct: !row.waiting && n !== null && n > 0 && max > 0 ? round1((n / max) * 100) : 0 });
    });
  }

  /**
   * The rows a card shows: zero and empty rows hidden (they stay in the
   * details), sorted by value unless the server already sorted them, the
   * top `limit`; hidden counts the rest. Waiting rows stay.
   */
  function topRows(rows, limit) {
    var shown = (rows || []).filter(function (row) {
      if (row.waiting) return true;
      var n = toNumber(row.value);
      return n !== null && n !== 0;
    });
    var sortedDesc = shown.every(function (row, i) {
      return i === 0 || row.waiting || shown[i - 1].waiting || toNumber(shown[i - 1].value) >= toNumber(row.value);
    });
    var ordered = sortedDesc ? shown : shown.slice().sort(function (a, b) {
      var av = a.waiting ? -Infinity : toNumber(a.value);
      var bv = b.waiting ? -Infinity : toNumber(b.value);
      return bv - av;
    });
    var cap = limit > 0 ? limit : 8;
    return { rows: ordered.slice(0, cap), hidden: Math.max(0, ordered.length - cap) };
  }

  function stackedModel(rows) {
    var model = donutModel(rows);
    if (!model) return null;
    return { total: model.total, parts: model.slices };
  }

  function bulletModel(actual, goal) {
    var a = toNumber(actual);
    var g = toNumber(goal);
    if (a === null || g === null || g <= 0) return null;
    var scale = Math.max(a, g);
    return { actualPct: round1((a / scale) * 100), goalPct: round1((g / scale) * 100), gap: round1(g - a), over: a >= g };
  }

  // The same generic row label as list cards (MetricCardView.rowLabel).
  function listLabel(row) {
    var view = (typeof window !== 'undefined' && window.MetricCardView)
      || (typeof require === 'function' ? require('./metric-card-view.js') : null);
    if (view && typeof view.rowLabel === 'function') return view.rowLabel(row, 0);
    var keys = ['service_label', 'label', 'name', 'title', 'service_key', 'key'];
    for (var i = 0; i < keys.length; i += 1) {
      if (row && row[keys[i]] !== null && row[keys[i]] !== undefined && row[keys[i]] !== '') return String(row[keys[i]]);
    }
    return '';
  }

  // Two lists side by side (new and closed by service offering), paired by
  // service_key when the rows carry it, otherwise by label.
  function pairKey(row) {
    return row && row.service_key ? 'key:' + row.service_key : 'label:' + listLabel(row);
  }

  function pairedSeries(first, second) {
    var rows = [];
    var at = {};
    (first || []).forEach(function (row) {
      at[pairKey(row)] = rows.length;
      rows.push({ label: listLabel(row), value: toNumber(row && row.value), second: null });
      if (row && row.partial === true) rows[rows.length - 1].partial = true;
    });
    (second || []).forEach(function (row) {
      var key = pairKey(row);
      if (at[key] === undefined) { at[key] = rows.length; rows.push({ label: listLabel(row), value: null, second: null }); }
      rows[at[key]].second = toNumber(row && row.value);
      // A bucket the picked dates cut short on either side is partial.
      if (row && row.partial === true) rows[at[key]].partial = true;
    });
    return rows;
  }

  function compareModel(first, second) {
    var a = toNumber(first);
    var b = toNumber(second);
    return { ratioPct: a !== null && a > 0 && b !== null ? round1(clamp((b / a) * 100, 0, 100)) : null };
  }

  function sortRows(rows, sort) {
    var list = (rows || []).slice();
    if (sort !== 'oldest_first' && sort !== 'oldest_due_first') return list;
    var field = dateField(list);
    if (!field) return list;
    return list.map(function (row, i) { return { row: row, i: i, day: dayNumber(row[field]) }; })
      .sort(function (x, y) {
        if (x.day === null && y.day === null) return x.i - y.i;
        if (x.day === null) return 1;
        if (y.day === null) return -1;
        return x.day - y.day || x.i - y.i;
      })
      .map(function (entry) { return entry.row; });
  }

  function initials(label) {
    var words = String(label || '').trim().split(' ').filter(Boolean);
    if (!words.length) return '';
    if (words.length === 1) return words[0].charAt(0).toUpperCase();
    return (words[0].charAt(0) + words[words.length - 1].charAt(0)).toUpperCase();
  }

  // Visual options that name more metrics; the card request asks for them too.
  function extraKeys(raw) {
    var keys = [];
    ['detail', 'chips', 'metric_keys_override', 'headline_keys'].forEach(function (field) {
      if (raw && Array.isArray(raw[field])) keys = keys.concat(raw[field]);
    });
    ['centre_key', 'badge_key'].forEach(function (field) {
      if (raw && raw[field]) keys.push(raw[field]);
    });
    return keys.filter(Boolean).map(String);
  }

  // Drop the words every label starts or ends with ("Upcoming ... Meetings"),
  // so the bars of one card read apart. Never leaves a label empty.
  function shortLabels(labels) {
    var list = (labels || []).map(function (label) { return String(label || '').split(' ').filter(Boolean); });
    if (list.length < 2) return (labels || []).map(String);
    var shortest = Math.min.apply(null, list.map(function (words) { return words.length; }));
    var lead = 0;
    while (lead < shortest - 1 && list.every(function (words) { return words[lead].toLowerCase() === list[0][lead].toLowerCase(); })) lead += 1;
    var tail = 0;
    while (tail < shortest - 1 - lead && list.every(function (words) {
      return words[words.length - 1 - tail].toLowerCase() === list[0][list[0].length - 1 - tail].toLowerCase();
    })) tail += 1;
    return list.map(function (words, i) {
      var kept = words.slice(lead, words.length - tail);
      return kept.length ? kept.join(' ') : String(labels[i]);
    });
  }

  return {
    topRows: topRows,
    shortLabels: shortLabels,
    VOCABULARY: VOCABULARY,
    visualFor: visualFor,
    dateField: dateField,
    ageField: ageField,
    chooseRowsVisual: chooseRowsVisual,
    gaugeModel: gaugeModel,
    donutModel: donutModel,
    rankedModel: rankedModel,
    stackedModel: stackedModel,
    bulletModel: bulletModel,
    pairedSeries: pairedSeries,
    compareModel: compareModel,
    sortRows: sortRows,
    initials: initials,
    extraKeys: extraKeys,
    fieldValue: fieldValue,
    tableModel: tableModel,
    signTone: signTone,
    partsModel: partsModel,
    noteModel: noteModel,
    nextParams: nextParams,
    changeModel: changeModel,
    progressModel: progressModel,
    niceAxis: niceAxis,
    axisPct: axisPct,
    pairedModel: pairedModel,
    comboModel: comboModel,
    stackModel: stackModel,
    forecastModel: forecastModel,
    flagListModel: flagListModel,
    controlsModel: controlsModel,
    parametersQuery: parametersQuery,
    compactMoney: compactMoney,
    widthSpan: widthSpan,
  };
});
