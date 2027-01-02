/**
 * Connectors Module - Data Integration Management
 * Handles CRM, Case Management, Financial, Communications, and Document connectors
 */

// Mock data for connectors
const ConnectorsMockData = {
  connectors: [
    // CRM Connectors
    {
      id: 'crm-leadly',
      name: 'Leadly',
      category: 'crm',
      description: 'Lead management and tracking platform',
      status: 'connected',
      records: 2847,
      lastSync: new Date(LanaTime.nowMs() - 1800000).toISOString(),
      config: { api_key: '***hidden***', sync_frequency: 'hourly' }
    },
    {
      id: 'crm-hubspot',
      name: 'HubSpot',
      category: 'crm',
      description: 'Inbound marketing and CRM platform',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'crm-salesforce',
      name: 'Salesforce',
      category: 'crm',
      description: 'Enterprise CRM solution',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'crm-zoho',
      name: 'Zoho CRM',
      category: 'crm',
      description: 'Small business CRM',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'crm-gohighlevel',
      name: 'GoHighLevel',
      category: 'crm',
      description: 'All-in-one marketing and CRM platform',
      status: 'connected',
      records: 1654,
      lastSync: new Date(LanaTime.nowMs() - 2400000).toISOString(),
      config: { api_key: '***hidden***', sync_frequency: 'hourly' }
    },
    {
      id: 'doc-googlesheets',
      name: 'Google Sheets',
      category: 'documents',
      description: 'Spreadsheet data and collaboration',
      status: 'connected',
      records: 847,
      lastSync: new Date(LanaTime.nowMs() - 1500000).toISOString(),
      config: { oauth_connected: true, spreadsheets: ['Lead Tracker', 'Client Database'] }
    },

    // Case Management Connectors
    {
      id: 'case-actionstep',
      name: 'ActionStep',
      category: 'case',
      description: 'Legal practice management software',
      status: 'connected',
      records: 1523,
      lastSync: new Date(LanaTime.nowMs() - 3600000).toISOString(),
      config: { api_key: '***hidden***', sync_frequency: 'realtime' }
    },
    {
      id: 'case-clio',
      name: 'Clio',
      category: 'case',
      description: 'Cloud-based legal practice management',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'case-filevine',
      name: 'Filevine',
      category: 'case',
      description: 'Legal case management platform',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'case-mycase',
      name: 'MyCase',
      category: 'case',
      description: 'Law practice management software',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },

    // Financial Connectors
    {
      id: 'fin-quickbooks',
      name: 'QuickBooks',
      category: 'financial',
      description: 'Accounting and invoicing software',
      status: 'connected',
      records: 4521,
      lastSync: new Date(LanaTime.nowMs() - 7200000).toISOString(),
      config: { oauth_connected: true, sync_frequency: 'daily' }
    },
    {
      id: 'fin-spreadsheet',
      name: 'Spreadsheet Import',
      category: 'financial',
      description: 'Import CSV/Excel financial data',
      status: 'connected',
      records: 892,
      lastSync: new Date(LanaTime.nowMs() - 86400000).toISOString(),
      config: { last_file: 'AR_Report_Nov2024.xlsx' }
    },
    {
      id: 'fin-stripe',
      name: 'Stripe',
      category: 'financial',
      description: 'Online payment processing',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'fin-xero',
      name: 'Xero',
      category: 'financial',
      description: 'Cloud accounting platform',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },

    // Communications Connectors
    {
      id: 'comm-gcal',
      name: 'Google Calendar',
      category: 'communications',
      description: 'Calendar and scheduling',
      status: 'connected',
      records: 1847,
      lastSync: new Date(LanaTime.nowMs() - 900000).toISOString(),
      config: { oauth_connected: true, calendars: ['primary', 'consultations'] }
    },
    {
      id: 'comm-outlook',
      name: 'Outlook Calendar',
      category: 'communications',
      description: 'Microsoft calendar integration',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'comm-twilio',
      name: 'Twilio SMS',
      category: 'communications',
      description: 'SMS and voice communications',
      status: 'connected',
      records: 5234,
      lastSync: new Date(LanaTime.nowMs() - 600000).toISOString(),
      config: { account_sid: '***hidden***', sync_frequency: 'realtime' }
    },
    {
      id: 'comm-callrail',
      name: 'CallRail',
      category: 'communications',
      description: 'Call tracking and analytics',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },

    // Document Connectors
    {
      id: 'doc-gdrive',
      name: 'Google Drive',
      category: 'documents',
      description: 'Cloud document storage',
      status: 'connected',
      records: 3456,
      lastSync: new Date(LanaTime.nowMs() - 1200000).toISOString(),
      config: { oauth_connected: true, folders: ['Legal Documents', 'Client Files'] }
    },
    {
      id: 'doc-dropbox',
      name: 'Dropbox',
      category: 'documents',
      description: 'File hosting and sync',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'doc-onedrive',
      name: 'OneDrive',
      category: 'documents',
      description: 'Microsoft cloud storage',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    },
    {
      id: 'doc-sharepoint',
      name: 'SharePoint',
      category: 'documents',
      description: 'Enterprise document management',
      status: 'disconnected',
      records: 0,
      lastSync: null,
      config: {}
    }
  ],

  syncHistory: [
    { id: 'sync-001', connector_id: 'crm-leadly', connector_name: 'Leadly', status: 'success', records_synced: 47, started_at: new Date(LanaTime.nowMs() - 1800000).toISOString(), completed_at: new Date(LanaTime.nowMs() - 1795000).toISOString(), duration_ms: 5000 },
    { id: 'sync-002', connector_id: 'case-actionstep', connector_name: 'ActionStep', status: 'success', records_synced: 23, started_at: new Date(LanaTime.nowMs() - 3600000).toISOString(), completed_at: new Date(LanaTime.nowMs() - 3595000).toISOString(), duration_ms: 5000 },
    { id: 'sync-003', connector_id: 'fin-quickbooks', connector_name: 'QuickBooks', status: 'success', records_synced: 156, started_at: new Date(LanaTime.nowMs() - 7200000).toISOString(), completed_at: new Date(LanaTime.nowMs() - 7185000).toISOString(), duration_ms: 15000 },
    { id: 'sync-004', connector_id: 'comm-gcal', connector_name: 'Google Calendar', status: 'success', records_synced: 12, started_at: new Date(LanaTime.nowMs() - 900000).toISOString(), completed_at: new Date(LanaTime.nowMs() - 898000).toISOString(), duration_ms: 2000 },
    { id: 'sync-005', connector_id: 'comm-twilio', connector_name: 'Twilio SMS', status: 'success', records_synced: 89, started_at: new Date(LanaTime.nowMs() - 600000).toISOString(), completed_at: new Date(LanaTime.nowMs() - 597000).toISOString(), duration_ms: 3000 },
    { id: 'sync-006', connector_id: 'doc-gdrive', connector_name: 'Google Drive', status: 'success', records_synced: 34, started_at: new Date(LanaTime.nowMs() - 1200000).toISOString(), completed_at: new Date(LanaTime.nowMs() - 1192000).toISOString(), duration_ms: 8000 },
    { id: 'sync-007', connector_id: 'crm-leadly', connector_name: 'Leadly', status: 'error', records_synced: 0, error_message: 'API rate limit exceeded', started_at: new Date(LanaTime.nowMs() - 86400000).toISOString(), completed_at: new Date(LanaTime.nowMs() - 86399000).toISOString(), duration_ms: 1000 }
  ],

  fieldMappings: {
    'crm-leadly': [
      { source: 'lead_name', target: 'client_name', enabled: true },
      { source: 'email', target: 'email', enabled: true },
      { source: 'phone', target: 'phone', enabled: true },
      { source: 'source', target: 'marketing_channel', enabled: true },
      { source: 'created_date', target: 'lead_date', enabled: true },
      { source: 'status', target: 'lead_status', enabled: true },
      { source: 'assigned_to', target: 'assigned_rep', enabled: true },
      { source: 'notes', target: 'notes', enabled: false }
    ],
    'case-actionstep': [
      { source: 'matter_name', target: 'matter_name', enabled: true },
      { source: 'matter_number', target: 'matter_number', enabled: true },
      { source: 'client', target: 'client_name', enabled: true },
      { source: 'practice_area', target: 'practice_area', enabled: true },
      { source: 'status', target: 'matter_status', enabled: true },
      { source: 'open_date', target: 'created_at', enabled: true },
      { source: 'responsible_attorney', target: 'assigned_to', enabled: true }
    ]
  }
};

