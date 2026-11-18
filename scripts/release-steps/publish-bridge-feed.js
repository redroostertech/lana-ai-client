#!/usr/bin/env node
'use strict';

/*
 * publish-bridge-feed.js
 * ---------------------------------------------------------------------------
 * The ONE-TIME bridge feed for desktop apps released before the pinned updater.
 *
 * Those apps ask the portal's version-check, read `latest_version`, and then
 * download whatever https://releases.lanaai.io/client/latest*.yml names. The
 * pinned updater never reads those feeds. So the top-level feeds are written
 * exactly once, pinned to the FIRST app version that has the pinned updater
 * (the bridge version), and never moved after that. Old apps take that one
 * update; from then on every app installs the version its firm's release names.
 *
 * Input: the version's own feeds, staged by scripts/stage-client-release.js at
 *   <stage>/client/<version>/feeds/latest*.yml
 * Output (not uploaded, printed):
 *   <out>/client/latest-mac.yml, latest.yml, latest-linux*.yml   pinned to <version>
 *   <out>/client/BRIDGE.json   { version, written_at }: the record that the bridge
 *                              exists; a later run for another version is refused.
 * The portal must name the same version in LANA_CLIENT_BRIDGE_VERSION.
 *
 * USAGE:
 *   node scripts/release-steps/publish-bridge-feed.js --version 4.2.0 [--stage dist/r2] [--out dist/r2-bridge]
 * ---------------------------------------------------------------------------
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const BUCKET = 'lana-releases';
const SEMVER = /^\d+\.\d+\.\d+$/;

/**
 * @param {{version: string, stage: string, out: string, now?: () => Date}} options
 * @returns {{out: string, keys: string[]}}
 */
function writeBridge({ version, stage, out, now = () => new Date() }) {
  if (!SEMVER.test(String(version || ''))) throw new Error(`--version must be MAJOR.MINOR.PATCH, got "${version}"`);
  const record = path.join(out, 'client', 'BRIDGE.json');
  if (fs.existsSync(record)) {
    const existing = JSON.parse(fs.readFileSync(record, 'utf8'));
    if (existing.version !== version) {
      throw new Error(`The bridge is already pinned to ${existing.version}; it is written once and never moved`);
    }
  }
  const feedsDir = path.join(stage, 'client', version, 'feeds');
  const names = fs.existsSync(feedsDir) ? fs.readdirSync(feedsDir).filter((n) => /^latest[^/]*\.yml$/.test(n)) : [];
  if (!names.length) throw new Error(`No staged feeds for ${version} in ${feedsDir}. Stage the release first.`);

  const keys = [];
  fs.mkdirSync(path.join(out, 'client'), { recursive: true });
  names.sort().forEach((name) => {
    const body = fs.readFileSync(path.join(feedsDir, name), 'utf8');
    const feed = yaml.load(body);
    if (!feed || String(feed.version) !== version) {
      throw new Error(`${name} is version ${feed && feed.version}, not ${version}`);
    }
    (feed.files || []).forEach((f) => {
      if (!String(f.url || '').startsWith(`${version}/`)) throw new Error(`${name} lists ${f.url}, outside ${version}/`);
    });
    fs.writeFileSync(path.join(out, 'client', name), body);
    keys.push(`client/${name}`);
  });
  fs.writeFileSync(record, JSON.stringify({ version, written_at: now().toISOString() }, null, 2));
  keys.push('client/BRIDGE.json');
  return { out, keys };
}

/** The upload the owner runs once: printed, never executed here. */
function printUpload({ out, keys }, log = console.log) {
  log('');
  log(`Bridge feed upload (NOT run): ${out}`);
  log('Upload once, after the bridge version folder itself is uploaded. Never upload client/latest*.yml again.');
  keys.forEach((k) => log(`  ${k}`));
  log('For example:');
  log(`  aws s3 cp "${path.join(out, 'client')}" s3://${BUCKET}/client/ --recursive --cache-control no-cache --endpoint-url "$R2_ENDPOINT"`);
}

function main(argv) {
  const args = { version: null, stage: 'dist/r2', out: 'dist/r2-bridge' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--version') args.version = argv[++i];
    else if (argv[i] === '--stage') args.stage = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
  }
  const result = writeBridge({ version: args.version, stage: path.resolve(args.stage), out: path.resolve(args.out) });
  printUpload(result);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`publish-bridge-feed: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { writeBridge, printUpload };
