'use strict';

// The matter Board reads every task on the matter. The route pages (50 by
// default), and the Board used to read only the first page, so a matter with
// 66 LANA tasks showed "50 LANA tasks".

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
  return context.window.api;
}

const tasks = (from, count) => Array.from({ length: count }, (_, i) => ({ id: `t${from + i}`, source: 'lana' }));

function pagedResponses(total, limit) {
  const totalPages = Math.ceil(total / limit);
  return (method, url) => {
    const page = Number(new URL(url, 'http://x').searchParams.get('page'));
    const start = (page - 1) * limit;
    return Promise.resolve({
      success: true,
      tasks: tasks(start, Math.max(0, Math.min(limit, total - start))),
      task_plans: [{ id: 'plan-1' }],
      pagination: { page, limit, total_count: total, total_pages: totalPages, has_next: page < totalPages },
      lana_count: total,
    });
  };
}

test('reads every page and returns all the tasks', async () => {
  const api = loadApi();
  api.request = jest.fn(pagedResponses(166, 100));
  const result = await api.getMatterTasks('MATT-00025');
  expect(api.request).toHaveBeenCalledTimes(2);
  expect(api.request.mock.calls.map((c) => c[1])).toEqual([
    '/api/v1/matters/MATT-00025/tasks?limit=100&page=1',
    '/api/v1/matters/MATT-00025/tasks?limit=100&page=2',
  ]);
  expect(result.tasks).toHaveLength(166);
  expect(result.tasks.filter((t) => t.source === 'lana')).toHaveLength(166);
  expect(result.task_plans).toEqual([{ id: 'plan-1' }]);
  expect(result.lana_count).toBe(166);
});

test('a matter that fits one page is one request', async () => {
  const api = loadApi();
  api.request = jest.fn(pagedResponses(66, 100));
  const result = await api.getMatterTasks('MATT-1');
  expect(api.request).toHaveBeenCalledTimes(1);
  expect(result.tasks).toHaveLength(66);
});

test('the pages after the first are read 3 at a time and joined in page order', async () => {
  const api = loadApi();
  const waiting = {};
  api.request = jest.fn((method, url) => {
    const page = Number(new URL(url, 'http://x').searchParams.get('page'));
    if (page === 1) return Promise.resolve({ tasks: tasks(0, 100), pagination: { total_pages: 6 } });
    return new Promise((resolve) => { waiting[page] = () => { delete waiting[page]; resolve({ tasks: tasks((page - 1) * 100, page === 6 ? 10 : 100) }); }; });
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const read = api.getMatterTasks('MATT-1');
  await tick();
  expect(Object.keys(waiting)).toEqual(['2', '3', '4']);
  waiting[4]();
  await tick();
  expect(Object.keys(waiting)).toEqual(['2', '3', '5']);
  while (Object.keys(waiting).length) { waiting[Math.max(...Object.keys(waiting).map(Number))](); await tick(); }
  const result = await read;
  expect(api.request).toHaveBeenCalledTimes(6);
  expect(result.tasks).toHaveLength(510);
  expect(result.tasks.map((t) => t.id)).toEqual(tasks(0, 510).map((t) => t.id));
});
