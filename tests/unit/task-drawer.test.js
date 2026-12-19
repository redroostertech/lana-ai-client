'use strict';

/**
 * The one task drawer (js/tasks/task-drawer.js) in a real DOM with the Lex
 * components it uses and a stubbed api: it shows a task in full in one
 * column, each detail is edited in place and saved with one PATCH, the
 * checklist, attachments and watching are saved on the server, every action
 * sends the same server call My Tasks and the dashboard sent, the create form
 * posts a new task, it leaves the page only through "Open in matter", and the
 * page hears about each change through onChanged.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const TASK_UUID = '11111111-2222-4333-8444-555555555555';
const SUB_UUID = 'aaaaaaaa-0000-4000-8000-000000000001';
const COMMENT_UUID = 'cccccccc-0000-4000-8000-000000000001';
const USER_UUID = '23732961-1c8b-4594-8a2e-2f57e88b7dc5';

const LONG_TITLE = 'Prepare the closing binder for the Henderson estate, including every signed release, the final accounting and the receipts from each heir';

const SCRIPTS = [
  'js/time-utils.js', 'js/shared/safe-url.js', 'js/lex/lex.core.js', 'js/lex/lex.icons.js', 'js/lex/lex.utils.js', 'js/lex/lex.forms.js',
  'js/lex/lex-nav.js',
  'js/lex/components/foundation/lex-btn.js', 'js/lex/components/foundation/lex-badge.js', 'js/lex/components/foundation/lex-spinner.js',
  'js/lex/components/foundation/lex-drawer.js', 'js/lex/components/foundation/lex-modal.js', 'js/lex/components/foundation/lex-tabs.js',
  'js/lex/components/form/lex-select.js', 'js/lex/components/form/lex-input.js', 'js/lex/components/form/lex-textarea.js',
  'js/lex/components/form/lex-checkbox.js', 'js/lex/components/form/lex-dropdown-btn.js', 'js/lex/components/foundation/lex-progress-bar.js',
  'js/shared/task-priority.js', 'js/tasks/task-fields.model.js', 'js/tasks/task-drawer.model.js', 'js/tasks/task-drawer.js'
];

const opened = [];
afterEach(() => { opened.splice(0).forEach((w) => w.close()); });

const settle = async (w) => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => w.setTimeout(resolve, 0)); };

function serverTask(overrides) {
  return Object.assign({
    id: TASK_UUID,
    title: LONG_TITLE,
    status: 'pending',
    priority: 'high',
    matter_id: 'MATT-00025',
    matter_name: 'Henderson Estate',
    due_date: '2026-12-21T17:00:00.000Z',
    assigned_to_name: 'Dana Ruiz',
    created_by_name: 'Sam Ortiz',
    created_at: '2026-12-01T15:00:00.000Z',
    updated_at: '2026-12-10T15:00:00.000Z',
    description: 'Collect every release before the hearing.',
    metadata: {
      checklist_items: [{ id: 'C-1', title: 'Call the bank' }],
      documents: [{ id: 'D-1', filename: 'final-accounting.pdf' }]
    }
  }, overrides || {});
}

async function setup(apiOverrides, serverOverrides) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/my-tasks.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
  });
  const w = dom.window;
  opened.push(w);
  const calls = [];
  const record = (name, value) => (...args) => { calls.push([name, ...args]); return Promise.resolve(typeof value === 'function' ? value(...args) : value); };
  w.eval('window.api = {};');
  Object.assign(w.api, {
    get: record('get', (url) => (url.startsWith('/api/v1/tasks/' + TASK_UUID) ? { data: serverTask(serverOverrides) } : { data: null })),
    getTaskLabels: record('getTaskLabels', { data: [{ label: 'signing', count: 4 }, { label: 'probate', count: 2 }] }),
    getTaskParentOptions: record('getTaskParentOptions', { data: [{ id: 'P-1', item_key: 'M25-1', title: 'Close the estate', status: 'in_progress', matter_name: 'Henderson Estate' }] }),
    addTaskChecklistItem: record('addTaskChecklistItem', (id, title) => ({ data: { id: 'C-new', title, completed: false } })),
    updateTaskChecklistItem: record('updateTaskChecklistItem', { data: {} }),
    deleteTaskChecklistItem: record('deleteTaskChecklistItem', { data: {} }),
    attachTaskDocument: record('attachTaskDocument', (id, docId) => ({ data: { id: 'A-new', document_id: docId } })),
    removeTaskAttachment: record('removeTaskAttachment', { data: {} }),
    watchTask: record('watchTask', { data: {} }),
    unwatchTask: record('unwatchTask', { data: {} }),
    getTaskHistory: record('getTaskHistory', { data: [{ at: '2026-12-12T15:00:00.000Z', actor_name: 'Dana Ruiz', action: 'updated', field: 'priority', from: 'normal', to: 'high' }] }),
    getResourceComments: record('getResourceComments', { data: { comments: [{ id: COMMENT_UUID, content: 'Bank called back', author_name: 'Dana Ruiz', author_id: 'someone-else', created_at: '2026-12-11T15:00:00.000Z' }] } }),
    listSubtasks: record('listSubtasks', { data: [{ id: SUB_UUID, name: 'Verify the releases', status: 'pending' }] }),
    updateSubtask: record('updateSubtask', { data: {} }),
    updateTask: record('updateTask', (id, body) => ({ data: Object.assign({ id }, body) })),
    completeTask: record('completeTask', { data: {} }),
    deleteTask: record('deleteTask', { data: {} }),
    createTask: record('createTask', { data: { id: 'new-task' } }),
    getMentionableUsers: record('getMentionableUsers', { data: { users: [{ id: USER_UUID, name: 'Michael Westbrooks' }] } }),
    createResourceComment: record('createResourceComment', (type, id, body) => ({ data: { id: 'c-new', content: body.content, author_id: 'me' } }))
  }, apiOverrides || {});
  SCRIPTS.forEach((rel) => w.eval(read(rel)));
  w.Lex.Auth = { user: { id: 'me', name: 'Test User' } };
  w.Lex.Nav.go = jest.fn();
  w.Lex.Toast = { success: jest.fn(), error: jest.fn(), warning: jest.fn() };
  w.Lex.Modal = Object.assign(w.Lex.Modal || {}, { confirmAsync: jest.fn(() => Promise.resolve(true)), confirm: jest.fn() });
  const onChanged = jest.fn();
  const doc = w.document;
  const content = () => doc.getElementById('taskDrawerContent');
  const drawer = () => doc.getElementById('taskDrawer');
  const fire = (el, type, detail) => el.dispatchEvent(new w.CustomEvent(type, { detail, bubbles: true }));
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const action = async (value) => {
    fire(drawer().querySelector('[data-task-actions-menu]'), 'lex-select', { value });
    await settle(w);
  };
  return { w, doc, calls, onChanged, content, drawer, fire, click, action, Drawer: w.LanaTaskDrawer };
}

describe('the task drawer shows a task in full', () => {
  test('one column: title, status bar, description, details, checklist, subtasks, attachments, activity', async () => {
    const t = await setup(null, {
      labels: ['signing'], parent: { id: 'P-1', item_key: 'M25-1', title: 'Close the estate', status: 'in_progress' },
      watchers: [{ user_id: 'me', name: 'Test User' }, { user_id: 'u2', name: 'Dana Ruiz' }], watching: true,
      checklist: [{ id: 'C-1', title: 'Call the bank', completed: false }],
      attachments: [{ id: 'A-1', document_id: 'D-1', name: 'final-accounting.pdf', content_type: 'application/pdf', added_by_name: 'Sam Ortiz', added_at: '2026-12-02T15:00:00.000Z' }]
    });
    t.Drawer.open(serverTask(), { onChanged: t.onChanged });
    await settle(t.w);
    const c = t.content();
    expect(t.drawer().open).toBe(true);
    expect(t.drawer().getAttribute('width')).toBe('xl');
    // The whole title, not cut short.
    expect(c.querySelector('.task-drawer__title').textContent).toBe(LONG_TITLE);
    expect(c.querySelector('[data-task-bar] [data-task-status-select]').getAttribute('value')).toBe('pending');
    expect(c.querySelector('[data-task-watch]').textContent.trim()).toBe('2');
    expect(c.querySelector('[data-task-watch]').getAttribute('aria-pressed')).toBe('true');
    expect(c.textContent).toContain('Collect every release before the hearing.');
    const rows = Object.fromEntries([...c.querySelectorAll('.task-fields .task-field')].map((r) => [r.querySelector('.task-field__label').textContent.trim(), r.querySelector('.task-field__value').textContent.trim()]));
    expect(Object.keys(rows)).toEqual(['Assignee', 'Priority', 'Parent', 'Due date', 'Start date', 'Labels', 'Reporter']);
    expect(rows.Assignee).toContain('Dana Ruiz');
    expect(rows.Parent).toBe('M25-1 Close the estate');
    expect(rows.Labels).toBe('signing');
    expect(rows['Start date']).toBe('None');
    expect(rows.Reporter).toContain('Sam Ortiz');
    // The reporter is shown, not edited.
    expect(c.querySelector('[data-task-field-row="reporter"]')).toBeNull();
    expect(c.querySelector('[data-task-checklist-id="C-1"]').getAttribute('label')).toBe('Call the bank');
    expect(c.textContent).toContain('Verify the releases');
    const attachment = c.querySelector('.task-attachments__name');
    expect(attachment.textContent.trim()).toBe('final-accounting.pdf');
    expect(attachment.getAttribute('href')).toBe('file-viewer.html?id=D-1');
    expect(c.textContent).toContain('Bank called back');
    expect(c.querySelector('.task-detail__stamps').textContent).toMatch(/^Created .+ agoUpdated .+ ago$/);
    // The "..." menu: no Edit, every field edits in place.
    const menu = t.drawer().querySelector('[data-task-actions-menu]');
    expect(JSON.parse(menu.getAttribute('options')).filter((o) => o.value).map((o) => o.label))
      .toEqual(['Stop watching', 'Copy task key', 'Open in workspace', 'Mark complete', 'Delete']);
    expect(t.calls.map((x) => x[0])).toEqual(expect.arrayContaining(['getResourceComments', 'listSubtasks', 'get']));
  });

  test('by id, it fetches the task scoped to its matter; an unknown task says so', async () => {
    const t = await setup();
    expect(t.Drawer.open(TASK_UUID, { matterId: 'MATT-00025' })).toBe(true);
    await settle(t.w);
    expect(t.calls[0]).toEqual(['get', '/api/v1/tasks/' + TASK_UUID + '?matter_id=MATT-00025']);
    expect(t.content().querySelector('.task-drawer__title').textContent).toBe(LONG_TITLE);

    t.Drawer.open('missing-task');
    await settle(t.w);
    expect(t.content().textContent).toContain('This task could not be opened.');
  });

  test('a page provider answers first; with a provider, an unknown id does not open (the page falls back)', async () => {
    const t = await setup();
    t.Drawer.setProvider((id) => (id === 'T-9' ? serverTask({ id: 'T-9', title: 'From the page' }) : null), {});
    expect(t.Drawer.openById('T-9')).toBe(true);
    expect(t.content().querySelector('.task-drawer__title').textContent).toBe('From the page');
    expect(t.Drawer.openById('T-10')).toBe(false);
    // The page's task opens at once; only that task is read again in full.
    expect(t.calls.filter((x) => x[0] === 'get').map((x) => x[1])).toEqual(['/api/v1/tasks/T-9?matter_id=MATT-00025']);
    expect(t.w.LanaTaskDetails).toBe(t.Drawer);
  });
});

describe('actions send the same server calls', () => {
  test('each detail is edited in place and saved with one PATCH of that field only', async () => {
    const t = await setup();
    t.Drawer.open(serverTask(), { onChanged: t.onChanged });
    await settle(t.w);
    const c = t.content;
    const patches = () => t.calls.filter((x) => x[0] === 'updateTask').map((x) => x[2]);

    // Title: click, type, Enter.
    t.click(c().querySelector('[data-task-field-row="title"]'));
    await settle(t.w);
    const title = c().querySelector('[data-task-title-input]');
    expect(title.value).toBe(LONG_TITLE);
    title.value = 'Prepare the closing binder';
    title.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle(t.w);

    // Priority: a list; the pick saves.
    t.click(c().querySelector('[data-task-field-row="priority"]'));
    await settle(t.w);
    t.fire(c().querySelector('[data-task-field-input="priority"]'), 'lex-change', { value: 'urgent' });
    await settle(t.w);

    // Start date: a date input; the pick saves as local noon.
    t.click(c().querySelector('[data-task-field-row="start_date"]'));
    await settle(t.w);
    t.fire(c().querySelector('[data-task-field-input="start_date"]'), 'lex-change', { value: '2026-12-15' });
    await settle(t.w);

    // Assignee: search people, pick one.
    t.click(c().querySelector('[data-task-field-row="assigned_to_user_id"]'));
    await settle(t.w);
    t.click(c().querySelector('[data-task-picker-option="' + USER_UUID + '"]'));
    await settle(t.w);

    // Parent: the server's list for this task.
    t.click(c().querySelector('[data-task-field-row="parent_task_id"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'getTaskParentOptions')).toEqual(['getTaskParentOptions', TASK_UUID, '', false]);
    t.click(c().querySelector('[data-task-picker-option="P-1"]'));
    await settle(t.w);

    // Labels: pick one, create one, then Save sends the list.
    t.click(c().querySelector('[data-task-field-row="labels"]'));
    await settle(t.w);
    t.click(c().querySelector('[data-task-picker-option="signing"]'));
    await settle(t.w);
    const search = c().querySelector('[data-task-picker-search="labels"]');
    search.value = 'Court date';
    search.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle(t.w);
    expect([...c().querySelectorAll('.task-chips--edit .task-chip')].map((e) => e.firstChild.textContent)).toEqual(['signing', 'Court date']);
    t.click(c().querySelector('[data-task-field-save="labels"]'));
    await settle(t.w);

    expect(patches()).toEqual([
      { title: 'Prepare the closing binder' },
      { priority: 'urgent' },
      { start_date: t.w.LanaTime.toIsoInstant('2026-12-15T12:00:00') },
      { assigned_to_user_id: USER_UUID },
      { parent_task_id: 'P-1' },
      { labels: ['signing', 'Court date'] }
    ]);
    expect(t.calls.filter((x) => x[0] === 'updateTask').every((x) => x[1] === TASK_UUID)).toBe(true);
    expect(t.onChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'updated' }));
    // After each save the panel reads the task again (what the server kept).
    expect(t.calls.filter((x) => x[0] === 'get').length).toBeGreaterThanOrEqual(7);
  });

  test('Escape cancels an edit and saves nothing; an unchanged value saves nothing (control)', async () => {
    const t = await setup();
    t.Drawer.open(serverTask());
    await settle(t.w);
    t.click(t.content().querySelector('[data-task-field-row="title"]'));
    await settle(t.w);
    const title = t.content().querySelector('[data-task-title-input]');
    title.value = 'Something else';
    title.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(t.w);
    expect(t.content().querySelector('[data-task-title-input]')).toBeNull();
    t.click(t.content().querySelector('[data-task-field-row="priority"]'));
    await settle(t.w);
    t.fire(t.content().querySelector('[data-task-field-input="priority"]'), 'lex-change', { value: 'high' });
    await settle(t.w);
    expect(t.calls.some((x) => x[0] === 'updateTask')).toBe(false);
  });

  test('the description keeps its draft, marks it unsaved, and saves on Save', async () => {
    const t = await setup();
    t.Drawer.open(serverTask());
    await settle(t.w);
    t.click(t.content().querySelector('[data-task-field-row="description"]'));
    await settle(t.w);
    const box = t.content().querySelector('[data-task-description-input]');
    const mark = t.content().querySelector('[data-task-unsaved]');
    expect(mark.classList.contains('hidden')).toBe(true);
    box.querySelector('textarea').value = 'Collect every release and the receipts.';
    box.querySelector('textarea').dispatchEvent(new t.w.Event('input', { bubbles: true }));
    await settle(t.w);
    expect(t.content().querySelector('[data-task-unsaved]').classList.contains('hidden')).toBe(false);
    // A click elsewhere in the panel does not drop the description.
    t.click(t.content().querySelector('.task-detail__crumbs'));
    await settle(t.w);
    expect(t.content().querySelector('[data-task-description-input]')).not.toBeNull();
    t.click(t.content().querySelector('[data-task-field-save="description"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'updateTask')).toEqual(['updateTask', TASK_UUID, { description: 'Collect every release and the receipts.' }]);
  });

  test('the checklist, attachments and watching are saved on the server', async () => {
    const t = await setup(null, {
      checklist: [{ id: 'C-1', title: 'Call the bank', completed: false }],
      attachments: [{ id: 'A-1', document_id: 'D-1', name: 'final-accounting.pdf' }],
      watchers: [], watching: false
    });
    t.Drawer.open(serverTask());
    await settle(t.w);
    const c = t.content;
    t.fire(c().querySelector('[data-task-checklist-id="C-1"]'), 'lex-change', { value: true });
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'updateTaskChecklistItem')).toEqual(['updateTaskChecklistItem', TASK_UUID, 'C-1', { completed: true }]);

    c().querySelector('[data-task-input="checklist"]').value = 'Order the death certificates';
    t.click(c().querySelector('[data-task-add="checklist"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'addTaskChecklistItem')).toEqual(['addTaskChecklistItem', TASK_UUID, 'Order the death certificates']);
    expect(c().querySelector('[data-task-checklist-id="C-new"]')).not.toBeNull();

    t.click(c().querySelector('[data-task-checklist-delete="C-1"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'deleteTaskChecklistItem')).toEqual(['deleteTaskChecklistItem', TASK_UUID, 'C-1']);

    t.click(c().querySelector('[data-task-attachment-remove="A-1"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'removeTaskAttachment')).toEqual(['removeTaskAttachment', TASK_UUID, 'A-1']);
    expect(c().querySelector('.task-attachments')).toBeNull();

    t.click(c().querySelector('[data-task-watch]'));
    await settle(t.w);
    expect(t.calls.some((x) => x[0] === 'watchTask' && x[1] === TASK_UUID)).toBe(true);
  });

  test('a failed checklist save puts the box back', async () => {
    const t = await setup({ updateTaskChecklistItem: () => Promise.reject(new Error('No access')) }, { checklist: [{ id: 'C-1', title: 'Call the bank', completed: false }] });
    t.Drawer.open(serverTask());
    await settle(t.w);
    t.fire(t.content().querySelector('[data-task-checklist-id="C-1"]'), 'lex-change', { value: true });
    await settle(t.w);
    expect(t.w.Lex.Toast.error).toHaveBeenCalledWith('No access');
    expect(t.content().querySelector('[data-task-checklist-id="C-1"]').hasAttribute('checked')).toBe(false);
  });

  test('History reads the server history and says what changed', async () => {
    const t = await setup();
    t.Drawer.open(serverTask());
    await settle(t.w);
    t.fire(t.content().querySelector('[data-task-activity-select]'), 'lex-change', { value: 'history' });
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'getTaskHistory')).toEqual(['getTaskHistory', TASK_UUID]);
    expect(t.content().querySelector('.my-task-activity-list').textContent).toContain('changed Priority from Normal to High');
    // The comment box is only on the Comments view.
    expect(t.content().querySelector('[data-task-input="comment"]')).toBeNull();
  });

  test('Mark Complete asks for optional notes, then completeTask sends them', async () => {
    const t = await setup();
    t.Drawer.open(serverTask(), { onChanged: t.onChanged });
    await settle(t.w);
    await t.action('complete');
    const modal = t.doc.getElementById('taskCloseoutModal');
    expect(modal.open).toBe(true);
    t.doc.getElementById('taskCloseoutReason').value = 'All releases signed';
    t.click(t.doc.querySelector('[data-task-closeout="save"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'completeTask')).toEqual(['completeTask', TASK_UUID, {
      closeout_commentary: { reason: 'All releases signed', went_well: '', could_be_better: '', action_items: '' }
    }]);
    expect(modal.open).toBeFalsy();
    expect(t.content().querySelector('[data-task-status-select]').getAttribute('value')).toBe('complete');
    expect(t.onChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'completed' }));
  });

  test('Skip completes without notes; the status menu also routes Complete through the notes', async () => {
    const t = await setup();
    t.Drawer.open(serverTask());
    await settle(t.w);
    t.fire(t.content().querySelector('[data-task-status-select]'), 'lex-change', { value: 'complete' });
    await settle(t.w);
    expect(t.calls.some((x) => x[0] === 'completeTask')).toBe(false);
    t.click(t.doc.querySelector('[data-task-closeout="skip"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'completeTask')).toEqual(['completeTask', TASK_UUID, {}]);
  });

  test('another status saves through updateTask', async () => {
    const t = await setup();
    t.Drawer.open(serverTask(), { onChanged: t.onChanged });
    await settle(t.w);
    t.fire(t.content().querySelector('[data-task-status-select]'), 'lex-change', { value: 'in_progress' });
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'updateTask')).toEqual(['updateTask', TASK_UUID, { status: 'in_progress' }]);
    expect(t.onChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'status' }));
  });

  test('a completed task offers Reopen, which sets it back to pending', async () => {
    const t = await setup(null, { status: 'completed' });
    t.Drawer.open(serverTask({ status: 'completed' }), { onChanged: t.onChanged });
    await settle(t.w);
    const labels = JSON.parse(t.drawer().querySelector('[data-task-actions-menu]').getAttribute('options')).map((o) => o.label);
    expect(labels).toContain('Reopen');
    await t.action('reopen');
    expect(t.calls.find((x) => x[0] === 'updateTask')).toEqual(['updateTask', TASK_UUID, { status: 'pending' }]);
    expect(t.onChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'reopened' }));
  });

  test('Delete confirms first; cancel deletes nothing, confirm deletes and closes', async () => {
    const t = await setup();
    t.Drawer.open(serverTask(), { onChanged: t.onChanged });
    await settle(t.w);
    t.w.Lex.Modal.confirmAsync.mockReturnValueOnce(Promise.resolve(false));
    await t.action('delete');
    expect(t.calls.some((x) => x[0] === 'deleteTask')).toBe(false);
    await t.action('delete');
    expect(t.w.Lex.Modal.confirmAsync).toHaveBeenLastCalledWith('Delete Task', 'Delete this task? This cannot be undone.', expect.objectContaining({ variant: 'danger' }));
    expect(t.calls.find((x) => x[0] === 'deleteTask')).toEqual(['deleteTask', TASK_UUID]);
    expect(t.drawer().open).toBeFalsy();
    expect(t.onChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'deleted' }));
  });

  test('checking off a subtask saves it', async () => {
    const t = await setup();
    t.Drawer.open(serverTask());
    await settle(t.w);
    t.click(t.content().querySelector('[data-task-subtask-toggle="' + SUB_UUID + '"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'updateSubtask')).toEqual(['updateSubtask', SUB_UUID, { status: 'completed' }]);
  });
});

describe('create', () => {
  test('opens the form on the day given; a title is required; Create posts the task and closes', async () => {
    const t = await setup();
    t.Drawer.openCreate({ dueDate: '2026-12-21', onChanged: t.onChanged });
    const field = (name) => t.content().querySelector('[data-task-field="' + name + '"]');
    expect(t.drawer().getAttribute('heading')).toBe('New task');
    expect(field('due_date').value).toBe('2026-12-21');
    expect(t.content().querySelector('[data-task-pick="matter"]')).not.toBeNull();

    t.click(t.content().querySelector('[data-task-form-save]'));
    await settle(t.w);
    expect(t.w.Lex.Toast.error).toHaveBeenCalledWith('Title is required');
    expect(t.calls.some((x) => x[0] === 'createTask')).toBe(false);

    field('title').value = 'Renew the firm insurance';
    t.click(t.content().querySelector('[data-task-form-save]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'createTask')).toEqual(['createTask', '_workspace', {
      title: 'Renew the firm insurance', description: null, priority: 'normal',
      due_date: t.w.LanaTime.toIsoInstant('2026-12-21T12:00:00'), status: 'pending', target_type: 'unassigned'
    }]);
    expect(t.drawer().open).toBeFalsy();
    expect(t.onChanged).toHaveBeenCalledWith(expect.objectContaining({ type: 'created' }));
  });

  test('"Individual User" asks for a user before saving', async () => {
    const t = await setup();
    t.Drawer.openCreate({});
    const target = t.content().querySelector('[data-task-field="target_type"]');
    target.value = 'user';
    t.fire(target, 'lex-change', { value: 'user' });
    expect(t.content().querySelector('[data-task-pick="user"]')).not.toBeNull();
    t.content().querySelector('[data-task-field="title"]').value = 'Call the client';
    t.click(t.content().querySelector('[data-task-form-save]'));
    await settle(t.w);
    expect(t.w.Lex.Toast.error).toHaveBeenCalledWith(expect.stringMatching(/Pick a user/));
    expect(t.calls.some((x) => x[0] === 'createTask')).toBe(false);
  });
});

describe('navigation', () => {
  test('the drawer leaves the page only through "Open in matter"', async () => {
    const t = await setup();
    t.Drawer.open(serverTask());
    await settle(t.w);
    expect(t.w.Lex.Nav.go).not.toHaveBeenCalled();
    t.click(t.content().querySelector('[data-task-open-matter]'));
    expect(t.w.Lex.Nav.go).toHaveBeenCalledWith('workspace-details.html', { params: { id: 'MATT-00025', tab: 'tasks' } });
    expect(t.drawer().open).toBeFalsy();
  });

  test('a task without a matter has no "Open in matter" (control)', async () => {
    const t = await setup(null, { matter_id: null, matter_name: null });
    t.Drawer.open(serverTask({ matter_id: null, matter_name: null }));
    await settle(t.w);
    expect(t.content().querySelector('[data-task-open-matter]')).toBeNull();
  });
});

describe('comments', () => {
  test('a picked @mention is saved with the person\'s id', async () => {
    const t = await setup();
    t.Drawer.open(serverTask());
    await settle(t.w);
    const input = t.content().querySelector('[data-task-input="comment"]');
    const textarea = input.querySelector('textarea');
    textarea.value = 'Hey @Mi';
    textarea.setSelectionRange(7, 7);
    textarea.dispatchEvent(new t.w.Event('input', { bubbles: true }));
    await settle(t.w);
    const option = t.content().querySelector('[data-task-mention-id="' + USER_UUID + '"]');
    expect(option).not.toBeNull();
    t.click(option);
    // lex-textarea may re-render its inner textarea: read the live one.
    expect(input.querySelector('textarea').value).toBe('Hey @Michael Westbrooks ');
    t.click(t.content().querySelector('lex-btn[data-task-add="comment"]'));
    await settle(t.w);
    expect(t.calls.find((x) => x[0] === 'createResourceComment')).toEqual(['createResourceComment', 'task', TASK_UUID, {
      content: 'Hey @[Michael Westbrooks](' + USER_UUID + ')', mentions: [USER_UUID]
    }]);
  });
});
