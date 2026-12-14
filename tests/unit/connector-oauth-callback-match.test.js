/**
 * A connector page answers only the OAuth callback for the sign in it started.
 *
 * 2026-12-11, Whitfield & Park: every connector viewer opened in a session
 * added a callback listener on the parent window and never removed it, with
 * no state check. One Google callback was then exchanged as Calendar, Docs,
 * Drive and Sheets at once; the wrong requests used up Drive's state and Drive
 * never connected.
 */

const ConnectorOAuth = require('../../src/js/shared/connector-oauth-exchange.js');

describe('callbackMatchesState', () => {
  const STATE = 'a'.repeat(64);

  test.each([
    ['the callback for this page\'s own sign in', { code: 'c', state: STATE }, STATE, true],
    ['an error callback for this page\'s own sign in', { error: 'access_denied', state: STATE }, STATE, true],
    ['a callback for another connector\'s sign in', { code: 'c', state: 'b'.repeat(64) }, STATE, false],
    ['a callback with no state', { code: 'c' }, STATE, false],
    ['any callback when this page started no sign in', { code: 'c', state: STATE }, '', false],
    ['any callback when this page started no sign in (null)', { code: 'c', state: STATE }, null, false],
    ['an empty-state callback when this page started no sign in', { code: 'c', state: '' }, '', false],
    ['no payload', null, STATE, false]
  ])('%s', (_label, data, expected, matches) => {
    expect(ConnectorOAuth.callbackMatchesState(data, expected)).toBe(matches);
  });

  test('the state is read from the sign in link the page opened', () => {
    const url = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=' + STATE + '&scope=y';
    const expected = ConnectorOAuth.stateFromAuthorizationUrl(url);
    expect(ConnectorOAuth.callbackMatchesState({ code: 'c', state: STATE }, expected)).toBe(true);
    expect(ConnectorOAuth.callbackMatchesState({ code: 'c', state: 'c'.repeat(64) }, expected)).toBe(false);
  });
});

describe('connector viewer listener', () => {
  // The viewer's listener lives inline in connector-viewer.html; it must ask
  // callbackMatchesState before it exchanges anything, and remember the
  // state of the link it opened.
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '../../src/integrations/connector-viewer.html'), 'utf8');
  const handler = html.slice(html.indexOf('function registerElectronOAuthCallbackHandler'), html.indexOf('async function copyWebhookEndpointUrl'));

  test('checks the callback state before the error branch and before the exchange', () => {
    const check = handler.indexOf('callbackMatchesState(data, state.oauthExpectedState)');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(handler.indexOf('if (data.error)'));
    expect(check).toBeLessThan(handler.indexOf('exchangeCode('));
  });

  test('records the state of the sign in link it fetched', () => {
    expect(html).toMatch(/state\.oauthExpectedState = window\.ConnectorOAuth\.stateFromAuthorizationUrl\(result\.authorization_url\)/);
  });
});
