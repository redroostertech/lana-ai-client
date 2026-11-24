/* Data shape: how one connector connection's data fits LANA.

   Lives where a connection's configuration lives (the connector page's
   "Data shape" tab, and an optional step in the connect wizard). A firm
   admin picks which source field fills each LANA field, maps this firm's
   source values to LANA's governed keys, and adds skip rules. Others read.

   Rules live in js/connector-data-shape.model.js. This script draws the
   section into a container, keeps edits until Save (one PUT with only what
   changed), and shows the coverage line and the re-apply status. When the
   API answers 404 or 422 NOT_CONFIGURED the feature is off: the container
   stays hidden and nothing is logged. Any other load error hides it too
   and is logged once. Nothing branches on the connector: everything comes
   from the response.

   Usage:
     LanaConnectorDataShape.mount(container, { sourceId, canEdit }) -> Promise<{ available }>
*/

(function (global) {
  'use strict';

  var STATUS_OPTIONS = [
    { value: 'all', label: 'All' },
    { value: 'unshaped', label: 'Not shaped' },
    { value: 'shaped', label: 'Shaped' },
  ];
  var SECTIONS = [
    { id: 'values', label: 'Values' },
    { id: 'fields', label: 'Fields' },
    { id: 'records', label: 'Records' },
  ];
  // Statuses the API layer should not log; real errors are logged once here.
  var QUIET = [400, 401, 403, 404, 422, 500, 501, 502, 503, 504];
  var logged = false;

  function model() { return global.ConnectorDataShapeModel; }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  function unwrap(response) {
    return response && response.data !== undefined ? response.data : response;
  }

  function count(n) {
    return Math.round(Number(n) || 0).toLocaleString('en-US');
  }

  function create(container, options) {
    var api = options.api || global.api;
    var state = {
      sourceId: options.sourceId,
      canEdit: !!options.canEdit,
      shape: null,
      section: 'values',
      vocabulary: '',
      status: 'all',
      vocabOptions: {},
      edits: { fields: {}, values: {}, rules: null },
      draftRule: { field: '', op: 'equals', value: '' },
      busy: false,
      message: '',
    };

    function q(selector) { return container.querySelector(selector); }

    function rules() {
      return Array.isArray(state.edits.rules) ? state.edits.rules : state.shape.rules;
    }

    function vocabularies() {
      return Object.keys(state.shape.values);
    }

    function ruleFieldOptions() {
      var seen = {};
      var out = [];
      state.shape.fields.forEach(function (field) {
        (field.options || []).forEach(function (o) {
          if (!seen[o.value]) { seen[o.value] = true; out.push({ value: String(o.value), label: String(o.label || o.value) }); }
        });
      });
      return out;
    }

    // ── Markup ───────────────────────────────────────────────────────
    function shellHtml() {
      return '<section class="cds" aria-label="Data shape">'
        + '<header class="cds-head">'
        + '<div class="cds-head__text"><h3 class="cds-title">Data shape</h3>'
        + '<p class="cds-lead">Tell LANA how this connection\'s data fits, so every report counts it the same way.</p></div>'
        + '<div class="cds-actions">'
        + '<lex-btn data-cds-accept variant="secondary" size="sm" label="Accept all suggestions"></lex-btn>'
        + '<lex-btn data-cds-save variant="primary" size="sm" label="Save" disabled></lex-btn>'
        + '</div></header>'
        + '<p class="cds-coverage" data-cds-coverage></p>'
        + '<p class="cds-note" data-cds-readonly hidden>Only admins can change the data shape. You can see how this connection is shaped.</p>'
        + '<p class="cds-note" data-cds-message role="status" aria-live="polite"></p>'
        + '<lex-tabs data-cds-tabs active="values"></lex-tabs>'
        + '<div class="cds-panel" data-cds-panel></div>'
        + '</section>';
    }

    function valuesHtml() {
      var list = vocabularies();
      if (!list.length) return '<p class="cds-empty">Nothing to shape yet. Values show here after the first sync.</p>';
      var rows = model().valueRows(state.shape.values[state.vocabulary] || [], state.status);
      var words = model().vocabularyWords(state.vocabulary);
      return '<div class="cds-toolbar">'
        + (list.length > 1 ? '<lex-segmented data-cds-vocabulary size="sm" aria-label="Which values"></lex-segmented>' : '')
        + '<lex-segmented data-cds-status size="sm" aria-label="Show"></lex-segmented>'
        + '</div>'
        + '<ul class="cds-list" aria-label="Values">'
        + (rows.length ? rows.map(function (row) { return valueRowHtml(row, words); }).join('')
          : '<li class="cds-empty">' + (state.status === 'unshaped' ? 'Everything here is shaped.' : 'Nothing to show here.') + '</li>')
        + '</ul>';
    }

    function valueRowHtml(row, words) {
      var key = model().rowKey(state.vocabulary, row);
      var picked = Object.prototype.hasOwnProperty.call(state.edits.values, key) && state.edits.values[key] !== row.canonical_key;
      var n = Number(row.record_count) || 0;
      return '<li class="cds-row' + (row.canonical_key ? ' is-shaped' : ' is-unshaped') + (picked ? ' is-changed' : '') + '">'
        + '<span class="cds-row__source">' + escapeHtml(row.source_value) + '</span>'
        + '<span class="cds-row__count">' + escapeHtml(count(n) + ' ' + (n === 1 ? words.record[0] : words.record[1])) + '</span>'
        + '<span class="cds-row__pick">'
        + '<lex-select class="cds-select" data-cds-value="' + escapeHtml(key) + '" placeholder="Choose a type" searchable'
        + (state.canEdit ? '' : ' disabled') + ' aria-label="' + escapeHtml('Type for ' + row.source_value) + '"></lex-select>'
        + (model().isSuggested(state.vocabulary, row, state.edits.values) ? '<span class="cds-tag">Suggested</span>' : '')
        + '</span>'
        + '<span class="cds-row__state">' + (row.canonical_key ? 'Shaped' : 'Not shaped') + '</span>'
        + '</li>';
    }

    function fieldsHtml() {
      var rows = model().fieldRows(state.shape.fields, state.edits.fields);
      if (!rows.length) return '<p class="cds-empty">This connection has no fields to choose.</p>';
      return '<p class="cds-help">Which field in this connection fills each LANA field.</p>'
        + '<ul class="cds-list" aria-label="Fields">' + rows.map(function (row) {
          return '<li class="cds-row cds-row--field' + (row.changed ? ' is-changed' : '') + (row.value ? '' : ' is-unshaped') + '">'
            + '<span class="cds-row__source">' + escapeHtml(row.label) + '</span>'
            + '<span class="cds-row__pick"><lex-select class="cds-select" data-cds-field="' + escapeHtml(row.target) + '" placeholder="Choose a field"'
            + (state.canEdit ? '' : ' disabled') + ' aria-label="' + escapeHtml('Source field for ' + row.label) + '"></lex-select></span>'
            + '</li>';
        }).join('') + '</ul>';
    }

    function recordsHtml() {
      var list = rules();
      return '<p class="cds-help">Records that match a rule are skipped, for example test matters or internal calendars.</p>'
        + '<ul class="cds-list" aria-label="Skip rules">'
        + (list.length ? list.map(function (rule, i) {
          return '<li class="cds-row cds-row--rule"><span class="cds-row__source">' + escapeHtml(model().ruleText(rule)) + '</span>'
            + (state.canEdit ? '<button type="button" class="cds-link" data-cds-remove-rule="' + i + '">Remove</button>' : '')
            + '</li>';
        }).join('') : '<li class="cds-empty">No skip rules. Every record is used.</li>')
        + '</ul>'
        + (state.canEdit
          ? '<div class="cds-rule-form">'
            + '<lex-select data-cds-rule="field" placeholder="Field" aria-label="Field"></lex-select>'
            + '<lex-select data-cds-rule="op" aria-label="Condition"></lex-select>'
            + '<lex-input data-cds-rule="value" placeholder="Value" aria-label="Value"></lex-input>'
            + '<lex-btn data-cds-add-rule variant="secondary" size="sm" label="Add rule"></lex-btn>'
            + '</div>'
          : '');
    }

    // ── Render ───────────────────────────────────────────────────────
    function render() {
      var panel = q('[data-cds-panel]');
      if (!panel) return;
      var tabs = q('[data-cds-tabs]');
      if (tabs) { tabs.setAttribute('tabs', JSON.stringify(SECTIONS)); tabs.setAttribute('active', state.section); }
      var coverage = q('[data-cds-coverage]');
      if (coverage) coverage.textContent = model().coverageText(state.shape);
      if (state.section === 'fields') panel.innerHTML = fieldsHtml();
      else if (state.section === 'records') panel.innerHTML = recordsHtml();
      else panel.innerHTML = valuesHtml();
      fillControls(panel);
      syncActions();
    }

    function fillControls(panel) {
      var vocab = panel.querySelector('[data-cds-vocabulary]');
      if (vocab) {
        vocab.options = vocabularies().map(function (v) { var w = model().vocabularyWords(v).value[1]; return { value: v, label: w.charAt(0).toUpperCase() + w.slice(1) }; });
        vocab.value = state.vocabulary;
      }
      var status = panel.querySelector('[data-cds-status]');
      if (status) { status.options = STATUS_OPTIONS; status.value = state.status; }
      var rows = state.shape.values[state.vocabulary] || [];
      Array.prototype.forEach.call(panel.querySelectorAll('[data-cds-value]'), function (select) {
        var row = rows.filter(function (r) { return model().rowKey(state.vocabulary, r) === select.getAttribute('data-cds-value'); })[0];
        select.options = state.vocabOptions[state.vocabulary] || [];
        select.value = row ? model().pickerValue(state.vocabulary, row, state.edits.values) : '';
      });
      var fieldRows = model().fieldRows(state.shape.fields, state.edits.fields);
      Array.prototype.forEach.call(panel.querySelectorAll('[data-cds-field]'), function (select) {
        var row = fieldRows.filter(function (r) { return r.target === select.getAttribute('data-cds-field'); })[0];
        select.options = row ? row.options : [];
        select.value = row ? row.value : '';
      });
      var ruleField = panel.querySelector('[data-cds-rule="field"]');
      if (ruleField) { ruleField.options = ruleFieldOptions(); ruleField.value = state.draftRule.field; }
      var ruleOp = panel.querySelector('[data-cds-rule="op"]');
      if (ruleOp) { ruleOp.options = model().RULE_OPS; ruleOp.value = state.draftRule.op; }
      var ruleValue = panel.querySelector('[data-cds-rule="value"]');
      if (ruleValue) ruleValue.value = state.draftRule.value;
    }

    function syncActions() {
      var n = model().changeCount(state.shape, state.edits);
      var save = q('[data-cds-save]');
      if (save) {
        save.disabled = !state.canEdit || !n || state.busy;
        save.setAttribute('label', n ? 'Save ' + n + (n === 1 ? ' change' : ' changes') : 'Save');
      }
      var accept = q('[data-cds-accept]');
      if (accept) accept.hidden = !state.canEdit || state.section !== 'values';
      var readonly = q('[data-cds-readonly]');
      if (readonly) readonly.hidden = state.canEdit;
      var message = q('[data-cds-message]');
      if (message) message.textContent = state.message || model().reapplyText(state.shape.reapply);
    }

    function setMessage(text) {
      state.message = text || '';
      syncActions();
    }

    // ── Data ─────────────────────────────────────────────────────────
    async function loadVocabulary(vocabulary) {
      if (!vocabulary || state.vocabOptions[vocabulary] || typeof api.getVocabulary !== 'function') return;
      state.vocabOptions[vocabulary] = [];
      try {
        state.vocabOptions[vocabulary] = model().pickerOptions(unwrap(await api.getVocabulary(vocabulary)) || []);
      } catch (err) {
        state.vocabOptions[vocabulary] = [];
      }
      render();
    }

    function useShape(shape) {
      state.shape = shape;
      if (!state.vocabulary || !state.shape.values[state.vocabulary]) state.vocabulary = vocabularies()[0] || '';
      state.edits = { fields: {}, values: {}, rules: null };
    }

    async function load() {
      var response;
      try {
        response = await api.getDataShape(state.sourceId, { quietStatuses: QUIET });
      } catch (err) {
        if (!model().featureOff(err) && !logged) {
          logged = true;
          console.warn('[DataShape] Could not load the data shape:', err && (err.status || err.message));
        }
        return false;
      }
      useShape(model().normalize(response));
      return true;
    }

    async function save() {
      var body = model().savePayload(state.shape, state.edits);
      if (!body || !state.canEdit || state.busy) return;
      state.busy = true;
      setMessage('Saving...');
      try {
        var result = await api.saveDataShape(state.sourceId, body);
        var next = model().normalize(result);
        if (next.fields.length || Object.keys(next.values).length) useShape(next);
        else { await load(); state.shape.reapply = next.reapply || state.shape.reapply; }
        state.message = model().savedMessage(result);
      } catch (err) {
        state.message = 'Could not save. Your changes are still here; try again.';
      } finally {
        state.busy = false;
        render();
      }
    }

    // ── Events ───────────────────────────────────────────────────────
    function bind() {
      container.addEventListener('tab-change', function (event) {
        var next = event.detail && event.detail.tab;
        if (!next || next === state.section) return;
        state.section = next;
        render();
      });
      container.addEventListener('lex-change', function (event) {
        var target = event.target;
        if (!target || !target.getAttribute) return;
        var value = event.detail ? event.detail.value : undefined;
        if (target.hasAttribute('data-cds-vocabulary')) {
          if (!value || value === state.vocabulary) return;
          state.vocabulary = value;
          render();
          loadVocabulary(value);
        } else if (target.hasAttribute('data-cds-status')) {
          state.status = value || 'all';
          render();
        } else if (target.hasAttribute('data-cds-value') && state.canEdit) {
          state.edits.values[target.getAttribute('data-cds-value')] = value || '';
          state.message = '';
          render();
        } else if (target.hasAttribute('data-cds-field') && state.canEdit) {
          state.edits.fields[target.getAttribute('data-cds-field')] = value || '';
          state.message = '';
          render();
        } else if (target.hasAttribute('data-cds-rule')) {
          state.draftRule[target.getAttribute('data-cds-rule')] = value === undefined || value === null ? '' : String(value);
        }
      });
      container.addEventListener('lex-input', function (event) {
        var target = event.target;
        if (target && target.getAttribute && target.getAttribute('data-cds-rule') === 'value') {
          state.draftRule.value = event.detail && event.detail.value !== undefined ? String(event.detail.value) : '';
        }
      });
      container.addEventListener('click', function (event) {
        var target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        if (target.closest('[data-cds-save]')) { save(); return; }
        if (target.closest('[data-cds-accept]') && state.canEdit) {
          state.edits.values = model().acceptSuggestions(state.shape.values, state.edits.values);
          state.message = 'Suggestions filled in. Review them, then Save.';
          render();
          return;
        }
        if (target.closest('[data-cds-add-rule]') && state.canEdit) {
          var before = rules();
          var after = model().addRule(before, state.draftRule);
          if (after === before) { setMessage('Choose a field and a condition, and type a value.'); return; }
          state.edits.rules = after;
          state.draftRule = { field: '', op: 'equals', value: '' };
          state.message = '';
          render();
          return;
        }
        var remove = target.closest('[data-cds-remove-rule]');
        if (remove && state.canEdit) {
          state.edits.rules = model().removeRule(rules(), Number(remove.getAttribute('data-cds-remove-rule')));
          state.message = '';
          render();
        }
      });
    }

    async function start() {
      container.hidden = true;
      if (!api || typeof api.getDataShape !== 'function' || !state.sourceId || !model()) return { available: false };
      var ok = await load();
      if (!ok) return { available: false };
      container.innerHTML = shellHtml();
      container.hidden = false;
      bind();
      render();
      loadVocabulary(state.vocabulary);
      return { available: true };
    }

    return { start: start, state: state, render: render };
  }

  async function mount(container, options) {
    if (!container) return { available: false };
    var view = create(container, options || {});
    var result = await view.start();
    container._dataShape = view;
    return result;
  }

  global.LanaConnectorDataShape = { mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
