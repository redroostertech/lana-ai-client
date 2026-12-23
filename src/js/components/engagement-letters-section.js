/**
 * The matter's "Engagement letter" section (on the Documents tab): each
 * letter's status, template and version, the draft (opens the File
 * Viewer), the missing values form (saved with PUT; person values win and
 * the draft gets a new version), instructions for a person, and "Link
 * signed copy", which then opens that document with its Insights panel.
 * "Send to client" (js/components/client-share.js) sends the draft to the
 * client for comments and signature (POST .../engagement-letters/:id/send);
 * a sent letter shows the share's status and opens its panel. "Link signed
 * copy" stays for letters signed outside LANA.
 * "Draft letter" picks one of the firm's Word templates and drafts it for
 * this matter (POST; a repeat returns the existing letter). When the matter
 * has several linked records of a kind (deals, fee records, people in a
 * role), the server lists them and the person picks; LANA never picks.
 *
 * Hidden when the matter has no letters and the firm has no Word templates. The server enforces who may change what (matter write); a
 * refusal shows in plain words. Words and request bodies come from
 * js/shared/engagement-letters.js (window.LanaEngagementLetters).
 *
 *   LanaEngagementLettersSection.mount(host, { api, matterId, documents, contacts, isAdmin,
 *     onSuggest(action), onOpenDocument(documentId, { insights, review }) }) -> Promise<{ available, letters }>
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
      + (field.required ? ' required' : '')
      + (field.current !== undefined ? ' value="' + esc(field.current) + '" data-el-original="' + esc(field.current) + '"' : '') + '></lex-input>'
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

  // A fold (details) that remembers being open across redraws.
  function fold(view, id, summary, body, forceOpen) {
    var open = forceOpen || !!view.open[id];
    return '<details class="el-fold" data-el-fold="' + esc(id) + '"' + (open ? ' open' : '') + '>'
      + '<summary class="el-fold__summary">' + summary + '</summary><div class="el-fold__body">' + body + '</div></details>';
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function suggestionHtml(h, model, view, primary) {
    var button = h.action && typeof view.onSuggest === 'function'
      ? '<lex-btn variant="' + (primary ? 'primary' : 'secondary') + '" size="sm" data-el-suggest="' + esc(h.action) + '" data-el-suggest-letter="' + esc(model.id) + '"'
        + (h.role ? ' data-el-suggest-role="' + esc(h.role) + '"' : '') + '>' + esc(SUGGEST_BUTTON[h.action] || 'Open') + '</lex-btn>'
      : '';
    return '<div class="el-step' + (primary ? ' el-step--next' : '') + '"><div class="el-step__text">'
      + (primary ? '<span class="el-step__eyebrow">Next step</span>' : '')
      + '<span class="el-step__title">' + esc(h.text) + '</span>'
      + '<span class="el-step__fields">Fills ' + esc(h.fields.join(', ')) + '</span></div>' + button + '</div>';
  }

  // Calm by default: status, one progress line and the single next step.
  // Everything else (other ways to fill, the form, notes for the attorney,
  // linking the signed copy) is folded until someone opens it.
  // A filled draft can still be corrected (a misspelt name, a new fee): each
  // value shows as it is now, and only the ones a person changes are sent.
  function changeFormHtml(model, raw, fieldMap, view, state) {
    if (!model.editable || !fieldMap || !Array.isArray(fieldMap.fields)) return '';
    var values = (raw && raw.values) || {};
    var fields = fieldMap.fields.filter(function (f) { return f && f.key && f.kind !== 'instruction'; }).map(function (f) {
      var type = L().letterModel({ missing_fields: [{ key: f.key }] }, fieldMap).missing[0].type;
      var held = values[f.key] && values[f.key].value;
      var now = L().typedValue(type, held);
      return { key: f.key, label: f.label || L().humanize(f.key), type: type, current: now === null ? '' : String(now) };
    });
    if (!fields.length) return '';
    return fold(view, model.id + ':change', 'Change a value',
      '<div class="el-fields">' + fields.map(function (f) { return fieldHtml(model.id, f); }).join('') + '</div>'
      + '<lex-btn variant="primary" size="sm" data-el-save="' + esc(model.id) + '">Save values</lex-btn>', !!state.error);
  }

  function letterHtml(model, view) {
    var state = view.states[model.id] || {};
    var raw = view.raw[model.id];
    var fieldMap = view.fieldMaps[fieldMapKey(raw)];
    var openDoc = model.signed
      ? '<button type="button" class="el-doc-link" data-el-open="' + esc(model.signed.documentId) + '" data-el-insights="1">Open signed copy</button>'
      : (model.draft ? '<button type="button" class="el-doc-link" data-el-open="' + esc(model.draft.documentId) + '">Open draft</button>' : '');
    var head = '<header class="el-letter__head">'
      + '<span class="el-status el-status--' + esc(model.status) + '">' + esc(model.statusLabel) + '</span>'
      + '<span class="el-letter__template" title="' + esc(model.templateName + (model.templateVersion ? ' · ' + model.templateVersion : '')) + '">' + esc(model.templateName.replace(/\.docx$/i, '')) + '</span>'
      + openDoc + '</header>';

    var message = state.error
      ? '<p class="el-message el-message--error" role="alert">' + esc(state.error) + '</p>'
      : (state.notice ? '<p class="el-message" role="status">' + esc(state.notice) + '</p>' : '');

    if (model.signed || model.status === 'signed') {
      var when = model.signed && model.signed.signedOn ? 'Signed ' + model.signed.signedOn + '.' : 'Signed.';
      return '<article class="el-letter" data-el-letter-id="' + esc(model.id) + '">' + head
        + '<p class="el-progress__text">' + esc(when) + ' The fees on it are in Fees and payments.</p>' + message + '</article>';
    }

    var missing = model.editable ? model.missing.length : 0;
    var total = fieldMap && Array.isArray(fieldMap.fields)
      ? fieldMap.fields.filter(function (f) { return f && f.kind !== 'instruction'; }).length : 0;
    if (total && missing > total) total = missing;
    var filled = total ? Math.max(0, total - missing) : 0;
    var progress = missing
      ? '<div class="el-progress"><p class="el-progress__text">' + esc(plural(missing, 'value', 'values')) + ' still missing'
        + (total ? ' <span class="el-muted">· ' + filled + ' of ' + total + ' filled</span>' : '') + '</p>'
        + (total ? '<div class="el-progress__bar" role="presentation"><span style="width:' + Math.round(100 * filled / total) + '%"></span></div>' : '') + '</div>'
      : '<p class="el-progress__text">All values are filled. Send it to the client to read and sign.</p>';

    // Next step: the one that fills the most, preferring one with a button.
    var hints = (model.editable ? L().fillSuggestions(raw, fieldMap) : []).map(function (h, i) { return { h: h, i: i }; })
      .sort(function (a, b) {
        var act = (b.h.action && view.onSuggest ? 1 : 0) - (a.h.action && view.onSuggest ? 1 : 0);
        return act || (b.h.fields.length - a.h.fields.length) || (a.i - b.i);
      }).map(function (x) { return x.h; });
    var next = hints.length ? suggestionHtml(hints[0], model, view, true) : '';
    var more = hints.length > 1
      ? fold(view, model.id + ':more', esc(plural(hints.length - 1, 'more way', 'more ways')) + ' to fill it',
        hints.slice(1).map(function (h) { return suggestionHtml(h, model, view, false); }).join(''))
      : '';
    var form = missing
      ? fold(view, model.id + ':form', 'Fill in by hand <span class="el-muted">' + missing + '</span>',
        '<div class="el-fields">' + model.missing.map(function (f) { return fieldHtml(model.id, f); }).join('') + '</div>'
        + '<lex-btn variant="primary" size="sm" data-el-save="' + esc(model.id) + '">Save values</lex-btn>', !hints.length || !!state.error)
      : changeFormHtml(model, raw, fieldMap, view, state);
    var notes = model.instructions.length
      ? fold(view, model.id + ':notes', esc(plural(model.instructions.length, 'note', 'notes')) + ' for the attorney',
        '<ul class="el-instructions">' + model.instructions.map(function (i) { return '<li>' + esc(i.text) + '</li>'; }).join('') + '</ul>')
      : '';
    var link = fold(view, model.id + ':link', 'Signed outside LANA? Link the signed copy', signedPickerHtml(model, view.documents), false);
    return '<article class="el-letter" data-el-letter-id="' + esc(model.id) + '">'
      + head + (model.status === 'sent' ? '' : progress) + message + shareHtml(model, view, !missing) + next
      + '<div class="el-folds">' + more + form + notes + link + '</div>'
      + '</article>';
  }

  // "Send to client" for a draft; the share's status for a sent letter.
  function shareHtml(model, view, ready) {
    if (!model.draft || !global.LanaClientShareUI) return '';
    var share = view.shares[model.id];
    if (model.status === 'sent' || (share && share.id)) {
      var badge = share && share.id
        ? '<span class="cs-badge cs-badge--' + esc(share.tone) + '">' + esc(share.statusLabel) + '</span>'
        : (share === false ? '' : '<span class="el-muted">Checking...</span>');
      return '<div class="el-share"><span class="el-share__text">Sent to the client. ' + badge + '</span>'
        + (share && share.id ? '<lex-btn variant="secondary" size="sm" data-el-share-open="' + esc(model.id) + '">See replies and status</lex-btn>' : '')
        + '</div>';
    }
    if (!ready) {
      // A client never gets a letter with blanks: Chef refuses it with the same words.
      var names = model.missing.map(function (f) { return f.label; }).join(', ');
      return '<div class="el-share el-share--blocked">'
        + '<lex-btn variant="secondary" size="sm" leading-icon="send" disabled data-el-send="' + esc(model.id) + '">Send to client</lex-btn>'
        + '<p class="el-share__blocked" data-el-send-blocked>Fill the missing values before sending: ' + esc(names) + '.</p>'
        + '<button type="button" class="el-doc-link" data-el-fill-missing="' + esc(model.id) + '">Fill missing values</button></div>';
    }
    return '<div class="el-share">'
      + '<lex-btn variant="primary" size="sm" leading-icon="send" data-el-send="' + esc(model.id) + '">Send to client</lex-btn></div>';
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
    var body = '<div class="el-link">'
      + '<lex-select size="sm" label="Template" placeholder="Choose a letter template" searchable data-el-draft-template options="' + esc(JSON.stringify(d.templates)) + '"'
      + (d.template ? ' value="' + esc(d.template) + '"' : '') + '></lex-select>'
      + pickers
      + '<lex-btn variant="' + (view.letters.length ? 'secondary' : 'primary') + '" size="sm" data-el-draft' + (d.busy ? ' disabled loading' : '') + '>Draft letter</lex-btn>'
      + '</div>' + message;
    if (!view.letters.length) {
      return '<div class="el-draft"><p class="el-progress__text">No engagement letter yet. Choose a template to draft one.</p>' + body + '</div>';
    }
    return '<div class="el-draft">' + fold(view, 'draft:new', 'Draft another letter', body, !!(d.error || Object.keys(d.choices).length)) + '</div>';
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
    return fields.filter(function (input) {
      // A shown value nobody changed stays as LANA fills it (not pinned as a person's).
      var original = input.getAttribute('data-el-original');
      return original === null || (input.value !== undefined && String(input.value) !== original);
    }).map(function (input) {
      var key = input.getAttribute('data-el-value');
      var known = model.missing.filter(function (f) { return f.key === key; })[0];
      return { key: key, type: input.getAttribute('data-el-type') || (known ? known.type : 'text'), value: input.value };
    });
  }

  async function mount(host, opts) {
    var o = opts || {};
    if (!host || !o.api || typeof o.api.getEngagementLetters !== 'function' || !L()) return { available: false, letters: 0 };
    host._elOpen = host._elOpen || {};
    var view = { letters: [], fieldMaps: {}, states: {}, shares: {}, documents: o.documents || [], raw: {}, onSuggest: o.onSuggest, open: host._elOpen,
      draft: { templates: [], choices: {}, template: '', busy: false, error: '', notice: '' } };
    var data;
    try {
      data = unwrap(await o.api.getEngagementLetters(o.matterId, { quietStatuses: [404] }));
    } catch (error) {
      host.hidden = true;
      host.innerHTML = '';
      if (global.console) global.console.warn('[EngagementLetters] Could not load the letters:', error && error.message);
      return { available: true, letters: 0 };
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
      loadShares();
    }

    // The newest share on each sent letter's draft (GET /documents/:id/client-shares).
    function loadShares() {
      if (typeof o.api.getClientShares !== 'function' || !global.LanaClientShare) return;
      var pending = view.letters.filter(function (l) {
        return l.status === 'sent' && l.draft && l.draft.document_id && view.shares[l.id] === undefined;
      });
      if (!pending.length) return;
      pending.forEach(function (l) { view.shares[l.id] = null; });
      Promise.all(pending.map(function (l) {
        return o.api.getClientShares(l.draft.document_id, { quietStatuses: [404] })
          .then(function (r) { view.shares[l.id] = global.LanaClientShare.latestShare(r) || false; }, function () { view.shares[l.id] = false; });
      })).then(draw);
    }

    function letterById(letterId) {
      return view.letters.filter(function (l) { return l.id === letterId; })[0] || null;
    }

    async function reloadLetters() {
      try {
        var fresh = unwrap(await o.api.getEngagementLetters(o.matterId, { quietStatuses: [404] }));
        if (fresh && Array.isArray(fresh.letters)) view.letters = fresh.letters;
      } catch (e) { /* keep what is shown */ }
    }

    function openDocumentFor(documentId, how) {
      if (typeof o.onOpenDocument === 'function') o.onOpenDocument(documentId, how || {});
    }

    function sendToClient(letterId) {
      var letter = letterById(letterId);
      if (!letter || !letter.draft) return;
      var model = L().letterModel(letter, null);
      global.LanaClientShareUI.openSendDialog({
        api: o.api,
        documentId: letter.draft.document_id,
        // What the client sees: Chef sends a letter under its template's name.
        documentTitle: model.templateName,
        contacts: o.contacts,
        send: function (body, sendOpts) { return o.api.sendEngagementLetter(o.matterId, letterId, body, sendOpts); },
        onSent: async function (result) {
          var share = global.LanaClientShare.shareOf(result);
          view.shares[letterId] = share && share.id ? global.LanaClientShare.shareSummary(share) : undefined;
          await reloadLetters();
          draw();
        }
      });
    }

    function openShare(letterId) {
      var share = view.shares[letterId];
      if (!share || !share.id) return;
      global.LanaClientShareUI.openPanel({
        api: o.api,
        shareId: share.id,
        onOpenDocument: openDocumentFor,
        onChanged: function (vm) {
          view.shares[letterId] = vm ? { id: vm.id, status: vm.status, statusLabel: vm.statusLabel, tone: vm.tone, open: vm.open } : share;
          reloadLetters().then(draw);
        }
      });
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
      host.addEventListener('toggle', function (event) {
        var f = event.target;
        if (!f || !f.getAttribute || !f.getAttribute('data-el-fold')) return;
        var id = f.getAttribute('data-el-fold');
        host._elOpen[id] = f.open;
        if (/:link$/.test(id)) host._elOpen[id + ':closed'] = !f.open;
      }, true);
      host.addEventListener('click', function (event) {
        var target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        var open = target.closest('[data-el-open]');
        if (open && typeof o.onOpenDocument === 'function') {
          o.onOpenDocument(open.getAttribute('data-el-open'), { insights: open.getAttribute('data-el-insights') === '1' });
          return;
        }
        var fillBtn = target.closest('[data-el-fill-missing]');
        if (fillBtn) {
          var fillId = fillBtn.getAttribute('data-el-fill-missing');
          view.open[fillId + ':form'] = true;
          var foldEl = host.querySelector('[data-el-fold="' + fillId + ':form"]');
          // Open in place: a redraw would drop what was already typed.
          if (foldEl) foldEl.open = true; else draw();
          var boxes = Array.prototype.slice.call(host.querySelectorAll('[data-el-fold="' + fillId + ':form"] [data-el-value]'));
          var empty = boxes.filter(function (b) { return !String(b.value || '').trim(); })[0] || boxes[0];
          var target = empty && (empty.querySelector('input, textarea') || empty);
          if (target && target.focus) target.focus();
          return;
        }
        var sendBtn = target.closest('[data-el-send]');
        if (sendBtn) {
          if (sendBtn.hasAttribute('disabled')) return;
          sendToClient(sendBtn.getAttribute('data-el-send'));
          return;
        }
        var shareBtn = target.closest('[data-el-share-open]');
        if (shareBtn) { openShare(shareBtn.getAttribute('data-el-share-open')); return; }
        var saveBtn = target.closest('[data-el-save]');
        if (saveBtn) { save(saveBtn.getAttribute('data-el-save')); return; }
        var linkBtn = target.closest('[data-el-link]');
        if (linkBtn) { linkSigned(linkBtn.getAttribute('data-el-link')); return; }
        var suggestBtn = target.closest('[data-el-suggest]');
        if (suggestBtn && typeof o.onSuggest === 'function') {
          var detail = { letterId: suggestBtn.getAttribute('data-el-suggest-letter') };
          if (suggestBtn.getAttribute('data-el-suggest-role')) detail.role = suggestBtn.getAttribute('data-el-suggest-role');
          o.onSuggest(suggestBtn.getAttribute('data-el-suggest'), detail);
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
