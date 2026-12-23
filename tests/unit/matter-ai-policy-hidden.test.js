'use strict';

// The per-matter AI policy setting ("Local AI only" / "Never leave the firm") is hidden
// (Michael 2026-12-17): the matter details panel draws no AI policy card and the page
// does not load its files. The files stay, marked for removal.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('the matter details panel renders no AI policy card', () => {
  const details = read('src/js/workspace-details.js');
  expect(details).not.toContain('aiPolicySection');
  expect(details).not.toContain('MatterAiPolicy');
});

test('the details page does not load the AI policy card files', () => {
  const html = read('src/workspace-details.html');
  expect(html).not.toContain('matter-ai-policy.css');
  expect(html).not.toContain('matter-ai-policy.model.js');
  expect(html).not.toContain('matter-ai-policy.js');
});

test.each([
  'src/js/matter-ai-policy.js',
  'src/js/matter-ai-policy.model.js',
  'src/css/matter-ai-policy.css',
  'tests/unit/matter-ai-policy-model.test.js'
])('%s is kept and marked for removal', (file) => {
  expect(read(file).slice(0, 200)).toContain('DEPRECATED, scheduled for removal (Michael 2026-12-17); not loaded.');
});
