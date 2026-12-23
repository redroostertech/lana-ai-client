/**
 * Calendar sources: the calendars in the left rail ("My calendars", "Other
 * calendars"), each with a stable color and a check box that shows or hides
 * its items on the grid. Pure, so it is unit tested.
 *
 * Keys
 *   'lana'                  the viewer's LANA events
 *   'tasks'                 the viewer's tasks due in the range
 *   'src:<integration id>'  a connected calendar (GET /calendars/people
 *                           data.sources; agenda events match on
 *                           source.integration_source_id)
 *   'user:<user id>'        a coworker the viewer added
 *
 * Colors are slots 0 to PALETTE - 1 (lex-cal-src-<slot> in
 * css/lex-calendar-grid.css). A source keeps its slot once given; a new one
 * takes the first slot no other shown source uses. The colors and the hidden
 * sources are saved in the person's preferences under calendar_sources,
 * which the server replaces whole, so the whole group is sent.
 */
(function (global) {
  'use strict';

  var PALETTE = 10;
  var PREFERENCE_KEY = 'calendar_sources';
  var LANA = 'lana';
  var TASKS = 'tasks';

  function sourceKey(integrationSourceId) { return 'src:' + integrationSourceId; }
  function userKey(userId) { return 'user:' + userId; }

  /** The saved { colors, hidden } from the preferences, cleaned. */
  function fromPreferences(preferences) {
    var saved = preferences && preferences[PREFERENCE_KEY];
    var colors = {};
    var hidden = [];
    if (saved && typeof saved === 'object') {
      if (saved.colors && typeof saved.colors === 'object') {
        Object.keys(saved.colors).forEach(function (key) {
          var slot = Number(saved.colors[key]);
          if (Number.isInteger(slot) && slot >= 0 && slot < PALETTE) colors[key] = slot;
        });
      }
      if (Array.isArray(saved.hidden)) {
        hidden = saved.hidden.filter(function (key, i, list) { return typeof key === 'string' && key && list.indexOf(key) === i; });
      }
    }
    return { colors: colors, hidden: hidden };
  }

  /** The preference group to save: { calendar_sources: { colors, hidden } }. */
  function toPreferences(state) {
    var group = {};
    group[PREFERENCE_KEY] = { colors: Object.assign({}, state && state.colors), hidden: ((state && state.hidden) || []).slice() };
    return group;
  }

  /**
   * Colors for these keys: each keeps its saved slot; one without takes the
   * first slot the others do not use (or, with every slot taken, the next in turn).
   * @returns {{ colors: Object, changed: boolean }}
   */
  function assignColors(keys, colors) {
    var next = Object.assign({}, colors);
    var changed = false;
    var used = {};
    keys.forEach(function (key) { if (next[key] !== undefined) used[next[key]] = true; });
    keys.forEach(function (key, i) {
      if (next[key] !== undefined) return;
      var slot = 0;
      while (slot < PALETTE && used[slot]) slot += 1;
      if (slot === PALETTE) slot = i % PALETTE;
      next[key] = slot;
      used[slot] = true;
      changed = true;
    });
    return { colors: next, changed: changed };
  }

  function personName(person) {
    return (person && (person.name || person.email)) || 'Coworker';
  }

  /**
   * The rail's two lists.
   *   My calendars: LANA events, Tasks, then the viewer's own connected
   *   calendars (scope 'user').
   *   Other calendars: the firm's connected calendars (scope 'organization'),
   *   then the coworkers the viewer added.
   *
   * @param {{ sources?: Array, coworkers?: string[], members?: Array, colors?: Object, hidden?: string[] }} input
   * @returns {{ mine: Array, other: Array, colors: Object, changed: boolean }}
   *   each entry { key, label, slot, visible, kind: 'lana'|'tasks'|'calendar'|'person' }
   */
  function build(input) {
    var data = input || {};
    var hidden = data.hidden || [];
    var members = data.members || [];
    var sources = (data.sources || []).filter(function (s) { return s && s.integration_source_id; });
    var mine = [
      { key: LANA, label: 'LANA events', kind: 'lana' },
      { key: TASKS, label: 'Tasks', kind: 'tasks' }
    ];
    var other = [];
    sources.forEach(function (s) {
      var entry = { key: sourceKey(s.integration_source_id), label: s.label || s.connector_id || 'Connected calendar', kind: 'calendar' };
      (s.scope === 'organization' ? other : mine).push(entry);
    });
    (data.coworkers || []).forEach(function (id) {
      var member = members.filter(function (m) { return m.user_id === id; })[0];
      other.push({ key: userKey(id), label: personName(member), kind: 'person', userId: id });
    });
    var all = mine.concat(other);
    var assigned = assignColors(all.map(function (e) { return e.key; }), data.colors || {});
    all.forEach(function (e) {
      e.slot = assigned.colors[e.key];
      e.visible = hidden.indexOf(e.key) === -1;
    });
    return { mine: mine, other: other, colors: assigned.colors, changed: assigned.changed };
  }

  /**
   * The source a grid item belongs to: a task, a coworker's event (one the
   * viewer is not in), a connected calendar, else the viewer's LANA events.
   */
  function keyFor(item, viewerId) {
    if (!item) return LANA;
    if (item.kind === 'task' || item.kind === 'task-more') return TASKS;
    var users = Array.isArray(item.userIds) ? item.userIds : [];
    if (item.busy || item.variant === 'coworker' || item.variant === 'busy') {
      var other = users.filter(function (id) { return id !== viewerId; })[0];
      if (other) return userKey(other);
    }
    var source = item.source;
    if (source && source.kind === 'connector' && source.integration_source_id) return sourceKey(source.integration_source_id);
    return LANA;
  }

  /** The items with their source key and color slot (sourceKey, sourceSlot). */
  function decorate(items, viewerId, colors) {
    return (items || []).map(function (item) {
      var key = keyFor(item, viewerId);
      var copy = Object.assign({}, item, { sourceKey: key });
      if (colors && colors[key] !== undefined) copy.sourceSlot = colors[key];
      return copy;
    });
  }

  /** The items whose source is not hidden. */
  function filter(items, hidden) {
    var off = hidden || [];
    if (!off.length) return (items || []).slice();
    return (items || []).filter(function (item) { return off.indexOf(item.sourceKey) === -1; });
  }

  /** The hidden list after showing (visible true) or hiding a source. */
  function setVisible(hidden, key, visible) {
    var list = (hidden || []).filter(function (k) { return k !== key; });
    if (!visible) list.push(key);
    return list;
  }

  var api = {
    PALETTE: PALETTE,
    PREFERENCE_KEY: PREFERENCE_KEY,
    LANA: LANA,
    TASKS: TASKS,
    sourceKey: sourceKey,
    userKey: userKey,
    fromPreferences: fromPreferences,
    toPreferences: toPreferences,
    assignColors: assignColors,
    build: build,
    keyFor: keyFor,
    decorate: decorate,
    filter: filter,
    setVisible: setVisible
  };
  global.LanaCalendarSources = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
