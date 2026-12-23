/**
 * Calendar event drawer model: the form values for a new or existing LANA
 * event, the request body they become, which invitations changed, and the
 * words for a conflict warning. Pure, so it is unit tested. The backend
 * decides who may change what and answers 409 CALENDAR_CONFLICT; nothing
 * here widens that.
 *
 * Times: the form holds a plain day and a wall time ("HH:MM") in the event's
 * own time zone; the request carries ISO instants plus that zone. An all-day
 * event runs from the first day's local midnight to the midnight after its
 * last day.
 */
(function (global) {
  'use strict';

  var DEFAULT_MINUTES = 60;
  var LINK_TYPES = ['matter', 'workspace', 'task'];

  function time() {
    var T = global.LanaTime;
    if (!T) throw new Error('LanaTime (js/time-utils.js) must load before calendar-event-form.model.js');
    return T;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** "HH:MM" for minutes after midnight (rounded down to the minute). */
  function hhmm(minutes) {
    var m = Math.max(0, Math.min(24 * 60 - 1, Math.floor(Number(minutes) || 0)));
    return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
  }

  /** Minutes after midnight from "HH:MM", or NaN. */
  function minutesOf(text) {
    var match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
    if (!match) return NaN;
    var h = Number(match[1]);
    var m = Number(match[2]);
    return h < 24 && m < 60 ? h * 60 + m : NaN;
  }

  function wallOf(instant, zone) {
    return time().wallClockInTimeZone(instant, zone);
  }

  var DEFAULT_START_MINUTES = 9 * 60;

  // The work day the grid shows (calendar-layout.js), Monday to Friday.
  function workDay() {
    var L = global.LanaCalendarLayout;
    return {
      start: L && Number.isFinite(L.WORKDAY_START_MINUTES) ? L.WORKDAY_START_MINUTES : 8 * 60,
      end: L && Number.isFinite(L.WORKDAY_END_MINUTES) ? L.WORKDAY_END_MINUTES : 18 * 60
    };
  }

  function isWeekday(day) {
    var weekday = new Date(day + 'T12:00:00Z').getUTCDay();
    return weekday >= 1 && weekday <= 5;
  }

  /**
   * Where a new event starts when no slot was clicked: on today during the
   * work day, the next half hour; before it, 9 AM today; after it (or on a
   * weekend), 9 AM the next work day. On any other selected day, 9 AM.
   * keepDay (a day the person clicked): never moves to another day; outside
   * the work day it is 9 AM on that day.
   */
  function defaultStart(selectedDay, zone, now, keepDay) {
    var T = time();
    var wall = wallOf(now || T.nowDate(), zone) || { day: selectedDay, minutes: 0 };
    var day = selectedDay || wall.day;
    if (day !== wall.day) return { day: day, minutes: DEFAULT_START_MINUTES };
    var hours = workDay();
    var next = Math.ceil(wall.minutes / 30) * 30;
    var weekday = isWeekday(day);
    if (weekday && wall.minutes >= hours.start && next < hours.end) return { day: day, minutes: next };
    if (keepDay || (weekday && wall.minutes < hours.start)) return { day: day, minutes: DEFAULT_START_MINUTES };
    var nextDay = T.addPlainDays(day, 1);
    while (!isWeekday(nextDay)) nextDay = T.addPlainDays(nextDay, 1);
    return { day: nextDay, minutes: DEFAULT_START_MINUTES };
  }

  /**
   * Values for a new event, one hour long, in the viewer's zone: at
   * `minutes` on `day` when a slot was clicked, else at defaultStart.
   * explicitDay: `day` was clicked (a month date), so it is kept.
   * `now` is for tests.
   */
  function draftForNew(input) {
    var opts = input || {};
    var zone = opts.timeZone || 'UTC';
    var T = time();
    var day;
    var start;
    if (Number.isFinite(opts.minutes)) {
      day = opts.day || T.dayInTimeZone(opts.now || T.nowDate(), zone);
      start = opts.minutes;
    } else {
      var chosen = defaultStart(opts.day, zone, opts.now, opts.explicitDay === true && !!opts.day);
      day = chosen.day;
      start = chosen.minutes;
    }
    var end = Math.min(24 * 60 - 1, start + DEFAULT_MINUTES);
    return {
      id: null,
      title: '',
      location: '',
      is_all_day: opts.allDay === true,
      start_date: day,
      start_time: hhmm(start),
      end_date: day,
      end_time: hhmm(end),
      time_zone: zone,
      attendees: [],
      visibility: 'public',
      description: '',
      links: []
    };
  }

  /**
   * Values for an existing event (GET /calendar-events/:id) in its own zone.
   * occurrence: { start, end } of the occurrence of a repeating event that
   * was opened; its times fill the form.
   */
  function draftFromEvent(detail, fallbackZone, occurrence) {
    var event = Object.assign({}, detail || {});
    if (occurrence && occurrence.start) {
      event.start_time = occurrence.start;
      event.end_time = occurrence.end || occurrence.start;
    }
    var zone = event.timezone || fallbackZone || 'UTC';
    var T = time();
    var start = wallOf(event.start_time, zone) || { day: '', minutes: 0 };
    var end = event.end_time ? wallOf(event.end_time, zone) : null;
    if (!end) end = wallOf(new Date(new Date(event.start_time).getTime() + DEFAULT_MINUTES * 60000), zone) || start;
    var endDate = end.day;
    if (event.is_all_day) {
      // Stored end is the exclusive midnight after the last day.
      endDate = end.minutes === 0 && end.day > start.day ? T.addPlainDays(end.day, -1) : end.day;
    }
    return {
      id: event.calendar_event_id || null,
      title: event.title || '',
      location: event.location || '',
      is_all_day: event.is_all_day === true,
      start_date: start.day,
      start_time: hhmm(start.minutes),
      end_date: endDate,
      end_time: hhmm(end.minutes),
      time_zone: zone,
      attendees: (event.attendees || []).filter(function (a) { return a.user_id; }).map(function (a) { return a.user_id; }),
      visibility: event.visibility === 'private' ? 'private' : 'public',
      description: event.description || '',
      links: (event.links || []).slice(),
      recurring: !!(event.series_id || event.recurrence_rule),
      can_delete: event.can_delete === true
    };
  }

  /**
   * The create/update body for form values, or { errors } naming what is
   * wrong. Only the fields the drawer edits; invitations and links go
   * through their own calls.
   */
  function toPayload(values) {
    var v = values || {};
    var T = time();
    var errors = [];
    var title = String(v.title || '').trim();
    if (!title) errors.push({ name: 'title', message: 'Give the event a title.' });
    var zone = v.time_zone || 'UTC';
    var startDay = v.start_date;
    var endDay = v.end_date || v.start_date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDay || ''))) errors.push({ name: 'start_date', message: 'Choose a start date.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(endDay || ''))) errors.push({ name: 'end_date', message: 'Choose an end date.' });
    var start;
    var end;
    if (!errors.length) {
      if (v.is_all_day) {
        if (endDay < startDay) errors.push({ name: 'end_date', message: 'The last day cannot be before the first.' });
        start = T.startOfDayInTimeZone(startDay, zone);
        end = T.startOfDayInTimeZone(T.addPlainDays(endDay, 1), zone);
      } else {
        var startMinutes = minutesOf(v.start_time);
        var endMinutes = minutesOf(v.end_time);
        if (!Number.isFinite(startMinutes)) errors.push({ name: 'start_time', message: 'Choose a start time.' });
        if (!Number.isFinite(endMinutes)) errors.push({ name: 'end_time', message: 'Choose an end time.' });
        if (!errors.length) {
          start = T.instantFromWallClock(startDay, startMinutes, zone);
          end = T.instantFromWallClock(endDay, endMinutes, zone);
          if (!(end.getTime() > start.getTime())) errors.push({ name: 'end_time', message: 'The end must be after the start.' });
        }
      }
    }
    if (errors.length) return { errors: errors };
    return {
      body: {
        title: title,
        is_all_day: v.is_all_day === true,
        timezone: zone,
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        visibility: v.visibility === 'private' ? 'private' : 'public',
        description: String(v.description || ''),
        // The API takes a string, not null: an empty one clears it.
        location: String(v.location || '').trim()
      }
    };
  }

  /**
   * Invitations to add and remove: `wanted` user ids from the form against
   * the event's current attendee rows. The organizer's own calendar is never
   * an invitation.
   */
  function attendeeChanges(wanted, current, ownerId) {
    var want = (wanted || []).filter(function (id) { return id && id !== ownerId; });
    var rows = (current || []).filter(function (row) { return row.user_id; });
    var have = rows.map(function (row) { return row.user_id; });
    return {
      add: want.filter(function (id) { return have.indexOf(id) === -1; }).map(function (id) { return { user_id: id }; }),
      remove: rows.filter(function (row) { return want.indexOf(row.user_id) === -1; }).map(function (row) { return row.id; })
    };
  }

  /** Attendee picker options: active members other than the viewer. */
  function attendeeOptions(people, viewerId) {
    return ((people && people.members) || []).filter(function (m) { return m.user_id !== viewerId; })
      .map(function (m) { return { value: m.user_id, label: m.name || m.email || 'Member', description: m.email || undefined }; });
  }

  /** Link picker options from the matters list and the person's tasks, by link type. */
  function linkOptions(matters, tasks) {
    var rows = Array.isArray(matters) ? matters : [];
    var option = function (row) { return { value: String(row.id), label: row.name || row.matter_id || 'Untitled', description: row.matter_id || undefined }; };
    var isUuid = function (value) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '')); };
    return {
      matter: rows.filter(function (row) { return isUuid(row.id) && row.matter_type !== 'workspace'; }).map(option),
      workspace: rows.filter(function (row) { return isUuid(row.id) && row.matter_type === 'workspace'; }).map(option),
      task: (Array.isArray(tasks) ? tasks : []).filter(function (t) { return isUuid(t.id); })
        .map(function (t) { return { value: String(t.id), label: t.title || 'Untitled task' }; })
    };
  }

  var LINK_LABELS = { matter: 'Matter', workspace: 'Workspace', task: 'Task' };

  function linkText(link) {
    return (LINK_LABELS[link.target_type] || 'Link') + ': ' + (link.label || 'Untitled');
  }

  /**
   * The id to read in full (GET /calendar-events/:id) for the details panel:
   * a LANA event the viewer can read. A busy block has no details and an
   * event from a connected app ("cd:" ids) has no detail endpoint; both use
   * only what the agenda gave.
   */
  function detailId(item) {
    var id = item && (item.eventId !== undefined ? item.eventId : item.id);
    if (!item || item.busy || !id) return null;
    return /^cd:/.test(String(id)) ? null : String(id);
  }

  /** The location row: from the detail, never on a busy block (like the title). */
  function detailLocation(item, detail) {
    if (!item || item.busy || !detail) return '';
    return String(detail.location || '').trim();
  }

  /**
   * The links row: every link the detail lists (the server returns only the
   * ones the viewer may read: matter, workspace, task). Before the detail
   * arrives, or for an event with no detail, the agenda's matter. A busy
   * block lists none.
   */
  function detailLinks(item, detail) {
    if (!item || item.busy) return [];
    if (detail && Array.isArray(detail.links)) return detail.links.map(linkText);
    var matter = item.matter;
    if (!matter || !(matter.name || matter.matter_id)) return [];
    return [linkText({ target_type: 'matter', label: matter.name || matter.matter_id })];
  }

  /**
   * The warning shown for a 409 CALENDAR_CONFLICT: one line per overlapping
   * block, in the viewer's zone. A block the viewer may not read says Busy.
   */
  function conflictLines(conflicts, viewerId, zone) {
    // The date as well as the time: a repeating event's clash may be months away.
    var T = time();
    var timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: zone || 'UTC', hour: 'numeric', minute: '2-digit' });
    return (conflicts || []).map(function (c) {
      var who = c.user_id === viewerId ? 'You' : (c.name || 'A coworker');
      var what = c.private || !c.title ? 'busy' : c.title;
      var when = c.is_all_day ? 'all day' : T.formatMoment(c.start, { timeZone: zone || 'UTC' }) + ' to ' + timeFmt.format(new Date(c.end));
      return who + ': ' + what + ', ' + when;
    });
  }

  /**
   * The first clashing date the 409 names (first_conflict_date, a plain day in
   * the event's zone) in words, "Tue, Dec 28, 2027", or ''.
   */
  function firstConflictText(error, zone) {
    var day = error && error.data && error.data.first_conflict_date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return '';
    // A plain day never slips: "Mon, Jan 4, 2026".
    return time().formatWeekday(String(day));
  }

  /**
   * Did the person change the event's times in the form? Only then does a
   * save send them (a repeating event's All or Following measures any move
   * from them).
   */
  function timesChanged(before, after) {
    if (!before || !after) return true;
    return ['start_date', 'start_time', 'end_date', 'end_time', 'time_zone'].some(function (name) {
      return String(before[name] || '') !== String(after[name] || '');
    }) || Boolean(before.is_all_day) !== Boolean(after.is_all_day);
  }

  /** True when an API error is the conflict warning. */
  function isConflict(error) {
    return !!(error && error.status === 409 && (error.code === 'CALENDAR_CONFLICT' || (error.data && error.data.code === 'CALENDAR_CONFLICT')));
  }

  function conflictsOf(error) {
    return (error && error.data && Array.isArray(error.data.conflicts)) ? error.data.conflicts : [];
  }

  // An invitation's answer in words (calendar_event_attendees.response_status).
  var RESPONSE_LABELS = { accepted: 'Going', tentative: 'Maybe', declined: 'Not going', needs_action: 'Not answered' };

  /**
   * Who the event is with, for the details panel: one line per invited
   * person with their answer. The viewer reads "You"; a person who is the
   * organizer (owner of the calendar) is marked so.
   */
  function attendeeLines(detail, viewerId) {
    var rows = detail && Array.isArray(detail.attendees) ? detail.attendees : [];
    var organizerId = detail && detail.organizer_user_id;
    return rows.filter(function (row) { return row && (row.user_id || row.email || row.display_name); }).map(function (row) {
      var isYou = !!(viewerId && row.user_id === viewerId);
      var name = isYou ? 'You' : (row.display_name || row.email || 'Someone');
      var organizer = !!(organizerId && row.user_id === organizerId);
      return {
        name: name,
        answer: organizer ? 'Organizer' : (RESPONSE_LABELS[row.response_status] || RESPONSE_LABELS.needs_action),
        status: organizer ? 'organizer' : (RESPONSE_LABELS[row.response_status] ? row.response_status : 'needs_action'),
        isYou: isYou
      };
    });
  }

  /**
   * The viewer may answer when they are invited and the event is not on
   * their own calendar (an organizer does not RSVP to their own event).
   */
  function canRespond(detail) {
    if (!detail || detail.my_response === null || detail.my_response === undefined) return false;
    return !(detail.calendar && detail.calendar.is_mine);
  }

  /** The page a linked matter or workspace opens (its matter code), or ''. */
  function linkHref(link) {
    if (!link || (link.target_type !== 'matter' && link.target_type !== 'workspace') || !link.matter_id) return '';
    return 'workspace-details.html?matter_id=' + encodeURIComponent(link.matter_id);
  }

  /**
   * Times on one day when everyone is free, for "Find a time": starts on
   * the half hour inside the work segments ({ top, bottom } wall minutes in
   * `zone`) where the whole meeting fits a free gap ({ start, end } ISO)
   * and has not started yet. At most `limit` (default 6), soonest first.
   * Each is { start_time: "HH:MM", end_time: "HH:MM", start: ISO, label: "9:30 AM" }.
   */
  /** "9:30 AM" for minutes after midnight. */
  function clockLabel(minutes) {
    var h = Math.floor(minutes / 60) % 24;
    var m = minutes % 60;
    return (h % 12 === 0 ? 12 : h % 12) + ':' + pad2(m) + (h < 12 ? ' AM' : ' PM');
  }

  function freeSlots(input) {
    var T = time();
    var o = input || {};
    var duration = Math.max(15, Number(o.durationMinutes) || DEFAULT_MINUTES);
    var limit = o.limit || 6;
    var now = o.now ? new Date(o.now).getTime() : T.nowDate().getTime();
    var gaps = (o.free || []).map(function (g) { return { start: new Date(g.start).getTime(), end: new Date(g.end).getTime() }; });
    var segments = (o.segments && o.segments.length) ? o.segments : [{ top: 9 * 60, bottom: 17 * 60 }];
    var out = [];
    segments.forEach(function (segment) {
      for (var m = Math.ceil(segment.top / 30) * 30; m + duration <= segment.bottom && out.length < limit; m += 30) {
        var start = T.instantFromWallClock(o.day, m, o.zone).getTime();
        var end = start + duration * 60000;
        if (!isFinite(start) || start < now) continue;
        var fits = gaps.some(function (g) { return g.start <= start && end <= g.end; });
        if (fits) out.push({ start_time: hhmm(m), end_time: hhmm(m + duration), start: new Date(start).toISOString(), label: clockLabel(m) });
      }
    });
    return out.slice(0, limit);
  }

  var api = {
    DEFAULT_MINUTES: DEFAULT_MINUTES,
    RESPONSE_LABELS: RESPONSE_LABELS,
    attendeeLines: attendeeLines,
    canRespond: canRespond,
    linkHref: linkHref,
    freeSlots: freeSlots,
    LINK_TYPES: LINK_TYPES,
    hhmm: hhmm,
    minutesOf: minutesOf,
    draftForNew: draftForNew,
    draftFromEvent: draftFromEvent,
    toPayload: toPayload,
    attendeeChanges: attendeeChanges,
    attendeeOptions: attendeeOptions,
    linkOptions: linkOptions,
    linkText: linkText,
    detailId: detailId,
    detailLocation: detailLocation,
    detailLinks: detailLinks,
    conflictLines: conflictLines,
    firstConflictText: firstConflictText,
    timesChanged: timesChanged,
    isConflict: isConflict,
    conflictsOf: conflictsOf
  };
  global.LanaCalendarEventForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
