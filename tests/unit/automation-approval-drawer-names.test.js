const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The approval drawer shows people by name and the source in plain words,
// not "Unknown" and a raw ID.
const src = fs.readFileSync(path.join(__dirname, '../../src/automation/js/views/approvals.js'), 'utf8');
const start = src.indexOf('// The API sends people as');
const end = src.indexOf('// Rows keep raw values');
const sandbox = {};
vm.runInNewContext(`${src.slice(start, end).replace(/export /g, '')}\nthis.personName = personName; this.sourceLabel = sourceLabel; this.columnLabel = columnLabel;`, sandbox);

describe('approval drawer', () => {
  test('people show by name, then email', () => {
    expect(sandbox.personName({ assigned_to_first_name: 'Avery', assigned_to_last_name: 'Whitfield' }, 'assigned_to')).toBe('Avery Whitfield');
    expect(sandbox.personName({ requested_by_email: 'a@example.com' }, 'requested_by')).toBe('a@example.com');
    expect(sandbox.personName({}, 'assigned_to')).toBe('');
  });

  test('the source reads in plain words', () => {
    expect(sandbox.sourceLabel('automation_execution')).toBe('From an automation');
    expect(sandbox.sourceLabel('something_else')).toBe('');
    expect(sandbox.columnLabel('automation_execution')).toBe('Automation');
    expect(sandbox.columnLabel('automation_action')).toBe('Automation step');
  });

  test('the drawer no longer shows the raw ID or the old header copy', () => {
    expect(src).not.toContain('subtitle="${escapeAttribute(id)}"');
    expect(src).not.toContain('This queue should remain simple');
  });
});

describe('run history columns', () => {
  test('status is the second column, next to the automation name', () => {
    const runs = fs.readFileSync(path.join(__dirname, '../../src/automation/js/views/runs.js'), 'utf8');
    expect(runs).toContain("columns: ['automation_name', 'status',");
    expect(runs).toContain("labels: ['Automation', 'Status',");
  });
});
