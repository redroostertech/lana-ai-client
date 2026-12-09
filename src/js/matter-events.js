/**
 * Matter events: the "Scheduled" card on a matter's Summary. Lists the
 * calendar events linked to the matter that have not ended (GET
 * /api/v1/calendar-events/matter/:matterId; the backend returns only events
 * the viewer may read), each opening on the calendar, and a Schedule action
 * that starts a new event already linked to this matter.
 *
 * rows() is pure and unit tested; mount() only fetches and renders.
 *
 *   LanaMatterEvents.mount(slotElement, matter, { zone })
 */
(function (global) {
  'use strict';

  var TYPE_LABELS = { meeting: 'Meeting', deadline: 'Deadline', hearing: 'Hearing', signing: 'Signing',
    consultation: 'Consultation', call: 'Call', reminder: 'Reminder', appointment: 'Appointment' };
  var DAY_MS = 24 * 60 * 60 * 1000;

  function time() { return global.LanaTime; }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /**
   * The events still to come, soonest first: { id, title, when, type, day, href }.
   * An all-day event lasts its whole day (its stored start is that day's
   * midnight in its own zone); a timed one until its end, else its start.
   */
  function rows(events, zone, now) {
    var T = time();
    var nowMs = now === undefined ? T.nowDate().getTime() : new Date(now).getTime();
    return (Array.isArray(events) ? events : []).map(function (e) {
      var start = new Date(e.start_time).getTime();
      if (!isFinite(start)) return null;
      var allDay = e.is_all_day === true;
      var end = allDay ? start + DAY_MS : (e.end_time ? new Date(e.end_time).getTime() : start);
      if (end <= nowMs) return null;
      var day = allDay ? T.dayInTimeZone(start, e.timezone || 'UTC') : T.dayInTimeZone(start, zone);
      var id = e.calendar_event_id || e.id;
      return {
        id: String(id || ''),
        start: start,
        title: e.title || 'Untitled event',
        when: allDay ? 'All day, ' + T.formatWeekday(day) : T.formatMoment(new Date(start), { timeZone: zone }),
        type: TYPE_LABELS[e.event_type] || '',
        day: day,
        href: 'calendar.html?view=week&date=' + encodeURIComponent(day) + (id ? '&event=' + encodeURIComponent(id) : '')
      };
    }).filter(Boolean).sort(function (a, b) { return a.start - b.start; });
  }

  /** The calendar page, opening a new event linked to this matter. */
  function scheduleHref(matter, day) {
    var params = 'new=1&view=week';
    if (day) params += '&date=' + encodeURIComponent(day);
    if (matter && matter.id) params += '&link_matter=' + encodeURIComponent(matter.id);
    if (matter && (matter.name || matter.matter_id)) params += '&link_label=' + encodeURIComponent(matter.name || matter.matter_id);
    return 'calendar.html?' + params;
  }

  function go(href) {
    if (global.Lex && global.Lex.Nav && typeof global.Lex.Nav.go === 'function') global.Lex.Nav.go(href);
    else global.location.href = href;
  }

  function render(slot, matter, list, zone, failed) {
    var body;
    if (failed) {
      body = '<lex-empty size="compact" icon="calendar" message="Events could not be loaded" description="Try again in a moment."></lex-empty>';
    } else if (!list.length) {
      body = '<lex-empty size="compact" icon="calendar" message="Nothing scheduled" description="Schedule a meeting or deadline for this matter."></lex-empty>';
    } else {
      body = '<div class="wsum-card-list mev-list">' + list.slice(0, 5).map(function (row) {
        return '<button type="button" class="mev-row" data-mev-href="' + esc(row.href) + '">'
          + '<span class="mev-title">' + esc(row.title) + '</span>'
          + (row.type ? '<span class="mev-type">' + esc(row.type) + '</span>' : '')
          + '<span class="mev-when">' + esc(row.when) + '</span></button>';
      }).join('') + '</div>'
        + (list.length > 5 ? '<button type="button" class="wsum-more wsum-more-btn" data-mev-href="calendar.html">+' + (list.length - 5) + ' more on the calendar</button>' : '');
    }
    slot.innerHTML = '<lex-card id="mevCard" heading="Scheduled" subtitle="Upcoming events for this matter">' + body
      + '<div class="mev-actions"><lex-btn id="mevScheduleBtn" variant="secondary" size="sm" leading-icon="plus">Schedule an event</lex-btn></div></lex-card>';
    var card = slot.querySelector('#mevCard');
    var today = time().dayInTimeZone(time().nowDate(), zone);
    card.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('#mevScheduleBtn')) { go(scheduleHref(matter, today)); return; }
      var row = e.target.closest && e.target.closest('[data-mev-href]');
      if (row) go(row.getAttribute('data-mev-href'));
    });
  }

  function mount(slot, matter, options) {
    if (!slot || !matter || !global.LanaCalendarApi) return Promise.resolve();
    var zone = (options && options.zone) || time().SYSTEM_TIME_ZONE;
    var calendar = global.LanaCalendarApi.create(global.api);
    // A day back, so today's all-day events are still asked for.
    var from = new Date(time().nowDate().getTime() - DAY_MS).toISOString();
    return calendar.matterEvents(matter.matter_id || matter.id, { from: from, limit: 50 }).then(function (events) {
      if (slot.isConnected) render(slot, matter, rows(events, zone), zone, false);
    }).catch(function () {
      if (slot.isConnected) render(slot, matter, [], zone, true);
    });
  }

  var api = { rows: rows, scheduleHref: scheduleHref, mount: mount };
  global.LanaMatterEvents = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
