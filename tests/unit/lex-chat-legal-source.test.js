'use strict';

// A verified legal authority from the runtime nests its identity under
// legal_source. The Sources list names it by citation, it opens the source
// panel (not the document viewer), and its link opens in the browser.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', rel), 'utf8');

function boot() {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/src/workspace-details.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  for (const rel of ['js/lex/lex.core.js', 'js/lex/components/foundation/lex-modal.js', 'js/lex/lex-nav.js',
    'js/lex/chat/lex-chat.format.js', 'js/lex/chat/lex-chat.message.js', 'js/lex/chat/lex-chat.js']) {
    window.eval(read(rel));
  }
  const chat = Object.create(window.Lex.Chat.LexChat.prototype);
  chat._showSystemMessage = jest.fn();
  return { window, chat };
}

// The shape release.js sends: a document_id from the turn, the document name
// as label, and the authority under legal_source.
const legalCitation = {
  document_id: 'doc-turn', filename: 'document', display_filename: 'document', label: 'document', source_type: 'legal_authority',
  excerpt: 'No action shall be brought to recover any land after the expiration of twelve years.',
  legal_source: {
    source: 'domain_pack', authority_id: 'bs:limitation-act:s16', excerpt_id: 'x1', citation: 'Limitation Act, s. 16 (Bahamas)',
    jurisdiction: 'BS', url: 'https://laws.example.bs/limitation-act#s16', law_status: 'in_force',
    pack: { name: 'LANA Oracle', version: 'corpus-2026-12-01' }
  }
};

test('legalSourceView lifts the nested fields and leaves other citations alone', () => {
  const { window } = boot();
  const { legalSourceView, citationKind } = window.Lex.Chat.Evidence;
  const view = legalSourceView(legalCitation);
  expect(view).toMatchObject({ source: 'domain_pack', label: 'Limitation Act, s. 16 (Bahamas)', citation: 'Limitation Act, s. 16 (Bahamas)',
    jurisdiction: 'BS', url: 'https://laws.example.bs/limitation-act#s16', authority_id: 'bs:limitation-act:s16',
    domain_pack: { name: 'LANA Oracle', version: 'corpus-2026-12-01' } });
  expect(citationKind(legalCitation)).toBe('authority');
  const doc = { document_id: 'd', filename: 'a.pdf', source_type: 'document' };
  expect(legalSourceView(doc)).toBe(doc);
});

test.each([
  ['https://laws.example.bs/a', 'https://laws.example.bs/a'],
  ['http://laws.example.bs/a', 'http://laws.example.bs/a'],
  ['javascript:alert(1)', ''],
  ['file:///etc/passwd', ''],
  ['not a url', ''],
  [null, '']
])('safeExternalHref(%p) is %p', (input, expected) => {
  const { window } = boot();
  expect(window.Lex.Chat.Evidence.safeExternalHref(input)).toBe(expected);
});

test('a legal source opens the source panel named by its citation, with a browser link, not the document viewer', async () => {
  const { window, chat } = boot();
  const opened = [];
  window.Lex.Modal = { open: (opts) => opened.push(opts) };
  chat._openCitationDocument = jest.fn();
  await chat._openCitationSource({ documentId: 'doc-turn', citation: legalCitation });
  expect(chat._openCitationDocument).not.toHaveBeenCalled();
  expect(opened).toHaveLength(1);
  const panel = new JSDOM(opened[0].content).window.document;
  expect(panel.body.textContent).toContain('Limitation Act, s. 16 (Bahamas)');
  expect(panel.body.textContent).toContain('Legal authority');
  expect(panel.body.textContent).not.toContain('Workspace document');
  expect(panel.body.textContent).toContain('BS');
  const link = panel.querySelector('a.lex-chat-source-link');
  expect(link.getAttribute('href')).toBe('https://laws.example.bs/limitation-act#s16');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});

test('a hostile URL is shown as text, never as a link', async () => {
  const { window, chat } = boot();
  const opened = [];
  window.Lex.Modal = { open: (opts) => opened.push(opts) };
  const hostile = { ...legalCitation, legal_source: { ...legalCitation.legal_source, url: 'javascript:alert(1)' } };
  await chat._showCitationSourceDetails({ citation: hostile });
  const panel = new JSDOM(opened[0].content).window.document;
  expect(panel.querySelector('a.lex-chat-source-link')).toBeNull();
});
