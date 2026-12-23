'use strict';

/** The rail's mini month (calendar-mini-month.model.js): a 6 x 7 grid, today, shown days, month steps. */
const fs = require('fs');
const path = require('path');

new Function('window', fs.readFileSync(path.join(__dirname, '../../src/js/time-utils.js'), 'utf8'))(globalThis);
const M = require('../../src/js/calendar/calendar-mini-month.model.js');

test('six weeks from the Sunday on or before the first; other months are outside', () => {
  const g = M.grid({ month: '2026-12-18', today: '2026-12-18', shown: ['2026-12-13', '2026-12-14'] });
  expect(g.month).toBe('2026-12');
  expect(g.title).toBe('December 2026');
  expect(g.weeks).toHaveLength(6);
  expect(g.weeks.every((w) => w.length === 7)).toBe(true);
  expect(g.weeks[0][0]).toMatchObject({ day: '2026-11-29', date: 29, outside: true });
  expect(g.weeks[0][2]).toMatchObject({ day: '2026-12-01', date: 1, outside: false });
  const flat = g.weeks.flat();
  expect(flat.filter((c) => c.today).map((c) => c.day)).toEqual(['2026-12-18']);
  expect(flat.filter((c) => c.shown).map((c) => c.day)).toEqual(['2026-12-13', '2026-12-14']);
});

test('shiftMonth steps across years', () => {
  expect(M.shiftMonth('2026-12', 1)).toBe('2027-01');
  expect(M.shiftMonth('2026-01', -1)).toBe('2025-12');
  expect(M.shiftMonth('2026-12-18', -12)).toBe('2025-12');
});
