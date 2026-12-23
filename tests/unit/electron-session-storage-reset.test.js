'use strict';

// Pages keep sessionStorage for one window session, but Chromium also writes
// it to <userData>/Session Storage, and those copies stayed on disk across
// launches. Search results stored there before the backend fix could hold a
// coworker's password hash or a connection's credentials. Each launch now
// removes that folder before the first window, and nothing else.
//
// Destructive: every path here is under a fresh temp folder, os.homedir is
// stubbed to it, and each test asserts its target is inside it before running.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { resetSessionStorage } = require('../../electron-session-storage-reset');

describe('resetSessionStorage', () => {
  let fakeHome;
  let userData;

  const inside = (target) => {
    const rel = path.relative(fakeHome, target);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  const touch = (dir, file) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), 'x');
  };

  beforeEach(() => {
    fakeHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lana-ss-reset-')));
    jest.spyOn(os, 'homedir').mockReturnValue(fakeHome);
    userData = path.join(os.homedir(), 'Library', 'Application Support', 'Lana AI');
    expect(inside(userData)).toBe(true);
    touch(path.join(userData, 'Session Storage'), '000039.log');
    touch(path.join(userData, 'Local Storage', 'leveldb'), 'CURRENT');
    touch(path.join(userData, 'IndexedDB'), 'db');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    expect(fakeHome.startsWith(fs.realpathSync(os.tmpdir()))).toBe(true);
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });

  test('removes the saved session storage and keeps the folders beside it', () => {
    expect(resetSessionStorage(userData)).toBe(true);
    expect(fs.existsSync(path.join(userData, 'Session Storage'))).toBe(false);
    // Control: local storage and IndexedDB hold what should survive a restart.
    expect(fs.existsSync(path.join(userData, 'Local Storage', 'leveldb', 'CURRENT'))).toBe(true);
    expect(fs.existsSync(path.join(userData, 'IndexedDB', 'db'))).toBe(true);
  });

  test('a launch with nothing saved is fine', () => {
    fs.rmSync(path.join(userData, 'Session Storage'), { recursive: true });
    expect(resetSessionStorage(userData)).toBe(true);
    expect(fs.existsSync(path.join(userData, 'IndexedDB', 'db'))).toBe(true);
  });

  test.each([['empty', ''], ['relative', 'Lana AI'], ['not a string', null], ['the filesystem root', path.parse(os.tmpdir()).root]])(
    'refuses a userData path that is %s and removes nothing',
    (_label, dir) => {
      expect(resetSessionStorage(dir)).toBe(false);
      expect(fs.existsSync(path.join(userData, 'Session Storage', '000039.log'))).toBe(true);
    }
  );

  test('refuses the home folder itself', () => {
    touch(path.join(fakeHome, 'Session Storage'), 'keep');
    expect(resetSessionStorage(os.homedir())).toBe(false);
    expect(fs.existsSync(path.join(fakeHome, 'Session Storage', 'keep'))).toBe(true);
  });
});

describe('electron-main wiring', () => {
  test('the reset runs once the app name fixes userData and before the app is ready', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../electron-main.js'), 'utf8');
    const named = source.indexOf('app.setName(');
    const reset = source.indexOf("resetSessionStorage(app.getPath('userData'))");
    const ready = Math.min(...['app.whenReady(', "app.on('ready'"].map((s) => source.indexOf(s)).filter((i) => i >= 0));
    expect(named).toBeGreaterThan(-1);
    expect(reset).toBeGreaterThan(named);
    expect(reset).toBeLessThan(ready);
  });
});
