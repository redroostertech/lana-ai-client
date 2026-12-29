/**
 * "Use this computer for AI" (electron-local-ai-switch.js): turning the on-device models off
 * and on, in the client only. The engine needs no switch: with Pip's addresses gone it uses the
 * firm's server for chat and search. Off waits for a reply Pip is writing, then stops Pip and
 * waits for it to exit, and can delete the model files LANA downloaded. On downloads whatever is
 * missing, starts Pip, warms it, and reports on. Changes never overlap, and quick clicks settle
 * on the last one. Pip, the downloads and the files are fakes.
 */

const { createLocalAiSwitch, createModelFiles } = require('../../electron-local-ai-switch');

function memory(initial = {}) {
  let value = { enabled: true, changedAt: null, ...initial };
  return { read: () => ({ ...value }), write: (changes) => { value = { ...value, ...changes }; return { ...value }; } };
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function harness({ enabled = true, downloadPhase = 'ready', files = null } = {}) {
  const calls = [];
  const persistence = memory({ enabled });
  const pip = {
    running: enabled,
    waitIdle: jest.fn(async () => { calls.push('pip.waitIdle'); return { idle: true }; }),
    stop: jest.fn(async () => { calls.push('pip.stop'); pip.running = false; })
  };
  const firstLaunch = {
    phase: downloadPhase,
    status: () => ({ phase: firstLaunch.phase }),
    pause: jest.fn(async () => { calls.push('firstLaunch.pause'); if (firstLaunch.phase === 'downloading') {firstLaunch.phase = 'paused';} return null; }),
    start: jest.fn(async () => { calls.push('firstLaunch.start'); firstLaunch.phase = 'ready'; return {}; })
  };
  const warm = jest.fn(async () => { calls.push('warm'); });
  const modelFiles = files || {
    inventory: jest.fn(async () => [{ file: '/m/chat.gguf', bytes: 5000, shared: false }]),
    remove: jest.fn(async () => { calls.push('files.remove'); return { removedBytes: 5000, keptSharedBytes: 0 }; })
  };
  const states = [];
  const sw = createLocalAiSwitch({
    persistence, pip, firstLaunch, warm, modelFiles,
    now: () => new Date('2026-12-17T15:00:00Z'),
    log: { info: () => {}, warn: () => {} },
    onState: (s) => states.push(s)
  });
  return { sw, calls, persistence, pip, firstLaunch, warm, modelFiles, states };
}

describe('turning local AI off', () => {
  test('saves the choice, pauses downloads, waits for a reply Pip is writing, then stops Pip', async () => {
    const h = harness();
    const state = await h.sw.setEnabled(false);
    expect(h.persistence.read()).toEqual({ enabled: false, changedAt: '2026-12-17T15:00:00.000Z' });
    expect(h.calls).toEqual(['firstLaunch.pause', 'pip.waitIdle', 'pip.stop']);
    expect(state).toMatchObject({ enabled: false, phase: 'off', error: null });
  });

  test('keeps the model files unless asked to delete them', async () => {
    const h = harness();
    await h.sw.setEnabled(false);
    expect(h.modelFiles.remove).not.toHaveBeenCalled();
  });

  test('deletes the model files only after Pip has stopped', async () => {
    const h = harness();
    const state = await h.sw.setEnabled(false, { deleteModels: true });
    expect(h.calls).toEqual(['firstLaunch.pause', 'pip.waitIdle', 'pip.stop', 'files.remove']);
    expect(state.lastDelete).toEqual({ removedBytes: 5000, keptSharedBytes: 0 });
  });

  test('still stops Pip when the wait for a reply runs out or fails', async () => {
    const h = harness();
    h.pip.waitIdle.mockRejectedValueOnce(new Error('Pip did not answer'));
    const state = await h.sw.setEnabled(false);
    expect(h.pip.stop).toHaveBeenCalled();
    expect(state.phase).toBe('off');
  });

  test('a download cut off by turning off picks up again for the other files (Docling)', async () => {
    const h = harness({ downloadPhase: 'downloading' });
    await h.sw.setEnabled(false);
    expect(h.firstLaunch.start).toHaveBeenCalledTimes(1);
  });

  test('already off: turning off again only deletes when asked', async () => {
    const h = harness({ enabled: false });
    await h.sw.setEnabled(false);
    expect(h.calls).toEqual([]);
    await h.sw.setEnabled(false, { deleteModels: true });
    expect(h.calls).toEqual(['files.remove']);
  });
});

describe('turning local AI on', () => {
  test('saves the choice, runs setup (downloads what is missing, starts Pip), and waits for Pip', async () => {
    const h = harness({ enabled: false });
    const state = await h.sw.setEnabled(true);
    expect(h.persistence.read().enabled).toBe(true);
    expect(h.firstLaunch.start).toHaveBeenCalledTimes(1);
    expect(state.phase).toBe('starting');
    expect(h.warm).not.toHaveBeenCalled();
  });

  test('is on once Pip has answered and been warmed', async () => {
    const h = harness({ enabled: false });
    await h.sw.setEnabled(true);
    const state = await h.sw.pipReady({ chat: 'http://127.0.0.1:8081', embedding: 'http://127.0.0.1:8082' });
    expect(h.calls).toEqual(['firstLaunch.start', 'warm']);
    expect(state.phase).toBe('on');
  });

  test('Pip answering while the switch is off is stopped again, not warmed', async () => {
    const h = harness({ enabled: false });
    await h.sw.pipReady({ chat: 'http://127.0.0.1:8081' });
    expect(h.warm).not.toHaveBeenCalled();
    expect(h.pip.stop).toHaveBeenCalled();
  });

  test('a warm-up that fails still leaves it on (Pip answered; the first reply is just slower)', async () => {
    const h = harness({ enabled: false });
    h.warm.mockRejectedValueOnce(new Error('timed out'));
    await h.sw.setEnabled(true);
    expect((await h.sw.pipReady({ chat: 'http://127.0.0.1:8081' })).phase).toBe('on');
  });

  test('turning off without deleting does not repeat an earlier delete', async () => {
    const h = harness();
    await h.sw.setEnabled(false, { deleteModels: true });
    expect(h.sw.state().lastDelete).not.toBeNull();
    await h.sw.setEnabled(true);
    await h.sw.setEnabled(false);
    expect(h.sw.state().lastDelete).toBeNull();
  });

  test('every turn on warms again, even after an earlier warm-up', async () => {
    const h = harness({ enabled: false });
    await h.sw.setEnabled(true);
    await h.sw.pipReady({ chat: 'http://127.0.0.1:8081' });
    expect(h.sw.state().warmed).toBe(true);
    await h.sw.setEnabled(false);
    expect(h.sw.state().warmed).toBe(false);
    await h.sw.setEnabled(true);
    await h.sw.pipReady({ chat: 'http://127.0.0.1:8081' });
    expect(h.warm).toHaveBeenCalledTimes(2);
  });

  test('a failed download leaves it on, with the error and a way to try again', async () => {
    const h = harness({ enabled: false });
    h.firstLaunch.start.mockImplementationOnce(async () => { h.firstLaunch.phase = 'failed'; return null; });
    h.firstLaunch.status = () => ({ phase: h.firstLaunch.phase, error: { code: 'no_space', message: 'Not enough free space.' } });
    const state = await h.sw.setEnabled(true);
    expect(state).toMatchObject({ enabled: true, phase: 'failed', error: { code: 'no_space' } });
    h.firstLaunch.start.mockImplementationOnce(async () => { h.firstLaunch.phase = 'ready'; return {}; });
    expect((await h.sw.retry()).phase).toBe('starting');
  });
});

describe('changes in a row', () => {
  test('never overlap: the second waits for the first to finish', async () => {
    const h = harness();
    const gate = deferred();
    h.pip.stop.mockImplementationOnce(async () => { h.calls.push('pip.stop'); await gate.promise; });
    const off = h.sw.setEnabled(false);
    const on = h.sw.setEnabled(true);
    await Promise.resolve();
    expect(h.firstLaunch.start).not.toHaveBeenCalled();
    gate.resolve();
    await off;
    await on;
    expect(h.calls).toEqual(['firstLaunch.pause', 'pip.waitIdle', 'pip.stop', 'firstLaunch.start']);
  });

  test('quick clicks settle on the last choice without running the ones in between', async () => {
    const h = harness();
    const gate = deferred();
    h.pip.stop.mockImplementationOnce(async () => { h.calls.push('pip.stop'); await gate.promise; });
    const first = h.sw.setEnabled(false);
    h.sw.setEnabled(true);
    const last = h.sw.setEnabled(false);
    gate.resolve();
    await first;
    const state = await last;
    expect(h.firstLaunch.start).not.toHaveBeenCalled();
    expect(state).toMatchObject({ enabled: false, phase: 'off' });
  });
});

describe('turning off during a download', () => {
  test('off pauses the download at once instead of waiting for it to finish', async () => {
    const h = harness({ enabled: false });
    const download = deferred();
    h.firstLaunch.start.mockImplementationOnce(async () => { h.calls.push('firstLaunch.start'); h.firstLaunch.phase = 'downloading'; return download.promise; });
    h.firstLaunch.pause.mockImplementation(async () => { h.calls.push('firstLaunch.pause'); h.firstLaunch.phase = 'paused'; download.resolve(null); return null; });
    const on = h.sw.setEnabled(true);
    await Promise.resolve(); await Promise.resolve();
    const off = h.sw.setEnabled(false);
    const onState = await on;
    const offState = await off;
    expect(onState.phase).not.toBe('failed');
    expect(offState).toMatchObject({ enabled: false, phase: 'off', error: null });
    expect(h.persistence.read().enabled).toBe(false);
  });
});

describe('model files on disk (createModelFiles)', () => {
  function fakeFs(files) {
    const removed = [];
    return {
      removed,
      promises: {
        stat: async (file) => {
          if (!(file in files)) {const e = new Error('missing'); e.code = 'ENOENT'; throw e;}
          return { size: files[file].size, nlink: files[file].nlink || 1, isFile: () => true };
        },
        unlink: async (file) => { removed.push(file); delete files[file]; }
      }
    };
  }

  const entries = [
    { entry: { id: 'chat-a', filename: 'chat-a.gguf' }, kind: 'chat' },
    { entry: { id: 'embed', filename: 'embed.gguf' }, kind: 'embedding' },
    { entry: { id: 'chat-b', filename: 'chat-b.gguf' }, kind: 'chat' }
  ];

  test('counts LANA\'s files, their notes and half-finished downloads, and what deleting frees', async () => {
    const fs = fakeFs({
      '/m/chat-a.gguf': { size: 1000 }, '/m/chat-a.gguf.verified': { size: 10 },
      '/m/embed.gguf': { size: 300, nlink: 2 }, '/m/chat-b.gguf.part': { size: 50 },
      '/m/notes.txt': { size: 7 }
    });
    const mf = createModelFiles({ modelsDir: '/m', entries: async () => entries, fsImpl: fs });
    const list = await mf.inventory();
    expect(list.map((f) => f.file).sort()).toEqual(['/m/chat-a.gguf', '/m/chat-a.gguf.verified', '/m/chat-b.gguf.part', '/m/embed.gguf']);
    expect(await mf.summary()).toEqual({ files: 4, bytes: 1360, freeableBytes: 1060, sharedBytes: 300 });
  });

  test('deletes only those files, never anything else in the folder', async () => {
    const fs = fakeFs({ '/m/chat-a.gguf': { size: 1000 }, '/m/embed.gguf': { size: 300, nlink: 2 }, '/m/notes.txt': { size: 7 } });
    const mf = createModelFiles({ modelsDir: '/m', entries: async () => entries, fsImpl: fs });
    const result = await mf.remove();
    expect(fs.removed.sort()).toEqual(['/m/chat-a.gguf', '/m/embed.gguf']);
    expect(result).toEqual({ removedBytes: 1000, keptSharedBytes: 300 });
  });

  test('a file name that is not a plain name is never used', async () => {
    const fs = fakeFs({ '/etc/passwd': { size: 1 } });
    const bad = [{ entry: { id: 'x', filename: '../../etc/passwd' }, kind: 'chat' }];
    const mf = createModelFiles({ modelsDir: '/m', entries: async () => bad, fsImpl: fs });
    expect(await mf.inventory()).toEqual([]);
    await mf.remove();
    expect(fs.removed).toEqual([]);
  });
});


describe('setupChanged: the switch follows a download it did not start (resumed after a restart)', () => {
  function make(enabled) {
    const states = [];
    let stored = { enabled, changedAt: null };
    const localAi = createLocalAiSwitch({
      persistence: { read: () => stored, write: (next) => { stored = next; } },
      pip: { stop: jest.fn(async () => {}), waitIdle: jest.fn(async () => {}) },
      firstLaunch: { status: () => ({}), pause: jest.fn(async () => {}), start: jest.fn(async () => ({})) },
      modelFiles: { remove: jest.fn() },
      onState: (state) => states.push(state)
    });
    return { localAi, states };
  }

  test('on at launch, then a resumed download: it reads setting up, not on', () => {
    const { localAi } = make(true);
    expect(localAi.state().phase).toBe('on');
    localAi.setupChanged({ phase: 'downloading', totalBytes: 5e9 });
    expect(localAi.state().phase).toBe('setting_up');
    localAi.setupChanged({ phase: 'ready' });
    expect(localAi.state().phase).toBe('starting');
  });

  test('a resumed download that stops reads failed, with its error', () => {
    const { localAi } = make(true);
    localAi.setupChanged({ phase: 'downloading', totalBytes: 5e9 });
    localAi.setupChanged({ phase: 'failed', error: { code: 'network', message: 'cut' } });
    expect(localAi.state()).toMatchObject({ phase: 'failed', error: { code: 'network' } });
  });

  test('off, or a quick check with nothing to download: no change', () => {
    const off = make(false);
    off.localAi.setupChanged({ phase: 'downloading', totalBytes: 5e9 });
    expect(off.localAi.state().phase).toBe('off');
    const on = make(true);
    on.localAi.setupChanged({ phase: 'checking', totalBytes: 0 });
    on.localAi.setupChanged({ phase: 'ready' });
    expect(on.localAi.state().phase).toBe('on');
  });
});

describe('setup finished, but are the planned servers ready?', () => {
  const result = { plan: { chat: { where: 'local' }, embedding: { where: 'local' } } };
  function lifecycle({ problem = null, plan = result, external = {}, waitForEngine } = {}) {
    const persistence = memory({ enabled: false });
    const servers = { chat: { healthy: false }, embedding: { healthy: false } };
    const pip = {
      getState: () => ({ servers }), addresses: () => ({ chat: 'chat', embedding: 'embedding' }),
      apply: jest.fn(async () => ({ servers })), stop: jest.fn(async () => {}), waitIdle: async () => {}
    };
    const warm = jest.fn(async () => {});
    const flags = { problem };
    const firstLaunch = {
      start: jest.fn(async () => { await sw.startModels(plan); return plan; }),
      pause: async () => {}, status: () => ({ phase: 'ready' })
    };
    const sw = createLocalAiSwitch({ persistence, pip, firstLaunch, warm,
      startupProblem: () => flags.problem, waitForEngine, external, probe: async () => ({ state: 'running' }), startTimeoutMs: 100 });
    return { sw, servers, pip, firstLaunch, warm, flags };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test.each(['offline_disabled', 'missing_engine', 'missing_pip'])('%s leaves a saved preference without a stuck toggle or needless download', async code => {
    const { sw, firstLaunch, flags } = lifecycle({ problem: { code, message: 'Unavailable' } });
    expect(await sw.setEnabled(true)).toMatchObject({ enabled: true, phase: 'failed', error: { code } });
    expect(firstLaunch.start).not.toHaveBeenCalled();
    flags.problem = null;
    expect((await sw.retry()).phase).toBe('starting');
  });

  test('a failed launch, no process, or no local role ends the wait', async () => {
    const { sw, pip } = lifecycle();
    pip.apply.mockRejectedValueOnce(new Error('spawn failed'));
    expect((await sw.setEnabled(true)).phase).toBe('failed');
    pip.apply.mockResolvedValueOnce({ servers: {} });
    expect((await sw.retry()).phase).toBe('failed');
    const none = lifecycle({ plan: { plan: { chat: { where: 'cloud' }, embedding: { where: 'cloud' } } } });
    expect((await none.sw.setEnabled(true)).error.code).toBe('no_local_models');
  });

  test('one ready role is not enough, timeout releases the switch and retry handles unchanged addresses', async () => {
    const { sw, servers, warm } = lifecycle();
    await sw.setEnabled(true);
    servers.chat.healthy = true;
    sw.pipChanged();
    expect(sw.state().phase).toBe('starting');
    await jest.advanceTimersByTimeAsync(100);
    expect(sw.state()).toMatchObject({ phase: 'failed', error: { code: 'start_timeout' } });
    servers.embedding.healthy = true;
    await sw.retry();
    expect(sw.state().phase).toBe('on');
    expect(warm).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(200);
    expect(sw.state().phase).toBe('on');
  });

  test('offline work turning off cancels warmup, and enabling it again restarts automatically', async () => {
    const { sw, servers, flags, warm } = lifecycle();
    const gate = deferred();
    warm.mockReturnValueOnce(gate.promise);
    await sw.setEnabled(true);
    servers.chat.healthy = servers.embedding.healthy = true;
    sw.pipChanged();
    expect(sw.state().phase).toBe('warming');
    flags.problem = { code: 'offline_disabled', message: 'Offline work is off' };
    sw.engineChanged();
    gate.resolve();
    await Promise.resolve();
    expect(sw.state().phase).toBe('failed');
    flags.problem = null;
    await sw.startModels(result);
    expect(sw.state().phase).toBe('on');
  });

  test('chat waits for the engine to accept the new addresses and can retry a failed restart', async () => {
    const gate = deferred();
    const waitForEngine = jest.fn().mockReturnValueOnce(gate.promise).mockResolvedValue(true);
    const { sw, servers } = lifecycle({ waitForEngine });
    await sw.setEnabled(true);
    servers.chat.healthy = servers.embedding.healthy = true;
    const pending = sw.pipChanged();
    await Promise.resolve();
    expect(waitForEngine).toHaveBeenCalledTimes(1);
    expect(sw.state().phase).toBe('warming');
    gate.resolve(false);
    await pending;
    expect(sw.state().error.code).toBe('engine_unavailable');
    expect((await sw.retry()).phase).toBe('on');
  });

  test('turning off invalidates a late start failure', async () => {
    const { sw, pip } = lifecycle();
    await sw.setEnabled(true);
    const gate = deferred();
    pip.apply.mockReturnValueOnce(gate.promise);
    const pending = sw.startModels(result);
    await sw.setEnabled(false);
    gate.resolve({ servers: {} });
    await pending;
    await jest.advanceTimersByTimeAsync(200);
    expect(sw.state().phase).toBe('off');
  });

  test('external endpoints are checked and never warmed with user data', async () => {
    const { sw, pip, warm } = lifecycle({ external: { chat: 'http://localhost:1', embedding: 'http://localhost:2' } });
    pip.apply.mockResolvedValueOnce({ servers: {} });
    expect((await sw.setEnabled(true)).phase).toBe('on');
    expect(warm).not.toHaveBeenCalled();
  });

  test('fire-and-forget onReady waits for startModels before returning setEnabled state', async () => {
    const persistence = memory({ enabled: false });
    const events = [];
    const servers = { chat: { healthy: false }, embedding: { healthy: false } };
    const pip = {
      getState: () => ({ servers }), addresses: () => ({ chat: null, embedding: null }),
      apply: jest.fn(async () => { await Promise.resolve(); await Promise.resolve(); return { servers: {} }; }),
      stop: jest.fn(async () => {}), waitIdle: async () => {}
    };
    let sw;
    const firstLaunch = {
      start: jest.fn(async () => { void sw.startModels(result); return result; }),
      pause: async () => {}, status: () => ({ phase: 'ready' })
    };
    sw = createLocalAiSwitch({
      persistence, pip, firstLaunch,
      external: { chat: 'http://localhost:1', embedding: 'http://localhost:2' },
      probe: async () => ({ state: 'running' }),
      onState: (s) => events.push(s.phase),
      startTimeoutMs: 100
    });
    const finalState = await sw.setEnabled(true);
    expect(finalState.phase).toBe('on');
    expect(events[events.length - 1]).toBe('on');
  });

  test('turning offline work off during an active download pauses setup and keeps turn-off responsive', async () => {
    const persistence = memory({ enabled: false });
    const download = deferred();
    let phase = 'downloading';
    const pip = {
      getState: () => ({ servers: {} }), addresses: () => ({ chat: null, embedding: null }),
      apply: jest.fn(async () => ({ servers: {} })), stop: jest.fn(async () => {}), waitIdle: async () => {}
    };
    const firstLaunch = {
      start: jest.fn(async () => download.promise),
      pause: jest.fn(async () => { phase = 'paused'; download.resolve(null); return null; }),
      status: () => ({ phase })
    };
    const flags = { problem: null };
    const sw = createLocalAiSwitch({
      persistence, pip, firstLaunch,
      startupProblem: () => flags.problem,
      startTimeoutMs: 100
    });
    const onPromise = sw.setEnabled(true);
    await Promise.resolve();
    flags.problem = { code: 'offline_disabled', message: 'Offline work is off' };
    sw.engineChanged();
    expect(firstLaunch.pause).toHaveBeenCalledTimes(1);
    expect(await onPromise).toMatchObject({ enabled: true, phase: 'failed', error: { code: 'offline_disabled' } });
    const offState = await sw.setEnabled(false);
    expect(offState).toMatchObject({ enabled: false, phase: 'off', error: null });
  });

  test('an on request superseding off during warmup starts a fresh attempt', async () => {
    const { sw, servers, warm, pip } = lifecycle();
    const gate = deferred();
    servers.chat.healthy = servers.embedding.healthy = true;
    warm.mockReturnValueOnce(gate.promise);
    const first = sw.setEnabled(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(sw.state().phase).toBe('warming');
    const off = sw.setEnabled(false);
    const last = sw.setEnabled(true);
    await Promise.all([first, off, last]);
    expect(sw.state().phase).toBe('on');
    expect(pip.apply).toHaveBeenCalledTimes(2);
    gate.resolve();
    await jest.advanceTimersByTimeAsync(200);
    expect(sw.state().phase).toBe('on');
  });

  test('turning off while retrying already-healthy servers cancels warmup without waiting for it', async () => {
    const { sw, servers, warm } = lifecycle();
    const gate = deferred();
    servers.chat.healthy = servers.embedding.healthy = true;
    warm.mockReturnValueOnce(gate.promise);
    const onPromise = sw.setEnabled(true);
    await Promise.resolve(); await Promise.resolve();
    const offState = await sw.setEnabled(false);
    await onPromise;
    expect(offState).toMatchObject({ enabled: false, phase: 'off', error: null });
    gate.resolve();
  });
});
