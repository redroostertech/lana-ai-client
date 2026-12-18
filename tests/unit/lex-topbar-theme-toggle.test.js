/**
 * The shared topbar gives dark-ready pages a one-click light/dark action.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SRC = path.join(__dirname, '../../src');
const LEX = [
  'js/lex/lex.theme.js',
  'js/lex/lex.core.js',
  'js/lex/lex.icons.js',
  'js/lex/components/layout/lex-topbar.js'
].map((rel) => fs.readFileSync(path.join(SRC, rel), 'utf8'));

const tick = (window) => new Promise((resolve) => window.setTimeout(resolve, 0));

async function page(marked) {
  const attribute = marked ? ' data-lex-theme="auto"' : '';
  const dom = new JSDOM(`<!doctype html><html${attribute}><body><lex-topbar heading="Dashboard"></lex-topbar></body></html>`, {
    url: 'http://localhost/dashboard.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole()
  });
  dom.window.matchMedia = () => ({
    matches: false,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn()
  });
  LEX.forEach((code) => dom.window.eval(code));
  await tick(dom.window);
  return dom;
}

describe('lex-topbar theme toggle', () => {
  test('switches a dark-ready page from light to dark and back', async () => {
    const dom = await page(true);
    const { window } = dom;
    const button = () => window.document.querySelector('[data-action="theme-toggle"]');

    expect(window.LexTheme.current()).toBe('light');
    expect(button().getAttribute('aria-label')).toBe('Switch to dark mode');
    expect(button().dataset.theme).toBe('light');
    expect(button().querySelector('svg')).not.toBeNull();

    button().click();
    await tick(window);
    expect(window.LexTheme.current()).toBe('dark');
    expect(window.LexTheme.preference()).toBe('dark');
    expect(window.document.documentElement.dataset.lexTheme).toBe('dark');
    expect(button().getAttribute('aria-label')).toBe('Switch to light mode');
    expect(button().dataset.theme).toBe('dark');

    button().click();
    await tick(window);
    expect(window.LexTheme.current()).toBe('light');
    expect(window.LexTheme.preference()).toBe('light');
    expect(window.document.documentElement.dataset.lexTheme).toBe('light');
  });

  test('stays hidden on pages that have not opted into dark mode', async () => {
    const dom = await page(false);
    expect(dom.window.document.querySelector('[data-action="theme-toggle"]')).toBeNull();
  });
});
