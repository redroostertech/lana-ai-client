'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { getEventListeners } = require('events');

function loadApi(options = {}) {
  const includeLanaTime = options.includeLanaTime !== false;
  const context = {
    console,
    URLSearchParams,
    AbortController,
    Headers,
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
    LanaConfig: {}
  };
  if (includeLanaTime) {
    context.LanaTime = {
      nowMs: jest.fn(() => 1000),
      nowIso: jest.fn(() => '2026-08-20T00:00:00.000Z'),
      millisecondsSince: jest.fn((start) => 1000 - start),
      MS_PER_MINUTE: 60000,
      MS_PER_HOUR: 3600000,
      formatUtcDateOnly: jest.fn(() => '2026-08-20')
    };
  }
  context.window = context;
  context.globalThis = context;
  if (options.requestRetry) { context.RequestRetry = options.requestRetry; }

  const apiPath = path.join(__dirname, '../../src/js/api.js');
  vm.runInNewContext(fs.readFileSync(apiPath, 'utf8'), context, { filename: apiPath });
  context.window.api.__fetchMock = context.fetch;
  return context.window.api;
}

describe('ApiClient canonical conversation aliases', () => {
  test('constructs without relying on a bare global LanaTime binding', () => {
    const api = loadApi({ includeLanaTime: false });

    expect(api).toBeTruthy();
    expect(api.lastActivityTime).toEqual(expect.any(Number));
  });

  test('lists conversations through the canonical conversation route', async () => {
    const api = loadApi();
    api.get = jest.fn().mockResolvedValue({ data: [] });

    await api.getConversations({
      limit: 25,
      matterId: 'matter-1',
      pageScope: 'workspace',
      excludePinned: true,
      sortBy: 'updated_at',
      sortOrder: 'asc'
    });
    await api.getPinnedConversations({ matterId: 'matter-1', limit: 10 });

    expect(api.get).toHaveBeenNthCalledWith(1,
      '/api/v1/conversations?limit=25&sort_by=updated_at&sort_order=asc&matter_id=matter-1&page_scope=workspace&exclude_pinned=true'
    );
    expect(api.get).toHaveBeenNthCalledWith(2,
      expect.stringContaining('/api/v1/conversations?limit=10')
    );
    expect(api.get.mock.calls[1][0]).toContain('matter_id=matter-1');
    expect(api.get.mock.calls[1][0]).toContain('pinned=true');
  });

  test('loads usage conversation totals through the canonical conversation list route', async () => {
    const api = loadApi();
    api.get = jest.fn().mockResolvedValue({ conversations: [], pagination: { total: 7 } });

    const response = await api.getMyConversationUsageSummary();

    expect(response).toEqual({ conversations: [], pagination: { total: 7 } });
    expect(api.get).toHaveBeenCalledWith(
      '/api/v1/conversations?limit=1&sort_by=updated_at&sort_order=desc&offset=0'
    );
  });

  test('creates, reads, updates, and deletes conversation metadata through canonical routes', async () => {
    const api = loadApi();
    api.post = jest.fn().mockResolvedValue({});
    api.get = jest.fn().mockResolvedValue({});
    api.patch = jest.fn().mockResolvedValue({});
    api.delete = jest.fn().mockResolvedValue({});

    await api.createConversation({ title: 'Draft' });
    await api.getConversation('thread/1');
    await api.updateConversation('thread/1', { title: 'Renamed' });
    await api.deleteConversation('thread/1');
    await api.deleteConversation('thread/2', { permanent: true });
    await api.pinConversation('thread/3');
    await api.unpinConversation('thread/4');

    expect(api.post).toHaveBeenCalledWith('/api/v1/conversations', { title: 'Draft' });
    expect(api.post).toHaveBeenCalledWith('/api/v1/conversations/thread%2F3/pin', {});
    expect(api.post).toHaveBeenCalledWith('/api/v1/conversations/thread%2F4/unpin', {});
    expect(api.get).toHaveBeenCalledWith('/api/v1/conversations/thread%2F1');
    expect(api.patch).toHaveBeenCalledWith('/api/v1/conversations/thread%2F1', { title: 'Renamed' });
    expect(api.delete).toHaveBeenNthCalledWith(1, '/api/v1/conversations/thread%2F1');
    expect(api.delete).toHaveBeenNthCalledWith(2, '/api/v1/conversations/thread%2F2?permanent=true');
  });

  test('loads messages, reads activity state, and updates scope through canonical conversation subresources', async () => {
    const api = loadApi();
    api.get = jest.fn().mockResolvedValue({});
    api.patch = jest.fn().mockResolvedValue({});

    await api.getConversationMessages('conv/1', { page: 2, limit: 10, order: 'asc' });
    await api.getConversationActivity('conv/1');
    await api.updateConversationScope('conv/1', 'matter-1');
    await api.updateConversationScope('conv/2', null);

    expect(api.get).toHaveBeenNthCalledWith(1, '/api/v1/conversations/conv%2F1/messages?page=2&limit=10&order=asc');
    expect(api.get).toHaveBeenNthCalledWith(2, '/api/v1/conversations/conv%2F1/activity');
    expect(api.patch).toHaveBeenNthCalledWith(1, '/api/v1/conversations/conv%2F1/scope', { matter_id: 'matter-1' });
    expect(api.patch).toHaveBeenNthCalledWith(2, '/api/v1/conversations/conv%2F2/scope', { matter_id: null });
  });

  test('loads searchable document candidates through canonical conversation subresource', async () => {
    const api = loadApi();
    api.get = jest.fn().mockResolvedValue({ document_candidates: [] });

    await api.getConversationDocumentCandidates('conv/1', {
      search: 'contract',
      limit: 10,
      offset: 5,
      status: 'completed',
      sortBy: 'filename',
      order: 'asc'
    });

    expect(api.get).toHaveBeenCalledWith(
      '/api/v1/conversations/conv%2F1/document-candidates?limit=10&offset=5&search=contract&status=completed&sort_by=filename&order=asc'
    );
  });

  test('uses canonical conversation document-context support routes', async () => {
    const api = loadApi();
    api.get = jest.fn().mockResolvedValue({});
    api.post = jest.fn().mockResolvedValue({});

    await api.getConversationDocumentContextConfig('conv/1');
    await api.getConversationDocumentContextMergeFields('conv/1', { matterId: 'matter-1' });
    await api.auditConversationDocumentContext('conv/1', {
      action: 'document_modified_by_ai',
      templateId: 'template-1'
    });

    expect(api.get).toHaveBeenNthCalledWith(1, '/api/v1/conversations/conv%2F1/document-context/config');
    expect(api.get).toHaveBeenNthCalledWith(2, '/api/v1/conversations/conv%2F1/document-context/merge-fields?matterId=matter-1');
    expect(api.post).toHaveBeenCalledWith('/api/v1/conversations/conv%2F1/document-context/audit', {
      action: 'document_modified_by_ai',
      templateId: 'template-1'
    });
  });

  test('streams document context through the canonical conversation subresource', async () => {
    const api = loadApi();
    api.baseUrl = 'http://api.test';
    api._readyPromise = Promise.resolve('http://api.test');

    const signal = new AbortController().signal;
    await api.streamConversationDocumentContext('conv/1', {
      message: 'Fix this',
      context: { documentContent: '<p>Text</p>' }
    }, { signal });

    expect(api.__fetchMock).toHaveBeenCalledWith(
      'http://api.test/api/v1/conversations/conv%2F1/document-context/stream',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          message: 'Fix this',
          context: { documentContent: '<p>Text</p>' }
        }),
        signal
      })
    );
  });

  test('exposes dock and panel wrapper aliases over canonical conversation methods', async () => {
    const api = loadApi();
    api.createConversation = jest.fn().mockResolvedValue({ id: 'created' });
    api.updateConversation = jest.fn().mockResolvedValue({ id: 'updated' });
    api.updateConversationScope = jest.fn().mockResolvedValue({ id: 'scoped' });
    api.pinConversation = jest.fn().mockResolvedValue({ id: 'pinned' });
    api.unpinConversation = jest.fn().mockResolvedValue({ id: 'unpinned' });
    api.deleteConversation = jest.fn().mockResolvedValue({ id: 'deleted' });

    await api.createConversationRegistryEntry({ title: 'Draft' });
    await api.updateConversationRegistryEntry('registry-1', { title: 'Renamed' });
    await api.setConversationMatter('conversation-1', 'matter-1');
    await api.setConversationScope('conversation-2', { matterId: 'matter-2' });
    await api.setConversationScope('conversation-3', { scope: { matter_id: 'matter-3' } });
    await api.pinThread('conversation-4');
    await api.unpinThread('conversation-5');
    await api.hardDeleteThread('conversation-6');

    expect(api.createConversation).toHaveBeenNthCalledWith(1, { title: 'Draft' });
    expect(api.updateConversation).toHaveBeenNthCalledWith(1, 'registry-1', { title: 'Renamed' });
    expect(api.updateConversationScope).toHaveBeenNthCalledWith(1, 'conversation-1', 'matter-1');
    expect(api.updateConversationScope).toHaveBeenNthCalledWith(2, 'conversation-2', 'matter-2');
    expect(api.updateConversationScope).toHaveBeenNthCalledWith(3, 'conversation-3', 'matter-3');
    expect(api.pinConversation).toHaveBeenCalledWith('conversation-4');
    expect(api.unpinConversation).toHaveBeenCalledWith('conversation-5');
    expect(api.deleteConversation).toHaveBeenCalledWith('conversation-6', { permanent: true });
  });

  test('stops the active response through the conversation-owned stop route', async () => {
    const api = loadApi();
    api.post = jest.fn().mockResolvedValue({ success: true });

    await api.stopConversationActivity('thread-1');

    expect(api.post).toHaveBeenCalledWith('/api/v1/conversations/thread-1/stop', {});
  });
});

