'use strict';

/**
 * Payment steps, milestones and fees on a matter (pure view models): step
 * names from the server, amounts, due dates or the server's basis label,
 * source tags, status, "Create payment steps" outcomes, milestone marks,
 * and the fees card (engagement status, fee fields, still to collect).
 * Fictional names only.
 */
const P = require('../../src/js/shared/matter-payments.js');

const money = (n) => '$' + n.toLocaleString('en-US');
const step = (over) => Object.assign({ record_id: 'p1', version: 1, step_index: 0, step_name: 'Deposit', trigger: 'engagement_signed', trigger_label: 'Engagement',
  amount: 1500, amount_edited: false, due_date: '2026-12-01', due_date_source: 'scheduled', due_date_basis_label: 'When the letter is signed', estimated: false, status: 'due', paid_date: null, payment_type: 'deposit' }, over);

describe('payment steps', () => {
  test('name from step_name, amount, due date, source tag and status', () => {
    expect(P.stepRow(step(), money)).toEqual({ id: 'p1', name: 'Deposit', amount: '$1,500', due: 'Due Dec 1, 2026', tag: 'Scheduled', status: 'Due' });
  });
  test('no amount yet reads "From the signed letter"; no date shows the basis label; estimated and entered tags', () => {
    expect(P.stepRow(step({ amount: null, due_date: null, due_date_source: 'none' }), money)).toMatchObject({ amount: 'From the signed letter', due: 'When the letter is signed', tag: '' });
    expect(P.stepRow(step({ estimated: true, due_date_source: 'estimated' }), money).tag).toBe('Estimated');
    expect(P.stepRow(step({ due_date_source: 'entered' }), money).tag).toBe('Entered by a person');
    expect(P.stepRow(step({ due_date_source: 'actual' }), money).tag).toBe('');
  });
  test('paid and cancelled', () => {
    expect(P.stepRow(step({ status: 'paid', paid_date: '2026-11-20' }), money).status).toBe('Paid Nov 20, 2026');
    expect(P.stepRow(step({ status: 'cancelled' }), money).status).toBe('Cancelled');
  });
  test('a missing step name falls back to the payment type in words', () => {
    expect(P.stepRow(step({ step_name: '' }), money).name).toBe('Deposit');
    expect(P.stepRow(step({ step_name: null, payment_type: 'payment_2' }), money).name).toBe('Payment 2');
  });
});

describe('creating payment steps', () => {
  test.each([
    ['ok', false, 'Payment steps created.', null],
    ['no_product', false, 'This matter has no product yet, so LANA does not know which payment schedule to use.', null],
    ['no_schedule', false, 'No payment schedule for this product yet. An admin can add one in the Firm Handbook.', null],
    ['no_schedule', true, 'No payment schedule for this product yet. An admin can add one in the Firm Handbook.', { label: 'Open the Firm Handbook', href: 'firm-handbook.html' }],
    ['type_missing', false, 'Payment schedules are not set up in the Firm Handbook yet. Ask an admin.', null],
    ['type_not_attached', false, 'Payment schedules are not turned on for this firm yet. Ask an admin.', null],
    ['has_payments', false, 'This matter already has payments, so LANA left them as they are.', null],
    ['disabled', false, 'Payment schedules are turned off.', null],
  ])('%s (admin %s)', (outcome, admin, words, link) => {
    expect(P.generateOutcome({ outcome }, admin)).toEqual({ text: words, link });
  });
});

describe('milestones', () => {
  const steps = [step(), step({ record_id: 'p2', step_index: 1, step_name: 'Design', trigger: 'design_meeting', trigger_label: 'Design meeting' }),
    step({ record_id: 'p3', step_index: 2, step_name: 'Later', trigger: 'on_date', trigger_label: 'A set date' }),
    step({ record_id: 'p4', step_index: 3, step_name: 'Final', trigger: 'design_meeting', trigger_label: 'Design meeting' })];
  const milestones = { milestones: [{ trigger: 'engagement_signed', label: 'Engagement', occurred_on: '2026-11-20', marked_by: { id: 'u', name: 'Jordan Reese' }, marked_at: '2026-11-21T10:00:00Z' }] };
  test('one row per trigger in the steps (never a set date), done ones with who and Undo', () => {
    expect(P.milestoneRows(steps, milestones)).toEqual([
      { trigger: 'engagement_signed', label: 'Engagement', done: true, text: 'Done Nov 20, 2026 (marked by Jordan Reese)' },
      { trigger: 'design_meeting', label: 'Design meeting', done: false, text: 'Not done yet' }]);
  });
  test('what changed after marking one', () => {
    expect(P.recomputeText({ updated: [{}, {}], unchanged: 1, skipped: [] })).toBe('Updated 2 payment due dates.');
    expect(P.recomputeText({ updated: [{}], unchanged: 0, skipped: [] })).toBe('Updated 1 payment due date.');
    expect(P.recomputeText({ updated: [], unchanged: 3, skipped: [] })).toBe('No payment due dates changed.');
  });
});

