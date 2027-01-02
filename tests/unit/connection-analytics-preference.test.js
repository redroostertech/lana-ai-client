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
  const positions = ['lex-modal.js', 'lex-toggle.js', 'lex-radio.js', 'lex-checkbox.js', moduleName, 'js/connectors.js', 'js/data_connectors.js']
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
    URL, URLSearchParams, Headers, FormData, AbortController, atob, setTimeout, clearTimeout, fetch: jest.fn(),
    console: { log, error: log, warn: log, info: log }, RequestRetry: { shouldRetry: jest.fn(() => true) },
    localStorage: { getItem: () => null }, document: { addEventListener() {} },
    location: { protocol: 'http:', origin: 'https://unit.invalid', pathname: '/data-connectors.html' },
    LanaConfig: {}, LanaTime: { nowMs: jest.fn(() => 1), millisecondsSince: () => 0, MS_PER_MINUTE: 60000 }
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

const revision = letter => '"' + letter.repeat(64) + '"';
const set = value => ({ action: 'set', value });
const inherit = { action: 'inherit' };
const command = changes => ({ version: 1, ...changes });
const off = command({ ai_query_enabled: set(false) });
function profile(effective = fields, ai = true, list = true, tag = etag) {
  return { data: { version: 1, effective, inherited: { ai_query_enabled: ai, enabled_collections: list } }, etag: tag };
}

