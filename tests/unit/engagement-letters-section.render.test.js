'use strict';

/**
 * The matter's "Engagement letter" section (real component in jsdom): each
 * letter's status, template, draft link, missing values form (typed inputs,
 * "No fee records yet"), instructions, the 409s in plain words, and linking
 * the signed copy, which then opens it in the File Viewer with Insights.
 * Hidden when the feature is off. Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };

const letter = (over) => Object.assign({
  id: 'l-1', status: 'draft',
  template: { document_id: 't-1', filename: 'Estate Plan Engagement.docx', release_id: 'r-3', release_number: 3 },
  field_map: { id: 'fm-2', version: 2 },
  draft: { document_id: 'd-1', filename: 'Engagement - Avery Stone.docx', version_number: 2 },
  values: { TOTAL_FEE: { value: null, source: 'fee', reason: 'no_fee_records' } },
  missing_fields: [{ key: 'TOTAL_FEE', label: 'Total fee', required: true }, { key: 'SIGN_DATE', label: 'Signing date', required: false }],
  instructions: [{ key: 'IF_MARRIED', text: 'IF MARRIED, ADD SPOUSE SIGNATURE:', occurrences: 1 }],
  signed: null,
}, over);

const apiError = (status, code, details) => Object.assign(new Error(code), { status, code, data: { error: { code, message: code, details } } });

async function mount({ letters = [letter()], getLetters, put, link, share, extraApi, contacts, lexInput } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  if (lexInput) {
    // A small stand-in for lex-input: an inner <input> carries the value and the focus.
    w.customElements.define('lex-input', class extends w.HTMLElement {
      connectedCallback() { if (!this.querySelector('input')) { const i = w.document.createElement('input'); i.value = this.getAttribute('value') || ''; this.appendChild(i); } }
      get value() { const i = this.querySelector('input'); return i ? i.value : ''; }
      set value(v) { const i = this.querySelector('input'); if (i) i.value = v; }
    });
  }
  w.eval(read('js/time-utils.js'));
  w.eval(read('js/shared/engagement-letters.js'));
  if (share) {
    // The real modal, so its footer (Send, Cancel) renders.
    w.eval(read('js/lex/lex.core.js'));
    w.eval(read('js/lex/components/foundation/lex-modal.js'));
    w.eval(read('js/shared/client-share.js'));
    w.eval(read('js/components/client-share.js'));
  }
  w.eval(read('js/components/engagement-letters-section.js'));
  const api = {
    ...(extraApi || {}),
    getEngagementLetters: getLetters || jest.fn(() => Promise.resolve({ data: { letters } })),
    getFieldMap: jest.fn(() => Promise.resolve({ data: { fields: [{ key: 'TOTAL_FEE', type: 'currency' }, { key: 'SIGN_DATE', type: 'date' }] } })),
    saveEngagementLetterValues: put || jest.fn(() => Promise.resolve({ data: { letter: letter({ missing_fields: [], values: {} }), missing_fields: [], instructions: [] } })),
    linkSignedEngagementLetter: link || jest.fn(() => Promise.resolve({ data: { letter: letter({ status: 'signed_uploaded', signed: { document_id: 'd-9', filename: 'Signed.pdf' } }) } })),
  };
  const onOpenDocument = jest.fn();
  const host = w.document.getElementById('host');
  const result = await w.LanaEngagementLettersSection.mount(host, { api, matterId: 'M-1', contacts, documents: [{ id: 'd-1', filename: 'Engagement - Avery Stone.docx' }, { id: 'd-9', filename: 'Signed.pdf' }], onOpenDocument });
  await settle();
  return { w, host, api, onOpenDocument, result };
}

const text = (node) => node.textContent.split(/\s+/).join(' ').trim();

test('a letter shows its status, template and version, the draft link and its version', async () => {
  const { host, onOpenDocument, w } = await mount();
  expect(host.hidden).toBe(false);
  expect(text(host)).toContain('Engagement letter');
  expect(text(host)).toContain('Draft');
  expect(text(host)).toContain('Estate Plan Engagement');
  expect(host.querySelector('.el-letter__template').getAttribute('title')).toBe('Estate Plan Engagement.docx · Version 3');
  const open = host.querySelector('[data-el-open="d-1"]');
  expect(text(open)).toBe('Open draft');
  // Calm by default: progress and folds, nothing else open.
  expect(text(host)).toContain('2 values still missing');
  expect([...host.querySelectorAll('details[open]')].map((d) => d.getAttribute('data-el-fold'))).toEqual(['l-1:form']);
  open.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  expect(onOpenDocument).toHaveBeenCalledWith('d-1', { insights: false });
});

test('missing values: one typed input each, "No fee records yet", and the instructions for a person', async () => {
  const { host } = await mount();
  const fee = host.querySelector('[data-el-value="TOTAL_FEE"]');
  expect(fee.getAttribute('type')).toBe('number');
  expect(fee.hasAttribute('required')).toBe(true);
  expect(host.querySelector('[data-el-value="SIGN_DATE"]').getAttribute('type')).toBe('date');
  expect(text(host)).toContain('No fee records yet');
  expect(text(host)).toContain('For a person to do: [IF MARRIED, ADD SPOUSE SIGNATURE:]');
});

test('saving sends typed values through PUT and redraws the letter', async () => {
  const { host, api, w } = await mount();
  host.querySelector('[data-el-value="TOTAL_FEE"]').value = '$4,500';
  host.querySelector('[data-el-value="SIGN_DATE"]').value = '';
  host.querySelector('[data-el-save="l-1"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(api.saveEngagementLetterValues).toHaveBeenCalledWith('M-1', 'l-1', { values: { TOTAL_FEE: 4500, SIGN_DATE: null } });
  // The missing-values form is done; the values can still be changed, folded away.
  expect(text(host)).not.toContain('Fill in by hand');
  expect(host.querySelector('[data-el-value="TOTAL_FEE"]').closest('details').open).toBe(false);
  expect(text(host)).toContain('Saved. The draft has a new version.');
});

test('a filled draft can still be corrected: "Change a value" shows each value, and only the changed one is sent', async () => {
  const filled = letter({
    missing_fields: [], instructions: [],
    values: { TOTAL_FEE: { value: '$3,500.00', source: 'person' }, SIGN_DATE: { value: '2026-12-04', source: 'date' } },
  });
  const put = jest.fn(() => Promise.resolve({ data: { letter: filled, missing_fields: [], instructions: [] } }));
  const { host, api, w } = await mount({ letters: [filled], put });
  expect(text(host)).toContain('Change a value');
  const fee = host.querySelector('[data-el-value="TOTAL_FEE"]');
  expect(fee.getAttribute('value')).toBe('3500');
  expect(host.querySelector('[data-el-value="SIGN_DATE"]').getAttribute('value')).toBe('2026-12-04');
  fee.value = '3750';
  host.querySelector('[data-el-save="l-1"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(api.saveEngagementLetterValues).toHaveBeenCalledWith('M-1', 'l-1', { values: { TOTAL_FEE: 3750 } });
});

test.each([
  ['DRAFT_EDITED', 'Someone edited the draft file. Open it to check, then try again.'],
  ['LETTER_SIGNED', "This letter is signed; it can't be changed."],
])('a 409 %s reads in plain words', async (code, words) => {
  const put = jest.fn(() => Promise.reject(apiError(409, code, { draft_document_id: 'd-1' })));
  const { host, w } = await mount({ put });
  host.querySelector('[data-el-save="l-1"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(text(host.querySelector('[role="alert"]'))).toContain(words);
});

test('linking the signed copy: pick a document on this matter, then it opens with Insights', async () => {
  const { host, api, onOpenDocument, w } = await mount();
  const picker = host.querySelector('[data-el-signed-pick="l-1"]');
  // The draft itself is not offered.
  expect(JSON.parse(picker.getAttribute('options')).map((o) => o.value)).toEqual(['d-9']);
  picker.value = 'd-9';
  host.querySelector('[data-el-link="l-1"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(api.linkSignedEngagementLetter).toHaveBeenCalledWith('M-1', 'l-1', 'd-9');
  expect(onOpenDocument).toHaveBeenCalledWith('d-9', { insights: true });
  expect(text(host)).toContain('Signed copy uploaded');
});

test('a signed letter has no form and no link control', async () => {
  const { host } = await mount({ letters: [letter({ status: 'signed', signed: { document_id: 'd-9', filename: 'Signed.pdf', signed_on: '2026-11-20' } })] });
  expect(host.querySelector('[data-el-value]')).toBeNull();
  expect(host.querySelector('[data-el-link]')).toBeNull();
  expect(text(host)).toContain('Signed Nov 20, 2026');
});

test('a failed load keeps the section hidden (every firm has letters; nothing to show yet)', async () => {
  const { host, result } = await mount({ getLetters: jest.fn(() => Promise.reject(apiError(500, 'INTERNAL'))) });
  expect(host.hidden).toBe(true);
  expect(host.innerHTML).toBe('');
  expect(result).toEqual({ available: true, letters: 0 });
});

test('no letters yet and no templates: nothing shows', async () => {
  const { host, result } = await mount({ letters: [] });
  expect(host.hidden).toBe(true);
  expect(result).toEqual({ available: true, letters: 0 });
});

test('the matter page mounts the section on Summary (under Information), not Documents, and opens a linked signed copy with Insights', () => {
  const page = read('js/workspace-details.js');
  expect(page).toContain("'<div id=\"engagementLettersHost\" class=\"el-host\" hidden></div>'");
  expect(page).toContain("buildInformationCardHtml(matter) +\n          '<div id=\"wsumEngagementSlot\"></div>'");
  expect(page).toContain('placeEngagementSection(matter);');
  const documentsTab = page.slice(page.indexOf('function renderDocumentsTab('), page.indexOf('function placeEngagementSection('));
  expect(documentsTab).not.toContain('engagementLettersHost');
  expect(documentsTab).not.toContain('mountEngagementLetters');
  expect(page).toContain("var review = how && how.insights ? 'insights' : (how && how.review) || '';");
  const viewer = read('js/file-viewer-page.js');
  expect(viewer).toContain("state.openInsights = params.get('review') === 'insights';");
  const html = read('workspace-details.html');
  expect(html).toContain('js/components/engagement-letters-section.js');
  const router = read('js/lex/lex-router.pages.js');
  expect(router).toContain("'js/components/engagement-letters-section.js'");
});

test('linking: the server types the signed copy; the client sends no file-details update, and the fee review is mentioned', async () => {
  const link = jest.fn(() => Promise.resolve({ data: { letter: letter({ status: 'signed_uploaded', signed: { document_id: 'd-9', filename: 'Signed.pdf' } }), signed_document_typed: true, fee_review: { suggestions: 5 } } }));
  const { w, host, api } = await mount({ link });
  api.setDocumentType = jest.fn();
  const picker = host.querySelector('[data-el-signed-pick="l-1"]');
  picker.value = 'd-9';
  host.querySelector('[data-el-link="l-1"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(api.setDocumentType).not.toHaveBeenCalled();
  expect(text(host)).toContain('Linked. Check the fees it found, then confirm them.');
  expect(read('js/components/engagement-letters-section.js')).not.toContain('setDocumentType');
  expect(read('js/api.js')).not.toContain('async setDocumentType(');
});

describe('Send to client (js/components/client-share.js)', () => {
  const filled = () => letter({ missing_fields: [], values: {}, instructions: [] });

  test('a filled draft offers "Send to client"; sending posts the letter send with the prefilled client and the defaults', async () => {
    const sendEngagementLetter = jest.fn(() => Promise.resolve({ data: { share: { id: 'sh-1', status: 'sent' }, recipients: [{ id: 'r-1', name: 'Avery Stone', delivery: 'email' }] } }));
    const sentLetter = letter({ status: 'sent', missing_fields: [], values: {}, instructions: [] });
    const getEngagementLetters = jest.fn()
      .mockResolvedValueOnce({ data: { letters: [filled()] } })
      .mockResolvedValue({ data: { letters: [sentLetter] } });
    const { host, w, api } = await mount({
      share: true,
      getLetters: getEngagementLetters,
      contacts: [{ name: 'Avery Stone', email: 'avery@example.com', role: 'client' }],
      extraApi: { sendEngagementLetter, getClientShares: jest.fn(() => Promise.resolve({ data: { shares: [{ id: 'sh-1', status: 'sent', created_at: '2026-12-04T10:00:00Z' }] } })) },
    });
    expect(text(host)).toContain('All values are filled. Send it to the client to read and sign.');
    const send = host.querySelector('[data-el-send="l-1"]');
    expect(send.getAttribute('variant')).toBe('primary');
    // The old wording that promised a send that did not exist is gone.
    expect(text(host)).not.toContain('Send it for signing');
    send.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    expect(modal).not.toBeNull();
    // Named as the client will see it: the template's name, not the draft file's.
    expect(text(modal.querySelector('.cs-intro'))).toContain('Send Estate Plan Engagement to people outside your firm.');
    expect(modal.querySelector('[data-cs-name]').getAttribute('value')).toBe('Avery Stone');
    expect(modal.querySelector('[data-cs-email]').getAttribute('value')).toBe('avery@example.com');
    // Defaults on the toggles: comment on, suggest off, sign on.
    const toggles = [...modal.querySelectorAll('[data-cs-perm]')].map((t) => [t.getAttribute('data-cs-perm'), t.hasAttribute('checked')]);
    expect(toggles).toEqual([['comment', true], ['suggest', false], ['sign', true]]);
    // jsdom has no Lex components: give the fields the values Lex would.
    modal.querySelector('[data-cs-name]').value = 'Avery Stone';
    modal.querySelector('[data-cs-email]').value = 'avery@example.com';
    modal.querySelector('[data-cs-role]').value = 'signer';
    modal.querySelectorAll('[data-cs-perm]').forEach((t) => { t.checked = t.hasAttribute('checked'); });
    modal.querySelector('[data-cs-expiry]').value = '14';
    modal.querySelector('[data-cs-message]').value = '';
    modal.querySelector('[data-cs-send]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    expect(sendEngagementLetter).toHaveBeenCalledWith('M-1', 'l-1', {
      recipients: [{ name: 'Avery Stone', email: 'avery@example.com', role: 'signer' }],
      permissions: { comment: true, suggest: false, sign: true },
      expires_in_days: 14,
    }, { idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(w.document.querySelector('[data-testid="client-share-send"]')).toBeNull();
    expect(api.getEngagementLetters).toHaveBeenCalledTimes(2);
    expect(text(host)).toContain('Sent to client');
    expect(text(host)).toContain('Sent to the client. Sent');
    expect(host.querySelector('[data-el-share-open="l-1"]')).not.toBeNull();
    // Signed outside LANA still works: the link fold stays.
    expect(host.querySelector('[data-el-link="l-1"]')).not.toBeNull();
  });

  test('a letter with missing values cannot be sent: Send is disabled with the reason, and "Fill missing values" opens the form', async () => {
    const sendEngagementLetter = jest.fn();
    const { host, w } = await mount({ share: true, extraApi: { sendEngagementLetter, getClientShares: jest.fn() } });
    const send = host.querySelector('[data-el-send="l-1"]');
    expect(send.hasAttribute('disabled')).toBe(true);
    expect(text(host.querySelector('[data-el-send-blocked]'))).toBe('Fill the missing values before sending: Total fee, Signing date.');
    send.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    expect(w.document.querySelector('[data-testid="client-share-send"]')).toBeNull();
    host.querySelector('[data-el-fill-missing="l-1"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    expect(host.querySelector('[data-el-fold="l-1:form"]').open).toBe(true);
    expect(sendEngagementLetter).not.toHaveBeenCalled();
  });

  test('"Fill missing values" puts the focus in the first empty field and keeps what was typed', async () => {
    const { host, w } = await mount({ share: true, lexInput: true, extraApi: { sendEngagementLetter: jest.fn(), getClientShares: jest.fn() } });
    const fill = () => host.querySelector('[data-el-fill-missing="l-1"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    fill();
    await settle();
    expect(w.document.activeElement).toBe(host.querySelector('[data-el-value="TOTAL_FEE"] input'));
    host.querySelector('[data-el-value="TOTAL_FEE"] input').value = '4500';
    fill();
    await settle();
    expect(host.querySelector('[data-el-value="TOTAL_FEE"] input').value).toBe('4500');
    expect(w.document.activeElement).toBe(host.querySelector('[data-el-value="SIGN_DATE"] input'));
  });

  test("an incomplete form is not sent, and the server's refusal shows as given", async () => {
    const sendEngagementLetter = jest.fn(() => Promise.reject(Object.assign(new Error('x'), { status: 409, data: { error: { code: 'NO_EMAIL_ROUTE', message: 'Email is off for this firm. Copy the links instead.' } } })));
    const { host, w } = await mount({ share: true, letters: [filled()], extraApi: { sendEngagementLetter, getClientShares: jest.fn() } });
    host.querySelector('[data-el-send="l-1"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    modal.querySelector('[data-cs-send]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    expect(sendEngagementLetter).not.toHaveBeenCalled();
    expect(text(modal.querySelector('[data-cs-errors]'))).toContain('Add at least one person to send it to.');
    modal.querySelector('[data-cs-name]').value = 'Avery Stone';
    modal.querySelector('[data-cs-email]').value = 'avery@example.com';
    modal.querySelector('[data-cs-role]').value = 'signer';
    modal.querySelectorAll('[data-cs-perm]').forEach((t) => { t.checked = t.getAttribute('data-cs-perm') === 'comment'; });
    modal.querySelector('[data-cs-send]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await settle();
    expect(sendEngagementLetter).toHaveBeenCalledTimes(1);
    expect(text(modal.querySelector('[data-cs-msg]'))).toBe('Email is off for this firm. Copy the links instead.');
    expect(w.document.querySelector('[data-testid="client-share-send"]')).not.toBeNull();
  });

  test('a sent letter reads its share from the draft document and shows its status', async () => {
    const getClientShares = jest.fn(() => Promise.resolve({ data: { shares: [{ id: 'sh-7', status: 'changes_returned', created_at: '2026-12-04T10:00:00Z' }] } }));
    const { host } = await mount({ share: true, letters: [letter({ status: 'sent', missing_fields: [], values: {}, instructions: [] })], extraApi: { getClientShares } });
    expect(getClientShares).toHaveBeenCalledWith('d-1', { quietStatuses: [404] });
    expect(text(host)).toContain('Changes sent back');
    expect(host.querySelector('[data-el-send]')).toBeNull();
    expect(host.querySelector('[data-el-share-open="l-1"]')).not.toBeNull();
  });
});
