'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { presentServer } = require('../../electron-api-base');
const { authoring, preview } = require('../fixtures/research-authoring-v1.json');

const base = 'https://chef.example.test:443';
const root = 'https://chef.example.test/api/v1/agents/research-drafts/';
const source = fs.readFileSync(path.resolve(__dirname, '../../src/js/api.js'), 'utf8');
const canary = 'TEST PRIVATE 𐀀';
const claims = { userId: 'member', organizationId: 'org-uuid', exp: 2000000000,
  aud: 'lana:user-session', iss: 'lana:box' };
const jwt = data => 'test.' + Buffer.from(JSON.stringify(data)).toString('base64url') + '.signature';

function reply(data, options = {}) {
  return new Response(typeof data === 'string' ? data : JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' }, ...options
  });
}

function setup() {
  const log = jest.fn();
  const w = {
    console: { log, error: log, warn: log, debug: log }, setTimeout, clearTimeout, performance, TextEncoder, TextDecoder,
    URL, AbortController, atob, fetch: jest.fn(async () => reply(authoring)), document: { addEventListener() {} },
    location: { protocol: 'lana-app:', hostname: 'app', pathname: '/agents/index.html' },
    localStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() }, LanaConfig: {}
  };
  w.window = w;
  vm.runInNewContext(source, w);
  const api = w.api;
  api.user = { id: 'member', organizationId: 'org-uuid', is_active: true, status: 'active',
    roles: [{ name: 'org_admin', permissions: ['agents:configure'] }] };
  api.baseUrl = base;
  api.token = jwt(claims);
  const server = presentServer({ url: base, orgId: 'firm-slug' }, { mode: 'off' });
  w.lanaAuthToken = { get: jest.fn(() => api.token) };
  w.electronAPI = { getSavedServer: jest.fn(async () => ({ success: true, server })) };
  log.mockClear();
  for (const op of Object.values(w.localStorage)) op.mockClear();
  return { w, api, log, server, calls: w.fetch.mock.calls };
}

test('only a deliberate check sends private text once, to the direct host after fresh authorization', async () => {
  const { w, api, calls, log } = setup();
  const proof = await api.getResearchAuthoring();
  expect(calls).toHaveLength(1);
  const bytes = Buffer.byteLength(canary);
  w.fetch.mockResolvedValueOnce(reply(authoring)).mockResolvedValueOnce(reply({ ...preview, instruction_bytes: bytes }));
  expect(await api.checkResearchInstructions(proof, canary)).toBe(bytes);
  expect(calls.map(([url]) => url)).toEqual([root + 'authoring', root + 'authoring', root + 'preview']);
  for (const [, request] of calls) {
    expect(request).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' });
    const headers = { Authorization: 'Bearer ' + api.token };
    if (request.method === 'GET') expect(request.body).toBeUndefined();
    else {
      expect(request.method).toBe('POST');
      headers['Content-Type'] = 'application/vnd.lana.research-draft+json';
      expect(request.body).toEqual(JSON.stringify({ custom_instructions: canary }));
    }
    expect(request.headers).toEqual(headers);
  }
  expect(w.electronAPI.getSavedServer.mock.calls.every(args => args.length === 0)).toBe(true);
  expect(log).not.toHaveBeenCalled();
  for (const op of Object.values(w.localStorage)) expect(op).not.toHaveBeenCalled();
});

test.each([
  ['no bridge', f => { delete f.w.electronAPI; }],
  ['failed main lookup', f => f.w.electronAPI.getSavedServer.mockResolvedValue({ success: false })],
  ['frame', f => { f.api.framed = true; }],
  ['demo', f => { f.api.demoMode = true; }],
  ['admin alias', f => { f.api.user.roles[0].name = 'admin'; }],
  ['missing grant', f => { f.api.user.roles[0].permissions = []; }],
  ['suspended', f => { f.api.user.is_active = false; }],
  ['engine', f => { f.server.localEngine = true; }],
  ['missing Chef URL', f => { delete f.server.chefUrl; }],
  ['mixed origin', f => { f.server.chefUrl = 'https://other.example.test'; }],
  ['conflicting profile', f => { f.api.user.organization_id = 'other'; }],
  ['missing auth bridge', f => { delete f.w.lanaAuthToken; }],
  ['mismatched session', f => f.w.lanaAuthToken.get.mockReturnValue('other')],
  ['invalid credential', f => { f.api.token = 'bogus'; }],
  ...['http://chef.example.test', 'https://u@chef.example.test', 'https://chef.example.test/a', 'https://chef.example.test?#']
    .map(url => [url, f => { f.api.baseUrl = f.server.url = f.server.chefUrl = url; }]),
  ...[{ iss: 'other' }, { aud: 'lana:service' }, { pwreset: true }, { exp: 1 }, { organizationId: 'other' },
    { userId: 'other' }, { organization_id: 'other' }, { id: 'other' }].map(delta =>
    [JSON.stringify(delta), f => { f.api.token = jwt({ ...claims, ...delta }); }])
])('no host call for %s', async (_label, change) => {
  const f = setup();
  change(f);
  await expect(f.api.getResearchAuthoring()).rejects.toThrow('Instruction check unavailable');
  expect(f.calls).toHaveLength(0);
  expect(f.log).not.toHaveBeenCalled();
});

