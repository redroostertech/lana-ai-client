'use strict';

/**
 * Collaborative calendar UI: who is invited and their answers, when the
 * viewer may answer, a linked matter's page, "Find a time" slots
 * (calendar-event-form.model.js), the matter's Scheduled card rows
 * (matter-events.js) and the calendar API calls behind them.
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../../src');
new Function('window', fs.readFileSync(path.join(SRC, 'js/time-utils.js'), 'utf8'))(globalThis);
const Form = require('../../src/js/calendar/calendar-event-form.model.js');
const MatterEvents = require('../../src/js/matter-events.js');
const CalendarApi = require('../../src/js/services/calendar-api.service.js');

const NY = 'America/New_York';
const ME = 'u-me';

describe('attendeeLines', () => {
  const detail = {
    organizer_user_id: 'u-org',
    attendees: [
      { user_id: 'u-org', display_name: 'Avery Whitfield', response_status: 'accepted' },
      { user_id: ME, display_name: 'Morgan Park', response_status: 'needs_action' },
      { user_id: 'u-3', display_name: 'Riley Chen', response_status: 'declined' },
      { user_id: 'u-4', email: 'sam@example.test', response_status: 'tentative' },
      { user_id: 'u-5', display_name: 'Odd', response_status: 'weird' }
    ]
  };

  it('names each person with their answer, the viewer as You and the organizer as such', () => {
    expect(Form.attendeeLines(detail, ME)).toEqual([
      { name: 'Avery Whitfield', answer: 'Organizer', status: 'organizer', isYou: false },
      { name: 'You', answer: 'Not answered', status: 'needs_action', isYou: true },
      { name: 'Riley Chen', answer: 'Not going', status: 'declined', isYou: false },
      { name: 'sam@example.test', answer: 'Maybe', status: 'tentative', isYou: false },
      { name: 'Odd', answer: 'Not answered', status: 'needs_action', isYou: false }
    ]);
  });

  it('is empty without a detail', () => {
    expect(Form.attendeeLines(null, ME)).toEqual([]);
  });
});

describe('canRespond', () => {
  it('lets an invitee answer an event on someone else\'s calendar', () => {
    expect(Form.canRespond({ my_response: 'needs_action', calendar: { is_mine: false } })).toBe(true);
  });
  it('never asks the organizer or someone not invited', () => {
    expect(Form.canRespond({ my_response: 'accepted', calendar: { is_mine: true } })).toBe(false);
    expect(Form.canRespond({ my_response: null, calendar: { is_mine: false } })).toBe(false);
    expect(Form.canRespond(null)).toBe(false);
  });
});

describe('linkHref', () => {
  it('opens a linked matter by its code', () => {
    expect(Form.linkHref({ target_type: 'matter', matter_id: 'MATT-00059' })).toBe('workspace-details.html?matter_id=MATT-00059');
  });
  it('has no page for a task or a matter without a code', () => {
    expect(Form.linkHref({ target_type: 'task', matter_id: 'MATT-1' })).toBe('');
    expect(Form.linkHref({ target_type: 'matter' })).toBe('');
  });
});

describe('freeSlots', () => {
  // Thu Dec 10 2026 in New York (UTC-5); everyone free 9 AM to 11 AM and 2 PM to 6 PM.
  const free = [
    { start: '2026-12-10T14:00:00.000Z', end: '2026-12-10T16:00:00.000Z' },
    { start: '2026-12-10T19:00:00.000Z', end: '2026-12-10T23:00:00.000Z' }
  ];
  const segments = [{ top: 8 * 60, bottom: 18 * 60 }];

  it('offers half-hour starts inside work hours where the whole meeting fits', () => {
    const slots = Form.freeSlots({ free, segments, day: '2026-12-10', zone: NY, durationMinutes: 60, now: '2026-12-09T12:00:00Z', limit: 10 });
    expect(slots.map((s) => s.label)).toEqual(['9:00 AM', '9:30 AM', '10:00 AM', '2:00 PM', '2:30 PM', '3:00 PM', '3:30 PM', '4:00 PM', '4:30 PM', '5:00 PM']);
    expect(slots[0]).toMatchObject({ start_time: '09:00', end_time: '10:00', start: '2026-12-10T14:00:00.000Z' });
  });

  it('skips times already past and stops at the limit', () => {
    const slots = Form.freeSlots({ free, segments, day: '2026-12-10', zone: NY, durationMinutes: 60, now: '2026-12-10T19:45:00Z', limit: 2 });
    expect(slots.map((s) => s.start_time)).toEqual(['15:00', '15:30']);
  });

  it('finds nothing when no gap holds the meeting', () => {
    expect(Form.freeSlots({ free: [], segments, day: '2026-12-10', zone: NY, durationMinutes: 30, now: '2026-12-09T00:00:00Z' })).toEqual([]);
  });
});

describe('matter Scheduled card rows', () => {
  const now = '2026-12-09T15:00:00Z';
  const events = [
    { calendar_event_id: 'CAL-2', title: 'Signing', event_type: 'signing', start_time: '2026-12-10T19:00:00Z', end_time: '2026-12-10T20:00:00Z', is_all_day: false },
    { calendar_event_id: 'CAL-1', title: 'Document Submission Deadline', event_type: 'deadline', start_time: '2026-12-11T00:00:00Z', is_all_day: true, timezone: 'UTC' },
    { calendar_event_id: 'CAL-0', title: 'Old call', start_time: '2026-12-08T15:00:00Z', end_time: '2026-12-08T16:00:00Z' },
    { calendar_event_id: 'CAL-T', title: 'Today all day', start_time: '2026-12-09T00:00:00Z', is_all_day: true, timezone: 'UTC' }
  ];

  it('keeps what has not ended, soonest first, opening each on the calendar', () => {
    const rows = MatterEvents.rows(events, NY, now);
    expect(rows.map((r) => r.id)).toEqual(['CAL-T', 'CAL-2', 'CAL-1']);
    expect(rows[1]).toMatchObject({ title: 'Signing', type: 'Signing', day: '2026-12-10',
      href: 'calendar.html?view=week&date=2026-12-10&event=CAL-2' });
    expect(rows[1].when).toMatch(/Thu, Dec 10, 2026 2:00 PM/);
    expect(rows[2]).toMatchObject({ type: 'Deadline', day: '2026-12-11', when: 'All day, Fri, Dec 11, 2026' });
  });

  it('starts a new event linked to the matter', () => {
    expect(MatterEvents.scheduleHref({ id: 'uuid-1', matter_id: 'MATT-1', name: 'Jordan & Co' }, '2026-12-09'))
      .toBe('calendar.html?new=1&view=week&date=2026-12-09&link_matter=uuid-1&link_label=Jordan%20%26%20Co');
  });
});

describe('calendar API calls', () => {
  function client() {
    const calls = [];
    const record = (method) => (url, body) => { calls.push([method, url, body]); return Promise.resolve({ data: { ok: true } }); };
    return { calls, api: { get: record('GET'), post: record('POST'), patch: record('PATCH'), delete: record('DELETE') } };
  }

  it('sends an answer, asks for free time and lists a matter\'s events', async () => {
    const c = client();
    const cal = CalendarApi.create(c.api);
    await cal.rsvp('CAL-1', 'accepted');
    await cal.freeTime({ from: 'A', to: 'B', userIds: ['u1', 'u2'], minMinutes: 60 });
    await cal.matterEvents('MATT-1', { from: '2026-12-08T00:00:00.000Z', limit: 50 });
    expect(c.calls).toEqual([
      ['POST', '/api/v1/calendar-events/CAL-1/rsvp', { response: 'accepted' }],
      ['GET', '/api/v1/calendar-events/free-time?from=A&to=B&user_ids=u1%2Cu2&min_minutes=60', undefined],
      ['GET', '/api/v1/calendar-events/matter/MATT-1?sortBy=start_time&sortOrder=asc&limit=50&start_date_gte=2026-12-08T00%3A00%3A00.000Z', undefined]
    ]);
  });
});
