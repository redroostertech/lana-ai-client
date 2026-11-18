#!/usr/bin/env node
'use strict';

/**
 * The desktop app's pins, generated from the release manifest (lana.release/v1).
 *
 * The manifest is the single source of every pin. Its in-repo form is LANA-AI
 * release/release.json (a draft manifest); a published release's manifest.json
 * works the same. This script writes (--write) or checks (--check, CI) the
 * client's pin files against it:
 *
 *   pip/pip-pin.json            version, tag, commit, build      <- parts.pip, source.lana_cpp
 *                               builds.<target>.sha256/bytes     <- parts.pip.binaries
 *   editor/editor.lock.json     commit                           <- client.parts.editor
 *   redactor/redactor-pin.json  commit, version                  <- source.redactor, parts.redactor.version
 *   electron-local-models.js    embedding runtime version/build  <- parts.pip
 *   engine/engine-pin.json      commit (checked only: a new engine commit needs every
 *                               platform's engine rebuilt, so the generator refuses to
 *                               write it and says so)
 *
 * The manifest's platform keys are Node's (darwin-arm64, win32-x64); the client's
 * pin files use macos-arm64, windows-x64 (scripts/client-parts.js).
 *
 *   node scripts/client-pins-from-manifest.js [--manifest <file>] [--check|--write]
 *
 * --manifest defaults to $LANA_RELEASE_MANIFEST, else ../LANA-AI/release/release.json
 * beside this checkout.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILES = Object.freeze({
  pip: 'pip/pip-pin.json',
  editor: 'editor/editor.lock.json',
  redactor: 'redactor/redactor-pin.json',
  engine: 'engine/engine-pin.json',
  models: 'electron-local-models.js'
});
const CLIENT_TARGETS = Object.freeze({ 'darwin-arm64': 'macos-arm64', 'darwin-x64': 'macos-x64', 'win32-x64': 'windows-x64', 'linux-x64': 'linux-x64' });

const json = (obj) => `${JSON.stringify(obj, null, 2)}\n`;

/** The fields this script reads, refused clearly when absent. */
function checkManifestShape(m) {
  const need = [
    ['schema', m && m.schema === 'lana.release/v1'],
    ['source.lana_cpp', /^[0-9a-f]{40}$/.test(m && m.source && m.source.lana_cpp)],
    ['source.redactor', /^[0-9a-f]{40}$/.test(m && m.source && m.source.redactor)],
    ['parts.pip.build', /^[0-9a-f]{12}$/.test(m && m.parts && m.parts.pip && m.parts.pip.build)],
    ['parts.pip.binaries', Boolean(m && m.parts && m.parts.pip && m.parts.pip.binaries)],
    ['parts.redactor.version', Boolean(m && m.parts && m.parts.redactor && m.parts.redactor.version)],
    ['client.parts.editor', /^[0-9a-f]{40}$/.test(m && m.client && m.client.parts && m.client.parts.editor)],
    ['client.parts.engine', /^[0-9a-f]{40}$/.test(m && m.client && m.client.parts && m.client.parts.engine)]
  ];
  const missing = need.filter(([, ok]) => !ok).map(([name]) => name);
  if (missing.length) {throw new Error(`not a lana.release/v1 manifest with ${missing.join(', ')}`);}
}

