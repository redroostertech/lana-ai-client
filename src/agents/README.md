# LanaAgents app

## Overview

LanaAgents is the dedicated Agent Studio for building, deploying, running,
and reviewing Lana's persistent agents. The experience is outcome-first:
the workspace explains the build → run → review loop, the guided builder
keeps technical configuration behind plain-language decisions, and the
Outcomes view brings finished work and human decisions together. It is a
sibling of LanaWorks in the top-level app dropdown switcher.

Claude migration is handled in the guided builder. A user may choose a
`CLAUDE.md`, Markdown, or JSON agent config; the client reads it locally and
maps its name, purpose, and recognizable tool intent onto the closest governed
LANA template. Raw source instructions are not uploaded and the backend's
template-owned system prompt boundary remains intact.

The final deploy step supports on-demand or plain-language recurring schedules,
optional chat discoverability, and an optional first task. A successful quiet
deploy stays in context long enough to show a deployment receipt and clear
choices to give the agent work or return to the workspace.

Runs explicitly choose a system or workspace scope from the backend definition.
System scope is organization-wide and supports governed Chef and connector
analytics; workspace scope requires one workspace and keeps matter-aware data
isolated to it. Outcomes show that scope alongside verification, approval,
deliverables, and applied targets.

Approved outcome entities can materialize as plans, tasks, widgets, disabled
automations, generated documents, contacts, or unsent email drafts. The
Playwright catalog harness under `tests/playwright` exercises the real Chef
runtime and keeps approval application opt-in for disposable test data.

## Check research instructions

The catalog has a separate **Check research instructions** action. It opens
a blank Lex dialog. An administrator can explicitly insert the version 1
overview starter. The dialog shares no inputs, saved drafts, file handlers
or actions with the guided builder. Acceptance means the format passed.
Instructions remain untrusted and cannot run. Nobody has approved an agent.

The top-level desktop must have a full active user profile, a current LANA
user session and a named `org_admin` or `system_admin` role with
`agents:configure` or `*`. Missing profile data hides the action. Local
checks can only restrict access. Core authorizes every read and check against
current roles, permissions, firm and session.

Use a directly selected Full installation over HTTPS. The main process
must report the same URL for the direct server and Chef, the same selected
firm throughout, and local engine off. This includes discovery with an
explicit port such as 443 or 8443. A renderer setting alone cannot select a
destination. Demo, embedded, HTTP and local engine sessions cannot send.

- Opening requests `GET /api/v1/agents/research-drafts/authoring`. The
  editor stays hidden until the exact v1 charter, limits and starter match.
- **Check instructions** repeats that read and sends a single
  `POST /api/v1/agents/research-drafts/preview` with
  `application/vnd.lana.research-draft+json` and only `custom_instructions`.
  Enter inserts a line break in the text area. Editing clears the result.
- Each request has five seconds including deployment checks and response
  reading. Only compact, private, no-store JSON with status 200 and at most
  16 KiB is accepted. The reply must have the same charter, exact UTF-8
  byte count, `trust: "untrusted"` and `executable: false`. The dialog
  uses fixed messages. It never displays a response body or error.
- `src/js/api.js` owns both bearer requests. No cookies, redirects, retries,
  body logs, storage or draft IPC. Dismissal, navigation or detected identity
  changes cancel work and clear the field. A request already sent cannot
  be recalled.

Deploy Core #135 first. To roll back, remove this client action before
downgrading the host. Preview itself stores no revisions.
The unit suite `tests/unit/research-instructions.test.js` checks the
Core v1 fixture, byte boundaries, host selection, authorization, refusal
and cancellation. Offline `tests/browser/research-instructions.browser.cjs`
checks keyboard use, privacy, both themes and cleanup. Run
`tests/browser/agent-file-import.browser.cjs` separately to check imports.

## Private research drafts

From a blank instruction check, **Saved drafts** opens a separate Lex panel.
The panel discards the preview input. It never reads imported files, builder
settings, a prior preview or browser storage. Loading the catalog makes no
draft requests. These instructions are untrusted and cannot be published,
scheduled or executed.

Use Core #162 (`312c7f830`) for revision reads and #165 (`e40f35c58`) for
the storage check. The client keeps the same live profile, firm, bearer
session and selected direct HTTPS installation throughout. Each request
uses the private research media type under `/api/v1/agents/research-drafts`.
The server checks its own human administrator permissions. The renderer
cannot determine any change made solely on the server until a new request.

