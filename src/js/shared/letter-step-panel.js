/**
 * Settings for an automation's document.draftFromTemplate step (admins):
 * which template, which field map version, the conditions (service
 * offerings, matter types, connectors), "Preview" in words, and "Draft
 * for past wins" (with a limit and a since date) behind a confirm.
 *
 * Matter types come from GET /api/v1/matter-intake/matter-types; the
 * service offerings are the distinct service_offering_key values in that
 * list. When no matter types are set up yet (configured false), keys can be
 * typed in as chips. Connectors come from the automations app's list.
 * Words come from js/shared/engagement-letters.js. The server enforces
 * every permission; when the feature is off (404 FEATURE_DISABLED) the
 * panel empties itself.
 *
 * Preview and "Draft for past wins" are the step's operations: the listing
 * (GET /api/v1/automations/:id/steps) says which ones this person may run;
 * starting one returns enqueued_at, and its result is polled every 2
 * seconds for up to 2 minutes, then shows its summary (and the step's own
 * result, in words, when there is one).
 *
 *   LanaLetterStepPanel.mount(host, { api, automation, isAdmin, connectors,
 *     saveConfig(actionIndex, config),
 *     operations: { list(), start(stepId, op, body), result(stepId, op, enqueuedAt) },
 *     wait(ms) })
 */
