'use strict';

// A breakdown card on a report (matters by status, lead sources). Lead sources send
// { label, count, value: percent }; other breakdowns send { label, value: count }.
// Both draw real bars, and only a lead-source breakdown talks about leads.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { withReportSharedScripts } = require('./helpers/report-shared-scripts');

function load() {
  let source = fs.readFileSync(path.join(__dirname, '../../src/js/admin/report.js'), 'utf8');
  const end = source.lastIndexOf('  init();');
  source = source.slice(0, end) + '  window.testExports = { distributionRows, createDistributionMetricCard };'
    + source.slice(end + '  init();'.length);
  const window = withReportSharedScripts({ addEventListener() {} });
  window.ChartPoints = require('../../src/js/shared/chart-points.js');
  window.Lex = { Modal: { alert() {} }, Utils: { getFirmTimezone: () => 'America/New_York', getOrganizationTimezone: () => 'America/New_York' } };
  const node = () => ({ value: '', style: {}, classList: { add() {}, remove() {} }, querySelectorAll: () => [] });
  const document = { addEventListener() {}, getElementById: node, createElement: node, querySelector: () => null, querySelectorAll: () => [] };
  vm.runInNewContext(source, { window, document, console: { log() {}, error() {}, warn() {} }, Intl, URLSearchParams,
    setTimeout() {}, clearTimeout() {}, ReportsList: window.ReportsList, Lex: window.Lex, api: { get() {}, post() {}, user: {} } });
  return window.testExports;
}

const matters = { key: 'matters_by_status', name: 'Matters by Status', current: [{ label: 'active', value: 30, total: '40', count: 0 }, { label: 'inactive', value: 10, total: '40', count: 0 }] };
const leads = { key: 'lead_sources', name: 'Lead Sources', current: [{ label: 'Web', count: 6, value: 75 }, { label: 'Referral', count: 2, value: 25 }] };

test('value-only rows are counts, with shares worked out from the total', () => {
  expect(load().distributionRows(matters).map((r) => [r.label, r.count, r.pct])).toEqual([['active', 30, 75], ['inactive', 10, 25]]);
});

test('rows with a count keep the server percent', () => {
  expect(load().distributionRows(leads).map((r) => [r.count, r.pct])).toEqual([[6, 75], [2, 25]]);
});

test('only a lead-source card says leads', () => {
  const t = load();
  const matterCard = t.createDistributionMetricCard(matters);
  expect(matterCard).not.toMatch(/leads/i);
  expect(matterCard).toContain('>40<');
  const leadCard = t.createDistributionMetricCard(leads);
  expect(leadCard).toContain('Total Leads');
  expect(leadCard).toContain('Click any bar to see actual leads');
});
