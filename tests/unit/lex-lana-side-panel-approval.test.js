'use strict';

// A pending approval in the Ask LANA Outputs card is decided in place
// (Approve / Decline through the same approvals API the approvals pages use),
// not by navigating away; the outcome the server recorded (the task it made,
// with a link) shows in the card and in the thread. A double click decides once.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', rel), 'utf8');

const CONV = '64b8f450-c09c-4277-af16-7c7d206fb86b';
const APPROVAL = '95d2fbae-ec4f-40cd-9538-1edb150c115b';

function boot() {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/src/dashboard.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  for (const rel of ['js/time-utils.js', 'js/lex/lex.core.js', 'js/lex/lex.utils.js', 'js/lex/chat/lex-chat.format.js', 'js/lex/chat/lex-chat.message.js',
    'js/lex/chat/lex-chat.conversations-api.js', 'js/shared/approval-detail-view.js', 'js/lex/components/chat/lex-lana-side-panel.data.js',
    'js/lex/components/chat/lex-lana-side-panel.js']) {
    window.eval(read(rel));
  }
  return window;
}

const OUTPUTS = {
  items: [{ id: APPROVAL, kind: 'approval', label: 'Approve: create a task on a matter', status: 'pending',
    matter_id: 'm-uuid', view_url: `/approvals/${APPROVAL}`, created_at: '2026-12-01T22:09:06.000Z', capability: 'create_matter_task' }],
  totals: { items: 1, documents: 0, drafts: 0, entity_changes: 0, approvals: 1 }
};

const decided = (status, execution) => ({ approval: { id: APPROVAL, status, payload: execution ? { execution } : {} } });
const DONE = {
  executor: 'chef', status: 'completed', ok: true,
  entity_change: { operation: 'created', entity_type: 'task', entity_id: 'task-1', label: 'Follow up on missing client deliverables', matter_id: 'MATT-00025', view_url: '/matters/MATT-00025/tasks/task-1' }
};

