'use strict';

// Design 7.1: the client renders generic tab kinds and server-described
// forms and never branches on a makeup. The word "estate" must not appear in
// client code. Test fixtures live under tests/, outside this scan.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');

const SRC_JS = path.join(__dirname, '..', '..', 'src', 'js');

// No file is exempt: phase 7 deleted the Implementation Assurance page, the
// last client code that named it.
const ALLOWED = [];

// Build output, not client code: scripts/build-tiptap.js writes it (git ignores it), and its bundled
// libraries carry words like "realestate" (a domain list). Its source, tiptap-bundle.js, is scanned.
const GENERATED = ['tiptap-bundle-built.js'];

// The page files phase 7 deleted; none may come back.
const DELETED_PAGE_FILES = [
  'implementation-assurance.js',
  'assurance-onboarding.js',
  'services/implementation-assurance-client.js',
  'services/assurance-onboarding-client.js',
  'services/assurance-rulebook-view.js',
  'services/assurance-value-controls.js',
  'services/assurance-evidence-controls.js',
];

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return jsFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

// Linkify's compressed IANA suffix table contains the bytes "estate" inside
// encoded data. Ignore only this exact reviewed literal, never the file or
// other library code. A changed table must be reviewed again; app code added
// to the bundle remains covered by the same scan.
const LINKIFY_TLDS_SHA256 = 'b66082064d6f1e9257e7fe609e6ab0ca4d10371ede1dc328a67c550ac07ba825';
function withoutKnownSuffixData(source, rel) {
  if (rel !== 'tiptap-bundle-built.js') return source;
  return source.replace(/var encodedTlds = ("[^"\n]*");/g, (declaration, literal) =>
    createHash('sha256').update(literal).digest('hex') === LINKIFY_TLDS_SHA256
      ? 'var encodedTlds = "";' : declaration);
}

function offenders(root, allowed) {
  return jsFiles(root)
    .map((file) => path.relative(root, file).split(path.sep).join('/'))
    .filter((rel) => !allowed.includes(rel) && !GENERATED.includes(rel))
    .filter((rel) => withoutKnownSuffixData(fs.readFileSync(path.join(root, rel), 'utf8'), rel).includes('estate'));
}

describe('no estate in client code', () => {
  test('src/js has no estate logic outside the pinned vendor data literal', () => {
    expect(ALLOWED).toEqual([]);
    expect(offenders(SRC_JS, ALLOWED)).toEqual([]);
  });

  test('the vendor-data correction cannot hide new bundle code or a changed literal', () => {
    const name = 'tiptap-bundle-built.js';
    const { declaration } = require('../fixtures/linkify-encoded-tlds.json');
    expect(declaration).toContain('estate');
    expect(withoutKnownSuffixData(declaration, name)).not.toContain('estate');
    expect(withoutKnownSuffixData(declaration + "\nif (makeup.key === 'estate') {}", name)).toContain('estate');
    expect(withoutKnownSuffixData(declaration.replace('aaa', 'aab'), name)).toContain('estate');
    expect(withoutKnownSuffixData(declaration, 'app.js')).toContain('estate');
  });

  test('the Implementation Assurance page is gone', () => {
    DELETED_PAGE_FILES.forEach((rel) => expect(fs.existsSync(path.join(SRC_JS, rel))).toBe(false));
    expect(fs.existsSync(path.join(SRC_JS, '..', 'implementation-assurance.html'))).toBe(false);
  });

  test('the scan reports a file that names it (control arm)', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'no-estate-'));
    try {
      fs.mkdirSync(path.join(dir, 'shared'));
      fs.writeFileSync(path.join(dir, 'shared', 'bad.js'), "if (makeup.key === 'estate') {}\n");
      fs.writeFileSync(path.join(dir, 'ok.js'), "var likeState = 1;\n");
      fs.writeFileSync(path.join(dir, 'allowed.js'), "// estate\n");
      expect(offenders(dir, ['allowed.js'])).toEqual(['shared/bad.js']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
