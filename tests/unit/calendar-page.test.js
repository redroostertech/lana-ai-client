'use strict';

/**
 * calendar.html wiring (js/calendar/calendar-page.js) against a stubbed api:
 * the agenda is asked for the viewed week in the viewer's zone, coworkers go
 * in user_ids, busy blocks draw as Busy, the firm switch shows only to people
 * who can manage it, and a 403 explains the firm setting.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const VIEWER = '11111111-1111-1111-1111-111111111111';
const COWORKER = '22222222-2222-2222-2222-222222222222';

const opened = [];
afterEach(() => { opened.splice(0).forEach((w) => w.close()); });

const settle = async (w) => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => w.setTimeout(resolve, 0)); };

async function setup({ canManage = false, agendaError = null, editorCalls = null, heldDetails = null, preferences = {}, taskDrawer = null, searchResults = [] } = {}) {
  const page = read('calendar.html');
  const template = page.slice(page.indexOf('<template id="page-content">') + '<template id="page-content">'.length, page.indexOf('</template>'));
  const dom = new JSDOM(`<!doctype html><html><body><div id="lex-main-content">${template}</div></body></html>`, {
    url: 'http://localhost/calendar.html?view=week&date=2026-11-18', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
  });
  const w = dom.window;
  opened.push(w);
  const calls = [];
  w.eval('window.api = {};');
  w.api.user = { id: VIEWER, timezone: 'America/New_York' };
  w.api.updatePreferences = (body) => { calls.push(['prefs', 'prefs', body]); return Promise.resolve({}); };
  w.api.getPreferences = () => Promise.resolve({ data: { preferences } });
  if (taskDrawer) w.LanaTaskDrawer = taskDrawer;
  w.api.get = (url) => {
    calls.push(['get', url]);
    if (url.startsWith('/api/v1/calendar-events?')) return Promise.resolve({ data: searchResults, metadata: { total: searchResults.length } });
    if (url.startsWith('/api/v1/calendars/agenda')) {
      if (agendaError) return Promise.reject(agendaError);
      return Promise.resolve({ data: {
        time_zone: 'America/New_York', time_zone_source: 'user', complete: true,
        people: [{ user_id: VIEWER, name: 'Me', is_viewer: true }, { user_id: COWORKER, name: 'Sam' }],
        events: [
          { busy_only: false, id: 'EVENT-1', title: 'Client call', start: '2026-11-18T14:00:00Z', end: '2026-11-18T15:00:00Z',
            is_all_day: false, source: { kind: 'lana', label: 'LANA' }, editable: true, status: 'confirmed', user_ids: [VIEWER] },
          { busy_only: true, id: null, title: null, start: '2026-11-18T16:00:00Z', end: '2026-11-18T17:00:00Z', is_all_day: false, user_ids: [COWORKER] },
          { busy_only: false, id: 'cd:G-1', title: 'Court date', start: '2026-11-19T14:00:00Z', end: '2026-11-19T15:00:00Z', is_all_day: false,
            source: { kind: 'connector', connector_id: 'google_calendar', label: 'Google Calendar', integration_source_id: 'IS-1' }, editable: false, user_ids: [VIEWER] }
        ]
      } });
    }
    if (url === '/api/v1/calendars/people') {
      return Promise.resolve({ data: { members: [{ user_id: VIEWER, name: 'Me' }, { user_id: COWORKER, name: 'Sam' }],
        unlinked: [{ id: 'i1', name: 'Pat Intake', label: 'not linked to a LANA user' }], freebusy_visible: true, can_manage: canManage,
        sources: [
          { integration_source_id: 'IS-1', connector_id: 'google_calendar', label: 'Google Calendar', scope: 'user' },
          { integration_source_id: 'IS-2', connector_id: 'microsoft_outlook', label: 'Firm Outlook', scope: 'organization' }
        ] } });
    }
    // heldDetails: detail calls wait until the test resolves them, by id.
    if (heldDetails && url.startsWith('/api/v1/calendar-events/')) {
      const id = url.split('/').pop();
      return new Promise((resolve) => { heldDetails[id] = () => resolve({ data: { calendar_event_id: id, title: id, location: 'Room of ' + id, links: [] } }); });
    }
    if (url === '/api/v1/calendar-events/EVENT-1') {
      return Promise.resolve({ data: { calendar_event_id: 'EVENT-1', title: 'Client call', location: 'Conference room A',
        links: [
          { target_type: 'matter', target_id: 'm1', label: 'Rivera Estate Plan' },
          { target_type: 'workspace', target_id: 'w1', label: 'Rivera signing workspace' },
          { target_type: 'task', target_id: 't1', label: 'Prepare signing packet' }
        ] } });
    }
    if (url === '/api/v1/calendars/policy') return Promise.resolve({ data: { freebusy_visible_to_members: true } });
    if (url === '/api/v1/tasks/T-1?matter_id=MATT-00025') {
      return Promise.resolve({ data: { id: 'T-1', title: 'E2E SCRUM-261 Analytics: confirm the quarterly numbers with the client before filing',
        status: 'in_progress', priority: 'high', matter_id: 'MATT-00025', matter_name: 'Ellis estate', due_date: '2026-11-15T17:00:00.000Z',
        description: 'Numbers are in the shared folder.', assigned_to_name: 'Dana Ruiz', created_by_name: 'Sam Ortiz', created_at: '2026-11-01T15:00:00.000Z' } });
    }
    return Promise.reject(new Error('unexpected ' + url));
  };
  w.api.patch = (url, body) => { calls.push(['patch', url, body]); return Promise.resolve({ data: body }); };
  [
    'js/time-utils.js', 'js/shared/safe-url.js', 'js/lex/lex.core.js', 'js/lex/lex.icons.js', 'js/lex/lex.utils.js', 'js/lex/lex.forms.js',
    'js/lex/lex-nav.js',
    'js/lex/components/foundation/lex-btn.js', 'js/lex/components/foundation/lex-banner.js', 'js/lex/components/foundation/lex-badge.js',
    'js/lex/components/foundation/lex-drawer.js', 'js/lex/components/form/lex-select.js', 'js/lex/components/form/lex-segmented.js',
    'js/lex/components/form/lex-toggle.js', 'js/lex/components/form/lex-checkbox.js', 'js/lex/components/form/lex-dropdown-btn.js',
    'js/lex/components/form/lex-input.js', 'js/calendar/calendar-layout.js', 'js/lex/components/data/lex-calendar-grid.js',
    'js/shared/device-time-zone.js', 'js/services/calendar-api.service.js', 'js/calendar/calendar-page.model.js',
    'js/calendar/calendar-sources.model.js', 'js/calendar/calendar-mini-month.model.js', 'js/calendar/calendar-mini-month.js',
    'js/calendar/calendar-event-form.model.js', 'js/calendar/calendar-page.js',
    // The shared task drawer, as calendar.html loads it.
    'js/lex/components/foundation/lex-modal.js', 'js/lex/components/foundation/lex-tabs.js',
    'js/lex/components/form/lex-textarea.js', 'js/shared/task-priority.js', 'js/tasks/task-fields.model.js', 'js/tasks/task-drawer.model.js', 'js/tasks/task-drawer.js'
  ].forEach((rel) => {
    // Stand in for the event drawer before the page creates its editor.
    if (editorCalls && rel === 'js/calendar/calendar-page.js') {
      w.LanaCalendarEventDrawer = { create: () => ({ openNew: (slot) => editorCalls.push(slot), openEdit() {}, move() {} }) };
    }
    w.eval(read(rel));
  });
  await settle(w);
  return { w, calls, doc: w.document };
}

describe('calendar page', () => {
  test('asks for the viewed week in the viewer zone and draws events and busy blocks', async () => {
    const { calls, doc } = await setup();
    const agendaCall = calls.find((c) => c[1].startsWith('/api/v1/calendars/agenda'));
    expect(agendaCall[1]).toBe('/api/v1/calendars/agenda?from=' + encodeURIComponent('2026-11-15T05:00:00.000Z')
      + '&to=' + encodeURIComponent('2026-11-22T05:00:00.000Z'));
    expect(doc.getElementById('calRangeTitle').textContent).toBe('Nov 15 to 21, 2026');
    const titles = [...doc.querySelectorAll('#calGrid .lex-cal-event-title')].map((n) => n.textContent);
    expect(titles.sort()).toEqual(['Busy', 'Client call', 'Court date']);
    expect(doc.getElementById('calZoneNote').textContent).toBe('Times are shown in your time zone, America/New_York.');
  });

  test('Search for people adds a coworker: their calendar joins Other calendars and their id goes in user_ids', async () => {
    const { w, calls, doc } = await setup();
    const picker = doc.getElementById('calPeopleSearch');
    expect(picker.options.map((o) => o.label || (o.divider && '---'))).toEqual(['Sam', '---', 'Pat Intake']);
    expect(picker.options[2].disabled).toBe(true);
    picker.dispatchEvent(new w.CustomEvent('lex-change', { detail: { value: COWORKER }, bubbles: true }));
    await settle(w);
    const last = calls.filter((c) => c[1].startsWith('/api/v1/calendars/agenda')).pop();
    expect(last[1]).toContain('&user_ids=' + encodeURIComponent(COWORKER));
    expect(picker.value).toBe('');
    // Sam is shown now, so the search no longer offers him.
    expect(picker.options.map((o) => o.label || (o.divider && '---'))).toEqual(['---', 'Pat Intake']);
    const other = [...doc.querySelectorAll('#calSourcesOther [data-source-key]')].map((n) => n.getAttribute('data-source-key'));
    expect(other).toEqual(['src:IS-2', 'user:' + COWORKER]);
    // Removing him drops him from the agenda call.
    doc.querySelector('#calSourcesOther [data-remove-person]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle(w);
    expect(calls.filter((c) => c[1].startsWith('/api/v1/calendars/agenda')).pop()[1]).not.toContain('user_ids');
  });

  test('My calendars and Other calendars list the sources; unchecking one hides its items and saves the choice', async () => {
    const { w, calls, doc } = await setup({ preferences: { calendar_sources: { colors: { lana: 4 }, hidden: [] } } });
    const keys = (id) => [...doc.querySelectorAll('#' + id + ' [data-source-key]')].map((n) => n.getAttribute('data-source-key'));
    expect(keys('calSourcesMine')).toEqual(['lana', 'tasks', 'src:IS-1']);
    expect(keys('calSourcesOther')).toEqual(['src:IS-2']);
    // The saved color is kept, and the grid item uses the same color as its row.
    expect(doc.querySelector('#calSourcesMine li').classList.contains('lex-cal-src-4')).toBe(true);
    const grid = doc.getElementById('calGrid');
    expect(grid.items.find((i) => i.title === 'Client call').sourceSlot).toBe(4);
    const google = doc.querySelector('[data-source-key="src:IS-1"]');
    const googleSlot = [...google.closest('li').classList].find((c) => c.startsWith('lex-cal-src-'));
    expect(grid.querySelector('.lex-cal-event.' + googleSlot).textContent).toContain('Court date');
    google.dispatchEvent(new w.CustomEvent('lex-change', { detail: { value: false }, bubbles: true }));
    await settle(w);
    expect(grid.items.map((i) => i.title).sort()).toEqual(['Busy', 'Client call']);
    const saved = calls.filter((c) => c[0] === 'prefs').pop()[2];
    expect(saved.calendar_sources.hidden).toEqual(['src:IS-1']);
    expect(saved.calendar_sources.colors.lana).toBe(4);
  });

  test('the view menu switches the view and the URL', async () => {
    const { w, calls, doc } = await setup();
    w.Lex.Nav.updateParams = jest.fn();
    const select = doc.getElementById('calViewSelect');
    expect(select.value).toBe('week');
    select.dispatchEvent(new w.CustomEvent('lex-change', { detail: { value: 'month' }, bubbles: true }));
    await settle(w);
    expect(w.Lex.Nav.updateParams).toHaveBeenCalledWith({ view: 'month', date: '2026-11-18' });
    expect(doc.getElementById('calGrid').view).toBe('month');
    expect(doc.getElementById('calRangeTitle').textContent).toBe('November 2026');
    const last = calls.filter((c) => c[1].startsWith('/api/v1/calendars/agenda')).pop();
    expect(last[1]).toContain('from=' + encodeURIComponent('2026-11-01T04:00:00.000Z'));
  });

  test('the mini month circles today, marks the shown week, and a picked day moves the calendar', async () => {
    const { w, doc } = await setup();
    const shown = [...doc.querySelectorAll('#calMiniMonth .cal-mini-day--shown')].map((n) => n.getAttribute('data-mini-day'));
    expect(shown).toEqual(['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']);
    doc.querySelector('#calMiniMonth [data-mini-day="2026-11-26"]').click();
    await settle(w);
    expect(doc.getElementById('calRangeTitle').textContent).toBe('Nov 22 to 28, 2026');
  });

  test('Search calls the events search with the words and lists the matches; a match opens on its day', async () => {
    const searchResults = [{ calendar_event_id: 'EVENT-9', title: 'Rivera <signing>', start_time: '2026-12-02T15:00:00Z', is_all_day: false }];
    const { w, calls, doc } = await setup({ searchResults });
    w.Lex.Nav.updateParams = jest.fn();
    doc.getElementById('calSearchBtn').click();
    expect(doc.getElementById('calSearch').classList.contains('hidden')).toBe(false);
    doc.getElementById('calSearchInput').dispatchEvent(new w.CustomEvent('lex-change', { detail: { value: 'rivera sign' }, bubbles: true }));
    await settle(w);
    expect(calls.map((c) => c[1])).toContain('/api/v1/calendar-events?search=rivera%20sign&sortBy=start_time&sortOrder=desc&limit=25');
    const result = doc.querySelector('#calSearchResults [data-search-event]');
    expect(result.querySelector('.cal-search-title').textContent).toBe('Rivera <signing>');
    expect(result.querySelector('.cal-search-when').textContent).toContain('Dec 2, 2026');
    result.click();
    await settle(w);
    expect(w.Lex.Nav.updateParams).toHaveBeenCalledWith({ view: 'week', date: '2026-12-02' });
  });

  test('a search match on a hidden calendar still opens, says its calendar is hidden, and Show calendar shows it', async () => {
    const searchResults = [{ calendar_event_id: 'EVENT-1', title: 'Client call', start_time: '2026-11-18T14:00:00Z', is_all_day: false }];
    const { w, calls, doc } = await setup({ searchResults, preferences: { calendar_sources: { colors: {}, hidden: ['lana'] } } });
    const grid = doc.getElementById('calGrid');
    expect(grid.items.map((i) => i.title)).not.toContain('Client call');
    doc.getElementById('calSearchBtn').click();
    doc.getElementById('calSearchInput').dispatchEvent(new w.CustomEvent('lex-change', { detail: { value: 'client' }, bubbles: true }));
    await settle(w);
    doc.querySelector('#calSearchResults [data-search-event]').click();
    await settle(w);
    const drawer = doc.getElementById('calEventDrawer');
    expect(drawer.open).toBe(true);
    expect(drawer.heading).toBe('Client call');
    const note = doc.getElementById('calDetailHidden');
    expect(note.classList.contains('hidden')).toBe(false);
    expect(note.textContent).toContain('LANA events is hidden');
    doc.getElementById('calShowCalendarBtn').click();
    await settle(w);
    expect(grid.items.map((i) => i.title)).toContain('Client call');
    expect(note.classList.contains('hidden')).toBe(true);
    expect(doc.querySelector('[data-source-key="lana"]').checked).toBe(true);
    expect(calls.filter((c) => c[0] === 'prefs').pop()[2].calendar_sources.hidden).toEqual([]);
  });

  test('an item on a shown calendar opens with no hidden note', async () => {
    const { doc } = await setup();
    doc.getElementById('calGrid').dispatchEvent(new doc.defaultView.CustomEvent('lex-calendar-open', {
      detail: { item: doc.getElementById('calGrid').items.find((i) => i.title === 'Client call') }, bubbles: true }));
    expect(doc.getElementById('calDetailHidden').classList.contains('hidden')).toBe(true);
  });

  test('Create offers Task only with the shared task drawer, and opens it on the shown day', async () => {
    const without = await setup();
    expect(without.doc.getElementById('calCreateBtn').options.map((o) => o.value)).toEqual(['event']);
    const created = [];
    const { w, doc } = await setup({ taskDrawer: { openCreate: (opts) => created.push(opts) } });
    w.Lex.Nav.go = jest.fn();
    const create = doc.getElementById('calCreateBtn');
    expect(create.options.map((o) => o.value)).toEqual(['event', 'task']);
    create.dispatchEvent(new w.CustomEvent('lex-select', { detail: { value: 'task' }, bubbles: true }));
    expect(created).toEqual([{ dueDate: '2026-11-18' }]);
    expect(w.Lex.Nav.go).not.toHaveBeenCalled();
  });

  test('the firm switch shows only to people who can manage it, and saves', async () => {
    const member = await setup({ canManage: false });
    expect(member.doc.getElementById('calFirmSettings').classList.contains('hidden')).toBe(true);
    expect(member.doc.getElementById('calSettingsBtn').classList.contains('hidden')).toBe(true);
    const admin = await setup({ canManage: true });
    expect(admin.doc.getElementById('calFirmSettings').classList.contains('hidden')).toBe(false);
    admin.doc.getElementById('calSettingsBtn').click();
    expect(admin.doc.getElementById('calSettingsDrawer').open).toBe(true);
    const toggle = admin.doc.getElementById('calFreeBusyToggle');
    toggle.dispatchEvent(new admin.w.CustomEvent('lex-change', { detail: { value: false }, bubbles: true }));
    await settle(admin.w);
    expect(admin.calls.find((c) => c[0] === 'patch')).toEqual(['patch', '/api/v1/calendars/policy', { freebusy_visible_to_members: false }]);
  });

  test('a 403 for coworkers explains the firm setting', async () => {
    const err = Object.assign(new Error('Forbidden'), { status: 403 });
    const { w, doc } = await setup({ agendaError: err });
    doc.getElementById('calPeopleSearch').dispatchEvent(new w.CustomEvent('lex-change', { detail: { value: COWORKER }, bubbles: true }));
    await settle(w);
    expect(doc.getElementById('calNotice').textContent).toBe('Your firm shows each person only their own calendar, so coworkers cannot be added.');
  });

  // Michael, 2026-12-18: "shouldn't we see more details?" A task on the
  // calendar opens the shared task drawer with everything My Tasks shows,
  // and the calendar stays put.
  test('a task opens the shared task drawer in full, by id and matter, and the calendar stays put', async () => {
    const { w, calls, doc } = await setup();
    w.Lex.Nav.go = jest.fn();
    const before = calls.length;
    const grid = doc.getElementById('calGrid');
    const task = { id: 'task-T-1', kind: 'task', taskId: 'T-1', eventId: null, title: 'E2E SCRUM-261 Analytics',
      start: '2026-11-15T05:00:00.000Z', end: '2026-11-16T05:00:00.000Z', is_all_day: true, start_date: '2026-11-15', end_date: '2026-11-16',
      readOnly: true, busy: false, source: null, badge: { label: 'Task', kind: 'task' }, taskStatus: 'pending',
      matter: { id: 'm-1', matter_id: 'MATT-00025', name: 'Ellis estate' } };
    grid.dispatchEvent(new w.CustomEvent('lex-calendar-open', { detail: { item: task }, bubbles: true }));
    await settle(w);
    expect(w.Lex.Nav.go).not.toHaveBeenCalled();
    expect(w.location.pathname).toBe('/calendar.html');
    // Not the calendar's event panel: the shared drawer, read from the server by id.
    expect(doc.getElementById('calEventDrawer').open).toBeFalsy();
    expect(calls.slice(before).map((c) => c[1])).toContain('/api/v1/tasks/T-1?matter_id=MATT-00025');
    expect(calls.slice(before).some((c) => c[1].startsWith('/api/v1/calendar-events/'))).toBe(false);
    const drawer = doc.getElementById('taskDrawer');
    expect(drawer.open).toBe(true);
    const content = doc.getElementById('taskDrawerContent');
    expect(content.querySelector('.task-drawer__title').textContent)
      .toBe('E2E SCRUM-261 Analytics: confirm the quarterly numbers with the client before filing');
    expect(content.querySelector('[data-task-status-select]').getAttribute('value')).toBe('in_progress');
    expect(content.textContent).toContain('Numbers are in the shared folder.');
    expect(content.textContent).toContain('Dana Ruiz');
    expect(content.textContent).toContain('Sam Ortiz');
    expect(content.querySelectorAll('.my-task-issue-section').length).toBeGreaterThanOrEqual(5);
    expect(drawer.querySelector('[data-task-actions-menu]')).not.toBeNull();
    // Its one way out is explicit.
    content.querySelector('[data-task-open-matter]').dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(w.Lex.Nav.go).toHaveBeenCalledWith('workspace-details.html', { params: { id: 'MATT-00025', tab: 'tasks' } });
  });

  test('a change in the task drawer reloads the agenda', async () => {
    const { w, calls, doc } = await setup();
    w.api.updateTask = (id, body) => { calls.push(['updateTask', id, body]); return Promise.resolve({ data: {} }); };
    const grid = doc.getElementById('calGrid');
    grid.dispatchEvent(new w.CustomEvent('lex-calendar-open', { detail: { item: { id: 'task-T-1', kind: 'task', taskId: 'T-1',
      matter: { matter_id: 'MATT-00025' }, title: 'x', start: '2026-11-15T05:00:00.000Z', end: '2026-11-16T05:00:00.000Z' } }, bubbles: true }));
    await settle(w);
    const agendaCalls = () => calls.filter((c) => c[1].startsWith('/api/v1/calendars/agenda')).length;
    const before = agendaCalls();
    doc.querySelector('#taskDrawerContent [data-task-status-select]').dispatchEvent(new w.CustomEvent('lex-change', { detail: { value: 'in_review' }, bubbles: true }));
    await settle(w);
    expect(calls.find((c) => c[0] === 'updateTask')).toEqual(['updateTask', 'T-1', { status: 'in_review' }]);
    expect(agendaCalls()).toBe(before + 1);
  });

  test('the details panel reads a LANA event in full and shows its location; a busy block shows none', async () => {
    const { w, calls, doc } = await setup();
    const grid = doc.getElementById('calGrid');
    const item = (title) => grid.items.find((i) => i.title === title);
    grid.dispatchEvent(new w.CustomEvent('lex-calendar-open', { detail: { item: item('Client call') }, bubbles: true }));
    await settle(w);
    expect(calls.some((c) => c[1] === '/api/v1/calendar-events/EVENT-1')).toBe(true);
    expect(doc.getElementById('calDetailLocation').textContent).toBe('Conference room A');
    expect(doc.getElementById('calDetailLocationRow').classList.contains('hidden')).toBe(false);
    expect([...doc.querySelectorAll('#calDetailLinks li')].map((n) => n.textContent)).toEqual([
      'Matter: Rivera Estate Plan', 'Workspace: Rivera signing workspace', 'Task: Prepare signing packet'
    ]);

    const before = calls.length;
    grid.dispatchEvent(new w.CustomEvent('lex-calendar-open', { detail: { item: item('Busy') }, bubbles: true }));
    await settle(w);
    expect(calls.slice(before).some((c) => c[1].startsWith('/api/v1/calendar-events/'))).toBe(false);
    expect(doc.getElementById('calDetailLocation').textContent).toBe('');
    expect(doc.getElementById('calDetailLocationRow').classList.contains('hidden')).toBe(true);
    expect(doc.getElementById('calDetailLinksRow').classList.contains('hidden')).toBe(true);
  });

  test('a day clicked on the grid opens New event on that day (explicitDay); Create > Event does not', async () => {
    const editorCalls = [];
    const { w, doc } = await setup({ editorCalls });
    doc.getElementById('calGrid').dispatchEvent(new w.CustomEvent('lex-calendar-create', { detail: { day: '2026-11-21', minutes: null, allDay: false }, bubbles: true }));
    doc.getElementById('calCreateBtn').dispatchEvent(new w.CustomEvent('lex-select', { detail: { value: 'event' }, bubbles: true }));
    expect(editorCalls[0]).toMatchObject({ day: '2026-11-21', explicitDay: true, minutes: null });
    expect(editorCalls[1].explicitDay).toBeUndefined();
  });

  test('a slow detail for an event no longer shown never replaces the open one', async () => {
    const heldDetails = {};
    const { w, doc } = await setup({ heldDetails });
    const grid = doc.getElementById('calGrid');
    const base = grid.items.find((i) => i.title === 'Client call');
    const open = (item) => grid.dispatchEvent(new w.CustomEvent('lex-calendar-open', { detail: { item }, bubbles: true }));
    open({ ...base, id: 'EVENT-A', eventId: 'EVENT-A', title: 'A' });
    open({ ...base, id: 'EVENT-B', eventId: 'EVENT-B', title: 'B' });
    heldDetails['EVENT-B']();
    await settle(w);
    expect(doc.getElementById('calDetailLocation').textContent).toBe('Room of EVENT-B');
    heldDetails['EVENT-A']();
    await settle(w);
    expect(doc.getElementById('calDetailLocation').textContent).toBe('Room of EVENT-B');
  });
});