(function (global) {
  'use strict';

  var POLL_MS = 2000;
  var POLL_LIMIT = 60; // 2 minutes
  // Fill templates; only Word files (.docx) can be letters. A row's id is the
  // template_document_id; its source_matter_id is the :matter_id the scan
  // route takes.
  var TEMPLATES_URL = '/api/v1/document-studio/templates?kind=fill';
  var WORD = 'wordprocessingml';

  function L() { return global.LanaEngagementLetters; }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  function json(value) {
    return esc(JSON.stringify(value));
  }

  function unwrap(response) {
    return response && response.data !== undefined ? response.data : response;
  }

  function humanize(key) {
    var words = String(key || '').split('_').join(' ').trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
  }

  /** { configured, matterTypes: [{ value, label }], services: [{ value, label }] }. */
  function matterTypeOptions(response) {
    var body = unwrap(response) || {};
    var list = Array.isArray(body.matter_types) ? body.matter_types : [];
    var byKey = {};
    list.forEach(function (t) { if (t && t.key) byKey[t.key] = t; });
    var services = [];
    list.forEach(function (t) {
      var key = t && t.service_offering_key;
      if (!key || services.some(function (s) { return s.value === key; })) return;
      services.push({ value: String(key), label: byKey[key] && byKey[key].label ? String(byKey[key].label) : humanize(key) });
    });
    return {
      configured: body.configured !== false,
      matterTypes: list.filter(function (t) { return t && t.key; }).map(function (t) { return { value: String(t.key), label: String(t.label || humanize(t.key)) }; }),
      services: services,
    };
  }

  function chipsHtml(name, values) {
    return '<div class="lsp-chips" data-lsp-chips="' + name + '">' + values.map(function (v) {
      return '<button type="button" class="lsp-chip" data-lsp-remove="' + name + '" data-lsp-value="' + esc(v) + '" aria-label="Remove ' + esc(v) + '">' + esc(v) + ' <span aria-hidden="true">×</span></button>';
    }).join('') + '</div>';
  }

  async function mount(host, deps) {
    var d = deps || {};
    if (!host || !L()) return;
    host.innerHTML = '';
    if (!d.isAdmin) return;
    var step = L().letterStep(d.automation);
    if (!step) return;
    var config = step.action.config || {};
    var conditions = config.conditions || {};
    var form = {
      templateDocumentId: config.template_document_id || '',
      version: config.field_map_version === undefined ? 'latest' : String(config.field_map_version),
      serviceOfferings: (conditions.service_offering_keys || []).slice(),
      matterTypes: (conditions.matter_type_keys || []).slice(),
      connectors: (conditions.connector_ids || []).slice(),
    };
    var view = { templates: [], versions: [], services: [], matterTypes: null, message: '', error: '', result: '', resultLines: [], running: false,
      stepId: step.action.action_id || '', ops: { preview: true, backfill: true } };
    var wait = typeof d.wait === 'function' ? d.wait : function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

    // Which operations this person may run (the step listing); both when it cannot be read.
    async function loadOperations() {
      if (!d.operations || typeof d.operations.list !== 'function') return;
      try {
        var listing = unwrap(await d.operations.list());
        var steps = listing && Array.isArray(listing.steps) ? listing.steps : (Array.isArray(listing) ? listing : []);
        var mine = steps.filter(function (st) {
          return st && ((st.action_type || st.type) === L().LETTER_STEP || (st.action_id && st.action_id === step.action.action_id));
        })[0];
        if (!mine) return;
        view.stepId = mine.action_id || mine.id || view.stepId;
        var ops = Array.isArray(mine.operations) ? mine.operations : [];
        if (ops.length) {
          view.ops = { preview: false, backfill: false };
          ops.forEach(function (op) { if (op && op.key && op.can_run !== false) view.ops[op.key] = true; });
        }
      } catch (error) {
        if (L().isFeatureOff(error)) throw error;
      }
    }

    async function loadVersions() {
      view.versions = [];
      if (!form.templateDocumentId || typeof d.api.getFieldMapVersions !== 'function') return;
      try {
        var data = unwrap(await d.api.getFieldMapVersions(form.templateDocumentId));
        view.versions = (data && Array.isArray(data.versions) ? data.versions : []).map(function (v) { return Number(v.version); })
          .filter(function (n) { return isFinite(n); }).sort(function (a, b) { return b - a; });
      } catch (error) {
        if (L().isFeatureOff(error)) throw error;
      }
    }

    try {
      var loaded = await Promise.all([
        d.api.get(TEMPLATES_URL).catch(function () { return { templates: [] }; }),
        typeof d.api.getMatterTypes === 'function' ? d.api.getMatterTypes().catch(function () { return null; }) : null,
      ]);
      var t = unwrap(loaded[0]);
      view.templates = (t && Array.isArray(t.templates) ? t.templates : [])
        .filter(function (row) { return row && row.id && (!row.kind || row.kind === 'fill') && String(row.content_type || '').toLowerCase().indexOf(WORD) !== -1; })
        .map(function (row) {
          var name = row.display_filename || row.original_filename || row.name || 'Template';
          return { value: String(row.id), label: name + (row.matter_name ? ' (' + row.matter_name + ')' : ''), sourceMatterId: row.source_matter_id ? String(row.source_matter_id) : '' };
        });
      var types = matterTypeOptions(loaded[1]);
      view.services = types.services;
      // Not set up yet: keys typed in as chips.
      view.matterTypes = types.configured && types.matterTypes.length ? types.matterTypes : null;
      view.noMatterTypes = !types.configured || !types.matterTypes.length;
      await loadVersions();
      await loadOperations();
    } catch (error) {
      if (L().isFeatureOff(error)) { host.innerHTML = ''; return; }
    }

    function draw() {
      var templates = view.templates.slice();
      if (form.templateDocumentId && !templates.some(function (o) { return o.value === form.templateDocumentId; })) {
        templates.push({ value: form.templateDocumentId, label: 'Template ' + form.templateDocumentId });
      }
      var versions = [{ value: 'latest', label: 'Latest' }].concat(view.versions.map(function (n) { return { value: String(n), label: 'Version ' + n }; }));
      var services = view.services.slice();
      form.serviceOfferings.forEach(function (k) { if (!services.some(function (o) { return o.value === k; })) services.push({ value: k, label: k }); });
      var connectors = (d.connectors || []).map(function (c) { return { value: String(c.id || c.connector_id), label: String(c.name || c.label || c.id) }; });
      host.innerHTML = '<section class="lsp">'
        + '<p class="lsp-intro">When a deal is won and has a matter, this step drafts the letter from the template you pick. Only admins change these settings.</p>'
        + '<div class="lsp-grid">'
        + '<lex-select size="sm" label="Template" searchable data-lsp="template" value="' + esc(form.templateDocumentId) + '" options="' + json(templates) + '"></lex-select>'
        + '<lex-select size="sm" label="Field map version" data-lsp="version" value="' + esc(form.version) + '" options="' + json(versions) + '"></lex-select>'
        + '<lex-select size="sm" label="Service offerings" multiple searchable placeholder="Any service offering" data-lsp="services" options="' + json(services) + '"></lex-select>'
        + (view.matterTypes
          ? '<lex-select size="sm" label="Matter types" multiple searchable placeholder="Any matter type" data-lsp="matter-types" options="' + json(view.matterTypes) + '"></lex-select>'
          : '<div class="lsp-free"><p class="lsp-intro">No matter types are set up yet.</p><div class="lsp-free__row"><lex-input size="sm" label="Matter types" placeholder="Type a matter type key" data-lsp="matter-types-input"></lex-input>'
            + '<lex-btn variant="secondary" size="sm" data-lsp-add="matterTypes">Add</lex-btn></div>' + chipsHtml('matterTypes', form.matterTypes) + '</div>')
        + '<lex-select size="sm" label="Connectors" multiple searchable placeholder="Any connector" data-lsp="connectors" options="' + json(connectors) + '"></lex-select>'
        + '</div>'
        + '<div class="lsp-actions"><lex-btn variant="primary" size="sm" data-lsp-save>Save settings</lex-btn>'
        + (view.ops.preview ? '<lex-btn variant="secondary" size="sm" data-lsp-preview' + (view.running ? ' disabled' : '') + '>Preview</lex-btn>' : '') + '</div>'
        + (view.message ? '<p class="lsp-message" role="status">' + esc(view.message) + '</p>' : '')
        + (view.error ? '<p class="lsp-message lsp-message--error" role="alert">' + esc(view.error) + '</p>' : '')
        + (view.resultLines.length ? '<div class="lsp-result" role="status">' + view.resultLines.map(function (line, i) { return i === 0 ? '<p class="lsp-result__title">' + esc(line) + '</p>' : '<p>' + esc(line) + '</p>'; }).join('') + '</div>' : '')
        + (view.ops.backfill ? '<div class="lsp-backfill"><h5 class="lsp-title">Draft for past wins</h5>'
        + '<p class="lsp-intro">Drafts letters for won deals that have a matter and no letter yet, oldest first.</p>'
        + '<div class="lsp-grid"><lex-input size="sm" type="number" label="How many at most" data-lsp="limit" value="' + esc(config.backfill_limit || '') + '"></lex-input>'
        + '<lex-input size="sm" type="date" label="Won since" data-lsp="since" value="' + esc(config.backfill_since || '') + '"></lex-input></div>'
        + '<lex-btn variant="secondary" size="sm" data-lsp-backfill' + (view.running ? ' disabled' : '') + '>Draft for past wins</lex-btn></div>' : '')
        + '</section>';
      // Multi-selects take arrays as properties.
      var setMulti = function (name, value) { var el = host.querySelector('[data-lsp="' + name + '"]'); if (el) el.value = value.slice(); };
      setMulti('services', form.serviceOfferings);
      setMulti('connectors', form.connectors);
      if (view.matterTypes) setMulti('matter-types', form.matterTypes);
    }

    function valueOf(event, el) {
      var detail = event && event.detail && typeof event.detail === 'object' ? event.detail : {};
      return detail.value !== undefined ? detail.value : el.value;
    }

    function arrayOf(value) {
      return Array.isArray(value) ? value.map(String) : (value ? [String(value)] : []);
    }

    function resultWords(result) {
      if (!result) return [];
      if (result.mode === 'preview') return [L().previewText(result)];
      if (result.mode === 'backfill') return [L().backfillText(result)];
      return L().eventRunText(result);
    }

    // Start an operation, then poll its result (every 2 s, up to 2 minutes).
    async function run(op, body) {
      view.error = '';
      view.resultLines = [];
      view.running = true;
      draw();
      try {
        // No body unless one is given (the backfill operation takes none).
        var started = unwrap(await (body === undefined ? d.operations.start(view.stepId, op) : d.operations.start(view.stepId, op, body)));
        var enqueuedAt = started && started.enqueued_at;
        var outcome = null;
        for (var i = 0; i < POLL_LIMIT; i += 1) {
          var r = unwrap(await d.operations.result(view.stepId, op, enqueuedAt));
          if (r && r.status && r.status !== 'running' && r.status !== 'queued') { outcome = r; break; }
          if (i < POLL_LIMIT - 1) await wait(POLL_MS);
        }
        if (!outcome) {
          view.resultLines = ['Still running. The result will show under Runs.'];
        } else {
          var summary = outcome.summary || {};
          view.resultLines = [summary.title || (outcome.status === 'done' ? 'Done.' : 'It did not finish.')]
            .concat(Array.isArray(summary.lines) ? summary.lines.map(String) : [])
            .concat(outcome.status === 'done' ? resultWords(L().findRunResult(outcome)) : []);
        }
      } catch (error) {
        if (L().isFeatureOff(error)) { host.innerHTML = ''; return; }
        view.resultLines = [];
        view.error = L().errorText(error);
      }
      view.running = false;
      draw();
    }

    function onChange(event) {
      var el = event.target && event.target.closest ? event.target.closest('[data-lsp]') : null;
      if (!el) return;
      var name = el.getAttribute('data-lsp');
      var value = valueOf(event, el);
      if (name === 'template') {
        form.templateDocumentId = String(value || '');
        form.version = 'latest';
        loadVersions().then(draw, draw);
      } else if (name === 'version') form.version = String(value || 'latest');
      else if (name === 'services') form.serviceOfferings = arrayOf(value);
      else if (name === 'connectors') form.connectors = arrayOf(value);
      else if (name === 'matter-types') form.matterTypes = arrayOf(value);
    }

    if (!host._lspBound) {
      host._lspBound = true;
      host.addEventListener('lex-change', onChange);
      host.addEventListener('change', onChange);
      host.addEventListener('click', async function (event) {
        var t = event.target && event.target.closest ? event.target : null;
        if (!t) return;
        if (t.closest('[data-lsp-add]')) {
          var input = host.querySelector('[data-lsp="matter-types-input"]');
          var key = input ? String(input.value || '').trim() : '';
          if (key && form.matterTypes.indexOf(key) === -1) form.matterTypes.push(key);
          draw();
          return;
        }
        var remove = t.closest('[data-lsp-remove]');
        if (remove) {
          var gone = remove.getAttribute('data-lsp-value');
          form.matterTypes = form.matterTypes.filter(function (k) { return k !== gone; });
          draw();
          return;
        }
        if (t.closest('[data-lsp-save]')) {
          try {
            await d.saveConfig(step.index, Object.assign({}, config, L().stepConfig(form)));
            view.message = 'Saved.';
            view.error = '';
          } catch (error) {
            if (L().isFeatureOff(error)) { host.innerHTML = ''; return; }
            view.message = '';
            view.error = L().errorText(error);
          }
          draw();
          return;
        }
        if (t.closest('[data-lsp-preview]')) { if (!view.running) run('preview', {}); return; }
        if (t.closest('[data-lsp-backfill]')) {
          // Limit and since live in the step config (backfill_limit,
          // backfill_since): saved first when changed; the operation takes no body.
          var read = function (name) {
            var node = host.querySelector('[data-lsp="' + name + '"]');
            if (!node) return '';
            return String(node.value !== undefined && node.value !== null ? node.value : (node.getAttribute('value') || '')).trim();
          };
          var limitText = read('limit');
          var limit = limitText !== '' && isFinite(Number(limitText)) && Number(limitText) > 0 ? Number(limitText) : null;
          var since = read('since') ? read('since').slice(0, 10) : null;
          var ok = global.Lex && global.Lex.Modal && global.Lex.Modal.confirmAsync
            ? await global.Lex.Modal.confirmAsync('Draft for past wins', 'Draft engagement letters for past won deals that have a matter and no letter yet? Each one creates a draft document on its matter.', { confirmText: 'Draft letters' })
            : false;
          if (!ok || view.running) return;
          var savedLimit = config.backfill_limit === undefined || config.backfill_limit === null || config.backfill_limit === '' ? null : Number(config.backfill_limit);
          var savedSince = config.backfill_since ? String(config.backfill_since).slice(0, 10) : null;
          if (limit !== savedLimit || since !== savedSince) {
            var next = Object.assign({}, config, L().stepConfig(form));
            delete next.backfill_limit;
            delete next.backfill_since;
            if (limit !== null) next.backfill_limit = limit;
            if (since !== null) next.backfill_since = since;
            try {
              await d.saveConfig(step.index, next);
              config = next;
            } catch (error) {
              if (L().isFeatureOff(error)) { host.innerHTML = ''; return; }
              view.error = L().errorText(error);
              draw();
              return;
            }
          }
          run('backfill');
        }
      });
    }
    draw();
  }

  global.LanaLetterStepPanel = { mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
