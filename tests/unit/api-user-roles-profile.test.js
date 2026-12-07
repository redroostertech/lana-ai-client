'use strict';

// Admin-only controls (Lex.Auth.isAdmin, e.g. the fee review's Save buttons)
// read roles from the stored user. Sign in stored the short login user and
// only the dashboard loaded the full profile, so an admin who opened a matter
// or file first saw the non-admin view (Demo 06 finding, 2026-12-07).

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadApi(storedUser = null) {
  const store = { user: storedUser ? JSON.stringify(storedUser) : null };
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
      getItem: jest.fn((key) => (key === 'user' ? store.user : null)),
      setItem: jest.fn((key, value) => { if (key === 'user') store.user = value; }),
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
  context.window.api.__store = () => context.localStorage;
  return context.window.api;
}

const PROFILE = { profile: { user_id: 'u-1', org_id: 'org-1', role_name: 'org_admin', roles: ['org_admin'] } };

describe('ensureUserRoles', () => {
  test('a stored user with no role loads the profile once, and Lex.Auth can read the role', async () => {
    const api = loadApi({ id: 'u-1', email: 'a@firm.test', organizationId: 'org-1' });
    api.demoMode = false;
    api.token = 't';
    api.getProfile = jest.fn().mockResolvedValue(PROFILE);
    await Promise.all([api.ensureUserRoles(), api.ensureUserRoles()]);
    expect(api.getProfile).toHaveBeenCalledTimes(1);
    expect(JSON.parse(api.__store().getItem('user'))).toMatchObject({ role_name: 'org_admin', roles: ['org_admin'] });
  });

  test('control arm: a stored user that already has its roles is not refetched', async () => {
    const api = loadApi({ id: 'u-1', role_name: 'member', roles: ['member'] });
    api.demoMode = false;
    api.token = 't';
    api.getProfile = jest.fn().mockResolvedValue(PROFILE);
    await api.ensureUserRoles();
    expect(api.getProfile).not.toHaveBeenCalled();
  });

  test('a held session (MFA enrollment) or a required password change never loads the profile', async () => {
    for (const flags of [{ mfaEnrollmentRequired: true }, { mustChangePassword: true }]) {
      const api = loadApi({ id: 'u-1', ...flags });
      api.demoMode = false;
      api.token = 't';
      api.getProfile = jest.fn().mockResolvedValue(PROFILE);
      await api.ensureUserRoles();
      expect(api.getProfile).not.toHaveBeenCalled();
    }
  });

  test('a failed profile load keeps the stored user', async () => {
    const api = loadApi({ id: 'u-1', email: 'a@firm.test' });
    api.demoMode = false;
    api.token = 't';
    api.getProfile = jest.fn().mockRejectedValue(new Error('offline'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await api.ensureUserRoles();
    expect(JSON.parse(api.__store().getItem('user'))).toEqual({ id: 'u-1', email: 'a@firm.test' });
    warn.mockRestore();
  });
});

test('sign in loads the profile, so the first page after it has the roles', async () => {
  const api = loadApi();
  api.demoMode = false;
  api.post = jest.fn().mockResolvedValue({ token: 't', user: { id: 'u-1', email: 'a@firm.test' } });
  api.getProfile = jest.fn().mockResolvedValue(PROFILE);
  api.startSessionServices = jest.fn().mockResolvedValue();
  await api.login('a@firm.test', 'pw');
  expect(api.getProfile).toHaveBeenCalledTimes(1);
  expect(api.user).toMatchObject({ role_name: 'org_admin' });
});
