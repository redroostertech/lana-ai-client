import {
  FILTER_DEFAULTS,
  SIDEBAR_NAV_ITEMS,
  STORAGE_KEYS,
  SYSTEM_CONNECTORS,
  TEMPLATE_LIBRARY,
  VIEW_DEFINITIONS
} from './js/constants.js';
import { escapeHtml, normalizeText, parseJson } from './js/shared/utils.js';
import { getApiUrl } from './js/shared/api-base-url.js';
import { buildChecklist, renderHome } from './js/views/home.js';
import { invalidateLibraryTable, renderLibrary, toggleAutomation } from './js/views/library.js';
import {
  createLibraryDetailState,
  handleLibraryDetailClick,
  loadLibraryDetailAutomation,
  loadMatterAttachments,
  loadAutomationRuns,
  renderLibraryDetail,
  syncLibraryDetailModals
} from './js/views/library-detail.js';
import { handleStepInput } from './js/views/step-settings-view.js';
import {
  applyTemplate,
  addBuilderAction,
  builderPreflight,
  clampBuilderStep,
  configIsValid,
  createAutomation,
  clearBuilderToBlank,
  createBuilderState,
  generateAutomationDesign,
  getSelectedTemplate,
  loadAutomationForEdit,
  mergeBuilderDraft,
  normalizeTemplate,
  resetOverdueReminderMatrix,
  removeBuilderAction,
  renderBuilder,
  selectBuilderAction,
  selectOverdueReminderCell,
  syncBuilderJson,
  updateOverdueReminderField,
  updateBuilderAction,
  validateBuilder
} from './js/views/builder.js';
import { invalidateRunsTable, renderRuns } from './js/views/runs.js';
import { invalidateApprovalsTable, renderApprovals } from './js/views/approvals.js';
import { indexConnectors } from './js/shared/connectors.js';

function openWorkspaceResourceUrl(resourceUrl) {
  const href = String(resourceUrl || '').trim();
  if (!href) return;

  if (href.includes('workspace-details.html')) {
    let params = null;
    try {
      params = new URL(href, window.location.href).searchParams;
    } catch (_error) {
      const query = href.includes('?') ? href.slice(href.indexOf('?')) : '';
      params = new URLSearchParams(query);
    }

    const matterId = params.get('id') || '';
    if (!matterId) return;

    const nextParams = new URLSearchParams({ id: matterId });
    for (const key of ['tab', 'task', 'task_id', 'open_file', 'artifact', 'activity']) {
      const value = params.get(key);
      if (value) nextParams.set(key, value);
    }
    if (!nextParams.get('tab')) nextParams.set('tab', 'summary');

    window.location.href = new URL(`../workspace-details.html?${nextParams.toString()}`, import.meta.url).href;
    return;
  }

  window.location.href = href;
}

function readCanonicalToken() {
  if (window.api && window.api.token) return window.api.token;
  if (typeof localStorage === 'undefined') return '';
  return window.lanaAuthToken?.get() || '';
}

function readCanonicalUser() {
  if (window.api && window.api.user) return window.api.user;
  if (typeof localStorage === 'undefined') return null;
  return parseJson(localStorage.getItem('user'), null);
}

const state = {
  token: readCanonicalToken(),
  // Set once the user picks what to build; the saved draft is then not restored.
  builderChoiceMade: false,
  user: readCanonicalUser(),
  apiBaseUrl: (window.api && window.api.baseUrl) || '',
  links: null,
  currentView: 'library',
  dashboard: null,
  templates: [],
  automations: [],
  homeRecentRuns: [],
  homeRunBusyId: null,
  actionCatalog: [],
  matters: [],
  runs: [],
  // Server-paged table state (query, search, last page) per list view.
  tables: {},
  selectedRunId: null,
  selectedRunDetail: null,
  selectedRunArtifactId: null,
  selectedRunArtifactDetail: null,
  selectedRunArtifactLoading: false,
  connectors: [],
  connectorHealth: [],
  installedConnectors: [],
  connectorIndex: [],
  approvals: [],
  selectedApprovalId: null,
  selectedApprovalDetail: null,
  approvalActioning: false,
  userProfile: null,
  onboardingState: null,
  filters: createFilterState(),
  builderStep: 1,
  builder: createBuilderState(TEMPLATE_LIBRARY[0], []),
  libraryDetail: createLibraryDetailState(),
  libraryLoading: false,
  libraryLoadingToken: 0
};

const els = {};

const API_PATH_FALLBACKS = {
  '/api/auth/login': '/api/v1/auth/login',
  '/api/v1/auth/login': '/api/auth/login',
  '/api/auth/logout': '/api/v1/auth/logout',
  '/api/v1/auth/logout': '/api/auth/logout',
  '/api/auth/me': '/api/v1/auth/me',
  '/api/v1/auth/me': '/api/auth/me',
  '/api/auth/refresh': '/api/v1/auth/refresh',
  '/api/v1/auth/refresh': '/api/auth/refresh',
  '/api/auth/session': '/api/v1/auth/session',
  '/api/v1/auth/session': '/api/auth/session',
  '/api/users/me/profile': '/api/v1/users/me/profile',
  '/api/v1/users/me/profile': '/api/users/me/profile',
  '/api/users/me/preferences': '/api/v1/users/me/preferences',
  '/api/v1/users/me/preferences': '/api/users/me/preferences',
  '/api/users/me/preferences/reset': '/api/v1/users/me/preferences/reset',
  '/api/v1/users/me/preferences/reset': '/api/users/me/preferences/reset',
  '/api/users/me/security': '/api/v1/users/me/security',
  '/api/v1/users/me/security': '/api/users/me/security',
  '/api/rbac/roles': '/api/v1/rbac/roles',
  '/api/v1/rbac/roles': '/api/rbac/roles',
  '/api/dashboard': '/api/v1/automation/dashboard',
  '/api/v1/automation/dashboard': '/api/dashboard',
  '/api/templates': '/api/v1/automation/templates',
  '/api/v1/automation/templates': '/api/templates',
  '/api/automations': '/api/v1/automations',
  '/api/v1/automations': '/api/automations',
  '/api/automations/facets': '/api/v1/automations/facets',
  '/api/v1/automations/facets': '/api/automations/facets',
  '/api/automation-actions': '/api/v1/automation-actions',
  '/api/v1/automation-actions': '/api/automation-actions',
  '/api/matters': '/api/v1/matters',
  '/api/v1/matters': '/api/matters',
  '/api/executions': '/api/v1/automation/executions',
  '/api/v1/automation/executions': '/api/executions',
  '/api/executions/facets': '/api/v1/automation/executions/facets',
  '/api/v1/automation/executions/facets': '/api/executions/facets',
  '/api/approvals/inbox': '/api/v1/approvals/inbox',
  '/api/v1/approvals/inbox': '/api/approvals/inbox',
  '/api/approvals/inbox/facets': '/api/v1/approvals/inbox/facets',
  '/api/v1/approvals/inbox/facets': '/api/approvals/inbox/facets',
  '/api/connectors': '/api/v1/connectors/registry/catalog',
  '/api/v1/connectors/registry/catalog': '/api/connectors',
  '/api/integrations/connectors': '/api/v1/integrations/connectors',
  '/api/v1/integrations/connectors': '/api/integrations/connectors',
  '/api/connector-health': '/api/v1/automation/connector-health',
  '/api/v1/automation/connector-health': '/api/connector-health',
  '/api/connector-health/refresh': '/api/v1/automation/connector-health/refresh',
  '/api/v1/automation/connector-health/refresh': '/api/connector-health/refresh',
  '/api/onboarding-state': '/api/v1/automation/onboarding-state',
  '/api/v1/automation/onboarding-state': '/api/onboarding-state'
};

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', async () => {
    ensureLexComposerRegistered();
    window.openAutomationBuilder = (automationId) => gotoBuilder(undefined, automationId);
    await ensureShellReady();
    ensureAutomationMount();
    cacheElements();
    bindGlobalEvents();
    applyTemplate(createContext(), getSelectedTemplate(createContext()));
    await loadLinks();

    // Auth is owned by the lana-ai-client host: auth-guard.js has already
    // validated localStorage.token and bounced unauthenticated users to
    // login.html before this module ran. If state.token is still empty,
    // we are mid-redirect — bail out without booting the SPA.
    if (!state.token) {
      showLogin();
      return;
    }

    // Best-effort: refresh user profile from /api/auth/me. Don't gate page
    // entry on it; if the call fails (Core hiccup, network blip, expired
    // token), still boot the app and let the next API call's 401 handler
    // own session-expiry, instead of silently bouncing back to the host
    // dashboard via login.html's already-authenticated redirect.
    const resumed = await tryResumeSession();
    if (resumed) {
      return;
    }

    startAuthLifecycle();
    showApp();
    await bootstrapApp();
  });
}

function createFilterState() {
  return JSON.parse(JSON.stringify(FILTER_DEFAULTS));
}

function ensureShellReady() {
  const shell = document.getElementById('automation-shell');
  if (!shell || shell._shellRendered) return Promise.resolve();

  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      shell.removeEventListener('lex-app-ready', done);
      resolve();
    };
    shell.addEventListener('lex-app-ready', done);
    window.setTimeout(done, 500);
  });
}

function ensureAutomationMount() {
  const shell = document.getElementById('automation-shell');
  const content = shell?.getContentEl ? shell.getContentEl() : document.getElementById('lex-main-content');
  if (!content || document.getElementById('automation-root')) return;

  content.innerHTML = `
    <div id="automation-root" class="automation-root">
      <div id="flash" class="flash hidden"></div>
      <section id="view-content" class="view"></section>
    </div>
  `;
  content.classList.add('ready');
}

function cacheElements() {
  els.shell = document.getElementById('automation-shell');
  els.appScreen = document.body;
  els.sidebar = els.shell?.querySelector('lex-sidebar') || document.querySelector('lex-sidebar');
  els.topbar = els.shell?.querySelector('lex-topbar') || document.querySelector('lex-topbar');
  els.flash = document.getElementById('flash');
  els.viewContent = document.getElementById('view-content');
  els.templateModal = document.getElementById('template-modal');
  els.templateModalDescription = document.getElementById('template-modal-description');
  els.templateModalRecommended = document.getElementById('template-modal-recommended');
  els.templateModalApps = document.getElementById('template-modal-apps');
  els.templateModalSteps = document.getElementById('template-modal-steps');
  els.templateModalTry = document.getElementById('template-modal-try');
  els.checkDataModal = document.getElementById('check-data-modal');
  els.checkDataModalDescription = document.getElementById('check-data-modal-description');
  els.checkDataModalHints = document.getElementById('check-data-modal-hints');
  els.checkDataModalSteps = document.getElementById('check-data-modal-steps');
  els.checkDataModalGo = document.getElementById('check-data-modal-go');

}

// The automation dialogs are lex-modals: the component owns the backdrop,
// header close, Escape and focus trap. These helpers keep the call sites short.
function setModalOpen(modal, open) {
  if (modal) modal.open = Boolean(open);
}

