/**
 * data_connectors.js — Data Connectors page script.
 * Standalone page with <lex-app> shell.
 *
 * Dependencies (loaded before this file in data-connectors.html):
 *   - connectors.js  (Lex.Connectors, Lex.ConnectorRegistry, Lex.ConnectorsMockData)
 *
 * Available from shell scripts:
 *   - Lex.Toast      (toast notifications)
 *   - Lex.Utils      (timeAgo, escapeHtml, etc.)
 *   - api            (HTTP client, auth, baseUrl)
 */
(function () {
  'use strict';

  // ── Lifecycle tracking ──────────────────────────────────────────────
  var _intervals = [];
  var _timeouts = [];
  var _globalFns = [];
  var _documentListeners = [];

  /**
   * Register a window global and track it for cleanup on onLeave.
   */
  function exposeGlobal(name, fn) {
    window[name] = fn;
    _globalFns.push(name);
  }

  /**
   * Add a document-level event listener and track it for cleanup on onLeave.
   */
  function trackDocListener(event, handler) {
    document.addEventListener(event, handler);
    _documentListeners.push({ event: event, handler: handler });
  }

  // ── Page state ──────────────────────────────────────────────────────
  var allConnectors = [];
  var allAvailableConnectors = [];
  var currentInstalledConnectors = [];
  var analyticsPanel = null;
  var analyticsViewer = null;
  var analyticsInstalled = null;
  var analyticsCatalog = null;
  var connectorLoad = 0;
  var selectedConnectorForActions = null;
  var _suppressActionsClose = false;
  var selectedConnectorFile = null;
  var parsedConnectorConfig = null;
  var importTargetConnectorId = null;
  var importTargetConnectorName = null;
  var pinnedConnectorsStorageKey = 'lana_automation_pinned_connectors';
  var pinnedConnectors = loadPinnedConnectors();
  // Connector table (js/shared/connector-table.js): the mounted controller and
  // its query, kept across reloads of the list.
  var connectorTable = null;
  var connectorTablePromise = null;
  var connectorTableStore = { query: null };
  // Connection health (GET /connectors/health) as healthView() shaped it, or
  // null when it has not loaded or failed. The page works without it.
  var connectorHealth = null;
  // The summary starts with the first few items; Show all expands it.
  var attentionExpanded = false;

  function resetState() {
    allConnectors = [];
    allAvailableConnectors = [];
    currentInstalledConnectors = [];
    selectedConnectorForActions = null;
    _suppressActionsClose = false;
    selectedConnectorFile = null;
    parsedConnectorConfig = null;
    importTargetConnectorId = null;
    importTargetConnectorName = null;
    pinnedConnectors = loadPinnedConnectors();
    connectorTable = null;
    connectorTablePromise = null;
    connectorTableStore = { query: null };
    connectorHealth = null;
    attentionExpanded = false;
  }

  // ── Helpers ──────────────────────────────────────────────────────────

  function loadPinnedConnectors() {
    if (typeof localStorage === 'undefined') return [];
    try {
      var raw = JSON.parse(localStorage.getItem(pinnedConnectorsStorageKey) || '[]');
      return Array.isArray(raw) ? raw.filter(function (id) { return typeof id === 'string' && id; }) : [];
    } catch (error) {
      return [];
    }
  }

  function savePinnedConnectors() {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(pinnedConnectorsStorageKey, JSON.stringify(pinnedConnectors));
  }

  function findConnectorById(connectorId) {
    var target = String(connectorId || '');
    // A firm account of a personal connector is kept off the merged list
    // (buildCombinedConnectorList); its own id still finds it.
    return matchConnector(allConnectors, target) ||
      (isUuid(target) ? currentInstalledConnectors.find(function (c) { return c && String(c.id) === target; }) : null) ||
      null;
  }

  function matchConnector(list, target) {
    var normalizedTarget = target.toLowerCase().replace(/[\s_]+/g, '-').trim();
    return list.find(function (c) {
      var fields = [
        c.id,
        c.connector_id,
        c.connector_type,
        c.source_type,
        c.type
      ];
      if (fields.some(function (field) { return field != null && String(field) === target; })) return true;

      var name = c.name || c.connector_name || c.source_name || (c.metadata && c.metadata.name) || '';
      return name && String(name).toLowerCase().replace(/[\s_]+/g, '-').trim() === normalizedTarget;
    });
  }

  function formatText(text) {
    if (!text) return '';
    return text
      .split('_').join(' ')
      .split(' ')
      .map(function (word) {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(' ');
  }

  function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    var k = 1024;
    var sizes = ['Bytes', 'KB', 'MB', 'GB'];
    var i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  }

  function normalizeConnectorScope(scope) {
    var value = String(scope || '').trim().toLowerCase();
    if (value === 'user' || value === 'personal') return 'user';
    if (value === 'organization' || value === 'org' || value === 'firm') return 'org';
    return 'org';
  }

  function formatConnectorScope(connector) {
    return normalizeConnectorScope(
      connector && (
        connector.connector_scope ||
        connector.scope ||
        (connector.manifest && connector.manifest.scope) ||
        (connector.metadata && connector.metadata.scope)
      )
    ) === 'user' ? 'Personal' : 'Firm';
  }

  function renderScopeBadge(connector) {
    var label = formatConnectorScope(connector);
    var color = label === 'Personal' ? 'blue' : 'gray';
    return '<lex-badge color="' + color + '" label="' + label + '" size="sm"></lex-badge>';
  }

  function connectorIdentity(connector) {
    connector = connector || {};
    return String(
      connector.connector_id ||
      connector.connector_type ||
      connector.id ||
      connector.name ||
      ''
    ).toLowerCase();
  }

  var VISIBLE_CONNECTOR_TERMS = [
    'quickbooks',
    'actionstep',
    'leadly',
    'google',
    'gmail',
    'microsoft',
    'office',
    'outlook',
    'onedrive',
    'sharepoint',
    'teams',
    'excel'
  ];

  function isVisibleConnector(connector) {
    var normalized = normalizeConnector(connector);
    var raw = normalized.raw || {};
    var identity = normalized.identity || connectorIdentity(raw);
    var name = String(normalized.name || '').trim().toLowerCase();
    var normalizedIdentity = String(identity || '').replace(/[_\s]+/g, '-').toLowerCase();
    var normalizedName = name.replace(/[_\s]+/g, '-');

    if (normalizedIdentity === 'google-drive' || normalizedName === 'google-drive') {
      return true;
    }

    var haystack = [
      normalized.id,
      identity,
      normalized.name,
      normalized.vendor,
      normalized.category,
      raw.connector_id,
      raw.connector_type,
      raw.source_type,
      raw.type,
      raw.auth_type,
      raw.authType
    ].join(' ').toLowerCase();

    return VISIBLE_CONNECTOR_TERMS.some(function (term) {
      return haystack.indexOf(term) !== -1;
    });
  }

  function getConnectorPinKey(connector) {
    var normalized = normalizeConnector(connector);
    return normalized.id || normalized.raw.connector_id || normalized.raw.connector_type || normalized.name || '';
  }

  function toggleConnectorPin(connectorId, event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }

    var connector = findConnectorById(connectorId);
    if (!connector) return;

    var key = getConnectorPinKey(connector);
    var index = pinnedConnectors.indexOf(key);
    if (index === -1) {
      pinnedConnectors = pinnedConnectors.concat(key);
    } else {
      pinnedConnectors = pinnedConnectors.filter(function (id) { return id !== key; });
    }
    savePinnedConnectors();
    renderConnectorTable();
  }

  function normalizeConnector(connector) {
    connector = connector || {};

    var manifest = connector.manifest || {};
    var metadata = connector.metadata || manifest.metadata || {};
    var auth = connector.auth || {};
    var id = connector.id || connector.connector_id || connector.connector_type || 'unknown';

    return {
      raw: connector,
      id: id,
      identity: connectorIdentity(connector),
      name: manifest.name || metadata.name || connector.name || connector.connector_name || 'Unknown Connector',
      description: manifest.description || metadata.description || connector.description || connector.connector_description || '',
      status: String(connector.status || connector.auth_status || '').toLowerCase(),
      category: manifest.category || metadata.category || connector.category || connector.connector_category || 'unknown',
      vendor: manifest.vendor || metadata.vendor || metadata.created_by || connector.vendor || '',
      auth_type: connector.auth_type || connector.authType || auth.type || 'unknown',
      connector_scope: normalizeConnectorScope(connector.connector_scope || connector.scope || manifest.scope || metadata.scope),
      version: connector.version || manifest.version || '1.0.0',
      logo_url: manifest.icon || connector.logo_url || connector.logo || connector.icon || null,
      tags: connector.tags || [],
      ui_entry_point: connector.ui_entry_point || null,
      ui_layout_id: connector.ui_layout_id || null,
      hasCustomUI: !!(connector.ui_entry_point && connector.manifest)
    };
  }

  function connectorRequiresSavedCredentialOrConfig(connector) {
    var normalized = normalizeConnector(connector);
    var authType = String(normalized.auth_type || '').toLowerCase();
    return authType === 'oauth2' || authType === 'oauth2_or_api_key' || authType === 'api_key';
  }

  function getConnectorStatusKey(connector, installedConnectors) {
    var normalized = normalizeConnector(connector);
    var rawStatus = normalized.status;

    if (rawStatus === 'coming_soon') return 'coming_soon';
    // The backend's status (LANA-AI connector-health.model connectionStatus)
    // decides; a saved setting alone is no connection.
    if (rawStatus === 'connected') return 'connected';
    if (rawStatus === 'reauthorization_required') return 'reauthorization_required';
    if (rawStatus === 'disconnected') return 'disconnected';
    return 'not_connected';
  }

  /**
   * The scope the connector package declares, read from its catalog entry:
   * 'user' when each person connects their own account, else 'org'.
   */
  function packageScope(catalogEntry) {
    var c = catalogEntry || {};
    var raw = c.connector_scope || c.scope || (c.manifest && c.manifest.scope) || (c.metadata && c.metadata.scope);
    return raw ? normalizeConnectorScope(raw) : 'org';
  }

  /** A firm row of a connector whose package is personal: a shared account. */
  function isFirmAccountOfPersonalPackage(row, catalogEntry) {
    return Boolean(row && isUuid(row.id)) &&
      normalizeConnectorScope(row.connector_scope) === 'org' &&
      packageScope(catalogEntry) === 'user';
  }

  function buildCombinedConnectorList(installedConnectors, catalogConnectors) {
    var combined = [];
    var seen = new Set();
    var catalogByKey = new Map();

    (catalogConnectors || []).forEach(function (connector) {
      var key = connectorIdentity(connector);
      if (key) {
        catalogByKey.set(key, connector);
      }
    });

    // A connector whose package is personal is listed as the viewer's own
    // connection. A firm row of it (a shared mailbox) is kept apart as
    // firm_account and opened only from its "Firm account (shared)" action:
    // opening Gmail used to open the firm row and sign it in (2026-12-11).
    var firmAccounts = new Map();
    var listed = (installedConnectors || []).filter(function (connector) {
      var key = connectorIdentity(connector);
      if (!key || !isFirmAccountOfPersonalPackage(connector, catalogByKey.get(key))) return true;
      firmAccounts.set(key, connector.firm_account ? connector.firm_account : connector);
      return false;
    });
    (installedConnectors || []).forEach(function (connector) {
      if (connector && connector.firm_account) firmAccounts.set(connectorIdentity(connector), connector.firm_account);
    });

    function isMissingDisplayValue(value) {
      if (value == null) return true;
      var normalized = String(value).trim().toLowerCase();
      return !normalized || normalized === 'unknown' || normalized === 'other';
    }

    function enrichInstalledConnector(connector) {
      var catalog = catalogByKey.get(connectorIdentity(connector));
      if (!catalog) return connector;

      var catalogNormalized = normalizeConnector(catalog);
      var connectorNormalized = normalizeConnector(connector);
      var mergedManifest = Object.assign(
        {},
        catalog.manifest || {},
        connector.manifest || {}
      );
      var mergedMetadata = Object.assign(
        {},
        catalog.metadata || (catalog.manifest && catalog.manifest.metadata) || {},
        connector.metadata || (connector.manifest && connector.manifest.metadata) || {}
      );

      return Object.assign({}, catalog, connector, {
        manifest: mergedManifest,
        metadata: mergedMetadata,
        category: isMissingDisplayValue(connectorNormalized.category)
          || connectorNormalized.category === connector.connector_type
          || connectorNormalized.category === connector.connector_id
          ? catalogNormalized.category
          : connectorNormalized.category,
        auth_type: isMissingDisplayValue(connectorNormalized.auth_type)
          ? catalogNormalized.auth_type
          : connectorNormalized.auth_type,
        authType: isMissingDisplayValue(connector.authType)
          ? catalogNormalized.auth_type
          : connector.authType,
        vendor: connectorNormalized.vendor || catalogNormalized.vendor,
        version: connector.version || catalog.version || catalogNormalized.version,
        description: connector.description || catalog.description || catalogNormalized.description,
        documentation_url: connector.documentation_url || catalog.documentation_url || catalogNormalized.raw.documentation_url,
        source: connector.source || 'installed'
      });
    }

    function addConnector(connector) {
      if (!connector) return;
      var key = connectorIdentity(connector);
      if (!key || seen.has(key)) return;
      seen.add(key);
      combined.push(enrichInstalledConnector(connector));
    }

    listed.forEach(addConnector);
    (catalogConnectors || []).forEach(addConnector);
    combined.forEach(function (connector) {
      var firm = firmAccounts.get(connectorIdentity(connector));
      if (firm) connector.firm_account = firm;
    });
    return combined.filter(isVisibleConnector);
  }

  function escapeHtml(value) {
    return Lex.Utils.escapeHtml(String(value == null ? '' : value));
  }

  function escapeAttribute(value) {
    return escapeHtml(value).replace(/'/g, '&#39;');
  }

  /**
   * A lapsed sign-in (status reauthorization_required) is reconnected. The
   * list's primary button and the details window take this one label and run
   * the same openConnectorEntry. The status alone decides it.
   */
  function reconnectLabel(status) {
    return status === 'reauthorization_required' ? 'Reconnect' : '';
  }

  function getConnectorAction(connector, installedConnectors) {
    var status = getConnectorStatusKey(connector, installedConnectors);

    if (status === 'coming_soon') return 'details';
    if (status === 'not_connected') return 'install';
    return 'open';
  }

  function isConnectWizardEnabled() {
    return !!(window.LanaConfig && window.LanaConfig.CONNECT_WIZARD_ENABLED === true &&
      window.Lex && window.Lex.ConnectWizard && typeof window.Lex.ConnectWizard.open === 'function');
  }

  // ── MCP servers (MCP_CONNECTORS_ENABLED, admins only) ───────────────
  // A third-party MCP server is its own row (the mcp-server package is
  // multi instance) and opens the MCP server panel, never the generic
  // viewer or wizard, which do not handle MCP rows.

  function mcpModel() {
    return window.McpConnectModel || null;
  }

  function isMcpVisible() {
    return !!(window.Lex && window.Lex.McpConnect && typeof window.Lex.McpConnect.isVisible === 'function' &&
      window.Lex.McpConnect.isVisible());
  }

  function isMcpConnector(connector) {
    var raw = connector || {};
    return String(raw.connector_id || raw.connector_type || '').toLowerCase() === 'mcp-server';
  }

  /** Generic connector rows without MCP servers (they are listed on their own). */
  function withoutMcpRows(connectors) {
    return (connectors || []).filter(function (connector) { return !isMcpConnector(connector); });
  }

  /** Data Connectors rows for the MCP servers the backend listed. */
  function mcpServerRows(servers) {
    var model = mcpModel();
    if (!model) return [];
    return (servers || []).filter(function (server) { return server && server.id; }).map(model.serverToConnectorRow);
  }

  function openMcpServerPanel(connectorId, event) {
    if (event) event.stopPropagation();
    var connector = findConnectorById(connectorId);
    if (!connector || !isMcpConnector(connector) || !isMcpVisible()) return;
    window.Lex.McpConnect.openPanel({
      sourceId: connector.id,
      serverName: connector.name,
      onClose: loadConnectors
    });
  }

  function openAddMcpServer() {
    if (!isMcpVisible() || !window.Lex.ConnectWizard) return;
    window.Lex.ConnectWizard.open({
      connectorType: 'mcp-server',
      onDone: loadConnectors,
      onOpenServer: function (detail) {
        if (!detail || !detail.sourceId) return;
        window.Lex.McpConnect.openPanel({ sourceId: detail.sourceId, onClose: loadConnectors });
      }
    });
  }

  function scrollToConnectorList() {
    var list = document.getElementById('connectorTableMount') || document.getElementById('connectorsContent');
    if (list) list.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function openLanaAbout(prompt) {
    var dock = document.querySelector('lex-lana-dock');
    if (dock && typeof dock.openWith === 'function') dock.openWith({ contextType: 'full_chat', prefillPrompt: prompt });
  }

  // The hero's "Add connector" menu: Import connector always, Add MCP server only
  // when the MCP UI is visible to this user.
  var ADD_MENU_IMPORT = { value: 'import', label: 'Import connector', icon: 'upload', description: 'Upload a connector package (.zip)' };
  var ADD_MENU_MCP = { value: 'mcp', label: 'Add MCP server', icon: 'plus', description: 'Connect a tool that speaks MCP' };

  function addMenuOptions() {
    return isMcpVisible() ? [ADD_MENU_IMPORT, ADD_MENU_MCP] : [ADD_MENU_IMPORT];
  }

  function syncMcpAction() {
    var menu = document.getElementById('dcAddMenu');
    if (!menu) return;
    menu.options = addMenuOptions();
  }

  /**
   * Where opening a connector goes: 'mcp_panel' (a third-party MCP server),
   * 'details' (coming soon), 'wizard' (Guided Connect, flag on and status
   * not_connected) or 'viewer' (the connector viewer, as before). A
   * disconnected row keeps its config, so it still opens the viewer, where
   * it is reconnected.
   */
  function connectorOpenRoute(connector, installedConnectors) {
    if (isMcpConnector(connector)) return 'mcp_panel';
    var status = getConnectorStatusKey(connector, installedConnectors);
    if (status === 'coming_soon') return 'details';
    if (status === 'not_connected' && isConnectWizardEnabled()) return 'wizard';
    return 'viewer';
  }

  function openConnectorEntry(connectorId) {
    var connector = findConnectorById(connectorId);
    if (!connector) return;

    var route = connectorOpenRoute(connector, currentInstalledConnectors);
    if (route === 'mcp_panel') {
      openMcpServerPanel(connectorId);
    } else if (route === 'details') {
      showConnectorDetails(connectorId, null);
    } else if (route === 'wizard') {
      openConnectWizard(connectorId);
    } else {
      openConnectorManage(connectorId);
    }
  }

  function handleConnectorRowSelection(connectorId) {
    openConnectorEntry(connectorId);
  }

  function getConnectorUpdateSlug(connector) {
    var normalized = normalizeConnector(connector);
    if (isMcpConnector(normalized.raw)) return '';
    return normalized.raw.connector_id || '';
  }

  function openConnectorUpdateModal(connectorId, event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }

    var connector = findConnectorById(connectorId);
    if (!connector) return;
    var normalized = normalizeConnector(connector);
    var slug = getConnectorUpdateSlug(connector);
    if (!slug) return;

    openImportConnectorModal({
      targetConnectorId: slug,
      targetConnectorName: normalized.name
    });
  }

  // ── Connector table ─────────────────────────────────────────────────

  /** Status vocabulary of this page, in filter order. */
  var CONNECTOR_STATUSES = {
    connected:       { label: 'Connected',       color: 'green' },
    needs_attention: { label: 'Needs attention', color: 'yellow' },
    reauthorization_required: { label: 'Reconnect needed', color: 'yellow' },
    not_connected: { label: 'Not connected', color: 'gray' },
    disconnected:  { label: 'Disconnected',  color: 'red' },
    coming_soon:   { label: 'Coming soon',   color: 'yellow' }
  };

  var FIRM_ACCOUNT_LABEL = 'Firm account (shared)';
  var INFO_ICON = '<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>';
  var PLUS_ICON = '<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14M5 12h14"></path></svg>';
  var UPDATE_ICON = '<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-3-6.7L21 8"></path><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 3v5h-5"></path></svg>';

  /**
   * One table row of raw values for a connector (docs/TABLE-STANDARD.md §5).
   * A connected row the health check flagged gets the status needs_attention,
   * so its badge, the Status filter and the sort agree. Its actions still come
   * from the connector itself, so it stays connected for Open and Sync.
   * @param {Object} connector
   * @param {Array} installedConnectors
   * @param {Array} pinned - pin keys
   */
  function mapConnectorRow(connector, installedConnectors, pinned) {
    var normalized = normalizeConnector(connector);
    var raw = normalized.raw || {};
    var pinKey = getConnectorPinKey(connector);
    var category = String(normalized.category || '').toLowerCase();
    var health = healthModule();
    var attention = health ? health.rowAttention(connectorHealth, [normalized.id, raw.id]) : null;
    // A personal row stands for the viewer's own connection of that connector.
    if (!attention && health && normalized.connector_scope === 'user' && typeof health.personalAttention === 'function') {
      attention = health.personalAttention(connectorHealth, raw.connector_id || raw.connector_type || normalized.id);
    }
    var status = getConnectorStatusKey(connector, installedConnectors);
    if (status === 'connected' && attention) status = 'needs_attention';
    return {
      id: String(normalized.id),
      pin_key: pinKey,
      pinned: pinKey && (pinned || []).indexOf(pinKey) !== -1 ? 'yes' : 'no',
      name: normalized.name,
      vendor: normalized.vendor || '',
      description: normalized.description || '',
      logo_url: normalized.logo_url || '',
      category: category === 'case' ? 'case_management' : category,
      auth_type: String(normalized.auth_type || '').toLowerCase(),
      scope: normalized.connector_scope,
      status: status,
      version: String(normalized.version || '').replace(/^v/i, ''),
      created_at: raw.created_at || raw.installed_at || '',
      update_slug: getConnectorUpdateSlug(connector),
      needs_attention: attention ? 'yes' : 'no',
      attention_reason: attention ? attention.reasonText : '',
      instance_slug: raw.multi_instance && raw.multi_instance.enabled === true ? String(raw.connector_id || '') : '',
      _raw: raw
    };
  }

  function currentViewer() {
    return analyticsPanel && window.LanaConnectionAnalytics.identity(api, canAddInstance());
  }

  function analyticsSource(id) {
    if (!analyticsViewer || analyticsViewer !== currentViewer()) return null;
    // A local setup can append a source before the server has listed it.
    if (analyticsInstalled !== currentInstalledConnectors) return null;
    var displayed = allAvailableConnectors.filter(function (row) { return row.id === id; });
    if (displayed.length !== 1 || !isVisibleConnector(displayed[0])) return null;
    return window.LanaConnectionAnalytics.groupFor(displayed[0], analyticsInstalled, analyticsViewer, analyticsCatalog);
  }

  /** Actions cell: Set up / Open (Reconnect for a lapsed sign-in) / View details, plus Update for packages. */
  function connectorActionsCell(row) {
    var safeName = escapeAttribute(row.name);
    if (isMcpConnector(row._raw)) {
      return '<lex-btn variant="primary" size="sm"' + window.LanaDomActions.on('click', 'openMcpServerPanel', [String(row.id), window.LanaDomActions.EVENT]) + '>Manage</lex-btn>';
    }
    var action = getConnectorAction(row._raw, currentInstalledConnectors);
    var reconnect = reconnectLabel(row.status);
    var details = '<lex-btn variant="ghost" size="sm" icon="true"' + window.LanaDomActions.on('click', 'showConnectorDetails', [String(row.id), window.LanaDomActions.EVENT]) + ' aria-label="View details of ' + safeName + '" title="View details">' + INFO_ICON + '</lex-btn>';
    var html;
    if (action === 'install') {
      html = '<lex-btn variant="primary" size="sm"' + window.LanaDomActions.on('click', 'installConnector', [String(row.id), window.LanaDomActions.EVENT]) + '>Set up</lex-btn>' + details;
    } else if (action === 'details') {
      html = '<lex-btn variant="ghost" size="sm"' + window.LanaDomActions.on('click', 'showConnectorDetails', [String(row.id), window.LanaDomActions.EVENT]) + '>View details</lex-btn>';
    } else if (reconnect) {
      html = '<lex-btn variant="primary" size="sm"' + window.LanaDomActions.on('click', 'openConnectorEntry', [String(row.id)]) + '>' + reconnect + '</lex-btn>' + details;
    } else {
      html = '<lex-btn variant="primary" size="sm"' + window.LanaDomActions.on('click', 'openConnectorManage', [String(row.id)]) + '>Open</lex-btn>' + details;
    }
    var source = analyticsSource(row.id);
    if (source && row.scope === 'org' && row._raw && row._raw.id === source.id) {
      html += '<lex-btn variant="ghost" size="sm"' +
        window.LanaDomActions.on('click', 'openConnectionAnalytics', [source.id], { stop: true }) +
        '>Analytics<span class="connector-table-sr-only"> for ' + escapeHtml(source.name) + '</span></lex-btn>';
    }
    if (row._raw && row._raw.firm_account) {
      html += '<lex-btn variant="ghost" size="sm"' + window.LanaDomActions.on('click', 'openFirmAccount', [String(row.id)]) + ' title="The firm\'s shared account">' + FIRM_ACCOUNT_LABEL + '</lex-btn>';
    }
    if (row.update_slug) {
      html += '<lex-btn variant="ghost" size="sm" icon="true"' + window.LanaDomActions.on('click', 'openConnectorUpdateModal', [String(row.id), window.LanaDomActions.EVENT]) + ' aria-label="Update ' + safeName + '" title="Update connector">' + UPDATE_ICON + '</lex-btn>';
    }
    if (row.instance_slug && canAddInstance()) {
      html += '<lex-btn variant="ghost" size="sm" icon="true"' + window.LanaDomActions.on('click', 'openAddInstanceModal', [String(row.id), window.LanaDomActions.EVENT]) + ' aria-label="Add another ' + safeName + '" title="Add another">' + PLUS_ICON + '</lex-btn>';
    }
    return html;
  }

  function connectorRows() {
    return allAvailableConnectors.map(function (connector) {
      return mapConnectorRow(connector, currentInstalledConnectors, pinnedConnectors);
    });
  }

  /** Mounts the table once, then refreshes its rows (keeping search, sort, filters, page). */
  function renderConnectorTable() {
    var shared = window.LanaConnectorTable;
    var mountEl = document.getElementById('connectorTableMount');
    if (!shared || !mountEl) return;
    if (connectorTable) {
      connectorTable.setRows(connectorRows());
      return;
    }
    if (connectorTablePromise) {
      connectorTablePromise.then(function () { if (connectorTable) connectorTable.setRows(connectorRows()); });
      return;
    }
    mountEl.innerHTML = shared.sectionMarkup({
      prefix: 'connectors',
      tableId: 'connectorsTable',
      title: 'Available to Configure',
      subtitle: 'Connector packages available in the local platform catalog',
      query: connectorTableStore.query
    });
    connectorTablePromise = shared.mount({
      prefix: 'connectors',
      tableId: 'connectorsTable',
      rows: connectorRows(),
      statuses: CONNECTOR_STATUSES,
      store: connectorTableStore,
      actionsCell: connectorActionsCell,
      onPinClick: function (pinKey) { toggleConnectorPin(pinKey, null); },
      onRowClick: function (row) { handleConnectorRowSelection(row.id); }
    }).then(function (controller) {
      connectorTable = controller;
      return controller;
    });
  }

  // ── Health, permission notices, Add another ─────────────────────────
  // js/shared/connector-health-view.js holds the copy and markup. The backend
  // decides health and re-auth; this page only shows what it returns.

  function healthModule() {
    return window.LanaConnectorHealthView || null;
  }

  /** The server checks connectors:credentials_manage; the button shows to admins only. */
  function canAddInstance() {
    return !!(window.Lex && window.Lex.Auth && typeof window.Lex.Auth.isAdmin === 'function' && window.Lex.Auth.isAdmin());
  }

  function renderHealthSummary() {
    var mount = document.getElementById('dcAttention');
    var view = healthModule();
    if (!mount) return;
    var html = view ? view.attentionMarkup(connectorHealth, { expanded: attentionExpanded }) : '';
    mount.innerHTML = html;
    if (html) mount.removeAttribute('hidden');
    else mount.setAttribute('hidden', '');
  }

  function renderReauthNotices() {
    var mount = document.getElementById('dcReauthNotices');
    var view = healthModule();
    if (!mount) return;
    var html = view ? view.reauthMarkup(view.reauthNotices(currentInstalledConnectors, view.readDismissed())) : '';
    mount.innerHTML = html;
    if (html) mount.removeAttribute('hidden');
    else mount.setAttribute('hidden', '');
  }

  /** Loads health on its own; a failure only hides the summary. */
  function loadConnectorHealth() {
    var view = healthModule();
    if (!view || typeof Connectors.getHealth !== 'function') return Promise.resolve(null);
    return Connectors.getHealth().then(function (payload) {
      connectorHealth = view.healthView(payload);
    }).catch(function (error) {
      console.warn('Connection health could not be loaded:', error && error.message);
      connectorHealth = null;
    }).then(function () {
      renderHealthSummary();
      if (connectorTable) connectorTable.setRows(connectorRows());
      return connectorHealth;
    });
  }

  /**
   * A pending account change (health reason account_change_pending): read
   * it and open the choice (js/shared/connector-account-change.js). After a
   * choice, say what happened and read health again.
   */
  function openAccountChange(sourceId) {
    var screens = window.LanaAccountChange;
    if (!screens || !sourceId) return Promise.resolve(null);
    return Promise.resolve().then(function () {
      return screens.openPending({
        api: api,
        sourceId: sourceId,
        onDone: function (result) {
          if (result && result.message) Lex.Toast.success(result.message);
          loadConnectorHealth();
        }
      });
    }).catch(function (error) {
      console.warn('Account change could not be loaded:', error && error.message);
      var model = window.LanaAccountChangeModel;
      Lex.Toast.error(error && error.status === 403 && model ? model.failureText(error) : "The account change couldn't be loaded. Try again in a moment.");
      return null;
    });
  }

  /** Reconnect / Open from the summary or a notice: the row's own open flow. */
  function openConnectionById(sourceId, connectorSlug) {
    var target = findConnectorById(sourceId) ? sourceId : connectorSlug;
    if (target) openConnectorManage(target);
  }

  /**
   * Setup needed (health setup_needed): the wizard's pick step for that field.
   * Without the wizard, the row's own open flow.
   */
  function openSetupPicker(sourceId, connectorSlug, field) {
    var target = findConnectorById(sourceId) ? sourceId : connectorSlug;
    if (!target) return;
    if (!isConnectWizardEnabled() || !findConnectorById(target)) {
      openConnectionById(sourceId, connectorSlug);
      return;
    }
    openConnectWizard(target, { startStep: 'pick', pickField: field });
  }

  function dismissReauthNotice(key) {
    var view = healthModule();
    if (!view || !key) return;
    view.rememberDismissed(key);
    renderReauthNotices();
  }

  function openAddInstanceModal(connectorId, event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    var view = healthModule();
    var connector = findConnectorById(connectorId);
    if (!view || !connector || !window.Lex || !window.Lex.Modal) return;
    var raw = normalizeConnector(connector).raw || {};
    var multi = raw.multi_instance || {};
    var slug = String(raw.connector_id || '');
    if (!multi.enabled || !slug) return;

    var form = view.instanceForm(normalizeConnector(connector).name, multi);
    var modal = Lex.Modal.open({
      heading: form.heading,
      size: 'sm',
      content: '<lex-input data-dc-instance-key label="' + escapeAttribute(form.label) + '" help="' + escapeAttribute(form.help) +
        '" placeholder="' + escapeAttribute(form.placeholder) + '" maxlength="100"></lex-input>',
      footerContent: '<lex-btn variant="secondary" data-dc-instance-cancel>Cancel</lex-btn>' +
        '<lex-btn variant="primary" data-dc-instance-submit>Add</lex-btn>'
    });
    var busy = false;
    var closeModal = function () {
      if (typeof modal.removeAfterClose === 'function') modal.removeAfterClose();
      else modal.open = false;
    };
    var input = function () { return modal.querySelector('[data-dc-instance-key]'); };
    var submit = function () {
      if (busy) return;
      var field = input();
      busy = true;
      view.submitInstance(Connectors, slug, field ? field.value : '').then(function (outcome) {
        busy = false;
        if (!outcome.ok) {
          if (field) field.error = outcome.error;
          return;
        }
        closeModal();
        Lex.Toast.success('Added ' + outcome.key + '.');
        loadConnectors();
      });
    };
    modal.addEventListener('click', function (e) {
      if (e.target.closest('[data-dc-instance-cancel]')) closeModal();
      else if (e.target.closest('[data-dc-instance-submit]')) submit();
    });
    modal.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.closest && e.target.closest('[data-dc-instance-key]')) {
        e.preventDefault();
        submit();
      }
    });
  }

  // ── Navigation ──────────────────────────────────────────────────────

  // A connection id (8-4-4-4-12). The pattern lacked its fourth group, so no
  // real id ever matched: every open went through configure instead of the
  // row it was opened on (found 2026-12-11).
  function isUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
  }

  function getCatalogConnectorSlug(connector, fallbackId) {
    if (!connector) return fallbackId || '';
    return connector.connector_id ||
      connector.connector_type ||
      connector.source_type ||
      connector.type ||
      connector.id ||
      fallbackId ||
      '';
  }

  function findInstalledSourceForSlug(slug, options, installed) {
    if (!slug) return null;
    var normalizedSlug = String(slug).toLowerCase();
    // A personal connector reuses only the viewer's own row, never the firm's.
    var personalOnly = Boolean(options && options.personalOnly);
    return (installed || currentInstalledConnectors).find(function (connector) {
      if (!connector || !isUuid(connector.id)) return false;
      if (personalOnly && normalizeConnectorScope(connector.connector_scope) !== 'user') return false;
      return [
        connector.connector_id,
        connector.connector_type,
        connector.source_type,
        connector.type
      ].some(function (value) {
        return value && String(value).toLowerCase() === normalizedSlug;
      });
    }) || null;
  }

  async function ensureConnectorIntegrationSource(connectorId) {
    var connector = findConnectorById(connectorId);
    if (!connector) {
      throw new Error('Connector not found');
    }

    var sourceId = isUuid(connector.id) ? connector.id : '';
    var catalogConnectorId = getCatalogConnectorSlug(connector, connectorId);
    var existingSource = findInstalledSourceForSlug(catalogConnectorId, { personalOnly: isPersonalEntry(connector) });

    if (!sourceId && existingSource) {
      sourceId = existingSource.id;
      connector = Object.assign({}, connector, existingSource, {
        connector_id: existingSource.connector_id || catalogConnectorId,
        connector_type: existingSource.connector_type || existingSource.connector_id || catalogConnectorId
      });
    }

    if (sourceId) {
      return {
        connector: connector,
        sourceId: sourceId,
        connectorType: catalogConnectorId || getCatalogConnectorSlug(connector, connectorId),
        connectorScope: normalizeConnectorScope(connector.connector_scope || connector.scope || (connector.manifest && connector.manifest.scope))
      };
    }

    var connectorName = (connector.manifest && connector.manifest.name) ||
      connector.name ||
      connector.connector_name ||
      formatText(catalogConnectorId);

    var result = await api.post('/api/v1/integrations/connectors/configure', {
      connector_type: catalogConnectorId,
      config: {}
    });

    sourceId = result && result.connector_id;
    if (!sourceId) {
      throw new Error('Connector source was not created');
    }

    var sourceConnector = Object.assign({}, connector, {
      id: sourceId,
      name: connectorName,
      connector_id: catalogConnectorId,
      connector_type: catalogConnectorId,
      connector_scope: normalizeConnectorScope(connector.connector_scope || connector.scope || (connector.manifest && connector.manifest.scope)),
      status: 'configured',
      auth_status: 'configured'
    });

    currentInstalledConnectors = currentInstalledConnectors.concat(sourceConnector);
    allConnectors = buildCombinedConnectorList(allConnectors.concat([sourceConnector]), allAvailableConnectors);

    return {
      connector: sourceConnector,
      sourceId: sourceId,
      connectorType: catalogConnectorId,
      connectorScope: normalizeConnectorScope(sourceConnector.connector_scope)
    };
  }

  function buildConnectorManageUrl(connectorId, resolvedContext) {
    var connector = findConnectorById(connectorId);
    var context = resolvedContext || null;
    var contextConnector = context && context.connector ? context.connector : connector;
    var catalogConnectorId = context
      ? context.connectorType
      : connector
        ? getCatalogConnectorSlug(connector, connectorId)
      : connectorId;
    var sourceId = context
      ? context.sourceId
      : connector && isUuid(connector.id)
        ? connector.id
        : '';
    var connectorScope = context
      ? context.connectorScope
      : connector
        ? normalizeConnectorScope(connector.connector_scope || connector.scope || (connector.manifest && connector.manifest.scope))
        : '';

    return buildCustomConnectorUIUrl(
      contextConnector && contextConnector.ui_entry_point ? contextConnector.ui_entry_point : '',
      contextConnector ? (contextConnector.name || contextConnector.connector_name || contextConnector.source_name || 'Connector') : 'Connector',
      sourceId,
      catalogConnectorId,
      connectorScope,
      Boolean(context && context.firmAccount)
    );
  }

  async function openConnectorManage(connectorId) {
    var target = findConnectorById(connectorId);
    if (target && isMcpConnector(target)) {
      openMcpServerPanel(connectorId);
      return;
    }
    try {
      var context = await ensureConnectorIntegrationSource(connectorId);
      var connector = context.connector;
      var url = buildConnectorManageUrl(connectorId, context);
      var connectorName = connector
        ? ((connector.manifest && connector.manifest.name) || connector.name || connector.connector_name || 'Connector Dashboard')
        : 'Connector Dashboard';

      if (!url) return;
      openConnectorDashboardModal(url, connectorName);
    } catch (error) {
      console.error('Failed to open connector dashboard:', error);
      Lex.Toast.error('Failed to open connector: ' + (error.message || 'Unknown error'));
    }
  }

  function openConnector(connectorId, category) {
    void category;
    openConnectorManage(connectorId);
  }

  /** A list entry for a personal connector (the viewer's own row, or its catalog entry). */
  function isPersonalEntry(connector) {
    var c = connector || {};
    return normalizeConnectorScope(c.connector_scope || c.scope || (c.manifest && c.manifest.scope)) === 'user';
  }

  /**
   * The firm's shared account of a personal connector, from its explicit
   * action only: the viewer opens on the firm row, labelled as such.
   */
  function openFirmAccount(connectorId) {
    var connector = findConnectorById(connectorId);
    var firm = connector && connector.firm_account;
    if (!firm || !isUuid(firm.id)) return;
    var context = {
      connector: firm,
      sourceId: firm.id,
      connectorType: getCatalogConnectorSlug(connector, connectorId),
      connectorScope: 'org',
      firmAccount: true
    };
    var name = (connector.manifest && connector.manifest.name) || connector.name || firm.connector_name || 'Connector Dashboard';
    openConnectorDashboardModal(buildConnectorManageUrl(connectorId, context), name);
  }

  // Open the viewer for a source the wizard created or already knows about.
  function openConnectorViewerForSource(connectorId, sourceId) {
    var connector = findConnectorById(connectorId);
    if (!connector || !sourceId) {
      openConnectorManage(connectorId);
      return;
    }
    var connectorType = getCatalogConnectorSlug(connector, connectorId);
    var context = {
      connector: connector,
      sourceId: sourceId,
      connectorType: connectorType,
      connectorScope: normalizeConnectorScope(connector.connector_scope || connector.scope || (connector.manifest && connector.manifest.scope))
    };
    var name = (connector.manifest && connector.manifest.name) || connector.name || connector.connector_name || 'Connector Dashboard';
    openConnectorDashboardModal(buildConnectorManageUrl(connectorId, context), name);
  }

  // Guided Connect (CONNECT_WIZARD_ENABLED). The wizard creates the source
  // row itself, on manual sync, so ensureConnectorIntegrationSource's silent
  // configure is not used on this path.
  function openConnectWizard(connectorId, startAt) {
    var connector = findConnectorById(connectorId);
    if (!connector) return;
    var normalized = normalizeConnector(connector);
    var connectorType = getCatalogConnectorSlug(connector, connectorId);
    var source = isUuid(connector.id) ? connector : findInstalledSourceForSlug(connectorType, { personalOnly: isPersonalEntry(connector) });
    var openViewer = function (detail) {
      var sourceId = (detail && detail.sourceId) || (source && source.id) || '';
      if (sourceId) openConnectorViewerForSource(connectorId, sourceId);
      else openConnectorManage(connectorId);
    };

    try {
      window.Lex.ConnectWizard.open({
        connectorType: connectorType,
        connectorName: normalized.name,
        source: source,
        onDone: loadConnectors,
        onAccountChanged: loadConnectors,
        onAdvanced: openViewer,
        onOpenConnector: openViewer,
        startStep: (startAt && startAt.startStep) || '',
        pickField: (startAt && startAt.pickField) || ''
      });
    } catch (error) {
      console.error('Failed to open the connect wizard:', error && error.message);
      openConnectorManage(connectorId);
    }
  }

  function buildCustomConnectorUIUrl(uiEntryPoint, connectorName, sourceId, connectorType, connectorScope, firmAccount) {
    var params = new URLSearchParams({
      ui: uiEntryPoint,
      name: connectorName,
      connectorId: connectorType || sourceId || '',
      connectorType: connectorType || '',
      sourceId: sourceId || '',
      connectorScope: connectorScope || '',
      chrome: 'embedded'
    });
    if (firmAccount) params.set('account', 'firm_shared');

    return 'integrations/connector-viewer.html?' + params.toString();
  }

  function openCustomConnectorUI(uiEntryPoint, connectorName, sourceId, connectorType, connectorScope) {
    openConnectorDashboardModal(
      buildCustomConnectorUIUrl(uiEntryPoint, connectorName, sourceId, connectorType, connectorScope || ''),
      connectorName || 'Connector Dashboard'
    );
  }

  function openConnectorDashboardModal(url, connectorName) {
    var modal = document.getElementById('connectorDashboardModal');
    if (!modal) return;
    // lex-modal copies its children when it upgrades; look the frame up now.
    var frame = document.getElementById('connectorDashboardFrame');
    if (!frame) return;

    // No modal header: the embedded page has its own header and Back button.
    modal.setAttribute('aria-label', connectorName || 'Connector dashboard');
    frame.src = url;
    modal.open = true;
  }

  // Unload the dashboard (stops its timers and requests) and close the modal.
  function closeConnectorDashboardModal() {
    var modal = document.getElementById('connectorDashboardModal');
    var frame = document.getElementById('connectorDashboardFrame');

    if (frame) frame.src = 'about:blank';
    if (modal) modal.open = false;
  }

  // ── Install connector ───────────────────────────────────────────────

  function installConnector(connectorId, evt) {
    var target = findConnectorById(connectorId);
    if (target && isMcpConnector(target)) {
      openMcpServerPanel(connectorId, evt);
      return;
    }
    if (target && connectorOpenRoute(target, currentInstalledConnectors) === 'wizard') {
      if (evt) evt.stopPropagation();
      openConnectWizard(connectorId);
      return;
    }

    var button = evt ? evt.target : null;
    if (button) {
      button.disabled = true;
      button.textContent = 'Installing...';
    }

    ConnectorRegistry.installConnector(connectorId).then(function (result) {
      if (result.success) {
        Lex.Toast.success(connectorId + ' is ready to configure.');
        var tid = setTimeout(function () {
          openConnectorManage(connectorId);
        }, 1000);
        _timeouts.push(tid);
      } else {
        Lex.Toast.error('Failed to install ' + connectorId);
      }
    }).catch(function (error) {
      console.error('Install error:', error);

      var errorMessage = error.message;
      if (errorMessage.includes('404')) {
        errorMessage = 'Connector catalog entry not found on the backend.';
      } else if (errorMessage.includes('fetch')) {
        errorMessage = 'Network error. Check your connection and try again.';
      }

      Lex.Toast.error('Setup failed: ' + errorMessage);

      if (button) {
        button.disabled = false;
        button.textContent = 'Set Up';
      }
    });
  }

  // ── Details modal ───────────────────────────────────────────────────

  function showConnectorDetails(connectorId, event) {
    if (event) event.stopPropagation();

    var connector = findConnectorById(connectorId);
    if (!connector) {
      console.error('Connector not found:', connectorId);
      return;
    }

    var nc = {
      id: connector.id || connector.connector_id || 'unknown',
      name: connector.name || connector.connector_name || 'Unknown Connector',
      description: connector.description || connector.connector_description || 'No description available',
      status: connector.status || connector.auth_status || 'disconnected',
      category: connector.category || connector.connector_category || 'unknown',
      logo_url: connector.logo_url || connector.logo || connector.icon || null,
      vendor: connector.vendor || null,
      auth_type: connector.auth_type || 'unknown',
      connector_scope: normalizeConnectorScope(connector.connector_scope || connector.scope || (connector.manifest && connector.manifest.scope)),
      capabilities: connector.capabilities || [],
      tags: connector.tags || [],
      documentation_url: connector.documentation_url || null
    };

    document.getElementById('detailsName').textContent = nc.name;
    document.getElementById('detailsVendor').textContent = nc.vendor || '';

    var logoEl = document.getElementById('detailsLogo');
    if (nc.logo_url) {
      logoEl.innerHTML = '<img src="' + escapeHtml(nc.logo_url) + '" alt="' + escapeHtml(nc.name) + '" class="w-12 h-12 object-contain">';
    } else {
      logoEl.innerHTML = '<span class="text-2xl font-bold" style="color:var(--lex-text-disabled)">' + escapeHtml(nc.name.charAt(0)) + '</span>';
    }

    var contentParts = [];

    contentParts.push('<div><h4 class="font-semibold mb-2" style="color:var(--lex-text-primary)">Description</h4><p style="color:var(--lex-text-secondary)">' + escapeHtml(nc.description) + '</p></div>');
    contentParts.push('<div><h4 class="font-semibold mb-2" style="color:var(--lex-text-primary)">Category</h4><span class="inline-flex items-center px-3 py-1 rounded-full text-sm" style="background:var(--lex-status-neutral-bg);color:var(--lex-status-neutral-text)">' + escapeHtml(formatText(nc.category)) + '</span></div>');

    var authTypeLabel = nc.auth_type === 'oauth2' ? 'OAuth 2.0' :
                        nc.auth_type === 'api_key' ? 'API Key' :
                        formatText(nc.auth_type);
    var authStyle = nc.auth_type === 'oauth2'
      ? 'background:var(--lex-status-info-bg);color:var(--lex-status-info-text)'
      : nc.auth_type === 'api_key'
        ? 'background:var(--lex-bg-accent-muted);color:var(--lex-text-accent)'
        : 'background:var(--lex-status-neutral-bg);color:var(--lex-status-neutral-text)';
    contentParts.push('<div><h4 class="font-semibold mb-2" style="color:var(--lex-text-primary)">Authentication</h4><span class="inline-flex items-center px-3 py-1 rounded-full text-sm" style="' + authStyle + '">' + escapeHtml(authTypeLabel) + '</span></div>');
    contentParts.push('<div><h4 class="font-semibold mb-2" style="color:var(--lex-text-primary)">Scope</h4>' + renderScopeBadge(nc) + '</div>');

    if (nc.capabilities && nc.capabilities.length > 0) {
      contentParts.push('<div><h4 class="font-semibold mb-2" style="color:var(--lex-text-primary)">Capabilities</h4><div class="flex flex-wrap gap-2">' +
        nc.capabilities.map(function (cap) {
          return '<span class="inline-flex items-center px-2 py-1 rounded text-sm" style="background:var(--lex-bg-accent-muted);color:var(--lex-text-accent)">' + escapeHtml(formatText(cap)) + '</span>';
        }).join('') +
      '</div></div>');
    }

    if (nc.tags && nc.tags.length > 0) {
      contentParts.push('<div><h4 class="font-semibold mb-2" style="color:var(--lex-text-primary)">Tags</h4><div class="flex flex-wrap gap-2">' +
        nc.tags.map(function (tag) {
          return '<span class="inline-flex items-center px-2 py-1 rounded text-sm" style="background:var(--lex-status-neutral-bg);color:var(--lex-status-neutral-text)">' + escapeHtml(tag) + '</span>';
        }).join('') +
      '</div></div>');
    }

    document.getElementById('detailsContent').innerHTML = contentParts.join('');

    var actionBtn = document.getElementById('detailsActionBtn');
    if (nc.status === 'coming_soon') {
      actionBtn.style.display = 'none';
    } else {
      actionBtn.style.display = 'block';
      var actionLabel = 'Connect';
      if (nc.status === 'connected') {
        actionLabel = 'Manage Connector';
      } else if (reconnectLabel(nc.status)) {
        actionLabel = reconnectLabel(nc.status);
      } else if (nc.status === 'installed') {
        actionLabel = 'Configure';
      }
      // lex-btn draws its button inside itself: textContent would wipe it.
      Lex.Utils.setLexButtonText(actionBtn, actionLabel);
      actionBtn.onclick = function () {
        closeDetailsModal();
        openConnectorEntry(nc.id);
      };
    }

    // Show the connector name through the lex-modal heading property, then open it.
    var detailsModal = document.getElementById('connectorDetailsModal');
    if (detailsModal) {
      detailsModal.heading = nc.name || 'Connector Details';
      detailsModal.open = true;
    }
  }

  function closeDetailsModal() {
    var modal = document.getElementById('connectorDetailsModal');
    if (modal) modal.open = false;
  }

  // ── Actions modal ───────────────────────────────────────────────────

  function showConnectorActionsModal(connectorId) {
    var connector = findConnectorById(connectorId);
    if (!connector) {
      console.error('Connector not found:', connectorId);
      return;
    }

    selectedConnectorForActions = connector;

    var connectorName = (connector.manifest && connector.manifest.name) || connector.name || connector.connector_name || 'Connector';
    document.getElementById('actionsConnectorName').textContent = connectorName;

    var modalIcon = document.getElementById('connectorActionsIcon');
    var logoUrl = (connector.manifest && connector.manifest.icon) || connector.logo_url || connector.logo || connector.icon;

    if (modalIcon) {
      if (logoUrl) {
        modalIcon.className = 'w-20 h-20 mx-auto mb-4 rounded-2xl flex items-center justify-center p-3';
        modalIcon.style.background = 'var(--lex-card-bg)';
        modalIcon.style.border = '2px solid var(--lex-border-default)';
        modalIcon.innerHTML = '<img src="' + escapeHtml(logoUrl) + '" alt="' + escapeHtml(connectorName) + '" class="w-full h-full object-contain">';
      } else {
        modalIcon.className = 'w-20 h-20 mx-auto mb-4 rounded-2xl flex items-center justify-center';
        modalIcon.style.background = 'var(--lex-bg-accent)';
        modalIcon.innerHTML = '<span class="text-3xl font-bold" style="color:var(--lex-text-on-accent)">' + escapeHtml(connectorName.charAt(0).toUpperCase()) + '</span>';
      }
    }

    // Show the connector name through the lex-modal heading property.
    var modal = document.getElementById('connectorActionsModal');
    if (modal) modal.heading = connectorName;

    var deleteButton = document.getElementById('actionDelete');
    deleteButton.style.display = 'flex';

    if (modal) {
      modal.open = true;
    }
  }

  function closeConnectorActionsModal(clearSelection) {
    if (clearSelection === undefined) clearSelection = true;
    // Suppress the lex-close handler when closing programmatically
    // without clearing selection (uninstall/delete flows need the connector).
    _suppressActionsClose = !clearSelection;
    var modal = document.getElementById('connectorActionsModal');
    if (modal) modal.open = false;
    if (clearSelection) {
      selectedConnectorForActions = null;
    }
  }

  function navigateToConnectorDashboard() {
    if (!selectedConnectorForActions) return;

    var connector = selectedConnectorForActions;
    var hasCustomUI = !!(connector.ui_entry_point && connector.manifest);

    closeConnectorActionsModal();

    if (hasCustomUI) {
      openCustomConnectorUI(
        connector.ui_entry_point,
        (connector.manifest && connector.manifest.name) || connector.name,
        connector.id || '',
        connector.connector_id || connector.connector_type || connector.id || '',
        normalizeConnectorScope(connector.connector_scope || connector.scope || (connector.manifest && connector.manifest.scope))
      );
    } else {
      openConnectorManage(connector.id);
    }
  }

  // ── Uninstall flow ──────────────────────────────────────────────────

  function uninstallConnector() {
    if (!selectedConnectorForActions) return;

    var connector = selectedConnectorForActions;
    var connectorName = (connector.manifest && connector.manifest.name) || connector.name || connector.connector_name || 'this connector';

    closeConnectorActionsModal(false);
    showUninstallConfirmModal(connectorName);
  }

  function showUninstallConfirmModal(connectorName) {
    var message = '<div class="space-y-3">' +
      '<p>Are you sure you want to uninstall <strong>' + Lex.Utils.escapeHtml(connectorName) + '</strong>?</p>' +
      '<div class="text-sm" style="background:var(--lex-status-warning-bg, #fefce8);border:1px solid var(--lex-status-warning, #ca8a04);border-radius:var(--lex-radius-md, 6px);padding:0.75rem;">' +
        '<p class="font-medium" style="color:var(--lex-status-warning-text, #713f12);">What will happen:</p>' +
        '<ul class="list-disc ml-4 mt-1" style="color:var(--lex-status-warning-text, #713f12);">' +
          '<li>The connector will stop syncing</li>' +
          '<li>OAuth tokens will be revoked</li>' +
          '<li>You can reinstall later</li>' +
        '</ul>' +
      '</div>' +
      '<label class="flex items-center gap-2 mt-3 cursor-pointer">' +
        '<input type="checkbox" id="purgeDataCheckbox" class="rounded border-gray-300">' +
        '<span class="text-sm text-gray-700">Also purge all synced data</span>' +
      '</label>' +
    '</div>';

    var confirmModal = Lex.Modal.confirm('Uninstall Connector', message, function () {
      // Scope the lookup to this dialog rather than querying the whole document.
      var purgeBox = confirmModal && confirmModal.querySelector('#purgeDataCheckbox');
      confirmUninstallConnector(Boolean(purgeBox && purgeBox.checked));
    }, { variant: 'default', confirmText: 'Uninstall', cancelText: 'Cancel', size: 'sm' });
  }

  function confirmUninstallConnector(purgeData) {
    if (!selectedConnectorForActions) return;

    var connector = selectedConnectorForActions;
    var connectorName = (connector.manifest && connector.manifest.name) || connector.name || connector.connector_name || 'this connector';
    var connectorType = connector.connector_id || connector.source_type || connector.id;

    // If purge requested, delete data first, then uninstall
    var purgePromise = purgeData
      ? api.delete('/api/connectors/' + connectorType + '/data/purge')
      : Promise.resolve();

    purgePromise.then(function () {
      return api.delete('/api/v1/integrations/connectors/' + connector.id);
    }).then(function () {
      var msg = connectorName + ' has been uninstalled';
      if (purgeData) msg += ' and all synced data purged';
      Lex.Toast.success(msg);
      selectedConnectorForActions = null;
      loadConnectors();
    }).catch(function (error) {
      console.error('Uninstall error:', error);
      Lex.Toast.error('Failed to uninstall connector: ' + error.message);
      selectedConnectorForActions = null;
    });
  }

  // ── Delete flow ─────────────────────────────────────────────────────

  function deleteConnector() {
    if (!selectedConnectorForActions) return;

    var connector = selectedConnectorForActions;
    var connectorName = (connector.manifest && connector.manifest.name) || connector.name || connector.connector_name || 'this connector';

    closeConnectorActionsModal(false);
    showDeleteConfirmModal(connectorName);
  }

  function showDeleteConfirmModal(connectorName) {
    var message = '<div class="space-y-3">' +
      '<p>Are you sure you want to permanently delete <strong>' + Lex.Utils.escapeHtml(connectorName) + '</strong>?</p>' +
      '<div class="text-sm" style="background:var(--lex-status-danger-bg, #fef2f2);border:1px solid var(--lex-status-danger, #dc2626);border-radius:var(--lex-radius-md, 6px);padding:0.75rem;">' +
        '<p class="font-medium" style="color:var(--lex-status-danger-text, #7f1d1d);">This will permanently remove:</p>' +
        '<ul class="list-disc ml-4 mt-1" style="color:var(--lex-status-danger-text, #7f1d1d);">' +
          '<li>All connector configuration</li>' +
          '<li>All synced data</li>' +
          '<li>All custom UI files</li>' +
          '<li>All integration history</li>' +
        '</ul>' +
      '</div>' +
    '</div>';

    Lex.Modal.confirm('Delete Connector', message, function () {
      confirmDeleteConnector();
    }, { variant: 'danger', confirmText: 'Delete Permanently', cancelText: 'Cancel', size: 'sm' });
  }

  function confirmDeleteConnector() {
    if (!selectedConnectorForActions) return;

    var connector = selectedConnectorForActions;
    var connectorName = (connector.manifest && connector.manifest.name) || connector.name || connector.connector_name || 'this connector';

    // The Lex.Modal.confirm() dialog auto-closes on confirm — no explicit close needed.

    // permanent=true triggers a hard-delete on the backend: the integration_sources
    // row plus all associated connector_data, connector_sync_logs, and entity_links
    // rows are removed inside a transaction. This is irreversible.
    // confirmUninstallConnector() calls the same endpoint WITHOUT this parameter,
    // which performs a soft-delete (is_active = false) — keeping the record.
    api.delete('/api/v1/integrations/connectors/' + connector.id + '?permanent=true').then(function () {
      Lex.Toast.success(connectorName + ' has been permanently deleted');
      selectedConnectorForActions = null;
      loadConnectors();
    }).catch(function (error) {
      console.error('Delete error:', error);
      Lex.Toast.error('Failed to delete connector: ' + error.message);
      selectedConnectorForActions = null;
    });
  }

  // ── Page refresh ────────────────────────────────────────────────────

  function refreshConnectorsPage() {
    loadConnectors();
  }

  // One reload at a time: a focus and a sign-in message arriving together
  // load the list once.
  var connectionsReload = null;
  function reloadConnectionsOnce() {
    if (connectionsReload) return connectionsReload;
    connectionsReload = Promise.resolve(loadConnectors({ quiet: true })).catch(function (error) {
      console.warn('Connectors could not be reloaded:', error && error.message);
    }).then(function () {
      connectionsReload = null;
    });
    return connectionsReload;
  }

  // Topbar refresh button
  document.addEventListener('lex-refresh', function (e) {
    e.preventDefault();
    refreshConnectorsPage();
  });

  // ── Main data loader ────────────────────────────────────────────────

  function loadConnectors(options) {
    var connectorsLoading = document.getElementById('connectorsLoading');
    var connectorsContent = document.getElementById('connectorsContent');

    if (!connectorsLoading || !connectorsContent) return null;
    var loadId = ++connectorLoad;
    if (analyticsPanel) analyticsPanel.close();
    analyticsViewer = analyticsInstalled = analyticsCatalog = null;
    var viewer = currentViewer();

    // Show loading, hide content (a background reload keeps the list on screen)
    if (!(options && options.quiet === true)) {
      connectorsLoading.classList.remove('hidden');
      connectorsContent.classList.add('hidden');
    }

    syncMcpAction();
    var mcpVisible = isMcpVisible();
    loadConnectorHealth();

    return Promise.allSettled([
      Connectors.getAll(),
      ConnectorRegistry.getCatalog(),
      mcpVisible ? Connectors.mcpListServers() : Promise.resolve([])
    ]).then(function (results) {
      if (loadId !== connectorLoad) return;
      var installedData = results[0];
      var registryData = results[1];
      var mcpData = results[2];

      var installedConnectors = [];
      var mcpRows = mcpVisible && mcpData.status === 'fulfilled' ? mcpServerRows(mcpData.value) : [];
      if (mcpVisible && mcpData.status !== 'fulfilled') {
        console.warn('MCP servers could not be loaded:', mcpData.reason && mcpData.reason.message);
      }

      if (installedData.status === 'fulfilled') {
        installedConnectors = withoutMcpRows(installedData.value.connectors || []);
        allConnectors = installedConnectors.slice();
      } else {
        console.error('Failed to fetch installed connectors:', installedData.reason);
        Lex.Toast.warning('Could not load installed connectors. Showing catalog connectors only.');
      }

      // Process catalog connectors
      var availableSection = document.getElementById('availableConnectorsSection');
      if (registryData.status === 'fulfilled') {
        var availableConnectors = withoutMcpRows(registryData.value.connectors || []);

        var combined = buildCombinedConnectorList(installedConnectors, availableConnectors);
        allAvailableConnectors = combined.concat(mcpRows);
        currentInstalledConnectors = installedConnectors;
        if (installedData.status === 'fulfilled' && viewer && viewer === currentViewer()) {
          analyticsInstalled = currentInstalledConnectors;
          analyticsCatalog = availableConnectors;
          analyticsViewer = viewer;
        }
        allConnectors = buildCombinedConnectorList(allConnectors, combined).concat(mcpRows);
        renderConnectorTable();
        if (availableSection) availableSection.classList.remove('hidden');
      } else {
        console.warn('Connector catalog unavailable:', registryData.reason);

        allAvailableConnectors = installedConnectors.concat(mcpRows);
        currentInstalledConnectors = installedConnectors;
        allConnectors = allConnectors.concat(mcpRows);
        renderConnectorTable();
        if (availableSection) availableSection.classList.remove('hidden');
      }

      if (analyticsPanel) analyticsPanel.revalidate();
      renderReauthNotices();
      connectorsLoading.classList.add('hidden');
      connectorsContent.classList.remove('hidden');
    }).catch(function (error) {
      connectorsLoading.classList.add('hidden');
      connectorsContent.classList.remove('hidden');
      Lex.Toast.error('Failed to load connectors');
      console.error(error);
    });
  }

  // ── Import connector ────────────────────────────────────────────────

  function openImportConnectorModal(opts) {
    var modal = document.getElementById('importConnectorModal');
    if (!modal) return;
    opts = opts || {};
    importTargetConnectorId = opts.targetConnectorId || null;
    importTargetConnectorName = opts.targetConnectorName || null;
    clearConnectorFile();
    applyImportConnectorModalContext();
    modal.open = true;
  }

  function closeImportConnectorModal() {
    var modal = document.getElementById('importConnectorModal');
    if (!modal) return;
    modal.open = false;
    importTargetConnectorId = null;
    importTargetConnectorName = null;
    clearConnectorFile();
    applyImportConnectorModalContext();
  }

  function applyImportConnectorModalContext() {
    var modal = document.getElementById('importConnectorModal');
    var titleEl = document.getElementById('importConnectorContextTitle');
    var descriptionEl = document.getElementById('importConnectorContextDescription');
    var buttonLabelEl = document.getElementById('importConnectorBtnLabel');

    if (importTargetConnectorId && importTargetConnectorName) {
      if (modal) modal.setAttribute('heading', 'Update ' + importTargetConnectorName);
      if (titleEl) titleEl.textContent = 'Update ' + importTargetConnectorName;
      if (descriptionEl) {
        descriptionEl.innerHTML =
          'Upload a ZIP package to update <strong>' + escapeHtml(importTargetConnectorName) + '</strong>. ' +
          'The backend will validate that the manifest matches this connector before replacing the current package.';
      }
      if (buttonLabelEl) buttonLabelEl.textContent = 'Upload Update';
      return;
    }

    if (modal) modal.setAttribute('heading', 'Import Connector Configuration');
    if (titleEl) titleEl.textContent = 'Import Custom Connector';
    if (descriptionEl) {
      descriptionEl.textContent = 'Upload a ZIP package containing your connector configuration (manifest.json, connector.json) and UI files (HTML/CSS/JS). The package must follow the connector schema with metadata, authentication, API endpoints, and UI assets.';
    }
    if (buttonLabelEl) buttonLabelEl.textContent = 'Import Connector';
  }

  function handleConnectorFileSelect(event) {
    var file = event.target.files[0];
    if (!file) return;

    if (file.type !== 'application/zip' &&
        file.type !== 'application/x-zip-compressed' &&
        !file.name.endsWith('.zip')) {
      Lex.Toast.error('Please select a valid ZIP file');
      return;
    }

    var maxSize = 20 * 1024 * 1024;
    if (file.size > maxSize) {
      Lex.Toast.error('File size exceeds 20MB limit');
      return;
    }

    selectedConnectorFile = file;
    displayFileInfo(file);
    showValidationSuccess('ZIP file selected. Ready to upload to backend for validation.');

    var importBtn = document.getElementById('importConnectorBtn');
    if (importBtn) importBtn.disabled = false;
  }

  function displayFileInfo(file) {
    var filePreviewSection = document.getElementById('filePreviewSection');
    var fileNameEl = document.getElementById('fileName');
    var fileSizeEl = document.getElementById('fileSize');

    if (fileNameEl) fileNameEl.textContent = file.name;
    if (fileSizeEl) fileSizeEl.textContent = formatFileSize(file.size);
    if (filePreviewSection) filePreviewSection.classList.remove('hidden');
  }

  function validateConnectorConfig(config) {
    var importBtn = document.getElementById('importConnectorBtn');
    var errors = [];
    var warnings = [];

    if (!config.id) errors.push('Missing required field: id');
    if (!config.name) errors.push('Missing required field: name');
    if (!config.version) errors.push('Missing required field: version');
    if (!config.category) errors.push('Missing required field: category');

    if (!config.auth || !config.auth.type) {
      errors.push('Missing required field: auth.type');
    } else {
      if (config.auth.type === 'oauth2') {
        if (!config.auth.oauth2 || !config.auth.oauth2.authorization_url) errors.push('OAuth2 requires authorization_url');
        if (!config.auth.oauth2 || !config.auth.oauth2.token_url) errors.push('OAuth2 requires token_url');
        if (!config.auth.oauth2 || !config.auth.oauth2.scopes) warnings.push('OAuth2 scopes not specified');
      } else if (config.auth.type === 'api_key') {
        if (!config.auth.api_key || !config.auth.api_key.location) errors.push('API key requires location (header/query)');
        if (!config.auth.api_key || !config.auth.api_key.key_name) errors.push('API key requires key_name');
      }
    }

    if (!config.api || !config.api.base_url) errors.push('Missing required field: api.base_url');
    if (!config.api || !config.api.endpoints || Object.keys(config.api.endpoints).length === 0) warnings.push('No API endpoints defined');
    if (!config.transform) warnings.push('No data transformation mapping defined');
    if (!config.sync) warnings.push('No sync strategy defined');

    if (errors.length > 0) {
      showValidationError('Validation failed:\n' + errors.join('\n'));
      if (importBtn) importBtn.disabled = true;
    } else if (warnings.length > 0) {
      showValidationWarning('Validation passed with warnings:\n' + warnings.join('\n'));
      if (importBtn) importBtn.disabled = false;
    } else {
      showValidationSuccess('Configuration is valid and ready to import');
      if (importBtn) importBtn.disabled = false;
    }
  }

  function showValidationError(message) {
    var el = document.getElementById('validationStatus');
    if (!el) return;
    el.innerHTML = '<div class="rounded-lg p-4" style="background:var(--lex-status-danger-bg);border:1px solid var(--lex-status-danger)"><div class="flex gap-3"><svg class="w-5 h-5 flex-shrink-0 mt-0.5" style="color:var(--lex-icon-danger)" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg><div><h4 class="text-sm font-semibold mb-1" style="color:var(--lex-status-danger-text)">Validation Error</h4><p class="text-sm whitespace-pre-line" style="color:var(--lex-status-danger-text)">' + message + '</p></div></div></div>';
  }

  function showValidationWarning(message) {
    var el = document.getElementById('validationStatus');
    if (!el) return;
    el.innerHTML = '<div class="rounded-lg p-4" style="background:var(--lex-status-warning-bg);border:1px solid var(--lex-status-warning)"><div class="flex gap-3"><svg class="w-5 h-5 flex-shrink-0 mt-0.5" style="color:var(--lex-icon-warning)" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg><div><h4 class="text-sm font-semibold mb-1" style="color:var(--lex-status-warning-text)">Validation Warning</h4><p class="text-sm whitespace-pre-line" style="color:var(--lex-status-warning-text)">' + message + '</p></div></div></div>';
  }

  function showValidationSuccess(message) {
    var el = document.getElementById('validationStatus');
    if (!el) return;
    el.innerHTML = '<div class="rounded-lg p-4" style="background:var(--lex-status-success-bg);border:1px solid var(--lex-status-success)"><div class="flex gap-3"><svg class="w-5 h-5 flex-shrink-0 mt-0.5" style="color:var(--lex-icon-success)" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg><div><h4 class="text-sm font-semibold mb-1" style="color:var(--lex-status-success-text)">Valid Configuration</h4><p class="text-sm" style="color:var(--lex-status-success-text)">' + message + '</p></div></div></div>';
  }

  function clearConnectorFile() {
    selectedConnectorFile = null;
    parsedConnectorConfig = null;

    var fileInput = document.getElementById('connectorFileInput');
    var filePreview = document.getElementById('filePreviewSection');
    var validationStatus = document.getElementById('validationStatus');
    var importBtn = document.getElementById('importConnectorBtn');

    if (fileInput) fileInput.value = '';
    if (filePreview) filePreview.classList.add('hidden');
    if (validationStatus) validationStatus.innerHTML = '';
    if (importBtn) importBtn.disabled = true;
  }

  function confirmImportConnector() {
    if (!selectedConnectorFile) {
      Lex.Toast.error('No connector ZIP file selected');
      return;
    }

    var importBtn = document.getElementById('importConnectorBtn');
    var originalBtnText = importBtn ? importBtn.innerHTML : '';

    if (importBtn) {
      importBtn.disabled = true;
      importBtn.innerHTML =
        '<svg class="w-4 h-4 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">' +
          '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>' +
        '</svg>' +
        '<span>Uploading...</span>';
    }

    var formData = new FormData();
    formData.append('connector_zip', selectedConnectorFile);
    if (importTargetConnectorId) {
      formData.append('target_connector_id', importTargetConnectorId);
    }

    api.post('/api/v1/generic-connectors/import', formData).then(function (result) {
      if (result && result.success) {
        var connectorName = importTargetConnectorName || result.connector_name || selectedConnectorFile.name;
        Lex.Toast.success(importTargetConnectorId
          ? 'Connector "' + connectorName + '" updated successfully!'
          : 'Connector "' + connectorName + '" imported successfully!');

        if (result.violations && result.violations.length > 0) {
          var tid = setTimeout(function () {
            Lex.Toast.warning('Security scan found ' + result.violations.length + ' warnings. Check logs for details.');
          }, 1500);
          _timeouts.push(tid);
        }

        closeImportConnectorModal();

        var tid2 = setTimeout(function () {
          loadConnectors();
        }, 2000);
        _timeouts.push(tid2);
      } else {
        throw new Error((result && (result.error || result.message)) || 'Failed to import connector');
      }
    }).catch(function (error) {
      console.error('Import error:', error);

      var errorMessage = error.message || '';
      if (errorMessage.includes('404')) {
        errorMessage = 'Import endpoint not available. Contact your administrator.';
      } else if (errorMessage.includes('401') || errorMessage.includes('403')) {
        errorMessage = 'You do not have permission to import connectors. Admin access required.';
      } else if (errorMessage.includes('413')) {
        errorMessage = 'File too large. Maximum size is 20MB.';
      } else if (errorMessage.includes('400')) {
        errorMessage = 'Invalid connector package. Please check the ZIP file structure.';
      } else if (errorMessage.includes('security')) {
        errorMessage = 'Security validation failed. ' + errorMessage;
      } else if (errorMessage.includes('fetch') || errorMessage.includes('network') || !errorMessage) {
        errorMessage = 'Network error. Check your connection and try again.';
      }

      Lex.Toast.error('Import failed: ' + errorMessage);

      if (importBtn) {
        importBtn.disabled = false;
        importBtn.innerHTML = originalBtnText;
      }
    });
  }

  // ── Connector accounts (GAP-10: set default for template engine) ───

  /**
   * Opens the Manage Accounts modal and loads sources for the currently
   * selected connector. The modal lists every integration_sources row
   * sharing the same connector_id slug, allowing the user to mark one
   * as the default for template-engine resolution.
   */
  function showConnectorAccountsModal() {
    if (!selectedConnectorForActions) return;

    // Close the actions modal first
    closeConnectorActionsModal(false);

    var modal = document.getElementById('connectorAccountsModal');
    if (!modal) return;

    // Reset to loading state
    var listEl = document.getElementById('connectorAccountsList');
    if (listEl) {
      listEl.innerHTML =
        '<div class="flex items-center justify-center py-8"><lex-spinner size="sm"></lex-spinner></div>';
    }

    modal.open = true;

    loadConnectorAccounts();
  }

  /**
   * Fetches all integration_sources rows for the connector slug of the
   * currently selected connector and renders them as account rows.
   * Each row has a "Set as default" button that calls setConnectorDefault().
   */
  function loadConnectorAccounts() {
    if (!selectedConnectorForActions) return;

    var connector = selectedConnectorForActions;
    var connectorSlug = String(
      connector.connector_id || connector.connector_type || connector.id || ''
    ).toLowerCase();

    var listEl = document.getElementById('connectorAccountsList');
    if (!listEl) return;

    api.get('/api/v1/integrations/sources?connector_id=' + encodeURIComponent(connectorSlug))
      .then(function (data) {
        var sources = (data && (data.sources || data.data || data)) || [];

        // Normalize: accept plain array or { sources: [] }
        if (!Array.isArray(sources)) {
          sources = [];
        }

        if (sources.length === 0) {
          listEl.innerHTML =
            '<p class="text-sm text-center py-6" style="color:var(--lex-text-tertiary)">No connected accounts found for this connector.</p>';
          return;
        }

        listEl.innerHTML = sources.map(function (source) {
          return renderAccountRow(source, connectorSlug);
        }).join('');
      })
      .catch(function (error) {
        console.error('Failed to load connector accounts:', error);
        listEl.innerHTML =
          '<p class="text-sm text-center py-6" style="color:var(--lex-status-danger-text)">Failed to load accounts. Please try again.</p>';
      });
  }

  /**
   * Renders a single integration_sources row inside the accounts modal.
   * @param {Object} source - integration_sources row
   * @param {string} connectorSlug - connector_id slug (for context only)
   * @returns {string} HTML string
   */
  function renderAccountRow(source, connectorSlug) {
    void connectorSlug; // available for future use

    var isDefault = source.is_default === true;
    var authStatus = source.auth_status || 'unknown';
    var sourceName = Lex.Utils.escapeHtml(source.source_name || source.connector_name || 'Unnamed account');
    var sourceId = source.id || '';

    var statusColorMap = {
      active: 'green',
      connected: 'green',
      error: 'red',
      expired: 'yellow',
      disconnected: 'gray'
    };
    var statusColor = statusColorMap[authStatus] || 'gray';
    var statusLabel = authStatus.charAt(0).toUpperCase() + authStatus.slice(1);

    var defaultBadge = isDefault
      ? '<lex-badge color="indigo" label="Default" size="sm"></lex-badge>'
      : '';

    var setDefaultBtn = isDefault
      ? '<span class="text-xs" style="color:var(--lex-text-tertiary)">Default account</span>'
      : '<lex-btn variant="ghost" size="sm"' + window.LanaDomActions.on('click', 'setConnectorDefault', [String(sourceId)]) + '>Set as default</lex-btn>';

    return '<div class="flex items-center gap-3 px-4 py-3 rounded-xl" style="background:var(--lex-card-bg);border:1px solid var(--lex-card-border)">' +
      '<div class="flex-1 min-w-0">' +
        '<div class="flex items-center gap-2 flex-wrap">' +
          '<span class="font-medium text-sm" style="color:var(--lex-text-primary)">' + sourceName + '</span>' +
          defaultBadge +
        '</div>' +
        '<div class="flex items-center gap-2 mt-1">' +
          '<lex-badge color="' + statusColor + '" label="' + statusLabel + '" size="sm"></lex-badge>' +
        '</div>' +
      '</div>' +
      '<div class="flex-shrink-0">' +
        setDefaultBtn +
      '</div>' +
    '</div>';
  }

  /**
   * Calls PATCH /api/v1/integrations/sources/:id/default to mark a
   * source as the default account for its connector slug.
   * @param {string} sourceId - UUID of the integration_sources row
   */
  function setConnectorDefault(sourceId) {
    if (!sourceId) return;

    api.patch('/api/v1/integrations/sources/' + encodeURIComponent(sourceId) + '/default', {
      is_default: true
    }).then(function (result) {
      // Backend returns { success: true, data: { source_name, ... } }
      var row = (result && result.data) || result || {};
      var name = row.source_name || row.connector_name || 'Account';
      Lex.Toast.success(name + ' set as the default account.');
      // Reload the list so the UI reflects the new default
      loadConnectorAccounts();
    }).catch(function (error) {
      console.error('Failed to set default account:', error);
      Lex.Toast.error('Failed to set default: ' + (error.message || 'Unknown error'));
    });
  }

  function closeConnectorAccountsModal() {
    var modal = document.getElementById('connectorAccountsModal');
    if (modal) modal.open = false;
  }

  // ── Update connector (reimport ZIP without deleting data) ──────────

  function updateConnector() {
    if (!selectedConnectorForActions) {
      Lex.Toast.error('No connector selected');
      return;
    }
    // Close the actions modal and trigger the hidden file input
    closeConnectorActionsModal(false);
    var fileInput = document.getElementById('updateConnectorFileInput');
    if (fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  }

  function handleUpdateConnectorFile(event) {
    var file = event.target.files[0];
    if (!file) {
      selectedConnectorForActions = null;
      return;
    }

    var connectorName = selectedConnectorForActions
      ? ((selectedConnectorForActions.manifest && selectedConnectorForActions.manifest.name) || selectedConnectorForActions.name || 'Connector')
      : 'Connector';
    var targetSlug = selectedConnectorForActions ? getConnectorUpdateSlug(selectedConnectorForActions) : null;

    Lex.Toast.info('Updating ' + connectorName + '...');

    var formData = new FormData();
    formData.append('connector_zip', file);
    if (targetSlug) {
      formData.append('target_connector_id', targetSlug);
    }

    api.post('/api/v1/generic-connectors/import', formData).then(function (result) {
      if (result && result.success) {
        Lex.Toast.success(connectorName + ' updated successfully!');
        selectedConnectorForActions = null;
        var tid = setTimeout(function () {
          loadConnectors();
        }, 1500);
        _timeouts.push(tid);
      } else {
        throw new Error((result && (result.error || result.message)) || 'Failed to update connector');
      }
    }).catch(function (error) {
      console.error('Update connector error:', error);
      var errorMessage = error.message || 'Unknown error';
      if (errorMessage.indexOf('400') !== -1) {
        errorMessage = 'Invalid connector package. Please check the ZIP file structure.';
      } else if (errorMessage.indexOf('401') !== -1 || errorMessage.indexOf('403') !== -1) {
        errorMessage = 'You do not have permission to update connectors. Admin access required.';
      } else if (errorMessage.indexOf('413') !== -1) {
        errorMessage = 'File too large. Maximum size is 20MB.';
      }
      Lex.Toast.error('Update failed: ' + errorMessage);
      selectedConnectorForActions = null;
    });
  }

  // ── Drag and drop ───────────────────────────────────────────────────

  function preventDefaults(e) {
    e.preventDefault();
    e.stopPropagation();
  }

  function setupDragAndDrop() {
    var dropZone = document.getElementById('importDropZone');
    if (!dropZone) return;

    var dragEvents = ['dragenter', 'dragover', 'dragleave', 'drop'];
    dragEvents.forEach(function (eventName) {
      dropZone.addEventListener(eventName, preventDefaults, false);
    });

    var highlightEvents = ['dragenter', 'dragover'];
    highlightEvents.forEach(function (eventName) {
      dropZone.addEventListener(eventName, function () {
        dropZone.style.borderColor = 'var(--lex-border-accent)';
        dropZone.style.background = 'var(--lex-bg-accent-soft)';
      }, false);
    });

    var unhighlightEvents = ['dragleave', 'drop'];
    unhighlightEvents.forEach(function (eventName) {
      dropZone.addEventListener(eventName, function () {
        dropZone.style.borderColor = '';
        dropZone.style.background = '';
      }, false);
    });

    dropZone.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      var files = dt.files;

      if (files.length > 0) {
        handleConnectorFileSelect({ target: { files: [files[0]] } });
      }
    }, false);
  }

  // ── Event wiring ────────────────────────────────────────────────────

  function handleEscapeKey(e) {
    // lex-modal components handle Escape natively — no manual close needed here.
    // This handler is kept for any future non-lex-modal overlay logic.
    void e;
  }

  function setupEventListeners() {
    // Escape key tracking (lex-modal handles Escape natively; handler is a no-op but kept
    // for the trackDocListener cleanup pattern so no listeners leak on page leave).
    trackDocListener('keydown', handleEscapeKey);

    // All modal backdrop click handling is now delegated to lex-modal (close-on-overlay).
    // No manual click-on-backdrop wiring needed for the converted modals.

    // Actions modal — clear state when closed via overlay click or Escape.
    // lex-modal fires 'lex-close' on any close; _suppressActionsClose is set by
    // closeConnectorActionsModal(false) to prevent clearing during uninstall/delete
    // flows that need selectedConnectorForActions to remain alive.
    var actionsModal = document.getElementById('connectorActionsModal');
    if (actionsModal) {
      var actionsCloseHandler = function () {
        if (_suppressActionsClose) {
          _suppressActionsClose = false;
          return;
        }
        selectedConnectorForActions = null;
      };
      actionsModal.addEventListener('lex-close', actionsCloseHandler);
      _documentListeners.push({ event: 'lex-close', handler: actionsCloseHandler, target: actionsModal });
    }

    // Drag and drop
    setupDragAndDrop();

    // Hero "Add connector" menu: Import connector or Add MCP server.
    var addMenu = document.getElementById('dcAddMenu');
    if (addMenu && typeof addMenu.addEventListener === 'function') {
      addMenu.addEventListener('lex-select', function (event) {
        var choice = event.detail && event.detail.value;
        if (choice === 'import') openImportConnectorModal();
        else if (choice === 'mcp' && isMcpVisible()) openAddMcpServer();
      });
    }

    // Hero: browse the list, replay the walkthrough, and the How it works steps.
    var browseBtn = document.getElementById('dcBrowseBtn');
    if (browseBtn) browseBtn.addEventListener('click', scrollToConnectorList);
    var tourBtn = document.getElementById('dcTourBtn');
    if (tourBtn) tourBtn.addEventListener('click', function () {
      if (window.LanaAppWalkthrough) window.LanaAppWalkthrough.show('connectors');
    });
    var loop = document.getElementById('dcLoop');
    if (loop) loop.addEventListener('lex-app-loop-select', function (event) {
      var step = event.detail && event.detail.value;
      if (step === 'use') openLanaAbout('What data do we have connected, and what can I ask about it?');
      else scrollToConnectorList();
    });
    if (window.LanaAppWalkthrough && window.ConnectorsWalkthrough) {
      window.LanaAppWalkthrough.register('connectors', {
        brand: 'CONNECTORS.',
        pages: window.ConnectorsWalkthrough.pages,
        onAction: function (action) { if (action === 'browse') scrollToConnectorList(); }
      });
      window.LanaAppWalkthrough.showFirstRun('connectors');
    }

    syncMcpAction();

    // Needs attention summary and permission notices (re-rendered, so delegated).
    trackDocListener('click', function (event) {
      var el = event.target && event.target.closest ? event.target : null;
      if (!el) return;
      var accountChange = el.closest('[data-dc-health-account-change]');
      if (accountChange) {
        openAccountChange(accountChange.getAttribute('data-dc-health-account-change'));
        return;
      }
      var open = el.closest('[data-dc-health-open]');
      if (open && open.getAttribute('data-dc-health-setup')) {
        openSetupPicker(open.getAttribute('data-dc-health-open'), open.getAttribute('data-dc-health-connector'), open.getAttribute('data-dc-health-setup'));
        return;
      }
      if (open) {
        openConnectionById(open.getAttribute('data-dc-health-open'), open.getAttribute('data-dc-health-connector'));
        return;
      }
      var reconnect = el.closest('[data-dc-reauth-open]');
      if (reconnect) {
        openConnectionById(reconnect.getAttribute('data-dc-reauth-open'), '');
        return;
      }
      var dismiss = el.closest('[data-dc-reauth-dismiss]');
      if (dismiss) {
        dismissReauthNotice(dismiss.getAttribute('data-dc-reauth-dismiss'));
        return;
      }
      if (el.closest('[data-dc-attention-toggle]')) {
        attentionExpanded = !attentionExpanded;
        renderHealthSummary();
      }
    });

    // Embedded iframe back-button → dismiss the host modal
    var embeddedBackHandler = function (event) {
      var data = event && event.data;
      if (!data || data.type !== 'lex-embedded-back') return;
      var frame = document.getElementById('connectorDashboardFrame');
      if (frame && event.source !== frame.contentWindow) return;
      closeConnectorDashboardModal();
    };
    window.addEventListener('message', embeddedBackHandler);
    _documentListeners.push({ event: 'message', handler: embeddedBackHandler, target: window });

    // A sign-in finished in the connector frame, or the window is back in
    // front (the browser sign-in, another app): reload the list, statuses
    // and health. Events only, no polling (2026-12-11: the list kept the old
    // status until a manual refresh).
    var connectionsChangedHandler = function (event) {
      var data = event && event.data;
      if (!data || data.type !== 'lex-connections-changed') return;
      var frame = document.getElementById('connectorDashboardFrame');
      if (!frame || event.source !== frame.contentWindow) return;
      reloadConnectionsOnce();
    };
    window.addEventListener('message', connectionsChangedHandler);
    _documentListeners.push({ event: 'message', handler: connectionsChangedHandler, target: window });

    var focusHandler = function () { reloadConnectionsOnce(); };
    window.addEventListener('focus', focusHandler);
    _documentListeners.push({ event: 'focus', handler: focusHandler, target: window });

    // Header close button or Escape closes the lex-modal; unload the frame too.
    var dashboardModal = document.getElementById('connectorDashboardModal');
    if (dashboardModal) {
      var dashboardCloseHandler = function (event) {
        if (event.target !== dashboardModal) return;
        var frame = document.getElementById('connectorDashboardFrame');
        if (frame) frame.src = 'about:blank';
      };
      dashboardModal.addEventListener('lex-close', dashboardCloseHandler);
      _documentListeners.push({ event: 'lex-close', handler: dashboardCloseHandler, target: dashboardModal });
    }

    var embeddedOpenExternalHandler = function (event) {
      var data = event && event.data;
      if (!data || data.type !== 'lex-open-external-url' || !data.url) return;
      // Only the connector frame we opened may ask us to open a URL.
      var frame = document.getElementById('connectorDashboardFrame');
      if (!frame || event.source !== frame.contentWindow) return;

      if (window.electronAPI && typeof window.electronAPI.openExternal === 'function') {
        window.electronAPI.openExternal(data.url).catch(function (error) {
          console.error('Failed to open external URL:', error);
        });
      } else {
        window.open(data.url, '_blank', 'noopener');
      }
    };
    window.addEventListener('message', embeddedOpenExternalHandler);
    _documentListeners.push({ event: 'message', handler: embeddedOpenExternalHandler, target: window });
  }

  // ── Lifecycle hooks ─────────────────────────────────────────────────

  function onEnter() {
    resetState();
    var modal = document.getElementById('connectionAnalytics');
    if (modal && window.LanaConnectionAnalytics) {
      analyticsPanel = window.LanaConnectionAnalytics.mount(modal, analyticsSource, Connectors);
      exposeGlobal('openConnectionAnalytics', analyticsPanel.open);
    }

    // Expose globals needed by inline onclick handlers in data-connectors.html
    exposeGlobal('openImportConnectorModal', openImportConnectorModal);
    exposeGlobal('closeImportConnectorModal', closeImportConnectorModal);
    exposeGlobal('handleConnectorFileSelect', handleConnectorFileSelect);
    exposeGlobal('clearConnectorFile', clearConnectorFile);
    exposeGlobal('confirmImportConnector', confirmImportConnector);
    exposeGlobal('showConnectorDetails', showConnectorDetails);
    exposeGlobal('closeDetailsModal', closeDetailsModal);
    exposeGlobal('closeConnectorDashboardModal', closeConnectorDashboardModal);
    exposeGlobal('showConnectorActionsModal', showConnectorActionsModal);
    exposeGlobal('closeConnectorActionsModal', closeConnectorActionsModal);
    exposeGlobal('navigateToConnectorDashboard', navigateToConnectorDashboard);
    exposeGlobal('handleConnectorRowSelection', handleConnectorRowSelection);
    exposeGlobal('toggleConnectorPin', toggleConnectorPin);
    exposeGlobal('openConnectorUpdateModal', openConnectorUpdateModal);
    exposeGlobal('showConnectorAccountsModal', showConnectorAccountsModal);
    exposeGlobal('closeConnectorAccountsModal', closeConnectorAccountsModal);
    exposeGlobal('setConnectorDefault', setConnectorDefault);
    exposeGlobal('updateConnector', updateConnector);
    exposeGlobal('handleUpdateConnectorFile', handleUpdateConnectorFile);
    exposeGlobal('uninstallConnector', uninstallConnector);
    exposeGlobal('confirmUninstallConnector', confirmUninstallConnector);
    exposeGlobal('deleteConnector', deleteConnector);
    exposeGlobal('confirmDeleteConnector', confirmDeleteConnector);
    exposeGlobal('installConnector', installConnector);
    exposeGlobal('openConnector', openConnector);
    exposeGlobal('openConnectorEntry', openConnectorEntry);
    exposeGlobal('openConnectorManage', openConnectorManage);
    exposeGlobal('openFirmAccount', openFirmAccount);
    exposeGlobal('openCustomConnectorUI', openCustomConnectorUI);
    exposeGlobal('refreshConnectorsPage', refreshConnectorsPage);
    exposeGlobal('openMcpServerPanel', openMcpServerPanel);
    exposeGlobal('openAddInstanceModal', openAddInstanceModal);

    // Setup event listeners
    setupEventListeners();

    // Load data. The chat connector setup card opens this page for one
    // connector (Lex.Nav params connector and source); open it once the list
    // has loaded, the same way a row click does.
    var requested = requestedConnectorFromNav();
    var loaded = loadConnectors();
    if (requested && loaded) {
      loaded.then(function () { openConnectorEntry(requested); });
    }
  }

  function requestedConnectorFromNav() {
    if (!window.Lex || !window.Lex.Nav || typeof window.Lex.Nav.getParams !== 'function') return null;
    var params = window.Lex.Nav.getParams();
    if (!params || typeof params.get !== 'function') return null;
    return params.get('source') || params.get('connector') || null;
  }

  function onLeave() {
    connectorLoad++;
    if (analyticsPanel) analyticsPanel.close();
    analyticsPanel = analyticsViewer = analyticsInstalled = analyticsCatalog = null;
    // Clear tracked intervals and timeouts
    _intervals.forEach(clearInterval);
    _timeouts.forEach(clearTimeout);
    _intervals = [];
    _timeouts = [];

    // Remove exposed window globals
    _globalFns.forEach(function (name) { delete window[name]; });
    _globalFns = [];

    // Remove tracked document listeners
    _documentListeners.forEach(function (entry) {
      var target = entry.target || document;
      target.removeEventListener(entry.event, entry.handler);
    });
    _documentListeners = [];

    // Reset page state
    allConnectors = [];
    allAvailableConnectors = [];
    currentInstalledConnectors = [];
    selectedConnectorForActions = null;
    selectedConnectorFile = null;
    parsedConnectorConfig = null;

    connectorTable = null;
    connectorTablePromise = null;
    connectorHealth = null;
  }

  // Pure table logic, exposed for unit tests.
  window.DataConnectorsTable = {
    CONNECTOR_STATUSES: CONNECTOR_STATUSES,
    connectorOpenRoute: connectorOpenRoute,
    mapConnectorRow: mapConnectorRow,
    connectorActionsCell: connectorActionsCell,
    buildCombinedConnectorList: buildCombinedConnectorList,
    withoutMcpRows: withoutMcpRows,
    mcpServerRows: mcpServerRows,
    isMcpVisible: isMcpVisible,
    getConnectorStatusKey: getConnectorStatusKey,
    packageScope: packageScope,
    isUuid: isUuid,
    findInstalledSourceForSlug: findInstalledSourceForSlug,
    isFirmAccountOfPersonalPackage: isFirmAccountOfPersonalPackage,
    loadConnectorHealth: loadConnectorHealth,
    openSetupPicker: openSetupPicker,
    openAccountChange: openAccountChange,
    reloadConnectionsOnce: reloadConnectionsOnce,
    canAddInstance: canAddInstance
  };

  // ── Init — standalone page, called directly ────────────────────────
  onEnter();

})();

// Actions named by this file's markup (js/shared/dom-actions.js).
window.LanaDomActions.registerGlobals([
  'openConnectionAnalytics',
  'installConnector',
  'openAddInstanceModal',
  'openConnectorEntry',
  'openConnectorManage',
  'openConnectorUpdateModal',
  'openFirmAccount',
  'openMcpServerPanel',
  'setConnectorDefault',
  'showConnectorDetails'
]);
