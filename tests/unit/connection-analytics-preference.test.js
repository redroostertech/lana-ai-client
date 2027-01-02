'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { corsResponseFor } = require('../../electron-cors');
const read = name => fs.readFileSync(path.join(__dirname, '../../src', name), 'utf8');
const html = read('data-connectors.html');
const moduleName = 'js/shared/connection-analytics-preference.js';
const id = 'abb59330-53bb-4b37-9649-e67bc04fe822';
const other = '6a7a7c48-f673-4384-a8ef-fc65671a93b4';
const source = { id, connector_id: 'finance', connector_scope: 'org', source_connector_scope: 'org',
  user_id: null, name: 'A <img src=x>', instance_key: 'north' };
const etag = '"' + 'a'.repeat(64) + '"';
const fields = { ai_query_enabled: true, enabled_collections: ['invoice', 'payment'] };
const response = { data: fields, etag };
const tools = {};
vm.runInNewContext(read(moduleName), { window: tools });
const analytics = tools.LanaConnectionAnalytics;
const packages = [{ id: source.connector_id, analyticsPackageScope: 'org' }];

test('the standalone page registers Lex and settings before row actions mount', () => {
  const positions = ['lex-modal.js', 'lex-toggle.js', moduleName, 'js/connectors.js', 'js/data_connectors.js']
    .map(file => html.indexOf(file + '"'));
  expect(positions.every((n, i) => n > (positions[i - 1] ?? -1))).toBe(true);
  expect(html).toContain('css/connection-analytics-preference.css');
});

test.each([
  { id: 'finance' }, { connector_scope: 'user' }, { connector_scope: undefined },
  { source_connector_scope: undefined }, { source_connector_scope: 'user' },
  { user_id: 'owner' }, { user_id: undefined }, { connector_id: 'mcp-server' },
  { connector_type: 'MCP-SERVER' }, { is_active: false }, { name: '' }
])('excludes unsupported source %j', patch => {
  const candidate = { ...source, ...patch };
  expect(analytics.sourceFor(candidate.id, [candidate], 'admin')).toBeNull();
});

test('requires a unique installed id and a current authenticated admin at a known server', () => {
  expect(analytics.sourceFor(id, [], 'admin')).toBeNull();
  expect(analytics.sourceFor(id, [source, source], 'admin')).toBeNull();
  expect(analytics.sourceFor(id, [source], null)).toBeNull();
  const api = { user: { id: 'viewer', organizationId: 'firm' }, baseUrl: 'https://local.invalid',
    isDemoMode: () => false, isAuthenticated: () => true, isInvalidUrl: () => false };
  expect(analytics.identity(api, false)).toBeNull();
  for (const patch of [{ isDemoMode: () => true }, { isAuthenticated: () => false },
    { isInvalidUrl: () => true }, { user: { id: 'user' } }, { user: { ...api.user, organization_id: 'elsewhere' } }]) {
    expect(analytics.identity({ ...api, ...patch }, true)).toBeNull();
  }
});

function transport() {
  const log = jest.fn();
  const env = {
    URL, URLSearchParams, Headers, FormData, AbortController, setTimeout, clearTimeout, fetch: jest.fn(),
    console: { log, error: log, warn: log, info: log }, RequestRetry: { shouldRetry: jest.fn(() => true) },
    localStorage: { getItem: () => null }, document: { addEventListener() {} },
    location: { protocol: 'http:', origin: 'https://unit.invalid', pathname: '/data-connectors.html' },
    LanaConfig: {}, LanaTime: { nowMs: () => 1, millisecondsSince: () => 0, MS_PER_MINUTE: 60000 }
  };
  env.window = env;
  for (const name of ['js/api.js', moduleName, 'js/connectors.js']) vm.runInNewContext(read(name), env);
  env.api.showSessionExpiredModal = jest.fn();
  env.api.debugMode = true;
  return { ...env, log };
}

function reply(status = 200, body = fields, tag = etag) {
  return new Response(status === 304 ? null : JSON.stringify(body), { status, headers: tag ? { ETag: tag } : {} });
}

