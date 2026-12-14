'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadSource(fetchMock, overrides = {}) {
  const api = overrides.api || null;
  const context = {
    console,
    TextDecoder,
    AbortController: overrides.AbortController || AbortController,
    Intl,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: jest.fn((key) => key === 'token' ? 'token-1' : null)
    },
    crypto: {
      randomUUID: jest.fn(() => '11111111-1111-4111-8111-111111111111')
    },
    fetch: fetchMock,
    api,
    Lex: {}
  };
  context.window = context;
  context.globalThis = context;

  // Pages load time-utils.js before the chat stack; mirror that so
  // LanaTime-dependent paths (client_time stamping) run as they do in-app.
  const timeUtilsPath = path.join(__dirname, '../../src/js/time-utils.js');
  const domainPath = path.join(__dirname, '../../src/js/lex/chat/lex-chat.conversations-api.js');
  const sourcePath = path.join(__dirname, '../../src/js/lex/chat/lex-chat.source.js');
  vm.runInNewContext(fs.readFileSync(timeUtilsPath, 'utf8'), context, { filename: timeUtilsPath });
  context.LanaTime = context.window.LanaTime;
  vm.runInNewContext(fs.readFileSync(domainPath, 'utf8'), context, { filename: domainPath });
  vm.runInNewContext(fs.readFileSync(sourcePath, 'utf8'), context, { filename: sourcePath });
  return { context, Source: context.Lex.Chat.SSEChatSource };
}

function canonicalApi(overrides = {}) {
  return {
    baseUrl: 'http://api.test',
    _readyPromise: Promise.resolve('http://api.test'),
    token: 'token-1',
    getHeaders: jest.fn(() => ({
      'Content-Type': 'application/json',
      'Authorization': 'Bearer token-1'
    })),
    createConversation: jest.fn().mockResolvedValue({
      data: { conversationId: 'thread-1' }
    }),
    getConversationActivity: jest.fn().mockResolvedValue({
      status: 'success',
      conversation_id: 'thread-1',
      active: true,
      active_response: {
        started_at: '2026-08-03T12:00:00.000Z',
        duration_seconds: 4
      }
    }),
    stopConversationActivity: jest.fn().mockResolvedValue({ stopped: true }),
    getConversationGeneration: jest.fn().mockResolvedValue({
      active: true,
      thread_id: 'thread-1',
      generation_id: 'generation-1',
      client_id: 'client-1'
    }),
    stopConversationGeneration: jest.fn().mockResolvedValue({ success: true }),
    ...overrides
  };
}

function responseFromChunks(chunks, status = 200) {
  const encoded = chunks.map((chunk) => new TextEncoder().encode(chunk));
  let index = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: jest.fn(() => 'request-1') },
    body: {
      getReader() {
        return {
          async read() {
            if (index >= encoded.length) return { done: true };
            return { done: false, value: encoded[index++] };
          }
        };
      }
    },
    async json() {
      return { error: { code: 'VALIDATION_ERROR', field: 'message' }, request_id: 'request-1' };
    }
  };
}

