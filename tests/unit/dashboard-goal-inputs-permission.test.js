'use strict';

/**
 * Runs the real Dashboards page script. The goals card follows the backend's
 * goal permission (Lex.Auth.canEditMetricGoals, from GET metric-goals/permission):
 * only a system admin or org admin gets the goals card; for anyone else it is
 * not drawn, and a save attempt sends nothing.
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

test('the goals card draws only for a goal admin', () => {
  const html = page(true).exports.renderGoalInputs(resolved, {});
  expect(html).toContain('data-goal-save');
  expect(html).toContain('value="900000"');
  expect(page(false).exports.renderGoalInputs(resolved, {})).toBe('');
});

test('a save attempt without goal permission sends nothing', async () => {
  const p = page(false);
  await p.exports.saveGoalInputs(saveButtonIn([field('5', 'firm.revenue_goal', 'yearly')]));
  expect(p.api.upsertMetricGoal).not.toHaveBeenCalled();
});

// A field as renderGoalInputs draws it: data-goal-key and data-goal-period.
function field(value, key, period) {
  return { value, getAttribute: (name) => ({ 'data-goal-key': key, 'data-goal-period': period })[name] };
}

test('a goal admin save writes each goal to the goal store at the period its input declares', async () => {
  const p = page(true);
  await p.exports.saveGoalInputs(saveButtonIn([field('1250000', 'firm.revenue_goal', 'yearly'),
    field('12', 'firm.attorney_target', 'quarterly'), field('5', 'firm.other_goal', '')]));
  expect(p.api.upsertMetricGoal.mock.calls).toEqual([
    ['firm.revenue_goal', { target_value: 1250000, target_type: 'static', target_period: 'yearly' }],
    ['firm.attorney_target', { target_value: 12, target_type: 'static', target_period: 'quarterly' }],
    // An input that declares no period saves monthly.
    ['firm.other_goal', { target_value: 5, target_type: 'static', target_period: 'monthly' }],
  ]);
});

test('the goals card carries each input\'s declared period', () => {
  const html = page(true).exports.renderGoalInputs({ ...resolved, def: { ...resolved.def, options: { inputs: [
    { label: 'Revenue goal', goal_key: 'firm.revenue_goal', goal_period: 'yearly' }] } } }, {});
  expect(html).toContain('data-goal-key="firm.revenue_goal" data-goal-period="yearly"');
});
