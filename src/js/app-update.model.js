/**
 * The required update page (app-update.html): its words from the app updater's state
 * (electron-updater-custom.js). Pure, so it is unit tested; the page controller is
 * js/pages/app-update.js.
 */
(function (global) {
  'use strict';

  /**
   * @param {object|null} state  { phase, version, percent, error, rollback }
   * @returns {{ title: string, summary: string, percent: number, showProgress: boolean,
   *            detail: string, tone: string, canRetry: boolean, mark: string }}
   */
  function requiredView(state) {
    var s = state || {};
    var version = s.version ? 'version ' + s.version : 'the new version';
    var view = {
      title: 'LANA needs to update',
      summary: 'Your organization requires ' + version + ' of LANA. It downloads now and LANA restarts by itself to finish.',
      percent: Math.max(0, Math.min(100, Math.round(Number(s.percent) || 0))),
      showProgress: true,
      detail: '',
      tone: '',
      canRetry: false,
      mark: 'spinner',
    };
    if (s.phase === 'error' && s.installBlocked) {
      // Two restarts did not install it: LANA stops restarting and says who can help.
      view.title = 'LANA could not install the update';
      view.summary = 'Your organization requires ' + version + ' of LANA. LANA stopped trying to install it by itself.';
      view.showProgress = false;
      view.detail = s.error || '';
      view.tone = 'error';
      view.mark = 'idle';
      return view;
    }
    if (s.phase === 'error') {
      view.showProgress = false;
      view.detail = s.error || 'LANA could not download the update.';
      view.tone = 'error';
      view.canRetry = true;
      view.mark = 'idle';
      return view;
    }
    if (s.phase === 'ready') {
      view.title = 'Installing the update';
      view.percent = 100;
      view.detail = 'LANA is restarting to install ' + version + '.';
      return view;
    }
    view.detail = 'Downloading ' + version + ' (' + view.percent + '%)';
    return view;
  }

  var api = { requiredView: requiredView };
  global.LanaAppUpdateView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
