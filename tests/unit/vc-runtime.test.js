/**
 * The Microsoft Visual C++ runtime the Windows package carries beside its exe
 * (vc-runtime/vc-runtime-pin.json, scripts/vc-runtime.js, scripts/fetch-vc-runtime.js,
 * scripts/pe-imports.js): Windows only, refused when missing or not the pinned files, and every
 * packed file that imports the runtime must reach a copy where the Windows loader looks for it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { peImports, isPe } = require('../../scripts/pe-imports');
const vc = require('../../scripts/vc-runtime');
const fetcher = require('../../scripts/fetch-vc-runtime');
const pin = require('../../vc-runtime/vc-runtime-pin.json');
const config = require('../../electron-builder.client.json');

const CRT = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];

/** A minimal PE32+ file importing `imports` and delay-loading `delayed`. */
function fakePe(imports = [], delayed = []) {
  const buffer = Buffer.alloc(0x200 + 0x1000);
  buffer.writeUInt16LE(0x5a4d, 0);
  buffer.writeUInt32LE(0x40, 0x3c);
  buffer.writeUInt32LE(0x00004550, 0x40);
  buffer.writeUInt16LE(0x8664, 0x44);
  buffer.writeUInt16LE(1, 0x46);
  buffer.writeUInt16LE(240, 0x54);
  const optional = 0x58;
  buffer.writeUInt16LE(0x20b, optional);
  buffer.writeUInt32LE(16, optional + 108);
  const dirs = optional + 112;
  buffer.writeUInt32LE(0x1000, dirs + 8);
  buffer.writeUInt32LE((imports.length + 1) * 20, dirs + 12);
  if (delayed.length) {
    buffer.writeUInt32LE(0x1100, dirs + 13 * 8);
    buffer.writeUInt32LE((delayed.length + 1) * 32, dirs + 13 * 8 + 4);
  }
  const section = optional + 240;
  buffer.write('.idata', section, 'latin1');
  buffer.writeUInt32LE(0x1000, section + 8);
  buffer.writeUInt32LE(0x1000, section + 12);
  buffer.writeUInt32LE(0x1000, section + 16);
  buffer.writeUInt32LE(0x200, section + 20);
  const at = (rva) => rva - 0x1000 + 0x200;
  let nameRva = 0x1200;
  const name = (text) => { buffer.write(`${text}\0`, at(nameRva), 'latin1'); const rva = nameRva; nameRva += text.length + 1; return rva; };
  imports.forEach((dll, index) => buffer.writeUInt32LE(name(dll), at(0x1000) + index * 20 + 12));
  delayed.forEach((dll, index) => buffer.writeUInt32LE(name(dll), at(0x1100) + index * 32 + 4));
  return buffer;
}

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** A pin over fake runtime files, with the files written into each of dirs. */
function fakeRuntime(...dirs) {
  const files = {};
  for (const name of CRT) {
    const bytes = Buffer.from(`${name} bytes`);
    files[name] = { member: `${name}_amd64`, sha256: sha(bytes), bytes: bytes.length };
    for (const dir of dirs) {fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), bytes);}
  }
  return { version: '14.44.35211', files };
}

