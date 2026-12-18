(function () {
  'use strict';

  // A task opens in the shared task drawer (js/tasks/task-drawer.js), for
  // reading, editing and creating alike; this page keeps the table and the
  // Task Plan form.
  var state = {
    tasks: [],
    // Create Task Plan modal selection
    planSelectedMatterId: null,
    planSelectedMatterName: null
  };

  // My Tasks is a server-paged table (docs/TABLE-STANDARD.md): GET
  // /api/v1/tasks/my pages (limit <= 100 + offset), sorts every sortable
  // column, searches, and filters status and priority itself, and returns
  // the total. Each table page is one request, so no task is ever dropped
  // by a client-side cap. LanaListQueryParams.myTasksParams maps the query.
  var taskSearchTerm = '';
  var taskSearchDebounce = null;
  var taskLoadSequence = 0;
  var taskLoadPromise = Promise.resolve([]);
  var taskWorkspaceOptions = [];

  var TASK_PLAN_ROLES = ['system_admin', 'org_admin', 'admin', 'upper_leader', 'senior_leader', 'senior_user'];


  function el(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return Lex.Utils.escapeHtml(value === null || value === undefined ? '' : String(value));
  }

  function formatDate(value) {
    return value ? Lex.Utils.formatDate(value) : '';
  }

  // Dates go through Lex.Utils (the user's timezone).
  function formatDateTime(value) {
    if (!value) return '';
    if (typeof Lex.Utils.formatDateTime !== 'function') return formatDate(value);
    var text = Lex.Utils.formatDateTime(value);
    return text === 'Never' ? '' : text;
  }

  function normalizeTasks(response) {
    if (!response) return [];
    if (response.data) return normalizeTasks(response.data);
    if (Array.isArray(response)) return response;
    if (Array.isArray(response.tasks)) return response.tasks;
    if (Array.isArray(response.items)) return response.items;
    return [];
  }

  function normalizeStatus(status) {
    var s = String(status || '').toLowerCase();
    if (s === 'completed') return 'complete';
    return s || 'pending';
  }

  function statusLabel(status) {
    if (status === 'in_progress') return 'In Progress';
    if (status === 'in_review') return 'In Review';
    if (status === 'complete' || status === 'completed') return 'Complete';
    return status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Pending';
  }

  function statusColor(status) {
    if (status === 'complete' || status === 'completed') return 'green';
    if (status === 'in_review') return 'yellow';
    if (status === 'cancelled') return 'red';
    return 'gray';
  }

  function taskMatterLabel(task) {
    return taskMatterName(task) || 'Organization-level';
  }

  // Never from the title: shared rule in Lex.Utils.taskWorkspaceName.
  function taskMatterName(task) {
    return Lex.Utils.taskWorkspaceName(task);
  }

  // --- The task drawer ----------------------------------------------------
  // After any change in the drawer the table reloads, so the row matches.

  function drawerOptions() {
    return { onChanged: function () { loadTasks(); } };
  }

  function openTaskDetails(task) {
    if (task && window.LanaTaskDrawer) window.LanaTaskDrawer.open(task, drawerOptions());
  }

  function openNewTaskModal() {
    if (window.LanaTaskDrawer) window.LanaTaskDrawer.openCreate(drawerOptions());
  }

  // The sidebar opens a task by id: a task on this page's table opens from it.
  function provideTasksToDrawer() {
    if (!window.LanaTaskDrawer) return;
    window.LanaTaskDrawer.setProvider(function (taskId) {
      return state.tasks.find(function (item) {
        return String(item.id || item.task_id || '') === String(taskId);
      }) || null;
    }, drawerOptions());
  }

  // Map a raw task into the row shape lex-table sees. Rows keep raw values
  // (status and priority codes, the matter id, ISO dates); the renderers
  // and the supplied filter options carry the readable labels. The original
  // task stays in `_raw` for row-click / action handlers.
  function mapTaskForTable(task) {
    return {
      id: task.id,
      title: task.title || 'Untitled task',
      workspace_matter: task.matter_id || '',
      status: normalizeStatus(task.status),
      priority: String(task.priority || 'normal').toLowerCase(),
      due_date: task.due_date || '',
      created_at: task.created_at || '',
      updated_at: task.updated_at || '',
      _raw: task
    };
  }

  function cellRenderers() {
    return {
      title: function (val, row) {
        var waiting = window.LanaOfflineCopy ? LanaOfflineCopy.waitingBadgeHtml(row && row._raw) : '';
        return '<div class="my-task-table__title" title="' + esc(val || '') + '">' + esc(val || '') + '</div>' + waiting;
      },
      workspace_matter: function (val, row) {
        var task = row && row._raw;
        var label = taskMatterLabel(task);
        if (!task || !task.matter_id) {
          return '<span class="my-task-workspace-text">' + esc(label) + '</span>';
        }
        return [
          '<button type="button" class="my-task-workspace-link" data-matter-id="' + esc(task.matter_id) + '" title="' + esc(label) + '">',
          esc(label),
          '</button>'
        ].join('');
      },
      status: function (val, row) {
        var task = row && row._raw;
        var raw = task ? task.status : '';
        return '<lex-badge label="' + esc(statusLabel(raw)) + '" color="' + esc(statusColor(raw)) + '"></lex-badge>';
      },
      priority: function (val, row) {
        var task = row && row._raw;
        var raw = task && task.priority ? task.priority : 'normal';
        return LanaTaskPriority.badgeHtml(raw);
      },
      due_date: function (val) {
        return val ? '<span class="my-task-table__created">' + esc(formatDate(val)) + '</span>' : '<span class="my-task-detail__muted">—</span>';
      },
      created_at: function (val) {
        return val ? '<span class="my-task-table__created">' + esc(Lex.Utils.formatDateTime(val)) + '</span>' : '<span class="my-task-detail__muted">—</span>';
      }
    };
  }

  // Every column filters (the table standard): Task by text, Workspace by
  // workspace, Status and Priority by value, Due and Created by range.
  function columnFilterOptions() {
    var params = window.LanaListQueryParams;
    var ranges = window.LanaLibraryColumnFilters;
    var map = { title: { text: true, placeholder: 'Task contains...' } };
    if (taskWorkspaceOptions.length) map.workspace_matter = { options: taskWorkspaceOptions };
    if (params) {
      map.status = { options: params.TASK_STATUS_OPTIONS };
      map.priority = { options: params.TASK_PRIORITY_OPTIONS };
      map.due_date = { single: true, options: params.TASK_DUE_OPTIONS };
    }
    if (ranges) map.created_at = { single: true, options: ranges.EDITED_RANGE_OPTIONS };
    return map;
  }

  function loadTaskWorkspaceOptions() {
    var ranges = window.LanaLibraryColumnFilters;
    if (!ranges || typeof ranges.loadWorkspaceOptions !== 'function') return;
    ranges.loadWorkspaceOptions(window.api).then(function (options) {
      var table = el('myTasksTable');
      if (!table || !options || !options.length) return;
      taskWorkspaceOptions = options;
      if (typeof table.setColumnFilterOptions === 'function') table.setColumnFilterOptions(columnFilterOptions());
    });
  }

  // Asks the table for its current query; the answer arrives as
  // lex-query-change and lands in fetchTaskPage. Resolves with that page.
  function loadTasks(options) {
    var table = el('myTasksTable');
    if (!table || typeof table.requestServerQuery !== 'function') return Promise.resolve([]);
    table.requestServerQuery({ resetPage: !!(options && options.resetPage) });
    return taskLoadPromise;
  }

  function fetchTaskPage(query) {
    taskLoadPromise = doFetchTaskPage(query || {});
    return taskLoadPromise;
  }

  // The tasks API's largest page.
  var MAX_TASKS_PER_REQUEST = 100;

  function taskPagination(response, requested) {
    var data = (response && response.data) || response || {};
    var source = data.pagination || {};
    var total = Number(source.total !== undefined ? source.total : data.total);
    return {
      page: requested.page,
      limit: requested.limit,
      total: Number.isFinite(total) ? total : 0,
      offset: source.offset
    };
  }

  // Empty copy follows the search and filters: a filtered-empty table
  // offers Clear filters instead of the create button.
  function syncTaskEmptyState(table, filters) {
    var filtered = Boolean(taskSearchTerm || Object.keys(filters || {}).length);
    table.emptyText = filtered ? 'No matching tasks. Try a different search or filter.' : 'No tasks assigned to you';
    table.emptyActionLabel = filtered ? '' : 'Create a task';
  }

  async function doFetchTaskPage(query) {
    var table = el('myTasksTable');
    var builder = window.LanaListQueryParams;
    if (!table) return [];
    var sequence = ++taskLoadSequence;
    var filters = query.filters || {};

    // The toolbar Status select mirrors the Status column's filter.
    var statusSelect = el('myTasksStatusFilter');
    var picked = builder ? builder.filterValues(filters.status) : [];
    var statusValue = picked.length === 1 ? picked[0] : 'all';
    if (statusSelect && statusSelect.value !== statusValue) statusSelect.value = statusValue;
    syncTaskToolbarSort(query.sortBy, query.sortDir);

    try {
      if (!builder) throw new Error('List query helpers are unavailable.');
      var params = builder.myTasksParams(query, { search: taskSearchTerm });
      var requested = {
        page: Number(query.page) || 1,
        limit: Number(params.get('limit')) || 20,
        offset: Number(params.get('offset')) || 0
      };
      var response = await api.getMyTasks(Object.fromEntries(params.entries()));
      if (sequence !== taskLoadSequence) return state.tasks;
      var pagination = taskPagination(response, requested);
      var tasks;
      // A server that ignores offset answers every page with page 1. Within
      // its 100-row limit, ask for every row up to this page and keep this
      // page's slice; past that, say so instead of repeating page 1.
      if (requested.offset > 0 && pagination.offset !== undefined && Number(pagination.offset) !== requested.offset) {
        var upTo = requested.offset + requested.limit;
        if (upTo > MAX_TASKS_PER_REQUEST) throw new Error('This server cannot page tasks yet.');
        params.set('limit', String(upTo));
        params.delete('offset');
        response = await api.getMyTasks(Object.fromEntries(params.entries()));
        if (sequence !== taskLoadSequence) return state.tasks;
        pagination = taskPagination(response, requested);
        tasks = normalizeTasks(response).slice(requested.offset, upTo);
      } else {
        tasks = normalizeTasks(response);
      }
      state.tasks = tasks;
      syncTaskEmptyState(table, filters);
      table.setServerData(tasks.map(mapTaskForTable), pagination);
      updateTaskCount();
      return tasks;
    } catch (error) {
      if (sequence !== taskLoadSequence) return state.tasks;
      console.error('[MyTasks] Failed to load tasks:', error);
      state.tasks = [];
      if (typeof table.setServerError === 'function') {
        table.setServerError('Tasks could not be loaded. ' + (error && error.message === 'This server cannot page tasks yet.'
          ? 'This server can only show the first 100 tasks until it is updated.' : 'Check your connection and try again.'));
      }
      updateTaskCount();
      return [];
    }
  }

  function syncTaskToolbarSort(column, direction) {
    var select = el('myTasksSort');
    var button = el('myTasksSortOrder');
    if (select && column && select.value !== column) select.value = column;
    if (button) button.dataset.order = direction === 'asc' ? 'asc' : 'desc';
  }

  // Reflect the table's current (post-search/filter) row total in the toolbar
  // and the section header.
  function updateTaskCount() {
    var table = el('myTasksTable');
    if (!table) return;
    var total = table.dataSource && table.dataSource.pagination
      ? table.dataSource.pagination.total
      : 0;
    var label = (total || 0) + ' item' + (total === 1 ? '' : 's');
    var countEl = el('myTasksCount');
    if (countEl) countEl.textContent = label;
    var sectionEl = el('myTasksSectionCount');
    if (sectionEl) sectionEl.textContent = label;
  }

  // Apply a sort to the table and keep its header arrows in sync.
  function applyTaskSort(column, direction) {
    var table = el('myTasksTable');
    if (!table) return;
    table.sortBy = column;
    table.sortDir = direction;
    if (table.dataSource) table.dataSource.setSort(column, direction);
  }

  function userHasRole(roleName) {
    var user = Lex.Auth && Lex.Auth.user;
    if (!user || !roleName) return false;
    var target = String(roleName).toLowerCase();
    var roles = user.roles || user.role_names || [];
    var roleNameField = user.role_name || user.role;
    function matches(role) {
      if (!role) return false;
      if (typeof role === 'string') return role.toLowerCase() === target;
      if (role.name) return String(role.name).toLowerCase() === target;
      return false;
    }
    for (var i = 0; i < roles.length; i++) {
      if (matches(roles[i])) return true;
    }
    return matches(roleNameField);
  }

  function canCreateTaskPlans() {
    if (Lex.Auth && Lex.Auth.isAdmin && Lex.Auth.isAdmin()) return true;
    for (var i = 0; i < TASK_PLAN_ROLES.length; i++) {
      if (userHasRole(TASK_PLAN_ROLES[i])) return true;
    }
    return false;
  }

  // Items of the "New Task" menu (#myTasksNewBtn, a lex-dropdown-btn). New
  // Task Plan is listed only for roles that may create plans. Set as an
  // attribute so a re-render of the lex-banner around it keeps the items.
  function applyTaskPlanRoleGate() {
    var menu = el('myTasksNewBtn');
    if (!menu) return;
    var items = [
      { value: 'task', label: 'New Task', description: 'Create a single task on a matter' }
    ];
    // Task Plans ship in 3.2.0 (LanaConfig.ADMIN_PLANS_RUNBOOKS_COMMS_ENABLED)
    var taskPlansEnabled = !!(window.LanaConfig && window.LanaConfig.ADMIN_PLANS_RUNBOOKS_COMMS_ENABLED === true);
    if (taskPlansEnabled && canCreateTaskPlans()) {
      items.push({ value: 'task-plan', label: 'New Task Plan', description: 'Draft a checklist that publishes to tasks' });
    }
    menu.setAttribute('options', JSON.stringify(items));
  }

  // --- Matter picker (Create Task Plan modal) -----------------------------

  function setPlanSelectedMatter(matterId, matterName) {
    state.planSelectedMatterId = matterId || null;
    state.planSelectedMatterName = matterName || null;
    var hidden = el('myTaskPlanMatterId');
    if (hidden) hidden.value = matterId || '';
    var label = el('myTaskPlanMatterPickLabel');
    if (label) {
      if (matterId) {
        label.textContent = matterName ? (matterName + '  ·  ' + matterId) : matterId;
        label.classList.remove('is-placeholder');
      } else {
        label.textContent = 'None — applies to your workspace';
        label.classList.add('is-placeholder');
      }
    }
  }

  function openPlanMatterPicker() {
    if (typeof MatterPickerModal === 'undefined' || !MatterPickerModal.open) {
      Lex.Toast.error('Matter picker is unavailable on this page.');
      return;
    }
    MatterPickerModal.open({
      heading: 'Pick a matter for this plan',
      footerHint: 'Optional — leave unselected to scope the plan to your workspace.',
      hideCreateBtn: true,
      onSelect: function (matterId, matterName) {
        setPlanSelectedMatter(matterId, matterName);
      }
    });
  }

  // --- Create Task Plan modal ---------------------------------------------

  function openNewTaskPlanModal() {
    var modal = el('myTaskPlanCreateModal');
    var title = el('myTaskPlanTitle');
    var description = el('myTaskPlanDescription');

    if (title) title.value = '';
    if (description) description.value = '';
    setPlanSelectedMatter(null, null);
    if (modal) modal.open = true;
  }

  function closeNewTaskPlanModal() {
    var modal = el('myTaskPlanCreateModal');
    if (modal) modal.open = false;
  }

  async function submitNewTaskPlan(event) {
    if (event) event.preventDefault();
    if (event && event.detail && event.detail.valid === false) {
      Lex.Toast.error('Please fix the highlighted fields');
      return;
    }
    var saveBtn = el('myTaskPlanSaveBtn');
    var titleInput = el('myTaskPlanTitle');
    var descriptionInput = el('myTaskPlanDescription');

    var title = titleInput ? String(titleInput.value || '').trim() : '';
    if (!title) {
      Lex.Toast.error('Title is required');
      if (titleInput && typeof titleInput.focus === 'function') titleInput.focus();
      return;
    }

    // Backend validator (task-plans.validators.js line 52) requires
    // `title` — historically the form labeled it "Name" which sent the
    // wrong key and rejected at the API boundary.
    var payload = {
      title: title,
      description: descriptionInput && descriptionInput.value
        ? String(descriptionInput.value).trim() : null,
      matter_id: state.planSelectedMatterId || null
    };

    if (saveBtn) saveBtn.loading = true;
    try {
      var result = await api.createTaskPlan(payload);
      var plan = (result && result.data) || result || {};
      var planId = plan.id || plan.plan_id;
      Lex.Toast.success('Plan created — opening editor');
      closeNewTaskPlanModal();
      // Hand off to the dedicated editor page for adding items + assignees.
      // The plan id query param is what admin/task-plans.html uses to load
      // the just-created plan into its editor view.
      if (planId) {
        Lex.Nav.go('admin/task-plans.html', { params: { id: planId } });
      } else {
        Lex.Nav.go('admin/task-plans.html');
      }
    } catch (error) {
      Lex.Toast.error(error.message || 'Unable to create task plan');
    } finally {
      if (saveBtn) saveBtn.loading = false;
    }
  }

  function handleNewMenuClick(action) {
    if (action === 'task') {
      openNewTaskModal();
      return;
    }
    if (action === 'task-plan') {
      if (!canCreateTaskPlans()) {
        Lex.Toast.error('You do not have permission to create task plans.');
        return;
      }
      openNewTaskPlanModal();
    }
  }

  function handleInitialAction() {
    var params;
    try {
      params = new URLSearchParams(window.location.search || '');
    } catch (_) {
      return;
    }
    if (params.get('action') === 'create') {
      requestAnimationFrame(openNewTaskModal);
    }
  }

  function handleInitialTask(tasks) {
    var params;
    try {
      params = new URLSearchParams(window.location.search || '');
    } catch (_) {
      return;
    }
    var taskId = params.get('task') || params.get('task_id');
    if (!taskId) return;
    var task = (Array.isArray(tasks) ? tasks : []).find(function (item) {
      return String(item.id || item.task_id || '') === String(taskId);
    });
    if (task) {
      requestAnimationFrame(function () { openTaskDetails(task); });
      return;
    }
    // Not on the first page: the drawer fetches it by id (matter_id scopes a matter task).
    if (window.LanaTaskDrawer) {
      window.LanaTaskDrawer.open(String(taskId), Object.assign({ matterId: params.get('matter_id') || '' }, drawerOptions()));
    }
  }

  function bindEvents() {
    var table = el('myTasksTable');
    if (table) {
      // Renderers must be registered before the first setData so they are
      // active for the initial render (lex-table caches them on the element).
      if (typeof table.setCellRenderers === 'function') {
        table.setCellRenderers(cellRenderers());
      }
      if (typeof table.setColumnFilterOptions === 'function') {
        table.setColumnFilterOptions(columnFilterOptions());
      }

      // lex-table emits `row-click` for any non-button/input/anchor click
      // inside a row. Use it to open the task details modal.
      table.addEventListener('row-click', function (event) {
        var row = event.detail && event.detail.row;
        var task = row && row._raw;
        if (task) openTaskDetails(task);
      });

      // The table asks for a page (paging, sort, column filters).
      table.addEventListener('lex-query-change', function (event) {
        if (event.target && event.target !== table) return;
        fetchTaskPage(event.detail);
      });
      // A header click sorted the table: mirror it in the toolbar.
      table.addEventListener('sort-change', function (event) {
        if (event.detail) syncTaskToolbarSort(event.detail.sortBy, event.detail.sortDir);
      });
      table.addEventListener('lex-data-loaded', updateTaskCount);

      // Empty-state CTA: "Create a task" on a genuine no-data state opens the new
      // task modal (same as the header "+ New" -> New task).
      table.addEventListener('empty-action', function () { openNewTaskModal(); });

      // --- Library-style toolbar: search / sort / order / status filter ---
      // Search: 350 ms after typing stops (at once on clear), reload page 1.
      var searchInput = el('myTasksSearch');
      if (searchInput) {
        var runSearch = function (event) {
          var value = String((event && event.detail ? event.detail.value : '') || '').trim();
          clearTimeout(taskSearchDebounce);
          taskSearchDebounce = setTimeout(function () {
            if (value === taskSearchTerm) return;
            taskSearchTerm = value;
            loadTasks({ resetPage: true });
          }, value ? 350 : 0);
        };
        searchInput.addEventListener('lex-input', runSearch);
        searchInput.addEventListener('lex-change', runSearch);
      }

      var sortSelect = el('myTasksSort');
      var sortOrderBtn = el('myTasksSortOrder');
      var currentOrder = function () {
        return sortOrderBtn && sortOrderBtn.dataset.order === 'asc' ? 'asc' : 'desc';
      };
      if (sortSelect) {
        sortSelect.addEventListener('lex-change', function (event) {
          var col = event && event.detail ? event.detail.value : 'updated_at';
          applyTaskSort(col, currentOrder());
        });
      }
      if (sortOrderBtn) {
        sortOrderBtn.addEventListener('click', function () {
          var next = sortOrderBtn.dataset.order === 'asc' ? 'desc' : 'asc';
          sortOrderBtn.dataset.order = next;
          applyTaskSort(sortSelect ? sortSelect.value : 'updated_at', next);
        });
      }

      var statusFilter = el('myTasksStatusFilter');
      if (statusFilter) {
        statusFilter.addEventListener('lex-change', function (event) {
          var val = event && event.detail ? event.detail.value : 'all';
          if (val === 'all') {
            table.removeFilter('status');
          } else {
            table.addFilter('status', 'in', [val]);
          }
        });
      }

      // Workspace/Matter button lives inside the row, so lex-table's
      // row-click guard skips it. Catch it here via delegation — re-attached
      // automatically after every lex-table re-render since the listener
      // lives on the host element, not the inner table cells.
      table.addEventListener('click', function (event) {
        var matterButton = event.target.closest('[data-matter-id]');
        if (!matterButton) return;
        event.stopPropagation();
        Lex.Nav.go('workspace-details.html', {
          params: { id: matterButton.getAttribute('data-matter-id'), tab: 'tasks' }
        });
      });
    }

    // "New Task" menu (lex-dropdown-btn): New Task / New Task Plan.
    var newBtn = el('myTasksNewBtn');
    if (newBtn) {
      newBtn.addEventListener('lex-select', function (event) {
        handleNewMenuClick(event.detail && event.detail.value);
      });
    }

    // --- Create Task Plan modal ----
    var planForm = el('myTaskPlanCreateForm');
    var planCancelBtn = el('myTaskPlanCancelBtn');
    var planMatterPickBtn = el('myTaskPlanMatterPickBtn');
    if (planForm) {
      planForm.addEventListener('submit', submitNewTaskPlan);
      planForm.addEventListener('lex-submit', submitNewTaskPlan);
    }
    bindFooterSubmit(el('myTaskPlanSaveBtn'), planForm, submitNewTaskPlan);
    if (planCancelBtn) planCancelBtn.addEventListener('click', closeNewTaskPlanModal);
    if (planMatterPickBtn) planMatterPickBtn.addEventListener('click', openPlanMatterPicker);
  }

  // The create modals keep their Save button in the lex-modal footer
  // (footer-content), outside the lex-form, so a click no longer reaches the
  // form's submit delegation. Validate the form and hand the same
  // { detail: { valid, values } } shape the lex-submit event carries.
  function bindFooterSubmit(button, form, handler) {
    if (!button || !form) return;
    button.addEventListener('click', function (event) {
      if (event) event.preventDefault();
      var result = typeof form.validate === 'function' ? form.validate() : { valid: true, errors: [] };
      var values = typeof form.getValues === 'function' ? form.getValues() : {};
      handler({
        preventDefault: function () {},
        detail: { valid: result.valid, values: values, errors: result.errors }
      });
    });
  }

  function init() {
    provideTasksToDrawer();
    bindEvents();
    applyTaskPlanRoleGate();
    handleInitialAction();
    loadTaskWorkspaceOptions();
    loadTasks().then(handleInitialTask);
  }

  init();
})();