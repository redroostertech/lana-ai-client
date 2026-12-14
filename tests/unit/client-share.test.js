'use strict';

/**
 * Send to client (pure view models): status words, the send form check
 * and request bodies, and reading Chef's share answers. Fictional names only.
 */
const S = require('../../src/js/shared/client-share.js');

const err = (status, message, code) => Object.assign(new Error('Request failed'), { status, data: { error: { code, message } } });

describe('status words', () => {
  test.each([
    ['sent', 'Sent', 'waiting'],
    ['in_review', 'Being reviewed', 'waiting'],
    ['changes_returned', 'Changes sent back', 'attention'],
    ['new_version_to_send', 'New version to send', 'attention'],
    ['awaiting_signature', 'Waiting for signature', 'waiting'],
    ['partially_signed', 'Partly signed', 'waiting'],
    ['completed', 'Signed by everyone', 'done'],
    ['declined', 'Declined', 'stopped'],
    ['cancelled', 'Canceled', 'ended'],
    ['expired', 'Expired', 'ended'],
    ['something_new', 'Something new', 'waiting'],
  ])('share %s reads "%s"', (status, label, tone) => {
    expect(S.shareStatus(status)).toEqual({ label, tone });
  });

  test.each([
    ['pending', 'Not opened yet'],
    ['opened', 'Opened'],
    ['responded', 'Sent a reply'],
    ['signed', 'Signed'],
    ['declined', 'Declined'],
    [undefined, 'Not opened yet'],
  ])('recipient %s reads "%s"', (status, label) => {
    expect(S.recipientStatusLabel(status)).toBe(label);
  });

  test('permissions in words', () => {
    expect(S.permissionText({ comment: true, suggest: false, sign: true })).toBe('Comments and questions, Signature');
    expect(S.permissionText({})).toBe('Read only');
  });

  test("the server's refusal is shown as given", () => {
    expect(S.errorText(err(409, 'Decide the suggested edits before asking for a signature.', 'SUGGESTIONS_UNDECIDED')))
      .toBe('Decide the suggested edits before asking for a signature.');
    expect(S.errorText(Object.assign(new Error(''), { status: 403 }))).toBe("You don't have access to send this document.");
    expect(S.errorText(new Error(''))).toBe('Something went wrong. Try again.');
  });
});

