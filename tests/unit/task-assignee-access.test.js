const TA = require('../../src/js/shared/task-assignee-access.js');

describe('task assignee access: what the task form says before saving', () => {
  test('a new assignee is asked about; the same one, or nobody, is not', () => {
    expect(TA.needsCheck(null, 'riley')).toBe(true);
    expect(TA.needsCheck('avery', 'riley')).toBe(true);
    expect(TA.needsCheck('riley', 'riley')).toBe(false);
    expect(TA.needsCheck('riley', '')).toBe(false);
  });

  test('an assignee who cannot see the matter: the server notice, not blocking', () => {
    const notice = "Riley Chen can't see this matter yet. Saving also shares it with Riley Chen.";
    expect(TA.noticeFor({ status: 'success', data: { share_needed: true, can_assign: true, user_name: 'Riley Chen', notice } }))
      .toEqual({ text: notice, blocking: false });
  });

  test('a person who may not share: the refusal, blocking', () => {
    expect(TA.noticeFor({ data: { share_needed: true, can_assign: false, notice: "Riley Chen can't see this matter, and you can't share it with them." } }))
      .toEqual({ text: "Riley Chen can't see this matter, and you can't share it with them.", blocking: true });
  });

  test('control: an assignee who can see the matter gets no notice', () => {
    expect(TA.noticeFor({ data: { share_needed: false, can_assign: true, notice: null } })).toBe(null);
    expect(TA.noticeFor(null)).toBe(null);
  });

  test('the saved message says who can now see the matter, only when it was shared', () => {
    expect(TA.savedMessage('Task updated.', { task: { id: 't1', matter_shared_with: { user_id: 'r', name: 'Riley Chen' } } }))
      .toBe('Task updated. Riley Chen can now see this matter.');
    expect(TA.savedMessage('Task updated.', { data: { id: 't1', matter_shared_with: { name: 'Riley Chen' } } }))
      .toBe('Task updated. Riley Chen can now see this matter.');
    expect(TA.savedMessage('Task updated.', { task: { id: 't1' } })).toBe('Task updated.');
  });
});
