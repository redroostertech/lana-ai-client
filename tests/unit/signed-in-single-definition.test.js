'use strict';

// Signed in is the backend's one rule (LANA-AI connector-health.model), sent as
// signed_in. On 2026-12-21 the connect wizard, the connector page, the
// connectors list and the automation pages each kept their own list of
// statuses, and a Google Drive row with no sign-in stored read connected. This
// scan refuses a list of sign-in statuses in src, and 'active' as a
// connection status at all (backend migration 20270414 rewrote it).

const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '../../src');
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist']);

// Two or more sign-in statuses side by side.
const STATUS = "'(?:connected|configured|active)'";
const STATUS_LIST = new RegExp(`${STATUS}\\s*,\\s*${STATUS}`);
// 'active' as a connection status: an auth status compared with it, or 'active'
// read beside 'connected' on one line. Workflows, agent steps and matters keep
// their own 'active', which this leaves alone.
const ACTIVE_STATUS = /(?:auth_status|authStatus)[^\n]{0,40}'active'|'connected'[^\n]*'active'|'active'[^\n]*'connected'/;

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {return SKIP_DIRS.has(entry.name) ? [] : sourceFiles(full);}
    return /\.(js|html)$/.test(entry.name) ? [full] : [];
  });
}

function hits(pattern) {
  const found = [];
  for (const file of sourceFiles(SRC)) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (pattern.test(line)) {found.push(`${path.relative(SRC, file)}:${index + 1}`);}
    });
  }
  return found;
}

describe('one definition of signed in (the backend signed_in)', () => {
  test('the scan reads the source tree', () => {
    expect(sourceFiles(SRC).length).toBeGreaterThan(100);
  });

  test('no list of sign-in statuses in src', () => {
    expect(hits(STATUS_LIST)).toEqual([]);
  });

  test("'active' is no connection status", () => {
    expect(hits(ACTIVE_STATUS)).toEqual([]);
  });

  test('control: the patterns catch what they are for', () => {
    expect(STATUS_LIST.test("var AUTHORIZED_STATUSES = ['connected', 'active'];")).toBe(true);
    expect(STATUS_LIST.test("new Set(['connected', 'installed'])")).toBe(false);
    expect(ACTIVE_STATUS.test("return authStatus === 'connected' || authStatus === 'active';")).toBe(true);
    expect(ACTIVE_STATUS.test("if (nc.status === 'connected' || nc.status === 'active') {")).toBe(true);
    expect(ACTIVE_STATUS.test("if (row.status === 'active') {")).toBe(false);
  });
});