describe('send form', () => {
  test('starts with the defaults: comment on, sign on, suggest off, 14 days', () => {
    const form = S.defaultSendForm([]);
    expect(form.permissions).toEqual({ comment: true, suggest: false, sign: true });
    expect(form.expiresInDays).toBe(14);
    expect(form.recipients).toEqual([{ name: '', email: '', role: 'signer' }]);
  });

  test('prefills the client contacts that have an email, once each', () => {
    const contacts = [
      { name: 'Dana Reyes', email: 'dana@example.com', role: 'client' },
      { full_name: 'Sam Ortiz', email: 'sam@example.com', is_primary: true, role: 'spouse' },
      { name: 'Pat Lee', email: 'PAT@example.com', role: 'opposing_counsel' },
      { name: 'No Email', role: 'client' },
      { name: 'Dana again', email: 'DANA@example.com', role: 'client' },
    ];
    expect(S.recipientsFromContacts(contacts)).toEqual([
      { name: 'Dana Reyes', email: 'dana@example.com', role: 'signer' },
      { name: 'Sam Ortiz', email: 'sam@example.com', role: 'signer' },
    ]);
  });

  test('no client contact: one blank row (other contacts are not guessed)', () => {
    expect(S.recipientsFromContacts([{ name: 'Pat Lee', email: 'pat@example.com', role: 'witness' }]))
      .toEqual([{ name: '', email: '', role: 'signer' }]);
  });

  test('a complete form becomes the request body (blank rows dropped, text trimmed)', () => {
    const result = S.validateSendForm({
      recipients: [
        { name: ' Dana Reyes ', email: 'dana@example.com ', role: 'signer' },
        { name: '', email: '', role: 'reviewer' },
        { name: 'Sam Ortiz', email: 'sam@example.com', role: 'cc' },
      ],
      permissions: { comment: true, suggest: true, sign: true },
      message: '  Please read before Friday.  ',
      expiresInDays: '30',
      engagementLetterId: 'L-1',
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.body).toEqual({
      recipients: [
        { name: 'Dana Reyes', email: 'dana@example.com', role: 'signer' },
        { name: 'Sam Ortiz', email: 'sam@example.com', role: 'cc' },
      ],
      permissions: { comment: true, suggest: true, sign: true },
      expires_in_days: 30,
      message: 'Please read before Friday.',
      engagement_letter_id: 'L-1',
    });
  });

  test('no message and no expiry: no message field, 14 days', () => {
    const result = S.validateSendForm({ recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'signer' }], permissions: { sign: true } });
    expect(result.body).toEqual({
      recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'signer' }],
      permissions: { comment: false, suggest: false, sign: true },
      expires_in_days: 14,
    });
  });

  test.each([
    ['nobody to send to', { recipients: [{ name: '', email: '' }], permissions: { comment: true } }, 'Add at least one person to send it to.'],
    ['missing name', { recipients: [{ name: '', email: 'a@example.com', role: 'reviewer' }], permissions: { comment: true } }, 'Add a name for person 1.'],
    ['missing email', { recipients: [{ name: 'Dana', email: '', role: 'reviewer' }], permissions: { comment: true } }, 'Add an email for person 1.'],
    ['bad email', { recipients: [{ name: 'Dana', email: 'dana@example', role: 'reviewer' }], permissions: { comment: true } }, 'Check the email for person 1. It does not look right.'],
    ['two @', { recipients: [{ name: 'Dana', email: 'da@na@example.com', role: 'reviewer' }], permissions: { comment: true } }, 'Check the email for person 1. It does not look right.'],
    ['unknown role', { recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'owner' }], permissions: { comment: true } }, 'Choose what person 1 can do.'],
    ['same email twice', { recipients: [{ name: 'A', email: 'a@example.com', role: 'reviewer' }, { name: 'B', email: 'A@example.com', role: 'reviewer' }], permissions: { comment: true } }, 'A@example.com is on the list twice.'],
    ['every toggle off', { recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'signer' }], permissions: {} }, 'Turn on at least one: comments, suggested edits or signature.'],
    ['signature with nobody signing', { recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'reviewer' }], permissions: { sign: true } }, 'Signature is on, but nobody is set to sign. Set someone to "Signs" or turn signature off.'],
    ['expiry 0', { recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'signer' }], permissions: { sign: true }, expiresInDays: 0 }, 'The link can last from 1 to 60 days.'],
    ['expiry 61', { recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'signer' }], permissions: { sign: true }, expiresInDays: 61 }, 'The link can last from 1 to 60 days.'],
    ['expiry 2.5', { recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'signer' }], permissions: { sign: true }, expiresInDays: '2.5' }, 'The link can last from 1 to 60 days.'],
    ['message too long', { recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'signer' }], permissions: { sign: true }, message: 'x'.repeat(4001) }, 'The message is too long. Keep it under 4000 characters.'],
  ])('refuses %s', (_name, form, message) => {
    const result = S.validateSendForm(form);
    expect(result.ok).toBe(false);
    expect(result.body).toBeNull();
    expect(result.errors.map((e) => e.message)).toContain(message);
  });

  test('the edges that are allowed: 1 and 60 days, a signer with signature on', () => {
    [1, 60].forEach((days) => {
      expect(S.validateSendForm({ recipients: [{ name: 'Dana', email: 'dana@example.com', role: 'signer' }], permissions: { sign: true }, expiresInDays: days }).ok).toBe(true);
    });
  });

  test('next round and reply bodies', () => {
    expect(S.validateRoundForm({ permissions: { sign: true }, message: ' Updated fee. ' }))
      .toEqual({ ok: true, errors: [], body: { permissions: { comment: false, suggest: false, sign: true }, message: 'Updated fee.' } });
    expect(S.validateRoundForm({ permissions: {} }).ok).toBe(false);
    expect(S.replyBody('  Yes, Friday works. ', 'm-1')).toEqual({ body: 'Yes, Friday works.', in_reply_to: 'm-1' });
    expect(S.replyBody('Thanks')).toEqual({ body: 'Thanks' });
    expect(S.replyBody('   ')).toBeNull();
  });
});

