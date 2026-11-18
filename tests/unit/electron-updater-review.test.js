'use strict';

/**
 * Review fixes to the app updater (electron-updater-custom.js):
 *   M3  a ready download is dropped when the firm's answer no longer names it
 *   M4  a required update the computer refuses to install never restarts forever
 *   mac install on quit goes through LANA, so a dropped download is never staged
 */
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createAppUpdater, createInstallAttempts, SUPPORT_LINE } = require('../../electron-updater-custom');
const { testKey, manifest, answerFor } = require('../helpers/release-fixture');

const key = testKey();
const flush = () => new Promise((r) => setTimeout(r, 30));

function fakeUpdater() {
  const u = new EventEmitter();
  u.setFeedURL = jest.fn((opts) => { u.feed = opts; });
  u.checkForUpdates = jest.fn(() => Promise.resolve(null));
  u.quitAndInstall = jest.fn();
  return u;
}

function memoryAttempts(initial = {}) {
  const counts = { ...initial };
  return {
    counts,
    get: (v) => counts[v] || 0,
    increment: (v) => { counts[v] = (counts[v] || 0) + 1; return counts[v]; },
    clear: () => { Object.keys(counts).forEach((k) => delete counts[k]); },
  };
}

function installerFile(content = 'installer bytes') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lana-upd-review-'));
  const file = path.join(dir, 'LanaAI-4.2.0.zip');
  fs.writeFileSync(file, content);
  return { dir, file, sha: crypto.createHash('sha256').update(content).digest('hex') };
}

function release(sha, platformKey) {
  return manifest({ client: { installers: { [platformKey]: { url: `https://releases.lanaai.io/c/${sha.slice(0, 6)}.zip`, sha256: sha, bytes: 15, signed: true } } } });
}

function setup({ platform = 'win32', arch = 'x64', version = '4.1.0', attempts = memoryAttempts(), hour = 14, idle = 0 } = {}) {
  const updater = fakeUpdater();
  let answer = {};
  const postJson = jest.fn(() => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)));
  const app = createAppUpdater({
    autoUpdater: updater,
    Provider: class { constructor(r) { this.r = r; } },
    resolveFiles: (info, base) => [{ url: base, info: info.files[0] }],
    app: { getVersion: () => version, isPackaged: true },
    postJson,
    savedServer: () => ({ orgId: 'norton' }),
    idleSeconds: () => idle,
    onState: () => {},
    platform, arch,
    trustedKeys: key.trustedKeys,
    installAttempts: attempts,
    now: () => new Date(2026, 10, 18, hour, 0),
    timers: { setInterval: () => 0, clearInterval: () => {} }
  });
  return { app, updater, postJson, attempts, setAnswer: (a) => { answer = a; } };
}

async function toReady(t, file, platformKey = 'win32-x64') {
  const m = release(file.sha, platformKey);
  t.setAnswer(answerFor(m, key, platformKey));
  t.app.start();
  await flush();
  t.updater.emit('update-downloaded', { version: '4.2.0', downloadedFile: file.file });
  await flush();
  return m;
}

describe('M3: keep asking while an update is ready', () => {
  test('the same answer keeps it ready and armed', async () => {
    const f = installerFile();
    const t = setup();
    await toReady(t, f);
    await t.app.check();
    expect(t.postJson).toHaveBeenCalledTimes(2);
    expect(t.app.status().phase).toBe('ready');
    expect(t.updater.autoInstallOnAppQuit).toBe(true);
    fs.rmSync(f.dir, { recursive: true, force: true });
  });

  test('the firm rolled its backend back: the ready download is dropped, never installed on quit', async () => {
    const f = installerFile();
    const t = setup();
    await toReady(t, f);
    t.setAnswer({ version: null, decision: 'current' });
    await t.app.check();
    expect(t.updater.autoInstallOnAppQuit).toBe(false);
    expect(t.app.status().phase).toBe('up_to_date');
    expect(fs.existsSync(f.file)).toBe(false);
    expect(t.app.restartNow()).toBe(false);
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    fs.rmSync(f.dir, { recursive: true, force: true });
  });

  test('a different version is named: drop the ready one and download that', async () => {
    const f = installerFile();
    const t = setup();
    await toReady(t, f);
    const other = installerFile('other installer');
    const m = manifest({ client: { version: '4.1.5', installers: { 'win32-x64': { url: 'https://releases.lanaai.io/c/415.exe', sha256: other.sha, bytes: 15, signed: true } } } });
    t.setAnswer(answerFor(m, key, 'win32-x64'));
    await t.app.check();
    expect(fs.existsSync(f.file)).toBe(false);
    expect(t.app.status()).toMatchObject({ phase: 'downloading', version: '4.1.5' });
    expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(2);
    fs.rmSync(f.dir, { recursive: true, force: true });
    fs.rmSync(other.dir, { recursive: true, force: true });
  });

  test('a failed check keeps the ready update (no change from a network blip)', async () => {
    const f = installerFile();
    const t = setup();
    await toReady(t, f);
    t.setAnswer(new Error('ENOTFOUND'));
    await t.app.check();
    expect(t.app.status().phase).toBe('ready');
    expect(t.updater.autoInstallOnAppQuit).toBe(true);
    fs.rmSync(f.dir, { recursive: true, force: true });
  });
});

