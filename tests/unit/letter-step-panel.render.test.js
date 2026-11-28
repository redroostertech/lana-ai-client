'use strict';

/**
 * The admin settings panel for an automation's document.draftFromTemplate
 * step: template, field map version, conditions, Preview in words, and
 * "Draft for past wins" behind a confirm. Plus Duplicate in the automations
 * app and letter run results in words. Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); };
const text = (node) => node.textContent.split(/\s+/).join(' ').trim();

const automation = {
  automation_id: 'a-1', automation_name: 'Draft letter on win', automation_type: 'automation', category: 'Intake', automation_description: '',
  automation_config: { trigger: { event_type: 'matter_intake.record_resolved' }, actions: [{ action_id: 'draft', action_type: 'document.draftFromTemplate',
    config: { template_document_id: 't-1', field_map_version: 'latest', conditions: { service_offering_keys: ['estate_plan'], matter_type_keys: ['will'], connector_ids: [] } } }] },
};

async function mount(over = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="panel"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.Lex = { Modal: { confirmAsync: jest.fn(() => Promise.resolve(true)) } };
  w.eval(read('js/shared/engagement-letters.js'));
  w.eval(read('js/shared/letter-step-panel.js'));
  const api = Object.assign({
    get: jest.fn(() => Promise.resolve({ templates: [{ kind: 'fill', id: 't-1', display_filename: 'Estate Plan Engagement.docx', matter_name: 'Templates' }, { kind: 'fill', id: 't-2', display_filename: 'Trust Engagement.docx' }] })),
    getVocabulary: jest.fn((v) => (v === 'matter_service' ? Promise.resolve({ data: [{ key: 'estate_plan', label: 'Estate plan' }, { key: 'trust', label: 'Trust' }] }) : Promise.reject(Object.assign(new Error('nope'), { status: 404 })))),
    getFieldMapVersions: jest.fn(() => Promise.resolve({ data: { versions: [{ version: 1 }, { version: 2 }] } })),
  }, over.api || {});
  const deps = {
    api, automation, isAdmin: over.isAdmin !== false,
    connectors: [{ id: 'leadly', name: 'Leadly' }, { id: 'actionstep', name: 'ActionStep' }],
    saveConfig: over.saveConfig || jest.fn(() => Promise.resolve({})),
    execute: over.execute || jest.fn((body) => Promise.resolve(body && body.trigger_data
      ? { data: { result: { mode: 'backfill', drafted: [{}, {}], more_remaining: 4 } } }
      : { data: { result: { mode: 'preview', won_deals_with_matter: 12, already_drafted: 3, would_draft: 9 } } })),
  };
  const host = w.document.getElementById('panel');
  await w.LanaLetterStepPanel.mount(host, deps);
  await settle();
  return { w, host, deps };
}

test('admins see the step settings filled from its config; others see nothing', async () => {
  const { host } = await mount();
  expect(host.querySelector('[data-lsp="template"]').getAttribute('value')).toBe('t-1');
  expect(JSON.parse(host.querySelector('[data-lsp="template"]').getAttribute('options')).map((o) => o.label)).toEqual(['Estate Plan Engagement.docx (Templates)', 'Trust Engagement.docx']);
  expect(JSON.parse(host.querySelector('[data-lsp="version"]').getAttribute('options'))).toEqual([{ value: 'latest', label: 'Latest' }, { value: '2', label: 'Version 2' }, { value: '1', label: 'Version 1' }]);
  expect(JSON.parse(host.querySelector('[data-lsp="services"]').getAttribute('options')).map((o) => o.value)).toEqual(['estate_plan', 'trust']);
  // No matter type vocabulary: free entry with chips.
  expect(host.querySelector('[data-lsp="matter-types-input"]')).not.toBeNull();
  expect(text(host.querySelector('[data-lsp-chips="matterTypes"]'))).toContain('will');
  const none = await mount({ isAdmin: false });
  expect(none.host.innerHTML).toBe('');
});

test('saving writes the step config', async () => {
  const { w, host, deps } = await mount();
  const services = host.querySelector('[data-lsp="services"]');
  services.value = ['estate_plan', 'trust'];
  services.dispatchEvent(new w.CustomEvent('lex-change', { bubbles: true, detail: { value: ['estate_plan', 'trust'] } }));
  const input = host.querySelector('[data-lsp="matter-types-input"]');
  input.value = 'trust_admin';
  host.querySelector('[data-lsp-add="matterTypes"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  host.querySelector('[data-lsp-save]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(deps.saveConfig).toHaveBeenCalledWith(0, { template_document_id: 't-1', field_map_version: 'latest',
    conditions: { service_offering_keys: ['estate_plan', 'trust'], matter_type_keys: ['will', 'trust_admin'], connector_ids: [] } });
  expect(text(host)).toContain('Saved.');
});

test('Preview shows the counts in words', async () => {
  const { w, host, deps } = await mount();
  host.querySelector('[data-lsp-preview]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(deps.execute).toHaveBeenCalledWith({});
  expect(text(host)).toContain('12 won deals have a matter, 3 already have a letter, 9 would get a draft.');
});

test('"Draft for past wins" asks first, sends the limit and date, and says how many are left', async () => {
  const { w, host, deps } = await mount();
  host.querySelector('[data-lsp="limit"]').value = '25';
  host.querySelector('[data-lsp="since"]').value = '2026-01-01';
  host.querySelector('[data-lsp-backfill]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(w.Lex.Modal.confirmAsync).toHaveBeenCalled();
  expect(deps.execute).toHaveBeenCalledWith({ trigger_data: { backfill: { confirm: true, limit: 25, since: '2026-01-01' } } });
  expect(text(host)).toContain('Drafted 2 letters. 4 more past wins are waiting; run it again to draft them.');
});

test('declining the confirm drafts nothing', async () => {
  const { w, host, deps } = await mount();
  w.Lex.Modal.confirmAsync.mockResolvedValueOnce(false);
  host.querySelector('[data-lsp-backfill]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(deps.execute).not.toHaveBeenCalled();
});

test('feature off: the panel says letters are not turned on', async () => {
  const off = Object.assign(new Error('off'), { status: 404, code: 'FEATURE_DISABLED', data: { error: { code: 'FEATURE_DISABLED' } } });
  const { w, host } = await mount({ execute: jest.fn(() => Promise.reject(off)) });
  host.querySelector('[data-lsp-preview]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(host.innerHTML).toBe('');
});

describe('the automations app', () => {
  const detail = read('automation/js/views/library-detail.js');
  const list = read('automation/js/views/library.js');
  test('Duplicate uses the server copy, named "<name> (copy)", and says the copy is off and private', () => {
    expect(detail).toContain('/duplicate');
    expect(detail).toContain('LanaEngagementLetters.copyName(');
    expect(detail).toContain('The copy is off and private.');
    expect(list).toContain('data-lib-duplicate');
  });
  test('a letter step gets an admin-only "Letter drafting" tab and its run results in words', () => {
    expect(detail).toContain("'Letter drafting'");
    expect(detail).toContain('window.LanaLetterStepPanel.mount(');
    expect(detail).toContain('L.eventRunText(result)');
    const html = read('automation/index.html');
    expect(html).toContain('../js/shared/engagement-letters.js');
    expect(html).toContain('../js/shared/letter-step-panel.js');
    expect(html).toContain('../js/lex/lex.auth.js');
  });
});
