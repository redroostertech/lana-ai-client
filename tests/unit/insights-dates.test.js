'use strict';

// The four Insights date formats (js/shared/insights-dates.js).

const path = require('path');
const D = require(path.join(__dirname, '../../src/js/shared/insights-dates.js'));

const NY = { timeZone: 'America/New_York' };

describe('the four formats', () => {
  test('month: "Jan 2026"', () => {
    expect(D.month('2026-01-01')).toBe('Jan 2026');
    // A month bucket the server starts at firm midnight (05:00Z) stays in its month.
    expect(D.month('2026-11-01T04:00:00.000Z', NY)).toBe('Nov 2026');
  });
  test('day: "Jan 1, 2026"', () => {
    expect(D.day('2026-01-01')).toBe('Jan 1, 2026');
    expect(D.day('2026-11-29T03:00:00Z', NY)).toBe('Nov 28, 2026');
  });
  test('weekday: "Sun, Jan 4, 2026"', () => {
    expect(D.weekday('2026-01-04')).toBe('Sun, Jan 4, 2026');
    expect(D.weekday('2026-01-05')).toBe('Mon, Jan 5, 2026');
  });
  test('dateTime: "Wed, Jan 7, 2026 12:08 PM EST", in the firm zone', () => {
    expect(D.dateTime('2026-01-07T17:08:00Z', NY)).toBe('Wed, Jan 7, 2026 12:08 PM EST');
    expect(D.dateTime('2026-07-07T16:08:00Z', NY)).toBe('Tue, Jul 7, 2026 12:08 PM EDT');
    // A timestamp with no zone is UTC; midnight reads 12, not 0.
    expect(D.dateTime('2026-01-07T05:00:00', NY)).toBe('Wed, Jan 7, 2026 12:00 AM EST');
    // A plain day has no time.
    expect(D.dateTime('2026-01-07', NY)).toBe('Wed, Jan 7, 2026');
  });
});

describe('plain days never shift with the zone', () => {
  test.each(['Pacific/Honolulu', 'Asia/Tokyo', 'America/New_York'])('%s', (timeZone) => {
    expect(D.day('2026-03-01', { timeZone })).toBe('Mar 1, 2026');
    expect(D.month('2026-03-01', { timeZone })).toBe('Mar 2026');
  });
});

test('the firm zone comes from Lex.Utils, else UTC', () => {
  const g = globalThis;
  const before = g.Lex;
  try {
    g.Lex = { Utils: { getFirmTimezone: () => 'America/New_York' } };
    expect(D.day('2026-11-29T03:00:00Z')).toBe('Nov 28, 2026');
    g.Lex = undefined;
    expect(D.day('2026-11-29T03:00:00Z')).toBe('Nov 29, 2026');
  } finally {
    g.Lex = before;
  }
});

test('not a date gives nothing', () => {
  [null, undefined, '', 'soon', '2026-13-45x', NaN].forEach((value) => {
    expect(D.month(value)).toBe('');
    expect(D.day(value)).toBe('');
    expect(D.dateTime(value)).toBe('');
  });
});

test('dayRange: both days, or one when they match', () => {
  expect(D.dayRange('2026-11-23', '2026-11-29')).toBe('Nov 23, 2026 - Nov 29, 2026');
  expect(D.dayRange('2026-11-29', '2026-11-29')).toBe('Nov 29, 2026');
  expect(D.dayRange('', '2026-11-29')).toBe('Nov 29, 2026');
});
