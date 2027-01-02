# Connection analytics in desktop

On **Data Connectors**, firm administrators can select **Analytics** on a firm connection. If several eligible accounts share a row, choose one before the desktop reads its settings. When names repeat, check the connection ID suffix shown beside each name. The full ID appears if the suffixes overlap. With one eligible account, the panel opens directly.

Check the selected name, change **Allow analytics for this connection** and choose **Save**. The panel shows the effective preference, which can come from a server default. Opening the panel or returning to the original value saves nothing.

Invoices and payments show which collections the current settings include. Paid invoice reports need both. A collection can be included while the connection preference is off. These read-only labels say nothing about synced history, permissions or report readiness. The preference only affects analytics that enforce it. It does not block all chat access, grant financial statement access, start a sync or backfill data.

- **Change connection** returns to the choices and discards unsaved edits. It is unavailable during a save.
- **Reload** discards unsaved edits. After a conflict it displays the latest preference alongside the choice you tried to save. Review both before deciding whether to make another change.
- **Cancel** or Escape closes the panel. Closing during a save cannot undo a request the server already received. Reopen to check.
- If the server, connection or your access changes, reopen the connection under the correct account. When a save is unconfirmed, reload before trying again. Older servers, offline connections and responses without a usable revision leave editing unavailable.

## Scope and compatibility

The standalone page is `src/data-connectors.html`. Its existing list groups some instances. The panel targets only the selected installed connection by exact UUID. Personal accounts, shared accounts of personal packages, MCP servers, demo data and ambiguous IDs are excluded. A newly added account must appear in a fresh server list first.

The installed list must identify an ownerless firm account. The current catalog must independently identify exactly one matching firm package. If an older server, database fallback or failed catalog load cannot confirm that scope, Analytics is unavailable even for a single account. Refresh the list when the registry is available again. A refresh closes the panel and discards unsaved edits. The desktop admin check controls visibility. LANA-AI checks current membership, administrator role and connection authorization on every request.

Requires the LANA-AI #59 endpoint `/api/v1/generic-connectors/integration-sources/:id/analytics-settings`. The desktop uses the configured API base. GET and PATCH require a complete settings response and a visible strong ETag. PATCH sends the original ETag in `If-Match` and only the changed `ai_query_enabled` boolean. The desktop never sends `enabled_collections`. An inherited list and an explicitly stored list can produce the same response but have different reporting semantics. Collection editing awaits a contract for distinguishing and resetting inherited values.

To check the keyboard flow locally, run `node tests/browser/connection-analytics-preference.browser.cjs` with Playwright Chromium installed or set `CHROME_PATH` to a local Chrome executable. This synthetic check uses the real row action and Lex controls with page requests blocked. It verifies direct access to one account, explicit selection among multiple accounts, catalog failures, Enter, Space, Tab, conflict recovery, Escape, Cancel and focus restoration.
