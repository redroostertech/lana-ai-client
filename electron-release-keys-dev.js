/**
 * The dev/QA release key, trusted only by copies run from source, tests and internal test
 * builds. Packaged release builds never contain this file (scripts/bundle-electron.js).
 */
'use strict';

module.exports = Object.freeze({
  'lana-release-dev': [
    '-----BEGIN PUBLIC KEY-----',
    'MCowBQYDK2VwAyEALXGbJRlQoGhwQRrg/58RKspHyns3Vi5qQVQh7TkRSbE=',
    '-----END PUBLIC KEY-----'
  ].join('\n')
});
