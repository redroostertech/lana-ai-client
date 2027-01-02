// api.js - API Client for LanaAI
// Supports configurable API_BASE_URL and Demo Mode

/**
 * Get the correct relative path from any page
 * Handles being in subdirectories like /integrations/
 *
 * @param {string} targetPage - The target HTML file (e.g., 'login.html', 'workspaces.html')
 * @returns {string} The correct relative path
 */
function getPagePath(targetPage) {
  const currentPath = window.location.pathname;

  // Extract just the filename from current path
  const currentFile = currentPath.split('/').pop();

  // Check if we're in a subdirectory by seeing if path contains a directory before the file
  // For file:// protocol: /Users/redroostertechnologies/Desktop/lana-client/public_html/integrations/connectors.html
  // For http:// protocol: /integrations/connectors.html

  // For file:// protocol, find the base directory (public_html or src)
  if ((window.location.protocol === 'file:' || window.location.protocol === 'lana-app:')) {
    // Check if we're in a subdirectory within public_html or src
    if (currentPath.includes('/integrations/') ||
        currentPath.includes('/admin/') ||
        currentPath.includes('/workflows/') ||
        currentPath.includes('/insights/') ||
        currentPath.includes('/automation/') ||
        currentPath.includes('/voice/') ||
        currentPath.includes('/briefs/')) {
      return '../' + targetPage;
    }
    return targetPage;
  }

  // For http/https protocol, use the standard depth calculation
  const depth = (currentPath.match(/\//g) || []).length - 1;
  const upLevels = Math.max(0, depth - 1);
  return upLevels > 0 ? '../'.repeat(upLevels) + targetPage : targetPage;
}

/**
 * Get the correct path to login.html from any page
 */
function getLoginPath() {
  return getPagePath('login.html');
}

const LanaTime = Object.assign({
  MS_PER_MINUTE: 60 * 1000,
  MS_PER_HOUR: 60 * 60 * 1000,
  nowMs: () => Date.now(),
  nowIso: () => new Date().toISOString(),
  millisecondsSince: (startMs) => Date.now() - Number(startMs || 0),
  formatUtcDateOnly: (value) => {
    const date = value ? new Date(value) : new Date();
    return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
  }
}, window.LanaTime || {});

function apiNowMs() {
  return LanaTime.nowMs();
}

function apiMillisecondsSince(startMs) {
  return LanaTime.millisecondsSince(startMs);
}

function apiMsPerMinute() {
  return LanaTime.MS_PER_MINUTE;
}

function extractApiErrorMessage(result, fallback) {
  const error = result && result.error;
  const candidates = [
    typeof error === 'string' ? error : null,
    error && error.message,
    result && result.detail,
    result && result.message,
    error && error.detail,
    error && error.reason
  ];

  if (error && Array.isArray(error.details) && error.details.length > 0) {
    candidates.push(error.details.map(item => {
      if (!item) return '';
      if (typeof item === 'string') return item;
      return item.message || item.detail || item.path || '';
    }).filter(Boolean).join('; '));
  }

  if (Array.isArray(result && result.errors) && result.errors.length > 0) {
    candidates.push(result.errors.map(item => {
      if (!item) return '';
      if (typeof item === 'string') return item;
      return item.message || item.detail || item.path || '';
    }).filter(Boolean).join('; '));
  }

  for (const candidate of candidates) {
    if (candidate && String(candidate).trim()) return String(candidate).trim();
  }

  return fallback || 'Request failed';
}

// The token store: this window's preload bridge, or, in a same-origin iframe
// (where the preload does not run), the top window's. See
// shared/auth-token-bridge.js; pages that do not load it use their own bridge.
function authTokenStore() {
  if (typeof window === 'undefined') return null;
  if (window.LanaAuthTokenBridge) return window.LanaAuthTokenBridge.resolve(window);
  return window.lanaAuthToken || null;
}

// True in an iframe. A framed page borrows the top window's session: it never
// refreshes (the backend rotates the token on refresh, which would invalidate
// the top window's token) and never owns sign out.
function isFramedWindow() {
  if (typeof window === 'undefined') return false;
  if (window.LanaAuthTokenBridge) return window.LanaAuthTokenBridge.isFramed(window);
  try { return !!window.top && window.top !== window; } catch (_e) { return true; }
}

// An upload refusal in plain words: 413 = too large; LIMIT_UNEXPECTED_FILE =
// the file went under the wrong form field (an app bug, not the person's).
// Error bodies are { error: { code, message } } or { detail }.
function uploadFailure(status, body, fallback) {
  const err = body && typeof body.error === 'object' && body.error ? body.error : {};
  const code = err.code || (body && body.code) || '';
  let message = (body && body.detail) || err.message || (body && typeof body.error === 'string' ? body.error : '') || fallback;
  if (status === 413) message = 'This file is too large to upload.';
  else if (code === 'LIMIT_UNEXPECTED_FILE') message = "The file couldn't be uploaded. Try again; if it keeps happening, tell support.";
  const failure = new Error(message);
  failure.status = status;
  failure.code = code;
  failure.data = body;
  return failure;
}

// Agent Studio only. The generic request path can log bodies, add headers and
// retry. This capability never accepts an endpoint or returns a host payload.
const ResearchPreview = (() => {
  const charter = {
    version: 1, trigger: 'manual', delegation: false, auto_apply: false, proposals: 'human_required',
    scope: 'authorized_organization_and_matter_only', disclosure: 'host_privilege_and_disclosure_checks_required',
    evidence: 'verify_sources_and_disclose_limits'
  };
  const authoring = {
    executable: false, charter,
    limits: { max_total_steps: 8, max_duration_ms: 90000, max_input_tokens: 12000, max_output_tokens: 2000, max_tool_calls: 4 },
    starter: { id: 'overview', custom_instructions: 'Summarize the evidence and identify open questions.' },
    max_instruction_bytes: 8192, max_request_bytes: 16384
  };
  const proofs = new WeakMap();
  const failure = () => new Error('Instruction check unavailable');
  function requireCheck(ok) {
    if (!ok) throw failure();
  }

  function matches(value, expected) {
    if (value === expected) return true;
    return expected && typeof expected === 'object' && value && typeof value === 'object' &&
      !Array.isArray(value) && Object.keys(value).length === Object.keys(expected).length &&
      Object.keys(expected).every(key => Object.hasOwn(value, key) && matches(value[key], expected[key]));
  }

  function measure(text) {
    if (typeof text !== 'string' || text.length > 8192 || !text.isWellFormed() || text.includes('\0') || !text.trim()) return null;
    const encoder = new TextEncoder();
    const bytes = encoder.encode(text).length;
    if (bytes > authoring.max_instruction_bytes) return null;
    const body = JSON.stringify({ custom_instructions: text });
    return encoder.encode(body).length <= authoring.max_request_bytes ? { bytes, body } : null;
  }

  // The profile includes primary and assigned roles. This can only hide
  // the control. Core rechecks current roles and grants on every operation.
  function offered(api) {
    const user = api?.user;
    return !api?.demoMode && !api?.framed && !api?.signingOut && !!window.electronAPI?.getSavedServer &&
      user?.status === 'active' && user.is_active === true && Array.isArray(user.roles) &&
      user.roles.some(role => ['system_admin', 'org_admin'].includes(role?.name) &&
        Array.isArray(role.permissions) && role.permissions.some(p => p === 'agents:configure' || p === '*'));
  }

  function capture(api, signal) {
    requireCheck(window.api === api && offered(api) && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(api.token));
    const session = api.captureSettingsSession();
    const claims = api.parseJWT(api.token.replaceAll('-', '+').replaceAll('_', '/'), true);
    const user = api.user;
    const org = user.organization_id || user.organizationId;
    requireCheck(session && authTokenStore()?.get() === api.token && claims?.iss === 'lana:box' &&
      claims.aud === 'lana:user-session' && !claims.pwreset && claims.userId === user.id && claims.organizationId === org &&
      [claims.id, claims.user_id].every(id => id === undefined || id === user.id) &&
      (claims.organization_id === undefined || claims.organization_id === org));
    const roles = () => JSON.stringify([api.user.role_id, api.user.role_name, api.user.roles]);
    const initial = roles();
    return { api, current() {
      try {
        return !signal?.aborted && session() && authTokenStore()?.get() === api.token && offered(api) && roles() === initial;
      } catch { return false; }
    } };
  }

  async function deployment(state) {
    try { return await pinnedDeployment(state); }
    catch {
      state.revoked = true;
      throw failure();
    }
  }

  async function pinnedDeployment(state) {
    const selected = await window.electronAPI.getSavedServer();
    const server = selected?.server;
    requireCheck(selected?.success === true && server?.localEngine === false &&
      typeof server.orgId === 'string' && server.orgId.trim() && server.url === state.api.baseUrl &&
      server.chefUrl === server.url && /^https:\/\/[^\s\\/?#@]+\/?$/.test(server.url));
    const url = new URL(server.url);
    // Discovery's orgId is a deployment slug, not the profile's organization UUID.
    if (!state.slug) state.slug = server.orgId;
    requireCheck(state.slug === server.orgId && state.current());
    return url.origin;
  }

  async function read(response, signal, limit) {
    requireCheck(!response.redirected &&
      /^application\/json(?:;\s*charset=utf-8)?$/i.test(response.headers.get('content-type')) &&
      /^private,\s*no-store$/i.test(response.headers.get('cache-control')));
    const reader = response.body.getReader();
    const cancel = () => { reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const buffer = new Uint8Array(limit);
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        requireCheck(!signal.aborted);
        if (done) break;
        requireCheck(value.byteLength <= buffer.length - size);
        buffer.set(value, size);
        size += value.byteLength;
      }
      const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, size));
      const json = JSON.parse(raw);
      requireCheck(JSON.stringify(json) === raw); // Core's compact JSON, including no duplicate keys.
      return json;
    } catch {
      cancel();
      throw failure();
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  async function request(state, signal, draft) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const deadline = performance.now() + 5000;
    const timer = setTimeout(abort, 5000);
    signal?.addEventListener('abort', abort, { once: true });
    const current = () => !state.revoked && !signal?.aborted && !controller.signal.aborted && performance.now() < deadline && state.current();
    async function exchange() {
      requireCheck(current());
      const origin = await deployment(state);
      requireCheck(current());
      const options = {
        method: draft ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + state.api.token },
        credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal
      };
      if (draft) {
        options.headers['Content-Type'] = 'application/vnd.lana.research-draft+json';
        options.body = draft.body;
      }
      const action = draft && Object.hasOwn(draft, 'action') ? draft.action : null;
      const dispatch = action && Object.hasOwn(draft, 'dispatch') ? draft.dispatch : null;
      const url = origin + '/api/v1/agents/research-drafts/' + (action || (draft ? 'preview' : 'authoring'));
      dispatch?.();
      const response = await fetch(url, options);
      requireCheck(current() && (!response.url || response.url === url));
      if (action && (response.status === 401 || response.status === 403)) state.revoked = true;
      const conflict = !!dispatch && response.status === 409;
      requireCheck(response.status === 200 || conflict || (action && response.status === 404));
      const limit = action && action !== 'storage-availability' ? 65536 : 16384;
      const result = await read(response, controller.signal, limit);
      if (action) {
        requireCheck(current() && await deployment(state) === origin && current());
        if (conflict) requireCheck(matches(result, { error: 'conflict' }));
        if (response.status === 404) requireCheck(matches(result, { error: 'unavailable' }));
        return { status: response.status, result };
      }
      const expected = draft ? { executable: false, charter, trust: 'untrusted', instruction_bytes: draft.bytes } : authoring;
      requireCheck(matches(result, expected) && current() && await deployment(state) === origin && current());
    }
    try {
      const stopped = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(failure()), { once: true }));
      return await Promise.race([stopped, exchange()]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      abort();
    }
  }

  async function open(api, signal) {
    try {
      const state = capture(api, signal);
      await request(state, signal);
      const proof = Object.freeze({ current: () => !state.revoked && state.current(), starter: authoring.starter.custom_instructions });
      proofs.set(proof, state);
      return proof;
    } catch { throw failure(); }
  }

  async function check(api, proof, text, signal) {
    const state = proofs.get(proof);
    requireCheck(state?.api === api && !state.busy && !state.saved);
    const draft = measure(text);
    requireCheck(draft);
    state.busy = true;
    try {
      await request(state, signal);
      await request(state, signal, draft);
      return draft.bytes;
    } catch {
      proofs.delete(proof);
      throw failure();
    } finally {
      state.busy = false;
    }
  }
  // Core #162. Only metadata from the current page can select a revision.
  const pageSize = 8;
  const uuid = value => typeof value === 'string' && value.length === 36 &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
  function editable(text) {
    return typeof text === 'string' && text.length <= 8192 && text.isWellFormed() && !!text.trim() &&
      !/[\r\0]/.test(text) && new TextEncoder().encode(text).length <= 8192;
  }

  function metadata(row, opened = false) {
    requireCheck(uuid(row?.draft_id) && Number.isInteger(row.edit_revision) &&
      row.edit_revision >= 1 && row.edit_revision <= 2147483647);
    const expires = row.expires_at;
    requireCheck(typeof expires === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(expires) &&
      Date.parse(expires) > apiNowMs() && new Date(expires).toISOString() === expires.slice(0, 23) + 'Z');
    const expected = { draft_id: row.draft_id, edit_revision: row.edit_revision, expires_at: expires,
      kind: 'custom_research_draft', executable: false, contract_version: 1, charter_version: 1, policy_version: 1 };
    if (opened) {
      requireCheck(editable(row.custom_instructions));
      requireCheck(matches(row, { ...expected, trust: 'untrusted', custom_instructions: row.custom_instructions }));
    } else requireCheck(matches(row, expected));
    return Object.freeze(expected);
  }

  function checkedPage(result, after) {
    requireCheck(Array.isArray(result?.drafts) && result.drafts.length <= pageSize &&
      matches(result, { drafts: result.drafts, next_after: result.next_after }));
    let previous = after;
    const drafts = result.drafts.map(item => {
      const row = metadata(item);
      requireCheck(!previous || previous < row.draft_id);
      previous = row.draft_id;
      return row;
    });
    const next = result.next_after;
    requireCheck(next === null || (drafts.length === pageSize && next === previous));
    return Object.freeze({ drafts: Object.freeze(drafts), next_after: next });
  }

  function saved(api, proof, signal) {
    const state = proofs.get(proof);
    requireCheck(state?.api === api && !state.busy && !state.saved && proof.current() && signal && !signal.aborted);
    state.saved = true;
    let page;
    let target;
    let prepared = false;
    let conflictExpiry = Infinity;
    const current = () => !signal.aborted && proof.current();
    const expired = () => apiNowMs() >= conflictExpiry || page?.drafts.some(item => Date.parse(item.expires_at) <= apiNowMs());
    function clear() {
      page = target = null;
      prepared = false;
    }
    signal.addEventListener('abort', clear, { once: true });

    async function exclusive(work) {
      requireCheck(current() && !state.busy);
      state.busy = true;
      try {
        const result = await work();
        requireCheck(current() && !expired());
        return result;
      } catch {
        clear();
        throw failure();
      } finally { state.busy = false; }
    }

    async function readAction(action, payload) {
      const { status, result } = await request(state, signal, { action, body: JSON.stringify(payload) });
      requireCheck(status === 200 && current());
      return result;
    }

    async function availability() {
      const result = await readAction('storage-availability', {});
      requireCheck(matches(result, { contract_version: 1, can_attempt_save: true, executable: false }));
      requireCheck(!expired());
    }

    async function write(text) {
      requireCheck(prepared && page && !expired() && editable(text));
      prepared = false;
      const operation_id = window.crypto.randomUUID();
      requireCheck(uuid(operation_id));
      const row = target;
      const action = row ? 'revise' : 'save';
      const body = JSON.stringify({ operation_id, ...(row && {
        draft_id: row.draft_id, expected_revision: row.edit_revision
      }), custom_instructions: text });
      requireCheck(new TextEncoder().encode(body).length <= 65536);
      await availability();
      let sent = false;
      try {
        const { status, result } = await request(state, signal, { action, body, dispatch() {
          requireCheck(current() && page && !expired());
          sent = true;
        } });
        if (status === 409) {
          if (row) conflictExpiry = Date.parse(row.expires_at);
          return { status: 'conflict' };
        }
        if (status === 404) return { status: 'unavailable' };
        const receipt = metadata(result);
        requireCheck(row ? receipt.draft_id === row.draft_id && receipt.expires_at === row.expires_at &&
          receipt.edit_revision === row.edit_revision + 1 : receipt.edit_revision === 1);
        return { status: 'saved', receipt };
      } catch {
        if (sent && current()) return { status: 'unknown' };
        throw failure();
      } finally { clear(); }
    }

    return Object.freeze({
      current: () => current() && !expired(),
      async verifyHost() {
        let timer;
        try {
          requireCheck(current());
          await Promise.race([deployment(state), new Promise((_, reject) => {
            timer = setTimeout(() => reject(failure()), 5000);
          })]);
          return current();
        } catch { return false; }
        finally { clearTimeout(timer); }
      },
      list: (more = false) => exclusive(async () => {
        requireCheck(!expired());
        conflictExpiry = Infinity;
        const after = more && page?.next_after;
        requireCheck(!more || uuid(after));
        clear();
        page = checkedPage(await readAction('list', { limit: pageSize, ...(after && { after }) }), after);
        return page;
      }),
      open: row => exclusive(async () => {
        requireCheck(page?.drafts.includes(row) && !target && !prepared && !expired());
        const data = await readAction('open', { draft_id: row.draft_id });
        requireCheck(matches(metadata(data, true), row));
        target = row;
        return data.custom_instructions;
      }),
      editable,
      begin: () => exclusive(async () => {
        requireCheck(page && !prepared && !expired() && (!target || target.edit_revision < 2147483647));
        await availability();
        prepared = true;
      }),
      save: text => exclusive(() => write(text))
    });
  }
  return Object.freeze({ open, check, saved, offered, valid: text => !!measure(text) });
})();

class ApiClient {
  constructor() {
    // In a frame, read the token from the top window's bridge on every use
    // instead of caching it, so a refresh done by the top window is picked up.
    // Writes are ignored: the frame never sets the top window's token.
    this.framed = isFramedWindow();
    if (this.framed) {
      Object.defineProperty(this, 'token', {
        configurable: true,
        enumerable: true,
        get: () => authTokenStore()?.get() || null,
        set: () => {}
      });
    }
    // Get configuration from config.js (must be loaded before this script)
    this.config = window.LanaConfig || {};

    // Initialize baseUrl - will be updated if running in Electron
    // For Electron: empty string means auto-discovery (server URL comes from electron-storage)
    // For browser: empty string means use current origin
    // Desktop sign-in owns discovery. Until it confirms the saved firm,
    // neither a cached address nor a pending refresh can be trusted.
    const desktopLogin = window.isElectron && window.location?.pathname?.endsWith('/login.html');
    this.baseUrl = desktopLogin ? '' : this.config.API_BASE_URL || '';
    this._ready = false;
    this._streamingActive = false; // Guard: prevents page navigation during SSE streaming

    // Override baseUrl with the user's saved server from localStorage. This
    // also runs in iframes, which lack the preload bridge but share
    // localStorage with the parent. Without this override an iframe's
    // api.js stays on the config default (e.g. http://localhost:8080) while
    // the parent uses the real backend, and every iframe request 401s with
    // a token signed by a different server.
    try {
      const savedServer = !desktopLogin && localStorage.getItem('lana_saved_server');
      if (savedServer) {
        const serverInfo = JSON.parse(savedServer);
        if (serverInfo && serverInfo.url) {
          this.baseUrl = serverInfo.url;
          console.log('[LanaAPI] Pre-loaded server URL from localStorage:', this.baseUrl);
        }
      }
    } catch (err) {
      console.error('[LanaAPI] Failed to pre-load server URL from localStorage:', err);
    }

    // The API base from the main process, synchronously: the local AI
    // engine's address when it is in use (electron-api-base.js), so the first
    // request of a page never goes around an enabled engine.
    this._applyApiBase(window.electronAPI && typeof window.electronAPI.getApiBaseSync === 'function'
      ? window.electronAPI.getApiBaseSync()
      : null);
    if (window.electronAPI && window.electronAPI.engine && typeof window.electronAPI.engine.onState === 'function') {
      window.electronAPI.engine.onState((status) => this._applyApiBase(status && status.apiBase));
    }

    if (desktopLogin) {
      // login.html reads getSavedServer once and sets the direct Chef URL.
      this._ready = true;
      this._readyPromise = Promise.resolve(this.baseUrl);
    } else if (window.electronAPI) {
      // Async confirm/update from Electron storage (source of truth in the parent)
      this._readyPromise = window.electronAPI.getSavedServer().then(result => {
        if (result && result.success && result.server && result.server.url) {
          this.baseUrl = result.server.url;
          console.log('[LanaAPI] Confirmed server URL from Electron:', this.baseUrl);
          // Keep localStorage in sync so iframes (which lack electronAPI) can read it
          try {
            localStorage.setItem('lana_saved_server', JSON.stringify(result.server));
          } catch (e) { /* ignore */ }
        } else if (!this.baseUrl) {
          console.log('[LanaAPI] No server URL yet - will redirect to login on first API call');
        }
        this._ready = true;
        return this.baseUrl;
      }).catch((err) => {
        console.error('[LanaAPI] Failed to get saved server from Electron:', err);
        // baseUrl already set from localStorage check above
        this._ready = true;
        return this.baseUrl;
      });
    } else {
      // No electronAPI: either we're in a plain browser, or we're an iframe in
      // Electron (preload-exposed APIs aren't propagated to subframes by default).
      // For browsers, fall back to current origin when no other URL is set.
      const origin = window.location.origin;
      if (!this.baseUrl && (window.location.protocol !== 'file:' && window.location.protocol !== 'lana-app:') && origin && origin !== 'null') {
        this.baseUrl = origin;
      }
      this._ready = true;
      this._readyPromise = Promise.resolve(this.baseUrl);
    }

    this.demoMode = this.config.DEMO_MODE || false;
    this.debugMode = this.config.DEBUG_MODE || false;
    this.timeout = this.config.REQUEST_TIMEOUT || 30000;

    // Token refresh management
    this.refreshTimer = null;
    this.lastActivityTime = LanaTime.nowMs();
    this.isRefreshing = false;

    if (this.demoMode) {
      // In demo mode, set up fake authentication
      this.token = 'demo-token-' + LanaTime.nowMs();
      this.user = this.config.DEMO_USER || { id: 'demo', email: 'demo@lana.ai' };
      authTokenStore()?.set(this.token);
      localStorage.setItem('user', JSON.stringify(this.user));
      this.log('Demo mode enabled - using mock data');
    } else {
      // Load from the main-process token store, but invalidate demo tokens when not in demo mode
      const storedToken = authTokenStore()?.get();
      if (storedToken && storedToken.startsWith('demo-token-')) {
        // Clear demo credentials when switching to live mode. Run in a frame
        // this would clear the top window's session; the top window's own
        // ApiClient runs first and clears it, so a frame never sees a demo token.
        authTokenStore()?.clear();
        localStorage.removeItem('user');
        this.token = null;
        this.user = null;
        this.log('Cleared demo credentials - switching to live mode');
      } else {
        this.token = storedToken;
        this.user = JSON.parse(localStorage.getItem('user') || 'null');

        // Start automatic token refresh if we have a valid token. A user who
        // must enroll in MFA first gets them once enrollment is done.
        if (this.token && !desktopLogin && !LanaSessionGate.holdsSession(this.user)) {
          this.startSessionServices();
          // A user stored by an older sign in has no roles yet.
          Promise.resolve(this._readyPromise).then(() => this.ensureUserRoles());
        }
      }
    }
  }

