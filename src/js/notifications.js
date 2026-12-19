/**
 * Lana AI Notification Panel
 * 
 * Reusable notification slide-out panel component.
 * Handles fetching, displaying, and managing notifications.
 * 
 * Usage:
 *   1. Include this script after api.js
 *   2. Load lex-drawer.js (the panel is a lex-drawer the module mounts itself)
 *   3. Call NotificationPanel.init() after DOM is ready
 */

window.LanaDisplay = window.LanaDisplay || (function() {
  const LABEL_OVERRIDES = {
    contact_coverage_gaps: 'Contact coverage gaps',
    new_contacts_unlinked: 'New contacts unlinked',
    crm_intelligence: 'CRM Intelligence',
    approval_requested: 'Approval requested',
    approval_escalated: 'Approval escalated',
    approval_reminder: 'Approval reminder',
    approval_decided: 'Approval decided',
    approval_resume_failed: 'Approval could not be completed',
    automation_run_succeeded: 'Automation run finished',
    automation_run_failed: 'Automation run failed',
    agent_run_succeeded: 'Agent run finished',
    agent_run_failed: 'Agent run failed'
  };

  function replaceAllLiteral(value, search, replacement) {
    return String(value || '').split(search).join(replacement);
  }

  function machineIdentifierToLabel(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    if (LABEL_OVERRIDES[text]) return LABEL_OVERRIDES[text];
    return text;
  }

  function formatText(value) {
    let text = String(value || '');
    const exactLabel = machineIdentifierToLabel(text);
    if (exactLabel !== text) return exactLabel;

    for (let i = 0; i <= 100; i += 1) {
      text = replaceAllLiteral(text, i + ' finding(s)', i + (i === 1 ? ' finding' : ' findings'));
      text = replaceAllLiteral(text, i + ' task(s)', i + (i === 1 ? ' task' : ' tasks'));
      text = replaceAllLiteral(text, i + ' record(s)', i + (i === 1 ? ' record' : ' records'));
    }

    const quoteParts = text.split("'");
    if (quoteParts.length > 2) {
      for (let i = 1; i < quoteParts.length; i += 2) {
        quoteParts[i] = machineIdentifierToLabel(quoteParts[i]);
      }
      text = quoteParts.join("'");
    }

    return text;
  }

  return {
    formatText,
    machineIdentifierToLabel
  };
})();

