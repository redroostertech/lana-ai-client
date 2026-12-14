/**
 * The required update page (app-update.html): follows the app updater's state and shows
 * the download until LANA restarts to install it. Words: js/app-update.model.js.
 */
(function () {
  'use strict';

  var View = window.LanaAppUpdateView;

  function el(id) {
    return document.getElementById(id);
  }

  function render(state) {
    if (!state) return;
    var view = View.requiredView(state);
    el('au-title').textContent = view.title;
    el('au-summary').textContent = view.summary;
    var progress = el('au-progress');
    progress.setAttribute('value', String(view.percent));
    progress.hidden = !view.showProgress;
    var detail = el('au-detail');
    detail.textContent = view.detail;
    if (view.tone) detail.setAttribute('data-tone', view.tone);
    else detail.removeAttribute('data-tone');
    el('au-retry').hidden = !view.canRetry;
    var mark = el('au-mark');
    if (mark.getAttribute('animation') !== view.mark) mark.setAttribute('animation', view.mark);
  }

  function boot() {
    var api = window.electronAPI;
    if (!api || !View) return;
    el('au-retry').addEventListener('click', function () {
      el('au-retry').hidden = true;
      api.checkForClientUpdates().catch(function () {});
    });
    if (typeof api.onAppUpdateState === 'function') api.onAppUpdateState(render);
    if (typeof api.getAppUpdateState === 'function') {
      api.getAppUpdateState().then(render).catch(function () {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
