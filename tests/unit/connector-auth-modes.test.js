'use strict';

// Sign-in types the connector viewer offers for a package, and which one a
// source starts on (src/integrations/js/connector-auth-modes.js).

const path = require('path');

const M = require(path.join(__dirname, '..', '..', 'src', 'integrations', 'js', 'connector-auth-modes.js'));

const leadly = {
  auth: {
    type: 'oauth2_or_api_key',
    fields: [{ name: 'api_key', label: 'API Key', type: 'password' }],
    oauth2: { auth_url: 'https://a.test/authorize', scopes: ['read'] },
    api_key: { api_key_field: 'api_key', key_name: 'Authorization' }
  }
};
const monday = {
  auth: {
    type: 'oauth2_or_api_key',
    primary: 'oauth2',
    oauth2: { auth_url: 'https://b.test/authorize' },
    api_key: { api_key_field: 'api_token' }
  },
  configuration: { required_fields: [{ name: 'api_token', label: 'API v2 Token', type: 'password' }] }
};
const airtable = {
  auth: { type: 'api_key', api_key_field: 'personal_access_token', oauth2_alternative: { enabled: true, auth_url: 'https://c.test' } }
};

const types = (catalog) => M.listAuthModes(catalog).map((mode) => mode.type);
const start = (catalog, config) => M.defaultAuthModeType(catalog, config);

describe('connector auth modes', () => {
  test('a package with OAuth beside an API key offers both, OAuth first', () => {
    expect(types(leadly)).toEqual(['oauth2', 'api_key']);
    expect(types(monday)).toEqual(['oauth2', 'api_key']);
    expect(start(leadly, {})).toBe('oauth2');
    expect(start(monday, undefined)).toBe('oauth2');
  });

  test('each type carries its own fields, so OAuth does not ask for a key', () => {
    const [oauth, key] = M.listAuthModes(leadly);
    expect(oauth.config).toMatchObject({ type: 'oauth2', auth_url: 'https://a.test/authorize' });
    expect(oauth.config.fields).toBeUndefined();
    expect(key.config.fields.map((field) => field.name)).toEqual(['api_key']);
    expect(M.listAuthModes(monday)[1].config.fields).toEqual([expect.objectContaining({ name: 'api_token', label: 'API v2 Token' })]);
  });

  test('a source that already holds a key, or recorded a type, stays on it', () => {
    expect(start(leadly, { api_key_configured: true })).toBe('api_key');
    expect(start(monday, { api_token_configured: true })).toBe('api_key');
    expect(start(leadly, { auth_type: 'api_key' })).toBe('api_key');
    expect(start(leadly, { auth_type: 'oauth2', api_key_configured: true })).toBe('oauth2');
  });

  test('a package may name the API key as primary', () => {
    const catalog = { auth: { ...leadly.auth, primary: 'api_key' } };
    expect(types(catalog)).toEqual(['api_key', 'oauth2']);
    expect(start(catalog, {})).toBe('api_key');
  });

  test('only a declared client_credentials grant connects without a sign-in page', () => {
    const mode = (auth) => M.listAuthModes({ auth })[0];
    expect(M.connectsWithoutSignIn(mode({ type: 'oauth2', grant_type: 'client_credentials' }))).toBe(true);
    expect(M.connectsWithoutSignIn(mode({ type: 'oauth2' }))).toBe(false);
    expect(M.connectsWithoutSignIn(M.listAuthModes(leadly)[0])).toBe(false);
    expect(M.connectsWithoutSignIn(null)).toBe(false);
  });

  test('controls: other packages are unchanged', () => {
    expect(types(airtable)).toEqual(['api_key', 'oauth2']);
    expect(start(airtable, {})).toBe('api_key');
    expect(types({ auth: { type: 'oauth2' } })).toEqual(['oauth2']);
    expect(types({ auth: { type: 'basic' } })).toEqual(['basic']);
    expect(types({})).toEqual([]);
    expect(start({}, {})).toBe('');
  });
});
