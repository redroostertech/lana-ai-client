'use strict';

/**
 * Settings > Connectors view model (src/js/settings-connectors.model.js).
 * The server sends the personal connectors (GET /api/v1/me/connections); this
 * only arranges and words them for the list and the drawer.
 */
require('../../src/js/time-utils.js');
const M = require('../../src/js/settings-connectors.model');

const NOW = Date.parse('2026-12-12T17:00:00.000Z');
const GROUPS = [
  { id: 'messages', label: 'Messages', capabilities: [
    { capability: 'email.search', label: 'Search your mail', action_class: 'read' },
    { capability: 'email.send', label: 'Send a new email', action_class: 'commit', requires_approval: true }] },
  { id: 'drafts', label: 'Drafts', capabilities: [{ capability: 'email.draft', label: 'Write a draft', action_class: 'prepare' }] }
];
const TOOLS = {
  capability_groups: GROUPS,
  oauth_scopes: [{ scope: 'https://www.googleapis.com/auth/gmail.send', description: 'Send email as you.', used_for: [] }],
  capabilities: [{ capability: 'email.search', description: 'List message IDs.', action_class: 'read' }]
};

function payload(overrides) {
  return Object.assign({
    available: [
      { connector_id: 'gmail', name: 'Gmail', status: 'connected', source_id: 's-1', account: 'e2e@example.test',
        last_synced_at: '2026-12-12T16:48:00.000Z', setup: { description: 'Link your own Gmail.' }, tool_capabilities: TOOLS },
      { connector_id: 'google-calendar', name: 'Google Calendar', status: 'available', setup: { description: 'Link your calendar.' }, tool_capabilities: { capability_groups: [], oauth_scopes: [], capabilities: [] } },
      { connector_id: 'microsoft-outlook', name: 'Outlook', status: 'reauthorization_required', source_id: 's-3', account: 'me@outlook.test', tool_capabilities: {} },
      { connector_id: 'microsoft-teams', name: 'Teams', status: 'awaiting_admin_configuration', tool_capabilities: {} }
    ],
    connections: [{ id: 's-1', connector_id: 'gmail', created_at: '2026-12-10T15:00:00.000Z', sync_settings: { sync_frequency: 'daily' }, data_record_count: 42 }]
  }, overrides || {});
}

describe('rows', () => {
  const rows = M.rows(payload());

  test('sorted by name, one per personal connector', () => {
    expect(rows.map((row) => row.name)).toEqual(['Gmail', 'Google Calendar', 'Outlook', 'Teams']);
  });

  test('a connection carries its connected date, schedule and record count', () => {
    expect(rows[0]).toMatchObject({ source_id: 's-1', connected_at: '2026-12-10T15:00:00.000Z', record_count: 42, sync_frequency: 'daily' });
  });
});

describe('row view: one status, one quiet line, one button', () => {
  const view = (name) => M.rowView(M.rows(payload()).find((row) => row.name === name), { now: NOW });

  test('connected: Manage, account and how long ago it synced', () => {
    expect(view('Gmail')).toMatchObject({
      status: { label: 'Connected', color: 'green' },
      meta: 'Connected as e2e@example.test · Synced 12 minutes ago',
      action: { kind: 'manage', label: 'Manage' }
    });
  });

  test('connected but never synced says so, never N/A', () => {
    const row = M.rows(payload({ available: [{ connector_id: 'gmail', name: 'Gmail', status: 'connected', source_id: 's-1', account: 'a@b.test' }], connections: [] }))[0];
    expect(M.rowView(row, { now: NOW }).meta).toBe('Connected as a@b.test · Not synced yet');
  });

  test('not connected: Connect, and the description instead of a status line', () => {
    expect(view('Google Calendar')).toMatchObject({
      status: { label: 'Not connected', color: 'gray' }, meta: '', description: 'Link your calendar.',
      action: { kind: 'connect', label: 'Connect' }
    });
  });

  test('needs reconnect: Reconnect', () => {
    expect(view('Outlook')).toMatchObject({
      status: { label: 'Needs reconnect', color: 'yellow' },
      action: { kind: 'connect', label: 'Reconnect' }
    });
  });

  test('waiting on an administrator: no button, and the reason', () => {
    expect(view('Teams')).toMatchObject({ status: { label: 'Not connected' }, action: null });
    expect(view('Teams').meta).toMatch(/administrator/);
  });

  test('no row ever says N/A', () => {
    for (const row of M.rows(payload())) {
      expect(JSON.stringify(M.rowView(row, { now: NOW }))).not.toMatch(/N\/A/);
    }
  });
});