function panel(grouped = false, frame = fn => fn(), guard = jest.fn(() => true)) {
  const { window } = new JSDOM(html.match(/<lex-modal id="connectionAnalytics"[\s\S]*?<\/lex-modal>/)[0]);
  const modal = window.document.querySelector('lex-modal');
  const get = css => modal.querySelector(css);
  const sourceRows = [source, { ...source, id: other, name: 'B' }];
  const api = { user: { id: 'viewer', organization_id: 'firm' }, baseUrl: 'https://unit.invalid',
    admin: true, isDemoMode: () => false, isAuthenticated: () => true, isInvalidUrl: () => false };
  const readSettings = jest.fn().mockResolvedValue(profile());
  const write = jest.fn().mockResolvedValue(profile({ ...fields, ai_query_enabled: false }, false, true, revision('c')));
  vm.runInNewContext(read(moduleName), { window, setInterval, clearInterval, AbortController, requestAnimationFrame: frame });
  const catalog = [...packages];
  const readDecision = jest.fn().mockResolvedValue('yes');
  const controller = window.LanaConnectionAnalytics.mount(modal,
    key => grouped
      ? analytics.groupFor(sourceRows.find(row => row.id === key), sourceRows, analytics.identity(api, api.admin), catalog)
      : analytics.sourceFor(key, sourceRows, analytics.identity(api, api.admin)),
    { getAnalyticsProfile: readSettings, saveAnalyticsProfile: write,
      getStatementDecision: readDecision, captureSettingsSession: () => guard });
  const allow = get('[data-analytics]');
  const mode = get('[data-mode]');
  const notify = control => control.dispatchEvent(new window.Event('lex-change'));
  const change = value => { allow.value = value === null ? 'inherit' : value ? 'on' : 'off'; notify(allow); };
  const select = value => { mode.value = value; notify(mode); };
  const check = (key, value) => {
    const box = get('[data-check-' + key + ']');
    box.checked = value;
    notify(box);
  };
  return { window, modal, api, sourceRows, catalog, readSettings, write, ...controller, change, allow, mode, select, check,
    guard, readDecision, statement: get('[data-statement]'), inspect: get('[data-check-statement]'),
    result: get('[data-decision]'), save: get('[data-save]'),
    cancel: get('[data-cancel]'), status: get('[role="status"]'), reload: get('[data-reload]'), get };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('effective value stays implicit until changed, one explicit save and no generic data', async () => {
  const p = panel();
  await p.open(id);
  expect(p.get('[data-source]').textContent).toBe(source.name);
  expect(p.get('img')).toBeNull();
  for (const next of [true, false, null]) p.change(next);
  p.save.click();
  expect(p.write).not.toHaveBeenCalled();
  p.change(false);
  p.save.click();
  p.save.click();
  p.reload.click();
  p.open(other);
  await flush();
  expect(p.readSettings).toHaveBeenCalledTimes(1);
  expect(p.write).toHaveBeenCalledTimes(1);
  expect(p.write).toHaveBeenCalledWith(id, off, etag, expect.any(AbortSignal));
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
  finish(profile({ ...fields, ai_query_enabled: false }, false));
  await first;
  expect(p.get('[data-source]').textContent).toBe('B');
  expect(p.allow.value).toBe('inherit');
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
  p.readSettings.mockResolvedValueOnce(profile({ ...fields, enabled_collections: [] }, true, false, fresh));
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
  expect(p.allow.value).toBe('inherit');
  p.change(false);
  p.save.click();
  p.get('[data-switch]').click();
  p.save.click();
  await flush();
  expect(p.write).toHaveBeenCalledTimes(1);
  expect(p.write).toHaveBeenCalledWith(other, off, etag, expect.any(AbortSignal));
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
    reply(profile({ ...fields, ai_query_enabled: false }, false, true, revision('c')));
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

test('legacy two-key parsing remains distinct from versioned presence', () => {
  expect(analytics.settingsOf(response)).toMatchObject({ enabled: true, collections: fields.enabled_collections });
  expect(analytics.settingsOf(profile())).toBeNull();
  expect(analytics.profileOf(response)).toBeNull();
  expect(analytics.profileOf(profile()).inherited.ai_query_enabled).toBe(true);
  expect(analytics.profileOf(profile(fields, false)).inherited.ai_query_enabled).toBe(false);
});

test('profile GET and PATCH keep the configured origin, signal, exact selected id and strong revision', async () => {
  const { api, Connectors, fetch, log } = transport();
  const url = api.baseUrl + '/api/v1/generic-connectors/integration-sources/' + other + '/analytics-profile';
  const { signal } = new AbortController();
  const changes = command({ ai_query_enabled: inherit, enabled_collections: set([]) });
  const saved = profile({ ...fields, enabled_collections: [] }, true, false, revision('b'));
  fetch.mockResolvedValueOnce(reply(304)).mockResolvedValueOnce(reply(200, profile().data))
    .mockResolvedValueOnce(reply(200, saved.data, saved.etag));
  expect(await Connectors.getAnalyticsProfile(other, signal)).toEqual(profile());
  expect(await Connectors.saveAnalyticsProfile(other, changes, etag, signal)).toEqual(saved);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[0]).toEqual([url, expect.objectContaining({ method: 'GET', cache: 'no-store', redirect: 'error' })]);
  expect(fetch.mock.calls[1][0]).toContain(url + '?_cache_bust=');
  expect(fetch.mock.calls[2]).toEqual([url, expect.objectContaining({ method: 'PATCH', cache: 'no-store',
    redirect: 'error', headers: expect.objectContaining({ 'If-Match': etag }), body: JSON.stringify(changes) })]);
  expect(fetch.mock.calls[2][1]).not.toHaveProperty('conditionalSettings');
  expect(JSON.stringify(log.mock.calls)).not.toContain('a'.repeat(64));
});

test('a second 304 refuses the profile and never calls legacy settings', async () => {
  const { fetch, Connectors } = transport();
  fetch.mockResolvedValueOnce(reply(304)).mockResolvedValueOnce(reply(304));
  await expect(Connectors.getAnalyticsProfile(id)).rejects.toMatchObject({ status: 304 });
  expect(fetch.mock.calls).toHaveLength(2);
  expect(fetch.mock.calls.every(([url]) => url.includes('/analytics-profile'))).toBe(true);
});

test.each([202, 304, 401, 403, 404, 409, 412, 428, 429, 500, 0])('profile PATCH never retries or falls back on %i', async status => {
  const { fetch, Connectors, RequestRetry } = transport();
  if (status) fetch.mockResolvedValueOnce(reply(status, profile().data));
  else fetch.mockRejectedValueOnce(new TypeError('unavailable'));
  await expect(Connectors.saveAnalyticsProfile(id, off, etag)).rejects.toMatchObject({ status });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(RequestRetry.shouldRetry).not.toHaveBeenCalled();
});

test('a caller abort is propagated to the profile request', async () => {
  const { fetch, Connectors } = transport();
  const controller = new AbortController();
  fetch.mockImplementationOnce((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error(), { name: 'AbortError' })));
  }));
  const result = Connectors.getAnalyticsProfile(id, controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({ status: 408 });
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
});

