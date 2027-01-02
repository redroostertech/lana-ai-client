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

// Core #162 (312c7f830) and #165 (e40f35c58), direct Full host only.
const { available, receipt } = require('../fixtures/research-draft-revisions-v1.json');
const page = { drafts: [receipt], next_after: null };
const loaded = { ...receipt, trust: 'untrusted', custom_instructions: 'One\n𐀀 <script>\n' };
const operation = '76543210-1234-4567-89ab-abcdef000001';
async function saved() {
  const state = setup();
  const { w, api } = state;
  w.crypto = { randomUUID: jest.fn(() => operation) };
  const controller = new AbortController();
  const proof = await api.getResearchAuthoring(controller.signal);
  const drafts = api.privateResearchDrafts(proof, controller.signal);
  return { ...state, controller, drafts, proof };
}

test('listing and opening send no instructions or availability check, even on a read-only host', async () => {
  const { drafts, w, calls } = await saved();
  expect(calls).toHaveLength(1);
  w.fetch.mockResolvedValueOnce(reply(page)).mockResolvedValueOnce(reply(loaded));
  const rows = await drafts.list();
  expect(rows).toEqual(page);
  expect(await drafts.open(rows.drafts[0])).toBe(loaded.custom_instructions);
  expect(calls.map(([url]) => url)).toEqual(['authoring', 'list', 'open'].map(x => root + x));
  expect(JSON.parse(calls[2][1].body)).toEqual({ draft_id: receipt.draft_id });
  expect(JSON.stringify(calls)).not.toContain('script');
  await expect(drafts.save(canary)).rejects.toThrow();
  expect(calls).toHaveLength(3);
});

test('creation sends exact bytes after two separate positive checks and never retries', async () => {
  const { drafts, w, calls, log } = await saved();
  w.fetch.mockResolvedValueOnce(reply(page)).mockResolvedValueOnce(reply(available))
    .mockResolvedValueOnce(reply(available)).mockResolvedValueOnce(reply(receipt));
  await drafts.list();
  await drafts.begin();
  const pending = drafts.save(canary);
  await expect(drafts.save(canary)).rejects.toThrow();
  expect(await pending).toEqual({ status: 'saved', receipt });
  expect(calls.map(([url]) => url)).toEqual(
    ['authoring', 'list', 'storage-availability', 'storage-availability', 'save'].map(x => root + x));
  expect(calls.map(([, options]) => options.body).slice(2)).toEqual(['{}', '{}',
    JSON.stringify({ operation_id: operation, custom_instructions: canary })]);
  expect(w.crypto.randomUUID).toHaveBeenCalledTimes(1);
  expect(log).not.toHaveBeenCalled();
  expect(w.localStorage.setItem).not.toHaveBeenCalled();
});

function respond(w, ...items) {
  for (const item of items) w.fetch.mockResolvedValueOnce(item instanceof Response ? item : reply(item));
}

const unexpected = [
  ['unsupported', () => reply({ error: 'unavailable' }, { status: 404 })],
  ['non-200', () => reply(available, { status: 201 })],
  ['disabled', () => ({ ...available, can_attempt_save: false })],
  ['malformed', () => ({ ...available, can_attempt_save: 1 })],
  ['executable', () => ({ ...available, executable: true })],
  ['wrong version', () => ({ ...available, contract_version: 2 })],
  ['extra', () => ({ ...available, id: canary })],
  ['duplicate', () => '{"contract_version":1,"contract_version":1,"can_attempt_save":true,"executable":false}'],
  ['cacheable', () => reply(available, { headers: { 'Content-Type': 'application/json' } })],
  ['redirected', () => Object.defineProperty(reply(available), 'redirected', { value: true })],
  ['wrong URL', () => Object.defineProperty(reply(available), 'url', { value: root + 'other' })],
  ['oversized', () => 'X'.repeat(65537)]
];
test.each(unexpected)('storage refuses %s both on entry and on confirmation, no draft bytes', async (_, bad) => {
  for (const onEntry of [true, false]) {
    const { drafts, calls, w, log } = await saved();
    respond(w, page, ...(onEntry ? [] : [available]), bad());
    await drafts.list();
    if (onEntry) await expect(drafts.begin()).rejects.toThrow();
    else {
      await drafts.begin();
      await expect(drafts.save(canary)).rejects.toThrow();
    }
    await expect(drafts.save(canary)).rejects.toThrow();
    expect(calls.slice(2).map(([url, req]) => [url, req.body])).toEqual(
      Array(onEntry ? 1 : 2).fill([root + 'storage-availability', '{}']));
    expect(log).not.toHaveBeenCalled();
  }
});

