'use strict';

// The provisional Data shape API for one integration source (connector
// connection), isolated in api.js so the real contract is easy to adopt.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadApi() {
  const context = {
    console,
    URLSearchParams,
    AbortController,
    FormData: class FormData {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: jest.fn(),
    localStorage: {
      getItem: jest.fn(() => null),
      setItem: jest.fn(),
      removeItem: jest.fn()
    },
    document: {
      addEventListener: jest.fn(),
      body: {},
      getElementById: jest.fn(() => null)
    },
    location: {
      protocol: 'http:',
      origin: 'http://client.test',
      pathname: '/app.html'
    },
    LanaConfig: {},
    LanaTime: {
      nowMs: jest.fn(() => 1000),
      millisecondsSince: jest.fn((start) => 1000 - start),
      MS_PER_MINUTE: 60000
    }
  };
  context.window = context;
  context.globalThis = context;

  const apiPath = path.join(__dirname, '../../src/js/api.js');
  vm.runInNewContext(fs.readFileSync(apiPath, 'utf8'), context, { filename: apiPath });
  return context.window.api;
}

describe('ApiClient data shape contract (provisional)', () => {
  test('reads a source\'s data shape, passing caller options through', async () => {
    const api = loadApi();
    api.get = jest.fn().mockResolvedValue({});
    await api.getDataShape('src 1', { quietStatuses: [404, 422] });
    expect(api.get).toHaveBeenCalledWith('/api/v1/integrations/sources/src%201/data-shape', { quietStatuses: [404, 422] });
  });

  test('saves only the body it is given with PUT', async () => {
    const api = loadApi();
    api.put = jest.fn().mockResolvedValue({});
    await api.saveDataShape('src-1', { fields: [{ target: 'meeting_type', source_field: 'calendar_name' }] });
    expect(api.put).toHaveBeenCalledWith('/api/v1/integrations/sources/src-1/data-shape', { fields: [{ target: 'meeting_type', source_field: 'calendar_name' }] });
  });

  test('vocabularies stay where they were', async () => {
    const api = loadApi();
    api.get = jest.fn().mockResolvedValue({});
    await api.getVocabulary('matter_service');
    expect(api.get).toHaveBeenCalledWith('/api/v1/vocabularies/matter_service');
  });
});
