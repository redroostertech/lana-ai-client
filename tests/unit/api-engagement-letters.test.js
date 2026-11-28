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

test('setDocumentType patches only the document type', async () => {
  const api = loadApi();
  await api.setDocumentType('D-9', 'signed_engagement_letter');
  expect(api.request.mock.calls[0].slice(0, 3)).toEqual(['PATCH', '/api/v1/storage/files/D-9/metadata', { document_type: 'signed_engagement_letter' }]);
});
