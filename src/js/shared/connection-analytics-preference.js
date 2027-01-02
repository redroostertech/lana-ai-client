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

  function indexById(installed) {
    const index = new Map();
    for (const row of installed) {
      if (typeof row?.id !== 'string') continue;
      const key = row.id.trim().toLowerCase();
      index.set(key, index.has(key) ? null : row);
    }
    return index;
  }

  function sourceFor(id, installed, viewer) {
    return identify(id, indexById(installed), viewer);
  }

  function identify(id, index, viewer) {
    if (!viewer || !validId(id)) return null;
    const row = index.get(id.toLowerCase());
    if (!row || row.id !== id || row.user_id !== null || row.source_connector_scope !== 'org' ||
        row.connector_scope !== 'org' || typeof row.connector_id !== 'string' || !row.connector_id.trim() ||
        row.connector_id.trim() !== row.connector_id || (row.is_active !== undefined && row.is_active !== true) ||
        row.firm_account || row.is_demo || row.demo || row.source === 'demo' || row.source === 'catalog' ||
        (row.connector_type && row.connector_type !== row.connector_id) ||
        [row.scope, row.manifest?.scope, row.metadata?.scope]
          .some(scope => scope !== undefined && scope !== 'org' && scope !== 'organization') ||
        [row.connector_id, row.connector_type].some(kind => String(kind).toLowerCase() === 'mcp-server')) return null;
    const name = row.instance_name || row.source_name || row.name;
    if (typeof name !== 'string' || !name.trim()) return null;
    return { id, name: name.trim(), key: JSON.stringify([viewer, id, row.connector_id, row.instance_key, name]) };
  }

  // The visible row must itself be eligible. The package name never identifies
  // an account. Retain just the ids, labels and identity keys for the dialog.
  function groupFor(display, installed, viewer, catalog) {
    const kind = display?.connector_id;
    if (!viewer || !Array.isArray(catalog) || typeof kind !== 'string') return null;
    const pkg = indexById(catalog).get(kind.toLowerCase());
    if (!pkg || pkg.id !== kind || pkg.analyticsPackageScope !== 'org') return null;
    const index = indexById(installed);
    const anchor = identify(display.id, index, viewer);
    if (!anchor || display.firm_account || display.connector_scope !== 'org' || display.source === 'catalog' ||
        display.user_id !== null || display.source_connector_scope !== 'org' ||
        index.get(anchor.id.toLowerCase()).connector_id !== display.connector_id) return null;
    const choices = installed.filter(row => row?.connector_id === display.connector_id)
      .map(row => identify(row.id, index, viewer)).filter(Boolean);
    if (choices.length === 1) return anchor;
    const labels = choices.map(item => item.name.toLowerCase().replace(/\s+/g, ' '));
    if (new Set(labels).size < choices.length) {
      const suffixes = choices.map(item => item.id.slice(-8).toLowerCase());
      const short = new Set(suffixes).size === choices.length;
      choices.forEach((item, i) => { item.name += ' (' + (short ? suffixes[i] : item.id) + ')'; });
    }
    return { id: anchor.id, name: 'firm connections', choices, key: JSON.stringify([anchor.id, choices.map(item => item.key)]) };
  }

  function mount(modal, resolve, connectors) {
    const toggle = modal.querySelector('lex-toggle');
    const status = modal.querySelector('[role="status"]');
    const fields = modal.querySelector('[data-settings]');
    const save = modal.querySelector('[data-save]');
    const reload = modal.querySelector('[data-reload]');
    const cancel = modal.querySelector('[data-cancel]');
    const choices = modal.querySelector('[data-choices]');
    const change = modal.querySelector('[data-switch]');
    const label = value => value ? 'On' : 'Off';
    let active = null;

    function clear() {
      fields.hidden = true;
      toggle.disabled = true;
      toggle.checked = false;
      save.disabled = reload.disabled = true;
      choices.hidden = change.hidden = true;
      choices.replaceChildren();
      modal.querySelector('[data-source]').textContent = '';
      status.textContent = '';
    }

    function reset() {
      if (active) {
        clearInterval(active.timer);
        active.controller.abort();
      }
      active = null;
      clear();
    }

    function close() {
      if (!active) return;
      reset();
      modal.open = false;
    }

    function current(session) {
      if (!session || active !== session) return false;
      if (resolve(session.group.id)?.key !== session.group.key) {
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
      if (!current(session) || !session.source || session.pending) return;
      const previous = session.settings;
      // Lex removes the reflected attribute for Off, yielding null.
      const enabled = Boolean(toggle.checked);
      if (write && (!previous || enabled === previous.enabled)) return;
      session.pending = write ? 'save' : 'load';
      change.disabled = write;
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
          reload.disabled = change.disabled = false;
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

    function show(group, source) {
      reset();
      const session = { group, source, controller: new AbortController() };
      active = session;
      session.timer = setInterval(() => current(session), 500);
      modal.querySelector('[data-source]').textContent = source ? source.name : 'Choose a firm connection';
      if (!modal.open) modal.open = true;
      if (source) {
        change.hidden = !group.choices;
        return refresh(false);
      }
      choices.hidden = false;
      for (const item of group.choices) {
        const button = modal.ownerDocument.createElement('lex-btn');
        button.setAttribute('variant', 'secondary');
        button.setAttribute('label', item.name);
        button.addEventListener('click', () => {
          if (current(session)) show(group, item);
        });
        choices.append(button);
      }
      focus(choices);
    }

    change.addEventListener('click', () => {
      if (current(active) && active.group.choices && active.pending !== 'save') show(active.group, null);
    });

    function open(id) {
      const group = resolve(id);
      if (!group) return;
      if (current(active) && (active.group.key === group.key || active.pending === 'save')) return;
      return show(group, group.choices ? null : group);
    }

    return { open, close, revalidate: () => current(active) };
  }

  global.LanaConnectionAnalytics = { endpoint, validRevision, settingsOf, identity, sourceFor, groupFor, mount };
})(window);
