/**
 * connector-config-sections.js
 * The order of the connector viewer's Configuration form, driven only by the package's
 * fields (nothing here knows any one connector):
 *   1. "Choose what to sync": settings picked from a list after sign-in (dynamic_source).
 *   2. "Other settings": the remaining settings.
 *   3. "Your firm's own sign-in app": the credentials, collapsed once signed in. Before
 *      sign-in they come first and open, since Authorize needs them.
 * While LANA's own sign-in is used there is no credentials section, and settings only
 * a firm's own app needs (own_app_only) are hidden.
 * Michael's Google Sheets test, 2026-12-17: the pickers sat under Client ID and Client
 * Secret in a generic "Connector settings" block.
 */
(function (global) {
  'use strict';

  var CHOOSE_SECTION_ID = 'config-section-choose';

  function pickFields() {
    return global.LanaConnectorPickFields || (typeof require === 'function' ? require('./connector-pick-fields.js') : null);
  }

  /**
   * @param {Object} input
   * @param {Array} input.authFields - the sign-in app credentials of the selected mode
   * @param {Array} input.settingsFields - every other package setting
   * @param {boolean} input.usingLanaManaged - LANA's own sign-in app is used
   * @param {boolean} input.signedIn - the connection is configured and authorized
   * @returns {Array<{ key, title, description, fields, collapsed, waitingForSignIn }>}
   */
  function configSections(input) {
    var i = input || {};
    var P = pickFields();
    var usingLana = Boolean(i.usingLanaManaged);
    var signedIn = Boolean(i.signedIn);
    var settings = (i.settingsFields || []).filter(function (field) {
      return field && !P.hiddenWithLanaSignIn(field, usingLana);
    });
    var picks = settings.filter(function (field) { return P.pickSpec(field).pick; });
    var others = settings.filter(function (field) { return !P.pickSpec(field).pick; });
    var auth = usingLana ? [] : (i.authFields || []).filter(Boolean);

    var choose = picks.length ? {
      key: 'choose',
      title: 'Choose what to sync',
      description: signedIn
        ? 'Pick what LANA brings in. The lists come from the account you signed in with.'
        : 'Authorize first. The lists come from the account you sign in with.',
      fields: picks,
      collapsed: false,
      waitingForSignIn: !signedIn
    } : null;
    var rest = others.length ? {
      key: 'settings', title: 'Other settings', description: '', fields: others, collapsed: false, waitingForSignIn: false
    } : null;
    var ownApp = auth.length ? {
      key: 'own_app',
      title: 'Your firm\'s own sign-in app',
      description: signedIn
        ? 'Saved. Change these only if your firm\'s sign-in app changes.'
        : 'Enter your firm\'s sign-in app details, save, then Authorize.',
      fields: auth,
      collapsed: signedIn,
      waitingForSignIn: false
    } : null;

    var order = signedIn ? [choose, rest, ownApp] : [ownApp, choose, rest];
    return order.filter(Boolean);
  }

  var api = { configSections: configSections, CHOOSE_SECTION_ID: CHOOSE_SECTION_ID };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaConnectorConfigSections = api;
})(typeof window !== 'undefined' ? window : globalThis);
