/**
 * Feature switches for the signed-in user's firm (GET /api/v1/config/features
 * -> { status, features: { value_mappings, ... } }), read once per page and
 * cached. Engagement letters and payment schedules are not switches: every
 * firm has them. isOn(name) is true,
 * false, or null when unknown (the list could not be read, or not yet), so a
 * screen can fall back to its own route answering 404.
 *
 * Loaded as a plain script (window.LanaFeatures) and required by Jest.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LanaFeatures = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var features = null;
  var pending = null;

  function load(client) {
    if (pending) return pending;
    if (!client || typeof client.getFeatures !== 'function') return Promise.resolve(null);
    pending = Promise.resolve().then(function () { return client.getFeatures({ quietStatuses: [401, 403, 404] }); })
      .then(function (response) {
        var body = response && response.data && response.data.features ? response.data : response;
        features = body && body.features && typeof body.features === 'object' ? body.features : null;
        return features;
      }, function () {
        features = null;
        return null;
      });
    return pending;
  }

  function isOn(name) {
    if (!features || !Object.prototype.hasOwnProperty.call(features, name)) return null;
    return features[name] === true;
  }

  return { load: load, isOn: isOn };
});
