/**
 * A sync run's extra counts in plain words, for the sync log view. No DOM.
 *
 * Server contract (LANA-AI connector_sync_logs.metadata):
 * - skipped_files: { reason: count } for files the run did not store.
 *   Reasons: unsupported_type, too_large, no_download_url, unchanged,
 *   already_stored (the last two are also in records_unchanged, so they are
 *   not repeated here). A skip is not a failure. The personal connections list
 *   sends the latest run's counts as last_sync_skipped.
 * - record_details: { listed, fetched, failed, gone, list_continues } when the
 *   package reads each listed record in full.
 */
(function (global) {
  'use strict';

  var SKIP_REASONS = {
    unsupported_type: 'type not supported',
    too_large: 'too large to download during a sync',
    no_download_url: 'no download link'
  };
  // Already in the run's Unchanged count, so not repeated as a skip.
  var COUNTED_AS_UNCHANGED = { unchanged: true, already_stored: true };

  function count(value) {
    var n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  function files(n) {
    return n === 1 ? '1 file' : n + ' files';
  }

  function records(n) {
    return n === 1 ? '1 record' : n + ' records';
  }

  /** "2 files skipped: type not supported", one line per reason with a count. */
  function skippedLines(skipped) {
    if (!skipped || typeof skipped !== 'object') return [];
    return Object.keys(skipped).filter(function (reason) {
      return !COUNTED_AS_UNCHANGED[reason] && count(skipped[reason]) > 0;
    }).map(function (reason) {
      var why = SKIP_REASONS[reason] || 'other reason';
      return files(count(skipped[reason])) + ' skipped: ' + why;
    });
  }

  function recordDetailLines(details) {
    if (!details || typeof details !== 'object') return [];
    var lines = [];
    var listed = count(details.listed);
    if (listed) lines.push(records(listed) + ' listed, ' + count(details.fetched) + ' read in full');
    if (count(details.failed)) lines.push(records(count(details.failed)) + ' could not be read; the next sync tries them again');
    var gone = count(details.gone);
    if (gone) lines.push(gone === 1 ? '1 record was deleted at the source before it could be read'
      : gone + ' records were deleted at the source before they could be read');
    if (details.list_continues === true) lines.push('More records are waiting; the next sync goes on from here');
    return lines;
  }

  /** Every note for one run's metadata, in reading order. */
  function lines(metadata) {
    if (!metadata || typeof metadata !== 'object') return [];
    return recordDetailLines(metadata.record_details).concat(skippedLines(metadata.skipped_files));
  }

  var api = { SKIP_REASONS: SKIP_REASONS, lines: lines, skippedLines: skippedLines, recordDetailLines: recordDetailLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.LanaSyncLogNotes = api;
})(typeof window !== 'undefined' ? window : globalThis);
