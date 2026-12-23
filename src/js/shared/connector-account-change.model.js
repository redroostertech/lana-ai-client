/**
 * Connector account switching: the words and rules behind the screens
 * (js/shared/connector-account-change.js draws them). No DOM.
 *
 * Server contract (LANA-AI, connector account identity). Errors are
 * { error: { message, code, details? } }; a 403 on any of these means the
 * person may not do it (no retry).
 * - A sign-in with a different account than the connection holds answers
 *   409 CONNECTOR_ACCOUNT_CHANGED with error.details { integration_source_id,
 *   account_change_id, current_account_label, new_account_label (nullable),
 *   current_account_known, expires_at }. The connection is unchanged. The
 *   callback may not arrive as JSON, so after every sign-in the client also
 *   reads the account change.
 * - Health reason account_change_pending while the choice is open; syncing
 *   is paused until a choice, or until it expires on its own (24 hours).
 * - GET  /api/v1/integrations/connectors/:id/account-change: null or
 *   { id, new_account_label, current_account_label, current_account_known,
 *   expires_at, choices, unavailable_reason }. choices always has cancel;
 *   same_account only when the old account is not known; archive and
 *   replace are left out when the connection brought in matters or files.
 * - POST .../account-change/decision { account_change_id, decision,
 *   confirm_delete (replace) } answers { decision, archive_id, records,
 *   archived, copies_removed, copies_kept } ({ decision } for cancel and
 *   same_account). A 409 means read the change again.
 * - POST .../disconnect { records: keep (default) | archive | delete,
 *   confirm_delete } answers { archive_id, records, archived,
 *   copies_removed, copies_kept }. A 409 still allows keep.
 * - GET .../archives: [{ id, account_label, reason, archived_at,
 *   records_by_type }], newest first. GET .../archives/:id/records?
 *   entity_type (required)&page&limit (100 at most): { account_label,
 *   records: [{ external_id, data }], page, limit }; 404 when it is gone.
 *
 * Loaded as a browser global (window.LanaAccountChangeModel) and as CommonJS for Jest.
 */