- **Saved drafts** sends `list` with a limit of eight. Paging uses only
  the preceding response's validated UUID cursor. **Open** requests the
  latest revision by ID. A changed version or expiry requires a fresh list.
  The version 1 contract, charter, policy and non-executable state must
  match. All responses must be compact, private, no-store JSON. The revision
  envelope limit is 65,536 bytes. Text is limited to 8,192 UTF-8 bytes.
  A carriage return, including CRLF, prevents opening for editing because
  a browser text area would change the bytes.
- **New draft** and **Edit draft** each check `storage-availability`
  with an empty JSON object before enabling input. A confirmed action
  repeats this check immediately before sending any text. Each check
  requires exactly the version 1 positive, non-executable response and
  HTTP 200. There is no fallback. Unconfigured or older hosts may still
  support preview and independent reads. A positive check cannot promise
  successful storage or replace the server's final authorization.
- Only **Confirm save** or **Confirm revision** sends instructions.
  The client creates a fresh Web Crypto UUID for each confirmed operation.
  A revision includes the selected ID and expected revision. A receipt
  reports a server revision, which may already have changed again.
  A conflict keeps edits visible read-only in the current authorized
  session. Reload and reopen to proceed. Uncertain writes are never
  automatically replayed. Verify the list and contents independently.
- The panel removes old inputs, clears local text and cancels pending
  work on dismissal or detected session, role, installation or expiry
  changes. A request already sent may still commit. Recheck saved drafts
  after an interruption. Never treat a closed window as a cancellation receipt.

Keep production writes disabled pending approval of retention, legal
holds and purge procedures. This client changes no server settings.
Every revision may remain on the firm server and in backups after it
expires from view. Edits do not extend expiry. Roll back the saved panel
and its client methods first, preserving preview. Removing the user
interface cannot remove stored records. Preserve populated tables.

The private browser scenarios run from `research-instructions.browser.cjs`
using offline Lex controls and synthetic host responses. The unit fixtures
include `tests/fixtures/research-draft-revisions-v1.json`.

## Pattern alignment

LanaAgents is a **single-page application**, matching the pattern used
by `src/automation/` and `src/voice/`. There is one host (`index.html`),
one controller (`app.js`), and a set of view modules under `js/views/`
that each register a renderer on `window.LanaAgentsApp.Views.<name>`.

Internal navigation is **hash-based** via
`window.LanaAgentsApp.setView(view, params)` — NOT `Lex.Nav.go(...)`,
which would trigger a full page load and tear down SPA state. Only
navigation that crosses out of (or back into) the LanaAgents app uses
full-page navigation, e.g. `window.location.href = 'agents/index.html#catalog'`.

## Views

| View name | URL hash | Purpose |
|-----------|----------|---------|
| `catalog` | `#catalog` (default) | Dashboard (the Agents home), agent roster, starting points, and recent outcomes. |
| `agentDetail` | `#agent/:slug` | View an agent's description, tools, inputs; start a run. |
| `agentRun` | `#run/:id` | Live view of a running or completed run: streamed steps, tool calls, output. |
| `activity` | `#activity` | Outcome-first history of all agent work. |
| `activityDetail` | `#activity/:id` | Full outcome record: inputs, trace, approvals, and deliverables. |
| `create` | `#create` | Four-step guided agent builder. |
| `create` | `#create/import` | Guided builder opened on the local Claude import path. |
| `toolsBrowse` | `#tools/browse` | Full capability library used by the builder. |

## Files

- `index.html` — SPA host shell. Loads Lex, view modules, then `app.js`.
- `app.js` — SPA controller. Owns state, hash routing, sidebar config,
  and dispatches view rendering via `setView()`.
- `js/views/*.js` — One module per view. Each registers a renderer on
  `window.LanaAgentsApp.Views.<viewName>`.
- `styles.css` — App-local styles. Page-specific styles live in
  `src/css/agents.css`, `src/css/agent-detail.css`, `src/css/agent-run.css`.

## How to add a new view

1. Create `js/views/<view-name>.js`. Inside, build the markup and
   wire-up logic, exporting a render function (and optional teardown).
2. At the end of the module, register it:
   `window.LanaAgentsApp.Views.<viewName> = { render, teardown };`
   Add the `<script src="./js/views/<view-name>.js">` tag to
   `index.html` BEFORE `app.js`.
3. In `app.js`, add a case to `setView()`'s switch and (if the view has
   its own URL) map between hash and `{ view, params }` in the
   hash-parse / hash-write helpers.

If the view should appear in the LanaAgents sidebar, also add an entry
to the sidebar items array inside `app.js` (subsumed from the former
`sidebar-config.js`).
