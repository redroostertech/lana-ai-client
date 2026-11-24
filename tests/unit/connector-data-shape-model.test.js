'use strict';

/**
 * Connector Data shape model (js/connector-data-shape.model.js): pure rules
 * for the Data shape section on a connector connection. Fields (which source
 * field fills each LANA field), Values (source values to governed keys) and
 * Records (skip rules), the save payload, the coverage line and the
 * re-apply status. Everything is driven by the response; nothing branches
 * on the connector.
 */

const path = require('path');
const M = require(path.join(__dirname, '../../src/js/connector-data-shape.model.js'));
const shape = require(path.join(__dirname, '../fixtures/connectors/data-shape-sample.json'));
const vocabularies = require(path.join(__dirname, '../fixtures/connectors/vocabularies-sample.json'));

describe('featureOff', () => {
  const err = (status, code) => Object.assign(new Error('x'), { status, code: code || null, data: code ? { error: { code } } : {} });
  test('404 and 422 NOT_CONFIGURED are off; other errors are not', () => {
    expect(M.featureOff(err(404))).toBe(true);
    expect(M.featureOff(err(422, 'NOT_CONFIGURED'))).toBe(true);
    expect(M.featureOff(Object.assign(new Error('x'), { status: 422, data: { code: 'NOT_CONFIGURED' } }))).toBe(true);
    expect(M.featureOff(err(422, 'VALIDATION_ERROR'))).toBe(false);
    expect(M.featureOff(err(500))).toBe(false);
    expect(M.featureOff(null)).toBe(false);
  });
});

describe('normalize', () => {
  test('a response is read as is, with safe defaults for missing parts', () => {
    const s = M.normalize({ data: shape });
    expect(s.fields.length).toBe(3);
    expect(Object.keys(s.values)).toEqual(['matter_service', 'meeting_type']);
    expect(s.rules.length).toBe(1);
    expect(M.normalize({})).toEqual({ fields: [], values: {}, rules: [], coverage: null, reapply: null });
  });
});

describe('fields', () => {
  test('each LANA field shows its source field (the pick wins), with its options', () => {
    const rows = M.fieldRows(shape.fields, { meeting_type: 'calendar_name' });
    expect(rows.map((r) => [r.target, r.label, r.value, r.changed])).toEqual([
      ['matter_service', 'Matter service', 'matter_type', false],
      ['meeting_type', 'Meeting type', 'calendar_name', true],
      ['lead_channel', 'Lead channel', 'referral_source', false],
    ]);
    expect(rows[0].options).toEqual([{ value: 'matter_type', label: 'Matter type' }, { value: 'practice_area', label: 'Practice area' }]);
  });
});

describe('values', () => {
  test('picker options group children under their parent', () => {
    const opts = M.pickerOptions(vocabularies.matter_service);
    expect(opts[0]).toEqual({ value: 'estate_planning', label: 'Estate Planning', group: 'Estate Planning' });
    expect(opts[1]).toEqual({ value: 'will_based_plan', label: 'Will-based plan', group: 'Estate Planning', indent: true });
  });

  test('unshaped first (most records first), then shaped; filter by status', () => {
    const rows = shape.values.matter_service;
    expect(M.valueRows(rows, 'all').map((r) => r.source_value)).toEqual(['EP - Will', 'Probate Admin', 'Misc', 'EP - Trust']);
    expect(M.valueRows(rows, 'unshaped').map((r) => r.source_value)).toEqual(['EP - Will', 'Probate Admin', 'Misc']);
    expect(M.valueRows(rows, 'shaped').map((r) => r.source_value)).toEqual(['EP - Trust']);
  });

  test('the picker shows the pick, else the saved key, else the suggestion (pre-selected)', () => {
    const [will, , misc, trust] = shape.values.matter_service;
    expect(M.pickerValue('matter_service', will, {})).toBe('will_based_plan');
    expect(M.isSuggested('matter_service', will, {})).toBe(true);
    expect(M.pickerValue('matter_service', trust, {})).toBe('trust_based_plan');
    expect(M.isSuggested('matter_service', trust, {})).toBe(false);
    expect(M.pickerValue('matter_service', misc, {})).toBe('');
    expect(M.pickerValue('matter_service', will, { 'matter_service|EP - Will': 'probate' })).toBe('probate');
  });

  test('accepting suggestions fills unshaped pickers only, never saves on its own', () => {
    const edits = M.acceptSuggestions(shape.values, {});
    expect(edits).toEqual({ 'matter_service|EP - Will': 'will_based_plan', 'matter_service|Probate Admin': 'probate' });
  });
});

