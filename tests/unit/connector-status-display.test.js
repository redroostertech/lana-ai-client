'use strict';

// The dashboard's connector rows read the connections list status (LANA-AI
// connector-health.model connectionStatus): connected, reauthorization_required
// (set up before, not signed in now: Reconnect), not_connected, disconnected.
// The helpers are taken from the page source, as the task workspace tests do.
// The older connectors page (integrations/connectors.html) is inline script:
// its status styles and action label are read from its source.

const fs = require('fs');
const path = require('path');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'src/js/dashboard/dashboard.js'), 'utf8');

function helper(name) {
  const start = SOURCE.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = SOURCE.indexOf('\n  }\n', start) + 4;
  // eslint-disable-next-line no-new-func
  return new Function(`${SOURCE.slice(start, end)}\nreturn ${name};`)();
}

describe('dashboard connector status helpers', () => {
  const label = helper('connectorStatusLabel');
  const badge = helper('connectorBadgeColor');
  const dot = helper('connectorDotClass');

  test.each([
    ['connected', 'Connected', 'green', 'cc-connector-row__dot--ok'],
    ['reauthorization_required', 'Reconnect needed', 'yellow', 'cc-connector-row__dot--warn'],
    ['disconnected', 'Disconnected', 'red', 'cc-connector-row__dot--error'],
    ['active', 'active', 'gray', 'cc-connector-row__dot--idle']
  ])('%s', (status, expectedLabel, expectedBadge, expectedDot) => {
    expect([label(status), badge(status), dot(status)]).toEqual([expectedLabel, expectedBadge, expectedDot]);
  });
});

describe('connectors page (integrations/connectors.html)', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', '..', 'src/integrations/connectors.html'), 'utf8');

  test('a connection to reconnect has its own style and a Reconnect action', () => {
    expect(page).toMatch(/statusColors = \{[^}]*reauthorization_required:/);
    expect(page).toMatch(/statusIcons = \{[^}]*reauthorization_required:/);
    expect(page).toMatch(/normalizedConnector\.status === 'reauthorization_required'\) \{\s*actionBtn\.label = 'Reconnect';/);
  });
});
