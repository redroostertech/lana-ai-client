/**
 * task-drawer.js
 * The one task drawer. My Tasks, the dashboard, the calendar, the matter page
 * and the sidebar all open a task here, so a task looks and acts the same
 * everywhere. One column, like Jira: the title, a status bar that sticks to
 * the top once the title scrolls away (with watching and a "..." menu), the
 * description, the Details rows, checklist, subtasks, attachments, and the
 * Comments or History activity. Every field is edited where it is shown: a
 * click opens the input for its kind (list, date, people or task search,
 * labels), and the change is saved to the server at once. Field rules:
 * js/tasks/task-fields.model.js. openCreate() shows a form for a new task.
 * The drawer never leaves the page on its own; its only ways out are the
 * workspace link and an attachment's file viewer link.
 *
 * Public API (window.LanaTaskDrawer; window.LanaTaskDetails is the same object
 * for older callers):
 *   open(task | taskId, { matterId, onChanged })  -> true when it opens
 *   openCreate({ dueDate, matterId, matterName, onChanged })
 *   openById(taskId, options)  provider first; with no provider, fetched by id
 *   setProvider(fn(taskId) -> task | null, options)
 *   close()
 * onChanged({ type, task }) runs after any saved change (created, updated,
 * status, completed, reopened, deleted, subtasks) so the page refreshes its list.
 * Data and rules: js/tasks/task-drawer.model.js. Styles: css/task-drawer.css.
 */