// lex-btn renders its label inside <slot-content>; writing textContent on the
// host would replace its inner <button>.
function setLexBtnText(btn, text) {
  if (!btn) return;
  const slot = btn.querySelector('slot-content');
  (slot || btn).textContent = text;
}

function bindGlobalEvents() {
  document.addEventListener('lex-refresh', (event) => {
    event.preventDefault();
    refreshCurrentView();
  });

  if (els.topbar) {
    // Settings + Administration live in the host shell (LanaWorks). The
    // topbar menu is the shell's account menu (lex-app builds it with the
    // '../' prefix); its links and the cog route to the canonical pages.
    els.topbar.addEventListener('topbar-menu-action', onTopbarMenuAction);
    els.topbar.addEventListener('topbar-settings-click', () => {
      window.location.href = '../settings-v2.html';
    });
  }

  if (els.sidebar) {
    els.sidebar.addEventListener('sidebar-nav-click', onSidebarNavClick);
    els.sidebar.addEventListener('sidebar-user-action', onSidebarUserAction);
  }

  document.body.addEventListener('click', onAppClick);
  // The walkthrough (js/walkthroughs/automate-walkthrough.js): its last page opens the builder.
  if (window.LanaAppWalkthrough && window.AutomateWalkthrough) {
    window.LanaAppWalkthrough.register('automate', {
      brand: 'AUTOMATE.',
      pages: window.AutomateWalkthrough.pages,
      onAction: (action) => { if (action === 'create') setView('builder'); }
    });
  }
  // The Library "How it works" steps open the view each one names.
  document.body.addEventListener('lex-app-loop-select', (event) => {
    if (!event.detail || !event.detail.value || !els.viewContent || !els.viewContent.contains(event.target)) return;
    // Connecting happens on the app-wide Data Connectors page.
    if (event.detail.value === 'data-connectors' && window.Lex && window.Lex.Nav) window.Lex.Nav.go('data-connectors.html');
    else setView(event.detail.value);
  });
  document.body.addEventListener('input', onAppInput);
  document.body.addEventListener('change', onAppInput);
  document.body.addEventListener('lex-change', onAppInput);
  document.body.addEventListener('lex-composer-send', onHomeComposerSend);
  document.body.addEventListener('lex-close', onAppLexClose);
  // Header close / Escape / backdrop on a lex-modal emit lex-close; run the
  // same state reset the Cancel buttons do.
  els.templateModal?.addEventListener('lex-close', () => closeTemplateModal());
  els.checkDataModal?.addEventListener('lex-close', () => closeCheckDataModal());
  document.body.addEventListener('breadcrumb-navigate', onBreadcrumbNavigate);

  // Dirty-state guard: warn before the user closes/reloads the tab while in
  // edit mode with unsaved changes.
  window.addEventListener('beforeunload', (event) => {
    if (state.currentView === 'builder' && builderIsDirty()) {
      event.preventDefault();
      // Most modern browsers show a generic message; setting returnValue
      // ensures the dialog fires.
      event.returnValue = '';
    }
  });

  window.addEventListener('popstate', onAutomationPopState);
}

function onAppLexClose(event) {
  // The publish dialog's header close, backdrop and Escape: same as Cancel.
  if (event.target?.matches?.('[data-builder-publish-modal]')) {
    state.builder.publishModalOpen = false;
    return;
  }

  if (event.target?.matches?.('[data-run-detail-drawer]')) {
    forgetRequestedRun();
    state.selectedRunId = null;
    state.selectedRunDetail = null;
    state.selectedRunArtifactId = null;
    state.selectedRunArtifactDetail = null;
    state.selectedRunArtifactLoading = false;
    syncAutomationHistory(state.currentView, { replaceHistory: true });
    renderCurrentView();
  }

  if (event.target?.matches?.('[data-approval-detail-drawer]')) {
    state.selectedApprovalId = null;
    state.selectedApprovalDetail = null;
    renderCurrentView();
  }
}

async function loadLinks() {
  // The shared shell no longer exposes /api/meta/links through Core. Keep this
  // optional state null so cross-app links fall back to their local defaults
  // without producing a startup 404 in Electron.
  state.links = null;
}

async function bootstrapApp() {
  // Enrich localStorage.user with the full profile (role_name, roles,
  // username, organization_name, etc.). The login response stores a slim
  // user object; without this, the sidebar footer's role gating treats
  // every user as non-admin and the @handle falls back to the email.
  // Host pages (dashboard.html, workspaces.html, workspace-details.html, etc.) all do this
  // up-front — sub-apps must do the same for parity.
  if (window.api && typeof window.api.loadUserProfile === 'function') {
    try {
      await window.api.loadUserProfile();
    } catch (error) {
      console.warn('[automation] api.loadUserProfile failed; sidebar footer will use slim user.', error);
    }
  }

  const initialRoute = parseAutomationRouteFromLocation();
  if (initialRoute) {
    applyAutomationRouteState(initialRoute);
  }

  renderUserChip();
  setView(state.currentView, { replaceHistory: true });
  await refreshCurrentView();
  await openLinkedRun();
  // First visit to Automate's Library: show the walkthrough once.
  if (state.currentView === 'library' && window.LanaAppWalkthrough) {
    window.LanaAppWalkthrough.showFirstRun('automate');
  }

  // A connector page's "Create automation": ?trigger=<event>&connector=<id>
  // opens a new automation with that trigger and connector filter.
  const builderPreset = window.AutomationRoutes ? window.AutomationRoutes.parseBuilderPreset(window.location.search) : null;
  if (builderPreset) {
    if (typeof history !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', window.location.pathname);
    }
    gotoBuilder();
    state.builder.triggerEvent = builderPreset.triggerEvent;
    state.builder.triggerMode = builderPreset.triggerEvent.startsWith('schedule.') ? 'scheduled' : 'event';
    state.builder.triggerConnectorId = builderPreset.connectorId;
    state.builder.scopeType = 'organization';
    syncBuilderJson(createContext());
    renderCurrentView();
    return;
  }

  // Check for deep-link: /builder?automationId=<uuid>
  // If present, go directly to the builder in edit mode.
  const deepLinkAutomationId = parseDeepLinkAutomationId();
  if (deepLinkAutomationId) {
    // Remove the query param from the URL without reloading the page so that
    // refreshing later does not re-enter edit mode unexpectedly.
    if (typeof history !== 'undefined' && history.replaceState) {
      const cleanUrl = window.location.pathname;
      history.replaceState(null, '', cleanUrl);
    }
    // Skip onboarding draft restore — we are loading a specific automation.
    renderUserChip();
    gotoBuilder(undefined, deepLinkAutomationId);
    return;
  }

  renderUserChip();
}

/**
 * Parse ?automationId=<uuid> from the current URL.
 * Returns the automation ID string if present and non-empty, otherwise null.
 *
 * @returns {string|null}
 */
function parseDeepLinkAutomationId() {
  if (typeof window === 'undefined' || !window.location?.search) return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const automationId = params.get('automationId');
    return automationId && automationId.trim() ? automationId.trim() : null;
  } catch (_err) {
    return null;
  }
}

function showLogin() {
  // Auth is owned by the lana-ai-client host. When the automation page is
  // reached without a valid session, send the user to the host login flow
  // rather than rendering an in-app sign-in UI (the login screen markup was
  // removed in the lana-ai-client convergence).
  const dest = (typeof getLoginPath === 'function') ? getLoginPath() : '../login.html';
  window.location.href = dest;
}

function resolveApiFallbackUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('/api')) return '';
  const queryIndex = url.indexOf('?');
  const path = queryIndex >= 0 ? url.slice(0, queryIndex) : url;
  const query = queryIndex >= 0 ? url.slice(queryIndex) : '';
  const fallbackPath = API_PATH_FALLBACKS[path] || resolveApiFallbackPath(path);
  if (!fallbackPath) return '';
  return `${fallbackPath}${query}`;
}

function resolvePreferredApiUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('/api')) return '';
  const queryIndex = url.indexOf('?');
  const path = queryIndex >= 0 ? url.slice(0, queryIndex) : url;
  if (path.startsWith('/api/v1/')) return '';

  const candidate = resolveApiFallbackUrl(url);
  return candidate && candidate.startsWith('/api/v1/') ? candidate : '';
}

function resolveApiFallbackPath(path) {
  const prefixes = [
    ['/api/automations/', '/api/v1/automations/'],
    ['/api/matters/', '/api/v1/matters/'],
    ['/api/executions/', '/api/v1/automation/executions/'],
    ['/api/approvals/', '/api/v1/approvals/'],
    ['/api/integrations/connectors/', '/api/v1/integrations/connectors/']
  ];

  for (const [from, to] of prefixes) {
    if (path.startsWith(from)) return `${to}${path.slice(from.length)}`;
  }

  return '';
}

function showApp() {
  const root = document.getElementById('automation-root');
  if (root) root.classList.remove('hidden');
}

function setView(view, options = {}) {
  if (state.currentView === 'runs' && view !== 'runs') {
    forgetRequestedRun();
    state.selectedRunId = null;
    state.selectedRunDetail = null;
    state.selectedRunArtifactId = null;
    state.selectedRunArtifactDetail = null;
    state.selectedRunArtifactLoading = false;
  }
  // Reset edit mode when navigating away from builder so a subsequent
  // "Create Automation" does not inherit a previous edit session.
  if (state.currentView === 'builder' && view !== 'builder') {
    if (state.builder.editMode) {
      state.builder.editMode = { isEdit: false, automationId: null, originalAutomation: null, loading: false };
    }
  }
  const changedView = state.currentView !== view;
  state.currentView = view;
  syncAutomationHistory(view, options);
  syncSidebarActive();

  const meta = VIEW_DEFINITIONS[view] || VIEW_DEFINITIONS.home;

  if (els.topbar) {
    let heading = meta.title || 'Automation';
    if (view === 'library-detail') {
      const automation = state.libraryDetail?.automation;
      if (automation?.automation_name) heading = automation.automation_name;
    }
    els.topbar.heading = heading;
  }
  if (els.shell) {
    els.shell.pageTitle = els.topbar?.heading || meta.title || 'Automation';
    els.shell.activeNavId = state.currentView;
  }
  renderCurrentView();
  // A different screen starts at its top, not at the last screen's scroll.
  if (changedView) document.getElementById('lex-main-content')?.scrollTo?.(0, 0);
}

// Hash routes (js/shared/automation-routes.js): view names,
// #automation/<id>, and #run/<executionId> (a run alert's deep link).
function parseAutomationRouteFromLocation() {
  if (typeof window === 'undefined' || !window.AutomationRoutes) return null;
  return window.AutomationRoutes.parseAutomationHash(window.location.hash, VIEW_DEFINITIONS);
}