function write(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-runtime-test-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

describe('pe-imports', () => {
  test('reads normal and delay-loaded imports, and refuses what is not a PE file', () => {
    const bytes = fakePe(['KERNEL32.dll', 'VCRUNTIME140.dll'], ['MSVCP140.dll']);
    expect(isPe(bytes)).toBe(true);
    expect(peImports(bytes)).toEqual(['KERNEL32.dll', 'VCRUNTIME140.dll', 'MSVCP140.dll']);
    expect(peImports(Buffer.from('#!/bin/sh\n'))).toBeNull();
  });
});

describe('which imports are the VC++ runtime', () => {
  test('VC++ runtime names count, the Universal CRT and system DLLs do not, and msvcp140 brings vcruntime140 and vcruntime140_1', () => {
    expect(vc.isVcRuntime('VCRUNTIME140.dll')).toBe(true);
    expect(vc.isVcRuntime('MSVCP140_ATOMIC_WAIT.dll')).toBe(true);
    expect(vc.isVcRuntime('api-ms-win-crt-runtime-l1-1-0.dll')).toBe(false);
    expect(vc.isVcRuntime('ucrtbase.dll')).toBe(false);
    expect(vc.isVcRuntime('KERNEL32.dll')).toBe(false);
    expect(vc.runtimeClosure(['KERNEL32.dll', 'MSVCP140.dll'])).toEqual(CRT);
    expect(vc.runtimeClosure(['VCRUNTIME140_1.dll'])).toEqual(['vcruntime140.dll', 'vcruntime140_1.dll']);
  });
});

describe('before packing (build/vc-runtime)', () => {
  test('macOS and Linux need no runtime files', () => {
    expect(vc.checkStaged({ root: tmp, platformName: 'darwin', pin })).toEqual([]);
    expect(vc.checkStaged({ root: tmp, platformName: 'mas', pin })).toEqual([]);
    expect(vc.checkStaged({ root: tmp, platformName: 'linux', pin })).toEqual([]);
  });

  test('Windows refuses missing files and files that are not the pinned ones, and accepts the pinned files', () => {
    expect(vc.checkStaged({ root: tmp, platformName: 'win32', pin }).join(' ')).toMatch(/vcruntime140\.dll is missing/);
    const fake = fakeRuntime(vc.stagedDir(tmp));
    expect(vc.checkStaged({ root: tmp, platformName: 'win32', pin: fake })).toEqual([]);
    fs.writeFileSync(path.join(vc.stagedDir(tmp), 'msvcp140.dll'), 'changed');
    expect(vc.checkStaged({ root: tmp, platformName: 'win32', pin: fake }).join(' ')).toMatch(/msvcp140\.dll is not the pinned Visual C\+\+ runtime 14\.44\.35211/);
    expect(vc.checkStaged({ root: tmp, platformName: 'win32', pin: { version: 'x', files: {} } }).join(' ')).toMatch(/pins no runtime files/);
  });

  test('the before-pack hook runs the check for the platform being packed and stops on a problem', async () => {
    jest.resetModules();
    const checkStaged = jest.fn(({ platformName }) => (platformName === 'win32' ? ['The Visual C++ runtime file build/vc-runtime/vcruntime140.dll is missing.'] : []));
    jest.doMock('../../scripts/vc-runtime', () => ({ checkStaged }));
    const hook = require('../../scripts/vc-runtime-before-pack');
    await expect(hook({ electronPlatformName: 'darwin' })).resolves.toBeUndefined();
    await expect(hook({ electronPlatformName: 'linux' })).resolves.toBeUndefined();
    await expect(hook({ electronPlatformName: 'win32' })).rejects.toThrow(/vcruntime140\.dll is missing/);
    jest.dontMock('../../scripts/vc-runtime');
    jest.resetModules();
  });

  test('before-pack runs the runtime check last, after the parts are staged', async () => {
    jest.resetModules();
    const calls = [];
    const names = ['parts', 'briefs', 'redactor', 'pip', 'engine', 'editor', 'vc-runtime'];
    for (const name of names) {jest.doMock(`../../scripts/${name}-before-pack`, () => async () => calls.push(name));}
    await require('../../scripts/before-pack')({ electronPlatformName: 'win32', arch: 1 });
    expect(calls).toEqual(names);
    for (const name of names) {jest.dontMock(`../../scripts/${name}-before-pack`);}
    jest.resetModules();
  });
});

describe('after packing (the packed app)', () => {
  const app = () => path.join(tmp, 'app');
  const exe = () => path.join(app(), 'Lana AI Client.exe');

  test('macOS and Linux packages are not checked', () => {
    write(path.join(app(), 'whatever.node'), fakePe(['VCRUNTIME140.dll']));
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'darwin', pin })).toEqual([]);
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'linux', pin })).toEqual([]);
  });

  test('a Windows package without the pinned files beside its exe is refused', () => {
    write(exe(), fakePe(['KERNEL32.dll']));
    const fake = fakeRuntime();
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake }).join(' ')).toMatch(/The packed app: .*vcruntime140\.dll is missing/);
    fakeRuntime(app());
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake })).toEqual([]);
    fs.writeFileSync(path.join(app(), 'vcruntime140.dll'), 'changed');
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake }).join(' ')).toMatch(/is not the pinned Visual C\+\+ runtime/);
  });

  test('the copy beside the exe covers the exe and its DLLs, which the app and the local engine (the same exe) load', () => {
    const fake = fakeRuntime(app());
    write(exe(), fakePe(['KERNEL32.dll', 'VCRUNTIME140.dll']));
    write(path.join(app(), 'ffmpeg.dll'), fakePe(['MSVCP140.dll']));
    const importers = vc.findImporters(app());
    expect(importers.map((importer) => [path.basename(importer.file), importer.where]).sort()).toEqual([['Lana AI Client.exe', 'app'], ['ffmpeg.dll', 'app']]);
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake })).toEqual([]);
    // The engine runs as the app's own exe, so its process searches the same folder first.
    const source = fs.readFileSync(path.join(__dirname, '../../electron-local-engine.js'), 'utf8');
    expect(source).toMatch(/app\.isPackaged \? process\.execPath : 'node'/);
  });

  test('a Node add-on that imports the runtime needs a copy beside itself, not only beside the exe', () => {
    const fake = fakeRuntime(app());
    write(exe(), fakePe(['KERNEL32.dll']));
    const addon = path.join(app(), 'resources', 'engine', 'node_modules', 'native', 'build', 'native.node');
    write(addon, fakePe(['KERNEL32.dll'], ['VCRUNTIME140.dll']));
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake }).join(' ')).toMatch(/resources\/engine\/node_modules\/native\/build\/native\.node imports vcruntime140\.dll, and no copy is in its folder .*LOAD_WITH_ALTERED_SEARCH_PATH/);
    fakeRuntime(path.dirname(addon));
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake })).toEqual([]);
  });

  test('a program folder of its own (the redactor) is covered by the copies it carries anywhere inside it', () => {
    const fake = fakeRuntime(app());
    write(exe(), fakePe(['KERNEL32.dll']));
    const program = path.join(app(), 'resources', 'redactor', 'lana-redactor');
    write(path.join(program, 'lana-redactor.exe'), fakePe(['KERNEL32.dll']));
    write(path.join(program, '_internal', 'python311.dll'), fakePe(['VCRUNTIME140.dll']));
    write(path.join(program, '_internal', 'spacy', 'tokens.pyd'), fakePe(['MSVCP140.dll']));
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake }).join(' ')).toMatch(/no copy is in its own program folder resources\/redactor\/lana-redactor/);
    fakeRuntime(path.join(program, '_internal'));
    expect(vc.findImporters(app()).every((importer) => importer.where === 'program' && importer.root === program)).toBe(true);
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake })).toEqual([]);
  });

  test('a runtime DLL the pin does not carry stops the build', () => {
    const fake = fakeRuntime(app());
    write(exe(), fakePe(['KERNEL32.dll', 'CONCRT140.dll']));
    expect(vc.checkPackaged({ appOutDir: app(), platformName: 'win32', pin: fake }).join(' ')).toMatch(/imports concrt140\.dll, which vc-runtime\/vc-runtime-pin\.json does not carry/);
  });

  test('after-pack runs the runtime check on Windows only', async () => {
    jest.resetModules();
    jest.doMock('../../scripts/local-ai-pins', () => ({ checkPackaged: () => [] }));
    const afterPack = require('../../scripts/after-pack');
    write(exe(), fakePe(['KERNEL32.dll']));
    const context = (electronPlatformName) => ({ electronPlatformName, arch: 1, appOutDir: app(), packager: { getResourcesDir: (dir) => path.join(dir, 'resources') } });
    await expect(afterPack(context('win32'))).rejects.toThrow(/The packed app: .*vcruntime140\.dll is missing/);
    await expect(afterPack(context('darwin'))).resolves.toBeUndefined();
    await expect(afterPack(context('linux'))).resolves.toBeUndefined();
    jest.dontMock('../../scripts/local-ai-pins');
    jest.resetModules();
  });
});

