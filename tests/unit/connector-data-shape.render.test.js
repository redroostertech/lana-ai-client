'use strict';

/**
 * Data shape section (js/connector-data-shape.js) rendered into a container
 * with fixtures for the provisional API: values unshaped first with record
 * counts and the suggested key pre-selected; Accept all suggestions only
 * fills pickers; Save sends one PUT with only what changed and shows the
 * re-apply status; fields and skip rules; read-only for non-admins; hidden
 * (and silent) when the feature is off.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const shape = require(path.join(__dirname, '../fixtures/connectors/data-shape-sample.json'));
const vocabularies = require(path.join(__dirname, '../fixtures/connectors/vocabularies-sample.json'));

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };

async function mount({ canEdit = true, getDataShape, saveDataShape } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="shape"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  const api = {
    getDataShape: getDataShape || jest.fn(() => Promise.resolve({ data: shape })),
    saveDataShape: saveDataShape || jest.fn(() => Promise.resolve({ data: Object.assign({}, shape, { reapply: { status: 'running', records_to_update: 212 } }) })),
    getVocabulary: jest.fn((v) => Promise.resolve({ data: vocabularies[v] })),
  };
  w.api = api;
  w.eval(read('js/connector-data-shape.model.js'));
  w.eval(read('js/connector-data-shape.js'));
  const node = w.document.getElementById('shape');
  const result = await w.LanaConnectorDataShape.mount(node, { sourceId: 'src-1', canEdit });
  await settle();
  return { w, api, node, result, doc: w.document };
}

const change = (w, el, value) => el.dispatchEvent(new w.CustomEvent('lex-change', { detail: { value }, bubbles: true }));
const tab = (w, node, id) => node.querySelector('[data-cds-tabs]').dispatchEvent(new w.CustomEvent('tab-change', { detail: { tab: id }, bubbles: true }));
const rows = (node) => Array.from(node.querySelectorAll('.cds-row'));

test('loads the connection\'s data shape and shows values unshaped first with counts and suggestions', async () => {
  const { api, node, result } = await mount();
  expect(result.available).toBe(true);
  expect(api.getDataShape).toHaveBeenCalledWith('src-1', expect.objectContaining({ quietStatuses: expect.arrayContaining([404, 422]) }));
  expect(node.hidden).toBe(false);
  expect(node.querySelector('[data-cds-coverage]').textContent).toBe('3 case types and 1 meeting type not shaped yet (318 records)');
  expect(rows(node).map((r) => r.querySelector('.cds-row__source').textContent)).toEqual(['EP - Will', 'Probate Admin', 'Misc', 'EP - Trust']);
  expect(rows(node)[0].querySelector('.cds-row__count').textContent).toBe('212 matters');
  expect(rows(node)[0].querySelector('[data-cds-value]').value).toBe('will_based_plan');
  expect(rows(node)[0].textContent).toContain('Suggested');
  expect(rows(node)[3].textContent).not.toContain('Suggested');
  expect(rows(node)[0].querySelector('[data-cds-value]').options[0].label).toBe('Estate Planning');
  expect(node.querySelector('[data-cds-save]').disabled).toBe(true);
});

test('accept all suggestions fills the pickers only; Save sends one PUT with only what changed', async () => {
  const { w, api, node } = await mount();
  node.querySelector('[data-cds-accept]').click();
  expect(api.saveDataShape).not.toHaveBeenCalled();
  expect(node.querySelector('[data-cds-save]').getAttribute('label')).toBe('Save 2 changes');
  tab(w, node, 'fields');
  change(w, node.querySelector('[data-cds-field="meeting_type"]'), 'calendar_name');
  expect(node.querySelector('[data-cds-save]').getAttribute('label')).toBe('Save 3 changes');
  node.querySelector('[data-cds-save]').click();
  await settle();
  expect(api.saveDataShape).toHaveBeenCalledTimes(1);
  expect(api.saveDataShape.mock.calls[0]).toEqual(['src-1', {
    fields: [{ target: 'meeting_type', source_field: 'calendar_name' }],
    values: { matter_service: [{ source_value: 'EP - Will', canonical_key: 'will_based_plan' }, { source_value: 'Probate Admin', canonical_key: 'probate' }] },
  }]);
  expect(node.querySelector('[data-cds-message]').textContent).toBe('Saved. Updating 212 records in the background.');
  expect(node.querySelector('[data-cds-save]').disabled).toBe(true);
});

test('switching vocabulary and filtering by status', async () => {
  const { w, api, node } = await mount();
  change(w, node.querySelector('[data-cds-vocabulary]'), 'meeting_type');
  await settle();
  expect(rows(node).map((r) => r.querySelector('.cds-row__source').textContent)).toEqual(['Design Meeting', 'Signing']);
  expect(rows(node)[0].querySelector('.cds-row__count').textContent).toBe('40 meetings');
  expect(api.getVocabulary).toHaveBeenCalledWith('meeting_type');
  change(w, node.querySelector('[data-cds-status]'), 'shaped');
  expect(rows(node).map((r) => r.querySelector('.cds-row__source').textContent)).toEqual(['Signing']);
});

test('skip rules: listed in plain words, added and removed, saved whole', async () => {
  const { w, api, node } = await mount();
  tab(w, node, 'records');
  expect(rows(node).map((r) => r.textContent)).toEqual(['Skip test mattersRemove']);
  change(w, node.querySelector('[data-cds-rule="field"]'), 'calendar_name');
  change(w, node.querySelector('[data-cds-rule="op"]'), 'equals');
  node.querySelector('[data-cds-rule="value"]').dispatchEvent(new w.CustomEvent('lex-input', { detail: { value: 'Internal' }, bubbles: true }));
  node.querySelector('[data-cds-add-rule]').click();
  expect(rows(node).map((r) => r.querySelector('.cds-row__source').textContent)).toEqual(['Skip test matters', 'Skip records where Calendar name is "Internal"']);
  node.querySelector('[data-cds-remove-rule="0"]').click();
  node.querySelector('[data-cds-save]').click();
  await settle();
  expect(api.saveDataShape.mock.calls[0][1]).toEqual({ records: { rules: [{ field: 'calendar_name', op: 'equals', value: 'Internal' }] } });
});

test('read-only for non-admins: no accept, no save, pickers disabled', async () => {
  const { node } = await mount({ canEdit: false });
  expect(node.querySelector('[data-cds-accept]').hidden).toBe(true);
  expect(node.querySelector('[data-cds-readonly]').hidden).toBe(false);
  expect(rows(node)[0].querySelector('[data-cds-value]').hasAttribute('disabled')).toBe(true);
});

test('a failed save keeps the edits and says so', async () => {
  const { node } = await mount({ saveDataShape: jest.fn(() => Promise.reject(new Error('x'))) });
  node.querySelector('[data-cds-accept]').click();
  node.querySelector('[data-cds-save]').click();
  await settle();
  expect(node.querySelector('[data-cds-message]').textContent).toBe('Could not save. Your changes are still here; try again.');
  expect(node.querySelector('[data-cds-save]').getAttribute('label')).toBe('Save 2 changes');
});

describe('feature off or failing', () => {
  const failing = (status, code) => jest.fn(() => Promise.reject(Object.assign(new Error('x'), { status, code, data: { error: { code } } })));
  test.each([[404, null, 0], [422, 'NOT_CONFIGURED', 0], [422, 'VALIDATION_ERROR', 1], [500, 'INTERNAL', 1]])('%s %s: hidden, logged %s time(s)', async (status, code, logs) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { node, result } = await mount({ getDataShape: failing(status, code) });
    expect(result.available).toBe(false);
    expect(node.hidden).toBe(true);
    expect(node.innerHTML).toBe('');
    expect(warn).toHaveBeenCalledTimes(logs);
    warn.mockRestore();
  });
});

test('Accept all suggestions shows only on Values', async () => {
  const { w, node } = await mount();
  expect(node.querySelector('[data-cds-accept]').hidden).toBe(false);
  tab(w, node, 'fields');
  expect(node.querySelector('[data-cds-accept]').hidden).toBe(true);
});