function applyAutomationRouteState(route) {
  if (!route || !VIEW_DEFINITIONS[route.view]) return;
  if (route.view === 'library-detail' && route.automationId) {
    state.libraryDetail = createLibraryDetailState(route.automationId);
  }
  if (route.view === 'runs') requestRun(route.runId || null);
  if (route.view === 'runs' && (route.runId || null) !== state.selectedRunId) {
    state.selectedRunId = route.runId || null;
    state.selectedRunDetail = null;
    state.selectedRunArtifactId = null;
    state.selectedRunArtifactDetail = null;
  }
  state.currentView = route.view;
}

function buildAutomationHash(view) {
  return window.AutomationRoutes
    ? window.AutomationRoutes.buildAutomationHash(view, state, VIEW_DEFINITIONS)
    : '#library';
}

// A #run/<id> link names a run whose detail is not loaded yet: load it and
// open the drawer, or say so when it is gone or not the viewer's to see.
async function openLinkedRun() {
  if (state.currentView !== 'runs' || !state.selectedRunId || state.selectedRunDetail) return;
  const runId = state.selectedRunId;
  // A link that cannot be opened is forgotten too (runRequests.openLinkedRun),
  // like every other way the drawer closes.
  const result = await runRequests.openLinkedRun(runId);
  if (!result.ok) {
    if (state.selectedRunId === runId) state.selectedRunId = null;
    flash('That run could not be opened. It may have been removed, or it is not yours to see.', true);
  }
  renderCurrentView();
}

function syncAutomationHistory(view, options = {}) {
  if (state._applyingHistory || options.skipHistory || typeof window === 'undefined' || !window.history) return;

  const hash = buildAutomationHash(view);
  const nextUrl = `${window.location.pathname}${window.location.search}${hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash || ''}`;

  const historyState = {
    ...(window.history.state || {}),
    lanaSubApp: 'automate',
    automationView: view,
    automationId: view === 'library-detail' ? (state.libraryDetail?.automationId || '') : ''
  };

  if (nextUrl === currentUrl) {
    if (!state._historyInitialized) {
      window.history.replaceState(historyState, '', nextUrl);
      state._historyInitialized = true;
    }
    return;
  }

  if (options.replaceHistory || !state._historyInitialized) {
    window.history.replaceState(historyState, '', nextUrl);
    state._historyInitialized = true;
  } else {
    window.history.pushState(historyState, '', nextUrl);
  }
}

function onAutomationPopState() {
  const route = parseAutomationRouteFromLocation() || { view: 'library' };
  state._applyingHistory = true;
  applyAutomationRouteState(route);
  setView(state.currentView, { skipHistory: true });
  state._applyingHistory = false;

  if (route.view === 'library-detail' && route.automationId) {
    loadLibraryDetailAutomation(createContext(), route.automationId)
      .catch((err) => flash(err.message || 'Failed to load automation.', true))
      .finally(() => renderCurrentView());
    return;
  }

  refreshCurrentView()
    .then(() => openLinkedRun())
    .catch((error) => {
      flash(error.message || 'Failed to refresh view.', true);
    });
}

function onTopbarMenuAction(event) {
  event.stopPropagation();
  const action = event.detail?.actionId;
  if (action === 'signout' || action === 'logout') {
    onLogout();
    return;
  }
  const item = (els.topbar?.menuItems || []).find((entry) => entry.id === action);
  if (item && item.href) {
    window.location.href = item.href;
  }
}

function ensureLexComposerRegistered() {
  const lex = window.Lex || {};
  const composerClass = lex.Chat && lex.Chat.LexChatComposer;
  const defineLex = lex.defineLex;
  if (!composerClass || typeof defineLex !== 'function') return;
  if (window.customElements && window.customElements.get('lex-chat-composer')) return;
  defineLex('lex-chat-composer', composerClass);
}

function onHomeComposerSend(event) {
  if (state.currentView !== 'home') return;
  const idea = event.detail && typeof event.detail.content === 'string'
    ? event.detail.content.trim()
    : '';
  if (!idea) return;
  // TODO(home-composer-ai): Lana should reason about the user's idea end-to-end:
  //   1) inspect the available trigger event catalog, action catalog, and
  //      connectors the org has on hand
  //   2) propose a multi-step plan back to the user (trigger → conditions →
  //      actions, with the right scope and matter binding)
  //   3) once confirmed, synthesize the automation JSON (config + steps) and
  //      drop the user into the builder pre-populated, not blank
  // Today this is a passthrough: we drop the raw idea into builder.message and
  // open the empty builder. Replace this with an /api call that returns a draft
  // automation config so the builder loads with a real proposed structure.
  state.builder.message = idea;
  syncBuilderJson(createContext());
  gotoBuilder();
}

function configureHomeComposer() {
  if (state.currentView !== 'home') return;
  const composer = document.getElementById('home-lex-composer');
  if (!composer) return;

  const applyDefaults = () => {
    // Home experience: lock to Automations Chat with no extra "+" actions.
    composer.tools = [{ id: 'insights_chat', label: 'Automations Chat' }];
    if (typeof composer.setActiveTools === 'function') {
      composer.setActiveTools(['insights_chat']);
    }
    if (typeof composer.setToolsLocked === 'function') {
      composer.setToolsLocked(true);
    }
  };

  if (typeof composer.setActiveTools === 'function') {
    applyDefaults();
    return;
  }

  requestAnimationFrame(applyDefaults);
}

async function onSidebarNavClick(event) {
  event.stopPropagation();
  const targetView = event.detail?.id;
  if (!VIEW_DEFINITIONS[targetView]) return;
  setView(targetView);
  await refreshCurrentView();
}

async function onBreadcrumbNavigate(event) {
  const href = String(event.detail?.href || '');
  const raw = href.startsWith('#') ? href.slice(1) : href;
  if (!raw) return;

  // Dirty-state guard when leaving the builder in edit mode
  if (state.currentView === 'builder' && state.builder.editMode?.isEdit && builderIsDirty()) {
    if (!(await window.Lex.Modal.confirmAsync('Discard changes', 'Discard unsaved changes to this automation?', { confirmText: 'Discard', variant: 'danger' }))) {
      return;
    }
    state.builder.editMode = { isEdit: false, automationId: null, originalAutomation: null, loading: false };
  }

  // Composite target: `library-detail:<automationId>`
  if (raw.startsWith('library-detail:')) {
    const automationId = raw.slice('library-detail:'.length);
    if (automationId) {
      await gotoLibraryDetail(automationId);
    }
    return;
  }

  if (!VIEW_DEFINITIONS[raw]) return;
  setView(raw);
  await refreshCurrentView();
}

function onSidebarUserAction(event) {
  event.stopPropagation();
  // The sidebar's [data-user-action] click handler calls preventDefault on
  // <a> tags so the host SPA's router can take over. Sub-apps don't have a
  // router, so we navigate manually when the event carries an href. Only
  // 'signout' uses an action (so we can run the logout sequence — clear
  // token, stop timers — before redirecting); everything else is a host
  // page and just needs window.location.href.
  const detail = event && event.detail;
  if (!detail) return;
  if (detail.action === 'signout') {
    onLogout();
    return;
  }
  if (detail.href) {
    window.location.href = detail.href;
  }
}

function syncSidebarActive() {
  if (els.sidebar) {
    els.sidebar.activeId = state.currentView;
  }
  if (els.shell) {
    els.shell.activeNavId = state.currentView;
  }
}

function getTemplateLibrary() {
  if (!state.templates.length) return TEMPLATE_LIBRARY;
  const loadedIds = new Set(state.templates.map((template) => template.id));
  const merged = [...state.templates];
  for (const template of TEMPLATE_LIBRARY) {
    if (!loadedIds.has(template.id)) {
      merged.push(template);
    }
  }
  return merged;
}

async function refreshCurrentView() {
  if (!state.token) return;

  switch (state.currentView) {
    case 'home':
      // Also refresh installed connectors so the "N ready connectors" badge
      // reads current data (state.connectorIndex via countReadyConnectors).
      await Promise.all([
        loadDashboard(),
        loadTemplates(),
        loadAutomations(),
        loadHomeRecentRuns(),
        loadConnectors(),
        loadInstalledConnectors(),
        loadConnectorHealth()
      ]);
      rebuildConnectorIndex();
      await loadOnboardingState();
      break;
    case 'library':
      invalidateLibraryTable(createContext());
      await loadLibraryData();
      break;
    case 'library-detail': {
      const automationId = state.libraryDetail?.automationId;
      if (automationId) {
        try {
          await loadLibraryDetailAutomation(createContext(), automationId);
          // GAP #1: auto-load attachments if settings tab is active and not yet loaded
          const ld = state.libraryDetail;
          if (ld && ld.activeTab === 'settings' && ld.matterAttachments === null && !ld.matterAttachmentsLoading) {
            await loadMatterAttachments(createContext(), automationId);
          }
        } catch (err) {
          flash(err.message || 'Failed to load automation.', true);
        }
      }
      break;
    }
    case 'builder':
      await Promise.all([loadTemplates(), loadAutomations(), loadConnectors(), loadConnectorHealth(), loadMatters()]);
      await loadOnboardingState();
      break;
    case 'runs':
      // The Run History table loads its own page when it renders.
      invalidateRunsTable(createContext());
      break;
    case 'approvals':
      invalidateApprovalsTable(createContext());
      break;
    default:
      break;
  }

  restoreOnboardingDraft();
  renderCurrentView();
}

function renderCurrentView() {
  if (!state.token) return;

  const focusSnapshot = captureFocusSnapshot(els.viewContent);
  const context = createContext();

  if (state.currentView === 'home') {
    renderHome(context);
    configureHomeComposer();
    keepHomeLive();
  }
  if (state.currentView === 'library') renderLibrary(context);
  if (state.currentView === 'library-detail') renderLibraryDetail(context);
  // Library-detail dialogs live outside #view-content; close them on any other view.
  else syncLibraryDetailModals(context, {});
  if (state.currentView === 'builder') renderBuilder(context);
  if (state.currentView === 'runs') renderRuns(context);
  if (state.currentView === 'approvals') renderApprovals(context);

  restoreFocusSnapshot(els.viewContent, focusSnapshot);
}

// While a Home card's automation is running, re-read the automations every
// few seconds so its status turns to Succeeded or Failed on its own (shared
// LanaLivePoller; nothing is read while no run is live or Home is not open).
let homeLivePoller = null;
function homeHasLiveRun() {
  const RunStatus = window.LanaRunStatus;
  return Boolean(RunStatus) && (state.automations || [])
    .some((automation) => automation.last_run && RunStatus.isLive(RunStatus.stateOf(automation.last_run)));
}
function keepHomeLive() {
  if ((homeLivePoller && homeLivePoller.running) || !window.LanaLivePoller) return;
  homeLivePoller = window.LanaLivePoller.createLivePoller({
    intervalMs: 4000,
    idleIntervalMs: 4000,
    isActive: () => state.currentView === 'home' && homeHasLiveRun(),
    refresh: async () => {
      await loadAutomations();
      if (state.currentView === 'home') renderCurrentView();
    }
  }).start();
}

