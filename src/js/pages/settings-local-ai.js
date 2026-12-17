/**
 * Settings > AI > "Use this computer for AI" (electron-local-ai-switch.js through
 * window.electronAPI.localAi). The toggle is the only control. Turning it on runs at once.
 * Moving it off leaves it off and opens a confirmation modal that offers to delete the model
 * files with the space that frees; Cancel or closing the modal moves it back on. While it is off, the chat model controls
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
    var modal = document.getElementById('sv2-local-ai-modal');
    var deleteBox = document.getElementById('sv2-local-ai-delete');
    var deleteNote = document.getElementById('sv2-local-ai-delete-note');
    var sharedNote = document.getElementById('sv2-local-ai-shared-note');
    var status = document.getElementById('sv2-local-ai-status');
    var retryRow = document.getElementById('sv2-local-ai-retry-row');
    var retryBtn = document.getElementById('sv2-local-ai-retry');

    document.getElementById('sv2-local-ai-name').textContent = M.NAME;
    document.getElementById('sv2-local-ai-description').textContent = M.DESCRIPTION;
    document.getElementById('sv2-local-ai-modal-text').textContent = M.OFF_BODY;
    modal.heading = M.OFF_HEADING;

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
      setChecked(flow.shownChecked(view.checked));
      if (view.disabled) toggle.setAttribute('disabled', '');
      else toggle.removeAttribute('disabled');
      status.textContent = view.status;
      status.setAttribute('data-tone', view.tone);
      box.setAttribute('aria-busy', view.busy ? 'true' : 'false');
      retryRow.hidden = !view.showRetry;
      if (cap) cap.classList.toggle('sv2-cap--local-ai-off', !state.enabled);
      box.hidden = false;
    }

    function openPrompt() {
      deleteChosen = false;
      deleteBox.removeAttribute('checked');
      deleteBox.checked = false;
      deleteBox.hidden = true;
      deleteNote.hidden = true;
      sharedNote.hidden = true;
      modal.open = true;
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

    function send(options) {
      return api.set(options).then(function (result) {
        if (result && result.success) render(result.state);
        else if (result && result.error) {
          status.textContent = result.error.message;
          status.setAttribute('data-tone', 'error');
        }
      });
    }

    var flow = M.createOffFlow({ send: send, openPrompt: openPrompt, setChecked: setChecked });

    toggle.addEventListener('lex-change', function (event) {
      flow.toggled(Boolean(event.detail && event.detail.value));
    });
    deleteBox.addEventListener('lex-change', function (event) {
      deleteChosen = Boolean(event.detail && event.detail.value);
    });
    modal.addEventListener('lex-confirm', function () { flow.confirm(deleteChosen); });
    modal.addEventListener('lex-cancel', function () { flow.dismiss(); });
    modal.addEventListener('lex-close', function () { flow.dismiss(); });
    retryBtn.addEventListener('click', function () {
      api.retry().then(function (result) { if (result && result.success) render(result.state); });
    });

    api.onStateChanged(render);
    api.getState().then(function (result) { if (result && result.success) render(result.state); }).catch(function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
