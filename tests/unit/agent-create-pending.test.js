'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../src/js/shared/agent-create-pending.js'), 'utf8');

function fixture(initial) {
  let raw = initial;
  const window = {
    sessionStorage: {
      getItem: () => raw,
      setItem: (_, value) => { raw = value; },
      removeItem: () => { raw = null; }
    }
  };
  vm.runInNewContext(source, { window });
  const app = { state: {} };
  const { read, write } = window.LanaAgentsApp.pendingDraft;
  return { app, window, read: () => read(app), write: value => write(app, value), stored: () => raw };
}

const draft = { path: 'import', importVersion: 1, templateSlug: 'documents', currentStep: 3, selectedTools: ['search_documents'] };

test.each([
  { path: 'import', description: 'Legacy purpose' },
  { path: 'template', imported: { instructions: 'Old file' } },
  { ...draft, imported: { instructions: 'Old source' } },
  { ...draft, importVersion: 2 }, { ...draft, currentStep: 6 },
  { ...draft, templateSlug: '' }, { ...draft, name: {} },
  { ...draft, selectedTools: [{ name: 'Untrusted' }] },
  { ...draft, discoverable: 'false' }
])('refuses legacy or malformed import %# in either handoff store', invalid => {
  const fx = fixture(JSON.stringify(invalid));
  expect(fx.read()).toBeNull();
  expect(fx.stored()).toBeNull();
  fx.app.state.pendingCreate = invalid;
  expect(fx.read()).toBeNull();
  expect(fx.app.state.pendingCreate).toBeNull();
});

test('preserves ordinary drafts and isolates import form data from file metadata', () => {
  const ordinary = { path: 'template', imported: null, name: 'My draft', modelSlot: '' };
  const fx = fixture(JSON.stringify(ordinary));
  expect(fx.read()).toEqual(ordinary);
  const edited = { ...draft, name: 'Chosen name', description: 'Chosen purpose', discoverable: false };
  const input = { ...edited, selectedTools: [...draft.selectedTools], filename: 'private', raw: 'file', instructions: 'file', requestedTools: ['unknown'] };
  fx.write(input);
  input.selectedTools.push('other');
  expect(fx.app.state.pendingCreate).toEqual(edited);
  expect(JSON.parse(fx.stored())).toEqual(edited);
  fx.app.state.pendingCreate = null;
  expect(fx.read()).toEqual(edited);
});

test('corrupt or disabled storage leaves safe memory-only use available', () => {
  const fx = fixture('{');
  expect(fx.read()).toBeNull();
  expect(fx.stored()).toBeNull();
  Object.defineProperty(fx.window, 'sessionStorage', { get() { throw new Error('disabled'); } });
  fx.write(draft);
  expect(fx.read()).toEqual(draft);
  fx.write(null);
  expect(fx.read()).toBeNull();
});
