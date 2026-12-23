/**
 * artifact-reading.js
 * Reads an agent's work (an artifact's content, or any approval payload) the
 * way a person reviewing it needs to see it: plain words, no JSON, no ids, no
 * snake_case. Used by the Approvals detail page and the agents app run page.
 *
 * Known kinds get their own reading:
 *   redline                  the issue, the current and suggested wording,
 *                            why, severity, and the cited sources by name
 *   matter_review_summary    overview, key risks, open questions
 *   missing_document_report  what is missing, what is on file, gaps,
 *                            documents to review, suggested tasks
 * Anything else gets a generic reading: labels from keys, ids and internal
 * keys left out, lists as lists.
 *
 * Document ids are named from options.documentNames (id -> file name, as
 * GET /api/v1/approvals/:id answers document_names). An id with no name is
 * never shown; text that quotes a known id gets the name instead.
 *
 * Public API (window.LanaArtifactReading, or module.exports in Node):
 *   - kindLabel(kind)                         -> 'Redline', 'Matter review summary', ...
 *   - humanize(value)                         -> 'beneficiary_designation' -> 'Beneficiary designation'
 *   - read(content, kind, options)            -> { sections: [...] } | null
 *   - html(view, escapeHtml)                  -> markup (css/artifact-reading.css)
 *
 * Section shapes:
 *   { type: 'flag',   title, text }
 *   { type: 'facts',  rows: [{ label, value, tone? }] }
 *   { type: 'text',   label, text }
 *   { type: 'quote',  label, text }
 *   { type: 'list',   label, items: [{ title?, text?, detail?, meta: [string], tone? }] }
 */

