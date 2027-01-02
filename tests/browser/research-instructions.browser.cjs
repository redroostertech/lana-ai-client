'use strict';

// Real catalog, API client and Lex widgets. No preload, credentials, files
// selected by a user or network. Both deployment lookup and the host are fakes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const contract = require('../fixtures/research-authoring-v1.json');
const src = path.resolve(__dirname, '../../src');
const canary = 'PRIVATE-DRAFT-CANARY 𐀀';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--disable-background-networking'] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    await page.context().setOffline(true);
    await page.route('**/*', route => { errors.push('Network request'); return route.abort(); });
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', event => { if (event.text().includes(canary)) errors.push('Logged text'); });
    const html = fs.readFileSync(path.join(src, 'agents/index.html'), 'utf8');
    assert.ok(html.indexOf('views/research-instructions.js') < html.indexOf('views/catalog.js'));
    await page.setContent('<!doctype html><main id="root"></main>');
    await page.evaluate(() => {
      const store = { getItem: () => null, setItem() { throw Error('Storage write'); }, removeItem() { throw Error('Storage removal'); } };
      for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { value: store });
      window.LanaConfig = {};
    });
    for (const file of ['lex-tokens', 'lex-motion', 'agents', 'research-instructions']) {
      await page.addStyleTag({ path: path.join(src, 'css', file + '.css') });
    }
    for (const file of ['js/time-utils', 'js/api', 'js/lex/lex.core', 'js/lex/lex.forms', 'js/lex/lex.utils',
      'js/lex/components/foundation/lex-btn', 'js/lex/components/foundation/lex-modal',
      'js/lex/components/layout/lex-app-hero', 'js/lex/components/form/lex-textarea',
      'agents/js/agents-dashboard-model', 'agents/js/views/private-research-drafts',
      'agents/js/views/research-instructions', 'agents/js/views/catalog']) {
      assert.ok(html.includes(file.replace('agents/', './') + '.js'), file);
      await page.addScriptTag({ path: path.join(src, file + '.js') });
    }
    await page.evaluate(({ authoring, preview }) => {
      const base = 'https://chef.example.test:443';
      const token = 'fake.' + btoa(JSON.stringify({ userId: 'u', organizationId: 'org', exp: 2000000000,
        aud: 'lana:user-session', iss: 'lana:box' })).replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_') + '.test';
      window.lanaAuthToken = { get: () => token };
      window.electronAPI = { getSavedServer: async (...args) => {
        if (args.length) throw Error('Unexpected IPC data');
        return { success: true, server: { orgId: 'slug', localEngine: false, url: base, chefUrl: base } };
      } };
      Object.assign(window.api, { baseUrl: base, token, user: { id: 'u', organizationId: 'org', is_active: true,
        status: 'active', roles: [{ name: 'org_admin', permissions: ['agents:configure'] }] }, get: async () => [] });
      window.requests = [];
      window.fetch = async (url, options) => {
        const { method, body, signal } = options;
        window.requests.push({ url, method, body, signal });
        if (window.wait && method === 'POST') await new Promise(resolve => { window.release = resolve; });
        const result = method === 'GET' ? authoring : { ...preview,
          instruction_bytes: new TextEncoder().encode(JSON.parse(body).custom_instructions).length };
        if (method === 'POST' && window.reflect) result.custom_instructions = JSON.parse(body).custom_instructions;
        return new Response(JSON.stringify(result), { status: window.deny ? 403 : 200,
          headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/json' } });
      };
      window.nav = [];
      window.catalog = window.LanaAgentsApp.Views.catalog;
      window.catalog.render(document.getElementById('root'), { app: { setView: (...args) => window.nav.push(args) } });
    }, contract);
    const trigger = page.getByRole('button', { name: 'Check research instructions' });
    const check = page.getByRole('button', { name: 'Check instructions', exact: true });
    const input = page.getByRole('textbox', { name: 'Research instructions' });
    const count = () => page.evaluate(() => window.requests.length);
    const status = text => page.locator('.research-check [role=status]').filter({ hasText: text }).waitFor();
    const open = async () => {
      await trigger.focus();
      await page.keyboard.press('Enter');
      await input.waitFor();
      await status('Start blank');
      assert.equal(await input.inputValue(), '');
      assert.ok(await check.isDisabled());
      assert.match(await page.locator('#researchNotice').innerText(), /Leave out client details and secrets/);
    };
    const closed = () => page.locator('.research-check').waitFor({ state: 'detached' });
    assert.equal(await count(), 0);
    const colors = new Set();
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width: theme === 'light' ? 1100 : 390, height: 810 });
      await page.evaluate(theme => document.documentElement.setAttribute('data-lex-theme', theme), theme);
      const before = await count();
      await open();
      colors.add(await page.locator('#researchNotice').evaluate(el => getComputedStyle(el).color));
      assert.ok(await input.evaluate(el => !el.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))));
      await page.getByRole('button', { name: 'Use overview starter' }).click();
      assert.equal(await input.inputValue(), contract.authoring.starter.custom_instructions);
      await input.fill('𐀀'.repeat(2048) + 'x');
      assert.ok(await check.isDisabled());
      await input.fill(canary);
      await input.press('Enter');
      assert.equal(await count(), before + 1);
      await input.fill(canary);
      await check.focus();
      await page.keyboard.press('Space');
      await status('Format accepted');
      assert.equal(await count(), before + 3);
      assert.equal(await page.evaluate(() => window.requests.at(-1).body), JSON.stringify({ custom_instructions: canary }));
      await input.fill('Edit');
      await status('Ready to check');
      assert.equal(await page.locator('.research-check').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await page.keyboard.press('Escape');
      await closed();
      assert.ok(await trigger.evaluate(el => el === document.activeElement));
    }
    assert.equal(colors.size, 2);
    await open();
    await input.fill(canary);
    await page.evaluate(() => { window.wait = true; });
    await check.evaluate(el => { el.click(); el.click(); });
    await page.waitForFunction(() => !!window.release);
    assert.equal(await count(), 9);
    await page.evaluate(() => {
      window.field = document.querySelector('.research-check lex-textarea');
      window.api.user.roles[0].permissions = [];
    });
    await closed();
    assert.ok(await page.evaluate(() => window.requests.at(-1).signal.aborted && !window.field.value));
    await trigger.waitFor({ state: 'hidden' });
    await page.evaluate(() => { window.release(); window.api.user.roles[0].permissions = ['*']; });
    await open();
    await input.fill(canary);
    await page.evaluate(() => { window.deny = true; });
    await check.click();
    await status('Check unavailable');
    assert.equal(await count(), 11);
    assert.equal(await page.locator('.research-check textarea').inputValue(), '');
    await page.keyboard.press('Escape');
    await closed();
    await page.evaluate(() => { window.deny = false; });
    for (const event of ['pagehide', 'lana-session-ending']) {
      await open();
      await input.fill(canary);
      await page.evaluate(event => {
        window.field = document.querySelector('.research-check lex-textarea');
        window.dispatchEvent(new Event(event));
      }, event);
      await closed();
      assert.ok(await page.evaluate(() => !window.field.value));
    }
    assert.equal(await count(), 13);
    await page.evaluate(() => { window.wait = false; window.reflect = true; });
    await open();
    await input.fill(canary);
    await check.click();
    await status('Check unavailable');
    assert.ok(!(await page.locator('.research-check').innerText()).includes(canary));
    assert.equal(await page.locator('.research-check textarea').inputValue(), '');
    await page.keyboard.press('Escape');
    await closed();
    await page.evaluate(() => { window.reflect = false; window.api.token = null; });
    await trigger.waitFor({ state: 'hidden' });
    assert.equal(await count(), 16);
    await page.evaluate(() => { window.api.token = window.lanaAuthToken.get(); });
    await require('./private-research-drafts.cjs')({ page, open, input, closed, status, canary });
    await open();
    await input.fill(canary);
    await page.evaluate(() => window.catalog.destroy(document.getElementById('root')));
    await closed();
    assert.deepEqual(await page.evaluate(() => window.nav), []);
    assert.deepEqual(errors, []);
    console.log('PASS catalog format checks, both themes, focus, limits, revocation, cancellation and cleanup');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
