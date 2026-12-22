'use strict';

// The dashboard's connector rows read the connections list status (LANA-AI
// connector-health.model connectionStatus): connected, reauthorization_required
// (set up before, not signed in now: Reconnect), not_connected, disconnected.
// The helpers are taken from the page source, as the task workspace tests do.
// The older connectors page (integrations/connectors.html) is inline script:
// its status styles and action label are read from its source. The Data
// Connectors page (js/data_connectors.js) runs in jsdom with its real details
// window and lex-btn.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'src/js/dashboard/dashboard.js'), 'utf8');

function helper(name) {
  const start = SOURCE.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = SOURCE.indexOf('\n  }\n', start) + 4;
  // eslint-disable-next-line no-new-func
  return new Function(`${SOURCE.slice(start, end)}\nreturn ${name};`)();
}

describe('dashboard connector status helpers', () => {
  const label = helper('connectorStatusLabel');
  const badge = helper('connectorBadgeColor');
  const dot = helper('connectorDotClass');

  test.each([
    ['connected', 'Connected', 'green', 'cc-connector-row__dot--ok'],
    ['reauthorization_required', 'Reconnect needed', 'yellow', 'cc-connector-row__dot--warn'],
    ['disconnected', 'Disconnected', 'red', 'cc-connector-row__dot--error'],
    ['active', 'active', 'gray', 'cc-connector-row__dot--idle']
  ])('%s', (status, expectedLabel, expectedBadge, expectedDot) => {
    expect([label(status), badge(status), dot(status)]).toEqual([expectedLabel, expectedBadge, expectedDot]);
  });
});

describe('connectors page (integrations/connectors.html)', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', '..', 'src/integrations/connectors.html'), 'utf8');

  test('a connection to reconnect has its own style and a Reconnect action', () => {
    expect(page).toMatch(/statusColors = \{[^}]*reauthorization_required:/);
    expect(page).toMatch(/statusIcons = \{[^}]*reauthorization_required:/);
    expect(page).toMatch(/normalizedConnector\.status === 'reauthorization_required'\) \{\s*actionBtn\.label = 'Reconnect';/);
  });
});

