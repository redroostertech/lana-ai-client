'use strict';

/**
 * Connector account switching (connector-account-change.model.js): a sign-in
 * with a different account than the connection holds, what the person may
 * choose, a disconnect's records, and the archives. The server contract is
 * the Mac Studio's (409 CONNECTOR_ACCOUNT_CHANGED, GET/POST account-change,
 * archives, disconnect with records); these answers are mocked.
 */
const M = require('../../src/js/shared/connector-account-change.model.js');

const NOW = Date.parse('2026-12-18T15:00:00Z');
const opts = { nowMs: NOW, timeZone: 'America/New_York' };

function conflict(details, message) {
  const error = new Error(message || 'This sign-in used a different account.');
  error.status = 409;
  error.code = 'CONNECTOR_ACCOUNT_CHANGED';
  error.data = { error: { code: 'CONNECTOR_ACCOUNT_CHANGED', message: error.message, details } };
  return error;
}

const DETAILS = {
  integration_source_id: 'src-1', account_change_id: 'chg-1',
  current_account_label: 'old@firm.test', new_account_label: 'new@firm.test',
  current_account_known: true, expires_at: '2026-12-18T20:00:00Z'
};

describe('a sign-in with a different account (409)', () => {
  test('reads the pending change from the error, wherever the server put the details', () => {
    expect(M.fromConflict(conflict(DETAILS))).toEqual({
      integrationSourceId: 'src-1', id: 'chg-1', currentLabel: 'old@firm.test', newLabel: 'new@firm.test',
      currentKnown: true, expiresAt: '2026-12-18T20:00:00Z', choices: null, unavailableReason: ''
    });
    const flat = conflict(null);
    flat.data = { code: 'CONNECTOR_ACCOUNT_CHANGED', details: DETAILS };
    expect(M.fromConflict(flat).id).toBe('chg-1');
  });

  test('anything else is not a pending change', () => {
    const other = new Error('nope');
    other.status = 409;
    other.code = 'SYNC_RUNNING';
    expect(M.fromConflict(other)).toBeNull();
    expect(M.fromConflict(null)).toBeNull();
  });

  test('reads the GET answer, and null when nothing is pending', () => {
    expect(M.fromServer(null, 'src-1')).toBeNull();
    const pending = M.fromServer({ id: 'chg-2', new_account_id: 'n', new_account_label: null, current_account_label: 'old@firm.test',
      current_account_known: false, created_at: '2026-12-18T14:00:00Z', expires_at: '2026-12-18T20:00:00Z',
      choices: ['cancel', 'same_account', 'archive', 'replace'], unavailable_reason: null }, 'src-1');
    expect(pending).toMatchObject({ integrationSourceId: 'src-1', id: 'chg-2', newLabel: '', currentKnown: false,
      choices: ['cancel', 'same_account', 'archive', 'replace'], unavailableReason: '' });
  });
});

describe('what the modal shows', () => {
  test('a known account: names both, offers archive and replace, never same_account', () => {
    const view = M.view(Object.assign(M.fromConflict(conflict(DETAILS)), { choices: ['cancel', 'archive', 'replace'] }), opts);
    expect(view.heading).toBe('A different account signed in');
    expect(view.intro).toBe('This connection syncs old@firm.test. You just signed in as new@firm.test.');
    expect(view.options.map((o) => [o.decision, o.label])).toEqual([
      ['archive', "Archive the old account's records and switch"],
      ['replace', "Delete the old account's records and switch"]
    ]);
    expect(view.options[1].variant).toBe('danger');
    expect(view.options[1].confirm).toBe(true);
    expect(view.cancelLabel).toBe('Cancel');
    expect(view.unavailable).toBe('');
  });

  test('an unknown old account: says LANA does not know it, and offers It is the same account', () => {
    const pending = M.fromServer({ id: 'chg-3', new_account_label: 'new@firm.test', current_account_label: null, current_account_known: false,
      expires_at: '2026-12-18T20:00:00Z', choices: ['cancel', 'same_account', 'archive', 'replace'] }, 'src-1');
    const view = M.view(pending, opts);
    expect(view.intro).toBe("You just signed in as new@firm.test. LANA doesn't know which account this connection used before.");
    expect(view.options.map((o) => o.decision)).toEqual(['same_account', 'archive', 'replace']);
    expect(view.options[0].label).toBe("It's the same account");
  });

  test('with no choices from the server yet (straight from the 409), the known/unknown rule picks them', () => {
    expect(M.view(M.fromConflict(conflict(DETAILS)), opts).options.map((o) => o.decision)).toEqual(['archive', 'replace']);
    const unknown = M.fromConflict(conflict(Object.assign({}, DETAILS, { current_account_known: false })));
    expect(M.view(unknown, opts).options.map((o) => o.decision)).toEqual(['same_account', 'archive', 'replace']);
  });

  test('only cancel (matters or files came in): no switch offered, and the reason is shown', () => {
    const pending = M.fromServer({ id: 'chg-4', new_account_label: 'new@firm.test', current_account_label: 'old@firm.test', current_account_known: true,
      expires_at: '2026-12-18T20:00:00Z', choices: ['cancel'], unavailable_reason: 'This connection brought in matters or files, so it cannot switch accounts.' }, 'src-1');
    const view = M.view(pending, opts);
    expect(view.options).toEqual([]);
    expect(view.unavailable).toBe('This connection brought in matters or files, so it cannot switch accounts.');
    expect(view.cancelLabel).toBe('Cancel this sign-in');
  });

  test('an unknown choice from the server is left out, not shown with a made-up label', () => {
    const pending = M.fromServer({ id: 'c', current_account_known: true, choices: ['cancel', 'archive', 'teleport'] }, 's');
    expect(M.view(pending, opts).options.map((o) => o.decision)).toEqual(['archive']);
  });

  test('the deadline in plain words, in the person\'s zone; past it, start over', () => {
    expect(M.expiryText('2026-12-18T20:00:00Z', opts)).toBe('Choose by Fri, Dec 18 at 3:00 PM. After that, sign in again to start over.');
    expect(M.expiryText('2026-12-18T14:00:00Z', opts)).toBe('This choice has expired. Sign in again to start over.');
    expect(M.expiryText(null, opts)).toBe('');
    expect(M.view(M.fromConflict(conflict(DETAILS)), opts).expires).toContain('Choose by');
  });
});

