#!/bin/bash
# Release step: one signed desktop installer, built on a computer of its platform.
#
#   scripts/release-steps/client-installer.sh --target <darwin-arm64|darwin-x64|win32-x64|linux-x64> --out <dir> [--skip-install]
#
# Standalone and non-interactive: a person over ssh, LANA-AI's build-release-local.sh,
# or a CI runner on our own machine runs it the same way. Exit 0 done, 1 build or
# signature check failed, 2 cannot run (missing input, tool or credential; nothing built).
#
# Env (names only; values stay on this machine):
#   LANA_CLIENT_PARTS_URLS   file listing the native parts (scripts/fetch-client-parts.js)
#   Mac:     CSC_NAME (Developer ID Application identity in this Mac's keychain),
#            APPLE_KEYCHAIN_PROFILE (notarytool keychain profile), APPLE_TEAM_ID
#   Windows: LANA_WIN_CERT_SHA1 (thumbprint of the code-signing certificate in this
#            machine's certificate store)
#   Linux:   nothing to sign (no OS signature; the release manifest's sha256 covers it)
# Signing is never skipped: a Mac or Windows build without its signing input refuses.
#
# Out: the installer files (Mac .zip, .dmg; Windows -setup.exe; Linux .AppImage, .deb),
#      their .blockmap and latest*.yml, and client-<target>.json
#      { step, target, version, client_commit, signed, verified, files: [{ name, sha256, bytes }] }
set -euo pipefail

cannot_run() { echo "!! cannot run: $*" >&2; exit 2; }
failed() { echo "!! failed: $*" >&2; exit 1; }
need_env() { [ -n "${!1:-}" ] || cannot_run "$1 is not set ($2)"; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TARGET=""; OUT=""; SKIP_INSTALL=false
while [ $# -gt 0 ]; do
  case "$1" in
    --target) TARGET="${2:-}"; shift 2 ;;
    --out) OUT="${2:-}"; shift 2 ;;
    --skip-install) SKIP_INSTALL=true; shift ;;
    *) cannot_run "unknown argument $1" ;;
  esac
done
[ -n "$TARGET" ] && [ -n "$OUT" ] || cannot_run "usage: client-installer.sh --target <platform-arch> --out <dir>"
case "$TARGET" in
  darwin-arm64) PLATFORM=mac; ARCH=arm64; PARTS_KEY=macos-arm64 ;;
  darwin-x64) PLATFORM=mac; ARCH=x64; PARTS_KEY=macos-x64 ;;
  win32-x64) PLATFORM=windows; ARCH=x64; PARTS_KEY=windows-x64 ;;
  linux-x64) PLATFORM=linux; ARCH=x64; PARTS_KEY=linux-x64 ;;
  *) cannot_run "unknown target $TARGET" ;;
esac
command -v node >/dev/null || cannot_run "node is not installed"
need_env LANA_CLIENT_PARTS_URLS "the parts list file on this machine"
[ -r "$LANA_CLIENT_PARTS_URLS" ] || cannot_run "LANA_CLIENT_PARTS_URLS is not a readable file"
grep -q "^${PARTS_KEY}/" "$LANA_CLIENT_PARTS_URLS" || cannot_run "the parts list names no parts for ${PARTS_KEY}"
case "$PLATFORM" in
  mac)
    [ "$(uname -s)" = Darwin ] || cannot_run "$TARGET is built on a Mac"
    need_env CSC_NAME "the Developer ID Application identity in this Mac's keychain"
    need_env APPLE_KEYCHAIN_PROFILE "the notarytool keychain profile (xcrun notarytool store-credentials)"
    need_env APPLE_TEAM_ID "the Apple team id the signature must carry"
    security find-identity -v -p codesigning | grep -qF "$CSC_NAME" || cannot_run "no valid code-signing identity named by CSC_NAME in this Mac's keychain"
    ;;
  windows)
    need_env LANA_WIN_CERT_SHA1 "the thumbprint of the code-signing certificate in this machine's store"
    command -v powershell.exe >/dev/null || command -v powershell >/dev/null || cannot_run "$TARGET is built on Windows (powershell not found)"
    ;;
