/* ==========================================================================
   Lex UI: <lex-goal-completion-card>
   The chat card for an agent-mode turn that ended with work left: "Not
   finished", then each requested item with its status (Done, Awaiting
   approval, Blocked, Not started) and its next action. lex-chat renders it
   through LexDynamicCardRenderer from the agentic_complete frame when the
   backend says the status is not completed. goal-completion-card.model.js
   reads the ledger.

   Attributes: completion (the ledger as JSON)
   Styles: css/components/lex-goal-completion-card.css
   ========================================================================== */

(function (global) {
  'use strict';

  const Lex = global.Lex;
  if (!Lex || !Lex.LexElement) { console.error('[lex-goal-completion-card] LexElement not loaded'); return; }
  const { LexElement, defineLex } = Lex;

  const STYLESHEET_NAME = 'lex-goal-completion-card.css';
  const SCRIPT_MARKER = 'js/lex/chat/lex-goal-completion-card.js';
  const scriptSrc = (document.currentScript && document.currentScript.src) || '';
  const appBase = scriptSrc.lastIndexOf(SCRIPT_MARKER) === -1 ? '' : scriptSrc.slice(0, scriptSrc.lastIndexOf(SCRIPT_MARKER));

  let stylesheetAdded = false;
  function ensureStylesheet() {
    if (stylesheetAdded || !appBase) return;
    stylesheetAdded = true;
    const links = document.querySelectorAll('link[rel="stylesheet"]');
    for (let i = 0; i < links.length; i++) {
      const href = links[i].getAttribute('href') || '';
      if (href.slice(-STYLESHEET_NAME.length) === STYLESHEET_NAME) return;
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = appBase + 'css/components/' + STYLESHEET_NAME;
    document.head.appendChild(link);
  }

  class LexGoalCompletionCard extends LexElement {
    static get properties() {
      return {
        completion: { type: String, default: '' }
      };
    }

    connected() {
      ensureStylesheet();
    }

    render() {
      const model = global.GoalCompletionCardModel;
      const view = model ? model.cardView(this.completion) : null;
      if (!view) return '';
      const rows = view.items.map((item) => `<li class="lex-gcc__item">
          <span class="lex-gcc__status" data-status="${this.escapeHtml(item.status)}">${this.escapeHtml(item.statusLabel)}</span>
          <div class="lex-gcc__text">
            <div class="lex-gcc__requirement">${this.escapeHtml(item.requirement)}</div>
            ${item.nextAction ? `<div class="lex-gcc__next">${this.escapeHtml(item.nextAction)}</div>` : ''}
          </div>
        </li>`).join('');
      return `<section class="lex-gcc" role="group" aria-label="${this.escapeHtml(view.title)}">
        <div class="lex-gcc__head">
          <span class="lex-gcc__title">${this.escapeHtml(view.title)}</span>
          <span class="lex-gcc__summary">${this.escapeHtml(view.summary)}</span>
        </div>
        <ul class="lex-gcc__list">${rows}</ul>
      </section>`;
    }
  }

  defineLex('lex-goal-completion-card', LexGoalCompletionCard);
})(typeof window !== 'undefined' ? window : globalThis);
