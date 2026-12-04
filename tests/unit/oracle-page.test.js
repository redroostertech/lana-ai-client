'use strict';

// The Oracle page: hidden form and a plain message when the firm has no
// add-on; a search renders sources as text, never as markup.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', rel), 'utf8');
const tick = (window) => new Promise((resolve) => window.setTimeout(resolve, 0));

function boot(api) {
  const html = read('oracle/index.html');
  const template = html.match(/<template id="page-content">([\s\S]*?)<\/template>/)[1];
  const dom = new JSDOM(`<!doctype html><body>${template}</body>`, { url: 'http://localhost/src/oracle/index.html', runScripts: 'outside-only' });
  const { window } = dom;
  window.api = api;
  window.eval(read('js/shared/oracle-view.js'));
  // Stand-ins for the Lex form elements: a value property is all the page uses.
  window.document.getElementById('oracle-query').value = '';
  window.eval(read('oracle/app.js'));
  return window;
}

test('without the add-on the form stays hidden and the page says so', async () => {
  const api = { get: jest.fn(async () => ({ success: true, data: { enabled: false } })), post: jest.fn() };
  const window = boot(api);
  await tick(window);
  const doc = window.document;
  expect(api.get).toHaveBeenCalledWith('/api/v1/oracle/status');
  expect(doc.getElementById('oracle-form').classList.contains('oracle-hidden')).toBe(true);
  expect(doc.getElementById('oracle-empty').getAttribute('message')).toMatch(/not enabled for your firm/);
});

test('a search posts the question and renders each source as text', async () => {
  const api = {
    get: jest.fn(async () => ({ success: true, data: { enabled: true } })),
    post: jest.fn(async () => ({ success: true, data: { status: 'admitted', results: [
      { authority_id: 'a1', citation: '<img src=x onerror=alert(1)>', title: null, jurisdiction: 'BS', url: 'https://example.org/a', law_status: 'in_force', excerpts: ['<b>bold</b>'] }
    ] } }))
  };
  const window = boot(api);
  await tick(window);
  const doc = window.document;
  expect(doc.getElementById('oracle-form').classList.contains('oracle-hidden')).toBe(false);
  doc.getElementById('oracle-query').value = 'adverse possession';
  doc.getElementById('oracle-jurisdictions').value = ['BS'];
  doc.getElementById('oracle-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await tick(window);
  expect(api.post).toHaveBeenCalledWith('/api/v1/oracle/search', { query: 'adverse possession', jurisdictions: ['BS'] });
  const result = doc.querySelector('.oracle-result');
  expect(result.querySelector('img')).toBeNull();
  expect(result.querySelector('.oracle-result-citation').textContent).toBe('<img src=x onerror=alert(1)>');
  expect(result.querySelector('.oracle-result-citation').getAttribute('href')).toBe('https://example.org/a');
  expect(result.querySelector('.oracle-result-excerpt').textContent).toBe('<b>bold</b>');
});

test('a refused search shows the server reason', async () => {
  const api = {
    get: jest.fn(async () => ({ success: true, data: { enabled: true } })),
    post: jest.fn(async () => { const e = new Error('x'); e.status = 403; e.code = 'ORACLE_NOT_ENABLED'; throw e; })
  };
  const window = boot(api);
  await tick(window);
  const doc = window.document;
  doc.getElementById('oracle-query').value = 'q';
  doc.getElementById('oracle-jurisdictions').value = ['US'];
  doc.getElementById('oracle-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await tick(window);
  expect(doc.getElementById('oracle-status').textContent).toMatch(/not enabled for your firm/);
});
