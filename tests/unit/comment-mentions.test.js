// @mentions in File Editor review comments, and the draft-collaboration
// helpers in the review service (stale saves, a teammate's saves, labels).
const fs = require('fs');
const path = require('path');

const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
const window = dom.window;
const document = window.document;
window.eval(fs.readFileSync(path.join(__dirname, '../../src/js/file-editor/comment-mentions.js'), 'utf8'));
const M = window.LanaCommentMentions;
const Review = require('../../src/js/services/document-review-api.service.js');

const MORGAN = { id: 'u-morgan', label: 'Morgan Park', email: 'morgan.park@firm.example' };
const RILEY = { id: 'u-riley', label: 'Riley Chen', email: 'riley.chen@firm.example' };

describe('comment mention text helpers', () => {
  test('the "@query" at the caret is found only at a word start', () => {
    expect(M.mentionQueryAt('Please check @Mor', 17)).toEqual({ start: 13, query: 'Mor' });
    expect(M.mentionQueryAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(M.mentionQueryAt('mail me at a@b', 14)).toBeNull();
    expect(M.mentionQueryAt('done @x\nnext', 12)).toBeNull();
  });

  test('choosing a person writes "@Name " in place of the query', () => {
    expect(M.insertMention('Hi @Mo there', 3, 6, 'Morgan Park')).toEqual({ text: 'Hi @Morgan Park there', caret: 16 });
  });

  test('only people still named in the text are mentioned, once each', () => {
    expect(M.mentionIds('@Morgan Park and @Morgan Park, see this', [MORGAN, RILEY])).toEqual(['u-morgan']);
    expect(M.mentionIds('no names left', [MORGAN])).toEqual([]);
  });

  test('people match on the start of a name or email word', () => {
    expect(M.filterPeople([MORGAN, RILEY], 'pa').map((p) => p.id)).toEqual(['u-morgan']);
    expect(M.filterPeople([MORGAN, RILEY], 'ri').map((p) => p.id)).toEqual(['u-riley']);
    expect(M.filterPeople([MORGAN, RILEY], '')).toHaveLength(2);
  });

  test('mentioned names are highlighted and the rest of the text is escaped', () => {
    expect(M.mentionHtml('<b>@Morgan Park</b> ok', ['Morgan Park']))
      .toBe('&lt;b&gt;<span class="office-comment-mention">@Morgan Park</span>&lt;/b&gt; ok');
  });

  test('typing @ in a comment box lists people; Enter picks one and records the mention', async () => {
    document.body.innerHTML = '<textarea id="t"></textarea>';
    const t = document.getElementById('t');
    const box = M.attach(t, { people: () => Promise.resolve([MORGAN, RILEY]) });
    t.value = 'Can you confirm this, @mor';
    t.setSelectionRange(t.value.length, t.value.length);
    t.dispatchEvent(new window.Event('input'));
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelectorAll('.office-comment-mention-option')).toHaveLength(1);
    t.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(t.value).toBe('Can you confirm this, @Morgan Park ');
    expect(box.mentions()).toEqual(['u-morgan']);
    expect(document.querySelector('.office-comment-mention-list').hidden).toBe(true);
  });
});

describe('draft collaboration helpers', () => {
  test('a save sends the updated_at it last read', async () => {
    const patch = jest.fn().mockResolvedValue({ data: { id: 'b1' } });
    await Review.saveDraftBatch({
      api: { patch }, matterId: 'm1', documentId: 'd1',
      batch: { id: 'b1', status: 'draft', updated_at: '2026-12-09T21:00:00.123Z' },
      payload: { changes: [] }
    });
    expect(patch.mock.calls[0][1]).toEqual({ changes: [], expected_updated_at: '2026-12-09T21:00:00.123Z' });
  });

  test('a 409 draft_changed is recognised; other 409s are not', () => {
    expect(Review.isDraftChangedError({ status: 409, data: { error: { code: 'CONFLICT', details: { reason: 'draft_changed' } } } })).toBe(true);
    expect(Review.isDraftChangedError({ status: 409, data: { error: { code: 'CONFLICT' } } })).toBe(false);
  });

  test('a newer draft saved by someone else is reported; my own save is not', async () => {
    const known = { id: 'b1', status: 'draft', updated_at: '2026-12-09T21:00:00.000Z' };
    const newer = { id: 'b1', status: 'draft', updated_at: '2026-12-09T21:01:00.000Z', updated_by: 'u-morgan' };
    const api = { get: jest.fn().mockResolvedValue({ data: [newer] }) };
    await expect(Review.draftSavedByOthers({ api, matterId: 'm', documentId: 'd', known, viewerId: 'u-avery' }))
      .resolves.toEqual({ changed: true, batch: newer });
    await expect(Review.draftSavedByOthers({ api, matterId: 'm', documentId: 'd', known, viewerId: 'u-morgan' }))
      .resolves.toMatchObject({ changed: false });
    api.get.mockResolvedValue({ data: [{ ...known, updated_by: 'u-morgan' }] });
    await expect(Review.draftSavedByOthers({ api, matterId: 'm', documentId: 'd', known, viewerId: 'u-avery' }))
      .resolves.toMatchObject({ changed: false });
  });

  test('edit-script operation names read as words', () => {
    expect(Review.changeLabel({ operation: 'replaceText' })).toBe('Replacement');
    expect(Review.changeLabel({ operation: 'insertText' })).toBe('Insertion');
    expect(Review.changeLabel({ operation: 'setParagraphStyle' })).toBe('Set paragraph style');
  });
});
