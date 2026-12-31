/**
 * Pip on this computer (electron-pip-supervisor.js): the settings written from the plan, which
 * servers run, the health check against the planned model file, restarts with backoff, the
 * addresses handed to the engine, and stopping. Processes, fetch, ports and files are test
 * doubles; timers are Jest's fake timers.
 */

const path = require('path');
const { EventEmitter } = require('events');
const {
  createPip, chatConfig, embeddingConfig, wantedServers, resolvePipBinary, threadsFor, engineEndpoints, PIP_RUNTIME_ID, DEFAULTS,
  versionProblem, MISSING_FILE_MESSAGE
} = require('../../electron-pip-supervisor');

const levers = require('../../electron-pip-levers');

const MODELS = path.join('/data', 'models');
const BINARY = path.join('/app', 'pip', 'lqe');

function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.stdout = { pipe: jest.fn() };
  child.stderr = { pipe: jest.fn() };
  child.signals = [];
  child.kill = (signal) => {
    child.signals.push(signal);
    if (!child.ignoreSigterm || signal === 'SIGKILL') {
      Promise.resolve().then(() => { child.exitCode = 0; child.emit('exit', null, signal); });
    }
    return true;
  };
  return child;
}

/** A plan result as electron-first-launch.js hands it over. */
function result({ chat = 'local', vision = true, embedding = 'local', platform = 'darwin', backend = 'metal', cores = 12, contextTokens = 32768 } = {}) {
  const entries = new Map([
    ['nomic', { id: 'nomic', filename: 'nomic-embed-text-v1.5.f16.gguf' }],
    ['qwen4b', { id: 'qwen4b', filename: 'Qwen3.5-4B-Q4_K_M.gguf' }],
    ['qwen9b', { id: 'qwen9b', filename: 'Qwen3.5-9B-Q4_K_M.gguf' }],
    ['mm4b', { id: 'mm4b', filename: 'mmproj-Qwen3.5-4B-BF16.gguf' }]
  ]);
  return {
    entries,
    hardware: { platform, cores, accelerator: { backend } },
    plan: {
      embedding: { id: embedding === 'local' ? 'nomic' : null, where: embedding },
      chat: chat === 'local' ? { id: 'qwen4b', where: 'local', contextTokens, parallel: 2 } : { id: null, where: 'cloud' },
      vision: { id: chat === 'local' && vision ? 'mm4b' : null }
    }
  };
}

function harness({ env = {}, binary = BINARY, busyPorts = [], accepts = {}, props = {}, health = {}, metrics = {}, wiredLimitMb = null, options = {}, platform = 'darwin', runVersion = () => ({ status: 0 }) } = {}) {
  const children = [];
  const spawns = [];
  const files = {};
  const addresses = [];
  const serving = {}; // port -> model file name /health reports
  const slots = {}; // port -> what /slots reports
  const down = new Set(); // ports that refuse connections
  const logs = [];
  const warnings = [];
  const problems = [];
  const versionRuns = [];
  const spawnOptions = [];
  const infos = [];
  const pip = createPip({
    binary,
    platform,
    runVersion: (file, runEnv) => { versionRuns.push(file); return runVersion(file, runEnv); },
    onProblem: (message) => problems.push(message),
    accepts,
    readWiredLimitMb: () => wiredLimitMb,
    log: { info: (message) => infos.push(message), warn: (message) => warnings.push(message), error() {} },
    dir: path.join('/user', 'pip'),
    env,
    spawn: jest.fn((command, args, spawnOpts) => {
      spawns.push({ command, args });
      spawnOptions.push(spawnOpts || {});
      const child = fakeChild(2000 + children.length);
      children.push(child);
      return child;
    }),
    fetch: jest.fn(async (url) => {
      const port = Number(new URL(url).port);
      if (down.has(port) || !serving[port]) {throw new Error('connect ECONNREFUSED');}
      const where = new URL(url).pathname;
      if (where === '/props') {return { ok: true, status: 200, json: async () => props[port] || null };}
      if (where === '/slots') {return { ok: true, status: 200, json: async () => slots[port] || [] };}
      if (where === '/metrics') {return { ok: true, status: 200, text: async () => (typeof metrics[port] === 'function' ? metrics[port]() : metrics[port] || '') };}
      return { ok: true, status: 200, json: async () => ({ status: 'ok', model_file: { name: serving[port] }, ...(health[port] || {}) }) };
    }),
    pickPort: jest.fn(async (preferred) => (busyPorts.includes(preferred) ? 50000 + preferred : preferred)),
    fsImpl: {
      mkdirSync: jest.fn(),
      writeFileSync: (file, text) => { files[file] = JSON.parse(text); },
      createWriteStream: jest.fn(() => { const sink = { write: jest.fn(), end: jest.fn() }; logs.push(sink); return sink; })
    },
    onAddresses: (value) => addresses.push(value),
    options
  });
  /** Pretend each started server loaded its settings file's model. */
  const serveFromSettings = () => {
    for (const settings of Object.values(files)) {serving[settings.port] = path.basename(settings.model);}
  };
  return { pip, slots, children, spawns, spawnOptions, infos, files, addresses, serving, down, logs, warnings, problems, versionRuns, serveFromSettings };
}

