/**
 * task-drawer.model.js
 * The data behind the one task drawer (js/tasks/task-drawer.js) that My Tasks,
 * the dashboard, the calendar and the matter page all open: what a task shows,
 * which actions it offers, what the create and edit form starts with, and the
 * request each save sends. Pure: no DOM, no network.
 *
 * Public API: window.LanaTaskDrawerModel, or module.exports in Node.
 */
(function (global) {
  'use strict';

  var STATUS_OPTIONS = [
    { value: 'pending', label: 'Pending' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'in_review', label: 'In Review' },
    { value: 'complete', label: 'Complete' },
    { value: 'cancelled', label: 'Cancelled' }
  ];

  var PRIORITY_OPTIONS = [
    { value: 'low', label: 'Low' },
    { value: 'normal', label: 'Normal' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' }
  ];

  // "Assign to" choices. A task on a matter can only go to people with access
  // to that matter; a task without one goes to the firm.
  var WORKSPACE_TARGET_OPTIONS = [
    { value: 'unassigned', label: 'Unassigned / Org-level' },
    { value: 'user', label: 'Individual User' },
    { value: 'organization', label: 'Entire Organization' }
  ];
  var MATTER_TARGET_OPTIONS = [
    { value: 'unassigned', label: 'Unassigned (matter ACL applies)' },
    { value: 'user', label: 'A user with matter access' },
    { value: 'matter_organization', label: 'Everyone with matter access' }
  ];

  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function time() {
    return global.LanaTime || {};
  }

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function firstDefined() {
    for (var i = 0; i < arguments.length; i += 1) {
      if (arguments[i] !== undefined && arguments[i] !== null && arguments[i] !== '') return arguments[i];
    }
    return '';
  }

  function firstArray() {
    var fallback = [];
    for (var i = 0; i < arguments.length; i += 1) {
      if (Array.isArray(arguments[i])) {
        if (arguments[i].length) return arguments[i];
        fallback = arguments[i];
      }
    }
    return fallback;
  }

  function isUuid(value) {
    return UUID_RE.test(String(value || ''));
  }

  // --- Status -----------------------------------------------------------

  function normalizeStatus(status) {
    var s = String(status || '').toLowerCase().split(' ').join('_');
    if (s === 'completed' || s === 'done') return 'complete';
    return s || 'pending';
  }

  function statusLabel(status) {
    var s = normalizeStatus(status);
    for (var i = 0; i < STATUS_OPTIONS.length; i += 1) {
      if (STATUS_OPTIONS[i].value === s) return STATUS_OPTIONS[i].label;
    }
    return s.charAt(0).toUpperCase() + s.slice(1).split('_').join(' ');
  }

  function statusColor(status) {
    var s = normalizeStatus(status);
    if (s === 'complete') return 'green';
    if (s === 'in_review') return 'yellow';
    if (s === 'cancelled') return 'red';
    return 'gray';
  }

  function isComplete(task) {
    return normalizeStatus(task && task.status) === 'complete';
  }

  // --- The task ---------------------------------------------------------

  function taskId(task) {
    return String((task && (task.id || task.task_id)) || '');
  }

  function detailKey(task) {
    return taskId(task) || 'task-draft';
  }

  function taskMetadata(task) {
    if (!task || !task.metadata) return {};
    if (typeof task.metadata === 'object') return task.metadata;
    try {
      return JSON.parse(task.metadata);
    } catch (_) {
      return {};
    }
  }

  // The whole title, never cut short.
  function taskTitle(task) {
    return String(firstDefined(task && task.title, task && task.task_name, task && task.name, task && task.task_title, 'Untitled task'));
  }

  /**
   * The description as a person reads it: without the trailing "Lana:<action id>" line a
   * Briefs action adds so a retry never files the task twice (2026-12-07 demo finding #14).
   * The stored description keeps it.
   */
  function shownDescription(text) {
    return String(text || '').replace(/\s*\n?Lana:(?:int|act)_[0-9A-Za-z]{26}\s*$/u, '').trim();
  }

  function taskPlanLabel(task) {
    var plan = taskMetadata(task).task_plan || {};
    return String(firstDefined(task && task.task_plan_title, plan.title, task && task.task_plan_id ? 'Task plan' : ''));
  }

  function assigneeName(task) {
    task = task || {};
    return String(firstDefined(
      task.assigned_to_name,
      task.assignee_name,
      task.assignee,
      task.assigned_to_email,
      task.assigned_to_user_id,
      'Unassigned'
    ));
  }

  /**
   * What the drawer shows for a task. matterName comes from the page's shared
   * rule (Lex.Utils.taskWorkspaceName), never from the title.
   */
  function viewData(task, matterName) {
    task = task || {};
    var name = String(matterName || '');
    return {
      id: taskId(task),
      title: taskTitle(task),
      key: String(task.item_key || ''),
      status: normalizeStatus(task.status),
      statusLabel: statusLabel(task.status),
      statusColor: statusColor(task.status),
      level: task.matter_id ? { label: 'Workspace', color: 'blue' } : { label: 'Org', color: 'green' },
      planLabel: taskPlanLabel(task),
      description: shownDescription(firstDefined(task.description, task.notes, '')),
      matterId: String(task.matter_id || ''),
      matterName: name,
      matterLabel: name || (task.matter_id ? String(task.matter_id) : 'Organization-level'),
      assignee: assigneeName(task),
      priority: task.priority || '',
      dueDate: task.due_date || '',
      createdBy: String(firstDefined(task.created_by_name, task.created_by_email, '')),
      createdAt: task.created_at || '',
      updatedAt: task.updated_at || ''
    };
  }

  /**
   * The header Actions menu. Every person who can open a task is offered the
   * same actions, as My Tasks and the dashboard did; the server decides.
   */
  function actionItems(task) {
    var done = isComplete(task);
    return [
      { value: 'edit', label: 'Edit', icon: 'edit' },
      { value: done ? 'reopen' : 'complete', label: done ? 'Reopen' : 'Mark Complete', icon: done ? 'rotate-ccw' : 'check' },
      { divider: true },
      { value: 'delete', label: 'Delete', icon: 'trash-2', danger: true }
    ];
  }

  /** Only the author edits or deletes a comment. */
  function canManageComment(comment, userId) {
    return !!(comment && comment.author_id) && String(comment.author_id) === String(userId || '');
  }

  /** Uploads go to the task's matter, so a task without one cannot take them. */
  function canUploadDocuments(task) {
    return !!(task && task.matter_id);
  }

  /** Comments live on the server for a task with a server id. */
  function loadsServerComments(task) {
    return isUuid(taskId(task));
  }

  /** A LANA task keeps its subtasks on the server; a connector task or a draft does not. */
  function loadsServerSubtasks(task) {
    return isUuid(taskId(task)) && !(task && task.source === 'connector');
  }

  /** The one way out of the drawer: the task's matter, on its Tasks tab. */
  function openInMatter(task) {
    if (!task || !task.matter_id) return null;
    return { page: 'workspace-details.html', params: { id: String(task.matter_id), tab: 'tasks' } };
  }

  // --- Details: checklist, subtasks, documents, comments -----------------

  function normalizeChecklistItem(item, index) {
    if (typeof item === 'string') item = { title: item };
    item = item || {};
    return {
      id: String(firstDefined(item.id, item.item_id, 'check-' + index)),
      title: String(firstDefined(item.title, item.label, item.description, item.text, 'Checklist item')),
      completed: !!(item.completed || item.checked || item.done || normalizeStatus(item.status) === 'complete')
    };
  }

  function normalizeSubtask(item, index) {
    if (typeof item === 'string') item = { title: item };
    item = item || {};
    return {
      id: String(firstDefined(item.id, item.task_id, 'subtask-' + index)),
      title: String(firstDefined(item.title, item.name, item.description, 'Subtask')),
      status: normalizeStatus(firstDefined(item.status, 'pending')),
      item_key: String(firstDefined(item.item_key, '')),
      assignee: String(firstDefined(item.assignee_name, item.assignee, item.assigned_to_name, '')),
      due_date: firstDefined(item.due_date, item.dueDate, '')
    };
  }

  function normalizeDocument(item, index) {
    if (typeof item === 'string') item = { name: item };
    item = item || {};
    return {
      id: String(firstDefined(item.id, item.document_id, item.file_id, 'doc-' + index)),
      name: String(firstDefined(item.name, item.filename, item.original_filename, item.title, 'Document')),
      type: String(firstDefined(item.type, item.document_type, item.content_type, item.mime_type, 'document')),
      url: String(firstDefined(item.url, item.href, item.link, '')),
      added_by: String(firstDefined(item.added_by, item.created_by_name, '')),
      added_at: firstDefined(item.added_at, item.created_at, '')
    };
  }

  function normalizeMatterDocument(item, index) {
    if (typeof item === 'string') item = { name: item };
    item = item || {};
    return {
      id: String(firstDefined(item.id, item.document_id, item.file_id, item.storage_file_id, 'matter-doc-' + index)),
      name: String(firstDefined(item.name, item.filename, item.original_filename, item.file_name, item.title, 'Document')),
      type: String(firstDefined(item.type, item.document_type, item.content_type, item.mime_type, 'document')),
      url: String(firstDefined(item.url, item.download_url, item.href, item.link, '')),
      status: String(firstDefined(item.status, item.processing_status, '')),
      added_by: String(firstDefined(item.added_by, item.created_by_name, item.uploaded_by_name, '')),
      added_at: firstDefined(item.added_at, item.created_at, item.uploaded_at, '')
    };
  }

  function normalizeMatterDocumentsResponse(response) {
    if (!response) return [];
    if (response.data && !Array.isArray(response.data)) return normalizeMatterDocumentsResponse(response.data);
    var rows = firstArray(response.documents, response.files, response.items, response.results, response.data,
      Array.isArray(response) ? response : []);
    return asArray(rows).map(normalizeMatterDocument);
  }

  function documentSearchText(doc) {
    return [doc.name, doc.type, doc.status, doc.added_by, doc.id].filter(Boolean).join(' ').toLowerCase();
  }

  function taskHasDocument(store, docId) {
    return asArray(store && store.documents).some(function (doc) { return String(doc.id) === String(docId); });
  }

  function findMatchingMatterDocument(store, value) {
    var query = String(value || '').trim().toLowerCase();
    if (!query) return null;
    return asArray(store && store.matterDocuments).find(function (doc) {
      return String(doc.id || '').toLowerCase() === query || String(doc.name || '').toLowerCase() === query;
    }) || null;
  }

  /** Up to 8 matter documents matching the picker's search. */
  function matchingMatterDocuments(store) {
    var query = String((store && store.documentSearch) || '').trim().toLowerCase();
    return asArray(store && store.matterDocuments).filter(function (doc) {
      return !query || documentSearchText(doc).indexOf(query) !== -1;
    }).slice(0, 8);
  }

  function normalizeMentionUser(item) {
    item = item || {};
    var name = String(firstDefined(item.name, item.full_name, item.display_name,
      [item.first_name, item.last_name].filter(Boolean).join(' '), item.email, 'User'));
    return {
      id: String(firstDefined(item.id, item.user_id, item.uuid, item.email, name)),
      name: name,
      email: String(firstDefined(item.email, item.username, '')),
      role: String(firstDefined(item.role_name, item.role, ''))
    };
  }

  function normalizeMentionUsersResponse(response) {
    if (!response) return [];
    if (response.data && !Array.isArray(response.data)) return normalizeMentionUsersResponse(response.data);
    var rows = firstArray(response.users, response.items, response.results, response.data,
      Array.isArray(response) ? response : []);
    return asArray(rows).map(normalizeMentionUser);
  }

  function mentionSearchText(user) {
    return [user.name, user.email, user.role, user.id].filter(Boolean).join(' ').toLowerCase();
  }

  function matchingMentionUsers(store) {
    var filter = String((store && store.mentionFilter) || '').toLowerCase();
    return asArray(store && store.mentionUsers).filter(function (user) {
      return !filter || mentionSearchText(user).indexOf(filter) !== -1;
    }).slice(0, 8);
  }

  /** ctx: { userName, nowIso } for a comment the server sent without an author or time. */
  function normalizeComment(item, index, ctx) {
    if (typeof item === 'string') item = { content: item };
    item = item || {};
    ctx = ctx || {};
    var reactions = firstArray(item.reactions, item.comment_reactions, []);
    var likes = firstDefined(item.like_count, item.likes_count, item.likes, item.upvotes, 0);
    var reactionCount = firstDefined(item.reaction_count, item.reactions_count, reactions.length, 0);
    return {
      id: String(firstDefined(item.id, item.comment_id, 'comment-' + index)),
      author: String(firstDefined(item.author_name, item.created_by_name, item.user_name, item.author_name_display, item.author, ctx.userName, 'You')),
      author_id: String(firstDefined(item.author_id, item.created_by_id, item.user_id, item.created_by_user_id, '')),
      content: String(firstDefined(item.content, item.body, item.text, '')),
      created_at: firstDefined(item.created_at, item.timestamp, ctx.nowIso, ''),
      is_edited: !!(item.is_edited || item.edited),
      is_pinned: !!(item.is_pinned || item.pinned),
      liked: !!(item.liked || item.liked_by_me || item.user_liked),
      like_count: Number(likes) || 0,
      reaction_count: Number(reactionCount) || 0,
      replies: asArray(firstArray(item.replies, item.children, item.thread_replies, [])).map(function (reply, i) {
        return normalizeComment(reply, i, ctx);
      })
    };
  }

  /** The drawer's working copy of a task's details, seeded from its metadata. */
  function newStore(task, ctx) {
    var metadata = taskMetadata(task);
    task = task || {};
    return {
      checklist: asArray(firstArray(metadata.checklist_items, metadata.checklist, task.checklist_items)).map(normalizeChecklistItem),
      subtasks: asArray(firstArray(metadata.subtasks, metadata.child_tasks, task.subtasks, task.children)).map(normalizeSubtask),
      documents: asArray(firstArray(metadata.documents, metadata.attachments, metadata.linked_documents, task.documents, task.attachments)).map(normalizeDocument),
      comments: asArray(firstArray(metadata.comments, metadata.task_comments, task.comments)).map(function (c, i) { return normalizeComment(c, i, ctx); }),
      activity: [],
      matterDocuments: [],
      documentsLoaded: false,
      documentsLoading: false,
      documentSearch: '',
      mentionUsers: [],
      mentionsLoaded: false,
      mentionsLoading: false,
      mentionFilter: '',
      commentDraftMentions: [],
      commentDraftValue: '',
      commentsRemote: false,
      commentsLoading: false,
      subtasksRemote: false,
      subtasksLoading: false,
      suggestionSkips: {}
    };
  }

  function progress(store) {
    return {
      checklistDone: store.checklist.filter(function (item) { return item.completed; }).length,
      checklistTotal: store.checklist.length,
      subtasksDone: store.subtasks.filter(function (item) { return normalizeStatus(item.status) === 'complete'; }).length,
      subtasksTotal: store.subtasks.length,
      documents: store.documents.length,
      comments: store.comments.length
    };
  }

  /** Newest first: the comments tab, or the history tab (local activity plus created and updated). */
  function activityRows(task, store, tab) {
    var rows;
    if (tab === 'history') {
      rows = store.activity.slice();
      if (task && task.created_at) rows.push({ type: 'history', label: 'Task created', author: task.created_by_name || 'System', created_at: task.created_at });
      if (task && task.updated_at) rows.push({ type: 'history', label: 'Task updated', author: 'System', created_at: task.updated_at });
    } else {
      rows = store.comments.slice();
    }
    return rows.sort(function (a, b) {
      return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    });
  }

  // --- Mentions in a comment draft ----------------------------------------
  // The box shows "@Name"; the saved comment carries "@[Name](user id)" for
  // each mention the person picked, and only those.

  function cleanMentionName(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function mentionDisplay(userName) {
    var name = cleanMentionName(userName);
    return name ? ('@' + name) : '';
  }

  function mentionPayload(userId, userName) {
    var name = cleanMentionName(userName).replace(/[\]()]/g, ' ').replace(/\s+/g, ' ').trim();
    return userId && name ? ('@[' + name + '](' + userId + ')') : '';
  }

  function isBoundaryBefore(ch) {
    return !ch || /\s|\(|\[|,/.test(ch);
  }

  function isBoundaryAfter(ch) {
    return !ch || /[\s.,!?;:)\]]/.test(ch);
  }

  function isValidDraftMention(value, mention) {
    if (!mention || !mention.display) return false;
    var start = Number(mention.start);
    var end = Number(mention.end);
    if (!isFinite(start) || !isFinite(end) || start < 0 || end <= start) return false;
    if (value.slice(start, end) !== mention.display) return false;
    return isBoundaryBefore(value.charAt(start - 1)) && isBoundaryAfter(value.charAt(end));
  }

  function resetDraftMentions(store) {
    if (!store) return;
    store.commentDraftMentions = [];
    store.commentDraftValue = '';
  }

  /** The "@" being typed before the caret, or null. */
  function mentionTrigger(value, caret) {
    var before = String(value || '').slice(0, caret || 0);
    var start = before.lastIndexOf('@');
    if (start === -1) return null;
    if (start > 0 && !/\s|\(|\[/.test(before.charAt(start - 1))) return null;
    var filter = before.slice(start + 1);
    if (filter.indexOf('\n') !== -1 || /[^\w\s.'-]/.test(filter)) return null;
    return { start: start, end: caret || 0, filter: filter.toLowerCase() };
  }

  /** Records a picked mention that now sits at start in the draft. */
  function addDraftMention(store, userId, userName, start, value) {
    var display = mentionDisplay(userName);
    store.commentDraftMentions.push({
      id: String(userId),
      name: cleanMentionName(userName),
      display: display,
      payload: mentionPayload(userId, userName),
      start: start,
      end: start + display.length
    });
    store.commentDraftValue = String(value || '');
  }

  /** Moves picked mentions with the text around them; drops any that were edited away. */
  function reconcileDraftMentions(store, nextValue) {
    if (!store) return [];
    var value = String(nextValue || '');
    var previous = String(store.commentDraftValue || '');
    var mentions = asArray(store.commentDraftMentions);

    if (previous !== value && mentions.length) {
      var prefix = 0;
      while (prefix < previous.length && prefix < value.length && previous.charAt(prefix) === value.charAt(prefix)) prefix += 1;
      var previousSuffix = previous.length;
      var valueSuffix = value.length;
      while (previousSuffix > prefix && valueSuffix > prefix && previous.charAt(previousSuffix - 1) === value.charAt(valueSuffix - 1)) {
        previousSuffix -= 1;
        valueSuffix -= 1;
      }
      var delta = (valueSuffix - prefix) - (previousSuffix - prefix);
      mentions = mentions.map(function (mention) {
        var start = Number(mention.start);
        var end = Number(mention.end);
        if (end <= prefix) return mention;
        if (start >= previousSuffix) return Object.assign({}, mention, { start: start + delta, end: end + delta });
        return null;
      }).filter(Boolean);
    }

    store.commentDraftValue = value;
    store.commentDraftMentions = mentions.filter(function (mention) { return isValidDraftMention(value, mention); });
    return store.commentDraftMentions;
  }

  /** { content, mentions }: the comment to save and the ids it mentions. */
  function serializeDraft(store, comment) {
    var result = String(comment || '');
    var mentions = reconcileDraftMentions(store, result).slice();
    var ids = [];
    var seen = {};
    mentions.forEach(function (mention) {
      if (mention.id && !seen[mention.id]) {
        seen[mention.id] = true;
        ids.push(mention.id);
      }
    });
    mentions.sort(function (a, b) { return Number(b.start) - Number(a.start); }).forEach(function (mention) {
      if (mention.payload) result = result.slice(0, mention.start) + mention.payload + result.slice(mention.end);
    });
    return { content: result.trim(), mentions: ids };
  }

  // --- Create and edit ----------------------------------------------------

  function targetOptions(matterId) {
    return matterId ? MATTER_TARGET_OPTIONS : WORKSPACE_TARGET_OPTIONS;
  }

  /** Keeps a target that exists for this matter choice; otherwise Unassigned. */
  function coerceTargetType(value, matterId) {
    var v = String(value || 'unassigned');
    return targetOptions(matterId).some(function (o) { return o.value === v; }) ? v : 'unassigned';
  }

  /** A day for a date field, from a stored instant or a YYYY-MM-DD day. */
  function dateInputValue(value) {
    if (!value) return '';
    var text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    var T = time();
    return typeof T.toLocalDateInputValue === 'function' ? T.toLocalDateInputValue(text) : text.slice(0, 10);
  }

  /**
   * What the form starts with. task is null for a new task; opts carries the
   * opener's defaults (a calendar day, a matter).
   */
  function formDefaults(task, opts) {
    opts = opts || {};
    if (task) {
      var matterId = task.matter_id ? String(task.matter_id) : '';
      return {
        mode: 'edit',
        taskId: taskId(task),
        title: String(firstDefined(task.title, task.task_name, task.name, task.task_title, '')),
        priority: task.priority || 'medium',
        description: String(task.description || task.notes || ''),
        dueDate: dateInputValue(task.due_date),
        matterId: matterId,
        matterName: String(opts.matterName || ''),
        targetType: coerceTargetType(task.target_type || (task.assigned_to_user_id ? 'user' : 'unassigned'), matterId),
        assigneeId: task.assigned_to_user_id ? String(task.assigned_to_user_id) : '',
        assigneeLabel: String(firstDefined(task.assigned_to_name, task.assignee_name, task.assigned_to_email, task.assigned_to_user_id, ''))
      };
    }
    return {
      mode: 'create',
      taskId: '',
      title: '',
      priority: 'medium',
      description: '',
      dueDate: dateInputValue(opts.dueDate),
      matterId: opts.matterId ? String(opts.matterId) : '',
      matterName: String(opts.matterName || ''),
      targetType: 'unassigned',
      assigneeId: '',
      assigneeLabel: ''
    };
  }

  /** A message for the first thing to fix, or '' when the form can be saved. */
  function validateForm(form) {
    if (!String((form && form.title) || '').trim()) return 'Title is required';
    if (form.targetType === 'user' && !form.assigneeId) return 'Pick a user, or change "Assign to" to Unassigned.';
    return '';
  }

  /** A due day is saved as local noon, so no time zone moves it to another day. */
  function dueInstant(day) {
    if (!day) return null;
    var T = time();
    var local = String(day) + 'T12:00:00';
    return typeof T.toIsoInstant === 'function' ? T.toIsoInstant(local) : local;
  }

  function description(form) {
    var text = String(form.description || '').trim();
    return text || null;
  }

  /**
   * POST for a new task: { matterId, payload }. A task without a matter goes
   * to the '_workspace' route, so the server files it at the firm level.
   */
  function createRequest(form) {
    var payload = {
      title: String(form.title || '').trim(),
      description: description(form),
      priority: form.priority || 'medium',
      due_date: dueInstant(form.dueDate),
      status: 'pending',
      target_type: form.targetType || 'unassigned'
    };
    if (form.targetType === 'user' && form.assigneeId) payload.assigned_to_user_id = form.assigneeId;
    return { matterId: form.matterId || '_workspace', payload: payload };
  }

  /**
   * PATCH for an edited task. Status is not here: Mark Complete and Reopen
   * own it, so an edit never flips it.
   */
  function updatePayload(form) {
    return {
      title: String(form.title || '').trim(),
      description: description(form),
      priority: form.priority || 'medium',
      due_date: dueInstant(form.dueDate),
      assigned_to_user_id: form.targetType === 'user' && form.assigneeId ? form.assigneeId : null
    };
  }

  /** The optional completion notes, or null when every field is empty. */
  function closeoutCommentary(fields) {
    fields = fields || {};
    var commentary = {
      reason: String(fields.reason || '').trim(),
      went_well: String(fields.went_well || '').trim(),
      could_be_better: String(fields.could_be_better || '').trim(),
      action_items: String(fields.action_items || '').trim()
    };
    return commentary.reason || commentary.went_well || commentary.could_be_better || commentary.action_items ? commentary : null;
  }

  var api = {
    STATUS_OPTIONS: STATUS_OPTIONS,
    PRIORITY_OPTIONS: PRIORITY_OPTIONS,
    WORKSPACE_TARGET_OPTIONS: WORKSPACE_TARGET_OPTIONS,
    MATTER_TARGET_OPTIONS: MATTER_TARGET_OPTIONS,
    asArray: asArray,
    firstDefined: firstDefined,
    isUuid: isUuid,
    normalizeStatus: normalizeStatus,
    statusLabel: statusLabel,
    statusColor: statusColor,
    isComplete: isComplete,
    taskId: taskId,
    detailKey: detailKey,
    taskMetadata: taskMetadata,
    taskTitle: taskTitle,
    shownDescription: shownDescription,
    taskPlanLabel: taskPlanLabel,
    assigneeName: assigneeName,
    viewData: viewData,
    actionItems: actionItems,
    canManageComment: canManageComment,
    canUploadDocuments: canUploadDocuments,
    loadsServerComments: loadsServerComments,
    loadsServerSubtasks: loadsServerSubtasks,
    openInMatter: openInMatter,
    normalizeChecklistItem: normalizeChecklistItem,
    normalizeSubtask: normalizeSubtask,
    normalizeDocument: normalizeDocument,
    normalizeMatterDocument: normalizeMatterDocument,
    normalizeMatterDocumentsResponse: normalizeMatterDocumentsResponse,
    taskHasDocument: taskHasDocument,
    findMatchingMatterDocument: findMatchingMatterDocument,
    matchingMatterDocuments: matchingMatterDocuments,
    normalizeMentionUser: normalizeMentionUser,
    normalizeMentionUsersResponse: normalizeMentionUsersResponse,
    matchingMentionUsers: matchingMentionUsers,
    normalizeComment: normalizeComment,
    newStore: newStore,
    progress: progress,
    activityRows: activityRows,
    cleanMentionName: cleanMentionName,
    mentionDisplay: mentionDisplay,
    mentionPayload: mentionPayload,
    mentionTrigger: mentionTrigger,
    addDraftMention: addDraftMention,
    resetDraftMentions: resetDraftMentions,
    reconcileDraftMentions: reconcileDraftMentions,
    serializeDraft: serializeDraft,
    targetOptions: targetOptions,
    coerceTargetType: coerceTargetType,
    dateInputValue: dateInputValue,
    formDefaults: formDefaults,
    validateForm: validateForm,
    createRequest: createRequest,
    updatePayload: updatePayload,
    closeoutCommentary: closeoutCommentary
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.LanaTaskDrawerModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
