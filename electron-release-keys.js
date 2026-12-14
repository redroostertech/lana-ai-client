/**
 * Release signing keys the app trusts (updates contract section 6). Packaged builds trust
 * ONLY lana-release-prod: the dev key lives in electron-release-keys-dev.js, which
 * scripts/bundle-electron.js replaces with an empty module in every packaged build (unless
 * an internal test build sets LANA_TRUST_DEV_RELEASE_KEY=1). A copy run from source and the
 * tests load it, so dev-signed releases verify there. Matches LANA-AI verify.js.
 */
'use strict';

const PROD = Object.freeze({
  'lana-release-prod': [
    '-----BEGIN PUBLIC KEY-----',
    'MCowBQYDK2VwAyEAr+t483lYkLZOioFuJcKifU8PtwIYliLSzaPgwK4vzAU=',
    '-----END PUBLIC KEY-----'
  ].join('\n')
});

let dev = {};
try {
  // eslint-disable-next-line global-require
  dev = require('./electron-release-keys-dev') || {};
} catch (_) {
  dev = {};
}

const TRUSTED_KEYS = Object.freeze({ ...PROD, ...dev });

module.exports = { TRUSTED_KEYS, PROD_KEY_IDS: Object.freeze(Object.keys(PROD)) };
