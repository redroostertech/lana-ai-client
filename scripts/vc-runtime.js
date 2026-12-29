'use strict';

/**
 * The Microsoft Visual C++ runtime the Windows package carries app-locally (vc-runtime/vc-runtime-pin.json):
 *
 *   build/vc-runtime/<file>          placed by scripts/fetch-vc-runtime.js, checked before packing
 *   <app folder>/<file>              beside Lana AI Client.exe (electron-builder.client.json
 *                                    win.extraFiles), checked after packing
 *
 * After packing, every Windows program and library in the packed app is read
 * (scripts/pe-imports.js), and each one that imports a VC++ runtime DLL must find it where the
 * Windows loader looks for that file:
 *
 *   in the app folder (Lana AI Client.exe and its DLLs; the local engine runs as the same exe)
 *     the copy beside the exe, since a process's own folder is searched first
 *   in a program folder of its own (a folder under resources holding an .exe, such as the
 *   redactor's PyInstaller folder)
 *     a copy inside that program's folder, which such programs carry for themselves
 *   anywhere else (Node add-ons and their DLLs in resources/engine or app.asar.unpacked)
 *     a copy beside the file: Node loads add-ons with LOAD_WITH_ALTERED_SEARCH_PATH, which searches
 *     the add-on's folder and the system folders, not the exe's folder
 *
 * A DLL that the pin does not carry, or one carried by nothing the importer can reach, stops the
 * build and names the file. Each check returns a list of problems in plain words; empty means fine.
 */

const fs = require('fs');
const path = require('path');
const { sha256File } = require('./local-ai-pins');
const { peImportsOfFile } = require('./pe-imports');

const PE_EXTENSIONS = new Set(['.exe', '.dll', '.node', '.bare', '.pyd']);

/** The VC++ 2015-2022 runtime DLL names (lowercase), not the Universal CRT, which Windows 10 and later carry. */
const VC_RUNTIME = /^(vcruntime140(_1|_threads)?|msvcp140(_1|_2|_atomic_wait|_codecvt_ids)?|concrt140|vcomp140|vccorlib140|vcamp140)\.dll$/;

/** What each runtime DLL itself imports from the runtime, from their import tables at 14.44. */
const RUNTIME_NEEDS = Object.freeze({
  'vcruntime140_1.dll': ['vcruntime140.dll'],
  'vcruntime140_threads.dll': ['vcruntime140.dll'],
  'msvcp140.dll': ['vcruntime140.dll', 'vcruntime140_1.dll'],
  'msvcp140_1.dll': ['msvcp140.dll', 'vcruntime140.dll'],
  'msvcp140_2.dll': ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'],
  'msvcp140_atomic_wait.dll': ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'],
  'msvcp140_codecvt_ids.dll': ['vcruntime140.dll'],
  'concrt140.dll': ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']
});

function isVcRuntime(name) {
  return VC_RUNTIME.test(String(name).toLowerCase());
}

/** The runtime DLLs a list of imports needs, with what those need in turn, lowercase and sorted. */
function runtimeClosure(imports) {
  const need = new Set();
  const visit = (name) => {
    const lower = String(name).toLowerCase();
    if (!isVcRuntime(lower) || need.has(lower)) {return;}
    need.add(lower);
    (RUNTIME_NEEDS[lower] || []).forEach(visit);
  };
  imports.forEach(visit);
  return [...need].sort();
}

function stagedDir(root) {
  return path.join(root, 'build', 'vc-runtime');
}

/** Problems with the runtime files in dir against the pin (show names a path for messages). */
function checkFiles(dir, pin, show) {
  const files = (pin && pin.files) || {};
  const names = Object.keys(files);
  if (!names.length) {return ['vc-runtime/vc-runtime-pin.json pins no runtime files.'];}
  const problems = [];
  for (const name of names) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) {
      problems.push(`The Visual C++ runtime file ${show(file)} is missing. Place it with node scripts/fetch-vc-runtime.js.`);
      continue;
    }
    const have = sha256File(file);
    if (have !== files[name].sha256) {problems.push(`${show(file)} is not the pinned Visual C++ runtime ${pin.version}: sha256 ${have}, the pin says ${files[name].sha256}.`);}
  }
  return problems;
}

