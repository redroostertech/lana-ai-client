/**
 * Declared dashboard cards (pure, no DOM).
 *
 * A saved dashboard can list its cards in layout.cards (the approved trim
 * spec): an ordered list of { id, kind, title?, metric_key | metric_keys,
 * variants?, chart?, note? }. This module turns that into what the page
 * draws: full metric keys, the card each key's data comes from, whether a
 * card or one of its metrics is waiting, sizes by kind, the variant in view,
 * group and funnel rows, and where a goal ring comes from. Without
 * layout.cards the page keeps drawing layout.metric_keys as before.
 *
 * Keyed by shape and kind, never by a particular metric. No regex.
 */
(function (root, factory) {
  var view = (root && root.MetricCardView)
    || (typeof require === 'function' ? require('./metric-card-view.js') : null);
  var api = factory(view);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.DashboardCards = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (MetricCardView) {
  'use strict';

  var PREFIX = 'legal_firm.';
  var SIZES = {
    headline: { role: 'hero', span: 2 },
    number: { role: 'kpi', span: 1 },
    goal: { role: 'kpi', span: 1 },
    pair: { role: 'wide', span: 2 },
    breakdown: { role: 'chart', span: 2 },
    group: { role: 'chart', span: 2 },
    worklist: { role: 'chart', span: 2 },
    // Points at another report ("See the report").
    link: { role: 'kpi', span: 1 },
  };

  // The spec writes keys without the legal_firm. prefix ("finance.cash");
  // real keys have it. A two-part key gets the prefix; anything else is kept.
  function normalizeKey(key) {
    var text = key === null || key === undefined ? '' : String(key).trim();
    if (!text) return '';
    return text.split('.').length === 2 ? PREFIX + text : text;
  }

  function uniqueKeys(list) {
    var seen = {};
    var out = [];
    list.forEach(function (key) {
      var full = normalizeKey(key);
      if (full && !seen[full]) { seen[full] = true; out.push(full); }
    });
    return out;
  }

  function normalizeCard(raw) {
    if (!raw || typeof raw !== 'object' || !SIZES[raw.kind]) return null;
    var keys = uniqueKeys(Array.isArray(raw.metric_keys) ? raw.metric_keys : [raw.metric_key]);
    if (!keys.length) return null;
    var variants = (Array.isArray(raw.variants) ? raw.variants : []).map(function (variant) {
      return variant && { label: String(variant.label || ''), key: normalizeKey(variant.metric_key) };
    }).filter(function (variant) { return variant && variant.key; });
    return {
      id: String(raw.id || keys[0]),
      kind: raw.kind,
      title: raw.title ? String(raw.title) : '',
      keys: keys,
      variants: variants,
      chart: raw.chart === 'funnel' ? 'funnel' : 'bars',
      note: raw.note ? String(raw.note) : '',
      visual: raw.visual ? String(raw.visual) : '',
      chapter: raw.chapter ? String(raw.chapter) : '',
      // Saved cards keep their options in visual_options; the spec wrote
      // them on the card itself. Both read the same.
      options: Object.assign(cardOptions(Object.assign({}, raw, raw.visual_options && typeof raw.visual_options === 'object' ? raw.visual_options : {})), {
        // Only visual_options.note is shown; the spec's card note is internal.
        note: raw.visual_options && raw.visual_options.note ? String(raw.visual_options.note) : '',
        // A card the layout marks full width spans every masonry column.
        full_width: raw.full_width === true || raw.width === 'full'
          || !!(raw.visual_options && (raw.visual_options.full_width === true || raw.visual_options.width === 'full')),
      }),
    };
  }

  // Visual options (card-visuals.js): keys come back in full, accents only
  // from the status tokens, everything else as plain values.
  var ACCENTS = { danger: true, warning: true, success: true };

  function keyList(value) {
    return Array.isArray(value) ? uniqueKeys(value) : [];
  }

  function cardOptions(raw) {
    return {
      detail: keyList(raw.detail),
      chips: keyList(raw.chips),
      metric_keys_override: keyList(raw.metric_keys_override),
      headline_keys: keyList(raw.headline_keys),
      centre_key: raw.centre_key ? normalizeKey(raw.centre_key) : '',
      badge_key: raw.badge_key ? normalizeKey(raw.badge_key) : '',
      series_labels: Array.isArray(raw.series_labels) ? raw.series_labels.map(String) : [],
      // Declared series fields (for example held, no_show, cancelled).
      series: Array.isArray(raw.series) ? raw.series.map(String) : [],
      // A dotted path on the card to the rows to draw (metadata.by_person),
      // what they group by, and a row field to rank by with its format.
      rows: raw.rows ? String(raw.rows) : '',
      group_by: raw.group_by ? String(raw.group_by) : '',
      value_key: raw.value_key ? String(raw.value_key) : '',
      value_format: raw.value_format ? String(raw.value_format) : '',
      // A chart's number format (currency, number, percentage).
      format: raw.format ? String(raw.format) : '',
      accent: ACCENTS[raw.accent] ? raw.accent : null,
      sort: raw.sort ? String(raw.sort) : '',
      unit: raw.unit ? String(raw.unit) : '',
      relation: raw.relation ? String(raw.relation) : '',
      ratio_bar: raw.ratio_bar === true,
      benchmark: raw.benchmark ? String(raw.benchmark) : '',
      fallback: raw.fallback ? String(raw.fallback) : '',
      inner: raw.inner ? String(raw.inner) : '',
      initials: raw.initials === true,
      style: raw.style ? String(raw.style) : '',
      sparkline: raw.sparkline === true,
      // A link card's report: { slug } or { dashboard_id }, else null.
      target: targetOption(raw.target),
      // A table card's columns, and the numbers shown above the table:
      // [{ field, label, format }], field a dotted path on a row (or on the
      // metric for summary: metadata.total).
      columns: fieldList(raw.columns),
      summary: fieldList(raw.summary),
      // A table body taller than this (px) scrolls.
      max_height: positiveNumber(raw.max_height),
      // stat_grid: the stats, how many per row, and an optional progress bar.
      stats: statList(raw.stats),
      stat_columns: positiveNumber(typeof raw.columns === 'number' ? raw.columns : null),
      progress: raw.progress && typeof raw.progress === 'object' && raw.progress.value_field && raw.progress.target_field
        ? { value_field: String(raw.progress.value_field), target_field: String(raw.progress.target_field), marker_field: raw.progress.marker_field ? String(raw.progress.marker_field) : '' }
        : null,
      // progress_after: how many stats come before the progress bar.
      progress_after: positiveNumber(raw.progress_after),
      // Chart series: [{ field | key, label, style? }], or series_field (a
      // dotted path to them in the result); bars and line (combo_chart).
      chart_series: plainList(raw.series),
      series_field: raw.series_field ? String(raw.series_field) : '',
      // The card title read from the result (metadata.title), the paired
      // change label and the forecast region label.
      title_field: raw.title_field ? String(raw.title_field) : '',
      change_label: raw.change_label ? String(raw.change_label) : '',
      projected_label: raw.projected_label ? String(raw.projected_label) : '',
      lever_value_suffix: raw.lever_value_suffix ? String(raw.lever_value_suffix) : '',
      bars: plainList(raw.bars),
      line: raw.line && typeof raw.line === 'object' && raw.line.field ? { field: String(raw.line.field), label: raw.line.label ? String(raw.line.label) : '' } : null,
      // Controls re-ask the backend with parameters; goal inputs save goals.
      controls: plainList(raw.controls),
      inputs: plainList(raw.inputs),
      save_label: raw.save_label ? String(raw.save_label) : '',
      // A second table under the chart ({ rows_field, columns }).
      extra_table: raw.extra_table && typeof raw.extra_table === 'object' && raw.extra_table.rows_field
        ? { rows_field: String(raw.extra_table.rows_field), columns: fieldList(raw.extra_table.columns) } : null,
      // The card's share of its row (full, two_thirds, half, third, quarter, sixth).
      width: raw.width ? String(raw.width) : '',
      frame: raw.frame === 'none' ? 'none' : '',
      // header 'none': a card with no title row (a lone stat in a row of them).
      header: raw.header === 'none' ? 'none' : '',
      pill: raw.pill ? String(raw.pill) : '',
      subtitle: raw.subtitle ? String(raw.subtitle) : '',
    };
  }

  var FIELD_FORMATS = { text: true, currency: true, currency_compact: true, signed_currency: true, percentage: true, number: true, days: true };
  // Other names for a format (currency_short reads as currency_compact).
  var FORMAT_ALIASES = { currency_short: 'currency_compact' };

  function fieldFormat(format, fallback) {
    var name = FORMAT_ALIASES[format] || format;
    return FIELD_FORMATS[name] ? name : fallback;
  }
  var COLUMN_TONES = { change: true, change_inverse: true };

  function positiveNumber(value) {
    var n = Number(value);
    return value !== null && value !== undefined && value !== '' && isFinite(n) && n > 0 ? n : null;
  }

  // Plain objects only; the visuals read the fields they know.
  function plainList(value) {
    return Array.isArray(value) ? value.filter(function (item) { return item && typeof item === 'object'; }) : [];
  }

  function fieldList(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(function (item) { return item && typeof item === 'object' && item.field; }).map(function (item) {
      var out = { field: String(item.field), label: item.label ? String(item.label) : '', format: fieldFormat(item.format, 'text') };
      if (COLUMN_TONES[item.tone]) out.tone = item.tone;
      if (item.tone_map && typeof item.tone_map === 'object') out.tone_map = item.tone_map;
      if (item.tone_field) out.tone_field = String(item.tone_field);
      if (item.label_field) out.label_field = String(item.label_field);
      return out;
    });
  }

  var CHANGE_FORMATS = { percent: true, points: true };

  // stat_grid stats: { metric_key?, field, label, format, caption?, caption_field?,
  // caption_parts_field?, change_field?, change_format, change_label?, change_tone?,
  // tone_field?, tone?, value_suffix?, span? }.
  function statList(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(function (item) { return item && typeof item === 'object' && item.field; }).map(function (item) {
      var text = function (key) { return item[key] ? String(item[key]) : ''; };
      return {
        metric_key: item.metric_key ? normalizeKey(item.metric_key) : '',
        field: String(item.field), label: text('label'), format: fieldFormat(item.format, 'number'),
        // value_field: { parts } shown in place of the formatted value; label_suffix_field
        // adds to the label; change_label_field names the change's comparison.
        value_field: text('value_field'), label_suffix_field: text('label_suffix_field'), change_label_field: text('change_label_field'),
        caption: text('caption'), caption_field: text('caption_field'), caption_parts_field: text('caption_parts_field'),
        change_field: text('change_field'), change_format: CHANGE_FORMATS[item.change_format] ? item.change_format : 'percent',
        change_label: text('change_label'), change_tone: item.change_tone === 'inverse' || item.change_tone === 'none' ? item.change_tone : '',
        tone_field: text('tone_field'), tone: text('tone'), value_suffix: text('value_suffix'),
        span: item.span === 2 ? 2 : 1,
      };
    });
  }

  function targetOption(value) {
    if (!value || typeof value !== 'object') return null;
    var slug = value.slug ? String(value.slug) : '';
    var dashboardId = value.dashboard_id ? String(value.dashboard_id) : '';
    return slug || dashboardId ? { slug: slug, dashboard_id: dashboardId } : null;
  }

  /** { mode: 'cards', cards } when layout.cards declares any usable card, else { mode: 'keys', cards: [] }. */
  // layout.chapters = [{ id, title, intro }]: the dashboard's own chapters,
  // in order. Entries without an id are dropped.
  function normalizeChapters(list) {
    var seen = {};
    return (Array.isArray(list) ? list : []).filter(function (c) {
      if (!c || typeof c !== 'object' || !c.id || seen[c.id]) return false;
      seen[c.id] = true;
      return true;
    }).map(function (c) {
      // An explicit empty title draws no heading (a panel before chapter 1).
      var title = c.title === '' ? '' : (c.title ? String(c.title) : chapterLabel(String(c.id)));
      return {
        id: String(c.id), title: title, intro: c.intro ? String(c.intro) : '',
        owner_only: c.visibility === 'owner',
        details: termList(c.details),
        details_title: c.details_title ? String(c.details_title) : 'Details',
        list: (Array.isArray(c.list) ? c.list : []).filter(function (item) { return item && (item.lead || item.text); })
          .map(function (item) { return { lead: item.lead ? String(item.lead) : '', text: item.text ? String(item.text) : '' }; }),
      };
    });
  }

  // [{ term, text }] for a collapsible list of definitions.
  function termList(list) {
    return (Array.isArray(list) ? list : []).filter(function (item) { return item && (item.term || item.text); })
      .map(function (item) { return { term: item.term ? String(item.term) : '', text: item.text ? String(item.text) : '' }; });
  }

  /**
   * The page head a layout declares: headline_metric (its metadata.note.parts
   * is the sentence), legend [{ source, text }] and definitions [{ term, text }].
   */
  function pageHead(layout) {
    var l = layout && typeof layout === 'object' ? layout : {};
    return {
      headline_metric: l.headline_metric ? normalizeKey(l.headline_metric) : '',
      legend: (Array.isArray(l.legend) ? l.legend : []).filter(function (item) { return item && item.source; })
        .map(function (item) { return { source: String(item.source), text: item.text ? String(item.text) : '' }; }),
      definitions: termList(l.definitions),
      definitions_title: l.definitions_title ? String(l.definitions_title) : 'Definitions and data notes',
    };
  }

  function normalizeLayout(layout) {
    var cards = layout && Array.isArray(layout.cards) ? layout.cards.map(normalizeCard).filter(Boolean) : [];
    var chapters = normalizeChapters(layout && layout.chapters);
    return cards.length ? { mode: 'cards', cards: cards, chapters: chapters, head: pageHead(layout), report: isReport(layout, cards) } : { mode: 'keys', cards: [] };
  }

  // A report: layout.style 'report', or cards that declare their share of a
  // row (widths only mean something in report rows).
  function isReport(layout, cards) {
    if (layout && layout.style === 'report') return true;
    return cards.some(function (card) { return !!card.options.width; });
  }

  /** The flat union of keys the card request sends. */
  function requestKeys(layout) {
    var keys = layout && Array.isArray(layout.metric_keys) ? layout.metric_keys.slice() : [];
    var head = pageHead(layout);
    if (head.headline_metric) keys.push(head.headline_metric);
    normalizeLayout(layout).cards.forEach(function (card) {
      // (options already include visual_options)
      var o = card.options;
      keys = keys.concat(card.keys, card.variants.map(function (variant) { return variant.key; }),
        o.stats.map(function (stat) { return stat.metric_key; }).filter(Boolean),
        o.inputs.map(function (input) { return input.metric_key; }).filter(Boolean),
        o.detail, o.chips, o.metric_keys_override, o.headline_keys, o.centre_key ? [o.centre_key] : [], o.badge_key ? [o.badge_key] : []);
    });
    return uniqueKeys(keys);
  }

  /** Every key the cards of one chapter read (the controls re-ask for these). */
  function chapterKeys(cards, chapterId) {
    var keys = [];
    (cards || []).forEach(function (card) {
      if (card.chapter !== chapterId) return;
      keys = keys.concat(card.keys, card.options.stats.map(function (stat) { return stat.metric_key; }).filter(Boolean), card.options.detail);
    });
    return uniqueKeys(keys);
  }

  function lastPart(key) {
    var parts = String(key || '').split('.');
    return parts[parts.length - 1];
  }

  function indexMetrics(metrics) {
    var byKey = {};
    var byShort = {};
    (Array.isArray(metrics) ? metrics : []).forEach(function (metric) {
      var key = metric && (metric.metric_key || metric.key);
      if (!key) return;
      byKey[key] = metric;
      if (!byShort[lastPart(key)]) byShort[lastPart(key)] = metric;
    });
    return { byKey: byKey, byShort: byShort };
  }

  // By full key, or by the last part, the way older saved layouts matched.
  function metricFor(index, key) {
    if (!index || !key) return null;
    return index.byKey[key] || index.byShort[lastPart(key)] || null;
  }

  // Waiting: not in the response, or any state other than ok (setup, a goal,
  // a data source to connect, or a failure).
  // Not ok, or ok with a null value (nothing recorded for these dates).
  function isWaiting(metric) {
    if (!metric) return true;
    if (metric.data_state === 'ok' && Object.prototype.hasOwnProperty.call(metric, 'value') && metric.value === null) return true;
    return !!metric.data_state && metric.data_state !== 'ok';
  }

  function sizeFor(kind) {
    var size = SIZES[kind] || SIZES.number;
    return { role: size.role, span: size.span };
  }

  /** The variant in view: { index, key }. index -1 when the card has none. */
  function activeVariant(card, picked) {
    var variants = card && card.variants ? card.variants : [];
    if (!variants.length) return { index: -1, key: card.keys[0] };
    if (picked >= 0 && picked < variants.length) return { index: picked, key: variants[picked].key };
    for (var i = 0; i < variants.length; i += 1) {
      if (variants[i].key === card.keys[0]) return { index: i, key: variants[i].key };
    }
    return { index: 0, key: variants[0].key };
  }

  function toNumber(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  /**
   * One row per metric of a group card: { key, label, value, waiting, pct,
   * conversionPct }. pct is against the largest value; conversionPct (funnel
   * only) is this step against the step before it.
   */
  function groupRows(card, index) {
    var rows = card.keys.map(function (key) {
      var metric = metricFor(index, key);
      var waiting = isWaiting(metric);
      return {
        key: key,
        metric: metric,
        label: (metric && (metric.title || metric.name)) || lastPart(key).split('_').join(' '),
        value: waiting ? null : toNumber(metric.value),
        waiting: waiting,
      };
    });
    var max = 0;
    rows.forEach(function (row) { if (row.value !== null && row.value > max) max = row.value; });
    return rows.map(function (row, i) {
      var before = i > 0 ? rows[i - 1].value : null;
      var conversion = card.chart === 'funnel' && i > 0 && before !== null && before > 0 && row.value !== null
        ? round1((row.value / before) * 100) : null;
      return {
        key: row.key,
        metric: row.metric,
        label: row.label,
        value: row.value,
        waiting: row.waiting,
        pct: row.value !== null && row.value > 0 && max > 0 ? round1((row.value / max) * 100) : 0,
        conversionPct: conversion,
      };
    });
  }

  /** Each declared card with its metrics: { def, metrics: [{ key, metric, waiting }], state: ok | mixed | waiting }. */
  function resolveCards(cards, index) {
    return (cards || []).map(function (def) {
      var metrics = def.keys.map(function (key) {
        var metric = metricFor(index, key);
        return { key: key, metric: metric, waiting: isWaiting(metric) };
      });
      var waitingCount = metrics.filter(function (m) { return m.waiting; }).length;
      return {
        def: def,
        metrics: metrics,
        state: waitingCount === 0 ? 'ok' : (waitingCount === metrics.length ? 'waiting' : 'mixed'),
      };
    });
  }

  /** Cards to draw ({ resolved, role, span }) in declared order, and the waiting ones for the strip. */
  var CHAPTER_MIN_CARDS = 6;
  var STAYS_WHEN_WAITING = { goal_inputs: true, controls: true };
  var CHAPTER_LABELS = { now: 'Now', attention: 'Needs attention', coming_up: 'Coming up', wrapping_up: 'Wrapping up', pace: 'Pace' };

  function chapterLabel(chapter) {
    if (CHAPTER_LABELS[chapter]) return CHAPTER_LABELS[chapter];
    var words = String(chapter || '').split('_').join(' ').trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
  }

  /**
   * chapters (optional, from layout.chapters): sections follow that order
   * with each chapter's title and intro, whatever the card count; a card in
   * no declared chapter goes in a last section without a label; empty
   * chapters are hidden. Without chapters, the fixed chapters as before.
   */
  function planDeclared(resolved, chapters) {
    var items = [];
    var waiting = [];
    (resolved || []).forEach(function (entry) {
      // A waiting headline stays in place as a calm hero; other waiting
      // cards go to the strip.
      // Inputs and controls stay too: they are how a waiting number gets its goal.
      if (entry.state === 'waiting' && entry.def.kind !== 'headline' && !STAYS_WHEN_WAITING[entry.def.visual]) { waiting.push(entry); return; }
      var size = sizeFor(entry.def.kind);
      items.push({ resolved: entry, role: size.role, span: size.span });
    });
    // Chapters (card.chapter): a label row before each chapter's first card,
    // only when the dashboard has 6 or more cards and some card names one.
    // A chapter whose cards are all waiting has nothing here, so it is skipped.
    var declaredChapters = Array.isArray(chapters) ? chapters.filter(function (c) { return c && c.id; }) : [];
    var chaptered = declaredChapters.length > 0
      || ((resolved || []).length >= CHAPTER_MIN_CARDS && items.some(function (item) { return item.resolved.def.chapter; }));
    var sections = [];
    if (declaredChapters.length) {
      var byId = {};
      declaredChapters.forEach(function (c) {
        byId[c.id] = { chapter: c.id, label: c.title === '' ? '' : (c.title || chapterLabel(c.id)), intro: c.intro || '', items: [],
          owner_only: !!c.owner_only, details: c.details || [], details_title: c.details_title || '', list: c.list || [] };
      });
      var rest = { chapter: '', label: '', intro: '', items: [] };
      items.forEach(function (item) { (byId[item.resolved.def.chapter] || rest).items.push(item); });
      // A chapter with only text (a list or details) still shows.
      declaredChapters.forEach(function (c) {
        var section = byId[c.id];
        if (section.items.length || section.list.length || section.details.length) sections.push(section);
      });
      if (rest.items.length) sections.push(rest);
    } else if (chaptered) {
      var at = {};
      items.forEach(function (item) {
        var chapter = item.resolved.def.chapter || '';
        if (at[chapter] === undefined) {
          at[chapter] = sections.length;
          sections.push({ chapter: chapter, label: chapter ? chapterLabel(chapter) : '', intro: '', items: [] });
        }
        sections[at[chapter]].items.push(item);
      });
    } else {
      sections.push({ chapter: '', label: '', items: items });
    }
    // The hero takes two of four columns: the next compact cards of its
    // chapter (span 1, up to two) move up beside it so its row stays short.
    var first = sections[0];
    if (first && first.items.length && first.items[0].role === 'hero') {
      var beside = [];
      for (var i = 1; i < first.items.length && beside.length < 2; i += 1) {
        if (first.items[i].span === 1) beside.push(first.items[i]);
      }
      if (beside.length) {
        first.items = [first.items[0]].concat(beside, first.items.slice(1).filter(function (item) { return beside.indexOf(item) === -1; }));
      }
    }
    items = [];
    sections.forEach(function (section) { items = items.concat(section.items); });
    if (!chaptered) sections[0].items = items;
    return { items: items, waiting: waiting, sections: sections };
  }

  /** For older layouts: stand-alone waiting cards go to the strip. */
  function splitWaiting(metrics) {
    var shown = [];
    var waiting = [];
    (metrics || []).forEach(function (metric) { (isWaiting(metric) ? waiting : shown).push(metric); });
    return { shown: shown, waiting: waiting };
  }

  /**
   * Where a goal card's ring comes from: { source, progress, details } or null.
   * card.goal first (the goals service); otherwise metadata that carries
   * attainmentPercent (with target and gap as detail lines).
   */
  function goalFor(metric) {
    if (!metric || isWaiting(metric)) return null;
    if (metric.goal && typeof metric.goal === 'object') {
      return { source: 'goal', progress: MetricCardView.goalProgress(metric.goal), details: [] };
    }
    var meta = metric.metadata && typeof metric.metadata === 'object' ? metric.metadata : null;
    var attainment = meta ? toNumber(meta.attainmentPercent) : null;
    if (attainment === null) return null;
    var met = attainment >= 100;
    var target = toNumber(meta.target);
    var gap = toNumber(meta.revenueGap !== undefined ? meta.revenueGap : meta.gap);
    var details = [];
    if (target !== null) details.push({ label: 'Target', value: target });
    if (gap !== null) details.push({ label: 'Gap to target', value: gap });
    return {
      source: 'metadata',
      progress: {
        available: true,
        fillPct: round1(Math.min(100, Math.max(0, attainment))),
        attainmentLabel: Math.round(attainment) + '%',
        band: met ? 'green' : 'neutral',
        statusLabel: met ? 'Target met' : 'Toward the target',
        target: target,
        paceMarkerPct: null,
        paceStatus: null,
        paceLabel: null,
        met: met,
      },
      details: details,
    };
  }

  // Worklist table columns: readable fields only (no ids or access flags),
  // columns with at least one value, at most four.
  function isHiddenColumn(key) {
    var k = String(key).toLowerCase();
    return k === 'id' || k === 'request_access' || k.slice(-4) === '_key' || k.slice(-3) === '_id' || k.charAt(0) === '_';
  }

  function isDateColumn(key) {
    var k = String(key).toLowerCase();
    return k === 'date' || k.slice(-3) === '_at' || k.slice(-5) === '_date';
  }

  function worklistColumns(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var columns = [];
    list.forEach(function (row) {
      Object.keys(row || {}).forEach(function (key) {
        if (columns.indexOf(key) === -1 && !isHiddenColumn(key)) columns.push(key);
      });
    });
    return columns.filter(function (key) {
      return list.some(function (row) { return row && row[key] !== null && row[key] !== undefined && row[key] !== ''; });
    }).slice(0, 4);
  }

  // A card title: the declared one, else the words every metric title shares
  // ("Medicaid Case Count" + "Medicaid Cases Won" -> "Medicaid Cases"), else
  // the first metric's title.
  function stem(word) {
    var w = word.toLowerCase();
    return w.length > 3 && w.charAt(w.length - 1) === 's' ? w.slice(0, -1) : w;
  }

  function titleOf(entry) {
    var metric = entry && entry.metric;
    if (metric && (metric.title || metric.name)) return String(metric.title || metric.name);
    var key = String((entry && entry.key) || '').split('.').pop().split('_').join(' ');
    return key ? key.charAt(0).toUpperCase() + key.slice(1) : '';
  }

  function compositeTitle(def, metrics) {
    if (def && def.title) return def.title;
    var titles = (metrics || []).map(titleOf).filter(Boolean);
    if (titles.length < 2) return titles[0] || '';
    var others = titles.slice(1).map(function (title) { return title.split(' ').filter(Boolean); });
    var shared = titles[0].split(' ').filter(Boolean).map(function (word) {
      var forms = [word];
      var everywhere = others.every(function (words) {
        var match = words.filter(function (w) { return stem(w) === stem(word); })[0];
        if (match) forms.push(match);
        return !!match;
      });
      if (!everywhere) return null;
      return forms.reduce(function (longest, form) { return form.length > longest.length ? form : longest; }, '');
    }).filter(Boolean);
    return shared.length ? shared.join(' ') : titles[0];
  }

  // The dashboard's "About" text: the server's description_long or
  // layout.story, else a plain how-to.
  var GENERIC_STORY = [
    'Each card shows one number or a breakdown for the dates in the date picker. Change the dates to see another period.',
    'Click a bar, slice or row, or See the records, to open the records behind it for the same dates.',
    'Cards that are waiting for setup, a goal or a data source collect in one strip at the bottom.',
  ];

  function storyFor(dashboard) {
    var text = dashboard && (dashboard.description_long || (dashboard.layout && dashboard.layout.story));
    if (text && String(text).trim()) {
      return { source: 'server', paragraphs: String(text).split('\n\n').map(function (p) { return p.trim(); }).filter(Boolean) };
    }
    return { source: 'generic', paragraphs: GENERIC_STORY.slice() };
  }

  return {
    chapterLabel: chapterLabel,
    pageHead: pageHead,
    chapterKeys: chapterKeys,
    storyFor: storyFor,
    compositeTitle: compositeTitle,
    worklistColumns: worklistColumns,
    isDateColumn: isDateColumn,
    normalizeKey: normalizeKey,
    normalizeLayout: normalizeLayout,
    requestKeys: requestKeys,
    indexMetrics: indexMetrics,
    metricFor: metricFor,
    isWaiting: isWaiting,
    sizeFor: sizeFor,
    activeVariant: activeVariant,
    groupRows: groupRows,
    resolveCards: resolveCards,
    planDeclared: planDeclared,
    splitWaiting: splitWaiting,
    goalFor: goalFor,
  };
});