const settle = async (ms = DEFAULTS.healthIntervalStartingMs) => {
  await jest.advanceTimersByTimeAsync(ms);
};

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe('settings from the plan', () => {
  test('chat on an older Pip (no context pool): the planned model, image file, size per slot and slots, on loopback, graphics on Apple', () => {
    const config = chatConfig({ modelPath: '/m/chat.gguf', mmprojPath: '/m/mm.gguf', port: 8081, contextTokens: 16384, parallel: 2, hardware: { platform: 'darwin', cores: 12, accelerator: { backend: 'metal' } }, accepts: { gpuOutput: true } });
    expect(config).toMatchObject({ model: '/m/chat.gguf', mmproj: '/m/mm.gguf', host: '127.0.0.1', port: 8081, ctx: 16384, parallel: 2, kv_type: 'q8_0', gpu_layers: 99, gpu_output: true, threads: 10, metal_residency_keep_alive_s: 86400 });
    // Conversations are never written to disk.
    expect(config).not.toHaveProperty('session_dir');
  });

  test('chat on a computer with no graphics chip runs on the processor; no Apple-only setting elsewhere', () => {
    const config = chatConfig({ modelPath: '/m/c.gguf', port: 8081, contextTokens: 8192, parallel: 2, hardware: { platform: 'linux', cores: 8, accelerator: { backend: 'cpu' } } });
    expect(config).toMatchObject({ gpu_layers: 0, threads: 6 });
    expect(config).not.toHaveProperty('gpu_output');
    expect(config).not.toHaveProperty('mmproj');
    expect(config).not.toHaveProperty('metal_residency_keep_alive_s');
    expect(chatConfig({ modelPath: '/m/c.gguf', port: 1, contextTokens: 8192, parallel: 2, hardware: { platform: 'win32', accelerator: { backend: 'cuda' } } }).gpu_layers).toBe(99);
  });

  // Two slots of 2048 each (2026-11-23; Pip's ctx is per slot): with one slot Pip's batch reserve admits no batch request.
  test('embedding keeps the settings the server uses for nomic, with two slots', () => {
    expect(embeddingConfig({ modelPath: '/m/e.gguf', port: 8082, hardware: { cores: 12 } })).toEqual({
      model: '/m/e.gguf', role: 'embed', alias: 'nomic-embed-text', host: '127.0.0.1', port: 8082, ctx: 2048, ubatch: 2048, parallel: 2,
      threads: 4, queue_timeout: 20, embed_prefix_policy: 'none', embed_empty_input: 'refuse', embed_max_batch: 256,
      gpu_layers: 0
    });
  });

  // GPU when the computer has one, as chat reads it; the processor otherwise (Michael, 2026-11-23).
  test.each([
    ['a Mac (Metal)', { platform: 'darwin', accelerator: { backend: 'metal' } }, 99],
    ['Windows with NVIDIA (CUDA)', { platform: 'win32', accelerator: { backend: 'cuda' } }, 99],
    ['Windows with AMD or Intel (Vulkan)', { platform: 'win32', accelerator: { backend: 'vulkan' } }, 99],
    ['a computer with no graphics chip', { platform: 'win32', accelerator: { backend: 'cpu' } }, 0],
    ['an unknown computer', {}, 0]
  ])('embedding on %s: gpu_layers %i', (_label, hardware, layers) => {
    expect(embeddingConfig({ modelPath: '/m/e.gguf', port: 8082, hardware }).gpu_layers).toBe(layers);
  });

  test('threads leave two for the computer, between 1 and 10', () => {
    expect([threadsFor(2), threadsFor(4), threadsFor(12), threadsFor(64), threadsFor(undefined)]).toEqual([1, 2, 10, 10, 2]);
  });

  test('which servers run: chat only when the plan keeps it here, none for a role the environment names', () => {
    expect(Object.keys(wantedServers({ result: result(), modelsDir: MODELS })).filter((k) => wantedServers({ result: result(), modelsDir: MODELS })[k])).toEqual(['chat', 'embedding']);
    const cloud = wantedServers({ result: result({ chat: 'cloud' }), modelsDir: MODELS });
    expect(cloud.chat).toBeNull();
    expect(cloud.embedding.expectFile).toBe('nomic-embed-text-v1.5.f16.gguf');
    const dev = wantedServers({ result: result(), modelsDir: MODELS, env: { LANA_ENGINE_CHAT_URL: 'http://127.0.0.1:9999' } });
    expect(dev.chat).toBeNull();
    expect(dev.embedding).not.toBeNull();
    expect(wantedServers({ result: result({ chat: 'cloud', embedding: 'cloud' }), modelsDir: MODELS })).toEqual({ chat: null, embedding: null });
  });
});