/** Before packing: build/vc-runtime holds every pinned file, for Windows only. */
function checkStaged({ root, platformName, pin }) {
  if (platformName !== 'win32') {return [];}
  return checkFiles(stagedDir(root), pin, (file) => path.relative(root, file));
}

function walkPe(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {walkPe(full, out);}
    else if (entry.isFile() && PE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {out.push(full);}
  }
  return out;
}

/** Lowercase file names in a folder, or in its whole tree. */
function namesIn(dir, deep) {
  const names = new Set();
  const visit = (at) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      if (entry.isFile()) {names.add(entry.name.toLowerCase());}
      else if (deep && entry.isDirectory()) {visit(path.join(at, entry.name));}
    }
  };
  visit(dir);
  return names;
}

/** The outermost folder above file (below appOutDir) that holds an .exe: its program's folder, or null. */
function programRoot(appOutDir, file) {
  let root = null;
  for (let dir = path.dirname(file); dir.startsWith(appOutDir + path.sep); dir = path.dirname(dir)) {
    if (fs.readdirSync(dir).some((name) => name.toLowerCase().endsWith('.exe'))) {root = dir;}
  }
  return root;
}

/**
 * The packed app's files that import the VC++ runtime: [{ file, imports, needs, where }] where
 * where is 'app' (the app folder), 'program' (a program folder of its own, in root) or 'beside'.
 */
function findImporters(appOutDir, readImports = peImportsOfFile) {
  const importers = [];
  for (const file of walkPe(appOutDir)) {
    const imports = readImports(file);
    if (!imports) {continue;}
    const runtime = imports.filter(isVcRuntime);
    if (!runtime.length || isVcRuntime(path.basename(file))) {continue;}
    let where = 'beside';
    let root = path.dirname(file);
    if (path.dirname(file) === appOutDir) {where = 'app';}
    else {
      const program = programRoot(appOutDir, file);
      if (program) {where = 'program'; root = program;}
    }
    importers.push({ file, imports: runtime, needs: runtimeClosure(runtime), where, root });
  }
  return importers;
}

/**
 * After packing, Windows only: the pinned files beside the exe, and every importer in the packed
 * app able to reach each runtime DLL it needs.
 */
function checkPackaged({ appOutDir, platformName, pin, readImports }) {
  if (platformName !== 'win32') {return [];}
  const problems = checkFiles(appOutDir, pin, (file) => file).map((problem) => `The packed app: ${problem}`);
  const carried = new Set(Object.keys((pin && pin.files) || {}).map((name) => name.toLowerCase()));
  const rel = (file) => path.relative(appOutDir, file).split(path.sep).join('/');
  for (const importer of findImporters(appOutDir, readImports)) {
    const notPinned = importer.needs.filter((name) => !carried.has(name));
    if (notPinned.length) {
      problems.push(`The packed app: ${rel(importer.file)} imports ${notPinned.join(', ')}, which vc-runtime/vc-runtime-pin.json does not carry; add it to the pin or rebuild that file with the static runtime (/MT).`);
    }
    const have = namesIn(importer.root, importer.where === 'program');
    const unreachable = importer.needs.filter((name) => carried.has(name) && !have.has(name));
    if (!unreachable.length) {continue;}
    const place = importer.where === 'program'
      ? `its own program folder ${rel(importer.root)}`
      : `its folder ${rel(importer.root) || '.'} (Node loads add-ons with LOAD_WITH_ALTERED_SEARCH_PATH, which does not search the exe's folder)`;
    problems.push(`The packed app: ${rel(importer.file)} imports ${unreachable.join(', ')}, and no copy is in ${place}.`);
  }
  return problems;
}

module.exports = { VC_RUNTIME, RUNTIME_NEEDS, isVcRuntime, runtimeClosure, stagedDir, checkFiles, checkStaged, findImporters, checkPackaged };
