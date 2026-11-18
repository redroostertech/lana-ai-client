# How the desktop app updates itself

The LANA desktop app installs the version its firm's release names, by itself, in the
background. Nobody picks a version on a computer, and there is no client policy to edit.
Contract: the updates plan, section 6 (`lana.release/v1` release manifest).

## Where the version comes from

1. Each release has a signed manifest (`lana.release/v1`). Its `client` section names the app
   version paired with that backend release:
   - `client.version`: the app version
   - `client.installers["<platform>-<arch>"]`: url, sha256, bytes, signed. The url is what
     electron-updater installs from: the `.zip` on macOS (Squirrel.Mac cannot use a dmg), the
     NSIS `.exe` on Windows, the AppImage on Linux.
   - `client.min_version`: the oldest app that may talk to that backend
2. The portal's `POST https://www.redroostertec.com/lana-ai/v1/client/version-check`
   (`{client_version, platform, arch, org_id}`) answers from the release the firm's backend RUNS
   (not its target), with that release's signed manifest files. So the app is never newer than
   the backend allows.
3. The app (`electron-update-decision.js`) trusts only the signed manifest:
   - the Ed25519 signature must verify; packaged builds trust only `lana-release-prod`
     (`electron-release-keys.js`; `scripts/bundle-electron.js` leaves the dev key out)
   - the answer's version, url and sha256 must be the manifest's own for this computer, over https
   - older than the running app only when the answer says `rollback` (the firm's policy
     `client_rollback`); otherwise never a downgrade
   - required when the app is below `client.min_version`

## What the app does (`electron-updater-custom.js`)

- Checks at start and every 4 hours, also while an update is downloaded and waiting. If the
  answer no longer names that version (the firm's backend was rolled back), the waiting download
  is dropped and never installed.
- Downloads exactly that installer with electron-updater (a pinned provider: no channel feed, no
  "latest"), checks the sha256 while downloading and again before install, and installs on the
  next quit. On macOS the update is handed to Squirrel only when LANA installs it (on quit or
  Restart now), so a dropped download is never staged.
- Shows "Restart to update" in the app shell and the state in Settings > General. Overnight
  (1 to 5 AM), after 30 idle minutes, it restarts LANA to install.
- A required version blocks use (the update page, with progress) and installs as soon as it is
  downloaded. Install attempts are counted per version on disk
  (`userData/app-update-attempts.json`); after 2 restarts that left the old version running,
  LANA stops restarting and shows the error with the support contact.
- A copy run from source never downloads or installs anything.
- The session start reports `client_version` and `client_platform`, so the fleet view counts apps.

## Apps released before the pinned updater (the bridge)

Older apps read `latest_version` from the version check and download whatever
`https://releases.lanaai.io/client/latest*.yml` names. Those feeds are written ONCE, pinned to
the first app version that has the pinned updater, and never moved:

```bash
node scripts/release-steps/publish-bridge-feed.js --version <bridge version> --stage dist/r2 --out dist/r2-bridge
```

The portal's `LANA_CLIENT_BRIDGE_VERSION` names the same version; its `status`, `latest_version`
and `force_update` fields only ever point old apps at it, and only when the firm's release pairs
with that version or newer. See `docs/RELEASE-RUNBOOK.md` section 5.

## Checking it

- What a firm's computers are told:

  ```bash
  curl -s -X POST https://www.redroostertec.com/lana-ai/v1/client/version-check \
    -H 'Content-Type: application/json' \
    -d '{"client_version":"4.1.0","platform":"darwin","arch":"arm64","org_id":"<org id>"}'
  ```

- The updater end to end, against a local https feed with a test-signed release and a fake
  installer (nothing is installed): `npx jest tests/integration/app-update-local-feed.test.js`,
  or `./scripts/test/test-ota.sh` for all the update tests.
