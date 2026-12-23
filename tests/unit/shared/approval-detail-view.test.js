'use strict';

// The Approvals detail page in plain words (src/js/shared/approval-detail-view.js):
// names from Chef, the decision instead of a countdown once decided, history
// read from the { history } response.

const path = require('path');

const view = require(path.join(__dirname, '../../../src/js/shared/approval-detail-view.js'));

const TRUST = 'ba8970a0-95b8-4170-9813-d1ad9ad8b00f';
const fmt = {
  date: (iso) => 'on ' + iso,
  sourceLabel: (type) => ({ document_edit_batch_release: 'Document release' })[type] || null,
  runHref: (id) => 'agents/index.html#run/' + id,
  workspaceHref: (id) => 'workspace-details.html?id=' + id
};

function agentApproval(overrides) {
  return Object.assign({
    id: 'a-1',
    source_type: 'agent_artifact',
    source_id: 'art-1',
    status: 'approved',
    priority: 'normal',
    matter_id: 'm-1',
    matter_name: 'Ellis Estate Plan',
    requester_name: 'Avery Whitfield',
    assigned_to_name: null,
    decided_by_name: 'Avery Whitfield',
    decided_at: '2026-12-09T19:02:54Z',
    expires_at: '2026-12-10T12:06:47Z',
    created_at: '2026-12-08T12:06:47Z',
    document_names: { [TRUST]: 'Ellis-Revocable-Trust-DRAFT-1.docx' },
    payload: { kind: 'redline', run_id: 'run-9', artifact_id: 'art-1', content: { document_id: TRUST } }
  }, overrides || {});
}

const rowMap = (rows) => Object.fromEntries(rows.map((r) => [r.label, r]));

describe('approval detail view', () => {
  test('agent work reads as Agent work with its kind as the tag', () => {
    expect(view.sourceWords(agentApproval())).toBe('Agent work');
    expect(view.headerTag(agentApproval())).toBe('Redline');
    expect(view.headerTag({ source_type: 'document_edit_batch_release' }, fmt.sourceLabel)).toBe('Document release');
    expect(view.headerTag({ source_type: 'some_new_type' }, fmt.sourceLabel)).toBe('Some new type');
  });

  test('detail rows name the requester, link the run and workspace, name the document, and hide ids', () => {
    const rows = view.detailRows(agentApproval(), fmt);
    const m = rowMap(rows);
    expect(m['Requested by'].value).toBe('Avery Whitfield');
    expect(m['Assigned to'].value).toBe('Unassigned');
    expect(m.Source.value).toBe('Agent work');
    expect(m['Kind of work'].value).toBe('Redline');
    expect(m['Agent run']).toEqual({ label: 'Agent run', value: 'Open the run', href: 'agents/index.html#run/run-9' });
    expect(m.Workspace).toEqual({ label: 'Workspace', value: 'Ellis Estate Plan', href: 'workspace-details.html?id=m-1' });
    expect(m.Document.value).toBe('Ellis-Revocable-Trust-DRAFT-1.docx');
    expect(m['Source ID']).toBeUndefined();
    const values = rows.map((r) => r.value).join(' ');
    expect(values).not.toContain('art-1');
    expect(values).not.toContain(TRUST);
  });

  test('once decided it shows the decision, who and when, not the expiry', () => {
    const m = rowMap(view.detailRows(agentApproval(), fmt));
    expect(m.Decision.value).toBe('Approved by Avery Whitfield, on 2026-12-09T19:02:54Z');
    expect(m.Expires).toBeUndefined();
  });

  test('while pending it shows when it expires and no decision', () => {
    const m = rowMap(view.detailRows(agentApproval({ status: 'pending', decided_by_name: null, decided_at: null }), fmt));
    expect(m.Expires.value).toBe('on 2026-12-10T12:06:47Z');
    expect(m.Decision).toBeUndefined();
  });

  test('an assigned role reads in words; no requester reads as LANA', () => {
    const m = rowMap(view.detailRows(agentApproval({ requester_name: null, assigned_role: 'org_admin' }), fmt));
    expect(m['Assigned to'].value).toBe('Anyone with the org admin role');
    expect(m['Requested by'].value).toBe('LANA');
  });

  test('history reads the { history } response Chef answers (regression: the page read res.data and showed none)', () => {
    const entries = view.historyEntries({ history: [
      { from_status: null, to_status: 'pending', changed_by_name: 'Avery Whitfield', comments: 'Approval request created', created_at: 't1' },
      { from_status: 'pending', to_status: 'approved', changed_by_name: 'Avery Whitfield', comments: null, created_at: 't2' },
      { from_status: 'approved', to_status: 'approved', changed_by_name: null, comments: 'Applied', created_at: 't3' }
    ] });
    expect(entries).toEqual([
      { action: 'Requested', tone: 'created', actor: 'Avery Whitfield', at: 't1', comment: 'Approval request created' },
      { action: 'Approved', tone: 'approved', actor: 'Avery Whitfield', at: 't2', comment: '' },
      { action: 'Updated', tone: 'updated', actor: 'LANA', at: 't3', comment: 'Applied' }
    ]);
  });

  test('history tolerates an empty or unexpected response', () => {
    expect(view.historyEntries(null)).toEqual([]);
    expect(view.historyEntries({ history: null })).toEqual([]);
  });
});
