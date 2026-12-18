'use strict';

/**
 * Calendar sources (calendar-sources.model.js): the rail's "My calendars" and
 * "Other calendars", stable colors, hiding a source's items, and what is
 * saved in the preferences.
 */
const S = require('../../src/js/calendar/calendar-sources.model.js');

const VIEWER = 'u-me';
const sources = [
  { integration_source_id: 'is-1', connector_id: 'google_calendar', label: 'Google Calendar (me@firm.test)', scope: 'user' },
  { integration_source_id: 'is-2', connector_id: 'microsoft_outlook', label: 'Firm Outlook', scope: 'organization' }
];
const members = [{ user_id: 'u-ann', name: 'Ann Lee', email: 'ann@firm.test' }, { user_id: 'u-bo', email: 'bo@firm.test' }];

describe('build', () => {
  test('My calendars: LANA events, Tasks, own connected calendars; Other: firm calendars, then added coworkers', () => {
    const rail = S.build({ sources, members, coworkers: ['u-bo'] });
    expect(rail.mine.map((e) => [e.key, e.label])).toEqual([
      ['lana', 'LANA events'], ['tasks', 'Tasks'], ['src:is-1', 'Google Calendar (me@firm.test)']
    ]);
    expect(rail.other.map((e) => [e.key, e.label, e.kind])).toEqual([
      ['src:is-2', 'Firm Outlook', 'calendar'], ['user:u-bo', 'bo@firm.test', 'person']
    ]);
  });

  test('every source gets its own color; saved colors are kept and a new source takes a free one', () => {
    const first = S.build({ sources, members, coworkers: [] });
    expect(first.changed).toBe(true);
    expect([first.mine, first.other].flat().map((e) => e.slot)).toEqual([0, 1, 2, 3]);
    // The firm calendar was red before (slot 5): it stays red; Ann takes the first free slot.
    const saved = { lana: 0, tasks: 1, 'src:is-1': 2, 'src:is-2': 5 };
    const next = S.build({ sources, members, coworkers: ['u-ann'], colors: saved });
    expect(next.other.map((e) => e.slot)).toEqual([5, 3]);
    expect(S.build({ sources, members, coworkers: [], colors: next.colors }).changed).toBe(false);
  });

  test('hidden sources are unchecked', () => {
    const rail = S.build({ sources, members, coworkers: [], hidden: ['tasks'] });
    expect(rail.mine.map((e) => e.visible)).toEqual([true, false, true]);
  });

  test('with every slot taken, colors repeat in turn', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ integration_source_id: 'x' + i, label: 'C' + i, scope: 'user' }));
    const slots = S.build({ sources: many }).mine.map((e) => e.slot);
    expect(slots.slice(0, 10)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(slots.every((s) => s >= 0 && s < S.PALETTE)).toBe(true);
  });
});

describe('keyFor, decorate and filter', () => {
  const items = [
    { id: 'a', variant: 'mine', userIds: [VIEWER], source: { kind: 'lana' } },
    { id: 'b', variant: 'mine', userIds: [VIEWER], source: { kind: 'connector', integration_source_id: 'is-1' } },
    { id: 'c', variant: 'coworker', userIds: ['u-ann'], source: { kind: 'lana' } },
    { id: 'd', variant: 'busy', busy: true, userIds: ['u-ann'], source: null },
    { id: 't', kind: 'task', variant: 'mine', userIds: [] },
    { id: 'm', kind: 'task-more', variant: 'mine' }
  ];

  test('each item belongs to one source', () => {
    expect(items.map((i) => S.keyFor(i, VIEWER))).toEqual(['lana', 'src:is-1', 'user:u-ann', 'user:u-ann', 'tasks', 'tasks']);
  });

  test('decorate adds the key and the color slot; filter drops hidden sources', () => {
    const decorated = S.decorate(items, VIEWER, { lana: 0, tasks: 1, 'src:is-1': 4, 'user:u-ann': 7 });
    expect(decorated.map((i) => i.sourceSlot)).toEqual([0, 4, 7, 7, 1, 1]);
    expect(items[0].sourceKey).toBeUndefined(); // the input is not changed
    expect(S.filter(decorated, ['tasks', 'user:u-ann']).map((i) => i.id)).toEqual(['a', 'b']);
    expect(S.filter(decorated, []).length).toBe(6);
  });
});

describe('preferences', () => {
  test('reads only valid colors and hidden keys', () => {
    expect(S.fromPreferences({ calendar_sources: { colors: { lana: 2, bad: 99, worse: 'x' }, hidden: ['tasks', 'tasks', 7, ''] } }))
      .toEqual({ colors: { lana: 2 }, hidden: ['tasks'] });
    expect(S.fromPreferences(null)).toEqual({ colors: {}, hidden: [] });
  });

  test('saves the whole group', () => {
    expect(S.toPreferences({ colors: { lana: 0 }, hidden: ['tasks'] })).toEqual({ calendar_sources: { colors: { lana: 0 }, hidden: ['tasks'] } });
  });

  test('setVisible hides and shows a source once', () => {
    const hidden = S.setVisible(['tasks'], 'lana', false);
    expect(hidden).toEqual(['tasks', 'lana']);
    expect(S.setVisible(hidden, 'tasks', true)).toEqual(['lana']);
    expect(S.setVisible(['lana'], 'lana', false)).toEqual(['lana']);
  });
});
