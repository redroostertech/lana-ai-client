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
    get: jest.fn(() => Promise.resolve({ templates: [
      { kind: 'fill', id: 't-1', display_filename: 'Estate Plan Engagement.docx', matter_name: 'Templates', source_matter_id: 'MAT-1', content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      { kind: 'fill', id: 't-2', display_filename: 'Trust Engagement.docx', source_matter_id: 'MAT-2', content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
      { kind: 'fill', id: 't-3', display_filename: 'Fee Schedule.pdf', content_type: 'application/pdf' }], total: 3, counts_by_kind: { fill: 3 }, limit: 100, offset: 0 })),
    getVocabulary: jest.fn(() => Promise.reject(Object.assign(new Error('off'), { status: 422 }))),
    getMatterTypes: jest.fn(() => Promise.resolve(over.matterTypes || { configured: true, matter_types: [
      { key: 'will', label: 'Will', service_offering_key: 'estate_plan', connector_ids: ['actionstep'] },
      { key: 'revocable_trust', label: 'Revocable trust', service_offering_key: 'trust', connector_ids: [] },
      { key: 'trust_admin', label: 'Trust administration', service_offering_key: 'trust', connector_ids: [] },
      { key: 'consult', label: 'Consult', service_offering_key: null, connector_ids: [] }] })),
    getFieldMapVersions: jest.fn(() => Promise.resolve({ data: { versions: [{ version: 1 }, { version: 2 }] } })),
  }, over.api || {});
  const deps = {
    api, automation, isAdmin: over.isAdmin !== false,
    connectors: [{ id: 'leadly', name: 'Leadly' }, { id: 'actionstep', name: 'ActionStep' }],
    saveConfig: over.saveConfig || jest.fn(() => Promise.resolve({})),
    operations: over.operations || {
      list: jest.fn(() => Promise.resolve({ data: { steps: [{ action_id: 'draft-letter', action_type: 'document.draftFromTemplate',
        operations: [{ key: 'preview', label: 'Preview', can_run: true }, { key: 'backfill', label: 'Draft for past wins', can_run: true, params: [{ key: 'limit' }, { key: 'since' }] }] }] } })),
      start: jest.fn(() => Promise.resolve({ data: { enqueued_at: '2026-11-27T10:00:00.000Z' } })),
      result: over.result || jest.fn()
        .mockResolvedValueOnce({ data: { status: 'running' } })
        .mockImplementation((stepId, op) => Promise.resolve({ data: op === 'backfill'
          ? { status: 'done', execution_id: 'x-2', summary: { title: 'Drafted 2 letters', lines: ['4 more past wins are waiting.'] }, result: { mode: 'backfill', drafted: [{}, {}], existing: [], skipped: [], failed: [], more_remaining: 4 } }
          : { status: 'done', execution_id: 'x-1', summary: { title: 'Preview ready', lines: ['Acting as Jordan Reese'] }, result: { mode: 'preview', won_deals_with_matter: 12, already_drafted: 3, would_draft: 9 } } })),
    },
    wait: jest.fn(() => Promise.resolve()),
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
  // Service offerings: the distinct service_offering_key of the matter types, never the vocabulary.
  expect(JSON.parse(host.querySelector('[data-lsp="services"]').getAttribute('options'))).toEqual([{ value: 'estate_plan', label: 'Estate plan' }, { value: 'trust', label: 'Trust' }]);
  expect(JSON.parse(host.querySelector('[data-lsp="matter-types"]').getAttribute('options')).map((o) => o.value)).toEqual(['will', 'revocable_trust', 'trust_admin', 'consult']);
  expect(host.querySelector('[data-lsp="matter-types-input"]')).toBeNull();
  const none = await mount({ isAdmin: false });
  expect(none.host.innerHTML).toBe('');
});

test('saving writes the step config', async () => {
  const { w, host, deps } = await mount();
  const services = host.querySelector('[data-lsp="services"]');
  services.value = ['estate_plan', 'trust'];
  services.dispatchEvent(new w.CustomEvent('lex-change', { bubbles: true, detail: { value: ['estate_plan', 'trust'] } }));
  const types = host.querySelector('[data-lsp="matter-types"]');
  types.dispatchEvent(new w.CustomEvent('lex-change', { bubbles: true, detail: { value: ['will', 'trust_admin'] } }));
  host.querySelector('[data-lsp-save]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(deps.saveConfig).toHaveBeenCalledWith(0, { template_document_id: 't-1', field_map_version: 'latest',
    conditions: { service_offering_keys: ['estate_plan', 'trust'], matter_type_keys: ['will', 'trust_admin'], connector_ids: [] } });
  expect(text(host)).toContain('Saved.');
});

