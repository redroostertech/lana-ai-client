'use strict';

// Client event logging must reach the routes Core actually mounts:
// app.use('/api/analytics', analyticsRoutes) with POST /events/batch and
// POST /events/beacon. /api/processor/analytics is not mounted.
const fs = require('fs');
const path = require('path');
const { analyticsEventsPath, analyticsBeaconUrl } = require('../../src/js/analytics-endpoints');

describe('analytics event endpoints', () => {
  test.each([
    ['batch', '/api/analytics/events/batch'],
    ['beacon', '/api/analytics/events/beacon'],
  ])('%s maps to the Core route', (kind, expected) => {
    expect(analyticsEventsPath(kind)).toBe(expected);
  });

  test('an unknown kind is refused rather than guessed', () => {
    expect(() => analyticsEventsPath('events')).toThrow(TypeError);
  });

  test.each([
    [undefined, '/api/analytics/events/beacon'],
    ['', '/api/analytics/events/beacon'],
    ['https://lana.local:8080', 'https://lana.local:8080/api/analytics/events/beacon'],
  ])('beacon URL with base %p', (baseUrl, expected) => {
    expect(analyticsBeaconUrl(baseUrl)).toBe(expected);
  });

  test('analytics.js sends through the helper and no longer names the unmounted prefix', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../src/js/analytics.js'), 'utf8');
    expect(source).not.toContain('/api/processor/analytics');
    expect(source).toContain("AnalyticsEndpoints.analyticsEventsPath('batch')");
    expect(source).toContain('AnalyticsEndpoints.analyticsBeaconUrl(');
  });

  test.each(['src/matters.html', 'src/workspaces.html'])('%s loads the helper before analytics.js', (page) => {
    const html = fs.readFileSync(path.join(__dirname, '../..', page), 'utf8');
    const helper = html.indexOf('js/analytics-endpoints.js');
    expect(helper).toBeGreaterThan(-1);
    expect(helper).toBeLessThan(html.indexOf('js/analytics.js'));
  });
});
