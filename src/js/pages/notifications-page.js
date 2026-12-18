(function () {
  'use strict';

  var state = {
    filter: 'all',
    notifications: [],
    unreadCount: 0,
    offset: 0,
    limit: 50,
    hasMore: true,
    loading: false,
    type: '',
    typeOptions: [{ value: '', label: 'All types' }]
  };

  var els = {};

  function init() {
    var params = new URLSearchParams(window.location.search || '');
    var filter = params.get('filter');
    if (filter === 'unread') state.filter = 'unread';
    state.type = params.get('type') || '';

    els = {
      filter: document.getElementById('notificationsFilter'),
      type: document.getElementById('notificationsTypeFilter'),
      list: document.getElementById('notificationsList'),
      state: document.getElementById('notificationsState'),
      count: document.getElementById('notificationsCount'),
      banner: document.getElementById('notificationsBanner'),
      loadMore: document.getElementById('notificationsLoadMore'),
      markAll: document.querySelector('[data-notifications-mark-all]')
    };

    if (els.filter) els.filter.value = state.filter;
    if (state.type) addTypeOption(state.type, formatTypeLabel(state.type));
    if (els.type) els.type.value = state.type;

    bindEvents();
    loadTypeOptions().finally(function () {
      loadNotifications(true);
    });
  }

  function bindEvents() {
    if (els.filter) {
      els.filter.addEventListener('lex-change', function (e) {
        state.filter = e.detail && e.detail.value || 'all';
        syncUrl();
        loadNotifications(true);
      });
    }

    if (els.type) {
      els.type.addEventListener('lex-change', function (e) {
        state.type = e.detail && e.detail.value || '';
        syncUrl();
        loadNotifications(true);
      });
    }

    if (els.banner) {
      els.banner.addEventListener('click', function (event) {
        if (event.target && event.target.closest && event.target.closest('[data-notifications-mark-all]')) {
          markAllRead();
        }
      });
    } else if (els.markAll) {
      els.markAll.addEventListener('click', markAllRead);
    }

    if (els.loadMore) {
      els.loadMore.addEventListener('click', function () {
        loadNotifications(false);
      });
    }
  }

  function loadTypeOptions() {
    if (!window.api || typeof api.getNotificationTypes !== 'function') {
      renderTypeOptions();
      return Promise.resolve();
    }

    return api.getNotificationTypes()
      .then(function (result) {
        var types = result && Array.isArray(result.types) ? result.types : [];
        types.forEach(function (item) {
          addTypeOption(item.type, item.display_type || formatTypeLabel(item.type), item.description);
        });
        renderTypeOptions();
      })
      .catch(function (error) {
        console.warn('[NotificationsPage] Failed to load notification types:', error);
        renderTypeOptions();
      });
  }

  function loadNotifications(reset) {
    if (state.loading) return Promise.resolve();
    if (!window.api || !api.isAuthenticated()) return Promise.resolve();

    state.loading = true;
    if (reset) {
      state.offset = 0;
      state.notifications = [];
      state.hasMore = true;
      renderLoading();
    } else if (els.loadMore) {
      els.loadMore.loading = true;
    }

    return api.getNotifications(state.filter === 'unread', state.limit, state.offset, state.type)
      .then(function (result) {
        var items = result.notifications || [];
        items.forEach(function (item) {
          if (item && item.type) addTypeOption(item.type, formatTypeLabel(item.type));
        });
        renderTypeOptions();
        state.unreadCount = result.unread_count || 0;
        state.hasMore = items.length >= state.limit;

        if (reset) {
          state.notifications = items;
        } else {
          var existing = {};
          state.notifications.forEach(function (item) { existing[item.id] = true; });
          items.forEach(function (item) {
            if (!existing[item.id]) state.notifications.push(item);
          });
        }

        state.offset = state.notifications.length;
        render();
        emitCount();
      })
      .catch(function (error) {
        console.error('[NotificationsPage] Failed to load notifications:', error);
        renderError();
      })
      .finally(function () {
        state.loading = false;
        if (els.loadMore) els.loadMore.loading = false;
      });
  }

  function markAllRead() {
    if (!window.api) return;

    api.markAllNotificationsRead()
      .then(function () {
        state.unreadCount = 0;
        state.notifications.forEach(function (item) {
          item.read = true;
          item.is_read = true;
        });
        if (state.filter === 'unread') {
          state.notifications = [];
          state.hasMore = false;
          state.offset = 0;
        }
        render();
        emitCount();
      })
      .catch(function (error) {
        console.error('[NotificationsPage] Failed to mark all read:', error);
      });
  }

  function markRead(notification) {
    if (!notification || !notification.id || !window.api) return Promise.resolve();
    var wasUnread = !notification.read && !notification.is_read;

    return api.markNotificationRead(notification.id)
      .then(function () {
        notification.read = true;
        notification.is_read = true;
        if (wasUnread) {
          state.unreadCount = Math.max(0, state.unreadCount - 1);
          if (state.filter === 'unread') {
            state.notifications = state.notifications.filter(item => item.id !== notification.id);
            state.offset = state.notifications.length;
          }
          emitCount();
        }
      })
      .catch(function (error) {
        console.error('[NotificationsPage] Failed to mark read:', error);
      });
  }

  function openNotification(notification) {
    if (!notification) return;

    markRead(notification).then(function () {
      var href = window.LanaNotifications.resolveTarget(notification);
      if (!href) {
        render();
        return;
      }

      if (window.Lex && window.Lex.Nav) {
        window.Lex.Nav.go(href);
      } else {
        window.location.href = href;
      }
    });
  }

  function renderLoading() {
    if (els.state) {
      els.state.hidden = false;
      els.state.innerHTML = '<lex-spinner size="md" label="Loading notifications..."></lex-spinner>';
    }
    if (els.list) els.list.innerHTML = '';
    updateSummary();
  }

  function renderError() {
    if (!els.state) return;
    els.state.hidden = false;
    els.state.innerHTML = [
      '<lex-empty icon="alert-circle" message="Failed to load notifications" description="Refresh to try again."></lex-empty>'
    ].join('');
    if (els.loadMore) els.loadMore.hidden = true;
  }

  function render() {
    updateSummary();

    if (!els.list || !els.state) return;

    if (state.notifications.length === 0) {
      els.list.innerHTML = '';
      els.state.hidden = false;
      els.state.innerHTML = '<lex-empty icon="inbox" message="No notifications" description="' + escapeHtml(state.filter === 'unread' ? "You're all caught up." : 'Check back later for updates.') + '"></lex-empty>';
      if (els.loadMore) els.loadMore.hidden = true;
      return;
    }

    els.state.hidden = true;
    window.LanaNotifications.render(els.list, state.notifications, openNotification);
    if (els.loadMore) els.loadMore.hidden = !state.hasMore;
  }

  function updateSummary() {
    if (els.count) {
      els.count.textContent = state.notifications.length + (state.notifications.length === 1 ? ' notification shown' : ' notifications shown');
    }
    if (els.banner) {
      els.banner.setAttribute('subtitle', state.unreadCount + (state.unreadCount === 1 ? ' unread notification' : ' unread notifications'));
    }
    var markAllButtons = document.querySelectorAll('[data-notifications-mark-all]');
    for (var i = 0; i < markAllButtons.length; i++) {
      markAllButtons[i].hidden = state.unreadCount === 0;
    }
  }

  function addTypeOption(value, label, description) {
    if (!value) return;
    var exists = state.typeOptions.some(function (item) { return item.value === value; });
    if (exists) return;
    state.typeOptions.push({
      value: value,
      label: label || value,
      description: description || value
    });
    state.typeOptions.sort(function (a, b) {
      if (!a.value) return -1;
      if (!b.value) return 1;
      return a.label.localeCompare(b.label);
    });
  }

  function renderTypeOptions() {
    if (!els.type) return;
    els.type.options = state.typeOptions;
    els.type.value = state.type;
  }

  function formatTypeLabel(type) {
    if (!type) return 'All types';
    if (window.LanaDisplay && typeof window.LanaDisplay.machineIdentifierToLabel === 'function') {
      return window.LanaDisplay.machineIdentifierToLabel(type);
    }
    return String(type);
  }

  function syncUrl() {
    if (!window.history || !window.URLSearchParams) return;
    var params = new URLSearchParams(window.location.search || '');
    if (state.filter === 'unread') {
      params.set('filter', 'unread');
    } else {
      params.delete('filter');
    }
    if (state.type) {
      params.set('type', state.type);
    } else {
      params.delete('type');
    }
    var query = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (query ? '?' + query : ''));
  }

  function emitCount() {
    document.dispatchEvent(new CustomEvent('lex-notification-count', {
      detail: { count: state.unreadCount },
      bubbles: true
    }));
  }

  function escapeHtml(text) {
    return window.Lex.escapeHtml(text || '');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
