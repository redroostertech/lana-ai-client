'use strict';

/**
 * "Draft letter" on the matter's Engagement letter section (real component in
 * jsdom) and the new server answers: POST /matters/:id/engagement-letters
 * (201 new, 200 already drafted, missing_count), 409 NO_FIELD_MAP,
 * 409 DEAL_REF_REQUIRED with a deal pick, TEMPLATE_TAGS_UNREADABLE and
 * contact_fill on marking a template. Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); };
const text = (node) => node.textContent.split(/\s+/).join(' ').trim();
const L = require('../../src/js/shared/engagement-letters.js');

const apiError = (status, code, details) => Object.assign(new Error(code), { status, code, data: { error: { code, message: code, details } } });

const templates = [
  { id: 't-1', filename: 'Estate Plan Engagement.docx', is_template: true },
  { id: 't-2', filename: 'Old Engagement.pdf', is_template: true },
  { id: 't-3', filename: 'Notes.docx', is_template: false },
];
const drafted = { id: 'l-1', status: 'draft', template: { document_id: 't-1', filename: 'Estate Plan Engagement.docx' },
  draft: { document_id: 'd-1', filename: 'Engagement - Avery Stone.docx', version_number: 1 }, missing_fields: [], instructions: [] };

async function mount({ letters = [], create, files = templates } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(read('js/shared/engagement-letters.js'));
  w.eval(read('js/components/engagement-letters-section.js'));
  let current = letters;
  const api = {
    getEngagementLetters: jest.fn(() => Promise.resolve({ success: true, data: { letters: current } })),
    getFieldMap: jest.fn(() => Promise.resolve({ data: { fields: [] } })),
    getLetterTemplates: jest.fn(() => Promise.resolve({ files })),
    createEngagementLetter: create || jest.fn(() => { current = [drafted]; return Promise.resolve({ success: true, data: { letter: Object.assign({}, drafted, { created: true, missing_count: 3 }) } }); }),
  };
  const host = w.document.getElementById('host');
  const result = await w.LanaEngagementLettersSection.mount(host, { api, matterId: 'M-1', documents: [] });
  await settle();
  return { w, host, api, result };
}

function pick(host, selector, value) { host.querySelector(selector).value = value; }

test('no letters yet but the firm has Word templates: the section offers "Draft letter" with only .docx templates', async () => {
  const { host } = await mount();
  expect(host.hidden).toBe(false);
  expect(text(host)).toContain('No engagement letter yet.');
  const options = JSON.parse(host.querySelector('[data-el-draft-template]').getAttribute('options'));
  expect(options).toEqual([{ value: 't-1', label: 'Estate Plan Engagement.docx' }]);
  expect(host.querySelector('[data-el-draft]')).not.toBeNull();
});

test('no letters and no templates: the section stays hidden', async () => {
  const { host, result } = await mount({ files: [] });
  expect(host.hidden).toBe(true);
  expect(result).toEqual({ available: true, letters: 0 });
});

test('drafting sends the template, shows the new letter and how many fields need filling', async () => {
  const { host, api } = await mount();
  pick(host, '[data-el-draft-template]', 't-1');
  host.querySelector('[data-el-draft]').click();
  await settle();
  expect(api.createEngagementLetter).toHaveBeenCalledWith('M-1', { template_document_id: 't-1' });
  expect(host.querySelector('[data-el-open="d-1"]')).not.toBeNull();
  expect(text(host)).toContain('Letter drafted. 3 fields need filling.');
  expect(text(host)).not.toContain('No engagement letter yet.');
});

test('no template chosen: says so and sends nothing', async () => {
  const { host, api } = await mount();
  host.querySelector('[data-el-draft]').click();
  await settle();
  expect(api.createEngagementLetter).not.toHaveBeenCalled();
  expect(text(host)).toContain('Choose a template first.');
});

test('a repeat (200, created false) says the letter was already drafted', () => {
  expect(L.draftResultText({ created: false, missing_count: 0 })).toBe('This letter was already drafted.');
  expect(L.draftResultText({ created: true, missing_count: 1 })).toBe('Letter drafted. 1 field needs filling.');
  expect(L.draftResultText({ letter: { created: false, missing_count: 7 } })).toBe('This letter was already drafted. 7 fields need filling.');
});

test('a repeat on a signed or sent letter says so (one letter per template on a matter), not that it was drafted', () => {
  expect(L.draftResultText({ letter: { created: false, status: 'signed', missing_count: 0 } }))
    .toBe('This matter already has a signed letter from this template. It is shown above; a matter has one letter per template.');
  expect(L.draftResultText({ letter: { created: false, status: 'sent', missing_count: 0 } }))
    .toBe('This letter is already out with the client. It is shown above.');
});

test('409 NO_FIELD_MAP sends the person to template setup in plain words', async () => {
  const create = jest.fn(() => Promise.reject(apiError(409, 'NO_FIELD_MAP')));
  const { host } = await mount({ create });
  pick(host, '[data-el-draft-template]', 't-1');
  host.querySelector('[data-el-draft]').click();
  await settle();
  expect(host.querySelector('.el-message--error').textContent).toContain("This template isn't set up yet.");
  expect(host.querySelector('.el-message--error').textContent).toContain('Set up as engagement letter');
});

test('409 DEAL_REF_REQUIRED lists the deals; the person picks one and the resend carries deal_ref', async () => {
  const deals = [
    { connector_id: 'c-1', entity_type: 'opportunity', external_id: 'op-7', name: 'Avery Stone estate plan', stage_name: 'Won' },
    { connector_id: 'c-1', entity_type: 'opportunity', external_id: 'op-9', name: 'Avery Stone trust update' },
  ];
  const create = jest.fn()
    .mockImplementationOnce(() => Promise.reject(apiError(409, 'DEAL_REF_REQUIRED', { deals })))
    .mockImplementationOnce(() => Promise.resolve({ success: true, data: Object.assign({}, drafted, { created: true, missing_count: 0 }) }));
  const { host } = await mount({ create });
  pick(host, '[data-el-draft-template]', 't-1');
  host.querySelector('[data-el-draft]').click();
  await settle();
  expect(text(host)).toContain('Choose the deal this letter is for.');
  const dealSelect = host.querySelector('[data-el-draft-choice="deal_ref"]');
  const options = JSON.parse(dealSelect.getAttribute('options'));
  expect(options.map((o) => o.label)).toEqual(['Avery Stone estate plan · Won', 'Avery Stone trust update']);
  pick(host, '[data-el-draft-template]', 't-1');
  dealSelect.value = options[1].value;
  host.querySelector('[data-el-draft]').click();
  await settle();
  expect(create.mock.calls[1][1]).toEqual({ template_document_id: 't-1', deal_ref: { connector_id: 'c-1', entity_type: 'opportunity', external_id: 'op-9' } });
  expect(text(host)).toContain('Letter drafted.');
  expect(host.querySelector('[data-el-draft-choice="deal_ref"]')).toBeNull();
});

test('a template whose {{ }} tags cannot be read names the tags and says to fix them in Word', () => {
  const words = L.errorText(apiError(400, 'TEMPLATE_TAGS_UNREADABLE', { tags: ['{{client_name', 'fee}}'] }));
  expect(words).toContain('{{client_name, fee}}');
  expect(words).toContain('Fix them in Word');
});

test('contact_fill: only a warning becomes a notice; info (or no level) stays quiet', () => {
  expect(L.contactFillNotice({ contact_fill: { readable: false, level: 'info', message: 'x', unreadable_tags: ['{{a}}'] } })).toBe('');
  expect(L.contactFillNotice({ contact_fill: { readable: false, message: 'x' } })).toBe('');
  expect(L.contactFillNotice({ contact_fill: { readable: false, level: 'warning', message: 'Saved. Contact fill cannot use 2 tags.', unreadable_tags: ['{{a}}'] } }))
    .toBe('Saved. Contact fill cannot use 2 tags. ({{a}})');
  expect(L.contactFillNotice({ contact_fill: { readable: true } })).toBe('');
  expect(L.contactFillNotice({})).toBe('');
});

test('upload refusals read in plain words (413 and the wrong form field)', () => {
  expect(L.errorText(Object.assign(new Error('x'), { status: 413 }))).toBe('This file is too large to upload.');
  expect(L.errorText(apiError(400, 'LIMIT_UNEXPECTED_FILE'))).toContain("couldn't be uploaded");
});

test('picker: non-admins get only set-up templates; admins see the rest marked "Needs setup"', () => {
  const rows = [
    { id: 't-1', filename: 'Estate Plan Engagement.docx', is_template: true, has_field_map: true },
    { id: 't-4', filename: 'Formation Engagement.docx', is_template: true, has_field_map: false },
  ];
  expect(L.templateOptions(rows, false).map((o) => o.label)).toEqual(['Estate Plan Engagement.docx']);
  expect(L.templateOptions(rows, true).map((o) => o.label)).toEqual(['Estate Plan Engagement.docx', 'Formation Engagement.docx · Needs setup']);
});

test('picker: a template reads by the name it was uploaded with, not its stored file name', () => {
  const rows = [{ id: 't-1', filename: 'Rivera_Family_Law_Letter.docx', original_filename: 'Rivera Family Law Letter.docx', is_template: true, has_field_map: true }];
  expect(L.templateOptions(rows, false).map((o) => o.label)).toEqual(['Rivera Family Law Letter.docx']);
});

test('the list asks the server for set-up templates only when the person is not an admin', async () => {
  const { api } = await mount();
  expect(api.getLetterTemplates).toHaveBeenCalledWith({ setUpOnly: true });
});

test('target lists match what the backend accepts (no close_date / owner_name; full org list)', () => {
  const values = L.targetGroups().flatMap((g) => g.options.map((o) => o.value));
  expect(values).toEqual(expect.arrayContaining(['deal.stage_name', 'deal.status', 'deal.client_name', 'org.signer_name', 'org.zip', 'matter.description', 'payment.6.due_date']));
  expect(values).not.toEqual(expect.arrayContaining(['deal.close_date']));
  expect(values).not.toContain('deal.owner_name');
  expect(values).not.toContain('deal.assigned_to');
});

test('an unknown 409 is not treated as a record choice', () => {
  expect(L.choiceFor(apiError(409, 'NO_FIELD_MAP'))).toBeNull();
});

describe('record choices: client, person in a role, fee record, payment step', () => {
  const contacts = [
    { contact_id: 'c-1', display_name: 'Avery Stone', role: 'client', is_primary: false },
    { contact_id: 'c-2', display_name: 'Jordan Stone', role: 'client', is_primary: false },
  ];

  test('each 409 names its question and where the answer goes', () => {
    const client = L.choiceFor(apiError(409, 'CLIENT_CONTACT_REQUIRED', { contacts }));
    expect(client).toMatchObject({ key: 'choices.client_contact_id', noun: 'Client' });
    expect(client.options.map((o) => o.label)).toEqual(['Avery Stone · Client', 'Jordan Stone · Client']);

    const spouse = L.choiceFor(apiError(409, 'PARTICIPANT_REQUIRED', { role: 'spouse', contacts }));
    expect(spouse).toMatchObject({ key: 'choices.participants.spouse', noun: 'Spouse' });
    expect(spouse.ask).toContain('Which spouse?');

    const fee = L.choiceFor(apiError(409, 'FEE_RECORD_REQUIRED', { records: [{ record_id: 'f-1', label: null, total_fee: 4500, plan_type: 'Estate plan', created_at: '2026-11-03' }] }));
    expect(fee.options[0]).toEqual({ value: '"f-1"', label: 'Estate plan · $4,500 · Added Nov 3, 2026' });

    const pay = L.choiceFor(apiError(409, 'PAYMENT_RECORD_REQUIRED', { step: 2, records: [{ record_id: 'p-7', label: null, amount: 1500, due_date: '2026-12-01', step_name: 'Second payment' }] }));
    expect(pay).toMatchObject({ key: 'choices.payment_record_ids.2', noun: 'Payment step 2' });
    expect(pay.options[0].label).toBe('Second payment · $1,500 · Due Dec 1, 2026');
  });

  test('stacked answers are all resent, each at its own place', () => {
    const body = L.draftRequest('t-1', {
      deal_ref: { path: ['deal_ref'], value: JSON.stringify({ connector_id: 'k', entity_type: 'opportunity', external_id: 'op-9' }) },
      'choices.client_contact_id': { path: ['choices', 'client_contact_id'], value: '"c-2"' },
      'choices.participants.spouse': { path: ['choices', 'participants', 'spouse'], value: '"c-1"' },
      'choices.payment_record_ids.2': { path: ['choices', 'payment_record_ids', '2'], value: '"p-7"' },
    });
    expect(body).toEqual({
      template_document_id: 't-1',
      deal_ref: { connector_id: 'k', entity_type: 'opportunity', external_id: 'op-9' },
      choices: { client_contact_id: 'c-2', participants: { spouse: 'c-1' }, payment_record_ids: { 2: 'p-7' } },
    });
  });

  test('in the section, a second question stacks under the first and both answers go back', async () => {
    const create = jest.fn()
      .mockImplementationOnce(() => Promise.reject(apiError(409, 'CLIENT_CONTACT_REQUIRED', { contacts })))
      .mockImplementationOnce(() => Promise.reject(apiError(409, 'PARTICIPANT_REQUIRED', { role: 'spouse', contacts })))
      .mockImplementationOnce(() => Promise.resolve({ success: true, data: Object.assign({}, drafted, { created: true, missing_count: 0 }) }));
    const { host } = await mount({ create });
    const pickTemplate = () => { host.querySelector('[data-el-draft-template]').value = 't-1'; };
    pickTemplate();
    host.querySelector('[data-el-draft]').click();
    await settle();
    expect(host.querySelector('.el-message--error').textContent).toBe('Choose the client this letter is for.');
    pickTemplate();
    host.querySelector('[data-el-draft-choice="choices.client_contact_id"]').value = '"c-2"';
    host.querySelector('[data-el-draft]').click();
    await settle();
    expect(host.querySelector('.el-message--error').textContent).toContain('Which spouse?');
    expect(host.querySelector('[data-el-draft-choice="choices.client_contact_id"]')).not.toBeNull();
    pickTemplate();
    host.querySelector('[data-el-draft-choice="choices.client_contact_id"]').value = '"c-2"';
    host.querySelector('[data-el-draft-choice="choices.participants.spouse"]').value = '"c-1"';
    host.querySelector('[data-el-draft]').click();
    await settle();
    expect(create.mock.calls[2][1]).toEqual({ template_document_id: 't-1', choices: { client_contact_id: 'c-2', participants: { spouse: 'c-1' } } });
    expect(text(host)).toContain('Letter drafted.');
  });

  test('a field the automation could not choose for says to fill it by hand', () => {
    const model = L.letterModel({ id: 'l-1', status: 'draft', template: { document_id: 't-1', filename: 'T.docx' },
      values: { SPOUSE: { value: null, reason: 'several_participants' } },
      missing_fields: [{ key: 'SPOUSE', label: 'Spouse name', required: false }], instructions: [] }, null);
    expect(model.missing[0].note).toBe('More than one on this matter: fill it by hand');
  });
});

test('a stale choice (404 CHOICE_NOT_FOUND) drops every answer and asks again from the first question', async () => {
  const contacts = [{ contact_id: 'c-1', display_name: 'Avery Stone' }, { contact_id: 'c-2', display_name: 'Jordan Stone' }];
  const create = jest.fn()
    .mockImplementationOnce(() => Promise.reject(apiError(409, 'CLIENT_CONTACT_REQUIRED', { contacts })))
    .mockImplementationOnce(() => Promise.reject(apiError(404, 'CHOICE_NOT_FOUND')))
    .mockImplementationOnce(() => Promise.reject(apiError(409, 'CLIENT_CONTACT_REQUIRED', { contacts: contacts.slice(0, 1).concat([{ contact_id: 'c-3', display_name: 'Riley Stone' }]) })));
  const { host } = await mount({ create });
  host.querySelector('[data-el-draft-template]').value = 't-1';
  host.querySelector('[data-el-draft]').click();
  await settle();
  host.querySelector('[data-el-draft-template]').value = 't-1';
  host.querySelector('[data-el-draft-choice="choices.client_contact_id"]').value = '"c-2"';
  host.querySelector('[data-el-draft]').click();
  await settle();
  expect(create).toHaveBeenCalledTimes(3);
  expect(create.mock.calls[2][1]).toEqual({ template_document_id: 't-1' });
  expect(host.querySelector('.el-message--error').textContent).toBe('Something you chose is no longer on this matter. Choose the client this letter is for.');
  const options = JSON.parse(host.querySelector('[data-el-draft-choice="choices.client_contact_id"]').getAttribute('options'));
  expect(options.map((o) => o.label)).toEqual(['Avery Stone', 'Riley Stone']);
});

describe('what to add so missing values fill (generated from each letter\'s field map)', () => {
  const map = (fields) => ({ fields: fields.map(([key, namespace, p]) => ({ key, target: namespace ? { namespace, path: p } : null })) });
  const missing = (...keys) => keys.map((key) => ({ key, label: key.split('_').join(' ') }));

  test('one suggestion per source, listing the fields it fills, in the order they appear', () => {
    const fieldMap = map([['client_full_name', 'participant', 'client.full_name'], ['client_email', 'contact', 'email'],
      ['total_fee', 'fee', 'total_fee'], ['deposit_amount', 'payment', '1.amount'], ['final_amount', 'payment', '2.amount'],
      ['attorney_name', 'matter', 'assigned_user_name'], ['spouse_full_name', 'participant', 'spouse.full_name'], ['note', null]]);
    const letter = { missing_fields: missing('client_full_name', 'total_fee', 'deposit_amount', 'final_amount', 'client_email', 'attorney_name', 'spouse_full_name', 'note'), values: {} };
    expect(L.fillSuggestions(letter, fieldMap)).toEqual([
      { id: 'contact:client', action: 'add_contact', role: 'client', text: 'Add the client as a contact on this matter', fields: ['client full name', 'client email'] },
      { id: 'fee', action: 'show_fees', text: 'Add the fee: link the signed letter or record the fee in Fees and payments', fields: ['total fee'] },
      { id: 'payment', action: 'create_steps', text: 'Create payment steps for this matter', fields: ['deposit amount', 'final amount'] },
      { id: 'matter:assignee', action: 'assign_matter', text: 'Assign this matter to someone', fields: ['attorney name'] },
      { id: 'contact:spouse', action: 'add_contact', role: 'spouse', text: 'Add the spouse as a contact on this matter', fields: ['spouse full name'] },
    ]);
  });

  test('a different template gets different suggestions; nothing missing, nothing suggested', () => {
    const fieldMap = map([['firm_phone', 'org', 'phone'], ['deal_name', 'deal', 'name']]);
    expect(L.fillSuggestions({ missing_fields: missing('deal_name', 'firm_phone'), values: {} }, fieldMap).map((s) => s.id)).toEqual(['deal', 'org']);
    expect(L.fillSuggestions({ missing_fields: [], values: {} }, fieldMap)).toEqual([]);
  });

  test('fields LANA could not choose for (several_*) are left to the form, not suggested', () => {
    const fieldMap = map([['total_fee', 'fee', 'total_fee']]);
    expect(L.fillSuggestions({ missing_fields: missing('total_fee'), values: { total_fee: { reason: 'several_fee_records' } } }, fieldMap)).toEqual([]);
  });

  test('on the card: suggestions show with buttons, and a button calls back with its action', async () => {
    const dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', { runScripts: 'outside-only' });
    const w = dom.window;
    w.eval(read('js/shared/engagement-letters.js'));
    w.eval(read('js/components/engagement-letters-section.js'));
    const letter = { id: 'l-1', status: 'draft', template: { document_id: 't-1', filename: 'Estate Plan.docx' }, field_map: { version: 1 },
      draft: { document_id: 'd-1', filename: 'Draft.docx' }, values: {}, instructions: [],
      missing_fields: [{ key: 'client_full_name', label: 'Client name' }, { key: 'attorney_name', label: 'Responsible attorney' }] };
    const api = {
      getEngagementLetters: jest.fn(() => Promise.resolve({ data: { letters: [letter] } })),
      getFieldMap: jest.fn(() => Promise.resolve({ data: { fields: [
        { key: 'client_full_name', type: 'text', target: { namespace: 'participant', path: 'client.full_name' } },
        { key: 'attorney_name', type: 'text', target: { namespace: 'matter', path: 'assigned_user_name' } }] } })),
    };
    const onSuggest = jest.fn();
    const host = w.document.getElementById('host');
    await w.LanaEngagementLettersSection.mount(host, { api, matterId: 'M-1', documents: [], onSuggest });
    await settle();
    // One next step up front; the rest folded.
    expect(host.querySelector('.el-step--next').textContent).toContain('Add the client as a contact on this matter');
    expect(text(host)).toContain('1 more way to fill it');
    expect(host.querySelector('[data-el-fold="l-1:more"]').open).toBe(false);
    expect(host.querySelector('[data-el-fold="l-1:form"]').open).toBe(false);
    expect(text(host)).toContain('Assign this matter to someone');
    const buttons = host.querySelectorAll('[data-el-suggest]');
    // Adding the contact and assigning the matter both have a button.
    expect(buttons).toHaveLength(2);
    buttons[0].click();
    // The role the contact is added with comes back too, so the picker links the client.
    expect(onSuggest).toHaveBeenCalledWith('add_contact', { letterId: 'l-1', role: 'client' });
    buttons[1].click();
    expect(onSuggest).toHaveBeenLastCalledWith('assign_matter', { letterId: 'l-1' });
  });
});
