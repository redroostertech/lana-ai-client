/**
 * Send to client: pure view models for a document shared with outside
 * people (comments and questions, suggested edits, signature). Chef decides
 * everything (who may do what, when signing is allowed, when the share is
 * done) and refuses what breaks its rules; this module puts its answers in
 * plain words and builds the request bodies. Every read of the server's
 * fields lives here, so a rename is one change. No DOM.
 *
 * Contract: LANA-AI docs/plans/client-esign-encrypted-relay-plan.md,
 * "Contract (binding for all three repos)".
 *
 * Loaded as a plain script (window.LanaClientShare) and required by Jest
 * (module.exports).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LanaClientShare = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var DEFAULT_EXPIRY_DAYS = 14;
  var MAX_EXPIRY_DAYS = 60;
  var MAX_MESSAGE = 4000;

  var ROLES = ['signer', 'reviewer', 'cc'];
  var ROLE_OPTIONS = [
    { value: 'signer', label: 'Signs', description: 'Can sign when signing is on. Can also comment and suggest edits.' },
    { value: 'reviewer', label: 'Reviews', description: 'Can comment and suggest edits, but does not sign.' },
    { value: 'cc', label: 'Gets a copy', description: 'Can read it, nothing more.' }
  ];
  var ROLE_LABELS = { signer: 'Signs', reviewer: 'Reviews', cc: 'Gets a copy' };

  var PERMISSIONS = [
    { key: 'comment', label: 'Comments and questions', help: 'They can leave comments and ask you questions.' },
    { key: 'suggest', label: 'Suggested edits', help: 'They can suggest changes. Nothing changes until you accept them.' },
    { key: 'sign', label: 'Signature', help: 'People who sign can sign this version.' }
  ];
  var DEFAULT_PERMISSIONS = { comment: true, suggest: false, sign: true };

  // tone: the colour family a status shows in (CSS class suffix).
  // hint: what the panel says the firm does next, when Chef sent no attention.
  var SHARE_STATUS = {
    sent: { label: 'Sent', tone: 'waiting' },
    in_review: { label: 'Being reviewed', tone: 'waiting' },
    changes_returned: { label: 'Changes sent back', tone: 'attention' },
    new_version_to_send: { label: 'New version to send', tone: 'attention',
      hint: 'You released a new version with the client\'s changes. Use Send next round so they see it before anyone signs.' },
    awaiting_signature: { label: 'Waiting for signature', tone: 'waiting' },
    partially_signed: { label: 'Partly signed', tone: 'waiting' },
    completed: { label: 'Signed by everyone', tone: 'done' },
    declined: { label: 'Declined', tone: 'stopped' },
    cancelled: { label: 'Canceled', tone: 'ended' },
    expired: { label: 'Expired', tone: 'ended' }
  };
  // A declined share is not ended: the firm can send a new round.
  var ENDED = { completed: true, cancelled: true, expired: true };

  var RECIPIENT_STATUS = {
    pending: 'Not opened yet',
    opened: 'Opened',
    responded: 'Sent a reply',
    signed: 'Signed',
    declined: 'Declined'
  };

  // How each person got their link (email wording comes from deliveryText).
  var DELIVERY = {
    email_connected_account: 'Sent from your connected mailbox',
    email_firm_route: 'Sent from the firm\'s email',
    link_only: 'Copy the link and send it yourself'
  };
  var CONNECTOR_NAMES = { gmail: 'Gmail', outlook: 'Outlook' };

  // ── Small readers ─────────────────────────────────────────────

  function text(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }

  function list(value) {
    return Array.isArray(value) ? value : [];
  }

  function humanize(key) {
    var words = text(key).split('_').join(' ').toLowerCase();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
  }

  function unwrap(response) {
    return response && response.data !== undefined && response.data !== null ? response.data : response;
  }

  function lanaTime() {
    var g = typeof window !== 'undefined' ? window : globalThis;
    if (!g.LanaTime && typeof require === 'function') require('../time-utils.js');
    return g.LanaTime;
  }

  function momentText(value) {
    if (!value) return '';
    var t = lanaTime();
    return (t && t.formatMoment(value)) || String(value);
  }

  function dayText(value) {
    if (!value) return '';
    var t = lanaTime();
    return (t && t.formatDay(String(value))) || String(value);
  }

  // api.js errors carry the body in data; some callers use payload.
  function errorBody(error) {
    var raw = error && (error.data || error.payload);
    var data = raw && typeof raw === 'object' ? raw : {};
    return data.error && typeof data.error === 'object' ? data.error : data;
  }

  /** The server's refusal, as the server wrote it. */
  function errorText(error) {
    var message = text(errorBody(error).message) || text(error && error.message);
    if (message) return message;
    if (error && error.status === 403) return "You don't have access to send this document.";
    return 'Something went wrong. Try again.';
  }

  // ── Labels ────────────────────────────────────────────────────

  function shareStatus(status) {
    var known = SHARE_STATUS[status];
    return known ? { label: known.label, tone: known.tone } : { label: humanize(status) || 'Sent', tone: 'waiting' };
  }

  function recipientStatusLabel(status) {
    return RECIPIENT_STATUS[status] || humanize(status) || RECIPIENT_STATUS.pending;
  }

  function roleLabel(role) {
    return ROLE_LABELS[role] || humanize(role);
  }

  /** "Comments and questions, Signature", or a plain "Read only". */
  function permissionText(permissions) {
    var p = permissions || {};
    var on = PERMISSIONS.filter(function (perm) { return p[perm.key] === true; }).map(function (perm) { return perm.label; });
    return on.length ? on.join(', ') : 'Read only';
  }

  // ── The send form ─────────────────────────────────────────────

  function blankRecipient(role) {
    return { name: '', email: '', role: role || 'signer' };
  }

  /**
   * The rows the send form starts with: the matter's client contacts that
   * have an email (primary or client role first). The person can change or
   * remove them. One blank row when there are none.
   */
  function recipientsFromContacts(contacts) {
    var rows = list(contacts).filter(function (c) { return c && text(c.email); });
    var clients = rows.filter(function (c) {
      var role = text(c.role || c.contact_role || c.role_name).toLowerCase();
      return c.is_primary === true || role === 'client';
    });
    var picked = (clients.length ? clients : []).map(function (c) {
      return { name: text(c.name || c.full_name || [c.first_name, c.last_name].filter(Boolean).join(' ')), email: text(c.email), role: 'signer' };
    });
    var seen = {};
    picked = picked.filter(function (r) {
      var key = r.email.toLowerCase();
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
    return picked.length ? picked : [blankRecipient('signer')];
  }

  /** The form's starting state. */
  function defaultSendForm(contacts) {
    return {
      recipients: recipientsFromContacts(contacts),
      permissions: { comment: DEFAULT_PERMISSIONS.comment, suggest: DEFAULT_PERMISSIONS.suggest, sign: DEFAULT_PERMISSIONS.sign },
      message: '',
      expiresInDays: DEFAULT_EXPIRY_DAYS
    };
  }

  // A shape check so a typo is caught before sending; Chef checks again.
  function looksLikeEmail(value) {
    var email = text(value);
    var at = email.indexOf('@');
    if (at < 1 || at !== email.lastIndexOf('@') || email.indexOf(' ') !== -1) return false;
    var domain = email.slice(at + 1);
    var dot = domain.lastIndexOf('.');
    return dot > 0 && dot < domain.length - 1;
  }

  function permissionsBody(permissions) {
    var p = permissions || {};
    return { comment: p.comment === true, suggest: p.suggest === true, sign: p.sign === true };
  }

  /**
   * Check the form before sending. Returns { ok, errors, body }:
   * errors are [{ field, index?, message }] in plain words; body is the
   * request body for POST /documents/:id/client-shares (and the letter send).
   * Only completeness is checked here; the rules (who may sign, when
   * signing is allowed) are Chef's, and its refusal is shown as given.
   */
  function validateSendForm(form) {
    var f = form || {};
    var errors = [];
    var rows = list(f.recipients).map(function (r) {
      return { name: text(r && r.name), email: text(r && r.email), role: text(r && r.role) || 'signer' };
    }).filter(function (r) { return r.name || r.email; });

    if (!rows.length) errors.push({ field: 'recipients', message: 'Add at least one person to send it to.' });
    var seen = {};
    rows.forEach(function (r, index) {
      if (!r.name) errors.push({ field: 'name', index: index, message: 'Add a name for person ' + (index + 1) + '.' });
      if (!r.email) errors.push({ field: 'email', index: index, message: 'Add an email for person ' + (index + 1) + '.' });
      else if (!looksLikeEmail(r.email)) errors.push({ field: 'email', index: index, message: 'Check the email for person ' + (index + 1) + '. It does not look right.' });
      if (ROLES.indexOf(r.role) === -1) errors.push({ field: 'role', index: index, message: 'Choose what person ' + (index + 1) + ' can do.' });
      var key = r.email.toLowerCase();
      if (key && seen[key]) errors.push({ field: 'email', index: index, message: r.email + ' is on the list twice.' });
      if (key) seen[key] = true;
    });

    var permissions = permissionsBody(f.permissions);
    if (!permissions.comment && !permissions.suggest && !permissions.sign) {
      errors.push({ field: 'permissions', message: 'Turn on at least one: comments, suggested edits or signature.' });
    }
    if (permissions.sign && rows.length && !rows.some(function (r) { return r.role === 'signer'; })) {
      errors.push({ field: 'permissions', message: 'Signature is on, but nobody is set to sign. Set someone to "Signs" or turn signature off.' });
    }

    var days = Number(f.expiresInDays === undefined || f.expiresInDays === '' ? DEFAULT_EXPIRY_DAYS : f.expiresInDays);
    if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRY_DAYS) {
      errors.push({ field: 'expires', message: 'The link can last from 1 to ' + MAX_EXPIRY_DAYS + ' days.' });
    }

    var message = text(f.message);
    if (message.length > MAX_MESSAGE) errors.push({ field: 'message', message: 'The message is too long. Keep it under ' + MAX_MESSAGE + ' characters.' });

    var body = { recipients: rows, permissions: permissions, expires_in_days: days };
    if (message) body.message = message;
    if (f.engagementLetterId) body.engagement_letter_id = String(f.engagementLetterId);
    return { ok: errors.length === 0, errors: errors, body: errors.length ? null : body };
  }

  /** Body for "Send next round": POST /client-shares/:id/rounds. */
  function validateRoundForm(form) {
    var f = form || {};
    var errors = [];
    var permissions = permissionsBody(f.permissions);
    if (!permissions.comment && !permissions.suggest && !permissions.sign) {
      errors.push({ field: 'permissions', message: 'Turn on at least one: comments, suggested edits or signature.' });
    }
    var message = text(f.message);
    if (message.length > MAX_MESSAGE) errors.push({ field: 'message', message: 'The message is too long. Keep it under ' + MAX_MESSAGE + ' characters.' });
    var body = { permissions: permissions };
    if (message) body.message = message;
    return { ok: errors.length === 0, errors: errors, body: errors.length ? null : body };
  }

  /** Body for a firm reply: POST /client-shares/:id/messages. */
  function replyBody(body, inReplyTo) {
    var message = text(body);
    if (!message) return null;
    var out = { body: message };
    if (inReplyTo) out.in_reply_to = String(inReplyTo);
    return out;
  }

  // ── Reading the server's answers ──────────────────────────────

  function recipientModel(r) {
    var x = r || {};
    var link = text(x.link || x.url);
    return {
      id: text(x.id || x.recipient_id),
      name: text(x.name) || text(x.email) || 'Recipient',
      email: text(x.email),
      role: text(x.role),
      roleLabel: roleLabel(x.role),
      status: text(x.status) || 'pending',
      // A new round resets everyone to pending; someone who opened an earlier round has still opened the link.
      statusLabel: (text(x.status) || 'pending') === 'pending' && x.opened_at ? 'Not opened this round' : recipientStatusLabel(x.status),
      openedText: x.opened_at ? 'Opened ' + momentText(x.opened_at) : '',
      signedText: x.signed_at ? 'Signed ' + momentText(x.signed_at) : '',
      delivery: text(x.delivery),
      deliveryText: deliveryText(x),
      linkOnly: x.delivery === 'link_only',
      link: link,
      // Link-only signers get this code by phone (shown to writers only; never logged).
      signingCode: text(x.signing_code),
      reference: referenceText(x.reference)
    };
  }

  // A short support reference (the first 8 characters of the relay id).
  // Never a link: anything that looks like one is dropped.
  function referenceText(value) {
    var ref = text(value);
    if (!ref || /[#:/?]/.test(ref)) return '';
    return ref.slice(0, 8);
  }

  /**
   * Suggested edits come back as redlines (default) or, when the box cannot
   * make redlines, as copies to read. From the list answer or the detail.
   */
  function suggestModeOf(response) {
    var data = unwrap(response);
    var scopes = [data, data && data.share].filter(function (x) { return x && typeof x === 'object' && !Array.isArray(x); });
    for (var i = 0; i < scopes.length; i++) {
      if (scopes[i].suggest_mode === 'copies') return 'copies';
    }
    return 'redlines';
  }

  /**
   * A response Chef refused (an older version, a locked code, too many
   * copies...). Never silent: who, when, and why in Chef's words.
   */
  function refusedModel(r) {
    var x = r || {};
    var reason = text(x.reason_text || x.reason_message || x.message);
    if (!reason && text(x.reason)) {
      var code = text(x.reason);
      reason = code.indexOf(' ') === -1 ? humanize(code) + '.' : code;
    }
    var at = x.refused_at || x.received_at || x.at || x.created_at;
    return {
      id: text(x.id),
      name: text(x.recipient_name || x.name || (x.recipient && x.recipient.name)) || text(x.recipient_email || x.email) || 'Someone',
      whenText: at ? momentText(at) : '',
      reason: reason || 'It did not count.'
    };
  }

  /**
   * Whether this document may be signed at all (Chef classifies wills,
   * powers of attorney, deeds and similar as needing formalities). Read from
   * a list or detail answer, top level or inside share. Missing means
   * allowed: Chef still refuses with SIGNATURE_NOT_ALLOWED_FOR_DOCUMENT_TYPE.
   */
  function signGateOf(response) {
    var data = unwrap(response);
    var scopes = [data, data && data.share].filter(function (x) { return x && typeof x === 'object' && !Array.isArray(x); });
    var gate = { allowed: true, reason: '', warning: '' };
    scopes.forEach(function (x) {
      if (x.sign_allowed === false) gate.allowed = false;
      if (!gate.reason && text(x.sign_blocked_reason)) gate.reason = text(x.sign_blocked_reason);
      if (!gate.warning && text(x.sign_warning)) gate.warning = text(x.sign_warning);
    });
    if (!gate.allowed && !gate.reason) gate.reason = 'This kind of document cannot be signed electronically. Comments and suggested edits still work.';
    return gate;
  }

  /**
   * A send that got no answer (timeout, network, server error) may still have
   * happened: retry it with the same Idempotency-Key. A clear refusal (4xx)
   * did not happen: the next try is a new action with a new key.
   */
  function isNoAnswer(error) {
    var status = error && Number(error.status);
    return !(status >= 400 && status < 500);
  }

  // "The document changed after the last signature" and similar: Chef's
  // words, or its code in words.
  function attentionText(share) {
    var s = share || {};
    var a = s.attention !== undefined && s.attention !== null ? s.attention : s.stuck_reason;
    if (!a) return '';
    if (typeof a === 'object') a = a.message || a.text || a.code || a.reason || '';
    var words = text(a);
    return words && words.indexOf(' ') === -1 ? humanize(words) + '.' : words;
  }

  function namesText(names) {
    if (names.length < 2) return names.join('');
    return names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1];
  }

  /**
   * Chef's "set up email" note on a create, letter send, round or resend
   * answer: { required, message, connectors }. Returns
   * { message, connectors, connector } or null. connector is the one the
   * firm's Data Connectors page opens when exactly one is named. It never
   * stops a send: the links still work.
   */
  function emailSetupOf(response) {
    var data = unwrap(response) || {};
    var setup = data.email_setup || (data.share && data.share.email_setup);
    if (!setup || typeof setup !== 'object' || setup.required === false) return null;
    var connectors = list(setup.connectors).map(function (c) { return text(c).toLowerCase(); }).filter(Boolean);
    var names = connectors.map(function (c) { return CONNECTOR_NAMES[c] || humanize(c); });
    return {
      message: text(setup.message) || ('Email is not set up, so LANA could not send the emails. Connect '
        + (names.length ? namesText(names) : 'your email') + ' to send from LANA next time.'),
      connectors: connectors,
      connector: connectors.length === 1 ? connectors[0] : ''
    };
  }

  /** The share object out of a create, list item or detail answer. */
  function shareOf(response) {
    var data = unwrap(response) || {};
    return data.share && typeof data.share === 'object' ? data.share : data;
  }

  /** The shares in a list answer (newest first). */
  function sharesOf(response) {
    var data = unwrap(response);
    var rows = Array.isArray(data) ? data : list(data && (data.shares || data.client_shares || data.items));
    return rows.slice().sort(function (a, b) {
      return String(b && b.created_at || '').localeCompare(String(a && a.created_at || ''));
    });
  }

  /** The share a document's badge shows: the newest one, or null. */
  function latestShare(response) {
    var rows = sharesOf(response);
    return rows.length ? shareSummary(rows[0]) : null;
  }

  /** A share for a badge or a list line. */
  function shareSummary(share) {
    var s = share || {};
    var status = shareStatus(s.status);
    return {
      id: text(s.id || s.share_id),
      status: text(s.status),
      statusLabel: status.label,
      tone: status.tone,
      open: !ENDED[s.status],
      createdText: s.created_at ? 'Sent ' + dayText(s.created_at) : ''
    };
  }

  /** People whose email could not be sent: copy their link by hand. */
  /**
   * Which mailbox a send went from (delivery_from, set by Chef after create,
   * round, resend, replace link and send signed copy).
   */
  function deliveryText(x) {
    var r = x || {};
    var from = text(r.delivery_from);
    if (r.delivery === 'email_connected_account' || (!r.delivery && from)) {
      return from ? 'Sent from ' + from : DELIVERY.email_connected_account;
    }
    return DELIVERY[r.delivery] || '';
  }

  function answerRecipients(response) {
    var data = unwrap(response) || {};
    var share = shareOf(response) || {};
    if (list(data.recipients).length) return data.recipients;
    if (data.recipient && typeof data.recipient === 'object') return [data.recipient];
    return list(share.recipients);
  }

  function linkOnlyRecipients(response) {
    return answerRecipients(response).map(recipientModel).filter(function (r) { return r.linkOnly && r.link; });
  }

  // People an answer says were emailed, with where it was sent from.
  function emailedRecipients(response) {
    return answerRecipients(response).map(recipientModel).filter(function (r) { return !r.linkOnly && r.deliveryText; });
  }

  /**
   * Where an action's email went from, for its notice: the named person's,
   * or the answer's own (send signed copy), or the one mailbox everyone in
   * the answer shared. '' when unknown or not emailed.
   */
  function sentFromOf(response, recipientId) {
    var data = unwrap(response) || {};
    var emailed = emailedRecipients(response);
    if (recipientId) {
      var one = emailed.filter(function (r) { return r.id === String(recipientId); })[0];
      if (one) return one.deliveryText;
    }
    if (data.delivery !== 'link_only' && (data.delivery_from || data.delivery)) {
      var own = deliveryText(data);
      if (own) return own;
    }
    var texts = emailed.map(function (r) { return r.deliveryText; }).filter(function (t, i, all) { return all.indexOf(t) === i; });
    return texts.length === 1 ? texts[0] : '';
  }

  function messageModel(m) {
    var x = m || {};
    var fromFirm = x.from === 'firm' || x.author_type === 'firm' || x.direction === 'outbound';
    return {
      id: text(x.id),
      author: text(x.author_name || x.author || x.recipient_name) || (fromFirm ? 'Your firm' : 'Client'),
      fromFirm: fromFirm,
      body: text(x.body),
      whenText: momentText(x.created_at),
      inReplyTo: text(x.in_reply_to),
      roundNumber: x.round_number || null
    };
  }

  // A suggested edit. reviewDocumentId: the firm document of that round,
  // where its redlines are (falls back to documentId, the person's filed
  // copy). notProposed: Chef could not turn it into redlines; a person reads
  // their copy and dismisses it.
  function editModel(e) {
    var x = e || {};
    var count = Number(x.change_count || x.changes || 0);
    var who = text(x.recipient_name || x.author_name);
    var reason = text(x.reason_message || x.reason_text);
    var code = text(x.reason);
    if (!reason && code) reason = code.indexOf(' ') === -1 ? humanize(code) + '.' : code;
    return {
      id: text(x.id),
      reviewId: text(x.redline_review_id || x.review_id || x.redline_batch_id),
      documentId: text(x.document_id),
      reviewDocumentId: text(x.review_document_id),
      notProposed: x.status === 'not_proposed',
      reason: reason,
      text: (who ? who + ' suggested ' : 'Suggested ') + (count ? count + (count === 1 ? ' change' : ' changes') : 'changes')
        + (x.created_at ? ' on ' + dayText(x.created_at) : '') + '.'
    };
  }

  function roundModel(r, index) {
    var x = r || {};
    var number = Number(x.round_number || x.number || index + 1);
    return {
      number: number,
      permissions: permissionsBody(x.permissions),
      permissionText: permissionText(x.permissions),
      sentText: x.created_at ? 'Sent ' + momentText(x.created_at) : '',
      message: text(x.message)
    };
  }

  // A completed share keeps the signed copy on every link until executed_until.
  function expiresTextOf(s, summary) {
    if (s.status === 'completed' && s.executed_until) return 'Signed copy on the links until ' + dayText(s.executed_until);
    if (s.status === 'cancelled') return 'Sharing stopped' + (s.cancelled_at ? ' ' + dayText(s.cancelled_at) : '');
    if (!s.expires_at) return '';
    return (summary.open ? 'Link works until ' : 'Link ended ') + dayText(s.expires_at);
  }

  /**
   * The share panel. Which buttons show follows the share's status only
   * (an ended share has no actions); whether an action is allowed is
   * Chef's call, and its refusal is shown as given.
   */
  function shareViewModel(response) {
    var s = shareOf(response) || {};
    var summary = shareSummary(s);
    var rounds = list(s.rounds).map(roundModel).sort(function (a, b) { return a.number - b.number; });
    var current = rounds.length ? rounds[rounds.length - 1] : null;
    var edits = list(s.pending_suggested_edits || s.pending_edits).map(editModel);
    var signedId = text(s.signed_document_id || (s.signed_document && s.signed_document.id));
    var documentId = text(s.document_id);
    return {
      id: summary.id,
      documentId: documentId,
      title: text(s.document_title || s.title || s.filename) || 'Document',
      status: summary.status,
      statusLabel: summary.statusLabel,
      tone: summary.tone,
      open: summary.open,
      expiresText: expiresTextOf(s, summary),
      round: current,
      roundText: current ? 'Round ' + current.number + ': ' + current.permissionText : '',
      commentsOn: !!(current && current.permissions.comment),
      recipients: list(s.recipients).map(recipientModel),
      refused: list(s.refused_responses).map(refusedModel),
      suggestMode: suggestModeOf(s),
      messages: list(s.messages).map(messageModel),
      pendingEdits: edits.filter(function (e) { return !e.notProposed; }).map(function (e) {
        if (!e.documentId) e.documentId = documentId;
        if (!e.reviewDocumentId) e.reviewDocumentId = e.documentId;
        return e;
      }),
      unplacedEdits: edits.filter(function (e) { return e.notProposed; }).map(function (e) {
        if (!e.documentId) e.documentId = documentId;
        return e;
      }),
      signedDocumentId: signedId,
      completed: s.status === 'completed',
      attention: attentionText(s) || (SHARE_STATUS[s.status] && SHARE_STATUS[s.status].hint) || '',
      signGate: signGateOf(s),
      canReplaceLink: summary.open,
      canReply: summary.open,
      canSendRound: summary.open,
      canCancel: summary.open,
      canResend: summary.open
    };
  }

  // The title people read (the client's page uses the same rule): the stored
  // file name writes spaces as _ and the .docx is not part of the name.
  function titleOf(filename) {
    var text = String(filename || '').replace(/\.docx$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
    return text || 'this document';
  }

  // What "Email signed copy" did: how many were emailed, or (no email
  // connected) that nothing went out and each link already shows the copy.
  function signedCopyResultText(response) {
    var data = unwrap(response) || {};
    var n = Number(data.emailed) || 0;
    if (n > 0) {
      var from = sentFromOf(response);
      return 'Signed copy emailed to ' + n + (n === 1 ? ' person.' : ' people.') + (from ? ' ' + from + '.' : '');
    }
    return 'No email was sent because no email is connected. Each person can open the signed copy from their link'
      + (data.available_until ? ' until ' + dayText(data.available_until) : '') + '.';
  }

  return {
    DEFAULT_EXPIRY_DAYS: DEFAULT_EXPIRY_DAYS,
    MAX_EXPIRY_DAYS: MAX_EXPIRY_DAYS,
    ROLE_OPTIONS: ROLE_OPTIONS,
    PERMISSIONS: PERMISSIONS,
    DEFAULT_PERMISSIONS: DEFAULT_PERMISSIONS,
    errorText: errorText,
    shareStatus: shareStatus,
    recipientStatusLabel: recipientStatusLabel,
    roleLabel: roleLabel,
    permissionText: permissionText,
    blankRecipient: blankRecipient,
    recipientsFromContacts: recipientsFromContacts,
    defaultSendForm: defaultSendForm,
    validateSendForm: validateSendForm,
    validateRoundForm: validateRoundForm,
    replyBody: replyBody,
    shareOf: shareOf,
    sharesOf: sharesOf,
    latestShare: latestShare,
    shareSummary: shareSummary,
    titleOf: titleOf,
    signedCopyResultText: signedCopyResultText,
    linkOnlyRecipients: linkOnlyRecipients,
    emailSetupOf: emailSetupOf,
    signGateOf: signGateOf,
    deliveryText: deliveryText,
    emailedRecipients: emailedRecipients,
    sentFromOf: sentFromOf,
    suggestModeOf: suggestModeOf,
    referenceText: referenceText,
    isNoAnswer: isNoAnswer,
    attentionText: attentionText,
    shareViewModel: shareViewModel
  };
});
