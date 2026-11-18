# Lana AI Client - Release Process

This document outlines the complete process for building, notarizing, and releasing the Lana AI Desktop Client.

---

## Prerequisites

1. **Apple Developer Account** with valid signing certificate
2. **GitHub CLI** (`gh`) installed and authenticated
3. **Environment variables** configured (see below)

---

## Environment Setup

Before building, export these environment variables:

```bash
# Apple Notarization (required for macOS)
export APPLE_TEAM_ID="YOUR_TEAM_ID"           # Find at developer.apple.com/account → Membership
export APPLE_ID="your@email.com"              # Your Apple ID email
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"  # Generate at appleid.apple.com

# Optional: Add to ~/.zshrc or ~/.bashrc for persistence
```

### Getting Your Credentials

**Apple Team ID:**
1. Go to https://developer.apple.com/account
2. Click "Membership" in the sidebar
3. Copy your Team ID

**App-Specific Password:**
1. Go to https://appleid.apple.com
2. Sign in → Security → App-Specific Passwords
3. Click "+" to generate one
4. Name it "electron-notarize"

---

## Release Process

### Step 1: Update Version

```bash
cd /Users/michaelwestbrooksii/Documents/LanaAI/LANA-AI

# Bump version (choose one)
npm version patch   # 1.0.0 → 1.0.1 (bug fixes)
npm version minor   # 1.0.0 → 1.1.0 (new features)
npm version major   # 1.0.0 → 2.0.0 (breaking changes)

# Verify version
node -p "require('./package.json').version"
```

### Step 2: Build the Client

```bash
# Build for all platforms
./scripts/build-client.sh

# Or build for specific platform
./scripts/build-client.sh --platform mac      # macOS only
./scripts/build-client.sh --platform win      # Windows only
./scripts/build-client.sh --platform linux    # Linux only
```

**Build Output:** (where `X.Y.Z` is the version from package.json)
```
dist/
├── macos-arm64/LanaAI--genesis--X.Y.Z-arm64.dmg   # macOS Apple Silicon
├── macos-x64/LanaAI--genesis--X.Y.Z-x64.dmg       # macOS Intel
├── windows/LanaAI--genesis--X.Y.Z-setup.exe       # Windows
├── linux/LanaAI--genesis--X.Y.Z.AppImage          # Linux AppImage
├── linux/LanaAI--genesis--X.Y.Z.deb               # Linux Debian
├── LanaAI--genesis--X.Y.Z.zip                     # macOS auto-update
├── latest.yml                                      # Windows update manifest
├── latest-mac.yml                                  # macOS update manifest
└── latest-linux.yml                                # Linux update manifest
```

### Step 3: Build and Lay Out the Release

Installers are served from https://releases.lanaai.io/client/ (R2 bucket `lana-releases`). The
build script lays the files out for that bucket; it does not upload them.

```bash
./scripts/build-client.sh --publish
./scripts/build-client.sh --platform mac --publish
```

This will:
1. Build the client for the specified platform(s)
2. Copy the files into `dist/r2/` (`scripts/stage-client-release.js`):
   - `client/<version>/`: every installer, zip and `.blockmap` of the version, and
     `feeds/latest*.yml`, this version's electron-updater feeds, kept with the version
   - `client/latest/`: the installers under names that never change
     (`LANA-mac-arm64.dmg`, `LANA-mac-x64.dmg`, `LANA-windows-x64-setup.exe`,
     `LANA-linux-x86_64.AppImage`, `LANA-linux-amd64.deb`, `LANA-linux-x86_64.rpm`)
3. Print the objects to upload.

