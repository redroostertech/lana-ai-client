'use strict';

/**
 * Settings > Mappings model (pure): picker options grouped by parent, rows
 * unmapped first, edits to PUT items, "Accept all suggestions" (fills the
 * pickers only), the saved message, the setup banner, and the card caveat.
 */

const path = require('path');
const M = require(path.join(__dirname, '../../src/js/settings-mappings.model.js'));
const fixture = require(path.join(__dirname, '../fixtures/mappings/mappings-sample.json'));

describe('pickerOptions', () => {
  test('governed keys grouped under their parent, parents first, each child marked with its group', () => {
    const options = M.pickerOptions(fixture.vocabularies.matter_service);
    expect(options.slice(0, 4)).toEqual([
      { value: 'estate_planning', label: 'Estate Planning', group: 'Estate Planning' },
      { value: 'will_based_plan', label: 'Will-based plan', group: 'Estate Planning', indent: true },
      { value: 'trust_based_plan', label: 'Trust-based plan', group: 'Estate Planning', indent: true },
      { value: 'probate', label: 'Probate', group: 'Probate' },
    ]);
    expect(options.find((o) => o.value === 'not_a_case')).toEqual({ value: 'not_a_case', label: 'Not a paying matter', group: 'Not a paying matter' });
  });
});

describe('visibleRows', () => {
  const rows = fixture.mappings.matter_service;
  test('unmapped first by record count, then mapped by record count', () => {
    expect(M.visibleRows(rows, 'all').map((r) => r.source_value)).toEqual(['EP - Will', 'Probate Admin', 'Consult only', 'Trust Package', 'Guardianship']);
  });
  test('the status filter', () => {
    expect(M.visibleRows(rows, 'unmapped').map((r) => r.source_value)).toEqual(['EP - Will', 'Probate Admin', 'Consult only']);
    expect(M.visibleRows(rows, 'mapped').map((r) => r.source_value)).toEqual(['Trust Package', 'Guardianship']);
  });
});

describe('edits', () => {
  const rows = fixture.mappings.matter_service;
  test('only changed rows become PUT items', () => {
    const edits = { [M.rowKey(rows[0])]: 'will_based_plan', [M.rowKey(rows[3])]: 'trust_based_plan' };
    // rows[3] is already mapped to trust_based_plan: no change, no item.
    expect(M.pendingItems(rows, edits)).toEqual([{ connector: 'actionstep', source_value: 'EP - Will', canonical_key: 'will_based_plan' }]);
  });
  test('an empty pick is not a save (clearing is its own action)', () => {
    expect(M.pendingItems(rows, { [M.rowKey(rows[0])]: '' })).toEqual([]);
  });
  test('Accept all suggestions only fills pickers of unmapped rows that have a suggestion and no pick yet', () => {
    const edits = M.acceptSuggestions(rows, { [M.rowKey(rows[1])]: 'small_estate' });
    expect(edits).toEqual({ [M.rowKey(rows[0])]: 'will_based_plan', [M.rowKey(rows[1])]: 'small_estate' });
    // Nothing is saved by accepting.
    expect(M.pendingItems(rows, {})).toEqual([]);
  });
  test('the picker value: the pick, else the mapped key, else the suggestion', () => {
    expect(M.pickerValue(rows[0], {})).toBe('will_based_plan');
    expect(M.pickerValue(rows[2], {})).toBe('');
    expect(M.pickerValue(rows[3], {})).toBe('trust_based_plan');
    expect(M.pickerValue(rows[0], { [M.rowKey(rows[0])]: 'probate' })).toBe('probate');
  });
});

describe('messages', () => {
  test('saved', () => {
    expect(M.savedMessage({ saved: 2, records_to_update: 1240 })).toBe('Saved. Updating 1,240 records in the background.');
    expect(M.savedMessage({ saved: 1, records_to_update: 1 })).toBe('Saved. Updating 1 record in the background.');
    expect(M.savedMessage({ saved: 1, records_to_update: 0 })).toBe('Saved.');
  });

  test('the setup banner names both vocabularies, or only those with gaps, or nothing', () => {
    expect(M.bannerText(fixture.summary)).toBe("Finish your setup: 3 matter types and 2 appointment types aren't mapped yet (318 records).");
    expect(M.bannerText({ matter_service: { unmapped_records: 42, unmapped_values: 1 }, meeting_type: { unmapped_records: 0, unmapped_values: 0 } }))
      .toBe("Finish your setup: 1 matter type isn't mapped yet (42 records).");
    expect(M.bannerText({ matter_service: { unmapped_records: 0, unmapped_values: 0 } })).toBe(null);
    expect(M.bannerText(null)).toBe(null);
  });

  test('the card caveat from mapping_coverage', () => {
    expect(M.coverageCaveat({ mapped: 874, not_mapped: 42 })).toBe('42 matters are not mapped to a service yet');
    expect(M.coverageCaveat({ mapped: 10, not_mapped: 1 })).toBe('1 matter is not mapped to a service yet');
    expect(M.coverageCaveat({ mapped: 10, not_mapped: 0 })).toBe(null);
    expect(M.coverageCaveat(null)).toBe(null);
  });
});