describe('SSEChatSource contract', () => {
  test('runtime interactions preserve their binding and replies send structured context', async () => {
    const interaction = { id: 'int-1', task_id: 'task-1', kind: 'approval', status: 'pending',
      prompt: 'Delete the selected task?', approval: { action: { capability: 'delete_task', arguments: { task_id: 'record-1' } } } };
    const fetchMock = jest.fn().mockResolvedValue(responseFromChunks([
      `event: interaction_required\ndata: ${JSON.stringify({ interaction })}\n\n`,
      'event: done\ndata: {"message_id":"saved-1"}\n\n'
    ]));
    const { Source } = loadSource(fetchMock, { api: canonicalApi() });
    const source = new Source();
    await source.connect('thread-1');
    const reply = { interaction_id: 'int-1', value: { decision: 'reject' } };
    const events = [];
    for await (const event of source.send('Decline', { runtimeReply: reply, runtimeTaskId: 'task-1' })) events.push(event);
    expect(events).toContainEqual({ type: 'interaction_required', interaction });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.context).toEqual({ task_id: 'task-1', reply });
  });

  test('a dynamic_card frame reaches the chat as a card, and the live interaction read returns the pending one', async () => {
    const card = { card_type: 'connector_setup', connector_type: 'stripe', connector_name: 'Stripe', scope: 'org' };
    const interaction = { id: 'int-1', kind: 'wizard', task_id: 'task-1', status: 'pending' };
    const api = canonicalApi({ get: jest.fn().mockResolvedValue({ status: 'success', interaction }) });
    const { Source } = loadSource(jest.fn(), { api });
    const source = new Source({ api });
    expect(source._mapEvent('dynamic_card', { card })).toEqual({ type: 'dynamic_card', card });
    expect(source._mapEvent('dynamic_card', {})).toBeNull();
    expect(await source.loadPendingInteraction('thread-1')).toEqual(interaction);
    expect(api.get).toHaveBeenCalledWith('/api/v1/conversations/thread-1/runtime-interaction');
    api.get.mockRejectedValueOnce(new Error('offline'));
    expect(await source.loadPendingInteraction('thread-1')).toBeUndefined();
  });

  test('live and history adapters preserve exact display labels separately from document routing', async () => {
    const citations = [{ document_id: 'doc-original', filename: 'E2E-_.pdf',
      display_filename: 'E2E (देवनागरी) [2026].pdf', source_type: 'document' }];
    const api = canonicalApi({ get: jest.fn().mockResolvedValue({
      messages: [{ id: 'answer-1', role: 'assistant', content: 'Answer.', metadata: { citations } }],
      pagination: { hasMore: false }
    }) });
    const { Source } = loadSource(jest.fn(), { api });
    const source = new Source({ api });
    await source.connect('thread-1');
    expect(source._mapEvent('citations', { citations }).citations).toEqual(citations);
    const history = await source.loadHistory(1, 20);
    expect(history.messages[0].citations).toEqual(citations);
    expect(citations[0].filename).toBe('E2E-_.pdf');
    expect(citations[0].document_id).toBe('doc-original');
  });

  // chat-workspace 13.1 (2026-12-13): the server sends one source row per
  // document beside the per-statement citations, live and on the saved turn.
  test('live and history adapters carry the server source list beside the citations', async () => {
    const citations = [{ document_id: 'doc-1', filename: 'A.pdf', chunk_index: 0 }, { document_id: 'doc-1', filename: 'A.pdf', chunk_index: 1 }];
    const sources = [{ source_type: 'document', document_id: 'doc-1', filename: 'A.pdf', citation_index: 0, citation_indexes: [0, 1] }];
    const api = canonicalApi({ get: jest.fn().mockResolvedValue({
      messages: [{ id: 'answer-1', role: 'assistant', content: 'Answer.', metadata: { citations, sources } }],
      pagination: { hasMore: false }
    }) });
    const { Source } = loadSource(jest.fn(), { api });
    const source = new Source({ api });
    await source.connect('thread-1');
    expect(source._mapEvent('citations', { citations, sources })).toEqual({ type: 'citations', citations, sources });
    const history = await source.loadHistory(1, 20);
    expect(history.messages[0].sources).toEqual(sources);
  });

  test('maps the side panel frames: paired tool calls, entity changes and the whole context snapshot', () => {
    const { Source } = loadSource(jest.fn(), { api: canonicalApi() });
    const source = new Source();
    // Frames as agent-runtime events.port.js and chat-harness.js send them.
    expect(source._mapEvent('tool_start', { tool_name: 'create_matter_task', tool_label: 'Create a task on a matter',
      params: {}, call_id: 'call_7', iteration: 2, started_at: '2026-10-30T10:05:00.000Z' })).toEqual(expect.objectContaining({
      type: 'tool_start', toolName: 'create_matter_task', label: 'Create a task on a matter',
      callId: 'call_7', iteration: 2, startedAt: '2026-10-30T10:05:00.000Z'
    }));
    expect(source._mapEvent('tool_end', { tool_name: 'create_matter_task', tool_label: 'Create a task on a matter',
      success: false, summary: 'Denied.', call_id: 'call_7', iteration: 2, started_at: '2026-10-30T10:05:00.000Z',
      duration_ms: 412 })).toEqual(expect.objectContaining({
      type: 'tool_end', success: false, summary: 'Denied.', callId: 'call_7', durationMs: 412, iteration: 2
    }));
    expect(source._mapEvent('entity_change', { type: 'entity_change', operation: 'created', entity_type: 'task',
      entity_id: 't1', label: 'File the answer', view_url: '/matters/MATT-00039/tasks/t1', matter_id: 'MATT-00039' })).toEqual({
      type: 'entity_change', operation: 'created', entityType: 'task', entityId: 't1', label: 'File the answer',
      viewUrl: '/matters/MATT-00039/tasks/t1', matterId: 'MATT-00039'
    });
    const usage = { type: 'context_usage', percent_used: 18.4, tokens_used: 6031, tokens_available: 32768,
      usable_tokens: 30617, percent_until_compact: 75, basis: 'engine', breakdown: { system: 3900, rag: 1711 } };
    expect(source._mapEvent('context_usage', usage)).toEqual({
      type: 'context_usage', percentUsed: 18.4, tokensUsed: 6031, percentUntilCompact: 75, usage
    });
    // Older streams without the new fields still map.
    expect(source._mapEvent('tool_start', { tool_name: 'search' })).toEqual(expect.objectContaining({ callId: null, iteration: null, startedAt: null }));
  });

  test('phase 10: an answer from the offline copy carries its as-of time on the label event and on done', () => {
    const { Source } = loadSource(jest.fn(), { api: canonicalApi() });
    const source = new Source();
    expect(source._mapEvent('offline_copy', { as_of: '2026-11-02T20:04:00.000Z', source: 'offline_copy' })).toEqual({ type: 'offline_copy', asOf: '2026-11-02T20:04:00.000Z' });
    expect(source._mapEvent('done', { message_id: 'm1', thread_id: 't1', offline_copy: { as_of: '2026-11-02T20:04:00.000Z', queued: true } })).toEqual(expect.objectContaining({ type: 'done', messageId: 'm1', offlineAsOf: '2026-11-02T20:04:00.000Z' }));
    // Control: an online answer has no offline label.
    expect(source._mapEvent('done', { message_id: 'm2', thread_id: 't1' }).offlineAsOf).toBeNull();
  });

  test('creates a canonical conversation before first-message streaming', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(responseFromChunks([
        'event: connected\ndata: {"thread_id":"thread-1","generation_id":"generation-1"}\n\n',
        'event: done\ndata: {"thread_id":"thread-1","generation_id":"generation-1","message_id":"assistant-1"}\n\n'
      ]))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });

    const events = [];
    for await (const event of source.send('hello', {
      title: 'LANA Chat',
      matterId: 'matter-1',
      pageScope: 'dashboard',
      contextType: 'full_chat'
    })) events.push(event);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(api.createConversation).toHaveBeenCalledWith({
      title: 'LANA Chat',
      thread_type: 'ad_hoc',
      context_type: 'full_chat',
      matter_id: 'matter-1',
      page_scope: 'dashboard'
    });
    expect(body).toEqual(expect.objectContaining({
      message: 'hello',
      client_request_id: '11111111-1111-4111-8111-111111111111',
      conversation_id: 'thread-1',
      matter_id: 'matter-1',
      context_type: 'full_chat'
    }));
    expect(events).toEqual([
      expect.objectContaining({ type: 'connected', threadId: 'thread-1', generationId: 'generation-1' }),
      expect.objectContaining({ type: 'done', messageId: 'assistant-1', generationId: 'generation-1' })
    ]);

    await source.stop();
    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/api/v1/conversations/thread-1/messages/stream');
    expect(api.stopConversationActivity).toHaveBeenCalledWith('thread-1');
    expect(api.stopConversationGeneration).not.toHaveBeenCalled();
  });

  test('streams into an existing conversation through the canonical conversation route', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(responseFromChunks([
        'event: done\ndata: {"thread_id":"thread-1","generation_id":"generation-1","message_id":"assistant-1"}\n\n'
      ]))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });
    await source.connect('thread-1');

    const events = [];
    for await (const event of source.send('hello again')) events.push(event);

    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/api/v1/conversations/thread-1/messages/stream');
    expect(events).toEqual([
      expect.objectContaining({ type: 'done', messageId: 'assistant-1', generationId: 'generation-1' })
    ]);

    await source.stop();
    expect(api.stopConversationActivity).toHaveBeenCalledWith('thread-1');
    expect(api.stopConversationGeneration).not.toHaveBeenCalled();
  });

  test('retries a failed generation without posting the user message again', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(responseFromChunks([
      'event: connected\ndata: {"thread_id":"thread-1","generation_id":"generation-retry","user_message_id":"user-message-1","retry_of_generation_id":"generation-failed"}\n\n',
      'event: done\ndata: {"thread_id":"thread-1","generation_id":"generation-retry","user_message_id":"user-message-1","message_id":"assistant-retry"}\n\n'
    ]));
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });
    await source.connect('thread-1');

    const events = [];
    for await (const event of source.send('original prompt', {
      retryGenerationId: 'generation-failed'
    })) events.push(event);

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://api.test/api/v1/conversations/thread-1/generations/generation-failed/retry'
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      client_request_id: '11111111-1111-4111-8111-111111111111'
    });
    expect(fetchMock.mock.calls[0][1].body).not.toContain('original prompt');
    expect(events).toEqual([
      expect.objectContaining({
        type: 'connected',
        generationId: 'generation-retry',
        userMessageId: 'user-message-1',
        retryOfGenerationId: 'generation-failed'
      }),
      expect.objectContaining({
        type: 'done',
        messageId: 'assistant-retry',
        userMessageId: 'user-message-1'
      })
    ]);
  });

  test('normalizes an idempotent retry receipt without opening another stream', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: jest.fn(() => 'application/json; charset=utf-8') },
      json: jest.fn().mockResolvedValue({
        status: 'IDEMPOTENT_GENERATION',
        generation_id: 'generation-existing',
        generation_status: 'completed',
        user_message_id: 'user-message-1',
        message_id: 'assistant-1',
        content_persisted: true
      })
    });
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });
    await source.connect('thread-1');

    const events = [];
    for await (const event of source.send('original prompt', {
      retryGenerationId: 'generation-failed',
      clientRequestId: '11111111-1111-4111-8111-111111111111'
    })) events.push(event);

    expect(events).toEqual([expect.objectContaining({
      type: 'retry_receipt',
      terminal: true,
      generationId: 'generation-existing',
      userMessageId: 'user-message-1',
      messageId: 'assistant-1',
      generationStatus: 'completed',
      contentPersisted: true
    })]);
  });

  test('resetConversation makes the next send allocate a fresh canonical conversation', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(responseFromChunks([
      'event: done\ndata: {"thread_id":"thread-new","generation_id":"generation-new","message_id":"assistant-new"}\n\n'
    ]));
    const api = canonicalApi({
      createConversation: jest.fn().mockResolvedValue({
        data: { conversationId: 'thread-new' }
      })
    });
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });
    await source.connect('thread-old');

    source.resetConversation();
    const events = [];
    for await (const event of source.send('start fresh', {
      title: 'Document Chat',
      contextType: 'document_chat'
    })) events.push(event);

    expect(api.createConversation).toHaveBeenCalledWith({
      title: 'Document Chat',
      thread_type: 'ad_hoc',
      context_type: 'document_chat'
    });
    expect(fetchMock.mock.calls[0][0])
      .toBe('http://api.test/api/v1/conversations/thread-new/messages/stream');
    expect(events).toEqual([
      expect.objectContaining({ type: 'done', messageId: 'assistant-new' })
    ]);
  });

  test('parses fragmented frames and final frame without trailing blank line', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(responseFromChunks([
      'event: content\ndata: {"content":"hel',
      'lo"}\n\n',
      'event: error\ndata: {"reason_code":"INTERNAL_ERROR","generation_id":"generation-1"}'
    ]));
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });

    const events = [];
    for await (const event of source.send('hello')) events.push(event);

    expect(events).toEqual([
      { type: 'content', text: 'hello' },
      expect.objectContaining({ type: 'error', code: 'INTERNAL_ERROR', generationId: 'generation-1' })
    ]);
  });

  test('cancels and completes immediately after a terminal SSE error', async () => {
    const encoded = new TextEncoder().encode(
      'event: error\ndata: {"reason_code":"LLM_MODEL_UNAVAILABLE","generation_id":"generation-1","provider_status_code":503,"retryable":true,"retry_after_seconds":30}\n\n'
    );
    const neverFinishes = new Promise(() => {});
    const reader = {
      read: jest.fn()
        .mockResolvedValueOnce({ done: false, value: encoded })
        .mockImplementation(() => neverFinishes),
      cancel: jest.fn().mockResolvedValue(undefined)
    };
    const response = {
      ok: true,
      status: 200,
      headers: { get: jest.fn(() => 'text/event-stream') },
      body: { getReader: () => reader }
    };
    const fetchMock = jest.fn().mockResolvedValue(response);
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });
    const stream = source.send('hello');

    await expect(stream.next()).resolves.toEqual({
      done: false,
      value: expect.objectContaining({
        type: 'error',
        code: 'LLM_MODEL_UNAVAILABLE',
        generationId: 'generation-1',
        status: 503,
        details: { retryable: true, retryAfterSeconds: 30 },
        terminal: true
      })
    });
    await expect(stream.next()).resolves.toEqual({ done: true, value: undefined });

    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.read).toHaveBeenCalledTimes(1);
    expect(source.generating).toBe(false);
  });

  test('normalizes a fetch failure as terminal and safely retryable before admission', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });

    const events = [];
    for await (const event of source.send('hello')) events.push(event);

    expect(events).toEqual([
      expect.objectContaining({
        type: 'error',
        error: 'Failed to fetch',
        details: { retryable: true },
        safeFreshRetry: true,
        terminal: true
      })
    ]);
    expect(source.generating).toBe(false);
  });

  test('normalizes an uncertainty question into typed data, not prose', async () => {
    // LANA has gone as far as she honestly can and stopped to ask. The answer
    // space has to survive the wire intact, because the whole point of the
    // backend contract is that replying takes one tap rather than the user
    // retyping an exact stored name they have no way to know.
    const fetchMock = jest.fn().mockResolvedValueOnce(responseFromChunks([
      'event: uncertainty\ndata: {"uncertainty_kind":"ambiguous_target","prompt":"Did you mean Automatic Document Summarization?","candidates":[{"id":"e078331c","label":"Automatic Document Summarization"}],"looked_for":"run the document summary automation","resolves_by":"confirmation"}\n\n',
      'event: done\ndata: {"thread_id":"thread-1","generation_id":"generation-1","message_id":"assistant-1"}\n\n'
    ]));
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });

    const events = [];
    for await (const event of source.send('run the document summary automation')) events.push(event);

    expect(events[0]).toEqual(expect.objectContaining({
      type: 'uncertainty',
      uncertaintyKind: 'ambiguous_target',
      prompt: 'Did you mean Automatic Document Summarization?',
      lookedFor: 'run the document summary automation',
      resolvesBy: 'confirmation'
    }));
    // The candidates are the answer space. Losing them turns a one-tap
    // question back into prose the user has to answer by typing.
    expect(events[0].candidates).toEqual([
      { id: 'e078331c', label: 'Automatic Document Summarization' }
    ]);
  });

  // 2026-12-02: a runtime question resumed by its reply (which open task a
  // change means) carries its interaction and becomes an interaction card,
  // answered by choice id on the pending task.
  test('an uncertainty that carries its runtime interaction becomes interaction_required', async () => {
    const interaction = { id: 'int-q', task_id: 'task-1', kind: 'question', status: 'pending', prompt: 'Which task do you mean?',
      choices: [{ id: 't1', label: 'Draft initial funding instructions document' }, { id: 'none', label: 'None of these' }] };
    const fetchMock = jest.fn().mockResolvedValueOnce(responseFromChunks([
      `event: uncertainty\ndata: ${JSON.stringify({ uncertainty_kind: 'choice', prompt: interaction.prompt, candidates: interaction.choices.map(c => ({ id: c.id, label: c.label })), resolves_by: 'choice', interaction_id: 'int-q', interaction })}\n\n`,
      'event: done\ndata: {"thread_id":"thread-1","generation_id":"generation-1","message_id":"assistant-1"}\n\n'
    ]));
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });
    const events = [];
    for await (const event of source.send('Give Riley the funding instructions task')) events.push(event);
    expect(events[0]).toEqual({ type: 'interaction_required', interaction });
  });

  test('an uncertainty with no candidates still carries its prompt', async () => {
    // Control arm. "Open the contract and highlight the clause" has no
    // candidate list and is the most useful ask in the design, so a mapping
    // that required candidates would silently drop it.
    const fetchMock = jest.fn().mockResolvedValueOnce(responseFromChunks([
      'event: uncertainty\ndata: {"uncertainty_kind":"evidence_not_located","prompt":"Open the contract and highlight the indemnity clause.","resolves_by":"gesture"}\n\n',
      'event: done\ndata: {"thread_id":"thread-1","generation_id":"generation-1","message_id":"assistant-1"}\n\n'
    ]));
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });

    const events = [];
    for await (const event of source.send('where is the indemnity clause')) events.push(event);

    expect(events[0]).toEqual(expect.objectContaining({
      type: 'uncertainty',
      uncertaintyKind: 'evidence_not_located',
      resolvesBy: 'gesture'
    }));
    expect(events[0].candidates).toEqual([]);
  });

  test('normalizes unified context and retrieval progress events', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(responseFromChunks([
      'event: tool_progress\ndata: {"tool_name":"attachment_rag","message":"Searching the attached document embeddings for relevant evidence...","scan_type":"embedding","file_count":2,"chunks_found":4}\n\n',
      'event: rag_complete\ndata: {"chunks_found":4,"documents_searched":2,"rag_time_ms":175}\n\n',
      'event: conversation_compaction\ndata: {"status":"applied","reason":"token_budget","before_tokens":42000,"after_tokens":18000,"budget_tokens":24000,"before_message_count":42,"after_message_count":16,"dropped_message_count":26,"has_rolling_summary":true,"has_structured_state":true,"history_strategy":"compact"}\n\n',
      'event: done\ndata: {"thread_id":"thread-1","generation_id":"generation-1","message_id":"assistant-1"}\n\n'
    ]));
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });

    const events = [];
    for await (const event of source.send('summarize the attachment')) events.push(event);

    expect(events).toEqual([
      expect.objectContaining({
        type: 'tool_progress',
        tool: 'attachment_rag',
        toolName: 'attachment_rag',
        message: 'Searching the attached document embeddings for relevant evidence...',
        scanType: 'embedding',
        fileCount: 2,
        chunksFound: 4
      }),
      expect.objectContaining({
        type: 'rag_complete',
        chunksFound: 4,
        documentsSearched: 2,
        ragTimeMs: 175
      }),
      expect.objectContaining({
        type: 'conversation_compaction',
        status: 'applied',
        reason: 'token_budget',
        beforeTokens: 42000,
        afterTokens: 18000,
        budgetTokens: 24000,
        beforeMessageCount: 42,
        afterMessageCount: 16,
        droppedMessageCount: 26,
        hasRollingSummary: true,
        hasStructuredState: true,
        historyStrategy: 'compact'
      }),
      expect.objectContaining({ type: 'done', messageId: 'assistant-1', generationId: 'generation-1' })
    ]);
  });

  test('reports a terminal error when canonical conversation creation is unavailable', async () => {
    const fetchMock = jest.fn();
    const { Source } = loadSource(fetchMock);
    const source = new Source({ endpoint: 'http://api.test' });

    const events = [];
    for await (const event of source.send('hello')) events.push(event);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(events).toEqual([
      expect.objectContaining({
        type: 'error',
        error: 'Core API client not available'
      })
    ]);
  });

  test('rejects over-limit messages before network transport', async () => {
    const fetchMock = jest.fn();
    const { Source } = loadSource(fetchMock);
    const source = new Source({ endpoint: 'http://api.test' });

    const events = [];
    for await (const event of source.send('a'.repeat(2001))) events.push(event);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(events).toEqual([
      expect.objectContaining({ type: 'error', code: 'VALIDATION_ERROR', field: 'message' })
    ]);
  });

  test('rehydrates artifacts from current and legacy message metadata', async () => {
    const fetchMock = jest.fn();
    const legacyArtifact = { artifact_id: 'artifact-legacy', artifact_name: 'Legacy draft' };
    const currentArtifact = { artifact_id: 'artifact-current', artifact_name: 'Current draft' };
    const api = canonicalApi({
      get: jest.fn().mockResolvedValue({
        messages: [
          {
            id: 'assistant-2',
            role: 'assistant',
            content: 'newer',
            created_at: '2026-08-03T12:02:00.000Z',
            metadata: { artifacts: [currentArtifact] }
          },
          {
            id: 'assistant-1',
            role: 'assistant',
            content: 'older',
            created_at: '2026-08-03T12:01:00.000Z',
            metadata: { agentic_artifacts: [legacyArtifact] }
          }
        ],
        pagination: { hasMore: false }
      })
    });
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });
    await source.connect('thread-1');

    const history = await source.loadHistory(1, 20);

    expect(api.get).toHaveBeenCalledWith('/api/v1/conversations/thread-1/messages?page=1&limit=20&order=desc');
    expect(history.messages.map((m) => m.artifacts)).toEqual([[legacyArtifact], [currentArtifact]]);
  });

  test('checks active response by conversation without requiring generation identifiers', async () => {
    const fetchMock = jest.fn();
    const api = canonicalApi();
    const { Source } = loadSource(fetchMock, { api });
    const source = new Source({ api });

    const status = await source.checkActiveGeneration('thread-1');
    expect(status).toEqual(expect.objectContaining({
      active: true,
      generationId: null,
      sessionId: null,
      startedAt: '2026-08-03T12:00:00.000Z',
      durationSeconds: 4
    }));
    expect(api.getConversationActivity).toHaveBeenCalledWith('thread-1');
    expect(api.getConversationGeneration).not.toHaveBeenCalled();

    await source.stop();
    expect(api.stopConversationActivity).toHaveBeenCalledWith('thread-1');
    expect(api.stopConversationGeneration).not.toHaveBeenCalled();
  });

  test('posts exact-generation stop before aborting an in-flight stream', async () => {
    const sequence = [];
    class TrackedAbortController {
      constructor() {
        this.signal = { aborted: false };
      }
      abort() {
        sequence.push('abort');
        this.signal.aborted = true;
      }
    }
    const streamResponse = responseFromChunks([
      'event: connected\ndata: {"thread_id":"thread-1","generation_id":"generation-1"}\n\n',
      'event: content\ndata: {"content":"still running"}\n\n'
    ]);
    const fetchMock = jest.fn(async () => streamResponse);
    const api = canonicalApi({
      stopConversationActivity: jest.fn(async () => {
        sequence.push('stop-post');
        return { stopped: true };
      })
    });
    const { Source } = loadSource(fetchMock, { AbortController: TrackedAbortController, api });
    const source = new Source({ api });

    const iterator = source.send('hello');
    await expect(iterator.next()).resolves.toEqual(expect.objectContaining({
      value: expect.objectContaining({ type: 'connected', generationId: 'generation-1' }),
      done: false
    }));

    await source.stop();

    expect(api.stopConversationActivity).toHaveBeenCalledWith('thread-1');
    expect(api.stopConversationGeneration).not.toHaveBeenCalled();
    expect(sequence).toEqual(['stop-post', 'abort']);
  });
});


