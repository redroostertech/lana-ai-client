'use strict';

// Exercise the real builder without Electron, credentials, storage or a backend.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const src = path.resolve(__dirname, '../../src');
const canary = 'PRIVATE-FILE-CANARY';
const source = JSON.stringify({ name: canary, instructions: 'Review documents ' + canary, tools: ['search_documents', canary] });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.setDefaultTimeout(4500);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.text().includes(canary)) errors.push('Source in console'); });
    await page.context().setOffline(true);
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><div id="root"></div>');
    for (const name of ['lex-tokens', 'agent-create']) {
      await page.addStyleTag({ path: path.join(src, 'css', name + '.css') });
    }
    await page.addScriptTag({ path: path.join(src, 'js/time-utils.js') });
    for (const file of ['lex.core', 'lex.forms', 'lex.utils', 'components/foundation/lex-btn', 'components/form/lex-input', 'components/form/lex-textarea']) {
      await page.addScriptTag({ path: path.join(src, 'js/lex', file + '.js') });
    }
    await page.evaluate(() => {
      const storage = new Map();
      Object.defineProperty(window, 'sessionStorage', { value: {
        getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
        removeItem: key => storage.delete(key)
      } });
      window.posted = [];
      window.entries = () => Array.from(storage.values());
      window.api = {
        get: async url => url === '/api/v1/agents' ? [
          { slug: 'documents', name: 'Document review', description: 'Check documents.', is_system: true, allowed_tools: ['search_documents'] }
        ] : [],
        post: async (url, body) => { window.posted.push({ url, body }); return { slug: 'documents' }; }
      };
      window.ctx = { mode: 'import', app: { state: {}, setView: () => {} } };
      window.mount = () => {
        const view = window.LanaAgentsApp.Views.create;
        const root = document.getElementById('root');
        if (root._createState) view.destroy(root);
        view.render(root, window.ctx);
      };
    });
    await page.addScriptTag({ path: path.join(src, 'js/shared/agent-create-pending.js') });
    await page.addScriptTag({ path: path.join(src, 'agents/js/views/agent-create.js') });
    await page.addScriptTag({ path: path.join(src, 'agents/js/views/tools-browser.js') });
    const mount = () => page.evaluate(() => window.mount());
    await mount();
    const input = page.locator('#agentBuilderImportFile');
    const click = id => page.evaluate(key => document.getElementById(key).click(), id);
    await input.setInputFiles({ name: canary + '.json', mimeType: 'application/json', buffer: Buffer.from(source) });
    await page.waitForFunction(() => document.getElementById('root')._createState.imported);
    await click('agentBuilderNextBtn');
    await click('agentBuilderNextBtn');
    await click('agentCreateBrowseToolsBtn');
    const saved = await page.evaluate(() => [window.ctx.app.state.pendingCreate, window.entries()]);
    await page.evaluate(() => {
      const root = document.getElementById('root');
      const views = window.LanaAgentsApp.Views;
      views.create.destroy(root);
      views.toolsBrowse.render(root, window.ctx);
    });
    await click('toolsBrowserDoneBtn');
    await page.evaluate(() => window.LanaAgentsApp.Views.toolsBrowse.destroy(document.getElementById('root')));
    await mount();
    await click('agentBuilderNextBtn');
    await click('agentCreateSaveBtn');
    const posted = await page.evaluate(() => window.posted);
    assert.equal(posted.length, 1);
    assert.deepEqual(errors, []);
    assert.deepEqual([saved[0], saved[1], posted].map(value => JSON.stringify(value).includes(canary)), [false, false, false]);
    assert.equal(posted[0].body.name, 'Document review');
    assert.equal(posted[0].body.description, 'Check documents.');
    assert.deepEqual(posted[0].body.allowed_tools, ['search_documents']);
    assert.equal(saved[0].name, undefined);
    assert.equal(saved[0].description, undefined);

    await mount();
    const zone = page.locator('#agentBuilderDropzone');
    await zone.focus();
    const chooser = page.waitForEvent('filechooser');
    await zone.press('Enter');
    await (await chooser).setFiles({
      name: canary + '.md', mimeType: 'text/markdown',
      buffer: Buffer.from('# <img>' + canary + '\nReview documents ' + canary)
    });
    const imported = () => page.waitForFunction(() => document.getElementById('root')._createState.imported);
    await imported();
    await click('agentBuilderNextBtn');
    await page.locator('#agentCreateName input').fill('Chosen <label>');
    await page.locator('#agentCreateDescription textarea').fill('Review by Friday');
    await click('agentBuilderNextBtn');
    await click('agentCreateBrowseToolsBtn');
    assert.equal(await page.evaluate(key => JSON.stringify(window.entries()).includes(key), canary), false);
    await page.evaluate(() => { window.ctx.app.state.pendingCreate = null; });
    await mount();
    await click('agentBuilderNextBtn');
    assert.equal(await page.locator('label label, #root img').count(), 0);
    await click('agentCreateSaveBtn');
    const second = await page.evaluate(() => window.posted[1].body);
    assert.equal(second.name, 'Chosen <label>');
    assert.equal(second.description, 'Review by Friday');
    assert.equal(JSON.stringify(second).includes(canary), false);

    // With a late API, consuming the draft must also clear the in-memory copy.
    await page.evaluate(() => {
      const api = window.api;
      window.LanaAgentsApp.pendingDraft.write(window.ctx.app, {
        path: 'import', importVersion: 1, templateSlug: 'documents', currentStep: 3
      });
      window.api = undefined;
      window.mount();
      window.api = api;
      document.dispatchEvent(new Event('lex-ready'));
    });
    await imported();
    assert.equal(await page.evaluate(() => window.ctx.app.state.pendingCreate === null), true);
    assert.deepEqual(await page.evaluate(() => window.entries()), []);
    await mount();
    assert.equal(await page.evaluate(() => document.getElementById('root')._createState.imported), false);

    // Delayed reads cannot override a failed replacement, cancellation or path switch.
    await mount();
    const drop = data => page.evaluate(value => {
      const event = new Event('drop', { cancelable: true });
      const file = { name: 'local.json', size: 90, text: () => value === null ?
        new Promise(resolve => { window.finishRead = resolve; }) : Promise.resolve(value) };
      Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } });
      document.getElementById('agentBuilderDropzone').dispatchEvent(event);
    }, data);
    const finish = () => page.evaluate(value => window.finishRead(value), source);
    const empty = async () => assert.deepEqual(await page.evaluate(() => {
      const s = document.getElementById('root')._createState;
      return [s.imported, s.selectedTpl, window.ctx.app.state.pendingCreate, window.entries()];
    }), [false, null, null, []]);
    await drop('{"tools":["search_documents"]}');
    await imported();
    await drop(null);
    await drop('{');
    await finish();
    await empty();
    await drop(null);
    await click('agentBuilderTemplatePath');
    await finish();
    await empty();
    await click('agentBuilderImportPath');
    await drop(null);
    await click('agentCreateCancelBtn');
    await finish();
    await empty();

    await page.evaluate(value => {
      window.ctx.app.state.pendingCreate = { path: 'template', imported: { instructions: value }, description: value };
      window.mount();
    }, canary);
    await empty();
    await page.evaluate(() => {
      window.LanaAgentsApp.pendingDraft.write(window.ctx.app, {
        path: 'import', importVersion: 1, templateSlug: 'documents', currentStep: 3
      });
      window.api.get = async () => [{ slug: 'documents', is_system: true, starting_point: false }];
      window.mount();
    });
    await empty();
    await drop(source);
    await empty();
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.posted.length), 2);
    console.log('PASS offline keyboard import, explicit edits, tools resume, races, restricted catalog and submission');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
