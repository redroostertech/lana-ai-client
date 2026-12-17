/**
 * Connector settings picked from a list after sign-in (js/shared/connector-pick-fields.js).
 * Driven only by the connector package: a field with dynamic_source is a pick, "multiple"
 * (or a multiselect type) lets the person choose several, depends_on names the pick it needs.
 * Nothing here knows SharePoint, Google or any other connector.
 */
const P = require('../../src/js/shared/connector-pick-fields');

const site = { name: 'site_id', label: 'SharePoint site', type: 'string', dynamic_source: 'list_sites' };
const sites = { ...site, name: 'site_ids', multiple: true };
const library = { name: 'drive_id', label: 'Document library', type: 'string', dynamic_source: 'list_site_drives' };
const sheets = { name: 'spreadsheet_ids', label: 'Spreadsheet', type: 'multiselect', dynamic_source: 'list_spreadsheets' };

describe('pickSpec', () => {
  test('a field with dynamic_source is a pick; one value unless the package allows several', () => {
    expect(P.pickSpec(site)).toEqual({ pick: true, multiple: false, dependsOn: [] });
    expect(P.pickSpec(sites).multiple).toBe(true);
    expect(P.pickSpec(sheets).multiple).toBe(true);
    expect(P.pickSpec({ ...sheets, type: 'multiselect_dynamic' }).multiple).toBe(true);
  });

  test('a typed field, or a list of rows (array with item_fields), is not a pick', () => {
    expect(P.pickSpec({ name: 'folder_path', type: 'string' }).pick).toBe(false);
    expect(P.pickSpec({ name: 'rows', type: 'array', dynamic_source: 'x', item_fields: [] }).pick).toBe(false);
  });

  test('depends_on may be one name or several', () => {
    expect(P.pickSpec({ ...library, depends_on: 'site_id' }).dependsOn).toEqual(['site_id']);
    expect(P.pickSpec({ ...library, depends_on: ['a', 'b'] }).dependsOn).toEqual(['a', 'b']);
  });
});

describe('missingDependency', () => {
  const fields = [site, library, { name: 'folder_path', type: 'string' }];

  test('without depends_on, a pick waits for the picks above it', () => {
    expect(P.missingDependency(library, fields, {})).toBe('SharePoint site');
    expect(P.missingDependency(library, fields, { site_id: 'x' })).toBe('');
    expect(P.missingDependency(site, fields, {})).toBe('');
  });

  test('with depends_on, only those; an empty list of several counts as missing', () => {
    const lib = { ...library, depends_on: 'site_ids' };
    expect(P.missingDependency(lib, [sites, lib], { site_ids: [] })).toBe('SharePoint site');
    expect(P.missingDependency(lib, [sites, lib], { site_ids: ['a', 'b'] })).toBe('');
  });
});

describe('pickFieldView', () => {
  test('before authorizing there is no box to type in, only a note', () => {
    const v = P.pickFieldView({ field: site, authorized: false });
    expect(v).toMatchObject({ mode: 'after_authorize', shouldLoad: false });
    expect(v.note).toBe('You choose this from a list after you authorize.');
  });

  test('after authorizing the list loads by itself, then offers the choices', () => {
    expect(P.pickFieldView({ field: site, authorized: true, options: null })).toMatchObject({ mode: 'loading', shouldLoad: true });
    expect(P.pickFieldView({ field: site, authorized: true, options: null, loading: true })).toMatchObject({ mode: 'loading', shouldLoad: false });
    const v = P.pickFieldView({ field: site, authorized: true, options: [{ value: 'a', label: 'Main site' }] });
    expect(v).toMatchObject({ mode: 'pick', shouldLoad: false, multiple: false, note: '' });
    expect(v.placeholder).toBe('Choose a SharePoint site');
  });

  test('several allowed: the placeholder says so', () => {
    const v = P.pickFieldView({ field: sites, authorized: true, options: [{ value: 'a', label: 'A' }] });
    expect(v).toMatchObject({ multiple: true, placeholder: 'Choose one or more' });
  });

  test('a list the server cut short says so', () => {
    const v = P.pickFieldView({ field: site, authorized: true, options: [{ value: 'a', label: 'A' }], truncated: true });
    expect(v.note).toBe('This list is cut short. Some choices are not shown.');
  });

  test('a list that depends on an earlier pick waits for it', () => {
    const v = P.pickFieldView({ field: library, authorized: true, options: null, waitingFor: 'SharePoint site' });
    expect(v).toMatchObject({ mode: 'waiting', shouldLoad: false });
    expect(v.note).toBe('Choose a SharePoint site first.');
  });

  test('a failed or empty list says so in plain words and can be tried again', () => {
    const failed = P.pickFieldView({ field: site, authorized: true, options: null, error: 'The list could not be loaded. Try again.' });
    expect(failed).toMatchObject({ mode: 'error', retry: true, note: 'The list could not be loaded. Try again.' });
    const empty = P.pickFieldView({ field: site, authorized: true, options: [] });
    expect(empty).toMatchObject({ mode: 'empty', retry: true, note: 'This account has no SharePoint site to choose.' });
  });
});

