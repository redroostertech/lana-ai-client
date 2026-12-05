// Secondary display checks only; the authenticated backend owns query authority.
(function (global) {
'use strict';
const PEOPLE = 'core.growth-intake-performance.lead_source_distribution';
const MONEY = 'core.funnel-analysis-attribution.top_performing_sources';
const DEFINITION = 'proven-person-acquisition-whole-window-v1';
const counts = ['eligible_record_count', 'person_membership_count', 'unresolved_record_count', 'unknown_clock_count',
  'unknown_channel_person_count', 'conflicting_person_count', 'won_count', 'covered_won_count',
  'unknown_amount_count', 'unknown_currency_count', 'unattributed_won_count', 'duplicate_identity_count'];
const escapeHtml = value => String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const count = value => Number.isSafeInteger(value) && value >= 0;
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const decimal = value => typeof value === 'string' && /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value);
function isAcquisitionSource(metric) {
  return [metric?.key, metric?.metric_key, metric?.calculation?.ref, metric?.calculation?.spec?.metricKey,
    metric?.calculation?.spec?.ref, metric?.calculation?.spec?.kind, metric?.metadata?.canonical_metric_key]
    .some(key => key === PEOPLE || key === MONEY);
}
function expectedRows(receipt, money) {
  const rows = [], keys = new Set();
  let people = 0, won = 0, covered = 0;
  for (const row of receipt.observations) {
    if (!row || typeof row.channel_key !== 'string' || !row.channel_key || keys.has(row.channel_key)
      || typeof row.label !== 'string' || !['known', 'unknown', 'conflicting'].includes(row.channel_kind)
      || !count(row.person_count) || !count(row.won_count) || !Array.isArray(row.currency_totals)
      || row.period_start !== receipt.interval.start || row.period_end_exclusive !== receipt.interval.end_exclusive) return null;
    keys.add(row.channel_key); people += row.person_count; won += row.won_count;
    if (row.channel_kind === 'known') {
      let key;
      try { key = JSON.parse(row.channel_key); } catch (_) { return null; }
      if (!Array.isArray(key) || key[0] !== 'acquisition' || key[1] !== receipt.organization_id || key[key.length - 1] !== row.label
        || !((key.length === 4 && key[2] === 'native') || (key.length === 6 && key[2] === 'source'))) return null;
    } else if (row.channel_key !== row.channel_kind + '_acquisition'
      || row.label !== (row.channel_kind === 'unknown' ? 'Unknown' : 'Conflicting source')) return null;
    const currencies = new Set();
    let coveredInRow = 0;
    for (const total of row.currency_totals) {
      if (!total || typeof total.currency !== 'string' || !/^[A-Z]{3}$/.test(total.currency)
        || currencies.has(total.currency) || !count(total.count) || !total.count || !decimal(total.amount)) return null;
      currencies.add(total.currency); covered += total.count; coveredInRow += total.count;
      if (money) rows.push({ key: row.channel_key, label: row.label, channel_kind: row.channel_kind,
        currency: total.currency, count: total.count, value: total.amount });
    }
    if (coveredInRow > row.won_count) return null;
    if (!money && row.person_count) rows.push({ key: row.channel_key, label: row.label, channel_kind: row.channel_kind,
      currency: null, count: row.person_count, value: row.person_count });
  }
  const c = receipt.coverage;
  return people === c.person_membership_count && won === c.won_count && covered === c.covered_won_count ? rows : null;
}
function matches(rows, expected, status) {
  if (status === 'missing') return rows === null && expected.length === 0;
  if (!Array.isArray(rows) || rows.length !== expected.length) return false;
  const issued = new Map(expected.map(row => [JSON.stringify([row.key, row.currency]), row]));
  for (const row of rows) {
    if (!row) return false;
    const id = JSON.stringify([row.key, row.currency]), original = issued.get(id);
    if (!original || Object.keys(original).some(key => row[key] !== original[key])) return false;
    issued.delete(id);
  }
  return issued.size === 0;
}
function acquisitionSourcePresentation(metric) {
  if (!isAcquisitionSource(metric)) return null;
  const unavailable = { status: 'unverified', receipt: null };
  const metadata = metric.metadata, receipt = metadata?.observation_receipt, key = metadata?.canonical_metric_key;
  if (![PEOPLE, MONEY].includes(key) || metadata?.definition_version !== DEFINITION || metadata.provenance !== 'calculated'
    || [metric.key, metric.metric_key, metric.calculation?.ref].some(identity => [PEOPLE, MONEY].includes(identity) && identity !== key)
    || metric.error || metric.override || metric.manual_override || metadata.override || metadata.manual_override
    || receipt?.version !== 'acquisition-source-observation-v1' || receipt.organization_id !== metadata.organization_id
    || typeof receipt.organization_id !== 'string' || !receipt.organization_id || !instant(receipt.as_of)
    || !instant(receipt.window?.start) || !instant(receipt.window?.end_exclusive)
    || !instant(receipt.interval?.start) || !instant(receipt.interval?.end_exclusive)
    || receipt.window.start >= receipt.window.end_exclusive || receipt.interval.start !== receipt.window.start
    || receipt.interval.start >= receipt.interval.end_exclusive
    || receipt.interval.end_exclusive !== (receipt.as_of < receipt.window.end_exclusive ? receipt.as_of : receipt.window.end_exclusive)
    || typeof receipt.timezone !== 'string' || !receipt.timezone || receipt.aggregation !== 'whole_window' || receipt.frequency !== null
    || !['complete', 'partial', 'missing'].includes(receipt.status) || metric.status !== receipt.status
    || metric.unit !== (key === MONEY ? 'currency' : 'people') || metric.format !== 'distribution' || metric.currency !== null
    || metric.aggregation !== 'report_window' || !receipt.coverage || !counts.every(field => count(receipt.coverage[field]))
    || !Array.isArray(receipt.observations)) return unavailable;
  const c = receipt.coverage;
  const partial = ['unresolved_record_count', 'unknown_clock_count', 'unknown_channel_person_count', 'conflicting_person_count',
    'unknown_amount_count', 'unknown_currency_count', 'unattributed_won_count', 'duplicate_identity_count'].some(field => c[field] > 0);
  if (receipt.status !== (!c.eligible_record_count ? 'missing' : partial ? 'partial' : 'complete')
    || counts.some(field => c[field] > c.eligible_record_count) || c.covered_won_count > c.won_count) return unavailable;
  const expected = expectedRows(receipt, key === MONEY);
  const fields = ['current', 'value'].filter(field => Object.prototype.hasOwnProperty.call(metric, field));
  if (!expected || !fields.length || fields.some(field => !matches(metric[field], expected, receipt.status))) return unavailable;
  return { status: receipt.status, receipt, rows: metric[fields[0]], money: key === MONEY };
}
function origin(key) {
  try {
    const value = JSON.parse(key);
    if (value[0] === 'acquisition' && value[2] === 'native') return 'Native';
    if (value[0] === 'acquisition' && value[2] === 'source') return String(value[4]) + ' / ' + String(value[3]);
  } catch (_) { /* Unknown and conflicting buckets have no source namespace. */ }
  return 'Not attributed';
}
// LANA's date formats (LanaTime). The period's days are in the receipt's zone and its end is
// exclusive, so the last day shown is the one before it. Raw values if LanaTime is not loaded.
function periodText(span, timeZone) {
  const time = global.LanaTime;
  const lastMs = Date.parse(span.end_exclusive) - 1;
  if (!time || !isFinite(lastMs)) return span.start + ' to ' + span.end_exclusive + ' (exclusive)';
  return time.formatDayRange(span.start, new Date(lastMs).toISOString(), { timeZone })
    || span.start + ' to ' + span.end_exclusive + ' (exclusive)';
}
function momentText(value) {
  const time = global.LanaTime;
  return (time && time.formatMoment(value)) || String(value);
}
function renderAcquisitionSource(presentation) {
  if (!presentation?.receipt) return '<p class="muted">Acquisition-source evidence unavailable. No verified value displayed.</p>';
  const { receipt, rows, status, money } = presentation;
  const coverage = status === 'partial' ? 'Partial coverage: unknown and conflicting attribution are shown separately.'
    : status === 'missing' ? 'No usable evidence for this period; missing is not zero.' : 'Complete coverage of admitted records.';
  const table = rows?.length ? '<div class="overflow-x-auto"><table class="w-full text-sm text-left"><thead><tr><th>Acquisition channel</th>'
    + '<th>Source system / integration</th><th>' + (money ? 'Currency</th><th>Won opportunity value</th><th>Covered won opportunities' : 'People')
    + '</th></tr></thead><tbody>' + rows.map(row => '<tr>' + [row.label, origin(row.key),
      ...(money ? [row.currency, row.value, row.count] : [row.value])].map(value => '<td>' + escapeHtml(value) + '</td>').join('') + '</tr>').join('')
    + '</tbody></table></div>' : '<p>No covered ' + (money ? 'won amounts' : 'people') + ' to display.</p>';
  return '<section class="acquisition-source"><p>Current acquisition attribution applied to creation cohorts; not historical attribution or marketing ROI.</p>'
    + '<p>Reporting period: ' + escapeHtml(periodText(receipt.window, receipt.timezone))
    + '. Observed as of ' + escapeHtml(momentText(receipt.as_of)) + '.</p><p>'
    + coverage + '</p>' + table + '<p>Proven people: ' + receipt.coverage.person_membership_count + '. Unresolved records: '
    + receipt.coverage.unresolved_record_count + '. Unknown-channel people: ' + receipt.coverage.unknown_channel_person_count
    + '. Conflicting-source people: ' + receipt.coverage.conflicting_person_count + '. Unknown record dates: '
    + receipt.coverage.unknown_clock_count + '. Ambiguous identities: ' + receipt.coverage.duplicate_identity_count + '.</p>'
    + (money ? '<p>Won opportunities with unknown amount: ' + receipt.coverage.unknown_amount_count
      + '. Unknown currency: ' + receipt.coverage.unknown_currency_count + '. Covered won opportunities: '
      + receipt.coverage.covered_won_count + '.</p>' : '')
    + (money ? '<p>Signed won amounts, including negatives. Currencies remain separate; no combined total or conversion.</p>' : '') + '</section>';
}
function renderCard(metric) {
  const presentation = acquisitionSourcePresentation(metric);
  if (!presentation) return null;
  return '<lex-card heading="' + escapeHtml(metric.name || metric.title || 'Acquisition sources') + '">'
    + renderAcquisitionSource(presentation) + (presentation.receipt && metric.hasDrilldown && metric.drilldown?.enabled
      ? '<button type="button" data-acquisition-details="' + escapeHtml(metric.key || metric.metric_key) + '">Details</button>' : '') + '</lex-card>';
}
function bindDetails(container, open) {
  container.querySelectorAll('[data-acquisition-details]').forEach(button => button.addEventListener('click', () => open(button.dataset.acquisitionDetails)));
}
function renderDrilldownSummary(data, context = {}) {
  const key = data?.metadata?.canonical_metric_key;
  if (![PEOPLE, MONEY].includes(key)) return null;
  const summary = data.summary, receipt = summary?.observation_receipt;
  const unavailable = () => renderAcquisitionSource(null);
  const sameInstant = (left, right) => Number.isFinite(Date.parse(left)) && Date.parse(left) === Date.parse(right);
  const currencyCode = value => typeof value === 'string' && value.length === 3
    && [...value].every(letter => letter.charCodeAt(0) >= 65 && letter.charCodeAt(0) <= 90);
  // Display guards only. Never derive a headline from the filtered page or
  // turn a detail response into a fabricated calculation receipt.
  if (receipt?.version !== 'acquisition-source-observation-v1' || receipt.aggregation !== 'whole_window'
    || (context.organizationId && context.organizationId !== receipt.organization_id)
    || (context.periodStart && !sameInstant(context.periodStart, receipt.window?.start))
    || (context.periodEnd && !sameInstant(context.periodEnd, receipt.window?.end_exclusive))
    || !['complete', 'partial', 'missing'].includes(summary.coverage_status)
    || summary.coverage_status !== receipt.status || data.status !== receipt.status
    || summary.period_start !== receipt.window?.start || summary.period_end_exclusive !== receipt.window?.end_exclusive
    || summary.observed_end_exclusive !== receipt.interval?.end_exclusive || summary.as_of !== receipt.as_of
    || summary.timezone !== receipt.timezone || !instant(summary.as_of)
    || !summary.coverage || !counts.every(field => count(summary.coverage[field]))
    || JSON.stringify(summary.coverage) !== JSON.stringify(receipt.coverage)
    || !Array.isArray(summary.currency_totals) || JSON.stringify(summary.currency_totals) !== JSON.stringify(receipt.currency_totals)
    || summary.currency_totals.some(total => !total || !currencyCode(total.currency) || !decimal(total.amount) || !count(total.count))
    || !Array.isArray(receipt.observations) || receipt.observations.some(row => !row || typeof row !== 'object')) return unavailable();
  const filters = summary.applied_filters || {}, channel = filters.channel_key == null ? null
    : receipt.observations.find(row => row.channel_key === filters.channel_key);
  if ((filters.channel_key != null && !channel) || (filters.currency != null && !currencyCode(filters.currency))) return unavailable();
  const labels = ['Eligible records', 'Proven people', 'Unresolved records', 'Unknown record dates', 'Unknown-channel people',
    'Conflicting-source people', 'Won opportunities', 'Covered won opportunities', 'Unknown amount', 'Unknown currency',
    'Unattributed won opportunities', 'Ambiguous identities'];
  const totals = key === MONEY ? summary.currency_totals.map(total => '<p>' + escapeHtml(total.currency) + ': '
    + escapeHtml(total.amount) + ' (' + total.count + ' covered won opportunities)</p>').join('') : '';
  return '<lex-card heading="Whole-report totals"><p>Coverage: ' + escapeHtml(summary.coverage_status)
    + '. These totals cover the whole reporting window, not the selected page or filters.</p>'
    + (summary.coverage_status === 'missing' ? '<p>Missing evidence is not zero.</p>' : '') + totals
    + '<p>' + counts.map((field, index) => labels[index] + ': ' + summary.coverage[field]).join('. ') + '.</p>'
    + '<p>Reporting period: ' + escapeHtml(summary.period_start) + ' to ' + escapeHtml(summary.period_end_exclusive)
    + ' (exclusive). Observed through ' + escapeHtml(summary.observed_end_exclusive) + '; as of ' + escapeHtml(summary.as_of)
    + ' (' + escapeHtml(summary.timezone) + ').</p><p>Selected channel: ' + escapeHtml(channel ? channel.label : 'All')
    + (channel ? ' (' + escapeHtml(origin(channel.channel_key)) + ')' : '') + '. Selected currency: ' + escapeHtml(filters.currency || 'All') + '.</p>'
    + (key === MONEY ? '<p>Signed won amounts, including negatives. Currencies remain separate; no combined total or conversion.</p>' : '') + '</lex-card>'
    + (key === PEOPLE && summary.source_quality_report
      ? renderSourceQualityReport(JSON.stringify(summary.source_quality_report.current?.acquisition_receipt) === JSON.stringify(receipt)
        ? summary.source_quality_report : null) : '');
}
function sourceQualityPresentation(report) {
  const validScore = row => row === null || (row && typeof row === 'object'
    && ['acquired_person_count', 'covered_score_person_count', 'unscored_person_count', 'invalid_score_person_count',
      'conflicting_score_person_count', 'unknown_score_clock_person_count'].every(key => Number.isSafeInteger(row[key]) && row[key] >= 0)
    && (row.covered_score_person_count === 0 ? row.score_mean === null
      : Number.isFinite(row.score_mean) && row.score_mean >= 0 && row.score_mean <= 100));
  const validReceipt = receipt => receipt && receipt.version === 'source-quality-observation-v1'
    && ['complete', 'partial', 'missing'].includes(receipt.status) && Array.isArray(receipt.observations)
    && typeof receipt.organization_id === 'string' && typeof receipt.timezone === 'string'
    && [receipt.as_of, receipt.window?.start, receipt.window?.end_exclusive, receipt.interval?.end_exclusive]
      .every(value => Number.isFinite(Date.parse(value)));
  if (report?.version !== 'source-quality-report-v1' || !validReceipt(report.current)
    || !['none', 'previous_period', 'previous_calendar'].includes(report.comparison_mode)
    || (report.comparison_mode === 'none' ? report.prior !== null : !validReceipt(report.prior))
    || !Array.isArray(report.rows)) { return null; }
  if (report.prior && ['organization_id', 'as_of', 'timezone', 'declaration_digest'].some(key =>
    report.current[key] !== report.prior[key])) { return null; }
  const current = new Map(report.current.observations.map(row => [row?.channel_key, row]));
  const prior = new Map((report.prior?.observations || []).map(row => [row?.channel_key, row]));
  if (new Set(report.rows.map(row => row?.channel_key)).size !== report.rows.length
    || report.rows.length !== new Set([...current.keys(), ...prior.keys()]).size) { return null; }
  for (const row of report.rows) {
    if (!row || typeof row.channel_key !== 'string' || typeof row.label !== 'string'
      || !validScore(row.current) || !validScore(row.prior)
      || JSON.stringify(row.current) !== JSON.stringify(current.get(row.channel_key) || null)
      || JSON.stringify(row.prior) !== JSON.stringify(prior.get(row.channel_key) || null)
      || ['person_change_percent', 'quality_change_points'].some(key => row[key] !== null && !Number.isFinite(row[key]))) { return null; }
  }
  return { report, chartData: report.rows.filter(row => row.current?.covered_score_person_count > 0).map(row => ({
    source_name: row.label + ' (' + row.channel_key + ')', avg_quality_score: row.current.score_mean,
    covered_score_person_count: row.current.covered_score_person_count })) };
}
function renderSourceQualityReport(report) {
  const presentation = sourceQualityPresentation(report);
  if (!presentation) { return '<p class="muted">Source quality evidence unavailable.</p>'; }
  const text = value => value === null || value === undefined ? 'Unavailable' : escapeHtml(String(value));
  const score = (row, field) => text(row ? row[field] : null);
  const exclusions = row => row ? ['unscored_person_count', 'invalid_score_person_count', 'conflicting_score_person_count',
    'unknown_score_clock_person_count'].map(key => row[key]).join(' / ') : 'Unavailable';
  const rows = report.rows.map(row => '<tr><td>' + escapeHtml(row.label) + ' (' + escapeHtml(row.channel_key) + ')</td>'
    + '<td>' + score(row.current, 'acquired_person_count') + '</td><td>' + score(row.current, 'covered_score_person_count')
    + '</td><td>' + score(row.current, 'score_mean') + '</td><td>' + exclusions(row.current)
    + '</td><td>' + score(row.prior, 'acquired_person_count') + '</td><td>' + score(row.prior, 'covered_score_person_count')
    + '</td><td>' + score(row.prior, 'score_mean') + '</td><td>' + text(row.person_change_percent)
    + '</td><td>' + text(row.quality_change_points) + '</td></tr>').join('');
  return '<section><h4>Proven-person source quality</h4><p>Coverage: ' + escapeHtml(report.current.status)
    + '. Acquired people and people with covered scores are separate denominators. Means cover only scored people; zero scores are retained.</p>'
    + '<p>Current: ' + escapeHtml(periodText(report.current.window, report.current.timezone))
    + '. Observed through ' + escapeHtml(momentText(report.current.interval.end_exclusive))
    + '; as of ' + escapeHtml(momentText(report.current.as_of)) + '.</p>'
    + (report.prior ? '<p>Prior: ' + escapeHtml(periodText(report.prior.window, report.prior.timezone || report.current.timezone))
      + '; coverage: ' + escapeHtml(report.prior.status) + '; comparison: ' + escapeHtml(report.comparison_mode) + '.</p>'
      : '<p>Prior comparison disabled.</p>')
    + '<p>Booking-axis unavailable. Booking, attendance and response-time evidence is not admitted. Quality is not conversion.</p>'
    + '<div class="overflow-x-auto"><table class="w-full text-sm text-left"><thead><tr><th>Acquisition channel</th><th>Acquired people</th>'
    + '<th>Scored people</th><th>Mean score / 100</th><th>Unscored / invalid / conflicting / unknown clock</th>'
    + '<th>Prior acquired</th><th>Prior scored</th><th>Prior mean / 100</th><th>Acquired-person change (%)</th><th>Quality change (points)</th>'
    + '</tr></thead><tbody>' + rows + '</tbody></table></div>'
    + '<p>Unavailable growth is not zero. Full report totals and comparison are not recomputed from a filtered page.</p></section>';
}
function visualization(viz, data, renderSibling, open) {
  if (viz.dataSource === 'governed_source_quality_v1') {
    const container = document.createElement('div'); container.innerHTML = renderSourceQualityReport(viz.source_quality_report);
    const presentation = sourceQualityPresentation(viz.source_quality_report);
    if (presentation && viz.id === 'source_performance' && presentation.chartData.length) {
      const chart = renderSibling({ ...viz, dataSource: undefined, type: 'grouped_bar_chart', data: presentation.chartData,
        metrics: [], series: [{ type: 'bar', field: 'avg_quality_score', label: 'Covered person quality score', color: '#3b82f6' }] });
      if (chart) { container.appendChild(chart); }
    }
    return container;
  }
  const resolve = ref => typeof ref === 'string' ? (data.metrics || []).find(metric => metric.key === ref) : ref;
  const metrics = (viz.metrics || []).map(resolve).filter(Boolean);
  if (!metrics.some(isAcquisitionSource)) return null;
  const container = document.createElement('div'); container.innerHTML = metrics.filter(isAcquisitionSource).map(renderCard).join('');
  bindDetails(container, open);
  const siblings = (viz.metrics || []).filter(ref => !isAcquisitionSource(resolve(ref)));
  if (siblings.length) { const rendered = renderSibling({ ...viz, metrics: siblings }); if (rendered) container.appendChild(rendered); }
  return container;
}
const api = { PEOPLE, MONEY, isAcquisitionSource, acquisitionSourcePresentation, renderAcquisitionSource, renderDrilldownSummary, renderCard, bindDetails, visualization,
  sourceQualityPresentation, renderSourceQualityReport };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (global) global.AcquisitionSourcePresentation = api;
})(typeof window !== 'undefined' ? window : globalThis);
