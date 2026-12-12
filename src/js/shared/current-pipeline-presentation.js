// src/js/shared/current-pipeline-presentation.js
// Thin exact-decimal presentation; authenticated server contracts own authority.
(function (global) {
'use strict';
function escapeHtml(value) {
  return String(value).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
    .split('"').join('&quot;').split("'").join('&#39;');
}
const KEY = 'core.funnel-analysis-attribution.current_pipeline_value';
function isCurrentPipeline(metric) {
  return [metric?.key, metric?.metric_key, metric?.calculation?.ref, metric?.calculation?.spec?.metricKey,
    metric?.calculation?.spec?.ref, metric?.calculation?.spec?.kind, metric?.metadata?.canonical_metric_key].includes(KEY);
}
function currentPipelinePresentation(metric) {
  if (!isCurrentPipeline(metric)) return null;
  const unavailable = { status: 'unverified', receipt: null };
  // Core checked this result against its governed contract and says so in
  // presentation_status (LANA-AI governed-presentation.model.js); the browser only renders.
  const receipt = metric.metadata?.observation_receipt;
  const rows = Object.prototype.hasOwnProperty.call(metric, 'current') ? metric.current : metric.value;
  if (metric.presentation_status !== 'verified' || !receipt || !Array.isArray(rows)) return unavailable;
  return { status: receipt.status, receipt, rows };
}
// The person's zone, in LANA's moment format (LanaTime); the raw value if LanaTime is not loaded.
function momentText(value) {
  const time = global.LanaTime;
  return (time && time.formatMoment(value)) || String(value);
}
function renderCurrentPipeline(presentation) {
  if (!presentation?.receipt) return '<p class="muted">Current pipeline evidence unavailable. No certified amount displayed.</p>';
  const { receipt, rows, status } = presentation;
  const label = status === 'partial' ? 'Partial coverage. These are known covered amounts, not a complete pipeline total.'
    : status === 'empty' ? 'No open or active opportunities in the admitted records.' : 'Complete coverage of admitted records.';
  const table = rows.length ? '<div class="overflow-x-auto"><table class="w-full text-sm text-left"><thead><tr>'
    + '<th>Currency</th><th>Pipeline amount</th><th>Excluded negative amount</th>'
    + '<th>Positive opportunities</th><th>Negative opportunities</th><th>Zero opportunities</th></tr></thead><tbody>'
    + rows.map(row => '<tr>' + [row.currency, row.value, row.negative_amount,
      row.positive_count, row.negative_count, row.zero_count].map(value => '<td>' + escapeHtml(String(value)) + '</td>').join('') + '</tr>').join('')
    + '</tbody></table></div>' : '<p>No covered currency amounts.</p>';
  return '<section class="current-pipeline"><p>Current stock. Observed as of ' + escapeHtml(momentText(receipt.as_of))
    + '. This is not a reporting-period total or a source-sync freshness guarantee.</p><p>'
    + label + '</p>' + table + '<p>Covered opportunities: ' + receipt.coverage.covered_opportunity_count
    + '. Eligible opportunities: ' + receipt.coverage.eligible_opportunity_count + '. Unknown status: '
    + receipt.coverage.unknown_status_count + '. Currencies are separate; no combined total or conversion.</p></section>';
}

function renderCard(metric) {
  const presentation = currentPipelinePresentation(metric);
  if (!presentation) return null;
  return '<lex-card heading="' + escapeHtml(metric.name || metric.title || 'Current pipeline') + '">'
    + renderCurrentPipeline(presentation) + (metric.hasDrilldown && metric.drilldown?.enabled
      ? '<button type="button" data-pipeline-details="' + escapeHtml(metric.key || metric.metric_key) + '">Details</button>' : '') + '</lex-card>';
}
function bindDetails(container, open) {
  container.querySelectorAll('[data-pipeline-details]').forEach(button => {
    button.addEventListener('click', () => open(button.dataset.pipelineDetails));
  });
}
function visualization(viz, data, renderSibling, open) {
  const metrics = (viz.metrics || []).map(ref => typeof ref === 'string'
    ? (data.metrics || []).find(metric => metric.key === ref) : ref).filter(Boolean);
  if (!metrics.some(isCurrentPipeline)) return null;
  const container = document.createElement('div');
  container.innerHTML = metrics.filter(isCurrentPipeline).map(renderCard).join('');
  bindDetails(container, open);
  const siblings = (viz.metrics || []).filter(ref => {
    const metric = typeof ref === 'string' ? (data.metrics || []).find(row => row.key === ref) : ref;
    return !isCurrentPipeline(metric);
  });
  if (siblings.length) {
    const rendered = renderSibling({ ...viz, metrics: siblings });
    if (rendered) container.appendChild(rendered);
  }
  return container;
}
function detailOptions(metric, legacyOptions) { return isCurrentPipeline(metric) ? {} : legacyOptions; }
const api = { KEY, isCurrentPipeline, currentPipelinePresentation, renderCurrentPipeline, renderCard, bindDetails, visualization, detailOptions };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (global) global.CurrentPipelinePresentation = api;
})(typeof window !== 'undefined' ? window : globalThis);
