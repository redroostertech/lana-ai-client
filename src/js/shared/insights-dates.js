/**
 * Insights dates (pure, no DOM): the four date formats every dashboard,
 * metric detail and report uses, so dates read the same everywhere.
 *
 *   month(v)    "Jan 2026"                        a month (chart buckets, month bars)
 *   day(v)      "Jan 1, 2026"                     a day (periods, as-of days, records)
 *   weekday(v)  "Mon, Jan 4, 2026"                a day where the weekday matters
 *   dateTime(v) "Mon, Jan 7, 2026 12:08 PM EST"   a moment (last synced, run at)
 *
 * A plain day ("2026-01-04") is a calendar day and never shifts. A moment
 * (an ISO timestamp or Date) is shown in the firm's time zone
 * (Lex.Utils.getFirmTimezone), the zone report periods are bounded in.
 * Anything that is not a date gives ''. No regex (per Lex rules).
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.InsightsDates = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  var DIGITS = '0123456789';

  // "YYYY-MM-DD" exactly (a calendar day with no time).
  function isPlainDay(value) {
    if (typeof value !== 'string' || value.length !== 10 || value.charAt(4) !== '-' || value.charAt(7) !== '-') return false;
    for (var i = 0; i < 10; i += 1) {
      if (i === 4 || i === 7) continue;
      if (DIGITS.indexOf(value.charAt(i)) === -1) return false;
    }
    return true;
  }

  function firmZone(options) {
    if (options && options.timeZone) return String(options.timeZone);
    var utils = root && root.Lex && root.Lex.Utils;
    var zone = utils && typeof utils.getFirmTimezone === 'function' ? utils.getFirmTimezone() : '';
    return zone || 'UTC';
  }

  // { date, zone } for a value, or null. A plain day is read at noon UTC
  // and formatted in UTC, so it is the same day in every zone.
  function resolve(value, options) {
    if (value === null || value === undefined || value === '') return null;
    if (isPlainDay(value)) return { date: new Date(value + 'T12:00:00Z'), zone: 'UTC', plain: true };
    var date = value instanceof Date ? new Date(value.getTime()) : null;
    if (!date && typeof value === 'string') {
      // A timestamp with no zone is UTC, as the API sends it.
      var text = value;
      var t = text.indexOf('T');
      if (t !== -1) {
        var tail = text.substring(t + 1);
        var last = tail.charAt(tail.length - 1);
        if (last !== 'Z' && last !== 'z' && tail.indexOf('+') === -1 && tail.indexOf('-') === -1) text += 'Z';
      }
      date = new Date(text);
    }
    if (!date && typeof value === 'number') date = new Date(value);
    if (!date || !isFinite(date.getTime())) return null;
    return { date: date, zone: firmZone(options), plain: false };
  }

  function parts(found, fields) {
    var out = {};
    new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: found.zone }, fields)).formatToParts(found.date).forEach(function (part) {
      out[part.type] = part.value;
    });
    return out;
  }

  /** "Jan 2026" */
  function month(value, options) {
    var found = resolve(value, options);
    if (!found) return '';
    var p = parts(found, { month: 'short', year: 'numeric' });
    return p.month + ' ' + p.year;
  }

  /** "Jan 1, 2026" */
  function day(value, options) {
    var found = resolve(value, options);
    if (!found) return '';
    var p = parts(found, { month: 'short', day: 'numeric', year: 'numeric' });
    return p.month + ' ' + p.day + ', ' + p.year;
  }

  /** "Mon, Jan 4, 2026" */
  function weekday(value, options) {
    var found = resolve(value, options);
    if (!found) return '';
    var p = parts(found, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    return p.weekday + ', ' + p.month + ' ' + p.day + ', ' + p.year;
  }

  /** "Mon, Jan 7, 2026 12:08 PM EST" (a plain day has no time: the weekday format). */
  function dateTime(value, options) {
    var found = resolve(value, options);
    if (!found) return '';
    if (found.plain) return weekday(value, options);
    var p = parts(found, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short' });
    return p.weekday + ', ' + p.month + ' ' + p.day + ', ' + p.year + ' '
      + p.hour + ':' + p.minute + ' ' + String(p.dayPeriod || '').toUpperCase() + ' ' + p.timeZoneName;
  }

  /** "Jan 1, 2026 - Jan 31, 2026" (one day when both ends match), else ''. */
  function dayRange(start, end, options) {
    var a = day(start, options);
    var b = day(end, options);
    if (!a || !b) return a || b || '';
    return a === b ? a : a + ' - ' + b;
  }

  return { month: month, day: day, weekday: weekday, dateTime: dateTime, dayRange: dayRange, isPlainDay: isPlainDay };
});
