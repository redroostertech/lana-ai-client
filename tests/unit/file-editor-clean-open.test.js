/**
 * Opening a document must not mark its draft dirty: the editor emits
 * review-state events while it sets up (mode switches), and those leave the
 * tracked-change set unchanged. Only a real change schedules an autosave.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../src/js/file-editor.js'), 'utf8');
const start = source.indexOf('  function reviewChangesKey(review, reviewState)');
const end = source.indexOf('  async function revertServerReviewChange(file, row)');

function load() {
  const calls = { scheduled: 0 };
  const review = {
    dirty: false,
    restored: true,
    session: { persistableChanges: (state) => (state && state.revisions) || [] }
  };
  const stubs = {
    serverReview: () => review,
    applyServerReviewToFile: () => {},
    syncOfficeShowChangesControl: () => {},
    renderChrome: () => {},
    renderReviewDock: () => {},
    scheduleServerDraftSave: () => { calls.scheduled += 1; }
  };
  // eslint-disable-next-line no-new-func
  const api = new Function(...Object.keys(stubs), source.slice(start, end) +
    '\nreturn { markReviewClean: markReviewClean, handleServerEmbedEvent: handleServerEmbedEvent };')(...Object.values(stubs));
  return { api, review, calls };
}

describe('File Editor: opening a document is not an edit', () => {
  test('the extracted block holds the clean baseline and the embed handler', () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
  });

  test('a setup event with the saved change set does not mark the draft dirty or save', () => {
    const { api, review, calls } = load();
    api.markReviewClean(review, { revisions: [{ id: 'r1', type: 'insert' }] });
    api.handleServerEmbedEvent({ id: 'doc' }, { revisions: [{ id: 'r1', type: 'insert' }] });
    expect(review.dirty).toBe(false);
    expect(calls.scheduled).toBe(0);
  });

  test('a real change marks the draft dirty and schedules the save', () => {
    const { api, review, calls } = load();
    api.markReviewClean(review, { revisions: [] });
    api.handleServerEmbedEvent({ id: 'doc' }, { revisions: [{ id: 'r2', type: 'delete' }] });
    expect(review.dirty).toBe(true);
    expect(calls.scheduled).toBe(1);
  });

  test('events before the saved draft is restored are not edits', () => {
    const { api, review, calls } = load();
    review.restored = false;
    api.handleServerEmbedEvent({ id: 'doc' }, { revisions: [{ id: 'r4' }] });
    expect(review.dirty).toBe(false);
    expect(calls.scheduled).toBe(0);
  });

  test('a read-only viewer never marks the draft dirty', () => {
    const { api, review, calls } = load();
    api.handleServerEmbedEvent({ id: 'doc', canWrite: false }, { revisions: [{ id: 'r3' }] });
    expect(review.dirty).toBe(false);
    expect(calls.scheduled).toBe(0);
  });
});

describe('File Editor: Change History names who made each change', () => {
  test('the row carries the saved author (metadata, else the edit script)', () => {
    expect(source).toContain("(change && change.edit_script && change.edit_script.author) || ''");
    expect(source).toContain('<div class="office-review-history-row-author">\' + esc(change.meta) + \'</div>');
  });
});
