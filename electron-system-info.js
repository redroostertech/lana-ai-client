/**
 * Settings > General: facts about this computer and this copy of the LANA client, and its
 * software update status. Main process only; the renderer formats the numbers
 * (src/js/settings-general.model.js).
 *
 *   systemInfo(deps)            the About and Language & region facts
 *   registerSystemInfoIpc(...)  settings:system-info, settings:update-status,
 *                               settings:check-for-updates, settings:install-update (restart now)
 *
 * Nothing here is sent anywhere. The computer name is shown only on this computer.
 */
'use strict';

const os = require('os');
const fs = require('fs');

/** The computer's name without the network suffix macOS adds ("Michaels-Mac.local"). */
function computerName(hostname) {
  return String(hostname || '').replace(/\.local$/i, '');
}

/** Disk capacity and free space of the volume holding `dir`, or nulls when it cannot be read. */
function storage(dir, statfs = fs.statfsSync) {
  try {
    const stats = statfs(dir);
    return { totalBytes: stats.blocks * stats.bsize, freeBytes: stats.bavail * stats.bsize };
  } catch (_) {
    return { totalBytes: null, freeBytes: null };
  }
}

function list(read) {
  try {
    const value = read();
    return Array.isArray(value) ? value : [];
  } catch (_) {
    return [];
  }
}

/**
 * @param {object} deps
 * @param {Electron.App} deps.app
 * @param {string} deps.displayVersion   the client's own version label ("v4.1.0")
 * @param {NodeJS.Process} [deps.processRef]
 * @param {typeof os} [deps.osRef]
 * @param {Function} [deps.statfs]
 */
function systemInfo({ app, displayVersion, processRef = process, osRef = os, statfs = fs.statfsSync }) {
  const cpus = list(() => osRef.cpus());
  const versions = processRef.versions || {};
  return {
    app: {
      version: app.getVersion(),
      displayVersion: displayVersion || `v${app.getVersion()}`,
      packaged: Boolean(app.isPackaged),
      electron: versions.electron || null,
      chrome: versions.chrome || null,
      node: versions.node || null,
    },
    device: {
      computerName: computerName(osRef.hostname()),
      platform: processRef.platform,
      osVersion: typeof processRef.getSystemVersion === 'function' ? processRef.getSystemVersion() : osRef.release(),
      arch: processRef.arch,
      cpuModel: cpus.length ? String(cpus[0].model || '').trim() : null,
      cpuCores: cpus.length || null,
      memoryBytes: osRef.totalmem(),
    },
    storage: storage(app.getPath('userData'), statfs),
    locale: {
      appLocale: app.getLocale(),
      systemLocale: typeof app.getSystemLocale === 'function' ? app.getSystemLocale() : null,
      preferredLanguages: typeof app.getPreferredSystemLanguages === 'function' ? list(() => app.getPreferredSystemLanguages()) : [],
    },
  };
}

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {object} deps
 * @param {Electron.App} deps.app
 * @param {() => string} deps.displayVersion
 * @param {() => object|null} deps.appUpdater   electron-updater-custom.js createAppUpdater(), once started
 * @param {(...args: unknown[]) => void} deps.logError
 */
function registerSystemInfoIpc(ipcMain, deps) {
  function status(state) {
    const s = state || (deps.appUpdater() ? deps.appUpdater().status() : null);
    return {
      currentVersion: deps.displayVersion(),
      packaged: Boolean(deps.app.isPackaged),
      lastChecked: s ? s.lastChecked : null,
      // phase: idle | checking | up_to_date | downloading | ready | error
      update: s ? { phase: s.phase, version: s.version, required: s.required, rollback: s.rollback,
        percent: s.percent, notes: s.notes, error: s.error } : null,
    };
  }

  ipcMain.handle('settings:system-info', async () => {
    try {
      return { success: true, info: systemInfo({ app: deps.app, displayVersion: deps.displayVersion() }) };
    } catch (error) {
      deps.logError('[settings] Failed to read system info', error);
      return { success: false, error: 'LANA could not read this computer\'s details.' };
    }
  });

  ipcMain.handle('settings:update-status', async () => ({ success: true, status: status() }));

  ipcMain.handle('settings:check-for-updates', async () => {
    const updater = deps.appUpdater();
    if (!updater) return { success: false, error: 'LANA could not check for updates. Try again.' };
    try {
      return { success: true, status: status(await updater.check()) };
    } catch (error) {
      deps.logError('[settings] Update check failed', error);
      return { success: false, error: 'LANA could not check for updates. Try again.' };
    }
  });

  // Restart now: installs the update that is ready (quits and starts LANA again).
  ipcMain.handle('settings:install-update', async () => {
    const updater = deps.appUpdater();
    return { success: Boolean(updater && updater.restartNow()) };
  });
}

module.exports = { systemInfo, registerSystemInfoIpc, computerName, storage };
