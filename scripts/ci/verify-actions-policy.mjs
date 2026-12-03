import { readFile } from "node:fs/promises";
if(process.argv.includes("--approved-quick-maintenance"))throw Error("RETIRED_SINGLE_PR_MAINTENANCE_AUTHORIZATION");

const files = {
  quick: ".github/workflows/ci.yml",
  full: ".github/workflows/full-gate.yml",
  governance: ".github/workflows/governance.yml",
  preview: ".github/workflows/pr-preview.yml",
  release: ".github/workflows/pr-17-release.yml",
  riskMap: "scripts/ci/full-gate-risk-map.mjs",
};

const read = async (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const [quick, full, governance, preview, release, riskMap] = await Promise.all(Object.values(files).map(read));

const assert = (condition, message) => {
  if (!condition) throw new Error(`GitHub Actions usage policy violation: ${message}`);
};

const stepBlock = (source, name) => {
  const marker = `      - name: ${name}`;
  const start = source.indexOf(marker);
  assert(start >= 0, `workflow step missing: ${name}`);
  const next = source.indexOf("\n      - name:", start + marker.length);
  return source.slice(start, next >= 0 ? next : source.length);
};

const countOccurrences = (source, needle) => source.split(needle).length - 1;

// Both workflow classifiers must retain old and new rename paths from the
// frozen tuple. Match the executable shell line, not a comment containing the
// expected command, and do not accept filters/pipes that can omit deletions.
const exactRiskDiff = (source, kind) => source.match(/^[ \t]*git diff --no-renames --name-only "\$\{BASE_SHA\}" "\$\{HEAD_SHA\}"[ \t]+>[ \t]+"\$RUNNER_TEMP\/(quick|full)-gate-changed-files\.txt"[ \t]*$/m)?.[1] === kind;

export const containsSecretsContext = (source) => /\$\{\{\s*secrets\b/i.test(source);

for (const expression of [
  "${{ secrets.NAME }}",
  "${{secrets.NAME}}",
  "${{ secrets['NAME'] }}",
  "${{secrets[\"NAME\"]}}",
]) {
  assert(containsSecretsContext(expression), `secret context detector must reject ${expression}`);
}

// One caller filters supported PR bases before allocating light jobs. Expensive
// work is reusable-only and selected by an immutable explicit create request.
const branches = quick.match(/ {2}pull_request:\n {4}branches:\n((?: {6}- [^\n]+\n)+)/)?.[1]
  .trim().split("\n").map(line => line.trim().slice(2));
assert(JSON.stringify(branches) === JSON.stringify(["main", "release/digital-production-v1", "feat/digital-production-a4", "unified-p*", "deliver/sla-foundation-development-budget-20261024", "deliver/sla-preparation-cutting-dispatch-20261024"]),
  "CI caller must admit only the approved exact PR base branches");
assert(quick.includes("timeout-minutes: 5"), "Quick Gate timeout must stay at 5 minutes");
assert(countOccurrences(quick, 'timeout-minutes:') === 4 && countOccurrences(quick, 'timeout-minutes: 2') === 2,
  "Light/Quick retains one five-minute worker and two metadata checks; Full has one separately bounded preflight");
const affected = quick.split('\n  affected_entries:\n')[1]?.split('\n  full:\n')[0];
const fullCaller = quick.split('\n  full:\n')[1]?.split('\n  approval:\n')[0];
assert(affected && affected.includes("    needs: request") && affected.includes("timeout-minutes: 12")
  && affected.includes("github.event_name == 'create' && github.run_attempt <= 2 && needs.request.result == 'success' && needs.request.outputs.kind == 'full'")
  && affected.includes('persist-credentials: false') && affected.includes('git show "$AFFECTED_BASE:scripts/ci/$file"')
  && affected.includes('node "$RUNNER_TEMP/dx-affected-policy/hosted-review-preflight.mjs" verify'),
  "Affected native preflight is bounded, read-only and restricted to the exact explicit Full request");
const authorization=affected.indexOf('node "$trusted/hosted-review-preflight.mjs" authorize');
assert(authorization>=0 && authorization<affected.indexOf('Install locked affected-entry dependencies')
  && authorization<affected.indexOf('Start disposable database for affected native entries')
  && authorization<affected.indexOf('Prepare canonical Chromium')
  && (affected.match(/REVIEW_READ_TOKEN:/g)||[]).length===1
  && affected.includes('HOSTED_REVIEW_PLAN_SHA256: ${{ steps.affected.outputs.plan_sha256 }}')
  && affected.includes('affected-entry-report-${{ github.run_id }}-${{ github.run_attempt }}'),
  "Exact Review and required cases must be verified before setup, with one scoped read token and a report bound to the same run/attempt");
assert(fullCaller?.includes('needs: [request, affected_entries]') && fullCaller.includes("github.run_attempt <= 2") && fullCaller.includes("needs.affected_entries.result == 'success'"),
  "The expensive Full worker cannot start if the actual affected-entry preflight is absent, skipped, or failed");
assert(countOccurrences(full,'timeout-minutes:')===4 && (full.match(/^ {4}timeout-minutes: 30[ \t]*$/gm)||[]).length===2 && (full.match(/^ {4}timeout-minutes: 60[ \t]*$/gm)||[]).length===1 && (full.match(/^ {4}timeout-minutes: 2[ \t]*$/gm)||[]).length===1,
  "Full preparation/non-DB remain30minutes; expanded PG lane is bounded to60minutes, aggregation to2minutes");
for(const [job,budget]of [['prepare',30],['non-db',30],['postgres',60],['full-validate',2]]) {
  const block=full.split(`\n  ${job}:\n`)[1]?.split(/\n {2}[a-z][\w-]*:\n/)[0];
  assert(block && new RegExp(`^ {4}timeout-minutes: ${budget}[ \\t]*$`,'m').test(block), `Full ${job} budget must be ${budget}`);
}
assert(/^ {2}workflow_call:/m.test(full) && !/^ {2}(pull_request|push|create|workflow_dispatch):/m.test(full),
  "Full Gate must be reusable-only; pushes and metadata must not allocate an expensive worker");
for(const input of ['pr_number','head_sha','base_sha','base_ref','gate_kind']) {
  assert(full.includes(`      ${input}:\n        type: string\n        required: true`), `Full request must freeze ${input}`);
  assert(quick.includes(input + ": ${{ needs.request.outputs."), `Caller must pass frozen ${input}`);
}
const lightEvents=quick.match(/ {4}types:\n((?: {6}- [^\n]+\n)+)/)?.[1].trim().split('\n').map(line=>line.trim().slice(2));
assert(JSON.stringify(lightEvents)===JSON.stringify(['opened']), 'Light must trigger only once on PR opening');
assert(quick.includes("github.event_name == 'pull_request' && github.event.action == 'opened' && github.run_attempt == 1"),
  'Light worker must reject later events and repeat attempts');
assert(/^ {2}create:/m.test(quick) && quick.includes("github.event.ref_type == 'branch'"), "Final requests must use branch creation only");
assert(quick.includes("startsWith(github.event.ref, 'gate/full/')") && quick.includes("startsWith(github.event.ref, 'gate/quick/')"),
  "Ordinary branch/tag creation must allocate no final job");
// Head/base/mode freshness belongs to the immutable final request, not to
// additional Light runs for metadata or source changes.
assert(quick.includes("'Push light checks'") && quick.includes("'Final Gate exact Head' || 'Final approval not selected'"),
  "Skipped/metadata/light checks must not impersonate final approval");
assert(quick.includes("WORKER_RESULT:") && quick.includes("needs.full.result") && quick.includes("needs.validate.result")
  && quick.includes("WORKER_RECEIPT:") && quick.includes("ci-gate-runtime.mjs certify"),
  "Final approval must certify GitHub's actual selected worker result and receipt");
assert(quick.includes("uses: ./.github/workflows/full-gate.yml"), "Caller must select the existing full worker");
assert(quick.includes("group: pr-gate-${{ github.event.pull_request.number || needs.request.outputs.pr || format('manual-{0}', github.ref) }}")
  && countOccurrences(quick,'cancel-in-progress: false')===2
  && quick.includes("group: pr-gate-${{ needs.request.outputs.pr }}\n      cancel-in-progress: false"),
  "Initial Light and explicit final requests must queue without cancelling each other");
for(const [name,source] of [["CI caller",quick],["Full worker",full]]) {
  assert(!/^concurrency:/m.test(source), `${name} must filter events before acquiring concurrency`);
  assert(source.includes("permissions:\n  contents: read") && !/(?:pull-requests|checks|issues):|contents: write|actions: write/.test(source),
    `${name} allows only contents/read and artifact actions/read, never writes`);
  assert(!/contents: write|secrets: inherit/.test(source), `${name} must remain read-only`);
  assert(source.includes(name === "Full worker" ? "run: node scripts/test-preflight.mjs" : "node --test scripts/ci/*.test.mjs"), `${name} must execute protocol regressions`);
  assert((source.includes("GATE_STEPS_JSON: ${{ toJSON(steps) }}") || name === "Full worker" && source.includes("GATE_STEPS_JSON: ${{ steps.aggregate.outputs.steps }}")) && source.includes("if: always()")
    && source.includes("ci-gate-runtime.mjs emit"), `${name} must retain actual interrupted/omitted-check reporting and structured evidence`);
  assert(!source.includes('Standard lint/typecheck/build/tests/migration-lint/secret-scan: completed'), `${name} must not claim unexecuted checks completed`);
}
assert(stepBlock(quick,"Require explicit Quick Gate title").includes('[QUICK]')
  && stepBlock(quick,"Require explicit Quick Gate title").includes('[FULL]'), "Light checks must accept both explicit risk modes");
assert(stepBlock(full,"Require explicit Full Gate title").includes('REQUEST_HEAD')
  && stepBlock(full,"Require explicit Full Gate title").includes('GITHUB_SHA'), "Full worker must enforce the actual request commit");
assert(quick.includes("full-gate-risk-map.mjs --require-quick-safe"), "Quick Gate must use the shared sensitive-path classifier");

const classifier = stepBlock(quick, "Classify Quick Gate scope");
assert(classifier.includes("BASE_SHA"), "Quick Gate classifier must use exact PR base SHA");
assert(classifier.includes("HEAD_SHA"), "Quick Gate classifier must use exact PR head SHA");
assert(exactRiskDiff(classifier,"quick"), "Quick Gate classifier must classify exact PR diff with rename paths preserved");
assert(exactRiskDiff(stepBlock(full,"Classify Full Gate risk from exact PR diff"),"full"), "Full Gate classifier must classify exact PR diff with rename paths preserved");
assert(classifier.includes("governance_only=false"), "Quick Gate governance classifier must fail closed");
assert(classifier.includes("web_only=false"), "Quick Gate web classifier must fail closed");
assert(countOccurrences(quick, "backup-postgres.sh") === 0, "Quick Gate must delegate deployment sensitivity to the shared classifier");
assert(countOccurrences(quick, "restore-postgres.sh") === 0, "Quick Gate must delegate restore sensitivity to the shared classifier");
assert(riskMap.includes('path === "scripts/backup-postgres.sh"'), "shared classifier must protect backup-postgres.sh");
assert(riskMap.includes('path === "scripts/restore-postgres.sh"'), "shared classifier must protect restore-postgres.sh");
assert(riskMap.includes('path.startsWith("apps/api/src/")'), "shared classifier must fail closed for unknown API paths");
assert(riskMap.includes('path.startsWith("packages/contracts/src/")'), "shared classifier must fail closed for unknown shared-contract paths");

for (const forbidden of [
  "postgres:16-alpine",
  "npm test",
  "db:migrate:check",
  "pr17:acceptance",
  "package-release.sh",
  "playwright install",
]) {
  assert(!quick.includes(forbidden), `Quick Gate must not contain ${forbidden}`);
}

assert(quick.includes("npm run build --workspaces --if-present"), "Quick Gate must avoid root postbuild");
assert(full.includes("npm ci --no-audit --no-fund --prefer-offline"), "Full Gate dependency install must remain deterministic");
assert(full.includes("Classify Full Gate risk from exact PR diff"), "Full Gate must classify exact PR diff");
assert(full.includes("full-gate-risk-map.mjs --github-env"), "Full Gate must use the shared sensitive-path classifier");
assert(full.includes("Run mapped PostgreSQL sensitive-domain regressions"), "Full Gate must execute mapped PostgreSQL suites");
assert(full.includes("Mapped PostgreSQL suite executed no passing tests"), "Mapped PostgreSQL suites must fail when nothing actually runs");
assert(stepBlock(full, "Run PostgreSQL 13 Journey read compatibility").includes("if: env.PG_SINGLE_OWNER == 'true' && env.JOURNEY_PG13_COMPAT == 'true'"), "Journey PostgreSQL 13 compatibility must use the exact-diff classifier");
assert(stepBlock(full, "Run PostgreSQL 13 Journey read compatibility").includes("node scripts/ci/journey-pg13-regression.mjs"), "Journey changes must execute the real PostgreSQL 13 read regression");
assert(full.includes("DB_REQUIRED"), "Full Gate must retain conditional PostgreSQL escalation");
for(const label of ['Start isolated PostgreSQL only for DB-sensitive changes','Seed database with base-revision migration history','Apply and validate exact Head migration history against PostgreSQL','Validate database resource lifecycle before expensive suites','Prepare native settings browser for exact plan','Run mapped PostgreSQL sensitive-domain regressions'])assert(stepBlock(full,label).includes("if: env.DB_REQUIRED == 'true' && env.PG_SHARD_REQUIRED == 'true'"), 'PostgreSQL remains both risk-scoped and non-empty-shard only: '+label);
for(const flag of ['MAINTENANCE_SENSITIVE','ACTIVATION_SENSITIVE','TRANSFER_SENSITIVE'])assert(full.includes(`if: env.PG_SINGLE_OWNER == 'true' && env.${flag} == 'true'`), 'release/backup/transfer retain risk scopes and a single owner');
assert(stepBlock(full,'Main and existing release histories through low-privilege Acceptance maintenance').includes("inputs.base_ref == 'release/digital-production-v1' && env.PG_SINGLE_OWNER == 'true' && env.MAINTENANCE_SENSITIVE == 'true'"), 'history drill must retain release and maintenance scope exactly once');
assert(stepBlock(full, 'Run mapped PostgreSQL sensitive-domain regressions').includes('node scripts/run-business-chain-gate.mjs --full-gate'), 'Local and CI must use the same canonical PostgreSQL runner');
assert(full.includes('shard: [pg-1, pg-2, pg-3, pg-4]')&&full.includes('fail-fast: false')&&full.includes('max-parallel: 4'), 'PostgreSQL requires exactly four shards without cancelling siblings');
assert(stepBlock(full,'Verify complete lane results').includes('node scripts/ci/full-gate-lanes.mjs aggregate')&&!full.includes('--verify-receipt'), 'Chain and Root require the same complete union without rerunning suites');
assert(stepBlock(full,'Stop isolated PostgreSQL').includes('test -z "$remaining"')&&!stepBlock(full,'Stop isolated PostgreSQL').includes('|| true'), 'PostgreSQL container cleanup must prove absence');
assert(full.includes('full-record-postgres-${{ matrix.shard }}-${{ github.run_id }}-${{ github.run_attempt }}')&&full.includes('pg-shard-reports/'), 'Per-shard artifacts must be fixed to this attempt and retain native reports');
assert(full.includes("npm audit --omit=dev --audit-level=high"), "Full Gate must audit the production dependency graph");
assert(full.includes("npm run secret:scan:full"), "Full Gate must scan complete Git history and first-party build artifacts");
assert(stepBlock(full, "Full unit and integration suite without runtime DB escalation").includes("run: node node_modules/vitest/vitest.mjs run"), "Full Gate must execute the same complete Vitest suite without repeating npm pretest builds");
assert(!/^\s*run: npm test\s*$/m.test(full), "Full Gate must not rebuild packages through pretest");
assert(!containsSecretsContext(quick), "Quick Gate must not receive repository or environment secrets");
assert(!containsSecretsContext(full), "Full Gate must not receive repository or environment secrets");
assert(!containsSecretsContext(governance), "Governance validation must not receive repository or environment secrets");
assert(!containsSecretsContext(preview), "Preview validation must not receive repository or environment secrets");
assert(release.includes("permissions:\n  contents: read"), "manual release workflow must keep read-only repository contents permission");

const releaseDeployMarker = "\n  deploy:";
const releaseDeployStart = release.indexOf(releaseDeployMarker);
assert(releaseDeployStart >= 0, "manual release deploy job missing");
const releaseGate = release.slice(0, releaseDeployStart);
const releaseDeploy = release.slice(releaseDeployStart);
assert(!containsSecretsContext(releaseGate), "release build/gate job must not receive production secrets");
assert(releaseDeploy.includes("environment: ${{ inputs.target_environment }}"), "release deploy job must use a protected target environment");
assert(releaseDeploy.includes("${{ secrets.DX_REWORK_SSH_KEY }}"), "release deploy secrets must stay inside the protected deploy job");
assert(release.includes("npm audit --omit=dev --audit-level=high"), "manual release must audit the production dependency graph");
assert(release.includes("npm run secret:scan:full"), "manual release must rescan history and first-party build artifacts");

assert(!/^\s*pull_request:/m.test(governance), "standalone Governance must not auto-run on pull requests");
assert(!/^\s*pull_request:/m.test(preview), "Preview must not auto-run on pull requests");

assert(full.includes('needs: [prepare, non-db, postgres]') && ['FULL_GATE_PREPARE_RESULT: ${{ needs.prepare.result }}','FULL_GATE_NON_DB_RESULT: ${{ needs.non-db.result }}','FULL_GATE_POSTGRES_RESULT: ${{ needs.postgres.result }}','FULL_GATE_RECORD_DIRECTORY:'].every(value=>full.includes(value)) && !full.includes('FULL_GATE_NEEDS:'), 'Full final result must validate all three job results and artifact records without an oversized environment');
assert(!/^ {4}outputs:\s*$\n(?= {4}\S)/m.test(full), 'Full worker job outputs must be a non-empty mapping when declared');
assert(countOccurrences(full, 'needs: prepare') === 2 && !full.includes('needs: non-db'), 'Complete non-DB and PG must be siblings');
assert(!full.includes('continue-on-error:'), 'Required lanes may not suppress failures');
assert(!/^ {4}concurrency:/m.test(full), 'Sibling lanes must not serialize or cancel each other');
assert(countOccurrences(full, 'full-gate-lanes.mjs restore') === 2, 'Both lanes must verify shared inputs');
console.log("ACTIONS_USAGE_POLICY_OK");
