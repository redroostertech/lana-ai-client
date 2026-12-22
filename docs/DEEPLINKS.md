# LANA Desktop Deep Links

`lana-ai://` links are handled by Electron in `electron-main.js`. The handler is intentionally allowlisted: callers can open known client routes and forward only route-approved query parameters.

Production builds register `lana-ai://` through the packaged app metadata in `electron-builder.client.json`. macOS development builds use `./install.sh` to install `~/.lana-client/LanaAIDevHelper.app`, which forwards links to a running packaged app when present and otherwise launches this checkout's Electron entry with the deep-link URL.

## Canonical Object Links

Use these when linking to common app objects:

| Target | Deep link |
| --- | --- |
| Workspace / matter | `lana-ai://workspace/<matter-id>` |
| Workspace generated work product | `lana-ai://open?route=workspace-details.html&id=<matter-id>&artifact=<artifact-id>` |
| Document / file | `lana-ai://file/<document-id>` |
| Approval | `lana-ai://approval/<approval-id>` |
| Task | `lana-ai://task/<task-id>` |
| Notification | `lana-ai://notification/<notification-id>` |
| Agent catalog | `lana-ai://agents/catalog` |
| Agent detail | `lana-ai://agent/<agent-slug>` |
| Agent run | `lana-ai://agent-run/<run-id>` |
| Agent activity item | `lana-ai://agent-activity/<activity-id>` |
| Automation library | `lana-ai://automations/library` |
| Automation detail | `lana-ai://automation/<automation-id>` |
| Doc Studio document | `lana-ai://doc-studio/<document-id>` |
| Deck Studio deck | `lana-ai://deck/<deck-id>` |
| Settings section | `lana-ai://settings/<section>` |
| Insights dashboard | `lana-ai://insights/dashboard` (opens `admin/analytics.html`) |
| Insights predictions | `lana-ai://insights/predictions` (opens `admin/analytics.html`) |
| Insights report | `lana-ai://insights/module-execution?module=<report-key>` (opens `admin/report.html?report=<report-key>`) |
| Connector detail | `lana-ai://connector/<connector-id>` |

## Generic Route Links

For less common screens, use:

```text
lana-ai://open?route=<client-route>&<allowed-query-params>
```

Hash-routed sub-apps can use either `hash=` or a URL fragment:

```text
lana-ai://open?route=agents/index.html&hash=run/<run-id>
lana-ai://open?route=automation/index.html&hash=automation/<automation-id>
```

## Phase-One Allowlist

These client routes are supported by the OS protocol handler for this phase:

| Area | Routes |
| --- | --- |
| Core | `dashboard.html`, `workspaces.html`, `workspace-details.html`, `workspace-data.html`, `my-tasks.html`, `action-queue.html`, `notifications.html`, `alerts.html`, `approvals.html`, `approval-detail.html`, `search-results.html`, `search-conversations.html`, `settings-v2.html` |
| Documents | `file-viewer.html`, `drive.html`, `folder.html`, `doc-studio/index.html`, `deck-studio/index.html`, `document-library-templates.html` |
| Agents | `agents/index.html` with hashes: `catalog`, `activity`, `create`, `tools/browse`, `agent/<slug>`, `run/<run-id>`, `activity/<id>` |
| Automations | `automation/index.html` with hashes: `home`, `library`, `builder`, `runs`, `approvals`, `connectors`, `automation/<automation-id>` |
| Integrations | `data-connectors.html`, `integrations/connectors.html`, `integrations/connector-viewer.html`, `integrations/actionstep.html`, `integrations/connector-case.html`, `integrations/connector-communications.html`, `integrations/connector-crm.html`, `integrations/connector-documents.html`, `integrations/connector-financial.html`, `integrations/data_connectors.html`, `integrations/integration-config.html`, `integrations/leadly.html`, `integrations/sync-status.html` |
| Workflows | `workflows/active.html`, `workflows/builder.html`, `workflows/dashboard.html`, `workflows/execution-logs.html`, `workflows/follow-up-cadences.html`, `workflows/retargeting.html`, `workflows/templates.html` |
| Admin | `admin/index.html`, `admin/alerts.html`, `admin/analytics.html`, `admin/audit.html`, `admin/billable-hours.html`, `admin/block-billing-rules.html`, `admin/communications.html`, `admin/console.html`, `admin/dashboard-builder.html`, `admin/dashboard-detail.html`, `admin/dashboard-library.html`, `admin/data-visualization.html`, `admin/health.html`, `admin/integrations.html`, `admin/metric-catalog.html`, `admin/metric_detail.html`, `admin/onboarding_management.html`, `admin/organizations.html`, `admin/plugins.html`, `admin/relevance-labeling.html`, `admin/report.html`, `admin/reports-list.html`, `admin/roles.html`, `admin/roles_manager.html`, `admin/search-analytics.html`, `admin/session-details.html`, `admin/sessions.html`, `admin/settings.html`, `admin/task-plans.html`, `admin/traces.html`, `admin/updates.html`, `admin/user-details.html`, `admin/users.html`, `admin/workspace-analytics.html` |
| Help and misc | `article.html`, `help.html`, `faq.html`, `docs/api-documentation.html`, `recordings.html`, `recording-detail.html`, `brainchild/index.html` |

