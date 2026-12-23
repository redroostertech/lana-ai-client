/**
 * login.html wiring for self-serve onboarding:
 * - when the organization cannot be found or reached, Step 1 shows what to
 *   check, a retry and the support address (before: one toast, then stuck).
 *
 * Runs the REAL login.html inline script with js/shared/org-discovery.js in a
 * vm sandbox and a hand-built DOM stub (repo convention: no jsdom).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadSessionGate } = require('./helpers/session-gate');

const ROOT = path.resolve(__dirname, '../..');

function makeElement(id) {
  const classes = new Set(['hidden']);
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    type: 'password',
    checked: false,
    disabled: false,
    readOnly: true,
    placeholder: '',
    dataset: {},
    _handlers: {},
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
    },
    addEventListener(event, handler) {
      (this._handlers[event] = this._handlers[event] || []).push(handler);
    },
    focus() {},
  };
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// Discovery is asked by the main process (discovery:resolve). The test's fetch plays the
// control plane; this answers the page the way main does.
function discoveryThroughMain(fetch) {
  return {
    resolve: async (orgId, domain) => {
      let response;
      try {
        response = await fetch('https://control-plane.test/lana-ai/v1/discovery', { method: 'POST', body: JSON.stringify({ org_id: orgId, domain }) });
      } catch (_) {
        return { reached: false };
      }
      let body = null;
      try { body = await response.json(); } catch (_) { body = null; }
      return { reached: true, status: response.status, body };
    }
  };
}

function loadLogin({ fetch, electronAPI = undefined, reachability = null, isElectron = false, authenticated = false, cachedFirm }) {
  electronAPI = {
    getConfig: async () => ({}),
    saveSettings: async () => ({ success: true }),
    ...(electronAPI || {}),
    discovery: discoveryThroughMain(fetch)
  };
  const loginHtml = fs.readFileSync(path.join(ROOT, 'src/login.html'), 'utf8');
  const inlineScripts = [...loginHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const mainScript = inlineScripts.reduce((a, b) => (b.length > a.length ? b : a));

  const toasts = [];
  const logins = [];
  const authClears = [];
  const navigations = [];
  const elements = new Map();
  const doc = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeElement(id));
      return elements.get(id);
    },
    addEventListener() {},
    readyState: 'complete',
  };

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: doc,
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    setTimeout: () => 0,
    clearTimeout() {},
    fetch,
    AbortSignal: { timeout: () => undefined },
    URL,
    URLSearchParams,
    Event: function Event(type) { this.type = type; },
    navigator: { platform: 'MacIntel' },
    isElectron,
    lanaAuthToken: { clear: () => authClears.push('clear') },
    ServerReachability: reachability || { buildUnreachableMessage: () => 'Server did not answer.', buildCertificateMessage: () => '' },
    electronAPI,
    AccountStatus: { classifyLoginFailure: () => 'unknown' },
    LanaSessionGate: loadSessionGate(),
    Toast: {
      success: (m) => toasts.push({ level: 'success', message: m }),
      info: (m) => toasts.push({ level: 'info', message: m }),
      error: (m) => toasts.push({ level: 'error', message: m }),
    },
    api: {
      baseUrl: null,
      token: null,
      user: null,
      isAuthenticated: () => authenticated,
      isTokenExpired: () => !authenticated,
      login: async (email, password) => {
        logins.push({ email, password });
        return { token: 't', user: { id: 'u1', email } };
      },
    },
    location: { href: '', search: '', replace: (page) => navigations.push(page) },
    Date,
    JSON,
    Promise,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  if (cachedFirm) sandbox.localStorage.setItem('lana_saved_server', JSON.stringify(cachedFirm));
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/js/shared/org-discovery.js'), 'utf8'), sandbox);
  vm.runInContext(mainScript, sandbox, { filename: 'login-inline.js' });

  return { sandbox, elements, el: (id) => doc.getElementById(id), toasts, logins, authClears, navigations };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('an existing Electron session', () => {
  const cachedFirm = { url: 'https://old.example', orgId: 'old', domain: 'old.example' };

  test('a token with a saved firm can open the app', async () => {
    const page = loadLogin({
      fetch: async () => { throw new Error('no fetch'); },
      isElectron: true,
      authenticated: true,
      electronAPI: { getSavedServer: async () => ({ success: true, server: { url: 'https://firm.example.test' } }) }
    });
    await flush();
    expect(page.authClears).toEqual([]);
    expect(page.navigations).toEqual(['dashboard.html']);
  });

  test.each([
    ['missing firm', async () => ({ success: true, server: null })],
    ['missing URL', async () => ({ success: true, server: {} })],
    ['unsuccessful read', async () => ({ success: false })],
    ['rejected read', async () => { throw new Error('unavailable'); }]
  ])('%s cannot resume a cached firm or open the dashboard', async (_, getSavedServer) => {
    const page = loadLogin({
      fetch: jest.fn(), cachedFirm,
      isElectron: true,
      authenticated: true,
      electronAPI: { getSavedServer }
    });
    await flush();
    expect(page.authClears).toEqual(['clear']);
    expect(page.sandbox.api.token).toBeNull();
    expect(page.sandbox.api.user).toBeNull();
    expect(page.navigations).toEqual([]);
    expect(page.el('step2').classList.contains('hidden')).toBe(true);
    expect(page.sandbox.fetch).not.toHaveBeenCalled();
    expect(page.sandbox.localStorage.getItem('lana_saved_server')).toBeNull();
  });

  test('signing back in uses the saved firm’s direct URL even when the cache is stale', async () => {
    const server = { url: 'http://127.0.0.1:46180', chefUrl: 'https://firm.example', orgId: 'firm', localEngine: true };
    const page = loadLogin({
      fetch: jest.fn(), cachedFirm, isElectron: true,
      electronAPI: { getSavedServer: async () => ({ success: true, server }) }
    });
    await flush();
    expect(page.el('connectedOrgName').textContent).toBe('firm');
    expect(page.sandbox.api.baseUrl).toBe(server.chefUrl);
    expect(page.el('step2').classList.contains('hidden')).toBe(false);
    page.el('changeOrgBtn')._handlers.click[0]();
    expect(page.authClears).toEqual(['clear']);
    expect(page.sandbox.localStorage.getItem('lana_saved_server')).toBeNull();
  });
});

describe('a connect link (lana-ai://connect/<org-id>)', () => {
  test('an invalid link shows "Invalid connection link." in the page\'s error box, no modal', async () => {
    const page = loadLogin({ fetch: async () => { throw new Error('no fetch'); }, electronAPI: {
      onConnectLink: () => {},
      takeConnectLink: async () => ({ orgId: null, error: 'invalid_link' })
    } });
    await flush();
    expect(page.el('discoveryError').classList.contains('hidden')).toBe(false);
    expect(page.el('discoveryErrorTitle').textContent).toBe('Invalid connection link.');
    expect(page.el('discoveryErrorSupport').textContent).toContain('support@redroostertec.com');
  });

  test('a valid link fills in the organization ID, now or later', async () => {
    let later;
    const page = loadLogin({ fetch: async () => { throw new Error('no fetch'); }, electronAPI: {
      onConnectLink: (callback) => { later = callback; },
      takeConnectLink: async () => ({ orgId: 'smithlaw', error: null })
    } });
    await flush();
    expect(page.el('orgId').value).toBe('smithlaw');
    later({ orgId: 'jonesfirm', error: null });
    expect(page.el('orgId').value).toBe('jonesfirm');
  });
});

describe('Step 1: the organization cannot be found or reached', () => {
  test.each([
    ['not found', async () => ({ ok: false, status: 404, json: async () => ({ error: 'Organization not found or inactive' }) }), 'We could not find that organization'],
    ['no network', async () => { throw new TypeError('Failed to fetch'); }, 'LANA could not reach the sign-in service'],
  ])('%s shows what to check, a retry and support', async (_label, fetch, title) => {
    const page = loadLogin({ fetch });
    page.el('orgId').value = 'smithlaw';
    page.el('serverUrl').value = 'smithlaw.lanaai.io';

    await page.el('discoveryForm')._handlers.submit[0]({ preventDefault() {} });
    await flush();

    expect(page.el('discoveryError').classList.contains('hidden')).toBe(false);
    expect(page.el('discoveryErrorTitle').textContent).toBe(title);
    expect(page.el('discoveryErrorSupport').textContent).toContain('support@redroostertec.com');
    expect(page.el('discoveryRetryBtn')._handlers.click).toHaveLength(1);
    expect(page.el('connectBtn').disabled).toBe(false);
  });

  test('a later successful Connect hides the failure', async () => {
    let fail = true;
    const fetch = async (url) => {
      if (fail) throw new TypeError('Failed to fetch');
      if (String(url).includes('/api/health/discovery')) return { ok: true, status: 200, json: async () => ({ status: 'healthy' }) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'healthy',
          discovery: { static_ip: '10.0.0.5', port: 8080 },
          server: { org_id: 'smithlaw', org_name: 'Smith Law' },
        }),
      };
    };
    const page = loadLogin({ fetch });
    page.el('orgId').value = 'smithlaw';
    page.el('serverUrl').value = 'smithlaw.lanaai.io';
    const submit = page.el('discoveryForm')._handlers.submit[0];

    await submit({ preventDefault() {} });
    expect(page.el('discoveryError').classList.contains('hidden')).toBe(false);

    fail = false;
    await submit({ preventDefault() {} });
    await flush();
    expect(page.el('discoveryError').classList.contains('hidden')).toBe(true);
    expect(page.sandbox.api.baseUrl).toBe('http://10.0.0.5:8080');
  });

  test('a firm is not treated as connected when Electron could not save it', async () => {
    const fetch = async (url) => {
      if (String(url).includes('/api/health/discovery')) return { ok: true, status: 200, json: async () => ({ status: 'healthy' }) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'healthy',
          discovery: { static_ip: '10.0.0.5', port: 8080 },
          server: { org_id: 'smithlaw', org_name: 'Smith Law' },
        }),
      };
    };
    const page = loadLogin({ fetch, electronAPI: { saveSettings: async () => ({ success: false }) } });
    page.el('orgId').value = 'smithlaw';
    page.el('serverUrl').value = 'smithlaw.lanaai.io';

    await page.el('discoveryForm')._handlers.submit[0]({ preventDefault() {} });
    await flush();

    expect(page.el('discoveryError').classList.contains('hidden')).toBe(false);
    expect(page.el('step2').classList.contains('hidden')).toBe(true);
    expect(page.sandbox.localStorage.getItem('lana_saved_server')).toBeNull();
    expect(page.sandbox.api.baseUrl).toBeNull();
  });
});

// A hardware box's Chef (electron-chef-pin.js): the control plane's pin is set
// in the main process before the page probes the box, carried into the saved
// server, and a refused certificate is explained rather than "not reachable".
describe('Step 1: a hardware box with a pinned certificate', () => {
  const PIN = 'ab'.repeat(32);
  const reachability = require(path.join(ROOT, 'src/js/shared/server-reachability.js'));

  function boxFetch(probe, order) {
    return async (url) => {
      if (String(url).includes('/api/health/discovery')) { order.push('probe ' + url); return probe(); }
      return { ok: true, status: 200, json: async () => ({ status: 'healthy', chef_cert_sha256: PIN, discovery: { static_ip: '10.0.0.5', port: 8080, chef_cert_sha256: PIN }, server: { org_id: 'smithlaw', org_name: 'Smith Law' } }) };
    };
  }
  function electron(order, refusal = null) {
    const saved = [];
    return {
      saved,
      api: {
        getConfig: async () => ({}),
        saveSettings: async (settings) => { saved.push(settings); return { success: true }; },
        chefPin: {
          prepare: async (server) => { order.push('prepare ' + server.url + ' ' + server.chefCertSha256); return { success: true, pinned: true }; },
          refusal: async () => ({ success: true, reason: refusal })
        }
      }
    };
  }

  test('the pin is prepared before the probe, the box is reached over https, and the pin is saved', async () => {
    const order = [];
    const app = electron(order);
    const page = loadLogin({ fetch: boxFetch(async () => ({ ok: true, status: 200, json: async () => ({ status: 'healthy' }) }), order), electronAPI: app.api, reachability });
    page.el('orgId').value = 'smithlaw';
    page.el('serverUrl').value = 'smithlaw.lanaai.io';
    await page.el('discoveryForm')._handlers.submit[0]({ preventDefault() {} });
    await flush();
    expect(order).toEqual(['prepare https://10.0.0.5:8080 ' + PIN, 'probe https://10.0.0.5:8080/api/health/discovery']);
    expect(app.saved[0]).toMatchObject({ url: 'https://10.0.0.5:8080', chefCertSha256: PIN });
  });

  test('a certificate that is not the pinned one is named, not reported as unreachable', async () => {
    const order = [];
    const app = electron(order, 'mismatch');
    const page = loadLogin({ fetch: boxFetch(async () => { throw new TypeError('Failed to fetch'); }, order), electronAPI: app.api, reachability });
    page.el('orgId').value = 'smithlaw';
    page.el('serverUrl').value = 'smithlaw.lanaai.io';
    await page.el('discoveryForm')._handlers.submit[0]({ preventDefault() {} });
    await flush();
    expect(page.el('discoveryErrorDetail').textContent).toMatch(/did not present the security certificate on record for Smith Law/);
    expect(app.saved).toEqual([]);
  });

  test('plain HTTP to a box with no pin (403 HTTPS_REQUIRED) says a secure connection is needed', async () => {
    const order = [];
    const app = electron(order);
    const fetch = async (url) => {
      if (String(url).includes('/api/health/discovery')) return { ok: false, status: 403, json: async () => ({ error: 'HTTPS required', code: 'HTTPS_REQUIRED' }) };
      return { ok: true, status: 200, json: async () => ({ status: 'healthy', discovery: { static_ip: '10.0.0.5', port: 8080 }, server: { org_id: 'smithlaw', org_name: 'Smith Law' } }) };
    };
    const page = loadLogin({ fetch, electronAPI: app.api, reachability });
    page.el('orgId').value = 'smithlaw';
    page.el('serverUrl').value = 'smithlaw.lanaai.io';
    await page.el('discoveryForm')._handlers.submit[0]({ preventDefault() {} });
    await flush();
    expect(page.el('discoveryErrorDetail').textContent).toMatch(/needs a secure connection, and LANA has no security certificate on record/);
  });
});