describe("reading Chef's answers", () => {
  const detail = {
    success: true,
    data: {
      id: 'sh-1',
      document_id: 'doc-1',
      document_title: 'Engagement letter.docx',
      status: 'changes_returned',
      expires_at: '2026-12-18T12:00:00Z',
      rounds: [
        { round_number: 2, permissions: { comment: true, suggest: true, sign: false }, created_at: '2026-12-05T15:00:00Z' },
        { round_number: 1, permissions: { comment: true, suggest: false, sign: true }, created_at: '2026-12-04T15:00:00Z' },
      ],
      recipients: [
        { id: 'r-1', name: 'Dana Reyes', email: 'dana@example.com', role: 'signer', status: 'opened', opened_at: '2026-12-05T16:00:00Z' },
        { id: 'r-2', name: 'Sam Ortiz', email: 'sam@example.com', role: 'reviewer', status: 'pending', delivery: 'link_only', link: 'https://lanaai.io/doc/abc#k=x' },
      ],
      messages: [
        { id: 'm-1', author_name: 'Dana Reyes', body: 'Is the fee monthly?', created_at: '2026-12-05T16:10:00Z' },
        { id: 'm-2', from: 'firm', author_name: 'Alex Kim', body: 'Yes, monthly.', in_reply_to: 'm-1', created_at: '2026-12-05T16:20:00Z' },
      ],
      pending_suggested_edits: [{ id: 'e-1', redline_review_id: 'rb-9', recipient_name: 'Dana Reyes', change_count: 3, created_at: '2026-12-05' }],
    },
  };

  test('the panel view model', () => {
    const vm = S.shareViewModel(detail);
    expect(vm).toMatchObject({
      id: 'sh-1',
      documentId: 'doc-1',
      title: 'Engagement letter.docx',
      statusLabel: 'Changes sent back',
      tone: 'attention',
      open: true,
      roundText: 'Round 2: Comments and questions, Suggested edits',
      commentsOn: true,
      signedDocumentId: '',
      canReply: true,
      canSendRound: true,
      canCancel: true,
      canResend: true,
    });
    expect(vm.expiresText).toBe('Link works until Dec 18, 2026');
    expect(vm.recipients[0]).toMatchObject({ id: 'r-1', roleLabel: 'Signs', statusLabel: 'Opened', linkOnly: false, signedText: '' });
    expect(vm.recipients[0].openedText).toMatch(/^Opened Sat, Dec 5, 2026 /);
    expect(vm.recipients[1]).toMatchObject({ roleLabel: 'Reviews', statusLabel: 'Not opened yet', linkOnly: true, link: 'https://lanaai.io/doc/abc#k=x', openedText: '' });
    expect(vm.messages.map((m) => [m.author, m.fromFirm, m.body, m.inReplyTo])).toEqual([
      ['Dana Reyes', false, 'Is the fee monthly?', ''],
      ['Alex Kim', true, 'Yes, monthly.', 'm-1'],
    ]);
    expect(vm.pendingEdits).toEqual([{ id: 'e-1', reviewId: 'rb-9', documentId: 'doc-1', reviewDocumentId: 'doc-1', notProposed: false, reason: '', text: 'Dana Reyes suggested 3 changes on Dec 5, 2026.' }]);
    expect(vm.unplacedEdits).toEqual([]);
  });

  test('an ended share offers no actions; a completed one links the signed copy', () => {
    const done = S.shareViewModel({ id: 'sh-2', status: 'completed', signed_document_id: 'doc-9', expires_at: '2026-12-18', recipients: [], rounds: [] });
    expect(done).toMatchObject({ open: false, statusLabel: 'Signed by everyone', tone: 'done', signedDocumentId: 'doc-9', canReply: false, canSendRound: false, canCancel: false, canResend: false, round: null, roundText: '' });
    expect(done.expiresText).toBe('Link ended Dec 18, 2026');
  });

  test('a completed share says how long the signed copy stays on the links, not that the link ended', () => {
    const done = S.shareViewModel({ id: 'sh-3', status: 'completed', signed_document_id: 'doc-9', expires_at: '2027-01-03', executed_until: '2027-01-03', recipients: [], rounds: [] });
    expect(done.expiresText).toBe('Signed copy on the links until Jan 3, 2027');
  });

  test('a person reset to pending by a new round, who opened an earlier round, is not "Not opened yet"', () => {
    const vm = S.shareViewModel({ id: 'sh-4', status: 'awaiting_signature', recipients: [
      { id: 'r-1', name: 'Dana Reyes', status: 'pending', opened_at: '2026-12-05T10:00:00Z' },
      { id: 'r-2', name: 'Lee Park', status: 'pending' },
    ], rounds: [] });
    expect(vm.recipients.map((r) => r.statusLabel)).toEqual(['Not opened this round', 'Not opened yet']);
  });

  test('a list answer: newest share for the badge, null when none', () => {
    const list = { data: { shares: [
      { id: 'old', status: 'cancelled', created_at: '2026-12-01T00:00:00Z' },
      { id: 'new', status: 'awaiting_signature', created_at: '2026-12-04T00:00:00Z' },
    ] } };
    expect(S.latestShare(list)).toMatchObject({ id: 'new', statusLabel: 'Waiting for signature', tone: 'waiting', open: true });
    expect(S.latestShare([{ id: 'a', status: 'expired' }])).toMatchObject({ id: 'a', open: false });
    // Declined is not the end: the firm can send a new round.
    expect(S.latestShare([{ id: 'd', status: 'declined' }])).toMatchObject({ id: 'd', open: true });
    expect(S.latestShare({ data: { shares: [] } })).toBeNull();
    expect(S.latestShare(null)).toBeNull();
  });

  test('after sending: the people to copy a link for (email not set up)', () => {
    const created = { data: { share: { id: 'sh-1', status: 'sent' }, recipients: [
      { id: 'r-1', name: 'Dana', email: 'dana@example.com', delivery: 'email' },
      { id: 'r-2', name: 'Sam', email: 'sam@example.com', delivery: 'link_only', link: 'https://lanaai.io/doc/x#k=y' },
      { id: 'r-3', name: 'Pat', email: 'pat@example.com', delivery: 'link_only' },
    ] } };
    expect(S.shareOf(created)).toEqual({ id: 'sh-1', status: 'sent' });
    expect(S.linkOnlyRecipients(created).map((r) => [r.name, r.link])).toEqual([['Sam', 'https://lanaai.io/doc/x#k=y']]);
    expect(S.linkOnlyRecipients({ data: { id: 'sh-1', recipients: [{ name: 'Sam', delivery: 'link_only', link: 'L' }] } }).length).toBe(1);
  });
});

