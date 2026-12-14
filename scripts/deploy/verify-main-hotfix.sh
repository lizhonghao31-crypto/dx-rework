#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"
[[ "$(id -un)" == dxrework && $# == 3 ]] || die 'hotfix verification requires dxrework and candidate, ledger and database'
sha="$1"
require_sha "$sha"
acquire_lock "$DX_ROOT/locks/release.lock"
load_app_config
require_main_hotfix_environment
api="$DX_ROOT/releases/$sha"
web="$DX_ROOT/frontend/releases/$sha"
assert_release "$api" "$sha"
assert_release "$web" "$sha"
DATABASE_URL="$DATABASE_URL" node_exec "$(dirname "$0")/database-state.mjs" verify-hotfix \
  "$api/apps/api/src/platform/migration-manifest.json" "$2" "$3" >/dev/null
sha256sum "$api/SHA256SUMS" "$web/SHA256SUMS" | sha256sum | cut -d' ' -f1
