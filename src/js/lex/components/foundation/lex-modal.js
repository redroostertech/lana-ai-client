/* Lex UI — Modal Component
   Dialog overlay with header, body, and action buttons.
   Supports standard sizes and fullscreen mode.

   Declarative Usage:
     <lex-modal heading="Confirm Delete" open="false">
       <p>Are you sure you want to delete this matter?</p>
     </lex-modal>

   Imperative Usage:
     Lex.Modal.confirm('Delete Matter', 'Are you sure?', () => { ... });
     Lex.Modal.alert('Success', 'Matter created successfully.');
     if (await Lex.Modal.confirmAsync('Delete', 'Delete this matter?', { variant: 'danger' })) { ... }
     await Lex.Modal.alertAsync('Saved', 'Your changes were saved.');
     const name = await Lex.Modal.prompt('Rename', { label: 'Name', value: current });  // null on cancel
     Lex.Modal.open({ heading: 'Edit', content: '<form>...</form>', size: 'full' });

   Sizes: sm | md | lg | xl | full
   Variants: default | danger | info | success
   Events: lex-confirm, lex-cancel, lex-close
   Footer: footer-content="<html>" (first render), children with data-slot="footer"
   (moved into the footer), or modal.setFooterContent(html) later.
   modal.setHeaderActions(html); hide-close removes the header close button.

   Layout attributes:
     flush               no body padding (tables, lists, editors edge to edge)
     width="720px"       any CSS length; overrides the size max-width
     close-on-escape="false"  Escape no longer closes (default true)
     palette             command-palette layout: top-aligned (12vh), no header,
                         flush body, 640px wide unless width is set, no built-in
                         confirm/cancel. Focus trap and Escape still apply;
                         heading (if any) becomes the dialog's aria-label.
     expandable="false"  no expand toggle (default on; confirm/alert/prompt,
                         palette, size="sm" and size="full" never show it)
   modal.contentRoot is the element the body content lives in.
   modal.expanded / setExpanded(bool) / toggleExpanded(); emits
   lex-expand-change { expanded }. State is remembered per id for the session.
   Lex.Modal.open({ ..., hideClose, closeOnEscape, flush, width, palette, expandable })
*/

