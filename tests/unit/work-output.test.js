/**
 * src/js/shared/work-output.js: what an output card shows and asks for (E6 f).
 * The server decides approval, access and what may be saved; this module
 * only words the server's answer and names the actions.
 */
const wo = require('../../src/js/shared/work-output.js');

const resolved = (over = {}) => Object.assign({
  reference: { kind: 'automation_artifact', id: 'a1', matter_id: 'MATT-9', revision: '2026-12-12T16:33:48.485Z' },
  title: 'Intake letter',
  sources: [],
  approval: { status: 'not_required' },
  remaining_work: [],
  destinations: []
}, over);

describe('reference', () => {
  test('names the output by kind, id and matter, nothing else', () => {
    expect(wo.reference('agent_artifact', 'x1', 'M-1')).toEqual({ kind: 'agent_artifact', id: 'x1', matter_id: 'M-1' });
  });
});

describe('approval words', () => {
  test.each([
    ['awaiting_approval', 'Awaiting approval'],
    ['pending', 'Awaiting approval'],
    ['not_required', 'No approval needed'],
    ['approved', 'Approved'],
    ['rejected', 'Rejected'],
    ['failed_to_apply', 'Approved, applying it failed'],
    [undefined, 'Approval not recorded']
  ])('%s reads "%s"', (status, words) => {
    expect(wo.approvalText(status)).toBe(words);
  });

  test('a pending output is never worded as approved', () => {
    for (const status of ['pending', 'awaiting_approval', 'rejected', 'cancelled', 'expired', undefined]) {
      expect(wo.approvalText(status)).not.toMatch(/^Approved/);
    }
  });
});

describe('summary rows', () => {
  test('a finished output with nothing attached shows where it came from and its approval', () => {
    expect(wo.summaryRows(resolved())).toEqual([
      { label: 'From', value: 'Automation output' },
      { label: 'Approval', value: 'No approval needed', tone: 'neutral' }
    ]);
  });

  test('a partial, pending output shows what is still to do, its sources and where it went', () => {
    const rows = wo.summaryRows(resolved({
      approval: { status: 'awaiting_approval' },
      remaining_work: ['send_letter', 'create_task'],
      sources: [{ id: 'd1' }, { id: 'd2' }],
      reference: { kind: 'agent_artifact', id: 'a1', matter_id: 'M' },
      destinations: [{ kind: 'task', link: 'attached_to' }, { kind: 'document', link: 'saved_as' }, { kind: 'task', link: 'attached_to' }]
    }));
    expect(rows).toEqual([
      { label: 'From', value: 'Agent output' },
      { label: 'Approval', value: 'Awaiting approval', tone: 'warning' },
      { label: 'Still to do', value: 'send_letter, create_task' },
      { label: 'Sources', value: '2 sources' },
      { label: 'Attached to', value: '2 tasks' },
      { label: 'Saved as', value: '1 document' }
    ]);
  });

  test('a rejected output is marked as a problem', () => {
    expect(wo.summaryRows(resolved({ approval: { status: 'rejected' } }))[1]).toEqual({ label: 'Approval', value: 'Rejected', tone: 'danger' });
  });
});

describe('actions', () => {
  test('every card offers the same six actions, in order', () => {
    expect(wo.ACTIONS.map((action) => action.value)).toEqual(['open', 'attach', 'use-agent', 'use-automation', 'save', 'share']);
    expect(wo.ACTIONS.map((action) => action.label)).toEqual(['Open', 'Attach to task', 'Use in an agent', 'Use in an automation', 'Save to Documents', 'Share']);
  });
});

describe('server answers', () => {
  test.each([
    [{ data: { error: { message: 'This output is still waiting for approval.' } } }, 'This output is still waiting for approval.'],
    [{ data: { detail: 'This write needs an Idempotency-Key header.' } }, 'This write needs an Idempotency-Key header.'],
    [{ message: 'Network down' }, 'Network down'],
    [null, 'Something went wrong. Try again.']
  ])('the person sees the server\'s own words (%#)', (error, words) => {
    expect(wo.errorText(error)).toBe(words);
  });
});

describe('retry keys', () => {
  test('a new action gets a new UUID key', () => {
    const a = wo.newKey();
    const b = wo.newKey();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });
});

describe('what each action asks for', () => {
  test.each([
    ['attach', 'tasks', 'Attach'],
    ['use-agent', 'agents', 'Start run'],
    ['use-automation', 'automations', 'Start run'],
    ['share', 'members', 'Share'],
    ['save', null, 'Save']
  ])('%s picks from %s and confirms with "%s"', (action, picker, confirmText) => {
    const plan = wo.actionPlan(action);
    expect(plan.picker).toBe(picker);
    expect(plan.confirmText).toBe(confirmText);
    expect(plan.heading).toBeTruthy();
  });

  test('reusing an output says the new run asks for approval again', () => {
    expect(wo.actionPlan('use-agent').intro).toMatch(/approval/i);
    expect(wo.actionPlan('use-automation').intro).toMatch(/approval/i);
  });

  test('open needs no dialog of its own', () => {
    expect(wo.actionPlan('open')).toBeNull();
  });
});

describe('picker lists from the server\'s answers', () => {
  test('tasks by id and title', () => {
    expect(wo.pickerOptions('tasks', { tasks: [{ id: 't1', title: 'Call client' }, { id: 't2' }] }))
      .toEqual([{ value: 't1', label: 'Call client' }, { value: 't2', label: 'Untitled task' }]);
  });
  test('agents by slug', () => {
    expect(wo.pickerOptions('agents', { agents: [{ slug: 'ai-paralegal', name: 'AI Paralegal', id: 'x' }] }))
      .toEqual([{ value: 'ai-paralegal', label: 'AI Paralegal' }]);
  });
  test('automations by the automation\'s own id, which execute looks up', () => {
    expect(wo.pickerOptions('automations', { automations: [{ matter_automation_id: 'link', automation_id: 'a1', automation_name: 'Intake' }] }))
      .toEqual([{ value: 'a1', label: 'Intake' }]);
  });
  test('members by full name', () => {
    expect(wo.pickerOptions('members', { users: [{ id: 'u1', full_name: 'Pat Lee', email: 'p@x.test' }, { id: 'u2', first_name: 'Sam', last_name: 'Ray' }] }))
      .toEqual([{ value: 'u1', label: 'Pat Lee' }, { value: 'u2', label: 'Sam Ray' }]);
  });
  test('a missing or odd answer gives an empty list', () => {
    expect(wo.pickerOptions('tasks', null)).toEqual([]);
    expect(wo.pickerOptions('agents', { agents: 'nope' })).toEqual([]);
  });
});

describe('result words', () => {
  test.each([
    ['attach', {}, 'Call client', 'Attached to "Call client".'],
    ['save', {}, '', 'Saved to Documents.'],
    ['use-agent', {}, 'AI Paralegal', 'Started AI Paralegal with this output. It asks for approval again before acting.'],
    ['use-automation', {}, 'Intake', 'Started Intake with this output. It asks for approval again before acting.'],
    ['share', { delivered: true }, 'Pat Lee', 'Shared with Pat Lee.'],
    ['share', { delivered: false }, 'Pat Lee', 'Pat Lee has these notices turned off, so it was not delivered.']
  ])('%s says what happened (%#)', (action, result, label, words) => {
    expect(wo.successText(action, result, label)).toBe(words);
  });
});