describe('pickValue: what is saved', () => {
  test('one value is a string; several is a list, from a list or the JSON a hidden field holds', () => {
    expect(P.pickValue(site, 'abc')).toBe('abc');
    expect(P.pickValue(sites, ['a', 'b'])).toEqual(['a', 'b']);
    expect(P.pickValue(sites, '["a","b"]')).toEqual(['a', 'b']);
    expect(P.pickValue(sites, 'a')).toEqual(['a']);
    expect(P.pickValue(sites, '')).toEqual([]);
  });
});

describe('hiddenWithLanaSignIn: settings only for a firm\'s own sign-in app', () => {
  test('hidden while LANA\'s sign-in is used, shown with the firm\'s own app', () => {
    const tenant = { name: 'tenant_id', own_app_only: true };
    expect(P.hiddenWithLanaSignIn(tenant, true)).toBe(true);
    expect(P.hiddenWithLanaSignIn(tenant, false)).toBe(false);
    expect(P.hiddenWithLanaSignIn({ name: 'folder_path' }, true)).toBe(false);
  });
});

describe('pickedSummary: saved picks shown by name, never by id', () => {
  const libs = { name: 'drive_id', label: 'Document library', type: 'multiselect_dynamic', multiple: true, dynamic_source: 'list_site_drives' };
  const options = [{ value: 'b!1', label: 'Main / Documents' }, { value: 'b!2', label: 'HR / Policies' }];

  test('names from the loaded list', () => {
    expect(P.pickedSummary(libs, ['b!1', 'b!2'], options)).toEqual({ names: ['Main / Documents', 'HR / Policies'], text: '' });
  });

  test('list not loaded, or an id it no longer has: a count, not the ids', () => {
    expect(P.pickedSummary(libs, ['b!1', 'b!9'], null)).toEqual({ names: [], text: '2 chosen' });
    expect(P.pickedSummary(libs, ['b!1', 'b!9'], options)).toEqual({ names: [], text: '2 chosen' });
    expect(P.pickedSummary(site, 'abc', null)).toEqual({ names: [], text: '1 chosen' });
  });

  test('nothing picked', () => {
    expect(P.pickedSummary(libs, [], options)).toEqual({ names: [], text: 'None chosen' });
    expect(P.pickedSummary(site, '', null)).toEqual({ names: [], text: 'None chosen' });
  });
});

describe('an optional pick whose empty choice means something (empty_label)', () => {
  const folders = { name: 'folder_id', label: 'Folders', type: 'multiselect_dynamic', multiple: true, dynamic_source: 'list_folders', required: false, empty_label: 'All files this account can open' };

  test('nothing picked shows the package\'s words, not "None chosen"', () => {
    expect(P.pickedSummary(folders, [], null)).toEqual({ names: [], text: 'All files this account can open' });
  });

  test('the list\'s placeholder says it too', () => {
    const v = P.pickFieldView({ field: folders, authorized: true, options: [{ value: 'f1', label: 'Clients' }] });
    expect(v.placeholder).toBe('All files this account can open');
  });

  test('a required pick keeps "Choose ..."', () => {
    const v = P.pickFieldView({ field: { ...folders, required: true }, authorized: true, options: [{ value: 'f1', label: 'Clients' }] });
    expect(v.placeholder).toBe('Choose one or more');
  });
});

describe('keepAvailable: after an earlier pick changes, keep the dependent picks still offered', () => {
  const tabs = { name: 'sheet_tabs', type: 'multiselect_dynamic', multiple: true, dynamic_source: 'list_tabs', depends_on: ['spreadsheet_ids'] };
  const reloaded = [{ value: 'S1/0', label: 'Budget / Q1' }, { value: 'S2/7', label: 'Clients / Open' }];

  test('adding a spreadsheet keeps the tabs already picked for another (values kept exactly as given)', () => {
    expect(P.keepAvailable(tabs, ['S1/0'], reloaded)).toEqual(['S1/0']);
  });

  test('removing a spreadsheet drops its tabs', () => {
    expect(P.keepAvailable(tabs, ['S1/0', 'S9/3'], reloaded)).toEqual(['S1/0']);
  });

  test('one value: kept if offered, else cleared', () => {
    const lib = { name: 'drive_id', dynamic_source: 'list_site_drives' };
    expect(P.keepAvailable(lib, 'b!1', [{ value: 'b!1', label: 'Docs' }])).toBe('b!1');
    expect(P.keepAvailable(lib, 'b!1', [{ value: 'b!2', label: 'HR' }])).toBe('');
  });
});
