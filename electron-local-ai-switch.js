/**
 * "Use this computer for AI" (Settings): run this computer's own chat and search models (Pip),
 * or leave them off so the computer's memory and processor stay free.
 *
 * Client only. The engine needs no switch: when Pip's addresses are gone it embeds on the
 * organization's server and sends chat to the firm's AI server (or Forge on cloud), as it does
 * whenever Pip is not running.
 *
 * Off:
 *   1. The choice is saved first, so nothing that starts Pip on its own (a setup run, the Vulkan
 *      retry) starts it again.
 *   2. A model download still running is paused; its bytes stay on disk.
 *   3. A reply Pip is writing gets to finish (up to IDLE_WAIT_MS).
 *   4. Pip is stopped and its processes have exited, so their memory is free.
 *   5. Only when asked: the model files LANA downloaded are deleted (createModelFiles below).
 *   6. A setup run that was cut off picks up again for the files that are not Pip's (Docling).
 * On:
 *   1. The choice is saved.
 *   2. Setup runs (electron-first-launch.js): files still in place are checked and kept, missing
 *      ones are downloaded in the background with progress in Settings, then Pip starts.
 *   3. When Pip has answered (pipReady), it is warmed with one short request, then it is on.
 *
 * Changes run one at a time. A click made while one runs waits; several clicks made while one
 * runs settle on the last, and the ones in between are skipped.
 */

const path = require('path');
const { DEFAULTS } = require('./electron-process-keeper');

const IDLE_WAIT_MS = 60000;
const MODEL_KINDS = new Set(['chat', 'vision', 'embedding']);

/**
 * @param {Object} deps
 * @param {{ read: Function, write: Function }} deps.persistence - electron-storage localAiPersistence
 * @param {{ stop: Function, waitIdle: Function, apply: Function, getState: Function, addresses: Function }} deps.pip - electron-pip-supervisor createPip
 * @param {{ start: Function, pause: Function, status: Function }} deps.firstLaunch
 * @param {(addresses: Object) => Promise} [deps.warm] - one short request to the chat server
 * @param {Function} [deps.startupProblem] - disabled or missing runtime, checked before setup and launch
 * @param {Object} [deps.external] - developer-managed chat and embedding URLs
 * @param {Function} [deps.probe] - check an external role without sending a prompt
 * @param {Function} [deps.waitForEngine] - wait for the local engine to take the new addresses
 * @param {{ remove: Function }} deps.modelFiles - createModelFiles
 * @param {(state: Object) => void} [deps.onState]
 */
