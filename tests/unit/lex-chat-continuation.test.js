'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const descriptor = () => ({ schema_version: 'lana_chat_continuation.v1', can_continue: true,
  status: 'incomplete', continuation_id: 'cont_saved', next_turn: { suggested_message: 'continue' } });
const binding = () => ({ conversationId: 'conversation-1', messageId: 'answer-1', continuationId: 'cont_saved' });
const openDoms = [];
afterEach(() => { for (const dom of openDoms.splice(0)) dom.window.close(); });

function setup() {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  openDoms.push(dom);
  const w = dom.window;
  class LexElement extends w.HTMLElement {
    constructor() {
      super(); this._props = {};
      for (const [key, spec] of Object.entries(this.constructor.properties || {})) {
        this._props[key] = Array.isArray(spec.default) ? [] : spec.default;
        Object.defineProperty(this, key, { get: () => this._props[key], set: value => { this._props[key] = value; } });
      }
    }
    emit(type, detail) { this.dispatchEvent(new w.CustomEvent(type, { bubbles: true, detail })); }
    delegate(type, selector, handler) { this.addEventListener(type, event => { const target = event.target.closest(selector); if (target) handler(event, target); }); }
    listen(target, type, handler) { target?.addEventListener(type, handler); }
  }
  w.LanaTime = { nowIso: () => '2026-11-20T12:00:00Z' };
  w.Lex = { LexElement, Chat: {}, ChatFormat: { format: x => String(x), escapeHtml: x => String(x) },
    Utils: { millisecondsSince: () => 1, startOfLocalDay: () => new Date('2026-11-20T00:00:00Z'),
      addDays: (date, days) => new Date(date.getTime() + days * 86400000), daysBetweenLocal: () => 0 } };
  for (const file of ['lex-chat.message.js', 'lex-chat.js']) w.eval(fs.readFileSync(path.join(__dirname, '../../src/js/lex/chat', file), 'utf8'));
  w.customElements.define('test-chat-message', w.Lex.Chat.LexChatMessage);
  w.customElements.define('test-chat', w.Lex.Chat.LexChat);
  const chat = new w.Lex.Chat.LexChat();
  chat.conversationId = 'conversation-1';
  const messages = [];
  const add = (role, content, meta = {}) => {
    const message = new w.Lex.Chat.LexChatMessage(); message.role = role; message.content = content;
    message.messageId = meta.messageId || null; message.innerHTML = message.render(); message.updated();
    chat.appendChild(message); messages.push(message); return message;
  };
  chat._threadEl = {
    addMessage: add, addSystemMessage: (content, meta) => add('system', content, meta), getLastTurnMessage: () => messages.slice().reverse().find(m => m.role === 'user' || m.role === 'assistant') || null, getLastAssistantMessage: () => messages.slice().reverse().find(m => m.role === 'assistant') || null,
    finalizeLastMessage: meta => { const m = chat._threadEl.getLastAssistantMessage(); if (m && meta?.messageId) m.messageId = meta.messageId; },
    startAssistantMessage: () => add('assistant', ''), updateLastAssistantMessage: jest.fn(),
    clear: () => { messages.splice(0); chat.replaceChildren(); }, scrollToBottom: jest.fn(), showWelcome: jest.fn()
  };
  chat._source = { connected: true, connect: jest.fn(), loadState: jest.fn(),
    loadHistory: jest.fn().mockResolvedValue({ messages: [] }), checkActiveGeneration: jest.fn().mockResolvedValue({ active: false }),
    send: jest.fn(async function* () { yield { type: 'content', content: 'Next answer.' }; yield { type: 'done', messageId: 'answer-next' }; }) };
  for (const name of ['_resetContextMeter', '_updateDocumentState', '_processMessageMentions', '_showPendingGenerationRecovery', '_watchActiveRetryReceipt']) chat[name] = jest.fn();
  chat._bindChildEvents();
  const message = add('assistant', 'Partial answer.', { messageId: 'answer-1' });
  const done = value => chat._handleEvent({ type: 'done', messageId: 'answer-1', continuation: value }, true);
  return { dom, w, chat, message, messages, add, done };
}