esac
[ -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ] || cannot_run "the client checkout has uncommitted changes to tracked files"
export LANA_NONINTERACTIVE=1 CSC_IDENTITY_AUTO_DISCOVERY=$([ "$PLATFORM" = mac ] && echo true || echo false)

cd "$ROOT"
[ "$SKIP_INSTALL" = true ] || npm ci || failed "npm ci"
VERSION="$(node -p 'require("./package.json").version')"
rm -rf dist
bash scripts/build-client.sh --auto-discovery --platform "$PLATFORM" --arch "$ARCH" --skip-install || failed "build-client.sh"

case "$PLATFORM" in
  mac)
    UPDATER="$(ls dist/*-"$VERSION"-"$ARCH".zip 2>/dev/null | head -1)"; [ -n "$UPDATER" ] || failed "no $ARCH .zip in dist"
    APP="$(find dist -maxdepth 2 -name '*.app' -type d | head -1)"; [ -n "$APP" ] || failed "no .app in dist"
    codesign --verify --deep --strict "$APP" || failed "codesign verify"
    [ "$(codesign -dv --verbose=4 "$APP" 2>&1 | sed -n 's/^TeamIdentifier=//p')" = "$APPLE_TEAM_ID" ] || failed "the app is not signed by team APPLE_TEAM_ID"
    spctl --assess --type execute "$APP" || failed "Gatekeeper refuses the app (not notarized)"
    for DMG in dist/*-"$VERSION"-"$ARCH".dmg; do xcrun stapler validate "$DMG" || failed "the dmg has no notarization ticket"; done
    SIGNED=true; VERIFIED="developer-id+notarized"
    ;;
  windows)
    UPDATER="$(ls dist/*-"$VERSION"-setup.exe 2>/dev/null | head -1)"; [ -n "$UPDATER" ] || failed "no -setup.exe in dist"
    PS="$(command -v powershell.exe || command -v powershell)"
    THUMB="$("$PS" -NoProfile -Command "\$s = Get-AuthenticodeSignature -LiteralPath '$UPDATER'; if (\$s.Status -ne 'Valid') { exit 3 }; \$s.SignerCertificate.Thumbprint" | tr -d '\r')" \
      || failed "the installer's Authenticode signature is not valid"
    [ "$(echo "$THUMB" | tr a-f A-F)" = "$(echo "$LANA_WIN_CERT_SHA1" | tr -d ' ' | tr a-f A-F)" ] || failed "the installer is signed by another certificate"
    SIGNED=true; VERIFIED="authenticode"
    ;;
  linux)
    UPDATER="$(ls dist/*-"$VERSION".AppImage 2>/dev/null | head -1)"; [ -n "$UPDATER" ] || failed "no .AppImage in dist"
    SIGNED=false; VERIFIED="none (no OS signature on Linux)"
    ;;
esac

mkdir -p "$OUT"
FILES=()
for f in dist/*; do
  case "$f" in *.zip|*.dmg|*.exe|*.AppImage|*.deb|*.blockmap|*.yml) cp "$f" "$OUT/"; FILES+=("$OUT/$(basename "$f")") ;; esac
done
node -e '
  const fs = require("fs"), path = require("path"), crypto = require("crypto");
  const [out, target, version, commit, signed, verified, ...files] = process.argv.slice(1);
  const rec = { step: "client-installer", target, version, client_commit: commit, signed: signed === "true", verified,
    files: files.map((f) => ({ name: path.basename(f), sha256: crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"), bytes: fs.statSync(f).size })) };
  fs.writeFileSync(path.join(out, `client-${target}.json`), JSON.stringify(rec, null, 2) + "\n");
' "$OUT" "$TARGET" "$VERSION" "$(git -C "$ROOT" rev-parse HEAD)" "$SIGNED" "$VERIFIED" "${FILES[@]}"
echo "==> client installer $TARGET $VERSION ($VERIFIED): $(basename "$UPDATER")"
