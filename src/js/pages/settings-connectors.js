/**
 * Settings > Connectors: the person's own connectors (their Gmail, Calendar,
 * OneDrive...). Every signed-in person sees this, admins included; the firm's
 * shared connectors stay on the admin Data Connectors page.
 *
 *   GET    /api/v1/me/connections                       the personal connectors and this person's connections
 *   POST   /api/v1/me/connections/:connector/connect    starts sign-in (the server owns the redirect)
 *   POST   /api/v1/me/connections/:connector/complete   finishes it from the OAuth deep link
 *   POST   /api/v1/me/connections/:source/sync          Sync now
 *   PATCH  /api/v1/me/connections/:source/sync-settings the schedule the person chose
 *   GET    /api/v1/me/connections/:source/data          View data
 *   DELETE /api/v1/me/connections/:source/data          Delete data
 *   DELETE /api/v1/me/connections/:source/disconnect    Disconnect
 *
 * Wording and arrangement come from settings-connectors.model.js
 * (window.LanaSettingsConnectors). Details and data open in the shared Lex
 * drawer (expandable), never a centred modal.
 */
(function () {
  'use strict';

  var M = window.LanaSettingsConnectors;
  var DRAWER_ID = 'settings-connector-drawer';
  var rowsById = {};
  var drawer = null;
  var drawerConnectorId = null;
  var dataState = null;
  var pendingOAuth = null;
  var oauthRegistered = false;

  function el(id) { return document.getElementById(id); }
  function esc(value) { return window.Lex.Utils.escapeHtml(value == null ? '' : String(value)); }
  function api() { return window.api; }

  function timeZone() {
    var select = el('sv2-timezone-select');
    return (select && select.value) || undefined;
  }

  function setVisible(visible) {
    var tab = el('sv2-tab-connectors');
    var panel = el('sv2-panel-connectors');
    if (!tab || !panel) return;
    tab.classList.toggle('sv2-hidden', !visible);
    panel.classList.toggle('sv2-hidden', !visible);
    if (!visible) panel.classList.remove('is-active');
    window.dispatchEvent(new CustomEvent('settings-v2-section-visibility-changed'));
  }

  function setStatus(text) {
    var status = el('sv2-connectors-status');
    if (status) status.textContent = text || '';
  }

  // ── List ────────────────────────────────────────────────────────────────

  // The connector's logo when its package has one, else its first letter.
  function avatarMarkup(icon, initial, large) {
    var cls = 'sv2-conn-avatar' + (large ? ' sv2-conn-avatar--lg' : '') + (icon ? ' sv2-conn-avatar--logo' : '');
    return '<span class="' + cls + '" aria-hidden="true">' +
      (icon ? '<img src="' + esc(icon) + '" alt="">' : esc(initial)) + '</span>';
  }

  function rowMarkup(view) {
    var button = view.action
      ? '<lex-btn size="sm" variant="' + (view.action.kind === 'manage' ? 'secondary' : 'primary') + '"' +
          ' data-action="' + esc(view.action.kind) + '" data-connector-id="' + esc(view.id) + '">' + esc(view.action.label) + '</lex-btn>'
      : '';
    return '<li class="sv2-conn-row" data-connector-id="' + esc(view.id) + '">' +
      '<button type="button" class="sv2-conn-open" data-action="open" data-connector-id="' + esc(view.id) + '" aria-label="' + esc(view.name) + ' details">' +
        avatarMarkup(view.icon, view.initial, false) +
        '<span class="sv2-conn-main">' +
          '<span class="sv2-conn-title">' +
            '<span class="sv2-conn-name">' + esc(view.name) + '</span>' +
            '<lex-badge size="sm" color="' + esc(view.status.color) + '" label="' + esc(view.status.label) + '"></lex-badge>' +
          '</span>' +
          (view.description ? '<span class="sv2-conn-desc" title="' + esc(view.description) + '">' + esc(view.description) + '</span>' : '') +
          (view.meta ? '<span class="sv2-conn-meta">' + esc(view.meta) + '</span>' : '') +
        '</span>' +
      '</button>' +
      '<span class="sv2-conn-action">' + button + '</span>' +
    '</li>';
  }

  function renderList(rows) {
    var content = el('sv2-connectors-content');
    if (!content) return;
    rowsById = {};
    if (!rows.length) {
      content.innerHTML = '<lex-empty icon="plug" message="No personal connectors yet." ' +
        'description="Your firm has not turned on any connectors you can link to your own account."></lex-empty>';
      setStatus('');
      return;
    }
    var now = Date.now();
    content.innerHTML = '<ul class="sv2-conn-list">' + rows.map(function (row) {
      rowsById[row.connector_id] = row;
      return rowMarkup(M.rowView(row, { now: now }));
    }).join('') + '</ul>';
    setStatus('');
  }

  function load() {
    var content = el('sv2-connectors-content');
    if (!content || !api()) return Promise.resolve();
    var section = el('sv2-section-connectors');
    if (section) section.setAttribute('aria-busy', 'true');
    return api().getUserConnections().then(function (payload) {
      setVisible(true);
      renderList(M.rows(payload || {}));
      registerOAuthCallback();
      if (drawer && drawerConnectorId && !dataState) renderDetails();
    }).catch(function (error) {
      if (error && (error.status === 404 || error.status === 405)) { setVisible(false); return; }
      setVisible(true);
      content.innerHTML = '<lex-empty icon="plug" message="Connectors could not be loaded." description="' +
        esc((error && error.message) || 'Try refreshing this page.') + '"></lex-empty>';
      setStatus('');
    }).then(function () {
      if (section) section.setAttribute('aria-busy', 'false');
    });
  }

  // ── Connect (OAuth) ─────────────────────────────────────────────────────

  function openExternal(url) {
    if (window.electronAPI && typeof window.electronAPI.openExternal === 'function') {
      window.electronAPI.openExternal(url);
      return;
    }
    window.open(url, '_blank', 'noopener');
  }

  function connect(btn, connectorId) {
    if (!connectorId) return;
    if (btn) btn.loading = true;
    api().connectUserConnection(connectorId).then(function (result) {
      var data = (result && result.data) || result || {};
      pendingOAuth = { connectorId: connectorId, state: data.state || null };
      if (data.authorizationUrl) {
        openExternal(data.authorizationUrl);
        window.Lex.Toast.info('Finish signing in in your browser.');
      } else {
        window.Lex.Toast.error('LANA could not start the sign-in. Try again.');
      }
    }).catch(function (error) {
      window.Lex.Toast.error((error && error.message) || 'LANA could not start the sign-in. Try again.');
    }).then(function () {
      // The browser is open, so the button is free again even if no deep link
      // ever comes back (the provider refused, or the tab was closed).
      if (btn) btn.loading = false;
    });
  }

  function completeOAuth(data) {
    if (!pendingOAuth || !data) return;
    if (data.error) {
      window.Lex.Toast.error(data.error_description || data.error);
      pendingOAuth = null;
      load();
      return;
    }
    if (!data.code || !data.state) return;
    if (pendingOAuth.state && data.state !== pendingOAuth.state) return;
    var connectorId = pendingOAuth.connectorId;
    pendingOAuth = null;
    api().completeUserConnection(connectorId, { code: data.code, state: data.state }).then(function () {
      window.Lex.Toast.success('Connected.');
    }).catch(function (error) {
      window.Lex.Toast.error((error && error.message) || 'LANA could not finish the sign-in. Try again.');
    }).then(load);
  }

  function registerOAuthCallback() {
    if (oauthRegistered || !window.electronAPI || typeof window.electronAPI.onOAuthCallback !== 'function') return;
    window.electronAPI.onOAuthCallback(completeOAuth);
    oauthRegistered = true;
  }

  // ── Drawer: details ─────────────────────────────────────────────────────

  function drawerBody() { return drawer ? drawer.contentRoot || drawer : null; }

  function scheduleMarkup(schedule) {
    return '<lex-select size="sm" class="sv2-conn-schedule" aria-label="Sync schedule"' +
      ' options="' + esc(JSON.stringify(schedule.options)) + '" value="' + esc(schedule.value) + '"></lex-select>';
  }

  function detailsMarkup(row, d) {
    var html = '<div class="sv2-conn-drawer">' +
      '<header class="sv2-conn-hero">' +
        avatarMarkup(d.icon, row.name.charAt(0).toUpperCase(), true) +
        '<div class="sv2-conn-hero-text">' +
          '<div class="sv2-conn-drawer-title">' +
            '<span class="sv2-conn-name">' + esc(row.name) + '</span>' +
            '<lex-badge size="sm" color="' + esc(d.status.color) + '" label="' + esc(d.status.label) + '"></lex-badge>' +
          '</div>' +
          (d.meta ? '<p class="sv2-conn-hero-meta">' + esc(d.meta) + '</p>' : '') +
        '</div>' +
      '</header>' +
      (d.description ? '<p class="sv2-conn-drawer-desc">' + esc(d.description) + '</p>' : '');

    if (d.facts.length) {
      html += '<section class="sv2-conn-card"><div class="sv2-conn-facts">' + d.facts.map(function (fact) {
        return '<lex-kv label="' + esc(fact.label) + '" value="' + esc(fact.value) + '"></lex-kv>';
      }).join('') + '</div>';
      if (d.syncResult) {
        html += '<div class="sv2-conn-result sv2-conn-result--' + esc(d.syncResult.tone) + '" role="status">' +
          '<span class="sv2-conn-result-dot" aria-hidden="true"></span>' +
          '<span class="sv2-conn-result-text">' + esc(d.syncResult.text) +
          (d.syncResult.detail ? '<span class="sv2-conn-result-detail">' + esc(d.syncResult.detail) + '</span>' : '') +
          '</span></div>';
      }
      if (d.canSync) {
        html += '<div class="sv2-conn-sync">' +
          '<lex-btn size="sm" variant="secondary" leading-icon="refresh-cw" data-action="sync"' + (d.syncing ? ' loading="true"' : '') + '>Sync now</lex-btn>' +
          '<label class="sv2-conn-sync-label">Sync schedule ' + scheduleMarkup(d.schedule) + '</label>' +
        '</div>';
      }
      html += '</section>';
    }

    if (d.scopes.length || d.groups.length) {
      html += '<section class="sv2-conn-card sv2-conn-access">' +
        '<div class="sv2-conn-card-head"><h3 class="sv2-conn-h">Access</h3>' +
        '<p class="sv2-conn-sub">What LANA may read and do with this account.</p></div>';
      if (d.scopes.length) {
        html += '<lex-accordion variant="flush" heading="' + esc('Permissions (' + d.scopes.length + ')') + '"><ul class="sv2-conn-scopes">' +
          d.scopes.map(function (scope) {
            return '<li title="' + esc(scope.scope) + '">' + esc(scope.description) + '</li>';
          }).join('') + '</ul></lex-accordion>';
      }
      html += d.groups.map(function (group) {
        return '<lex-accordion variant="flush" heading="' + esc(group.label + ' (' + group.count + ')') + '">' +
          '<ul class="sv2-conn-can">' + group.items.map(function (item) {
            return '<li>' + esc(item.label) + (item.needsApproval ? ' <span class="sv2-conn-approval">asks you first</span>' : '') + '</li>';
          }).join('') + '</ul></lex-accordion>';
      }).join('') + '</section>';
    }

    // What LANA does with this connector's data (js/shared/connector-automations.js).
    html += '<section class="sv2-conn-card sv2-conn-automations"></section>';

    html += '<p class="sv2-conn-privacy">Only you can see data from this account; it is not shared with your firm.' +
      (d.hasData ? ' Disconnect stops syncing and removes LANA\'s sign-in. Nothing in your ' + esc(row.name) + ' account is changed.' : '') +
    '</p>';

    html += '<div class="sv2-conn-drawer-actions">';
    if (d.hasData) {
      html += '<lex-btn size="sm" variant="secondary" leading-icon="database" data-action="view-data">View data</lex-btn>' +
        '<lex-btn size="sm" variant="danger" leading-icon="unlink" data-action="disconnect">Disconnect</lex-btn>';
    } else if (row.status === 'available' || row.status === 'reauthorization_required') {
      html += '<lex-btn size="sm" variant="primary" data-action="connect" data-connector-id="' + esc(row.connector_id) + '">' +
        (row.status === 'available' ? 'Connect' : 'Reconnect') + '</lex-btn>';
    }
    return html + '</div></div>';
  }

  function renderDetails() {
    var row = rowsById[drawerConnectorId];
    var body = drawerBody();
    if (!row || !body) return;
    dataState = null;
    var d = M.details(row, { now: Date.now(), timeZone: timeZone() });
    drawer.heading = d.title;
    body.innerHTML = detailsMarkup(row, d);
    var schedule = body.querySelector('.sv2-conn-schedule');
    if (schedule) schedule.addEventListener('lex-change', function () { changeSchedule(schedule, row); });
    if (window.LanaConnectorAutomations) {
      window.LanaConnectorAutomations.mount(body.querySelector('.sv2-conn-automations'), { connectorId: row.connector_id, connectorName: row.name });
    }
  }

  function openDrawer(connectorId) {
    var row = rowsById[connectorId];
    if (!row) return;
    if (!drawer) {
      drawer = window.Lex.Drawer.open({ heading: row.name + ' connector', width: 'lg', content: '<div></div>' });
      drawer.id = DRAWER_ID;
      drawer.classList.add('sv2-conn-drawer-host');
      drawer.addEventListener('click', handleDrawerClick);
      drawer.addEventListener('lex-close', function () { drawer = null; drawerConnectorId = null; dataState = null; });
    }
    drawerConnectorId = connectorId;
    renderDetails();
  }

  // After Sync now, the panel checks back every few seconds until the sync
  // ends, then says how it went (for up to two minutes).
  var SYNC_POLL_MS = 3000;
  var SYNC_POLL_LIMIT = 40;
  var syncPoll = null;

  function watchSync(connectorId, tries) {
    clearTimeout(syncPoll);
    syncPoll = setTimeout(function () {
      load().then(function () {
        var row = rowsById[connectorId];
        if (!row) return;
        if (M.isSyncing(row) && tries + 1 < SYNC_POLL_LIMIT) { watchSync(connectorId, tries + 1); return; }
        var result = M.syncResult(row);
        if (!result || M.isSyncing(row)) return;
        var toast = result.tone === 'success' ? 'success' : (result.tone === 'danger' ? 'error' : 'warning');
        (window.Lex.Toast[toast] || window.Lex.Toast.info).call(window.Lex.Toast, row.name + ': ' + result.text + '.');
      });
    }, SYNC_POLL_MS);
  }

  function sync(btn, row) {
    if (btn) btn.loading = true;
    api().syncUserConnection(row.source_id).then(function () {
      row.sync_status = 'running';
      if (drawer && drawerConnectorId === row.connector_id && !dataState) renderDetails();
      watchSync(row.connector_id, 0);
    }).catch(function (error) {
      window.Lex.Toast.error((error && error.message) || 'LANA could not start the sync. Try again.');
      if (btn) btn.loading = false;
    });
  }


  function changeSchedule(select, row) {
    var frequency = select.value;
    if (!frequency || frequency === row.sync_frequency) return;
    select.disabled = true;
    api().updateUserConnectionSyncSettings(row.source_id, {
      sync_frequency: frequency,
      scheduled_sync_time: frequency === 'daily' ? '08:00:00' : undefined
    }).then(function () {
      window.Lex.Toast.success('Sync schedule saved.');
      return load();
    }).catch(function (error) {
      select.value = row.sync_frequency;
      select.disabled = false;
      window.Lex.Toast.error((error && error.message) || 'LANA could not save the schedule. Try again.');
    });
  }

  function disconnect(btn, row) {
    window.Lex.Modal.confirm('Disconnect ' + row.name + '?',
      'LANA stops syncing this account and removes its sign-in. Nothing in your ' + row.name + ' account is changed.',
      function () {
        if (btn) btn.loading = true;
        api().disconnectUserConnection(row.source_id).then(function () {
          window.Lex.Toast.success(row.name + ' disconnected.');
          return load();
        }).catch(function (error) {
          window.Lex.Toast.error((error && error.message) || 'LANA could not disconnect. Try again.');
          if (btn) btn.loading = false;
        });
      }, { variant: 'danger', confirmText: 'Disconnect' });
  }

  // ── Drawer: data view ───────────────────────────────────────────────────

  function entityOptions(counts) {
    return [{ value: '', label: 'All types' }].concat((counts || []).filter(function (c) { return c && c.entity_type; })
      .map(function (c) { return { value: String(c.entity_type), label: c.entity_type + ' (' + (c.count || 0) + ')' }; }));
  }

  function recordsMarkup(records) {
    return '<ul class="sv2-conn-records">' + records.map(function (record) {
      var when = record.synced_at || record.updated_at;
      return '<li class="sv2-conn-record">' +
        '<span class="sv2-conn-record-title">' + esc(record.title || record.external_id || 'Record') + '</span>' +
        '<span class="sv2-conn-record-meta">' + esc(record.entity_type || '') +
          (when ? ' · ' + esc(window.LanaTime.timeAgo(when, { style: 'words' })) : '') + '</span>' +
      '</li>';
    }).join('') + '</ul>';
  }

  function renderData(payload) {
    var row = rowsById[drawerConnectorId];
    var body = drawerBody();
    if (!row || !body || !dataState) return;
    var pagination = payload.pagination || {};
    var records = payload.records || [];
    var limit = dataState.limit;
    var total = pagination.total || 0;
    var filtered = Boolean(dataState.entityType || dataState.query);
    var empty = filtered
      ? '<lex-empty icon="search" message="No records match." description="Try another type or search."></lex-empty>'
      : '<lex-empty icon="database" message="Nothing synced yet." description="Run Sync now to pull your ' + esc(row.name) + ' data."></lex-empty>';
    drawer.heading = row.name + ' data';
    body.innerHTML = '<div class="sv2-conn-drawer sv2-conn-data">' +
      '<lex-btn size="sm" variant="secondary" leading-icon="arrow-left" data-action="back">Back to ' + esc(row.name) + '</lex-btn>' +
      '<div class="sv2-conn-data-filters">' +
        '<lex-select size="sm" class="sv2-conn-data-type" aria-label="Type" options="' +
          esc(JSON.stringify(entityOptions(payload.entity_counts))) + '" value="' + esc(dataState.entityType) + '"></lex-select>' +
        '<lex-input size="sm" type="search" class="sv2-conn-data-search" leading-icon="search" clearable="true"' +
          ' placeholder="Search records" aria-label="Search records" value="' + esc(dataState.query) + '"></lex-input>' +
      '</div>' +
      '<p class="sv2-conn-data-count">' + esc(total + (total === 1 ? ' record' : ' records')) + '</p>' +
      (records.length ? recordsMarkup(records) : empty) +
      (total > limit ? '<lex-pagination class="sv2-conn-data-pager" page="' + dataState.page + '" total-pages="' +
        Math.max(1, Math.ceil(total / limit)) + '" total="' + total + '"></lex-pagination>' : '') +
      '<div class="sv2-conn-drawer-actions sv2-conn-drawer-actions--end">' +
        '<lex-btn size="sm" variant="danger" leading-icon="trash-2" data-action="delete-data"' + (total ? '' : ' disabled') + '>Delete synced data</lex-btn>' +
      '</div>' +
    '</div>';

    var type = body.querySelector('.sv2-conn-data-type');
    var search = body.querySelector('.sv2-conn-data-search');
    var pager = body.querySelector('.sv2-conn-data-pager');
    if (type) type.addEventListener('lex-change', function () { dataState.entityType = type.value || ''; dataState.page = 1; loadData(); });
    if (search) search.addEventListener('lex-change', function () { dataState.query = search.value || ''; dataState.page = 1; loadData(); });
    if (pager) pager.addEventListener('page-change', function (e) { dataState.page = (e.detail && e.detail.page) || 1; loadData(); });
  }

  function loadData() {
    var row = rowsById[drawerConnectorId];
    var body = drawerBody();
    if (!row || !body || !dataState) return;
    body.innerHTML = '<div class="sv2-conn-loading"><lex-spinner size="sm" label="Loading data"></lex-spinner></div>';
    api().getUserConnectionData(row.source_id, {
      page: dataState.page, limit: dataState.limit, entity_type: dataState.entityType, q: dataState.query
    }).then(function (payload) { renderData(payload || {}); }).catch(function (error) {
      body.innerHTML = '<div class="sv2-conn-drawer">' +
        '<lex-btn size="sm" variant="secondary" leading-icon="arrow-left" data-action="back">Back to ' + esc(row.name) + '</lex-btn>' +
        '<lex-empty icon="database" message="Data could not be loaded." description="' + esc((error && error.message) || 'Try again.') + '"></lex-empty></div>';
    });
  }

  function deleteData(row) {
    window.Lex.Modal.confirm('Delete synced data?',
      'This removes the records LANA synced from your ' + row.name + ' account. Nothing in your ' + row.name + ' account is deleted.',
      function () {
        api().deleteUserConnectionData(row.source_id).then(function (result) {
          var deleted = result && result.deleted ? result.deleted.total : 0;
          window.Lex.Toast.success('Deleted ' + deleted + (deleted === 1 ? ' record.' : ' records.'));
          dataState = { page: 1, limit: 25, entityType: '', query: '' };
          loadData();
          load();
        }).catch(function (error) {
          window.Lex.Toast.error((error && error.message) || 'LANA could not delete the data. Try again.');
        });
      }, { variant: 'danger', confirmText: 'Delete data' });
  }

  // ── Events ──────────────────────────────────────────────────────────────

  function handleDrawerClick(e) {
    var target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    var row = rowsById[drawerConnectorId];
    if (!target || !row) return;
    var action = target.getAttribute('data-action');
    if (action === 'sync') sync(target, row);
    else if (action === 'view-data') { dataState = { page: 1, limit: 25, entityType: '', query: '' }; loadData(); }
    else if (action === 'back') renderDetails();
    else if (action === 'disconnect') disconnect(target, row);
    else if (action === 'delete-data') deleteData(row);
    else if (action === 'connect') connect(target, row.connector_id);
  }

  function handleListClick(e) {
    var target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!target) return;
    var action = target.getAttribute('data-action');
    var connectorId = target.getAttribute('data-connector-id');
    if (action === 'connect') connect(target, connectorId);
    else if (action === 'manage' || action === 'open') openDrawer(connectorId);
  }

  function init() {
    var content = el('sv2-connectors-content');
    if (!content || !M) return;
    content.addEventListener('click', handleListClick);
    document.addEventListener('lex-refresh', function () { load(); });
    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