describe('ApiClient debug log redaction', () => {
  test('a request body logged in debug mode never shows a typed secret', () => {
    const api = loadApi();
    const redact = api.constructor.redactForLog;
    const body = {
      connector_type: 'stripe',
      config: { api_key: 'sk_live_SECRET', account_name: 'Acme' },
      token: 'bearer-SECRET',
      client_secret: 'cs-SECRET',
      nested: [{ password: 'pw-SECRET', label: 'ok' }]
    };
    const logged = JSON.stringify(redact(body));
    expect(logged).not.toContain('SECRET');
    expect(logged).toContain('Acme');
    expect(logged).toContain('stripe');
    expect(logged).toContain('ok');
    expect(body.config.api_key).toBe('sk_live_SECRET');
  });

  test('the request path logs the redacted body, and still sends the real one', async () => {
    const api = loadApi();
    api.baseUrl = 'http://api.test';
    api.debugMode = true;
    const logged = [];
    api.log = (...args) => logged.push(JSON.stringify(args));
    api.__fetchMock.mockRejectedValue(new Error('offline'));
    await api.post('/api/v1/integrations/connectors/configure', { config: { api_key: 'sk_live_SECRET' } }).catch(() => null);
    expect(logged.some((line) => line.indexOf('/configure') !== -1)).toBe(true);
    expect(logged.join(' ')).not.toContain('sk_live_SECRET');
    expect(api.__fetchMock.mock.calls[0][1].body).toContain('sk_live_SECRET');
  });
});

