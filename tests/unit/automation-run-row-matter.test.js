const fs = require('fs');
const path = require('path');

const Q = require(path.join(__dirname, '../../src/automation/js/shared/table-queries.js'));

// 2026-12-08 demo 08: the organization-wide Extract Key Dates recipe ran on
// Jordan's upload, and Run History showed a dash in the Matter column.
describe('automation run row matter', () => {
  test('an organization-wide automation that ran on a matter shows that matter', () => {
    expect(Q.runRowMatter({
      client_matter_id: 'matter-uuid-1',
      matter_name: 'Jordan Ellis - Estate Planning'
    }, 'organization')).toEqual({ matter: 'matter-uuid-1', matter_name: 'Jordan Ellis - Estate Planning' });
  });

  test('a matter-scoped automation can name its matter only in its config', () => {
    expect(Q.runRowMatter({ automation_config: { scope: { matter_id: 'm-2' } } }, 'matter').matter).toBe('m-2');
    expect(Q.runRowMatter({ automation_config: { scope: { matter_id: 'm-2' } } }, 'organization').matter).toBe('');
  });

  test('a run on no matter keeps an empty matter', () => {
    expect(Q.runRowMatter({}, 'organization')).toEqual({ matter: '', matter_name: '' });
  });

  test('Run History rows take their matter from runRowMatter', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/automation/js/views/runs.js'), 'utf8');
    expect(src).toMatch(/Queries\(\)\.runRowMatter\(run, scope\.type\)/);
    expect(src).toMatch(/matter: runMatter\.matter,/);
  });
});
