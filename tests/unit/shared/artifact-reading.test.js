'use strict';

// An agent's work read in plain words (src/js/shared/artifact-reading.js):
// no JSON, no ids, no snake_case. Payloads below are shaped like real
// approval_requests rows (agent_artifact).

const path = require('path');

const reading = require(path.join(__dirname, '../../../src/js/shared/artifact-reading.js'));

const DEED = '52d720e6-e204-4f76-be80-d67bed94e803';
const TRUST = 'ba8970a0-95b8-4170-9813-d1ad9ad8b00f';
const UNKNOWN = '7b0cfe38-74bc-49e6-8dcc-1b6815e6099c';
const names = { [DEED]: 'Ellis-Warranty-Deed-2018.pdf', [TRUST]: 'Ellis-Revocable-Trust-DRAFT-1.docx' };
const esc = (v) => String(v == null ? '' : v).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;');

const redline = {
  issue: 'The Trust says Marion County; the deed says Hamilton County.',
  action: 'flag',
  category: 'liability',
  severity: 'high',
  citations: [{ section: 'WARRANTY DEED - Grantors', document_id: DEED }],
  matter_id: 'fc53dda0-4571-47aa-b137-0964bc034b95',
  rationale: 'The Warranty Deed (' + DEED + ') identifies Hamilton County.',
  document_id: TRUST,
  flag_reason: 'reviewer_flagged',
  clause_label: 'Article 1. Declaration',
  current_text: 'of Marion County, Indiana',
  proposed_text: 'of Hamilton County, Indiana',
  governing_source: { basis: 'The recorded deed sets the county.', document_id: DEED }
};

const summary = {
  partial: false,
  key_risks: [{ summary: 'County mismatch creates title risk.', severity: 'high', linked_redline_index: 1 }],
  matter_id: 'fc53dda0-4571-47aa-b137-0964bc034b95',
  document_id: TRUST,
  review_lens: 'internal_pre_signature',
  open_questions: ['Do the Grantors live in Hamilton County?'],
  redlines_count: 2,
  executive_summary: 'The draft has a county mismatch.'
};

const missingReport = {
  gaps: [{ gap_type: 'missing_record', date_range: { end: null, start: null }, description: 'No beneficiary designations on file.' }],
  missing: [{ category: 'beneficiary_designation', priority: 'high', provider: 'Client', expected_reason: 'Confirms beneficiaries.', recommended_action: 'Request the forms.' }],
  partial: false,
  received: [{ category: 'deed', provider: 'County Recorder', date_range: { end: '2018-12-31', start: '2018-01-01' }, document_id: DEED },
    { category: 'estate_inventory', provider: 'Client', date_range: { end: null, start: null }, document_id: UNKNOWN }],
  matter_id: 'fc53dda0-4571-47aa-b137-0964bc034b95',
  review_flags: [{ title: 'Ellis-Warranty-Deed-2018.pdf', warnings: ['outdated'], document_id: DEED, recommended_review: 'Verify ownership.' }],
  checklist_type: 'general',
  proposed_tasks: [{ title: 'Request beneficiary designations', priority: 'high', description: 'Get the forms.', prerequisites: [], due_offset_days: 7, suggested_owner_role: 'paralegal' }]
};

function sectionsOf(view) { return view.sections; }
function labelled(view, label) { return sectionsOf(view).find((s) => s.label === label); }
function allText(view) { return JSON.stringify(view); }

function expectNoIdsOrCodes(markup) {
  expect(markup).not.toContain(DEED);
  expect(markup).not.toContain(TRUST);
  expect(markup).not.toContain(UNKNOWN);
  expect(markup).not.toContain('fc53dda0');
  expect(markup).not.toContain('_');
  expect(markup).not.toContain('{"');
}

