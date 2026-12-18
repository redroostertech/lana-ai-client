/**
 * The one task drawer's data and rules (js/tasks/task-drawer.model.js):
 * what a task shows, which actions it offers, what the create and edit form
 * starts with, the request each save sends, and comment mentions.
 */
require('../../src/js/time-utils.js');
const M = require('../../src/js/tasks/task-drawer.model.js');

const TASK_UUID = '11111111-2222-4333-8444-555555555555';
const USER_UUID = '23732961-1c8b-4594-8a2e-2f57e88b7dc5';
const SECOND_USER_UUID = '2524c078-5af8-447d-a802-00581742576e';

describe('view data', () => {
  const task = {
    id: TASK_UUID,
    title: 'Prepare the closing binder for the Henderson estate, including all signed releases and the final accounting',
    status: 'in_review',
    matter_id: 'MATT-00025',
    item_key: 'M25-4',
    priority: 'high',
    due_date: '2026-12-21T17:00:00.000Z',
    assigned_to_name: 'Dana Ruiz',
    created_by_name: 'Sam Ortiz',
    created_at: '2026-12-01T15:00:00.000Z',
    updated_at: '2026-12-10T15:00:00.000Z',
    description: 'Collect every release.\nLana:int_01M98FNX7WDSTSKE5MECKGS43R',
    metadata: { task_plan: { title: 'Estate closing' } },
  };

  test('the full title, status in words, matter, people and dates', () => {
    const view = M.viewData(task, 'Henderson Estate');
    expect(view.title).toBe(task.title);
    expect(view.title.length).toBeGreaterThan(60);
    expect(view).toMatchObject({
      id: TASK_UUID,
      key: 'M25-4',
      status: 'in_review',
      statusLabel: 'In Review',
      statusColor: 'yellow',
      level: { label: 'Workspace', color: 'blue' },
      planLabel: 'Estate closing',
      matterId: 'MATT-00025',
      matterName: 'Henderson Estate',
      matterLabel: 'Henderson Estate',
      assignee: 'Dana Ruiz',
      priority: 'high',
      dueDate: task.due_date,
      createdBy: 'Sam Ortiz',
      createdAt: task.created_at,
      updatedAt: task.updated_at,
    });
  });

  test('hides the Briefs action marker in the description', () => {
    expect(M.viewData(task).description).toBe('Collect every release.');
  });

  test('a task without a matter is organization-level and unassigned (control)', () => {
    const view = M.viewData({ id: 't', title: 'Renew the firm insurance' }, '');
    expect(view.level).toEqual({ label: 'Org', color: 'green' });
    expect(view.matterLabel).toBe('Organization-level');
    expect(view.assignee).toBe('Unassigned');
    expect(view.statusLabel).toBe('Pending');
  });

  test('"completed" and "done" read as Complete', () => {
    expect(M.statusLabel('completed')).toBe('Complete');
    expect(M.normalizeStatus('done')).toBe('complete');
    expect(M.isComplete({ status: 'completed' })).toBe(true);
  });
});

describe('permission gates', () => {
  test('every task offers Edit, Mark Complete and Delete; a done task offers Reopen instead', () => {
    const open = M.actionItems({ status: 'pending' }).filter((i) => i.value).map((i) => i.value);
    expect(open).toEqual(['edit', 'complete', 'delete']);
    const done = M.actionItems({ status: 'completed' }).filter((i) => i.value).map((i) => i.value);
    expect(done).toEqual(['edit', 'reopen', 'delete']);
  });

  test('only the author edits or deletes a comment', () => {
    expect(M.canManageComment({ author_id: 'u1' }, 'u1')).toBe(true);
    expect(M.canManageComment({ author_id: 'u1' }, 'u2')).toBe(false);
    expect(M.canManageComment({ author_id: '' }, '')).toBe(false);
  });

  test('uploads need a matter', () => {
    expect(M.canUploadDocuments({ matter_id: 'MATT-1' })).toBe(true);
    expect(M.canUploadDocuments({})).toBe(false);
  });

  test('comments and subtasks come from the server only for a server task; never for a connector task', () => {
    expect(M.loadsServerComments({ id: TASK_UUID })).toBe(true);
    expect(M.loadsServerComments({ id: 'task-1' })).toBe(false);
    expect(M.loadsServerSubtasks({ id: TASK_UUID })).toBe(true);
    expect(M.loadsServerSubtasks({ id: TASK_UUID, source: 'connector' })).toBe(false);
  });

  test('"Open in matter" goes to the matter\'s Tasks tab, and only for a task on a matter', () => {
    expect(M.openInMatter({ matter_id: 'MATT-00025' })).toEqual({ page: 'workspace-details.html', params: { id: 'MATT-00025', tab: 'tasks' } });
    expect(M.openInMatter({})).toBeNull();
  });
});