describe('delivery and email setup', () => {
  test.each([
    ['email_connected_account', 'Sent from your connected mailbox', false],
    ['email_firm_route', "Sent from the firm's email", false],
    ['link_only', 'Copy the link and send it yourself', true],
    [undefined, '', false],
  ])('delivery %s reads "%s"', (delivery, text, linkOnly) => {
    const vm = S.shareViewModel({ id: 's', status: 'sent', recipients: [{ id: 'r', name: 'Dana', delivery, link: 'https://lanaai.io/doc/x#k=y' }] });
    expect(vm.recipients[0]).toMatchObject({ deliveryText: text, linkOnly });
  });

  test("Chef's email setup note: its message, and which connector to open", () => {
    const both = S.emailSetupOf({ data: { share: { id: 's' }, email_setup: { required: true, message: 'Connect Gmail or Outlook to email clients from LANA.', connectors: ['gmail', 'outlook'] } } });
    expect(both).toEqual({ message: 'Connect Gmail or Outlook to email clients from LANA.', connectors: ['gmail', 'outlook'], connector: '' });
    expect(S.emailSetupOf({ email_setup: { required: true, connectors: ['Gmail'] } })).toEqual({
      message: 'Email is not set up, so LANA could not send the emails. Connect Gmail to send from LANA next time.',
      connectors: ['gmail'], connector: 'gmail',
    });
    expect(S.emailSetupOf({ email_setup: { required: true, connectors: ['gmail', 'outlook'] } }).message)
      .toBe('Email is not set up, so LANA could not send the emails. Connect Gmail or Outlook to send from LANA next time.');
    expect(S.emailSetupOf({ data: { email_setup: { required: false, message: 'x' } } })).toBeNull();
    expect(S.emailSetupOf({ data: { share: { id: 's' } } })).toBeNull();
    expect(S.emailSetupOf(null)).toBeNull();
  });
});