function click(w, button) { button.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); }

test('server offer renders a Lex Continue action and sends its bound request only once', () => {
  const { w, chat, message, done } = setup();
  chat.send = jest.fn().mockResolvedValue(true);
  done(descriptor());
  const button = message.querySelector('lex-btn[data-chat-continue]');
  expect(button).not.toBeNull(); expect(button.textContent).toBe('Continue');
  expect(button.getAttribute('variant')).toBe('secondary');
  click(w, button); click(w, button);
  chat.dispatchEvent(new w.CustomEvent('lex-chat-continue', { detail: binding() }));
  expect(chat.send).toHaveBeenCalledTimes(1);
  expect(chat.send).toHaveBeenCalledWith('continue', { continuation: { resume: true, continuation_id: 'cont_saved' } });
  expect(message.querySelector('[data-chat-continue]').hasAttribute('disabled')).toBe(true);
});

test('Continue sends only the bound action and preserves the unsent composer and pending documents', async () => {
  const { chat, done } = setup();
  chat.matterId = 'matter-current';
  chat._composerEl = { clear: jest.fn(), hideSuggestions: jest.fn(), setGenerating: jest.fn(), focus: jest.fn() };
  done(descriptor());
  chat._pendingDocumentAdds = [{ id: 'new-unsent-doc', name: 'Later.pdf' }];
  chat.addDocument = jest.fn();
  await chat.continueLatest(binding());
  expect(chat._source.send).toHaveBeenCalledTimes(1);
  const [content, options] = chat._source.send.mock.calls[0];
  expect(content).toBe('continue');
  expect(options).toMatchObject({ continuation: { resume: true, continuation_id: 'cont_saved' }, matterId: 'matter-current' });
  expect(options).not.toHaveProperty('attachments');
  expect(chat._composerEl.clear).not.toHaveBeenCalled();
  expect(chat._pendingDocumentAdds).toEqual([{ id: 'new-unsent-doc', name: 'Later.pdf' }]);
  expect(chat.addDocument).not.toHaveBeenCalled();
});

test('bound Continue options exclude another task reply, attachments and a changed surface', () => {
  const { chat } = setup();
  chat.matterId = 'matter-current';
  const options = chat._buildInitialSendOptions({ continuation: { resume: true, continuation_id: 'cont_saved' },
    attachments: { files: [{ file_id: 'other-doc' }], module_context: { type: 'report' } },
    runtimeTaskId: 'old-task', runtimeReply: { approved: true } });
  expect(options).toEqual({ matterId: 'matter-current', continuation: { resume: true, continuation_id: 'cont_saved' }, contextType: chat.contextType });
});

test('only a complete recognized server descriptor can offer Continue', () => {
  const { message, done } = setup();
  for (const value of [null, {}, { ...descriptor(), schema_version: 'other' },
    { ...descriptor(), can_continue: false }, { ...descriptor(), status: 'complete' },
    { ...descriptor(), continuation_id: '' }, { ...descriptor(), next_turn: {} }]) {
    done(value); expect(message.querySelector('[data-chat-continue]')).toBeNull();
  }
  done(descriptor()); expect(message.querySelector('[data-chat-continue]')).not.toBeNull();
});

test('stale conversation, message or continuation bindings cannot send', () => {
  const { w, chat, done } = setup(); chat.send = jest.fn().mockResolvedValue(true); done(descriptor());
  expect(chat.querySelector('[data-chat-continue]')).not.toBeNull();
  for (const detail of [{ ...binding(), conversationId: 'other' }, { ...binding(), messageId: 'old' },
    { ...binding(), continuationId: 'old' }, {}]) chat.dispatchEvent(new w.CustomEvent('lex-chat-continue', { detail }));
  expect(chat.send).not.toHaveBeenCalled();
  chat.conversationId = 'different';
  chat.dispatchEvent(new w.CustomEvent('lex-chat-continue', { detail: binding() }));
  expect(chat.send).not.toHaveBeenCalled();
});

