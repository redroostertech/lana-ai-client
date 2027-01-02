# Connection analytics in desktop

On **Data Connectors**, firm administrators can select **Analytics** on a firm connection. If several eligible accounts share a row, choose one before the desktop reads its settings. When names repeat, check the connection ID suffix shown beside each name. The full ID appears if the suffixes overlap. With one eligible account, the panel opens directly.

## Choose how the connection contributes to analytics

Check the selected name before changing any settings. The status and collection summary show what the server currently applies. They stay unchanged while you edit.

- Under **Allow analytics**, choose **Use default** to follow the server, or choose **On** or **Off** to store that choice explicitly. If the current default is On, choosing On still changes the stored policy.
- Under **Collections**, choose **Use default** or **Custom**. With Custom, select **Invoices**, **Payments**, both or neither. Keeping neither excludes all collections. Paid invoice reports need both. Choosing both explicitly differs from following the default.
- Choose **Save** to apply the changes to this connection. A change invalidates existing statement consent. Returning to an earlier preference cannot restore consent. After a reset, check the saved values returned by the server.

Opening the panel, reordering selections or returning to the original choices saves nothing. Only analytics that enforce these preferences use them. They do not authorize financial statements, guarantee report readiness, control every chat feature or start a sync or backfill.

## Reload or leave the panel

- **Change connection** returns to the choices and discards unsaved edits. It is unavailable during a save.
- **Reload** discards unsaved edits. After a conflict it displays the latest settings alongside the choices you tried to save. To retry, edit the reloaded settings and choose **Save** again. The desktop never replays the earlier request.
- **Cancel** or Escape closes the panel. Closing during a save cannot undo a request the server already received. Reopen to check.
- If the server, connection or your access changes, reopen the connection under the correct account. When a save is unconfirmed, reload before trying again. Older servers, offline connections and responses without a usable revision leave editing unavailable.

## Scope and compatibility

The standalone page is `src/data-connectors.html`. Its existing list groups some instances. The panel targets only the selected installed connection by exact UUID. Personal accounts, shared accounts of personal packages, MCP servers, demo data and ambiguous IDs are excluded. A newly added account must appear in a fresh server list first.

The installed list must identify an ownerless firm account. The current catalog must independently identify exactly one matching firm package. If an older server, database fallback or failed catalog load cannot confirm that scope, Analytics is unavailable even for a single account. Refresh the list when the registry is available again. A refresh closes the panel and discards unsaved edits. The desktop admin check controls visibility. LANA-AI checks current membership, administrator role and connection authorization on every request.

The editor requires the LANA-AI profile API from #105. Upgrade the backend before upgrading the desktop. Older servers leave the editor unavailable. The previous two-key `analytics-settings` API remains available to existing consumers.

GET and PATCH use the configured API base and `/api/v1/generic-connectors/integration-sources/:id/analytics-profile`. The profile must have version 1, complete effective settings, both inheritance flags and a strong ETag. PATCH includes the original quoted ETag in `If-Match`, version 1 and only changed fields. Each field uses `set` with a value or `inherit` without one. The editor confirms the changed revision, requested choices and untouched fields before showing success. If the response is ambiguous, reload to check the actual state. No edit falls back to an older endpoint.

To check the keyboard flow locally, run `node tests/browser/connection-analytics-preference.browser.cjs` with Playwright Chromium installed or set `CHROME_PATH` to a local Chrome executable. This synthetic check uses the real row action and Lex controls with page requests blocked. It verifies direct access to one account, explicit selection among multiple accounts, catalog failures, radio arrow keys, clearing both collections with Space, Tab, Enter, conflict recovery, Escape, Cancel, focus restoration and a narrow window.
