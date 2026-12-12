'use strict';

/**
 * Template setup (admins): scan a template, review each field with its
 * context and near misses, set label, kind, type, target, "A person fills
 * this" and Required, save as a new version (409 offers to load the
 * latest), and see the versions with who and when. Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
const text = (node) => node.textContent.split(/\s+/).join(' ').trim();

const scan = {
  template_document_id: 't-1', release: { id: 'r-3', number: 3 }, field_map_version: 2, syntax: { bare_tokens: true, brackets: true, mergefields: false },
  parts_scanned: ['document'],
  candidates: [
    { key: 'TOTAL_FEE', kinds: ['bare'], raw_names: [{ raw: 'TOTAL_FEE', kind: 'bare', occurrences: 2 }], occurrences: 2, parts: ['document'], context: { before: 'The fee is ', match: 'TOTAL_FEE', after: ' payable' } },
    { key: 'IF_MARRIED', kinds: ['bracket'], raw_names: [{ raw: '[IF MARRIED, ADD SPOUSE]', kind: 'bracket', occurrences: 1 }], occurrences: 1, parts: ['document'], context: { before: '', match: '[IF MARRIED, ADD SPOUSE]', after: '' } },
  ],
  near_misses: [{ field_key: 'TOTAL_FEE', raw: 'TOTAL _FEE', occurrences: 1, parts: ['document'], context: { before: 'see ', match: 'TOTAL _FEE', after: '' } }],
};
const conflict = Object.assign(new Error('conflict'), { status: 409, code: 'FIELD_MAP_VERSION_CONFLICT', data: { error: { code: 'FIELD_MAP_VERSION_CONFLICT', details: { latest_version: 4, base_version: 2 } } } });

async function open(over = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  const body = w.document.createElement('div');
  w.document.body.appendChild(body);
  w.Lex = { Drawer: { open: jest.fn(() => { const d = w.document.createElement('div'); d.contentRoot = body; return d; }) } };
  w.eval(read('js/time-utils.js'));
  w.eval(read('js/shared/engagement-letters.js'));
  w.eval(read('js/components/engagement-template-setup.js'));
  const api = Object.assign({
    scanTemplate: jest.fn(() => Promise.resolve({ data: scan })),
    getFieldMap: jest.fn(() => Promise.resolve({ data: { version: 2, fields: [{ key: 'TOTAL_FEE', label: 'Total fee', kind: 'field', raw_names: ['TOTAL_FEE'], type: 'currency', target: { namespace: 'fee', path: 'total_fee' }, person_fills: false, required: true }] } })),
    getFieldMapVersions: jest.fn(() => Promise.resolve({ data: { versions: [{ id: 'v2', version: 2, field_count: 1, created_by: { id: 'u', name: 'Jordan Reese' }, created_at: '2026-11-20T15:00:00Z' }] } })),
    saveFieldMap: jest.fn(() => Promise.resolve({ data: { version: 3 } })),
  }, over);
  await w.LanaEngagementTemplateSetup.open({ api, matterId: 'M-1', documentId: 'D-1', filename: 'Estate Plan Engagement.docx' });
  await settle();
  return { w, body, api };
}

test('scans the template, then lists each field with its context and near misses', async () => {
  const { w, body, api } = await open();
  expect(w.Lex.Drawer.open).toHaveBeenCalledWith(expect.objectContaining({ heading: 'Set up as engagement letter', subtitle: 'Estate Plan Engagement.docx' }));
  expect(api.scanTemplate).toHaveBeenCalledWith('M-1', 'D-1', {});
  expect(api.getFieldMap).toHaveBeenCalledWith('t-1', 'latest');
  const fee = body.querySelector('[data-ts-field="TOTAL_FEE"]');
  expect(text(fee)).toContain('The fee is TOTAL_FEE payable');
  expect(fee.querySelector('mark').textContent).toBe('TOTAL_FEE');
  expect(text(fee)).toContain('TOTAL _FEE is written like TOTAL_FEE');
  expect(text(fee)).toContain('Used 2 times');
});

test('each field: label, kind, type, a grouped target picker, person fills and required, from the saved map', async () => {
  const { body } = await open();
  const fee = body.querySelector('[data-ts-field="TOTAL_FEE"]');
  expect(fee.querySelector('[data-ts-prop="label"]').getAttribute('value')).toBe('Total fee');
  expect(fee.querySelector('[data-ts-prop="type"]').getAttribute('value')).toBe('currency');
  const target = fee.querySelector('[data-ts-prop="target"]');
  expect(target.getAttribute('value')).toBe('fee.total_fee');
  const options = JSON.parse(target.getAttribute('options'));
  expect(options.find((o) => o.value === 'payment.1.amount')).toEqual({ value: 'payment.1.amount', label: 'Payment step 1: amount', group: 'Payment step' });
  expect(options.find((o) => o.value === 'contact.address')).toBeUndefined();
  expect(options.find((o) => o.value === 'contact.address_full')).toBeTruthy();
  expect(fee.querySelector('[data-ts-prop="required"]').hasAttribute('checked')).toBe(true);
  // A bracketed sentence starts as an instruction for a person, with no target.
  const married = body.querySelector('[data-ts-field="IF_MARRIED"]');
  expect(married.querySelector('[data-ts-prop="kind"]').getAttribute('value')).toBe('instruction');
  expect(married.querySelector('[data-ts-prop="target"]')).toBeNull();
});

test('edits are saved as a new version on top of the base version', async () => {
  const { w, body, api } = await open();
  const label = body.querySelector('[data-ts-field="IF_MARRIED"] [data-ts-prop="label"]');
  label.value = 'Spouse signature line';
  label.dispatchEvent(new w.Event('change', { bubbles: true }));
  body.querySelector('[data-ts-save]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  const [templateId, payload] = api.saveFieldMap.mock.calls[0];
  expect(templateId).toBe('t-1');
  expect(payload.base_version).toBe(2);
  expect(payload.fields.find((f) => f.key === 'IF_MARRIED')).toMatchObject({ label: 'Spouse signature line', kind: 'instruction', target: null, person_fills: true });
  expect(payload.fields.find((f) => f.key === 'TOTAL_FEE')).toMatchObject({ type: 'currency', target: { namespace: 'fee', path: 'total_fee' }, required: true });
  expect(text(body)).toContain('Saved as version 3.');
  // Said next to the button the person just pressed (the top is scrolled away).
  expect(text(body.querySelector('.ts-actions'))).toContain('Saved as version 3.');
  expect(api.getFieldMapVersions).toHaveBeenCalledTimes(2);
});

test('a stale base (409) says so and offers to load the latest version', async () => {
  const { w, body, api } = await open({ saveFieldMap: jest.fn(() => Promise.reject(conflict)) });
  body.querySelector('[data-ts-save]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(text(body.querySelector('[role="alert"]'))).toContain('Someone saved version 4 while you were editing version 2.');
  expect(body.querySelector('.ts-actions [role="alert"]')).not.toBeNull();
  body.querySelector('[data-ts-reload]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(api.getFieldMap).toHaveBeenLastCalledWith('t-1', 'latest');
});

test('versions list who saved them and when', async () => {
  const { body } = await open();
  expect(text(body.querySelector('.ts-versions'))).toContain('Version 2 · 1 field · Jordan Reese · Nov 20, 2026');
});

test('a scan that fails shows the reason in plain words', async () => {
  const off = Object.assign(new Error('x'), { status: 403, code: 'FORBIDDEN', data: { error: { code: 'FORBIDDEN', message: 'Only system admins and org admins can do this.' } } });
  const { body } = await open({ scanTemplate: jest.fn(() => Promise.reject(off)) });
  expect(text(body)).toContain('Only system admins and org admins can do this.');
});

test('the documents list offers "Set up as engagement letter" on templates to admins', () => {
  const view = read('js/components/matter-documents-view.js');
  expect(view).toContain("menuItem('engagement-setup', 'file-text', 'Set up as engagement letter')");
  expect(view).toContain("case 'engagement-setup':");
  const page = read('js/workspace-details.js');
  expect(page).toContain("available: function () { return !!(Lex.Auth && Lex.Auth.isAdmin()); }");
  expect(page).toContain('window.LanaEngagementTemplateSetup.open(');
});
