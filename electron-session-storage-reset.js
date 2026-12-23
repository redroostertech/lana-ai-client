'use strict';

/**
 * Removes the saved sessionStorage (<userData>/Session Storage) at each
 * launch, before the first window.
 *
 * sessionStorage lasts one window session: a new launch never reads what an
 * earlier one saved. Chromium still writes it to disk, and those copies stayed
 * on disk across launches. Search results stored there before the backend
 * stopped sending secrets could hold a coworker's password hash or a
 * connection's credentials. Electron's clearStorageData has no session storage
 * option, so the folder is removed before Chromium opens it. Local Storage,
 * IndexedDB and everything else under userData are left alone.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const FOLDER = 'Session Storage';

/**
 * @param {string} userDataDir - app.getPath('userData')
 * @returns {boolean} true when the folder is gone (or was never there)
 */
function resetSessionStorage(userDataDir) {
  if (typeof userDataDir !== 'string' || !path.isAbsolute(userDataDir)) {
    return false;
  }
  const dir = path.resolve(userDataDir);
  if (dir === path.parse(dir).root || dir === path.resolve(os.homedir())) {
    return false;
  }
  try {
    fs.rmSync(path.join(dir, FOLDER), { recursive: true, force: true });
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = { resetSessionStorage };
