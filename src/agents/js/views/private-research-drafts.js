'use strict';

(function (global) {
  const app = global.LanaAgentsApp = global.LanaAgentsApp || {};

  function element(tag, text, css) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (css) node.className = css;
    return node;
  }

  function description(row) {
    return 'Draft ' + row.draft_id + ' · Revision ' + row.edit_revision +
      ' · Expires ' + row.expires_at.slice(0, 10) + ' at ' + row.expires_at.slice(11, 19) + ' UTC';
  }

  // One-way transition out of the blank preview. Never reuse an input or
  // place stored text in markup, attributes, navigation or browser storage.
  app.showPrivateResearchDrafts = function ({ modal, drafts, starter, current, close, signal }) {
    const panel = modal.querySelector('.research-check');
    const status = panel.querySelector('[role=status]');
    const body = element('div', null, 'private-draft-body');
    const actions = element('div', null, 'research-check-actions');
    const dismiss = panel.querySelector('[data-close]');
    const notice = element('p', 'Private drafts are instructions only. They cannot run. Leave out client details and secrets.');
    notice.id = 'privateDraftNotice';
    const charter = panel.querySelector('details');
    modal.heading = 'Saved drafts';
    panel.replaceChildren(notice, charter, body, status, actions, dismiss);
    status.tabIndex = -1;
    let busy = false;
    let checking = false;

    function live() {
      return panel.isConnected && current() && drafts.current();
    }

    function clear() {
      const field = body.querySelector('lex-textarea');
      if (field) {
        const input = field.querySelector('textarea');
        if (input) input.value = '';
        field.value = '';
        field.remove();
      }
      body.replaceChildren();
      actions.replaceChildren();
      status.textContent = '';
    }

    const poll = setInterval(async () => {
      if (!live()) return close();
      if (checking) return;
      checking = true;
      try {
        if (!await drafts.verifyHost() || !live()) close();
      } finally { checking = false; }
    }, 400);
    signal.addEventListener('abort', () => {
      clearInterval(poll);
      clear();
      panel.replaceChildren();
    }, { once: true });

    function button(label, run, primary = false) {
      const node = element('lex-btn', label);
      node.setAttribute('variant', primary ? 'primary' : 'secondary');
      node.addEventListener('click', () => {
        if (!live()) return close();
        if (!busy && panel.contains(node) && !node.disabled) run();
      });
      return node;
    }

    function message(text) {
      status.textContent = text;
      status.focus();
    }

    function restart(text) {
      clear();
      actions.append(button('Reload saved drafts', () => list()));
      message(text);
    }

    async function task(label, work) {
      if (!live()) return close();
      if (busy) return;
      busy = true;
      body.setAttribute('aria-busy', 'true');
      actions.replaceChildren();
      message(label);
      try {
        await work();
        if (!live()) close();
      } catch {
        if (!live()) return close();
        restart('Draft unavailable. Check your access and reload saved drafts. No automatic retry.');
      } finally {
        busy = false;
        body.removeAttribute('aria-busy');
      }
    }

    function list(more = false) {
      clear();
      return task('Loading draft details…', async () => {
        const page = await drafts.list(more);
        if (!live()) return close();
        for (const row of page.drafts) {
          const item = element('div', null, 'private-draft-row');
          const open = button('Open', () => show(row));
          open.setAttribute('aria-label', 'Open ' + description(row));
          item.append(element('p', description(row)), open);
          body.append(item);
        }
        if (page.next_after) actions.append(button('Next page', () => list(true)));
        if (more) actions.append(button('First page', () => list()));
        actions.append(button('New draft', () => enter(), true));
        message(page.drafts.length ? 'Open a draft to read its latest instructions.' : 'No available drafts on this page.');
      });
    }

    function show(row) {
      clear();
      return task('Opening draft…', async () => {
        const text = await drafts.open(row);
        if (!live()) return close();
        const input = fieldFor(row, text);
        input.readOnly = true;
        actions.append(button('Back to list', () => list()), button('Edit draft', () => enter(row), true));
        message('Read only. These instructions remain untrusted.');
      });
    }

    function fieldFor(row, text) {
      const field = element('lex-textarea');
      field.setAttribute('label', 'Private research instructions');
      field.setAttribute('rows', '6');
      body.append(element('p', row ? description(row) : 'New private draft'), field);
      const input = field.querySelector('textarea');
      input.setAttribute('aria-label', 'Private research instructions');
      input.setAttribute('aria-describedby', notice.id);
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.value = text;
      if (input.value !== text) throw new Error('Unsupported text');
      return input;
    }

    function enter(row) {
      // Detach the list before the storage check. Revisions keep their open field.
      if (!row) clear();
      return task('Checking private storage…', async () => {
        await drafts.begin();
        if (!live()) return close();
        const input = row ? body.querySelector('textarea') : fieldFor(null, '');
        input.readOnly = false;
        const blank = button('Use overview starter', () => {
          if (input.value) return;
          input.value = starter;
          edit();
          input.focus();
        });
        const review = button('Review changes', () => confirm(row, input, edit), true);
        function edit() {
          if (!live() || input.readOnly) return close();
          blank.disabled = !!input.value;
          review.disabled = !drafts.editable(input.value);
          status.textContent = review.disabled ? 'Enter nonblank text up to 8,192 UTF-8 bytes.' :
            'Review your instructions before saving. Closing discards local edits.';
        }
        input.addEventListener('input', edit);
        if (!row) actions.append(blank);
        actions.append(review);
        edit();
        input.focus();
      });
    }

    function confirm(row, input, edit) {
      const text = input.value;
      if (!drafts.editable(text)) return;
      input.readOnly = true;
      const previous = Array.from(actions.children);
      const cancel = button('Keep editing', () => {
        actions.replaceChildren(...previous);
        input.readOnly = false;
        edit();
        input.focus();
      });
      const save = button(row ? 'Confirm revision' : 'Confirm save', () => {
        if (input.value !== text) return close();
        task('Rechecking storage before sending…', async () => {
          const outcome = await drafts.save(text);
          if (!live()) return close();
          if (outcome.status === 'conflict') {
            actions.append(button('Discard edits and reload', () => list()));
            message('Save conflict. Your local text is shown above. Reload the list and reopen before editing again.');
          } else if (outcome.status === 'saved') {
            restart('Saved. ' + description(outcome.receipt) + '. Reload to check the latest revision.');
          } else if (outcome.status === 'unknown') {
            restart('Save outcome unknown. Check saved drafts and reopen before trying again.');
          } else restart('Draft unavailable. Check your access and reload saved drafts.');
        });
      }, true);
      actions.replaceChildren(cancel, save);
      message('Send these instructions to your firm server? It may retain every revision. Edits never extend expiry.');
    }

    list();
  };
})(window);
