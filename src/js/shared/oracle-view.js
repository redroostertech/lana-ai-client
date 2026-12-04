/*
 * LANA Oracle page: pure view helpers (no DOM). The backend decides what is
 * found and who may search; this only shapes its answer for display.
 */
(function (global) {
  'use strict';

  // The jurisdictions the page offers. Codes match the backend
  // (POST /api/v1/oracle/search): a country code, or US- plus a state.
  var JURISDICTIONS = [
    { value: 'US', label: 'United States (federal)' },
    { value: 'BS', label: 'The Bahamas' },
    { value: 'US-AL', label: 'Alabama' },
    { value: 'US-CA', label: 'California' },
    { value: 'US-FL', label: 'Florida' },
    { value: 'US-GA', label: 'Georgia' },
    { value: 'US-IN', label: 'Indiana' },
    { value: 'US-NY', label: 'New York' },
    { value: 'US-TX', label: 'Texas' }
  ];
  var MAX_JURISDICTIONS = 4;

  function jurisdictionName(code) {
    for (var i = 0; i < JURISDICTIONS.length; i++) {
      if (JURISDICTIONS[i].value === code) return JURISDICTIONS[i].label;
    }
    return code || '';
  }

  function httpHref(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      var url = new URL(value.trim());
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  /** The request body, or { error } when the input cannot be sent. */
  function buildSearchRequest(query, jurisdictions) {
    var text = String(query || '').trim();
    var codes = (Array.isArray(jurisdictions) ? jurisdictions : [jurisdictions])
      .map(function (code) { return String(code || '').trim(); })
      .filter(Boolean)
      .filter(function (code, index, all) { return all.indexOf(code) === index; });
    if (!text) return { error: 'Type a legal question to search.' };
    if (!codes.length) return { error: 'Choose at least one jurisdiction.' };
    if (codes.length > MAX_JURISDICTIONS) return { error: 'Choose up to ' + MAX_JURISDICTIONS + ' jurisdictions.' };
    return { body: { query: text, jurisdictions: codes } };
  }

  /** Map the backend's answer to what the page renders. */
  function toResultsView(data) {
    var d = data || {};
    var results = (Array.isArray(d.results) ? d.results : []).map(function (item) {
      return {
        id: String(item.authority_id || ''),
        heading: item.citation || item.title || item.authority_id || 'Legal source',
        title: item.citation && item.title && item.title !== item.citation ? item.title : '',
        jurisdiction: jurisdictionName(item.jurisdiction),
        status: item.law_status && item.law_status !== 'in_force' ? item.law_status.replace(/_/g, ' ') : '',
        href: httpHref(item.url),
        excerpts: (Array.isArray(item.excerpts) ? item.excerpts : []).filter(function (text) { return typeof text === 'string' && text.trim(); })
      };
    });
    var uncovered = (Array.isArray(d.uncovered_jurisdictions) ? d.uncovered_jurisdictions : []).map(jurisdictionName);
    var notes = [];
    if (d.statement) notes.push(d.statement);
    if (uncovered.length) notes.push('LANA Oracle does not cover ' + uncovered.join(' or ') + ' yet.');
    var empty = results.length ? '' : (d.status === 'pack_unavailable'
      ? 'LANA Oracle could not be reached just now. Try again in a minute.'
      : 'No sources matched. Try different words or another jurisdiction.');
    return { results: results, notes: notes, empty: empty };
  }

  /** A sentence for a failed request, by its stable code. */
  function errorMessage(error) {
    var code = error && error.data && error.data.code || (error && error.code) || '';
    var status = error && (error.status || error.statusCode);
    if (code === 'ORACLE_NOT_ENABLED' || status === 403) return 'LANA Oracle is not enabled for your firm. An admin can add it to your plan.';
    if (status === 400) return 'Check the question and jurisdictions, then try again.';
    if (status === 404) return 'LANA Oracle is not available on this server yet.';
    return 'The search did not finish. Try again in a minute.';
  }

  var api = {
    JURISDICTIONS: JURISDICTIONS,
    MAX_JURISDICTIONS: MAX_JURISDICTIONS,
    jurisdictionName: jurisdictionName,
    buildSearchRequest: buildSearchRequest,
    toResultsView: toResultsView,
    errorMessage: errorMessage
  };
  global.OracleView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
