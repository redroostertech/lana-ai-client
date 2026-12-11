'use strict';

/**
 * Data Connectors (src/js/data_connectors.js) for a connector whose package is
 * personal (each person connects their own account, manifest scope "user").
 *
 * 2026-12-11, Whitfield & Park: the firm had a firm row of Gmail (made by the
 * boot reconcile). The list showed that row as "Gmail", opening it opened the
 * firm row, and signing in there stored the tokens on the firm account. A
 * personal connector is now listed as the viewer's own connection; the firm
 * row is a separate, explicit "Firm account (shared)" action.
 *
 * Also pins: the list reloads, quietly and once, when the connector frame
 * says a sign-in finished or the window comes back into focus.
 */

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function loadPage() {
  const win = { localStorage: { getItem: () => null, setItem: () => {} }, Intl, Date, setTimeout, clearTimeout };
  // eslint-disable-next-line no-new-func
  new Function('window', read('js/time-utils.js'))(win);
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', read('js/lex/lex.utils.js'))(win, { createTextNode: (t) => ({ textContent: String(t) }) });
  win.ConnectorRegistry = { isConnectorInstalled: () => false };
  win.LanaConfig = { CONNECT_WIZARD_ENABLED: false };
  win.Lex.Toast = { error: () => {}, warning: () => {} };
  win.addEventListener = () => {};
  const doc = { getElementById: () => null, querySelectorAll: () => [], addEventListener: () => {} };
  // eslint-disable-next-line no-new-func
  new Function('window', read('js/shared/dom-actions.js'))(win);
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'ConnectorRegistry', 'Connectors', 'api', 'Lex', read('js/data_connectors.js'))(
    win, doc, win.ConnectorRegistry, {}, {}, win.Lex
  );
  return win.DataConnectorsTable;
}

const FIRM_GMAIL = { id: '4367af65-9a51-42e3-8740-3e7d5ab50c13', connector_id: 'gmail', connector_scope: 'org', status: 'connected', name: 'Gmail' };
const MY_GMAIL = { id: '8b471c52-ea0c-4a50-97d2-7fd18c45c27d', connector_id: 'gmail', connector_scope: 'user', user_id: 'me', status: 'connected', name: 'Gmail' };
const FIRM_DRIVE = { id: 'd0ffee63-0000-4000-8000-000000000000', connector_id: 'google-drive', connector_scope: 'org', status: 'connected', name: 'Google Drive' };
const CATALOG = [
  { id: 'gmail', connector_id: 'gmail', connector_scope: 'user', name: 'Gmail' },
  { id: 'google-drive', connector_id: 'google-drive', connector_scope: 'org', name: 'Google Drive' }
];