/**
 * Capture identity + selection of the currently focused form element so we
 * can restore it after a re-render. Without this, every keystroke in a
 * `data-filter-field` / `data-builder-field` input bounces focus to <body>
 * because the `input` event triggers `renderCurrentView()`, which wipes and
 * rebuilds `#view-content`.
 *
 * The snapshot uses stable selectors (id > data-* pair > name) rather than
 * referencing the old DOM node directly, because the node itself is gone
 * after the re-render — we need to look up its replacement in the new tree.
 */
function captureFocusSnapshot(container) {
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (!active || !container || !container.contains(active)) return null;

  const tag = active.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return null;

  const selector = buildStableSelector(active);
  if (!selector) return null;

  const snapshot = {
    selector,
    scrollTop: active.scrollTop || 0,
    scrollLeft: active.scrollLeft || 0
  };

  // `selectionStart` is meaningful only on text-like inputs and textareas.
  // Reading it on type="number"/"email"/"url"/etc. throws in some browsers.
  if (tag === 'TEXTAREA' || (tag === 'INPUT' && isSelectableInputType(active.type))) {
    try {
      snapshot.selectionStart = active.selectionStart;
      snapshot.selectionEnd = active.selectionEnd;
      snapshot.selectionDirection = active.selectionDirection || 'none';
    } catch (_error) {
      // Some input types throw on access — ignore and skip cursor restore.
    }
  }

  return snapshot;
}

function isSelectableInputType(type) {
  if (!type) return true; // default is 'text'
  return ['text', 'search', 'tel', 'url', 'password'].includes(type);
}

function buildStableSelector(el) {
  const esc = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape
    : (value) => String(value).replace(/["\\]/g, '\\$&');

  if (el.id) {
    return `#${esc(el.id)}`;
  }

  // Filter inputs: keyed on (viewKey, field)
  const filterView = el.dataset.filterView;
  const filterField = el.dataset.filterField;
  if (filterView && filterField) {
    return `[data-filter-view="${esc(filterView)}"][data-filter-field="${esc(filterField)}"]`;
  }

  // Builder top-level fields
  const builderField = el.dataset.builderField;
  if (builderField) {
    return `[data-builder-field="${esc(builderField)}"]`;
  }

  // Builder per-action config fields, keyed on (actionIndex, fieldName)
  const actionIndex = el.dataset.actionIndex;
  const actionField = el.dataset.actionField;
  if (actionIndex != null && actionField) {
    return `[data-action-index="${esc(actionIndex)}"][data-action-field="${esc(actionField)}"]`;
  }

  const overdueField = el.dataset.overdueField;
  if (overdueField) {
    const selectors = [`[data-overdue-field="${esc(overdueField)}"]`];
    if (el.dataset.overdueBucketIndex != null) {
      selectors.push(`[data-overdue-bucket-index="${esc(el.dataset.overdueBucketIndex)}"]`);
    }
    if (el.dataset.overdueBucketKey) {
      selectors.push(`[data-overdue-bucket-key="${esc(el.dataset.overdueBucketKey)}"]`);
    }
    if (el.dataset.overdueStageKey) {
      selectors.push(`[data-overdue-stage-key="${esc(el.dataset.overdueStageKey)}"]`);
    }
    return selectors.join('');
  }

  if (el.name) {
    return `[name="${esc(el.name)}"]`;
  }

  return null;
}

function restoreFocusSnapshot(container, snapshot) {
  if (!snapshot || !container) return;
  const next = container.querySelector(snapshot.selector);
  if (!next) return;

  try {
    next.focus({ preventScroll: true });
  } catch (_error) {
    return;
  }

  if (typeof next.scrollTop === 'number') {
    next.scrollTop = snapshot.scrollTop || 0;
    next.scrollLeft = snapshot.scrollLeft || 0;
  }

  if (snapshot.selectionStart != null && typeof next.setSelectionRange === 'function') {
    try {
      next.setSelectionRange(
        snapshot.selectionStart,
        snapshot.selectionEnd,
        snapshot.selectionDirection || 'none'
      );
    } catch (_error) {
      // Non-selectable input types throw — cursor position isn't meaningful.
    }
  }
}

async function onLogout() {
  if (state._isLoggingOut) return;
  state._isLoggingOut = true;
  try {
    if (state.token) {
      await fetchJson('/api/auth/logout', {
        method: 'POST',
        headers: authHeaders()
      });
    }
  } catch (error) {
    console.warn(error);
  }

  window.lanaAuthToken?.clear();
  localStorage.removeItem(STORAGE_KEYS.user);
  window.clearTimeout(state._onboardingSaveTimer);
  stopAuthLifecycle();
  state.token = '';
  state.user = null;
  state.dashboard = null;
  state._isLoggingOut = false;
  showLogin();
}

async function tryResumeSession() {
  try {
    const payload = await fetchJson('/api/auth/me', {
      headers: authHeaders()
    });
    if (!payload || !payload.user) return false;

    const user = payload.user;
    state.user = {
      id: user.id,
      email: user.email,
      firstName: user.first_name || user.firstName || '',
      lastName: user.last_name || user.lastName || '',
      organizationId: user.organization_id || user.organizationId || ''
    };

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(state.user));
      if (state.token) {
        window.lanaAuthToken?.set(state.token);
      }
    }

    startAuthLifecycle();
    showApp();
    await bootstrapApp();
    return true;
  } catch (_error) {
    return false;
  }
}

