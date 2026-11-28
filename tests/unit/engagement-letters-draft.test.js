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
    createEngagementLetter: create || jest.fn(() => { current = [drafted]; return Promise.resolve({ success: true, data: Object.assign({}, drafted, { created: true, missing_count: 3 }) }); }),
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
  expect(text(host)).toContain('Engagement - Avery Stone.docx');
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

test('contact_fill readable false becomes a notice; readable or absent says nothing', () => {
  expect(L.contactFillNotice({ contact_fill: { readable: false, message: 'Saved. Contact fill cannot use 2 tags.', unreadable_tags: ['{{a}}'] } }))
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
