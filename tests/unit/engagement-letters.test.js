'use strict';

/**
 * Engagement letters (pure view models): the feature switch, errors in
 * plain words, letter status and missing values, the template field map
 * review (candidates, near misses, targets) and the letter automation's
 * preview and run results. Fictional names only.
 */
const L = require('../../src/js/shared/engagement-letters.js');

const err = (status, code, details, message) => Object.assign(new Error(message || code), { status, code, data: { error: { code, message: message || code, details } } });

describe('feature switch and errors', () => {
  test('there is no feature-off state any more: no isFeatureOff helper', () => {
    expect(L.isFeatureOff).toBeUndefined();
  });

  test('the 409s and other errors read in plain words', () => {
    expect(L.errorText(err(409, 'DRAFT_EDITED', { draft_document_id: 'd-1' }))).toBe('Someone edited the draft file. Open it to check, then try again.');
    expect(L.errorText(err(409, 'LETTER_SIGNED'))).toBe("This letter is signed; it can't be changed.");
    expect(L.errorText(err(409, 'DRAFT_MISSING'))).toBe('The draft file is missing, so the values could not be saved into it.');
    expect(L.errorText(err(409, 'FIELD_MAP_VERSION_CONFLICT', { latest_version: 4, base_version: 3 })))
      .toBe('Someone saved version 4 while you were editing version 3. Load the latest version, then make your changes again.');
    expect(L.errorText(err(400, 'VALIDATION_ERROR', null, 'Unknown field FOO.'))).toBe('Unknown field FOO.');
    expect(L.errorText(new Error(''))).toBe('Something went wrong. Try again.');
  });
});

describe('letters on a matter', () => {
  const letter = {
    id: 'l-1', status: 'draft',
    template: { document_id: 't-1', filename: 'Estate Plan Engagement.docx', release_id: 'r-1', release_number: 3 },
    field_map: { id: 'fm-1', version: 2 },
    draft: { document_id: 'd-1', filename: 'Engagement - Avery Stone.docx', version_number: 2 },
    values: {
      TOTAL_FEE: { value: null, source: 'fee', reason: 'no_fee_records' },
      CLIENT_NAME: { value: 'Avery Stone', source: 'contact' },
      SIGN_DATE: { value: null, source: 'none' },
    },
    missing_fields: [{ key: 'TOTAL_FEE', label: 'Total fee', required: true }, { key: 'SIGN_DATE', label: 'Signing date', required: false }],
    instructions: [{ key: 'IF_MARRIED', text: 'IF MARRIED, ADD SPOUSE SIGNATURE:', occurrences: 2 }],
    signed: null,
  };
  const fieldMap = { fields: [{ key: 'TOTAL_FEE', type: 'currency' }, { key: 'SIGN_DATE', type: 'date' }, { key: 'CLIENT_NAME', type: 'text' }] };

  test('status, template and draft in plain words', () => {
    const m = L.letterModel(letter, fieldMap);
    expect(m).toMatchObject({ id: 'l-1', statusLabel: 'Draft', templateName: 'Estate Plan Engagement.docx', templateVersion: 'Version 3',
      draft: { documentId: 'd-1', filename: 'Engagement - Avery Stone.docx', versionText: 'Version 2' }, editable: true });
    expect(L.letterModel(Object.assign({}, letter, { status: 'signed_uploaded' })).statusLabel).toBe('Signed copy uploaded');
    expect(L.letterModel(Object.assign({}, letter, { status: 'signed' }))).toMatchObject({ statusLabel: 'Signed', editable: false });
  });

  test('missing fields carry their input type from the field map, and "No fee records yet" for a fee with none', () => {
    const m = L.letterModel(letter, fieldMap);
    expect(m.missing).toEqual([
      { key: 'TOTAL_FEE', label: 'Total fee', required: true, type: 'currency', note: 'No fee records yet' },
      { key: 'SIGN_DATE', label: 'Signing date', required: false, type: 'date', note: '' }]);
    expect(L.letterModel(letter, null).missing[0].type).toBe('text');
  });

  test('instructions read as things for a person to do', () => {
    expect(L.letterModel(letter, fieldMap).instructions).toEqual([{ key: 'IF_MARRIED', text: 'For a person to do: [IF MARRIED, ADD SPOUSE SIGNATURE:]', occurrences: 2 }]);
  });

  test('typed values for PUT: money and numbers as numbers, blanks as null, dates as days', () => {
    expect(L.valuesPayload([
      { key: 'TOTAL_FEE', type: 'currency', value: '$4,500' },
      { key: 'COUNT', type: 'number', value: '' },
      { key: 'SIGN_DATE', type: 'date', value: '2026-12-01' },
      { key: 'NOTE', type: 'text', value: '  Trust  ' }])).toEqual({ values: { TOTAL_FEE: 4500, COUNT: null, SIGN_DATE: '2026-12-01', NOTE: 'Trust' } });
  });
});