Installed apps do not read feeds: each app asks
`POST https://www.redroostertec.com/lana-ai/v1/client/version-check` which version its firm runs
and installs exactly that installer (`electron-updater-custom.js`, a pinned provider). A release
never writes `client/latest*.yml`. Those top-level feeds exist only as the ONE-TIME bridge for apps
older than the pinned updater, pinned to the first version that has it and never moved:
`scripts/release-steps/publish-bridge-feed.js --version <bridge version>` writes them (no upload),
and the portal's `LANA_CLIENT_BRIDGE_VERSION` names the same version. See
`docs/RELEASE-RUNBOOK.md` section 5.

### Step 4: The release names the app version

The answer comes from the release manifest (`lana.release/v1`) of the release the firm's backend
runs: `client.version`, `client.installers["<platform>-<arch>"]` (url, sha256) and
`client.min_version`. There is no separate client policy to edit. On macOS the installer the
app updates from is the `.zip` (Squirrel.Mac needs it); Windows uses the NSIS `.exe`.

- The app downloads in the background, checks the sha256 and installs on the next restart.
  A "Restart to update" banner offers it sooner; overnight, an idle computer restarts LANA itself.
- Below `client.min_version` the update is required: LANA blocks use and shows the download
  until it installs.
- A newer app never downgrades unless the firm's policy has `client_rollback` on.
- Packaged builds trust only the `lana-release-prod` signing key: `scripts/bundle-electron.js` leaves the
  dev key out. An internal test build that must accept dev-signed releases sets
  `LANA_TRUST_DEV_RELEASE_KEY=1` when bundling; never for a customer build.

**Check what a firm's computers are told:**
```bash
curl -X POST https://www.redroostertec.com/lana-ai/v1/client/version-check \
  -H "Content-Type: application/json" \
  -d '{"client_version": "4.1.0", "platform": "darwin", "arch": "arm64", "org_id": "<org id>"}'
```

---

## Quick Release Command

```bash
./scripts/build-client.sh --publish                     # all platforms
./scripts/build-client.sh --platform mac --publish      # macOS only
```

`--publish` lays the build out in `dist/r2/` for releases.lanaai.io and prints what to upload;
nothing is uploaded, tagged or pushed.

---

## Troubleshooting

### "App contains malware" / App won't open

The app isn't notarized. Ensure:
1. `APPLE_TEAM_ID`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` are set
2. You have a valid Apple Developer certificate
3. Rebuild with notarization enabled

**Temporary workaround:**
```bash
xattr -cr /Applications/Lana\ AI\ Client.app
```

### Build fails with entitlements error

Ensure `build/entitlements.mac.plist` exists:
```bash
ls -la build/entitlements.mac.plist
```

### Windows build fails on macOS

This can happen due to corrupted cache:
```bash
rm -rf ~/Library/Caches/electron/electron-*-win32-*
rm -rf dist/win-unpacked
```

### GitHub upload fails (file too large)

Don't commit binaries to git. Use `gh release upload` or the `--publish` flag:
```bash
# Automatic (recommended)
./scripts/build-client.sh --platform mac --publish

# Manual
gh release upload v3.0.0 dist/macos-arm64/LanaAI--genesis--3.0.0-arm64.dmg
```

---

## File Size Reference

| File | Typical Size |
|------|-------------|
| `LanaAI--genesis--X.Y.Z-arm64.dmg` (macOS ARM64) | ~95 MB |
| `LanaAI--genesis--X.Y.Z-x64.dmg` (macOS Intel) | ~100 MB |
| `LanaAI--genesis--X.Y.Z-setup.exe` (Windows) | ~82 MB |
| `LanaAI--genesis--X.Y.Z.AppImage` (Linux) | ~105 MB |
| `LanaAI--genesis--X.Y.Z.deb` (Linux Debian) | ~72 MB |

---

## Checklist

- [ ] Version bumped in `package.json`
- [ ] Environment variables set (APPLE_TEAM_ID, APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD)
- [ ] Build completed with `--publish` flag
- [ ] App is properly signed and notarized
- [ ] GitHub release created with versioned artifacts
- [ ] Release URL displayed in build output
- [ ] Server update policy updated
- [ ] Tested OTA update from previous version