// Server results are newest first. A stack is a presentation of the loaded
// records only. IDs, offsets, destinations and unread counts remain per record.
window.LanaNotifications = (function () {
  const categories = [
    [/failed$|^error$|^security$|^system_alert$/, 'error', 'alert-circle'],
    [/^storage_warning$|^warning$|^role_changed$|^login_new_device$|^password_reset_request$/, 'warning', 'alert-triangle'],
    [/succeeded$|^success$|^password_changed$|^document_processed$/, 'success', 'check'],
    [/^comment/, 'info', 'message-square'],
    [/^document/, 'info', 'file-text'],
    [/^matter/, 'info', 'folder'],
    [/^(approval|task)/, 'info', 'clipboard-check'],
    [/^(calendar|event)/, 'info', 'calendar'],
    [/^automation/, 'info', 'workflow'],
    [/^agent/, 'info', 'bot']
  ];

  function key(n) {
    const type = n.type || 'info';
    const generic = ['info', 'warning', 'error', 'success', 'system_alert', 'security'].includes(type);
    const subject = generic ? (n.display_title || n.title || n.body || n.message || n.id) : '';
    const matter = n.matter_id || n.matterId || n.data?.matter_id || n.metadata?.matter_id
      || (n.resource_type === 'matter' && n.resource_id) || /^\/matters\/([^/?#]+)/.exec(n.action_url)?.[1]
      || (/^\/?workspace-details\.html\?/.test(n.action_url) && new URLSearchParams(n.action_url.split('?')[1]).get('id'));
    return JSON.stringify([type, matter || linkMatter(n.action_url) || '', n.group_key || subject]);
  }

  // Links such as file-editor.html?id=..&matter=.. name their matter in the
  // query; read it so two matters' records never share a stack.
  function linkMatter(url) {
    const match = typeof url === 'string' && /[?&](?:matter_id|matterId|matter)=([^&#]+)/.exec(url);
    return match ? decodeURIComponent(match[1]) : '';
  }

  function groups(items) {
    const result = new Map();
    for (const item of items) {
      const id = key(item);
      if (!result.has(id)) result.set(id, []);
      result.get(id).push(item);
    }
    return result;
  }

  function describe(n) {
    const [, type, symbol] = categories.find(([pattern]) => pattern.test(n.type)) || [null, 'info', 'bell'];
    const icons = window.Lex?.Icons;
    const date = window.Lex?.Utils?.parseApiUtcDate?.(n.created_at) || n.created_at;
    const time = window.LanaTime && date
      ? LanaTime.timeAgo(date, { maxDays: 7 }) || LanaTime.formatDay(date) : '';
    return {
      type, time,
      icon: icons?.has?.(symbol) ? String(icons[symbol]) : null,
      title: LanaDisplay.formatText(n.display_title || n.title || 'Notification'),
      message: LanaDisplay.formatText(n.display_message || n.body || n.message || ''),
      unread: !n.read && !n.is_read
    };
  }

  function render(list, items, onOpen, loadMore) {
    const expanded = new Set(Array.from(list.querySelectorAll('.lana-stack.is-open'), el => el.groupKey));
    const fragment = document.createDocumentFragment();
    list.classList.add('lana-notice-list');
    for (const [id, members] of groups(items)) {
      const cards = members.map(n => {
        const el = Lex.NoticeStack.card({ ...describe(n), onOpen: () => onOpen(n) });
        el.dataset.notificationId = n.id;
        return el;
      });
      const el = Lex.NoticeStack.stack(cards, {
        expanded: expanded.has(id),
        unread: members.filter(n => !n.read && !n.is_read).length
      });
      el.groupKey = id;
      fragment.append(el);
    }
    // Collapsing a whole page into one stack can leave no scrollbar.
    if (loadMore) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'lana-notice-more';
      more.dataset.testid = 'notice.more';
      more.textContent = 'Load more';
      more.addEventListener('click', loadMore);
      fragment.append(more);
    }
    list.replaceChildren(fragment);
  }
  function readPath(object, path) {
    let current = object;
    for (let i = 0; i < path.length; i++) {
      if (!current || typeof current !== 'object') return '';
      current = current[path[i]];
    }
    return current || '';
  }

  function firstValue(values) {
    for (let i = 0; i < values.length; i++) {
      if (values[i]) return values[i];
    }
    return '';
  }

  function idFromPath(url, prefix) {
    if (!url || url.indexOf(prefix) !== 0) return '';
    const rest = url.substring(prefix.length);
    return rest.split('?')[0].split('/')[0] || '';
  }

  function approvalIdFromNotification(notification) {
    return firstValue([
      notification.approval_id,
      notification.approvalId,
      readPath(notification, ['approval', 'id']),
      readPath(notification, ['data', 'approval_id']),
      readPath(notification, ['data', 'approvalId']),
      readPath(notification, ['data', 'approval', 'id']),
      readPath(notification, ['details', 'approval_id']),
      readPath(notification, ['details', 'approvalId']),
      readPath(notification, ['metadata', 'approval_id']),
      readPath(notification, ['metadata', 'approvalId'])
    ]);
  }

  /**
   * Map a notification to a client destination. Producers write action_url
   * in three shapes: a real client page ("dashboard.html",
   * "/agentic-task-detail.html?id=.."), an API-style resource path
   * ("/matters/{id}", "/matters/{id}/documents/{docId}", "/alerts",
   * "/tasks"), or nothing (fall back to resource_type/resource_id).
   * Returns an href string or null when there is nowhere to go.
   */
  function resolveTarget(n) {
    if (!n) return null;
    var url = String(n.action_url || '').trim();
    var rtype = n.resource_type || '';
    var rid = n.resource_id || '';
    var approvalId = approvalIdFromNotification(n);

    // Only navigate to local app destinations.
    if (/^\/?\s*[a-z][a-z0-9+.-]*:|^[/\\]{2}|[\r\n\t]/i.test(url)) return null;

    // Already a client page URL
    if (url.indexOf('.html') !== -1) {
      return url.charAt(0) === '/' ? url.substring(1) : url;
    }

    approvalId = approvalId
      || idFromPath(url, '/api/v1/approvals/')
      || idFromPath(url, '/api/approvals/')
      || idFromPath(url, '/approvals/');

    if (!approvalId && (rtype === 'approval_request' || rtype === 'approval')) {
      approvalId = rid;
    }

    if (approvalId) {
      return 'approval-detail.html?id=' + encodeURIComponent(approvalId);
    }

    // "/matters/{matterId}[/documents/{docId}]"
    if (url.indexOf('/matters/') === 0) {
      var parts = url.substring(1).split('/');
      var matterId = parts[1] || '';
      if (!matterId) return null;
      if (parts[2] === 'documents' && parts[3]) {
        return 'workspace-details.html?id=' + encodeURIComponent(matterId) +
          '&tab=documents&open_file=' + encodeURIComponent(parts[3]);
      }
      if (rtype === 'task' && rid) {
        return 'workspace-details.html?id=' + encodeURIComponent(matterId) +
          '&task=' + encodeURIComponent(rid);
      }
      return 'workspace-details.html?id=' + encodeURIComponent(matterId);
    }

    if (url === '/alerts' || url === '/alerts/') return 'alerts.html';
    if (url === '/tasks') return 'my-tasks.html';

    // No usable action_url: fall back to the resource reference
    if (rtype === 'task' && rid) return 'my-tasks.html?task=' + encodeURIComponent(rid);
    // Run alerts open the run in its app.
    if (rtype === 'automation_run' && rid) return 'automation/index.html#run/' + encodeURIComponent(rid);
    if (rtype === 'agent_run' && rid) return 'agents/index.html#run/' + encodeURIComponent(rid);
    if (rtype === 'alert_instance') return 'alerts.html';
    // A link this list cannot map opens nothing, rather than a page that may not exist.
    return /\.html(?:[?#]|$)/.test(url) ? url.replace(/^\//, '') : null;
  }

  return { key, groups, describe, render, resolveTarget };
})();

window.DesktopNotifications = window.DesktopNotifications || (function() {
  const ENABLED_KEY = 'lana.desktopNotifications.enabled';
  const SEEN_KEY = 'lana.desktopNotifications.seenIds';
  const MAX_NOTIFICATIONS_PER_POLL = 3;
  const PREFERENCES_CACHE_TTL_MS = (window.LanaTime && window.LanaTime.MS_PER_MINUTE) || 60000;

  let lastUnreadCount = null;
  let isFetching = false;
  let serverPreferences = null;
  let serverPreferencesLoadedAt = 0;

  function nowMs() {
    if (window.LanaTime && typeof window.LanaTime.nowMs === 'function') {
      return window.LanaTime.nowMs();
    }
    return Date.now();
  }

  function millisecondsSince(timestamp) {
    if (window.LanaTime && typeof window.LanaTime.millisecondsSince === 'function') {
      return window.LanaTime.millisecondsSince(timestamp);
    }
    return nowMs() - Number(timestamp || 0);
  }

  function isSupported() {
    return typeof window !== 'undefined' && 'Notification' in window;
  }

  function isEnabled() {
    return isSupported() && localStorage.getItem(ENABLED_KEY) !== 'false';
  }

  function getSeenIds() {
    try {
      return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]'));
    } catch (_error) {
      return new Set();
    }
  }

  function rememberSeenId(id) {
    if (!id) return;
    const ids = getSeenIds();
    ids.add(id);
    const trimmed = Array.from(ids).slice(-100);
    sessionStorage.setItem(SEEN_KEY, JSON.stringify(trimmed));
  }

  function enableFromUserGesture() {
    if (!isSupported()) return Promise.resolve(false);

    localStorage.setItem(ENABLED_KEY, 'true');

    if (Notification.permission === 'granted') {
      return Promise.resolve(true);
    }

    if (Notification.permission === 'denied') {
      return Promise.resolve(false);
    }

    return Notification.requestPermission().then(function(permission) {
      if (permission === 'denied') {
        localStorage.setItem(ENABLED_KEY, 'false');
      }
      return permission === 'granted';
    }).catch(function() {
      return false;
    });
  }

  function getPlatformName() {
    if (window.electronAPI && window.electronAPI.platform) {
      if (window.electronAPI.platform === 'darwin') return 'Mac';
      if (window.electronAPI.platform === 'win32') return 'Windows';
    }

    const platform = (navigator.userAgentData && navigator.userAgentData.platform)
      || navigator.platform
      || '';
    if (/mac/i.test(platform)) return 'Mac';
    if (/win/i.test(platform)) return 'Windows';
    return 'this device';
  }

  function getBlockedPermissionMessage() {
    const platform = getPlatformName();
    if (platform === 'Mac') {
      return 'Notifications are blocked. Enable them in macOS System Settings > Notifications > LANA AI.';
    }
    if (platform === 'Windows') {
      return 'Notifications are blocked. Enable them in Windows Settings > System > Notifications for LANA AI.';
    }
    return 'Notifications are blocked. Enable them in your system or browser notification settings.';
  }

  function showTestNotification() {
    if (!isEnabled() || Notification.permission !== 'granted') return false;

    const platform = getPlatformName();
    const desktopNotification = new Notification('LANA AI notifications enabled', {
      body: 'Test notification delivered for ' + platform + '.',
      tag: 'lana-desktop-notification-test',
      renotify: false
    });

    desktopNotification.onclick = function() {
      desktopNotification.close();
      window.focus();
    };

    return true;
  }

  async function getServerPreferences() {
    if (!window.api || typeof window.api.getNotificationPreferences !== 'function') {
      return null;
    }

    if (serverPreferences && millisecondsSince(serverPreferencesLoadedAt) < PREFERENCES_CACHE_TTL_MS) {
      return serverPreferences;
    }

    const result = await window.api.getNotificationPreferences();
    serverPreferences = (result && result.preferences) || null;
    serverPreferencesLoadedAt = nowMs();
    return serverPreferences;
  }

  function allowsPush(preferences, notification) {
    if (!preferences) return true;
    if (preferences.push_enabled === false) return false;

    const type = notification && notification.type;
    const perType = preferences.notification_types || {};
    if (type && perType[type] && perType[type].push === false) return false;
    return true;
  }

  async function requestPermissionAndTest() {
    const granted = await enableFromUserGesture();
    if (granted) {
      showTestNotification();
    }
    return {
      supported: isSupported(),
      granted,
      permission: isSupported() ? Notification.permission : 'unsupported',
      platform: getPlatformName(),
      blockedMessage: granted ? '' : getBlockedPermissionMessage()
    };
  }

  function openNotificationTarget(notification) {
    const actionUrl = LanaNotifications.resolveTarget(notification) || 'notifications.html';
    window.focus();
    if (window.Lex?.Nav?.go) window.Lex.Nav.go(actionUrl);
    else window.location.href = actionUrl;
  }

  function showGroup(members, foreground) {
    const latest = members[0];
    if (foreground) {
      // The tray prepends new cards. Reverse each newest-first batch once.
      for (const n of members.slice().reverse()) {
        const detail = LanaNotifications.describe(n);
        Lex.Toast.show(detail.message, detail.type, {
          ...detail, duration: 6500, groupKey: LanaNotifications.key(n),
          onOpen: () => openNotificationTarget(n)
        });
      }
      return;
    }

    // The OS draws background banners, only with the computer's permission.
    // Submit one per related batch and take grouped clicks to history so
    // every item remains reachable.
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const detail = LanaNotifications.describe(latest);
    const many = members.length > 1;
    const banner = new Notification(detail.title, {
      body: many ? [detail.message, '+' + (members.length - 1) + ' more'].filter(Boolean).join(' · ') : detail.message,
      tag: latest.id || undefined, renotify: false,
      data: { id: latest.id, action_url: many ? 'notifications.html' : latest.action_url || '' }
    });
    banner.onclick = () => {
      banner.close();
      openNotificationTarget(many ? { action_url: 'notifications.html' } : latest);
    };
  }

  async function notifyLatest(delta) {
    // In-app popups need no OS permission; showGroup checks it for OS banners.
    if (!isEnabled() || isFetching || !window.api) return;

    isFetching = true;
    try {
      const preferences = await getServerPreferences().catch(function() { return null; });
      if (preferences && preferences.push_enabled === false) return;

      const limit = Math.min(delta, 50);
      const result = await window.api.getNotifications(true, limit, 0);
      const seen = getSeenIds();
      const items = (result.notifications || []).filter(n => {
        if (!allowsPush(preferences, n) || (n.id && seen.has(n.id))) return false;
        if (n.id) seen.add(n.id);
        return true;
      });
      const foreground = document.hasFocus?.() && !document.hidden && window.Lex?.Toast;
      const batches = Array.from(LanaNotifications.groups(items).values());
      const shown = batches.slice(0, MAX_NOTIFICATIONS_PER_POLL);
      const extra = batches.slice(MAX_NOTIFICATIONS_PER_POLL).flat().length;
      if (extra) {
        showGroup([{ title: 'LANA AI notifications', message: extra + ' more unread notification' +
          (extra === 1 ? '' : 's'), action_url: 'notifications.html' }], foreground);
      }
      for (const batch of shown.reverse()) showGroup(batch, foreground);
      for (const item of items) rememberSeenId(item.id);
    } catch (error) {
      console.warn('[DesktopNotifications] Failed to show local notification:', error);
    } finally {
      isFetching = false;
    }
  }

  function handleUnreadCount(count) {
    const unreadCount = Number(count) || 0;

    if (lastUnreadCount === null) {
      lastUnreadCount = unreadCount;
      return;
    }

    const delta = unreadCount - lastUnreadCount;
    lastUnreadCount = unreadCount;

    if (delta > 0) {
      notifyLatest(delta);
    }
  }

  return {
    enableFromUserGesture,
    requestPermissionAndTest,
    handleUnreadCount,
    isEnabled,
    isSupported,
    showTestNotification,
    openNotificationTarget
  };
})();

window.NotificationPanel = (function() {
  // State
  let state = {
    notifications: [],
    unreadCount: 0,
    offset: 0,
    limit: 20,
    hasMore: false,
    filter: 'all', // 'all' or 'unread'
    isLoading: false,
    isInitialized: false
  };

  // DOM Elements (cached after init)
  let elements = {};

  // Stored interval handle for badge polling — allows pause/resume (Finding 8)
  let _badgeInterval = null;

  /**
   * Inner markup of the notifications lex-drawer. The drawer supplies the
   * title, close button, backdrop, Escape, focus trap and scroll lock; the
   * header buttons ride in the drawer header via data-slot="header-actions".
   */
  const DRAWER_CONTENT = `
    <div data-slot="header-actions" class="flex items-center gap-3">
      <button type="button" id="viewAllNotificationsBtn" class="text-sm text-indigo-600 hover:text-indigo-800 font-medium">View all</button>
      <button type="button" id="markAllReadBtn" class="text-sm text-indigo-600 hover:text-indigo-800 font-medium hidden">Mark all read</button>
      <button type="button" id="refreshNotificationsBtn" class="text-gray-400 hover:text-gray-600 transition-colors" title="Refresh" aria-label="Refresh notifications">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
        </svg>
      </button>
    </div>
    <div class="flex flex-col" style="margin:-20px;height:calc(100% + 40px)">
      <div class="flex border-b border-gray-200 px-6 flex-shrink-0">
        <button type="button" id="filterAll" class="px-4 py-3 text-sm font-medium text-indigo-600 border-b-2 border-indigo-600">All</button>
        <button type="button" id="filterUnread" class="px-4 py-3 text-sm font-medium text-gray-500 hover:text-gray-700">Unread</button>
      </div>
      <div id="notificationList" class="flex-1 overflow-y-auto">
        <div id="notificationLoading" class="p-8 text-center">
          <div class="animate-spin w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full mx-auto"></div>
          <p class="text-gray-500 mt-3 text-sm">Loading notifications...</p>
        </div>
      </div>
      <div id="notificationLoadingMore" class="hidden p-4 border-t border-gray-100 text-center flex-shrink-0">
        <div class="animate-spin w-5 h-5 border-2 border-indigo-200 border-t-indigo-600 rounded-full mx-auto"></div>
      </div>
    </div>
  `;

  function drawerDefined() {
    return !!(window.customElements && window.customElements.get('lex-drawer'));
  }

  // lex-drawer.js usually loads at the end of <body>, after this script. Wait
  // for parsing to finish before deciding whether the component is available.
  function whenDrawerReady(callback) {
    if (drawerDefined() || document.readyState !== 'loading') {
      callback(drawerDefined());
      return;
    }
    document.addEventListener('DOMContentLoaded', () => callback(drawerDefined()), { once: true });
  }

  /**
   * Mount the notifications lex-drawer (idempotent). Replaces any legacy
   * hand-built overlay/panel markup a page still ships, so every page gets
   * the same component. Returns the drawer, or null if lex-drawer is not
   * loaded on this page.
   */
  function mountDrawer() {
    const existing = document.getElementById('notificationPanel');
    if (existing && existing.tagName === 'LEX-DRAWER') return existing;
    if (!drawerDefined()) return null;

    if (existing) existing.remove();
    const legacyOverlay = document.getElementById('notificationOverlay');
    if (legacyOverlay) legacyOverlay.remove();

    const drawer = document.createElement('lex-drawer');
    drawer.id = 'notificationPanel';
    drawer.setAttribute('heading', 'Notifications');
    drawer.setAttribute('width', 'md');
    drawer.innerHTML = DRAWER_CONTENT;
    document.body.appendChild(drawer);
    return drawer;
  }

  function cacheElements() {
    elements = {
      btn: document.getElementById('notificationBtn'),
      panel: document.getElementById('notificationPanel'),
      // Legacy (pages without lex-drawer) only:
      overlay: document.getElementById('notificationOverlay'),
      closeBtn: document.getElementById('closeNotificationPanel'),
      viewAllBtn: document.getElementById('viewAllNotificationsBtn'),
      list: document.getElementById('notificationList'),
      loading: document.getElementById('notificationLoading'),
      loadingMore: document.getElementById('notificationLoadingMore'),
      badge: document.getElementById('notificationBadge'),
      markAllReadBtn: document.getElementById('markAllReadBtn'),
      refreshBtn: document.getElementById('refreshNotificationsBtn'),
      filterAll: document.getElementById('filterAll'),
      filterUnread: document.getElementById('filterUnread')
    };
  }

  function isDrawer() {
    return !!(elements.panel && elements.panel.tagName === 'LEX-DRAWER');
  }

  /**
   * Initialize the notification panel
   * @param {Object} options - Configuration options
   * @param {boolean} options.autoLoadBadge - Load badge count on init (default: true)
   * @param {number} options.refreshInterval - Badge refresh interval in ms (default: 60000)
   */
  function init(options = {}) {
    if (state.isInitialized) return;
    state.isInitialized = true;

    const { autoLoadBadge = true, refreshInterval = 60000 } = options;

    whenDrawerReady((hasDrawer) => {
      // Pages that do not load lex-drawer.js keep the legacy markup they
      // ship (fallback until every page loads the component).
      if (hasDrawer) mountDrawer();
      cacheElements();

      if (!elements.btn || !elements.panel) {
        console.warn('NotificationPanel: Required elements not found. Load lex-drawer.js or add the panel markup.');
        state.isInitialized = false;
        return;
      }

      bindEvents();

      if (autoLoadBadge) {
        loadBadgeCount();
        if (refreshInterval > 0) {
          _badgeInterval = setInterval(loadBadgeCount, refreshInterval);
        }
      }
    });
  }

  /**
   * Mount the notification panel (a lex-drawer appended to <body>).
   * Kept for API compatibility; the target selector is no longer needed
   * because the drawer is a fixed overlay.
   */
  function injectHTML() {
    mountDrawer();
  }

  /**
   * Bind all event listeners
   */
  function bindEvents() {
    // Open panel
    elements.btn.addEventListener('click', () => {
      if (window.DesktopNotifications) {
        window.DesktopNotifications.enableFromUserGesture();
      }
      open();
    });

    // The drawer owns close, backdrop click and Escape. Legacy markup
    // (pages without lex-drawer) still needs them wired by hand.
    if (!isDrawer()) {
      if (elements.closeBtn) {
        elements.closeBtn.addEventListener('click', close);
      }
      if (elements.overlay) {
        elements.overlay.addEventListener('click', close);
      }
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && isOpen()) {
          close();
        }
      });
    }

    // Filter tabs
    if (elements.filterAll) {
      elements.filterAll.addEventListener('click', () => setFilter('all'));
    }
    if (elements.filterUnread) {
      elements.filterUnread.addEventListener('click', () => setFilter('unread'));
    }

    // Mark all read
    if (elements.markAllReadBtn) {
      elements.markAllReadBtn.addEventListener('click', markAllAsRead);
    }

    // Refresh button
    if (elements.refreshBtn) {
      elements.refreshBtn.addEventListener('click', () => {
        elements.refreshBtn.classList.add('animate-spin');
        loadNotifications(true).finally(() => {
          setTimeout(() => elements.refreshBtn.classList.remove('animate-spin'), 300);
        });
      });
    }

    if (elements.viewAllBtn) {
      elements.viewAllBtn.addEventListener('click', () => {
        close();
        if (window.Lex && window.Lex.Nav) {
          window.Lex.Nav.go('notifications.html');
        } else {
          window.location.href = 'notifications.html';
        }
      });
    }

    // Infinite scroll
    if (elements.list) {
      elements.list.addEventListener('scroll', handleScroll);
    }
  }

  /**
   * Handle scroll for infinite loading
   */
  function handleScroll() {
    if (!elements.list || state.isLoading || !state.hasMore) return;

    const { scrollTop, scrollHeight, clientHeight } = elements.list;
    
    // Load more when within 100px of bottom
    if (scrollTop + clientHeight >= scrollHeight - 100) {
      loadNotifications(false);
    }
  }

  /**
   * Check if panel is open
   */
  function isOpen() {
    if (!elements.panel) return false;
    if (isDrawer()) return !!elements.panel.open;
    return !elements.panel.classList.contains('translate-x-full');
  }

  /**
   * Open the notification panel
   */
  function open() {
    if (!elements.panel) {
      console.warn('[NotificationPanel] Panel element not found');
      return;
    }
    
    // Ensure user is authenticated before loading notifications
    if (!api.isAuthenticated()) {
      console.warn('[NotificationPanel] User not authenticated, cannot load notifications');
      return;
    }
    
    if (isDrawer()) {
      elements.panel.open = true;
    } else {
      elements.panel.classList.remove('translate-x-full');
      if (elements.overlay) {
        elements.overlay.classList.remove('hidden');
      }
      document.body.classList.add('overflow-hidden');
    }
    loadNotifications(true);
  }

  /**
   * Close the notification panel
   */
  function close() {
    if (!elements.panel) return;

    if (isDrawer()) {
      elements.panel.open = false;
      return;
    }
    elements.panel.classList.add('translate-x-full');
    if (elements.overlay) {
      elements.overlay.classList.add('hidden');
    }
    document.body.classList.remove('overflow-hidden');
  }

  /**
   * Set filter (all or unread)
   */
  function setFilter(filter) {
    state.filter = filter;
    
    if (filter === 'all') {
      elements.filterAll?.classList.add('text-indigo-600', 'border-b-2', 'border-indigo-600');
      elements.filterAll?.classList.remove('text-gray-500');
      elements.filterUnread?.classList.remove('text-indigo-600', 'border-b-2', 'border-indigo-600');
      elements.filterUnread?.classList.add('text-gray-500');
    } else {
      elements.filterUnread?.classList.add('text-indigo-600', 'border-b-2', 'border-indigo-600');
      elements.filterUnread?.classList.remove('text-gray-500');
      elements.filterAll?.classList.remove('text-indigo-600', 'border-b-2', 'border-indigo-600');
      elements.filterAll?.classList.add('text-gray-500');
    }
    
    loadNotifications(true);
  }

  /**
   * Load notifications from API
   * @returns {Promise}
   */
  async function loadNotifications(reset = false) {
    if (state.isLoading) return Promise.resolve();
    
    // Ensure user is authenticated
    if (!api.isAuthenticated()) {
      console.warn('[NotificationPanel] User not authenticated, cannot load notifications');
      return Promise.resolve();
    }
    
    state.isLoading = true;

    if (reset) {
      state.offset = 0;
      state.notifications = [];
      state.hasMore = true;
      if (elements.loading) {
        elements.loading.classList.remove('hidden');
      }
      if (elements.list) {
        elements.list.innerHTML = '';
        elements.list.appendChild(elements.loading);
      }
    } else {
      // Show loading more indicator
      if (elements.loadingMore) {
        elements.loadingMore.classList.remove('hidden');
      }
    }

    try {
      // Pass limit and offset for pagination
      const result = await api.getNotifications(state.filter === 'unread', state.limit, state.offset);
      const notifications = result.notifications || [];
      state.unreadCount = result.unread_count || 0;
      
      console.log(`[NotificationPanel] Loaded ${notifications.length} notification(s), ${state.unreadCount} unread`);

      // Update badge
      updateBadge(state.unreadCount);

      // Show/hide mark all read button
      if (elements.markAllReadBtn) {
        if (state.unreadCount > 0) {
          elements.markAllReadBtn.classList.remove('hidden');
        } else {
          elements.markAllReadBtn.classList.add('hidden');
        }
      }

      // Check if we have more items to load
      state.hasMore = notifications.length >= state.limit;

      if (reset) {
        state.notifications = notifications;
      } else {
        // Avoid duplicates by checking IDs
        const existingIds = new Set(state.notifications.map(n => n.id));
        const newNotifications = notifications.filter(n => !existingIds.has(n.id));
        state.notifications = [...state.notifications, ...newNotifications];
        
        // If no new notifications, we've reached the end
        if (newNotifications.length === 0) {
          state.hasMore = false;
        }
      }

      // Update offset for next page
      state.offset = state.notifications.length;

      render();
    } catch (error) {
      console.error('Failed to load notifications:', error);
      if (elements.list && reset) {
        elements.list.innerHTML = `
          <div class="p-8 text-center">
            <svg class="w-12 h-12 text-gray-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path>
            </svg>
            <p class="text-gray-500">Failed to load notifications</p>
            <button type="button" data-notifications-retry class="mt-2 text-indigo-600 hover:text-indigo-800 text-sm font-medium">Try again</button>
          </div>
        `;
        const retry = elements.list.querySelector('[data-notifications-retry]');
        if (retry) retry.addEventListener('click', () => loadNotifications(true));
      }
    } finally {
      state.isLoading = false;
      if (elements.loading) {
        elements.loading.classList.add('hidden');
      }
      if (elements.loadingMore) {
        elements.loadingMore.classList.add('hidden');
      }
    }
  }

  /**
   * Render notifications list
   */
  function render() {
    if (!elements.list) return;

    if (state.notifications.length === 0) {
      elements.list.innerHTML = `
        <div class="p-8 text-center">
          <svg class="w-16 h-16 text-gray-200 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"></path>
          </svg>
          <p class="text-gray-500 font-medium">No notifications</p>
          <p class="text-gray-400 text-sm mt-1">${state.filter === 'unread' ? 'You\'re all caught up!' : 'Check back later for updates'}</p>
        </div>
      `;
      if (elements.loadMoreContainer) {
        elements.loadMoreContainer.classList.add('hidden');
      }
      return;
    }

    LanaNotifications.render(elements.list, state.notifications, async notification => {
      await markAsRead(notification.id);
      if (LanaNotifications.resolveTarget(notification)) {
        close();
        window.DesktopNotifications.openNotificationTarget(notification);
      }
    }, state.hasMore ? () => loadNotifications(false) : null);
  }

  /**
   * Mark a notification as read
   */
  async function markAsRead(notificationId) {
    try {
      await api.markNotificationRead(notificationId);
      
      // Update local state
      const notification = state.notifications.find(n => n.id === notificationId);
      if (notification) {
        const wasUnread = !notification.read && !notification.is_read;
        notification.read = true;
        notification.is_read = true;
        
        // Only decrement count if it was previously unread
        if (wasUnread) {
          state.unreadCount = Math.max(0, state.unreadCount - 1);
          updateBadge(state.unreadCount);
        }
        
        if (state.filter === 'unread') {
          state.notifications = state.notifications.filter(n => n.id !== notificationId);
          state.offset = state.notifications.length;
        }
        render();

        // Hide mark all read if no more unread
        if (state.unreadCount === 0 && elements.markAllReadBtn) {
          elements.markAllReadBtn.classList.add('hidden');
        }
      }
    } catch (error) {
      console.error('[NotificationPanel] Failed to mark notification as read:', error);
    }
  }

  /**
   * Mark all notifications as read
   */
  async function markAllAsRead() {
    try {
      await api.markAllNotificationsRead();
      state.unreadCount = 0;
      state.notifications.forEach(n => {
        n.read = true;
        n.is_read = true;
      });
      if (state.filter === 'unread') {
        state.notifications = [];
        state.hasMore = false;
        state.offset = 0;
      }
      updateBadge(0);
      if (elements.markAllReadBtn) {
        elements.markAllReadBtn.classList.add('hidden');
      }
      render();
    } catch (error) {
      console.error('Failed to mark all as read:', error);
    }
  }

  /**
   * Update the notification badge
   */
  function updateBadge(count) {
    window.DesktopNotifications?.handleUnreadCount?.(count);
    if (!elements.badge) return;
    
    if (count > 0) {
      elements.badge.textContent = count > 99 ? '99+' : count;
      elements.badge.classList.remove('hidden');
    } else {
      elements.badge.classList.add('hidden');
    }
  }

  /**
   * Load just the badge count (without opening panel)
   */
  async function loadBadgeCount() {
    try {
      // Only load badge if user is authenticated
      if (!api.isAuthenticated()) {
        return;
      }
      
      const result = await api.getNotifications(false, 1, 0); // Just get count, limit to 1
      state.unreadCount = result.unread_count || 0;
      updateBadge(state.unreadCount);
      
      // Log for debugging
      if (state.unreadCount > 0) {
        console.log(`[NotificationPanel] Found ${state.unreadCount} unread notification(s)`);
      }
    } catch (error) {
      console.error('[NotificationPanel] Failed to load notification count:', error);
      // Don't show error to user, just log it
    }
  }

  /**
   * Pause the badge polling interval (e.g. when page is hidden or user logs out).
   * Safe to call multiple times — no-op if already paused.
   */
  function pause() {
    if (_badgeInterval) {
      clearInterval(_badgeInterval);
      _badgeInterval = null;
    }
  }

  /**
   * Resume the badge polling interval.
   * Safe to call multiple times — no-op if already running.
   * @param {number} [interval] - Override polling interval in ms (default: 60000)
   */
  function resume(interval) {
    if (!_badgeInterval) {
      var ms = interval || 60000;
      _badgeInterval = setInterval(loadBadgeCount, ms);
    }
  }

  // Public API
  return {
    init,
    injectHTML,
    open,
    close,
    isOpen,
    pause,
    resume,
    loadNotifications,
    loadBadgeCount,
    markAsRead,
    markAllAsRead,
    updateBadge,
    getState: () => ({ ...state }),
    getUnreadCount: () => state.unreadCount
  };
})();
