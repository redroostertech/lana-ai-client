'use strict';

/**
 * Settings > Mappings (real markup from settings-v2.html, real page script,
 * fixtures for the planned API): rows unmapped first with source, records,
 * a picker and the Suggested tag; Accept all suggestions only fills the
 * pickers; Save sends one PUT with the changed rows and says how many records
 * update; Clear deletes; read-only for non-admins; hidden when the API 404s.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const fixture = require(path.join(__dirname, '../fixtures/mappings/mappings-sample.json'));

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));

async function boot({ admin = true, summary = Promise.resolve({ data: fixture.summary }), hash = '', extraApi = {}, confirm = true } = {}) {
  const html = read('settings-v2.html');
  const adminOnly = html.slice(html.indexOf('<p id="sv2-mappings-admin-only"'), html.indexOf('</p>', html.indexOf('<p id="sv2-mappings-admin-only"')) + 4);
  const nav = html.slice(html.indexOf('<!-- Mappings: shown by'), html.indexOf('<button type="button" class="sv2-nav-item" role="tab" id="sv2-tab-usage"'));
  const panel = html.slice(html.indexOf('<div class="sv2-panel sv2-hidden" id="sv2-panel-mappings"'), html.indexOf('<!-- /sv2-panel-mappings -->'));
  const dom = new JSDOM('<!doctype html><body><div id="lanaSetupBanner" hidden></div>' + adminOnly + nav + panel + '</div></body>', { runScripts: 'outside-only', url: 'https://lana.test/settings-v2.html' + hash });
  const w = dom.window;
  const api = {
    getMappingSummary: jest.fn(() => summary),
    getVocabulary: jest.fn((v) => Promise.resolve({ data: fixture.vocabularies[v] })),
    getMappings: jest.fn((v) => Promise.resolve({ data: fixture.mappings[v] })),
    saveMappings: jest.fn(() => Promise.resolve({ data: { saved: 1, records_to_update: 212 } })),
    deleteMapping: jest.fn(() => Promise.resolve({})),
    ...extraApi,
  };
  w.api = api;
  w.Lex = { Auth: { isAdmin: () => admin }, Utils: { timeAgo: () => '4 days ago' }, Nav: { go: jest.fn() },
    Modal: { confirmAsync: jest.fn(() => Promise.resolve(confirm)) } };
  w.eval(read('js/settings-mappings.model.js'));
  w.eval(read('js/shared/setup-banner.js'));
  w.eval(read('js/pages/settings-mappings.js'));
  for (let i = 0; i < 6; i += 1) await tick();
  return { w, api, doc: w.document };
}

const rowsOf = (doc) => Array.from(doc.querySelectorAll('.sv2-map-row'));

test('the section shows when the API answers; rows unmapped first, with source, count, picker and Suggested', async () => {
  const { doc } = await boot();
  expect(doc.getElementById('sv2-tab-mappings').classList.contains('sv2-hidden')).toBe(false);
  const rows = rowsOf(doc);
  expect(rows.map((r) => r.querySelector('.sv2-map-value').textContent)).toEqual(['EP - Will', 'Probate Admin', 'Consult only', 'Trust Package', 'Guardianship']);
  expect(rows[0].querySelector('.sv2-map-from').textContent).toBe('from ActionStep Matter type');
  expect(rows[0].querySelector('.sv2-map-count').textContent).toBe('212 matters');
  const select = rows[0].querySelector('[data-mapping-key]');
  expect(select.value).toBe('will_based_plan');
  expect(select.options.find((o) => o.value === 'will_based_plan')).toMatchObject({ group: 'Estate Planning' });
  expect(rows[0].querySelector('.sv2-map-suggested').textContent).toBe('Suggested');
  expect(rows[3].querySelector('.sv2-map-set').textContent).toBe('Set by Avery Admin 4 days ago');
  expect(doc.getElementById('lanaSetupBanner').hidden).toBe(false);
});

test('a suggestion shown is not a save; Accept all suggestions fills the pickers; Save sends one PUT and says how many records update', async () => {
  const { w, doc, api } = await boot();
  expect(doc.getElementById('sv2-mappings-save').disabled).toBe(true);
  doc.getElementById('sv2-mappings-accept').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  expect(doc.getElementById('sv2-mappings-save').disabled).toBe(false);
  expect(api.saveMappings).not.toHaveBeenCalled();
  doc.getElementById('sv2-mappings-save').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  for (let i = 0; i < 6; i += 1) await tick();
  expect(api.saveMappings).toHaveBeenCalledWith('matter_service', [
    { connector: 'actionstep', source_value: 'EP - Will', canonical_key: 'will_based_plan' },
    { connector: 'actionstep', source_value: 'Probate Admin', canonical_key: 'probate' },
  ]);
  expect(doc.getElementById('sv2-mappings-message').textContent).toBe('Saved. Updating 212 records in the background.');
});

test('a pick in one row, then Save, sends only that row; Clear deletes a mapping', async () => {
  const { w, doc, api } = await boot();
  const select = rowsOf(doc)[2].querySelector('[data-mapping-key]');
  select.dispatchEvent(new w.CustomEvent('lex-change', { bubbles: true, detail: { value: 'not_a_case' } }));
  doc.getElementById('sv2-mappings-save').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  for (let i = 0; i < 6; i += 1) await tick();
  expect(api.saveMappings).toHaveBeenCalledWith('matter_service', [{ connector: 'actionstep', source_value: 'Consult only', canonical_key: 'not_a_case' }]);
  rowsOf(doc)[3].querySelector('[data-mapping-clear]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  for (let i = 0; i < 4; i += 1) await tick();
  expect(api.deleteMapping).toHaveBeenCalledWith('matter_service', 'm4');
});

test('people who are not admins or org admins see no entry and no banner, and nothing is asked for', async () => {
  const { doc, api } = await boot({ admin: false });
  expect(doc.getElementById('sv2-tab-mappings').classList.contains('sv2-hidden')).toBe(true);
  expect(doc.getElementById('sv2-panel-mappings').classList.contains('sv2-hidden')).toBe(true);
  expect(doc.getElementById('lanaSetupBanner').hidden).toBe(true);
  expect(doc.getElementById('sv2-mappings-admin-only').hidden).toBe(true);
  expect(api.getMappingSummary).not.toHaveBeenCalled();
  expect(api.getMappings).not.toHaveBeenCalled();
});

test('a direct link to Mappings for someone who is not an admin says calmly that only admins can manage them', async () => {
  const { doc, w } = await boot({ admin: false, hash: '#mappings' });
  const note = doc.getElementById('sv2-mappings-admin-only');
  expect(note.hidden).toBe(false);
  expect(note.textContent).toBe('Only admins can manage mappings.');
  expect(doc.getElementById('sv2-tab-mappings').classList.contains('sv2-hidden')).toBe(true);
  w.location.hash = '#profile';
  w.dispatchEvent(new w.HashChangeEvent('hashchange'));
  expect(note.hidden).toBe(true);
});

test('admins still see the section and can edit', async () => {
  const { doc } = await boot({ admin: true, hash: '#mappings' });
  expect(doc.getElementById('sv2-tab-mappings').classList.contains('sv2-hidden')).toBe(false);
  expect(doc.getElementById('sv2-mappings-admin-only').hidden).toBe(true);
  expect(doc.getElementById('sv2-mappings-accept').hidden).toBe(false);
});

test('the API is not there yet (404): the section and the banner stay hidden', async () => {
  const { doc, api } = await boot({ summary: Promise.reject(Object.assign(new Error('Not found'), { status: 404 })) });
  expect(doc.getElementById('sv2-tab-mappings').classList.contains('sv2-hidden')).toBe(true);
  expect(doc.getElementById('lanaSetupBanner').hidden).toBe(true);
  expect(api.getMappings).not.toHaveBeenCalled();
});

describe('the mappings API is deployed with its flag off', () => {
  const failing = (status, code) => Promise.reject(Object.assign(new Error('x'), { status, code, data: { error: { code } } }));
  test.each([[404, null], [422, 'NOT_CONFIGURED'], [422, 'VALIDATION_ERROR'], [500, 'INTERNAL']])('%s %s: nav item, section and banner hidden; one summary request', async (status, code) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { doc, api } = await boot({ summary: failing(status, code) });
    expect(doc.getElementById('sv2-tab-mappings').classList.contains('sv2-hidden')).toBe(true);
    expect(doc.getElementById('sv2-panel-mappings').classList.contains('sv2-hidden')).toBe(true);
    expect(doc.getElementById('lanaSetupBanner').hidden).toBe(true);
    expect(api.getMappings).not.toHaveBeenCalled();
    expect(api.getMappingSummary).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(code === 'NOT_CONFIGURED' || status === 404 ? 0 : 1);
    warn.mockRestore();
  });
});

describe('firm sorting lists', () => {
  const OWN = { name: 'firm_payment_method', label: 'Payment method', description: null, source_field: 'payment_method', firm: true,
    keys: [{ key: 'card', label: 'Card', parent: null }, { key: 'wire', label: 'Wire', parent: null }] };
  const listsApi = (over = {}) => ({
    getSortingLists: jest.fn(() => Promise.resolve({ data: [{ name: 'matter_service', label: 'Matter type', firm: false }, OWN] })),
    getSortableFields: jest.fn(() => Promise.resolve({ data: [{ field: 'payment_method', labels: ['Payment method'], sources: [{ connector: 'books', connector_label: 'Books', entity: 'payment' }] }] })),
    createSortingList: jest.fn(() => Promise.resolve({ data: { ...OWN, name: 'firm_vendor' } })),
    updateSortingList: jest.fn(() => Promise.resolve({ data: { ...OWN, mappings_removed: 2 } })),
    deleteSortingList: jest.fn(() => Promise.resolve({ data: { deleted: true } })),
    ...over,
  });
  const settle = async () => { for (let i = 0; i < 8; i += 1) await tick(); };
  const click = (w, node) => node.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const tabIds = (doc) => JSON.parse(doc.getElementById('sv2-mappings-tabs').getAttribute('tabs')).map((t) => t.id);

  test('a firm list is a tab after the standard ones; Edit list shows only on it; its rows say records', async () => {
    const { w, doc, api } = await boot({ extraApi: listsApi() });
    expect(tabIds(doc)).toEqual(['matter_service', 'meeting_type', 'firm_payment_method']);
    expect([doc.getElementById('sv2-mappings-new-list').hidden, doc.getElementById('sv2-mappings-edit-list').hidden]).toEqual([false, true]);
    doc.getElementById('sv2-mappings-tabs').dispatchEvent(new w.CustomEvent('tab-change', { detail: { tab: 'firm_payment_method' } }));
    await settle();
    expect(api.getMappings).toHaveBeenLastCalledWith('firm_payment_method', 'all');
    expect(doc.getElementById('sv2-mappings-edit-list').hidden).toBe(false);
    // No suggestions on this list (the fixture has none for it): no Accept all button.
    expect(doc.getElementById('sv2-mappings-accept').hidden).toBe(true);
  });

  test('New list: name, field and keys one per line become one POST; then its tab opens', async () => {
    const after = [{ name: 'matter_service', label: 'Matter type', firm: false }, OWN, { ...OWN, name: 'firm_vendor', label: 'Vendor' }];
    const lists = jest.fn().mockResolvedValueOnce({ data: [OWN] }).mockResolvedValue({ data: after });
    const { w, doc, api } = await boot({ extraApi: listsApi({ getSortingLists: lists }) });
    click(w, doc.getElementById('sv2-mappings-new-list'));
    await settle();
    expect(doc.getElementById('sv2-list-drawer').open).toBe(true);
    expect(doc.getElementById('sv2-list-field').options).toEqual([{ value: 'payment_method', label: 'Payment method', description: 'From Books' }]);
    doc.getElementById('sv2-list-drawer').dispatchEvent(new w.CustomEvent('lex-confirm'));
    await settle();
    expect(doc.getElementById('sv2-list-error').textContent).toBe('Give the list a name.');
    doc.getElementById('sv2-list-label').value = 'Vendor';
    doc.getElementById('sv2-list-field').value = 'payment_method';
    doc.getElementById('sv2-list-keys').value = 'Card\n\nCheck\ncard';
    doc.getElementById('sv2-list-drawer').dispatchEvent(new w.CustomEvent('lex-confirm'));
    await settle();
    expect(api.createSortingList).toHaveBeenCalledWith({ source_field: 'payment_method', label: 'Vendor', keys: [{ label: 'Card' }, { label: 'Check' }] });
    expect(doc.getElementById('sv2-list-drawer').open).toBe(false);
    expect(doc.getElementById('sv2-mappings-tabs').getAttribute('active')).toBe('firm_vendor');
  });

  test('Edit list: removing a key asks first; a no keeps everything; a yes sends the kept keys with their keys', async () => {
    for (const answer of [false, true]) {
      const { w, doc, api, } = await boot({ extraApi: listsApi(), confirm: answer });
      doc.getElementById('sv2-mappings-tabs').dispatchEvent(new w.CustomEvent('tab-change', { detail: { tab: 'firm_payment_method' } }));
      await settle();
      click(w, doc.getElementById('sv2-mappings-edit-list'));
      await settle();
      expect(doc.getElementById('sv2-list-keys').value).toBe('Card\nWire');
      expect(doc.getElementById('sv2-list-field').disabled).toBe(true);
      doc.getElementById('sv2-list-keys').value = 'Card\nCheck';
      doc.getElementById('sv2-list-drawer').dispatchEvent(new w.CustomEvent('lex-confirm'));
      await settle();
      expect(w.Lex.Modal.confirmAsync).toHaveBeenCalledWith('Remove 1 group?', 'Values sorted into Wire go back to Not mapped.', expect.objectContaining({ variant: 'danger' }));
      if (!answer) { expect(api.updateSortingList).not.toHaveBeenCalled(); continue; }
      expect(api.updateSortingList).toHaveBeenCalledWith('firm_payment_method', { label: 'Payment method', keys: [{ key: 'card', label: 'Card' }, { label: 'Check' }] });
      expect(doc.getElementById('sv2-mappings-message').textContent).toBe('List saved. 2 values went back to Not mapped because their groups were removed.');
    }
  });

  const openEdit = async (w, doc) => {
    doc.getElementById('sv2-mappings-tabs').dispatchEvent(new w.CustomEvent('tab-change', { detail: { tab: 'firm_payment_method' } }));
    await settle();
    click(w, doc.getElementById('sv2-mappings-edit-list'));
    await settle();
  };

  test('Delete list asks first: a no deletes nothing; a yes deletes and goes back to the first tab', async () => {
    for (const answer of [false, true]) {
      const { w, doc, api } = await boot({ extraApi: listsApi(), confirm: answer });
      await openEdit(w, doc);
      click(w, doc.getElementById('sv2-list-delete'));
      await settle();
      expect(w.Lex.Modal.confirmAsync).toHaveBeenCalledWith('Delete Payment method?', expect.any(String), expect.objectContaining({ variant: 'danger' }));
      if (!answer) { expect(api.deleteSortingList).not.toHaveBeenCalled(); continue; }
      expect(api.deleteSortingList).toHaveBeenCalledWith('firm_payment_method');
      expect(doc.getElementById('sv2-mappings-tabs').getAttribute('active')).toBe('matter_service');
    }
  });

  test('Save pressed twice sends one request', async () => {
    let finish;
    const create = jest.fn(() => new Promise((resolve) => { finish = resolve; }));
    const { w, doc } = await boot({ extraApi: listsApi({ createSortingList: create }) });
    click(w, doc.getElementById('sv2-mappings-new-list'));
    await settle();
    doc.getElementById('sv2-list-label').value = 'Vendor';
    doc.getElementById('sv2-list-field').value = 'payment_method';
    doc.getElementById('sv2-list-keys').value = 'Card';
    doc.getElementById('sv2-list-drawer').dispatchEvent(new w.CustomEvent('lex-confirm'));
    doc.getElementById('sv2-list-drawer').dispatchEvent(new w.CustomEvent('lex-confirm'));
    await settle();
    expect(create).toHaveBeenCalledTimes(1);
    finish({ data: { ...OWN, name: 'firm_vendor' } });
    await settle();
  });

  test('errors: the server\'s words for a refused request, try again for anything else, and a list deleted elsewhere closes', async () => {
    const fail = (status, message) => jest.fn(() => Promise.reject(Object.assign(new Error(message), { status })));
    for (const [status, message, shown] of [
      [400, 'A list with this name already exists. Pick a different name.', 'A list with this name already exists. Pick a different name.'],
      [403, 'You do not have permission to change sorting lists.', 'You do not have permission to change sorting lists.'],
      [500, 'boom', 'Could not save the list. Try again in a moment.'],
    ]) {
      const { w, doc } = await boot({ extraApi: listsApi({ updateSortingList: fail(status, message) }) });
      await openEdit(w, doc);
      doc.getElementById('sv2-list-drawer').dispatchEvent(new w.CustomEvent('lex-confirm'));
      await settle();
      expect([status, doc.getElementById('sv2-list-error').textContent]).toEqual([status, shown]);
    }
    const gone = await boot({ extraApi: listsApi({ deleteSortingList: fail(404, 'Sorting list firm_payment_method') }) });
    await openEdit(gone.w, gone.doc);
    click(gone.w, gone.doc.getElementById('sv2-list-delete'));
    await settle();
    expect([gone.doc.getElementById('sv2-list-drawer').open, gone.doc.getElementById('sv2-mappings-message').textContent])
      .toEqual([false, 'That list was already deleted.']);
  });

  test('a server without the list routes: the standard tabs and no New list; lists that fail to load: the standard tabs', async () => {
    const { doc } = await boot();
    expect(tabIds(doc)).toEqual(['matter_service', 'meeting_type']);
    expect(doc.getElementById('sv2-mappings-new-list').hidden).toBe(true);
    const failing = await boot({ extraApi: listsApi({ getSortingLists: jest.fn(() => Promise.reject(new Error('down'))) }) });
    expect(tabIds(failing.doc)).toEqual(['matter_service', 'meeting_type']);
  });
});

test('Settings loads every Lex component the Mappings section uses (the list drawer was once never defined)', () => {
  const html = read('settings-v2.html');
  const panel = html.slice(html.indexOf('<div class="sv2-panel sv2-hidden" id="sv2-panel-mappings"'), html.indexOf('<!-- /sv2-panel-mappings -->'));
  const used = [...new Set(panel.match(/<lex-[a-z-]+/g).map((tag) => tag.slice(1)))];
  const missing = used.filter((tag) => !fs.readdirSync(path.join(SRC, 'js/lex/components'), { recursive: true })
    .some((file) => path.basename(String(file)) === `${tag}.js` && html.includes(`js/lex/components/${String(file).split(path.sep).join('/')}`)));
  expect(used).toEqual(expect.arrayContaining(['lex-drawer', 'lex-textarea', 'lex-select']));
  expect(missing).toEqual([]);
});
