'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const source = file => fs.readFileSync(path.join(__dirname, '../../src', file), 'utf8');

test.each([['Keep mine', 'mine'], ['Use theirs', 'theirs']])('compare both note bodies as text before choosing %s', async (button, choice) => {
  const dom = new JSDOM(source('settings-v2.html'), { runScripts: 'outside-only' });
  const { window } = dom;
  const { document } = window;
  try {
    document.body.appendChild(document.getElementById('page-content').content);
    const mine = '<img src="bad" onerror="alert(1)">\nSecond line';
    const theirs = '<p>Different text</p>';
    const status = { state: 'ready', queued: 0, conflicts: [{
      op_id: 'edit-1', kind: 'note.update',
      fields: { title: 'Call', content: mine }, current: { title: 'Call', content: theirs }
    }] };
    window.api = { get: async () => status, post: jest.fn(async () => ({})) };
    window.electronAPI = { engine: { getStatus: async () => ({ inUse: true }) } };
    window.eval(source('js/offline-copy-status.js'));
    window.eval(source('js/pages/settings-offline-copy.js'));
    await new Promise(resolve => setImmediate(resolve));
    const list = document.getElementById('sv2-offline-copy-conflicts');
    expect([...list.querySelectorAll('dt')].map(el => el.textContent)).toEqual([
      'Title (yours)', 'Title (server)', 'Text (yours)', 'Text (server)'
    ]);
    expect([...list.querySelectorAll('dd')].map(el => el.textContent)).toEqual(['Call', 'Call', mine, theirs]);
    expect(list.querySelector('img')).toBeNull();
    [...list.querySelectorAll('lex-btn')].find(el => el.textContent === button).click();
    expect(window.api.post).toHaveBeenCalledWith('/api/engine/v1/offline/conflicts/edit-1', { choice });
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    window.close();
  }
});
