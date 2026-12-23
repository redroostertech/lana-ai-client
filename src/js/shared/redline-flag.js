/**
 * redline-flag.js
 * Tells a Document Reviewer redline that is a flag for the attorney apart
 * from an edit. Chef decides which is which (LANA-AI @agents
 * document-reviewer-redline-policy.js): a redline carries action 'edit' or
 * 'flag', and a flag that reaches the redline intake is skipped with reason
 * 'flagged_for_attorney'. A flag keeps its suggested wording for the attorney
 * but is never a tracked change, so it is never offered as Accept or Apply.
 *
 * Public API (window.LanaRedlineFlag, or module.exports in Node):
 *   - FLAG_LABEL, WORDING_LABEL, CURRENT_LABEL
 *   - isFlag(redline)     -> boolean (artifact content, intake entry or batch leftover)
 *   - reasonText(redline) -> why it is a flag, as a sentence ('' when none is known)
 */

(function (global) {
  'use strict';

  var FLAG_LABEL = 'Flag for the attorney';
  var WORDING_LABEL = 'Suggested wording';
  var CURRENT_LABEL = 'Current language';
  var FLAGGED_FOR_ATTORNEY = 'flagged_for_attorney';

  var FLAG_REASONS = {
    reviewer_flagged: 'The reviewer flagged this for the attorney to decide.',
    no_change_proposed: 'The suggested wording is the same as the current text, so there is nothing to change.',
    source_conflict_without_governing_record: 'Another document disagrees with this text, and no record was named as governing it, so the attorney decides.'
  };

  function isFlag(redline) {
    if (!redline || typeof redline !== 'object') return false;
    return redline.action === 'flag'
      || redline.reason === FLAGGED_FOR_ATTORNEY
      || redline.skip_reason === FLAGGED_FOR_ATTORNEY;
  }

  function reasonText(redline) {
    if (!isFlag(redline)) return '';
    var reason = String(redline.flag_reason || '').trim();
    if (!reason) return '';
    return FLAG_REASONS[reason] || reason;
  }

  var api = {
    FLAG_LABEL: FLAG_LABEL,
    WORDING_LABEL: WORDING_LABEL,
    CURRENT_LABEL: CURRENT_LABEL,
    FLAGGED_FOR_ATTORNEY: FLAGGED_FOR_ATTORNEY,
    isFlag: isFlag,
    reasonText: reasonText
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaRedlineFlag = api;
})(typeof window !== 'undefined' ? window : globalThis);
