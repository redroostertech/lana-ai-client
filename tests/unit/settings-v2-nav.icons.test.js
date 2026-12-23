'use strict';

/**
 * Every item in the Settings rail shows an icon (2026-12-12). The rail markup
 * lives in settings-v2.html (inside the page template); settings-v2-nav.js
 * injects each icon from Lex.Icons by section id. Renaming a tab in one file
 * but not the other left "Connectors" with an empty icon slot, so this runs the
 * real nav script against the page's own rail.
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../../src');

const { JSDOM } = require('jsdom');

function mountRail() {
  const html = fs.readFileSync(path.join(SRC, 'settings-v2.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const { window } = dom;
  const { document } = window;
  // The rail sits in the page template; lex-app stamps it in at runtime.
  const template = document.getElementById('page-content');
  document.body.appendChild(template.content.cloneNode(true));
  window.Lex = {};
  window.eval(fs.readFileSync(path.join(SRC, 'js/lex/lex.icons.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(SRC, 'js/pages/settings-v2-nav.js'), 'utf8'));
  document.dispatchEvent(new window.Event('DOMContentLoaded'));
  return document;
}

test('the rail has its items (control)', () => {
  const document = mountRail();
  expect(document.querySelectorAll('.sv2-nav .sv2-nav-item').length).toBeGreaterThanOrEqual(10);
  expect(document.getElementById('sv2-tab-connectors')).not.toBeNull();
});

test('every rail item shows an icon', () => {
  const document = mountRail();
  const missing = Array.from(document.querySelectorAll('.sv2-nav .sv2-nav-item'))
    .filter((item) => !item.querySelector('.sv2-nav-icon svg'))
    .map((item) => item.id);
  expect(missing).toEqual([]);
});
