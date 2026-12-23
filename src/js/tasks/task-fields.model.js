/**
 * task-fields.model.js
 * The task panel's detail rows, edited in place: what each row shows, which
 * kind of input it opens, and the PATCH a saved value sends. Also the labels
 * rules the server enforces (shown early here so the person sees why), the
 * watch button, the history lines and "3 days ago" times. Pure: no DOM, no
 * network. The server (PATCH /api/v1/matters/tasks/:id) is the authority.
 *
 * Public API: window.LanaTaskFieldsModel, or module.exports in Node.
 */
(function (global) {
  'use strict';

  var PRIORITY_OPTIONS = [
    { value: 'low', label: 'Low' },
    { value: 'normal', label: 'Normal' },
    { value: 'high', label: 'High' },
    { value: 'urgent', label: 'Urgent' }
  ];

  var STATUS_TONES = {
    pending: 'neutral',
    in_progress: 'blue',
    in_review: 'purple',
    complete: 'green',
    cancelled: 'neutral'
  };

  var MAX_LABELS = 20;
  var MAX_LABEL_LENGTH = 50;

  var FIELD_LABELS = {
    title: 'Title',
    description: 'Description',
    status: 'Status',
    assigned_to_user_id: 'Assignee',
    priority: 'Priority',
    parent_task_id: 'Parent',
    due_date: 'Due date',
    start_date: 'Start date',
    labels: 'Labels'
  };

  function time() {
    return global.LanaTime || {};
  }

  function str(value) {
    return value === null || value === undefined ? '' : String(value);
  }

  function priorityLabel(value) {
    var v = value === 'medium' ? 'normal' : str(value);
    for (var i = 0; i < PRIORITY_OPTIONS.length; i++) {
      if (PRIORITY_OPTIONS[i].value === v) return PRIORITY_OPTIONS[i].label;
    }
    return v ? v.charAt(0).toUpperCase() + v.slice(1) : '';
  }

  /** A day (YYYY-MM-DD) for a date input, from a stored instant. */
  function dayOf(value) {
    if (!value) return '';
    var text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    var T = time();
    return typeof T.toLocalDateInputValue === 'function' ? T.toLocalDateInputValue(text) : text.slice(0, 10);
  }

  /** A day is saved as local noon, so no time zone moves it to another day. */
  function dayInstant(day) {
    if (!day) return null;
    var T = time();
    var local = String(day) + 'T12:00:00';
    return typeof T.toIsoInstant === 'function' ? T.toIsoInstant(local) : local;
  }

  /**
   * Labels as the server keeps them: trimmed, 1 to 50 characters, the first
   * spelling of each wins (case ignored), at most 20.
   * @returns {{ labels: string[], problem: string }}
   */
  function normalizeLabels(list) {
    var seen = {};
    var out = [];
    var problem = '';
    (Array.isArray(list) ? list : []).forEach(function (raw) {
      var label = str(raw).replace(/\s+/g, ' ').trim();
      if (!label) return;
      if (label.length > MAX_LABEL_LENGTH) {
        problem = 'A label can be at most ' + MAX_LABEL_LENGTH + ' characters.';
        return;
      }
      var key = label.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push(label);
    });
    if (out.length > MAX_LABELS) {
      problem = 'A task can have at most ' + MAX_LABELS + ' labels.';
      out = out.slice(0, MAX_LABELS);
    }
    return { labels: out, problem: problem };
  }

  function assigneeName(task) {
    return str(task.assigned_to_name || task.assignee_name || task.assigned_to_email || '');
  }

  function parentText(parent) {
    if (!parent || !parent.id) return '';
    return (parent.item_key ? parent.item_key + ' ' : '') + str(parent.title);
  }

  /**
   * The Details rows, in order. type is the input a click opens; read-only
   * rows have editable false.
   */
  function detailFields(task) {
    task = task || {};
    var labels = Array.isArray(task.labels) ? task.labels : [];
    var reporter = str(task.created_by_name || task.created_by_email || '');
    return [
      { id: 'assigned_to_user_id', label: 'Assignee', icon: 'user', type: 'user', editable: true,
        value: str(task.assigned_to_user_id), display: assigneeName(task), empty: 'Unassigned' },
      { id: 'priority', label: 'Priority', icon: 'flag', type: 'select', editable: true, options: PRIORITY_OPTIONS,
        value: task.priority === 'medium' ? 'normal' : str(task.priority || 'normal'), display: priorityLabel(task.priority || 'normal'), empty: 'None' },
      { id: 'parent_task_id', label: 'Parent', icon: 'git-branch', type: 'task', editable: true,
        value: task.parent && task.parent.id ? str(task.parent.id) : str(task.parent_task_id), display: parentText(task.parent), empty: 'None' },
      { id: 'due_date', label: 'Due date', icon: 'calendar', type: 'date', editable: true,
        value: dayOf(task.due_date), display: dayOf(task.due_date), empty: 'None' },
      { id: 'start_date', label: 'Start date', icon: 'calendar', type: 'date', editable: true,
        value: dayOf(task.start_date), display: dayOf(task.start_date), empty: 'None' },
      { id: 'labels', label: 'Labels', icon: 'tag', type: 'labels', editable: true,
        value: labels.slice(), display: labels.join(', '), empty: 'None' },
      { id: 'reporter', label: 'Reporter', icon: 'user', type: 'readonly', editable: false,
        value: reporter, display: reporter, empty: 'Unknown' }
    ];
  }

  /**
   * The PATCH body for one saved field, or { problem } when the value cannot
   * be saved. value: a day for dates, an id ('' clears) for people and
   * parents, a list for labels, text for title and description.
   */
  function patchFor(fieldId, value, task) {
    var body = {};
    if (fieldId === 'title') {
      var title = str(value).trim();
      if (!title) return { problem: 'A task needs a title.' };
      if (title.length > 500) return { problem: 'A title can be at most 500 characters.' };
      body.title = title;
    } else if (fieldId === 'description') {
      body.description = str(value).trim() || null;
    } else if (fieldId === 'priority' || fieldId === 'status') {
      if (!str(value)) return { problem: 'Pick a ' + FIELD_LABELS[fieldId].toLowerCase() + '.' };
      body[fieldId] = str(value);
    } else if (fieldId === 'due_date' || fieldId === 'start_date') {
      body[fieldId] = dayInstant(value);
    } else if (fieldId === 'assigned_to_user_id') {
      body.assigned_to_user_id = str(value) || null;
    } else if (fieldId === 'parent_task_id') {
      var parentId = str(value) || null;
      if (parentId && task && str(task.id) === parentId) return { problem: 'A task cannot be its own parent.' };
      body.parent_task_id = parentId;
    } else if (fieldId === 'labels') {
      var result = normalizeLabels(value);
      if (result.problem) return { problem: result.problem };
      body.labels = result.labels;
    } else {
      return { problem: 'This field cannot be changed here.' };
    }
    return { body: body };
  }

  /** True when the saved value equals what the task already has. */
  function unchanged(fieldId, value, task) {
    var field = detailFields(task).filter(function (f) { return f.id === fieldId; })[0];
    if (fieldId === 'title') return str(value).trim() === str(task && task.title).trim();
    if (fieldId === 'description') return str(value).trim() === str(task && task.description).trim();
    if (fieldId === 'status') return str(value) === str(task && task.status);
    if (!field) return false;
    if (fieldId === 'labels') return JSON.stringify(normalizeLabels(value).labels) === JSON.stringify(field.value);
    return str(value) === str(field.value);
  }

  function statusTone(status) {
    return STATUS_TONES[str(status) === 'completed' ? 'complete' : str(status)] || 'neutral';
  }

  function watchState(task) {
    task = task || {};
    var watchers = Array.isArray(task.watchers) ? task.watchers : [];
    return { watching: !!task.watching, count: watchers.length, names: watchers.map(function (w) { return str(w && w.name); }).filter(Boolean) };
  }

  /** "just now", "5 minutes ago", "3 days ago", "11 months ago". */
  function relativeTime(value, nowMs) {
    if (!value) return '';
    var then = new Date(value).getTime();
    if (isNaN(then)) return '';
    var seconds = Math.max(0, Math.round(((nowMs || Date.now()) - then) / 1000));
    var steps = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30, 'day'], [12, 'month'], [Infinity, 'year']];
    var n = seconds;
    for (var i = 0; i < steps.length; i++) {
      if (n < steps[i][0]) {
        if (i === 0) return 'just now';
        return n + ' ' + steps[i][1] + (n === 1 ? '' : 's') + ' ago';
      }
      n = Math.floor(n / steps[i][0]);
    }
    return '';
  }

  function historyValue(field, value) {
    if (value === null || value === undefined || value === '') return 'None';
    if (field === 'priority') return priorityLabel(value);
    if (field === 'due_date' || field === 'start_date') return dayOf(value);
    if (Array.isArray(value)) return value.join(', ') || 'None';
    return str(value);
  }

  // Fields whose stored values are ids: only the server's labels are shown.
  var ID_FIELDS = { parent_task_id: true, assigned_to_user_id: true };

  // Checklist and attachment events read as a sentence about the item.
  var ITEM_ACTIONS = {
    checklist_added: 'added checklist item',
    checklist_checked: 'checked checklist item',
    checklist_unchecked: 'unchecked checklist item',
    checklist_edited: 'renamed checklist item',
    checklist_removed: 'removed checklist item',
    attachment_added: 'attached',
    attachment_removed: 'removed attachment'
  };

  /**
   * Server history rows ({ at, actor_name, action, field, from, to, and for
   * id fields from_label, to_label }) as lines for the History tab, newest
   * first. An id is never shown: without labels the line names the field.
   */
  function historyRows(rows) {
    return (Array.isArray(rows) ? rows : []).map(function (row) {
      row = row || {};
      var name = FIELD_LABELS[row.field] || str(row.field).replace(/_/g, ' ');
      var label;
      if (ITEM_ACTIONS[row.action]) {
        var item = str(row.to !== null && row.to !== undefined && row.to !== '' ? row.to : row.from);
        label = ITEM_ACTIONS[row.action] + (item ? ' "' + item + '"' : '');
      } else if (row.field && ID_FIELDS[row.field]) {
        label = row.from_label !== undefined || row.to_label !== undefined
          ? 'changed ' + name + ' from ' + historyValue(row.field, row.from_label) + ' to ' + historyValue(row.field, row.to_label)
          : 'changed ' + name;
      } else if (row.field && (row.from !== undefined || row.to !== undefined)) {
        label = 'changed ' + name + ' from ' + historyValue(row.field, row.from) + ' to ' + historyValue(row.field, row.to);
      } else {
        label = str(row.action).replace(/_/g, ' ') || 'updated the task';
      }
      return { type: 'history', author: str(row.actor_name) || 'System', label: label, created_at: row.at || '' };
    }).sort(function (a, b) {
      return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    });
  }

  /** Which options in a picker list match what was typed (title or key). */
  function matches(item, query) {
    var q = str(query).trim().toLowerCase();
    if (!q) return true;
    return (str(item.label) + ' ' + str(item.sub)).toLowerCase().indexOf(q) !== -1;
  }

  var api = {
    PRIORITY_OPTIONS: PRIORITY_OPTIONS,
    MAX_LABELS: MAX_LABELS,
    priorityLabel: priorityLabel,
    dayOf: dayOf,
    dayInstant: dayInstant,
    normalizeLabels: normalizeLabels,
    detailFields: detailFields,
    patchFor: patchFor,
    unchanged: unchanged,
    statusTone: statusTone,
    watchState: watchState,
    relativeTime: relativeTime,
    historyRows: historyRows,
    matches: matches
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.LanaTaskFieldsModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
