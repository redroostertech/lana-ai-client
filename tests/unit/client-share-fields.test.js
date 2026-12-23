'use strict';

/**
 * Send to client, where people sign (js/shared/client-share-fields.js):
 * box geometry, pixels to page fractions, the request keys, and dropping
 * the boxes of people who no longer sign. Fictional names only.
 */
const F = require('../../src/js/shared/client-share-fields.js');

const rows = [
  { name: 'Avery Stone', email: 'Avery@Example.com', role: 'signer' },
  { name: 'Sam Ortiz', email: 'sam@example.com', role: 'reviewer' },
  { name: 'Dana Lee', email: 'dana@example.com', role: 'signer' },
  { name: '', email: 'avery@example.com', role: 'signer' },
  { name: 'No Email', email: ' ', role: 'signer' },
];

const box = (over) => Object.assign({ recipient_email: 'avery@example.com', kind: 'signature', page: 1, x: 0.1, y: 0.8, width: 0.35, height: 0.04 }, over);

describe('signers', () => {
  test('only people who sign and have an email, once each', () => {
    expect(F.signersOf(rows)).toEqual([
      { email: 'Avery@Example.com', name: 'Avery Stone' },
      { email: 'dana@example.com', name: 'Dana Lee' },
    ]);
    expect(F.signersOf(null)).toEqual([]);
  });
});

describe('geometry', () => {
  test('pixels on a drawn page become fractions of the page, kept on it', () => {
    expect(F.toFraction(408, 528, { width: 816, height: 1056 })).toEqual({ x: 0.5, y: 0.5 });
    expect(F.toFraction(-20, 2000, { width: 816, height: 1056 })).toEqual({ x: 0, y: 1 });
    expect(F.toFraction(10, 10, { width: 0, height: 0 })).toEqual({ x: 0, y: 0 });
  });

  test('fractions become pixels for a page drawn at any size', () => {
    expect(F.toPixels(box({ x: 0.5, y: 0.25, width: 0.25, height: 0.05 }), { width: 800, height: 1000 }))
      .toEqual({ left: 400, top: 250, width: 200, height: 50 });
  });

  test('a click places the default size centered on the point', () => {
    const sig = F.boxFromPress({ x: 0.5, y: 0.5 }, { x: 0.502, y: 0.501 }, 'signature', 2, 'dana@example.com');
    expect(sig).toMatchObject({ recipient_email: 'dana@example.com', kind: 'signature', page: 2, width: 0.35, height: 0.04 });
    expect(sig.x).toBeCloseTo(0.325);
    expect(sig.y).toBeCloseTo(0.48);
    const date = F.boxFromPress({ x: 0.5, y: 0.5 }, null, 'date', 1, 'dana@example.com');
    expect(date).toMatchObject({ kind: 'date', width: 0.18, height: 0.04 });
  });

  test('a click near an edge keeps the whole box on the page', () => {
    const b = F.boxFromPress({ x: 0.98, y: 0.99 }, null, 'signature', 1, 'a@example.com');
    expect(b.x + b.width).toBeCloseTo(1);
    expect(b.y + b.height).toBeCloseTo(1);
    const c = F.boxFromPress({ x: 0, y: 0 }, null, 'signature', 1, 'a@example.com');
    expect(c.x).toBe(0);
    expect(c.y).toBe(0);
  });

  test('a drag makes the box it covers, in any direction, never too small', () => {
    const b = F.boxFromPress({ x: 0.6, y: 0.5 }, { x: 0.2, y: 0.45 }, 'signature', 1, 'a@example.com');
    expect(b.x).toBeCloseTo(0.2);
    expect(b.y).toBeCloseTo(0.45);
    expect(b.width).toBeCloseTo(0.4);
    expect(b.height).toBeCloseTo(0.05);
    const thin = F.boxFromPress({ x: 0.2, y: 0.5 }, { x: 0.6, y: 0.5 }, 'signature', 1, 'a@example.com');
    expect(thin.height).toBe(F.MIN_SIZE.height);
  });

  test('moving and resizing keep the box on the page', () => {
    const moved = F.moveBox(box(), 0.9, 0.9);
    expect(moved.x).toBeCloseTo(0.65);
    expect(moved.y).toBeCloseTo(0.96);
    const grown = F.resizeBox(box({ x: 0.7 }), 0.5, 0.5);
    expect(grown.width).toBeCloseTo(0.3);
    expect(grown.height).toBeCloseTo(0.2);
    const shrunk = F.resizeBox(box(), -1, -1);
    expect(shrunk).toMatchObject({ width: F.MIN_SIZE.width, height: F.MIN_SIZE.height });
  });

  test('an unknown kind is a signature; page is at least 1', () => {
    expect(F.clampBox({ kind: 'stamp', page: 0 })).toMatchObject({ kind: 'signature', page: 1 });
  });
});