test('Preview runs the step operation, waits for its result, and shows its summary and the counts in words', async () => {
  const { w, host, deps } = await mount();
  host.querySelector('[data-lsp-preview]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(deps.operations.start).toHaveBeenCalledWith('draft-letter', 'preview', {});
  expect(deps.operations.result).toHaveBeenCalledWith('draft-letter', 'preview', '2026-11-27T10:00:00.000Z');
  expect(deps.operations.result.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(deps.wait).toHaveBeenCalledWith(2000);
  expect(text(host)).toContain('Preview ready');
  expect(text(host)).toContain('Acting as Jordan Reese');
  expect(text(host)).toContain('12 won deals have a matter, 3 already have a letter, 9 would get a draft.');
});

test('still running after 2 minutes: says the result will show under Runs', async () => {
  const { w, host, deps } = await mount({ result: jest.fn(() => Promise.resolve({ data: { status: 'running' } })) });
  host.querySelector('[data-lsp-preview]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  for (let i = 0; i < 20; i += 1) await settle();
  expect(deps.operations.result.mock.calls.length).toBe(60);
  expect(text(host)).toContain('Still running. The result will show under Runs.');
});

test('a failed run shows its summary', async () => {
  const { w, host } = await mount({ result: jest.fn(() => Promise.resolve({ data: { status: 'failed', summary: { title: 'Preview failed', lines: ['The template has no field map yet.'] } } })) });
  host.querySelector('[data-lsp-preview]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(text(host)).toContain('Preview failed');
  expect(text(host)).toContain('The template has no field map yet.');
});

test('an operation the person may not run is not offered', async () => {
  const { host } = await mount({ operations: {
    list: jest.fn(() => Promise.resolve({ data: { steps: [{ action_id: 'draft-letter', action_type: 'document.draftFromTemplate', operations: [{ key: 'preview', can_run: true }, { key: 'backfill', can_run: false }] }] } })),
    start: jest.fn(), result: jest.fn() } });
  expect(host.querySelector('[data-lsp-preview]')).not.toBeNull();
  expect(host.querySelector('[data-lsp-backfill]')).toBeNull();
});

test('"Draft for past wins" asks first, sends the limit and date, and says how many are left', async () => {
  const { w, host, deps } = await mount();
  host.querySelector('[data-lsp="limit"]').value = '25';
  host.querySelector('[data-lsp="since"]').value = '2026-01-01';
  host.querySelector('[data-lsp-backfill]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(w.Lex.Modal.confirmAsync).toHaveBeenCalled();
  // Limit and since live in the step config: saved first, then the operation runs with no body.
  expect(deps.saveConfig).toHaveBeenCalledWith(0, expect.objectContaining({ template_document_id: 't-1', backfill_limit: 25, backfill_since: '2026-01-01' }));
  expect(deps.saveConfig.mock.invocationCallOrder[0]).toBeLessThan(deps.operations.start.mock.invocationCallOrder[0]);
  expect(deps.operations.start).toHaveBeenCalledWith('draft-letter', 'backfill');
  expect(deps.operations.start.mock.calls[0].length).toBe(2);
  expect(text(host)).toContain('Drafted 2 letters. 4 more past wins are waiting; run it again to draft them.');
});

test('declining the confirm drafts nothing', async () => {
  const { w, host, deps } = await mount();
  w.Lex.Modal.confirmAsync.mockResolvedValueOnce(false);
  host.querySelector('[data-lsp-backfill]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(deps.operations.start).not.toHaveBeenCalled();
});

test('a failed Preview stays on the panel and says what went wrong in plain words', async () => {
  const off = Object.assign(new Error('Preview failed'), { status: 500, code: 'INTERNAL', data: { error: { code: 'INTERNAL', message: 'Preview failed.' } } });
  const { w, host } = await mount({ operations: { list: jest.fn(() => Promise.resolve({ data: { steps: [{ action_id: 'draft-letter', action_type: 'document.draftFromTemplate', operations: [{ key: 'preview', can_run: true }] }] } })), start: jest.fn(() => Promise.reject(off)), result: jest.fn() } });
  host.querySelector('[data-lsp-preview]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(host.innerHTML).not.toBe('');
  expect(host.textContent).toContain('Preview failed.');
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

test('no matter types set up yet: says so, and keys can still be typed in', async () => {
  const { host, deps } = await mount({ matterTypes: { configured: false, matter_types: [] } });
  expect(text(host)).toContain('No matter types are set up yet');
  expect(host.querySelector('[data-lsp="matter-types-input"]')).not.toBeNull();
  expect(text(host.querySelector('[data-lsp-chips="matterTypes"]'))).toContain('will');
  expect(deps.api.getVocabulary).not.toHaveBeenCalled();
});

test('api.getMatterTypes reads the matter intake list', () => {
  expect(read('js/api.js')).toContain("return this.get('/api/v1/matter-intake/matter-types', options || {});");
});

test('the automation detail runs the step operations, never /execute, for the letter panel', () => {
  const detail = read('automation/js/views/library-detail.js');
  const panelBlock = detail.slice(detail.indexOf('function mountLetterPanel'), detail.indexOf('function letterRunLines'));
  expect(panelBlock).toContain('/steps/${encodeURIComponent(stepId)}/operations/${encodeURIComponent(op)}');
  expect(panelBlock).toContain('/result?enqueued_at=');
  expect(panelBlock).not.toContain('/execute');
});

test('the template picker offers Word templates only (fill rows), and keeps each one\'s matter for the scan', async () => {
  const { host, deps } = await mount();
  expect(deps.api.get).toHaveBeenCalledWith('/api/v1/document-studio/templates?kind=fill');
  const options = JSON.parse(host.querySelector('[data-lsp="template"]').getAttribute('options'));
  expect(options.map((o) => o.value)).toEqual(['t-1', 't-2']);
  expect(options[0]).toMatchObject({ value: 't-1', sourceMatterId: 'MAT-1' });
});

test('unchanged limit and since are not saved again before drafting', async () => {
  const { w, host, deps } = await mount();
  host.querySelector('[data-lsp-backfill]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle();
  expect(deps.saveConfig).not.toHaveBeenCalled();
  expect(deps.operations.start).toHaveBeenCalledWith('draft-letter', 'backfill');
});

test('the backfill operation is posted with no body', () => {
  const detail = read('automation/js/views/library-detail.js');
  const block = detail.slice(detail.indexOf('function mountLetterPanel'), detail.indexOf('function letterRunLines'));
  expect(block).toContain('...(body === undefined ? {} : { body: JSON.stringify(body) })');
});
