/* Lex UI — Notification Panel Component
   Slide-in notification panel for the SPA shell. Slides in from the right
   with overlay backdrop. Shows notifications with filter tabs, infinite
   scroll, mark-as-read, and real-time badge sync.

   Usage:
     <lex-notification-panel></lex-notification-panel>

   Public API:
     panel.open()     — open the panel and load notifications
     panel.close()    — close the panel
     panel.isOpen     — boolean, whether panel is currently open
     panel.refresh()  — reload notifications

   Events:
     lex-notification-count  — fires when badge count changes { count }
*/

(function () {
  'use strict';

  var Lex = window.Lex;
  var LexElement = Lex.LexElement;
  var defineLex = Lex.defineLex;

  // ---------------------------------------------------------------------------
  // Refresh SVG (inline, not from icon registry)
  var REFRESH_SVG = '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>';
  var CLOSE_SVG = '<svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>';
  var ERROR_SVG = '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>';

  // ---------------------------------------------------------------------------
  // Helper: escapeHtml
  // ---------------------------------------------------------------------------

  function escapeHtml(text) {
    if (!text) return '';
    return window.Lex.escapeHtml(text);
  }

  // ---------------------------------------------------------------------------
  // LexNotificationPanel
  // ---------------------------------------------------------------------------

  class LexNotificationPanel extends LexElement {

    static get properties() {
      return {};
    }

    constructor() {
      super();
      this._isOpen = false;
      this._notifications = [];
      this._unreadCount = 0;
      this._offset = 0;
      this._limit = 20;
      this._hasMore = false;
      this._filter = 'all';
      this._isLoading = false;
      this._loadError = false;
      this._escHandler = null;
    }

    // -----------------------------------------------------------------------
    // Public API
    // -----------------------------------------------------------------------

    get isOpen() {
      return this._isOpen;
    }

    open() {
      if (this._isOpen) return;

      // Ensure user is authenticated
      if (typeof api !== 'undefined' && api && typeof api.isAuthenticated === 'function' && !api.isAuthenticated()) {
        console.warn('[NotificationPanel] User not authenticated');
        return;
      }

      this._filter = 'all';
      this._isOpen = true;
      this._renderPanel();

      // Trigger transition on next frame (DOM needs to be in place first)
      var overlay = this._overlay;
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          if (overlay) overlay.classList.add('notif-overlay--open');
        });
      });

      this._loadNotifications(true);
    }

    close() {
      if (!this._isOpen) return;
      this._isOpen = false;
      this._animateClose();
    }

    refresh() {
      if (!this._isOpen) return;
      this._loadNotifications(true);
    }

    // -----------------------------------------------------------------------
    // Render — returns null, we manage the DOM imperatively
    // -----------------------------------------------------------------------

    render() {
      return null;
    }

    connected() {
      // Nothing to do on connect — panel opens on demand
    }

    disconnected() {
      this._teardownPanel();
    }

    // -----------------------------------------------------------------------
    // Internal — build/teardown the panel DOM
    // -----------------------------------------------------------------------

    _renderPanel() {
      // Lock body scroll
      document.body.style.overflow = 'hidden';

      // Build overlay
      var overlay = document.createElement('div');
      overlay.className = 'notif-overlay';

      var backdrop = document.createElement('div');
      backdrop.className = 'notif-backdrop';
      backdrop.dataset.action = 'backdrop';
      overlay.appendChild(backdrop);

      // Build panel
      var panel = document.createElement('div');
      panel.className = 'notif-panel';
      panel.dataset.testid = 'notifications.panel';

      // Header
      panel.innerHTML = [
        '<div class="notif-header">',
        '  <h2 class="notif-header-title">Notifications</h2>',
        '  <div class="notif-header-actions">',
        '    <lex-btn class="notif-view-all" variant="ghost" size="sm" data-action="view-all">View all</lex-btn>',
        '    <lex-btn variant="ghost" size="sm" icon="true" data-action="refresh" title="Refresh">' + REFRESH_SVG + '</lex-btn>',
        '    <lex-btn variant="ghost" size="sm" icon="true" data-action="close" title="Close">' + CLOSE_SVG + '</lex-btn>',
        '  </div>',
        '</div>',
        '<div class="notif-filter-bar">',
        '  <lex-segmented name="notif-filter" value="all" size="sm"',
        '    options=\'[{"value":"all","label":"All"},{"value":"unread","label":"Unread"}]\'>',
        '  </lex-segmented>',
        '  <lex-btn variant="ghost" size="sm" data-testid="notifications.markAll" data-action="mark-all" hidden>Mark all read</lex-btn>',
        '</div>',
        '<div class="notif-list" data-region="list"></div>',
        '<div class="notif-load-more" data-region="load-more" hidden>',
        '  <lex-spinner size="sm"></lex-spinner>',
        '</div>'
      ].join('\n');

      overlay.appendChild(panel);
      this.appendChild(overlay);

      // Cache references
      this._overlay = overlay;
      this._panel = panel;
      this._listEl = panel.querySelector('[data-region="list"]');
      this._loadMoreEl = panel.querySelector('[data-region="load-more"]');
      this._markAllBtn = panel.querySelector('[data-action="mark-all"]');

      // Bind events
      this._bindPanelEvents();
    }

    _animateClose() {
      if (!this._overlay) {
        this._teardownPanel();
        return;
      }

      var self = this;
      var overlay = this._overlay;
      var panel = this._panel;

      // Remove the open class to trigger the reverse transition
      overlay.classList.remove('notif-overlay--open');

      // Wait for the panel slide-out transition to finish, then remove DOM
      function onTransitionEnd(e) {
        // Only act on the panel's transform transition (not child transitions)
        if (e.target !== panel || e.propertyName !== 'transform') return;
        panel.removeEventListener('transitionend', onTransitionEnd);
        self._teardownPanel();
      }

      panel.addEventListener('transitionend', onTransitionEnd);

      // Safety fallback: remove after 750ms even if transitionend doesn't fire
      setTimeout(function () {
        panel.removeEventListener('transitionend', onTransitionEnd);
        self._teardownPanel();
      }, 750);
    }

    _teardownPanel() {
      document.body.style.overflow = '';

      if (this._escHandler) {
        document.removeEventListener('keydown', this._escHandler);
        this._escHandler = null;
      }

      if (this._overlay && this._overlay.parentNode) {
        this._overlay.remove();
      }

      this._overlay = null;
      this._panel = null;
      this._listEl = null;
      this._loadMoreEl = null;
      this._markAllBtn = null;
    }

    _bindPanelEvents() {
      var self = this;

      // Backdrop click → close
      var backdrop = this._overlay.querySelector('[data-action="backdrop"]');
      if (backdrop) {
        backdrop.addEventListener('click', function () { self.close(); });
      }

      // Close button
      var closeBtn = this._panel.querySelector('[data-action="close"]');
      if (closeBtn) {
        closeBtn.addEventListener('click', function () { self.close(); });
      }

      // Refresh button
      var refreshBtn = this._panel.querySelector('[data-action="refresh"]');
      if (refreshBtn) {
        refreshBtn.addEventListener('click', function () {
          refreshBtn.loading = true;
          self._loadNotifications(true).finally(function () {
            setTimeout(function () { refreshBtn.loading = false; }, 300);
          });
        });
      }

      var viewAllBtn = this._panel.querySelector('[data-action="view-all"]');
      if (viewAllBtn) {
        viewAllBtn.addEventListener('click', function () {
          self.close();
          if (window.Lex && window.Lex.Nav) {
            window.Lex.Nav.go('notifications.html');
          } else {
            window.location.href = 'notifications.html';
          }
        });
      }

      // Mark all read
      if (this._markAllBtn) {
        this._markAllBtn.addEventListener('click', function () {
          self._markAllAsRead();
        });
      }

      // Filter tabs
      var segmented = this._panel.querySelector('lex-segmented');
      if (segmented) {
        segmented.addEventListener('lex-change', function (e) {
          var newFilter = e.detail && e.detail.value;
          if (newFilter && newFilter !== self._filter) {
            self._filter = newFilter;
            self._loadNotifications(true);
          }
        });
      }

      // Infinite scroll
      if (this._listEl) {
        this._listEl.addEventListener('scroll', function () {
          if (self._isLoading || !self._hasMore) return;
          var el = self._listEl;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) {
            self._loadNotifications(false);
          }
        });
      }

      // ESC key
      this._escHandler = function (e) {
        if (e.key === 'Escape' && self._isOpen) {
          self.close();
        }
      };
      document.addEventListener('keydown', this._escHandler);
    }

    // -----------------------------------------------------------------------
    // Internal — load notifications from API
    // -----------------------------------------------------------------------

    _loadNotifications(reset) {
      if (this._isLoading) return Promise.resolve();

      var self = this;
      this._isLoading = true;
      this._loadError = false;

      if (reset) {
        this._offset = 0;
        this._notifications = [];
        this._hasMore = true;
        this._renderLoading();
      } else {
        if (this._loadMoreEl) this._loadMoreEl.hidden = false;
      }

      var isUnread = this._filter === 'unread';

      return api.getNotifications(isUnread, this._limit, this._offset)
        .then(function (result) {
          var items = result.notifications || [];
          self._unreadCount = result.unread_count || 0;

          // Update topbar badge
          self._emitCount(self._unreadCount);

          // Show/hide mark all read
          if (self._markAllBtn) {
            self._markAllBtn.hidden = self._unreadCount === 0;
          }

          // Check for more
          self._hasMore = items.length >= self._limit;

          if (reset) {
            self._notifications = items;
          } else {
            // Deduplicate
            var existingIds = {};
            for (var i = 0; i < self._notifications.length; i++) {
              existingIds[self._notifications[i].id] = true;
            }
            var newItems = [];
            for (var j = 0; j < items.length; j++) {
              if (!existingIds[items[j].id]) {
                newItems.push(items[j]);
              }
            }
            self._notifications = self._notifications.concat(newItems);
            if (newItems.length === 0) self._hasMore = false;
          }

          self._offset = self._notifications.length;
          self._renderList();
        })
        .catch(function (err) {
          console.error('[NotificationPanel] Failed to load:', err);
          self._loadError = true;
          if (reset) self._renderError();
        })
        .finally(function () {
          self._isLoading = false;
          if (self._loadMoreEl) self._loadMoreEl.hidden = true;
        });
    }

    // -----------------------------------------------------------------------
    // Internal — mark as read
    // -----------------------------------------------------------------------

    _markAsRead(notificationId) {
      var self = this;

      return api.markNotificationRead(notificationId)
        .then(function () {
          var notification = null;
          for (var i = 0; i < self._notifications.length; i++) {
            if (self._notifications[i].id === notificationId) {
              notification = self._notifications[i];
              break;
            }
          }

          if (notification) {
            var wasUnread = !notification.read && !notification.is_read;
            notification.read = true;
            notification.is_read = true;

            if (wasUnread) {
              self._unreadCount = Math.max(0, self._unreadCount - 1);
              self._emitCount(self._unreadCount);
            }

            if (self._filter === 'unread') {
              self._notifications = self._notifications.filter(function (n) {
                return n.id !== notificationId;
              });
              self._offset = self._notifications.length;
            }
            self._renderList();

            if (self._markAllBtn) {
              self._markAllBtn.hidden = self._unreadCount === 0;
            }
          }
        })
        .catch(function (err) {
          console.error('[NotificationPanel] Failed to mark as read:', err);
        });
    }

    _markAllAsRead() {
      var self = this;

      api.markAllNotificationsRead()
        .then(function () {
          self._unreadCount = 0;
          self._emitCount(0);

          for (var i = 0; i < self._notifications.length; i++) {
            self._notifications[i].read = true;
            self._notifications[i].is_read = true;
          }

          if (self._filter === 'unread') {
            self._notifications = [];
            self._hasMore = false;
            self._offset = 0;
          }
          if (self._markAllBtn) self._markAllBtn.hidden = true;
          self._renderList();
        })
        .catch(function (err) {
          console.error('[NotificationPanel] Failed to mark all as read:', err);
        });
    }

    // -----------------------------------------------------------------------
    // Internal — emit badge count
    // -----------------------------------------------------------------------

    _emitCount(count) {
      this.emit('lex-notification-count', { count: count });
    }

    // -----------------------------------------------------------------------
    // Internal — render helpers
    // -----------------------------------------------------------------------

    _renderLoading() {
      if (!this._listEl) return;
      this._listEl.innerHTML = '<div class="notif-loading"><lex-spinner size="md" label="Loading notifications..."></lex-spinner></div>';
    }

    _renderError() {
      if (!this._listEl) return;
      this._listEl.innerHTML = [
        '<div class="notif-error">',
        '  ' + ERROR_SVG,
        '  <p>Failed to load notifications</p>',
        '  <div class="notif-error-actions">',
        '    <lex-btn variant="ghost" size="sm" data-action="retry">Try again</lex-btn>',
        '  </div>',
        '</div>'
      ].join('');

      var self = this;
      var retryBtn = this._listEl.querySelector('[data-action="retry"]');
      if (retryBtn) {
        retryBtn.addEventListener('click', function () {
          self._loadNotifications(true);
        });
      }
    }

    _renderList() {
      if (!this._listEl) return;

      if (this._notifications.length === 0) {
        var desc = this._filter === 'unread'
          ? "You're all caught up!"
          : 'Check back later for updates';

        this._listEl.innerHTML = '<lex-empty icon="inbox" message="No notifications" description="' + escapeHtml(desc) + '"></lex-empty>';
        return;
      }

      window.LanaNotifications.render(this._listEl, this._notifications, notification => {
        this._markAsRead(notification.id).finally(() => this._openNotification(notification));
      }, this._hasMore ? () => this._loadNotifications(false) : null);
    }

    _openNotification(n) {
      var href = window.LanaNotifications.resolveTarget(n);
      if (!href) return;
      this.close();
      if (window.Lex && window.Lex.Nav && typeof window.Lex.Nav.go === 'function') {
        window.Lex.Nav.go(href);
      } else {
        window.location.href = href;
      }
    }
  }

  // =========================================================================
  // Register
  // =========================================================================

  defineLex('lex-notification-panel', LexNotificationPanel);

})();