describe('the pin and the package config', () => {
  test('the pin names Microsoft\'s versioned redist by its sha256 and each file by its sha256', () => {
    expect(pin.version).toMatch(/^14\.\d+\.\d+$/);
    expect(pin.redist.url.startsWith('https://download.visualstudio.microsoft.com/')).toBe(true);
    expect(pin.redist.url.toLowerCase()).toContain(`/${pin.redist.sha256}/`);
    expect(Object.keys(pin.files).sort()).toEqual(CRT);
    for (const entry of Object.values(pin.files)) {
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.member).toMatch(/_amd64$/);
    }
  });

  test('only the Windows package carries the runtime, beside its exe; macOS and Linux are unchanged', () => {
    expect(config.win.extraFiles).toEqual([{ from: 'build/vc-runtime', to: '.', filter: Object.keys(pin.files) }]);
    const mentions = (section) => JSON.stringify(section || {}).toLowerCase().includes('vc-runtime');
    expect(mentions(config.mac)).toBe(false);
    expect(mentions(config.linux)).toBe(false);
    expect(mentions(config.files) || mentions(config.extraResources) || mentions(config.extraFiles)).toBe(false);
    expect(mentions(config.win.extraResources)).toBe(false);
  });
});

describe('fetch-vc-runtime', () => {
  test('finds the cabinets inside an exe', () => {
    const cab = Buffer.alloc(64);
    cab.write('MSCF', 0, 'latin1');
    cab.writeUInt32LE(64, 8);
    const exe = Buffer.concat([fakePe(), cab, Buffer.from('MSCF but not a cabinet')]);
    expect(fetcher.cabinetsIn(exe)).toEqual([{ offset: exe.length - 64 - 22, size: 64 }]);
  });

  test('refuses a redist that is not the pinned one before reading it', () => {
    expect(() => fetcher.filesFromRedist(Buffer.from('not the redist'), pin, tmp)).toThrow(/VC_redist\.x64\.exe 14\.44\.35211 has sha256 [0-9a-f]{64}, the pin says/);
  });

  test('takes a Visual Studio Microsoft.VC143.CRT folder only when every file is the pinned one', () => {
    const fake = fakeRuntime(tmp);
    expect(fetcher.checkAll(fetcher.filesFromFolder(tmp, fake), fake)).toEqual([]);
    fs.writeFileSync(path.join(tmp, 'vcruntime140_1.dll'), 'other build');
    expect(fetcher.checkAll(fetcher.filesFromFolder(tmp, fake), fake).join(' ')).toMatch(/vcruntime140_1\.dll \(Visual C\+\+ runtime 14\.44\.35211\) has sha256/);
    fs.unlinkSync(path.join(tmp, 'msvcp140.dll'));
    expect(() => fetcher.filesFromFolder(tmp, fake)).toThrow(/msvcp140\.dll is missing/);
  });
});
