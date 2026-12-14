#!/usr/bin/env node
'use strict';

/**
 * The client section of the release manifest (lana.release/v1 `client`), from a
 * finished, signed build: for each platform the installer the app updates
 * itself with (electron-updater's file: the mac .zip, the Windows -setup.exe,
 * the Linux .AppImage), its URL under https://releases.lanaai.io/client/<version>/
 * (the layout scripts/stage-client-release.js writes), sha256 and size, and
 * whether CI verified its signature. Also the client commit and the parts the
 * installers packaged (from this checkout's pin files).
 *
 * LANA-AI's assemble step (scripts/release/steps/assemble-release-inputs.sh) runs this on the collected installers and reads the file it writes
 * (client-release-section.json) and passes it to write-release-inputs.js.
 *
 *   node scripts/write-client-release-section.js --dist <dir with the built files>
 *     --commit <this repo's commit> --signed darwin-arm64,darwin-x64,win32-x64
 *     [--version 4.2.0] --out client-release-section.json
 *
 * --signed lists the platforms whose signature CI checked (codesign/spctl for the
 * Mac app, Get-AuthenticodeSignature for the Windows installer). Linux installers
 * carry no OS signature; their integrity is the sha256 in the signed manifest.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PUBLIC_BASE } = require('./stage-client-release');

const ROOT = path.resolve(__dirname, '..');
const PLATFORMS = Object.freeze({
  'darwin-arm64': (v) => `-${v}-arm64.zip`,
  'darwin-x64': (v) => `-${v}-x64.zip`,
  'win32-x64': (v) => `-${v}-setup.exe`,
  'linux-x64': (v) => `-${v}.AppImage`
});

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function filesUnder(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!/unpacked$|\.app$|^r2$/.test(e.name)) {out.push(...filesUnder(full));}
    } else {out.push(full);}
  }
  return out;
}

/**
 * @returns {Object} { schema, version, client_commit, installers, parts }
 * @throws {Error} When an installer is missing, appears twice, or the commit is not 40 hex.
 */
function clientReleaseSection({ dist, version, commit, signed = [], root = ROOT }) {
  if (!/^[0-9a-f]{40}$/.test(commit || '')) {throw new Error('--commit must be the full 40-hex client commit');}
  const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  const v = version || read('package.json').version;
  const files = filesUnder(dist);
  const installers = {};
  for (const [platform, suffix] of Object.entries(PLATFORMS)) {
    const hits = files.filter((f) => path.basename(f).endsWith(suffix(v)));
    if (hits.length !== 1) {
      throw new Error(`${platform}: expected one installer ending ${suffix(v)} in ${dist}, found ${hits.length}`);
    }
    const name = path.basename(hits[0]);
    installers[platform] = {
      url: `${PUBLIC_BASE}${v}/${name}`,
      sha256: sha256File(hits[0]),
      bytes: fs.statSync(hits[0]).size,
      signed: signed.includes(platform)
    };
  }
  return {
    schema: 'lana.release.client-section/v1',
    version: v,
    client_commit: commit,
    installers,
    parts: {
      pip: read('pip/pip-pin.json').build,
      engine: read('engine/engine-pin.json').commit,
      redactor: read('redactor/redactor-pin.json').version,
      editor: read('editor/editor.lock.json').commit
    }
  };
}

if (require.main === module) {
  try {
    const argv = process.argv.slice(2);
    const opts = { signed: [] };
    for (let i = 0; i < argv.length; i += 2) {
      const [k, val] = [argv[i], argv[i + 1]];
      if (val === undefined) {throw new Error(`${k} needs a value`);}
      if (k === '--dist') {opts.dist = path.resolve(val);}
      else if (k === '--commit') {opts.commit = val;}
      else if (k === '--version') {opts.version = val;}
      else if (k === '--signed') {opts.signed = val.split(',').map((s) => s.trim()).filter(Boolean);}
      else if (k === '--out') {opts.out = val;}
      else {throw new Error(`unknown argument ${k}`);}
    }
    if (!opts.dist || !opts.out) {throw new Error('--dist and --out are required');}
    const section = clientReleaseSection(opts);
    fs.writeFileSync(opts.out, `${JSON.stringify(section, null, 2)}\n`);
    console.log(`client section: ${section.version}, ${Object.keys(section.installers).length} installers, signed: ${opts.signed.join(', ') || 'none'}`);
  } catch (error) {
    console.error(`client section: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { PLATFORMS, clientReleaseSection };
