'use strict';

/**
 * Runs the real Dashboards page script. The goals card follows the backend's
 * goal permission (Lex.Auth.canEditMetricGoals, from GET metric-goals/permission):
 * a system admin or org admin gets editable boxes and Save; anyone else sees
 * the goals read-only, with no Save, and a save attempt sends nothing.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { withDashboardScripts } = require('./helpers/dashboard-shared-scripts');

function page(canEdit) {
  let source = fs.readFileSync(path.join(__dirname, '../../src/js/admin/dashboard-detail.js'), 'utf8');
  const end = source.lastIndexOf('  init();');
  source = source.slice(0, end) + '  window.testExports = { renderGoalInputs, saveGoalInputs };' + source.slice(end + '  init();'.length);
  const node = () => ({ value: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {},
    setAttribute() {}, querySelector: () => null, querySelectorAll: () => [] });
  const document = { addEventListener() {}, getElementById: () => node(), createElement: () => node(), querySelector: () => null, querySelectorAll: () => [] };
  const api = { upsertMetricGoal: jest.fn().mockResolvedValue({}),
    getDashboardMetricCards: jest.fn().mockResolvedValue({ data: [], summary: null }),
    getBIDashboards: jest.fn().mockResolvedValue({ data: [] }), listBIDashboards: jest.fn().mockResolvedValue({ data: [] }),
    ensureFirmTimezone: jest.fn(async () => {}) };
  const window = withDashboardScripts({ location: { search: '' }, setInterval() {} });
  const Lex = { Auth: { canEditMetricGoals: () => canEdit }, Toast: { success: jest.fn(), error: jest.fn() },
    Utils: { getFirmTimezone: () => 'America/New_York' }, Nav: { getParams: () => new URLSearchParams('') } };
  window.Lex = Lex;
  window.DataState = window.DataState || { render: () => '' };
  vm.runInNewContext(source, { window, document, console: { log() {}, error() {}, warn() {} }, Intl, URLSearchParams,
    setTimeout: jest.fn(), clearTimeout: jest.fn(), Lex, api, DashboardTiles: { cardRequestKeys: () => null } });
  return { exports: window.testExports, api };
}

const resolved = {
  def: { id: 'goals', visual: 'goal_inputs', title: 'Owner goals', options: { inputs: [
    { label: 'Revenue goal', goal_key: 'firm.revenue_goal', value_field: 'metadata.revenue_goal' }] } },
  metrics: [{ key: 'firm.tracker', metric: { metric_key: 'firm.tracker', value: 1, metadata: { revenue_goal: 900000 } } }],
};

function saveButtonIn(cardFields) {
  const card = { querySelectorAll: () => cardFields };
  return { closest: () => card, setAttribute: jest.fn(), removeAttribute: jest.fn() };
}

test('a goal admin gets editable goals and a Save button', () => {
  const html = page(true).exports.renderGoalInputs(resolved, {});
  expect(html).toContain('data-goal-save');
  expect(html).not.toMatch(/data-goal-key="firm.revenue_goal"[^>]*readonly/);
  expect(html).toContain('value="900000"');
});

test('anyone else sees the goals read-only, with no Save button', () => {
  const html = page(false).exports.renderGoalInputs(resolved, {});
  expect(html).not.toContain('data-goal-save');
  expect(html).toMatch(/data-goal-key="firm.revenue_goal"[^>]*readonly/);
  expect(html).toContain('Only a system admin or org admin can change these goals.');
  expect(html).toContain('value="900000"');
});

test('a save attempt without goal permission sends nothing', async () => {
  const p = page(false);
  await p.exports.saveGoalInputs(saveButtonIn([{ value: '5', getAttribute: () => 'firm.revenue_goal' }]));
  expect(p.api.upsertMetricGoal).not.toHaveBeenCalled();
});

test('a goal admin save writes each goal to the goal store as a monthly static goal', async () => {
  const p = page(true);
  await p.exports.saveGoalInputs(saveButtonIn([{ value: '5', getAttribute: () => 'firm.revenue_goal' }]));
  expect(p.api.upsertMetricGoal).toHaveBeenCalledWith('firm.revenue_goal', { target_value: 5, target_type: 'static', target_period: 'monthly' });
});
