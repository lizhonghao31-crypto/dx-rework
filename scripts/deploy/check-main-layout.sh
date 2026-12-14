#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"
[[ "$(id -un)" == dxrework && $# == 1 ]] || die 'layout preflight requires dxrework and previous sha'
require_sha "$1"
# A retry may have converted only one alias. Validate each independently,
# including the legacy source directory whose name does not pin a revision.
previous="$1"
check_alias() {
  local alias="$1" part="$2" source="$3" release="$4" target path
  [[ -L "$alias" ]] || die 'expected a previous release alias'
  target="$(readlink "$alias")"
  case "$target" in
    "$source"|"$release") path="$target" ;;
    "$DX_ROOT/active/$part")
      [[ "$(readlink "$DX_ROOT/active")" == "$DX_ROOT/generations/$previous" ]] ||
        die 'active generation differs from previous release'
      path="$release" ;;
    *) die 'unknown previous alias target' ;;
  esac
  [[ -d "$path" && "$(readlink -e "$alias")" == "$path" &&
     -f "$path/release-manifest.json" && ! -L "$path/release-manifest.json" &&
     "$(manifest_field "$path/release-manifest.json" gitSha)" == "$previous" ]] ||
    die 'previous release identity or path mismatch'
}
[[ -d "$DX_ROOT/frontend" && ! -L "$DX_ROOT/frontend" ]] || die 'unsafe frontend root'
# Legacy source deployments can leave an unused packaged generation.
# Never replace a regular file or follow an indirect/out-of-tree pointer.
if [[ -L "$DX_ROOT/active" ]]; then
  link="$(readlink "$DX_ROOT/active")"
  require_sha "${link##*/}"
  [[ "$link" == "$DX_ROOT/generations/${link##*/}" && "$(readlink -e "$link")" == "$link" ]] ||
    die 'unsafe active generation'
else
  [[ ! -e "$DX_ROOT/active" ]] || die 'active generation must be a symlink'
fi
check_alias "$DX_ROOT/current" api "$DX_ROOT/source" "$DX_ROOT/releases/$previous"
check_alias "$DX_ROOT/frontend/current" frontend "$DX_ROOT/frontend/source-releases/$previous" "$DX_ROOT/frontend/releases/$previous"