describe('who keeps their boxes', () => {
  test('a person removed or set to not sign loses their boxes; email case follows the dialog', () => {
    const boxes = [box(), box({ recipient_email: 'sam@example.com' }), box({ recipient_email: 'dana@example.com', kind: 'date' }), box({ recipient_email: 'gone@example.com' })];
    const kept = F.keepSigners(boxes, rows);
    expect(kept.map((b) => [b.recipient_email, b.kind])).toEqual([
      ['Avery@Example.com', 'signature'],
      ['dana@example.com', 'date'],
    ]);
  });

  test('boxes past the last page go', () => {
    expect(F.keepSigners([box({ page: 3 }), box({ page: 2 })], rows, 2).map((b) => b.page)).toEqual([2]);
  });

  test('up to 40 places', () => {
    expect(F.canAdd(new Array(39).fill(box()))).toBe(true);
    expect(F.canAdd(new Array(40).fill(box()))).toBe(false);
  });
});

describe('request body', () => {
  test('no boxes: no keys at all', () => {
    expect(F.fieldsBody([], 'abc')).toEqual({});
    const body = { recipients: [], permissions: { sign: true } };
    expect(F.withFields(body, [], 'abc', true)).toBe(body);
  });

  test('boxes: signature_fields (rounded, inside the page) and the preview hash', () => {
    const out = F.fieldsBody([box({ x: 0.123456, y: 0.96004, width: 0.35, height: 0.04 })], 'f00d');
    expect(out).toEqual({
      signature_fields: [{ recipient_email: 'avery@example.com', kind: 'signature', page: 1, x: 0.1235, y: 0.96, width: 0.35, height: 0.04 }],
      fields_document_sha256: 'f00d',
    });
  });

  test('signature off: the marks are not sent', () => {
    const body = { permissions: { sign: false } };
    expect(F.withFields(body, [box()], 'f00d', false)).toBe(body);
    expect(F.withFields(body, [box()], 'f00d', true)).toMatchObject({ permissions: { sign: false }, fields_document_sha256: 'f00d' });
  });

  test('never more than 40 boxes are sent', () => {
    expect(F.fieldsBody(new Array(45).fill(box()), 'x').signature_fields).toHaveLength(40);
  });
});

describe('words', () => {
  test('summary and box labels', () => {
    expect(F.summaryText([])).toBe('');
    expect(F.summaryText([box()])).toBe('1 place marked');
    expect(F.summaryText([box(), box()])).toBe('2 places marked');
    expect(F.boxLabel(box({ kind: 'date' }), F.signersOf(rows))).toBe('Avery Stone: Date');
    expect(F.boxLabel(box({ recipient_email: 'x@example.com' }), [])).toBe('x@example.com: Signature');
  });

  test('DOCUMENT_CHANGED is recognized in each error shape', () => {
    expect(F.isDocumentChanged({ status: 409, code: 'DOCUMENT_CHANGED' })).toBe(true);
    expect(F.isDocumentChanged({ status: 409, data: { error: { code: 'DOCUMENT_CHANGED', message: 'x' } } })).toBe(true);
    expect(F.isDocumentChanged({ status: 409, data: { code: 'DOCUMENT_CHANGED' } })).toBe(true);
    expect(F.isDocumentChanged({ status: 409, data: { error: { code: 'SUGGESTIONS_UNDECIDED' } } })).toBe(false);
    expect(F.isDocumentChanged(null)).toBe(false);
  });

  test('no dashes in the words people read', () => {
    expect(F.DOCUMENT_CHANGED_TEXT).not.toMatch(/[\u2013\u2014]/);
  });
});
