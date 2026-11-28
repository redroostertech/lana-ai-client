/**
 * Firm Handbook structured item view models (pure, no DOM).
 *
 * Structured items (work hours, meeting follow-up rules) keep typed data the
 * backend validates and renders to plain words. The type declarations
 * (GET /api/v1/firm-handbook/types) drive what is offered; this module maps
 * that data to the forms the page draws and builds the `data` the API takes
 * back. Reading an item shows the server's rendered words, never a summary
 * rebuilt here. The backend is the authority for every rule
 * here; these checks only catch an obviously incomplete form and give the
 * person a plain message.
 *
 * Loaded as a plain script (window.LanaFirmHandbookStructuredModels) and
 * required by Jest (module.exports). No regex, per the Lex rules.
 */
(function (global) {
  'use strict';

  var KIND_TEXT = 'text';
  var KIND_WORK_HOURS = 'work_hours';
  var KIND_FOLLOWUP_RULE = 'followup_rule';
  var KIND_PAYMENT_SCHEDULES = 'payment_schedules';

  var DAYS = [
    { day: 'monday', label: 'Monday' },
    { day: 'tuesday', label: 'Tuesday' },
    { day: 'wednesday', label: 'Wednesday' },
    { day: 'thursday', label: 'Thursday' },
    { day: 'friday', label: 'Friday' },
    { day: 'saturday', label: 'Saturday' },
    { day: 'sunday', label: 'Sunday' }
  ];

  var DEFAULT_START = '08:00';
  var DEFAULT_END = '18:00';

  var MESSAGES = {
    noWorkingDay: 'Choose at least one working day.',
    timeMissing: function (day) { return 'Add a start and an end time for ' + day + '.'; },
    endBeforeStart: function (day) { return 'On ' + day + ', the end time must be after the start time.'; },
    ruleValue: 'Say which event type, calendar or appointment type this rule is for.',
    ruleLabel: 'Give the meeting type a name people will recognize.',
    ruleTask: 'Give the follow-up task a title.',
    ruleSource: 'Choose the connected app the appointments come from.',
    amount: 'Enter the amount as a number, like 1500.',
    dueDays: 'Enter the due days as a whole number from 0 to 365.',
    exists: {
      work_hours: 'Your firm already has work hours. Open that item and save a new version instead.',
      followup_rule: 'There is already a follow-up rule for this meeting type. Open it and save a new version instead.'
    }
  };

  function text(value) {
    return value === undefined || value === null ? '' : String(value);
  }

  function trimmed(value) {
    return text(value).trim();
  }

  function isStructured(kind) {
    return !!kind && kind !== KIND_TEXT;
  }

  /** 'HH:MM' to minutes after midnight, or null. */
  function minutesOf(hhmm) {
    var value = trimmed(hhmm);
    if (value.length !== 5 || value.charAt(2) !== ':') return null;
    var hours = Number(value.substring(0, 2));
    var minutes = Number(value.substring(3));
    if (!isFinite(hours) || !isFinite(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return hours * 60 + minutes;
  }

  // ── Types ─────────────────────────────────────────────────────────

  /**
   * The "New item" choices from GET /types: { value, label, description,
   * disabled, reason }. A one-per-firm type that already exists is offered
   * disabled, with the reason.
   */
  // A kind behind a feature switch (GET /api/v1/config/features) is left
  // out while that switch is off.
  var KIND_FEATURES = { payment_schedules: 'payment_schedules' };

  function typeChoices(typesPayload, managedItems, features) {
    var types = typesPayload && Array.isArray(typesPayload.types) ? typesPayload.types : [];
    types = types.filter(function (type) {
      var flag = type && KIND_FEATURES[type.kind];
      return !(flag && features && features[flag] === false);
    });
    var existing = {};
    (managedItems || []).forEach(function (item) { if (item && item.kind) existing[item.kind] = true; });
    if (!types.length) {
      return [{ value: KIND_TEXT, label: 'Text', description: '', disabled: false, reason: '' }];
    }
    return types.map(function (type) {
      var taken = type.cardinality === 'one' && !!existing[type.kind];
      return {
        value: text(type.kind),
        label: text(type.label),
        description: text(type.description),
        disabled: taken,
        reason: taken ? (MESSAGES.exists[type.kind] || 'Your firm already has one.') : ''
      };
    });
  }

  function findType(typesPayload, kind) {
    var types = typesPayload && Array.isArray(typesPayload.types) ? typesPayload.types : [];
    for (var i = 0; i < types.length; i++) if (types[i].kind === kind) return types[i];
    return null;
  }

  // ── Work hours ────────────────────────────────────────────────────

  /** Rows for the days grid: { day, label, open, start, end }. */
  function toWorkHoursRows(data) {
    var days = data && data.days ? data.days : null;
    return DAYS.map(function (entry) {
      var hours = days ? days[entry.day] : (DAYS.indexOf(entry) < 5 ? { start: DEFAULT_START, end: DEFAULT_END } : null);
      return {
        day: entry.day,
        label: entry.label,
        open: !!hours,
        start: hours ? text(hours.start) : DEFAULT_START,
        end: hours ? text(hours.end) : DEFAULT_END
      };
    });
  }

  /** The API `data` from the grid's rows, or a message for the first problem. */
  function buildWorkHoursData(rows) {
    var days = {};
    var anyOpen = false;
    var list = Array.isArray(rows) ? rows : [];
    for (var i = 0; i < DAYS.length; i++) {
      var row = null;
      for (var j = 0; j < list.length; j++) if (list[j] && list[j].day === DAYS[i].day) row = list[j];
      if (!row || !row.open) { days[DAYS[i].day] = null; continue; }
      var start = minutesOf(row.start);
      var end = minutesOf(row.end);
      if (start === null || end === null) return { valid: false, message: MESSAGES.timeMissing(DAYS[i].label) };
      if (end <= start) return { valid: false, message: MESSAGES.endBeforeStart(DAYS[i].label) };
      days[DAYS[i].day] = { start: trimmed(row.start), end: trimmed(row.end) };
      anyOpen = true;
    }
    if (!anyOpen) return { valid: false, message: MESSAGES.noWorkingDay };
    return { valid: true, message: '', data: { days: days } };
  }

  // ── Follow-up rules ───────────────────────────────────────────────

  function matchFieldOptions(type) {
    var fields = type && type.options && Array.isArray(type.options.match_fields) ? type.options.match_fields : [];
    return fields.map(function (f) { return { value: text(f.value), label: text(f.label), source: text(f.source) }; });
  }

  /** Connected apps a rule may come from (LANA itself is the event type and calendar matches). */
  function sourceOptions(type, currentSource) {
    var sources = type && type.options && Array.isArray(type.options.sources) ? type.options.sources : [];
    var options = sources.filter(function (s) { return s && s.value !== 'lana'; })
      .map(function (s) { return { value: text(s.value), label: text(s.label || s.value) }; });
    var current = trimmed(currentSource);
    if (current && current !== 'lana' && !options.some(function (o) { return o.value === current; })) {
      options.push({ value: current, label: current });
    }
    return options;
  }

  /** The rule form's fields from data (or a blank rule). */
  function toRuleForm(data) {
    var d = data || {};
    var defaults = d.payment_defaults || {};
    return {
      matchField: text(d.match_field) || 'event_type',
      source: d.source && d.source !== 'lana' ? text(d.source) : '',
      matchValue: text(d.match_value),
      label: text(d.label),
      taskTitle: text(d.task_title),
      paymentReview: d.create_payment_proposal === true,
      paymentType: text(defaults.payment_type),
      amount: defaults.amount === undefined || defaults.amount === null ? '' : String(defaults.amount),
      dueInDays: defaults.due_in_days === undefined || defaults.due_in_days === null ? '' : String(defaults.due_in_days)
    };
  }

  /** The API `data` from the rule form, or a message for the first problem. */
  function buildRuleData(form) {
    var f = form || {};
    var matchField = trimmed(f.matchField) || 'event_type';
    var connector = matchField === 'appointment_type';
    var source = connector ? trimmed(f.source) : 'lana';
    if (connector && !source) return { valid: false, message: MESSAGES.ruleSource };
    if (!trimmed(f.matchValue)) return { valid: false, message: MESSAGES.ruleValue };
    if (!trimmed(f.label)) return { valid: false, message: MESSAGES.ruleLabel };
    if (!trimmed(f.taskTitle)) return { valid: false, message: MESSAGES.ruleTask };
    var data = {
      source: source,
      match_field: matchField,
      match_value: trimmed(f.matchValue),
      label: trimmed(f.label),
      task_title: trimmed(f.taskTitle),
      create_payment_proposal: !!f.paymentReview,
      payment_defaults: {}
    };
    if (data.create_payment_proposal) {
      if (trimmed(f.paymentType)) data.payment_defaults.payment_type = trimmed(f.paymentType);
      if (trimmed(f.amount)) {
        var amount = Number(trimmed(f.amount));
        if (!isFinite(amount) || amount < 0) return { valid: false, message: MESSAGES.amount };
        data.payment_defaults.amount = amount;
      }
      if (trimmed(f.dueInDays)) {
        var due = Number(trimmed(f.dueInDays));
        if (!isFinite(due) || due < 0 || due > 365 || Math.floor(due) !== due) return { valid: false, message: MESSAGES.dueDays };
        data.payment_defaults.due_in_days = due;
      }
    }
    return { valid: true, message: '', data: data };
  }

  /** A title to start from: "Follow-up rule: <label>". */
  function suggestedRuleTitle(label) {
    var value = trimmed(label);
    return value ? 'Follow-up rule: ' + value : '';
  }

  /** LANA's suggestion evidence as short lines for an admin. */
  function evidenceLines(notes) {
    var evidence = notes && notes.evidence;
    if (!evidence) return [];
    var lines = [];
    if (typeof evidence.meetings === 'number') {
      lines.push(evidence.meetings + (evidence.meetings === 1 ? ' meeting' : ' meetings') + ' of this type in the last ' + (evidence.window_days || 180) + ' days');
    }
    if (typeof evidence.followed_by_payment === 'number') {
      lines.push(evidence.followed_by_payment + ' followed by a payment on the same matter');
    }
    (evidence.handbook_items || []).forEach(function (item) {
      if (item && item.title) lines.push('Named in the handbook item "' + text(item.title) + '"');
    });
    return lines;
  }

  // ── Payment schedules (one item per product) ─────────────────────
  // Options from GET /api/v1/firm-handbook/types: products (grouped by
  // parent), triggers (with how LANA learns of them) and amount rules. The
  // checks match the server's; it stays the authority.
  var TRIGGER_HINTS = { detected: 'LANA detects this', person_marks: 'A person marks this on the matter', date: 'On a set date' };
  var DATE_TRIGGER = 'on_date';

  function optionsOf(type, name) {
    var options = type && type.options && Array.isArray(type.options[name]) ? type.options[name] : [];
    return options.filter(function (o) { return o && o.value !== undefined && o.value !== null; });
  }

  /** Products for the picker, grouped under their parent. */
  function productOptions(type) {
    var products = optionsOf(type, 'products');
    var labels = {};
    products.forEach(function (p) { labels[p.value] = text(p.label || p.value); });
    return products.map(function (p) {
      return { value: text(p.value), label: text(p.label || p.value), group: p.parent ? (labels[p.parent] || text(p.parent)) : 'Products' };
    });
  }

  /** Triggers with a hint: "LANA detects this", "A person marks this on the matter", "On a set date". */
  function triggerOptions(type) {
    return optionsOf(type, 'triggers').map(function (t) {
      return { value: text(t.value), label: text(t.label || t.value), description: TRIGGER_HINTS[t.source_kind] || '', sourceKind: text(t.source_kind) };
    });
  }

  function amountRuleOptions(type) {
    return optionsOf(type, 'amount_rules').map(function (r) { return { value: text(r.value), label: text(r.label || r.value) }; });
  }

  function isDateTrigger(type, value) {
    if (value === DATE_TRIGGER) return true;
    return optionsOf(type, 'triggers').some(function (t) { return t.value === value && t.source_kind === 'date'; });
  }

  /** Item data to the form: { productKey, label, steps: [{ name, amountKind, amountValue, trigger, offsetDays }] }. */
  function toScheduleForm(data) {
    var d = data || {};
    var steps = (Array.isArray(d.steps) ? d.steps : []).slice().sort(function (a, b) { return (a.step_index || 0) - (b.step_index || 0); });
    return {
      productKey: text(d.product_key),
      label: text(d.label),
      steps: steps.map(function (step) {
        var rule = step.amount_rule || {};
        return {
          name: text(step.name),
          amountKind: text(rule.kind),
          amountValue: rule.value === undefined || rule.value === null ? '' : String(rule.value),
          trigger: text(step.trigger),
          offsetDays: step.offset_days === undefined || step.offset_days === null ? '' : String(step.offset_days)
        };
      })
    };
  }

  /** The form to item data: { valid, message, data }. */
  function buildScheduleData(form, type) {
    var f = form || {};
    var fail = function (message) { return { valid: false, message: message }; };
    if (!trimmed(f.productKey)) return fail('Choose the product this schedule is for.');
    var steps = Array.isArray(f.steps) ? f.steps : [];
    if (!steps.length) return fail('Add at least one payment step.');
    var out = [];
    var remainders = 0;
    var percentTotal = 0;
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i] || {};
      var n = i + 1;
      if (!trimmed(s.name)) return fail('Give step ' + n + ' a name.');
      if (!trimmed(s.trigger)) return fail('Step ' + n + ': choose when it is due.');
      var kind = trimmed(s.amountKind) || 'fixed';
      var rule = { kind: kind };
      if (kind === 'fixed') {
        var amount = Number(trimmed(s.amountValue));
        if (!trimmed(s.amountValue) || !isFinite(amount) || amount < 0) return fail('Step ' + n + ': enter the amount.');
        rule.value = amount;
      } else if (kind === 'percent') {
        var pct = Number(trimmed(s.amountValue));
        if (!trimmed(s.amountValue) || !isFinite(pct) || pct <= 0) return fail('Step ' + n + ': enter the percent.');
        if (pct > 100) return fail('Step ' + n + ': a percent is 100 or less.');
        rule.value = pct;
        percentTotal += pct;
      } else if (kind === 'remainder') {
        remainders += 1;
      }
      var step = { step_index: i, name: trimmed(s.name), amount_rule: rule, trigger: trimmed(s.trigger) };
      if (trimmed(s.offsetDays)) {
        if (isDateTrigger(type, step.trigger)) return fail('Step ' + n + ': a set date has no "days after".');
        var days = Number(trimmed(s.offsetDays));
        if (!isFinite(days) || days < 0 || days > 365 || Math.floor(days) !== days) return fail('Step ' + n + ': days after is a whole number from 0 to 365.');
        if (days > 0) step.offset_days = days;
      }
      out.push(step);
    }
    if (remainders > 1) return fail('Only one step can be "the rest".');
    if (percentTotal > 100) return fail('The percents add up to ' + Math.round(percentTotal * 100) / 100 + '%. They can total 100% at most.');
    var product = productOptions(type).filter(function (p) { return p.value === trimmed(f.productKey); })[0];
    return { valid: true, message: '', data: { product_key: trimmed(f.productKey), label: trimmed(f.label) || (product ? product.label : trimmed(f.productKey)), steps: out } };
  }

  function lowerFirst(value) {
    var t = text(value);
    return t ? t.charAt(0).toLowerCase() + t.slice(1) : '';
  }

  /** "Deposit from the signed letter at engagement; 40% 7 days after design meeting; the rest at plan signing". */
  function scheduleSummary(data, type, money) {
    var format = typeof money === 'function' ? money : function (n) { return String(n); };
    var labels = {};
    optionsOf(type, 'triggers').forEach(function (t) { labels[t.value] = text(t.label || t.value); });
    var steps = (data && Array.isArray(data.steps) ? data.steps : []).slice().sort(function (a, b) { return (a.step_index || 0) - (b.step_index || 0); });
    return steps.map(function (step) {
      var rule = step.amount_rule || {};
      var amount = rule.kind === 'fixed' ? format(Number(rule.value) || 0)
        : rule.kind === 'percent' ? rule.value + '%'
          : rule.kind === 'remainder' ? 'the rest'
            : rule.kind === 'from_letter' ? text(step.name) + ' from the signed letter' : text(step.name);
      var when = isDateTrigger(type, step.trigger) ? 'on a set date'
        : step.offset_days ? step.offset_days + (step.offset_days === 1 ? ' day' : ' days') + ' after ' + lowerFirst(labels[step.trigger] || step.trigger)
          : 'at ' + lowerFirst(labels[step.trigger] || step.trigger);
      return amount + ' ' + when;
    }).join('; ');
  }

  var api = {
    KIND_PAYMENT_SCHEDULES: KIND_PAYMENT_SCHEDULES,
    productOptions: productOptions,
    triggerOptions: triggerOptions,
    amountRuleOptions: amountRuleOptions,
    isDateTrigger: isDateTrigger,
    toScheduleForm: toScheduleForm,
    buildScheduleData: buildScheduleData,
    scheduleSummary: scheduleSummary,
    KIND_TEXT: KIND_TEXT,
    KIND_WORK_HOURS: KIND_WORK_HOURS,
    KIND_FOLLOWUP_RULE: KIND_FOLLOWUP_RULE,
    DAYS: DAYS,
    MESSAGES: MESSAGES,
    isStructured: isStructured,
    minutesOf: minutesOf,
    typeChoices: typeChoices,
    findType: findType,
    toWorkHoursRows: toWorkHoursRows,
    buildWorkHoursData: buildWorkHoursData,
    matchFieldOptions: matchFieldOptions,
    sourceOptions: sourceOptions,
    toRuleForm: toRuleForm,
    buildRuleData: buildRuleData,
    suggestedRuleTitle: suggestedRuleTitle,
    evidenceLines: evidenceLines
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaFirmHandbookStructuredModels = api;
})(typeof window !== 'undefined' ? window : globalThis);
