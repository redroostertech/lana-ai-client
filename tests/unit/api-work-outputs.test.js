'use strict';

// Reusable work outputs (E6 f): one api.js method per server route. Every
// write carries the caller's Idempotency-Key, so a retry of the same action
// returns the first result instead of attaching, saving, sharing or starting
// a run twice.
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

const ref = { kind: 'agent_artifact', id: 'A-1', matter_id: 'M-1' };
const KEY = 'k-1';

test('opening an output reads it (no key: nothing is written)', async () => {
  const api = loadApi();
  await api.resolveWorkOutput(ref);
  expect(api.request).toHaveBeenCalledWith('POST', '/api/v1/work-outputs/resolve', { reference: ref }, {});
});

test.each([
  ['attachWorkOutputToTask', [ref, 'T-1', KEY], '/api/v1/work-outputs/attach-to-task', { reference: ref, task_id: 'T-1' }],
  ['saveWorkOutput', [ref, KEY], '/api/v1/work-outputs/save', { reference: ref }],
  ['shareWorkOutput', [ref, 'U-1', KEY], '/api/v1/work-outputs/share', { reference: ref, recipient_user_id: 'U-1' }],
  ['startAgentRunWithOutput', ['matter reviewer', 'M 1', ref, KEY], '/api/v1/agents/matter%20reviewer/runs', { matter_id: 'M 1', output_ref: ref }],
  ['executeMatterAutomationWithOutput', ['M 1', 'AU-1', ref, KEY], '/api/v1/matters/M%201/automations/AU-1/execute', { output_ref: ref }]
])('%s posts to its route with the caller\'s key', async (method, args, endpoint, body) => {
  const api = loadApi();
  await api[method](...args);
  expect(api.request).toHaveBeenCalledWith('POST', endpoint, body, { headers: { 'Idempotency-Key': KEY } });
});

test('a write with no key is refused before it is sent, so a retry can never double up', async () => {
  const api = loadApi();
  await expect(api.saveWorkOutput(ref)).rejects.toThrow('Idempotency-Key');
  expect(api.request).not.toHaveBeenCalled();
});
