/**
 * The mini month in the calendar's left rail: the month title, previous and
 * next arrows, and a 6 x 7 grid of days (today circled, the days the big
 * grid shows marked). Choosing a day calls onPick(day). The grid itself comes
 * from js/calendar/calendar-mini-month.model.js; styles in css/calendar.css.
 *
 *   var mini = LanaCalendarMiniMonth.create(node, { onPick: function (day) {} });
 *   mini.update({ month: '2026-12', today: '2026-12-18', shown: [...days] });
 */
(function (global) {
  'use strict';

  function create(node, options) {
    var Model = global.LanaCalendarMiniMonthModel;
    var opts = options || {};
    var current = { month: '', today: '', shown: [] };

    function render() {
      var g = Model.grid(current);
      var heads = g.weekdays.map(function (d) { return '<span class="cal-mini-weekday" aria-hidden="true">' + d + '</span>'; }).join('');
      var weeks = g.weeks.map(function (week) {
        return '<div class="cal-mini-week" role="row">' + week.map(function (cell) {
          var classes = ['cal-mini-day'];
          if (cell.outside) classes.push('cal-mini-day--outside');
          if (cell.today) classes.push('cal-mini-day--today');
          if (cell.shown) classes.push('cal-mini-day--shown');
          return '<button type="button" role="gridcell" class="' + classes.join(' ') + '" data-mini-day="' + cell.day + '"'
            + (cell.today ? ' aria-current="date"' : '') + (cell.shown ? ' aria-selected="true"' : '')
            + ' aria-label="' + cell.day + '">' + cell.date + '</button>';
        }).join('') + '</div>';
      }).join('');
      node.innerHTML = '<div class="cal-mini-head">'
        + '<span class="cal-mini-title" aria-live="polite">' + g.title + '</span>'
        + '<lex-btn variant="ghost" size="sm" icon leading-icon="chevron-left" aria-label="Previous month" data-mini-step="-1"></lex-btn>'
        + '<lex-btn variant="ghost" size="sm" icon leading-icon="chevron-right" aria-label="Next month" data-mini-step="1"></lex-btn>'
        + '</div>'
        + '<div class="cal-mini-grid" role="grid" aria-label="' + g.title + '">'
        + '<div class="cal-mini-week cal-mini-week--head">' + heads + '</div>' + weeks + '</div>';
    }

    node.addEventListener('click', function (e) {
      var target = e.target && e.target.closest ? e.target : null;
      if (!target) return;
      var step = target.closest('[data-mini-step]');
      if (step) {
        current.month = Model.shiftMonth(current.month, Number(step.getAttribute('data-mini-step')));
        render();
        return;
      }
      var day = target.closest('[data-mini-day]');
      if (day && typeof opts.onPick === 'function') opts.onPick(day.getAttribute('data-mini-day'));
    });

    return {
      /** Show a month: { month ('YYYY-MM' or a day), today, shown }. */
      update: function (next) {
        current = {
          month: Model.monthKey(next && next.month),
          today: (next && next.today) || '',
          shown: (next && next.shown) || []
        };
        render();
      },
      month: function () { return current.month; }
    };
  }

  var api = { create: create };
  global.LanaCalendarMiniMonth = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
