'use strict';

// Actual standalone row action, Lex controls and panel. Only synthetic data.
// No app shell, credentials, API client or remote resources.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const src = path.resolve(__dirname, '../../src');
const html = fs.readFileSync(path.join(src, 'data-connectors.html'), 'utf8');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 740 } });
    const errors = [];
    page.setDefaultTimeout(3500);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.abort());
    const modal = html.match(/<lex-modal id="connectionAnalytics"[\s\S]*?<\/lex-modal>/)[0];
    await page.setContent('<!doctype html><div id="connectorsLoading"></div><div id="connectorsContent">' +
      '<div id="connectorTableMount"></div></div>' + modal);
    for (const name of ['lex-tokens', 'connector-table', 'connection-analytics-preference']) {
      await page.addStyleTag({ path: path.join(src, 'css', name + '.css') });
    }
    for (const file of ['time-utils', 'lex/lex.core', 'lex/lex.forms', 'lex/lex.utils', 'lex/components/foundation/lex-btn',
      'lex/components/foundation/lex-modal', 'lex/components/form/lex-toggle',
      'shared/dom-actions', 'shared/connection-analytics-preference']) {
      await page.addScriptTag({ path: path.join(src, 'js', file + '.js') });
    }
    await page.evaluate(() => {
      Object.defineProperty(window, 'localStorage', { value: { getItem: () => null } });
      const source = { id: 'ac18f952-2173-45ff-afbb-4afcc85199f0', connector_id: 'quickbooks',
        name: 'Finance', instance_name: 'Finance <North>', connector_scope: 'org', source_connector_scope: 'org',
        status: 'connected', user_id: null };
      window.api = { user: { id: 'viewer', organization_id: 'firm' }, baseUrl: 'https://test.invalid',
        isDemoMode: () => false, isAuthenticated: () => true, isInvalidUrl: () => false };
      window.Lex.Auth = { isAdmin: () => true };
      window.Lex.Toast = { error: message => { throw new Error(message); } };
      window.LanaConfig = {};
      window.writes = [];
      window.ConnectorRegistry = { getCatalog: async () => ({ connectors: [] }) };
      window.Connectors = {
        getAll: async () => ({ connectors: [source, { ...source, id: '424f6154-92af-473e-af98-f698af71c34a',
          connector_id: 'gmail', connector_scope: 'user', user_id: 'viewer' }] }),
        getAnalyticsPreference: async () => ({ etag: '"' + 'a'.repeat(64) + '"',
          data: { ai_query_enabled: true, enabled_collections: ['invoice'] } }),
        saveAnalyticsPreference: async (id, enabled) => {
          window.writes.push([id, enabled]);
          throw Object.assign(new Error(), { status: 409 });
        }
      };
      window.LanaConnectorTable = {
        sectionMarkup: () => '<div class="connector-table-actions"></div>',
        mount: async ({ rows, actionsCell }) => {
          document.querySelector('.connector-table-actions').innerHTML = rows.map(actionsCell).join('');
          return { setRows() {} };
        }
      };
    });
    await page.addScriptTag({ path: path.join(src, 'js/data_connectors.js') });
    const action = page.getByRole('button', { name: 'Analytics for Finance <North>' });
    const status = page.locator('#connectionAnalytics [role=status]');
    const focus = selector => page.waitForFunction(css => document.activeElement.matches(css), selector);
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('[data-on-click="openConnectionAnalytics"]').count(), 1);
    await action.focus();
    await page.keyboard.press('Enter');
    await focus('lex-toggle input');
    assert.equal(await page.getByRole('dialog', { name: 'Connection analytics' }).count(), 1);
    assert.equal(await page.getByRole('checkbox', { name: 'Allow analytics for this connection' }).isChecked(), true);
    assert.equal(await page.locator('[data-source]').textContent(), 'Finance <North>');
    assert.equal(await page.locator('[data-payment]').textContent(), 'Excluded');
    assert.equal(await page.getByRole('button', { name: 'Save' }).isDisabled(), true);
    await page.keyboard.press('Space');
    await focus('lex-toggle input');
    for (const name of ['cancel', 'reload', 'save']) {
      await page.keyboard.press('Tab');
      await focus('[data-' + name + '] button');
    }
    await page.keyboard.press('Enter');
    await focus('[data-reload] button');
    assert.match(await status.textContent(), /Reload to compare/);
    await page.keyboard.press('Enter');
    await focus('lex-toggle input');
    assert.match(await status.textContent(), /On.*Off/);
    assert.deepEqual(await page.evaluate(() => window.writes), [['ac18f952-2173-45ff-afbb-4afcc85199f0', false]]);
    await page.keyboard.press('Escape');
    await focus('[data-on-click="openConnectionAnalytics"] button');
    await page.waitForFunction(() => !document.querySelector('#connectionAnalytics [data-source]').offsetParent);
    await page.evaluate(() => { document.documentElement.dataset.lexTheme = 'dark'; });
    await page.keyboard.press('Enter');
    await focus('lex-toggle input');
    await page.keyboard.press('Space');
    await focus('lex-toggle input');
    await page.keyboard.press('Tab');
    await focus('[data-cancel] button');
    await page.keyboard.press('Enter');
    await focus('[data-on-click="openConnectionAnalytics"] button');
    assert.equal(await page.evaluate(() => window.writes.length), 1);
    assert.deepEqual(errors, []);
    console.log('PASS: row launch, checkbox focus, Space, Tab, save, conflict, reload comparison, Escape, cancel and restored focus.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
