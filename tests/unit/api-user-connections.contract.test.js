'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadApi() {
  const context = {
    console,
    URLSearchParams,
    AbortController,
    FormData: class FormData {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: jest.fn(),
    localStorage: {
      getItem: jest.fn(() => null),
      setItem: jest.fn(),
      removeItem: jest.fn()
    },
    document: {
      addEventListener: jest.fn(),
      body: {},
      getElementById: jest.fn(() => null)
    },
    location: {
      protocol: 'http:',
      origin: 'http://client.test',
      pathname: '/app.html'
    },
    LanaConfig: {},
    LanaTime: {
      nowMs: jest.fn(() => 1000),
      millisecondsSince: jest.fn((start) => 1000 - start),
      MS_PER_MINUTE: 60000
    }
  };
  context.window = context;
  context.globalThis = context;

  const apiPath = path.join(__dirname, '../../src/js/api.js');
  vm.runInNewContext(fs.readFileSync(apiPath, 'utf8'), context, { filename: apiPath });
  return context.window.api;
}

describe('ApiClient user connection OAuth contract', () => {
  test('starts authorization without sending a client-chosen redirect_uri', async () => {
    const api = loadApi();
    api.post = jest.fn().mockResolvedValue({});

    await api.connectUserConnection('google-drive');

    expect(api.post).toHaveBeenCalledWith('/api/v1/me/connections/google-drive/connect', {});
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('redirect_uri');
  });

  test('still forwards a redirect_uri when a caller explicitly supplies one', async () => {
    const api = loadApi();
    api.post = jest.fn().mockResolvedValue({});

    await api.connectUserConnection('quickbooks', 'https://example.test/oauth/callback/quickbooks');

    expect(api.post).toHaveBeenCalledWith('/api/v1/me/connections/quickbooks/connect', {
      redirect_uri: 'https://example.test/oauth/callback/quickbooks'
    });
  });

  test('completes authorization with only the code and state', async () => {
    const api = loadApi();
    api.post = jest.fn().mockResolvedValue({});

    await api.completeUserConnection('google-drive', { code: 'abc', state: 'xyz' });

    expect(api.post).toHaveBeenCalledWith('/api/v1/me/connections/google-drive/complete', {
      code: 'abc',
      state: 'xyz'
    });
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('redirect_uri');
  });

  test('still forwards a redirect_uri supplied by a completion caller', async () => {
    const api = loadApi();
    api.post = jest.fn().mockResolvedValue({});

    await api.completeUserConnection('quickbooks', {
      code: 'abc',
      state: 'xyz',
      redirect_uri: 'https://example.test/oauth/callback/quickbooks'
    });

    expect(api.post).toHaveBeenCalledWith('/api/v1/me/connections/quickbooks/complete', {
      code: 'abc',
      state: 'xyz',
      redirect_uri: 'https://example.test/oauth/callback/quickbooks'
    });
  });
});

// The person's own connectors moved from settings-v2.js (Plugins) into
// pages/settings-connectors.js (Settings > Connectors) on 2026-12-12.
const CONNECTORS_PAGE = path.join(__dirname, '../../src/js/pages/settings-connectors.js');

describe('Settings > Connectors never hardcodes an OAuth redirect target', () => {
  const source = fs.readFileSync(CONNECTORS_PAGE, 'utf8');

  test('settings-connectors.js does not define a custom-scheme redirect URI', () => {
    expect(source).not.toContain('lana-ai://oauth/callback');
    expect(source).not.toContain('USER_CONNECTION_REDIRECT_URI');
  });

  test('settings-connectors.js does not send redirect_uri on user connection calls', () => {
    expect(source).not.toContain('redirect_uri');
  });
});

describe('Settings > Connectors connect button state', () => {
  const source = fs.readFileSync(CONNECTORS_PAGE, 'utf8');

  /**
   * settings-connectors.js is a self-executing IIFE that runs init() on load,
   * so it cannot be required in isolation. Assert on the structure of the one
   * function instead.
   */
  function connectBody() {
    const start = source.indexOf('function connect(');
    expect(start).toBeGreaterThan(-1);
    const next = source.indexOf('\n  function ', start + 1);
    return source.slice(start, next === -1 ? source.length : next);
  }

  test('the spinner is cleared once, in the step after every outcome', () => {
    const body = connectBody();
    // One set, and one clear in the step that runs after success, a missing
    // authorization URL and a rejected request alike. Without it the row spins
    // forever whenever no deep link ever arrives: the provider refused before
    // redirecting, the user closed the tab, or the deep link failed to route.
    expect(body.match(/btn\.loading = true/g)).toHaveLength(1);
    expect(body.match(/btn\.loading = false/g)).toHaveLength(1);
    const clear = body.indexOf('btn.loading = false');
    const settle = body.lastIndexOf('.then(function ()');
    expect(body.lastIndexOf('.catch(')).toBeLessThan(settle);
    expect(settle).toBeLessThan(clear);
  });

  test('the pending OAuth state survives the spinner reset', () => {
    const body = connectBody();
    const assignPending = body.indexOf('pendingOAuth = {');
    const opened = body.indexOf('openExternal(');
    // The spinner is presentation. Clearing it must not discard the flow state,
    // or a deep link arriving late would be dropped.
    expect(assignPending).toBeGreaterThan(-1);
    expect(assignPending).toBeLessThan(opened);
    expect(body).not.toContain('pendingOAuth = null');
  });
});