test.each([
  ['finance', off, etag], [id, off, null], [id, off, '*'], [id, off, 'W/' + etag],
  [id, { ...off, version: '1' }, etag], [id, { ...off, version: 2 }, etag], [id, { version: 1 }, etag],
  [id, { ...off, metadata: {} }, etag], [id, { ...off, enabled_collections: null }, etag],
  [id, { ...off, ai_query_enabled: set(1) }, etag], [id, { ...off, ai_query_enabled: { ...inherit, value: false } }, etag],
  [id, { ...off, enabled_collections: set(['invoice', 'invoice']) }, etag],
  [id, { ...off, enabled_collections: set(['other']) }, etag],
  [id, { ...off, enabled_collections: set(new Array(2)) }, etag],
  [id, Object.assign(Object.create({ toJSON: () => fields }), off), etag],
  [id, { ...off, enabled_collections: set(Object.defineProperty([], '0', { get: () => 'invoice' })) }, etag]
])('refuse invalid id, patch or tag before fetch %#', async (key, patch, tag) => {
  const { fetch, Connectors } = transport();
  await expect(Connectors.saveAnalyticsProfile(key, patch, tag)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  response, { ...profile(), data: { ...profile().data, version: '1' } },
  { ...profile(), data: { ...profile().data, version: 2 } }, { ...profile(), data: { ...profile().data, config: {} } },
  { ...profile(), data: { ...profile().data, inherited: { ai_query_enabled: true } } },
  profile({ ...fields, extra: false }), profile({ ...fields, ai_query_enabled: 1 }),
  profile(fields, 1), profile(fields, true, null), profile(fields, true, true, 'W/' + etag),
  ...[null, ['invoice', 'invoice'], ['contacts'], ['Payment'], ['invoice', undefined], [null]].map(
    enabled_collections => profile({ ...fields, enabled_collections }))
])('unsupported or incomplete profile %# cannot expose a writable form', async result => {
  const p = panel();
  p.readSettings.mockResolvedValueOnce(result);
  await p.open(id);
  expect(p.get('[data-settings]').hidden).toBe(true);
  p.change(false);
  p.save.click();
  expect(p.write).not.toHaveBeenCalled();
  p.close();
});

test('explicit On persists despite an identical effective default and reset uses the server result', async () => {
  const p = panel();
  await p.open(id);
  expect(p.allow.value).toBe('inherit');
  p.change(true);
  expect(p.save.disabled).toBe(false);
  expect(p.status.textContent).toMatch(/On \(default\)/);
  p.write.mockResolvedValueOnce(profile(fields, false, true, revision('b')));
  p.save.click();
  await flush();
  expect(p.write.mock.calls[0].slice(0, 3)).toEqual([id, command({ ai_query_enabled: set(true) }), etag]);
  expect(p.status.textContent).toMatch(/On \(explicit\)/);
  p.change(null);
  expect(p.status.textContent).toMatch(/On \(explicit\)/);
  p.write.mockResolvedValueOnce(profile({ ...fields, ai_query_enabled: false }, true, true, revision('c')));
  p.save.click();
  await flush();
  expect(p.write.mock.calls[1].slice(0, 3)).toEqual([id, command({ ai_query_enabled: inherit }), revision('b')]);
  expect(p.status.textContent).toMatch(/Saved.*Off \(default\)/);
  p.close();
});

test('explicit all differs from default, reordered choices do not, empty and reset remain distinct', async () => {
  const p = panel();
  await p.open(id);
  p.select('custom');
  expect(p.save.disabled).toBe(false);
  p.write.mockResolvedValueOnce(profile({ ...fields, enabled_collections: ['payment', 'invoice'] }, true, false, revision('b')));
  p.save.click();
  await flush();
  expect(p.write.mock.calls[0][1]).toEqual(command({ enabled_collections: set(['invoice', 'payment']) }));
  expect(p.status.textContent).toMatch(/Saved/);
  p.check('payment', false);
  p.check('payment', true);
  p.save.click();
  expect(p.write).toHaveBeenCalledTimes(1);
  p.check('invoice', false);
  p.check('payment', false);
  p.write.mockResolvedValueOnce(profile({ ...fields, enabled_collections: [] }, true, false, revision('c')));
  p.save.click();
  await flush();
  expect(p.write.mock.calls[1][1]).toEqual(command({ enabled_collections: set([]) }));
  expect(p.status.textContent).toMatch(/Saved/);
  p.select('inherit');
  expect(p.get('[data-invoice]').textContent).toBe('Excluded');
  p.write.mockResolvedValueOnce(profile(fields, true, true, revision('d')));
  p.save.click();
  await flush();
  expect(p.write.mock.calls[2][1]).toEqual(command({ enabled_collections: inherit }));
  expect(p.get('[data-invoice]').textContent).toBe('Included');
  expect(p.get('[data-custom]').hidden).toBe(true);
  expect(p.save.disabled).toBe(true);
  p.close();
});

test.each([
  profile(fields, false, true, etag),
  profile(fields, true, true, revision('b')),
  profile(fields, false, false, revision('b')),
  profile({ ...fields, ai_query_enabled: false }, false, true, revision('b')),
  profile({ ...fields, enabled_collections: [] }, false, true, revision('b')),
  profile(fields, false, true, 'W/' + revision('b'))
])('an unproven save %# stays unconfirmed until deliberate reload', async result => {
  const p = panel();
  await p.open(id);
  p.change(true);
  p.write.mockResolvedValueOnce(result);
  p.save.click();
  await flush();
  expect(p.status.textContent).toMatch(/could not be confirmed/);
  expect(p.get('[data-settings]').hidden).toBe(true);
  p.save.click();
  expect(p.write).toHaveBeenCalledTimes(1);
  p.close();
});

test.each(['account', 'user', 'firm', 'server'])('scope change purges the conflict draft on %s switch', async scope => {
  const p = panel(true);
  await p.open(id);
  p.get('[data-choices] lex-btn:last-child').click();
  await flush();
  p.change(false);
  p.select('custom');
  p.check('payment', false);
  p.write.mockRejectedValueOnce({ status: 409 });
  p.save.click();
  await flush();
  expect(p.write.mock.calls[0][1]).toEqual({ ...off, enabled_collections: set(['invoice']) });
  if (scope === 'account') p.get('[data-switch]').click();
  else {
    if (scope === 'user') p.api.user.id = 'new';
    if (scope === 'firm') p.api.user.organization_id = 'new';
    if (scope === 'server') p.api.baseUrl = 'https://other.invalid';
    p.revalidate();
    expect(p.modal.open).toBe(false);
    expect(p.status.textContent).toBe('');
    await p.open(id);
  }
  p.get('[data-choices] lex-btn').click();
  await flush();
  expect(p.status.textContent).not.toMatch(/tried to save|Off/);
  expect(p.get('[data-check-payment]').checked).toBe(true);
  expect(p.mode.value).toBe('inherit');
  expect(p.save.disabled).toBe(true);
  p.close();
});

test('a delayed opening frame cannot move focus from the second firm connection back to the first', async () => {
  const frames = [];
  const p = panel(true, callback => frames.push(callback));
  try {
    await p.open(id);
    const buttons = Array.from(p.modal.querySelectorAll('[data-choices] lex-btn'), option => {
      const button = p.window.document.createElement('button');
      option.append(button);
      return button;
    });
    // Lex initially focuses the first choice in a microtask. Tab can move
    // to another account before the editor's first animation frame.
    buttons[0].focus();
    buttons[1].focus();
    frames.splice(0).forEach(frame => frame());
    expect(p.window.document.activeElement).toBe(buttons[1]);
    p.window.document.activeElement.click();
    await flush();
    expect(p.readSettings.mock.calls.map(call => call[0])).toEqual([other]);
  } finally {
    p.close();
  }
});

const receipt = { sourceId: id, statementConsent: true, accountRevision: other, consentRevision: '9007199254740993' };
const route = '/api/v1/generic-connectors/integration-sources/' + id + '/statement-consent';
const recordedOn = 'Last recorded consent setting was On.';
const recordedOff = 'Last recorded consent setting was Off. Initial setup or an automatic reset can also leave it Off.';
function signedTransport() {
  const env = transport();
  env.api.user = { id: 'viewer', organizationId: 'firm' };
  env.api.token = 'fixture.' + Buffer.from(JSON.stringify({ exp: 60 })).toString('base64url') + '.signature';
  env.log.mockClear();
  return env;
}

test('private settings read refuses 304 without retry, credentials in cookies or diagnostics', async () => {
  const { api, fetch, log } = signedTransport();
  fetch.mockResolvedValueOnce(reply(304)).mockResolvedValueOnce(reply(200, { decision: receipt }));
  await expect(api.get(route, { conditionalSettings: true, privateRead: () => true })).rejects.toMatchObject({ status: 304 });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]).toEqual([api.baseUrl + route, expect.objectContaining({
    method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store'
  })]);
  expect(fetch.mock.calls[0][1]).not.toHaveProperty('privateRead');
  expect(log).not.toHaveBeenCalled();
});