describe('records rules', () => {
  test('a rule reads in plain words, using its label when it has one', () => {
    expect(M.ruleText({ field: 'matter_name', op: 'contains', value: 'TEST', label: 'Skip test matters' })).toBe('Skip test matters');
    expect(M.ruleText({ field: 'calendar_name', op: 'equals', value: 'Internal' })).toBe('Skip records where Calendar name is "Internal"');
    expect(M.ruleText({ field: 'matter_name', op: 'starts_with', value: 'ZZ' })).toBe('Skip records where Matter name starts with "ZZ"');
    expect(M.ruleText({ field: 'x', op: 'weird_op', value: 'v' })).toBe('Skip records where X weird op "v"');
  });

  test('add and remove return new lists; an incomplete rule is not added', () => {
    const rules = shape.records.rules;
    const added = M.addRule(rules, { field: 'calendar_name', op: 'equals', value: ' Internal ' });
    expect(added).toHaveLength(2);
    expect(added[1]).toEqual({ field: 'calendar_name', op: 'equals', value: 'Internal' });
    expect(M.addRule(rules, { field: '', op: 'equals', value: 'x' })).toBe(rules);
    expect(M.addRule(rules, { field: 'a', op: 'equals', value: '  ' })).toBe(rules);
    expect(M.removeRule(added, 0)).toEqual([added[1]]);
    expect(rules).toHaveLength(1);
  });

  test('the operator picker offers plain words', () => {
    expect(M.RULE_OPS).toEqual([{ value: 'equals', label: 'is' }, { value: 'contains', label: 'contains' }, { value: 'starts_with', label: 'starts with' }]);
  });
});

describe('save payload and dirty diff', () => {
  test('nothing changed: no payload', () => {
    expect(M.savePayload(M.normalize(shape), { fields: {}, values: {}, rules: null })).toBe(null);
    expect(M.changeCount(M.normalize(shape), { fields: {}, values: {}, rules: null })).toBe(0);
  });

  test('only changed fields and values are sent; rules are sent whole when they changed', () => {
    const s = M.normalize(shape);
    const edits = {
      fields: { meeting_type: 'calendar_name', matter_service: 'matter_type' },
      values: { 'matter_service|EP - Will': 'will_based_plan', 'matter_service|EP - Trust': 'trust_based_plan', 'meeting_type|Design Meeting': 'design_meeting', 'matter_service|Misc': '' },
      rules: M.addRule(s.rules, { field: 'calendar_name', op: 'equals', value: 'Internal' }),
    };
    expect(M.savePayload(s, edits)).toEqual({
      fields: [{ target: 'meeting_type', source_field: 'calendar_name' }],
      values: { matter_service: [{ source_value: 'EP - Will', canonical_key: 'will_based_plan' }], meeting_type: [{ source_value: 'Design Meeting', canonical_key: 'design_meeting' }] },
      records: { rules: [shape.records.rules[0], { field: 'calendar_name', op: 'equals', value: 'Internal' }] },
    });
    expect(M.changeCount(s, edits)).toBe(4);
  });

  test('a suggestion shown in the picker is not a change until it is picked', () => {
    expect(M.changeCount(M.normalize(shape), { fields: {}, values: {}, rules: null })).toBe(0);
  });
});

describe('coverage and re-apply', () => {
  test('the coverage line counts unshaped values and their records per vocabulary', () => {
    expect(M.coverageText(M.normalize(shape))).toBe('3 case types and 1 meeting type not shaped yet (318 records)');
  });
  test('one vocabulary uses its record noun', () => {
    expect(M.coverageText(M.normalize({ values: { matter_service: shape.values.matter_service } }))).toBe('3 case types not shaped yet (278 matters)');
  });
  test('everything shaped, or nothing to shape', () => {
    expect(M.coverageText(M.normalize({ values: { matter_service: [shape.values.matter_service[3]] } }))).toBe('Everything is shaped.');
    expect(M.coverageText(M.normalize({}))).toBe('');
  });
  test('an unknown vocabulary still reads plainly', () => {
    expect(M.coverageText(M.normalize({ values: { court_type: [{ source_value: 'A', record_count: 5, canonical_key: null }] } }))).toBe('1 court type value not shaped yet (5 records)');
  });
  test('re-apply status in plain words', () => {
    expect(M.reapplyText({ status: 'running', records_to_update: 212 })).toBe('Updating 212 records in the background.');
    expect(M.reapplyText({ status: 'queued', records_to_update: 1 })).toBe('Updating 1 record in the background.');
    expect(M.reapplyText({ status: 'done', records_to_update: 0 })).toBe('All records are up to date.');
    expect(M.reapplyText({ status: 'failed' })).toBe('The last update did not finish. Save again to retry.');
    expect(M.reapplyText({ status: 'idle', records_to_update: 0 })).toBe('');
    expect(M.reapplyText(null)).toBe('');
  });
});