describe('M4: a required update that will not install', () => {
  test('first attempts restart and are counted on disk', async () => {
    const f = installerFile();
    const t = setup({ version: '4.0.0' });
    await toReady(t, f);
    expect(t.updater.quitAndInstall).toHaveBeenCalledTimes(1);
    expect(t.attempts.get('4.2.0')).toBe(1);
    fs.rmSync(f.dir, { recursive: true, force: true });
  });

  test('after 2 failed attempts it stops restarting and says so, with a support line', async () => {
    const f = installerFile();
    const t = setup({ version: '4.0.0', attempts: memoryAttempts({ '4.2.0': 2 }) });
    await toReady(t, f);
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    expect(t.app.status()).toMatchObject({ phase: 'error', required: true, installBlocked: true });
    expect(t.app.status().error).toContain(SUPPORT_LINE);
    t.app.overnightTick();
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    fs.rmSync(f.dir, { recursive: true, force: true });
  });

  test('overnight restarts are counted and stop at the same limit', async () => {
    const f = installerFile();
    const t = setup({ hour: 3, idle: 7200, attempts: memoryAttempts({ '4.2.0': 2 }) });
    await toReady(t, f);
    t.app.overnightTick();
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    fs.rmSync(f.dir, { recursive: true, force: true });
  });

  test('running the version it tried means the install worked: the count is cleared', () => {
    const attempts = memoryAttempts({ '4.2.0': 1 });
    setup({ version: '4.2.0', attempts }).app.start();
    expect(attempts.get('4.2.0')).toBe(0);
  });

  test('the on-disk counter survives a restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lana-upd-attempts-'));
    const file = path.join(dir, 'app-update-attempts.json');
    createInstallAttempts(file).increment('4.2.0');
    expect(createInstallAttempts(file).increment('4.2.0')).toBe(2);
    createInstallAttempts(file).clear();
    expect(createInstallAttempts(file).get('4.2.0')).toBe(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('macOS: the download is staged only when LANA installs it', () => {
  test('Squirrel is not armed at download; quitting installs through LANA, once', async () => {
    const f = installerFile();
    const t = setup({ platform: 'darwin', arch: 'arm64' });
    await toReady(t, f, 'darwin-arm64');
    expect(t.updater.autoInstallOnAppQuit).toBe(false);
    expect(t.app.beforeQuit()).toBe(true);
    expect(t.updater.autoRunAppAfterInstall).toBe(false);
    expect(t.updater.quitAndInstall).toHaveBeenCalledTimes(1);
    expect(t.app.beforeQuit()).toBe(false);
    fs.rmSync(f.dir, { recursive: true, force: true });
  });

  test('a dropped download is not installed on quit', async () => {
    const f = installerFile();
    const t = setup({ platform: 'darwin', arch: 'arm64' });
    await toReady(t, f, 'darwin-arm64');
    t.setAnswer({ version: null });
    await t.app.check();
    expect(t.app.beforeQuit()).toBe(false);
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    fs.rmSync(f.dir, { recursive: true, force: true });
  });

  test('Restart now on macOS relaunches after installing', async () => {
    const f = installerFile();
    const t = setup({ platform: 'darwin', arch: 'arm64' });
    await toReady(t, f, 'darwin-arm64');
    expect(t.app.restartNow()).toBe(true);
    expect(t.updater.autoRunAppAfterInstall).toBe(true);
    fs.rmSync(f.dir, { recursive: true, force: true });
  });
});