test('selected firm settings include a separate decision check by explicit action only', async () => {
  const p = panel();
  try {
    await p.open(id);
    expect(p.get('[data-check-statement]')?.textContent).toBe('Check statement decision');
    expect(p.readDecision).not.toHaveBeenCalled();
    expect(p.statement.hidden).toBe(false);
    p.change(false);
    for (const [state, label] of [['none', 'No decision recorded.'], ['yes', recordedOn], ['no', recordedOff]]) {
      p.readDecision.mockResolvedValueOnce(state);
      p.inspect.click();
      p.inspect.click();
      expect(p.inspect.disabled).toBe(true);
      expect(p.result.textContent).toBe('Checking decision…');
      await flush();
      expect(p.result.textContent).toBe(label);
      expect(p.allow.value).toBe('off');
      expect(p.save.disabled).toBe(false);
    }
    expect(p.statement.textContent).toContain('This does not confirm report access or data coverage.');
    expect(p.readDecision.mock.calls.map(call => call[0])).toEqual([id, id, id]);
    expect(p.write).not.toHaveBeenCalled();
  } finally {
    p.close();
  }
});

// Only the test knows which event occurred. Core sends the same fields for all three.
test.each([
  ['prepare', '1'], ['disable', '2'], ['invalidate', '3']
])('shows recorded Off without attributing %s to a person', async (_event, consentRevision) => {
  const { api, Connectors, fetch, log } = signedTransport();
  const p = panel(false, fn => fn(), Connectors.captureSettingsSession());
  try {
    await p.open(id);
    p.readDecision.mockImplementation(Connectors.getStatementDecision);
    fetch.mockResolvedValueOnce(reply(200, { decision: { ...receipt, statementConsent: false, consentRevision } }, null));
    p.inspect.click();
    p.inspect.click();
    await flush();
    expect(p.result.textContent).toBe(recordedOff);
    expect(p.statement.textContent).toContain('This does not confirm report access or data coverage.');
    expect(fetch.mock.calls).toEqual([[api.baseUrl + route, expect.objectContaining({ method: 'GET', cache: 'no-store' })]]);
    expect(p.write).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  } finally { p.close(); }
});

