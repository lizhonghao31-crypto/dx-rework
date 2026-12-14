#!/usr/bin/env bash
# Called only after nginx has quiesced and the previous API has stopped.
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"
[[ "$(id -un)" == dxrework && $# == 1 ]] || die 'alias conversion requires dxrework and frozen previous sha'
require_sha "$1"
acquire_lock "$DX_ROOT/locks/release.lock"
bash "$(dirname "$0")/check-main-layout.sh" "$1"
generation="$(ensure_generation "$1")"
# The maintenance tools load pg via current/node_modules on every retry.
# Publish the verified old pair first, so neither rename can break that path.
atomic_link "$generation" "$DX_ROOT/active"
ensure_current_alias() {
  local alias="$1" target="$2"
  if [[ "$(readlink "$alias")" != "$target" ]]; then
    atomic_link "$target" "$alias"
  fi
}
ensure_current_alias "$DX_ROOT/current" "$DX_ROOT/active/api"
ensure_current_alias "$DX_ROOT/frontend/current" "$DX_ROOT/active/frontend"
assert_active_release "$1"
