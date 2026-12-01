'use strict';

// Which Document Reviewer redlines are flags for the attorney
// (src/js/shared/redline-flag.js), as Chef marks them.

const path = require('path');

const redlineFlag = require(path.join(__dirname, '../../../src/js/shared/redline-flag.js'));

describe('redline flag', () => {
  test('a redline is a flag when Chef marks it one', () => {
    expect(redlineFlag.isFlag({ action: 'flag' })).toBe(true);
    expect(redlineFlag.isFlag({ reason: 'flagged_for_attorney' })).toBe(true);
    expect(redlineFlag.isFlag({ skip_reason: 'flagged_for_attorney' })).toBe(true);
  });

  test('an edit, a leftover for another reason, or nothing is not a flag (control arm)', () => {
    expect(redlineFlag.isFlag({ action: 'edit', proposed_text: 'x' })).toBe(false);
    expect(redlineFlag.isFlag({ reason: 'not_found' })).toBe(false);
    expect(redlineFlag.isFlag({})).toBe(false);
    expect(redlineFlag.isFlag(null)).toBe(false);
  });

  test('the reason Chef gave becomes a sentence; a reviewer note is kept as written', () => {
    expect(redlineFlag.reasonText({ action: 'flag', flag_reason: 'source_conflict_without_governing_record' }))
      .toBe('Another document disagrees with this text, and no record was named as governing it, so the attorney decides.');
    expect(redlineFlag.reasonText({ action: 'flag', flag_reason: 'The deed and letter disagree.' })).toBe('The deed and letter disagree.');
    expect(redlineFlag.reasonText({ action: 'edit', flag_reason: 'no_change_proposed' })).toBe('');
  });

  test('the labels the review lists show', () => {
    expect(redlineFlag.FLAG_LABEL).toBe('Flag for the attorney');
    expect(redlineFlag.WORDING_LABEL).toBe('Suggested wording');
  });
});