test('keyset and row selection are scoped to the same proof and page', async () => {
  const { drafts, w, calls, api, proof, controller } = await saved();
  const rows = Array.from({ length: 8 }, (_, i) => ({ ...receipt, draft_id: receipt.draft_id.slice(0, -1) + (i + 1) }));
  const after = rows.at(-1).draft_id;
  respond(w, { drafts: rows, next_after: after }, { drafts: [], next_after: null });
  const first = await drafts.list();
  expect(Object.isFrozen(first.drafts[0])).toBe(true);
  expect(await drafts.list(true)).toEqual({ drafts: [], next_after: null });
  expect(calls[2][1].body).toBe(JSON.stringify({ limit: 8, after }));
  await expect(drafts.open(first.drafts[0])).rejects.toThrow();
  await expect(drafts.list(true)).rejects.toThrow();
  expect(() => api.privateResearchDrafts({ ...proof }, controller.signal)).toThrow();
  expect(() => api.privateResearchDrafts(proof, controller.signal)).toThrow();
  await expect(api.checkResearchInstructions(proof, canary)).rejects.toThrow();
  expect(calls).toHaveLength(3);
});

test.each([
  { ...receipt, draft_id: receipt.draft_id.toUpperCase() },
  { ...receipt, draft_id: receipt.draft_id.replace('-4567-', '-3567-') },
  { ...receipt, executable: true }, { ...receipt, contract_version: '1' },
  { ...receipt, edit_revision: 2147483648 }, { ...receipt, edit_revision: 0 }, { ...receipt, edit_revision: 1.5 },
  { ...receipt, kind: 'template' }, { ...receipt, policy_version: 2 }, { ...receipt, charter_version: 2 },
  { ...receipt, expires_at: '2010-01-01T00:00:00.123456Z' },
  { ...receipt, expires_at: '2031-02-29T00:00:00.123456Z' }, { ...receipt, expires_at: '2031-02-01T00:00:00Z' },
  loaded
].map(item => [item]))('invalid draft metadata %# cannot authorize opening or editing', async item => {
  const { drafts, calls, w } = await saved();
  respond(w, { ...page, drafts: [item] });
  await expect(drafts.list()).rejects.toThrow();
  await expect(drafts.open(item)).rejects.toThrow();
  await expect(drafts.begin()).rejects.toThrow();
  expect(calls).toHaveLength(2);
});

test.each([
  { ...page, drafts: [receipt, receipt] }, { ...page, next_after: receipt.draft_id },
  { ...page, next_after: 'other' }, { ...page, owner: 'other' }, { drafts: [] },
  { drafts: null, next_after: null }, { ...page, drafts: Array(9).fill(receipt) }
].map(item => [item]))('malformed list or cursor %# is refused', async item => {
  const { drafts, w } = await saved();
  respond(w, item);
  await expect(drafts.list()).rejects.toThrow();
});

test.each([
  { ...loaded, custom_instructions: 'x\r\ny' }, { ...loaded, custom_instructions: 'x\ry' },
  { ...loaded, trust: 'trusted' }, { ...loaded, custom_instructions: '𐀀'.repeat(2049) },
  { ...loaded, custom_instructions: 'x\0y' }, { ...loaded, custom_instructions: '\ud800' },
  { ...loaded, draft_id: operation }, { ...loaded, edit_revision: 2 }, { ...loaded, owner: 'other' },
  { ...loaded, expires_at: '2032-06-16T12:01:02.123457Z' }, receipt
].map(item => [item]))('opened revision %# cannot be substituted or silently normalized', async item => {
  const { drafts, w, calls } = await saved();
  respond(w, page, item);
  const rows = await drafts.list();
  await expect(drafts.open(rows.drafts[0])).rejects.toThrow();
  await expect(drafts.begin()).rejects.toThrow();
  expect(calls).toHaveLength(3);
});

async function prepared() {
  const state = await saved();
  const { w, drafts } = state;
  respond(w, page, loaded, available);
  const rows = await drafts.list();
  await drafts.open(rows.drafts[0]);
  await drafts.begin();
  return state;
}

