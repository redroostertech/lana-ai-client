/**
 * Settings > Capabilities: the local engine switch reads "Work offline on this computer"
 * (renamed from "Use local AI engine"); "Use this computer for AI" is unchanged.
 */
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '../../src/settings-v2.html'), 'utf8');
const block = html.slice(html.indexOf('id="sv2-local-engine-use"'), html.indexOf('id="sv2-local-engine-bg"'));

test('the switch is named "Work offline on this computer", with its one-line description', () => {
  expect(block).toContain('<span class="sv2-local-engine-option-name">Work offline on this computer</span>');
  expect(block).toContain("Keeps an offline copy and runs LANA's local services on this computer. Turn off to use only your firm's server.");
  expect(block).toContain('aria-label="Work offline on this computer"');
});

test('the old name is gone from Settings', () => {
  expect(html).not.toContain('Use local AI engine');
});

test('"Use this computer for AI" keeps its name', () => {
  expect(html).toContain('Use this computer for AI');
});
