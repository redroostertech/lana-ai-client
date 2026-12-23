/* Lex.Toast.show(message, type, { duration, action, dismissible, icon, title, groupKey })
   duration 0 keeps a notice until dismissed. Supply a groupKey for related
   messages with different text. Otherwise only matching messages stack. */
(function () {
  'use strict';

  const { LexElement, defineLex } = window.Lex;
  const paths = {
    success: 'M5 12l4 4L19 6',
    warning: 'M12 9v4m0 4h.01M10.3 4a2 2 0 013.4 0l8 14a2 2 0 01-1.7 3H4a2 2 0 01-1.7-3z',
    error: 'M12 8v5m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0',
    info: 'M18 8a6 6 0 00-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2.4 2.4 0 004 0',
    close: 'M6 6l12 12M18 6L6 18',
    expand: 'M6 9l6 6 6-6'
  };

  function svg(name) {
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[name] + '"/></svg>';
  }

  function node(tag, name, text) {
    const el = document.createElement(tag);
    el.className = name;
    if (tag === 'button') el.type = 'button';
    if (text) el.textContent = text;
    return el;
  }

  // One card shape for saved notifications and transient feedback. Only
  // developer-supplied SVG can be markup. All notification copy is plain text.
  function card({ type, title, message, time, icon, unread, onOpen }) {
    const el = node(onOpen ? 'button' : 'div', 'lana-notice');
    el.dataset.tone = type || 'info';
    el.dataset.testid = 'notice.card';
    const tile = node('span', 'lana-notice-icon');
    tile.setAttribute('aria-hidden', 'true');
    tile.innerHTML = icon || svg(Object.hasOwn(paths, type) ? type : 'info');
    const content = node('span', 'lana-notice-content');
    const line = node('span', 'lana-notice-line');
    if (unread) {
      const dot = node('span', 'lana-notice-unread');
      dot.setAttribute('aria-label', 'Unread');
      dot.setAttribute('role', 'img');
      line.append(dot);
    }
    line.append(node('span', 'lana-notice-title', title || message));
    if (time) line.append(node('span', 'lana-notice-time', time));
    content.append(line);
    if (title && message && message !== title) content.append(node('span', 'lana-notice-body', message));
    el.append(tile, content);
    if (onOpen) el.addEventListener('click', onOpen);
    return el;
  }

  // A collapsed stack has one accessible control. Opening the stack never
  // invokes the top notification, changes its read state or discards actions.
  function stack(cards, { expanded = false, onToggle, onClear, unread = 0 } = {}) {
    const root = node('div', 'lana-stack');
    root.dataset.testid = 'notice.stack';
    const contents = node('div', 'lana-stack-cards');
    contents.append(...cards);
    root.append(contents);
    if (cards.length === 1) return root;

    // A read top card can still cover unread notifications.
    if (unread && !cards[0].querySelector('.lana-notice-unread')) {
      const marker = node('span', 'lana-notice-unread lana-stack-unread');
      cards[0].querySelector('.lana-notice-line').prepend(marker);
    }

    const toggle = node('button', 'lana-stack-toggle');
    toggle.dataset.testid = 'notice.toggle';
    const count = cards.length + ' notifications';
    const text = node('span', 'lana-stack-label');
    toggle.append(text);
    const arrow = node('span', 'lana-stack-arrow');
    arrow.innerHTML = svg('expand');
    toggle.append(arrow);
    root.prepend(toggle);
    if (onClear) {
      const clear = node('button', 'lana-stack-clear', 'Clear all');
      clear.dataset.testid = 'notice.clear';
      clear.setAttribute('aria-label', 'Clear all ' + count);
      clear.addEventListener('click', onClear);
      root.prepend(clear);
    }
    function update() {
      root.classList.toggle('is-closed', !expanded);
      root.classList.toggle('is-open', expanded);
      contents.inert = !expanded;
      toggle.setAttribute('aria-expanded', String(expanded));
      text.textContent = expanded ? 'Show less' : cards.length;
      const summary = cards[0].querySelector('.lana-notice-title').textContent;
      const status = unread ? ', ' + unread + ' unread' : '';
      toggle.setAttribute('aria-label', (expanded ? 'Collapse ' : 'Show ') + count + status + ', latest: ' + summary);
      if (expanded) {
        root.prepend(node('span', 'lana-stack-heading', count + status));
      } else {
        root.querySelector('.lana-stack-heading')?.remove();
      }
    }
    root.addEventListener('click', event => {
      if (!expanded && event.target === root) toggle.click();
    });
    toggle.addEventListener('click', () => {
      expanded = !expanded;
      update();
      onToggle?.(expanded);
    });
    update();
    return root;
  }

  window.Lex.NoticeStack = { card, stack };

  let container;
  const groups = new Map();
  function ensureContainer() {
    if (container?.isConnected) return;
    groups.clear();
    container = node('div', 'lana-toast-tray');
    container.id = 'lex-toast-container';
    container.setAttribute('aria-label', 'Notifications');
    container.setAttribute('role', 'region');
    document.body.append(container);
  }

  class ToastGroup {
    constructor(key) {
      this.key = key;
      this.entries = [];
      this.host = node('div', 'lana-toast-group');
      this.host.addEventListener('mouseenter', () => this.pause());
      this.host.addEventListener('mouseleave', () => this.resume());
      this.host.addEventListener('focusin', () => this.pause());
      this.host.addEventListener('focusout', () => queueMicrotask(() => this.resume()));
    }

    pause() {
      for (const entry of this.entries) {
        if (!entry.timer) continue;
        clearTimeout(entry.timer);
        entry.timer = null;
        entry.left = Math.max(0, entry.left - (performance.now() - entry.start));
      }
    }

    resume() {
      if (this.host.matches(':hover, :focus-within')) return;
      for (const entry of this.entries) {
        if (!entry.duration || entry.timer) continue;
        entry.start = performance.now();
        entry.timer = setTimeout(() => this.dismiss(entry), entry.left);
      }
    }

    add(entry) {
      this.pause();
      this.entries.unshift(entry);
      // Keep a burst together for a full reading interval from the latest arrival.
      for (const item of this.entries) item.left = item.duration;
      container.prepend(this.host);
      this.render();
    }

    dismiss(entry) {
      this.pause();
      this.entries = entry ? this.entries.filter(item => item !== entry) : [];
      if (!this.entries.length) {
        groups.delete(this.key);
        this.host.remove();
        return;
      }
      this.render();
    }

    render() {
      const hadFocus = this.host.matches(':focus-within');
      const cards = this.entries.map(entry => entry.el);
      if (cards.length === 1) this.expanded = false;
      this.host.replaceChildren(stack(cards, {
        expanded: this.expanded,
        onToggle: open => { this.expanded = open; },
        onClear: this.entries.every(entry => entry.dismissible) ? () => this.dismiss() : null
      }));
      if (hadFocus) this.host.querySelector('.lana-stack-toggle, .lex-toast-close, .lex-toast-action')?.focus();
      this.resume();
    }
  }

  class LexToast extends LexElement {
    static get properties() {
      return {
        message: { type: String, default: '' },
        type: { type: String, default: 'info' },
        duration: { type: Number, default: 4000 }
      };
    }

    connected() {
      if (this.message) LexToast.show(this.message, this.type, { duration: this.duration });
    }
    render() { return ''; }

    static show(message, type = 'info', opts = {}) {
      ensureContainer();
      if (typeof opts === 'number') opts = { duration: opts };
      const { duration = 4000, dismissible = true, action, icon, title, time, groupKey, onOpen } = opts;
      const tone = ['success', 'warning', 'error'].includes(type) ? type : 'info';
      const key = JSON.stringify([tone, groupKey ?? null, groupKey == null ? (title || String(message).trim()) : null]);
      if (!groups.has(key)) groups.set(key, new ToastGroup(key));
      const group = groups.get(key);
      const el = card({ type: tone, message, title, icon, time });
      el.classList.add('lex-toast');
      el.setAttribute('role', tone === 'error' ? 'alert' : 'status');
      el.setAttribute('aria-live', tone === 'error' ? 'assertive' : 'polite');
      const entry = { el, duration: Math.max(0, Number(duration)), dismissible };
      const close = () => group.dismiss(entry);
      if (onOpen) {
        const open = node('button', 'lex-toast-open');
        open.setAttribute('aria-label', String(title || message));
        open.addEventListener('click', () => { close(); onOpen(); });
        el.append(open);
      }
      if (action?.label) {
        const button = node('button', 'lex-toast-action', action.label);
        button.addEventListener('click', () => { close(); action.onClick?.(); });
        el.querySelector('.lana-notice-content').append(button);
      }
      if (dismissible) {
        const button = node('button', 'lex-toast-close');
        button.setAttribute('aria-label', 'Dismiss');
        button.dataset.testid = 'notice.dismiss';
        button.innerHTML = svg('close');
        button.addEventListener('click', close);
        el.append(button);
      }
      group.add(entry);
      return el;
    }

    static success(message, opts) { return LexToast.show(message, 'success', opts); }
    static error(message, opts) { return LexToast.show(message, 'error', opts); }
    static info(message, opts) { return LexToast.show(message, 'info', opts); }
    static warning(message, opts) { return LexToast.show(message, 'warning', opts); }
  }

  defineLex('lex-toast', LexToast);
  window.Lex.Toast = LexToast;
})();
