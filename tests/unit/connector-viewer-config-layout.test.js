'use strict';

// Connector viewer Configuration wiring for the order in
// js/shared/connector-config-sections.js (Michael's Google Sheets test,
// 2026-12-17): picks first, one Save that also keeps when to sync, a status card
// of saved values only, and the setup notice landing on "Choose what to sync".

const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '../../src/integrations/connector-viewer.html'), 'utf8');
const between = (start, end) => {
  const from = html.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return html.slice(from, html.indexOf(end, from + start.length));
};
const render = () => between('function renderConfiguration()', 'function renderWebhooksTab()');

describe('connector viewer Configuration layout', () => {
  test('the page loads the section rules', () => {
    expect(html).toContain('<script src="../js/shared/connector-config-sections.js"></script>');
  });

  test('edit and read-only forms render the ordered sections, not their own blocks', () => {
    const body = render();
    expect(body).toMatch(/LanaConnectorConfigSections\.configSections\(\{\s*authFields, settingsFields, usingLanaManaged, signedIn\s*\}\)/);
    expect(body.match(/configSections\.map\(\(section\) => renderConfigSection\(section, \{/g)).toHaveLength(2);
    expect(body).not.toContain('The settings this connector needs.');
    expect(body).not.toContain('Provide the credentials required by this connector.');
  });

  test('a required pick still empty after sign-in opens the form, without Cancel', () => {
    const body = render();
    expect(body).toMatch(/const showForm = state\.editingConfig \|\| pickMissing;/);
    expect(body).toMatch(/isConnectorConfigured\(\) && !showForm/);
    expect(body).toMatch(/isConnectorConfigured\(\) && !pickMissing \? `\s*<button type="button"\$\{LanaDomActions\.on\('click', 'cancelEditConfigMode'/);
  });

  test('one Save: when to sync is in the form, the separate Update Sync Settings card is gone', () => {
    expect(render()).toMatch(/\$\{renderSyncScheduleFields\(\)\}\s*<div class="flex flex-wrap gap-3 pt-2">\s*<button type="button"\$\{LanaDomActions\.on\('click', 'saveConfigurationAndExitEdit', \[\]\)\}[^>]*>\s*Save\s*<\/button>/);
    expect(html).not.toMatch(/id="saveSyncSettingsBtn"/);
    const save = between('async function saveConfiguration(', 'async function connectOAuthConnector()');
    expect(save).toMatch(/if \(syncFrequencyInput\) \{/);
  });

  test('the status card shows saved values only and no Configured fields count', () => {
    const body = render();
    expect(body).not.toContain('Configured fields');
    expect(body).toContain('titleCase(savedConfig.sync_frequency || \'manual\')');
    expect(body).toContain('Unsaved changes. These are the saved settings until you Save.');
    expect(html).toContain('<div class="connector-label">Saved settings</div>');
  });

  test('the sign-in app section can be collapsed, and Choose has the anchor the notice uses', () => {
    const section = between('function renderConfigSection(', 'function renderSyncScheduleFields()');
    expect(section).toMatch(/if \(section\.collapsed\) \{\s*return `\s*<details id="\$\{id\}"/);
    expect(section).toContain("section.key === 'choose' ? window.LanaConnectorConfigSections.CHOOSE_SECTION_ID");
    const open = between('function openChooseWhatToSync()', 'function renderConfiguration()');
    expect(open).toMatch(/switchTab\('configuration'\);/);
    expect(open).toMatch(/getElementById\(window\.LanaConnectorConfigSections\.CHOOSE_SECTION_ID\)/);
    expect(between('async function loadHealthNotice()', 'async function init()')).toMatch(/if \(state\.setupPending\) openChooseWhatToSync\(\);/);
  });
});