describe('ApiClient request lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const response = (status = 200, text = '{"ok":true}') => ({
    status, ok: status >= 200 && status < 300, text: jest.fn().mockResolvedValue(text)
  });
  const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  const settle = (promise) => promise.then((value) => ({ value }), (error) => ({ error }));
  const pendingFetch = (_url, config) => new Promise((_resolve, reject) => {
    if (config.signal.aborted) { reject(abortError()); }
    else { config.signal.addEventListener('abort', () => reject(abortError()), { once: true }); }
  });

  test.each([
    ['success', (fetch) => fetch.mockResolvedValue(response()), null],
    ['empty response', (fetch) => fetch.mockResolvedValue(response(204, '')), null],
    ['network rejection', (fetch) => fetch.mockRejectedValue(new Error('offline')), 0],
    ['304 refetch success', (fetch) => fetch.mockResolvedValueOnce(response(304)).mockResolvedValueOnce(response()), null],
    ['304 refetch rejection', (fetch) => fetch.mockResolvedValueOnce(response(304)).mockRejectedValueOnce(new Error('offline')), 0],
    ['body rejection', (fetch) => fetch.mockResolvedValue({ ...response(), text: jest.fn().mockRejectedValue(new Error('body failed')) }), 0],
    ['invalid JSON', (fetch) => fetch.mockResolvedValue(response(200, 'invalid JSON')), 200],
    ['HTTP failure', (fetch) => fetch.mockResolvedValue(response(403, '{"detail":"Forbidden"}')), 403]
  ])('cleans deadline and caller listener after %s', async (_name, configure, status) => {
    const api = loadApi();
    const caller = new AbortController();
    configure(api.__fetchMock);

    const result = await settle(api.request('GET', '/test', null, { signal: caller.signal, timeout: 100 }));

    if (status === null) { expect(result.error).toBeUndefined(); }
    else { expect(result.error).toMatchObject({ status }); }
    expect(jest.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, 'abort')).toHaveLength(0);
    const internalSignal = api.__fetchMock.mock.calls[0][1].signal;
    caller.abort();
    expect(internalSignal.aborted).toBe(false);
  });

  test.each([false, true])('cleans up caller cancellation (already aborted: %s)', async (alreadyAborted) => {
    const api = loadApi();
    const caller = new AbortController();
    if (alreadyAborted) { caller.abort(); }
    api.__fetchMock.mockImplementation(pendingFetch);

    const result = settle(api.request('GET', '/test', null, { signal: caller.signal, timeout: 100 }));
    if (!alreadyAborted) { caller.abort(); }

    expect((await result).error).toMatchObject({ status: 408, message: 'Request timeout' });
    expect(api.__fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, 'abort')).toHaveLength(0);
  });

  test('a 304 refetch shares the original deadline and caller signal', async () => {
    const api = loadApi();
    const caller = new AbortController();
    let resolveFirst;
    let startSecond;
    const secondStarted = new Promise((resolve) => { startSecond = resolve; });
    api.__fetchMock.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce((...args) => { startSecond(); return pendingFetch(...args); });
    const result = settle(api.request('GET', '/test?item=1', null, { signal: caller.signal, timeout: 100 }));

    jest.advanceTimersByTime(40);
    resolveFirst(response(304));
    await secondStarted;
    expect(api.__fetchMock).toHaveBeenCalledTimes(2);
    const firstSignal = api.__fetchMock.mock.calls[0][1].signal;
    expect(api.__fetchMock.mock.calls[1][1]).toMatchObject({ signal: firstSignal, cache: 'reload' });
    expect(api.__fetchMock.mock.calls[1][0]).toContain('/test?item=1&_cache_bust=');
    jest.advanceTimersByTime(59);
    expect(firstSignal.aborted).toBe(false);
    jest.advanceTimersByTime(1);

    expect((await result).error).toMatchObject({ status: 408 });
    expect(firstSignal.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, 'abort')).toHaveLength(0);
  });

  test('deadline ends at headers while caller cancellation remains active during body reading', async () => {
    const api = loadApi();
    const caller = new AbortController();
    let textStarted;
    const reading = new Promise((resolve) => { textStarted = resolve; });
    api.__fetchMock.mockImplementation(async (_url, config) => ({
      ...response(),
      text: () => new Promise((_resolve, reject) => {
        config.signal.addEventListener('abort', () => reject(abortError()), { once: true });
        textStarted();
      })
    }));
    const result = settle(api.request('GET', '/test', null, { signal: caller.signal, timeout: 100 }));
    await reading;

    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(200);
    const internalSignal = api.__fetchMock.mock.calls[0][1].signal;
    expect(internalSignal.aborted).toBe(false);
    expect(getEventListeners(caller.signal, 'abort')).toHaveLength(1);
    caller.abort();

    expect((await result).error).toMatchObject({ status: 408 });
    expect(internalSignal.aborted).toBe(true);
    expect(getEventListeners(caller.signal, 'abort')).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('a rate-limit retry releases the first listener and remains cancellable', async () => {
    let startBackoff;
    const backoffStarted = new Promise((resolve) => { startBackoff = resolve; });
    const api = loadApi({ requestRetry: {
      MAX_ATTEMPTS: 2,
      shouldRetry: () => true,
      parseRetryDelayMs: () => 50,
      jitter: (delay) => { startBackoff(); return delay; }
    } });
    const caller = new AbortController();
    let startSecond;
    const secondStarted = new Promise((resolve) => { startSecond = resolve; });
    api.__fetchMock.mockResolvedValueOnce(response(429, '{"detail":"Too many requests"}'))
      .mockImplementationOnce((...args) => { startSecond(); return pendingFetch(...args); });
    const result = settle(api.request('GET', '/test', null, { signal: caller.signal, timeout: 100 }));
    await backoffStarted;
    expect(jest.getTimerCount()).toBe(1);
    jest.advanceTimersByTime(50);
    await secondStarted;

    expect(api.__fetchMock).toHaveBeenCalledTimes(2);
    expect(getEventListeners(caller.signal, 'abort')).toHaveLength(1);
    caller.abort();

    expect((await result).error).toMatchObject({ status: 408 });
    expect(api.__fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    expect(api.__fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
    expect(getEventListeners(caller.signal, 'abort')).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});