const wait = (window, ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
const settle = async (window) => { await wait(window, 300); await wait(window, 0); };

function mount(approvalAfter) {
  const window = boot();
  const document = window.document;
  let current = decided('pending');
  window.api = {
    get: jest.fn((url) => {
      if (url.indexOf('/outputs') !== -1) return Promise.resolve(OUTPUTS);
      if (url.indexOf(`/api/v1/approvals/${APPROVAL}`) !== -1) return Promise.resolve(current);
      return Promise.resolve({});
    }),
    post: jest.fn(() => { current = approvalAfter; return Promise.resolve({ approval: { id: APPROVAL } }); })
  };
  window.Lex.Nav = { go: jest.fn() };
  const chat = document.createElement('div');
  chat.conversationId = CONV;
  chat.insertComponent = jest.fn((tag, attributes) => {
    const el = document.createElement(tag);
    Object.keys(attributes || {}).forEach((key) => el.setAttribute(key, attributes[key]));
    chat.appendChild(el);
    return el;
  });
  document.body.appendChild(chat);
  const side = document.createElement('lex-lana-side-panel');
  document.body.appendChild(side);
  side.attachChat(chat);
  side.setActive(true);
  return { window, side, chat };
}

const decideButton = (side, which) => side.querySelector(`[data-card="outputs"] [data-decide="${which}"]`);

test('Approve decides in place once, then shows the task it made, with a link, in the card and the thread', async () => {
  const { window, side, chat } = mount(decided('approved', DONE));
  await settle(window);
  expect(decideButton(side, 'approve')).not.toBeNull();

  decideButton(side, 'approve').click();
  // A second click while the first is out sends nothing more (the buttons are disabled and the state is busy).
  if (decideButton(side, 'approve')) decideButton(side, 'approve').click();
  await settle(window);

  expect(window.api.post).toHaveBeenCalledTimes(1);
  expect(window.api.post).toHaveBeenCalledWith(`/api/v1/approvals/${APPROVAL}/approve`, { comments: 'Approved in LANA chat' });
  // It decided; it did not navigate to the approval page.
  expect(window.Lex.Nav.go).not.toHaveBeenCalledWith('approval-detail.html', expect.anything());

  const outcome = side.querySelector('[data-card="outputs"] .llsp-outcome');
  expect(outcome.textContent).toContain('Approved. LANA created the task "Follow up on missing client deliverables".');
  expect(decideButton(side, 'approve')).toBeNull();
  outcome.querySelector('.llsp-outcome-open').click();
  expect(window.Lex.Nav.go).toHaveBeenCalledWith('workspace-details.html', { params: { id: 'MATT-00025', task: 'task-1' }, context: { matterId: 'MATT-00025' } });

  const line = chat.querySelector('.lex-chat-approval-outcome');
  expect(line.textContent).toContain('Approved. LANA created the task "Follow up on missing client deliverables".');
  expect(line.querySelector('lex-btn').textContent).toBe('Open task');
});

test('an approval the chat shows as a card is decided through the card, not the approvals API', async () => {
  const { window, side, chat } = mount(decided('approved', DONE));
  await settle(window);
  chat.decideRuntimeApproval = jest.fn(() => true);
  decideButton(side, 'approve').click();
  await settle(window);
  expect(chat.decideRuntimeApproval).toHaveBeenCalledWith(APPROVAL, 'approve');
  expect(window.api.post).not.toHaveBeenCalled();
});

test('Decline rejects in place and says nothing changed', async () => {
  const { window, side, chat } = mount(decided('rejected'));
  await settle(window);
  decideButton(side, 'reject').click();
  await settle(window);
  expect(window.api.post).toHaveBeenCalledWith(`/api/v1/approvals/${APPROVAL}/reject`, { comments: 'Declined in LANA chat' });
  expect(side.querySelector('[data-card="outputs"] .llsp-outcome').textContent).toBe('Declined. Nothing was changed.');
  expect(chat.querySelector('.lex-chat-approval-outcome lex-btn')).toBeNull();
});

test('decided elsewhere first: the stored outcome is shown, not an error', async () => {
  const window = boot();
  const D = window.Lex.Chat.SidePanelData;
  const api = {
    post: jest.fn(() => Promise.reject(new Error('Only pending approvals can be approved'))),
    get: jest.fn(() => Promise.resolve(decided('approved', DONE)))
  };
  const outcome = await D.decideApproval(api, APPROVAL, 'approve');
  expect(outcome).toMatchObject({ done: true, ok: true, viewUrl: '/matters/MATT-00025/tasks/task-1' });
  // Control arm: a failure while it is still pending is a real failure.
  const pendingApi = { post: api.post, get: jest.fn(() => Promise.resolve(decided('pending'))) };
  await expect(D.decideApproval(pendingApi, APPROVAL, 'approve')).rejects.toThrow('Only pending approvals can be approved');
});

test('approvalOutcome words what the server recorded', () => {
  const D = boot().Lex.Chat.SidePanelData;
  expect(D.approvalOutcome(decided('approved').approval).text).toBe('Approved.');
  expect(D.approvalOutcome(decided('approved', { status: 'running' }).approval).text).toBe('Approved. LANA is making the change.');
  expect(D.approvalOutcome(decided('approved', { status: 'failed', error: { message: 'The matter is closed.' } }).approval))
    .toMatchObject({ ok: false, text: 'Approved, but the change did not go through. The matter is closed.' });
  expect(D.approvalOutcome(decided('expired').approval).text).toBe('This approval expired. Nothing was changed.');
  // An assignment that shared the matter with its assignee says so; one that did not, nothing more.
  const shared = { ...DONE, entity_change: { ...DONE.entity_change, operation: 'updated', shared_with: 'Riley Chen' } };
  expect(D.approvalOutcome(decided('approved', shared).approval).text)
    .toBe('Approved. LANA updated the task "Follow up on missing client deliverables". It also shared this matter with Riley Chen.');
  expect(D.approvalOutcome(decided('approved', DONE).approval).text).toBe('Approved. LANA created the task "Follow up on missing client deliverables".');
});
