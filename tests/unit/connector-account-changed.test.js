/**
 * A sign-in with a different account than the connection holds is refused (POST /exchange,
 * 409 CONNECTOR_ACCOUNT_CHANGED). The message is written for people and shown as is; the
 * connection is unchanged, so it is not shown as failed or disconnected.
 */
const fs = require('fs');
const path = require('path');
const ConnectorOAuth = require('../../src/js/shared/connector-oauth-exchange');

const refusal = Object.assign(new Error('You signed in to a different QuickBooks company than this connection uses.'), {
  status: 409,
  code: 'CONNECTOR_ACCOUNT_CHANGED'
});

test('isAccountChanged spots only that refusal', () => {
  expect(ConnectorOAuth.isAccountChanged(refusal)).toBe(true);
  expect(ConnectorOAuth.isAccountChanged(Object.assign(new Error('x'), { status: 409, code: 'OTHER' }))).toBe(false);
  expect(ConnectorOAuth.isAccountChanged(Object.assign(new Error('x'), { status: 500, code: 'CONNECTOR_ACCOUNT_CHANGED' }))).toBe(false);
  expect(ConnectorOAuth.isAccountChanged(null)).toBe(false);
});

test('the connector page shows it as a notice, not an error, and refreshes nothing', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../src/integrations/connector-viewer.html'), 'utf8');
  const exchangeCatch = html.slice(html.indexOf("console.error('[Connector Viewer] OAuth callback exchange failed', error);") - 800, html.indexOf("console.error('[Connector Viewer] OAuth callback exchange failed', error);") + 400);
  // The server's words as a notice, then the choice (connector-account-change.js); nothing
  // is refreshed until a choice is made.
  const branch = exchangeCatch.slice(exchangeCatch.indexOf('if (window.ConnectorOAuth.isAccountChanged(error)) {'), exchangeCatch.indexOf("console.error('[Connector Viewer] OAuth callback exchange failed'"));
  expect(branch).toMatch(/showPageAlert\(error\.message, 'info'\);\s*openAccountChangeChoice\(pending\);/);
  expect(branch).toMatch(/return;\s*\}\s*$/);
  expect(branch).not.toMatch(/refreshBaseData|showPageAlert\([^)]*'error'\)/);
});

test('the connect wizard keeps the person where they are (no jump back to the first step)', () => {
  const js = fs.readFileSync(path.join(__dirname, '../../src/js/lex/components/integrations/lex-connect-wizard.js'), 'utf8');
  expect(js).toMatch(/window\.ConnectorOAuth\.isAccountChanged\(error\) \? -1 : Model\(\)\.firstFieldStepIndex\(self\._model\)/);
});
