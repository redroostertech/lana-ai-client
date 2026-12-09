/**
 * Share Document offers the firm's people to choose from (name with email),
 * not a bare text box asking for an email.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../src/js/file-editor.js'), 'utf8');
const start = source.indexOf('  async function loadSharePeopleOptions(file)');
const end = source.indexOf('  async function loadShareWorkspaceOptions(file)');

function load(people) {
  const select = { options: null, placeholder: '', disabled: true };
  // eslint-disable-next-line no-new-func
  const loader = new Function('el', 'mentionPeople', source.slice(start, end) + '\nreturn loadSharePeopleOptions;')(
    () => select,
    () => (people instanceof Error ? Promise.reject(people) : Promise.resolve(people))
  );
  return { loader, select };
}

describe('File Editor: Share Document people picker', () => {
  test('the dialog uses a searchable people list, not a raw email input', () => {
    expect(start).toBeGreaterThan(0);
    expect(source).toContain('<lex-select id="officeSharePerson" label="Person" searchable');
    expect(source).not.toContain('officeShareUserQuery');
  });

  test('lists each person by name with their email, and enables the list', async () => {
    const { loader, select } = load([{ id: 'u-morgan', label: 'Morgan Park', email: 'morgan@example.test' }]);
    await loader({ id: 'doc' });
    expect(select.options).toEqual([{ value: 'u-morgan', label: 'Morgan Park', description: 'morgan@example.test' }]);
    expect(select.disabled).toBe(false);
    expect(select.placeholder).toBe('Choose a person');
  });

  test('says so when the directory cannot be read', async () => {
    const { loader, select } = load(new Error('offline'));
    await loader({ id: 'doc' });
    expect(select.disabled).toBe(true);
    expect(select.placeholder).toBe('People unavailable');
  });
});

describe('File Editor: granting access to a chosen person', () => {
  const fnStart = source.indexOf('  async function addCollaboratorFromQuery(file, query, permissions)');
  const fnEnd = source.indexOf('  async function addWorkspaceCollaborator(file, workspaceId, permissions)');

  test('a person chosen from the list (their id) is granted without a text search', async () => {
    const MORGAN = '65c06408-9d1b-4f5a-b8ce-5eda2df119ba';
    const searches = [];
    const added = [];
    const window = { api: { searchMentions: (args) => { searches.push(args.q); return Promise.resolve({}); } } };
    // eslint-disable-next-line no-new-func
    const add = new Function('window', 'collectMentionUsers', 'collaborationApi', 'officeRealDocumentId', 'loadRemoteWorkflows', 'toast',
      source.slice(fnStart, fnEnd) + '\nreturn addCollaboratorFromQuery;')(
      window,
      () => [{ id: MORGAN, email: 'morgan@example.test', label: 'Morgan Park' }, { id: 'other', email: 'r@example.test', label: 'Riley Chen' }],
      () => ({ addCollaborator: (doc, body) => { added.push(body); return Promise.resolve({}); } }),
      () => 'doc-1',
      () => Promise.resolve(),
      () => {}
    );
    await add({ matterId: 'm-1' }, MORGAN, ['write']);
    expect(searches).toEqual(['']);
    expect(added).toEqual([{ user_id: MORGAN, permissions: ['write'] }]);
  });
});

describe('File Editor: document access reads in plain words', () => {
  test('the access chip and activity say Can edit / can now edit, not write', () => {
    expect(source).toContain("var accessLabel = permissions === 'write' || permissions === 'admin' ? 'Can edit' : 'Can view';");
    expect(source).toContain("' can now edit.' : ' can now view.'");
    expect(source).not.toContain("' was granted ' + permission + ' access.'");
  });
});
