'use strict';

// Full screen gives a chat its height. The document chat (lex-lana-panel in
// a drawer) folds the thread list and the Chat documents box to their headers
// when the drawer is expanded, through the same lex-chat-threads.setCollapsed
// the Ask LANA dock uses. Both fold controls are labelled buttons.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../..');

function fakeNode(extra = {}) {
  const listeners = {};
  const attributes = {};
  return {
    attributes,
    listeners,
    children: [],
    classList: { toggle: jest.fn(), add: jest.fn(), remove: jest.fn() },
    style: {},
    setAttribute: jest.fn((name, value) => { attributes[name] = String(value); }),
    getAttribute: (name) => attributes[name],
    appendChild(child) { this.children.push(child); return child; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type, detail) { (listeners[type] || []).forEach((fn) => fn({ type, detail })); },
    querySelector: () => null,
    ...extra
  };
}

function load(relativePath, tagName, extraContext = {}) {
  const defined = {};
  class LexElement {
    constructor() { this._props = {}; this.attributes = {}; }
    emit() {}
    delegate() {}
    escapeHtml(value) { return String(value == null ? '' : value); }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    removeAttribute(name) { delete this.attributes[name]; }
    _reflectToAttribute(name, value) { if (value) this.setAttribute(name, ''); else this.removeAttribute(name); }
  }
  const context = {
    console,
    setTimeout,
    clearTimeout,
    document: {
      head: { appendChild: jest.fn() },
      body: { appendChild: jest.fn() },
      createElement: jest.fn(() => fakeNode()),
      querySelector: jest.fn()
    },
    customElements: { define: (name, klass) => { defined[name] = klass; } },
    Lex: { LexElement, Chat: {}, defineLex: (name, klass) => { defined[name] = klass; } },
    ...extraContext
  };
  context.window = context;
  context.globalThis = context;
  const file = path.join(ROOT, relativePath);
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  return { Component: defined[tagName], context };
}

describe('lex-chat-threads fold control', () => {
  const { Component } = load('src/js/lex/chat/lex-chat.threads.js', 'lex-chat-threads');

  function threadsWithDom() {
    const threads = new Component();
    const list = { classList: { toggle: jest.fn() } };
    const chevron = { classList: { toggle: jest.fn() } };
    const fold = fakeNode();
    threads.heading = 'Threads';
    threads.querySelector = (sel) => ({ '.lct-list': list, '.lct-chevron': chevron, '[data-fold]': fold }[sel] || null);
    return { threads, list, chevron, fold };
  }

  test('the chevron is a button whose label says what it does, and setCollapsed folds the live list', () => {
    const { threads, list, chevron, fold } = threadsWithDom();
    threads._threads = [];
    threads.collapsed = false;
    const html = threads.render();
    expect(html).toMatch(/<button type="button" class="lct-fold-btn" data-fold aria-label="Hide threads" aria-expanded="true">/);

    threads.setCollapsed(true);
    expect(threads._props.collapsed).toBe(true);
    expect(threads.attributes.collapsed).toBe('');
    expect(list.classList.toggle).toHaveBeenCalledWith('collapsed', true);
    expect(chevron.classList.toggle).toHaveBeenCalledWith('open', false);
    expect(fold.attributes).toEqual({ 'aria-expanded': 'false', 'aria-label': 'Show threads' });

    threads.setCollapsed(false);
    expect(list.classList.toggle).toHaveBeenLastCalledWith('collapsed', false);
    expect(fold.attributes).toEqual({ 'aria-expanded': 'true', 'aria-label': 'Hide threads' });
  });
});

describe('Chat documents box fold', () => {
  const { context } = load('src/js/lex/chat/lex-chat.documents.js', 'lex-chat-documents');
  const Component = context.Lex.Chat.LexChatDocuments;
  const docs = [{ id: 'doc-1', filename: 'Ellis-Health-Care-Directive-DRAFT-1.docx' }];

  test('folded shows the header row only, with a labelled control to open it again (control: open shows the chips)', () => {
    const box = new Component();
    box.documents = docs;
    box.maxDocuments = 3;
    box.collapsed = false;
    const open = box.render();
    expect(open).toContain('aria-label="Hide chat documents" aria-expanded="true"');
    expect(open).not.toContain('lex-chat-docs-banner--folded');

    box.setCollapsed(true);
    expect(box.collapsed).toBe(true);
    const folded = box.render();
    expect(folded).toContain('lex-chat-docs-banner lex-chat-docs-banner--folded');
    expect(folded).toContain('aria-label="Show chat documents" aria-expanded="false"');
  });
});

describe('lex-lana-panel in a drawer: full screen folds the secondary lists', () => {
  const { Component } = load('src/js/lex/components/chat/lex-lana-panel.js', 'lex-lana-panel');

  function openPanel() {
    const panel = new Component();
    panel.drawerHeading = 'LANA, Document Context';
    panel.drawerWidth = 'lg';
    panel._openDrawer();
    const docs = { setCollapsed: jest.fn() };
    panel._threadsEl = { setCollapsed: jest.fn() };
    panel._chatEl = { querySelector: (sel) => (sel === 'lex-chat-documents' ? docs : null) };
    return { panel, drawer: panel._drawerEl, docs };
  }

  test('expanding the drawer folds the thread list and the Chat documents box (control: restoring it folds nothing)', () => {
    const { panel, drawer, docs } = openPanel();
    drawer.fire('lex-expand-change', { expanded: false });
    expect(panel._threadsEl.setCollapsed).not.toHaveBeenCalled();
    expect(docs.setCollapsed).not.toHaveBeenCalled();

    drawer.fire('lex-expand-change', { expanded: true });
    expect(panel._threadsEl.setCollapsed).toHaveBeenCalledWith(true);
    expect(docs.setCollapsed).toHaveBeenCalledWith(true);
  });

  test('opening the drawer again while it is still full screen folds them again', () => {
    const { panel, drawer, docs } = openPanel();
    drawer.expanded = true;
    panel._openDrawer();
    expect(panel._threadsEl.setCollapsed).toHaveBeenCalledWith(true);
    expect(docs.setCollapsed).toHaveBeenCalledWith(true);
  });
});
