/**
 * Fees and payment steps on a matter (Documents tab, beside the engagement
 * letters): the payment schedule's steps (name, amount, due date or the
 * server's basis label, a source tag, status), "Create payment steps"
 * (idempotent; its outcome in words), milestones with "Mark done" and
 * "Undo" (and how many due dates moved), and the fees (engagement status,
 * fee fields in the firm currency, who updated them, "Still to collect").
 * When both the schedule and the fees list payments they share one "Fees
 * and payments" card, so no step is listed twice.
 *
 * A 404 (the feature off, or a matter the person cannot see) hides that
 * part. The server enforces matter write; a refusal shows in words. Words
 * come from js/shared/matter-payments.js (window.LanaMatterPayments).
 *
 *   LanaMatterPaymentsSection.mount(host, { api, matterId, isAdmin })
 */
(function (global) {
  'use strict';

  function P() { return global.LanaMatterPayments; }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  function unwrap(response) {
    return response && response.data !== undefined ? response.data : response;
  }

  // The firm's currency (Lex.Utils.getFirmCurrency, else USD); cents only
  // when the amount has them.
  function money(n) {
    var code = global.Lex && global.Lex.Utils && typeof global.Lex.Utils.getFirmCurrency === 'function' ? global.Lex.Utils.getFirmCurrency() : '';
    var digits = Math.round(n * 100) % 100 === 0 ? 0 : 2;
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: code || 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
    } catch (e) {
      return String(n);
    }
  }

  function errorText(error) {
    var data = error && error.data && typeof error.data === 'object' ? error.data : {};
    var body = data.error && typeof data.error === 'object' ? data.error : data;
    return (body && body.message) || (error && error.message) || 'Something went wrong. Try again.';
  }

  function today() {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  async function settle(promise) {
    try {
      return { ok: true, data: unwrap(await promise) };
    } catch (error) {
      return { ok: false, error: error };
    }
  }

  function stepsHtml(steps) {
    if (!steps.length) return '';
    return '<ul class="mp-steps">' + steps.map(function (s) {
      var row = P().stepRow(s, money);
      return '<li class="mp-step" data-mp-step="' + esc(row.id) + '">'
        + '<span class="mp-step__name">' + esc(row.name) + '</span>'
        + '<span class="mp-step__amount">' + esc(row.amount) + '</span>'
        + '<span class="mp-step__due">' + esc(row.due) + (row.tag ? ' <span class="mp-tag">' + esc(row.tag) + '</span>' : '') + '</span>'
        + '<span class="mp-step__status mp-step__status--' + esc(String(s.status || 'due')) + '">' + esc(row.status) + '</span>'
        + '</li>';
    }).join('') + '</ul>';
  }

  // Folded by default ("Milestones · 1 of 2 done"); stays open across redraws.
  function milestonesHtml(rows, open) {
    if (!rows.length) return '';
    var done = rows.filter(function (m) { return m.done; }).length;
    return '<details class="mp-fold mp-milestones-fold" data-mp-milestones-fold' + (open ? ' open' : '') + '>'
      + '<summary class="mp-fold__summary">Milestones <span class="mp-muted">' + done + ' of ' + rows.length + ' done</span></summary>'
      + '<ul class="mp-milestones">' + rows.map(function (m) {
      return '<li class="mp-milestone" data-mp-milestone="' + esc(m.trigger) + '">'
        + '<span class="mp-milestone__label">' + esc(m.label) + '</span>'
        + '<span class="mp-milestone__state">' + esc(m.text) + '</span>'
        + (m.done
          ? '<lex-btn variant="ghost" size="sm" data-mp-undo>Undo</lex-btn>'
          : '<span class="mp-milestone__mark"><lex-input size="sm" type="date" aria-label="' + esc('When ' + m.label + ' happened') + '" data-mp-date value="' + esc(today()) + '"></lex-input>'
            + '<lex-btn variant="secondary" size="sm" data-mp-mark>Mark done</lex-btn></span>')
        + '</li>';
    }).join('') + '</ul></details>';
  }

  // A fold (details) that stays open across redraws (state on the host).
  function fold(open, id, summary, body) {
    return '<details class="mp-fold" data-mp-fold="' + esc(id) + '"' + (open[id] ? ' open' : '') + '>'
      + '<summary class="mp-fold__summary">' + summary + '</summary><div class="mp-fold__body">' + body + '</div></details>';
  }

  // Calm top: what's left to collect, a bar, and the next payment.
  function topHtml(fees, steps) {
    var o = P().overview(fees && fees.fee, fees && fees.expected_open_total, steps, money);
    var engagement = fees ? '<p class="mp-sub">' + esc(P().engagementText(fees.engagement)) + '</p>' : '';
    var collect = o.open
      ? '<div class="mp-collect-top"><p class="mp-collect-top__line"><span class="mp-collect-top__label">Still to collect</span> '
        + '<strong class="mp-collect-top__amount">' + esc(o.open) + '</strong>' + (o.ofTotal ? ' <span class="mp-muted">' + esc(o.ofTotal) + '</span>' : '') + '</p>'
        + (o.collectedPct !== null ? '<div class="mp-bar" role="presentation"><span style="width:' + o.collectedPct + '%"></span></div>' : '') + '</div>'
      : '';
    var next = o.next
      ? '<div class="mp-next"><span class="mp-next__eyebrow">Next payment</span>'
        + '<span class="mp-next__line"><strong>' + esc(o.next.name) + '</strong> <span>' + esc(o.next.amount) + '</span></span>'
        + '<span class="mp-next__due">' + esc(o.next.due) + (o.next.tag ? ' <span class="mp-tag">' + esc(o.next.tag) + '</span>' : '') + '</span></div>'
      : (o.allPaid ? '<p class="mp-sub mp-sub--done">Every payment step is paid.</p>' : '');
    return { html: engagement + collect + next, stepsSummary: o.stepsSummary };
  }

  function feeDetailsHtml(fees) {
    var rows = P().feeRows(fees.fee, money);
    var updated = P().feeUpdatedText(fees.fee);
    return (rows.length ? '<dl class="mp-fees">' + rows.map(function (r) { return '<div><dt>' + esc(r.label) + '</dt><dd>' + esc(r.value) + '</dd></div>'; }).join('') + '</dl>' : '<p class="mp-muted">No fees recorded yet.</p>')
      + (updated ? '<p class="mp-muted">' + esc(updated) + '</p>' : '');
  }

  function calmHtml(view, open) {
    var steps = view.schedule ? P().stepsOf(view.schedule) : (view.fees && view.fees.payments || []).slice().sort(function (a, b) { return (a.step_index || 0) - (b.step_index || 0); });
    var top = topHtml(view.fees, steps);
    var data = view.schedule;
    var label = data && data.schedule ? data.schedule.label + (data.schedule.version ? ' (version ' + data.schedule.version + ')' : '') : '';
    var outcome = view.outcome
      ? '<p class="mp-message" role="status">' + esc(view.outcome.text)
        + (view.outcome.link ? ' <a href="' + esc(view.outcome.link.href) + '" data-mp-handbook>' + esc(view.outcome.link.label) + '</a>' : '') + '</p>'
      : '';
    var noSteps = !steps.length && view.schedule !== null && view.schedule !== undefined;
    var create = noSteps
      ? '<div class="mp-next"><span class="mp-next__eyebrow">Next step</span><span class="mp-next__line">No payment steps on this matter yet.</span>'
        + '<lex-btn variant="primary" size="sm" data-mp-generate>Create payment steps</lex-btn></div>'
      : '';
    var folds = (steps.length
        ? fold(open, 'steps', 'Payment steps <span class="mp-muted">' + esc(top.stepsSummary) + '</span>', (label ? '<p class="mp-muted">' + esc(label) + '</p>' : '') + stepsHtml(steps))
        : '')
      + (view.fees ? fold(open, 'fee', 'Fee details', feeDetailsHtml(view.fees)) : '')
      + milestonesHtml(P().milestoneRows(steps, view.milestones), !!view.milestonesOpen);
    return top.html + create + outcome + '<div class="mp-folds">' + folds + '</div>';
  }

  function feesHtml(fees, withPayments) {
    var rows = P().feeRows(fees.fee, money);
    var updated = P().feeUpdatedText(fees.fee);
    var collect = P().stillToCollect(fees.expected_open_total, money);
    return '<div class="mp-block">'
      + '<p class="mp-engagement">' + esc(P().engagementText(fees.engagement)) + '</p>'
      + (rows.length ? '<dl class="mp-fees">' + rows.map(function (r) { return '<div><dt>' + esc(r.label) + '</dt><dd>' + esc(r.value) + '</dd></div>'; }).join('') + '</dl>' : '<p class="mp-muted">No fees recorded yet.</p>')
      + (updated ? '<p class="mp-muted">' + esc(updated) + '</p>' : '')
      + (collect ? '<p class="mp-collect">' + esc(collect) + '</p>' : '')
      + (withPayments ? stepsHtml((fees.payments || []).slice().sort(function (a, b) { return (a.step_index || 0) - (b.step_index || 0); })) : '')
      + '</div>';
  }

  function scheduleHtml(view) {
    var data = view.schedule;
    var steps = P().stepsOf(data);
    var label = data && data.schedule ? data.schedule.label + (data.schedule.version ? ' (version ' + data.schedule.version + ')' : '') : '';
    var outcome = view.outcome
      ? '<p class="mp-message" role="status">' + esc(view.outcome.text)
        + (view.outcome.link ? ' <a href="' + esc(view.outcome.link.href) + '" data-mp-handbook>' + esc(view.outcome.link.label) + '</a>' : '') + '</p>'
      : '';
    return '<div class="mp-block">'
      + (label ? '<p class="mp-muted">' + esc(label) + '</p>' : '')
      + stepsHtml(steps)
      + (steps.length ? '' : '<p class="mp-muted">No payment steps on this matter yet.</p><lex-btn variant="secondary" size="sm" data-mp-generate>Create payment steps</lex-btn>')
      + outcome
      + milestonesHtml(P().milestoneRows(steps, view.milestones), !!view.milestonesOpen)
      + '</div>';
  }

  function cardHtml(title, body) {
    return '<section class="mp-card"><h4 class="mp-card__title">' + esc(title) + '</h4>' + body + '</section>';
  }

  async function mount(host, opts) {
    var o = opts || {};
    if (!host || !o.api || !P()) return;
    var view = { schedule: null, milestones: null, fees: null, outcome: null, message: '', error: '' };

    async function load() {
      var quiet = { quietStatuses: [403, 404] };
      var results = await Promise.all([
        // o.schedule === false: the caller doesn't want the schedule.
        o.schedule !== false && typeof o.api.getPaymentSchedule === 'function' ? settle(o.api.getPaymentSchedule(o.matterId, quiet)) : { ok: false },
        o.schedule !== false && typeof o.api.getMilestones === 'function' ? settle(o.api.getMilestones(o.matterId, quiet)) : { ok: false },
        typeof o.api.getMatterFees === 'function' ? settle(o.api.getMatterFees(o.matterId, quiet)) : { ok: false },
      ]);
      view.schedule = results[0].ok ? results[0].data : null;
      view.milestones = results[1].ok ? results[1].data : null;
      view.fees = results[2].ok ? results[2].data : null;
      // Shown by data, never an empty card: fees only with a fee record or
      // payments; the schedule only with steps or a firm schedule for this
      // matter. With neither, only admins see it, since they can add one in
      // the Firm Handbook (non-admins could do nothing with it).
      if (view.fees) {
        var hasPayments = Array.isArray(view.fees.payments) && view.fees.payments.length > 0;
        if (!view.fees.fee && !hasPayments) view.fees = null;
      }
      if (view.schedule && !P().stepsOf(view.schedule).length && !view.schedule.schedule && !o.isAdmin) view.schedule = null;
    }

    function draw() {
      view.milestonesOpen = !!host._mpMilestonesOpen;
      if (!view.schedule && !view.fees) {
        host.hidden = true;
        host.innerHTML = '';
        return;
      }
      var plan = P().cardPlan({ schedule: view.schedule, fees: view.fees });
      var message = view.error
        ? '<p class="mp-message mp-message--error" role="alert">' + esc(view.error) + '</p>'
        : (view.message ? '<p class="mp-message" role="status">' + esc(view.message) + '</p>' : '');
      // One calm card: still to collect, the next payment, then folds for
      // the steps, fee details and milestones.
      var title = view.fees && (view.schedule || (view.fees.payments || []).length) ? 'Fees and payments' : (view.fees ? 'Fees' : 'Payment schedule');
      var html = cardHtml(title, message + calmHtml(view, host._mpOpen));
      host.innerHTML = '<div class="mp">' + html + '</div>';
      host.hidden = false;
    }

    async function act(work) {
      view.error = '';
      view.message = '';
      try {
        await work();
      } catch (error) {
        view.error = errorText(error);
      }
      await load();
      draw();
    }

    host._mpOpen = host._mpOpen || {};
    if (!host._mpBound) {
      host._mpBound = true;
      host.addEventListener('toggle', function (event) {
        var f = event.target;
        if (f && f.getAttribute && f.getAttribute('data-mp-fold')) host._mpOpen[f.getAttribute('data-mp-fold')] = f.open;
      }, true);
      host.addEventListener('toggle', function (event) {
        var fold = event.target;
        if (fold && fold.hasAttribute && fold.hasAttribute('data-mp-milestones-fold')) host._mpMilestonesOpen = fold.open;
      }, true);
      host.addEventListener('click', function (event) {
        var t = event.target && event.target.closest ? event.target : null;
        if (!t) return;
        if (t.closest('[data-mp-generate]')) {
          act(async function () {
            var result = unwrap(await o.api.generatePaymentSchedule(o.matterId));
            view.outcome = P().generateOutcome(result, !!o.isAdmin);
          }).then(function () {
            // Keep the outcome on screen after the reload.
            draw();
          });
          return;
        }
        var row = t.closest('[data-mp-milestone]');
        if (!row) return;
        var trigger = row.getAttribute('data-mp-milestone');
        if (t.closest('[data-mp-mark]')) {
          var input = row.querySelector('[data-mp-date]');
          var day = input ? String(input.value || input.getAttribute('value') || '').slice(0, 10) : '';
          act(async function () {
            var result = unwrap(await o.api.markMilestone(o.matterId, trigger, day));
            view.message = P().recomputeText(result && result.recompute);
          });
          return;
        }
        if (t.closest('[data-mp-undo]')) {
          act(async function () {
            await o.api.undoMilestone(o.matterId, trigger);
            view.message = 'Mark removed.';
          });
        }
      });
    }

    await load();
    draw();
  }

  global.LanaMatterPaymentsSection = { mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
