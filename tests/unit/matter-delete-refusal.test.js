'use strict';

// Matter delete refused for billing records (backend code
// MATTER_HAS_BILLING_RECORDS): src/js/shared/matter-delete-refusal.js plus the
// page wiring in workspace.js, workspace-details.js and drive.js. Payloads are
// shaped like the backend contract.

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const R = require(path.join(SRC, 'js/shared/matter-delete-refusal.js'));

const MATTER = '11111111-2222-4333-8444-555555555555';
const MESSAGE = "This matter has billing records, so it can't be deleted. You can archive it instead.";
const TRASH_MESSAGE = "This matter has billing records, so it can't be deleted. It can stay in the trash, or be restored and archived.";

function refusalError(message, details) {
  const data = { error: { message, code: 'MATTER_HAS_BILLING_RECORDS', details } };
  return Object.assign(new Error(message), { status: 409, data, code: 'MATTER_HAS_BILLING_RECORDS' });
}

const DETAILS = {
  counts: { time_entries: 3, invoices: 1, trust_entries: 1 },
  archive: { method: 'POST', path: `/api/v1/matters/${MATTER}/archive` }
};

function fakeLex(answer) {
  const calls = { confirm: [], alert: [], toastError: [] };
  global.Lex = {
    Modal: {
      confirmAsync: jest.fn(async (title, body, opts) => { calls.confirm.push({ title, body, opts }); return answer; }),
      alertAsync: jest.fn(async (title, body, opts) => { calls.alert.push({ title, body, opts }); })
    },
    Toast: { error: jest.fn((m) => calls.toastError.push(m)), success: jest.fn() }
  };
  return calls;
}

afterEach(() => { delete global.Lex; });

describe('counts in plain words', () => {
  test('pluralizes from the kind name', () => {
    expect(R.formatCounts({ time_entries: 3, invoices: 1 })).toBe('3 time entries, 1 invoice');
    expect(R.formatCounts({ trust_entries: 1, expenses: 1, budgets: 2 })).toBe('1 trust entry, 1 expense, 2 budgets');
  });
  test('no counts gives no text', () => {
    expect(R.formatCounts(undefined)).toBe('');
  });
});

describe('409 refusal on a single delete', () => {
  test('shows the backend message, counts and Archive instead, which calls the archive path', async () => {
    const calls = fakeLex(true);
    const api = { request: jest.fn(async () => ({ success: true })) };
    const onArchived = jest.fn();

    await R.show(refusalError(MESSAGE, DETAILS), { api, onArchived });

    expect(calls.confirm).toHaveLength(1);
    const { body, opts } = calls.confirm[0];
    expect(body).toContain('archive it instead.');
    expect(body).toContain('3 time entries, 1 invoice, 1 trust entry');
    expect(opts.confirmText).toBe('Archive instead');
    expect(api.request).toHaveBeenCalledWith('POST', `/api/v1/matters/${MATTER}/archive`, {});
    expect(onArchived).toHaveBeenCalledTimes(1);
  });

  test('closing without archiving calls nothing', async () => {
    fakeLex(false);
    const api = { request: jest.fn() };
    const onArchived = jest.fn();
    await R.show(refusalError(MESSAGE, DETAILS), { api, onArchived });
    expect(api.request).not.toHaveBeenCalled();
    expect(onArchived).not.toHaveBeenCalled();
  });

  test('a failed archive shows its error and skips the refresh', async () => {
    const calls = fakeLex(true);
    const api = { request: jest.fn(async () => { throw new Error('Archive failed here'); }) };
    const onArchived = jest.fn();
    await R.show(refusalError(MESSAGE, DETAILS), { api, onArchived });
    expect(calls.toastError).toEqual(['Archive failed here']);
    expect(onArchived).not.toHaveBeenCalled();
  });

  test('the message is escaped', async () => {
    const calls = fakeLex(false);
    await R.show(refusalError('<b>kept</b>', DETAILS), { api: { request: jest.fn() } });
    expect(calls.confirm[0].body).toContain('&lt;b&gt;kept&lt;/b&gt;');
  });

  test('control: other delete errors are not refusals', async () => {
    const calls = fakeLex(true);
    const other = Object.assign(new Error('Forbidden'), { status: 403, code: 'FORBIDDEN' });
    expect(R.isRefusal(other)).toBe(false);
    expect(R.isRefusal(new Error('Network error'))).toBe(false);
    expect(await R.show(other, { api: { request: jest.fn() } })).toBe(false);
    expect(calls.confirm).toHaveLength(0);
    expect(calls.alert).toHaveLength(0);
  });
});

describe('trash purge', () => {
  test('shows the message and counts only, no archive button', async () => {
    const calls = fakeLex(true);
    const api = { request: jest.fn() };
    await R.show(refusalError(TRASH_MESSAGE, DETAILS), { api, allowArchive: false });
    expect(calls.confirm).toHaveLength(0);
    expect(calls.alert).toHaveLength(1);
    expect(calls.alert[0].body).toContain('stay in the trash');
    expect(calls.alert[0].body).toContain('3 time entries');
    expect(calls.alert[0].opts.confirmText).not.toBe('Archive instead');
    expect(api.request).not.toHaveBeenCalled();
  });
});

