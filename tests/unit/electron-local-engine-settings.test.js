/**
 * "Work offline on this computer" persistence (electron-storage.js localEngine) and the
 * main-process host (electron-local-engine.js): the setting is saved, the API
 * base follows it, and the sync IPC answers the renderer.
 */

const path = require('path');
const os = require('os');

jest.mock('electron-store', () => class MockStore {
  constructor() { this._data = {}; }
  get(key, def) { return Object.prototype.hasOwnProperty.call(this._data, key) ? this._data[key] : def; }
  set(key, value) { this._data[key] = value; }
  delete(key) { delete this._data[key]; }
  clear() { this._data = {}; }
  get store() { return this._data; }
});

jest.mock('electron', () => ({ app: { getPath: () => '/tmp/lana-test-userdata' } }), { virtual: true });

const storage = require(path.join(__dirname, '../../electron-storage.js'));
const { createLocalEngineHost, CHANNELS } = require('../../electron-local-engine');

const CHEF = 'https://chef.example.test';
const ENGINE = 'http://127.0.0.1:46180';

function fakeIpc() {
  const handlers = {};
  const listeners = {};
  return {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: (channel, fn) => { listeners[channel] = fn; },
    invoke: (channel, payload) => handlers[channel]({}, payload),
    sendSync: (channel) => { const event = {}; listeners[channel](event); return event.returnValue; }
  };
}

describe('electron-storage: a hardware box Chef pin', () => {
  beforeEach(() => storage.clearAllData());

  test.each([undefined, ' ', 'file:///login.html', 'invalid'])('rejects an unusable server address %p without replacing the firm', (url) => {
    storage.saveServerConnection({ url: CHEF, orgId: 'firm' });
    expect(storage.saveServerConnection({ url, orgId: 'other' })).toBe(false);
    expect(storage.getSavedServer()).toMatchObject({ url: CHEF, orgId: 'firm' });
  });

  test('the control plane pin is saved and the address is https', () => {
    storage.saveServerConnection({ url: 'http://10.0.0.5:8080', host: '10.0.0.5', port: 8080, orgId: 'smithlaw', chefCertSha256: 'AB'.repeat(32) });
    expect(storage.getSavedServer()).toMatchObject({ url: 'https://10.0.0.5:8080', chefCertSha256: 'ab'.repeat(32) });
  });

  test('control: no pin (a cloud firm) keeps the address and saves none', () => {
    storage.saveServerConnection({ url: CHEF, orgId: 'cloudfirm' });
    expect(storage.getSavedServer()).toMatchObject({ url: CHEF, chefCertSha256: null });
    storage.saveServerConnection({ host: '10.0.0.5', port: 8080, orgId: 'smithlaw', chefCertSha256: 'not-a-pin' });
    expect(storage.getSavedServer()).toMatchObject({ url: 'http://10.0.0.5:8080', chefCertSha256: null });
  });
});

describe('electron-storage localEngine settings', () => {
  beforeEach(() => storage.clearAllData());

  test('defaults: enabled unset (on when configured), no root, no port', () => {
    expect(storage.getLocalEnginePreferences()).toEqual({ enabled: null, root: null, port: null, backgroundJobs: null, engineId: null });
  });

  test('saves and reads back the setting, root and port', () => {
    storage.updateLocalEnginePreferences({ enabled: false });
    storage.updateLocalEnginePreferences({ root: ' /opt/engine ', port: 48123 });
    expect(storage.getLocalEnginePreferences()).toEqual({ enabled: false, root: '/opt/engine', port: 48123, backgroundJobs: null, engineId: null });
  });

  test('invalid values are not stored', () => {
    storage.updateLocalEnginePreferences({ enabled: 'yes', root: '', port: 99999, backgroundJobs: 'on', engineId: 'x y' });
    expect(storage.getLocalEnginePreferences()).toEqual({ enabled: null, root: null, port: null, backgroundJobs: null, engineId: null });
  });

  test('logging out (clearing the saved server) keeps the setting', () => {
    storage.updateLocalEnginePreferences({ enabled: false });
    storage.saveServerConnection({ url: CHEF, orgId: 'org-1' });
    storage.clearSavedServer();
    expect(storage.getLocalEnginePreferences().enabled).toBe(false);
  });
});

