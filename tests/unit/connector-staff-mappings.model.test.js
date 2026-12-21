/**
 * Connector viewer "Staff" panel model: the backend's staff mappings payload
 * shaped for display, and the bodies built back from an admin's pick. The
 * panel is hidden when the connection names no staff.
 */
const model = require('../../src/js/connector-staff-mappings.model');

const PAYLOAD = {
  staff: [
    { external_id: 'P2', display_name: 'Sue S', email: 'sue@x.test', matters: 2, mapped_user_id: null, matched_user: null, matched_by: null, reason: 'assignee_no_user', would_open: 0 },
    { external_id: 'P4', display_name: null, email: null, matters: 0, mapped_user_id: 'u-gone', matched_user: null, matched_by: null, reason: 'assignee_no_user', would_open: 0 },
    { external_id: 'P1', display_name: 'Sam S', email: 'sam@x.test', matters: 1, mapped_user_id: null, matched_user: { id: 'u1', name: 'Sam Staff', email: 'sam@x.test' }, matched_by: 'email', reason: null, would_open: 1 },
    { external_id: 'P3', display_name: 'Ann', email: 'ann@x.test', matters: 1280, mapped_user_id: 'u3', matched_user: { id: 'u3', name: null, email: 'a@lana.test' }, matched_by: 'mapping', reason: null, would_open: 0 },
    { external_id: '', display_name: 'dropped' }
  ]
};

describe('connector staff mappings model', () => {
  test('maps each staff row, keeps the backend order, and says why nobody matched', () => {
    const view = model.toPanelView(PAYLOAD);
    expect(view.staff.map((row) => row.externalId)).toEqual(['P2', 'P4', 'P1', 'P3']);
    const [sue, gone, sam, ann] = view.staff;
    expect(sue).toMatchObject({
      name: 'Sue S', email: 'sue@x.test', matters: 2, mattersText: '2 matters', matchedUser: null, mapped: false,
      status: { tone: 'unmatched', text: 'No active LANA user has this email' }, pickerPlaceholder: 'Pick a person'
    });
    expect(gone).toMatchObject({ name: 'P4', mattersText: 'No matters name them now', mapped: true, mappedUserId: 'u-gone',
      status: { tone: 'unmatched', text: 'The person picked is no longer active' } });
    expect(sam).toMatchObject({ mattersText: '1 matter', matchedUser: { id: 'u1', name: 'Sam Staff' }, status: { tone: 'matched', text: 'Matched by email' }, wouldOpen: 1,
      pickerPlaceholder: 'Override the email match' });
    expect(ann).toMatchObject({ matchedUser: { id: 'u3', name: 'a@lana.test' }, mapped: true, status: { tone: 'mapped', text: 'Matched by an admin' },
      mattersText: '1,280 matters', pickerPlaceholder: 'Pick a person' });
  });

  test('no staff (or a refused load) means no panel', () => {
    expect(model.toPanelView({ staff: [] })).toBeNull();
    expect(model.toPanelView(null)).toBeNull();
  });

  test('the picker lists the firm\'s active people by name, with a blank first', () => {
    const options = model.userOptions({ users: [
      { id: 'u2', first_name: 'Zed', last_name: 'Z', email: 'zed@x.test', is_active: true },
      { id: 'u3', email: 'off@x.test', is_active: false },
      { id: 'u1', full_name: 'Amy A', email: 'amy@x.test' },
      { id: 'u4', email: 'gone@x.test', deleted_at: '2026-01-01' }
    ] });
    expect(options).toEqual([
      { value: '', label: 'Pick a person' },
      { value: 'u1', label: 'Amy A (amy@x.test)' },
      { value: 'u2', label: 'Zed Z (zed@x.test)' }
    ]);
  });

  test('bodies, preview path and words', () => {
    const row = { externalId: 'P/1 &x' };
    expect(model.buildSetBody(row, 'u1')).toEqual({ external_id: 'P/1 &x', user_id: 'u1' });
    expect(model.buildClearBody(row)).toEqual({ external_id: 'P/1 &x' });
    expect(model.previewPath('/base', row, 'u1')).toBe('/base/preview?external_id=P%2F1%20%26x&user_id=u1');
    expect(model.wouldOpenText(0)).toBe('Opens no new matters');
    expect(model.wouldOpenText(1)).toBe('Opens 1 matter to them');
    expect(model.wouldOpenText(4)).toBe('Opens 4 matters to them');
    expect(model.wouldOpenText(2412)).toBe('Opens 2,412 matters to them');
    expect(model.savedText({ sync: { applied: true } })).toBe('Saved. Their matters are open to them now.');
    expect(model.savedText({ sync: { applied: true } }, true)).toBe('Cleared. Their matters follow the email match again.');
    expect(model.savedText({ sync: { applied: false } })).toBe('Saved. It applies at the next sync of this connection.');
  });
});