describe('bulk delete', () => {
  const RESULT = {
    soft_deleted: 1,
    hard_deleted: 0,
    errors: [
      { matter_id: MATTER, code: 'MATTER_HAS_BILLING_RECORDS', error: MESSAGE },
      { matter_id: 'other', error: 'Not found' }
    ]
  };

  test('lists the kept matters by name and why', async () => {
    const calls = fakeLex(true);
    expect(R.keptMatters(RESULT)).toEqual([{ matterId: MATTER, message: MESSAGE }]);
    await R.showKept(RESULT, (id) => (id === MATTER ? 'Smith Estate' : null));
    expect(calls.alert).toHaveLength(1);
    expect(calls.alert[0].title).toBe('1 matter kept');
    expect(calls.alert[0].body).toContain('Smith Estate: ');
    expect(calls.alert[0].body).toContain('billing records');
    expect(calls.alert[0].body).not.toContain('Not found');
  });

  test('control: no kept matters shows nothing', async () => {
    const calls = fakeLex(true);
    expect(await R.showKept({ errors: [{ matter_id: 'x', error: 'Not found' }] })).toBe(false);
    expect(calls.alert).toHaveLength(0);
  });
});

describe('page wiring', () => {
  test('every page that deletes a matter loads the module and handles the refusal', () => {
    [
      ['workspaces.html', 'js/workspace.js'],
      ['workspace-details.html', 'js/workspace-details.js'],
      ['drive.html', 'js/drive.js']
    ].forEach(([html, js]) => {
      expect(read(html)).toContain('js/shared/matter-delete-refusal.js');
      const source = read(js);
      expect(source).toMatch(/MatterDeleteRefusal\.isRefusal\(error\)/);
      expect(source).toMatch(/MatterDeleteRefusal\.show\(error, \{ api/);
    });
  });

  test('the router entries for workspace-details and drive load it before the page script', () => {
    const pages = read('js/lex/lex-router.pages.js');
    ['js/workspace-details.js', 'js/drive.js'].forEach((page) => {
      const at = pages.indexOf(`'${page}'`);
      const before = pages.lastIndexOf("'js/shared/matter-delete-refusal.js'", at);
      expect(before).toBeGreaterThan(-1);
      expect(pages.slice(before, at)).not.toMatch(/scripts: \[/);
    });
  });

  test('bulk delete lists the kept matters', () => {
    expect(read('js/workspace.js')).toMatch(/MatterDeleteRefusal\.showKept\(result,/);
  });
});

// A second refusal code: records that must be kept (same envelope).
describe('kept records (MATTER_HAS_KEPT_RECORDS)', () => {
  const KEPT_MESSAGE = "This matter has records that must be kept, so it can't be deleted. You can archive it instead.";
  const KEPT_DETAILS = {
    counts: { agent_definitions: 1, implementation_assurance_changes: 2, matter_asset_command_receipts: 1 },
    archive: { method: 'POST', path: `/api/v1/matters/${MATTER}/archive` }
  };
  function keptError(details) {
    const data = { error: { message: KEPT_MESSAGE, code: 'MATTER_HAS_KEPT_RECORDS', details } };
    return Object.assign(new Error(KEPT_MESSAGE), { status: 409, data, code: 'MATTER_HAS_KEPT_RECORDS' });
  }

  test('kept kinds read as plain words', () => {
    expect(R.formatCounts(KEPT_DETAILS.counts)).toBe('1 agent definition, 2 implementation assurance changes, 1 matter asset command receipt');
  });

  test('shows the message as is, the counts and Archive instead, which calls the archive path', async () => {
    const calls = fakeLex(true);
    const api = { request: jest.fn(async () => ({ success: true })) };
    const onArchived = jest.fn();
    expect(R.isRefusal(keptError(KEPT_DETAILS))).toBe(true);
    await R.show(keptError(KEPT_DETAILS), { api, onArchived });
    expect(calls.confirm).toHaveLength(1);
    expect(calls.confirm[0].body).toContain('records that must be kept');
    expect(calls.confirm[0].body).toContain('1 agent definition, 2 implementation assurance changes, 1 matter asset command receipt');
    expect(calls.confirm[0].opts.confirmText).toBe('Archive instead');
    expect(api.request).toHaveBeenCalledWith('POST', `/api/v1/matters/${MATTER}/archive`, {});
    expect(onArchived).toHaveBeenCalledTimes(1);
  });

  test('control: a listed code without details.archive, or a 409 with another code, is not a refusal', () => {
    expect(R.isRefusal(keptError({ counts: KEPT_DETAILS.counts }))).toBe(false);
    const other = Object.assign(new Error('Conflict'), { status: 409, code: 'SOMETHING_ELSE', data: { error: { code: 'SOMETHING_ELSE', details: KEPT_DETAILS } } });
    expect(R.isRefusal(other)).toBe(false);
  });

  test('bulk errors[] with the kept code list the matter', async () => {
    const calls = fakeLex(true);
    const result = { soft_deleted: 0, hard_deleted: 0, errors: [{ matter_id: MATTER, code: 'MATTER_HAS_KEPT_RECORDS', error: KEPT_MESSAGE }] };
    expect(R.keptMatters(result)).toEqual([{ matterId: MATTER, message: KEPT_MESSAGE }]);
    await R.showKept(result, () => 'Smith Estate');
    expect(calls.alert[0].body).toContain('Smith Estate: ');
    expect(calls.alert[0].body).toContain('records that must be kept');
  });
});
