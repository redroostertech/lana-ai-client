/* Fix data in LANA: correct a deal's amount, mark it won or lost, or settle
   a conflict between LANA and the connected system. Fixes stay in LANA, the
   CRM keeps its own value, and syncs never undo a fix.

   Driven only by the row's hints, never by the card:
     row.edit         { record_id, field_key, standard_key, current_value, editable }
     row.outcome_edit { record_id, editable, current_status, current_decided_on, allowed_values }
     row.conflict     { flag_annotation_id, source_name, fields: [{ field_key, standard_key, lana_value, new_source_value, correction_id, ... }] }
     row.fixed_in_lana { fields: [{ field_key, standard_key, correction_id, ... }] }
     row.stage_edit   { record_id, service, editable, current_stage, allowed_values, corrected: { by, at } | null, reason? }
                      (also matter.stage_edit on the matter page; stageHtml(stage_edit))
   and the signed-in person's permissions { can_correct, can_resolve_conflicts }
   from the card or metric detail response. Amount and outcome controls need
   can_correct and an editable row; conflict actions need can_resolve_conflicts.

   API (api.js): createCorrection, updateCorrection, deleteCorrection,
   resolveConflict, setMatterStage (PUT /api/v1/matters/:id/stage). Responses carry { record: { record_id, object, fields,
   decided_on, corrected_fields, conflict_fields, conflict? }, refresh:
   { queued, views, expected_within_seconds, basis } }: the row updates in
   place from record.fields right away and, when refresh.queued, the page
   refetches after expected_within_seconds (onSaved). A change or undo uses
   the field's correction_id.

   Usage: DataFixes.controlsHtml(row, permissions) in a row, then
   DataFixes.bind(container, { onSaved(info) }) once per container.
   No regex (Lex rules). */
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.DataFixes = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  var OUTCOMES = { won: 'Mark as won', lost: 'Mark as lost' };

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  function str(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }

  function firmCurrency() {
    var utils = root && root.Lex && root.Lex.Utils;
    return utils && typeof utils.getFirmCurrency === 'function' ? utils.getFirmCurrency() : 'USD';
  }

  function words(key) {
    var text = str(key).split('_').join(' ');
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
  }

  // ── Who may do what ─────────────────────────────────────────────────
  function canCorrect(permissions, hint) {
    return !!(permissions && permissions.can_correct === true && hint && hint.editable === true);
  }

  function canResolve(permissions, conflict) {
    return !!(permissions && permissions.can_resolve_conflicts === true && conflict && typeof conflict === 'object' && conflict.flag_annotation_id);
  }

  // ── Request bodies ──────────────────────────────────────────────────
  function parseAmount(text) {
    var clean = str(text).split(',').join('').split(' ').join('');
    if (clean.charAt(0) === '$') clean = clean.slice(1);
    if (!clean) return null;
    var n = Number(clean);
    return isFinite(n) && n >= 0 ? n : null;
  }

  function fieldRef(edit) {
    var e = edit || {};
    return e.standard_key ? { standard_key: String(e.standard_key) } : (e.field_key ? { field_key: String(e.field_key) } : null);
  }

  function amountBody(edit, text) {
    var n = parseAmount(text);
    var ref = fieldRef(edit);
    if (n === null || !ref) return null;
    return { fields: [Object.assign(ref, { value: n })] };
  }

  function isPlainDay(text) {
    var t = str(text);
    if (t.length !== 10 || t.charAt(4) !== '-' || t.charAt(7) !== '-') return false;
    return isFinite(Date.parse(t + 'T00:00:00Z'));
  }

  // outcome_edit.allowed_values: the statuses this deal may be set to.
  function outcomeAllowed(outcomeEdit) {
    return outcomeEdit && Array.isArray(outcomeEdit.allowed_values) ? outcomeEdit.allowed_values : [];
  }

  // Outcome only: { outcome: { status, decided_on } }.
  function outcomeBody(outcomeEdit, status, day) {
    var allowed = outcomeAllowed(outcomeEdit);
    if (allowed.indexOf(status) === -1 || !isPlainDay(day)) return null;
    return { outcome: { status: status, decided_on: str(day) } };
  }

  // 400: { error: { message, code: 'VALIDATION_ERROR', details: { problems, allowed: { field: [values] } } } }
  function allowedText(err) {
    var data = (err && err.data) || {};
    var details = data.error && data.error.details && typeof data.error.details === 'object' ? data.error.details : {};
    var allowed = details.allowed && typeof details.allowed === 'object' ? details.allowed : {};
    return Object.keys(allowed).filter(function (field) { return Array.isArray(allowed[field]) && allowed[field].length; }).map(function (field) {
      return 'Allowed for ' + field.split('_').join(' ') + ': ' + allowed[field].map(str).join(', ') + '.';
    }).join(' ');
  }

  function errorText(err) {
    var status = err && (err.status || (err.response && err.response.status));
    if (status === 400) {
      var allowed = allowedText(err);
      return allowed ? 'That value is not allowed. ' + allowed : 'That value is not allowed.';
    }
    if (status === 403) return 'You don\'t have permission to fix this record.';
    if (status === 404) return 'This record was not found. It may have been removed.';
    if (status === 409) return 'Someone changed this record a moment ago. Refresh and try again.';
    return 'Could not save. Try again in a moment.';
  }

  // ── After a save ────────────────────────────────────────────────────
  /** Update a row in place from the server's record: record.fields, decided_on, corrected and conflict fields. */
  function applyRecord(row, record) {
    if (!row || !record || typeof record !== 'object') return row;
    var fields = record.fields && typeof record.fields === 'object' ? record.fields : {};
    Object.keys(fields).forEach(function (key) {
      if (fields[key] === null || typeof fields[key] !== 'object') row[key] = fields[key];
    });
    if (record.decided_on !== undefined) row.decided_on = record.decided_on;
    if (row.edit && row.edit.standard_key && Object.prototype.hasOwnProperty.call(fields, row.edit.standard_key)) {
      row.edit.current_value = fields[row.edit.standard_key];
    }
    if (Array.isArray(record.corrected_fields)) {
      // Rows in the server's shape keep corrected_fields; others fixed_in_lana.
      if (Array.isArray(row.corrected_fields)) row.corrected_fields = record.corrected_fields.slice();
      else if (record.corrected_fields.length) row.fixed_in_lana = { fields: record.corrected_fields.slice() };
      else delete row.fixed_in_lana;
    }
    if (Array.isArray(record.conflict_fields) && Array.isArray(row.conflict_fields)) row.conflict_fields = record.conflict_fields.slice();
    if (Array.isArray(record.conflict_fields)) {
      if (!record.conflict_fields.length) delete row.conflict;
      else row.conflict = Object.assign({}, row.conflict || {}, record.conflict || {}, { fields: record.conflict_fields.slice() });
    }
    return row;
  }

  // Milliseconds until the refetch, or null when nothing was queued.
  function refreshDelayMs(response) {
    var refresh = response && response.refresh;
    if (!refresh || refresh.queued !== true) return null;
    var seconds = Number(refresh.expected_within_seconds);
    return isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : 0;
  }

  function savedText(response) {
    var refresh = response && response.refresh;
    if (!refresh || refresh.queued !== true) return 'Saved.';
    var seconds = Number(refresh.expected_within_seconds);
    if (!isFinite(seconds) || seconds <= 0) return 'Saved. Updating the numbers.';
    return 'Saved. Updating the numbers (about ' + Math.max(5, Math.round(seconds / 5) * 5) + ' seconds).';
  }

  // Who may fix: top level on editable cards (card.permissions, set when
  // card.metadata.editable is true) and on metric detail responses.
  function permissionsOf(item) {
    if (!item || typeof item !== 'object') return null;
    var found = item.permissions;
    return found && typeof found === 'object' ? found : null;
  }

  // A row's conflict, whatever shape it comes in: row.conflict; a Data
  // Conflicts row (flat flag_annotation_id, source_name, fields, actions);
  // or conflict_fields on a deal row (badge only, no flag to settle).
  function conflictOf(row) {
    var r = row || {};
    if (r.conflict && typeof r.conflict === 'object') return r.conflict;
    if (r.flag_annotation_id && Array.isArray(r.fields)) {
      return { flag_annotation_id: r.flag_annotation_id, source_name: r.source_name || r.system || null, fields: r.fields, actions: r.actions || null };
    }
    if (Array.isArray(r.conflict_fields) && r.conflict_fields.length) return { source_name: r.source_name || null, fields: r.conflict_fields };
    return null;
  }

  // The fields already fixed in LANA: corrected_fields, or fixed_in_lana.fields.
  function correctedFieldsOf(row) {
    if (row && Array.isArray(row.corrected_fields)) return row.corrected_fields;
    return row && row.fixed_in_lana && Array.isArray(row.fixed_in_lana.fields) ? row.fixed_in_lana.fields : [];
  }

  // The fix on this field already in LANA, for PUT and DELETE.
  function correctionIdFor(row, edit) {
    var fields = correctedFieldsOf(row);
    var match = fields.filter(function (f) {
      return f && typeof f === 'object' && f.correction_id && edit
        && ((edit.standard_key && f.standard_key === edit.standard_key) || (edit.field_key && f.field_key === edit.field_key));
    })[0];
    return match ? str(match.correction_id) : '';
  }

  function sourceName(row) {
    var c = conflictOf(row) || {};
    return str(c.source_name);
  }

  // The server's action labels when it sends them, else plain ones.
  function conflictLabels(row) {
    var c = conflictOf(row) || {};
    var actions = c.actions && typeof c.actions === 'object' ? c.actions : {};
    var name = sourceName(row);
    return {
      keep: str(actions.keep_lana && actions.keep_lana.label) || 'Keep LANA\'s value',
      use: str(actions.use_source && actions.use_source.label) || 'Use ' + (name || 'the source') + '\'s value',
    };
  }

  function valueText(field, value) {
    if (value === null || value === undefined || value === '') return 'blank';
    var key = str(field && (field.standard_key || field.field_key)).toLowerCase();
    var n = Number(value);
    if ((key === 'amount' || key.indexOf('amount') !== -1 || key.indexOf('value') !== -1) && isFinite(n)) {
      return n.toLocaleString('en-US', { style: 'currency', currency: firmCurrency(), maximumFractionDigits: 0 });
    }
    return typeof value === 'object' ? '' : String(value);
  }

  function conflictLines(row) {
    var c = conflictOf(row);
    var name = sourceName(row) || 'source';
    return (c && Array.isArray(c.fields) ? c.fields : []).filter(Boolean).map(function (f) {
      var label = f.standard_key === 'amount' ? 'Amount' : words(f.standard_key || f.field_key);
      return label + ': LANA ' + valueText(f, f.lana_value) + ', ' + name + ' ' + valueText(f, f.new_source_value);
    });
  }

  // ── Service stage (Medicaid) ────────────────────────────────────────
  // A matter's stage is set in LANA, not in a connected system, so it has its own
  // endpoint and its own gate: stage_edit.editable (the server checks write access).
  function stageAllowed(stageEdit) {
    return stageEdit && Array.isArray(stageEdit.allowed_values) ? stageEdit.allowed_values.map(str).filter(Boolean) : [];
  }

  /** { service, stage } for PUT /matters/:id/stage; '' clears (null). Null when not allowed. */
  function stageBody(stageEdit, value) {
    var stage = str(value);
    if (stage && stageAllowed(stageEdit).indexOf(stage) === -1) return null;
    return { service: str(stageEdit && stageEdit.service) || 'medicaid', stage: stage || null };
  }

  var STAGE_ERRORS = {
    STAGE_FROM_FIELD: 'This matter\'s stage comes from its own Stage field. Change it there.',
    STAGE_NOT_LISTED: 'That stage is not on the list.',
    NOT_A_SERVICE_MATTER: 'This matter is not counted as a Medicaid matter, so it has no stage here.'
  };

  function errorCodeOf(err) {
    var body = (err && (err.data || err.body)) || {};
    return str((err && err.code) || (body.error && body.error.code) || body.code);
  }

  function stageErrorText(err) {
    var code = errorCodeOf(err);
    if (STAGE_ERRORS[code]) return STAGE_ERRORS[code];
    var status = err && (err.status || (err.response && err.response.status));
    if (status === 403) return 'You can view this matter but not change its stage.';
    if (status === 404) return 'This matter was not found in LANA.';
    return 'Could not save the stage. Try again in a moment.';
  }

  function dayText(value) {
    var time = root && root.LanaTime;
    return (time && typeof time.formatDay === 'function' && time.formatDay(value)) || '';
  }

  // "Set in LANA by Ana on Nov 29, 2026".
  function stageSetText(stageEdit) {
    var c = stageEdit && stageEdit.corrected;
    if (!c || typeof c !== 'object') return '';
    var by = str(c.by && typeof c.by === 'object' ? (c.by.name || c.by.display_name) : c.by);
    var day = dayText(c.at);
    return 'Set in LANA' + (by ? ' by ' + by : '') + (day ? ' on ' + day : '');
  }

  /** The stage line: a picker when editable, else the stage as text with the reason. '' with no hint.
      options.label false leaves out the word "Stage" (the matter page has its own label). */
  function stageHtml(stageEdit, options) {
    var labelled = !(options && options.label === false);
    if (!stageEdit || typeof stageEdit !== 'object') return '';
    var current = str(stageEdit.current_stage);
    var allowed = stageAllowed(stageEdit);
    var note = stageSetText(stageEdit);
    var noteHtml = note ? '<span class="dfix__recorded">' + escapeHtml(note) + '</span>' : '';
    if (stageEdit.editable !== true || !allowed.length) {
      return '<div class="dfix__line dfix__stage"><span>' + (labelled ? 'Stage: ' : '') + escapeHtml(current || 'Not set') + '</span>' + noteHtml
        + (str(stageEdit.reason) ? '<span class="dfix__recorded">' + escapeHtml(str(stageEdit.reason)) + '</span>' : '') + '</div>';
    }
    var options = ['<option value="">No stage</option>'].concat(allowed.map(function (stage) {
      return '<option value="' + escapeHtml(stage) + '"' + (stage === current ? ' selected' : '') + '>' + escapeHtml(stage) + '</option>';
    }));
    return '<div class="dfix__line dfix__stage"><label class="dfix__stage-label">' + (labelled ? 'Stage ' : '')
      + '<select class="dfix__select" data-dfix-input="stage" aria-label="Stage">' + options.join('') + '</select></label>'
      + btn('stage', 'Save stage', 'primary') + noteHtml + '</div>';
  }

  // ── Controls ────────────────────────────────────────────────────────
  function btn(action, label, variant) {
    return '<lex-btn size="sm" variant="' + (variant || 'secondary') + '" data-dfix-action="' + action + '" label="' + escapeHtml(label) + '"></lex-btn>';
  }

  /** The fix controls for one row, or '' when the person may do nothing here. */
  function controlsHtml(row, permissions) {
    var r = row || {};
    var edit = r.edit && typeof r.edit === 'object' ? r.edit : null;
    var outcome = r.outcome_edit && typeof r.outcome_edit === 'object' ? r.outcome_edit : null;
    var parts = [];
    var mayCorrect = canCorrect(permissions, edit);
    if (mayCorrect) {
      // The input starts empty; the value as recorded (0 included) shows as a hint.
      var recorded = edit.current_value === null || edit.current_value === undefined || edit.current_value === ''
        ? '' : '<span class="dfix__recorded">Recorded: ' + escapeHtml(valueText(edit, edit.current_value)) + '</span>';
      parts.push('<div class="dfix__line"><lex-input size="sm" type="number" min="0" data-dfix-input="amount" aria-label="Amount" placeholder="Amount" value=""></lex-input>'
        + btn('amount', 'Save amount', 'primary') + recorded + '</div>');
      if (correctionIdFor(r, edit)) parts.push('<div class="dfix__line">' + btn('undo', 'Undo fix', 'ghost') + '</div>');
    }
    // Won / lost stands on its own: outcome_edit.editable plus can_correct.
    if (canCorrect(permissions, outcome)) {
      var allowed = outcomeAllowed(outcome).filter(function (s) { return OUTCOMES[s]; });
      if (allowed.length) {
        parts.push('<div class="dfix__line"><lex-input size="sm" type="date" data-dfix-input="decided_on" aria-label="Day it was decided" value="'
          + escapeHtml(str(outcome.current_decided_on)) + '"></lex-input>' + allowed.map(function (s) { return btn(s, OUTCOMES[s]); }).join('') + '</div>');
      }
    }
    var stage = r.stage_edit && typeof r.stage_edit === 'object' ? r.stage_edit : null;
    if (stage && stage.editable === true) parts.push(stageHtml(stage));
    var conflict = conflictOf(r);
    if (canResolve(permissions, conflict)) {
      var labels = conflictLabels(r);
      parts.push('<div class="dfix__conflict">' + conflictLines(r).map(function (line) { return '<p class="dfix__values">' + escapeHtml(line) + '</p>'; }).join('')
        + '<div class="dfix__line">' + btn('keep-lana', labels.keep, 'primary') + btn('use-source', labels.use) + '</div></div>');
    }
    if (!parts.length) return '';
    var dataId = str((edit && edit.record_id) || (outcome && outcome.record_id) || r.record_id);
    return boxHtml(dataId, edit, outcome, stage, r, conflict, parts);
  }

  function stageAttrs(stage, matterId) {
    if (!stage) return '';
    // stage_edit.record_id (the LANA matter id) is always set; the route also takes a matter code.
    return ' data-dfix-matter="' + escapeHtml(str(stage.record_id || matterId)) + '"'
      + ' data-dfix-service="' + escapeHtml(str(stage.service) || 'medicaid') + '"'
      + ' data-dfix-stages="' + escapeHtml(JSON.stringify(stageAllowed(stage))) + '"';
  }

  /** The matter page's stage line (matter.stage_edit), wired by bind() like a row. */
  function matterStageHtml(stageEdit, matterId) {
    var line = stageHtml(stageEdit, { label: false });
    if (!line) return '';
    return '<div class="dfix"' + stageAttrs(stageEdit, matterId) + '>' + line
      + '<p class="dfix__status" data-dfix-status role="status" aria-live="polite"></p></div>';
  }

  function boxHtml(dataId, edit, outcome, stage, r, conflict, parts) {
    return '<div class="dfix" data-dfix-id="' + escapeHtml(dataId) + '"'
      + stageAttrs(stage, r.matter_key)
      + (edit && edit.standard_key ? ' data-dfix-standard="' + escapeHtml(edit.standard_key) + '"' : '')
      + (edit && edit.field_key ? ' data-dfix-field="' + escapeHtml(edit.field_key) + '"' : '')
      + (outcomeAllowed(outcome).length ? ' data-dfix-allowed="' + escapeHtml(outcomeAllowed(outcome).join(',')) + '"' : '')
      + (correctionIdFor(r, edit) ? ' data-dfix-correction="' + escapeHtml(correctionIdFor(r, edit)) + '"' : '')
      + (conflict && conflict.flag_annotation_id ? ' data-dfix-flag="' + escapeHtml(conflict.flag_annotation_id) + '"' : '')
      + '>' + parts.join('') + '<p class="dfix__status" data-dfix-status role="status" aria-live="polite"></p></div>';
  }

  function confirmAsk(title, message) {
    var modal = root && root.Lex && root.Lex.Modal;
    if (modal && typeof modal.confirmAsync === 'function') return modal.confirmAsync(title, message);
    return Promise.resolve(typeof root.confirm === 'function' ? root.confirm(message) : false);
  }

  function unwrap(response) {
    return response && response.data !== undefined && !(response.record || response.refresh) ? response.data : response;
  }

  /** Wire the fix controls inside a container (once). */
  function bind(container, options) {
    if (!container || container._dataFixesBound) return;
    container._dataFixesBound = true;
    var opts = options || {};
    container.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-dfix-action]') : null;
      if (!target) return;
      var box = target.closest('.dfix');
      if (!box || box._busy) return;
      event.preventDefault();
      event.stopPropagation();
      run(box, target.getAttribute('data-dfix-action'), opts);
    });
  }

  function setStatus(box, text) {
    var node = box.querySelector('[data-dfix-status]');
    if (node) node.textContent = text;
  }

  function inputValue(box, name) {
    var input = box.querySelector('[data-dfix-input="' + name + '"]');
    return input ? str(input.value) : '';
  }

  function run(box, action, opts) {
    var api = root.api || {};
    var dataId = box.getAttribute('data-dfix-id');
    var correction = box.getAttribute('data-dfix-correction');
    var flag = box.getAttribute('data-dfix-flag');
    var edit = { standard_key: box.getAttribute('data-dfix-standard'), field_key: box.getAttribute('data-dfix-field') };
    var allowed = (box.getAttribute('data-dfix-allowed') || '').split(',').filter(Boolean);
    var call = null;
    var ask = null;
    var errorWords = errorText;

    if (action === 'amount') {
      var body = amountBody(edit, inputValue(box, 'amount'));
      if (!body) { setStatus(box, 'Type an amount, like 4500.'); return; }
      call = function () { return correction ? api.updateCorrection(dataId, correction, body) : api.createCorrection(dataId, body); };
    } else if (action === 'won' || action === 'lost') {
      var day = inputValue(box, 'decided_on');
      if (!isPlainDay(day)) { setStatus(box, 'Pick the day it was decided.'); return; }
      var outcomeBodyValue = outcomeBody({ allowed_values: allowed }, action, day);
      if (!outcomeBodyValue) { setStatus(box, 'That outcome is not allowed here.'); return; }
      call = function () { return api.createCorrection(dataId, outcomeBodyValue); };
    } else if (action === 'undo' && correction) {
      ask = ['Undo this fix?', 'LANA will show the value from your connected system again.'];
      call = function () { return api.deleteCorrection(dataId, correction); };
    } else if (action === 'stage') {
      var matterId = box.getAttribute('data-dfix-matter');
      var stages = [];
      try { stages = JSON.parse(box.getAttribute('data-dfix-stages') || '[]'); } catch (e) { stages = []; }
      var stageBodyValue = stageBody({ service: box.getAttribute('data-dfix-service'), allowed_values: stages }, inputValue(box, 'stage'));
      if (!matterId || !stageBodyValue) { setStatus(box, 'Pick a stage from the list.'); return; }
      errorWords = stageErrorText;
      call = function () { return api.setMatterStage(matterId, stageBodyValue); };
    } else if (action === 'keep-lana' && flag) {
      call = function () { return api.resolveConflict(dataId, flag, 'lana'); };
    } else if (action === 'use-source' && flag) {
      ask = ['Use the connected system\'s value?', 'LANA will replace its value with the one from your connected system.'];
      call = function () { return api.resolveConflict(dataId, flag, 'source'); };
    }
    if (!call) return;

    var go = function () {
      box._busy = true;
      setStatus(box, 'Saving...');
      return call().then(function (response) {
        var result = unwrap(response) || {};
        var stageSaved = action === 'stage';
        var text = stageSaved ? (result.changed === false ? 'No change.' : 'Saved. Updating the numbers.') : savedText(result);
        setStatus(box, text);
        if (typeof opts.onSaved === 'function') {
          opts.onSaved({ dataId: dataId || box.getAttribute('data-dfix-matter'), action: action, record: result.record || null,
            stageEdit: stageSaved ? (result.stage_edit || null) : undefined,
            delayMs: stageSaved ? (result.changed === false ? null : 2000) : refreshDelayMs(result), text: text, box: box });
        }
      }, function (err) {
        setStatus(box, errorWords(err));
      }).then(function () { box._busy = false; });
    };
    if (!ask) { go(); return; }
    confirmAsk(ask[0], ask[1]).then(function (yes) { if (yes) go(); });
  }

  return {
    canCorrect: canCorrect,
    canResolve: canResolve,
    amountBody: amountBody,
    outcomeBody: outcomeBody,
    errorText: errorText,
    applyRecord: applyRecord,
    refreshDelayMs: refreshDelayMs,
    savedText: savedText,
    conflictOf: conflictOf,
    permissionsOf: permissionsOf,
    conflictLabels: conflictLabels,
    controlsHtml: controlsHtml,
    stageBody: stageBody,
    stageHtml: stageHtml,
    matterStageHtml: matterStageHtml,
    stageErrorText: stageErrorText,
    bind: bind,
  };
});
