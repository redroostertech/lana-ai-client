'use strict';

/**
 * Medicaid stage set in LANA (js/shared/data-fixes.js): shown from the server's
 * stage_edit hint only (rows and matter.stage_edit), saved with
 * PUT /api/v1/matters/:id/stage { service, stage }, cleared with stage null.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const F = require(path.join(SRC, 'js/shared/data-fixes.js'));
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };

const STAGES = ['Gathering documents', 'Application in progress', 'Submitted', 'Approved', 'Denied'];
const hint = (over) => Object.assign({ record_id: 'rec-1', service: 'medicaid', editable: true, current_stage: null, allowed_values: STAGES, corrected: null }, over || {});

function boot(api) {
  const dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.api = api;
  w.eval(read('js/shared/data-fixes.js'));
  return w;
}

test('a row with an editable stage hint gets the picker, with or without fix permissions', () => {
  const html = F.controlsHtml({ matter_key: 'MATT-00012', stage_edit: hint({ current_stage: 'Submitted' }) }, null);
  expect(html).toContain('data-dfix-input="stage"');
  expect(html).toContain('data-dfix-matter="rec-1"');
  expect(html).toContain('<option value="Submitted" selected>');
  expect(html).toContain('<option value="">No stage</option>');
});

test('no hint or a locked hint: no picker on rows', () => {
  expect(F.controlsHtml({ matter_key: 'M-1' }, null)).toBe('');
  expect(F.controlsHtml({ matter_key: 'M-1', stage_edit: hint({ editable: false, reason: 'View only' }) }, null)).toBe('');
});

test('a locked stage on the matter page reads as text with its reason', () => {
  const html = F.matterStageHtml(hint({ editable: false, current_stage: 'Approved', reason: 'Comes from the Stage field' }), 'M-1');
  expect(html).not.toContain('<select');
  expect(html).toContain('Approved');
  expect(html).toContain('Comes from the Stage field');
});

test('who set it shows under the picker; a person with no name is left out', () => {
  const html = F.stageHtml(hint({ current_stage: 'Submitted', corrected: { by: 'Ana Ruiz', by_user_id: 'u-1', at: '2026-11-29' } }));
  expect(html).toContain('Set in LANA by Ana Ruiz');
  const noName = F.stageHtml(hint({ current_stage: 'Submitted', corrected: { by: null, by_user_id: 'u-1', at: '2026-11-29' } }));
  expect(noName).toContain('Set in LANA');
  expect(noName).not.toContain('u-1');
});

test('bodies: a listed stage, or null to clear; anything else is refused', () => {
  expect(F.stageBody(hint(), 'Submitted')).toEqual({ service: 'medicaid', stage: 'Submitted' });
  expect(F.stageBody(hint(), '')).toEqual({ service: 'medicaid', stage: null });
  expect(F.stageBody(hint(), 'Mailed')).toBeNull();
});

test('server refusals in plain words', () => {
  const err = (code, status) => Object.assign(new Error('x'), { status, data: { error: { code } } });
  expect(F.stageErrorText(err('STAGE_FROM_FIELD', 409))).toMatch(/own Stage field/);
  expect(F.stageErrorText(err('NOT_A_SERVICE_MATTER', 422))).toMatch(/not counted as a Medicaid matter/);
  expect(F.stageErrorText(err('', 403))).toMatch(/not change its stage/);
});

test('Save stage sends the PUT for the matter and reports a refresh', async () => {
  const api = { setMatterStage: jest.fn(() => Promise.resolve({ data: { changed: true, stage_edit: hint({ current_stage: 'Submitted' }) } })) };
  const w = boot(api);
  const host = w.document.getElementById('host');
  host.innerHTML = w.DataFixes.matterStageHtml(hint(), 'MATT-00012');
  // record_id wins over the matter code passed by the page.
  const onSaved = jest.fn();
  w.DataFixes.bind(host, { onSaved });
  host.querySelector('[data-dfix-input="stage"]').value = 'Submitted';
  host.querySelector('[data-dfix-action="stage"]').click();
  await settle();
  expect(api.setMatterStage).toHaveBeenCalledWith('rec-1', { service: 'medicaid', stage: 'Submitted' });
  expect(onSaved.mock.calls[0][0]).toMatchObject({ action: 'stage', delayMs: 2000, dataId: 'rec-1' });
  expect(host.querySelector('[data-dfix-status]').textContent).toBe('Saved. Updating the numbers.');
});

test('the same stage again: no change, no refresh', async () => {
  const api = { setMatterStage: jest.fn(() => Promise.resolve({ data: { changed: false } })) };
  const w = boot(api);
  const host = w.document.getElementById('host');
  host.innerHTML = w.DataFixes.matterStageHtml(hint({ current_stage: 'Submitted' }), 'M-1');
  const onSaved = jest.fn();
  w.DataFixes.bind(host, { onSaved });
  host.querySelector('[data-dfix-action="stage"]').click();
  await settle();
  expect(onSaved.mock.calls[0][0].delayMs).toBeNull();
  expect(host.querySelector('[data-dfix-status]').textContent).toBe('No change.');
});