(function (global) {
  'use strict';

  var inNode = typeof module !== 'undefined' && module.exports;
  function redlineFlag() { return global.LanaRedlineFlag || (inNode && require('./redline-flag.js')) || null; }

  var KIND_LABELS = {
    redline: 'Redline',
    matter_review_summary: 'Matter review summary',
    missing_document_report: 'Missing document report',
    document_draft: 'Document draft',
    matter_plan: 'Matter plan',
    meeting_summary: 'Meeting summary',
    automation_rule: 'Automation rule',
    work_proposal: 'Work proposal'
  };

  // Words for values the agents write as codes.
  var VALUE_WORDS = {
    internal_pre_signature: 'Internal review before signing',
    missing_record: 'Missing record',
    reviewer_flagged: 'Flagged by the reviewer'
  };

  // Keys that are plumbing, never shown to a reviewer.
  var INTERNAL_KEYS = {
    id: true, kind: true, run_id: true, artifact_id: true, matter_id: true, document_id: true,
    policy_mode: true, stated_policy_mode: true, legal_approval: true, apply_target_type: true,
    batch_approval_enforced: true, routed_via_agent_approval_route: true, partial: true,
    linked_redline_index: true, flag_reason: true, action: true, __scope: true
  };

  var TONES = { critical: 'red', urgent: 'red', high: 'red', medium: 'yellow', moderate: 'yellow', low: 'gray', normal: 'gray' };

  var MAX_DEPTH = 4;

  function list(value) { return Array.isArray(value) ? value : []; }
  function text(value) { return typeof value === 'string' ? value.trim() : ''; }
  function isObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }

  function isHex(ch) {
    return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
  }

  function isUuid(value) {
    var s = String(value || '');
    if (s.length !== 36) return false;
    for (var i = 0; i < 36; i++) {
      var dash = i === 8 || i === 13 || i === 18 || i === 23;
      if (dash ? s.charAt(i) !== '-' : !isHex(s.charAt(i))) return false;
    }
    return true;
  }

  function isInternalKey(key) {
    var k = String(key || '');
    if (INTERNAL_KEYS[k]) return true;
    var lower = k.toLowerCase();
    return lower.slice(-3) === '_id' || lower.slice(-4) === '_ids' || k.slice(-2) === 'Id' || k.slice(-3) === 'Ids';
  }

  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

  function humanize(value) {
    var s = String(value === null || value === undefined ? '' : value).trim();
    if (VALUE_WORDS[s]) return VALUE_WORDS[s];
    return capitalize(s.split('_').join(' ').split('-').join(' ').split(' ').filter(Boolean).join(' ').toLowerCase());
  }

  // A code the agent wrote (snake_case, no spaces) reads as words; prose stays as written.
  function wordsFor(value) {
    var s = text(value);
    if (!s) return '';
    if (VALUE_WORDS[s]) return VALUE_WORDS[s];
    if (s.indexOf(' ') === -1 && s.indexOf('_') !== -1) return humanize(s);
    return s;
  }

  function kindLabel(kind) {
    var k = String(kind || '').trim();
    if (!k) return '';
    return KIND_LABELS[k] || humanize(k);
  }

  function nameOf(id, names) {
    if (!id || !names) return '';
    return names[id] || names[String(id).toLowerCase()] || '';
  }

  // Text that quotes a known document id reads the file name instead; an
  // unknown id in brackets is dropped.
  function nameIds(value, names) {
    var s = String(value || '');
    if (s.length < 36) return s;
    var out = '';
    var i = 0;
    while (i < s.length) {
      var piece = s.slice(i, i + 36);
      if (piece.length === 36 && isUuid(piece)) {
        var name = nameOf(piece, names);
        if (name) {
          out += name;
        } else if (out.slice(-1) === '(' && s.charAt(i + 36) === ')') {
          out = out.slice(0, -1).trimEnd();
          i += 37;
          continue;
        } else {
          out += 'a document';
        }
        i += 36;
        continue;
      }
      out += s.charAt(i);
      i += 1;
    }
    return out;
  }

  function prose(value, names) { return nameIds(text(value), names); }

  function toneFor(value) { return TONES[String(value || '').toLowerCase()] || ''; }

  function documentFact(label, id, names) {
    var name = nameOf(id, names);
    return name ? { label: label, value: name } : null;
  }

  function compact(rows) { return rows.filter(function (row) { return row && row.value !== '' && row.value !== null && row.value !== undefined; }); }

  function pushText(sections, label, value, names) {
    var t = prose(value, names);
    if (t) sections.push({ type: 'text', label: label, text: t });
  }

  function pushList(sections, label, items) {
    var kept = items.filter(function (item) { return item && (item.title || item.text); });
    if (kept.length) sections.push({ type: 'list', label: label, items: kept });
  }

  function dateRangeWords(range) {
    if (!isObject(range)) return '';
    var start = text(range.start);
    var end = text(range.end);
    if (start && end) return start === end ? start : start + ' to ' + end;
    return start || end;
  }

  // ── Kinds ────────────────────────────────────────────────────────────

  function readRedline(c, names) {
    var flag = redlineFlag();
    var sections = [];
    var isFlag = flag ? flag.isFlag(c) : c.action === 'flag';
    if (isFlag) {
      sections.push({ type: 'flag', title: flag ? flag.FLAG_LABEL : 'Flag for the attorney', text: flag ? flag.reasonText(c) : '' });
    }
    var facts = compact([
      c.severity ? { label: 'Severity', value: humanize(c.severity), tone: toneFor(c.severity) } : null,
      c.category ? { label: 'Category', value: humanize(c.category) } : null,
      text(c.clause_label) ? { label: 'Clause', value: text(c.clause_label) } : null,
      documentFact('Document', c.document_id, names)
    ]);
    if (facts.length) sections.push({ type: 'facts', rows: facts });
    pushText(sections, 'The issue', c.issue, names);
    if (text(c.current_text)) sections.push({ type: 'quote', label: flag ? flag.CURRENT_LABEL : 'Current language', text: prose(c.current_text, names) });
    if (text(c.proposed_text)) {
      sections.push({ type: 'quote', label: isFlag ? (flag ? flag.WORDING_LABEL : 'Suggested wording') : 'What to change it to', text: prose(c.proposed_text, names) });
    }
    pushText(sections, 'Why', c.rationale, names);

    var sources = list(c.citations).map(function (cite) {
      if (!isObject(cite)) return null;
      var name = nameOf(cite.document_id, names) || text(cite.document_name) || text(cite.title);
      var section = prose(cite.section || cite.quote, names);
      if (!name && !section) return null;
      return { title: name || 'A document in this workspace', text: section, meta: [] };
    });
    var governing = isObject(c.governing_source) ? c.governing_source : null;
    if (governing) {
      var gName = nameOf(governing.document_id, names);
      var basis = prose(governing.basis, names);
      if (gName || basis) sources.push({ title: gName || 'The governing record', text: basis, meta: ['Governing record'] });
    }
    pushList(sections, 'Sources cited', sources.filter(Boolean));
    return sections;
  }

  function readSummary(c, names) {
    var sections = [];
    var facts = compact([
      documentFact('Document', c.document_id, names),
      c.review_lens ? { label: 'Review', value: wordsFor(c.review_lens) } : null,
      typeof c.redlines_count === 'number' ? { label: 'Redlines proposed', value: String(c.redlines_count) } : null
    ]);
    if (c.partial === true) sections.push({ type: 'flag', title: 'Partial review', text: 'The agent did not finish reading everything, so this review may be incomplete.' });
    pushText(sections, 'Overview', c.executive_summary || c.overview || c.summary, names);
    if (facts.length) sections.push({ type: 'facts', rows: facts });
    pushList(sections, 'Key risks', list(c.key_risks).map(function (risk) {
      if (typeof risk === 'string') return { text: prose(risk, names), meta: [] };
      if (!isObject(risk)) return null;
      var meta = [];
      if (risk.severity) meta.push(humanize(risk.severity) + ' severity');
      if (typeof risk.linked_redline_index === 'number') meta.push('See redline ' + risk.linked_redline_index);
      return { text: prose(risk.summary || risk.description || risk.title, names), meta: meta, tone: toneFor(risk.severity) };
    }));
    pushList(sections, 'Open questions', list(c.open_questions).map(function (q) {
      return { text: prose(isObject(q) ? (q.question || q.text) : q, names), meta: [] };
    }));
    return sections;
  }

  function readMissingDocuments(c, names) {
    var sections = [];
    if (c.partial === true) sections.push({ type: 'flag', title: 'Partial report', text: 'The agent did not finish reading everything, so this report may be incomplete.' });
    pushText(sections, 'Overview', c.summary || c.overview, names);
    pushList(sections, 'Missing documents', list(c.missing).map(function (m) {
      if (!isObject(m)) return null;
      var meta = [];
      if (m.priority) meta.push(humanize(m.priority) + ' priority');
      if (text(m.provider)) meta.push('From ' + text(m.provider));
      return {
        title: humanize(m.category || m.title),
        text: prose(m.expected_reason || m.reason, names),
        detail: prose(m.recommended_action, names),
        meta: meta,
        tone: toneFor(m.priority)
      };
    }));
    pushList(sections, 'On file', list(c.received).map(function (r) {
      if (!isObject(r)) return null;
      var meta = [];
      if (text(r.provider)) meta.push('From ' + text(r.provider));
      var range = dateRangeWords(r.date_range);
      if (range) meta.push(range);
      return { title: humanize(r.category), text: nameOf(r.document_id, names), meta: meta };
    }));
    pushList(sections, 'Gaps', list(c.gaps).map(function (g) {
      if (typeof g === 'string') return { text: prose(g, names), meta: [] };
      if (!isObject(g)) return null;
      var range = dateRangeWords(g.date_range);
      return { text: prose(g.description, names), meta: range ? [range] : [] };
    }));
    pushList(sections, 'Documents to review', list(c.review_flags).map(function (f) {
      if (!isObject(f)) return null;
      return {
        title: nameOf(f.document_id, names) || text(f.title) || 'A document in this workspace',
        text: prose(f.recommended_review, names),
        meta: list(f.warnings).map(humanize)
      };
    }));
    pushList(sections, 'Suggested tasks', list(c.proposed_tasks).map(function (t) {
      if (!isObject(t)) return null;
      var meta = [];
      if (t.priority) meta.push(humanize(t.priority) + ' priority');
      if (typeof t.due_offset_days === 'number') meta.push('Due in ' + t.due_offset_days + (t.due_offset_days === 1 ? ' day' : ' days'));
      if (t.suggested_owner_role) meta.push('Owner: ' + humanize(t.suggested_owner_role));
      return { title: text(t.title), text: prose(t.description, names), meta: meta, tone: toneFor(t.priority) };
    }));
    return sections;
  }

  // ── Generic reading ──────────────────────────────────────────────────

  function scalarWords(value, names) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return String(value);
    if (typeof value !== 'string') return '';
    if (isUuid(value.trim())) return nameOf(value.trim(), names);
    return nameIds(wordsFor(value), names);
  }

  var TITLE_KEYS = ['title', 'name', 'label', 'summary', 'heading', 'category', 'description', 'text'];

  function readObjectItem(obj, names, depth) {
    var titleKey = '';
    for (var i = 0; i < TITLE_KEYS.length; i++) {
      if (scalarWords(obj[TITLE_KEYS[i]], names)) { titleKey = TITLE_KEYS[i]; break; }
    }
    var meta = [];
    var detail = [];
    Object.keys(obj).forEach(function (key) {
      if (key === titleKey || isInternalKey(key)) return;
      var value = obj[key];
      if (Array.isArray(value)) {
        var words = value.map(function (v) { return scalarWords(v, names); }).filter(Boolean);
        if (words.length) meta.push(humanize(key) + ': ' + words.join(', '));
        return;
      }
      if (isObject(value)) {
        if (depth >= MAX_DEPTH) return;
        var inner = readObjectItem(value, names, depth + 1);
        var innerText = [inner.title, inner.text].concat(inner.meta).filter(Boolean).join('; ');
        if (innerText) meta.push(humanize(key) + ': ' + innerText);
        return;
      }
      var w = scalarWords(value, names);
      if (!w) return;
      if (w.length > 80) detail.push(w);
      else meta.push(humanize(key) + ': ' + w);
    });
    return { title: titleKey ? scalarWords(obj[titleKey], names) : '', text: detail.join(' '), meta: meta };
  }

  function readGeneric(c, names, depth) {
    var sections = [];
    var facts = [];
    Object.keys(c).forEach(function (key) {
      if (isInternalKey(key)) return;
      var value = c[key];
      var label = humanize(key);
      if (Array.isArray(value)) {
        pushList(sections, label, value.map(function (item) {
          if (isObject(item)) return readObjectItem(item, names, depth + 1);
          var w = scalarWords(item, names);
          return w ? { text: w, meta: [] } : null;
        }));
        return;
      }
      if (isObject(value)) {
        if (depth >= MAX_DEPTH) return;
        var inner = readGeneric(value, names, depth + 1);
        inner.forEach(function (section) {
          if (section.type === 'facts') {
            section.rows.forEach(function (row) { facts.push({ label: label + ': ' + row.label, value: row.value, tone: row.tone || '' }); });
          } else {
            if (section.label) section.label = label + ': ' + section.label;
            sections.push(section);
          }
        });
        return;
      }
      var w = scalarWords(value, names);
      if (!w) return;
      if (typeof value === 'string' && w.length > 80) sections.push({ type: 'text', label: label, text: w });
      else facts.push({ label: label, value: w, tone: key === 'severity' || key === 'priority' ? toneFor(value) : '' });
    });
    if (facts.length) sections.unshift({ type: 'facts', rows: facts });
    return sections;
  }

  var READERS = {
    redline: readRedline,
    matter_review_summary: readSummary,
    missing_document_report: readMissingDocuments
  };

  function read(content, kind, options) {
    if (!isObject(content)) return null;
    var names = (options && options.documentNames) || {};
    var reader = READERS[String(kind || '')];
    var sections = reader ? reader(content, names) : readGeneric(content, names, 0);
    return sections.length ? { sections: sections } : null;
  }

  // ── Markup ───────────────────────────────────────────────────────────

  function badge(label, tone, esc) {
    return '<lex-badge size="sm" color="' + esc(tone || 'gray') + '" label="' + esc(label) + '"></lex-badge>';
  }

  function metaHtml(item, esc) {
    var parts = list(item.meta).filter(Boolean);
    if (!parts.length) return '';
    return '<div class="artifact-reading__meta">' + parts.map(function (m, i) {
      return i === 0 && item.tone ? badge(m, item.tone, esc) : '<span>' + esc(m) + '</span>';
    }).join('') + '</div>';
  }

  function sectionHtml(section, esc) {
    if (section.type === 'flag') {
      return '<div class="artifact-reading__flag">' + badge(section.title, 'yellow', esc) +
        (section.text ? '<p>' + esc(section.text) + '</p>' : '') + '</div>';
    }
    if (section.type === 'facts') {
      return '<dl class="artifact-reading__facts">' + section.rows.map(function (row) {
        return '<div class="artifact-reading__fact"><dt>' + esc(row.label) + '</dt><dd>' +
          (row.tone ? badge(row.value, row.tone, esc) : esc(row.value)) + '</dd></div>';
      }).join('') + '</dl>';
    }
    if (section.type === 'quote') {
      return '<div class="artifact-reading__block"><h4 class="artifact-reading__label">' + esc(section.label) + '</h4>' +
        '<blockquote class="artifact-reading__quote">' + esc(section.text) + '</blockquote></div>';
    }
    if (section.type === 'list') {
      return '<div class="artifact-reading__block"><h4 class="artifact-reading__label">' + esc(section.label) + '</h4>' +
        '<ul class="artifact-reading__list">' + section.items.map(function (item) {
          return '<li class="artifact-reading__item">' +
            (item.title ? '<div class="artifact-reading__item-title">' + esc(item.title) + '</div>' : '') +
            (item.text ? '<p class="artifact-reading__item-text">' + esc(item.text) + '</p>' : '') +
            (item.detail ? '<p class="artifact-reading__item-detail">' + esc(item.detail) + '</p>' : '') +
            metaHtml(item, esc) + '</li>';
        }).join('') + '</ul></div>';
    }
    return '<div class="artifact-reading__block"><h4 class="artifact-reading__label">' + esc(section.label) + '</h4>' +
      '<p class="artifact-reading__text">' + esc(section.text) + '</p></div>';
  }

  function html(view, esc) {
    if (!view || !view.sections || !view.sections.length) return '';
    return '<div class="artifact-reading">' + view.sections.map(function (s) { return sectionHtml(s, esc); }).join('') + '</div>';
  }

  var api = {
    KIND_LABELS: KIND_LABELS,
    kindLabel: kindLabel,
    humanize: humanize,
    isUuid: isUuid,
    nameIds: nameIds,
    read: read,
    html: html
  };

  if (inNode) module.exports = api;
  global.LanaArtifactReading = api;
})(typeof window !== 'undefined' ? window : globalThis);
