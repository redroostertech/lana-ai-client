/* Settings > Mappings: map a firm's source values (an ActionStep matter type,
   a Leadly appointment type) to LANA's governed keys.

   Rules live in js/settings-mappings.model.js. This script draws the
   section, keeps the person's picks until they press Save (one batch PUT),
   and clears a mapping with its own action. Admins edit; others read.
   The section and the "Finish your setup" banner stay hidden while the
   mappings API is not available (the summary endpoint answers 404).
   Tabs: LANA's two standard lists, then the firm's own lists (GET
   /mappings/lists). An admin makes, changes and deletes a firm list in a
   drawer; LANA's standard lists cannot be changed. */

(function () {
  'use strict';

  var state = {
    tabs: [],
    lists: [],
    fields: null,
    editing: null,
    listBusy: false,
    fieldsPending: null,
    vocabulary: 'matter_service',
    status: 'all',
    rows: {},
    options: {},
    edits: {},
    loaded: {},
    canEdit: false,
    busy: false,
  };

  function el(id) { return document.getElementById(id); }

  function model() { return window.SettingsMappingsModel; }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  function unwrap(response) {
    return response && response.data !== undefined ? response.data : response;
  }

  function canEdit() {
    return !!(window.Lex && Lex.Auth && typeof Lex.Auth.isAdmin === 'function' && Lex.Auth.isAdmin());
  }

  function count(n) {
    return Math.round(Number(n) || 0).toLocaleString('en-US');
  }

  function tabFor(id) {
    return state.tabs.filter(function (tab) { return tab.id === id; })[0] || null;
  }

  function listFor(name) {
    return state.lists.filter(function (list) { return list.name === name; })[0] || null;
  }

  function recordsText(row) {
    var tab = tabFor(state.vocabulary);
    var noun = tab ? tab.noun : ['record', 'records'];
    var n = Number(row.record_count) || 0;
    return count(n) + ' ' + (n === 1 ? noun[0] : noun[1]);
  }

  function setByText(row) {
    if (!row.mapped_key || !row.set_at) return '';
    var when = window.Lex && Lex.Utils && Lex.Utils.timeAgo ? Lex.Utils.timeAgo(row.set_at) : String(row.set_at).substring(0, 10);
    return 'Set' + (row.set_by ? ' by ' + row.set_by : '') + ' ' + when;
  }

  function rowHtml(row) {
    var key = model().rowKey(row);
    var value = model().pickerValue(row, state.edits);
    var suggested = !row.mapped_key && row.suggested_key && value === row.suggested_key
      && !Object.prototype.hasOwnProperty.call(state.edits, key);
    var picked = Object.prototype.hasOwnProperty.call(state.edits, key) && state.edits[key] !== row.mapped_key;
    return '<li class="sv2-map-row' + (row.mapped_key ? ' is-mapped' : ' is-unmapped') + (picked ? ' is-changed' : '') + '">'
      + '<div class="sv2-map-source">'
      + '<span class="sv2-map-value">' + escapeHtml(row.source_value) + '</span>'
      + '<span class="sv2-map-from">from ' + escapeHtml(row.connector_label || row.connector) + ' ' + escapeHtml(row.source_field_label || '') + '</span>'
      + '</div>'
      + '<span class="sv2-map-count">' + escapeHtml(recordsText(row)) + '</span>'
      + '<div class="sv2-map-pick">'
      + '<lex-select class="sv2-map-select" data-mapping-key="' + escapeHtml(key) + '" placeholder="' + (tabFor(state.vocabulary) && tabFor(state.vocabulary).firm ? 'Choose a group' : 'Choose a type') + '" searchable'
      + (state.canEdit ? '' : ' disabled') + ' aria-label="' + escapeHtml('Type for ' + row.source_value) + '"></lex-select>'
      + (suggested ? '<span class="sv2-map-suggested">Suggested</span>' : '')
      + '</div>'
      + '<div class="sv2-map-meta">'
      + (row.mapped_key ? '<span class="sv2-map-set">' + escapeHtml(setByText(row)) + '</span>' : '<span class="sv2-map-set sv2-map-set--open">Not mapped</span>')
      + (row.mapped_key && state.canEdit && row.id
        ? '<button type="button" class="sv2-map-clear" data-mapping-clear="' + escapeHtml(row.id) + '">Clear</button>' : '')
      + '</div>'
      + '</li>';
  }

  function render() {
    var list = el('sv2-mappings-list');
    if (!list) return;
    var rows = model().visibleRows(state.rows[state.vocabulary] || [], state.status);
    if (!state.loaded[state.vocabulary]) {
      list.innerHTML = '<li class="sv2-map-empty">Loading...</li>';
      return;
    }
    list.innerHTML = rows.length
      ? rows.map(rowHtml).join('')
      : '<li class="sv2-map-empty">' + (state.status === 'unmapped' ? 'Everything is mapped.' : 'Nothing to show here yet.') + '</li>';
    var options = state.options[state.vocabulary] || [];
    Array.prototype.forEach.call(list.querySelectorAll('[data-mapping-key]'), function (select) {
      var row = rows.filter(function (r) { return model().rowKey(r) === select.getAttribute('data-mapping-key'); })[0];
      select.options = options;
      select.value = row ? model().pickerValue(row, state.edits) : '';
    });
    syncActions();
  }

  function syncActions() {
    var pending = model().pendingItems(state.rows[state.vocabulary] || [], state.edits);
    var save = el('sv2-mappings-save');
    if (save) {
      save.disabled = !state.canEdit || !pending.length || state.busy;
      save.setAttribute('label', pending.length ? 'Save ' + pending.length + (pending.length === 1 ? ' change' : ' changes') : 'Save');
    }
    // Only when there is a suggestion to accept: otherwise it is one more button to read.
    var accept = el('sv2-mappings-accept');
    if (accept) accept.hidden = !state.canEdit || !(state.rows[state.vocabulary] || []).some(function (row) { return !row.mapped_key && row.suggested_key; });
    var readonly = el('sv2-mappings-readonly');
    if (readonly) readonly.hidden = state.canEdit;
    var tab = tabFor(state.vocabulary);
    var create = el('sv2-mappings-new-list');
    if (create) create.hidden = !state.canEdit || typeof api.createSortingList !== 'function';
    var edit = el('sv2-mappings-edit-list');
    if (edit) edit.hidden = !state.canEdit || !(tab && tab.firm);
  }

  // ── Tabs: the standard lists, then the firm's own ──────────────────
  function renderTabs() {
    var tabs = el('sv2-mappings-tabs');
    if (!tabs) return;
    tabs.setAttribute('tabs', JSON.stringify(state.tabs.map(function (tab) { return { id: tab.id, label: tab.label }; })));
    tabs.setAttribute('active', state.vocabulary);
  }

  async function loadLists() {
    if (typeof api.getSortingLists !== 'function') { state.tabs = model().listTabs([]); return; }
    try {
      var lists = unwrap(await api.getSortingLists());
      state.lists = Array.isArray(lists) ? lists : [];
    } catch (err) {
      // The standard tabs still work without the list of lists.
      state.lists = [];
    }
    state.tabs = model().listTabs(state.lists);
  }

  function selectTab(id) {
    state.vocabulary = id;
    state.edits = {};
    renderTabs();
    if (!state.loaded[id]) loadVocabulary(id); else render();
  }

  // ── A firm's own list: the drawer ──────────────────────────────────
  function setListError(text) {
    var node = el('sv2-list-error');
    if (node) node.textContent = text || '';
  }

  // One request, shared by every open of the drawer.
  function fieldOptions() {
    if (!state.fieldsPending) {
      state.fieldsPending = api.getSortableFields().then(function (response) {
        state.fields = model().fieldOptions(unwrap(response) || []);
        return state.fields;
      }, function (err) { state.fieldsPending = null; throw err; });
    }
    return state.fieldsPending;
  }

  async function openListDrawer(list) {
    var drawer = el('sv2-list-drawer');
    if (!drawer || !state.canEdit) return;
    state.editing = list || null;
    setListError('');
    drawer.setAttribute('heading', list ? 'Edit ' + list.label : 'New sorting list');
    el('sv2-list-label').value = list ? list.label : '';
    el('sv2-list-keys').value = list ? model().keysToText(list.keys) : '';
    var field = el('sv2-list-field');
    // The field is fixed once the list exists: its values are what was sorted.
    field.disabled = !!list;
    el('sv2-list-danger').hidden = !list;
    drawer.open = true;
    var mine = state.editing;
    try {
      var options = await fieldOptions();
      // Closed, or opened for another list, while the fields loaded.
      if (state.editing !== mine || !drawer.open) return;
      // A list's field no app sends any more still shows, by its name.
      field.options = list && !options.some(function (option) { return option.value === list.source_field; })
        ? [{ value: list.source_field, label: list.source_field }].concat(options)
        : options;
      field.value = list ? list.source_field : '';
      if (!list && !state.fields.length) setListError('None of your connected apps sends a field that can be sorted yet.');
    } catch (err) {
      setListError('Could not load the fields your apps send. Try again in a moment.');
    }
  }

  async function saveList() {
    if (state.listBusy) return;
    var list = state.editing;
    var label = String(el('sv2-list-label').value || '').trim();
    var keys = model().keysFromText(el('sv2-list-keys').value, list ? list.keys : []);
    var field = el('sv2-list-field').value;
    var problem = model().listFormProblem({ label: label, keys: keys, field: field, isNew: !list });
    if (problem) { setListError(problem); return; }
    state.listBusy = true;
    try {
      await sendList(list, label, keys, field);
    } finally {
      state.listBusy = false;
    }
  }

  async function sendList(list, label, keys, field) {
    if (list) {
      var removed = model().removedKeys(list.keys, keys);
      if (removed.length && window.Lex && Lex.Modal && typeof Lex.Modal.confirmAsync === 'function') {
        var ok = await Lex.Modal.confirmAsync('Remove ' + (removed.length === 1 ? '1 group' : removed.length + ' groups') + '?',
          'Values sorted into ' + model().namesText(removed) + ' go back to Not mapped.', { variant: 'danger', confirmText: 'Remove' });
        if (!ok) return;
      }
    }
    setListError('');
    // Keep a description set before; the form does not ask for one.
    var body = { label: label, keys: keys };
    if (list && list.description) body.description = list.description;
    try {
      var saved = unwrap(list
        ? await api.updateSortingList(list.name, body)
        : await api.createSortingList(Object.assign({ source_field: field }, body)));
      el('sv2-list-drawer').open = false;
      await afterListChange(saved && saved.name ? saved.name : (list ? list.name : state.vocabulary));
      setMessage(model().listSavedMessage(saved));
    } catch (err) {
      await listFailed(err, 'save');
    }
  }

  async function deleteList() {
    var list = state.editing;
    if (state.listBusy || !list || !window.Lex || !Lex.Modal || typeof Lex.Modal.confirmAsync !== 'function') return;
    state.listBusy = true;
    try {
      await removeList(list);
    } finally {
      state.listBusy = false;
    }
  }

  async function removeList(list) {
    var ok = await Lex.Modal.confirmAsync('Delete ' + list.label + '?',
      'The list and every value sorted into it are removed. Reports grouped by it stop working. This cannot be undone.',
      { variant: 'danger', confirmText: 'Delete' });
    if (!ok) return;
    try {
      await api.deleteSortingList(list.name);
      el('sv2-list-drawer').open = false;
      delete state.loaded[list.name];
      await afterListChange('matter_service');
      setMessage(list.label + ' deleted.');
    } catch (err) {
      await listFailed(err, 'delete');
    }
  }

  // A list deleted elsewhere: close and show the lists as they are. A request
  // the server refused (400, 403): its own words. Anything else: try again.
  async function listFailed(err, verb) {
    var status = err && (err.status || (err.response && err.response.status));
    if (status === 404) {
      el('sv2-list-drawer').open = false;
      await afterListChange('matter_service');
      setMessage('That list was already deleted.');
      return;
    }
    var text = err && err.message;
    setListError((status === 400 || status === 403) && text ? text : 'Could not ' + verb + ' the list. Try again in a moment.');
  }

  async function afterListChange(nextTab) {
    await loadLists();
    state.loaded = {};
    state.edits = {};
    selectTab(tabFor(nextTab) ? nextTab : 'matter_service');
    refreshBanner();
  }

  function setMessage(text) {
    var node = el('sv2-mappings-message');
    if (node) node.textContent = text || '';
  }

  async function loadVocabulary(vocabulary) {
    state.loaded[vocabulary] = false;
    render();
    try {
      var results = await Promise.all([api.getVocabulary(vocabulary), api.getMappings(vocabulary, 'all')]);
      state.options[vocabulary] = model().pickerOptions(unwrap(results[0]) || []);
      var rows = unwrap(results[1]);
      state.rows[vocabulary] = Array.isArray(rows) ? rows : (rows && Array.isArray(rows.rows) ? rows.rows : []);
      state.loaded[vocabulary] = true;
    } catch (err) {
      state.rows[vocabulary] = [];
      state.loaded[vocabulary] = true;
      setMessage(model().featureOff(err) ? 'Mappings are not available yet.' : 'Could not load the mappings. Try again in a moment.');
    }
    render();
  }

  async function save() {
    var items = model().pendingItems(state.rows[state.vocabulary] || [], state.edits);
    if (!items.length || !state.canEdit) return;
    state.busy = true;
    syncActions();
    try {
      var result = unwrap(await api.saveMappings(state.vocabulary, items));
      setMessage(model().savedMessage(result));
      state.edits = {};
      await loadVocabulary(state.vocabulary);
      refreshBanner();
    } catch (err) {
      setMessage('Could not save. Your picks are still here; try again.');
    } finally {
      state.busy = false;
      syncActions();
    }
  }

  async function clearMapping(id) {
    if (!state.canEdit) return;
    try {
      await api.deleteMapping(state.vocabulary, id);
      setMessage('Mapping cleared.');
      await loadVocabulary(state.vocabulary);
      refreshBanner();
    } catch (err) {
      setMessage('Could not clear that mapping. Try again.');
    }
  }

  // ── The "Finish your setup" banner (Settings and dashboards) ───────
  async function refreshBanner() {
    if (window.LanaSetupBanner) window.LanaSetupBanner.refresh();
  }

  function bind() {
    var panel = el('sv2-panel-mappings');
    if (!panel) return;
    var tabs = el('sv2-mappings-tabs');
    if (tabs) {
      renderTabs();
      tabs.addEventListener('tab-change', function (event) {
        var next = event.detail && event.detail.tab;
        if (!next || !tabFor(next) || next === state.vocabulary) return;
        setMessage('');
        selectTab(next);
      });
    }
    var drawer = el('sv2-list-drawer');
    if (drawer) {
      drawer.addEventListener('lex-confirm', function () { saveList(); });
      var remove = el('sv2-list-delete');
      if (remove) remove.addEventListener('click', function () { deleteList(); });
    }
    var status = el('sv2-mappings-status');
    if (status) {
      status.options = [{ value: 'all', label: 'All' }, { value: 'unmapped', label: 'Not mapped' }, { value: 'mapped', label: 'Mapped' }];
      status.value = 'all';
      status.addEventListener('lex-change', function (event) {
        state.status = (event.detail && event.detail.value) || 'all';
        render();
      });
    }
    panel.addEventListener('lex-change', function (event) {
      var select = event.target && event.target.closest ? event.target.closest('[data-mapping-key]') : null;
      if (!select || !state.canEdit) return;
      state.edits[select.getAttribute('data-mapping-key')] = (event.detail && event.detail.value) || '';
      render();
    });
    panel.addEventListener('click', function (event) {
      if (!event.target || !event.target.closest) return;
      if (event.target.closest('#sv2-mappings-accept')) {
        // Fills the pickers only; nothing is saved until Save.
        state.edits = model().acceptSuggestions(state.rows[state.vocabulary] || [], state.edits);
        setMessage('Suggestions filled in. Review them, then Save.');
        render();
        return;
      }
      if (event.target.closest('#sv2-mappings-save')) { save(); return; }
      if (event.target.closest('#sv2-mappings-new-list')) { openListDrawer(null); return; }
      if (event.target.closest('#sv2-mappings-edit-list')) { openListDrawer(listFor(state.vocabulary)); return; }
      var clear = event.target.closest('[data-mapping-clear]');
      if (clear) clearMapping(clear.getAttribute('data-mapping-clear'));
    });
  }

  // Someone who is not an admin: no entry, and a direct link (#mappings)
  // says calmly that only admins can manage mappings.
  function syncAdminOnlyNote() {
    var note = el('sv2-mappings-admin-only');
    if (note) note.hidden = canEdit() || (window.location.hash || '') !== '#mappings';
  }

  // Show the section only when the API answers; load it the first time.
  async function start() {
    if (!el('sv2-panel-mappings') || !window.api || typeof api.getMappingSummary !== 'function' || !window.LanaSetupBanner) return;
    state.canEdit = canEdit();
    // Value mappings switched off for this firm: no section, no request.
    if (window.LanaFeatures) {
      await window.LanaFeatures.load(window.api);
      if (window.LanaFeatures.isOn('value_mappings') === false) return;
    }
    // Admins and org admins only: nobody else gets the section or a request.
    if (!state.canEdit) {
      syncAdminOnlyNote();
      window.addEventListener('hashchange', syncAdminOnlyNote);
      return;
    }
    // One shared summary request (setup-banner.js): feature off or failing
    // leaves the nav item and panel hidden, with no retry.
    var result = await window.LanaSetupBanner.summary();
    if (!result.available) return;
    ['sv2-tab-mappings', 'sv2-panel-mappings'].forEach(function (id) {
      var node = el(id);
      if (node && node.classList) node.classList.remove('sv2-hidden');
    });
    await loadLists();
    bind();
    loadVocabulary(state.vocabulary);
  }

  window.LanaSettingsMappings = { start: start, _state: state, _render: render };
  start();
  // The setup banner at the top of Settings.
  if (window.LanaSetupBanner) window.LanaSetupBanner.mount('lanaSetupBanner');
})();
