'use strict';

/**
 * The share panel (js/components/client-share.js mountPanel) in jsdom:
 * people and their status, the conversation and reply, suggested edits into
 * redline review, next round, resend, and Chef's refusals as given.
 * Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '../../src/js', rel), 'utf8');
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
const text = (node) => node.textContent.split(/\s+/).join(' ').trim();
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const KEY = { idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) };

const share = (over) => ({
  data: Object.assign({
    id: 'sh-1', document_id: 'doc-1', document_title: 'Engagement letter.docx', status: 'changes_returned',
    rounds: [{ round_number: 1, permissions: { comment: true, suggest: true, sign: false } }],
    recipients: [
      { id: 'r-1', name: 'Avery Stone', email: 'avery@example.com', role: 'signer', status: 'responded' },
      { id: 'r-2', name: 'Sam Ortiz', email: 'sam@example.com', role: 'cc', status: 'pending', delivery: 'link_only', link: 'https://lanaai.io/doc/a#k=b' },
    ],
    messages: [{ id: 'm-1', author_name: 'Avery Stone', body: 'Can we pay monthly?' }],
    pending_suggested_edits: [{ id: 'e-1', redline_review_id: 'rb-1', recipient_name: 'Avery Stone', change_count: 2 }],
  }, over),
});

async function mount(api, extra) {
  const dom = new JSDOM('<!doctype html><div id="host"></div>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(read('time-utils.js'));
  w.eval(read('shared/client-share.js'));
  w.eval(read('components/client-share.js'));
  const host = w.document.getElementById('host');
  const onOpenDocument = jest.fn();
  const onChanged = jest.fn();
  await w.LanaClientShareUI.mountPanel(host, Object.assign({ api, shareId: 'sh-1', onOpenDocument, onChanged }, extra || {}));
  return { w, host, onOpenDocument, onChanged };
}

test('shows status, people, the conversation and the edits to decide', async () => {
  const api = { getClientShare: jest.fn(() => Promise.resolve(share())) };
  const { host, w, onOpenDocument } = await mount(api);
  expect(api.getClientShare).toHaveBeenCalledWith('sh-1');
  const all = text(host);
  expect(all).toContain('Changes sent back');
  expect(all).toContain('Round 1: Comments and questions, Suggested edits');
  expect(all).toContain('Avery Stone');
  expect(all).toContain('Sent a reply');
  expect(all).toContain('Can we pay monthly?');
  expect(all).toContain('Avery Stone suggested 2 changes.');
  // Copy link only for the person whose email could not be sent.
  expect([...host.querySelectorAll('[data-cs-copy]')].map((b) => b.getAttribute('data-cs-copy'))).toEqual(['https://lanaai.io/doc/a#k=b']);
  click(w, host.querySelector('[data-cs-review]'));
  expect(onOpenDocument).toHaveBeenCalledWith('doc-1', { review: 'redlines' });
});

test('reply, next round and resend call Chef, then reload', async () => {
  const api = {
    getClientShare: jest.fn(() => Promise.resolve(share())),
    postClientShareMessage: jest.fn(() => Promise.resolve({})),
    createClientShareRound: jest.fn(() => Promise.resolve({})),
    resendClientShareRecipient: jest.fn(() => Promise.resolve({})),
  };
  const { host, w, onChanged } = await mount(api);
  host.querySelector('[data-cs-reply]').value = ' Yes, monthly works. ';
  click(w, host.querySelector('[data-cs-reply-send]'));
  await settle();
  expect(api.postClientShareMessage).toHaveBeenCalledWith('sh-1', { body: 'Yes, monthly works.' }, KEY);
  expect(text(host.querySelector('[data-cs-msg]'))).toBe('Reply sent.');

  host.querySelectorAll('[data-cs-perm][data-cs-scope="round"]').forEach((t) => { t.checked = t.getAttribute('data-cs-perm') === 'sign'; });
  click(w, host.querySelector('[data-cs-round-send]'));
  await settle();
  expect(api.createClientShareRound).toHaveBeenCalledWith('sh-1', { permissions: { comment: false, suggest: false, sign: true } }, KEY);

  click(w, host.querySelector('[data-cs-resend="r-1"]'));
  await settle();
  expect(api.resendClientShareRecipient).toHaveBeenCalledWith('sh-1', 'r-1', KEY);
  expect(api.getClientShare).toHaveBeenCalledTimes(4);
  expect(onChanged).toHaveBeenCalledTimes(3);
});

test("a refused next round shows Chef's message as given", async () => {
  const refusal = Object.assign(new Error('x'), { status: 409, data: { error: { code: 'SUGGESTIONS_UNDECIDED', message: 'Decide the 2 suggested edits before asking for a signature.' } } });
  const api = { getClientShare: jest.fn(() => Promise.resolve(share())), createClientShareRound: jest.fn(() => Promise.reject(refusal)) };
  const { host, w } = await mount(api);
  host.querySelectorAll('[data-cs-perm][data-cs-scope="round"]').forEach((t) => { t.checked = true; });
  click(w, host.querySelector('[data-cs-round-send]'));
  await settle();
  expect(text(host.querySelector('[data-cs-msg]'))).toBe('Decide the 2 suggested edits before asking for a signature.');
});

test('an empty reply is not sent', async () => {
  const api = { getClientShare: jest.fn(() => Promise.resolve(share())), postClientShareMessage: jest.fn() };
  const { host, w } = await mount(api);
  host.querySelector('[data-cs-reply]').value = '  ';
  click(w, host.querySelector('[data-cs-reply-send]'));
  await settle();
  expect(api.postClientShareMessage).not.toHaveBeenCalled();
  expect(text(host.querySelector('[data-cs-msg]'))).toBe('Write a reply first.');
});

test('a completed share: the signed copy, no actions', async () => {
  const api = { getClientShare: jest.fn(() => Promise.resolve(share({ status: 'completed', signed_document_id: 'doc-9', pending_suggested_edits: [] }))) };
  const { host, w, onOpenDocument } = await mount(api);
  expect(text(host)).toContain('Signed by everyone');
  expect(host.querySelector('[data-cs-reply-send]')).toBeNull();
  expect(host.querySelector('[data-cs-round-send]')).toBeNull();
  expect(host.querySelector('[data-cs-resend]')).toBeNull();
  expect(host.querySelector('[data-cs-cancel-share]')).toBeNull();
  click(w, host.querySelector('[data-cs-open="doc-9"]'));
  expect(onOpenDocument).toHaveBeenCalledWith('doc-9', {});
});

describe('delivery and email setup', () => {
  const setup = { required: true, message: 'Connect Gmail or Outlook to email clients from LANA.', connectors: ['gmail', 'outlook'] };

  test('each person shows how they got the link; Copy link only for link_only', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({ recipients: [
      { id: 'r-1', name: 'Avery Stone', role: 'signer', status: 'opened', delivery: 'email_connected_account' },
      { id: 'r-2', name: 'Jordan Stone', role: 'signer', status: 'pending', delivery: 'email_firm_route' },
      { id: 'r-3', name: 'Sam Ortiz', role: 'cc', status: 'pending', delivery: 'link_only', link: 'https://lanaai.io/doc/a#k=b' },
    ] }))) };
    const { host } = await mount(api);
    expect([...host.querySelectorAll('.cs-delivery')].map((el) => el.textContent)).toEqual([
      'Sent from your connected mailbox', "Sent from the firm's email", 'Copy the link and send it yourself',
    ]);
    expect([...host.querySelectorAll('[data-cs-copy]')].map((b) => b.getAttribute('data-cs-copy'))).toEqual(['https://lanaai.io/doc/a#k=b']);
  });

  test('a stopped share no longer tells anyone to copy and send the link', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({ status: 'cancelled', recipients: [
      { id: 'r-3', name: 'Sam Ortiz', role: 'signer', status: 'opened', delivery: 'link_only' },
    ] }))) };
    const { host } = await mount(api);
    expect(text(host)).not.toContain('Copy the link and send it yourself');
  });

  test.each([
    ['a user: only "Set up email", which opens their own Plugins & Connections', false, ['personal']],
    ['an admin: also "Firm email settings"', true, ['firm', 'personal']],
  ])('a resend that needs email setup shows the note; %s', async (_name, admin, buttons) => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share())), resendClientShareRecipient: jest.fn(() => Promise.resolve({ data: { email_setup: setup } })) };
    const { host, w } = await mount(api);
    expect(host.querySelector('.cs-setup')).toBeNull();
    w.Lex = { Auth: { isAdmin: () => admin } };
    const personal = jest.fn();
    w.LanaClientShareUI.nav.personal = personal;
    click(w, host.querySelector('[data-cs-resend="r-1"]'));
    await settle();
    expect(text(host.querySelector('.cs-setup'))).toContain('Connect Gmail or Outlook to email clients from LANA.');
    expect([...host.querySelectorAll('[data-cs-setup-email]')].map((b) => b.getAttribute('data-cs-setup-email'))).toEqual(buttons);
    click(w, host.querySelector('[data-cs-setup-email="personal"]'));
    expect(personal).toHaveBeenCalledTimes(1);
  });

  test('the default "Set up email" target is Settings, Plugins & Connections', () => {
    const src = read('components/client-share.js');
    expect(src).toContain("global.location.href = 'settings-v2.html#connectors';");
  });

  test('after sending: the setup note beside the links to copy, and the send is not blocked', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    for (const rel of ['time-utils.js', 'lex/lex.core.js', 'lex/components/foundation/lex-modal.js', 'shared/client-share.js', 'components/client-share.js']) w.eval(read(rel));
    const onSent = jest.fn();
    const api = { createClientShare: jest.fn(() => Promise.resolve({ data: {
      share: { id: 'sh-1', status: 'sent' },
      recipients: [{ id: 'r-1', name: 'Avery Stone', email: 'avery@example.com', delivery: 'link_only', link: 'https://lanaai.io/doc/a#k=b' }],
      email_setup: Object.assign({}, setup, { connectors: ['gmail'] }),
    } })) };
    w.Lex.Auth = { isAdmin: () => true };
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'doc-1', documentTitle: 'Letter.docx', contacts: [{ name: 'Avery Stone', email: 'avery@example.com', role: 'client' }], onSent });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    modal.querySelector('[data-cs-name]').value = 'Avery Stone';
    modal.querySelector('[data-cs-email]').value = 'avery@example.com';
    modal.querySelector('[data-cs-role]').value = 'signer';
    modal.querySelectorAll('[data-cs-perm]').forEach((t) => { t.checked = t.hasAttribute('checked'); });
    click(w, modal.querySelector('[data-cs-send]'));
    await settle();
    expect(api.createClientShare).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(text(modal)).toContain('Connect Gmail or Outlook to email clients from LANA.');
    expect(modal.querySelector('[data-cs-copy]').getAttribute('data-cs-copy')).toBe('https://lanaai.io/doc/a#k=b');
    // Admin: "Firm email settings" opens Data Connectors on the one named connector.
    w.Lex.Nav = { go: jest.fn() };
    click(w, modal.querySelector('[data-cs-setup-email="firm"]'));
    expect(w.Lex.Nav.go).toHaveBeenCalledWith('data-connectors.html', { params: { connector: 'gmail' } });
    expect(w.document.querySelector('[data-testid="client-share-send"]')).toBeNull();
  });
});

describe('suggested edits in the panel', () => {
  const edits = [
    { id: 'e-1', document_id: 'their-copy', review_document_id: 'firm-round-1', recipient_name: 'Avery Stone', change_count: 2 },
    { id: 'e-2', document_id: 'their-copy-2', status: 'not_proposed', reason: 'The changes were in a table LANA cannot read.', recipient_name: 'Avery Stone', change_count: 1 },
  ];

  test('"Review edits" opens the firm document; unplaced edits offer "Open their copy" and "Dismiss"', async () => {
    let current = share({ pending_suggested_edits: edits });
    const api = {
      getClientShare: jest.fn(() => Promise.resolve(current)),
      dismissClientShareSuggestion: jest.fn(() => { current = share({ pending_suggested_edits: [edits[0]] }); return Promise.resolve({}); }),
    };
    const { host, w, onOpenDocument } = await mount(api);
    click(w, host.querySelector('[data-cs-review]'));
    expect(onOpenDocument).toHaveBeenLastCalledWith('firm-round-1', { review: 'redlines' });
    expect(text(host)).toContain('LANA could not turn these changes into redlines. Open their copy to read them, then dismiss.');
    expect(text(host)).toContain('The changes were in a table LANA cannot read.');
    expect(host.querySelectorAll('[data-cs-review]').length).toBe(1);
    click(w, host.querySelector('[data-cs-open="their-copy-2"]'));
    expect(onOpenDocument).toHaveBeenLastCalledWith('their-copy-2', {});
    click(w, host.querySelector('[data-cs-dismiss="e-2"]'));
    await settle();
    expect(api.dismissClientShareSuggestion).toHaveBeenCalledWith('sh-1', 'e-2');
    expect(host.querySelector('[data-cs-dismiss]')).toBeNull();
    expect(text(host)).not.toContain('Changes to read');
    expect(text(host.querySelector('[data-cs-msg]'))).toBe('Dismissed.');
  });

  test("turning on Signature while edits are undecided shows Chef's 409 word for word", async () => {
    const message = 'Decide or dismiss the suggested edits before turning on Signature.';
    const api = {
      getClientShare: jest.fn(() => Promise.resolve(share({ pending_suggested_edits: edits }))),
      createClientShareRound: jest.fn(() => Promise.reject(Object.assign(new Error('Request failed'), { status: 409, data: { error: { code: 'SUGGESTED_EDITS_UNDECIDED', message } } }))),
    };
    const { host, w } = await mount(api);
    host.querySelectorAll('[data-cs-perm][data-cs-scope="round"]').forEach((t) => { t.checked = t.getAttribute('data-cs-perm') === 'sign'; });
    click(w, host.querySelector('[data-cs-round-send]'));
    await settle();
    expect(api.createClientShareRound).toHaveBeenCalledWith('sh-1', { permissions: { comment: false, suggest: false, sign: true } }, KEY);
    expect(text(host.querySelector('[data-cs-msg]'))).toBe(message);
  });

  test('after a decline the firm sends a new round; the panel shows only the new round\'s statuses', async () => {
    let current = share({ status: 'declined', pending_suggested_edits: [], recipients: [{ id: 'r-1', name: 'Avery Stone', role: 'signer', status: 'declined' }] });
    const api = {
      getClientShare: jest.fn(() => Promise.resolve(current)),
      createClientShareRound: jest.fn(() => {
        current = share({ status: 'awaiting_signature', pending_suggested_edits: [], rounds: [{ round_number: 1 }, { round_number: 2, permissions: { sign: true } }], recipients: [{ id: 'r-1', name: 'Avery Stone', role: 'signer', status: 'pending' }] });
        return Promise.resolve({});
      }),
    };
    const { host, w } = await mount(api);
    expect(text(host)).toContain('Declined');
    host.querySelectorAll('[data-cs-perm][data-cs-scope="round"]').forEach((t) => { t.checked = t.getAttribute('data-cs-perm') === 'sign'; });
    click(w, host.querySelector('[data-cs-round-send]'));
    await settle();
    expect(api.createClientShareRound).toHaveBeenCalledTimes(1);
    expect(text(host)).toContain('Waiting for signature');
    expect(text(host)).toContain('Round 2');
    expect(text(host)).toContain('Not opened yet');
    expect(text(host)).not.toContain('Declined');
  });
});

describe('production review in the panel', () => {
  test('signing not allowed: the round Signature toggle is off and disabled with the reason; a warning shows under it', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({ rounds: [{ round_number: 1, permissions: { comment: true, sign: true } }], sign_allowed: false, sign_blocked_reason: 'A power of attorney needs a notary.' }))) };
    const { host } = await mount(api);
    const sign = host.querySelector('[data-cs-perm="sign"][data-cs-scope="round"]');
    expect(sign.hasAttribute('disabled')).toBe(true);
    expect(sign.hasAttribute('checked')).toBe(false);
    expect(text(host.querySelector('[data-cs-sign-blocked]'))).toBe('A power of attorney needs a notary.');
    const warned = await mount({ getClientShare: jest.fn(() => Promise.resolve(share({ sign_warning: 'Both spouses must sign.' }))) });
    expect(warned.host.querySelector('[data-cs-perm="sign"]').hasAttribute('disabled')).toBe(false);
    expect(text(warned.host.querySelector('[data-cs-sign-warning]'))).toBe('Both spouses must sign.');
  });

  test('a disabled Signature toggle is never sent as on', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({ sign_allowed: false }))), createClientShareRound: jest.fn(() => Promise.resolve({})) };
    const { host, w } = await mount(api);
    host.querySelectorAll('[data-cs-perm][data-cs-scope="round"]').forEach((t) => { t.checked = true; });
    click(w, host.querySelector('[data-cs-round-send]'));
    await settle();
    expect(api.createClientShareRound).toHaveBeenCalledWith('sh-1', { permissions: { comment: true, suggest: true, sign: false } }, KEY);
  });

  test('a link-only signer shows their code with the phone note', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({ recipients: [
      { id: 'r-1', name: 'Avery Stone', role: 'signer', status: 'pending', delivery: 'link_only', link: 'https://lanaai.io/doc/a#k=b', signing_code: '482913' },
    ] }))) };
    const { host } = await mount(api);
    expect(text(host.querySelector('.cs-code__value'))).toBe('482913');
    expect(text(host.querySelector('.cs-code__note'))).toBe('Give this code to them by phone, not in the same message as the link.');
    expect(host.querySelector('[data-cs-copy]')).not.toBeNull();
  });

  test('"Replace link" asks first, then calls Chef', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share())), replaceClientShareRecipientLink: jest.fn(() => Promise.resolve({})) };
    const { host, w } = await mount(api);
    const confirmAsync = jest.fn(() => Promise.resolve(false));
    w.Lex = { Modal: { confirmAsync } };
    click(w, host.querySelector('[data-cs-replace="r-1"]'));
    await settle();
    expect(confirmAsync).toHaveBeenCalledWith('Replace their link?', 'Their old link stops working. They get a new one.', { confirmText: 'Replace link' });
    expect(api.replaceClientShareRecipientLink).not.toHaveBeenCalled();
    confirmAsync.mockResolvedValue(true);
    click(w, host.querySelector('[data-cs-replace="r-1"]'));
    await settle();
    expect(api.replaceClientShareRecipientLink).toHaveBeenCalledWith('sh-1', 'r-1', KEY);
    expect(text(host.querySelector('[data-cs-msg]'))).toBe('Link replaced. Their old link no longer works.');
  });

  test('a completed share offers "Email signed copy"; the answer says how many were emailed', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({ status: 'completed', signed_document_id: 'doc-9', pending_suggested_edits: [] }))), sendClientShareSignedCopy: jest.fn(() => Promise.resolve({ data: { emailed: 2 } })) };
    const { host, w } = await mount(api);
    expect(host.querySelector('[data-cs-replace]')).toBeNull();
    expect(text(host.querySelector('[data-cs-send-signed]'))).toBe('Email signed copy');
    click(w, host.querySelector('[data-cs-send-signed]'));
    await settle();
    expect(api.sendClientShareSignedCopy).toHaveBeenCalledWith('sh-1', KEY);
    expect(text(host.querySelector('[data-cs-msg]'))).toBe('Signed copy emailed to 2 people.');
  });

  test('with no email connected, nothing is said to be sent: each link already shows the signed copy', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({ status: 'completed', signed_document_id: 'doc-9', pending_suggested_edits: [] }))), sendClientShareSignedCopy: jest.fn(() => Promise.resolve({ data: { emailed: 0, available_until: '2027-01-03T00:00:00.000Z' } })) };
    const { host, w } = await mount(api);
    click(w, host.querySelector('[data-cs-send-signed]'));
    await settle();
    expect(text(host.querySelector('[data-cs-msg]'))).toBe('No email was sent because no email is connected. Each person can open the signed copy from their link until Jan 3, 2027.');
  });

  test('a stuck share says why in plain words', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({ status: 'partially_signed', attention: { message: 'The letter changed after Avery signed. Send a new round to collect signatures again.' } }))) };
    const { host } = await mount(api);
    expect(text(host.querySelector('.cs-attention'))).toBe('The letter changed after Avery signed. Send a new round to collect signatures again.');
  });

  test('the send dialog reads the gate before any share exists', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    for (const rel of ['time-utils.js', 'lex/lex.core.js', 'lex/components/foundation/lex-modal.js', 'shared/client-share.js', 'components/client-share.js']) w.eval(read(rel));
    const api = { getClientShares: jest.fn(() => Promise.resolve({ data: { shares: [], sign_allowed: false, sign_blocked_reason: 'A will needs witnesses.' } })) };
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'doc-1', documentTitle: 'Will.docx' });
    await settle();
    expect(api.getClientShares).toHaveBeenCalledWith('doc-1', { quietStatuses: [404] });
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    const sign = modal.querySelector('[data-cs-perm="sign"]');
    expect(sign.hasAttribute('disabled')).toBe(true);
    expect(text(modal.querySelector('[data-cs-sign-blocked]'))).toBe('A will needs witnesses.');
  });
});

describe('operations review in the panel', () => {
  test('refused responses show in a "Did not count" list; each person shows a short reference, never the link', async () => {
    const api = { getClientShare: jest.fn(() => Promise.resolve(share({
      refused_responses: [{ recipient_name: 'Avery Stone', refused_at: '2026-12-04T17:00:00Z', reason_text: 'Avery signed an older version, so it did not count. Send a new round for them to sign.' }],
      recipients: [{ id: 'r-1', name: 'Avery Stone', role: 'signer', status: 'pending', delivery: 'link_only', link: 'https://lanaai.io/doc/a#k=b', reference: 'Zx81Qp0aB7c2' }],
    }))) };
    const { host } = await mount(api);
    const refused = host.querySelector('[data-cs-refused]');
    expect(text(refused)).toContain('Did not count');
    expect(text(refused)).toContain('Avery signed an older version, so it did not count. Send a new round for them to sign.');
    expect(text(host.querySelector('.cs-ref'))).toBe('Reference: Zx81Qp0a');
  });

  test('a double click sends once; a retry after no answer reuses the key; after a refusal the key is new', async () => {
    let finish;
    const resend = jest.fn(() => new Promise((resolve, reject) => { finish = { resolve, reject }; }));
    const api = { getClientShare: jest.fn(() => Promise.resolve(share())), resendClientShareRecipient: resend };
    const { host, w } = await mount(api);
    click(w, host.querySelector('[data-cs-resend="r-1"]'));
    click(w, host.querySelector('[data-cs-resend="r-1"]'));
    expect(resend).toHaveBeenCalledTimes(1);
    expect(text(host.querySelector('[data-cs-msg]'))).toBe('Sending... This can take a minute.');
    finish.reject(Object.assign(new Error('The request timed out.'), { status: 0 }));
    await settle();
    expect(text(host.querySelector('[data-cs-msg]'))).toBe('The request timed out. Trying again is safe. It will not send twice.');
    click(w, host.querySelector('[data-cs-resend="r-1"]'));
    expect(resend.mock.calls[1][2]).toEqual(resend.mock.calls[0][2]);
    finish.reject(Object.assign(new Error('They already signed.'), { status: 409 }));
    await settle();
    click(w, host.querySelector('[data-cs-resend="r-1"]'));
    expect(resend.mock.calls[2][2].idempotencyKey).not.toBe(resend.mock.calls[0][2].idempotencyKey);
  });

  test('the dialog keeps one key across a retry with no answer, and says suggested edits come back as copies', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    for (const rel of ['time-utils.js', 'lex/lex.core.js', 'lex/components/foundation/lex-modal.js', 'shared/client-share.js', 'components/client-share.js']) w.eval(read(rel));
    const create = jest.fn()
      .mockRejectedValueOnce(Object.assign(new Error('No answer from LANA.'), { status: 0 }))
      .mockResolvedValueOnce({ data: { share: { id: 'sh-1' } } });
    const api = { getClientShares: jest.fn(() => Promise.resolve({ data: { shares: [], suggest_mode: 'copies' } })), createClientShare: create };
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'doc-1', documentTitle: 'Letter.docx', contacts: [{ name: 'Avery Stone', email: 'avery@example.com', role: 'client' }] });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    expect(text(modal.querySelector('[data-cs-suggest-copies]'))).toBe('Their changes come back as a copy to read, not as redlines.');
    modal.querySelector('[data-cs-name]').value = 'Avery Stone';
    modal.querySelector('[data-cs-email]').value = 'avery@example.com';
    modal.querySelector('[data-cs-role]').value = 'signer';
    modal.querySelectorAll('[data-cs-perm]').forEach((t) => { t.checked = t.hasAttribute('checked'); });
    click(w, modal.querySelector('[data-cs-send]'));
    click(w, modal.querySelector('[data-cs-send]'));
    await settle();
    expect(create).toHaveBeenCalledTimes(1);
    expect(text(modal.querySelector('[data-cs-msg]'))).toBe('No answer from LANA. Trying again is safe. It will not send twice.');
    click(w, modal.querySelector('[data-cs-send]'));
    await settle();
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][2]).toEqual(create.mock.calls[0][2]);
    expect(create.mock.calls[0][2].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('delivery_from in the dialog and the panel', () => {
  test('after sending, the dialog lists who was emailed and from which mailbox', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    for (const rel of ['time-utils.js', 'lex/lex.core.js', 'lex/components/foundation/lex-modal.js', 'shared/client-share.js', 'components/client-share.js']) w.eval(read(rel));
    const api = { getClientShares: jest.fn(() => Promise.resolve({ data: { shares: [] } })), createClientShare: jest.fn(() => Promise.resolve({ data: {
      share: { id: 'sh-1', status: 'sent' },
      recipients: [
        { id: 'r-1', name: 'Avery Stone', email: 'avery@example.com', delivery: 'email_connected_account', delivery_from: 'pat@firm.example' },
        { id: 'r-2', name: 'Jordan Stone', email: 'jordan@example.com', delivery: 'email_firm_route', delivery_from: null },
      ],
    } })) };
    w.LanaClientShareUI.openSendDialog({ api, documentId: 'doc-1', documentTitle: 'Letter.docx' });
    await settle();
    const modal = w.document.querySelector('[data-testid="client-share-send"]');
    modal.querySelector('[data-cs-name]').value = 'Avery Stone';
    modal.querySelector('[data-cs-email]').value = 'avery@example.com';
    modal.querySelector('[data-cs-role]').value = 'signer';
    modal.querySelectorAll('[data-cs-perm]').forEach((t) => { t.checked = t.hasAttribute('checked'); });
    click(w, modal.querySelector('[data-cs-send]'));
    await settle();
    expect(api.createClientShare).toHaveBeenCalledTimes(1);
    expect([...modal.querySelectorAll('[data-cs-emailed] .cs-delivery')].map((el) => el.textContent)).toEqual([
      'Sent from pat@firm.example', "Sent from the firm's email",
    ]);
    expect(modal.querySelector('[data-cs-copy]')).toBeNull();
  });

  test('each person shows the mailbox; resend and send signed copy say where they went from', async () => {
    const api = {
      getClientShare: jest.fn(() => Promise.resolve(share({ recipients: [
        { id: 'r-1', name: 'Avery Stone', role: 'signer', status: 'pending', delivery: 'email_connected_account', delivery_from: 'pat@firm.example' },
      ] }))),
      resendClientShareRecipient: jest.fn(() => Promise.resolve({ data: { recipient: { id: 'r-1', delivery: 'email_connected_account', delivery_from: 'pat@firm.example' } } })),
    };
    const { host, w } = await mount(api);
    expect(text(host.querySelector('.cs-delivery'))).toBe('Sent from pat@firm.example');
    click(w, host.querySelector('[data-cs-resend="r-1"]'));
    await settle();
    expect(text(host.querySelector('[data-cs-msg]'))).toBe('Sent again. Sent from pat@firm.example.');

    const done = await mount({
      getClientShare: jest.fn(() => Promise.resolve(share({ status: 'completed', signed_document_id: 'doc-9', pending_suggested_edits: [] }))),
      sendClientShareSignedCopy: jest.fn(() => Promise.resolve({ data: { emailed: 1, delivery: 'email_connected_account', delivery_from: null } })),
    });
    click(done.w, done.host.querySelector('[data-cs-send-signed]'));
    await settle();
    expect(text(done.host.querySelector('[data-cs-msg]'))).toBe('Signed copy emailed to 1 person. Sent from your connected mailbox.');
  });
});