(function () {
  'use strict';

  // Longest exit animation is 300ms; after this the close finishes anyway.
  const CLOSE_FALLBACK_MS = 500;

  const { LexElement, defineLex, ScrollLock } = window.Lex;

  let stylesInjected = false;

  function removeAfterClose(modal) {
    if (!modal || modal.__lexRemoveScheduled) return;
    modal.__lexRemoveScheduled = true;
    // Setting `open` first lets updated() restore focus, release the focus
    // trap, and start the standard exit animation before the element leaves
    // the DOM. A fallback covers reduced-motion or missing animation events.
    modal.open = false;
    const panel = modal.querySelector('.lex-modal-panel');
    let fallback = null;
    const finish = () => {
      if (fallback) clearTimeout(fallback);
      if (modal.isConnected) modal.remove();
    };
    if (panel) panel.addEventListener('animationend', finish, { once: true });
    fallback = setTimeout(finish, 350);
  }

  function injectStyles() {
    if (stylesInjected) return;
    stylesInjected = true;

    const style = document.createElement('style');
    style.id = 'lex-modal-styles';
    style.textContent = `
      lex-modal {
        display: contents;
      }

      /* ── Overlay ─────────────────────────────────────── */

      .lex-modal-overlay {
        position: fixed;
        inset: 0;
        z-index: var(--lex-z-modal, 40);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }

      .lex-modal-backdrop {
        position: fixed;
        inset: 0;
        /* Shared with lex-drawer; the dark value dims more (lex-tokens.css). The fallback is
           the light value, for pages without lex-tokens.css. */
        background: var(--lex-modal-overlay, rgba(13, 8, 7, 0.5));
        animation: lex-modal-fade-in var(--lex-duration-fade, 200ms) var(--lex-ease-out, ease);
      }

      /* ── Panel ───────────────────────────────────────── */

      .lex-modal-panel {
        position: relative;
        width: 100%;
        max-height: calc(100vh - 32px);
        display: flex !important;
        flex-direction: column !important;
        background: var(--lex-bg-primary);
        border-radius: var(--lex-radius-xl, 12px);
        box-shadow: var(--lex-shadow-xl, 0 20px 60px rgba(0,0,0,0.15));
        overflow: hidden;
      }

      /* Size variants — slide-up entry for standard sizes */
      .lex-modal-panel--sm,
      .lex-modal-panel--md,
      .lex-modal-panel--lg,
      .lex-modal-panel--xl {
        animation: lex-modal-slide-up var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease);
      }

      .lex-modal-panel--sm  { max-width: 380px; }
      .lex-modal-panel--md  { max-width: 480px; }
      .lex-modal-panel--lg  { max-width: 640px; }
      .lex-modal-panel--xl  { max-width: 800px; }

      /* Fullscreen */
      .lex-modal-overlay--full {
        padding: 0;
        justify-content: flex-end;
      }

      .lex-modal-panel--full {
        max-width: 100%;
        max-height: none;
        width: 100%;
        height: 100vh;
        height: 100dvh;
        border-radius: 0;
        box-shadow: none;
        animation: lex-modal-slide-in-right var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease);
      }

      /* ── Header ──────────────────────────────────────── */

      .lex-modal-header {
        display: flex;
        align-items: center;
        gap: 8px;
        justify-content: flex-start;
        flex: 0 0 auto;
        padding: 16px 20px;
        border-bottom: 1px solid var(--lex-border-subtle, rgba(0,0,0,0.06));
        min-width: 0;
      }

      .lex-modal-panel--full .lex-modal-header {
        padding: 16px 24px;
      }

      .lex-modal-title-group {
        display: inline-flex;
        align-items: center;
        flex: 1 1 auto;
        min-width: 0;
        gap: 8px;
      }

      .lex-modal-header-actions {
        display: inline-flex;
        align-items: center;
        flex: 0 0 auto;
        gap: 8px;
        justify-content: flex-end;
      }

      .lex-modal-title {
        font-size: var(--lex-body-base-size, 1rem);
        font-weight: var(--lex-weight-semibold, 600);
        color: var(--lex-text-primary);
        line-height: 1.4;
        margin: 0;
        min-width: 0;
      }

      .lex-modal-back,
      .lex-modal-expand,
      .lex-modal-close {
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

      .lex-modal-back[hidden] {
        display: none;
      }

      .lex-modal-back:hover,
      .lex-modal-expand:hover,
      .lex-modal-close:hover {
        background: var(--lex-bg-tertiary);
        color: var(--lex-text-primary);
      }

      .lex-modal-back svg,
      .lex-modal-close svg {
        width: 18px;
        height: 18px;
      }

      .lex-modal-expand svg {
        width: 15px;
        height: 15px;
      }

      .lex-modal-expand:focus-visible {
        outline: none;
        box-shadow: 0 0 0 2px var(--lex-bg-primary), 0 0 0 4px var(--lex-bg-accent);
      }

      /* ── Expanded (fills the app window) ─────────────── */

      .lex-modal-panel:where(:has(> .lex-modal-header > .lex-modal-expand)) {
        min-height: 0;
        transition: max-width var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease),
                    max-height var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease),
                    min-height var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease),
                    border-radius var(--lex-duration-slide, 300ms) var(--lex-ease-out, ease);
      }

      .lex-modal-overlay.lex-modal-overlay--expanded {
        padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px)
                 env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
      }

      /* Beats size, the width attribute (inline max-width) and page overrides. */
      lex-modal .lex-modal-panel.lex-modal-panel--expanded {
        width: 100% !important;
        max-width: 100% !important;
        min-height: calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
        max-height: calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
        border-radius: 0;
      }

      @media (prefers-reduced-motion: reduce) {
        .lex-modal-panel:where(:has(> .lex-modal-header > .lex-modal-expand)) { transition: none; }
      }

      /* ── Body ────────────────────────────────────────── */

      .lex-modal-body {
        flex: 1 1 auto;
        padding: 20px;
        min-width: 0;
        min-height: 0;
        overflow-y: auto;
      }

      .lex-modal-body > slot-content[data-lex-modal-content] {
        display: block !important;
        min-width: 0;
        min-height: 0;
      }

      .lex-modal-panel--full .lex-modal-body {
        padding: 24px;
      }

      /* Flush body: content runs edge to edge */
      .lex-modal-panel.lex-modal-panel--flush > .lex-modal-body {
        padding: 0;
      }
      /* Full + flush: content can fill the whole body (e.g. an embedded page) */
      .lex-modal-panel--full.lex-modal-panel--flush > .lex-modal-body {
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .lex-modal-panel--full.lex-modal-panel--flush > .lex-modal-body > slot-content[data-lex-modal-content] {
        display: flex !important;
        flex: 1 1 auto;
        flex-direction: column;
      }

      /* ── Palette (command palette) ───────────────────── */

      .lex-modal-overlay--palette {
        align-items: flex-start;
        padding-top: 12vh;
      }

      .lex-modal-panel.lex-modal-panel--palette {
        max-width: 640px;
        max-height: calc(88vh - 32px);
      }

      .lex-modal-header[data-empty] {
        display: none;
      }
      .lex-modal-close[hidden] {
        display: none !important;
      }
      .lex-modal-body-text {
        white-space: pre-line;
        font-size: var(--lex-body-sm-size, 0.875rem);
        color: var(--lex-text-secondary);
        line-height: 1.6;
      }

      /* ── Footer / Actions ────────────────────────────── */

      .lex-modal-footer {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        flex: 0 0 auto;
        gap: 8px;
        padding: 12px 20px;
        border-top: 1px solid var(--lex-border-subtle, rgba(0,0,0,0.06));
        background: var(--lex-bg-secondary);
        min-width: 0;
      }

      .lex-modal-panel--full .lex-modal-footer {
        padding: 12px 24px;
      }

      .lex-modal-panel--full:not(:has(.lex-modal-header:not([data-empty]))) .lex-modal-footer {
        border-radius: 0;
      }

      .lex-modal-btn {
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
        transition: background 0.15s ease, opacity 0.15s ease;
        outline: none;
      }

      .lex-modal-btn:focus-visible {
        box-shadow: 0 0 0 2px var(--lex-bg-primary), 0 0 0 4px var(--lex-bg-accent);
      }

      .lex-modal-btn--cancel {
        background: var(--lex-color-gray-200);
        color: var(--lex-text-primary);
      }

      .lex-modal-btn--cancel:hover {
        background: var(--lex-color-gray-300);
      }

      .lex-modal-btn--confirm {
        background: var(--lex-bg-accent);
        color: var(--lex-text-on-accent);
      }

      .lex-modal-btn--confirm:hover {
        background: var(--lex-bg-accent-hover);
      }

      /* Variant: danger */
      .lex-modal-btn--danger {
        background: var(--lex-color-danger-500);
        color: var(--lex-color-white);
      }

      .lex-modal-btn--danger:hover {
        background: var(--lex-fill-danger-hover, var(--lex-color-danger-600));
      }

      /* Variant: info */
      .lex-modal-btn--info {
        background: var(--lex-color-info-500);
        color: var(--lex-color-white);
      }

      .lex-modal-btn--info:hover {
        background: var(--lex-fill-info-hover, var(--lex-color-info-600));
      }

      /* Variant: success */
      .lex-modal-btn--success {
        background: var(--lex-color-success-500);
        color: var(--lex-color-white);
      }

      .lex-modal-btn--success:hover {
        background: var(--lex-fill-success-hover, var(--lex-color-success-600));
      }

      /* ── Animations ──────────────────────────────────── */

      @keyframes lex-modal-fade-in {
        from { opacity: 0; }
        to   { opacity: 1; }
      }

      @keyframes lex-modal-slide-up {
        from {
          opacity: 0;
          transform: translateY(12px) scale(0.97);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      @keyframes lex-modal-slide-in-right {
        from { transform: translateX(100%); }
        to   { transform: translateX(0); }
      }

      /* ── Exit animations ─────────────────────────────── */

      @keyframes lex-modal-fade-out {
        from { opacity: 1; }
        to   { opacity: 0; }
      }

      @keyframes lex-modal-slide-down {
        from {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
        to {
          opacity: 0;
          transform: translateY(12px) scale(0.97);
        }
      }

      @keyframes lex-modal-slide-out-right {
        from { transform: translateX(0); }
        to   { transform: translateX(100%); }
      }

      .lex-modal-backdrop--closing {
        animation: lex-modal-fade-out var(--lex-duration-fade, 200ms) var(--lex-ease-in, ease) forwards;
      }

      .lex-modal-panel--closing {
        animation: lex-modal-slide-down var(--lex-duration-slide, 300ms) var(--lex-ease-in, ease) forwards;
      }

      .lex-modal-panel--full.lex-modal-panel--closing {
        animation: lex-modal-slide-out-right var(--lex-duration-slide, 300ms) var(--lex-ease-in, ease) forwards;
      }
    `;
    document.head.appendChild(style);
  }

  const CLOSE_SVG = '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>';
  const BACK_SVG = '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m15 18-6-6 6-6"/></svg>';

  // Monotonically increasing counter to generate unique aria-labelledby IDs.
  let _modalIdCounter = 0;

  class LexModal extends LexElement {
    static get properties() {
      return {
        heading:     { type: String, default: '' },
        open:        { type: Boolean, default: false, reflect: true },
        size:        { type: String, default: 'md' },       // sm | md | lg | xl | full
        confirmText: { type: String, default: 'Confirm' },
        cancelText:  { type: String, default: 'Cancel' },
        variant:     { type: String, default: 'default' },  // default | danger | info | success
        hideActions: { type: Boolean, default: false },
        closeOnOverlay: { type: Boolean, default: true },
        backButton:  { type: Boolean, default: false },
        backLabel:   { type: String, default: 'Back' },
        headerActions: { type: String, default: '' },
        footerContent: { type: String, default: '' },
        hideClose:   { type: Boolean, default: false },  // no header close button (pickers with their own Done/Cancel)
        closeOnEscape: { type: Boolean, default: true },  // close-on-escape="false" keeps Escape from closing
        flush:       { type: Boolean, default: false },  // no body padding
        width:       { type: String, default: '' },      // CSS length; overrides the size max-width
        palette:     { type: Boolean, default: false },  // command-palette layout (set before first render)
        expandable:  { type: Boolean, default: true }    // expand toggle left of close; expandable="false" hides it
      };
    }

    constructor() {
      super();
      // Unique ID used for the aria-labelledby / title element pair.
      this._titleId = 'lex-modal-title-' + (++_modalIdCounter);
      // Element focused before the modal opened — restored on close.
      this._previousFocus = null;
      // Cleanup function returned by FocusTrap.activate().
      this._focusTrapCleanup = null;
    }

    connected() {
      // connectedCallback already ran _performUpdate() synchronously,
      // so children have been captured and restored into <slot-content>.
      // Null out _originalChildren to prevent _restoreContent() from
      // re-cloning on subsequent updates — this preserves live DOM nodes
      // and any event listeners bound to them by page scripts.
      this._originalChildren = null;
      // Tracks whether this instance currently holds the ScrollLock.
      // Prevents double-unlock when the component re-renders while open.
      this._scrollLocked = false;
    }

    render() {
      injectStyles();

      // After first render, skip innerHTML replacement to preserve live children.
      // open/close is handled in updated() via CSS visibility.
      if (this._rendered) return null;
      this._rendered = true;

      const palette = !!this.palette;
      const isFull = this.size === 'full' && !palette;
      const OverlayExpand = window.Lex.OverlayExpand;
      this._expandable = !!OverlayExpand && OverlayExpand.isExpandable({ expandable: this.expandable, palette, size: this.size });
      const sizeCls = palette && this.size === 'full' ? 'md' : (this.size || 'md');
      const overlayCls = `lex-modal-overlay${isFull ? ' lex-modal-overlay--full' : ''}${palette ? ' lex-modal-overlay--palette' : ''}`;
      const panelCls = `lex-modal-panel lex-modal-panel--${sizeCls}${palette ? ' lex-modal-panel--palette' : ''}${(this.flush || palette) ? ' lex-modal-panel--flush' : ''}`;
      const widthCss = LexModal._safeLength(this.width);
      const panelStyle = widthCss ? ` style="max-width:${widthCss}"` : '';

      // Confirm button variant class
      const btnVariantMap = {
        default: 'lex-modal-btn--confirm',
        danger:  'lex-modal-btn--danger',
        info:    'lex-modal-btn--info',
        success: 'lex-modal-btn--success'
      };
      const confirmBtnCls = btnVariantMap[this.variant] || btnVariantMap.default;

      // aria-labelledby points to the heading element when a heading is provided.
      // A palette has no header, so its heading names the dialog directly.
      const labelledBy = !this.heading ? ''
        : (palette ? ` aria-label="${this.escapeHtml(this.heading)}"` : ` aria-labelledby="${this._titleId}"`);

      // Always render the full structure; starts hidden.
      let html = `<div class="${overlayCls}" style="display:none">`;
      html += `<div class="lex-modal-backdrop" data-action="overlay"></div>`;
      html += `<div class="${panelCls}" role="dialog" aria-modal="true"${labelledBy}${panelStyle}>`;

      // Header (a palette never has one). Without a heading it is rendered
      // hidden, so a heading set later shows it.
      if (!palette) {
        html += `<div class="lex-modal-header"${this.heading ? '' : ' data-empty'}>`;
        html += `<div class="lex-modal-title-group">`;
        html += `<button type="button" class="lex-modal-back" data-action="back" aria-label="${this.escapeHtml(this.backLabel || 'Back')}"${this.backButton ? '' : ' hidden'}>${BACK_SVG}</button>`;
        html += `<h3 id="${this._titleId}" class="lex-modal-title">${this.escapeHtml(this.heading)}</h3>`;
        html += `</div>`;
        if (this.headerActions) {
          html += `<div class="lex-modal-header-actions">${this.headerActions}</div>`;
        }
        if (this._expandable) html += OverlayExpand.buttonHtml('lex-modal-expand');
        html += `<button type="button" class="lex-modal-close" data-action="close" aria-label="Close dialog"${this.hideClose ? ' hidden' : ''}>${CLOSE_SVG}</button>`;
        html += `</div>`;
      }

      // Body
      html += `<div class="lex-modal-body"><slot-content data-lex-modal-content></slot-content></div>`;

      // Footer / Actions
      if (this.footerContent) {
        html += `<div class="lex-modal-footer">${this.footerContent}</div>`;
      } else if (!this.hideActions && !palette) {
        html += `<div class="lex-modal-footer">`;
        if (this.cancelText) {
          html += `<button type="button" class="lex-modal-btn lex-modal-btn--cancel" data-action="cancel">${this.escapeHtml(this.cancelText)}</button>`;
        }
        html += `<button type="button" class="lex-modal-btn ${confirmBtnCls}" data-action="confirm">${this.escapeHtml(this.confirmText)}</button>`;
        html += `</div>`;
      }

      html += `</div></div>`;

      return html;
    }

    _restoreContent() {
      const slot = this.querySelector('.lex-modal-body > slot-content[data-lex-modal-content]');
      if (slot && this._originalChildren) {
        slot.innerHTML = '';
        for (const node of this._originalChildren) {
          slot.appendChild(node.cloneNode(true));
        }
      }
    }

    updated(changedProps) {
      const overlay = this.querySelector('.lex-modal-overlay');

      // Sync heading text without re-render.
      // Also keep aria-labelledby on the panel in sync when heading changes.
      if (changedProps && changedProps.has('heading')) {
        const titleEl = this.querySelector('.lex-modal-title');
        if (titleEl) titleEl.textContent = this.heading;
        const headerEl = this.querySelector('.lex-modal-header');
        if (headerEl && !this.palette) headerEl.toggleAttribute('data-empty', !this.heading);
        const panel = this.querySelector('.lex-modal-panel');
        if (panel && this.palette) {
          if (this.heading) panel.setAttribute('aria-label', this.heading);
          else panel.removeAttribute('aria-label');
        } else if (panel) {
          if (this.heading) {
            panel.setAttribute('aria-labelledby', this._titleId);
          } else {
            panel.removeAttribute('aria-labelledby');
          }
        }
      }

      if (changedProps && (changedProps.has('flush') || changedProps.has('width'))) {
        const panel = this.querySelector('.lex-modal-panel');
        if (panel) {
          panel.classList.toggle('lex-modal-panel--flush', !!(this.flush || this.palette));
          panel.style.maxWidth = LexModal._safeLength(this.width);
        }
      }

      if (changedProps && changedProps.has('hideClose')) {
        const closeBtn = this.querySelector('.lex-modal-close');
        if (closeBtn) closeBtn.hidden = !!this.hideClose;
      }

      // Declarative footer: children marked data-slot="footer" move into the
      // footer (replacing the built-in confirm/cancel buttons).
      const slotContent = this.querySelector('.lex-modal-body slot-content');
      const slotted = slotContent ? slotContent.querySelectorAll('[data-slot="footer"]') : [];
      if (slotted.length) {
        const footer = this._ensureFooter(true);
        for (const child of slotted) footer.appendChild(child);
      }

      if (changedProps && (changedProps.has('backButton') || changedProps.has('backLabel'))) {
        const backBtn = this.querySelector('.lex-modal-back');
        if (backBtn) {
          backBtn.hidden = !this.backButton;
          backBtn.setAttribute('aria-label', this.backLabel || 'Back');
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
          const panel = this.querySelector('.lex-modal-panel');
          const backdrop = this.querySelector('.lex-modal-backdrop');
          if (panel && !panel.classList.contains('lex-modal-panel--closing')) {
            panel.classList.add('lex-modal-panel--closing');
            if (backdrop) backdrop.classList.add('lex-modal-backdrop--closing');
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
              panel.classList.remove('lex-modal-panel--closing');
              if (backdrop) backdrop.classList.remove('lex-modal-backdrop--closing');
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
              panel.classList.remove('lex-modal-panel--closing');
              if (backdrop) backdrop.classList.remove('lex-modal-backdrop--closing');
            };
            // Store for cleanup if disconnected during animation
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
      const panel = this.querySelector('.lex-modal-panel');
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

      this.delegate('click', '[data-action="confirm"]', () => {
        this.emit('lex-confirm');
        // A lex-confirm listener can call keepOpen() to stay open (e.g. a
        // required field is empty).
        if (this._keepOpenOnce) { this._keepOpenOnce = false; return; }
        this.open = false;
      });

      this.delegate('click', '[data-action="cancel"]', () => {
        this.emit('lex-cancel');
        this.open = false;
      });

      this.delegate('click', '[data-action="back"]', () => {
        this.emit('lex-back');
      });

      this.delegate('click', '[data-action="close"]', () => {
        this.emit('lex-close');
        this.open = false;
      });

      this.delegate('click', '[data-action="expand"]', () => this.toggleExpanded());

      if (this.closeOnOverlay) {
        this.delegate('click', '[data-action="overlay"]', () => {
          this.emit('lex-close');
          this.open = false;
        });
      }

      // ESC key to close
      const escHandler = (e) => {
        if (e.key === 'Escape' && this.open && this.closeOnEscape !== false) {
          const stack = window.Lex && window.Lex.OverlayStack;
          if (stack && (!stack.isTop(this) || !stack.claimEscape(e))) return;
          this.emit('lex-close');
          this.open = false;
        }
      };
      document.addEventListener('keydown', escHandler);
      this._eventCleanups.push(() => document.removeEventListener('keydown', escHandler));

      // Unlock body scroll on close — only if this instance locked it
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

    // The footer element, created if needed. replaceBuiltIns drops the built-in
    // confirm/cancel buttons the first time custom content arrives.
    _ensureFooter(replaceBuiltIns) {
      const panel = this.querySelector('.lex-modal-panel');
      if (!panel) return null;
      let footer = panel.querySelector(':scope > .lex-modal-footer');
      if (!footer) {
        footer = document.createElement('div');
        footer.className = 'lex-modal-footer';
        panel.appendChild(footer);
      } else if (replaceBuiltIns && !footer.dataset.lexCustom) {
        footer.querySelectorAll('[data-action="confirm"], [data-action="cancel"]').forEach((btn) => btn.remove());
      }
      if (replaceBuiltIns) footer.dataset.lexCustom = 'true';
      return footer;
    }

    // Replace the footer after first render (footer-content only applies to
    // the first render). html is trusted markup.
    setFooterContent(html) {
      const footer = this._ensureFooter(true);
      if (footer) footer.innerHTML = html || '';
    }

    // Replace the header actions after first render. html is trusted markup.
    setHeaderActions(html) {
      const header = this.querySelector('.lex-modal-header');
      if (!header) return;
      let actions = header.querySelector('.lex-modal-header-actions');
      if (!actions) {
        actions = document.createElement('div');
        actions.className = 'lex-modal-header-actions';
        const close = header.querySelector('.lex-modal-expand') || header.querySelector('.lex-modal-close');
        header.insertBefore(actions, close || null);
      }
      actions.innerHTML = html || '';
    }

    // The element the body content lives in (inside .lex-modal-body). Use it
    // instead of querying the modal's internal markup.
    get contentRoot() {
      return this.querySelector('.lex-modal-body > slot-content[data-lex-modal-content]') || this.querySelector('.lex-modal-body');
    }

    // A CSS length for the panel width, or '' when the value could break out
    // of the style attribute.
    static _safeLength(value) {
      const text = String(value == null ? '' : value).trim();
      if (!text) return '';
      const forbidden = [';', '{', '}', '<', '>', '"', "'", '\\'];
      for (const ch of forbidden) {
        if (text.indexOf(ch) !== -1) return '';
      }
      return text;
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
      const panel = this.querySelector('.lex-modal-panel');
      const overlay = this.querySelector('.lex-modal-overlay');
      if (panel) panel.classList.toggle('lex-modal-panel--expanded', on);
      if (overlay) overlay.classList.toggle('lex-modal-overlay--expanded', on);
      window.Lex.OverlayExpand.sync(this.querySelector('.lex-modal-expand'), on);
    }

    // Call from a lex-confirm listener to keep the modal open this time.
    keepOpen() {
      this._keepOpenOnce = true;
    }

    // --- Static API ---

    static confirm(title, message, onConfirm, options = {}) {
      const modal = document.createElement('lex-modal');
      modal.heading = title;
      modal.variant = options.variant || 'default';
      modal.confirmText = options.confirmText || 'Confirm';
      // cancelText: null (alert) means one button; '' keeps the footer from drawing Cancel.
      modal.cancelText = options.cancelText === null ? '' : (options.cancelText || 'Cancel');
      modal.size = options.size || 'md';
      modal.expandable = false;  // small confirm/alert dialogs never expand
      modal.innerHTML = `<p class="lex-modal-body-text">${message}</p>`;
      modal.open = true;

      modal.addEventListener('lex-confirm', () => {
        if (onConfirm) onConfirm();
        removeAfterClose(modal);
      });
      modal.addEventListener('lex-cancel', () => removeAfterClose(modal));
      modal.addEventListener('lex-close', () => removeAfterClose(modal));

      document.body.appendChild(modal);
      return modal;
    }

    static alert(title, message, options = {}) {
      return LexModal.confirm(title, message, null, {
        ...options,
        confirmText: options.confirmText || 'OK',
        cancelText: null
      });
    }

    // --- Promise API (replaces window.confirm / alert / prompt) ---
    // These escape the message by default: pass plain text, or opts.html = true
    // for trusted markup. (confirm/alert above keep taking raw HTML.)

    static _escapeText(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    }

    /** Resolves true on confirm, false on cancel, close or overlay click. */
    static confirmAsync(title, message, options = {}) {
      return new Promise((resolve) => {
        let settled = false;
        const settle = (value) => { if (!settled) { settled = true; resolve(value); } };
        const body = options.html ? message : LexModal._escapeText(message);
        const modal = LexModal.confirm(title, body, () => settle(true), options);
        modal.addEventListener('lex-cancel', () => settle(false));
        modal.addEventListener('lex-close', () => settle(false));
      });
    }

    /** Resolves once the alert is dismissed in any way. */
    static alertAsync(title, message, options = {}) {
      return new Promise((resolve) => {
        let settled = false;
        const settle = () => { if (!settled) { settled = true; resolve(); } };
        const body = options.html ? message : LexModal._escapeText(message);
        const modal = LexModal.alert(title, body, options);
        modal.addEventListener('lex-confirm', settle);
        modal.addEventListener('lex-cancel', settle);
        modal.addEventListener('lex-close', settle);
      });
    }

    /**
     * Ask for one line of text. Resolves the trimmed value on confirm, null on
     * cancel or close. opts: label, value, placeholder, confirmText, cancelText,
     * required (confirm stays put while empty), message (text above the field).
     */
    static prompt(title, options = {}) {
      return new Promise((resolve) => {
        let settled = false;
        const esc = LexModal._escapeText;
        const modal = document.createElement('lex-modal');
        modal.heading = title;
        modal.size = options.size || 'sm';
        modal.expandable = false;
        modal.confirmText = options.confirmText || 'OK';
        modal.cancelText = options.cancelText || 'Cancel';
        const useLexInput = !!(window.customElements && window.customElements.get('lex-input'));
        const field = useLexInput
          ? `<lex-input data-lex-prompt-input label="${esc(options.label || '')}" value="${esc(options.value || '')}" placeholder="${esc(options.placeholder || '')}"></lex-input>`
          : `<label class="lex-modal-body-text">${esc(options.label || '')}<input data-lex-prompt-input type="text" value="${esc(options.value || '')}" placeholder="${esc(options.placeholder || '')}" style="display:block;width:100%;margin-top:6px"></label>`;
        modal.innerHTML = (options.message ? `<p class="lex-modal-body-text">${esc(options.message)}</p>` : '') + field;
        const readValue = () => {
          const input = modal.querySelector('[data-lex-prompt-input]');
          return String(input && input.value != null ? input.value : '').trim();
        };
        const finish = (value) => {
          if (settled) return;
          settled = true;
          resolve(value);
          removeAfterClose(modal);
        };
        modal.addEventListener('lex-confirm', (event) => {
          const value = readValue();
          if (options.required && !value) {
            modal.keepOpen();
            return;
          }
          finish(value);
        });
        modal.addEventListener('lex-cancel', () => finish(null));
        modal.addEventListener('lex-close', () => finish(null));
        modal.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && event.target && event.target.closest && event.target.closest('[data-lex-prompt-input]')) {
            event.preventDefault();
            const value = readValue();
            if (options.required && !value) return;
            modal.open = false;
            finish(value);
          }
        });
        modal.open = true;
        document.body.appendChild(modal);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            const input = modal.querySelector('[data-lex-prompt-input]');
            if (input && typeof input.focus === 'function') input.focus();
          });
        }
      });
    }

    /**
     * Open a modal with custom content.
     *   Lex.Modal.open({ heading, content, size, hideActions, ... })
     * Returns the modal element.
     */
    static open(options = {}) {
      const modal = document.createElement('lex-modal');
      modal.heading = options.heading || '';
      modal.variant = options.variant || 'default';
      modal.size = options.size || 'md';
      modal.hideActions = options.hideActions !== undefined ? options.hideActions : true;
      modal.closeOnOverlay = options.closeOnOverlay !== undefined ? options.closeOnOverlay : true;
      modal.backButton = options.backButton === true;
      modal.backLabel = options.backLabel || 'Back';
      modal.headerActions = options.headerActions || '';
      modal.footerContent = options.footerContent || '';
      if (options.hideClose !== undefined) modal.hideClose = !!options.hideClose;
      if (options.closeOnEscape !== undefined) modal.closeOnEscape = options.closeOnEscape !== false;
      if (options.flush !== undefined) modal.flush = !!options.flush;
      if (options.width) modal.width = String(options.width);
      if (options.palette !== undefined) modal.palette = !!options.palette;
      if (options.expandable !== undefined) modal.expandable = options.expandable !== false;

      if (options.content) {
        if (typeof options.content === 'string') {
          modal.innerHTML = options.content;
        } else if (window.Node && options.content instanceof window.Node) {
          modal.appendChild(options.content);
        }
      }
      modal.open = true;

      // Expose the component's standard close lifecycle to custom-footers.
      modal.removeAfterClose = () => removeAfterClose(modal);

      modal.addEventListener('lex-close', () => removeAfterClose(modal));
      modal.addEventListener('lex-cancel', () => removeAfterClose(modal));

      if (options.onConfirm) {
        modal.hideActions = false;
        modal.confirmText = options.confirmText || 'Confirm';
        modal.cancelText = options.cancelText || 'Cancel';
        modal.addEventListener('lex-confirm', () => {
          options.onConfirm();
          removeAfterClose(modal);
        });
      }

      document.body.appendChild(modal);
      return modal;
    }
  }

  defineLex('lex-modal', LexModal);

  // Expose static API globally
  window.Lex.Modal = LexModal;
})();
