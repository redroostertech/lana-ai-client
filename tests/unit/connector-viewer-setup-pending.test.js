'use strict';

// Connector viewer, when a pick is still missing after sign-in (health reason
// setup_incomplete with setup_needed). Michael's Sheets test, 2026-12-17: the
// notice sent him to the Data Connectors page, Run's Sync started a run that
// failed with "Setup is not finished", and the log showed a raw stack.
// The copy is tested in connector-health-view.test.js; this checks the wiring.

const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '../../src/integrations/connector-viewer.html'), 'utf8');
const between = (start, end) => {
  const from = html.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return html.slice(from, html.indexOf(end, from + start.length));
};

describe('connector viewer: setup not finished', () => {
  test('the notice button opens the Configuration tab', () => {
    const load = between('async function loadHealthNotice()', 'async function init()');
    expect(load).toMatch(/closest\('\[data-health-open-tab\]'\)/);
    expect(load).toMatch(/switchTab\(button\.getAttribute\('data-health-open-tab'\)\)/);
  });

  test('the health notice tells Run that a pick is missing', () => {
    const load = between('async function loadHealthNotice()', 'async function init()');
    expect(load).toMatch(/notice && notice\.setup \? notice : null/);
    expect(load).toMatch(/state\.setupPending = pending;\s*renderRunTab\(\);/);
  });

  test('Sync is disabled with the same hint and a button to Configuration', () => {
    const body = between('function renderRunTab()', "LanaDomActions.on('click', 'runManualSync'");
    expect(body).toMatch(/const ready = signedIn && !setupPending && !accountChange && !cannotSync;/);
    expect(body).toMatch(/label: 'Setup is not finished', message: setupPending\.reason/);
    expect(body).toMatch(/setupPending \? `<button type="button"\$\{LanaDomActions\.on\('click', 'openChooseWhatToSync', \[\]\)\}[^`]*>Open Configuration<\/button>`/);
  });

  test('the Sync button itself carries the disabled state', () => {
    const at = html.indexOf("LanaDomActions.on('click', 'runManualSync', [])");
    expect(html.slice(at, at + 120)).toContain('${disabledAttr}');
  });

  test('a sync started anyway stops before calling the server', () => {
    const fn = between('async function runManualSync()', 'const startDate');
    expect(fn).toMatch(/if \(state\.setupPending\) \{\s*throw new Error\(state\.setupPending\.reason\);/);
  });

  test('control: the custom API request needs only the sign-in', () => {
    const custom = between('id="customRequestMethod"', "'clearCustomApiRequest'");
    expect(custom).not.toMatch(/\$\{disabledAttr\}/);
    expect(custom).toMatch(/\$\{apiDisabledAttr\}/);
  });

  test('the log Error box shows the message, never the stack', () => {
    const box = between('${errorText ? `', '${hasMetadata');
    expect(box).toContain('${escapeHtml(errorText)}');
    expect(box).not.toMatch(/<pre/);
    expect(html).not.toMatch(/errorDetailsJson/);
  });
});

// A connector whose package cannot sync (the server's supports_sync false on
// GET /integrations/connectors): Run says so and Sync stays disabled, so no
// sync that can only fail is started.
describe('connector viewer: a connector that cannot sync', () => {
  test('the connection row from the server sets it', () => {
    expect(between('const match = installedConnectors.find(', 'if (!state.sourceId && (state.connectorType')).toMatch(/state\.cannotSync = match\.supports_sync === false;/);
  });

  test('Run explains it first and Sync is not ready', () => {
    const body = between('function renderRunTab()', "LanaDomActions.on('click', 'runManualSync'");
    expect(body).toMatch(/const cannotSync = state\.cannotSync === true;/);
    expect(body).toMatch(/const setupState = cannotSync\s*\? \{ label: "This connector can't sync yet"/);
  });
});
