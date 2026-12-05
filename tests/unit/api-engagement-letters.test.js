'use strict';

// Engagement letter routes (behind FEATURE_ENGAGEMENT_LETTERS): one api.js
// method per route, with the documented paths and bodies.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadApi() {
  const context = {
    console, URLSearchParams, AbortController, FormData: class FormData {}, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: jest.fn(),
    localStorage: { getItem: jest.fn(() => null), setItem: jest.fn(), removeItem: jest.fn() },
    document: { addEventListener: jest.fn(), body: {}, getElementById: jest.fn(() => null) },
    location: { protocol: 'http:', origin: 'http://client.test', pathname: '/app.html' },
    LanaConfig: {},
    LanaTime: { nowMs: jest.fn(() => 1000), millisecondsSince: jest.fn((start) => 1000 - start), MS_PER_MINUTE: 60000 },
  };
  context.window = context;
  context.globalThis = context;
  const apiPath = path.join(__dirname, '../../src/js/api.js');
  vm.runInNewContext(fs.readFileSync(apiPath, 'utf8'), context, { filename: apiPath });
  const api = context.window.api;
  api.request = jest.fn().mockResolvedValue({});
  return api;
}

test.each([
  ['scanTemplate', ['M 1', 'D-1', { syntax: { brackets: true } }], 'POST', '/api/v1/matters/M%201/documents/D-1/template/scan', { syntax: { brackets: true } }],
  ['scanTemplate', ['M-1', 'D-1'], 'POST', '/api/v1/matters/M-1/documents/D-1/template/scan', {}],
  ['getFieldMapVersions', ['T-1'], 'GET', '/api/v1/document-templates/fill/T-1/field-maps', null],
  ['getFieldMap', ['T-1', 'latest'], 'GET', '/api/v1/document-templates/fill/T-1/field-maps/latest', null],
  ['saveFieldMap', ['T-1', { base_version: 2, fields: [] }], 'POST', '/api/v1/document-templates/fill/T-1/field-maps', { base_version: 2, fields: [] }],
  ['getEngagementLetters', ['M-1'], 'GET', '/api/v1/matters/M-1/engagement-letters', null],
  ['saveEngagementLetterValues', ['M-1', 'L-1', { values: { A: 1 } }], 'PUT', '/api/v1/matters/M-1/engagement-letters/L-1/values', { values: { A: 1 } }],
  ['linkSignedEngagementLetter', ['M-1', 'L-1', 'D-9'], 'POST', '/api/v1/matters/M-1/engagement-letters/L-1/signed', { document_id: 'D-9' }],
  ['duplicateAutomation', ['A-1', 'Draft letter (copy)'], 'POST', '/api/v1/automations/A-1/duplicate', { automation_name: 'Draft letter (copy)' }],
  ['duplicateAutomation', ['A-1'], 'POST', '/api/v1/automations/A-1/duplicate', {}],
  ['sendEngagementLetter', ['M-1', 'L 1', { recipients: [] }], 'POST', '/api/v1/matters/M-1/engagement-letters/L%201/send', { recipients: [] }],
  // Send to client (client shares).
  ['createClientShare', ['D 1', { recipients: [], permissions: { sign: true } }], 'POST', '/api/v1/documents/D%201/client-shares', { recipients: [], permissions: { sign: true } }],
  ['getClientShares', ['D-1'], 'GET', '/api/v1/documents/D-1/client-shares', null],
  ['getClientShare', ['S-1'], 'GET', '/api/v1/client-shares/S-1', null],
  ['createClientShareRound', ['S-1', { permissions: { sign: true } }], 'POST', '/api/v1/client-shares/S-1/rounds', { permissions: { sign: true } }],
  ['postClientShareMessage', ['S-1', { body: 'Yes' }], 'POST', '/api/v1/client-shares/S-1/messages', { body: 'Yes' }],
  ['cancelClientShare', ['S-1'], 'POST', '/api/v1/client-shares/S-1/cancel', {}],
  ['replaceClientShareRecipientLink', ['S-1', 'R-1'], 'POST', '/api/v1/client-shares/S-1/recipients/R-1/replace-link', {}],
  ['sendClientShareSignedCopy', ['S-1'], 'POST', '/api/v1/client-shares/S-1/send-signed-copy', {}],
  ['dismissClientShareSuggestion', ['S-1', 'E 1'], 'POST', '/api/v1/client-shares/S-1/suggestions/E%201/dismiss', {}],
  ['resendClientShareRecipient', ['S-1', 'R/1'], 'POST', '/api/v1/client-shares/S-1/recipients/R%2F1/resend', {}],
])('%s sends %#', async (method, args, verb, url, body) => {
  const api = loadApi();
  await api[method](...args);
  const call = api.request.mock.calls[0];
  expect(call[0]).toBe(verb);
  expect(call[1]).toBe(url);
  expect(call[2] === undefined ? null : call[2]).toEqual(body);
});

