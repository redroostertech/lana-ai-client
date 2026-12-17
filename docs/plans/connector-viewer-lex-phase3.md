# Connector viewer on Lex, phase 3: buttons and form fields

Status: planned, not started. Held until after the current release (9c, 2026-12-17).
Phases 1 and 2 are done: the page follows the app theme on Lex tokens
(css/connector-viewer.css, cv-* classes), tabs are `lex-tabs#connectorTabs`, status
badges are `lex-badge`.

## Scope

`src/integrations/connector-viewer.html` still has native controls inside its template
strings: 56 `<button>`, 21 `<input>`, 5 `<textarea>`. Phase 3 replaces them with Lex
components (`lex-btn`, `lex-input`, `lex-select`, `lex-textarea`, `lex-checkbox`), panel by
panel, in this order (least to most risky):

1. Documentation and Execution Logs (Refresh Logs, log row actions).
2. Output (data table actions, matter assignment, flags, corrections).
3. Run (manual sync, date range, custom request).
4. Webhooks.
5. Configuration, last: the connector settings form, Save Configuration, Update Sync
   Settings, Authorize (`connectOAuthBtn`), "Use your firm's own sign-in app instead",
   and the firm's own app credentials.

Layout utilities (flex, gap, padding) can move to connector-viewer.css in the same pass.

## What must not change

- Every element id, every `name`, and every `LanaDomActions.on(...)` action and its
  arguments. The save and OAuth code reads form fields by `name` (site_id, drive_id,
  tenant_id, folder_path, list_id, file_extensions, max_results, download_files,
  syncFrequency, and the catalog-driven fields) and buttons by id.
- The disabled state the Run panel sets through `${disabledAttr}` and
  `inputDisabledClass`.
- The CSP rules: no inline handlers (electron-csp-debt test).

## Risks

- `lex-input` keeps its value on the element, not on a native child the old code may
  query (`form.elements`, `querySelector('input[name=...]')`, `FormData`). Every reader
  must be found and moved to the Lex value API first.
- `lex-btn` emits its own click; handlers bound with `LanaDomActions` on the old button
  must still fire exactly once, and not twice through bubbling.
- Checkbox and select values (download_files, syncFrequency) change type (string vs
  boolean) if read differently.
- The SharePoint site and library pickers that appear after sign-in are rendered by the
  same form code; they must keep working.

## Tests to write first (per panel)

- JSDOM: build the panel's markup, fill the fields, run the page's save function and
  check the payload is identical before and after the change (same keys, same types).
- JSDOM: the Authorize button and the own-app switch call the same handlers once.
- The theme test (tests/unit/connector-viewer-theme.test.js) grows a check: no native
  `<button>`, `<input>`, `<select>`, `<textarea>` left in the panels already moved.

## Live check

Not on a customer system (Norton). Against a non-customer Chef, or 9c's client on the
MacBook Pro against the demo:

1. Gear menu, Data Connectors, Open on Microsoft SharePoint.
2. Each tab in light and dark.
3. Configuration: fill an optional field, Save Configuration, reload, value kept.
4. Authorize: the Microsoft sign-in opens (stop there; no sign-in).
5. Run: the date fields and Run sync button are disabled until connected.
