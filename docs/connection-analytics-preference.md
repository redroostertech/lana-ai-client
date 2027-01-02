# Connection analytics in desktop

On **Data Connectors**, firm administrators can select **Analytics** on a firm connection. If several eligible accounts share a row, choose one before the desktop reads its settings. When names repeat, check the connection ID suffix shown beside each name. The full ID appears if the suffixes overlap. With one eligible account, the panel opens directly.

## Choose how the connection contributes to analytics

Check the selected name before changing any settings. The status and collection summary show what the server currently applies. They stay unchanged while you edit.

- Under **Allow analytics**, choose **Use default** to follow the server, or choose **On** or **Off** to store that choice explicitly. If the current default is On, choosing On still changes the stored policy.
- Under **Collections**, choose **Use default** or **Custom**. With Custom, select **Invoices**, **Payments**, both or neither. Keeping neither excludes all collections. Paid invoice reports need both. Choosing both explicitly differs from following the default.
- Choose **Save** to apply the changes to this connection. A change invalidates existing statement consent. Returning to an earlier preference cannot restore consent. After a reset, check the saved values returned by the server.

Opening the panel, reordering selections or returning to the original choices saves nothing. Only analytics that enforce these preferences use them. They do not authorize financial statements, guarantee report readiness, control every chat feature or start a sync or backfill.

## Check the recorded statement decision

After the settings load, select **Check statement decision** for that connection. With a keyboard, tab to the button and press Enter or Space. The check leaves your edits in place. It reads once, only when you ask, and never creates, enables or withdraws consent.

- **No decision recorded.** The server confirmed it has no decision for this connection.
- **Last recorded consent setting was On.** The server last recorded statement consent as enabled.
- **Last recorded consent setting was Off.** Initial setup or an automatic reset can also leave it Off. For example, saving changes to the connection can reset consent even if nobody selected Off.
- **Decision unavailable. Reload the connection to try again.** The server or your access may be unavailable, or the reply could not be verified. You can still edit the settings if the profile permits it. Reload discards unsaved edits.

The check cannot tell you who changed the setting or why. Neither On nor Off confirms current report access or data coverage. If you are unsure whether a change took effect, reload the connection and select **Check statement decision** again. This reads the latest record without repeating the change.

Changing accounts, closing, reloading or starting a save clears the result immediately, even when the save later fails. Signing out clears the result before the logout request completes. The desktop rechecks the session and its expiry before sending a request, before showing a result and during the open panel’s half-second refresh. Late replies are ignored. If your session refreshed, reload the profile before checking again. A result reflects one read and can change elsewhere.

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

### Statement decision availability and rollback

The optional check needs LANA-AI #112 on Full or Chef. The server gate `LANA_STATEMENT_CONSENT_ADMIN_ENABLED` defaults to false. Leave it off during deployment. Desktop adds no flag. The server requires a live session, an active administrator in the same firm and the explicit `connectors:org_connection_manage` permission. A wildcard alone is insufficient. Some staff can edit preferences without access to decisions.

The button needs a verified selected profile and a current session with a readable expiration time. Its GET uses the configured API base and `/api/v1/generic-connectors/integration-sources/:id/statement-consent` without cookies, redirects, query parameters or retries. If the deployment cannot serve that read, the check stays unavailable. Desktop never switches to a different host. An engine cannot serve this route locally. Reverting the wording change restores the older Yes and No labels. Treat those as recorded settings only. To remove the display, revert the desktop decision check. To disable the server read, unset the gate or set it to false and restart the host. Neither step changes stored decisions.

To check the keyboard flow locally, run `node tests/browser/connection-analytics-preference.browser.cjs` with Playwright Chromium installed or set `CHROME_PATH` to a local Chrome executable. This synthetic check uses the real row action and Lex controls with page requests blocked. It verifies direct access to one account, explicit selection among multiple accounts, catalog failures, the recorded On and Off messages, a late reply after an account switch, radio arrow keys, clearing both collections with Space, Tab, Enter, conflict recovery, Escape, Cancel, focus restoration and a narrow window.
