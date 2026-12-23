/**
 * Firm Handbook structured item view models: the type choices, the work
 * hours grid and the follow-up rule form to and from the API's data. (Reading
 * an item shows the server's words; nothing here rebuilds them.) Each
 * refusal has an accepted control.
 */

const M = require('../../src/js/firm-handbook/firm-handbook-structured.models');

const TYPES = {
  types: [
    { kind: 'text', label: 'Text', cardinality: 'many', structured: false },
    { kind: 'work_hours', label: 'Work hours', cardinality: 'one', structured: true, description: 'The days and times your firm works.' },
    {
      kind: 'followup_rule', label: 'Follow-up rule', cardinality: 'many', structured: true,
      options: {
        match_fields: [
          { value: 'event_type', label: 'LANA event type', source: 'lana' },
          { value: 'calendar_id', label: 'LANA calendar', source: 'lana' },
          { value: 'appointment_type', label: 'Appointment type from a connected app', source: 'connector' }
        ],
        sources: [{ value: 'lana', label: 'LANA calendar' }, { value: 'leadly', label: 'Leadly' }]
      }
    }
  ]
};

describe('type choices', () => {
  test('a one-per-firm type that exists is offered disabled with a reason; others stay open', () => {
    const open = M.typeChoices(TYPES, []);
    expect(open.map((c) => [c.value, c.disabled])).toEqual([['text', false], ['work_hours', false], ['followup_rule', false]]);
    const taken = M.typeChoices(TYPES, [{ kind: 'work_hours' }, { kind: 'followup_rule' }]);
    expect(taken.find((c) => c.value === 'work_hours')).toMatchObject({ disabled: true, reason: expect.stringContaining('already has work hours') });
    expect(taken.find((c) => c.value === 'followup_rule').disabled).toBe(false);
  });

  test('without the type list only Text is offered', () => {
    expect(M.typeChoices(null, []).map((c) => c.value)).toEqual(['text']);
  });
});

