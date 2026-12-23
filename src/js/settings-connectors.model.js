/**
 * Settings > Connectors: view helpers for the person's own connectors
 * (GET /api/v1/me/connections). The server decides which connectors are
 * personal, their status, the OAuth scopes and the grouped actions (declared
 * by each connector package); this only arranges and words them for the list
 * row and the drawer. Pure, no DOM.
 *
 * Times go through LanaTime (time-utils.js).
 *
 * window.LanaSettingsConnectors (browser) / module.exports (tests).
 */
(function (root) {
  'use strict';

  var SCHEDULE_OPTIONS = [
    { value: 'manual', label: 'Manual' },
    { value: 'hourly', label: 'Hourly' },
    { value: 'daily', label: 'Daily' },
    { value: 'weekly', label: 'Weekly' }
  ];

  function time() {
    return root.LanaTime || {};
  }

  function ago(value, now) {
    var T = time();
    return typeof T.timeAgo === 'function' ? T.timeAgo(value, { now: now, style: 'words' }) : '';
  }

  function day(value, timeZone) {
    var T = time();
    return typeof T.formatDay === 'function' ? T.formatDay(value, timeZone ? { timeZone: timeZone } : undefined) : '';
  }

  function scheduleOf(settings) {
    var s = settings || {};
    var frequency = s.sync_frequency || 'manual';
    if (frequency === 'custom') {
      if (s.sync_interval_minutes === 60) return 'hourly';
      if (s.sync_interval_minutes === 10080) return 'weekly';
      return 'manual';
    }
    return ['manual', 'hourly', 'daily', 'weekly'].indexOf(frequency) !== -1 ? frequency : 'manual';
  }

  function connectedStatus(connection) {
    return connection && connection.auth_status === 'connected' ? 'connected' : 'reauthorization_required';
  }

  /** One row per personal connector, the available list merged with the person's connections. */
  function rows(payload) {
    var available = Array.isArray(payload && payload.available) ? payload.available : [];
    var connections = Array.isArray(payload && payload.connections) ? payload.connections : [];
    var out = [];
    var byConnector = {};

    available.forEach(function (item) {
      var id = item && item.connector_id;
      if (!id) return;
      var row = {
        connector_id: id,
        name: item.name || id,
        description: (item.setup && item.setup.description) || item.description || '',
        status: item.status || 'available',
        source_id: item.source_id || item.id || null,
        account: item.account || '',
        last_synced_at: item.last_synced_at || '',
        connected_at: '',
        record_count: 0,
        sync_frequency: 'manual',
        supports_sync: item.supports_sync !== false,
        tool_capabilities: item.tool_capabilities || {},
        icon: iconOf(item.icon)
      };
      byConnector[id] = row;
      out.push(row);
    });

    connections.forEach(function (connection) {
      var id = connection && connection.connector_id;
      if (!id) return;
      var row = byConnector[id];
      if (!row) {
        row = {
          connector_id: id, name: connection.name || id, description: '',
          status: connectedStatus(connection), source_id: null, account: '', last_synced_at: '',
          connected_at: '', record_count: 0, sync_frequency: 'manual', supports_sync: true, tool_capabilities: {}
        };
        byConnector[id] = row;
        out.push(row);
      } else if (!row.status || row.status === 'available') {
        row.status = connectedStatus(connection);
      }
      row.source_id = row.source_id || connection.id || null;
      row.account = row.account || connection.account || '';
      row.last_synced_at = row.last_synced_at || connection.last_sync_at || '';
      row.connected_at = connection.created_at || '';
      row.record_count = connection.data_record_count || 0;
      row.sync_status = connection.sync_status || '';
      row.last_sync_status = connection.last_sync_status || '';
      row.last_records_synced = Number(connection.last_records_synced) || 0;
      row.last_sync_message = connection.last_sync_message || '';
      row.last_sync_skipped = connection.last_sync_skipped && typeof connection.last_sync_skipped === 'object'
        ? connection.last_sync_skipped : null;
      row.last_sync_narrowed = connection.last_sync_narrowed === true;
      if (connection.last_sync_at && (!row.last_synced_at || connection.last_sync_at > row.last_synced_at)) {
        row.last_synced_at = connection.last_sync_at;
      }
      row.sync_frequency = scheduleOf(connection.sync_settings);
      if (connection.tool_capabilities) row.tool_capabilities = connection.tool_capabilities;
    });

    return out.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  }

  // The package's own logo, sent inline by the server. Only an inline PNG or
  // SVG image is used (shown through <img>, so an SVG cannot run anything);
  // anything else falls back to the connector's first letter.
  var ICON_PATTERN = /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+\/=]+$/;
  function iconOf(value) {
    var icon = typeof value === 'string' ? value : '';
    return icon.length <= 200000 && ICON_PATTERN.test(icon) ? icon : '';
  }

  var RUNNING = { running: true, syncing: true, queued: true, started: true };

  function isSyncing(row) { return !!(row && RUNNING[row.sync_status]); }

  function syncNotes() {
    if (root.LanaSyncLogNotes) return root.LanaSyncLogNotes;
    if (typeof require === 'function') return require('./shared/sync-log-notes.model.js');
    return null;
  }

  // Files the last sync skipped, in the same words as the sync log.
  function skippedText(row) {
    var notes = syncNotes();
    return notes ? notes.skippedLines(row.last_sync_skipped).join('. ') : '';
  }

  function joinDetail(a, b) { return [a, b].filter(Boolean).join('. '); }

  /** How the last sync went, in words: { tone, text, detail }, or null. */
  function syncResult(row) {
    if (!row || (row.status !== 'connected' && row.status !== 'reauthorization_required')) return null;
    if (isSyncing(row)) return { tone: 'info', text: 'Syncing now...', detail: '' };
    var n = row.last_records_synced || 0;
    var count = n + (n === 1 ? ' record' : ' records');
    // A run limited by run options read less than a normal sync: said on its line.
    if (row.last_sync_narrowed === true) count += ' · Limited run (run options)';
    var detail = row.last_sync_message || '';
    if (row.last_sync_status === 'completed' || row.last_sync_status === 'success') {
      return { tone: 'success', text: 'Last sync finished · ' + count, detail: skippedText(row) };
    }
    if (row.last_sync_status === 'completed_with_warnings') {
      return { tone: 'warning', text: 'Last sync finished with problems · ' + count, detail: joinDetail(detail, skippedText(row)) };
    }
    if (row.last_sync_status === 'failed' || row.last_sync_status === 'needs_reconfiguration') {
      return { tone: 'danger', text: 'Last sync failed', detail: detail };
    }
    return null;
  }

  function statusOf(row) {
    if (row.status === 'connected') return { label: 'Connected', color: 'green' };
    if (row.status === 'reauthorization_required') return { label: 'Needs reconnect', color: 'yellow' };
    return { label: 'Not connected', color: 'gray' };
  }

  function waitingReason(status) {
    if (status === 'awaiting_admin_configuration') return 'Waiting for your administrator to set this up';
    if (status === 'disabled_by_organization') return 'Turned off by your administrator';
    if (status === 'permission_denied') return 'Your role cannot connect this. Ask your administrator.';
    return '';
  }

  function syncedPhrase(row, now) {
    var when = row.last_synced_at ? ago(row.last_synced_at, now) : '';
    return when ? 'Synced ' + when.charAt(0).toLowerCase() + when.slice(1) : 'Not synced yet';
  }

  /** The list row: status pill, one quiet line, one button (or none while waiting on an administrator). */
  function rowView(row, options) {
    var now = options && options.now;
    var account = row.account ? 'Connected as ' + row.account : 'Connected';
    var view = { id: row.connector_id, name: row.name, initial: String(row.name || '?').charAt(0).toUpperCase(), icon: row.icon || '',
      description: row.description, status: statusOf(row), meta: '', action: null };
    if (row.status === 'connected') {
      view.meta = account + ' · ' + syncedPhrase(row, now);
      view.action = { kind: 'manage', label: 'Manage' };
    } else if (row.status === 'reauthorization_required') {
      view.meta = account + ' · Sign in again to keep syncing';
      view.action = { kind: 'connect', label: 'Reconnect' };
    } else if (row.status === 'available') {
      view.action = { kind: 'connect', label: 'Connect' };
    } else {
      view.meta = waitingReason(row.status);
    }
    return view;
  }

  function groupsOf(tools) {
    var declared = Array.isArray(tools.capability_groups) ? tools.capability_groups : [];
    if (declared.length) {
      return declared.map(function (group) {
        var items = (group.capabilities || []).map(function (entry) {
          return { label: entry.label, needsApproval: entry.requires_approval === true };
        });
        return { id: group.id, label: group.label, count: items.length, items: items };
      });
    }
    var capabilities = Array.isArray(tools.capabilities) ? tools.capabilities : [];
    if (!capabilities.length) return [];
    var items = capabilities.map(function (entry) {
      return { label: entry.description || entry.capability, needsApproval: entry.requires_approval === true };
    });
    return [{ id: 'all', label: 'Actions', count: items.length, items: items }];
  }

  /** The drawer's details view for one connector. */
  function details(row, options) {
    var now = options && options.now;
    var timeZone = options && options.timeZone;
    var tools = row.tool_capabilities || {};
    var facts = [];
    if (row.account) facts.push({ label: 'Account', value: row.account });
    if (row.connected_at) facts.push({ label: 'Connected', value: day(row.connected_at, timeZone) });
    if (row.status === 'connected' || row.status === 'reauthorization_required') {
      facts.push({ label: 'Last sync', value: row.last_synced_at ? ago(row.last_synced_at, now) : 'Not synced yet' });
    }
    return {
      title: row.name + ' connector',
      icon: row.icon || '',
      syncResult: syncResult(row),
      syncing: isSyncing(row),
      // The one line under the name: which account, and when it last synced.
      meta: rowView(row, options).meta,
      description: row.description,
      status: statusOf(row),
      facts: facts,
      scopes: (Array.isArray(tools.oauth_scopes) ? tools.oauth_scopes : []).map(function (entry) {
        return { scope: entry.scope, description: entry.description || entry.scope };
      }),
      groups: groupsOf(tools),
      schedule: { value: row.sync_frequency || 'manual', options: SCHEDULE_OPTIONS.slice() },
      canSync: row.status === 'connected' && !!row.source_id && row.supports_sync !== false,
      hasData: row.status === 'connected' && !!row.source_id,
      recordCount: row.record_count || 0
    };
  }

  var api = { rows: rows, rowView: rowView, details: details, scheduleOf: scheduleOf, iconOf: iconOf, syncResult: syncResult, isSyncing: isSyncing };
  root.LanaSettingsConnectors = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
