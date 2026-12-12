'use strict';

// Every local script and stylesheet a router page descriptor names must exist
// under src/ (the router resolves them against the app base, src/). A missing
// file is skipped silently at runtime, so the page loads without its code.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', '..', 'src');

function descriptors() {
  let captured = null;
  const window = { LexRouter: { setPageDescriptors: (d) => { captured = d; } } };
  vm.runInNewContext(fs.readFileSync(path.join(SRC, 'js/lex/lex-router.pages.js'), 'utf8'),
    { window, document: { addEventListener() {} }, console });
  return captured;
}

function missingAssets(pages, exists) {
  const missing = [];
  for (const [page, descriptor] of Object.entries(pages)) {
    for (const asset of [...(descriptor.scripts || []), ...(descriptor.stylesheets || [])]) {
      if (/^(https?:)?\/\//.test(asset)) continue;
      if (!exists(asset)) missing.push(`${page}: ${asset}`);
    }
  }
  return missing;
}

// Build outputs the repo declares in .gitignore (for example the generated
// tiptap bundle) are produced by the build, not committed.
const GENERATED = new Set(fs.readFileSync(path.join(SRC, '..', '.gitignore'), 'utf8')
  .split('\n').map((line) => line.trim()).filter((line) => line.startsWith('src/')));
const onDisk = (asset) => {
  const rel = asset.split('?')[0];
  return GENERATED.has(`src/${rel}`) || fs.existsSync(path.join(SRC, rel));
};

test('a generated build output is not reported as missing', () => {
  expect(GENERATED.has('src/js/tiptap-bundle-built.js')).toBe(true);
  expect(missingAssets({ 'x.html': { scripts: ['js/tiptap-bundle-built.js'] } }, onDisk)).toEqual([]);
});

test('control arm: a descriptor naming a missing file is reported, CDN URLs are skipped', () => {
  const pages = { 'x.html': { scripts: ['js/lex/lex-router.js', 'js/does-not-exist.js', 'https://cdn.example/a@1.0.0.js'] } };
  expect(missingAssets(pages, onDisk)).toEqual(['x.html: js/does-not-exist.js']);
});

test('every router descriptor script and stylesheet exists on disk', () => {
  const pages = descriptors();
  expect(Object.keys(pages).length).toBeGreaterThan(20);
  expect(missingAssets(pages, onDisk)).toEqual([]);
});