  /**
   * Follow the API base the main process decided (engine on or off). Keeps
   * localStorage in step for iframes and modules that read it directly. The
   * login page manages its own base (it talks to the organization's server).
   */
  _applyApiBase(apiBase) {
    if (!apiBase || typeof apiBase !== 'string' || this.isInvalidUrl(apiBase)) return;
    if (window.location && String(window.location.pathname || '').endsWith('login.html')) return;
    if (this.baseUrl === apiBase) return;
    this.baseUrl = apiBase;
    try {
      const saved = JSON.parse(localStorage.getItem('lana_saved_server') || 'null');
      if (saved && typeof saved === 'object') {
        saved.url = apiBase;
        localStorage.setItem('lana_saved_server', JSON.stringify(saved));
      }
    } catch (_error) { /* storage is best effort */ }
  }

  log(...args) {
    if (this.debugMode) {
      console.log('[LanaAPI]', ...args);
    }
  }

  /**
   * A request body for a debug log line: values under keys that name a
   * secret (keys, tokens, passwords, client secrets) are replaced, so debug
   * mode never prints a credential someone typed into a form.
   */
  /**
   * Whether a request that never reached the server should be tried again because the local
   * engine is restarting: a read (GET or HEAD), to this computer's own engine (loopback), that
   * failed as a network error, fewer than LOCAL_ENGINE_RETRIES times so far.
   */
  static retriesLocalEngineRestart(method, url, error, attempt) {
    if (!error || error.name !== 'TypeError') return false;
    if (method !== 'GET' && method !== 'HEAD') return false;
    if (!(attempt < ApiClient.LOCAL_ENGINE_RETRIES)) return false;
    try {
      const host = new URL(url).hostname;
      return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
    } catch (_error) {
      return false;
    }
  }

  static redactForLog(value, depth = 0) {
    // Client share links carry their key after "#k=" (a format LANA makes).
    if (typeof value === 'string') return value.indexOf('#k=') === -1 ? value : value.replace(/#k=[^\s"']*/g, '#k=[removed]');
    if (value === null || typeof value !== 'object') return value;
    if (typeof FormData !== 'undefined' && value instanceof FormData) return '[form data]';
    if (depth > 6) return '[nested]';
    if (Array.isArray(value)) return value.map((item) => ApiClient.redactForLog(item, depth + 1));
    const out = {};
    Object.keys(value).forEach((key) => {
      const lower = key.toLowerCase();
      const secret = ApiClient.SECRET_KEY_HINTS.some((hint) => lower.indexOf(hint) !== -1);
      out[key] = secret ? '[redacted]' : ApiClient.redactForLog(value[key], depth + 1);
    });
    return out;
  }

  /**
   * Check if a URL is invalid for API calls (file:// protocol or null)
   * Handles edge cases on Windows Electron where origin might be:
   * - "file://" (2 slashes)
   * - "file:///" (3 slashes)
   * - "null" (string)
   * - null/undefined
   * @param {string} url - URL to check
   * @returns {boolean} true if URL is invalid for API calls
   */
  isInvalidUrl(url) {
    if (!url || url === 'null' || url === 'undefined') {
      return true;
    }
    if (url.startsWith('file:') || url.startsWith('lana-app:')) {
      return true;
    }
    return false;
  }

  /**
   * Parse JWT token to extract payload (including expiration time)
   * @param {string} token - JWT token
   * @param {boolean} [quiet] - Suppress diagnostics on private reads
   * @returns {Object|null} Decoded payload or null if invalid
   */
  parseJWT(token, quiet = false) {
    if (!token) return null;
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const payload = JSON.parse(atob(parts[1]));
      return payload;
    } catch (error) {
      if (!quiet) this.log('Failed to parse JWT:', error);
      return null;
    }
  }

  /**
   * Get token expiration time in milliseconds
   * @returns {number|null} Expiration timestamp or null if no token/invalid
   */
  getTokenExpiration() {
    if (!this.token) return null;
    const payload = this.parseJWT(this.token);
    if (!payload || !payload.exp) return null;
    return payload.exp * 1000; // Convert to milliseconds
  }

  /**
   * Check if token is near expiration (within threshold)
   * @param {number} thresholdMs - Time before expiration to consider "near" (default: 1 hour)
   * @returns {boolean} True if token expires soon
   */
  isTokenNearExpiration(thresholdMs = LanaTime.MS_PER_HOUR) {
    const expiration = this.getTokenExpiration();
    if (!expiration) return false;
    const now = LanaTime.nowMs();
    return (expiration - now) < thresholdMs;
  }

  /**
   * Check if token is expired
   * @returns {boolean} True if token is expired
   */
  isTokenExpired() {
    const expiration = this.getTokenExpiration();
    if (!expiration) return false;
    return LanaTime.nowMs() >= expiration;
  }

  /**
   * Start automatic token refresh mechanism
   * Refreshes token periodically before it expires
   */
  startTokenRefresh() {
    if (this.framed) return;
    // Clear any existing timer
    this.stopTokenRefresh();

    // Calculate when to refresh (refresh 1 hour before expiration)
    const expiration = this.getTokenExpiration();
    if (!expiration) {
      this.log('Cannot start token refresh: no expiration in token');
      return;
    }

    const now = LanaTime.nowMs();
    const timeUntilExpiration = expiration - now;
    const refreshThreshold = LanaTime.MS_PER_HOUR; // 1 hour

    // If token expires in less than 1 hour, refresh immediately
    if (timeUntilExpiration < refreshThreshold) {
      this.log('Token expires soon, refreshing immediately');
      this.performTokenRefresh();
      return;
    }

    // Schedule refresh 1 hour before expiration
    const timeUntilRefresh = timeUntilExpiration - refreshThreshold;
    this.log(`Token refresh scheduled in ${Math.round(timeUntilRefresh / 1000 / 60)} minutes`);

    this.refreshTimer = setTimeout(() => {
      this.performTokenRefresh();
    }, timeUntilRefresh);
  }

