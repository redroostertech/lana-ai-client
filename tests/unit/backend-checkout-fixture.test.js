'use strict';

// The backend contract fixture: with no backend checkout it skips locally
// but fails loudly in CI, so a missing backend never passes as green.

const path = require('path');

function load(env) {
  const saved = { LANA_BACKEND_DIR: process.env.LANA_BACKEND_DIR, CI: process.env.CI };
  process.env.LANA_BACKEND_DIR = path.join(__dirname, 'no-such-backend');
  if (env.CI) { process.env.CI = env.CI; } else { delete process.env.CI; }
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    let found;
    jest.isolateModules(() => { found = require('../fixtures/backend-checkout.js').findBackend(['src/index.js']); });
    return found;
  } finally {
    warn.mockRestore();
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) { delete process.env[key]; } else { process.env[key] = value; } }
  }
}

test('locally a missing backend skips the suite', () => {
  expect(load({}).describe).toBe(describe.skip);
});

test('in CI a missing backend is a failing suite, not a skip (control: locally it skips)', () => {
  const found = load({ CI: 'true' });
  expect(found.dir).toBeNull();
  expect(found.describe).not.toBe(describe.skip);
  expect(found.describe).not.toBe(describe);
});

test('CI=false and CI=0 count as unset (control: CI=1 counts as set)', () => {
  expect(load({ CI: 'false' }).describe).toBe(describe.skip);
  expect(load({ CI: '0' }).describe).toBe(describe.skip);
  expect(load({ CI: '1' }).describe).not.toBe(describe.skip);
});

test('npm run test:ci sets CI explicitly, on every platform', () => {
  const pkg = require('../../package.json');
  const fs = require('fs');
  expect(pkg.scripts['test:ci']).toBe('node scripts/test-ci.js');
  const runner = fs.readFileSync(path.join(__dirname, '../../scripts/test-ci.js'), 'utf8');
  expect(runner).toMatch(/process\.env\.CI = 'true'/);
});

describe('a found checkout is hermetic: backend code cannot reach a database', () => {
  const fs = require('fs');
  const os = require('os');
  // A tiny backend: a repository that queries and swallows the error (as the
  // matter makeups service did), one that goes through db.postgres, and a
  // module that never touches the database.
  // Each folder is its own backend, so a mock registered for one cannot
  // stand in for another (jest keeps doMock registrations across isolateModules).
  const makeBackend = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backend-checkout-'));
    const write = (relative, text) => {
      fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
      fs.writeFileSync(path.join(dir, relative), text);
    };
    write('src/shared/database/index.js', "module.exports = { postgres: require('./postgres.client') };");
    write('src/shared/database/postgres.client.js', "module.exports = { query: () => { throw new Error('a real database'); } };");
    write('src/repositories/swallowing.repository.js', "const { postgres } = require('../shared/database');\n"
      + "module.exports = { list: async () => { try { return await postgres.query('SELECT 1'); } catch (e) { return []; } } };");
    write('src/repositories/direct.repository.js', "const postgres = require('../shared/database/postgres.client');\n"
      + "module.exports = { one: () => postgres.query('SELECT 1') };");
    write('src/services/words.js', "module.exports = { hello: (name) => 'Hello ' + name };");
    return dir;
  };
  const backend = makeBackend();
  const foundBackend = makeBackend();
  afterAll(() => [backend, foundBackend].forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

  const load = () => {
    let out;
    jest.isolateModules(() => {
      const { hermeticDatabase } = require('../fixtures/backend-checkout.js');
      const guard = hermeticDatabase((relative) => path.join(backend, relative), { failAfterAll: false });
      out = { guard, load: (relative) => require(path.join(backend, relative)) };
    });
    return out;
  };

  test('a query the backend swallows is still recorded, naming the file that made it', async () => {
    const { guard, load: req } = load();
    await expect(req('src/repositories/swallowing.repository.js').list()).resolves.toEqual([]);
    expect(guard.reached).toEqual([expect.stringMatching(/src\/shared\/database\.postgres\.query from .*swallowing\.repository\.js/)]);
  });

  test('a direct postgres.client query throws and is recorded', () => {
    const { guard, load: req } = load();
    expect(() => req('src/repositories/direct.repository.js').one()).toThrow('[backend contract] The suite reached the database');
    expect(guard.reached).toEqual([expect.stringContaining('direct.repository.js')]);
  });

  describe('findBackend makes every found checkout hermetic, as the contract suites call it', () => {
    let checkout;
    const saved = process.env.LANA_BACKEND_DIR;
    process.env.LANA_BACKEND_DIR = foundBackend;
    try {
      jest.isolateModules(() => { checkout = require('../fixtures/backend-checkout.js').findBackend(['src/services/words.js']); });
    } finally {
      if (saved === undefined) { delete process.env.LANA_BACKEND_DIR; } else { process.env.LANA_BACKEND_DIR = saved; }
    }

    test('its database modules are stand-ins (control: a module outside the database loads as written)', () => {
      expect(checkout.dir).toBe(foundBackend);
      // The stand-in has no keys of its own; the real module has query.
      expect(Object.keys(checkout.require('src/shared/database/postgres.client.js'))).toEqual([]);
      expect(Object.keys(checkout.require('src/services/words.js'))).toEqual(['hello']);
    });
  });

  test('control: code that never touches the database runs and records nothing', () => {
    const { guard, load: req } = load();
    expect(req('src/services/words.js').hello('Ann')).toBe('Hello Ann');
    expect(guard.reached).toEqual([]);
  });
});