describe('Data Connectors page (js/data_connectors.js)', () => {
  const SRC = path.join(__dirname, '..', '..', 'src');
  const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
  const tick = (window) => new Promise((resolve) => window.setTimeout(resolve, 30));

  // The connections list (GET /api/v1/connectors) with each status; the page
  // decides nothing from the connector's id or name.
  const INSTALLED = [
    { id: '6a1d1c2e-1111-4111-8111-000000000001', connector_id: 'microsoft-outlook', name: 'Microsoft Outlook', auth_type: 'oauth2', connector_scope: 'org', status: 'connected' },
    { id: '6a1d1c2e-1111-4111-8111-000000000002', connector_id: 'sharepoint', name: 'SharePoint', auth_type: 'oauth2', connector_scope: 'org', status: 'reauthorization_required', config: { site_id: 'firm-site' } },
    { id: '6a1d1c2e-1111-4111-8111-000000000003', connector_id: 'leadly', name: 'Leadly', auth_type: 'api_key', connector_scope: 'org', status: 'reauthorization_required' },
    { id: '6a1d1c2e-1111-4111-8111-000000000004', connector_id: 'quickbooks', name: 'QuickBooks Online', auth_type: 'oauth2', connector_scope: 'org', status: 'installed' }
  ];
  const CATALOG = [
    { id: 'google-drive', connector_id: 'google-drive', name: 'Google Drive', auth_type: 'oauth2', connector_scope: 'user' }
  ];

  async function loadPage() {
    const html = read('data-connectors.html');
    const start = html.indexOf('<lex-modal id="connectorDetailsModal"');
    const end = html.indexOf('</lex-modal>', start) + '</lex-modal>'.length;
    const dom = new JSDOM('<!doctype html><body><div id="connectorsLoading"></div><div id="connectorsContent"></div>' +
      html.slice(start, end) + '</body>', { url: 'http://client.test/data-connectors.html', runScripts: 'outside-only', pretendToBeVisual: true });
    const { window } = dom;
    ['js/time-utils.js', 'js/lex/lex.core.js', 'js/lex/lex.forms.js', 'js/lex/lex.utils.js', 'js/lex/components/foundation/lex-btn.js',
      'js/lex/components/foundation/lex-modal.js', 'js/shared/dom-actions.js'].forEach((rel) => window.eval(read(rel)));
    window.Lex.Toast = { error: () => {}, warning: () => {}, success: () => {}, info: () => {} };
    window.Connectors = { getAll: async () => ({ connectors: INSTALLED }) };
    window.ConnectorRegistry = { isConnectorInstalled: () => false, getCatalog: async () => ({ connectors: CATALOG }) };
    window.api = {};
    window.eval(read('js/data_connectors.js'));
    await tick(window);
    return window;
  }

  function primaryOf(window, connector) {
    const page = window.DataConnectorsTable;
    const template = window.document.createElement('template');
    template.innerHTML = page.connectorActionsCell(page.mapConnectorRow(connector, INSTALLED, []));
    return template.content.querySelector('lex-btn[variant="primary"]');
  }

  function detailsButtonFor(window, id) {
    window.showConnectorDetails(id);
    return window.document.getElementById('detailsActionBtn');
  }

  test('a lapsed sign-in: the list button says Reconnect, the same label as the details window, for any connector', async () => {
    const window = await loadPage();
    [INSTALLED[1], INSTALLED[2]].forEach((connector) => {
      const primary = primaryOf(window, connector);
      expect(primary.textContent.trim()).toBe('Reconnect');
      expect(primary.getAttribute('data-on-click')).toBe('openConnectorEntry');
      expect(JSON.parse(primary.getAttribute('data-args-click'))).toEqual([connector.id]);
      const details = detailsButtonFor(window, connector.id);
      expect(details.querySelector('slot-content').textContent).toBe(primary.textContent.trim());
    });
    // A connection that works keeps Open; one never set up keeps Set up.
    expect(primaryOf(window, INSTALLED[0]).textContent.trim()).toBe('Open');
    expect(primaryOf(window, CATALOG[0]).textContent.trim()).toBe('Set up');
  });

  test('the list Reconnect runs openConnectorEntry, the function the details window Reconnect runs', async () => {
    const window = await loadPage();
    expect(window.LanaDomActions.has('openConnectorEntry')).toBe(true);
    expect(typeof window.openConnectorEntry).toBe('function');
    const opened = [];
    window.openConnectorEntry = (id) => opened.push(id);
    const holder = window.document.createElement('div');
    holder.innerHTML = window.DataConnectorsTable.connectorActionsCell(
      window.DataConnectorsTable.mapConnectorRow(INSTALLED[1], INSTALLED, []));
    window.document.body.appendChild(holder);
    holder.querySelector('lex-btn[variant="primary"]').click();
    expect(opened).toEqual([INSTALLED[1].id]);
  });

  test('the Reconnect label is written in one place', () => {
    const source = read('js/data_connectors.js');
    expect((source.match(/'Reconnect'/g) || []).length).toBe(1);
  });

  test('the details window keeps its button for every label', async () => {
    const window = await loadPage();
    [
      [INSTALLED[0].id, 'Manage Connector'],
      [INSTALLED[1].id, 'Reconnect'],
      [INSTALLED[3].id, 'Configure'],
      ['google-drive', 'Connect']
    ].forEach(([id, label]) => {
      const button = detailsButtonFor(window, id);
      const inner = button.querySelector('button.lex-btn-inner');
      expect(inner).not.toBeNull();
      expect(inner.textContent.trim()).toBe(label);
    });
  });
});
