/* Lex UI — Drawer Component
   Sliding side panel for detail views, navigation menus, and forms.
   Slides in from the right (default) or left with overlay backdrop.

   Declarative Usage:
     <lex-drawer heading="Document Details" open="false" side="right">
       <p>Detail content here</p>
     </lex-drawer>

   Imperative Usage:
     Lex.Drawer.open({ heading: 'Details', content: '<div>...</div>', width: 'md' });
     Lex.Drawer.open({ heading: 'Menu', content: navHtml, side: 'left', width: 'sm' });

   Sides: left | right (default)
   Widths: sm (320px) | md (420px) | lg (560px) | xl (720px) | full
   Events: lex-close
   flush: no body padding (tables, lists, editors edge to edge);
   Lex.Drawer.open({ ..., flush: true }). drawer.contentRoot is the element the
   body content lives in.
   Expand toggle (left of close, default on): expandable="false" or
   Lex.Drawer.open({ expandable: false }) hides it; width="full" never shows it.
   drawer.expanded / setExpanded(bool) / toggleExpanded(); emits
   lex-expand-change { expanded }. State is remembered per id for the session.
*/

// Pure helper (no DOM dependency), exported for unit tests. Builds the footer
// <button> markup for the imperative `buttons` array API. Unknown variants fall
// back to secondary so a bad value can never inject a class.
function buildDrawerFooterButtons(buttons, escapeHtml) {
  var esc = typeof escapeHtml === 'function' ? escapeHtml : function (s) { return String(s == null ? '' : s); };
  var list = Array.isArray(buttons) ? buttons.filter(Boolean) : [];
  return list.map(function (btn) {
    var variant = ['primary', 'secondary', 'danger'].indexOf(btn.variant) >= 0 ? btn.variant : 'secondary';
    var idAttr = btn.id ? ' id="' + esc(btn.id) + '"' : '';
    return '<button type="button" class="lex-drawer-btn lex-drawer-btn--' + variant + '"' + idAttr + '>' + esc(btn.label || '') + '</button>';
  }).join('');
}

// Pure helper: true while the body has content below what shows (a pixel of
// slack for fractional scroll positions).
function hasMoreBelow(metrics) {
  var m = metrics || {};
  return m.clientHeight > 0 && m.scrollTop + m.clientHeight < m.scrollHeight - 1;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildDrawerFooterButtons: buildDrawerFooterButtons, hasMoreBelow: hasMoreBelow };
}

