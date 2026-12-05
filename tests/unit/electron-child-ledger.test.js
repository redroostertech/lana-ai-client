/**
 * Servers the app started and that outlived it (electron-child-ledger.js). 2026-12-03: two
 * docling-serve processes from app sessions nine days earlier were still running under launchd,
 * 1.8 GB each, after the app had been killed rather than quit; the Mac swapped and the local
 * model ran at half speed. Each kept server is recorded when it starts and forgotten when it
 * exits; at the next start a recorded process still running the same command is stopped.
 */
const { createChildLedger } = require('../../electron-child-ledger');

function harness({ alive = {}, commands = {} } = {}) {
  const files = {};
  const killed = [];
  const fsx = {
    readFileSync: (p) => { if (!(p in files)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; } return files[p]; },
    writeFileSync: (p, data) => { files[p] = data; },
    mkdirSync: () => {}
  };
  const proc = {
    isAlive: (pid) => Boolean(alive[pid]),
    commandOf: (pid) => (pid in commands ? commands[pid] : null),
    kill: (pid, signal) => { killed.push([pid, signal]); if (signal === 'SIGKILL') { alive[pid] = false; } }
  };
  const timers = { sleep: async () => {} };
  const ledger = createChildLedger({ file: '/u/child-processes.json', fs: fsx, proc, timers, log: { info() {}, warn() {} } });
  return { ledger, files, killed, alive };
}

test('a started server is recorded and forgotten when it exits', () => {
  const h = harness({ alive: { 101: true }, commands: { 101: '/venv/docling/bin/python /venv/docling/bin/docling-serve --port 51111' } });
  h.ledger.record('docling', 101);
  expect(JSON.parse(h.files['/u/child-processes.json'])).toEqual([{ role: 'docling', pid: 101, command: '/venv/docling/bin/python /venv/docling/bin/docling-serve --port 51111' }]);
  h.ledger.forget('docling', 101);
  expect(JSON.parse(h.files['/u/child-processes.json'])).toEqual([]);
});

test('at start, a recorded server still running the same command is stopped; the ledger is cleared', async () => {
  const h = harness({ alive: { 101: true, 102: true }, commands: { 101: '/venv/docling/bin/python /venv/docling/bin/docling-serve --port 51111', 102: '/pip/lqe serve --config chat.json' } });
  h.files['/u/child-processes.json'] = JSON.stringify([
    { role: 'docling', pid: 101, command: '/venv/docling/bin/python /venv/docling/bin/docling-serve --port 51111' },
    { role: 'chat', pid: 102, command: '/pip/lqe serve --config chat.json' }
  ]);
  const stopped = await h.ledger.reapStale();
  expect(stopped).toEqual([{ role: 'docling', pid: 101 }, { role: 'chat', pid: 102 }]);
  expect(h.killed.filter(([, s]) => s === 'SIGTERM').map(([pid]) => pid)).toEqual([101, 102]);
  expect(JSON.parse(h.files['/u/child-processes.json'])).toEqual([]);
});

test('controls: a pid now running something else, a gone process, and an unreadable command are left alone', async () => {
  const h = harness({ alive: { 101: true, 103: true }, commands: { 101: '/Applications/Safari.app/Contents/MacOS/Safari' } });
  h.files['/u/child-processes.json'] = JSON.stringify([
    { role: 'docling', pid: 101, command: '/venv/docling/bin/python /venv/docling/bin/docling-serve --port 51111' },
    { role: 'redactor', pid: 102, command: '/r/redactor serve' },
    { role: 'editor', pid: 103, command: '/e/editor' }
  ]);
  expect(await h.ledger.reapStale()).toEqual([]);
  expect(h.killed).toEqual([]);
});

test('a missing or damaged ledger file is an empty ledger; a server whose command cannot be read is not recorded', async () => {
  const h = harness();
  expect(await h.ledger.reapStale()).toEqual([]);
  h.files['/u/child-processes.json'] = '{not json';
  expect(await h.ledger.reapStale()).toEqual([]);
  h.ledger.record('editor', 7);
  expect(JSON.parse(h.files['/u/child-processes.json'])).toEqual([]);
});