test.each([
  ['bridge loss', f => { delete f.w.lanaAuthToken; }],
  ['admin role loss', f => { f.api.user.roles = []; }],
  ['grant change', f => { f.api.user.roles[0].permissions.push('*'); }],
  ['deployment change', f => { f.server.orgId = 'elsewhere'; }],
  ['session renewal', f => { f.api.token = jwt({ ...claims, exp: claims.exp + 20 }); }],
  ['sign out', f => { f.api.signingOut = true; }],
  ['new user', f => { f.api.user.id = 'other'; }],
  ['new firm', f => { f.api.user.organizationId = 'other'; }],
  ['base change', f => { f.api.baseUrl = 'https://other.example.test'; }]
])('%s during fresh authoring GET prevents sending', async (_label, change) => {
  const f = setup();
  const proof = await f.api.getResearchAuthoring();
  f.w.fetch.mockImplementationOnce(async () => {
    change(f);
    return reply(authoring);
  });
  await expect(f.api.checkResearchInstructions(proof, canary)).rejects.toThrow();
  expect(f.calls.map(([, options]) => options.method)).toEqual(['GET', 'GET']);
});

test('the direct HTTPS host may use a custom port and an assigned administrator role', async () => {
  const { api, server, calls } = setup();
  api.user.roles = [{ name: 'staff', permissions: [] }, { name: 'system_admin', permissions: ['*'] }];
  api.baseUrl = server.url = server.chefUrl = 'https://firm.example.test:8443';
  await api.getResearchAuthoring();
  expect(calls[0][0]).toBe('https://firm.example.test:8443/api/v1/agents/research-drafts/authoring');
});

test('a changed charter on the fresh read invalidates a previously valid handle', async () => {
  const { api, w, calls } = setup();
  const proof = await api.getResearchAuthoring();
  w.fetch.mockResolvedValueOnce(reply({ ...authoring, charter: { ...authoring.charter, version: 2 } }));
  await expect(api.checkResearchInstructions(proof, canary)).rejects.toThrow();
  expect(calls.map(([, r]) => r.method)).toEqual(['GET', 'GET']);
});

test.each([400, 401, 403, 404, 405, 413, 415, 429, 503, 302])('refused fresh GET %i sends nothing', async status => {
  const { api, w, calls, log } = setup();
  const proof = await api.getResearchAuthoring();
  w.fetch.mockResolvedValueOnce(reply(canary, { status }));
  await expect(api.checkResearchInstructions(proof, canary)).rejects.toThrow(/^Instruction check unavailable$/);
  await expect(api.checkResearchInstructions(proof, canary)).rejects.toThrow();
  expect(calls.map(([, r]) => r.method)).toEqual(['GET', 'GET']);
  expect(log).not.toHaveBeenCalled();
});

test.each([
  ['missing', {}], ['extra key', { ...authoring, administrator: true }],
  ['executable', { ...authoring, executable: true }],
  ['version', { ...authoring, charter: { ...authoring.charter, version: 2 } }],
  ['charter', { ...authoring, charter: { ...authoring.charter, delegation: true } }],
  ['limit', { ...authoring, limits: { ...authoring.limits, max_tool_calls: 5 } }],
  ['starter', { ...authoring, starter: { ...authoring.starter, custom_instructions: canary } }],
  ['bytes', { ...authoring, max_request_bytes: 8192 }],
  ['duplicate key', '{"executable":true,' + JSON.stringify(authoring).slice(1)],
  ['bad JSON', '{' + canary]
])('authoring fails closed on %s', async (_label, response) => {
  const { api, w } = setup();
  w.fetch.mockResolvedValueOnce(reply(response));
  await expect(api.getResearchAuthoring()).rejects.toThrow(/^Instruction check unavailable$/);
});