test('exact source, no-store 304 recovery, If-Match and boolean-only writes, plain GET shape unchanged', async () => {
  const { api, Connectors, fetch, log } = transport();
  fetch.mockResolvedValueOnce(reply(304)).mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(reply(200, fields, null));
  expect(await Connectors.getAnalyticsPreference(id)).toEqual(response);
  await Connectors.saveAnalyticsPreference(id, false, etag);
  expect(await api.get('/another')).toEqual(fields);
  const url = api.baseUrl + '/api/v1/generic-connectors/integration-sources/' + id + '/analytics-settings';
  expect(fetch.mock.calls[0]).toEqual([url, expect.objectContaining({ method: 'GET', cache: 'no-store' })]);
  expect(fetch.mock.calls[1][0]).toMatch(/analytics-settings\?_cache_bust=/);
  expect(fetch.mock.calls[2]).toEqual([url, expect.objectContaining({ method: 'PATCH', cache: 'no-store',
    redirect: 'error', headers: expect.objectContaining({ 'If-Match': etag }), body: '{"ai_query_enabled":false}' })]);
  expect(JSON.stringify(log.mock.calls)).not.toContain('a'.repeat(64));
  expect(fetch.mock.calls[2][1]).not.toHaveProperty('conditionalSettings');
});

test.each(['https://chef.test', 'http://127.0.0.1:53117'])('desktop exposes ETag from configured %s', async base => {
  const { api, fetch, Connectors } = transport();
  api.baseUrl = base;
  const url = base + analytics.endpoint(id);
  const { responseHeaders } = corsResponseFor({ url, method: 'GET', statusCode: 200,
    responseHeaders: { ETag: [etag] } }, { appOrigin: 'lana-app://app', allowedOrigins: [base] });
  expect(responseHeaders['Access-Control-Allow-Methods'][0]).toContain('PATCH');
  expect(responseHeaders['Access-Control-Allow-Headers'][0]).toContain('*');
  expect(responseHeaders['Access-Control-Expose-Headers']).toEqual(['*']);
  expect(responseHeaders.ETag).toEqual([etag]);
  fetch.mockResolvedValueOnce(reply(200, fields, null));
  expect(analytics.settingsOf(await Connectors.getAnalyticsPreference(id))).toBeNull();
  expect(fetch.mock.calls[0][0]).toBe(url);
});

