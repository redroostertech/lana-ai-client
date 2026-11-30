/**
 * "Use a sheet as your CRM" panel model: the backend's collection mappings
 * payload shaped for display, and the save body built back from the picks.
 * The panel is hidden when the connection offers no targets.
 */
const model = require('../../src/js/connector-collection-mappings.model');

const PAYLOAD = {
  targets: [{
    key: 'deals',
    label: 'Deals',
    description: 'Each row is a deal.',
    fields: [{ key: 'deal_name', label: 'Deal name' }, { key: 'status', label: 'Status', required: true }],
    required_one_of: [{ fields: ['deal_name'], message: 'Pick a column for the deal name or the client name.' }]
  }],
  collections: [
    { collection_key: 'S1::Deals', source_collection_id: 'S1', source_collection_name: 'Deals', row_count: 4, columns: ['Deal', 'Status'], mapping: { target: 'deals', columns: { deal_name: 'Deal', status: 'Status' } } },
    { collection_key: 'S1::Notes', source_collection_id: 'S1', source_collection_name: 'Notes', row_count: 1, columns: ['Note'], mapping: null }
  ]
};

describe('connector collection mappings model', () => {
  test('maps targets and sheets, with each sheet\'s saved mapping as its picks', () => {
    const view = model.toPanelView(PAYLOAD);
    expect(view.targets[0]).toEqual({
      key: 'deals', label: 'Deals', description: 'Each row is a deal.',
      fields: [{ key: 'deal_name', label: 'Deal name', required: false }, { key: 'status', label: 'Status', required: true }],
      rules: ['Pick a column for the deal name or the client name.']
    });
    expect(view.sheets[0]).toMatchObject({ key: 'S1::Deals', collectionId: 'S1', collectionName: 'Deals', rowCount: 4, targetKey: 'deals', picks: { deal_name: 'Deal', status: 'Status' } });
    expect(view.sheets[1]).toMatchObject({ key: 'S1::Notes', targetKey: '', picks: {} });
  });

  test.each([
    [{ targets: [], collections: PAYLOAD.collections }],
    [{}],
    [null]
  ])('no panel when the connection offers no targets (%j)', (payload) => {
    expect(model.toPanelView(payload)).toBeNull();
  });

  test('column options start with an empty choice', () => {
    expect(model.columnOptions(['Deal', 'Status'])).toEqual([
      { value: '', label: 'Not in this sheet' }, { value: 'Deal', label: 'Deal' }, { value: 'Status', label: 'Status' }
    ]);
  });

  test('the save body keeps the sheet key as given and leaves empty picks out', () => {
    const sheet = model.toPanelView(PAYLOAD).sheets[0];
    expect(model.buildSaveBody(sheet, 'deals', { deal_name: 'Deal', status: 'Status', email: '', phone: null })).toEqual({
      source_collection_id: 'S1', source_collection_name: 'Deals', target: 'deals', columns: { deal_name: 'Deal', status: 'Status' }
    });
    expect(model.buildRemoveBody(sheet)).toEqual({ source_collection_id: 'S1', source_collection_name: 'Deals' });
  });
});
