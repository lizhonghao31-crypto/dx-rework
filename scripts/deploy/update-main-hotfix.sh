#!/usr/bin/env bash
set -Eeuo pipefail
[[ "$(id -u)" == 0 && $# == 1 ]] || { echo 'Usage: dx-rework-hotfix APPROVED_CANDIDATE_SHA' >&2; exit 64; }
source "$(dirname "$0")/update-main-online.sh"
