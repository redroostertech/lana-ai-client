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
    await page.context().setOffline(true);
    await page.route('**/*', route => route.abort());
    const modal = html.match(/<lex-modal id="connectionAnalytics"[\s\S]*?<\/lex-modal>/)[0];
    await page.setContent('<!doctype html><div id="connectorsLoading"></div><div id="connectorsContent">' +
      '<div id="connectorTableMount"></div></div>' + modal);
    for (const name of ['lex-tokens', 'connector-table', 'connection-analytics-preference']) {
      await page.addStyleTag({ path: path.join(src, 'css', name + '.css') });
    }
    for (const file of ['time-utils', 'lex/lex.core', 'lex/lex.forms', 'lex/lex.utils', 'lex/components/foundation/lex-btn',
      'lex/components/foundation/lex-modal', 'lex/components/form/lex-radio', 'lex/components/form/lex-checkbox',
      'shared/dom-actions', 'shared/connection-analytics-preference', 'connectors']) {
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
      window.Lex.Toast = { warning() {}, error: message => { throw new Error(message); } };
      window.LanaConfig = {};
      window.decisions = [];
      window.recordedSetting = true;
      window.api.captureSettingsSession = () => () => true;
      window.writes = [];
      window.reads = [];
      window.installed = [source, { ...source, id: '424f6154-92af-473e-af98-f698af71c34a',
        connector_id: 'gmail', connector_scope: 'user', user_id: 'viewer' }];
      window.catalog = [{ id: 'quickbooks', connector_scope: 'org', scope: 'organization' }];
      window.api.get = async (url, options) => {
        if (url.endsWith('/statement-consent')) {
          window.decisions.push(url);
          if (window.delay) return new Promise(resolve => { window.late = { resolve, signal: options.signal }; });
          return { data: { decision: { sourceId: source.id, statementConsent: window.recordedSetting,
            accountRevision: window.installed[1].id, consentRevision: '54123' } } };
        }
        if (url !== '/api/v1/integrations/connectors/available') throw new Error('Unexpected request');
        return { connectors: window.catalog };
      };
      Object.assign(window.Connectors, {
        getAll: async () => ({ connectors: window.installed }),
        getAnalyticsProfile: async id => {
          window.reads.push(id);
          return { etag: '"' + 'a'.repeat(64) + '"',
            data: { version: 1, effective: { ai_query_enabled: true, enabled_collections: ['invoice', 'payment'] },
              inherited: { ai_query_enabled: false, enabled_collections: true } } };
        },
        saveAnalyticsProfile: async (id, patch, revision) => {
          window.writes.push([id, patch, revision]);
          throw Object.assign(new Error(), { status: 409 });
        }
      });
      window.LanaConnectorTable = {
        sectionMarkup: () => '<div class="connector-table-actions"></div>',
        mount: async ({ rows, actionsCell }) => {
          function setRows(list) {
            document.querySelector('.connector-table-actions').innerHTML = list.map(actionsCell).join('');
          }
          setRows(rows);
          return { setRows };
        }
      };
    });
    await page.addScriptTag({ path: path.join(src, 'js/data_connectors.js') });
    const action = page.getByRole('button', { name: 'Analytics for Finance <North>' });
    const status = page.locator('.connection-analytics > [role=status]');
    const inspect = page.getByRole('button', { name: 'Check statement decision' });
    const decision = page.locator('[data-decision]');
    const focus = selector => page.waitForFunction(css => document.activeElement.matches(css), selector);
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('[data-on-click="openConnectionAnalytics"]').count(), 1);
    await action.focus();
    await page.keyboard.press('Enter');
    await focus('[data-analytics] input:checked');
    assert.equal(await page.getByRole('dialog', { name: 'Connection analytics' }).count(), 1);
    assert.equal(await page.getByRole('radio', { name: 'On', exact: true }).isChecked(), true);
    assert.deepEqual(await page.evaluate(() => window.reads), ['ac18f952-2173-45ff-afbb-4afcc85199f0']);
    assert.equal(await page.locator('[data-source]').textContent(), 'Finance <North>');
    assert.equal(await page.locator('[data-payment]').textContent(), 'Included');
    assert.match(await page.locator('#connectionAnalytics').innerText(), /invalidates existing statement consent/);
    assert.equal(await page.getByRole('button', { name: 'Save' }).isDisabled(), true);
    await page.keyboard.press('ArrowRight');
    await focus('[data-analytics] input:checked');
    await page.keyboard.press('Tab');
    await focus('[data-mode] input:checked');
    await page.keyboard.press('ArrowRight');
    await focus('[data-mode] input[value=custom]:checked');
    for (const name of ['invoice', 'payment']) {
      await page.keyboard.press('Tab');
      await focus('[data-check-' + name + '] input:checked');
      await page.keyboard.press('Space');
      await focus('[data-check-' + name + '] input:not(:checked)');
    }
    assert.equal(await page.locator('[data-payment]').textContent(), 'Included');
    assert.equal(await page.getByRole('button', { name: 'Save' }).isDisabled(), false);
    assert.deepEqual(await page.evaluate(() => window.decisions), []);
    await page.keyboard.press('Tab');
    await focus('[data-check-statement] button');
    await page.keyboard.press('Enter');
    await focus('[data-decision]');
    assert.equal(await decision.textContent(), 'Last recorded consent setting was On.');
    assert.equal(await page.getByRole('button', { name: 'Save' }).isDisabled(), false);
    assert.deepEqual(await page.evaluate(() => window.writes), []);
    assert.deepEqual(await page.evaluate(() => window.decisions), [
      '/api/v1/generic-connectors/integration-sources/ac18f952-2173-45ff-afbb-4afcc85199f0/statement-consent'
    ]);
    assert.equal(await page.locator('[data-statement]').evaluate(section =>
      !section.innerHTML.includes('54123') && window.installed.every(row => !section.innerHTML.includes(row.id))), true);
    for (const name of ['cancel', 'reload', 'save']) {
      await page.keyboard.press('Tab');
      await focus('[data-' + name + '] button');
    }
    await page.keyboard.press('Enter');
    await focus('[data-reload] button');
    assert.match(await status.textContent(), /Reload to compare/);
    assert.equal(await decision.textContent(), '');
    assert.equal(await inspect.isVisible(), false);
    await page.keyboard.press('Enter');
    await focus('[data-analytics] input:checked');
    assert.match(await status.textContent(), /On.*Off.*collections none/);
    assert.equal(await page.getByRole('button', { name: 'Save' }).isDisabled(), true);
    const off = { version: 1, ai_query_enabled: { action: 'set', value: false } };
    const tag = '"' + 'a'.repeat(64) + '"';
    assert.deepEqual(await page.evaluate(() => window.writes), [['ac18f952-2173-45ff-afbb-4afcc85199f0',
      { ...off, enabled_collections: { action: 'set', value: [] } }, tag]]);
    await page.keyboard.press('Escape');
    await focus('[data-on-click="openConnectionAnalytics"] button');
    await page.waitForFunction(() => !document.querySelector('#connectionAnalytics [data-source]').offsetParent);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.evaluate(() => { document.documentElement.dataset.lexTheme = 'dark'; });
    await page.keyboard.press('Enter');
    await focus('[data-analytics] input:checked');
    await page.keyboard.press('ArrowRight');
    await focus('[data-analytics] input:checked');
    await page.keyboard.press('Tab');
    await focus('[data-mode] input:checked');
    assert.doesNotMatch(await status.textContent(), /tried to save/);
    assert.equal(await page.locator('.connection-analytics').evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth;
    }), true);
    await page.keyboard.press('Tab');
    await focus('[data-check-statement] button');
    await page.evaluate(() => { window.recordedSetting = false; });
    await page.keyboard.press('Space');
    await focus('[data-decision]');
    assert.equal(await decision.textContent(),
      'Last recorded consent setting was Off. Initial setup or an automatic reset can also leave it Off.');
    assert.equal(await decision.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth &&
        el.scrollHeight <= el.clientHeight;
    }), true);
    assert.equal(await page.evaluate(() => window.decisions.length), 2);
    await page.keyboard.press('Tab');
    await focus('[data-cancel] button');
    await page.keyboard.press('Enter');
    await focus('[data-on-click="openConnectionAnalytics"] button');
    assert.equal(await page.evaluate(() => window.writes.length), 1);
    const rejectedCatalogs = await page.evaluate(async () => {
      const original = window.catalog;
      const [pkg] = original;
      const count = () => document.querySelectorAll('[data-on-click="openConnectionAnalytics"]').length;
      const results = [];
      for (const catalog of [[], [{ id: pkg.id, source: 'database' }],
        [{ ...pkg, connector_scope: 'user', scope: 'user' }], [pkg, pkg]]) {
        window.catalog = catalog;
        await window.DataConnectorsTable.reloadConnectionsOnce();
        window.openConnectionAnalytics(window.installed[0].id);
        results.push(count());
      }
      const get = window.api.get;
      window.api.get = async () => { throw new Error('Catalog unavailable'); };
      await window.DataConnectorsTable.reloadConnectionsOnce();
      results.push(count());
      window.api.get = get;
      window.catalog = original;
      return results;
    });
    assert.deepEqual(rejectedCatalogs, [0, 0, 0, 0, 0]);
    const second = '9baa98bd-80b9-4b16-9ed1-cc2f2c486e68';
    await page.evaluate(async id => {
      const first = window.installed[0];
      window.installed.push({ ...first, id, instance_name: 'Finance <South>', config: { hidden: 'never rendered' } },
        { ...first, id: 'dd44307e-1c4b-4fc8-903a-b8faf428bc71', instance_name: 'Personal', user_id: 'viewer' });
      window.reads = [];
      window.writes = [];
      await window.DataConnectorsTable.reloadConnectionsOnce();
    }, second);
    const group = page.getByRole('button', { name: 'Analytics for firm connections' });
    await page.evaluate(id => window.openConnectionAnalytics(id), second);
    assert.deepEqual(await page.evaluate(() => window.reads), []);
    await group.focus();
    await page.keyboard.press('Enter');
    await focus('[data-choices] lex-btn:first-child button');
    assert.equal(await inspect.isVisible(), false);
    const options = page.locator('[data-choices] button');
    assert.deepEqual(await options.allTextContents(), ['Finance <North>', 'Finance <South>']);
    assert.deepEqual(await page.evaluate(() => window.reads), []);
    assert.equal(await page.locator('[data-reload] button').isDisabled(), true);
    assert.doesNotMatch(await page.locator('#connectionAnalytics').innerText(), /never rendered|Personal/);
    assert.equal(await options.evaluateAll(buttons => buttons.every(b => b.clientWidth >= b.scrollWidth)), true);
    await page.keyboard.press('Tab');
    await focus('[data-choices] lex-btn:last-child button');
    await page.keyboard.press('Enter');
    await focus('[data-analytics] input:checked');
    assert.equal(await page.locator('[data-source]').textContent(), 'Finance <South>');
    assert.deepEqual(await page.evaluate(() => window.reads), [second]);
    await page.keyboard.press('ArrowRight');
    await focus('[data-analytics] input:checked');
    await page.getByRole('button', { name: 'Save' }).click();
    await focus('[data-reload] button');
    assert.deepEqual(await page.evaluate(() => window.writes), [[second, off, tag]]);
    await page.keyboard.press('Enter');
    await focus('[data-analytics] input:checked');
    assert.deepEqual(await page.evaluate(() => window.reads), [second, second]);
    await page.evaluate(() => { window.delay = true; });
    await inspect.focus();
    await page.keyboard.press('Space');
    await focus('[data-decision]');
    assert.equal(await inspect.isDisabled(), true);
    assert.equal(await decision.textContent(), 'Checking decision…');
    assert.equal(await page.evaluate(() => window.decisions.length), 3);
    assert.equal(await page.evaluate(() => window.decisions[2]),
      '/api/v1/generic-connectors/integration-sources/' + second + '/statement-consent');
    await page.locator('[data-analytics] input:checked').focus();
    await page.keyboard.press('Shift+Tab');
    await focus('[data-switch] button');
    await page.keyboard.press('Enter');
    await focus('[data-choices] lex-btn:first-child button');
    await page.keyboard.press('Enter');
    await focus('[data-analytics] input:checked');
    assert.equal(await page.locator('[data-source]').textContent(), 'Finance <North>');
    assert.equal(await page.evaluate(() => {
      window.late.resolve({ data: { decision: null } });
      return window.late.signal.aborted;
    }), true);
    assert.equal(await decision.textContent(), '');
    assert.equal(await page.evaluate(() => window.writes.length), 1);
    await page.keyboard.press('Escape');
    await focus('[data-on-click="openConnectionAnalytics"] button');
    await page.evaluate(async () => {
      window.installed[2].instance_name = window.installed[0].instance_name;
      await window.DataConnectorsTable.reloadConnectionsOnce();
      window.Connectors.getAnalyticsProfile = (id, signal) => new Promise(resolve => {
        window.pending = { signal, resolve };
      });
      window.openConnectionAnalytics(window.installed[0].id);
    });
    await focus('[data-choices] lex-btn:first-child button');
    assert.deepEqual(await options.allTextContents(), ['Finance <North> (c85199f0)', 'Finance <North> (2c486e68)']);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.pending);
    await page.evaluate(async () => {
      window.Connectors.getAll = async () => { throw new Error('unavailable'); };
      await window.DataConnectorsTable.reloadConnectionsOnce();
      window.pending.resolve({});
    });
    assert.equal(await page.evaluate(() => window.pending.signal.aborted), true);
    assert.equal(await page.locator('[data-on-click="openConnectionAnalytics"]').count(), 0);
    assert.equal(await page.locator('#connectionAnalytics [data-source]').textContent(), '');
    assert.deepEqual(errors, []);
    console.log('PASS explicit decision check, late read cancellation, grouped choice, refresh, row launch, narrow layout, radios, arrows, checkbox focus, Space, Tab, clear all, save, conflict, reload comparison, Escape, cancel and restored focus.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
