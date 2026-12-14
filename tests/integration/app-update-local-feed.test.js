'use strict';

/**
 * The app updater end to end against a LOCAL feed, with the real electron-updater:
 * a test-signed release manifest names a fake installer served over https from a scratch
 * directory; the version-check answer is verified, the pinned provider hands exactly that
 * file to electron-updater, which downloads it, checks its sha256 and reports it ready.
 * Nothing is installed: the fake app's quit hook is never called, and everything lives in
 * a temporary directory removed afterwards.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { NsisUpdater, Provider } = require('electron-updater');
const { resolveFiles } = require('electron-updater/out/providers/Provider');
const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor');
const { createAppUpdater } = require('../../electron-updater-custom');
const { testKey, manifest, answerFor } = require('../helpers/release-fixture');

function hasOpenssl() {
  try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch (_) { return false; }
}

const run = hasOpenssl() ? describe : describe.skip;

run('app update against a local feed', () => {
  let dir;
  let server;
  let base;
  let cert;
  const installer = crypto.randomBytes(256 * 1024);
  const sha = crypto.createHash('sha256').update(installer).digest('hex');
  let served = [];

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lana-app-update-feed-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
      '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore' });
    cert = fs.readFileSync(path.join(dir, 'cert.pem'));
    fs.mkdirSync(path.join(dir, 'feed', '4.2.0'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'feed', '4.2.0', 'LanaAI-Setup-4.2.0.exe'), installer);
    server = https.createServer({ key: fs.readFileSync(path.join(dir, 'key.pem')), cert }, (req, res) => {
      served.push(req.url);
      const file = path.join(dir, 'feed', decodeURIComponent(req.url.split('?')[0]));
      if (!file.startsWith(path.join(dir, 'feed')) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      const body = fs.readFileSync(file);
      res.writeHead(200, { 'Content-Length': body.length, 'Content-Type': 'application/octet-stream' });
      res.end(body);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `https://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  function realUpdater() {
    fs.writeFileSync(path.join(dir, 'app-update.yml'), 'provider: generic\nurl: https://127.0.0.1/\nupdaterCacheDirName: lana-test-updater\n');
    const quit = jest.fn();
    const fakeApp = {
      version: '4.1.0', name: 'lana-test', isPackaged: true,
      appUpdateConfigPath: path.join(dir, 'app-update.yml'),
      userDataPath: path.join(dir, 'userData'),
      baseCachePath: path.join(dir, 'cache'),
      whenReady: () => Promise.resolve(), relaunch: jest.fn(), quit, onQuit: jest.fn()
    };
    const updater = new NsisUpdater(null, fakeApp);
    // Node https with the test certificate, instead of Electron's net module.
    class NodeExecutor extends ElectronHttpExecutor {
      createRequest(options, callback) {
        const req = https.request({ ...options, ca: cert }, callback);
        return req;
      }
    }
    updater.httpExecutor = new NodeExecutor();
    updater.logger = null;
    return { updater, fakeApp };
  }

  function start(answer, updater) {
    return new Promise((resolve) => {
      const states = [];
      const app = createAppUpdater({
        autoUpdater: updater, Provider, resolveFiles,
        app: { getVersion: () => '4.1.0', isPackaged: true },
        postJson: () => Promise.resolve(answer),
        savedServer: () => ({ orgId: 'test-firm' }),
        idleSeconds: () => 0,
        onState: (s) => { states.push(s); if (s.phase === 'ready' || s.phase === 'error') resolve({ app, states }); },
        platform: 'win32', arch: 'x64', trustedKeys: key.trustedKeys,
        timers: { setInterval: () => 0, clearInterval: () => {} }
      });
      app.start();
    });
  }

  const key = testKey();

  test('downloads exactly the pinned installer, checks it, and is ready to install on restart', async () => {
    const m = manifest({ client: { installers: { 'win32-x64': { url: `${base}/4.2.0/LanaAI-Setup-4.2.0.exe`, sha256: sha, bytes: installer.length, signed: true } } } });
    const { updater, fakeApp } = realUpdater();
    served = [];
    const { app } = await start(answerFor(m, key, 'win32-x64'), updater);
    expect(app.status()).toMatchObject({ phase: 'ready', version: '4.2.0' });
    expect(served).toEqual(['/4.2.0/LanaAI-Setup-4.2.0.exe']);
    const cached = path.join(dir, 'cache', 'lana-test-updater', 'pending', 'LanaAI-Setup-4.2.0.exe');
    expect(crypto.createHash('sha256').update(fs.readFileSync(cached)).digest('hex')).toBe(sha);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(fakeApp.quit).not.toHaveBeenCalled();
  }, 30000);

  test('a feed file that differs from the signed sha256 is rejected while downloading', async () => {
    const m = manifest({ client: { installers: { 'win32-x64': { url: `${base}/4.2.0/LanaAI-Setup-4.2.0.exe`, sha256: 'f'.repeat(64), bytes: installer.length, signed: true } } } });
    const { updater, fakeApp } = realUpdater();
    const { app } = await start(answerFor(m, key, 'win32-x64'), updater);
    expect(app.status().phase).toBe('error');
    expect(app.restartNow()).toBe(false);
    expect(fakeApp.quit).not.toHaveBeenCalled();
  }, 30000);
});