describe('fees', () => {
  const fees = { engagement: { status: 'signed', signed_at: '2026-11-20T15:00:00Z', letter_ids: ['l-1'] },
    fee: { record_id: 'f1', version: 2, total_fee: 4500, co_counsel_fee: null, maintenance_fee: 300, initial_maintenance_year: 2027, plan_type: 'Revocable trust', updated_by: { id: 'u', name: 'Jordan Reese' }, updated_at: '2026-11-21T10:00:00Z' },
    payments: [step()], expected_open_total: 3000 };
  test('engagement status in words', () => {
    expect(P.engagementText(fees.engagement)).toBe('Signed Nov 20, 2026');
    expect(P.engagementText({ status: 'signed_uploaded' })).toBe('Signed copy uploaded, fees not confirmed yet');
    expect(P.engagementText({ status: 'draft' })).toBe('Draft letter');
    expect(P.engagementText({ status: 'none' })).toBe('No engagement letter');
    expect(P.engagementText(null)).toBe('No engagement letter');
  });
  test('fee fields in the firm currency, with who updated them and when; blanks left out', () => {
    expect(P.feeRows(fees.fee, money)).toEqual([
      { label: 'Total fee', value: '$4,500' }, { label: 'Maintenance fee per year', value: '$300' },
      { label: 'First maintenance year', value: '2027' }, { label: 'Plan type', value: 'Revocable trust' }]);
    expect(P.feeUpdatedText(fees.fee)).toBe('Updated by Jordan Reese on Nov 21, 2026');
    // A late-evening save reads as the viewer's local day (their zone), not the UTC day.
    const late = new Date(2026, 10, 27, 21, 38).toISOString();
    const savedLex = globalThis.Lex;
    globalThis.Lex = { Utils: { getOrganizationTimezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone } };
    try {
      expect(P.feeUpdatedText({ ...fees.fee, updated_at: late })).toBe('Updated by Jordan Reese on Nov 27, 2026');
    } finally {
      globalThis.Lex = savedLex;
    }
    expect(P.feeRows(null, money)).toEqual([]);
  });
  test('still to collect, or nothing when unknown (never $0 for unknown)', () => {
    expect(P.stillToCollect(3000, money)).toBe('Still to collect: $3,000');
    expect(P.stillToCollect(null, money)).toBe('');
    expect(P.stillToCollect(0, money)).toBe('Still to collect: $0');
  });
  test('one "Fees and payments" card when both would list payments', () => {
    expect(P.cardPlan({ schedule: { steps: [step()] }, fees })).toEqual({ merged: true, title: 'Fees and payments' });
    expect(P.cardPlan({ schedule: { steps: [] }, fees })).toEqual({ merged: false, title: '' });
    expect(P.cardPlan({ schedule: null, fees })).toEqual({ merged: false, title: '' });
  });
});

describe('amount labels from the server', () => {
  test('an amount shows; with none, the server\'s amount_label; "From the signed letter" only when both are missing', () => {
    expect(P.stepRow(step({ amount: 1500, amount_label: null, amount_rule: { kind: 'fixed', value: 1500 } }), money).amount).toBe('$1,500');
    expect(P.stepRow(step({ amount: null, amount_label: '40% of the total fee', amount_rule: { kind: 'percent', value: 40 } }), money).amount).toBe('40% of the total fee');
    expect(P.stepRow(step({ amount: null, amount_label: 'The rest of the fee', amount_rule: { kind: 'remainder' } }), money).amount).toBe('The rest of the fee');
    expect(P.stepRow(step({ amount: null }), money).amount).toBe('From the signed letter');
  });
});
