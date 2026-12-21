/**
 * The sidebar's pinned workspaces: the first page names the total, the other
 * pages are read at most 3 at a time, at most 10 pages, and the rows keep
 * page order.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function loadSidebar() {
  const dom = new JSDOM('<!doctype html><html><head></head><body><lex-sidebar></lex-sidebar></body></html>', {
    url: 'http://localhost/dashboard.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
  });
  ['js/lex/lex.core.js', 'js/lex/lex.icons.js', 'js/lex/components/layout/lex-sidebar.js'].forEach((rel) => dom.window.eval(read(rel)));
  return dom;
}

const rows = (page, count) => Array.from({ length: count }, (_, i) => ({ id: `p${page}-${i}` }));

test('the pages after the first are read 3 at a time and kept in page order', async () => {
  const dom = loadSidebar();
  const bar = dom.window.document.querySelector('lex-sidebar');
  const waiting = {};
  const client = {
    getPinnedMatters: jest.fn((page) => {
      if (page === 1) return Promise.resolve({ matters: rows(1, 100), total: 550 });
      return new Promise((resolve) => { waiting[page] = () => { delete waiting[page]; resolve({ matters: rows(page, page === 6 ? 50 : 100) }); }; });
    })
  };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const read = bar._loadPinnedWorkspaces(client);
  await tick();
  expect(Object.keys(waiting)).toEqual(['2', '3', '4']);
  waiting[3]();
  await tick();
  expect(Object.keys(waiting)).toEqual(['2', '4', '5']);
  while (Object.keys(waiting).length) { waiting[Math.max(...Object.keys(waiting).map(Number))](); await tick(); }
  const result = await read;
  expect(result).toHaveLength(550);
  expect(result[100].id).toBe('p2-0');
  expect(result[549].id).toBe('p6-49');
  dom.window.close();
});

test('one page is one request, and a huge total stops at 10 pages', async () => {
  const dom = loadSidebar();
  const bar = dom.window.document.querySelector('lex-sidebar');
  const small = { getPinnedMatters: jest.fn(() => Promise.resolve({ matters: rows(1, 3), total: 3 })) };
  expect(await bar._loadPinnedWorkspaces(small)).toHaveLength(3);
  expect(small.getPinnedMatters).toHaveBeenCalledTimes(1);
  const huge = { getPinnedMatters: jest.fn((page) => Promise.resolve({ matters: rows(page, 100), total: 5000 })) };
  expect(await bar._loadPinnedWorkspaces(huge)).toHaveLength(1000);
  expect(huge.getPinnedMatters).toHaveBeenCalledTimes(10);
  dom.window.close();
});
