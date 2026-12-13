/* ==========================================================================
   Lex UI — <lex-chat-thread>
   Scrollable message container with smart auto-scroll, pagination,
   and imperative child management (render returns null).
   ========================================================================== */

/* --------------------------------------------------------------------------
   ScrollFollow: pure "keep the newest content in view" decisions.
   The thread follows the bottom until the person scrolls up on purpose;
   then new content shows a "Jump to latest" control instead of moving
   them. Content can grow from anywhere (streamed text, approval cards,
   status lines), so the thread feeds every size change in as 'content'.
   Only a scroll that follows the person's own input (wheel, touch, keys,
   scrollbar drag) can stop following: reflow while the dock resizes,
   scroll anchoring and smooth-scroll animations also move scrollTop up.
   A live answer taller than the view is read from its first line: once
   following would push the answer's top out of view, the thread holds
   there and offers "Jump to latest" (event.anchorTop, 2026-12-08).
   -------------------------------------------------------------------------- */
(function (global) {
  'use strict';

  // A scroll that moves up and leaves more than this gap is the person's
  // doing; a shrink that clamps scrollTop lands at the bottom instead.
  var USER_SCROLL_GAP = 2;

  function distanceFromBottom(m) {
    if (!m) return 0;
    return Math.max(0, (m.scrollHeight || 0) - (m.scrollTop || 0) - (m.clientHeight || 0));
  }

  function isNearBottom(m, threshold) {
    return distanceFromBottom(m) < (threshold == null ? 100 : threshold);
  }

  function initialState() {
    return { following: true, unseen: false, lastScrollTop: 0, held: false };
  }

  /**
   * @param {{following:boolean, unseen:boolean, lastScrollTop:number}} state
   * @param {{type:'scroll'|'content'|'send'|'jump'|'reset', metrics?:Object,
   *          userInitiated?:boolean, anchorTop?:number}} event  userInitiated:
   *          the scroll came right after the person's own wheel, touch, key or
   *          drag input. anchorTop: on 'content' during a live answer, the
   *          scrollTop that puts that answer's top at the top of the view
   * @param {number} threshold near-bottom distance in px
   * @returns {{state:Object, scroll:boolean, scrollTo:(number|null), showJump:boolean}}
   */
  function nextFollowState(state, event, threshold) {
    var s = Object.assign(initialState(), state || {});
    var m = event && event.metrics;
    var type = event && event.type;
    var scroll = false;
    var scrollTo = null;

    if (type === 'send' || type === 'jump' || type === 'reset') {
      s.following = true;
      s.unseen = false;
      s.held = false;
      scroll = type !== 'reset';
    } else if (type === 'scroll' && m) {
      var top = m.scrollTop || 0;
      var movedUp = top < s.lastScrollTop;
      var dist = distanceFromBottom(m);
      if (movedUp && dist > USER_SCROLL_GAP && event.userInitiated) {
        s.following = false;
      } else if (!movedUp && dist < threshold && (!s.held || event.userInitiated)) {
        // After a hold, only the person's own scroll resumes following.
        s.following = true;
        s.unseen = false;
        s.held = false;
      }
      s.lastScrollTop = top;
    } else if (type === 'content') {
      var anchor = event.anchorTop;
      var bottomTop = m ? Math.max(0, (m.scrollHeight || 0) - (m.clientHeight || 0)) : 0;
      if (s.following && m && typeof anchor === 'number' && bottomTop > anchor) {
        // Following would scroll the answer's first line away: hold it.
        s.following = false;
        s.unseen = true;
        s.held = true;
        scrollTo = Math.max(0, anchor);
        s.lastScrollTop = scrollTo;
      } else if (s.following) scroll = true;
      else s.unseen = true;
    }

    var showJump = !s.following && (s.unseen || (m ? distanceFromBottom(m) >= threshold : false));
    return { state: s, scroll: scroll, scrollTo: scrollTo, showJump: showJump };
  }

  var api = {
    distanceFromBottom: distanceFromBottom,
    isNearBottom: isNearBottom,
    initialState: initialState,
    nextFollowState: nextFollowState
  };

  if (global.Lex) {
    global.Lex.Chat = global.Lex.Chat || {};
    global.Lex.Chat.ScrollFollow = api;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

(function (global) {
  'use strict';

  if (!global.Lex || !global.Lex.Chat || !global.Lex.Chat.ScrollFollow) return;
  const { LexElement, ChatFormat } = global.Lex;
  const ScrollFollow = global.Lex.Chat.ScrollFollow;
  // Scroll events this soon after wheel/touch/key input are the person's.
  const USER_SCROLL_WINDOW_MS = 600;
  // Room above a held answer, so the end of the question still shows.
  const ANSWER_TOP_ROOM = 24;
  const USER_SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];
  const Chat = global.Lex.Chat || {};
  if (!LexElement) { console.error('[lex-chat-thread] LexElement not loaded'); return; }

  let stylesInjected = false;

  function injectStyles() {
    if (stylesInjected) return;
    stylesInjected = true;

    const style = document.createElement('style');
    style.id = 'lex-chat-thread-styles';
    style.textContent = `
      lex-chat-thread {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: hidden;
        position: relative;
      }

      /* Soft fade at bottom edge where thread meets composer */
      lex-chat-thread::after {
        content: '';
        position: absolute;
        bottom: 0;
        left: 0;
        right: 0;
        height: 40px;
        background: linear-gradient(
          to bottom,
          transparent 0%,
          var(--lex-chat-bg, #f8f8f6) 100%
        );
        pointer-events: none;
        z-index: 1;
      }

      .lex-chat-thread-scroller {
        flex: 1;
        overflow-y: auto;
      }

      .lex-chat-thread-container {
        display: flex;
        flex-direction: column;
        gap: 24px;
        padding: 24px 16px;
      }

      .lex-chat-thread-anchor {
        height: 1px;
        width: 100%;
      }

      /* Welcome message */
      .lex-chat-welcome {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-end;
        flex: 1;
        padding: 24px;
        padding-bottom: 12px;
        text-align: center;
      }

      .lex-chat-welcome-subtitle {
        font-size: var(--lex-heading-h2-size, 1.5rem);
        font-weight: 600;
        color: var(--lex-chat-text);
        max-width: 500px;
        line-height: 1.4;
      }

      /* Jump to latest: shown when the person scrolled up and newer
         content is below. Sits above the bottom fade. */
      .lex-chat-jump-latest {
        position: absolute;
        left: 50%;
        bottom: 16px;
        transform: translateX(-50%);
        z-index: 2;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 500;
        color: var(--lex-chat-text);
        background: var(--lex-chat-bg-surface, var(--lex-surface-primary, #fff));
        border: 1px solid var(--lex-chat-border-soft, var(--lex-border-default, #e5e7eb));
        border-radius: 999px;
        box-shadow: var(--lex-shadow-md, 0 4px 12px rgba(0, 0, 0, 0.12));
        cursor: pointer;
      }
      .lex-chat-jump-latest[hidden] { display: none; }
      .lex-chat-jump-latest:hover {
        background: var(--lex-bg-hover, var(--lex-chat-bg-surface, #f3f4f6));
      }
      .lex-chat-jump-latest:focus-visible {
        outline: 2px solid var(--lex-chat-accent, #4f46e5);
        outline-offset: 2px;
      }

      /* Load more trigger */
      .lex-chat-load-more {
        display: flex;
        justify-content: center;
        padding: 8px;
      }
      .lex-chat-load-more-btn {
        font-size: 11px;
        font-weight: 500;
        color: var(--lex-chat-text-dim);
        background: none;
        border: 1px solid var(--lex-chat-border-soft);
        border-radius: var(--lex-radius-md, 6px);
        padding: 4px 12px;
        cursor: pointer;
        transition: background var(--lex-transition-fast, 0.15s);
      }
      .lex-chat-load-more-btn:hover {
        background: var(--lex-chat-bg-surface);
      }
    `;
    document.head.appendChild(style);
  }

  // Breathing logo for welcome
  const WELCOME_LOGO = `
    <div class="lex-chat-indicator lex-chat-indicator--static">
      <svg class="lex-chat-indicator-corner lex-chat-indicator-corner--tl" width="8" height="8" viewBox="0 0 8 8" fill="none">
        <path d="M0 0L8 0M0 0L0 8" stroke="currentColor" stroke-width="1.5"/>
      </svg>
      <svg class="lex-chat-indicator-corner lex-chat-indicator-corner--br" width="8" height="8" viewBox="0 0 8 8" fill="none">
        <path d="M8 8L0 8M8 8L8 0" stroke="currentColor" stroke-width="1.5"/>
      </svg>
    </div>`;

  class LexChatThread extends LexElement {

    static get properties() {
      return {
        scrollThreshold: { type: Number, default: 100, attribute: 'scroll-threshold' },
        loading:         { type: Boolean, default: false, reflect: true },
        hasMore:         { type: Boolean, default: false, attribute: 'has-more' }
      };
    }

    constructor() {
      super();
      this._scroller = null;
      this._container = null;
      this._anchor = null;
      this._lastAssistantMsg = null;
      this._messages = [];
      this._follow = ScrollFollow.initialState();
      this._jumpBtn = null;
      this._resizeObserver = null;
      this._scrollFrame = 0;
      this._userScrollAt = 0;
      this._userDragging = false;
    }

    connected() {
      injectStyles();
      this._buildDOM();
    }

    disconnected() {
      if (this._resizeObserver) this._resizeObserver.disconnect();
      this._resizeObserver = null;
      if (this._scrollFrame) cancelAnimationFrame(this._scrollFrame);
      this._scrollFrame = 0;
      if (this._onPointerUp) document.removeEventListener('pointerup', this._onPointerUp);
      this._onPointerUp = null;
    }

    // Imperative DOM management — don't re-render
    render() { return null; }

    _buildDOM() {
      this.innerHTML = `
        <div class="lex-chat-thread-scroller" data-scroller>
          <div class="lex-chat-thread-container" data-container></div>
          <div class="lex-chat-thread-anchor" data-anchor></div>
        </div>
        <button type="button" class="lex-chat-jump-latest" data-jump-latest hidden aria-label="Jump to latest message">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>
          <span>Jump to latest</span>
        </button>`;

      this._scroller = this.querySelector('[data-scroller]');
      this._container = this.querySelector('[data-container]');
      this._anchor = this.querySelector('[data-anchor]');
      this._jumpBtn = this.querySelector('[data-jump-latest]');
      this._follow = ScrollFollow.initialState();

      if (this._jumpBtn) {
        this._jumpBtn.addEventListener('click', () => this._applyFollow({ type: 'jump' }));
      }

      if (this._scroller) {
        // Remember the person's own scrolling input so a scroll event can
        // be told apart from layout moving scrollTop.
        const markUserScroll = () => { this._userScrollAt = Date.now(); };
        this._scroller.addEventListener('wheel', markUserScroll, { passive: true });
        this._scroller.addEventListener('touchmove', markUserScroll, { passive: true });
        this.addEventListener('keydown', (e) => {
          if (USER_SCROLL_KEYS.indexOf(e.key) !== -1) markUserScroll();
        });
        this._scroller.addEventListener('pointerdown', (e) => {
          // Scrollbar drag: the pointer lands on the scroller itself.
          if (e.target === this._scroller) this._userDragging = true;
        });
        if (this._onPointerUp) document.removeEventListener('pointerup', this._onPointerUp);
        this._onPointerUp = () => {
          if (this._userDragging) markUserScroll();
          this._userDragging = false;
        };
        document.addEventListener('pointerup', this._onPointerUp);

        this._scroller.addEventListener('scroll', () => {
          const userInitiated = this._userDragging || (Date.now() - this._userScrollAt) < USER_SCROLL_WINDOW_MS;
          if (userInitiated && !this._userDragging) this._userScrollAt = Date.now();
          // A person who scrolls during an answer has taken over: no hold.
          if (userInitiated) this._anchorMsg = null;
          this._applyFollow({ type: 'scroll', userInitiated });
          // Scroll-to-top detection for pagination
          if (this._scroller.scrollTop < 20 && this.hasMore && !this.loading) {
            this.emit('lex-thread-scroll-top');
          }
        }, { passive: true });
      }

      // Any growth (streamed text, cards appended straight into the
      // container, status lines) or a resized viewport (full screen,
      // composer growing) keeps the newest content in view while following.
      if (this._resizeObserver) this._resizeObserver.disconnect();
      if (typeof ResizeObserver === 'function' && this._scroller && this._container) {
        this._resizeObserver = new ResizeObserver(() => this._applyFollow({ type: 'content' }));
        this._resizeObserver.observe(this._container);
        this._resizeObserver.observe(this._scroller);
      }
    }

    _metrics() {
      const el = this._scroller;
      return el ? { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight } : null;
    }

    _applyFollow(event) {
      if (event.type === 'send' || event.type === 'jump' || event.type === 'reset') this._anchorMsg = null;
      const anchorTop = event.type === 'content' ? this._anchorTop() : null;
      const result = ScrollFollow.nextFollowState(
        this._follow,
        Object.assign({ metrics: this._metrics(), anchorTop }, event),
        this.scrollThreshold
      );
      this._follow = result.state;
      if (this._jumpBtn) this._jumpBtn.hidden = !result.showJump;
      if (result.scrollTo != null) {
        // Held once per answer; the person takes it from here.
        this._anchorMsg = null;
        const el = this._scroller;
        if (typeof el.scrollTo === 'function') el.scrollTo({ top: result.scrollTo, behavior: 'instant' });
        else el.scrollTop = result.scrollTo;
      } else if (result.scroll) this._scheduleScrollToBottom(event.type === 'jump' ? 'smooth' : 'instant');
    }

    // The scrollTop that shows the live answer's first line at the top of
    // the view, with a little room above it; null when no answer is live.
    _anchorTop() {
      const msg = this._anchorMsg;
      if (!msg || !msg.isConnected || !this._scroller) return null;
      const offset = msg.getBoundingClientRect().top - this._scroller.getBoundingClientRect().top;
      return Math.round(this._scroller.scrollTop + offset - ANSWER_TOP_ROOM);
    }

    _scrollToEnd(behavior) {
      const el = this._scroller;
      // 'instant' overrides a page-level scroll-behavior: smooth, so a
      // streaming reply does not chase a stale animation target.
      if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: behavior || 'instant' });
      else el.scrollTop = el.scrollHeight;
    }

    _scheduleScrollToBottom(behavior) {
      if (!this._scroller) return;
      // A hidden window runs no animation frames; scroll now so the newest
      // content is in view when the person comes back.
      if (typeof document !== 'undefined' && document.hidden) {
        this._scrollToEnd('instant');
        return;
      }
      if (this._scrollFrame) cancelAnimationFrame(this._scrollFrame);
      this._scrollFrame = requestAnimationFrame(() => {
        this._scrollFrame = 0;
        // The person may have scrolled up since this was queued.
        if (!this._follow.following || !this._scroller) return;
        this._scrollToEnd(behavior);
      });
    }

    // ---------------------------------------------------------------------------
    // Public API
    // ---------------------------------------------------------------------------

    /**
     * Add a message to the thread.
     * @param {string} role - 'user' | 'assistant' | 'system'
     * @param {string} content
     * @param {Object} meta - { messageId, timestamp, citations, references, artifacts }
     * @returns {HTMLElement} The created lex-chat-message element
     */
    addMessage(role, content, meta = {}) {
      if (!this._container) return null;
      if ((role === 'user' || role === 'assistant') && this._lastAssistantMsg?.setContinuationAction) {
        this._lastAssistantMsg.setContinuationAction(null);
      }

      // Hide welcome if present
      const welcome = this._container.querySelector('.lex-chat-welcome');
      if (welcome) welcome.remove();

      const msg = document.createElement('lex-chat-message');
      msg.role = role;
      msg.content = content;
      if (meta.messageId) msg.messageId = meta.messageId;
      if (meta.timestamp) msg.timestamp = meta.timestamp;
      if (meta.citations) msg.citations = meta.citations;
      if (meta.sources) msg.sources = meta.sources;
      if (meta.references) msg.references = meta.references;
      if (meta.coverageSummary) msg.coverageSummary = meta.coverageSummary;
      if (meta.artifacts) msg.artifacts = meta.artifacts;
      if (meta.attachments) msg.attachments = meta.attachments;
      if (meta.recovery) msg.recovery = meta.recovery;
      if (meta.duration != null) msg.duration = meta.duration;
      if (meta.tokenCount != null) msg.tokenCount = meta.tokenCount;
      // Phase 10d: the changes an offline answer drafted, shown again on reload.
      if (meta.offlineDrafts) msg.offlineDrafts = meta.offlineDrafts;

      this._container.appendChild(msg);
      this._messages.push(msg);

      if (role === 'assistant') {
        this._lastAssistantMsg = msg;
      }

      // Sending brings the sent message into view and resumes following;
      // other rows follow only if the person has not scrolled up.
      this._applyFollow({ type: role === 'user' ? 'send' : 'content' });

      return msg;
    }

    /**
     * Add a system message (centered, temporary-looking).
     */
    addSystemMessage(content, meta = {}) {
      return this.addMessage('system', content, meta);
    }

    /**
     * Start streaming an assistant message.
     * @returns {HTMLElement} The streaming message element
     */
    startAssistantMessage() {
      if (!this._container) return null;
      if (this._lastAssistantMsg?.setContinuationAction) this._lastAssistantMsg.setContinuationAction(null);

      const welcome = this._container.querySelector('.lex-chat-welcome');
      if (welcome) welcome.remove();

      const msg = document.createElement('lex-chat-message');
      msg.role = 'assistant';
      msg.streaming = true;
      msg.content = '';

      this._container.appendChild(msg);
      this._messages.push(msg);
      this._lastAssistantMsg = msg;
      this._applyFollow({ type: 'content' });
      this._anchorMsg = msg;

      return msg;
    }

    /**
     * Append content to the last assistant message (streaming).
     */
    updateLastAssistantMessage(chunk) {
      if (this._lastAssistantMsg) {
        this._lastAssistantMsg.appendContent(chunk);
        this._applyFollow({ type: 'content' });
      }
    }

    /**
     * Finalize the last assistant message.
     */
    finalizeLastMessage(meta = {}) {
      if (this._lastAssistantMsg) {
        this._lastAssistantMsg.finalize(meta);
        this._applyFollow({ type: 'content' });
      }
    }

    /**
     * Get the latest user or assistant row, excluding UI-only notices.
     */
    getLastTurnMessage() {
      return this._messages.slice().reverse().find(message => message.role === 'user' || message.role === 'assistant') || null;
    }

    /** Get the last assistant message element. */
    getLastAssistantMessage() {
      return this._lastAssistantMsg;
    }

    /**
     * Scroll to bottom. force resumes following (e.g. a loaded conversation);
     * otherwise it scrolls only while the thread is following.
     */
    scrollToBottom(force) {
      if (!this._scroller) return;
      this._applyFollow({ type: force ? 'jump' : 'content' });
    }

    /**
     * Clear all messages and optionally show welcome.
     */
    clear() {
      this._messages = [];
      this._lastAssistantMsg = null;
      if (this._container) this._container.innerHTML = '';
      this._applyFollow({ type: 'reset' });
    }

    /**
     * Show a welcome message.
     */
    showWelcome(msg) {
      if (!this._container) return;
      this.clear();

      const welcome = document.createElement('div');
      welcome.className = 'lex-chat-welcome';
      welcome.innerHTML = `
        <div class="lex-chat-welcome-subtitle">${msg || 'I\'m Lana, your AI assistant. How can I help you today?'}</div>`;
      this._container.appendChild(welcome);
    }

    /**
     * Prepend older messages (for pagination).
     * @param {Array} msgs - [{ role, content, messageId, timestamp }]
     */
    prependMessages(msgs) {
      if (!this._container || !msgs || msgs.length === 0) return;

      // Save scroll position
      const scrollH = this._scroller.scrollHeight;

      const frag = document.createDocumentFragment();
      for (const m of msgs) {
        const msg = document.createElement('lex-chat-message');
        msg.role = m.role;
        msg.content = m.content;
        if (m.messageId) msg.messageId = m.messageId;
        if (m.timestamp) msg.timestamp = m.timestamp;
        if (m.citations) msg.citations = m.citations;
        if (m.sources) msg.sources = m.sources;
        if (m.references) msg.references = m.references;
        if (m.coverageSummary) msg.coverageSummary = m.coverageSummary;
        if (m.artifacts) msg.artifacts = m.artifacts;
        if (m.attachments) msg.attachments = m.attachments;
        if (m.duration != null) msg.duration = m.duration;
        if (m.tokenCount != null) msg.tokenCount = m.tokenCount;
        frag.appendChild(msg);
      }

      this._container.insertBefore(frag, this._container.firstChild);

      // Restore scroll position (keep view steady)
      requestAnimationFrame(() => {
        const newScrollH = this._scroller.scrollHeight;
        this._scroller.scrollTop = newScrollH - scrollH;
      });
    }

    // ---------------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------------

    /** True while the thread follows the newest content (the person has
     *  not scrolled up). Callers that append rows check this. */
    _isNearBottom() {
      if (!this._scroller) return true;
      return this._follow.following;
    }
  }

  global.Lex.Chat = global.Lex.Chat || {};
  global.Lex.Chat.LexChatThread = LexChatThread;

})(typeof window !== 'undefined' ? window : globalThis);