test('a second 304 fails closed and no stale body is returned', async () => {
  const { fetch, Connectors } = transport();
  fetch.mockResolvedValueOnce(reply(304)).mockResolvedValueOnce(reply(304));
  await expect(Connectors.getAnalyticsPreference(id)).rejects.toMatchObject({ status: 304 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each([401, 403, 409, 412, 428, 429, 503, 202, 0])('conditional PATCH never retries after %i', async status => {
  const { Connectors, RequestRetry, fetch, log } = transport();
  if (status) fetch.mockResolvedValueOnce(reply(status));
  else fetch.mockRejectedValueOnce(new TypeError(etag));
  await expect(Connectors.saveAnalyticsPreference(id, true, etag)).rejects.toMatchObject({ status });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(RequestRetry.shouldRetry).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain('a'.repeat(64));
});

test('refuses slug, weak revisions and non-boolean changes before fetch', async () => {
  const { Connectors, fetch } = transport();
  await expect(Connectors.getAnalyticsPreference('finance')).rejects.toThrow();
  await expect(Connectors.saveAnalyticsPreference(id, true, 'W/' + etag)).rejects.toThrow();
  await expect(Connectors.saveAnalyticsPreference(id, 1, etag)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

function panel(grouped = false) {
  const { window } = new JSDOM(html.match(/<lex-modal id="connectionAnalytics"[\s\S]*?<\/lex-modal>/)[0]);
  const modal = window.document.querySelector('lex-modal');
  const get = css => modal.querySelector(css);
  const sourceRows = [source, { ...source, id: other, name: 'B' }];
  const api = { user: { id: 'viewer', organization_id: 'firm' }, baseUrl: 'https://unit.invalid',
    admin: true, isDemoMode: () => false, isAuthenticated: () => true, isInvalidUrl: () => false };
  const readSettings = jest.fn().mockResolvedValue(response);
  const write = jest.fn().mockResolvedValue({ ...response, data: { ...fields, ai_query_enabled: false } });
  vm.runInNewContext(read(moduleName), { window, setInterval, clearInterval, AbortController, requestAnimationFrame: fn => fn() });
  const catalog = [...packages];
  const controller = window.LanaConnectionAnalytics.mount(modal,
    key => grouped
      ? analytics.groupFor(sourceRows.find(row => row.id === key), sourceRows, analytics.identity(api, api.admin), catalog)
      : analytics.sourceFor(key, sourceRows, analytics.identity(api, api.admin)),
    { getAnalyticsPreference: readSettings, saveAnalyticsPreference: write });
  const toggle = get('lex-toggle');
  const change = value => { toggle.checked = value; toggle.dispatchEvent(new window.Event('lex-change')); };
  return { window, modal, api, sourceRows, catalog, readSettings, write, ...controller, change, toggle, save: get('[data-save]'),
    cancel: get('[data-cancel]'), status: get('[role="status"]'), reload: get('[data-reload]'), get };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('effective value stays implicit until changed, one explicit save and no generic data', async () => {
  const p = panel();
  await p.open(id);
  expect(p.get('[data-source]').textContent).toBe(source.name);
  expect(p.get('img')).toBeNull();
  for (const next of [true, false, true]) p.change(next);
  p.save.click();
  expect(p.write).not.toHaveBeenCalled();
  p.change(null);
  p.save.click();
  p.save.click();
  p.reload.click();
  p.open(other);
  await flush();
  expect(p.readSettings).toHaveBeenCalledTimes(1);
  expect(p.write).toHaveBeenCalledTimes(1);
  expect(p.write).toHaveBeenCalledWith(id, false, etag, expect.any(AbortSignal));
  expect(p.status.textContent).toMatch(/Saved.*Off/);
  expect(p.save.disabled).toBe(true);
  p.cancel.click();
  expect(p.modal.open).toBe(false);
});

test.each([null, {}, { data: fields }, { ...response, etag: 'W/' + etag }, { ...response, etag: '*' },
  { ...response, etag: '"broken"' }, { etag, data: { ai_query_enabled: true } },
  ...[['invoice', 'invoice'], ['unknown'], null].map(enabled_collections => ({ etag, data: { ...fields, enabled_collections } })),
  { etag, data: { ...fields, ai_query_enabled: 1 } }])('invalid or unversioned response %# cannot save', async value => {
  const p = panel();
  p.readSettings.mockResolvedValueOnce(value);
  await p.open(id);
  p.change(true);
  p.save.click();
  expect(p.write).not.toHaveBeenCalled();
  expect(p.get('[data-settings]').hidden).toBe(true);
  expect(p.reload.disabled).toBe(false);
  p.close();
});

test('unsupported server and ambiguous writes require reload, never guessed defaults', async () => {
  const p = panel();
  p.readSettings.mockRejectedValueOnce({ status: 404 });
  await p.open(id);
  expect(p.get('[data-settings]').hidden).toBe(true);
  expect(p.status.textContent).toMatch(/unavailable/);
  p.reload.click();
  await flush();
  p.write.mockResolvedValueOnce({ data: { ...fields, ai_query_enabled: false } });
  p.change(false);
  p.save.click();
  await flush();
  expect(p.status.textContent).toMatch(/could not be confirmed/);
  expect(p.save.disabled).toBe(true);
  p.close();
});

test('late and cancelled reads cannot replace the active instance', async () => {
  const p = panel();
  let finish;
  p.readSettings.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const first = p.open(id);
  await p.open(id);
  await p.open(other);
  expect(p.readSettings).toHaveBeenCalledTimes(2);
  expect(p.readSettings.mock.calls[0][1].aborted).toBe(true);
  finish({ ...response, data: { ...fields, ai_query_enabled: false } });
  await first;
  expect(p.get('[data-source]').textContent).toBe('B');
  expect(p.toggle.checked).toBe(true);
  p.cancel.click();
});

test.each(['user', 'org', 'server', 'access', 'source'])('changed %s invalidates pending writes and reads', async key => {
  const invalidate = p => {
    if (key === 'user') p.api.user.id = 'other';
    if (key === 'org') p.api.user.organization_id = 'other';
    if (key === 'server') p.api.baseUrl += '/other';
    if (key === 'access') p.api.admin = false;
    if (key === 'source') p.sourceRows.shift();
  };
  for (const stage of ['read', 'save', 'reply']) {
    const p = panel();
    const load = p.open(id);
    if (stage === 'read') invalidate(p);
    await load;
    if (stage === 'save') invalidate(p);
    p.change(false);
    p.save.click();
    if (stage === 'reply') invalidate(p);
    await flush();
    expect(p.write).toHaveBeenCalledTimes(stage === 'reply' ? 1 : 0);
    expect(p.modal.open).toBe(false);
    expect(p.status.textContent).toBe('');
  }
});

test.each([401, 403, 404, 409, 412, 428, 429, 500, 0])('save error %i requires reload and explicit choice under new revision', async status => {
  const p = panel();
  await p.open(id);
  p.write.mockRejectedValueOnce({ status, message: 'never show' });
  p.change(false);
  p.save.click();
  await flush();
  expect(p.status.textContent).not.toContain('never show');
  expect(p.status.textContent).toMatch([409, 412, 428].includes(status) ? /Reload to compare/ : /Reload to check/);
  p.save.click();
  const fresh = '"' + 'b'.repeat(64) + '"';
  p.readSettings.mockResolvedValueOnce({ etag: fresh, data: { ...fields, enabled_collections: [] } });
  p.reload.click();
  await flush();
  expect(p.status.textContent).toMatch(/On.*Off/);
  expect(p.get('[data-invoice]').textContent).toBe('Excluded');
  expect(p.save.disabled).toBe(true);
  expect(p.write).toHaveBeenCalledTimes(1);
  p.change(false);
  p.save.click();
  await flush();
  expect(p.write.mock.calls[1][2]).toBe(fresh);
  p.close();
});

test('only a displayed, exact installed firm source can expose its own eligible siblings', () => {
  const sibling = { ...source, id: other, name: 'B', config: { ignored: 'never render' } };
  const otherGroup = { ...sibling, connector_id: 'another' };
  const combined = [source, otherGroup];
  const both = [...packages, { id: 'another', analyticsPackageScope: 'org' }];
  expect(analytics.groupFor(source, combined, 'viewer', both).choices).toBeUndefined();
  expect(analytics.groupFor(otherGroup, combined, 'viewer', both).id).toBe(other);
  for (const patch of [{ connector_id: 'Finance' }, { connector_id: undefined },
    { source_connector_scope: null }, { user_id: 'viewer' }, { source: 'catalog' }, { demo: true },
    { firm_account: source }, { manifest: { scope: 'user' } }, { scope: 'personal' }, { is_active: false },
    { connector_type: 'mcp-server' }, { connector_scope: 'user' }, { connector_scope: undefined }]) {
    const rows = [source, { ...sibling, ...patch }];
    expect(analytics.groupFor(source, rows, 'viewer', packages).choices).toBeUndefined();
    expect(analytics.groupFor(rows[1], rows, 'viewer', packages)).toBeNull();
  }
  const rows = [source, sibling];
  for (const display of [null, { ...source, firm_account: sibling }, { ...source, id: source.connector_id },
    { ...source, user_id: 'viewer' }, { ...source, connector_id: 'other' }, { ...source, source: 'catalog' }]) {
    expect(analytics.groupFor(display, rows, 'viewer', packages)).toBeNull();
  }
  expect(analytics.groupFor(source, rows, null, packages)).toBeNull();
  const group = analytics.groupFor(source, rows, 'viewer', packages);
  expect(group.choices.map(row => row.id)).toEqual([id, other]);
  expect(JSON.stringify(group)).not.toContain('never render');
});

test('normalized duplicate UUIDs cannot identify the anchor or a sibling', () => {
  const rows = [source, { ...source, id: other }];
  for (const variant of [id, id.toUpperCase(), ' ' + id]) {
    const ambiguous = [...rows, { ...source, id: variant, user_id: 'personal' }];
    expect(analytics.groupFor(source, ambiguous, 'admin', packages)).toBeNull();
    expect(analytics.groupFor(rows[1], ambiguous, 'admin', packages).choices).toBeUndefined();
  }
});

test('disambiguation preserves original UUIDs and handles matching suffixes', () => {
  const sameSuffix = other.slice(0, -8) + id.slice(-8);
  for (const candidate of [other, sameSuffix]) {
    const rows = [source, { ...source, id: candidate, name: source.name.toUpperCase() }];
    const { choices } = analytics.groupFor(source, rows, 'admin', packages);
    expect(choices.map(row => row.id)).toEqual([id, candidate]);
    expect(choices[1].name).toContain(candidate === other ? other.slice(-8) : candidate);
  }
});

test('no default choice, stale reads abort and an explicit save uses only the selected revision', async () => {
  const p = panel(true);
  await p.open(id);
  p.reload.click();
  p.save.click();
  expect(p.readSettings).not.toHaveBeenCalled();
  expect(p.write).not.toHaveBeenCalled();
  expect(p.get('[data-choices] img')).toBeNull();
  let reply;
  p.readSettings.mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
  p.get('[data-choices] lex-btn').click();
  p.get('[data-switch]').click();
  expect(p.readSettings.mock.calls[0][1].aborted).toBe(true);
  p.get('[data-choices] lex-btn:last-child').click();
  await flush();
  reply({ etag, data: { ...fields, ai_query_enabled: false } });
  await flush();
  expect(p.readSettings.mock.calls.map(call => call[0])).toEqual([id, other]);
  expect(p.get('[data-source]').textContent).toBe('B');
  expect(p.toggle.checked).toBe(true);
  p.change(false);
  p.save.click();
  p.get('[data-switch]').click();
  p.save.click();
  await flush();
  expect(p.write).toHaveBeenCalledTimes(1);
  expect(p.write).toHaveBeenCalledWith(other, false, etag, expect.any(AbortSignal));
  expect(p.status.textContent).toMatch(/Saved/);
  p.close();
});

test.each(['logout', 'catalog', 'role', 'owner', 'refresh', 'server', 'pagehide', 'close'])(
  'a stale group cannot apply a late save after %s', async reason => {
    const p = panel(true);
    await p.open(id);
    p.get('[data-choices] lex-btn:last-child').click();
    await flush();
    let reply;
    p.write.mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
    p.change(false);
    p.save.click();
    expect(p.status.textContent).toMatch(/may still save/);
    if (reason === 'catalog') p.catalog.pop();
    if (reason === 'role') p.api.admin = false;
    if (reason === 'logout') p.api.isAuthenticated = () => false;
    if (reason === 'owner') p.sourceRows[1].user_id = 'personal';
    if (reason === 'refresh') p.sourceRows.pop();
    if (reason === 'server') p.api.baseUrl += '/new';
    if (reason === 'pagehide') p.window.dispatchEvent(new p.window.Event('pagehide'));
    if (reason === 'close') p.cancel.click();
    p.revalidate();
    expect(p.write.mock.calls[0][3].aborted).toBe(true);
    expect(p.modal.open).toBe(false);
    reply({ ...response, data: { ...fields, ai_query_enabled: false } });
    await flush();
    expect(p.status.textContent).toBe('');
    expect(p.write).toHaveBeenCalledTimes(1);
  });

test('the real catalog normalizer requires a unique exact firm package without changing other actions', () => {
  const { ConnectorRegistry } = transport();
  const normalize = row => ConnectorRegistry.normalizeCatalogConnector(row);
  const raw = { id: 'finance', connector_scope: 'org', scope: 'organization', source: 'filesystem' };
  const proven = normalize(raw);
  const resolve = catalog => analytics.groupFor(source, [source], 'admin', catalog);
  expect(proven).not.toHaveProperty('connector_scope');
  expect(proven).not.toHaveProperty('scope');
  expect(resolve([proven])).toEqual(analytics.sourceFor(id, [source], 'admin'));
  for (const patch of [{ connector_scope: 'user' }, { connector_scope: 'unknown' }, { scope: 'user' },
    { id: undefined, type: raw.id }, { connector_id: 'other' }, { manifest: { scope: 'user' } },
    { metadata: { scope: 'user' } }, { type: 'other' }, { id: 'Finance' }]) {
    const invalid = normalize({ ...raw, ...patch });
    expect(resolve([invalid])).toBeNull();
    expect(resolve([proven, invalid])).toBeNull();
  }
  for (const catalog of [null, [], [normalize({ id: raw.id, source: 'database' })], [proven, proven]]) {
    expect(resolve(catalog)).toBeNull();
  }
});

test.each([401, 403, 404, 412])('selected account read error %i cannot fall back to the first account', async status => {
  const p = panel(true);
  p.readSettings.mockRejectedValueOnce({ status, message: 'hidden detail' });
  await p.open(id);
  p.get('[data-choices] lex-btn:last-child').click();
  await flush();
  expect(p.status.textContent).toMatch(/unavailable/);
  expect(p.status.textContent).not.toContain('hidden detail');
  expect(p.get('[data-source]').textContent).toBe('B');
  expect(p.save.disabled).toBe(true);
  p.reload.click();
  await flush();
  expect(p.readSettings.mock.calls.map(call => call[0])).toEqual([other, other]);
  expect(p.write).not.toHaveBeenCalled();
  p.close();
});