describe('local engine host', () => {
  let ipc;
  let host;
  const realFetch = global.fetch;

  beforeEach(() => {
    storage.clearAllData();
    storage.saveServerConnection({ url: CHEF, orgId: 'org-1', orgName: 'Example' });
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok', chef: { status: 'ready', reachable: true } }) }));
    ipc = fakeIpc();
    host = createLocalEngineHost({
      ipcMain: ipc,
      app: { getPath: () => os.tmpdir(), isPackaged: false },
      storage,
      getWindows: () => [],
      env: { LANA_ENGINE_URL: ENGINE },
      log: { info() {}, warn() {}, error() {} }
    });
    host.registerIpc();
  });

  afterEach(async () => {
    await host.stop();
    global.fetch = realFetch;
  });

  test('engine on by default: the API base and the saved server url are the engine', async () => {
    await host.sync();
    expect(ipc.sendSync(CHANNELS.apiBaseSync)).toBe(ENGINE);
    expect(host.present(storage.getSavedServer())).toMatchObject({ url: ENGINE, chefUrl: CHEF });
    expect(storage.getSavedServer().url).toBe(CHEF);
  });

  test('turning the setting off persists it and the API base goes back to Chef', async () => {
    await host.sync();
    const result = await ipc.invoke(CHANNELS.setEnabled, { enabled: false });
    expect(result.success).toBe(true);
    expect(result.status).toMatchObject({ enabled: false, inUse: false, apiBase: CHEF });
    expect(storage.getLocalEnginePreferences().enabled).toBe(false);
    expect(ipc.sendSync(CHANNELS.apiBaseSync)).toBe(CHEF);
  });

  test('turning it back on uses the engine again', async () => {
    storage.updateLocalEnginePreferences({ enabled: false });
    await host.sync();
    const result = await ipc.invoke(CHANNELS.setEnabled, { enabled: true });
    expect(result.status).toMatchObject({ enabled: true, inUse: true, apiBase: ENGINE });
  });

  test('the switch tells the host, so the local servers follow it; isEnabled() says off only when turned off', async () => {
    await host.sync();
    const seen = [];
    host.onEnabledChanged((enabled) => { seen.push(enabled); });
    expect(host.isEnabled()).toBe(true);
    await ipc.invoke(CHANNELS.setEnabled, { enabled: false });
    expect(host.isEnabled()).toBe(false);
    await ipc.invoke(CHANNELS.setEnabled, { enabled: true });
    expect(seen).toEqual([false, true]);
    expect(host.isEnabled()).toBe(true);
  });

  test('a non-boolean setting is refused', async () => {
    expect((await ipc.invoke(CHANNELS.setEnabled, { enabled: 'off' })).success).toBe(false);
  });

  test('"Run my background jobs on this computer" is on by default while the engine is on, saved when changed, and off whenever the engine is off', async () => {
    await host.sync();
    expect(host.status().backgroundJobs).toEqual({ enabled: true, setting: null });
    const off = await ipc.invoke(CHANNELS.setBackgroundJobs, { enabled: false });
    expect(off).toMatchObject({ success: true, status: { backgroundJobs: { enabled: false, setting: false } } });
    expect(storage.getLocalEnginePreferences().backgroundJobs).toBe(false);
    const on = await ipc.invoke(CHANNELS.setBackgroundJobs, { enabled: true });
    expect(on.status.backgroundJobs).toEqual({ enabled: true, setting: true });
    await ipc.invoke(CHANNELS.setEnabled, { enabled: false });
    expect(host.status().backgroundJobs).toEqual({ enabled: false, setting: true });
    expect((await ipc.invoke(CHANNELS.setBackgroundJobs, { enabled: 'yes' })).success).toBe(false);
  });

  test('the background jobs status says when the engine cannot be asked (attach mode has no control secret)', async () => {
    await host.sync();
    expect(await ipc.invoke(CHANNELS.backgroundJobs)).toEqual({ success: false, error: 'not_running' });
  });
});
