/**
 * The desktop app updates itself (updates contract section 6).
 *
 * At start and every 4 hours the app asks the portal's version-check which app version
 * its firm runs. The answer is the app paired with the release the firm's backend runs,
 * with that release's signed manifest (electron-update-decision.js checks the signature,
 * that the installer is the manifest's own, no downgrade unless the firm is rolled back).
 * Then electron-updater downloads EXACTLY that installer in the background (a pinned
 * provider: no channel file, no "latest"), checks its sha256 while downloading, and
 * installs it the next time the app quits (autoInstallOnAppQuit). The operating system
 * checks the installer's code signature (Squirrel.Mac on macOS; the publisher name on
 * Windows when the build is signed).
 *
 * What people see:
 *   - downloading: nothing, unless the version is required
 *   - ready: a banner "Restart to update" (the app shell), and Settings > General
 *   - required: the app shows the update page and blocks use until it is installed
 *   - overnight, when the computer has been idle, a ready update restarts LANA itself
 *
 * State is broadcast on 'app-update:state' and read with 'app-update:status'.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const decision = require('./electron-update-decision');

const VERSION_CHECK_URL = 'https://www.redroostertec.com/lana-ai/v1/client/version-check';
// Automatic restarts to install one version stop after this many attempts that left the
// app on its old version (the computer refused the installer).
const MAX_INSTALL_ATTEMPTS = 2;
const SUPPORT_LINE = 'Contact your administrator or LANA support at support@redroostertec.com.';

/**
 * Install attempts per version, on disk (userData/app-update-attempts.json), so a required
 * update the computer will not install cannot restart LANA forever.
 * @param {string} file
 */
function createInstallAttempts(file) {
  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return data && typeof data === 'object' ? data : {};
    } catch (_) {
      return {};
    }
  }
  function write(data) {
    try {
      fs.writeFileSync(file, JSON.stringify(data));
    } catch (_) { /* best effort: the next start counts again */ }
  }
  return {
    get: (version) => Number(read()[version]) || 0,
    increment(version) {
      const data = read();
      data[version] = (Number(data[version]) || 0) + 1;
      write(data);
      return data[version];
    },
    clear: () => write({})
  };
}
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const OVERNIGHT_TICK_MS = 10 * 60 * 1000;

/** Hash a downloaded file (sha256 hex). */
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * The electron-updater provider for one pinned installer: it reports exactly the target
 * the decision chose and resolves exactly its URL, with its sha256 (`sha2`, which the
 * downloader checks while it writes the file).
 */
function pinnedProviderClass(Provider, resolveFiles) {
  return class PinnedReleaseProvider extends Provider {
    constructor(options, updater, runtimeOptions) {
      super(runtimeOptions);
      this.options = options;
    }

    async getLatestVersion() {
      const target = this.options.getTarget();
      if (!target) throw new Error('No app version is pinned for this computer');
      const file = { url: target.url, sha2: target.sha256 };
      if (target.bytes) file.size = target.bytes;
      return { version: target.version, files: [file], path: target.url, sha2: target.sha256, releaseDate: new Date().toISOString() };
    }

    resolveFiles(updateInfo) {
      return resolveFiles(updateInfo, new URL(this.options.getTarget().url));
    }
  };
}

/**
 * @param {object} deps
 * @param {object} deps.autoUpdater           electron-updater's autoUpdater (or a test double)
 * @param {Function} deps.Provider            electron-updater's Provider base class
 * @param {Function} deps.resolveFiles        electron-updater's resolveFiles
 * @param {{getVersion: () => string, isPackaged: boolean}} deps.app
 * @param {(url: string, body: object, headers: object) => Promise<object>} deps.postJson
 * @param {() => ({orgId?: string}|null)} deps.savedServer
 * @param {() => number} deps.idleSeconds      seconds since the last input
 * @param {(state: object) => void} deps.onState
 * @param {object} [deps.log]                  { info, warn, error }
 * @param {string} [deps.platform] [deps.arch]
 * @param {string} [deps.versionCheckUrl]
 * @param {object} [deps.trustedKeys]
 * @param {() => Date} [deps.now]
 * @param {object} [deps.timers]               { setInterval, clearInterval }
 */
