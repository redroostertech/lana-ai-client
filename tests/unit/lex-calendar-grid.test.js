'use strict';

/**
 * lex-calendar-grid draws what calendar-layout.js computes: one column per
 * day, events at their wall-clock rows, overlap columns as widths, all-day
 * bars, escaped titles, and lex-calendar-open when an event is chosen.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const opened = [];
afterEach(() => { opened.splice(0).forEach((w) => w.close()); });

async function mount(props) {
  const dom = new JSDOM('<!doctype html><html><body><lex-calendar-grid id="g"></lex-calendar-grid></body></html>', {
    url: 'http://localhost/calendar.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
  });
  const w = dom.window;
  opened.push(w);
  ['js/time-utils.js', 'js/lex/lex.core.js', 'js/lex/lex.utils.js', 'js/calendar/calendar-layout.js', 'js/calendar/calendar-contrast.js', 'js/lex/components/data/lex-calendar-grid.js']
    .forEach((rel) => w.eval(read(rel)));
  const grid = w.document.getElementById('g');
  Object.assign(grid, props);
  await new Promise((resolve) => w.setTimeout(resolve, 0));
  return { w, grid };
}

const at = (h, m = 0) => new Date(Date.UTC(2026, 10, 18, h + 5, m)).toISOString(); // New York wall time (EST)

describe('lex-calendar-grid', () => {
  test('draws a week of columns with events placed and overlaps sharing the width', async () => {
    const { grid } = await mount({
      timeZone: 'America/New_York',
      days: ['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'],
      items: [
        { id: 'a', title: 'Call', start: at(9), end: at(10), variant: 'mine', colorSlot: 0, badge: { label: 'LANA', kind: 'lana' } },
        { id: 'b', title: 'Busy', start: at(9, 30), end: at(10, 30), variant: 'busy', colorSlot: 1, busy: true, readOnly: true, badge: null },
        { id: 'c', title: 'Offsite', is_all_day: true, start_date: '2026-11-16', end_date: '2026-11-18', variant: 'mine', badge: null }
      ]
    });
    expect(grid.querySelectorAll('.lex-cal-column')).toHaveLength(7);
    const events = grid.querySelectorAll('.lex-cal-timed');
    expect(events).toHaveLength(2);
    const call = grid.querySelector('.lex-cal-column[data-day="2026-11-18"] .lex-cal-event--mine');
    expect(call.style.getPropertyValue('--cal-top')).toBe((9 * 60 / 1440 * 100) + '%');
    expect(call.style.getPropertyValue('--cal-width')).toBe('50%');
    const busy = grid.querySelector('.lex-cal-event--busy');
    expect(busy.style.getPropertyValue('--cal-left')).toBe('50%');
    expect(busy.querySelector('.lex-cal-badge')).toBeNull();
    const bar = grid.querySelector('.lex-cal-allday-bar');
    expect([bar.style.getPropertyValue('--cal-col-start'), bar.style.getPropertyValue('--cal-col-span')]).toEqual(['2', '2']);
  });

  test('titles are escaped, never parsed as markup', async () => {
    const { grid } = await mount({
      timeZone: 'UTC', days: ['2026-11-18'],
      items: [{ id: 'x', title: '<img src=x onerror=alert(1)>', start: '2026-11-18T10:00:00Z', end: '2026-11-18T11:00:00Z', variant: 'mine' }]
    });
    expect(grid.querySelector('img')).toBeNull();
    expect(grid.querySelector('.lex-cal-event-title').textContent).toBe('<img src=x onerror=alert(1)>');
  });

  test('a title with quotes stays inside the title and aria-label attributes', async () => {
    const title = `x" onmouseover="alert(1)" data-pwn="1 it's`;
    const { grid } = await mount({
      timeZone: 'UTC', days: ['2026-11-18'],
      items: [{ id: 'q', title, start: '2026-11-18T10:00:00Z', end: '2026-11-18T11:00:00Z', variant: 'mine' }]
    });
    const el = grid.querySelector('[title][aria-label]');
    expect(el.getAttribute('title').startsWith(title)).toBe(true);
    expect(el.getAttribute('aria-label').startsWith(title)).toBe(true);
    expect(grid.querySelector('[onmouseover]')).toBeNull();
    expect(grid.querySelector('[data-pwn]')).toBeNull();
  });

  test('a daylight saving day says how long it is', async () => {
    const { grid } = await mount({ timeZone: 'America/New_York', days: ['2026-11-01'], items: [] });
    expect(grid.querySelector('.lex-cal-day-note').textContent).toBe('25 hour day');
  });

  test('choosing an event emits lex-calendar-open with that item', async () => {
    const item = { id: 'a', title: 'Call', start: '2026-11-18T10:00:00Z', end: '2026-11-18T11:00:00Z', variant: 'mine' };
    const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [item] });
    const seen = [];
    grid.addEventListener('lex-calendar-open', (e) => seen.push(e.detail.item.id));
    grid.querySelector('.lex-cal-timed').click();
    expect(seen).toEqual(['a']);
  });

  describe('stage 2: drag, new slots and the month view', () => {
    const pointer = (w, type, target, x, y) => {
      const e = new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
      (target || w).dispatchEvent(e);
    };
    const stubRect = (node, rect) => { node.getBoundingClientRect = () => ({ top: 0, left: 0, right: 100, bottom: rect.height, width: 100, ...rect }); };

    test('dragging an editable event reports where it lands; the click that ends it does not open it', async () => {
      const item = { id: 'a', title: 'Call', start: '2026-11-18T10:00:00Z', end: '2026-11-18T11:00:00Z', variant: 'mine' };
      const { w, grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [item] });
      stubRect(grid.querySelector('.lex-cal-column'), { height: 1440, left: 0, right: 100 });
      const moved = [];
      const opened = [];
      grid.addEventListener('lex-calendar-move', (e) => moved.push(e.detail));
      grid.addEventListener('lex-calendar-open', (e) => opened.push(e.detail.item.id));
      const node = grid.querySelector('.lex-cal-timed');
      pointer(w, 'pointerdown', node, 50, 600);
      pointer(w, 'pointermove', null, 50, 692); // 92 px of a 1440 px day: 92 minutes, snapped to 90
      pointer(w, 'pointerup', null, 50, 692);
      node.click();
      expect(moved).toEqual([expect.objectContaining({ mode: 'move', start: '2026-11-18T11:30:00.000Z', end: '2026-11-18T12:30:00.000Z' })]);
      expect(opened).toEqual([]);
    });

    test('a read-only or busy event cannot be dragged', async () => {
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [
        { id: 'r', title: 'Leadli', start: '2026-11-18T10:00:00Z', end: '2026-11-18T11:00:00Z', variant: 'mine', readOnly: true },
        { id: 'b', title: 'Busy', start: '2026-11-18T12:00:00Z', end: '2026-11-18T13:00:00Z', variant: 'busy', busy: true, readOnly: true }
      ] });
      expect(grid.querySelectorAll('[data-draggable]')).toHaveLength(0);
      expect(grid.querySelectorAll('[data-cal-resize]')).toHaveLength(0);
    });

    test('an occurrence of a repeating event is draggable, carries the repeat marker and says its rule (part 6)', async () => {
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [
        { id: 'w@1', title: 'Weekly', start: '2026-11-18T10:00:00Z', end: '2026-11-18T11:00:00Z', variant: 'mine', recurring: true, recurrenceText: 'Every Wednesday' },
        { id: 'o', title: 'Once', start: '2026-11-18T12:00:00Z', end: '2026-11-18T13:00:00Z', variant: 'mine' },
        { id: 'r', title: 'Theirs', start: '2026-11-18T14:00:00Z', end: '2026-11-18T15:00:00Z', variant: 'mine', recurring: true, readOnly: true }
      ] });
      expect(Array.from(grid.querySelectorAll('[data-draggable]')).map((n) => n.querySelector('.lex-cal-event-title').textContent.trim())).toEqual(['Weekly', 'Once']);
      const weekly = Array.from(grid.querySelectorAll('.lex-cal-timed')).find((n) => n.textContent.includes('Weekly'));
      expect(weekly.querySelector('.lex-cal-repeat')).not.toBeNull();
      expect(weekly.getAttribute('title')).toContain('Every Wednesday');
      expect(weekly.getAttribute('aria-label')).toContain('Every Wednesday');
      const once = Array.from(grid.querySelectorAll('.lex-cal-timed')).find((n) => n.textContent.includes('Once'));
      expect(once.querySelector('.lex-cal-repeat')).toBeNull();
    });

    test('clicking an empty slot asks for a new event at that half hour', async () => {
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [] });
      const column = grid.querySelector('.lex-cal-column');
      stubRect(column, { height: 960 });
      const asked = [];
      grid.addEventListener('lex-calendar-create', (e) => asked.push(e.detail));
      column.dispatchEvent(new column.ownerDocument.defaultView.MouseEvent('click', { bubbles: true, clientY: 372 }));
      expect(asked).toEqual([{ day: '2026-11-18', minutes: 9 * 60 + 30, allDay: false }]);
    });

    test('the month view draws six weeks, marks other months, and lists events with a "more" count', async () => {
      // November 2026 starts on a Sunday: six weeks from Nov 1.
      const days = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10));
      const items = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, title: 'Event ' + id, start: `2026-11-18T1${i}:00:00Z`, end: `2026-11-18T1${i}:30:00Z`, variant: 'mine' }));
      const { grid } = await mount({ timeZone: 'UTC', view: 'month', days, items });
      expect(grid.querySelectorAll('.lex-cal-month-week')).toHaveLength(6);
      expect(grid.querySelectorAll('.lex-cal-month-cell--outside').length).toBeGreaterThan(0);
      const cell = grid.querySelector('.lex-cal-month-cell[data-day="2026-11-18"]');
      expect(cell.querySelectorAll('.lex-cal-month-item')).toHaveLength(3);
      const days_ = [];
      grid.addEventListener('lex-calendar-day', (e) => days_.push(e.detail.day));
      cell.querySelector('.lex-cal-month-more').click();
      expect(days_).toEqual(['2026-11-18']);
    });
  });

  describe('review: week view text, widths and where it opens', () => {
    test('a 30 minute event is one line, title first, without a badge; an hour keeps the badge', async () => {
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [
        { id: 's', title: 'Quick call', start: '2026-11-18T09:00:00Z', end: '2026-11-18T09:30:00Z', variant: 'mine', badge: { label: 'LANA', kind: 'lana' } },
        { id: 'l', title: 'Long one', start: '2026-11-18T11:00:00Z', end: '2026-11-18T12:00:00Z', variant: 'mine', badge: { label: 'LANA', kind: 'lana' } }
      ] });
      const [short, long] = grid.querySelectorAll('.lex-cal-timed');
      expect(short.classList.contains('lex-cal-timed--short')).toBe(true);
      expect(short.firstElementChild.classList.contains('lex-cal-event-title')).toBe(true);
      expect(short.querySelector('.lex-cal-badge')).toBeNull();
      expect(long.classList.contains('lex-cal-timed--short')).toBe(false);
      expect(long.querySelector('.lex-cal-badge')).not.toBeNull();
    });

    test('an overlapping event widens into the free column beside it', async () => {
      // a 9-11, b 9-10 and c 9-9:30 need three columns; d 10-11 takes b's column and widens into c's, free after 9:30.
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [
        { id: 'a', title: 'A', start: '2026-11-18T09:00:00Z', end: '2026-11-18T11:00:00Z', variant: 'mine' },
        { id: 'b', title: 'B', start: '2026-11-18T09:00:00Z', end: '2026-11-18T10:00:00Z', variant: 'mine' },
        { id: 'c', title: 'C', start: '2026-11-18T09:00:00Z', end: '2026-11-18T09:30:00Z', variant: 'mine' },
        { id: 'd', title: 'D', start: '2026-11-18T10:00:00Z', end: '2026-11-18T11:00:00Z', variant: 'mine' }
      ] });
      const width = (title) => parseFloat(Array.from(grid.querySelectorAll('.lex-cal-timed'))
        .find((n) => n.querySelector('.lex-cal-event-title').textContent === title).style.getPropertyValue('--cal-width'));
      expect(width('A')).toBeCloseTo(100 / 3);
      expect(width('C')).toBeCloseTo(100 / 3);
      expect(width('D')).toBeCloseTo(200 / 3);
    });

    test('every event has a native tooltip with its full title and time, escaped', async () => {
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [
        { id: 't', title: 'Free consultation: "Harper" <family>', start: '2026-11-18T14:00:00Z', end: '2026-11-18T15:00:00Z', variant: 'mine' },
        { id: 'a', title: 'CLE: Elder law update', is_all_day: true, start_date: '2026-11-18', end_date: '2026-11-19', variant: 'mine' }
      ] });
      const timed = grid.querySelector('.lex-cal-timed');
      expect(timed.getAttribute('title')).toBe('Free consultation: "Harper" <family>, 2:00 PM to 3:00 PM');
      expect(grid.querySelector('.lex-cal-allday-bar').getAttribute('title')).toBe('CLE: Elder law update, all day');
      expect(timed.getAttribute('aria-label')).toMatch(/^Free consultation: "Harper" <family>, 2:00 PM to 3:00 PM/);
    });

    test('month items carry the tooltip too', async () => {
      const { w, grid } = await mount({ timeZone: 'UTC', days: [] });
      Object.assign(grid, { view: 'month', days: w.LanaCalendarLayout.viewDays('month', '2026-11-18'), items: [
        { id: 'm', title: 'Weekly case review', start: '2026-11-20T15:00:00Z', end: '2026-11-20T16:00:00Z', variant: 'mine' }
      ] });
      await new Promise((resolve) => w.setTimeout(resolve, 0));
      expect(grid.querySelector('.lex-cal-month-item').getAttribute('title')).toBe('Weekly case review, 3:00 PM to 4:00 PM');
    });

    test('an event of 45 minutes or more may wrap its title to two lines; a shorter one stays one line', async () => {
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [
        { id: 's', title: 'Quick call', start: '2026-11-18T09:00:00Z', end: '2026-11-18T09:30:00Z', variant: 'mine' },
        { id: 'h', title: 'Estate plan review: Chen', start: '2026-11-18T11:00:00Z', end: '2026-11-18T12:00:00Z', variant: 'mine' }
      ] });
      const [short, hour] = grid.querySelectorAll('.lex-cal-timed');
      expect(short.classList.contains('lex-cal-timed--wrap')).toBe(false);
      expect(hour.classList.contains('lex-cal-timed--wrap')).toBe(true);
    });

    test('the all-day chip carries no badge (the badge is in its label)', async () => {
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [
        { id: 'c', title: 'CLE: Elder law', is_all_day: true, start_date: '2026-11-18', end_date: '2026-11-19', variant: 'mine', badge: { label: 'Leadli', kind: 'connector' } }
      ] });
      const bar = grid.querySelector('.lex-cal-allday-bar');
      expect(bar.querySelector('.lex-cal-badge')).toBeNull();
      expect(bar.getAttribute('aria-label')).toContain('Leadli');
    });
  });

  describe('grid edges (calendar screenshots, 2026-11-18)', () => {
    const css = read('css/lex-calendar-grid.css').replace(/\/\*[\s\S]*?\*\//g, '');
    // Every rule whose selector list ends with `selector`, joined.
    const rule = (selector) => {
      const out = [];
      for (let at = css.indexOf(selector + ' {'); at !== -1; at = css.indexOf(selector + ' {', at + 1)) {
        out.push(css.slice(at, css.indexOf('}', at)));
      }
      return out.join('\n');
    };

    test('the scrollbar never covers the last column: the body keeps a gutter and the rows above match it', () => {
      expect(rule('.lex-cal-body')).toMatch(/scrollbar-gutter:\s*stable/);
      expect(rule('.lex-cal-head,\n.lex-cal-allday')).toMatch(/scrollbar-gutter:\s*stable/);
      expect(rule('.lex-cal-head,\n.lex-cal-allday,\n.lex-cal-body')).toMatch(/padding-right:\s*var\(--cal-scroll-pad\)/);
    });

    test('hour labels sit inside their hour, so the top one is never cut by the all-day row', async () => {
      expect(rule('.lex-cal-hour span')).not.toMatch(/top:\s*-/);
      const { grid } = await mount({ timeZone: 'UTC', days: ['2026-11-18'], items: [] });
      const labels = [...grid.querySelectorAll('.lex-cal-hour span')].map((n) => n.textContent);
      expect(labels.slice(0, 2)).toEqual(['12 AM', '1 AM']);
      expect(labels[8]).toBe('8 AM');
    });
  });
});

describe('lex-calendar-grid tasks', () => {
  const task = (n, day) => ({ id: 'task-' + n, kind: 'task', title: 'Task ' + n, detail: 'Ellis estate', is_all_day: true,
    start_date: day, end_date: '2026-11-19', readOnly: true, variant: 'mine', badge: { label: 'Task', kind: 'task' } });
  const week = ['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'];

  test('the week shows three of a day\'s five tasks, styled as tasks, and "+2 tasks" opens that day', async () => {
    const { w, grid } = await mount({ timeZone: 'UTC', view: 'week', days: week,
      items: [1, 2, 3, 4, 5].map((n) => task(n, '2026-11-18')) });
    expect(grid.querySelectorAll('.lex-cal-allday-bar.lex-cal-event--task[data-cal-key]')).toHaveLength(3);
    expect(grid.querySelector('.lex-cal-allday-bar .lex-cal-event-detail').textContent).toBe('Ellis estate');
    const more = grid.querySelector('.lex-cal-task-more');
    expect(more.textContent.trim()).toBe('+2 tasks');
    expect(more.style.getPropertyValue('--cal-col-start')).toBe('4');
    const days = [];
    grid.addEventListener('lex-calendar-day', (e) => days.push(e.detail.day));
    more.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    expect(days).toEqual(['2026-11-18']);
  });

  test('the day view lists every task; the month view keeps the same "+N tasks" rule', async () => {
    const items = [1, 2, 3, 4, 5].map((n) => task(n, '2026-11-18'));
    const day = await mount({ timeZone: 'UTC', view: 'day', days: ['2026-11-18'], items });
    expect(day.grid.querySelectorAll('.lex-cal-event--task[data-cal-key]')).toHaveLength(5);
    expect(day.grid.querySelector('.lex-cal-task-more')).toBeNull();
    const monthDays = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10));
    const month = await mount({ timeZone: 'UTC', view: 'month', days: monthDays, items, monthCapacity: 10 });
    const cell = month.grid.querySelector('.lex-cal-month-cell[data-day="2026-11-18"], [role="gridcell"][data-day="2026-11-18"]');
    expect(cell.querySelectorAll('.lex-cal-event--task[data-cal-key]')).toHaveLength(3);
    expect(cell.querySelector('.lex-cal-task-more').getAttribute('data-cal-more')).toBe('2026-11-18');
  });
});

describe('month view drawn like a wall calendar', () => {
  const monthDays = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10));

  async function mountMonth(items, now) {
    const result = await mount({ timeZone: 'UTC', days: [] });
    result.w.LanaTime.nowDate = () => new Date(now || '2026-11-18T12:00:00Z');
    Object.assign(result.grid, { view: 'month', days: monthDays, items, monthCapacity: 4 });
    await new Promise((resolve) => result.w.setTimeout(resolve, 0));
    return result;
  }

  test('a multi-day item is one bar spanning its days; a timed item is a dot, a short time and the title', async () => {
    const { grid } = await mountMonth([
      { id: 'trial', title: 'Trial', is_all_day: true, start_date: '2026-11-19', end_date: '2026-11-22', variant: 'mine', sourceSlot: 3 },
      { id: 'call', title: 'Client call', start: '2026-11-20T08:00:00Z', end: '2026-11-20T08:30:00Z', variant: 'mine', sourceSlot: 0 }
    ]);
    const bars = grid.querySelectorAll('.lex-cal-month-item--bar');
    expect(bars).toHaveLength(1);
    expect(bars[0].closest('[data-day]').getAttribute('data-day')).toBe('2026-11-19');
    expect(bars[0].style.getPropertyValue('--cal-col-span')).toBe('3');
    expect(bars[0].classList.contains('lex-cal-src-3')).toBe(true);
    const row = grid.querySelector('.lex-cal-month-item--row');
    expect(row.querySelector('.lex-cal-month-dot')).not.toBeNull();
    expect(row.querySelector('.lex-cal-event-time').textContent).toBe('8am');
    expect(row.querySelector('.lex-cal-event-title').textContent).toBe('Client call');
    // The row sits under the bar, on the second lane.
    expect(row.style.getPropertyValue('--cal-lane')).toBe('2');
  });

  test('the text on a bar is dark or light from its actual color, and again when the theme changes', async () => {
    const { w, grid } = await mountMonth([
      { id: 'amber', title: 'Filing', is_all_day: true, start_date: '2026-11-19', end_date: '2026-11-20', variant: 'mine', sourceSlot: 4 },
      { id: 'violet', title: 'Trial', is_all_day: true, start_date: '2026-11-23', end_date: '2026-11-24', variant: 'mine', sourceSlot: 3 }
    ]);
    // The browser's computed colors (jsdom does not resolve custom properties).
    let fills = { 4: 'rgb(247, 144, 9)', 3: 'color(srgb 0.486 0.227 0.929)' };
    const real = w.getComputedStyle.bind(w);
    w.getComputedStyle = (node) => {
      const slot = [...node.classList].map((c) => /^lex-cal-src-(\d)$/.exec(c)).filter(Boolean)[0];
      if (slot) return { backgroundColor: fills[slot[1]], getPropertyValue: () => '' };
      if (node === grid) return { getPropertyValue: (name) => ({ '--cal-ink-dark': ' #000000', '--cal-ink-light': ' #FFFFFF' })[name] || '' };
      return real(node);
    };
    grid.items = grid.items.slice();
    await new Promise((resolve) => w.setTimeout(resolve, 0));
    const ink = (slot) => grid.querySelector('.lex-cal-month-item--bar.lex-cal-src-' + slot).getAttribute('data-ink');
    expect(ink(4)).toBe('dark');
    expect(ink(3)).toBe('light');
    // Dark mode swaps the palette; the grid reads the colors again.
    fills = { 4: 'rgb(30, 33, 30)', 3: 'rgb(253, 176, 34)' };
    w.document.dispatchEvent(new w.CustomEvent('lex-theme-change', { detail: { theme: 'dark' } }));
    expect(ink(4)).toBe('light');
    expect(ink(3)).toBe('dark');
  });

  test('today is marked; past days and ended items are faded', async () => {
    const { grid } = await mountMonth([
      { id: 'old', title: 'Done', start: '2026-11-17T09:00:00Z', end: '2026-11-17T10:00:00Z', variant: 'mine' },
      { id: 'new', title: 'Later', start: '2026-11-18T15:00:00Z', end: '2026-11-18T16:00:00Z', variant: 'mine' }
    ]);
    const today = grid.querySelector('.lex-cal-month-cell--today');
    expect(today.getAttribute('data-day')).toBe('2026-11-18');
    expect(today.querySelector('.lex-cal-month-date').getAttribute('aria-current')).toBe('date');
    expect(grid.querySelector('[data-day="2026-11-17"]').classList.contains('lex-cal-month-cell--past')).toBe(true);
    const titles = (sel) => Array.from(grid.querySelectorAll(sel)).map((n) => n.querySelector('.lex-cal-event-title').textContent);
    expect(titles('.lex-cal-month-item--past')).toEqual(['Done']);
  });

  test('a day number opens that day, empty space asks for a new event, an item opens itself', async () => {
    const { w, grid } = await mountMonth([{ id: 'call', title: 'Call', start: '2026-11-20T08:00:00Z', end: '2026-11-20T09:00:00Z', variant: 'mine' }]);
    const seen = [];
    ['lex-calendar-day', 'lex-calendar-create', 'lex-calendar-open'].forEach((type) => grid.addEventListener(type, (e) => seen.push([type, e.detail.day || e.detail.item.id])));
    const cell = grid.querySelector('[data-day="2026-11-20"]');
    cell.querySelector('.lex-cal-month-date').click();
    cell.querySelector('.lex-cal-month-items').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    cell.querySelector('.lex-cal-month-item').click();
    expect(seen).toEqual([['lex-calendar-day', '2026-11-20'], ['lex-calendar-create', '2026-11-20'], ['lex-calendar-open', 'call']]);
  });

  test('a full day shows "+N more"', async () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ id, title: id, start: `2026-11-20T1${i}:00:00Z`, end: `2026-11-20T1${i}:30:00Z`, variant: 'mine' }));
    const { grid } = await mountMonth(items);
    const cell = grid.querySelector('[data-day="2026-11-20"]');
    expect(cell.querySelectorAll('.lex-cal-month-item')).toHaveLength(3);
    expect(cell.querySelector('.lex-cal-month-more').textContent).toBe('+3 more');
  });
});
