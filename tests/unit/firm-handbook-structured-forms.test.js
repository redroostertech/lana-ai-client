'use strict';

/**
 * Firm Handbook structured forms (js/firm-handbook/firm-handbook-structured-forms.js):
 * values a form draws are escaped even when Lex.Utils has not loaded (it
 * fails safe instead of writing the raw string into the markup).
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function windowWithoutLexUtils() {
  const w = new JSDOM('<!doctype html><body><div id="c"></div></body>', { runScripts: 'outside-only' }).window;
  w.eval(read('js/firm-handbook/firm-handbook-structured.models.js'));
  w.eval(read('js/firm-handbook/firm-handbook-structured-forms.js'));
  return w;
}

test('a rule\'s values are escaped without Lex.Utils (control: the text itself is kept)', () => {
  const w = windowWithoutLexUtils();
  expect(w.Lex).toBeUndefined();
  const container = w.document.getElementById('c');
  const hostile = '"><img src=x onerror=alert(1)>';
  w.LanaFirmHandbookStructuredForms.render(container, 'followup_rule', {
    source: 'lana', match_field: 'event_type', match_value: hostile, label: hostile, task_title: 'Call & confirm', payment_defaults: {}
  }, { options: { match_fields: [{ value: 'event_type', label: 'LANA event type' }] } });
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('[data-rule="label"]').getAttribute('value')).toBe(hostile);
  expect(container.querySelector('[data-rule="taskTitle"]').getAttribute('value')).toBe('Call & confirm');
});

describe('payment schedule form', () => {
  const type = { kind: 'payment_schedules', options: {
    products: [{ value: 'will', label: 'Will', parent: null }],
    triggers: [{ value: 'engagement_signed', label: 'Engagement', source_kind: 'detected' }, { value: 'on_date', label: 'A set date', source_kind: 'date' }],
    amount_rules: [{ value: 'fixed', label: 'A set amount' }, { value: 'percent', label: 'A percent of the total fee' }, { value: 'remainder', label: 'The rest' }, { value: 'from_letter', label: 'From the signed letter' }] } };
  const data = { product_key: 'will', label: 'Will', steps: [
    { step_index: 0, name: 'Deposit', amount_rule: { kind: 'fixed', value: 500 }, trigger: 'engagement_signed', offset_days: 3 },
    { step_index: 1, name: 'Final', amount_rule: { kind: 'remainder' }, trigger: 'on_date' }] };

  function setup() {
    const w = windowWithoutLexUtils();
    const c = w.document.getElementById('c');
    w.LanaFirmHandbookStructuredForms.render(c, 'payment_schedules', data, type);
    return { w, c };
  }

  test('draws the product and one row per step, with days after hidden for a set date', () => {
    const { c } = setup();
    expect(c.querySelector('[data-ps="product"]').getAttribute('value')).toBe('will');
    const rows = c.querySelectorAll('[data-ps-step]');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('[data-ps-field="name"]').getAttribute('value')).toBe('Deposit');
    expect(rows[0].querySelector('[data-ps-field="offsetDays"]').closest('.fh-ps-days').classList.contains('hidden')).toBe(false);
    expect(rows[1].querySelector('[data-ps-field="offsetDays"]').closest('.fh-ps-days').classList.contains('hidden')).toBe(true);
    // "The rest" needs no amount.
    expect(rows[1].querySelector('[data-ps-field="amountValue"]').closest('.fh-ps-amount').classList.contains('hidden')).toBe(true);
  });

  test('add, move and remove steps; reading follows the order on screen', () => {
    const { w, c } = setup();
    c.querySelector('[data-ps-add]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    expect(c.querySelectorAll('[data-ps-step]').length).toBe(3);
    c.querySelectorAll('[data-ps-move="up"]')[1].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const read = w.LanaFirmHandbookStructuredForms.readState(c);
    expect(read.steps.map((s) => s.name)).toEqual(['Final', 'Deposit', '']);
    c.querySelectorAll('[data-ps-remove]')[2].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    expect(c.querySelectorAll('[data-ps-step]').length).toBe(2);
    const result = w.LanaFirmHandbookStructuredForms.read(c);
    expect(result.valid).toBe(true);
    expect(result.data.steps.map((s) => [s.step_index, s.name])).toEqual([[0, 'Final'], [1, 'Deposit']]);
  });
});
