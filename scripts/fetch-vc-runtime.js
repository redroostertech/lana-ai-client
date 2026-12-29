#!/usr/bin/env node
'use strict';

/**
 * Places the Microsoft Visual C++ runtime files the Windows package carries beside its exe
 * (vc-runtime/vc-runtime-pin.json) in build/vc-runtime. Build time only; the app never downloads
 * them. Run on the computer that packages the Windows installer, before electron-builder; the
 * package step refuses a Windows build without them (scripts/vc-runtime-before-pack.js) and checks
 * the packed app again (scripts/after-pack.js).
 *
 *   node scripts/fetch-vc-runtime.js                      download the pinned VC_redist.x64.exe
 *   node scripts/fetch-vc-runtime.js --archive <file>     use a downloaded copy of it
 *   node scripts/fetch-vc-runtime.js --from <folder>      copy from a Visual Studio
 *                                                         ...\VC\Redist\MSVC\<version>\x64\Microsoft.VC143.CRT
 *
 * The redist exe is refused unless its sha256 is the pinned one (Microsoft's, in its download
 * link). Its attached container and the x64 minimum runtime cabinet inside it are read with
 * bsdtar (tar on macOS and on Windows 10 and later; bsdtar from libarchive-tools on Linux). Every
 * file, from either source, is refused unless its sha256 is the pinned one.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { checkBytes, sha256 } = require('./fetch-vulkan-loader');
const { stagedDir } = require('./vc-runtime');

const ROOT = path.resolve(__dirname, '..');

function readPin(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, 'vc-runtime', 'vc-runtime-pin.json'), 'utf8'));
}

/** The cabinets inside a buffer, as [{ offset, size }]: each "MSCF" header whose size fits. */
function cabinetsIn(buffer) {
  const found = [];
  for (let at = buffer.indexOf('MSCF'); at >= 0; at = buffer.indexOf('MSCF', at + 1)) {
    if (at + 12 > buffer.length || buffer.readUInt32LE(at + 4) !== 0) {continue;}
    const size = buffer.readUInt32LE(at + 8);
    if (size > 0 && at + size <= buffer.length) {found.push({ offset: at, size });}
  }
  return found;
}

function bsdtar() {
  return process.platform === 'linux' ? 'bsdtar' : 'tar';
}

function listCab(file) {
  return execFileSync(bsdtar(), ['-tf', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).filter(Boolean);
}

/** The pinned files' bytes from the redist exe, as { name: Buffer }. */
function filesFromRedist(exe, pin, work) {
  const problems = checkBytes(exe, pin.redist.sha256, `VC_redist.x64.exe ${pin.version}`);
  if (problems.length) {throw new Error(problems.join(' '));}
  let container = null;
  for (const [index, cab] of cabinetsIn(exe).entries()) {
    const file = path.join(work, `container-${index}.cab`);
    fs.writeFileSync(file, exe.subarray(cab.offset, cab.offset + cab.size));
    try { if (listCab(file).includes(pin.redist.container)) {container = file; break;} } catch (_error) { /* not a readable cabinet */ }
  }
  if (!container) {throw new Error(`VC_redist.x64.exe ${pin.version} has no attached container holding ${pin.redist.container}.`);}
  execFileSync(bsdtar(), ['-xf', container, '-C', work, pin.redist.container], { stdio: 'inherit' });
  const members = Object.values(pin.files).map((entry) => entry.member);
  execFileSync(bsdtar(), ['-xf', path.join(work, pin.redist.container), '-C', work, ...members], { stdio: 'inherit' });
  return Object.fromEntries(Object.entries(pin.files).map(([name, entry]) => [name, fs.readFileSync(path.join(work, entry.member))]));
}

/** The pinned files' bytes from a Microsoft.VC143.CRT folder, as { name: Buffer }. */
function filesFromFolder(folder, pin) {
  return Object.fromEntries(Object.keys(pin.files).map((name) => {
    const file = path.join(folder, name);
    if (!fs.existsSync(file)) {throw new Error(`${file} is missing.`);}
    return [name, fs.readFileSync(file)];
  }));
}

/** Problems with each file's bytes against the pin; empty means every file matches. */
function checkAll(files, pin) {
  return Object.entries(pin.files).flatMap(([name, entry]) => (files[name]
    ? checkBytes(files[name], entry.sha256, `${name} (Visual C++ runtime ${pin.version})`)
    : [`${name} was not found.`]));
}

async function main(argv = process.argv.slice(2), root = ROOT) {
  const pin = readPin(root);
  const arg = (flag) => { const at = argv.indexOf(flag); return at >= 0 ? argv[at + 1] : null; };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-runtime-'));
  try {
    let files;
    if (arg('--from')) {files = filesFromFolder(arg('--from'), pin);}
    else {
      let exe;
      if (arg('--archive')) {exe = fs.readFileSync(arg('--archive'));}
      else {
        const response = await fetch(pin.redist.url);
        if (!response.ok) {throw new Error(`The VC_redist.x64.exe link answered ${response.status}.`);}
        exe = Buffer.from(await response.arrayBuffer());
      }
      files = filesFromRedist(exe, pin, work);
    }
    const problems = checkAll(files, pin);
    if (problems.length) {throw new Error(problems.join(' '));}
    const out = stagedDir(root);
    fs.mkdirSync(out, { recursive: true });
    for (const [name, bytes] of Object.entries(files)) {
      fs.writeFileSync(path.join(out, name), bytes);
      process.stdout.write(`Placed build/vc-runtime/${name}: Visual C++ runtime ${pin.version}, ${bytes.length} bytes, sha256 ${sha256(bytes)}\n`);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`fetch-vc-runtime: ${error.message}\n`);
    process.exit(1);
  });
}

module.exports = { readPin, cabinetsIn, filesFromRedist, filesFromFolder, checkAll, main };
