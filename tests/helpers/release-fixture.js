'use strict';

/**
 * A test release: an Ed25519 key made for the test, a lana.release/v1 manifest's client
 * section, and the three published files signed with that key (Amendment A1). Nothing here
 * is a real release key.
 */
const crypto = require('crypto');
const { canonicalize } = require('../../electron-update-decision');

function testKey(keyId = 'lana-release-test') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { keyId, privateKey, trustedKeys: { [keyId]: publicKey.export({ type: 'spki', format: 'pem' }) } };
}

function manifest({ version = '3.1.0', client = {} } = {}) {
  return {
    schema: 'lana.release/v1',
    version,
    notes: 'Faster search.',
    client: {
      version: '4.2.0',
      min_version: '4.1.0',
      installers: {
        'darwin-arm64': { url: 'https://releases.lanaai.io/client/4.2.0/LanaAI-4.2.0-arm64-mac.zip', sha256: 'a'.repeat(64), bytes: 10, signed: true },
        'win32-x64': { url: 'https://releases.lanaai.io/client/4.2.0/LanaAI-Setup-4.2.0.exe', sha256: 'b'.repeat(64), bytes: 11, signed: true }
      },
      ...client
    }
  };
}

function sign(m, key) {
  const json = canonicalize(m);
  return { json, sig: crypto.sign(null, Buffer.from(json), key.privateKey).toString('base64'), key: `${key.keyId}\n` };
}

/** The portal's version-check answer for a platform, as routes/lana-ai.js shapes it. */
function answerFor(m, key, platformKey, extra = {}) {
  const installer = m.client.installers[platformKey];
  return { version: m.client.version, url: installer.url, sha256: installer.sha256, bytes: installer.bytes, required: false, rollback: false, manifest: sign(m, key), ...extra };
}

module.exports = { testKey, manifest, sign, answerFor };
