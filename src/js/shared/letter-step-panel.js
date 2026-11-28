/**
 * Settings for an automation's document.draftFromTemplate step (admins):
 * which template, which field map version, the conditions (service
 * offerings, matter types, connectors), "Preview" in words, and "Draft
 * for past wins" (with a limit and a since date) behind a confirm.
 *
 * Service offerings use the matter_service vocabulary; matter types use a
 * matter_type vocabulary when the server has one, else free entry with
 * chips; connectors come from the automations app's connector list.
 * Words come from js/shared/engagement-letters.js. The server enforces
 * every permission; when the feature is off (404 FEATURE_DISABLED) the
 * panel empties itself.
 *
 *   LanaLetterStepPanel.mount(host, { api, automation, isAdmin, connectors,
 *     saveConfig(actionIndex, config), execute(body) })
 */
(function (global) {
  'use strict';

  var TEMPLATES_URL = '/api/v1/document-studio/templates?kind=fill&include_org_wide=true&limit=100';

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

  function vocabOptions(response) {
    var list = unwrap(response);
    list = Array.isArray(list) ? list : (list && Array.isArray(list.values) ? list.values : []);
    return list.filter(function (v) { return v && v.key; }).map(function (v) { return { value: String(v.key), label: String(v.label || v.key) }; });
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
    var view = { templates: [], versions: [], services: [], matterTypes: null, message: '', error: '', result: '' };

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
        typeof d.api.getVocabulary === 'function' ? d.api.getVocabulary('matter_service').catch(function () { return []; }) : [],
        typeof d.api.getVocabulary === 'function' ? d.api.getVocabulary('matter_type').catch(function () { return null; }) : null,
      ]);
      var t = unwrap(loaded[0]);
      view.templates = (t && Array.isArray(t.templates) ? t.templates : []).filter(function (row) { return row && row.id && (!row.kind || row.kind === 'fill'); })
        .map(function (row) {
          var name = row.display_filename || row.original_filename || row.name || 'Template';
          return { value: String(row.id), label: name + (row.matter_name ? ' (' + row.matter_name + ')' : '') };
        });
      view.services = vocabOptions(loaded[1]);
      view.matterTypes = loaded[2] ? vocabOptions(loaded[2]) : null;
      if (view.matterTypes && !view.matterTypes.length) view.matterTypes = null;
      await loadVersions();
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
          : '<div class="lsp-free"><div class="lsp-free__row"><lex-input size="sm" label="Matter types" placeholder="Type a matter type key" data-lsp="matter-types-input"></lex-input>'
            + '<lex-btn variant="secondary" size="sm" data-lsp-add="matterTypes">Add</lex-btn></div>' + chipsHtml('matterTypes', form.matterTypes) + '</div>')
        + '<lex-select size="sm" label="Connectors" multiple searchable placeholder="Any connector" data-lsp="connectors" options="' + json(connectors) + '"></lex-select>'
        + '</div>'
        + '<div class="lsp-actions"><lex-btn variant="primary" size="sm" data-lsp-save>Save settings</lex-btn>'
        + '<lex-btn variant="secondary" size="sm" data-lsp-preview>Preview</lex-btn></div>'
        + (view.message ? '<p class="lsp-message" role="status">' + esc(view.message) + '</p>' : '')
        + (view.error ? '<p class="lsp-message lsp-message--error" role="alert">' + esc(view.error) + '</p>' : '')
        + (view.result ? '<p class="lsp-result" role="status">' + esc(view.result) + '</p>' : '')
        + '<div class="lsp-backfill"><h5 class="lsp-title">Draft for past wins</h5>'
        + '<p class="lsp-intro">Drafts letters for won deals that have a matter and no letter yet, oldest first.</p>'
        + '<div class="lsp-grid"><lex-input size="sm" type="number" label="How many at most" data-lsp="limit" value="' + esc(config.backfill_limit || '') + '"></lex-input>'
        + '<lex-input size="sm" type="date" label="Won since" data-lsp="since" value="' + esc(config.backfill_since || '') + '"></lex-input></div>'
        + '<lex-btn variant="secondary" size="sm" data-lsp-backfill>Draft for past wins</lex-btn></div>'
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

    async function run(body) {
      view.error = '';
      try {
        var result = L().findRunResult(await d.execute(body));
        if (!result) view.result = 'The run started. Its result shows under Runs.';
        else view.result = body && body.trigger_data ? L().backfillText(result) : L().previewText(result);
      } catch (error) {
        if (L().isFeatureOff(error)) { host.innerHTML = ''; return; }
        view.result = '';
        view.error = L().errorText(error);
      }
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
        if (t.closest('[data-lsp-preview]')) { run({}); return; }
        if (t.closest('[data-lsp-backfill]')) {
          var limitEl = host.querySelector('[data-lsp="limit"]');
          var sinceEl = host.querySelector('[data-lsp="since"]');
          var backfill = { confirm: true };
          var limit = limitEl ? Number(limitEl.value) : NaN;
          if (limitEl && String(limitEl.value).trim() !== '' && isFinite(limit) && limit > 0) backfill.limit = limit;
          if (sinceEl && sinceEl.value) backfill.since = String(sinceEl.value).slice(0, 10);
          var ok = global.Lex && global.Lex.Modal && global.Lex.Modal.confirmAsync
            ? await global.Lex.Modal.confirmAsync('Draft for past wins', 'Draft engagement letters for past won deals that have a matter and no letter yet? Each one creates a draft document on its matter.', { confirmText: 'Draft letters' })
            : false;
          if (ok) run({ trigger_data: { backfill: backfill } });
        }
      });
    }
    draw();
  }

  global.LanaLetterStepPanel = { mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
