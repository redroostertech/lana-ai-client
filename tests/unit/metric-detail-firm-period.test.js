'use strict';

/**
 * Runs the real Metric Detail page script. The page sends the plain firm days
 * from its link as they are (the backend bounds them in the firm's zone) and
 * names the period with the label the backend returns, never a window it
 * works out itself.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function node() {
  return { value: '', hidden: false, innerHTML: '', textContent: '', items: [], style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, setData() {}, setColumnFilterOptions() {},
    setCellRenderers(r) { this.renderers = r; }, querySelector: () => null, querySelectorAll: () => [] };
}

async function page(search, payload, apiExtra) {
  const source = fs.readFileSync(path.join(__dirname, '../../src/js/admin/metric-detail.js'), 'utf8');
  const dataState = fs.readFileSync(path.join(__dirname, '../../src/js/shared/data-state.js'), 'utf8');
  const nodes = {};
  const document = { addEventListener() {}, getElementById: id => (nodes[id] = nodes[id] || node()), createElement: () => node(),
    querySelectorApp: null,
    querySelector: (sel) => (sel === 'lex-app' ? app : null), querySelectorAll: () => [] };
  const api = Object.assign({ getMetricDetail: jest.fn().mockResolvedValue({ success: true, data: payload }) }, apiExtra || {});
  const app = { backHref: '' };
  const Lex = { Auth: { isAdmin: () => true }, Nav: { getParams: () => new URLSearchParams(search), go: jest.fn() } };
  const window = { location: { search }, Lex, customElements: null };
  const context = vm.createContext({ window, document, console: { log() {}, error() {}, warn() {} }, Intl, URLSearchParams,
    Promise, setTimeout, Lex, api });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../src/js/time-utils.js'), 'utf8'), context);
  vm.runInContext(dataState, context);
  for (const rel of ['js/dashboard/metric-goal-comparison.js', 'js/shared/metric-card-view.js', 'js/shared/mini-charts.js', 'js/shared/metric-detail-view.js', 'js/shared/lineage-view.js', 'js/shared/insights-breadcrumbs.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../src', rel), 'utf8'), context);
  }
  vm.runInContext(source, context);
  await new Promise(resolve => { setImmediate(resolve); });
  await new Promise(resolve => { setImmediate(resolve); });
  return { api, nodes, app, empty: window.DataState.EMPTY_VALUE };
}

const payload = { metric: { key: 'matters_opened', title: 'Matters opened' }, current: { value: 4 }, movement: null,
  snapshots: [], raw_data: { rows: [] },
  period: { startDate: '2026-10-01', endDate: '2026-10-31', timeZone: 'America/Los_Angeles', label: 'Oct 1, 2026 - Oct 31, 2026' } };

test('the page sends the link\'s plain firm days unchanged and shows the backend\'s period label', async () => {
  const p = await page('?metric_key=matters_opened&periodStart=2026-10-01&periodEnd=2026-10-31&compareBy=weekly', payload);
  expect(p.api.getMetricDetail).toHaveBeenCalledWith('matters_opened',
    { periodStart: '2026-10-01', periodEnd: '2026-10-31', compareBy: 'weekly' });
  expect(p.nodes.metricPeriod.textContent).toBe('Oct 1, 2026 - Oct 31, 2026');
});

test('no period from the backend and no picked dates hides the period line, never "For n/a"', async () => {
  const p = await page('?metric_key=matters_opened', { ...payload, period: null });
  expect(p.api.getMetricDetail).toHaveBeenCalledWith('matters_opened');
  expect(p.nodes.metricPeriodLine.hidden).toBe(true);
  expect(p.nodes.metricPeriod.textContent).not.toBe(p.empty);
});

test('no period label from the backend shows the picked dates', async () => {
  const p = await page('?metric_key=matters_opened&periodStart=2026-11-18&periodEnd=2026-11-24', { ...payload, period: null });
  expect(p.nodes.metricPeriodLine.hidden).toBe(false);
  expect(p.nodes.metricPeriod.textContent).toBe('Nov 18, 2026 - Nov 24, 2026');
});

test('a null value is the calm "No data for these dates": no n/a, no chip, no two bars', async () => {
  const p = await page('?metric_key=matters_opened&periodStart=2026-11-18&periodEnd=2026-11-24', { ...payload, period: null,
    current: { value: null, format: 'integer' }, movement: { prior_value: 8, percent_change: 50, direction: 'down' } });
  expect(p.nodes.metricSummaryValue.textContent).toBe('No data for these dates');
  expect(p.nodes.metricSummaryValue.className).toBe('metric-summary__value metric-summary__value--empty');
  expect(p.nodes.metricSummaryChange.hidden).toBe(true);
  expect(p.nodes.metricSummaryPrior.textContent).toBe('');
  expect(p.nodes.metricSummaryVisual.innerHTML).toBe('');
  expect(p.nodes.metricPeriod.textContent).toBe('Nov 18, 2026 - Nov 24, 2026');
});

test('one summary: the value in its format, the change both ways, and the prior period', async () => {
  const blank = await page('?metric_key=matters_opened', { ...payload, current: { value: null }, movement: null });
  expect(blank.nodes.metricSummaryValue.textContent).toBe('No data for these dates');
  expect(blank.nodes.metricSummaryChange.hidden).toBe(true);

  const zero = await page('?metric_key=matters_opened', { ...payload, current: { value: 0, format: 'integer' } });
  expect(zero.nodes.metricSummaryValue.textContent).toBe('0');
  expect(zero.nodes.metricSummaryValue.className).toBe('metric-summary__value');

  const down = await page('?metric_key=matters_opened', { ...payload, current: { value: 4, format: 'integer' },
    movement: { prior_value: 8, percent_change: 50, direction: 'down' } });
  expect(down.nodes.metricSummaryChange.textContent).toBe('Down 50%, -4');
  expect(down.nodes.metricSummaryPrior.textContent).toBe('vs 8 in the prior period');

  const days = await page('?metric_key=matters_opened', { ...payload, current: { value: 301.74, format: 'days' },
    comparison: { previous_value: 300.7, absolute_change: 1.04, percent_change: 0.35, direction: 'up',
      previous_period: { start: '2025-02-07T05:00:00.000Z', end: '2026-01-01T05:00:00.000Z' } } });
  expect(days.nodes.metricSummaryValue.textContent).toBe('301.7 days');
  expect(days.nodes.metricSummaryChange.textContent).toBe('Up 0.3%, +1.0 days');
  expect(days.nodes.metricSummaryPrior.textContent).toBe('vs 300.7 days in the prior period (Feb 7, 2025 - Dec 31, 2025)');
});

test('history shows only with two or more stored values', async () => {
  const none = await page('?metric_key=matters_opened', payload);
  expect(none.nodes.metricHistorySection.hidden).toBe(true);
  const two = await page('?metric_key=matters_opened', { ...payload,
    snapshots: [{ value_numeric: 3, period_start: '2026-08-01' }, { value_numeric: 5, period_start: '2026-09-01' }] });
  expect(two.nodes.metricHistorySection.hidden).toBe(false);
  expect(two.nodes.metricHistoryChart.innerHTML).toContain('mini-spark');
});

test('the records table hides ids and reads as words', async () => {
  const p = await page('?metric_key=matters_opened', { ...payload, raw_data: { rows: [
    { matter_key: 'm-1', matter_name: 'Estate', client_name: '', status: 'active', opened_at: '2026-08-03T16:43:22.716Z' }] } });
  const table = p.nodes.metricRawDataTable;
  expect(table.attrs.columns).toBe('matter_name,status,opened_at');
  expect(table.attrs.labels).toBe('Matter,Status,Opened');
  expect(table.renderers.opened_at('2026-08-03T16:43:22.716Z', {})).toContain('Aug 3, 2026');
  expect(table.renderers.status('', {})).toBe('<span class="metric-detail-muted">-</span>');
});

test('a blank snapshot value is the muted empty token', async () => {
  const p = await page('?metric_key=matters_opened', { ...payload,
    snapshots: [{ value_numeric: 3, period_start: '2026-08-01' }, { value_numeric: 5, period_start: '2026-09-01' }] });
  const value = p.nodes.metricSnapshotsTable.renderers.value;
  expect(value(0, {})).toBe('<span class="metric-detail-muted">' + p.empty + '</span>');
  expect(value(null, {})).toBe('<span class="metric-detail-muted">' + p.empty + '</span>');
  expect(value(9.4, {})).toBe('9.4');
});

describe('Data used', () => {
  const lineage = {
    sources: [{ entity: 'lead', label: 'Leads', records_total: 1204, records_in_period: 36,
      systems: [{ label: 'Leadly', records: 1180, last_synced_at: '2020-01-01T00:00:00Z' }], last_synced_at: '2020-01-01T00:00:00Z' }],
    fields: [{ entity: 'lead', field: 'created_at', label: 'Date created', role: 'date filter' }],
    filters: [{ label: 'Estate planning only', detail: 'Practice area is Estate Planning' }],
    formula: { kind: 'ratio', plain: 'Converted clients divided by potential new clients.', expression: 'count(a) / count(b)' },
    period_rule: 'Counts leads created between your dates.',
    inputs: [{ metric_key: 'legal_firm.s.converted', title: 'Converted clients', role: 'numerator' },
      { metric_key: 'legal_firm.s.pnc', title: 'Potential new clients', role: 'denominator' }],
    goal_source: { metric_key: 'legal_firm.s.target', set: false },
    caveats: ['Leads without a source are left out.'],
  };

  test('no lineage, no section', async () => {
    const p = await page('?metric_key=matters_opened', payload);
    expect(p.nodes.metricDataUsed.hidden).toBe(true);
  });

  test('the equation as pills, the four-step flow, source cards with a stale dot, details with icons, goal, caveats', async () => {
    const p = await page('?metric_key=matters_opened&periodStart=2026-10-01&periodEnd=2026-10-31', { ...payload, current: { value: 7.6, format: 'percentage' }, lineage });
    const html = p.nodes.metricDataUsed.innerHTML;
    const text = html.split('<').map((part) => part.slice(part.indexOf('>') + 1)).join(' ').split(/\s+/).join(' ');
    expect(p.nodes.metricDataUsed.hidden).toBe(false);
    expect(html).toContain('mabout__equation');
    expect(html).toContain('data-metric-record-link="admin/metric_detail.html?metric_key=legal_firm.s.pnc&amp;periodStart=2026-10-01&amp;periodEnd=2026-10-31"');
    // Inputs carry their current values (fetched once); the result closes the equation.
    expect(text).toMatch(/Converted clients \S+ ÷ Potential new clients \S+ = 7\.6%/);
    expect(html.split('class="mabout__step ').length - 1).toBe(4);
    expect(text).toContain('Estate planning only');
    expect(text).toContain('Counts leads created between your dates.');
    expect(text).toContain('1,204 leads');
    expect(text).toContain('36 in your dates');
    expect(html).toContain('mabout__dot--stale');
    expect(text).toContain('via Leadly');
    expect(text).toContain('Date created decides which dates count.');
    expect(html).toContain('admin/metric-catalog.html?editGoal=legal_firm.s.target');
    expect(html).toContain('mabout__caveat');
    expect(text).toContain('Leads without a source are left out.');
    expect(html).toContain('<details class="metric-data__technical">');
    expect(text).toContain('count(a) / count(b)');
  });

  test('the Data used sentence hides when How it is calculated already says it', async () => {
    const p = await page('?metric_key=matters_opened', { ...payload, metric: { ...payload.metric, calculation: 'Converted clients divided by potential new clients.' }, lineage });
    expect(p.nodes.metricDataUsed.innerHTML).not.toContain('mabout__formula');
  });
});

describe('breadcrumbs', () => {
  test('opened from a dashboard: All dashboards / the dashboard with the same dates / the metric; Back goes to the dashboard', async () => {
    const p = await page('?metric_key=matters_opened&periodStart=2026-10-01&periodEnd=2026-10-31&from=dashboard&dashboardId=d-1', payload,
      { getBIDashboard: jest.fn().mockResolvedValue({ data: { name: 'Owner Overview' } }) });
    await new Promise((r) => setImmediate(r));
    expect(p.nodes.metricDetailBreadcrumb.items).toEqual([
      { label: 'All dashboards', href: 'admin/dashboard-library.html' },
      { label: 'Owner Overview', href: 'admin/dashboard-detail.html?id=d-1&periodStart=2026-10-01&periodEnd=2026-10-31' },
      { label: 'Matters opened' },
    ]);
    expect(p.app.backHref).toBe('admin/dashboard-detail.html?id=d-1&periodStart=2026-10-01&periodEnd=2026-10-31');
  });

  test('a direct link: Insights / the metric', async () => {
    const p = await page('?metric_key=matters_opened', payload);
    expect(p.nodes.metricDetailBreadcrumb.items).toEqual([{ label: 'Insights', href: 'admin/analytics.html' }, { label: 'Matters opened' }]);
  });
});

test('the server count_scope sits once in a tooltip on the total, not repeated as text', async () => {
  const lineage = { sources: [{ entity: 'matter', label: 'Matters', records_total: 7723, records_in_period: null,
    count_scope: 'All records of this type the firm has, by system, not only the ones this number uses.',
    systems: [{ label: 'ActionStep', records: 7715, last_synced_at: '2020-08-10T00:00:00Z' }, { label: 'LANA', records: 8, last_synced_at: null }],
    last_synced_at: '2020-08-10T00:00:00Z' }], formula: { kind: 'count', plain: 'Counts open matters.' } };
  const p = await page('?metric_key=matters_opened', { ...payload, lineage });
  const html = p.nodes.metricDataUsed.innerHTML;
  expect(html).toContain('7,723 matters');
  expect(html).toContain('via ActionStep, 8 in LANA');
  expect(html.split('title="All records of this type the firm has').length - 1).toBe(1);
  expect(html).not.toContain('in your dates');
  expect(html).toContain('Count of');
});

test('the records table follows the server row_columns: columns, headers and labels', async () => {
  const p = await page('?metric_key=matters_opened', { ...payload,
    raw_data: { rows: [{ matter_ref: 'm-1', item_kind: 'invoice', expected_amount: '2750', product: 'x' }] },
    row_columns: [{ field: 'item_kind', header: 'Kind', labels: { invoice: 'Bill' } }, { field: 'expected_amount', header: 'Amount due', format: 'currency', align: 'right' }] });
  const table = p.nodes.metricRawDataTable;
  expect(table.attrs.columns).toBe('item_kind,expected_amount');
  expect(table.attrs.labels).toBe('Kind,Amount due');
  expect(table.renderers.item_kind('invoice', {})).toContain('Bill');
  expect(table.renderers.expected_amount('2750', {})).toBe('<span class="metric-detail-num">$2,750</span>');
});

describe('records the server could not read (raw_data.rows_status)', () => {
  test('available: false shows the calm note and hides the table, toolbar and help line', async () => {
    const p = await page('?metric_key=matters_opened', { ...payload,
      raw_data: { rows: [], rows_status: { available: false, reason: 'governed', message: 'These records are kept private by your firm settings.' } } });
    const note = p.nodes.metricRawDataUnavailable;
    expect(note.hidden).toBe(false);
    expect(note.innerHTML).toContain('Records not available for this card');
    expect(note.innerHTML).toContain('These records are kept private by your firm settings.');
    expect(p.nodes.metricRawDataTable.hidden).toBe(true);
    expect(p.nodes.metricRawDataToolbar.hidden).toBe(true);
    expect(p.nodes.metricRawDataHelp.hidden).toBe(true);
  });

  test('available: true with zero rows keeps the table (and its empty text)', async () => {
    const p = await page('?metric_key=matters_opened', { ...payload, raw_data: { rows: [], rows_status: { available: true } } });
    expect(p.nodes.metricRawDataUnavailable.hidden).toBe(true);
    expect(p.nodes.metricRawDataTable.hidden).toBe(false);
    expect(p.nodes.metricRawDataToolbar.hidden).toBe(false);
  });

  test('missing rows_status keeps today\'s table', async () => {
    const p = await page('?metric_key=matters_opened', { ...payload, raw_data: { rows: [] } });
    expect(p.nodes.metricRawDataUnavailable.hidden).toBe(true);
    expect(p.nodes.metricRawDataTable.hidden).toBe(false);
  });
});

describe('freshness on metric detail', () => {
  test('stale data (data.lineage.freshness) shows the server label as a badge by the period', async () => {
    const p = await page('?metric_key=matters_opened', { ...payload,
      lineage: { sources: [], formula: { kind: 'count', plain: 'x' }, freshness: { stale: true, label: 'Data from ActionStep API as of Aug 10, 2026' } } });
    expect(p.nodes.metricFreshness.hidden).toBe(false);
    expect(p.nodes.metricFreshness.innerHTML).toContain('Data from ActionStep API as of Aug 10, 2026');
  });
  test('freshness anywhere but data.lineage.freshness is not read', async () => {
    const stale = { stale: true, label: 'Old' };
    const p = await page('?metric_key=matters_opened', { ...payload, freshness: stale, current: { value: 4, freshness: stale } });
    expect(p.nodes.metricFreshness.hidden).toBe(true);
    expect(p.nodes.metricFreshness.innerHTML).toBe('');
  });
});

test('metric detail shows the hidden-comparison message in place of the change', async () => {
  const p = await page('?metric_key=matters_opened', { ...payload, current: { value: 4, format: 'integer' }, movement: null, comparison: null,
    comparison_hidden: { reason: 'insufficient_history', message: 'No comparison yet: there is not enough history.' } });
  expect(p.nodes.metricSummaryChange.hidden).toBe(true);
  expect(p.nodes.metricSummaryPrior.textContent).toBe('No comparison yet: there is not enough history.');
  expect(p.nodes.metricSummaryVisual.innerHTML).toBe('');
});

test('metric detail shows metadata.second_line as a muted line under the value', async () => {
  const p = await page('?metric_key=matters_opened', { ...payload, current: { value: 42, format: 'integer', metadata: { second_line: { label: 'Cohort rate', value: 31, format: 'percentage', numerator: 31, denominator: 100 } } } });
  expect(p.nodes.metricSummarySecondLine.hidden).toBe(false);
  expect(p.nodes.metricSummarySecondLine.textContent).toBe('Cohort rate 31%');
  const none = await page('?metric_key=matters_opened', payload);
  expect(none.nodes.metricSummarySecondLine.hidden).toBe(true);
});

describe('records table: notes, header and server order', () => {
  const rows = [{ record_id: 'r-1', row_date: '2026-11-20', row_reason: 'Won on Nov 20 with no amount.', client_name: 'Jordan Smith', amount: null,
    conflict: { fields: [{ standard_key: 'amount', lana_value: 4500, new_source_value: 3000 }] } }];
  test('the Notes column shows the reason, a conflict badge with both values, and the fixed mark', async () => {
    const p = await page('?metric_key=matters_opened', { ...payload, as_of: '2026-11-24', raw_data: { rows, rows_basis: { label: 'Deals won between Nov 1 and Nov 30, 2026' },
      conflicts: { count: 1, message: '1 record disagrees with what your CRM says now.' }, pinned_count: 1, corrected_count: 0 } });
    const table = p.nodes.metricRawDataTable;
    expect(table.attrs.columns).toBe('row_date,client_name,_notes');
    const notes = table.renderers._notes(null, rows[0]);
    expect(notes).toContain('Won on Nov 20 with no amount.');
    expect(notes).toContain('<span class="metric-record-badge metric-record-badge--conflict">Conflict</span>');
    expect(notes).toContain('Amount: LANA $4,500, source $3,000');
    expect(table.renderers._notes(null, { fixed_in_lana: { fields: ['amount'] } })).toContain('<span class="metric-record-badge metric-record-badge--fixed">Fixed in LANA</span>');
    expect(p.nodes.metricRawDataAsOf.textContent).toBe('As of Nov 24, 2026');
    expect(p.nodes.metricRawDataBasis.textContent).toBe('Deals won between Nov 1 and Nov 30, 2026');
    expect(p.nodes.metricRawDataConflicts.hidden).toBe(false);
    expect(p.nodes.metricRawDataConflicts.textContent).toBe('1 record disagrees with what your CRM says now. 1 shown first.');
  });
});

test('a conflict in the Notes cell names its source', async () => {
  const rows = [{ record_id: 'r-1', row_date: '2026-11-20', client_name: 'A', conflict: { source_name: 'ActionStep', fields: [{ standard_key: 'amount', lana_value: 4500, new_source_value: 3000 }] } }];
  const p = await page('?metric_key=matters_opened', { ...payload, raw_data: { rows } });
  expect(p.nodes.metricRawDataTable.renderers._notes(null, rows[0])).toContain('Amount: LANA $4,500, ActionStep $3,000');
});
