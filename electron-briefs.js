'use strict';

/**
 * LANA Briefs in the client's main process (Briefs integration plan, phase 1).
 *
 * Briefs runs only while the organization's discovery `enabled_apps` lists `lana-notes`
 * (the saved server's `enabledApps`, refreshed at launch and on sign-in) and someone is
 * signed in. `sync(server)` starts the host when both hold and stops it when either goes
 * away (`sync(null)` on sign-out). While it is off nothing of Briefs is loaded: no IPC, no
 * microphone or meeting audio handler, no phone listener, no speech model download.
 *
 * Each person has their own Briefs folder (`userData/briefs/people/<key>`, the key a hash
 * of the organization and user ids in their session), so on a shared computer the next
 * person never opens the previous person's meetings, phone pairing or session. A different
 * person signing in stops the previous host first.
 *
 * There is one session, the client's. Briefs has no sign-in, token or sign-out of its own: it
 * reads the client's session when it needs it, is told when it changes (sign-in, a refreshed
 * token), and when the person's session ends (sign-out, or another person signing in) it
 * revokes the phones' background access before it stops. Turning Briefs off for the firm
 * only stops it.
 *
 * Starts and stops run one at a time, in order. A start that fails is cleaned up by the
 * host itself; a restore that fails stops the host it started.
 *
 * The host is TypeScript (briefs/packages/host), built to briefs/dist by
 * scripts/build-briefs.js and loaded only when it starts. Its language model work goes to
 * LANA's runtime: the local AI engine's route, with the person's own session.
 *
 * Never log tokens, ids, transcript text or names: states only.
 */

const crypto = require('crypto');
const { speechPackages } = require('./electron-local-models');
const path = require('path');

const BRIEFS_APP_ID = 'lana-notes';
// Must match RUNNING_CHANNEL in briefs/packages/host/src/preload/bridge.ts.
const RUNNING_CHANNEL = 'briefs:running';
// Must match STARTED_CHANNEL in briefs/packages/host/src/preload/bridge.ts.
const STARTED_CHANNEL = 'briefs:started';
// Must match AUDIO_SCHEME in briefs/packages/host/src/main/services/meetingAudio.ts
// (tests/unit/electron-briefs.test.js checks). Registered before the app is ready without
// loading the host, so Briefs costs nothing at launch while it is off.
const BRIEFS_AUDIO_SCHEME = 'lana-audio';
const { isAppUrl } = require('./electron-app-protocol');
const { payloadBytes } = require('./electron-ipc-guard');
const { RAW_IPC_LIMITS } = require('./electron-ipc-policy');

function appId(item) {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object') return '';
  return String(item.id || item.app_id || item.slug || item.key || '').trim();
}

/** Whether the saved server's discovery lists LANA Briefs. */
function isBriefsEnabled(server) {
  return Boolean(server && Array.isArray(server.enabledApps) && server.enabledApps.some((item) => appId(item) === BRIEFS_APP_ID));
}

/** The client's own pages are on the app origin (as the token store trusts them). */
function isClientPage(url) {
  return isAppUrl(url);
}

/** The claims of a session token (read, not verified: LANA checks the token), or null. */
function claimsOf(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch (_) {
    return null;
  }
}

