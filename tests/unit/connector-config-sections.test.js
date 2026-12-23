'use strict';

// Connector viewer Configuration: what comes first. Michael's Google Sheets test
// (2026-12-17): the spreadsheet pickers sat under Client ID / Client Secret in a
// generic "Connector settings" block, so he could not find them. Every package
// now gets the same order, driven only by its fields: picks (dynamic_source)
// first under "Choose what to sync", other settings next, and the firm's own
// sign-in app credentials in a collapsed section once signed in.

const S = require('../../src/js/shared/connector-config-sections.js');

const clientId = { name: 'client_id', label: 'Client ID', type: 'string', required: true };
const clientSecret = { name: 'client_secret', label: 'Client Secret', type: 'password', required: true };
const sheets = { name: 'spreadsheet_ids', label: 'Spreadsheets', type: 'multiselect_dynamic', dynamic_source: 'list_spreadsheets', multiple: true, required: true };
const tabs = { name: 'sheet_tabs', label: 'Tabs', type: 'multiselect_dynamic', dynamic_source: 'list_tabs', depends_on: ['spreadsheet_ids'], multiple: true };
const headerRow = { name: 'header_row', label: 'Header Row', type: 'boolean' };
const tenant = { name: 'tenant_id', label: 'Tenant', type: 'string', own_app_only: true };

const keys = (sections) => sections.map((s) => s.key);
const names = (section) => section.fields.map((f) => f.name);

describe('connector configuration sections', () => {
  test('signed in with the firm\'s own app: picks first, then other settings, then the sign-in app, collapsed', () => {
    const sections = S.configSections({ authFields: [clientId, clientSecret], settingsFields: [headerRow, sheets, tabs], usingLanaManaged: false, signedIn: true });
    expect(keys(sections)).toEqual(['choose', 'settings', 'own_app']);
    expect(sections[0]).toMatchObject({ title: 'Choose what to sync', waitingForSignIn: false });
    expect(names(sections[0])).toEqual(['spreadsheet_ids', 'sheet_tabs']);
    expect(names(sections[1])).toEqual(['header_row']);
    expect(sections[2]).toMatchObject({ title: 'Your firm\'s own sign-in app', collapsed: true });
    expect(names(sections[2])).toEqual(['client_id', 'client_secret']);
  });

  test('not signed in with the firm\'s own app: the credentials come first and open, picks wait for sign-in', () => {
    const sections = S.configSections({ authFields: [clientId, clientSecret], settingsFields: [sheets], usingLanaManaged: false, signedIn: false });
    expect(keys(sections)).toEqual(['own_app', 'choose']);
    expect(sections[0].collapsed).toBe(false);
    expect(sections[1].waitingForSignIn).toBe(true);
  });

  test('LANA\'s sign-in: no credentials section, and own-app-only settings are hidden', () => {
    const sections = S.configSections({ authFields: [clientId, clientSecret], settingsFields: [tenant, sheets], usingLanaManaged: true, signedIn: true });
    expect(keys(sections)).toEqual(['choose']);
    expect(names(sections[0])).toEqual(['spreadsheet_ids']);
  });

  test('control: a package without picks has no Choose section', () => {
    const sections = S.configSections({ authFields: [clientId], settingsFields: [headerRow], usingLanaManaged: false, signedIn: true });
    expect(keys(sections)).toEqual(['settings', 'own_app']);
  });

  test('the Configuration tab anchor for a missing pick is the Choose section', () => {
    expect(S.CHOOSE_SECTION_ID).toBe('config-section-choose');
  });
});
