/**
 * "Restart to update" (updates contract section 6): when the app updater has downloaded a
 * version (electron-updater-custom.js, phase ready), the app shell shows this banner with
 * Restart now and Later. Later hides it until LANA starts again; the update still installs
 * the next time LANA quits, or overnight when the computer is idle. A required version is
 * the update page instead (app-update.html), so it never shows here.
 *
 * Loaded by lex-app (_mountAppUpdate) as a classic script, and under Jest.
 */
(function (global) {
  'use strict';

  if (global.LanaAppUpdateBanner) {
    if (typeof module !== 'undefined' && module.exports) module.exports = global.LanaAppUpdateBanner;
    return;
  }

  /**
   * @param {object|null} state            the updater state
   * @param {string|null} dismissedVersion  the version Later was pressed for
   * @returns {{ visible: boolean, message: string }}
   */
  function bannerView(state, dismissedVersion) {
    var s = state || {};
    if (s.phase !== 'ready' || s.required || !s.version || s.version === dismissedVersion) {
      return { visible: false, message: '' };
    }
    return { visible: true, message: 'LANA ' + s.version + ' is ready. Restart to update.' };
  }

  function render(doc, view, actions) {
    var banner = doc.getElementById('lana-app-update-banner');
    if (!banner) {
      banner = doc.createElement('div');
      banner.id = 'lana-app-update-banner';
      banner.className = 'lana-app-update-banner';
      banner.setAttribute('role', 'status');
      banner.setAttribute('aria-live', 'polite');
      var text = doc.createElement('span');
      text.className = 'lana-app-update-banner__text';
      var later = doc.createElement('lex-btn');
      later.className = 'lana-app-update-banner__later';
      later.setAttribute('variant', 'ghost');
      later.setAttribute('size', 'sm');
      later.setAttribute('label', 'Later');
      later.addEventListener('click', actions.later);
      var restart = doc.createElement('lex-btn');
      restart.className = 'lana-app-update-banner__restart';
      restart.setAttribute('variant', 'primary');
      restart.setAttribute('size', 'sm');
      restart.setAttribute('label', 'Restart now');
      restart.addEventListener('click', actions.restart);
      banner.appendChild(text);
      banner.appendChild(later);
      banner.appendChild(restart);
      doc.body.appendChild(banner);
    }
    banner.querySelector('.lana-app-update-banner__text').textContent = view.message;
    banner.classList.toggle('lana-app-update-banner--visible', view.visible);
  }

  /**
   * Follow the updater on this page.
   * @param {object} api  window.electronAPI
   */
  function mount(api) {
    if (!api || typeof api.onAppUpdateState !== 'function') return;
    var doc = global.document;
    var dismissed = null;
    var last = null;
    var actions = {
      later: function () {
        dismissed = last && last.version;
        render(doc, bannerView(last, dismissed), actions);
      },
      restart: function () {
        api.installClientUpdate().then(function (result) {
          if (!result || !result.success) throw new Error('not ready');
        }).catch(function () {
          if (global.Lex && global.Lex.Toast) global.Lex.Toast.error('LANA could not restart to update. Try again.');
        });
      }
    };
    function update(state) {
      last = state;
      render(doc, bannerView(state, dismissed), actions);
    }
    api.onAppUpdateState(update);
    if (typeof api.getAppUpdateState === 'function') api.getAppUpdateState().then(update).catch(function () {});
  }

  var exported = { bannerView: bannerView, mount: mount };
  global.LanaAppUpdateBanner = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