async function onAppClick(event) {
  if (event.target.closest('[data-check-data-go]')) {
    closeCheckDataModal();
    openDataConnectorsPage();
    return;
  }

  if (event.target.closest('[data-open-data-connectors]')) {
    openDataConnectorsPage();
    return;
  }

  const tryTemplateButton = event.target.closest('[data-template-try]');
  if (tryTemplateButton) {
    const templateId = tryTemplateButton.dataset.templateId;
    closeTemplateModal();
    gotoBuilder(templateId);
    return;
  }

  const navButton = event.target.closest('[data-open-view]');
  if (navButton) {
    setView(navButton.dataset.openView);
    await refreshCurrentView();
    return;
  }

  if (event.target.closest('[data-automate-tour]')) {
    if (window.LanaAppWalkthrough) window.LanaAppWalkthrough.show('automate');
    return;
  }

  // Library hero buttons name the view they open.
  const automateViewButton = event.target.closest('[data-automate-view]');
  if (automateViewButton) {
    // "New automation" opens a fresh builder, not whatever was left in it.
    if (automateViewButton.dataset.automateView === 'builder') gotoBuilder();
    else setView(automateViewButton.dataset.automateView);
    return;
  }

  const templateButton = event.target.closest('[data-template-id]');
  if (templateButton) {
    openTemplateModal(templateButton.dataset.templateId);
    return;
  }

  const homeRunButton = event.target.closest('[data-home-run-automation-id]');
  if (homeRunButton) {
    event.preventDefault();
    event.stopPropagation();
    const automationId = homeRunButton.dataset.homeRunAutomationId;
    if (automationId) {
      await runAutomationFromHome(automationId);
    }
    return;
  }

  const checkDataButton = event.target.closest('[data-template-check-data]');
  if (checkDataButton) {
    openCheckDataModal(checkDataButton.dataset.templateCheckData);
    return;
  }

  const openEventBrowserButton = event.target.closest('[data-open-event-browser]');
  if (openEventBrowserButton && window.LanaEventBrowser) {
    event.preventDefault();
    event.stopPropagation();
    const triggerSelect = document.getElementById('builder-trigger');
    const currentValue = triggerSelect ? triggerSelect.value : (openEventBrowserButton.dataset.eventBrowserCurrent || '');
    window.LanaEventBrowser.open({
      currentValue,
      onSelect: (eventType) => {
        if (triggerSelect) {
          triggerSelect.value = eventType;
          triggerSelect.dispatchEvent(new CustomEvent('lex-change', {
            bubbles: true,
            detail: { name: triggerSelect.name || '', value: eventType }
          }));
        }
      }
    });
    return;
  }

  // Library-detail internal event delegation — runs before the row-level
  // open-detail handler so inner buttons don't bubble into detail navigation.
  // The edit button returns false from handleLibraryDetailClick so it falls
  // through to the gotoBuilder handler below.
  if (state.currentView === 'library-detail') {
    const handled = await handleLibraryDetailClick(createContext(), event);
    if (handled) return;
  }

  // Edit button inside library-detail header — opens builder in edit mode.
  const editAutomationEl = event.target.closest('[data-ld-edit-automation]');
  if (editAutomationEl) {
    const automationId = editAutomationEl.dataset.ldEditAutomation;
    if (automationId) {
      gotoBuilder(undefined, automationId);
    }
    return;
  }

  // .automation-toggle must come BEFORE the row-level open-detail handler so
  // the deactivate/activate button inside the list item row doesn't also
  // trigger detail navigation.
  const activateButton = event.target.closest('.automation-toggle');
  if (activateButton) {
    await toggleAutomation(createContext(), activateButton.dataset.automationId, activateButton.dataset.enabled === 'true');
    return;
  }

  // Open library detail view when clicking an automation row.
  const openDetailEl = event.target.closest('[data-open-library-detail]');
  if (openDetailEl) {
    const automationId = openDetailEl.dataset.openLibraryDetail;
    if (automationId) {
      await gotoLibraryDetail(automationId);
    }
    return;
  }


  if (event.target.closest('#reset-builder-btn')) {
    const context = createContext();
    // In edit mode, confirm before replacing the loaded config with a template
    if (state.builder.editMode?.isEdit) {
      if (!(await window.Lex.Modal.confirmAsync('Start from a template', 'Replace current configuration with a Quick Start template? Unsaved changes will be lost.', { confirmText: 'Replace', variant: 'danger' }))) {
        return;
      }
      // Clear edit mode since user is explicitly starting fresh from a template
      state.builder.editMode = { isEdit: false, automationId: null, originalAutomation: null, loading: false };
    }
    applyTemplate(context, getSelectedTemplate(context));
    renderBuilder(context);
    return;
  }

  if (event.target.closest('#create-automation-btn')) {
    state.builder.publishModalOpen = false;
    const publishModal = document.getElementById('builder-publish-modal');
    if (publishModal) publishModal.open = false;
    await createAutomation(createContext());
    return;
  }

  // Cancel button in edit mode — navigate back to library without saving
  const cancelEditBtn = event.target.closest('[data-builder-cancel-edit]');
  if (cancelEditBtn) {
    const automationId = cancelEditBtn.dataset.editAutomationId || null;
    if (state.builder.editMode?.isEdit && builderIsDirty()) {
      if (!(await window.Lex.Modal.confirmAsync('Discard changes', 'Discard unsaved changes to this automation?', { confirmText: 'Discard', variant: 'danger' }))) {
        return;
      }
    }
    state.builder.editMode = { isEdit: false, automationId: null, originalAutomation: null, loading: false };
    setView('library');
    await refreshCurrentView();
    return;
  }

  if (event.target.closest('[data-open-publish-modal]')) {
    state.builder.publishModalOpen = true;
    renderBuilder(createContext());
    return;
  }

  // Activate/Deactivate from the builder edit banner
  const builderToggleActiveBtn = event.target.closest('[data-builder-toggle-active]');
  if (builderToggleActiveBtn) {
    const automationId = builderToggleActiveBtn.dataset.editAutomationId;
    const isEnabled = builderToggleActiveBtn.dataset.currentEnabled === 'true';
    if (!automationId) return;
    try {
      await fetchJson(`/api/automations/${encodeURIComponent(automationId)}/${isEnabled ? 'deactivate' : 'activate'}`, {
        method: 'POST',
        headers: authHeaders()
      });
      const editMode = state.builder.editMode;
      if (editMode?.originalAutomation) {
        editMode.originalAutomation.is_enabled = !isEnabled;
      }
      state.builder.publishMode = !isEnabled ? 'enabled' : 'disabled';
      await loadAutomations();
      renderCurrentView();
      flash(`Automation ${isEnabled ? 'deactivated' : 'activated'}.`);
    } catch (err) {
      flash(err.message || 'Failed to toggle activation.', true);
    }
    return;
  }

  // Delete from the builder edit banner
  const builderDeleteBtn = event.target.closest('[data-builder-delete]');
  if (builderDeleteBtn) {
    const automationId = builderDeleteBtn.dataset.editAutomationId;
    const automationName = builderDeleteBtn.dataset.editAutomationName || 'this automation';
    if (!automationId) return;
    if (!(await window.Lex.Modal.confirmAsync('Delete automation', `Delete "${automationName}"? This cannot be undone.`, { confirmText: 'Delete', variant: 'danger' }))) return;
    try {
      await fetchJson(`/api/v1/automations/${encodeURIComponent(automationId)}`, {
        method: 'DELETE',
        headers: authHeaders()
      });
      await loadAutomations();
      state.builder.editMode = { isEdit: false, automationId: null, originalAutomation: null, loading: false };
      flash('Automation deleted.');
      setView('library');
      await refreshCurrentView();
    } catch (err) {
      flash(err.message || 'Failed to delete automation.', true);
    }
    return;
  }

  if (event.target.closest('[data-close-publish-modal]')) {
    state.builder.publishModalOpen = false;
    renderBuilder(createContext());
    return;
  }

  if (event.target.closest('[data-app-action="validate-builder"]')) {
    validateBuilder(createContext());
    return;
  }

  if (event.target.closest('[data-run-matter-link]')) {
    return;
  }

  const openRunDetailButton = event.target.closest('[data-open-run-detail]');
  if (openRunDetailButton) {
    await openRunDetail(openRunDetailButton.dataset.openRunDetail);
    renderCurrentView();
    return;
  }

  if (event.target.closest('[data-close-run-detail]')) {
    forgetRequestedRun();
    state.selectedRunId = null;
    state.selectedRunDetail = null;
    state.selectedRunArtifactId = null;
    state.selectedRunArtifactDetail = null;
    state.selectedRunArtifactLoading = false;
    renderCurrentView();
    return;
  }

  const runArtifactViewButton = event.target.closest('[data-run-artifact-view]');
  if (runArtifactViewButton) {
    await loadRunArtifact(runArtifactViewButton.dataset.runArtifactView);
    return;
  }

  const runArtifactWorkspaceButton = event.target.closest('[data-run-artifact-open-workspace]');
  if (runArtifactWorkspaceButton) {
    openWorkspaceResourceUrl(runArtifactWorkspaceButton.dataset.runArtifactOpenWorkspace || '');
    return;
  }

  const runArtifactDownloadButton = event.target.closest('[data-run-artifact-download]');
  if (runArtifactDownloadButton) {
    const artifactId = runArtifactDownloadButton.dataset.runArtifactDownload;
    if (artifactId) {
      window.open(
        getApiUrl(`/api/v1/automation/artifacts/${encodeURIComponent(artifactId)}/download`),
        '_blank',
        'noopener'
      );
    }
    return;
  }

  if (event.target.closest('[data-close-run-artifact-preview]')) {
    state.selectedRunArtifactId = null;
    state.selectedRunArtifactDetail = null;
    state.selectedRunArtifactLoading = false;
    renderCurrentView();
    return;
  }

  const runControlButton = event.target.closest('[data-run-action][data-run-id]');
  if (runControlButton) {
    await controlRunExecution(runControlButton.dataset.runId, runControlButton.dataset.runAction);
    return;
  }

  if (event.target.closest('[data-close-approval-detail]')) {
    state.selectedApprovalId = null;
    state.selectedApprovalDetail = null;
    renderCurrentView();
    return;
  }

  const approvalActionButton = event.target.closest('[data-approval-action][data-approval-id]');
  if (approvalActionButton) {
    const drawer = approvalActionButton.closest('[data-approval-detail-drawer]');
    const comment = drawer?.querySelector('[data-approval-comment]')?.value || '';
    await decideApproval(
      approvalActionButton.dataset.approvalId,
      approvalActionButton.dataset.approvalAction,
      comment
    );
    return;
  }

  const libraryPageButton = event.target.closest('[data-library-page]');
  if (libraryPageButton) {
    const page = parseInt(libraryPageButton.dataset.libraryPage, 10);
    if (Number.isFinite(page) && state.filters.library) {
      state.filters.library.page = page;
      renderCurrentView();
    }
    return;
  }

  if (event.target.closest('[data-design-generate]')) {
    await generateAutomationDesign(createContext());
    return;
  }

  const addActionButton = event.target.closest('[data-add-action-type]');
  if (addActionButton) {
    addBuilderAction(createContext(), addActionButton.dataset.addActionType);
    renderBuilder(createContext());
    return;
  }

  const overdueSelectButton = event.target.closest('[data-overdue-select-cell]');
  if (overdueSelectButton) {
    const bucketKey = overdueSelectButton.dataset.overdueBucketKey;
    const stageKey = overdueSelectButton.dataset.overdueStageKey;
    if (bucketKey && stageKey) {
      selectOverdueReminderCell(createContext(), bucketKey, stageKey);
      renderBuilder(createContext());
      scheduleOnboardingSave();
    }
    return;
  }

  if (event.target.closest('[data-overdue-reset-defaults]')) {
    resetOverdueReminderMatrix(createContext());
    renderBuilder(createContext());
    scheduleOnboardingSave();
    return;
  }

  const removeActionButton = event.target.closest('[data-remove-action-index]');
  if (removeActionButton) {
    removeBuilderAction(createContext(), removeActionButton.dataset.removeActionIndex);
    renderBuilder(createContext());
    return;
  }

  const configureActionButton = event.target.closest('[data-configure-action-index]');
  if (configureActionButton) {
    selectBuilderAction(createContext(), configureActionButton.dataset.configureActionIndex);
    renderBuilder(createContext());
    return;
  }

  if (event.target.closest('[data-close-action-config]')) {
    selectBuilderAction(createContext(), null);
    renderBuilder(createContext());
    return;
  }

  const builderStepButton = event.target.closest('[data-builder-step]');
  if (builderStepButton) {
    state.builderStep = clampBuilderStep(parseInt(builderStepButton.dataset.builderStep, 10), 5);
    renderBuilder(createContext());
  }
}

function waitForNextPaint(minDelayMs = 120) {
  return new Promise((resolve) => {
    const schedule = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame.bind(window)
      : (callback) => setTimeout(callback, 16);

    schedule(() => {
      setTimeout(resolve, minDelayMs);
    });
  });
}

async function showLibraryLoadingState() {
  const token = LanaTime.nowMs();
  state.libraryLoadingToken = token;
  state.libraryLoading = true;
  renderCurrentView();

  await waitForNextPaint(180);

  if (state.libraryLoadingToken !== token) return;
  state.libraryLoading = false;
  renderCurrentView();
}

async function loadLibraryData() {
  const token = LanaTime.nowMs();
  state.libraryLoadingToken = token;
  state.libraryLoading = true;
  renderCurrentView();

  try {
    await Promise.all([loadTemplates(), loadAutomations()]);
  } finally {
    if (state.libraryLoadingToken === token) {
      state.libraryLoading = false;
    }
  }
}

async function onAppInput(event) {
  // Declared step settings forms keep every edit in their state as it is made.
  if (state.currentView === 'library-detail' && await handleStepInput(createContext(), event)) return;

  // Builder dropdowns are lex-select: their committed value arrives as
  // lex-change (handled like a native change). The input/change events of
  // the search box inside a lex-select are not field edits, and other lex
  // form controls emit lex-change alongside their own native events.
  if (event.type === 'lex-change') {
    if (event.target.tagName !== 'LEX-SELECT') return;
  } else if (event.target.closest && event.target.closest('lex-select')) {
    return;
  }
  const isCommit = event.type === 'change' || event.type === 'lex-change';

  // "Build with Lana" description — store without re-rendering so the textarea
  // keeps focus while typing (re-render wipes and rebuilds the DOM).
  const designPromptField = event.target.closest('[data-design-prompt]');
  if (designPromptField) {
    state.builder.designPrompt = designPromptField.value;
    return;
  }

  const overdueField = event.target.closest('[data-overdue-field]');
  if (overdueField) {
    updateOverdueReminderField(createContext(), overdueField);
    renderBuilder(createContext());
    scheduleOnboardingSave();
    return;
  }

  // Inline visibility selector in the builder edit page — PATCH immediately
  const builderVisibilityField = event.target.closest('[data-builder-visibility]');
  if (builderVisibilityField && isCommit) {
    const automationId = builderVisibilityField.dataset.editAutomationId;
    const nextVisibility = builderVisibilityField.value;
    if (!automationId) return;
    try {
      await fetchJson(`/api/v1/automations/${encodeURIComponent(automationId)}/visibility`, {
        method: 'PATCH',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ visibility: nextVisibility })
      });
      const editMode = state.builder.editMode;
      if (editMode?.originalAutomation) {
        editMode.originalAutomation.visibility = nextVisibility;
      }
      flash(`Visibility changed to ${nextVisibility === 'org_wide' ? 'Organization-Wide' : 'Private'}.`);
    } catch (err) {
      flash(err.message || 'Failed to update visibility.', true);
    }
    return;
  }

  const builderField = event.target.closest('[data-builder-field]');
  if (builderField) {
    const fieldName = builderField.dataset.builderField;
    state.builder[fieldName] = builderField.value;

    if (fieldName === 'scopeType') {
      if (builderField.value !== 'matter') {
        state.builder.matterId = '';
      } else if (!state.builder.matterId && state.matters.length) {
        state.builder.matterId = state.matters[0].matter_id || state.matters[0].id;
      }
    }

    if (fieldName === 'triggerMode') {
      const triggerOptions = builderField.value === 'scheduled'
        ? ['schedule.daily', 'schedule.weekly']
        : ['document.uploaded', 'connector.synced'];
      if (!triggerOptions.includes(state.builder.triggerEvent)) {
        state.builder.triggerEvent = triggerOptions[0];
      }
      syncBuilderJson(createContext());
      renderCurrentView();
      scheduleOnboardingSave();
      return;
    }

    if (fieldName === 'triggerEvent') {
      state.builder.triggerMode = String(builderField.value).startsWith('schedule.') ? 'scheduled' : 'event';
    }

    if (fieldName !== 'customJson' && fieldName !== 'matterSearch') {
      syncBuilderJson(createContext());
      const jsonField = document.getElementById('builder-json');
      if (jsonField && jsonField !== builderField) {
        jsonField.value = state.builder.customJson;
      }
    }

    if (fieldName === 'scopeType' || fieldName === 'matterId' || fieldName === 'matterSearch' || isCommit) {
      renderCurrentView();
    }

    scheduleOnboardingSave();
    return;
  }

  const actionField = event.target.closest('[data-action-field]');
  if (actionField) {
    const result = updateBuilderAction(
      createContext(),
      actionField.dataset.actionIndex,
      actionField.dataset.actionField,
      actionField.value
    );
    if (!result.ok) {
      flash(result.error || 'Unable to update step config.', true);
      return;
    }
    if (actionField.dataset.actionField !== 'config_json') {
      renderBuilder(createContext());
    }
    return;
  }

  const filterField = event.target.closest('[data-filter-view][data-filter-field]');
  if (filterField) {
    const { filterView, filterField: key } = filterField.dataset;
    if (state.filters[filterView]) {
      const nextValue = (key === 'page' || key === 'perPage')
        ? parseInt(filterField.value, 10)
        : filterField.value;
      state.filters[filterView][key] = Number.isNaN(nextValue) ? filterField.value : nextValue;
      if ((filterView === 'library' || filterView === 'runs') && key !== 'page') {
        state.filters[filterView].page = 1;
      }
      if (filterView === 'library') {
        await showLibraryLoadingState();
        return;
      }
      renderCurrentView();
    }
  }
}

