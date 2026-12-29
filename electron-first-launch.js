'use strict';

/**
 * First-launch local AI setup (docs/plans/first-launch-local-ai-plan.md, phase B). Main process.
 *
 *   plan()           reads this computer and the model list and returns the setup
 *                    (src/js/local-ai-fit.model.js): the chat choices, the default, and what LANA
 *                    adds by itself. The first-launch screen and Settings show this.
 *   choose(chatId)   keeps the person's chat choice (null goes back to LANA's default).
 *   switchChat(chatId)  Settings > Capabilities: keeps the new choice, stops a download planned
 *                    for the old one, and runs setup again for the new files. When they are in
 *                    place onReady fires with the new plan, and Pip keeps every server whose
 *                    settings did not change, so only the chat server restarts.
 *   findExisting()   model files already on this computer (Pip, LM Studio, ~/.llama-models)
 *                    that match the plan's files and their pins (electron-model-reuse.js).
 *   accept(opts)     the person pressed Continue: notes it and starts. Nothing is downloaded
 *                    before this. { useExisting: true } puts the found files in place first.
 *   skipLocalAi()    accepts onboarding without downloading or starting local AI. Automatic
 *                    setup stays deferred until Settings turns local AI on.
 *   resume()         at launch: runs start() whenever setup was accepted. Files in place are
 *                    skipped, so a finished setup goes straight to onReady and Pip starts.
 *   start()          downloads this computer's model files in order (embedding, chat, image
 *                    reading, then Docling: its runtime and models, electron-docling-install.js),
 *                    one at a time, in the background. Progress goes to onStatus.
 *   pause()          stops after the bytes already received are on disk.
 *   speechModels()   the Briefs speech models to fetch once a person signs in: Briefs keeps them
 *                    in each person's own folder, so they cannot be fetched before sign-in.
 *
 * Every launch can call start(): a file already in place is checked from its note and skipped,
 * and a file cut off last time resumes. When every file is in place, `completedAt` is saved and
 * onReady fires with the plan, and Pip starts from it (electron-pip-supervisor.js).
 *
 * The plan is worked out again on each launch from the computer as it is now, so more memory or
 * a fuller disk is taken into account. The person's chat choice is kept, and used whenever it
 * still fits.
 */

const path = require('path');

const fit = require('./src/js/local-ai-fit.model');
const { readHardware } = require('./electron-hardware');
const { loadModelCatalog } = require('./electron-model-catalog');
const localModels = require('./electron-local-models');
const modelReuse = require('./electron-model-reuse');
const doclingInstall = require('./electron-docling-install');

const LOCAL_KINDS = new Set(['embedding', 'chat', 'vision', 'docling']);

/**
 * @param {Object} deps
 * @param {string} deps.userDataDir
 * @param {{ read(): Object, write(changes: Object): Object }} deps.state - electron-storage.js firstLaunchPersistence
 * @param {Object} [deps.env]
 * @param {number} [deps.redactorMemoryBytes] - set aside when the redactor runs on this computer
 * @param {number} [deps.doclingMemoryBytes] - set aside when Docling runs on this computer
 * @param {() => boolean} [deps.doclingProvided] - a Docling other than the one setup installs is
 *                                              here (a developer's): nothing to download
 * @param {(plan: Object) => void} [deps.onDoclingReady] - Docling was just installed
 * @param {(status: Object) => void} [deps.onStatus]
 * @param {(plan: Object) => void} [deps.onReady] - every local file is in place
 * @param {string} [deps.home] - the person's home folder, where other apps keep model files
 * @param {Object} [deps.io] - { readHardware, loadModelCatalog, localModels, reuse, docling, platformKey, now } for tests
 */
const PROGRESS_EVERY_MS = 250;

