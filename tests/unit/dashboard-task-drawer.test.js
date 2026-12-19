'use strict';

/**
 * The dashboard's My Tasks zone opens a task in the shared task drawer
 * (js/tasks/task-drawer.js), with the same details, actions and edit form as
 * My Tasks, and re-renders the zone after any change there. It builds no
 * drawer of its own.
 *
 * dashboard.js is an IIFE bound to the page, so the Zone D handlers are lifted
 * out of the source and run against a JSDOM row.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const source = read('js/dashboard/dashboard.js');

function lift(name, nextMarker) {
  const start = source.indexOf('function ' + name + '(');
  const end = source.indexOf(nextMarker, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

function loadZoneD() {
  const { window } = new JSDOM('<div id="zone"><button data-task-open="1" data-task-id="T-1">Draft the deed</button><div data-nav="my-tasks">More</div></div>');
  const drawer = { open: jest.fn(() => true) };
  const win = { LanaTaskDrawer: drawer };
  const Lex = { Nav: { go: jest.fn() } };
  const renderZoneD = jest.fn();
  const code = lift('attachZoneDTaskHandlers', 'async function updateTaskStatusFromZoneD(') +
    lift('openTaskDetailDrawer', '// =====') +
    '\nreturn attachZoneDTaskHandlers;';
  // eslint-disable-next-line no-new-func
  const attach = new Function('window', 'Lex', 'renderZoneD', 'updateTaskStatusFromZoneD', code)(win, Lex, renderZoneD, jest.fn());
  return { doc: window.document, window, attach, drawer, renderZoneD, Lex };
}

describe('dashboard tasks open in the shared task drawer', () => {
  test('a task row opens its task; a change in the drawer re-renders the zone', () => {
    const { doc, window, attach, drawer, renderZoneD, Lex } = loadZoneD();
    const task = { id: 'T-1', title: 'Draft the deed' };
    attach(doc.getElementById('zone'), { 'T-1': task });
    doc.querySelector('[data-task-open]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(drawer.open).toHaveBeenCalledWith(task, { onChanged: expect.any(Function) });
    expect(Lex.Nav.go).not.toHaveBeenCalled();
    drawer.open.mock.calls[0][1].onChanged({ type: 'deleted' });
    expect(renderZoneD).toHaveBeenCalledTimes(1);
  });

  test('the dashboard builds no task drawer of its own and loads the shared one', () => {
    expect(source).not.toMatch(/renderTaskViewBody|renderTaskEditBody|wireTaskDrawerHandlers|renderDashboardTaskHeaderActions|updateTaskStatusFromDrawer|data-task-detail-drawer/);
    expect(source).not.toMatch(/<lex-drawer/);
    const html = read('dashboard.html');
    ['js/tasks/task-fields.model.js', 'js/tasks/task-drawer.model.js', 'js/tasks/task-drawer.js', 'js/lex/components/foundation/lex-tabs.js',
      'js/lex/components/form/lex-checkbox.js', 'js/shared/task-priority.js', 'js/matter-picker-modal.js', 'js/user-picker-modal.js']
      .forEach((rel) => expect(html).toContain('<script src="' + rel + '"></script>'));
    expect(html).toContain('<link rel="stylesheet" href="css/task-drawer.css">');
    expect(read('css/dashboard-command-center.css')).not.toMatch(/cc-task-detail|cc-task-matter-link/);
  });
});
