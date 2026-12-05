/**
 * The matter page (workspace-details.html) is themed: it asks for the theme on <html>,
 * and its own stylesheets use Lex color tokens, so the dark set in lex-tokens.css
 * applies. A literal color is allowed only as a var() fallback.
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const PAGE_CSS = [
  'css/workspace-details.css',
  'css/workspace-summary.css',
  'css/matter-notes.css',
  'css/components/document-metadata.css',
  'css/docx-template-modal.css',
  'css/components.css',
];

// Literal colors that are meant to stay the same in both themes.
const ALLOWED = [];

// Blank out comments and every var(...) (with nested parens), keeping line numbers.
function stripAllowed(css) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  let text = css.replace(/\/\*[\s\S]*?\*\//g, blank);
  let out = '';
  for (let i = 0; i < text.length;) {
    if (text.startsWith('var(', i)) {
      let depth = 0;
      let j = i;
      for (; j < text.length; j++) {
        if (text[j] === '(') depth++;
        else if (text[j] === ')' && --depth === 0) break;
      }
      out += blank(text.slice(i, j + 1));
      i = j + 1;
    } else {
      out += text[i++];
    }
  }
  return out;
}

const LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)|(?<![-\w])(?:white|black)(?![-\w])/g;

function bareLiterals(rel) {
  const lines = stripAllowed(read(rel)).split('\n');
  const found = [];
  lines.forEach((line, n) => {
    (line.match(LITERAL) || []).forEach((hit) => {
      if (!ALLOWED.some((a) => a.file === rel && a.value === hit)) found.push(`${rel}:${n + 1} ${hit}`);
    });
  });
  return found;
}

test('workspace-details.html asks for the theme on <html> and loads lex.theme.js', () => {
  const html = read('workspace-details.html');
  expect(html).toMatch(/<html lang="en" data-lex-theme="auto">/);
  expect(html.slice(0, html.indexOf('</head>'))).toContain('<script src="js/lex/lex.theme.js"></script>');
});

test.each(PAGE_CSS)('%s has no literal colors outside var() fallbacks', (rel) => {
  expect(bareLiterals(rel)).toEqual([]);
});

test('the page markup has no inline literal colors', () => {
  expect(read('workspace-details.html')).not.toMatch(/style="[^"]*(?:color|background)[^"]*#[0-9a-fA-F]{3,6}/);
});

test('workspace-details.css maps the Tailwind gray utilities to tokens in dark', () => {
  const css = read('css/workspace-details.css');
  expect(css).toMatch(/:root\[data-lex-theme="dark"\][^{]*\.bg-white\b[^{]*\{[^}]*var\(--lex-/);
  expect(css).toMatch(/:root\[data-lex-theme="dark"\][^{]*\.text-gray-900\b[^{]*\{[^}]*var\(--lex-text-primary\)/);
  expect(css).toMatch(/:root\[data-lex-theme="dark"\][^{]*\.border-gray-200\b[^{]*\{[^}]*var\(--lex-border-default\)/);
});