/**
 * Navigate to the builder view.
 *
 * @param {string} [templateId]  - When set, apply this template (create mode).
 * @param {string} [automationId]     - When set, load an existing automation for editing.
 *                                  Takes precedence over templateId.
 */
function gotoBuilder(templateId, automationId) {
  const context = createContext();
  // An explicit choice (editing an automation, a template, or a fresh New
  // Automation) wins over the saved onboarding draft, which used to be merged
  // back over it once the builder's reference data finished loading.
  state.builderChoiceMade = true;

  if (automationId) {
    // Edit mode — reset to a clean base state first, then load automation async.
    // editMode.loading is set inside loadAutomationForEdit before the first render.
    state.builder = createBuilderState(null, state.matters);
    state.builder.editMode = { isEdit: false, automationId, originalAutomation: null, loading: true };
    state.builderStep = 1;
    state.builder.publishModalOpen = false;
    setView('builder');
    loadBuilderReferenceData().catch((error) => {
      console.warn('[automation] Failed to load builder reference data', error);
    });
    // Load automation asynchronously; loadAutomationForEdit calls renderCurrentView when done.
    loadAutomationForEdit(createContext(), automationId);
    return;
  }

  if (templateId) {
    const template = getTemplateLibrary().find((entry) => entry.id === templateId);
    applyTemplate(context, template);
  } else {
    // Fresh create: reset to default-template builder state so prior edit data
    // (name, description, JSON config, scope, etc.) doesn't carry over, then
    // clear the sample name and steps so a new automation starts empty.
    applyTemplate(context, getTemplateLibrary()[0]);
    clearBuilderToBlank(state.builder);
  }
  state.builderStep = 1;
  // Ensure editMode is clean for create flow
  state.builder.editMode = { isEdit: false, automationId: null, originalAutomation: null, loading: false };
  state.builder.publishModalOpen = false;
  setView('builder');
  renderCurrentView();
  loadBuilderReferenceData().catch((error) => {
    console.warn('[automation] Failed to load builder reference data', error);
  });
}

async function loadBuilderReferenceData() {
  if (state._builderReferenceDataPromise) return state._builderReferenceDataPromise;

  state._builderReferenceDataPromise = (async () => {
    const tasks = [];
    if (!state.templates.length || !state.actionCatalog.length) {
      tasks.push(loadTemplates());
      tasks.push(loadAutomations());
    }
    if (!state.matters.length) tasks.push(loadMatters());
    if (!state.connectors.length) tasks.push(loadConnectors());
    if (!state.installedConnectors.length) tasks.push(loadInstalledConnectors());
    if (!state.connectorHealth.length) tasks.push(loadConnectorHealth());
    if (!state.onboardingState) tasks.push(loadOnboardingState());

    if (tasks.length) {
      await Promise.allSettled(tasks);
      rebuildConnectorIndex();
      restoreOnboardingDraft();
      if (state.currentView === 'builder') renderCurrentView();
    }
  })();

  return state._builderReferenceDataPromise;
}

/**
 * Navigate to the library-detail view for the given automation.
 * Resets libraryDetail state, loads the automation, then optionally loads runs.
 *
 * @param {string} automationId
 */
async function gotoLibraryDetail(automationId) {
  if (!automationId) return;
  state.libraryDetail = createLibraryDetailState(automationId);
  setView('library-detail');
  renderCurrentView();
  try {
    await loadLibraryDetailAutomation(createContext(), automationId);
  } catch (err) {
    flash(err.message || 'Failed to load automation.', true);
  }
  renderCurrentView();
}

/**
 * Returns true when the builder JSON has diverged from the original automation's
 * config (i.e., the user has unsaved changes in edit mode).
 * Always returns false in create mode (there is nothing to compare against).
 *
 * @returns {boolean}
 */
function builderIsDirty() {
  if (!state.builder.editMode?.isEdit) return false;
  const original = state.builder.editMode.originalAutomation;
  if (!original) return false;
  try {
    const originalJson = JSON.stringify(original.automation_config || original.config || {}, null, 2);
    return state.builder.customJson !== originalJson;
  } catch (_err) {
    return false;
  }
}

function openTemplateModal(templateId) {
  const template = getTemplateLibrary().find((entry) => entry.id === templateId);
  if (!template || !els.templateModal) {
    gotoBuilder(templateId);
    return;
  }

  const steps = buildTemplateSteps(template);
  const appTypes = resolveTemplateAppTypes(template);

  els.templateModal.heading = template.name || 'Automation Template';
  els.templateModalDescription.textContent = template.description || template.bestFor || 'Use this template to launch your workflow quickly.';
  els.templateModalRecommended.textContent = template.bestFor || 'Recommended for you';
  els.templateModalApps.innerHTML = appTypes.map((typeLabel) => `
    <span class="template-modal-app">${escapeHtml(typeLabel)}</span>
  `).join('');
  els.templateModalSteps.innerHTML = steps.map((step, index) => `
    <li>
      <span class="template-step-number">${index + 1}</span>
      <span class="template-step-text">${formatStepWithCode(step)}</span>
    </li>
  `).join('');
  els.templateModalTry.dataset.templateId = template.id;
  setLexBtnText(els.templateModalTry, 'Continue to Builder');

  setModalOpen(els.templateModal, true);
}

function closeTemplateModal() {
  setModalOpen(els.templateModal, false);
}

function openCheckDataModal(templateId) {
  const template = getTemplateLibrary().find((entry) => entry.id === templateId);
  if (!template || !els.checkDataModal) {
    openDataConnectorsPage();
    return;
  }

  els.checkDataModalDescription.textContent = `Before using "${template.name}", confirm that required connector sources are installed, authorized, and healthy.`;
  els.checkDataModalHints.innerHTML = (template.connectorHints || []).map((hint) => `
    <span class="template-modal-app">${escapeHtml(hint)}</span>
  `).join('');
  els.checkDataModalSteps.innerHTML = [
    'Check that the apps this automation reads from and writes to are connected.',
    'Confirm auth and runtime readiness for each source.',
    'Return to the template library and continue to Builder.'
  ].map((step, index) => `
    <li>
      <span class="template-step-number">${index + 1}</span>
      <span class="template-step-text">${escapeHtml(step)}</span>
    </li>
  `).join('');

  setModalOpen(els.checkDataModal, true);
}

function closeCheckDataModal() {
  setModalOpen(els.checkDataModal, false);
}

function buildTemplateSteps(template) {
  if (Array.isArray(template.workflowSteps) && template.workflowSteps.length) {
    return template.workflowSteps;
  }

  const trigger = template.trigger || template.defaults?.triggerEvent || '';
  const message = template.defaults?.message || template.description || 'Run the configured automation action.';
  const scopeHint = template.scopeHint || 'Choose matter or organization scope and publish.';
  const sentences = window.AutomationTriggerSentences;
  const first = sentences ? sentences.triggerSentence(trigger) : 'When the chosen event happens.';

  return [
    first,
    message,
    scopeHint
  ];
}

function formatStepWithCode(step) {
  const text = String(step || '');
  const codeTokenPattern = /\b[a-z]+(?:\.[a-z_]+)+\b/g;
  const parts = [];
  let cursor = 0;
  let match;

  while ((match = codeTokenPattern.exec(text)) !== null) {
    if (match.index > cursor) {
      parts.push(escapeHtml(text.slice(cursor, match.index)));
    }
    parts.push(`<code>${escapeHtml(match[0])}</code>`);
    cursor = match.index + match[0].length;
  }

  if (cursor < text.length) {
    parts.push(escapeHtml(text.slice(cursor)));
  }

  return parts.join('');
}

function resolveTemplateAppTypes(template) {
  const typeLabelMap = {
    crm: 'CRM',
    communication: 'Communication',
    document_storage: 'Document Storage',
    productivity: 'Productivity',
    accounting: 'Financial',
    financial: 'Financial',
    billing: 'Billing',
    case_management: 'Case Management'
  };

  const normalizedCategories = new Set(
    (state.connectors || [])
      .map((connector) => normalizeText(connector?.metadata?.category))
      .filter(Boolean)
  );

  const inferred = new Set();
  const hints = Array.isArray(template.connectorHints) ? template.connectorHints : [];
  const trigger = normalizeText(template.trigger || template.defaults?.triggerEvent);

  for (const hint of hints) {
    const text = normalizeText(hint);
    if (text.includes('crm') || text.includes('sales')) inferred.add('crm');
    if (text.includes('document')) inferred.add('document_storage');
    if (text.includes('matter') || text.includes('case')) inferred.add('case_management');
    if (text.includes('communication') || text.includes('email') || text.includes('message')) inferred.add('communication');
    if (text.includes('report') || text.includes('sheet') || text.includes('calendar') || text.includes('task')) inferred.add('productivity');
    if (text.includes('account') || text.includes('finance') || text.includes('billing')) inferred.add('financial');
    if (text.includes('billing')) inferred.add('billing');
  }

  if (trigger.includes('document')) inferred.add('document_storage');
  if (trigger.includes('connector')) inferred.add('crm');
  if (trigger.includes('schedule')) inferred.add('productivity');

  const picked = [];
  for (const category of inferred) {
    if (normalizedCategories.size === 0 || normalizedCategories.has(category)) {
      picked.push(category);
    }
  }

  if (!picked.length) {
    for (const category of normalizedCategories) {
      if (typeLabelMap[category]) picked.push(category);
      if (picked.length >= 4) break;
    }
  }

  if (!picked.length) {
    return ['CRM', 'Document Storage', 'Communication'];
  }

  return [...new Set(picked.map((category) => typeLabelMap[category] || category))]
    .slice(0, 4);
}