describe('template field map review', () => {
  const scan = {
    template_document_id: 't-1', release: { id: 'r-3', number: 3 }, field_map_version: 2, syntax: { bare_tokens: true, brackets: true, mergefields: false },
    parts_scanned: ['document', 'footer1'],
    candidates: [
      { key: 'TOTAL_FEE', kinds: ['bare'], raw_names: [{ raw: 'TOTAL_FEE', kind: 'bare', occurrences: 2 }], occurrences: 2, parts: ['document'], context: { before: 'The fee is ', match: 'TOTAL_FEE', after: ' payable' } },
      { key: 'IF_MARRIED', kinds: ['bracket'], raw_names: [{ raw: '[IF MARRIED]', kind: 'bracket', occurrences: 1 }], occurrences: 1, parts: ['document'], context: { before: '', match: '[IF MARRIED]', after: ' add' } },
    ],
    near_misses: [{ field_key: 'TOTAL_FEE', raw: 'TOTAL _FEE', occurrences: 1, parts: ['footer1'], context: { before: 'see ', match: 'TOTAL _FEE', after: '' } }],
  };

  test('candidates become editable fields, keeping what the saved map already says', () => {
    const saved = { version: 2, fields: [{ key: 'TOTAL_FEE', label: 'Total fee', kind: 'field', raw_names: ['TOTAL_FEE'], type: 'currency', target: { namespace: 'fee', path: 'total_fee' }, person_fills: false, required: true }] };
    const review = L.reviewModel(scan, saved);
    expect(review.baseVersion).toBe(2);
    expect(review.fields[0]).toMatchObject({ key: 'TOTAL_FEE', label: 'Total fee', type: 'currency', target: { namespace: 'fee', path: 'total_fee' }, required: true, occurrences: 2,
      context: { before: 'The fee is ', match: 'TOTAL_FEE', after: ' payable' } });
    // A new candidate: a readable label, a field by default; a bracket guess is an instruction.
    expect(review.fields[1]).toMatchObject({ key: 'IF_MARRIED', label: 'If married', kind: 'instruction', type: 'text', target: null, required: false });
    expect(review.fields[0].nearMisses).toEqual([{ text: 'TOTAL _FEE is written like TOTAL_FEE', occurrences: 1, context: { before: 'see ', match: 'TOTAL _FEE', after: '' } }]);
  });

  test('the save payload: base version, syntax and fields; an instruction has no target', () => {
    const review = L.reviewModel(scan, null);
    review.fields[0].target = { namespace: 'fee', path: 'total_fee' };
    review.fields[1].target = { namespace: 'deal', path: 'amount' };
    expect(L.fieldMapPayload(review)).toEqual({ base_version: 2, syntax: scan.syntax, fields: [
      { key: 'TOTAL_FEE', label: 'Total fee', kind: 'field', raw_names: ['TOTAL_FEE'], type: 'text', target: { namespace: 'fee', path: 'total_fee' }, person_fills: false, required: false },
      { key: 'IF_MARRIED', label: 'If married', kind: 'instruction', raw_names: ['[IF MARRIED]'], type: 'text', target: null, person_fills: true, required: false }] });
  });

  test('a field with no label cannot be saved', () => {
    const review = L.reviewModel(scan, null);
    review.fields[0].label = '  ';
    expect(L.validateReview(review)).toEqual(['Give TOTAL_FEE a label.']);
  });

  test('versions read who saved them and when', () => {
    expect(L.versionRows({ versions: [{ id: 'v2', version: 2, base_version: 1, field_count: 12, created_by: { id: 'u', name: 'Jordan Reese' }, created_at: '2026-11-20T15:00:00Z' }] }))
      .toEqual([{ id: 'v2', version: 2, text: 'Version 2 · 12 fields · Jordan Reese · Nov 20, 2026' }]);
  });
});

