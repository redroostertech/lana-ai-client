/**
 * Payment steps, milestones and fees on a matter: pure view models for
 * js/components/matter-payments-section.js. Step names, trigger labels and
 * due date basis labels come from the server; this only arranges them in
 * plain words. Every read of the server's fields lives here. No DOM, no
 * regex.
 *
 * Loaded as a plain script (window.LanaMatterPayments) and required by Jest.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LanaMatterPayments = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DATE_TRIGGER = 'on_date';
  var HANDBOOK_PAGE = 'firm-handbook.html';

  // A plain date ("2026-11-27") reads as written; a timestamp
  // ("2026-11-28T02:38:53Z") reads as the viewer's local day.
  function dayText(value) {
    var raw = String(value || '');
    if (raw.indexOf('T') > 0) {
      var when = new Date(raw);
      if (!isNaN(when.getTime())) return MONTHS[when.getMonth()] + ' ' + when.getDate() + ', ' + when.getFullYear();
    }
    var text = raw.slice(0, 10);
    var parts = text.split('-');
    var m = Number(parts[1]);
    if (parts.length !== 3 || !(m >= 1 && m <= 12)) return String(value || '');
    return MONTHS[m - 1] + ' ' + Number(parts[2]) + ', ' + parts[0];
  }

  function words(key) {
    var t = String(key || '').split('_').join(' ').trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
  }

  function present(value) {
    return value !== null && value !== undefined && value !== '';
  }

  // ── Steps ────────────────────────────────────────────────────────
  var SOURCE_TAGS = { scheduled: 'Scheduled', entered: 'Entered by a person', estimated: 'Estimated' };

  /** One step: { id, name, amount, due, tag, status }. */
  function stepRow(step, money) {
    var s = step || {};
    var format = typeof money === 'function' ? money : String;
    var tag = s.estimated === true ? 'Estimated' : (SOURCE_TAGS[s.due_date_source] || '');
    var status = s.status === 'paid' ? 'Paid' + (s.paid_date ? ' ' + dayText(s.paid_date) : '')
      : s.status === 'cancelled' ? 'Cancelled' : (s.status ? words(s.status) : 'Due');
    return {
      id: s.record_id,
      // The server's step name; the payment type in words only when it is missing.
      name: present(s.step_name) ? String(s.step_name) : words(s.payment_type) || 'Payment',
      // The amount; else the server's amount_label; "From the signed letter"
      // only for older steps that carry neither.
      amount: present(s.amount) ? format(Number(s.amount)) : (present(s.amount_label) ? String(s.amount_label) : 'From the signed letter'),
      due: present(s.due_date) ? 'Due ' + dayText(s.due_date) : (s.due_date_basis_label ? String(s.due_date_basis_label) : 'No due date yet'),
      tag: tag,
      status: status,
    };
  }

  function stepsOf(schedule) {
    var list = schedule && Array.isArray(schedule.steps) ? schedule.steps : [];
    return list.slice().sort(function (a, b) { return (a.step_index || 0) - (b.step_index || 0); });
  }

  // ── Creating steps ───────────────────────────────────────────────
  var OUTCOMES = {
    ok: 'Payment steps created.',
    no_product: 'This matter has no product yet, so LANA does not know which payment schedule to use.',
    no_schedule: 'No payment schedule for this product yet. An admin can add one in the Firm Handbook.',
    type_missing: 'Payment schedules are not set up in the Firm Handbook yet. Ask an admin.',
    type_not_attached: 'Payment schedules are not turned on for this firm yet. Ask an admin.',
    has_payments: 'This matter already has payments, so LANA left them as they are.',
    disabled: 'Payment schedules are turned off.',
  };

  /** POST .../generate outcome: { text, link } (a Firm Handbook link for admins). */
  function generateOutcome(result, isAdmin) {
    var outcome = result && result.outcome ? String(result.outcome) : 'ok';
    return {
      text: OUTCOMES[outcome] || 'Done.',
      link: outcome === 'no_schedule' && isAdmin ? { label: 'Open the Firm Handbook', href: HANDBOOK_PAGE } : null,
    };
  }

  // ── Milestones ───────────────────────────────────────────────────
  /** A row per trigger the steps use (never a set date), with its mark. */
  function milestoneRows(steps, milestones) {
    var marks = {};
    (milestones && Array.isArray(milestones.milestones) ? milestones.milestones : []).forEach(function (m) { if (m && m.trigger) marks[m.trigger] = m; });
    var seen = {};
    var rows = [];
    (steps || []).forEach(function (s) {
      if (!s || !s.trigger || s.trigger === DATE_TRIGGER || seen[s.trigger]) return;
      seen[s.trigger] = true;
      var mark = marks[s.trigger];
      var done = !!(mark && mark.occurred_on);
      rows.push({
        trigger: s.trigger,
        label: String(s.trigger_label || (mark && mark.label) || words(s.trigger)),
        done: done,
        text: done ? 'Done ' + dayText(mark.occurred_on) + (mark.marked_by && mark.marked_by.name ? ' (marked by ' + mark.marked_by.name + ')' : '') : 'Not done yet',
      });
    });
    return rows;
  }

  function recomputeText(recompute) {
    var n = recompute && Array.isArray(recompute.updated) ? recompute.updated.length : 0;
    return n ? 'Updated ' + n + ' payment due ' + (n === 1 ? 'date' : 'dates') + '.' : 'No payment due dates changed.';
  }

  // ── Fees ─────────────────────────────────────────────────────────
  var ENGAGEMENT = { signed_uploaded: 'Signed copy uploaded, fees not confirmed yet', draft: 'Draft letter', none: 'No engagement letter' };
  var FEE_FIELDS = [
    { key: 'total_fee', label: 'Total fee', money: true },
    { key: 'co_counsel_fee', label: 'Co-counsel fee', money: true },
    { key: 'maintenance_fee', label: 'Maintenance fee per year', money: true },
    { key: 'initial_maintenance_year', label: 'First maintenance year' },
    { key: 'plan_type', label: 'Plan type' },
  ];

  function engagementText(engagement) {
    var e = engagement || {};
    if (e.status === 'signed') return 'Signed' + (e.signed_at ? ' ' + dayText(e.signed_at) : '');
    return ENGAGEMENT[e.status] || ENGAGEMENT.none;
  }

  function feeRows(fee, money) {
    if (!fee) return [];
    var format = typeof money === 'function' ? money : String;
    return FEE_FIELDS.filter(function (f) { return present(fee[f.key]); }).map(function (f) {
      return { label: f.label, value: f.money ? format(Number(fee[f.key])) : String(fee[f.key]) };
    });
  }

  function feeUpdatedText(fee) {
    if (!fee) return '';
    var who = fee.updated_by && fee.updated_by.name ? ' by ' + fee.updated_by.name : '';
    var when = fee.updated_at ? ' on ' + dayText(fee.updated_at) : '';
    return who || when ? 'Updated' + who + when : '';
  }

  /** "Still to collect: $X", or '' when the server does not know (null). */
  function stillToCollect(total, money) {
    if (!present(total) || !isFinite(Number(total))) return '';
    var format = typeof money === 'function' ? money : String;
    return 'Still to collect: ' + format(Number(total));
  }

  /**
   * The card's calm top: what's left to collect (of the total fee), how much
   * is collected (0-100), the next unpaid step and a steps summary.
   */
  function overview(fee, openTotal, steps, money) {
    var format = typeof money === 'function' ? money : String;
    var total = fee && present(fee.total_fee) && isFinite(Number(fee.total_fee)) ? Number(fee.total_fee) : null;
    var open = present(openTotal) && isFinite(Number(openTotal)) ? Number(openTotal) : null;
    var list = Array.isArray(steps) ? steps : [];
    var paid = list.filter(function (st) { return st && st.status === 'paid'; }).length;
    var live = list.filter(function (st) { return st && st.status !== 'cancelled'; });
    var nextStep = live.filter(function (st) { return st.status !== 'paid'; })[0] || null;
    var next = nextStep ? stepRow(nextStep, format) : null;
    return {
      open: open === null ? '' : format(open),
      ofTotal: total === null ? '' : 'of ' + format(total),
      collectedPct: total && open !== null ? Math.max(0, Math.min(100, Math.round(100 * (total - open) / total))) : null,
      next: next,
      stepsSummary: list.length ? (list.length + (list.length === 1 ? ' step' : ' steps')) + (paid ? ' · ' + paid + ' paid' : '') : '',
      allPaid: !!list.length && !nextStep,
    };
  }

  /** Both the schedule and the fees list payments: one "Fees and payments" card. */
  function cardPlan(state) {
    var s = state || {};
    var scheduleSteps = stepsOf(s.schedule).length;
    return scheduleSteps && s.fees ? { merged: true, title: 'Fees and payments' } : { merged: false, title: '' };
  }

  return {
    overview: overview,
    DATE_TRIGGER: DATE_TRIGGER,
    dayText: dayText,
    stepRow: stepRow,
    stepsOf: stepsOf,
    generateOutcome: generateOutcome,
    milestoneRows: milestoneRows,
    recomputeText: recomputeText,
    engagementText: engagementText,
    feeRows: feeRows,
    feeUpdatedText: feeUpdatedText,
    stillToCollect: stillToCollect,
    cardPlan: cardPlan,
  };
});