describe('chat view detachment versus explicit Stop', () => {
  test('unavailable activity status does not claim generation has ended', async () => {
    const api = canonicalApi({ getConversationActivity: jest.fn().mockRejectedValue(new Error('offline')) });
    const { Source } = loadSource(jest.fn(), { api });
    const source = new Source({ api });
    expect(await source.checkActiveGeneration('thread-1')).toBeNull();
  });
  test('disconnect releases only the local stream', () => {
    const api = canonicalApi();
    const { Source } = loadSource(jest.fn(), { api });
    const source = new Source({ api });
    source._conversationId = 'thread-1';
    const controller = new AbortController();
    source._abortController = controller;
    source.disconnect();
    expect(controller.signal.aborted).toBe(true);
    expect(api.stopConversationActivity).not.toHaveBeenCalled();
  });
  test('explicit Stop requests server cancellation', async () => {
    const api = canonicalApi();
    const { Source } = loadSource(jest.fn(), { api });
    const source = new Source({ api });
    source._conversationId = 'thread-1';
    const controller = new AbortController();
    source._abortController = controller;
    await source.stop();
    expect(api.stopConversationActivity).toHaveBeenCalledWith('thread-1');
    expect(controller.signal.aborted).toBe(true);
  });
  test('failed Stop keeps the stream available instead of claiming success', async () => {
    const api = canonicalApi({ stopConversationActivity: jest.fn().mockRejectedValue(new Error('offline')) });
    const { Source } = loadSource(jest.fn(), { api });
    const source = new Source({ api });
    source._conversationId = 'thread-1';
    const controller = new AbortController();
    source._abortController = controller;
    expect(await source.stop()).toMatchObject({ success: false });
    expect(controller.signal.aborted).toBe(false);
  });
});


