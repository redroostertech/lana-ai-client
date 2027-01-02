/* catalog.js — Agent Studio workspace home.
   Combines a plain-language launchpad, deployed-agent roster, governed
   starting points, and a small outcomes pulse. All durable state remains in
   the @agents backend; this module only maps DTOs into the workspace view.

   Rules: IIFE, no regex, escaped dynamic HTML, hash navigation through ctx.app.
*/

'use strict';

  // The run's title: the task, cut at a whole word (Lex.Utils.truncateAtWord).
  function runTitle(text) {
    var utils = (window.Lex && window.Lex.Utils) || {};
    return typeof utils.truncateAtWord === 'function' ? utils.truncateAtWord(text, 100) : String(text || '').slice(0, 100);
  }


(function (global) {
  global.LanaAgentsApp = global.LanaAgentsApp || {};
  global.LanaAgentsApp.Views = global.LanaAgentsApp.Views || {};

  var escHtml = (typeof window !== 'undefined' && window.Lex && window.Lex.Utils && window.Lex.Utils.escapeHtml)
    ? window.Lex.Utils.escapeHtml
    : function (s) { return window.Lex.escapeHtml(s); };

  var timeAgo = (typeof window !== 'undefined' && window.Lex && window.Lex.Utils && window.Lex.Utils.timeAgo)
    ? window.Lex.Utils.timeAgo
    : function (s) { return s ? String(s) : ''; };

  var TEMPLATE = ''
    + '<main class="agents-page-container">'
    +   '<lex-app-hero eyebrow="Agent Studio" heading="Turn repeat work into" accent="reliable outcomes."'
    +     ' subtitle="Build an agent in a few guided steps, run it when you need it, and see exactly what it produced."'
    +     ' animation="orbit" steps="Build,Run,Review">'
    +     '<lex-btn id="agentsCreateBtn" variant="primary" size="lg" icon="plus">Build an agent</lex-btn>'
    +     '<lex-btn id="agentsImportBtn" variant="secondary" size="lg" icon="upload">Bring one from Claude</lex-btn>'
    +     '<lex-btn id="researchInstructions" variant="secondary" size="lg" hidden>Check research instructions</lex-btn>'
    +     '<lex-btn id="agentsTourBtn" variant="ghost" size="lg" leading-icon="play">Take the walkthrough</lex-btn>'
    +   '</lex-app-hero>'

    // The home, ranked like LANA Orcestr8's Control Center: what needs you,
    // what is working now, then your agents and recent outcomes
    // (GET /api/v1/agent-runs/dashboard, refreshed live).
    +   '<section class="agents-studio-metrics" aria-label="Workspace pulse">'
    +     '<lex-metric id="agentsMetricAttention" label="Needs you" value="..."></lex-metric>'
    +     '<lex-metric id="agentsMetricRunning" label="Working now" value="..."></lex-metric>'
    +     '<lex-metric id="agentsMetricCompleted" label="Finished this week" value="..."></lex-metric>'
    +     '<lex-metric id="agentsMetricFailed" label="Stopped this week" value="..."></lex-metric>'
    +   '</section>'

    +   '<section class="agents-home-now" aria-label="Right now">'
    +     '<div class="agents-home-panel agents-home-needs" aria-labelledby="agentsNeedsTitle">'
    +       '<div class="agents-studio-section-head">'
    +         '<div><span class="agents-studio-section-kicker">First</span><h2 id="agentsNeedsTitle">Needs you <span id="agentsNeedsCount" class="agents-home-count">0</span></h2></div>'
    +         '<lex-segmented id="agentsNeedsTabs" value="all"></lex-segmented>'
    +       '</div>'
    +       '<div id="agentsNeedsList" class="agents-home-list"><div class="agents-studio-outcome-loading"><lex-spinner size="sm"></lex-spinner><span>Checking what needs you...</span></div></div>'
    +     '</div>'
    +     '<div class="agents-home-panel agents-home-working" aria-labelledby="agentsWorkingTitle">'
    +       '<div class="agents-studio-section-head">'
    +         '<div><span class="agents-studio-section-kicker">Live</span><h2 id="agentsWorkingTitle">Working now</h2></div>'
    +       '</div>'
    +       '<div id="agentsWorkingList" class="agents-home-list"></div>'
    +     '</div>'
    +   '</section>'

    +   '<section class="agents-studio-roster" aria-labelledby="agentsRosterTitle">'
    +     '<div class="agents-studio-section-head agents-studio-section-head--roster">'
    +       '<div><span class="agents-studio-section-kicker">Your workspace</span><h2 id="agentsRosterTitle">Agents</h2></div>'
    +       '<div class="agents-studio-roster-tools">'
    +         '<lex-input id="agentsSearch" type="search" placeholder="Find an agent..." leading-icon="search" clearable></lex-input>'
    +         '<lex-segmented id="agentsFilterTabs" value="mine" options=\'[{"value":"mine","label":"My agents"},{"value":"templates","label":"Starting points"}]\'></lex-segmented>'
    +       '</div>'
    +     '</div>'
    +     '<div id="agentsLoading" class="agents-grid">'
    +       '<div class="agents-card-skeleton" aria-hidden="true"><div class="agents-skeleton-line agents-skeleton-line--avatar"></div><div class="agents-skeleton-line agents-skeleton-line--title"></div><div class="agents-skeleton-line agents-skeleton-line--text"></div><div class="agents-skeleton-line agents-skeleton-line--text-short"></div></div>'
    +       '<div class="agents-card-skeleton" aria-hidden="true"><div class="agents-skeleton-line agents-skeleton-line--avatar"></div><div class="agents-skeleton-line agents-skeleton-line--title"></div><div class="agents-skeleton-line agents-skeleton-line--text"></div><div class="agents-skeleton-line agents-skeleton-line--text-short"></div></div>'
    +       '<div class="agents-card-skeleton" aria-hidden="true"><div class="agents-skeleton-line agents-skeleton-line--avatar"></div><div class="agents-skeleton-line agents-skeleton-line--title"></div><div class="agents-skeleton-line agents-skeleton-line--text"></div><div class="agents-skeleton-line agents-skeleton-line--text-short"></div></div>'
    +     '</div>'
    +     '<div id="agentsGrid" class="agents-grid hidden"></div>'
    +     '<div id="agentsEmpty" class="agents-studio-empty hidden"></div>'
    +   '</section>'

    +   '<section class="agents-studio-recent" aria-labelledby="agentsRecentTitle">'
    +     '<div class="agents-studio-section-head">'
    +       '<div><span class="agents-studio-section-kicker">Recent work</span><h2 id="agentsRecentTitle">Outcomes</h2></div>'
    +       '<lex-btn id="agentsViewOutcomesBtn" variant="ghost" icon-right="arrow-right">See all outcomes</lex-btn>'
    +     '</div>'
    +     '<div id="agentsRecentOutcomes" class="agents-studio-outcome-list"><div class="agents-studio-outcome-loading"><lex-spinner size="sm"></lex-spinner><span>Loading recent outcomes...</span></div></div>'
    +   '</section>'

    +   '<lex-app-loop id="agentsJourney" kicker="A simple loop" heading="You always know what happens next."'
    +     ' steps="[{&quot;value&quot;:&quot;build&quot;,&quot;title&quot;:&quot;Build&quot;,&quot;text&quot;:&quot;Start with the outcome and choose what your agent may use.&quot;},{&quot;value&quot;:&quot;run&quot;,&quot;title&quot;:&quot;Run&quot;,&quot;text&quot;:&quot;Give it a task yourself or put recurring work on a schedule.&quot;},{&quot;value&quot;:&quot;review&quot;,&quot;title&quot;:&quot;Review outcomes&quot;,&quot;text&quot;:&quot;Open deliverables, approvals, and a clear record of the work.&quot;}]"></lex-app-loop>'

    +   '<lex-modal id="agentsRunModal" heading="Give this agent a task" size="md" confirm-text="Start run" cancel-text="Cancel" data-hoist>'
    +     '<div class="agents-run-modal-body"><p id="agentsRunModalText" class="agents-run-modal-text">Describe the outcome you need. You will be able to follow the work live.</p>'
    +       '<lex-textarea id="agentsRunInput" label="What should it do?" rows="5" auto-resize maxlength="1200" show-count placeholder="Example: Review this week’s open items and prepare a prioritized follow-up list..."></lex-textarea>'
    +       '<div class="agents-run-scope-field"><lex-select id="agentsRunScope" label="Run scope"></lex-select><span id="agentsRunScopeHint">Choose whether this run should use organization-wide data or one workspace.</span></div>'
    +       '<div id="agentsRunWorkspaceField" class="agents-run-workspace-field hidden"><lex-select id="agentsRunWorkspace" label="Where should it work?" placeholder="Choose a workspace..." searchable></lex-select><span id="agentsRunWorkspaceHint">This agent uses the selected workspace’s documents, tasks, and business context.</span></div>'
    +       '<div class="agents-run-safety"><span>✓</span><p><strong>You stay in control.</strong> This is a real run. Sensitive changes still pause for approval, and its work will appear in Outcomes.</p></div>'
    +     '</div>'
    +   '</lex-modal>'
    + '</main>';

  function el(id) { return document.getElementById(id); }
  function show(node) { if (node) node.classList.remove('hidden'); }
  function hide(node) { if (node) node.classList.add('hidden'); }

  function getKind(agent) {
    if (!agent) return 'custom';
    if (agent.is_system === true || agent.kind === 'system') return 'system';
    if (agent.is_system === false || agent.kind === 'custom') return 'custom';
    if (agent.organization_id === null || agent.organization_id === undefined) return agent.org_id ? 'custom' : 'system';
    return 'custom';
  }

  function humanize(value) {
    var parts = String(value || '').split('_').join(' ').split('-').join(' ').split(' ');
    var words = [];
    for (var i = 0; i < parts.length; i++) if (parts[i]) words.push(parts[i].charAt(0).toUpperCase() + parts[i].slice(1));
    return words.join(' ');
  }

  function scheduleLabel(schedule) {
    if (!schedule || schedule.enabled === false || !schedule.cron) return 'On demand';
    if (schedule.cron === '0 9 * * 1-5') return 'Weekday mornings';
    if (schedule.cron === '0 9 * * *') return 'Every morning';
    if (schedule.cron === '0 9 * * 1') return 'Every Monday';
    return 'Scheduled';
  }

  function contextProvidersFor(agent) {
    if (!agent) return [];
    if (Array.isArray(agent.context_providers)) return agent.context_providers;
    if (Array.isArray(agent.contextProviders)) return agent.contextProviders;
    return [];
  }

  function agentNeedsWorkspace(agent) {
    var providers = contextProvidersFor(agent);
    for (var i = 0; i < providers.length; i++) if (providers[i] && providers[i].scope === 'matter') return true;
    return false;
  }

  function runScopesFor(agent) {
    var configured = agent && (agent.run_scopes || agent.runScopes);
    var scopes = [];
    if (Array.isArray(configured)) {
      for (var i = 0; i < configured.length; i++) {
        var scope = String(configured[i] || '').toLowerCase();
        if ((scope === 'system' || scope === 'workspace') && scopes.indexOf(scope) === -1) scopes.push(scope);
      }
    }
    if (scopes.length) return scopes;
    return agentNeedsWorkspace(agent) ? ['workspace'] : ['system', 'workspace'];
  }

  function defaultRunScope(agent) {
    var scopes = runScopesFor(agent);
    if (scopes.length === 1) return scopes[0];
    return agentNeedsWorkspace(agent) ? 'workspace' : 'system';
  }

  function runScopeOptions(agent) {
    var scopes = runScopesFor(agent);
    var options = [];
    if (scopes.indexOf('system') !== -1) options.push({ value: 'system', label: 'System · Across the organization' });
    if (scopes.indexOf('workspace') !== -1) options.push({ value: 'workspace', label: 'Workspace · One workspace' });
    return options;
  }

  function workspaceOptions(workspaces) {
    var options = [];
    for (var i = 0; i < workspaces.length; i++) {
      var workspace = workspaces[i] || {};
      var value = workspace.id || workspace.matter_id;
      if (!value) continue;
      var name = workspace.name || workspace.matter_name || workspace.title || String(value);
      var client = workspace.client_name || (workspace.client && workspace.client.name) || '';
      options.push({ value: String(value), label: client ? name + ' · ' + client : name });
    }
    return options;
  }

  function buildRunPayload(input, matterId, scope, definitionId) {
    var value = String(input || '').trim();
    var resolvedScope = scope || (matterId ? 'workspace' : 'system');
    var payload = { input: { goal: value }, title: runTitle(value), scope: resolvedScope };
    if (resolvedScope === 'workspace' && matterId) payload.matter_id = matterId;
    if (definitionId) payload.definition_id = definitionId;
    return payload;
  }

  function createState() {
    return {
      allAgents: [],
      customAgents: [],
      templates: [],
      dashboard: null,
      needsTab: 'all',
      filter: 'mine',
      query: '',
      selectedAgent: null,
      workspaces: [],
      workspacesLoaded: false,
      workspacesLoading: false,
      destroyed: false,
      _unbindFns: []
    };
  }

  function setMetric(id, value) {
    var metric = el(id);
    if (metric) metric.value = String(value);
  }

  function updateMetrics(state) {
    var Model = global.AgentsDashboardModel;
    var dashboard = state.dashboard;
    if (!Model || !dashboard) return;
    var counts = dashboard.counts || {};
    setMetric('agentsMetricAttention', Model.countLabel(counts.needs_you, dashboard.capped));
    setMetric('agentsMetricRunning', Model.countLabel(counts.working, dashboard.capped));
    setMetric('agentsMetricCompleted', Model.countLabel(counts.succeeded, dashboard.capped));
    setMetric('agentsMetricFailed', Model.countLabel(counts.failed, dashboard.capped));
  }

  function findInstalledAgent(state, template) {
    for (var i = 0; i < state.customAgents.length; i++) {
      var agent = state.customAgents[i];
      if (agent.template_slug === template.slug || agent.slug === template.slug) return agent;
    }
    return null;
  }

  function renderCustomCard(agent) {
    var slug = escHtml(agent.slug || '');
    var definitionId = escHtml(agent.id || '');
    var name = escHtml(agent.name || humanize(agent.slug) || 'Untitled agent');
    var description = escHtml(agent.description || agent.summary || 'Ready for your next task.');
    var active = agent.is_active !== false;
    var tools = Array.isArray(agent.allowed_tools) ? agent.allowed_tools.length : 0;
    var visibility = agent.visibility === 'private' ? 'Only me' : (agent.visibility === 'workspace' ? 'Workspace' : 'Organization');
    var RunStatus = global.LanaRunStatus;
    var lastRun = RunStatus ? RunStatus.lastRunSummary(agent.last_run || null) : null;
    var live = Boolean(lastRun && RunStatus.isLive(lastRun.state));
    // Last run (server last_run): a running agent's avatar breathes and its
    // run line slides; a finished or failed run is marked with when.
    var runLine = lastRun
      ? '<div class="agents-card-run" data-agent-run-id="' + escHtml(lastRun.runId) + '"><span class="agents-card-run-label">Last run</span>'
        + '<lex-run-status status="' + escHtml(lastRun.state) + '"' + (lastRun.time ? ' time="' + escHtml(lastRun.time) + '"' : '') + (live ? ' bar' : '') + '></lex-run-status></div>'
      : '';
    return '<article class="agents-card agents-card--deployed' + (live ? ' agents-card--live' : '') + '" data-agent-slug="' + slug + '" data-agent-id="' + definitionId + '">'
      + '<div class="agents-card-top"><span class="agents-card-avatar">' + escHtml((agent.name || agent.slug || 'A').charAt(0).toUpperCase()) + '</span>'
      + '<span class="agents-card-status ' + (active ? 'agents-card-status--live' : 'agents-card-status--paused') + '"><i></i>' + (active ? 'Deployed' : 'Paused') + '</span></div>'
      + '<div class="agents-card-body"><h3>' + name + '</h3><p>' + description + '</p></div>'
      + '<div class="agents-card-facts"><span>' + escHtml(visibility) + '</span><span>' + tools + ' capabilit' + (tools === 1 ? 'y' : 'ies') + '</span><span>' + escHtml(scheduleLabel(agent.schedule)) + '</span></div>'
      + runLine
      + '<div class="agents-card-actions"><lex-btn variant="primary" size="sm" icon="play" data-action="run" data-agent-slug="' + slug + '" data-agent-id="' + definitionId + '"' + (active ? '' : ' disabled') + '>Run agent</lex-btn>'
      + '<lex-btn variant="ghost" size="sm" data-action="open" data-agent-slug="' + slug + '" data-agent-id="' + definitionId + '">Open</lex-btn></div></article>';
  }

  function renderTemplateCard(state, template) {
    var slug = escHtml(template.slug || '');
    var name = escHtml(template.name || humanize(template.slug));
    var description = escHtml(template.description || 'A governed LANA starting point.');
    var tools = Array.isArray(template.allowed_tools) ? template.allowed_tools.length : 0;
    var installed = findInstalledAgent(state, template);
    var definitionId = escHtml(template.id || '');
    return '<article class="agents-card agents-card--template" data-agent-slug="' + slug + '" data-agent-id="' + definitionId + '">'
      + '<div class="agents-card-top"><span class="agents-card-avatar agents-card-avatar--template">' + escHtml((template.name || template.slug || 'A').charAt(0).toUpperCase()) + '</span>'
      + '<span class="agents-card-status agents-card-status--starter">' + (installed ? 'Already added' : 'Starting point') + '</span></div>'
      + '<div class="agents-card-body"><h3>' + name + '</h3><p>' + description + '</p></div>'
      + '<div class="agents-card-facts"><span>' + tools + ' built-in capabilit' + (tools === 1 ? 'y' : 'ies') + '</span><span>Governed template</span></div>'
      + '<div class="agents-card-actions">'
      + (installed
        ? '<lex-btn variant="secondary" size="sm" data-action="open" data-agent-slug="' + escHtml(installed.slug) + '" data-agent-id="' + escHtml(installed.id || '') + '">Open agent</lex-btn>'
        : '<lex-btn variant="primary" size="sm" icon="plus" data-action="use-template" data-agent-slug="' + slug + '">Use this starting point</lex-btn>')
      + '<lex-btn variant="ghost" size="sm" data-action="preview" data-agent-slug="' + slug + '" data-agent-id="' + definitionId + '">Preview</lex-btn></div></article>';
  }

  function matchesSearch(agent, query) {
    if (!query) return true;
    var haystack = [agent.name, agent.slug, agent.description, agent.summary].join(' ').toLowerCase();
    return haystack.indexOf(query.toLowerCase()) !== -1;
  }

  function renderGrid(state) {
    var grid = el('agentsGrid');
    var empty = el('agentsEmpty');
    if (!grid || !empty) return;
    hide(el('agentsLoading'));
    var source = state.filter === 'templates' ? state.templates : state.customAgents;
    var filtered = source.filter(function (agent) { return matchesSearch(agent, state.query); });
    if (!filtered.length) {
      grid.innerHTML = '';
      hide(grid);
      if (state.query) {
        empty.innerHTML = '<lex-empty icon="search" message="No agents match that search" description="Try a different name or clear the search."></lex-empty>';
      } else if (state.filter === 'mine') {
        empty.innerHTML = '<div class="agents-studio-first-agent"><span class="agents-studio-first-mark">01</span><div><strong>Your first agent starts with one repeatable outcome.</strong><p>Choose a starting point, describe the job in your own words, and deploy it when everything looks right.</p></div><lex-btn id="agentsEmptyCreateBtn" variant="primary" icon="plus">Build your first agent</lex-btn></div>';
      } else {
        empty.innerHTML = '<lex-empty icon="bot" message="No starting points available" description="Ask an administrator to seed the LANA agent catalog."></lex-empty>';
      }
      show(empty);
      return;
    }
    var html = '';
    for (var i = 0; i < filtered.length; i++) html += state.filter === 'templates' ? renderTemplateCard(state, filtered[i]) : renderCustomCard(filtered[i]);
    grid.innerHTML = html;
    hide(empty);
    show(grid);
  }

  // ---- Home: needs you, working now, recent outcomes ----------------------

  function avatarLetter(name) {
    return escHtml(String(name || 'A').charAt(0).toUpperCase());
  }

  function renderNeedsYou(state) {
    var Model = global.AgentsDashboardModel;
    var holder = el('agentsNeedsList');
    if (!holder || !Model || !state.dashboard) return;
    var all = state.dashboard.needs_you || [];
    var counts = Model.needsTabCounts(all);
    var tabs = el('agentsNeedsTabs');
    if (tabs) {
      tabs.options = Model.NEEDS_TABS.map(function (tab) { return { value: tab.value, label: tab.label + ' ' + counts[tab.value] }; });
      tabs.value = state.needsTab;
    }
    var count = el('agentsNeedsCount');
    if (count) {
      var next = String(counts.all);
      if (count.textContent !== next && state.needsSeen) {
        count.classList.remove('agents-home-count--pop');
        void count.offsetWidth;
        count.classList.add('agents-home-count--pop');
      }
      count.textContent = next;
      state.needsSeen = true;
    }
    var items = Model.filterNeeds(all, state.needsTab);
    if (!items.length) {
      holder.innerHTML = '<div class="agents-home-empty"><strong>' + (all.length ? 'Nothing here right now.' : 'Nothing needs you.') + '</strong>'
        + '<span>' + (all.length ? 'Try another tab.' : 'Approvals, questions and runs that stopped will show up here first.') + '</span></div>';
      return;
    }
    holder.innerHTML = items.map(function (item) {
      var target = item.attention === 'stopped' ? 'run' : 'outcome';
      return '<button type="button" class="agents-home-row agents-home-row--' + escHtml(item.attention || 'needs') + '" data-home-target="' + target + '" data-run-id="' + escHtml(item.run_id) + '">'
        + '<span class="agents-home-avatar">' + avatarLetter(item.agent_name) + '<i class="agents-home-avatar-badge" aria-hidden="true"></i></span>'
        + '<span class="agents-home-row-copy"><strong>' + escHtml(Model.needSentence(item)) + '</strong>'
        + '<small>' + escHtml(item.title || 'Agent run') + (item.at ? ' · ' + escHtml(global.LanaRunStatus ? global.LanaRunStatus.shortAgo(item.at) : '') : '') + '</small></span>'
        + '<lex-run-status status="' + escHtml(item.status) + '" compact></lex-run-status>'
        + '<span class="agents-home-row-arrow" aria-hidden="true">→</span></button>';
    }).join('');
  }

  function renderWorkingNow(state) {
    var Model = global.AgentsDashboardModel;
    var holder = el('agentsWorkingList');
    if (!holder || !Model || !state.dashboard) return;
    var items = state.dashboard.working_now || [];
    if (!items.length) {
      holder.innerHTML = '<div class="agents-home-empty"><strong>No agents are working right now.</strong><span>Start a run from one of your agents and follow it here.</span></div>';
      return;
    }
    holder.innerHTML = items.map(function (item) {
      var line = Model.workingLine(item);
      return '<button type="button" class="agents-home-row agents-home-row--working" data-home-target="run" data-run-id="' + escHtml(item.run_id) + '">'
        + '<span class="agents-home-avatar agents-home-avatar--live">' + avatarLetter(item.agent_name) + '</span>'
        + '<span class="agents-home-row-copy"><strong>' + escHtml(line.who) + ' is working on ' + escHtml(line.what) + '</strong>'
        + '<small>Now: ' + escHtml(line.step) + '</small></span>'
        + '<lex-run-status status="' + escHtml(item.status) + '" bar></lex-run-status>'
        + '</button>';
    }).join('');
  }

  function renderRecentOutcomes(state) {
    var holder = el('agentsRecentOutcomes');
    if (!holder || !state.dashboard) return;
    var items = state.dashboard.recent || [];
    var ended = state.endedRuns || {};
    if (!items.length) {
      holder.innerHTML = '<div class="agents-studio-outcomes-empty"><span>No outcomes this week.</span><strong>Run an agent and its work will appear here.</strong></div>';
      return;
    }
    var RunStatus = global.LanaRunStatus;
    holder.innerHTML = items.map(function (item) {
      var settled = Boolean(ended[item.run_id]);
      return '<button type="button" class="agents-studio-outcome' + (settled ? ' lex-run-row--settled' : '') + '" data-outcome-id="' + escHtml(item.run_id) + '">'
        + '<span class="agents-home-avatar">' + avatarLetter(item.agent_name) + '</span>'
        + '<span class="agents-studio-outcome-copy"><strong>' + escHtml(item.title || 'Agent outcome') + '</strong><small>' + escHtml(item.agent_name || 'Agent') + '</small></span>'
        + '<span class="agents-studio-outcome-meta"><lex-run-status status="' + escHtml(item.status) + '"' + (settled ? ' settled' : '') + '></lex-run-status>'
        + '<small>' + escHtml(RunStatus ? RunStatus.shortAgo(item.at) : '') + '</small></span>'
        + '<span class="agents-studio-outcome-arrow">→</span></button>';
    }).join('');
  }

  function renderHome(state) {
    updateMetrics(state);
    renderNeedsYou(state);
    renderWorkingNow(state);
    renderRecentOutcomes(state);
  }

  function loadAgents(state, options) {
    var silent = Boolean(options && options.silent);
    if (!window.api || typeof window.api.get !== 'function') {
      var ready = function () { loadAgents(state); };
      state._lexReadyHandler = ready;
      document.addEventListener('lex-ready', ready, { once: true });
      return;
    }
    window.api.get('/api/v1/agents').then(function (response) {
      if (state.destroyed) return;
      var agents = Array.isArray(response) ? response : ((response && (response.data || response.agents)) || []);
      state.allAgents = Array.isArray(agents) ? agents : [];
      state.customAgents = state.allAgents.filter(function (agent) { return getKind(agent) === 'custom'; });
      state.templates = state.allAgents.filter(function (agent) { return getKind(agent) === 'system'; });
      if (!state.customAgents.length && !silent) {
        state.filter = 'templates';
        var filter = el('agentsFilterTabs');
        if (filter) filter.value = 'templates';
      }
      renderGrid(state);
    }).catch(function (err) {
      if (state.destroyed || silent) return;
      console.error('[agents] Failed to load workspace agents', err);
      hide(el('agentsLoading'));
      var empty = el('agentsEmpty');
      if (empty) empty.innerHTML = '<lex-empty icon="alert-circle" message="Agent workspace unavailable" description="Check the Agents service and try again."></lex-empty>';
      show(empty);
    });
  }

  function loadDashboard(state) {
    if (!window.api || typeof window.api.get !== 'function') return null;
    return window.api.get('/api/v1/agent-runs/dashboard').then(function (response) {
      if (state.destroyed) return;
      var dashboard = response || {};
      var RunStatus = global.LanaRunStatus;
      var moved = false;
      if (RunStatus) {
        // Runs that just ended pop once; any start or end refreshes the agent
        // cards so their last run follows (shared LanaRunStatus.trackTransitions).
        var rows = [].concat(dashboard.working_now || [], dashboard.needs_you || [], dashboard.recent || [])
          .map(function (item) { return { id: item.run_id, state: RunStatus.stateOf(item.status) }; });
        var seen = RunStatus.trackTransitions(state.runStates || null, rows);
        moved = Boolean(state.runStates) && (seen.ended.length > 0 || seen.started.length > 0);
        state.runStates = seen.next;
        state.endedRuns = {};
        seen.ended.forEach(function (entry) { state.endedRuns[entry.id] = true; });
      }
      state.dashboard = dashboard;
      renderHome(state);
      if (moved) loadAgents(state, { silent: true });
      keepHomeLive(state);
    }).catch(function (err) {
      if (state.destroyed) return;
      console.warn('[agents] Agents home unavailable', err);
      if (!state.dashboard) {
        state.dashboard = { counts: {}, needs_you: [], working_now: [], recent: [] };
        renderHome(state);
      }
    });
  }

  // The home follows along on screen: every few seconds while an agent is
  // working, slower otherwise (shared LanaLivePoller, paused while hidden).
  function keepHomeLive(state) {
    var Poller = global.LanaLivePoller;
    if (!Poller || (state.homePoller && state.homePoller.running)) return;
    state.homePoller = Poller.createLivePoller({
      intervalMs: 4000,
      idleIntervalMs: 20000,
      isActive: function () { return !state.destroyed; },
      isLive: function () { return Boolean(state.dashboard && (state.dashboard.working_now || []).length); },
      refresh: function () { return loadDashboard(state); }
    }).start();
  }

  function findAgent(state, slug, definitionId) {
    for (var i = 0; i < state.allAgents.length; i++) {
      if (definitionId && String(state.allAgents[i].id || '') === String(definitionId)) return state.allAgents[i];
    }
    for (var j = 0; j < state.allAgents.length; j++) if (state.allAgents[j].slug === slug) return state.allAgents[j];
    return null;
  }

  function openRunModal(state, slug, definitionId) {
    var agent = findAgent(state, slug, definitionId);
    state.selectedAgent = agent || { slug: slug };
    var modal = el('agentsRunModal');
    var input = el('agentsRunInput');
    var workspace = el('agentsRunWorkspace');
    var scope = el('agentsRunScope');
    if (input) input.value = '';
    if (workspace) workspace.value = '';
    if (scope) {
      var scopes = runScopesFor(state.selectedAgent);
      scope.options = runScopeOptions(state.selectedAgent);
      scope.value = defaultRunScope(state.selectedAgent);
      scope.disabled = scopes.length === 1;
    }
    syncRunScope(state);
    if (modal) {
      modal.heading = 'Run ' + (state.selectedAgent.name || humanize(slug));
      modal.open = true;
    }
  }

  function populateRunWorkspaces(state) {
    var select = el('agentsRunWorkspace');
    if (!select) return;
    select.options = workspaceOptions(state.workspaces);
    select.disabled = false;
    if (!state.workspaces.length) setText('agentsRunWorkspaceHint', 'No active workspaces are available. Create or activate one before starting this agent.');
    else setText('agentsRunWorkspaceHint', 'This agent uses the selected workspace’s documents, tasks, and business context.');
  }

  function syncRunScope(state) {
    var scopeSelect = el('agentsRunScope');
    var workspace = el('agentsRunWorkspace');
    var workspaceField = el('agentsRunWorkspaceField');
    var scope = scopeSelect && scopeSelect.value ? String(scopeSelect.value) : defaultRunScope(state.selectedAgent);
    if (scope === 'workspace') {
      show(workspaceField);
      setText('agentsRunScopeHint', 'This run is isolated to one workspace and its documents, tasks, contacts, and connected data.');
      loadRunWorkspaces(state);
      return;
    }
    if (workspace) workspace.value = '';
    hide(workspaceField);
    setText('agentsRunScopeHint', 'This run can work across organization-level analytics, tables, and connected data.');
  }

  function setText(id, value) {
    var node = el(id);
    if (node) node.textContent = value == null ? '' : String(value);
  }

  function loadRunWorkspaces(state) {
    if (state.workspacesLoaded) { populateRunWorkspaces(state); return; }
    if (state.workspacesLoading || !window.api || typeof window.api.getMatters !== 'function') return;
    state.workspacesLoading = true;
    var select = el('agentsRunWorkspace');
    if (select) select.disabled = true;
    setText('agentsRunWorkspaceHint', 'Loading active workspaces...');
    window.api.getMatters(1, 100, { status: 'active', sort_by: 'updated_at', sort_order: 'desc' }).then(function (response) {
      if (state.destroyed) return;
      var matters = Array.isArray(response) ? response : ((response && (response.matters || response.data)) || []);
      state.workspaces = Array.isArray(matters) ? matters : [];
      state.workspacesLoaded = true;
      state.workspacesLoading = false;
      populateRunWorkspaces(state);
    }).catch(function () {
      if (state.destroyed) return;
      state.workspaces = [];
      state.workspacesLoading = false;
      if (select) select.disabled = false;
      setText('agentsRunWorkspaceHint', 'Workspaces could not be loaded. Close this window and try again.');
    });
  }

  function submitRun(ctx, state) {
    if (!state.selectedAgent || !state.selectedAgent.slug) return;
    var input = el('agentsRunInput');
    var value = input && input.value != null ? String(input.value).trim() : '';
    if (!value) { if (window.Lex && window.Lex.Toast) window.Lex.Toast.error('Describe the outcome you need first.'); return; }
    var workspace = el('agentsRunWorkspace');
    var scopeSelect = el('agentsRunScope');
    var scope = scopeSelect && scopeSelect.value ? String(scopeSelect.value) : defaultRunScope(state.selectedAgent);
    var matterId = workspace && workspace.value ? String(workspace.value) : '';
    if (scope === 'workspace' && !matterId) { if (window.Lex && window.Lex.Toast) window.Lex.Toast.error('Choose the workspace where this agent should work.'); return; }
    var modal = el('agentsRunModal');
    if (modal) modal.loading = true;
    window.api.post('/api/v1/agents/' + encodeURIComponent(state.selectedAgent.slug) + '/runs', buildRunPayload(value, matterId, scope, state.selectedAgent.id)).then(function (response) {
      if (state.destroyed) return;
      var runId = (response && response.run && response.run.id) || (response && response.data && response.data.id) || (response && response.id) || (response && response.run_id);
      if (modal) { modal.loading = false; modal.open = false; }
      if (window.Lex && window.Lex.Toast) window.Lex.Toast.success('Agent started');
      if (runId) ctx.app.setView('agentRun', { runId: runId });
      else ctx.app.setView('activity');
    }).catch(function (err) {
      if (state.destroyed) return;
      if (modal) modal.loading = false;
      var status = err && (err.status || (err.response && err.response.status));
      var message = status === 403 ? 'You do not have permission to run this agent.' : 'LANA could not start this agent.';
      if (window.Lex && window.Lex.Toast) window.Lex.Toast.error(message);
    });
  }

  function bind(state, node, eventName, handler) {
    if (!node) return;
    node.addEventListener(eventName, handler);
    state._unbindFns.push(function () { node.removeEventListener(eventName, handler); });
  }

  function wire(rootEl, ctx, state) {
    state._unbindFns.push(global.LanaAgentsApp.bindResearchInstructions(el('researchInstructions')));
    bind(state, el('agentsCreateBtn'), 'click', function () { ctx.app.setView('create'); });
    bind(state, el('agentsTourBtn'), 'click', function () { if (global.LanaAppWalkthrough) global.LanaAppWalkthrough.show('agents'); });
    bind(state, el('agentsImportBtn'), 'click', function () { ctx.app.setView('create', { mode: 'import' }); });
    bind(state, el('agentsViewOutcomesBtn'), 'click', function () { ctx.app.setView('activity'); });
    bind(state, el('agentsFilterTabs'), 'lex-change', function (event) {
      state.filter = (event && event.detail && event.detail.value) || 'mine';
      renderGrid(state);
    });
    bind(state, el('agentsSearch'), 'lex-input', function (event) {
      state.query = (event && event.detail && event.detail.value) || '';
      renderGrid(state);
    });
    bind(state, el('agentsEmpty'), 'click', function (event) {
      if (event.target.closest('#agentsEmptyCreateBtn')) ctx.app.setView('create');
    });
    bind(state, el('agentsJourney'), 'lex-app-loop-select', function (event) {
      var action = event.detail && event.detail.value;
      if (!action) return;
      if (action === 'build') ctx.app.setView('create');
      else if (action === 'review') ctx.app.setView('activity');
      else {
        state.filter = 'mine';
        var filter = el('agentsFilterTabs');
        if (filter) filter.value = 'mine';
        renderGrid(state);
        var roster = document.querySelector('.agents-studio-roster');
        if (roster) roster.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    bind(state, el('agentsGrid'), 'click', function (event) {
      var button = event.target.closest('[data-action]');
      var card = event.target.closest('[data-agent-slug]');
      if (!button && !card) return;
      var slug = (button && button.getAttribute('data-agent-slug')) || (card && card.getAttribute('data-agent-slug'));
      var definitionId = (button && button.getAttribute('data-agent-id')) || (card && card.getAttribute('data-agent-id')) || '';
      var action = button && button.getAttribute('data-action');
      if (!button) { ctx.app.setView('agentDetail', { slug: slug, definitionId: definitionId }); return; }
      event.stopPropagation();
      if (action === 'run') openRunModal(state, slug, definitionId);
      if (action === 'open' || action === 'preview') ctx.app.setView('agentDetail', { slug: slug, definitionId: definitionId });
      if (action === 'use-template') ctx.app.setView('create', { templateSlug: slug });
    });
    bind(state, el('agentsNeedsTabs'), 'lex-change', function (event) {
      state.needsTab = (event && event.detail && event.detail.value) || 'all';
      renderNeedsYou(state);
    });
    var openHomeRow = function (event) {
      var row = event.target.closest('[data-home-target]');
      if (!row || !row.getAttribute('data-run-id')) return;
      var runId = row.getAttribute('data-run-id');
      if (row.getAttribute('data-home-target') === 'run') ctx.app.setView('agentRun', { runId: runId });
      else ctx.app.setView('activityDetail', { id: runId });
    };
    bind(state, el('agentsNeedsList'), 'click', openHomeRow);
    bind(state, el('agentsWorkingList'), 'click', openHomeRow);
    bind(state, el('agentsRecentOutcomes'), 'click', function (event) {
      var row = event.target.closest('[data-outcome-id]');
      if (row && row.getAttribute('data-outcome-id')) ctx.app.setView('activityDetail', { id: row.getAttribute('data-outcome-id') });
    });
    bind(state, el('agentsRunModal'), 'lex-confirm', function () { submitRun(ctx, state); });
    bind(state, el('agentsRunScope'), 'lex-change', function () { syncRunScope(state); });
  }

  // The walkthrough (js/walkthroughs/agents-walkthrough.js): its last page opens the builder.
  function registerWalkthrough(ctx) {
    var tours = global.LanaAppWalkthrough;
    if (!tours || !global.AgentsWalkthrough) return false;
    tours.register('agents', {
      brand: 'AGENTS.',
      pages: global.AgentsWalkthrough.pages,
      onAction: function (action) { if (action === 'create') ctx.app.setView('create'); }
    });
    return true;
  }

  function render(rootEl, ctx) {
    rootEl.innerHTML = TEMPLATE;
    var state = createState();
    rootEl._catalogState = state;
    wire(rootEl, ctx, state);
    loadAgents(state);
    loadDashboard(state);
    if (registerWalkthrough(ctx)) global.LanaAppWalkthrough.showFirstRun('agents');
  }

  function destroy(rootEl) {
    var state = rootEl && rootEl._catalogState;
    if (!state) return;
    state.destroyed = true;
    if (state.homePoller) state.homePoller.stop();
    if (state._lexReadyHandler) document.removeEventListener('lex-ready', state._lexReadyHandler);
    for (var i = 0; i < state._unbindFns.length; i++) {
      try { state._unbindFns[i](); } catch (_err) { /* ignored */ }
    }
    state._unbindFns = [];
    rootEl._catalogState = null;
  }

  global.LanaAgentsApp.Views.catalog = {
    render: render,
    destroy: destroy,
    __test: {
      agentNeedsWorkspace: agentNeedsWorkspace,
      runScopesFor: runScopesFor,
      defaultRunScope: defaultRunScope,
      buildRunPayload: buildRunPayload
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
