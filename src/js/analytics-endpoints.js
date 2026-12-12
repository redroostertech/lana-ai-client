// lana-client/src/js/analytics-endpoints.js
/**
 * Paths for client event logging (js/analytics.js).
 *
 * Core mounts its analytics routes at /api/analytics (LANA-AI src/index.js,
 * services/processor/routes/analytics.routes.js): POST /events/batch (JWT in
 * the Authorization header) and POST /events/beacon (token in the body, for
 * navigator.sendBeacon on page unload). There is no /api/processor/analytics
 * mount, so the old paths never reached a route.
 */
(function (global) {
  'use strict';

  var ANALYTICS_EVENTS_BASE = '/api/analytics/events';
  var KINDS = { batch: true, beacon: true };

  function analyticsEventsPath(kind) {
    if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) {
      throw new TypeError('Unknown analytics events endpoint: ' + kind);
    }
    return ANALYTICS_EVENTS_BASE + '/' + kind;
  }

  // sendBeacon cannot go through the API helper, so it needs an absolute URL
  // when the API lives on another origin (window.api.baseUrl).
  function analyticsBeaconUrl(baseUrl) {
    var path = analyticsEventsPath('beacon');
    return baseUrl ? String(baseUrl) + path : path;
  }

  var api = {
    analyticsEventsPath: analyticsEventsPath,
    analyticsBeaconUrl: analyticsBeaconUrl
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.AnalyticsEndpoints = api;
  }
})(typeof window !== 'undefined' ? window : this);
