/**
 * Run alerts (automation_run_* and agent_run_*, in app only): the Lex
 * notification panel opens the run in its app from action_url or, when a
 * row has none, from its resource. Runs
 * the REAL shared resolver in a vm sandbox (no jsdom, per repo convention).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../..');
const RUN = '66666666-6666-4666-8666-666666666666';

function loadResolver() {
  const source = fs.readFileSync(path.join(ROOT, 'src/js/notifications.js'), 'utf8');
  const sandbox = { document: { addEventListener() {} } };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'notifications.js' });
  return sandbox.LanaNotifications.resolveTarget;
}

describe('Shared notification destinations', () => {
  const resolve = loadResolver();

  test.each(['javascript:alert(1)', 'java\nscript:alert(1)', '//example.test/example.html'])(
    'rejects remote or executable destinations %s', action_url => {
      expect(resolve({action_url})).toBeNull();
    }
  );

  test.each([
    [{ type: 'automation_run_failed', action_url: `automation/index.html#run/${RUN}`, resource_type: 'automation_run', resource_id: RUN }, `automation/index.html#run/${RUN}`],
    [{ type: 'agent_run_succeeded', action_url: `agents/index.html#run/${RUN}`, resource_type: 'agent_run', resource_id: RUN }, `agents/index.html#run/${RUN}`],
    [{ type: 'automation_run_succeeded', action_url: null, resource_type: 'automation_run', resource_id: RUN }, `automation/index.html#run/${RUN}`],
    [{ type: 'agent_run_failed', action_url: '', resource_type: 'agent_run', resource_id: RUN }, `agents/index.html#run/${RUN}`]
  ])('opens the run: %p', (notification, href) => {
    expect(resolve(notification)).toBe(href);
  });

  test('control: a row with no run and no link still goes nowhere', () => {
    expect(resolve({ type: 'agent_run_failed', action_url: '', resource_type: 'agent_run', resource_id: '' })).toBeNull();
  });
});
