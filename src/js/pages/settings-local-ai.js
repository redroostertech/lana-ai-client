/**
 * Settings > AI > "Use this computer for AI" (electron-local-ai-switch.js through
 * window.electronAPI.localAi). Turning it on runs at once. Turning it off first asks, and offers
 * to delete the model files with the space that frees. While it is off, the chat model controls
 * are hidden (settings-capabilities.css .sv2-cap--local-ai-off).
 * Words come from settings-local-ai.model.js.
 */
(function () {
  'use strict';

  function boot() {
    var api = window.electronAPI && window.electronAPI.localAi;
    var M = window.LanaLocalAiSettings;
    var box = document.getElementById('sv2-local-ai');
    if (!api || !M || !box) return;

    var cap = document.getElementById('sv2-cap');
    var toggle = document.getElementById('sv2-local-ai-toggle');
    var confirmBox = document.getElementById('sv2-local-ai-confirm');
    var deleteBox = document.getElementById('sv2-local-ai-delete');
    var deleteNote = document.getElementById('sv2-local-ai-delete-note');
    var sharedNote = document.getElementById('sv2-local-ai-shared-note');
    var offBtn = document.getElementById('sv2-local-ai-off');
    var cancelBtn = document.getElementById('sv2-local-ai-cancel');
    var status = document.getElementById('sv2-local-ai-status');
    var retryRow = document.getElementById('sv2-local-ai-retry-row');
    var retryBtn = document.getElementById('sv2-local-ai-retry');

    document.getElementById('sv2-local-ai-name').textContent = M.NAME;
    document.getElementById('sv2-local-ai-description').textContent = M.DESCRIPTION;

    var last = null;
    var deleteChosen = false;

    function setChecked(checked) {
      if (checked) toggle.setAttribute('checked', '');
      else toggle.removeAttribute('checked');
      toggle.checked = checked;
    }

    function render(state) {
      if (!state) return;
      last = state;
      var view = M.switchView(state);
      // While asking about off, the switch stays on until the person confirms.
      setChecked(confirmBox.hidden ? view.checked : true);
      if (view.disabled) toggle.setAttribute('disabled', '');
      else toggle.removeAttribute('disabled');
      status.textContent = view.status;
      status.setAttribute('data-tone', view.tone);
      box.setAttribute('aria-busy', view.busy ? 'true' : 'false');
      retryRow.hidden = !view.showRetry;
      if (cap) cap.classList.toggle('sv2-cap--local-ai-off', !state.enabled);
      box.hidden = false;
    }

    function showConfirm() {
      deleteChosen = false;
      deleteBox.removeAttribute('checked');
      deleteBox.hidden = true;
      deleteNote.hidden = true;
      sharedNote.hidden = true;
      confirmBox.hidden = false;
      setChecked(true);
      api.getDiskUse().then(function (result) {
        var choice = M.offChoice(result && result.success ? result.diskUse : null);
        if (!choice.canDelete) return;
        deleteBox.setAttribute('label', choice.deleteLabel);
        deleteBox.hidden = false;
        deleteNote.textContent = choice.note;
        deleteNote.hidden = false;
        if (choice.sharedNote) {
          sharedNote.textContent = choice.sharedNote;
          sharedNote.hidden = false;
        }
      }).catch(function () {});
    }

    function hideConfirm() {
      confirmBox.hidden = true;
      if (last) render(last);
    }

    function send(options) {
      return api.set(options).then(function (result) {
        if (result && result.success) render(result.state);
        else if (result && result.error) {
          status.textContent = result.error.message;
          status.setAttribute('data-tone', 'error');
        }
      });
    }

    toggle.addEventListener('lex-change', function (event) {
      var value = Boolean(event.detail && event.detail.value);
      if (value) {
        hideConfirm();
        send({ enabled: true });
      } else {
        showConfirm();
      }
    });
    deleteBox.addEventListener('lex-change', function (event) {
      deleteChosen = Boolean(event.detail && event.detail.value);
    });
    offBtn.addEventListener('click', function () {
      confirmBox.hidden = true;
      send({ enabled: false, deleteModels: deleteChosen });
    });
    cancelBtn.addEventListener('click', hideConfirm);
    retryBtn.addEventListener('click', function () {
      api.retry().then(function (result) { if (result && result.success) render(result.state); });
    });

    api.onStateChanged(render);
    api.getState().then(function (result) { if (result && result.success) render(result.state); }).catch(function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