describe('featureOff: is the mappings feature switched off on this server?', () => {
  const M = require(path.join(__dirname, '../../src/js/settings-mappings.model.js'));
  const err = (status, data, code) => Object.assign(new Error('x'), { status, data, code: code === undefined ? null : code });

  test('404 (an older server) is off', () => {
    expect(M.featureOff(err(404))).toBe(true);
  });
  test('422 with code NOT_CONFIGURED is off, whether the code is on the error or in its body', () => {
    expect(M.featureOff(err(422, { error: { code: 'NOT_CONFIGURED' } }, 'NOT_CONFIGURED'))).toBe(true);
    expect(M.featureOff(err(422, { error: { code: 'NOT_CONFIGURED' } }, null))).toBe(true);
    expect(M.featureOff(err(422, { code: 'NOT_CONFIGURED' }, null))).toBe(true);
  });
  test('422 with another code, and 500, are real errors', () => {
    expect(M.featureOff(err(422, { error: { code: 'VALIDATION_ERROR' } }, 'VALIDATION_ERROR'))).toBe(false);
    expect(M.featureOff(err(500, { error: { code: 'INTERNAL' } }, 'INTERNAL'))).toBe(false);
    expect(M.featureOff(null)).toBe(false);
  });
});

describe('sorting lists', () => {
  const lists = [
    { name: 'matter_service', label: 'Matter type', firm: false },
    { name: 'firm_referral', label: 'Referral partner', firm: true },
    { name: 'firm_payment_method', label: 'Payment method', firm: true },
  ];

  test('tabs: the two standard tabs always, then the firm lists by label; nothing else from the server', () => {
    expect(M.listTabs(lists).map((t) => [t.id, t.label, t.firm])).toEqual([
      ['matter_service', 'Matter types', false], ['meeting_type', 'Meeting types', false],
      ['firm_payment_method', 'Payment method', true], ['firm_referral', 'Referral partner', true],
    ]);
    expect(M.listTabs(null).map((t) => t.id)).toEqual(['matter_service', 'meeting_type']);
  });

  test('keys typed one per line: blanks and repeats dropped, a label the list has keeps its key (case and spaces ignored)', () => {
    const current = [{ key: 'card', label: 'Credit card' }, { key: 'wire', label: 'Wire' }];
    expect(M.keysFromText('credit CARD \r\n\n Check\ncheck\n', current)).toEqual([{ key: 'card', label: 'credit CARD' }, { label: 'Check' }]);
    expect(M.removedKeys(current, M.keysFromText('Credit card\nCheck', current))).toEqual(['Wire']);
    expect(M.removedKeys(current, M.keysFromText(M.keysToText(current), current))).toEqual([]);
  });

  test('field options name the apps that send each field; the saved message says how many values went back to Not mapped', () => {
    expect(M.fieldOptions([{ field: 'payment_method', labels: ['Payment method'], sources: [
      { connector: 'books', connector_label: 'Books', entity: 'payment' }, { connector: 'books', connector_label: 'Books', entity: 'invoice' }] },
    { field: 'vendor_name', labels: [], sources: [] }])).toEqual([
      { value: 'payment_method', label: 'Payment method', description: 'From Books' },
      { value: 'vendor_name', label: 'vendor_name', description: '' },
    ]);
    expect([M.listSavedMessage({}), M.listSavedMessage({ mappings_removed: 1 }), M.listSavedMessage({ mappings_removed: 3 })]).toEqual([
      'List saved.',
      'List saved. 1 value went back to Not mapped because its group was removed.',
      'List saved. 3 values went back to Not mapped because their groups were removed.',
    ]);
  });

  test('the form is checked in plain words against the server\'s limits; a group keeps its parent and description', () => {
    const keys = (n, label = 'G') => Array.from({ length: n }, (_, i) => ({ label: `${label}${i}` }));
    expect([
      M.listFormProblem({ label: ' ', keys: keys(1), field: 'f', isNew: true }),
      M.listFormProblem({ label: 'L', keys: keys(1), field: '', isNew: true }),
      M.listFormProblem({ label: 'L', keys: [], field: 'f', isNew: true }),
      M.listFormProblem({ label: 'L', keys: keys(201), field: 'f', isNew: true }),
      M.listFormProblem({ label: 'L', keys: [{ label: 'x'.repeat(121) }], field: 'f', isNew: true }),
      M.listFormProblem({ label: 'L', keys: keys(200), field: '', isNew: false }),
    ]).toEqual(['Give the list a name.', 'Choose what to sort.', 'Type at least one group.', 'A list can have up to 200 groups.',
      'Keep each group under 120 characters.', null]);
    expect(M.keysFromText('Card', [{ key: 'card', label: 'Card', parent: 'money', description: 'Any card' }]))
      .toEqual([{ key: 'card', label: 'Card', parent: 'money', description: 'Any card' }]);
    expect([M.namesText(['A']), M.namesText(['A', 'B']), M.namesText(['A', 'B', 'C']), M.namesText(['A', 'B', 'C', 'D', 'E'])])
      .toEqual(['A', 'A and B', 'A, B and C', 'A, B and 3 more']);
  });
});