describe('this computer\'s speed settings (electron-pip-levers.js)', () => {
  const NEW = levers.parseAccepts(Object.values(levers.NEW_FLAGS).join(' '));
  const CHAT = path.join('/user', 'pip', 'chat.json');
  const metal = (parallel) => {
    const r = result({ embedding: 'cloud' });
    r.plan.chat.parallel = parallel;
    r.plan.chat.poolTokens = parallel > 1 ? 65536 : null;
    r.hardware.totalMemoryBytes = 36 * 1024 ** 3;
    return r;
  };
  const STARTUP = [
    '[lqe INF] serve: computation identity 422dee4d4c530750 (model=/m/x.gguf;kv=f16;exec=gpu-inexact:bdec=2:pshare=1)',
    '[lqe INF] serve: shared prefixes on - system prompts of 512+ tokens kept in up to 512 MiB (D-40)',
    "[lqe INF] serve: batched decode on - up to 2 slots' tokens per forward (D-39) on the GPU (--gpu-inexact: value-equivalent, not bit-identical)"
  ];
  const GOOD = {
    health: { 8081: { computation: '422dee4d4c530750', adaptive_prefill: true } },
    props: { 8081: { total_slots: 2, default_generation_settings: { n_ctx: 32768 } } }
  };
  /** Start chat on Apple silicon, print `lines`, and let it answer once. */
  async function started(lines, more = {}, parallel = 2) {
    const h = harness({ accepts: NEW, ...GOOD, ...more });
    await h.pip.apply(metal(parallel), MODELS);
    h.children[0].stdout.pipe.mock.calls[0][0].write(`${lines.join('\n')}\n`);
    h.serveFromSettings();
    await settle();
    return h;
  }

  test('a new Pip on Apple silicon with 2 slots: the measured settings in the file, no extra flags', async () => {
    const h = harness({ accepts: NEW });
    await h.pip.apply(metal(2), MODELS);
    expect(h.spawns[0].args).toEqual(['serve', '--config', CHAT]);
    expect(h.files[CHAT]).toMatchObject({ parallel: 2, kv_type: 'f16', gpu_inexact: true, batch_decode: 2, prefix_share_mb: 512, ctx_pool: 65536, ctx_chunk: 4096, ubatch: 2048, threads: 4, gpu_output: true });
    expect(h.files[CHAT]).not.toHaveProperty('adaptive_prefill');
  });

  test('the plan\'s shared-prompt budget reaches the settings file', async () => {
    const h = harness({ accepts: NEW });
    const r = metal(2);
    r.plan.chat.prefixShareMb = 768;
    await h.pip.apply(r, MODELS);
    expect(h.files[CHAT]).toMatchObject({ parallel: 2, prefix_share_mb: 768 });
  });

  test('a true single slot: no batching settings and no --flash-attn', async () => {
    const h = harness({ accepts: NEW });
    await h.pip.apply(metal(1), MODELS);
    expect(h.spawns[0].args).toEqual(['serve', '--config', CHAT]);
    for (const key of ['gpu_inexact', 'batch_decode', 'prefix_share_mb', 'ctx_pool']) {expect(h.files[CHAT]).not.toHaveProperty(key);}
  });

  test('control: everything as asked gives no warning', async () => {
    const h = await started(STARTUP);
    expect(h.warnings).toEqual([]);
    expect(h.addresses).toHaveLength(1);
  });

  test('an "is off:" line for a lever LANA asked for is logged as a warning', async () => {
    const h = await started([...STARTUP, '[lqe WRN] serve: --batch-decode 2 is off: there is only one slot']);
    expect(h.warnings.join('\n')).toMatch(/turned off --batch-decode, which LANA asked for: there is only one slot/);
    expect(h.logs[0].write).toHaveBeenCalled();
  });

  test('a missing "batched decode on ... on the GPU" or "shared prefixes on" line is a warning', async () => {
    const h = await started([STARTUP[0], STARTUP[1]]);
    expect(h.warnings.join('\n')).toMatch(/did not log "batched decode on/);
    const share = await started([STARTUP[0], STARTUP[2]]);
    expect(share.warnings.join('\n')).toMatch(/did not log "shared prefixes on"/);
  });

  test('/health: no ;exec=gpu-inexact:bdec=2:pshare=1 in the served computation, or adaptive prefill off, is a warning', async () => {
    const h = await started([STARTUP[0].replace(';exec=gpu-inexact:bdec=2:pshare=1', ''), STARTUP[1], STARTUP[2]]);
    expect(h.warnings.join('\n')).toMatch(/does not include ;exec=gpu-inexact:bdec=2:pshare=1/);
    const off = await started(STARTUP, { health: { 8081: { computation: '422dee4d4c530750', adaptive_prefill: false } } });
    expect(off.warnings.join('\n')).toMatch(/adaptive prefill off/);
  });

  test('/props must report the slots asked for; a mismatch is a warning, the server still serves', async () => {
    const h = await started(STARTUP, { props: { 8081: { total_slots: 1, default_generation_settings: { n_ctx: 32768 } } } });
    expect(h.warnings.join('\n')).toMatch(/reports 1 slots, LANA asked for 2/);
    expect(h.addresses).toHaveLength(1);
  });

  test('/metrics is read lazily after start, and judged once real traffic has run', async () => {
    let text = 'lqe_requests_total 2\nlqe_batch_decode_steps_total 0\n';
    const h = await started(STARTUP, { metrics: { 8081: () => text }, options: { batchMetricsEveryMs: 1000 } });
    expect(h.warnings).toEqual([]);
    await settle(1000);
    expect(h.warnings).toEqual([]); // too little traffic to judge
    text = 'lqe_requests_total 25\nlqe_batch_decode_steps_total 0\n';
    await settle(1000);
    expect(h.warnings.join('\n')).toMatch(/batched decode took no step in 25 requests/);
    const count = h.warnings.length;
    await settle(5000);
    expect(h.warnings).toHaveLength(count); // checked once
  });

  test('control: batching that took steps gives no /metrics warning', async () => {
    const h = await started(STARTUP, { metrics: { 8081: 'lqe_requests_total 25\nlqe_batch_decode_steps_total 9\n' }, options: { batchMetricsEveryMs: 1000 } });
    await settle(3000);
    expect(h.warnings).toEqual([]);
  });

  test('the Metal memory limit is checked against the models plus the pool', async () => {
    const r = metal(2);
    r.entries.set('qwen4b', { id: 'qwen4b', family: 'qwen3.5', sizeBytes: 20 * 1024 ** 3, filename: 'Qwen3.5-4B-Q4_K_M.gguf' });
    const h = harness({ accepts: NEW, wiredLimitMb: 16384 });
    await h.pip.apply(r, MODELS);
    expect(h.warnings.join('\n')).toMatch(/iogpu.wired_limit_mb 16384/);
    const roomy = harness({ accepts: NEW, wiredLimitMb: 32768 });
    await roomy.pip.apply(r, MODELS);
    expect(roomy.warnings).toEqual([]);
  });
});

describe('Windows: lqe.exe is asked for its version before any server starts', () => {
  const DLL = { status: 0xC0000135, stderr: '' };
  const WIN_BINARY = path.join('C:', 'LANA', 'resources', 'pip', 'lqe.exe');
  const FALLBACK = path.join(path.dirname(WIN_BINARY), 'vulkan-fallback');
  const OK = { status: 0, stdout: 'lqe 3.0.0' };
  /** First run as given, retries as given; records the env each run had. */
  const runs = (...answers) => {
    const seen = [];
    const run = (_file, env) => { seen.push(env); return answers[Math.min(seen.length, answers.length) - 1]; };
    return { run, seen };
  };

  test('control: a first check that answers never touches PATH, and the servers keep the app\'s environment', async () => {
    const r = runs(OK);
    const h = harness({ platform: 'win32', binary: WIN_BINARY, env: { Path: 'C:\\Windows\\System32' }, runVersion: r.run });
    await h.pip.apply(result(), MODELS);
    expect(r.seen).toEqual([undefined]);
    expect(h.spawns).toHaveLength(2);
    expect(h.children).toHaveLength(2);
    expect(h.spawnOptions.every((options) => options.env === undefined)).toBe(true);
    expect(h.problems).toEqual([]);
  });

  test('a missing DLL: retried with the fallback folder first on PATH, and that PATH reaches every server', async () => {
    const r = runs(DLL, OK);
    const h = harness({ platform: 'win32', binary: WIN_BINARY, env: { Path: 'C:\\Windows\\System32', OTHER: 'kept' }, runVersion: r.run });
    await h.pip.apply(result(), MODELS);
    expect(r.seen).toHaveLength(2);
    expect(r.seen[0]).toBeUndefined();
    expect(r.seen[1]).toEqual({ Path: `${FALLBACK};C:\\Windows\\System32`, OTHER: 'kept' });
    expect(h.spawns).toHaveLength(2);
    for (const options of h.spawnOptions) {expect(options.env).toEqual(r.seen[1]);}
    expect(h.infos.join('\n')).toMatch(/uses the bundled one/);
    expect(h.problems).toEqual([]);
  });

  test('the signed exit and a DLL launch error are retried the same way; other failures are not', () => {
    const { windowsStart } = require('../../electron-pip-supervisor');
    expect(windowsStart(WIN_BINARY, runs({ status: -1073741515 }, OK).run, {}).fallback).toBe(true);
    expect(windowsStart(WIN_BINARY, runs({ status: null, error: new Error('The specified module could not be found (vulkan-1.dll)') }, OK).run, {}).fallback).toBe(true);
    const other = runs({ status: 1, stderr: 'boom' }, OK);
    const started = windowsStart(WIN_BINARY, other.run, {});
    expect(other.seen).toHaveLength(1);
    expect(started.problem.message).toBe(MISSING_FILE_MESSAGE);
    expect(started.problem.warning).toMatch(/exited with code 1: boom.*vulkan-fallback/);
  });

  test('a double failure: no server starts, the warning names vulkan-1.dll, the status says it plainly, nothing restarts', async () => {
    const r = runs(DLL, DLL);
    const h = harness({ platform: 'win32', binary: WIN_BINARY, runVersion: r.run });
    const state = await h.pip.apply(result(), MODELS);
    expect(r.seen).toHaveLength(2);
    expect(h.spawns).toEqual([]);
    expect(h.warnings.join('\n')).toMatch(/--version failed.*0xC0000135.*vulkan-fallback.*vulkan-1\.dll/);
    expect(h.problems).toEqual([MISSING_FILE_MESSAGE]);
    expect(MISSING_FILE_MESSAGE).toBe('LANA\'s local engine could not start: a required system file is missing.');
    expect(state.problem).toBe(MISSING_FILE_MESSAGE);
    await settle(60000);
    expect(h.spawns).toEqual([]);
  });

  test('PATH is extended under whatever name it has', () => {
    const { withFallbackPath } = require('../../electron-pip-supervisor');
    expect(withFallbackPath({ Path: 'A' }, 'F')).toEqual({ Path: 'F;A' });
    expect(withFallbackPath({ PATH: 'A' }, 'F')).toEqual({ PATH: 'F;A' });
    expect(withFallbackPath({}, 'F')).toEqual({ PATH: 'F' });
    expect(versionProblem('/x/lqe', { status: 0 })).toBeNull();
  });

  test('control: macOS does not ask', async () => {
    const r = runs(DLL);
    const h = harness({ platform: 'darwin', runVersion: r.run });
    await h.pip.apply(result(), MODELS);
    expect(r.seen).toEqual([]);
    expect(h.spawns).toHaveLength(2);
  });
});

describe('Linux: lqe is asked for its version before any server starts', () => {
  const LIN_BINARY = path.join('/opt', 'LANA', 'resources', 'pip', 'lqe');
  const FALLBACK = path.join(path.dirname(LIN_BINARY), 'vulkan-fallback');
  const NO_LOADER = { status: 127, stderr: `${LIN_BINARY}: error while loading shared libraries: libvulkan.so.1: cannot open shared object file: No such file or directory\n` };
  const OK = { status: 0, stdout: 'lqe 3.0.0 (396ca2c1d643)' };
  const runs = (...answers) => {
    const seen = [];
    const run = (_file, env) => { seen.push(env); return answers[Math.min(seen.length, answers.length) - 1]; };
    return { run, seen };
  };

  test('control: a first check that answers never sets LD_LIBRARY_PATH, and the servers keep the app\'s environment', async () => {
    const r = runs(OK);
    const h = harness({ platform: 'linux', binary: LIN_BINARY, env: { PATH: '/usr/bin' }, runVersion: r.run });
    await h.pip.apply(result(), MODELS);
    expect(r.seen).toEqual([undefined]);
    expect(h.spawns).toHaveLength(2);
    expect(h.spawnOptions.every((options) => options.env === undefined)).toBe(true);
    expect(h.problems).toEqual([]);
  });

  test('libvulkan.so.1 missing: retried with the fallback folder first on LD_LIBRARY_PATH, and that env reaches every server', async () => {
    const r = runs(NO_LOADER, OK);
    const h = harness({ platform: 'linux', binary: LIN_BINARY, env: { PATH: '/usr/bin', LD_LIBRARY_PATH: '/usr/local/lib' }, runVersion: r.run });
    await h.pip.apply(result(), MODELS);
    expect(r.seen).toHaveLength(2);
    expect(r.seen[0]).toBeUndefined();
    expect(r.seen[1]).toEqual({ PATH: '/usr/bin', LD_LIBRARY_PATH: `${FALLBACK}:/usr/local/lib` });
    expect(h.spawns).toHaveLength(2);
    for (const options of h.spawnOptions) {expect(options.env).toEqual(r.seen[1]);}
    expect(h.infos.filter((line) => /uses the bundled one/.test(line))).toHaveLength(1);
    expect(h.problems).toEqual([]);
    // Without one set before, LD_LIBRARY_PATH is just the fallback folder.
    const { fallbackStart } = require('../../electron-pip-supervisor');
    expect(fallbackStart(LIN_BINARY, runs(NO_LOADER, OK).run, { PATH: '/usr/bin' }, 'linux').env).toEqual({ PATH: '/usr/bin', LD_LIBRARY_PATH: FALLBACK });
  });

  test('only that failure is retried: another missing library or a crash goes straight to the status', () => {
    const { fallbackStart } = require('../../electron-pip-supervisor');
    for (const first of [
      { status: 127, stderr: 'error while loading shared libraries: libgomp.so.1: cannot open shared object file' },
      { status: 1, stderr: 'boom' },
      { status: 0xC0000135 }
    ]) {
      const r = runs(first, OK);
      const started = fallbackStart(LIN_BINARY, r.run, {}, 'linux');
      expect(r.seen).toHaveLength(1);
      expect(started.problem.message).toBe(MISSING_FILE_MESSAGE);
    }
  });

  test('a double failure: no server starts, the warning names libvulkan.so.1, the status says it plainly, nothing restarts', async () => {
    const r = runs(NO_LOADER, NO_LOADER);
    const h = harness({ platform: 'linux', binary: LIN_BINARY, runVersion: r.run });
    const state = await h.pip.apply(result(), MODELS);
    expect(r.seen).toHaveLength(2);
    expect(h.spawns).toEqual([]);
    expect(h.warnings.join('\n')).toMatch(/--version failed.*libvulkan\.so\.1.*LD_LIBRARY_PATH.*vulkan-fallback\/libvulkan\.so\.1/);
    expect(h.problems).toEqual([MISSING_FILE_MESSAGE]);
    expect(state.problem).toBe(MISSING_FILE_MESSAGE);
    await settle(60000);
    expect(h.spawns).toEqual([]);
  });
});

describe('AMD or Intel graphics (Vulkan): one fallback to the processor, never a loop', () => {
  const NEW = levers.parseAccepts(Object.values(levers.NEW_FLAGS).join(' '));
  const CHAT = path.join('/user', 'pip', 'chat.json');
  const GPU_LINE = '[lqe INF] model: placement 2400.0 MiB GPU + 0.0 MiB CPU-mapped (32 layers from layer 0)';
  const vulkan = ({ platform = 'linux', computerBackend = 'vulkan' } = {}) => {
    const r = result({ embedding: 'cloud', platform, backend: 'vulkan' });
    r.plan.chat.parallel = 1;
    r.hardware.totalMemoryBytes = 32 * 1024 ** 3;
    r.computer = { backend: computerBackend };
    return r;
  };
  const chatSpawns = (h) => h.spawns.filter((spawn) => spawn.args.includes(CHAT));
  const print = (h, lines) => h.children[h.children.length - 1].stdout.pipe.mock.calls[0][0].write(`${lines.join('\n')}\n`);
  function vharness() {
    const h = harness({ accepts: NEW, props: { 8081: { total_slots: 1, default_generation_settings: { n_ctx: 32768 } } } });
    h.launches = [];
    return h;
  }
  // chat.json is rewritten at each start; keep the settings each launch was given.
  const record = (h) => { h.launches.push({ ...h.files[CHAT] }); };

  test('the Vulkan profile is what starts: every layer on the chip, one slot, flash attention', async () => {
    const h = vharness();
    await h.pip.apply(vulkan(), MODELS);
    expect(h.spawns[0].args).toEqual(['serve', '--config', CHAT, '--flash-attn']);
    expect(h.files[CHAT]).toMatchObject({ gpu_layers: 99, parallel: 1, kv_type: 'f16' });
    for (const key of ['gpu_inexact', 'batch_decode', 'adaptive_prefill', 'ctx_pool']) {expect(h.files[CHAT]).not.toHaveProperty(key);}
  });

  test('control: the model placed on the chip gives no restart and no warning', async () => {
    const h = vharness();
    await h.pip.apply(vulkan(), MODELS);
    print(h, [GPU_LINE]);
    h.serveFromSettings();
    await settle();
    await settle(DEFAULTS.healthIntervalRunningMs * 3);
    expect(h.spawns).toHaveLength(1);
    expect(h.warnings).toEqual([]);
    expect(h.addresses).toHaveLength(1);
  });

  test('a Vulkan start failure gives exactly one processor retry, and Vulkan is never tried again', async () => {
    const h = vharness();
    await h.pip.apply(vulkan(), MODELS);
    record(h);
    h.children[0].exitCode = 3221225477;
    h.children[0].emit('exit', 3221225477, null);
    await settle(DEFAULTS.minBackoffMs * 4);
    record(h);
    expect(chatSpawns(h)).toHaveLength(2);
    expect(h.spawns[1].args).toEqual(['serve', '--config', CHAT, '--repack']);
    expect(h.launches[0]).toMatchObject({ gpu_layers: 99 });
    expect(h.launches[1]).toMatchObject({ gpu_layers: 0 });
    expect(h.warnings.filter((w) => /Vulkan .* did not work/.test(w))).toHaveLength(1);
    expect(h.warnings.join('\n')).toMatch(/exited with code 3221225477 before answering\); restarting chat once on the processor/);
    // The processor server failing too is restarted as any server is, on the processor: no switch back.
    h.children[1].exitCode = 1;
    h.children[1].emit('exit', 1, null);
    await settle(DEFAULTS.minBackoffMs * 2);
    expect(h.spawns.slice(2).every((spawn) => spawn.args.includes('--repack'))).toBe(true);
    expect(h.warnings.filter((w) => /Vulkan .* did not work/.test(w))).toHaveLength(1);
    // A later plan in the same run stays on the processor.
    await h.pip.apply(vulkan(), MODELS);
    expect(h.spawns.filter((spawn) => spawn.args.includes('--flash-attn'))).toHaveLength(1);
  });

  test.each([
    ['no Vulkan device', ['[lqe WRN] no GPU backend available; running on CPU', '[lqe INF] model: placement 2400.0 MiB CPU-mapped'], /found no Vulkan device/],
    ['the model left on the processor', ['[lqe INF] model: placement 2400.0 MiB CPU-mapped'], /placed the model on the processor/]
  ])('%s in the startup log: one processor retry, and the Vulkan address is never handed on', async (_label, lines, why) => {
    const h = vharness();
    await h.pip.apply(vulkan(), MODELS);
    print(h, lines);
    h.serveFromSettings();
    await settle();
    await settle(DEFAULTS.minBackoffMs);
    expect(h.warnings.join('\n')).toMatch(why);
    expect(chatSpawns(h)).toHaveLength(2);
    expect(h.spawns[1].args).toContain('--repack');
    expect(h.files[CHAT]).toMatchObject({ gpu_layers: 0 });
    // Only the processor server ever answered, so it is the one address handed on.
    expect(h.infos.filter((line) => /chat server is ready/.test(line))).toHaveLength(1);
    expect(h.addresses).toHaveLength(1);
    expect(chatSpawns(h)).toHaveLength(2);
  });

  test('a start timeout on Vulkan also falls back once', async () => {
    const h = vharness();
    await h.pip.apply(vulkan(), MODELS);
    await settle(DEFAULTS.startTimeoutMs);
    await settle(DEFAULTS.minBackoffMs);
    expect(chatSpawns(h)).toHaveLength(2);
    expect(h.spawns[1].args).toContain('--repack');
    expect(h.warnings.join('\n')).toMatch(/start timeout before answering/);
  });

  test('a plan sized for the processor (nothing fit on the chip) starts on the processor', async () => {
    const h = vharness();
    await h.pip.apply(vulkan({ computerBackend: 'cpu' }), MODELS);
    expect(h.spawns[0].args).toContain('--repack');
    expect(h.files[CHAT]).toMatchObject({ gpu_layers: 0 });
  });

  test('Windows: the processor retry keeps the bundled Vulkan loader start order (lqe.exe still imports vulkan-1.dll)', async () => {
    // A computer with no Vulkan loader of its own: lqe.exe starts only with the bundled one on PATH.
    const runVersion = (_file, env) => (env ? { status: 0 } : { status: 0xC0000135, stderr: '' });
    const WIN_BINARY = path.join('C:', 'LANA', 'resources', 'pip', 'lqe.exe');
    const h = harness({ accepts: NEW, platform: 'win32', binary: WIN_BINARY, env: { Path: 'C:\\Windows\\System32' }, runVersion });
    await h.pip.apply(vulkan({ platform: 'win32' }), MODELS);
    h.children[0].exitCode = 1;
    h.children[0].emit('exit', 1, null);
    await settle(DEFAULTS.minBackoffMs * 4);
    expect(h.spawns).toHaveLength(2);
    const fallbackPath = `${path.join(path.dirname(WIN_BINARY), 'vulkan-fallback')};C:\\Windows\\System32`;
    expect(h.spawnOptions.map((options) => options.env && options.env.Path)).toEqual([fallbackPath, fallbackPath]);
    expect(h.spawns[1].args).toContain('--repack');
  });
});

