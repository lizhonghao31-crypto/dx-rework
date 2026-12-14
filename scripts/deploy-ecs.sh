#!/usr/bin/env bash
set -Eeuo pipefail
# An older installed launcher may still follow a moving branch. Never forward
# a legacy source-tree deployment to a controller of unknown provenance.
echo 'Retired source deploy. Use the audited fixed entry with COMMIT_SHA and EXPECTED_ACTIVE_SHA.' >&2
exit 64
