'use strict';

/**
 * A kept server is written in the child ledger once it answers and taken out when it exits or
 * is stopped, so a later start can stop one a killed session left running
 * (electron-child-ledger.js; 2026-12-03, two docling-serve processes nine days old).
 */

const { EventEmitter } = require('events');
const { createKeptProcess, useChildLedger } = require('../../electron-process-keeper');

function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.stdout = { pipe: jest.fn() };
  child.stderr = { pipe: jest.fn() };
  child.kill = () => { Promise.resolve().then(() => { child.exitCode = 0; child.emit('exit', null, 'SIGTERM'); }); return true; };
  return child;
}

const flush = async () => { for (let i = 0; i < 5; i += 1) { await Promise.resolve(); } };

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); useChildLedger(null); });

test('recorded when it first answers; forgotten when stopped, and when it exits on its own', async () => {
  const ledger = { record: jest.fn(), forget: jest.fn() };
  useChildLedger(ledger);
  const children = [];
  const keeper = createKeptProcess({
    name: 'docling', label: 'docling', spawn: jest.fn(() => { const c = fakeChild(500 + children.length); children.push(c); return c; }),
    timers: { setTimeout, clearTimeout }, now: () => Date.now(), log: { info() {}, warn() {}, error() {} }, openLog: () => null, onChange: () => {}
  });
  keeper.start({ command: '/x/docling-serve', args: [], port: 5001, check: async () => null });
  expect(ledger.record).not.toHaveBeenCalled();
  jest.advanceTimersByTime(600);
  await flush();
  expect(ledger.record).toHaveBeenCalledWith('docling', 500);
  expect(ledger.record).toHaveBeenCalledTimes(1);
  children[0].exitCode = 1; children[0].emit('exit', 1, null);
  expect(ledger.forget).toHaveBeenCalledWith('docling', 500);
  jest.advanceTimersByTime(1100);
  await flush();
  jest.advanceTimersByTime(600);
  await flush();
  expect(ledger.record).toHaveBeenLastCalledWith('docling', 501);
  await keeper.stop();
  expect(ledger.forget).toHaveBeenLastCalledWith('docling', 501);
});

test('without a ledger the keeper runs as before', async () => {
  const keeper = createKeptProcess({
    name: 'editor', label: 'editor', spawn: jest.fn(() => fakeChild(9)),
    timers: { setTimeout, clearTimeout }, now: () => Date.now(), log: { info() {}, warn() {}, error() {} }, openLog: () => null, onChange: () => {}
  });
  keeper.start({ command: '/e', args: [], port: 1, check: async () => null });
  jest.advanceTimersByTime(600);
  await flush();
  expect(keeper.getState().healthy).toBe(true);
  await keeper.stop();
});
