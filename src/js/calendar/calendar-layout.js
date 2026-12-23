/**
 * Calendar layout: where each event sits on the day and week grid. Pure (no
 * DOM), so it is unit tested directly; lex-calendar-grid only draws what this
 * returns.
 *
 * Rules
 *   - Days are plain 'YYYY-MM-DD' values in one time zone (the agenda's
 *     time_zone, the viewer's own zone). Day boundaries are that zone's
 *     local midnights (LanaTime.startOfDayInTimeZone), so a day may be 23 or
 *     25 hours long when daylight saving time starts or ends.
 *   - Timed events are placed on the wall clock: top and bottom are minutes
 *     after local midnight (0 to 1440), so every column has the same 24 rows.
 *     On the day saving time ends, the repeated hour reads the same wall
 *     minutes twice; an event whose wall end falls before its wall start is
 *     drawn for its real length instead.
 *   - An event that crosses midnight is cut into one segment per day, marked
 *     continuesBefore / continuesAfter.
 *   - Events occupy [start, end): one ending as the next starts do not
 *     overlap. Overlapping segments share the column width: each cluster of
 *     segments that overlap (directly or through each other) is split into
 *     as many columns as it needs, and each segment takes the first free one.
 *     A very short event is drawn at least MIN_MINUTES tall and laid out at
 *     that height, so its label stays readable and nothing hides under it.
 *   - All-day events use start_date and end_date (end exclusive) when the
 *     agenda gives them, else the days their start and end fall on. They go
 *     in the all-day row as bars spanning the visible days they cover,
 *     packed into the fewest lanes.
 *
 * Times come from LanaTime (js/time-utils.js); nothing here keeps its own
 * clock or zone arithmetic.
 */
