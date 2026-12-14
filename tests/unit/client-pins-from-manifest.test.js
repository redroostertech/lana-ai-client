'use strict';

/**
 * The client's pin files are generated from the release manifest
 * (lana.release/v1) and the check fails when one disagrees. Runs on copies of
 * the real pin files in a temporary folder.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { FILES, planClientPins, run } = require('../../scripts/client-pins-from-manifest');

const REPO = path.resolve(__dirname, '../..');
const readRepo = (rel) => JSON.parse(fs.readFileSync(path.join(REPO, rel), 'utf8'));

/** A manifest that matches this checkout's pins, built from them. */
function manifestFromPins() {
  const pip = readRepo(FILES.pip);
  const bin = (target) => ({ url: `https://releases.lanaai.io/vendor/pip/${pip.version}/${pip.build}/lqe-${target}`, sha256: pip.builds[target].sha256, bytes: pip.builds[target].bytes });
  const redactor = readRepo(FILES.redactor);
  return {
    schema: 'lana.release/v1',
    version: '3.0.0',
    source: { lana_cpp: pip.commit, redactor: redactor.commit },
    parts: {
      pip: {
        version: pip.version, tag: pip.tag, build: pip.build,
        binaries: { 'darwin-arm64': bin('macos-arm64'), 'darwin-x64': bin('macos-x64'), 'win32-x64': bin('windows-x64'), 'linux-x64': bin('linux-x64') }
      },
      redactor: { version: redactor.version }
    },
    client: { parts: { editor: readRepo(FILES.editor).commit, engine: readRepo(FILES.engine).commit } }
  };
}

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'client-pins-'));
  for (const rel of Object.values(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.copyFileSync(path.join(REPO, rel), path.join(root, rel));
  }
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

const quiet = { log: () => {}, err: () => {} };
const writeManifest = (m) => {
  const file = path.join(root, 'manifest.json');
  fs.writeFileSync(file, JSON.stringify(m));
  return file;
};

test('the checked-in pins match a manifest built from them (no edits, no problems)', () => {
  expect(planClientPins(manifestFromPins(), { root: REPO })).toEqual({ edits: [], problems: [] });
});

test('a new Pip build: check fails, write regenerates pip-pin.json and the embedding runtime build', () => {
  const m = manifestFromPins();
  m.source.lana_cpp = 'abcdef123456'.padEnd(40, '7');
  m.parts.pip.build = 'abcdef123456';
  m.parts.pip.binaries['win32-x64'] = { url: 'https://releases.lanaai.io/vendor/pip/3.0.0/abcdef123456/lqe-win32-x64.exe', sha256: 'c'.repeat(64), bytes: 42 };
  const file = writeManifest(m);
  const errors = [];
  expect(run({ manifest: file, mode: 'check', root, log: () => {}, err: (l) => errors.push(l) })).toBe(1);
  expect(errors.join('\n')).toContain(`${FILES.pip} disagrees with the manifest (commit, build, builds.windows-x64)`);
  expect(errors.join('\n')).toContain(`${FILES.models} disagrees with the manifest (runtime.build)`);

  expect(run({ manifest: file, mode: 'write', root, ...quiet })).toBe(0);
  const pip = JSON.parse(fs.readFileSync(path.join(root, FILES.pip), 'utf8'));
  expect(pip).toMatchObject({ build: 'abcdef123456', commit: m.source.lana_cpp });
  expect(pip.builds['windows-x64']).toMatchObject({ sha256: 'c'.repeat(64), bytes: 42 });
  expect(pip.cmake).toEqual(readRepo(FILES.pip).cmake);
  expect(fs.readFileSync(path.join(root, FILES.models), 'utf8')).toContain(`runtime: Object.freeze({ name: 'pip', version: '${m.parts.pip.version}', build: 'abcdef123456' })`);
  expect(run({ manifest: file, mode: 'check', root, ...quiet })).toBe(0);
});

test('editor and redactor pins follow the manifest', () => {
  const m = manifestFromPins();
  m.client.parts.editor = 'e'.repeat(40);
  m.source.redactor = 'f'.repeat(40);
  m.parts.redactor.version = '0.3.0';
  expect(run({ manifest: writeManifest(m), mode: 'write', root, ...quiet })).toBe(0);
  expect(JSON.parse(fs.readFileSync(path.join(root, FILES.editor), 'utf8')).commit).toBe('e'.repeat(40));
  expect(JSON.parse(fs.readFileSync(path.join(root, FILES.redactor), 'utf8'))).toMatchObject({ commit: 'f'.repeat(40), version: '0.3.0' });
});

test('a new engine commit is a problem, never written (every platform\'s engine must be rebuilt)', () => {
  const m = manifestFromPins();
  m.client.parts.engine = '1'.repeat(40);
  const errors = [];
  expect(run({ manifest: writeManifest(m), mode: 'write', root, log: () => {}, err: (l) => errors.push(l) })).toBe(1);
  expect(errors.join('\n')).toContain('rebuild every platform\'s engine');
  expect(JSON.parse(fs.readFileSync(path.join(root, FILES.engine), 'utf8')).commit).toBe(readRepo(FILES.engine).commit);
});

test('a manifest missing a client platform\'s Pip binary, or not a release manifest, is refused', () => {
  const m = manifestFromPins();
  delete m.parts.pip.binaries['darwin-x64'];
  expect(planClientPins(m, { root }).problems).toEqual([expect.stringContaining('no Pip binary for darwin-x64')]);
  expect(() => planClientPins({ ...manifestFromPins(), schema: 'other' }, { root })).toThrow('not a lana.release/v1 manifest with schema');
});
