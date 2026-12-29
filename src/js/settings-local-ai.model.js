/**
 * Settings > AI > "Use this computer for AI": the words and controls for every state of the
 * switch (electron-local-ai-switch.js), and the off choice with deleting the model files.
 * Pure, no DOM.
 *
 *   switchView(state)   { checked, disabled, busy, status, tone, showRetry }
 *   offChoice(diskUse)  { canDelete, deleteLabel, note, sharedNote }
 *   createOffFlow({ send, openPrompt, setChecked })  the toggle is the only control: moving it
 *                       off leaves it off and opens a confirmation modal; Turn off sends, and
 *                       Cancel or closing moves it back on.
 *   formatBytes(bytes)
 *
 * Copy rules: words a 6th grader can follow, "this computer" and never a brand of device.
 *
 * window.LanaLocalAiSettings (browser) / module.exports (tests).
 */
(function (global) {
  'use strict';

  var NAME = 'Use this computer for AI';
  var DESCRIPTION = 'When off, LANA stops the AI on this computer to free its memory and uses your organization\'s server for chat and search.';
  var BUSY = { turning_off: true, deleting: true, setting_up: true, starting: true, warming: true };

  function formatBytes(bytes) {
    var gb = (Number(bytes) || 0) / (1024 * 1024 * 1024);
    if (gb >= 1) return gb.toFixed(1) + ' GB';
    return Math.round((Number(bytes) || 0) / (1024 * 1024)) + ' MB';
  }

  function offStatus(lastDelete) {
    var base = 'Off. Chat and search use your organization\'s server.';
    if (!lastDelete) return base;
    var freed = lastDelete.removedBytes || 0;
    var kept = lastDelete.keptSharedBytes || 0;
    var line = freed > 0 ? 'Deleted the model files and freed ' + formatBytes(freed) + '.' : 'Deleted LANA\'s copy of the model files.';
    if (kept > 0) line += ' ' + formatBytes(kept) + ' stays in use because another app on this computer shares those files.';
    return base + ' ' + line;
  }

  /**
   * @param {{ enabled: boolean, phase: string, error?: Object, lastDelete?: Object }} state
   */
  function switchView(state) {
    var s = state || { enabled: true, phase: 'on' };
    var busy = Boolean(BUSY[s.phase]);
    var view = { checked: Boolean(s.enabled), disabled: busy, busy: busy, status: '', tone: 'neutral', showRetry: false };
    switch (s.phase) {
      case 'turning_off': view.status = 'Turning off. A reply being written gets to finish first.'; break;
      case 'deleting': view.status = 'Deleting the model files.'; break;
      case 'setting_up': view.status = 'Getting the AI on this computer ready. Any download shows below.'; break;
      case 'starting': view.status = 'Starting the AI on this computer.'; break;
      case 'warming': view.status = 'Warming up the AI on this computer.'; break;
      case 'off': view.status = offStatus(s.lastDelete); break;
      case 'failed':
        view.status = (s.error && s.error.message) || 'The AI on this computer could not be turned on.';
        view.tone = 'error';
        view.showRetry = Boolean(s.enabled) && !(s.error && ['offline_disabled', 'no_local_models'].includes(s.error.code));
        break;
      default: view.status = 'On. See which services are ready below.';
    }
    return view;
  }

  /**
   * What the off choice offers, from local-ai:disk-use.
   * @param {{ files: number, bytes: number, freeableBytes: number, sharedBytes: number }|null} diskUse
   */
  function offChoice(diskUse) {
    var d = diskUse || { files: 0, bytes: 0, freeableBytes: 0, sharedBytes: 0 };
    var out = { canDelete: d.files > 0, deleteLabel: '', note: '', sharedNote: '' };
    if (!out.canDelete) return out;
    out.deleteLabel = 'Also delete the model files (frees ' + formatBytes(d.freeableBytes) + ')';
    out.note = 'If you delete them, LANA downloads them again when you turn this back on.';
    if (d.sharedBytes > 0) out.sharedNote = formatBytes(d.sharedBytes) + ' of these files are shared with another app on this computer, so deleting them here does not free that space.';
    return out;
  }

  /**
   * @param {Object} deps
   * @param {(options: Object) => void} deps.send - local-ai:set
   * @param {() => void} deps.openPrompt - opens the confirmation modal
   * @param {(checked: boolean) => void} deps.setChecked - moves the toggle
   */
  function createOffFlow(deps) {
    var asking = false;
    return {
      toggled: function (value) {
        if (value) {
          asking = false;
          deps.send({ enabled: true });
          return;
        }
        asking = true;
        deps.openPrompt();
      },
      confirm: function (deleteModels) {
        if (!asking) return;
        asking = false;
        deps.send({ enabled: false, deleteModels: deleteModels === true });
      },
      dismiss: function () {
        if (!asking) return;
        asking = false;
        deps.setChecked(true);
      },
      /** While the modal asks, the toggle shows off; otherwise it follows the state. */
      shownChecked: function (stateChecked) {
        return asking ? false : stateChecked;
      }
    };
  }

  var api = { NAME: NAME, DESCRIPTION: DESCRIPTION, OFF_HEADING: 'Turn off the AI on this computer?', OFF_BODY: 'LANA stops the AI on this computer to free its memory. Chat and search use your organization\'s server.', switchView: switchView, offChoice: offChoice, createOffFlow: createOffFlow, formatBytes: formatBytes };
  global.LanaLocalAiSettings = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