describe('the decision', () => {
  test('replace asks a second time, then sends confirm_delete', () => {
    const pending = M.fromConflict(conflict(DETAILS));
    expect(M.confirmStep('replace', pending)).toEqual({
      heading: "Delete the old account's records?",
      text: "LANA will delete everything this connection brought in from old@firm.test. This can't be undone.",
      confirmLabel: 'Delete and switch'
    });
    expect(M.confirmStep('archive', pending)).toBeNull();
    expect(M.decisionBody(pending, 'replace', true)).toEqual({ account_change_id: 'chg-1', decision: 'replace', confirm_delete: true });
    expect(M.decisionBody(pending, 'archive')).toEqual({ account_change_id: 'chg-1', decision: 'archive' });
    expect(() => M.decisionBody(pending, 'replace', false)).toThrow(/confirm/);
  });

  test('a 409 on the decision: the server\'s own words, and the screen reloads', () => {
    const closed = new Error('This choice was already made.');
    closed.status = 409;
    expect(M.decisionFailure(closed)).toEqual({ reload: true, message: 'This choice was already made.' });
    const broke = new Error('');
    broke.status = 500;
    expect(M.decisionFailure(broke)).toEqual({ reload: false, message: "That didn't work. Try again in a moment." });
  });

  test('what happened, in one sentence for the page', () => {
    expect(M.doneText('same_account')).toBe('Got it. This connection keeps syncing.');
    expect(M.doneText('archive')).toBe("The old account's records are archived. This connection now syncs the new account.");
    expect(M.doneText('replace')).toBe("The old account's records are deleted. This connection now syncs the new account.");
    expect(M.doneText('cancel')).toBe('Nothing changed. This connection keeps the account it had.');
  });
});

describe('disconnect', () => {
  test('three record choices, in the agreed words', () => {
    expect(M.RECORD_CHOICES.map((c) => [c.value, c.label])).toEqual([
      ['keep', 'Keep its records'], ['archive', 'Move its records to an archive'], ['delete', 'Delete its records']
    ]);
  });

  test('delete asks twice; keep and archive go straight through', () => {
    expect(M.disconnectSteps('keep')).toBe(0);
    expect(M.disconnectSteps('archive')).toBe(0);
    expect(M.disconnectSteps('delete')).toBe(2);
    expect(M.disconnectBody('keep')).toEqual({ records: 'keep' });
    expect(M.disconnectBody('delete', 2)).toEqual({ records: 'delete', confirm_delete: true });
    expect(() => M.disconnectBody('delete', 1)).toThrow(/twice/);
    expect(() => M.disconnectBody('shred')).toThrow();
  });

  test('a refusal (409): the server\'s words, and keeping the records is still allowed', () => {
    const busy = new Error('A sync is running. Try again when it finishes.');
    busy.status = 409;
    expect(M.disconnectFailure(busy, 'delete')).toEqual({ message: 'A sync is running. Try again when it finishes.', keepAllowed: true });
    expect(M.disconnectFailure(busy, 'keep')).toEqual({ message: 'A sync is running. Try again when it finishes.', keepAllowed: false });
  });
});

describe('archives', () => {
  test('records are read 100 at a time at most, filtered by type', () => {
    expect(M.recordsQuery({ entityType: 'contact', page: 2 })).toBe('entity_type=contact&page=2&limit=100');
    expect(M.recordsQuery({ page: 0, limit: 500 })).toBe('page=1&limit=100');
  });

  test('an archive row in plain words', () => {
    expect(M.archiveRow({ id: 'a1', account_label: 'old@firm.test', created_at: '2026-12-01T15:00:00Z', record_count: 1234,
      reason: 'account_change' }, opts)).toEqual({ id: 'a1', title: 'old@firm.test', when: 'Archived Tue, Dec 1, 2026', count: '1,234 records' });
    expect(M.archiveRow({ id: 'a2', created_at: '2026-12-01T15:00:00Z', record_count: 1 }, opts).title).toBe('Earlier account');
    expect(M.archiveRow({ id: 'a2', record_count: 1 }, opts).count).toBe('1 record');
  });
});

describe('health', () => {
  test('the pending reason is recognized and stops syncing', () => {
    expect(M.REASON).toBe('account_change_pending');
    expect(M.syncBlockedText()).toBe('Syncing waits until you choose what to do about the account change.');
  });
});
