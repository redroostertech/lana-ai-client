/**
 * Connector account switching screens: the choice after a sign-in with a
 * different account, Disconnect with what happens to the records, and the
 * connection's archives. Thin: the words and rules are in
 * connector-account-change.model.js, the calls in
 * services/connector-account-change-api.service.js. Styles:
 * css/connector-account-change.css.
 *
 *   LanaAccountChange.openDecision({ api, sourceId, pending, onDone })
 *   LanaAccountChange.openPending({ api, sourceId, onDone })
 *   LanaAccountChange.checkAfterSignIn({ api, sourceId, onDone })  after any sign-in
 *   LanaAccountChange.openFromConflict({ api, sourceId, pending, onDone })  after a 409
 *   LanaAccountChange.openDisconnect({ api, sourceId, name, onDone })
 *   LanaAccountChange.renderArchives(container, { api, sourceId })
 *
 * onDone receives { decision, message } (decision) or { records, message }
 * (disconnect); message is one sentence for the page.
 */
(function (global) {
  'use strict';

  function model() { return global.LanaAccountChangeModel; }
  function calls(api) { return global.LanaAccountChangeApi.create(api); }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function zone() {
    var user = global.api && global.api.user;
    return (user && user.timezone) || undefined;
  }

  function notice(text) {
    return text ? '<p class="acc-notice" role="alert">' + esc(text) + '</p>' : '';
  }

  // Pages that load these screens on demand (the chat setup card) have not
  // linked the stylesheet: add it, next to this script's own folder.
  var STYLESHEET = 'connector-account-change.css';
  var SCRIPT = 'js/shared/connector-account-change.js';
  function ensureStylesheet() {
    var doc = global.document;
    if (!doc) return;
    var links = doc.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < links.length; i += 1) {
      if ((links[i].getAttribute('href') || '').slice(-STYLESHEET.length) === STYLESHEET) return;
    }
    var scripts = doc.querySelectorAll('script[src]');
    for (var j = 0; j < scripts.length; j += 1) {
      var src = scripts[j].getAttribute('src') || '';
      var at = src.lastIndexOf(SCRIPT);
      if (at === -1) continue;
      var link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = src.slice(0, at) + 'css/' + STYLESHEET;
      doc.head.appendChild(link);
      return;
    }
  }

  function openModal(heading) {
    ensureStylesheet();
    var modal = global.Lex.Modal.open({ heading: heading, content: '<div class="acc-body"></div>', hideActions: true, size: 'md', closeOnOverlay: false });
    modal.classList.add('acc-modal');
    return modal;
  }

  function fill(modal, heading, body, footer) {
    modal.heading = heading;
    var root = modal.contentRoot;
    if (root) root.innerHTML = '<div class="acc-body">' + body + '</div>';
    modal.setFooterContent(footer);
  }

  function close(modal) {
    if (typeof modal.removeAfterClose === 'function') modal.removeAfterClose();
    else modal.open = false;
  }

  function finish(onDone, payload) {
    if (typeof onDone === 'function') onDone(payload);
  }

  // ── The choice after a sign-in with a different account ───────────

  function openDecision(opts) {
    var M = model();
    var service = calls(opts.api);
    var state = { pending: opts.pending, step: 'choose', decision: '', notice: '', busy: false };
    var timeZone = opts.timeZone || zone();
    var modal = openModal(M.view(state.pending, { timeZone: timeZone }).heading);

    function render() {
      var view = M.view(state.pending, { timeZone: timeZone });
      if (state.step === 'confirm') {
        var ask = M.confirmStep(state.decision, state.pending);
        fill(modal, ask.heading, '<p class="acc-text">' + esc(ask.text) + '</p>' + notice(state.notice),
          '<lex-btn variant="secondary" data-acc-back' + (state.busy ? ' disabled' : '') + '>Back</lex-btn>' +
          '<lex-btn variant="danger" data-acc-confirm' + (state.busy ? ' loading' : '') + '>' + esc(ask.confirmLabel) + '</lex-btn>');
        return;
      }
      var options = view.options.map(function (o) {
        return '<li class="acc-option"><lex-btn variant="' + esc(o.variant) + '" data-acc-decision="' + esc(o.decision) + '"' +
          (state.busy ? ' disabled' : '') + '>' + esc(o.label) + '</lex-btn><p class="acc-help">' + esc(o.help) + '</p></li>';
      }).join('');
      fill(modal, view.heading,
        '<p class="acc-text">' + esc(view.intro) + '</p>' +
        (view.expires ? '<p class="acc-expires">' + esc(view.expires) + '</p>' : '') +
        (view.unavailable ? '<p class="acc-unavailable">' + esc(view.unavailable) + '</p>' : '') +
        notice(state.notice) +
        (options ? '<ul class="acc-options">' + options + '</ul>' : ''),
        '<lex-btn variant="ghost" data-acc-decision="cancel"' + (state.busy ? ' disabled' : '') + '>' + esc(view.cancelLabel) + '</lex-btn>');
    }

    function reload() {
      return service.get(opts.sourceId).then(function (data) {
        var next = M.fromServer(data, opts.sourceId);
        if (!next) {
          close(modal);
          finish(opts.onDone, { decision: 'closed', message: state.notice });
          return;
        }
        state.pending = next;
        state.step = 'choose';
        render();
      }, function () {
        state.step = 'choose';
        render();
      });
    }

    function decide(decision, confirmed) {
      state.busy = true;
      render();
      return service.decide(opts.sourceId, M.decisionBody(state.pending, decision, confirmed)).then(function (data) {
        close(modal);
        var result = Object.assign({ decision: decision }, data || {});
        finish(opts.onDone, { decision: result.decision, message: M.doneText(result) });
      }, function (error) {
        var failure = M.decisionFailure(error);
        state.busy = false;
        state.notice = failure.message;
        if (failure.reload) return reload();
        render();
        return null;
      });
    }

    modal.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target : null;
      if (!target || state.busy) return;
      var pick = target.closest('[data-acc-decision]');
      if (pick) {
        var decision = pick.getAttribute('data-acc-decision');
        state.notice = '';
        if (M.confirmStep(decision, state.pending)) {
          state.decision = decision;
          state.step = 'confirm';
          render();
          return;
        }
        decide(decision, false);
        return;
      }
      if (target.closest('[data-acc-back]')) {
        state.step = 'choose';
        state.notice = '';
        render();
        return;
      }
      if (target.closest('[data-acc-confirm]')) decide(state.decision, true);
    });

    render();
    return modal;
  }

  /** Read the pending change and open its choice; resolves the modal, or null when nothing is pending. */
  function openPending(opts) {
    var M = model();
    return calls(opts.api).get(opts.sourceId).then(function (data) {
      var pending = M.fromServer(data, opts.sourceId);
      if (!pending) {
        finish(opts.onDone, { decision: 'none', message: 'There is no account change to decide. Nothing changed.' });
        return null;
      }
      return openDecision(Object.assign({}, opts, { pending: pending }));
    });
  }

  /**
   * After any sign-in: the callback may not carry the 409, so ask the server.
   * A pending change opens the choice; none (or a failed read) does nothing.
   */
  function checkAfterSignIn(opts) {
    var M = model();
    return calls(opts.api).get(opts.sourceId).then(function (data) {
      var pending = M.fromServer(data, opts.sourceId);
      return pending ? openDecision(Object.assign({}, opts, { pending: pending })) : null;
    }, function (error) {
      if (global.console) global.console.warn('[AccountChange] The account change could not be read after sign-in:', error && error.message);
      return null;
    });
  }

  /** After a 409: the server's current choices; if they cannot be read, the 409's own. */
  function openFromConflict(opts) {
    var M = model();
    return calls(opts.api).get(opts.sourceId).then(function (data) {
      var pending = M.fromServer(data, opts.sourceId);
      return pending ? openDecision(Object.assign({}, opts, { pending: pending })) : null;
    }, function () {
      return openDecision(opts);
    });
  }

  // ── Disconnect ─────────────────────────────────────────────────────

  function openDisconnect(opts) {
    var M = model();
    var service = calls(opts.api);
    var name = opts.name || 'this connection';
    var state = { choice: M.DEFAULT_RECORDS, confirmations: 0, notice: '', keepAllowed: false, busy: false };
    var modal = openModal('Disconnect ' + name);

    function render() {
      var steps = M.disconnectSteps(state.choice);
      if (state.confirmations < steps && state.asking) {
        var ask = M.DELETE_CONFIRMS[state.confirmations];
        fill(modal, ask.heading, '<p class="acc-text">' + esc(ask.text) + '</p>',
          '<lex-btn variant="secondary" data-acc-back>Back</lex-btn>' +
          '<lex-btn variant="danger" data-acc-confirm>' + esc(ask.confirmLabel) + '</lex-btn>');
        return;
      }
      var options = M.RECORD_CHOICES.map(function (c) { return { value: c.value, label: c.label, description: c.help }; });
      fill(modal, 'Disconnect ' + name,
        '<p class="acc-text">Syncing stops. What should happen to what this connection brought in?</p>' +
        '<lex-radio class="acc-records" name="records" value="' + esc(state.choice) + '" options="' + esc(JSON.stringify(options)) + '"></lex-radio>' +
        notice(state.notice) +
        (state.keepAllowed ? '<lex-btn variant="secondary" size="sm" data-acc-keep>Keep its records and disconnect</lex-btn>' : ''),
        '<lex-btn variant="ghost" data-acc-close' + (state.busy ? ' disabled' : '') + '>Cancel</lex-btn>' +
        '<lex-btn variant="' + (state.choice === 'delete' ? 'danger' : 'primary') + '" data-acc-disconnect' + (state.busy ? ' loading' : '') + '>Disconnect</lex-btn>');
    }

    function submit() {
      state.busy = true;
      state.asking = false;
      render();
      return service.disconnect(opts.sourceId, M.disconnectBody(state.choice, state.confirmations)).then(function (data) {
        close(modal);
        var result = Object.assign({ records: state.choice }, data || {});
        finish(opts.onDone, { records: result.records, message: M.disconnectText(result) });
      }, function (error) {
        var failure = M.disconnectFailure(error, state.choice);
        state.busy = false;
        state.confirmations = 0;
        state.notice = failure.message;
        state.keepAllowed = failure.keepAllowed;
        render();
      });
    }

    function go() {
      if (state.confirmations < M.disconnectSteps(state.choice)) {
        state.asking = true;
        render();
        return;
      }
      submit();
    }

    modal.addEventListener('lex-change', function (event) {
      if (!event.target || !event.target.closest || !event.target.closest('.acc-records')) return;
      state.choice = String(event.detail && event.detail.value || 'keep');
      state.confirmations = 0;
      state.notice = '';
      state.keepAllowed = false;
      render();
    });

    modal.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target : null;
      if (!target || state.busy) return;
      if (target.closest('[data-acc-close]')) { close(modal); return; }
      if (target.closest('[data-acc-disconnect]')) { state.confirmations = 0; state.notice = ''; go(); return; }
      if (target.closest('[data-acc-confirm]')) { state.confirmations += 1; go(); return; }
      if (target.closest('[data-acc-back]')) { state.confirmations = 0; state.asking = false; render(); return; }
      if (target.closest('[data-acc-keep]')) {
        state.choice = 'keep';
        state.confirmations = 0;
        state.keepAllowed = false;
        state.notice = '';
        submit();
      }
    });

    render();
    return modal;
  }

  // ── Archives ───────────────────────────────────────────────────────

  function renderArchives(container, opts) {
    if (!container) return Promise.resolve();
    var M = model();
    var service = calls(opts.api);
    var timeZone = opts.timeZone || zone();
    var state = { archives: [], open: null, page: 1, entityType: '', records: [], error: '', recordsError: '' };

    function recordsMarkup() {
      if (!state.open) return '';
      var row = M.archiveRow(state.open, { timeZone: timeZone });
      var pages = M.pageCount(state.open, state.entityType);
      var filter = '<lex-select class="acc-archive-type" label="Type" value="' + esc(state.entityType) + '" options="' +
        esc(JSON.stringify(row.kinds.map(function (k) { return { value: k, label: k }; }))) + '"></lex-select>';
      var list = state.recordsError
        ? notice(state.recordsError)
        : state.records.length
          ? '<ul class="acc-records-list">' + state.records.map(function (r) {
            return '<li class="acc-record"><span class="acc-record-title">' + esc(M.recordTitle(r)) + '</span></li>';
          }).join('') + '</ul>'
          : '<p class="acc-empty">No records here.</p>';
      return '<div class="acc-records-view"><h4 class="acc-records-heading">' + esc(row.title) + '</h4>' + filter + list +
        '<div class="acc-pager">' +
        '<lex-btn variant="secondary" size="sm" data-acc-page="prev"' + (state.page > 1 ? '' : ' disabled') + '>Previous</lex-btn>' +
        '<span class="acc-page">Page ' + state.page + ' of ' + pages + '</span>' +
        '<lex-btn variant="secondary" size="sm" data-acc-page="next"' + (state.page < pages ? '' : ' disabled') + '>Next</lex-btn>' +
        '</div></div>';
    }

    function render() {
      if (state.error) { container.innerHTML = notice(state.error); return; }
      if (!state.archives.length) {
        container.innerHTML = '<p class="acc-empty">No archives yet. When this connection switches accounts or disconnects with ' +
          '"Move its records to an archive", the old records are kept here.</p>';
        return;
      }
      container.innerHTML = '<ul class="acc-archives">' + state.archives.map(function (a) {
        var row = M.archiveRow(a, { timeZone: timeZone });
        return '<li class="acc-archive"><div class="acc-archive-text"><span class="acc-archive-title">' + esc(row.title) + '</span>' +
          '<span class="acc-archive-meta">' + esc([row.why, row.when, row.count].filter(Boolean).join(' · ')) + '</span></div>' +
          (row.kinds.length ? '<lex-btn variant="secondary" size="sm" data-acc-archive="' + esc(row.id) + '">View records</lex-btn>' : '') + '</li>';
      }).join('') + '</ul>' + recordsMarkup();
    }

    function loadRecords() {
      var query = M.recordsQuery({ entityType: state.entityType, page: state.page });
      return service.records(opts.sourceId, state.open.id, query).then(function (result) {
        state.records = result.records;
        state.recordsError = '';
        render();
      }, function (error) {
        state.records = [];
        state.recordsError = M.failureText(error);
        render();
      });
    }

    if (!container.dataset.accWired) {
      container.dataset.accWired = '1';
      container.addEventListener('click', function (event) {
        var target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        var open = target.closest('[data-acc-archive]');
        if (open) {
          var id = open.getAttribute('data-acc-archive');
          state.open = state.archives.filter(function (a) { return String(a.id) === id; })[0] || null;
          if (!state.open) return;
          state.page = 1;
          state.entityType = M.archiveRow(state.open).kinds[0] || '';
          if (state.entityType) loadRecords();
          return;
        }
        var page = target.closest('[data-acc-page]');
        if (page && !page.hasAttribute('disabled') && state.open) {
          var last = M.pageCount(state.open, state.entityType);
          state.page = Math.min(last, Math.max(1, state.page + (page.getAttribute('data-acc-page') === 'next' ? 1 : -1)));
          loadRecords();
        }
      });
      container.addEventListener('lex-change', function (event) {
        if (!event.target || !event.target.closest || !event.target.closest('.acc-archive-type')) return;
        var value = String(event.detail && event.detail.value || '');
        if (!value || value === state.entityType) return;
        state.entityType = value;
        state.page = 1;
        loadRecords();
      });
    }

    container.innerHTML = '<p class="acc-empty">Loading archives...</p>';
    return service.archives(opts.sourceId).then(function (list) {
      state.archives = list;
      render();
    }, function (error) {
      state.error = error && error.status === 403 ? M.failureText(error) : 'Archives could not be loaded. Try again in a moment.';
      render();
    });
  }

  var exported = {
    openDecision: openDecision, openPending: openPending, checkAfterSignIn: checkAfterSignIn, openFromConflict: openFromConflict,
    openDisconnect: openDisconnect, renderArchives: renderArchives
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (global) global.LanaAccountChange = exported;
})(typeof window !== 'undefined' ? window : globalThis);
