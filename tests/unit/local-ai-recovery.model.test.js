/**
 * Chat's "Turn on and retry" (src/js/lex/chat/local-ai-recovery.model.js): offered only when the
 * engine says this needs the AI on this computer and the switch is off.
 */

const R = require('../../src/js/lex/chat/local-ai-recovery.model');

const OFF = { enabled: false, phase: 'off' };
const ON = { enabled: true, phase: 'on' };

test('a local-only matter refused while local AI is off offers Turn on and retry', () => {
  expect(R.offersTurnOn({ code: 'LOCAL_MODEL_UNAVAILABLE' }, OFF)).toBe(true);
  expect(R.offersTurnOn({ code: null, details: { code: 'LOCAL_MODEL_UNAVAILABLE' } }, OFF)).toBe(true);
  expect(R.offersTurnOn({ details: { operator_actions: ['start_local_model', 'ask_admin_change_ai_policy'] } }, OFF)).toBe(true);
  expect(R.offersTurnOn({ code: 'OFFLINE_LOCAL_MODEL_UNAVAILABLE' }, OFF)).toBe(true);
});

test('never when the switch is on, unknown, or the failure is something else', () => {
  expect(R.offersTurnOn({ code: 'LOCAL_MODEL_UNAVAILABLE' }, ON)).toBe(false);
  expect(R.offersTurnOn({ code: 'LOCAL_MODEL_UNAVAILABLE' }, null)).toBe(false);
  expect(R.offersTurnOn({ code: 'BOX_FORGE_UNAVAILABLE' }, OFF)).toBe(false);
  expect(R.offersTurnOn(null, OFF)).toBe(false);
});

test('turning on: ready once on, still working while it sets up, failed on an error', () => {
  expect(R.turnOnOutcome({ enabled: true, phase: 'on' })).toBe('ready');
  for (const phase of ['setting_up', 'starting', 'warming']) {expect(R.turnOnOutcome({ enabled: true, phase })).toBe('working');}
  expect(R.turnOnOutcome({ enabled: true, phase: 'failed' })).toBe('failed');
  expect(R.turnOnOutcome({ enabled: false, phase: 'off' })).toBe('failed');
});

test('the words name this computer and no brand of device', () => {
  expect(R.MESSAGE).toMatch(/this computer/);
  expect(R.MESSAGE).not.toMatch(/\bMac\b|Windows|Linux/);
});