(function (global) {
  'use strict';

  var MINUTES_PER_DAY = 1440;
  var MIN_MINUTES = 15;

  function time() {
    var T = global.LanaTime;
    if (!T) throw new Error('LanaTime (js/time-utils.js) must load before calendar-layout.js');
    return T;
  }

  /** `count` plain days starting at `firstDay`. */
  function daysFrom(firstDay, count) {
    var days = [];
    for (var i = 0; i < count; i += 1) days.push(time().addPlainDays(firstDay, i));
    return days;
  }

  /** The Sunday that starts the week holding `day`. */
  function weekStart(day) {
    var dow = time().plainDayOfWeek(day);
    return Number.isFinite(dow) ? time().addPlainDays(day, -dow) : '';
  }

  /** The first day of the month holding `day`. */
  function monthStart(day) {
    return String(day || '').slice(0, 8) + '01';
  }

  /**
   * The days a view shows: one for 'day', Sunday to Saturday for 'week',
   * the firm's working days for 'workweek' (`workWeekdays`, 0 Sunday to 6
   * Saturday, from its work hours; Monday to Friday without them), and for
   * 'month' six whole weeks from the Sunday on or before the first of the
   * month (42 days, so every month has the same grid).
   */
  function viewDays(view, day, workWeekdays) {
    if (view === 'week') return daysFrom(weekStart(day), 7);
    if (view === 'workweek' && Array.isArray(workWeekdays) && workWeekdays.length) {
      return daysFrom(weekStart(day), 7).filter(function (d) { return workWeekdays.indexOf(time().plainDayOfWeek(d)) !== -1; });
    }
    if (view === 'workweek') return daysFrom(time().addPlainDays(weekStart(day), 1), 5);
    if (view === 'month') return daysFrom(weekStart(monthStart(day)), 42);
    return daysFrom(day, 1);
  }

  /** The agenda window for these days in a zone: { from, to } ISO instants. */
  function windowFor(days, timeZone) {
    var T = time();
    var first = T.startOfDayInTimeZone(days[0], timeZone);
    var after = T.startOfDayInTimeZone(T.addPlainDays(days[days.length - 1], 1), timeZone);
    return { from: first.toISOString(), to: after.toISOString() };
  }

  /** Hours in a local day: 24, or 23 / 25 when the clocks change that day. */
  function dayLengthHours(day, timeZone) {
    var T = time();
    var start = T.startOfDayInTimeZone(day, timeZone).getTime();
    var next = T.startOfDayInTimeZone(T.addPlainDays(day, 1), timeZone).getTime();
    return Math.round((next - start) / T.MS_PER_HOUR);
  }

  function ms(value) {
    var t = new Date(value).getTime();
    return Number.isFinite(t) ? t : NaN;
  }

  // Inclusive first and exclusive last plain day an all-day event covers.
  function allDaySpan(event, timeZone) {
    var T = time();
    var startDay = event.start_date || T.dayInTimeZone(event.start, timeZone);
    var endDay = event.end_date || '';
    if (!endDay) {
      var endWall = event.end ? T.wallClockInTimeZone(event.end, timeZone) : null;
      endDay = endWall ? (endWall.minutes > 0 ? T.addPlainDays(endWall.day, 1) : endWall.day) : '';
    }
    if (!endDay || endDay <= startDay) endDay = T.addPlainDays(startDay, 1);
    return { startDay: startDay, endDay: endDay };
  }

  var DAY_TASK_LIMIT = 3;

  /**
   * At most `max` tasks (items of kind 'task') per day; a day with more
   * keeps its first `max` in the given order and gets one item of kind
   * 'task-more' ("+N tasks") for the rest, which opens that day. Every other
   * item passes through unchanged.
   *
   * @param {Array<Object>} events - grid items (tasks: all-day, one day each)
   * @param {{ timeZone?: string, max?: number }} [options]
   * @returns {Array<Object>}
   */
  function limitDayTasks(events, options) {
    var T = time();
    var opts = options || {};
    var timeZone = opts.timeZone || T.SYSTEM_TIME_ZONE;
    var max = Number.isFinite(opts.max) ? Math.max(0, Math.floor(opts.max)) : DAY_TASK_LIMIT;
    var seen = {};
    var hidden = {};
    var order = [];
    var kept = (events || []).filter(function (event) {
      if (!event || event.kind !== 'task') return true;
      var day = allDaySpan(event, timeZone).startDay;
      seen[day] = (seen[day] || 0) + 1;
      if (seen[day] <= max) return true;
      if (!hidden[day]) order.push(day);
      hidden[day] = (hidden[day] || 0) + 1;
      return false;
    });
    return kept.concat(order.map(function (day) {
      var next = T.addPlainDays(day, 1);
      return {
        id: 'task-more-' + day,
        kind: 'task-more',
        day: day,
        count: hidden[day],
        title: '+' + hidden[day] + (hidden[day] === 1 ? ' task' : ' tasks'),
        start: T.startOfDayInTimeZone(day, timeZone).toISOString(),
        end: T.startOfDayInTimeZone(next, timeZone).toISOString(),
        is_all_day: true,
        start_date: day,
        end_date: next,
        variant: 'mine',
        colorSlot: 0,
        readOnly: true
      };
    }));
  }

  // A day's "+N tasks" item sorts after everything else on that day.
  function moreLast(a, b) {
    return (a.kind === 'task-more' ? 1 : 0) - (b.kind === 'task-more' ? 1 : 0);
  }

  // The timed segment of an event on one day, or null when it does not fall there.
  function timedSegment(event, day, timeZone, dayStartMs, nextDayStartMs) {
    var T = time();
    var start = ms(event.start);
    var end = ms(event.end);
    if (!Number.isFinite(start)) return null;
    if (!Number.isFinite(end) || end < start) end = start;
    // [start, end) meets [dayStart, nextDayStart); a zero-length event is on
    // the day its instant falls in.
    var meets = end > start
      ? start < nextDayStartMs && end > dayStartMs
      : start >= dayStartMs && start < nextDayStartMs;
    if (!meets) return null;
    var continuesBefore = start < dayStartMs;
    var continuesAfter = end > nextDayStartMs;
    var top = continuesBefore ? 0 : T.wallClockInTimeZone(start, timeZone).minutes;
    var bottom;
    if (continuesAfter || end === nextDayStartMs) {
      bottom = MINUTES_PER_DAY;
    } else {
      bottom = T.wallClockInTimeZone(end, timeZone).minutes;
      var realMinutes = (end - Math.max(start, dayStartMs)) / T.MS_PER_MINUTE;
      if (bottom < top) bottom = Math.min(MINUTES_PER_DAY, top + realMinutes);
    }
    var drawnBottom = Math.min(MINUTES_PER_DAY, Math.max(bottom, top + MIN_MINUTES));
    var drawnTop = Math.min(top, drawnBottom - MIN_MINUTES);
    return {
      event: event,
      day: day,
      top: drawnTop,
      bottom: drawnBottom,
      startMinutes: top,
      endMinutes: bottom,
      continuesBefore: continuesBefore,
      continuesAfter: continuesAfter
    };
  }

  /**
   * Columns for overlapping segments of one day. Mutates each segment with
   * column (0-based) and columns (how many share its cluster).
   */
  function assignColumns(segments) {
    var sorted = segments.slice().sort(function (a, b) {
      return a.top - b.top || b.bottom - a.bottom || String(a.event.id || '').localeCompare(String(b.event.id || ''));
    });
    var cluster = [];
    var columnEnds = [];
    var clusterEnd = -1;
    function close() {
      cluster.forEach(function (seg) {
        seg.columns = columnEnds.length;
        // Use the width there is: widen into each column to the right that
        // nothing in the cluster occupies while this segment runs.
        var span = 1;
        for (var col = seg.column + 1; col < seg.columns; col += 1) {
          var taken = cluster.some(function (other) {
            return other !== seg && other.column === col && other.top < seg.bottom && seg.top < other.bottom;
          });
          if (taken) break;
          span += 1;
        }
        seg.span = span;
      });
      cluster = [];
      columnEnds = [];
    }
    sorted.forEach(function (seg) {
      if (cluster.length && seg.top >= clusterEnd) close();
      var column = -1;
      for (var i = 0; i < columnEnds.length; i += 1) {
        if (columnEnds[i] <= seg.top) { column = i; break; }
      }
      if (column === -1) { column = columnEnds.length; columnEnds.push(seg.bottom); } else { columnEnds[column] = seg.bottom; }
      seg.column = column;
      cluster.push(seg);
      clusterEnd = cluster.length === 1 ? seg.bottom : Math.max(clusterEnd, seg.bottom);
    });
    close();
    return sorted;
  }

  /**
   * Lay out events on visible days.
   *
   * @param {{ days: string[], timeZone: string, events: Array<Object> }} input
   *   events carry start, end (ISO), is_all_day, start_date, end_date and id
   * @returns {{ days: Array<{ day: string, hours: number, timed: Array<Object> }>,
   *   allDay: Array<{ event, firstColumn, span, lane, continuesBefore, continuesAfter }>,
   *   allDayLanes: number }}
   */
  function layout(input) {
    var T = time();
    var days = (input && input.days) || [];
    var timeZone = (input && input.timeZone) || T.SYSTEM_TIME_ZONE;
    var events = (input && input.events) || [];
    var bounds = days.map(function (day) {
      return {
        start: T.startOfDayInTimeZone(day, timeZone).getTime(),
        next: T.startOfDayInTimeZone(T.addPlainDays(day, 1), timeZone).getTime()
      };
    });

    var columns = days.map(function (day, index) {
      var timed = [];
      events.forEach(function (event) {
        if (event.is_all_day) return;
        var seg = timedSegment(event, day, timeZone, bounds[index].start, bounds[index].next);
        if (seg) timed.push(seg);
      });
      return {
        day: day,
        hours: Math.round((bounds[index].next - bounds[index].start) / T.MS_PER_HOUR),
        timed: assignColumns(timed)
      };
    });

    var bars = [];
    if (days.length) {
      var firstVisible = days[0];
      var afterVisible = T.addPlainDays(days[days.length - 1], 1);
      events.forEach(function (event) {
        if (!event.is_all_day) return;
        var span = allDaySpan(event, timeZone);
        if (span.endDay <= firstVisible || span.startDay >= afterVisible) return;
        var from = span.startDay < firstVisible ? firstVisible : span.startDay;
        var until = span.endDay > afterVisible ? afterVisible : span.endDay;
        var firstColumn = days.indexOf(from);
        var lastColumn = days.indexOf(T.addPlainDays(until, -1));
        if (firstColumn === -1 || lastColumn === -1) return;
        bars.push({
          event: event,
          firstColumn: firstColumn,
          span: lastColumn - firstColumn + 1,
          continuesBefore: span.startDay < firstVisible,
          continuesAfter: span.endDay > afterVisible
        });
      });
    }
    bars.sort(function (a, b) {
      return a.firstColumn - b.firstColumn || moreLast(a.event, b.event) || b.span - a.span || String(a.event.id || '').localeCompare(String(b.event.id || ''));
    });
    var laneEnds = [];
    bars.forEach(function (bar) {
      var lane = -1;
      for (var i = 0; i < laneEnds.length; i += 1) {
        if (laneEnds[i] <= bar.firstColumn) { lane = i; break; }
      }
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(0); }
      laneEnds[lane] = bar.firstColumn + bar.span;
      bar.lane = lane;
    });

    return { days: columns, allDay: bars, allDayLanes: laneEnds.length };
  }

  // The plain days a timed event covers in a zone: from the day it starts to
  // the day holding its last instant (an event ending at midnight does not
  // reach the next day).
  function timedDays(event, timeZone) {
    var T = time();
    var start = ms(event.start);
    var end = ms(event.end);
    if (!Number.isFinite(start)) return null;
    if (!Number.isFinite(end) || end < start) end = start;
    var first = T.dayInTimeZone(new Date(start), timeZone);
    var last = T.dayInTimeZone(new Date(end > start ? end - 1 : start), timeZone);
    return { startDay: first, endDay: T.addPlainDays(last, 1) };
  }

  /**
   * A short start time for a month row: "8am", "8:30am", "12pm".
   */
  function shortTime(value, timeZone) {
    var wall = time().wallClockInTimeZone(value, timeZone);
    if (!wall) return '';
    var hour = Math.floor(wall.minutes / 60);
    var minute = wall.minutes % 60;
    var h12 = hour % 12 === 0 ? 12 : hour % 12;
    return h12 + (minute ? ':' + (minute < 10 ? '0' : '') + minute : '') + (hour < 12 ? 'am' : 'pm');
  }

  // Order of bars in a week: first day, a "+N tasks" after the day's tasks,
  // longer first, all-day before timed, then by start.
  function barOrder(a, b) {
    if (a.first !== b.first) return a.first - b.first;
    return moreLast(a.event, b.event) || (b.last - b.first) - (a.last - a.first)
      || (b.event.is_all_day ? 1 : 0) - (a.event.is_all_day ? 1 : 0)
      || a.startMs - b.startMs || String(a.event.id || '').localeCompare(String(b.event.id || ''));
  }

  /**
   * Month grid: the 42 days in weeks of seven, drawn like a wall calendar.
   *   - All-day events and events that cover more than one day are bars that
   *     span the days they cover in each week (wrapping onto the next week).
   *   - Other timed events are one-line rows (dot, short time, title).
   *   - In each week every entry gets a lane (row): bars first, packed into
   *     the fewest lanes, then each day's timed rows in the free lanes.
   *   - A cell shows the lanes that fit (`capacity`); when its entries need
   *     more, one lane gives way to a "+N more" line, so "1 more" never sits
   *     beside room for that one entry. A bar is drawn only on the days its
   *     lane is shown.
   *   - Days before today and entries that have ended are marked past.
   *
   * @param {{ days: string[], month: string, timeZone: string, events: Array<Object>, capacity?: number, now?: Date }} input
   *   month is any day of the month shown ('YYYY-MM-DD'); days outside it are
   *   marked outside. capacity is how many rows fit in a cell with no "more"
   *   line (monthCapacity measures it).
   * @returns {{ weeks: Array<Array<{ day, outside, past, today, limit, more,
   *   items: Array<{ event, lane, bar, past, continuesBefore, continuesAfter,
   *     segment: { span, continuesBefore, continuesAfter }|null }> }>> }}
   *   items are the cell's shown entries by lane. A bar is listed on every day
   *   it covers; `segment` is set on the day a drawn piece of it starts.
   */
  function monthLayout(input) {
    var T = time();
    var days = (input && input.days) || [];
    var timeZone = (input && input.timeZone) || T.SYSTEM_TIME_ZONE;
    var monthKey = String((input && input.month) || days[Math.min(days.length - 1, 7)] || '').slice(0, 7);
    var capacity = input && Number.isFinite(input.capacity) ? Math.max(1, Math.floor(input.capacity)) : 4;
    var now = input && input.now ? new Date(input.now) : T.nowDate();
    var nowMs = now.getTime();
    var today = T.dayInTimeZone(now, timeZone);
    var spans = ((input && input.events) || []).map(function (event) {
      var span = event.is_all_day ? allDaySpan(event, timeZone) : timedDays(event, timeZone);
      if (!span) return null;
      var endMs = ms(event.end);
      var past = event.is_all_day || !Number.isFinite(endMs) ? span.endDay <= today : endMs <= nowMs;
      var bar = !!event.is_all_day || T.addPlainDays(span.startDay, 1) < span.endDay;
      return { event: event, startDay: span.startDay, endDay: span.endDay, startMs: ms(event.start), past: past, bar: bar };
    }).filter(Boolean);

    var weeks = [];
    for (var w = 0; w * 7 < days.length; w += 1) {
      var weekDays = days.slice(w * 7, w * 7 + 7);
      var lastDay = weekDays[weekDays.length - 1];
      var taken = weekDays.map(function () { return {}; });
      var entries = [];
      var free = function (first, last) {
        for (var lane = 0; ; lane += 1) {
          var ok = true;
          for (var c = first; c <= last; c += 1) if (taken[c][lane]) { ok = false; break; }
          if (ok) {
            for (var k = first; k <= last; k += 1) taken[k][lane] = true;
            return lane;
          }
        }
      };
      spans.filter(function (s) { return s.bar && s.startDay <= lastDay && s.endDay > weekDays[0]; }).map(function (s) {
        var first = 0;
        while (first < weekDays.length && weekDays[first] < s.startDay) first += 1;
        var last = weekDays.length - 1;
        while (last > first && weekDays[last] >= s.endDay) last -= 1;
        return { span: s, event: s.event, first: first, last: last, startMs: s.startMs };
      }).sort(barOrder).forEach(function (b) {
        b.lane = free(b.first, b.last);
        entries.push(b);
      });
      weekDays.forEach(function (day, c) {
        spans.filter(function (s) { return !s.bar && s.startDay === day; }).sort(function (a, b) {
          return moreLast(a.event, b.event) || a.startMs - b.startMs || String(a.event.id || '').localeCompare(String(b.event.id || ''));
        }).forEach(function (s) {
          entries.push({ span: s, event: s.event, first: c, last: c, lane: free(c, c), startMs: s.startMs });
        });
      });

      // Lanes shown per day: all of them when they fit, else one fewer and "more".
      var limits = weekDays.map(function (day, c) {
        var needed = 0;
        entries.forEach(function (e) { if (e.first <= c && e.last >= c) needed = Math.max(needed, e.lane + 1); });
        return needed <= capacity ? capacity : Math.max(0, capacity - 1);
      });

      weeks.push(weekDays.map(function (day, c) {
        var here = entries.filter(function (e) { return e.first <= c && e.last >= c; });
        var shown = here.filter(function (e) { return e.lane < limits[c]; }).sort(function (a, b) { return a.lane - b.lane; });
        return {
          day: day,
          outside: day.slice(0, 7) !== monthKey,
          past: day < today,
          today: day === today,
          limit: limits[c],
          more: here.length - shown.length,
          items: shown.map(function (e) {
            var s = e.span;
            var segment = null;
            if (s.bar && (c === e.first || limits[c - 1] <= e.lane)) {
              var end = c;
              while (end < e.last && limits[end + 1] > e.lane) end += 1;
              segment = {
                span: end - c + 1,
                continuesBefore: s.startDay < day,
                continuesAfter: T.addPlainDays(weekDays[end], 1) < s.endDay
              };
            }
            return {
              event: s.event,
              lane: e.lane,
              bar: s.bar,
              past: s.past,
              continuesBefore: s.startDay < day,
              continuesAfter: T.addPlainDays(day, 1) < s.endDay,
              segment: segment
            };
          })
        };
      }));
    }
    return { weeks: weeks };
  }

  /**
   * How many event rows fit in a month cell with no "more" line: the cell's
   * height less its date, over one row's height (at least 1).
   */
  function monthCapacity(cellHeight, dateHeight, rowHeight) {
    if (!(cellHeight > 0) || !(rowHeight > 0)) return 4;
    return Math.max(1, Math.floor((cellHeight - (dateHeight || 0)) / rowHeight));
  }

  // The work day when the firm's work hours are not known (the calendar
  // reads them from the Firm Handbook, js/calendar/calendar-work-hours.js).
  var WORKDAY_START_MINUTES = 8 * 60;
  var WORKDAY_END_MINUTES = 18 * 60;

  /**
   * Where a day or week grid opens, in wall minutes: about an hour before
   * now when today is shown and now is inside the work day, else the start
   * of the work day.
   */
  function initialScrollMinutes(days, timeZone, now) {
    var wall = time().wallClockInTimeZone(now === undefined ? time().nowDate() : now, timeZone);
    if (wall && (days || []).indexOf(wall.day) !== -1 && wall.minutes >= WORKDAY_START_MINUTES && wall.minutes < WORKDAY_END_MINUTES) {
      return Math.max(0, Math.floor((wall.minutes - 60) / 30) * 30);
    }
    return WORKDAY_START_MINUTES;
  }

  /**
   * The parts of a day (0 to MINUTES_PER_DAY wall minutes) outside the given
   * segments ([{ top, bottom }]): where the grid shades time outside work
   * hours. No segments: the whole day.
   */
  function complementMinutes(segments) {
    var gaps = [];
    var at = 0;
    (segments || []).slice().sort(function (a, b) { return a.top - b.top; }).forEach(function (s) {
      if (s.top > at) gaps.push({ top: at, bottom: s.top });
      at = Math.max(at, s.bottom);
    });
    if (at < MINUTES_PER_DAY) gaps.push({ top: at, bottom: MINUTES_PER_DAY });
    return gaps;
  }

  /** Minutes snapped to the nearest `step` (15 by default). */
  function snapMinutes(minutes, step) {
    var size = step || 15;
    return Math.round(Number(minutes) / size) * size;
  }

  // A wall reading with minutes outside one day carried into the next or
  // previous day.
  function carryWall(day, minutes) {
    var T = time();
    var d = day;
    var m = minutes;
    while (m >= MINUTES_PER_DAY) { m -= MINUTES_PER_DAY; d = T.addPlainDays(d, 1); }
    while (m < 0) { m += MINUTES_PER_DAY; d = T.addPlainDays(d, -1); }
    return { day: d, minutes: m };
  }

  /**
   * Where a timed event lands after a drag, on the wall clock of the zone
   * the grid shows. 'move' shifts its start by dayDelta days and
   * minuteDelta minutes and keeps its real length; 'resize' moves only its
   * end, never closer than MIN_MINUTES to the start. A day the clocks change
   * keeps the wall time (a 9 AM meeting moved across the change is still at
   * 9 AM).
   *
   * @returns {{ start: string, end: string }|null} ISO instants, or null for an unusable event
   */
  function dragResult(event, change, timeZone) {
    var T = time();
    var start = ms(event && event.start);
    var end = ms(event && event.end);
    if (!Number.isFinite(start)) return null;
    if (!Number.isFinite(end) || end < start) end = start;
    var c = change || {};
    var dayDelta = Math.round(Number(c.dayDelta) || 0);
    var minuteDelta = snapMinutes(Number(c.minuteDelta) || 0);
    if (c.mode === 'resize') {
      var endWall = T.wallClockInTimeZone(new Date(end), timeZone);
      var moved = carryWall(endWall.day, endWall.minutes + minuteDelta);
      var newEnd = T.instantFromWallClock(moved.day, moved.minutes, timeZone).getTime();
      newEnd = Math.max(newEnd, start + MIN_MINUTES * T.MS_PER_MINUTE);
      return { start: new Date(start).toISOString(), end: new Date(newEnd).toISOString() };
    }
    var startWall = T.wallClockInTimeZone(new Date(start), timeZone);
    var to = carryWall(T.addPlainDays(startWall.day, dayDelta), startWall.minutes + minuteDelta);
    var newStart = T.instantFromWallClock(to.day, to.minutes, timeZone).getTime();
    return { start: new Date(newStart).toISOString(), end: new Date(newStart + (end - start)).toISOString() };
  }

  /** Wall minutes for a pointer at `offsetY` in a column `height` pixels tall, snapped. */
  function minutesAtOffset(offsetY, height, step) {
    if (!(height > 0)) return 0;
    var raw = Math.max(0, Math.min(MINUTES_PER_DAY, (offsetY / height) * MINUTES_PER_DAY));
    return Math.min(MINUTES_PER_DAY - (step || 15), snapMinutes(raw, step));
  }

  /**
   * Hour labels for the gutter: the wall hours 0 to 23 as the zone shows
   * them on that day (labels only; rows are always the 24 wall hours).
   */
  function hourLabels(formatHour) {
    var labels = [];
    for (var h = 0; h < 24; h += 1) labels.push({ hour: h, minutes: h * 60, label: formatHour ? formatHour(h) : String(h) });
    return labels;
  }

  /** Where the "now" line goes on a day, in wall minutes, or null when now is not that day. */
  function nowMinutes(day, timeZone, now) {
    var wall = time().wallClockInTimeZone(now === undefined ? time().nowDate() : now, timeZone);
    return wall && wall.day === day ? wall.minutes : null;
  }

  var api = {
    MINUTES_PER_DAY: MINUTES_PER_DAY,
    MIN_MINUTES: MIN_MINUTES,
    daysFrom: daysFrom,
    weekStart: weekStart,
    viewDays: viewDays,
    monthStart: monthStart,
    monthLayout: monthLayout,
    shortTime: shortTime,
    limitDayTasks: limitDayTasks,
    DAY_TASK_LIMIT: DAY_TASK_LIMIT,
    monthCapacity: monthCapacity,
    initialScrollMinutes: initialScrollMinutes,
    complementMinutes: complementMinutes,
    WORKDAY_START_MINUTES: WORKDAY_START_MINUTES,
    WORKDAY_END_MINUTES: WORKDAY_END_MINUTES,
    snapMinutes: snapMinutes,
    dragResult: dragResult,
    minutesAtOffset: minutesAtOffset,
    windowFor: windowFor,
    dayLengthHours: dayLengthHours,
    layout: layout,
    assignColumns: assignColumns,
    hourLabels: hourLabels,
    nowMinutes: nowMinutes
  };
  global.LanaCalendarLayout = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
