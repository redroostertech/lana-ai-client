'use strict';

// The connector viewer follows the app theme (light and dark) through the Lex
// tokens: no Tailwind color utilities or literal colors in the page, and its
// styles live in css/connector-viewer.css.

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../../src');
const html = fs.readFileSync(path.join(root, 'integrations/connector-viewer.html'), 'utf8');

const TAILWIND_COLOR = /(?:^|[\s"'`:])(?:(?:hover|focus|disabled|group-hover|focus-visible|active|placeholder):)?(?:bg|text|border|ring|divide|from|to|placeholder|outline|accent|fill|stroke)-(?:gray|white|black|blue|yellow|green|red|amber|emerald|slate|indigo|orange|purple|sky|rose|teal|cyan|violet|zinc|neutral)(?:-\d{2,3})?(?:\/\d+)?(?=[\s"'`]|$)/m;

describe('connector viewer theme', () => {
  test('opts in to the app theme', () => {
    expect(html).toMatch(/<html[^>]*data-lex-theme="auto"/);
  });

  test('has no Tailwind color utilities', () => {
    const hit = html.match(TAILWIND_COLOR);
    expect(hit && hit[0]).toBeNull();
  });

  test('has no literal colors (hex or rgb) and no inline <style> block', () => {
    expect(html.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-fA-F])|rgba?\(/g) || []).toEqual([]);
    expect(html).not.toMatch(/<style[\s>]/);
    expect(html).toMatch(/href="\.\.\/css\/connector-viewer\.css"/);
  });

  test('every cv- class the page uses is defined in connector-viewer.css, on tokens', () => {
    const css = fs.readFileSync(path.join(root, 'css/connector-viewer.css'), 'utf8');
    const used = new Set(html.match(/\bcv-[a-z0-9-]+/g) || []);
    const missing = [...used].filter((c) => !new RegExp(`\\.${c}\\b`).test(css));
    expect(missing).toEqual([]);
  });
});

describe('connector viewer uses Lex components (phase 2)', () => {
  test('tabs are a lex-tabs, not hand-made tab buttons, and every pane still has its tab id', () => {
    expect(html).toMatch(/<lex-tabs id="connectorTabs"/);
    const tabsSrc = html.match(/src="\.\.\/(js\/lex\/components\/[a-z]+\/lex-tabs\.js)"/);
    expect(tabsSrc && fs.existsSync(path.join(root, tabsSrc[1]))).toBe(true);
    expect(html).not.toMatch(/class="connector-tab[\s"]/);
    for (const id of ['overview', 'configuration', 'run', 'webhooks', 'data', 'logs', 'docs']) {
      expect(html).toContain(`id="tab-${id}"`);
      expect(html).toMatch(new RegExp(`id: '${id}'`));
    }
    expect(html).toMatch(/addEventListener\('tab-change'/);
  });

  test('status badges are lex-badge with Lex colors; the old .badge classes are gone', () => {
    const fn = html.match(/function getBadgeHtml\([^)]*\) \{[\s\S]*?\n {4}\}/)[0];
    const getBadgeHtml = new Function('escapeHtml', `${fn}; return getBadgeHtml;`)((v) => String(v));
    expect(getBadgeHtml('Connected', 'badge-green')).toBe('<lex-badge label="Connected" color="green" size="sm"></lex-badge>');
    expect(getBadgeHtml('Failed', 'badge-red')).toContain('color="red"');
    expect(getBadgeHtml('Queued', 'badge-yellow')).toContain('color="yellow"');
    expect(getBadgeHtml('Other', 'badge-slate')).toContain('color="gray"');
    const css = fs.readFileSync(path.join(root, 'css/connector-viewer.css'), 'utf8');
    expect(css).not.toMatch(/\.badge-(green|yellow|amber|red|slate)\b/);
  });
});

test('Configuration renders provider-list fields (dynamic_source) as picks, never a text box', () => {
  expect(html).toMatch(/if \(isPickField\(field\)\) return renderPickField\(field, value\);/);
  expect(html).toMatch(/PickFields\.pickFieldView\(\{/);
  expect(html).toContain('<script src="../js/shared/connector-pick-fields.js"></script>');
  // No connector is named in the pick code: the package decides.
  const pickCode = html.slice(html.indexOf('const PickFields = window.LanaConnectorPickFields;'), html.indexOf('    function renderField(field, value) {'));
  expect(pickCode).not.toMatch(/sharepoint|site_id|drive_id|google|spreadsheet/i);
  expect(html).not.toMatch(/shared viewer renders the selected auth path/);
});

test('saved picks show by name or count, never ids, in Configuration and the Overview rows', () => {
  expect(html).toMatch(/if \(isPickField\(field\)\) \{\s*\/\/ Picked from a list: names when the list is loaded, else a count; never ids\.\s*const summary = PickFields\.pickedSummary/);
  expect(html).toMatch(/const configName = \/\^config/);
  expect(html).toContain('PickFields.pickedSummary(pickField, rawValue, state.dynamicFieldOptions[pickField.name])');
});
