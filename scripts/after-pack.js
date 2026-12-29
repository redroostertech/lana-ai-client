'use strict';

/**
 * electron-builder afterPack hook: checks the packed app's Pip and engine against their pins
 * (scripts/local-ai-pins.js checkPackaged), and on Windows the Visual C++ runtime beside the exe
 * and every packed file that imports it (scripts/vc-runtime.js checkPackaged), before any
 * installer is made or anything is signed.
 */

const { Arch } = require('builder-util');
const { checkPackaged } = require('./local-ai-pins');
const vcRuntime = require('./vc-runtime');

async function afterPack(context) {
  if (!['darwin', 'mas', 'win32', 'linux'].includes(context.electronPlatformName)) {return;}
  const problems = checkPackaged({
    resourcesDir: context.packager.getResourcesDir(context.appOutDir),
    platformName: context.electronPlatformName,
    archName: Arch[context.arch],
    pipPin: require('../pip/pip-pin.json'),
    enginePin: require('../engine/engine-pin.json')
  });
  problems.push(...vcRuntime.checkPackaged({
    appOutDir: context.appOutDir,
    platformName: context.electronPlatformName,
    pin: require('../vc-runtime/vc-runtime-pin.json')
  }));
  if (problems.length) {throw new Error(problems.join(' '));}
}

module.exports = afterPack;
module.exports.default = afterPack;
