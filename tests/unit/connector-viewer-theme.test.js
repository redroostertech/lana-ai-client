'use strict';

// The connector viewer follows the app theme (light and dark) through the Lex
// tokens: no Tailwind color utilities or literal colors in the page, and its
// styles live in css/connector-viewer.css.

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../../src');
const html = fs.readFileSync(path.join(root, 'integrations/connector-viewer.html'), 'utf8');

const TAILWIND_COLOR = /(?:^|[\s"'`:])(?:(?:hover|focus|disabled|group-hover|focus-visible|active|placeholder):)?(?:bg|text|border|ring|divide|from|to|placeholder|outline|accent|fill|stroke)-(?:gray|white|black|blue|yellow|green|red|amber|emerald|slate|indigo|orange|purple|sky|rose|teal|cyan|violet|zinc|neutral)(?:-\d{2,3})?(?:\/\d+)?(?=[\s"'`]|$)/m;

describe('connector viewer theme', () => {
  test('opts in to the app theme', () => {
    expect(html).toMatch(/<html[^>]*data-lex-theme="auto"/);
  });

  test('has no Tailwind color utilities', () => {
    const hit = html.match(TAILWIND_COLOR);
    expect(hit && hit[0]).toBeNull();
  });

  test('has no literal colors (hex or rgb) and no inline <style> block', () => {
    expect(html.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-fA-F])|rgba?\(/g) || []).toEqual([]);
    expect(html).not.toMatch(/<style[\s>]/);
    expect(html).toMatch(/href="\.\.\/css\/connector-viewer\.css"/);
  });

  test('every cv- class the page uses is defined in connector-viewer.css, on tokens', () => {
    const css = fs.readFileSync(path.join(root, 'css/connector-viewer.css'), 'utf8');
    const used = new Set(html.match(/\bcv-[a-z0-9-]+/g) || []);
    const missing = [...used].filter((c) => !new RegExp(`\\.${c}\\b`).test(css));
    expect(missing).toEqual([]);
  });
});