(function (global) {
  'use strict';

  var REASON = 'account_change_pending';
  var CODE = 'CONNECTOR_ACCOUNT_CHANGED';
  var RECORDS_LIMIT = 100;
  var TRY_AGAIN = "That didn't work. Try again in a moment.";
  var NOT_ALLOWED = 'Only the person who connected it, or a connector admin for a firm connection, can do this.';
  var GONE = 'This archive is no longer available.';
  var DEFAULT_RECORDS = 'keep';
  var REASONS = {
    // An account switch stores its mode as the reason (retireRecords reason = mode).
    archive: 'Switched accounts, archived',
    replace: 'Switched accounts, deleted',
    disconnect_archive: 'Disconnected, archived',
    disconnect_delete: 'Disconnected, deleted'
  };

  // The choices the person may see, in the order shown. Cancel is the footer.
  var CHOICES = {
    same_account: {
      label: "It's the same account", variant: 'secondary',
      help: 'Keep everything and go on syncing with this sign-in.'
    },
    archive: {
      label: "Archive the old account's records and switch", variant: 'primary',
      help: "The old account's records move to an archive you can still read. Then this connection syncs the new account."
    },
    replace: {
      label: "Delete the old account's records and switch", variant: 'danger', confirm: true,
      help: "The old account's records are deleted. Any that someone linked to a matter, added notes to or corrected move to an archive instead. Then this connection syncs the new account."
    }
  };
  var ORDER = ['same_account', 'archive', 'replace'];

  var RECORD_CHOICES = [
    { value: 'keep', label: 'Keep its records', help: 'Syncing stops. What it brought in stays where it is.' },
    { value: 'archive', label: 'Move its records to an archive', help: 'Syncing stops. What it brought in moves to an archive you can still read.' },
    { value: 'delete', label: 'Delete its records', help: "Syncing stops and what it brought in is deleted. Any records someone linked to a matter, added notes to or corrected move to an archive instead. This can't be undone." }
  ];

  function text(value) { return value == null ? '' : String(value).trim(); }

  // Only error.details of the server's { error: { message, code, details } }.
  function detailsOf(error) {
    var data = error && error.data;
    return data && data.error && typeof data.error === 'object' ? data.error.details || null : null;
  }

  function normalize(raw, sourceId) {
    return {
      integrationSourceId: text(raw.integration_source_id || sourceId),
      id: text(raw.account_change_id || raw.id),
      currentLabel: text(raw.current_account_label),
      newLabel: text(raw.new_account_label),
      currentKnown: raw.current_account_known === true,
      expiresAt: raw.expires_at || null,
      choices: Array.isArray(raw.choices) ? raw.choices.slice() : null,
      unavailableReason: text(raw.unavailable_reason)
    };
  }

  /** The pending change in a 409 CONNECTOR_ACCOUNT_CHANGED, or null. */
  function fromConflict(error) {
    if (!error || error.status !== 409) return null;
    var code = error.code || (error.data && (error.data.code || (error.data.error && error.data.error.code)));
    if (code !== CODE) return null;
    var details = detailsOf(error);
    if (!details || !details.account_change_id) return null;
    return normalize(details, null);
  }

  /** The GET answer (data), or null when nothing is pending. */
  function fromServer(data, sourceId) {
    if (!data || typeof data !== 'object' || !(data.id || data.account_change_id)) return null;
    return normalize(data, sourceId);
  }

  function choicesOf(pending) {
    if (pending.choices) return pending.choices;
    // Straight from the 409, before the server listed them: its rule.
    return pending.currentKnown ? ['cancel', 'archive', 'replace'] : ['cancel', 'same_account', 'archive', 'replace'];
  }

  function zoneOf(options) {
    return (options && options.timeZone) || undefined;
  }

  function nowOf(options) {
    if (options && Number.isFinite(options.nowMs)) return options.nowMs;
    var time = global && global.LanaTime;
    return time && typeof time.nowMs === 'function' ? time.nowMs() : Date.now();
  }

  function parts(iso, options, withTime, withYear) {
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    var format = { weekday: 'short', month: 'short', day: 'numeric', timeZone: zoneOf(options) };
    if (withYear) format.year = 'numeric';
    if (withTime) { format.hour = 'numeric'; format.minute = '2-digit'; }
    var out = {};
    new Intl.DateTimeFormat('en-US', format).formatToParts(date).forEach(function (p) { out[p.type] = p.value; });
    return out;
  }

  /** The deadline in plain words, in the person's zone; '' when unknown. */
  function expiryText(expiresAt, options) {
    if (!expiresAt) return '';
    var ms = Date.parse(expiresAt);
    if (!Number.isFinite(ms)) return '';
    if (ms <= nowOf(options)) return 'This choice has expired, so nothing changed. Sign in again to switch accounts.';
    var p = parts(expiresAt, options, true, false);
    return "Syncing is paused until you choose. If you don't choose by " + p.weekday + ', ' + p.month + ' ' + p.day + ' at ' +
      p.hour + ':' + p.minute + ' ' + String(p.dayPeriod || '').toUpperCase() + ', the change is dropped on its own and nothing changes.';
  }

  /** What the decision modal shows. */
  function view(pending, options) {
    var p = pending || {};
    var newPart = p.newLabel ? 'You just signed in as ' + p.newLabel + '.' : 'You just signed in with a different account.';
    var intro = p.currentKnown && p.currentLabel
      ? 'This connection syncs ' + p.currentLabel + '. ' + newPart
      : newPart + " LANA doesn't know which account this connection used before.";
    var listed = choicesOf(p);
    var choices = ORDER.filter(function (key) { return listed.indexOf(key) !== -1; }).map(function (key) {
      var c = CHOICES[key];
      return { decision: key, label: c.label, help: c.help, variant: c.variant, confirm: c.confirm === true };
    });
    var canSwitch = choices.some(function (c) { return c.decision === 'archive' || c.decision === 'replace'; });
    return {
      heading: 'A different account signed in',
      intro: intro,
      expires: expiryText(p.expiresAt, options),
      options: choices,
      unavailable: canSwitch ? '' : (p.unavailableReason || ''),
      cancelLabel: choices.length ? 'Cancel' : 'Cancel this sign-in'
    };
  }

  /** The second question before a delete, or null when none is needed. */
  function confirmStep(decision, pending) {
    if (decision !== 'replace') return null;
    var from = pending && pending.currentLabel ? ' from ' + pending.currentLabel : '';
    return {
      heading: "Delete the old account's records?",
      text: 'LANA will delete everything this connection brought in' + from + ". This can't be undone.",
      confirmLabel: 'Delete and switch'
    };
  }

  function decisionBody(pending, decision, confirmed) {
    var body = { account_change_id: pending.id, decision: decision };
    if (decision === 'replace') {
      if (confirmed !== true) throw new Error('A delete needs its confirm step first.');
      body.confirm_delete = true;
    }
    return body;
  }

  function serverMessage(error) {
    var data = error && error.data;
    var nested = data && data.error && typeof data.error === 'object' ? data.error.message : '';
    return text(nested || (error && error.message));
  }

  /** Any failed call in one sentence: 403 who may, 404 gone, else the server's words. */
  function failureText(error) {
    var status = error && error.status;
    if (status === 403) return NOT_ALLOWED;
    if (status === 404) return GONE;
    return (status && status < 500 && serverMessage(error)) || TRY_AGAIN;
  }

  /** A failed decision: the server's words; a 409 reads the change again; a 403 stops. */
  function decisionFailure(error) {
    if (error && error.status === 409) return { reload: true, message: serverMessage(error) || TRY_AGAIN };
    return { reload: false, message: failureText(error) };
  }

  var FULL_SYNC = 'A full sync of the new account has started.';

  function count(n, one, many) {
    var value = Number(n) || 0;
    return value.toLocaleString('en-US') + ' ' + (value === 1 ? one : many);
  }

  // Records a delete kept because someone linked, noted or corrected them.
  function keptText(archived) {
    var k = Number(archived) || 0;
    if (!k) return '';
    return k === 1
      ? '1 was kept in an archive because someone linked it to a matter, added notes or corrected it.'
      : k.toLocaleString('en-US') + ' were kept in an archive because someone linked them to a matter, added notes or corrected them.';
  }

  /** What a decision did, from the server's answer ({ decision, archived, copies_removed, ... }). */
  function doneText(result) {
    var r = result || {};
    if (r.decision === 'same_account') return 'Got it. This connection keeps syncing.';
    if (r.decision === 'archive' || r.decision === 'replace') {
      // records counts every record taken out; archived ones were kept. Deleted = records - archived.
      var n = r.decision === 'archive' ? Number(r.archived) || 0 : Math.max(0, (Number(r.records) || 0) - (Number(r.archived) || 0));
      var kept = r.decision === 'replace' ? keptText(r.archived) : '';
      if (!n) return (kept ? kept + ' ' : '') + FULL_SYNC;
      var verb = r.decision === 'archive' ? (n === 1 ? 'was moved to an archive' : 'moved to an archive') : (n === 1 ? 'was deleted' : 'were deleted');
      return n.toLocaleString('en-US') + " of the old account's records " + verb + '. ' + (kept ? kept + ' ' : '') + FULL_SYNC;
    }
    return 'Nothing changed. This connection keeps the account it had.';
  }

  // ── Disconnect ─────────────────────────────────────────────────────

  /**
   * What a disconnect did. mode is the person's choice (keep, archive, delete);
   * result is the server's answer, where records is a count, not the mode.
   */
  function disconnectText(mode, result) {
    var r = result || {};
    var kept = Array.isArray(r.copies_kept) ? r.copies_kept.length : Number(r.copies_kept) || 0;
    if (mode === 'archive') {
      var archived = Number(r.archived) || 0;
      return archived ? 'Disconnected. ' + count(archived, 'record', 'records') + ' moved to an archive.' : 'Disconnected. There were no records to archive.';
    }
    if (mode === 'delete') {
      var deleted = 'Disconnected. ' + count(Math.max(0, (Number(r.records) || 0) - (Number(r.archived) || 0)), 'record', 'records') + ' deleted.';
      var keptNote = keptText(r.archived);
      return keptNote ? deleted + ' ' + keptNote : deleted;
    }
    if (mode === 'keep' && kept > 0) return 'Disconnected. Its ' + count(kept, 'record stays where it is.', 'records stay where they are.');
    return 'Disconnected.';
  }

  function choiceOf(value) {
    return RECORD_CHOICES.filter(function (c) { return c.value === value; })[0] || null;
  }

  /** How many extra confirmations a records choice needs. */
  function disconnectSteps(value) { return value === 'delete' ? 2 : 0; }

  function disconnectBody(value, confirmations) {
    if (!choiceOf(value)) throw new Error('Pick what happens to the records.');
    var body = { records: value };
    if (value === 'delete') {
      if ((confirmations || 0) < 2) throw new Error('A delete is confirmed twice first.');
      body.confirm_delete = true;
    }
    return body;
  }

  var DELETE_CONFIRMS = [
    { heading: 'Delete its records?', text: "What this connection brought in will be deleted. Any records someone linked to a matter, added notes to or corrected move to an archive instead. This can't be undone.", confirmLabel: 'Yes, delete them' },
    { heading: 'Are you sure?', text: 'Last check: the records are deleted for good when you disconnect.', confirmLabel: 'Delete and disconnect' }
  ];

  /** A refused disconnect: the server's words, and whether Keep may still be tried. */
  function disconnectFailure(error, value) {
    var refused = error && error.status === 409;
    return {
      message: refused ? (serverMessage(error) || TRY_AGAIN) : failureText(error),
      keepAllowed: refused && value !== 'keep'
    };
  }

  // ── Archives ───────────────────────────────────────────────────────

  function recordsQuery(input) {
    var i = input || {};
    if (!i.entityType) throw new Error('Records are read one type at a time.');
    var params = ['entity_type=' + encodeURIComponent(i.entityType)];
    params.push('page=' + Math.max(1, Math.floor(Number(i.page) || 1)));
    params.push('limit=' + Math.min(RECORDS_LIMIT, Math.max(1, Math.floor(Number(i.limit) || RECORDS_LIMIT))));
    return params.join('&');
  }

  function byType(archive) {
    var map = archive && archive.records_by_type;
    return map && typeof map === 'object' ? map : {};
  }

  function archiveRow(archive, options) {
    var a = archive || {};
    var p = a.archived_at ? parts(a.archived_at, options, false, true) : null;
    var types = byType(a);
    var total = Object.keys(types).reduce(function (sum, key) { return sum + (Number(types[key]) || 0); }, 0);
    return {
      id: text(a.id),
      title: text(a.account_label) || 'Earlier account',
      why: REASONS[a.reason] || 'Archived',
      when: p ? p.weekday + ', ' + p.month + ' ' + p.day + ', ' + p.year : '',
      count: count(total, 'record', 'records'),
      kinds: Object.keys(types)
    };
  }

  /** Pages of one type, from its count (the records call has no total). */
  function pageCount(archive, entityType) {
    return Math.max(1, Math.ceil((Number(byType(archive)[entityType]) || 0) / RECORDS_LIMIT));
  }

  function recordTitle(record) {
    return text(record && record.external_id) || 'Record';
  }

  function syncBlockedText() {
    return 'Syncing is paused until you choose what to do about the account change, or until it expires 24 hours after the sign-in.';
  }

  var api = {
    REASON: REASON, CODE: CODE, RECORDS_LIMIT: RECORDS_LIMIT, RECORD_CHOICES: RECORD_CHOICES, DELETE_CONFIRMS: DELETE_CONFIRMS,
    DEFAULT_RECORDS: DEFAULT_RECORDS, REASONS: REASONS, NOT_ALLOWED: NOT_ALLOWED,
    failureText: failureText, disconnectText: disconnectText, pageCount: pageCount, recordTitle: recordTitle,
    fromConflict: fromConflict, fromServer: fromServer, view: view, expiryText: expiryText,
    confirmStep: confirmStep, decisionBody: decisionBody, decisionFailure: decisionFailure, doneText: doneText,
    disconnectSteps: disconnectSteps, disconnectBody: disconnectBody, disconnectFailure: disconnectFailure,
    recordsQuery: recordsQuery, archiveRow: archiveRow, syncBlockedText: syncBlockedText
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.LanaAccountChangeModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