test('a malformed check clears the old setting and needs a new explicit read after reload', async () => {
  const { Connectors, fetch, log } = signedTransport();
  const p = panel(false, fn => fn(), Connectors.captureSettingsSession());
  try {
    await p.open(id);
    p.readDecision.mockImplementation(Connectors.getStatementDecision);
    fetch.mockResolvedValueOnce(reply(200, { decision: receipt }, null))
      .mockResolvedValueOnce(reply(200, { decision: { ...receipt, statementConsent: 'false' } }, null))
      .mockResolvedValueOnce(reply(200, { decision: null }, null));
    p.inspect.click();
    await flush();
    expect(p.result.textContent).toBe(recordedOn);
    p.inspect.click();
    expect(p.result.textContent).toBe('Checking decision…');
    await flush();
    expect(p.result.textContent).toBe('Decision unavailable. Reload the connection to try again.');
    expect(p.inspect.disabled).toBe(true);
    p.reload.click();
    await flush();
    expect(p.result.textContent).toBe('');
    expect(fetch).toHaveBeenCalledTimes(2);
    p.inspect.click();
    await flush();
    expect(p.result.textContent).toBe('No decision recorded.');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(p.write).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  } finally { p.close(); }
});

test.each([[null, 'none'], [receipt, 'yes'], [{ ...receipt, statementConsent: false }, 'no']])(
  'read the exact decision once through the configured API #%#', async (decision, expected) => {
    const { api, Connectors, fetch, log } = signedTransport();
    const guard = Connectors.captureSettingsSession();
    expect(typeof guard).toBe('function');
    expect(guard()).toBe(true);
    fetch.mockResolvedValueOnce(reply(200, { decision }, null));
    expect(await Connectors.getStatementDecision(id, guard, new AbortController().signal)).toBe(expected);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe(api.baseUrl + route);
    expect(options.headers).toEqual(api.getHeaders());
    expect(Object.keys(options).sort()).toEqual(['cache', 'credentials', 'headers', 'method', 'redirect', 'signal']);
    expect(log).not.toHaveBeenCalled();
  });

