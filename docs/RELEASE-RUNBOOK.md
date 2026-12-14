# LANA Desktop Client: Release Runbook

Operator runbook for building, laying out, and verifying releases of the LANA desktop client (Electron app, repo `redroostertech/lana-ai-client`).

Planned security work for the 3.1.0 initiative: [Organization and server identity binding](plans/3.1.0-organization-server-identity-scope.md). This scope defines the proposed release gate and coordinated Core/control-plane work; implementation and the corresponding desktop release version are pending.

## 1. Run locally

Install dependencies, then start the app in dev mode:

```bash
npm install
npm run electron:dev
```

Use Node 24.21.0 (npm 11), the exact version in `engines`. Electron 44 no longer downloads its binary from its own install script, so the root `postinstall` (`scripts/postinstall-electron.js`, which runs Electron's `install.js`) fetches it into `node_modules/electron/dist` during `npm install` / `npm ci`. Set `ELECTRON_SKIP_BINARY_DOWNLOAD=1` to skip that download (for example in a job that only runs Jest); packaging and Playwright jobs must leave it unset. With `npm install --omit=dev` there is no Electron package, and the postinstall prints a one-line notice and does nothing.

npm 11 gates dependency install scripts behind `allowScripts`. The `allowScripts` block in `package.json` records an explicit, version-pinned denial for each of them, so installs print no install-script warnings: bcrypt, esbuild, fsevents, @parcel/watcher and unrs-resolver load their prebuilt binaries (bundled or from platform packages) without their scripts, and electron-winstaller's script only serves the Squirrel.Windows target, which this app does not build. When one of those packages changes version, npm lists it again under `npm install-scripts ls`; review it and update the pinned entry.

`electron:dev` runs `node scripts/electron-dev.js electron-main.js`, which starts Electron in development mode from a copy of Electron named for the product (so the dock says LANA AI, not Electron). Its `preelectron:dev` hook first builds the TipTap bundle, Tailwind CSS, and the screen-voice helper, so no separate build step is needed.

Run unit tests:

```bash
npm run test:unit
```

Backend dependency: the app is a client. It logs into a running LANA backend. For local work, start the backend from the `lana-ai-chef` repo:

```bash
lana start
```

## 2. Build the branch

Do feature work in a git worktree branched off `origin/development`. Never build on someone else's checkout.

```bash
cd /Users/redroostertechnologies/lana-client
git fetch origin development
git worktree add ~/worktrees/<name> -b <branch> origin/development
```

Work in `~/worktrees/<name>`. When tests are green (`npm run test:unit`), merge the branch to `development`.

## 3. Versioning

The version lives in `package.json` (`version`, plus `buildNumber` and `releaseType`). `scripts/generate-version.js` reads `package.json` and generates:

- `public_html/js/version.js` (frontend)
- `src/version.js` (backend/main process)
- version lines in `.env`

Gotcha: `src/version.js` and `public_html/js/version.js` are generated files. If you edit `package.json` by hand and do not regenerate, they go stale and the app reports the wrong version. Always bump with the script so all three agree:

```bash
# Sets package.json version AND regenerates version files in one step
node scripts/generate-version.js 4.2.0
```

Or, if you already edited `package.json`:

```bash
npm run generate-version
```

Commit `package.json`, `src/version.js`, and `public_html/js/version.js` together.

Release versions must be clean semver (`X.Y.Z`, no suffix): the release manifest (`lana.release/v1`) and the app's version check both refuse anything else. Strip a prerelease suffix (for example `4.1.0-pre.b11fab0`) before a release build.

## 4. Build and publish the release

Where things live (2026-11-23): code on GitHub only; everything hosted on Cloudflare R2. Installers and update feeds: bucket `lana-releases`, served at https://releases.lanaai.io/client/. Build parts (Pip, engine, redactor per system): the private bucket `lana-build-parts`, reached with 7-day read-only links. Azure is only for build machines (VMs for Windows and Linux pieces), never storage.

Release order: the server code is final first (the engine piece is built from it); then Pip, the engine and the redactor are built for every system (macos-arm64, macos-x64, windows-x64, linux-x64) on matching computers and uploaded to `lana-build-parts`; only then are all installers built, together, on the central Mac. The LANA Release Desk checklist tracks each release.

Required environment on the central Mac (the script prompts if unset):

| Variable | Purpose |
|---|---|
| `APPLE_TEAM_ID` | macOS code signing team (developer.apple.com) |
| `APPLE_ID` | Apple ID email for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password (appleid.apple.com) |
| `LANA_CLIENT_PARTS_URLS` | the parts links file (one `<target>/<part> <url>` per line) |

Build one system at a time. Each `build-client.sh` run fetches and checks the parts again while `LANA_CLIENT_PARTS_URLS` is set; `dist/` is only emptied with `--clean`, so the four runs collect in one `dist/`:

```bash
cd <clean clone at production>
npm ci
export APPLE_TEAM_ID=... APPLE_ID=... APPLE_APP_SPECIFIC_PASSWORD=...
export LANA_CLIENT_PARTS_URLS=/path/to/client-parts-urls.txt
./scripts/build-client.sh --auto-discovery --platform mac --arch arm64 --skip-install
./scripts/build-client.sh --auto-discovery --platform mac --arch x64 --skip-install
./scripts/build-client.sh --auto-discovery --platform windows --skip-install
./scripts/build-client.sh --auto-discovery --platform linux --skip-install --publish
```

Useful flags: `--platform <mac|windows|linux|all>`, `--arch <x64|arm64|all>`, `--skip-install`, `--clean`, `--dev`, `--demo`, `--ip [ip:port]`, `--publish`, `--help`.

Platform outputs in `dist/` (artifact name pattern `LanaAI--genesis--<version>`):

- macOS: `dist/macos-arm64/` and `dist/macos-x64/`, each with `.dmg` and `.zip` (signed and notarized)
- Windows: `dist/windows/` with NSIS `-setup.exe` (x64) and `.zip` (not code signed yet)
- Linux: `dist/linux/` with `.AppImage` and `.deb`

`--publish` lays the build out for https://releases.lanaai.io/client/ (R2 bucket `lana-releases`) with `scripts/stage-client-release.js`. It never uploads, tags or pushes:

1. `dist/r2/client/<version>/`: every installer, zip and `.blockmap` of the version, and `feeds/latest*.yml` (this version's electron-updater feeds, kept with the version).
2. `dist/r2/client/latest/`: the installers under names that never change, for the download page and emails.
3. It prints the upload, which the owner runs.

A release never writes `client/latest*.yml`. Those top-level feeds are only the one-time bridge (section 5).

## 5. How the release reaches computers

Installed apps do not read a feed. Each app asks `POST https://www.redroostertec.com/lana-ai/v1/client/version-check` which version its firm runs, and installs exactly that installer (`electron-updater-custom.js`, a pinned provider):

- The answer comes from the release manifest of the release the firm's BACKEND runs: `client.version`, `client.installers["<platform>-<arch>"]` (url, sha256) and `client.min_version`. Put the version's installer URLs and sha256 in the manifest: the macOS `.zip` (Squirrel.Mac cannot use the dmg), the Windows NSIS `.exe`, the Linux AppImage.
- So a new app version reaches a firm when the firm's backend runs a release that names it. There is no client policy to promote; the ClientUpdatePolicy rows no longer drive any answer.
- The app verifies the manifest signature (packaged builds trust only `lana-release-prod`), downloads in the background, checks the sha256 and installs on the next quit. Below `client.min_version` the update is required and blocks use until it installs. It never downgrades unless the firm's policy has `client_rollback` on.

### The one-time bridge for apps older than the pinned updater

Apps released before the pinned updater read `latest_version` from the version check and then download whatever `client/latest*.yml` names. They are moved once, to the first app version that has the pinned updater (the bridge version):

1. Stage the bridge version as usual (section 4) and upload its version folder.
2. Write the bridge feeds, pinned to that version (nothing is uploaded):

   ```bash
   node scripts/release-steps/publish-bridge-feed.js --version <bridge version> --stage dist/r2 --out dist/r2-bridge
   ```

   It writes `client/latest*.yml` for that version only and `client/BRIDGE.json`, and refuses to run for any other version once a bridge exists. Upload them once.
3. Set `LANA_CLIENT_BRIDGE_VERSION=<bridge version>` on the portal. The version check then points old apps only at the bridge, and only when their firm's release pairs with that version or newer.

After that, `client/latest*.yml` is never written or uploaded again.

## 6. Verify

What a firm's computers are told:

```bash
curl -s -X POST https://www.redroostertec.com/lana-ai/v1/client/version-check \
  -H 'Content-Type: application/json' \
  -d '{"client_version":"<old>","platform":"darwin","arch":"arm64","org_id":"<org id>"}'
```

Expect `version`, `url` and `sha256` from the firm's release for that platform, `required`, `rollback`, and `manifest` (the signed files). `decision` says why (`update_available`, `update_required`, `current`, `ahead`, `rollback`, `no_release`, `no_installer`). The older fields `status`, `latest_version` and `force_update` only ever name the bridge version.

The updater end to end, against a local feed with a test-signed release and a fake installer (nothing installed): `npx jest tests/integration/app-update-local-feed.test.js`.

## 7. What people see

- Downloading happens in the background. When it is ready, the app shell shows "Restart to update" (Restart now, Later), and Settings > General shows the state. Overnight, an idle computer restarts LANA to install it.
- A required version shows the update page with progress until it installs. If the computer refuses the installer twice, LANA stops restarting and shows the error with the support line.
- Backend updates are applied by an org admin or system admin, not by the app.

## 8. Quick reference

```bash
# 1. Build and lay out (clean semver in package.json first, see section 3)
./scripts/build-client.sh --auto-discovery --platform all --publish
# 2. Upload dist/r2/client/<version>/ and dist/r2/client/latest/ (printed by step 1)
# 3. Name the version in the release manifest (client.version, client.installers, client.min_version)
# 4. Verify what a firm is told
curl -s -X POST https://www.redroostertec.com/lana-ai/v1/client/version-check \
  -H 'Content-Type: application/json' \
  -d '{"client_version":"0.0.1","platform":"darwin","arch":"arm64","org_id":"<org id>"}'
```
