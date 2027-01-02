/* Only the server can authorize an analytics change for this connection. */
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

  const keys = ['ai_query_enabled', 'enabled_collections'];
  const collections = ['invoice', 'payment'];

  function profileEndpoint(id) {
    if (!validId(id)) throw new Error('Invalid connection');
    return '/api/v1/generic-connectors/integration-sources/' + id + '/analytics-profile';
  }

  function exactly(obj, names) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    const prototype = Object.getPrototypeOf(obj);
    if (prototype && Object.getPrototypeOf(prototype)) return false;
    return Reflect.ownKeys(obj).length === names.length && names.every(key => {
      const field = Object.getOwnPropertyDescriptor(obj, key);
      return field?.enumerable && Object.hasOwn(field, 'value');
    });
  }

  function decisionEndpoint(id) {
    if (!validId(id) || id !== id.toLowerCase()) throw new Error('Invalid connection');
    return '/api/v1/generic-connectors/integration-sources/' + id + '/statement-consent';
  }

  // Only the three display states leave the transport. Revisions are
  // opaque to the panel, including those too large for a JS number.
  function decisionOf(data, id) {
    if (!exactly(data, ['decision'])) return null;
    const row = data.decision;
    if (row === null) return 'none';
    if (!exactly(row, ['sourceId', 'statementConsent', 'consentRevision', 'accountRevision']) ||
        row.sourceId !== id || typeof row.statementConsent !== 'boolean' ||
        !validId(row.accountRevision) || row.accountRevision !== row.accountRevision.toLowerCase()) return null;
    const revision = row.consentRevision;
    if (typeof revision !== 'string' || !revision.length || revision.length > 19 || revision.startsWith('0') ||
        !Array.from(revision).every(c => c >= '0' && c <= '9') || BigInt(revision) > 9223372036854775807n) return null;
    return row.statementConsent ? 'yes' : 'no';
  }

  function validList(list) {
    if (!Array.isArray(list) || list.length > collections.length || 'toJSON' in list ||
        Reflect.ownKeys(list).length !== list.length + 1) return false;
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const item = Object.getOwnPropertyDescriptor(list, i);
      if (!item?.enumerable || !collections.includes(item.value) || seen.has(item.value)) return false;
      seen.add(item.value);
    }
    return true;
  }

  function profileOf(response) {
    if (!exactly(response, ['etag', 'data']) || !validRevision(response.etag)) return null;
    const data = response.data;
    if (!exactly(data, ['version', 'effective', 'inherited']) || data.version !== 1 ||
        !exactly(data.effective, keys) || !exactly(data.inherited, keys) ||
        !keys.every(key => typeof data.inherited[key] === 'boolean') ||
        typeof data.effective.ai_query_enabled !== 'boolean' || !validList(data.effective.enabled_collections)) return null;
    return {
      etag: response.etag,
      inherited: { ...data.inherited },
      effective: {
        ai_query_enabled: data.effective.ai_query_enabled,
        enabled_collections: collections.filter(key => data.effective.enabled_collections.includes(key))
      }
    };
  }

  function validPatch(patch) {
    const fields = keys.filter(key => patch && Object.hasOwn(patch, key));
    return fields.length > 0 && exactly(patch, ['version', ...fields]) && patch.version === 1 &&
      fields.every(key => {
        const op = patch[key];
        if (exactly(op, ['action'])) return op.action === 'inherit';
        return exactly(op, ['action', 'value']) && op.action === 'set' &&
          (key === 'ai_query_enabled' ? typeof op.value === 'boolean' : validList(op.value));
      });
  }

  function sameValue(a, b) {
    return Array.isArray(a) ? a.length === b.length && a.every(key => b.includes(key)) : a === b;
  }

  // Presence matters. Storing the current default explicitly changes policy.
  function changes(previous, draft) {
    const patch = { version: 1 };
    for (const key of keys) {
      const op = draft[key];
      if (op.action === 'inherit' ? !previous.inherited[key]
        : previous.inherited[key] || !sameValue(previous.effective[key], op.value)) patch[key] = op;
    }
    return validPatch(patch) ? patch : null;
  }

  function confirmed(previous, patch, current) {
    if (current.etag === previous.etag) return false;
    return keys.every(key => {
      const op = patch[key];
      if (!op) return current.inherited[key] === previous.inherited[key] &&
        sameValue(current.effective[key], previous.effective[key]);
      // On reset, only the server knows the new effective default.
      if (op.action === 'inherit') return current.inherited[key];
      return !current.inherited[key] && sameValue(current.effective[key], op.value);
    });
  }

  function attemptedChoices(patch) {
    const items = [];
    const enabled = patch.ai_query_enabled;
    const list = patch.enabled_collections;
    if (enabled) items.push('analytics ' + (enabled.action === 'inherit' ? 'default' : enabled.value ? 'On' : 'Off'));
    if (list) items.push('collections ' + (list.action === 'inherit' ? 'default' : list.value.join(' and ') || 'none'));
    return items.join(', ');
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
    const analytics = modal.querySelector('[data-analytics]');
    const mode = modal.querySelector('[data-mode]');
    const custom = modal.querySelector('[data-custom]');
    const boxes = collections.map(key => modal.querySelector('[data-check-' + key + ']'));
    const controls = [analytics, mode, ...boxes];
    const status = modal.querySelector('[role="status"]');
    const fields = modal.querySelector('[data-settings]');
    const save = modal.querySelector('[data-save]');
    const reload = modal.querySelector('[data-reload]');
    const cancel = modal.querySelector('[data-cancel]');
    const choices = modal.querySelector('[data-choices]');
    const change = modal.querySelector('[data-switch]');
    const decision = modal.querySelector('[data-statement]');
    const check = modal.querySelector('[data-check-statement]');
    const message = modal.querySelector('[data-decision]');
    let active = null;
    let reading = null;

    function clearDecision() {
      reading?.abort();
      reading = null;
      decision.hidden = check.disabled = true;
      message.textContent = '';
    }

    function showDecision(result) {
      decision.hidden = false;
      check.disabled = !result;
      if (result === 'yes') message.textContent = 'Last recorded consent setting was On.';
      else if (result === 'no') {
        message.textContent = 'Last recorded consent setting was Off. Initial setup or an automatic reset can also leave it Off.';
      } else if (result === 'none') message.textContent = 'No decision recorded.';
      else message.textContent = 'Decision unavailable. Reload the connection to try again.';
    }

    check.addEventListener('click', async () => {
      const session = active;
      if (!current(session) || !session.settings || decision.hidden || check.disabled || reading) return;
      const request = new AbortController();
      reading = request;
      check.disabled = true;
      message.textContent = 'Checking decision…';
      message.focus();
      let result;
      try {
        result = await connectors.getStatementDecision(session.source.id, session.guard, request.signal);
      } catch { /* No details from the service belong in the panel. */ }
      if (!current(session) || reading !== request) return;
      reading = null;
      session.unavailable = !['yes', 'no', 'none'].includes(result);
      showDecision(session.unavailable ? null : result);
    });

    function clearFields() {
      clearDecision();
      fields.hidden = custom.hidden = true;
      for (const control of controls) control.disabled = true;
      analytics.value = mode.value = '';
      for (const box of boxes) box.checked = false;
      for (const key of collections) modal.querySelector('[data-' + key + ']').textContent = '';
      save.disabled = true;
    }

    function clear() {
      clearFields();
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
        active.settings = active.attempted = null;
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
      if (session.guard && !session.guard()) {
        session.guard = null;
        clearDecision();
      }
      return true;
    }

    // Lex rebuilds native controls after a property change.
    function focus(control) {
      const session = active;
      requestAnimationFrame(() => {
        if (!current(session) || !modal.open) return;
        // Lex may already have focused this list. Never undo a Tab to a
        // different firm connection while waiting for the first frame.
        if (control === choices && choices.contains(modal.ownerDocument.activeElement)) return;
        (control.querySelector('input:checked') || control.querySelector('input, button'))?.focus();
      });
    }

    function pendingChanges(previous) {
      if (!previous || !['inherit', 'on', 'off'].includes(analytics.value) ||
          !['inherit', 'custom'].includes(mode.value)) return null;
      return changes(previous, {
        ai_query_enabled: analytics.value === 'inherit' ? { action: 'inherit' }
          : { action: 'set', value: analytics.value === 'on' },
        enabled_collections: mode.value === 'inherit' ? { action: 'inherit' }
          : { action: 'set', value: collections.filter((key, i) => boxes[i].checked) }
      });
    }

    function display(settings, saved, attempted) {
      const { effective, inherited } = settings;
      const enabled = effective.ai_query_enabled ? 'On' : 'Off';
      const origin = inherited.ai_query_enabled ? 'default' : 'explicit';
      const list = inherited.enabled_collections ? 'default' : 'custom';
      const comparison = attempted ? ' You tried to save ' + attempted + '. Review and edit again to retry.' : '';
      status.textContent = (saved ? 'Saved. ' : '') + 'Current analytics are ' + enabled + ' (' + origin +
        '). Current collections are ' + list + '.' + comparison;
      analytics.value = inherited.ai_query_enabled ? 'inherit' : enabled.toLowerCase();
      mode.value = inherited.enabled_collections ? 'inherit' : 'custom';
      custom.hidden = inherited.enabled_collections;
      collections.forEach((key, i) => {
        const included = effective.enabled_collections.includes(key);
        modal.querySelector('[data-' + key + ']').textContent = included ? 'Included' : 'Excluded';
        boxes[i].checked = included;
      });
      for (const control of controls) control.disabled = false;
      fields.hidden = false;
      if (active.guard) {
        if (active.unavailable) showDecision(null);
        else decision.hidden = check.disabled = false;
      }
      focus(analytics);
    }

    async function refresh(write) {
      const session = active;
      if (!current(session) || !session.source || session.pending) return;
      const previous = session.settings;
      const patch = write && pendingChanges(previous);
      if (write && !patch) return;
      session.pending = write ? 'save' : 'load';
      change.disabled = write;
      session.settings = null;
      if (write) session.attempted = attemptedChoices(patch);
      clearFields();
      reload.disabled = true;
      status.textContent = write ? 'Saving preferences… Closing now may still save the change.' : 'Loading preferences…';
      focus(cancel);
      const { id } = session.source;
      const signal = session.controller.signal;
      if (!write) {
        session.unavailable = false;
        session.guard = id === id.toLowerCase() && connectors.captureSettingsSession?.();
      }
      try {
        const response = write
          ? await connectors.saveAnalyticsProfile(id, patch, previous.etag, signal)
          : await connectors.getAnalyticsProfile(id, signal);
        if (!current(session)) return;
        const settings = profileOf(response);
        if (!settings || (write && !confirmed(previous, patch, settings))) throw new Error('Unconfirmed preferences');
        session.settings = settings;
        display(settings, write, !write && session.attempted);
        session.attempted = null;
      } catch (error) {
        if (!current(session)) return;
        if (write && [409, 412, 428].includes(error.status)) {
          status.textContent = 'Settings changed. Reload to compare before saving again.';
        } else {
          status.textContent = write ? 'Save could not be confirmed. Reload to check the current preferences.'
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

    for (const control of controls) {
      control.addEventListener('lex-change', () => {
        if (!current(active) || !active.settings) return;
        custom.hidden = mode.value !== 'custom';
        save.disabled = !pendingChanges(active.settings);
        focus(control);
      });
    }
    save.addEventListener('click', () => refresh(true));
    reload.addEventListener('click', () => refresh(false));
    cancel.addEventListener('click', close);
    modal.addEventListener('lex-close', close);
    global.addEventListener('pagehide', close);
    global.addEventListener('lana-session-ending', () => {
      if (active) active.guard = null;
      clearDecision();
    });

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

  global.LanaConnectionAnalytics = { endpoint, validRevision, settingsOf, profileEndpoint, profileOf, decisionEndpoint, decisionOf, validPatch, identity, sourceFor, groupFor, mount };
})(window);
