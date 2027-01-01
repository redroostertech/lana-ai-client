/* Connection analytics. Only the settings endpoint can authorize a change. */
(function (global) {
  'use strict';

  function validId(id) {
    return typeof id === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);
  }

  function endpoint(id) {
    if (!validId(id)) throw new Error('Invalid connection');
    return '/api/v1/generic-connectors/integration-sources/' + id + '/analytics-settings';
  }

  function validRevision(value) {
    return typeof value === 'string' && /^"[a-f0-9]{64}"$/.test(value);
  }

  function settingsOf(response) {
    const data = response?.data;
    const collections = data?.enabled_collections;
    if (!validRevision(response?.etag) || typeof data?.ai_query_enabled !== 'boolean' ||
        Object.keys(data).length !== 2 || !Array.isArray(collections) ||
        collections.some(key => key !== 'invoice' && key !== 'payment') ||
        new Set(collections).size !== collections.length) return null;
    return { enabled: data.ai_query_enabled, collections, etag: response.etag };
  }

  function identity(api, admin) {
    const user = api.user;
    const org = user?.organization_id || user?.organizationId;
    if (!admin || !user?.id || !org || (user.organizationId && org !== user.organizationId) ||
        api.isDemoMode() || !api.isAuthenticated() || api.isInvalidUrl(api.baseUrl)) return null;
    return JSON.stringify([api.baseUrl, user.id, org]);
  }

  // Resolve only by exact installed id. The catalog normalizes missing scope
  // to org and may group personal entries and firm accounts under one slug.
  function sourceFor(id, installed, viewer) {
    if (!viewer || !validId(id)) return null;
    const matches = installed.filter(row => row.id === id);
    const row = matches[0];
    if (matches.length !== 1 || row.user_id !== null || row.source_connector_scope !== 'org' ||
        row.connector_scope !== 'org' || !row.connector_id || row.is_active === false ||
        [row.connector_id, row.connector_type].some(kind => String(kind).toLowerCase() === 'mcp-server')) return null;
    const name = row.instance_name || row.source_name || row.name;
    if (typeof name !== 'string' || !name.trim()) return null;
    return { id, name, key: JSON.stringify([viewer, id, row.connector_id, row.instance_key, name]) };
  }

  function mount(modal, resolve, connectors) {
    const toggle = modal.querySelector('lex-toggle');
    const status = modal.querySelector('[role="status"]');
    const fields = modal.querySelector('[data-settings]');
    const save = modal.querySelector('[data-save]');
    const reload = modal.querySelector('[data-reload]');
    const cancel = modal.querySelector('[data-cancel]');
    const label = value => value ? 'On' : 'Off';
    let active = null;

    function clear() {
      fields.hidden = true;
      toggle.disabled = true;
      toggle.checked = false;
      save.disabled = true;
      modal.querySelector('[data-source]').textContent = '';
      status.textContent = '';
    }

    function close() {
      if (!active) return;
      clearInterval(active.timer);
      active.controller.abort();
      active = null;
      clear();
      modal.open = false;
    }

    function current(session) {
      if (!session || active !== session) return false;
      if (resolve(session.source.id)?.key !== session.source.key) {
        close();
        return false;
      }
      return true;
    }

    // Lex rebuilds native controls after a property change.
    function focus(control) {
      const session = active;
      requestAnimationFrame(() => {
        if (active === session && modal.open) control.querySelector('input, button')?.focus();
      });
    }

    async function refresh(write) {
      const session = active;
      if (!current(session) || session.pending) return;
      const previous = session.settings;
      // Lex removes the reflected attribute for Off, yielding null.
      const enabled = Boolean(toggle.checked);
      if (write && (!previous || enabled === previous.enabled)) return;
      session.pending = write ? 'save' : 'load';
      session.settings = null;
      if (write) session.attempted = enabled;
      toggle.disabled = save.disabled = reload.disabled = true;
      fields.hidden = !write;
      status.textContent = write ? 'Saving preference… Closing now may still save the change.' : 'Loading preference…';
      focus(cancel);
      const { id } = session.source;
      const signal = session.controller.signal;
      try {
        const response = write
          ? await connectors.saveAnalyticsPreference(id, enabled, previous.etag, signal)
          : await connectors.getAnalyticsPreference(id, signal);
        if (!current(session)) return;
        const settings = settingsOf(response);
        if (!settings || (write && settings.enabled !== enabled)) throw new Error('Unconfirmed preference');
        session.settings = settings;
        const comparison = !write && session.attempted !== undefined
          ? ' You tried to save ' + label(session.attempted) + '. Review before changing it again.' : '';
        status.textContent = (write ? 'Saved. ' : '') + 'Current preference is ' + label(settings.enabled) + '.' + comparison;
        session.attempted = undefined;
        for (const key of ['invoice', 'payment']) {
          modal.querySelector('[data-' + key + ']').textContent = settings.collections.includes(key) ? 'Included' : 'Excluded';
        }
        toggle.checked = settings.enabled;
        toggle.disabled = false;
        fields.hidden = false;
        focus(toggle);
      } catch (error) {
        if (!current(session)) return;
        fields.hidden = true;
        if (write && [409, 412, 428].includes(error.status)) {
          status.textContent = 'Settings changed. Reload to compare before saving again.';
        } else {
          status.textContent = write ? 'Save could not be confirmed. Reload to check the current preference.'
            : 'Settings unavailable. Check your connection, access and server version, then reload.';
        }
        focus(reload);
      } finally {
        if (current(session)) {
          session.pending = null;
          reload.disabled = false;
        }
      }
    }

    toggle.addEventListener('lex-change', () => {
      if (!current(active) || !active.settings) return;
      save.disabled = Boolean(toggle.checked) === active.settings.enabled;
      focus(toggle);
    });
    save.addEventListener('click', () => refresh(true));
    reload.addEventListener('click', () => refresh(false));
    cancel.addEventListener('click', close);
    modal.addEventListener('lex-close', close);
    global.addEventListener('pagehide', close);

    function open(id) {
      const source = resolve(id);
      if (!source) return;
      if (current(active) && (active.source.key === source.key || active.pending === 'save')) return;
      close();
      active = { source, controller: new AbortController() };
      // The desktop can switch API bases without navigating away.
      active.timer = setInterval(() => current(active), 500);
      modal.querySelector('[data-source]').textContent = source.name;
      modal.open = true;
      return refresh(false);
    }

    return { open, close, revalidate: () => current(active) };
  }

  global.LanaConnectionAnalytics = { endpoint, validRevision, settingsOf, identity, sourceFor, mount };
})(window);