describe('suggested edits: where to review, and the ones LANA could not place', () => {
  const vmOf = (edits) => S.shareViewModel({ id: 'sh-1', document_id: 'doc-1', status: 'changes_returned', pending_suggested_edits: edits });

  test("redlines open on the round's firm document; the filed copy only when Chef names none", () => {
    const vm = vmOf([
      { id: 'e-1', document_id: 'their-copy', review_document_id: 'firm-round-2', change_count: 1 },
      { id: 'e-2', document_id: 'their-copy-2', change_count: 2 },
      { id: 'e-3', change_count: 2 },
    ]);
    expect(vm.pendingEdits.map((e) => [e.documentId, e.reviewDocumentId])).toEqual([
      ['their-copy', 'firm-round-2'],
      ['their-copy-2', 'their-copy-2'],
      ['doc-1', 'doc-1'],
    ]);
  });

  test('not_proposed edits are listed apart with their reason, and are not offered for redline review', () => {
    const vm = vmOf([
      { id: 'e-1', document_id: 'c-1', review_document_id: 'f-1', change_count: 2 },
      { id: 'e-2', document_id: 'c-2', status: 'not_proposed', reason: 'document_has_pending_revisions', recipient_name: 'Dana Reyes', change_count: 4 },
      { id: 'e-3', document_id: 'c-3', status: 'not_proposed', reason: 'The changes were in a table LANA cannot read.' },
      { id: 'e-4', document_id: 'c-4', status: 'not_proposed', reason: 'x', reason_message: 'Their copy was not a Word file.' },
    ]);
    expect(vm.pendingEdits.map((e) => e.id)).toEqual(['e-1']);
    expect(vm.unplacedEdits.map((e) => [e.id, e.documentId, e.reason, e.text])).toEqual([
      ['e-2', 'c-2', 'Document has pending revisions.', 'Dana Reyes suggested 4 changes.'],
      ['e-3', 'c-3', 'The changes were in a table LANA cannot read.', 'Suggested changes.'],
      ['e-4', 'c-4', 'Their copy was not a Word file.', 'Suggested changes.'],
    ]);
  });

  test('the 409 for undecided edits is shown word for word', () => {
    const message = 'Decide or dismiss the 2 suggested edits from Dana Reyes before turning on Signature.';
    expect(S.errorText(err(409, message, 'SUGGESTED_EDITS_UNDECIDED'))).toBe(message);
  });
});