(function () {
  'use strict';

  if (window.LanaTaskDrawer) return;

  var M = window.LanaTaskDrawerModel;
  var DRAWER_ID = 'taskDrawer';
  var CONTENT_ID = 'taskDrawerContent';
  var CLOSEOUT_ID = 'taskCloseoutModal';
  var CLOSEOUT_FIELDS = [
    ['reason', 'taskCloseoutReason', 'Why is this being completed?', 'Outcome, decision, or reason...'],
    ['went_well', 'taskCloseoutWentWell', 'What went well?', 'Wins or useful signals...'],
    ['could_be_better', 'taskCloseoutCouldImprove', 'What could be better?', 'Risks, misses, or improvements...'],
    ['action_items', 'taskCloseoutActionItems', 'Action items', 'One follow-up per line...']
  ];

  var state = {
    mode: null,          // view | edit | create | loading | missing
    task: null,
    form: null,
    options: {},
    provider: null,
    providerOptions: {},
    pendingId: null,
    stores: {},
    activityTabs: {},
    closeoutTask: null,
    editing: null,
    saving: false
  };

  // --- Helpers ------------------------------------------------------------

  function esc(value) {
    var text = value === null || value === undefined ? '' : String(value);
    if (window.Lex && Lex.Utils && Lex.Utils.escapeHtml) return Lex.Utils.escapeHtml(text);
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function jsonAttr(value) {
    return esc(JSON.stringify(value));
  }

  function iconHtml(name, className) {
    if (!window.Lex || !Lex.Icons || !Lex.Icons.has || !Lex.Icons.has(name)) return '';
    return '<span class="' + esc(className || 'my-task-detail-icon') + '">' + Lex.Icons.get({ name: name, size: 'small' }) + '</span>';
  }

  function nextFrame(fn) {
    (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : setTimeout)(fn);
  }

  function toast(kind, message) {
    if (window.Lex && Lex.Toast && typeof Lex.Toast[kind] === 'function') Lex.Toast[kind](message);
  }

  function nowIso() {
    return window.LanaTime && LanaTime.nowIso ? LanaTime.nowIso() : new Date().toISOString();
  }

  function nowMs() {
    return window.LanaTime && LanaTime.nowMs ? LanaTime.nowMs() : Date.now();
  }

  function formatDate(value) {
    if (!value) return '';
    return window.Lex && Lex.Utils && Lex.Utils.formatDate ? Lex.Utils.formatDate(value) : String(value).slice(0, 10);
  }

  // Dates go through Lex.Utils (the user's time zone).
  function formatDateTime(value) {
    if (!value) return '';
    if (window.Lex && Lex.Utils && typeof Lex.Utils.formatDateTime === 'function') {
      var text = Lex.Utils.formatDateTime(value);
      return text === 'Never' ? '' : text;
    }
    var d = new Date(value);
    return isNaN(d.getTime()) ? formatDate(value) : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  // Never from the title: shared rule in Lex.Utils.taskWorkspaceName.
  function taskMatterName(task) {
    if (!window.Lex || !Lex.Utils || typeof Lex.Utils.taskWorkspaceName !== 'function') return '';
    return Lex.Utils.taskWorkspaceName(task);
  }

  function currentUserName() {
    var user = window.Lex && Lex.Auth && Lex.Auth.user ? Lex.Auth.user : {};
    return String(M.firstDefined(user.name, user.full_name, [user.first_name, user.last_name].filter(Boolean).join(' '), user.email, 'You'));
  }

  function currentUserId() {
    var user = window.Lex && Lex.Auth && Lex.Auth.user ? Lex.Auth.user : {};
    return String(M.firstDefined(user.id, user.user_id, user.uuid, user.email, 'local-user'));
  }

  function initialsFor(name) {
    var parts = String(name || 'You').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'Y';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  function cssEscape(value) {
    value = String(value || '');
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(value);
    return value.split('\\').join('\\\\').split('"').join('\\"');
  }

  function commentCtx() {
    return { userName: currentUserName(), nowIso: nowIso() };
  }

  function getStore(task) {
    var key = M.detailKey(task);
    if (!state.stores[key]) state.stores[key] = M.newStore(task, commentCtx());
    return state.stores[key];
  }

  function isCurrent(task) {
    return !!(state.task && task && M.detailKey(state.task) === M.detailKey(task));
  }

  function notify(type) {
    var options = state.options || {};
    var callback = typeof options.onChanged === 'function' ? options.onChanged : options.onRefresh;
    if (typeof callback === 'function') callback({ type: type, task: state.task });
  }

  // --- Drawer shell -------------------------------------------------------

  function drawerEl() {
    return document.getElementById(DRAWER_ID);
  }

  function contentEl() {
    return document.getElementById(CONTENT_ID);
  }

  function ensureDrawer() {
    var drawer = drawerEl();
    if (drawer) return drawer;
    drawer = document.createElement('lex-drawer');
    drawer.id = DRAWER_ID;
    drawer.className = 'task-drawer';
    drawer.setAttribute('data-task-drawer', '');
    drawer.setAttribute('side', 'right');
    drawer.setAttribute('width', 'xl');
    drawer.setAttribute('heading', 'Task details');
    drawer.innerHTML = '<div id="' + CONTENT_ID + '" class="task-drawer__content"></div>';
    document.body.appendChild(drawer);
    return drawer;
  }

  function isOpen() {
    var drawer = drawerEl();
    return !!(drawer && drawer.open);
  }

  function setHeader(drawer, heading, actions) {
    drawer.heading = heading;
    if (typeof drawer.setAttribute === 'function') drawer.setAttribute('heading', heading);
    if (typeof drawer.setHeaderActions === 'function') drawer.setHeaderActions(actions || []);
  }

  function actionsMenuHtml(task) {
    return '<lex-dropdown-btn class="task-drawer__actions" data-task-actions-menu icon="more-horizontal" icon-only aria-label="More actions" button-label="More actions" variant="ghost" align="end" floating options="' +
      jsonAttr(M.actionItems(task)) + '"></lex-dropdown-btn>';
  }

  function render() {
    var drawer = ensureDrawer();
    var content = contentEl();
    if (!content) return false;
    if (state.mode === 'view' && state.task) {
      setHeader(drawer, 'Task details', []);
      content.innerHTML = renderView(state.task, getStore(state.task));
      nextFrame(function () { watchSticky(); focusEditor(); });
    } else if (state.mode === 'create') {
      setHeader(drawer, 'New task', []);
      content.innerHTML = renderForm(state.form);
    } else if (state.mode === 'missing') {
      setHeader(drawer, 'Task details', []);
      content.innerHTML = '<div class="task-drawer__state"><p>This task could not be opened. It may have been deleted, or you may not have access to it.</p></div>';
    } else {
      setHeader(drawer, 'Task details', []);
      content.innerHTML = '<div class="task-drawer__state"><lex-spinner size="sm"></lex-spinner><p>Loading the task...</p></div>';
    }
    drawer.open = true;
    return true;
  }

  // --- View ---------------------------------------------------------------

  function sectionHeader(title, count, actionLabel, action) {
    return [
      '<div class="my-task-issue-section__header">',
      '  <h3>' + esc(title) + (typeof count === 'number' ? ' <span>' + count + '</span>' : '') + '</h3>',
      action ? '  <button type="button" class="my-task-icon-btn" data-task-focus="' + esc(action) + '" data-task-add-label="' + esc(actionLabel || 'Add') + '" title="' + esc(actionLabel || 'Add') + '" aria-label="' + esc(actionLabel || 'Add') + '" aria-expanded="false">' + iconHtml('plus') + '</button>' : '',
      '</div>'
    ].join('');
  }

  // --- In-place fields (task-fields.model.js decides what each row shows and saves) ---

  var F = window.LanaTaskFieldsModel;

  function editingField() {
    return state.editing ? state.editing.field : '';
  }

  function personHtml(name) {
    return '<span class="task-field__person"><span class="my-task-avatar my-task-avatar--sm">' + esc(initialsFor(name)) + '</span><span>' + esc(name) + '</span></span>';
  }

  function fieldValueHtml(field) {
    if (field.type === 'labels' && field.value.length) {
      return '<span class="task-chips">' + field.value.map(function (label) { return '<span class="task-chip">' + esc(label) + '</span>'; }).join('') + '</span>';
    }
    if (!field.display) return '<span class="task-field__empty">' + esc(field.empty) + '</span>';
    if (field.type === 'user' || field.id === 'reporter') return personHtml(field.display);
    if (field.id === 'priority' && window.LanaTaskPriority) return LanaTaskPriority.badgeHtml(field.value);
    if (field.type === 'date') return esc(formatDate(F.dayInstant(field.display)));
    return esc(field.display);
  }

  function editorButtons(field, withSave) {
    return '<div class="task-field__buttons">' +
      (withSave ? '<lex-btn size="sm" variant="primary" data-task-field-save="' + esc(field) + '">Save</lex-btn>' : '') +
      '<lex-btn size="sm" variant="ghost" data-task-field-cancel>Cancel</lex-btn></div>';
  }

  // The list under a people, parent or labels search; refreshed alone while typing.
  function pickerOptionsHtml(editing) {
    var field = editing.field;
    var query = editing.query || '';
    var rows = [];
    if (field === 'assigned_to_user_id') {
      rows.push({ value: '', label: 'Unassigned' });
      editing.options.forEach(function (u) { rows.push({ value: u.id, label: u.name, sub: u.email || '' }); });
    } else if (field === 'parent_task_id') {
      rows.push({ value: '', label: 'No parent' });
      editing.options.forEach(function (t) { rows.push({ value: t.id, label: t.title, sub: [t.item_key, t.matter_name].filter(Boolean).join('  ·  ') }); });
    } else if (field === 'labels') {
      var chosen = (editing.draft || []).map(function (l) { return String(l).toLowerCase(); });
      editing.options.forEach(function (o) {
        if (chosen.indexOf(String(o.label).toLowerCase()) === -1) rows.push({ value: o.label, label: o.label, sub: o.count ? o.count + ' task' + (o.count === 1 ? '' : 's') : '' });
      });
      var typed = query.trim();
      var known = rows.some(function (r) { return r.label.toLowerCase() === typed.toLowerCase(); });
      if (typed && !known && chosen.indexOf(typed.toLowerCase()) === -1) rows.unshift({ value: typed, label: 'Create "' + typed + '"', create: true });
    }
    rows = rows.filter(function (r) { return r.create || r.value === '' || F.matches(r, query); });
    if (editing.loading) return '<div class="task-picker__note">Loading...</div>';
    if (!rows.length) return '<div class="task-picker__note">No matches.</div>';
    return rows.slice(0, 30).map(function (r) {
      var selected = field !== 'labels' && String(r.value) === String(editing.current || '');
      return '<button type="button" class="task-picker__option' + (selected ? ' is-selected' : '') + '" data-task-picker-option="' + esc(r.value) + '">' +
        '<span class="task-picker__label">' + esc(r.label) + '</span>' +
        (r.sub ? '<span class="task-picker__sub">' + esc(r.sub) + '</span>' : '') + '</button>';
    }).join('');
  }

  function fieldPickerHtml(field, editing) {
    var placeholders = { assigned_to_user_id: 'Search people', parent_task_id: 'Search tasks by title or key', labels: 'Search or create a label' };
    return [
      '<div class="task-picker" data-task-picker="' + esc(field.id) + '">',
      field.id === 'labels'
        ? '<div class="task-chips task-chips--edit">' + (editing.draft || []).map(function (label, i) {
          return '<span class="task-chip">' + esc(label) + '<button type="button" class="task-chip__remove" data-task-label-remove="' + i + '" aria-label="Remove ' + esc(label) + '">&times;</button></span>';
        }).join('') + '</div>'
        : '',
      '<input type="search" class="task-field__input" data-task-picker-search="' + esc(field.id) + '" placeholder="' + esc(placeholders[field.id] || 'Search') + '" autocomplete="off" value="' + esc(editing.query || '') + '" />',
      field.id === 'parent_task_id'
        ? '<label class="task-picker__toggle"><input type="checkbox" data-task-picker-done' + (editing.includeDone ? ' checked' : '') + ' /> Show done tasks</label>'
        : '',
      '<div class="task-picker__list" data-task-picker-list role="listbox">' + pickerOptionsHtml(editing) + '</div>',
      editorButtons(field.id, field.id === 'labels'),
      '</div>'
    ].join('');
  }

  function fieldEditorHtml(field, editing) {
    var id = esc(field.id);
    if (field.type === 'select') {
      return '<lex-select data-task-field-input="' + id + '" value="' + esc(field.value) + '" options="' + jsonAttr(field.options) + '"></lex-select>' + editorButtons(field.id, false);
    }
    if (field.type === 'date') {
      return '<div class="task-field__date"><lex-input type="date" data-task-field-input="' + id + '" value="' + esc(field.value) + '"></lex-input>' +
        (field.value ? '<lex-btn size="sm" variant="ghost" data-task-field-clear="' + id + '">Clear</lex-btn>' : '') + '</div>' + editorButtons(field.id, false);
    }
    return fieldPickerHtml(field, editing);
  }

  function fieldRowHtml(field) {
    var editing = editingField() === field.id;
    if (editing) {
      return '<div class="task-field is-editing" data-task-field-editor="' + esc(field.id) + '">' +
        '<div class="task-field__label">' + iconHtml(field.icon, 'task-field__icon') + esc(field.label) + '</div>' +
        '<div class="task-field__value">' + fieldEditorHtml(field, state.editing) + '</div></div>';
    }
    var attrs = field.editable
      ? ' data-task-field-row="' + esc(field.id) + '" role="button" tabindex="0" aria-label="' + esc('Change ' + field.label.toLowerCase()) + '"'
      : '';
    return '<div class="task-field' + (field.editable ? ' is-editable' : '') + '"' + attrs + '>' +
      '<div class="task-field__label">' + iconHtml(field.icon, 'task-field__icon') + esc(field.label) + '</div>' +
      '<div class="task-field__value">' + fieldValueHtml(field) + '</div>' +
      (field.editable ? '<span class="task-field__more" aria-hidden="true">' + iconHtml('more-horizontal') + '</span>' : '') +
      '</div>';
  }

  // --- View (one column, like Jira: every detail is edited where it is shown) ---

  function renderTitle(task, view) {
    if (editingField() === 'title') {
      return '<div class="task-title-editor" data-task-field-editor="title">' +
        '<input type="text" class="task-field__input task-field__input--title" data-task-title-input maxlength="500" value="' + esc(state.editing.draft) + '" />' +
        editorButtons('title', true) + '</div>';
    }
    return '<h2 class="task-drawer__title task-detail__title" data-task-field-row="title" data-task-title role="button" tabindex="0" aria-label="Rename task">' + esc(view.title) + '</h2>';
  }

  function addMenuHtml(task) {
    var items = [
      { value: 'checklist', label: 'Checklist item', icon: 'check' },
      { value: 'subtask', label: 'Subtask', icon: 'git-branch' }
    ];
    if (M.canUploadDocuments(task)) items.push({ value: 'document', label: 'Attachment', icon: 'paperclip' });
    return '<lex-dropdown-btn class="task-detail__add" data-task-add-menu button-label="Add" icon="plus" variant="secondary" floating options="' + jsonAttr(items) + '"></lex-dropdown-btn>';
  }

  function renderHeader(task, view) {
    var watch = F.watchState(task);
    var tone = F.statusTone(view.status);
    var crumbs = [
      view.matterId ? '<button type="button" class="task-detail__crumb" data-task-open-matter>' + iconHtml('briefcase') + esc(view.matterLabel) + '</button>' : '<span class="task-detail__crumb">' + iconHtml('briefcase') + esc(view.matterLabel) + '</span>',
      view.key ? '<span class="task-detail__key">' + esc(view.key) + '</span>' : ''
    ].join('');
    return [
      '<div class="task-detail__crumbs">' + crumbs + '</div>',
      renderTitle(task, view),
      '<div class="task-detail__toolbar">' + addMenuHtml(task) + (view.planLabel ? '<lex-badge label="' + esc(view.planLabel) + '" color="blue"></lex-badge>' : '') + '</div>',
      '<div class="task-detail__bar" data-task-bar>',
      '  <span class="task-detail__bar-title" aria-hidden="true">' + esc(view.title) + '</span>',
      '  <span class="task-status-pill task-status-pill--' + esc(tone) + '"><lex-select data-task-status-select aria-label="Status" value="' + esc(view.status) + '" options="' + jsonAttr(M.STATUS_OPTIONS) + '"></lex-select></span>',
      '  <span class="task-detail__bar-spacer"></span>',
      '  <button type="button" class="task-watch' + (watch.watching ? ' is-active' : '') + '" data-task-watch title="' + esc(watch.watching ? 'You are watching this task. Click to stop.' : 'Watch this task') + '"' +
        ' aria-pressed="' + (watch.watching ? 'true' : 'false') + '">' + iconHtml('eye') + '<span>' + watch.count + '</span></button>',
      '  ' + actionsMenuHtml(task),
      '</div>'
    ].join('');
  }

  function renderDescription(view) {
    if (editingField() === 'description') {
      var dirty = String(state.editing.draft || '').trim() !== String(view.description || '').trim();
      return [
        '<section class="my-task-issue-section task-detail__description" data-task-field-editor="description">',
        '<div class="my-task-issue-section__header"><h3>Description <span class="task-unsaved' + (dirty ? '' : ' hidden') + '" data-task-unsaved>Unsaved changes</span></h3></div>',
        '<lex-textarea data-task-description-input rows="5" auto-resize="true" max-rows="16" placeholder="Add a description" value="' + esc(state.editing.draft) + '"></lex-textarea>',
        editorButtons('description', true),
        '</section>'
      ].join('');
    }
    return [
      '<section class="my-task-issue-section task-detail__description">',
      sectionHeader('Description'),
      '<div class="task-detail__description-body" data-task-field-row="description" role="button" tabindex="0" aria-label="Edit description">',
      view.description ? '<p class="my-task-description">' + esc(view.description) + '</p>' : '<p class="my-task-detail__muted">Add a description...</p>',
      '</div>',
      '</section>'
    ].join('');
  }

  function renderDetails(task) {
    return [
      '<section class="my-task-issue-section task-detail__details">',
      sectionHeader('Details'),
      '<div class="task-fields">' + F.detailFields(task).map(fieldRowHtml).join('') + '</div>',
      '</section>'
    ].join('');
  }

  // LANA suggestions for this task (lana_suggestions on the task). Generating:
  // a note. Ready: pick which to add. Reviewed or failed: nothing here (a
  // failure was already sent as a notification).
  function renderSuggestions(task, store) {
    var suggestions = task && task.lana_suggestions;
    if (!suggestions) return '';
    var mark = '<span class="my-task-suggestions__mark" aria-hidden="true">' +
      '<svg viewBox="0 0 8 8" fill="none"><path d="M0 0L8 0M0 0L0 8" stroke="currentColor" stroke-width="1.5"/></svg>' +
      '<svg viewBox="0 0 8 8" fill="none"><path d="M8 8L0 8M8 8L8 0" stroke="currentColor" stroke-width="1.5"/></svg>' +
      '</span>';
    if (suggestions.status === 'generating') {
      return '<div class="my-task-suggestions my-task-suggestions--pending">' + mark +
        '<span>LANA is suggesting subtasks. You will get a notification when they are ready.</span></div>';
    }
    if (suggestions.status !== 'ready') return '';
    var items = M.asArray(suggestions.subtasks);
    var skipped = store.suggestionSkips || {};
    var rows = items.map(function (item, index) {
      return [
        '<label class="my-task-suggestions__item">',
        '  <input type="checkbox" data-task-suggestion-index="' + index + '"' + (skipped[index] ? '' : ' checked') + ' />',
        '  <span class="my-task-suggestions__text">',
        '    <span class="my-task-suggestions__title">' + esc(item && item.title) + '</span>',
        item && item.description ? '    <span class="my-task-suggestions__desc">' + esc(item.description) + '</span>' : '',
        '  </span>',
        '</label>'
      ].join('');
    }).join('');
    return [
      '<div class="my-task-suggestions">',
      '  <div class="my-task-suggestions__head">' + mark + '<span>' + (items.length ? 'LANA suggested these subtasks' : 'LANA has no subtasks to suggest') + '</span></div>',
      rows ? '  <div class="my-task-suggestions__list">' + rows + '</div>' : '',
      '  <div class="my-task-suggestions__actions">',
      items.length ? '    <lex-btn size="sm" variant="primary" data-task-suggestions-review="accept">Add selected</lex-btn>' : '',
      '    <lex-btn size="sm" variant="ghost" data-task-suggestions-review="dismiss">Dismiss</lex-btn>',
      '  </div>',
      '</div>'
    ].join('');
  }

  function renderSubtasks(task, store) {
    var rows = store.subtasks.length
      ? store.subtasks.map(function (item) {
        var done = M.normalizeStatus(item.status) === 'complete';
        return [
          '<div class="my-task-subtask-row">',
          '  <button type="button" class="my-task-subtask-row__check" data-task-subtask-toggle="' + esc(item.id) + '" aria-label="' + (done ? 'Reopen subtask' : 'Complete subtask') + '">' + iconHtml(done ? 'check-circle' : 'circle') + '</button>',
          '  <div class="my-task-subtask-row__body">',
          '    <div class="my-task-subtask-row__title' + (done ? ' is-complete' : '') + '">' + (item.item_key ? '<span class="my-task-issue__key">' + esc(item.item_key) + '</span> ' : '') + esc(item.title) + '</div>',
          '    <div class="my-task-subtask-row__meta">',
          '      <lex-badge label="' + esc(M.statusLabel(item.status)) + '" color="' + esc(M.statusColor(item.status)) + '"></lex-badge>',
          item.assignee ? '      <span>' + esc(item.assignee) + '</span>' : '',
          item.due_date ? '      <span>' + esc(formatDate(item.due_date)) + '</span>' : '',
          '    </div>',
          '  </div>',
          '</div>'
        ].join('');
      }).join('')
      : '<p class="my-task-detail__muted">No subtasks yet.</p>';
    return [
      '<section class="my-task-issue-section">',
      sectionHeader('Subtasks', store.subtasks.length, 'Add subtask', 'subtask'),
      progressHtml(M.progress(store).subtasksDone, store.subtasks.length),
      renderSuggestions(task, store),
      '<div class="my-task-subtask-list">' + rows + '</div>',
      '<div class="my-task-inline-add hidden" data-task-add-panel="subtask">',
      '  <input type="text" data-task-input="subtask" placeholder="Add subtask" />',
      '  <lex-btn size="sm" variant="secondary" data-task-add="subtask" leading-icon="plus">Add</lex-btn>',
      '</div>',
      '</section>'
    ].join('');
  }

  function renderDocumentPickerResults(task, store) {
    if (!M.canUploadDocuments(task)) {
      return '<div class="my-task-document-picker__empty">This task is not on a matter, so there are no matter documents to search. Add a name or a link.</div>';
    }
    if (store.documentsLoading) return '<div class="my-task-document-picker__empty">Loading matter documents...</div>';
    if (!store.documentsLoaded) return '<div class="my-task-document-picker__empty">Search the matter\'s documents or upload a new file.</div>';
    var docs = M.matchingMatterDocuments(store);
    if (!docs.length) return '<div class="my-task-document-picker__empty">No matching matter documents. Upload a new file or paste a link.</div>';
    return docs.map(function (doc) {
      var attached = M.taskHasDocument(store, doc.id);
      return [
        '<button type="button" class="my-task-document-candidate" data-task-document-id="' + esc(doc.id) + '"' + (attached ? ' disabled' : '') + '>',
        '  <span class="my-task-document-candidate__icon">' + iconHtml('file-text') + '</span>',
        '  <span class="my-task-document-candidate__body">',
        '    <strong>' + esc(doc.name) + '</strong>',
        '    <span>' + esc([doc.type, doc.status, doc.added_at ? formatDate(doc.added_at) : ''].filter(Boolean).join(' - ')) + '</span>',
        '  </span>',
        '  <span class="my-task-document-candidate__state">' + (attached ? 'Associated' : 'Associate') + '</span>',
        '</button>'
      ].join('');
    }).join('');
  }

  // "2 of 5 done" with a bar, for the checklist and the subtasks.
  function progressHtml(done, total) {
    if (!total) return '';
    return '<div class="task-checklist-progress"><lex-progress-bar value="' + Math.round(100 * done / total) + '" size="xs" color="success"></lex-progress-bar>' +
      '<span data-task-progress>' + done + ' of ' + total + ' done</span></div>';
  }

  function renderChecklist(store) {
    var p = M.progress(store);
    var rows = store.checklist.length
      ? store.checklist.map(function (item) {
        return '<div class="my-task-checklist-item task-checklist-row">' +
          '<lex-checkbox data-task-checklist-id="' + esc(item.id) + '" label="' + esc(item.title) + '"' + (item.completed ? ' checked="true"' : '') + '></lex-checkbox>' +
          '<button type="button" class="my-task-icon-btn task-row-remove" data-task-checklist-delete="' + esc(item.id) + '" title="Remove item" aria-label="Remove ' + esc(item.title) + '">' + iconHtml('trash-2') + '</button>' +
          '</div>';
      }).join('')
      : '<p class="my-task-detail__muted">No checklist items yet.</p>';
    return [
      '<section class="my-task-issue-section">',
      sectionHeader('Checklist', store.checklist.length, 'Add checklist item', 'checklist'),
      progressHtml(p.checklistDone, p.checklistTotal),
      '<div class="my-task-checklist-list">' + rows + '</div>',
      '<div class="my-task-inline-add hidden" data-task-add-panel="checklist">',
      '  <input type="text" data-task-input="checklist" maxlength="500" placeholder="Add checklist item" />',
      '  <lex-btn size="sm" variant="secondary" data-task-add="checklist" leading-icon="plus">Add</lex-btn>',
      '</div>',
      '</section>'
    ].join('');
  }

  function attachmentIcon(doc) {
    var type = String(doc.type || '').toLowerCase();
    if (type.indexOf('image') === 0) return 'image';
    if (type.indexOf('video') === 0) return 'video';
    return 'file-text';
  }

  function renderDocuments(task, store) {
    var canUpload = M.canUploadDocuments(task);
    var table = store.documents.length
      ? [
        '<div class="task-attachments" role="table" aria-label="Attachments">',
        '  <div class="task-attachments__row task-attachments__row--head" role="row"><span role="columnheader">Name</span><span role="columnheader">Date added</span><span role="columnheader">Added by</span><span></span></div>',
        store.documents.map(function (doc) {
          var docId = doc.documentId || doc.id;
          return '<div class="task-attachments__row" role="row">' +
            '<a class="task-attachments__name" role="cell" href="file-viewer.html?id=' + encodeURIComponent(docId) + '">' + iconHtml(attachmentIcon(doc), 'task-attachments__icon') + '<span>' + esc(doc.name) + '</span></a>' +
            '<span role="cell">' + esc(doc.added_at ? formatDate(doc.added_at) : '') + '</span>' +
            '<span role="cell">' + (doc.added_by ? personHtml(doc.added_by) : '') + '</span>' +
            '<span role="cell"><button type="button" class="my-task-icon-btn task-row-remove" data-task-attachment-remove="' + esc(doc.id) + '" title="Remove from task" aria-label="Remove ' + esc(doc.name) + ' from this task">' + iconHtml('trash-2') + '</button></span>' +
            '</div>';
        }).join(''),
        '</div>'
      ].join('')
      : '<p class="my-task-detail__muted">' + (canUpload ? 'No attachments yet.' : 'Attachments go on workspace tasks. This task is not on a workspace.') + '</p>';
    return [
      '<section class="my-task-issue-section">',
      sectionHeader('Attachments', store.documents.length, canUpload ? 'Add attachment' : '', canUpload ? 'document' : ''),
      table,
      canUpload ? [
        '<div class="my-task-document-add hidden" data-task-add-panel="document">',
        '  <div class="my-task-document-picker">',
        '    <div class="my-task-document-picker__controls">',
        '      <input type="search" data-task-input="document-name" placeholder="Search this workspace\'s documents" autocomplete="off" />',
        '      <button type="button" class="my-task-upload-btn" data-task-document-upload>' + iconHtml('upload') + '<span>Upload</span></button>',
        '      <input type="file" class="hidden" data-task-document-file multiple />',
        '    </div>',
        '    <div class="my-task-document-picker__results" data-task-document-results>' + renderDocumentPickerResults(task, store) + '</div>',
        '  </div>',
        '</div>'
      ].join('') : '',
      '</section>'
    ].join('');
  }

  function renderComposer() {
    return [
      '<div class="my-task-comment-composer">',
      '  <div class="my-task-avatar">' + esc(initialsFor(currentUserName())) + '</div>',
      '  <div class="my-task-comment-composer__body">',
      '    <div class="my-task-comment-composer__box">',
      '      <div class="my-task-comment-toolbar" aria-label="Comment editor tools">',
      '        <button type="button" class="my-task-comment-tool" data-task-comment-tool="bold" title="Bold"><strong>B</strong></button>',
      '        <button type="button" class="my-task-comment-tool" data-task-comment-tool="list" title="Bulleted list">' + iconHtml('list') + '</button>',
      '        <button type="button" class="my-task-comment-tool" data-task-comment-tool="mention" title="Mention">@</button>',
      '        <button type="button" class="my-task-comment-tool" data-task-comment-tool="attach-document" title="Attach document">' + iconHtml('paperclip') + '</button>',
      '        <button type="button" class="my-task-comment-tool" data-task-comment-tool="link" title="Link">' + iconHtml('link') + '</button>',
      '      </div>',
      '      <lex-textarea data-task-input="comment" rows="3" auto-resize="true" max-rows="8" placeholder="Add a comment or press M"></lex-textarea>',
      '      <div class="my-task-mention-picker hidden" data-task-mention-picker></div>',
      '      <div class="my-task-comment-suggestions" aria-label="Comment suggestions">',
      '        <span>Suggestions:</span>',
      '        <button type="button" data-task-comment-template="Looks good!">Looks good</button>',
      '        <button type="button" data-task-comment-template="Need help?">Need help?</button>',
      '        <button type="button" data-task-comment-template="This is blocked.">Blocked</button>',
      '        <button type="button" data-task-comment-template="Can you clarify?">Clarify</button>',
      '        <button type="button" data-task-comment-template="This is on track.">On track</button>',
      '      </div>',
      '    </div>',
      '    <p class="my-task-comment-composer__hint">Tip: press <kbd>M</kbd> to comment</p>',
      '    <div class="my-task-comment-composer__actions">',
      '      <button type="button" class="my-task-comment-cancel" data-task-compose-cancel>Cancel</button>',
      '      <lex-btn size="sm" variant="primary" data-task-add="comment" leading-icon="send">Comment</lex-btn>',
      '    </div>',
      '  </div>',
      '</div>'
    ].join('');
  }

  // "@[Name](id)" shows as an @Name chip; "#[Name](id)" as a document chip.
  function renderCommentContent(content) {
    content = String(content || '');
    var result = '';
    var i = 0;
    while (i < content.length) {
      var at = content.indexOf('@[', i);
      var hash = content.indexOf('#[', i);
      var start = at !== -1 && (hash === -1 || at <= hash) ? at : hash;
      if (start === -1) {
        result += esc(content.substring(i)).split('\n').join('<br>');
        break;
      }
      result += esc(content.substring(i, start)).split('\n').join('<br>');
      var closeBracket = content.indexOf('](', start);
      var closeParen = closeBracket === -1 ? -1 : content.indexOf(')', closeBracket + 2);
      if (closeParen === -1) {
        result += esc(content.substring(start)).split('\n').join('<br>');
        break;
      }
      var name = content.substring(start + 2, closeBracket);
      result += content.charAt(start) === '@'
        ? '<span class="my-task-comment-token my-task-comment-token--mention">@' + esc(name) + '</span>'
        : '<span class="my-task-comment-token my-task-comment-token--document">' + iconHtml('file-text') + esc(name) + '</span>';
      i = closeParen + 1;
    }
    return result;
  }

  function renderCommentActions(comment, isReply) {
    var mine = M.canManageComment(comment, currentUserId());
    var replyCount = M.asArray(comment.replies).length;
    var id = esc(comment.id);
    return [
      '<div class="my-task-comment-actions">',
      '<button type="button" class="my-task-comment-action' + (comment.liked ? ' is-active' : '') + '" data-task-comment-action="like" data-comment-id="' + id + '" title="Like" aria-label="Like">' + iconHtml('thumbs-up') + (comment.like_count ? '<span>' + esc(comment.like_count) + '</span>' : '') + '</button>',
      !isReply ? '<button type="button" class="my-task-comment-action" data-task-comment-action="reply" data-comment-id="' + id + '" title="Reply" aria-label="Reply">' + iconHtml('message-circle') + (replyCount ? '<span>' + esc(replyCount) + '</span>' : '') + '</button>' : '',
      mine ? '<button type="button" class="my-task-comment-action" data-task-comment-action="edit" data-comment-id="' + id + '" title="Edit" aria-label="Edit">' + iconHtml('edit-2') + '</button>' : '',
      mine ? '<button type="button" class="my-task-comment-action" data-task-comment-action="delete" data-comment-id="' + id + '" title="Delete" aria-label="Delete">' + iconHtml('trash') + '</button>' : '',
      '</div>'
    ].join('');
  }

  function renderReply(reply) {
    return [
      '<article class="my-task-comment-thread my-task-comment-thread--reply" data-comment-id="' + esc(reply.id) + '">',
      '  <div class="my-task-avatar my-task-avatar--sm">' + esc(initialsFor(reply.author)) + '</div>',
      '  <div class="my-task-comment-thread__body">',
      '    <div class="my-task-activity-item__meta"><strong>' + esc(reply.author || 'Unknown user') + '</strong><span>' + esc(formatDateTime(reply.created_at)) + '</span>' + (reply.is_edited ? '<span>edited</span>' : '') + '</div>',
      '    <div class="my-task-comment-content" data-task-comment-content="' + esc(reply.id) + '">' + renderCommentContent(reply.content) + '</div>',
      renderCommentActions(reply, true),
      '  </div>',
      '</article>'
    ].join('');
  }

  function renderComment(comment) {
    var replies = M.asArray(comment.replies);
    var id = esc(comment.id);
    return [
      '<article class="my-task-comment-thread' + (comment.is_pinned ? ' is-pinned' : '') + '" data-comment-id="' + id + '">',
      comment.is_pinned ? '  <div class="my-task-comment-pinned">' + iconHtml('pin') + 'Pinned comment</div>' : '',
      '  <div class="my-task-comment-thread__row">',
      '    <div class="my-task-avatar">' + esc(initialsFor(comment.author)) + '</div>',
      '    <div class="my-task-comment-thread__body">',
      '      <div class="my-task-activity-item__meta"><strong>' + esc(comment.author || 'Unknown user') + '</strong><span>' + esc(formatDateTime(comment.created_at)) + '</span>' + (comment.is_edited ? '<span>edited</span>' : '') + '</div>',
      '      <div class="my-task-comment-content" data-task-comment-content="' + id + '">' + renderCommentContent(comment.content) + '</div>',
      renderCommentActions(comment, false),
      '      <div class="my-task-reply-editor hidden" data-task-reply-editor="' + id + '">',
      '        <textarea rows="2" placeholder="Write a reply..."></textarea>',
      '        <div class="my-task-reply-editor__actions">',
      '          <button type="button" class="my-task-comment-action" data-task-comment-action="cancel-reply" data-comment-id="' + id + '">Cancel</button>',
      '          <button type="button" class="my-task-comment-action my-task-comment-action--primary" data-task-comment-action="post-reply" data-comment-id="' + id + '">' + iconHtml('send') + '<span>Reply</span></button>',
      '        </div>',
      '      </div>',
      replies.length ? '      <div class="my-task-comment-replies">' + replies.map(renderReply).join('') + '</div>' : '',
      '    </div>',
      '  </div>',
      '</article>'
    ].join('');
  }

  function renderHistoryItem(item) {
    return [
      '<article class="my-task-activity-item">',
      '  <div class="my-task-avatar my-task-avatar--system">' + esc(initialsFor(item.author || 'System')) + '</div>',
      '  <div class="my-task-activity-item__body">',
      '    <div class="my-task-activity-item__meta"><strong>' + esc(item.author || 'System') + '</strong><span>' + esc(formatDateTime(item.created_at)) + '</span></div>',
      '    <p>' + esc(item.label || 'Updated task') + '</p>',
      '  </div>',
      '</article>'
    ].join('');
  }

  function activeTab(task) {
    return state.activityTabs[M.detailKey(task)] || 'comments';
  }

  function renderActivity(task, store) {
    var tab = activeTab(task);
    var rows = tab === 'history' ? historyRows(task, store) : M.activityRows(task, store, 'comments');
    var empty = tab === 'history'
      ? (store.historyLoading ? 'Loading history...' : 'No history yet.')
      : 'No comments yet.';
    var rowsHtml = rows.length
      ? rows.map(function (item) { return item.content ? renderComment(item) : renderHistoryItem(item); }).join('')
      : '<p class="my-task-detail__muted">' + empty + '</p>';
    return [
      '<section class="my-task-issue-section my-task-activity-section">',
      '<div class="my-task-issue-section__header"><h3>Activity</h3>',
      '<lex-select class="task-activity-select" data-task-activity-select aria-label="Show" value="' + esc(tab) + '" options="' + jsonAttr([{ value: 'comments', label: 'Comments' }, { value: 'history', label: 'History' }]) + '"></lex-select>',
      '</div>',
      '<div class="my-task-activity-list">' + rowsHtml + '</div>',
      tab === 'comments' ? renderComposer() : '',
      '</section>'
    ].join('');
  }

  // Server history when it has loaded; until then, what this panel did.
  function historyRows(task, store) {
    if (Array.isArray(store.history)) return F.historyRows(store.history).concat(store.activity);
    return M.activityRows(task, store, 'history');
  }

  function renderStamps(view) {
    var now = nowMs();
    return '<footer class="task-detail__stamps">' +
      (view.createdAt ? '<span title="' + esc(formatDateTime(view.createdAt)) + '">Created ' + esc(F.relativeTime(view.createdAt, now)) + '</span>' : '') +
      (view.updatedAt ? '<span title="' + esc(formatDateTime(view.updatedAt)) + '">Updated ' + esc(F.relativeTime(view.updatedAt, now)) + '</span>' : '') +
      '</footer>';
  }

  function renderView(task, store) {
    var view = M.viewData(task, taskMatterName(task));
    return [
      '<div class="my-task-issue task-drawer__issue task-detail">',
      renderHeader(task, view),
      renderDescription(view),
      renderDetails(task),
      renderChecklist(store),
      renderSubtasks(task, store),
      renderDocuments(task, store),
      renderActivity(task, store),
      renderStamps(view),
      '</div>'
    ].join('');
  }

  // The title and status stay in view: once the title scrolls away, the
  // status bar sticks to the top and shows the title beside the status.
  var stickyObserver = null;
  function watchSticky() {
    var content = contentEl();
    var title = content && content.querySelector('[data-task-title], [data-task-field-editor="title"]');
    var bar = content && content.querySelector('[data-task-bar]');
    if (stickyObserver) { stickyObserver.disconnect(); stickyObserver = null; }
    if (!title || !bar || typeof IntersectionObserver !== 'function') return;
    stickyObserver = new IntersectionObserver(function (entries) {
      var hidden = entries[0] && !entries[0].isIntersecting;
      bar.classList.toggle('is-stuck', !!hidden);
    }, { threshold: 0 });
    stickyObserver.observe(title);
  }

  // --- Create and edit form ------------------------------------------------

  function pickerHtml(kind, label, value, placeholder, canClear) {
    return [
      '<div class="my-task-scope-field my-task-picker-field">',
      '  <span class="my-task-picker-label">' + esc(label) + '</span>',
      '  <div class="my-task-picker-frame">',
      '    <button type="button" class="my-task-picker-trigger" data-task-pick="' + kind + '" aria-haspopup="dialog">',
      '      <span class="my-task-picker-trigger__label' + (value ? '' : ' is-placeholder') + '">' + esc(value || placeholder) + '</span>',
      '    </button>',
      canClear && value ? '    <button type="button" class="my-task-picker-trigger__clear" data-task-clear="' + kind + '" aria-label="Clear" title="Clear">&times;</button>' : '',
      '    <span class="my-task-picker-trigger__hint" aria-hidden="true">Browse</span>',
      '  </div>',
      '</div>'
    ].join('');
  }

  function renderForm(form) {
    var matterLabel = form.matterId ? (form.matterName ? form.matterName + '  ·  ' + form.matterId : form.matterId) : '';
    return [
      '<div class="task-drawer-form" data-task-form>',
      '  <lex-input data-task-field="title" label="Title" required placeholder="Review intake summary" value="' + esc(form.title) + '"></lex-input>',
      '  <div class="my-task-form-grid">',
      '    <lex-select data-task-field="priority" label="Priority" value="' + esc(form.priority) + '" options="' + jsonAttr(M.PRIORITY_OPTIONS) + '"></lex-select>',
      '    <lex-input data-task-field="due_date" type="date" label="Due date" value="' + esc(form.dueDate) + '"></lex-input>',
      pickerHtml('matter', 'Matter (optional)', matterLabel, 'Pick a matter, or leave blank for a firm task', true),
      '    <lex-select data-task-field="target_type" label="Assign to" value="' + esc(form.targetType) + '" options="' + jsonAttr(M.targetOptions(form.matterId)) + '"></lex-select>',
      form.targetType === 'user' ? pickerHtml('user', 'User', form.assigneeLabel || form.assigneeId, 'Pick a user', false) : '',
      '  </div>',
      '  <lex-textarea data-task-field="description" label="Description" rows="4" auto-resize placeholder="Optional context, scope, or success criteria" value="' + esc(form.description) + '"></lex-textarea>',
      '  <div class="task-drawer-form__actions">',
      '    <lex-btn variant="secondary" data-task-form-cancel>Cancel</lex-btn>',
      '    <lex-btn variant="primary" data-task-form-save>' + 'Create task' + '</lex-btn>',
      '  </div>',
      '</div>'
    ].join('');
  }

  function fieldValue(name) {
    var content = contentEl();
    var field = content && content.querySelector('[data-task-field="' + name + '"]');
    return field ? String(field.value === undefined || field.value === null ? '' : field.value) : null;
  }

  // Copies what the person typed into state.form, before a re-render or a save.
  function readForm() {
    var form = state.form;
    if (!form) return null;
    var map = { title: 'title', priority: 'priority', due_date: 'dueDate', description: 'description', target_type: 'targetType' };
    Object.keys(map).forEach(function (name) {
      var value = fieldValue(name);
      if (value !== null) form[map[name]] = value;
    });
    form.targetType = M.coerceTargetType(form.targetType, form.matterId);
    if (form.targetType !== 'user') {
      form.assigneeId = '';
      form.assigneeLabel = '';
    }
    return form;
  }

  function pickMatter() {
    if (!window.MatterPickerModal || typeof MatterPickerModal.open !== 'function') {
      toast('error', 'The matter picker is not available on this page.');
      return;
    }
    readForm();
    MatterPickerModal.open({
      heading: 'Pick a matter for this task',
      footerHint: 'The task will be created on this matter.',
      hideCreateBtn: true,
      onSelect: function (matterId, matterName) {
        var form = state.form;
        if (!form) return;
        form.matterId = matterId ? String(matterId) : '';
        form.matterName = matterName || '';
        form.targetType = M.coerceTargetType(form.targetType, form.matterId);
        // Who may be assigned depends on the matter.
        form.assigneeId = '';
        form.assigneeLabel = '';
        render();
      }
    });
  }

  function pickUser() {
    if (!window.UserPickerModal || typeof UserPickerModal.open !== 'function') {
      toast('error', 'The user picker is not available on this page.');
      return;
    }
    readForm();
    var form = state.form;
    UserPickerModal.open({
      heading: 'Pick a user to assign',
      footerHint: form.matterId ? 'Pick someone who has access to this matter.' : 'Pick a user in your organization.',
      matterId: form.matterId || null,
      onSelect: function (userId, label) {
        if (!state.form) return;
        state.form.assigneeId = userId ? String(userId) : '';
        state.form.assigneeLabel = label || '';
        render();
      }
    });
  }

  async function saveForm(button) {
    var form = readForm();
    if (!form || state.saving) return;
    var problem = M.validateForm(form);
    if (problem) {
      toast('error', problem);
      return;
    }
    state.saving = true;
    if (button) button.loading = true;
    try {
      var request = M.createRequest(form);
      await api.createTask(request.matterId, request.payload);
      toast('success', form.assigneeId && form.assigneeLabel ? 'Task created and assigned to ' + form.assigneeLabel : 'Task created');
      close();
      notify('created');
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to create the task');
    } finally {
      state.saving = false;
      if (button) button.loading = false;
    }
  }

  function cancelForm() {
    close();
  }

  // --- Actions: status, complete, reopen, delete ----------------------------

  function ensureCloseoutModal() {
    var modal = document.getElementById(CLOSEOUT_ID);
    if (modal) return modal;
    modal = document.createElement('lex-modal');
    modal.id = CLOSEOUT_ID;
    modal.className = 'task-closeout-modal';
    modal.setAttribute('heading', 'Complete task');
    modal.setAttribute('size', 'md');
    modal.setAttribute('hide-actions', '');
    modal.setAttribute('footer-content',
      '<lex-btn variant="secondary" size="md" data-task-closeout="skip">Skip</lex-btn>' +
      '<lex-btn variant="primary" size="md" data-task-closeout="save">Complete task</lex-btn>');
    modal.innerHTML = [
      '<div class="task-closeout">',
      '  <p class="task-closeout__title">Completion notes</p>',
      '  <p class="task-closeout__hint">Optional. Notes are saved with the task for reporting and follow-up.</p>',
      CLOSEOUT_FIELDS.map(function (f) {
        return '  <lex-textarea id="' + f[1] + '" label="' + esc(f[2]) + '" rows="2" placeholder="' + esc(f[3]) + '"></lex-textarea>';
      }).join(''),
      '</div>'
    ].join('');
    document.body.appendChild(modal);
    return modal;
  }

  function closeoutFields() {
    var values = {};
    CLOSEOUT_FIELDS.forEach(function (f) {
      var field = document.getElementById(f[1]);
      values[f[0]] = field ? String(field.value || '') : '';
    });
    return values;
  }

  function openCloseout(task) {
    state.closeoutTask = task;
    var modal = ensureCloseoutModal();
    CLOSEOUT_FIELDS.forEach(function (f) {
      var field = document.getElementById(f[1]);
      if (field) field.value = '';
    });
    modal.open = true;
  }

  async function confirmCloseout(skip) {
    var task = state.closeoutTask;
    if (!task || state.saving) return;
    var commentary = skip ? null : M.closeoutCommentary(closeoutFields());
    state.saving = true;
    try {
      if (typeof api.completeTask === 'function') {
        await api.completeTask(M.taskId(task), commentary ? { closeout_commentary: commentary } : {});
      } else {
        await api.updateTask(M.taskId(task), { status: 'complete' });
      }
      task.status = 'complete';
      toast('success', 'Task marked complete');
      var modal = document.getElementById(CLOSEOUT_ID);
      if (modal) modal.open = false;
      state.closeoutTask = null;
      if (isCurrent(task) && state.mode === 'view') render();
      notify('completed');
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to mark the task complete');
    } finally {
      state.saving = false;
    }
  }

  async function setStatus(rawStatus) {
    var task = state.task;
    if (!task || !M.taskId(task)) return;
    var next = M.normalizeStatus(rawStatus);
    if (next === M.normalizeStatus(task.status)) return;
    if (next === 'complete') {
      openCloseout(task);
      return;
    }
    try {
      await api.updateTask(M.taskId(task), { status: next });
      task.status = next;
      toast('success', 'Status updated');
      render();
      notify('status');
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to update the status');
      render();
    }
  }

  async function handleAction(action) {
    var task = state.task;
    if (!task || !M.taskId(task)) return;
    if (action === 'watch' || action === 'unwatch') {
      if (!!task.watching !== (action === 'unwatch')) return;
      toggleWatch();
      return;
    }
    if (action === 'copy-key') {
      copyKey();
      return;
    }
    if (action === 'open-matter') {
      openMatter();
      return;
    }
    if (action === 'complete') {
      openCloseout(task);
      return;
    }
    if (action === 'reopen') {
      try {
        await api.updateTask(M.taskId(task), { status: 'pending' });
        task.status = 'pending';
        toast('success', 'Task reopened');
        render();
        notify('reopened');
      } catch (error) {
        toast('error', (error && error.message) || 'Unable to reopen the task');
      }
      return;
    }
    if (action === 'delete') {
      var confirmDelete = await Lex.Modal.confirmAsync('Delete Task', 'Delete this task? This cannot be undone.', {
        variant: 'danger',
        confirmText: 'Delete'
      });
      if (!confirmDelete) return;
      try {
        await api.deleteTask(M.taskId(task));
        toast('success', 'Task deleted');
        close();
        notify('deleted');
      } catch (error) {
        toast('error', (error && error.message) || 'Unable to delete the task');
      }
    }
  }

  function openMatter() {
    var target = M.openInMatter(state.task);
    if (!target) return;
    close();
    if (window.Lex && Lex.Nav && typeof Lex.Nav.go === 'function') {
      Lex.Nav.go(target.page, { params: target.params });
    }
  }

  // --- Editing in place ---------------------------------------------------------
  // state.editing = { field, draft, current, query, options, loading, includeDone }.
  // A pick saves at once (status, priority, dates, people, parent); text and
  // labels save with Save or Enter. Escape, Cancel or a click elsewhere drops it.

  function findField(task, id) {
    return F.detailFields(task).filter(function (f) { return f.id === id; })[0] || null;
  }

  function startEdit(id) {
    var task = state.task;
    if (!task || state.saving) return;
    if (editingField() === id) return;
    var field = findField(task, id);
    var draft = id === 'title' ? M.taskTitle(task)
      : id === 'description' ? String(M.firstDefined(task.description, task.notes, ''))
        : field ? (Array.isArray(field.value) ? field.value.slice() : field.value) : '';
    state.editing = { field: id, draft: draft, current: field ? field.value : '', query: '', options: [], loading: false, includeDone: false };
    render();
    loadPickerOptions();
  }

  function cancelEdit() {
    if (!state.editing) return;
    state.editing = null;
    render();
  }

  function focusEditor() {
    var content = contentEl();
    if (!content || !state.editing) return;
    var el = content.querySelector('[data-task-title-input], [data-task-picker-search], [data-task-description-input], [data-task-field-input]');
    if (!el) return;
    var native = el.querySelector ? el.querySelector('textarea, input') : null;
    var target = native || el;
    if (typeof target.focus === 'function') target.focus();
  }

  var pickerTimer = null;
  async function loadPickerOptions() {
    var editing = state.editing;
    var task = state.task;
    if (!editing || !task || !window.api) return;
    var field = editing.field;
    if (field !== 'assigned_to_user_id' && field !== 'parent_task_id' && field !== 'labels') return;
    editing.loading = true;
    refreshPickerList();
    try {
      if (field === 'assigned_to_user_id') {
        var store = getStore(task);
        if (!store.mentionsLoaded) {
          var response = task.matter_id && api.getMentionableUsers ? await api.getMentionableUsers(task.matter_id) : await api.getUsers(1, 200, {});
          store.mentionUsers = M.normalizeMentionUsersResponse(response);
          store.mentionsLoaded = true;
        }
        editing.options = store.mentionUsers;
      } else if (field === 'parent_task_id') {
        var parents = await api.getTaskParentOptions(M.taskId(task), editing.query, editing.includeDone);
        editing.options = M.asArray(parents && parents.data);
      } else {
        var labels = await api.getTaskLabels(editing.query);
        editing.options = M.asArray(labels && labels.data);
      }
    } catch (error) {
      editing.options = [];
      toast('error', (error && error.message) || 'Unable to load the choices');
    } finally {
      if (state.editing === editing) {
        editing.loading = false;
        refreshPickerList();
      }
    }
  }

  // Only the list changes while typing, so the search box keeps its focus.
  function refreshPickerList() {
    var content = contentEl();
    var list = content && content.querySelector('[data-task-picker-list]');
    if (list && state.editing) list.innerHTML = pickerOptionsHtml(state.editing);
  }

  function onPickerSearch(value) {
    var editing = state.editing;
    if (!editing) return;
    editing.query = String(value || '');
    if (editing.field === 'assigned_to_user_id') {
      refreshPickerList();
      return;
    }
    clearTimeout(pickerTimer);
    pickerTimer = setTimeout(loadPickerOptions, 200);
  }

  function addLabel(value) {
    var editing = state.editing;
    if (!editing || editing.field !== 'labels') return;
    var result = F.normalizeLabels((editing.draft || []).concat([value]));
    if (result.problem) {
      toast('warning', result.problem);
      return;
    }
    editing.draft = result.labels;
    editing.query = '';
    render();
    loadPickerOptions();
  }

  function removeLabel(index) {
    var editing = state.editing;
    if (!editing || editing.field !== 'labels') return;
    editing.draft.splice(Number(index), 1);
    render();
  }

  function pickOption(value) {
    var editing = state.editing;
    if (!editing) return;
    if (editing.field === 'labels') {
      addLabel(value);
      return;
    }
    saveField(editing.field, value);
  }

  function saveCurrent() {
    var editing = state.editing;
    if (!editing) return;
    var content = contentEl();
    if (editing.field === 'title') {
      var input = content && content.querySelector('[data-task-title-input]');
      saveField('title', input ? input.value : editing.draft);
    } else if (editing.field === 'description') {
      var box = content && content.querySelector('[data-task-description-input]');
      saveField('description', box ? box.value : editing.draft);
    } else if (editing.field === 'labels') {
      saveField('labels', editing.draft);
    }
  }

  async function saveField(id, value) {
    var task = state.task;
    if (!task || state.saving) return;
    if (id === 'status') {
      state.editing = null;
      setStatus(value);
      return;
    }
    if (F.unchanged(id, value, task)) {
      cancelEdit();
      return;
    }
    var request = F.patchFor(id, value, task);
    if (request.problem) {
      toast('error', request.problem);
      return;
    }
    state.saving = true;
    try {
      await api.updateTask(M.taskId(task), request.body);
      state.editing = null;
      Object.assign(task, request.body);
      await refreshTask(task);
      notify('updated');
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to save the change');
    } finally {
      state.saving = false;
    }
  }

  /**
   * Reads the task again so the panel shows what the server saved (names,
   * parent, watchers, checklist, attachments). The open comments stay.
   */
  async function refreshTask(task) {
    if (!task || !M.taskId(task) || !window.api || typeof api.get !== 'function') {
      if (isCurrent(task) && state.mode === 'view') render();
      return;
    }
    try {
      var fresh = await fetchTask(M.taskId(task), task.matter_id);
      if (fresh && M.taskId(fresh)) {
        Object.assign(task, fresh);
        var store = getStore(task);
        if (Array.isArray(fresh.checklist)) store.checklist = fresh.checklist.map(M.normalizeChecklistItem);
        if (Array.isArray(fresh.attachments)) store.documents = fresh.attachments.map(M.normalizeDocument);
        store.history = null;
      }
    } catch (error) {
      console.warn('[TaskDrawer] Failed to refresh the task:', error && error.message);
    }
    if (isCurrent(task) && state.mode === 'view') {
      render();
      if (activeTab(task) === 'history') loadHistory(task);
    }
  }

  async function loadHistory(task) {
    if (!task || !window.api || typeof api.getTaskHistory !== 'function') return;
    var store = getStore(task);
    if (store.historyLoading || Array.isArray(store.history)) return;
    store.historyLoading = true;
    try {
      var response = await api.getTaskHistory(M.taskId(task));
      store.history = M.asArray(response && response.data);
    } catch (error) {
      console.warn('[TaskDrawer] Failed to load history:', error && error.message);
    } finally {
      store.historyLoading = false;
      if (isCurrent(task) && state.mode === 'view' && activeTab(task) === 'history') render();
    }
  }

  async function toggleWatch() {
    var task = state.task;
    if (!task || state.saving) return;
    var watching = !!task.watching;
    state.saving = true;
    try {
      if (watching) await api.unwatchTask(M.taskId(task));
      else await api.watchTask(M.taskId(task));
      task.watching = !watching;
      toast('success', watching ? 'You stopped watching this task' : 'You will get alerts when this task changes');
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to change watching');
    } finally {
      state.saving = false;
    }
    await refreshTask(task);
  }

  async function copyKey() {
    var task = state.task;
    var key = task && (task.item_key || M.taskId(task));
    if (!key) return;
    try {
      await navigator.clipboard.writeText(String(key));
      toast('success', 'Copied ' + key);
    } catch (error) {
      toast('error', 'Unable to copy');
    }
  }

  function openAddPanel(name) {
    var content = contentEl();
    var trigger = content && content.querySelector('[data-task-focus="' + name + '"]');
    var panel = content && content.querySelector('[data-task-add-panel="' + name + '"]');
    if (!panel) return;
    if (panel.classList.contains('hidden')) togglePanel(name, trigger);
    if (name === 'document') loadMatterDocuments(false);
    if (panel.scrollIntoView) panel.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // --- Details: inputs, checklist, subtasks, documents ----------------------

  function inputRaw(name) {
    var content = contentEl();
    var input = content && content.querySelector('[data-task-input="' + name + '"]');
    return input ? String(input.value || '') : '';
  }

  function inputValue(name) {
    return inputRaw(name).trim();
  }

  function setInputValue(name, value) {
    var content = contentEl();
    var input = content && content.querySelector('[data-task-input="' + name + '"]');
    if (!input) return;
    input.value = value || '';
    var native = input.querySelector && input.querySelector('textarea, input');
    if (native) native.value = value || '';
    if (name === 'comment') updateComposerState();
  }

  function togglePanel(name, trigger) {
    var content = contentEl();
    var panel = content && content.querySelector('[data-task-add-panel="' + name + '"]');
    if (!panel) return;
    var shouldOpen = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !shouldOpen);
    if (trigger && trigger.setAttribute) {
      var label = trigger.getAttribute('data-task-add-label') || 'Add';
      trigger.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
      trigger.setAttribute('title', shouldOpen ? 'Dismiss' : label);
      trigger.setAttribute('aria-label', shouldOpen ? 'Dismiss' : label);
    }
    var input = panel.querySelector && panel.querySelector('[data-task-input]');
    if (shouldOpen) {
      if (input && input.focus) input.focus();
    } else if (input) {
      input.value = '';
    }
  }

  function addActivity(store, label) {
    store.activity.unshift({ type: 'history', label: label, author: currentUserName(), created_at: nowIso() });
  }

  // The matter page's Board shows subtasks as cards; refresh it after a saved subtask change.
  function subtasksChanged(store) {
    if (store && store.subtasksRemote) notify('subtasks');
  }

  async function addItem(kind) {
    var task = state.task;
    if (!task) return;
    var store = getStore(task);
    if (kind === 'checklist') {
      var checklist = inputValue('checklist');
      if (!checklist) return;
      try {
        var added = await api.addTaskChecklistItem(M.taskId(task), checklist);
        store.checklist.push(M.normalizeChecklistItem(added && added.data ? added.data : added, store.checklist.length));
      } catch (error) {
        toast('error', (error && error.message) || 'Unable to add the checklist item');
        return;
      }
      addActivity(store, 'Added checklist item "' + checklist + '"');
      render();
      openAddPanel('checklist');
      return;
    }
    if (kind === 'subtask') {
      var subtask = inputValue('subtask');
      if (!subtask) return;
      if (store.subtasksRemote && window.api && api.createSubtask) {
        try {
          var created = await api.createSubtask({ name: subtask, parent_task_id: M.taskId(task) });
          store.subtasks.push(M.normalizeSubtask(created && created.data ? created.data : created, store.subtasks.length));
        } catch (error) {
          toast('error', (error && error.message) || 'Failed to add subtask');
          return;
        }
      } else {
        store.subtasks.push(M.normalizeSubtask({ id: 'local-subtask-' + nowMs(), title: subtask, status: 'pending' }, store.subtasks.length));
      }
      addActivity(store, 'Added subtask "' + subtask + '"');
      render();
      subtasksChanged(store);
      return;
    }
    if (kind === 'document') {
      var match = M.findMatchingMatterDocument(store, inputValue('document-name'));
      if (match) associateDocument(match);
      else toast('warning', 'Pick a document from the list, or upload one.');
      return;
    }
    if (kind === 'comment') {
      var draft = M.serializeDraft(store, inputRaw('comment'));
      if (!draft.content) return;
      if (store.commentsRemote && window.api && api.createResourceComment) {
        try {
          var body = { content: draft.content };
          if (draft.mentions.length) body.mentions = draft.mentions;
          var response = await api.createResourceComment('task', M.taskId(task), body);
          store.comments.unshift(M.normalizeComment(response && response.data ? response.data : response, 0, commentCtx()));
        } catch (error) {
          toast('error', (error && error.message) || 'Failed to post comment');
          return;
        }
      } else {
        store.comments.unshift(M.normalizeComment({ id: 'local-comment-' + nowMs(), author_name: currentUserName(), author_id: currentUserId(), content: draft.content, created_at: nowIso() }, 0, commentCtx()));
      }
      M.resetDraftMentions(store);
      state.activityTabs[M.detailKey(task)] = 'comments';
      render();
    }
  }

  function toggleChecklist(itemId, checked) {
    var task = state.task;
    if (!task) return;
    var store = getStore(task);
    var item = store.checklist.find(function (entry) { return String(entry.id) === String(itemId); });
    if (!item || item.completed === !!checked) return;
    item.completed = !!checked;
    api.updateTaskChecklistItem(M.taskId(task), item.id, { completed: item.completed }).then(function () {
      addActivity(store, (item.completed ? 'Checked' : 'Unchecked') + ' checklist item "' + item.title + '"');
      if (isCurrent(task)) render();
    }).catch(function (error) {
      item.completed = !item.completed;
      toast('error', (error && error.message) || 'Unable to update the checklist item');
      if (isCurrent(task)) render();
    });
  }

  async function removeChecklistItem(itemId) {
    var task = state.task;
    if (!task) return;
    var store = getStore(task);
    var item = store.checklist.find(function (entry) { return String(entry.id) === String(itemId); });
    if (!item) return;
    try {
      await api.deleteTaskChecklistItem(M.taskId(task), item.id);
      store.checklist = store.checklist.filter(function (entry) { return entry !== item; });
      addActivity(store, 'Removed checklist item "' + item.title + '"');
      render();
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to remove the checklist item');
    }
  }

  async function removeAttachment(attachmentId) {
    var task = state.task;
    if (!task) return;
    var store = getStore(task);
    var doc = store.documents.find(function (entry) { return String(entry.id) === String(attachmentId); });
    if (!doc) return;
    try {
      await api.removeTaskAttachment(M.taskId(task), doc.id);
      store.documents = store.documents.filter(function (entry) { return entry !== doc; });
      addActivity(store, 'Removed attachment "' + doc.name + '"');
      render();
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to remove the attachment');
    }
  }

  async function toggleSubtask(subtaskId) {
    var task = state.task;
    if (!task) return;
    var store = getStore(task);
    var item = store.subtasks.find(function (entry) { return String(entry.id) === String(subtaskId); });
    if (!item) return;
    var previous = item.status;
    item.status = M.normalizeStatus(item.status) === 'complete' ? 'pending' : 'complete';
    render();
    if (store.subtasksRemote && window.api && api.updateSubtask && M.isUuid(item.id)) {
      try {
        await api.updateSubtask(item.id, { status: item.status === 'complete' ? 'completed' : 'pending' });
      } catch (error) {
        item.status = previous;
        toast('error', (error && error.message) || 'Failed to update subtask');
        render();
        return;
      }
    }
    addActivity(store, (item.status === 'complete' ? 'Completed' : 'Reopened') + ' subtask "' + item.title + '"');
    render();
    subtasksChanged(store);
  }

  async function reviewSuggestions(decision) {
    var task = state.task;
    if (!task || !task.lana_suggestions || !window.api || !api.reviewTaskSuggestions) return;
    var store = getStore(task);
    var skipped = store.suggestionSkips || {};
    var accept = decision === 'accept'
      ? M.asArray(task.lana_suggestions.subtasks).map(function (_item, index) { return index; }).filter(function (index) { return !skipped[index]; })
      : [];
    try {
      var response = await api.reviewTaskSuggestions(M.taskId(task), accept);
      var result = response && response.data ? response.data : response;
      var added = M.asArray(result && result.subtasks).map(M.normalizeSubtask);
      store.subtasks = store.subtasks.concat(added);
      task.lana_suggestions = (result && result.lana_suggestions) || { status: 'reviewed' };
      store.suggestionSkips = {};
      if (added.length) addActivity(store, 'Added ' + added.length + ' LANA subtask' + (added.length === 1 ? '' : 's'));
      render();
      notify('subtasks');
    } catch (error) {
      toast('error', (error && error.message) || 'Failed to save your choice');
    }
  }

  function updateDocumentResults() {
    var task = state.task;
    var content = contentEl();
    var results = content && content.querySelector('[data-task-document-results]');
    if (task && results) results.innerHTML = renderDocumentPickerResults(task, getStore(task));
  }

  async function loadMatterDocuments(force) {
    var task = state.task;
    if (!task || !M.canUploadDocuments(task)) return;
    var store = getStore(task);
    if (store.documentsLoaded && !force) {
      updateDocumentResults();
      return;
    }
    store.documentsLoading = true;
    updateDocumentResults();
    try {
      var response = api.getMatterDocuments
        ? await api.getMatterDocuments(task.matter_id, 1, 100)
        : await api.get('/api/v1/matters/' + encodeURIComponent(task.matter_id) + '/documents?limit=100');
      store.matterDocuments = M.normalizeMatterDocumentsResponse(response);
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to load the matter\'s documents');
      store.matterDocuments = [];
    } finally {
      store.documentsLoaded = true;
      store.documentsLoading = false;
      updateDocumentResults();
    }
  }

  function searchDocuments(value) {
    var task = state.task;
    if (!task) return;
    var store = getStore(task);
    store.documentSearch = String(value || '');
    updateDocumentResults();
    if (M.canUploadDocuments(task) && !store.documentsLoaded && !store.documentsLoading) loadMatterDocuments(false);
  }

  function associateDocument(doc) {
    var task = state.task;
    if (!task || !doc) return;
    var store = getStore(task);
    if (M.taskHasDocument(store, doc.id)) {
      toast('warning', 'Document already associated');
      return;
    }
    attachDocument(task, doc).then(function (ok) {
      if (ok && isCurrent(task)) render();
    });
  }

  /** Saves the link on the server and adds the row; false when it failed. */
  async function attachDocument(task, doc) {
    var store = getStore(task);
    try {
      var response = await api.attachTaskDocument(M.taskId(task), doc.id);
      var saved = response && response.data ? response.data : response;
      store.documents.push(M.normalizeDocument(Object.assign({ document_id: doc.id, name: doc.name, content_type: doc.type, added_by_name: currentUserName(), added_at: nowIso() }, saved || {}), store.documents.length));
      addActivity(store, 'Attached "' + doc.name + '"');
      return true;
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to attach the document');
      return false;
    }
  }

  async function uploadDocuments(files) {
    var task = state.task;
    if (!task || !M.canUploadDocuments(task)) {
      toast('warning', 'Uploads need a task on a matter.');
      return;
    }
    var list = Array.prototype.slice.call(files || []).filter(Boolean);
    if (!list.length) return;
    var store = getStore(task);
    try {
      for (var i = 0; i < list.length; i += 1) {
        var file = list[i];
        var result = (await api.uploadDocument(file, task.matter_id)) || {};
        var doc = M.normalizeMatterDocument({
          id: M.firstDefined(result.document_id, result.file_id, result.id),
          filename: M.firstDefined(result.filename, file.name),
          content_type: file.type || 'document',
          status: M.firstDefined(result.status, 'uploaded')
        }, i);
        if (!M.taskHasDocument(store, doc.id)) await attachDocument(task, doc);
      }
      store.documentsLoaded = false;
      addActivity(store, 'Uploaded and associated ' + list.length + ' document' + (list.length === 1 ? '' : 's'));
      toast('success', list.length === 1 ? 'Document uploaded' : 'Documents uploaded');
      render();
      loadMatterDocuments(true);
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to upload the document');
    }
  }

  // --- Comments --------------------------------------------------------------

  function commentInput() {
    var content = contentEl();
    return content && content.querySelector('[data-task-input="comment"]');
  }

  function commentTextarea() {
    var input = commentInput();
    return input && input.querySelector ? input.querySelector('textarea') : null;
  }

  function updateComposerState() {
    var content = contentEl();
    var input = commentInput();
    var composer = content && content.querySelector('.my-task-comment-composer');
    if (!input || !composer) return;
    var raw = String(input.value || '');
    if (composer.classList) composer.classList.toggle('has-content', !!raw.trim());
    if (!state.task) return;
    var store = getStore(state.task);
    if (raw.trim()) M.reconcileDraftMentions(store, raw);
    else M.resetDraftMentions(store);
  }

  function focusComposer() {
    var input = commentInput();
    if (!input && state.task) {
      state.activityTabs[M.detailKey(state.task)] = 'comments';
      render();
      nextFrame(focusComposer);
      return;
    }
    if (!input) return;
    var native = commentTextarea();
    if (native && typeof native.focus === 'function') {
      native.focus();
      if (typeof native.setSelectionRange === 'function') native.setSelectionRange(native.value.length, native.value.length);
      return;
    }
    if (typeof input.focus === 'function') input.focus();
  }

  function cancelCompose() {
    setInputValue('comment', '');
    if (state.task) M.resetDraftMentions(getStore(state.task));
    var native = commentTextarea();
    if (native && typeof native.blur === 'function') native.blur();
    hideMentionPicker();
    updateComposerState();
  }

  function mentionPicker() {
    var content = contentEl();
    return content && content.querySelector('[data-task-mention-picker]');
  }

  function hideMentionPicker() {
    var picker = mentionPicker();
    if (!picker) return;
    picker.classList.add('hidden');
    picker.innerHTML = '';
  }

  function currentMentionTrigger() {
    var textarea = commentTextarea();
    return textarea ? M.mentionTrigger(textarea.value, textarea.selectionStart || 0) : null;
  }

  function renderMentionRows(store) {
    if (store.mentionsLoading || !store.mentionsLoaded) return '<div class="my-task-mention-picker__empty">Loading people...</div>';
    var users = M.matchingMentionUsers(store);
    if (!users.length) return '<div class="my-task-mention-picker__empty">No matching people.</div>';
    return users.map(function (user) {
      return [
        '<button type="button" class="my-task-mention-option" data-task-mention-id="' + esc(user.id) + '" data-task-mention-name="' + esc(user.name) + '">',
        '  <span class="my-task-mention-option__avatar">' + esc(initialsFor(user.name)) + '</span>',
        '  <span class="my-task-mention-option__body"><strong>' + esc(user.name) + '</strong>' +
          (user.email || user.role ? '<span>' + esc([user.email, user.role].filter(Boolean).join(' - ')) + '</span>' : '') + '</span>',
        '</button>'
      ].join('');
    }).join('');
  }

  function updateMentionPicker(forceOpen) {
    var task = state.task;
    var picker = mentionPicker();
    if (!task || !picker) return;
    var trigger = currentMentionTrigger();
    if (!trigger && !forceOpen) {
      hideMentionPicker();
      return;
    }
    var store = getStore(task);
    store.mentionFilter = trigger ? trigger.filter : '';
    picker.innerHTML = renderMentionRows(store);
    picker.classList.remove('hidden');
    if (!store.mentionsLoaded && !store.mentionsLoading) loadMentionUsers();
  }

  async function loadMentionUsers() {
    var task = state.task;
    if (!task) return;
    var store = getStore(task);
    if (store.mentionsLoaded || store.mentionsLoading) {
      updateMentionPicker(true);
      return;
    }
    store.mentionsLoading = true;
    updateMentionPicker(true);
    try {
      var response;
      if (task.matter_id && api.getMentionableUsers) response = await api.getMentionableUsers(task.matter_id);
      else if (api.getUsers) response = await api.getUsers(1, 200, {});
      else response = await api.get('/api/v1/admin/users?page=1&page_size=200');
      store.mentionUsers = M.normalizeMentionUsersResponse(response);
    } catch (error) {
      toast('error', (error && error.message) || 'Unable to load people to mention');
      store.mentionUsers = [];
    } finally {
      store.mentionsLoaded = true;
      store.mentionsLoading = false;
      updateMentionPicker(true);
    }
  }

  function insertMention(userId, userName) {
    var input = commentInput();
    var textarea = commentTextarea();
    if (!input || !textarea || !userId || !userName || !state.task) return;
    var trigger = currentMentionTrigger();
    var start = trigger ? trigger.start : (textarea.selectionStart || textarea.value.length);
    var end = trigger ? trigger.end : (textarea.selectionEnd || start);
    var display = M.mentionDisplay(userName);
    if (!display) return;
    var token = display + (/\s/.test(textarea.value.charAt(end)) ? '' : ' ');
    if (typeof textarea.setRangeText === 'function') textarea.setRangeText(token, start, end, 'end');
    else textarea.value = textarea.value.slice(0, start) + token + textarea.value.slice(end);
    M.addDraftMention(getStore(state.task), userId, userName, start, textarea.value);
    input.value = textarea.value;
    if (typeof textarea.dispatchEvent === 'function' && typeof Event === 'function') textarea.dispatchEvent(new Event('input', { bubbles: true }));
    hideMentionPicker();
    updateComposerState();
    if (typeof textarea.focus === 'function') textarea.focus();
  }

  function insertCommentText(prefix, suffix, placeholder) {
    focusComposer();
    nextFrame(function () {
      var input = commentInput();
      var textarea = commentTextarea();
      if (!input || !textarea) return;
      var start = textarea.selectionStart || 0;
      var end = textarea.selectionEnd || start;
      var text = String(prefix || '') + (textarea.value.slice(start, end) || placeholder || '') + String(suffix || '');
      if (typeof textarea.setRangeText === 'function') textarea.setRangeText(text, start, end, 'end');
      else textarea.value = textarea.value.slice(0, start) + text + textarea.value.slice(end);
      input.value = textarea.value;
      updateComposerState();
    });
  }

  function handleCommentTool(tool) {
    if (tool === 'bold') return insertCommentText('**', '**', 'bold text');
    if (tool === 'list') return insertCommentText('\n- ', '', 'list item');
    if (tool === 'link') return insertCommentText('[', '](https://)', 'link text');
    if (tool === 'mention') {
      focusComposer();
      nextFrame(function () {
        var textarea = commentTextarea();
        if (!textarea) return;
        var start = textarea.selectionStart || 0;
        if (start === 0 || textarea.value.charAt(start - 1) !== '@') insertCommentText('@', '', '');
        loadMentionUsers();
      });
      return;
    }
    if (tool === 'attach-document') {
      var content = contentEl();
      var panel = content && content.querySelector('[data-task-add-panel="document"]');
      if (panel && panel.classList.contains('hidden')) togglePanel('document', content.querySelector('[data-task-focus="document"]'));
      loadMatterDocuments(false);
      return;
    }
    focusComposer();
  }

  function findComment(comments, commentId) {
    comments = M.asArray(comments);
    for (var i = 0; i < comments.length; i += 1) {
      if (String(comments[i].id) === String(commentId)) return comments[i];
      var nested = findComment(comments[i].replies, commentId);
      if (nested) return nested;
    }
    return null;
  }

  function removeComment(comments, commentId) {
    comments = M.asArray(comments);
    for (var i = 0; i < comments.length; i += 1) {
      if (String(comments[i].id) === String(commentId)) {
        comments.splice(i, 1);
        return true;
      }
      if (removeComment(comments[i].replies, commentId)) return true;
    }
    return false;
  }

  function isSynced(store, commentId) {
    return !!(store.commentsRemote && window.api && M.isUuid(commentId));
  }

  function startCommentEdit(comment) {
    var content = contentEl();
    var target = content && content.querySelector('[data-task-comment-content="' + cssEscape(comment.id) + '"]');
    if (!target) return;
    target.innerHTML = [
      '<div class="my-task-comment-edit">',
      '  <textarea rows="3">' + esc(comment.content || '') + '</textarea>',
      '  <div class="my-task-reply-editor__actions">',
      '    <button type="button" class="my-task-comment-action" data-task-comment-action="cancel-edit" data-comment-id="' + esc(comment.id) + '">Cancel</button>',
      '    <button type="button" class="my-task-comment-action my-task-comment-action--primary" data-task-comment-action="save-edit" data-comment-id="' + esc(comment.id) + '">' + iconHtml('send') + '<span>Save</span></button>',
      '  </div>',
      '</div>'
    ].join('');
    var textarea = target.querySelector && target.querySelector('textarea');
    if (textarea && textarea.focus) {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }

  async function handleCommentAction(action, commentId, actionEl) {
    var task = state.task;
    var store = task && getStore(task);
    var comment = store && findComment(store.comments, commentId);
    if (!task || !store || !comment) return;
    if (action === 'reply') {
      var editor = contentEl().querySelector('[data-task-reply-editor="' + cssEscape(commentId) + '"]');
      if (editor) {
        editor.classList.toggle('hidden');
        var replyBox = editor.querySelector('textarea');
        if (!editor.classList.contains('hidden') && replyBox) replyBox.focus();
      }
      return;
    }
    if (action === 'cancel-reply') {
      var cancelEditor = actionEl.closest('.my-task-reply-editor');
      if (cancelEditor) cancelEditor.classList.add('hidden');
      return;
    }
    if (action === 'post-reply') {
      var replyEditor = actionEl.closest('.my-task-reply-editor');
      var textarea = replyEditor && replyEditor.querySelector('textarea');
      var text = textarea ? textarea.value.trim() : '';
      if (!text) {
        toast('warning', 'Please enter a reply');
        return;
      }
      comment.replies = comment.replies || [];
      if (isSynced(store, commentId)) {
        try {
          var replyResponse = await api.replyToComment(commentId, { content: text });
          comment.replies.push(M.normalizeComment(replyResponse && replyResponse.data ? replyResponse.data : replyResponse, 0, commentCtx()));
        } catch (error) {
          toast('error', (error && error.message) || 'Failed to post reply');
          return;
        }
      } else {
        comment.replies.push(M.normalizeComment({ id: 'local-reply-' + nowMs(), author_name: currentUserName(), author_id: currentUserId(), content: text, created_at: nowIso() }, 0, commentCtx()));
      }
      addActivity(store, 'Replied to a comment');
      render();
      return;
    }
    if (action === 'like') {
      var nextLiked = !comment.liked;
      if (isSynced(store, commentId) && api.likeComment && api.unlikeComment) {
        try {
          var likeResponse = nextLiked ? await api.likeComment(commentId) : await api.unlikeComment(commentId);
          var likeState = likeResponse && likeResponse.data ? likeResponse.data : likeResponse;
          comment.liked = likeState && likeState.liked !== undefined ? !!likeState.liked : nextLiked;
          comment.like_count = likeState && likeState.like_count !== undefined
            ? Number(likeState.like_count) || 0
            : Math.max(0, Number(comment.like_count || 0) + (nextLiked ? 1 : -1));
        } catch (error) {
          toast('error', (error && error.message) || 'Failed to update like');
          return;
        }
      } else {
        comment.liked = nextLiked;
        comment.like_count = Math.max(0, Number(comment.like_count || 0) + (nextLiked ? 1 : -1));
      }
      render();
      return;
    }
    if (action === 'edit') {
      startCommentEdit(comment);
      return;
    }
    if (action === 'cancel-edit') {
      render();
      return;
    }
    if (action === 'save-edit') {
      var editBox = actionEl.closest('.my-task-comment-edit');
      var editArea = editBox && editBox.querySelector('textarea');
      var edited = editArea ? editArea.value.trim() : '';
      if (!edited) {
        toast('warning', 'Comment cannot be empty');
        return;
      }
      if (isSynced(store, commentId)) {
        try {
          await api.updateComment(commentId, { content: edited });
        } catch (error) {
          toast('error', (error && error.message) || 'Failed to update comment');
          return;
        }
      }
      comment.content = edited;
      comment.is_edited = true;
      addActivity(store, 'Edited a comment');
      render();
      return;
    }
    if (action === 'delete') {
      Lex.Modal.confirm('Delete Comment', 'Are you sure you want to delete this comment? This action cannot be undone.', async function () {
        if (isSynced(store, commentId)) {
          try {
            await api.deleteComment(commentId);
          } catch (error) {
            toast('error', (error && error.message) || 'Failed to delete comment');
            return;
          }
        }
        if (removeComment(store.comments, commentId)) {
          addActivity(store, 'Deleted a comment');
          render();
        }
      }, { variant: 'danger', confirmText: 'Delete' });
    }
  }

  // --- Server loads ------------------------------------------------------------

  async function loadComments(task) {
    if (!window.api || !api.getResourceComments || !M.loadsServerComments(task)) return;
    var store = getStore(task);
    if (store.commentsRemote || store.commentsLoading) return;
    store.commentsLoading = true;
    try {
      var response = await api.getResourceComments('task', M.taskId(task), { limit: 100, include_replies: true });
      var payload = response && response.data ? response.data : response;
      store.comments = M.asArray(payload && payload.comments).map(function (c, i) { return M.normalizeComment(c, i, commentCtx()); });
      store.commentsRemote = true;
      if (isCurrent(task) && state.mode === 'view') render();
    } catch (error) {
      // Comments from the task's metadata stay; the drawer still works offline.
      console.warn('[TaskDrawer] Failed to load comments:', error && error.message);
    } finally {
      store.commentsLoading = false;
    }
  }

  async function loadSubtasks(task) {
    if (!window.api || !api.listSubtasks || !M.loadsServerSubtasks(task)) return;
    var store = getStore(task);
    if (store.subtasksRemote || store.subtasksLoading) return;
    store.subtasksLoading = true;
    try {
      var response = await api.listSubtasks({ parent_task_id: M.taskId(task), sort: 'order_index', order: 'asc', limit: 100 });
      store.subtasks = M.asArray(response && response.data).map(M.normalizeSubtask);
      store.subtasksRemote = true;
      if (isCurrent(task) && state.mode === 'view') render();
    } catch (error) {
      console.warn('[TaskDrawer] Failed to load subtasks:', error && error.message);
    } finally {
      store.subtasksLoading = false;
    }
  }

  function fetchTask(id, matterId) {
    return api.get('/api/v1/tasks/' + encodeURIComponent(id) + (matterId ? '?matter_id=' + encodeURIComponent(matterId) : ''))
      .then(function (response) { return (response && (response.data || response.task)) || null; });
  }

  // --- Opening ------------------------------------------------------------------

  function show(task, options) {
    state.task = task;
    state.mode = 'view';
    state.form = null;
    state.pendingId = null;
    state.editing = null;
    state.options = options || state.options || {};
    // A task's details are read fresh from the server each time it opens.
    delete state.stores[M.detailKey(task)];
    var opened = render();
    if (opened) {
      loadComments(task);
      loadSubtasks(task);
      // A list row carries only part of the task; the full task fills in
      // labels, parent, watchers, checklist and attachments.
      refreshTask(task);
    }
    return opened;
  }

  function openRemote(id, options) {
    if (!window.api || typeof api.get !== 'function') return false;
    options = options || {};
    state.task = null;
    state.mode = 'loading';
    state.options = options;
    state.pendingId = id;
    render();
    fetchTask(id, options.matterId).then(function (task) {
      if (state.pendingId !== id) return;
      if (task && M.taskId(task)) {
        show(task, options);
      } else {
        state.mode = 'missing';
        render();
      }
    }).catch(function () {
      if (state.pendingId !== id) return;
      state.mode = 'missing';
      render();
    });
    return true;
  }

  function open(taskOrId, options) {
    if (!taskOrId) return false;
    if (typeof taskOrId === 'object') return show(taskOrId, options);
    var id = String(taskOrId);
    var known = state.provider ? state.provider(id) : null;
    if (known) return show(known, options || state.providerOptions);
    return openRemote(id, options);
  }

  // Older callers (sidebar, matter page): with a provider, only the tasks it
  // knows open here, so the page can fall back to its own view.
  function openById(id, options) {
    if (!id) return false;
    if (state.provider) {
      var task = state.provider(String(id));
      return task ? show(task, options || state.providerOptions) : false;
    }
    return openRemote(String(id), options);
  }

  function openCreate(options) {
    options = options || {};
    state.task = null;
    state.pendingId = null;
    state.mode = 'create';
    state.options = options;
    state.form = M.formDefaults(null, options);
    return render();
  }

  function setProvider(provider, options) {
    state.provider = typeof provider === 'function' ? provider : null;
    state.providerOptions = options || {};
    state.options = state.providerOptions;
  }

  function close() {
    var drawer = drawerEl();
    if (drawer) drawer.open = false;
    state.task = null;
    state.mode = null;
    state.form = null;
    state.pendingId = null;
    state.editing = null;
  }

  // --- Events (on document, scoped to the drawer) ------------------------------

  function inDrawer(target) {
    return !!(target && target.closest && target.closest('[data-task-drawer]'));
  }

  function on(target, selector) {
    return target.closest ? target.closest(selector) : null;
  }

  document.addEventListener('click', function (event) {
    var target = event.target;
    var closeout = on(target, '[data-task-closeout]');
    if (closeout) {
      event.preventDefault();
      confirmCloseout(closeout.getAttribute('data-task-closeout') === 'skip');
      return;
    }
    if (!inDrawer(target)) return;
    var hit;
    // A click outside the open editor drops it (the description keeps its
    // draft until Save or Cancel).
    if (state.editing && state.editing.field !== 'description' && !on(target, '[data-task-field-editor]') && !on(target, '.lex-ddbtn-menu, .lex-select-dropdown')) {
      state.editing = null;
      render();
    }
    if ((hit = on(target, '[data-task-field-cancel]'))) { event.preventDefault(); cancelEdit(); return; }
    if ((hit = on(target, '[data-task-field-save]'))) { event.preventDefault(); saveCurrent(); return; }
    if ((hit = on(target, '[data-task-field-clear]'))) { event.preventDefault(); saveField(hit.getAttribute('data-task-field-clear'), ''); return; }
    if ((hit = on(target, '[data-task-picker-option]'))) { event.preventDefault(); pickOption(hit.getAttribute('data-task-picker-option')); return; }
    if ((hit = on(target, '[data-task-label-remove]'))) { event.preventDefault(); removeLabel(hit.getAttribute('data-task-label-remove')); return; }
    if ((hit = on(target, '[data-task-field-row]'))) {
      if (on(target, 'a, button:not([data-task-field-row])')) return;
      event.preventDefault();
      startEdit(hit.getAttribute('data-task-field-row'));
      return;
    }
    if ((hit = on(target, '[data-task-watch]'))) { event.preventDefault(); toggleWatch(); return; }
    if ((hit = on(target, '[data-task-checklist-delete]'))) { event.preventDefault(); removeChecklistItem(hit.getAttribute('data-task-checklist-delete')); return; }
    if ((hit = on(target, '[data-task-attachment-remove]'))) { event.preventDefault(); removeAttachment(hit.getAttribute('data-task-attachment-remove')); return; }
    if ((hit = on(target, '[data-task-open-matter]'))) { event.preventDefault(); openMatter(); return; }
    if ((hit = on(target, '[data-task-form-save]'))) { event.preventDefault(); saveForm(hit); return; }
    if ((hit = on(target, '[data-task-form-cancel]'))) { event.preventDefault(); cancelForm(); return; }
    if ((hit = on(target, '[data-task-clear]'))) {
      event.preventDefault();
      readForm();
      if (state.form) {
        state.form.matterId = '';
        state.form.matterName = '';
        state.form.targetType = M.coerceTargetType(state.form.targetType, '');
        state.form.assigneeId = '';
        state.form.assigneeLabel = '';
      }
      render();
      return;
    }
    if ((hit = on(target, '[data-task-pick]'))) {
      event.preventDefault();
      if (hit.getAttribute('data-task-pick') === 'matter') pickMatter();
      else pickUser();
      return;
    }
    if ((hit = on(target, '[data-task-comment-template]'))) {
      event.preventDefault();
      var current = inputValue('comment');
      var text = hit.getAttribute('data-task-comment-template');
      setInputValue('comment', current ? current + '\n' + text : text);
      focusComposer();
      return;
    }
    if ((hit = on(target, '[data-task-compose-cancel]'))) { event.preventDefault(); cancelCompose(); return; }
    if ((hit = on(target, '[data-task-comment-tool]'))) { event.preventDefault(); handleCommentTool(hit.getAttribute('data-task-comment-tool')); return; }
    if ((hit = on(target, '[data-task-mention-id]'))) {
      event.preventDefault();
      insertMention(hit.getAttribute('data-task-mention-id'), hit.getAttribute('data-task-mention-name'));
      return;
    }
    if ((hit = on(target, '[data-task-document-upload]'))) {
      event.preventDefault();
      var file = contentEl().querySelector('[data-task-document-file]');
      if (file && typeof file.click === 'function') file.click();
      return;
    }
    if ((hit = on(target, '[data-task-document-id]'))) {
      event.preventDefault();
      var store = state.task && getStore(state.task);
      var id = hit.getAttribute('data-task-document-id');
      var doc = store && M.asArray(store.matterDocuments).find(function (d) { return String(d.id) === String(id); });
      if (doc) associateDocument(doc);
      return;
    }
    if ((hit = on(target, '[data-task-comment-action]'))) {
      event.preventDefault();
      handleCommentAction(hit.getAttribute('data-task-comment-action'), hit.getAttribute('data-comment-id'), hit);
      return;
    }
    if ((hit = on(target, '[data-task-add]'))) { event.preventDefault(); addItem(hit.getAttribute('data-task-add')); return; }
    if ((hit = on(target, '[data-task-focus]'))) {
      event.preventDefault();
      var name = hit.getAttribute('data-task-focus');
      togglePanel(name, hit);
      if (name === 'document') loadMatterDocuments(false);
      return;
    }
    if ((hit = on(target, '[data-task-subtask-toggle]'))) { event.preventDefault(); toggleSubtask(hit.getAttribute('data-task-subtask-toggle')); return; }
    if ((hit = on(target, '[data-task-suggestions-review]'))) { event.preventDefault(); reviewSuggestions(hit.getAttribute('data-task-suggestions-review')); }
  });

  // The "..." menu and the Add menu (lex-dropdown-btn).
  document.addEventListener('lex-select', function (event) {
    if (!inDrawer(event.target)) return;
    var value = event.detail && event.detail.value;
    if (on(event.target, '[data-task-actions-menu]')) handleAction(value);
    else if (on(event.target, '[data-task-add-menu]')) openAddPanel(value);
  });

  document.addEventListener('lex-change', function (event) {
    var target = event.target;
    if (!inDrawer(target)) return;
    var value = event.detail && event.detail.value !== undefined ? event.detail.value : target.value;
    if (on(target, '[data-task-status-select]')) {
      setStatus(value);
      return;
    }
    var fieldInput = on(target, '[data-task-field-input]');
    if (fieldInput) {
      saveField(fieldInput.getAttribute('data-task-field-input'), value);
      return;
    }
    if (on(target, '[data-task-activity-select]') && state.task) {
      state.activityTabs[M.detailKey(state.task)] = value === 'history' ? 'history' : 'comments';
      render();
      if (value === 'history') loadHistory(state.task);
      return;
    }
    var check = on(target, '[data-task-checklist-id]');
    if (check) {
      toggleChecklist(check.getAttribute('data-task-checklist-id'), typeof value === 'boolean' ? value : !!check.checked);
      return;
    }
    if (on(target, '[data-task-field="target_type"]') && state.form) {
      readForm();
      state.form.targetType = M.coerceTargetType(value, state.form.matterId);
      if (state.form.targetType !== 'user') {
        state.form.assigneeId = '';
        state.form.assigneeLabel = '';
      }
      render();
    }
  });

  document.addEventListener('change', function (event) {
    var target = event.target;
    if (!inDrawer(target)) return;
    var file = on(target, '[data-task-document-file]');
    if (file) {
      uploadDocuments(file.files);
      file.value = '';
      return;
    }
    var done = on(target, '[data-task-picker-done]');
    if (done && state.editing) {
      state.editing.includeDone = !!done.checked;
      loadPickerOptions();
      return;
    }
    var suggestion = on(target, '[data-task-suggestion-index]');
    if (suggestion && state.task) {
      var store = getStore(state.task);
      store.suggestionSkips = store.suggestionSkips || {};
      store.suggestionSkips[suggestion.getAttribute('data-task-suggestion-index')] = !suggestion.checked;
    }
  });

  function onTyping(event) {
    var target = event.target;
    if (!inDrawer(target)) return;
    if (on(target, '[data-task-input="comment"]')) {
      updateComposerState();
      updateMentionPicker(false);
      return;
    }
    var picker = on(target, '[data-task-picker-search]');
    if (picker && event.type === 'input') {
      onPickerSearch(picker.value);
      return;
    }
    var description = on(target, '[data-task-description-input]');
    if (description && state.editing && state.task) {
      state.editing.draft = String(description.value || '');
      var mark = contentEl().querySelector('[data-task-unsaved]');
      var saved = String(M.firstDefined(state.task.description, state.task.notes, '')).trim();
      if (mark) mark.classList.toggle('hidden', state.editing.draft.trim() === saved);
      return;
    }
    var search = on(target, '[data-task-input="document-name"]');
    if (search && event.type === 'input') searchDocuments(search.value);
  }
  document.addEventListener('input', onTyping);
  document.addEventListener('lex-input', onTyping);

  document.addEventListener('focusin', function (event) {
    var search = inDrawer(event.target) && on(event.target, '[data-task-input="document-name"]');
    if (search) searchDocuments(search.value);
  });

  document.addEventListener('keydown', function (event) {
    var target = event.target || {};
    if (state.editing && inDrawer(target)) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelEdit();
        return;
      }
      if (event.key === 'Enter' && on(target, '[data-task-title-input]')) {
        event.preventDefault();
        saveCurrent();
        return;
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && on(target, '[data-task-description-input]')) {
        event.preventDefault();
        saveCurrent();
        return;
      }
      if (event.key === 'Enter' && on(target, '[data-task-picker-search]')) {
        event.preventDefault();
        var first = contentEl().querySelector('[data-task-picker-option]');
        if (state.editing.field === 'labels' && String(target.value || '').trim()) addLabel(target.value);
        else if (first) pickOption(first.getAttribute('data-task-picker-option'));
        return;
      }
    }
    // Enter or Space on a detail row opens its editor.
    var rowEl = inDrawer(target) && (event.key === 'Enter' || event.key === ' ') && target.hasAttribute && target.hasAttribute('data-task-field-row') ? target : null;
    if (rowEl) {
      event.preventDefault();
      startEdit(rowEl.getAttribute('data-task-field-row'));
      return;
    }
    var inComment = inDrawer(target) && on(target, '[data-task-input="comment"]');
    if (inComment && event.key === 'Escape') hideMentionPicker();
    if (inComment && event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      addItem('comment');
      return;
    }
    // "M" jumps to the comment box while a task is open.
    if (event.key && event.key.toLowerCase() === 'm' && state.mode === 'view' && isOpen()) {
      var tag = target.tagName ? target.tagName.toLowerCase() : '';
      if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !target.isContentEditable && !on(target, 'lex-input, lex-textarea')) {
        event.preventDefault();
        focusComposer();
      }
    }
  });

  var drawerApi = {
    open: open,
    openById: openById,
    openCreate: openCreate,
    setProvider: setProvider,
    close: close,
    isOpen: isOpen
  };
  window.LanaTaskDrawer = drawerApi;
  // One drawer: the older name is the same object.
  window.LanaTaskDetails = drawerApi;
})();
