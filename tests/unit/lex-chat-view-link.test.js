'use strict';

// A record link in a chat answer ("Done: Create workspace artifact:
// [Memo](/matters/MATT-1/artifacts/art-1).") is a backend view_url, not a
// client page. The formatter renders it as an in-app view link and a click
// opens the record through Lex.Nav, using the same mapping as the side
// panel's Outputs card (Lex.Chat.SidePanelData.viewUrlTarget).

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.resolve(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function boot() {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'http://localhost/src/dashboard.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  for (const rel of ['js/time-utils.js', 'js/shared/safe-url.js', 'js/shared/safe-html.js', 'js/lex/lex.core.js', 'js/lex/lex.utils.js',
    'js/lex/components/chat/lex-lana-side-panel.data.js', 'js/lex/chat/lex-chat.format.js',
    'js/lex/chat/lex-chat.message.js']) {
    window.eval(read(rel));
  }
  window.Lex.defineLex('lex-chat-message', window.Lex.Chat.LexChatMessage);
  window.Lex.Nav = { go: jest.fn() };
  return window;
}

function format(window, text) {
  const out = window.document.createElement('div');
  out.innerHTML = window.Lex.ChatFormat.format(text);
  return out;
}

const DONE = 'Done: Create workspace artifact: [Estate memo](/matters/MATT-1/artifacts/art-1).';

describe('chat view links', () => {
  test('a record view_url renders as a sanitized in-app view link', () => {
    const window = boot();
    const out = format(window, DONE);
    const link = out.querySelector('button.lex-chat-view-link');
    expect(link).not.toBeNull();
    expect(link.getAttribute('data-view-url')).toBe('/matters/MATT-1/artifacts/art-1');
    expect(link.textContent).toBe('Estate memo');
    expect(out.querySelector('a')).toBeNull();
  });

  test('a client page link is unchanged', () => {
    const window = boot();
    const out = format(window, 'See [the dashboard](/dashboard.html).');
    expect(out.querySelector('.lex-chat-view-link')).toBeNull();
    expect(out.querySelector('a').getAttribute('href')).toBe('/dashboard.html');
  });

  test('clicking the link opens the draft in the workspace', () => {
    const window = boot();
    const message = window.document.createElement('lex-chat-message');
    message.role = 'assistant';
    message.content = DONE;
    window.document.body.appendChild(message);
    const link = message.querySelector('.lex-chat-view-link');
    expect(link).not.toBeNull();
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(window.Lex.Nav.go).toHaveBeenCalledWith('workspace-details.html', {
      params: { id: 'MATT-1', artifact: 'art-1' }, context: { matterId: 'MATT-1' }
    });
  });

  test('the app shell loads the view_url mapping before the chat formatter', () => {
    const html = read('app.html');
    const data = html.indexOf('js/lex/components/chat/lex-lana-side-panel.data.js');
    expect(data).toBeGreaterThan(-1);
    expect(data).toBeLessThan(html.indexOf('js/lex/chat/lex-chat.format.js'));
  });
});
