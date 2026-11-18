/**
 * The desktop app's update decisions (updates contract section 6). Pure: no Electron,
 * no network, so every rule is unit tested (tests/unit/electron-update-decision.test.js).
 *
 * The portal's version-check names the app version paired with the release the firm's
 * backend runs and relays that release's signed manifest (Amendment A1: manifest.json is
 * canonical JSON, manifest.json.sig the detached Ed25519 signature over those bytes, base64,
 * manifest.json.key the key id). This module trusts only the signed manifest:
 *
 *   - the signature must verify under a key baked into the app (the release keys);
 *   - the answer's version, installer URL and sha256 must be the manifest's own for this
 *     computer's platform, so the app never installs anything the release does not name and
 *     never a version newer than the firm's backend release pairs with;
 *   - an older version is installed only when the answer says rollback (no downgrades);
 *   - the update is required when this app is below the manifest's client.min_version.
 */
'use strict';

const crypto = require('crypto');
const semver = require('semver');

/**
 * Release signing keys, the same as LANA-AI infra/lib/release/verify.js TRUSTED_KEYS.
 * Rotation adds the new key here in one app release before signing with it.
 */
const TRUSTED_KEYS = Object.freeze({
  'lana-release-prod': [
    '-----BEGIN PUBLIC KEY-----',
    'MCowBQYDK2VwAyEAr+t483lYkLZOioFuJcKifU8PtwIYliLSzaPgwK4vzAU=',
    '-----END PUBLIC KEY-----'
  ].join('\n'),
  'lana-release-dev': [
    '-----BEGIN PUBLIC KEY-----',
    'MCowBQYDK2VwAyEALXGbJRlQoGhwQRrg/58RKspHyns3Vi5qQVQh7TkRSbE=',
    '-----END PUBLIC KEY-----'
  ].join('\n')
});

const SHA256 = /^[0-9a-f]{64}$/;

/** Sorted keys, no whitespace: the bytes the release is signed over (canonical-json.js). */
function canonicalize(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** Node's platform key, as the manifest's client.installers use it ("darwin-arm64"). */
function platformKey(platform = process.platform, arch = process.arch) {
  return `${platform}-${arch}`;
}

/**
 * Verify a release manifest's three published files.
 * @param {{json: string, sig: string, key: string}|null} files
 * @param {Object<string,string>} [trustedKeys]
 * @returns {{valid: true, manifest: object, keyId: string}|{valid: false, error: string}}
 */
function verifyManifestFiles(files, trustedKeys = TRUSTED_KEYS) {
  if (!files || typeof files.json !== 'string' || !files.json) return { valid: false, error: 'no manifest' };
  const keyId = String(files.key || '').trim();
  if (!Object.prototype.hasOwnProperty.call(trustedKeys, keyId)) return { valid: false, error: `unknown key "${keyId}"` };
  let manifest;
  try {
    manifest = JSON.parse(files.json);
  } catch (_) {
    return { valid: false, error: 'manifest is not JSON' };
  }
  if (!manifest || typeof manifest !== 'object' || 'sig' in manifest) return { valid: false, error: 'manifest is malformed' };
  if (canonicalize(manifest) !== files.json) return { valid: false, error: 'manifest is not canonical' };
  try {
    const ok = crypto.verify(null, Buffer.from(files.json, 'utf8'), crypto.createPublicKey(trustedKeys[keyId]),
      Buffer.from(String(files.sig || '').trim(), 'base64'));
    return ok ? { valid: true, manifest, keyId } : { valid: false, error: 'signature does not match' };
  } catch (error) {
    return { valid: false, error: error.message };
  }
}

/**
 * What to do with a version-check answer.
 *
 * @param {object} input
 * @param {string} input.currentVersion   this app's version
 * @param {string} input.platformKey      "darwin-arm64"
 * @param {object|null} input.answer      the portal's reply
 * @param {Object<string,string>} [input.trustedKeys]
 * @returns {{action: 'none'|'download', reason: string, required: boolean, rollback: boolean,
 *            target: {version: string, url: string, sha256: string, bytes: number|null}|null,
 *            release: string|null, notes: string|null, error?: string}}
 */
function decideUpdate({ currentVersion, platformKey: key, answer, trustedKeys = TRUSTED_KEYS }) {
  const result = (action, reason, extra = {}) => ({
    action, reason, required: false, rollback: false, target: null, release: null, notes: null, ...extra
  });
  if (!answer || !answer.version) return result('none', 'up_to_date');
  if (!semver.valid(answer.version) || !semver.valid(currentVersion)) return result('none', 'invalid');

  const verified = verifyManifestFiles(answer.manifest, trustedKeys);
  if (!verified.valid) return result('none', 'unverified', { error: verified.error });
  const client = verified.manifest.client || {};
  const installer = client.installers && client.installers[key];
  if (!installer || client.version !== answer.version || installer.url !== answer.url || installer.sha256 !== answer.sha256
    || !SHA256.test(String(installer.sha256)) || !/^https:\/\//.test(String(installer.url))) {
    return result('none', 'mismatch');
  }

  const extra = {
    release: verified.manifest.version || null,
    notes: verified.manifest.notes || null,
    target: {
      version: client.version,
      url: installer.url,
      sha256: installer.sha256,
      bytes: Number.isFinite(installer.bytes) ? installer.bytes : null
    }
  };
  if (semver.eq(client.version, currentVersion)) return result('none', 'up_to_date', { release: extra.release });
  const rollback = semver.lt(client.version, currentVersion);
  if (rollback && answer.rollback !== true) return result('none', 'no_downgrade', { release: extra.release });

  const required = !rollback && Boolean(client.min_version) && semver.valid(client.min_version) !== null
    && semver.lt(currentVersion, client.min_version);
  return result('download', rollback ? 'rollback' : 'update', { ...extra, required, rollback });
}

/**
 * Restart overnight to install a downloaded update, only while nobody is using the computer.
 * @param {object} input
 * @param {Date} input.now
 * @param {number} input.idleSeconds         seconds since the last keyboard or mouse input
 * @param {number} [input.minIdleSeconds]    default 30 minutes
 * @param {number} [input.fromHour]          local hour the window opens, default 1 (1 AM)
 * @param {number} [input.toHour]            local hour it closes, default 5 (5 AM)
 */
function overnightRestartDue({ now, idleSeconds, minIdleSeconds = 30 * 60, fromHour = 1, toHour = 5 }) {
  const hour = now.getHours();
  return hour >= fromHour && hour < toHour && Number(idleSeconds) >= minIdleSeconds;
}

module.exports = { TRUSTED_KEYS, canonicalize, platformKey, verifyManifestFiles, decideUpdate, overnightRestartDue };
