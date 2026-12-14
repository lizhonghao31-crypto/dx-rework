#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"
[[ "$(id -un)" == dxrework && ( $# == 1 || $# == 2 || $# == 3 || ( $# == 7 && "$2" == hotfix ) ) ]] || die 'candidate preparation requires dxrework and output directory'
out="$1"
mode="${2:-online}"; requested="${3:-}"
[[ "$mode" == online || "$mode" == maintenance || "$mode" == recovery || ( "$mode" == hotfix && $# == 7 ) ]] || die 'invalid preparation mode'
if [[ "$mode" == recovery || "$mode" == hotfix ]]; then require_sha "$requested"; else [[ -z "$requested" ]]; fi
kernel="$(cd "$(dirname "$0")/../.." && pwd -P)"
[[ "$out" == /tmp/dx-main-update.* && -d "$out" && ! -L "$out" ]] || die 'unsafe candidate output'
acquire_lock "$DX_ROOT/locks/release.lock"
load_app_config
load_node_config
export PATH="$(dirname "$DX_REWORK_NODE_BIN"):/usr/local/bin:/usr/bin:/bin"
export npm_config_fetch_retries=1 npm_config_fetch_timeout=30000 npm_config_fetch_retry_maxtimeout=10000
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 22 && "$(npm --version | cut -d. -f1)" == 10 ]] || die 'Node22/npm10 required'
repository="$(mktemp -d /tmp/dx-main-git.XXXXXX)"
trap 'rm -rf -- "$repository" ${hotfix_build:+"$hotfix_build"}' EXIT
budget="$kernel/scripts/deploy/release-capacity.py"
python3 "$budget" fetch "$repository" "$DX_ROOT" "${requested:-${DX_REWORK_EXPECTED_MAIN_SHA:-}}"
git -C "$repository" init --quiet
git -C "$repository" config core.sshCommand 'ssh -i /home/dxrework/.ssh/github_dx_rework -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15'
git -C "$repository" remote add origin git@github.com:lizhonghao31-crypto/dx-rework.git
if [[ "$mode" == hotfix ]]; then
  require_main_hotfix_environment
  bash "$kernel/scripts/deploy/check-main-hotfix-source.sh" "$repository" "$requested" "$4" "$5"
  sha="$requested"
elif [[ "$mode" == recovery ]]; then
  # Only recover the already pinned old identity. Never take a moving tip.
  [[ "$requested" == "${DX_REWORK_PREVIOUS_SHA:-}" ]] || die 'recovery identity mismatch'
  timeout 180 git -C "$repository" fetch --quiet --no-tags origin "$requested"
  [[ "$(git -C "$repository" rev-parse --verify FETCH_HEAD^{commit})" == "$requested" ]] || die 'recovery source mismatch'
  sha="$requested"
else
  sha="${DX_REWORK_EXPECTED_MAIN_SHA:-}"
  require_sha "$sha"
  timeout 180 git -C "$repository" fetch --quiet --no-tags origin refs/heads/release/digital-production-v1:refs/remotes/origin/release/digital-production-v1
  git -C "$repository" merge-base --is-ancestor "$sha" refs/remotes/origin/release/digital-production-v1 || die 'commit not reachable from official source'
fi
require_sha "$sha"
git -C "$repository" fsck --full --no-reflogs >/dev/null
git -C "$repository" ls-tree -rl "$sha" > "$repository/tree-sizes"
python3 "$budget" archive "$out" "$DX_ROOT" "$sha" "$repository/tree-sizes"
git -C "$repository" archive "$sha" | tar -x -C "$out"

# Online release admits identical full histories only. No skip-current flag,
# DDL rewrite, automatic migration or assumption that a checksum means safety.
if [[ "$mode" == hotfix ]]; then
  [[ "$(readlink -f "$DX_ROOT/current")" == "$DX_ROOT/releases/$5" ]] ||
    die 'HOTFIX_BASE_MISMATCH: current package path differs from approved baseline'
  cmp "$DX_ROOT/current/apps/api/src/platform/migration-manifest.json" "$out/apps/api/src/platform/migration-manifest.json" &&
    diff -qr --no-dereference "$DX_ROOT/current/apps/api/migrations" "$out/apps/api/migrations" >/dev/null ||
    die 'HOTFIX_SCHEMA_CHANGE_REFUSED: current package migration files or manifest differ'
  DATABASE_URL="$DATABASE_URL" node_exec "$kernel/scripts/deploy/database-state.mjs" verify-hotfix "$out/apps/api/src/platform/migration-manifest.json" "$6" "$7"
elif [[ "$mode" == maintenance ]]; then
  DATABASE_URL="$DATABASE_URL" node_exec "$kernel/scripts/deploy/check-main-maintenance-plan.mjs" "$out"
else
  if ! DATABASE_URL="$DATABASE_URL" node_exec "$kernel/scripts/deploy/database-state.mjs" verify-current "$out/apps/api/src/platform/migration-manifest.json"; then
    die 'ONLINE_SCHEMA_CHANGE_REFUSED: use the fixed dx-rework-maintenance-update entry; running service untouched'
  fi
  if [[ "$mode" == online ]]; then
    cmp "$DX_ROOT/current/apps/api/src/platform/migration-manifest.json" "$out/apps/api/src/platform/migration-manifest.json" || die 'ONLINE_SCHEMA_CHANGE_REFUSED: staged migration plan required'
  fi
fi

bundle="$DX_ROOT/candidates/$sha"
build_time=''
# Hotfix builds are temporary. Rebuild with the registered build identity to
# retain byte-for-byte install checks for the exact active release.
if [[ "$mode" == recovery && -d "$DX_ROOT/releases/$sha" && ! -d "$bundle" ]]; then
  assert_release "$DX_ROOT/releases/$sha" "$sha"
  assert_release "$DX_ROOT/frontend/releases/$sha" "$sha"
  build_time="$(manifest_field "$DX_ROOT/releases/$sha/release-manifest.json" buildTime)"
  [[ -n "$build_time" && "$build_time" == "$(manifest_field "$DX_ROOT/frontend/releases/$sha/release-manifest.json" buildTime)" ]] || die 'different recovery build identities'
fi
if [[ "$mode" == hotfix ]]; then
  # Build the reviewed tree afresh, even when an unrelated bundle claims its SHA.
  hotfix_build="$(mktemp -d "$DX_ROOT/candidates/.hotfix.XXXXXX")"
  bundle="$hotfix_build/bundle"
  build_time="$(git -C "$repository" show -s --format=%cI "$sha")"
fi
if [[ ! -d "$bundle" ]]; then
  cd "$out"
  cache="$(npm config get cache)"
  python3 "$budget" candidate "$out" "$DX_ROOT" "$sha" "$cache" "${TMPDIR:-/tmp}" "$bundle"
  bash "$kernel/scripts/deploy/prepare-build-dependencies.sh" "$out" "$DX_ROOT/current"
  python3 "$budget" compile "$out" "$DX_ROOT" "$sha" "$bundle"
  export VITE_BASE_PATH="$APP_BASE_PATH"
  timeout 300 npm run build:packages
  timeout 300 npm run build --workspace @dx-rework/api
  timeout 300 npm run build --workspace @dx-rework/web
  python3 "$budget" package "$out" "$DX_ROOT" "$sha" "$bundle"
  DX_REWORK_BUILD_ROOT="$DX_ROOT/candidates" bash "$kernel/scripts/deploy/package-release.sh" "$sha" "${build_time:-$(date -u +%FT%TZ)}" "$bundle"
fi
assert_release "$bundle/api" "$sha" "$DX_ROOT/candidates"
assert_release "$bundle/frontend" "$sha" "$DX_ROOT/candidates"
bash "$bundle/api/scripts/deploy/verify-runtime.sh" "$bundle/api"
if [[ "$mode" != recovery ]]; then
  [[ "$(manifest_field "$bundle/api/release-manifest.json" releaseProtocol)" == 2 ]] || die 'candidate does not implement the audited release protocol'
fi
bash "$kernel/scripts/deploy/install-release.sh" "$sha" "$bundle" register-only
printf '%s\n' "$sha" > "$out/CANDIDATE_SHA"