function createFirstLaunch({ userDataDir, state, env = process.env, home = require('os').homedir(), redactorMemoryBytes = 0, doclingMemoryBytes = 0, doclingProvided = () => false, onStatus = () => {}, onReady = () => {}, onDoclingReady = () => {}, localAiEnabled = () => true, setLocalAiEnabled = () => {}, io = {} }) {
  const read = io.readHardware || readHardware;
  const loadCatalog = io.loadModelCatalog || loadModelCatalog;
  const models = io.localModels || localModels;
  const now = io.now || (() => new Date());
  const reuse = io.reuse || modelReuse;
  const dl = io.docling || doclingInstall;
  const doclingKey = io.platformKey !== undefined ? io.platformKey : dl.platformKey();
  const modelsDir = models.modelsDir(env, userDataDir);
  const cacheFile = path.join(userDataDir, 'model-catalog.json');

  let status = { phase: 'idle', current: null, receivedBytes: 0, totalBytes: 0, error: null };
  let running = null;
  let controller = null;
  // Files already on this computer that the person agreed to use (findExisting, accept).
  let found = [];
  let useFound = false;

  // Byte counts arrive with every piece of the download (hundreds a second on a fast
  // connection), and each update goes to every window and redraws Settings. They are sent at
  // most every PROGRESS_EVERY_MS, latest count first; anything else (phase, file, error) goes
  // out at once and carries the latest count with it.
  const nowMs = io.nowMs || (() => Date.now());
  const timers = { set: io.setTimeout || setTimeout, clear: io.clearTimeout || clearTimeout };
  let lastSentAt = -Infinity;
  let pendingSend = null;

  function send() {
    if (pendingSend) {timers.clear(pendingSend); pendingSend = null;}
    lastSentAt = nowMs();
    onStatus(status);
  }

  function publish(changes) {
    status = { ...status, ...changes };
    const progressOnly = Object.keys(changes).every((key) => key === 'receivedBytes');
    if (!progressOnly) {send(); return;}
    const wait = PROGRESS_EVERY_MS - (nowMs() - lastSentAt);
    if (wait <= 0) {send(); return;}
    if (!pendingSend) {pendingSend = timers.set(send, wait);}
  }

  /** Every entry the plan can name, by id. */
  function entries(catalog) {
    const embedding = models.embeddingModel();
    const byId = new Map([[embedding.id, embedding]]);
    for (const entry of [...catalog.chat, ...catalog.vision]) {byId.set(entry.id, entry);}
    return byId;
  }

  async function installedIds(byId) {
    const ids = [];
    for (const [id, entry] of byId) {
      if (await models.isInstalled(entry, modelsDir)) {ids.push(id);}
    }
    return ids;
  }

  /** The setup for this computer as it is now. */
  async function plan() {
    const [hardware, catalog] = await Promise.all([
      Promise.resolve(read({ modelsDir })),
      loadCatalog({ cacheFile })
    ]);
    const byId = entries(catalog);
    const installed = await installedIds(byId);
    const provided = Boolean(doclingProvided());
    if (!provided && dl.isInstalled(userDataDir, doclingKey)) {installed.push('docling');}
    const doclingSizes = dl.sizes(doclingKey);
    const result = fit.planLocalAi({
      hardware,
      catalog,
      embedding: models.embeddingModel(),
      speech: models.speechSizes(),
      redactor: { memoryBytes: redactorMemoryBytes },
      docling: {
        memoryBytes: doclingMemoryBytes,
        provided,
        diskBytes: doclingSizes ? doclingSizes.diskBytes : null,
        downloadBytes: doclingSizes ? doclingSizes.downloadBytes : null
      },
      installed,
      chosenChatId: state.read().chatId
    });
    return { ...result, catalogSource: catalog.source, entries: byId, hardware };
  }

  /** The plan as the page sees it: no file entries or URLs. */
  function view(result) {
    const { entries: _entries, hardware: _hardware, ...rest } = result;
    const saved = state.read();
    return { ...rest, status, chosenChatId: saved.chatId, acceptedAt: saved.acceptedAt, skippedAt: saved.skippedAt, completedAt: saved.completedAt };
  }

  function choose(chatId) {
    // A new choice means new files: setup is not complete until they are in place.
    state.write({ chatId: chatId || null, completedAt: null });
  }

  /**
   * Settings > Capabilities: use another chat model from now on. The choice is saved at once, so
   * plan() shows it straight away; a download still running for the old plan is stopped first
   * (its bytes stay on disk), then setup runs for the new files. A computer that never pressed
   * Continue counts as having pressed it now, so later launches pick the setup up again.
   */
  function switchChat(chatId) {
    choose(chatId);
    if (!state.read().acceptedAt) {state.write({ acceptedAt: now().toISOString() });}
    return pause().then(() => start());
  }

  /** Put the found files the plan needs in place, before anything is downloaded. */
  async function placeAgreed() {
    if (!useFound || !found.length) {return;}
    const needed = new Set((await plan()).download.files.map((file) => file.id));
    for (const candidate of found.filter((c) => needed.has(c.entry.id))) {
      publish({ phase: 'checking', current: { id: candidate.entry.id, kind: candidate.kind, name: candidate.entry.name } });
      try {
        await reuse.placeFound({ entry: candidate.entry, source: candidate.path, modelsDir });
      } catch (_error) {
        // Not usable after all: it is downloaded instead.
      }
    }
  }

  async function run() {
    controller = new AbortController();
    await placeAgreed();
    const result = await plan();
    // "Use this computer for AI" off (electron-local-ai-switch.js): no chat, image or search model
    // is downloaded; Docling still is.
    const withLocalAi = Boolean(localAiEnabled());
    const local = result.download.files.filter((file) => LOCAL_KINDS.has(file.kind) && (file.kind === 'docling' || withLocalAi));
    // Docling needs more disk than it downloads (its archive unpacks); progress counts downloads.
    const fetched = (file) => file.downloadBytes || file.bytes;
    const totalBytes = local.reduce((sum, file) => sum + fetched(file), 0);
    let doneBytes = 0;
    publish({ phase: local.length ? 'downloading' : 'checking', current: null, receivedBytes: 0, totalBytes, error: null });
    for (const file of local) {
      const startAt = doneBytes;
      if (file.kind === 'docling') {
        publish({ current: { id: file.id, kind: file.kind, name: 'Docling' } });
        try {
          await dl.install({
            userDataDir,
            key: doclingKey,
            signal: controller.signal,
            freeBytes: () => read({ modelsDir }).freeDiskBytes,
            onProgress: ({ received }) => publish({ receivedBytes: startAt + Math.min(received, fetched(file)) })
          });
        } catch (error) {
          // Docling is optional: without it the organization's server reads documents. A failed
          // install (no download yet, a cut connection, a full disk) must not stop chat, so setup
          // goes on and Pip starts. The next launch runs setup again and retries it. A pause still
          // pauses.
          if (error && error.code === 'cancelled') {throw error;}
          doneBytes += fetched(file);
          publish({ receivedBytes: doneBytes, docling: { installed: false, error: { code: (error && error.code) || 'failed', message: error && error.message } } });
          continue;
        }
        doneBytes += fetched(file);
        publish({ receivedBytes: doneBytes, docling: { installed: true, error: null } });
        try { onDoclingReady(result); } catch (_error) { /* listener errors are not ours */ }
        continue;
      }
      const entry = result.entries.get(file.id);
      // Free space now, not at plan time: another file may have just used it.
      const freeBytes = read({ modelsDir }).freeDiskBytes;
      publish({ current: { id: entry.id, kind: file.kind, name: entry.name } });
      await models.downloadModel(entry, modelsDir, {
        signal: controller.signal,
        freeBytes,
        onProgress: ({ received }) => publish({ receivedBytes: startAt + Math.min(received, file.bytes) })
      });
      doneBytes += file.bytes;
      publish({ receivedBytes: doneBytes });
    }
    // Offline work or local AI turned back on while a Docling-only pass was running:
    // fetch the local AI models too before reporting ready and starting Pip.
    if (!withLocalAi && localAiEnabled() && !controller.signal.aborted) {
      return run();
    }
    state.write({ completedAt: now().toISOString() });
    publish({ phase: 'ready', current: null, receivedBytes: totalBytes });
    onReady(result);
    return result;
  }

  /** Share an active download, but never join one that is already being cancelled. */
  function start() {
    if (running && controller?.signal.aborted) {
      // Offline work can resume before the downloader finishes saving its partial
      // file. Recheck the switches after cleanup so a later off still wins.
      return running.then(() => localAiEnabled() ? start() : null);
    }
    // A direct start comes from an explicit setup action, such as turning local AI on in
    // Settings. It ends a skip.
    if (!running && state.read().skippedAt) {state.write({ skippedAt: null });}
    return begin();
  }

  /** Run the setup with local AI as it is now: when it is off, only the document reader. */
  function begin() {
    if (!running) {
      running = run()
        .catch((error) => {
          const paused = error && error.code === 'cancelled';
          publish({ phase: paused ? 'paused' : 'failed', error: paused ? null : { code: error.code || 'failed', message: error.message } });
          return null;
        })
        .finally(() => { running = null; controller = null; });
    }
    return running;
  }

  function pause() {
    if (controller) {controller.abort();}
    return running || Promise.resolve(null);
  }

  /**
   * Model files already on this computer (Pip, LM Studio, ~/.llama-models) that match a file this
   * plan would download, checked against the pin. Hashing a big file takes a while the first time.
   * @returns {Promise<{ id, kind, name, bytes, source }[]>}
   */
  async function findExisting() {
    const result = await plan();
    const kinds = new Map(result.download.files.filter((file) => LOCAL_KINDS.has(file.kind)).map((file) => [file.id, file.kind]));
    const wanted = [...result.entries.values()].filter((entry) => kinds.has(entry.id));
    const candidates = await reuse.findCandidates({ entries: wanted, folders: reuse.searchFolders({ home, env }), skipDir: modelsDir });
    const verified = await reuse.verifyCandidates(candidates, { checksFile: path.join(modelsDir, '.found-checks.json') });
    found = verified.map((c) => ({ ...c, kind: kinds.get(c.entry.id) }));
    return found.map((c) => ({ id: c.entry.id, kind: c.kind, name: c.entry.name, bytes: c.entry.sizeBytes, source: c.source }));
  }

  /** The person pressed Continue. useExisting: put the files findExisting found in place first. */
  function accept({ useExisting = false } = {}) {
    useFound = Boolean(useExisting);
    state.write({ acceptedAt: now().toISOString(), skippedAt: null });
    return start();
  }

  /**
   * Skip local AI: no chat model and no local server. Like turning local AI off in Settings,
   * the document reader still downloads and Briefs still gets its speech models.
   */
  async function skipLocalAi() {
    const skippedAt = now().toISOString();
    useFound = false;
    await setLocalAiEnabled(false, skippedAt);
    const saved = state.write({ acceptedAt: skippedAt, skippedAt, completedAt: null });
    begin();
    return saved;
  }

  function resume() {
    return state.read().acceptedAt ? begin() : Promise.resolve(null);
  }

  /** The Briefs speech models (ModelService ids) the plan says to install; none before Continue. */
  async function speechModels() {
    const saved = state.read();
    if (!saved.acceptedAt) {return [];}
    const result = await plan();
    const ids = [];
    if (result.plan.speech.install) {ids.push('transcription');}
    if (result.plan.voice.install) {ids.push('voice');}
    return ids;
  }

  /**
   * Every chat, image and search model LANA could have downloaded, with its kind: what
   * electron-local-ai-switch.js may delete when the person asks.
   */
  async function modelEntries() {
    const catalog = await loadCatalog({ cacheFile });
    const embedding = models.embeddingModel();
    return [
      { entry: embedding, kind: 'embedding' },
      ...catalog.chat.map((entry) => ({ entry, kind: 'chat' })),
      ...catalog.vision.map((entry) => ({ entry, kind: 'vision' }))
    ];
  }

  return { plan: async () => view(await plan()), modelEntries, modelsDir, choose, switchChat, accept, skipLocalAi, findExisting, resume, start, pause, speechModels, status: () => status, _publishForTests: publish };
}

module.exports = { createFirstLaunch };
