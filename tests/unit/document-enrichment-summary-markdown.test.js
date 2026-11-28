'use strict';

// The Insights summary is model-written markdown and untrusted: it renders
// through LanaSafeHtml (no raw HTML, safe links only).

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.resolve(__dirname, '../../src');
const SafeUrl = require(path.join(SRC, 'js/shared/safe-url.js'));

function load() {
  const dom = new JSDOM('<!doctype html><body><div id="out"></div></body>', { runScripts: 'outside-only' });
  const { window } = dom;
  window.LanaSafeUrl = SafeUrl;
  window.eval(fs.readFileSync(path.join(SRC, 'js/vendor/marked.min.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(SRC, 'js/shared/safe-html.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(SRC, 'js/services/document-enrichment.service.js'), 'utf8'));
  return window;
}

function summaryOf(window, summary) {
  const E = window.LanaDocumentEnrichment || window.DocumentEnrichmentService || window.LanaDocumentEnrichmentService;
  const vm = E.viewModel({ enabled: true, enrichment: { id: 'e', status: 'completed', summary, entities: [], callouts: [] }, suggestions: [] });
  const out = window.document.getElementById('out');
  out.innerHTML = E.renderPanelHtml(vm);
  return out.querySelector('.file-viewer-insights__summary');
}

describe('Insights summary markdown', () => {
  test('bold and paragraphs render as formatting, not ** marks', () => {
    const window = load();
    const el = summaryOf(window, '**Main purpose**\nA test letter.\n\nSecond paragraph.');
    expect(el.textContent).not.toContain('**');
    expect(el.querySelector('strong').textContent).toBe('Main purpose');
    expect(el.querySelectorAll('p').length).toBeGreaterThanOrEqual(2);
  });

  test('raw HTML and script links stay inert', () => {
    const window = load();
    const el = summaryOf(window, '<img src=x onerror="alert(1)"> [click](javascript:alert(1))');
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('[onerror]')).toBeNull();
    [...el.querySelectorAll('a')].forEach((a) => expect(a.getAttribute('href') || '').not.toMatch(/^javascript:/i));
  });
});