function createLocalAiSwitch({ persistence, pip, firstLaunch, warm = async () => {}, modelFiles,
  startupProblem = () => null, external = {}, probe, waitForEngine = async () => true, startTimeoutMs = DEFAULTS.startTimeoutMs,
  now = () => new Date(), log = { info: () => {}, warn: () => {} }, onState = () => {} }) {
  const enabled = persistence.read().enabled;
  const error = enabled ? startupProblem() : null;
  let state = { enabled, phase: !enabled ? 'off' : error ? 'failed' : 'on', error, lastDelete: null };
  let attempt = 0;
  let deadline = null;
  let pendingRoles = null;
  let startTask = null;
  const cancelWaiters = new Set();
  let busy = false;
  // A queued off cancels startup immediately. A newer on may replace that off
  // before it writes the preference, so enabled alone cannot identify a live start.
  let interrupted = false;
  let resumed = false; // a download this switch did not start is running (setupChanged)
  let waiting = null; // { run, resolvers }: the newest request made while a change runs

  function publish(changes) {
    state = { ...state, ...changes };
    try { onState(view()); } catch (_error) { /* listener errors are not ours */ }
    return view();
  }

  function view() {
    return { ...state, changedAt: persistence.read().changedAt };
  }

  // A setup result means the files are ready. Only the supervisor knows whether the
  // processes have answered. Invalidate pending checks whenever the user's choice changes.
  function cancelStart() {
    attempt++;
    clearTimeout(deadline);
    deadline = null;
    pendingRoles = null;
    for (const done of cancelWaiters) {done();}
    cancelWaiters.clear();
  }

  function raceCancel(promise) {
    let done;
    const cancelled = new Promise((resolve) => { done = resolve; cancelWaiters.add(done); });
    return Promise.race([promise, cancelled]).finally(() => { cancelWaiters.delete(done); });
  }

  function failed(error) {
    cancelStart();
    return publish({ phase: 'failed', warmed: false, error });
  }

  function starting() {
    cancelStart();
    deadline = setTimeout(() => {
      failed({ code: 'start_timeout', message: 'Local AI took too long to start. Try again or turn it off.' });
    }, startTimeoutMs);
    deadline.unref?.();
    return publish({ phase: 'starting', warmed: false, error: null });
  }

  // Also check immediately after apply. An unchanged plan reuses healthy processes
  // and does not trigger another address notification.
  function pipChanged() {
    if (!pendingRoles) {return;}
    const { servers } = pip.getState();
    if (!pendingRoles.every(role => servers[role]?.healthy)) {return;}
    const roles = pendingRoles;
    pendingRoles = null;
    return pipReady(pip.addresses(), roles);
  }

  function startModels(result) {
    const raw = runStartModels(result);
    const task = raceCancel(raw).finally(() => {
      if (startTask === task) {startTask = null;}
    });
    startTask = task;
    return task;
  }

  async function runStartModels(result) {
    if (!persistence.read().enabled) {return;}
    const problem = startupProblem();
    if (problem) {return failed(problem);}
    starting();
    const current = attempt;
    try {
      const roles = ['chat', 'embedding'].filter(role => result.plan[role]?.where === 'local');
      const applied = await pip.apply(result, firstLaunch.modelsDir);
      if (attempt !== current) {return;}
      if (!roles.length) {
        return failed({ code: 'no_local_models', message: 'This computer cannot run the available AI models.' });
      }
      const managed = roles.filter(role => !external[role]);
      if (applied.problem || managed.some(role => !applied.servers[role])) {
        return failed({ code: 'missing_server', message: applied.problem || 'A local AI server could not start. Check the installation and try again.' });
      }
      for (const role of roles.filter(role => external[role])) {
        const check = await probe(external[role]);
        if (attempt !== current) {return;}
        if (check?.state !== 'running') {
          return failed({ code: 'external_unavailable', message: 'A configured AI server is not answering. Start it and try again.' });
        }
      }
      if (!managed.length) {
        return finishStart(current, []);
      }
      pendingRoles = managed;
      return pipChanged();
    } catch (error) {
      if (attempt !== current) {return;}
      log.warn(`[local-ai] model startup failed: ${error.message}`);
      return failed({ code: 'start_failed', message: 'Local AI could not start. Try again or turn it off.' });
    }
  }

  async function turnOff({ deleteModels }) {
    interrupted = false;
    const wasOn = persistence.read().enabled;
    if (wasOn) {
      cancelStart();
      resumed = false;
      persistence.write({ enabled: false, changedAt: now().toISOString() });
      publish({ enabled: false, phase: 'turning_off', error: null, warmed: false });
      const status = firstLaunch.status() || {};
      const cutOff = status.phase === 'downloading' || status.phase === 'checking';
      await firstLaunch.pause();
      try {
        await pip.waitIdle({ timeoutMs: IDLE_WAIT_MS });
      } catch (error) {
        log.warn(`[local-ai] could not wait for a reply to finish (${error.message}); stopping the local AI anyway`);
      }
      await pip.stop();
      log.info('[local-ai] the local AI is off; chat and search use the organization\'s server');
      if (cutOff) {void firstLaunch.start();}
    }
    let lastDelete = null;
    if (deleteModels) {
      publish({ phase: 'deleting' });
      lastDelete = await modelFiles.remove();
      log.info(`[local-ai] deleted the local AI's model files (${lastDelete.removedBytes} bytes freed)`);
    }
    return publish({ enabled: false, phase: 'off', error: null, lastDelete });
  }

  async function turnOn() {
    if (!interrupted && persistence.read().enabled && state.phase !== 'failed' && state.phase !== 'off') {return view();}
    interrupted = false;
    persistence.write({ enabled: true, changedAt: now().toISOString() });
    cancelStart();
    resumed = false;
    publish({ enabled: true, phase: 'setting_up', error: null, warmed: false });
    const problem = startupProblem();
    if (problem) {return failed(problem);}
    const result = await firstLaunch.start();
    // Turned off again while it was setting up: the off that is waiting finishes the job.
    if (waiting) {return view();}
    const after = startupProblem();
    if (after) {return failed(after);}
    if (!result) {
      const status = firstLaunch.status() || {};
      return publish({ phase: 'failed', error: status.error || { code: status.phase || 'failed', message: 'The local AI could not be set up.' } });
    }
    if (startTask) {
      await startTask;
      if (waiting) {return view();}
    }
    // Pip starts from setup's onReady; pipReady() finishes the change.
    return state.phase === 'setting_up' ? starting() : view();
  }

  /**
   * Run one change after the ones before it. A change that is running always finishes. While it
   * runs, only the newest request is kept: quick clicks settle on the last, and everyone who
   * clicked in between gets that last result.
   */
  function enqueue(run) {
    return new Promise((resolve) => {
      if (!busy) {
        busy = true;
        void drain({ run, resolvers: [resolve] });
      } else if (waiting) {
        waiting.run = run;
        waiting.resolvers.push(resolve);
      } else {
        waiting = { run, resolvers: [resolve] };
      }
    });
  }

  async function drain(job) {
    const result = await job.run().catch(() => view());
    job.resolvers.forEach((resolve) => resolve(result));
    if (waiting) {
      const next = waiting;
      waiting = null;
      return drain(next);
    }
    busy = false;
    return undefined;
  }

  // The engine reads endpoints on restart. Do not release a waiting chat while
  // the previous engine still has the old addresses.
  async function finishStart(current, roles) {
    let ready;
    try { ready = await waitForEngine(); } catch (error) {
      log.warn(`[local-ai] the engine could not connect: ${error.message}`);
    }
    if (attempt !== current || !persistence.read().enabled) {return view();}
    if (!ready || !roles.every(role => pip.getState().servers[role]?.healthy)) {
      return failed({ code: 'engine_unavailable', message: 'The local AI engine could not connect to its models. Try again.' });
    }
    cancelStart();
    return publish({ phase: 'on', warmed: state.phase === 'warming', error: null });
  }

  /**
   * Pip has answered. With the switch off it was started
   * by something else and is stopped again; with it on, it is warmed and the change is done.
   */
  async function pipReady(addresses, roles = []) {
    if (!addresses || !(addresses.chat || addresses.embedding)) {return view();}
    if (!persistence.read().enabled) {
      log.warn('[local-ai] the local AI started while it is turned off; stopping it');
      await pip.stop();
      return view();
    }
    if (state.phase === 'on' && state.warmed) {return view();}
    const current = attempt;
    publish({ phase: 'warming' });
    try {
      await warm(addresses);
    } catch (error) {
      log.warn(`[local-ai] warming the chat model did not finish (${error.message}); the first reply may be slower`);
    }
    if (attempt !== current) {return view();}
    return finishStart(current, roles);
  }

  return {
    state: view,
    isEnabled: () => persistence.read().enabled,

    /**
     * @param {boolean} enabled
     * @param {{ deleteModels?: boolean }} [options] - off only: delete the model files too
     */
    setEnabled(enabled, { deleteModels = false } = {}) {
      // Off while a download or startup for on is running: cancel/pause now, so off does not
      // wait for the whole download or warmup (downloaded bytes stay on disk for next time).
      if (!enabled && busy) {
        interrupted = true;
        cancelStart();
        const status = firstLaunch.status() || {};
        if (state.phase === 'setting_up' || status.phase === 'downloading' || status.phase === 'checking') {
          void firstLaunch.pause();
        }
      }
      return enqueue(() => (enabled ? turnOn() : turnOff({ deleteModels: Boolean(deleteModels) })).catch((error) => {
        log.warn(`[local-ai] could not turn the local AI ${enabled ? 'on' : 'off'}: ${error.message}`);
        return publish({ phase: 'failed', error: { code: error.code || 'failed', message: error.message } });
      }));
    },

    /**
     * First-launch setup's status, for a download this switch did not start: one resumed at
     * launch after a restart. Without this the switch read "On" while the model was still
     * downloading. A change in progress (turning on or off) sets its own phases.
     */
    setupChanged(status) {
      // Called for every progress update: the common case returns before anything else.
      if (!status || busy || (status.phase === 'downloading' && state.phase === 'setting_up')) {return state;}
      if (!persistence.read().enabled) {return view();}
      if (status.phase === 'downloading' && Number(status.totalBytes) > 0) {
        if (state.phase === 'setting_up') {return view();}
        resumed = true;
        return publish({ phase: 'setting_up', error: null });
      }
      if (!resumed) {return view();}
      if (status.phase === 'ready') {
        resumed = false;
        // Pip starts from setup's onReady; pipReady() then warms it and says on.
        return starting();
      }
      if (status.phase === 'failed' || status.phase === 'paused') {
        resumed = false;
        const error = status.error || {};
        return failed({ code: error.code || status.phase, message: error.message || (status.phase === 'paused' ? 'Setup is paused.' : 'The local AI could not be set up.') });
      }
      return view();
    },

    /** Setup failed (a cut connection, a full disk): try it again. */
    retry() {
      return this.setEnabled(true);
    },

    startModels,
    pipChanged,
    pipReady,
    engineChanged() {
      const problem = startupProblem();
      if (!persistence.read().enabled) {return;}
      if (problem) {
        resumed = false;
        failed(problem);
        const status = firstLaunch.status() || {};
        if (status.phase === 'downloading' || status.phase === 'checking') {
          void firstLaunch.pause();
        }
      } else if (state.error?.code === 'offline_disabled' && !busy) {
        resumed = true;
        publish({ phase: 'setting_up', error: null });
      }
    }
  };
}