  /**
   * Stop automatic token refresh
   */
  stopTokenRefresh() {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  /**
   * Perform token refresh and reschedule next refresh
   */
  async performTokenRefresh() {
    if (this.framed) return;
    if (this.isRefreshing) {
      this.log('Token refresh already in progress');
      return;
    }

    if (this.demoMode) {
      this.log('Demo mode - skipping token refresh');
      return;
    }

    this.isRefreshing = true;

    try {
      this.log('Refreshing token...');
      const result = await this.refreshToken();

      if (result && result.token) {
        this.log('Token refreshed successfully');
        // Restart the refresh timer with the new token
        this.startTokenRefresh();
      } else {
        this.log('Token refresh returned no token');
      }
    } catch (error) {
      console.warn('[LanaAPI] Token refresh failed (will retry on next user action):', error.message);
      // Don't redirect to login here — let the next user-initiated API request
      // handle the 401 naturally. Redirecting during background token refresh
      // can abort in-flight SSE streaming and other active requests.
    } finally {
      this.isRefreshing = false;
    }
  }

  /**
   * Setup activity listener to refresh token on user activity
   * Refreshes token if user is active and token is near expiration
   */
  setupActivityListener() {
    if (this.framed) return;
    const activityEvents = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    const refreshThreshold = LanaTime.MS_PER_HOUR; // 1 hour
    const activityCheckInterval = 5 * LanaTime.MS_PER_MINUTE; // Check every 5 minutes

    const handleActivity = () => {
      this.lastActivityTime = LanaTime.nowMs();
    };

    // Add event listeners for user activity
    activityEvents.forEach(event => {
      document.addEventListener(event, handleActivity, { passive: true });
    });

    // Periodically check if we should refresh based on activity
    this.activityCheckInterval = setInterval(() => {
      const timeSinceActivity = apiMillisecondsSince(this.lastActivityTime);
      const wasRecentlyActive = timeSinceActivity < 5 * apiMsPerMinute();

      // If user was recently active and token is near expiration, refresh it
      if (wasRecentlyActive && this.isTokenNearExpiration(refreshThreshold)) {
        this.log('User is active and token near expiration, refreshing...');
        this.performTokenRefresh();
      }
    }, activityCheckInterval);
  }

  /**
   * Cleanup activity listener
   */
  cleanupActivityListener() {
    if (this.activityCheckInterval) {
      clearInterval(this.activityCheckInterval);
      this.activityCheckInterval = null;
    }
  }

  /**
   * @param {{ reason?: 'idle_timeout' }} [options] - idle_timeout: the server
   *   ended the session for inactivity (401 SESSION_IDLE_TIMEOUT)
   */
  showSessionExpiredModal(options = {}) {
    // A 401 inside an iframe must not tear down the parent's session.
    // The parent owns auth state; iframes share localStorage but are guests.
    // Without this guard, iframe-side polling 401s would clear the parent's
    // token and redirect the whole window to login.
    if (typeof window !== 'undefined' && window.top && window !== window.top) {
      console.warn('[LanaAPI] 401 inside iframe — not clearing parent session');
      return;
    }

    // If SSE streaming is active, defer the redirect to avoid aborting the stream.
    // The stream's own error handling will detect the expired token on next request.
    if (this._streamingActive) {
      console.warn('[LanaAPI] Session expired but streaming is active — deferring redirect');
      this._pendingSessionExpired = true;
      return;
    }

    // Check if DOM is ready
    if (!document.body) {
      console.warn('[LanaAPI] DOM not ready, redirecting immediately');
      window.location.href = getLoginPath();
      return;
    }

    // Prevent multiple modals
    if (document.getElementById('sessionExpiredModal')) return;

    // Clear local storage
    authTokenStore()?.clear();
    localStorage.removeItem('user');
    this.token = null;
    this.user = null;

    // Show the notice in a lex-modal. Pages without lex-modal.js (a few
    // standalone legacy pages) skip the notice and redirect straight away
    // rather than drawing a hand-built overlay.
    const LexModal = window.Lex && window.Lex.Modal;
    if (!LexModal || typeof LexModal.open !== 'function'
        || (window.customElements && !window.customElements.get('lex-modal'))) {
      window.location.href = getLoginPath();
      return;
    }

    const idle = options && options.reason === 'idle_timeout';
    const modal = LexModal.open({
      heading: idle ? 'Signed out' : 'Session Expired',
      size: 'sm',
      closeOnOverlay: false,
      content: `
        <div class="text-center">
          <div class="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg class="w-8 h-8 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
            </svg>
          </div>
          <p class="text-gray-600 mb-4">${idle ? 'You were signed out after a period of inactivity. Taking you to sign in...' : 'Your session has expired. Redirecting to login...'}</p>
          <div class="text-3xl font-bold text-indigo-600" id="sessionCountdown">3</div>
        </div>
      `
    });
    modal.id = 'sessionExpiredModal';
    // The redirect happens regardless; there is nothing to dismiss to.
    modal.hideClose = true;

    // Countdown and redirect
    let countdown = 3;
    const countdownEl = document.getElementById('sessionCountdown');

    const interval = setInterval(() => {
      countdown--;
      if (countdownEl) countdownEl.textContent = countdown;

      if (countdown <= 0) {
        clearInterval(interval);
        window.location.href = getLoginPath();
      }
    }, 1000);
  }

  getHeaders() {
    const headers = {
      'Content-Type': 'application/json',
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    return headers;
  }

  // A settings panel can check continuity without receiving a credential.
  // A refresh invalidates the check even if the same person is still signed in.
  captureSettingsSession() {
    const { baseUrl, user } = this;
    let token;
    try { token = this.token; } catch { return null; }
    if (typeof token !== 'string') return null;
    // Expiry can only disqualify a display. The host authorizes every read.
    const exp = this.parseJWT(token.replaceAll('-', '+').replaceAll('_', '/'), true)?.exp;
    if (!Number.isSafeInteger(exp) || !Number.isSafeInteger(exp * 1000)) return null;
    const id = user?.id;
    const org = user?.organization_id || user?.organizationId;
    const current = () => {
      const viewer = this.user;
      try {
        const store = authTokenStore();
        if (this.token !== token || (store && store.get() !== token)) return false;
      } catch { return false; }
      return window.api === this && !this.signingOut && !this.demoMode && !this.isInvalidUrl(baseUrl) &&
        this.baseUrl === baseUrl && apiNowMs() < exp * 1000 && !!id && viewer?.id === id && !!org &&
        (viewer.organization_id || viewer.organizationId) === org &&
        (!viewer.organizationId || viewer.organizationId === org) &&
        !LanaSessionGate.holdsSession(viewer) && !viewer.mustChangePassword;
    };
    return current() ? current : null;
  }

  getResearchAuthoring(signal) {
    return ResearchPreview.open(this, signal);
  }

  privateResearchDrafts(proof, signal) {
    return ResearchPreview.saved(this, proof, signal);
  }

  checkResearchInstructions(proof, text, signal) {
    return ResearchPreview.check(this, proof, text, signal);
  }

  async request(method, endpoint, data = null, options = {}) {
    const conditionalSettings = options.conditionalSettings === true;
    const privateRead = Object.hasOwn(options, 'privateRead');
    if (privateRead && (!conditionalSettings || method !== 'GET' || typeof options.privateRead !== 'function')) {
      throw new ApiError('Settings unavailable', 0, null);
    }
    if (conditionalSettings && (this.demoMode || this.isInvalidUrl(this.baseUrl))) {
      throw new ApiError('Settings unavailable', 0, null);
    }
    // Demo mode: return mock data instead of making real requests
    if (this.demoMode) {
      return this.getMockResponse(method, endpoint, data);
    }

    // Ensure we have a valid baseUrl
    let baseUrl = this.baseUrl;

    // If running in Electron and baseUrl is invalid, try to get saved server
    if (window.electronAPI && this.isInvalidUrl(baseUrl)) {
      try {
        const result = await window.electronAPI.getSavedServer();
        if (result && result.success && result.server && result.server.url) {
          baseUrl = result.server.url;
          this.baseUrl = baseUrl; // Cache it for future requests
          console.log('[LanaAPI] Got server URL from Electron:', baseUrl);
        } else {
          // Try localStorage as fallback
          const savedServer = localStorage.getItem('lana_saved_server');
          if (savedServer) {
            const serverInfo = JSON.parse(savedServer);
            if (serverInfo.url) {
              baseUrl = serverInfo.url;
              this.baseUrl = baseUrl;
              console.log('[LanaAPI] Got server URL from localStorage:', baseUrl);
            }
          }
        }
      } catch (error) {
        console.error('[LanaAPI] Failed to get saved server:', error);
      }
    }

    // Fallback for browser if baseUrl is still invalid
    if (this.isInvalidUrl(baseUrl)) {
      // In Electron with file:// protocol, this won't help, but in browser it will
      if (!window.electronAPI) {
        const origin = window.location.origin;
        if (origin && origin !== 'null' && !origin.startsWith('file:') && !origin.startsWith('lana-app:')) {
          baseUrl = origin;
        }
      }

      // If still no valid URL, throw error instead of redirecting.
      // Redirecting from within request() can abort in-flight SSE streams
      // and other concurrent requests. Let the caller handle the navigation.
      if (this.isInvalidUrl(baseUrl)) {
        console.error('[LanaAPI] No server URL available for request:', endpoint);
        throw new ApiError('No server connection available', 0, null);
      }
    }

    const url = `${baseUrl}${endpoint}`;
    const optionHeaders = options.headers instanceof Headers
      ? Object.fromEntries(options.headers.entries())
      : (options.headers || {});
    const config = {
      method,
      ...options,
      headers: {
        ...this.getHeaders(),
        ...optionHeaders
      }
    };
    if (method === 'GET') {
      config.cache = options.cache || 'no-store';
    }
    // Conditional settings bind a response to this request and server. Keep
    // the revision out of logs and require a fresh action after a failure.
    if (conditionalSettings) {
      delete config.conditionalSettings;
      if (privateRead) {
        delete config.privateRead;
        config.credentials = 'omit';
      }
      config.cache = 'no-store';
      config.redirect = 'error';
    }

    // Handle different data types
    if (data && method !== 'GET') {
      if (data instanceof FormData) {
        // FormData: let browser set Content-Type with boundary
        config.body = data;
        // Remove Content-Type header - browser will set it with multipart boundary
        delete config.headers['Content-Type'];
      } else {
        // JSON data
        config.body = JSON.stringify(data);
      }
    }

    if (!privateRead) this.log(`${method} ${endpoint}`, ApiClient.redactForLog(data));

    const callerSignal = options.signal;
    let timeoutId;
    let abortFromCaller;
    try {
      const controller = new AbortController();
      // A caller may extend the limit for a request that legitimately runs
      // long (a PDF conversion waits on layout analysis and OCR, about half a
      // minute per five scanned pages); options.signal can only shorten it.
      const requestTimeout = Number(options.timeout) > 0 ? Number(options.timeout) : this.timeout;
      timeoutId = setTimeout(() => controller.abort(), requestTimeout);
      // Honor a caller-supplied AbortSignal (e.g. a per-request timeout) in
      // addition to the internal request timeout: abort the fetch if either
      // fires. Without this, a caller's signal passed via options would be
      // silently overwritten by config.signal below.
      if (callerSignal) {
        if (callerSignal.aborted) controller.abort();
        else {
          abortFromCaller = () => controller.abort();
          callerSignal.addEventListener('abort', abortFromCaller, { once: true });
        }
      }
      config.signal = controller.signal;

      // One private read only. Its endpoint rejects query parameters.
      if (privateRead && (config.signal.aborted || !options.privateRead())) throw new ApiError('Settings unavailable', 0, null);
      let response = await fetch(url, config);
      if (!privateRead && method === 'GET' && response.status === 304) {
        const separator = url.indexOf('?') === -1 ? '?' : '&';
        response = await fetch(url + separator + '_cache_bust=' + encodeURIComponent(String(apiNowMs())), {
          ...config,
          cache: 'reload'
        });
      }
      if (!privateRead) clearTimeout(timeoutId);

      // Read response as text first, then parse as JSON
      // This avoids "body stream already read" errors
      const text = await response.text();
      // A late 401 must not end a replacement session.
      if (privateRead && (config.signal.aborted || !options.privateRead())) throw new ApiError('Settings unavailable', 0, null);
      let result;
      if (text) {
        try {
          result = JSON.parse(text);
        } catch (jsonError) {
          // If JSON parsing fails, we already have the text for error message
          if (conditionalSettings) throw new ApiError('Invalid settings response', response.status, null);
          console.error('[LanaAPI] Failed to parse JSON response:', text);
          throw new ApiError(
            `Server returned invalid response: ${text.substring(0, 100)}`,
            response.status,
            null
          );
        }
      } else {
        result = {};
      }

      if (!response.ok) {
        // Local AI engine refusals (426 version, 503 server not connected):
        // show the state; never retried here.
        if (!privateRead && typeof window !== 'undefined' && window.LanaEngineStatus && typeof window.LanaEngineStatus.reportProblem === 'function') {
          window.LanaEngineStatus.reportProblem(response.status, result);
        }
        // Check for authentication/session errors - redirect to login
        const errorCode = result.error?.code;
        // Support both error formats: {error: {message: ...}} and {detail: ...}
        const errorMessage = extractApiErrorMessage(result, '');

        // Don't show session expired modal for login-related requests or on the login page
        const isLoginRequest = endpoint.includes('/auth/login') || endpoint.includes('/auth/register');
        const isOnLoginPage = window.location.pathname.includes('login.html');

        // A 401 INVALID_CODE answers a wrong MFA code; the session is fine.
        const wrongCode = LanaSessionGate.isWrongCodeAnswer(result);
        if (!isLoginRequest && !isOnLoginPage && !wrongCode && (
            response.status === 401 ||
            errorCode === 'AUTHENTICATION_ERROR' ||
            errorCode === 'TOKEN_EXPIRED' ||
            errorMessage.toLowerCase().includes('session expired') ||
            errorMessage.toLowerCase().includes('token expired') ||
            errorMessage.toLowerCase().includes('not authenticated'))) {

          // Show session expired modal and redirect. Signed out for being idle
          // (401 SESSION_IDLE_TIMEOUT) says so, here and on the sign-in page.
          const idle = LanaSessionGate.refusalKind(result) === 'idle_timeout';
          if (idle) LanaSessionGate.rememberSignOutNote(window.sessionStorage, 'idle_timeout');
          this.showSessionExpiredModal(idle ? { reason: 'idle_timeout' } : undefined);
          throw new ApiError(result.error?.message || result.detail || 'Session expired', response.status, result);
        }

        // Rate limiting: a 429 means the request was rejected before it ran, so
        // replaying it is safe for any method. Workspace open fans out ten
        // parallel calls and the sidebar polls alongside it, which is enough to
        // trip the limiter; without this the burst surfaced as a hard failure.
        // Honour the server's own delay hint and jitter it so the throttled
        // calls do not all wake at the same instant and trip it again.
        const retryPolicy = (typeof RequestRetry !== 'undefined') ? RequestRetry : null;
        if (!conditionalSettings && retryPolicy && response.status === 429) {
          const attempt = (options.__rateLimitAttempt || 0) + 1;
          const rateLimitError = new ApiError(
            extractApiErrorMessage(result, 'Too many requests'),
            response.status,
            result
          );

          if (retryPolicy.shouldRetry(rateLimitError, attempt - 1)) {
            const waitMs = retryPolicy.jitter(retryPolicy.parseRetryDelayMs(response.headers, result));
            console.warn(
              `[LanaAPI] Rate limited on ${endpoint} — retry ${attempt}/${retryPolicy.MAX_ATTEMPTS} in ${waitMs}ms`
            );
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            return this.request(method, endpoint, data, {
              ...options,
              __rateLimitAttempt: attempt
            });
          }

          console.error(`[LanaAPI] Rate limited on ${endpoint} — giving up after ${attempt - 1} retries`);
          throw rateLimitError;
        }

        // Extract error message with comprehensive fallback chain
        const finalErrorMessage = extractApiErrorMessage(result, 'Request failed');

        // Log the error details for debugging, unless the caller expects this status
        // (options.quietStatuses, e.g. [404] for an endpoint older servers do not have).
        if (!conditionalSettings && !(Array.isArray(options.quietStatuses) && options.quietStatuses.includes(response.status))) {
          console.error('[LanaAPI] Request failed:', {
            endpoint,
            status: response.status,
            errorCode,
            errorMessage: finalErrorMessage,
            fullResponse: result
          });
        }

        // Support both error formats: {error: {message: ...}} and {detail: ...}
        throw new ApiError(finalErrorMessage, response.status, result);
      }

      if (conditionalSettings) {
        if (response.status !== 200) throw new ApiError('Unconfirmed settings', response.status, null);
        return { data: result, etag: response.headers.get('ETag') };
      }
      this.log(`Response:`, ApiClient.redactForLog(result));
      return result;
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new ApiError('Request timeout', 408, null);
      }
      if (privateRead) throw new ApiError('Settings unavailable', error instanceof ApiError ? error.status : 0, null);
      if (error instanceof ApiError) throw error;

      // The local engine on this computer restarts for a few seconds when this computer's AI
      // servers change (Pip, the redactor, Docling). A read that could not reach it at all is
      // tried again for about 10 seconds before it is reported. Writes are not repeated: one cut
      // off mid-flight may already have happened.
      const engineAttempt = options.__engineRetry || 0;
      if (!conditionalSettings && ApiClient.retriesLocalEngineRestart(method, url, error, engineAttempt)) {
        await new Promise((resolve) => setTimeout(resolve, ApiClient.LOCAL_ENGINE_RETRY_MS * (engineAttempt + 1)));
        return this.request(method, endpoint, data, { ...options, __engineRetry: engineAttempt + 1 });
      }

      // For non-ApiError exceptions, provide more context
      if (conditionalSettings) throw new ApiError('Settings unavailable', 0, null);
      console.error('[LanaAPI] Unexpected error:', error);
      throw new ApiError(error.message || 'Network error occurred', 0, null);
    } finally {
      // Private reads keep the deadline through body handling. All paths
      // release the caller listener, including rejected fetches.
      clearTimeout(timeoutId);
      if (abortFromCaller) callerSignal.removeEventListener('abort', abortFromCaller);
    }
  }

  // ============================================================
  // DEMO MODE: Mock Response Handler
  // ============================================================
  async getMockResponse(method, endpoint, data) {
    const mockLoader = window.MockData || {};
    const mock = typeof mockLoader.load === 'function'
      ? await mockLoader.load()
      : mockLoader;
    const queryParams = new URLSearchParams(endpoint.split('?')[1] || '');
    const users = Array.isArray(mock.users) ? mock.users : [];
    const matters = Array.isArray(mock.matters) ? mock.matters : [];
    const documents = Array.isArray(mock.documents) ? mock.documents : [];
    const folders = Array.isArray(mock.folders) ? mock.folders : [];
    const approvals = Array.isArray(mock.approvals) ? mock.approvals : [];
    const actionQueue = Array.isArray(mock.actionQueue) ? mock.actionQueue : [];
    const agenticTasks = Array.isArray(mock.agenticTasks) ? mock.agenticTasks : [];
    const page = Number(queryParams.get('page') || 1);
    const pageSize = Number(queryParams.get('page_size') || queryParams.get('limit') || 100);
    const offset = Number(queryParams.get('offset') || 0);
    const currentUser = this.user || this.config.DEMO_USER || users[0] || {};

    const paginate = (items) => {
      const collection = Array.isArray(items) ? items : [];
      const startIndex = offset || Math.max(0, (page - 1) * pageSize);
      const pagedItems = collection.slice(startIndex, startIndex + pageSize);
      return {
        items: pagedItems,
        pagination: {
          page,
          page_size: pageSize,
          total: collection.length,
          total_pages: Math.max(1, Math.ceil(collection.length / pageSize))
        }
      };
    };

    const findMatter = (matterId) => matters.find(m => m.id === matterId || m.matter_id === matterId || m.matter_number === matterId);
    const findDocument = (documentId) => documents.find(doc => doc.id === documentId);

    // Simulate network delay
    await (mockLoader.delay ? mockLoader.delay(300) : new Promise(r => setTimeout(r, 300)));

    this.log(`[DEMO] ${method} ${endpoint}`, ApiClient.redactForLog(data));

    // Parse endpoint to determine response
    const path = endpoint.split('?')[0];
    const taskSuggestionMatch = path.match(/^\/api\/v1\/matters\/([^/]+)\/tasks\/suggestions$/);

    if (taskSuggestionMatch && method === 'POST') {
      const description = String((data && data.description) || '').trim();
      const title = description.length > 90 ? description.slice(0, 87).trim() + '...' : (description || 'New workspace task');
      return {
        success: true,
        matter_id: taskSuggestionMatch[1],
        suggestions: {
          title,
          subtasks: [
            { title: 'Confirm required facts and proofs', description: 'Review the workspace context and identify anything missing.' },
            { title: 'Prepare next action draft', description: 'Draft the first document, filing, or follow-up needed for this task.' }
          ],
          source: 'demo'
        }
      };
    }

    // -------------------- AUTH --------------------
    if (path === '/api/v1/auth/login' && method === 'POST') {
      return {
        token: this.token,
        user: this.user,
        message: 'Login successful (demo mode)'
      };
    }

    if (path === '/api/v1/auth/logout' && method === 'POST') {
      return { success: true };
    }

    if (path === '/api/v1/auth/me') {
      return { user: this.user };
    }

    if (path === '/api/v1/auth/refresh') {
      return { token: this.token };
    }

    if (path.includes('/api/v1/auth/request-password-reset')) {
      return { success: true, message: 'Password reset email sent (demo mode)' };
    }

    if (path.includes('/api/v1/auth/reset-password')) {
      return { success: true, message: 'Password reset successful (demo mode)' };
    }

    if (path.includes('/api/v1/auth/activate')) {
      return { success: true, message: 'Account activated (demo mode)' };
    }

    // -------------------- USERS --------------------
    if (path === '/api/v1/users' && method === 'GET') {
      return { users, total: users.length };
    }

    if (path === '/api/v1/admin/users' && method === 'GET') {
      return { users, total: users.length };
    }

    if (path.match(/\/api\/v1\/admin\/users\/[^/]+$/) && method === 'GET') {
      const userId = path.split('/').pop();
      const user = users.find(u => u.id === userId) || users[0] || {};
      return { user };
    }

    if (path === '/api/v1/admin/users' && method === 'POST') {
      const newUser = { id: mockLoader.generateId?.('u') || 'u-new', ...data, created_at: LanaTime.nowIso() };
      return { user: newUser, message: 'User created (demo mode)' };
    }

    if (path.match(/\/api\/v1\/admin\/users\/[^/]+$/) && method === 'PUT') {
      const userId = path.split('/').pop();
      const user = users.find(u => u.id === userId) || users[0] || {};
      return { user: { ...user, ...data }, message: 'User updated (demo mode)' };
    }

    if (path.match(/\/api\/v1\/admin\/users\/[^/]+$/) && method === 'DELETE') {
      return { success: true, message: 'User deleted (demo mode)' };
    }

    if (path.includes('/check-email')) {
      return { available: true };
    }

    if (path.includes('/check-username')) {
      return { available: true };
    }

    if (path.includes('/roles') && path.includes('/admin/users/')) {
      const userId = path.split('/')[4];
      const user = users.find(u => u.id === userId);
      if (method === 'GET') {
        return { roles: user?.roles?.map(r => mock.roles?.find(role => role.name === r)) || [] };
      }
      return { success: true, message: 'Role updated (demo mode)' };
    }

    if (path.includes('/sessions') && path.includes('/admin/users/')) {
      if (method === 'GET') {
        return { sessions: mock.sessions?.slice(0, 2) || [] };
      }
      return { success: true, message: 'Sessions revoked (demo mode)' };
    }

    if (path.includes('/activate') || path.includes('/deactivate') ||
        path.includes('/reset-password') || path.includes('/regenerate') ||
        path.includes('/temporary-password')) {
      return { success: true, message: 'Action completed (demo mode)' };
    }

    // -------------------- ROLES --------------------
    if (path === '/api/v1/rbac/roles' && method === 'GET') {
      return { roles: mock.roles || [] };
    }

    if (path.match(/\/api\/v1\/rbac\/roles\/[^/]+$/) && method === 'GET') {
      const roleId = path.split('/').pop();
      const role = mock.roles?.find(r => r.id === roleId) || mock.roles?.[0] || {};
      return { role };
    }

    if (path === '/api/v1/rbac/roles' && method === 'POST') {
      const newRole = { id: mock.generateId?.('r') || 'r-new', ...data, created_at: LanaTime.nowIso() };
      return { role: newRole, message: 'Role created (demo mode)' };
    }

    if (path.match(/\/api\/v1\/rbac\/roles\/[^/]+$/) && (method === 'PUT' || method === 'DELETE')) {
      return { success: true, message: `Role ${method === 'DELETE' ? 'deleted' : 'updated'} (demo mode)` };
    }

    if (path.includes('/permissions')) {
      if (path.includes('/inherited')) {
        // Return direct and inherited permissions for role details view
        const roleId = path.split('/')[4]; // Extract role ID from path
        const role = mock.roles?.find(r => r.id === roleId) || mock.roles?.[0];
        const directPerms = role?.permissions || [];
        // Simulate some inherited permissions (subset of all permissions not in direct)
        const allPermNames = mock.permissions?.map(p => p.name) || [];
        const inheritedPerms = allPermNames.filter(p => !directPerms.includes(p)).slice(0, 3);
        return { direct_permissions: directPerms, inherited_permissions: inheritedPerms };
      }
      return { permissions: mock.permissions || [] };
    }

    // -------------------- MATTERS --------------------
    if (path === '/api/v1/matters' && method === 'GET') {
      let filteredMatters = matters.slice();
      const search = (queryParams.get('q') || queryParams.get('search') || '').toLowerCase();
      const status = (queryParams.get('status') || '').toLowerCase();
      if (search) {
        filteredMatters = filteredMatters.filter(m =>
          (m.name || '').toLowerCase().includes(search) ||
          (m.description || '').toLowerCase().includes(search) ||
          (m.client_name || '').toLowerCase().includes(search)
        );
      }
      if (status) {
        filteredMatters = filteredMatters.filter(m => (m.status || '').toLowerCase() === status);
      }
      const result = paginate(filteredMatters);
      return { matters: result.items, total: filteredMatters.length, pagination: result.pagination };
    }

    if (path.match(/\/api\/v1\/matters\/[^/]+$/) && method === 'GET') {
      const matterId = path.split('/').pop();
      const matter = findMatter(matterId) || matters[0] || {};
      return { matter };
    }

    if (path === '/api/v1/matters' && method === 'POST') {
      const newMatter = {
        id: mockLoader.generateId?.('m') || 'm-new',
        ...data,
        created_at: LanaTime.nowIso(),
        document_count: 0,
        status: 'active'
      };
      return { matter: newMatter, message: 'Matter created (demo mode)' };
    }

    if (path.match(/\/api\/v1\/matters\/[^/]+$/) && (method === 'PUT' || method === 'DELETE')) {
      return { success: true, message: `Matter ${method === 'DELETE' ? 'deleted' : 'updated'} (demo mode)` };
    }

    if (path.includes('/matters/') && path.includes('/permissions')) {
      return { permissions: ['read', 'write', 'delete', 'share'] };
    }

    if (path.includes('/share')) {
      return { success: true, message: 'Share updated (demo mode)' };
    }

    // -------------------- ORGANIZATIONS --------------------
    if (path === '/api/v1/admin/organizations' && method === 'GET') {
      return { organizations: mock.organizations || [], total: (mock.organizations || []).length };
    }

    if (path.match(/\/api\/v1\/organizations\/[^/]+$/) && method === 'GET') {
      const orgId = path.split('/').pop();
      const organization = mock.organizations?.find(o => o.id === orgId) || mock.organizations?.[0] || this.config.DEMO_ORGANIZATION;
      return { organization };
    }

    if (path.includes('/organizations/') && path.includes('/stats')) {
      const org = mock.organizations?.[0] || {};
      return {
        user_count: org.user_count || 10,
        matter_count: org.matter_count || 47,
        storage_used: org.storage_used || 52428800000,
        storage_limit: org.storage_limit || 107374182400
      };
    }

    // -------------------- TASK PLANS --------------------
    if (path === '/api/v1/task-plans' && method === 'GET') {
      const plans = mock.taskPlans || [
        {
          id: 'tp-demo-1',
          title: 'Client Intake Checklist',
          description: 'Draft shell for onboarding a new client and creating native tasks at publish time.',
          status: 'draft',
          source_type: 'manual',
          created_at: LanaTime.nowIso(),
          updated_at: LanaTime.nowIso(),
          items: [
            { title: 'Confirm client identity and contact details' },
            { title: 'Open matter workspace' },
            { title: 'Prepare engagement letter' }
          ]
        }
      ];
      return { task_plans: plans, total: plans.length };
    }

    if (path.match(/\/api\/v1\/task-plans\/[^/]+$/) && method === 'GET') {
      const planId = path.split('/').pop();
      const plans = mock.taskPlans || [];
      const plan = plans.find(p => p.id === planId) || {
        id: planId,
        title: 'Task Plan',
        description: 'Demo task plan detail.',
        status: 'draft',
        created_at: LanaTime.nowIso(),
        updated_at: LanaTime.nowIso(),
        items: []
      };
      return { task_plan: plan };
    }

    if (path === '/api/v1/task-plans' && method === 'POST') {
      const newPlan = {
        id: mock.generateId?.('tp') || 'tp-new',
        ...data,
        status: 'draft',
        created_at: LanaTime.nowIso(),
        updated_at: LanaTime.nowIso(),
        items: []
      };
      return { task_plan: newPlan, message: 'Task plan created (demo mode)' };
    }

    if (path.match(/\/api\/v1\/task-plans\/[^/]+$/) && method === 'PATCH') {
      const planId = path.split('/').pop();
      return {
        task_plan: {
          id: planId,
          title: data?.title || 'Updated Task Plan',
          description: data?.description || 'Updated demo task plan.',
          status: data?.status || 'draft',
          source_type: data?.source_type || 'manual',
          created_at: LanaTime.nowIso(),
          updated_at: LanaTime.nowIso(),
          items: data?.items || []
        },
        message: 'Task plan updated (demo mode)'
      };
    }

    if (path === '/api/v1/task-plans/generate-draft' && method === 'POST') {
      const newPlan = {
        id: mock.generateId?.('tp') || 'tp-lana-draft',
        title: data?.title || 'Lana Draft Plan',
        description: data?.description || 'Generated demo task plan draft.',
        status: 'draft',
        source_type: 'lana_draft',
        metadata: {
          ...(data?.metadata || {}),
          draft_instructions: data?.draft_instructions || null
        },
        created_at: LanaTime.nowIso(),
        updated_at: LanaTime.nowIso(),
        items: [
          { title: 'Review draft recommendations', priority: 'medium' },
          { title: 'Confirm matter and assignee details', priority: 'medium' }
        ]
      };
      return { task_plan: newPlan, message: 'Lana draft generated (demo mode)' };
    }

    if (path.match(/\/api\/v1\/task-plans\/[^/]+\/publish$/) && method === 'POST') {
      const planId = path.split('/')[4];
      return {
        task_plan: {
          id: planId,
          title: data?.title || 'Published Task Plan',
          description: 'Published demo task plan.',
          status: 'published',
          created_at: LanaTime.nowIso(),
          updated_at: LanaTime.nowIso(),
          items: []
        },
        message: 'Task plan published (demo mode)'
      };
    }

    if (path.match(/\/api\/v1\/task-plans\/[^/]+$/) && method === 'DELETE') {
      const planId = path.split('/').pop();
      return { id: planId, deleted: true, message: 'Task plan deleted (demo mode)' };
    }

    // -------------------- AUDIT --------------------
    if (path === '/api/v1/audit/logs' && method === 'GET') {
      return { logs: mock.auditLogs || [], total: (mock.auditLogs || []).length };
    }

    if (path === '/api/v1/audit/query' && method === 'POST') {
      return { logs: mock.auditLogs || [], total: (mock.auditLogs || []).length };
    }

    if (path === '/api/v1/audit/event-types') {
      return { event_types: ['user.login', 'user.logout', 'document.upload', 'document.download', 'matter.create', 'matter.update', 'settings.update', 'role.assign'] };
    }

    if (path === '/api/v1/audit/statistics') {
      return {
        total_events: 1250,
        events_by_type: { 'user.login': 450, 'document.upload': 320, 'matter.create': 180 },
        events_by_day: { '2024-11-30': 85, '2024-11-29': 92, '2024-11-28': 78 }
      };
    }

    if (path === '/api/v1/audit/export') {
      return { download_url: '#demo-export', message: 'Export ready (demo mode)' };
    }

    // -------------------- SESSIONS --------------------
    if (path === '/api/v1/admin/sessions' && method === 'GET') {
      return { sessions: mock.sessions || [], total: (mock.sessions || []).length };
    }

    if (path.match(/\/api\/v1\/admin\/sessions\/[^/]+$/) && method === 'DELETE') {
      return { success: true, message: 'Session terminated (demo mode)' };
    }

    // -------------------- HEALTH --------------------
    if (path === '/api/v1/admin/health/storage') {
      const storage = mock.dashboardStats?.storage || {};
      const usedBytes = Math.round((storage.used_gb || 0) * 1024 * 1024 * 1024);
      const limitBytes = Math.round((storage.limit_gb || 100) * 1024 * 1024 * 1024);
      return {
        storage: {
          used_bytes: usedBytes,
          total_bytes: limitBytes,
          usage_percent: storage.percentage || Math.round((usedBytes / limitBytes) * 100)
        }
      };
    }

    if (path.includes('/health')) {
      return mock.health || { status: 'healthy', services: {} };
    }

    // -------------------- PLUGINS --------------------
    if (path === '/api/v1/plugins' || path === '/api/v1/plugins/installed') {
      return { plugins: mock.plugins?.installed || [] };
    }

    if (path === '/api/v1/plugins/marketplace') {
      return { plugins: mock.plugins?.marketplace || [] };
    }

    if (path.includes('/plugins/install')) {
      return { success: true, plugin: { id: 'p-new', ...data, status: 'running' } };
    }

    if (path.match(/\/api\/v1\/plugins\/[^/]+$/) && method === 'GET') {
      const pluginId = path.split('/').pop();
      const plugin = mock.plugins?.installed?.find(p => p.id === pluginId) || mock.plugins?.installed?.[0] || {};
      return { plugin };
    }

    if (path.includes('/plugins/') && (path.includes('/start') || path.includes('/stop') || path.includes('/restart'))) {
      return { success: true, message: 'Plugin action completed (demo mode)' };
    }

    if (path.match(/\/api\/v1\/plugins\/[^/]+$/) && method === 'DELETE') {
      return { success: true, message: 'Plugin uninstalled (demo mode)' };
    }

    // -------------------- USER CONNECTIONS --------------------
    if (path === '/api/v1/me/connections' && method === 'GET') {
      return {
        connections: [],
        available: [
          {
            connector_id: 'google-calendar',
            name: 'Google Calendar',
            provider: 'Google',
            auth_type: 'oauth2',
            setup: {
              title: 'Connect your Google Calendar account',
              description: 'Link your own Google Calendar so LANA can work with your calendar.',
              button_label: 'Connect Google Calendar'
            },
            status: 'available',
            supports_sync: true
          }
        ],
        pagination: { total: 0, page: 1, limit: 20, has_more: false }
      };
    }

    if (path.match(/\/api\/v1\/me\/connections\/[^/]+\/connect$/) && method === 'POST') {
      return {
        success: true,
        data: {
          authorizationUrl: '#demo-oauth',
          state: 'demo-state'
        }
      };
    }

    if (path.match(/\/api\/v1\/me\/connections\/[^/]+\/complete$/) && method === 'POST') {
      return {
        success: true,
        data: {
          integrationSourceId: 'demo-source',
          connectorId: path.split('/')[5],
          hasRefreshToken: true
        }
      };
    }

    if (path.match(/\/api\/v1\/me\/connections\/[^/]+\/disconnect$/) && method === 'DELETE') {
      return { success: true, sourceId: path.split('/')[5] };
    }

    if (path.match(/\/api\/v1\/me\/connections\/[^/]+\/sync$/) && method === 'POST') {
      return { success: true, sourceId: path.split('/')[5], message: 'Sync job queued' };
    }

    // -------------------- INTEGRATIONS --------------------
    if (path === '/api/v1/integrations/connectors' && method === 'GET') {
      return { connectors: mock.connectors || [] };
    }

    if (path.includes('/integrations')) {
      return mock.integrations || {};
    }

    // -------------------- REPORTING --------------------
    if (path.includes('/reporting') || path.includes('/analytics')) {
      return mock.reporting || {};
    }

    // -------------------- SETTINGS --------------------
    if (path.includes('/settings') || path.includes('/config')) {
      if (method === 'GET') {
        return mock.settings || {};
      }
      return { success: true, message: 'Settings saved (demo mode)' };
    }

    // -------------------- ONBOARDING --------------------
    if (path.includes('/onboarding')) {
      return mock.onboarding || {};
    }

    // -------------------- PROFILE --------------------
    if (path === '/api/v1/users/me/profile' && method === 'GET') {
      return {
        profile: {
          user_id: currentUser.id,
          email: currentUser.email,
          username: currentUser.username,
          first_name: currentUser.first_name || currentUser.firstName || 'Demo',
          last_name: currentUser.last_name || currentUser.lastName || 'User',
          org_id: currentUser.organization_id || currentUser.organizationId || this.config.DEMO_ORGANIZATION?.id,
          organization_name: currentUser.organization_name || this.config.DEMO_ORGANIZATION?.name,
          roles: currentUser.roles || [],
          status: currentUser.is_active === false ? 'inactive' : 'active',
          is_active: currentUser.is_active !== false,
          last_login: currentUser.last_login || LanaTime.nowIso(),
          created_at: currentUser.created_at || LanaTime.nowIso(),
          bio: mock.profile?.bio || 'Demo workspace profile'
        }
      };
    }

    if (path.includes('/profile')) {
      if (method === 'GET') {
        return { ...currentUser, bio: mock.profile?.bio || 'Demo workspace profile' };
      }
      return { success: true, message: 'Profile updated (demo mode)' };
    }

    if (path.includes('/preferences')) {
      if (method === 'GET') {
        return mock.preferences || { theme: 'light', notifications: true, language: 'en' };
      }
      return { success: true, message: 'Preferences saved (demo mode)' };
    }

    // -------------------- MFA --------------------
    if (path.includes('/mfa')) {
      if (path.includes('/status')) {
        return { enabled: false, methods: [] };
      }
      if (path.includes('/setup')) {
        return { secret: 'DEMO-SECRET-KEY', qr_code: 'demo-qr-data' };
      }
      return { success: true, message: 'MFA action completed (demo mode)' };
    }

    // -------------------- ACTIVITY --------------------
    if (path.includes('/activity')) {
      if (path === '/api/v1/activity/stats') {
        return {
          total_events: (mock.recentActivity || []).length,
          active_users: users.length,
          documents_viewed: documents.length
        };
      }

      if (path.includes('/productivity')) {
        return {
          user_id: currentUser.id,
          documents_processed: documents.length,
          matters_updated: matters.length,
          ai_queries: mock.dashboardStats?.ai_queries?.today || 0
        };
      }

      // Transform mock data to match API format
      const rawActivities = mock.recentActivity || [];
      const activities = rawActivities.map((a, i) => ({
        id: `act-${i + 1}`,
        event_type: a.type,
        resource_type: a.type?.includes('document') ? 'document' : a.type?.includes('matter') ? 'matter' : 'other',
        resource_name: a.target,
        description: a.action ? `${a.action} ${a.target}` : null,
        matter: a.matter,
        created_at: a.timestamp,
        user: {
          id: `user-${i}`,
          first_name: a.user?.split(' ')[0] || 'User',
          last_name: a.user?.split(' ')[1] || '',
          email: `${(a.user || 'user').toLowerCase().replace(' ', '.')}@example.com`
        }
      }));
      return { activities, total: activities.length };
    }

    // -------------------- NOTIFICATIONS --------------------
    if (path === '/api/v1/notifications/count' || path === '/api/v1/notifications/unread-count') {
      return { unread_count: (mock.notifications || []).filter(n => !n.read).length };
    }

    if (path === '/api/v1/notifications' && method === 'GET') {
      return { notifications: mock.notifications || [], unread_count: (mock.notifications || []).filter(n => !n.read).length };
    }

    if (path.includes('/notifications/') && path.includes('/read')) {
      return { success: true };
    }

    // Mark all notifications as read
    if (path === '/api/v1/notifications/mark-all-read' && method === 'POST') {
      return { success: true, marked_read: 0 };
    }

    if (path === '/api/v1/notifications/admin' && method === 'POST') {
      return { success: true, message: 'Admin notification created (demo mode)' };
    }

    // -------------------- GROUPS --------------------
    if (path === '/api/v1/groups' && method === 'GET') {
      return { groups: [] };
    }

    if (path === '/api/v1/groups' && method === 'POST') {
      return { group: { id: mockLoader.generateId?.('g') || 'g-new', ...data }, message: 'Group created (demo mode)' };
    }

    // -------------------- APPROVALS --------------------
    if (path === '/api/v1/approvals/stats' && method === 'GET') {
      const byStatus = approvals.reduce((acc, approval) => {
        const status = approval.status || 'pending';
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      }, {});
      return { data: { total: approvals.length, by_status: byStatus } };
    }

    if (path === '/api/v1/approvals/inbox/count' && method === 'GET') {
      const pending = approvals.filter(approval => approval.status === 'pending').length;
      return { count: pending, pending };
    }

    if ((path === '/api/v1/approvals' || path === '/api/v1/approvals/inbox') && method === 'GET') {
      let filteredApprovals = approvals.slice();
      const status = queryParams.get('status');
      const priority = queryParams.get('priority');
      const sourceType = queryParams.get('source_type');
      const search = (queryParams.get('search') || '').toLowerCase();

      if (status) filteredApprovals = filteredApprovals.filter(item => item.status === status);
      if (priority) filteredApprovals = filteredApprovals.filter(item => item.priority === priority);
      if (sourceType) filteredApprovals = filteredApprovals.filter(item => item.source_type === sourceType);
      if (search) filteredApprovals = filteredApprovals.filter(item => (item.title || '').toLowerCase().includes(search));

      const result = paginate(filteredApprovals);
      return { data: result.items, approvals: result.items, pagination: result.pagination };
    }

    if (path.match(/\/api\/v1\/approvals\/[^/]+\/history$/) && method === 'GET') {
      return { data: [] };
    }

    if (path.match(/\/api\/v1\/approvals\/[^/]+$/) && method === 'GET') {
      const approvalId = path.split('/').pop();
      const approval = approvals.find(item => item.id === approvalId) || approvals[0] || {};
      return { data: approval, approval };
    }

    if (path.includes('/api/v1/approvals/') && (path.endsWith('/approve') || path.endsWith('/reject') || path.endsWith('/cancel') || path.endsWith('/reassign'))) {
      return { success: true, message: 'Approval updated (demo mode)' };
    }

    // -------------------- ACTION QUEUE / AGENTIC TASKS --------------------
    if (path === '/api/v1/action-queue' && method === 'GET') {
      const result = paginate(actionQueue);
      return { items: result.items, actions: result.items, pagination: result.pagination };
    }

    if (path === '/api/v1/agentic-tasks' && method === 'GET') {
      const result = paginate(agenticTasks);
      return { data: result.items, pagination: result.pagination };
    }

    if (path.match(/\/api\/v1\/agentic-tasks\/[^/]+$/) && method === 'GET') {
      const taskId = path.split('/').pop();
      const task = agenticTasks.find(item => item.id === taskId) || agenticTasks[0] || {};
      return { data: task, task };
    }

    // -------------------- STORAGE --------------------
    if (path === '/api/v1/storage/matters' && method === 'GET') {
      const result = paginate(matters);
      return { success: true, matters: result.items, pagination: result.pagination };
    }

    if (path === '/api/v1/storage/folders' && method === 'GET') {
      const matterId = queryParams.get('matter_id');
      const matter = matterId ? findMatter(matterId) : null;
      const aliases = [matterId, matter?.id, matter?.matter_id, matter?.matter_number].filter(Boolean);
      const items = matterId
        ? folders.filter(folder => aliases.includes(folder.matter_id))
        : folders;
      return { status: 'success', folders: items, data: { folders: items } };
    }

    if (path === '/api/v1/storage/library/files' && method === 'GET') {
      const clientMatter = queryParams.get('client_matter');
      const search = (queryParams.get('search') || '').toLowerCase();
      const sortBy = queryParams.get('sort_by') || 'created_at';
      const sortOrder = (queryParams.get('sort_order') || 'desc').toLowerCase() === 'asc' ? 1 : -1;
      let files = documents.slice();

      if (clientMatter) {
        files = files.filter(file =>
          file.client_matter === clientMatter ||
          file.matter_id === clientMatter ||
          file.client_matter_id === clientMatter
        );
      }
      if (search) {
        files = files.filter(file =>
          String(file.filename || file.name || '').toLowerCase().includes(search)
        );
      }

      files.sort((a, b) => {
        const aValue = sortBy === 'name' || sortBy === 'filename'
          ? String(a.filename || a.name || '').toLowerCase()
          : sortBy === 'file_size'
            ? Number(a.file_size || 0)
            : new Date(a[sortBy] || a.created_at || 0).getTime();
        const bValue = sortBy === 'name' || sortBy === 'filename'
          ? String(b.filename || b.name || '').toLowerCase()
          : sortBy === 'file_size'
            ? Number(b.file_size || 0)
            : new Date(b[sortBy] || b.created_at || 0).getTime();
        if (aValue < bValue) return -1 * sortOrder;
        if (aValue > bValue) return 1 * sortOrder;
        return 0;
      });

      const result = paginate(files);
      const items = result.items.map(file => {
        const matter = findMatter(file.client_matter || file.matter_id || file.client_matter_id);
        return {
          ...file,
          matter_name: file.matter_name || matter?.name || matter?.matter_name || ''
        };
      });
      return {
        files: items,
        pagination: result.pagination
      };
    }

    if (path === '/api/v1/storage/recent' && method === 'GET') {
      const result = paginate(documents.slice().sort((a, b) => new Date(b.last_accessed_at || b.updated_at || 0) - new Date(a.last_accessed_at || a.updated_at || 0)));
      return { files: result.items, pagination: result.pagination };
    }

    if (path === '/api/v1/storage/stats' && method === 'GET') {
      return {
        total_files: documents.length,
        processing_files: documents.filter(doc => doc.status === 'processing').length,
        processed_files: documents.filter(doc => doc.status === 'processed').length
      };
    }

    if (path === '/api/v1/storage/files' && method === 'GET') {
      let files = documents.slice();
      const matterId = queryParams.get('matter_id');
      const folderId = queryParams.get('folder_id');
      const search = (queryParams.get('search') || '').toLowerCase();
      if (matterId) {
        files = files.filter(file => file.matter_id === matterId || file.client_matter === matterId);
      }
      if (folderId) {
        files = files.filter(file => file.folder_id === folderId);
      }
      if (search) {
        files = files.filter(file => (file.filename || '').toLowerCase().includes(search));
      }
      return { files, total: files.length, data: { files } };
    }

    if (path.match(/\/api\/v1\/storage\/files\/[^/]+$/) && method === 'GET') {
      const fileId = path.split('/').pop();
      const file = findDocument(fileId) || documents[0] || {};
      return file;
    }

    // -------------------- DOCUMENTS --------------------
    if (path.includes('/documents') || path.includes('/storage') || path.includes('/files')) {
      if (method === 'GET') {
        return { documents, files: documents, total: documents.length };
      }
      return { success: true, message: 'Document action completed (demo mode)' };
    }

    // -------------------- CHAT / RAG --------------------
    if (path.includes('/chat') || path.includes('/rag') || path.includes('/conversations')) {
      if (path.includes('/conversations') && method === 'GET') {
        if (path.match(/\/conversations\/[^/]+$/)) {
          const convId = path.split('/').pop();
          const conversation = mock.conversations?.find(c => c.id === convId) || mock.conversations?.[0] || {};
          return { conversation };
        }
        return { conversations: mock.conversations || [] };
      }

      if (path.includes('/query') || path.includes('/chat')) {
        const responses = mock.chatResponses || {};
        const query = data?.query?.toLowerCase() || data?.message?.toLowerCase() || '';

        let response = responses.default;
        if (query.includes('contract')) response = responses.contract;
        else if (query.includes('search') || query.includes('find')) response = responses.search;
        else if (query.includes('legal') || query.includes('law')) response = responses.legal;

        return {
          response: response,
          sources: documents.slice(0, 3) || [],
          conversation_id: mockLoader.generateId?.('conv') || 'conv-new'
        };
      }

      return { success: true };
    }

    // -------------------- SEARCH --------------------
    if (path.includes('/search')) {
      return {
        results: documents.slice(0, 5) || [],
        total: Math.min(5, documents.length),
        query: data?.query || ''
      };
    }

    // -------------------- BILLABLE HOURS --------------------
    if (path === '/api/v1/billable-hours/current' && method === 'GET') {
      return {
        data: {
          billable_hours: 6.4,
          matters: [
            { matter_id: 'MAT-2026-001', hours: 2.1 },
            { matter_id: 'MAT-2026-002', hours: 1.8 },
            { matter_id: 'MAT-2026-004', hours: 2.5 }
          ]
        }
      };
    }

    if (path === '/api/v1/billable-hours/drafts' && method === 'GET') {
      return {
        data: [
          {
            id: 'bhd-001',
            matter_id: 'm-001',
            matter_number: 'MAT-2026-001',
            duration_minutes: 72,
            description: 'Reviewed revised indemnity language and updated risk notes.'
          },
          {
            id: 'bhd-002',
            matter_id: 'm-002',
            matter_number: 'MAT-2026-002',
            duration_minutes: 48,
            description: 'Prepared diligence summary for client review.'
          }
        ],
        pagination: { total: 2 }
      };
    }

    // -------------------- COMMAND CENTER --------------------
    if (path === '/api/v1/command-center/summary' && method === 'GET') {
      return {
        matter_pulse: {
          total: matters.length,
          active: matters.filter(m => m.status === 'active').length,
          stale: matters.filter(m => m.status === 'on_hold').length
        },
        today_activity: {
          documents: documents.filter(doc => (doc.updated_at || '').startsWith(LanaTime.formatUtcDateOnly())).length,
          conversations: (mock.conversations || []).length
        },
        focus_items: actionQueue.slice(0, 4),
        connector_health: {
          connected: (mock.connectors || []).filter(item => item.status === 'connected').length,
          total: (mock.connectors || []).length
        }
      };
    }

    if (path === '/api/v1/command-center/critical-items' && method === 'GET') {
      return { items: actionQueue.slice(0, 5), total: actionQueue.length };
    }

    if (path === '/api/v1/command-center/pipeline-metrics' && method === 'GET') {
      return {
        active_matters: matters.filter(m => m.status === 'active').length,
        total_documents: documents.length,
        team_members: users.length
      };
    }

    // -------------------- DASHBOARD --------------------
    if (path.includes('/dashboard') || path.includes('/stats')) {
      return mock.dashboardStats || {};
    }

    // -------------------- DEFAULT --------------------
    this.log(`[DEMO] No mock handler for: ${method} ${endpoint}`);
    return { success: true, demo: true, message: 'Demo mode - no specific handler' };
  }

  // ============================================================
  // HTTP Methods
  // ============================================================
  get(endpoint, options = {}) { return this.request('GET', endpoint, null, options); }
  post(endpoint, data, options = {}) { return this.request('POST', endpoint, data, options); }
  put(endpoint, data, options = {}) { return this.request('PUT', endpoint, data, options); }
  patch(endpoint, data, options = {}) { return this.request('PATCH', endpoint, data, options); }
  delete(endpoint, data, options = {}) { return this.request('DELETE', endpoint, data, options); }

  // ============================================================
  // Auth
  // ============================================================
  async login(email, password, mfaToken = null) {
    if (this.demoMode) {
      // Demo mode: accept any credentials
      this.token = 'demo-token-' + LanaTime.nowMs();
      this.user = this.config.DEMO_USER;
      authTokenStore()?.set(this.token);
      localStorage.setItem('user', JSON.stringify(this.user));
      return { token: this.token, user: this.user };
    }

    const data = { email, password };
    if (mfaToken) data.mfa_token = mfaToken;
    const result = await this.post('/api/v1/auth/login', data);
    this.token = result.token;
    // The cached user carries the enrollment flag so every page holds off
    // the session services until mfa-setup.html clears it.
    this.user = LanaSessionGate.needsMfaEnrollment(result) && result.user
      ? { ...result.user, mfaEnrollmentRequired: true }
      : result.user;
    authTokenStore()?.set(result.token);
    localStorage.setItem('user', JSON.stringify(this.user));

    // Token refresh, activity monitoring and session tracking. A user who must
    // enroll in MFA first can reach only enrollment until then (403
    // MFA_ENROLLMENT_REQUIRED), so they start after completeMfaEnrollment().
    if (!LanaSessionGate.holdsSession(this.user)) {
      await this.ensureUserRoles();
      await this.startSessionServices();
    }

    return result;
  }

  /**
   * Token refresh, the activity listener and session tracking (Electron only).
   * @returns {Promise<void>} settles once session tracking has started (or failed)
   */
  startSessionServices() {
    // A frame borrows the top window's session: no refresh timer, no activity
    // listener, no session tracking. The top window runs them.
    if (this.framed) return Promise.resolve();
    this.startTokenRefresh();
    this.setupActivityListener();
    if (!window.electronAPI) return Promise.resolve();
    return Promise.resolve(this._readyPromise).then(async () => {
      try {
        // The main process uses its own API base and login token (electron-main.js).
        await window.electronAPI.sessionTracking.initialize();
        await window.electronAPI.sessionTracking.start();
        this.log('Session tracking initialized and started');
      } catch (error) {
        console.warn('[LanaAPI] Failed to start session tracking:', error);
      }
    });
  }

  /**
   * MFA enrollment finished (mfa-setup.html): clear the flag on the cached
   * user and start what sign in held off.
   */
  completeMfaEnrollment() {
    if (this.user && typeof this.user === 'object') {
      this.user = { ...this.user, mfaEnrollmentRequired: false };
      localStorage.setItem('user', JSON.stringify(this.user));
    }
    return this.startSessionServices();
  }

  /**
   * Sign out. On the desktop app with an offline copy, changes still waiting
   * to sync are sent first; if they cannot be (offline), the person is asked
   * before they are discarded (LanaOfflineCopy.beforeSignOut).
   * @returns {Promise<{ cancelled: boolean }>} cancelled when the person chose to stay signed in
   */
  // Called inside a frame, this clears the top window's session (the frame
  // shares its token bridge). No frame path calls logout today; sign out is
  // the top window's.
  async logout() {
    var offline = typeof window !== 'undefined' ? window.LanaOfflineCopy : null;
    // Only the local engine keeps an offline copy; without it there is nothing to send first.
    var engineApi = typeof window !== 'undefined' && window.electronAPI ? window.electronAPI.engine : null;
    if (!this.demoMode && engineApi && typeof engineApi.getStatus === 'function') {
      var modal = window.Lex && window.Lex.Modal;
      var ask = modal && typeof modal.confirmAsync === 'function' ? modal.confirmAsync.bind(modal) : null;
      var engine;
      try { engine = await engineApi.getStatus(); } catch (_) { /* no reliable status */ }
      var status = engine && engine.success !== false && (engine.status || engine);
      var proceed = false;
      // A failed check is different from knowing the engine is off. Never
      // request offline data from the organization's server.
      try {
        if (status && status.inUse === false && !(status.configured && status.enabled)) {
          proceed = true;
        } else if (status && status.inUse && offline && typeof offline.beforeSignOut === 'function') {
          proceed = await offline.beforeSignOut(this, ask);
        } else if (ask) {
          proceed = await ask('Sign out without checking?', 'LANA could not check your offline changes. Signing out may discard unsaved work.',
            { confirmText: 'Sign out anyway', cancelText: 'Stay signed in', variant: 'danger' });
        }
      } catch (_) { /* A failed prompt must not send the person to login. */ }
      if (!proceed) return { cancelled: true };
    }
    this.signingOut = true;
    if (window.Event) window.dispatchEvent?.(new window.Event('lana-session-ending'));
    try {
      if (!this.demoMode) {
        await this.post('/api/v1/auth/logout');
      }
    } finally {
      // Clean up token refresh timers and listeners
      this.stopTokenRefresh();
      this.cleanupActivityListener();

      this.token = null;
      this.user = null;
      this.signingOut = false;
      authTokenStore()?.clear();
      localStorage.removeItem('user');
    }
    return { cancelled: false };
  }

  async refreshToken() {
    // Never refresh from a frame: refresh rotates the token and would sign the
    // top window out. The frame reads whatever token the top window holds.
    if (this.demoMode || this.framed) {
      return { token: this.token };
    }
    const result = await this.get('/api/v1/auth/refresh');
    this.token = result.token;
    authTokenStore()?.set(result.token);
    return result;
  }

  async getCurrentUser() {
    if (this.demoMode) {
      return { user: this.user };
    }
    return this.get('/api/v1/auth/me');
  }

  /**
   * Load full user profile with roles and update localStorage
   * This should be called after login to ensure roles are available
   */
  async loadUserProfile() {
    if (this.demoMode) {
      return { user: this.user };
    }
    
    const result = await this.getProfile();
    const profile = result.profile || result.user || result;
    
    // Update the user object with full profile data including roles
    this.user = {
      id: profile.user_id,
      email: profile.email,
      username: profile.username,
      firstName: profile.first_name,
      lastName: profile.last_name,
      organizationId: profile.org_id,
      organization_name: profile.organization_name,
      organization_timezone: profile.organization_timezone,
      // The zone firm report periods are bounded in (Lex.Utils.getFirmTimezone).
      firm_timezone: profile.firm_timezone,
      // False when the firm never chose a zone (admins are asked to set one).
      firm_timezone_set: profile.firm_timezone_set,
      // The firm's currency, "USD" when unset (Lex.Utils.getFirmCurrency).
      default_currency: profile.default_currency || 'USD',
      // The person's own zone (users.time_zone), null when they have none;
      // read first by Lex.Utils.getOrganizationTimezone.
      timezone: profile.timezone || null,
      department_id: profile.department_id,
      department_name: profile.department_name,
      role_id: profile.role_id,
      role_name: profile.role_name,
      roles: profile.roles || [], // Array of all roles from user_roles table
      status: profile.status,
      is_active: profile.is_active,
      last_login: profile.last_login,
      created_at: profile.created_at,
      preferences: profile.preferences
    };
    
    // Update localStorage with full profile
    localStorage.setItem('user', JSON.stringify(this.user));
    
    return { user: this.user, profile };
  }

  /**
   * Admin-only controls read roles from the stored user (Lex.Auth). Sign in
   * stores the short login user, which has none, and only the dashboard
   * loaded the full profile, so a page opened before it (a matter, a file)
   * showed an admin the non-admin view. Load the profile once when the stored
   * user has no role. Never while the session is held (MFA enrollment, a
   * password change): the profile does not carry those flags. A failed load
   * is logged and the page keeps the stored user.
   */
  ensureUserRoles() {
    const user = this.user;
    // A frame borrows the top window's session; the top window loads it.
    if (this.framed || this.demoMode || !this.token || !user || typeof user !== 'object') return Promise.resolve();
    if (LanaSessionGate.holdsSession(user) || user.mustChangePassword) return Promise.resolve();
    if (user.role_name || (Array.isArray(user.roles) && user.roles.length)) return Promise.resolve();
    if (!this._userRolesLoad) {
      this._userRolesLoad = this.loadUserProfile()
        .catch((err) => { console.warn('[API] Could not load the user profile:', err && err.message); })
        .then(() => { this._userRolesLoad = null; });
    }
    return this._userRolesLoad;
  }

  /**
   * Keep the person's own time zone on the stored user after the server
   * saved it (the first-run computer zone, js/shared/device-time-zone.js).
   */
  rememberUserTimezone(timezone) {
    if (!this.user) return;
    this.user = { ...this.user, timezone: timezone || null };
    localStorage.setItem('user', JSON.stringify(this.user));
  }

  /**
   * Report presets pick the firm's days (Lex.Utils.getFirmTimezone reads
   * firm_timezone on the stored user). A user stored before the profile
   * named firm_timezone refetches the profile first; calls at once share one
   * fetch. A failed fetch is logged and presets keep the stored zone.
   */
  async ensureFirmTimezone() {
    if (this.demoMode) return;
    const storedZone = () => {
      let stored = null;
      try { stored = JSON.parse(localStorage.getItem('user') || 'null'); } catch (_e) { stored = null; }
      return stored && (stored.firm_timezone || stored.firmTimezone);
    };
    // Same keys as Lex.Utils.getFirmTimezone. A profile that names no zone is
    // asked for once per session, not on every preset click.
    if (storedZone() || this._firmTimezoneMissing) return;
    if (!this._firmTimezoneLoad) {
      this._firmTimezoneLoad = this.loadUserProfile()
        .then(() => { if (!storedZone()) this._firmTimezoneMissing = true; })
        .catch((err) => { console.warn('[API] Could not load the firm time zone:', err && err.message); })
        .then(() => { this._firmTimezoneLoad = null; });
    }
    await this._firmTimezoneLoad;
  }

  async requestPasswordReset(email) {
    return this.post('/api/v1/auth/request-password-reset', { email, notify_admin: true });
  }

  async resetPassword(token, password) {
    return this.post('/api/v1/auth/reset-password', { token, password });
  }

  /**
   * Change the current (authenticated) user's own password.
   * Used by the forced password-change flow: while `mustChangePassword` is set
   * the server 403s every data endpoint except this one, /auth/logout, and
   * /auth/me. A successful call clears the flag server-side.
   *
   * @param {string} currentPassword - The user's current (temp) password
   * @param {string} newPassword - The new password to set
   * @returns {Promise<Object>} Server response
   */
  async changePasswordSelf(currentPassword, newPassword) {
    return this.patch('/api/v1/users/me/security/password', {
      current_password: currentPassword,
      new_password: newPassword
    });
  }

  async activateAccount(activationCode, password) {
    return this.post('/api/v1/auth/activate', { activation_code: activationCode, password });
  }

  // ============================================================
  // Admin Users
  // ============================================================
  async getUsers(page = 1, pageSize = 20, filters = {}) {
    const params = new URLSearchParams({ page, page_size: pageSize, ...filters });
    return this.get(`/api/v1/admin/users?${params}`);
  }

  async getUser(userId) {
    return this.get(`/api/v1/admin/users/${userId}`);
  }

  async createUser(userData) {
    return this.post('/api/v1/admin/users', userData);
  }

  async updateUser(userId, userData) {
    return this.put(`/api/v1/admin/users/${userId}`, userData);
  }

  async deleteUser(userId) {
    return this.delete(`/api/v1/admin/users/${userId}`);
  }

  async activateUser(userId) {
    return this.post(`/api/v1/admin/users/${userId}/activate`);
  }

  async deactivateUser(userId) {
    return this.post(`/api/v1/admin/users/${userId}/deactivate`);
  }

  async resetUserPassword(userId) {
    return this.post(`/api/v1/admin/users/${userId}/reset-password`);
  }

  async regenerateActivationKey(userId) {
    return this.post(`/api/v1/admin/users/${userId}/regenerate-activation-key`);
  }

  // The add-seats page for "Add seats" on a seat-limit refusal: Chef checks
  // the caller is a system_admin or org_admin, asks the control plane, and
  // answers { url, expires_at } (a signed-in portal link). See seat-limit.model.js.
  async createSeatsSession() {
    return this.post('/api/v1/billing/seats-session', {});
  }

  async setTemporaryPassword(userId, password) {
    return this.post(`/api/v1/admin/users/${userId}/temporary-password`, {
      password_hash: password,
      admin_user_id: this.user?.id || this.user?.user_id
    });
  }

  async checkEmail(email) {
    return this.get(`/api/v1/admin/users/check-email?email=${encodeURIComponent(email)}`);
  }

  async checkUsername(username) {
    return this.get(`/api/v1/admin/users/check-username?username=${encodeURIComponent(username)}`);
  }

  async getUserSessions(userId) {
    return this.get(`/api/v1/admin/users/${userId}/sessions`);
  }

  async revokeUserSessions(userId) {
    return this.delete(`/api/v1/admin/users/${userId}/sessions`);
  }

  // ============================================================
  // User Roles
  // ============================================================
  async getUserRoles(userId) {
    return this.get(`/api/v1/admin/users/${userId}/roles`);
  }

  async assignUserRole(userId, roleId) {
    return this.post(`/api/v1/admin/users/${userId}/roles`, { role_id: roleId });
  }

  async removeUserRole(userId, roleId) {
    return this.delete(`/api/v1/admin/users/${userId}/roles/${roleId}`);
  }

  // ============================================================
  // RBAC Roles
  // ============================================================
  async getRoles() {
    return this.get('/api/v1/rbac/roles');
  }

  async getRole(roleId) {
    return this.get(`/api/v1/rbac/roles/${roleId}`);
  }

  async createRole(roleData) {
    return this.post('/api/v1/rbac/roles', roleData);
  }

  async updateRole(roleId, roleData) {
    return this.put(`/api/v1/rbac/roles/${roleId}`, roleData);
  }

  async deleteRole(roleId) {
    return this.delete(`/api/v1/rbac/roles/${roleId}`);
  }

  async getRolePermissions(roleId) {
    return this.get(`/api/v1/rbac/roles/${roleId}/permissions`);
  }

  async getInheritedPermissions(roleId) {
    return this.get(`/api/v1/rbac/roles/${roleId}/permissions/inherited`);
  }

  async getPermissions() {
    return this.get('/api/v1/permissions/all');
  }

  // ============================================================
  // Task Plans
  // ============================================================
  async getTaskPlans(filters = {}) {
    const params = new URLSearchParams(filters);
    const query = params.toString();
    return this.get(`/api/v1/task-plans${query ? `?${query}` : ''}`);
  }

  async getTaskPlan(planId) {
    return this.get(`/api/v1/task-plans/${planId}`);
  }

  async createTaskPlan(planData) {
    return this.post('/api/v1/task-plans', planData);
  }

  async generateTaskPlanDraft(planData) {
    return this.post('/api/v1/task-plans/generate-draft', planData);
  }

  async updateTaskPlan(planId, planData) {
    return this.patch(`/api/v1/task-plans/${planId}`, planData);
  }

  async publishTaskPlan(planId, options = {}) {
    return this.post(`/api/v1/task-plans/${planId}/publish`, options);
  }

  async deleteTaskPlan(planId) {
    return this.delete(`/api/v1/task-plans/${planId}`);
  }

  // ============================================================
  // Matters
  // ============================================================
  async getMatters(page = 1, pageSize = 20, filters = {}) {
    const params = new URLSearchParams({ page, page_size: pageSize, ...filters });
    return this.get(`/api/v1/matters?${params}`);
  }

  async getPinnedMatters(page = 1, pageSize = 100, filters = {}) {
    const params = new URLSearchParams({ page, page_size: pageSize, ...filters });
    return this.get(`/api/v1/matters/pinned?${params}`);
  }

  async searchMatters(query, page = 1, pageSize = 20) {
    const params = new URLSearchParams({ q: query, page, page_size: pageSize });
    return this.get(`/api/v1/matters?${params}`);
  }

  async getMatter(matterId, options = {}) {
    // Build query parameters
    const params = new URLSearchParams();
    if (options.bustCache) {
      params.append('_t', LanaTime.nowMs().toString());
    }
    // Always request full details (includes tasks, notes, contacts from shadow tables)
    params.append('full_details', 'true');

    const queryString = params.toString() ? `?${params.toString()}` : '';
    const result = await this.get(`/api/v1/matters/${matterId}${queryString}`);

    // Track matter view
    if (result.success && window.FeatureTracker) {
      try {
        await window.FeatureTracker.trackFeature(window.Features.MATTER_VIEWED, {
          matter_id: matterId
        });
      } catch (trackError) {
        console.error('[FeatureTracker] Failed to track matter view:', trackError);
      }
    }

    return result;
  }

  async createMatter(matterData) {
    const result = await this.post('/api/v1/matters', matterData);

    // Track matter creation
    if (result.success && window.FeatureTracker) {
      try {
        await window.FeatureTracker.trackFeature(window.Features.MATTER_CREATED, {
          matter_type: matterData.matter_type || 'general'
        });
      } catch (trackError) {
        console.error('[FeatureTracker] Failed to track matter creation:', trackError);
      }
    }

    return result;
  }

  async updateMatter(matterId, matterData) {
    return this.put(`/api/v1/matters/${matterId}`, matterData);
  }

  /**
   * Set or clear a matter's service stage in LANA (Medicaid): { service, stage } with stage
   * one of stage_edit.allowed_values, or null to clear. Answers { changed, stage_edit }.
   */
  async setMatterStage(matterId, body) {
    return this.put(`/api/v1/matters/${encodeURIComponent(matterId)}/stage`, body);
  }

  async deleteMatter(matterId) {
    return this.delete(`/api/v1/matters/${matterId}`);
  }

  async bulkDeleteMatters(matterIds) {
    return this.post('/api/v1/matters/bulk-delete', { matter_ids: matterIds });
  }

  async pinMatter(matterId, source = 'lana') {
    return this.post(`/api/v1/matters/${matterId}/pin`, { source });
  }

  async unpinMatter(matterId, source = 'lana') {
    return this.delete(`/api/v1/matters/${matterId}/pin?source=${source}`);
  }

  // Archive / Unarchive — soft-hide a matter from default lists without
  // deleting it. Backend sets archived_at + status='archived'.
  async archiveMatter(matterId, payload = {}) {
    return this.post(`/api/v1/matters/${matterId}/archive`, payload || {});
  }

  async unarchiveMatter(matterId) {
    return this.post(`/api/v1/matters/${matterId}/unarchive`, {});
  }

  async getMatterPermissions(matterId) {
    return this.get(`/api/v1/matters/${matterId}/permissions`);
  }

  async shareMatterWithUser(matterId, userId, permissions = ['read']) {
    return this.post(`/api/v1/matters/${matterId}/share/users`, { user_id: userId, permissions });
  }

  async removeMatterShare(matterId, userId) {
    return this.delete(`/api/v1/matters/${matterId}/share/users/${userId}`);
  }

  async getMatterActivity(matterId, limit = 10, offset = 0) {
    return this.get(`/api/v1/activity/matter/${matterId}?limit=${limit}&offset=${offset}`);
  }

  async getMatterConversations(matterId, limit = 5, offset = 0, opts = {}) {
    return this.getConversations({
      matterId,
      limit,
      offset,
      excludePinned: opts.excludePinned === true,
      sortBy: opts.sortBy || opts.sort_by || 'last_activity',
      sortOrder: opts.sortOrder || opts.sort_order || 'desc',
      _: LanaTime.nowMs()
    });
  }

  _conversationListParams(opts = {}) {
    const params = new URLSearchParams();
    const mappings = {
      matterId: 'matter_id',
      pageScope: 'page_scope',
      excludePinned: 'exclude_pinned',
      sortBy: 'sort_by',
      sortOrder: 'sort_order'
    };

    Object.entries(opts).forEach(([key, value]) => {
      if (value === undefined || value === null || value === '') return;
      const paramKey = mappings[key] || key;
      params.set(paramKey, String(value));
    });

    return params;
  }

  /**
   * Canonical conversation API surface for new client code.
   */
  async getConversations(opts = {}) {
    const params = this._conversationListParams({
      limit: opts.limit != null ? opts.limit : 50,
      sort_by: opts.sort_by || opts.sortBy || 'last_activity',
      sort_order: opts.sort_order || opts.sortOrder || 'desc',
      ...opts
    });
    return this.get(`/api/v1/conversations?${params.toString()}`);
  }

  async createConversation(payload = {}) {
    return this.post('/api/v1/conversations', payload);
  }

  async getConversation(conversationId) {
    return this.get(`/api/v1/conversations/${encodeURIComponent(conversationId)}`);
  }

  async updateConversation(conversationId, patch) {
    return this.patch(`/api/v1/conversations/${encodeURIComponent(conversationId)}`, patch);
  }

  async deleteConversation(conversationId, opts = {}) {
    const query = opts.permanent === true ? '?permanent=true' : '';
    return this.delete(`/api/v1/conversations/${encodeURIComponent(conversationId)}${query}`);
  }

  async getConversationMessages(conversationId, opts = {}) {
    const params = this._conversationListParams({
      page: opts.page != null ? opts.page : 1,
      limit: opts.limit != null ? opts.limit : 50,
      order: opts.order || 'desc',
      ...opts
    });
    return this.get(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages?${params.toString()}`);
  }

  async getConversationDocumentCandidates(conversationId, opts = {}) {
    const params = new URLSearchParams();
    if (opts.limit != null) params.set('limit', String(opts.limit));
    if (opts.offset != null) params.set('offset', String(opts.offset));
    if (opts.search) params.set('search', String(opts.search));
    if (opts.status) params.set('status', String(opts.status));
    if (opts.sortBy || opts.sort_by) params.set('sort_by', String(opts.sortBy || opts.sort_by));
    if (opts.order) params.set('order', String(opts.order));

    const query = params.toString();
    return this.get(`/api/v1/conversations/${encodeURIComponent(conversationId)}/document-candidates${query ? `?${query}` : ''}`);
  }

  async getConversationDocumentContextConfig(conversationId) {
    return this.get(`/api/v1/conversations/${encodeURIComponent(conversationId)}/document-context/config`);
  }

  async getConversationDocumentContextMergeFields(conversationId, opts = {}) {
    const params = new URLSearchParams();
    if (opts.matterId || opts.matter_id) params.set('matterId', String(opts.matterId || opts.matter_id));

    const query = params.toString();
    return this.get(`/api/v1/conversations/${encodeURIComponent(conversationId)}/document-context/merge-fields${query ? `?${query}` : ''}`);
  }

  async auditConversationDocumentContext(conversationId, payload = {}) {
    return this.post(`/api/v1/conversations/${encodeURIComponent(conversationId)}/document-context/audit`, payload);
  }

  async streamConversationDocumentContext(conversationId, payload = {}, options = {}) {
    await this._readyPromise;

    const response = await fetch(`${this.baseUrl}/api/v1/conversations/${encodeURIComponent(conversationId)}/document-context/stream`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload),
      signal: options.signal
    });

    return response;
  }

  async getConversationActivity(conversationId) {
    return this.get(`/api/v1/conversations/${encodeURIComponent(conversationId)}/activity`);
  }

  async executeConversationSlashCommand(conversationId, command, args = '') {
    return this.post(`/api/chat/conversations/${encodeURIComponent(conversationId)}/slash-command`, {
      command,
      args
    });
  }

  async stopConversationActivity(conversationId) {
    return this.post(`/api/v1/conversations/${encodeURIComponent(conversationId)}/stop`, {});
  }

  async getConversationGeneration(conversationId) {
    // TODO(deprecation): Compatibility alias. Use getConversationActivity().
    return this.getConversationActivity(conversationId);
  }

  async stopConversationGeneration(conversationId) {
    // TODO(deprecation): Compatibility alias. Use stopConversationActivity().
    return this.stopConversationActivity(conversationId);
  }

  async pinConversation(conversationId) {
    return this.post(`/api/v1/conversations/${encodeURIComponent(conversationId)}/pin`, {});
  }

  async unpinConversation(conversationId) {
    return this.post(`/api/v1/conversations/${encodeURIComponent(conversationId)}/unpin`, {});
  }

  async updateConversationScope(conversationId, matterId) {
    return this.patch(`/api/v1/conversations/${encodeURIComponent(conversationId)}/scope`, { matter_id: matterId || null });
  }

  // Canonical aliases for dock/panel code.
  async createConversationRegistryEntry(payload = {}) {
    return this.createConversation(payload);
  }

  async updateConversationRegistryEntry(conversationId, patch) {
    return this.updateConversation(conversationId, patch);
  }

  async setConversationMatter(conversationId, matterId) {
    return this.updateConversationScope(conversationId, matterId);
  }

  async setConversationScope(conversationId, scope = {}) {
    const matterId = scope && (
      scope.matter_id ||
      scope.matterId ||
      (scope.scope && (scope.scope.matter_id || scope.scope.matterId)) ||
      null
    );
    return this.updateConversationScope(conversationId, matterId);
  }

  async getPinnedConversations(opts = {}) {
    return this.getConversations({
      limit: opts.limit != null ? opts.limit : 100,
      offset: opts.offset != null ? opts.offset : 0,
      matterId: opts.matterId || null,
      pageScope: opts.pageScope || null,
      pinned: true,
      sortBy: opts.sortBy || opts.sort_by || 'last_activity',
      sortOrder: opts.sortOrder || opts.sort_order || 'desc',
      _: LanaTime.nowMs()
    });
  }

  // TODO(deprecation): Legacy chat-session naming alias. Active callers should
  // use getPinnedConversations().
  async getPinnedChatSessions(opts = {}) {
    return this.getPinnedConversations(opts);
  }

  // TODO(deprecation): Legacy thread naming aliases. Active callers should use
  // pinConversation/unpinConversation/deleteConversation.
  async pinThread(threadId) {
    return this.pinConversation(threadId);
  }

  async unpinThread(threadId) {
    return this.unpinConversation(threadId);
  }

  async hardDeleteThread(threadId) {
    return this.deleteConversation(threadId, { permanent: true });
  }

  // ============================================================
  // Document Upload
  // ============================================================
  
  /**
   * Upload a document to a matter
   * @param {File} file - The file to upload
   * @param {string} matterId - The matter ID (e.g., MATT-00001)
   * @param {Object} options - Optional settings
   * @returns {Promise<Object>} Upload result
   */
  async uploadDocument(file, matterId, options = {}) {
    await this._readyPromise;

    if (this.demoMode) {
      return {
        success: true,
        document_id: 'doc-' + LanaTime.nowMs(),
        job_id: 'job-' + LanaTime.nowMs(),
        filename: file.name,
        file_size: file.size,
        matter_id: matterId
      };
    }

    const formData = new FormData();
    formData.append('files', file);  // Changed from 'file' to 'files'
    formData.append('matter_id', matterId);

    if (options.document_type) {
      formData.append('document_type', options.document_type);
    }
    if (options.tags) {
      formData.append('tags', options.tags);
    }
    if (options.notes) {
      formData.append('notes', options.notes);
    }
    if (options.folder_id) {
      formData.append('folder_id', options.folder_id);
    }
    if (options.hints) {
      formData.append('hints', typeof options.hints === 'string' ? options.hints : JSON.stringify(options.hints));
    }

    // NEW ENDPOINT
    const response = await fetch(`${this.baseUrl}/api/v1/storage/files/upload`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.token}`
      },
      body: formData
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw uploadFailure(response.status, error, 'Upload failed');
    }

    const data = await response.json();

    // Return the first result for a single-file upload. Content-hash
    // deduplication is also a successful terminal outcome, but deliberately
    // returns an empty results array because no new file was created.
    const result = Array.isArray(data.results) ? data.results[0] : null;
    if (!result) {
      const skipped = Number(data && data.stats && data.stats.skipped || 0);
      if (skipped > 0) {
        return {
          success: true,
          skipped: true,
          duplicate: true,
          job_id: null,
          file_id: null,
          document_id: null,
          matter_id: matterId,
          filename: file.name,
          status: 'skipped',
          stats: data.stats
        };
      }
      throw new Error(data.detail || data.error || 'Upload completed without a document result');
    }
    return {
      success: true,
      job_id: result.job_id,
      file_id: result.file_id,
      document_id: result.file_id,
      matter_id: result.matter_id,
      filename: result.filename,
      status: 'queued'
    };
  }