function createAppUpdater(deps) {
  const log = deps.log || { info() {}, warn() {}, error() {} };
  const now = deps.now || (() => new Date());
  const timers = deps.timers || { setInterval, clearInterval };
  const platform = deps.platform || process.platform;
  const arch = deps.arch || process.arch;
  const updater = deps.autoUpdater;
  const checkUrl = deps.versionCheckUrl || VERSION_CHECK_URL;

  let target = null;          // { version, url, sha256, bytes } being downloaded or ready
  let readyFile = null;       // the downloaded installer, while ready
  let quitting = false;       // LANA is installing on quit (macOS)
  let checking = false;
  const attempts = deps.installAttempts || { get: () => 0, increment: () => 1, clear() {} };
  // macOS: Squirrel.Mac installs whatever it has staged, so the download is staged only
  // when LANA installs it (Restart now, or on quit through beforeQuit), never at download.
  const stageAtInstall = platform === 'darwin';
  let handles = [];
  const state = {
    phase: 'idle',            // idle | checking | up_to_date | downloading | ready | error
    currentVersion: deps.app.getVersion(),
    version: null,
    required: false,
    rollback: false,
    percent: 0,
    release: null,
    notes: null,
    lastChecked: null,
    error: null,
    packaged: Boolean(deps.app.isPackaged),
    installBlocked: false
  };

  function emit(patch) {
    Object.assign(state, patch);
    try { deps.onState({ ...state }); } catch (error) { log.error('[updates] state listener failed', error); }
  }

  function configure() {
    const Pinned = pinnedProviderClass(deps.Provider, deps.resolveFiles);
    updater.setFeedURL({ provider: 'custom', updateProvider: Pinned, getTarget: () => target });
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = !stageAtInstall;
    updater.allowDowngrade = false;
    // Exactly the named file, checked whole: no blockmap differential download.
    updater.disableDifferentialDownload = true;
    updater.on('download-progress', (p) => emit({ phase: 'downloading', percent: Math.round(p && p.percent || 0) }));
    updater.on('update-downloaded', (info) => { onDownloaded(info).catch((error) => fail(error)); });
    updater.on('error', (error) => fail(error));
  }

  function fail(error) {
    log.error('[updates] update failed', error);
    emit({ phase: 'error', error: 'LANA could not download the update. It will try again.' });
  }

  async function onDownloaded(info) {
    // electron-updater checked the sha256 while it wrote the file; this checks the file
    // that will be installed once more, and turns install-on-quit off if it differs.
    const file = info && info.downloadedFile;
    if (target && file) {
      const actual = await sha256File(file);
      if (actual !== target.sha256) {
        updater.autoInstallOnAppQuit = false;
        log.error(`[updates] downloaded file does not match the release (${actual})`);
        emit({ phase: 'error', error: 'The downloaded update did not match the release, so it will not be installed.' });
        return;
      }
    }
    readyFile = file || null;
    log.info(`[updates] version ${info && info.version} is ready; it installs when LANA restarts`);
    emit({ phase: 'ready', percent: 100, error: null });
    // A required version already blocks use, so it installs as soon as it is here.
    if (state.required) autoRestart();
  }

  /** Forget a ready or downloading update: never installed on quit, its file removed. */
  function discard(reason) {
    log.info(`[updates] dropping version ${target && target.version}: ${reason}`);
    updater.autoInstallOnAppQuit = false;
    if (readyFile) {
      try { fs.rmSync(readyFile, { force: true }); } catch (error) { log.warn('[updates] could not remove the dropped download', error && error.message); }
    }
    readyFile = null;
    target = null;
  }

  function sameTarget(a, b) {
    return Boolean(a && b) && a.version === b.version && a.sha256 === b.sha256 && a.url === b.url;
  }

  async function ask() {
    const server = deps.savedServer ? deps.savedServer() : null;
    const body = { client_version: state.currentVersion, platform, arch };
    if (server && server.orgId) body.org_id = server.orgId;
    return deps.postJson(checkUrl, body, { 'User-Agent': `LanaAI-Client/${state.currentVersion}` });
  }

  /** Ask the portal and act on the answer. Never throws. */
  async function check() {
    if (checking) return { ...state };
    // One download at a time. A ready update is checked again: if the firm's answer no
    // longer names it (its backend was rolled back), it is dropped, never installed.
    if (state.phase === 'downloading' || quitting) return { ...state };
    const wasReady = state.phase === 'ready';
    checking = true;
    if (!wasReady) emit({ phase: 'checking', error: null });
    try {
      let answer;
      try {
        answer = await ask();
      } catch (error) {
        if (wasReady) {
          log.warn('[updates] version check failed; the ready update stays', error && error.message);
          return { ...state };
        }
        throw error;
      }
      const d = decision.decideUpdate({
        currentVersion: state.currentVersion,
        platformKey: decision.platformKey(platform, arch),
        answer,
        trustedKeys: deps.trustedKeys
      });
      const lastChecked = now().toISOString();
      if (wasReady) {
        if (d.action === 'download' && sameTarget(d.target, target)) {
          emit({ lastChecked });
          return { ...state };
        }
        discard(d.action === 'download' ? `the firm now names ${d.target.version}` : 'the firm no longer names it');
      }
      if (d.action !== 'download') {
        if (d.reason === 'unverified' || d.reason === 'mismatch' || d.reason === 'invalid') {
          log.warn(`[updates] answer refused: ${d.reason}${d.error ? ` (${d.error})` : ''}`);
        }
        emit({ phase: 'up_to_date', version: null, required: false, rollback: false, installBlocked: false, release: d.release, lastChecked });
        return { ...state };
      }
      target = d.target;
      updater.allowDowngrade = d.rollback;
      updater.autoInstallOnAppQuit = !stageAtInstall;
      emit({
        phase: 'downloading', version: d.target.version, required: d.required, rollback: d.rollback, installBlocked: false,
        percent: 0, release: d.release, notes: d.notes, lastChecked
      });
      if (!state.packaged) {
        // A copy run from source never downloads or installs anything.
        log.info(`[updates] version ${d.target.version} is available; this copy runs from source, so it is not downloaded`);
        emit({ phase: 'up_to_date', lastChecked });
        return { ...state, available: d.target.version };
      }
      log.info(`[updates] downloading version ${d.target.version}${d.required ? ' (required)' : ''}${d.rollback ? ' (rollback)' : ''}`);
      // autoDownload: checkForUpdates starts the download of the pinned installer.
      // A failed download is reported on 'error' too; its promise is settled here so it is
      // never an unhandled rejection.
      Promise.resolve(updater.checkForUpdates())
        .then((result) => result && result.downloadPromise && result.downloadPromise.catch(() => {}))
        .catch((error) => fail(error));
      return { ...state };
    } catch (error) {
      log.warn('[updates] version check failed', error && error.message);
      emit({ phase: 'error', error: 'LANA could not reach the update service.', lastChecked: now().toISOString() });
      return { ...state };
    } finally {
      checking = false;
    }
  }

  /** Install now: quits LANA, installs and starts it again. */
  function restartNow() {
    if (state.phase !== 'ready' || !target) return false;
    log.info('[updates] restarting to install the update');
    attempts.increment(target.version);
    quitting = true;
    updater.autoRunAppAfterInstall = true;
    updater.quitAndInstall(true, true);
    return true;
  }

  /** Restarts LANA did not ask the person for (required, overnight): stop after the limit. */
  function autoRestart() {
    if (!target) return false;
    if (attempts.get(target.version) >= MAX_INSTALL_ATTEMPTS) {
      log.error(`[updates] version ${target.version} did not install after ${MAX_INSTALL_ATTEMPTS} attempts; not restarting again`);
      emit({
        phase: state.required ? 'error' : state.phase,
        installBlocked: true,
        error: `This computer did not install LANA ${target.version} after ${MAX_INSTALL_ATTEMPTS} tries. ${SUPPORT_LINE}`
      });
      return false;
    }
    return restartNow();
  }

  /**
   * LANA is quitting (app before-quit). On macOS a ready update is installed here, through
   * LANA, without starting LANA again. Returns true when it took over the quit (the caller
   * waits; electron-updater quits once Squirrel has the update).
   */
  function beforeQuit() {
    if (!stageAtInstall || quitting || state.phase !== 'ready' || !target) return false;
    quitting = true;
    attempts.increment(target.version);
    updater.autoRunAppAfterInstall = false;
    updater.quitAndInstall(true, false);
    return true;
  }

  function overnightTick() {
    if (state.phase !== 'ready') return;
    if (decision.overnightRestartDue({ now: now(), idleSeconds: deps.idleSeconds() })) {
      log.info('[updates] idle overnight: restarting to install the update');
      autoRestart();
    }
  }

  function start() {
    // Attempts are counted until the app runs a version it tried: then the install worked.
    if (attempts.get(state.currentVersion) > 0) attempts.clear();
    configure();
    check();
    handles = [
      timers.setInterval(check, CHECK_EVERY_MS),
      timers.setInterval(overnightTick, OVERNIGHT_TICK_MS)
    ];
  }

  function stop() {
    handles.forEach((h) => timers.clearInterval(h));
    handles = [];
  }

  return { start, stop, check, restartNow, beforeQuit, overnightTick, status: () => ({ ...state }) };
}

module.exports = {
  createAppUpdater, createInstallAttempts, pinnedProviderClass, sha256File,
  VERSION_CHECK_URL, CHECK_EVERY_MS, OVERNIGHT_TICK_MS, MAX_INSTALL_ATTEMPTS, SUPPORT_LINE
};
