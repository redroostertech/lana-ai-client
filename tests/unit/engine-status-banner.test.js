/**
 * The engine status banner on the page (src/js/engine-status.js mount):
 * it clears when the server comes back even if the offline status answers
 * late, and it tells the page its height so the shell can move down.
 */

function engineStatus(chefReachableNow) {
  return {
    configured: true, enabled: true, inUse: true, mode: 'spawn', process: 'running', port: 47011, healthy: true,
    health: {
      status: 'ok',
      chef: { origin: 'https://chef.example.test', status: 'ready', reachable: true, reachable_now: chefReachableNow, api: '1.0', min_client: '1.0' },
      data_api: { version: '1.0', min_server: '1.0' },
      version: { status: 'ok' }
    }
  };
}

const { JSDOM } = require('jsdom');

let window;
let document;

function load() {
  jest.resetModules();
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
  window = dom.window;
  document = window.document;
  global.window = window;
  global.document = document;
  require('../../src/js/offline-copy-status');
  return require('../../src/js/engine-status');
}

afterEach(() => {
  delete global.window;
  delete global.document;
});

describe('engine status banner', () => {
  test('a late offline status answer does not bring the banner back after the server returns', async () => {
    const status = load();
    let answer;
    window.api = { get: jest.fn(() => new Promise((resolve) => { answer = resolve; })) };
    let push;
    status.mount({ onState: (fn) => { push = fn; } });

    push(engineStatus(false));
    const banner = document.getElementById('lana-engine-banner');
    expect(banner.classList.contains('lana-engine-banner--visible')).toBe(true);

    push(engineStatus(true));
    expect(banner.classList.contains('lana-engine-banner--visible')).toBe(false);

    answer({ state: 'ready', as_of: '2026-12-16T14:42:00Z' });
    await Promise.resolve(); await Promise.resolve();
    expect(banner.classList.contains('lana-engine-banner--visible')).toBe(false);
    expect(document.documentElement.hasAttribute('data-lana-engine-banner')).toBe(false);
  });

  test('the page gets the banner height while it shows, and loses it when it hides', () => {
    const status = load();
    window.api = { get: jest.fn(() => Promise.resolve(null)) };
    let push;
    status.mount({ onState: (fn) => { push = fn; } });
    const root = document.documentElement;

    push(engineStatus(false));
    expect(root.getAttribute('data-lana-engine-banner')).toBe('chef_unavailable');
    expect(root.style.getPropertyValue('--lana-engine-banner-h')).toMatch(/px$/);

    push(engineStatus(true));
    expect(root.style.getPropertyValue('--lana-engine-banner-h')).toBe('');
  });
});
