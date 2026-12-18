/**
 * task-drawer.js
 * The one task drawer. My Tasks, the dashboard, the calendar, the matter page
 * and the sidebar all open a task here, so a task looks and acts the same
 * everywhere: the full title and status, description, checklist, subtasks,
 * documents, comments and history, and the details beside them. The header's
 * Actions menu edits (due date included), completes or reopens, and deletes.
 * openCreate() shows the same form for a new task. The drawer never leaves the
 * page on its own; its only way out is the explicit "Open in matter" link.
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
    return '<lex-dropdown-btn class="task-drawer__actions" data-task-actions-menu button-label="Actions" align="end" floating options="' +
      jsonAttr(M.actionItems(task)) + '"></lex-dropdown-btn>';
  }

  function render() {
    var drawer = ensureDrawer();
    var content = contentEl();
    if (!content) return false;
    if (state.mode === 'view' && state.task) {
      setHeader(drawer, 'Task details', [{ html: actionsMenuHtml(state.task) }]);
      content.innerHTML = renderView(state.task, getStore(state.task));
      var task = state.task;
      nextFrame(function () { syncTabs(task); });
    } else if (state.mode === 'edit' || state.mode === 'create') {
      setHeader(drawer, state.mode === 'edit' ? 'Edit task' : 'New task', []);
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

  function renderHero(view, store) {
    var p = M.progress(store);
    return [
      '<header class="my-task-issue__hero">',
      '  <div class="my-task-issue__headline">',
      '    <div class="my-task-issue__eyebrow">',
      '      <lex-badge label="' + esc(view.level.label) + '" color="' + esc(view.level.color) + '"></lex-badge>',
      '      <lex-badge label="' + esc(view.statusLabel) + '" color="' + esc(view.statusColor) + '" data-task-status-badge></lex-badge>',
      view.planLabel ? '      <lex-badge label="' + esc(view.planLabel) + '" color="blue"></lex-badge>' : '',
      view.key ? '      <span class="my-task-issue__key">' + esc(view.key) + '</span>' : '',
      '    </div>',
      '    <h2 class="task-drawer__title">' + esc(view.title) + '</h2>',
      '    <div class="my-task-issue__quick-meta">',
      '      <span>' + iconHtml('briefcase') + esc(view.matterLabel) + '</span>',
      view.dueDate ? '      <span>' + iconHtml('calendar') + 'Due ' + esc(formatDate(view.dueDate)) + '</span>' : '',
      '      <span>' + iconHtml('message-square') + p.comments + ' comments</span>',
      '    </div>',
      '  </div>',
      '  <div class="my-task-issue__summary">',
      '    <div><strong>' + p.checklistDone + '/' + p.checklistTotal + '</strong><span>Checklist</span></div>',
      '    <div><strong>' + p.subtasksDone + '/' + p.subtasksTotal + '</strong><span>Subtasks</span></div>',
      '    <div><strong>' + p.documents + '</strong><span>Documents</span></div>',
      '  </div>',
      '</header>'
    ].join('');
  }

  function renderDescription(view) {
    return [
      '<section class="my-task-issue-section">',
      sectionHeader('Description'),
      view.description ? '<p class="my-task-description">' + esc(view.description) + '</p>' : '<p class="my-task-detail__muted">No description added.</p>',
      '</section>'
    ].join('');
  }

  function renderChecklist(store) {
    var rows = store.checklist.length
      ? store.checklist.map(function (item) {
        return '<div class="my-task-checklist-item"><lex-checkbox data-task-checklist-id="' + esc(item.id) + '" label="' + esc(item.title) + '"' + (item.completed ? ' checked="true"' : '') + '></lex-checkbox></div>';
      }).join('')
      : '<p class="my-task-detail__muted">No checklist items yet.</p>';
    return [
      '<section class="my-task-issue-section">',
      sectionHeader('Checklist', store.checklist.length, 'Add checklist item', 'checklist'),
      '<div class="my-task-checklist-list">' + rows + '</div>',
      '<div class="my-task-inline-add hidden" data-task-add-panel="checklist">',
      '  <input type="text" data-task-input="checklist" placeholder="Add checklist item" />',
      '  <lex-btn size="sm" variant="secondary" data-task-add="checklist" leading-icon="plus">Add</lex-btn>',
      '</div>',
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

  function renderDocuments(task, store) {
    var rows = store.documents.length
      ? store.documents.map(function (doc) {
        var body = '<div class="my-task-document-row__icon">' + iconHtml('file-text') + '</div>' +
          '<div class="my-task-document-row__body"><div class="my-task-document-row__title">' + esc(doc.name) + '</div>' +
          '<div class="my-task-document-row__meta">' + esc(doc.type) + (doc.added_by ? ' - ' + esc(doc.added_by) : '') + '</div></div>';
        // http(s), mailto or a plain app path only, as the parsed href (js/shared/safe-url.js).
        var href = doc.url && window.LanaSafeUrl ? window.LanaSafeUrl.safeAppOrLinkHref(String(doc.url)) : '';
        return href
          ? '<a class="my-task-document-row" href="' + esc(href) + '" target="_blank" rel="noopener">' + body + iconHtml('external-link') + '</a>'
          : '<div class="my-task-document-row">' + body + '</div>';
      }).join('')
      : '<p class="my-task-detail__muted">No documents associated with this task.</p>';
    var canUpload = M.canUploadDocuments(task);
    return [
      '<section class="my-task-issue-section">',
      sectionHeader('Documents', store.documents.length, 'Add document', 'document'),
      '<div class="my-task-document-list">' + rows + '</div>',
      '<div class="my-task-document-add hidden" data-task-add-panel="document">',
      '  <div class="my-task-document-picker">',
      '    <div class="my-task-document-picker__controls">',
      '      <input type="search" data-task-input="document-name" placeholder="' + (canUpload ? 'Search matter documents by name or ID' : 'Document name or ID') + '" autocomplete="off" />',
      '      <input type="url" data-task-input="document-url" placeholder="Optional link" />',
      '      <button type="button" class="my-task-upload-btn" data-task-document-upload' + (canUpload ? '' : ' disabled') + '>' + iconHtml('upload') + '<span>Upload</span></button>',
      '      <lex-btn size="sm" variant="secondary" data-task-add="document" leading-icon="paperclip">Associate</lex-btn>',
      '      <input type="file" class="hidden" data-task-document-file multiple />',
      '    </div>',
      '    <div class="my-task-document-picker__results" data-task-document-results>' + renderDocumentPickerResults(task, store) + '</div>',
      '  </div>',
      '</div>',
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
      '      <lex-textarea data-task-input="comment" rows="3" auto-resize="true" max-rows="8" placeholder="Add a comment..."></lex-textarea>',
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
    var rows = M.activityRows(task, store, tab);
    var rowsHtml = rows.length
      ? rows.map(function (item) { return item.content ? renderComment(item) : renderHistoryItem(item); }).join('')
      : '<p class="my-task-detail__muted">' + (tab === 'history' ? 'No history yet.' : 'No comments yet.') + '</p>';
    return [
      '<section class="my-task-issue-section my-task-activity-section">',
      sectionHeader('Activity'),
      '<lex-tabs class="my-task-activity-tabs" variant="pills" active="' + esc(tab) + '" tabs="' + jsonAttr([{ id: 'comments', label: 'Comments' }, { id: 'history', label: 'History' }]) + '"></lex-tabs>',
      tab === 'comments' ? renderComposer() : '',
      '<div class="my-task-activity-list">' + rowsHtml + '</div>',
      '</section>'
    ].join('');
  }

  function statusSelectHtml(view) {
    return '<span class="my-task-status-control"><lex-select class="my-task-status-select" data-task-status-select aria-label="Update status"' +
      ' value="' + esc(view.status) + '" options="' + jsonAttr(M.STATUS_OPTIONS) + '"></lex-select></span>';
  }

  function row(label, valueHtml, extraClass) {
    return '<div class="my-task-detail__row"><dt>' + esc(label) + '</dt><dd' + (extraClass ? ' class="' + extraClass + '"' : '') + '>' + valueHtml + '</dd></div>';
  }

  function renderAside(task, view) {
    var matter = M.openInMatter(task);
    return [
      '<aside class="my-task-issue__aside">',
      '  <section class="my-task-aside-card">',
      '    <div class="my-task-aside-card__title">' + iconHtml('settings') + '<h3>Details</h3></div>',
      '    <dl class="my-task-detail__meta">',
      row('Status', statusSelectHtml(view)),
      row('Assignee', esc(view.assignee)),
      row('Priority', window.LanaTaskPriority ? LanaTaskPriority.badgeHtml(view.priority) : esc(view.priority || 'Normal')),
      row(view.matterId ? 'Matter' : 'Level', esc(view.matterLabel) +
        (matter ? '<lex-btn class="task-drawer__matter-link" variant="ghost" size="sm" trailing-icon="arrow-right" data-task-open-matter>Open in matter</lex-btn>' : '')),
      view.dueDate ? row('Due date', esc(formatDate(view.dueDate))) : row('Due date', 'None', 'my-task-detail__muted'),
      view.planLabel ? row('Task plan', esc(view.planLabel)) : '',
      view.createdBy ? row('Created by', esc(view.createdBy)) : '',
      view.createdAt ? row('Created', esc(formatDateTime(view.createdAt))) : '',
      view.updatedAt ? row('Updated', esc(formatDateTime(view.updatedAt))) : '',
      '    </dl>',
      '  </section>',
      '</aside>'
    ].join('');
  }

  function renderView(task, store) {
    var view = M.viewData(task, taskMatterName(task));
    return [
      '<div class="my-task-issue task-drawer__issue">',
      renderHero(view, store),
      '<div class="my-task-issue__grid">',
      '<div class="my-task-issue__main">',
      renderDescription(view),
      renderChecklist(store),
      renderSubtasks(task, store),
      renderDocuments(task, store),
      renderActivity(task, store),
      '</div>',
      renderAside(task, view),
      '</div>',
      '</div>'
    ].join('');
  }

  function syncTabs(task) {
    var content = contentEl();
    var tabs = content && content.querySelector && content.querySelector('.my-task-activity-tabs');
    if (!tabs) return;
    var active = activeTab(task);
    tabs.active = active;
    tabs.setAttribute('active', active);
    M.asArray(tabs.querySelectorAll ? Array.prototype.slice.call(tabs.querySelectorAll('[data-tab-id]')) : []).forEach(function (button) {
      var selected = button.getAttribute('data-tab-id') === active;
      button.classList.toggle('lex-tab-btn--active', selected);
      button.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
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
      form.mode === 'create'
        ? pickerHtml('matter', 'Matter (optional)', matterLabel, 'Pick a matter, or leave blank for a firm task', true)
        : '    <div class="my-task-scope-field"><span class="my-task-picker-label">Matter</span><p class="task-drawer-form__static">' + esc(matterLabel || 'Organization-level') + '</p></div>',
      '    <lex-select data-task-field="target_type" label="Assign to" value="' + esc(form.targetType) + '" options="' + jsonAttr(M.targetOptions(form.matterId)) + '"></lex-select>',
      form.targetType === 'user' ? pickerHtml('user', 'User', form.assigneeLabel || form.assigneeId, 'Pick a user', false) : '',
      '  </div>',
      '  <lex-textarea data-task-field="description" label="Description" rows="4" auto-resize placeholder="Optional context, scope, or success criteria" value="' + esc(form.description) + '"></lex-textarea>',
      '  <div class="task-drawer-form__actions">',
      '    <lex-btn variant="secondary" data-task-form-cancel>Cancel</lex-btn>',
      '    <lex-btn variant="primary" data-task-form-save>' + (form.mode === 'create' ? 'Create task' : 'Save changes') + '</lex-btn>',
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
      if (form.mode === 'create') {
        var request = M.createRequest(form);
        await api.createTask(request.matterId, request.payload);
        toast('success', form.assigneeId && form.assigneeLabel ? 'Task created and assigned to ' + form.assigneeLabel : 'Task created');
        close();
        notify('created');
      } else {
        var payload = M.updatePayload(form);
        var response = await api.updateTask(form.taskId, payload);
        var saved = response && response.data ? response.data : response;
        var task = state.task;
        if (task) {
          Object.assign(task, payload, { assigned_to_name: payload.assigned_to_user_id ? form.assigneeLabel : null, target_type: form.targetType });
          if (saved && typeof saved === 'object' && M.taskId(saved)) Object.assign(task, saved);
        }
        toast('success', 'Task updated');
        state.mode = 'view';
        state.form = null;
        render();
        notify('updated');
      }
    } catch (error) {
      toast('error', (error && error.message) || (form.mode === 'create' ? 'Unable to create the task' : 'Unable to update the task'));
    } finally {
      state.saving = false;
      if (button) button.loading = false;
    }
  }

  function cancelForm() {
    if (state.mode === 'create' || !state.task) {
      close();
      return;
    }
    state.mode = 'view';
    state.form = null;
    render();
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
    if (action === 'edit') {
      state.form = M.formDefaults(task, { matterName: taskMatterName(task) });
      state.mode = 'edit';
      render();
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
      store.checklist.push({ id: 'local-check-' + nowMs(), title: checklist, completed: false });
      addActivity(store, 'Added checklist item "' + checklist + '"');
      render();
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
      var name = inputValue('document-name');
      var url = inputValue('document-url');
      if (!name) return;
      var match = M.findMatchingMatterDocument(store, name);
      if (match && !url) {
        associateDocument(match);
        return;
      }
      store.documents.push({ id: 'local-doc-' + nowMs(), name: name, type: url ? 'linked document' : 'document', url: url, added_by: currentUserName(), added_at: nowIso() });
      addActivity(store, 'Associated document "' + name + '"');
      render();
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
    if (!item) return;
    item.completed = !!checked;
    addActivity(store, (item.completed ? 'Completed' : 'Reopened') + ' checklist item "' + item.title + '"');
    render();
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
    store.documents.push({ id: doc.id, name: doc.name, type: doc.type || 'matter document', url: doc.url || '', added_by: currentUserName(), added_at: nowIso() });
    addActivity(store, 'Associated document "' + doc.name + '"');
    render();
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
        if (!M.taskHasDocument(store, doc.id)) {
          store.documents.push({ id: doc.id, name: doc.name, type: doc.type || 'uploaded document', url: doc.url || '', added_by: currentUserName(), added_at: nowIso() });
        }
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
    state.options = options || state.options || {};
    // A task's details are read fresh from the server each time it opens.
    delete state.stores[M.detailKey(task)];
    var opened = render();
    if (opened) {
      loadComments(task);
      loadSubtasks(task);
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

  // The header Actions menu (lex-dropdown-btn).
  document.addEventListener('lex-select', function (event) {
    if (!inDrawer(event.target) || !on(event.target, '[data-task-actions-menu]')) return;
    handleAction(event.detail && event.detail.value);
  });

  document.addEventListener('lex-change', function (event) {
    var target = event.target;
    if (!inDrawer(target)) return;
    var value = event.detail && event.detail.value !== undefined ? event.detail.value : target.value;
    if (on(target, '[data-task-status-select]')) {
      setStatus(value);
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
    var search = on(target, '[data-task-input="document-name"]');
    if (search && event.type === 'input') searchDocuments(search.value);
  }
  document.addEventListener('input', onTyping);
  document.addEventListener('lex-input', onTyping);

  document.addEventListener('focusin', function (event) {
    var search = inDrawer(event.target) && on(event.target, '[data-task-input="document-name"]');
    if (search) searchDocuments(search.value);
  });

  document.addEventListener('tab-change', function (event) {
    if (!inDrawer(event.target) || !on(event.target, '.my-task-activity-tabs') || !state.task) return;
    state.activityTabs[M.detailKey(state.task)] = event.detail && event.detail.tab ? event.detail.tab : 'comments';
    render();
  });

  document.addEventListener('keydown', function (event) {
    var target = event.target || {};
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
