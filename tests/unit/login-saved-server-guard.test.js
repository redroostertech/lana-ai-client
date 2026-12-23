'use strict';

// Load login.html with its real ApiClient. Delay Electron's answer until
// after the page renders, as happens when the app starts during a restart.
const fs = require('fs');
const path = require('path');
const { launchChromium } = require('./helpers/chromium');

let browser;
beforeAll(async () => { browser = await launchChromium(); }, 60000);
afterAll(async () => { if (browser) await browser.close(); });

test('an old session waits for Electron before contacting or opening a firm', async () => {
  const page = await browser.newPage();
  const requests = [];
  try {
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === 'https://app.test' && /^\/(login\.html|(?:js|css|img)\/.*)$/.test(url.pathname)) {
        // css/tailwind-output.css is built, so a fresh checkout lacks it.
        // Stand in with the one utility the steps use to hide.
        const file = path.join(__dirname, '../../src', url.pathname);
        if (fs.existsSync(file)) return route.fulfill({ path: file });
        const body = url.pathname === '/css/tailwind-output.css' ? '.hidden { display: none !important; }' : '';
        return route.fulfill({ status: 200, contentType: 'text/css', body });
      }
      requests.push(url.origin + url.pathname);
      return route.abort();
    });
    await page.addInitScript(() => {
      localStorage.setItem('lana_saved_server', JSON.stringify({ url: 'https://stale.test', orgId: 'old' }));
      localStorage.setItem('user', JSON.stringify({ id: 'u1' }));
      let token = 'test.' + btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })) + '.test';
      window.lanaAuthToken = { get: () => token, clear: () => { token = null; } };
      window.isElectron = true;
      const read = new Promise((resolve) => { window.answer = resolve; });
      window.electronAPI = {
        getSavedServer: () => read, getConfig: async () => ({}),
        logError: async () => {}, logInfo: async () => {}
      };
    });
    await page.goto('https://app.test/login.html');
    expect(await page.locator('#step2').isVisible()).toBe(false);
    await page.evaluate(() => window.answer({ success: true, server: null }));
    await page.waitForFunction(() => !window.lanaAuthToken.get() && !document.querySelector('#connectBtn').disabled);
    expect(await page.locator('#step1').isVisible()).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('lana_saved_server'))).toBeNull();
    expect(requests.filter(url => url.startsWith('https://stale.test/') || url.endsWith('/dashboard.html'))).toEqual([]);
  } finally {
    await page.close();
  }
}, 30000);
