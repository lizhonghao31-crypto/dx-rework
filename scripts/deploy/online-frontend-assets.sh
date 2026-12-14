#!/usr/bin/env bash
# Called under the release lock as the release owner. Never follow frontend
# symlinks or open release manifests as the privileged nginx controller.
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"
[[ "$(id -un)" == dxrework && $# == 3 ]] || die 'online assets require the deployment user and a transition'
acquire_lock "$DX_ROOT/locks/release.lock"
require_sha "$2"
case "$1" in
  snapshot)
    assert_active_release "$2"
    require_sha "$3"
    prior="$(previous_frontend_asset_target)"
    printf '%s %s %s\n' "$2" "$3" "${prior:--}"
    ;;
  retain)
    assert_active_release "$2"
    retain_previous_frontend_assets "$3"
    [[ "$(previous_frontend_asset_target)" == "$DX_ROOT/frontend/releases/$2/assets" ]] ||
      die 'outgoing frontend assets unavailable'
    ;;
  restore)
    prior="$3"
    if [[ "$prior" == - ]]; then prior=''; fi
    restore_previous_frontend_assets "$prior"
    ;;
  *) die 'invalid online asset operation' ;;
esac
