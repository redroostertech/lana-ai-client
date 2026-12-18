'use strict';

/**
 * My Tasks opens every task in the shared task drawer (js/tasks/task-drawer.js):
 * a table row, the New Task menu, the empty-table button, ?action=create and a
 * ?task= link. The page keeps no task details, create, edit or completion
 * modal of its own, and reloads its table after any change in the drawer.
 *
 * my-tasks.js is a browser IIFE; per repo convention it runs in a vm with the
 * few elements it touches.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const SOURCE_PATH = path.join(SRC, 'js/pages/my-tasks.js');

function makeElement(overrides) {
  return Object.assign({
    listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    dataset: {},
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener(type, handler) { (this.listeners[type] = this.listeners[type] || []).push(handler); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  }, overrides || {});
}

function fire(el, type, detail) {
  (el.listeners[type] || []).forEach((handler) => handler({ type, detail, target: el, preventDefault() {}, stopPropagation() {} }));
}

function loadMyTasks(search) {
  const table = makeElement({ setCellRenderers() {}, setColumnFilterOptions() {}, requestServerQuery: jest.fn() });
  const newBtn = makeElement();
  const registry = { myTasksTable: table, myTasksNewBtn: newBtn };
  const drawer = { open: jest.fn(() => true), openCreate: jest.fn(() => true), setProvider: jest.fn() };
  const Lex = {
    Auth: { user: { id: 'me' } },
    Utils: { escapeHtml: (v) => String(v), formatDate: (v) => String(v), taskWorkspaceName: (t) => (t && t.matter_name) || '' },
    Toast: { error: jest.fn(), success: jest.fn() },
    Nav: { go: jest.fn() },
  };
  const window = { Lex, api: { get: jest.fn() }, location: { search: search || '' }, LanaTaskDrawer: drawer };
  const sandbox = {
    window,
    document: {
      getElementById: (id) => registry[id] || null,
      addEventListener() {},
      createElement: () => makeElement(),
    },
    Lex,
    api: window.api,
    requestAnimationFrame: (fn) => fn(),
    URLSearchParams,
    console: { error() {}, warn() {}, log() {} },
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(read('js/pages/my-tasks.js'), sandbox, { filename: SOURCE_PATH });
  return { table, newBtn, drawer, window };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('My Tasks opens tasks in the shared task drawer', () => {
  test('a row opens its task; a change in the drawer reloads the table', () => {
    const { table, drawer } = loadMyTasks();
    const task = { id: 'T-1', title: 'Draft the deed' };
    fire(table, 'row-click', { row: { _raw: task } });
    expect(drawer.open).toHaveBeenCalledWith(task, expect.objectContaining({ onChanged: expect.any(Function) }));
    table.requestServerQuery.mockClear();
    drawer.open.mock.calls[0][1].onChanged({ type: 'updated' });
    expect(table.requestServerQuery).toHaveBeenCalled();
  });

  test('New Task, the empty-table button and ?action=create open the create form', () => {
    const { table, newBtn, drawer } = loadMyTasks('?action=create');
    expect(drawer.openCreate).toHaveBeenCalledTimes(1);
    fire(newBtn, 'lex-select', { value: 'task' });
    fire(table, 'empty-action');
    expect(drawer.openCreate).toHaveBeenCalledTimes(3);
    expect(drawer.openCreate.mock.calls[1][0]).toEqual(expect.objectContaining({ onChanged: expect.any(Function) }));
  });

  test('a ?task= link not on this page opens by id, scoped to its matter', async () => {
    const { drawer } = loadMyTasks('?task=T-9&matter_id=MATT-00025');
    await flush();
    expect(drawer.open).toHaveBeenCalledWith('T-9', expect.objectContaining({ matterId: 'MATT-00025', onChanged: expect.any(Function) }));
  });

  test('the sidebar finds tasks on this page through the drawer provider', () => {
    const { drawer } = loadMyTasks();
    expect(drawer.setProvider).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ onChanged: expect.any(Function) }));
    expect(drawer.setProvider.mock.calls[0][0]('unknown')).toBeNull();
  });

  test('the page keeps no task modal of its own and loads the drawer', () => {
    const html = read('my-tasks.html');
    ['myTaskDetailsModal', 'myTaskCreateModal', 'myTaskCloseoutModal'].forEach((id) => expect(html).not.toContain('id="' + id + '"'));
    expect(html).toContain('<script src="js/tasks/task-drawer.model.js"></script>');
    expect(html).toContain('<script src="js/tasks/task-drawer.js"></script>');
    expect(html).toContain('<link rel="stylesheet" href="css/task-drawer.css">');
    expect(html).toContain('js/lex/components/foundation/lex-drawer.js');
    const js = read('js/pages/my-tasks.js');
    expect(js).not.toMatch(/renderTaskHero|renderAside|openTaskCloseoutModal|submitNewTask\b|handleTaskAction|myTaskDetailsContent/);
  });
});