  /**
   * Upload multiple documents to a matter
   * @param {FileList|File[]} files - The files to upload
   * @param {string} matterId - The matter ID
   * @param {Function} onProgress - Progress callback (completed, total)
   * @returns {Promise<Object>} Upload result with stats and results array
   */
  // options: { isTemplate, accessScope ('organization' admins only |
  // 'workspace' | 'private') }. Each results[] entry reports its own outcome.
  async uploadDocuments(files, matterId, onProgress = null, options = {}) {
    await this._readyPromise;

    const fileArray = Array.from(files);

    if (this.demoMode) {
      // Simulate batch upload in demo mode
      return {
        status: 'completed',
        batch_id: 'batch-' + LanaTime.nowMs(),
        stats: {
          scanned: fileArray.length,
          uploaded: fileArray.length,
          failed: 0
        },
        results: fileArray.map(file => ({
          job_id: 'job-' + apiNowMs() + '-' + Math.random(),
          file_id: 'doc-' + apiNowMs() + '-' + Math.random(),
          matter_id: matterId,
          filename: file.name,
          status: 'queued'
        }))
      };
    }

    // Use batch upload endpoint (supports up to 50 files)
    const formData = new FormData();
    fileArray.forEach(file => {
      formData.append('files', file);
    });
    formData.append('matter_id', matterId);
    if (options && options.isTemplate) formData.append('is_template', 'true');
    if (options && options.accessScope) formData.append('access_scope', options.accessScope);

    const response = await fetch(`${this.baseUrl}/api/v1/storage/files/upload`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.token}`
      },
      body: formData
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw uploadFailure(response.status, error, 'Failed to upload documents');
    }

    const result = await response.json();

    // Notify progress callback if provided
    if (onProgress && result.stats) {
      onProgress(result.stats.uploaded, result.stats.scanned);
    }

    return result;
  }

  /**
   * Get documents for a matter
   * @param {string} matterId - The matter ID
   * @param {number} page - Page number
   * @param {number} limit - Items per page
   * @returns {Promise<Object>} Documents list
   */
  async getMatterDocuments(matterId, page = 1, limit = 50) {
    return this.get(`/api/v1/documents?client_matter=${matterId}&page=${page}&limit=${limit}`);
  }

  /**
   * Get documents for a matter with full details (v2 storage API)
   * @param {string} matterId - The matter ID
   * @param {Object} options - Query options
   * @returns {Promise<Object>} Documents list with pagination
   */
  async getMatterFiles(matterId, options = {}) {
    const { page = 1, pageSize = 50, status, search, sortBy = 'created_at', sortOrder = 'desc' } = options;
    const params = new URLSearchParams({
      matter_id: matterId,
      page,
      page_size: pageSize,
      sort_by: sortBy,
      sort_order: sortOrder
    });
    if (status) params.append('status', status);
    if (search) params.append('search', search);
    return this.get(`/api/v1/storage/files?${params}`);
  }

  /**
   * Get orphaned files for a matter (files in MinIO but not in documents table)
   * @param {string} matterId - The matter ID
   * @returns {Promise<Object>} Orphaned files list
   */
  async getOrphanedFiles(matterId) {
    return this.get(`/api/v1/files/orphaned/${matterId}`);
  }

  /**
   * Get every task on a matter. The route pages (50 by default, at most 100
   * a page); the Board places each task in a column and counts them, so it
   * needs them all: the first page names the page count, the rest are read
   * at most 3 at a time, and the tasks are joined in page order.
   * @param {string} matterId - The matter ID
   * @returns {Promise<Object>} the first page's response with `tasks` holding every page's tasks
   */
  async getMatterTasks(matterId) {
    const base = `/api/v1/matters/${matterId}/tasks?limit=100`;
    const first = await this.get(`${base}&page=1`);
    const tasks = Array.isArray(first && first.tasks) ? first.tasks.slice() : [];
    const totalPages = Math.min(Number(first && first.pagination && first.pagination.total_pages) || 1, 50);
    const pages = [];
    let nextPage = 2;
    const reader = async () => {
      while (nextPage <= totalPages) {
        const page = nextPage++;
        pages[page] = await this.get(`${base}&page=${page}`);
      }
    };
    await Promise.all([reader(), reader(), reader()]);
    for (let page = 2; page <= totalPages; page += 1) {
      if (pages[page] && Array.isArray(pages[page].tasks)) tasks.push(...pages[page].tasks);
    }
    return { ...first, tasks };
  }

  async getMyTasks(filters = {}) {
    const params = new URLSearchParams(filters);
    const query = params.toString();
    return this.get(`/api/v1/tasks/my${query ? `?${query}` : ''}`);
  }

  /**
   * Get connector data for a matter (Connected Data tab)
   * @param {string} matterId - The matter ID
   * @param {Object} options - Filter options
   * @param {string[]} options.entity_types - Filter by entity types
   * @param {number} options.min_confidence - Minimum match confidence (0-100)
   * @returns {Promise<Object>} Connector data grouped by entity type
   */
  async getMatterConnectorData(matterId, options = {}) {
    const params = new URLSearchParams();
    if (options.entity_types) {
      params.append('entity_types', Array.isArray(options.entity_types) ? options.entity_types.join(',') : options.entity_types);
    }
    if (options.min_confidence !== undefined) {
      params.append('min_confidence', options.min_confidence);
    }
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.get(`/api/v1/matters/${matterId}/connector-data${query}`);
  }

  /**
   * Get generic import insights for a workspace.
   * @param {string} matterId - The workspace/matter ID
   * @param {Object} options - Limit options
   * @returns {Promise<Object>} Import insight rollup
   */
  async getMatterImportInsights(matterId, options = {}) {
    const params = new URLSearchParams();
    if (options.recentLimit) params.append('recentLimit', options.recentLimit);
    if (options.promotedLimit) params.append('promotedLimit', options.promotedLimit);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.get(`/api/v1/matters/${encodeURIComponent(matterId)}/imports/insights${query}`);
  }

  /**
   * Get Growth Engine rollup for a workspace.
   * @param {string} matterId - The workspace/matter ID
   * @param {Object} options - Limit options
   * @returns {Promise<Object>} Growth Engine rollup
   */
  async getMatterGrowthEngineRollup(matterId, options = {}) {
    const params = new URLSearchParams();
    if (options.recentLimit) params.append('recentLimit', options.recentLimit);
    if (options.promotedLimit) params.append('promotedLimit', options.promotedLimit);
    if (options.signalLimit) params.append('signalLimit', options.signalLimit);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.get(`/api/v1/matters/${encodeURIComponent(matterId)}/growth-engine/rollup${query}`);
  }

  /**
   * Get pending connector matches requiring user review
   * @param {string} matterId - The matter ID
   * @param {Object} options - Query options (page, limit, status, entity_type, sort, order, search)
   * @returns {Promise<Object>} Pending matches with pagination
   */
  async getMatterPendingMatches(matterId, options = {}) {
    const params = new URLSearchParams();
    if (options.page) params.append('page', options.page);
    if (options.limit) params.append('limit', options.limit);
    if (options.status) params.append('status', options.status);
    if (options.entity_type) params.append('entity_type', options.entity_type);
    if (options.sort) params.append('sort', options.sort);
    if (options.order) params.append('order', options.order);
    if (options.search) params.append('search', options.search);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.get(`/api/v1/matters/${matterId}/pending-matches${query}`);
  }

  /**
   * Approve a pending connector match
   * @param {string} matterId - The matter ID
   * @param {string} matchId - The pending match ID
   * @returns {Promise<Object>} Approval result
   */
  async approvePendingMatch(matterId, matchId) {
    return this.post(`/api/v1/matters/${matterId}/pending-matches/${matchId}/approve`, {});
  }

  /**
   * Decline a pending connector match
   * @param {string} matterId - The matter ID
   * @param {string} matchId - The pending match ID
   * @param {string} reason - Optional reason for declining
   * @returns {Promise<Object>} Decline result
   */
  async declinePendingMatch(matterId, matchId, reason = null) {
    return this.post(`/api/v1/matters/${matterId}/pending-matches/${matchId}/decline`, { reason });
  }

  /**
   * Search available connector data for manual linking
   * @param {string} matterId - The matter ID
   * @param {Object} options - Search options (search, entity_type, connector_id, page, limit)
   * @returns {Promise<Object>} Search results with pagination
   */
  async searchConnectorDataForLinking(matterId, options = {}) {
    const params = new URLSearchParams();
    if (options.search) params.append('search', options.search);
    if (options.entity_type) params.append('entity_type', options.entity_type);
    if (options.connector_id) params.append('connector_id', options.connector_id);
    if (options.page) params.append('page', options.page);
    if (options.limit) params.append('limit', options.limit);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.get(`/api/v1/matters/${matterId}/search-connector-data${query}`);
  }

  /**
   * Manually link connector data to a matter
   * @param {string} matterId - The matter ID
   * @param {string} connectorDataId - The connector data ID to link
   * @returns {Promise<Object>} Link result
   */
  async linkConnectorDataToMatter(matterId, connectorDataId) {
    return this.post(`/api/v1/matters/${matterId}/link-connector-data`, {
      connector_data_id: connectorDataId
    });
  }

  /**
   * Unlink connector data from a matter
   * @param {string} matterId - The matter ID
   * @param {string} connectorDataId - The connector data ID to unlink
   * @returns {Promise<Object>} Unlink result
   */
  async unlinkConnectorDataFromMatter(matterId, connectorDataId) {
    return this.delete(`/api/v1/matters/${matterId}/link-connector-data/${connectorDataId}`);
  }

  /**
   * Create a LANA-native task for a matter
   * @param {string} matterId - The matter ID
   * @param {Object} taskData - Task data (title, description, notes, priority, due_date, assigned_to_user_id)
   * @returns {Promise<Object>} Created task
   */
  async createTask(matterId, taskData) {
    return this.post(`/api/v1/matters/${matterId}/tasks`, taskData);
  }

  /**
   * List subtasks. Supports page, limit, sort (name, created_at, updated_at,
   * due_date, status, priority), order (asc, desc), status, parent_task_id,
   * assigned_to, priority and search.
   * @param {Object} params - query filters
   * @returns {Promise<Object>} { data, metadata: { page, limit, total, totalPages } }
   */
  async listSubtasks(params = {}) {
    const query = new URLSearchParams();
    Object.keys(params).forEach((key) => {
      if (params[key] !== undefined && params[key] !== null && params[key] !== '') query.set(key, String(params[key]));
    });
    return this.get(`/api/v1/subtasks?${query.toString()}`);
  }

  /**
   * Add a subtask under a task the caller can see.
   * @param {Object} subtask - { name, parent_task_id, description?, status? }
   */
  async createSubtask(subtask) {
    return this.post('/api/v1/subtasks', subtask);
  }

  /**
   * Update a subtask (e.g. { status: 'completed' } or { status: 'pending' }).
   */
  async updateSubtask(subtaskId, updates) {
    return this.patch(`/api/v1/subtasks/${encodeURIComponent(subtaskId)}`, updates);
  }

  /**
   * Add the LANA-suggested subtasks the person chose (positions in the
   * task's stored suggestion list). An empty list dismisses them.
   */
  async reviewTaskSuggestions(taskId, accept) {
    return this.post(`/api/v1/tasks/${encodeURIComponent(taskId)}/suggestions/review`, { accept: accept || [] });
  }

  /**
   * Get the server-owned matter/workspace state projection
   * @param {string} matterId - The matter ID
   * @param {Object} options - Optional view/persist/cache controls
   * @returns {Promise<Object>} Workspace state response
   */
  async getMatterWorkspaceState(matterId, options = {}) {
    var params = new URLSearchParams();
    if (options.view) params.append('view', options.view);
    if (options.persist) params.append('persist', 'true');
    if (options.bustCache) params.append('_t', String(LanaTime.nowMs()));
    var query = params.toString();
    return this.get(`/api/v1/matters/${matterId}/workspace-state${query ? '?' + query : ''}`);
  }

  /**
   * Update a LANA-native task
   * @param {string} taskId - The task ID
   * @param {Object} updates - Task updates (title, description, notes, status, priority, due_date, assigned_to_user_id)
   * @returns {Promise<Object>} Updated task
   */
  /**
   * What assigning a task on this matter to this person does about their
   * access: whether saving also shares the matter with them, and whether the
   * caller may (js/shared/task-assignee-access.js words it).
   * @param {string} matterId
   * @param {string} userId
   * @returns {Promise<Object>} { status, data: { share_needed, can_assign, user_name, notice } }
   */
  async getTaskAssigneeAccess(matterId, userId) {
    return this.get(`/api/v1/matters/${encodeURIComponent(matterId)}/tasks/assignee-access?user_id=${encodeURIComponent(userId)}`);
  }

  async updateTask(taskId, updates) {
    return this.patch(`/api/v1/matters/tasks/${taskId}`, updates);
  }

  // Task panel: labels, parent picker, checklist, attachments, watching, history.
  async getTaskLabels(query = '') {
    return this.get(`/api/v1/tasks/labels?q=${encodeURIComponent(query)}`);
  }

  async getTaskParentOptions(taskId, query = '', includeDone = false) {
    return this.get(`/api/v1/tasks/${encodeURIComponent(taskId)}/parent-options?q=${encodeURIComponent(query)}&include_done=${includeDone ? 'true' : 'false'}`);
  }

  async addTaskChecklistItem(taskId, title) {
    return this.post(`/api/v1/tasks/${encodeURIComponent(taskId)}/checklist`, { title });
  }

  async updateTaskChecklistItem(taskId, itemId, changes) {
    return this.patch(`/api/v1/tasks/${encodeURIComponent(taskId)}/checklist/${encodeURIComponent(itemId)}`, changes);
  }

  async deleteTaskChecklistItem(taskId, itemId) {
    return this.delete(`/api/v1/tasks/${encodeURIComponent(taskId)}/checklist/${encodeURIComponent(itemId)}`);
  }

  async attachTaskDocument(taskId, documentId) {
    return this.post(`/api/v1/tasks/${encodeURIComponent(taskId)}/attachments`, { document_id: documentId });
  }

  async removeTaskAttachment(taskId, attachmentId) {
    return this.delete(`/api/v1/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(attachmentId)}`);
  }

  async watchTask(taskId) {
    return this.post(`/api/v1/tasks/${encodeURIComponent(taskId)}/watch`, {});
  }

  async unwatchTask(taskId) {
    return this.delete(`/api/v1/tasks/${encodeURIComponent(taskId)}/watch`);
  }

  async getTaskHistory(taskId) {
    return this.get(`/api/v1/tasks/${encodeURIComponent(taskId)}/history`);
  }

  /**
   * Quick complete a LANA-native task
   * @param {string} taskId - The task ID
   * @param {Object} payload - Optional closeout/commentary payload
   * @returns {Promise<Object>} Completed task
   */
  async completeTask(taskId, payload = {}) {
    return this.patch(`/api/v1/matters/tasks/${taskId}/complete`, payload || {});
  }

  /**
   * Delete a LANA-native task (soft delete)
   * @param {string} taskId - The task ID
   * @returns {Promise<Object>} Deletion response
   */
  async deleteTask(taskId) {
    return this.delete(`/api/v1/matters/tasks/${taskId}`);
  }

  // ============================================================================
  // Matter Contacts API (Shadow Table)
  // ============================================================================

  /**
   * Create a contact for a matter
   * @param {string} matterId - The matter ID
   * @param {Object} contactData - Contact data (first_name, last_name, display_name, email, phone_mobile, phone_work, contact_type)
   * @returns {Promise<Object>} Created contact
   */
  async createContact(matterId, contactData) {
    return this.post(`/api/v1/matters/${matterId}/contacts`, contactData);
  }

  /**
   * Search contacts across the organization
   * @param {string} query - Search query (min 2 chars)
   * @param {string} excludeMatterId - Optional matter ID to exclude already-linked contacts
   * @param {number} limit - Max results (default 20)
   * @returns {Promise<Object>} { contacts: [...], total: N }
   */
  async searchContacts(query, excludeMatterId = null, limit = 20) {
    let url = `/api/v1/contacts/search?q=${encodeURIComponent(query)}&limit=${limit}`;
    if (excludeMatterId) {
      url += `&exclude_matter_id=${encodeURIComponent(excludeMatterId)}`;
    }
    return this.get(url);
  }

  /**
   * Link an existing contact to a matter
   * @param {string} matterId - The matter ID
   * @param {string} contactId - The contact UUID to link
   * @param {string} role - Role in this matter (e.g., 'client', 'participant')
   * @returns {Promise<Object>} Link record
   */
  async linkContactToMatter(matterId, contactId, role = 'participant') {
    return this.post(`/api/v1/matters/${matterId}/contacts/link`, {
      contact_id: contactId,
      role
    });
  }

  /**
   * Unlink a contact from a matter (removes association, not the contact)
   * @param {string} matterId - The matter ID
   * @param {string} contactId - The contact UUID to unlink
   * @returns {Promise<Object>} Success response
   */
  async unlinkContactFromMatter(matterId, contactId) {
    return this.delete(`/api/v1/matters/${matterId}/contacts/${contactId}/unlink`);
  }

  /**
   * Get available contact roles
   * @returns {Promise<Object>} { roles: [...] }
   */
  async getContactRoles() {
    return this.get('/api/v1/contacts/roles');
  }

  // ============================================================================
  // Matter Comments API (Collaboration Feed)
  // ============================================================================

  /**
   * Get comments for a matter
   * @param {string} matterId - The matter ID
   * @param {Object} options - Query options (limit, offset, sort, filter)
   * @returns {Promise<Object>} Comments response
   */
  async getComments(matterId, options = {}) {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.append('limit', options.limit);
    if (options.offset !== undefined) params.append('offset', options.offset);
    if (options.sort) params.append('sort', options.sort);
    if (options.filter) params.append('filter', options.filter);

    const queryString = params.toString();
    const endpoint = `/api/v1/matters/${matterId}/comments${queryString ? '?' + queryString : ''}`;

    return this.get(endpoint);
  }

  /**
   * Get users who can be mentioned in a matter
   * @param {string} matterId - The matter ID
   * @returns {Promise<Object>} Mentionable users response
   */
  async getMentionableUsers(matterId) {
    return this.get(`/api/v1/matters/${matterId}/mentionable-users`);
  }

  /**
   * Create a comment on a matter
   * @param {string} matterId - The matter ID
   * @param {Object} data - Comment data (content, mentions, referenced_document_ids)
   * @returns {Promise<Object>} Created comment
   */
  async createComment(matterId, data) {
    return this.post(`/api/v1/matters/${matterId}/comments`, data);
  }

  /**
   * Get comments for any resource via the generic comments service
   * @param {string} resourceType - Resource type (document, matter, task, note)
   * @param {string} resourceId - The resource UUID
   * @param {Object} options - Query options (limit, cursor, include_replies)
   * @returns {Promise<Object>} Comments response ({ comments, total, hasMore })
   */
  async getResourceComments(resourceType, resourceId, options = {}) {
    const params = new URLSearchParams();
    params.append('resource_type', resourceType);
    params.append('resource_id', resourceId);
    if (options.limit !== undefined) params.append('limit', options.limit);
    if (options.cursor) params.append('cursor', options.cursor);
    if (options.include_replies !== undefined) params.append('include_replies', String(options.include_replies));
    return this.get(`/api/v1/comments?${params.toString()}`);
  }

  /**
   * Create a comment on any resource via the generic comments service
   * @param {string} resourceType - Resource type (document, matter, task, note)
   * @param {string} resourceId - The resource UUID
   * @param {Object} data - Comment data (content, mentions, parent_id)
   * @returns {Promise<Object>} Created comment
   */
  async createResourceComment(resourceType, resourceId, data) {
    return this.post('/api/v1/comments', { resource_type: resourceType, resource_id: resourceId, ...data });
  }

  /**
   * Like a comment for the current user (idempotent)
   * @param {string} commentId - The comment ID
   * @returns {Promise<Object>} { comment_id, liked, like_count }
   */
  async likeComment(commentId) {
    return this.post(`/api/v1/comments/${commentId}/like`);
  }

  /**
   * Remove the current user's like from a comment (idempotent)
   * @param {string} commentId - The comment ID
   * @returns {Promise<Object>} { comment_id, liked, like_count }
   */
  async unlikeComment(commentId) {
    return this.delete(`/api/v1/comments/${commentId}/like`);
  }

  /**
   * Reply to a comment
   * @param {string} commentId - The parent comment ID
   * @param {Object} data - Reply data (content, mentions)
   * @returns {Promise<Object>} Created reply
   */
  async replyToComment(commentId, data) {
    return this.post(`/api/v1/comments/${commentId}/reply`, data);
  }

  /**
   * Update a comment
   * @param {string} commentId - The comment ID
   * @param {Object} data - Updated data (content)
   * @returns {Promise<Object>} Updated comment
   */
  async updateComment(commentId, data) {
    return this.put(`/api/v1/comments/${commentId}`, data);
  }

  /**
   * Delete a comment (soft delete)
   * @param {string} commentId - The comment ID
   * @returns {Promise<Object>} Deletion result
   */
  async deleteComment(commentId) {
    return this.delete(`/api/v1/comments/${commentId}`);
  }

  /**
   * Pin a comment to the top of the matter feed
   * @param {string} commentId - The comment ID
   * @returns {Promise<Object>} Pin result
   */
  async pinComment(commentId) {
    return this.post(`/api/v1/matters/comments/${commentId}/pin`);
  }

  /**
   * Unpin a comment
   * @param {string} commentId - The comment ID
   * @returns {Promise<Object>} Unpin result
   */
  async unpinComment(commentId) {
    return this.delete(`/api/v1/matters/comments/${commentId}/pin`);
  }

  /**
   * Get notifications for the current user
   * @param {Object} options - Query options (read, limit, sort)
   * @returns {Promise<Object>} Notifications response
   */
  async getNotifications(options = {}) {
    const params = new URLSearchParams();
    if (options.read !== undefined) params.append('read', options.read);
    if (options.unread_only !== undefined) params.append('unread_only', options.unread_only);
    if (options.limit) params.append('limit', options.limit);
    if (options.offset) params.append('offset', options.offset);
    if (options.sort) params.append('sort', options.sort);
    if (options.type) params.append('type', options.type);

    const queryString = params.toString();
    const endpoint = `/api/v1/notifications${queryString ? '?' + queryString : ''}`;

    return this.get(endpoint);
  }

  /**
   * Get unread notification count
   * @returns {Promise<Object>} Notification count
   */
  async getNotificationCount() {
    return this.get('/api/v1/notifications/count');
  }

  /**
   * Mark a notification as read
   * @param {string} notificationId - The notification ID
   * @returns {Promise<Object>} Update result
   */
  async markNotificationRead(notificationId) {
    return this.post(`/api/v1/notifications/${notificationId}/read`);
  }

  async getNotificationTypes() {
    return this.get('/api/v1/notifications/types');
  }

  /**
   * Mark all notifications as read
   * @returns {Promise<Object>} Update result
   */
  async markAllNotificationsRead() {
    return this.put('/api/v1/notifications/read-all');
  }

  /**
   * Assign an orphaned file to a matter (create documents table entry)
   * @param {Object} fileData - File assignment data
   * @returns {Promise<Object>} Assignment result
   */
  async assignOrphanedFile(fileData) {
    return this.post('/api/v1/files/orphaned/assign', fileData);
  }

  /**
   * Get file metadata
   * @param {string} fileId - The file ID
   * @param {string} matterId - The matter ID
   * @returns {Promise<Object>} File metadata
   */
  async getFileMetadata(fileId, matterId) {
    return this.get(`/api/v1/storage/files/${fileId}?matter_id=${matterId}`);
  }

  /**
   * Delete a file through the V2 file endpoint.
   * @param {string} documentId - The document ID
   * @returns {Promise<Object>} Deletion result
   */
  async deleteDocument(documentId, options) {
    const hard = !!(options && options.hard);
    const path = `/api/v1/storage/files/${documentId}` + (hard ? '/permanent' : '');
    return this.delete(path);
  }

  /**
   * Replace a document by adding a new file version.
   * Triggers re-vectorization automatically
   * @param {string} documentId - The document ID to replace
   * @param {File} file - The new file to upload
   * @param {Function} onProgress - Optional progress callback
   * @returns {Promise<Object>} Update result
   */
  async replaceDocument(documentId, file, onProgress = null) {
    const formData = new FormData();
    formData.append('file', file);

    return this.post(`/api/v1/storage/files/${documentId}/versions`, formData, {
      onUploadProgress: onProgress ? (progressEvent) => {
        const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
        onProgress(percentCompleted);
      } : undefined
    });
  }

  /**
   * Get download URL for a file
   * @param {string} fileId - The file ID
   * @param {string} matterId - The matter ID
   * @returns {string} Download URL
   */
  getFileDownloadUrl(fileId, matterId) {
    return `${this.baseUrl}/api/v1/storage/files/${fileId}/download?matter_id=${matterId}`;
  }

  /**
   * Get view URL for a file (inline display in browser)
   * @param {string} fileId - The file ID
   * @param {string} matterId - The matter ID
   * @returns {string} View URL
   */
  getFileViewUrl(fileId, matterId) {
    return `${this.baseUrl}/api/v1/storage/files/${fileId}/view?matter_id=${matterId}`;
  }

  // ============================================================
  // Audit
  // ============================================================
  async getAuditLogs(page = 1, pageSize = 50, filters = {}) {
    const offset = (page - 1) * pageSize;
    const params = new URLSearchParams({ limit: pageSize, offset: offset, ...filters });
    return this.get(`/api/v1/audit/logs?${params}`);
  }

  async queryAuditLogs(query) {
    return this.post('/api/v1/audit/query', query);
  }

  async getAuditEventTypes() {
    return this.get('/api/v1/audit/event-types');
  }

  async getAuditStatistics(startDate, endDate) {
    const params = new URLSearchParams();
    if (startDate) params.set('date_range_start', startDate);
    if (endDate) params.set('date_range_end', endDate);
    return this.get(`/api/v1/audit/statistics?${params}`);
  }

  async exportAuditLogs(format = 'csv', filters = {}) {
    return this.post('/api/v1/audit/export', { format, ...filters });
  }

  // ============================================================
  // Traces
  // ============================================================
  async getTraceById(traceId) {
    return this.get(`/api/v1/traces/${traceId}`);
  }

  async getTraces(options = {}) {
    const params = new URLSearchParams();
    Object.entries(options).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, value);
      }
    });
    const query = params.toString();
    return this.get(`/api/v1/traces${query ? '?' + query : ''}`);
  }

  async getConversationTraces(conversationId, limit = 50, offset = 0) {
    const params = new URLSearchParams({ limit, offset });
    return this.get(`/api/v1/conversations/${conversationId}/traces?${params}`);
  }

  async getMessageTrace(messageId) {
    return this.get(`/api/v1/messages/${messageId}/trace`);
  }

  // ============================================================
  // Health & System
  // ============================================================
  async getHealthSummary() {
    return this.get('/api/v1/admin/health/summary');
  }

  async getHealthServices() {
    return this.get('/api/v1/admin/health/services');
  }

  async getHealthMetrics() {
    return this.get('/api/v1/admin/health/metrics');
  }

  // ============================================================
  // Backend updates (admin only)
  // ============================================================
  // Is a backend update available for THIS box? Returns
  // { data: { update_available, current_version, latest_version, mandatory,
  //           release_notes, delivery_mode, can_apply }, metadata }.
  async getSystemUpdateStatus() {
    return this.get('/api/v1/system/update/status');
  }

  // Trigger the update (system_admin/org_admin). For a cloud box this relays a
  // re-provision onto the pinned image (the pod restarts); for on-prem it self-
  // updates. Returns { data: { started, mode, target_version, ... }, metadata }.
  async applySystemUpdate() {
    return this.post('/api/v1/system/update/apply', {});
  }

  // ============================================================
  // Plugins
  // ============================================================
  async getPlugins() {
    return this.get('/api/v1/plugins');
  }

  async getInstalledPlugins() {
    return this.get('/api/v1/plugins/installed');
  }

  async getMarketplacePlugins(search = '', category = '', limit = 50) {
    const params = new URLSearchParams({ limit });
    if (search) params.set('search', search);
    if (category) params.set('category', category);
    return this.get(`/api/v1/plugins/marketplace?${params}`);
  }

  async installPlugin(name, version, config = {}) {
    return this.post('/api/v1/plugins/install', { name, version, config });
  }

  async getPlugin(pluginId) {
    return this.get(`/api/v1/plugins/${pluginId}`);
  }

  async updatePlugin(pluginId, data) {
    return this.put(`/api/v1/plugins/${pluginId}`, data);
  }

  async startPlugin(pluginId) {
    return this.post(`/api/v1/plugins/${pluginId}/start`);
  }

  async stopPlugin(pluginId) {
    return this.post(`/api/v1/plugins/${pluginId}/stop`);
  }

  async restartPlugin(pluginId) {
    return this.post(`/api/v1/plugins/${pluginId}/restart`);
  }

  async uninstallPlugin(pluginId) {
    return this.delete(`/api/v1/plugins/${pluginId}`);
  }

  // ============================================================
  // User Connections
  // ============================================================
  async getUserConnections() {
    return this.get('/api/v1/me/connections');
  }

  // The server computes the OAuth redirect URI. redirectUri is optional and only
  // forwarded when a caller explicitly supplies one.
  async connectUserConnection(connectorId, redirectUri) {
    const payload = {};
    if (redirectUri) payload.redirect_uri = redirectUri;
    return this.post(`/api/v1/me/connections/${encodeURIComponent(connectorId)}/connect`, payload);
  }

  // data carries the OAuth code and state. redirect_uri is optional and only sent
  // when a caller explicitly includes it.
  async completeUserConnection(connectorId, data) {
    return this.post(`/api/v1/me/connections/${encodeURIComponent(connectorId)}/complete`, data || {});
  }

  async disconnectUserConnection(sourceId) {
    return this.delete(`/api/v1/me/connections/${encodeURIComponent(sourceId)}/disconnect`);
  }

  async syncUserConnection(sourceId) {
    return this.post(`/api/v1/me/connections/${encodeURIComponent(sourceId)}/sync`, {});
  }

  async updateUserConnectionSyncSettings(sourceId, settings) {
    return this.patch(`/api/v1/me/connections/${encodeURIComponent(sourceId)}/sync-settings`, settings || {});
  }

  async getUserConnectionData(sourceId, params = {}) {
    const query = new URLSearchParams();
    if (params.page) query.set('page', params.page);
    if (params.limit) query.set('limit', params.limit);
    if (params.entity_type) query.set('entity_type', params.entity_type);
    if (params.q) query.set('q', params.q);
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return this.get(`/api/v1/me/connections/${encodeURIComponent(sourceId)}/data${suffix}`);
  }

  async deleteUserConnectionData(sourceId) {
    return this.delete(`/api/v1/me/connections/${encodeURIComponent(sourceId)}/data`);
  }

  // ============================================================
  // User Profile & Preferences
  // ============================================================
  async getProfile() {
    if (!this.user?.id) throw new Error('Not logged in');
    return this.get('/api/v1/users/me/profile');
  }

  async updateProfile(data) {
    if (!this.user?.id) throw new Error('Not logged in');
    return this.request('PATCH', '/api/v1/users/me/profile', data);
  }

  async getPersonalization() {
    if (!this.user?.id) throw new Error('Not logged in');
    return this.get('/api/v1/users/me/personalization');
  }

  async updatePersonalization(updates) {
    if (!this.user?.id) throw new Error('Not logged in');
    return this.request('PATCH', '/api/v1/users/me/personalization', updates);
  }

  async listMemoryRecords(params = {}) {
    if (!this.user?.id) throw new Error('Not logged in');
    const query = new URLSearchParams();
    Object.keys(params || {}).forEach((key) => {
      const value = params[key];
      if (value !== undefined && value !== null && value !== '') {
        query.set(key, String(value));
      }
    });
    const queryString = query.toString();
    return this.get('/api/v1/memory/v2/records' + (queryString ? '?' + queryString : ''));
  }

  async deleteMemoryRecord(recordId, params = {}) {
    if (!this.user?.id) throw new Error('Not logged in');
    if (!recordId) throw new Error('Memory record ID is required');
    const query = new URLSearchParams();
    if (params.matter_id) query.set('matter_id', String(params.matter_id));
    const queryString = query.toString();
    return this.delete('/api/v1/memory/v2/records/' + encodeURIComponent(recordId) + (queryString ? '?' + queryString : ''));
  }

  async deleteMemoryRecords(recordIds, params = {}) {
    if (!this.user?.id) throw new Error('Not logged in');
    const ids = Array.isArray(recordIds) ? recordIds.filter(Boolean).map(String) : [];
    if (ids.length === 0) throw new Error('At least one memory record ID is required');
    const query = new URLSearchParams();
    if (params.matter_id) query.set('matter_id', String(params.matter_id));
    const queryString = query.toString();
    return this.delete('/api/v1/memory/v2/records' + (queryString ? '?' + queryString : ''), { record_ids: ids });
  }

  async clearMemoryRecords(params = {}) {
    if (!this.user?.id) throw new Error('Not logged in');
    const query = new URLSearchParams();
    if (params.matter_id) query.set('matter_id', String(params.matter_id));
    const queryString = query.toString();
    return this.delete('/api/v1/memory/v2/records' + (queryString ? '?' + queryString : ''), { clear_all: true });
  }

  async getPreferences() {
    if (!this.user?.id) throw new Error('Not logged in');
    return this.get('/api/v1/users/me/preferences');
  }

  async updatePreference(key, value) {
    if (!this.user?.id) throw new Error('Not logged in');
    return this.updatePreferences({ [key]: value });
  }

  async updatePreferences(updates) {
    if (!this.user?.id) throw new Error('Not logged in');
    return this.request('PATCH', '/api/v1/users/me/preferences', updates);
  }

  async getSystemConfig() {
    if (!this.user?.id) throw new Error('Not logged in');
    try {
      return await this.get('/api/v1/system/client-config');
    } catch (error) {
      if (error && (error.status === 404 || error.status === 405)) {
        return this.get('/api/v1/system/config');
      }
      throw error;
    }
  }

  // The client config, fetched once per signed-in user (the chat box reads its
  // message limit from it). A failed fetch is not kept, so the next asks again.
  getClientConfigOnce() {
    const userId = this.user?.id || null;
    if (!this._clientConfigOnce || this._clientConfigOnce.userId !== userId) {
      const promise = this.getSystemConfig().catch((error) => {
        if (this._clientConfigOnce && this._clientConfigOnce.promise === promise) this._clientConfigOnce = null;
        throw error;
      });
      this._clientConfigOnce = { userId, promise };
    }
    return this._clientConfigOnce.promise;
  }

  applyRuntimeConfig(response) {
    const root = response && (response.config || response.data || response);
    const features = root && (root.features || root);
    if (!features || typeof features !== 'object') return window.LanaConfig || {};

    window.LanaConfig = window.LanaConfig || {};
    if (typeof features.mfa_enabled === 'boolean') {
      window.LanaConfig.MFA_ENABLED = features.mfa_enabled;
      this.config.MFA_ENABLED = features.mfa_enabled;
    }
    return window.LanaConfig;
  }

  // ============================================================
  // MFA
  // ============================================================
  isMfaEnabled() {
    return this.config.MFA_ENABLED !== false;
  }

  async getMfaStatus() {
    if (!this.user?.id) throw new Error('Not logged in');
    // Return disabled status if MFA is disabled in config
    if (!this.isMfaEnabled()) {
      return { enabled: false, methods: [], mfa_disabled_by_config: true };
    }
    const result = await this.get('/api/v1/users/me/security');
    const security = result && (result.security || result.data || result);
    const enabled = Boolean(security && (security.mfa_enabled || security.enabled));
    return {
      enabled,
      mfa_enabled: enabled,
      methods: enabled ? ['totp'] : [],
      security: security || {}
    };
  }

  async setupMfa() {
    if (!this.user?.id) throw new Error('Not logged in');
    // Not gated on MFA_ENABLED: an organization that requires MFA sends its
    // users here to enroll whatever this client's config says.
    return this.post('/api/v1/users/me/security/mfa/setup');
  }

  async verifyMfa(token) {
    if (!this.user?.id) throw new Error('Not logged in');
    return this.post('/api/v1/users/me/security/mfa/verify', { code: token });
  }

  async disableMfa(password) {
    if (!this.user?.id) throw new Error('Not logged in');
    if (!this.isMfaEnabled()) {
      throw new Error('MFA is disabled for this deployment');
    }
    const query = password ? '?password=' + encodeURIComponent(password) : '';
    return this.delete('/api/v1/users/me/security/mfa' + query);
  }

  async regenerateMfaBackupCodes() {
    if (!this.user?.id) throw new Error('Not logged in');
    if (!this.isMfaEnabled()) {
      throw new Error('MFA is disabled for this deployment');
    }
    return this.post('/api/v1/users/me/security/mfa/backup-codes/regenerate');
  }

  // ============================================================
  // Organizations
  // ============================================================
  async getOrganizations(page = 1, pageSize = 20) {
    const params = new URLSearchParams({ page, page_size: pageSize });
    return this.get(`/api/v1/admin/organizations?${params}`);
  }

  async getOrganization(orgId) {
    return this.get(`/api/v1/organizations/${orgId}`);
  }

  async getOrganizationStats(orgId) {
    return this.get(`/api/v1/organizations/${orgId}/stats`);
  }

  /**
   * Organization settings, organization admins only (admin:manage_organization).
   * GET -> { settings: { ..., firm_timezone: string|null, firm_timezone_set: boolean } }.
   * A 403 or 404 (not an admin, or an older server) is not logged.
   */
  async getOrganizationSettings(orgId) {
    return this.get(`/api/v1/organizations/${encodeURIComponent(orgId)}/settings`, { quietStatuses: [403, 404] });
  }

  /** PUT a partial settings body, e.g. { firm_timezone: 'America/New_York' } -> { message, settings }. 400 on an unknown zone. */
  async updateOrganizationSettings(orgId, body) {
    return this.put(`/api/v1/organizations/${encodeURIComponent(orgId)}/settings`, body);
  }

  // ============================================================
  // Activity
  // ============================================================
  async getMyActivity(limit = 50, offset = 0) {
    return this.get(`/api/v1/activity/my?limit=${limit}&offset=${offset}`);
  }

  async getMyProductivity(period) {
    const query = period ? `?period=${encodeURIComponent(period)}` : '';
    return this.get(`/api/v1/activity/my/productivity${query}`);
  }

  async getMyConversationUsageSummary() {
    return this.getConversations({
      limit: 1,
      offset: 0,
      sortBy: 'updated_at',
      sortOrder: 'desc'
    });
  }

  async getStorageUsage() {
    try {
      const response = await this.get('/api/v1/storage/usage/me');
      return response && typeof response === 'object'
        ? { ...response, usage_scope: response.usage_scope || 'user' }
        : response;
    } catch (error) {
      if (error && error.status === 404) {
        const response = await this.get('/api/v1/storage/usage');
        return response && typeof response === 'object'
          ? { ...response, usage_scope: response.usage_scope || 'organization' }
          : response;
      }
      throw error;
    }
  }

  async getUserProductivity(userId) {
    return this.get(`/api/v1/activity/user/${userId}/productivity`);
  }

  async getOrganizationUsers() {
    return this.get(`/api/v1/activity/organization/users`);
  }

  async getOrganizationActivity(limit = 50, offset = 0) {
    return this.get(`/api/v1/activity/feed?limit=${limit}&offset=${offset}`);
  }

  // Alias for backwards compatibility - now uses user's own activity
  async getActivityFeed(limit = 50, offset = 0) {
    return this.getMyActivity(limit, offset);
  }

  // ============================================================
  // Groups
  // ============================================================
  async getGroups() {
    return this.get('/api/v1/groups');
  }

  async createGroup(groupData) {
    return this.post('/api/v1/groups', groupData);
  }

  async getGroup(groupId) {
    return this.get(`/api/v1/groups/${groupId}`);
  }

  async updateGroup(groupId, groupData) {
    return this.put(`/api/v1/groups/${groupId}`, groupData);
  }

  async deleteGroup(groupId) {
    return this.delete(`/api/v1/groups/${groupId}`);
  }

  // ============================================================
  // Notifications
  // ============================================================
  async getNotifications(unreadOnly = false, limit = 20, offset = 0, type = '') {
    const params = new URLSearchParams();
    if (unreadOnly) params.append('unread_only', 'true');
    if (type) params.append('type', type);
    params.append('limit', limit);
    params.append('offset', offset);
    return this.get(`/api/v1/notifications?${params.toString()}`);
  }

  async markNotificationRead(notificationId) {
    return this.post(`/api/v1/notifications/${notificationId}/read`);
  }

  async getNotificationTypes() {
    return this.get('/api/v1/notifications/types');
  }

  async markAllNotificationsRead() {
    // Use POST to bulk mark endpoint
    return this.post('/api/v1/notifications/mark-all-read');
  }

  async getUnreadNotificationCount(options = {}) {
    return this.get('/api/v1/notifications/unread-count', options);
  }

  async getNotificationPreferences() {
    return this.get('/api/v1/notifications/preferences');
  }

  async updateNotificationPreferences(preferences) {
    return this.put('/api/v1/notifications/preferences', preferences);
  }

  async createAdminNotification(type, title, body, actionUrl = null) {
    return this.post('/api/v1/notifications/admin', {
      type,
      title,
      body,
      action_url: actionUrl
    });
  }

  // ============================================================
  // Sessions (Admin)
  // ============================================================
  async getSessions(page = 1, pageSize = 20) {
    const params = new URLSearchParams({ page, page_size: pageSize });
    return this.get(`/api/v1/admin/sessions?${params}`);
  }

  async terminateSession(sessionId) {
    return this.delete(`/api/v1/admin/sessions/${sessionId}`);
  }

  // ============================================================
  // Document Processing (JIT - Just-In-Time)
  // ============================================================

  /**
   * Trigger on-demand processing for a document
   * @param {string} documentId - Document ID
   * @param {string} triggeredBy - 'view' | 'chat_reference' | 'file_drawer'
   * @returns {Promise<Object>}
   */
  async triggerDocumentProcessing(documentId, triggeredBy) {
    return this.post(`/api/v1/storage/files/${documentId}/processing`, {
      triggered_by: triggeredBy
    });
  }

  /**
   * Get document processing status
   * @param {string} documentId - Document ID
   * @returns {Promise<Object>}
   */
  async getDocumentProcessingStatus(documentId) {
    return this.get(`/api/v1/storage/files/${documentId}/processing`);
  }

  /**
   * Poll for document processing completion.
   * Accepts an optional AbortSignal so callers can cancel the loop
   * (e.g., on page navigation).
   *
   * @param {string}      documentId
   * @param {number}      [maxAttempts=60]
   * @param {number}      [intervalMs=2000]
   * @param {AbortSignal} [signal]  — pass to cancel the loop early.
   * @returns {Promise<Object>}
   */
  async pollDocumentProcessing(documentId, maxAttempts = 60, intervalMs = 2000, signal) {
    let attempts = 0;

    while (attempts < maxAttempts) {
      if (signal && signal.aborted) {
        throw new DOMException('Poll aborted', 'AbortError');
      }

      const status = await this.getDocumentProcessingStatus(documentId);

      if (status.stage === 'completed') {
        return status;
      }

      if (status.stage === 'failed') {
        throw new Error(`Document processing failed: ${status.status}`);
      }

      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, intervalMs);
        if (signal) {
          signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Poll aborted', 'AbortError')); }, { once: true });
        }
      });
      attempts++;
    }

    throw new Error('Document processing timeout');
  }

  // ============================================================
  // MCP External Servers (Phase 3)
  // ============================================================
  //
  // ============================================================
  // Auth Helpers
  // ============================================================
  isAuthenticated() {
    return !!this.token;
  }

  isDemoMode() {
    return this.demoMode;
  }

  requireAuth() {
    if (this.demoMode) {
      // Always "authenticated" in demo mode
      return true;
    }
    if (!this.isAuthenticated()) {
      window.location.href = getLoginPath();
      return false;
    }
    return true;
  }

  /**
   * Mark SSE streaming as active to prevent page navigation. Mirrors the
   * write to `Lex.state.isStreaming` (when available) so the LexRouter
   * navigation guard sees a consistent value regardless of which side
   * initiates the streaming. The Lex.state setter no-ops on identical
   * writes so the back-mirror it performs into this method is a safe
   * fixed point — no infinite loop. (Codex review: half-duplex mirror.)
   */
  setStreamingActive() {
    this._streamingActive = true;
    if (typeof window !== 'undefined' && window.Lex && window.Lex.state
        && window.Lex.state.isStreaming !== true) {
      window.Lex.state.isStreaming = true;
    }
  }

  /**
   * Mark SSE streaming as inactive. If a session expiry was deferred
   * while streaming was active, show the modal now. Mirrors to
   * `Lex.state.isStreaming` for the same reason as setStreamingActive.
   */
  setStreamingInactive() {
    this._streamingActive = false;
    if (typeof window !== 'undefined' && window.Lex && window.Lex.state
        && window.Lex.state.isStreaming !== false) {
      window.Lex.state.isStreaming = false;
    }
    if (this._pendingSessionExpired) {
      this._pendingSessionExpired = false;
      this.showSessionExpiredModal();
    }
  }

  /**
   * Get reusable metric catalog definitions for report/dashboard composition.
   * @param {Object} params - Query parameters (namespace, domain, status, executable, limit, offset)
   * @returns {Promise<Object>} Metric catalog payload
   */
  async getMetricCatalog(params = {}) {
    let url = '/api/v1/modules/metric-catalog';
    const queryParts = [];
    if (params.namespace) queryParts.push('namespace=' + encodeURIComponent(params.namespace));
    if (params.domain) queryParts.push('domain=' + encodeURIComponent(params.domain));
    if (params.status) queryParts.push('status=' + encodeURIComponent(params.status));
    if (params.executable !== undefined) queryParts.push('executable=' + encodeURIComponent(String(params.executable)));
    if (params.primaryAudience) queryParts.push('primaryAudience=' + encodeURIComponent(params.primaryAudience));
    if (params.primary_audience) queryParts.push('primary_audience=' + encodeURIComponent(params.primary_audience));
    if (params.entity) queryParts.push('entity=' + encodeURIComponent(params.entity));
    if (params.criteria) queryParts.push('criteria=' + encodeURIComponent(params.criteria));
    if (params.limit) queryParts.push('limit=' + encodeURIComponent(String(params.limit)));
    if (params.offset) queryParts.push('offset=' + encodeURIComponent(String(params.offset)));
    if (params.q) queryParts.push('q=' + encodeURIComponent(params.q));
    if (queryParts.length > 0) url += '?' + queryParts.join('&');
    return this.get(url);
  }

  /**
   * Get computed dashboard metric card data for a dashboard view.
   * @param {Object} params - Query parameters (type, limit, period, metric_keys, parameters)
   * @returns {Promise<Object>} Dashboard metric card payload
   */
  async getDashboardMetricCards(params = {}) {
    let url = '/api/v1/modules/dashboard-metric-cards';
    const queryParts = [];
    if (params.type) queryParts.push('type=' + encodeURIComponent(params.type));
    if (params.limit) queryParts.push('limit=' + encodeURIComponent(String(params.limit)));
    if (params.periodStart) queryParts.push('periodStart=' + encodeURIComponent(params.periodStart));
    if (params.periodEnd) queryParts.push('periodEnd=' + encodeURIComponent(params.periodEnd));
    if (params.compareBy) queryParts.push('compareBy=' + encodeURIComponent(params.compareBy));
    if (params.compareToPrevious !== undefined) queryParts.push('compareToPrevious=' + encodeURIComponent(String(params.compareToPrevious)));
    if (params.compareMode) queryParts.push('compareMode=' + encodeURIComponent(params.compareMode));
    if (params.periodType) queryParts.push('periodType=' + encodeURIComponent(params.periodType));
    if (params.metric_keys) queryParts.push('metric_keys=' + encodeURIComponent(params.metric_keys));
    // A card's control values (a JSON object string); the backend validates them.
    if (params.parameters) queryParts.push('parameters=' + encodeURIComponent(params.parameters));
    if (queryParts.length > 0) url += '?' + queryParts.join('&');
    return this.get(url);
  }

  async getTopMovingMetrics(params = {}, options = {}) {
    let url = '/api/v1/modules/top-moving-metrics';
    const queryParts = [];
    if (params.window) queryParts.push('window=' + encodeURIComponent(params.window));
    if (params.limit) queryParts.push('limit=' + encodeURIComponent(String(params.limit)));
    if (queryParts.length > 0) url += '?' + queryParts.join('&');
    return this.get(url, options);
  }

  async captureMetricSnapshots(data = {}) {
    return this.post('/api/v1/modules/metric-snapshots/capture', data);
  }

  // ── Report objects: the record side panel ──
  // GET /api/v1/report-objects/:object/:id?periodStart&periodEnd -> one shape
  // for every object (person, deal, contact, appointment, message, form_fill,
  // survey_fill). period = { start, end } plain firm days, optional.
  // options: { timeline_limit, timeline_offset } to page a long deal timeline
  // (newest first; the response carries timeline_total).
  async getReportObject(object, id, period, options) {
    const query = new URLSearchParams();
    if (period && period.start) query.set('periodStart', period.start);
    if (period && period.end) query.set('periodEnd', period.end);
    if (options && options.timeline_limit !== undefined) query.set('timeline_limit', String(options.timeline_limit));
    if (options && options.timeline_offset !== undefined) query.set('timeline_offset', String(options.timeline_offset));
    // Deal timeline filters: an event kind, and team or client.
    if (options && options.timeline_event_kind) query.set('timeline_event_kind', String(options.timeline_event_kind));
    if (options && options.timeline_actor) query.set('timeline_actor', String(options.timeline_actor));
    const suffix = query.toString() ? '?' + query.toString() : '';
    return this.get('/api/v1/report-objects/' + encodeURIComponent(object) + '/' + encodeURIComponent(id) + suffix);
  }

  // ── Fix data in LANA (fixes stay in LANA; syncs never undo them) ──
  // POST { fields: [{ standard_key|field_key, value }], outcome?: { status, decided_on } }
  // Responses: { record, refresh: { queued, expected_within_seconds } }.
  async createCorrection(dataId, body) {
    return this.post('/api/v1/connected-data/' + encodeURIComponent(dataId) + '/corrections', body || {});
  }

  async updateCorrection(dataId, annotationId, body) {
    return this.put('/api/v1/connected-data/' + encodeURIComponent(dataId) + '/corrections/' + encodeURIComponent(annotationId), body || {});
  }

  async deleteCorrection(dataId, annotationId) {
    return this.delete('/api/v1/connected-data/' + encodeURIComponent(dataId) + '/corrections/' + encodeURIComponent(annotationId));
  }

  // keep: 'lana' | 'source'
  async resolveConflict(dataId, flagId, keep) {
    return this.post('/api/v1/connected-data/' + encodeURIComponent(dataId) + '/conflicts/' + encodeURIComponent(flagId) + '/resolve', { keep: keep });
  }

  // ── Mappings (Settings > Mappings): source values to governed keys ──
  // GET /api/v1/mappings/summary -> per vocabulary { mapped_records, unmapped_records, unmapped_values }
  // options.quietStatuses: statuses the caller handles itself (setup-banner.js).
  async getMappingSummary(options) {
    return this.get('/api/v1/mappings/summary', options || {});
  }

  // The firm's matter types: { configured, matter_types: [{ key, label,
  // service_offering_key, connector_ids }] } (matters:read).
  async getMatterTypes(options) {
    return this.get('/api/v1/matter-intake/matter-types', options || {});
  }

  // Feature switches for this firm (js/shared/feature-flags.js caches them).
  async getFeatures(options) {
    return this.get('/api/v1/config/features', options || {});
  }

  // ── Engagement letters (every firm). Views: js/shared/engagement-letters.js.
  async scanTemplate(matterId, documentId, body) {
    return this.post('/api/v1/matters/' + encodeURIComponent(matterId) + '/documents/' + encodeURIComponent(documentId) + '/template/scan', body || {});
  }

  async getFieldMapVersions(templateId) {
    return this.get('/api/v1/document-templates/fill/' + encodeURIComponent(templateId) + '/field-maps');
  }

  // version: a number or 'latest'.
  async getFieldMap(templateId, version) {
    return this.get('/api/v1/document-templates/fill/' + encodeURIComponent(templateId) + '/field-maps/' + encodeURIComponent(version === undefined ? 'latest' : version));
  }

  async saveFieldMap(templateId, body) {
    return this.post('/api/v1/document-templates/fill/' + encodeURIComponent(templateId) + '/field-maps', body);
  }

  async getEngagementLetters(matterId, options) {
    return this.get('/api/v1/matters/' + encodeURIComponent(matterId) + '/engagement-letters', options || {});
  }

  // 201 new draft / 200 already drafted ({ success, data: { ...letter, created, missing_count } }).
  async createEngagementLetter(matterId, body) {
    return this.post('/api/v1/matters/' + encodeURIComponent(matterId) + '/engagement-letters', body);
  }

  // Firm Word templates (rows carry is_template) for the draft picker.
  // { setUpOnly: true } lists only templates with a field map (non-admins).
  async getLetterTemplates(options) {
    const setUpOnly = options && options.setUpOnly ? '&has_field_map=true' : '';
    return this.get('/api/v1/storage/library/files?is_template=true&extensions=docx' + setUpOnly + '&page=1&page_size=100&sort_by=updated_at&sort_order=desc');
  }

  async saveEngagementLetterValues(matterId, letterId, body) {
    return this.put('/api/v1/matters/' + encodeURIComponent(matterId) + '/engagement-letters/' + encodeURIComponent(letterId) + '/values', body);
  }

  async linkSignedEngagementLetter(matterId, letterId, documentId) {
    return this.post('/api/v1/matters/' + encodeURIComponent(matterId) + '/engagement-letters/' + encodeURIComponent(letterId) + '/signed', { document_id: documentId });
  }

  // Send the letter's draft to the client (a client share; defaults: comment on,
  // sign on, suggest off). Body as createClientShare. Sets the letter to sent.
  async sendEngagementLetter(matterId, letterId, body, opts) {
    return this.post('/api/v1/matters/' + encodeURIComponent(matterId) + '/engagement-letters/' + encodeURIComponent(letterId) + '/send', body || {}, this.clientShareSendOptions(opts));
  }

  // ── Reusable work outputs (E6 f): an agent's or automation's output opened,
  // attached to a task, saved to Documents, shared in the firm, or reused in
  // another agent or automation. The server decides approval and access.
  // Every write needs one Idempotency-Key per user action (reused when that
  // action is tried again), so a retry returns the first result.
  workOutputWriteOptions(idempotencyKey) {
    if (!idempotencyKey) throw new Error('This write needs an Idempotency-Key, one per user action.');
    return { headers: { 'Idempotency-Key': idempotencyKey } };
  }

  async resolveWorkOutput(reference) {
    return this.post('/api/v1/work-outputs/resolve', { reference }, {});
  }

  async attachWorkOutputToTask(reference, taskId, idempotencyKey) {
    const options = this.workOutputWriteOptions(idempotencyKey);
    return this.post('/api/v1/work-outputs/attach-to-task', { reference, task_id: taskId }, options);
  }

  async saveWorkOutput(reference, idempotencyKey) {
    const options = this.workOutputWriteOptions(idempotencyKey);
    return this.post('/api/v1/work-outputs/save', { reference }, options);
  }

  async shareWorkOutput(reference, recipientUserId, idempotencyKey) {
    const options = this.workOutputWriteOptions(idempotencyKey);
    return this.post('/api/v1/work-outputs/share', { reference, recipient_user_id: recipientUserId }, options);
  }

  async startAgentRunWithOutput(agentSlug, matterId, outputRef, idempotencyKey) {
    const options = this.workOutputWriteOptions(idempotencyKey);
    return this.post(`/api/v1/agents/${encodeURIComponent(agentSlug)}/runs`, { matter_id: matterId, output_ref: outputRef }, options);
  }

  async executeMatterAutomationWithOutput(matterId, automationId, outputRef, idempotencyKey) {
    const options = this.workOutputWriteOptions(idempotencyKey);
    return this.post(`/api/v1/matters/${encodeURIComponent(matterId)}/automations/${encodeURIComponent(automationId)}/execute`, { output_ref: outputRef }, options);
  }

  // Calls that send to a client wait up to 180 s (Chef converts the document
  // and uploads it before answering) and carry an Idempotency-Key, so a retry
  // of the same action never sends twice. opts.idempotencyKey: one key per
  // user action, reused when that action is tried again.
  clientShareSendOptions(opts) {
    const key = (opts && opts.idempotencyKey)
      || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(16).slice(2));
    return { timeout: ApiClient.CLIENT_SHARE_SEND_TIMEOUT_MS, headers: { 'Idempotency-Key': key } };
  }

  // ── Send to client (client shares through the encrypted relay). Views:
  // js/shared/client-share.js; UI: js/components/client-share.js.
  // body { recipients: [{ name, email, role }], permissions: { comment, suggest, sign },
  //   message?, expires_in_days?, engagement_letter_id? }
  async createClientShare(documentId, body, opts) {
    return this.post('/api/v1/documents/' + encodeURIComponent(documentId) + '/client-shares', body, this.clientShareSendOptions(opts));
  }

  // The PDF a new share of this document sends, for marking where people
  // sign: { bytes: ArrayBuffer, sha256, pageCount }. sha256 goes back as
  // fields_document_sha256 with the marks.
  async getClientSharePreview(documentId) {
    return this.fetchClientSharePreview('/api/v1/documents/' + encodeURIComponent(documentId) + '/client-shares/preview');
  }

  // The same for the document the next round of a share would send.
  async getClientShareRoundPreview(shareId) {
    return this.fetchClientSharePreview('/api/v1/client-shares/' + encodeURIComponent(shareId) + '/rounds/next/preview');
  }

  async fetchClientSharePreview(endpoint) {
    if (this.isInvalidUrl(this.baseUrl)) throw new ApiError('No server connection available', 0, null);
    const headers = { Accept: 'application/pdf, application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const controller = new AbortController();
    // Chef converts the Word file before it answers, like a send.
    const timeoutId = setTimeout(() => controller.abort(), ApiClient.CLIENT_SHARE_SEND_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(this.baseUrl + endpoint, { method: 'GET', headers, cache: 'no-store', signal: controller.signal });
    } catch (error) {
      throw new ApiError('No answer from LANA. Check your connection and try again.', 0, null);
    } finally {
      clearTimeout(timeoutId);
    }
    if (!response.ok) {
      let body = null;
      try { body = JSON.parse(await response.text()); } catch (_) { body = null; }
      throw new ApiError(extractApiErrorMessage(body || {}, 'The document could not be shown.'), response.status, body);
    }
    return {
      bytes: await response.arrayBuffer(),
      sha256: response.headers.get('X-Document-Sha256') || '',
      pageCount: Number(response.headers.get('X-Page-Count')) || 0
    };
  }

  async getClientShares(documentId, options) {
    return this.get('/api/v1/documents/' + encodeURIComponent(documentId) + '/client-shares', options || {});
  }

  async getClientShare(shareId, options) {
    return this.get('/api/v1/client-shares/' + encodeURIComponent(shareId), options || {});
  }

  // body { permissions, message? }: a new round on the document's current version.
  async createClientShareRound(shareId, body, opts) {
    return this.post('/api/v1/client-shares/' + encodeURIComponent(shareId) + '/rounds', body, this.clientShareSendOptions(opts));
  }

  // body { body, in_reply_to? }: a firm reply in the share's conversation.
  async postClientShareMessage(shareId, body, opts) {
    return this.post('/api/v1/client-shares/' + encodeURIComponent(shareId) + '/messages', body, this.clientShareSendOptions(opts));
  }

  // A new link for one person (new relay id and key); their old link stops working.
  async replaceClientShareRecipientLink(shareId, recipientId, opts) {
    return this.post('/api/v1/client-shares/' + encodeURIComponent(shareId) + '/recipients/' + encodeURIComponent(recipientId) + '/replace-link', {}, this.clientShareSendOptions(opts));
  }

  // Email every signer the executed copy again (a completed share).
  async sendClientShareSignedCopy(shareId, opts) {
    return this.post('/api/v1/client-shares/' + encodeURIComponent(shareId) + '/send-signed-copy', {}, this.clientShareSendOptions(opts));
  }

  // A returned edit LANA could not turn into redlines, read and set aside.
  async dismissClientShareSuggestion(shareId, suggestionId) {
    return this.post('/api/v1/client-shares/' + encodeURIComponent(shareId) + '/suggestions/' + encodeURIComponent(suggestionId) + '/dismiss', {});
  }

  async cancelClientShare(shareId) {
    return this.post('/api/v1/client-shares/' + encodeURIComponent(shareId) + '/cancel', {});
  }

  async resendClientShareRecipient(shareId, recipientId, opts) {
    return this.post('/api/v1/client-shares/' + encodeURIComponent(shareId) + '/recipients/' + encodeURIComponent(recipientId) + '/resend', {}, this.clientShareSendOptions(opts));
  }

  // What runs on one connector's data: { events, default_event_type, running, suggested }.
  async getConnectorAutomations(connectorId) {
    return this.get('/api/v1/automations/for-connector/' + encodeURIComponent(connectorId));
  }

  async setAutomationEnabled(automationId, enabled) {
    return this.post('/api/v1/automations/' + encodeURIComponent(automationId) + (enabled ? '/activate' : '/deactivate'), {});
  }

  // The normal create; a template's "Turn on" sends its automation_config here.
  async createAutomation(body) {
    return this.post('/api/v1/automations', body);
  }

  // An automation's steps as the person may see them: settings, operations
  // (with can_run) and views, in each step's own words: { steps }.
  async getAutomationSteps(automationId) {
    return this.get('/api/v1/automations/' + encodeURIComponent(automationId) + '/steps');
  }

  // Start one declared operation of a step; it runs in the background ({ enqueued_at }).
  async runAutomationStepOperation(automationId, actionId, operationKey) {
    return this.post('/api/v1/automations/' + encodeURIComponent(automationId) + '/steps/' + encodeURIComponent(actionId) +
      '/operations/' + encodeURIComponent(operationKey), {});
  }

  // The copy is inactive and private; copying a letter step needs an admin.
  async duplicateAutomation(automationId, automationName) {
    return this.post('/api/v1/automations/' + encodeURIComponent(automationId) + '/duplicate', automationName ? { automation_name: automationName } : {});
  }

  // ── Payment schedules, milestones and fees on a matter (behind
  // FEATURE_PAYMENT_SCHEDULES; a hidden matter or the feature off answers
  // 404). Views: js/shared/matter-payments.js.
  async getPaymentSchedule(matterId, options) {
    return this.get('/api/v1/matters/' + encodeURIComponent(matterId) + '/payment-schedule', options || {});
  }

  // Idempotent: { outcome: ok | no_product | no_schedule | type_missing | type_not_attached | has_payments | disabled }.
  async generatePaymentSchedule(matterId) {
    return this.post('/api/v1/matters/' + encodeURIComponent(matterId) + '/payment-schedule/generate', {});
  }

  async getMilestones(matterId, options) {
    return this.get('/api/v1/matters/' + encodeURIComponent(matterId) + '/milestones', options || {});
  }

  async markMilestone(matterId, trigger, occurredOn) {
    return this.post('/api/v1/matters/' + encodeURIComponent(matterId) + '/milestones/' + encodeURIComponent(trigger), { occurred_on: occurredOn });
  }

  async undoMilestone(matterId, trigger) {
    return this.delete('/api/v1/matters/' + encodeURIComponent(matterId) + '/milestones/' + encodeURIComponent(trigger));
  }

  async getMatterFees(matterId, options) {
    return this.get('/api/v1/matters/' + encodeURIComponent(matterId) + '/fees', options || {});
  }

  // GET /api/v1/vocabularies/:vocabulary -> [{ key, label, parent, description }]
  async getVocabulary(vocabulary) {
    return this.get('/api/v1/vocabularies/' + encodeURIComponent(vocabulary));
  }

  // GET /api/v1/mappings/:vocabulary?status=unmapped|mapped|all
  async getMappings(vocabulary, status = 'all') {
    return this.get('/api/v1/mappings/' + encodeURIComponent(vocabulary) + '?status=' + encodeURIComponent(status));
  }

  // PUT /api/v1/mappings/:vocabulary { items: [{ connector, source_value, canonical_key }] } -> { saved, records_to_update }
  async saveMappings(vocabulary, items) {
    return this.request('PUT', '/api/v1/mappings/' + encodeURIComponent(vocabulary), { items: items });
  }

  // DELETE /api/v1/mappings/:vocabulary/:id
  async deleteMapping(vocabulary, id) {
    return this.request('DELETE', '/api/v1/mappings/' + encodeURIComponent(vocabulary) + '/' + encodeURIComponent(id));
  }

  async getMetricDetail(metricKey, params = {}, options = {}) {
    let url = '/api/v1/modules/metric-detail/' + encodeURIComponent(metricKey);
    const queryParts = [];
    // An as-of card (an as-of report): asOf alone. Any range or comparison
    // sent with it is a 400, so none is sent.
    if (params.asOf) {
      queryParts.push('asOf=' + encodeURIComponent(params.asOf));
    } else {
      if (params.periodStart) queryParts.push('periodStart=' + encodeURIComponent(params.periodStart));
      if (params.periodEnd) queryParts.push('periodEnd=' + encodeURIComponent(params.periodEnd));
      if (params.periodType) queryParts.push('periodType=' + encodeURIComponent(params.periodType));
      if (params.compareBy) queryParts.push('compareBy=' + encodeURIComponent(params.compareBy));
      if (params.compareToPrevious !== undefined) queryParts.push('compareToPrevious=' + encodeURIComponent(String(params.compareToPrevious)));
      if (params.compareMode) queryParts.push('compareMode=' + encodeURIComponent(params.compareMode));
    }
    // rawLimit caps the source rows; 0 skips them (a sparkline needs only the history).
    if (params.rawLimit !== undefined && params.rawLimit !== null) queryParts.push('raw_limit=' + encodeURIComponent(String(params.rawLimit)));
    // Server-side rows: raw_offset pages; raw_q searches; raw_sort_by and
    // raw_sort_dir sort; raw_filter[col] (and col_from / col_to) filter.
    if (params.rawOffset !== undefined && params.rawOffset !== null) queryParts.push('raw_offset=' + encodeURIComponent(String(params.rawOffset)));
    if (params.rawQ) queryParts.push('raw_q=' + encodeURIComponent(params.rawQ));
    if (params.rawSortBy) queryParts.push('raw_sort_by=' + encodeURIComponent(params.rawSortBy));
    if (params.rawSortDir) queryParts.push('raw_sort_dir=' + encodeURIComponent(params.rawSortDir));
    if (params.rawFilters && typeof params.rawFilters === 'object') {
      Object.keys(params.rawFilters).forEach((col) => {
        queryParts.push(encodeURIComponent('raw_filter[' + col + ']') + '=' + encodeURIComponent(String(params.rawFilters[col])));
      });
    }
    if (queryParts.length > 0) url += '?' + queryParts.join('&');
    // options may carry { signal } so callers (e.g. the Metric Catalog "Run All"
    // batch runner) can cancel the in-flight request on a per-metric timeout.
    return this.request('GET', url, null, options);
  }

  /**
   * Get the full catalog definition for a single metric (calculation,
   * businessLogic, format, entities, dimensions, inverse, accumulation,
   * target, ...). Drives the Playground Rules panel.
   * @param {string} metricKey - Registry metric key
   * @returns {Promise<Object>} { data: { calculation, businessLogic, format, entities, ... } }
   */
  async getMetricCatalogEntry(metricKey) {
    return this.get('/api/v1/modules/metric-catalog/' + encodeURIComponent(metricKey));
  }

  /**
   * Lineage for a metric: which dashboards, boards, and modules/reports
   * reference it. Read-only, org-scoped.
   * @param {string} metricKey - Registry metric key
   * @returns {Promise<Object>} { data: { defined_in, dashboards, boards, modules, reports, summary } }
   */
  async getMetricUsage(metricKey) {
    return this.get('/api/v1/modules/metric-catalog/' + encodeURIComponent(metricKey) + '/usage');
  }

  /**
   * List configured metric goals (module targets) for the organization.
   * Read is allowed for all org members; the catalog uses this to surface a
   * goal indicator per metric. See LANA-AI/docs/METRIC_GOALS_DESIGN.md.
   * @returns {Promise<Object>} { goals: [ { metric_key, target_value, ... } ] }
   */
  async getMetricGoals() {
    return this.get('/api/v1/modules/metric-goals');
  }

  /**
   * Create or update the goal for a metric. Admin-only on the backend.
   * @param {string} metricKey - Registry metric key
   * @param {Object} body - { target_value (required; window N for rolling_average), target_type, target_period, green_threshold?, red_threshold?, notes? }
   * @returns {Promise<Object>} { target_id, metric_key, target_period }
   */
  async upsertMetricGoal(metricKey, body) {
    return this.put('/api/v1/modules/metric-catalog/' + encodeURIComponent(metricKey) + '/goal', body);
  }

  /**
   * Remove the goal for a metric and period. Admin-only on the backend.
   * @param {string} metricKey - Registry metric key
   * @param {string} targetPeriod - 'weekly' | 'monthly'
   * @returns {Promise<Object>} { deleted, metric_key, target_period }
   */
  async deleteMetricGoal(metricKey, targetPeriod) {
    return this.delete('/api/v1/modules/metric-catalog/' + encodeURIComponent(metricKey) + '/goal', { target_period: targetPeriod });
  }

  /**
   * Recommended goal value for a metric and period, used to seed the goal
   * editor's Target value (static type only). Sourced from the org's own
   * history when available, else the metric template default.
   * @param {string} metricKey - Registry metric key
   * @param {string} periodType - 'weekly' | 'monthly'
   * @returns {Promise<Object>} { metric_key, period_type, recommended_value, source, basis, sample_size }
   */
  async getGoalRecommendation(metricKey, periodType) {
    let url = '/api/v1/modules/metric-catalog/' + encodeURIComponent(metricKey) + '/goal-recommendation';
    if (periodType) url += '?periodType=' + encodeURIComponent(periodType);
    return this.get(url);
  }

  async listBIDashboards(params = {}, options = {}) {
    let url = '/api/v1/business-intelligence/dashboards';
    const queryParts = [];
    if (params.search) queryParts.push('search=' + encodeURIComponent(params.search));
    if (params.limit) queryParts.push('limit=' + encodeURIComponent(String(params.limit)));
    if (params.offset !== undefined) queryParts.push('offset=' + encodeURIComponent(String(params.offset)));
    if (params.sort) queryParts.push('sort=' + encodeURIComponent(params.sort));
    if (params.order) queryParts.push('order=' + encodeURIComponent(params.order));
    if (params.sharedWithMe !== undefined) queryParts.push('sharedWithMe=' + encodeURIComponent(String(params.sharedWithMe)));
    if (params.writable !== undefined) queryParts.push('writable=' + encodeURIComponent(String(params.writable)));
    if (queryParts.length > 0) url += '?' + queryParts.join('&');
    return this.get(url, options);
  }

  async getBIDashboard(id) {
    return this.get('/api/v1/business-intelligence/dashboards/' + encodeURIComponent(id));
  }

  async createBIDashboard(data) {
    return this.post('/api/v1/business-intelligence/dashboards', data);
  }

  async updateBIDashboard(id, data) {
    return this.put('/api/v1/business-intelligence/dashboards/' + encodeURIComponent(id), data);
  }

  // Add to dashboard: the server appends one catalog key to the tiles.
  async addBIDashboardTile(id, metricKey) {
    return this.post('/api/v1/business-intelligence/dashboards/' + encodeURIComponent(id) + '/tiles', { metric_key: metricKey });
  }

  async deleteBIDashboard(id) {
    return this.delete('/api/v1/business-intelligence/dashboards/' + encodeURIComponent(id));
  }

  // Dashboard pinning — mirrors pinMatter/unpinMatter/getPinnedMatters.
  // User-specific pins stored server-side in bi_dashboard_pins.
  async listPinnedBIDashboards(options = {}) {
    return this.get('/api/v1/business-intelligence/dashboards/pinned', options);
  }

  async pinBIDashboard(id) {
    return this.post('/api/v1/business-intelligence/dashboards/' + encodeURIComponent(id) + '/pin', {});
  }

  async unpinBIDashboard(id) {
    return this.delete('/api/v1/business-intelligence/dashboards/' + encodeURIComponent(id) + '/pin');
  }

  async listResourceShares(resourceType, resourceId, params = {}) {
    let url = '/api/v1/sharing/resources/' + encodeURIComponent(resourceType) + '/' + encodeURIComponent(resourceId);
    const queryParts = [];
    if (params.search) queryParts.push('search=' + encodeURIComponent(params.search));
    if (params.limit) queryParts.push('limit=' + encodeURIComponent(String(params.limit)));
    if (params.page) queryParts.push('page=' + encodeURIComponent(String(params.page)));
    if (queryParts.length > 0) url += '?' + queryParts.join('&');
    return this.get(url);
  }

  async grantResourceShare(data) {
    return this.post('/api/v1/sharing/grant', data);
  }

  async revokeResourceShare(data) {
    return this.post('/api/v1/sharing/revoke', data);
  }

  async searchMentions(params = {}) {
    let url = '/api/v1/mentions/search';
    const queryParts = [];
    if (params.q) queryParts.push('q=' + encodeURIComponent(params.q));
    if (params.limit) queryParts.push('limit=' + encodeURIComponent(String(params.limit)));
    if (params.matter_id) queryParts.push('matter_id=' + encodeURIComponent(params.matter_id));
    if (queryParts.length > 0) url += '?' + queryParts.join('&');
    return this.get(url);
  }

  // ---------------------------------------------------------------------------
  // Command Center — Morning Briefing aggregated dashboard
  // ---------------------------------------------------------------------------

  /**
   * Fetch the full Command Center summary (aggregated, 60-second server-side cache).
   *
   * Zones returned:
   *   matter_pulse     — total / active / stale matter counts
   *   today_activity   — documents and conversations started today
   *   focus_items      — top 4 critical/high alerts by focus_score
   *   connector_health — connector status summary
   *
   * @param {Object} [params] - Optional query parameters
   * @param {string} [params.matter_id] - UUID to narrow all zones to a single matter
   * @returns {Promise<Object>}
   */
  async getCommandCenterSummary(params) {
    var queryStr = '';
    if (params && params.matter_id) {
      queryStr = '?matter_id=' + encodeURIComponent(params.matter_id);
    }
    return this.get('/api/v1/command-center/summary' + queryStr);
  }

  /**
   * Fetch Zone B critical items with pagination and filtering.
   * Returns fresh data on every call (no server-side cache).
   *
   * @param {Object} [params] - Query parameters
   * @param {number} [params.limit=4]       - Max items (1-20)
   * @param {number} [params.offset=0]      - Page offset
   * @param {string} [params.severity]      - critical|high|medium|low
   * @param {string} [params.search]        - Free-text search on title
   * @param {string} [params.sort_by]       - focus_score|created_at|severity|title
   * @param {string} [params.sort_order]    - asc|desc
   * @param {string} [params.status]        - active|acknowledged|resolved
   * @returns {Promise<Object>}
   */
  async getCommandCenterCriticalItems(params) {
    var p = params || {};
    var parts = [];
    if (p.limit !== undefined)      parts.push('limit='      + encodeURIComponent(p.limit));
    if (p.offset !== undefined)     parts.push('offset='     + encodeURIComponent(p.offset));
    if (p.severity !== undefined)   parts.push('severity='   + encodeURIComponent(p.severity));
    if (p.search !== undefined)     parts.push('search='     + encodeURIComponent(p.search));
    if (p.sort_by !== undefined)    parts.push('sort_by='    + encodeURIComponent(p.sort_by));
    if (p.sort_order !== undefined) parts.push('sort_order=' + encodeURIComponent(p.sort_order));
    if (p.status !== undefined)     parts.push('status='     + encodeURIComponent(p.status));
    var queryStr = parts.length > 0 ? '?' + parts.join('&') : '';
    return this.get('/api/v1/command-center/critical-items' + queryStr);
  }

  /**
   * Fetch Zone E pipeline metrics (matter pulse + today's activity).
   * Response is cached for 60 seconds server-side.
   *
   * @param {Object} [params] - Optional query parameters
   * @param {string} [params.matter_id] - UUID to narrow counts to a single matter
   * @returns {Promise<Object>}
   */
  async getCommandCenterPipelineMetrics(params) {
    var queryStr = '';
    if (params && params.matter_id) {
      queryStr = '?matter_id=' + encodeURIComponent(params.matter_id);
    }
    return this.get('/api/v1/command-center/pipeline-metrics' + queryStr);
  }
}

// About 10 seconds in all (0.5 + 1 + 1.5 + 2 + 2.5 + 3 s): longer than an engine restart.
ApiClient.LOCAL_ENGINE_RETRIES = 6;
ApiClient.LOCAL_ENGINE_RETRY_MS = 500;
ApiClient.CLIENT_SHARE_SEND_TIMEOUT_MS = 180000;

class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
    // Surface the server's error code so callers/guards can detect specific
    // conditions (e.g. PASSWORD_CHANGE_REQUIRED). The API returns the code
    // either at the top level ({ code: ... }) or nested ({ error: { code } }).
    this.code = (data && (data.code || (data.error && data.error.code))) || null;
  }
}

/*
 * LanaSessionGate: what the server's session policy asks of the person.
 * Plain functions, no DOM; loaded with api.js on every page (window.LanaSessionGate).
 *
 * Codes Chef answers (LANA-AI shared/auth/session-policy.service.js):
 *   403 MFA_ENROLLMENT_REQUIRED  the organization requires MFA and this user has none
 *   403 PASSWORD_CHANGE_REQUIRED the account must set a new password first
 *   401 SESSION_IDLE_TIMEOUT     the session was unused for too long and has ended
 *   403 IP_NOT_ALLOWED           the account may only be used from approved addresses
 * The refusal body is { error: <title>, code, message }; AppErrors nest the code
 * as { error: { code, message } }. Both shapes are read.
 */
const LanaSessionGate = (function () {
  const MESSAGES = {
    idle_timeout: 'You were signed out after a period of inactivity. Sign in again.',
    ip_not_allowed: 'Your account can only be used from approved network addresses. Ask your administrator.'
  };
  const KINDS = {
    MFA_ENROLLMENT_REQUIRED: 'mfa_enrollment_required',
    PASSWORD_CHANGE_REQUIRED: 'password_change_required',
    SESSION_IDLE_TIMEOUT: 'idle_timeout',
    IP_NOT_ALLOWED: 'ip_not_allowed'
  };
  // Codes that mean "MFA code needed at sign in". Chef 8b50ffbda still sends
  // the generic AUTHENTICATION_ERROR with the message "MFA token required", so
  // that one pairing is matched too until Chef sends a code of its own.
  const MFA_CODE_REQUIRED = ['MFA_TOKEN_REQUIRED', 'MFA_REQUIRED', 'MFA_CODE_REQUIRED'];
  const SIGN_OUT_NOTE_KEY = 'lana_sign_out_note';

  /** The server's error code from an ApiError or a response body, upper case, or ''. */
  function codeOf(errOrBody) {
    if (!errOrBody || typeof errOrBody !== 'object') return '';
    const nested = (value) => value && typeof value === 'object' && (value.code || (value.error && typeof value.error === 'object' && value.error.code));
    const code = nested(errOrBody) || nested(errOrBody.data);
    return code ? String(code).toUpperCase() : '';
  }

  /** @returns {'mfa_enrollment_required'|'password_change_required'|'idle_timeout'|'ip_not_allowed'|null} */
  function refusalKind(errOrBody) {
    return KINDS[codeOf(errOrBody)] || null;
  }

  function isMfaCodeRequired(err) {
    const code = codeOf(err);
    if (MFA_CODE_REQUIRED.indexOf(code) !== -1) return true;
    return code === 'AUTHENTICATION_ERROR' && /^mfa token required$/i.test(String((err && err.message) || '').trim());
  }

  /** A sign-in answer (or a cached user) that must enroll in MFA before anything else. */
  function needsMfaEnrollment(result) {
    if (!result) return false;
    if (result.state === 'mfa_enrollment_required' || result.mfaEnrollmentRequired === true) return true;
    return Boolean(result.user && result.user.mfaEnrollmentRequired === true);
  }

  function needsPasswordChange(result) {
    return Boolean(result && result.user && result.user.mustChangePassword === true);
  }

  /**
   * Where sign in goes next. A password change comes first when both apply:
   * the change-password page sends the person on to enrollment.
   * @returns {'change-password'|'mfa-setup'|'continue'}
   */
  function nextStepAfterSignIn(result) {
    if (needsPasswordChange(result)) return 'change-password';
    if (needsMfaEnrollment(result)) return 'mfa-setup';
    return 'continue';
  }

  /** Token refresh, the activity listener and session tracking wait while this holds. */
  function holdsSession(user) {
    return Boolean(user && user.mfaEnrollmentRequired === true);
  }

  /** A 401 that answers a wrong code rather than ending the session. */
  function isWrongCodeAnswer(body) {
    return codeOf(body) === 'INVALID_CODE';
  }

  function message(kind) {
    return MESSAGES[kind] || '';
  }

  /** Keep a note for the sign-in page (sessionStorage), e.g. after an idle sign out. */
  function rememberSignOutNote(storage, kind) {
    try { if (storage && MESSAGES[kind]) storage.setItem(SIGN_OUT_NOTE_KEY, kind); } catch (_e) { /* storage blocked */ }
  }

  /** The note left for the sign-in page, read once, or ''. */
  function takeSignOutNote(storage) {
    try {
      if (!storage) return '';
      const kind = storage.getItem(SIGN_OUT_NOTE_KEY);
      storage.removeItem(SIGN_OUT_NOTE_KEY);
      return MESSAGES[kind] || '';
    } catch (_e) {
      return '';
    }
  }

  return {
    codeOf, refusalKind, isMfaCodeRequired, needsMfaEnrollment, needsPasswordChange,
    nextStepAfterSignIn, holdsSession, isWrongCodeAnswer, message, rememberSignOutNote, takeSignOutNote
  };
})();
window.LanaSessionGate = LanaSessionGate;

// Global instance — also exposed on window so IIFEs (Lex components) can access it
const api = new ApiClient();
// Key fragments that mark a request body value as a secret in debug logs.
ApiClient.SECRET_KEY_HINTS = ['secret', 'password', 'passwd', 'token', 'api_key', 'apikey', 'private_key', 'credential', 'authorization', 'signing_code'];

window.api = api;
