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
  expect(api.postClientShareMessage).toHaveBeenCalledWith('sh-1', { body: 'Yes, monthly works.' });
  expect(text(host.querySelector('[data-cs-msg]'))).toBe('Reply sent.');

  host.querySelectorAll('[data-cs-perm][data-cs-scope="round"]').forEach((t) => { t.checked = t.getAttribute('data-cs-perm') === 'sign'; });
  click(w, host.querySelector('[data-cs-round-send]'));
  await settle();
  expect(api.createClientShareRound).toHaveBeenCalledWith('sh-1', { permissions: { comment: false, suggest: false, sign: true } });

  click(w, host.querySelector('[data-cs-resend="r-1"]'));
  await settle();
  expect(api.resendClientShareRecipient).toHaveBeenCalledWith('sh-1', 'r-1');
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
      'Emailed from your account', 'Emailed by the firm', 'Copy the link and send it yourself',
    ]);
    expect([...host.querySelectorAll('[data-cs-copy]')].map((b) => b.getAttribute('data-cs-copy'))).toEqual(['https://lanaai.io/doc/a#k=b']);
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
    expect(src).toContain("global.location.href = 'settings-v2.html#plugins';");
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
