'use strict';

/**
 * "Mark where people sign" in jsdom: the Send dialog and the "Send next
 * round" form open the placement view on Chef's preview, a click on a page
 * places a box, and the send carries signature_fields with the preview's
 * hash. pdf.js is faked; Chef is mocked. Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '../../src/js', rel), 'utf8');
const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r)); };
const text = (node) => node.textContent.split(/\s+/).join(' ').trim();
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const PREVIEW = { bytes: new ArrayBuffer(8), sha256: 'ab12', pageCount: 2 };

function page() {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  for (const rel of ['time-utils.js', 'lex/lex.core.js', 'lex/components/foundation/lex-modal.js', 'shared/client-share.js', 'components/client-share.js', 'shared/client-share-fields.js', 'components/client-share-fields.js']) w.eval(read(rel));
  w.HTMLCanvasElement.prototype.getContext = () => ({});
  const pdf = {
    numPages: 2,
    getPage: jest.fn(() => Promise.resolve({ getViewport: () => ({ width: 612, height: 792 }), render: () => ({ promise: Promise.resolve() }) })),
    destroy: jest.fn(),
  };
  w.pdfjsLib = { GlobalWorkerOptions: {}, getDocument: jest.fn(() => ({ promise: Promise.resolve(pdf) })) };
  return { w, pdf };
}

// A click at (x, y) of a 1000 x 1000 page.
async function placeAt(w, pageNumber, x, y) {
  const layer = w.document.querySelector('[data-csf-layer="' + pageNumber + '"]');
  layer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000 });
  layer.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, button: 0 }));
  w.document.dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true, clientX: x, clientY: y }));
}

function fillSigner(modal) {
  modal.querySelector('[data-cs-name]').value = 'Avery Stone';
  const email = modal.querySelector('[data-cs-email]');
  email.value = 'avery@example.com';
  modal.querySelector('[data-cs-role]').value = 'signer';
  modal.querySelectorAll('[data-cs-perm]').forEach((t) => { t.checked = t.hasAttribute('checked'); });
  email.dispatchEvent(new email.ownerDocument.defaultView.CustomEvent('lex-change', { bubbles: true }));
}

const contacts = [{ name: 'Avery Stone', email: 'avery@example.com', role: 'client' }];

describe('the Send dialog', () => {
  test('mark a place, then the send carries it with the preview hash', async () => {
    const { w, pdf } = page();
    const api = {
      getClientSharePreview: jest.fn(() => Promise.resolve(PREVIEW)),
      createClientShare: jest.fn(() => Promise.resolve({ data: { share: { id: 'sh-1' } } })),
    };
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'doc-1', documentTitle: 'Letter.docx', contacts });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    fillSigner(modal);
    const mark = modal.querySelector('[data-cs-mark="send"]');
    expect(text(mark)).toBe('Mark where people sign');
    click(w, mark);
    await settle();
    expect(api.getClientSharePreview).toHaveBeenCalledWith('doc-1');
    const placement = w.document.querySelector('[data-testid="client-share-fields"]');
    expect(text(placement)).toContain('Page 2 of 2');
    await placeAt(w, 2, 500, 900);
    const placed = placement.querySelector('[data-csf-box]');
    expect(text(placed.querySelector('.csf-box__label'))).toBe('Avery Stone: Signature');
    expect(placed.querySelector('[data-csf-remove]').getAttribute('aria-label')).toBe('Remove Avery Stone: Signature');
    expect(placed.style.getPropertyValue('--csf-w')).toBe('35%');
    click(w, placement.querySelector('[data-csf-done]'));
    await settle();
    expect(w.document.querySelector('[data-testid="client-share-fields"]')).toBeNull();
    expect(pdf.destroy).toHaveBeenCalled();
    expect(text(modal.querySelector('[data-cs-marks-summary]'))).toBe('1 place marked');
    expect(text(modal.querySelector('[data-cs-mark="send"]'))).toBe('Change marked places');

    click(w, modal.querySelector('[data-cs-send]'));
    await settle();
    const body = api.createClientShare.mock.calls[0][1];
    expect(body.fields_document_sha256).toBe('ab12');
    expect(body.signature_fields).toEqual([{ recipient_email: 'avery@example.com', kind: 'signature', page: 2, x: 0.325, y: 0.88, width: 0.35, height: 0.04 }]);
  });

  test('a box can be removed; Cancel keeps what was there before', async () => {
    const { w } = page();
    const api = { getClientSharePreview: jest.fn(() => Promise.resolve(PREVIEW)) };
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'doc-1', documentTitle: 'Letter.docx', contacts });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    fillSigner(modal);
    click(w, modal.querySelector('[data-cs-mark="send"]'));
    await settle();
    let placement = w.document.querySelector('[data-testid="client-share-fields"]');
    await placeAt(w, 1, 500, 500);
    await placeAt(w, 1, 500, 700);
    expect(placement.querySelectorAll('[data-csf-box]')).toHaveLength(2);
    click(w, placement.querySelector('[data-csf-remove="0"]'));
    expect(placement.querySelectorAll('[data-csf-box]')).toHaveLength(1);
    click(w, placement.querySelector('[data-csf-done]'));
    await settle();
    expect(text(modal.querySelector('[data-cs-marks-summary]'))).toBe('1 place marked');
    // The preview is fetched once per dialog.
    click(w, modal.querySelector('[data-cs-mark="send"]'));
    await settle();
    placement = w.document.querySelector('[data-testid="client-share-fields"]');
    await placeAt(w, 1, 500, 300);
    click(w, placement.querySelector('[data-csf-cancel]'));
    await settle();
    expect(text(modal.querySelector('[data-cs-marks-summary]'))).toBe('1 place marked');
    expect(api.getClientSharePreview).toHaveBeenCalledTimes(1);
  });

  test('no marks, or Signature off: the send has no field keys and no button shows', async () => {
    const { w } = page();
    const api = {
      getClientSharePreview: jest.fn(),
      createClientShare: jest.fn(() => Promise.resolve({ data: { share: { id: 'sh-1' } } })),
    };
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'doc-1', documentTitle: 'Letter.docx', contacts });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    fillSigner(modal);
    const sign = modal.querySelector('[data-cs-perm="sign"]');
    sign.checked = false;
    sign.dispatchEvent(new w.CustomEvent('lex-change', { bubbles: true }));
    expect(modal.querySelector('[data-cs-mark="send"]')).toBeNull();
    click(w, modal.querySelector('[data-cs-send]'));
    await settle();
    const body = api.createClientShare.mock.calls[0][1];
    expect(body).not.toHaveProperty('signature_fields');
    expect(body).not.toHaveProperty('fields_document_sha256');
    expect(api.getClientSharePreview).not.toHaveBeenCalled();
  });

  test('the mark button shows while the signer\'s email is still being typed (only input events, no blur)', async () => {
    const { w } = page();
    w.LanaClientShareUI.openSendDialog({ api: { getClientSharePreview: jest.fn() }, documentId: 'doc-1', documentTitle: 'Letter.docx', contacts });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    modal.querySelector('[data-cs-name]').value = 'Avery Stone';
    modal.querySelector('[data-cs-role]').value = 'signer';
    modal.querySelectorAll('[data-cs-perm]').forEach((t) => { t.checked = t.hasAttribute('checked'); });
    expect(modal.querySelector('[data-cs-mark="send"]')).toBeNull();
    const email = modal.querySelector('[data-cs-email]');
    email.value = 'avery@example.com';
    email.dispatchEvent(new w.Event('input', { bubbles: true }));
    expect(modal.querySelector('[data-cs-mark="send"]')).not.toBeNull();
  });

  test('a signer set to not sign loses their boxes', async () => {
    const { w } = page();
    const api = { getClientSharePreview: jest.fn(() => Promise.resolve(PREVIEW)) };
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'doc-1', documentTitle: 'Letter.docx', contacts });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    fillSigner(modal);
    click(w, modal.querySelector('[data-cs-mark="send"]'));
    await settle();
    await placeAt(w, 1, 500, 500);
    click(w, w.document.querySelector('[data-csf-done]'));
    await settle();
    expect(modal.querySelector('[data-cs-marks-summary]')).not.toBeNull();
    const role = modal.querySelector('[data-cs-role]');
    role.value = 'reviewer';
    role.dispatchEvent(new w.CustomEvent('lex-change', { bubbles: true }));
    expect(modal.querySelector('[data-cs-marks-summary]')).toBeNull();
    expect(text(modal.querySelector('.cs-marks'))).toBe('To mark where people sign, add someone who signs, with their email.');
  });

  test('DOCUMENT_CHANGED: plain words, and the marks are cleared to place again', async () => {
    const { w } = page();
    const changed = Object.assign(new Error('x'), { status: 409, code: 'DOCUMENT_CHANGED', data: { error: { code: 'DOCUMENT_CHANGED', message: 'Document changed' } } });
    const send = jest.fn(() => Promise.reject(changed));
    const api = { getClientSharePreview: jest.fn(() => Promise.resolve(PREVIEW)) };
    // The engagement letter path: its own send, same body.
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'letter-doc', documentTitle: 'Engagement', contacts, send });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    fillSigner(modal);
    click(w, modal.querySelector('[data-cs-mark="send"]'));
    await settle();
    expect(api.getClientSharePreview).toHaveBeenCalledWith('letter-doc');
    await placeAt(w, 1, 500, 500);
    click(w, w.document.querySelector('[data-csf-done]'));
    await settle();
    click(w, modal.querySelector('[data-cs-send]'));
    await settle();
    expect(send.mock.calls[0][0].signature_fields).toHaveLength(1);
    expect(text(modal.querySelector('[data-cs-msg]'))).toBe('The document changed after you marked where people sign. Mark the places again, then send.');
    expect(modal.querySelector('[data-cs-marks-summary]')).toBeNull();
    click(w, modal.querySelector('[data-cs-mark="send"]'));
    await settle();
    expect(api.getClientSharePreview).toHaveBeenCalledTimes(2);
  });
});

describe('Send next round', () => {
  const share = { data: {
    id: 'sh-1', document_id: 'doc-1', status: 'sent',
    rounds: [{ round_number: 1, permissions: { comment: true, suggest: false, sign: true } }],
    recipients: [
      { id: 'r-1', name: 'Avery Stone', email: 'avery@example.com', role: 'signer', status: 'opened' },
      { id: 'r-2', name: 'Sam Ortiz', email: 'sam@example.com', role: 'cc', status: 'pending' },
    ],
  } };

  test('marks the next round on its own preview and sends them with the round', async () => {
    const { w } = page();
    const host = w.document.createElement('div');
    w.document.body.appendChild(host);
    const api = {
      getClientShare: jest.fn(() => Promise.resolve(share)),
      getClientShareRoundPreview: jest.fn(() => Promise.resolve(Object.assign({}, PREVIEW, { sha256: 'cd34' }))),
      createClientShareRound: jest.fn(() => Promise.resolve({})),
    };
    await w.LanaClientShareUI.mountPanel(host, { api, shareId: 'sh-1' });
    host.querySelectorAll('[data-cs-perm][data-cs-scope="round"]').forEach((t) => { t.checked = t.hasAttribute('checked'); });
    click(w, host.querySelector('[data-cs-mark="round"]'));
    await settle();
    expect(api.getClientShareRoundPreview).toHaveBeenCalledWith('sh-1');
    const placement = w.document.querySelector('[data-testid="client-share-fields"]');
    // Only the signer can be picked.
    expect(JSON.parse(placement.querySelector('[data-csf-person]').getAttribute('options'))).toEqual([{ value: 'avery@example.com', label: 'Avery Stone' }]);
    placement.querySelector('[data-csf-kind]').value = 'date';
    await placeAt(w, 1, 200, 200);
    click(w, placement.querySelector('[data-csf-done]'));
    await settle();
    expect(text(host.querySelector('[data-cs-marks-summary]'))).toBe('1 place marked');
    click(w, host.querySelector('[data-cs-round-send]'));
    await settle();
    const body = api.createClientShareRound.mock.calls[0][1];
    expect(body.fields_document_sha256).toBe('cd34');
    expect(body.signature_fields).toEqual([{ recipient_email: 'avery@example.com', kind: 'date', page: 1, x: 0.11, y: 0.18, width: 0.18, height: 0.04 }]);
    // The next round starts clean.
    expect(host.querySelector('[data-cs-marks-summary]')).toBeNull();
  });
});

describe('api.js preview', () => {
  function loadApi(fetchImpl) {
    const context = {
      console, URLSearchParams, AbortController, FormData: class FormData {}, setTimeout, clearTimeout, setInterval, clearInterval,
      fetch: fetchImpl,
      localStorage: { getItem: jest.fn(() => null), setItem: jest.fn(), removeItem: jest.fn() },
      document: { addEventListener: jest.fn(), body: {}, getElementById: jest.fn(() => null) },
      location: { protocol: 'http:', origin: 'http://client.test', pathname: '/app.html' },
      LanaConfig: {},
      LanaTime: { nowMs: jest.fn(() => 1000), millisecondsSince: jest.fn((start) => 1000 - start), MS_PER_MINUTE: 60000 },
    };
    context.window = context;
    context.globalThis = context;
    const apiPath = path.join(__dirname, '../../src/js/api.js');
    vm.runInNewContext(fs.readFileSync(apiPath, 'utf8'), context, { filename: apiPath });
    const api = context.window.api;
    api.baseUrl = 'http://chef.test';
    api.token = 'tok';
    return api;
  }

  const headers = (map) => ({ get: (name) => map[name] || null });

  test.each([
    ['getClientSharePreview', 'D 1', 'http://chef.test/api/v1/documents/D%201/client-shares/preview'],
    ['getClientShareRoundPreview', 'S-1', 'http://chef.test/api/v1/client-shares/S-1/rounds/next/preview'],
  ])('%s fetches the PDF bytes and the two headers', async (method, id, url) => {
    const bytes = new ArrayBuffer(4);
    const fetchImpl = jest.fn(() => Promise.resolve({ ok: true, status: 200, arrayBuffer: () => Promise.resolve(bytes), headers: headers({ 'X-Document-Sha256': 'ab12', 'X-Page-Count': '3' }) }));
    const api = loadApi(fetchImpl);
    const out = await api[method](id);
    expect(fetchImpl.mock.calls[0][0]).toBe(url);
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
    expect(out).toEqual({ bytes, sha256: 'ab12', pageCount: 3 });
  });

  test("a refusal carries Chef's status and words", async () => {
    const fetchImpl = jest.fn(() => Promise.resolve({ ok: false, status: 403, text: () => Promise.resolve(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'You cannot send this.' } })), headers: headers({}) }));
    const api = loadApi(fetchImpl);
    await expect(api.getClientSharePreview('D-1')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN', message: 'You cannot send this.' });
  });
});