describe('create and edit form', () => {
  test('a new task from the calendar starts on that day, medium priority, unassigned', () => {
    const form = M.formDefaults(null, { dueDate: '2026-12-21' });
    expect(form).toMatchObject({ mode: 'create', title: '', priority: 'medium', dueDate: '2026-12-21', matterId: '', targetType: 'unassigned', assigneeId: '' });
  });

  test('a new task opened from a matter starts on that matter', () => {
    expect(M.formDefaults(null, { matterId: 'MATT-7', matterName: 'Jones Trust' })).toMatchObject({ matterId: 'MATT-7', matterName: 'Jones Trust' });
  });

  test('editing starts from the task, its due day in the local calendar', () => {
    const due = LanaTime.toIsoInstant('2026-12-21T12:00:00');
    const form = M.formDefaults({ id: 'T-1', title: 'Draft deed', priority: 'high', due_date: due, matter_id: 'MATT-7', target_type: 'user', assigned_to_user_id: USER_UUID, assigned_to_name: 'Dana Ruiz', description: 'Notes' }, { matterName: 'Jones Trust' });
    expect(form).toMatchObject({ mode: 'edit', taskId: 'T-1', title: 'Draft deed', priority: 'high', dueDate: '2026-12-21', matterId: 'MATT-7', targetType: 'user', assigneeId: USER_UUID, assigneeLabel: 'Dana Ruiz', description: 'Notes' });
  });

  test('"Assign to" choices follow the matter; a choice that no longer fits falls back to Unassigned', () => {
    expect(M.targetOptions('MATT-1').map((o) => o.value)).toEqual(['unassigned', 'user', 'matter_organization']);
    expect(M.targetOptions('').map((o) => o.value)).toEqual(['unassigned', 'user', 'organization']);
    expect(M.coerceTargetType('organization', 'MATT-1')).toBe('unassigned');
    expect(M.coerceTargetType('user', 'MATT-1')).toBe('user');
  });

  test('a title is required; a user target needs a user', () => {
    expect(M.validateForm({ title: '  ' })).toBe('Title is required');
    expect(M.validateForm({ title: 'Call client', targetType: 'user', assigneeId: '' })).toMatch(/Pick a user/);
    expect(M.validateForm({ title: 'Call client', targetType: 'unassigned' })).toBe('');
  });

  test('create sends the task to its matter, or to _workspace without one; the due day is saved at local noon', () => {
    const withMatter = M.createRequest({ title: ' Call client ', priority: 'high', dueDate: '2026-12-21', matterId: 'MATT-7', targetType: 'user', assigneeId: USER_UUID, description: '' });
    expect(withMatter).toEqual({
      matterId: 'MATT-7',
      payload: { title: 'Call client', description: null, priority: 'high', due_date: LanaTime.toIsoInstant('2026-12-21T12:00:00'), status: 'pending', target_type: 'user', assigned_to_user_id: USER_UUID },
    });
    const firm = M.createRequest({ title: 'Renew insurance', priority: 'medium', dueDate: '', matterId: '', targetType: 'unassigned' });
    expect(firm.matterId).toBe('_workspace');
    expect(firm.payload.due_date).toBeNull();
    expect(firm.payload).not.toHaveProperty('assigned_to_user_id');
  });

  test('edit never sends a status, and clears the assignee unless a user is picked', () => {
    const payload = M.updatePayload({ title: 'Draft deed', priority: 'low', dueDate: '2026-12-22', targetType: 'unassigned', assigneeId: USER_UUID, description: 'x' });
    expect(payload).toEqual({ title: 'Draft deed', description: 'x', priority: 'low', due_date: LanaTime.toIsoInstant('2026-12-22T12:00:00'), assigned_to_user_id: null });
    expect(payload).not.toHaveProperty('status');
  });

  test('completion notes are sent only when one is filled in', () => {
    expect(M.closeoutCommentary({ reason: ' ', went_well: '' })).toBeNull();
    expect(M.closeoutCommentary({ reason: 'Signed', action_items: 'File it' })).toEqual({ reason: 'Signed', went_well: '', could_be_better: '', action_items: 'File it' });
  });
});

