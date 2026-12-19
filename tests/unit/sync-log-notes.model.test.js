'use strict';

// A sync run's skipped files and record details, in plain words for the
// connector's sync log. The server saves them as sync log metadata
// (skipped_files, record_details); before this they were only in Raw JSON.

const fs = require('fs');
const path = require('path');
const notes = require('../../src/js/shared/sync-log-notes.model');

describe('sync log notes', () => {
  test('skipped files, one line per reason, in plain words', () => {
    expect(notes.lines({ skipped_files: { unsupported_type: 2, too_large: 1, no_download_url: 3 } })).toEqual([
      '2 files skipped: type not supported',
      '1 file skipped: too large to download during a sync',
      '3 files skipped: no download link'
    ]);
  });

  test('unchanged files are in the Unchanged count already, so not repeated', () => {
    expect(notes.lines({ skipped_files: { unchanged: 40, already_stored: 2, unsupported_type: 1 } })).toEqual(['1 file skipped: type not supported']);
  });

  test('a reason the app does not know yet still shows, and zero counts do not', () => {
    expect(notes.lines({ skipped_files: { new_reason: 1, too_large: 0 } })).toEqual(['1 file skipped: other reason']);
  });

  test('record details', () => {
    expect(notes.lines({ record_details: { listed: 50, fetched: 47, failed: 2, gone: 1, list_continues: true } })).toEqual([
      '50 records listed, 47 read in full',
      '2 records could not be read; the next sync tries them again',
      '1 record was deleted at the source before it could be read',
      'More records are waiting; the next sync goes on from here'
    ]);
  });

  test('several deleted records', () => {
    expect(notes.recordDetailLines({ listed: 5, fetched: 2, gone: 3 })).toContain('3 records were deleted at the source before they could be read');
  });

  test.each([[null], [undefined], [{}], [{ skipped_files: 'x', record_details: 3 }], [{ api_calls: [] }]])('nothing to say for %j', (metadata) => {
    expect(notes.lines(metadata)).toEqual([]);
  });
});

describe('connector viewer: the sync log drawer shows the notes', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../src/integrations/connector-viewer.html'), 'utf8');
  test('the model is loaded and its lines are drawn, escaped', () => {
    expect(html).toContain('<script src="../js/shared/sync-log-notes.model.js"></script>');
    expect(html).toMatch(/const notes = window\.LanaSyncLogNotes\.lines\(metadata\);/);
    expect(html).toMatch(/notes\.map\(\(note\) => `<li>\$\{escapeHtml\(note\)\}<\/li>`\)/);
  });
});
