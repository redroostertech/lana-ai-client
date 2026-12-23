'use strict';

/**
 * Text on a calendar bar (calendar-contrast.js): dark or light ink, whichever
 * reads better on the bar's color, worked out from the colors themselves.
 * Every calendar color, in light and dark mode, plain and faded (past), must
 * reach WCAG AA (4.5:1) with the ink chosen for it.
 */
const fs = require('fs');
const path = require('path');
const C = require('../../src/js/calendar/calendar-contrast.js');

const css = (rel) => fs.readFileSync(path.join(__dirname, '../../src/css', rel), 'utf8');

// The custom properties a block declares, by name.
function declarations(block) {
  const out = {};
  block.replace(/(--[\w-]+)\s*:\s*([^;]+);/g, (m, name, value) => { out[name] = value.trim(); return m; });
  return out;
}

// Light: :root blocks. Dark: :root[data-lex-theme="dark"] layered on top.
function themes() {
  const tokens = css('lex-tokens.css');
  const grid = css('lex-calendar-grid.css');
  const roots = [];
  tokens.replace(/:root\s*\{([^}]*)\}/g, (m, body) => { roots.push(body); return m; });
  grid.replace(/:root\s*\{([^}]*)\}/g, (m, body) => { roots.push(body); return m; });
  const light = Object.assign({}, ...roots.map(declarations));
  const darkBody = tokens.slice(tokens.indexOf(':root[data-lex-theme="dark"]'));
  const dark = Object.assign({}, light, declarations(darkBody.slice(darkBody.indexOf('{') + 1, darkBody.indexOf('}'))));
  return { light, dark };
}

function resolve(vars, value, depth = 0) {
  const m = /^var\((--[\w-]+)(?:,[^)]*)?\)$/.exec(String(value).trim());
  if (!m || depth > 10) return value;
  return resolve(vars, vars[m[1]], depth + 1);
}

describe('parse and contrast', () => {
  test('reads hex, rgb() and color(srgb) as Chromium writes computed colors', () => {
    expect(C.parse('#fff')).toEqual([255, 255, 255]);
    expect(C.parse(' #06B6D4 ')).toEqual([6, 182, 212]);
    expect(C.parse('rgb(6, 182, 212)')).toEqual([6, 182, 212]);
    expect(C.parse('rgba(6, 182, 212, 1)')).toEqual([6, 182, 212]);
    expect(C.parse('color(srgb 1 0.5 0)')).toEqual([255, 128, 0]);
    expect(C.parse('var(--x)')).toBeNull();
  });

  test('contrast is the WCAG ratio', () => {
    expect(C.contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(C.contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });

  test('ink picks whichever of dark and light reads better, with no per-color cases', () => {
    const inks = { dark: '#0D0807', light: '#FFFFFF' };
    expect(C.ink('#F79009', inks)).toBe('dark');   // amber
    expect(C.ink('#06B6D4', inks)).toBe('dark');   // cyan
    expect(C.ink('#595246', inks)).toBe('light');  // dark earth
    expect(C.ink('#7C3AED', inks)).toBe('light');  // violet
    expect(C.ink('not a color', inks)).toBe('');
  });
});

test('with the ink tokens, one ink reaches AA on any color at all (a sweep of the color cube)', () => {
  const { light } = themes();
  const inks = { dark: resolve(light, light['--cal-ink-dark']), light: resolve(light, light['--cal-ink-light']) };
  let worst = 21;
  for (let r = 0; r <= 255; r += 15) for (let g = 0; g <= 255; g += 15) for (let b = 0; b <= 255; b += 15) {
    const color = 'rgb(' + r + ', ' + g + ', ' + b + ')';
    worst = Math.min(worst, C.contrast(color, inks[C.ink(color, inks)]));
  }
  expect(worst).toBeGreaterThanOrEqual(4.5);
});

describe('every calendar color reaches AA with its ink', () => {
  const { light, dark } = themes();
  const cases = [];
  [['light', light], ['dark', dark]].forEach(([mode, vars]) => {
    for (let slot = 0; slot < 10; slot += 1) cases.push([mode, slot, vars]);
  });

  test.each(cases)('%s mode, color %i', (mode, slot, vars) => {
    const bar = resolve(vars, vars['--cal-src-' + slot]);
    const inks = { dark: resolve(vars, vars['--cal-ink-dark']), light: resolve(vars, vars['--cal-ink-light']) };
    expect(C.parse(bar)).not.toBeNull();
    const choice = C.ink(bar, inks);
    expect(C.contrast(bar, inks[choice])).toBeGreaterThanOrEqual(4.5);
    // Past: the bar is faded toward the page, and the ink is chosen again.
    const faded = C.mix(bar, resolve(vars, vars['--lex-bg-elevated']), C.PAST_MIX);
    expect(C.contrast(faded, inks[C.ink(faded, inks)])).toBeGreaterThanOrEqual(4.5);
  });
});
