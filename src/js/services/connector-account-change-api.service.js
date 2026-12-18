/**
 * Connector account switching and disconnect calls
 * (/api/v1/integrations/connectors/:id, :id is the connection's
 * integration source id). Every call goes through the shared api client and
 * returns the unwrapped `data` (null when the server says nothing is pending).
 * The rules and words live in js/shared/connector-account-change.model.js.
 *
 *   var calls = LanaAccountChangeApi.create(window.api);
 *   calls.get(sourceId);
 */
(function (global) {
  'use strict';

  var BASE = '/api/v1/integrations/connectors/';

  function unwrap(response) {
    if (response && typeof response === 'object' && Object.prototype.hasOwnProperty.call(response, 'data')) return response.data;
    return response == null ? null : response;
  }

  function create(client) {
    function api() {
      var c = client || global.api;
      if (!c || typeof c.get !== 'function') throw new Error('The API client is unavailable.');
      return c;
    }
    function path(sourceId, rest) {
      if (!sourceId) throw new Error('A connection is required.');
      return BASE + encodeURIComponent(sourceId) + rest;
    }

    return {
      /** GET account-change: the pending change, or null. */
      get: function (sourceId) {
        return api().get(path(sourceId, '/account-change')).then(unwrap);
      },
      /** POST account-change/decision { account_change_id, decision, confirm_delete }. */
      decide: function (sourceId, body) {
        return api().post(path(sourceId, '/account-change/decision'), body).then(unwrap);
      },
      /** POST disconnect { records, confirm_delete }. */
      disconnect: function (sourceId, body) {
        return api().post(path(sourceId, '/disconnect'), body).then(unwrap);
      },
      /** GET archives: [{ id, account_label, reason, archived_at, records_by_type }], newest first. */
      archives: function (sourceId) {
        return api().get(path(sourceId, '/archives')).then(function (response) {
          var data = unwrap(response);
          return Array.isArray(data) ? data : [];
        });
      },
      /** GET archives/:archiveId/records?query (the model's recordsQuery): { account_label, records, page, limit }. */
      records: function (sourceId, archiveId, query) {
        return api().get(path(sourceId, '/archives/' + encodeURIComponent(archiveId) + '/records?' + query)).then(function (response) {
          var data = unwrap(response) || {};
          return { accountLabel: data.account_label || '', records: Array.isArray(data.records) ? data.records : [] };
        });
      }
    };
  }

  var exported = { create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (global) global.LanaAccountChangeApi = exported;
})(typeof window !== 'undefined' ? window : globalThis);