test.each([null, {}, { decision: null, extra: true }, { decision: undefined }, { decision: [receipt] },
  ...[{ sourceId: other }, { statementConsent: 'false' }, { extra: true }, { accountRevision: '1' },
    { accountRevision: other.toUpperCase() }, ...[1, '', '0', '01', '-1', '1.5', ' 1', '9223372036854775808',
      '1'.repeat(20)].map(consentRevision => ({ consentRevision }))].map(row => ({ decision: { ...receipt, ...row } }))
])('unavailable on malformed or mismatched decision #%#', data => {
  expect(analytics.decisionOf(data, id)).toBeNull();
});

test.each([0, 202, 304, 401, 403, 404, 429, 503])('no fallback or details on failed decision read %i', async status => {
  const { api, Connectors, RequestRetry, fetch, log, window } = signedTransport();
  window.LanaEngineStatus = { reportProblem: jest.fn() };
  if (status) fetch.mockResolvedValueOnce(reply(status, { error: { message: route }, ...receipt }));
  else fetch.mockRejectedValueOnce(new TypeError(route));
  await expect(Connectors.getStatementDecision(id, Connectors.captureSettingsSession()))
    .rejects.toMatchObject({ status, message: 'Settings unavailable', data: null });
  expect(api.showSessionExpiredModal).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  expect(window.LanaEngineStatus.reportProblem).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(RequestRetry.shouldRetry).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
});

