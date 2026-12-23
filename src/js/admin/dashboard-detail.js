/* Dashboard Detail - Role-aware LanaInsights dashboard views. */

(function () {
  'use strict';

  // The firm's currency (Lex.Utils.getFirmCurrency, from /auth/me), else USD.
  function firmCurrency() {
    var host = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
    var utils = host.Lex && host.Lex.Utils;
    return utils && typeof utils.getFirmCurrency === 'function' ? utils.getFirmCurrency() : 'USD';
  }

  var VIEW_CONFIG = {
    owner: {
      title: 'Owner Performance',
      subtitle: 'Financial performance, cash flow, owner benefit, revenue goals, and compensation metrics',
      audience: 'owner',
      contextLabel: 'Executive financial view',
      contextDescription: 'Prioritizes top-line owner outcomes first, with supporting metric definitions available on each card.',
      fallbackQuery: 'owner revenue cash flow profit bonus goal',
    },
    department: {
      title: 'Department Dashboards',
      subtitle: 'Marketing, Sales & Intake, and Legal Department metrics for management visibility',
      audience: 'team',
      contextLabel: 'Management operating view',
      contextDescription: 'Groups populated metrics by department or domain so team performance reads as separate dashboard lanes.',
      fallbackQuery: 'marketing sales intake legal department cases',
    },
    attorney: {
      title: 'Attorney Performance',
      subtitle: 'Attorney-specific trust C&D meetings, owner-set targets, ACV, and bonus calculations',
      audience: 'attorney',
      contextLabel: 'Individual performance view',
      contextDescription: 'Surfaces attorney-specific outcomes, targets, and bonus indicators before the calculation notes.',
      fallbackQuery: 'attorney trust bonus target acv',
    },
    other: {
      title: 'Other Dashboards',
      subtitle: 'Additional dashboard views that can be added as the metric catalog expands',
      audience: '',
      contextLabel: 'Additional dashboard groups',
      contextDescription: 'Collects populated legal service, legacy, and configurable metrics outside the core dashboard views.',
      fallbackQuery: 'legacy maintenance funding guardianship probate medicaid',
    },
  };

  var metricInfoById = {};
  var allDashboardMetrics = [];
  var currentSummary = null;
  var currentDashboardType = 'owner';
  var activeTypeFilter = 'all';
  var activeSearchQuery = '';
  var lastSearchInputValue = '';
  var currentDashboardId = null;
  var currentDashboardName = '';
  var currentDashboardMetricKeys = null;
  var dashboardSwitcherItems = [];
  var dashboardSwitcherLoaded = false;
  var currentPeriod = {
    start: '',
    end: '',
    compareBy: 'monthly',
    label: 'Current period',
  };
  // Track whether the active period came from a week/month/quarter preset.
  // Presets compare against the previous calendar period; custom date ranges
  // compare against the previous equal-length window (METRIC_GOALS_DESIGN.md
  // section 11.2). Defaults true because the page boots on a preset.
  var currentPeriodIsPreset = true;
  // An as-of report (layout.period_mode 'as_of'): one day, not a range.
  var asOfMode = false;
  // layout.style 'report': numbered report chapters, cards in rows by their
  // declared width, no card footers (dashboard-cards.js pageHead).
  var reportStyle = false;
  // The page head a report declares (headline sentence, legend, definitions).
  var currentHead = null;
  // Control values per chapter ({ chapterId: { param: value } }); the
  // chapter's cards are asked again with them as parameters.
  var chapterParams = {};
  var lastParamsDashboardId = null;

  function el(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .split('&').join('&amp;')
      .split('<').join('&lt;')
      .split('>').join('&gt;')
      .split('"').join('&quot;')
      .split("'").join('&#39;');
  }

  function getCurrentType() {
    var params = window.Lex && Lex.Nav && Lex.Nav.getParams ? Lex.Nav.getParams() : new URLSearchParams(window.location.search || '');
    var type = params.get('type') || 'owner';
    return VIEW_CONFIG[type] ? type : 'owner';
  }

  function getParams() {
    return window.Lex && Lex.Nav && Lex.Nav.getParams ? Lex.Nav.getParams() : new URLSearchParams(window.location.search || '');
  }

  function parseDateInput(value, endOfDay) {
    if (!value) return null;
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;

    var text = String(value);
    var hasTime = /T|\s\d{1,2}:\d{2}/.test(text);
    // Date-only picker values anchor to the UTC day, matching the
    // reporting/insights period semantics (previously local-anchored).
    var anchored = hasTime ? text : (endOfDay ? LanaTime.utcDayEnd(text) : LanaTime.utcDayStart(text));
    if (!anchored) return null;
    var parsed = new Date(anchored);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }

  function formatPeriodLabel(start, end) {
    // Picker values are the firm's plain days; name those days as written.
    return LanaTime.formatUtcDayRange(start, end) || 'Current period';
  }

  function updateCompareByOptions(start, end, preset) {
    var compare = el('dashboardPeriodType');
    if (!compare || !start || !end) return;

    var currentValue = compare.value || currentPeriod.compareBy || 'monthly';
    var startDate = parseDateInput(start, false);
    var endDate = parseDateInput(end, true);
    if (!startDate || !endDate) return;
    var durationDays = Math.ceil((endDate - startDate) / LanaTime.MS_PER_DAY);
    var allOptions = [
      { value: 'daily', label: 'Daily' },
      { value: 'weekly', label: 'Weekly' },
      { value: 'monthly', label: 'Monthly' },
      { value: 'quarterly', label: 'Quarterly' },
      { value: 'yearly', label: 'Yearly' },
    ];

    if (preset === 'lastYear' || (durationDays >= 365 && durationDays <= 366)) {
      compare.options = [{ value: 'monthly', label: 'Monthly' }];
      compare.value = 'monthly';
    } else {
      compare.options = allOptions;
      compare.value = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'].indexOf(currentValue) !== -1 ? currentValue : 'monthly';
    }
  }

  // The page's default range (the preset it boots on), in the firm's days.
  function defaultPeriodDays() {
    var zone = window.Lex && Lex.Utils && Lex.Utils.getFirmTimezone ? Lex.Utils.getFirmTimezone() : undefined;
    return LanaTime.reportPresetDays(window.DashboardPeriod.DEFAULT_PRESET, zone);
  }

  // Always a full range: when the inputs are empty, half filled or not real
  // days, the default range is used and written back into the inputs, so
  // every card and link uses the window the page shows.
  // The as-of day on screen (else the link's, else today), written back.
  function readAsOfControls() {
    var input = el('dashboardAsOfDay');
    var day = window.AsOfCards.asOfDay(input ? input.value : '', '');
    if (!day) day = window.AsOfCards.asOfDay(getParams().get('asOf'), firmToday());
    if (input && input.value !== day) input.value = day;
    currentPeriod = { start: '', end: day, compareBy: 'monthly', asOf: day, label: window.AsOfCards.headerLabel(day) };
    var pill = el('dashboardPeriodLabel');
    if (pill) pill.textContent = currentPeriod.label;
    return currentPeriod;
  }

  // Switches the date picker between a range and one as-of day.
  function setAsOfMode(on) {
    asOfMode = !!on;
    var range = el('dashboardPeriodRange');
    var single = el('dashboardAsOfFields');
    if (range) range.hidden = asOfMode;
    if (single) single.hidden = !asOfMode;
    if (!asOfMode) {
      var input = el('dashboardAsOfDay');
      if (input) input.value = '';
    }
    return readPeriodControls();
  }

  function readPeriodControls() {
    if (asOfMode) return readAsOfControls();
    var start = el('dashboardPeriodStart');
    var end = el('dashboardPeriodEnd');
    var compare = el('dashboardPeriodType');
    var picked = { start: start ? start.value || '' : '', end: end ? end.value || '' : '' };
    var resolved = window.DashboardPeriod.resolveRequestPeriod(picked, defaultPeriodDays);
    if (resolved.usedDefault) {
      if (start && start.value !== resolved.periodStart) start.value = resolved.periodStart;
      if (end && end.value !== resolved.periodEnd) end.value = resolved.periodEnd;
    }
    currentPeriod = {
      start: resolved.periodStart,
      end: resolved.periodEnd,
      compareBy: compare && compare.value ? compare.value : 'monthly',
      label: formatPeriodLabel(resolved.periodStart, resolved.periodEnd),
    };
    syncPresetChips();
    return currentPeriod;
  }

  // The lit quick-select chip, and the date pill's words, always come from
  // the dates on screen.
  function syncPresetChips() {
    var container = el('dashboardPeriodPresets');
    var pill = el('dashboardPeriodLabel');
    if (pill) pill.textContent = currentPeriod.label;
    if (!container || !container.querySelectorAll) return;
    var chips = Array.prototype.slice.call(container.querySelectorAll('lex-btn[data-dashboard-preset]'));
    var zone = window.Lex && Lex.Utils && Lex.Utils.getFirmTimezone ? Lex.Utils.getFirmTimezone() : undefined;
    var presets = chips.map(function (chip) {
      var name = chip.getAttribute('data-dashboard-preset');
      return [name, LanaTime.reportPresetDays(name, zone)];
    });
    var active = window.DashboardPeriod.matchPreset(currentPeriod, presets);
    chips.forEach(function (chip) {
      var on = chip.getAttribute('data-dashboard-preset') === active;
      var variant = on ? 'primary' : 'secondary';
      if (chip.getAttribute('variant') !== variant) chip.setAttribute('variant', variant);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on && pill) pill.textContent = chip.textContent.trim() + ' \u00b7 ' + currentPeriod.label;
    });
  }

  // The date pill opens a small panel with the quick picks and the fields.
  function setPeriodPanelOpen(open) {
    var panel = el('dashboardPeriodPanel');
    var toggle = el('dashboardPeriodToggle');
    if (panel) panel.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  // A button that opens a small panel: a click on the button toggles it, a
  // click outside or Escape closes it. Used by the date pill and the
  // dashboard's About popover.
  // Toggles are found at click time (delegated), because lex-banner redraws
  // its action buttons when the heading changes.
  function bindPopover(toggleId, panelId) {
    function setOpen(open) {
      var panel = el(panelId);
      var toggle = el(toggleId);
      if (panel) panel.hidden = !open;
      if (toggle && toggle.setAttribute) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    document.addEventListener('click', function (event) {
      var panel = el(panelId);
      if (!panel || !event.target || !event.target.closest) return;
      if (event.target.closest('#' + toggleId)) {
        setOpen(panel.hidden);
        return;
      }
      if (panel.hidden || panel.contains(event.target)) return;
      // Date pickers and dropdowns render outside the panel; leave those alone.
      if (event.target.closest('.lex-select-dropdown, .lex-dropdown')) return;
      setOpen(false);
    });
    document.addEventListener('keydown', function (event) {
      var panel = el(panelId);
      if (event.key === 'Escape' && panel && !panel.hidden) {
        setOpen(false);
        var toggle = el(toggleId);
        if (toggle && toggle.focus) toggle.focus();
      }
    });
  }

  function initPeriodPanel() {
    bindPopover('dashboardPeriodToggle', 'dashboardPeriodPanel');
    bindPopover('dashboardLearnMoreBtn', 'dashboardStoryPanel');
  }

  // The About popover: the server's story for this dashboard, else a how-to.
  function setStory(dashboard) {
    var body = el('dashboardStoryBody');
    if (!body) return;
    body.innerHTML = window.DashboardCards.storyFor(dashboard).paragraphs.map(function (text) {
      return '<p>' + escapeHtml(text) + '</p>';
    }).join('');
  }

  function setPeriodLoading(loading) {
    var mark = el('dashboardPeriodLoading');
    if (mark) mark.hidden = !loading;
    var grid = el('dashboardMetricGrid');
    if (grid && grid.classList) grid.classList.toggle('dash-card-grid--refreshing', !!loading);
  }

  function getMetricCardRequestParams(type, limit) {
    var period = readPeriodControls();
    var params = { type: type, limit: limit };
    // An as-of report: the end day only, nothing to compare against.
    if (asOfMode) return Object.assign(params, window.AsOfCards.cardPeriod(period.end));
    // Plain days (inclusive end), always both: the backend bounds them in
    // the firm's zone.
    params.periodStart = period.start;
    params.periodEnd = period.end;
    if (period.compareBy) params.compareBy = period.compareBy;
    // Period-over-period comparison: ask the metric layer to attach a
    // `comparison` block. Preset periods use the calendar mode, custom ranges
    // use the contiguous equal-length mode.
    // All time has nothing before it to compare against.
    params.compareToPrevious = !window.DashboardPeriod.isAllTime(period);
    params.compareMode = (typeof MetricGoalComparison !== 'undefined')
      ? MetricGoalComparison.resolveCompareMode(currentPeriodIsPreset)
      : (currentPeriodIsPreset ? 'previous_calendar' : 'previous_period');
    // Goal visibility: the backend matches a goal's weekly/monthly target_period
    // exactly against periodType, which otherwise defaults to daily and never
    // matches. Forward the selected grain so monthly/weekly goals attach to the
    // dashboard cards (and the comparison uses the matching snapshot grain).
    params.periodType = (typeof MetricGoalComparison !== 'undefined')
      ? MetricGoalComparison.resolveGoalPeriodType(period.compareBy)
      : 'monthly';
    return params;
  }

  // Build the metric_detail href with the currently selected period serialized
  // into query params. Without this the detail page falls back to its default
  // period and shows numbers that don't match the modal the user just opened.
  function buildMetricDetailHref(metricKey, options) {
    // The days the person picked (firm days before the cards load, too), as
    // plain days: the metric detail endpoint bounds them in the firm's zone,
    // the same way the cards were bounded.
    var period = readPeriodControls();
    return window.DashboardPeriod.metricDetailHref(metricKey, {
      periodStart: period.start, periodEnd: period.end, compareBy: period.compareBy,
    }, options);
  }

  // Presets are the firm's days (the firm's zone, Lex.Utils.getFirmTimezone),
  // so everyone in the firm sees the same cards. A stored user without the
  // firm's zone refetches the profile first (api.ensureFirmTimezone).
  // Each pick of dates bumps this; a preset still waiting on the firm zone
  // gives up when a newer pick happened, so a slow first click can never
  // overwrite the dates of a later one.
  var periodPickToken = 0;
  // Dates someone chose (a quick pick, edited dates, or the dates a metric
  // page sent back) win over a dashboard's own opening dates
  // (layout.default_period); openingApplied is the preset last opened on.
  var periodChosen = false;
  var openingApplied = window.DashboardPeriod.DEFAULT_PRESET;

  async function selectDashboardPeriodPreset(preset, reload) {
    periodPickToken += 1;
    var myPick = periodPickToken;
    await api.ensureFirmTimezone();
    if (myPick !== periodPickToken) return;
    var days = LanaTime.reportPresetDays(preset, Lex.Utils.getFirmTimezone());

    var start = el('dashboardPeriodStart');
    var end = el('dashboardPeriodEnd');
    if (start) start.value = days.start;
    if (end) end.value = days.end;
    currentPeriodIsPreset = true;
    updateCompareByOptions(days.start, days.end, preset);
    readPeriodControls();
    if (reload) reloadDashboardMetricsForCurrentPeriod();
  }

  // Monotonic token used to discard stale period-reload responses. Each
  // load* call captures the value at entry and refuses to commit results
  // if it is no longer the latest, so quick changes to start/end/compare
  // can't leave the dashboard rendering metrics for an older period.
  // Card loads: idle/loading/loaded/empty/error, latest request wins
  // (js/shared/load-state.js). Replaces a bare counter so "No metrics" only
  // shows after a finished request returned nothing.
  var cardLoads = window.LoadState.createLoadTracker();
  // The saved dashboard's declared cards (layout.cards), or null.
  var currentDeclaredCards = null;
  // The saved dashboard's own chapters (layout.chapters), or [].
  var currentChapters = [];
  // The variant in view per declared card id (breakdown toggles).
  var variantPicks = {};
  // The text each tile showed last, so new dates count from the old number.
  var previousValues = {};

  function reloadDashboardMetricsForCurrentPeriod() {
    if (currentDashboardId) {
      loadDashboardById(currentDashboardId);
    } else {
      loadMetrics(currentDashboardType || getCurrentType());
    }
  }

  function firstValue() {
    for (var i = 0; i < arguments.length; i += 1) {
      var value = arguments[i];
      if (hasValue(value)) {
        return value;
      }
    }
    return '';
  }

  function hasValue(value) {
    if (value === undefined || value === null) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') {
      return Object.keys(value).length > 0;
    }
    return String(value).trim() !== '';
  }

  function displayText(value) {
    if (!hasValue(value)) return '';

    if (Array.isArray(value)) {
      return value.map(displayText).filter(Boolean).join(', ');
    }

    if (typeof value === 'object') {
      return displayText(
        value.label ||
        value.name ||
        value.title ||
        value.display_name ||
        value.displayName ||
        value.key ||
        value.id ||
        ''
      );
    }

    return String(value);
  }

  function formatMetricCardValue(metric) {
    if (hasValue(metric && metric.formatted_value)) return displayText(metric.formatted_value);
    var value = metric ? metric.value : null;
    var rawFormat = metric && metric.format;
    if (rawFormat && typeof rawFormat === 'object') rawFormat = rawFormat.type || rawFormat.style;
    var metadata = (metric && metric.metadata) || {};
    // No card format: the card's value_format, else its row_format.
    if (!rawFormat && metric) rawFormat = metric.value_format || metadata.value_format || metric.row_format || '';
    var format = String(rawFormat || 'number').toLowerCase();
    // A real 0 is a value; only a missing value shows the shared empty token.
    // No-data cases arrive as a data_state and render the state block.
    if (!hasValue(value)) return window.DataState.EMPTY_VALUE;

    if (Array.isArray(value)) {
      // Rates and averages are never summed: the items stand alone.
      if (window.MetricCardView && window.MetricCardView.listHasNoTotal(metric)) return '';
      var metadataTotal = Number(metadata.total);
      if (Number.isFinite(metadataTotal)) {
        return formatMetricCardValue({ value: metadataTotal, format: format });
      }

      if (format === 'table') {
        return value.length.toLocaleString('en-US') + (value.length === 1 ? ' row' : ' rows');
      }

      var total = value.reduce(function (sum, item) {
        if (!item || typeof item !== 'object') return sum;
        var raw = item.value !== undefined ? item.value : (item.metric_value !== undefined ? item.metric_value : (item.total !== undefined ? item.total : item.count));
        var number = Number(raw);
        return Number.isFinite(number) ? sum + number : sum;
      }, 0);
      if (total !== 0 || value.some(function (item) {
        return item && typeof item === 'object' && (
          item.value !== undefined || item.metric_value !== undefined || item.total !== undefined || item.count !== undefined
        );
      })) {
        return formatMetricCardValue({ value: total, format: format });
      }
      return value.length.toLocaleString('en-US') + (value.length === 1 ? ' item' : ' items');
    }

    if (typeof value === 'object') {
      var candidate = value.value !== undefined ? value.value
        : (value.metric_value !== undefined ? value.metric_value
        : (value.total !== undefined ? value.total
        : (value.count !== undefined ? value.count
        : (value.amount !== undefined ? value.amount : null))));
      if (candidate !== null) return formatMetricCardValue({ value: candidate, format: format });
      return 'View details';
    }

    var numericValue = Number(value);
    if (Number.isFinite(numericValue)) {
      if (format === 'currency' || format === 'currency_breakdown') {
        return numericValue.toLocaleString('en-US', { style: 'currency', currency: firmCurrency(), maximumFractionDigits: 0 });
      }
      if (format === 'percentage' || format === 'percent') {
        return numericValue.toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%';
      }
      if (format === 'integer' || format === 'count') {
        return numericValue.toLocaleString('en-US', { maximumFractionDigits: 0 });
      }
      if (format === 'days') {
        return numericValue.toLocaleString('en-US', { maximumFractionDigits: 1 }) + (numericValue === 1 ? ' day' : ' days');
      }
    }

    return displayText(value);
  }

  function humanize(value) {
    return displayText(value)
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, function (letter) { return letter.toUpperCase(); });
  }

  function getDefinition(metric) {
    return metric && metric.definition && typeof metric.definition === 'object' ? metric.definition : {};
  }

  function getMetricMeta(metric, field) {
    var definition = getDefinition(metric);
    var metadata = metric && metric.metadata && typeof metric.metadata === 'object' ? metric.metadata : {};
    return firstValue(
      metric && metric[field],
      metric && metric[field + '_name'],
      definition && definition[field],
      definition && definition[field + '_name'],
      metadata && metadata[field],
      metadata && metadata[field + '_name']
    );
  }

  function getGroupLabel(metric, type) {
    var definition = getDefinition(metric);
    var explicit = firstValue(
      metric.section,
      metric.dashboard_section,
      metric.dashboardSection,
      definition.section,
      definition.dashboard_section,
      definition.dashboardSection
    );
    if (explicit) return humanize(explicit);

    if (type === 'department') {
      var department = firstValue(getMetricMeta(metric, 'department'), getMetricMeta(metric, 'team'));
      if (department) return humanize(department);
    }

    var domain = firstValue(getMetricMeta(metric, 'domain'), getMetricMeta(metric, 'category'));
    if (domain) return humanize(domain);

    if (type === 'attorney') {
      var attorney = getMetricMeta(metric, 'attorney');
      if (attorney) return humanize(attorney);
    }

    var audienceFallback = firstValue(getMetricMeta(metric, 'audience'), getMetricMeta(metric, 'primary_audience'), getMetricMeta(metric, 'primaryAudience'));
    return audienceFallback ? humanize(audienceFallback) : 'Dashboard Metrics';
  }

  function getGroupKey(metric, type) {
    var definition = getDefinition(metric);
    var explicit = firstValue(
      metric.section && metric.section.key,
      metric.group && metric.group.key,
      metric.dashboard_section,
      metric.dashboardSection,
      definition.section,
      definition.dashboard_section,
      definition.dashboardSection
    );
    if (explicit) return displayText(explicit).toLowerCase();
    return getGroupLabel(metric, type).toLowerCase();
  }

  function groupMetrics(metrics, type) {
    var order = [];
    var groupsByKey = {};

    metrics.forEach(function (metric) {
      var label = getGroupLabel(metric, type);
      var key = getGroupKey(metric, type);
      if (!groupsByKey[key]) {
        groupsByKey[key] = { key: key, label: label, metrics: [] };
        order.push(key);
      }
      groupsByKey[key].metrics.push(metric);
    });

    return order.map(function (key) { return groupsByKey[key]; });
  }

  // "Good morning, Ana" above the dashboard's title (hidden when there is no
  // first name, so the title is not said twice).
  function setGreeting(title) {
    var node = el('dashboardGreeting');
    if (!node) return;
    var user = (window.api && window.api.user) || (window.Lex && Lex.state && Lex.state.user) || null;
    var line = window.DashboardLayout.greeting(new Date(), user, title);
    node.textContent = line;
    node.hidden = line === title;
  }

  function setBanner(config) {
    var banner = el('dashboardDetailBanner');
    if (!banner) return;
    banner.setAttribute('heading', config.title);
    banner.setAttribute('subtitle', config.subtitle);
    setGreeting(config.title);
  }

  function setBannerForDashboard(dashboard) {
    var banner = el('dashboardDetailBanner');
    if (!banner || !dashboard) return;
    banner.setAttribute('heading', dashboard.name || 'Dashboard');
    banner.setAttribute('subtitle', dashboard.description || '');
    setGreeting(dashboard.name || 'Dashboard');
  }

  function renderDashboardSwitcher() {
    if (!dashboardSwitcherItems.length) return;
    window.TitleSwitcher.render({
      id: 'dashboardLibrarySwitcher',
      placeholder: 'Search dashboards...',
      value: currentDashboardId || '',
      options: [{ value: '', label: 'Dashboard' }].concat(dashboardSwitcherItems.map(function (dashboard) {
        return { value: dashboard.id, label: dashboard.name || 'Dashboard', description: dashboard.description || '' };
      })),
      onPick: function (value) {
        Lex.Nav.go('admin/dashboard-detail.html?id=' + encodeURIComponent(value));
      }
    });
  }

  var switcherPromise = null;

  function loadDashboardSwitcher() {
    if (!switcherPromise) switcherPromise = fetchDashboardSwitcher();
    else renderDashboardSwitcher();
    return switcherPromise;
  }

  async function fetchDashboardSwitcher() {
    dashboardSwitcherLoaded = true;

    try {
      var response = await api.listBIDashboards({ limit: 100, sort: 'name', order: 'asc' });
      var rows = response && Array.isArray(response.data) ? response.data : [];
      dashboardSwitcherItems = rows.filter(function (dashboard) {
        return dashboard && dashboard.id && dashboard.name;
      });
      renderDashboardSwitcher();
    } catch (err) {
      console.warn('[DashboardDetail] Could not load dashboard switcher:', err.message);
    }
  }

  // Breadcrumbs follow the real path (js/shared/insights-breadcrumbs.js);
  // the shell's Back goes to the parent crumb.
  function setCrumbs(items) {
    var breadcrumb = el('dashboardDetailBreadcrumb');
    if (breadcrumb) breadcrumb.items = items;
    var app = document.querySelector ? document.querySelector('lex-app') : null;
    if (app) app.backHref = window.InsightsBreadcrumbs.backHref(items);
  }

  function setActiveType(type) {
    setCrumbs(window.InsightsBreadcrumbs.dashboardDetail({ name: VIEW_CONFIG[type].title, standard: true }));
  }

  function setActiveDashboardBreadcrumb(dashboard) {
    setCrumbs(window.InsightsBreadcrumbs.dashboardDetail({ name: dashboard && dashboard.name ? dashboard.name : 'Dashboard' }));
  }

  function normalizeCardResponse(response) {
    var metrics = [];
    if (response) {
      if (Array.isArray(response.data)) metrics = response.data;
      else if (response.data && Array.isArray(response.data.metrics)) metrics = response.data.metrics;
      else if (Array.isArray(response.metrics)) metrics = response.metrics;
    }

    return {
      metrics: metrics,
      summary: response && response.summary ? response.summary : null,
    };
  }

  // Small muted counts in the header: how many cards have data, in how many groups.
  function renderViewContext(type, metrics, groups) {
    var context = el('dashboardViewContext');
    if (!context) return;

    var groupLabel = groups.length === 1 ? '1 group' : groups.length + ' groups';
    // A tile with no data (a data_state that is not ok) is not populated.
    var populated = metrics.filter(function (metric) { return !window.DataState.isProblem(metric); }).length;
    var metricLabel = populated === 1 ? '1 metric with data' : populated + ' metrics with data';

    context.innerHTML = '<span>' + escapeHtml(metricLabel) + '</span>'
      + '<span>' + escapeHtml(groupLabel) + '</span>';
  }

  function metricMatchesSearch(metric, query) {
    if (!query) return true;
    var haystack = [
      metric.title,
      metric.name,
      metric.metric_key,
      metric.key,
      metric.domain,
      metric.category,
      getGroupLabel(metric, currentDashboardType),
      getMetricMeta(metric, 'audience'),
      getMetricMeta(metric, 'primary_audience'),
      getMetricMeta(metric, 'primaryAudience'),
    ].map(displayText).join(' ').toLowerCase();
    return haystack.indexOf(query) !== -1;
  }

  function getActiveSearchQuery() {
    var search = el('dashboardMetricSearch');
    return String((search && search.value) || activeSearchQuery || '').trim().toLowerCase();
  }

  function syncSearchFromInput(force) {
    var search = el('dashboardMetricSearch');
    var nextValue = search ? search.value || '' : activeSearchQuery || '';
    if (!force && nextValue === lastSearchInputValue && nextValue === activeSearchQuery) {
      return;
    }

    lastSearchInputValue = nextValue;
    activeSearchQuery = nextValue;
    renderMetrics(allDashboardMetrics, currentSummary, currentDashboardType);
  }

  function filterMetrics(metrics, type) {
    var query = getActiveSearchQuery();
    return metrics.filter(function (metric) {
      if (activeTypeFilter !== 'all' && getGroupKey(metric, type) !== activeTypeFilter) {
        return false;
      }
      return metricMatchesSearch(metric, query);
    });
  }

  // Pill tabs across the top: All, then one per group, with counts.
  function renderTypeFilters(groups) {
    var container = el('dashboardTypeFilters');
    if (!container) return;

    function tab(key, label, count) {
      var active = activeTypeFilter === key;
      return '<button class="dash-tab' + (active ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (active ? 'true' : 'false')
        + '" data-dashboard-type-filter="' + escapeHtml(key) + '"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(count) + '</strong></button>';
    }

    container.innerHTML = [tab('all', 'All', allDashboardMetrics.length)].concat(groups.map(function (group) {
      return tab(group.key, group.label, group.metrics.length);
    })).join('');
  }

  function detailRow(label, value) {
    return hasValue(value) ? '<div class="dash-metric-modal__detail"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(displayText(value)) + '</strong></div>' : '';
  }

  function detailBlock(label, value) {
    return hasValue(value) ? '<div class="dash-metric-modal__block"><span>' + escapeHtml(label) + '</span><p>' + escapeHtml(displayText(value)) + '</p></div>' : '';
  }

  // Tiles animate (entrance, count-up, bars) only when new data arrives,
  // not when a search or type filter redraws the same numbers.
  var animateNextRender = false;
  // True while declared cards are being drawn (no section eyebrows).
  var renderingDeclared = false;
  var tileIndex = 0;

  // Nothing to chart for a list card that came back empty.
  var EMPTY_LIST_STATE = {
    data_state: 'insufficient_data',
    data_state_reason: 'There is nothing to show for these dates yet.',
  };

  // item: { role, span } from DashboardLayout.buildLayout (absent when a
  // single card is drawn on its own).
  function cardClass(extra, item) {
    var classes = 'dash-metric-card' + (extra ? ' ' + extra : '');
    if (item && item.role) {
      classes += ' dash-bento__item dash-bento__item--' + item.role;
      if (item.role === 'hero') classes += ' dash-metric-card--hero';
      // Packed spans (DashboardLayout.packRows) at four and two columns.
      if (item.span4) classes += ' dash-span-4-' + item.span4 + ' dash-span-2-' + item.span2;
    }
    if (animateNextRender) {
      tileIndex += 1;
      classes += ' lex-entrance' + (tileIndex <= 5 ? ' lex-entrance-step-' + tileIndex : ' lex-entrance-step-5');
    }
    return classes;
  }

  // One click to the records behind the number: the metric detail page,
  // opened on its source records with the same dates.
  // A layout key can match its card by the last part only (older saved
  // layouts, spec keys); links and detail requests always use the card's
  // own catalog key.
  function catalogKey(key) {
    var metric = declaredIndex && key ? window.DashboardCards.metricFor(declaredIndex, key) : null;
    return (metric && (metric.metric_key || metric.key)) || key;
  }

  // The dates metric detail takes: asOf alone on an as-of report, else the
  // picked range. (Card fetches stay periodEnd only: getMetricCardRequestParams.)
  function detailPeriod() {
    if (asOfMode) return { asOf: currentPeriod.end };
    return { periodStart: currentPeriod.start, periodEnd: currentPeriod.end, compareBy: currentPeriod.compareBy };
  }

  // filters: records filters the table opens with ({ month: '2026-10' }).
  function recordsHref(cardId, filters) {
    var options = currentDashboardId ? { from: 'dashboard', dashboardId: currentDashboardId } : {};
    if (filters) options.filters = filters;
    return window.DashboardPeriod.metricDetailHref(catalogKey(cardId), detailPeriod(), options);
  }

  var RECORDS_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M3 5h18M3 12h18M3 19h18"/></svg>';

  // One card shell: a header row [title][details], the body (the visual,
  // which takes the spare height), and a footer row [the picked period]
  // [See the records]. withRecords is kept for callers; the records link
  // lives in the footer (cardFooter).
  // titleHref: the title opens that page (all of the card's records).
  function cardTop(metric, cardId, withRecords, titleHref) {
    var records = '';
    var titleText = escapeHtml(metric.title || metric.name || humanize(metric.metric_key) || 'Metric');
    // Declared cards (layout.cards) leave out the catalog section eyebrow.
    var eyebrow = renderingDeclared ? ''
      : '<div class="dash-metric-card__eyebrow">' + escapeHtml(getGroupLabel(metric, currentDashboardType)) + '</div>';
    // A declared card names the sources behind its number (metadata.sources)
    // as pills, and may carry a pill and a line beside its title.
    var pills = renderingDeclared ? sourcePillsHtml(metric) : '';
    var pill = metric._pill ? ' <span class="dash-pill">' + escapeHtml(metric._pill) + '</span>' : '';
    var subtitle = metric._subtitle ? '<span class="dash-metric-card__subtitle-inline">' + escapeHtml(metric._subtitle) + '</span>' : '';
    return '<div class="dash-metric-card__top"><div class="dash-metric-card__label' + (pill || subtitle ? ' dash-metric-card__label--inline' : '') + '">'
      + eyebrow
      + (titleHref
        ? '<button type="button" class="dash-metric-card__title dash-metric-card__title-link" data-metric-detail-link="' + escapeHtml(titleHref) + '">' + titleText + '</button>'
        : '<div class="dash-metric-card__title">' + titleText + '</div>')
      + pill + subtitle
      + '</div>'
      + '<div class="dash-metric-card__tools">' + pills + records
      + '<button class="dash-metric-card__info" type="button" aria-label="Metric details" data-metric-info="' + escapeHtml(cardId) + '">i</button>'
      + '</div></div>';
  }

  // The change against the previous period: a chip with an arrow when the
  // server sent a percent, otherwise the older absolute row.
  function deltaHtml(metric) {
    // The server withheld the comparison: its message, never a 0% or a dash.
    var hidden = window.DataState.comparisonNote(metric);
    if (hidden) return hidden;
    var arrow = window.MetricCardView.comparisonArrow(metric.comparison);
    if (arrow) return window.MiniCharts.deltaChip(arrow, 'vs previous period');
    return renderComparison(metric.comparison, metric.format);
  }

  // Every card follows the picked dates, so the footer names the period,
  // plus a small calm badge when the server says the data is stale.
  function periodLine(metric) {
    // The server's own words for the dates, when they say more than a range.
    var words = window.AsOfCards.periodLabel(metric) || metric.period || metric.period_label || currentPeriod.label || 'Current period';
    return '<div class="dash-metric-card__period">' + escapeHtml(words)
      + window.DataState.freshnessBadge(metric) + '</div>';
  }

  // The footer row: the period and the records link.
  function cardFooter(metric, recordsKey, linkLabel) {
    // A report-style dashboard (layout.style 'report') has no card footers:
    // titles still open the records.
    if (renderingDeclared && reportStyle) return '';
    var link = recordsKey
      ? '<button class="dash-metric-card__link dash-card__records" type="button" data-metric-detail-link="' + escapeHtml(recordsHref(recordsKey)) + '">'
        + RECORDS_ICON + '<span>' + escapeHtml(linkLabel || 'See the records') + '</span></button>'
      : '';
    return '<div class="dash-card__footer">' + (metric ? periodLine(metric) : '<span></span>') + link + '</div>';
  }

  function plainNumber(value) {
    return value === null || value === undefined ? window.DataState.EMPTY_VALUE
      : Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function renderListCard(metric, cardId, item) {
    var bars = window.MetricCardView.listBars(metric.value, 12);
    if (bars.empty) {
      return '<article class="' + cardClass('dash-metric-card--waiting', item) + '">' + cardTop(metric, cardId, false)
        + window.DataState.render(EMPTY_LIST_STATE, { calm: true }) + cardFooter(metric, null) + '</article>';
    }
    return '<article class="' + cardClass('dash-metric-card--list', item) + '">' + cardTop(metric, cardId, true)
      + listChartHtml(metric)
      + cardFooter(metric, cardId)
      + '</article>';
  }

  // A list metric's chart (columns, or bars past 12 rows) and its notes.
  function listChartHtml(metric) {
    var bars = window.MetricCardView.listBars(metric.value, 12);
    var allBars = null;
    if (bars.empty) return window.DataState.render(EMPTY_LIST_STATE, { calm: true });
    // The unit: the server's row_format, else the card format.
    var unit = window.MetricCardView.listValueFormat(metric);
    var formatBar = unit === 'number' ? plainNumber : function (n) {
      return n === null ? window.DataState.EMPTY_VALUE : formatMetricCardValue({ value: n, format: unit === 'percent' ? 'percentage' : unit });
    };
    if (!metric.value.some(isPeriodRow) && !bars.paired && !bars.neededPending) {
      // A breakdown of categories: zero rows hidden (they stay in the
      // details), then the top 5 by value, the rest behind "Show N more".
      var full = window.MetricCardView.listBars(metric.value, 100000);
      var top = window.CardVisuals.topRows(full.rows, CARD_ROW_LIMIT);
      // The top rows, and every row behind "Show more" (expandableHtml).
      bars = Object.assign({}, full, { rows: top.rows, hiddenCount: 0, empty: !top.rows.length });
      if (top.hidden > 0) allBars = Object.assign({}, full, { rows: window.CardVisuals.topRows(full.rows, Infinity).rows, hiddenCount: 0 });
      if (bars.empty) return window.DataState.render(EMPTY_LIST_STATE, { calm: true });
    } else if (metric.value.some(isPeriodRow) && metric.value.length <= 62 && !bars.paired) {
      // A series over dates (for example 30 days of form fills): every day a
      // compact column, never a short list under an empty chart area.
      bars = window.MetricCardView.listBars(metric.value, 62);
      bars.series = true;
    } else if (bars.hiddenCount > 0) {
      // More than 12 rows read better as horizontal bars (8 shown, the rest counted).
      bars = window.MetricCardView.listBars(metric.value, 8);
    }
    // Each column opens the records; a "Not mapped" column opens Mappings.
    var listKey = metric.metric_key || metric.key;
    bars.rows.concat(allBars ? allBars.rows : []).forEach(function (row) {
      row.key = listKey;
      if (row.muted && canManageMappings()) row.linkHref = MAPPINGS_PAGE;
    });
    var action = bars.neededPending ? window.DataState.goalAction(metric) : null;
    var pendingNote = bars.neededPending
      ? '<p class="dash-metric-card__list-note">Needed counts appear once a goal is set.'
        + (action ? ' <button type="button" class="lex-data-state__action" data-data-state-action="' + escapeHtml(action.href) + '">' + escapeHtml(action.label) + '</button>' : '')
        + '</p>'
      : '';
    // The y axis reads the list's value format (money, percent or a count).
    var axisKind = window.MetricCardView.listValueFormat(metric);
    var draw = function (model) { return window.MiniCharts.breakdownHtml(model, formatBar, { href: recordsHref, axis: axisKind }); };
    return '<div class="dash-metric-card__chart">' + expandableHtml(draw(bars), allBars ? draw(allBars) : '', allBars ? allBars.rows.length - bars.rows.length : 0) + pendingNote + '</div>';
  }

  // ── Declared cards (layout.cards; js/shared/dashboard-cards.js) ──────
  // A metric the response did not include reads as waiting, like the rest.
  var MISSING_METRIC = {
    data_state: 'insufficient_data',
    data_state_reason: 'This number did not come back for these dates.',
  };
  var declaredIndex = null;

  function metricTitle(metric, key) {
    return (metric && (metric.title || metric.name)) || humanize(String(key || '').split('.').pop());
  }

  function declaredTop(def, key, metric, withRecords, title, titleHref) {
    if (metric) metricInfoById[key] = metric;
    var fromResult = def.options && def.options.title_field && metric ? window.CardVisuals.fieldValue(metric, def.options.title_field) : null;
    var shown = Object.assign({}, metric || { metric_key: key }, { title: (typeof fromResult === 'string' && fromResult) || title || def.title || metricTitle(metric, key),
      _pill: def.options && def.options.pill, _subtitle: def.options && def.options.subtitle });
    return cardTop(shown, key, withRecords, titleHref);
  }

  function waitingChip(metric) {
    var view = window.DataState.view(metric || MISSING_METRIC, { calm: true }) || { title: 'Waiting', reason: '' };
    return '<span class="dash-chip-waiting" title="' + escapeHtml(view.reason) + '">' + escapeHtml(view.title) + '</span>';
  }

  // One detail line: a label (a link to that metric's records when it is
  // a metric) and its value. valueHtml is already escaped. A value that is a
  // sentence rather than a number sits under its label and wraps.
  var DETAIL_LINE_TEXT_LENGTH = 40;
  function detailLine(label, valueHtml, key) {
    var labelHtml = key
      ? '<button type="button" class="dash-lines__label" data-metric-detail-link="' + escapeHtml(recordsHref(key)) + '" title="See the records">' + escapeHtml(label) + '</button>'
      : '<span class="dash-lines__label">' + escapeHtml(label) + '</span>';
    var isText = String(valueHtml || '').replace(/<[^>]*>/g, '').length > DETAIL_LINE_TEXT_LENGTH;
    return '<li class="dash-lines__item' + (isText ? ' dash-lines__item--text' : '') + '">' + labelHtml + '<span class="dash-lines__value">' + valueHtml + '</span></li>';
  }

  // metadata.second_line (for example a cohort rate): a muted line under the value.
  function secondLineHtml(metric) {
    var text = window.MetricCardView.secondLine(metric);
    if (!text) return '';
    // The second line opens the list the server points it at (for example
    // deal data completeness to Deals Missing an Amount).
    var link = window.MetricCardView.secondLineLink(metric);
    var href = link ? recordsHref(link.metricKey) : '';
    return '<p class="dash-metric-card__second-line">'
      + (href ? '<button type="button" class="dash-metric-card__second-link" data-metric-detail-link="' + escapeHtml(href) + '">' + escapeHtml(text) + '</button>' : escapeHtml(text))
      + '</p>';
  }

  function valueBlock(metric) {
    return '<div class="dash-metric-card__result">'
      + '<div class="dash-metric-card__value">' + escapeHtml(formatMetricCardValue(metric)) + '</div>'
      + secondLineHtml(metric)
      + deltaHtml(metric) + '</div>';
  }

  function renderDeclaredGoal(resolved, layoutItem) {
    var def = resolved.def;
    var first = resolved.metrics[0];
    var metric = first.metric;
    var goal = window.DashboardCards.goalFor(metric);
    var main;
    if (first.waiting) {
      main = window.DataState.render(metric || MISSING_METRIC, { calm: true });
    } else if (goal && goal.progress && goal.progress.available) {
      var progress = goal.progress;
      var target = progress.target !== null ? formatMetricCardValue({ value: progress.target, format: metric.format }) : '';
      main = '<div class="dash-metric-card__result dash-metric-card__result--goal">'
        + window.MiniCharts.ringHtml(progress, { value: formatMetricCardValue(metric), target: target })
        + (progress.met ? '<lex-brand-mark class="dash-metric-card__goal-met" animation="success" size="32" label="Goal met"></lex-brand-mark>' : '')
        + '</div>' + deltaHtml(metric);
    } else {
      main = valueBlock(metric) + (goal && goal.progress && !goal.progress.available
        ? '<p class="dash-metric-card__goal-note">' + escapeHtml(goal.progress.note) + '</p>' : '');
    }
    var chipKeys = def.options ? def.options.chips : [];
    var chips = chipKeys.map(function (key) { return chipHtml(key, window.DashboardCards.metricFor(declaredIndex, key)); }).join('');
    var lines = (goal ? goal.details : []).map(function (detail) {
      return detailLine(detail.label, escapeHtml(formatMetricCardValue({ value: detail.value, format: metric.format })), null);
    }).concat(resolved.metrics.slice(1).filter(function (entry) { return chipKeys.indexOf(entry.key) === -1; }).map(function (entry) {
      return detailLine(metricTitle(entry.metric, entry.key),
        entry.waiting ? waitingChip(entry.metric) : escapeHtml(formatMetricCardValue(entry.metric)), entry.key);
    }));
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--goal'), layoutItem) + '">'
      + declaredTop(def, first.key, metric, !first.waiting, window.DashboardCards.compositeTitle(def, resolved.metrics))
      + main
      + (chips ? '<div class="dash-chips">' + chips + '</div>' : '')
      + (lines.length ? '<ul class="dash-lines">' + lines.join('') + '</ul>' : '')
      + cardFooter(metric, first.waiting ? null : first.key)
      + '</article>';
  }

  function renderDeclaredBreakdown(resolved, layoutItem) {
    var def = resolved.def;
    var active = window.DashboardCards.activeVariant(def, variantPicks[def.id]);
    var metric = window.DashboardCards.metricFor(declaredIndex, active.key);
    var toggle = def.variants.length
      ? '<div class="dash-variants" role="group" aria-label="Range">' + def.variants.map(function (variant, i) {
        var on = i === active.index;
        return '<button type="button" class="dash-variants__btn' + (on ? ' is-active' : '') + '" aria-pressed="' + (on ? 'true' : 'false')
          + '" data-dashboard-variant="' + escapeHtml(def.id + '|' + i) + '">' + escapeHtml(variant.label) + '</button>';
      }).join('') + '</div>'
      : '';
    var body;
    if (window.DashboardCards.isWaiting(metric)) body = window.DataState.render(metric || MISSING_METRIC, { calm: true });
    else if (Array.isArray(metric.value)) body = listChartHtml(metric);
    else body = valueBlock(metric);
    return '<article class="' + cardClass('dash-metric-card--list', layoutItem) + '">'
      + declaredTop(def, active.key, metric, !!metric)
      + toggle + body + cardFooter(metric, metric ? active.key : null)
      + '</article>';
  }

  function renderDeclaredGroup(resolved, layoutItem) {
    var def = resolved.def;
    var rows = window.DashboardCards.groupRows(def, declaredIndex);
    var firstOk = resolved.metrics.filter(function (entry) { return !entry.waiting; })[0];
    var chart = window.MiniCharts.groupHtml(rows, {
      funnel: def.chart === 'funnel',
      format: function (row) { return formatMetricCardValue(row.metric); },
      href: recordsHref,
      waitingLabel: function (row) {
        var view = window.DataState.view(row.metric || MISSING_METRIC, { calm: true });
        return view ? view.title : 'Waiting';
      },
    });
    return '<article class="' + cardClass('dash-metric-card--group', layoutItem) + '">'
      + declaredTop(def, def.keys[0], resolved.metrics[0].metric, false, window.DashboardCards.compositeTitle(def, resolved.metrics))
      + '<div class="dash-metric-card__chart">' + chart + '</div>'
      + cardFooter(firstOk ? firstOk.metric : null, null)
      + '</article>';
  }

  function renderDeclaredPair(resolved, layoutItem, captions) {
    var def = resolved.def;
    var halves = resolved.metrics.map(function (entry, i) {
      var caption = captions && captions[i] ? '<span class="dash-compare__relation">' + escapeHtml(captions[i]) + '</span>' : '';
      var value = entry.waiting ? waitingChip(entry.metric)
        : '<span class="dash-pair__value">' + escapeHtml(formatMetricCardValue(entry.metric)) + '</span>' + caption + deltaHtml(entry.metric);
      return '<div class="dash-pair__half">'
        + '<button type="button" class="dash-pair__label" data-metric-detail-link="' + escapeHtml(recordsHref(entry.key)) + '" title="See the records">'
        + escapeHtml(metricTitle(entry.metric, entry.key)) + '</button>' + value + '</div>';
    }).join('');
    var title = window.DashboardCards.compositeTitle(def, resolved.metrics);
    var firstOk = resolved.metrics.filter(function (entry) { return !entry.waiting; })[0];
    return '<article class="' + cardClass('dash-metric-card--pair', layoutItem) + '">'
      + declaredTop(def, def.keys[0], resolved.metrics[0].metric, false, title)
      + '<div class="dash-pair">' + halves + '</div>'
      + (captions ? '<!--compare-extra-->' : '')
      + cardFooter(firstOk ? firstOk.metric : null, null)
      + '</article>';
  }

  // A card drawn from the source rows behind one metric: worklist, timeline
  // or aging. The rows load after the card is on screen; a timeline without
  // dates or aging without ages draws its fallback (a hidden template holds
  // a chart fallback), never an empty chart.
  function rowsSlot(key, visual, def, fallbackHtml) {
    var o = def.options || {};
    return '<div class="dash-worklist mini-spark-slot--loading' + (o.style === 'checklist' ? ' dash-worklist--checklist' : '') + '"'
      + ' data-worklist-key="' + escapeHtml(key) + '" data-rows-visual="' + escapeHtml(visual) + '"'
      + ' data-rows-fallback="' + escapeHtml(o.fallback || 'worklist') + '" data-rows-sort="' + escapeHtml(o.sort || '') + '"></div>'
      + (fallbackHtml ? '<template class="dash-rows-fallback">' + fallbackHtml + '</template>' : '');
  }

  function renderDeclaredWorklist(resolved, layoutItem, visual) {
    var def = resolved.def;
    var entry = resolved.metrics[0];
    // The first lineage caveat, as a short muted note (for example how
    // fresh the bills are).
    var caveats = entry.metric && entry.metric.lineage && Array.isArray(entry.metric.lineage.caveats) ? entry.metric.lineage.caveats : [];
    var caveatNote = caveats.length ? '<p class="dash-card__note">' + escapeHtml(caveats[0]) + '</p>' : '';
    var fallbackHtml = visual !== 'worklist' && def.options.fallback && def.options.fallback !== 'worklist'
      ? seriesChartHtml(resolved, def.options.fallback) : '';
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--worklist'), layoutItem) + '">'
      + declaredTop(def, entry.key, entry.metric, true, def.title || metricTitle(entry.metric, entry.key))
      + valueBlock(entry.metric)
      + rowsSlot(entry.key, visual || 'worklist', def, fallbackHtml)
      + caveatNote
      + cardFooter(entry.metric, entry.key, 'View all')
      + '</article>';
  }

  // ── The visual vocabulary (js/shared/card-visuals.js, mini-charts.js) ──
  function accentClass(def, extra) {
    var accent = def.options && def.options.accent;
    return (extra || '') + (accent ? ' dash-accent dash-accent--' + accent : '');
  }

  function formatWith(format) {
    var kind = String(format || '').toLowerCase();
    if (!kind || kind === 'number' || kind === 'integer') return plainNumber;
    return function (n) { return n === null ? window.DataState.EMPTY_VALUE : formatMetricCardValue({ value: n, format: kind === 'percent' ? 'percentage' : kind }); };
  }

  function formatList(metric) {
    var unit = window.MetricCardView.listValueFormat(metric);
    return unit === 'number' ? plainNumber : function (n) {
      return n === null ? window.DataState.EMPTY_VALUE : formatMetricCardValue({ value: n, format: unit === 'percent' ? 'percentage' : unit });
    };
  }

  // The card's series: the rows of its one list metric, or one row per
  // scalar metric. Each row knows the metric its records live under.
  // metadata.by_person [{ person: { object, id, user_id, label }, label, held,
  // no_show, cancelled, no_outcome, total, show_rate }], or null.
  function byPersonOf(metric, def) {
    // visual_options.rows: a dotted path on the card (metadata.by_person).
    var path = def && def.options && def.options.rows ? def.options.rows : 'metadata.by_person';
    var list = metric;
    path.split('.').forEach(function (part) { list = list && typeof list === 'object' ? list[part] : null; });
    return Array.isArray(list) && list.length ? list : null;
  }

  // One row per person: ranked bars rank by total; columns pair the first two
  // declared series (default held and no_show). Never a rate.
  function byPersonRows(list, def, visual, key, metric) {
    // Series come from the layout, else from the card's metadata.
    var meta = metric && metric.metadata && typeof metric.metadata === 'object' ? metric.metadata : {};
    var metaSeries = Array.isArray(meta.series) ? meta.series.map(String) : [];
    var fromLayout = !!(def.options.series && def.options.series.length);
    var series = fromLayout ? def.options.series : (metaSeries.length ? metaSeries : ['held', 'no_show']);
    var count = function (value) { return value === null || value === undefined || value === '' || !isFinite(Number(value)) ? null : Number(value); };
    var rows = list.map(function (p) {
      var person = p.person && typeof p.person === 'object' ? p.person : null;
      var ref = person && person.id ? { object: person.object || 'person', id: String(person.id) } : null;
      if (ref && person.user_id) ref.user_id = String(person.user_id);
      var label = String(p.label || (person && person.label) || 'Unassigned');
      var row = visual === 'ranked_bars'
        ? { label: label, value: count(p.total), second: null }
        : { label: label, value: count(p[series[0]]), second: series[1] ? count(p[series[1]]) : null,
          values: series.slice(0, 3).map(function (field) { return count(p[field]); }) };
      return Object.assign(row, { key: key, waiting: false, ref: ref, text: plainNumber(row.value) });
    });
    rows.categories = true;
    var declaredLabels = fromLayout ? (def.options.series_labels || []) : (Array.isArray(meta.series_labels) ? meta.series_labels.map(String) : []);
    rows.seriesLabels = visual === 'ranked_bars' ? [] : series.slice(0, 3).map(function (field, i) {
      if (declaredLabels[i]) return declaredLabels[i];
      var text = String(field).split('_').join(' ');
      return text.charAt(0).toUpperCase() + text.slice(1);
    });
    // Three series draw as grouped columns.
    rows.grouped = visual !== 'ranked_bars' && series.length > 2;
    return rows;
  }

  function seriesOf(resolved, visual) {
    var def = resolved.def;
    var first = resolved.metrics[0];
    var people = resolved.metrics.length === 1 ? byPersonOf(first.metric, def) : null;
    if (people) return byPersonRows(people, def, visual, first.key, first.metric);
    if (resolved.metrics.length === 1 && first.metric && Array.isArray(first.metric.value)) {
      // visual_options.value_key: a row field to rank by, with its own
      // value_format (a plain number when none is given).
      var valueKey = def.options.value_key;
      var source = valueKey ? first.metric.value.map(function (r) { return r && typeof r === 'object' ? Object.assign({}, r, { value: r[valueKey] }) : r; }) : first.metric.value;
      var model = window.MetricCardView.listBars(source, 1000);
      // A value inferred from a count field is a plain number: card formats
      // describe value only.
      var fmt = valueKey ? formatWith(def.options.value_format) : (model.inferred ? plainNumber : formatList(first.metric));
      var listRows = model.rows.map(function (row) {
        return { label: row.label, value: row.value, key: first.key, waiting: false, text: fmt(row.value), partial: !!row.partial, ref: row.ref || null, status: row.status || '' };
      });
      // A breakdown of categories (not a series over dates) shows its top
      // rows only (seriesChartHtml).
      listRows.categories = !first.metric.value.some(isPeriodRow);
      return listRows;
    }
    var groupRows = window.DashboardCards.groupRows(def, declaredIndex);
    var labels = window.CardVisuals.shortLabels(groupRows.map(function (row) { return row.label; }));
    return groupRows.map(function (row, i) {
      return { label: labels[i], value: row.value, key: row.key, waiting: row.waiting, metric: row.metric,
        text: row.waiting ? '' : formatMetricCardValue(row.metric), conversionPct: row.conversionPct, pct: row.pct };
    });
  }

  // Grouped columns (up to 3 series per row), on one scale.
  function groupedModel(rows, limit) {
    var max = 0;
    rows.forEach(function (row) { (row.values || []).forEach(function (v) { if (v !== null && v > max) max = v; }); });
    var shown = rows.filter(function (row) { return (row.values || []).some(function (v) { return v !== null && v > 0; }); }).slice(0, limit);
    return {
      empty: !shown.length,
      grouped: true,
      seriesLabels: rows.seriesLabels,
      hiddenCount: 0,
      rows: shown.map(function (row) {
        return { label: row.label, values: row.values, key: row.key, ref: row.ref || null,
          pcts: row.values.map(function (v) { return v !== null && v > 0 && max > 0 ? Math.round((v / max) * 1000) / 10 : 0; }) };
      }),
    };
  }

  var PERIOD_FIELDS = ['period_start', 'week_start', 'month_start', 'period', 'week', 'month', 'date', 'day'];

  function isPeriodRow(row) {
    return !!(row && typeof row === 'object' && PERIOD_FIELDS.some(function (key) { return row[key] !== undefined && row[key] !== null && row[key] !== ''; }));
  }

  // A card shows its top rows; the rest wait behind "Show N more".
  var CARD_ROW_LIMIT = 5;

  // The top chart, with the full chart behind a "Show N more" button that
  // swaps them (the card grows to fit). Drawn twice so each chart keeps its
  // own scale. No hidden rows: the top chart alone.
  function expandableHtml(topHtml, allHtml, hidden) {
    if (!(hidden > 0) || !allHtml) return topHtml;
    return '<div class="dash-expand">'
      + '<div class="dash-expand__top">' + topHtml + '</div>'
      + '<div class="dash-expand__all" hidden>' + allHtml + '</div>'
      + '<button type="button" class="dash-expand__toggle" data-expand-toggle aria-expanded="false" data-more="' + escapeHtml('Show ' + hidden + ' more') + '">'
      + escapeHtml('Show ' + hidden + ' more') + '</button></div>';
  }

  function toggleExpand(button) {
    var box = button.closest('.dash-expand');
    if (!box) return;
    var open = button.getAttribute('aria-expanded') !== 'true';
    box.querySelector('.dash-expand__top').hidden = open;
    box.querySelector('.dash-expand__all').hidden = !open;
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    button.textContent = open ? 'Show less' : button.getAttribute('data-more');
  }

  function waitingTitle(row) {
    var view = window.DataState.view((row && row.metric) || MISSING_METRIC, { calm: true });
    return view ? view.title : 'Waiting';
  }

  // Columns from a series (the fallback and group "columns" visual).
  function seriesColumnsModel(rows, labels) {
    var shown = rows.filter(function (row) { return !row.waiting; });
    var max = 0;
    shown.forEach(function (row) {
      if (row.value !== null && row.value > max) max = row.value;
      if (row.second !== null && row.second !== undefined && row.second > max) max = row.second;
    });
    var pct = function (v) { return v !== null && v !== undefined && v > 0 && max > 0 ? Math.round((v / max) * 1000) / 10 : 0; };
    var paired = shown.some(function (row) { return row.second !== null && row.second !== undefined; });
    return {
      empty: !shown.length,
      rows: shown.map(function (row) {
        var second = row.second === undefined ? null : row.second;
        return { label: row.label, value: row.value, second: second, pct: pct(row.value), secondPct: second === null ? null : pct(second), key: row.key,
          partial: !!row.partial, ref: row.ref || null };
      }),
      paired: paired,
      seriesLabels: paired ? (labels && labels.length === 2 ? labels : ['Actual', 'Needed']) : [],
      hiddenCount: 0,
    };
  }

  function seriesChartHtml(resolved, visual) {
    var rows = seriesOf(resolved, visual);
    var textOf = function (row) { return row.text; };
    var byValue = {};
    rows.forEach(function (row) { byValue[row.value] = row.text; });
    if (visual === 'donut') {
      var centreKey = resolved.def.options.centre_key;
      var centreMetric = centreKey ? window.DashboardCards.metricFor(declaredIndex, centreKey) : null;
      var donut = window.CardVisuals.donutModel(rows);
      if (!donut) return window.DataState.render(EMPTY_LIST_STATE, { calm: true });
      // The centre: the named total metric, else the sum in the series' unit.
      var first = resolved.metrics[0].metric;
      // No summed centre for rates or averages.
      var totalText = first && window.MetricCardView.listHasNoTotal(first) ? ''
        : (first && Array.isArray(first.value) ? formatList(first)(donut.total)
          : formatMetricCardValue({ value: donut.total, format: first && first.format }));
      return window.MiniCharts.donutHtml(donut, {
        centre: centreMetric && !window.DashboardCards.isWaiting(centreMetric) ? formatMetricCardValue(centreMetric) : totalText,
        centreLabel: centreMetric ? metricTitle(centreMetric, centreKey) : 'Total',
        format: function (v) { return byValue[v] !== undefined ? byValue[v] : String(v); },
        href: recordsHref,
      });
    }
    if (visual === 'ranked_bars') {
      // Many rows: the top 5 by value, zero rows hidden, the rest behind "Show N more".
      var rankedTop = rows.categories ? window.CardVisuals.topRows(rows, CARD_ROW_LIMIT) : { rows: rows, hidden: 0 };
      var drawRanked = function (list) {
        return window.MiniCharts.rankedHtml(window.CardVisuals.rankedModel(list), {
          format: textOf, href: recordsHref, initials: resolved.def.options.initials, waitingLabel: waitingTitle,
        });
      };
      return expandableHtml(drawRanked(rankedTop.rows), rankedTop.hidden > 0 ? drawRanked(window.CardVisuals.topRows(rows, Infinity).rows) : '', rankedTop.hidden);
    }
    if (visual === 'stacked_bar') {
      var labels = resolved.def.options.series_labels;
      var parts = rows.map(function (row, i) { return Object.assign({}, row, { label: labels[i] || row.label }); });
      var stacked = window.CardVisuals.stackedModel(parts);
      return stacked ? window.MiniCharts.stackedHtml(stacked, { href: recordsHref, format: function (v) { return byValue[v] !== undefined ? byValue[v] : String(v); } })
        : window.DataState.render(EMPTY_LIST_STATE, { calm: true });
    }
    if (visual === 'funnel') {
      return window.MiniCharts.groupHtml(rows, { funnel: true, format: textOf, href: recordsHref, waitingLabel: waitingTitle });
    }
    // columns and paired_columns; a breakdown of many categories shows its
    // top 5, the rest behind "Show N more".
    if (rows.grouped) {
      var groupedTop = groupedModel(rows, CARD_ROW_LIMIT);
      var groupedAll = groupedModel(rows, Infinity);
      var drawGrouped = function (m) { return window.MiniCharts.breakdownHtml(m, plainNumber, { href: recordsHref }); };
      return expandableHtml(drawGrouped(groupedTop), drawGrouped(groupedAll), groupedAll.rows.length - groupedTop.rows.length);
    }
    var labelsFor = rows.seriesLabels && rows.seriesLabels.length ? rows.seriesLabels : resolved.def.options.series_labels;
    var columnTop = rows.categories ? window.CardVisuals.topRows(rows, CARD_ROW_LIMIT) : { rows: rows, hidden: 0 };
    var model = seriesColumnsModel(columnTop.rows, labelsFor);
    // A series over dates draws every point as a compact column.
    if (rows.categories === false) model.series = true;
    if (model.empty) return window.DataState.render(EMPTY_LIST_STATE, { calm: true });
    var columnText = function (n) { return byValue[n] !== undefined ? byValue[n] : plainNumber(n); };
    var allColumns = columnTop.hidden > 0 ? seriesColumnsModel(window.CardVisuals.topRows(rows, Infinity).rows, labelsFor) : null;
    return expandableHtml(window.MiniCharts.breakdownHtml(model, columnText, { href: recordsHref }),
      allColumns ? window.MiniCharts.breakdownHtml(allColumns, columnText, { href: recordsHref }) : '', columnTop.hidden);
  }

  function seriesCard(resolved, layoutItem, visual) {
    var def = resolved.def;
    // One number and no rows to draw (the rows path is empty): a stat, not a
    // chart with one bar.
    var only = resolved.metrics.length === 1 ? resolved.metrics[0].metric : null;
    if (only && !window.DashboardCards.isWaiting(only) && !Array.isArray(only.value) && !byPersonOf(only, def)) {
      return heroOrStat(resolved, layoutItem, 'stat');
    }
    var firstOk = resolved.metrics.filter(function (entry) { return !entry.waiting; })[0];
    var single = resolved.metrics.length === 1;
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--chart'), layoutItem) + '">'
      + declaredTop(def, def.keys[0], resolved.metrics[0].metric, single, window.DashboardCards.compositeTitle(def, resolved.metrics))
      + '<div class="dash-metric-card__chart">' + seriesChartHtml(resolved, visual) + '</div>'
      + cardFooter(firstOk ? firstOk.metric : null, single ? def.keys[0] : null)
      + '</article>';
  }

  // Two list metrics side by side by label (new and closed by service).
  function renderPairedColumns(resolved, layoutItem) {
    var def = resolved.def;
    // A per-person rollup (visual_options.rows, else metadata.by_person) draws
    // paired or grouped columns per person.
    if (resolved.metrics.length === 1 && byPersonOf(resolved.metrics[0].metric, def)) return seriesCard(resolved, layoutItem, 'paired_columns');
    // The two lists: metric_keys_override (the spec), else the card's own
    // keys when both are list metrics (the saved dashboards).
    var listKeys = def.options.metric_keys_override.length ? def.options.metric_keys_override : def.keys;
    var lists = listKeys.map(function (key) { return { key: key, metric: window.DashboardCards.metricFor(declaredIndex, key) }; });
    var usable = lists.length === 2 && lists.every(function (l) { return l.metric && !window.DashboardCards.isWaiting(l.metric) && Array.isArray(l.metric.value); });
    if (!usable) {
      var one = resolved.metrics[0];
      if (resolved.metrics.length === 1 && one.metric && Array.isArray(one.metric.value)) return renderDeclaredBreakdown(resolved, layoutItem);
      return seriesCard(resolved, layoutItem, 'columns');
    }
    var rows = window.CardVisuals.pairedSeries(lists[0].metric.value, lists[1].metric.value).map(function (row) {
      return Object.assign(row, { key: lists[0].key });
    });
    var model = seriesColumnsModel(rows, def.options.series_labels);
    var chips = def.options.headline_keys.map(function (key) {
      var metric = window.DashboardCards.metricFor(declaredIndex, key);
      return chipHtml(key, metric);
    }).join('');
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--chart'), layoutItem) + '">'
      + declaredTop(def, lists[0].key, lists[0].metric, false, window.DashboardCards.compositeTitle(def, resolved.metrics))
      + (chips ? '<div class="dash-chips">' + chips + '</div>' : '')
      + '<div class="dash-metric-card__chart">' + window.MiniCharts.breakdownHtml(model, plainNumber, { href: recordsHref }) + '</div>'
      + cardFooter(lists[0].metric, null)
      + '</article>';
  }

  // A small labelled value that opens its metric's records.
  function chipHtml(key, metric) {
    var value = window.DashboardCards.isWaiting(metric) ? waitingChip(metric) : '<strong>' + escapeHtml(formatMetricCardValue(metric)) + '</strong>';
    return '<button type="button" class="dash-chip" data-metric-detail-link="' + escapeHtml(recordsHref(key)) + '">'
      + '<span>' + escapeHtml(metricTitle(metric, key)) + '</span>' + value + '</button>';
  }

  function appendToCard(html, extra) {
    if (!extra) return html;
    // Extra content goes above the footer row when the card has one.
    var footer = html.lastIndexOf('<div class="dash-card__footer">');
    if (footer !== -1) return html.slice(0, footer) + extra + html.slice(footer);
    var end = html.lastIndexOf('</article>');
    return end === -1 ? html : html.slice(0, end) + extra + html.slice(end);
  }

  function heroOrStat(resolved, layoutItem, visual) {
    var def = resolved.def;
    var entry = resolved.metrics[0];
    var o = def.options;
    var extra = '';
    if (o.inner === 'gauge' || visual === 'gauge') {
      // On the hero the big number already says the value; the dial sits beside it.
      extra += window.MiniCharts.gaugeHtml(window.CardVisuals.gaugeModel(entry.metric.value), visual === 'hero' ? '' : formatMetricCardValue(entry.metric));
    }
    if (o.unit && visual !== 'gauge') {
      var text = formatMetricCardValue(entry.metric);
      // The server's text already carries its unit, singular or plural
      // ("1 case", "3 cases"): only add the layout unit when neither form is there.
      var unitWord = o.unit.toLowerCase();
      var singular = unitWord.length > 1 && unitWord.charAt(unitWord.length - 1) === 's' ? unitWord.slice(0, -1) : unitWord;
      if (String(text).toLowerCase().indexOf(singular) === -1) extra += '<p class="dash-metric-card__unit">' + escapeHtml(o.unit) + '</p>';
    }
    if (o.benchmark) extra += '<p class="dash-metric-card__benchmark">Benchmark: ' + escapeHtml(o.benchmark) + '</p>';
    if (o.badge_key) extra += '<div class="dash-chips">' + chipHtml(o.badge_key, window.DashboardCards.metricFor(declaredIndex, o.badge_key)) + '</div>';
    var lines = o.detail.map(function (key) {
      var metric = window.DashboardCards.metricFor(declaredIndex, key);
      return detailLine(metricTitle(metric, key), window.DashboardCards.isWaiting(metric) ? waitingChip(metric) : escapeHtml(formatMetricCardValue(metric)), key);
    });
    // Fields of the card's own metric the layout names (visual_options.summary).
    lines = lines.concat(o.summary.map(function (field) {
      return detailLine(field.label, escapeHtml(cellText(window.CardVisuals.fieldValue(entry.metric, field.field), field.format)), null);
    }));
    if (lines.length) extra += '<ul class="dash-lines">' + lines.join('') + '</ul>';
    var item = Object.assign({}, layoutItem, { role: visual === 'hero' ? 'hero' : layoutItem.role });
    // The declared card title wins over the catalog title.
    var html = renderMetricCard(def.title ? Object.assign({}, entry.metric, { title: def.title }) : entry.metric, item);
    if (visual === 'gauge') {
      // The dial replaces the big number on a gauge card.
      html = html.replace('dash-metric-card--kpi', 'dash-metric-card--kpi dash-metric-card--gauge');
    }
    if (o.inner === 'gauge' && visual === 'hero') html = html.replace('dash-metric-card--hero', 'dash-metric-card--hero dash-metric-card--hero-gauge');
    return appendToCard(html, extra);
  }

  // A link card: the server's headline, else the number with what it
  // counts and its dates; then what the report holds and "See the report",
  // which opens the target report as of this dashboard's end day.
  function renderLinkCard(resolved, layoutItem) {
    var def = resolved.def;
    var entry = resolved.metrics[0];
    var metric = entry.metric;
    var link = linkFor(resolved);
    var body = link.headline
      ? '<p class="dash-link-card__headline">' + escapeHtml(link.headline) + '</p>'
      : '<div class="dash-metric-card__result"><div class="dash-metric-card__value">' + escapeHtml(formatMetricCardValue(metric)) + '</div></div>'
        + '<p class="dash-link-card__label">' + escapeHtml(metricTitle(metric, entry.key)) + '</p>'
        + periodLine(metric);
    var day = linkDayText(currentPeriod.end);
    // The target report's own description fills in once the report list
    // has loaded (fillLinkNotes); until then, a plain line.
    loadDashboardSwitcher().then(function () { setTimeout(fillLinkNotes, 0); });
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--link'), layoutItem) + '">'
      + declaredTop(def, entry.key, metric, false)
      + body
      + '<p class="dash-link-card__note" data-link-note-slug="' + escapeHtml(link.slug) + '" data-link-note-id="' + escapeHtml(link.dashboardId) + '">'
      + escapeHtml('Opens the full report' + (day ? ' as of ' + day : '') + '.') + '</p>'
      + '<div class="dash-link-card__actions"><lex-btn variant="secondary" size="sm" data-report-target="' + escapeHtml(link.slug) + '" data-report-dashboard="' + escapeHtml(link.dashboardId) + '">See the report</lex-btn></div>'
      + '</article>';
  }

  // A link card's note: the target report's description, when it has one.
  function fillLinkNotes() {
    document.querySelectorAll('[data-link-note-slug]').forEach(function (node) {
      var slug = node.getAttribute('data-link-note-slug');
      var id = node.getAttribute('data-link-note-id');
      var target = dashboardSwitcherItems.filter(function (item) {
        return id ? item.id === id : window.AsOfCards.dashboardSlug(item) === slug;
      })[0];
      if (target && target.description) node.textContent = String(target.description);
    });
  }

  // "Nov 29, 2026" for a day, else ''.
  function linkDayText(day) {
    return LanaTime.formatDay(day ? String(day).substring(0, 10) : '');
  }


  // Opens a report by its id, or by its slug through the dashboard list.
  async function openReportTarget(slug, dashboardId) {
    var id = dashboardId;
    if (!id && slug) {
      await loadDashboardSwitcher();
      var match = dashboardSwitcherItems.filter(function (item) { return window.AsOfCards.dashboardSlug(item) === slug; })[0];
      id = match ? match.id : '';
    }
    if (!id) {
      if (window.Lex && Lex.Toast) Lex.Toast.error('Could not find that report.');
      return;
    }
    Lex.Nav.go(window.AsOfCards.targetHref(id, currentPeriod.end));
  }

  // Month bars (metadata.by_month): the headline total, what the months
  // count, and one bar per month ("Older" first). A bar opens that month's
  // records; the title opens all of them.
  function renderMonthBars(resolved, layoutItem) {
    var def = resolved.def;
    var entry = resolved.metrics[0];
    var metric = entry.metric;
    var months = metric ? window.AsOfCards.byMonth(metric) : null;
    if (!months) return metric && !Array.isArray(metric.value) ? heroOrStat(resolved, layoutItem, 'stat') : seriesCard(resolved, layoutItem, 'columns');
    var cardFormat = metric.value_format || (metric.metadata && metric.metadata.value_format) || metric.row_format || '';
    var unit = window.AsOfCards.monthUnit(metric);
    // An average card: bars are the averages (never a count), and nothing
    // is summed; the headline is the server's value.
    var average = window.AsOfCards.isAverage(metric);
    var heights = months.map(function (item) { return item.value !== null ? item.value : (average ? 0 : (item.count || 0)); });
    var max = Math.max.apply(null, heights.concat([0]));
    var ticks = window.AsOfCards.monthTicks(months);
    // The y axis: the amounts' format (or an average's unit), else counts.
    var hasAmounts = months.some(function (item) { return item.value !== null; });
    var monthAxis = hasAmounts ? (months.filter(function (item) { return item.format; }).map(function (item) { return item.format; })[0] || cardFormat || 'number') : 'number';
    var rows = months.map(function (item, i) {
      var money = formatWith(item.format || cardFormat);
      var height = heights[i];
      return { label: item.label, value: height, second: null, secondPct: 0,
        pct: height > 0 && max > 0 ? Math.round((height / max) * 1000) / 10 : 0,
        valueText: item.value !== null ? money(item.value) : (average ? window.DataState.EMPTY_VALUE : plainNumber(item.count)),
        tick: ticks[i],
        tip: window.AsOfCards.monthTip(item, money, unit, average),
        linkHref: recordsHref(entry.key, (function () { var f = {}; f[window.AsOfCards.MONTH_FIELD] = item.month; return f; })()) };
    });
    var subtitle = window.AsOfCards.monthSubtitle(metric);
    var unplacedFilter = {};
    unplacedFilter[window.AsOfCards.MONTH_FIELD] = window.AsOfCards.UNPLACED_FILTER;
    var unplaced = window.AsOfCards.unplacedNote(metric, formatWith(cardFormat), average);
    var unplacedHtml = unplaced
      ? '<p class="dash-month-note"><button type="button" class="dash-month-note__link" data-metric-detail-link="' + escapeHtml(recordsHref(entry.key, unplacedFilter)) + '">' + escapeHtml(unplaced) + '</button></p>'
      : '';
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--chart'), layoutItem) + '">'
      + declaredTop(def, entry.key, metric, true, null, recordsHref(entry.key))
      + valueBlock(metric)
      + (subtitle ? '<p class="dash-metric-card__subtitle">' + escapeHtml(subtitle) + '</p>' : '')
      // All-zero months: one line, not a row of 0s.
      + (max > 0
        ? '<div class="dash-metric-card__chart">' + window.MiniCharts.columnsHtml({ rows: rows, paired: false, seriesLabels: [], allLabels: true }, plainNumber, { axis: monthAxis }) + '</div>'
        : '<p class="dash-month-empty">' + escapeHtml(window.AsOfCards.monthEmptyText(metric)) + '</p>')
      + unplacedHtml
      + cardFooter(metric, entry.key)
      + '</article>';
  }

  function renderBullet(resolved, layoutItem) {
    var def = resolved.def;
    var first = resolved.metrics[0];
    var goal = window.DashboardCards.goalFor(first.metric);
    var last = resolved.metrics.length > 1 ? resolved.metrics[resolved.metrics.length - 1] : null;
    var target = goal && goal.progress && goal.progress.target !== null ? goal.progress.target
      : (last && !last.waiting ? Number(last.metric.value) : null);
    var model = first.waiting ? null : window.CardVisuals.bulletModel(first.metric.value, target);
    if (!model) return renderDeclaredGoal(resolved, layoutItem);
    var fmt = function (v) { return formatMetricCardValue({ value: v, format: first.metric.format }); };
    var lines = resolved.metrics.slice(1, last ? -1 : undefined).map(function (entry) {
      return detailLine(metricTitle(entry.metric, entry.key), entry.waiting ? waitingChip(entry.metric) : escapeHtml(formatMetricCardValue(entry.metric)), entry.key);
    });
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--goal'), layoutItem) + '">'
      + declaredTop(def, first.key, first.metric, true, window.DashboardCards.compositeTitle(def, resolved.metrics))
      + valueBlock(first.metric)
      + window.MiniCharts.bulletHtml(model, { actual: fmt(first.metric.value), goal: fmt(target), gap: fmt(Math.abs(model.gap)) })
      + (lines.length ? '<ul class="dash-lines">' + lines.join('') + '</ul>' : '')
      + cardFooter(first.metric, first.key)
      + '</article>';
  }

  // The ratio line says what it divides by. Two counts read "8 of 15 showed (53%)", since
  // the share is the second count out of the first; money or rates keep "53% per client".
  function isCountMetric(metric) {
    var format = metric && metric.format;
    if (format && typeof format === 'object') format = format.type || format.style;
    format = String(format || 'number').toLowerCase();
    var value = Number(metric && metric.value);
    return (format === 'number' || format === 'integer' || format === 'count') && isFinite(value) && Math.floor(value) === value;
  }

  function ratioText(whole, part, pct, relation) {
    var share = Math.round(pct) + '%';
    if (!isCountMetric(whole) || !isCountMetric(part)) return share + ' ' + relation;
    var line = formatMetricCardValue(part) + ' of ' + formatMetricCardValue(whole) + (relation ? ' ' + relation : '') + ' (' + share + ')';
    // Booked meetings with no outcome recorded yet (metadata.no_outcome_count) explain the gap.
    var open = Number(whole && whole.metadata && whole.metadata.no_outcome_count);
    return isFinite(open) && open > 0 ? line + '. ' + plainNumber(open) + (open === 1 ? ' has' : ' have') + ' no outcome yet' : line;
  }

  function renderCompare(resolved, layoutItem) {
    var def = resolved.def;
    // The relation reads under the second value ("$305 per new client").
    var html = renderDeclaredPair(resolved, layoutItem, ['', def.options.relation]);
    var a = resolved.metrics[0];
    var b = resolved.metrics[1];
    var extra = '';
    if (def.options.ratio_bar && a && b && !a.waiting && !b.waiting) {
      var ratio = window.CardVisuals.compareModel(a.metric.value, b.metric.value);
      if (ratio.ratioPct !== null) {
        extra += '<div class="dash-compare__ratio"><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">'
          + '<rect class="dash-compare__ratio-track" x="0" y="0" width="100" height="8"></rect>'
          + '<rect class="dash-compare__ratio-fill" x="0" y="0" width="' + ratio.ratioPct + '" height="8"></rect></svg>'
          + '<span>' + escapeHtml(ratioText(a.metric, b.metric, ratio.ratioPct, def.options.relation)) + '</span></div>';
      }
    }
    html = html.replace('dash-metric-card--pair', accentClass(def, 'dash-metric-card--pair'));
    return html.replace('<!--compare-extra-->', extra);
  }

  // Every row adds up to the column count (four, or two when narrow), so
  // no grid cell is ever empty; a card alone in its row spans it all.
  function withSpans(items) {
    // A hero in a calm state takes its own short row (full width), so it
    // never stretches into a tall, mostly empty green card.
    items = items.map(function (item) {
      return item.role === 'hero' && item.resolved && item.resolved.state === 'waiting' ? Object.assign({}, item, { span: 4 }) : item;
    });
    var four = window.DashboardLayout.packRows(items, 4);
    var two = window.DashboardLayout.packRows(items, 2);
    return items.map(function (item, i) {
      return Object.assign({}, item, { span4: four[i].span, span2: two[i].span });
    });
  }

  // ── Masonry (DashboardLayout.masonryPlan) ──────────────────────
  // Each chapter's cards flow into columns: a card takes the shortest
  // column and keeps its own height. The first paint uses estimated
  // heights; relayoutMasonry measures and re-flows once it is on screen.
  function masonryHtml(items, renderItem, columns) {
    var units = window.DashboardLayout.masonryUnits(items.map(function (item) { return { span: item.span, full: item.full }; }));
    var unitHtml = units.map(function (unit, k) {
      return '<div class="dash-masonry__unit' + (unit.items.length > 1 ? ' dash-masonry__unit--pair' : '') + '" data-masonry-unit="' + k + '">'
        + unit.items.map(function (i) { return renderItem(items[i]); }).join('') + '</div>';
    });
    var plan = window.DashboardLayout.masonryPlan(units.map(function (unit) {
      return { full: unit.full, height: Math.max.apply(null, unit.items.map(function (i) { return window.DashboardLayout.estimateHeight(items[i]); })) };
    }), columns);
    return '<div class="dash-masonry dash-masonry--cols-' + columns + '" data-masonry data-masonry-plan="' + escapeHtml(JSON.stringify(plan)) + '">'
      + masonryBlocksHtml(plan, unitHtml) + '</div>';
  }

  function masonryBlocksHtml(plan, unitHtml) {
    return plan.map(function (block) {
      if (block.full) return '<div class="dash-masonry__full">' + unitHtml[block.unit] + '</div>';
      return '<div class="dash-masonry__row">' + block.columns.map(function (col) {
        return '<div class="dash-masonry__col">' + col.map(function (k) { return unitHtml[k]; }).join('') + '</div>';
      }).join('') + '</div>';
    }).join('');
  }

  function masonryColumnsFor(grid) {
    return window.DashboardLayout.masonryColumns(grid && grid.clientWidth);
  }

  // Measures every unit and moves it to its column when the plan changed
  // (a different width, or real heights unlike the estimates).
  function relayoutMasonry(grid) {
    if (!grid || typeof grid.querySelectorAll !== 'function') return;
    var columns = masonryColumnsFor(grid);
    Array.prototype.forEach.call(grid.querySelectorAll('[data-masonry]'), function (section) {
      var units = Array.prototype.slice.call(section.querySelectorAll('[data-masonry-unit]'))
        .filter(function (unit) { return unit.parentNode && unit.parentNode.closest && unit.parentNode.closest('[data-masonry]') === section; })
        .sort(function (a, b) { return Number(a.getAttribute('data-masonry-unit')) - Number(b.getAttribute('data-masonry-unit')); });
      if (!units.length) return;
      var current = JSON.parse(section.getAttribute('data-masonry-plan') || '[]');
      var plan = window.DashboardLayout.masonryPlan(units.map(function (unit, k) {
        var full = current.some(function (block) { return block.full && block.unit === k; });
        return { full: full, height: unit.offsetHeight };
      }), columns);
      var text = JSON.stringify(plan);
      if (text === section.getAttribute('data-masonry-plan')) return;
      var doc = section.ownerDocument;
      var fragment = doc.createDocumentFragment();
      plan.forEach(function (block) {
        if (block.full) {
          var full = doc.createElement('div');
          full.className = 'dash-masonry__full';
          full.appendChild(units[block.unit]);
          fragment.appendChild(full);
          return;
        }
        var row = doc.createElement('div');
        row.className = 'dash-masonry__row';
        block.columns.forEach(function (col) {
          var column = doc.createElement('div');
          column.className = 'dash-masonry__col';
          col.forEach(function (k) { column.appendChild(units[k]); });
          row.appendChild(column);
        });
        fragment.appendChild(row);
      });
      section.innerHTML = '';
      section.appendChild(fragment);
      section.setAttribute('data-masonry-plan', text);
      section.className = 'dash-masonry dash-masonry--cols-' + columns;
    });
  }

  // The declared card behind each info button (any of its keys), for the
  // "How this card works" panel.
  var cardInfoByKey = {};

  // Settings > Mappings, where a firm maps its case and appointment types.
  var MAPPINGS_PAGE = 'settings-v2.html#mappings';

  // Settings > Mappings is for admins and org admins, and only while value
  // mappings are on for the firm (DataState.canOpenMappings); nobody else
  // gets a link into it.
  function canManageMappings() {
    return window.DataState.canOpenMappings();
  }

  // "42 matters are not mapped to a service yet" with a link, from the
  // first metric on the card that reports mapping_coverage.
  // Muted lines above a card's footer: the mapping caveat, and decided
  // records nobody owns (metadata.unassigned on Team Member Conversion).
  function cardNotesHtml(metrics, skipHeadline) {
    // The card's headline and callouts (metadata), from its first metric
    // that has them: up to 3 callouts, the rest behind "Show more". A link
    // card already shows the headline as its main line (skipHeadline).
    var text = { headline: '', callouts: [] };
    for (var k = 0; k < metrics.length && !text.headline && !text.callouts.length; k += 1) {
      if (metrics[k]) text = window.MetricCardView.cardText(metrics[k]);
    }
    if (skipHeadline) text = { headline: '', callouts: text.callouts };
    var list = function (items) { return '<ul class="dash-callouts">' + items.map(function (c) { return '<li>' + escapeHtml(c) + '</li>'; }).join('') + '</ul>'; };
    var textHtml = (text.headline ? '<p class="dash-card__headline">' + escapeHtml(text.headline) + '</p>' : '')
      + (text.callouts.length ? list(text.callouts.slice(0, 3)) : '')
      + (text.callouts.length > 3 ? '<details class="dash-callouts__more"><summary>Show more</summary>' + list(text.callouts.slice(3)) + '</details>' : '');
    var unassigned = '';
    for (var i = 0; i < metrics.length && !unassigned; i += 1) {
      unassigned = metrics[i] ? window.MetricCardView.unassignedNote(metrics[i]) : '';
    }
    return textHtml + coverageHtml(metrics) + stageCoverageHtml(metrics) + (unassigned ? '<p class="dash-card__note">' + escapeHtml(unassigned) + '</p>' : '');
  }

  // Stage counts say how many matters have a stage at all (metadata.stage_coverage
  // { with_stage, total }), so "0" with no stages set does not read as "none in progress".
  function stageCoverageText(metrics) {
    for (var i = 0; i < metrics.length; i += 1) {
      var c = metrics[i] && metrics[i].metadata && metrics[i].metadata.stage_coverage;
      var total = c ? Number(c.total) : NaN;
      var withStage = c ? Number(c.with_stage) : NaN;
      if (isFinite(total) && total > 0 && isFinite(withStage)) {
        return plainNumber(withStage) + ' of ' + plainNumber(total) + (total === 1 ? ' matter has' : ' matters have') + ' a stage.';
      }
    }
    return '';
  }

  function stageCoverageHtml(metrics) {
    var text = stageCoverageText(metrics);
    return text ? '<p class="dash-card__note">' + escapeHtml(text) + '</p>' : '';
  }

  function coverageHtml(metrics) {
    var model = window.SettingsMappingsModel;
    if (!model) return '';
    for (var i = 0; i < metrics.length; i += 1) {
      // The server sends mapping_coverage on the card or under metadata
      // ({ mapped, not_mapped, unlinked }); the caveat counts not_mapped.
      var metric = metrics[i];
      var coverage = metric ? (metric.mapping_coverage || (metric.metadata && metric.metadata.mapping_coverage) || null) : null;
      var text = coverage ? model.coverageCaveat(coverage) : null;
      if (text) {
        return '<p class="dash-card__caveat">' + escapeHtml(text) + '.' + (canManageMappings()
          ? ' <a href="#" class="dash-card__caveat-link" data-metric-detail-link="' + escapeHtml(MAPPINGS_PAGE) + '">Map them</a>' : '') + '</p>';
      }
    }
    return '';
  }

  // A table card: the numbers the layout names above (visual_options.summary),
  // then one row per server row with the declared columns
  // (visual_options.columns). Without rows or columns it is a list card.
  function cellText(value, format) {
    if (format === 'text') return value === null || value === undefined || value === '' ? window.DataState.EMPTY_VALUE : displayText(value);
    var n = value === null || value === undefined || value === '' ? null : Number(value);
    return formatWith(format)(n !== null && isFinite(n) ? n : null);
  }

  // A body taller than max_height scrolls (steps of 80 px, 240 to 640).
  function scrollClass(maxHeight) {
    if (!maxHeight) return '';
    var step = Math.min(640, Math.max(240, Math.round(maxHeight / 80) * 80));
    return ' dash-table__wrap--scroll dash-table__wrap--h' + step;
  }

  // Rows by kind (total, child, muted, note) and cells by tone.
  function tableHtml(model, maxHeight) {
    var head = model.columns.map(function (column) {
      return '<th scope="col" class="dash-table__head' + (column.numeric ? ' dash-table__cell--number' : '') + '">' + escapeHtml(column.label) + '</th>';
    }).join('');
    var body = model.rows.map(function (row) {
      var rowClass = 'dash-table__row' + (row.kind ? ' dash-table__row--' + row.kind : '');
      if (row.kind === 'note') {
        return '<tr class="' + rowClass + '"><td class="dash-table__cell" colspan="' + model.columns.length + '">' + escapeHtml(row.text) + '</td></tr>';
      }
      return '<tr class="' + rowClass + '">' + row.cells.map(function (cell, i) {
        var tag = i === 0 ? 'th scope="row"' : 'td';
        var close = i === 0 ? 'th' : 'td';
        var tone = toneClass(cell.tone);
        return '<' + tag + ' class="dash-table__cell' + (cell.format !== 'text' ? ' dash-table__cell--number' : '') + (tone ? ' ' + tone : '') + '">'
          + escapeHtml(tableCellText(cell)) + '</' + close + '>';
      }).join('') + '</tr>';
    }).join('');
    return '<div class="dash-table__wrap' + scrollClass(maxHeight) + '"><table class="dash-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  // A report leaves an empty cell blank; a change reads signed (+8.4%).
  function tableCellText(cell) {
    var empty = cell.value === null || cell.value === undefined || cell.value === '';
    if (empty && reportStyle) return '';
    var text = valueText(cell.value, cell.format);
    return cell.signed && !empty && Number(cell.value) > 0 ? '+' + text : text;
  }

  function renderTable(resolved, layoutItem) {
    var def = resolved.def;
    var entry = resolved.metrics[0];
    var metric = entry.metric;
    var model = entry.waiting || !metric ? null : window.CardVisuals.tableModel(def.options.rows ? reportRows(metric, def) : metric.value, def.options.columns, metric);
    if (!model) return renderDeclaredBreakdown(resolved, layoutItem);
    var lines = def.options.summary.map(function (item) {
      return detailLine(item.label, escapeHtml(cellText(window.CardVisuals.fieldValue(metric, item.field), item.format)), null);
    });
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--table'), layoutItem) + '">'
      + declaredTop(def, entry.key, metric, true, null, recordsHref(entry.key))
      + (lines.length ? '<ul class="dash-lines">' + lines.join('') + '</ul>' : '')
      + tableHtml(model, def.options.max_height)
      + cardFooter(metric, entry.key)
      + '</article>';
  }

  // ── Report visuals (declared; card-visuals.js models, mini-charts.js marks) ──
  // Each draws what the metric returns: words, tones and numbers come from
  // the result and the layout, never from this page.
  var TONE_CLASSES = { good: 'dash-tone--good', bad: 'dash-tone--bad', muted: 'dash-tone--muted', warning: 'dash-tone--warning' };

  function toneClass(tone) {
    return TONE_CLASSES[tone] || '';
  }

  // [{ text, tone }] as spans; tone colours a number.
  function partsHtml(parts) {
    return (parts || []).map(function (part) {
      var cls = toneClass(part.tone);
      return cls ? '<span class="' + cls + '">' + escapeHtml(part.text) + '</span>' : escapeHtml(part.text);
    }).join('');
  }

  function sourcePillsHtml(metric) {
    var sources = metric && metric.metadata && Array.isArray(metric.metadata.sources) ? metric.metadata.sources : [];
    if (!sources.length) return '';
    return '<span class="dash-sources">' + sources.map(function (source) {
      return '<span class="dash-source-pill">' + escapeHtml(source) + '</span>';
    }).join('') + '</span>';
  }

  // "What this means:" and the footnote (metadata.note).
  function reportNoteHtml(metric) {
    var note = window.CardVisuals.noteModel(metric && metric.metadata && metric.metadata.note);
    if (!note) return '';
    return '<div class="dash-report-note">'
      + (note.parts.length ? '<p class="dash-report-note__text"><strong>What this means:</strong> ' + partsHtml(note.parts) + '</p>' : '')
      + (note.footnote ? '<p class="dash-report-note__foot">' + escapeHtml(note.footnote) + '</p>' : '')
      + '</div>';
  }

  // A value in a declared format; currency_compact reads $836K.
  function valueText(value, format) {
    if (format === 'signed_currency') {
      var s = value === null || value === undefined || value === '' ? null : Number(value);
      if (s === null || !isFinite(s)) return window.DataState.EMPTY_VALUE;
      return (s > 0 ? '+' : '') + cellText(s, 'currency');
    }
    if (format === 'currency_compact') {
      var n = value === null || value === undefined || value === '' ? null : Number(value);
      return n === null || !isFinite(n) ? window.DataState.EMPTY_VALUE : window.CardVisuals.compactMoney(n, firmCurrency());
    }
    return cellText(value, format);
  }

  // The rows a chart reads: visual_options.rows (a dotted path), else the value list.
  function reportRows(metric, def) {
    var rows = def.options.rows ? window.CardVisuals.fieldValue(metric, def.options.rows) : (metric && metric.value);
    return Array.isArray(rows) ? rows : [];
  }

  // The chart box in pixels: about the card's width, so text keeps its size.
  var CHART_WIDTHS = { full: 1030, two_thirds: 680, half: 490, third: 320, quarter: 230, sixth: 150 };

  function chartWidth(def) {
    return CHART_WIDTHS[def.options.width] || (def.options.full_width ? CHART_WIDTHS.full : CHART_WIDTHS.half);
  }

  // Money charts label in short money; counts in plain numbers.
  function chartFormat(metric, def) {
    var kind = def.options.value_format || def.options.format || (metric && metric.format) || '';
    if (kind === 'currency' || kind === 'currency_compact' || kind === 'currency_short' || kind === 'currency_breakdown') {
      return function (v) { return window.CardVisuals.compactMoney(v, firmCurrency()); };
    }
    if (kind === 'percentage' || kind === 'percent') return function (v) { return Math.round(v * 10) / 10 + '%'; };
    return plainNumber;
  }

  function reportCard(resolved, layoutItem, bodyHtml, extraClass) {
    var def = resolved.def;
    var entry = resolved.metrics[0];
    return '<article class="' + cardClass(accentClass(def, 'dash-metric-card--report' + (extraClass ? ' ' + extraClass : '')), layoutItem) + '">'
      + (def.options.header === 'none' ? '' : declaredTop(def, entry.key, entry.metric, true, window.DashboardCards.compositeTitle(def, resolved.metrics), recordsHref(entry.key)))
      + bodyHtml
      + '</article>';
  }

  // A second table under a chart (visual_options.extra_table).
  function extraTableHtml(metric, def) {
    var extra = def.options.extra_table;
    if (!extra) return '';
    var rows = window.CardVisuals.fieldValue(metric, extra.rows_field);
    var model = window.CardVisuals.tableModel(Array.isArray(rows) ? rows : [], extra.columns, metric);
    return model ? tableHtml(model, 0) : '';
  }

  function statChangeHtml(stat, source) {
    var change = window.CardVisuals.changeModel(window.CardVisuals.fieldValue(source, stat.change_field), stat.change_format, stat.change_tone);
    if (!change) return '';
    var arrow = change.direction === 'up' ? '▲ ' : (change.direction === 'down' ? '▼ ' : '');
    var labelValue = stat.change_label_field ? window.CardVisuals.fieldValue(source, stat.change_label_field) : null;
    var changeLabel = (typeof labelValue === 'string' && labelValue) || stat.change_label;
    return '<p class="dash-kpi__change"><span class="' + toneClass(change.tone) + '">' + arrow + escapeHtml(change.text) + '</span>'
      + (changeLabel ? ' ' + escapeHtml(changeLabel) : '') + '</p>';
  }

  function statHtml(stat, source, narrow) {
    var suffix = stat.label_suffix_field && source ? window.CardVisuals.fieldValue(source, stat.label_suffix_field) : null;
    var label = '<div class="dash-kpi__label">' + escapeHtml(stat.label + (suffix ? ' (' + suffix + ')' : '')) + '</div>';
    if (!source || window.DashboardCards.isWaiting(source)) {
      return '<div class="dash-kpi' + (stat.span === 2 ? ' dash-kpi--wide' : '') + '">' + label + waitingChip(source) + '</div>';
    }
    var value = window.CardVisuals.fieldValue(source, stat.field);
    // Whole money is too wide for a narrow card's stat: it reads short ($203K).
    var format = stat.format === 'currency' && narrow ? 'currency_compact' : stat.format;
    var tone = stat.tone || (stat.tone_field ? window.CardVisuals.fieldValue(source, stat.tone_field) : '');
    // A caption may be text or { parts } (numbers in tone); a field caption
    // falls back to the written one.
    var captionValue = stat.caption_field ? window.CardVisuals.fieldValue(source, stat.caption_field) : null;
    var captionParts = captionValue && typeof captionValue === 'object' ? window.CardVisuals.partsModel(captionValue.parts) : [];
    var caption = captionParts.length ? '' : ((typeof captionValue === 'string' && captionValue) || stat.caption);
    var parts = stat.caption_parts_field ? window.CardVisuals.partsModel(window.CardVisuals.fieldValue(source, stat.caption_parts_field)) : captionParts;
    var shownParts = stat.value_field ? window.CardVisuals.partsModel((window.CardVisuals.fieldValue(source, stat.value_field) || {}).parts) : [];
    var valueHtml = shownParts.length ? partsHtml(shownParts) : escapeHtml(valueText(value, format));
    return '<div class="dash-kpi' + (stat.span === 2 ? ' dash-kpi--wide' : '') + '">' + label
      + '<div class="dash-kpi__value"><span class="' + toneClass(tone) + '">' + valueHtml + '</span>'
      + (stat.value_suffix ? '<span class="dash-kpi__suffix">' + escapeHtml(stat.value_suffix) + '</span>' : '') + '</div>'
      + (stat.change_field ? statChangeHtml(stat, source) : '')
      + (parts.length ? '<p class="dash-kpi__caption">' + partsHtml(parts) + '</p>' : '')
      + (caption ? '<p class="dash-kpi__caption">' + escapeHtml(caption) + '</p>' : '')
      + '</div>';
  }

  // stat_grid: stats in rows of visual_options.columns, a progress bar
  // after the first row when declared.
  function renderStatGrid(resolved, layoutItem) {
    var def = resolved.def;
    var o = def.options;
    var metric = resolved.metrics[0].metric;
    var columns = o.stat_columns || Math.min(Math.max(o.stats.length, 1), 4);
    var progress = o.progress && metric ? window.CardVisuals.progressModel(
      window.CardVisuals.fieldValue(metric, o.progress.value_field), window.CardVisuals.fieldValue(metric, o.progress.target_field),
      o.progress.marker_field ? window.CardVisuals.fieldValue(metric, o.progress.marker_field) : null) : null;
    // A stat narrower than a sixth of the row (a quarter card in two columns,
    // a row of six) shows money short.
    var narrow = (window.CardVisuals.widthSpan(o.width) || 12) / columns < 2;
    var used = 0;
    var count = 0;
    var placed = false;
    var cells = o.stats.map(function (stat) {
      var source = stat.metric_key ? window.DashboardCards.metricFor(declaredIndex, stat.metric_key) : metric;
      var html = statHtml(stat, source, narrow);
      used += stat.span;
      count += 1;
      if (progress && !placed && (o.progress_after ? count >= o.progress_after : used >= columns)) {
        placed = true;
        html += '<div class="dash-progress" role="img" aria-label="' + escapeHtml(Math.round(progress.fillPct) + '% of the target') + '">'
          + '<svg class="dash-progress__svg" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" focusable="false">'
          + '<rect class="dash-progress__track" x="0" y="0" width="100" height="10" rx="5"></rect>'
          + '<rect class="dash-progress__fill" x="0" y="0" width="' + progress.fillPct + '" height="10" rx="5"></rect>'
          + (progress.markerPct !== null ? '<rect class="dash-progress__marker" x="' + Math.max(0, progress.markerPct - 0.15) + '" y="-3" width="0.3" height="16"></rect>' : '')
          + '</svg></div>';
      }
      return html;
    }).join('');
    // Controls declared on the card sit above its stats.
    var controls = o.controls.length ? '<div class="dash-controls dash-controls--in-card">' + controlsBodyHtml(def, metric) + '</div>' : '';
    return reportCard(resolved, layoutItem, controls + '<div class="dash-kpis dash-kpis--cols-' + columns + '">' + cells + '</div>', 'dash-metric-card--kpis');
  }

  function renderSeriesChart(resolved, layoutItem, visual) {
    var def = resolved.def;
    var metric = resolved.metrics[0].metric;
    var rows = reportRows(metric, def);
    var format = chartFormat(metric, def);
    var width = chartWidth(def);
    var series = def.options.chart_series.length ? def.options.chart_series
      : (def.options.series_field ? window.CardVisuals.fieldValue(metric, def.options.series_field) : null) || [];
    var html = '';
    if (visual === 'paired_columns') {
      html = window.MiniCharts.pairedColumnsHtml(window.CardVisuals.pairedModel(rows, series),
        { width: width, format: format, changeLabel: def.options.change_label || def.options.relation });
    } else if (visual === 'combo_chart') {
      html = window.MiniCharts.comboHtml(window.CardVisuals.comboModel(rows, def.options.bars, def.options.line), { width: width, format: format });
    } else if (visual === 'stacked_columns') {
      html = window.MiniCharts.stackedColumnsHtml(window.CardVisuals.stackModel(rows, series), { width: width, format: format });
    } else if (visual === 'stacked_bars') {
      html = window.MiniCharts.stackedBarsHtml(window.CardVisuals.stackModel(rows, series), { width: width, format: format });
    } else if (visual === 'forecast_lines') {
      html = window.MiniCharts.forecastHtml(window.CardVisuals.forecastModel(rows, series), { width: width, format: format, regionLabel: def.options.projected_label });
    }
    if (!html) return renderDeclaredBreakdown(resolved, layoutItem);
    return reportCard(resolved, layoutItem, '<div class="dash-metric-card__chart dash-report-chart">' + html + '</div>' + extraTableHtml(metric, def), 'dash-metric-card--chart');
  }

  // Red flags left, levers right; each a card-like column.
  function flagHtml(item, kind, unit) {
    var valueHtml = '';
    if (item.value_label) valueHtml = escapeHtml(item.value_label);
    else if (item.value !== null) {
      var money = window.CardVisuals.compactMoney(item.value, firmCurrency());
      valueHtml = escapeHtml(kind === 'lever' ? '+' + money + unit : money);
    }
    return '<li class="dash-flag dash-flag--' + (kind === 'lever' ? 'good' : 'bad') + '">'
      + '<div class="dash-flag__head"><span class="dash-flag__title">' + escapeHtml(item.title) + '</span>'
      + (valueHtml ? '<span class="dash-flag__value ' + toneClass(kind === 'lever' ? 'good' : 'bad') + '">' + valueHtml + '</span>' : '') + '</div>'
      + (item.text ? '<p class="dash-flag__text">' + escapeHtml(item.text) + '</p>' : '')
      + (item.sources.length ? '<div class="dash-sources">' + item.sources.map(function (source) { return '<span class="dash-source-pill">' + escapeHtml(source) + '</span>'; }).join('') + '</div>' : '')
      + '</li>';
  }

  function renderFlagList(resolved) {
    var def = resolved.def;
    var metric = resolved.metrics[0].metric;
    var model = window.CardVisuals.flagListModel(reportRows(metric, def));
    var labels = def.options.series_labels;
    var column = function (items, kind, heading) {
      return '<section class="dash-metric-card dash-flags__col">'
        + (heading ? '<h3 class="dash-flags__heading">' + escapeHtml(heading) + '</h3>' : '')
        + '<ul class="dash-flags__list">' + items.map(function (item) { return flagHtml(item, kind, def.options.lever_value_suffix || def.options.unit); }).join('') + '</ul></section>';
    };
    return '<div class="dash-bare dash-flags">' + column(model.red, 'red_flag', labels[0]) + column(model.levers, 'lever', labels[1]) + '</div>';
  }

  // A bare line under a chapter's cards (metadata.note parts, no frame).
  function renderBareNote(resolved) {
    var metric = resolved.metrics[0].metric;
    var note = window.CardVisuals.noteModel(metric && metric.metadata && metric.metadata.note);
    if (!note) return '';
    return '<div class="dash-bare dash-bare-note"><p>' + partsHtml(note.parts) + '</p>'
      + (note.footnote ? '<p class="dash-report-note__foot">' + escapeHtml(note.footnote) + '</p>' : '') + '</div>';
  }

  // Controls: segmented, slider (with its value), select. Each change asks
  // the backend again for the chapter's cards with the values as parameters.
  function controlValueText(control, value) {
    if (value === null || value === undefined) return window.DataState.EMPTY_VALUE;
    if (control.format === 'percent') return plainNumber(value) + '%';
    if (control.format === 'currency') return valueText(value, 'currency');
    return plainNumber(value);
  }

  function controlHtml(control, chapter) {
    var data = ' data-control-param="' + escapeHtml(control.param) + '" data-control-chapter="' + escapeHtml(chapter) + '"';
    var label = control.label ? '<span class="dash-control__label">' + escapeHtml(control.label) + '</span>' : '';
    if (control.kind === 'segmented') {
      return '<div class="dash-control dash-control--segmented">' + label
        + '<lex-segmented' + data + ' value="' + escapeHtml(control.value === null ? '' : control.value) + '" options="' + escapeHtml(JSON.stringify(control.options)) + '"></lex-segmented></div>';
    }
    if (control.kind === 'select') {
      return '<div class="dash-control dash-control--select">' + label
        + '<lex-select' + data + ' value="' + escapeHtml(control.value === null ? '' : control.value) + '" options="' + escapeHtml(JSON.stringify(control.options)) + '"></lex-select></div>';
    }
    var value = control.value === null ? (control.min !== null ? control.min : 0) : control.value;
    var reset = control.reset_label
      ? '<lex-btn variant="secondary" size="sm" data-control-reset="' + escapeHtml(control.param) + '" data-control-chapter="' + escapeHtml(chapter) + '">' + escapeHtml(control.reset_label) + '</lex-btn>' : '';
    return '<div class="dash-control dash-control--slider"><div class="dash-control__row">' + label
      + '<output class="dash-control__value" data-control-output="' + escapeHtml(control.param) + '">' + escapeHtml(controlValueText(control, value)) + '</output></div>'
      + '<input type="range" class="dash-control__range"' + data + ' data-control-format="' + escapeHtml(control.format) + '" min="' + (control.min !== null ? control.min : 0)
      + '" max="' + (control.max !== null ? control.max : 100) + '" step="' + control.step + '" value="' + escapeHtml(value) + '" aria-label="' + escapeHtml(control.label) + '">'
      + reset + '</div>';
  }

  function renderControls(resolved, layoutItem) {
    var def = resolved.def;
    var metric = resolved.metrics[0].metric;
    var body = controlsBodyHtml(def, metric);
    if (def.options.frame === 'none') return '<div class="dash-bare dash-controls">' + body + '</div>';
    return '<article class="' + cardClass('dash-metric-card--report dash-metric-card--controls', layoutItem) + '">'
      + (def.title ? '<div class="dash-metric-card__top"><div class="dash-metric-card__label"><div class="dash-metric-card__title">' + escapeHtml(def.title) + '</div></div></div>' : '')
      + '<div class="dash-controls">' + body + '</div></article>';
  }

  // Segmented controls lead; the rest sit in a row of up to four.
  function controlsBodyHtml(def, metric) {
    var controls = window.CardVisuals.controlsModel(def.options.controls, metric, chapterParams[def.chapter] || {});
    var segmented = controls.filter(function (c) { return c.kind === 'segmented'; });
    var rest = controls.filter(function (c) { return c.kind !== 'segmented'; });
    return (segmented.length ? '<div class="dash-controls__lead">' + segmented.map(function (c) { return controlHtml(c, def.chapter); }).join('') + '</div>' : '')
      + (rest.length ? '<div class="dash-controls__grid dash-controls__grid--' + Math.min(rest.length, 4) + '">' + rest.map(function (c) { return controlHtml(c, def.chapter); }).join('') + '</div>' : '');
  }

  // Whether this person may set goals: the backend's answer (Lex.Auth,
  // GET metric-goals/permission), the same rule the goal writes enforce.
  function canEditGoals() {
    return !!(window.Lex && Lex.Auth && typeof Lex.Auth.canEditMetricGoals === 'function' && Lex.Auth.canEditMetricGoals());
  }

  // Goal inputs: saved to the goal store (PUT metric-catalog/:key/goal) at the
  // period each input declares (goal_period, metric-goal-form-mapper), then
  // the whole dashboard reads again. Drawn only for people who may set goals
  // (renderMetrics leaves the card out for anyone else).
  function renderGoalInputs(resolved, layoutItem) {
    var def = resolved.def;
    var metric = resolved.metrics[0].metric;
    if (!canEditGoals()) return '';
    var inputs = def.options.inputs.filter(function (input) { return input.goal_key; }).map(function (input) {
      var source = input.metric_key ? window.DashboardCards.metricFor(declaredIndex, window.DashboardCards.normalizeKey(input.metric_key)) : metric;
      var value = input.value_field && source ? window.CardVisuals.fieldValue(source, input.value_field) : null;
      return '<div class="dash-goal-input"><lex-input type="number" label="' + escapeHtml(input.label || '') + '" data-goal-key="' + escapeHtml(input.goal_key) + '"'
        + ' data-goal-period="' + escapeHtml(input.goal_period || '') + '"'
        + ' value="' + escapeHtml(value === null || value === undefined ? '' : value) + '"></lex-input></div>';
    }).join('');
    return '<article class="' + cardClass('dash-metric-card--report dash-metric-card--goals', layoutItem) + '">'
      + declaredTop(def, resolved.metrics[0].key, metric ? Object.assign({}, metric, { metadata: Object.assign({}, metric.metadata, { sources: [] }) }) : null, false, def.title || 'Goals')
      + '<div class="dash-goal-inputs">' + inputs
      + '<div class="dash-goal-inputs__save"><lex-btn variant="primary" data-goal-save>' + escapeHtml(def.options.save_label || 'Save goals') + '</lex-btn></div></div>'
      + '</article>';
  }

  async function saveGoalInputs(button) {
    var card = button.closest('.dash-metric-card--goals');
    if (!card || !canEditGoals()) return;
    var fields = Array.prototype.slice.call(card.querySelectorAll('[data-goal-key]'));
    var goals = fields.map(function (field) {
      var raw = field.value === undefined || field.value === null ? '' : String(field.value).trim();
      return { key: field.getAttribute('data-goal-key'), period: field.getAttribute('data-goal-period'), value: raw === '' ? null : Number(raw) };
    }).filter(function (goal) { return goal.value !== null; });
    if (goals.some(function (goal) { return !isFinite(goal.value) || goal.value < 0; })) {
      if (Lex.Toast) Lex.Toast.error('Enter each goal as a number.');
      return;
    }
    button.setAttribute('loading', 'true');
    try {
      for (var i = 0; i < goals.length; i += 1) {
        // Each goal is saved at the period its input declares (a revenue goal
        // for the year, an attorney target for the quarter).
        await api.upsertMetricGoal(goals[i].key, window.MetricGoalFormMapper.goalInputPayload(goals[i].period, goals[i].value));
      }
      if (Lex.Toast) Lex.Toast.success('Goals saved');
      reloadDashboardMetricsForCurrentPeriod();
    } catch (err) {
      if (Lex.Toast) Lex.Toast.error('The goals could not be saved: ' + ((err && err.message) || 'try again'));
    } finally {
      button.removeAttribute('loading');
    }
  }

  // Asks the backend for one chapter's cards with its control values, then
  // swaps those metrics in and draws again. The latest request wins.
  var chapterLoads = {};
  // metric key -> the id of the last drawn card that leads with it (its note goes there).
  var noteOwners = {};

  async function refetchChapter(chapter) {
    if (!currentDeclaredCards || !chapter) return;
    var keys = window.DashboardCards.chapterKeys(currentDeclaredCards, chapter);
    if (!keys.length) return;
    chapterLoads[chapter] = (chapterLoads[chapter] || 0) + 1;
    var mine = chapterLoads[chapter];
    var params = getMetricCardRequestParams(currentDashboardType, 500);
    params.metric_keys = keys.join(',');
    params.parameters = window.CardVisuals.parametersQuery(chapterParams[chapter] || {});
    try {
      var response = await api.getDashboardMetricCards(params);
      if (mine !== chapterLoads[chapter]) return;
      var fresh = normalizeCardResponse(response).metrics;
      var byKey = {};
      fresh.forEach(function (metric) { byKey[metric.metric_key || metric.key] = metric; });
      allDashboardMetrics = allDashboardMetrics.map(function (metric) { return byKey[metric.metric_key || metric.key] || metric; });
      renderMetrics(allDashboardMetrics, currentSummary, currentDashboardType);
    } catch (err) {
      console.warn('[DashboardDetail] Could not read the chapter again:', err && err.message);
      if (Lex.Toast) Lex.Toast.error('These numbers could not be updated. Try again.');
    }
  }

  function setControl(chapter, param, value) {
    // The declared control and the result it reads (for a scenario's presets).
    var found = null;
    (currentDeclaredCards || []).some(function (card) {
      if (card.chapter !== chapter) return false;
      var control = card.options.controls.filter(function (c) { return c && c.param === param; })[0];
      if (control) found = { control: control, metric: window.DashboardCards.metricFor(declaredIndex, card.keys[0]) };
      return !!control;
    });
    chapterParams[chapter] = window.CardVisuals.nextParams(chapterParams[chapter], found ? found.control : { param: param }, found && found.metric, value);
    refetchChapter(chapter);
  }

  // The page head: the headline sentence (headline_metric's note parts) and
  // the source legend.
  function pageHeadHtml() {
    if (!currentHead) return '';
    var headline = currentHead.headline_metric ? window.DashboardCards.metricFor(declaredIndex, currentHead.headline_metric) : null;
    var note = headline ? window.CardVisuals.noteModel(headline.metadata && headline.metadata.note) : null;
    var legend = currentHead.legend.map(function (item) {
      return '<span class="dash-legend__item"><span class="dash-source-pill">' + escapeHtml(item.source) + '</span>'
        + (item.text ? '<span class="dash-legend__text">' + escapeHtml(item.text) + '</span>' : '') + '</span>';
    }).join('');
    if (!(note && note.parts.length) && !legend) return '';
    return '<div class="dash-report-head">'
      + (note && note.parts.length ? '<p class="dash-report-head__sentence">' + partsHtml(note.parts) + '</p>' : '')
      + (legend ? '<div class="dash-legend">' + legend + '</div>' : '') + '</div>';
  }

  function termsHtml(title, terms, extraClass) {
    if (!terms || !terms.length) return '';
    return '<details class="dash-terms' + (extraClass ? ' ' + extraClass : '') + '"><summary class="dash-terms__summary">' + escapeHtml(title) + '</summary>'
      + '<dl class="dash-terms__list">' + terms.map(function (item) {
        return '<div class="dash-terms__item"><dt>' + escapeHtml(item.term) + (item.term && item.text ? ':' : '') + '</dt><dd>' + escapeHtml(item.text) + '</dd></div>';
      }).join('') + '</dl></details>';
  }

  // A chapter's bold-lead list ("Data still needed").
  function leadListHtml(list) {
    if (!list || !list.length) return '';
    return '<ul class="dash-lead-list">' + list.map(function (item) {
      return '<li>' + (item.lead ? '<strong>' + escapeHtml(item.lead) + '</strong> ' : '') + escapeHtml(item.text) + '</li>';
    }).join('') + '</ul>';
  }

  // Report rows: each card takes its declared share of a 12-column row.
  function reportRowsHtml(items) {
    return '<div class="dash-report-rows">' + items.map(function (item) {
      var o = item.resolved.def.options || {};
      var span = window.CardVisuals.widthSpan(o.width) || (o.full_width ? 12 : 6);
      return '<div class="dash-report-rows__cell dash-report-rows__cell--' + span + '">' + renderDeclaredCard(Object.assign({}, item, { role: '', span4: 0 })) + '</div>';
    }).join('') + '</div>';
  }

  function renderDeclaredCard(item) {
    item.resolved.def.keys.concat(item.resolved.def.options.metric_keys_override || []).forEach(function (key) {
      if (!cardInfoByKey[key]) cardInfoByKey[key] = item.resolved;
    });
    var note = item.resolved.def.options && item.resolved.def.options.note;
    var first = item.resolved.metrics[0] && item.resolved.metrics[0].metric;
    // A metric's note shows once: on the last card that leads with it.
    var showNote = first && !window.DashboardCards.isWaiting(first) && noteOwners[item.resolved.def.keys[0]] === item.resolved.def.id;
    var html = appendToCard(renderDeclaredVisual(item), (showNote ? reportNoteHtml(first) : '') + cardNotesHtml(item.resolved.metrics.map(function (entry) { return entry.metric; }), !!linkFor(item.resolved)));
    // The card's note: one muted line above the footer.
    return note ? appendToCard(html, '<p class="dash-card__note">' + escapeHtml(note) + '</p>') : html;
  }

  // The report a declared card points at (metadata.target, else the layout
  // card's visual_options.target), or null when it is not a link card.
  function linkFor(resolved) {
    if (resolved.state === 'waiting') return null;
    var def = resolved.def;
    var firstMetric = resolved.metrics[0] && resolved.metrics[0].metric;
    var layoutTarget = def.options && def.options.target;
    return window.AsOfCards.isLinkCard(def.visual, firstMetric, layoutTarget) ? window.AsOfCards.linkOf(firstMetric, layoutTarget) : null;
  }

  function renderDeclaredVisual(item) {
    var resolved = item.resolved;
    var def = resolved.def;
    var layoutItem = { role: item.role, span: item.span, span4: item.span4, span2: item.span2 };
    var visual = window.CardVisuals.visualFor(def);
    // A card with metadata.by_month and no visual on the layout draws month
    // bars; a worklist stays a list.
    var firstMetric = resolved.metrics[0] && resolved.metrics[0].metric;
    // A card that points at another report (metadata.target) is a link card.
    if (linkFor(resolved)) return renderLinkCard(resolved, layoutItem);
    if (visual !== 'worklist' && resolved.state !== 'waiting' && window.AsOfCards.isMonthCard(def.visual, firstMetric)) visual = 'month_bars';
    switch (visual) {
      case 'month_bars': return renderMonthBars(resolved, layoutItem);
      case 'hero':
      case 'stat':
      case 'gauge':
        // A waiting hero stays one row tall with the calm state.
        if (resolved.state === 'waiting') {
          var first = resolved.metrics[0];
          var shown = first.metric || Object.assign({ metric_key: first.key, title: metricTitle(null, first.key) }, MISSING_METRIC);
          return renderMetricCard(def.title ? Object.assign({}, shown, { title: def.title }) : shown, layoutItem);
        }
        return resolved.metrics[0].metric && !Array.isArray(resolved.metrics[0].metric.value)
          ? heroOrStat(resolved, layoutItem, visual) : seriesCard(resolved, layoutItem, 'columns');
      case 'ring': return renderDeclaredGoal(resolved, layoutItem);
      case 'bullet': return renderBullet(resolved, layoutItem);
      case 'columns':
        return def.kind === 'breakdown' || (resolved.metrics.length === 1 && resolved.metrics[0].metric && Array.isArray(resolved.metrics[0].metric.value))
          ? renderDeclaredBreakdown(resolved, layoutItem) : seriesCard(resolved, layoutItem, 'columns');
      case 'paired_columns':
        return def.options.chart_series.length ? renderSeriesChart(resolved, layoutItem, visual) : renderPairedColumns(resolved, layoutItem);
      case 'combo_chart':
      case 'stacked_columns':
      case 'stacked_bars':
      case 'forecast_lines':
        return renderSeriesChart(resolved, layoutItem, visual);
      case 'stat_grid': return renderStatGrid(resolved, layoutItem);
      case 'flag_list': return renderFlagList(resolved);
      case 'note_line': return renderBareNote(resolved);
      case 'controls': return renderControls(resolved, layoutItem);
      case 'goal_inputs': return renderGoalInputs(resolved, layoutItem);
      case 'ranked_bars':
      case 'donut':
      case 'stacked_bar':
        return seriesCard(resolved, layoutItem, visual);
      case 'funnel': return renderDeclaredGroup(resolved, layoutItem);
      case 'compare': return renderCompare(resolved, layoutItem);
      case 'table': return renderTable(resolved, layoutItem);
      case 'worklist':
      case 'timeline':
      case 'aging':
        return resolved.metrics.length === 1 ? renderDeclaredWorklist(resolved, layoutItem, visual)
          : seriesCard(resolved, layoutItem, def.options.fallback && def.options.fallback !== 'worklist' ? def.options.fallback : 'columns');
      default: return renderMetricCard(resolved.metrics[0].metric, layoutItem);
    }
  }

  // A declared card whose metrics are all waiting: one calm card in the
  // strip, showing the goal prompt when one of them has it.
  function renderDeclaredWaitingCard(resolved) {
    var pick = resolved.metrics.filter(function (entry) { return entry.metric && entry.metric.goal_input; })[0] || resolved.metrics[0];
    return '<article class="dash-metric-card dash-metric-card--waiting">'
      + declaredTop(resolved.def, pick.key, pick.metric, false, window.DashboardCards.compositeTitle(resolved.def, resolved.metrics))
      + window.DataState.render(pick.metric || MISSING_METRIC, { calm: true })
      + stageCoverageHtml(resolved.metrics.map(function (entry) { return entry.metric; })) + '</article>';
  }

  // Waiting cards collect in one strip at the bottom that opens on click.
  function renderWaitingStrip(cardsHtml) {
    if (!cardsHtml.length) return '';
    var count = cardsHtml.length === 1 ? '1 card is waiting for setup' : cardsHtml.length + ' cards are waiting for setup';
    return '<details class="dash-waiting-strip">'
      + '<summary class="dash-waiting-strip__summary"><lex-brand-mark animation="idle" size="24"></lex-brand-mark>'
      + '<span class="dash-waiting-strip__count">' + escapeHtml(count) + '</span>'
      + '<span class="dash-waiting-strip__hint">Show</span></summary>'
      + '<div class="dash-waiting-strip__cards">' + cardsHtml.join('') + '</div></details>';
  }

  // ── Worklists: the first rows behind a number ─────────────
  var worklistCache = {};

  // The worklist uses the same cell formatting as the records table on the
  // metric's page (js/shared/metric-detail-view.js): no ids, words for
  // codes, dates as days, amounts as money (right-aligned).
  // rowColumns: the server's row_columns for these rows (headers, formats,
  // labels), which win over the inferred columns when present.
  // permissions: the signed-in person's { can_correct, can_resolve_conflicts }
  // from the card or metric detail; rows with fix hints get their controls
  // in a line under the row (js/shared/data-fixes.js).
  function worklistHtml(rows, rowColumns, permissions) {
    if (!rows.length) return '<p class="dash-worklist__empty">No records right now.</p>';
    var view = window.MetricDetailView;
    var table = view.recordsTable(rows, rowColumns);
    var columns = view.worklistColumns(table.columns, 4);
    var head = '<tr>' + columns.map(function (col) {
      return '<th scope="col"' + (col.align === 'right' ? ' class="dash-worklist__num"' : '') + '>' + escapeHtml(col.label) + '</th>';
    }).join('') + '</tr>';
    var body = table.rows.slice(0, 5).map(function (row, index) {
      // A row that is a data object opens the record panel (click or Enter).
      var ref = window.ReportObjects ? window.ReportObjects.primaryRef(rows[index]) : null;
      var open = ref ? ' class="dash-worklist__row" data-record-ref="' + escapeHtml(window.ReportObjects.refAttr(ref)) + '" data-row-index="' + index + '" tabindex="0"' : '';
      var fix = window.DataFixes ? window.DataFixes.controlsHtml(rows[index], permissions) : '';
      var fixRow = fix ? '<tr class="dash-worklist__fix"><td colspan="' + columns.length + '">' + fix + '</td></tr>' : '';
      return '<tr' + open + '>' + columns.map(function (col) {
        var source = rows[index][col.key];
        var text = view.formatCell(source, col);
        if (text === null) return '<td class="dash-worklist__muted">-</td>';
        var dot = col.key === 'status' ? '<span class="dash-dot dash-dot--' + escapeHtml(String(source).toLowerCase()) + '" aria-hidden="true"></span>' : '';
        return '<td' + (col.align === 'right' ? ' class="dash-worklist__num"' : '') + '>' + dot + escapeHtml(text) + '</td>';
      }).join('') + '</tr>' + fixRow;
    }).join('');
    return '<table class="dash-worklist__table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
  }

  // A card's preview rows: metadata.top (Deals Missing an Amount) or
  // metadata.rows (Data Conflicts), or null.
  function cardPreviewRows(metric) {
    var meta = metric && metric.metadata && typeof metric.metadata === 'object' ? metric.metadata : null;
    if (!meta) return null;
    if (Array.isArray(meta.top) && meta.top.length) return meta.top;
    if (Array.isArray(meta.rows) && meta.rows.length) return meta.rows;
    return null;
  }

  function worklistRowFor(el) {
    var slot = el && el.closest ? el.closest('[data-worklist-key]') : null;
    var index = el ? Number(el.getAttribute('data-row-index')) : NaN;
    return slot && slot._rows && isFinite(index) ? slot._rows[index] || null : null;
  }

  // After a fix: the row updates in place right away, then the cards and
  // worklists refetch once the server has re-normalized.
  function onFixSaved(info) {
    var slot = info.box && info.box.closest ? info.box.closest('[data-worklist-key]') : null;
    if (slot && slot._rows) {
      var row = slot._rows.filter(function (r) { return r && String((r.edit && r.edit.record_id) || r.record_id) === String(info.dataId); })[0];
      if (row && info.record) {
        window.DataFixes.applyRecord(row, info.record);
        slot.innerHTML = worklistHtml(slot._rows, slot._columns, slot._permissions);
      }
      var status = slot.querySelector('.dfix[data-dfix-id="' + String(info.dataId).split('"').join('') + '"] [data-dfix-status]');
      if (status) status.textContent = info.text || 'Saved.';
    }
    // Refetch only when the server queued a refresh.
    if (info.delayMs !== null && info.delayMs !== undefined) scheduleRefresh(info.delayMs);
  }

  var refreshTimer = null;
  function scheduleRefresh(delayMs) {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      worklistCache = {};
      reloadDashboardMetricsForCurrentPeriod();
    }, delayMs);
  }

  function firmToday() {
    var zone = window.Lex && Lex.Utils && Lex.Utils.getFirmTimezone ? Lex.Utils.getFirmTimezone() : undefined;
    return LanaTime.reportPresetDays('today', zone).start;
  }

  function dayLabel(offset) {
    var base = Date.parse(firmToday() + 'T00:00:00Z');
    if (!isFinite(base)) return '';
    return new Date(base + offset * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  // caveats: metric detail's lineage caveats, shown as a short muted note
  // when the card did not already show one of its own.
  // rowsStatus: MetricDetailView.rowsStatus of the payload; when the server
  // could not read the rows, show the calm note instead of an empty list.
  function drawRows(slot, rows, rowColumns, caveats, rowsStatus, permissions) {
    // Kept for the record panel and for fixes that update a row in place.
    slot._rows = rows || [];
    slot._columns = rowColumns;
    slot._permissions = permissions || null;
    slot.classList.remove('mini-spark-slot--loading');
    var key = slot.getAttribute('data-worklist-key');
    var visual = slot.getAttribute('data-rows-visual') || 'worklist';
    var template = slot.nextElementSibling && slot.nextElementSibling.classList && slot.nextElementSibling.classList.contains('dash-rows-fallback')
      ? slot.nextElementSibling : null;
    var choice = window.CardVisuals.chooseRowsVisual(visual, rows || [], slot.getAttribute('data-rows-fallback'), firmToday());
    if (rowsStatus) {
      // A fallback visual still shows; otherwise the note, never "no records".
      slot.innerHTML = choice.visual !== 'worklist' && template ? template.innerHTML : window.MetricDetailView.unavailableHtml(rowsStatus);
      var label = slot.parentNode && slot.parentNode.querySelector ? slot.parentNode.querySelector('.dash-card__records span') : null;
      if (label && label.textContent === 'View all') label.textContent = 'See the records';
    } else if (rows && choice.visual === 'timeline') {
      slot.innerHTML = window.MiniCharts.timelineHtml(choice.model, { href: recordsHref(key), dayLabel: dayLabel });
    } else if (rows && choice.visual === 'aging') {
      slot.innerHTML = window.MiniCharts.agingHtml(choice.model, { href: recordsHref(key) });
    } else if (choice.visual !== 'worklist' && template) {
      slot.innerHTML = template.innerHTML;
    } else if (rows) {
      var sort = choice.sort || slot.getAttribute('data-rows-sort');
      slot._rows = window.CardVisuals.sortRows(rows, sort);
      slot.innerHTML = worklistHtml(slot._rows, rowColumns, permissions);
    } else {
      slot.innerHTML = '';
    }
    var card = slot.parentNode;
    if (Array.isArray(caveats) && caveats.length && card && !card.querySelector('.dash-card__note') && slot.insertAdjacentHTML) {
      (template || slot).insertAdjacentHTML('afterend', '<p class="dash-card__note">' + escapeHtml(caveats[0]) + '</p>');
    }
    // The rows changed this card's height: re-flow the columns once.
    scheduleMasonry();
  }

  var masonryPending = false;

  function scheduleMasonry() {
    if (masonryPending || typeof requestAnimationFrame !== 'function') return;
    masonryPending = true;
    requestAnimationFrame(function () {
      masonryPending = false;
      relayoutMasonry(el('dashboardMetricGrid'));
    });
  }

  function queueWorklists(grid) {
    if (!grid.querySelectorAll || !window.api || typeof api.getMetricDetail !== 'function') return;
    Array.prototype.forEach.call(grid.querySelectorAll('[data-worklist-key]'), function (slot) {
      var key = slot.getAttribute('data-worklist-key');
      var visual = slot.getAttribute('data-rows-visual') || 'worklist';
      // A worklist shows five rows; a timeline or aging chart reads more.
      var limit = visual === 'worklist' ? 5 : 25;
      var cacheKey = [key, limit, currentPeriod.start, currentPeriod.end].join('|');
      if (!worklistCache[cacheKey]) {
        worklistCache[cacheKey] = api.getMetricDetail(catalogKey(key), Object.assign(detailPeriod(), { rawLimit: limit })).then(function (response) {
          var payload = response && response.data ? response.data : response;
          var rows = payload && payload.raw_data && Array.isArray(payload.raw_data.rows) ? payload.raw_data.rows : [];
          var lineage = payload && payload.lineage;
          return {
            rows: rows.slice(0, limit),
            columns: payload && Array.isArray(payload.row_columns) ? payload.row_columns : null,
            caveats: lineage && Array.isArray(lineage.caveats) ? lineage.caveats : [],
            rowsStatus: window.MetricDetailView.rowsStatus(payload && payload.raw_data),
            permissions: payload && payload.permissions ? payload.permissions : null,
          };
        }).catch(function () { return null; });
      }
      worklistCache[cacheKey].then(function (result) {
        // The card's own row_columns answer first; metric detail's otherwise.
        var metric = declaredIndex ? window.DashboardCards.metricFor(declaredIndex, key) : null;
        var columns = metric && Array.isArray(metric.row_columns) ? metric.row_columns : (result && result.columns);
        // No rows from metric detail: the card's own preview rows
        // (metadata.top, or metadata.rows on Data Conflicts).
        var rows = result && result.rows && result.rows.length ? result.rows : (cardPreviewRows(metric) || (result ? result.rows : null));
        drawRows(slot, rows, columns, result ? result.caveats : [], result ? result.rowsStatus : null,
          (window.DataFixes && window.DataFixes.permissionsOf(metric)) || (result ? result.permissions : null));
      });
    });
  }


  function renderGoalCard(metric, cardId, progress, value, item) {
    var target = formatMetricCardValue({ value: progress.target, format: metric.format });
    var met = progress.met
      ? '<lex-brand-mark class="dash-metric-card__goal-met" animation="success" size="32" label="Goal met"></lex-brand-mark>'
      : '';
    return '<article class="' + cardClass('dash-metric-card--goal', item) + '">' + cardTop(metric, cardId, true)
      + '<div class="dash-metric-card__result dash-metric-card__result--goal">'
      + window.MiniCharts.ringHtml(progress, { value: value, target: target }) + met
      + '</div>'
      + deltaHtml(metric)
      + cardFooter(metric, cardId)
      + '</article>';
  }

  function renderMetricCard(metric, item) {
    // A tile whose result is not ok (the backend failure model) shows the
    // shared state block, whatever kind of metric it is: calm "waiting"
    // wording for setup and goals, never a $0.
    if (window.DataState && window.DataState.isProblem(metric)) {
      var stateId = metric.metric_key || metric.key || metric.title;
      metricInfoById[stateId] = metric;
      var stateView = window.DataState.view(metric, { calm: true });
      return '<article class="' + cardClass(stateView && stateView.waiting ? 'dash-metric-card--waiting' : 'dash-metric-card--problem', item) + '">'
        + cardTop(metric, stateId, false) + window.DataState.render(metric, { calm: true }) + '</article>';
    }
    var intake = window.OpportunityIntakePresentation && window.OpportunityIntakePresentation.opportunityIntakePresentation(metric);
    if (intake) {
      var intakeId = metric.metric_key || metric.key;
      metricInfoById[intakeId] = metric;
      return '<article class="dash-metric-card"><div class="dash-metric-card__top"><div class="dash-metric-card__title">'
        + escapeHtml(metric.title || metric.name || 'Opportunity intake') + '</div>'
        + '<button class="dash-metric-card__info" type="button" aria-label="Metric details" data-metric-info="'
        + escapeHtml(intakeId) + '">i</button></div>'
        + window.OpportunityIntakePresentation.renderOpportunityIntake(intake, metric) + '</article>';
    }
    var acquisition = window.AcquisitionSourcePresentation && window.AcquisitionSourcePresentation.acquisitionSourcePresentation(metric);
    if (acquisition) {
      var acquisitionId = metric.metric_key || metric.key;
      metricInfoById[acquisitionId] = metric;
      return '<article class="dash-metric-card"><div class="dash-metric-card__top"><div class="dash-metric-card__title">'
        + escapeHtml(metric.title || metric.name || 'Acquisition sources') + '</div>'
        + '<button class="dash-metric-card__info" type="button" aria-label="Metric details" data-metric-info="'
        + escapeHtml(acquisitionId) + '">i</button></div>'
        + window.AcquisitionSourcePresentation.renderAcquisitionSource(acquisition) + '</article>';
    }
    var pipeline = window.CurrentPipelinePresentation && window.CurrentPipelinePresentation.currentPipelinePresentation(metric);
    if (pipeline) {
      var pipelineId = metric.metric_key || metric.key;
      metricInfoById[pipelineId] = metric;
      return '<article class="dash-metric-card"><div class="dash-metric-card__top"><div class="dash-metric-card__title">'
        + escapeHtml(metric.title || metric.name || 'Current pipeline') + '</div>'
        + '<button class="dash-metric-card__info" type="button" aria-label="Metric details" data-metric-info="'
        + escapeHtml(pipelineId) + '">i</button></div>'
        + window.CurrentPipelinePresentation.renderCurrentPipeline(pipeline) + '</article>';
    }
    var title = metric.title || metric.name || humanize(metric.metric_key) || 'Metric';
    var cardId = metric.metric_key || metric.key || title;
    metricInfoById[cardId] = metric;

    // A list value (rows of label + number) draws as columns, never "4 rows".
    if (Array.isArray(metric.value)) return renderListCard(metric, cardId, item);

    var value = formatMetricCardValue(metric);
    var progress = window.MetricCardView.goalProgress(metric.goal);
    if (progress && progress.available) return renderGoalCard(metric, cardId, progress, value, item);

    var countUp = animateNextRender
      ? ' data-count-up="' + escapeHtml(value) + '"' + (previousValues[cardId] ? ' data-count-from="' + escapeHtml(previousValues[cardId]) + '"' : '')
      : '';
    previousValues[cardId] = value;
    return '<article class="' + cardClass('dash-metric-card--kpi', item) + '">'
      + cardTop(metric, cardId, true)
      + '<div class="dash-metric-card__result">'
      + '<div class="dash-metric-card__value"' + countUp + '>' + escapeHtml(value) + '</div>'
      + secondLineHtml(metric)
      + deltaHtml(metric)
      + '</div>'
      + '<div class="mini-spark-slot" data-sparkline-key="' + escapeHtml(cardId) + '"></div>'
      + renderGoal(metric.goal, progress)
      + cardFooter(metric, cardId)
      + '</article>';
  }

  // Period-over-period comparison row. The backend metric layer attaches a
  // `comparison` block (METRIC_GOALS_DESIGN.md section 11); null -> render
  // nothing so cards without snapshot history degrade gracefully.
  function renderComparison(comparison, format) {
    if (typeof MetricGoalComparison === 'undefined') return '';
    var view = MetricGoalComparison.buildComparisonView(comparison);
    if (!view) return '';

    var dirClass = 'dash-metric-card__delta--flat';
    var sign = '';
    if (view.direction === 'up') { dirClass = 'dash-metric-card__delta--up'; sign = '+'; }
    else if (view.direction === 'down') { dirClass = 'dash-metric-card__delta--down'; sign = '-'; }

    // A percent delta keeps its % label; an absolute delta is rendered in the
    // metric's own unit (currency/days/number) rather than a bare number.
    var deltaText = view.deltaLabel;
    if (comparison && (comparison.percent_change === null || comparison.percent_change === undefined)
        && typeof comparison.absolute_change === 'number' && isFinite(comparison.absolute_change)) {
      deltaText = formatMetricCardValue({ value: Math.abs(comparison.absolute_change), format: format });
    }

    var arrow = window.MetricCardView ? window.MetricCardView.comparisonArrow(comparison) : null;
    var arrowHtml = arrow && arrow.direction !== 'flat'
      ? '<svg class="dash-metric-card__arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        + (arrow.direction === 'up' ? '<path d="M12 19V5M5 12l7-7 7 7"/>' : '<path d="M12 5v14M5 12l7 7 7-7"/>') + '</svg>'
      : '';
    var deltaHtml = deltaText
      ? '<span class="dash-metric-card__delta ' + dirClass + '"' + (arrow ? ' title="' + escapeHtml(arrow.spoken) + '"' : '') + '>'
        + arrowHtml + escapeHtml(sign + deltaText) + '</span>'
      : '';
    var priorHtml = view.hasPrevious
      ? '<span class="dash-metric-card__delta-prior">was ' + escapeHtml(formatMetricCardValue({ value: view.previousValue, format: format })) + '</span>'
      : '';

    return '<div class="dash-metric-card__comparison">'
      + deltaHtml
      + '<span class="dash-metric-card__delta-label">vs previous period</span>'
      + priorHtml
      + '</div>';
  }

  // Goal status band: status pill + attainment + optional pace indicator.
  // Null goal -> render nothing. A goal the server could not measure shows
  // a quiet note under the value instead (no ring, no band).
  function renderGoal(goal, progress) {
    if (progress && !progress.available) {
      return '<p class="dash-metric-card__goal-note">' + escapeHtml(progress.note) + '</p>';
    }
    if (typeof MetricGoalComparison === 'undefined') return '';
    var view = MetricGoalComparison.buildGoalView(goal);
    if (!view) return '';

    var attainmentHtml = view.hasAttainment
      ? '<span class="dash-metric-card__goal-attainment">' + escapeHtml(view.attainmentLabel) + ' of goal</span>'
      : '';
    var paceHtml = view.pace
      ? '<span class="dash-metric-card__goal-pace">' + escapeHtml(view.pace.label) + '</span>'
      : '';

    return '<div class="dash-metric-card__goal">'
      + '<span class="dash-metric-card__goal-band dash-metric-card__goal-band--' + escapeHtml(view.band) + '">'
      + escapeHtml(view.statusLabel)
      + '</span>'
      + attainmentHtml
      + paceHtml
      + '</div>';
  }

  function renderModalDetails(metric) {
    var definition = getDefinition(metric);
    var value = formatMetricCardValue(metric);
    var audience = firstValue(getMetricMeta(metric, 'audience'), getMetricMeta(metric, 'primary_audience'), getMetricMeta(metric, 'primaryAudience'));
    var section = firstValue(metric.section, metric.group, metric.domain_group);
    // Only a tile that belongs to a report opens one (report_link from the backend).
    var reportLink = metric.report_link || null;
    var metricHref = buildMetricDetailHref(metric.metric_key || metric.key || '');
    var periodLabel = metric.period || metric.period_label || currentPeriod.label || 'Current period';

    // Humanize metadata fields. They arrive as snake_case identifiers from
    // the registry (e.g. `legal_operations`, `department_legal_family_law`),
    // and we never want raw keys in the UI. Metric Key is intentionally left
    // raw because that field's purpose is to show the canonical identifier.
    return ''
      + '<div class="dash-metric-modal__value">' + escapeHtml(value) + '</div>'
      + window.DataState.render(metric)
      + '<div class="dash-metric-modal__grid">'
      + detailRow('Audience', humanize(audience))
      + detailRow('Section', humanize(section))
      + detailRow('Domain', humanize(metric.domain || metric.domain_group))
      + detailRow('Period', periodLabel)
      + detailRow('Metric Key', metric.metric_key)
      + '</div>'
      + detailBlock('Description', metric.description || 'Cataloged metric definition.')
      + detailBlock('Calculation', definition.calculation || 'Defined in metric catalog')
      + detailBlock('Business Logic', definition.businessLogic)
      + detailBlock('Entities', definition.entities)
      + detailBlock('Criteria', definition.criteria)
      + detailBlock('Dimensions', definition.dimensions)
      + '<div class="dash-metric-modal__footer">'
      + '<button class="dash-metric-card__link" type="button" data-metric-detail-link="' + escapeHtml(metricHref) + '">Open metric detail</button>'
      + (reportLink ? '<button class="dash-metric-card__link" type="button" data-report-link="' + escapeHtml(reportLink.href) + '">' + escapeHtml(reportLink.label || 'Open full report') + '</button>' : '')
      + '</div>';
  }

  // ── How this card works (card.lineage now; the full lineage on open) ──
  var lineageCache = {};

  function howtoMetricHtml(key, metric) {
    var title = metricTitle(metric, key);
    var lines = window.LineageView.cardLines(metric && metric.lineage);
    var full = lineageCache[[key, currentPeriod.start, currentPeriod.end].join('|')];
    var model = full && full.model;
    var parts = ['<section class="dash-howto__metric">', '<h3 class="dash-howto__title">' + escapeHtml(title) + '</h3>'];
    var formula = (model && model.formula) || (lines && lines.formula);
    if (formula) parts.push('<p class="dash-howto__formula">' + escapeHtml(formula) + '</p>');
    var periodRule = (model && model.periodRule) || (lines && lines.periodRule);
    if (periodRule) parts.push('<p class="dash-howto__dates">' + escapeHtml(periodRule) + '</p>');
    if (model && model.sources.length) {
      parts.push('<ul class="dash-howto__sources">' + model.sources.map(function (source) {
        // The entity and its counts lead; a small line counts records of
        // this type by system (not the records this number uses).
        var sentence = source.systemsLabel.charAt(source.systemsLabel.length - 1) === '.';
        var via = source.systemsText ? (sentence ? '' : escapeHtml(source.systemsLabel) + ': ') + escapeHtml(source.systemsText) : '';
        if (source.stale) via += (via ? ', ' : '') + '<span class="dash-howto__stale">' + escapeHtml(source.staleText) + '</span>';
        return '<li><span class="dash-howto__entity">' + escapeHtml(source.line) + '</span>'
          + (via ? '<span class="dash-howto__via">' + via + '</span>' : '')
          + (sentence ? '<span class="dash-howto__via">' + escapeHtml(source.systemsLabel) + '</span>' : '') + '</li>';
      }).join('') + '</ul>');
    } else if (lines && lines.sources.length) {
      parts.push('<div class="dash-howto__chips">' + lines.sources.map(function (label) {
        return '<span class="dash-howto__chip">' + escapeHtml(label) + '</span>';
      }).join('') + '</div>');
    }
    parts.push('<button type="button" class="dash-metric-card__link" data-metric-detail-link="' + escapeHtml(recordsHref(key)) + '">See full details</button>');
    parts.push('</section>');
    return parts.join('');
  }

  function howtoHtml(resolved) {
    var def = resolved.def;
    var first = resolved.metrics[0];
    var isList = resolved.metrics.length === 1 && first.metric && Array.isArray(first.metric.value);
    var sentence = window.LineageView.cardSummary(window.CardVisuals.visualFor(def), resolved.metrics.length,
      window.DashboardCards.compositeTitle(def, resolved.metrics), isList);
    return '<div class="dash-howto">'
      + (sentence ? '<p class="dash-howto__lead">' + escapeHtml(sentence) + '</p>' : '')
      + resolved.metrics.map(function (entry) { return howtoMetricHtml(entry.key, entry.metric); }).join('')
      + '</div>';
  }

  // The full lineage (metric detail, history only) loads when the panel opens.
  function loadHowtoLineage(resolved, redraw) {
    if (!window.api || typeof api.getMetricDetail !== 'function') return;
    resolved.metrics.forEach(function (entry) {
      var cacheKey = [entry.key, currentPeriod.start, currentPeriod.end].join('|');
      if (lineageCache[cacheKey]) return;
      lineageCache[cacheKey] = { model: null };
      api.getMetricDetail(catalogKey(entry.key), Object.assign(detailPeriod(), { rawLimit: 0 })).then(function (response) {
        var payload = response && response.data ? response.data : response;
        lineageCache[cacheKey].model = window.LineageView.detailModel(payload && payload.lineage, Date.now());
        redraw();
      }).catch(function () { /* the instant summary stays */ });
    });
  }

  function openMetricModal(metricId) {
    var resolved = cardInfoByKey[metricId];
    if (resolved && window.LineageView) {
      var modalNode = el('dashboardMetricModal');
      var titleNode = el('dashboardMetricModalTitle');
      var bodyNode = el('dashboardMetricModalBody');
      var eyebrowNode = el('dashboardMetricModalEyebrow');
      if (!modalNode || !titleNode || !bodyNode) return;
      if (eyebrowNode) eyebrowNode.textContent = 'How this card works';
      titleNode.textContent = window.DashboardCards.compositeTitle(resolved.def, resolved.metrics);
      var redraw = function () { bodyNode.innerHTML = howtoHtml(resolved); };
      redraw();
      loadHowtoLineage(resolved, redraw);
      modalNode.hidden = false;
      document.body.classList.add('dash-metric-modal-open');
      return;
    }
    var metric = metricInfoById[metricId];
    var modal = el('dashboardMetricModal');
    var eyebrow = el('dashboardMetricModalEyebrow');
    var title = el('dashboardMetricModalTitle');
    var body = el('dashboardMetricModalBody');
    if (!metric || !modal || !title || !body) return;

    var domain = firstValue(getMetricMeta(metric, 'domain'), getMetricMeta(metric, 'category'), 'Metric');
    if (eyebrow) eyebrow.textContent = humanize(domain);
    // Title fallback humanizes the raw key so the modal heading never shows
    // an identifier like `legal_firm.family_law.upcoming_custody_hearings`.
    title.textContent = metric.title || metric.name || humanize(metric.metric_key) || 'Metric';
    // A card with lineage also says how it is worked out.
    body.innerHTML = (metric.lineage && window.LineageView ? '<div class="dash-howto">' + howtoMetricHtml(metricId, metric) + '</div>' : '')
      + renderModalDetails(metric);
    modal.hidden = false;
    document.body.classList.add('dash-metric-modal-open');
  }

  function closeMetricModal() {
    var modal = el('dashboardMetricModal');
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove('dash-metric-modal-open');
  }

  function renderSkeleton() {
    function tile(role) {
      return '<div class="dash-metric-card dash-metric-card--skeleton dash-bento__item dash-bento__item--' + role + '" aria-hidden="true">'
        + '<span class="dash-skeleton dash-skeleton--eyebrow"></span>'
        + '<span class="dash-skeleton dash-skeleton--title"></span>'
        + '<span class="dash-skeleton dash-skeleton--value"></span>'
        + '<span class="dash-skeleton dash-skeleton--line"></span>'
        + '</div>';
    }
    return ['hero', 'kpi', 'kpi', 'kpi', 'kpi', 'chart', 'chart'].map(tile).join('')
      + '<span class="dash-sr-only" role="status">Loading your numbers</span>';
  }

  function renderMetrics(metrics, summary, type) {
    var grid = el('dashboardMetricGrid');
    var empty = el('dashboardMetricEmpty');
    if (!grid) return;

    var dashboardType = type || getCurrentType();
    setPeriodLoading(cardLoads.isLoading());
    if (cardLoads.isLoading()) {
      // Never "No metrics" while a request is out: keep the cards on screen
      // (dimmed by the refreshing class), or show skeleton tiles the first time.
      if (empty) empty.hidden = true;
      if (!grid.querySelector || !grid.querySelector('.dash-metric-card')) grid.innerHTML = renderSkeleton();
      return;
    }

    if (cardLoads.state === 'error') {
      if (empty) empty.hidden = true;
      grid.innerHTML = '<div class="dash-load-error">' + window.DataState.render({
        data_state: 'engine_error', data_state_reason: 'The numbers could not be loaded. Pick the dates again to retry.',
      }, { calm: true }) + '</div>';
      return;
    }

    var allGroups = groupMetrics(allDashboardMetrics, dashboardType);
    var filteredMetrics = filterMetrics(metrics, dashboardType);
    metricInfoById = {};
    renderViewContext(dashboardType, allDashboardMetrics, allGroups);
    renderTypeFilters(allGroups);
    // A short declared dashboard needs no section tabs (catalog section names
    // mean little to people); the search stays. Older dashboards keep tabs.
    var tabs = el('dashboardTypeFilters');
    if (tabs) tabs.hidden = !!(currentDeclaredCards && (currentDeclaredCards.length <= 12 || reportStyle));

    if (!filteredMetrics.length) {
      grid.innerHTML = '';
      if (empty) empty.hidden = false;
      return;
    }

    if (empty) empty.hidden = true;
    tileIndex = 0;
    var unfiltered = activeTypeFilter === 'all' && !getActiveSearchQuery();
    declaredIndex = window.DashboardCards.indexMetrics(allDashboardMetrics);
    cardInfoByKey = {};
    if (currentDeclaredCards && unfiltered) {
      // The saved dashboard's own cards, in its order (dashboard-cards.js).
      // The goal setter is only for people who may set goals; for anyone
      // else it is left out (and its chapter with it, when nothing else is in it).
      var declared = window.DashboardCards.resolveCards(currentDeclaredCards, declaredIndex).filter(function (resolved) {
        return resolved.def.visual !== 'goal_inputs' || canEditGoals();
      });
      var plan = window.DashboardCards.planDeclared(declared, currentChapters);
      noteOwners = {};
      plan.items.forEach(function (item) {
        if (item.resolved.def.visual !== 'goal_inputs') noteOwners[item.resolved.def.keys[0]] = item.resolved.def.id;
      });
      renderingDeclared = true;
      try {
        // Chapters: a quiet label row before each chapter's first card.
        // Each chapter is its own masonry (chapters stay section breaks).
        var columns = masonryColumnsFor(grid);
        grid.innerHTML = (reportStyle ? pageHeadHtml() : '') + plan.sections.map(function (section) {
          var items = withSpans(section.items).map(function (item) {
            return Object.assign({}, item, { full: !!(item.resolved.def.options && item.resolved.def.options.full_width) });
          });
          if (reportStyle) {
            // A report chapter: heading (with an "Owner only" pill), intro,
            // cards in rows by width, its list and its collapsible details.
            return '<section class="dash-report-chapter">'
              + (section.label ? '<div class="dash-chapter dash-chapter--report" role="heading" aria-level="2"><span>' + escapeHtml(section.label) + '</span>'
                + (section.owner_only ? '<span class="dash-pill">Owner only</span>' : '') + '</div>' : '')
              + (section.intro ? '<p class="dash-chapter__intro">' + escapeHtml(section.intro) + '</p>' : '')
              + (section.items.length ? reportRowsHtml(items) : '')
              + leadListHtml(section.list)
              + termsHtml(section.details_title, section.details)
              + '</section>';
          }
          return (section.label ? '<div class="dash-chapter" role="heading" aria-level="2">' + escapeHtml(section.label) + '</div>' : '')
            + (section.label && section.intro ? '<p class="dash-chapter__intro">' + escapeHtml(section.intro) + '</p>' : '')
            + masonryHtml(items, renderDeclaredCard, columns);
        }).join('') + renderWaitingStrip(plan.waiting.map(renderDeclaredWaitingCard))
          + (reportStyle && currentHead ? termsHtml(currentHead.definitions_title, currentHead.definitions, 'dash-terms--page') : '');
      } finally {
        renderingDeclared = false;
      }
    } else {
      // Bento grid: hero band, wide charts, then supporting cards
      // (js/shared/dashboard-layout.js owns the order and sizes); waiting
      // cards collect in one strip at the bottom.
      var split = window.DashboardCards.splitWaiting(filteredMetrics);
      grid.innerHTML = masonryHtml(withSpans(window.DashboardLayout.buildLayout(split.shown)), function (item) {
        return appendToCard(renderMetricCard(item.card, item), cardNotesHtml([item.card]));
      }, masonryColumnsFor(grid)) + renderWaitingStrip(split.waiting.map(function (metric) {
        // A waiting stage card still says how many matters have a stage ("0 of 71").
        return appendToCard(renderMetricCard(metric), stageCoverageHtml([metric]));
      }));
    }
    if (animateNextRender && grid.querySelectorAll) {
      Array.prototype.forEach.call(grid.querySelectorAll('[data-count-up]'), function (node) {
        window.MiniCharts.countUp(node, node.getAttribute('data-count-up'), { from: node.getAttribute('data-count-from') });
      });
    }
    animateNextRender = false;
    // Real heights: re-flow the columns before the first paint.
    relayoutMasonry(grid);
    queueSparklines(grid);
    queueWorklists(grid);
  }

  // ── Sparklines ───────────────────────────────────────────────
  // Drawn from the metric's stored history (metric detail snapshots), after
  // the tiles are on screen: at most three requests at a time, one result
  // kept per metric and dates, and a failed or short history just leaves
  // the space empty.
  var SPARKLINE_CONCURRENCY = 3;
  var sparklineCache = {};
  var sparklineQueue = [];
  var sparklineActive = 0;

  function sparklineCacheKey(metricKey) {
    return [metricKey, currentPeriod.start, currentPeriod.end, currentPeriod.compareBy].join('|');
  }

  function paintSparkline(slot, line) {
    slot.classList.remove('mini-spark-slot--loading');
    slot.innerHTML = line ? window.MiniCharts.sparklineSvg(line) : '';
    // A hero with no history hugs its content instead of stretching into a
    // big empty middle.
    var card = slot.closest ? slot.closest('.dash-metric-card') : null;
    if (card && card.classList && card.classList.contains('dash-metric-card--hero')) {
      if (line) card.classList.remove('dash-metric-card--no-spark');
      else card.classList.add('dash-metric-card--no-spark');
    }
  }

  var sparklineObserver = null;

  function enqueueSparkline(slot) {
    var metricKey = slot.getAttribute('data-sparkline-key');
    sparklineQueue.push({ slot: slot, metricKey: metricKey, cacheKey: sparklineCacheKey(metricKey) });
    pumpSparklines();
  }

  // Only tiles that scroll into view ask for their history.
  function queueSparklines(grid) {
    if (!grid.querySelectorAll || !window.api || typeof api.getMetricDetail !== 'function') return;
    sparklineQueue = [];
    if (sparklineObserver) sparklineObserver.disconnect();
    sparklineObserver = typeof window.IntersectionObserver === 'function'
      ? new window.IntersectionObserver(function (entries, observer) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target);
          enqueueSparkline(entry.target);
        });
      }, { rootMargin: '200px 0px' })
      : null;
    Array.prototype.forEach.call(grid.querySelectorAll('[data-sparkline-key]'), function (slot) {
      var cached = sparklineCache[sparklineCacheKey(slot.getAttribute('data-sparkline-key'))];
      if (cached && cached.done) {
        paintSparkline(slot, cached.line);
        return;
      }
      slot.classList.add('mini-spark-slot--loading');
      if (sparklineObserver) sparklineObserver.observe(slot);
      else enqueueSparkline(slot);
    });
  }

  function pumpSparklines() {
    while (sparklineActive < SPARKLINE_CONCURRENCY && sparklineQueue.length) {
      runSparkline(sparklineQueue.shift());
    }
  }

  function fetchSparkline(job) {
    var cached = sparklineCache[job.cacheKey];
    if (cached) return cached.promise;
    var period = currentPeriod;
    var entry = { done: false, line: null };
    // The sparkline needs only the history: raw_limit=0 skips the source rows.
    entry.promise = api.getMetricDetail(catalogKey(job.metricKey), Object.assign(asOfMode ? { asOf: period.end }
      : { periodStart: period.start, periodEnd: period.end, compareBy: period.compareBy }, { rawLimit: 0 })).then(function (response) {
      var payload = response && response.data ? response.data : response;
      // A long daily series (All time) is drawn by week or month.
      var metric = declaredIndex ? window.DashboardCards.metricFor(declaredIndex, job.metricKey) : null;
      entry.line = window.MetricCardView.sparkline(window.MetricCardView.bucketSnapshots(payload && payload.snapshots, metric && metric.format), 100, 24);
    }).catch(function () {
      entry.line = null;
    }).then(function () {
      entry.done = true;
      return entry.line;
    });
    sparklineCache[job.cacheKey] = entry;
    return entry.promise;
  }

  function runSparkline(job) {
    sparklineActive += 1;
    fetchSparkline(job).then(function (line) {
      sparklineActive -= 1;
      // A redraw may have replaced this slot; the new one reads the cache.
      if (job.slot.isConnected !== false) paintSparkline(job.slot, line);
      pumpSparklines();
    });
  }

  function setFallbackNote(show) {
    var note = el('dashboardFallbackNote');
    if (!note) return;
    note.innerHTML = show
      ? 'This saved dashboard could not be opened right now, so these are the standard cards for its type. Change the dates to try again.'
      : '';
    note.hidden = !show;
  }

  // Saved dashboards read in this session, by id: their name and description
  // still head the page if a later read of the definition fails.
  var knownDashboards = {};

  async function loadMetrics(type, options) {
    var keepHeader = !!(options && options.keepHeader);
    var myLoad = cardLoads.begin();
    currentDeclaredCards = null;
    reportStyle = false;
    currentHead = null;
    var config = VIEW_CONFIG[type];
    var banner = el('dashboardDetailBanner');
    if (banner) banner.classList.add('detail-banner--no-actions');
    currentDashboardId = null;
    currentDashboardName = '';
    currentDashboardMetricKeys = null;
    currentDashboardType = type;
    activeTypeFilter = 'all';
    activeSearchQuery = '';
    lastSearchInputValue = '';
    if (!keepHeader) {
      setBanner(config);
      setStory(null);
    }
    loadDashboardSwitcher();
    setActiveType(type);
    var search = el('dashboardMetricSearch');
    if (search) search.value = '';
    renderMetrics([], null, type);

    try {
      var response = await api.getDashboardMetricCards(getMetricCardRequestParams(type, 250));
      if (!cardLoads.isLatest(myLoad)) return;
      var normalized = normalizeCardResponse(response);
      cardLoads.finish(myLoad, normalized.metrics.length);
      animateNextRender = true;
      allDashboardMetrics = normalized.metrics;
      currentSummary = normalized.summary;
      var params = getParams();
      var initialQuery = params.get('q');
      if (initialQuery && search) {
        search.value = initialQuery;
        activeSearchQuery = initialQuery;
        lastSearchInputValue = initialQuery;
      }
      renderMetrics(allDashboardMetrics, currentSummary, type);
    } catch (err) {
      if (!cardLoads.fail(myLoad)) return;
      console.error('[DashboardDetail] Failed to load metrics:', err);
      allDashboardMetrics = [];
      currentSummary = null;
      renderMetrics([], null, type);
    }
  }

  async function loadDashboardById(id) {
    var myLoad = cardLoads.begin();
    currentDashboardId = id;
    currentDashboardName = '';
    currentDashboardMetricKeys = null;
    activeTypeFilter = 'all';
    activeSearchQuery = '';
    lastSearchInputValue = '';
    renderMetrics([], null, currentDashboardType);

    var dashboardResponse;
    try {
      dashboardResponse = await api.getBIDashboard(id);
    } catch (definitionErr) {
      if (!cardLoads.isLatest(myLoad)) return;
      // The saved dashboard could not be read (a permission check or a
      // server blip): show the standard cards for its type in the same bento,
      // say so, and try the saved dashboard again on the next date change.
      console.warn('[DashboardDetail] Could not read the saved dashboard:', definitionErr && definitionErr.message);
      setFallbackNote(true);
      // The saved dashboard's name and description still head the page
      // (from this session, or the dashboard list); never the type title.
      var known = knownDashboards[id];
      if (!known) {
        await loadDashboardSwitcher();
        known = dashboardSwitcherItems.filter(function (item) { return item.id === id; })[0] || null;
      }
      if (known) {
        setBannerForDashboard(known);
        setStory(known);
      } else {
        setBannerForDashboard({ name: 'Dashboard', description: '' });
        setStory(null);
      }
      await loadMetrics(currentDashboardType || 'owner', { keepHeader: true });
      currentDashboardId = id;
      return;
    }
    setFallbackNote(false);

    try {
      if (!cardLoads.isLatest(myLoad)) return;
      var dashboard = dashboardResponse && dashboardResponse.data ? dashboardResponse.data : dashboardResponse;
      currentDashboardName = dashboard && dashboard.name ? dashboard.name : '';
      if (dashboard) knownDashboards[id] = dashboard;
      loadDashboardSwitcher();
      var banner = el('dashboardDetailBanner');
      if (banner) banner.classList.remove('detail-banner--no-actions');
      var layout = dashboard && dashboard.layout ? dashboard.layout : {};
      var type = VIEW_CONFIG[layout.dashboard_type] ? layout.dashboard_type : 'owner';
      // Declared cards (layout.cards) when the saved dashboard has them,
      // otherwise its metric_keys as before.
      var declared = window.DashboardCards.normalizeLayout(layout);
      currentDeclaredCards = declared.mode === 'cards' ? declared.cards : null;
      currentChapters = declared.chapters || [];
      reportStyle = declared.mode === 'cards' && declared.report;
      currentHead = declared.head || null;
      if (currentDashboardId !== lastParamsDashboardId) { chapterParams = {}; lastParamsDashboardId = currentDashboardId; }
      var metricKeys = window.DashboardCards.requestKeys(layout);
      currentDashboardMetricKeys = new Set(metricKeys.concat(metricKeys.map(function (key) { return key.split('.').pop(); })));
      currentDashboardType = type;
      setAsOfMode(window.AsOfCards.isAsOf(dashboard));
      // The dashboard's own opening dates until someone picks dates.
      var opening = window.DashboardPeriod.openingPreset(layout);
      if (!asOfMode && !periodChosen && opening !== openingApplied) {
        openingApplied = opening;
        await selectDashboardPeriodPreset(opening, false);
        if (!cardLoads.isLatest(myLoad)) return;
      }
      setBannerForDashboard(dashboard);
      setStory(dashboard);
      setActiveDashboardBreadcrumb(dashboard);
      renderMetrics([], null, type);

      // A dashboard with its own tiles reads exactly those catalog keys.
      var cardParams = getMetricCardRequestParams(type, 500);
      var tileKeys = DashboardTiles.cardRequestKeys(layout);
      if (tileKeys) cardParams.metric_keys = tileKeys;
      var metricResponse = await api.getDashboardMetricCards(cardParams);
      if (!cardLoads.isLatest(myLoad)) return;
      var normalized = normalizeCardResponse(metricResponse);
      allDashboardMetrics = normalized.metrics.filter(function (metric) {
        if (currentDashboardMetricKeys.size === 0) return true;
        var key = metric.metric_key || metric.key;
        var shortKey = String(key || '').split('.').pop();
        return currentDashboardMetricKeys.has(key) || currentDashboardMetricKeys.has(shortKey);
      });
      cardLoads.finish(myLoad, allDashboardMetrics.length);
      animateNextRender = true;
      currentSummary = null;
      renderMetrics(allDashboardMetrics, currentSummary, type);
      // Chapters whose controls were moved keep their values across reloads.
      Object.keys(chapterParams).forEach(function (chapter) {
        if (Object.keys(chapterParams[chapter]).length) refetchChapter(chapter);
      });
    } catch (err) {
      if (!cardLoads.fail(myLoad)) return;
      console.error('[DashboardDetail] Failed to load dashboard:', err);
      allDashboardMetrics = [];
      currentSummary = null;
      renderMetrics([], null, currentDashboardType);
    }
  }

  async function deleteCurrentDashboard() {
    if (!currentDashboardId) return;
    var confirmed = await Lex.Modal.confirmAsync('Delete dashboard', 'Delete "' + (currentDashboardName || 'this dashboard') + '"?', {
      variant: 'danger',
      confirmText: 'Delete'
    });
    if (!confirmed) return;

    try {
      await api.deleteBIDashboard(currentDashboardId);
      if (window.Lex && Lex.Toast) Lex.Toast.success('Dashboard deleted');
      Lex.Nav.go('admin/dashboard-library.html');
    } catch (err) {
      if (window.Lex && Lex.Toast) Lex.Toast.error(err.message || 'Could not delete dashboard');
      else console.error(err);
    }
  }

  // Returns the default preset's promise: the first card load waits for it.
  function initPeriodControls() {
    // Coming back from a metric's page: keep the dates it was opened with.
    var urlParams = getParams();
    var backStart = urlParams.get('periodStart');
    var backEnd = urlParams.get('periodEnd');
    var initialPeriod;
    if (window.DashboardPeriod.isPlainDay(backStart) && window.DashboardPeriod.isPlainDay(backEnd) && backStart <= backEnd) {
      var startNode = el('dashboardPeriodStart');
      var endNode = el('dashboardPeriodEnd');
      if (startNode) startNode.value = backStart;
      if (endNode) endNode.value = backEnd;
      currentPeriodIsPreset = false;
      periodChosen = true;
      readPeriodControls();
      initialPeriod = Promise.resolve();
    } else {
      initialPeriod = selectDashboardPeriodPreset(openingApplied, false);
    }

    var presets = el('dashboardPeriodPresets');
    if (presets) {
      presets.addEventListener('click', function (event) {
        var btn = event.target.closest('lex-btn[data-dashboard-preset]');
        if (!btn) return;
        setPeriodPanelOpen(false);
        periodChosen = true;
        selectDashboardPeriodPreset(btn.getAttribute('data-dashboard-preset'), true);
      });
    }

    function handlePeriodChange() {
      var start = el('dashboardPeriodStart');
      var end = el('dashboardPeriodEnd');
      // A manual edit to the start/end inputs is a custom range, not a preset.
      periodPickToken += 1;
      currentPeriodIsPreset = false;
      periodChosen = true;
      if (start && end && start.value && end.value) {
        updateCompareByOptions(start.value, end.value, null);
      }
      readPeriodControls();
      reloadDashboardMetricsForCurrentPeriod();
    }

    var startInput = el('dashboardPeriodStart');
    var endInput = el('dashboardPeriodEnd');
    var compare = el('dashboardPeriodType');
    if (startInput) startInput.addEventListener('lex-change', handlePeriodChange);
    if (endInput) endInput.addEventListener('lex-change', handlePeriodChange);
    if (compare) compare.addEventListener('lex-change', handlePeriodChange);
    // The as-of day: kept in the link (?asOf=) so it opens on that day.
    var asOfInput = el('dashboardAsOfDay');
    if (asOfInput) {
      asOfInput.addEventListener('lex-change', function () {
        if (!asOfMode) return;
        readPeriodControls();
        if (Lex.Nav && Lex.Nav.updateParams) Lex.Nav.updateParams({ asOf: currentPeriod.end });
        reloadDashboardMetricsForCurrentPeriod();
      });
    }
    initPeriodPanel();
    return initialPeriod;
  }

  function init() {
    var content = el('lex-main-content');
    if (!content) return;

    // Admin gate: dashboard detail loads firm-wide metrics, admin-only.
    if (Lex.Auth && !Lex.Auth.isAdmin()) {
      Lex.Nav.go('dashboard.html', { replace: true });
      return;
    }

    var initialPeriod = initPeriodControls();
    // "Finish your setup" when some case or appointment types are not mapped.
    if (window.LanaSetupBanner) window.LanaSetupBanner.mount('lanaSetupBanner');

    content.addEventListener('click', function (event) {

      if (event.target.closest('#editDashboardBtn') && currentDashboardId) {
        Lex.Nav.go('admin/dashboard-builder.html?id=' + encodeURIComponent(currentDashboardId));
      }

      if (event.target.closest('#deleteDashboardBtn') && currentDashboardId) {
        deleteCurrentDashboard();
        return;
      }

      var goalSave = event.target.closest('[data-goal-save]');
      if (goalSave) {
        saveGoalInputs(goalSave);
        return;
      }

      var resetBtn = event.target.closest('[data-control-reset]');
      if (resetBtn) {
        setControl(resetBtn.getAttribute('data-control-chapter'), resetBtn.getAttribute('data-control-reset'), null);
        return;
      }

      var expandBtn = event.target.closest('[data-expand-toggle]');
      if (expandBtn) {
        toggleExpand(expandBtn);
        return;
      }

      var targetBtn = event.target.closest('[data-report-target]');
      if (targetBtn) {
        openReportTarget(targetBtn.getAttribute('data-report-target'), targetBtn.getAttribute('data-report-dashboard'));
        return;
      }

      var reportBtn = event.target.closest('[data-report-link]');
      if (reportBtn) {
        Lex.Nav.go(reportBtn.getAttribute('data-report-link'));
      }

      var variantBtn = event.target.closest('[data-dashboard-variant]');
      if (variantBtn) {
        var pick = variantBtn.getAttribute('data-dashboard-variant').split('|');
        variantPicks[pick[0]] = Number(pick[1]);
        renderMetrics(allDashboardMetrics, currentSummary, currentDashboardType);
        return;
      }

      var stateAction = event.target.closest('[data-data-state-action]');
      if (stateAction) {
        Lex.Nav.go(stateAction.getAttribute('data-data-state-action'));
        return;
      }

      var metricDetailBtn = event.target.closest('[data-metric-detail-link]');
      if (metricDetailBtn) {
        Lex.Nav.go(metricDetailBtn.getAttribute('data-metric-detail-link'));
      }

      var infoBtn = event.target.closest('[data-metric-info]');
      if (infoBtn) {
        openMetricModal(infoBtn.getAttribute('data-metric-info'));
      }

      if (event.target.closest('[data-dashboard-modal-close]')) {
        closeMetricModal();
      }

      var filterBtn = event.target.closest('[data-dashboard-type-filter]');
      if (filterBtn) {
        activeTypeFilter = filterBtn.getAttribute('data-dashboard-type-filter') || 'all';
        renderMetrics(allDashboardMetrics, currentSummary, currentDashboardType);
      }
    });

    var typeSelect = el('dashboardTypeSelect');
    if (typeSelect) {
      typeSelect.addEventListener('lex-change', function (event) {
        var value = (event.detail && event.detail.value) || 'all';
        if (value === activeTypeFilter) return;
        activeTypeFilter = value;
        renderMetrics(allDashboardMetrics, currentSummary, currentDashboardType);
      });
    }

    // Report controls: a segmented or select pick asks again at once; a
    // slider shows its value while it moves and asks again when let go.
    content.addEventListener('lex-change', function (event) {
      var control = event.target && event.target.closest ? event.target.closest('[data-control-param]') : null;
      if (!control || control.tagName === 'INPUT') return;
      setControl(control.getAttribute('data-control-chapter'), control.getAttribute('data-control-param'), String((event.detail && event.detail.value) || ''));
    });
    content.addEventListener('input', function (event) {
      var range = event.target;
      if (!range || range.tagName !== 'INPUT' || !range.hasAttribute('data-control-param')) return;
      var output = range.closest('.dash-control') && range.closest('.dash-control').querySelector('[data-control-output]');
      if (output) output.textContent = controlValueText({ format: range.getAttribute('data-control-format') }, Number(range.value));
    });
    content.addEventListener('change', function (event) {
      var range = event.target;
      if (!range || range.tagName !== 'INPUT' || !range.hasAttribute('data-control-param')) return;
      setControl(range.getAttribute('data-control-chapter'), range.getAttribute('data-control-param'), Number(range.value));
    });

    function handleSearchEvent(event) {
      if (event.target && event.target.id === 'dashboardMetricSearch') {
        syncSearchFromInput(true);
      }
    }

    content.addEventListener('input', handleSearchEvent);
    content.addEventListener('search', handleSearchEvent);
    document.addEventListener('input', handleSearchEvent, true);
    document.addEventListener('search', handleSearchEvent, true);
    document.addEventListener('keyup', handleSearchEvent, true);

    var search = el('dashboardMetricSearch');
    if (search) {
      search.addEventListener('keyup', handleSearchEvent);
    }

    window.setInterval(function () {
      var searchInput = el('dashboardMetricSearch');
      if (!searchInput) return;
      if ((searchInput.value || '') !== lastSearchInputValue) {
        syncSearchFromInput(true);
      }
    }, 150);

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        closeMetricModal();
      }
    });

    // Every data object (worklist rows, bars with refs) opens the record panel,
    // with the row (and its fix hints) when it came from a worklist.
    if (window.LanaRecordPanel) {
      window.LanaRecordPanel.bindRows(content, function () { return { start: currentPeriod.start, end: currentPeriod.end }; }, worklistRowFor,
        function (el) { var slot = el.closest('[data-worklist-key]'); return slot ? slot._permissions : null; });
    }
    // Every column chart shows its value on hover and keyboard focus.
    if (window.MiniCharts && window.MiniCharts.bindTips) window.MiniCharts.bindTips(content);
    // The masonry re-flows when the grid's width changes.
    var masonryGrid = el('dashboardMetricGrid');
    if (masonryGrid && typeof ResizeObserver === 'function') {
      var masonryFrame = 0;
      new ResizeObserver(function () {
        if (masonryFrame) return;
        masonryFrame = requestAnimationFrame(function () { masonryFrame = 0; relayoutMasonry(masonryGrid); });
      }).observe(masonryGrid);
    }
    // Fixes made on a worklist row: update the row now, refetch soon.
    if (window.DataFixes) window.DataFixes.bind(content, { onSaved: onFixSaved });

    var params = getParams();
    var id = params.get('id');
    // The goals card follows the backend's goal permission; have it first.
    var goalPermission = Lex.Auth && typeof Lex.Auth.loadMetricGoalPermission === 'function'
      ? Lex.Auth.loadMetricGoalPermission() : Promise.resolve(false);
    // Whether value mappings are on decides the Mappings links on cards.
    var features = window.LanaFeatures ? window.LanaFeatures.load(window.api) : Promise.resolve(null);
    Promise.all([initialPeriod, goalPermission, features]).then(function () {
      if (id) loadDashboardById(id);
      else loadMetrics(getCurrentType());
    });
  }

  init();
})();