describe('artifact reading: kind labels and words', () => {
  test('kinds read as words', () => {
    expect(reading.kindLabel('redline')).toBe('Redline');
    expect(reading.kindLabel('matter_review_summary')).toBe('Matter review summary');
    expect(reading.kindLabel('missing_document_report')).toBe('Missing document report');
    expect(reading.kindLabel('some_new_kind')).toBe('Some new kind');
  });

  test('nameIds names known documents, drops an unknown id in brackets, and words a bare unknown id', () => {
    expect(reading.nameIds('See (' + DEED + ').', names)).toBe('See (Ellis-Warranty-Deed-2018.pdf).');
    expect(reading.nameIds('The deed (' + UNKNOWN + ') says so.', names)).toBe('The deed says so.');
    expect(reading.nameIds('Read ' + UNKNOWN + ' first.', names)).toBe('Read a document first.');
  });
});

describe('artifact reading: redline', () => {
  const view = reading.read(redline, 'redline', { documentNames: names });

  test('shows the flag, the issue, what to change, why, and severity', () => {
    expect(sectionsOf(view)[0]).toMatchObject({ type: 'flag', title: 'Flag for the attorney', text: 'The reviewer flagged this for the attorney to decide.' });
    expect(labelled(view, 'The issue').text).toContain('Marion County');
    expect(labelled(view, 'Current language').text).toBe('of Marion County, Indiana');
    expect(labelled(view, 'Suggested wording').text).toBe('of Hamilton County, Indiana');
    expect(labelled(view, 'Why').text).toBe('The Warranty Deed (Ellis-Warranty-Deed-2018.pdf) identifies Hamilton County.');
    const facts = sectionsOf(view).find((s) => s.type === 'facts').rows;
    expect(facts).toEqual(expect.arrayContaining([
      { label: 'Severity', value: 'High', tone: 'red' },
      { label: 'Category', value: 'Liability' },
      { label: 'Clause', value: 'Article 1. Declaration' },
      { label: 'Document', value: 'Ellis-Revocable-Trust-DRAFT-1.docx' }
    ]));
  });

  test('cites sources by document name, with the governing record', () => {
    const sources = labelled(view, 'Sources cited').items;
    expect(sources[0]).toMatchObject({ title: 'Ellis-Warranty-Deed-2018.pdf', text: 'WARRANTY DEED - Grantors' });
    expect(sources[1]).toMatchObject({ title: 'Ellis-Warranty-Deed-2018.pdf', meta: ['Governing record'] });
  });

  test('an edit redline says what to change it to and has no flag', () => {
    const edit = reading.read(Object.assign({}, redline, { action: 'edit', flag_reason: undefined }), 'redline', { documentNames: names });
    expect(sectionsOf(edit).some((s) => s.type === 'flag')).toBe(false);
    expect(labelled(edit, 'What to change it to').text).toBe('of Hamilton County, Indiana');
  });

  test('markup has no ids, codes or JSON', () => {
    expectNoIdsOrCodes(reading.html(view, esc).split('artifact-reading__').join('').split('lex-badge').join(''));
  });
});

describe('artifact reading: matter review summary', () => {
  const view = reading.read(summary, 'matter_review_summary', { documentNames: names });

  test('overview, key risks with severity, open questions', () => {
    expect(labelled(view, 'Overview').text).toBe('The draft has a county mismatch.');
    expect(labelled(view, 'Key risks').items[0]).toEqual({ text: 'County mismatch creates title risk.', meta: ['High severity', 'See redline 1'], tone: 'red' });
    expect(labelled(view, 'Open questions').items[0].text).toBe('Do the Grantors live in Hamilton County?');
    const facts = sectionsOf(view).find((s) => s.type === 'facts').rows;
    expect(facts).toEqual([
      { label: 'Document', value: 'Ellis-Revocable-Trust-DRAFT-1.docx' },
      { label: 'Review', value: 'Internal review before signing' },
      { label: 'Redlines proposed', value: '2' }
    ]);
  });

  test('a partial review says so', () => {
    const partial = reading.read(Object.assign({}, summary, { partial: true }), 'matter_review_summary', {});
    expect(sectionsOf(partial)[0]).toMatchObject({ type: 'flag', title: 'Partial review' });
  });
});

