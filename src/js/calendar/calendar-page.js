/* Calendar - page controller for calendar.html.
   Standalone page (not routed). Day, work week, week and month views of the viewer's agenda
   (LANA events, connected-app appointments and the viewer's tasks due in
   the range), with chosen coworkers' busy
   time on top. The backend decides what each viewer may see: a coworker's
   event the viewer could not open arrives as a busy block with no title.

   Layout math lives in js/calendar/calendar-layout.js (drawn by
   lex-calendar-grid), payload mapping in js/calendar/calendar-page.model.js
   and the calls in js/services/calendar-api.service.js; this file only wires
   them to the Lex components on the page. Creating, editing, moving and
   deleting LANA events is in js/calendar/calendar-event-drawer.js.

   Left rail: Create (Event, and Task when the shared task drawer is on the
   page), the mini month (js/calendar/calendar-mini-month.js), Search for
   people (adds a coworker's calendar) and the calendars with their colors
   and check boxes (js/calendar/calendar-sources.model.js; colors and hidden
   calendars are saved in the person's preferences). Header: Today, previous
   and next, the view menu, Search (LANA events) and, for people who manage
   the firm's calendar, Settings.

   Pattern: IIFE + direct init() call.
*/

(function () {
  'use strict';

  var Model = window.LanaCalendarPageModel;
  var Form = window.LanaCalendarEventForm;
  var Layout = window.LanaCalendarLayout;
  var WorkHours = window.LanaCalendarWorkHours;
  var T = window.LanaTime;
  var Sources = window.LanaCalendarSources;
  var Calendar = window.LanaCalendarApi.create(window.api);
  var editor = null;
  var mini = null;

  var state = {
    view: 'week',
    day: '',
    timeZone: '',
    coworkers: [],
    viewerId: '',
    canManage: false,
    loadSequence: 0,
    detailSequence: 0,
    agenda: null,
    openDetail: null,    // GET /calendar-events/:id of the event in the panel
    pendingOpen: '',     // ?event=: open this event once the agenda has it
    pendingNew: null,    // ?new=1&link_matter=: start an event linked to a matter
    workHours: null,     // GET /firm-handbook/work-hours (firm zone)
    people: null,        // GET /calendars/people: members, unlinked, sources
    colors: {},          // calendar key -> color slot (saved in preferences)
    hidden: [],          // calendar keys whose items are not shown (saved)
    prefsReady: false,   // the saved colors and hidden calendars have been read
    miniKey: ''          // the view and day the mini month last followed
  };

  // The days the view shows: the work week follows the firm's work hours.
  function shownDays() {
    return Layout.viewDays(state.view, state.day, WorkHours ? WorkHours.workWeekdays(state.workHours) : null);
  }

  function el(id) { return document.getElementById(id); }

  function show(node, visible) {
    if (node) node.classList.toggle('hidden', !visible);
  }

  function setText(id, value) {
    var node = el(id);
    if (node) node.textContent = value || '';
  }

  function storedUser() {
    return (window.api && window.api.user) || (window.Lex && window.Lex.Auth && window.Lex.Auth.user) || {};
  }

  function isAdmin() {
    return !!(window.Lex && window.Lex.Auth && typeof window.Lex.Auth.isAdmin === 'function' && window.Lex.Auth.isAdmin());
  }

  // The zone days are laid out in: the agenda's (the viewer's own zone, else
  // the firm's), and before the first agenda the stored person's zone.
  function currentZone() {
    if (state.timeZone) return state.timeZone;
    var utils = window.Lex && window.Lex.Utils;
    return (utils && typeof utils.getOrganizationTimezone === 'function' && utils.getOrganizationTimezone()) || T.SYSTEM_TIME_ZONE;
  }

  function notice(message) {
    setText('calNotice', message);
    show(el('calNotice'), !!message);
  }

  function readParams() {
    var params = window.Lex && window.Lex.Nav ? window.Lex.Nav.getParams() : new URLSearchParams(window.location.search);
    state.view = Model.normalizeView(params.get('view'));
    var day = params.get('date') || '';
    state.day = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : T.dayInTimeZone(T.nowDate(), currentZone());
    // From a matter: open one of its events, or schedule one linked to it.
    state.pendingOpen = params.get('event') || '';
    state.pendingNew = params.get('new') === '1'
      ? { matterId: params.get('link_matter') || '', label: params.get('link_label') || '' } : null;
    // One-shot: a refresh or Back does not open them again.
    if ((state.pendingOpen || state.pendingNew) && window.Lex && window.Lex.Nav && typeof window.Lex.Nav.updateParams === 'function') {
      window.Lex.Nav.updateParams({ event: null, 'new': null, link_matter: null, link_label: null });
    }
  }

  // A deep link's event, once the agenda that holds it has loaded.
  function openPending() {
    if (!state.pendingOpen || !state.agenda) return;
    var id = state.pendingOpen;
    state.pendingOpen = '';
    // Every item, hidden calendars included: a search match opens even when
    // its calendar is unchecked (the panel says so and offers to show it).
    var item = (state.allItems || []).filter(function (i) { return Form.detailId(i) === id; })[0];
    if (item) openEvent(item);
  }

  function writeParams() {
    if (window.Lex && window.Lex.Nav && typeof window.Lex.Nav.updateParams === 'function') {
      window.Lex.Nav.updateParams({ view: state.view, date: state.day });
    }
  }

  // The rail's calendars: My calendars and Other calendars, each a check
  // box in its color. A coworker's row can also be removed.
  function renderSources() {
    var people = state.people || {};
    var rail = Sources.build({
      sources: people.sources || [], members: people.members || [], coworkers: state.coworkers,
      colors: state.colors, hidden: state.hidden
    });
    state.colors = rail.colors;
    state.rail = rail;
    if (rail.changed) savePreferences();
    var esc = window.Lex.Utils.escapeHtml;
    function rows(list) {
      return list.map(function (entry) {
        var remove = entry.kind === 'person'
          ? '<lex-btn variant="ghost" size="sm" icon leading-icon="x" aria-label="' + esc('Remove ' + entry.label) + '" data-remove-person="' + esc(entry.userId) + '"></lex-btn>'
          : '';
        return '<li class="cal-source lex-cal-src-' + entry.slot + '">'
          + '<lex-checkbox data-source-key="' + esc(entry.key) + '" label="' + esc(entry.label) + '"' + (entry.visible ? ' checked' : '') + '></lex-checkbox>'
          + remove + '</li>';
      }).join('');
    }
    var mine = el('calSourcesMine');
    if (mine) mine.innerHTML = rows(rail.mine);
    var other = el('calSourcesOther');
    if (other) other.innerHTML = rows(rail.other);
    show(el('calSourcesOtherSection'), rail.other.length > 0);
  }

  // Colors and hidden calendars, saved whole under calendar_sources. Nothing
  // is saved before the saved ones are read, so they are never overwritten.
  function savePreferences() {
    if (!state.prefsReady || !window.api || typeof window.api.updatePreferences !== 'function') return;
    Promise.resolve(window.api.updatePreferences(Sources.toPreferences(state))).catch(function () {
      // The choice still applies on this page; it is saved next time.
    });
  }

  function preferencesFrom(response) {
    if (!response || typeof response !== 'object') return {};
    var body = response.data && typeof response.data === 'object' ? response.data : response;
    return body.preferences && typeof body.preferences === 'object' ? body.preferences : body;
  }

  function loadPreferences() {
    var api = window.api;
    var read = api && typeof api.getPreferences === 'function'
      ? Promise.resolve(api.getPreferences()).then(preferencesFrom)
      : Promise.resolve(storedUser().preferences || {});
    return read.catch(function () { return storedUser().preferences || {}; }).then(function (preferences) {
      var saved = Sources.fromPreferences(preferences);
      state.colors = saved.colors;
      state.hidden = saved.hidden;
      state.prefsReady = true;
      renderSources();
      render(state.agenda);
    });
  }

  // Search for people: members not shown yet (people from connected apps who
  // are not linked to a LANA user are listed but cannot be chosen).
  function renderPeopleSearch() {
    var picker = el('calPeopleSearch');
    if (!picker || !state.people) return;
    picker.options = Model.coworkerOptions(state.people, state.viewerId).filter(function (option) {
      return option.divider || option.disabled || state.coworkers.indexOf(option.value) === -1;
    });
  }

  function setCoworkers(ids) {
    state.coworkers = Model.selectedUserIds(ids);
    renderPeopleSearch();
    renderSources();
    load();
  }

  // The mini month follows the big grid when the view or day changes; in
  // between it stays on the month the person browsed to.
  function renderMini(days) {
    if (!mini) return;
    var key = state.view + '|' + state.day;
    var follow = key !== state.miniKey;
    state.miniKey = key;
    mini.update({ month: follow ? state.day : mini.month(), today: T.dayInTimeZone(T.nowDate(), currentZone()), shown: days });
  }

  function setView(view) {
    state.view = Model.normalizeView(view);
    var select = el('calViewSelect');
    if (select && select.value !== state.view) select.value = state.view;
  }

  // The day a new event or task starts on: the shown day, or today in the month view.
  function newItemDay() {
    return state.view === 'month' ? T.dayInTimeZone(T.nowDate(), currentZone()) : state.day;
  }

  // Search: the viewer's LANA events by title or description (the server
  // returns only events they may open). Only the latest answer is drawn.
  var searchTimer = null;
  var searchSequence = 0;

  function searchWhen(event) {
    var start = event && event.start_time;
    if (!start) return '';
    var zone = currentZone();
    var options = event.is_all_day
      ? { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }
      : { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' };
    var date = new Date(start);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-US', options).format(date) : '';
  }

  function searchNote(text) {
    setText('calSearchNote', text);
    show(el('calSearchNote'), !!text);
  }

  function runSearch(text) {
    var query = String(text || '').trim();
    var sequence = ++searchSequence;
    var list = el('calSearchResults');
    if (query.length < 2) {
      if (list) list.innerHTML = '';
      searchNote('');
      return Promise.resolve();
    }
    return Calendar.searchEvents(query).then(function (events) {
      if (sequence !== searchSequence) return;
      var rows = Array.isArray(events) ? events : [];
      var esc = window.Lex.Utils.escapeHtml;
      if (list) {
        list.innerHTML = rows.filter(function (e) { return e && e.calendar_event_id && e.start_time; }).map(function (e) {
          return '<li><button type="button" class="cal-search-result" data-search-event="' + esc(e.calendar_event_id) + '" data-search-start="' + esc(e.start_time) + '">'
            + '<span class="cal-search-when">' + esc(searchWhen(e)) + '</span>'
            + '<span class="cal-search-title">' + esc(e.title || '(No title)') + '</span></button></li>';
        }).join('');
      }
      searchNote(rows.length ? '' : 'No events match "' + query + '".');
    }).catch(function () {
      if (sequence !== searchSequence) return;
      if (list) list.innerHTML = '';
      searchNote('Search is not available right now. Try again in a moment.');
    });
  }

  // A match: the calendar moves to its day and opens it there.
  function openSearchResult(button) {
    var id = button.getAttribute('data-search-event');
    var day = T.dayInTimeZone(new Date(button.getAttribute('data-search-start')), currentZone());
    if (!id || !day) return;
    state.day = day;
    state.pendingOpen = id;
    writeParams();
    load();
  }

  // An open item whose calendar is unchecked: say so, with Show calendar.
  function showHiddenNote(item) {
    var key = item ? Sources.keyFor(item, state.viewerId) : '';
    var hidden = !!key && state.hidden.indexOf(key) !== -1;
    state.hiddenKey = hidden ? key : '';
    var rail = state.rail || { mine: [], other: [] };
    var entry = rail.mine.concat(rail.other).filter(function (e) { return e.key === key; })[0];
    setText('calDetailHiddenText', hidden ? (entry ? entry.label : 'Its calendar') + ' is hidden, so this event is not on the calendar.' : '');
    show(el('calDetailHidden'), hidden);
  }

  function showHiddenCalendar() {
    if (!state.hiddenKey) return;
    state.hidden = Sources.setVisible(state.hidden, state.hiddenKey, true);
    state.hiddenKey = '';
    savePreferences();
    renderSources();
    render(state.agenda);
    show(el('calDetailHidden'), false);
  }

  function taskDrawer() {
    var drawer = window.LanaTaskDrawer;
    return drawer && typeof drawer.openCreate === 'function' ? drawer : null;
  }

  function render(agenda) {
    var grid = el('calGrid');
    var days = shownDays();
    setText('calRangeTitle', Model.rangeTitle(days, currentZone(), state.view, state.day));
    if (!grid) return;
    grid.timeZone = currentZone();
    grid.view = state.view;
    grid.days = days;
    var hours = WorkHours && state.view !== 'month' ? WorkHours.segmentsForDays(state.workHours, days, currentZone()) : null;
    grid.workHours = hours;
    grid.scrollMinutes = hours ? WorkHours.scrollMinutes(hours, days, currentZone()) : null;
    renderMini(days);
    // Each item in its calendar's color; hidden calendars are left out.
    var items = agenda ? Model.toGridItems(agenda, state.viewerId).concat(Model.taskGridItems(agenda)) : [];
    state.allItems = Sources.decorate(items, state.viewerId, state.colors);
    grid.items = Sources.filter(state.allItems, state.hidden);
    setText('calZoneNote', agenda ? Model.zoneNote(agenda) : '');
  }

  function load() {
    var sequence = ++state.loadSequence;
    var days = shownDays();
    var window_ = Layout.windowFor(days, currentZone());
    var grid = el('calGrid');
    if (grid) grid.loading = true;
    render(state.agenda);
    return Calendar.agenda({ from: window_.from, to: window_.to, userIds: state.coworkers })
      .then(function (agenda) {
        if (sequence !== state.loadSequence) return;
        var zoneChanged = agenda && agenda.time_zone && agenda.time_zone !== state.timeZone;
        state.agenda = agenda;
        if (zoneChanged) {
          // Days are the viewer's own: reload once in the zone the server named.
          state.timeZone = agenda.time_zone;
          var expected = Layout.windowFor(days, state.timeZone);
          if (expected.from !== window_.from || expected.to !== window_.to) { load(); return; }
        }
        notice(agenda && agenda.complete === false
          ? 'Some events in this range are not shown. Narrow the range or the people to see them all.' : '');
        render(agenda);
        openPending();
      })
      .catch(function (error) {
        if (sequence !== state.loadSequence) return;
        state.agenda = null;
        render(null);
        notice(error && error.status === 403 && state.coworkers.length
          ? 'Your firm shows each person only their own calendar, so coworkers cannot be added.'
          : 'The calendar could not be loaded. Try again in a moment.');
      })
      .then(function () {
        if (sequence === state.loadSequence && grid) grid.loading = false;
      });
  }

  function loadPeople() {
    return Calendar.people().then(function (people) {
      state.people = people || {};
      state.canManage = state.people.can_manage === true;
      renderPeopleSearch();
      show(el('calPeople'), state.people.freebusy_visible !== false || state.canManage);
      renderSources();
      return state.canManage ? Calendar.policy() : null;
    }).then(function (policy) {
      var section = el('calFirmSettings');
      show(section, !!policy);
      show(el('calSettingsBtn'), !!policy);
      var toggle = el('calFreeBusyToggle');
      if (policy && toggle) toggle.checked = policy.freebusy_visible_to_members !== false;
    }).catch(function () {
      // The picker stays empty; the viewer's own calendar still loads.
    });
  }

  function formatWhen(item) {
    var zone = currentZone();
    if (item.is_all_day) {
      var first = item.start_date || T.dayInTimeZone(item.start, zone);
      return 'All day, ' + T.formatWeekday(first);
    }
    // "Mon, Nov 30, 2026 3:00 PM EST to 4:00 PM" (the app's moment format).
    var timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' });
    var start = new Date(item.start);
    var end = new Date(item.end);
    var sameDay = T.dayInTimeZone(start, zone) === T.dayInTimeZone(end, zone);
    return T.formatMoment(start, { timeZone: zone }) + ' to ' + (sameDay ? timeFmt.format(end) : T.formatMoment(end, { timeZone: zone }));
  }

  var STATUS_LABELS = { scheduled: 'Scheduled', confirmed: 'Confirmed', no_show: 'No show', completed: 'Completed' };

  function openEvent(item) {
    var drawer = el('calEventDrawer');
    if (!drawer || !item) return;
    // A task opens in the shared task drawer with its full details, and the
    // calendar keeps its view, dates and coworkers. A change there reloads the
    // agenda so the task's day and title match.
    var task = Model.taskOpenRequest(item);
    if (task) {
      drawer.open = false;
      if (window.LanaTaskDrawer) {
        window.LanaTaskDrawer.open(task.taskId, { matterId: task.matterId, onChanged: function () { load(); } });
      }
      return;
    }
    drawer.heading = item.title;
    setText('calDetailWhen', formatWhen(item));
    setText('calDetailSource', item.busy ? 'Not shared with you' : (item.badge ? item.badge.label : 'LANA'));
    // A repeating event: its rule in words, from the agenda.
    setText('calDetailRepeat', item.recurrenceText || '');
    show(el('calDetailRepeatRow'), !!item.recurrenceText);
    setText('calDetailStatus', STATUS_LABELS[item.status] || '');
    show(el('calDetailStatusRow'), !!STATUS_LABELS[item.status]);
    setText('calDetailOrganizer', item.organizer);
    show(el('calDetailOrganizerRow'), !!item.organizer);
    state.openDetail = null;
    renderDetailExtras(item, null);

    var readOnlyNote = el('calDetailReadOnly');
    var target = Model.openTargetFor(item.busy ? { busy_only: true } : { source: item.source }, {
      isAdmin: isAdmin(),
      safeHttpUrl: window.LanaSafeUrl && window.LanaSafeUrl.safeHttpUrl
    });
    if (item.busy) {
      setText('calDetailReadOnly', 'This time is busy on a coworker\'s calendar. Only they can see what it is.');
    } else if (item.readOnly && item.source && item.source.kind === 'connector') {
      setText('calDetailReadOnly', 'This event comes from ' + (item.badge ? item.badge.label : 'a connected app') + '. Change it there.');
    } else {
      setText('calDetailReadOnly', '');
    }
    show(readOnlyNote, !!(readOnlyNote && readOnlyNote.textContent));
    showHiddenNote(item);
    state.openTarget = target;
    state.openItem = item;
    show(el('calOpenSourceBtn'), !!target);
    // A LANA event the viewer may change opens for editing.
    show(el('calEditBtn'), !item.busy && !item.readOnly && (!item.source || item.source.kind !== 'connector'));
    drawer.open = true;
    // The agenda carries no location or links: a LANA event the viewer can
    // read is fetched in full. Only the answer for the event still shown lands.
    var sequence = ++state.detailSequence;
    var id = Form.detailId(item);
    if (!id) return;
    Calendar.getEvent(id).then(function (detail) {
      if (sequence !== state.detailSequence || state.openItem !== item) return;
      state.openDetail = detail;
      renderDetailExtras(item, detail);
    }).catch(function () {
      // The panel keeps what the agenda gave.
    });
  }

  // Rows that come from the event detail (GET /calendar-events/:id).
  function renderDetailExtras(item, detail) {
    var location = Form.detailLocation(item, detail);
    setText('calDetailLocation', location);
    show(el('calDetailLocationRow'), !!location);
    var links = Form.detailLinks(item, detail);
    var esc = window.Lex.Utils.escapeHtml;
    var list = el('calDetailLinks');
    var targets = detail && Array.isArray(detail.links) ? detail.links : [];
    if (list) {
      // A linked matter opens its page (the link names its matter code).
      list.innerHTML = links.map(function (text, i) {
        var href = Form.linkHref(targets[i]);
        return '<li>' + (href ? '<a href="' + esc(href) + '" data-nav-href="' + esc(href) + '">' + esc(text) + '</a>' : esc(text)) + '</li>';
      }).join('');
    }
    show(el('calDetailLinksRow'), links.length > 0);

    var people = detail ? Form.attendeeLines(detail, state.viewerId) : [];
    var peopleList = el('calDetailPeople');
    if (peopleList) {
      peopleList.innerHTML = people.map(function (p) {
        return '<li class="cal-person"><span>' + esc(p.name) + '</span>'
          + '<span class="cal-person-answer cal-person-answer--' + esc(p.status) + '">' + esc(p.answer) + '</span></li>';
      }).join('');
    }
    show(el('calDetailPeopleRow'), people.length > 0);

    var canAnswer = Form.canRespond(detail);
    var choice = el('calRsvpChoice');
    if (choice) choice.value = canAnswer && detail.my_response !== 'needs_action' ? detail.my_response : '';
    show(el('calRsvp'), canAnswer);
    // Edit only for someone the server says may change it (an invitee often may not).
    if (detail && detail.can_edit === false) show(el('calEditBtn'), false);
  }

  // The viewer's answer to the open event's invitation.
  function answer(response) {
    var detail = state.openDetail;
    var item = state.openItem;
    if (!detail || !response || response === detail.my_response) return;
    Calendar.rsvp(detail.calendar_event_id, response).then(function () {
      return Calendar.getEvent(detail.calendar_event_id);
    }).then(function (fresh) {
      if (state.openItem === item) { state.openDetail = fresh; renderDetailExtras(item, fresh); }
      if (window.Lex && window.Lex.Toast) {
        window.Lex.Toast.success(response === 'declined' ? 'You are not going. It leaves your calendar.' : 'Answer sent.');
      }
      load();
    }).catch(function () {
      var choice = el('calRsvpChoice');
      if (choice) choice.value = detail.my_response === 'needs_action' ? '' : detail.my_response;
      if (window.Lex && window.Lex.Toast) window.Lex.Toast.error('Your answer could not be sent. Try again.');
    });
  }

  function openSource() {
    var target = state.openTarget;
    if (!target) return;
    if (target.type === 'external') {
      // Only an http(s) link from the source app (LanaSafeUrl), parsed again here.
      var safeUrl = window.LanaSafeUrl ? window.LanaSafeUrl.safeHttpUrl(target.url) : '';
      if (!safeUrl) return;
      if (window.electronAPI && typeof window.electronAPI.openExternal === 'function') {
        window.electronAPI.openExternal(safeUrl);
      } else {
        window.open(safeUrl, '_blank', 'noopener');
      }
      return;
    }
    if (target.type === 'app' && window.Lex && window.Lex.Nav) window.Lex.Nav.go(target.href);
  }

  function saveFreeBusy(visible) {
    var toggle = el('calFreeBusyToggle');
    Calendar.setFreeBusyVisible(visible).then(function (policy) {
      if (toggle) toggle.checked = !policy || policy.freebusy_visible_to_members !== false;
      if (window.Lex && window.Lex.Toast) window.Lex.Toast.success(visible ? 'Coworkers can now see each other\'s free/busy.' : 'Each person now sees only their own calendar.');
      return loadPeople().then(load);
    }).catch(function () {
      if (toggle) toggle.checked = !visible;
      if (window.Lex && window.Lex.Toast) window.Lex.Toast.error('The setting could not be saved. Try again.');
    });
  }

  function bind() {
    var page = el('calendarPage');
    if (!page || page.dataset.bound === 'true') return;
    page.dataset.bound = 'true';
    el('calTodayBtn').addEventListener('click', function () {
      state.day = T.dayInTimeZone(T.nowDate(), currentZone());
      writeParams();
      load();
    });
    el('calPrevBtn').addEventListener('click', function () {
      state.day = Model.shiftDay(state.day, state.view, -1);
      writeParams();
      load();
    });
    el('calNextBtn').addEventListener('click', function () {
      state.day = Model.shiftDay(state.day, state.view, 1);
      writeParams();
      load();
    });
    el('calViewSelect').addEventListener('lex-change', function (e) {
      var view = Model.normalizeView(e.detail && e.detail.value);
      if (view === state.view) return;
      setView(view);
      writeParams();
      load();
    });
    el('calPeopleSearch').addEventListener('lex-change', function (e) {
      var picker = e.currentTarget;
      var id = e.detail && e.detail.value;
      if (!id) return;
      picker.value = '';
      if (state.coworkers.indexOf(id) === -1) setCoworkers(state.coworkers.concat([id]));
    });
    ['calSourcesMine', 'calSourcesOther'].forEach(function (id) {
      el(id).addEventListener('lex-change', function (e) {
        var box = e.target && e.target.closest && e.target.closest('[data-source-key]');
        if (!box) return;
        state.hidden = Sources.setVisible(state.hidden, box.getAttribute('data-source-key'), !!(e.detail && e.detail.value));
        savePreferences();
        render(state.agenda);
      });
      el(id).addEventListener('click', function (e) {
        var remove = e.target && e.target.closest && e.target.closest('[data-remove-person]');
        if (!remove) return;
        var userId = remove.getAttribute('data-remove-person');
        setCoworkers(state.coworkers.filter(function (c) { return c !== userId; }));
      });
    });
    el('calSearchBtn').addEventListener('click', function () {
      var panel = el('calSearch');
      var opening = panel.classList.contains('hidden');
      show(panel, opening);
      el('calSearchBtn').setAttribute('aria-expanded', opening ? 'true' : 'false');
      var input = el('calSearchInput');
      if (opening && input && typeof input.focus === 'function') input.focus();
    });
    el('calSearchInput').addEventListener('lex-input', function (e) {
      var text = e.detail && e.detail.value;
      if (searchTimer) window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () { runSearch(text); }, 300);
    });
    el('calSearchInput').addEventListener('lex-change', function (e) {
      if (searchTimer) window.clearTimeout(searchTimer);
      runSearch(e.detail && e.detail.value);
    });
    el('calSearchResults').addEventListener('click', function (e) {
      var button = e.target && e.target.closest && e.target.closest('[data-search-event]');
      if (button) openSearchResult(button);
    });
    el('calSettingsBtn').addEventListener('click', function () {
      el('calSettingsDrawer').open = true;
    });
    el('calGrid').addEventListener('lex-calendar-open', function (e) {
      openEvent(e.detail && e.detail.item);
    });
    el('calOpenSourceBtn').addEventListener('click', openSource);
    el('calShowCalendarBtn').addEventListener('click', showHiddenCalendar);
    el('calRsvpChoice').addEventListener('lex-change', function (e) {
      answer(e.detail && e.detail.value);
    });
    el('calDetailLinks').addEventListener('click', function (e) {
      var link = e.target.closest && e.target.closest('[data-nav-href]');
      if (!link) return;
      e.preventDefault();
      el('calEventDrawer').open = false;
      if (window.Lex && window.Lex.Nav) window.Lex.Nav.go(link.getAttribute('data-nav-href'));
    });
    el('calEditBtn').addEventListener('click', function () {
      var item = state.openItem;
      el('calEventDrawer').open = false;
      if (item && editor) {
        editor.openEdit(item.eventId || item.id, item.recurring ? { start: item.start, end: item.end, occurrenceStart: item.occurrenceStart } : null);
      }
    });
    el('calCreateBtn').addEventListener('lex-select', function (e) {
      var choice = e.detail && e.detail.value;
      if (choice === 'event' && editor) editor.openNew({ day: newItemDay() });
      // The shared task drawer opens over the calendar; the page stays put.
      if (choice === 'task' && taskDrawer()) taskDrawer().openCreate({ dueDate: newItemDay() });
    });
    el('calGrid').addEventListener('lex-calendar-create', function (e) {
      // A day the person clicked is kept (the New button may move after hours).
      if (editor && e.detail) editor.openNew({ day: e.detail.day, explicitDay: true, minutes: e.detail.minutes, allDay: e.detail.allDay });
    });
    el('calGrid').addEventListener('lex-calendar-move', function (e) {
      var d = e.detail || {};
      if (editor && d.item && !d.item.readOnly) editor.move(d.item, d.start, d.end);
    });
    el('calGrid').addEventListener('lex-calendar-day', function (e) {
      if (!e.detail || !e.detail.day) return;
      setView('day');
      state.day = e.detail.day;
      writeParams();
      load();
    });
    el('calFreeBusyToggle').addEventListener('lex-change', function (e) {
      saveFreeBusy(!!(e.detail && e.detail.value));
    });
  }

  function init() {
    if (!el('calendarPage')) return;
    var user = storedUser();
    state.viewerId = user.id || '';
    state.agenda = null;
    state.timeZone = '';
    readParams();
    if (window.LanaCalendarEventDrawer) {
      editor = window.LanaCalendarEventDrawer.create({
        calendar: Calendar, viewerId: state.viewerId, timeZone: currentZone, onSaved: load,
        // The firm's work hours on one day, in a zone (Find a time).
        workSegments: function (day, zone) {
          var segments = WorkHours ? WorkHours.segmentsForDays(state.workHours, [day], zone) : null;
          return segments ? segments[0] : null;
        }
      });
    }
    setView(state.view);
    var create = el('calCreateBtn');
    if (create) {
      create.options = [{ value: 'event', label: 'Event', icon: 'calendar' }]
        .concat(taskDrawer() ? [{ value: 'task', label: 'Task', icon: 'square-check' }] : []);
    }
    if (window.LanaCalendarMiniMonth && el('calMiniMonth')) {
      state.miniKey = '';
      mini = window.LanaCalendarMiniMonth.create(el('calMiniMonth'), {
        onPick: function (day) {
          state.day = day;
          writeParams();
          load();
        }
      });
    }
    bind();
    // A person with no time zone of their own gets the computer's, once.
    if (window.LanaDeviceTimeZone && window.api) {
      window.LanaDeviceTimeZone.ensure({
        user: user,
        api: window.api,
        onSaved: function (zone) {
          if (typeof window.api.rememberUserTimezone === 'function') window.api.rememberUserTimezone(zone);
          load();
        }
      });
    }
    state.people = null;
    state.prefsReady = false;
    loadPreferences();
    loadPeople();
    if (state.pendingNew && editor) {
      var start = state.pendingNew;
      state.pendingNew = null;
      editor.openNew({ day: state.day, links: start.matterId ? [{ target_type: 'matter', target_id: start.matterId, label: start.label }] : [] });
    }
    // The firm's work hours (once): the work week's days and the shading.
    if (typeof Calendar.workHours === 'function') {
      Calendar.workHours().then(function (hours) {
        state.workHours = hours || null;
        load();
      }).catch(function () {
        // No shading; the work week stays Monday to Friday.
      });
    }
    load();
  }

  if (window.LexRouter && typeof window.LexRouter.registerPageInit === 'function') {
    window.LexRouter.registerPageInit('calendar.html', init);
  }
  init();
})();
