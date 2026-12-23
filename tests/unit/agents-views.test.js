/**
 * Unit tests for Agent Studio view helpers.
 *
 * The view modules are IIFEs that attach to `window.LanaAgentsApp.Views`
 * and expose pure helpers via `__test` for unit testing. We load each
 * file into a sandboxed VM context and exercise the `__test` surface.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createContext() {
  const ctx = {
    console: {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
      debug: jest.fn()
    },
    setTimeout,
    clearTimeout,
    document: {
      createElement: () => ({ textContent: '', innerHTML: '' }),
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: () => null
    },
    sessionStorage: {
      _store: {},
      getItem(k) { return this._store[k] || null; },
      setItem(k, v) { this._store[k] = String(v); },
      removeItem(k) { delete this._store[k]; }
    }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  return vm.createContext(ctx);
}

function loadView(relPath, context) {
  const abs = path.join(__dirname, '..', '..', relPath);
  const code = fs.readFileSync(abs, 'utf8');
  vm.runInContext(code, context);
}

// ---------------------------------------------------------------------------
// agent-create.js
// ---------------------------------------------------------------------------

describe('agent-create view: pure helpers', () => {
  let testApi;

  beforeAll(() => {
    const ctx = createContext();
    loadView('src/agents/js/views/agent-create.js', ctx);
    testApi = ctx.window.LanaAgentsApp.Views.create.__test;
  });

  test('workspace labels name the client once', () => {
    const labels = testApi.workspaceOptions([
      { id: 'm1', name: 'Estate planning intake: Jordan Ellis', client_name: 'Jordan Ellis' },
      { id: 'm2', name: 'Reyes Estate Plan', client_name: 'Morgan Reyes' }
    ]).map((o) => o.label);
    expect(labels).toEqual(['Estate planning intake: Jordan Ellis', 'Reyes Estate Plan · Morgan Reyes']);
  });

  test('exposes the test surface', () => {
    expect(testApi).toBeTruthy();
    expect(typeof testApi.buildCreateBody).toBe('function');
    expect(typeof testApi.formatMissingConnectorsMessage).toBe('function');
    expect(typeof testApi.computeFallbackRecentTools).toBe('function');
    expect(typeof testApi.parseClaudeSource).toBe('function');
    expect(typeof testApi.mapClaudeImport).toBe('function');
    expect(typeof testApi.recommendTemplateForGoal).toBe('function');
    expect(typeof testApi.templateNeedsWorkspace).toBe('function');
    expect(typeof testApi.buildFirstRunBody).toBe('function');
    expect(typeof testApi.runModeToSchedule).toBe('function');
  });

  describe('buildCreateBody', () => {
    test('returns null when no template is selected', () => {
      const out = testApi.buildCreateBody({ selectedTpl: null }, { name: 'X', selectedTools: [] });
      expect(out).toBeNull();
    });

    test('builds the canonical POST body for a happy path', () => {
      const state = { selectedTpl: { slug: 'connector-triage', name: 'Connector Triage' } };
      const out = testApi.buildCreateBody(state, {
        name: '  My Agent  ',
        description: '  helpful  ',
        modelSlot: 'agentic',
        selectedTools: ['search_documents', 'clone_matter'],
        scheduleEnabled: false,
        discoverable: true,
        visibility: 'private'
      });
      expect(out).toEqual({
        template_slug: 'connector-triage',
        name: 'My Agent',
        description: 'helpful',
        allowed_tools: ['search_documents', 'clone_matter'],
        discoverable: true,
        visibility: 'private',
        model_slot: 'agentic'
      });
    });

    test('falls back to template name when display name is empty', () => {
      const state = { selectedTpl: { slug: 'a', name: 'Agent A' } };
      const out = testApi.buildCreateBody(state, { name: '', selectedTools: [], discoverable: false });
      expect(out.name).toBe('Agent A');
    });

    test('embeds schedule block when scheduleEnabled is true', () => {
      const state = { selectedTpl: { slug: 'a', name: 'Agent A' } };
      const out = testApi.buildCreateBody(state, {
        name: 'X',
        selectedTools: [],
        discoverable: false,
        scheduleEnabled: true,
        scheduleCron: '0 9 * * 1-5',
        scheduleTimezone: 'America/Chicago'
      });
      expect(out.schedule).toEqual({ enabled: true, cron: '0 9 * * 1-5', timezone: 'America/Chicago' });
    });

    test('omits model_slot when not provided', () => {
      const state = { selectedTpl: { slug: 'a', name: 'A' } };
      const out = testApi.buildCreateBody(state, { name: 'X', selectedTools: [], discoverable: false });
      expect(Object.prototype.hasOwnProperty.call(out, 'model_slot')).toBe(false);
    });

    test('keeps migration metadata and the optional first task out of the definition payload', () => {
      const state = { selectedTpl: { slug: 'a', name: 'A' } };
      const out = testApi.buildCreateBody(state, {
        name: 'Imported helper',
        description: 'Creates a weekly summary.',
        selectedTools: ['search_documents'],
        discoverable: false,
        sourceText: 'private CLAUDE.md instructions',
        firstTask: 'Create the first summary'
      });

      expect(out).not.toHaveProperty('sourceText');
      expect(out).not.toHaveProperty('firstTask');
      expect(out).toEqual({
        template_slug: 'a',
        name: 'Imported helper',
        description: 'Creates a weekly summary.',
        allowed_tools: ['search_documents'],
        discoverable: false,
        visibility: 'private'
      });
    });

    test('scopes a workspace agent with the canonical matter id', () => {
      const state = { selectedTpl: { slug: 'a', name: 'Agent A' } };
      const out = testApi.buildCreateBody(state, {
        name: 'Workspace helper',
        description: 'Helps one workspace.',
        selectedTools: [],
        discoverable: true,
        visibility: 'workspace',
        visibilityMatterId: 'matter-7'
      });
      expect(out.visibility).toBe('workspace');
      expect(out.matter_id).toBe('matter-7');
    });

    test('uses shared for organization access without leaking a workspace id', () => {
      const state = { selectedTpl: { slug: 'a', name: 'Agent A' } };
      const out = testApi.buildCreateBody(state, {
        name: 'Org helper',
        description: 'Helps the organization.',
        selectedTools: [],
        visibility: 'shared',
        visibilityMatterId: 'stale-matter'
      });
      expect(out.visibility).toBe('shared');
      expect(out).not.toHaveProperty('matter_id');
    });
  });

  describe('formatMissingConnectorsMessage', () => {
    test('lists all missing connector ids', () => {
      const msg = testApi.formatMissingConnectorsMessage(['gmail', 'salesforce']);
      expect(msg).toContain('gmail');
      expect(msg).toContain('salesforce');
    });

    test('falls back to a generic message when given garbage', () => {
      expect(testApi.formatMissingConnectorsMessage(null)).toContain('not yet connected');
      expect(testApi.formatMissingConnectorsMessage([])).toContain('not yet connected');
    });
  });

  describe('computeFallbackRecentTools', () => {
    test('returns alphabetical first 10 across all template tools (deduped)', () => {
      const state = {
        templates: [
          { allowed_tools: ['search_documents', 'clone_matter', 'send_email'] },
          { allowed_tools: ['archive_matter', 'search_documents'] }
        ]
      };
      const out = testApi.computeFallbackRecentTools(state);
      expect(out).toEqual(['archive_matter', 'clone_matter', 'search_documents', 'send_email']);
    });

    test('caps the list at 10 entries', () => {
      const tools = [];
      for (let i = 0; i < 30; i += 1) {
        tools.push('tool_' + (i < 10 ? '0' + i : i));
      }
      const state = { templates: [{ allowed_tools: tools }] };
      const out = testApi.computeFallbackRecentTools(state);
      expect(out.length).toBe(10);
    });
  });

  describe('Claude migration mapping', () => {
    test('extracts a Markdown heading and first useful paragraph locally', () => {
      const parsed = testApi.parseClaudeSource([
        '# Client Follow-up Agent',
        '',
        'Reviews client messages and prepares a prioritized follow-up list.',
        '',
        '## Instructions',
        '- Use the search_documents tool.'
      ].join('\n'), 'CLAUDE.md');

      expect(parsed.name).toBe('Client Follow-up Agent');
      expect(parsed.description).toContain('Reviews client messages');
      expect(parsed.sourceKind).toBe('Claude Markdown');
    });

    test('extracts Claude JSON identity and MCP/tool hints', () => {
      const parsed = testApi.parseClaudeSource(JSON.stringify({
        name: 'Research Helper',
        description: 'Find the right documents.',
        tools: [{ name: 'search_documents' }],
        mcpServers: { notion: { command: 'npx' } }
      }), 'agent.json');

      expect(parsed.name).toBe('Research Helper');
      expect(parsed.requestedTools).toEqual(['search_documents', 'notion']);
      expect(parsed.sourceKind).toBe('Claude JSON');
    });

    test('maps imported intent to the closest governed template and allowed tools', () => {
      const imported = testApi.parseClaudeSource(
        '# Document Reviewer\nReview agreements with search_documents and summarize risks.',
        'CLAUDE.md'
      );
      const mapping = testApi.mapClaudeImport(imported, [
        { slug: 'connector-triage', name: 'Connector Triage', description: 'Diagnose integrations', allowed_tools: ['connector_health'] },
        { slug: 'document-reviewer', name: 'Document Reviewer', description: 'Review documents and agreements', allowed_tools: ['search_documents'] }
      ]);

      expect(mapping.template.slug).toBe('document-reviewer');
      expect(mapping.mappedTools).toEqual(['search_documents']);
    });
  });

  describe('guided recommendation and pilot context', () => {
    const templates = [
      { slug: 'connector-triage', name: 'Connector Triage', description: 'Diagnose broken integrations', allowed_tools: ['connector_health'], context_providers: [{ slug: 'connector', scope: 'org' }] },
      { slug: 'document-reviewer', name: 'Document Reviewer', description: 'Review documents and agreements', allowed_tools: ['search_documents'], context_providers: [{ slug: 'core', scope: 'matter' }] }
    ];

    test('recommends a governed starting point from a plain-language job', () => {
      const mapping = testApi.recommendTemplateForGoal('Review client agreements and summarize document risks.', templates);
      expect(mapping.template.slug).toBe('document-reviewer');
    });

    test('picks the starting point a lawyer means from the real catalog, not the longest description', () => {
      const catalog = [{"slug": "ai-paralegal", "name": "AI Paralegal", "description": "Prepares reviewable paralegal work product for document drafting, case chronologies, privilege-log drafts, and missing-document reports using matter evidence and firm templates.", "allowed_tools": ["search_documents", "get_matter_documents", "get_paralegal_checklist_profile", "analyze_paralegal_document_gaps", "normalize_paralegal_chronology", "list_document_templates", "get_document_template", "propose_artifact"]}, {"slug": "automation-drafter", "name": "Automation Drafter", "description": "Turns a natural-language goal into a draft automation rule (trigger + conditions + actions) for human review. Never enables the rule itself.", "allowed_tools": ["design_automation", "list_automations", "propose_artifact"]}, {"slug": "brief-decomposer", "name": "Brief Decomposer", "description": "Extracts requirements, parties, deadlines, and scope from an engagement letter or matter brief.", "allowed_tools": ["search_documents", "get_matter_documents", "get_matter_details", "propose_artifact"]}, {"slug": "cash-application-specialist", "name": "Cash Application Specialist", "description": "Matches incoming B2B payments to open invoices using bank data, remittance stubs, invoice records, and short-pay evidence. Proposes reviewable cash-application match batches and exceptions; never posts ledger entries directly.", "allowed_tools": ["query_analytics_data", "search_documents", "propose_artifact"]}, {"slug": "connector-triage", "name": "Connector Triage", "description": "Inspects connector instances for failures, drift, and stale tokens, and surfaces remediation proposals. Low-risk fixes auto-apply; re-auth, schema, and permission changes require human approval.", "allowed_tools": ["connector_health", "query_platform_knowledge", "propose_artifact"]}, {"slug": "document-reviewer", "name": "Document Reviewer", "description": "Reads a target document on a matter, surfaces risks and clause issues, and proposes per-clause redlines plus a single matter review summary for human review.", "allowed_tools": ["search_documents", "get_matter_documents", "propose_artifact"]}, {"slug": "estate-implementation-assurance", "name": "Estate Implementation Assurance", "description": "Guides estate onboarding and proposes evidence-based next steps and a summary of facts and open questions for a professional to approve.", "allowed_tools": ["get_estate_assurance_context", "get_estate_rulebook_rules", "propose_artifact"]}, {"slug": "estate-maintenance", "name": "Estate Maintenance Review", "description": "Reviews current estate evidence and proposes the requirements needing renewed professional review as tasks and a summary.", "allowed_tools": ["get_estate_assurance_context", "get_estate_rulebook_rules", "propose_artifact"]}, {"slug": "insights-reporter", "name": "Insights Reporter", "description": "Composes a weekly narrative report from analytics data \u2014 matter throughput, deadlines, anomalies \u2014 for human review before any external send.", "allowed_tools": ["query_analytics_data", "propose_artifact"]}, {"slug": "matter-architect", "name": "Matter Architect", "description": "Reads an engagement letter or matter brief and proposes a complete workstream plan with tasks, milestones, and deadlines for paralegal review.", "allowed_tools": ["delegate_to_agent", "propose_artifact"]}, {"slug": "onboarding-navigator", "name": "Onboarding Navigator", "description": "Reads recently synced onboarding documents for a matter, synthesizes progress, and proposes onboarding tasks with a progress summary, and any grounded contact or email-draft entities for human review.", "allowed_tools": ["search_documents", "get_matter_documents", "get_matter_tasks", "get_matter_contacts", "run_automation", "propose_artifact"]}, {"slug": "roadmap-architect", "name": "Roadmap Architect", "description": "Extracts ideas, decisions, action items, and open questions from a meeting recording's transcript. Produces structured artifacts the team can review, refine, and (in a future phase) push to Confluence or Jira. Invoke manually from lana-companion with `{ recording_id: <uuid> }`.", "allowed_tools": ["propose_artifact"]}, {"slug": "task-generator", "name": "Task Generator", "description": "Atomizes a single workstream into discrete tasks with effort estimates and prerequisites.", "allowed_tools": ["get_matter_tasks", "get_matter_contacts", "propose_artifact"]}, {"slug": "timeline-risk-analyst", "name": "Timeline Risk Analyst", "description": "Builds a source-backed workspace timeline and operational/evidence risk register from matter documents, tasks, and activity for attorney review.", "allowed_tools": ["get_matter_documents", "get_matter_tasks", "get_matter_activity", "search_documents", "analyze_workspace_timeline_risk", "propose_artifact"]}, {"slug": "workstream-planner", "name": "Workstream Planner", "description": "Groups extracted requirements into workstreams with milestones and dependencies.", "allowed_tools": ["get_matter_details", "query_platform_knowledge", "propose_artifact"]}];
      const pick = (goal) => testApi.recommendTemplateForGoal(goal, catalog).template.slug;
      expect(pick('Review each draft document on a matter before it goes to the client, and propose redlines wherever it does not match the recorded deed.')).toBe('document-reviewer');
      expect(pick('Plan a new matter from its engagement letter, with workstreams, tasks and deadlines for the team.')).toBe('matter-architect');
      expect(pick('Find which documents a matter is still missing and prepare a chronology.')).toBe('ai-paralegal');
    });

    test('detects when a starting point needs a selected workspace', () => {
      expect(testApi.templateNeedsWorkspace(templates[1])).toBe(true);
      expect(testApi.templateNeedsWorkspace(templates[0])).toBe(false);
    });

    test('a starting point that only runs in a workspace asks for one, as the agents API describes it', () => {
      expect(testApi.templateNeedsWorkspace({ slug: 'document-reviewer', run_scopes: ['workspace'] })).toBe(true);
      expect(testApi.templateNeedsWorkspace({ slug: 'insights-reporter', run_scopes: ['system'] })).toBe(false);
      expect(testApi.templateNeedsWorkspace({ slug: 'flexible', run_scopes: ['system', 'workspace'] })).toBe(false);
    });

    test('includes workspace context in the real first run but not the definition', () => {
      expect(testApi.buildFirstRunBody('  Review this workspace  ', 'matter-123')).toEqual({
        input: { goal: 'Review this workspace' },
        title: 'Review this workspace',
        scope: 'workspace',
        matter_id: 'matter-123'
      });
    });

    test('pins the first run to the definition that was just created', () => {
      expect(testApi.buildFirstRunBody('Start the pilot', '', 'agent-private-7')).toEqual({
        input: { goal: 'Start the pilot' },
        title: 'Start the pilot',
        scope: 'system',
        definition_id: 'agent-private-7'
      });
    });
  });

  describe('plain-language schedules', () => {
    test('keeps on-demand agents unscheduled', () => {
      expect(testApi.runModeToSchedule('on_demand', 'UTC', '')).toBeNull();
    });

    test('maps weekday mornings to the backend schedule contract', () => {
      expect(testApi.runModeToSchedule('weekday_morning', 'America/New_York', '')).toEqual({
        enabled: true,
        cron: '0 9 * * 1-5',
        timezone: 'America/New_York'
      });
    });

    test('passes through an advanced schedule only when supplied', () => {
      expect(testApi.runModeToSchedule('advanced', 'UTC', '')).toBeNull();
      expect(testApi.runModeToSchedule('advanced', 'UTC', '15 8 * * 2')).toEqual({
        enabled: true,
        cron: '15 8 * * 2',
        timezone: 'UTC'
      });
    });
  });
});

// ---------------------------------------------------------------------------
// catalog.js
// ---------------------------------------------------------------------------

describe('agent catalog view: run context helpers', () => {
  let testApi;

  beforeAll(() => {
    const ctx = createContext();
    loadView('src/agents/js/views/catalog.js', ctx);
    testApi = ctx.window.LanaAgentsApp.Views.catalog.__test;
  });

  test('requires a workspace only for matter-scoped agents', () => {
    expect(testApi.agentNeedsWorkspace({ context_providers: [{ slug: 'core', scope: 'matter' }] })).toBe(true);
    expect(testApi.agentNeedsWorkspace({ context_providers: [{ slug: 'connector', scope: 'org' }] })).toBe(false);
  });

  test('builds the Chef run payload with the selected workspace', () => {
    expect(testApi.buildRunPayload('  Prepare the weekly review  ', 'matter-42')).toEqual({
      input: { goal: 'Prepare the weekly review' },
      title: 'Prepare the weekly review',
      scope: 'workspace',
      matter_id: 'matter-42'
    });
  });

  test('uses backend run scope capabilities and keeps system payloads matterless', () => {
    expect(testApi.runScopesFor({ run_scopes: ['system', 'workspace'] })).toEqual(['system', 'workspace']);
    expect(testApi.defaultRunScope({ run_scopes: ['system'] })).toBe('system');
    expect(testApi.buildRunPayload('Review all connector data', 'stale-matter', 'system')).toEqual({
      input: { goal: 'Review all connector data' },
      title: 'Review all connector data',
      scope: 'system'
    });
    expect(testApi.buildRunPayload('Review the selected copy', '', 'system', 'agent-22')).toEqual({
      input: { goal: 'Review the selected copy' },
      title: 'Review the selected copy',
      scope: 'system',
      definition_id: 'agent-22'
    });
  });
});

// ---------------------------------------------------------------------------
// agent-detail.js
// ---------------------------------------------------------------------------

describe('agent-detail view: editing and teaching helpers', () => {
  let testApi;

  beforeAll(() => {
    const ctx = createContext();
    loadView('src/agents/js/views/agent-detail.js', ctx);
    testApi = ctx.window.LanaAgentsApp.Views.agentDetail.__test;
  });

  test('a start refused because the agent is already working on the workspace opens that run (control: other failures keep their message)', () => {
    const active = testApi.runStartFailure(Object.assign(new Error('x'), {
      status: 409, data: { error: { code: 'ACTIVE_RUN_EXISTS', message: 'This agent is already running on this matter.', active_run_id: 'run-7' }, active_run_id: 'run-7' }
    }));
    expect(active.activeRunId).toBe('run-7');
    expect(active.message).toMatch(/already working on this workspace/);
    expect(testApi.runStartFailure({ status: 409, data: {} })).toEqual({ activeRunId: null, message: 'Unable to start run' });
    expect(testApi.runStartFailure({ status: 403 }).message).toBe('You do not have permission to run this agent.');
    expect(testApi.runStartFailure(new Error('network')).message).toBe('Unable to start run');
  });

  test('humanizes technical tool ids for non-technical users', () => {
    expect(testApi.humanizeToolName('search_documents')).toBe('Search documents');
    expect(testApi.humanizeToolName('lana-clone-matter')).toBe('Clone matter');
  });

  test('summarizes governed approval policies without replacing their object shape', () => {
    expect(testApi.approvalPolicySummary({ required: true, required_for: 'all' }))
      .toBe('A teammate must approve every proposed action.');
    expect(testApi.approvalPolicySummary({ required: true, artifact_kinds: ['proposed_change'] }))
      .toContain('sensitive actions');
    expect(testApi.approvalPolicySummary(null)).toContain('No approval');
  });

  test('builds a reviewable teaching example and rejects blank messages', () => {
    expect(testApi.buildTeachingExample('   ', '2026-01-01T00:00:00.000Z')).toBeNull();
    expect(testApi.buildTeachingExample('  Put the recommendation first.  ', '2026-01-01T00:00:00.000Z'))
      .toEqual({
        instruction: 'Put the recommendation first.',
        created_at: '2026-01-01T00:00:00.000Z',
        review_status: 'draft'
      });
  });

  test('shows working context in plain language and carries it into runs', () => {
    expect(testApi.contextProviderLabel({ slug: 'custom-fields', scope: 'matter' })).toBe('Business fields');
    expect(testApi.agentNeedsWorkspace({ context_providers: [{ slug: 'tasks', scope: 'matter' }] })).toBe(true);
    expect(testApi.buildRunPayload('  Draft the update  ', 'matter-7')).toEqual({
      input: { goal: 'Draft the update' },
      title: 'Draft the update',
      scope: 'workspace',
      matter_id: 'matter-7'
    });
    expect(testApi.buildRunPayload('Draft from this definition', '', 'system', 'agent-9')).toEqual({
      input: { goal: 'Draft from this definition' },
      title: 'Draft from this definition',
      scope: 'system',
      definition_id: 'agent-9'
    });
  });

  test('defaults flexible analytics agents to the system scope', () => {
    const agent = { run_scopes: ['system', 'workspace'], context_providers: [{ slug: 'insights', scope: 'org' }] };
    expect(testApi.runScopesFor(agent)).toEqual(['system', 'workspace']);
    expect(testApi.defaultRunScope(agent)).toBe('system');
  });

  test('keeps legacy and system agents at organization access while honoring new scopes', () => {
    expect(testApi.exposureForAgent({ organization_id: 'org-1' })).toBe('shared');
    expect(testApi.exposureForAgent({ organization_id: null, visibility: 'private' })).toBe('shared');
    expect(testApi.exposureForAgent({ organization_id: 'org-1', visibility: 'private' })).toBe('private');
    expect(testApi.exposureForAgent({ organization_id: 'org-1', visibility: 'workspace' })).toBe('workspace');
  });

  test('uses API capability metadata to decide whether exposure is editable', () => {
    expect(testApi.canEditExposure({ organization_id: 'org-1', can_edit_visibility: true })).toBe(true);
    expect(testApi.canEditExposure({ organization_id: 'org-1', can_edit_visibility: false })).toBe(false);
    expect(testApi.canEditExposure({ organization_id: null, can_edit_visibility: true })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// activity-detail.js
// ---------------------------------------------------------------------------

describe('activity-detail view: a Document Reviewer redline', () => {
  let testApi;
  beforeAll(() => {
    const ctx = createContext();
    ctx.Lex = { Utils: { escapeHtml: (value) => String(value == null ? '' : value), timeAgo: String } };
    ['src/js/shared/redline-flag.js', 'src/js/shared/artifact-reading.js', 'src/agents/js/views/activity-detail.js'].forEach((rel) => loadView(rel, ctx));
    testApi = ctx.window.LanaAgentsApp.Views.activityDetail.__test;
  });
  const DEED = '52d720e6-e204-4f76-be80-d67bed94e803';
  const redline = (action) => ({ kind: 'redline', status: 'proposed',
    payload: { action, current_text: 'John and Mary Smith', proposed_text: 'John Smith', flag_reason: 'source_conflict_without_governing_record',
      citations: [{ section: 'Grantors', document_id: DEED }] } });

  test('a flag reads "Flag for the attorney" with its suggested wording, never as proposed language', () => {
    const html = testApi.renderTypedArtifactPayload(redline('flag'));
    expect(html).toContain('label="Flag for the attorney"');
    expect(html).toContain('Suggested wording');
    expect(html).toContain('no record was named as governing it');
    expect(html).not.toContain('Proposed language');
  });

  test('an edit reads as the change to make (control arm)', () => {
    const html = testApi.renderTypedArtifactPayload(redline('edit'));
    expect(html).toContain('What to change it to');
    expect(html).not.toContain('Flag for the attorney');
  });

  test('a run deliverable shows no artifact id outside the collapsed raw JSON; its footer says when it was made', () => {
    const ART_ID = 'aa0d03f9-8e7a-4435-9150-74f7c268aeb3';
    const panel = { innerHTML: '' };
    const ctx = createContext();
    ctx.Lex = { Utils: { escapeHtml: (value) => String(value == null ? '' : value), timeAgo: () => 'Yesterday', formatDateTime: () => 'Tue, Dec 8, 2026 7:06 AM EST' } };
    ctx.document.getElementById = (id) => (id === 'atdDeliverables' ? panel : null);
    ['src/js/shared/redline-flag.js', 'src/js/shared/artifact-reading.js', 'src/agents/js/views/activity-detail.js'].forEach((rel) => loadView(rel, ctx));
    const api = ctx.window.LanaAgentsApp.Views.activityDetail.__test;
    const art = Object.assign({ id: ART_ID, title: 'Redline', created_at: '2026-12-08T12:06:47Z' }, redline('flag'));
    api.renderDeliverables({}, { artifacts: [art], document_names: { [DEED]: 'Ellis-Warranty-Deed-2018.pdf' } });
    const outsideRaw = panel.innerHTML.split('<details').map((part, i) => (i === 0 ? part : part.slice(part.indexOf('</details>')))).join('');
    expect(panel.innerHTML).toContain(DEED); // the raw JSON keeps the ids
    expect(outsideRaw).not.toContain(ART_ID);
    expect(outsideRaw).not.toContain(DEED);
    expect(outsideRaw).toContain('Made Tue, Dec 8, 2026 7:06 AM EST');
    expect(outsideRaw).toContain('Ellis-Warranty-Deed-2018.pdf');
  });

  test('a deliverable that arrives on the live stream cites its file by the name the stream sent', () => {
    const panel = { innerHTML: '' };
    const ctx = createContext();
    ctx.Lex = { Utils: { escapeHtml: (value) => String(value == null ? '' : value), timeAgo: () => 'Yesterday', formatDateTime: () => 'Tue, Dec 8, 2026 7:06 AM EST' } };
    ctx.document.getElementById = (id) => (id === 'atdDeliverables' ? panel : null);
    ['src/js/shared/redline-flag.js', 'src/js/shared/artifact-reading.js', 'src/agents/js/views/activity-detail.js'].forEach((rel) => loadView(rel, ctx));
    const api = ctx.window.LanaAgentsApp.Views.activityDetail.__test;
    const state = { task: { artifacts: [], document_names: {} } };
    api.mergeDocumentNames(state, { [DEED]: 'Ellis-Warranty-Deed-2018.pdf' });
    api.syncArtifactFromEvent(state, { id: 'evt-1', event_type: 'artifact', created_at: '2026-12-08T12:06:47Z',
      content: { artifact_id: 'art-live', artifact_type: 'redline', title: 'Redline', content_raw_json: redline('flag').payload } });
    const outsideRaw = panel.innerHTML.split('<details').map((part, i) => (i === 0 ? part : part.slice(part.indexOf('</details>')))).join('');
    expect(outsideRaw).toContain('Ellis-Warranty-Deed-2018.pdf');
    expect(outsideRaw).not.toContain(DEED);
  });

  test('cited documents are named from the run document_names, and the id is never shown', () => {
    const named = testApi.renderTypedArtifactPayload(redline('flag'), { [DEED]: 'Ellis-Warranty-Deed-2018.pdf' });
    expect(named).toContain('Ellis-Warranty-Deed-2018.pdf');
    const unnamed = testApi.renderTypedArtifactPayload(redline('flag'));
    expect(unnamed).toContain('A document in this workspace');
    expect(unnamed).not.toContain(DEED);
  });
});

describe('activity-detail view: an artifact that proposes tasks and notes', () => {
  const proposal = {
    title: 'Funding follow-ups', tasks: [{ title: 'Get the IRA letter', priority: 'high',
      about: [{ kind: 'matter_asset', id: 'a1b2c3d4-0000-4000-8000-000000000001' }], resolves: [{ kind: 'rulebook_rule', id: 'x.beneficiary.trust_primary' }] }],
    summary: { title: 'What we found', items: [{ label: 'open_question', title: 'Is the account joint?', text: 'Confirm with the bank.', about: [] }] },
  };
  let testApi;
  beforeAll(() => {
    const ctx = createContext();
    const escapeHtml = (value) => String(value == null ? '' : value).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;').split('"').join('&quot;');
    ctx.Lex = { Utils: { escapeHtml, timeAgo: String } };
    ['src/js/shared/note-labels.js', 'src/js/shared/entity-links.js', 'src/js/shared/proposal-outline.js', 'src/agents/js/views/activity-detail.js']
      .forEach((rel) => loadView(rel, ctx));
    testApi = ctx.window.LanaAgentsApp.Views.activityDetail.__test;
  });

  test('lists the proposed tasks with their chips and the labeled summary notes, whatever the kind', () => {
    const html = testApi.renderTypedArtifactPayload({ kind: 'any_new_kind', status: 'proposed', payload: proposal });
    expect(html).toContain('Proposed tasks');
    expect(html).toContain('Get the IRA letter');
    expect(html).toContain('label="Resolves x.beneficiary.trust_primary"');
    expect(html).toContain('label="Asset a1b2c3d4"');
    expect(html).toContain('label="Open question"');
    expect(html).toContain('What we found');
    expect(html).not.toContain('Open the tasks');
  });

  test('after apply it links to the matter Board; control: an approved one says to apply', () => {
    const applied = testApi.renderTypedArtifactPayload({ kind: 'any_new_kind', status: 'applied', matter_id: 'MATT-1', payload: proposal });
    expect(applied).toContain('href="../workspace-details.html?id=MATT-1&amp;tab=tasks"');
    const approved = testApi.renderTypedArtifactPayload({ kind: 'any_new_kind', status: 'approved', matter_id: 'MATT-1', payload: proposal });
    expect(approved).toContain('Apply it from the agent run');
    expect(approved).not.toContain('tab=tasks');
  });

  test('an approved proposal offers Apply and a stopped apply offers Apply again; control: proposed and applied offer none', () => {
    const card = (status) => testApi.renderTypedArtifactPayload({ id: 'art-1', run_id: 'run-1', kind: 'any_new_kind', status, matter_id: 'MATT-1', payload: proposal });
    expect(card('approved')).toMatch(/data-atd-proposal-apply="art-1" data-atd-proposal-run="run-1">Apply<\/lex-btn>/);
    expect(card('failed_to_apply')).toMatch(/data-atd-proposal-apply="art-1"[^>]*>Apply again<\/lex-btn>/);
    expect(card('proposed')).not.toContain('data-atd-proposal-apply');
    expect(card('applied')).not.toContain('data-atd-proposal-apply');
  });

  test('pressing Apply posts the artifact apply and reads the run again, refused or not', async () => {
    const ctx = createContext();
    ctx.Lex = { Utils: { escapeHtml: String, timeAgo: String }, Toast: { success: jest.fn(), show: jest.fn() } };
    ['src/js/shared/note-labels.js', 'src/js/shared/entity-links.js', 'src/js/shared/proposal-outline.js', 'src/agents/js/views/activity-detail.js']
      .forEach((rel) => loadView(rel, ctx));
    const api = ctx.window.LanaAgentsApp.Views.activityDetail.__test;
    ctx.api = { post: jest.fn(async () => ({ artifact: { status: 'applied' } })), get: jest.fn(() => new Promise(() => {})) };
    const button = { attrs: { 'data-atd-proposal-apply': 'art-1', 'data-atd-proposal-run': 'run-1' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute: jest.fn() };
    const state = { taskId: 'run-1', destroyed: false };
    await api.applyProposal(state, button);
    expect(ctx.api.post).toHaveBeenCalledWith('/api/v1/agent-runs/run-1/artifacts/art-1/apply', {});
    expect(ctx.Lex.Toast.success).toHaveBeenCalled();
    expect(ctx.api.get).toHaveBeenCalledWith('/api/v1/agentic-tasks/run-1');
    ctx.api.post.mockImplementation(async () => { throw Object.assign(new Error('x'), { status: 409, data: { artifact: { status: 'failed_to_apply' } } }); });
    await api.applyProposal(state, button);
    expect(ctx.Lex.Toast.show).toHaveBeenCalledWith(expect.stringContaining('Apply it again'), 'error');
    expect(ctx.api.get).toHaveBeenCalledTimes(2);
  });
});

describe('activity-detail view: verification and deliverable helpers', () => {
  let testApi;

  beforeAll(() => {
    const ctx = createContext();
    loadView('src/agents/js/views/activity-detail.js', ctx);
    testApi = ctx.window.LanaAgentsApp.Views.activityDetail.__test;
  });

  test('keeps proposed artifacts visible while a run awaits approval', () => {
    const artifacts = [
      { id: 'a1', status: 'proposed' },
      { id: 'a2', status: 'approved' }
    ];
    expect(testApi.collectDeliverables({ execution_status: 'awaiting_approval', artifacts }))
      .toHaveLength(2);
  });

  test('reports runtime, deliverable, validation, and human checks separately', () => {
    const verification = testApi.buildVerificationState({
      execution_status: 'awaiting_approval',
      artifacts: [{ id: 'a1', status: 'proposed', validation_status: 'passed' }],
      events: [{ event_type: 'approval_request', content: { summary: 'Review this' } }]
    });

    expect(verification.overall).toBe('Ready for your review');
    expect(verification.deliverable_count).toBe(1);
    expect(verification.checks).toHaveLength(4);
    expect(verification.checks.map((check) => check.state)).toEqual(['pass', 'pass', 'pass', 'pending']);
  });

  test('after approval, before saving, the run says one step is left (never "In progress")', () => {
    for (const status of ['awaiting_approval', 'approved']) {
      const verification = testApi.buildVerificationState({
        execution_status: status,
        artifacts: [{ id: 'a1', status: 'approved', apply_target_type: 'document.generated' }],
        events: []
      });
      expect(verification.overall).toBe('Approved, one step left');
    }
  });

  test('does not claim automatic validation passed when the runtime omitted evidence', () => {
    const verification = testApi.buildVerificationState({
      execution_status: 'completed',
      artifacts: [{ id: 'a1', status: 'applied' }],
      events: []
    });
    expect(verification.checks[2].state).toBe('unreported');
    expect(verification.checks[2].detail).toBe('No checks were reported.');
  });

  test('surfaces invalid artifact evidence as an outcome needing attention', () => {
    const verification = testApi.buildVerificationState({
      execution_status: 'completed',
      artifacts: [{ id: 'a1', status: 'completed', validation: { valid: false } }],
      events: []
    });
    expect(verification.overall).toBe('Needs attention');
    expect(verification.checks[2].state).toBe('attention');
  });

  test('turns runtime statuses into a plain-language four-stage journey', () => {
    expect(testApi.buildRunJourneyState('running', 0)).toMatchObject({
      current: 1,
      tone: 'working',
      title: 'Your agent is working'
    });
    expect(testApi.buildRunJourneyState('awaiting_approval', 2)).toMatchObject({
      current: 2,
      tone: 'review',
      title: 'Work is ready for review'
    });
    expect(testApi.buildRunJourneyState('completed', 3)).toMatchObject({
      current: 3,
      tone: 'complete',
      title: 'Your outcome is ready'
    });
    expect(testApi.buildRunJourneyState('failed', 0)).toMatchObject({
      current: 1,
      tone: 'attention'
    });
  });

  test('groups Chef artifact kinds into outcome types people can understand', () => {
    expect(testApi.artifactPresentation({ kind: 'matter_plan' }).group).toBe('plan');
    expect(testApi.artifactPresentation({ kind: 'redline' }).group).toBe('document');
    expect(testApi.artifactPresentation({ kind: 'workspace_timeline_risk_report' }).group).toBe('analysis');
    expect(testApi.artifactPresentation({ kind: 'automation_rule' }).group).toBe('action');
    expect(testApi.artifactPresentation({ kind: 'contact_batch' })).toMatchObject({ group: 'action', label: 'Contact records' });
    expect(testApi.artifactPresentation({ kind: 'email_draft_batch' })).toMatchObject({ group: 'action', label: 'Email drafts' });
    expect(testApi.artifactPresentation({ kind: 'custom_output', content_jsonb: { tasks: [{ title: 'Follow up' }] } }).group).toBe('plan');
  });

  test('counts a mixed run without hiding unfamiliar deliverables', () => {
    const counts = testApi.outcomeGroupCounts([
      { kind: 'task_batch' },
      { kind: 'narrative_report' },
      { kind: 'case_chronology' },
      { kind: 'automation_rule' },
      { kind: 'custom_output' }
    ]);
    expect(counts).toMatchObject({ all: 5, plan: 1, document: 1, analysis: 1, action: 1, other: 1 });
  });

  test('shows the newest explicit input request while a run is paused', () => {
    expect(testApi.findInputPrompt({
      events: [
        { event_type: 'agent_message', content: { message: 'Earlier note' } },
        { event_type: 'input_request', content: { question: 'Which customer segment should I prioritize?' } }
      ]
    })).toBe('Which customer segment should I prioritize?');
  });

  test('turns runtime action identifiers into readable labels', () => {
    expect(testApi.humanizeValue('schedule.weekly')).toBe('Schedule weekly');
    expect(testApi.humanizeValue('text.prepareOverdueReminders')).toBe('Text prepare Overdue Reminders');
  });

  test('requires useful feedback before rejecting an agent outcome', () => {
    expect(testApi.normalizeRejectionFeedback('  Add the missing deadline.  '))
      .toBe('Add the missing deadline.');
    expect(testApi.rejectionFeedbackError('')).toContain('Add feedback');
    expect(testApi.rejectionFeedbackError('   ')).toContain('Add feedback');
    expect(testApi.rejectionFeedbackError('Add the missing deadline.')).toBe('');
  });

  test('immediately reflects a rejection on pending deliverables without changing completed work', () => {
    const artifacts = testApi.recordArtifactApprovalDecision([
      { id: 'pending', status: 'awaiting_approval', approval_status: 'pending' },
      { id: 'applied', status: 'applied', approval_status: 'approved' }
    ], false);

    expect(artifacts[0]).toMatchObject({ status: 'rejected', approval_status: 'rejected', decision: 'rejected' });
    expect(artifacts[1]).toMatchObject({ status: 'applied', approval_status: 'approved' });
  });
});

// ---------------------------------------------------------------------------
// tools-browser.js
// ---------------------------------------------------------------------------

describe('tools-browser view: pure helpers', () => {
  let testApi;

  beforeAll(() => {
    const ctx = createContext();
    loadView('src/agents/js/views/tools-browser.js', ctx);
    testApi = ctx.window.LanaAgentsApp.Views.toolsBrowse.__test;
  });

  test('exposes the test surface', () => {
    expect(testApi).toBeTruthy();
    expect(typeof testApi.filterTools).toBe('function');
    expect(typeof testApi.matchesQuery).toBe('function');
    expect(typeof testApi.buildExampleInvocation).toBe('function');
  });

  describe('matchesQuery', () => {
    test('empty query matches everything', () => {
      expect(testApi.matchesQuery({ name: 'foo', description: 'bar' }, '')).toBe(true);
    });
    test('matches against name and description (case-insensitive)', () => {
      expect(testApi.matchesQuery({ name: 'search_documents', description: 'X' }, 'DOCUMENT')).toBe(true);
      expect(testApi.matchesQuery({ name: 'foo', description: 'helpful clone tool' }, 'CLONE')).toBe(true);
      expect(testApi.matchesQuery({ name: 'foo', description: 'bar' }, 'baz')).toBe(false);
    });
  });

  describe('filterTools', () => {
    const cats = [
      { id: 'matters',   label: 'Matters',   tools: [{ name: 'clone_matter', description: 'clone' }] },
      { id: 'documents', label: 'Documents', tools: [{ name: 'search_documents', description: 'search' }] }
    ];

    test('returns all categories when no filters', () => {
      const out = testApi.filterTools(cats, '', '');
      expect(out.map((c) => c.id)).toEqual(['matters', 'documents']);
    });

    test('filters by activeCategoryId', () => {
      const out = testApi.filterTools(cats, 'matters', '');
      expect(out.length).toBe(1);
      expect(out[0].id).toBe('matters');
    });

    test('filters by query and drops empty groups', () => {
      const out = testApi.filterTools(cats, '', 'search');
      expect(out.length).toBe(1);
      expect(out[0].id).toBe('documents');
    });

    test('combines category + query', () => {
      const out = testApi.filterTools(cats, 'matters', 'search');
      expect(out).toEqual([]);
    });
  });

  describe('buildExampleInvocation', () => {
    test('produces JSON with required keys filled', () => {
      const tool = {
        name: 'clone_matter',
        parameters: {
          type: 'object',
          properties: {
            matter_id: { type: 'string' },
            new_name:  { type: 'string' }
          },
          required: ['matter_id', 'new_name']
        }
      };
      const out = testApi.buildExampleInvocation(tool);
      const parsed = JSON.parse(out);
      expect(parsed.tool).toBe('clone_matter');
      expect(parsed.params).toHaveProperty('matter_id');
      expect(parsed.params).toHaveProperty('new_name');
    });

    test('handles missing parameters gracefully', () => {
      const tool = { name: 'mystery' };
      const out = testApi.buildExampleInvocation(tool);
      const parsed = JSON.parse(out);
      expect(parsed.tool).toBe('mystery');
      expect(parsed.params).toEqual({});
    });
  });
});

describe('agent-detail view: the Runs tab follows along again when shown again', () => {
  test('returning to the tab restarts its stopped refresh, without loading the list from scratch', () => {
    const ctx = createContext();
    ctx.LanaLivePoller = require(path.join(__dirname, '../../src/js/shared/live-poller.js'));
    ctx.document.hidden = false;
    loadView('src/agents/js/views/agent-detail.js', ctx);
    const testApi = ctx.window.LanaAgentsApp.Views.agentDetail.__test;
    const stopped = { running: false, stop() {} };
    const state = { activeTab: 'capabilities', runsLoaded: true, runsPoller: stopped, destroyed: false, _unbindFns: [] };
    testApi.switchTab(state, 'runs');
    expect(state.runsPoller).not.toBe(stopped);
    expect(state.runsPoller.running).toBe(true);
    state.runsPoller.stop();
  });
});


describe('activity-detail view: deciding the human checkpoint', () => {
  const pendingPlan = { id: 'art-plan', status: 'awaiting_approval', approval_id: 'appr-1', source_run_id: 'run-1' };
  let ctx;
  let testApi;

  beforeEach(() => {
    ctx = createContext();
    ctx.Lex = { Utils: { escapeHtml: String, timeAgo: String }, Toast: { show: jest.fn(), success: jest.fn() } };
    loadView('src/agents/js/views/activity-detail.js', ctx);
    testApi = ctx.window.LanaAgentsApp.Views.activityDetail.__test;
    ctx.api = { post: jest.fn(async () => ({})) };
  });

  function runState(artifacts) {
    return { taskId: 'run-1', isAgentRun: true, destroyed: true, task: { artifacts } };
  }

  test('an agent run decides its pending Core approval through the Approvals route', () => {
    const state = runState([
      pendingPlan,
      { id: 'art-done', status: 'approved', approval_id: null },
      { id: 'art-child', status: 'approved', approval_id: null, source_run_id: 'child-1' }
    ]);
    expect(testApi.approvalDecisionRequests(state, true, '')).toEqual([
      { path: '/api/v1/approvals/appr-1/approve', body: {} }
    ]);
    expect(testApi.approvalDecisionRequests(state, false, 'Split the probate workstream')).toEqual([
      { path: '/api/v1/approvals/appr-1/reject', body: { comments: 'Split the probate workstream' } }
    ]);
  });

  test('each distinct pending approval is decided once; an artifact with no parked approval is decided on its run', () => {
    const state = runState([
      pendingPlan,
      { id: 'art-plan-copy', status: 'proposed', approval_id: 'appr-1' },
      { id: 'art-2', status: 'pending', approval_id: 'appr-2' },
      { id: 'art-3', status: 'proposed', approval_id: null }
    ]);
    expect(testApi.approvalDecisionRequests(state, true, '').map((r) => r.path)).toEqual([
      '/api/v1/approvals/appr-1/approve',
      '/api/v1/approvals/appr-2/approve',
      '/api/v1/agent-runs/run-1/artifacts/art-3/approve'
    ]);
  });

  test('control: a legacy agentic task keeps its own approve and reject routes', () => {
    const state = { taskId: 'task-9', isAgentRun: false, task: { artifacts: [pendingPlan] } };
    expect(testApi.approvalDecisionRequests(state, true, '')).toEqual([
      { path: '/api/v1/agentic-tasks/task-9/approve', body: {} }
    ]);
    expect(testApi.approvalDecisionRequests(state, false, 'No')).toEqual([
      { path: '/api/v1/agentic-tasks/task-9/reject', body: { reason: 'No' } }
    ]);
  });

  test('pressing Approve on an agent run posts the Core approval, not the agentic-tasks route', async () => {
    await testApi.approveTask(runState([pendingPlan]));
    expect(ctx.api.post).toHaveBeenCalledTimes(1);
    expect(ctx.api.post).toHaveBeenCalledWith('/api/v1/approvals/appr-1/approve', {});
  });

  test('control: nothing waiting means nothing is posted', async () => {
    await testApi.approveTask(runState([{ id: 'art-done', status: 'approved', approval_id: 'appr-1' }]));
    expect(ctx.api.post).not.toHaveBeenCalled();
    expect(ctx.Lex.Toast.show).toHaveBeenCalledWith('Nothing on this run is waiting for your approval.', 'info');
  });
});
