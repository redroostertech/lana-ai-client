'use strict';

/**
 * A local server process the client keeps running (Pip's servers, the redactor). Main process.
 *
 * Start it with a command and a health check. It counts as ready once the check passes, is
 * restarted after an exit, after three failed checks in a row, or when it does not pass within
 * the start timeout, waiting 1 second, then 2, 4 and so on up to 60. The restart count goes back
 * to 0 after a minute of good health. Stop sends SIGTERM, and SIGKILL after a grace period.
 *
 * Optional limits (Docling sets them): an exit code in notReadyExitCodes means the server is not
 * installed or not ready, so it stops as 'not_ready' with no restarts; more than maxRestarts
 * restarts within restartWindowMs stop it as 'failed' (failure 'too_many_restarts'). Either
 * way it stays stopped until retry().
 *
 * Spawn and timers are injected, so it runs under Jest without Electron.
 */

const LOOPBACK_HOST = '127.0.0.1';
/**
 * The child ledger (electron-child-ledger.js) every kept server is written in once it answers
 * and taken out of when it exits or is stopped, so a later start can stop one a killed session
 * left running. Set once by the main process; none in tests unless a test sets one.
 */
let childLedger = null;
function useChildLedger(ledger) { childLedger = ledger || null; }
function ledgerCall(method, role, pid) {
  if (!childLedger || !Number.isInteger(pid)) {return;}
  try { childLedger[method](role, pid); } catch (_error) { /* the ledger never stops a server */ }
}

const DEFAULTS = Object.freeze({
  minBackoffMs: 1000,
  maxBackoffMs: 60000,
  stableResetMs: 60000,
  // A big model read from a cold disk takes a while before /health answers.
  startTimeoutMs: 180000,
  healthIntervalStartingMs: 500,
  healthIntervalRunningMs: 5000,
  healthTimeoutMs: 3000,
  maxHealthFailures: 3,
  stopGraceMs: 5000,
  notReadyExitCodes: Object.freeze([]),
  maxRestarts: Infinity,
  restartWindowMs: 10 * 60 * 1000
});

/**
 * One local server process, kept running.
 *
 * @param {Object} deps
 * @param {string} deps.name - what it is in logs and state ("chat", "embedding", "redactor")
 * @param {string} deps.label - log prefix ("pip", "redactor")
 * @param {Function} deps.spawn
 * @param {Object} deps.timers - { setTimeout, clearTimeout }
 * @param {Function} deps.now
 * @param {Object} deps.log
 * @param {Function} deps.openLog - (name) => a writable stream for its output, or null
 * @param {Function} deps.onChange - (state) => void
 * @param {Object} [deps.options] - overrides for DEFAULTS
 * @returns {{ start(spec): void, stop(): Promise<void>, getState(): Object }}
 */
