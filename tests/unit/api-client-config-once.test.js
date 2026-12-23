'use strict';

// The chat box asks for the client config (its message limit) once per
// signed-in user; a failed fetch is not kept, and a new user asks again.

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
  api.user = { id: 'user-1' };
  return api;
}

test('many chat boxes on a page make one request', async () => {
  const api = loadApi();
  api.get = jest.fn().mockResolvedValue({ config: { chat: { message_max_code_units: 16000 } } });
  const [a, b] = await Promise.all([api.getClientConfigOnce(), api.getClientConfigOnce()]);
  expect(a).toEqual(b);
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledWith('/api/v1/system/client-config');
});

test('a failed fetch is asked again next time', async () => {
  const api = loadApi();
  api.get = jest.fn().mockRejectedValueOnce(Object.assign(new Error('offline'), { status: 503 }))
    .mockResolvedValueOnce({ config: { chat: { message_max_code_units: 16000 } } });
  await expect(api.getClientConfigOnce()).rejects.toThrow('offline');
  await expect(api.getClientConfigOnce()).resolves.toEqual({ config: { chat: { message_max_code_units: 16000 } } });
  expect(api.get).toHaveBeenCalledTimes(2);
});

test('another signed-in user asks again', async () => {
  const api = loadApi();
  api.get = jest.fn().mockResolvedValue({ config: {} });
  await api.getClientConfigOnce();
  api.user = { id: 'user-2' };
  await api.getClientConfigOnce();
  expect(api.get).toHaveBeenCalledTimes(2);
});