describe('where Pip is', () => {
  const exists = (...present) => (file) => present.includes(file);
  test('a developer build from LANA_PIP_BINARY; the installed app from its resources; otherwise none', () => {
    expect(resolvePipBinary({ env: { LANA_PIP_BINARY: '/src/lqe' }, fileExists: exists('/src/lqe') })).toBe('/src/lqe');
    expect(resolvePipBinary({ env: { LANA_PIP_BINARY: '/src/missing' }, fileExists: exists() })).toBeNull();
    expect(resolvePipBinary({ isPackaged: true, resourcesPath: '/app/res', platform: 'darwin', fileExists: exists(path.join('/app/res', 'pip', 'lqe')) })).toBe(path.join('/app/res', 'pip', 'lqe'));
    expect(resolvePipBinary({ isPackaged: true, resourcesPath: 'C:\\app', platform: 'win32', fileExists: exists(path.join('C:\\app', 'pip', 'lqe.exe')) })).toBe(path.join('C:\\app', 'pip', 'lqe.exe'));
    expect(resolvePipBinary({ isPackaged: false, resourcesPath: '/app/res', fileExists: () => true })).toBeNull();
  });
});

describe('running the servers', () => {
  test('starts chat and embedding with their settings files; addresses go out once both answer', async () => {
    const h = harness();
    await h.pip.apply(result(), MODELS);
    expect(h.spawns.map((s) => s.args)).toEqual([
      ['serve', '--config', path.join('/user', 'pip', 'chat.json')],
      ['serve', '--config', path.join('/user', 'pip', 'embedding.json')]
    ]);
    expect(h.spawns[0].command).toBe(BINARY);
    expect(h.files[path.join('/user', 'pip', 'chat.json')]).toMatchObject({ model: path.join(MODELS, 'Qwen3.5-4B-Q4_K_M.gguf'), mmproj: path.join(MODELS, 'mmproj-Qwen3.5-4B-BF16.gguf'), port: 8081, ctx: 32768 });
    expect(h.files[path.join('/user', 'pip', 'embedding.json')]).toMatchObject({ port: 8082, role: 'embed' });

    // Only embedding answers: no addresses yet.
    h.serving[8082] = 'nomic-embed-text-v1.5.f16.gguf';
    await settle();
    expect(h.addresses).toEqual([]);
    h.serving[8081] = 'Qwen3.5-4B-Q4_K_M.gguf';
    await settle();
    expect(h.addresses).toEqual([{ chat: 'http://127.0.0.1:8081', embedding: 'http://127.0.0.1:8082', chatModelFile: path.join(MODELS, 'Qwen3.5-4B-Q4_K_M.gguf'), chatSlots: 2 }]);
    expect(h.pip.getState().servers.chat).toMatchObject({ process: 'running', healthy: true });
    expect(h.pip.getState().activeChatId).toBe('qwen4b');
  });

  test('a taken port moves the server to a free one, and that address is the one handed on', async () => {
    const h = harness({ busyPorts: [8081] });
    await h.pip.apply(result(), MODELS);
    h.serveFromSettings();
    await settle();
    expect(h.addresses[0].chat).toBe('http://127.0.0.1:58081');
  });

  test('a server answering with a different model file is not taken as ready', async () => {
    const h = harness();
    await h.pip.apply(result({ embedding: 'cloud' }), MODELS);
    h.serving[8081] = 'Someone-Else.gguf';
    await settle(2000);
    expect(h.addresses).toEqual([]);
    expect(h.pip.getState().servers.chat).toMatchObject({ healthy: false, lastHealthError: 'serving Someone-Else.gguf, expected Qwen3.5-4B-Q4_K_M.gguf' });
    expect(h.pip.getState().activeChatId).toBeNull();
  });

  test('chat in the cloud: only embedding runs and only its address goes out', async () => {
    const h = harness();
    await h.pip.apply(result({ chat: 'cloud' }), MODELS);
    expect(h.spawns).toHaveLength(1);
    h.serveFromSettings();
    await settle();
    expect(h.addresses).toEqual([{ chat: null, embedding: 'http://127.0.0.1:8082', chatModelFile: null, chatSlots: null }]);
  });

  test('no Pip installed: nothing starts', async () => {
    const h = harness({ binary: null });
    const state = await h.pip.apply(result(), MODELS);
    expect(h.spawns).toEqual([]);
    expect(state.installed).toBe(false);
  });

  test('a server that exits is restarted, waiting longer each time, up to 60 seconds', async () => {
    const h = harness();
    await h.pip.apply(result({ embedding: 'cloud' }), MODELS);
    const delays = [];
    for (let i = 0; i < 8; i += 1) {
      const child = h.children[h.children.length - 1];
      child.exitCode = 1;
      child.emit('exit', 1, null);
      const before = h.spawns.length;
      let waited = 0;
      while (h.spawns.length === before) { await jest.advanceTimersByTimeAsync(1000); waited += 1000; }
      delays.push(waited);
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    // Each run's log is closed when its process ends, so restarts do not leave files open.
    expect(h.logs).toHaveLength(9);
    expect(h.logs.slice(0, 8).every((sink) => sink.end.mock.calls.length === 1)).toBe(true);
  });

  test('a running server that stops answering is stopped and started again', async () => {
    const h = harness();
    await h.pip.apply(result({ embedding: 'cloud' }), MODELS);
    h.serveFromSettings();
    await settle();
    h.down.add(8081);
    await settle(DEFAULTS.healthIntervalRunningMs * DEFAULTS.maxHealthFailures);
    expect(h.children[0].signals).toContain('SIGTERM');
    await settle(DEFAULTS.minBackoffMs);
    expect(h.spawns).toHaveLength(2);
  });

  test('a server that never answers is restarted after the start timeout', async () => {
    const h = harness();
    await h.pip.apply(result({ embedding: 'cloud' }), MODELS);
    await settle(DEFAULTS.startTimeoutMs);
    expect(h.children[0].signals).toContain('SIGTERM');
    await settle(DEFAULTS.minBackoffMs);
    expect(h.spawns).toHaveLength(2);
  });

  test('a new chat model restarts only the chat server; the same plan restarts nothing', async () => {
    const h = harness();
    await h.pip.apply(result(), MODELS);
    h.serveFromSettings();
    await settle();
    await h.pip.apply(result(), MODELS);
    expect(h.spawns).toHaveLength(2);

    const bigger = result();
    bigger.plan.chat.id = 'qwen9b';
    bigger.plan.vision.id = null;
    await h.pip.apply(bigger, MODELS);
    expect(h.children[0].signals).toEqual(['SIGTERM']);
    expect(h.children[1].signals).toEqual([]);
    expect(h.spawns).toHaveLength(3);
    expect(h.files[path.join('/user', 'pip', 'chat.json')].model).toBe(path.join(MODELS, 'Qwen3.5-9B-Q4_K_M.gguf'));
  });

  test('stop ends both servers (SIGKILL after the grace period) and says there are no addresses', async () => {
    const h = harness();
    await h.pip.apply(result(), MODELS);
    h.serveFromSettings();
    await settle();
    h.children[0].ignoreSigterm = true;
    const stopping = h.pip.stop();
    await settle(DEFAULTS.stopGraceMs);
    await stopping;
    expect(h.children[0].signals).toEqual(['SIGTERM', 'SIGKILL']);
    expect(h.children[1].signals).toEqual(['SIGTERM']);
    expect(h.addresses[h.addresses.length - 1]).toEqual({ chat: null, embedding: null, chatModelFile: null, chatSlots: null });
    // Nothing restarts after a stop.
    await settle(DEFAULTS.maxBackoffMs);
    expect(h.spawns).toHaveLength(2);
  });
});

test('what the engine is given: the addresses of the servers that answered, and the chat vocabulary', () => {
  expect(engineEndpoints({ chat: 'http://127.0.0.1:8081', embedding: 'http://127.0.0.1:8082', chatModelFile: '/m/chat.gguf' })).toEqual({ LANA_ENGINE_CHAT_URL: 'http://127.0.0.1:8081', LANA_ENGINE_EMBEDDING_URL: 'http://127.0.0.1:8082', LANA_TOKENIZER_GGUF: '/m/chat.gguf', LLM_MODEL: 'chat', LLAMACPP_MAIN_RUNTIME_ID: 'pipcpp-local' });
  // The engine's queue runs as many calls as Pip has chat slots, background work at most one.
  expect(engineEndpoints({ chat: 'http://127.0.0.1:8081', embedding: null, chatModelFile: '/m/chat.gguf', chatSlots: 2 })).toMatchObject({ LLM_QUEUE_CONCURRENCY: '2', LLM_QUEUE_MAX_BACKGROUND_CONCURRENCY: '1' });
  expect(engineEndpoints({ chat: null, embedding: 'http://127.0.0.1:8082', chatSlots: 2 })).not.toHaveProperty('LLM_QUEUE_MAX_BACKGROUND_CONCURRENCY');
  expect(engineEndpoints({ chat: null, embedding: 'http://127.0.0.1:8082' })).toEqual({ LANA_ENGINE_EMBEDDING_URL: 'http://127.0.0.1:8082' });
  expect(engineEndpoints({ chat: null, embedding: null })).toEqual({});
});

// The engine shows a chat answer only when the model and runtime that wrote it are the ones it
// expects (LANA-AI src/shared/llm/runtime-execution-identity.model.js). Pip answers as the model
// file's name, so the engine is told that name and the runtime id; without them every answer was
// withheld ("could not confirm which model wrote this answer").
test('the engine is told the model Pip answers as (the file name) and the runtime id; none without a chat model', () => {
  const out = engineEndpoints({ chat: 'http://127.0.0.1:8081', embedding: null, chatModelFile: '/Users/x/Library/Application Support/LQE/models/Qwen3.8-9B-Q4_K_M.gguf', chatSlots: 1 });
  expect(out).toMatchObject({ LLM_MODEL: 'Qwen3.8-9B-Q4_K_M', LLAMACPP_MAIN_RUNTIME_ID: PIP_RUNTIME_ID });
  expect(PIP_RUNTIME_ID).toMatch(/^\S+$/);
  expect(engineEndpoints({ chat: 'http://127.0.0.1:8081', embedding: null })).not.toHaveProperty('LLM_MODEL');
  expect(engineEndpoints({ chat: null, embedding: 'http://127.0.0.1:8082', chatModelFile: '/m/chat.gguf' })).not.toHaveProperty('LLAMACPP_MAIN_RUNTIME_ID');
});

describe('turning the local AI off (electron-local-ai-switch.js)', () => {
  test('waitIdle answers at once when no server is writing a reply', async () => {
    const h = harness({ health: {} });
    await h.pip.apply(result(), MODELS);
    h.serveFromSettings();
    await settle();
    h.slots[8081] = [{ busy: false }];
    h.slots[8082] = [{ busy: false }];
    await expect(h.pip.waitIdle({ timeoutMs: 5000 })).resolves.toEqual({ idle: true });
  });

  test('waitIdle waits for a reply being written, then answers', async () => {
    const h = harness();
    await h.pip.apply(result(), MODELS);
    h.serveFromSettings();
    await settle();
    h.slots[8081] = [{ busy: true }];
    let done = null;
    h.pip.waitIdle({ timeoutMs: 10000 }).then((value) => { done = value; });
    await jest.advanceTimersByTimeAsync(1500);
    expect(done).toBeNull();
    h.slots[8081] = [{ busy: false }];
    await jest.advanceTimersByTimeAsync(1000);
    expect(done).toEqual({ idle: true });
  });

  test('waitIdle gives up after its time limit, so off is never stuck', async () => {
    const h = harness();
    await h.pip.apply(result(), MODELS);
    h.serveFromSettings();
    await settle();
    h.slots[8081] = [{ busy: true }];
    let done = null;
    h.pip.waitIdle({ timeoutMs: 3000 }).then((value) => { done = value; });
    await jest.advanceTimersByTimeAsync(3500);
    expect(done).toEqual({ idle: false });
  });

  test('after stop, a late Vulkan retry does not start Pip again', async () => {
    const h = harness();
    await h.pip.apply(result(), MODELS);
    const spawned = h.spawns.length;
    await h.pip.stop();
    // A health check that was already running when Pip stopped asks for the processor-only retry.
    h.pip._vulkanFallbackForTests('no device');
    await settle(2000);
    expect(h.spawns.length).toBe(spawned);
    expect(h.pip.getState().servers).toEqual({ chat: null, embedding: null });
  });
});

test('turning off while picking a port cancels the pending spawn', async () => {
  let release;
  const pickPort = jest.fn(() => new Promise(resolve => { release = resolve; }));
  const spawn = jest.fn();
  const pip = createPip({ binary: BINARY, dir: '/unused', pickPort, spawn, fsImpl: { mkdirSync() {} } });
  const applying = pip.apply(result(), MODELS);
  await jest.advanceTimersByTimeAsync(0);
  expect(pickPort).toHaveBeenCalledTimes(1);
  await pip.stop();
  release(12345);
  await applying;
  expect(spawn).not.toHaveBeenCalled();
  expect(pip.addresses()).toMatchObject({ chat: null, embedding: null });
});
