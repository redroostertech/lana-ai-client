'use strict';

/**
 * Reads the DLL names a Windows program or library (PE file: .exe, .dll, .node, .bare) loads at
 * start, from its import table and its delay-load import table. Used by scripts/vc-runtime.js to
 * find which packed Windows files need the Microsoft Visual C++ runtime.
 *
 *   node scripts/pe-imports.js <file>...   prints each file's imported DLLs
 */

const fs = require('fs');

const IMPORT_DIRECTORY = 1;
const DELAY_IMPORT_DIRECTORY = 13;

/** True when the buffer starts like a PE file (MZ header pointing at a PE signature). */
function isPe(buffer) {
  if (buffer.length < 0x40 || buffer.readUInt16LE(0) !== 0x5a4d) {return false;}
  const pe = buffer.readUInt32LE(0x3c);
  return pe + 24 <= buffer.length && buffer.readUInt32LE(pe) === 0x00004550;
}

function readCString(buffer, offset) {
  const end = buffer.indexOf(0, offset);
  return buffer.toString('latin1', offset, end < 0 ? buffer.length : end);
}

/**
 * The DLL names a PE file imports, normal and delay-loaded, in file order without repeats, or
 * null when the buffer is not a PE file.
 */
function peImports(buffer) {
  if (!isPe(buffer)) {return null;}
  const pe = buffer.readUInt32LE(0x3c);
  const sectionCount = buffer.readUInt16LE(pe + 6);
  const optionalSize = buffer.readUInt16LE(pe + 20);
  const optional = pe + 24;
  const magic = buffer.readUInt16LE(optional);
  const dataDirs = optional + (magic === 0x20b ? 112 : 96);
  const dirCount = buffer.readUInt32LE(dataDirs - 4);
  const sections = [];
  for (let i = 0, at = optional + optionalSize; i < sectionCount; i += 1, at += 40) {
    sections.push({ va: buffer.readUInt32LE(at + 12), size: Math.max(buffer.readUInt32LE(at + 8), buffer.readUInt32LE(at + 16)), raw: buffer.readUInt32LE(at + 20) });
  }
  const toOffset = (rva) => {
    const section = sections.find((s) => rva >= s.va && rva < s.va + s.size);
    return section ? rva - section.va + section.raw : -1;
  };
  const names = [];
  const add = (rva) => {
    const at = toOffset(rva);
    if (at < 0 || at >= buffer.length) {return;}
    const name = readCString(buffer, at);
    if (name && !names.includes(name)) {names.push(name);}
  };
  const walk = (index, entrySize, nameField) => {
    if (index >= dirCount) {return;}
    const rva = buffer.readUInt32LE(dataDirs + index * 8);
    if (!rva) {return;}
    for (let at = toOffset(rva); at >= 0 && at + entrySize <= buffer.length; at += entrySize) {
      const entry = buffer.subarray(at, at + entrySize);
      if (entry.every((byte) => byte === 0)) {break;}
      add(entry.readUInt32LE(nameField));
    }
  };
  walk(IMPORT_DIRECTORY, 20, 12);
  walk(DELAY_IMPORT_DIRECTORY, 32, 4);
  return names;
}

function peImportsOfFile(file) {
  return peImports(fs.readFileSync(file));
}

module.exports = { isPe, peImports, peImportsOfFile };

if (require.main === module) {
  for (const file of process.argv.slice(2)) {
    const names = peImportsOfFile(file);
    process.stdout.write(`${file}: ${names ? names.join(' ') : '(not a PE file)'}\n`);
  }
}
