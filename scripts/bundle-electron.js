#!/usr/bin/env node
/**
 * Bundle Electron main process files with esbuild
 * This creates standalone bundles that don't require node_modules at runtime
 */

const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');

const rootDir = path.join(__dirname, '..');
const distDir = path.join(rootDir, 'electron-dist');


// Files to bundle
const entryPoints = [
  'electron-main.js',
  'electron-preload.js',
  'screen-voice-preload.js',
  'electron-discovery.js',
  'electron-storage.js',
  'electron-updater-custom.js',
  'electron-logger.js'
];

/**
 * Packaged builds trust only the production release key: the dev key's module is replaced
 * with an empty one (electron-release-keys.js). An internal test build may keep it with
 * LANA_TRUST_DEV_RELEASE_KEY=1.
 */
function releaseKeyPlugin({ trustDevKey = process.env.LANA_TRUST_DEV_RELEASE_KEY === '1' } = {}) {
  return {
    name: 'lana-release-keys',
    setup(build) {
      if (trustDevKey) return;
      build.onResolve({ filter: /electron-release-keys-dev(\.js)?$/ }, (args) => ({ path: args.path, namespace: 'lana-no-dev-key' }));
      build.onLoad({ filter: /.*/, namespace: 'lana-no-dev-key' }, () => ({ contents: 'module.exports = {};', loader: 'js' }));
    }
  };
}

/** The esbuild options for one entry file (exported for tests). */
function bundleOptions(entry, outfile, options = {}) {
  return {
    entryPoints: [path.join(rootDir, entry)],
    bundle: true,
    platform: 'node',
    target: 'node20',
    outfile,
    // Native and runtime-loaded modules load from node_modules (LANA Briefs: speech, phone discovery).
    external: ['electron', 'electron-store', 'sherpa-onnx-node', 'bonjour-service'],
    minify: false,
    sourcemap: false,
    plugins: [releaseKeyPlugin(options)],
  };
}

async function bundle() {
  // Ensure dist directory exists
  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }
  console.log('Bundling Electron files...');

  for (const entry of entryPoints) {
    const inputPath = path.join(rootDir, entry);
    const outputPath = path.join(distDir, entry);

    if (!fs.existsSync(inputPath)) {
      console.log(`  Skipping ${entry} (not found)`);
      continue;
    }

    try {
      await esbuild.build(bundleOptions(entry, outputPath));
      console.log(`  Bundled: ${entry}`);
    } catch (error) {
      console.error(`  Error bundling ${entry}:`, error.message);
      process.exit(1);
    }
  }

  // Copy package.json with only essential fields
  const pkg = require(path.join(rootDir, 'package.json'));
  const minPkg = {
    name: pkg.name,
    version: pkg.version,
    main: 'electron-main.js',
    author: pkg.author,
    description: pkg.description,
    // Which product this build is (src/js/brand/lana-brand.js).
    lanaFlavor: pkg.lanaFlavor,
    dependencies: {
      'electron-store': pkg.dependencies['electron-store']
    }
  };
  fs.writeFileSync(
    path.join(distDir, 'package.json'),
    JSON.stringify(minPkg, null, 2)
  );
  console.log('  Created: package.json');

  console.log('Done! Bundled files are in electron-dist/');
}

if (require.main === module) bundle().catch(console.error);

module.exports = { bundleOptions, releaseKeyPlugin };
