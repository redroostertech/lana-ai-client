/**
 * Text on a calendar bar: dark or light ink, whichever reads better on the
 * bar's color (WCAG contrast). Worked out from the colors the page actually
 * uses (the calendar palette in lex-calendar-grid.css), so a new or changed
 * token needs no special case. Used by lex-calendar-grid; tested in
 * tests/unit/calendar-contrast.test.js against every color in both modes.
 */
(function (global) {
  'use strict';

  // How strongly a past bar keeps its color, toward the page background.
  var PAST_MIX = 0.55;

  function clamp(n) { return Math.max(0, Math.min(255, Math.round(n))); }

  /** [r, g, b] (0-255) from #rgb, #rrggbb, rgb()/rgba() or color(srgb ...); else null. */
  function parse(value) {
    var text = String(value == null ? '' : value).trim();
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
    if (m) {
      var hex = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
      return [0, 2, 4].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); });
    }
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
    if (m) return [clamp(+m[1]), clamp(+m[2]), clamp(+m[3])];
    m = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(text);
    if (m) return [clamp(m[1] * 255), clamp(m[2] * 255), clamp(m[3] * 255)];
    return null;
  }

  function luminance(rgb) {
    var c = rgb.map(function (v) {
      var s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /** The WCAG contrast ratio of two colors (1 to 21); 0 if either can't be read. */
  function contrast(a, b) {
    var x = parse(a);
    var y = parse(b);
    if (!x || !y) return 0;
    var l1 = luminance(x);
    var l2 = luminance(y);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  /** `color` with `weight` of itself and the rest of `base`, as #rrggbb. */
  function mix(color, base, weight) {
    var a = parse(color);
    var b = parse(base);
    if (!a || !b) return '';
    return '#' + a.map(function (v, i) {
      return ('0' + clamp(v * weight + b[i] * (1 - weight)).toString(16)).slice(-2);
    }).join('');
  }

  /** 'dark' or 'light': the ink that reads better on `background`; '' if unknown. */
  function ink(background, inks) {
    if (!parse(background) || !inks) return '';
    return contrast(background, inks.dark) >= contrast(background, inks.light) ? 'dark' : 'light';
  }

  var api = { PAST_MIX: PAST_MIX, parse: parse, contrast: contrast, mix: mix, ink: ink };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaCalendarContrast = api;
})(typeof window !== 'undefined' ? window : globalThis);
