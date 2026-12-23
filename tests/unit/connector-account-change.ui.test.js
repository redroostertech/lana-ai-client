'use strict';

/**
 * The account switching screens (js/shared/connector-account-change.js) in a
 * page, with the server's answers mocked (the endpoints are the Mac Studio's
 * contract and not deployed yet).
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const opened = [];
afterEach(() => { opened.splice(0).forEach((w) => w.close()); });
const settle = async (w) => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => w.setTimeout(resolve, 0)); };

function page(answers) {
  const dom = new JSDOM('<!doctype html><html><body><div id="archives"></div></body></html>', {
    url: 'http://localhost/integrations/connector-viewer.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
  });
  const w = dom.window;
  opened.push(w);
  const calls = [];
  w.eval('window.api = {};');
  w.api.user = { timezone: 'America/New_York' };
  const answer = (method) => (url, body) => {
    calls.push([method, url, body]);
    const found = answers[method + ' ' + url.split('?')[0]];
    const result = typeof found === 'function' ? found(url, body, calls) : found;
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  };
  w.api.get = answer('GET');
  w.api.post = answer('POST');
  ['js/time-utils.js', 'js/lex/lex.core.js', 'js/lex/lex.utils.js', 'js/lex/lex.forms.js', 'js/lex/components/foundation/lex-btn.js',
    'js/lex/components/foundation/lex-modal.js', 'js/lex/components/form/lex-radio.js', 'js/lex/components/form/lex-select.js',
    'js/shared/connector-account-change.model.js', 'js/services/connector-account-change-api.service.js', 'js/shared/connector-account-change.js']
    .forEach((rel) => w.eval(read(rel)));
  return { w, calls, doc: w.document };
}

const BASE = '/api/v1/integrations/connectors/src-1';
const modal = (doc) => doc.querySelector('lex-modal.acc-modal');
const click = (doc, selector) => { const node = modal(doc).querySelector(selector); expect(node).not.toBeNull(); node.click(); };
function refusal(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}
const PENDING = {
  integrationSourceId: 'src-1', id: 'chg-1', currentLabel: 'old@firm.test', newLabel: 'new@firm.test',
  currentKnown: true, expiresAt: '2099-01-01T00:00:00Z', choices: ['cancel', 'archive', 'replace'], unavailableReason: ''
};

describe('the choice after a different account signs in', () => {
  test('names both accounts and shows only the server\'s choices; archive is sent and the page is told', async () => {
    const { w, calls, doc } = page({ ['POST ' + BASE + '/account-change/decision']: { data: { decision: 'archive', archive_id: 'a1', records: 120, archived: 120, copies_removed: 0, copies_kept: 0 } } });
    const done = [];
    w.LanaAccountChange.openDecision({ api: w.api, sourceId: 'src-1', pending: PENDING, onDone: (r) => done.push(r) });
    const m = modal(doc);
    expect(m.heading).toBe('A different account signed in');
    expect(m.textContent).toContain('This connection syncs old@firm.test. You just signed in as new@firm.test.');
    expect([...m.querySelectorAll('[data-acc-decision]')].map((b) => b.getAttribute('data-acc-decision'))).toEqual(['archive', 'replace', 'cancel']);
    expect(m.querySelector('[data-acc-decision="same_account"]')).toBeNull();
    click(doc, '[data-acc-decision="archive"]');
    await settle(w);
    expect(calls).toEqual([['POST', BASE + '/account-change/decision', { account_change_id: 'chg-1', decision: 'archive' }]]);
    expect(done).toEqual([{ decision: 'archive', message: "120 of the old account's records moved to an archive. A full sync of the new account has started." }]);
  });

  test('delete asks again before anything is sent, then sends confirm_delete; Back sends nothing', async () => {
    const { w, calls, doc } = page({ ['POST ' + BASE + '/account-change/decision']: { data: {} } });
    w.LanaAccountChange.openDecision({ api: w.api, sourceId: 'src-1', pending: PENDING });
    click(doc, '[data-acc-decision="replace"]');
    expect(calls).toEqual([]);
    expect(modal(doc).heading).toBe("Delete the old account's records?");
    click(doc, '[data-acc-back]');
    expect(modal(doc).querySelector('[data-acc-decision="replace"]')).not.toBeNull();
    click(doc, '[data-acc-decision="replace"]');
    click(doc, '[data-acc-confirm]');
    await settle(w);
    expect(calls).toEqual([['POST', BASE + '/account-change/decision', { account_change_id: 'chg-1', decision: 'replace', confirm_delete: true }]]);
  });

  test('a 403 says who may do it, and nothing is read again', async () => {
    const denied = refusal(403, 'Forbidden');
    const { w, calls, doc } = page({ ['POST ' + BASE + '/account-change/decision']: denied });
    w.LanaAccountChange.openDecision({ api: w.api, sourceId: 'src-1', pending: PENDING });
    click(doc, '[data-acc-decision="archive"]');
    await settle(w);
    expect(calls).toHaveLength(1);
    expect(modal(doc).querySelector('.acc-notice').textContent).toBe('Only the person who connected it, or a connector admin for a firm connection, can do this.');
  });

  test('after any sign-in: a pending change opens the choice; none opens nothing and says nothing', async () => {
    const pending = page({ ['GET ' + BASE + '/account-change']: { data: { id: 'chg-5', current_account_label: 'old@firm.test', new_account_label: 'new@firm.test',
      current_account_known: true, choices: ['cancel', 'archive', 'replace'] } } });
    const shown = await pending.w.LanaAccountChange.checkAfterSignIn({ api: pending.w.api, sourceId: 'src-1' });
    expect(shown).not.toBeNull();
    expect(modal(pending.doc).textContent).toContain('This connection syncs old@firm.test.');

    const none = page({ ['GET ' + BASE + '/account-change']: { data: null } });
    const done = [];
    expect(await none.w.LanaAccountChange.checkAfterSignIn({ api: none.w.api, sourceId: 'src-1', onDone: (r) => done.push(r) })).toBeNull();
    expect(modal(none.doc)).toBeNull();
    expect(done).toEqual([]);

    const broken = page({ ['GET ' + BASE + '/account-change']: refusal(500, 'boom') });
    expect(await broken.w.LanaAccountChange.checkAfterSignIn({ api: broken.w.api, sourceId: 'src-1' })).toBeNull();
  });

  test('from a 409 sign-in: the server\'s current choices are used; if they cannot be read, the 409\'s own', async () => {
    const live = page({ ['GET ' + BASE + '/account-change']: { data: { id: 'chg-1', current_account_known: true, current_account_label: 'old@firm.test',
      choices: ['cancel'], unavailable_reason: 'This connection brought in matters or files.' } } });
    await live.w.LanaAccountChange.openFromConflict({ api: live.w.api, sourceId: 'src-1', pending: PENDING });
    expect([...modal(live.doc).querySelectorAll('[data-acc-decision]')].map((b) => b.getAttribute('data-acc-decision'))).toEqual(['cancel']);

    const offline = page({ ['GET ' + BASE + '/account-change']: refusal(500, 'boom') });
    await offline.w.LanaAccountChange.openFromConflict({ api: offline.w.api, sourceId: 'src-1', pending: PENDING });
    expect([...modal(offline.doc).querySelectorAll('[data-acc-decision]')].map((b) => b.getAttribute('data-acc-decision'))).toEqual(['archive', 'replace', 'cancel']);
  });

  test('a 409 on the decision shows the server\'s words and reads the change again', async () => {
    const { w, calls, doc } = page({
      ['POST ' + BASE + '/account-change/decision']: refusal(409, 'A sync is running. Try again when it finishes.'),
      ['GET ' + BASE + '/account-change']: { data: { id: 'chg-1', current_account_label: 'old@firm.test', new_account_label: 'new@firm.test',
        current_account_known: true, expires_at: '2099-01-01T00:00:00Z', choices: ['cancel'], unavailable_reason: 'This connection brought in matters or files.' } }
    });
    w.LanaAccountChange.openDecision({ api: w.api, sourceId: 'src-1', pending: PENDING });
    click(doc, '[data-acc-decision="archive"]');
    await settle(w);
    expect(calls.map((c) => c[0] + ' ' + c[1])).toEqual(['POST ' + BASE + '/account-change/decision', 'GET ' + BASE + '/account-change']);
    const m = modal(doc);
    expect(m.querySelector('.acc-notice').textContent).toBe('A sync is running. Try again when it finishes.');
    expect(m.querySelector('.acc-unavailable').textContent).toBe('This connection brought in matters or files.');
    expect([...m.querySelectorAll('[data-acc-decision]')].map((b) => b.getAttribute('data-acc-decision'))).toEqual(['cancel']);
  });

  test('Choose what to do reads the pending change from the server; nothing pending says so', async () => {
    const pending = page({ ['GET ' + BASE + '/account-change']: { data: { id: 'chg-9', current_account_known: false, new_account_label: 'new@firm.test',
      choices: ['cancel', 'same_account', 'archive', 'replace'] } } });
    await pending.w.LanaAccountChange.openPending({ api: pending.w.api, sourceId: 'src-1' });
    expect(modal(pending.doc).textContent).toContain("LANA doesn't know which account this connection used before.");
    expect(modal(pending.doc).querySelector('[data-acc-decision="same_account"]').textContent).toBe("It's the same account");

    const none = page({ ['GET ' + BASE + '/account-change']: { data: null } });
    const done = [];
    const result = await none.w.LanaAccountChange.openPending({ api: none.w.api, sourceId: 'src-1', onDone: (r) => done.push(r) });
    expect(result).toBeNull();
    expect(modal(none.doc)).toBeNull();
    expect(done[0].decision).toBe('none');
  });
});

describe('Disconnect', () => {
  const choose = (w, doc, value) => {
    modal(doc).querySelector('.acc-records').dispatchEvent(new w.CustomEvent('lex-change', { detail: { value }, bubbles: true }));
  };

  test('the three record choices; keep disconnects at once', async () => {
    const { w, calls, doc } = page({ ['POST ' + BASE + '/disconnect']: { data: { archive_id: null, records: 30, archived: 0, copies_removed: 0, copies_kept: Array(30).fill({ table: 't', id: 'x' }) } } });
    const done = [];
    w.LanaAccountChange.openDisconnect({ api: w.api, sourceId: 'src-1', name: 'Google Drive', onDone: (r) => done.push(r) });
    expect(modal(doc).heading).toBe('Disconnect Google Drive');
    const radio = modal(doc).querySelector('.acc-records');
    expect(radio.options.map((o) => o.label)).toEqual(['Keep its records', 'Move its records to an archive', 'Delete its records']);
    click(doc, '[data-acc-disconnect]');
    await settle(w);
    expect(calls).toEqual([['POST', BASE + '/disconnect', { records: 'keep' }]]);
    expect(done).toEqual([{ records: 'keep', message: 'Disconnected. Its 30 records stay where they are.' }]);
  });

  test('delete asks twice before it is sent', async () => {
    const { w, calls, doc } = page({ ['POST ' + BASE + '/disconnect']: { data: {} } });
    w.LanaAccountChange.openDisconnect({ api: w.api, sourceId: 'src-1', name: 'Google Drive' });
    choose(w, doc, 'delete');
    click(doc, '[data-acc-disconnect]');
    expect(modal(doc).heading).toBe('Delete its records?');
    click(doc, '[data-acc-confirm]');
    expect(modal(doc).heading).toBe('Are you sure?');
    expect(calls).toEqual([]);
    click(doc, '[data-acc-confirm]');
    await settle(w);
    expect(calls).toEqual([['POST', BASE + '/disconnect', { records: 'delete', confirm_delete: true }]]);
  });

  test('a refused delete shows the server\'s words and still allows keeping the records', async () => {
    let refuse = true;
    const { w, calls, doc } = page({ ['POST ' + BASE + '/disconnect']: () => (refuse ? refusal(409, 'This connection brought in matters or files, so its records stay.') : { data: {} }) });
    w.LanaAccountChange.openDisconnect({ api: w.api, sourceId: 'src-1', name: 'Google Drive' });
    choose(w, doc, 'archive');
    click(doc, '[data-acc-disconnect]');
    await settle(w);
    expect(modal(doc).querySelector('.acc-notice').textContent).toBe('This connection brought in matters or files, so its records stay.');
    refuse = false;
    click(doc, '[data-acc-keep]');
    await settle(w);
    expect(calls.map((c) => c[2])).toEqual([{ records: 'archive' }, { records: 'keep' }]);
  });
});

describe('Archives', () => {
  const ARCHIVE = { id: 'a1', account_label: 'old@firm.test', reason: 'archive', archived_at: '2026-12-01T15:00:00Z',
    records_by_type: { contact: 150, matter: 2 } };

  test('lists the archives; a type is always chosen (the first by default) and pages follow its count', async () => {
    const records = (url) => {
      const q = new URL('http://x' + url).searchParams;
      return { data: { account_label: 'old@firm.test', page: Number(q.get('page')), limit: 100,
        records: [{ external_id: q.get('entity_type') + '-' + q.get('page'), data: {} }] } };
    };
    const { w, calls, doc } = page({ ['GET ' + BASE + '/archives']: { data: [ARCHIVE] }, ['GET ' + BASE + '/archives/a1/records']: records });
    const box = doc.getElementById('archives');
    await w.LanaAccountChange.renderArchives(box, { api: w.api, sourceId: 'src-1' });
    expect(box.querySelector('.acc-archive-title').textContent).toBe('old@firm.test');
    expect(box.querySelector('.acc-archive-meta').textContent).toBe('Switched accounts, archived · Tue, Dec 1, 2026 · 152 records');
    box.querySelector('[data-acc-archive="a1"]').click();
    await settle(w);
    expect(calls.pop()[1]).toBe(BASE + '/archives/a1/records?entity_type=contact&page=1&limit=100');
    expect(box.querySelector('.acc-archive-type').options.map((o) => o.value)).toEqual(['contact', 'matter']);
    expect(box.querySelector('.acc-record-title').textContent).toBe('contact-1');
    expect(box.querySelector('.acc-page').textContent).toBe('Page 1 of 2');
    box.querySelector('[data-acc-page="next"]').click();
    await settle(w);
    expect(calls.pop()[1]).toBe(BASE + '/archives/a1/records?entity_type=contact&page=2&limit=100');
    expect(box.querySelector('[data-acc-page="next"]').hasAttribute('disabled')).toBe(true);
    box.querySelector('.acc-archive-type').dispatchEvent(new w.CustomEvent('lex-change', { detail: { value: 'matter' }, bubbles: true }));
    await settle(w);
    expect(calls.pop()[1]).toBe(BASE + '/archives/a1/records?entity_type=matter&page=1&limit=100');
    expect(box.querySelector('.acc-page').textContent).toBe('Page 1 of 1');
  });

  test('a 404 on the records says the archive is gone; a 403 says who may see it', async () => {
    const gone = page({ ['GET ' + BASE + '/archives']: { data: [ARCHIVE] }, ['GET ' + BASE + '/archives/a1/records']: refusal(404, 'Not found') });
    const box = gone.doc.getElementById('archives');
    await gone.w.LanaAccountChange.renderArchives(box, { api: gone.w.api, sourceId: 'src-1' });
    box.querySelector('[data-acc-archive="a1"]').click();
    await settle(gone.w);
    expect(box.querySelector('.acc-notice').textContent).toBe('This archive is no longer available.');

    const denied = page({ ['GET ' + BASE + '/archives']: refusal(403, 'Forbidden') });
    const box2 = denied.doc.getElementById('archives');
    await denied.w.LanaAccountChange.renderArchives(box2, { api: denied.w.api, sourceId: 'src-1' });
    expect(box2.textContent).toBe('Only the person who connected it, or a connector admin for a firm connection, can do this.');
  });

  test('no archives: says what would appear here', async () => {
    const { w, doc } = page({ ['GET ' + BASE + '/archives']: { data: [] } });
    const box = doc.getElementById('archives');
    await w.LanaAccountChange.renderArchives(box, { api: w.api, sourceId: 'src-1' });
    expect(box.textContent).toContain('No archives yet.');
  });
});

test('the screens bring their own stylesheet where a page has not linked it (the chat setup card)', () => {
  const dom = new JSDOM('<!doctype html><html><head><script src="http://localhost/app/js/shared/connector-account-change.js"></script></head><body></body></html>', {
    url: 'http://localhost/app/chat.html', runScripts: 'outside-only', virtualConsole: new VirtualConsole()
  });
  const w = dom.window;
  opened.push(w);
  ['js/time-utils.js', 'js/lex/lex.core.js', 'js/lex/lex.utils.js', 'js/lex/components/foundation/lex-btn.js', 'js/lex/components/foundation/lex-modal.js',
    'js/shared/connector-account-change.model.js', 'js/services/connector-account-change-api.service.js', 'js/shared/connector-account-change.js']
    .forEach((rel) => w.eval(read(rel)));
  w.eval('window.api = {};');
  w.LanaAccountChange.openDecision({ api: w.api, sourceId: 'src-1', pending: PENDING });
  const links = [...w.document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href'));
  expect(links).toEqual(['http://localhost/app/css/connector-account-change.css']);
  w.LanaAccountChange.openDecision({ api: w.api, sourceId: 'src-1', pending: PENDING });
  expect(w.document.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
});