async function loadDashboard() {
  // The current Core API does not expose an automation dashboard endpoint.
  // Keep the state initialized without probing a missing route at startup.
  state.dashboard = null;
}

async function loadTemplates() {
  try {
    const payload = await fetchJson('/api/templates', {
      headers: authHeaders()
    });
    state.templates = (payload.templates || []).map(normalizeTemplate).filter(Boolean);
  } catch (error) {
    console.warn('Failed to load automation templates', error);
    state.templates = [];
  }
}

async function loadAutomations() {
  try {
    const [automationsPayload, actionsPayload] = await Promise.all([
      fetchJson('/api/automations?limit=100', { headers: authHeaders() }),
      fetchJson('/api/automation-actions?limit=200', { headers: authHeaders() })
    ]);

    state.automations = automationsPayload.automations || [];
    state.actionCatalog = actionsPayload.data || [];
  } catch (error) {
    console.warn('Failed to load automations', error);
    state.automations = [];
    state.actionCatalog = [];
  }
}

async function loadMatters() {
  const payload = await fetchJson('/api/matters?limit=50&sort_by=updated_at&sort_order=desc', {
    headers: authHeaders()
  });

  state.matters = payload.matters || [];

  if (state.builder.scopeType === 'matter' && !state.builder.matterId && state.matters.length) {
    state.builder.matterId = state.matters[0].matter_id || state.matters[0].id;
  }
}

async function loadHomeRecentRuns() {
  const query = new URLSearchParams();
  query.set('limit', '10');
  query.set('offset', '0');
  query.set('sort_by', 'created_at');
  query.set('sort_dir', 'desc');

  try {
    const payload = await fetchJson(`/api/executions?${query.toString()}`, {
      headers: authHeaders()
    });
    state.homeRecentRuns = payload.data || payload.executions || [];
  } catch (error) {
    console.warn('[automation] Failed to load recent executions for Home.', error);
    state.homeRecentRuns = [];
  }
}

async function runAutomationFromHome(automationId) {
  const automation = state.automations.find((item) => {
    const id = item.automation_id || item.id;
    return String(id || '') === String(automationId);
  });
  const automationName = automation?.automation_name || automation?.name || 'Automation';

  state.homeRunBusyId = automationId;
  renderCurrentView();

  try {
    await fetchJson(`/api/v1/automations/${encodeURIComponent(automationId)}/execute`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    await recordAutomationTriggeredActivity(automation, automationId);
    await loadHomeRecentRuns();
    rememberHomeRecentRun(automationId, automationName);
    flash(`Triggered ${automationName}.`);
  } catch (error) {
    flash(error.message || 'Failed to trigger automation.', true);
  } finally {
    state.homeRunBusyId = null;
    renderCurrentView();
  }
}

function rememberHomeRecentRun(automationId, automationName) {
  const now = LanaTime.nowIso();
  state.homeRecentRuns = [
    {
      automation_id: automationId,
      automation_name: automationName,
      status: 'pending',
      created_at: now,
      started_at: now
    },
    ...(state.homeRecentRuns || []).filter((run) => {
      return String(run.automation_id || run.automationId || '') !== String(automationId);
    })
  ].slice(0, 10);
}

async function recordAutomationTriggeredActivity(automation, automationId) {
  const automationName = automation?.automation_name || automation?.name || 'Automation';

  try {
    await fetchJson('/api/v1/notifications/admin', {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'info',
        title: 'Automation triggered',
        body: `${automationName} was started from Automate Home.`,
        action_url: 'automation/index.html#runs'
      })
    });
    await refreshNotificationBadge();
  } catch (error) {
    console.warn('[automation] Failed to record automation trigger notification.', error);
  }
}

async function refreshNotificationBadge() {
  try {
    const payload = await fetchJson('/api/v1/notifications/unread-count', {
      headers: authHeaders()
    });
    const count = Number(payload?.unread_count || payload?.count || 0);
    if (els.topbar) {
      els.topbar.notificationCount = count;
    }
  } catch (error) {
    console.warn('[automation] Failed to refresh notification badge.', error);
  }
}

// The run the person asked for, recorded the moment they open or close it
// (shared LanaLivePoller.requestedSubject). A read is applied only while its
// run is still the requested one: a background refresh for run A that
// started after a click on run B, or an answer landing after the drawer
// closed, is dropped.
// The wiring lives in js/shared/run-detail-requests.js (unit tested).
const runRequests = window.AutomationRunDetailRequests.createRunDetailRequests({
  subject: window.LanaLivePoller ? window.LanaLivePoller.requestedSubject() : null,
  fetchDetail: (executionId) => fetchJson(`/api/executions/${encodeURIComponent(executionId)}`, { headers: authHeaders() }),
  apply: applyRunDetail
});
const { requestRun, forgetRequestedRun, openRunDetail, loadRunDetail } = runRequests;

function applyRunDetail(executionId, payload) {
  const opened = state.selectedRunId !== executionId;
  state.selectedRunId = executionId;
  state.selectedRunDetail = payload || null;
  if (opened) {
    state.selectedRunArtifactId = null;
    state.selectedRunArtifactDetail = null;
    state.selectedRunArtifactLoading = false;
  }
  // The open run is in the address (#run/<id>), so it can be linked to.
  if (state.currentView === 'runs') syncAutomationHistory('runs');
}

async function loadRunArtifact(artifactId) {
  if (!artifactId) return;
  state.selectedRunArtifactId = artifactId;
  state.selectedRunArtifactDetail = null;
  state.selectedRunArtifactLoading = true;
  renderCurrentView();

  try {
    const payload = await fetchJson(`/api/v1/automation/artifacts/${encodeURIComponent(artifactId)}`, {
      headers: authHeaders()
    });
    state.selectedRunArtifactDetail = payload?.data || payload || null;
  } catch (error) {
    state.selectedRunArtifactId = null;
    state.selectedRunArtifactDetail = null;
    flash(error.message || 'Failed to load artifact.', true);
  } finally {
    state.selectedRunArtifactLoading = false;
    renderCurrentView();
  }
}

async function controlRunExecution(executionId, action) {
  if (!executionId || !action) return;
  try {
    await fetchJson(`/api/executions/${executionId}/control`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ action })
    });
    invalidateRunsTable(createContext());
    if (state.selectedRunId === executionId) {
      await loadRunDetail(executionId);
    }
    renderCurrentView();
    flash(`Run ${action} request submitted.`);
  } catch (error) {
    flash(error.message || `Failed to ${action} run.`, true);
  }
}

async function loadInstalledConnectors() {
  try {
    const payload = await fetchJson('/api/integrations/connectors', {
      headers: authHeaders()
    });
    const list = payload?.data || payload?.connectors || [];
    state.installedConnectors = list;
    console.log('[connectors] loadInstalledConnectors:', {
      rawPayload: payload,
      count: list.length,
      sample: list.slice(0, 3).map((c) => ({
        id: c.id,
        connector_type: c.connector_type,
        source_type: c.source_type,
        type: c.type,
        name: c.name,
        source_name: c.source_name,
        has_ui_entry_point: Boolean(c.ui_entry_point),
        ui_entry_point: c.ui_entry_point
      }))
    });
  } catch (error) {
    console.warn('[connectors] Failed to load installed connectors', error);
    state.installedConnectors = [];
  }
}

function rebuildConnectorIndex() {
  state.connectorIndex = indexConnectors(state.installedConnectors || []);
  console.log('[connectors] rebuildConnectorIndex:', {
    count: state.connectorIndex.length,
    withUiEntry: state.connectorIndex.filter((c) => c.ui_entry_point).length,
    summary: state.connectorIndex.map((c) => ({
      id: c.id,
      connector_type: c.connector_type,
      name: c.name,
      ui: Boolean(c.ui_entry_point),
      dash: Boolean(c.dashboard),
      system: Boolean(c.isSystem)
    }))
  });
}

/**
 * Connectors are managed on the app-wide Data Connectors page, so every
 * Automate entry point that used to open its own Connectors view goes there.
 */
function openDataConnectorsPage() {
  if (window.Lex && window.Lex.Nav && typeof window.Lex.Nav.go === 'function') {
    window.Lex.Nav.go('data-connectors.html');
  }
}

async function loadConnectors() {
  let fetched = [];
  try {
    const payload = await fetchJson('/api/connectors', {
      headers: authHeaders(),
      timeoutMs: 8000
    });
    fetched = Array.isArray(payload.data)
      ? payload.data
      : (Array.isArray(payload.connectors) ? payload.connectors : []);
  } catch (error) {
    console.warn('Failed to load connector catalog', error);
  }

  // Always include SYSTEM_CONNECTORS in the readiness catalog so legacy
  // built-ins (Leadly, ActionStep, GoHighLevel) are visible in the table
  // even when the backend's registry catalog doesn't return them. Once
  // they're converted into ZIP-style imports with their own ui/index.html,
  // the backend will return them and this merge becomes a no-op.
  const fetchedIds = new Set(
    fetched.map((c) => String(c?.id || '').toLowerCase()).filter(Boolean)
  );
  const seedRows = SYSTEM_CONNECTORS
    .filter((sys) => !fetchedIds.has(String(sys.id || '').toLowerCase()))
    .map((sys) => ({
      id: sys.id,
      name: sys.name,
      description: sys.description,
      version: '1.0.0',
      authType: sys.auth_type,
      source: 'system',
      metadata: {
        name: sys.name,
        category: sys.category,
        description: sys.description
      },
      auth: { type: sys.auth_type }
    }));

  state.connectors = [...fetched, ...seedRows];
}

async function loadConnectorHealth() {
  try {
    const payload = await fetchJson('/api/connector-health', {
      headers: authHeaders(),
      timeoutMs: 8000
    });
    state.connectorHealth = payload.data || [];
  } catch (error) {
    console.warn('Failed to load connector health', error);
    state.connectorHealth = [];
  }
}

