'use strict';

const assert = require('node:assert/strict');
const contract = require('../fixtures/research-draft-revisions-v1.json');

// Called from the catalog browser test after all original preview assertions.
module.exports = async function testPrivateDrafts({ page, open, input, closed, status, canary }) {
  await page.setViewportSize({ width: 360, height: 780 });
  const original = '<img src=x onerror=alert(1)>\n\n' + canary + '\n';
  await page.evaluate(({ original, contract: { receipt, available } }) => {
    const preview = window.fetch;
    const headers = { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/json' };
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
    window.sent = [];
    window.mode = 'normal';
    window.fetch = async (url, options) => {
      const path = url.split('/').pop();
      if (path === 'authoring') return preview(url, options);
      const body = JSON.parse(options.body);
      window.sent.push({ path, body, signal: options.signal });
      switch (path) {
        case 'list': return reply({ drafts: [receipt], next_after: null });
        case 'open':
          if (window.mode === 'slow') await new Promise(resolve => { window.releaseOpen = resolve; });
          return reply({ ...receipt, trust: 'untrusted', custom_instructions: original });
        case 'storage-availability':
          if (window.mode === 'off') return reply({ error: 'unavailable' }, 404);
          return reply(available);
        case 'save':
        case 'revise':
          if (window.mode === 'lost') throw Error('Synthetic transport failure');
          if (window.mode === 'conflict') return reply({ error: 'conflict' }, 409);
          return reply({ ...receipt, edit_revision: path === 'save' ? 1 : 2 });
        default: throw Error('Unexpected route');
      }
    };
    // about:blank may not expose secure-context Web Crypto.
    if (!window.crypto.randomUUID) {
      let n = 0;
      Object.defineProperty(window.crypto, 'randomUUID', {
        value: () => '12345678-1234-4567-abcd-12345678900' + (++n)
      });
    }
  }, { original, contract });
  const mode = value => page.evaluate(value => { window.mode = value; }, value);
  const button = name => page.getByRole('button', { name, exact: true });
  const field = page.getByRole('textbox', { name: 'Private research instructions' });
  const sequence = () => page.evaluate(() => window.sent.map(x => x.path));
  const choose = async () => {
    await open();
    await button('Saved drafts').focus();
    await page.keyboard.press('Enter');
    await status('Open a draft');
  };
  const read = async () => {
    await button('Open').click();
    await status('Read only');
    assert.equal(await field.inputValue(), original);
    assert.equal(await field.isEditable(), false);
    assert.equal(await page.locator('.research-check img').count(), 0);
  };
  const narrow = async () => assert.ok(await page.locator('.research-check')
    .evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= 361));
  const review = async () => {
    await button('Review changes').click();
    await status('retain every revision');
    assert.ok(!await field.isEditable());
    await narrow();
  };
  async function checkIsolatedEditor(editable) {
    const before = await sequence();
    const state = await page.evaluate(() => {
      const editor = document.querySelector('.private-draft-body textarea');
      const text = editor.value;
      const rows = document.querySelectorAll('.private-draft-row').length;
      const detached = !window.previousOpen.isConnected;
      window.previousOpen.click();
      return { rows, detached, retained: editor.isConnected && editor.value === text };
    });
    assert.deepEqual(state, { rows: 0, detached: true, retained: true });
    assert.equal(await button('Open').count(), 0);
    assert.equal(await field.inputValue(), canary);
    assert.equal(await field.isEditable(), editable);
    assert.deepEqual(await sequence(), before);
  }
  await open();
  await input.fill(canary);
  assert.ok(await button('Saved drafts').isDisabled());
  await input.fill('');
  await button('Saved drafts').click();
  await status('Open a draft');
  await narrow();
  assert.deepEqual(await sequence(), ['list']);
  await read();
  await mode('off');
  await button('Edit draft').click();
  await status('Draft unavailable');
  assert.equal(await field.count(), 0);
  assert.deepEqual(await sequence(), ['list', 'open', 'storage-availability']);
  await button('Reload saved drafts').click();
  await status('Open a draft');
  await mode('normal');
  assert.equal(await page.locator('.private-draft-row').count(), 1);
  await button('Open').evaluate(el => { window.previousOpen = el.closest('lex-btn'); });
  await button('New draft').focus();
  await page.keyboard.press('Enter');
  await status('Enter nonblank');
  assert.equal(await field.inputValue(), '');
  await button('Use overview starter').click();
  assert.match(await field.inputValue(), /^Summarize/);
  await field.fill(canary);
  await checkIsolatedEditor(true);
  await review();
  await checkIsolatedEditor(false);
  await button('Keep editing').focus();
  await page.keyboard.press('Space');
  await checkIsolatedEditor(true);
  await review();
  await mode('off');
  await button('Confirm save').click();
  await status('Draft unavailable');
  assert.deepEqual((await sequence()).slice(-3), ['list', 'storage-availability', 'storage-availability']);
  assert.ok(!await page.evaluate(() => window.sent.some(({ body }) => body.custom_instructions)));
  await mode('normal');
  await button('Reload saved drafts').click();
  await status('Open a draft');
  await button('New draft').click();
  await field.fill(canary);
  await review();
  await button('Confirm save').evaluate(el => { el.click(); el.click(); });
  await status('Saved.');
  assert.deepEqual((await sequence()).slice(-4), ['list', 'storage-availability', 'storage-availability', 'save']);
  assert.equal(await page.evaluate(() => window.sent.at(-1).body.custom_instructions), canary);
  assert.equal(await field.count(), 0);
  await button('Reload saved drafts').click();
  await read();
  await button('Edit draft').click();
  await field.fill(canary + ' revised');
  await review();
  await mode('conflict');
  await button('Confirm revision').click();
  await status('Save conflict');
  assert.equal(await field.inputValue(), canary + ' revised');
  assert.ok(!await field.isEditable());
  assert.equal(await button('Confirm revision').count(), 0);
  await page.evaluate(() => { window.oldField = document.querySelector('.private-draft-body textarea'); });
  await button('Discard edits and reload').click();
  await read();
  assert.ok(await page.evaluate(() => !window.oldField.value && !window.oldField.isConnected));
  await button('Edit draft').click();
  await field.fill(original + 'more');
  await review();
  await mode('normal');
  await button('Confirm revision').click();
  await status('Saved.');
  const revision = await page.evaluate(() => window.sent.at(-1).body);
  assert.equal(revision.custom_instructions, original + 'more');
  assert.equal(revision.expected_revision, 1);
  assert.equal(revision.draft_id, contract.receipt.draft_id);
  await button('Reload saved drafts').click();
  await button('New draft').click();
  await field.fill(canary);
  await review();
  await mode('lost');
  await button('Confirm save').click();
  await status('Save outcome unknown');
  assert.equal(await field.count(), 0);
  assert.equal(await button('Confirm save').count(), 0);
  await page.keyboard.press('Escape');
  await closed();
  await mode('slow');
  await choose();
  await button('Open').click();
  await page.waitForFunction(() => !!window.releaseOpen);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await closed();
  assert.ok(await page.evaluate(() => window.sent.at(-1).signal.aborted));
  await page.evaluate(() => window.releaseOpen());
  assert.equal(await field.count(), 0);
  await mode('normal');
  await choose();
  await read();
  await page.evaluate(() => {
    window.oldField = document.querySelector('.private-draft-body textarea');
    window.api.user.roles[0].permissions = [];
  });
  await closed();
  assert.ok(await page.evaluate(() => !window.oldField.value && !window.oldField.isConnected));
  await page.evaluate(() => { window.api.user.roles[0].permissions = ['*']; });
  console.log('PASS explicit draft reads, availability, confirmation, conflict, lost receipt, abort and 360px keyboard');
};
