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

const IDLE_WAIT_MS = 60000;
const MODEL_KINDS = new Set(['chat', 'vision', 'embedding']);

/**
 * @param {Object} deps
 * @param {{ read: Function, write: Function }} deps.persistence - electron-storage localAiPersistence
 * @param {{ stop: Function, waitIdle: Function }} deps.pip - electron-pip-supervisor createPip
 * @param {{ start: Function, pause: Function, status: Function }} deps.firstLaunch
 * @param {(addresses: Object) => Promise} [deps.warm] - one short request to the chat server
 * @param {{ remove: Function }} deps.modelFiles - createModelFiles
 * @param {(state: Object) => void} [deps.onState]
 */
function createLocalAiSwitch({ persistence, pip, firstLaunch, warm = async () => {}, modelFiles, now = () => new Date(), log = { info: () => {}, warn: () => {} }, onState = () => {} }) {
  let state = { enabled: persistence.read().enabled, phase: persistence.read().enabled ? 'on' : 'off', error: null, lastDelete: null };
  let busy = false;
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

  async function turnOff({ deleteModels }) {
    const wasOn = persistence.read().enabled;
    if (wasOn) {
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
    if (persistence.read().enabled && state.phase !== 'failed' && state.phase !== 'off') {return view();}
    persistence.write({ enabled: true, changedAt: now().toISOString() });
    publish({ enabled: true, phase: 'setting_up', error: null });
    const result = await firstLaunch.start();
    // Turned off again while it was setting up: the off that is waiting finishes the job.
    if (waiting) {return view();}
    if (!result) {
      const status = firstLaunch.status() || {};
      return publish({ phase: 'failed', error: status.error || { code: status.phase || 'failed', message: 'The local AI could not be set up.' } });
    }
    // Pip starts from setup's onReady; pipReady() finishes the change.
    return state.phase === 'on' ? view() : publish({ phase: 'starting' });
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

  return {
    state: view,
    isEnabled: () => persistence.read().enabled,

    /**
     * @param {boolean} enabled
     * @param {{ deleteModels?: boolean }} [options] - off only: delete the model files too
     */
    setEnabled(enabled, { deleteModels = false } = {}) {
      // Off while a download for on is running: pause it now, so off does not wait for the
      // whole download (its bytes stay on disk for next time).
      if (!enabled && busy && state.phase === 'setting_up') {void firstLaunch.pause();}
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
        return publish({ phase: 'starting' });
      }
      if (status.phase === 'failed') {
        resumed = false;
        const error = status.error || {};
        return publish({ phase: 'failed', error: { code: error.code || 'failed', message: error.message || 'The local AI could not be set up.' } });
      }
      return view();
    },

    /** Setup failed (a cut connection, a full disk): try it again. */
    retry() {
      return this.setEnabled(true);
    },

    /**
     * Pip has answered (electron-pip-supervisor onAddresses). With the switch off it was started
     * by something else and is stopped again; with it on, it is warmed and the change is done.
     */
    async pipReady(addresses) {
      if (!addresses || !(addresses.chat || addresses.embedding)) {return view();}
      if (!persistence.read().enabled) {
        log.warn('[local-ai] the local AI started while it is turned off; stopping it');
        await pip.stop();
        return view();
      }
      if (state.phase === 'on' && state.warmed) {return view();}
      publish({ phase: 'warming' });
      try {
        await warm(addresses);
      } catch (error) {
        log.warn(`[local-ai] warming the chat model did not finish (${error.message}); the first reply may be slower`);
      }
      return publish({ phase: 'on', warmed: true, error: null });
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
