#!/bin/bash
# =============================================================================
# The desktop app's update flow is tested by Jest, not by this script.
#
# The old checks here called /api/client/update-policy, which no longer exists:
# the app now installs the version its firm's release names (portal version-check,
# electron-updater-custom.js). The end-to-end test runs the real electron-updater
# against a local https feed with a test-signed release and a fake installer, and
# installs nothing:
#
#   npx jest tests/integration/app-update-local-feed.test.js
#
# The decision rules and the updater wiring:
#
#   npx jest tests/unit/electron-update-decision.test.js tests/unit/electron-updater-custom.test.js tests/unit/electron-updater-review.test.js
# =============================================================================
set -e
cd "$(dirname "$0")/../.."
exec npx jest tests/integration/app-update-local-feed.test.js tests/unit/electron-update-decision.test.js tests/unit/electron-updater-custom.test.js tests/unit/electron-updater-review.test.js
