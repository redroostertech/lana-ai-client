'use strict';

/**
 * The client section of the release manifest, written from a finished build:
 * one updater file per platform, its URL in the staged layout, sha256, size,
 * signature status, and the parts this checkout's pins packaged.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { clientReleaseSection } = require('../../scripts/write-client-release-section');

const REPO = path.resolve(__dirname, '../..');
const NAMES = ['LanaAI--genesis--4.2.0-arm64.zip', 'LanaAI--genesis--4.2.0-x64.zip', 'LanaAI--genesis--4.2.0-setup.exe', 'LanaAI--genesis--4.2.0.AppImage'];
let dist;
beforeEach(() => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), 'client-section-'));
  for (const n of NAMES) {fs.writeFileSync(path.join(dist, n), `bytes of ${n}`);}
  // Files that are not updater files are ignored.
  fs.writeFileSync(path.join(dist, 'LanaAI--genesis--4.2.0-arm64.dmg'), 'dmg');
  fs.mkdirSync(path.join(dist, 'r2', 'client', '4.2.0'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'r2', 'client', '4.2.0', NAMES[0]), 'staged copy');
});
afterEach(() => { fs.rmSync(dist, { recursive: true, force: true }); });

test('lists the four updater files with URL, sha256, size and signature status, and the packaged parts', () => {
  const s = clientReleaseSection({ dist, version: '4.2.0', commit: 'a'.repeat(40), signed: ['darwin-arm64', 'darwin-x64', 'win32-x64'], root: REPO });
  expect(s.installers['win32-x64']).toEqual({
    url: 'https://releases.lanaai.io/client/4.2.0/LanaAI--genesis--4.2.0-setup.exe',
    sha256: crypto.createHash('sha256').update(`bytes of ${NAMES[2]}`).digest('hex'),
    bytes: `bytes of ${NAMES[2]}`.length,
    signed: true
  });
  expect(s.installers['linux-x64'].signed).toBe(false);
  expect(s.parts).toEqual({
    pip: JSON.parse(fs.readFileSync(path.join(REPO, 'pip/pip-pin.json'), 'utf8')).build,
    engine: JSON.parse(fs.readFileSync(path.join(REPO, 'engine/engine-pin.json'), 'utf8')).commit,
    redactor: JSON.parse(fs.readFileSync(path.join(REPO, 'redactor/redactor-pin.json'), 'utf8')).version,
    editor: JSON.parse(fs.readFileSync(path.join(REPO, 'editor/editor.lock.json'), 'utf8')).commit
  });
});

test('a missing installer or a short commit is refused', () => {
  fs.rmSync(path.join(dist, NAMES[2]));
  expect(() => clientReleaseSection({ dist, version: '4.2.0', commit: 'a'.repeat(40), root: REPO })).toThrow('win32-x64: expected one installer ending -4.2.0-setup.exe');
  expect(() => clientReleaseSection({ dist, version: '4.2.0', commit: 'abc', root: REPO })).toThrow('40-hex');
});
