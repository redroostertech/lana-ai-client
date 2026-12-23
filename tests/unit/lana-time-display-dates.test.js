'use strict';

// The four display date formats on LanaTime (js/time-utils.js).

const path = require('path');
require(path.join(__dirname, '../../src/js/time-utils.js'));
const L = globalThis.LanaTime;
const NY = { timeZone: 'America/New_York' };

describe('the four formats', () => {
  test('formatMonth: "Jan 2026"', () => {
    expect(L.formatMonth('2026-01-01')).toBe('Jan 2026');
    // A month bucket the server starts at firm midnight (04:00Z) stays in its month.
    expect(L.formatMonth('2026-11-01T04:00:00.000Z', NY)).toBe('Nov 2026');
  });
  test('formatDay: "Jan 1, 2026"', () => {
    expect(L.formatDay('2026-01-01')).toBe('Jan 1, 2026');
    expect(L.formatDay('2026-11-29T03:00:00Z', NY)).toBe('Nov 28, 2026');
  });
  test('formatWeekday: "Sun, Jan 4, 2026"', () => {
    expect(L.formatWeekday('2026-01-04')).toBe('Sun, Jan 4, 2026');
    expect(L.formatWeekday('2026-01-05')).toBe('Mon, Jan 5, 2026');
  });
  test('formatMoment: "Wed, Jan 7, 2026 12:08 PM EST", in the given zone', () => {
    expect(L.formatMoment('2026-01-07T17:08:00Z', NY)).toBe('Wed, Jan 7, 2026 12:08 PM EST');
    expect(L.formatMoment('2026-07-07T16:08:00Z', NY)).toBe('Tue, Jul 7, 2026 12:08 PM EDT');
    // A timestamp with no zone is UTC; midnight reads 12, not 0.
    expect(L.formatMoment('2026-01-07T05:00:00', NY)).toBe('Wed, Jan 7, 2026 12:00 AM EST');
    expect(L.formatMoment('2026-01-07T05:00:00+00:00', NY)).toBe('Wed, Jan 7, 2026 12:00 AM EST');
    // A plain day has no time.
    expect(L.formatMoment('2026-01-07', NY)).toBe('Wed, Jan 7, 2026');
  });
});

describe('days never shift with the zone', () => {
  test.each(['Pacific/Honolulu', 'Asia/Tokyo', 'America/New_York'])('a plain day in %s', (timeZone) => {
    expect(L.formatDay('2026-03-01', { timeZone })).toBe('Mar 1, 2026');
    expect(L.formatMonth('2026-03-01', { timeZone })).toBe('Mar 2026');
  });
  test('a UTC-midnight date column is its calendar day; a moment keeps the instant', () => {
    expect(L.formatDay('2026-11-29T00:00:00.000Z', NY)).toBe('Nov 29, 2026');
    expect(L.formatDay('2026-11-29T00:00:00+00:00', NY)).toBe('Nov 29, 2026');
    expect(L.formatMoment('2026-11-29T00:00:00.000Z', NY)).toBe('Sat, Nov 28, 2026 7:00 PM EST');
  });
});

test("a moment shows in the person's zone (Lex.Utils.getOrganizationTimezone), never the firm's; else UTC", () => {
  const before = globalThis.Lex;
  try {
    globalThis.Lex = { Utils: { getOrganizationTimezone: () => 'America/New_York', getFirmTimezone: () => 'Asia/Tokyo' } };
    expect(L.formatDay('2026-11-29T03:00:00Z')).toBe('Nov 28, 2026');
    globalThis.Lex = undefined;
    expect(L.formatDay('2026-11-29T03:00:00Z')).toBe('Nov 29, 2026');
  } finally {
    globalThis.Lex = before;
  }
});

test('not a date gives nothing', () => {
  [null, undefined, '', 'soon', '2026-02-31', NaN].forEach((value) => {
    expect(L.formatMonth(value)).toBe('');
    expect(L.formatDay(value)).toBe('');
    expect(L.formatMoment(value)).toBe('');
  });
});

test('formatDayRange and formatUtcDayRange: both days in full', () => {
  expect(L.formatDayRange('2026-11-23', '2026-11-29')).toBe('Nov 23, 2026 - Nov 29, 2026');
  expect(L.formatDayRange('2026-11-29', '2026-11-29')).toBe('Nov 29, 2026');
  expect(L.formatDayRange('', '2026-11-29')).toBe('Nov 29, 2026');
  expect(L.formatUtcDayRange('2026-11-10T00:00:00.000Z', '2026-11-16T23:59:59.999Z')).toBe('Nov 10, 2026 - Nov 16, 2026');
});