test('revise binds the exact previous revision, text, version, expiry and private transport', async () => {
  const { drafts, calls, w } = await prepared();
  const revised = { ...receipt, edit_revision: 2 };
  const text = ' \n𐀀\t'.repeat(3);
  respond(w, available, revised);
  expect(await drafts.save(text)).toEqual({ status: 'saved', receipt: revised });
  expect(calls.at(-1)[0]).toBe(root + 'revise');
  expect(JSON.parse(calls.at(-1)[1].body)).toEqual({ operation_id: operation, draft_id: receipt.draft_id,
    expected_revision: receipt.edit_revision, custom_instructions: text });
  for (const [, req] of calls.slice(1)) {
    expect(req).toMatchObject({ method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer' });
    expect(req.headers).toEqual({ Authorization: 'Bearer ' + w.api.token,
      'Content-Type': 'application/vnd.lana.research-draft+json' });
  }
  expect(w.electronAPI.getSavedServer.mock.calls.every(args => !args.length)).toBe(true);
});

test.each([
  ['unknown', () => reply({ error: 'private' }, { status: 503 })],
  ['unknown', () => reply({ error: 'conflict', text: canary }, { status: 409 })],
  ['unknown', () => ({ ...receipt, draft_id: operation, edit_revision: 2 })],
  ['unknown', () => ({ ...receipt, edit_revision: 2, expires_at: '2032-06-16T12:01:02.123457Z' })],
  ['unknown', () => receipt], ['unknown', () => loaded],
  ['conflict', () => reply({ error: 'conflict' }, { status: 409 })],
  ['unavailable', () => reply({ error: 'unavailable' }, { status: 404 })]
])('write outcome %s case %# locks further writes pending independent listing', async (status, result) => {
  const { drafts, calls, w } = await prepared();
  respond(w, available, result());
  expect(await drafts.save(canary)).toEqual({ status });
  await expect(drafts.save(canary)).rejects.toThrow();
  await expect(drafts.begin()).rejects.toThrow();
  expect(calls).toHaveLength(6);
});

test.each(['server', 'firm', 'grant', 'token', 'cancel'])('change to %s during availability stops dispatch', async kind => {
  const { w, api, drafts, server, calls, controller } = await prepared();
  w.fetch.mockImplementationOnce(async () => {
    if (kind === 'server') server.orgId = 'another';
    if (kind === 'firm') api.user.organizationId = 'another';
    if (kind === 'grant') api.user.roles = [];
    if (kind === 'token') api.token = null;
    if (kind === 'cancel') controller.abort();
    return reply(available);
  });
  await expect(drafts.save(canary)).rejects.toThrow();
  expect(calls).toHaveLength(5);
  expect(drafts.current()).toBe(false);
});

test('a lost write receipt never retries with a fresh UUID', async () => {
  const { drafts, calls, w, log } = await prepared();
  respond(w, available);
  w.fetch.mockRejectedValueOnce(new Error(canary));
  expect(await drafts.save(canary)).toEqual({ status: 'unknown' });
  await expect(drafts.save(canary)).rejects.toThrow();
  expect(w.crypto.randomUUID).toHaveBeenCalledTimes(1);
  expect(calls).toHaveLength(6);
  expect(log).not.toHaveBeenCalled();
});

test('escaped revision strings use the 64 KiB storage envelope, independently of preview', async () => {
  const { drafts, w, calls } = await prepared();
  const exact = '\u0001'.repeat(8192);
  respond(w, available, { ...receipt, edit_revision: 2 });
  expect((await drafts.save(exact)).status).toBe('saved');
  expect(JSON.parse(calls.at(-1)[1].body).custom_instructions).toBe(exact);
});

test('a conflict cannot keep a revision visible after its original expiry', async () => {
  const { drafts, w } = await prepared();
  respond(w, available, reply({ error: 'conflict' }, { status: 409 }));
  expect(await drafts.save(canary)).toEqual({ status: 'conflict' });
  expect(drafts.current()).toBe(true);
  w.Date = class extends Date { static now() { return Date.parse(receipt.expires_at); } };
  expect(drafts.current()).toBe(false);
});

test('expiry during the last availability check stops a revision before fetch', async () => {
  const { drafts, w, calls } = await prepared();
  w.fetch.mockImplementationOnce(async () => {
    w.Date = class extends Date { static now() { return Date.parse(receipt.expires_at); } };
    return reply(available);
  });
  await expect(drafts.save(canary)).rejects.toThrow();
  expect(calls).toHaveLength(5);
  expect(calls.at(-1)[1].body).toBe('{}');
});

test.each([undefined, 'raw', receipt.draft_id.toUpperCase()])('a missing or invalid operation UUID %# cannot send', async id => {
  const { drafts, w, calls } = await prepared();
  w.crypto.randomUUID = () => id;
  await expect(drafts.save(canary)).rejects.toThrow();
  expect(calls).toHaveLength(4);
});

test('follow-on pages cannot move the cursor back or repeat a row', async () => {
  const { w, drafts } = await saved();
  const rows = Array.from({ length: 8 }, (_, index) => ({ ...receipt, draft_id: receipt.draft_id.slice(0, -1) + (index + 1) }));
  respond(w, { drafts: rows, next_after: rows.at(-1).draft_id }, page);
  await drafts.list();
  await expect(drafts.list(true)).rejects.toThrow();
});

test('a retry after a storage error cannot silently drop to preview', async () => {
  const { w, drafts, calls, api, proof } = await saved();
  respond(w, page, reply({ error: 'unavailable' }, { status: 404 }));
  await drafts.list();
  await expect(drafts.begin()).rejects.toThrow();
  await expect(api.checkResearchInstructions(proof, canary)).rejects.toThrow();
  expect(calls.map(([url]) => url)).toEqual(['authoring', 'list', 'storage-availability'].map(x => root + x));
});