describe('drawer details', () => {
  const gmail = M.rows(payload())[0];
  const details = M.details(gmail, { now: NOW, timeZone: 'America/New_York' });

  test('account, connected date and last sync', () => {
    expect(details.title).toBe('Gmail connector');
    // The line under the name says which account is connected.
    expect(details.meta).toMatch(/^Connected as .+ · Synced /);
    expect(details.facts).toEqual([
      { label: 'Account', value: 'e2e@example.test' },
      { label: 'Connected', value: 'Dec 10, 2026' },
      { label: 'Last sync', value: '12 minutes ago' }
    ]);
  });

  test('permissions with plain descriptions', () => {
    expect(details.scopes).toEqual([{ scope: 'https://www.googleapis.com/auth/gmail.send', description: 'Send email as you.' }]);
  });

  test('what LANA can do: declared groups with counts, approval marked', () => {
    expect(details.groups.map((group) => [group.label, group.count])).toEqual([['Messages', 2], ['Drafts', 1]]);
    expect(details.groups[0].items[1]).toEqual({ label: 'Send a new email', needsApproval: true });
  });

  test('without declared groups, one ungrouped list from the capability descriptions (fallback)', () => {
    const bare = Object.assign({}, gmail, { tool_capabilities: { capabilities: [{ capability: 'x.read', description: 'Read x.' }] } });
    expect(M.details(bare, { now: NOW }).groups).toEqual([{ id: 'all', label: 'Actions', count: 1, items: [{ label: 'Read x.', needsApproval: false }] }]);
  });

  test('a scope with no declared description shows the scope itself', () => {
    const bare = Object.assign({}, gmail, { tool_capabilities: { oauth_scopes: [{ scope: 'openid', description: null }] } });
    expect(M.details(bare, { now: NOW }).scopes).toEqual([{ scope: 'openid', description: 'openid' }]);
  });

  test('the schedule the person chose is the current value', () => {
    expect(details.schedule.value).toBe('daily');
    expect(details.schedule.options.map((option) => option.value)).toEqual(['manual', 'hourly', 'daily', 'weekly']);
  });
});

describe('connector logos', () => {
  const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');

  test('the package logo sent inline reaches the list row and the panel', () => {
    const rows = M.rows({ available: [{ connector_id: 'gmail', name: 'Gmail', status: 'available', icon: svg }], connections: [] });
    expect(M.rowView(rows[0], { now: Date.now() }).icon).toBe(svg);
    expect(M.details(rows[0], { now: Date.now() }).icon).toBe(svg);
  });

  test('anything but an inline PNG or SVG falls back to the letter', () => {
    expect(M.iconOf('https://cdn.example.test/gmail.svg')).toBe('');
    expect(M.iconOf('ui/assets/gmail-icon.svg')).toBe('');
    expect(M.iconOf('data:text/html;base64,PHNjcmlwdD4=')).toBe('');
    expect(M.iconOf('data:image/svg+xml;base64,PHN2Zz4="onload=x')).toBe('');
    expect(M.iconOf(null)).toBe('');
  });
});

