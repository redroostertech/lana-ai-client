/*
 * MatterDeleteRefusal - what the client shows when the backend keeps a matter
 * it will not delete: billing records (MATTER_HAS_BILLING_RECORDS) or records
 * that must be kept (MATTER_HAS_KEPT_RECORDS).
 *
 * The backend decides and words the refusal:
 *   409 { error: { message, code, details: { counts: { <kind>: n }, archive: { method, path } } } }
 * Bulk delete answers 200 with { matter_id, code, error } items in errors[].
 * This module keys off the code (and details.archive), never the message, shows the backend message, turns the
 * counts into plain words ("3 time entries, 1 invoice") and, where allowed,
 * offers "Archive instead", which calls details.archive through the api client.
 *
 * Loaded as a browser global (window.MatterDeleteRefusal) and as a CommonJS
 * module for Jest.
 */
(function (global) {
  'use strict';

  var CODES = ['MATTER_HAS_BILLING_RECORDS', 'MATTER_HAS_KEPT_RECORDS'];
  var FALLBACK_MESSAGE = "This matter can't be deleted.";
  var HEADING = 'Matter kept';

  function lex() {
    return (global && global.Lex) || (typeof globalThis !== 'undefined' ? globalThis.Lex : undefined);
  }

  function escapeText(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  // "time_entries" -> "time entries"; one of them -> "time entry".
  function kindWords(kind, n) {
    var words = String(kind || '').split('_').filter(Boolean).join(' ');
    if (n === 1) {
      if (/ies$/.test(words)) return words.slice(0, -3) + 'y';
      if (/s$/.test(words)) return words.slice(0, -1);
    }
    return words;
  }

  function formatCounts(counts) {
    if (!counts || typeof counts !== 'object') return '';
    return Object.keys(counts)
      .filter(function (kind) { return Number(counts[kind]) > 0; })
      .map(function (kind) {
        var n = Number(counts[kind]);
        return n + ' ' + kindWords(kind, n);
      })
      .join(', ');
  }

  function isRefusalCode(code) {
    return CODES.indexOf(code) !== -1;
  }

  function errorBody(error) {
    return (error && error.data && error.data.error && typeof error.data.error === 'object') ? error.data.error : {};
  }

  // A 409 with one of the codes and an archive route in its details.
  function isRefusal(error) {
    if (!error || !isRefusalCode(error.code)) return false;
    if (error.status != null && error.status !== 409) return false;
    var archive = (errorBody(error).details || {}).archive;
    return !!(archive && archive.path);
  }

  function readRefusal(error) {
    if (!isRefusal(error)) return null;
    var body = errorBody(error);
    var details = body.details || {};
    var archive = details.archive;
    return {
      message: error.message || body.message || FALLBACK_MESSAGE,
      countsText: formatCounts(details.counts),
      archive: archive
    };
  }

  // Bulk delete: the matters the backend kept for billing records.
  function keptMatters(result) {
    var errors = (result && Array.isArray(result.errors)) ? result.errors : [];
    return errors
      .filter(function (item) { return item && isRefusalCode(item.code); })
      .map(function (item) {
        return { matterId: item.matter_id, message: item.error || FALLBACK_MESSAGE };
      });
  }

  function bodyHtml(refusal) {
    return escapeText(refusal.message) + (refusal.countsText ? '<br>' + escapeText(refusal.countsText) : '');
  }

  /**
   * Show the refusal. opts:
   *   api           the api client (request(method, path, data)); needed for archive
   *   allowArchive  false to show the message only (trash purge)
   *   onArchived    called after the archive call succeeds (refresh, toast)
   * Resolves once the person has answered (and any archive has finished).
   */
  async function show(error, opts) {
    var options = opts || {};
    var refusal = readRefusal(error);
    if (!refusal) return false;
    var Lex = lex();
    var body = bodyHtml(refusal);
    var canArchive = options.allowArchive !== false && refusal.archive && options.api;

    if (!canArchive) {
      await Lex.Modal.alertAsync(HEADING, body, { html: true, confirmText: 'OK' });
      return true;
    }

    var archive = await Lex.Modal.confirmAsync(HEADING, body, {
      html: true,
      confirmText: 'Archive instead',
      cancelText: 'Close'
    });
    if (!archive) return true;

    try {
      // The server names the archive call; only a write method is used, so a refusal can never
      // turn this into a delete.
      var method = String(refusal.archive.method || 'POST').toUpperCase();
      if (method !== 'POST' && method !== 'PATCH' && method !== 'PUT') method = 'POST';
      await options.api.request(method, refusal.archive.path, {});
    } catch (archiveError) {
      if (Lex.Toast) Lex.Toast.error((archiveError && archiveError.message) || 'Failed to archive');
      return true;
    }
    if (typeof options.onArchived === 'function') await options.onArchived();
    return true;
  }

  /**
   * Bulk delete: list the matters that were kept and why. nameFor(matterId)
   * gives a display name (falls back to the id).
   */
  async function showKept(result, nameFor) {
    var kept = keptMatters(result);
    if (!kept.length) return false;
    var lines = kept.map(function (item) {
      var name = (typeof nameFor === 'function' && nameFor(item.matterId)) || item.matterId;
      return escapeText(name) + ': ' + escapeText(item.message);
    });
    var heading = kept.length === 1 ? '1 matter kept' : kept.length + ' matters kept';
    await lex().Modal.alertAsync(heading, lines.join('<br>'), { html: true, confirmText: 'OK' });
    return true;
  }

  var api = {
    CODES: CODES,
    kindWords: kindWords,
    formatCounts: formatCounts,
    isRefusal: isRefusal,
    readRefusal: readRefusal,
    keptMatters: keptMatters,
    show: show,
    showKept: showKept
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.MatterDeleteRefusal = api;
  }
})(typeof window !== 'undefined' ? window : this);