describe('production review: signing allowed, signing code, attention', () => {
  test.each([
    ['nothing said: allowed', { data: { shares: [] } }, { allowed: true, reason: '', warning: '' }],
    ['top level of a list answer', { data: { shares: [], sign_allowed: false, sign_blocked_reason: 'A will needs witnesses, so it cannot be signed here.' } },
      { allowed: false, reason: 'A will needs witnesses, so it cannot be signed here.', warning: '' }],
    ['inside share', { data: { share: { id: 's', sign_allowed: false } } },
      { allowed: false, reason: 'This kind of document cannot be signed electronically. Comments and suggested edits still work.', warning: '' }],
    ['a warning only', { sign_allowed: true, sign_warning: 'Check that both spouses sign.' }, { allowed: true, reason: '', warning: 'Check that both spouses sign.' }],
    ['a bare array', [{ id: 's' }], { allowed: true, reason: '', warning: '' }],
    ['null', null, { allowed: true, reason: '', warning: '' }],
  ])('sign gate: %s', (_name, response, gate) => {
    expect(S.signGateOf(response)).toEqual(gate);
  });

  test('the detail carries the gate, signing codes, and whether links can be replaced', () => {
    const vm = S.shareViewModel({ data: { id: 'sh-1', status: 'sent', sign_allowed: false, sign_blocked_reason: 'Deeds need a notary.',
      recipients: [{ id: 'r-1', name: 'Dana', delivery: 'link_only', link: 'L', signing_code: '482913' }, { id: 'r-2', name: 'Sam', delivery: 'email_firm_route' }] } });
    expect(vm.signGate).toEqual({ allowed: false, reason: 'Deeds need a notary.', warning: '' });
    expect(vm.recipients.map((r) => r.signingCode)).toEqual(['482913', '']);
    expect(vm.canReplaceLink).toBe(true);
    expect(S.shareViewModel({ id: 's', status: 'completed' })).toMatchObject({ completed: true, canReplaceLink: false });
  });

  test.each([
    [{ attention: 'The document changed after Dana signed. Send a new round to collect signatures again.' }, 'The document changed after Dana signed. Send a new round to collect signatures again.'],
    [{ attention: { code: 'document_changed_after_signature' } }, 'Document changed after signature.'],
    [{ attention: { code: 'x', message: 'The letter was edited after a signature.' } }, 'The letter was edited after a signature.'],
    [{ stuck_reason: 'document_changed_after_signature' }, 'Document changed after signature.'],
    [{}, ''],
  ])('attention %#', (share, expected) => {
    expect(S.attentionText(share)).toBe(expected);
    expect(S.shareViewModel(Object.assign({ id: 's', status: 'partially_signed' }, share)).attention).toBe(expected);
  });

  test('a released new version steers the firm to Send next round; Chef\'s own attention still wins', () => {
    expect(S.shareViewModel({ id: 's', status: 'new_version_to_send' }).attention)
      .toBe('You released a new version with the client\'s changes. Use Send next round so they see it before anyone signs.');
    expect(S.shareViewModel({ id: 's', status: 'new_version_to_send', attention: 'Something else.' }).attention).toBe('Something else.');
    expect(S.shareViewModel({ id: 's', status: 'awaiting_signature' }).attention).toBe('');
  });

  test('the type refusal (409) shows word for word', () => {
    const message = 'A will cannot be signed electronically. Comments and suggested edits still work.';
    expect(S.errorText(err(409, message, 'SIGNATURE_NOT_ALLOWED_FOR_DOCUMENT_TYPE'))).toBe(message);
  });
});

