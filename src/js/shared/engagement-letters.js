/**
 * Engagement letters: pure view models for the letters on a matter, the
 * template field map review, and the letter automation step. The server
 * decides everything (which template, which values, what is missing);
 * this module arranges its answers in plain words for lawyers and builds
 * the request bodies. Every read of the server's fields lives here, so a
 * rename is one change. No DOM, no regex.
 *
 * Loaded as a plain script (window.LanaEngagementLetters) and required by
 * Jest (module.exports).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LanaEngagementLetters = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var DOT = ' · ';

  // api.js errors carry data; the automations app's fetchJson errors carry payload.
  function errorBody(error) {
    var raw = error && (error.data || error.payload);
    var data = raw && typeof raw === 'object' ? raw : {};
    return data.error && typeof data.error === 'object' ? data.error : data;
  }

  function codeOf(error) {
    if (!error) return '';
    return String(error.code || errorBody(error).code || '');
  }


  var ERROR_TEXT = {
    DRAFT_EDITED: 'Someone edited the draft file. Open it to check, then try again.',
    LETTER_SIGNED: "This letter is signed; it can't be changed.",
    DRAFT_MISSING: 'The draft file is missing, so the values could not be saved into it.',
    TEMPLATE_NOT_DOCX: 'Letters can only be drafted from a Word (.docx) template.',
    CHOICE_NOT_FOUND: 'Something you chose is no longer on this matter. Choose again.',
    NO_FIELD_MAP: "This template isn't set up yet. An admin can set it up from the file's menu: Set up as engagement letter.",
    DEAL_REF_REQUIRED: 'This matter has more than one deal. Choose the deal this letter is for.',
    LIMIT_UNEXPECTED_FILE: "The file couldn't be uploaded. Try again; if it keeps happening, tell support.",
  };

  /** An error in plain words. */
  function errorText(error) {
    var code = codeOf(error);
    if (code === 'FIELD_MAP_VERSION_CONFLICT') {
      var d = errorBody(error).details || {};
      return 'Someone saved version ' + d.latest_version + ' while you were editing version ' + d.base_version
        + '. Load the latest version, then make your changes again.';
    }
    if (code === 'TEMPLATE_TAGS_UNREADABLE') {
      var tags = tagList(errorBody(error).details);
      return "LANA couldn't read some {{ }} tags in this template" + (tags ? ': ' + tags : '')
        + '. Fix them in Word (each tag needs matching {{ and }} and no line breaks inside), then upload the template again.';
    }
    if (ERROR_TEXT[code]) return ERROR_TEXT[code];
    if (error && error.status === 413) return 'This file is too large to upload.';
    var message = errorBody(error).message || (error && error.message) || '';
    if (error && error.status === 403 && !errorBody(error).message) return "You don't have access to change this matter.";
    return message ? String(message) : 'Something went wrong. Try again.';
  }

  function tagList(details) {
    var tags = details && Array.isArray(details.tags) ? details.tags : [];
    return tags.map(function (t) { return String(t && typeof t === 'object' ? (t.raw || t.tag || t.name || '') : t); })
      .filter(Boolean).slice(0, 8).join(', ');
  }

  // ── Drafting a letter (POST /matters/:id/engagement-letters) ──

  /**
   * Word templates (is_template rows) as picker options, newest first as sent.
   * Only set-up templates (has_field_map) are offered, except to admins, who
   * see the rest marked "Needs setup". A row without the flag counts as set up.
   */
  function templateOptions(files, isAdmin) {
    var seen = {};
    return (files || []).filter(function (f) {
      var id = f && (f.id || f.document_id);
      var name = f && (f.filename || f.original_filename || f.name || f.title || '');
      if (!id || !f.is_template || seen[id] || !/\.docx$/i.test(String(name))) return false;
      if (f.has_field_map === false && !isAdmin) return false;
      seen[id] = true;
      return true;
    }).map(function (f) {
      // The name it was uploaded with (the stored filename writes spaces as _).
      var label = f.original_filename || f.filename || f.name || f.title;
      return { value: String(f.id || f.document_id), label: f.has_field_map === false ? label + DOT + 'Needs setup' : label };
    });
  }

  // LANA never picks silently between linked records (deals, fee records,
  // people in a role...): the server answers 409 with a list and the person
  // chooses. Each code names its list and the request field the choice
  // goes back in. New cases are added here.
  function money(value) {
    return value !== undefined && value !== null && value !== '' && !isNaN(Number(value)) ? '$' + Number(value).toLocaleString('en-US') : '';
  }

  function joinLabel(parts, fallback) {
    var text = parts.filter(Boolean).join(DOT);
    return text || fallback;
  }

  // Each spec: the details list, where the answer goes in the request body
  // (path), the picker's noun and question, the row's answer (ref) and label.
  // Questions stack, so every earlier answer is resent.
  var CHOICES = {
    DEAL_REF_REQUIRED: {
      list: 'deals', path: function () { return ['deal_ref']; },
      noun: function () { return 'Deal'; }, ask: function () { return 'Choose the deal this letter is for.'; },
      ref: function (d) { return d.external_id ? { connector_id: d.connector_id, entity_type: d.entity_type, external_id: d.external_id } : null; },
      label: function (d, i) { return joinLabel([d.name || d.title || d.label || d.display_name || 'Deal ' + (i + 1), d.stage_name || d.stage, money(d.amount)]); }
    },
    CLIENT_CONTACT_REQUIRED: {
      list: 'contacts', path: function () { return ['choices', 'client_contact_id']; },
      noun: function () { return 'Client'; }, ask: function () { return 'Choose the client this letter is for.'; },
      ref: function (c) { return c.contact_id || null; },
      label: function (c, i) { return joinLabel([c.display_name, c.role ? humanize(c.role) : ''], 'Contact ' + (i + 1)); }
    },
    PARTICIPANT_REQUIRED: {
      list: 'contacts', path: function (d) { return d.role ? ['choices', 'participants', String(d.role)] : null; },
      noun: function (d) { return humanize(d.role) || 'Person'; },
      ask: function (d) { return 'Which ' + (humanize(d.role).toLowerCase() || 'person') + '? Choose who this letter names.'; },
      ref: function (c) { return c.contact_id || null; },
      label: function (c, i) { return c.display_name || 'Person ' + (i + 1); }
    },
    FEE_RECORD_REQUIRED: {
      list: 'records', path: function () { return ['choices', 'fee_record_id']; },
      noun: function () { return 'Fee record'; }, ask: function () { return 'This matter has more than one fee record. Choose the one for this letter.'; },
      ref: function (r) { return r.record_id || null; },
      label: function (r, i) { return joinLabel([r.label || r.plan_type, money(r.total_fee), r.created_at ? 'Added ' + dayText(r.created_at) : ''], 'Fee record ' + (i + 1)); }
    },
    PAYMENT_RECORD_REQUIRED: {
      list: 'records', path: function (d) { return d.step !== undefined && d.step !== null ? ['choices', 'payment_record_ids', String(d.step)] : null; },
      noun: function (d) { return 'Payment step ' + d.step; },
      ask: function (d) { return 'Payment step ' + d.step + ' has more than one record. Choose the one for this letter.'; },
      ref: function (r) { return r.record_id || null; },
      label: function (r, i) { return joinLabel([r.label || r.step_name, money(r.amount), r.due_date ? 'Due ' + dayText(r.due_date) : ''], 'Payment ' + (i + 1)); }
    },
  };

  /** The choice a 409 asks for: { code, key, path, noun, ask, options }, or null. */
  function choiceFor(error) {
    var code = codeOf(error);
    var spec = CHOICES[code];
    if (!spec) return null;
    var details = errorBody(error).details || {};
    var path = spec.path(details);
    if (!path) return null;
    var rows = details[spec.list];
    var options = (Array.isArray(rows) ? rows : []).map(function (row, i) {
      var ref = row ? spec.ref(row) : null;
      return ref ? { value: JSON.stringify(ref), label: spec.label(row, i) } : null;
    }).filter(Boolean);
    return { code: code, key: path.join('.'), field: path.join('.'), path: path, noun: spec.noun(details), ask: spec.ask(details), options: options };
  }

  /** Back-compat: the deals a 409 DEAL_REF_REQUIRED lists, as picker options. */
  function dealOptions(error) {
    var choice = choiceFor(error);
    return choice && choice.code === 'DEAL_REF_REQUIRED' ? choice.options : [];
  }

  /**
   * picked: { '<key>': { path: [...], value: '<option value>' } } from the
   * record pickers (a bare string is a deal_ref value). Each answer is set at
   * its path, e.g. choices.participants.spouse.
   */
  function draftRequest(templateId, picked) {
    var body = { template_document_id: templateId };
    var answers = typeof picked === 'string' ? { deal_ref: { path: ['deal_ref'], value: picked } } : (picked || {});
    Object.keys(answers).forEach(function (key) {
      var a = answers[key];
      if (typeof a === 'string') a = { path: key.split('.'), value: a };
      if (!a || !a.value || !Array.isArray(a.path) || !a.path.length) return;
      var value;
      try { value = JSON.parse(a.value); } catch (e) { return; }
      var node = body;
      for (var i = 0; i < a.path.length - 1; i += 1) {
        if (!node[a.path[i]] || typeof node[a.path[i]] !== 'object') node[a.path[i]] = {};
        node = node[a.path[i]];
      }
      node[a.path[a.path.length - 1]] = value;
    });
    return body;
  }

  /** What happened, in plain words, after a draft request. */
  // POST answers { data: { letter: { ..., created, missing_count } } }.
  function draftResultText(data) {
    var d = data && data.letter ? data.letter : (data || {});
    var missing = Number(d.missing_count) || 0;
    if (d.created === false && (d.status === 'signed' || d.status === 'signed_uploaded')) {
      return 'This matter already has a signed letter from this template. It is shown above; a matter has one letter per template.';
    }
    if (d.created === false && d.status === 'sent') return 'This letter is already out with the client. It is shown above.';
    var head = d.created === false ? 'This letter was already drafted.' : 'Letter drafted.';
    return missing > 0 ? head + ' ' + missing + (missing === 1 ? ' field needs' : ' fields need') + ' filling.' : head;
  }

  /** Mark-as-template success that can't use some tags for contact fill. */
  function contactFillNotice(data) {
    var fill = data && data.contact_fill;
    // Only a 'warning' is worth interrupting for; an 'info' note (the letter
    // can still read every tag) stays quiet.
    if (!fill || fill.readable !== false || fill.level !== 'warning') return '';
    var tags = tagList({ tags: fill.unreadable_tags });
    return String(fill.message || 'The template was saved, but contact fill cannot use some of its tags.') + (tags && String(fill.message || '').indexOf(tags) === -1 ? ' (' + tags + ')' : '');
  }

  // A plain date reads as written; a timestamp reads as the viewer's local day.
  // The app's date formats (LanaTime, js/time-utils.js); under Node it is required.
  function lanaTime() {
    var g = typeof window !== 'undefined' ? window : globalThis;
    if (!g.LanaTime && typeof require === 'function') require('../time-utils.js');
    return g.LanaTime;
  }

  // A plain date reads as written; a timestamp reads as the person's day.
  function dayText(value) {
    return lanaTime().formatDay(String(value || '')) || String(value || '');
  }


  function humanize(key) {
    var words = String(key || '').split('_').join(' ').split('.').join(' ').trim().toLowerCase();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
  }

  // ── Letters on a matter ─────────────────────────────────────────
  var STATUS_LABELS = { draft: 'Draft', sent: 'Sent to client', signed_uploaded: 'Signed copy uploaded', signed: 'Signed' };
  var SEVERAL = 'More than one on this matter: fill it by hand';
  var REASON_NOTES = { no_fee_records: 'No fee records yet', several_client_contacts: SEVERAL, several_participants: SEVERAL,
    several_fee_records: SEVERAL, several_payment_records: SEVERAL };
  var FIELD_TYPES = { text: true, currency: true, number: true, date: true };

  // ── What to add so missing fields fill (generated per letter) ──
  // Each missing field's field-map target says where its value comes from;
  // one suggestion per source, listing the fields it would fill. Fields the
  // server couldn't choose for (several_*) and person-typed fields are left
  // to the form below.
  function targetsOf(fieldMap) {
    var out = {};
    (fieldMap && Array.isArray(fieldMap.fields) ? fieldMap.fields : []).forEach(function (f) {
      if (f && f.key && f.target && f.target.namespace) out[f.key] = f.target;
    });
    return out;
  }

  function suggestionFor(target) {
    var ns = target.namespace;
    var path = String(target.path || '');
    if (ns === 'participant') {
      var role = path.split('.')[0];
      if (!role || role === 'client') return { id: 'contact:client', action: 'add_contact', role: 'client', text: 'Add the client as a contact on this matter' };
      return { id: 'contact:' + role, action: 'add_contact', role: role, text: 'Add the ' + words(role) + ' as a contact on this matter' };
    }
    if (ns === 'contact') return { id: 'contact:client', action: 'add_contact', role: 'client', text: 'Add the client as a contact on this matter' };
    if (ns === 'fee') return { id: 'fee', action: 'show_fees', text: 'Add the fee: link the signed letter or record the fee in Fees and payments' };
    if (ns === 'payment') return { id: 'payment', action: 'create_steps', text: 'Create payment steps for this matter' };
    if (ns === 'deal') return { id: 'deal', action: '', text: 'Link the won deal to this matter' };
    if (ns === 'matter' && path === 'assigned_user_name') return { id: 'matter:assignee', action: 'assign_matter', text: 'Assign this matter to someone' };
    if (ns === 'matter' && path.indexOf('field.') === 0) return { id: 'matter:fields', action: 'edit_matter', text: "Fill in the matter's custom fields" };
    if (ns === 'matter') return { id: 'matter', action: 'edit_matter', text: "Fill in the matter's details" };
    if (ns === 'org') return { id: 'org', action: '', text: "Add your firm's details in Settings (an admin can do this)" };
    return null;
  }

  /** [{ id, action, role?, text, fields: [labels] }] for one letter's missing fields (role: the contact role add_contact links). */
  function fillSuggestions(letter, fieldMap) {
    var l = letter || {};
    var values = l.values || {};
    var targets = targetsOf(fieldMap);
    var byId = {};
    var order = [];
    (Array.isArray(l.missing_fields) ? l.missing_fields : []).forEach(function (f) {
      var held = values[f.key] || {};
      if (/^several_/.test(String(held.reason || ''))) return;
      var target = targets[f.key] || held.target || null;
      var hint = target ? suggestionFor(target) : null;
      if (!hint) return;
      if (!byId[hint.id]) {
        byId[hint.id] = hint.role ? { id: hint.id, action: hint.action, role: hint.role, text: hint.text, fields: [] } : { id: hint.id, action: hint.action, text: hint.text, fields: [] };
        order.push(hint.id);
      }
      byId[hint.id].fields.push(f.label || humanize(f.key));
    });
    return order.map(function (id) { return byId[id]; });
  }

  function typesOf(fieldMap) {
    var out = {};
    (fieldMap && Array.isArray(fieldMap.fields) ? fieldMap.fields : []).forEach(function (f) {
      if (f && f.key) out[f.key] = FIELD_TYPES[f.type] ? f.type : 'text';
    });
    return out;
  }

  /** A letter for the matter section; fieldMap (optional) gives input types. */
  function letterModel(letter, fieldMap) {
    var l = letter || {};
    var types = typesOf(fieldMap);
    var values = l.values && typeof l.values === 'object' ? l.values : {};
    var template = l.template || {};
    var draft = l.draft || null;
    return {
      id: l.id,
      status: l.status,
      statusLabel: STATUS_LABELS[l.status] || humanize(l.status),
      // In words: the stored file name writes each space as _.
      templateName: String(template.filename || 'Engagement letter').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim(),
      templateVersion: template.release_number ? 'Version ' + template.release_number : '',
      templateDocumentId: template.document_id || '',
      fieldMapVersion: l.field_map ? l.field_map.version : null,
      draft: draft ? { documentId: draft.document_id, filename: draft.filename || 'Draft letter', versionText: draft.version_number ? 'Version ' + draft.version_number : '' } : null,
      editable: l.status === 'draft',
      missing: (Array.isArray(l.missing_fields) ? l.missing_fields : []).map(function (f) {
        var held = values[f.key] || {};
        return { key: f.key, label: f.label || humanize(f.key), required: f.required === true, type: types[f.key] || 'text', note: REASON_NOTES[held.reason] || '' };
      }),
      instructions: (Array.isArray(l.instructions) ? l.instructions : []).map(function (i) {
        return { key: i.key, text: 'For a person to do: [' + String(i.text || i.key) + ']', occurrences: i.occurrences || 0 };
      }),
      signed: l.signed && l.signed.document_id ? { documentId: l.signed.document_id, filename: l.signed.filename || 'Signed letter', signedOn: l.signed.signed_on ? dayText(l.signed.signed_on) : '' } : null,
    };
  }

  function typedValue(type, raw) {
    var text = String(raw === null || raw === undefined ? '' : raw).trim();
    if (!text) return null;
    if (type === 'currency' || type === 'number') {
      var plain = text.split(',').join('').split('$').join('').split(' ').join('');
      return plain !== '' && isFinite(Number(plain)) ? Number(plain) : null;
    }
    if (type === 'date') return text.slice(0, 10);
    return text;
  }

  /** PUT .../values body from the form: [{ key, type, value }]. */
  function valuesPayload(fields) {
    var values = {};
    (fields || []).forEach(function (f) { if (f && f.key) values[f.key] = typedValue(f.type, f.value); });
    return { values: values };
  }

  // ── Targets ───────────────────────────────────────────────────
  var NAMESPACE_LABELS = { deal: 'Deal', contact: 'Contact', participant: 'Participant', fee: 'Fee', payment: 'Payment step', matter: 'Matter', org: 'Firm', date: 'Date' };
  // Payment steps are numbered in schedule order (1 = first, often the
  // deposit), so a firm's schedule can have any number of steps.
  var PAYMENT_STEPS = ['1', '2', '3', '4', '5', '6'];
  var PAYMENT_PARTS = { amount: 'amount', due_date: 'due date', step_name: 'name' };
  var DATE_LABELS = { today: "Today's date", today_long: "Today's date (long)", year: 'This year', month: 'This month', day: "Today's day" };
  var TARGETS = {
    // Any field the deal's connector produces; these are the common ones
    // (a field a connector doesn't send reads as missing on the letter).
    deal: ['amount', 'status', 'stage_name', 'client_name', 'name'],
    contact: ['full_name', 'first_name', 'last_name', 'display_name', 'email', 'phone_mobile', 'phone_work', 'phone_home', 'phone_fax',
      'company_name', 'title', 'address_full', 'address_street', 'address_city', 'address_state', 'address_zip', 'address_country',
      'role', 'participant_type'],
    participant: ['client.full_name', 'spouse.full_name'],
    fee: ['total_fee', 'co_counsel_fee', 'maintenance_fee', 'initial_maintenance_year', 'plan_type'],
    payment: [],
    matter: ['name', 'matter_number', 'status', 'client_name', 'created_at', 'description', 'assigned_user_name'],
    org: ['name', 'signer_name', 'signer_title', 'address', 'city', 'state', 'zip', 'phone', 'fax', 'email'],
    date: ['today', 'today_long', 'year', 'month', 'day'],
  };
  PAYMENT_STEPS.forEach(function (step) {
    Object.keys(PAYMENT_PARTS).forEach(function (part) { TARGETS.payment.push(step + '.' + part); });
  });

  function words(text) {
    return String(text || '').split('_').join(' ').trim();
  }

  // Stored names that do not read as words on their own ("address full").
  var PATH_LABELS = {
    'contact.address_full': 'full address', 'contact.address_street': 'street address', 'contact.address_city': 'city',
    'contact.address_state': 'state', 'contact.address_zip': 'ZIP code', 'contact.address_country': 'country',
    'contact.phone_mobile': 'mobile phone', 'contact.phone_work': 'work phone', 'contact.phone_home': 'home phone', 'contact.phone_fax': 'fax',
    'matter.assigned_user_name': 'assigned to (name)', 'matter.created_at': 'date opened',
    'fee.co_counsel_fee': 'co-counsel fee', 'org.zip': 'ZIP code'
  };

  /** "Fee: total fee", "Payment step 1: amount", "Today's date (long)". */
  function targetLabel(target) {
    if (!target || !target.namespace) return 'Not linked';
    var ns = target.namespace;
    var path = String(target.path || '');
    if (ns === 'date') return DATE_LABELS[path] || 'Date: ' + words(path);
    if (ns === 'payment') {
      var dot = path.indexOf('.');
      var step = dot === -1 ? path : path.slice(0, dot);
      var part = dot === -1 ? '' : path.slice(dot + 1);
      return 'Payment step ' + words(step) + (part ? ': ' + (PAYMENT_PARTS[part] || words(part)) : '');
    }
    if (ns === 'participant') {
      var parts = path.split('.');
      return 'Participant: ' + words(parts[0]) + (parts[1] === 'full_name' ? ' (full name)' : parts[1] ? ' ' + words(parts[1]) : '');
    }
    if (PATH_LABELS[ns + '.' + path]) return (NAMESPACE_LABELS[ns] || humanize(ns)) + ': ' + PATH_LABELS[ns + '.' + path];
    if (ns === 'matter' && path.indexOf('field.') === 0) return 'Matter field: ' + words(path.slice(6));
    return (NAMESPACE_LABELS[ns] || humanize(ns)) + ': ' + words(path);
  }

  function targetValue(target) {
    return target && target.namespace ? target.namespace + '.' + (target.path || '') : '';
  }

  function parseTarget(value) {
    var text = String(value || '').trim();
    var dot = text.indexOf('.');
    if (!text || dot <= 0) return null;
    return { namespace: text.slice(0, dot), path: text.slice(dot + 1) };
  }

  /** The target picker: [{ namespace, label, options: [{ value, label }] }]. */
  function targetGroups() {
    return Object.keys(NAMESPACE_LABELS).map(function (ns) {
      return { namespace: ns, label: NAMESPACE_LABELS[ns], options: TARGETS[ns].map(function (path) {
        var target = { namespace: ns, path: path };
        return { value: targetValue(target), label: targetLabel(target) };
      }) };
    });
  }

  // ── Template field map review ─────────────────────────────────
  // A bracketed name with spaces ("[IF MARRIED, ADD SPOUSE SIGNATURE:]") is
  // most likely an instruction for a person.
  function looksLikeInstruction(candidate) {
    return (candidate.raw_names || []).some(function (r) { return r && r.kind === 'bracket' && String(r.raw).indexOf(' ') !== -1; });
  }

  /** Scan result plus the saved map (optional) as editable fields. */
  function reviewModel(scan, saved) {
    var s = scan || {};
    var byKey = {};
    (saved && Array.isArray(saved.fields) ? saved.fields : []).forEach(function (f) { if (f && f.key) byKey[f.key] = f; });
    var misses = {};
    (Array.isArray(s.near_misses) ? s.near_misses : []).forEach(function (m) {
      (misses[m.field_key] = misses[m.field_key] || []).push({ text: m.raw + ' is written like ' + m.field_key, occurrences: m.occurrences || 0, context: m.context || null });
    });
    var fields = (Array.isArray(s.candidates) ? s.candidates : []).map(function (c) {
      var known = byKey[c.key];
      var instruction = known ? known.kind === 'instruction' : looksLikeInstruction(c);
      return {
        key: c.key,
        label: known && known.label ? known.label : humanize(c.key),
        kind: instruction ? 'instruction' : 'field',
        rawNames: (c.raw_names || []).map(function (r) { return r.raw; }),
        type: known && FIELD_TYPES[known.type] ? known.type : 'text',
        target: known && known.target ? { namespace: known.target.namespace, path: known.target.path } : null,
        personFills: known ? known.person_fills === true : instruction,
        required: known ? known.required === true : false,
        occurrences: c.occurrences || 0,
        parts: c.parts || [],
        context: c.context || null,
        nearMisses: misses[c.key] || [],
      };
    });
    return {
      templateDocumentId: s.template_document_id,
      release: s.release || null,
      baseVersion: saved && saved.version ? saved.version : (s.field_map_version || null),
      syntax: s.syntax || {},
      fields: fields,
    };
  }

  function validateReview(review) {
    return (review && review.fields ? review.fields : []).filter(function (f) { return !String(f.label || '').trim(); })
      .map(function (f) { return 'Give ' + f.key + ' a label.'; });
  }

  /** POST .../field-maps body. */
  function fieldMapPayload(review) {
    return {
      base_version: review.baseVersion || null,
      syntax: review.syntax || {},
      fields: review.fields.map(function (f) {
        var instruction = f.kind === 'instruction';
        return {
          key: f.key, label: String(f.label || '').trim(), kind: instruction ? 'instruction' : 'field', raw_names: f.rawNames || [],
          type: instruction ? 'text' : (FIELD_TYPES[f.type] ? f.type : 'text'),
          target: instruction ? null : (f.target || null),
          person_fills: instruction ? true : f.personFills === true,
          required: f.required === true,
        };
      }),
    };
  }

  /** Version list rows: "Version 2 · 12 fields · Jordan Reese · Nov 20, 2026". */
  function versionRows(data) {
    var list = data && Array.isArray(data.versions) ? data.versions : [];
    return list.map(function (v) {
      var who = v.created_by && v.created_by.name ? v.created_by.name : '';
      return { id: v.id, version: v.version, text: ['Version ' + v.version, (v.field_count || 0) + (v.field_count === 1 ? ' field' : ' fields'), who, v.created_at ? dayText(v.created_at) : ''].filter(Boolean).join(DOT) };
    });
  }

  // ── Letter automation (document.draftFromTemplate) ──────────────
  var LETTER_STEP = 'document.draftFromTemplate';

  function letterStep(automation) {
    var actions = automation && automation.automation_config && Array.isArray(automation.automation_config.actions) ? automation.automation_config.actions : [];
    for (var i = 0; i < actions.length; i += 1) {
      if (actions[i] && (actions[i].action_type || actions[i].type) === LETTER_STEP) return { index: i, action: actions[i] };
    }
    return null;
  }

  /** PUT /api/v1/automations/:id { config }: the whole config, the step's new config inside actions[]. */
  function stepSaveRequest(automationId, automation, actionIndex, stepConfig) {
    var config = JSON.parse(JSON.stringify((automation && automation.automation_config) || {}));
    config.actions = Array.isArray(config.actions) ? config.actions : [];
    config.actions[actionIndex] = Object.assign({}, config.actions[actionIndex] || {}, { config: stepConfig });
    return { url: '/api/v1/automations/' + encodeURIComponent(automationId), body: { config: config } };
  }

  function copyName(name) {
    return String(name || 'Automation') + ' (copy)';
  }

  function list(values) {
    return (Array.isArray(values) ? values : []).map(String).filter(Boolean);
  }

  /** The step's config from the settings form. */
  function stepConfig(form) {
    var f = form || {};
    var version = f.version === 'latest' || f.version === undefined || f.version === '' ? 'latest' : Number(f.version);
    var out = {
      template_document_id: f.templateDocumentId || '',
      field_map_version: version === 'latest' || !isFinite(version) ? 'latest' : version,
      conditions: { service_offering_keys: list(f.serviceOfferings), matter_type_keys: list(f.matterTypes), connector_ids: list(f.connectors) },
    };
    if (f.backfillLimit !== undefined && f.backfillLimit !== '' && isFinite(Number(f.backfillLimit))) out.backfill_limit = Number(f.backfillLimit);
    if (f.backfillSince) out.backfill_since = String(f.backfillSince).slice(0, 10);
    return out;
  }

  function count(n, one, many) {
    var value = Number(n) || 0;
    return value + ' ' + (value === 1 ? one : many);
  }

  /** "12 won deals have a matter, 3 already have a letter, 9 would get a draft." */
  function previewText(p) {
    var r = p || {};
    var deals = Number(r.won_deals_with_matter) || 0;
    return count(deals, 'won deal', 'won deals') + (deals === 1 ? ' has' : ' have') + ' a matter, '
      + (Number(r.already_drafted) || 0) + ' already have a letter, ' + (Number(r.would_draft) || 0) + ' would get a draft.';
  }

  function sizeOf(value) {
    return Array.isArray(value) ? value.length : (Number(value) || 0);
  }

  function backfillText(r) {
    var res = r || {};
    var more = Number(res.more_remaining) || 0;
    return 'Drafted ' + count(sizeOf(res.drafted), 'letter', 'letters') + '. '
      + (more ? more + ' more past wins are waiting; run it again to draft them.' : 'No more past wins are waiting.');
  }

  /** An event run's results as lines. */
  function eventRunText(r) {
    var res = r || {};
    var lines = [];
    var drafted = sizeOf(res.drafted);
    var existing = sizeOf(res.existing);
    if (drafted) lines.push('Drafted ' + count(drafted, 'letter', 'letters') + '.');
    if (existing) lines.push(count(existing, 'deal already had a letter', 'deals already had a letter') + '.');
    var reasons = {};
    (Array.isArray(res.skipped) ? res.skipped : []).forEach(function (s) { var key = s && s.reason ? s.reason : 'other'; reasons[key] = (reasons[key] || 0) + 1; });
    Object.keys(reasons).forEach(function (reason) { lines.push('Skipped ' + reasons[reason] + ': ' + words(reason).toLowerCase() + '.'); });
    var failed = sizeOf(res.failed);
    if (failed) lines.push(failed + ' could not be drafted.');
    if (!lines.length) lines.push('Nothing to draft this time.');
    return lines;
  }

  /** The step's result ({ mode: preview | event | backfill }) somewhere in a run response. */
  function findRunResult(response) {
    var seen = 0;
    function walk(node) {
      if (!node || typeof node !== 'object' || seen > 200) return null;
      seen += 1;
      if (typeof node.mode === 'string' && (node.mode === 'preview' || node.mode === 'event' || node.mode === 'backfill')) return node;
      var keys = Object.keys(node);
      for (var i = 0; i < keys.length; i += 1) {
        var found = walk(node[keys[i]]);
        if (found) return found;
      }
      return null;
    }
    return walk(response);
  }

  return {
    errorText: errorText,
    codeOf: codeOf,
    STATUS_LABELS: STATUS_LABELS,
    letterModel: letterModel,
    valuesPayload: valuesPayload,
    typedValue: typedValue,
    humanize: humanize,
    targetGroups: targetGroups,
    targetLabel: targetLabel,
    targetValue: targetValue,
    parseTarget: parseTarget,
    reviewModel: reviewModel,
    validateReview: validateReview,
    fieldMapPayload: fieldMapPayload,
    versionRows: versionRows,
    LETTER_STEP: LETTER_STEP,
    letterStep: letterStep,
    stepSaveRequest: stepSaveRequest,
    copyName: copyName,
    stepConfig: stepConfig,
    previewText: previewText,
    backfillText: backfillText,
    eventRunText: eventRunText,
    findRunResult: findRunResult,
    dayText: dayText,
    fillSuggestions: fillSuggestions,
    templateOptions: templateOptions,
    dealOptions: dealOptions,
    choiceFor: choiceFor,
    draftRequest: draftRequest,
    draftResultText: draftResultText,
    contactFillNotice: contactFillNotice,
  };
});
