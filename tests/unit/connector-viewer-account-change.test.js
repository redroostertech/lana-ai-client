'use strict';

// Connector viewer wiring for account switching. The screens and their words
// are tested in connector-account-change.ui.test.js and .model.test.js;
// this checks the viewer hands them the right connection and waits for them.

const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '../../src/integrations/connector-viewer.html'), 'utf8');
const between = (start, end) => {
  const from = html.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return html.slice(from, html.indexOf(end, from + start.length));
};

describe('connector viewer: account switching', () => {
  test('loads the screens, their calls, their words and their styles', () => {
    ['../js/shared/connector-account-change.model.js', '../js/services/connector-account-change-api.service.js',
      '../js/shared/connector-account-change.js', '../js/lex/components/form/lex-radio.js', '../css/connector-account-change.css']
      .forEach((file) => expect(html).toContain(file));
  });

  test('a sign-in with a different account opens the choice from the 409, not a passing alert', () => {
    const handler = between('window.ConnectorOAuth.isAccountChanged(error)', 'console.error(\'[Connector Viewer] OAuth callback exchange failed\'');
    expect(handler).toMatch(/LanaAccountChangeModel\.fromConflict\(error\)/);
    expect(handler).toMatch(/openAccountChangeChoice\(pending\)/);
  });

  test('every completed sign-in asks the server for a pending change (the callback may not carry the 409)', () => {
    const success = between("showPageAlert(`Completing ${state.connectorName} authorization...`, 'info');", '} catch (error) {');
    expect(success).toMatch(/checkAccountChangeAfterSignIn\(\);/);
    const redirect = between("if (oauthSuccess === 'true') {", '} else if (oauthError) {');
    expect(redirect).toMatch(/checkAccountChangeAfterSignIn\(\);/);
    const fn = between('function checkAccountChangeAfterSignIn()', 'async function loadHealthNotice()');
    expect(fn).toMatch(/LanaAccountChange\.checkAfterSignIn\(\{ api, sourceId: state\.sourceId, onDone: accountChangeDone \}\)/);
  });

  test('the choice is for this connection, and afterwards the page reloads what it shows', () => {
    const fn = between('function openAccountChangeChoice(', 'async function loadHealthNotice()');
    expect(fn).toMatch(/sourceId: state\.sourceId/);
    expect(fn).toMatch(/openFromConflict\(/);
    expect(fn).toMatch(/LanaAccountChangeModel\.failureText\(error\)/);
    expect(fn).toMatch(/openPending\(/);
    expect(fn).toMatch(/onDone: accountChangeDone/);
    const done = between('async function accountChangeDone(result)', 'function openAccountChangeChoice(');
    expect(done).toMatch(/refreshBaseData\(false\)/);
    expect(done).toMatch(/loadHealthNotice\(\)/);
    expect(done).toMatch(/notifyConnectionsChanged\(\)/);
  });

  test('the health notice button opens the choice, and tells Run to wait', () => {
    const load = between('async function loadHealthNotice()', 'async function init()');
    expect(load).toMatch(/closest\('\[data-health-account-change\]'\)/);
    expect(load).toMatch(/openAccountChangeChoice\(\)/);
    expect(load).toMatch(/notice && notice\.accountChange \? notice : null/);
    expect(load).toMatch(/state\.accountChangePending = accountChange;/);
  });

  test('Run: Sync is disabled while the choice is open, with a button to make it', () => {
    const body = between('function renderRunTab()', "LanaDomActions.on('click', 'runManualSync'");
    expect(body).toMatch(/const accountChange = signedIn \? state\.accountChangePending : null;/);
    expect(body).toMatch(/const ready = signedIn && !setupPending && !accountChange && !cannotSync;/);
    expect(body).toMatch(/accountChange \? `<button type="button"\$\{LanaDomActions\.on\('click', 'openAccountChangeChoice', \[\]\)\}[^`]*>Choose what to do<\/button>`/);
  });

  test('a sync started anyway stops before calling the server', () => {
    const fn = between('async function runManualSync()', 'const startDate');
    expect(fn).toMatch(/if \(state\.accountChangePending\) \{\s*throw new Error\(window\.LanaAccountChangeModel\.syncBlockedText\(\)\);/);
  });

  test('Disconnect asks what happens to the records', () => {
    const button = between('id="disconnectConnectorBtn"', '</button>');
    expect(button).toContain("LanaDomActions.on('click', 'openDisconnectChoice', [])");
    const fn = between('function openDisconnectChoice()', 'async function copyWebhookEndpointUrl()');
    expect(fn).toMatch(/LanaAccountChange\.openDisconnect\(/);
    expect(fn).toMatch(/sourceId: state\.sourceId/);
    expect(html).toMatch(/'openDisconnectChoice',/);
    expect(html).toMatch(/'openAccountChangeChoice',/);
  });

  test('Output lists the connection\'s archives when the tab opens', () => {
    expect(html).toMatch(/<div id="archivesPanel"[^>]*>[\s\S]*Archived records[\s\S]*<div id="archivesList"/);
    const tab = between('function switchTab(tabName)', 'function renderTabs()');
    expect(tab).toMatch(/if \(tabName === 'data'\) \{\s*loadArchives\(\);/);
    const fn = between('function loadArchives()', 'function openAccountChangeChoice(');
    expect(fn).toMatch(/LanaAccountChange\.renderArchives\(document\.getElementById\('archivesList'\), \{ api, sourceId: state\.sourceId \}\)/);
  });
});