/** The embedding model's `runtime: Object.freeze({ name: 'pip', version, build })` line. */
const RUNTIME_LINE = /(runtime: Object\.freeze\(\{ name: 'pip', version: ')([^']+)(', build: ')([0-9a-f]+)(' \}\))/;

/**
 * @returns {{ edits: Array<{file, before, after, fields}>, problems: string[] }}
 */
function planClientPins(manifest, { root = ROOT, read = (abs) => fs.readFileSync(abs, 'utf8') } = {}) {
  checkManifestShape(manifest);
  const edits = [];
  const problems = [];
  const load = (rel) => read(path.join(root, rel));
  const push = (file, before, after, fields) => { if (before !== after) {edits.push({ file, before, after, fields });} };
  const pip = manifest.parts.pip;

  // pip-pin.json
  const pipText = load(FILES.pip);
  const pipPin = JSON.parse(pipText);
  const nextPip = JSON.parse(pipText);
  Object.assign(nextPip, { version: pip.version, tag: pip.tag, commit: manifest.source.lana_cpp, build: pip.build });
  const fields = ['version', 'tag', 'commit', 'build'].filter((k) => pipPin[k] !== nextPip[k]);
  for (const [platform, target] of Object.entries(CLIENT_TARGETS)) {
    const bin = pip.binaries[platform];
    if (!bin) {
      problems.push(`${FILES.pip}: the manifest has no Pip binary for ${platform}, which the ${target} installer packages`);
      continue;
    }
    const was = (pipPin.builds || {})[target] || {};
    if (was.sha256 !== bin.sha256 || was.bytes !== bin.bytes) {
      nextPip.builds = nextPip.builds || {};
      nextPip.builds[target] = { ...was, sha256: bin.sha256, bytes: bin.bytes, source: `From release manifest ${manifest.version}: ${bin.url}` };
      fields.push(`builds.${target}`);
    }
  }
  push(FILES.pip, pipText, json(nextPip), fields);

  // editor.lock.json
  const editorText = load(FILES.editor);
  const editor = JSON.parse(editorText);
  push(FILES.editor, editorText, json({ ...editor, commit: manifest.client.parts.editor }), editor.commit === manifest.client.parts.editor ? [] : ['commit']);

  // redactor-pin.json
  const redactorText = load(FILES.redactor);
  const redactor = JSON.parse(redactorText);
  const nextRedactor = { ...redactor, commit: manifest.source.redactor, version: manifest.parts.redactor.version };
  push(FILES.redactor, redactorText, json(nextRedactor), ['commit', 'version'].filter((k) => redactor[k] !== nextRedactor[k]));

  // electron-local-models.js embedding runtime
  const modelsText = load(FILES.models);
  const m = RUNTIME_LINE.exec(modelsText);
  if (!m) {
    problems.push(`${FILES.models}: no embedding runtime line (runtime: Object.freeze({ name: 'pip', version, build })) to update`);
  } else {
    const after = modelsText.replace(RUNTIME_LINE, (_all, a, _v, c, _b, e) => `${a}${pip.version}${c}${pip.build}${e}`);
    push(FILES.models, modelsText, after, [m[2] !== pip.version && 'runtime.version', m[4] !== pip.build && 'runtime.build'].filter(Boolean));
  }

  // engine-pin.json: checked only.
  const engine = JSON.parse(load(FILES.engine));
  if (engine.commit !== manifest.client.parts.engine) {
    problems.push(`${FILES.engine}: commit is ${engine.commit}, the manifest pins ${manifest.client.parts.engine}; rebuild every platform's engine (scripts/build-engine.js) and update the pin with its tree sha256s`);
  }

  return { edits, problems };
}

function defaultManifestPath(root = ROOT, env = process.env) {
  if (env.LANA_RELEASE_MANIFEST) {return path.resolve(env.LANA_RELEASE_MANIFEST);}
  const sibling = path.resolve(root, '..', 'LANA-AI', 'release', 'release.json');
  return fs.existsSync(sibling) ? sibling : null;
}

function run({ manifest: file, mode = 'check', root = ROOT, log = console.log, err = console.error }) {
  if (!file) {throw new Error('no manifest: pass --manifest <LANA-AI release/release.json or a manifest.json>, or set LANA_RELEASE_MANIFEST');}
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { edits, problems } = planClientPins(manifest, { root });
  if (mode === 'write') {
    for (const e of edits) {
      fs.writeFileSync(path.join(root, e.file), e.after);
      log(`client pins: wrote ${e.file} (${e.fields.join(', ')})`);
    }
  } else {
    for (const e of edits) {err(`client pins: ${e.file} disagrees with the manifest (${e.fields.join(', ')}); run node scripts/client-pins-from-manifest.js --write`);}
  }
  for (const p of problems) {err(`client pins: ${p}`);}
  const failed = problems.length > 0 || (mode === 'check' && edits.length > 0);
  if (!failed) {log(`client pins: every pin matches release ${manifest.version}`);}
  return failed ? 1 : 0;
}

if (require.main === module) {
  try {
    const argv = process.argv.slice(2);
    const opts = { manifest: defaultManifestPath(), mode: 'check' };
    for (let i = 0; i < argv.length; i += 1) {
      if (argv[i] === '--manifest') {opts.manifest = path.resolve(argv[++i] || '');}
      else if (argv[i] === '--check') {opts.mode = 'check';}
      else if (argv[i] === '--write') {opts.mode = 'write';}
      else {throw new Error(`unknown argument ${argv[i]}`);}
    }
    process.exitCode = run(opts);
  } catch (error) {
    console.error(`client pins: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { FILES, CLIENT_TARGETS, planClientPins, run, defaultManifestPath };
