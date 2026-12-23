/**
 * connector-pick-fields.js
 * Plain, DOM-free rules for connector settings that are picked from a list after sign-in
 * (the connector viewer's Configuration). Driven only by the connector package:
 *   - dynamic_source: the field is picked from the list that discovery source returns
 *     ({ options: [{ value, label }], truncated }); nothing is typed.
 *   - multiple: true, or a multiselect type: several may be picked; the value is a list.
 *   - depends_on: the pick(s) this list needs first (one name or a list). Without it, a pick
 *     waits for the picks above it.
 *   - own_app_only: true: a setting only a firm's own sign-in app needs; hidden while
 *     LANA's sign-in is used.
 *   - empty_label: what an empty optional pick means (e.g. everything is synced); shown
 *     instead of "None chosen" and as the list's placeholder.
 * Nothing here knows any one connector.
 */
(function (global) {
  'use strict';

  var MULTI_TYPES = ['multiselect', 'multiselect_dynamic', 'multi_select'];

  function str(value) {
    return value == null ? '' : String(value);
  }

  function labelOf(field) {
    return str(field && (field.label || field.name)) || 'option';
  }

  /** { pick, multiple, dependsOn: [names] } for one catalog field. */
  function pickSpec(field) {
    var f = field || {};
    var isRows = f.type === 'array' && Array.isArray(f.item_fields);
    var pick = Boolean(str(f.dynamic_source).trim()) && !isRows;
    var multiple = pick && (f.multiple === true || MULTI_TYPES.indexOf(f.type) !== -1);
    var dependsOn = Array.isArray(f.depends_on) ? f.depends_on.map(str).filter(Boolean)
      : (str(f.depends_on) ? [str(f.depends_on)] : []);
    return { pick: pick, multiple: multiple, dependsOn: dependsOn };
  }

  function isEmpty(value) {
    if (Array.isArray(value)) return value.length === 0;
    return str(value).trim() === '' || str(value).trim() === '[]';
  }

  /**
   * The label of the first pick this field still needs, or ''.
   * @param {Object} field
   * @param {Array} fields - every catalog field, in page order
   * @param {Object} values - current values by name
   */
  function missingDependency(field, fields, values) {
    var list = Array.isArray(fields) ? fields : [];
    var vals = values || {};
    var spec = pickSpec(field);
    var needed;
    if (spec.dependsOn.length) {
      needed = spec.dependsOn.map(function (name) {
        return list.filter(function (f) { return f && f.name === name; })[0] || { name: name };
      });
    } else {
      var picks = list.filter(function (f) { return pickSpec(f).pick; });
      var at = -1;
      picks.forEach(function (f, i) { if (f && field && f.name === field.name) at = i; });
      needed = at > 0 ? picks.slice(0, at) : [];
    }
    for (var i = 0; i < needed.length; i++) {
      if (isEmpty(vals[needed[i].name])) return labelOf(needed[i]);
    }
    return '';
  }

  /**
   * How one pick shows: a note before authorizing, then a list that loads by itself.
   * @returns {{ mode, note, placeholder, multiple, shouldLoad, retry }}
   */
  function pickFieldView(input) {
    var i = input || {};
    var label = labelOf(i.field);
    var multiple = pickSpec(i.field).multiple;
    // An optional pick whose empty choice means something says so (package empty_label).
    var emptyLabel = i.field && !i.field.required ? str(i.field.empty_label) : '';
    var out = {
      mode: 'pick',
      note: '',
      placeholder: emptyLabel || (multiple ? 'Choose one or more' : 'Choose a ' + label),
      multiple: multiple,
      shouldLoad: false,
      retry: false
    };
    if (!i.authorized) {
      out.mode = 'after_authorize';
      out.note = 'You choose this from a list after you authorize.';
      return out;
    }
    if (i.waitingFor) {
      out.mode = 'waiting';
      out.note = 'Choose a ' + i.waitingFor + ' first.';
      return out;
    }
    if (i.error) {
      out.mode = 'error';
      out.note = str(i.error);
      out.retry = true;
      return out;
    }
    if (i.loading || i.options == null) {
      out.mode = 'loading';
      out.note = 'Loading the list.';
      out.shouldLoad = !i.loading;
      return out;
    }
    if (!i.options.length) {
      out.mode = 'empty';
      out.note = 'This account has no ' + label + ' to choose.';
      out.retry = true;
      return out;
    }
    if (i.truncated) out.note = 'This list is cut short. Some choices are not shown.';
    return out;
  }

  /** The value saved for a pick: a string, or a list when several may be picked. */
  function pickValue(field, raw) {
    if (!pickSpec(field).multiple) return Array.isArray(raw) ? str(raw[0]) : str(raw);
    if (Array.isArray(raw)) return raw.map(str).filter(Boolean);
    var text = str(raw).trim();
    if (!text) return [];
    if (text.charAt(0) === '[') {
      try {
        var parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed.map(str).filter(Boolean);
      } catch (_error) { /* not JSON: one value */ }
    }
    return [text];
  }

  /**
   * Saved picks for a read-only view: their names from the loaded list, or a count when
   * the list is not loaded or no longer has one of them. Ids are never shown.
   * @returns {{ names: string[], text: string }}
   */
  function pickedSummary(field, value, options) {
    var raw = pickValue(field, value);
    var ids = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    if (!ids.length) return { names: [], text: str(field && field.empty_label) || 'None chosen' };
    var byValue = {};
    (Array.isArray(options) ? options : []).forEach(function (option) {
      if (option && option.value != null) byValue[str(option.value)] = str(option.label == null ? option.value : option.label);
    });
    var names = ids.map(function (id) { return byValue[id]; });
    if (names.every(Boolean)) return { names: names, text: '' };
    return { names: [], text: ids.length + ' chosen' };
  }

  /**
   * After a pick this list depends on changed and the list reloaded: the picks that are
   * still offered, values kept exactly as given (they are opaque to the client).
   */
  function keepAvailable(field, value, options) {
    var offered = {};
    (Array.isArray(options) ? options : []).forEach(function (option) {
      if (option && option.value != null) offered[str(option.value)] = true;
    });
    var raw = pickValue(field, value);
    if (Array.isArray(raw)) return raw.filter(function (id) { return offered[id]; });
    return raw && offered[raw] ? raw : '';
  }

  /** A setting only a firm's own sign-in app needs, while LANA's sign-in is used. */
  function hiddenWithLanaSignIn(field, usingLanaSignIn) {
    return Boolean(usingLanaSignIn && field && field.own_app_only === true);
  }

  var moduleApi = {
    pickSpec: pickSpec,
    missingDependency: missingDependency,
    pickFieldView: pickFieldView,
    pickValue: pickValue,
    pickedSummary: pickedSummary,
    keepAvailable: keepAvailable,
    hiddenWithLanaSignIn: hiddenWithLanaSignIn
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = moduleApi;
  }
  if (global) {
    global.LanaConnectorPickFields = moduleApi;
  }
})(typeof window !== 'undefined' ? window : this);