describe('targets in plain words', () => {
  test('grouped by namespace with plain labels', () => {
    const groups = L.targetGroups();
    expect(groups.map((g) => g.label)).toEqual(['Deal', 'Contact', 'Participant', 'Fee', 'Payment step', 'Matter', 'Firm', 'Date']);
    const all = [].concat(...groups.map((g) => g.options));
    expect(all.find((o) => o.value === 'deal.amount').label).toBe('Deal: amount');
    expect(all.find((o) => o.value === 'fee.total_fee').label).toBe('Fee: total fee');
    expect(all.find((o) => o.value === 'payment.1.amount').label).toBe('Payment step 1: amount');
    expect(all.find((o) => o.value === 'date.today_long').label).toBe("Today's date (long)");
  });
  test('field names read as words a person would say, not as stored names', () => {
    const label = (value) => L.targetLabel(L.parseTarget(value));
    expect(label('contact.address_full')).toBe('Contact: full address');
    expect(label('contact.address_zip')).toBe('Contact: ZIP code');
    expect(label('contact.phone_mobile')).toBe('Contact: mobile phone');
    expect(label('matter.assigned_user_name')).toBe('Matter: assigned to (name)');
    expect(label('matter.created_at')).toBe('Matter: date opened');
    expect(label('fee.co_counsel_fee')).toBe('Fee: co-counsel fee');
    expect(label('org.zip')).toBe('Firm: ZIP code');
    expect(label('participant.client.full_name')).toBe('Participant: client (full name)');
  });
  test('a target reads and parses both ways', () => {
    expect(L.targetLabel({ namespace: 'participant', path: 'spouse.full_name' })).toBe('Participant: spouse (full name)');
    expect(L.targetLabel({ namespace: 'matter', path: 'field.trust_name' })).toBe('Matter field: trust name');
    expect(L.targetLabel(null)).toBe('Not linked');
    expect(L.parseTarget('payment.final.due_date')).toEqual({ namespace: 'payment', path: 'final.due_date' });
    expect(L.parseTarget('')).toBeNull();
    expect(L.targetValue({ namespace: 'fee', path: 'plan_type' })).toBe('fee.plan_type');
  });
});

describe('letter automation', () => {
  test('finds the letter step, names a copy', () => {
    const automation = { automation_name: 'Draft letter on win', automation_config: { actions: [{ action_id: 'a1', action_type: 'notify' }, { action_id: 'a2', action_type: 'document.draftFromTemplate', config: { template_document_id: 't-1' } }] } };
    expect(L.letterStep(automation)).toMatchObject({ index: 1, action: { action_id: 'a2' } });
    expect(L.letterStep({ automation_config: { actions: [] } })).toBeNull();
    expect(L.copyName('Draft letter on win')).toBe('Draft letter on win (copy)');
  });
  test('the step config from the settings form', () => {
    expect(L.stepConfig({ templateDocumentId: 't-1', version: 'latest', serviceOfferings: ['estate_plan'], matterTypes: [], connectors: ['leadly'], backfillLimit: '25', backfillSince: '2026-01-01' }))
      .toEqual({ template_document_id: 't-1', field_map_version: 'latest', conditions: { service_offering_keys: ['estate_plan'], matter_type_keys: [], connector_ids: ['leadly'] }, backfill_limit: 25, backfill_since: '2026-01-01' });
    expect(L.stepConfig({ templateDocumentId: 't-1', version: '3' }).field_map_version).toBe(3);
  });
  test('preview, backfill and event runs in words', () => {
    expect(L.previewText({ mode: 'preview', won_deals_with_matter: 12, already_drafted: 3, would_draft: 9 })).toBe('12 won deals have a matter, 3 already have a letter, 9 would get a draft.');
    expect(L.previewText({ mode: 'preview', won_deals_with_matter: 1, already_drafted: 0, would_draft: 1 })).toBe('1 won deal has a matter, 0 already have a letter, 1 would get a draft.');
    expect(L.backfillText({ drafted: [{}, {}], more_remaining: 5 })).toBe('Drafted 2 letters. 5 more past wins are waiting; run it again to draft them.');
    expect(L.backfillText({ drafted: [{}], more_remaining: 0 })).toBe('Drafted 1 letter. No more past wins are waiting.');
    expect(L.eventRunText({ mode: 'event', drafted: [{}], existing: [], skipped: [{ reason: 'no_template_match' }, { reason: 'no_template_match' }], failed: [{}] }))
      .toEqual(['Drafted 1 letter.', 'Skipped 2: no template match.', '1 could not be drafted.']);
    expect(L.findRunResult({ data: { result: { mode: 'preview', would_draft: 1 } } })).toMatchObject({ mode: 'preview' });
    expect(L.findRunResult({ output: { steps: [{ output: { mode: 'event', drafted: [] } }] } })).toMatchObject({ mode: 'event' });
  });
});