test('continuation offers survive live and history adapters and the bound resume context reaches transport', async () => {
  const continuation = { schema_version: 'lana_chat_continuation.v1', can_continue: true,
    status: 'incomplete', continuation_id: 'cont_saved', next_turn: { suggested_message: 'continue' } };
  const fetchMock = jest.fn().mockResolvedValue(responseFromChunks([
    'event: done\ndata: ' + JSON.stringify({ message_id: 'answer-2', continuation }) + '\n\n'
  ]));
  const api = canonicalApi({ get: jest.fn().mockResolvedValue({ messages: [
    { id: 'answer-1', role: 'assistant', content: 'Partial.', metadata: { continuation } }
  ] }) });
  const { Source } = loadSource(fetchMock, { api }); const source = new Source({ api });
  await source.connect('thread-1');
  expect((await source.loadHistory(1, 20)).messages[0].metadata.continuation).toEqual(continuation);
  const reply = { interaction_id: 'interaction-1', value: { decision: 'approve' } };
  const events = [];
  for await (const event of source.send('continue', { continuation: { resume: true, continuation_id: 'cont_saved', ignored: 'drop' },
    runtimeTaskId: 'task-1', runtimeReply: reply })) events.push(event);
  expect(events).toContainEqual(expect.objectContaining({ type: 'done', continuation }));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).context).toEqual({ task_id: 'task-1', reply,
    continuation: { resume: true, continuation_id: 'cont_saved' } });
});