`admin/dashboard.html` is retired. An old link to it, or a last page saved on it, opens `admin/index.html` (Administration) instead.

Reports is two pages: the list (`admin/reports-list.html`) and one report (`admin/report.html?report=<key>` or `?saved=<id>`, with an optional period to run at once: `&period=<preset>`, or `&start=YYYY-MM-DD&end=YYYY-MM-DD`). The old Reports pages are retired: `insights/module-execution.html` and `admin/reporting.html` open the list, and a link naming a report (`?module=<key>` or `?report=<key>`) opens `admin/report.html?report=<key>`. `insights/dashboard.html` and `insights/predictions.html` open `admin/analytics.html` (the Insights Dashboard), and `admin/management-boards.html` opens `admin/dashboard-library.html` (All dashboards). `skills.html`, `skills-marketplace.html` and `matter-skills.html` are retired: skills are automations, and old links open the Automate app (`automation/index.html`). Their other params named their own records and are dropped.

`model-pricing.html` and `open-source-licenses.html` are fragments of the app shell: `lana-ai://open?route=model-pricing.html` (and in-app links) open them inside `app.html` (`app.html?page=model-pricing.html`); their params are dropped.

`matters.html` is retired; the matters list is `workspaces.html`. An old link to it opens `workspaces.html`, keeping `action`, `status`, `sort_by` and `sort_order`; the page applies `status`, `sort_by` and `sort_order` only when they are values its toolbar offers. A link to one matter (`?matter_id=<id>` or `?open=<id>`, with an optional `tab`) opens that matter at `workspace-details.html?id=<id>`. This holds for `lana-ai://open?route=matters.html`, for in-app links and saved last pages, and for the voice agent's `matters.html` destination.

`matters/timeline.html` is retired: it showed sample data only and never asked the server. An old link to it, or a last page saved on it, opens `workspaces.html`; its params are dropped.

Authentication and error pages are intentionally not part of the public object-link surface. OAuth and connect links remain separate protocol flows:

```text
lana-ai://connect/<org-id>
lana-ai://oauth/callback?provider=<provider>&...
```

## Links From Chef's Emails

Password reset, invitation, activation, signature and share emails link to an https bounce page on the control plane, which opens `lana-ai://<action>?<params>`. `electron-app-links.js` validates and routes them; the contract is fixed with the backend.

| Action | Parameters | Opens |
| --- | --- | --- |
| `reset-password` | `token` | `password-reset.html` |
| `accept-invite` | `token` | `accept-invite.html` (calls `POST /api/v1/auth/accept-invite`) |
| `activate` | `code` | `activate.html` (calls `POST /api/v1/auth/activate`) |
| `sign` | `document`, `packet` | `file-editor.html?id=<document>&signature_packet=<packet>`, after sign-in |
| `shared` | `token` | `shared-link.html`, after sign-in; redeems `POST /api/v1/sharing/links/<token>/redeem` and opens the document, matter or folder |

Every action also accepts `domain` (the firm's domain, Chef's `LANA_ORG_DOMAIN`) and `org` (the control plane organization id, Chef's `LANA_ORG_ID`). Any other key, a repeated key or a value of the wrong shape rejects the link. Tokens and codes are never logged or written to disk.

- No saved firm: the firm is looked up through hosted discovery with the link's `org` and `domain`. Without `org` the id is guessed from the domain's first label (as in `<org-id>.lanaai.io`); without `domain` the hosted name `<org>.lanaai.io` is used. If that fails, sign in shows the firm to connect with the domain filled in, and the link continues once it is connected.
- The domain (or, without one, the org id) names another firm than the saved one: the person is asked. Staying changes nothing; switching signs them out of the saved firm and connects the other one. Signing out (on "Switch firm" and on "Connect on sign in") first calls `POST /api/v1/auth/logout` on the old firm's Chef with the old token, then clears this computer. If the old firm cannot be reached or refuses, the switch still happens and the person is told their old session ends on its own (at the token's expiry when it is known).
- `sign` opens File Editor on the packet's signature panel (`signature_packet`, also used by Chef's in-app signature notification). A packet that is not on the document, or a person who is not one of its signers, gets a plain message and the document stays open.
- `sign` and `shared` while signed out: the link waits in memory (30 minutes) and continues right after sign-in.
- A link that launches the app waits until the first window has loaded (macOS `open-url`, Windows and Linux command line).

## Safety Rules

- Unknown routes are rejected.
- Query parameters are copied only if the destination route declares them.
- Parameter values are capped to avoid oversized OS-level payloads.
- Hashes are supported only for internal app navigation and reject control characters.
