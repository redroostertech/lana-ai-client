'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The server keeps a document that a released version depends on, even on a
// permanent delete, and says so with outcome 'retained' and a message for the
// person. The viewer used to say "File deleted" whatever the server answered.
const pageJs = fs.readFileSync(path.join(__dirname, '../../src/js/file-viewer-page.js'), 'utf8');

function extractDeleteFile() {
  const start = pageJs.indexOf('  function deleteFile() {');
  expect(start).toBeGreaterThan(-1);
  const end = pageJs.indexOf('\n  }\n', start);
  return pageJs.slice(start, end + 4);
}

async function runDelete(serverAnswer) {
  const notes = [];
  const calls = [];
  let navigated = 0;
  let confirmed = null;
  const context = {
    state: { currentFile: { id: 'doc-1', filename: 'a.pdf' }, fileId: 'doc-1' },
    documentDisplayFilename: (file) => file.filename,
    api: { deleteDocument: async (id, options) => { calls.push({ id, options }); return serverAnswer; } },
    notify: (message, type) => notes.push({ message, type }),
    navigateBack: () => { navigated += 1; },
    Lex: { Modal: { confirm: (title, msg, run) => { confirmed = run; } } },
    console
  };
  vm.createContext(context);
  vm.runInContext(extractDeleteFile() + '\nthis.deleteFile = deleteFile;', context);
  context.deleteFile();
  await confirmed();
  return { notes, calls, navigated };
}

describe('file viewer permanent delete outcome', () => {
  test('a kept document shows the server message as information, not "File deleted"', async () => {
    const message = 'This document is kept because a released version depends on it. It has been moved out of view.';
    const { notes, calls, navigated } = await runDelete({
      success: true,
      outcome: 'retained',
      reason_code: 'pinned_by_released_version',
      message
    });
    expect(calls).toEqual([{ id: 'doc-1', options: { hard: true } }]);
    expect(notes).toEqual([{ message, type: 'info' }]);
    expect(navigated).toBe(1);
  });

  test('a deleted document still says "File deleted"', async () => {
    const { notes } = await runDelete({ success: true, outcome: 'deleted', message: 'File permanently deleted' });
    expect(notes).toEqual([{ message: 'File deleted', type: 'success' }]);
  });
});
