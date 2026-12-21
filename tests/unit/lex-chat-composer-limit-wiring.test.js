'use strict';

// The chat box itself (lex-chat.composer.js): it takes the server's limit,
// shows the count near it, and a paste that does not fit is cut with a notice.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const COMPOSER_PATH = path.resolve(__dirname, '../../src/js/lex/chat/lex-chat.composer.js');

class Node {
  constructor() { this.listeners = {}; this.textContent = ''; this.hidden = true; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatchEvent(event) { (this.listeners[event.type] || []).forEach((fn) => fn(event)); return true; }
}

class TextArea extends Node {
  constructor() { super(); this.value = ''; this.selectionStart = 0; this.selectionEnd = 0; this.maxLength = -1; this.style = {}; this.scrollHeight = 40; }
  setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); this.selectionStart = this.selectionEnd = start + text.length; }
}

function mount(api) {
  const nodes = { '[data-input]': new TextArea(), '[data-char-count]': new Node(), '[data-limit-notice]': new Node() };
  class LexElement {
    constructor() { this._props = {}; this.emitted = []; }
    emit(type, detail) { this.emitted.push({ type, detail }); }
    querySelector(selector) { return nodes[selector] || null; }
    querySelectorAll() { return []; }
    addEventListener() {}
  }
  const context = {
    console, setTimeout, clearTimeout,
    Event: class { constructor(type) { this.type = type; } },
    document: { head: { appendChild() {} }, createElement: () => ({ textContent: '' }), addEventListener() {}, removeEventListener() {} },
    api,
    Lex: { LexElement, Chat: {} }
  };
  context.window = context;
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync(COMPOSER_PATH, 'utf8'), context, { filename: COMPOSER_PATH });
  const composer = new context.Lex.Chat.LexChatComposer();
  composer._textarea = nodes['[data-input]'];
  composer._autoResize = () => {};
  composer._checkHashTrigger = composer._checkAtTrigger = composer._checkSlashTrigger = () => {};
  composer._bindEvents();
  composer._loadMessageLimit();
  return { composer, ta: nodes['[data-input]'], count: nodes['[data-char-count]'], notice: nodes['[data-limit-notice]'] };
}

function paste(ta, text) {
  const event = { type: 'paste', defaultPrevented: false, clipboardData: { getData: () => text }, preventDefault() { this.defaultPrevented = true; } };
  ta.dispatchEvent(event);
  return event;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the server limit replaces the fallback and the count shows near it', async () => {
  const { ta, count } = mount({ getClientConfigOnce: async () => ({ config: { chat: { message_max_code_units: 16000 } } }) });
  await settle();
  expect(ta.maxLength).toBe(16000);
  ta.value = 'x'.repeat(15000);
  ta.dispatchEvent({ type: 'input' });
  expect(count.textContent).toBe('15,000 / 16,000');
});

test('a paste that does not fit is cut where it stops fitting, with a notice', async () => {
  const { ta, notice } = mount({ getClientConfigOnce: async () => ({ config: { chat: { message_max_code_units: 20 } } }) });
  await settle();
  ta.value = 'hello ';
  ta.selectionStart = ta.selectionEnd = 6;
  const event = paste(ta, 'a'.repeat(30));
  expect(event.defaultPrevented).toBe(true);
  expect(ta.value).toBe(`hello ${'a'.repeat(14)}`);
  expect(notice.hidden).toBe(false);
  expect(notice.textContent).toBe('Your paste was too long, so the last 16 characters were left out. A message can be up to 20 characters.');
});

test('a paste that fits is left to the browser, and no notice shows', async () => {
  const { ta, notice } = mount({ getClientConfigOnce: async () => ({ config: { chat: { message_max_code_units: 20 } } }) });
  await settle();
  const event = paste(ta, 'short');
  expect(event.defaultPrevented).toBe(false);
  expect(notice.hidden).toBe(true);
});

test('a server that does not answer leaves the fallback every server accepts', async () => {
  const { composer } = mount({ getClientConfigOnce: async () => { throw new Error('offline'); } });
  await settle();
  expect(composer._maxChars).toBe(2000);
});
