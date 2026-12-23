/**
 * Sign-in types a connector package offers, and which one a source starts on.
 *
 * Pure: reads the catalog package and the saved config, no DOM, no network.
 * Loaded as a browser global (window.LanaConnectorAuthModes) by
 * connector-viewer.html and as a CommonJS module for Jest. The backend
 * resolves the type for real (auth-config.utils resolveEffectiveAuthConfig).
 */
(function (global) {
  'use strict';

  function normalizeAuthType(value) {
    return String(value || '').trim().toLowerCase();
  }

  /** The API key half of an oauth2_or_api_key package, with its form fields. */
  function apiKeyConfig(catalog) {
    const auth = catalog.auth;
    const block = { ...auth.api_key, type: 'api_key' };
    if (Array.isArray(block.fields) && block.fields.length) return block;
    if (Array.isArray(auth.fields) && auth.fields.length) return { ...block, fields: auth.fields };
    const name = block.api_key_field || 'api_key';
    const configuration = catalog.configuration || {};
    const declared = [...(configuration.required_fields || []), ...(configuration.optional_fields || [])]
      .find((field) => field && field.name === name);
    return declared ? { ...block, fields: [declared] } : block;
  }

  /** @returns {Array<{type: string, config: Object, source: string}>} in order of preference */
  function listAuthModes(catalog) {
    const auth = (catalog && catalog.auth) || {};
    const modes = [];
    const seen = new Set();
    const addMode = (type, config, source) => {
      const normalizedType = normalizeAuthType(type || config?.type);
      if (!normalizedType || seen.has(normalizedType)) return;
      seen.add(normalizedType);
      modes.push({ type: normalizedType, config: config || {}, source: source || 'primary' });
    };

    if (normalizeAuthType(auth.type) === 'oauth2_or_api_key' && auth.oauth2 && auth.api_key) {
      const addOAuth = () => addMode('oauth2', { ...auth.oauth2, type: 'oauth2' }, 'oauth2_or_api_key.oauth2');
      const addKey = () => addMode('api_key', apiKeyConfig(catalog), 'oauth2_or_api_key.api_key');
      (normalizeAuthType(auth.primary) === 'api_key' ? [addKey, addOAuth] : [addOAuth, addKey]).forEach((add) => add());
      return modes;
    }

    addMode(auth.type, auth, 'primary');

    if (auth.oauth2_alternative && auth.oauth2_alternative.enabled !== false) {
      addMode(auth.oauth2_alternative.type || 'oauth2', {
        ...auth.oauth2_alternative,
        type: 'oauth2'
      }, 'oauth2_alternative');
    }

    if (auth.oauth2_fallback) {
      addMode(auth.oauth2_fallback.type || 'oauth2', {
        ...auth.oauth2_fallback,
        type: normalizeAuthType(auth.oauth2_fallback.type || 'oauth2') || 'oauth2'
      }, 'oauth2_fallback');
    }

    return modes;
  }

  /**
   * The type a source starts on: the one it recorded; else the API key when
   * an oauth2_or_api_key source already holds one (saving must not move a
   * working connection to OAuth); else the package's first type.
   */
  function defaultAuthModeType(catalog, config) {
    const modes = listAuthModes(catalog);
    const saved = normalizeAuthType(config && config.auth_type);
    if (saved && modes.some((mode) => mode.type === saved)) return saved;

    const keyMode = modes.find((mode) => mode.source === 'oauth2_or_api_key.api_key');
    if (keyMode && config && config[`${keyMode.config.api_key_field || 'api_key'}_configured`]) return 'api_key';

    return modes[0] ? modes[0].type : '';
  }

  /** The firm's own app connects directly (connect-server), with no browser sign-in. */
  function connectsWithoutSignIn(mode) {
    return Boolean(mode) && mode.type === 'oauth2' && normalizeAuthType(mode.config.grant_type) === 'client_credentials';
  }

  const api = { normalizeAuthType, listAuthModes, defaultAuthModeType, connectsWithoutSignIn };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.LanaConnectorAuthModes = api;
})(typeof window !== 'undefined' ? window : this);
