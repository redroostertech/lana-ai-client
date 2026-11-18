/**
 * Backend update notice (app shell).
 *
 * For org admins and system admins only: while the backend says the offered
 * release must be applied (security, required, or past its deferral days), a
 * notice sits above every page and keeps asking until an admin applies it.
 * It never applies anything; its one action opens the Software Updates page.
 * The backend enforces who may see this (403 stops the polling).
 *
 * Loaded on demand by lex-app.js. Uses window.BackendUpdateView for wording.
 */
(function (root) {
  'use strict';

  var CHECK_MS = 30 * 60 * 1000;
  var ADMIN_ROLES = ['org_admin', 'system_admin'];
  var UPDATES_PAGE = 'admin/updates.html';

  function roleName(role) {
    if (typeof role === 'string') return role.toLowerCase();
    if (role && typeof role === 'object' && role.name) return String(role.name).toLowerCase();
    return '';
  }

  /** Same reading of the user record as auth-guard.js hasAdminPageRole. */
  function isUpdateAdmin(user) {
    if (!user || typeof user !== 'object') return false;
    var roles = user.roles || user.role_names || [];
    for (var i = 0; i < roles.length; i++) {
      if (ADMIN_ROLES.indexOf(roleName(roles[i])) !== -1) return true;
    }
    return ADMIN_ROLES.indexOf(roleName(user.role_name || user.role)) !== -1;
  }

  function onUpdatesPage(pathname) {
    return String(pathname || '').toLowerCase().indexOf('/admin/updates.html') !== -1;
  }

  var state = { timer: null, el: null, stopped: false };

  function remove() {
    if (state.el && state.el.parentNode) state.el.parentNode.removeChild(state.el);
    state.el = null;
  }

  function render(host, notice) {
    if (!notice.show) { remove(); return; }
    if (!state.el) {
      state.el = document.createElement('div');
      state.el.className = 'lana-update-notice';
      state.el.setAttribute('role', 'status');
      var banner = document.createElement('lex-banner');
      banner.setAttribute('variant', 'light');
      banner.setAttribute('size', 'compact');
      banner.setAttribute('corners', 'false');
      var btn = document.createElement('lex-btn');
      btn.setAttribute('variant', 'primary');
      btn.setAttribute('size', 'sm');
      btn.textContent = 'Review update';
      btn.addEventListener('click', function () {
        if (root.Lex && root.Lex.Nav) root.Lex.Nav.go(UPDATES_PAGE);
      });
      banner.appendChild(btn);
      state.el.appendChild(banner);
      host.parentNode.insertBefore(state.el, host);
    }
    var b = state.el.querySelector('lex-banner');
    b.setAttribute('status', notice.status);
    b.setAttribute('heading', notice.heading);
    b.setAttribute('subtitle', notice.subtitle);
  }

  function check(host) {
    if (state.stopped || !root.api || typeof root.api.getSystemUpdateStatus !== 'function') return Promise.resolve();
    if (onUpdatesPage(root.location && root.location.pathname)) { remove(); return Promise.resolve(); }
    return root.api.getSystemUpdateStatus().then(function (resp) {
      render(host, root.BackendUpdateView.noticeFor((resp && resp.data) || {}));
    }).catch(function (err) {
      if (err && (err.status === 401 || err.status === 403)) { state.stopped = true; remove(); }
    });
  }

  /**
   * Start the notice above `host` (the shell's content element).
   * @param {Element} host
   * @param {Object} user
   */
  function start(host, user) {
    if (!host || !isUpdateAdmin(user) || state.timer) return;
    check(host);
    state.timer = setInterval(function () { check(host); }, CHECK_MS);
    // A page change in the SPA router re-checks (the updates page hides it).
    if (root.document) root.document.addEventListener('lex-page-ready', function () { check(host); });
  }

  var exported = { start: start, isUpdateAdmin: isUpdateAdmin, onUpdatesPage: onUpdatesPage };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (root) root.BackendUpdateNotice = exported;
})(typeof window !== 'undefined' ? window : null);
