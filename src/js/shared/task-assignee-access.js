/**
 * What assigning a task does about the assignee's access to its matter.
 *
 * The server decides (GET /api/v1/matters/:matter_id/tasks/assignee-access):
 * an assignee who cannot see the matter gets it shared when the assignment
 * is saved, and a person who may not share the matter cannot make that
 * assignment. This module only words the answer for the task form and the
 * saved message; the page draws it.
 */
(function (global) {
  'use strict';

  function str(value) {
    return value === undefined || value === null ? '' : String(value).trim();
  }

  /** The answer's payload, with or without the { status, data } envelope. */
  function unwrap(response) {
    var r = response && typeof response === 'object' ? response : {};
    return r.data && typeof r.data === 'object' ? r.data : r;
  }

  /** A new assignee to ask about: someone, and not who it already was. */
  function needsCheck(previousUserId, nextUserId) {
    return Boolean(str(nextUserId)) && str(nextUserId) !== str(previousUserId);
  }

  /**
   * The line under the assignee field, or null when there is nothing to say.
   * @returns {null|{ text: string, blocking: boolean }}
   */
  function noticeFor(response) {
    var preview = unwrap(response);
    if (!preview.share_needed) return null;
    var text = str(preview.notice);
    if (!text) return null;
    return { text: text, blocking: preview.can_assign === false };
  }

  /** The saved message, saying when the matter was shared with the assignee. */
  function savedMessage(base, response) {
    var task = unwrap(response);
    var saved = task && (task.task || task);
    var shared = saved && saved.matter_shared_with;
    var name = shared && str(shared.name);
    return name ? base + ' ' + name + ' can now see this matter.' : base;
  }

  var api = { needsCheck: needsCheck, noticeFor: noticeFor, savedMessage: savedMessage };
  global.LanaTaskAssigneeAccess = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