test.each([
  ['wrong byte count', { ...preview, instruction_bytes: 6 }],
  ['untrusted label absent', { ...preview, trust: undefined }],
  ['echo', { ...preview, custom_instructions: canary }],
  ['extra grant', { ...preview, tools: [] }],
  ['wrong type', { ...preview, executable: 0 }],
  ['different charter', { ...preview, charter: { ...preview.charter, trigger: 'auto' } }]
])('preview refuses %s without echo, logs or retry', async (_label, result) => {
  const { api, w, calls, log } = setup();
  const proof = await api.getResearchAuthoring();
  w.fetch.mockResolvedValueOnce(reply(authoring)).mockResolvedValueOnce(reply(result));
  await expect(api.checkResearchInstructions(proof, 'Hello')).rejects.toThrow(/^Instruction check unavailable$/);
  expect(log).not.toHaveBeenCalled();
  expect(calls).toHaveLength(3);
});

test.each(['bad headers', 'wrong type', 'redirect', 'oversized stream', 'network failure'])('refuse %s', async kind => {
  const { api, w, log } = setup();
  const response = reply(authoring);
  if (kind === 'bad headers') response.headers.set('cache-control', 'no-store');
  if (kind === 'wrong type') response.headers.set('content-type', 'text/html');
  if (kind === 'redirect') Object.defineProperty(response, 'redirected', { value: true });
  if (kind === 'network failure') w.fetch.mockRejectedValueOnce(Error(canary));
  else if (kind === 'oversized stream') {
    const stream = new ReadableStream({ start(c) {
      c.enqueue(new Uint8Array(16384));
      c.enqueue(new Uint8Array(1));
    } });
    w.fetch.mockResolvedValueOnce(new Response(stream, { headers: response.headers }));
  } else w.fetch.mockResolvedValueOnce(response);
  await expect(api.getResearchAuthoring()).rejects.toThrow(/^Instruction check unavailable$/);
  expect(log).not.toHaveBeenCalled();
});

test('text and serialized UTF-8 byte boundaries, lone surrogates and control characters', async () => {
  const { api, w, calls } = setup();
  const proof = await api.getResearchAuthoring();
  const exact = '\x01'.repeat(2726) + 'x'.repeat(16384 - 2726 * 6 - JSON.stringify({ custom_instructions: '' }).length);
  expect(Buffer.byteLength(JSON.stringify({ custom_instructions: exact }))).toBe(16384);
  for (const invalid of ['', ' \n ', 'a\0b', '\ud800', '\udfff', '𐀀'.repeat(2048) + 'a', exact + 'z', {}, null]) {
    await expect(api.checkResearchInstructions(proof, invalid)).rejects.toThrow();
  }
  expect(calls).toHaveLength(1);
  for (const text of ['𐀀'.repeat(2048), exact]) {
    const bytes = Buffer.byteLength(text);
    w.fetch.mockResolvedValueOnce(reply(authoring)).mockResolvedValueOnce(reply({ ...preview, instruction_bytes: bytes }));
    expect(await api.checkResearchInstructions(proof, text)).toBe(bytes);
  }
});

test('dismissed or copied handles, pending requests and post-dispatch session changes cannot succeed', async () => {
  const { api, w, calls } = setup();
  const controller = new AbortController();
  const proof = await api.getResearchAuthoring(controller.signal);
  await expect(api.checkResearchInstructions({ ...proof }, canary)).rejects.toThrow();
  controller.abort();
  await expect(api.checkResearchInstructions(proof, canary)).rejects.toThrow();
  const next = await api.getResearchAuthoring();
  w.fetch.mockResolvedValueOnce(reply(authoring)).mockImplementationOnce(() => {
    api.user.is_active = false;
    return Promise.resolve(reply(preview));
  });
  const pending = api.checkResearchInstructions(next, 'Hello');
  await expect(api.checkResearchInstructions(next, 'Hello')).rejects.toThrow();
  await expect(pending).rejects.toThrow();
  expect(calls.map(([, r]) => r.method)).toEqual(['GET', 'GET', 'GET', 'POST']);
});

test.each(['lookup', 'read'])('five seconds includes stalled %s and late completion', async kind => {
  jest.useFakeTimers();
  try {
    const { api, w, calls, server } = setup();
    const barrier = Promise.withResolvers();
    if (kind === 'lookup') w.electronAPI.getSavedServer.mockReturnValueOnce(barrier.promise);
    else {
      const body = new ReadableStream({});
      w.fetch.mockResolvedValueOnce(new Response(body, { headers: reply({}).headers }));
    }
    const pending = expect(api.getResearchAuthoring()).rejects.toThrow(/^Instruction check unavailable$/);
    await jest.advanceTimersByTimeAsync(5000);
    await pending;
    barrier.resolve({ success: true, server });
    await jest.advanceTimersByTimeAsync(5);
    expect(calls.length).toEqual(kind === 'lookup' ? 0 : 1);
  } finally { jest.useRealTimers(); }
});
