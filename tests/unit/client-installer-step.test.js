'use strict';

/**
 * The installer release step (scripts/release-steps/client-installer.sh) refuses
 * with exit 2, before building anything, when an input or a signing credential is
 * missing. Signing is never skipped. Only refusal paths run here; nothing builds.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const STEP = path.resolve(__dirname, '../../scripts/release-steps/client-installer.sh');
let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'client-step-'));
  fs.writeFileSync(path.join(dir, 'parts.txt'), 'macos-arm64/pip https://example.invalid/pip.tar.gz\nwindows-x64/pip https://example.invalid/pip.tar.gz\n');
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function step(args, env) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CSC_|APPLE_|LANA_)/.test(k)));
  const r = spawnSync('bash', [STEP, ...args], { encoding: 'utf8', env: { ...clean, ...env } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
const parts = () => ({ LANA_CLIENT_PARTS_URLS: path.join(dir, 'parts.txt') });

test.each([
  ['no parts list', ['--target', 'darwin-arm64'], {}, 'LANA_CLIENT_PARTS_URLS is not set'],
  ['a parts list without the target', ['--target', 'linux-x64'], 'parts', 'names no parts for linux-x64'],
  ['an unknown target', ['--target', 'macos-arm64'], 'parts', 'unknown target macos-arm64'],
  ['Windows without the certificate thumbprint', ['--target', 'win32-x64'], 'parts', 'LANA_WIN_CERT_SHA1 is not set'],
  ['no --out', ['--target', 'win32-x64'], 'parts', 'usage']
])('%s: exit 2, nothing built', (label, args, env, message) => {
  const withOut = label === 'no --out' ? args : [...args, '--out', path.join(dir, 'out')];
  const r = step(withOut, env === 'parts' ? parts() : env);
  expect(r.status).toBe(2);
  expect(r.out).toContain(message);
  expect(fs.existsSync(path.join(dir, 'out'))).toBe(false);
});

const onMac = process.platform === 'darwin' ? test : test.skip;
onMac('a Mac build without its Developer ID identity or notarization profile refuses (exit 2)', () => {
  const out = ['--target', 'darwin-arm64', '--out', path.join(dir, 'out')];
  expect(step(out, parts())).toMatchObject({ status: 2, out: expect.stringContaining('CSC_NAME is not set') });
  expect(step(out, { ...parts(), CSC_NAME: 'Developer ID Application: Nobody (X)' }))
    .toMatchObject({ status: 2, out: expect.stringContaining('APPLE_KEYCHAIN_PROFILE is not set') });
});
