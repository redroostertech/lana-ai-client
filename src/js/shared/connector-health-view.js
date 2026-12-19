/**
 * connector-health-view.js
 * Plain, DOM-free view logic for the Data Connectors page
 * (data-connectors.html): the "Needs attention" summary, the Google
 * permission notices and the Add instance form.
 *
 * The backend decides health and re-auth. This module only maps its
 * payloads to short copy and markup:
 *   - GET /api/v1/integrations/connectors/health   -> healthView(payload),
 *     rowAttention (the row badge reason) and viewerNotice (the viewer notice)
 *   - write_access on rows of GET /connectors       -> reauthNotices(rows, dismissed)
 *   - POST /connectors/:slug/instances              -> validateInstanceKey, submitInstance
 *
 * Classic script (window.LanaConnectorHealthView, or module.exports in Node)
 * so Jest can require it, like connector-table.js.
 */
(function (global) {
  'use strict';

  // ── Connection health ───────────────────────────────────────────────

  // The backend reason code picks the copy (connector-health.model). Not
  // signed in is one of: auth_expired (OAuth: sign in again),
  // api_key_invalid (check the API key), credentials_invalid (check the
  // connection details), firm_app_credentials_invalid (the firm's own OAuth
  // app: fix it in Configuration, then sign in again),
  // app_credentials_invalid (LANA's OAuth app: contact support) or
  // not_connected (never connected: authorize to connect).
  var REASON_COPY = {
    auth_expired: 'Not signed in. Sign in again to keep syncing.',
    api_key_invalid: 'The API key is missing or was not accepted.',
    credentials_invalid: 'The connection details are missing or were not accepted.',
    firm_app_credentials_invalid: 'Your firm\'s own sign-in app for this connector was not accepted.',
    app_credentials_invalid: 'The app credentials for this connector need fixing. Signing in again will not help.',
    not_connected: 'Not connected yet.',
    inactive: 'This connection is turned off.',
    sync_disabled: 'Syncing is turned off.',
    provider_unavailable: 'The provider was unavailable for several syncs, so syncing paused.',
    sync_error: 'The last sync failed.',
    stale_sync: 'No successful sync in the last day.',
    recent_failures: 'Some syncs failed today.',
    // The last sync skipped data the calendar needs (team members, events)
    // because the sign-in predates the permission it needs.
    calendar_people_need_reconnect: 'Reconnect to link calendar people.',
    // Signed in, but a required after-sign-in pick (setup_needed) is empty.
    setup_incomplete: 'Finish setup to start syncing.',
    // A sign-in used a different account than the connection holds; the
    // choice (js/shared/connector-account-change.js) comes before any sync.
    account_change_pending: 'A different account signed in. Syncing is paused until you choose what to do, or until the change expires on its own 24 hours after the sign-in.'
  };
  var ACCOUNT_CHANGE = 'account_change_pending';
  var ACCOUNT_CHANGE_ACTION = 'Choose what to do';
  // What to do next, in the words of the connector viewer's tabs. The backend
  // lists reasons in precedence order, so the first one picks the step.
  var NEXT_STEP_COPY = {
    auth_expired: 'Go to Configuration and sign in again.',
    api_key_invalid: 'Go to Configuration and check the API key.',
    credentials_invalid: 'Go to Configuration and check the connection details.',
    firm_app_credentials_invalid: 'Fix the app credentials in Configuration, then sign in again.',
    app_credentials_invalid: 'Contact support to fix the app credentials.',
    not_connected: 'Go to Configuration and authorize.',
    inactive: 'Go to Configuration and turn the connection back on.',
    sync_disabled: 'Go to Configuration and turn syncing back on.',
    provider_unavailable: 'Run a sync from the Run tab once the provider is back.',
    sync_error: 'Open Execution Logs to see what failed, then run a sync from Run.',
    stale_sync: 'Run a sync from the Run tab.',
    recent_failures: 'Open Execution Logs to see what failed.',
    calendar_people_need_reconnect: 'Go to Configuration and sign in again, or use a new key that allows reading users, so the calendar can link its people.',
    setup_incomplete: 'Finish setup from Needs attention on the Data Connectors page.',
    account_change_pending: "Choose whether to keep, archive or delete the old account's records."
  };
  var NOT_SIGNED_IN = ['auth_expired', 'api_key_invalid', 'credentials_invalid',
    'firm_app_credentials_invalid', 'app_credentials_invalid', 'not_connected'];
  // The summary button for the action the admin can take from the viewer;
  // every other reason opens it.
  var ACTION_COPY = {
    auth_expired: 'Sign in again',
    api_key_invalid: 'Check the API key',
    credentials_invalid: 'Check the connection details',
    firm_app_credentials_invalid: 'Fix the app credentials',
    not_connected: 'Authorize',
    calendar_people_need_reconnect: 'Reconnect'
  };
  var FALLBACK_REASON = 'Something needs a look.';
  var SETUP_FALLBACK_LABEL = 'Finish setup';
  var ATTENTION_LIST_MAX = 5;

  function reasonText(code) {
    return REASON_COPY[String(code || '')] || FALLBACK_REASON;
  }

  /** Short copy for each reason code, without repeats. */
  function reasonList(codes) {
    var out = [];
    var list = Array.isArray(codes) ? codes : [];
    // Any not-signed-in reason already explains why nothing synced; do not
    // say both.
    var notSignedIn = NOT_SIGNED_IN.some(function (code) { return list.indexOf(code) !== -1; });
    list.forEach(function (code) {
      if (notSignedIn && code === 'stale_sync') return;
      var text = reasonText(code);
      if (out.indexOf(text) === -1) out.push(text);
    });
    return out.length ? out : [FALLBACK_REASON];
  }

  /** The summary button label for a list of reason codes. */
  function actionText(codes) {
    var list = Array.isArray(codes) ? codes : [];
    for (var i = 0; i < list.length; i += 1) {
      if (ACTION_COPY[list[i]]) return ACTION_COPY[list[i]];
    }
    return 'Open';
  }

  /** The next step for a list of reason codes, or '' when none is known. */
  function nextStepText(codes) {
    var list = Array.isArray(codes) ? codes : [];
    for (var i = 0; i < list.length; i += 1) {
      if (NEXT_STEP_COPY[list[i]]) return NEXT_STEP_COPY[list[i]];
    }
    return '';
  }

  /**
   * The first setup_needed item as { field, label, buttonLabel, text }, or
   * null. A not-signed-in reason wins, so it gives null then.
   */
  function setupNeeded(connection) {
    var list = connection && Array.isArray(connection.setup_needed) ? connection.setup_needed : [];
    var first = list.filter(function (item) { return item && item.field; })[0];
    if (!first) return null;
    var reasons = Array.isArray(connection.reasons) ? connection.reasons : [];
    if (NOT_SIGNED_IN.some(function (code) { return reasons.indexOf(code) !== -1; })) return null;
    var buttonLabel = first.button_label || SETUP_FALLBACK_LABEL;
    return {
      field: String(first.field),
      label: first.label || String(first.field),
      buttonLabel: buttonLabel,
      text: buttonLabel + ' to start syncing.'
    };
  }

  /**
   * The health payload ({ success, data } or data) as what the page shows.
   * Only connections the backend marked needs_attention become items.
   */
  function healthView(payload) {
    var data = payload && payload.data && typeof payload.data === 'object' ? payload.data : (payload || {});
    var connections = Array.isArray(data.connections) ? data.connections : [];
    var summary = data.summary || {};
    var items = connections.filter(function (c) {
      return c && c.id && c.status === 'needs_attention';
    }).map(function (c) {
      var reasons = Array.isArray(c.reasons) ? c.reasons : [];
      // A pending account change is said first and decides the button.
      var accountChange = reasons.indexOf(ACCOUNT_CHANGE) !== -1;
      if (accountChange) reasons = [ACCOUNT_CHANGE].concat(reasons.filter(function (r) { return r !== ACCOUNT_CHANGE; }));
      var setup = accountChange ? null : setupNeeded(c);
      var copy = reasonList(reasons);
      if (setup) {
        copy = copy.filter(function (text) { return text !== REASON_COPY.setup_incomplete; });
        copy.unshift(setup.text);
      }
      return {
        id: String(c.id),
        connectorId: c.connector_id || '',
        name: c.name || c.connector_id || 'Connection',
        scope: c.scope === 'personal' ? 'personal' : 'organization',
        reasons: copy,
        reasonText: copy.join(' '),
        nextStep: nextStepText(reasons),
        action: accountChange ? ACCOUNT_CHANGE_ACTION : (setup ? setup.buttonLabel : actionText(reasons)),
        accountChange: accountChange,
        setup: setup ? { field: setup.field, label: setup.label, buttonLabel: setup.buttonLabel } : null
      };
    });
    var attention = {};
    var byId = {};
    items.forEach(function (item) {
      attention[item.id] = true;
      byId[item.id] = item;
    });
    // Signed in and never synced: not a warning, just "not synced yet".
    var firstSyncPending = {};
    connections.forEach(function (c) {
      if (c && c.id && c.status !== 'needs_attention' && c.first_sync_pending === true) {
        firstSyncPending[String(c.id)] = c.name || c.connector_id || 'Connection';
      }
    });
    var needsAttention = typeof summary.needs_attention === 'number' ? summary.needs_attention : items.length;
    return {
      total: typeof summary.total === 'number' ? summary.total : connections.length,
      healthy: typeof summary.healthy === 'number' ? summary.healthy : connections.length - items.length,
      needsAttention: needsAttention,
      items: items,
      attention: attention,
      byId: byId,
      firstSyncPending: firstSyncPending,
      checkedAt: data.checked_at || null
    };
  }

  /** True when a connector row's source is in the needs_attention list. */
  function rowNeedsAttention(view, ids) {
    if (!view || !view.attention) return false;
    return (ids || []).some(function (id) { return id != null && view.attention[String(id)] === true; });
  }

  /** The flagged item for a connector row (its reasonText, nextStep), or null. */
  function rowAttention(view, ids) {
    if (!view || !view.byId) return null;
    var list = ids || [];
    for (var i = 0; i < list.length; i += 1) {
      var id = list[i];
      if (id != null && view.byId[String(id)]) return view.byId[String(id)];
    }
    return null;
  }

  /**
   * The viewer's own flagged connection of a connector, or null. Health lists
   * only the viewer's own personal connections, so a personal row can take it
   * even when the row does not carry that connection's id.
   */
  function personalAttention(view, connectorId) {
    if (!view || !Array.isArray(view.items) || !connectorId) return null;
    var key = String(connectorId).toLowerCase();
    for (var i = 0; i < view.items.length; i += 1) {
      var item = view.items[i];
      if (item.scope === 'personal' && String(item.connectorId).toLowerCase() === key) return item;
    }
    return null;
  }

  var FIRST_SYNC_COPY = {
    reason: 'The first sync has not run yet.',
    nextStep: 'Run a sync from the Run tab to bring in the data now.'
  };

  /**
   * What the connector viewer shows for its source: { kind, name, reason,
   * nextStep }, or null when there is nothing to say. kind 'attention' is a
   * health warning; kind 'first_sync' is a new connection that has not synced
   * yet (2026-12-11: it used to read "No successful sync in the last day").
   */
  function viewerNotice(view, sourceId) {
    if (!sourceId) return null;
    var item = rowAttention(view, [sourceId]);
    if (item && item.accountChange) {
      return {
        kind: 'attention', name: item.name, reason: item.reasonText, nextStep: item.nextStep,
        openTab: null, setup: null, accountChange: true
      };
    }
    if (item && item.setup) {
      // The pick is on this viewer's Configuration tab: name it and open it.
      var step = item.setup.buttonLabel !== SETUP_FALLBACK_LABEL ? item.setup.buttonLabel : 'Choose ' + item.setup.label;
      return {
        kind: 'attention', name: item.name, reason: step + ' in Configuration to start syncing.', nextStep: null,
        openTab: { tab: 'configuration', label: 'Open Configuration' }, setup: item.setup
      };
    }
    if (item) return { kind: 'attention', name: item.name, reason: item.reasonText, nextStep: item.nextStep, setup: null };
    var pending = view && view.firstSyncPending && view.firstSyncPending[String(sourceId)];
    if (!pending) return null;
    return { kind: 'first_sync', name: pending, reason: FIRST_SYNC_COPY.reason, nextStep: FIRST_SYNC_COPY.nextStep };
  }

  // ── Connection state in the connector viewer ───────────────────────

  var NOT_CONNECTED = 'Not connected yet';

  /**
   * The one state the connector viewer shows in Setup, Authentication and
   * Overview, so a connector never says three different things at once.
   * @param {Object} input
   * @param {boolean} input.oauth - signs in with OAuth
   * @param {boolean} input.configured - the firm has saved settings
   * @param {boolean} input.authorized - OAuth sign-in done
   * @param {boolean} [input.lanaManaged] - LANA's own sign-in app is used
   * @param {string[]} [input.reasons] - health reason codes from the server
   * @returns {{ label, authLabel, badge, message, overviewTitle, overviewText, connected }}
   */
  function connectionState(input) {
    var i = input || {};
    var reasons = Array.isArray(i.reasons) ? i.reasons : [];
    var connected = i.configured && (!i.oauth || i.authorized);
    if (connected && reasons.indexOf('not_connected') === -1) {
      return { label: 'Connected', authLabel: 'Connected', badge: 'badge-green', message: 'Connected to LANA.', overviewTitle: 'Connected', overviewText: 'Connected to LANA.', connected: true };
    }
    var message;
    var overview;
    if (!i.configured || reasons.indexOf('not_connected') !== -1) {
      if (i.oauth && (i.lanaManaged || i.configured)) {
        message = 'Authorize to connect.';
        overview = 'Open Configuration and click Authorize.';
      } else if (i.oauth) {
        message = 'Add your firm\'s sign-in app details, then authorize.';
        overview = 'Open Configuration, add your firm\'s sign-in app details, then click Authorize.';
      } else {
        message = 'Add the connection details to connect.';
        overview = 'Open Configuration and add the connection details.';
      }
      return { label: NOT_CONNECTED, authLabel: NOT_CONNECTED, badge: 'badge-yellow', message: message, overviewTitle: NOT_CONNECTED, overviewText: overview, connected: false };
    }
    message = 'Your settings are saved. Authorize to finish connecting.';
    return { label: 'Sign-in needed', authLabel: 'Sign-in needed', badge: 'badge-yellow', message: message, overviewTitle: 'Sign-in needed', overviewText: 'Open Configuration and click Authorize.', connected: false };
  }

  // ── Google write permission (write_access.needs_reauth) ────────────

  var CAPABILITY_COPY = {
    send_email: 'send email',
    create_calendar_events: 'create calendar events',
    write_sheets: 'edit Sheets'
  };

  function capabilityText(capability) {
    return CAPABILITY_COPY[String(capability || '')] || 'make changes';
  }

  function reauthKey(row) {
    var access = row && row.write_access;
    return String(row && row.id) + ':' + String(access && access.capability || '');
  }

  function rowName(row) {
    return row.name || row.source_name || row.connector_name || row.connector_id || 'This connection';
  }

  /**
   * One notice per row whose write_access.needs_reauth is exactly true and
   * that this viewer has not dismissed. false and null show nothing.
   */
  function reauthNotices(rows, dismissed) {
    var hidden = Array.isArray(dismissed) ? dismissed : [];
    return (Array.isArray(rows) ? rows : []).filter(function (row) {
      return row && row.id && row.write_access && row.write_access.needs_reauth === true &&
        hidden.indexOf(reauthKey(row)) === -1;
    }).map(function (row) {
      var name = rowName(row);
      return {
        key: reauthKey(row),
        id: String(row.id),
        name: name,
        text: name + ' needs permission to ' + capabilityText(row.write_access.capability) +
          '. Automations that do this will fail until you reconnect.'
      };
    });
  }

  var DISMISS_STORAGE_KEY = 'lana_dc_dismissed_reauth';

  function storageOf(storage) {
    if (storage) return storage;
    try {
      return global && global.localStorage ? global.localStorage : null;
    } catch (_error) {
      return null;
    }
  }

  /** Dismissed notice keys for this viewer ([] when storage is missing or blocked). */
  function readDismissed(storage) {
    try {
      var store = storageOf(storage);
      var raw = store ? store.getItem(DISMISS_STORAGE_KEY) : null;
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(function (k) { return typeof k === 'string' && k; }) : [];
    } catch (_error) {
      return [];
    }
  }

  /** Remember one dismissed key. Returns the new list, even if saving fails. */
  function rememberDismissed(key, storage) {
    var list = readDismissed(storage);
    if (key && list.indexOf(key) === -1) list.push(key);
    try {
      var store = storageOf(storage);
      if (store) store.setItem(DISMISS_STORAGE_KEY, JSON.stringify(list));
    } catch (_error) {
      // Private window or blocked storage: the notice stays hidden for this visit only.
    }
    return list;
  }

  // ── Add instance ────────────────────────────────────────────────────

  /** Same rules as the server: 1 to 100 letters, numbers or hyphens, starts with a letter or number, not "default". */
  function validateInstanceKey(value) {
    var key = String(value == null ? '' : value).trim();
    if (!key) return { ok: false, key: key, error: 'Enter a name.' };
    if (key.length > 100) return { ok: false, key: key, error: 'Use 100 characters or fewer.' };
    if (!/^[A-Za-z0-9]/.test(key)) return { ok: false, key: key, error: 'Start with a letter or number.' };
    if (!/^[A-Za-z0-9-]+$/.test(key)) return { ok: false, key: key, error: 'Use only letters, numbers and hyphens.' };
    if (key.toLowerCase() === 'default') return { ok: false, key: key, error: 'That name is saved for the first one. Pick another.' };
    return { ok: true, key: key, error: '' };
  }

  /** A failed create as one plain sentence. */
  function instanceErrorText(error) {
    var status = error && error.status;
    var data = (error && error.data) || {};
    if (status === 409) {
      return data.instance_key
        ? 'That name is already used. Pick another.'
        : 'Connect this tool once first. Then you can add another.';
    }
    if (status === 403) return 'Only admins can add another one.';
    if (status === 400) return (error && error.message) || 'That name did not work. Try another.';
    return 'Could not add it. Try again.';
  }

  /**
   * Validate, then call Connectors.createInstance(slug, key).
   * Resolves { ok: true, key, result } or { ok: false, error }.
   */
  function submitInstance(connectors, slug, rawKey) {
    var check = validateInstanceKey(rawKey);
    if (!check.ok) return Promise.resolve({ ok: false, error: check.error });
    if (!connectors || typeof connectors.createInstance !== 'function' || !slug) {
      return Promise.resolve({ ok: false, error: 'Could not add it. Try again.' });
    }
    return Promise.resolve()
      .then(function () { return connectors.createInstance(slug, check.key); })
      .then(function (result) { return { ok: true, key: check.key, result: result }; })
      .catch(function (error) { return { ok: false, error: instanceErrorText(error) }; });
  }

  /** Copy for the Add instance form, from the connector's multi_instance manifest. */
  function instanceForm(name, multi) {
    var m = multi || {};
    return {
      heading: 'Add another ' + (name || 'connection'),
      label: m.instance_label || 'Name',
      help: m.instance_helper_text || 'Use letters, numbers and hyphens. No spaces.',
      placeholder: m.instance_placeholder || 'second-account'
    };
  }

  // ── Markup ──────────────────────────────────────────────────────────

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /**
   * The "Needs attention" summary, or '' when nothing needs attention.
   * options.expanded shows every item; otherwise the first ATTENTION_LIST_MAX
   * show and the rest wait behind "Show all".
   */
  function attentionMarkup(view, options) {
    if (!view || !view.needsAttention || !view.items.length) return '';
    var count = view.items.length;
    var expanded = Boolean(options && options.expanded);
    // A long list would push the connectors far down, so it starts short.
    var more = Math.max(0, count - ATTENTION_LIST_MAX);
    var rows = view.items.map(function (item, index) {
      var hidden = !expanded && index >= ATTENTION_LIST_MAX ? ' hidden' : '';
      return '<li class="dc-attention-item"' + hidden + '>' +
        '<div class="dc-attention-text"><strong class="dc-attention-name">' + esc(item.name) + '</strong>' +
        '<span class="dc-attention-reason">' + esc(item.reasons.join(' ')) + '</span></div>' +
        '<lex-btn variant="secondary" size="sm" ' +
        (item.accountChange ? 'data-dc-health-account-change="' : 'data-dc-health-open="') + esc(item.id) + '"' +
        ' data-dc-health-connector="' + esc(item.connectorId) + '"' +
        (item.setup ? ' data-dc-health-setup="' + esc(item.setup.field) + '"' : '') +
        '>' + esc(item.action) + '</lex-btn>' +
        '</li>';
    }).join('');
    return '<div class="dc-attention-head">' +
      '<lex-badge label="Needs attention" color="yellow" size="sm"></lex-badge>' +
      '<span class="dc-attention-count">' + count + (count === 1 ? ' connection needs a look.' : ' connections need a look.') + '</span>' +
      '</div><ul class="dc-attention-list">' + rows + '</ul>' +
      (more > 0
        ? '<div class="dc-attention-more">' +
          (expanded ? '' : '<span>And ' + more + ' more.</span>') +
          '<lex-btn variant="ghost" size="sm" data-dc-attention-toggle aria-expanded="' + (expanded ? 'true' : 'false') + '">' +
          (expanded ? 'Show fewer' : 'Show all ' + count) + '</lex-btn></div>'
        : '');
  }

  /** The connector viewer's notice for a flagged source, or ''. */
  function viewerNoticeMarkup(notice) {
    if (!notice) return '';
    var badge = notice.kind === 'first_sync'
      ? '<lex-badge label="Not synced yet" color="gray" size="sm"></lex-badge>'
      : '<lex-badge label="Needs attention" color="yellow" size="sm"></lex-badge>';
    return '<div class="connector-health-notice" role="status">' + badge +
      '<div class="connector-health-notice-text">' +
      '<p class="connector-health-notice-reason">' + esc(notice.reason || FALLBACK_REASON) + '</p>' +
      (notice.nextStep ? '<p class="connector-health-notice-step">' + esc(notice.nextStep) + '</p>' : '') +
      '</div>' +
      (notice.openTab ? '<lex-btn variant="secondary" size="sm" data-health-open-tab="' + esc(notice.openTab.tab) + '">' + esc(notice.openTab.label) + '</lex-btn>' : '') +
      (notice.accountChange ? '<lex-btn variant="secondary" size="sm" data-health-account-change>' + ACCOUNT_CHANGE_ACTION + '</lex-btn>' : '') +
      '</div>';
  }

  /** The permission notices, or '' when there are none. */
  function reauthMarkup(notices) {
    if (!notices || !notices.length) return '';
    return notices.map(function (notice) {
      return '<div class="dc-reauth" role="status">' +
        '<lex-badge label="Permission needed" color="yellow" size="sm"></lex-badge>' +
        '<p class="dc-reauth-text">' + esc(notice.text) + '</p>' +
        '<div class="dc-reauth-actions">' +
        '<lex-btn variant="secondary" size="sm" data-dc-reauth-open="' + esc(notice.id) + '">Reconnect</lex-btn>' +
        '<lex-btn variant="ghost" size="sm" data-dc-reauth-dismiss="' + esc(notice.key) + '">Dismiss</lex-btn>' +
        '</div></div>';
    }).join('');
  }

  var moduleApi = {
    REASON_COPY: REASON_COPY,
    FIRST_SYNC_COPY: FIRST_SYNC_COPY,
    NEXT_STEP_COPY: NEXT_STEP_COPY,
    CAPABILITY_COPY: CAPABILITY_COPY,
    DISMISS_STORAGE_KEY: DISMISS_STORAGE_KEY,
    reasonText: reasonText,
    reasonList: reasonList,
    healthView: healthView,
    setupNeeded: setupNeeded,
    rowNeedsAttention: rowNeedsAttention,
    rowAttention: rowAttention,
    personalAttention: personalAttention,
    nextStepText: nextStepText,
    actionText: actionText,
    viewerNotice: viewerNotice,
    connectionState: connectionState,
    viewerNoticeMarkup: viewerNoticeMarkup,
    capabilityText: capabilityText,
    reauthNotices: reauthNotices,
    readDismissed: readDismissed,
    rememberDismissed: rememberDismissed,
    validateInstanceKey: validateInstanceKey,
    instanceErrorText: instanceErrorText,
    submitInstance: submitInstance,
    instanceForm: instanceForm,
    attentionMarkup: attentionMarkup,
    reauthMarkup: reauthMarkup
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = moduleApi;
  }
  if (global) {
    global.LanaConnectorHealthView = moduleApi;
  }
})(typeof window !== 'undefined' ? window : this);