test('shown by data, not switches: the app never hides letters, fees or Duplicate on a feature switch', () => {
  expect(L.probeFeature).toBeUndefined();
  const fs = require('fs');
  const path = require('path');
  const read = (rel) => fs.readFileSync(path.join(__dirname, '../../src', rel), 'utf8');
  for (const file of ['automation/js/views/library-detail.js', 'automation/js/views/library.js', 'js/workspace-details.js', 'js/firm-handbook.js']) {
    expect(read(file)).not.toContain("isOn('engagement_letters')");
    expect(read(file)).not.toContain("isOn('payment_schedules')");
  }
  // No feature-off handling at all: every firm has letters and payments.
  for (const file of ['js/workspace-details.js', 'js/shared/letter-step-panel.js', 'js/components/engagement-letters-section.js']) {
    expect(read(file)).not.toContain('FEATURE_DISABLED');
    expect(read(file)).not.toContain('isFeatureOff');
  }
});

test('the Firm Handbook offers the kinds the server lists, and Mappings still follows value_mappings', () => {
  const fs = require('fs');
  const path = require('path');
  const read = (rel) => fs.readFileSync(path.join(__dirname, '../../src', rel), 'utf8');
  const M = require('../../src/js/firm-handbook/firm-handbook-structured.models.js');
  const types = { types: [{ kind: 'text', label: 'Text' }, { kind: 'payment_schedules', label: 'Payment schedules' }] };
  expect(M.typeChoices(types, [], { payment_schedules: false }).map((c) => c.value)).toEqual(['text']);
  expect(M.typeChoices(types, [], { payment_schedules: true }).map((c) => c.value)).toEqual(['text', 'payment_schedules']);
  expect(M.typeChoices(types, []).map((c) => c.value)).toEqual(['text', 'payment_schedules']);
  expect(read('js/firm-handbook.js')).toContain('function featureSwitches() {\n    return {};');
  expect(read('js/shared/setup-banner.js')).toContain("global.LanaFeatures.isOn('value_mappings') === false");
});

test('saving the letter step: PUT the whole automation config with the step inside actions[]', () => {
  const automation = { automation_config: { trigger: { event_type: 'matter_intake.record_resolved' }, actions: [{ action_id: 'notify', action_type: 'notify', config: {} }, { action_id: 'draft-letter', action_type: 'document.draftFromTemplate', config: { template_document_id: 't-0' } }] } };
  const request = L.stepSaveRequest('a 1', automation, 1, { template_document_id: 't-1', field_map_version: 'latest' });
  expect(request.url).toBe('/api/v1/automations/a%201');
  expect(request.body).toEqual({ config: { trigger: { event_type: 'matter_intake.record_resolved' }, actions: [{ action_id: 'notify', action_type: 'notify', config: {} },
    { action_id: 'draft-letter', action_type: 'document.draftFromTemplate', config: { template_document_id: 't-1', field_map_version: 'latest' } }] } });
  // The automation itself is not changed until the save works.
  expect(automation.automation_config.actions[1].config.template_document_id).toBe('t-0');
  const detail = require('fs').readFileSync(require('path').join(__dirname, '../../src/automation/js/views/library-detail.js'), 'utf8');
  expect(detail).toContain('letters().stepSaveRequest(');
  expect(detail).not.toContain('automation_name: automation.automation_name,\n          automation_type');
});

test("a 403 on save shows the server's own words", () => {
  const forbidden = Object.assign(new Error('Forbidden'), { status: 403, code: 'FORBIDDEN', data: { error: { code: 'FORBIDDEN', message: 'Only system admins and org admins can change which letter an automation drafts.' } } });
  expect(L.errorText(forbidden)).toBe('Only system admins and org admins can change which letter an automation drafts.');
});

test("the automations app's errors (error.payload) read the same way", () => {
  const appError = Object.assign(new Error('Request failed'), { status: 403, payload: { error: { code: 'FORBIDDEN', message: 'Only system admins and org admins can change which letter an automation drafts.' } } });
  expect(L.errorText(appError)).toBe('Only system admins and org admins can change which letter an automation drafts.');
});

test('a letter reads by its template name in words (storage writes spaces as _)', () => {
  const L = require('../../src/js/shared/engagement-letters.js');
  const model = L.letterModel({ id: 'l-1', status: 'signed', template: { filename: 'Rivera_Family_Law_Letter.docx' } }, null);
  expect(model.templateName).toBe('Rivera Family Law Letter.docx');
});
