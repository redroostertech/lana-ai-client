/**
 * The task panel's in-place fields (js/tasks/task-fields.model.js): which
 * rows show, what a saved value sends (one field per PATCH), the labels rules
 * the server also enforces, history lines and "ago" times.
 */
require('../../src/js/time-utils.js');
const F = require('../../src/js/tasks/task-fields.model.js');

const TASK = {
  id: 'T-1',
  title: 'Draft the deed',
  description: 'Use the county form.',
  status: 'in_progress',
  priority: 'medium',
  assigned_to_user_id: 'U-1',
  assigned_to_name: 'Dana Ruiz',
  due_date: LanaTime.toIsoInstant('2026-12-21T12:00:00'),
  start_date: null,
  labels: ['signing'],
  parent: { id: 'P-1', item_key: 'M7-1', title: 'Close the estate' },
  created_by_name: 'Sam Ortiz'
};

describe('detail rows', () => {
  test('in order, with their input kind; only the reporter is read only', () => {
    const rows = F.detailFields(TASK);
    expect(rows.map((r) => [r.id, r.type, r.editable])).toEqual([
      ['assigned_to_user_id', 'user', true],
      ['priority', 'select', true],
      ['parent_task_id', 'task', true],
      ['due_date', 'date', true],
      ['start_date', 'date', true],
      ['labels', 'labels', true],
      ['reporter', 'readonly', false]
    ]);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId.priority).toMatchObject({ value: 'normal', display: 'Normal' });
    expect(byId.parent_task_id).toMatchObject({ value: 'P-1', display: 'M7-1 Close the estate' });
    expect(byId.due_date.value).toBe('2026-12-21');
    expect(byId.start_date).toMatchObject({ value: '', display: '' });
    expect(byId.labels.value).toEqual(['signing']);
  });

  test('priorities are the four the server stores, Urgent included', () => {
    expect(F.PRIORITY_OPTIONS.map((o) => o.value)).toEqual(['low', 'normal', 'high', 'urgent']);
  });
});

describe('a saved value sends only that field', () => {
  test.each([
    ['title', '  Draft the new deed ', { title: 'Draft the new deed' }],
    ['description', '  ', { description: null }],
    ['priority', 'urgent', { priority: 'urgent' }],
    ['assigned_to_user_id', '', { assigned_to_user_id: null }],
    ['parent_task_id', 'P-2', { parent_task_id: 'P-2' }],
    ['parent_task_id', '', { parent_task_id: null }],
    ['due_date', '', { due_date: null }],
    ['labels', [' Court  date ', 'court date', 'Probate'], { labels: ['Court date', 'Probate'] }]
  ])('%s', (field, value, body) => {
    expect(F.patchFor(field, value, TASK)).toEqual({ body });
  });

  test('a date is saved as local noon, so no zone moves it to another day', () => {
    expect(F.patchFor('start_date', '2026-12-15', TASK)).toEqual({ body: { start_date: LanaTime.toIsoInstant('2026-12-15T12:00:00') } });
    expect(F.dayOf(F.patchFor('start_date', '2026-12-15', TASK).body.start_date)).toBe('2026-12-15');
  });

  test('refused before sending: an empty title, a task as its own parent, too many or too long labels', () => {
    expect(F.patchFor('title', '   ', TASK).problem).toMatch(/needs a title/);
    expect(F.patchFor('parent_task_id', 'T-1', TASK).problem).toMatch(/own parent/);
    expect(F.patchFor('labels', Array.from({ length: 21 }, (_, i) => 'L' + i), TASK).problem).toMatch(/at most 20/);
    expect(F.patchFor('labels', ['x'.repeat(51)], TASK).problem).toMatch(/at most 50/);
    expect(F.patchFor('reporter', 'U-2', TASK).problem).toMatch(/cannot be changed/);
    // Control: the limits themselves are accepted.
    expect(F.patchFor('labels', Array.from({ length: 20 }, (_, i) => 'L' + i), TASK).body.labels).toHaveLength(20);
    expect(F.patchFor('labels', ['x'.repeat(50)], TASK).body.labels).toEqual(['x'.repeat(50)]);
  });

  test('an unchanged value is recognised, so nothing is sent', () => {
    expect(F.unchanged('priority', 'normal', TASK)).toBe(true);
    expect(F.unchanged('priority', 'high', TASK)).toBe(false);
    expect(F.unchanged('labels', [' signing '], TASK)).toBe(true);
    expect(F.unchanged('due_date', '2026-12-21', TASK)).toBe(true);
    expect(F.unchanged('title', 'Draft the deed ', TASK)).toBe(true);
  });
});

