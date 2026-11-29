/**
 * Who a matter is assigned to, and its watchers.
 *
 * One person is assigned to a matter (client_matters.assigned_to_user_id);
 * everyone else it is shared with is a watcher. The server sets the
 * creator as the default, shares the matter with whoever is assigned, and
 * refuses to unshare them (409 ASSIGNEE_CANNOT_BE_UNSHARED; 422 for
 * someone outside the firm, inactive, or not a person; 409 for a synced
 * matter with no LANA copy). This module
 * only reads and words that; the page draws it.
 *
 * Shown by data: when the server does not send the assignee fields yet,
 * known() is false and the page leaves "Assigned to" out.
 */
(function (global) {
  'use strict';

  function str(value) {
    return value === undefined || value === null ? '' : String(value).trim();
  }

  function fullName(row) {
    if (!row || typeof row !== 'object') return '';
    var name = [str(row.first_name), str(row.last_name)].filter(Boolean).join(' ');
    return name || str(row.name) || str(row.display_name) || str(row.email);
  }

  /** True when the server sends the assignee at all (null counts: "nobody yet"). */
  function known(matter) {
    if (!matter || typeof matter !== 'object') return false;
    return Object.prototype.hasOwnProperty.call(matter, 'assigned_to')
      || Object.prototype.hasOwnProperty.call(matter, 'assigned_to_user_id');
  }

  /**
   * { id, name, email } for the assigned person, or null when nobody is.
   * Reads assigned_to: { user_id, first_name, last_name, email } (detail)
   * or assigned_to_user_id + assigned_to_name (list rows).
   */
  function assigneeOf(matter) {
    if (!matter || typeof matter !== 'object') return null;
    var a = matter.assigned_to;
    if (a && typeof a === 'object') {
      var id = str(a.user_id || a.id);
      if (!id) return null;
      return { id: id, name: fullName(a) || 'Someone at your firm', email: str(a.email) };
    }
    var flatId = str(matter.assigned_to_user_id);
    if (!flatId) return null;
    return { id: flatId, name: str(matter.assigned_to_name) || 'Someone at your firm', email: '' };
  }

  function userIdOf(row) {
    return row && typeof row === 'object' ? str(row.user_id || row.id) : str(row);
  }

  function isAssignee(matter, userId) {
    var a = assigneeOf(matter);
    return !!(a && userId && a.id === str(userId));
  }

  /** Shared people other than the assignee, in the order the server sent them. */
  function watchers(matter, shared) {
    var a = assigneeOf(matter);
    return (Array.isArray(shared) ? shared : []).filter(function (row) {
      var id = userIdOf(row);
      return id && (!a || id !== a.id);
    });
  }

  /**
   * The update body for a change, or null when nothing changed.
   * pickedId: a user id, or '' / null to unassign.
   */
  function changeBody(matter, pickedId) {
    var current = assigneeOf(matter);
    var next = str(pickedId);
    if ((current ? current.id : '') === next) return null;
    return { assigned_to_user_id: next || null };
  }

  /**
   * Buttons beside the assignee: 'assign' when nobody is assigned,
   * otherwise 'change' and 'clear' (clearing sends assigned_to_user_id: null;
   * the previous assignee keeps access and gets a notice).
   */
  function actions(matter) {
    return assigneeOf(matter) ? ['change', 'clear'] : ['assign'];
  }

  var ERROR_TEXT = {
    ASSIGNEE_NOT_IN_ORG: 'That person is not part of your firm, so the matter cannot be assigned to them.',
    ASSIGNEE_NOT_A_PERSON: 'A matter can only be assigned to a person at your firm. Pick someone else.',
    ASSIGNEE_INACTIVE: 'That person\'s account is not active. Pick someone else.',
    SYNCED_MATTER_ASSIGNEE_NOT_SUPPORTED: 'This matter comes from a connected system and has no LANA copy yet, so it cannot be assigned here.',
    ASSIGNEE_CANNOT_BE_UNSHARED: 'This person is assigned to the matter, so they keep access. Assign it to someone else first.'
  };

  function errorCode(error) {
    if (!error) return '';
    var body = error.body || error.data || error.response || {};
    return str(error.code || (body.error && body.error.code) || body.code);
  }

  /** Plain words for a refused assignment or unshare; the server's message otherwise. */
  function errorText(error, fallback) {
    var code = errorCode(error);
    if (ERROR_TEXT[code]) return ERROR_TEXT[code];
    if (error && error.status === 403) return 'You can view this matter but not change who it is assigned to.';
    return str(error && error.message) || fallback || 'The assignment could not be saved. Try again.';
  }

  var api = {
    known: known,
    assigneeOf: assigneeOf,
    isAssignee: isAssignee,
    watchers: watchers,
    changeBody: changeBody,
    actions: actions,
    errorCode: errorCode,
    errorText: errorText,
    ERROR_TEXT: ERROR_TEXT
  };

  global.LanaMatterAssignee = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
