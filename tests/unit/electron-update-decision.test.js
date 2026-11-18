'use strict';

/** The app's update decisions (electron-update-decision.js): what to download, when to block, no downgrade, never ahead. */
const crypto = require('crypto');
const D = require('../../electron-update-decision');
const { testKey, manifest, sign, answerFor } = require('../helpers/release-fixture');

const key = testKey();
const mac = 'darwin-arm64';
const decide = (currentVersion, answer, platformKey = mac) => D.decideUpdate({ currentVersion, platformKey, answer, trustedKeys: key.trustedKeys });

describe('verifyManifestFiles', () => {
  test('a manifest signed by a trusted key verifies', () => {
    const r = D.verifyManifestFiles(sign(manifest(), key), key.trustedKeys);
    expect(r.valid).toBe(true);
    expect(r.manifest.version).toBe('3.1.0');
  });

  test('an edited manifest, an unknown key or a non-canonical file is refused', () => {
    const files = sign(manifest(), key);
    expect(D.verifyManifestFiles({ ...files, json: files.json.replace('4.2.0', '4.9.0') }, key.trustedKeys).valid).toBe(false);
    expect(D.verifyManifestFiles({ ...files, key: 'someone-else' }, key.trustedKeys).valid).toBe(false);
    const pretty = JSON.stringify(manifest(), null, 2);
    const sig = crypto.sign(null, Buffer.from(pretty), key.privateKey).toString('base64');
    expect(D.verifyManifestFiles({ json: pretty, sig, key: key.keyId }, key.trustedKeys)).toMatchObject({ valid: false, error: 'manifest is not canonical' });
  });

  test('the release keys are the app\'s default trust (dev only in source and test builds)', () => {
    expect(Object.keys(D.TRUSTED_KEYS)).toContain('lana-release-prod');
    expect(D.verifyManifestFiles(sign(manifest(), key)).valid).toBe(false);
  });
});

describe('decideUpdate: what to download', () => {
  test('an older app downloads exactly the manifest installer for this platform', () => {
    const d = decide('4.1.0', answerFor(manifest(), key, mac));
    expect(d).toMatchObject({ action: 'download', reason: 'update', required: false, rollback: false, release: '3.1.0' });
    expect(d.target).toEqual({ version: '4.2.0', url: 'https://releases.lanaai.io/client/4.2.0/LanaAI-4.2.0-arm64-mac.zip', sha256: 'a'.repeat(64), bytes: 10 });
  });

  test('the Windows computer gets the Windows installer', () => {
    expect(decide('4.1.0', answerFor(manifest(), key, 'win32-x64'), 'win32-x64').target.url).toMatch(/Setup-4\.2\.0\.exe$/);
  });

  test('no answer or no version: nothing to do', () => {
    expect(decide('4.1.0', null).action).toBe('none');
    expect(decide('4.1.0', { version: null }).reason).toBe('up_to_date');
  });

  test('the same version: up to date', () => {
    expect(decide('4.2.0', answerFor(manifest(), key, mac))).toMatchObject({ action: 'none', reason: 'up_to_date' });
  });

  test('an answer without a valid signed manifest is never downloaded', () => {
    const answer = answerFor(manifest(), key, mac);
    expect(decide('4.1.0', { ...answer, manifest: null })).toMatchObject({ action: 'none', reason: 'unverified' });
    expect(decide('4.1.0', { ...answer, manifest: { ...answer.manifest, sig: 'AAAA' } }).reason).toBe('unverified');
  });

  test('an installer URL or checksum the manifest does not name is refused', () => {
    const answer = answerFor(manifest(), key, mac);
    expect(decide('4.1.0', { ...answer, url: 'https://evil.example/LanaAI.zip' }).reason).toBe('mismatch');
    expect(decide('4.1.0', { ...answer, sha256: 'c'.repeat(64) }).reason).toBe('mismatch');
  });

  test('a computer the release has no installer for gets nothing', () => {
    expect(decide('4.1.0', answerFor(manifest(), key, mac), 'linux-x64').reason).toBe('mismatch');
  });

  test('an http installer is refused even when signed', () => {
    const m = manifest({ client: { installers: { [mac]: { url: 'http://releases.lanaai.io/a.zip', sha256: 'a'.repeat(64), bytes: 1, signed: true } } } });
    expect(decide('4.1.0', answerFor(m, key, mac)).reason).toBe('mismatch');
  });
});

describe('decideUpdate: never ahead of the backend', () => {
  test('a version newer than the release pairs with is refused', () => {
    const answer = { ...answerFor(manifest(), key, mac), version: '4.3.0' };
    expect(decide('4.1.0', answer)).toMatchObject({ action: 'none', reason: 'mismatch' });
  });
});

describe('decideUpdate: when to block', () => {
  test('below the release min_version: required (blocks use)', () => {
    expect(decide('4.0.9', answerFor(manifest(), key, mac))).toMatchObject({ action: 'download', required: true });
  });

  test('required comes from the signed manifest, not the answer flag', () => {
    expect(decide('4.1.0', answerFor(manifest(), key, mac, { required: true })).required).toBe(false);
  });
});

describe('decideUpdate: no downgrade', () => {
  test('a newer app stays as it is', () => {
    expect(decide('4.3.0', answerFor(manifest(), key, mac))).toMatchObject({ action: 'none', reason: 'no_downgrade' });
  });

  test('unless the firm is rolled back: then the older paired version, never required', () => {
    expect(decide('4.3.0', answerFor(manifest(), key, mac, { rollback: true }))).toMatchObject({ action: 'download', reason: 'rollback', rollback: true, required: false });
  });
});

describe('overnightRestartDue', () => {
  const at = (h, m = 0) => new Date(2026, 10, 18, h, m);
  test('between 1 and 5 AM after 30 idle minutes', () => {
    expect(D.overnightRestartDue({ now: at(2), idleSeconds: 1800 })).toBe(true);
    expect(D.overnightRestartDue({ now: at(2), idleSeconds: 600 })).toBe(false);
    expect(D.overnightRestartDue({ now: at(0, 59), idleSeconds: 99999 })).toBe(false);
    expect(D.overnightRestartDue({ now: at(5), idleSeconds: 99999 })).toBe(false);
    expect(D.overnightRestartDue({ now: at(14), idleSeconds: 99999 })).toBe(false);
  });
});
