'use strict';

/**
 * The matter's payment schedule, milestones and fees (real component in
 * jsdom): steps in words, "Create payment steps" outcomes, Mark done and
 * Undo with what changed, the fees card, and one "Fees and payments" card
 * when both list payments. Hidden when the routes answer 404.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); };
const text = (node) => node.textContent.split(/\s+/).join(' ').trim();
const notFound = () => Promise.reject(Object.assign(new Error('nf'), { status: 404, code: 'NOT_FOUND', data: { error: { code: 'NOT_FOUND' } } }));

const steps = [
  { record_id: 'p1', step_index: 0, step_name: 'Deposit', trigger: 'engagement_signed', trigger_label: 'Engagement', amount: 1500, due_date: '2026-12-01', due_date_source: 'scheduled', estimated: false, status: 'paid', paid_date: '2026-11-20' },
  { record_id: 'p2', step_index: 1, step_name: 'Design payment', trigger: 'design_meeting', trigger_label: 'Design meeting', amount: null, due_date: null, due_date_source: 'none', due_date_basis_label: '7 days after the design meeting', estimated: false, status: 'due' }];
const schedule = { matter_id: 'M-1', product_key: 'revocable_trust', schedule: { id: 's1', version: 2, label: 'Revocable trust payments', product_key: 'revocable_trust' }, steps, milestones: [] };
const fees = { engagement: { status: 'signed', signed_at: '2026-11-20T15:00:00Z', letter_ids: ['l-1'] },
  fee: { record_id: 'f1', version: 1, total_fee: 4500, co_counsel_fee: null, maintenance_fee: null, initial_maintenance_year: null, plan_type: null, updated_by: { id: 'u', name: 'Jordan Reese' }, updated_at: '2026-11-21T10:00:00Z' },
  payments: steps, expected_open_total: 3000 };

async function mount(over = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(read('js/time-utils.js'));
  w.eval(read('js/shared/matter-payments.js'));
  w.eval(read('js/components/matter-payments-section.js'));
  const api = Object.assign({
    getPaymentSchedule: jest.fn(() => Promise.resolve({ data: schedule })),
    getMilestones: jest.fn(() => Promise.resolve({ data: { milestones: [] } })),
    getMatterFees: jest.fn(() => Promise.resolve({ data: fees })),
    generatePaymentSchedule: jest.fn(() => Promise.resolve({ data: { outcome: 'no_schedule' } })),
    markMilestone: jest.fn(() => Promise.resolve({ data: { milestone: {}, recompute: { updated: [{}, {}], unchanged: 0, skipped: [] } } })),
    undoMilestone: jest.fn(() => Promise.resolve({ data: {} })),
  }, over.api || {});
  const host = w.document.getElementById('host');
  await w.LanaMatterPaymentsSection.mount(host, { api, matterId: 'M-1', isAdmin: over.isAdmin === true });
  await settle();
  return { w, host, api };
}

test('both list payments: one "Fees and payments" card, steps listed once', async () => {
  const { host } = await mount();
  expect(host.hidden).toBe(false);
  expect(host.querySelectorAll('.mp-card').length).toBe(1);
  expect(text(host)).toContain('Fees and payments');
  expect(text(host)).toContain('Signed Nov 20, 2026');
  expect(host.querySelector('.mp-fees').textContent).toContain('Total fee$4,500');
  expect(text(host)).toContain('Updated by Jordan Reese on Nov 21, 2026');
  // Calm top: still to collect of the total, then the next unpaid step.
  expect(text(host.querySelector('.mp-collect-top'))).toBe('Still to collect $3,000 of $4,500');
  expect(host.querySelector('.mp-bar > span').getAttribute('style')).toBe('width:33%');
  expect(host.querySelector('.mp-next__line').textContent).toContain('Design payment');
  // The steps, fee details and milestones are folded.
  expect([...host.querySelectorAll('details')].map((d) => d.open)).toEqual([false, false, false]);
  expect(text(host.querySelector('[data-mp-fold="steps"] > summary'))).toBe('Payment steps 2 steps · 1 paid');
  expect(host.querySelectorAll('[data-mp-step]').length).toBe(2);
  const design = host.querySelector('[data-mp-step="p2"]');
  expect(text(design)).toContain('Design payment');
  expect(text(design)).toContain('From the signed letter');
  expect(text(design)).toContain('7 days after the design meeting');
  expect(text(host.querySelector('[data-mp-step="p1"]'))).toContain('Paid Nov 20, 2026');
});

test('Mark done sends the date and says what changed; Undo removes the mark', async () => {
  const { w, host, api } = await mount({ api: { getMilestones: jest.fn(() => Promise.resolve({ data: { milestones: [{ trigger: 'engagement_signed', label: 'Engagement', occurred_on: '2026-11-20', marked_by: null }] } })) } });
  const row = host.querySelector('[data-mp-milestone="design_meeting"]');
  row.querySelector('[data-mp-date]').value = '2026-11-25';
  row.querySelector('[data-mp-mark]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(api.markMilestone).toHaveBeenCalledWith('M-1', 'design_meeting', '2026-11-25');
  expect(text(host)).toContain('Updated 2 payment due dates.');
  host.querySelector('[data-mp-milestone="engagement_signed"] [data-mp-undo]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(api.undoMilestone).toHaveBeenCalledWith('M-1', 'engagement_signed');
});

test('no steps yet: "Create payment steps" and the outcome in words, with a handbook link for admins', async () => {
  const empty = Object.assign({}, schedule, { steps: [], schedule: null });
  const { w, host, api } = await mount({ isAdmin: true, api: { getPaymentSchedule: jest.fn(() => Promise.resolve({ data: empty })), getMatterFees: notFound } });
  expect(text(host)).toContain('Payment schedule');
  host.querySelector('[data-mp-generate]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(api.generatePaymentSchedule).toHaveBeenCalledWith('M-1');
  expect(text(host)).toContain('No payment schedule for this product yet. An admin can add one in the Firm Handbook.');
  expect(host.querySelector('[data-mp-handbook]')).not.toBeNull();
});

test('no schedule and no fees: hidden for non-admins, who could do nothing with it', async () => {
  const empty = Object.assign({}, schedule, { steps: [], schedule: null });
  const { host } = await mount({ isAdmin: false, api: { getPaymentSchedule: jest.fn(() => Promise.resolve({ data: empty })), getMatterFees: notFound } });
  expect(host.hidden).toBe(true);
});

test('still to collect is left out when the server does not know it', async () => {
  const { host } = await mount({ api: { getMatterFees: jest.fn(() => Promise.resolve({ data: Object.assign({}, fees, { expected_open_total: null }) })) } });
  expect(text(host)).not.toContain('Still to collect');
});

test('both routes 404 (feature off or a hidden matter): nothing shows', async () => {
  const { host } = await mount({ api: { getPaymentSchedule: notFound, getMilestones: notFound, getMatterFees: notFound } });
  expect(host.hidden).toBe(true);
  expect(host.innerHTML).toBe('');
});

test('the matter page mounts it beside the engagement letters', () => {
  const page = read('js/workspace-details.js');
  expect(page).toContain("'<div id=\"matterPaymentsHost\" class=\"mp-host\" hidden></div>'");
  expect(page).toContain('window.LanaMatterPaymentsSection.mount(');
  expect(read('workspace-details.html')).toContain('js/components/matter-payments-section.js');
});

test('payment schedules switched off: only the fees are asked for', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(read('js/time-utils.js'));
  w.eval(read('js/shared/matter-payments.js'));
  w.eval(read('js/components/matter-payments-section.js'));
  const api = { getPaymentSchedule: jest.fn(), getMilestones: jest.fn(), getMatterFees: jest.fn(() => Promise.resolve({ data: fees })) };
  await w.LanaMatterPaymentsSection.mount(w.document.getElementById('host'), { api, matterId: 'M-1', schedule: false });
  await settle();
  expect(api.getPaymentSchedule).not.toHaveBeenCalled();
  expect(api.getMilestones).not.toHaveBeenCalled();
  expect(text(w.document.getElementById('host'))).toContain('Fees');
});

test('shown by data: the fees show when the server returns a fee record or payments, never an empty card', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(read('js/time-utils.js'));
  w.eval(read('js/shared/matter-payments.js'));
  w.eval(read('js/components/matter-payments-section.js'));
  const host = w.document.getElementById('host');
  const api = { getMatterFees: jest.fn(() => Promise.resolve({ data: fees })) };
  await w.LanaMatterPaymentsSection.mount(host, { api, matterId: 'M-1' });
  await settle();
  expect(text(host)).toContain('Total fee');
  const empty = new JSDOM('<!doctype html><body><div id="host"></div></body>', { runScripts: 'outside-only' }).window;
  empty.eval(read('js/shared/matter-payments.js'));
  empty.eval(read('js/components/matter-payments-section.js'));
  const none = empty.document.getElementById('host');
  await empty.LanaMatterPaymentsSection.mount(none, { api: { getMatterFees: jest.fn(() => Promise.resolve({ data: { engagement: { status: 'none' }, fee: null, payments: [], expected_open_total: null } })) }, matterId: 'M-1' });
  await settle();
  expect(none.hidden).toBe(true);
  // The matter page passes no switch: data decides.
  const page = read('js/workspace-details.js');
  expect(page).not.toContain('feesSwitchOn');
  expect(page).not.toContain("isOn('payment_schedules')");
});
