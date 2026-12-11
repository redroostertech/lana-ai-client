'use strict';

// Approval execution outcome (2026-12-10): an approval whose work did not run
// says so where its state is shown, and one that made a record names it,
// with a link. The wording lives once in shared/approval-detail-view.js
// (outcome) for both the Approvals page and the Ask LANA panel.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const view = require('../../src/js/shared/approval-detail-view.js');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const APPROVAL = '95d2fbae-ec4f-40cd-9538-1edb150c115b';
const FAILED = { status: 'failed', result_refs: [], error: { code: 'hook_failed', message: 'An error stopped the approved work. Ask LANA to do it again.' } };
const executed = (label) => ({ status: 'executed', result_refs: [{ entity: 'matter', id: 'm-1', label }], error: null });
const runtimeApproval = (status, executionResult) => ({ id: APPROVAL, status, source_type: 'intelligence_runtime',
  payload: { capability: 'create_workspace', arguments: { name: 'Estate of A. Sample' } }, ...(executionResult ? { execution_result: executionResult } : {}) });

describe('outcome wording', () => {
  test.each([
    ['executed: the created record\'s own name, with a link', executed('Estate of A. Sample (2)'),
      { ok: true, text: 'Approved. LANA made the workspace "Estate of A. Sample (2)".', viewUrl: '/matters/m-1', entityType: 'workspace' }],
    ['executed with no label: the approved name', executed(null), { ok: true, text: 'Approved. LANA made the workspace "Estate of A. Sample".' }],
    ['failed: says it did not run, with the reason', FAILED, { ok: false, done: true, viewUrl: null, text: 'Approved, but it did not run: An error stopped the approved work. Ask LANA to do it again.' }],
    ['pending', { status: 'pending', result_refs: [], error: null }, { ok: null, done: false, text: 'Approved. LANA is making the change.' }],
    // No outcome recorded (approvals from before outcomes were recorded, and
    // workflow or automation approvals): the decision only, no in-progress claim.
    ['nothing recorded', undefined, { ok: null, text: 'Approved.' }]
  ])('%s', (_name, executionResult, expected) => {
    expect(view.outcome(runtimeApproval('approved', executionResult))).toMatchObject(expected);
  });

  test('an engine tool\'s own record still wins over execution_result (control)', () => {
    const approval = { ...runtimeApproval('approved', FAILED), payload: { execution: { status: 'completed', entity_change: { operation: 'created', entity_type: 'task', label: 'File it', view_url: '/tasks/t-1' } } } };
    expect(view.outcome(approval)).toMatchObject({ ok: true, text: 'Approved. LANA created the task "File it".' });
  });

  test('a declined approval ignores any recorded failure', () => {
    expect(view.outcome(runtimeApproval('rejected', FAILED))).toMatchObject({ text: 'Declined. Nothing was changed.' });
  });
});

describe('Approvals page', () => {
  function boot(afterDecision, postBody) {
    const html = read('approval-detail.html');
    const page = html.slice(html.indexOf('<template id="page-content">') + '<template id="page-content">'.length, html.indexOf('</template>'));
    const dom = new JSDOM(`<!doctype html><body>${page}</body>`, { url: `http://localhost/src/approval-detail.html?id=${APPROVAL}`, runScripts: 'outside-only' });
    const { window } = dom;
    // The page's own script order (approval-detail.html).
    for (const rel of ['js/shared/artifact-reading.js', 'js/shared/approval-detail-view.js']) window.eval(read(rel));
    let current = runtimeApproval('pending');
    window.api = {
      get: jest.fn((url) => Promise.resolve(url.endsWith('/history') ? { history: [] } : { approval: current })),
      post: jest.fn(() => { current = afterDecision; return Promise.resolve(postBody); })
    };
    for (const rel of ['js/time-utils.js', 'js/lex/lex.core.js', 'js/lex/lex.utils.js']) window.eval(read(rel));
    Object.assign(window.Lex, { Toast: { success: jest.fn(), warning: jest.fn(), error: jest.fn() }, Modal: { confirm: jest.fn() } });
    window.eval(read('js/approvals.js'));
    return window;
  }
  const settle = (window) => new Promise((resolve) => window.setTimeout(resolve, 20));

  async function approve(window) {
    await settle(window);
    window.document.getElementById('apdApproveBtn').dispatchEvent(new window.Event('click'));
    await settle(window);
  }

  test('work that did not run: a warning toast and a failed outcome line, not "approved successfully"', async () => {
    const window = boot(runtimeApproval('approved', FAILED), { message: 'Approval request approved', approval: runtimeApproval('approved', FAILED), execution: { status: 'failed', error: FAILED.error } });
    await approve(window);
    expect(window.Lex.Toast.success).not.toHaveBeenCalled();
    expect(window.Lex.Toast.warning).toHaveBeenCalledWith('Approved, but it did not run: An error stopped the approved work. Ask LANA to do it again.');
    const box = window.document.getElementById('apdOutcome');
    expect(box.classList.contains('hidden')).toBe(false);
    expect(box.classList.contains('apd-outcome--failed')).toBe(true);
    expect(box.textContent).toContain('Approved, but it did not run');
    expect(box.querySelector('lex-btn')).toBeNull();
  });

  test('work that ran: the success toast and the created record by name, with its link (control)', async () => {
    const done = runtimeApproval('approved', executed('Estate of <b>A</b>'));
    const window = boot(done, { message: 'Approval request approved', approval: done });
    await approve(window);
    expect(window.Lex.Toast.success).toHaveBeenCalled();
    expect(window.Lex.Toast.warning).not.toHaveBeenCalled();
    const box = window.document.getElementById('apdOutcome');
    expect(box.classList.contains('apd-outcome--ok')).toBe(true);
    // Server text is text, never markup.
    expect(box.querySelector('b')).toBeNull();
    expect(box.textContent).toContain('"Estate of <b>A</b>"');
    expect(box.querySelector('lex-btn').textContent).toBe('Open workspace');
  });
});
