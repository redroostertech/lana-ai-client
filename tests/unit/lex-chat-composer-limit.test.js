/**
 * The chat box's message limit (src/js/lex/chat/lex-chat.composer.js,
 * ComposerLimit): read from the server's client config, a count shown near
 * the limit, and a paste that does not fit cut with a plain notice instead
 * of silently.
 */
'use strict';

const L = require('../../src/js/lex/chat/lex-chat.composer').ComposerLimit;

describe('the limit comes from the server', () => {
  test('reads chat.message_max_code_units from GET /api/v1/system/client-config', () => {
    expect(L.limitFrom({ config: { features: {}, chat: { message_max_code_units: 16000 } } })).toBe(16000);
    expect(L.limitFrom({ chat: { message_max_code_units: 12000 } })).toBe(12000);
  });

  test('a server that gives no limit keeps the floor every server accepts', () => {
    for (const config of [null, {}, { config: { features: {} } }, { config: { chat: { message_max_code_units: '16000' } } }, { config: { chat: { message_max_code_units: 0 } } }]) {
      expect(L.limitFrom(config)).toBe(L.FALLBACK_MAX_CODE_UNITS);
    }
    expect(L.FALLBACK_MAX_CODE_UNITS).toBe(2000);
  });
});

describe('the count near the limit', () => {
  test('hidden well under the limit, shown from 90 percent', () => {
    expect(L.countLabel(14399, 16000)).toBe('');
    expect(L.countLabel(14400, 16000)).toBe('14,400 / 16,000');
    expect(L.countLabel(16000, 16000)).toBe('16,000 / 16,000');
  });
});

describe('a paste that does not fit', () => {
  test('a paste that fits is left alone', () => {
    expect(L.fitPaste('abc', 3, 3, 'de', 5)).toBeNull();
  });

  test('keeps what fits around the selection and says how much was left out', () => {
    // 'hello' with 'll' selected: 3 kept, room for 7 of a 10 character paste.
    const fit = L.fitPaste('hello', 2, 4, '0123456789', 10);
    expect(fit).toEqual({ text: '0123456', left: 3 });
    expect(L.cutNotice(fit.left, 10)).toBe('Your paste was too long, so the last 3 characters were left out. A message can be up to 10 characters.');
  });

  test('never splits an emoji in half', () => {
    // Room for 3 code units; the emoji takes units 3 and 4, so it is left out whole.
    expect(L.fitPaste('', 0, 0, 'ab\u{1F600}c', 3)).toEqual({ text: 'ab', left: 3 });
  });

  test('a full box takes none of the paste', () => {
    expect(L.fitPaste('12345', 5, 5, 'xy', 5)).toEqual({ text: '', left: 2 });
  });
});