async function loadApprovalDetail(approvalId, fallbackApproval = null) {
  if (!approvalId) return;
  const localApproval = fallbackApproval || state.approvals.find((approval) => {
    const id = approval.approval_id || approval.id || approval.title || approval.approval_type || '';
    return String(id) === String(approvalId);
  }) || null;
  state.selectedApprovalId = approvalId;
  state.selectedApprovalDetail = localApproval || state.selectedApprovalDetail || null;

  try {
    const payload = await fetchJson(`/api/approvals/${encodeURIComponent(approvalId)}`, {
      headers: authHeaders()
    });
    state.selectedApprovalDetail = payload.data || payload.approval || payload || localApproval || null;
  } catch (error) {
    if (localApproval) {
      console.warn('Failed to load approval detail; showing inbox row payload instead.', error);
      flash('Showing available approval details only.', true);
      return;
    }
    throw error;
  }
}

async function decideApproval(approvalId, action, comments = '') {
  if (!approvalId || !['approve', 'reject'].includes(action)) return;

  state.approvalActioning = true;
  renderCurrentView();

  try {
    await fetchJson(`/api/approvals/${encodeURIComponent(approvalId)}/${action}`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ comments })
    });
    invalidateApprovalsTable(createContext());
    state.selectedApprovalId = null;
    state.selectedApprovalDetail = null;
    flash(`Approval ${action === 'approve' ? 'approved' : 'rejected'}.`);
  } catch (error) {
    flash(error.message || `Failed to ${action} approval.`, true);
  } finally {
    state.approvalActioning = false;
    renderCurrentView();
  }
}

async function loadOnboardingState() {
  try {
    const payload = await fetchJson('/api/onboarding-state', {
      headers: authHeaders()
    });
    state.onboardingState = payload.onboarding_state || null;
  } catch (error) {
    console.warn('Failed to load onboarding state', error);
    state.onboardingState = null;
  }
}

function restoreOnboardingDraft() {
  if (state.builderChoiceMade) return;
  const draft = state.onboardingState?.builder_draft;
  if (!draft || !Object.keys(draft).length) return;

  const templateId = draft.templateId;
  if (templateId && state.templates.length && !state.templates.some((template) => template.id === templateId)) {
    return;
  }

  mergeBuilderDraft(createContext(), draft);
}

async function saveOnboardingState() {
  if (!state.token) return;

  const context = createContext();
  const setupState = {
    connectors_reviewed: state.connectors.length > 0,
    ready_connectors: builderPreflight(context)[1]?.done || false,
    template_selected: Boolean(state.builder.templateId),
    builder_started: Boolean(state.builder.name && state.builder.message),
    builder_validated: configIsValid(state.builder),
    automation_published: state.automations.length > 0
  };

  const preferredNextStep = (buildChecklist(context).find((item) => !item.done) || { view: 'library' }).view;

  state.onboardingState = await fetchJson('/api/onboarding-state', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify({
      setup_state: setupState,
      preferred_next_step: preferredNextStep,
      builder_draft: state.builder
    })
  }).then((payload) => payload.onboarding_state || null);
}

function scheduleOnboardingSave() {
  if (!state.token) return;
  window.clearTimeout(state._onboardingSaveTimer);
  state._onboardingSaveTimer = window.setTimeout(() => {
    saveOnboardingState().catch((error) => {
      console.warn('Failed to persist onboarding state', error);
    });
  }, 500);
}

function renderUserChip() {
  if (!els.sidebar) return;

  // Primary nav is owned by the automation app — its own surfaces (Create
  // + SIDEBAR_NAV_ITEMS: Dashboard (the home), Runs, Approvals).
  const sections = [
    {
      id: 'main-actions',
      isStaticTop: true,
      items: [{ id: 'create', label: 'New Automation', icon: 'plus', isButton: true, onClick: 'openAutomationBuilder', variant: 'create-chat' }]
    },
    {
      id: 'navigation',
      items: SIDEBAR_NAV_ITEMS.map((item) => ({
        ...item,
        href: '#'
      }))
    }
  ];
  if (els.shell?.setSections) {
    els.shell.setSections(sections);
  } else {
    els.sidebar.sections = sections;
  }
  els.sidebar.activeId = state.currentView;

  // Footer (user block + canonical user menu + version) is shared with the
  // host shell — set via the LanaSidebarFooter helper so every sub-app
  // routes Settings/Connectors/Help/Admin to the same host pages.
  // The helper reads localStorage.user (same source the host's Lex.state
  // uses), so role gating + handle derivation match the host exactly.
  // Do NOT pass state.userProfile here — /api/users/me/profile returns a
  // sanitized shape that drops role_name, which would silently disable the
  // Administration item for admin users.
  if (window.LanaSidebarFooter) {
    window.LanaSidebarFooter.hydrate(els.sidebar, { pathPrefix: '../' });
  }
}

function authHeaders() {
  return {
    ...(state.token ? { Authorization: `Bearer ${state.token}` } : {})
  };
}

function parseJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(normalized));
    return decoded && typeof decoded === 'object' ? decoded : null;
  } catch (_error) {
    return null;
  }
}

function getTokenExpirationMs() {
  const payload = parseJwt(state.token);
  if (!payload || !payload.exp) return null;
  return Number(payload.exp) * 1000;
}

function stopAuthLifecycle() {
  if (state._tokenRefreshTimer) {
    window.clearTimeout(state._tokenRefreshTimer);
    state._tokenRefreshTimer = null;
  }
  if (state._activityHandler) {
    window.removeEventListener('click', state._activityHandler);
    window.removeEventListener('keydown', state._activityHandler);
    window.removeEventListener('mousemove', state._activityHandler);
    state._activityHandler = null;
  }
}

function scheduleTokenRefresh() {
  if (!state.token) return;
  if (state._tokenRefreshTimer) {
    window.clearTimeout(state._tokenRefreshTimer);
    state._tokenRefreshTimer = null;
  }

  const expiresAt = getTokenExpirationMs();
  if (!expiresAt) return;

  const now = LanaTime.nowMs();
  const oneHour = LanaTime.MS_PER_HOUR;
  const fiveMinutes = 5 * LanaTime.MS_PER_MINUTE;
  const refreshInMs = Math.max(Math.min(expiresAt - now - oneHour, oneHour), fiveMinutes);

  state._tokenRefreshTimer = window.setTimeout(() => {
    refreshAuthToken().catch(() => {});
  }, refreshInMs);
}

async function refreshAuthToken() {
  if (!state.token || state._isRefreshingToken || state._isLoggingOut) return;
  state._isRefreshingToken = true;
  try {
    const payload = await fetchJson('/api/auth/refresh', {
      method: 'GET',
      headers: authHeaders()
    });

    const nextToken = payload?.token;
    if (nextToken && nextToken !== state.token) {
      state.token = nextToken;
      window.lanaAuthToken?.set(state.token);
    }
  } catch (_error) {
    // Let existing 401/logout handling own terminal auth failures.
  } finally {
    state._isRefreshingToken = false;
    scheduleTokenRefresh();
  }
}

function startAuthLifecycle() {
  if (!state.token) return;
  stopAuthLifecycle();

  state._lastActivityAt = LanaTime.nowMs();
  state._activityHandler = () => {
    state._lastActivityAt = LanaTime.nowMs();
  };
  window.addEventListener('click', state._activityHandler, { passive: true });
  window.addEventListener('keydown', state._activityHandler, { passive: true });
  window.addEventListener('mousemove', state._activityHandler, { passive: true });

  scheduleTokenRefresh();
}

async function fetchJson(url, options = {}) {
  // Browser → canonical Lana API. The shared ApiClient owns the active Core
  // server URL; this wrapper preserves legacy automation paths and retries
  // equivalent /api/v1 routes when older unversioned paths are missing.
  const {
    headers: optionHeaders = {},
    _skipFallback = false,
    timeoutMs = 15000,
    signal: optionSignal,
    ...restOptions
  } = options;
  const baseHeaders = {
    'Content-Type': 'application/json',
    ...(state.token ? { Authorization: `Bearer ${state.token}` } : {})
  };
  const preferredUrl = !_skipFallback ? resolvePreferredApiUrl(url) : '';
  const apiPath = preferredUrl || url;
  const requestUrl = getApiUrl(apiPath);

  let timeoutId = null;
  let requestSignal = optionSignal;
  let controller = null;
  if (timeoutMs && Number(timeoutMs) > 0 && typeof AbortController !== 'undefined') {
    controller = new AbortController();
    requestSignal = controller.signal;
    timeoutId = window.setTimeout(() => controller.abort(), Number(timeoutMs));
    if (optionSignal) {
      if (optionSignal.aborted) {
        controller.abort();
      } else {
        optionSignal.addEventListener('abort', () => controller.abort(), { once: true });
      }
    }
  }

  let response;
  let payload;
  try {
    response = await fetch(requestUrl, {
      ...restOptions,
      ...(requestSignal ? { signal: requestSignal } : {}),
      headers: {
        ...baseHeaders,
        ...optionHeaders
      }
    });

    const contentType = response.headers.get('content-type') || '';
    payload = contentType.includes('application/json')
      ? await response.json()
      : await response.text();
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error('Request timed out.');
    }
    throw error;
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId);
  }

  if (!response.ok) {
    if (response.status === 404 && !_skipFallback) {
      const fallbackUrl = preferredUrl ? url : resolveApiFallbackUrl(url);
      if (fallbackUrl && fallbackUrl !== apiPath) {
        return fetchJson(fallbackUrl, {
          ...restOptions,
          headers: optionHeaders,
          timeoutMs,
          signal: optionSignal,
          _skipFallback: true
        });
      }
    }

    const message = getPayloadErrorMessage(payload);

    if (
      response.status === 401
      && !state._isLoggingOut
      && !String(url).includes('/auth/logout')
      && !String(url).includes('/auth/login')
      && !String(url).includes('/auth/discovery')
    ) {
      await onLogout();
    }

    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

function getPayloadErrorMessage(payload) {
  if (typeof payload === 'string') return payload;
  if (!payload || typeof payload !== 'object') return 'Request failed';

  const candidates = [
    payload.error,
    payload.message,
    payload.detail,
    payload.details && payload.details.message
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
    if (candidate && typeof candidate === 'object') {
      if (typeof candidate.message === 'string' && candidate.message.trim()) {
        return candidate.message;
      }
      try {
        return JSON.stringify(candidate);
      } catch (_error) {
        return 'Request failed';
      }
    }
  }

  return 'Request failed';
}

function flash(message, isError = false) {
  els.flash.textContent = message;
  els.flash.classList.remove('hidden', 'flash-error', 'flash-success');
  els.flash.classList.add(isError ? 'flash-error' : 'flash-success');

  window.clearTimeout(flash._timeoutId);
  flash._timeoutId = window.setTimeout(() => {
    els.flash.classList.add('hidden');
  }, 3500);
}

function createContext() {
  return {
    state,
    els,
    getTemplateLibrary,
    setView,
    renderCurrentView,
    refreshCurrentView,
    loadAutomations,
    saveOnboardingState,
    scheduleOnboardingSave,
    fetchJson,
    authHeaders,
    flash,
    configIsValid,
    gotoBuilder,
    gotoLibraryDetail,
    loadRunDetail,
    openRunDetail,
    loadApprovalDetail,
    decideApproval
  };
}
