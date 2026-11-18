'use strict';

/**
 * Packaged builds trust only the production release key (updates contract section 6):
 * the electron bundle a release build packages must not contain the dev key, and the
 * trust list it carries is exactly lana-release-prod.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');
const { bundleOptions } = require('../../scripts/bundle-electron');

const DEV_KEY_BODY = 'MCowBQYDK2VwAyEALXGbJRlQoGhwQRrg/58RKspHyns3Vi5qQVQh7TkRSbE=';

async function bundled(options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lana-keys-bundle-'));
  const out = path.join(dir, 'electron-update-decision.js');
  try {
    await esbuild.build({ ...bundleOptions('electron-update-decision.js', out, options), logLevel: 'silent' });
    const text = fs.readFileSync(out, 'utf8');
    // Load the bundle on its own (no electron needed) and read the trust list it carries.
    const mod = require(out);
    return { text, ids: Object.keys(mod.TRUSTED_KEYS) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a packaged release build trusts only lana-release-prod and carries no dev key', async () => {
  const { text, ids } = await bundled({ trustDevKey: false });
  expect(ids).toEqual(['lana-release-prod']);
  expect(text).not.toContain('lana-release-dev');
  expect(text).not.toContain(DEV_KEY_BODY);
});

test('by default (no LANA_TRUST_DEV_RELEASE_KEY) the bundle is the release one', async () => {
  const saved = process.env.LANA_TRUST_DEV_RELEASE_KEY;
  delete process.env.LANA_TRUST_DEV_RELEASE_KEY;
  try {
    expect((await bundled()).ids).toEqual(['lana-release-prod']);
  } finally {
    if (saved !== undefined) process.env.LANA_TRUST_DEV_RELEASE_KEY = saved;
  }
});

test('an internal test build may keep the dev key, on purpose only', async () => {
  expect((await bundled({ trustDevKey: true })).ids).toEqual(['lana-release-prod', 'lana-release-dev']);
});

test('a copy run from source trusts both, so dev-signed releases verify there', () => {
  expect(Object.keys(require('../../electron-release-keys').TRUSTED_KEYS)).toEqual(['lana-release-prod', 'lana-release-dev']);
});
