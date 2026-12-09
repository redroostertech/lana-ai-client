/*
 * LANA File Editor - comment-mentions.js
 *
 * @mentions in review comments and replies. Typing "@" in a comment box lists
 * the firm's people; choosing one writes "@Name" into the text and remembers
 * who it is. When the comment is added, mentionIds() returns the people still
 * named in the text, saved as the comment's `mentions`; the server tells each
 * of them in the app (comment_mention).
 *
 * The text helpers are pure (tested in tests/unit/comment-mentions.test.js);
 * attach() wires one textarea to a small list below it.
 */
(function (global) {
  'use strict';

  /** The "@query" being typed at the caret: { start, query } or null. */
  function mentionQueryAt(text, caret) {
    var value = String(text || '');
    var end = Math.max(0, Math.min(Number(caret) || 0, value.length));
    var before = value.slice(0, end);
    var at = before.lastIndexOf('@');
    if (at < 0) return null;
    if (at > 0 && !/\s/.test(before.charAt(at - 1))) return null;
    var query = before.slice(at + 1);
    if (/[\n@]/.test(query) || query.length > 40 || /\s\s/.test(query)) return null;
    return { start: at, query: query };
  }

  /** Replace the "@query" from `start` to `caret` with "@Label ". */
  function insertMention(text, start, caret, label) {
    var value = String(text || '');
    var token = '@' + String(label || '').trim() + ' ';
    var next = value.slice(0, start) + token + value.slice(caret).replace(/^ /, '');
    return { text: next, caret: start + token.length };
  }

  /** Ids of the picked people whose "@Label" is still in the text, once each. */
  function mentionIds(text, picked) {
    var value = String(text || '');
    var ids = [];
    (Array.isArray(picked) ? picked : []).forEach(function (person) {
      if (!person || !person.id || !person.label) return;
      if (value.indexOf('@' + person.label) >= 0 && ids.indexOf(String(person.id)) < 0) ids.push(String(person.id));
    });
    return ids;
  }

  /** People whose name or email starts a word matching the query. */
  function filterPeople(people, query) {
    var q = String(query || '').trim().toLowerCase();
    return (Array.isArray(people) ? people : []).filter(function (person) {
      if (!q) return true;
      var words = (String(person.label || '') + ' ' + String(person.email || '')).toLowerCase().split(/[\s@.]+/);
      return String(person.label || '').toLowerCase().indexOf(q) === 0 || words.some(function (w) { return w.indexOf(q) === 0; });
    }).slice(0, 6);
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Escaped comment text with each mentioned "@Label" wrapped for display. */
  function mentionHtml(text, labels) {
    var html = esc(text);
    (Array.isArray(labels) ? labels : []).filter(Boolean).sort(function (a, b) { return b.length - a.length; }).forEach(function (label) {
      html = html.split('@' + esc(label)).join('<span class="office-comment-mention">@' + esc(label) + '</span>');
    });
    return html;
  }

  /**
   * Wire a textarea: "@" opens a list of people from `options.people()`
   * (a Promise of [{ id, label, email }]); arrows, Enter or Tab and a click
   * choose. Returns { mentions() } giving the chosen people still named.
   */
  function attach(textarea, options) {
    var picked = [];
    var people = null;
    var list = document.createElement('div');
    list.className = 'office-comment-mention-list';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    textarea.insertAdjacentElement('afterend', list);
    var matches = [];
    var active = 0;
    var current = null;

    function close() { list.hidden = true; matches = []; current = null; }
    function render() {
      if (!matches.length) { close(); return; }
      list.innerHTML = matches.map(function (person, index) {
        return '<button type="button" role="option" class="office-comment-mention-option" data-index="' + index + '" aria-selected="' + (index === active) + '">' +
          '<span class="office-comment-mention-name">' + esc(person.label) + '</span>' +
          (person.email ? '<span class="office-comment-mention-email">' + esc(person.email) + '</span>' : '') + '</button>';
      }).join('');
      list.hidden = false;
    }
    function choose(index) {
      var person = matches[index];
      if (!person || !current) return;
      var result = insertMention(textarea.value, current.start, textarea.selectionStart, person.label);
      textarea.value = result.text;
      textarea.setSelectionRange(result.caret, result.caret);
      if (!picked.some(function (p) { return String(p.id) === String(person.id); })) picked.push(person);
      close();
      textarea.focus();
    }
    function update() {
      current = mentionQueryAt(textarea.value, textarea.selectionStart);
      if (!current) { close(); return; }
      var query = current;
      Promise.resolve(people || (people = Promise.resolve(options.people()).catch(function () { return []; }))).then(function (all) {
        if (current !== query) return;
        matches = filterPeople(all, query.query);
        active = 0;
        render();
      });
    }
    textarea.addEventListener('input', update);
    textarea.addEventListener('keydown', function (event) {
      if (list.hidden || !matches.length) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        active = (active + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
        render();
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        choose(active);
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    });
    list.addEventListener('mousedown', function (event) { event.preventDefault(); });
    list.addEventListener('click', function (event) {
      var option = event.target.closest && event.target.closest('[data-index]');
      if (option) choose(Number(option.getAttribute('data-index')));
    });
    return {
      mentions: function () { return mentionIds(textarea.value, picked); },
      picked: function () { return picked.slice(); }
    };
  }

  global.LanaCommentMentions = {
    mentionQueryAt: mentionQueryAt,
    insertMention: insertMention,
    mentionIds: mentionIds,
    filterPeople: filterPeople,
    mentionHtml: mentionHtml,
    attach: attach
  };
})(typeof window !== 'undefined' ? window : globalThis);