test.each([
  ['getPaymentSchedule', ['M-1'], 'GET', '/api/v1/matters/M-1/payment-schedule', null],
  ['generatePaymentSchedule', ['M-1'], 'POST', '/api/v1/matters/M-1/payment-schedule/generate', {}],
  ['getMilestones', ['M-1'], 'GET', '/api/v1/matters/M-1/milestones', null],
  ['markMilestone', ['M-1', 'design_meeting', '2026-11-20'], 'POST', '/api/v1/matters/M-1/milestones/design_meeting', { occurred_on: '2026-11-20' }],
  ['undoMilestone', ['M-1', 'design_meeting'], 'DELETE', '/api/v1/matters/M-1/milestones/design_meeting', null],
  ['getMatterFees', ['M-1'], 'GET', '/api/v1/matters/M-1/fees', null],
])('payments: %s sends %#', async (method, args, verb, url, body) => {
  const api = loadApi();
  await api[method](...args);
  const call = api.request.mock.calls[0];
  expect(call[0]).toBe(verb);
  expect(call[1]).toBe(url);
  expect(call[2] === undefined ? null : call[2]).toEqual(body);
});


// Sends wait 180 s (not the 30 s default) and carry an Idempotency-Key, so a
// retry of the same action never sends twice.
test.each([
  ['createClientShare', ['D-1', { recipients: [] }]],
  ['sendEngagementLetter', ['M-1', 'L-1', { recipients: [] }]],
  ['createClientShareRound', ['S-1', { permissions: {} }]],
  ['postClientShareMessage', ['S-1', { body: 'Yes' }]],
  ['resendClientShareRecipient', ['S-1', 'R-1']],
  ['replaceClientShareRecipientLink', ['S-1', 'R-1']],
  ['sendClientShareSignedCopy', ['S-1']],
])('%s waits 180 s and sends the action key', async (method, args) => {
  const api = loadApi();
  await api[method](...args, { idempotencyKey: 'key-1' });
  expect(api.request.mock.calls[0][3]).toEqual({ timeout: 180000, headers: { 'Idempotency-Key': 'key-1' } });
  await api[method](...args);
  const made = api.request.mock.calls[1][3];
  expect(made.timeout).toBe(180000);
  expect(made.headers['Idempotency-Key']).toEqual(expect.any(String));
  expect(made.headers['Idempotency-Key']).not.toBe('key-1');
});

test('a signing code is never written to the debug log', () => {
  const api = loadApi();
  const out = api.constructor.redactForLog({ data: { recipients: [{ name: 'Dana', signing_code: '482913' }] } });
  expect(JSON.stringify(out)).not.toContain('482913');
});

test('a relay link key is never written to the debug log', () => {
  const api = loadApi();
  const out = api.constructor.redactForLog({ data: { share: { recipients: [
    { name: 'Dana', link: 'https://lanaai.io/doc/abc#k=SECRETkey_1-2' },
    { name: 'Sam', note: 'Open "https://lanaai.io/doc/x#k=OTHERkey" today', link: 'https://lanaai.io/doc/plain' },
  ] } } });
  const people = out.data.share.recipients;
  expect(people[0].link).toBe('https://lanaai.io/doc/abc#k=[removed]');
  expect(people[1].note).toBe('Open "https://lanaai.io/doc/x#k=[removed]" today');
  expect(people[1].link).toBe('https://lanaai.io/doc/plain');
  expect(JSON.stringify(out)).not.toMatch(/SECRETkey|OTHERkey/);
});