describe('comment mentions (SCRUM-235)', () => {
  // The box shows "@Name"; the saved comment carries "@[Name](id)" for each
  // mention the person picked, and only those.
  function pick(store, value, userId, name) {
    const trigger = M.mentionTrigger(value, value.length);
    const start = trigger ? trigger.start : value.length;
    const display = M.mentionDisplay(name);
    const next = value.slice(0, start) + display + ' ';
    M.addDraftMention(store, userId, name, start, next);
    return next;
  }

  test('a picked mention shows the name and saves the id token', () => {
    const store = M.newStore({ id: TASK_UUID });
    let text = pick(store, 'Hey @Mi', USER_UUID, 'Michael Westbrooks');
    text += 'have we finished this up yet?';
    expect(text).toBe('Hey @Michael Westbrooks have we finished this up yet?');
    expect(M.serializeDraft(store, text)).toEqual({
      content: 'Hey @[Michael Westbrooks](' + USER_UUID + ') have we finished this up yet?',
      mentions: [USER_UUID],
    });
  });

  test('the same name typed by hand is not converted', () => {
    const store = M.newStore({ id: TASK_UUID });
    const text = pick(store, 'Plain @Michael Westbrooks then selected @Mi', USER_UUID, 'Michael Westbrooks');
    expect(M.serializeDraft(store, text).content).toBe('Plain @Michael Westbrooks then selected @[Michael Westbrooks](' + USER_UUID + ')');
  });

  test('a mention deleted and typed back by hand is no longer a mention', () => {
    const store = M.newStore({ id: TASK_UUID });
    pick(store, 'Hey @Mi', USER_UUID, 'Michael Westbrooks');
    M.reconcileDraftMentions(store, 'Hey ');
    expect(M.serializeDraft(store, 'Hey @Michael Westbrooks')).toEqual({ content: 'Hey @Michael Westbrooks', mentions: [] });
  });

  test('two people with the same name keep their own ids', () => {
    const store = M.newStore({ id: TASK_UUID });
    let text = pick(store, '@Al', USER_UUID, 'Alex Kim');
    text = pick(store, text + '@Al', SECOND_USER_UUID, 'Alex Kim');
    expect(text).toBe('@Alex Kim @Alex Kim ');
    expect(M.serializeDraft(store, text)).toEqual({
      content: '@[Alex Kim](' + USER_UUID + ') @[Alex Kim](' + SECOND_USER_UUID + ')',
      mentions: [USER_UUID, SECOND_USER_UUID],
    });
  });

  test('an "@" inside a word does not open the picker', () => {
    expect(M.mentionTrigger('mail@firm', 9)).toBeNull();
    expect(M.mentionTrigger('Hi @da', 6)).toEqual({ start: 3, end: 6, filter: 'da' });
  });
});

describe('details from the task', () => {
  test('checklist, subtasks, documents and comments seed from the metadata', () => {
    const store = M.newStore({
      id: 'T-1',
      metadata: JSON.stringify({
        checklist_items: ['Call client', { title: 'File deed', completed: true }],
        subtasks: [{ id: 'S-1', name: 'Verify', status: 'completed', item_key: 'M1-2' }],
        documents: [{ id: 'D-1', filename: 'deed.pdf' }],
        comments: [{ id: 'C-1', content: 'Started', author_name: 'Dana' }],
      }),
    }, { userName: 'You', nowIso: '2026-12-18T00:00:00.000Z' });
    expect(store.checklist.map((i) => [i.title, i.completed])).toEqual([['Call client', false], ['File deed', true]]);
    expect(store.subtasks[0]).toMatchObject({ id: 'S-1', title: 'Verify', status: 'complete', item_key: 'M1-2' });
    expect(store.documents[0]).toMatchObject({ id: 'D-1', name: 'deed.pdf' });
    expect(store.comments[0]).toMatchObject({ id: 'C-1', content: 'Started', author: 'Dana' });
    expect(M.progress(store)).toEqual({ checklistDone: 1, checklistTotal: 2, subtasksDone: 1, subtasksTotal: 1, documents: 1, comments: 1 });
  });

  test('history lists local changes with created and updated, newest first', () => {
    const task = { id: 'T-1', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-05T00:00:00Z', created_by_name: 'Sam' };
    const store = M.newStore(task);
    store.activity.push({ label: 'Added subtask', created_at: '2026-12-10T00:00:00Z' });
    expect(M.activityRows(task, store, 'history').map((r) => r.label)).toEqual(['Added subtask', 'Task updated', 'Task created']);
  });
});
