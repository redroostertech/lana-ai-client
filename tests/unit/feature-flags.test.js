'use strict';

/**
 * Feature switches (GET /api/v1/config/features), cached per page: every
 * engagement letter, payment schedule and value mapping screen asks here
 * instead of probing a route.
 */
const path = require('path');

const fresh = () => { jest.resetModules(); return require(path.join(__dirname, '../../src/js/shared/feature-flags.js')); };

test('asks once per page and answers per feature', async () => {
  const F = fresh();
  const api = { getFeatures: jest.fn(() => Promise.resolve({ status: 'success', features: { engagement_letters: true, payment_schedules: false, value_mappings: true } })) };
  expect(F.isOn('engagement_letters')).toBeNull();
  await F.load(api);
  await F.load(api);
  expect(api.getFeatures).toHaveBeenCalledTimes(1);
  expect(F.isOn('engagement_letters')).toBe(true);
  expect(F.isOn('payment_schedules')).toBe(false);
  expect(F.isOn('unknown_flag')).toBeNull();
});

test('the data envelope works too', async () => {
  const F = fresh();
  await F.load({ getFeatures: () => Promise.resolve({ data: { features: { payment_schedules: true } } }) });
  expect(F.isOn('payment_schedules')).toBe(true);
});

test('when the switch list cannot be read, every answer stays unknown (screens fall back to the routes)', async () => {
  const F = fresh();
  const features = await F.load({ getFeatures: () => Promise.reject(Object.assign(new Error('nf'), { status: 404 })) });
  expect(features).toBeNull();
  expect(F.isOn('engagement_letters')).toBeNull();
});

test('api.getFeatures reads GET /api/v1/config/features', () => {
  const src = require('fs').readFileSync(path.join(__dirname, '../../src/js/api.js'), 'utf8');
  expect(src).toContain("return this.get('/api/v1/config/features', options || {});");
});
