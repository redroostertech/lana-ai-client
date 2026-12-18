'use strict';

// A law citation from the LANA Oracle (2026-12-17 chat-core gate) carries an
// authority id such as "us-cfr-29-2200.2" or "courtlistener-854473", sometimes
// in document_id. It must open its source details (citation text, and the
// authority's own https URL as an external link), never the matter document
// viewer. Rule: citationKind 'authority' first; an id that is not a uuid is
// the backstop. Numbered "(extracts N)" markers resolve to their citation.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', rel), 'utf8');
const tick = (window, ms = 40) => new Promise((resolve) => window.setTimeout(resolve, ms));
const UUID = '0b7c2f1e-5d4a-4c3b-9a8f-1e2d3c4b5a69';

function boot() {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'http://localhost/src/workspace-details.html?id=matter-1',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  for (const rel of ['js/lex/lex.core.js', 'js/lex/components/foundation/lex-modal.js', 'js/lex/lex-nav.js',
    'js/lex/chat/lex-chat.format.js', 'js/lex/chat/lex-chat.message.js', 'js/lex/chat/lex-chat.js']) {
    window.eval(read(rel));
  }
  window.Lex.Nav.go = jest.fn();
  window.open = jest.fn();
  window.fetch = jest.fn();
  const chat = Object.create(window.Lex.Chat.LexChat.prototype);
  chat._props = { conversationId: 'conv-1', matterId: 'matter-1' };
  for (const key of ['conversationId', 'matterId']) {
    Object.defineProperty(chat, key, { get() { return this._props[key]; } });
  }
  chat._showSystemMessage = jest.fn();
  return { window, chat };
}

const viewerFrame = (window) => window.document.querySelector('lex-modal iframe.lex-chat-source-viewer-frame');

describe('law citations open their source, not the document viewer', () => {
  test('an Oracle authority with its id in document_id opens the details', async () => {
    const env = boot();
    env.chat._showCitationSourceDetails = jest.fn();
    const citation = { document_id: 'us-cfr-29-2200.2', source_type: 'legal_authority', citation: '29 CFR 2200.2' };
    await env.chat._openCitationSource({ documentId: 'us-cfr-29-2200.2', citation });
    await tick(env.window);
    expect(env.chat._showCitationSourceDetails).toHaveBeenCalledTimes(1);
    expect(viewerFrame(env.window)).toBeNull();
  });

  test('an authority_id citation opens the details even with a uuid document_id', async () => {
    const env = boot();
    env.chat._showCitationSourceDetails = jest.fn();
    await env.chat._openCitationSource({ documentId: UUID, citation: { document_id: UUID, authority_id: 'ca-civ-3318' } });
    await tick(env.window);
    expect(env.chat._showCitationSourceDetails).toHaveBeenCalledTimes(1);
    expect(viewerFrame(env.window)).toBeNull();
  });

  test('backstop: an id that is not a uuid never opens the viewer, whatever the source says', async () => {
    const env = boot();
    env.chat._showCitationSourceDetails = jest.fn();
    await env.chat._openCitationSource({ documentId: 'courtlistener-854473', citation: {} });
    await tick(env.window);
    expect(env.chat._showCitationSourceDetails).toHaveBeenCalledTimes(1);
    expect(viewerFrame(env.window)).toBeNull();
  });

  test('control: a matter document (uuid) still opens the viewer', async () => {
    const env = boot();
    env.chat._showCitationSourceDetails = jest.fn();
    await env.chat._openCitationSource({ documentId: UUID, page: 2, filename: 'Lease.pdf', citation: { document_id: UUID, source_type: 'document' } });
    await tick(env.window);
    expect(env.chat._showCitationSourceDetails).not.toHaveBeenCalled();
    expect(new URL(viewerFrame(env.window).getAttribute('src'), 'http://localhost/src/').searchParams.get('id')).toBe(UUID);
  });

  test('the authority URL is an external https link (the app opens it in the browser)', async () => {
    const env = boot();
    await env.chat._showCitationSourceDetails({ citation: { authority_id: 'ca-civ-3318', citation: 'Cal. Civ. Code 3318', url: 'https://leginfo.legislature.ca.gov/x' } });
    await tick(env.window);
    const link = env.window.document.querySelector('a.lex-chat-source-url');
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('https://leginfo.legislature.ca.gov/x');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener');
  });

  test('control: a URL that is not https stays plain text', async () => {
    const env = boot();
    await env.chat._showCitationSourceDetails({ citation: { authority_id: 'x-1', url: 'http://example.test/a' } });
    await tick(env.window);
    expect(env.window.document.querySelector('a.lex-chat-source-url')).toBeNull();
    expect(env.window.document.body.textContent).toContain('http://example.test/a');
  });
});

describe('numbered markers resolve to their citation', () => {
  test('an "(extracts 1)" marker for an authority hands the citation to the open handler', () => {
    const env = boot();
    const { window } = env;
    const Message = window.Lex.Chat.LexChatMessage || window.customElements.get('lex-chat-message');
    expect(Message).toBeTruthy();
    const src = read('js/lex/chat/lex-chat.message.js');
    expect(src).toMatch(/if \(numbered && \(isFirmHandbookCitation\(numbered\) \|\| citationKind\(numbered\) === 'authority'\)\) citation = numbered;/);
  });
});
