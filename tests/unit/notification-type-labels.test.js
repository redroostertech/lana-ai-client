/**
 * Notification type labels and failure styling.
 *
 * The backend sends `approval_resume_failed` when an approved action could
 * not be completed. The client showed the raw identifier (for example in the
 * notifications page type filter, which labels types through
 * LanaDisplay.machineIdentifierToLabel). These tests run the REAL
 * js/notifications.js in a vm sandbox (per repo convention we avoid jsdom).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../..');

function loadNotifications() {
  const source = fs.readFileSync(path.join(ROOT, 'src/js/notifications.js'), 'utf8');
  const storage = new Map();
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: { getElementById: () => null, addEventListener() {} },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    clearInterval() {},
    Date,
    JSON,
    Promise,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'notifications.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/js/lex/lex.icons.js'), 'utf8'), sandbox);
  return sandbox;
}

const app = loadNotifications();

describe('LanaDisplay notification type labels', () => {
  const display = app.LanaDisplay;

  test.each([
    ['approval_requested', 'Approval requested'],
    ['approval_escalated', 'Approval escalated'],
    ['approval_reminder', 'Approval reminder'],
    ['approval_decided', 'Approval decided'],
    ['approval_resume_failed', 'Approval could not be completed'],
  ])('%s is labeled "%s"', (type, label) => {
    expect(display.machineIdentifierToLabel(type)).toBe(label);
    expect(display.formatText(type)).toBe(label);
  });

  test('unknown types still pass through unchanged', () => {
    expect(display.machineIdentifierToLabel('some_future_type')).toBe('some_future_type');
  });
});

describe('shared notification styles for the bell, page and popups', () => {
  test.each([
    ['approval_resume_failed', 'error', 'alert-circle'],
    ['automation_run_failed', 'error', 'alert-circle'],
    ['agent_run_failed', 'error', 'alert-circle'],
    ['agent_run_succeeded', 'success', 'check'],
    ['automation_run_succeeded', 'success', 'check']
  ])('%s uses the %s style and %s icon', (type, tone, icon) => {
    const detail = app.LanaNotifications.describe({ type });
    expect(detail.type).toBe(tone);
    expect(detail.icon).toBe(String(app.Lex.Icons[icon]));
  });
});

test('group by type and matter across different resource shapes, keeping unrelated alerts separate', () => {
  const messages = [
    { id: 1, type: 'comment_mention', matter_id: 'A' },
    { id: 2, type: 'comment_mention', metadata: { matter_id: 'B' } },
    { id: 3, type: 'comment_mention', action_url: '/matters/A/documents/3' },
    { id: 4, type: 'task_due', resource_type: 'matter', resource_id: 'A' },
    { id: 5, type: 'info', title: 'One' },
    { id: 6, type: 'info', title: 'Two' }
  ];
  const groups = app.LanaNotifications.groups(messages);
  expect(Array.from(groups.values(), items => items.map(n => n.id))).toEqual([[1,3],[2],[4],[5],[6]]);
});
