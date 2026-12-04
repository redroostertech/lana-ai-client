/**
 * "Send to client": the send dialog and the share panel (Lex modal and
 * drawer). Used from the engagement letter section, the matter documents
 * menu and the File Editor's signatures panel.
 *
 * Chef owns every rule (who may sign, when signing is allowed, when the
 * share is complete) and refuses what breaks them; this module renders
 * and calls it, and shows each refusal as the server wrote it. Words,
 * view models and request bodies come from js/shared/client-share.js
 * (window.LanaClientShare). Styles: css/components/client-share.css.
 * With Signature on, the send dialog and "Send next round" offer "Mark where
 * people sign" (js/components/client-share-fields.js).
 *
 *   LanaClientShareUI.openSendDialog({ api, documentId, documentTitle, contacts,
 *     send(body)?, onSent(result) }) -> { modal, close }
 *   LanaClientShareUI.openPanel({ api, shareId, onOpenDocument(documentId, { review }), onChanged }) -> drawer
 *   LanaClientShareUI.mountPanel(host, { api, shareId, ... }) -> Promise<{ reload }>
 *   LanaClientShareUI.badgeHtml(summary, documentId) -> HTML for a status button
 */
(function (global) {
  'use strict';

  function S() { return global.LanaClientShare; }
  function FieldsUI() { return global.LanaClientShareFields && global.LanaClientShareFieldsUI; }

  // Marks for where people sign, when the page loaded the placement view and
  // the api can fetch the preview (method name on api).
  function marksFor(api, method, id) {
    var ui = FieldsUI();
    if (!ui || !api || typeof api[method] !== 'function' || !id) return null;
    return ui.createMarks(function () { return api[method](id); });
  }

  // The button and summary under the Signature toggle (empty when it is off).
  function drawMarks(root, scope, marks, recipients) {
    var slot = root.querySelector('[data-cs-marks-slot="' + scope + '"]');
    if (!slot || !marks) return;
    var sign = root.querySelector('[data-cs-perm="sign"][data-cs-scope="' + scope + '"]');
    var on = !!sign && !sign.hasAttribute('disabled') && (typeof sign.checked === 'boolean' ? sign.checked : sign.hasAttribute('checked'));
    marks.prune(recipients);
    var html = on ? FieldsUI().marksHtml(scope, marks, global.LanaClientShareFields.signersOf(recipients)) : '';
    // Unchanged: keep the button, so a blur that redraws cannot eat the click.
    if (slot._csHtml !== html) { slot._csHtml = html; slot.innerHTML = html; }
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  function attrJson(value) { return esc(JSON.stringify(value)); }

  function toast(kind, message) {
    var t = global.Lex && global.Lex.Toast;
    if (t && typeof t[kind] === 'function') t[kind](message);
  }

  async function copyText(value) {
    try {
      await global.navigator.clipboard.writeText(value);
      toast('success', 'Link copied');
    } catch (e) {
      toast('error', 'The link could not be copied. Select it and copy it by hand.');
    }
  }

  function defaultOpenDocument(documentId, how) {
    var extra = how && how.review ? { review: how.review } : null;
    if (typeof global._navToFileViewer === 'function') { global._navToFileViewer(documentId, null, extra); return; }
    if (global.Lex && global.Lex.Nav && typeof global.Lex.Nav.go === 'function') {
      global.Lex.Nav.go('file-viewer.html', { params: Object.assign({ id: documentId }, extra || {}) });
    }
  }

  // Where "Set up email" goes. Mail is sent first from the person's own
  // connected account, which everyone connects in Settings, Plugins &
  // Connections (a standalone page; its section comes from the hash and it
  // has no way to preselect a connector). Admins also get the firm's Data
  // Connectors page. Replaceable in tests.
  var nav = {
    personal: function () { global.location.href = 'settings-v2.html#plugins'; },
    firm: function (connector) {
      if (global.Lex && global.Lex.Nav && typeof global.Lex.Nav.go === 'function') {
        global.Lex.Nav.go('data-connectors.html', connector ? { params: { connector: connector } } : {});
      }
    }
  };

  function isAdmin() {
    var auth = global.Lex && global.Lex.Auth;
    return !!(auth && typeof auth.isAdmin === 'function' && auth.isAdmin());
  }

  // The dialog or drawer it was opened from closes first.
  function openEmailSetup(button) {
    var overlay = button && button.closest ? button.closest('lex-modal, lex-drawer') : null;
    if (overlay) { overlay.open = false; if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
    if (button.getAttribute('data-cs-setup-email') === 'firm') nav.firm(button.getAttribute('data-cs-connector') || '');
    else nav.personal();
  }

  function setupHtml(setup) {
    if (!setup) return '';
    var firm = isAdmin()
      ? '<lex-btn variant="ghost" size="sm" data-cs-setup-email="firm" data-cs-connector="' + esc(setup.connector) + '">Firm email settings</lex-btn>'
      : '';
    return '<div class="cs-setup" role="status"><p class="cs-setup__text">' + esc(setup.message) + '</p>'
      + '<span class="cs-setup__actions">' + firm
      + '<lex-btn variant="primary" size="sm" leading-icon="plug" data-cs-setup-email="personal">Set up email</lex-btn></span></div>';
  }

  // ── Shared bits ───────────────────────────────────────────────

  // gate (signGateOf plus suggestMode): when signing is not allowed the Signature toggle is
  // off and disabled with Chef's reason; a warning shows under it.
  function toggleHtml(perm, checked, scope, gate) {
    var blocked = perm.key === 'sign' && gate && gate.allowed === false;
    var copies = perm.key === 'suggest' && gate && gate.suggestMode === 'copies';
    var notes = blocked
      ? '<p class="cs-perm__help cs-perm__help--blocked" data-cs-sign-blocked>' + esc(gate.reason) + '</p>'
      : copies
        ? '<p class="cs-perm__help" data-cs-suggest-copies>Their changes come back as a copy to read, not as redlines.</p>'
        : '<p class="cs-perm__help">' + esc(perm.help) + '</p>'
        + (perm.key === 'sign' && gate && gate.warning ? '<p class="cs-perm__help cs-perm__help--warning" data-cs-sign-warning>' + esc(gate.warning) + '</p>' : '');
    return '<div class="cs-perm"><lex-toggle size="sm" label="' + esc(perm.label) + '" data-cs-perm="' + esc(perm.key) + '"'
      + ' data-cs-scope="' + esc(scope) + '"' + (checked && !blocked ? ' checked' : '') + (blocked ? ' disabled' : '') + '></lex-toggle>'
      + notes + '</div>';
  }

  function togglesHtml(permissions, scope, gate) {
    return '<fieldset class="cs-perms" data-cs-perms="' + esc(scope) + '"><legend class="cs-label">What they can do</legend>'
      + S().PERMISSIONS.map(function (perm) { return toggleHtml(perm, permissions[perm.key] === true, scope, gate); }).join('')
      + '</fieldset>';
  }

  function readToggles(root, scope) {
    var out = {};
    Array.prototype.forEach.call(root.querySelectorAll('[data-cs-perm][data-cs-scope="' + scope + '"]'), function (el) {
      var on = typeof el.checked === 'boolean' ? el.checked : el.hasAttribute('checked');
      out[el.getAttribute('data-cs-perm')] = on && !el.hasAttribute('disabled');
    });
    return out;
  }

  function errorsHtml(errors) {
    if (!errors || !errors.length) return '';
    return '<ul class="cs-errors">' + errors.map(function (e) { return '<li>' + esc(e.message) + '</li>'; }).join('') + '</ul>';
  }

  function setMessage(el, text, isError) {
    if (!el) return;
    el.textContent = text || '';
    el.className = 'cs-message' + (isError ? ' cs-message--error' : '');
    el.setAttribute('role', isError ? 'alert' : 'status');
  }

  // One Idempotency-Key per user action, kept while that action may be tried again.
  function newKey() {
    var c = global.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    return String(Date.now()) + '-' + Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2);
  }

  // A send that got no answer may still have gone through; say so calmly.
  function sendErrorText(error) {
    var words = S().errorText(error);
    return S().isNoAnswer(error) ? words + ' Trying again is safe. It will not send twice.' : words;
  }

  function rulesOf(response) {
    return Object.assign({}, S().signGateOf(response), { suggestMode: S().suggestModeOf(response) });
  }

  // "Sent again. Sent from avery@firm.com." when the answer says where from.
  function withSentFrom(notice, recipientId) {
    return function (result) {
      var from = S().sentFromOf(result, recipientId);
      return from ? notice + ' ' + from + '.' : notice;
    };
  }

  function setBusy(btn, busy) {
    if (!btn) return;
    if (busy) { btn.setAttribute('loading', ''); btn.setAttribute('disabled', ''); }
    else { btn.removeAttribute('loading'); btn.removeAttribute('disabled'); }
  }

  /** A status button for a document row (opens the share panel). */
  function badgeHtml(summary, documentId) {
    if (!summary || !summary.id) return '';
    return '<button type="button" class="cs-badge cs-badge--' + esc(summary.tone) + '" data-action="client-share"'
      + ' data-doc-id="' + esc(documentId) + '" data-share-id="' + esc(summary.id) + '" title="See who opened, replied or signed">'
      + 'Client: ' + esc(summary.statusLabel) + '</button>';
  }

  // ── Send dialog ───────────────────────────────────────────────

  function recipientRowHtml(r, index, count) {
    return '<div class="cs-recipient" data-cs-row="' + index + '">'
      + '<lex-input size="sm" label="Name" data-cs-name value="' + esc(r.name) + '" placeholder="Full name"></lex-input>'
      + '<lex-input size="sm" type="email" label="Email" data-cs-email value="' + esc(r.email) + '" placeholder="name@example.com"></lex-input>'
      + '<lex-select size="sm" label="Can" data-cs-role options="' + attrJson(S().ROLE_OPTIONS) + '" value="' + esc(r.role) + '"></lex-select>'
      + (count > 1
        ? '<lex-btn class="cs-recipient__remove" variant="ghost" size="sm" icon leading-icon="x" aria-label="Remove person ' + (index + 1) + '" data-cs-remove="' + index + '"></lex-btn>'
        : '<span class="cs-recipient__remove" aria-hidden="true"></span>')
      + '</div>';
  }

  function readRecipients(root) {
    return Array.prototype.map.call(root.querySelectorAll('[data-cs-row]'), function (row) {
      var name = row.querySelector('[data-cs-name]');
      var email = row.querySelector('[data-cs-email]');
      var role = row.querySelector('[data-cs-role]');
      return { name: name ? name.value : '', email: email ? email.value : '', role: role ? String(role.value || 'signer') : 'signer' };
    });
  }

  // A link-only signer's code, read out by phone. Shown, never logged.
  function codeHtml(r) {
    return r.signingCode
      ? '<span class="cs-code"><span>Signing code <strong class="cs-code__value">' + esc(r.signingCode) + '</strong></span>'
        + '<span class="cs-code__note">Give this code to them by phone, not in the same message as the link.</span></span>'
      : '';
  }

  // After a send: who was emailed and from where, then the links to copy.
  function linksHtml(rows, setup, emailed) {
    var sent = emailed && emailed.length
      ? '<p class="cs-intro">Emailed:</p><ul class="cs-list" data-cs-emailed>' + emailed.map(function (r) {
        return '<li class="cs-list__item"><span class="cs-person"><strong>' + esc(r.name) + '</strong><span class="cs-muted">' + esc(r.email) + '</span>'
          + '<span class="cs-delivery cs-delivery--' + esc(r.delivery) + '">' + esc(r.deliveryText) + '</span></span></li>';
      }).join('') + '</ul>'
      : '';
    return '<div class="cs-links">' + setupHtml(setup) + sent
      + (rows.length ? '<p class="cs-intro">These people did not get an email. Copy each link and send it to them yourself.</p>' : '')
      + (rows.length ? '<ul class="cs-list">' : '') + rows.map(function (r) {
        return '<li class="cs-list__item"><span class="cs-person"><strong>' + esc(r.name) + '</strong><span class="cs-muted">' + esc(r.email) + '</span>'
          + codeHtml(r)
          + '</span>'
          + '<lex-btn variant="secondary" size="sm" leading-icon="copy" data-cs-copy="' + esc(r.link) + '">Copy link</lex-btn></li>';
      }).join('') + (rows.length ? '</ul>' : '') + '</div>';
  }

  function openSendDialog(opts) {
    var o = opts || {};
    var doc = global.document;
    var form = S().defaultSendForm(o.contacts);
    var busy = false;
    var sendKey = null;
    var done = false;
    var marks = marksFor(o.api, 'getClientSharePreview', o.documentId);

    var modal = doc.createElement('lex-modal');
    modal.setAttribute('heading', 'Send to client');
    modal.setAttribute('size', 'lg');
    modal.setAttribute('data-testid', 'client-share-send');
    modal.setAttribute('footer-content',
      '<lex-btn type="button" variant="secondary" data-cs-cancel>Cancel</lex-btn>'
      + '<lex-btn type="button" variant="primary" leading-icon="send" data-cs-send>Send</lex-btn>');
    modal.innerHTML = '<div class="cs-body" data-cs-body>'
      + '<p class="cs-intro">Send <strong>' + esc(S().titleOf(o.documentTitle)) + '</strong> to people outside your firm. '
      + 'They get a private link. It opens in a web browser, with no LANA account needed.</p>'
      + '<div class="cs-section"><span class="cs-label">Send to</span><div class="cs-recipients" data-cs-recipients></div>'
      + '<lex-btn variant="ghost" size="sm" leading-icon="plus" data-cs-add>Add another person</lex-btn></div>'
      + togglesHtml(form.permissions, 'send', o.signGate)
      + '<div data-cs-marks-slot="send"></div>'
      + '<lex-textarea label="Message (optional)" rows="3" data-cs-message placeholder="A short note they see with the document"></lex-textarea>'
      + '<lex-input class="cs-expiry" size="sm" type="number" label="Link works for (days)" data-cs-expiry value="' + esc(form.expiresInDays) + '"'
      + ' help="From 1 to ' + S().MAX_EXPIRY_DAYS + ' days."></lex-input>'
      + '<div data-cs-errors></div>'
      + '<p class="cs-message" role="status" data-cs-msg></p>'
      + '</div>';
    doc.body.appendChild(modal);

    var body = modal.querySelector('[data-cs-body]');
    var rowsHost = modal.querySelector('[data-cs-recipients]');
    var errorsHost = modal.querySelector('[data-cs-errors]');
    var msg = modal.querySelector('[data-cs-msg]');

    function drawRows() {
      rowsHost.innerHTML = form.recipients.map(function (r, i) { return recipientRowHtml(r, i, form.recipients.length); }).join('');
    }

    function readForm() {
      form.recipients = readRecipients(rowsHost);
      form.permissions = readToggles(modal, 'send');
      var m = modal.querySelector('[data-cs-message]');
      var e = modal.querySelector('[data-cs-expiry]');
      form.message = m ? m.value : '';
      form.expiresInDays = e ? e.value : form.expiresInDays;
      form.engagementLetterId = o.engagementLetterId || '';
      return form;
    }

    function close() {
      modal.open = false;
      if (modal.parentNode) modal.parentNode.removeChild(modal);
    }

    function redrawMarks() {
      if (!done) drawMarks(modal, 'send', marks, readRecipients(rowsHost));
    }

    function setFooter(html) {
      if (typeof modal.setFooterContent === 'function') modal.setFooterContent(html);
      else modal.setAttribute('footer-content', html);
    }

    async function send() {
      if (busy) return;
      if (done) { close(); return; }
      var checked = S().validateSendForm(readForm());
      errorsHost.innerHTML = errorsHtml(checked.errors);
      if (!checked.ok) { setMessage(msg, ''); return; }
      redrawMarks();
      var sendBody = marks ? marks.body(checked.body, checked.body.permissions.sign) : checked.body;
      busy = true;
      var btn = modal.querySelector('[data-cs-send]');
      setBusy(btn, true);
      setMessage(msg, 'Sending... This can take a minute.');
      if (!sendKey) sendKey = newKey();
      var sendOpts = { idempotencyKey: sendKey };
      try {
        var result = typeof o.send === 'function' ? await o.send(sendBody, sendOpts) : await o.api.createClientShare(o.documentId, sendBody, sendOpts);
        var links = S().linkOnlyRecipients(result);
        var setup = S().emailSetupOf(result);
        var emailed = S().emailedRecipients(result);
        done = true;
        if (typeof o.onSent === 'function') o.onSent(result);
        if (links.length || setup || emailed.length) {
          body.innerHTML = linksHtml(links, setup, emailed);
          setFooter('<lex-btn type="button" variant="primary" data-cs-send>Done</lex-btn>');
        } else {
          var n = checked.body.recipients.length;
          toast('success', 'Sent to ' + n + (n === 1 ? ' person.' : ' people.'));
          close();
        }
      } catch (error) {
        if (!S().isNoAnswer(error)) sendKey = null;
        var changed = marks && global.LanaClientShareFields.isDocumentChanged(error);
        if (changed) { marks.reset(); redrawMarks(); }
        setMessage(msg, changed ? global.LanaClientShareFields.DOCUMENT_CHANGED_TEXT : sendErrorText(error), true);
        setBusy(btn, false);
      }
      busy = false;
    }

    modal.addEventListener('click', function (event) {
      var t = event.target && event.target.closest ? event.target : null;
      if (!t) return;
      if (t.closest('[data-cs-send]')) { send(); return; }
      if (t.closest('[data-cs-cancel]')) { close(); return; }
      var copy = t.closest('[data-cs-copy]');
      if (copy) { copyText(copy.getAttribute('data-cs-copy')); return; }
      var setupBtn = t.closest('[data-cs-setup-email]');
      if (setupBtn) { openEmailSetup(setupBtn); return; }
      if (marks && t.closest('[data-cs-mark="send"]')) {
        marks.edit(global.LanaClientShareFields.signersOf(readRecipients(rowsHost))).then(redrawMarks);
        return;
      }
      if (t.closest('[data-cs-add]')) {
        readForm();
        form.recipients.push(S().blankRecipient(form.recipients.length ? 'reviewer' : 'signer'));
        drawRows();
        return;
      }
      var remove = t.closest('[data-cs-remove]');
      if (remove) {
        readForm();
        form.recipients.splice(Number(remove.getAttribute('data-cs-remove')), 1);
        if (!form.recipients.length) form.recipients.push(S().blankRecipient('signer'));
        drawRows();
        redrawMarks();
      }
    });
    // The Signature toggle, a role or an email changed: show or hide the
    // button and drop the boxes of anyone who no longer signs.
    modal.addEventListener('lex-change', redrawMarks);
    modal.addEventListener('change', redrawMarks);
    // Typing a signer's email counts at once, not only when the field loses focus.
    modal.addEventListener('input', redrawMarks);
    modal.addEventListener('lex-close', close);
    drawRows();
    redrawMarks();
    modal.open = true;
    // Whether this document may be signed, before any share exists.
    if (!o.signGate && o.api && typeof o.api.getClientShares === 'function' && o.documentId) {
      Promise.resolve().then(function () { return o.api.getClientShares(o.documentId, { quietStatuses: [404] }); }).then(function (r) {
        applyGate(rulesOf(r));
      }, function () { /* Chef still refuses on send */ });
    }

    function applyGate(gate) {
      var perms = modal.querySelector('[data-cs-perms="send"]');
      if (!perms || done || (gate.allowed && !gate.warning && gate.suggestMode !== 'copies')) return;
      var current = readToggles(modal, 'send');
      perms.outerHTML = togglesHtml(current, 'send', gate);
      redrawMarks();
    }

    return { modal: modal, close: close, send: send, applyGate: applyGate };
  }

  // ── Share panel ───────────────────────────────────────────────

  function personHtml(r, vm) {
    var times = [r.openedText, r.signedText].filter(Boolean).join(' · ');
    var actions = '';
    if (r.linkOnly && r.link) actions += '<lex-btn variant="ghost" size="sm" leading-icon="copy" data-cs-copy="' + esc(r.link) + '">Copy link</lex-btn>';
    if (vm.canResend && r.id && r.status !== 'signed' && r.status !== 'declined') {
      actions += '<lex-btn variant="ghost" size="sm" leading-icon="refresh-cw" data-cs-resend="' + esc(r.id) + '">Resend</lex-btn>';
    }
    if (vm.canReplaceLink && r.id && r.status !== 'signed') {
      actions += '<lex-btn variant="ghost" size="sm" leading-icon="link" data-cs-replace="' + esc(r.id) + '">Replace link</lex-btn>';
    }
    var code = codeHtml(r);
    return '<li class="cs-list__item">'
      + '<span class="cs-person"><strong>' + esc(r.name) + '</strong>'
      + '<span class="cs-muted">' + esc([r.email, r.roleLabel].filter(Boolean).join(' · ')) + '</span>'
      // "Copy the link and send it yourself" is an instruction: none once the share has ended.
      + (r.deliveryText && (vm.open || !r.linkOnly) ? '<span class="cs-delivery cs-delivery--' + esc(r.delivery) + '">' + esc(r.deliveryText) + '</span>' : '')
      + code
      + (r.reference ? '<span class="cs-muted cs-ref">Reference: ' + esc(r.reference) + '</span>' : '')
      + (times ? '<span class="cs-muted">' + esc(times) + '</span>' : '') + '</span>'
      + '<span class="cs-person__status cs-person__status--' + esc(r.status) + '">' + esc(r.statusLabel) + '</span>'
      + (actions ? '<span class="cs-actions">' + actions + '</span>' : '')
      + '</li>';
  }

  function messagesHtml(vm) {
    var items = vm.messages.length
      ? '<ul class="cs-thread">' + vm.messages.map(function (m) {
        return '<li class="cs-msg' + (m.fromFirm ? ' cs-msg--firm' : '') + '">'
          + '<span class="cs-msg__meta"><strong>' + esc(m.author) + '</strong> ' + esc(m.whenText) + '</span>'
          + '<p class="cs-msg__body">' + esc(m.body) + '</p></li>';
      }).join('') + '</ul>'
      : '<p class="cs-muted">No comments or questions yet.</p>';
    var reply = vm.canReply
      ? '<div class="cs-reply"><lex-textarea label="Reply" rows="2" data-cs-reply placeholder="Answer a question or add a note"></lex-textarea>'
        + '<lex-btn variant="secondary" size="sm" leading-icon="send" data-cs-reply-send>Send reply</lex-btn></div>'
      : '';
    return '<section class="cs-section"><h3 class="cs-heading">Comments and questions</h3>' + items + reply + '</section>';
  }

  function editsHtml(vm) {
    if (!vm.pendingEdits.length) return '';
    return '<section class="cs-section"><h3 class="cs-heading">Suggested edits to decide</h3>'
      + '<p class="cs-muted">Nothing changes in your copy until you accept an edit.</p>'
      + '<ul class="cs-list">' + vm.pendingEdits.map(function (e) {
        return '<li class="cs-list__item"><span class="cs-person">' + esc(e.text) + '</span>'
          + '<lex-btn variant="secondary" size="sm" data-cs-review="' + esc(e.reviewDocumentId) + '">Review edits</lex-btn></li>';
      }).join('') + '</ul></section>';
  }

  // Edits Chef could not turn into redlines: read them, then dismiss.
  // Responses Chef did not count: never silent.
  function refusedHtml(vm) {
    if (!vm.refused || !vm.refused.length) return '';
    return '<section class="cs-section" data-cs-refused><h3 class="cs-heading">Did not count</h3><ul class="cs-list">'
      + vm.refused.map(function (r) {
        return '<li class="cs-list__item"><span class="cs-person"><strong>' + esc(r.name) + '</strong>'
          + (r.whenText ? '<span class="cs-muted">' + esc(r.whenText) + '</span>' : '')
          + '<span class="cs-refused__reason">' + esc(r.reason) + '</span></span></li>';
      }).join('') + '</ul></section>';
  }

  function unplacedHtml(vm) {
    if (!vm.unplacedEdits.length) return '';
    return '<section class="cs-section"><h3 class="cs-heading">Changes to read</h3>'
      + '<p class="cs-muted">LANA could not turn these changes into redlines. Open their copy to read them, then dismiss.</p>'
      + '<ul class="cs-list">' + vm.unplacedEdits.map(function (e) {
        return '<li class="cs-list__item"><span class="cs-person">' + esc(e.text)
          + (e.reason ? '<span class="cs-muted">' + esc(e.reason) + '</span>' : '') + '</span>'
          + '<span class="cs-actions">'
          + (e.documentId ? '<lex-btn variant="secondary" size="sm" data-cs-open="' + esc(e.documentId) + '">Open their copy</lex-btn>' : '')
          + (vm.open && e.id ? '<lex-btn variant="ghost" size="sm" data-cs-dismiss="' + esc(e.id) + '">Dismiss</lex-btn>' : '')
          + '</span></li>';
      }).join('') + '</ul></section>';
  }

  function roundHtml(vm) {
    if (!vm.canSendRound) return '';
    var permissions = vm.round ? vm.round.permissions : S().DEFAULT_PERMISSIONS;
    return '<details class="cs-fold" data-cs-round-fold><summary class="cs-fold__summary">Send next round</summary>'
      + '<div class="cs-fold__body"><p class="cs-muted">Sends the newest version of the document to everyone. Signatures on earlier versions no longer count.</p>'
      + togglesHtml(permissions, 'round', Object.assign({}, vm.signGate, { suggestMode: vm.suggestMode }))
      + '<div data-cs-marks-slot="round"></div>'
      + '<lex-textarea label="Message (optional)" rows="2" data-cs-round-message></lex-textarea>'
      + '<lex-btn variant="primary" size="sm" leading-icon="send" data-cs-round-send>Send next round</lex-btn></div></details>';
  }

  function panelHtml(vm) {
    var signed = vm.signedDocumentId
      ? '<div class="cs-done"><span>Everyone signed. The signed copy is saved to this matter.</span>'
        + '<span class="cs-actions"><lex-btn variant="secondary" size="sm" leading-icon="send" data-cs-send-signed>Email signed copy</lex-btn>'
        + '<lex-btn variant="primary" size="sm" leading-icon="file-check" data-cs-open="' + esc(vm.signedDocumentId) + '">Open signed copy</lex-btn></span></div>'
      : (vm.completed ? '<div class="cs-done"><span>Everyone signed.</span><lex-btn variant="secondary" size="sm" leading-icon="send" data-cs-send-signed>Email signed copy</lex-btn></div>' : '');
    var attention = vm.attention ? '<p class="cs-attention" role="status">' + esc(vm.attention) + '</p>' : '';
    return '<div class="cs-panel" data-testid="client-share-panel">'
      + '<header class="cs-panel__head"><span class="cs-badge cs-badge--' + esc(vm.tone) + '">' + esc(vm.statusLabel) + '</span>'
      + '<span class="cs-panel__title">' + esc(vm.title) + '</span></header>'
      + '<p class="cs-muted">' + esc([vm.roundText, vm.expiresText].filter(Boolean).join(' · ')) + '</p>'
      + attention
      + signed
      + '<div data-cs-setup></div>'
      + '<p class="cs-message" role="status" data-cs-msg></p>'
      + '<section class="cs-section"><h3 class="cs-heading">People</h3><ul class="cs-list">' + vm.recipients.map(function (r) { return personHtml(r, vm); }).join('') + '</ul></section>'
      + refusedHtml(vm)
      + editsHtml(vm)
      + unplacedHtml(vm)
      + messagesHtml(vm)
      + roundHtml(vm)
      + (vm.canCancel ? '<div class="cs-panel__foot"><lex-btn variant="danger" size="sm" data-cs-cancel-share>Stop sharing</lex-btn></div>' : '')
      + '</div>';
  }

  async function mountPanel(host, opts) {
    var o = opts || {};
    var openDocument = typeof o.onOpenDocument === 'function' ? o.onOpenDocument : defaultOpenDocument;
    var vm = null;
    var marks = marksFor(o.api, 'getClientShareRoundPreview', o.shareId);

    function msg() { return host.querySelector('[data-cs-msg]'); }

    function redrawRoundMarks() {
      if (vm) drawMarks(host, 'round', marks, vm.recipients);
    }

    async function reload() {
      try {
        vm = S().shareViewModel(await o.api.getClientShare(o.shareId));
        host.innerHTML = panelHtml(vm);
        redrawRoundMarks();
      } catch (error) {
        host.innerHTML = '<p class="cs-message cs-message--error" role="alert">' + esc(S().errorText(error)) + '</p>';
      }
      return vm;
    }

    // action names one user action (for example "resend:r-1"); a send
    // action gets one Idempotency-Key, reused while it may be tried again,
    // and a second click while it runs does nothing.
    var running = {};
    var keys = {};
    async function act(btn, call, notice, action) {
      var name = action || '';
      if (name && running[name]) return;
      if (name) {
        running[name] = true;
        if (!keys[name]) keys[name] = newKey();
        setMessage(msg(), 'Sending... This can take a minute.');
      }
      setBusy(btn, true);
      try {
        var result = await call(name ? { idempotencyKey: keys[name] } : undefined);
        if (name) delete keys[name];
        await reload();
        setMessage(msg(), typeof notice === 'function' ? notice(result) : notice);
        var setupSlot = host.querySelector('[data-cs-setup]');
        if (setupSlot) setupSlot.innerHTML = setupHtml(S().emailSetupOf(result));
        if (typeof o.onChanged === 'function') o.onChanged(vm);
      } catch (error) {
        setBusy(btn, false);
        if (name && !S().isNoAnswer(error)) delete keys[name];
        var changed = marks && name.indexOf('round:') === 0 && global.LanaClientShareFields.isDocumentChanged(error);
        if (changed) { marks.reset(); redrawRoundMarks(); }
        setMessage(msg(), changed ? global.LanaClientShareFields.DOCUMENT_CHANGED_TEXT : name ? sendErrorText(error) : S().errorText(error), true);
      } finally {
        if (name) delete running[name];
      }
    }

    if (!host._csBound) {
      host._csBound = true;
      host.addEventListener('click', function (event) {
        var t = event.target && event.target.closest ? event.target : null;
        if (!t || !vm) return;
        var copy = t.closest('[data-cs-copy]');
        if (copy) { copyText(copy.getAttribute('data-cs-copy')); return; }
        var setupBtn = t.closest('[data-cs-setup-email]');
        if (setupBtn) { openEmailSetup(setupBtn); return; }
        var resend = t.closest('[data-cs-resend]');
        if (resend) {
          var resendId = resend.getAttribute('data-cs-resend');
          act(resend, function (k) { return o.api.resendClientShareRecipient(vm.id, resendId, k); }, withSentFrom('Sent again.', resendId), 'resend:' + resendId);
          return;
        }
        var replace = t.closest('[data-cs-replace]');
        if (replace) {
          var ask = global.Lex && global.Lex.Modal && global.Lex.Modal.confirmAsync;
          Promise.resolve(ask ? ask('Replace their link?', 'Their old link stops working. They get a new one.', { confirmText: 'Replace link' }) : true)
            .then(function (yes) {
              var replaceId = replace.getAttribute('data-cs-replace');
              if (yes) act(replace, function (k) { return o.api.replaceClientShareRecipientLink(vm.id, replaceId, k); }, withSentFrom('Link replaced. Their old link no longer works.', replaceId), 'replace:' + replaceId);
            });
          return;
        }
        var sendSigned = t.closest('[data-cs-send-signed]');
        if (sendSigned) {
          act(sendSigned, function (k) { return o.api.sendClientShareSignedCopy(vm.id, k); }, function (result) { return S().signedCopyResultText(result); }, 'send-signed');
          return;
        }
        var dismiss = t.closest('[data-cs-dismiss]');
        if (dismiss) {
          act(dismiss, function () { return o.api.dismissClientShareSuggestion(vm.id, dismiss.getAttribute('data-cs-dismiss')); }, 'Dismissed.');
          return;
        }
        var review = t.closest('[data-cs-review]');
        if (review) { openDocument(review.getAttribute('data-cs-review'), { review: 'redlines' }); return; }
        var open = t.closest('[data-cs-open]');
        if (open) { openDocument(open.getAttribute('data-cs-open'), {}); return; }
        var replyBtn = t.closest('[data-cs-reply-send]');
        if (replyBtn) {
          var box = host.querySelector('[data-cs-reply]');
          var body = S().replyBody(box ? box.value : '');
          if (!body) { setMessage(msg(), 'Write a reply first.', true); return; }
          act(replyBtn, function (k) { return o.api.postClientShareMessage(vm.id, body, k); }, 'Reply sent.', 'reply:' + body.body);
          return;
        }
        var roundBtn = t.closest('[data-cs-round-send]');
        if (roundBtn) {
          var m = host.querySelector('[data-cs-round-message]');
          var checked = S().validateRoundForm({ permissions: readToggles(host, 'round'), message: m ? m.value : '' });
          if (!checked.ok) { setMessage(msg(), checked.errors[0].message, true); return; }
          redrawRoundMarks();
          var roundBody = marks ? marks.body(checked.body, checked.body.permissions.sign) : checked.body;
          act(roundBtn, function (k) {
            return o.api.createClientShareRound(vm.id, roundBody, k).then(function (result) {
              // The next round starts with no marks of its own.
              if (marks) marks.reset();
              return result;
            });
          }, withSentFrom('Next round sent.'), 'round:' + JSON.stringify(roundBody));
          return;
        }
        if (marks && t.closest('[data-cs-mark="round"]')) {
          marks.edit(global.LanaClientShareFields.signersOf(vm.recipients)).then(redrawRoundMarks);
          return;
        }
        var cancel = t.closest('[data-cs-cancel-share]');
        if (cancel) {
          var confirm = global.Lex && global.Lex.Modal && global.Lex.Modal.confirmAsync;
          Promise.resolve(confirm ? confirm('Stop sharing?', 'The links stop working. People who have not signed can no longer open it.', { variant: 'danger', confirmText: 'Stop sharing' }) : true)
            .then(function (yes) {
              if (yes) act(cancel, function () { return o.api.cancelClientShare(vm.id); }, 'Sharing stopped.');
            });
        }
      });
      // The round's Signature toggle: show or hide "Mark where people sign".
      host.addEventListener('lex-change', redrawRoundMarks);
      host.addEventListener('change', redrawRoundMarks);
    }
    await reload();
    return { reload: reload };
  }

  function openPanel(opts) {
    var o = opts || {};
    var drawer = global.Lex.Drawer.open({ heading: 'Sent to client', width: 'lg', content: '<div class="cs-panel-host" data-cs-panel-host><p class="cs-muted">Loading...</p></div>' });
    drawer.setAttribute('data-testid', 'client-share-drawer');
    var host = drawer.querySelector('[data-cs-panel-host]');
    mountPanel(host, o);
    return drawer;
  }

  /**
   * Open the newest share on a document, or the send dialog when it has
   * none open. opts as openSendDialog plus onOpenDocument, onChanged.
   */
  async function openForDocument(opts) {
    var o = opts || {};
    var latest = null;
    var gate = null;
    try {
      var listed = await o.api.getClientShares(o.documentId, { quietStatuses: [404] });
      latest = S().latestShare(listed);
      gate = rulesOf(listed);
    } catch (e) { latest = null; }
    if (latest && latest.open) {
      return openPanel({ api: o.api, shareId: latest.id, onOpenDocument: o.onOpenDocument, onChanged: o.onChanged });
    }
    return openSendDialog(gate ? Object.assign({}, o, { signGate: gate }) : o);
  }

  var api = { nav: nav, openSendDialog: openSendDialog, openPanel: openPanel, mountPanel: mountPanel, openForDocument: openForDocument, badgeHtml: badgeHtml, panelHtml: panelHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaClientShareUI = api;
})(typeof window !== 'undefined' ? window : globalThis);