test('never dispatch on missing proof, noncanonical source or changed credentials, viewer, firm or host', async () => {
  const { api, Connectors, fetch, window } = signedTransport();
  const guard = Connectors.captureSettingsSession();
  for (const key of ['finance', id.toUpperCase()]) {
    await expect(Connectors.getStatementDecision(key, guard)).rejects.toThrow();
  }
  await expect(Connectors.getStatementDecision(id, null)).rejects.toThrow();
  const { token, user, baseUrl } = api;
  for (const patch of [{ token: null }, { token: 'other' }, { demoMode: true }, { user: null },
    { user: { ...user, id: 'other' } }, { user: { ...user, organizationId: 'new' } },
    { user: { ...user, organization_id: 'new' } }, { baseUrl: 'https://other.invalid' }]) {
    Object.assign(api, { token, user, baseUrl, demoMode: false }, patch);
    await expect(Connectors.getStatementDecision(id, guard)).rejects.toThrow();
  }
  api.baseUrl = baseUrl;
  window.lanaAuthToken = { get: () => null };
  expect(Connectors.captureSettingsSession()).toBeNull();
  await expect(Connectors.getStatementDecision(id, guard)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

test('abort or replacement session during read rejects even a late 401 without ending the new session', async () => {
  const { api, Connectors, fetch } = signedTransport();
  for (const abort of [true, false]) {
    const controller = new AbortController();
    fetch.mockResolvedValueOnce(reply(401));
    const pending = Connectors.getStatementDecision(id, Connectors.captureSettingsSession(), controller.signal);
    if (abort) controller.abort();
    else api.token = 'new';
    await expect(pending).rejects.toMatchObject({ data: null });
    expect(fetch.mock.calls.at(-1)[1].signal.aborted).toBe(abort);
    expect(api.showSessionExpiredModal).not.toHaveBeenCalled();
  }
});

test.each(['reload', 'save', 'close', 'account', 'session', 'firm', 'package', 'access'])(
  'late decision is cancelled and ignored on %s', async cause => {
    const p = panel(true);
    try {
      await p.open(id);
      p.inspect.click();
      expect(p.readDecision).not.toHaveBeenCalled();
      p.get('[data-choices] lex-btn:last-child').click();
      await flush();
      let complete;
      p.readDecision.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
      p.change(false);
      p.inspect.click();
      const [key, guard, signal] = p.readDecision.mock.calls[0];
      expect(key).toBe(other);
      expect(guard).toBe(p.guard);
      if (cause === 'reload') p.reload.click();
      if (cause === 'save') p.save.click();
      if (cause === 'close') p.close();
      if (cause === 'account') p.get('[data-switch]').click();
      if (cause === 'session') p.guard.mockReturnValue(false);
      if (cause === 'firm') p.api.user.organization_id = 'other';
      if (cause === 'package') p.catalog.length = 0;
      if (cause === 'access') p.api.admin = false;
      complete('yes');
      await flush();
      expect(signal.aborted).toBe(true);
      expect(p.result.textContent).toBe('');
      expect(p.write).toHaveBeenCalledTimes(cause === 'save' ? 1 : 0);
      if (cause === 'session') expect(p.statement.hidden).toBe(true);
    } finally { p.close(); }
  });

test('a failed check blocks only this action until reload and never renders untrusted detail', async () => {
  const p = panel();
  try {
    await p.open(id);
    p.change(false);
    p.readDecision.mockRejectedValueOnce(new Error(route));
    p.inspect.click();
    await flush();
    expect(p.result.textContent).toBe('Decision unavailable. Reload the connection to try again.');
    expect(p.modal.outerHTML).not.toContain(route);
    expect(p.inspect.disabled).toBe(true);
    expect(p.save.disabled).toBe(false);
    p.inspect.click();
    expect(p.readDecision).toHaveBeenCalledTimes(1);
    p.reload.click();
    await flush();
    expect(p.result.textContent).toBe('');
    expect(p.inspect.disabled).toBe(false);
    p.inspect.click();
    await flush();
    expect(p.result.textContent).toBe(recordedOn);
    p.guard.mockReturnValue(false);
    p.revalidate();
    expect(p.result.textContent).toBe('');
    p.inspect.click();
    expect(p.readDecision).toHaveBeenCalledTimes(2);
  } finally { p.close(); }
});

test('malformed credentials and missing expiry never expose a guard or log parsing details', () => {
  const { api, Connectors, log } = signedTransport();
  for (const token of ['opaque', 'bad.?.token', 'fixture.e30.signature']) {
    api.token = token;
    expect(Connectors.captureSettingsSession()).toBeNull();
  }
  expect(log).not.toHaveBeenCalled();
});

test('one unchanged session expires before another dispatch or a late response', async () => {
  const { api, Connectors, fetch, LanaTime } = signedTransport();
  const guard = Connectors.captureSettingsSession();
  fetch.mockResolvedValueOnce(reply(200, { decision: receipt }));
  const pending = Connectors.getStatementDecision(id, guard);
  LanaTime.nowMs.mockReturnValue(60000);
  await expect(pending).rejects.toMatchObject({ data: null });
  await expect(Connectors.getStatementDecision(id, guard)).rejects.toThrow();
  expect(api.captureSettingsSession()).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each(['pending', 'displayed'])('expiry and logout clear %s decisions before logout responds', async stage => {
  for (const change of ['logout', 'expiry']) {
    const { api, Connectors, window, LanaTime } = signedTransport();
    const p = panel(false, fn => fn(), Connectors.captureSettingsSession());
    window.Event = p.window.Event;
    window.dispatchEvent = event => p.window.dispatchEvent(event);
    window.localStorage.removeItem = jest.fn();
    let finishRead;
    let finishLogout;
    let logout;
    try {
      await p.open(id);
      if (stage === 'pending') p.readDecision.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
      p.inspect.click();
      await flush();
      expect(p.result.textContent).toBe(stage === 'pending' ? 'Checking decision…' : recordedOn);
      if (change === 'logout') {
        api.post = () => new Promise(resolve => { finishLogout = resolve; });
        logout = api.logout();
        expect(Connectors.captureSettingsSession()).toBeNull();
        expect(p.result.textContent).toBe('');
      } else {
        LanaTime.nowMs.mockReturnValue(60000);
        if (stage === 'displayed') p.revalidate();
      }
      finishRead?.('yes');
      await flush();
      expect(p.statement.hidden).toBe(true);
      expect(p.result.textContent).toBe('');
      if (stage === 'pending') expect(p.readDecision.mock.calls[0][2].aborted).toBe(true);
    } finally {
      p.close();
      finishLogout?.();
      await logout;
    }
  }
});

test('no usable session guard masks the check without blocking ordinary settings', async () => {
  const p = panel(false, fn => fn(), null);
  try {
    await p.open(id);
    p.change(false);
    p.inspect.click();
    expect(p.readDecision).not.toHaveBeenCalled();
    expect(p.statement.hidden).toBe(true);
    expect(p.save.disabled).toBe(false);
    p.save.click();
    await flush();
    expect(p.write).toHaveBeenCalledTimes(1);
  } finally { p.close(); }
});

test('starting even an unconfirmed save clears a previously displayed decision immediately', async () => {
  const p = panel();
  try {
    await p.open(id);
    p.inspect.click();
    await flush();
    expect(p.result.textContent).toBe(recordedOn);
    p.change(false);
    p.write.mockResolvedValueOnce({});
    p.save.click();
    expect(p.result.textContent).toBe('');
    await flush();
    expect(p.statement.hidden).toBe(true);
    expect(p.result.textContent).toBe('');
    expect(p.readDecision).toHaveBeenCalledTimes(1);
  } finally { p.close(); }
});
