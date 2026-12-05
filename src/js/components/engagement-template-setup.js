/**
 * Template setup for engagement letters (admins): from a template
 * document on a matter, scan it, review each field the scan found (its
 * context in the document and any near misses), set its label, kind
 * (a field, or an instruction for a person), type, target, "A person fills
 * this" and Required, then save as a new field map version. A stale base
 * version (409 FIELD_MAP_VERSION_CONFLICT) offers to load the latest. The
 * versions list who saved each one and when.
 *
 * The server enforces admin rights; this only draws. Words, targets and
 * the request body come from js/shared/engagement-letters.js.
 *
 *   LanaEngagementTemplateSetup.open({ api, matterId, documentId, filename })
 */
(function (global) {
  'use strict';

  var KIND_OPTIONS = [{ value: 'field', label: 'A field LANA fills' }, { value: 'instruction', label: 'An instruction for a person' }];
  var TYPE_OPTIONS = [{ value: 'text', label: 'Text' }, { value: 'currency', label: 'Money' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }];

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

  function targetOptions() {
    var out = [{ value: '', label: 'Not linked' }];
    L().targetGroups().forEach(function (group) {
      group.options.forEach(function (o) { out.push({ value: o.value, label: o.label, group: group.label }); });
    });
    return out;
  }

  function contextHtml(context) {
    if (!context) return '';
    return '<p class="ts-context">' + esc(context.before || '') + '<mark>' + esc(context.match || '') + '</mark>' + esc(context.after || '') + '</p>';
  }

  function fieldHtml(field, targets) {
    var instruction = field.kind === 'instruction';
    var options = targets.slice();
    var current = L().targetValue(field.target);
    // A saved target the picker does not list still shows.
    if (current && !options.some(function (o) { return o.value === current; })) options.push({ value: current, label: L().targetLabel(field.target), group: 'Other' });
    return '<article class="ts-field" data-ts-field="' + esc(field.key) + '">'
      + '<header class="ts-field__head"><code class="ts-field__key">' + esc(field.key) + '</code>'
      + '<span class="ts-muted">Used ' + field.occurrences + (field.occurrences === 1 ? ' time' : ' times') + '</span></header>'
      + contextHtml(field.context)
      + (field.nearMisses.length
        ? '<ul class="ts-near">' + field.nearMisses.map(function (m) { return '<li>' + esc(m.text) + '</li>'; }).join('') + '</ul>'
        : '')
      + '<div class="ts-field__grid">'
      + '<lex-input size="sm" label="Label" data-ts-prop="label" value="' + esc(field.label) + '"></lex-input>'
      + '<lex-select size="sm" label="Kind" data-ts-prop="kind" value="' + esc(field.kind) + '" options="' + json(KIND_OPTIONS) + '"></lex-select>'
      + (instruction ? '' : '<lex-select size="sm" label="Type" data-ts-prop="type" value="' + esc(field.type) + '" options="' + json(TYPE_OPTIONS) + '"></lex-select>')
      + (instruction ? '' : '<lex-select size="sm" label="Fills from" searchable data-ts-prop="target" value="' + esc(current) + '" options="' + json(options) + '"></lex-select>')
      + '</div>'
      + '<div class="ts-field__checks">'
      + (instruction ? '' : '<lex-checkbox data-ts-prop="personFills" label="A person fills this"' + (field.personFills ? ' checked' : '') + '></lex-checkbox>')
      + '<lex-checkbox data-ts-prop="required" label="Required"' + (field.required ? ' checked' : '') + '></lex-checkbox>'
      + '</div>'
      + '</article>';
  }

  function versionsHtml(rows) {
    return '<section class="ts-versions"><h5 class="ts-title">Versions</h5>'
      + (rows.length ? '<ul>' + rows.map(function (r) { return '<li>' + esc(r.text) + '</li>'; }).join('') + '</ul>' : '<p class="ts-muted">No versions saved yet.</p>')
      + '</section>';
  }

  async function open(opts) {
    var o = opts || {};
    if (!global.Lex || !global.Lex.Drawer || !L()) return null;
    var drawer = global.Lex.Drawer.open({ heading: 'Set up as engagement letter', subtitle: o.filename || '', width: 'lg', expandable: true });
    var root = drawer.contentRoot || drawer;
    var view = { review: null, versions: [], message: '', error: '', conflict: false, templateId: '', scan: null };
    var targets = targetOptions();

    function draw() {
      if (!view.review) {
        root.innerHTML = '<div class="ts">' + (view.error ? '<p class="ts-message ts-message--error" role="alert">' + esc(view.error) + '</p>' : '<p class="ts-muted">Reading the template...</p>') + '</div>';
        return;
      }
      var r = view.review;
      root.innerHTML = '<div class="ts">'
        + '<p class="ts-intro">LANA found ' + r.fields.length + (r.fields.length === 1 ? ' field' : ' fields') + ' in this template'
        + (r.release ? ' (version ' + esc(r.release.number) + ' of the file)' : '') + '. Name each one, say where its value comes from, and save.</p>'
        + '<div class="ts-fields">' + r.fields.map(function (f) { return fieldHtml(f, targets); }).join('') + '</div>'
        // The result shows beside Save: the top of a long list is scrolled away.
        + '<div class="ts-actions"><lex-btn variant="primary" size="sm" data-ts-save>Save as a new version</lex-btn>'
        + (view.error ? '<p class="ts-message ts-message--error" role="alert">' + esc(view.error) + (view.conflict ? ' <lex-btn variant="secondary" size="sm" data-ts-reload>Load the latest version</lex-btn>' : '') + '</p>' : '')
        + (view.message ? '<p class="ts-message" role="status">' + esc(view.message) + '</p>' : '')
        + '</div>'
        + versionsHtml(view.versions)
        + '</div>';
    }

    async function loadVersions() {
      try {
        view.versions = L().versionRows(unwrap(await o.api.getFieldMapVersions(view.templateId)));
      } catch (error) {
        view.versions = [];
      }
    }

    async function loadLatest() {
      var saved = null;
      try {
        saved = unwrap(await o.api.getFieldMap(view.templateId, 'latest'));
      } catch (error) {
        saved = null;
      }
      view.review = L().reviewModel(view.scan, saved);
    }

    async function save() {
      var problems = L().validateReview(view.review);
      if (problems.length) {
        view.error = problems.join(' ');
        view.conflict = false;
        draw();
        return;
      }
      try {
        var saved = unwrap(await o.api.saveFieldMap(view.templateId, L().fieldMapPayload(view.review)));
        view.error = '';
        view.conflict = false;
        view.message = saved && saved.version ? 'Saved as version ' + saved.version + '.' : 'Saved.';
        if (saved && saved.version) view.review.baseVersion = saved.version;
        await loadVersions();
      } catch (error) {
        view.message = '';
        view.error = L().errorText(error);
        view.conflict = L().codeOf(error) === 'FIELD_MAP_VERSION_CONFLICT';
      }
      draw();
    }

    function update(event) {
      var input = event.target && event.target.closest ? event.target.closest('[data-ts-prop]') : null;
      var card = input ? input.closest('[data-ts-field]') : null;
      if (!input || !card || !view.review) return;
      var field = view.review.fields.filter(function (f) { return f.key === card.getAttribute('data-ts-field'); })[0];
      if (!field) return;
      var prop = input.getAttribute('data-ts-prop');
      var detail = event.detail && typeof event.detail === 'object' ? event.detail : {};
      if (prop === 'personFills' || prop === 'required') {
        field[prop] = detail.checked !== undefined ? !!detail.checked : !!input.checked;
        return;
      }
      var value = detail.value !== undefined ? detail.value : input.value;
      if (prop === 'target') field.target = L().parseTarget(value);
      else field[prop] = value;
      // A new kind changes which controls show.
      if (prop === 'kind') draw();
    }

    root.addEventListener('change', update);
    root.addEventListener('lex-change', update);
    root.addEventListener('click', function (event) {
      if (!event.target || !event.target.closest) return;
      if (event.target.closest('[data-ts-save]')) { save(); return; }
      if (event.target.closest('[data-ts-reload]')) {
        view.error = '';
        view.conflict = false;
        loadLatest().then(function () { view.message = 'Loaded the latest version. Make your changes again, then save.'; draw(); });
      }
    });

    draw();
    try {
      view.scan = unwrap(await o.api.scanTemplate(o.matterId, o.documentId, {}));
      view.templateId = view.scan.template_document_id || o.documentId;
    } catch (error) {
      view.error = L().errorText(error);
      draw();
      return drawer;
    }
    await loadLatest();
    await loadVersions();
    draw();
    return drawer;
  }

  global.LanaEngagementTemplateSetup = { open: open };
})(typeof window !== 'undefined' ? window : globalThis);