describe('artifact reading: missing document report', () => {
  const view = reading.read(missingReport, 'missing_document_report', { documentNames: names });

  test('lists what is missing, on file, gaps, documents to review and suggested tasks in words', () => {
    expect(labelled(view, 'Missing documents').items[0]).toEqual({
      title: 'Beneficiary designation', text: 'Confirms beneficiaries.', detail: 'Request the forms.', meta: ['High priority', 'From Client'], tone: 'red'
    });
    const onFile = labelled(view, 'On file').items;
    expect(onFile[0]).toEqual({ title: 'Deed', text: 'Ellis-Warranty-Deed-2018.pdf', meta: ['From County Recorder', '2018-01-01 to 2018-12-31'] });
    expect(onFile[1]).toEqual({ title: 'Estate inventory', text: '', meta: ['From Client'] });
    expect(labelled(view, 'Gaps').items[0].text).toBe('No beneficiary designations on file.');
    expect(labelled(view, 'Documents to review').items[0]).toEqual({ title: 'Ellis-Warranty-Deed-2018.pdf', text: 'Verify ownership.', meta: ['Outdated'] });
    expect(labelled(view, 'Suggested tasks').items[0].meta).toEqual(['High priority', 'Due in 7 days', 'Owner: Paralegal']);
  });

  test('never shows an id', () => {
    expect(allText(view)).not.toContain(UNKNOWN);
    expect(allText(view)).not.toContain(DEED);
  });
});

describe('artifact reading: generic fallback', () => {
  const payload = {
    run_id: 'd9b906b9-e828-4cfc-8f1c-fff46593c1ea',
    customer_name: 'Jordan Ellis',
    needs_signature: true,
    review_lens: 'internal_pre_signature',
    notes: 'Short note',
    long_explanation: 'This is a long explanation that runs past eighty characters so it reads as a paragraph instead.',
    steps: ['call_client', 'File the deed'],
    contacts: [{ name: 'Jordan', contact_id: UNKNOWN, preferred_channel: 'email' }],
    policy_mode: 'human_required',
    legal_approval: { risk_tier: 'low' },
    target: { label: 'Deed', document_id: DEED }
  };
  const view = reading.read(payload, '', { documentNames: names });

  test('labels come from keys, ids and internal keys are left out', () => {
    const facts = sectionsOf(view).find((s) => s.type === 'facts').rows;
    expect(facts).toEqual(expect.arrayContaining([
      { label: 'Customer name', value: 'Jordan Ellis', tone: '' },
      { label: 'Needs signature', value: 'Yes', tone: '' },
      { label: 'Review lens', value: 'Internal review before signing', tone: '' },
      { label: 'Target: Label', value: 'Deed', tone: '' }
    ]));
    const text = allText(view);
    expect(text).not.toContain('Run id');
    expect(text).not.toContain('Policy mode');
    expect(text).not.toContain('Legal approval');
    expect(text).not.toContain(UNKNOWN);
    expect(text).not.toContain(DEED);
  });

  test('nested lists render as lists, long text as a paragraph', () => {
    expect(labelled(view, 'Steps').items.map((i) => i.text)).toEqual(['Call client', 'File the deed']);
    expect(labelled(view, 'Contacts').items[0]).toEqual({ title: 'Jordan', text: '', meta: ['Preferred channel: email'] });
    expect(labelled(view, 'Long explanation').type).toBe('text');
  });

  test('nothing readable reads as null', () => {
    expect(reading.read({ run_id: 'x', artifact_id: 'y' }, '', {})).toBeNull();
    expect(reading.read(null, 'redline', {})).toBeNull();
  });

  test('markup escapes text', () => {
    const markup = reading.html(reading.read({ note: '<script>x</script>' }, '', {}), esc);
    expect(markup).not.toContain('<script>');
    expect(markup).toContain('&lt;script&gt;');
  });
});
