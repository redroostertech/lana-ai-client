/**
 * Connector viewer "Staff" panel: the backend's staff mappings payload shaped
 * for display, and the bodies built back from an admin's pick. Pure, no DOM.
 * Every rule (who may map, which people qualify, what opens) is checked by the
 * backend; this only maps shapes and words.
 *
 *   toPanelView(payload)              null when the connection names no staff, else { staff }
 *                                     (each row carries its picker placeholder and counted words)
 *   userOptions(usersResponse)        lex-select options for the firm's active people
 *   buildSetBody(row, userId)         the PUT body
 *   buildClearBody(row)               the DELETE body
 *   previewPath(basePath, row, id)    the GET path that counts what a pick would open
 *   wouldOpenText(count)              "Opens 3 matters to them" / "Opens no new matters"
 *   savedText(result)                 the notice after a save or clear
 *
 * GET/PUT/DELETE /api/v1/generic-connectors/integration-sources/:id/staff-mappings
 * GET /api/v1/generic-connectors/integration-sources/:id/staff-mappings/preview
 *
 * window.LanaConnectorStaffMappings (browser) / module.exports (tests).
 */
(function (root) {
  'use strict';

  var node = typeof module !== 'undefined' && module.exports;

  // Why nobody matched, in the admin's words (reason codes from the backend).
  var REASONS = {
    assignee_no_person: 'Not found in this connection\'s people',
    assignee_no_email: 'No email in the connection',
    assignee_ambiguous: 'More than one person matches this email',
    assignee_no_user: 'No active LANA user has this email'
  };

  function list(value) {
    return Array.isArray(value) ? value : [];
  }

  var NUMBER = new Intl.NumberFormat('en-US');

  function plural(count, word) {
    return NUMBER.format(count) + ' ' + word + (count === 1 ? '' : 's');
  }

  // An email-matched row is already fine: picking someone is an override.
  function placeholderOf(entry, matched) {
    return matched && entry.matched_by === 'email' ? 'Override the email match' : 'Pick a person';
  }

  function statusOf(entry, matched) {
    if (matched && entry.matched_by === 'mapping') { return { tone: 'mapped', text: 'Matched by an admin' }; }
    if (matched) { return { tone: 'matched', text: 'Matched by email' }; }
    if (entry.mapped_user_id) { return { tone: 'unmatched', text: 'The person picked is no longer active' }; }
    return { tone: 'unmatched', text: REASONS[entry.reason] || 'Not matched' };
  }

  function staffView(entry) {
    var matched = entry.matched_user && entry.matched_user.id ? entry.matched_user : null;
    var matters = Number(entry.matters) || 0;
    return {
      externalId: String(entry.external_id || ''),
      name: String(entry.display_name || entry.external_id || ''),
      email: entry.email ? String(entry.email) : '',
      matters: matters,
      mattersText: matters === 0 ? 'No matters name them now' : plural(matters, 'matter'),
      matchedUser: matched ? { id: String(matched.id), name: String(matched.name || matched.email || matched.id) } : null,
      mapped: Boolean(entry.mapped_user_id),
      mappedUserId: entry.mapped_user_id ? String(entry.mapped_user_id) : '',
      status: statusOf(entry, matched),
      pickerPlaceholder: placeholderOf(entry, matched),
      wouldOpen: Number(entry.would_open) || 0
    };
  }

  function toPanelView(payload) {
    var staff = list(payload && payload.staff).map(staffView).filter(function (row) { return row.externalId; });
    return staff.length === 0 ? null : { staff: staff };
  }

  function personName(user) {
    var full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
    return user.full_name || full || user.email || user.id;
  }

  function userOptions(response) {
    var users = Array.isArray(response) ? response : ((response && (response.users || response.data)) || []);
    var options = users.filter(function (user) {
      return user && user.id && user.is_active !== false && !user.deleted_at;
    }).map(function (user) {
      var label = String(personName(user));
      if (user.email && label !== user.email) { label += ' (' + user.email + ')'; }
      return { value: String(user.id), label: label };
    }).sort(function (a, b) { return a.label.localeCompare(b.label); });
    return [{ value: '', label: 'Pick a person' }].concat(options);
  }

  function buildSetBody(row, userId) {
    return { external_id: row.externalId, user_id: String(userId) };
  }

  function buildClearBody(row) {
    return { external_id: row.externalId };
  }

  function previewPath(basePath, row, userId) {
    return basePath + '/preview?external_id=' + encodeURIComponent(row.externalId) + '&user_id=' + encodeURIComponent(String(userId));
  }

  function wouldOpenText(count) {
    var n = Number(count) || 0;
    return n === 0 ? 'Opens no new matters' : 'Opens ' + plural(n, 'matter') + ' to them';
  }

  function savedText(result, cleared) {
    var applied = !result || !result.sync || result.sync.applied !== false;
    if (!applied) { return 'Saved. It applies at the next sync of this connection.'; }
    return cleared ? 'Cleared. Their matters follow the email match again.' : 'Saved. Their matters are open to them now.';
  }

  var api = {
    toPanelView: toPanelView,
    userOptions: userOptions,
    buildSetBody: buildSetBody,
    buildClearBody: buildClearBody,
    previewPath: previewPath,
    wouldOpenText: wouldOpenText,
    savedText: savedText
  };
  if (node) { module.exports = api; }
  else { root.LanaConnectorStaffMappings = api; }
})(typeof window !== 'undefined' ? window : this);
