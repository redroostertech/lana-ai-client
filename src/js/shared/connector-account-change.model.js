/**
 * Connector account switching: the words and rules behind the screens
 * (js/shared/connector-account-change.js draws them). No DOM.
 *
 * Server contract (LANA-AI, connector account identity):
 * - A sign-in with a different account than the connection holds answers
 *   409 CONNECTOR_ACCOUNT_CHANGED with details { integration_source_id,
 *   account_change_id, current_account_label, new_account_label (nullable),
 *   current_account_known, expires_at }. The connection is unchanged.
 * - Health reason account_change_pending while the choice is open; syncing
 *   waits for it.
 * - GET  /api/v1/integrations/connectors/:id/account-change: null or
 *   { id, new_account_label, current_account_label, current_account_known,
 *   expires_at, choices, unavailable_reason }.
 * - POST /api/v1/integrations/connectors/:id/account-change/decision
 *   { account_change_id, decision, confirm_delete (replace only) }. A 409
 *   means the choice closed or a sync is running: show the server's words
 *   and read the change again.
 * - POST /api/v1/integrations/connectors/:id/disconnect { records:
 *   keep|archive|delete, confirm_delete }. Delete asks twice; a 409 (sync
 *   running, or the connection brought in matters or files) still allows keep.
 * - GET .../archives and .../archives/:archiveId/records?entity_type&page&limit (100 at most).
 *
 * Loaded as a browser global (window.LanaAccountChangeModel) and as CommonJS for Jest.
 */
(function (global) {
  'use strict';

  var REASON = 'account_change_pending';
  var CODE = 'CONNECTOR_ACCOUNT_CHANGED';
  var RECORDS_LIMIT = 100;
  var TRY_AGAIN = "That didn't work. Try again in a moment.";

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
      help: "The old account's records are deleted. Then this connection syncs the new account."
    }
  };
  var ORDER = ['same_account', 'archive', 'replace'];

  var RECORD_CHOICES = [
    { value: 'keep', label: 'Keep its records', help: 'Syncing stops. What it brought in stays where it is.' },
    { value: 'archive', label: 'Move its records to an archive', help: 'Syncing stops. What it brought in moves to an archive you can still read.' },
    { value: 'delete', label: 'Delete its records', help: "Syncing stops and what it brought in is deleted. This can't be undone." }
  ];

  function text(value) { return value == null ? '' : String(value).trim(); }

  function detailsOf(error) {
    var data = error && error.data;
    if (!data || typeof data !== 'object') return (error && error.details) || null;
    return (data.error && typeof data.error === 'object' && data.error.details) || data.details || (error && error.details) || null;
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
    if (ms <= nowOf(options)) return 'This choice has expired. Sign in again to start over.';
    var p = parts(expiresAt, options, true, false);
    return 'Choose by ' + p.weekday + ', ' + p.month + ' ' + p.day + ' at ' + p.hour + ':' + p.minute + ' ' +
      String(p.dayPeriod || '').toUpperCase() + '. After that, sign in again to start over.';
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

  /** A failed decision: the server's words; a 409 reads the change again. */
  function decisionFailure(error) {
    if (error && error.status === 409) return { reload: true, message: serverMessage(error) || TRY_AGAIN };
    return { reload: false, message: (error && error.status && error.status < 500 && serverMessage(error)) || TRY_AGAIN };
  }

  var DONE = {
    same_account: 'Got it. This connection keeps syncing.',
    archive: "The old account's records are archived. This connection now syncs the new account.",
    replace: "The old account's records are deleted. This connection now syncs the new account.",
    cancel: 'Nothing changed. This connection keeps the account it had.'
  };

  function doneText(decision) { return DONE[decision] || DONE.cancel; }

  // ── Disconnect ─────────────────────────────────────────────────────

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
    { heading: 'Delete its records?', text: "Everything this connection brought in will be deleted. This can't be undone.", confirmLabel: 'Yes, delete them' },
    { heading: 'Are you sure?', text: 'Last check: the records are deleted for good when you disconnect.', confirmLabel: 'Delete and disconnect' }
  ];

  /** A refused disconnect: the server's words, and whether Keep may still be tried. */
  function disconnectFailure(error, value) {
    var refused = error && error.status === 409;
    return {
      message: (refused || (error && error.status && error.status < 500) ? serverMessage(error) : '') || TRY_AGAIN,
      keepAllowed: refused && value !== 'keep'
    };
  }

  // ── Archives ───────────────────────────────────────────────────────

  function recordsQuery(input) {
    var i = input || {};
    var params = [];
    if (i.entityType) params.push('entity_type=' + encodeURIComponent(i.entityType));
    params.push('page=' + Math.max(1, Math.floor(Number(i.page) || 1)));
    params.push('limit=' + Math.min(RECORDS_LIMIT, Math.max(1, Math.floor(Number(i.limit) || RECORDS_LIMIT))));
    return params.join('&');
  }

  function count(n, one, many) {
    var value = Number(n) || 0;
    return value.toLocaleString('en-US') + ' ' + (value === 1 ? one : many);
  }

  function archiveRow(archive, options) {
    var a = archive || {};
    var p = a.created_at ? parts(a.created_at, options, false, true) : null;
    return {
      id: text(a.id),
      title: text(a.account_label) || 'Earlier account',
      when: p ? 'Archived ' + p.weekday + ', ' + p.month + ' ' + p.day + ', ' + p.year : '',
      count: count(a.record_count, 'record', 'records')
    };
  }

  function syncBlockedText() {
    return 'Syncing waits until you choose what to do about the account change.';
  }

  var api = {
    REASON: REASON, CODE: CODE, RECORDS_LIMIT: RECORDS_LIMIT, RECORD_CHOICES: RECORD_CHOICES, DELETE_CONFIRMS: DELETE_CONFIRMS,
    fromConflict: fromConflict, fromServer: fromServer, view: view, expiryText: expiryText,
    confirmStep: confirmStep, decisionBody: decisionBody, decisionFailure: decisionFailure, doneText: doneText,
    disconnectSteps: disconnectSteps, disconnectBody: disconnectBody, disconnectFailure: disconnectFailure,
    recordsQuery: recordsQuery, archiveRow: archiveRow, syncBlockedText: syncBlockedText
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.LanaAccountChangeModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