test('a newer assistant or ordinary user send invalidates an older continuation', async () => {
  const { w, chat, message, add, done } = setup(); done(descriptor());
  expect(message.querySelector('[data-chat-continue]')).not.toBeNull();
  add('assistant', 'Newer answer.', { messageId: 'answer-newer' });
  chat.dispatchEvent(new w.CustomEvent('lex-chat-continue', { detail: binding() }));
  expect(chat._source.send).not.toHaveBeenCalled();
  await chat.send('A different question.');
  expect(message.querySelector('[data-chat-continue]')).toBeNull();
  expect(chat._source.send).toHaveBeenCalledTimes(1);
  expect(chat._source.send.mock.calls[0][1]).not.toHaveProperty('continuation');
});

test('history restores only the latest assistant offer after confirming no active generation', async () => {
  const { chat, messages } = setup();
  const old = { id: 'old', role: 'assistant', content: 'Old.', metadata: { continuation: descriptor() } };
  const current = { id: 'answer-1', role: 'assistant', content: 'Partial.', metadata: { continuation: descriptor() } };
  chat._source.loadHistory.mockResolvedValue({ messages: [old, current] });
  await chat.loadConversation('conversation-1');
  expect(messages[0].querySelector('[data-chat-continue]')).toBeNull();
  expect(messages[1].querySelector('[data-chat-continue]')).not.toBeNull();
  chat._source.loadHistory.mockResolvedValue({ messages: [current, { id: 'user-next', role: 'user', content: 'New request.' }] });
  await chat.loadConversation('conversation-1');
  expect(chat.querySelector('[data-chat-continue]')).toBeNull();
  chat._source.loadHistory.mockResolvedValue({ messages: [current] });
  chat._source.checkActiveGeneration.mockResolvedValue({ active: true, generationId: 'running' });
  await chat.loadConversation('conversation-1');
  expect(chat.querySelector('[data-chat-continue]')).toBeNull();
});

test('history shows a failed turn\'s server note as a status line, not an answer', async () => {
  const { chat, messages } = setup();
  const answer = { id: 'answer-1', role: 'assistant', content: 'Partial.', metadata: { continuation: descriptor() } };
  const asked = { id: 'user-2', role: 'user', content: 'Next question.' };
  const note = { id: 'note-2', role: 'assistant', content: 'You stopped this answer.',
    metadata: { host_notice: true, delivery: { status: 'cancelled', reason: 'REQUEST_ABORTED' } } };
  chat._source.loadHistory.mockResolvedValue({ messages: [answer, asked, note] });
  await chat.loadConversation('conversation-1');
  expect(messages.map(m => [m.role, m.content])).toEqual([
    ['assistant', 'Partial.'], ['user', 'Next question.'], ['system', 'You stopped this answer.']
  ]);
  expect(chat.querySelector('[data-chat-continue]')).toBeNull();
  // Control: the same row without the server's mark is an ordinary answer.
  chat._source.loadHistory.mockResolvedValue({ messages: [asked, { ...note, metadata: {} }] });
  await chat.loadConversation('conversation-1');
  expect(messages.map(m => m.role)).toEqual(['user', 'assistant']);
});

test('a failed turn\'s trailing note keeps the reload Retry: recovery is offered for the user turn under it', async () => {
  const { chat } = setup();
  const asked = { id: 'user-2', role: 'user', content: 'Next question.', metadata: { generation_id: 'gen-2' } };
  const note = { id: 'note-2', role: 'assistant', content: 'This answer didn\'t finish because LANA restarted. Try again.',
    metadata: { host_notice: true, delivery: { status: 'failed', reason: 'PROCESS_RESTARTED' } } };
  chat._source.loadHistory.mockResolvedValue({ messages: [asked, note] });
  await chat.loadConversation('conversation-1');
  expect(chat._showPendingGenerationRecovery).toHaveBeenLastCalledWith(asked, { activeGeneration: false });
  // Controls: a real answer, or a row without the server's delivery mark, is
  // what recovery sees, as before.
  for (const last of [{ id: 'answer-2', role: 'assistant', content: 'Done.' }, { ...note, metadata: { host_notice: true } }]) {
    chat._source.loadHistory.mockResolvedValue({ messages: [asked, last] });
    await chat.loadConversation('conversation-1');
    expect(chat._showPendingGenerationRecovery).toHaveBeenLastCalledWith(last, { activeGeneration: false });
  }
});

