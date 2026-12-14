'use strict';

/** The app updater's wiring (electron-updater-custom.js) with a stand-in electron-updater. */
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createAppUpdater, CHECK_EVERY_MS } = require('../../electron-updater-custom');
const { testKey, manifest, answerFor } = require('../helpers/release-fixture');

const key = testKey();

class FakeProvider {
  constructor(runtimeOptions) { this.runtimeOptions = runtimeOptions; }
}

function fakeUpdater() {
  const u = new EventEmitter();
  u.setFeedURL = jest.fn((opts) => { u.feed = opts; });
  u.checkForUpdates = jest.fn(() => Promise.resolve(null));
  u.quitAndInstall = jest.fn();
  return u;
}

function setup({ answer, version = '4.1.0', packaged = true, idle = 0, hour = 14, platform = 'darwin', arch = 'arm64' } = {}) {
  const updater = fakeUpdater();
  const states = [];
  const intervals = [];
  const postJson = jest.fn(() => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)));
  const app = createAppUpdater({
    autoUpdater: updater,
    Provider: FakeProvider,
    resolveFiles: (info, base) => [{ url: base, info: info.files[0] }],
    app: { getVersion: () => version, isPackaged: packaged },
    postJson,
    savedServer: () => ({ orgId: 'norton' }),
    idleSeconds: () => idle,
    onState: (s) => states.push(s),
    platform,
    arch,
    trustedKeys: key.trustedKeys,
    now: () => new Date(2026, 10, 18, hour, 0),
    timers: { setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: () => {} }
  });
  return { app, updater, states, intervals, postJson };
}

const flush = () => new Promise((r) => setImmediate(r));

test('configures a pinned provider: auto download, install on quit, no downgrade, no differential', () => {
  const { app, updater } = setup({ answer: {}, platform: 'win32', arch: 'x64' });
  app.start();
  expect(updater.feed.provider).toBe('custom');
  expect(updater.autoDownload).toBe(true);
  expect(updater.autoInstallOnAppQuit).toBe(true);
  expect(updater.allowDowngrade).toBe(false);
  expect(updater.disableDifferentialDownload).toBe(true);
});

test('on macOS install on quit goes through LANA (Squirrel is not armed at download)', () => {
  const { app, updater } = setup({ answer: {} });
  app.start();
  expect(updater.autoInstallOnAppQuit).toBe(false);
});

test('checks at start and every 4 hours, asking for this firm and platform', async () => {
  const { app, intervals, postJson } = setup({ answer: {} });
  app.start();
  await flush();
  expect(postJson).toHaveBeenCalledWith(expect.stringMatching(/\/lana-ai\/v1\/client\/version-check$/),
    { client_version: '4.1.0', platform: 'darwin', arch: 'arm64', org_id: 'norton' }, expect.any(Object));
  expect(intervals.map((i) => i.ms)).toContain(CHECK_EVERY_MS);
  expect(CHECK_EVERY_MS).toBe(4 * 60 * 60 * 1000);
});

test('the pinned provider reports exactly the chosen installer with its sha256', async () => {
  const { app, updater } = setup({ answer: answerFor(manifest(), key, 'darwin-arm64') });
  app.start();
  await flush();
  expect(updater.checkForUpdates).toHaveBeenCalled();
  const provider = new updater.feed.updateProvider(updater.feed, updater, {});
  const info = await provider.getLatestVersion();
  expect(info).toMatchObject({ version: '4.2.0', sha2: 'a'.repeat(64), path: 'https://releases.lanaai.io/client/4.2.0/LanaAI-4.2.0-arm64-mac.zip' });
  expect(info.files).toEqual([{ url: info.path, sha2: 'a'.repeat(64), size: 10 }]);
  expect(app.status()).toMatchObject({ phase: 'downloading', version: '4.2.0', required: false });
});

test('an unverified answer downloads nothing', async () => {
  const answer = { ...answerFor(manifest(), key, 'darwin-arm64'), url: 'https://evil.example/x.zip' };
  const { app, updater } = setup({ answer });
  app.start();
  await flush();
  expect(updater.checkForUpdates).not.toHaveBeenCalled();
  expect(app.status().phase).toBe('up_to_date');
});

test('a copy run from source never downloads', async () => {
  const { app, updater } = setup({ answer: answerFor(manifest(), key, 'darwin-arm64'), packaged: false });
  app.start();
  await flush();
  expect(updater.checkForUpdates).not.toHaveBeenCalled();
});

