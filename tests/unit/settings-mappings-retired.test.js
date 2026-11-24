'use strict';

/**
 * Per-firm data translation moved into each connector (Data shape on the
 * connector page). Settings > Mappings and the dashboard "Finish your setup"
 * banner are gone, with their scripts, styles and Settings-only API calls.
 */

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(SRC, rel));

test('the Settings > Mappings files and the setup banner are gone', () => {
  ['js/pages/settings-mappings.js', 'js/settings-mappings.model.js', 'js/shared/setup-banner.js', 'css/settings-mappings.css', 'css/setup-banner.css']
    .forEach((rel) => expect(exists(rel)).toBe(false));
});

test('Settings has no Mappings nav item, panel, banner or scripts', () => {
  const html = read('settings-v2.html');
  ['sv2-tab-mappings', 'sv2-panel-mappings', 'lanaSetupBanner', 'settings-mappings', 'setup-banner'].forEach((s) => expect(html).not.toContain(s));
  expect(read('js/pages/settings-v2-nav.js')).not.toContain("id: 'mappings'");
});

test('dashboards have no setup banner, and nothing loads it', () => {
  const html = read('admin/dashboard-detail.html');
  ['lanaSetupBanner', 'setup-banner', 'settings-mappings'].forEach((s) => expect(html).not.toContain(s));
  const js = read('js/admin/dashboard-detail.js');
  ['LanaSetupBanner', 'SettingsMappingsModel', 'settings-v2.html#mappings'].forEach((s) => expect(js).not.toContain(s));
  const pages = read('js/lex/lex-router.pages.js');
  ['setup-banner', 'settings-mappings'].forEach((s) => expect(pages).not.toContain(s));
  expect(read('js/shared/data-state.js')).not.toContain('settings-v2.html#mappings');
});

test('the Settings-only mapping API calls are gone; vocabularies stay for Data shape', () => {
  const api = read('js/api.js');
  ['getMappingSummary', 'getMappings(', 'saveMappings', 'deleteMapping', '/api/v1/mappings'].forEach((s) => expect(api).not.toContain(s));
  expect(api).toContain('async getVocabulary(');
});