function text(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** Who a token belongs to: organization and user ids, email and name when the token carries them. */
function personOf(token) {
  const claims = claimsOf(token);
  if (!claims) return null;
  const id = text(claims.userId || claims.user_id || claims.sub);
  if (!id) return null;
  return {
    id,
    organizationID: text(claims.organizationId || claims.organization_id || claims.org),
    email: text(claims.email),
    firstName: text(claims.firstName || claims.first_name),
    lastName: text(claims.lastName || claims.last_name)
  };
}

/** The person a session token belongs to, as a folder name: a hash of their organization and user ids. Null when it names no person. */
function personKey(token) {
  const person = personOf(token);
  return person ? crypto.createHash('sha256').update(`${person.organizationID}:${person.id}`).digest('hex').slice(0, 24) : null;
}

/**
 * The client's one session as Briefs reads it, or null when signed out: the token, where
 * LANA calls go (the client's API base) and who is signed in. Never logged.
 */
function sessionSnapshot(token, apiBase, server) {
  const person = personOf(token);
  if (!person || !apiBase) return null;
  return {
    token,
    apiBase,
    user: { ...person, organizationName: text(server && server.orgName) }
  };
}

/** Where the packaged app keeps files unpacked from asar (the transcription worker loads sherpa from there). */
function unpacked(file) {
  return file.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
}

/**
 * A window whose page has loaded (Briefs' tone and prompts need one). Only the main frame
 * counts: the dashboard keeps loading background content, so "anything loading" never ends.
 */
function isLoaded(window) {
  if (!window || window.isDestroyed()) return false;
  const contents = window.webContents;
  const mainFrameLoading = typeof contents.isLoadingMainFrame === 'function' ? contents.isLoadingMainFrame() : contents.isLoading();
  return !mainFrameLoading && Boolean(contents.getURL());
}

/**
 * @param {object} deps
 * @param {object} deps.electron - { app, session, protocol, desktopCapturer, systemPreferences, shell, dialog, safeStorage, nativeTheme, BrowserWindow }
 * @param {function} deps.loadHost - () => the built host module (briefs/dist/briefs-host.cjs)
 * @param {string} deps.distDir - the folder holding the built bundles
 * @param {function} deps.engineBase - () => where model work (notes, Ask) goes: the local engine while it is in use, else the firm's server; null when neither is set
 * @param {function} deps.apiBase - () => the client's API base (the engine, which forwards to the firm's server, or the server)
 * @param {function} deps.getServer - () => the saved server (discovery), or null
 * @param {function} deps.getToken - () => the person's LANA session token, or null
 * @param {function} deps.getWindows - () => the open BrowserWindows
 * @param {object} [deps.ipcMain] - answers the pages' "is Briefs running" question
 * @param {function} [deps.isAppUrl] - (url) => true for the app's own pages; the Briefs host answers only these
 * @param {function} [deps.isTrustedOrigin] - (origin) => true for the app's own origin (permission checks)
 * @param {{ decide: Function, restore: Function }} [deps.permissions] - the app's permission policy (electron-location.js)
 * @param {function} [deps.speechModels] - async () => the Briefs speech model ids first launch says to install
 * @param {function} [deps.createCaptureWindow] - () => a hidden BrowserWindow loading briefs/capture.html with the client preload
 * @param {object} [deps.appearance] - electron-appearance.js: the one Light / Dark / System setting, kept in step with Briefs' own
 * @param {function} deps.showWindow
 * @param {object} deps.log - { info, warn, error }
 */
function createBriefs(deps) {
  const { electron, log } = deps;
  let host = null;
  let hostKey = null;
  let queue = Promise.resolve();
  // Ends a start's wait for a loaded window (a stop or a switch is queued behind it).
  let cancelWait = null;
  let startingKey = null;

  // Every client window gets Briefs' events while it runs and tells it about focus.
  electron.app.on('browser-window-created', (_event, window) => {
    if (host) host.addWebContents(window.webContents);
  });
  electron.app.on('browser-window-focus', () => host && host.focused());
  electron.app.on('browser-window-blur', () => host && host.blurred());
  // Pages ask whether Briefs runs before they switch its tone player on (always answered,
  // so pages without Briefs log nothing).
  if (deps.ipcMain) deps.ipcMain.handle(RUNNING_CHANNEL, () => host !== null);

  // One appearance setting: a change in LANA's Settings is saved in Briefs' store too.
  if (deps.appearance) deps.appearance.subscribe((preference) => syncBriefsTheme(host, preference));
  function syncBriefsTheme(running, preference) {
    if (running && typeof running.setTheme === 'function') {
      Promise.resolve(running.setTheme(preference)).catch(() => log.warn('[briefs] could not save the appearance setting'));
    }
  }
  /**
   * Briefs asks to apply a theme: at its start (its saved value: LANA's setting wins and is
   * pushed after, except on the first start after an upgrade, when LANA has no saved choice
   * yet and Briefs' value becomes the app's), or a change made in Briefs (saved as the app's).
   */
  function applyBriefsTheme(theme) {
    if (!deps.appearance) {
      electron.nativeTheme.themeSource = theme;
      return;
    }
    const seeding = typeof deps.appearance.hasSaved === 'function' && !deps.appearance.hasSaved();
    if (host || seeding) deps.appearance.set(theme);
  }

  // The hidden window that records while a recording is live (briefs/capture.html), so
  // capture keeps going when the visible window changes pages. Exists only while recording,
  // so it never keeps the app open on its own.
  let capture = null;
  const captureWindow = {
    open() {
      if (!deps.createCaptureWindow || (capture && !capture.isDestroyed())) return;
      capture = deps.createCaptureWindow();
      capture.once('closed', () => { capture = null; });
    },
    close() {
      if (capture && !capture.isDestroyed()) capture.destroy();
      capture = null;
    }
  };

  function bleHelperPath() {
    if (process.platform !== 'darwin') return null;
    // Built by scripts/build-briefs-ble-helper.js; shipped as an extra resource.
    const helper = electron.app.isPackaged
      ? path.join(process.resourcesPath, 'briefs', 'LanaBleWake')
      : path.join(__dirname, 'build', 'briefs', 'LanaBleWake');
    try {
      return require('fs').existsSync(helper) ? helper : null;
    } catch (_) {
      return null;
    }
  }

  /** Resolves true once a client window has loaded a page, or false when cancelled. */
  function windowLoaded() {
    if (deps.getWindows().some(isLoaded)) return Promise.resolve(true);
    return new Promise((resolve) => {
      // Load events can fire before these listeners are attached: a once-a-second check backs them up.
      const poll = setInterval(() => check(), 1000);
      const done = (loaded) => {
        clearInterval(poll);
        electron.app.removeListener('browser-window-created', watch);
        cancelWait = null;
        resolve(loaded);
      };
      const check = () => {
        if (deps.getWindows().some(isLoaded)) done(true);
      };
      cancelWait = () => done(false);
      const watch = (_event, window) => window.webContents.once('did-finish-load', check);
      electron.app.on('browser-window-created', watch);
      for (const window of deps.getWindows()) {
        if (!window.isDestroyed()) window.webContents.once('did-finish-load', check);
      }
    });
  }

  function addOpenWindows() {
    for (const window of deps.getWindows()) {
      if (!window.isDestroyed()) host.addWebContents(window.webContents);
    }
  }

  async function start(key) {
    startingKey = key;
    try {
      await open(key);
    } finally {
      startingKey = null;
    }
  }

  async function open(key) {
    const module = deps.loadHost();
    const directory = path.join(electron.app.getPath('userData'), 'briefs', 'people', key);
    const started = await module.startBriefsHost({
      electron: {
        app: electron.app,
        session: electron.session.defaultSession,
        protocol: electron.protocol,
        desktopCapturer: electron.desktopCapturer,
        systemPreferences: electron.systemPreferences,
        shell: electron.shell,
        dialog: electron.dialog,
        safeStorage: electron.safeStorage,
        // Meeting exports print to PDF in a hidden window (scripts off, no network).
        createPrintWindow: (options) => new electron.BrowserWindow(options)
      },
      directory,
      // A page on lana-app://app/public_html/ (electron-ipc-guard.js, electron-app-protocol.js); the host also refuses frames inside a page (trustedTopFrame).
      isTrustedURL: deps.isAppUrl || isClientPage,
      ...(deps.isTrustedOrigin ? { isTrustedOrigin: deps.isTrustedOrigin } : {}),
      ...(deps.permissions ? { permissions: deps.permissions } : {}),
      // Size limits for its bridge and capture frames (electron-ipc-policy.js RAW_IPC_LIMITS).
      ipcLimits: { measure: payloadBytes, ...RAW_IPC_LIMITS.briefs },
      engineBase: () => deps.engineBase(),
      session: () => sessionSnapshot(deps.getToken() || null, deps.apiBase(), deps.getServer()),
      // The one model catalog: Briefs downloads its speech models from the client's pinned list.
      speechPackages: speechPackages(),
      transcriptionWorker: unpacked(path.join(deps.distDir, 'briefs-transcription-worker.cjs')),
      bleHelper: bleHelperPath(),
      showWindow: deps.showWindow,
      quit: () => electron.app.quit(),
      applyTheme: (theme) => applyBriefsTheme(theme),
      documentsPath: electron.app.getPath('documents'),
      exportAssets: {
        stylesheet: path.join(__dirname, 'public_html', 'css', 'briefs-export-print.css'),
        footerStylesheet: path.join(__dirname, 'public_html', 'css', 'briefs-export-footer.css'),
        logo: path.join(__dirname, 'public_html', 'img', 'logo-dark.png')
      },
      captureWindow
    });
    host = started;
    hostKey = key;
    if (deps.appearance) syncBriefsTheme(started, deps.appearance.preference());
    addOpenWindows();
    // Pages that loaded before Briefs started switch their tone player on now.
    for (const window of deps.getWindows()) {
      if (!window.isDestroyed() && typeof window.webContents.send === 'function') window.webContents.send(STARTED_CHANNEL);
    }
    try {
      // The host reads its saved session and opens the phone gateway once a page is there
      // to play the pairing tone and show prompts.
      if (!(await windowLoaded())) return;
      addOpenWindows();
      await started.restore();
      await fetchSpeechModels(started);
    } catch (error) {
      host = null;
      hostKey = null;
      await started.stop().catch(() => {});
      throw error;
    }
  }

  /** Speech models live in each person's Briefs folder, so they are fetched once that person's host runs. */
  async function fetchSpeechModels(started) {
    if (!deps.speechModels) return;
    try {
      const ids = await deps.speechModels();
      if (ids.length && host === started) started.downloadModels(ids);
    } catch (_error) {
      log.warn('[briefs] could not start the speech model downloads');
    }
  }

  /** `ended`: the person's session ended (sign-out, another person), so the phones' background access goes first. */
  async function stopHost(ended = false) {
    const running = host;
    if (!running) return;
    if (ended) await running.endSession().catch(() => log.error('[briefs] session end failed'));
    await running.stop();
    if (host === running) {
      host = null;
      hostKey = null;
    }
  }

  function enqueue(work) {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  }

  /** Starts, stops or switches Briefs to match the saved server (null: signed out or no server). */
  function wantedKey(server) {
    const token = deps.getToken();
    return isBriefsEnabled(server) && token ? personKey(token) : null;
  }

  function sync(server) {
    // A start waiting for a window gives way only when what is wanted changed (signed out,
    // turned off, another person); a token refresh for the same person lets it finish.
    if (cancelWait && wantedKey(server) !== startingKey) cancelWait();
    return enqueue(async () => {
      const key = wantedKey(server);
      if (host && hostKey === key) {
        // Same person: a sign-in event or a refreshed token. Briefs reads the session again.
        host.sessionChanged();
        return;
      }
      if (host && hostKey !== key) {
        // Signed out, or another person signed in: their session ended. Turned off for the firm: it only stops.
        const token = deps.getToken();
        const ended = !token || personKey(token) !== hostKey;
        try {
          await stopHost(ended);
          log.info('[briefs] stopped');
        } catch (_) {
          log.error('[briefs] stop failed');
        }
      }
      if (key && !host) {
        try {
          await start(key);
          log.info('[briefs] started');
        } catch (error) {
          log.error(`[briefs] did not start: ${error && error.name ? error.name : 'error'}`);
        }
      }
    });
  }

  return {
    sync,
    isRunning: () => host !== null,
    /** Quit: waits for any start or stop in progress, then drains calls and closes the store. */
    stop: () => {
      if (cancelWait) cancelWait();
      return enqueue(() => stopHost());
    }
  };
}

/**
 * Before the app is ready: the replay audio scheme must be registered early. Loads nothing of Briefs.
 * Electron takes one registerSchemesAsPrivileged call, so the app's other schemes come in `others`.
 */
function registerBriefsSchemes(protocol, others = []) {
  protocol.registerSchemesAsPrivileged([{ scheme: BRIEFS_AUDIO_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }, ...others]);
}

module.exports = { RUNNING_CHANNEL, STARTED_CHANNEL, createBriefs, registerBriefsSchemes, isBriefsEnabled, isClientPage, personKey, personOf, sessionSnapshot, BRIEFS_APP_ID, BRIEFS_AUDIO_SCHEME };
