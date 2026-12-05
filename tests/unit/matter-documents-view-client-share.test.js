'use strict';

/**
 * Matter documents menu: "Send to client" replaces the metadata-only
 * "Request Signatures" and "Mark Signed", and each Word or PDF row shows its
 * newest client share's status from GET /documents/:id/client-shares.
 * Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '../../src/js', rel), 'utf8');
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };

const file = (id, overrides) => ({
  id,
  filename: id + '.docx',
  content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  file_size: 1681,
  created_at: '2026-10-20T12:00:00.000Z',
  status: 'completed',
  processing_status: 'completed',
  metadata: { source: 'doc_studio', signature_workflow: { status: 'requested' } },
  ...overrides
});

async function mount({ files, shares = {}, withShare = true }) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(read('time-utils.js'));
  if (withShare) {
    w.eval(read('shared/client-share.js'));
    w.eval(read('components/client-share.js'));
  }
  w.eval(read('components/matter-documents-view.js'));
  const api = {
    getClientShares: jest.fn((id) => Promise.resolve({ data: { shares: shares[id] || [] } })),
  };
  const root = w.document.getElementById('root');
  w.MatterDocumentsView.mount(root, { matterId: 'MATT-1', files, api, enableSearch: false, enableDocStudio: false, enableWorkflow: true });
  await settle();
  return { w, root, api };
}

const menuLabels = (root, id) => JSON.parse(root.querySelector('lex-dropdown-btn[data-doc-id="' + id + '"]').getAttribute('options')).map((o) => o.label);

test('the menu offers "Send to client" and no longer the metadata-only signature items', async () => {
  const { root } = await mount({ files: [file('doc-1')] });
  const labels = menuLabels(root, 'doc-1');
  expect(labels).toContain('Send to client');
  expect(labels).not.toContain('Request Signatures');
  expect(labels).not.toContain('Re-request Signatures');
  expect(labels).not.toContain('Mark Signed');
  // The old metadata status no longer shows as a badge.
  expect(root.textContent).not.toContain('Sign:');
});

test('without the share scripts the item is hidden (nothing to open)', async () => {
  const { root } = await mount({ files: [file('doc-1')], withShare: false });
  expect(menuLabels(root, 'doc-1')).not.toContain('Send to client');
});

test("each row shows its newest share's status; a row without a share shows none", async () => {
  const { root, api } = await mount({
    files: [file('doc-1'), file('doc-2')],
    shares: { 'doc-1': [{ id: 'sh-1', status: 'awaiting_signature', created_at: '2026-12-04T10:00:00Z' }] },
  });
  expect(api.getClientShares).toHaveBeenCalledWith('doc-1', { quietStatuses: [404] });
  expect(api.getClientShares).toHaveBeenCalledWith('doc-2', { quietStatuses: [404] });
  const badges = [...root.querySelectorAll('[data-action="client-share"]')];
  expect(badges.map((b) => [b.getAttribute('data-doc-id'), b.getAttribute('data-share-id'), b.textContent])).toEqual([
    ['doc-1', 'sh-1', 'Client: Waiting for signature'],
  ]);
  expect(root.querySelector('[data-share-slot]')).toBeNull();
});

test('"Set up as engagement letter" hands setup the name people see, not the stored file name', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(read('time-utils.js'));
  w.eval(read('components/matter-documents-view.js'));
  const open = jest.fn();
  const root = w.document.getElementById('root');
  const tpl = file('tpl-1', { is_template: true, filename: 'Rivera_Family_Law_Letter.docx', original_filename: 'Rivera Family Law Letter.docx', metadata: {} });
  w.MatterDocumentsView.mount(root, { matterId: 'MATT-1', files: [tpl], api: { getClientShares: () => Promise.resolve({ data: { shares: [] } }) },
    enableSearch: false, enableDocStudio: false, engagementSetup: { available: () => true, open } });
  await settle();
  const menu = root.querySelector('lex-dropdown-btn[data-doc-id="tpl-1"]');
  menu.dispatchEvent(new w.CustomEvent('lex-select', { bubbles: true, detail: { value: 'engagement-setup' } }));
  expect(open).toHaveBeenCalledWith('tpl-1', expect.objectContaining({ id: 'tpl-1' }), 'Rivera Family Law Letter.docx');
});
