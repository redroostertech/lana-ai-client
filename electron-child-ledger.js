'use strict';
/**
 * The local servers this app started, written down so a later start can stop the ones that
 * outlived it. Main process. Plain CommonJS; the file, process checks and waits are injected, so
 * it runs under Jest on any computer.
 *
 * A server the keeper (electron-process-keeper.js) starts is recorded with its pid and command
 * line, and forgotten when it exits or is stopped. When the app is quit normally every server is
 * stopped and the ledger ends empty. When the app is killed instead (a crash, a force quit, a dev
 * launcher stopped), its servers keep running under the system and nothing stops them: on
 * 2026-12-03 two docling-serve processes from sessions nine days earlier were still running,
 * 1.8 GB each, and the Mac swapped until the local model ran at half speed.
 *
 * At the next start, reapStale() stops each recorded process that is still running the same
 * command (SIGTERM, then SIGKILL after a grace period). A pid that now runs something else, a
 * process already gone, or a command line that cannot be read is left alone: only what this app
 * started is ever stopped.
 */
const STOP_GRACE_MS = 5000;
const CHECK_EVERY_MS = 250;

function createChildLedger({ file, fs, proc, timers, log }) {
  function read() {
    try {
      const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(entries) ? entries.filter((e) => e && Number.isInteger(e.pid) && typeof e.command === 'string') : [];
    } catch (_error) {
      return [];
    }
  }
  function write(entries) {
    try {
      fs.mkdirSync(require('path').dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(entries));
    } catch (error) {
      log.warn(`[child-ledger] could not write ${file}: ${error.message}`);
    }
  }

  /**
   * Record a running server by its command line as the system reports it (a script started
   * through its interpreter shows the interpreter), so a later start compares like with like.
   * Called once the server answers, when that command line is final.
   */
  function record(role, pid) {
    if (!Number.isInteger(pid)) {return;}
    const command = proc.commandOf(pid);
    if (!command) {return;}
    write([...read().filter((e) => e.pid !== pid), { role: String(role), pid, command: String(command).trim() }]);
  }

  function forget(role, pid) {
    if (!Number.isInteger(pid)) {return;}
    write(read().filter((e) => !(e.pid === pid && e.role === String(role))));
  }

  /** The same program: the recorded command line, as the system reports it now. */
  function sameCommand(pid, command) {
    const now = proc.commandOf(pid);
    return typeof now === 'string' && now.trim() !== '' && now.trim() === command.trim();
  }

  async function stop(pid) {
    try { proc.kill(pid, 'SIGTERM'); } catch (_error) { return; }
    for (let waited = 0; waited < STOP_GRACE_MS; waited += CHECK_EVERY_MS) {
      if (!proc.isAlive(pid)) {return;}
      await timers.sleep(CHECK_EVERY_MS);
    }
    try { proc.kill(pid, 'SIGKILL'); } catch (_error) { /* already gone */ }
  }

  /** Stop the recorded servers a killed earlier session left running; the ledger starts empty. */
  async function reapStale() {
    const stopped = [];
    for (const entry of read()) {
      if (!proc.isAlive(entry.pid) || !sameCommand(entry.pid, entry.command)) {continue;}
      log.info(`[child-ledger] stopping the ${entry.role} server an earlier session left running (pid ${entry.pid})`);
      await stop(entry.pid);
      stopped.push({ role: entry.role, pid: entry.pid });
    }
    write([]);
    return stopped;
  }

  return { record, forget, reapStale };
}

/** The real process checks: signal 0 for alive; the command line from ps, or PowerShell on Windows. */
function systemProcesses({ spawnSync, platform = process.platform, kill = process.kill.bind(process) }) {
  return {
    isAlive: (pid) => { try { kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } },
    commandOf: (pid) => {
      try {
        const result = platform === 'win32'
          ? spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
          : spawnSync('ps', ['-o', 'command=', '-p', String(Number(pid))], { encoding: 'utf8', timeout: 5000 });
        return result.status === 0 ? String(result.stdout || '').trim() : null;
      } catch (_error) {
        return null;
      }
    },
    kill: (pid, signal) => kill(pid, signal)
  };
}

module.exports = { createChildLedger, systemProcesses, STOP_GRACE_MS };
