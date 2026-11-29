'use strict';

// A modal or drawer hides its overlay when the exit animation ends. A hidden or
// occluded window can skip animationend (jsdom never fires it), which used to
// leave an invisible backdrop over the page that swallowed every click.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', rel), 'utf8');

function boot() {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.eval(read('lex/lex.core.js'));
  window.eval(read('lex/components/foundation/lex-modal.js'));
  window.eval(read('lex/components/foundation/lex-drawer.js'));
  return window;
}

const wait = (window, ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

describe.each([
  ['lex-modal', '.lex-modal-overlay'],
  ['lex-drawer', '.lex-drawer-overlay'],
])('%s closes even without animationend', (tag, overlaySel) => {
  async function openOne(window) {
    const el = window.document.createElement(tag);
    el.heading = 'Pick someone';
    window.document.body.appendChild(el);
    el.open = true;
    await wait(window, 30);
    return el;
  }

  test('control: open shows the overlay', async () => {
    const window = boot();
    const el = await openOne(window);
    expect(el.querySelector(overlaySel).style.display).not.toBe('none');
  });

  test('closing hides the overlay after the fallback, with no animation event', async () => {
    const window = boot();
    const el = await openOne(window);
    el.open = false;
    await wait(window, 700);
    expect(el.querySelector(overlaySel).style.display).toBe('none');
  });

  test('reopened while closing: it stays open', async () => {
    const window = boot();
    const el = await openOne(window);
    el.open = false;
    await wait(window, 50);
    el.open = true;
    await wait(window, 700);
    expect(el.querySelector(overlaySel).style.display).not.toBe('none');
  });
});
