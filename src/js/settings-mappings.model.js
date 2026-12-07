/**
 * Settings > Mappings model (pure, no DOM).
 *
 * Maps a firm's source values (an ActionStep matter type, a Leadly
 * appointment type) to LANA's governed keys. This module owns the rules the
 * screen follows: picker options grouped by parent, unmapped rows first,
 * which edits become a save, "Accept all suggestions" (fills pickers only;
 * nothing is saved until Save), and the words for the saved message, the
 * setup banner and the dashboard card caveat. No regex (per Lex rules).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SettingsMappingsModel = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var NOUNS = {
    matter_service: ['matter type', 'matter types'],
    meeting_type: ['appointment type', 'appointment types'],
  };

  function count(n) {
    return Math.round(Number(n) || 0).toLocaleString('en-US');
  }

  function plural(n, words) {
    return count(n) + ' ' + (Number(n) === 1 ? words[0] : words[1]);
  }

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
    // Children whose parent is not in the list still get a place.
    list.filter(function (item) { return item.parent && !parents.some(function (p) { return p.key === item.parent; }); })
      .forEach(function (orphan) { out.push({ value: orphan.key, label: orphan.label, group: orphan.label }); });
    return out;
  }

  function isMapped(row) {
    return !!(row && row.mapped_key);
  }

  function byRecords(a, b) {
    return (Number(b.record_count) || 0) - (Number(a.record_count) || 0);
  }

  /** Unmapped first (most records first), then mapped; status: all | unmapped | mapped. */
  function visibleRows(rows, status) {
    var list = Array.isArray(rows) ? rows : [];
    var unmapped = list.filter(function (row) { return !isMapped(row); }).sort(byRecords);
    var mapped = list.filter(isMapped).sort(byRecords);
    if (status === 'unmapped') return unmapped;
    if (status === 'mapped') return mapped;
    return unmapped.concat(mapped);
  }

  function rowKey(row) {
    return String(row.connector || '') + '|' + String(row.source_value || '');
  }

  /**
   * The picker shows the person's pick, else the saved key, else the
   * suggestion (marked "Suggested"). Only picks are saved, so a suggestion
   * is never applied on its own.
   */
  function pickerValue(row, edits) {
    var key = rowKey(row);
    if (edits && Object.prototype.hasOwnProperty.call(edits, key)) return edits[key] || '';
    return row.mapped_key || row.suggested_key || '';
  }

  /** Edits that change a row become PUT items; an empty pick is not a save. */
  function pendingItems(rows, edits) {
    return (Array.isArray(rows) ? rows : []).filter(function (row) {
      var pick = edits ? edits[rowKey(row)] : undefined;
      return pick && pick !== row.mapped_key;
    }).map(function (row) {
      return { connector: row.connector, source_value: row.source_value, canonical_key: edits[rowKey(row)] };
    });
  }

  /** Fill the pickers of unmapped rows with their suggestions (never saves). */
  function acceptSuggestions(rows, edits) {
    var next = Object.assign({}, edits || {});
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      var key = rowKey(row);
      if (!isMapped(row) && row.suggested_key && !Object.prototype.hasOwnProperty.call(next, key)) next[key] = row.suggested_key;
    });
    return next;
  }

  // The words after a save (records_to_update re-resolve in the background).
  function savedMessage(result) {
    var n = Number(result && result.records_to_update) || 0;
    if (!n) return 'Saved.';
    return 'Saved. Updating ' + plural(n, ['record', 'records']) + ' in the background.';
  }

  /** "Finish your setup: 3 matter types and 2 appointment types aren't mapped yet (318 records)." or null. */
  function bannerText(summary) {
    if (!summary || typeof summary !== 'object') return null;
    var parts = [];
    var values = 0;
    var records = 0;
    Object.keys(NOUNS).forEach(function (vocabulary) {
      var entry = summary[vocabulary];
      if (!entry || !(Number(entry.unmapped_values) > 0)) return;
      parts.push(plural(entry.unmapped_values, NOUNS[vocabulary]));
      values += Number(entry.unmapped_values);
      records += Number(entry.unmapped_records) || 0;
    });
    if (!parts.length) return null;
    var verb = values === 1 ? "isn't" : "aren't";
    return 'Finish your setup: ' + parts.join(' and ') + ' ' + verb + ' mapped yet (' + plural(records, ['record', 'records']) + ').';
  }

  /** The card caveat from mapping_coverage, or null. */
  function coverageCaveat(coverage) {
    var n = coverage ? Number(coverage.not_mapped) || 0 : 0;
    if (!n) return null;
    return n === 1 ? '1 matter is not mapped to a service yet' : count(n) + ' matters are not mapped to a service yet';
  }

  // The mappings feature is switched off on this server: an older server
  // answers 404 (or 501); a server with the feature flag off answers 422
  // with error code NOT_CONFIGURED. Anything else is a real error.
  function featureOff(err) {
    if (!err) return false;
    var status = err.status || (err.response && err.response.status);
    if (status === 404 || status === 501) return true;
    if (status !== 422) return false;
    var data = err.data || {};
    var code = err.code || data.code || (data.error && data.error.code) || '';
    return code === 'NOT_CONFIGURED';
  }

  // ── Sorting lists: LANA's two standard tabs, then the firm's own lists ──
  var STANDARD_TABS = [
    { id: 'matter_service', label: 'Matter types', noun: ['matter', 'matters'] },
    { id: 'meeting_type', label: 'Meeting types', noun: ['appointment', 'appointments'] },
  ];

  /**
   * The tabs: the standard ones always (even when the lists did not load),
   * then each firm list (GET /mappings/lists, firm: true) by its label.
   * [{ id, label, firm, noun }]
   */
  function listTabs(lists) {
    var own = (Array.isArray(lists) ? lists : []).filter(function (list) { return list && list.firm && list.name; })
      .slice().sort(function (a, b) { return String(a.label).localeCompare(String(b.label)); })
      .map(function (list) { return { id: list.name, label: list.label || list.name, firm: true, noun: ['record', 'records'] }; });
    return STANDARD_TABS.map(function (tab) { return { id: tab.id, label: tab.label, firm: false, noun: tab.noun }; }).concat(own);
  }

  function labelKey(label) {
    return String(label || '').trim().toLowerCase();
  }

  /**
   * The keys typed one per line, as the list's keys: blank lines dropped, a
   * label repeated (case ignored) kept once, and a label the list already has
   * sent with its key, so saving never renames a key.
   */
  function keysFromText(text, currentKeys) {
    var byLabel = {};
    (Array.isArray(currentKeys) ? currentKeys : []).forEach(function (entry) { byLabel[labelKey(entry.label)] = entry; });
    var seen = {};
    var out = [];
    String(text || '').split('\n').forEach(function (line) {
      var label = line.trim();
      if (!label || seen[labelKey(label)]) return;
      seen[labelKey(label)] = true;
      var current = byLabel[labelKey(label)];
      if (!current) { out.push({ label: label }); return; }
      // Kept as it was: its key, and its parent and description if it has them.
      var entry = { key: current.key, label: label };
      if (current.parent) entry.parent = current.parent;
      if (current.description) entry.description = current.description;
      out.push(entry);
    });
    return out;
  }

  // The server's limits, said in plain words before anything is sent.
  var MAX_LABEL = 120;
  var MAX_GROUPS = 200;

  /** What is wrong with the list form, in words for the person, or null. */
  function listFormProblem(form) {
    var label = String((form && form.label) || '').trim();
    var keys = (form && form.keys) || [];
    if (!label) return 'Give the list a name.';
    if (label.length > MAX_LABEL) return 'Keep the name under ' + MAX_LABEL + ' characters.';
    if (form.isNew && !form.field) return 'Choose what to sort.';
    if (!keys.length) return 'Type at least one group.';
    if (keys.length > MAX_GROUPS) return 'A list can have up to ' + MAX_GROUPS + ' groups.';
    var long = keys.filter(function (entry) { return entry.label.length > MAX_LABEL; })[0];
    if (long) return 'Keep each group under ' + MAX_LABEL + ' characters.';
    return null;
  }

  /** "Card, Check and 3 more": a few names, then how many others. */
  function namesText(labels) {
    var list = Array.isArray(labels) ? labels : [];
    if (list.length <= 3) return list.length === 3 ? list[0] + ', ' + list[1] + ' and ' + list[2] : list.join(' and ');
    return list.slice(0, 2).join(', ') + ' and ' + (list.length - 2) + ' more';
  }

  function keysToText(keys) {
    return (Array.isArray(keys) ? keys : []).map(function (entry) { return entry.label; }).join('\n');
  }

  /** Labels of the list's keys that the new keys no longer have. */
  function removedKeys(currentKeys, nextKeys) {
    var kept = {};
    (Array.isArray(nextKeys) ? nextKeys : []).forEach(function (entry) { if (entry.key) kept[entry.key] = true; });
    return (Array.isArray(currentKeys) ? currentKeys : []).filter(function (entry) { return !kept[entry.key]; })
      .map(function (entry) { return entry.label; });
  }

  /** The field picker (GET /mappings/fields): [{ value, label, description }]. */
  function fieldOptions(fields) {
    return (Array.isArray(fields) ? fields : []).map(function (entry) {
      var from = [];
      (entry.sources || []).forEach(function (source) {
        var name = source.connector_label || source.connector;
        if (from.indexOf(name) === -1) from.push(name);
      });
      var label = (entry.labels && entry.labels[0]) || entry.field;
      return { value: entry.field, label: label, description: from.length ? 'From ' + from.join(', ') : '' };
    });
  }

  /** The words after a list is saved. */
  function listSavedMessage(result) {
    var n = Number(result && result.mappings_removed) || 0;
    if (!n) return 'List saved.';
    return 'List saved. ' + (n === 1 ? '1 value' : count(n) + ' values') + ' went back to Not mapped because ' + (n === 1 ? 'its group was' : 'their groups were') + ' removed.';
  }

  return {
    listTabs: listTabs,
    listFormProblem: listFormProblem,
    namesText: namesText,
    keysFromText: keysFromText,
    keysToText: keysToText,
    removedKeys: removedKeys,
    fieldOptions: fieldOptions,
    listSavedMessage: listSavedMessage,
    featureOff: featureOff,
    pickerOptions: pickerOptions,
    visibleRows: visibleRows,
    rowKey: rowKey,
    pickerValue: pickerValue,
    pendingItems: pendingItems,
    acceptSuggestions: acceptSuggestions,
    savedMessage: savedMessage,
    bannerText: bannerText,
    coverageCaveat: coverageCaveat,
  };
});
