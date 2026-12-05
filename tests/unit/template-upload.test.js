'use strict';

/**
 * "Upload templates" (real component in jsdom): only .docx files go up, up to
 * 50; one result per file (added, already on this matter, saved as an
 * ordinary file with the reason and tags); "Share with the whole firm" only
 * for admins; refusals before anything is stored say nothing was uploaded.
 * Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const TU = require('../../src/js/components/template-upload.js');

const SRC = path.join(__dirname, '..', '..', 'src');
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
const text = (node) => node.textContent.split(/\s+/).join(' ').trim();
const file = (name) => ({ name });

const response = {
  status: 'completed', batch_id: 'b-1', stats: { uploaded: 3, skipped: 1, failed: 0, errors: [] },
  results: [
    { filename: 'Estate Plan Engagement.docx', document_id: 'd-1', status: 'completed', is_template: true, contact_fill: { readable: true } },
    { filename: 'Probate Engagement.docx', document_id: 'd-2', status: 'duplicate', already_in_matter: true, is_template: true,
      contact_fill: { readable: false, message: 'The template was saved, but contact fill cannot use 1 tag.', unreadable_tags: ['{{spouse name}}'] } },
    { filename: 'Broken Engagement.docx', document_id: 'd-3', status: 'completed', is_template: false,
      error: { code: 'TEMPLATE_TAGS_UNREADABLE', message: 'x. The file was saved as an ordinary file, not a template.', details: { tags: [{ tag: '{{client_name', explanation: 'no closing }}' }] } } },
    { filename: 'Notes.docx', document_id: 'd-4', status: 'completed', is_template: false, error: { code: 'TEMPLATE_MARK_FAILED', message: 'generic' } },
  ],
};

test('each file reads in plain words, with tags and reasons', () => {
  const rows = TU.resultRows(response);
  expect(rows.map((r) => r.state)).toEqual(['added', 'duplicate', 'ordinary', 'ordinary']);
  expect(rows[0].title).toBe('Added as a template.');
  expect(rows[1].title).toBe('Already on this matter. It is now a template.');
  expect(rows[1].detail).toContain('contact fill cannot use 1 tag');
  expect(rows[1].tags).toEqual([{ tag: '{{spouse name}}', why: '' }]);
  expect(rows[1].quiet).toBe(true);
  expect(rows[2].title).toBe('Saved as an ordinary file, not a template.');
  expect(rows[2].tags).toEqual([{ tag: '{{client_name', why: 'no closing }}' }]);
  expect(rows[3].detail).toContain('Try again later');
  expect(TU.summaryText(rows)).toBe('1 template added · 1 already on this matter · 2 saved as ordinary files');
});

test('an ordinary-upload duplicate (is_template null) reads "Already on this matter."', () => {
  const [row] = TU.resultRows({ results: [{ filename: 'A.docx', status: 'duplicate', already_in_matter: true, is_template: null, document_id: 'd-9' }] });
  expect(row).toMatchObject({ state: 'duplicate', title: 'Already on this matter.', documentId: 'd-9' });
});

test('only .docx files go up, at most 50', () => {
  const many = Array.from({ length: 52 }, (_, i) => file('T' + i + '.docx')).concat([file('scan.pdf')]);
  const picked = TU.pickFiles(many);
  expect(picked.send).toHaveLength(50);
  expect(picked.overLimit).toBe(2);
  expect(picked.notDocx.map((f) => f.name)).toEqual(['scan.pdf']);
});

test('refusals before anything is stored say nothing was uploaded', () => {
  const err = (status, detail, code) => Object.assign(new Error(detail || 'x'), { status, code, data: { detail } });
  expect(TU.errorText(err(403, 'Any wording at all', 'ORGANIZATION_SCOPE_ADMIN_REQUIRED')))
    .toBe('Only admins can share templates with the whole firm. Nothing was uploaded.');
  const wrapped = Object.assign(new Error('x'), { status: 403, data: { error: { code: 'ORGANIZATION_SCOPE_ADMIN_REQUIRED', message: 'whatever' } } });
  expect(TU.errorText(wrapped)).toContain('Only admins can share');
  expect(TU.errorText(err(403, 'mentions the whole firm and organization', 'PERMISSION_DENIED'))).toContain("don't have access");
  expect(TU.errorText(err(403, 'Missing matters:write'))).toBe("You don't have access to add templates to this matter. Nothing was uploaded.");
  expect(TU.errorText(err(413))).toContain('too large');
});

async function openModal({ isAdmin, upload, onSetup }) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(fs.readFileSync(path.join(SRC, 'js/components/template-upload.js'), 'utf8'));
  const api = { uploadDocuments: upload || jest.fn(() => Promise.resolve(response)) };
  const onDone = jest.fn();
  const handle = w.LanaTemplateUpload.open({ api, matterId: 'M-1', isAdmin, onDone, onSetup });
  return { w, handle, api, onDone, modal: handle.modal };
}

test('non-admins: no "Share with the whole firm"; the upload sends is_template with the default sharing', async () => {
  const { handle, api, modal, onDone } = await openModal({ isAdmin: false });
  expect(modal.querySelector('[data-tu-share]')).toBeNull();
  handle.choose([file('Estate Plan Engagement.docx'), file('scan.pdf')]);
  expect(text(modal)).toContain('1 template ready to upload');
  expect(text(modal)).toContain("not Word (.docx) and won't be uploaded: scan.pdf");
  await handle.upload();
  await settle();
  expect(api.uploadDocuments).toHaveBeenCalledWith([{ name: 'Estate Plan Engagement.docx' }], 'M-1', null, { isTemplate: true, accessScope: undefined });
  expect(text(modal)).toContain('1 template added · 1 already on this matter · 2 saved as ordinary files');
  expect(text(modal)).not.toContain('Needs setup');
  expect(modal.getAttribute('footer-content')).toContain('>Done<');
  expect(modal.getAttribute('footer-content')).not.toContain('Cancel');
  expect(onDone).toHaveBeenCalled();
});

test('admins: sharing with the whole firm sends access_scope organization, and new templates say they need setup', async () => {
  const { handle, api, modal } = await openModal({ isAdmin: true });
  modal.querySelector('[data-tu-share]').checked = true;
  handle.choose([file('Estate Plan Engagement.docx')]);
  await handle.upload();
  await settle();
  expect(api.uploadDocuments.mock.calls[0][3]).toEqual({ isTemplate: true, accessScope: 'organization' });
  expect(text(modal)).toContain('Needs setup before it can draft letters');
});

test('a refusal keeps the chosen files and says nothing was uploaded', async () => {
  const upload = jest.fn(() => Promise.reject(Object.assign(new Error('Missing matters:write'), { status: 403, data: { detail: 'Missing matters:write' } })));
  const { handle, modal } = await openModal({ isAdmin: false, upload });
  handle.choose([file('A.docx')]);
  await handle.upload();
  await settle();
  expect(modal.querySelector('[data-tu-message]').textContent).toContain('Nothing was uploaded.');
  expect(text(modal)).toContain('1 template ready to upload');
});

test('nothing chosen: asks for a Word file and sends nothing', async () => {
  const { handle, api, modal } = await openModal({ isAdmin: false });
  await handle.upload();
  expect(api.uploadDocuments).not.toHaveBeenCalled();
  expect(modal.querySelector('[data-tu-message]').textContent).toBe('Choose at least one Word (.docx) file.');
});

test('a contact-fill note is quiet (folded) unless the server marks it a warning', () => {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(fs.readFileSync(path.join(SRC, 'js/components/template-upload.js'), 'utf8'));
  const resp = (level) => ({ results: [{ filename: 'A.docx', document_id: 'd-1', status: 'completed', is_template: true,
    contact_fill: { readable: false, level, message: 'Contact fill cannot use 1 tag.', unreadable_tags: ['{{a}}'] } }] });
  const h = w.LanaTemplateUpload.open({ api: { uploadDocuments: () => Promise.resolve(resp('info')) }, matterId: 'M', isAdmin: false });
  expect(TU.resultRows(resp('info'))[0].quiet).toBe(true);
  expect(TU.resultRows(resp('warning'))[0].quiet).toBe(false);
  h.choose([{ name: 'A.docx' }]);
  return h.upload().then(() => {
    const quiet = h.modal.querySelector('.tu-row__quiet');
    expect(quiet).not.toBeNull();
    expect(quiet.open).toBe(false);
    expect(quiet.textContent).toContain('Note about contact fill');
  });
});

test('admins: a new template has a "Set up as engagement letter" button that closes the dialog and opens setup', async () => {
  const onSetup = jest.fn();
  const { handle, modal, w } = await openModal({ isAdmin: true, onSetup });
  handle.choose([file('Estate Plan Engagement.docx')]);
  await handle.upload();
  await settle();
  const buttons = modal.querySelectorAll('[data-tu-setup]');
  expect(buttons).toHaveLength(1);
  expect(text(buttons[0])).toBe('Set up as engagement letter');
  expect(text(modal)).not.toContain('open it and choose');
  buttons[0].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  expect(onSetup).toHaveBeenCalledWith(response.results[0].document_id, response.results[0].filename);
  expect(modal.isConnected).toBe(false);
});

test('a quiet contact-fill note says what it means without listing tag fragments', () => {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(fs.readFileSync(path.join(SRC, 'js/components/template-upload.js'), 'utf8'));
  const resp = { results: [{ filename: 'A.docx', document_id: 'd-1', status: 'completed', is_template: true,
    contact_fill: { readable: false, level: 'info', message: 'Letters can use this template. Only the contact fill cannot read its {{ }} tags.', unreadable_tags: [{ tag: '{{toda', explanation: 'duplicate open tags' }] } }] };
  const h = w.LanaTemplateUpload.open({ api: { uploadDocuments: () => Promise.resolve(resp) }, matterId: 'M', isAdmin: false });
  h.choose([{ name: 'A.docx' }]);
  return h.upload().then(() => {
    const quiet = h.modal.querySelector('.tu-row__quiet');
    expect(quiet.textContent).toContain('Letters can use this template.');
    expect(quiet.textContent).not.toContain('{{toda');
    expect(quiet.querySelector('.tu-row__tags')).toBeNull();
  });
});
