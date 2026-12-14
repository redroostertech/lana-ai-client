'use strict';

/** Settings > General facts and update status from the main process (electron-system-info.js). */
jest.mock('electron', () => ({}), { virtual: true });
const { systemInfo, registerSystemInfoIpc, computerName, storage } = require('../../electron-system-info');

const fakeApp = {
  isPackaged: true,
  getVersion: () => '4.1.0',
  getPath: () => '/Users/test/Library/Application Support/Lana AI',
  getLocale: () => 'en-US',
  getSystemLocale: () => 'en-US',
  getPreferredSystemLanguages: () => ['en-US', 'es-MX'],
};
const fakeOs = {
  hostname: () => 'Studio.local',
  cpus: () => [{ model: 'Apple M3 Max ' }, { model: 'Apple M3 Max' }],
  totalmem: () => 64 * 1024 ** 3,
  release: () => '25.3.0',
};
const fakeProcess = { platform: 'darwin', arch: 'arm64', versions: { electron: '44.9.1', chrome: '146.0', node: '24.11.0' }, getSystemVersion: () => '26.3.0' };

describe('systemInfo', () => {
  test('reports the app, the computer, its storage and locale', () => {
    const info = systemInfo({ app: fakeApp, displayVersion: 'v4.1.0', processRef: fakeProcess, osRef: fakeOs, statfs: () => ({ blocks: 1000, bsize: 4096, bavail: 250 }) });
    expect(info).toEqual({
      app: { version: '4.1.0', displayVersion: 'v4.1.0', packaged: true, electron: '44.9.1', chrome: '146.0', node: '24.11.0' },
      device: { computerName: 'Studio', platform: 'darwin', osVersion: '26.3.0', arch: 'arm64', cpuModel: 'Apple M3 Max', cpuCores: 2, memoryBytes: 64 * 1024 ** 3 },
      storage: { totalBytes: 4096000, freeBytes: 1024000 },
      locale: { appLocale: 'en-US', systemLocale: 'en-US', preferredLanguages: ['en-US', 'es-MX'] },
    });
  });

  test('a disk it cannot read gives nulls, not an error', () => {
    expect(storage('/nowhere', () => { throw new Error('ENOENT'); })).toEqual({ totalBytes: null, freeBytes: null });
  });

  test('the .local suffix is dropped from the computer name', () => {
    expect(computerName('Michaels-Mac.local')).toBe('Michaels-Mac');
    expect(computerName('DESKTOP-1234')).toBe('DESKTOP-1234');
  });
});

describe('update IPC', () => {
  function setup(state, { started = true } = {}) {
    const handlers = {};
    const ipcMain = { handle: (channel, fn) => { handlers[channel] = fn; } };
    const updater = {
      status: jest.fn(() => state),
      check: jest.fn(() => Promise.resolve(state)),
      restartNow: jest.fn(() => state.phase === 'ready'),
    };
    registerSystemInfoIpc(ipcMain, {
      app: fakeApp,
      displayVersion: () => 'v4.1.0',
      appUpdater: () => (started ? updater : null),
      logError: () => {},
    });
    return { handlers, updater };
  }

  const ready = { phase: 'ready', version: '4.2.0', required: false, rollback: false, percent: 100, notes: 'Faster search.', error: null, lastChecked: '2026-11-08T18:42:00.000Z' };

  test('before updates start: the version and no state', async () => {
    const { handlers } = setup(ready, { started: false });
    expect(await handlers['settings:update-status']()).toEqual({ success: true, status: { currentVersion: 'v4.1.0', packaged: true, lastChecked: null, update: null } });
  });

  test('the status carries the updater state', async () => {
    const { handlers } = setup(ready);
    const answer = await handlers['settings:update-status']();
    expect(answer.status.lastChecked).toBe('2026-11-08T18:42:00.000Z');
    expect(answer.status.update).toEqual({ phase: 'ready', version: '4.2.0', required: false, rollback: false, percent: 100, notes: 'Faster search.', error: null });
  });

  test('check asks the updater and returns its new state', async () => {
    const { handlers, updater } = setup({ ...ready, phase: 'downloading', percent: 0 });
    const answer = await handlers['settings:check-for-updates']();
    expect(updater.check).toHaveBeenCalled();
    expect(answer.status.update.phase).toBe('downloading');
  });

  test('restart now installs only a ready update', async () => {
    expect(await setup(ready).handlers['settings:install-update']()).toEqual({ success: true });
    expect(await setup({ ...ready, phase: 'downloading' }).handlers['settings:install-update']()).toEqual({ success: false });
  });
});