describe('a personal connector in the list', () => {
  test('with only a firm row: the entry is the personal catalog entry (Set up), and the firm row is its firm_account', () => {
    const page = loadPage();
    const list = page.buildCombinedConnectorList([FIRM_GMAIL, FIRM_DRIVE], CATALOG);
    const gmail = list.filter((c) => c.connector_id === 'gmail');
    expect(gmail).toHaveLength(1);
    expect(gmail[0].id).toBe('gmail');
    expect(gmail[0].firm_account).toMatchObject({ id: FIRM_GMAIL.id });
    expect(page.getConnectorStatusKey(gmail[0], [])).toBe('not_connected');
    // control: a firm connector keeps its firm row as the entry
    const drive = list.filter((c) => c.connector_id === 'google-drive');
    expect(drive).toHaveLength(1);
    expect(drive[0].id).toBe(FIRM_DRIVE.id);
    expect(drive[0].firm_account).toBeUndefined();
  });

  test('with my own row and a firm row: the entry is my row, whatever order the rows came in', () => {
    const page = loadPage();
    for (const installed of [[FIRM_GMAIL, MY_GMAIL], [MY_GMAIL, FIRM_GMAIL]]) {
      const gmail = page.buildCombinedConnectorList(installed, CATALOG).filter((c) => c.connector_id === 'gmail');
      expect(gmail).toHaveLength(1);
      expect(gmail[0].id).toBe(MY_GMAIL.id);
      expect(gmail[0].firm_account).toMatchObject({ id: FIRM_GMAIL.id });
    }
  });

  test('merging the merged list again keeps the firm account apart', () => {
    const page = loadPage();
    const combined = page.buildCombinedConnectorList([FIRM_GMAIL], CATALOG);
    const again = page.buildCombinedConnectorList([FIRM_GMAIL], combined).filter((c) => c.connector_id === 'gmail');
    expect(again).toHaveLength(1);
    expect(again[0].id).toBe('gmail');
    expect(again[0].firm_account).toMatchObject({ id: FIRM_GMAIL.id });
  });

  test('the firm row of a personal package is the shared account; a personal row or a firm package is not', () => {
    const page = loadPage();
    expect(page.isFirmAccountOfPersonalPackage(FIRM_GMAIL, CATALOG[0])).toBe(true);
    expect(page.isFirmAccountOfPersonalPackage(MY_GMAIL, CATALOG[0])).toBe(false);
    expect(page.isFirmAccountOfPersonalPackage(FIRM_DRIVE, CATALOG[1])).toBe(false);
    // no catalog entry: read as a firm package, as before
    expect(page.isFirmAccountOfPersonalPackage(FIRM_GMAIL, null)).toBe(false);
  });

  test('the row offers the firm account as its own labelled action', () => {
    const page = loadPage();
    const gmail = page.buildCombinedConnectorList([FIRM_GMAIL], CATALOG).find((c) => c.connector_id === 'gmail');
    const row = page.mapConnectorRow(gmail, [], []);
    const html = page.connectorActionsCell(row);
    expect(html).toContain('Firm account (shared)');
    expect(html).toContain('data-on-click="openFirmAccount"');
    // control: a firm connector has no such action
    const drive = page.buildCombinedConnectorList([FIRM_DRIVE], CATALOG).find((c) => c.connector_id === 'google-drive');
    expect(page.connectorActionsCell(page.mapConnectorRow(drive, [], []))).not.toContain('Firm account (shared)');
  });
});

describe('the list reloads after a sign-in', () => {
  test('the connector frame says when a sign-in finished; the list listens for it and for focus', () => {
    const viewer = read('integrations/connector-viewer.html');
    const handler = viewer.slice(viewer.indexOf('function registerElectronOAuthCallbackHandler'), viewer.indexOf('async function copyWebhookEndpointUrl'));
    expect(handler).toContain('notifyConnectionsChanged();');
    expect(handler).toContain('loadHealthNotice();');
    expect(viewer).toContain("type: 'lex-connections-changed'");
    const list = read('js/data_connectors.js');
    expect(list).toContain("data.type !== 'lex-connections-changed'");
    expect(list).toContain("window.addEventListener('focus', focusHandler)");
  });

  test('several triggers at once load the list once', async () => {
    const page = loadPage();
    // loadConnectors returns null without its DOM; the reload still settles once
    const first = page.reloadConnectionsOnce();
    const second = page.reloadConnectionsOnce();
    expect(second).toBe(first);
    await first;
    expect(page.reloadConnectionsOnce()).not.toBe(first);
  });
});

describe('setting up a personal connector reuses only my own row', () => {
  test('the firm row is skipped for a personal connector, and kept for a firm one (control)', () => {
    const page = loadPage();
    expect(page.findInstalledSourceForSlug('gmail', { personalOnly: true }, [FIRM_GMAIL])).toBeNull();
    expect(page.findInstalledSourceForSlug('gmail', { personalOnly: true }, [FIRM_GMAIL, MY_GMAIL])).toMatchObject({ id: MY_GMAIL.id });
    expect(page.findInstalledSourceForSlug('google-drive', { personalOnly: false }, [FIRM_DRIVE])).toMatchObject({ id: FIRM_DRIVE.id });
  });
});

describe('connection ids', () => {
  test('a real connection id is recognised; a connector slug is not', () => {
    const page = loadPage();
    expect(page.isUuid('4367af65-9a51-42e3-8740-3e7d5ab50c13')).toBe(true);
    expect(page.isUuid('D0FFEE63-0000-4000-8000-000000000000')).toBe(true);
    expect(page.isUuid('gmail')).toBe(false);
    expect(page.isUuid('4367af65-9a51-42e3-87403e7d5ab50c13')).toBe(false);
    expect(page.isUuid('')).toBe(false);
  });
});