test('rollback turns allowDowngrade on only for that answer', async () => {
  const { app, updater } = setup({ answer: answerFor(manifest(), key, 'darwin-arm64', { rollback: true }), version: '4.5.0' });
  app.start();
  await flush();
  expect(updater.allowDowngrade).toBe(true);
  expect(app.status()).toMatchObject({ phase: 'downloading', rollback: true });
});

function downloaded(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lana-upd-test-'));
  const file = path.join(dir, 'LanaAI-4.2.0-arm64-mac.zip');
  fs.writeFileSync(file, content);
  return { file, sha: crypto.createHash('sha256').update(content).digest('hex'), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('a downloaded file that matches: ready, and Restart now installs', async () => {
  const d = downloaded('installer bytes');
  const m = manifest({ client: { installers: { 'darwin-arm64': { url: 'https://releases.lanaai.io/c/a.zip', sha256: d.sha, bytes: 15, signed: true } } } });
  const { app, updater } = setup({ answer: answerFor(m, key, 'darwin-arm64') });
  app.start();
  await flush();
  updater.emit('update-downloaded', { version: '4.2.0', downloadedFile: d.file });
  await new Promise((r) => setTimeout(r, 50));
  expect(app.status().phase).toBe('ready');
  expect(updater.quitAndInstall).not.toHaveBeenCalled();
  expect(app.restartNow()).toBe(true);
  expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  d.done();
});

test('a downloaded file that does not match is never installed', async () => {
  const d = downloaded('tampered');
  const { app, updater } = setup({ answer: answerFor(manifest(), key, 'darwin-arm64') });
  app.start();
  await flush();
  updater.emit('update-downloaded', { version: '4.2.0', downloadedFile: d.file });
  await new Promise((r) => setTimeout(r, 50));
  expect(app.status().phase).toBe('error');
  expect(updater.autoInstallOnAppQuit).toBe(false);
  expect(app.restartNow()).toBe(false);
  d.done();
});

test('a required version installs as soon as it is downloaded', async () => {
  const d = downloaded('installer bytes');
  const m = manifest({ client: { installers: { 'darwin-arm64': { url: 'https://releases.lanaai.io/c/a.zip', sha256: d.sha, bytes: 15, signed: true } } } });
  const { app, updater, states } = setup({ answer: answerFor(m, key, 'darwin-arm64'), version: '4.0.0' });
  app.start();
  await flush();
  expect(states.some((s) => s.phase === 'downloading' && s.required)).toBe(true);
  updater.emit('update-downloaded', { version: '4.2.0', downloadedFile: d.file });
  await new Promise((r) => setTimeout(r, 50));
  expect(updater.quitAndInstall).toHaveBeenCalled();
  d.done();
});

test('overnight and idle: a ready update restarts LANA; during the day it waits', async () => {
  const d = downloaded('installer bytes');
  const m = manifest({ client: { installers: { 'darwin-arm64': { url: 'https://releases.lanaai.io/c/a.zip', sha256: d.sha, bytes: 15, signed: true } } } });
  const day = setup({ answer: answerFor(m, key, 'darwin-arm64'), idle: 7200, hour: 14 });
  day.app.start();
  await flush();
  day.updater.emit('update-downloaded', { downloadedFile: d.file });
  await new Promise((r) => setTimeout(r, 50));
  day.app.overnightTick();
  expect(day.updater.quitAndInstall).not.toHaveBeenCalled();

  const night = setup({ answer: answerFor(m, key, 'darwin-arm64'), idle: 7200, hour: 3 });
  night.app.start();
  await flush();
  night.updater.emit('update-downloaded', { downloadedFile: d.file });
  await new Promise((r) => setTimeout(r, 50));
  night.app.overnightTick();
  expect(night.updater.quitAndInstall).toHaveBeenCalled();
  d.done();
});

test('the version check failing is an error state, and the next check tries again', async () => {
  const { app, postJson } = setup({ answer: new Error('getaddrinfo ENOTFOUND') });
  app.start();
  await flush();
  expect(app.status()).toMatchObject({ phase: 'error', error: 'LANA could not reach the update service.' });
  await app.check();
  expect(postJson).toHaveBeenCalledTimes(2);
});