function createKeptProcess({ name, label, spawn, timers, now, log, openLog, onChange, options }) {
  const role = name;
  const opts = { ...DEFAULTS, ...options };
  const state = { role, process: 'stopped', port: null, url: null, pid: null, healthy: false, answeredOnce: false, restarts: 0, lastExit: null, lastHealthError: null, failure: null };
  let restartTimes = [];
  let spec = null;
  let child = null;
  let generation = 0;
  let healthFailures = 0;
  let recordedPid = null;
  const timer = { health: null, restart: null, start: null, stable: null };

  const emit = () => { try { onChange({ ...state }); } catch (_error) { /* listener errors are not ours */ } };
  const clear = (name) => { if (timer[name]) {timers.clearTimeout(timer[name]);} timer[name] = null; };
  const clearAll = () => { for (const name of Object.keys(timer)) {clear(name);} };

  function kill(target) {
    if (!target || (target.exitCode !== null && target.exitCode !== undefined)) {return Promise.resolve();}
    return new Promise((resolve) => {
      let done = false;
      let grace = null;
      const finish = () => { if (!done) { done = true; if (grace) {timers.clearTimeout(grace);} resolve(); } };
      target.once('exit', finish);
      try { target.kill('SIGTERM'); } catch (_error) { finish(); return; }
      grace = timers.setTimeout(() => {
        try { target.kill('SIGKILL'); } catch (_error) { /* already gone */ }
        finish();
      }, opts.stopGraceMs);
    });
  }

  function scheduleHealth(gen, delay) {
    clear('health');
    timer.health = timers.setTimeout(() => { checkHealth(gen); }, delay);
  }

  async function checkHealth(gen) {
    timer.health = null;
    if (gen !== generation) {return;}
    let problem = null;
    try {
      problem = await spec.check(state.url, { starting: state.process === 'starting' });
    } catch (error) {
      problem = error.message;
    }
    if (gen !== generation) {return;}
    if (!problem) {
      healthFailures = 0;
      const first = !state.healthy;
      // Each process once, a restarted one too (answeredOnce outlives a restart).
      if (state.pid && state.pid !== recordedPid) { recordedPid = state.pid; ledgerCall('record', role, state.pid); }
      Object.assign(state, { healthy: true, answeredOnce: true, lastHealthError: null });
      if (state.process === 'starting') {
        state.process = 'running';
        clear('start');
        clear('stable');
        timer.stable = timers.setTimeout(() => { state.restarts = 0; emit(); }, opts.stableResetMs);
        log.info(`[${label}] ${role} server is ready on ${state.url}`);
      }
      if (first) {emit();}
      scheduleHealth(gen, opts.healthIntervalRunningMs);
      return;
    }
    healthFailures += 1;
    const wasHealthy = state.healthy;
    Object.assign(state, { healthy: false, lastHealthError: problem });
    if (state.process === 'running' && healthFailures >= opts.maxHealthFailures) {
      log.warn(`[${label}] ${role} server stopped answering (${problem}); restarting`);
      restart(gen, 'unhealthy');
      return;
    }
    if (wasHealthy) {emit();}
    scheduleHealth(gen, state.process === 'starting' ? opts.healthIntervalStartingMs : opts.healthIntervalRunningMs);
  }

  function scheduleRestart(gen) {
    restartTimes = restartTimes.filter((at) => now() - at < opts.restartWindowMs);
    if (restartTimes.length >= opts.maxRestarts) {
      Object.assign(state, { process: 'failed', failure: 'too_many_restarts' });
      log.warn(`[${label}] the ${role} server failed ${restartTimes.length + 1} times in a row; stopped until it is retried`);
      emit();
      return;
    }
    restartTimes.push(now());
    state.restarts += 1;
    const delay = Math.min(opts.maxBackoffMs, opts.minBackoffMs * 2 ** (state.restarts - 1));
    state.process = 'restarting';
    emit();
    log.warn(`[${label}] restarting the ${role} server in ${delay} ms (restart ${state.restarts})`);
    clear('restart');
    timer.restart = timers.setTimeout(() => {
      timer.restart = null;
      if (gen === generation) {launch(gen);}
    }, delay);
  }

  function restart(gen, why) {
    const target = child;
    child = null;
    clear('health');
    clear('start');
    clear('stable');
    Object.assign(state, { healthy: false, pid: null, lastExit: { reason: why, at: new Date(now()).toISOString() } });
    kill(target).then(() => { if (gen === generation) {scheduleRestart(gen);} });
  }

  function launch(gen) {
    Object.assign(state, { process: 'starting', healthy: false });
    healthFailures = 0;
    let spawned;
    try {
      spawned = spawn(spec.command, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      log.error(`[${label}] could not start the ${role} server: ${error.message}`);
      state.lastExit = { reason: 'spawn_failed', message: error.message, at: new Date(now()).toISOString() };
      scheduleRestart(gen);
      return;
    }
    child = spawned;
    state.pid = spawned.pid || null;
    log.info(`[${label}] ${role} server started (pid ${state.pid}) on ${state.url}`);
    const sink = openLog(role);
    if (sink) {
      if (spawned.stdout) {spawned.stdout.pipe(sink, { end: false });}
      if (spawned.stderr) {spawned.stderr.pipe(sink, { end: false });}
    }
    spawned.on('error', (error) => log.error(`[${label}] ${role} server process error: ${error.message}`));
    spawned.on('exit', (code, signal) => {
      if (sink) {sink.end();}
      ledgerCall('forget', role, spawned.pid);
      if (recordedPid === spawned.pid) {recordedPid = null;}
      if (child !== spawned) {return;} // stopped or replaced on purpose
      child = null;
      clear('health');
      clear('start');
      clear('stable');
      Object.assign(state, { pid: null, healthy: false, lastExit: { reason: 'exited', code, signal, at: new Date(now()).toISOString() } });
      log.warn(`[${label}] ${role} server exited (code ${code}, signal ${signal})`);
      if (gen === generation && opts.notReadyExitCodes.includes(code)) {
        // Not installed or not ready yet (for docling-serve, uvicorn's startup failure): no restarts.
        Object.assign(state, { process: 'not_ready', failure: 'not_ready' });
        log.warn(`[${label}] the ${role} server is not ready (exit code ${code}); not restarting`);
        emit();
        return;
      }
      if (gen === generation) {scheduleRestart(gen);}
    });
    timer.start = timers.setTimeout(() => {
      timer.start = null;
      if (gen === generation && child === spawned && state.process === 'starting') {
        log.warn(`[${label}] ${role} server did not answer in ${opts.startTimeoutMs} ms; restarting`);
        restart(gen, 'start_timeout');
      }
    }, opts.startTimeoutMs);
    emit();
    scheduleHealth(gen, opts.healthIntervalStartingMs);
  }

  /**
   * Run it: { command, args, cwd?, env?, port, check }. `check(url, { starting })` answers null
   * when the server is fine, or a short reason when it is not.
   */
  function start(next) {
    generation += 1;
    spec = next;
    Object.assign(state, { port: next.port, url: `http://${LOOPBACK_HOST}:${next.port}`, restarts: 0, lastExit: null, answeredOnce: false, failure: null });
    restartTimes = [];
    launch(generation);
  }

  /**
   * Start again after 'failed' or 'not_ready' (Settings' Try again). Only the stopped state is
   * cleared: the recent restarts still count, so a server that keeps failing stops again at once.
   */
  function retry() {
    if (!spec || child || (state.process !== 'failed' && state.process !== 'not_ready')) {return;}
    generation += 1;
    clearAll();
    state.failure = null;
    launch(generation);
  }

  async function stop() {
    generation += 1;
    clearAll();
    const target = child;
    child = null;
    await kill(target);
    Object.assign(state, { process: 'stopped', pid: null, healthy: false, port: null, url: null, answeredOnce: false, failure: null });
    emit();
  }

  return { start, stop, retry, getState: () => ({ ...state }) };
}

module.exports = { createKeptProcess, useChildLedger, DEFAULTS };
