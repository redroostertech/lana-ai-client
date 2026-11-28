/**
 * The matter's "Engagement letter" section (on the Documents tab): each
 * letter's status, template and version, the draft (opens the File
 * Viewer), the missing values form (saved with PUT; person values win and
 * the draft gets a new version), instructions for a person, and "Link
 * signed copy", which then opens that document with its Insights panel.
 * "Draft letter" picks one of the firm's Word templates and drafts it for
 * this matter (POST; a repeat returns the existing letter). When the matter
 * has several linked records of a kind (deals, fee records, people in a
 * role), the server lists them and the person picks; LANA never picks.
 *
 * Hidden when the feature is off (404 FEATURE_DISABLED), or when the
 * matter has no letters and the firm has no Word templates. The server enforces who may change what (matter write); a
 * refusal shows in plain words. Words and request bodies come from
 * js/shared/engagement-letters.js (window.LanaEngagementLetters).
 *
 *   LanaEngagementLettersSection.mount(host, { api, matterId, documents, isAdmin,
 *     onSuggest(action), onOpenDocument(documentId, { insights }) }) -> Promise<{ available, letters }>
 */
(function (global) {
  'use strict';

  var INPUT_TYPES = { currency: 'number', number: 'number', date: 'date', text: 'text' };
  var SUGGEST_BUTTON = { add_contact: 'Add contact', create_steps: 'Create payment steps', show_fees: 'Go to fees', edit_matter: 'Edit matter' };

  function L() { return global.LanaEngagementLetters; }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  function unwrap(response) {
    return response && response.data !== undefined ? response.data : response;
  }

  function fieldHtml(letterId, field) {
    var label = field.label + (field.type === 'currency' ? ' (amount)' : '');
    return '<div class="el-field">'
      + '<lex-input size="sm" label="' + esc(label) + '" type="' + (INPUT_TYPES[field.type] || 'text') + '"'
      + ' data-el-value="' + esc(field.key) + '" data-el-type="' + esc(field.type) + '" data-el-letter="' + esc(letterId) + '"'
      + (field.required ? ' required' : '') + '></lex-input>'
      + (field.note ? '<p class="el-field__note">' + esc(field.note) + '</p>' : '')
      + '</div>';
  }

  function signedPickerHtml(model, documents) {
    var draftId = model.draft ? model.draft.documentId : '';
    var options = (documents || []).filter(function (d) { return d && d.id && String(d.id) !== String(draftId); })
      .map(function (d) { return { value: String(d.id), label: d.filename || d.name || d.title || 'Document' }; });
    if (!options.length) return '<p class="el-muted">Upload the signed letter to this matter, then link it here.</p>';
    return '<div class="el-link">'
      + '<lex-select size="sm" label="Signed copy" placeholder="Choose a document on this matter" searchable data-el-signed-pick="' + esc(model.id) + '"'
      + ' options="' + esc(JSON.stringify(options)) + '"></lex-select>'
      + '<lex-btn variant="secondary" size="sm" data-el-link="' + esc(model.id) + '">Link signed copy</lex-btn>'
      + '</div>';
  }

  function letterHtml(model, view) {
    var state = view.states[model.id] || {};
    var draft = model.draft
      ? '<p class="el-line"><span class="el-line__label">Draft</span><button type="button" class="el-doc-link" data-el-open="' + esc(model.draft.documentId) + '">' + esc(model.draft.filename) + '</button>'
        + (model.draft.versionText ? ' <span class="el-muted">' + esc(model.draft.versionText) + '</span>' : '') + '</p>'
      : '';
    var signed = model.signed
      ? '<p class="el-line"><span class="el-line__label">Signed copy</span><button type="button" class="el-doc-link" data-el-open="' + esc(model.signed.documentId) + '" data-el-insights="1">' + esc(model.signed.filename) + '</button>'
        + (model.signed.signedOn ? ' <span class="el-muted">Signed ' + esc(model.signed.signedOn) + '</span>' : '') + '</p>'
      : '';
    var hints = model.editable ? L().fillSuggestions(view.raw[model.id], view.fieldMaps[fieldMapKey(view.raw[model.id])]) : [];
    var suggest = hints.length
      ? '<div class="el-block el-suggest"><h5 class="el-block__title">To fill the missing values</h5><ul class="el-suggest__list">'
        + hints.map(function (h) {
          var button = h.action && typeof view.onSuggest === 'function'
            ? ' <lex-btn variant="secondary" size="sm" data-el-suggest="' + esc(h.action) + '" data-el-suggest-letter="' + esc(model.id) + '">' + esc(SUGGEST_BUTTON[h.action] || 'Open') + '</lex-btn>'
            : '';
          return '<li class="el-suggest__item"><div><span class="el-suggest__text">' + esc(h.text) + '</span>'
            + '<span class="el-suggest__fields">Fills ' + esc(h.fields.join(', ')) + '</span></div>' + button + '</li>';
        }).join('') + '</ul></div>'
      : '';
    var form = model.editable && model.missing.length
      ? '<div class="el-block"><h5 class="el-block__title">Missing values</h5>'
        + '<div class="el-fields">' + model.missing.map(function (f) { return fieldHtml(model.id, f); }).join('') + '</div>'
        + '<lex-btn variant="primary" size="sm" data-el-save="' + esc(model.id) + '">Save values</lex-btn></div>'
      : '';
    var instructions = model.instructions.length
      ? '<div class="el-block"><h5 class="el-block__title">Instructions</h5><ul class="el-instructions">'
        + model.instructions.map(function (i) { return '<li>' + esc(i.text) + '</li>'; }).join('') + '</ul></div>'
      : '';
    var link = model.status !== 'signed' && !model.signed ? '<div class="el-block">' + signedPickerHtml(model, view.documents) + '</div>' : '';
    var message = state.error
      ? '<p class="el-message el-message--error" role="alert">' + esc(state.error) + '</p>'
      : (state.notice ? '<p class="el-message" role="status">' + esc(state.notice) + '</p>' : '');
    return '<article class="el-letter" data-el-letter-id="' + esc(model.id) + '">'
      + '<header class="el-letter__head"><span class="el-status el-status--' + esc(model.status) + '">' + esc(model.statusLabel) + '</span>'
      + '<span class="el-letter__template">' + esc(model.templateName) + (model.templateVersion ? ' <span class="el-muted">' + esc(model.templateVersion) + '</span>' : '') + '</span></header>'
      + draft + signed + message + suggest + form + instructions + link
      + '</article>';
  }

  function draftHtml(view) {
    var d = view.draft;
    if (!d.templates.length) return '';
    // One picker per linked record the server asked about (never picked silently).
    var pickers = Object.keys(d.choices).map(function (field) {
      var c = d.choices[field];
      return '<lex-select size="sm" label="' + esc(c.noun) + '" placeholder="' + esc(c.ask) + '" data-el-draft-choice="' + esc(field) + '"'
        + ' options="' + esc(JSON.stringify(c.options)) + '"' + (c.value ? ' value="' + esc(c.value) + '"' : '') + '></lex-select>';
    }).join('');
    var message = d.error
      ? '<p class="el-message el-message--error" role="alert">' + esc(d.error) + '</p>'
      : (d.notice ? '<p class="el-message" role="status">' + esc(d.notice) + '</p>' : '');
    return '<div class="el-draft">'
      + (view.letters.length ? '' : '<p class="el-muted">No engagement letter yet.</p>')
      + '<div class="el-link">'
      + '<lex-select size="sm" label="Template" placeholder="Choose a letter template" searchable data-el-draft-template options="' + esc(JSON.stringify(d.templates)) + '"'
      + (d.template ? ' value="' + esc(d.template) + '"' : '') + '></lex-select>'
      + pickers
      + '<lex-btn variant="' + (view.letters.length ? 'secondary' : 'primary') + '" size="sm" data-el-draft' + (d.busy ? ' disabled loading' : '') + '>Draft letter</lex-btn>'
      + '</div>' + message + '</div>';
  }

  function sectionHtml(view) {
    return '<section class="el-section" aria-labelledby="elSectionTitle">'
      + '<h4 id="elSectionTitle" class="el-section__title">Engagement letter</h4>'
      + view.letters.map(function (letter) { view.raw[letter.id] = letter; return letterHtml(L().letterModel(letter, view.fieldMaps[fieldMapKey(letter)]), view); }).join('')
      + draftHtml(view)
      + '</section>';
  }

  function fieldMapKey(letter) {
    var t = letter && letter.template ? letter.template.document_id : '';
    var v = letter && letter.field_map ? letter.field_map.version : 'latest';
    return t + '@' + v;
  }

  function readValues(host, letterId, letter) {
    var model = L().letterModel(letter, null);
    var fields = Array.prototype.slice.call(host.querySelectorAll('[data-el-letter="' + letterId + '"][data-el-value]'));
    return fields.map(function (input) {
      var key = input.getAttribute('data-el-value');
      var known = model.missing.filter(function (f) { return f.key === key; })[0];
      return { key: key, type: input.getAttribute('data-el-type') || (known ? known.type : 'text'), value: input.value };
    });
  }

  async function mount(host, opts) {
    var o = opts || {};
    if (!host || !o.api || typeof o.api.getEngagementLetters !== 'function' || !L()) return { available: false, letters: 0 };
    var view = { letters: [], fieldMaps: {}, states: {}, documents: o.documents || [], raw: {}, onSuggest: o.onSuggest,
      draft: { templates: [], choices: {}, template: '', busy: false, error: '', notice: '' } };
    var data;
    try {
      data = unwrap(await o.api.getEngagementLetters(o.matterId, { quietStatuses: [404] }));
    } catch (error) {
      host.hidden = true;
      host.innerHTML = '';
      if (!L().isFeatureOff(error) && global.console) global.console.warn('[EngagementLetters] Could not load the letters:', error && error.message);
      return { available: !L().isFeatureOff(error), letters: 0 };
    }
    view.letters = data && Array.isArray(data.letters) ? data.letters : [];
    if (typeof o.api.createEngagementLetter === 'function' && typeof o.api.getLetterTemplates === 'function') {
      try {
        var files = await o.api.getLetterTemplates({ setUpOnly: !o.isAdmin });
        var rows = files && (files.files || files.documents || (files.data && files.data.files)) || [];
        view.draft.templates = L().templateOptions(rows, !!o.isAdmin);
      } catch (e) { view.draft.templates = []; }
    }
    if (!view.letters.length && !view.draft.templates.length) {
      host.hidden = true;
      host.innerHTML = '';
      return { available: true, letters: 0 };
    }
    await loadFieldMaps();

    function loadFieldMaps() {
      return Promise.all(view.letters.map(fieldMapFor));
    }

    // Input types come from each letter's field map version.
    function fieldMapFor(letter) {
      var key = fieldMapKey(letter);
      if (view.fieldMaps[key] !== undefined || typeof o.api.getFieldMap !== 'function' || !letter.template) return null;
      view.fieldMaps[key] = null;
      return o.api.getFieldMap(letter.template.document_id, letter.field_map ? letter.field_map.version : 'latest')
        .then(function (r) { view.fieldMaps[key] = unwrap(r); }, function () { view.fieldMaps[key] = null; });
    }

    function pickValue(selector) {
      var el = host.querySelector(selector);
      return el ? String(el.value || el.getAttribute('value') || '') : '';
    }

    async function draftLetter(retried) {
      var d = view.draft;
      d.template = pickValue('[data-el-draft-template]');
      var picked = {};
      var unanswered = '';
      Object.keys(d.choices).forEach(function (field) {
        d.choices[field].value = pickValue('[data-el-draft-choice="' + field + '"]');
        picked[field] = { path: d.choices[field].path, value: d.choices[field].value };
        if (!picked[field].value && !unanswered) unanswered = d.choices[field].ask;
      });
      d.notice = ''; d.error = '';
      if (!d.template) { d.error = 'Choose a template first.'; draw(); return; }
      if (unanswered) { d.error = unanswered; draw(); return; }
      d.busy = true;
      draw();
      try {
        var result = unwrap(await o.api.createEngagementLetter(o.matterId, L().draftRequest(d.template, picked)));
        var fresh = unwrap(await o.api.getEngagementLetters(o.matterId, { quietStatuses: [404] }));
        if (fresh && Array.isArray(fresh.letters)) view.letters = fresh.letters;
        else {
          var made = result && result.letter ? result.letter : result;
          if (made && made.id && !view.letters.some(function (l) { return l.id === made.id; })) view.letters = view.letters.concat([made]);
        }
        await loadFieldMaps();
        d.choices = {};
        d.notice = L().draftResultText(result);
      } catch (error) {
        // A choice that is no longer on the matter: drop every answer and ask
        // again from the first question (one automatic resend).
        if (L().codeOf(error) === 'CHOICE_NOT_FOUND' && !retried) {
          d.choices = {};
          d.busy = false;
          await draftLetter(true);
          if (view.draft.error) view.draft.error = 'Something you chose is no longer on this matter. ' + view.draft.error;
          draw();
          return;
        }
        var choice = L().choiceFor(error);
        // Earlier answers stay; this question is added after them.
        if (choice) d.choices[choice.key] = { path: choice.path, noun: choice.noun, ask: choice.ask, options: choice.options, value: '' };
        d.error = choice ? choice.ask : L().errorText(error);
      }
      d.busy = false;
      draw();
    }

    function draw() {
      host.innerHTML = sectionHtml(view);
      host.hidden = false;
    }

    function replaceLetter(next) {
      if (!next || !next.id) return;
      view.letters = view.letters.map(function (l) { return l.id === next.id ? next : l; });
    }

    async function save(letterId) {
      var letter = view.letters.filter(function (l) { return l.id === letterId; })[0];
      if (!letter) return;
      var body = L().valuesPayload(readValues(host, letterId, letter));
      view.states[letterId] = { notice: 'Saving...' };
      draw();
      try {
        var result = unwrap(await o.api.saveEngagementLetterValues(o.matterId, letterId, body));
        replaceLetter(result && result.letter);
        view.states[letterId] = { notice: 'Saved. The draft has a new version.' };
      } catch (error) {
        view.states[letterId] = { error: L().errorText(error) };
      }
      draw();
    }

    async function linkSigned(letterId) {
      var picker = host.querySelector('[data-el-signed-pick="' + letterId + '"]');
      var documentId = picker ? picker.value : '';
      if (!documentId) {
        view.states[letterId] = { error: 'Choose the signed copy first.' };
        draw();
        return;
      }
      try {
        var result = unwrap(await o.api.linkSignedEngagementLetter(o.matterId, letterId, documentId));
        replaceLetter(result && result.letter);
        // The server sets the signed copy's document type
        // (signed_document_typed) and starts the fee review (fee_review).
        view.states[letterId] = { notice: result && result.fee_review ? 'Linked. Check the fees it found, then confirm them.' : 'Linked.' };
        draw();
        if (typeof o.onOpenDocument === 'function') o.onOpenDocument(documentId, { insights: true });
      } catch (error) {
        view.states[letterId] = { error: L().errorText(error) };
        draw();
      }
    }

    if (!host._elBound) {
      host._elBound = true;
      host.addEventListener('click', function (event) {
        var target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        var open = target.closest('[data-el-open]');
        if (open && typeof o.onOpenDocument === 'function') {
          o.onOpenDocument(open.getAttribute('data-el-open'), { insights: open.getAttribute('data-el-insights') === '1' });
          return;
        }
        var saveBtn = target.closest('[data-el-save]');
        if (saveBtn) { save(saveBtn.getAttribute('data-el-save')); return; }
        var linkBtn = target.closest('[data-el-link]');
        if (linkBtn) { linkSigned(linkBtn.getAttribute('data-el-link')); return; }
        var suggestBtn = target.closest('[data-el-suggest]');
        if (suggestBtn && typeof o.onSuggest === 'function') {
          o.onSuggest(suggestBtn.getAttribute('data-el-suggest'), { letterId: suggestBtn.getAttribute('data-el-suggest-letter') });
          return;
        }
        var draftBtn = target.closest('[data-el-draft]');
        if (draftBtn && !view.draft.busy) draftLetter(false);
      });
    }
    draw();
    return { available: true, letters: view.letters.length };
  }

  global.LanaEngagementLettersSection = { mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
