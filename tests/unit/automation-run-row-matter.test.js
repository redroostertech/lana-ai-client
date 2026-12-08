const path = require('path');

const { mapRunRow } = require(path.join(__dirname, '../../src/automation/js/views/runs.js'));

// 2026-12-08 demo 08: the organization-wide Extract Key Dates recipe ran on
// Jordan's upload, and Run History showed a dash in the Matter column.
describe('automation run row matter', () => {
  test('an organization-wide automation that ran on a matter shows that matter', () => {
    const row = mapRunRow({
      execution_id: 'e1',
      automation_name: 'Document Upload: Extract Key Dates',
      scope_type: 'organization',
      client_matter_id: 'matter-uuid-1',
      matter_name: 'Jordan Ellis - Estate Planning'
    });
    expect(row.scope).toBe('organization');
    expect(row.matter).toBe('matter-uuid-1');
    expect(row.matter_name).toBe('Jordan Ellis - Estate Planning');
  });

  test('a run on no matter keeps an empty matter', () => {
    const row = mapRunRow({ execution_id: 'e2', scope_type: 'organization' });
    expect(row.matter).toBe('');
    expect(row.matter_name).toBe('');
  });
});
