#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
work="$(git rev-parse --show-toplevel)"
cd "$work"
base="${M2B_LOCAL_M1_CHECKOUT:?choose the separate exact #1198 checkout}"
[[ $(git -C "$base" rev-parse HEAD) == 68725ff3dac1add8dce709ed45942921a8129020 ]]
pghere="${M2B_LOCAL_PG_BIN:?select local PostgreSQL 16.13 binaries}"
[[ $("$pghere/postgres" --version) == "postgres (PostgreSQL) 16.13" ]]
[[ -x ${M2B_LOCAL_CHROMIUM:?select a pinned local Chromium} ]]
out="${M2B_LOCAL_EVIDENCE_DIR:?provide a fresh private directory outside the worktree}"
[[ "$out" = /* && "$out" != "$work" && "$out" != "$work/"* ]]
mkdir -m 700 "$out"
[[ -f apps/web/dist/index.html ]]
owned=$(mktemp -d /tmp/m2bsource.XXXXXXXX)
data="$owned/data"
running=0
cleanup() {
 local rc=$? clean=0
 trap - EXIT
 if (( running )); then "$pghere/pg_ctl" -D "$data" -w -m fast stop >> "$out/pg.log" 2>&1 || clean=1; fi
 if (( ! clean )) && [[ "$owned" =~ ^/tmp/m2bsource\.[[:alnum:]]+$ ]]; then rm -rf -- "$owned"; fi
 printf 'M2B_BROWSER_EXIT=%s CLEANUP=%s\n' "$rc" "$clean" | tee -a "$out/run.log"
 exit "$((rc != 0 || clean != 0))"
}
trap cleanup EXIT
mkdir -m 700 "$owned/objects"
P=$(python3 -c 'import random,socket
for p in random.SystemRandom().sample(range(45000,59000),24):
 with socket.socket() as s:
  try: s.bind(("127.0.0.1",p))
  except OSError: continue
  print(p); break
else: raise RuntimeError("no local test port")')
admin_key=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
role_key=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
printf '%s\n' "$admin_key" > "$owned/admin-key"
"$pghere/initdb" --no-locale --encoding=UTF8 --auth=scram-sha-256 --pwfile="$owned/admin-key" -D "$data" > "$out/pg.log"
rm "$owned/admin-key"
"$pghere/pg_ctl" -D "$data" -l "$out/pg.log" -o "-h 127.0.0.1 -p $P -c unix_socket_directories=''" -w start
running=1
printf "CREATE ROLE m2b_source_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '%s';\nCREATE ROLE m2b_no_access NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;\nCREATE DATABASE m2b_review_browser_test OWNER m2b_source_app;\nCOMMENT ON DATABASE m2b_review_browser_test IS 'dx-rework-isolated-test-v1';\n" "$role_key" |
  PGPASSWORD="$admin_key" "$pghere/psql" -Xq -h 127.0.0.1 -p "$P" -d postgres --set=ON_ERROR_STOP=1
export TEST_DATABASE_URL="postgresql://m2b_source_app:$role_key@127.0.0.1:$P/m2b_review_browser_test" NODE_ENV=test
unset admin_key role_key DATABASE_URL
node scripts/test-database-safety.mjs >"$out/db-guard.json"
ledger() { "$pghere/psql" -XqAt "$TEST_DATABASE_URL" -c 'SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version COLLATE "C"'; }
(cd "$base" && env -i PATH="$PATH" DATABASE_URL="$TEST_DATABASE_URL" node scripts/migrate.mjs) > "$out/migrate-base.json"
ledger > "$owned/base"
[[ $(wc -l < "$owned/base") == 241 ]]
env -i PATH="$PATH" DATABASE_URL="$TEST_DATABASE_URL" node scripts/migrate.mjs > "$out/migrate-candidate.json"
ledger > "$owned/candidate"
expected_ledger=$(node -p "require('./apps/api/src/platform/migration-manifest.json').migrations.length")
[[ "$expected_ledger" == 254 ]]
[[ $(wc -l < "$owned/candidate") == "$expected_ledger" ]]
head -241 "$owned/candidate" | cmp "$owned/base" -
webport=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
env -i PATH="$PATH" NODE_ENV=test TEST_DATABASE_URL="$TEST_DATABASE_URL" M2B_SOURCE_PG_PORT="$P" \
  M2B_LOCAL_WEB_PORT="$webport" M2B_LOCAL_CHROMIUM="$M2B_LOCAL_CHROMIUM" M2B_LOCAL_EVIDENCE_DIR="$out" \
  M2B_VERIFY_C1_REVIEW2="${M2B_VERIFY_C1_REVIEW2:-0}" C1_REVIEW2_BASELINE_ROOT="${C1_REVIEW2_BASELINE_ROOT:-}" \
  M2B_VERIFY_C1_REVIEW_SCOPE="${M2B_VERIFY_C1_REVIEW_SCOPE:-0}" C1_REVIEW_BASELINE_SERVICE="${C1_REVIEW_BASELINE_SERVICE:-}" \
  M2B_VERIFY_C1_CUTTING_GUARD="${M2B_VERIFY_C1_CUTTING_GUARD:-0}" \
  M2B_VERIFY_C2_INSTRUCTION_DRAFT="${M2B_VERIFY_C2_INSTRUCTION_DRAFT:-0}" \
  M2B_VERIFY_C1_STOP_REPLAY="${M2B_VERIFY_C1_STOP_REPLAY:-0}" M2B_VERIFY_C1_WRITE="${M2B_VERIFY_C1_WRITE:-0}" M2B_VERIFY_C1_BASIS="${M2B_VERIFY_C1_BASIS:-0}" M2B_BROWSER_CASE="${M2B_BROWSER_CASE:-full}" M2B_PRIVATE_OBJECT_DIR="$owned/objects" node --import tsx tests/acceptance/m2b-first-development/probe.ts 2>&1 | tee "$out/run.log"
ledger | cmp "$owned/candidate" -
printf '%s\n' 'M2B_BROWSER_ORIGINAL_241_PREFIX_AND_CURRENT_254_LEDGER_UNCHANGED' | tee -a "$out/run.log"