describe('last sync result', () => {
  const base = { connector_id: 'gmail', name: 'Gmail', status: 'connected', source_id: 's-1' };
  const withSync = (fields) => M.rows({ available: [base], connections: [Object.assign({ id: 's-1', connector_id: 'gmail' }, fields)] })[0];

  test('a sync that saved nothing because data types failed says so, with the reason', () => {
    const row = withSync({ sync_status: 'idle', last_sync_status: 'completed_with_warnings', last_records_synced: 0,
      last_sync_message: '3 data type(s) did not sync completely: email (failed: ...)' });
    expect(M.syncResult(row)).toEqual({ tone: 'warning', text: 'Last sync finished with problems · 0 records',
      detail: '3 data type(s) did not sync completely: email (failed: ...)' });
    expect(M.details(row, { now: Date.now() }).syncResult.tone).toBe('warning');
  });

  test('running, finished and failed syncs', () => {
    expect(M.syncResult(withSync({ sync_status: 'running' })).text).toBe('Syncing now...');
    expect(M.isSyncing(withSync({ sync_status: 'running' }))).toBe(true);
    expect(M.syncResult(withSync({ sync_status: 'idle', last_sync_status: 'completed', last_records_synced: 1 })).text)
      .toBe('Last sync finished · 1 record');
    expect(M.syncResult(withSync({ sync_status: 'idle', last_sync_status: 'failed', last_sync_message: 'Sign in again.' })))
      .toEqual({ tone: 'danger', text: 'Last sync failed', detail: 'Sign in again.' });
  });

  test('the newer of the two sync times is shown', () => {
    const row = M.rows({ available: [Object.assign({ last_synced_at: '2026-12-13T10:00:00Z' }, base)],
      connections: [{ id: 's-1', connector_id: 'gmail', last_sync_at: '2026-12-19T14:42:46Z' }] })[0];
    expect(row.last_synced_at).toBe('2026-12-19T14:42:46Z');
  });
});

describe('files the last sync skipped', () => {
  const base = { connector_id: 'onedrive', name: 'OneDrive', status: 'connected', source_id: 's-2' };
  const withSync = (fields) => M.rows({ available: [base], connections: [Object.assign({ id: 's-2', connector_id: 'onedrive' }, fields)] })[0];

  test('skips are said in plain words; unchanged files are not called skipped', () => {
    const row = withSync({ sync_status: 'idle', last_sync_status: 'completed', last_records_synced: 3,
      last_sync_skipped: { unsupported_type: 2, unchanged: 5, too_large: 1 } });
    const result = M.syncResult(row);
    expect(result.tone).toBe('success');
    expect(result.detail).toMatch(/2 files skipped: /);
    expect(result.detail).toMatch(/1 file skipped: /);
    expect(result.detail).not.toMatch(/unchanged/i);
  });

  test('a problem message and the skips both show; no skips adds nothing', () => {
    const row = withSync({ sync_status: 'idle', last_sync_status: 'completed_with_warnings',
      last_sync_message: 'One folder could not be read', last_sync_skipped: { unsupported_type: 1 } });
    expect(M.syncResult(row).detail).toMatch(/^One folder could not be read\. 1 file skipped: /);
    expect(M.syncResult(withSync({ sync_status: 'idle', last_sync_status: 'completed', last_sync_skipped: null })).detail).toBe('');
  });
});

describe('a last sync limited by run options', () => {
  const base = { connector_id: 'hubspot', name: 'HubSpot', status: 'connected', source_id: 's-3' };
  const withSync = (fields) => M.rows({ available: [base], connections: [Object.assign({ id: 's-3', connector_id: 'hubspot' }, fields)] })[0];

  test('says so on the run\'s own line, finished or finished with problems', () => {
    expect(M.syncResult(withSync({ sync_status: 'idle', last_sync_status: 'completed', last_records_synced: 4, last_sync_narrowed: true })).text)
      .toBe('Last sync finished · 4 records · Limited run (run options)');
    expect(M.syncResult(withSync({ sync_status: 'idle', last_sync_status: 'completed_with_warnings', last_records_synced: 1, last_sync_narrowed: true })).text)
      .toBe('Last sync finished with problems · 1 record · Limited run (run options)');
  });

  test('control: a normal run, or anything but true, says nothing extra', () => {
    expect(M.syncResult(withSync({ sync_status: 'idle', last_sync_status: 'completed', last_records_synced: 4 })).text).toBe('Last sync finished · 4 records');
    expect(M.syncResult(withSync({ sync_status: 'idle', last_sync_status: 'completed', last_records_synced: 4, last_sync_narrowed: 'true' })).text).toBe('Last sync finished · 4 records');
  });

  test('a failed or running sync is not called limited', () => {
    expect(M.syncResult(withSync({ sync_status: 'idle', last_sync_status: 'failed', last_sync_narrowed: true })).text).toBe('Last sync failed');
    expect(M.syncResult(withSync({ sync_status: 'running', last_sync_narrowed: true })).text).toBe('Syncing now...');
  });
});
