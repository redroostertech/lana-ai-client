const fs = require('fs');
const os = require('os');
const path = require('path');
const { localAiDevEnv } = require('../../scripts/local-ai-dev');

let workspace;
beforeEach(() => { workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'lana-dev-')); });
afterEach(() => { fs.rmSync(workspace, { recursive: true, force: true }); });

function file(name) {
  const target = path.join(workspace, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, '');
  return target;
}

test.each(['client', '_worktrees/client'])('local launch from %s uses the workspace and preserves explicit settings', dir => {
  file('LANA-AI/src/engine/index.js');
  file('lana-redactor/redactor/main.py');
  file(process.platform === 'win32' ? 'venv/Scripts/uvicorn.exe' : 'venv/bin/uvicorn');
  const env = { LANA_PIP_BINARY: file('dev/lqe'), LANA_REDACTOR_VENV: path.join(workspace, 'venv') };
  expect(localAiDevEnv(path.join(workspace, dir), env)).toEqual({
    ...env, LANA_ENGINE_ROOT: path.join(workspace, 'LANA-AI'), LANA_REDACTOR_SRC: path.join(workspace, 'lana-redactor')
  });
  expect(env.LANA_ENGINE_ROOT).toBeUndefined();
});

test('never silently starts an unpinned leftover binary', () => {
  file('client/build/pip/' + (process.platform === 'win32' ? 'lqe.exe' : 'lqe'));
  expect(() => localAiDevEnv(path.join(workspace, 'client'), { LANA_ENGINE_URL: 'http://localhost:8079' })).toThrow(/pin|no build/);
});

test('external servers do not need a local build', () => {
  const env = { LANA_ENGINE_URL: 'http://localhost:8079', LANA_ENGINE_CHAT_URL: 'http://localhost:8081',
    LANA_ENGINE_EMBEDDING_URL: 'http://localhost:8082', REDACTOR_URL: 'http://localhost:8083' };
  expect(localAiDevEnv(workspace, env)).toEqual(env);
});