// The MCP server routes answer { success: true, data }.
function unwrapMcp(response) {
  return response && typeof response === 'object' && Object.prototype.hasOwnProperty.call(response, 'data')
    ? response.data
    : response;
}

// Shared identity helpers — used by getMergedList() and exposed for callers
// that need to key connectors by stable identity (e.g. dropdown selection).
function looksLikeUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function normalizeConnectorIdentifier(value) {
  return String(value || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
}

function getConnectorDisplayName(connector) {
  const manifest = (connector && connector.manifest) || {};
  const metadata = (connector && connector.metadata) || manifest.metadata || {};
  return manifest.name
    || metadata.name
    || (connector && connector.name)
    || (connector && connector.connector_name)
    || (connector && connector.source_name)
    || 'Connector';
}

function getConnectorSlug(connector) {
  return (connector && (
    connector.connector_id
    || connector.connector_type
    || connector.source_type
    || connector.type
    || connector.id
  )) || '';
}

function getConnectorIdentityKeys(connector) {
  const keys = new Set();
  const slug = normalizeConnectorIdentifier(getConnectorSlug(connector));
  const name = normalizeConnectorIdentifier(getConnectorDisplayName(connector));
  if (slug) keys.add(slug);
  if (name) keys.add(name);
  return keys;
}

function dedupeConnectors(connectors) {
  const seen = new Set();
  const result = [];
  (connectors || []).forEach((connector) => {
    const keys = getConnectorIdentityKeys(connector);
    if (keys.size === 0) return;
    const dupIndex = result.findIndex((existing) => {
      const existingKeys = getConnectorIdentityKeys(existing);
      return Array.from(existingKeys).some((k) => keys.has(k));
    });
    if (dupIndex !== -1) {
      // Prefer the installed record (UUID id) so the resulting option
      // resolves to a real integration source rather than a catalog entry.
      if (looksLikeUuid(connector.id) && !looksLikeUuid(result[dupIndex].id)) {
        result[dupIndex] = connector;
      }
      return;
    }
    keys.forEach((key) => seen.add(key));
    result.push(connector);
  });
  return result;
}

function sortConnectorsByDisplayName(connectors) {
  return (connectors || []).slice().sort((a, b) => (
    getConnectorDisplayName(a).toLowerCase().localeCompare(getConnectorDisplayName(b).toLowerCase())
  ));
}

// Connectors API
const Connectors = {
  /**
   * Get all connectors
   */
  async getAll() {
    if (api.isDemoMode()) {
      await MockData.delay(300);
      return { connectors: ConnectorsMockData.connectors };
    }
    return api.get('/api/v1/integrations/connectors');
  },

  /**
   * Health of the connections the caller can see:
   * { success, data: { summary, connections[], checked_at } }.
   */
  async getHealth() {
    return api.get('/api/v1/integrations/connectors/health');
  },

  /**
   * Fetch installed + catalog connectors and return a deduplicated, merged list.
   * The installed record (UUID id) is preferred over its catalog twin so the
   * caller can address a real integration source.
   */
  async getMergedList() {
    const results = await Promise.allSettled([
      this.getAll(),
      ConnectorRegistry.getCatalog()
    ]);
    const installed = results[0].status === 'fulfilled' && Array.isArray(results[0].value.connectors)
      ? results[0].value.connectors
      : [];
    const catalog = results[1].status === 'fulfilled' && Array.isArray(results[1].value.connectors)
      ? results[1].value.connectors
      : [];
    return { connectors: sortConnectorsByDisplayName(dedupeConnectors(installed.concat(catalog))) };
  },

  /**
   * Get a specific connector
   */
  async get(connectorId) {
    if (api.isDemoMode()) {
      await MockData.delay(200);
      const connector = ConnectorsMockData.connectors.find(c => c.id === connectorId);
      return { connector };
    }
    return api.get(`/api/v1/integrations/connectors/${connectorId}`);
  },

  /**
   * Get connectors by category
   */
  async getByCategory(category) {
    if (api.isDemoMode()) {
      await MockData.delay(200);
      return { connectors: ConnectorsMockData.connectors.filter(c => c.category === category) };
    }
    return api.get(`/api/v1/integrations/connectors?category=${category}`);
  },

  /**
   * Configure a connector
   */
  async configure(connectorId, config) {
    let result;
    if (api.isDemoMode()) {
      await MockData.delay(500);
      const connector = ConnectorsMockData.connectors.find(c => c.id === connectorId);
      if (connector) {
        connector.config = { ...connector.config, ...config };
        connector.status = 'connected';
        connector.lastSync = LanaTime.nowIso();
      }
      result = { success: true, connector };
    } else {
      result = await api.post('/api/v1/integrations/connectors/configure', {
        connector_type: connectorId,
        config: config
      });
    }

    // Track integration connection
    if (result.success && window.FeatureTracker) {
      try {
        await window.FeatureTracker.trackFeature(window.Features.INTEGRATION_CONNECTED, {
          connector_type: connectorId
        });
      } catch (trackError) {
        console.error('[FeatureTracker] Failed to track integration connection:', trackError);
      }
    }

    return result;
  },

  /**
   * Disconnect a connector
   */
  async disconnect(connectorId) {
    if (api.isDemoMode()) {
      await MockData.delay(300);
      const connector = ConnectorsMockData.connectors.find(c => c.id === connectorId);
      if (connector) {
        connector.status = 'disconnected';
        connector.records = 0;
        connector.config = {};
      }
      return { success: true };
    }
    return api.post(`/api/v1/integrations/connectors/${connectorId}/disconnect`);
  },

  /**
   * Test connector connection
   */
  async testConnection(connectorId, config) {
    if (api.isDemoMode()) {
      await MockData.delay(1000);
      return { success: true, message: 'Connection successful' };
    }
    return api.post(`/api/v1/integrations/connectors/${connectorId}/test`, config);
  },

  // ── Guided Connect (connect-wizard.js) ──────────────────────────────
  // Thin calls; the backend validates, authorizes and stores.

  /** Full connector package: { connector, metadata }. */
  async getCatalogPackage(connectorType) {
    return api.get(`/api/v1/integrations/connectors/catalog/${encodeURIComponent(connectorType)}`);
  },

  /** { redirect_uri, provider, flow, mode: 'standard'|'bridge' }; 403 when not allowed. */
  async getRedirectUri(connectorType, flow, scope) {
    const params = new URLSearchParams({ flow: flow || 'electron', scope: scope || 'org' });
    return api.get(`/api/v1/integrations/connectors/catalog/${encodeURIComponent(connectorType)}/redirect-uri?${params.toString()}`);
  },

  /** Saved config view for a type, including lana_managed_available and credential_source. */
  async getBridgeConfig(connectorType) {
    return api.get(`/api/connectors/${encodeURIComponent(connectorType)}/config`);
  },

  /** Org save by type: { success, connector_id }. Not for a second instance. */
  async configureGuided(connectorType, config) {
    return api.post('/api/v1/integrations/connectors/configure', {
      connector_type: connectorType,
      config: config || {},
      setup_source: 'guided_connect'
    });
  },

  /** New instance of a multi-instance connector: { data: { id, ... } }. */
  async createInstance(connectorType, instanceKey, displaySuffix) {
    const body = { instance_key: instanceKey };
    if (displaySuffix) body.display_suffix = displaySuffix;
    return api.post(`/api/v1/integrations/connectors/${encodeURIComponent(connectorType)}/instances`, body);
  },

  /** Save config on one source by id. */
  async patchSourceConfig(sourceId, config) {
    return api.patch(`/api/v1/generic-connectors/integration-sources/${encodeURIComponent(sourceId)}/config`, config || {});
  },

  async getAnalyticsPreference(sourceId, signal) {
    const path = window.LanaConnectionAnalytics.endpoint(sourceId);
    return api.get(path, { conditionalSettings: true, signal });
  },

  async saveAnalyticsPreference(sourceId, enabled, etag, signal) {
    const analytics = window.LanaConnectionAnalytics;
    if (typeof enabled !== 'boolean' || !analytics.validRevision(etag)) throw new Error('Invalid preference');
    return api.patch(analytics.endpoint(sourceId), { ai_query_enabled: enabled }, {
      headers: { 'If-Match': etag }, conditionalSettings: true, signal
    });
  },

  async getAnalyticsProfile(sourceId, signal) {
    const path = window.LanaConnectionAnalytics.profileEndpoint(sourceId);
    return api.get(path, { conditionalSettings: true, signal });
  },

  captureSettingsSession() {
    return api.captureSettingsSession();
  },

  async getStatementDecision(sourceId, current, signal) {
    const path = window.LanaConnectionAnalytics.decisionEndpoint(sourceId);
    const response = await api.get(path, { conditionalSettings: true, privateRead: current, signal });
    return window.LanaConnectionAnalytics.decisionOf(response.data, sourceId);
  },

  async saveAnalyticsProfile(sourceId, patch, etag, signal) {
    const analytics = window.LanaConnectionAnalytics;
    if (!analytics.validRevision(etag) || !analytics.validPatch(patch)) throw new Error('Invalid analytics changes');
    return api.patch(analytics.profileEndpoint(sourceId), patch, {
      headers: { 'If-Match': etag }, conditionalSettings: true, signal
    });
  },

  /**
   * Options for a field with a dynamic_source: { source, option_count, options: [{ value, label }] }.
   * config carries picks made so far, for a source that depends on them.
   */
  async runDiscoverySource(sourceId, sourceName, config) {
    return api.post(`/api/v1/generic-connectors/integration-sources/${encodeURIComponent(sourceId)}/discovery/${encodeURIComponent(sourceName)}`, {
      config: config || {}
    });
  },

  /** { success, status_code, message, error, code, identity, checked, verified }. */
  async testSourceConnection(sourceId) {
    return api.post(`/api/v1/generic-connectors/integration-sources/${encodeURIComponent(sourceId)}/test-connection`, {
      setup_source: 'guided_connect'
    });
  },

  /** { authorization_url, redirect_uri, ... } for an org source. */
  async authorizeSource(sourceId, flow, returnTo) {
    const params = new URLSearchParams();
    if (flow === 'electron') params.set('flow', 'electron');
    else if (returnTo) params.set('return_to', returnTo);
    const query = params.toString();
    return api.get(`/api/v1/integrations/connectors/${encodeURIComponent(sourceId)}/authorize${query ? `?${query}` : ''}`);
  },

  /** Connect an org source that declares grant_type client_credentials: { auth_status, ... }. No browser sign-in. */
  async connectServer(sourceId) {
    return api.post(`/api/v1/integrations/connectors/${encodeURIComponent(sourceId)}/connect-server`, {});
  },

  /** { auth_status, ... } */
  async getAuthStatus(sourceId) {
    return api.get(`/api/v1/integrations/connectors/${encodeURIComponent(sourceId)}/auth-status`);
  },

  /** Same endpoint the connector viewer saves sync frequency through. */
  async updateSyncSettings(sourceId, settings) {
    return api.patch(`/api/v1/generic-connectors/integration-sources/${encodeURIComponent(sourceId)}/sync-settings`, settings || {});
  },

  // ── MCP servers (mcp-connect.js) ────────────────────────────────────
  // /api/v1/integrations/mcp-servers, admins only, behind the backend's
  // FEATURE_MCP_CONNECTORS (404 when off). Responses are { success, data };
  // these return data. The backend checks URLs, auth modes and approvals.

  /** { auth: 'oauth'|'bearer_or_header'|'none', authorization_server, registration, resource, scope } */
  async mcpDiscover(url) {
    return unwrapMcp(await api.post('/api/v1/integrations/mcp-servers/discover', { url }));
  },

  /** Create a server: { name, url, auth_mode, header_name?, token?, client_id?, client_secret? } -> server */
  async mcpCreateServer(body) {
    return unwrapMcp(await api.post('/api/v1/integrations/mcp-servers', body));
  },

  /** The organization's servers. */
  async mcpListServers() {
    const data = unwrapMcp(await api.get('/api/v1/integrations/mcp-servers'));
    return Array.isArray(data) ? data : [];
  },

  /** One server with its tools[]. */
  async mcpGetServer(sourceId) {
    return unwrapMcp(await api.get(`/api/v1/integrations/mcp-servers/${encodeURIComponent(sourceId)}`));
  },

  /** { authorization_url, redirect_uri, provider: 'mcp-server', expires_in } */
  async mcpAuthorize(sourceId, flow) {
    const params = new URLSearchParams({ flow: flow === 'web' ? 'web' : 'electron' });
    return unwrapMcp(await api.get(`/api/v1/integrations/mcp-servers/${encodeURIComponent(sourceId)}/authorize?${params.toString()}`));
  },

  /** Finish an OAuth sign in from a callback outside the desktop deep link. */
  async mcpCompleteOAuth(code, state) {
    return unwrapMcp(await api.post('/api/v1/integrations/mcp-servers/oauth/complete', { code, state }));
  },

  /** initialize + tools/list: { server, protocol_version, transport, truncated, tools, changes } */
  async mcpTestServer(sourceId) {
    return unwrapMcp(await api.post(`/api/v1/integrations/mcp-servers/${encodeURIComponent(sourceId)}/test`, {}));
  },

  /** Turn one tool on or off: { enabled, expected_hash? } -> tool (409 when it changed). */
  async mcpSetTool(sourceId, alias, body) {
    return unwrapMcp(await api.patch(
      `/api/v1/integrations/mcp-servers/${encodeURIComponent(sourceId)}/tools/${encodeURIComponent(alias)}`,
      body
    ));
  },

  /** Disconnect: { source_id, tools_removed } */
  async mcpDeleteServer(sourceId) {
    return unwrapMcp(await api.delete(`/api/v1/integrations/mcp-servers/${encodeURIComponent(sourceId)}`));
  },

  /**
   * Trigger manual sync
   */
  async triggerSync(connectorId) {
    if (api.isDemoMode()) {
      await MockData.delay(2000);
      const connector = ConnectorsMockData.connectors.find(c => c.id === connectorId);
      if (connector) {
        connector.lastSync = LanaTime.nowIso();
        connector.records += Math.floor(Math.random() * 50);
      }
      return { success: true, records_synced: Math.floor(Math.random() * 100) };
    }
    return api.post(`/api/v1/integrations/connectors/${connectorId}/sync`);
  },

  /**
   * Get sync history
   */
  async getSyncHistory(connectorId = null, limit = 50) {
    if (api.isDemoMode()) {
      await MockData.delay(200);
      let history = ConnectorsMockData.syncHistory;
      if (connectorId) {
        history = history.filter(h => h.connector_id === connectorId);
      }
      return { history: history.slice(0, limit) };
    }
    const params = new URLSearchParams({ limit });
    if (connectorId) params.set('connector_id', connectorId);
    return api.get(`/api/v1/integrations/sync-history?${params}`);
  },

  /**
   * Get field mappings for a connector
   */
  async getFieldMappings(connectorId) {
    if (api.isDemoMode()) {
      await MockData.delay(200);
      return { mappings: ConnectorsMockData.fieldMappings[connectorId] || [] };
    }
    return api.get(`/api/v1/integrations/connectors/${connectorId}/field-mappings`);
  },

  /**
   * Update field mappings
   */
  async updateFieldMappings(connectorId, mappings) {
    if (api.isDemoMode()) {
      await MockData.delay(300);
      ConnectorsMockData.fieldMappings[connectorId] = mappings;
      return { success: true };
    }
    return api.put(`/api/v1/integrations/connectors/${connectorId}/field-mappings`, { mappings });
  },

  /**
   * Get sync statistics
   */
  async getSyncStats() {
    if (api.isDemoMode()) {
      await MockData.delay(200);
      const connected = ConnectorsMockData.connectors.filter(c => c.status === 'connected');
      const totalRecords = connected.reduce((sum, c) => sum + (c.records || 0), 0);
      const errors = ConnectorsMockData.syncHistory.filter(h => h.status === 'error').length;
      const lastSync = connected.filter(c => c.lastSync).sort((a, b) => new Date(b.lastSync) - new Date(a.lastSync))[0];

      return {
        connected_count: connected.length,
        total_records: totalRecords,
        sync_errors: errors,
        last_sync: lastSync?.lastSync || null,
        syncs_today: ConnectorsMockData.syncHistory.filter(h => {
          const syncDate = new Date(h.started_at);
          const today = LanaTime.nowDate();
          return syncDate.toDateString() === today.toDateString();
        }).length
      };
    }
    return api.get('/api/v1/integrations/stats');
  },

  /**
   * OAuth authorization URL
   */
  getOAuthUrl(connectorId, redirectUri) {
    const baseUrls = {
      'crm-hubspot': 'https://app.hubspot.com/oauth/authorize',
      'crm-salesforce': 'https://login.salesforce.com/services/oauth2/authorize',
      'fin-quickbooks': 'https://appcenter.intuit.com/connect/oauth2',
      'comm-gcal': 'https://accounts.google.com/o/oauth2/v2/auth',
      'doc-gdrive': 'https://accounts.google.com/o/oauth2/v2/auth',
      'doc-dropbox': 'https://www.dropbox.com/oauth2/authorize'
    };

    if (api.isDemoMode()) {
      return '#demo-oauth';
    }

    return `${api.baseUrl}/api/v1/integrations/oauth/${connectorId}/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`;
  }
};

/**
 * ConnectorRegistry - Frontend client for the backend-owned connector catalog.
 * Browser-side direct registry fetches have been removed.
 */
const ConnectorRegistry = {
  normalizeCatalogConnector(connector) {
    // Analytics needs the registry's explicit package scope. Never supply
    // this hint from a display default or an inferred type.
    const firmPackage = typeof connector.id === 'string' && connector.id &&
      connector.connector_scope === 'org' &&
      [connector.connector_id, connector.type].every(value => value === undefined || value === connector.id) &&
      [connector.scope, connector.manifest?.scope, connector.metadata?.scope]
        .every(scope => scope === undefined || scope === 'org' || scope === 'organization');
    return {
      analyticsPackageScope: firmPackage ? 'org' : null,
      id: connector.id || connector.type,
      type: connector.type || connector.id,
      name: connector.name || connector.id || connector.type || 'Unknown Connector',
      description: connector.description || '',
      category: connector.category || 'other',
      version: connector.version || '1.0.0',
      auth_type: connector.auth_type || connector.authType || 'unknown',
      authType: connector.authType || connector.auth_type || 'unknown',
      entityType: connector.entityType || null,
      documentation_url: connector.documentation_url || null,
      source: connector.source || 'local'
    };
  },

  /**
   * Fetch the connector catalog from the backend-owned local catalog.
   */
  async getCatalog() {
    try {
      const data = await api.get('/api/v1/integrations/connectors/available');
      const connectors = (data.connectors || []).map(this.normalizeCatalogConnector.bind(this));
      return {
        connectors: connectors,
        registry_version: data.source || 'local',
        updated_at: LanaTime.nowIso()
      };
    } catch (error) {
      console.error('Failed to fetch connector catalog from backend:', error);

      if (api.isDemoMode()) {
        return { connectors: [], registry_version: '1.0.0', updated_at: LanaTime.nowIso() };
      }

      throw error;
    }
  },

  /**
   * Fetch a specific connector definition from the backend-owned local catalog.
   */
  async getConnectorConfig(connectorId) {
    try {
      const data = await api.get(`/api/v1/integrations/connectors/catalog/${connectorId}`);
      return data.connector;
    } catch (error) {
      console.error(`Failed to fetch connector config for ${connectorId} from backend catalog:`, error);
      throw error;
    }
  },

  /**
   * Prepare a catalog connector for configuration.
   * Connector package installation now happens via ZIP import, not browser-side registry fetch.
   */
  async installConnector(connectorId) {
    try {
      await this.getConnectorConfig(connectorId);

      if (api.isDemoMode()) {
        await MockData.delay(500);
        const newConnector = {
          id: `doc-${connectorId}`,
          name: connectorId,
          category: 'other',
          description: 'Connector ready to configure',
          status: 'disconnected',
          records: 0,
          lastSync: null,
          config: {},
          connector_id: connectorId
        };
        ConnectorsMockData.connectors.push(newConnector);
        return { success: true, connector: newConnector };
      }

      return {
        success: true,
        connector_id: connectorId,
        requires_configuration: true
      };
    } catch (error) {
      console.error(`Failed to install connector ${connectorId}:`, error);
      throw error;
    }
  },

  /**
   * Check if a connector from the local catalog is already installed
   * @param {string} connectorId - The catalog connector ID
   * @param {Array} installedConnectors - List of connectors from backend API
   */
  isConnectorInstalled(connectorId, installedConnectors) {
    return installedConnectors.some(c => {
      // Check exact match on connector_id field (if backend stores it)
      if (c.connector_id === connectorId) {
        return true;
      }

      // Check if the ID ends with the connector ID (e.g., "doc-sharepoint" ends with "sharepoint")
      if (c.id && c.id.endsWith(connectorId)) {
        return true;
      }

      // Check if ID ends with connector ID after removing category prefix
      // e.g., "doc-sharepoint" matches "sharepoint"
      const idParts = c.id ? c.id.split('-') : [];
      if (idParts.length > 1 && idParts[idParts.length - 1] === connectorId) {
        return true;
      }

      return false;
    });
  }
};

Connectors.helpers = {
  looksLikeUuid,
  normalizeConnectorIdentifier,
  getConnectorDisplayName,
  getConnectorSlug,
  getConnectorIdentityKeys,
  dedupeConnectors,
  sortConnectorsByDisplayName
};

// Export for use in other modules (legacy pages)
window.Connectors = Connectors;
window.ConnectorsMockData = ConnectorsMockData;
window.ConnectorRegistry = ConnectorRegistry;

// Register on Lex namespace for SPA access
window.Lex = window.Lex || {};
window.Lex.Connectors = Connectors;
window.Lex.ConnectorRegistry = ConnectorRegistry;
window.Lex.ConnectorsMockData = ConnectorsMockData;
