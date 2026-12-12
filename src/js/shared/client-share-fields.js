/**
 * Send to client: where each signer signs. The lawyer marks a Signature box
 * (and, if they want, a Date box) for each signer on the pages of the PDF a
 * share sends; Chef stamps the typed name and the date into those boxes once
 * everyone has signed. Marking is optional: a document sent without marks
 * gets a signature block at the end.
 *
 * Boxes are fractions of the page (0 to 1), origin at the top left, page
 * numbers start at 1. This module holds the geometry, the request body and
 * the words; no DOM. UI: js/components/client-share-fields.js.
 *
 * Loaded as a plain script (window.LanaClientShareFields) and required by
 * Jest (module.exports).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LanaClientShareFields = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var MAX_FIELDS = 40;
  var KINDS = ['signature', 'date'];
  var KIND_LABELS = { signature: 'Signature', date: 'Date' };
  var DEFAULT_SIZE = {
    signature: { width: 0.35, height: 0.04 },
    date: { width: 0.18, height: 0.04 }
  };
  // Smallest box a person can make by dragging or resizing.
  var MIN_SIZE = { width: 0.04, height: 0.015 };
  // A press that moves less than this (of the page) is a click, not a drag.
  var CLICK_SLOP = 0.01;

  var DOCUMENT_CHANGED_TEXT = 'The document changed after you marked where people sign. '
    + 'Mark the places again, then send.';

  function text(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }

  function num(value, fallback) {
    var n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp01(value) {
    return Math.min(1, Math.max(0, value));
  }

  function round4(value) {
    return Math.round(value * 10000) / 10000;
  }

  function sameEmail(a, b) {
    return text(a).toLowerCase() === text(b).toLowerCase();
  }

  /**
   * The people who sign, from the dialog's rows or a share's recipients:
   * [{ email, name }], once each, only rows with an email.
   */
  function signersOf(recipients) {
    var seen = {};
    return (Array.isArray(recipients) ? recipients : []).filter(function (r) {
      if (!r || text(r.role) !== 'signer') return false;
      var key = text(r.email).toLowerCase();
      if (!key || seen[key]) return false;
      seen[key] = true;
      return true;
    }).map(function (r) {
      return { email: text(r.email), name: text(r.name) || text(r.email) };
    });
  }

  /** A box kept whole and inside its page. */
  function clampBox(box) {
    var b = box || {};
    var width = Math.min(1, Math.max(MIN_SIZE.width, num(b.width, MIN_SIZE.width)));
    var height = Math.min(1, Math.max(MIN_SIZE.height, num(b.height, MIN_SIZE.height)));
    return {
      recipient_email: text(b.recipient_email),
      kind: KINDS.indexOf(b.kind) === -1 ? 'signature' : b.kind,
      page: Math.max(1, Math.floor(num(b.page, 1))),
      x: Math.min(1 - width, Math.max(0, num(b.x, 0))),
      y: Math.min(1 - height, Math.max(0, num(b.y, 0))),
      width: width,
      height: height
    };
  }

  /** A point on the page in pixels, as fractions of the page. */
  function toFraction(px, py, size) {
    var w = num(size && size.width, 0);
    var h = num(size && size.height, 0);
    if (w <= 0 || h <= 0) return { x: 0, y: 0 };
    return { x: clamp01(px / w), y: clamp01(py / h) };
  }

  /** A box in pixels for a page drawn at size { width, height }. */
  function toPixels(box, size) {
    var w = num(size && size.width, 0);
    var h = num(size && size.height, 0);
    return { left: box.x * w, top: box.y * h, width: box.width * w, height: box.height * h };
  }

  /**
   * The box a press makes: a click places the default size centered on the
   * point; a drag makes the box it covers. start and end are fractions.
   */
  function boxFromPress(start, end, kind, page, email) {
    var k = KINDS.indexOf(kind) === -1 ? 'signature' : kind;
    var s = start || { x: 0, y: 0 };
    var e = end || s;
    var dragged = Math.abs(e.x - s.x) >= CLICK_SLOP || Math.abs(e.y - s.y) >= CLICK_SLOP;
    if (!dragged) {
      var size = DEFAULT_SIZE[k];
      return clampBox({ recipient_email: email, kind: k, page: page, x: s.x - size.width / 2, y: s.y - size.height / 2, width: size.width, height: size.height });
    }
    return clampBox({
      recipient_email: email, kind: k, page: page,
      x: Math.min(s.x, e.x), y: Math.min(s.y, e.y),
      width: Math.abs(e.x - s.x), height: Math.abs(e.y - s.y)
    });
  }

  /** The box moved by dx, dy (fractions), kept on the page. */
  function moveBox(box, dx, dy) {
    return clampBox(Object.assign({}, box, { x: box.x + num(dx, 0), y: box.y + num(dy, 0) }));
  }

  /** The box with its bottom right corner moved by dx, dy, kept on the page. */
  function resizeBox(box, dx, dy) {
    var width = Math.min(1 - box.x, Math.max(MIN_SIZE.width, box.width + num(dx, 0)));
    var height = Math.min(1 - box.y, Math.max(MIN_SIZE.height, box.height + num(dy, 0)));
    return clampBox(Object.assign({}, box, { width: width, height: height }));
  }

  /**
   * Boxes whose person still signs, with the email as the dialog now has it.
   * A person removed, set to not sign, or given a different email loses
   * their boxes. Boxes on pages past pageCount (when known) go too.
   */
  function keepSigners(boxes, recipients, pageCount) {
    var signers = signersOf(recipients);
    var last = num(pageCount, 0);
    return (Array.isArray(boxes) ? boxes : []).reduce(function (out, box) {
      var who = signers.filter(function (s) { return sameEmail(s.email, box && box.recipient_email); })[0];
      if (!who) return out;
      if (last > 0 && box.page > last) return out;
      out.push(Object.assign({}, box, { recipient_email: who.email }));
      return out;
    }, []);
  }

  function canAdd(boxes) {
    return (Array.isArray(boxes) ? boxes.length : 0) < MAX_FIELDS;
  }

  /**
   * The request keys for the marks: {} when there are none, otherwise
   * { signature_fields, fields_document_sha256 } (rounded, inside the page).
   */
  function fieldsBody(boxes, sha256) {
    var list = Array.isArray(boxes) ? boxes : [];
    if (!list.length) return {};
    return {
      signature_fields: list.slice(0, MAX_FIELDS).map(function (box) {
        var b = clampBox(box);
        var width = round4(b.width);
        var height = round4(b.height);
        var x = Math.min(round4(b.x), round4(1 - width));
        var y = Math.min(round4(b.y), round4(1 - height));
        return { recipient_email: b.recipient_email, kind: b.kind, page: b.page, x: x, y: y, width: width, height: height };
      }),
      fields_document_sha256: text(sha256)
    };
  }

  /**
   * A send or round body with the marks added, when signing is on and
   * there are marks; otherwise the body as it was.
   */
  function withFields(body, boxes, sha256, signOn) {
    if (!body || !signOn) return body;
    var extra = fieldsBody(boxes, sha256);
    return extra.signature_fields ? Object.assign({}, body, extra) : body;
  }

  /** "2 places marked", or '' when none. */
  function summaryText(boxes) {
    var n = Array.isArray(boxes) ? boxes.length : 0;
    if (!n) return '';
    return n + (n === 1 ? ' place marked' : ' places marked');
  }

  /** "Avery Stone: Signature" for a box. */
  function boxLabel(box, signers) {
    var who = (Array.isArray(signers) ? signers : []).filter(function (s) { return sameEmail(s.email, box && box.recipient_email); })[0];
    return (who ? who.name : text(box && box.recipient_email)) + ': ' + (KIND_LABELS[box && box.kind] || KIND_LABELS.signature);
  }

  /** Chef refused because the document changed since the preview. */
  function isDocumentChanged(error) {
    if (!error) return false;
    if (error.code === 'DOCUMENT_CHANGED') return true;
    var raw = error.data || error.payload;
    var data = raw && typeof raw === 'object' ? raw : {};
    var inner = data.error && typeof data.error === 'object' ? data.error : data;
    return inner.code === 'DOCUMENT_CHANGED';
  }

  return {
    MAX_FIELDS: MAX_FIELDS,
    KINDS: KINDS,
    KIND_LABELS: KIND_LABELS,
    DEFAULT_SIZE: DEFAULT_SIZE,
    MIN_SIZE: MIN_SIZE,
    DOCUMENT_CHANGED_TEXT: DOCUMENT_CHANGED_TEXT,
    signersOf: signersOf,
    clampBox: clampBox,
    toFraction: toFraction,
    toPixels: toPixels,
    boxFromPress: boxFromPress,
    moveBox: moveBox,
    resizeBox: resizeBox,
    keepSigners: keepSigners,
    canAdd: canAdd,
    fieldsBody: fieldsBody,
    withFields: withFields,
    summaryText: summaryText,
    boxLabel: boxLabel,
    isDocumentChanged: isDocumentChanged
  };
});
