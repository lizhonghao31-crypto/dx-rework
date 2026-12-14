#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"
[[ $# == 4 ]] || die 'usage: check-main-hotfix-source.sh REPOSITORY CANDIDATE REF BASE'
repository="$1"; candidate="$2"; ref="$3"; base="$4"
require_sha "$candidate"
require_sha "$base"
[[ "$ref" =~ ^refs/heads/hotfix/[a-z0-9][a-z0-9_-]{0,63}$ && "$base" != "$candidate" ]] ||
  die 'HOTFIX_SOURCE_REFUSED: distinct approved hotfix ref required'
timeout 180 git -C "$repository" fetch --quiet --no-tags origin "$ref:refs/remotes/origin/approved-hotfix"
[[ "$(git -C "$repository" rev-parse refs/remotes/origin/approved-hotfix)" == "$candidate" ]] ||
  die 'HOTFIX_SOURCE_REFUSED: fetched hotfix ref differs from approved SHA'
# A squash onto the active tree binds every changed byte to the reviewed patch.
[[ "$(git -C "$repository" rev-list --parents -n 1 "$candidate")" == "$candidate $base" ]] ||
  die 'HOTFIX_BASE_MISMATCH: candidate must be a single patch on the approved active SHA'
git -C "$repository" diff --quiet --no-ext-diff "$base" "$candidate" -- \
  apps/api/migrations apps/api/src/platform/migration-manifest.json ||
  die 'HOTFIX_SCHEMA_CHANGE_REFUSED: migration SQL or manifest changed'
changes="$(git -C "$repository" diff --name-only --no-ext-diff --no-renames "$base" "$candidate")"
[[ -n "$changes" ]] || die 'HOTFIX_SOURCE_REFUSED: empty patch'
while IFS= read -r path; do
  case "$path" in
    *.sql|*/migration-*|*/migrations/*) die 'HOTFIX_SCHEMA_CHANGE_REFUSED: migration path changed' ;;
    apps/api/src/*|apps/web/src/*) ;;
    *) die 'HOTFIX_SOURCE_REFUSED: patch is outside API/Web application code' ;;
  esac
done <<< "$changes"
