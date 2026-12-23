/* Data states: the one client renderer for the backend failure model
   (LANA-AI metric-outcome.model.js). Reports, Dashboards, tiles and
   drilldowns show a non-ok result with the same block: a short title from
   the state and the backend's plain reason. Also the shared empty-value
   token used for blank cells (never a dash). */

(function (global) {
  'use strict';

  var EMPTY_VALUE = 'n/a';

  var TITLES = {
    no_data_source: 'No data source',
    not_configured: 'Not set up yet',
    no_goal: 'No goal set',
    insufficient_data: 'Not enough data',
    timeout: 'Took too long',
    invalid_request: 'Check the request',
    engine_error: 'Could not work this out',
    not_mapped: 'Not mapped yet',
    no_data: 'No data for these dates'
  };
  var NO_DATA_REASON = 'Nothing was recorded for these dates.';

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // An ok result whose value is null (the server sends null, not 0, when
  // nothing was recorded) is shown as "No data for these dates", never as
  // 0, $0 or n/a. A real zero, a list, or no value key at all is untouched.
  function isEmptyOk(item) {
    return !!(item && item.data_state === 'ok' && Object.prototype.hasOwnProperty.call(item, 'value') && item.value === null);
  }

  function stateOf(item) {
    return isEmptyOk(item) ? 'no_data' : item.data_state;
  }

  function isProblem(item) {
    if (isEmptyOk(item)) return true;
    return !!(item && item.data_state && item.data_state !== 'ok' && TITLES[item.data_state]);
  }

  // The data state a failed API call carries, or null: a 400
  // invalid_request carries it in error.details, other failures on the body.
  function fromApiError(apiError) {
    var body = apiError && apiError.data;
    if (!body) return null;
    var envelope = body.error;
    var details = (envelope && envelope.details) || body.details;
    if (isProblem(details)) return details;
    return isProblem(body) ? body : null;
  }

  // Calm wording for states that mean "not set up yet" rather than "broken".
  // Dashboards ask for it (options.calm) so a tile reads as waiting, never as
  // a failure or a $0. Reports keep the plain titles above.
  var CALM_TITLES = {
    insufficient_data: 'Waiting for setup',
    no_data_source: 'Connect a data source',
    not_mapped: 'Waiting for mappings',
    no_data: TITLES.no_data
  };
  // A number that needs the firm's matter types mapped (Settings > Mappings).
  var MAPPINGS_PAGE = 'settings-v2.html#mappings';
  var GOAL_TITLE = 'Waiting for a goal';
  var CATALOG_PAGE = 'admin/metric-catalog.html';

  // A card that cannot show a number until someone sets its goal: the server
  // sends goal_input (with the message to show), or the literal no_goal state.
  function goalPrompt(item) {
    if (item.goal_input && typeof item.goal_input === 'object') return item.goal_input;
    return item.data_state === 'no_goal' ? {} : null;
  }

  // Where to set the goal a card is waiting on: { label, href } or null.
  // Also used on cards that show numbers but are missing their goal part.
  function goalAction(item) {
    var prompt = item ? goalPrompt(item) : null;
    if (!prompt) return null;
    var goalKey = prompt.metric_key || item.metric_key || item.key || '';
    return goalKey ? { label: 'Open the Metric Catalog', href: CATALOG_PAGE + '?editGoal=' + encodeURIComponent(goalKey) } : null;
  }

  // A link into Settings > Mappings: admins and org admins only, and only
  // while value mappings are on for the firm (LanaFeatures, when the page
  // loaded it; off means the Mappings screens are not there).
  function canOpenMappings() {
    var auth = global.Lex && global.Lex.Auth;
    if (!(auth && typeof auth.isAdmin === 'function' && auth.isAdmin())) return false;
    var features = global.LanaFeatures;
    return !(features && typeof features.isOn === 'function' && features.isOn('value_mappings') === false);
  }

  // The one state model: { state, title, reason, waiting, action } or null.
  function view(item, options) {
    if (!isProblem(item)) return null;
    var calm = !!(options && options.calm);
    var state = stateOf(item);
    var prompt = calm ? goalPrompt(item) : null;
    if (prompt) {
      return {
        state: state,
        title: GOAL_TITLE,
        reason: prompt.message || item.data_state_reason || '',
        waiting: true,
        action: goalAction(item)
      };
    }
    var calmTitle = calm ? CALM_TITLES[state] : null;
    var notMapped = state === 'not_mapped';
    var canMap = canOpenMappings();
    return {
      state: state,
      title: calmTitle || TITLES[state],
      reason: item.data_state_reason || (notMapped ? 'Map your matter types to see this number.' : (state === 'no_data' ? NO_DATA_REASON : '')),
      waiting: !!calmTitle,
      action: notMapped && calm && canMap ? { label: 'Open Mappings', href: MAPPINGS_PAGE } : null
    };
  }

  function render(item, options) {
    var model = view(item, options);
    if (!model) return '';
    var calm = !!(options && options.calm);
    if (!calm) {
      return '<div class="lex-data-state lex-data-state--' + model.state.split('_').join('-') + '" role="status">'
        + '<p class="lex-data-state__title">' + escapeHtml(model.title) + '</p>'
        + (model.reason ? '<p class="lex-data-state__reason">' + escapeHtml(model.reason) + '</p>' : '')
        + '</div>';
    }
    // Calm card: the breathing brand mark (static under Reduce Motion) sits
    // beside the words when the page loaded lex-brand-mark.
    return '<div class="lex-data-state lex-data-state--calm lex-data-state--' + (model.waiting ? 'waiting' : model.state.split('_').join('-')) + '" role="status">'
      + (model.waiting ? '<lex-brand-mark class="lex-data-state__mark" animation="idle" size="32"></lex-brand-mark>' : '')
      + '<div class="lex-data-state__body">'
      + '<p class="lex-data-state__title">' + escapeHtml(model.title) + '</p>'
      + (model.reason ? '<p class="lex-data-state__reason">' + escapeHtml(model.reason) + '</p>' : '')
      + (model.action ? '<button type="button" class="lex-data-state__action" data-data-state-action="' + escapeHtml(model.action.href) + '">' + escapeHtml(model.action.label) + '</button>' : '')
      + '</div></div>';
  }

  // ── Freshness ──────────────────────────────────────────────────
  // item.freshness = { stale, as_of, systems, label } or null. A small calm
  // badge only when the server says the data is stale, in its own words.

  // "Jan 1, 2026" (LanaTime.formatDay, loaded early on every page), or ''.
  function dayText(value) {
    var time = global.LanaTime;
    return time && typeof time.formatDay === 'function' ? time.formatDay(value) : '';
  }

  function freshnessText(item) {
    var freshness = item && item.freshness;
    if (!freshness || typeof freshness !== 'object' || freshness.stale !== true) return '';
    if (freshness.label) return String(freshness.label);
    var day = dayText(freshness.as_of);
    return day ? 'Data as of ' + day : 'Data may be out of date';
  }

  function freshnessBadge(item) {
    var text = freshnessText(item);
    return text ? '<span class="lex-freshness" title="' + escapeHtml(text) + '">' + escapeHtml(text) + '</span>' : '';
  }

  // ── Hidden comparison ──────────────────────────────────────────
  // item.comparison_hidden = { reason, message, as_of, systems }: the server
  // withheld the comparison (comparison and prior are null). Its message
  // goes where the comparison would be, never a 0% or a dash.
  var HIDDEN_COMPARISON = {
    source_stale: 'No comparison: the data source has not synced recently.',
    insufficient_history: 'No comparison yet: there is not enough history.',
    records_end: 'No comparison: the records stop before these dates.'
  };

  function comparisonHiddenText(item) {
    var hidden = item && item.comparison_hidden;
    if (!hidden || typeof hidden !== 'object') return '';
    if (hidden.message) return String(hidden.message);
    return HIDDEN_COMPARISON[hidden.reason] || 'No comparison for these dates.';
  }

  function comparisonNote(item) {
    var text = comparisonHiddenText(item);
    return text ? '<p class="lex-comparison-hidden">' + escapeHtml(text) + '</p>' : '';
  }

  // Display label for a backend enum value ("monthly" -> "Monthly",
  // "in_review" -> "In review").
  function label(value) {
    var text = String(value === null || value === undefined ? '' : value).replace(/[_-]+/g, ' ').trim();
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : EMPTY_VALUE;
  }

  global.DataState = { EMPTY_VALUE: EMPTY_VALUE, comparisonHiddenText: comparisonHiddenText, comparisonNote: comparisonNote, freshnessText: freshnessText, freshnessBadge: freshnessBadge, TITLES: TITLES, isProblem: isProblem, fromApiError: fromApiError, view: view, goalAction: goalAction, canOpenMappings: canOpenMappings, render: render, label: label, escapeHtml: escapeHtml };
})(window);