if (typeof window !== 'undefined' && window.Lex) (function () {
  'use strict';

  const { LexElement, defineLex, ScrollLock } = window.Lex;

  let stylesInjected = false;
  // Longest exit animation is 300ms; after this the close finishes anyway.
  const CLOSE_FALLBACK_MS = 500;

  function injectStyles() {
    if (stylesInjected) return;
    stylesInjected = true;

    const style = document.createElement('style');
    style.id = 'lex-drawer-styles';
    style.textContent = `
      lex-drawer {
        display: contents;
      }

      /* ── Overlay ─────────────────────────────────────── */

      .lex-drawer-overlay {
        position: fixed;
        inset: 0 auto 0 0;
        width: 100vw;
        max-width: 100vw;
        z-index: var(--lex-z-modal, 40);
        display: flex;
        overflow: hidden;
      }

      .lex-drawer-overlay--right {
        justify-content: flex-end;
      }

      .lex-drawer-overlay--left {
        justify-content: flex-start;
      }

      .lex-drawer-backdrop {
        position: fixed;
        inset: 0;
        /* Shared with lex-modal; the dark value dims more (lex-tokens.css). The fallback is
           the light value, for pages without lex-tokens.css. */
        background: var(--lex-modal-overlay, rgba(13, 8, 7, 0.5));
        animation: lex-drawer-fade-in var(--lex-duration-fade, 200ms) var(--lex-ease-out, ease);
      }

      /* ── Panel ───────────────────────────────────────── */

      .lex-drawer-panel {
        position: relative;
        box-sizing: border-box;
        height: 100vh;
        height: 100dvh;
        display: flex;
        flex-direction: column;
        background: var(--lex-bg-primary);
        box-shadow: var(--lex-shadow-xl, 0 20px 60px rgba(0,0,0,0.15));
        overflow: hidden;
        will-change: transform;
      }

      /* Width variants */
      .lex-drawer-panel--sm   { width: 320px; max-width: 100%; }
      .lex-drawer-panel--md   { width: 420px; max-width: 100%; }
      .lex-drawer-panel--lg   { width: 560px; max-width: 100%; }
      .lex-drawer-panel--xl   { width: 720px; max-width: 100%; }
      .lex-drawer-panel--full { width: 100%; }

      /* Slide-in from right */
      .lex-drawer-overlay--right .lex-drawer-panel {
        border-left: 1px solid var(--lex-border-subtle, rgba(0,0,0,0.06));
        animation: lex-drawer-slide-in-right var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease);
      }

      /* Slide-in from left */
      .lex-drawer-overlay--left .lex-drawer-panel {
        border-right: 1px solid var(--lex-border-subtle, rgba(0,0,0,0.06));
        animation: lex-drawer-slide-in-left var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease);
      }

      /* ── Header ──────────────────────────────────────── */

      .lex-drawer-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 16px 20px;
        border-bottom: 1px solid var(--lex-border-subtle, rgba(0,0,0,0.06));
        flex-shrink: 0;
      }

      .lex-drawer-title {
        font-size: var(--lex-body-base-size, 1rem);
        font-weight: var(--lex-weight-semibold, 600);
        color: var(--lex-text-primary);
        line-height: 1.4;
        margin: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .lex-drawer-subtitle {
        font-size: var(--lex-body-xs-size, 0.75rem);
        color: var(--lex-text-tertiary);
        margin-top: 2px;
        font-weight: var(--lex-weight-regular, 400);
      }

      .lex-drawer-expand,
      .lex-drawer-close {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 32px;
        height: 32px;
        border: none;
        background: none;
        cursor: pointer;
        color: var(--lex-text-tertiary);
        border-radius: var(--lex-input-radius);
        transition: background 0.15s ease, color 0.15s ease;
        flex-shrink: 0;
      }

      .lex-drawer-expand:hover,
      .lex-drawer-close:hover {
        background: var(--lex-bg-tertiary);
        color: var(--lex-text-primary);
      }

      .lex-drawer-close svg {
        width: 18px;
        height: 18px;
      }

      .lex-drawer-expand svg {
        width: 15px;
        height: 15px;
      }

      .lex-drawer-expand:focus-visible {
        outline: none;
        box-shadow: 0 0 0 2px var(--lex-bg-primary), 0 0 0 4px var(--lex-bg-accent);
      }

      /* ── Expanded (fills the app window) ─────────────── */

      .lex-drawer-panel:where(:has(> .lex-drawer-header > .lex-drawer-expand)) {
        transition: width var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease);
      }

      .lex-drawer-overlay.lex-drawer-overlay--expanded {
        box-sizing: border-box;
        padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px)
                 env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
      }

      lex-drawer .lex-drawer-panel.lex-drawer-panel--expanded {
        width: 100%;
        max-width: 100%;
        height: auto;
        align-self: stretch;
        border-left: none;
        border-right: none;
      }

      @media (prefers-reduced-motion: reduce) {
        .lex-drawer-panel:where(:has(> .lex-drawer-header > .lex-drawer-expand)) { transition: none; }
      }

      /* ── Body ────────────────────────────────────────── */

      .lex-drawer-body {
        flex: 1;
        overflow-y: auto;
        padding: 20px;
      }

      .lex-drawer-panel.lex-drawer-panel--flush > .lex-drawer-body {
        padding: 0;
      }

      /* ── Footer ──────────────────────────────────────── */

      .lex-drawer-footer {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        padding: 12px 20px;
        border-top: 1px solid var(--lex-border-subtle, rgba(0,0,0,0.06));
        background: var(--lex-bg-secondary);
        flex-shrink: 0;
      }
      /* Content continues under the footer: it casts a shadow up over the
         body, so a control cut at its edge reads as "scroll for more". */
      .lex-drawer-panel--more-below > .lex-drawer-footer {
        position: relative;
        border-top-color: var(--lex-border-strong);
        box-shadow: 0 -10px 14px -10px var(--lex-modal-overlay);
      }
      .lex-drawer-footer:empty {
        display: none;
      }
      .lex-drawer-footer.hidden {
        display: none;
      }

      .lex-drawer-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 8px 16px;
        font-family: inherit;
        font-size: var(--lex-form-font-size, 0.8125rem);
        font-weight: var(--lex-weight-medium, 500);
        border: none;
        border-radius: var(--lex-btn-radius-md);
        cursor: pointer;
        transition: background 0.15s ease;
        outline: none;
      }

      .lex-drawer-btn:focus-visible {
        box-shadow: 0 0 0 2px var(--lex-bg-primary), 0 0 0 4px var(--lex-bg-accent);
      }

      .lex-drawer-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }

      .lex-drawer-btn--secondary {
        background: var(--lex-color-gray-200);
        color: var(--lex-text-primary);
      }

      .lex-drawer-btn--secondary:hover {
        background: var(--lex-color-gray-300);
      }

      .lex-drawer-btn--primary {
        background: var(--lex-bg-accent);
        color: var(--lex-text-on-accent);
      }

      .lex-drawer-btn--primary:hover {
        background: var(--lex-bg-accent-hover);
      }

      .lex-drawer-btn--danger {
        background: var(--lex-color-danger-50, #FEF3F2);
        color: var(--lex-color-danger-600, #dc2626);
      }

      .lex-drawer-btn--danger:hover {
        background: var(--lex-color-danger-100, #FEE4E2);
      }

      /* ── Animations ──────────────────────────────────── */

      @keyframes lex-drawer-fade-in {
        from { opacity: 0; }
        to   { opacity: 1; }
      }

      @keyframes lex-drawer-slide-in-right {
        from { transform: translateX(100%); }
        to   { transform: translateX(0); }
      }

      @keyframes lex-drawer-slide-in-left {
        from { transform: translateX(-100%); }
        to   { transform: translateX(0); }
      }

      /* ── Exit animations ─────────────────────────────── */

      @keyframes lex-drawer-fade-out {
        from { opacity: 1; }
        to   { opacity: 0; }
      }

      @keyframes lex-drawer-slide-out-right {
        from { transform: translateX(0); }
        to   { transform: translateX(100%); }
      }

      @keyframes lex-drawer-slide-out-left {
        from { transform: translateX(0); }
        to   { transform: translateX(-100%); }
      }

      .lex-drawer-backdrop--closing {
        animation: lex-drawer-fade-out var(--lex-duration-fade, 200ms) var(--lex-ease-in, ease) forwards;
      }

      .lex-drawer-overlay--right .lex-drawer-panel--closing {
        animation: lex-drawer-slide-out-right var(--lex-duration-slide, 300ms) var(--lex-ease-in, ease) forwards;
      }

      .lex-drawer-overlay--left .lex-drawer-panel--closing {
        animation: lex-drawer-slide-out-left var(--lex-duration-slide, 300ms) var(--lex-ease-in, ease) forwards;
      }
    `;
    document.head.appendChild(style);
  }

  const CLOSE_SVG = '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>';

  // Monotonically increasing counter to generate unique aria-labelledby IDs.
  let _drawerIdCounter = 0;

  class LexDrawer extends LexElement {
    static get properties() {
      return {
        heading:    { type: String, default: '' },
        subtitle:   { type: String, default: '' },
        open:       { type: Boolean, default: false, reflect: true },
        side:       { type: String, default: 'right' },    // left | right
        width:      { type: String, default: 'md' },       // sm | md | lg | xl | full
        showFooter: { type: Boolean, default: false },
        confirmText: { type: String, default: 'Save' },
        cancelText:  { type: String, default: 'Cancel' },
        buttons:     { type: Array, default: null },
        closeOnOverlay: { type: Boolean, default: true },
        flush:       { type: Boolean, default: false },  // no body padding
        expandable:  { type: Boolean, default: true }    // expand toggle left of close; expandable="false" hides it
      };
    }

    constructor() {
      super();
      // Unique ID used for the aria-labelledby / title element pair.
      this._titleId = 'lex-drawer-title-' + (++_drawerIdCounter);
      // Element focused before the drawer opened — restored on close.
      this._previousFocus = null;
      // Cleanup function returned by FocusTrap.activate().
      this._focusTrapCleanup = null;
    }

    connected() {
      // Prevent _restoreContent() from re-cloning children on subsequent
      // updates — preserves live DOM and event listeners bound by page scripts.
      this._originalChildren = null;
      // Tracks whether this instance currently holds the ScrollLock.
      // Prevents double-unlock when the component re-renders while open.
      this._scrollLocked = false;
    }

    render() {
      injectStyles();

      // After first render, skip innerHTML to preserve live children.
      if (this._rendered) return null;
      this._rendered = true;

      const sideCls = this.side === 'left' ? 'lex-drawer-overlay--left' : 'lex-drawer-overlay--right';
      const OverlayExpand = window.Lex.OverlayExpand;
      this._expandable = !!OverlayExpand && OverlayExpand.isExpandable({ expandable: this.expandable, size: this.width });
      const widthCls = `lex-drawer-panel--${this.width || 'md'}${this.flush ? ' lex-drawer-panel--flush' : ''}`;

      // aria-labelledby points to the heading element when a heading is provided.
      const labelledBy = this.heading ? ` aria-labelledby="${this._titleId}"` : '';

      // Always render full structure; starts hidden.
      let html = `<div class="lex-drawer-overlay ${sideCls}" style="display:none">`;
      html += `<div class="lex-drawer-backdrop" data-action="overlay"></div>`;
      html += `<div class="lex-drawer-panel ${widthCls}" role="dialog" aria-modal="true"${labelledBy}>`;

      // Header
      if (this.heading) {
        html += `<div class="lex-drawer-header">`;
        html += `<div style="flex:1;min-width:0">`;
        html += `<h3 id="${this._titleId}" class="lex-drawer-title">${this.escapeHtml(this.heading)}</h3>`;
        html += `<div class="lex-drawer-subtitle"${this.subtitle ? '' : ' style="display:none"'}>${this.subtitle ? this.escapeHtml(this.subtitle) : ''}</div>`;
        html += `</div>`;
        html += `<div class="lex-drawer-header-actions" style="display:flex;align-items:center;gap:4px"></div>`;
        if (this._expandable) html += OverlayExpand.buttonHtml('lex-drawer-expand');
        html += `<button type="button" class="lex-drawer-close" data-action="close" aria-label="Close drawer">${CLOSE_SVG}</button>`;
        html += `</div>`;
      }

      // Body
      html += `<div class="lex-drawer-body"><slot-content></slot-content></div>`;

      // Footer: an explicit `buttons` array takes precedence over the legacy
      // showFooter confirm/cancel pair, so callers can render multiple actions
      // (e.g. Save / Remove / Close) with stable ids they wire by getElementById.
      const footerButtons = Array.isArray(this.buttons) ? this.buttons.filter(Boolean) : [];
      if (footerButtons.length) {
        html += `<div class="lex-drawer-footer">`;
        html += buildDrawerFooterButtons(this.buttons, (s) => this.escapeHtml(s));
        html += `</div>`;
      } else if (this.showFooter) {
        html += `<div class="lex-drawer-footer">`;
        if (this.cancelText) {
          html += `<button type="button" class="lex-drawer-btn lex-drawer-btn--secondary" data-action="cancel">${this.escapeHtml(this.cancelText)}</button>`;
        }
        html += `<button type="button" class="lex-drawer-btn lex-drawer-btn--primary" data-action="confirm">${this.escapeHtml(this.confirmText)}</button>`;
        html += `</div>`;
      } else {
        html += `<div class="lex-drawer-footer"></div>`;
      }

      html += `</div></div>`;

      return html;
    }

    updated(changedProps) {
      const overlay = this.querySelector('.lex-drawer-overlay');

      // Sync heading/subtitle without re-render.
      // Also keep aria-labelledby on the panel in sync when heading changes.
      if (changedProps && changedProps.has('heading')) {
        const titleEl = this.querySelector('.lex-drawer-title');
        if (titleEl) titleEl.textContent = this.heading;
        const panel = this.querySelector('.lex-drawer-panel');
        if (panel) {
          if (this.heading) {
            panel.setAttribute('aria-labelledby', this._titleId);
          } else {
            panel.removeAttribute('aria-labelledby');
          }
        }
      }
      if (changedProps && changedProps.has('subtitle')) {
        const subEl = this.querySelector('.lex-drawer-subtitle');
        if (subEl) {
          subEl.textContent = this.subtitle;
          subEl.style.display = this.subtitle ? '' : 'none';
        }
      }

      if (changedProps && changedProps.has('flush')) {
        const panel = this.querySelector('.lex-drawer-panel');
        if (panel) panel.classList.toggle('lex-drawer-panel--flush', !!this.flush);
      }

      const slotContent = this.querySelector('.lex-drawer-body slot-content');
      const footerContainer = this.querySelector('.lex-drawer-footer');
      if (slotContent && footerContainer) {
        const footerChildren = slotContent.querySelectorAll('[data-slot="footer"]');
        for (const child of footerChildren) {
          footerContainer.appendChild(child);
        }
      }
      // Declarative header actions: children marked data-slot="header-actions".
      const headerActions = this.querySelector('.lex-drawer-header-actions');
      if (slotContent && headerActions) {
        for (const child of slotContent.querySelectorAll('[data-slot="header-actions"]')) {
          headerActions.appendChild(child);
        }
      }

      // First update after render: apply the remembered expanded state.
      if (this._expandable && !this._expandInit) {
        this._expandInit = true;
        const remembered = window.Lex.OverlayExpand.recall(this.id);
        if (remembered !== null) this._applyExpanded(remembered);
      }

      const overlayStack = window.Lex && window.Lex.OverlayStack;
      if (overlayStack) {
        if (this.open) overlayStack.opened(this); else overlayStack.closed(this);
      }

      if (!this.open) {
        // Deactivate focus trap and restore previously focused element.
        if (this._focusTrapCleanup) {
          this._focusTrapCleanup();
          this._focusTrapCleanup = null;
        }
        if (this._previousFocus && typeof this._previousFocus.focus === 'function') {
          this._previousFocus.focus();
          this._previousFocus = null;
        }

        // Play exit animation, then hide
        if (overlay && overlay.style.display !== 'none') {
          const panel = this.querySelector('.lex-drawer-panel');
          const backdrop = this.querySelector('.lex-drawer-backdrop');
          if (panel && !panel.classList.contains('lex-drawer-panel--closing')) {
            panel.classList.add('lex-drawer-panel--closing');
            if (backdrop) backdrop.classList.add('lex-drawer-backdrop--closing');
            // The exit animation's animationend hides the overlay. A timer
            // backs it up: a hidden or occluded window can skip the event,
            // which would leave an invisible backdrop catching clicks.
            let fallback = null;
            const stopPending = () => {
              if (fallback) clearTimeout(fallback);
              fallback = null;
              panel.removeEventListener('animationend', onEnd);
              this._cancelPendingClose = null;
            };
            const onEnd = () => {
              stopPending();
              overlay.style.display = 'none';
              panel.classList.remove('lex-drawer-panel--closing');
              if (backdrop) backdrop.classList.remove('lex-drawer-backdrop--closing');
              if (this._scrollLocked) {
                ScrollLock.unlock();
                this._scrollLocked = false;
              }
            };
            panel.addEventListener('animationend', onEnd);
            fallback = setTimeout(onEnd, CLOSE_FALLBACK_MS);
            // Reopened before the exit finished: keep it open.
            this._cancelPendingClose = () => {
              stopPending();
              panel.classList.remove('lex-drawer-panel--closing');
              if (backdrop) backdrop.classList.remove('lex-drawer-backdrop--closing');
            };
            this._animEndCleanup = () => {
              stopPending();
              if (this._scrollLocked) {
                ScrollLock.unlock();
                this._scrollLocked = false;
              }
            };
          }
        } else {
          if (this._scrollLocked) {
            ScrollLock.unlock();
            this._scrollLocked = false;
          }
        }
        return;
      }

      // Opening — store previous focus, show overlay, lock scroll, activate trap.
      if (this._cancelPendingClose) this._cancelPendingClose();
      this._previousFocus = document.activeElement;
      if (overlay) overlay.style.display = '';
      if (!this._scrollLocked) {
        ScrollLock.lock();
        this._scrollLocked = true;
      }

      // Activate focus trap and move initial focus to first focusable element.
      const panel = this.querySelector('.lex-drawer-panel');
      if (panel) {
        // The expand toggle is skipped for initial focus, so Enter right after
        // opening does what it did before the toggle existed.
        const focusable = window.Lex.FocusTrap.getFocusable(panel)
          .filter((el) => el.getAttribute('data-action') !== 'expand');
        queueMicrotask(() => {
          if (focusable.length > 0) {
            focusable[0].focus();
          } else {
            // Fallback: make the panel itself focusable so focus is not lost.
            panel.setAttribute('tabindex', '-1');
            panel.focus();
          }
        });
        this._focusTrapCleanup = window.Lex.FocusTrap.activate(panel);
        this._eventCleanups.push(() => {
          if (this._focusTrapCleanup) {
            this._focusTrapCleanup();
            this._focusTrapCleanup = null;
          }
        });
      }

      this._watchScrollCue(panel);

      this.delegate('click', '[data-action="close"]', () => {
        this.emit('lex-close');
        this.open = false;
      });

      this.delegate('click', '[data-action="cancel"]', () => {
        this.emit('lex-cancel');
        this.open = false;
      });

      this.delegate('click', '[data-action="confirm"]', () => {
        this.emit('lex-confirm');
      });

      this.delegate('click', '[data-action="expand"]', () => this.toggleExpanded());

      if (this.closeOnOverlay) {
        this.delegate('click', '[data-action="overlay"]', () => {
          this.emit('lex-close');
          this.open = false;
        });
      }

      // ESC key
      const escHandler = (e) => {
        if (e.key === 'Escape' && this.open) {
          const stack = window.Lex && window.Lex.OverlayStack;
          if (stack && (!stack.isTop(this) || !stack.claimEscape(e))) return;
          this.emit('lex-close');
          this.open = false;
        }
      };
      document.addEventListener('keydown', escHandler);
      this._eventCleanups.push(() => document.removeEventListener('keydown', escHandler));

      // Unlock body scroll on cleanup — only if this instance locked it
      this._eventCleanups.push(() => {
        if (this._animEndCleanup) {
          this._animEndCleanup();
          this._animEndCleanup = null;
        } else if (this._scrollLocked) {
          ScrollLock.unlock();
          this._scrollLocked = false;
        }
      });
    }

    // Keep lex-drawer-panel--more-below in step with the body's scroll
    // position and its content size while open.
    _watchScrollCue(panel) {
      const body = panel && panel.querySelector('.lex-drawer-body');
      if (!body) return;
      const sync = () => {
        panel.classList.toggle('lex-drawer-panel--more-below',
          hasMoreBelow({ scrollTop: body.scrollTop, clientHeight: body.clientHeight, scrollHeight: body.scrollHeight }));
      };
      this.listen(body, 'scroll', sync, { passive: true });
      // The body's own size (window resize, expand) and the size of what it
      // holds. slot-content is inline (no box to observe), so its children
      // are watched, and a MutationObserver brings in children added later.
      const content = body.querySelector('slot-content');
      const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
      if (resize) {
        resize.observe(body);
        if (content) Array.from(content.children).forEach((child) => resize.observe(child));
        this._eventCleanups.push(() => resize.disconnect());
      }
      if (content && typeof MutationObserver === 'function') {
        const mutations = new MutationObserver((records) => {
          if (resize) {
            records.forEach((record) => record.addedNodes.forEach((node) => {
              if (node.nodeType === 1 && node.parentNode === content) resize.observe(node);
            }));
          }
          sync();
        });
        mutations.observe(content, { childList: true, subtree: true, characterData: true });
        this._eventCleanups.push(() => mutations.disconnect());
      }
      (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : setTimeout)(sync);
    }

    // --- Instance API ---

    // Show or hide the footer without touching its markup.
    setFooterVisible(visible) {
      const footer = this.querySelector('.lex-drawer-footer');
      if (footer) footer.classList.toggle('hidden', !visible);
    }

    // Expanded: the panel fills the app window. No-op when not expandable.
    get expanded() {
      return !!this._expanded;
    }

    setExpanded(on) {
      if (!this._expandable) return;
      this._applyExpanded(!!on);
      window.Lex.OverlayExpand.remember(this.id, this._expanded);
      this.emit('lex-expand-change', { expanded: this._expanded });
    }

    toggleExpanded() {
      this.setExpanded(!this._expanded);
    }

    _applyExpanded(on) {
      this._expanded = on;
      const panel = this.querySelector('.lex-drawer-panel');
      const overlay = this.querySelector('.lex-drawer-overlay');
      if (panel) panel.classList.toggle('lex-drawer-panel--expanded', on);
      if (overlay) overlay.classList.toggle('lex-drawer-overlay--expanded', on);
      window.Lex.OverlayExpand.sync(this.querySelector('.lex-drawer-expand'), on);
    }

    // The element page content lives in (inside the drawer body).
    get contentRoot() {
      return this.querySelector('.lex-drawer-body slot-content') || this.querySelector('.lex-drawer-body');
    }

    /**
     * Set action buttons in the drawer header (between title and close button).
     *   drawer.setHeaderActions([
     *     { icon: '<svg>...</svg>', title: 'Refresh', onclick: () => { ... } },
     *     { icon: '<svg>...</svg>', title: 'More',    onclick: (btn) => { ... } }
     *   ]);
     * Each entry renders a small icon button. Pass `html` instead of `icon`
     * to inject arbitrary markup (e.g. a dropdown wrapper).
     */
    setHeaderActions(actions) {
      const slot = this.querySelector('.lex-drawer-header-actions');
      if (!slot) return;
      slot.innerHTML = '';
      if (!actions || !actions.length) return;

      for (const action of actions) {
        if (action.html) {
          // action.html is TRUSTED pre-built markup supplied by internal callers
          // (e.g. icon SVGs, dropdown wrappers). It is never sourced from
          // user-entered data or external content. Do NOT pass raw user strings
          // here — use the icon/title path below for user-supplied text.
          const wrapper = document.createElement('div');
          wrapper.innerHTML = action.html;
          while (wrapper.firstChild) slot.appendChild(wrapper.firstChild);
        } else {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'lex-drawer-close';  // reuse same icon-button style
          // action.title is user-provided text — set via textContent, not innerHTML
          btn.title = action.title || '';
          // action.icon is trusted pre-built SVG markup (same as action.html)
          btn.innerHTML = action.icon || '';
          if (action.onclick) btn.addEventListener('click', (e) => action.onclick(btn, e));
          if (action.id) btn.id = action.id;
          slot.appendChild(btn);
        }
      }
    }

    // --- Static API ---

    /**
     * Open a drawer imperatively.
     *   Lex.Drawer.open({ heading, subtitle, content, side, width, showFooter, ... })
     * Returns the drawer element.
     */
    static open(options = {}) {
      const drawer = document.createElement('lex-drawer');
      drawer.heading = options.heading || '';
      drawer.subtitle = options.subtitle || '';
      drawer.side = options.side || 'right';
      drawer.width = options.width || 'md';
      drawer.showFooter = options.showFooter || false;
      drawer.closeOnOverlay = options.closeOnOverlay !== undefined ? options.closeOnOverlay : true;
      if (options.flush !== undefined) drawer.flush = !!options.flush;
      if (options.expandable !== undefined) drawer.expandable = options.expandable !== false;

      if (options.showFooter) {
        drawer.confirmText = options.confirmText || 'Save';
        drawer.cancelText = options.cancelText || 'Cancel';
      }

      // Multi-button footer ([{ label, variant, id }]). Callers wire click
      // handlers against each button id after open().
      if (Array.isArray(options.buttons) && options.buttons.length) {
        drawer.buttons = options.buttons;
      }

      if (options.content) {
        drawer.innerHTML = options.content;
      }

      drawer.open = true;

      drawer.addEventListener('lex-close', () => drawer.remove());
      drawer.addEventListener('lex-cancel', () => drawer.remove());

      if (options.onConfirm) {
        drawer.addEventListener('lex-confirm', () => {
          options.onConfirm(drawer);
        });
      }

      if (options.onClose) {
        drawer.addEventListener('lex-close', () => options.onClose());
      }

      document.body.appendChild(drawer);
      return drawer;
    }

    /**
     * Close the most recently opened drawer (the topmost one). Mirrors the
     * header close button by emitting lex-close, which the open() listener
     * handles by removing the element. Used by footer Close buttons that wire
     * `Lex.Drawer.close()` directly.
     */
    static close() {
      const drawers = document.querySelectorAll('lex-drawer');
      const drawer = drawers[drawers.length - 1];
      if (drawer) drawer.dispatchEvent(new CustomEvent('lex-close', { bubbles: true }));
    }
  }

  defineLex('lex-drawer', LexDrawer);

  // Expose static API globally
  window.Lex.Drawer = LexDrawer;
})();
