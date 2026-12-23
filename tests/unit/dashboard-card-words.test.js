'use strict';

// Words LANA writes on dashboard cards: pair ratios say what they divide by (and
// how many have no outcome yet), and stage cards say how many matters have a stage.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { withReportSharedScripts } = require('./helpers/report-shared-scripts');
const { withDashboardScripts } = require('./helpers/dashboard-shared-scripts');

function page() {
  let source = fs.readFileSync(path.join(__dirname, '../../src/js/admin/dashboard-detail.js'), 'utf8');
  const end = source.lastIndexOf('  init();');
  source = source.slice(0, end) + '  window.testExports = { ratioText, stageCoverageText };' + source.slice(end + '  init();'.length);
  const window = withDashboardScripts(withReportSharedScripts({ addEventListener() {} }));
  vm.runInNewContext(source, { window, document: { addEventListener() {}, getElementById: () => null }, console,
    Intl, URLSearchParams, setTimeout: jest.fn(), clearTimeout: jest.fn(), LanaTime: { nowMs: () => 0 } });
  return window.testExports;
}

const count = (value, metadata) => ({ value, format: 'number', metadata: metadata || {} });

test('two counts read "8 of 15 showed (53%)"', () => {
  expect(page().ratioText(count(15), count(8), 53.3, 'showed')).toBe('8 of 15 showed (53%)');
});

test('booked meetings with no outcome yet are named', () => {
  expect(page().ratioText(count(15, { no_outcome_count: 3 }), count(8), 53.3, 'showed'))
    .toBe('8 of 15 showed (53%). 3 have no outcome yet');
  expect(page().ratioText(count(15, { no_outcome_count: 1 }), count(8), 53.3, 'showed')).toMatch(/1 has no outcome yet$/);
  expect(page().ratioText(count(15, { no_outcome_count: 0 }), count(8), 53.3, 'showed')).toBe('8 of 15 showed (53%)');
});

test('money keeps the percent wording', () => {
  expect(page().ratioText({ value: 1000, format: 'currency' }, { value: 305, format: 'currency' }, 30.5, 'per new client'))
    .toBe('31% per new client');
});

test('stage cards say how many matters have a stage', () => {
  const t = page();
  expect(t.stageCoverageText([{ metadata: { stage_coverage: { with_stage: 12, total: 71 } } }])).toBe('12 of 71 matters have a stage.');
  expect(t.stageCoverageText([{ metadata: { stage_coverage: { with_stage: 0, total: 1 } } }])).toBe('0 of 1 matter has a stage.');
  expect(t.stageCoverageText([{ metadata: {} }])).toBe('');
});
