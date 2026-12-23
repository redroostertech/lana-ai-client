/**
 * A chat that needs the AI on this computer while "Use this computer for AI" is off
 * (electron-local-ai-switch.js). A matter set to keep its AI on this computer (local_only), or
 * kept inside the firm with no firm AI server, cannot go anywhere else, so the engine refuses it
 * (LANA-AI MatterAiPolicyLocalModelError: LOCAL_MODEL_UNAVAILABLE with the operator action
 * start_local_model; offline: OFFLINE_LOCAL_MODEL_UNAVAILABLE). Then chat offers
 * "Turn on and retry": it turns the local AI on, waits until it is ready, and sends again.
 * Pure, no DOM.
 *
 * window.LexLocalAiRecovery (browser) / module.exports (tests).
 */
(function (global) {
  'use strict';

  var CODES = { LOCAL_MODEL_UNAVAILABLE: true, OFFLINE_LOCAL_MODEL_UNAVAILABLE: true };
  var LABEL = 'Turn on and retry';
  var MESSAGE = 'This needs the AI on this computer, and "Use this computer for AI" is off. Turn it on to continue. LANA may need to download its model first.';

  function actionsOf(failure) {
    var d = failure && failure.details;
    var list = d && (d.operator_actions || d.operatorActions || (d.extra && d.extra.operator_actions));
    return Array.isArray(list) ? list : [];
  }

  function codeOf(failure) {
    if (!failure) return null;
    var d = failure.details || {};
    return failure.code || d.code || (d.extra && d.extra.code) || null;
  }

  /**
   * @param {Object} failure - lex-chat's failure ({ code, details })
   * @param {{ enabled: boolean }|null} localAiState - electronAPI.localAi.getState().state, null when unknown
   * @returns {boolean} chat should offer "Turn on and retry"
   */
  function offersTurnOn(failure, localAiState) {
    if (!localAiState || localAiState.enabled !== false) return false;
    return Boolean(CODES[codeOf(failure)]) || actionsOf(failure).indexOf('start_local_model') !== -1;
  }

  /** The switch has finished turning on: ready to send again, still working, or failed. */
  function turnOnOutcome(state) {
    if (!state || !state.enabled) return 'failed';
    if (state.phase === 'on') return 'ready';
    if (state.phase === 'failed') return 'failed';
    return 'working';
  }

  var api = { LABEL: LABEL, MESSAGE: MESSAGE, offersTurnOn: offersTurnOn, turnOnOutcome: turnOnOutcome };
  global.LexLocalAiRecovery = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
