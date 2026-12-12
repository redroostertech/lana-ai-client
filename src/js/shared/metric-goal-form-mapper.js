/*
 * metric-goal-form-mapper.js
 *
 * Pure, side-effect-free helpers for the Metric Catalog goal editor. Two jobs:
 *
 *   1. indexGoals(goals) -> map keyed by metric_key then target_period, so the
 *      catalog can answer "does this metric have a goal, and what are its
 *      weekly/monthly values" without re-scanning the array per row. A metric
 *      may carry both a weekly and a monthly goal; both are retained.
 *
 *   2. buildGoalPayload(form) -> { ok, payload, errors } turning the editor's
 *      raw field values into the PUT body the backend expects
 *      (LANA-AI/docs/METRIC_GOALS_DESIGN.md sections 4-6). target_value is
 *      required and numeric; the threshold fields are optional numbers and are
 *      only included when supplied. Validation lives here so it is unit-testable
 *      without the DOM.
 *
 * Contract: pure. No fetch, no DOM, no globals.
 */
(function (global) {
  'use strict';

  // The firm's currency (Lex.Utils.getFirmCurrency, from /auth/me), else USD.
  function firmCurrency() {
    var host = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
    var utils = host.Lex && host.Lex.Utils;
    return utils && typeof utils.getFirmCurrency === 'function' ? utils.getFirmCurrency() : 'USD';
  }

  var TARGET_TYPES = ['static', 'rolling_average', 'growth_rate'];
  // The periods an admin can set a goal for. Mirrors the backend
  // GOAL_EDITOR_PERIODS (LANA-AI src/shared/contracts/metric-goals.contract.js);
  // change both together. The backend converts a goal to the period each
  // number needs, so one goal per metric is usually enough.
  var TARGET_PERIODS = ['weekly', 'monthly', 'quarterly', 'yearly'];

  // The goal editor's Period choices, in TARGET_PERIODS order.
  var PERIOD_LABELS = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };
  var PERIOD_SHORT_LABELS = { weekly: 'wk', monthly: 'mo', quarterly: 'qtr', yearly: 'yr' };
  // Which saved goal the catalog shows first when a metric has several.
  var DISPLAY_ORDER = ['monthly', 'weekly', 'quarterly', 'yearly'];

  function periodOptions() {
    return TARGET_PERIODS.map(function (period) { return { value: period, label: PERIOD_LABELS[period] }; });
  }

  function periodShortLabel(period) {
    return PERIOD_SHORT_LABELS[period] || String(period || '');
  }

  // Build metric_key -> { weekly?: goal, monthly?: goal, quarterly?: goal,
  // yearly?: goal }. Unknown periods are still stored under their own key so
  // nothing is silently dropped.
  function indexGoals(goals) {
    var index = {};
    if (!Array.isArray(goals)) return index;
    for (var i = 0; i < goals.length; i++) {
      var goal = goals[i];
      if (!goal || !goal.metric_key) continue;
      var key = goal.metric_key;
      var period = goal.target_period || 'monthly';
      if (!index[key]) index[key] = {};
      index[key][period] = goal;
    }
    return index;
  }

  // Pull the goal for a specific metric + period out of an index, or null.
  function getGoal(index, metricKey, period) {
    if (!index || !index[metricKey]) return null;
    return index[metricKey][period] || null;
  }

  // The period of the goal the catalog shows for a metric (monthly first,
  // then weekly, quarterly, yearly), or null when it has none.
  function primaryGoalPeriod(index, metricKey) {
    for (var i = 0; i < DISPLAY_ORDER.length; i++) {
      if (getGoal(index, metricKey, DISPLAY_ORDER[i])) return DISPLAY_ORDER[i];
    }
    return null;
  }

  // True when the metric has a goal for any period. Drives the read-only pill.
  function hasAnyGoal(index, metricKey) {
    if (!index || !index[metricKey]) return false;
    return Object.keys(index[metricKey]).length > 0;
  }

  function isBlank(value) {
    return value === null || value === undefined || String(value).trim() === '';
  }

  // Parse an optional numeric field. Returns { ok, value } where value is the
  // parsed number, or null when the field was left blank (a valid "not set").
  function parseOptionalNumber(value) {
    if (isBlank(value)) return { ok: true, value: null };
    var num = Number(value);
    if (!isFinite(num)) return { ok: false, value: null };
    return { ok: true, value: num };
  }

  // Map the editor's raw field values to the PUT payload, validating as we go.
  // form: { target_value, target_type, target_period, green_threshold,
  //         red_threshold, notes }
  function buildGoalPayload(form) {
    var f = form || {};
    var errors = {};

    var targetType = TARGET_TYPES.indexOf(f.target_type) !== -1 ? f.target_type : 'static';
    var targetPeriod = TARGET_PERIODS.indexOf(f.target_period) !== -1 ? f.target_period : 'monthly';

    // target_value: required, numeric. For rolling_average it is the window N
    // (how many recent periods to average), so it must be an integer >= 1.
    if (isBlank(f.target_value)) {
      errors.target_value = 'Target value is required';
    } else {
      var tv = Number(f.target_value);
      if (!isFinite(tv)) {
        errors.target_value = 'Target value must be a number';
      } else if (targetType === 'rolling_average' && (!Number.isInteger(tv) || tv < 1)) {
        errors.target_value = 'Periods to average must be a whole number of 1 or more';
      }
    }

    var green = parseOptionalNumber(f.green_threshold);
    if (!green.ok) errors.green_threshold = 'Green threshold must be a number';
    var red = parseOptionalNumber(f.red_threshold);
    if (!red.ok) errors.red_threshold = 'Red threshold must be a number';

    if (Object.keys(errors).length > 0) {
      return { ok: false, payload: null, errors: errors };
    }

    var payload = {
      target_value: Number(f.target_value),
      target_type: targetType,
      target_period: targetPeriod
    };
    if (green.value !== null) payload.green_threshold = green.value;
    if (red.value !== null) payload.red_threshold = red.value;
    if (!isBlank(f.notes)) payload.notes = String(f.notes).trim();

    return { ok: true, payload: payload, errors: {} };
  }

  // The PUT body for one dashboard goal input (a goal_inputs card's Save
  // goals): a static goal saved at the period the input declares
  // (goal_period in the dashboard layout), monthly when it declares none or
  // an unknown one. value is an already validated number.
  function goalInputPayload(goalPeriod, value) {
    return {
      target_value: Number(value),
      target_type: 'static',
      target_period: TARGET_PERIODS.indexOf(goalPeriod) !== -1 ? goalPeriod : 'monthly'
    };
  }

  // --- Format-aware target field + recommendation -------------------------
  //
  // The goal editor's Target value field changes meaning per type, and for the
  // static type it carries the metric's own unit. These helpers stay pure so
  // the editor can render units and a recommended value without re-implementing
  // the formatting that the Playground preview already does.

  // Coerce a metric format (string token like "currency", or a registry object
  // like { type: 'percentage' }) into a lowercase token. Mirrors
  // metric-card-preview formatToken so the editor and preview agree.
  function formatToken(format) {
    if (format == null) return '';
    if (typeof format === 'string') return format.toLowerCase();
    if (typeof format === 'object') {
      var t = format.type || format.style || format.format || format.name || format.unit;
      if (t) return String(t).toLowerCase();
      return '';
    }
    return String(format).toLowerCase();
  }

  // The unit suffix shown after "Target value" for the STATIC type only.
  // Percentage -> " (%)", currency -> " ($)", everything else -> "".
  function staticUnitSuffix(formatToken) {
    var token = String(formatToken || '').toLowerCase();
    if (token === 'percentage' || token === 'percent') return ' (%)';
    if (token === 'currency' || token === 'currency_breakdown') return ' ($)';
    return '';
  }

  // Label for the Target value field. static carries the metric unit;
  // growth_rate is always a percent; rolling_average is always a count.
  function targetValueLabel(targetType, formatTok) {
    if (targetType === 'growth_rate') return 'Growth percent';
    if (targetType === 'rolling_average') return 'Periods to average (N)';
    return 'Target value' + staticUnitSuffix(formatTok);
  }

  // Format a raw goal value in the metric's format. Consistent with the
  // Playground formatter (metric-card-preview formatValue) but tolerant of a
  // legitimate 0 target (the preview treats 0 as "empty"; a goal of 0 is real).
  function formatGoalValue(value, formatTok) {
    if (value == null || value === '') return '';
    var num = Number(value);
    if (!isFinite(num)) return String(value);
    var fmt = String(formatTok || 'number').toLowerCase();

    if (fmt === 'currency' || fmt === 'currency_breakdown') {
      return num.toLocaleString('en-US', { style: 'currency', currency: firmCurrency(), maximumFractionDigits: 0 });
    }
    if (fmt === 'percentage' || fmt === 'percent') {
      return num.toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%';
    }
    if (fmt === 'integer' || fmt === 'count') {
      return num.toLocaleString('en-US', { maximumFractionDigits: 0 });
    }
    if (fmt === 'days') {
      return num.toLocaleString('en-US', { maximumFractionDigits: 1 }) + (num === 1 ? ' day' : ' days');
    }
    return num.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  // Shape the recommendation row for the editor. The suggestion only applies to
  // the static target type (a metric-unit value); growth/rolling do not use it.
  // Returns { show, valueDisplay, basis, rawValue }. show is false when the
  // type is not static, the recommendation is missing, or its value is null.
  function buildRecommendationView(recommendation, formatTok, targetType) {
    var hidden = { show: false, valueDisplay: '', basis: '', rawValue: null };
    if (targetType && targetType !== 'static') return hidden;
    if (!recommendation || typeof recommendation !== 'object') return hidden;

    var raw = recommendation.recommended_value;
    if (raw == null || !isFinite(Number(raw))) return hidden;
    var rawValue = Number(raw);

    return {
      show: true,
      valueDisplay: formatGoalValue(rawValue, formatTok),
      basis: recommendation.basis ? String(recommendation.basis) : '',
      rawValue: rawValue
    };
  }

  // Shape a Green/Red threshold suggestion row for the editor. Unlike the
  // target suggestion, thresholds are always absolute metric-unit values, so
  // this applies to ALL target types and is not gated on target_type. which is
  // 'green' | 'red' and selects the corresponding recommended_green /
  // recommended_red field. Returns { show, valueDisplay, rawValue }; show is
  // false when the recommendation is missing or its field is null/not finite.
  function buildThresholdSuggestionView(recommendation, formatTok, which) {
    var hidden = { show: false, valueDisplay: '', rawValue: null };
    if (!recommendation || typeof recommendation !== 'object') return hidden;

    var field = which === 'red' ? 'recommended_red' : 'recommended_green';
    var raw = recommendation[field];
    if (raw == null || !isFinite(Number(raw))) return hidden;
    var rawValue = Number(raw);

    return {
      show: true,
      valueDisplay: formatGoalValue(rawValue, formatTok),
      rawValue: rawValue
    };
  }

  // Why a goal saved for this metric cannot be tracked yet, from the catalog
  // entry's goal_tracking (the backend decides; GET /metric-catalog/:metricKey).
  // Returns the sentence to show in the goal editor, or null when the goal can
  // be tracked (or the entry has not loaded).
  function goalTrackingNotice(catalogEntry) {
    var tracking = catalogEntry && catalogEntry.goal_tracking;
    if (!tracking || tracking.trackable !== false) return null;
    return typeof tracking.message === 'string' && tracking.message
      ? tracking.message
      : 'LANA cannot track a goal for this metric yet.';
  }

  var api = {
    TARGET_TYPES: TARGET_TYPES,
    TARGET_PERIODS: TARGET_PERIODS,
    periodOptions: periodOptions,
    periodShortLabel: periodShortLabel,
    indexGoals: indexGoals,
    getGoal: getGoal,
    primaryGoalPeriod: primaryGoalPeriod,
    hasAnyGoal: hasAnyGoal,
    buildGoalPayload: buildGoalPayload,
    goalInputPayload: goalInputPayload,
    formatToken: formatToken,
    targetValueLabel: targetValueLabel,
    formatGoalValue: formatGoalValue,
    buildRecommendationView: buildRecommendationView,
    buildThresholdSuggestionView: buildThresholdSuggestionView,
    goalTrackingNotice: goalTrackingNotice
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.MetricGoalFormMapper = api;
  }
})(typeof window !== 'undefined' ? window : this);
