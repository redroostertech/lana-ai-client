const MA = require('../../src/js/shared/matter-assignee.js');

describe('matter assignee: reading what the server sends', () => {
  test('known only when the server sends an assignee field (null counts)', () => {
    expect(MA.known({ matter_id: 'M-1' })).toBe(false);
    expect(MA.known({ assigned_to: null })).toBe(true);
    expect(MA.known({ assigned_to_user_id: null })).toBe(true);
    expect(MA.known(null)).toBe(false);
  });

  test('detail shape: assigned_to { user_id, first_name, last_name, email }', () => {
    expect(MA.assigneeOf({ assigned_to: { user_id: 'u-1', first_name: 'Dana', last_name: 'Lee', email: 'dana@example.test' } }))
      .toEqual({ id: 'u-1', name: 'Dana Lee', email: 'dana@example.test' });
    expect(MA.assigneeOf({ assigned_to: { user_id: 'u-2', email: 'sam@example.test' } }).name).toBe('sam@example.test');
    expect(MA.assigneeOf({ assigned_to: { user_id: 'u-3' } }).name).toBe('Someone at your firm');
  });

  test('list shape: assigned_to_user_id and assigned_to_name', () => {
    expect(MA.assigneeOf({ assigned_to_user_id: 'u-1', assigned_to_name: 'Dana Lee' })).toEqual({ id: 'u-1', name: 'Dana Lee', email: '' });
  });

  test('nobody assigned', () => {
    expect(MA.assigneeOf({ assigned_to: null })).toBe(null);
    expect(MA.assigneeOf({ assigned_to: { user_id: '' } })).toBe(null);
    expect(MA.assigneeOf({ assigned_to_user_id: '' })).toBe(null);
    expect(MA.assigneeOf({})).toBe(null);
  });
});

describe('watchers: shared people besides the assignee', () => {
  const matter = { assigned_to: { user_id: 'u-1', first_name: 'Dana' } };
  const shared = [{ user_id: 'u-1' }, { user_id: 'u-2' }, { id: 'u-3' }];

  test('the assignee is left out; order is kept', () => {
    expect(MA.watchers(matter, shared).map((r) => r.user_id || r.id)).toEqual(['u-2', 'u-3']);
    expect(MA.isAssignee(matter, 'u-1')).toBe(true);
    expect(MA.isAssignee(matter, 'u-2')).toBe(false);
  });

  test('with nobody assigned everyone shared is a watcher', () => {
    expect(MA.watchers({ assigned_to: null }, shared)).toHaveLength(3);
    expect(MA.watchers(matter, null)).toEqual([]);
  });
});

describe('changeBody: only a real change is sent', () => {
  const matter = { assigned_to: { user_id: 'u-1' } };
  test('same person: nothing to send', () => {
    expect(MA.changeBody(matter, 'u-1')).toBe(null);
    expect(MA.changeBody({ assigned_to: null }, '')).toBe(null);
  });
  test('a new person, or nobody', () => {
    expect(MA.changeBody(matter, 'u-2')).toEqual({ assigned_to_user_id: 'u-2' });
    expect(MA.changeBody(matter, '')).toEqual({ assigned_to_user_id: null });
    expect(MA.changeBody({ assigned_to: null }, 'u-2')).toEqual({ assigned_to_user_id: 'u-2' });
  });
});

describe('actions: which buttons sit beside the assignee', () => {
  test('control: nobody assigned shows Assign only, no Remove', () => {
    expect(MA.actions({ assigned_to: null })).toEqual(['assign']);
    expect(MA.actions({ assigned_to_user_id: '' })).toEqual(['assign']);
  });
  test('someone assigned shows Change and Remove', () => {
    expect(MA.actions({ assigned_to: { user_id: 'u-1' } })).toEqual(['change', 'clear']);
    expect(MA.actions({ assigned_to_user_id: 'u-1', assigned_to_name: 'Dana Lee' })).toEqual(['change', 'clear']);
  });
  test('Remove sends assigned_to_user_id: null', () => {
    expect(MA.changeBody({ assigned_to: { user_id: 'u-1' } }, '')).toEqual({ assigned_to_user_id: null });
  });
});

describe('errorText: plain words by code', () => {
  test('known codes, at the top level or nested', () => {
    expect(MA.errorText({ code: 'ASSIGNEE_NOT_IN_ORG' })).toContain('not part of your firm');
    expect(MA.errorText({ data: { error: { code: 'ASSIGNEE_CANNOT_BE_UNSHARED' } } })).toContain('Assign it to someone else first');
    expect(MA.errorText({ code: 'ASSIGNEE_INACTIVE' })).toContain('not active');
    expect(MA.errorText({ data: { error: { code: 'ASSIGNEE_NOT_A_PERSON' } } })).toContain('only be assigned to a person');
    expect(MA.errorText({ code: 'SYNCED_MATTER_ASSIGNEE_NOT_SUPPORTED' })).toContain('connected system');
  });
  test('403 without a code, the server message, then the fallback', () => {
    expect(MA.errorText({ status: 403 })).toContain('not change who it is assigned to');
    expect(MA.errorText({ status: 500, message: 'Server said no' })).toBe('Server said no');
    expect(MA.errorText(null)).toBe('The assignment could not be saved. Try again.');
  });
  test('no emdashes in the words', () => {
    Object.values(MA.ERROR_TEXT).forEach((t) => expect(t).not.toContain('—'));
  });
});