describe('history and times', () => {
  test('history lines name the field and both values, newest first', () => {
    const rows = F.historyRows([
      { at: '2026-12-10T10:00:00Z', actor_name: 'Dana Ruiz', action: 'updated', field: 'priority', from: 'normal', to: 'urgent' },
      { at: '2026-12-12T10:00:00Z', actor_name: 'Sam Ortiz', action: 'checklist_added' },
      { at: '2026-12-11T10:00:00Z', actor_name: '', action: 'updated', field: 'labels', from: null, to: ['signing'] }
    ]);
    expect(rows.map((r) => [r.author, r.label])).toEqual([
      ['Sam Ortiz', 'added checklist item'],
      ['System', 'changed Labels from None to signing'],
      ['Dana Ruiz', 'changed Priority from Normal to Urgent']
    ]);
  });

  test('an id is never shown: parent and assignee use the server labels, or name only the field', () => {
    const rows = F.historyRows([
      { at: '2026-12-10T10:00:00Z', actor_name: 'Dana', action: 'updated', field: 'parent_task_id', from: '92c00c17-6cdb-444c-8efe-ad02b195e2c8', to: null },
      { at: '2026-12-09T10:00:00Z', actor_name: 'Dana', action: 'updated', field: 'assigned_to_user_id', from: null, to: 'U-1', from_label: null, to_label: 'Sam Ortiz' },
      { at: '2026-12-08T10:00:00Z', actor_name: 'Dana', action: 'updated', field: 'parent_task_id', from: null, to: 'P-1', from_label: null, to_label: 'M7-1 Close the estate' }
    ]);
    expect(rows.map((r) => r.label)).toEqual([
      'changed Parent',
      'changed Assignee from None to Sam Ortiz',
      'changed Parent from None to M7-1 Close the estate'
    ]);
    expect(rows.map((r) => r.label).join(' ')).not.toMatch(/92c00c17|U-1|P-1/);
  });

  test('checklist and attachment events name the item', () => {
    const rows = F.historyRows([
      { at: '2026-12-10T10:00:02Z', actor_name: 'Dana', action: 'checklist_checked', field: 'checklist', from: null, to: 'Call the bank' },
      { at: '2026-12-10T10:00:01Z', actor_name: 'Dana', action: 'attachment_removed', field: 'attachment', from: 'deed.pdf', to: null },
      { at: '2026-12-10T10:00:00Z', actor_name: 'Dana', action: 'completed' }
    ]);
    expect(rows.map((r) => r.label)).toEqual(['checked checklist item "Call the bank"', 'removed attachment "deed.pdf"', 'completed']);
  });

  test('"ago" times', () => {
    const now = Date.parse('2026-12-19T12:00:00Z');
    expect(F.relativeTime('2026-12-19T11:59:30Z', now)).toBe('just now');
    expect(F.relativeTime('2026-12-19T11:55:00Z', now)).toBe('5 minutes ago');
    expect(F.relativeTime('2026-12-18T12:00:00Z', now)).toBe('1 day ago');
    expect(F.relativeTime('2026-01-19T12:00:00Z', now)).toBe('11 months ago');
    expect(F.relativeTime('', now)).toBe('');
  });

  test('watching: the count and whether I watch', () => {
    expect(F.watchState({ watching: true, watchers: [{ name: 'A' }, { name: 'B' }] })).toEqual({ watching: true, count: 2, names: ['A', 'B'] });
    expect(F.watchState({})).toEqual({ watching: false, count: 0, names: [] });
  });
});