describe('work hours', () => {
  const rowsWith = (overrides) => M.toWorkHoursRows(null).map((row) => ({ ...row, ...(overrides[row.day] || {}) }));

  test('a blank grid starts Monday to Friday 8 to 6 and builds the API data', () => {
    const built = M.buildWorkHoursData(M.toWorkHoursRows(null));
    expect(built.valid).toBe(true);
    expect(built.data.days.monday).toEqual({ start: '08:00', end: '18:00' });
    expect(built.data.days.saturday).toBeNull();
    expect(Object.keys(built.data.days)).toEqual(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
  });

  test('stored data round-trips through the grid', () => {
    const data = { days: { monday: { start: '09:00', end: '17:30' }, tuesday: null, wednesday: null, thursday: null, friday: null, saturday: { start: '10:00', end: '12:00' }, sunday: null } };
    expect(M.buildWorkHoursData(M.toWorkHoursRows(data))).toEqual({ valid: true, message: '', data });
  });

  test.each([
    ['an end before the start', { monday: { end: '07:00' } }, 'On Monday, the end time must be after the start time.'],
    ['a missing time', { tuesday: { start: '' } }, 'Add a start and an end time for Tuesday.']
  ])('refuses %s (control: a closed day with the same times is fine)', (_name, override, message) => {
    expect(M.buildWorkHoursData(rowsWith(override))).toEqual({ valid: false, message });
    const day = Object.keys(override)[0];
    expect(M.buildWorkHoursData(rowsWith({ [day]: { ...override[day], open: false } })).valid).toBe(true);
  });

  test('refuses a week with no working day', () => {
    const closed = M.toWorkHoursRows(null).map((row) => ({ ...row, open: false }));
    expect(M.buildWorkHoursData(closed)).toEqual({ valid: false, message: M.MESSAGES.noWorkingDay });
  });

});

describe('follow-up rule', () => {
  const form = (overrides) => ({ ...M.toRuleForm(null), matchValue: 'consultation', label: 'Consultation', taskTitle: 'Send the letter', ...overrides });

  test('a LANA event type rule builds data with source lana and no payment defaults', () => {
    expect(M.buildRuleData(form())).toEqual({
      valid: true, message: '',
      data: { source: 'lana', match_field: 'event_type', match_value: 'consultation', label: 'Consultation',
        task_title: 'Send the letter', create_payment_proposal: false, payment_defaults: {} }
    });
  });

  test('a connected app rule needs its app (control: with it, it builds)', () => {
    expect(M.buildRuleData(form({ matchField: 'appointment_type' }))).toEqual({ valid: false, message: M.MESSAGES.ruleSource });
    expect(M.buildRuleData(form({ matchField: 'appointment_type', source: 'leadly' })).data).toMatchObject({ source: 'leadly', match_field: 'appointment_type' });
  });

  test('a payment review carries its defaults; bad numbers are refused', () => {
    const built = M.buildRuleData(form({ paymentReview: true, paymentType: 'retainer', amount: '1500', dueInDays: '7' }));
    expect(built.data).toMatchObject({ create_payment_proposal: true, payment_defaults: { payment_type: 'retainer', amount: 1500, due_in_days: 7 } });
    expect(M.buildRuleData(form({ paymentReview: true, amount: 'lots' }))).toEqual({ valid: false, message: M.MESSAGES.amount });
    expect(M.buildRuleData(form({ paymentReview: true, dueInDays: '2.5' }))).toEqual({ valid: false, message: M.MESSAGES.dueDays });
    // Defaults typed while the review is off are not sent.
    expect(M.buildRuleData(form({ paymentReview: false, amount: '99' })).data.payment_defaults).toEqual({});
  });

  test.each([
    ['matchValue', M.MESSAGES.ruleValue], ['label', M.MESSAGES.ruleLabel], ['taskTitle', M.MESSAGES.ruleTask]
  ])('a blank %s is refused', (field, message) => {
    expect(M.buildRuleData(form({ [field]: '  ' }))).toEqual({ valid: false, message });
  });

  test('stored data round-trips through the form, and a stored app not in the list is kept as a choice', () => {
    const data = { source: 'oldcrm', match_field: 'appointment_type', match_value: 'Intake', label: 'Intake', task_title: 'Call back',
      create_payment_proposal: true, payment_defaults: { amount: 250, due_in_days: 0 } };
    expect(M.buildRuleData(M.toRuleForm(data)).data).toEqual(data);
    const type = M.findType(TYPES, 'followup_rule');
    expect(M.sourceOptions(type, 'oldcrm')).toEqual([{ value: 'leadly', label: 'Leadly' }, { value: 'oldcrm', label: 'oldcrm' }]);
  });


  test('suggested title and evidence lines', () => {
    expect(M.suggestedRuleTitle(' Consultation ')).toBe('Follow-up rule: Consultation');
    expect(M.suggestedRuleTitle('')).toBe('');
    expect(M.evidenceLines({ evidence: { meetings: 4, window_days: 180, followed_by_payment: 3, handbook_items: [{ id: 'h', title: 'Fees' }] } })).toEqual([
      '4 meetings of this type in the last 180 days', '3 followed by a payment on the same matter', 'Named in the handbook item "Fees"'
    ]);
    expect(M.evidenceLines(null)).toEqual([]);
  });
});

describe('payment schedules (one item per product)', () => {
  const type = { kind: 'payment_schedules', edit_roles: ['system_admin', 'org_admin'], options: {
    products: [{ value: 'estate_planning', label: 'Estate planning', parent: null }, { value: 'revocable_trust', label: 'Revocable trust', parent: 'estate_planning' }, { value: 'will', label: 'Will', parent: 'estate_planning' }],
    triggers: [{ value: 'engagement_signed', label: 'Engagement', source_kind: 'detected' }, { value: 'design_meeting', label: 'Design meeting', source_kind: 'person_marks' },
      { value: 'plan_signed', label: 'Plan signing', source_kind: 'person_marks' }, { value: 'on_date', label: 'A set date', source_kind: 'date' }],
    amount_rules: [{ value: 'fixed', label: 'A set amount' }, { value: 'percent', label: 'A percent of the total fee' }, { value: 'remainder', label: 'The rest' }, { value: 'from_letter', label: 'From the signed letter' }] } };
  const steps = [
    { name: 'Deposit', amountKind: 'from_letter', amountValue: '', trigger: 'engagement_signed', offsetDays: '' },
    { name: 'Design payment', amountKind: 'percent', amountValue: '40', trigger: 'design_meeting', offsetDays: '7' },
    { name: 'Final payment', amountKind: 'remainder', amountValue: '', trigger: 'plan_signed', offsetDays: '' }];

  test('the product picker groups products under their parent', () => {
    expect(M.productOptions(type)).toEqual([
      { value: 'estate_planning', label: 'Estate planning', group: 'Products' },
      { value: 'revocable_trust', label: 'Revocable trust', group: 'Estate planning' },
      { value: 'will', label: 'Will', group: 'Estate planning' }]);
  });

  test('triggers carry a hint by how LANA learns of them', () => {
    expect(M.triggerOptions(type).map((t) => t.description)).toEqual(['LANA detects this', 'A person marks this on the matter', 'A person marks this on the matter', 'On a set date']);
    expect(M.isDateTrigger(type, 'on_date')).toBe(true);
    expect(M.isDateTrigger(type, 'design_meeting')).toBe(false);
  });

  test('a valid schedule becomes the item data, step_index following the order', () => {
    const result = M.buildScheduleData({ productKey: 'revocable_trust', label: 'Revocable trust payments', steps }, type);
    expect(result.valid).toBe(true);
    expect(result.data).toEqual({ product_key: 'revocable_trust', label: 'Revocable trust payments', steps: [
      { step_index: 0, name: 'Deposit', amount_rule: { kind: 'from_letter' }, trigger: 'engagement_signed' },
      { step_index: 1, name: 'Design payment', amount_rule: { kind: 'percent', value: 40 }, trigger: 'design_meeting', offset_days: 7 },
      { step_index: 2, name: 'Final payment', amount_rule: { kind: 'remainder' }, trigger: 'plan_signed' }] });
  });

  test.each([
    ['no product', { productKey: '' }, 'Choose the product this schedule is for.'],
    ['no steps', { steps: [] }, 'Add at least one payment step.'],
    ['a step with no name', { steps: [Object.assign({}, steps[0], { name: ' ' })] }, 'Give step 1 a name.'],
    ['two remainders', { steps: [steps[2], Object.assign({}, steps[2], { name: 'Also the rest' })] }, 'Only one step can be "the rest".'],
    ['percents over 100', { steps: [Object.assign({}, steps[1], { amountValue: '60' }), Object.assign({}, steps[1], { name: 'More', amountValue: '50' })] }, 'The percents add up to 110%. They can total 100% at most.'],
    ['a percent over 100', { steps: [Object.assign({}, steps[1], { amountValue: '120' })] }, 'Step 1: a percent is 100 or less.'],
    ['a set amount with no value', { steps: [Object.assign({}, steps[0], { amountKind: 'fixed', amountValue: '' })] }, 'Step 1: enter the amount.'],
    ['days after a set date', { steps: [Object.assign({}, steps[0], { trigger: 'on_date', offsetDays: '5' })] }, 'Step 1: a set date has no "days after".'],
    ['no trigger', { steps: [Object.assign({}, steps[0], { trigger: '' })] }, 'Step 1: choose when it is due.'],
  ])('refuses %s, as the server does', (name, change, message) => {
    const result = M.buildScheduleData(Object.assign({ productKey: 'will', label: 'Will payments', steps }, change), type);
    expect(result).toEqual({ valid: false, message });
  });

  test('a plain summary line', () => {
    const data = M.buildScheduleData({ productKey: 'will', label: 'Will', steps }, type).data;
    expect(M.scheduleSummary(data, type, (n) => '$' + n.toLocaleString('en-US')))
      .toBe('Deposit from the signed letter at engagement; 40% 7 days after design meeting; the rest at plan signing');
    const fixed = { steps: [{ step_index: 0, name: 'Retainer', amount_rule: { kind: 'fixed', value: 1500 }, trigger: 'on_date' }] };
    expect(M.scheduleSummary(fixed, type, (n) => '$' + n.toLocaleString('en-US'))).toBe('$1,500 on a set date');
  });

  test('item data back to the form', () => {
    const data = M.buildScheduleData({ productKey: 'will', label: 'Will', steps }, type).data;
    expect(M.toScheduleForm(data)).toEqual({ productKey: 'will', label: 'Will', steps });
    expect(M.toScheduleForm(null)).toEqual({ productKey: '', label: '', steps: [] });
  });
});