/**
 * The model files LANA downloaded for chat, image reading and search, with their checked notes
 * and half-finished downloads. Only file names from LANA's own catalog are touched, so nothing
 * else in the folder is (LANA_MODELS_DIR can point at a shared folder). A file another app shares
 * (a hard link to LM Studio's copy, electron-model-reuse.js) frees no space when deleted, and is
 * counted apart so Settings never promises space it cannot free.
 * @param {{ modelsDir: string, entries: () => Promise<{ entry: Object, kind: string }[]>, fsImpl?: Object }} deps
 */
function createModelFiles({ modelsDir, entries, fsImpl = require('fs') }) {
  function plainName(name) {
    return typeof name === 'string' && name.length > 0 && name === path.basename(name) && name !== '.' && name !== '..';
  }

  async function inventory() {
    const out = [];
    for (const { entry, kind } of await entries()) {
      if (!MODEL_KINDS.has(kind) || !entry || !plainName(entry.filename)) {continue;}
      const base = path.join(modelsDir, entry.filename);
      for (const file of [base, `${base}.verified`, `${base}.part`]) {
        try {
          const stat = await fsImpl.promises.stat(file);
          if (!stat.isFile()) {continue;}
          out.push({ file, bytes: stat.size, shared: stat.nlink > 1, kind, id: entry.id });
        } catch (error) {
          if (error && error.code !== 'ENOENT') {throw error;}
        }
      }
    }
    return out;
  }

  return {
    inventory,
    /** What deleting would free, for Settings. */
    async summary() {
      const list = await inventory();
      const bytes = list.reduce((sum, f) => sum + f.bytes, 0);
      const sharedBytes = list.filter((f) => f.shared).reduce((sum, f) => sum + f.bytes, 0);
      return { files: list.length, bytes, freeableBytes: bytes - sharedBytes, sharedBytes };
    },
    async remove() {
      let removedBytes = 0;
      let keptSharedBytes = 0;
      for (const f of await inventory()) {
        await fsImpl.promises.unlink(f.file);
        if (f.shared) {keptSharedBytes += f.bytes;} else {removedBytes += f.bytes;}
      }
      return { removedBytes, keptSharedBytes };
    }
  };
}

module.exports = { createLocalAiSwitch, createModelFiles, IDLE_WAIT_MS, MODEL_KINDS };
