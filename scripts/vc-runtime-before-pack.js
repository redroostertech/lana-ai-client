'use strict';

/**
 * Refuses to package a Windows app without the pinned Microsoft Visual C++ runtime files in
 * build/vc-runtime (vc-runtime/vc-runtime-pin.json; placed by scripts/fetch-vc-runtime.js).
 * electron-builder.client.json win.extraFiles puts them beside the app's exe; without them the
 * app or its local engine may not start on a Windows computer without the VC++ redistributable.
 * macOS and Linux packages carry no such files.
 */

const path = require('path');
const { checkStaged } = require('./vc-runtime');

async function beforePack(context) {
  const problems = checkStaged({ root: path.resolve(__dirname, '..'), platformName: context.electronPlatformName, pin: require('../vc-runtime/vc-runtime-pin.json') });
  if (problems.length) {throw new Error(problems.join(' '));}
}

module.exports = beforePack;
module.exports.default = beforePack;
