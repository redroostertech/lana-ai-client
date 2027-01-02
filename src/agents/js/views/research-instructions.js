/* global ResearchPreview */
'use strict';

(function (global) {
  const app = global.LanaAgentsApp = global.LanaAgentsApp || {};
  const markup = `
    <section class="research-check">
      <p id="researchNotice">Send only these instructions to your LANA server for a format check. Leave out client details and secrets. This does not save or run an agent.</p>
      <p class="research-check-muted">Typed text can contain secrets. Review it before sending. This check grants no approval. Closing clears your text.</p>
      <div data-editor hidden>
        <lex-textarea label="Research instructions" rows="5" resize="false"></lex-textarea>
        <div class="research-check-actions">
          <lex-btn data-starter variant="secondary" size="sm">Use overview starter</lex-btn>
          <lex-btn data-saved variant="secondary" size="sm">Saved drafts</lex-btn>
          <span class="research-check-muted">8,192 UTF-8 bytes maximum</span>
        </div>
        <details>
          <summary>Safety and legal charter · Version 1</summary>
          <p>Manual use only within authorized firms and matters. No delegation or automatic changes. Proposals need human approval. The host checks privilege and disclosure. Verify sources and explain limits.</p>
        </details>
      </div>
      <p role="status" aria-live="polite" aria-atomic="true">Checking availability…</p>
      <div class="research-check-actions">
        <lex-btn data-close variant="secondary">Close</lex-btn>
        <lex-btn data-check variant="primary" disabled>Check instructions</lex-btn>
      </div>
    </section>`;

  app.bindResearchInstructions = function (trigger) {
    let dialog = null;
    let visibleSession;
    function sync() {
      if (!ResearchPreview.offered(global.api)) visibleSession = null;
      else if (!visibleSession?.()) visibleSession = global.api.captureSettingsSession();
      trigger.hidden = !visibleSession;
      if (dialog && (trigger.hidden || !dialog.current())) dialog.close();
    }

    function open() {
      if (dialog || !ResearchPreview.offered(global.api)) return;
      const api = global.api;
      const session = api.captureSettingsSession();
      if (!session) return;
      const controller = new AbortController();
      const { signal } = controller;
      const modal = global.Lex.Modal.open({
        heading: 'Check research instructions', content: markup, size: 'md', expandable: false
      });
      let proof;
      let busy = false;
      const current = () => !signal.aborted && modal.open && modal.isConnected &&
        session() && (!proof || proof.current());
      function erase() {
        const field = modal.querySelector('lex-textarea');
        if (field) {
          const input = field.querySelector('textarea');
          if (input) input.value = '';
          field.value = '';
        }
        const status = modal.querySelector('[role=status]');
        if (status) status.textContent = '';
        proof = null;
      }
      function close() {
        if (signal.aborted) return;
        controller.abort();
        erase();
        dialog = null;
        modal.removeAfterClose();
      }
      dialog = { close, current };
      for (const event of ['pagehide', 'hashchange', 'popstate', 'beforeunload', 'lana-session-ending']) global.addEventListener(event, close, { signal });
      for (const event of ['lex-close', 'lex-cancel']) modal.addEventListener(event, close, { signal });
      for (const event of ['dragover', 'drop']) modal.addEventListener(event, e => {
        e.preventDefault();
        e.stopPropagation();
      }, { capture: true, signal });

      // Lex mounts the slotted elements on the next microtask.
      queueMicrotask(async () => {
        if (!current()) return close();
        const editor = modal.querySelector('[data-editor]');
        const field = editor.querySelector('lex-textarea');
        const status = modal.querySelector('[role=status]');
        const check = modal.querySelector('[data-check]');
        const starter = modal.querySelector('[data-starter]');
        const saved = modal.querySelector('[data-saved]');
        modal.querySelector('[data-close]').addEventListener('click', close, { signal });
        function unavailable() {
          if (!current()) return close();
          erase();
          editor.hidden = true;
          check.disabled = true;
          status.textContent = 'Check unavailable. Close and reopen after verifying your server and administrator access.';
        }

        try { proof = await api.getResearchAuthoring(signal); }
        catch { return unavailable(); }
        if (!current()) return close();
        const input = field.querySelector('textarea');
        input.setAttribute('aria-label', 'Research instructions');
        input.setAttribute('aria-describedby', 'researchNotice');
        input.autocomplete = 'off';
        input.spellcheck = false;
        editor.hidden = false;
        function edit() {
          if (!current() || busy) return close();
          saved.disabled = starter.disabled = !!input.value;
          check.disabled = !ResearchPreview.valid(input.value);
          status.textContent = !input.value ? 'Start blank or use the overview starter.' :
            check.disabled ? 'Enter nonblank text within the text and request limits. Remove invalid characters.' : 'Ready to check.';
        }
        saved.addEventListener('click', () => {
          if (!current() || busy || input.value || !proof || !saved.isConnected) return;
          busy = true;
          try {
            const drafts = api.privateResearchDrafts(proof, signal);
            app.showPrivateResearchDrafts({ modal, drafts, starter: proof.starter, current, close, signal });
          } catch { close(); }
        }, { signal });
        input.addEventListener('input', edit, { signal });
        starter.addEventListener('click', () => {
          if (!current() || !proof || busy || input.value) return;
          input.value = proof.starter;
          input.dispatchEvent(new Event('input'));
          input.focus();
        }, { signal });
        check.addEventListener('click', async () => {
          if (!current() || busy || !proof || !ResearchPreview.valid(input.value)) return;
          const text = input.value;
          busy = true;
          check.disabled = true;
          input.readOnly = true;
          status.textContent = 'Checking format…';
          try {
            const bytes = await api.checkResearchInstructions(proof, text, signal);
            if (!current() || input.value !== text) return close();
            status.textContent = 'Format accepted · ' + bytes + ' UTF-8 bytes. Instructions remain untrusted. Nothing saved, run or approved.';
          } catch {
            return unavailable();
          } finally {
            busy = false;
            input.readOnly = false;
            check.disabled = !proof;
          }
        }, { signal });
        edit();
        input.focus();
      });
    }
    sync();
    const poll = setInterval(sync, 400);
    trigger.addEventListener('click', open);
    return () => {
      clearInterval(poll);
      trigger.removeEventListener('click', open);
      dialog?.close();
    };
  };
})(window);
