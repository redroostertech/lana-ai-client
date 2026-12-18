/**
 * The mini month in the calendar's left rail: a 6 x 7 grid of days with
 * today circled and the days the big grid shows marked. Pure, so it is unit
 * tested; js/calendar/calendar-mini-month.js draws it.
 */
(function (global) {
  'use strict';

  function time() {
    var T = global.LanaTime;
    if (!T) throw new Error('LanaTime (js/time-utils.js) must load before calendar-mini-month.model.js');
    return T;
  }

  /** 'YYYY-MM' of a day or month value. */
  function monthKey(value) {
    return String(value || '').slice(0, 7);
  }

  /** The month `step` months from `month` ('YYYY-MM'). */
  function shiftMonth(month, step) {
    var year = Number(String(month).slice(0, 4));
    var index = Number(String(month).slice(5, 7)) - 1 + step;
    var date = new Date(Date.UTC(year, index, 1));
    return date.toISOString().slice(0, 7);
  }

  /**
   * @param {{ month: string, today?: string, shown?: string[] }} input
   *   month 'YYYY-MM' (or any day in it); shown are the days the big grid shows.
   * @returns {{ month, title, weekdays: string[], weeks: Array<Array<{ day, date, outside, today, shown }>> }}
   */
  function grid(input) {
    var T = time();
    var month = monthKey(input && input.month);
    var first = month + '-01';
    var start = T.addPlainDays(first, -T.plainDayOfWeek(first));
    var shown = (input && input.shown) || [];
    var today = (input && input.today) || '';
    var weeks = [];
    for (var w = 0; w < 6; w += 1) {
      var week = [];
      for (var d = 0; d < 7; d += 1) {
        var day = T.addPlainDays(start, w * 7 + d);
        week.push({
          day: day,
          date: Number(day.slice(8, 10)),
          outside: monthKey(day) !== month,
          today: day === today,
          shown: shown.indexOf(day) !== -1
        });
      }
      weeks.push(week);
    }
    var title = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' })
      .format(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 15)));
    return { month: month, title: title, weekdays: ['S', 'M', 'T', 'W', 'T', 'F', 'S'], weeks: weeks };
  }

  var api = { monthKey: monthKey, shiftMonth: shiftMonth, grid: grid };
  global.LanaCalendarMiniMonthModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