test('a done offer stays disabled until its stream ends, then becomes usable', async () => {
  const { chat } = setup(); let observed, release;
  const sawDone = new Promise(resolve => { observed = resolve; });
  const finish = new Promise(resolve => { release = resolve; });
  chat._source.send.mockImplementation(async function* () {
    yield { type: 'content', content: 'Partial.' };
    yield { type: 'done', messageId: 'answer-1', continuation: descriptor() };
    observed(); await finish;
  });
  const sending = chat.send('Question.'); await sawDone;
  expect(chat.querySelector('[data-chat-continue]')).not.toBeNull();
  expect(chat.querySelector('[data-chat-continue]').hasAttribute('disabled')).toBe(true);
  release(); await sending;
  expect(chat.querySelector('[data-chat-continue]').hasAttribute('disabled')).toBe(false);
});


test('the actual thread removes an older action whenever a user or assistant row is appended', () => {
  const { w } = setup();
  w.eval(fs.readFileSync(path.join(__dirname, '../../src/js/lex/chat/lex-chat.thread.js'), 'utf8'));
  const proto = w.Lex.Chat.LexChatThread.prototype;
  for (const role of ['user', 'assistant', 'streaming_assistant']) {
    const prior = { setContinuationAction: jest.fn() };
    const thread = { _container: w.document.createElement('div'), _messages: [prior], _lastAssistantMsg: prior,
      _isNearBottom: () => false, scrollToBottom: jest.fn(), _applyFollow: jest.fn() };
    if (role === 'streaming_assistant') proto.startAssistantMessage.call(thread);
    else proto.addMessage.call(thread, role, 'New message.');
    expect(prior.setContinuationAction).toHaveBeenCalledWith(null);
    expect(proto.getLastTurnMessage.call(thread)).not.toBe(prior);
  }
});


test('server binding identifiers never become HTML', () => {
  const { w, chat, message, done } = setup(); chat.send = jest.fn().mockResolvedValue(true);
  const id = 'cont_"><img src=x onerror=alert(1)>';
  done({ ...descriptor(), continuation_id: id });
  const button = message.querySelector('[data-chat-continue]');
  expect(button).not.toBeNull(); expect(message.querySelector('img')).toBeNull();
  click(w, button);
  expect(chat.send).toHaveBeenCalledWith('continue', { continuation: { resume: true, continuation_id: id } });
});

test('a UI-only system notice does not replace the latest assistant continuation', () => {
  const { w, chat, message, add, done } = setup(); chat.send = jest.fn().mockResolvedValue(true);
  done(descriptor()); add('system', 'Sources refreshed.');
  const button = message.querySelector('[data-chat-continue]');
  expect(button).not.toBeNull(); click(w, button);
  expect(chat.send).toHaveBeenCalledTimes(1);
});

// chat-workspace 13.1 (2026-12-13): the live turn hands the server's source
// list from the citations frame to the finished message.
test('a live turn hands the citations frame source list to the finished message', () => {
  const { chat } = setup();
  const finalize = jest.spyOn(chat._threadEl, 'finalizeLastMessage');
  const citations = [{ document_id: 'doc-1', chunk_index: 0 }, { document_id: 'doc-1', chunk_index: 1 }];
  const sources = [{ document_id: 'doc-1', citation_index: 0, citation_indexes: [0, 1] }];
  chat._handleEvent({ type: 'citations', citations, sources }, true);
  chat._handleEvent({ type: 'done', messageId: 'answer-1' }, true);
  expect(finalize).toHaveBeenCalledWith(expect.objectContaining({ citations, sources }));
});