describe('operations review: refusals, suggest mode, reference, retries', () => {
  test('refused responses say who, when and why', () => {
    const vm = S.shareViewModel({ id: 's', status: 'sent', refused_responses: [
      { id: 'x-1', recipient_name: 'Avery Stone', refused_at: '2026-12-04T17:00:00Z', reason_text: 'Avery signed an older version, so it did not count. Send a new round for them to sign.' },
      { id: 'x-2', recipient: { name: 'Sam' }, reason: 'round_superseded' },
      {},
    ] });
    expect(vm.refused.map((r) => [r.name, r.reason])).toEqual([
      ['Avery Stone', 'Avery signed an older version, so it did not count. Send a new round for them to sign.'],
      ['Sam', 'Round superseded.'],
      ['Someone', 'It did not count.'],
    ]);
    expect(vm.refused[0].whenText).not.toBe('');
    expect(S.shareViewModel({ id: 's' }).refused).toEqual([]);
  });

  test.each([
    [{ data: { shares: [], suggest_mode: 'copies' } }, 'copies'],
    [{ suggest_mode: 'redlines' }, 'redlines'],
    [{ data: { share: { suggest_mode: 'copies' } } }, 'copies'],
    [null, 'redlines'],
  ])('suggest mode %#', (response, mode) => {
    expect(S.suggestModeOf(response)).toBe(mode);
  });

  test.each([
    ['a1b2c3d4e5f6a7b8', 'a1b2c3d4'],
    ['abc', 'abc'],
    ['https://lanaai.io/doc/abc#k=xyz', ''],
    ['', ''],
    [undefined, ''],
  ])('reference %s', (value, expected) => {
    expect(S.referenceText(value)).toBe(expected);
    expect(S.shareViewModel({ id: 's', recipients: [{ id: 'r', reference: value }] }).recipients[0].reference).toBe(expected);
  });

  test.each([
    [{ status: 0 }, true],
    [{ status: 503 }, true],
    [{}, true],
    [{ status: 409 }, false],
    [{ status: 400 }, false],
  ])('no answer %#', (error, expected) => {
    expect(S.isNoAnswer(error)).toBe(expected);
  });
});

test('a document reads by a plain title, not its stored file name (as the client sees it)', () => {
  expect(S.titleOf('Rivera_Family_Law_Letter_-_Intake-_Jordan_Ellis_draft_.docx')).toBe('Rivera Family Law Letter - Intake- Jordan Ellis draft');
  expect(S.titleOf('Plain Name.pdf')).toBe('Plain Name.pdf');
  expect(S.titleOf('')).toBe('this document');
});

describe('delivery_from: which mailbox a send went from', () => {
  test.each([
    [{ delivery: 'email_connected_account', delivery_from: 'avery@firm.example' }, 'Sent from avery@firm.example'],
    [{ delivery: 'email_connected_account', delivery_from: null }, 'Sent from your connected mailbox'],
    [{ delivery: 'email_firm_route', delivery_from: 'noreply@lanaai.io' }, "Sent from the firm's email"],
    [{ delivery: 'link_only', delivery_from: null }, 'Copy the link and send it yourself'],
  ])('%j reads "%s"', (recipient, expected) => {
    expect(S.deliveryText(recipient)).toBe(expected);
    expect(S.shareViewModel({ id: 's', recipients: [Object.assign({ id: 'r' }, recipient)] }).recipients[0].deliveryText).toBe(expected);
  });

  test('emailed people in a create answer, and where one action was sent from', () => {
    const created = { data: { share: { id: 'sh-1' }, recipients: [
      { id: 'r-1', name: 'Avery', delivery: 'email_connected_account', delivery_from: 'me@firm.example' },
      { id: 'r-2', name: 'Sam', delivery: 'link_only', link: 'L' },
    ] } };
    expect(S.emailedRecipients(created).map((r) => [r.name, r.deliveryText])).toEqual([['Avery', 'Sent from me@firm.example']]);
    expect(S.sentFromOf(created, 'r-1')).toBe('Sent from me@firm.example');
    expect(S.sentFromOf(created, 'r-2')).toBe('Sent from me@firm.example');
    expect(S.sentFromOf({ data: { recipient: { id: 'r-9', delivery: 'email_firm_route' } } }, 'r-9')).toBe("Sent from the firm's email");
    expect(S.sentFromOf({ data: { delivery: 'email_connected_account', delivery_from: 'me@firm.example' } })).toBe('Sent from me@firm.example');
    expect(S.sentFromOf({ data: { delivery: 'link_only' } })).toBe('');
    expect(S.sentFromOf({})).toBe('');
  });
});

test('a stopped share says when sharing stopped, not a link end date still ahead', () => {
  const stopped = S.shareViewModel({ id: 'sh-4', status: 'cancelled', expires_at: '2999-12-18', cancelled_at: '2026-12-04T15:50:00Z', recipients: [], rounds: [] });
  expect(stopped.expiresText).toBe('Sharing stopped Dec 4, 2026');
});
