'use strict';

/**
 * The month grid drawn like a wall calendar (calendar-layout.js monthLayout):
 * bars that span days and wrap across weeks, lanes, "+N more" per cell,
 * one-line timed rows with a short time, and past days and items.
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../../src');
new Function('window', fs.readFileSync(path.join(SRC, 'js/time-utils.js'), 'utf8'))(globalThis);
const L = require('../../src/js/calendar/calendar-layout.js');

// November 2026 starts on a Sunday: weeks are Nov 1-7, 8-14, 15-21, ...
const days = L.viewDays('month', '2026-11-18');
const NOW = new Date('2026-11-18T12:00:00Z');
const layout = (events, extra = {}) => L.monthLayout({ days, month: '2026-11-18', timeZone: 'UTC', now: NOW, events, ...extra });
const cellOf = (result, day) => result.weeks.flat().find((c) => c.day === day);
const allDay = (id, start, end) => ({ id, title: id, is_all_day: true, start_date: start, end_date: end });
const timed = (id, start, end) => ({ id, title: id, is_all_day: false, start, end });

describe('monthLayout bars', () => {
  test('an all-day event over several days is one bar per week, wrapping onto the next week', () => {
    const result = layout([allDay('trial', '2026-11-12', '2026-11-17')]); // Thu 12 to Mon 16
    const start = cellOf(result, '2026-11-12').items[0];
    expect(start).toMatchObject({ bar: true, lane: 0, segment: { span: 3, continuesBefore: false, continuesAfter: true } });
    // Covered days list it without drawing it again.
    expect(cellOf(result, '2026-11-13').items[0]).toMatchObject({ bar: true, segment: null, continuesBefore: true });
    // The next week starts a new piece.
    expect(cellOf(result, '2026-11-15').items[0].segment).toEqual({ span: 2, continuesBefore: true, continuesAfter: false });
    expect(cellOf(result, '2026-11-17').items).toEqual([]);
  });

  test('a timed event that crosses midnight is a bar too; a one-day timed event is a row', () => {
    const result = layout([
      timed('overnight', '2026-11-10T20:00:00Z', '2026-11-11T09:00:00Z'),
      timed('call', '2026-11-10T09:00:00Z', '2026-11-10T09:30:00Z')
    ]);
    const items = cellOf(result, '2026-11-10').items;
    expect(items.map((i) => [i.event.id, i.bar, i.lane])).toEqual([['overnight', true, 0], ['call', false, 1]]);
    expect(items[0].segment.span).toBe(2);
  });

  test('bars pack into the fewest lanes; timed rows take the free lanes under them', () => {
    const result = layout([
      allDay('a', '2026-11-09', '2026-11-11'), // Mon-Tue
      allDay('b', '2026-11-11', '2026-11-13'), // Wed-Thu: same lane as a
      allDay('c', '2026-11-10', '2026-11-12'), // Tue-Wed: overlaps both, second lane
      timed('m', '2026-11-09T15:00:00Z', '2026-11-09T16:00:00Z') // Monday: lane 1 is free there
    ]);
    const lane = (day, id) => cellOf(result, day).items.find((i) => i.event.id === id).lane;
    expect([lane('2026-11-09', 'a'), lane('2026-11-11', 'b'), lane('2026-11-10', 'c'), lane('2026-11-09', 'm')]).toEqual([0, 0, 1, 1]);
  });
});

describe('monthLayout overflow', () => {
  test('a day that needs more lanes than fit shows one fewer and counts the rest', () => {
    const events = ['a', 'b', 'c', 'd', 'e'].map((id, i) => timed(id, `2026-11-20T1${i}:00:00Z`, `2026-11-20T1${i}:30:00Z`));
    const cell = cellOf(layout(events, { capacity: 3 }), '2026-11-20');
    expect(cell.items.map((i) => i.event.id)).toEqual(['a', 'b']);
    expect([cell.limit, cell.more]).toEqual([2, 3]);
  });

  test('a bar hidden on a crowded day is still drawn on the days with room, in pieces', () => {
    const crowd = ['x', 'y'].map((id, i) => timed(id, `2026-11-11T0${i + 1}:00:00Z`, `2026-11-11T0${i + 1}:30:00Z`));
    const result = layout([allDay('first', '2026-11-09', '2026-11-14'), allDay('wide', '2026-11-09', '2026-11-14'), ...crowd], { capacity: 3 });
    const wed = cellOf(result, '2026-11-11');
    // Wednesday needs 4 lanes: shows 2, and "wide" (lane 1) is still there; x and y are counted.
    expect(wed.items.map((i) => i.event.id)).toEqual(['first', 'wide']);
    expect(wed.more).toBe(2);
    // Every day keeps both bars: one piece Monday to Friday.
    expect(cellOf(result, '2026-11-09').items[1].segment.span).toBe(5);
  });

  test('a bar whose lane is hidden on one day is drawn in two pieces around it', () => {
    const crowd = ['x', 'y', 'z'].map((id, i) => timed(id, `2026-11-11T0${i + 1}:00:00Z`, `2026-11-11T0${i + 1}:30:00Z`));
    const result = layout([allDay('a', '2026-11-09', '2026-11-14'), allDay('b', '2026-11-09', '2026-11-14'), allDay('c', '2026-11-09', '2026-11-14'), ...crowd], { capacity: 3 });
    // Wednesday needs 6 lanes: only lanes 0 and 1 show, "c" (lane 2) is counted there.
    expect(cellOf(result, '2026-11-11').items.map((i) => i.event.id)).toEqual(['a', 'b']);
    expect(cellOf(result, '2026-11-11').more).toBe(4);
    const c = (day) => cellOf(result, day).items.find((i) => i.event.id === 'c');
    expect(c('2026-11-09').segment).toEqual({ span: 2, continuesBefore: false, continuesAfter: true });
    expect(c('2026-11-12').segment).toEqual({ span: 2, continuesBefore: true, continuesAfter: false });
  });
});

describe('monthLayout past and today', () => {
  test('days before today and items that have ended are past', () => {
    const result = layout([
      timed('done', '2026-11-18T09:00:00Z', '2026-11-18T10:00:00Z'),
      timed('later', '2026-11-18T15:00:00Z', '2026-11-18T16:00:00Z'),
      allDay('yesterday', '2026-11-17', '2026-11-18'),
      allDay('today', '2026-11-18', '2026-11-19')
    ]);
    expect([cellOf(result, '2026-11-17').past, cellOf(result, '2026-11-18').past, cellOf(result, '2026-11-18').today]).toEqual([true, false, true]);
    const past = (day, id) => cellOf(result, day).items.find((i) => i.event.id === id).past;
    expect([past('2026-11-18', 'done'), past('2026-11-18', 'later'), past('2026-11-17', 'yesterday'), past('2026-11-18', 'today')])
      .toEqual([true, false, true, false]);
  });
});

test('shortTime: "8am", "8:30am", "12pm", "12am" on the wall clock of the zone', () => {
  expect(L.shortTime('2026-11-18T13:00:00Z', 'America/New_York')).toBe('8am');
  expect(L.shortTime('2026-11-18T13:30:00Z', 'America/New_York')).toBe('8:30am');
  expect(L.shortTime('2026-11-18T12:05:00Z', 'UTC')).toBe('12:05pm');
  expect(L.shortTime('2026-11-18T00:00:00Z', 'UTC')).toBe('12am');
});
