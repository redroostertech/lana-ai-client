/**
 * Connector Data shape model (pure, no DOM, no network).
 *
 * The Data shape section on a connector connection (connector-data-shape.js)
 * lets a firm admin say how that connection's data fits LANA:
 *   Fields:  which source field fills each LANA standard field.
 *   Values:  this firm's source values -> LANA's governed vocabulary keys.
 *   Records: skip rules (test matters, internal calendars).
 * This module owns the rules: reading the response, picker options, the
 * order of value rows, what counts as a change, the save payload, and the
 * words for the coverage line, rules and re-apply status.
 *
 * Provisional contract (GET/PUT /api/v1/integrations/sources/:sourceId/data-shape):
 *   { fields: [{ target, label, source_field, options: [{ value, label }] }],
 *     values: { <vocabulary>: [{ source_value, record_count, canonical_key, suggested_key }] },
 *     records: { rules: [{ field, op, value, label }] },
 *     coverage: { shaped, not_shaped }, reapply: { status, records_to_update } }
 *
 * Everything is driven by the response; nothing branches on the connector.
 * Moved from the Settings > Mappings model. No regex (per Lex rules).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ConnectorDataShapeModel = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  // Words for known vocabularies: [value noun], [record noun]. Others read
  // as "<vocabulary> value(s)" and "record(s)".
  var VOCABULARY_WORDS = {
    matter_service: { value: ['case type', 'case types'], record: ['matter', 'matters'] },
    meeting_type: { value: ['meeting type', 'meeting types'], record: ['meeting', 'meetings'] },
    lead_channel: { value: ['lead channel', 'lead channels'], record: ['lead', 'leads'] },
  };
  var RECORD_WORDS = ['record', 'records'];

  var RULE_OPS = [
    { value: 'equals', label: 'is' },
    { value: 'contains', label: 'contains' },
    { value: 'starts_with', label: 'starts with' },
  ];

  function has(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function count(n) {
    return Math.round(Number(n) || 0).toLocaleString('en-US');
  }

  function plural(n, words) {
    return count(n) + ' ' + (Number(n) === 1 ? words[0] : words[1]);
  }

  function words(key) {
    var text = String(key || '').split('_').join(' ').trim();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
  }

  function vocabularyWords(vocabulary) {
    if (VOCABULARY_WORDS[vocabulary]) return VOCABULARY_WORDS[vocabulary];
    var base = words(vocabulary).toLowerCase();
    return { value: [base + ' value', base + ' values'], record: RECORD_WORDS };
  }

  // The mappings feature is off on this server: 404 (or 501) from an older
  // server, 422 with code NOT_CONFIGURED when its flag is off.
  function featureOff(err) {
    if (!err) return false;
    var status = err.status || (err.response && err.response.status);
    if (status === 404 || status === 501) return true;
    if (status !== 422) return false;
    var data = err.data || {};
    var code = err.code || data.code || (data.error && data.error.code) || '';
    return code === 'NOT_CONFIGURED';
  }

  /** The response (or its { data } envelope) with safe defaults. */
  function normalize(response) {
    var body = response && response.data !== undefined && !has(response, 'fields') ? response.data : response;
    body = body && typeof body === 'object' ? body : {};
    var values = {};
    if (body.values && typeof body.values === 'object') {
      Object.keys(body.values).forEach(function (vocabulary) {
        if (Array.isArray(body.values[vocabulary])) values[vocabulary] = body.values[vocabulary];
      });
    }
    return {
      fields: Array.isArray(body.fields) ? body.fields.filter(function (f) { return f && f.target; }) : [],
      values: values,
      rules: body.records && Array.isArray(body.records.rules) ? body.records.rules : [],
      coverage: body.coverage && typeof body.coverage === 'object' ? body.coverage : null,
      reapply: body.reapply && typeof body.reapply === 'object' ? body.reapply : null,
    };
  }

  // ── Fields ──────────────────────────────────────────────────────────
  /** [{ target, label, value, options, changed }]: the pick wins over the saved field. */
  function fieldRows(fields, fieldEdits) {
    return (Array.isArray(fields) ? fields : []).map(function (field) {
      var picked = has(fieldEdits, field.target);
      var value = picked ? fieldEdits[field.target] || '' : field.source_field || '';
      return {
        target: field.target,
        label: field.label || words(field.target),
        value: value,
        options: (Array.isArray(field.options) ? field.options : []).map(function (o) { return { value: String(o.value), label: String(o.label || o.value) }; }),
        changed: picked && value !== (field.source_field || ''),
      };
    });
  }

  // ── Values ──────────────────────────────────────────────────────────
  /** [{ value, label, group, indent? }]: parents in order, each followed by its children. */
  function pickerOptions(vocabulary) {
    var list = Array.isArray(vocabulary) ? vocabulary : [];
    var parents = list.filter(function (item) { return !item.parent; });
    var out = [];
    parents.forEach(function (parent) {
      out.push({ value: parent.key, label: parent.label, group: parent.label });
      list.filter(function (item) { return item.parent === parent.key; }).forEach(function (child) {
        out.push({ value: child.key, label: child.label, group: parent.label, indent: true });
      });
    });
    list.filter(function (item) { return item.parent && !parents.some(function (p) { return p.key === item.parent; }); })
      .forEach(function (orphan) { out.push({ value: orphan.key, label: orphan.label, group: orphan.label }); });
    return out;
  }

  function isShaped(row) {
    return !!(row && row.canonical_key);
  }

  function byRecords(a, b) {
    return (Number(b.record_count) || 0) - (Number(a.record_count) || 0);
  }

  /** Unshaped first (most records first), then shaped; status: all | unshaped | shaped. */
  function valueRows(rows, status) {
    var list = Array.isArray(rows) ? rows : [];
    var open = list.filter(function (row) { return !isShaped(row); }).sort(byRecords);
    var done = list.filter(isShaped).sort(byRecords);
    if (status === 'unshaped') return open;
    if (status === 'shaped') return done;
    return open.concat(done);
  }

  function rowKey(vocabulary, row) {
    return String(vocabulary) + '|' + String(row.source_value);
  }

  /** The pick, else the saved key, else the suggestion (pre-selected, not saved until picked). */
  function pickerValue(vocabulary, row, valueEdits) {
    var key = rowKey(vocabulary, row);
    if (has(valueEdits, key)) return valueEdits[key] || '';
    return row.canonical_key || row.suggested_key || '';
  }

  function isSuggested(vocabulary, row, valueEdits) {
    return !row.canonical_key && !!row.suggested_key && !has(valueEdits, rowKey(vocabulary, row));
  }

  /** Fill unshaped pickers with their suggestions (never saves on its own). */
  function acceptSuggestions(values, valueEdits) {
    var next = Object.assign({}, valueEdits || {});
    Object.keys(values || {}).forEach(function (vocabulary) {
      (values[vocabulary] || []).forEach(function (row) {
        var key = rowKey(vocabulary, row);
        if (!isShaped(row) && row.suggested_key && !has(next, key)) next[key] = row.suggested_key;
      });
    });
    return next;
  }

  // ── Records ─────────────────────────────────────────────────────────
  function opWords(op) {
    var known = RULE_OPS.filter(function (o) { return o.value === op; })[0];
    return known ? known.label : words(op).toLowerCase();
  }

  function ruleText(rule) {
    if (!rule) return '';
    if (rule.label) return String(rule.label);
    return 'Skip records where ' + words(rule.field) + ' ' + opWords(rule.op) + ' "' + String(rule.value === undefined ? '' : rule.value) + '"';
  }

  /** A new list with the rule added; an incomplete rule returns the same list. */
  function addRule(rules, rule) {
    var list = Array.isArray(rules) ? rules : [];
    var value = rule && rule.value !== undefined && rule.value !== null ? String(rule.value).trim() : '';
    if (!rule || !rule.field || !rule.op || !value) return list;
    return list.concat([{ field: String(rule.field), op: String(rule.op), value: value }]);
  }

  function removeRule(rules, index) {
    return (Array.isArray(rules) ? rules : []).filter(function (rule, i) { return i !== index; });
  }

  function sameRules(a, b) {
    return JSON.stringify(a || []) === JSON.stringify(b || []);
  }

  // ── Save ────────────────────────────────────────────────────────────
  function changedFields(shape, edits) {
    return shape.fields.filter(function (field) {
      return has(edits.fields, field.target) && edits.fields[field.target] && edits.fields[field.target] !== (field.source_field || '');
    }).map(function (field) { return { target: field.target, source_field: edits.fields[field.target] }; });
  }

  function changedValues(shape, edits) {
    var out = {};
    Object.keys(shape.values).forEach(function (vocabulary) {
      var items = shape.values[vocabulary].filter(function (row) {
        var pick = edits.values ? edits.values[rowKey(vocabulary, row)] : undefined;
        return pick && pick !== row.canonical_key;
      }).map(function (row) { return { source_value: row.source_value, canonical_key: edits.values[rowKey(vocabulary, row)] }; });
      if (items.length) out[vocabulary] = items;
    });
    return out;
  }

  function rulesChanged(shape, edits) {
    return Array.isArray(edits.rules) && !sameRules(edits.rules, shape.rules);
  }

  /** The PUT body with only what changed (rules whole), or null when nothing did. */
  function savePayload(shape, edits) {
    var e = edits || {};
    var fields = changedFields(shape, e);
    var values = changedValues(shape, e);
    var body = {};
    if (fields.length) body.fields = fields;
    if (Object.keys(values).length) body.values = values;
    if (rulesChanged(shape, e)) body.records = { rules: e.rules };
    return Object.keys(body).length ? body : null;
  }

  /** How many changes Save would send (a rules change counts once). */
  function changeCount(shape, edits) {
    var e = edits || {};
    var values = changedValues(shape, e);
    var n = changedFields(shape, e).length + (rulesChanged(shape, e) ? 1 : 0);
    Object.keys(values).forEach(function (vocabulary) { n += values[vocabulary].length; });
    return n;
  }

  // ── Words ───────────────────────────────────────────────────────────
  /** "3 case types not shaped yet (278 matters)", "Everything is shaped." or ''. */
  function coverageText(shape) {
    var vocabularies = Object.keys(shape.values).filter(function (v) { return shape.values[v].length; });
    if (!vocabularies.length) return '';
    var parts = [];
    var records = 0;
    var open = [];
    vocabularies.forEach(function (vocabulary) {
      var rows = shape.values[vocabulary].filter(function (row) { return !isShaped(row); });
      if (!rows.length) return;
      open.push(vocabulary);
      parts.push(plural(rows.length, vocabularyWords(vocabulary).value));
      rows.forEach(function (row) { records += Number(row.record_count) || 0; });
    });
    if (!parts.length) return 'Everything is shaped.';
    var recordWords = open.length === 1 ? vocabularyWords(open[0]).record : RECORD_WORDS;
    return parts.join(' and ') + ' not shaped yet (' + plural(records, recordWords) + ')';
  }

  function reapplyText(reapply) {
    if (!reapply) return '';
    var n = Number(reapply.records_to_update) || 0;
    if (reapply.status === 'running' || reapply.status === 'queued') {
      return n ? 'Updating ' + plural(n, RECORD_WORDS) + ' in the background.' : 'Updating records in the background.';
    }
    if (reapply.status === 'done') return 'All records are up to date.';
    if (reapply.status === 'failed') return 'The last update did not finish. Save again to retry.';
    return '';
  }

  function savedMessage(result) {
    var shape = normalize(result);
    var status = reapplyText(shape.reapply);
    return status ? 'Saved. ' + status : 'Saved.';
  }

  return {
    RULE_OPS: RULE_OPS,
    featureOff: featureOff,
    normalize: normalize,
    fieldRows: fieldRows,
    pickerOptions: pickerOptions,
    valueRows: valueRows,
    rowKey: rowKey,
    pickerValue: pickerValue,
    isSuggested: isSuggested,
    acceptSuggestions: acceptSuggestions,
    ruleText: ruleText,
    addRule: addRule,
    removeRule: removeRule,
    savePayload: savePayload,
    changeCount: changeCount,
    coverageText: coverageText,
    reapplyText: reapplyText,
    savedMessage: savedMessage,
    vocabularyWords: vocabularyWords,
  };
});
