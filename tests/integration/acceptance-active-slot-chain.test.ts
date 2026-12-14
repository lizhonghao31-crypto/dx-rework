import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const script = 'tests/integration/acceptance-active-slot-chain.test.py';
const allCases = [...readFileSync(script, 'utf8').matchAll(/^ {4}def (test_\w+)\(/gm)].map(match => match[1]);
const activationCases = [
  'test_start_failure_keeps_stopped_registration_and_same_sha_retry_skips_migration',
  'test_first_stopped_save_failure_blocks_migration',
  'test_backup_stopped_save_failure_blocks_migration',
  'test_hard_kill_after_delete_resumes_through_original_update_entry',
  'test_hard_kill_after_start_revalidates_before_online_save',
  'test_missing_registration_without_witness_is_rejected',
  'test_missing_registration_with_wrong_sha_is_rejected',
  'test_missing_registration_with_wrong_dump_is_rejected',
];
const capacityCases = [
  'test_each_capacity_failure_precedes_its_heavy_action_and_preserves_old_data',
  'test_success_records_stage_capacity_and_persists_immutable_restart_generation',
  'test_actual_update_rechecks_drop_at_stop_and_does_not_require_unknown_migration_approval',
];
const originalCases = allCases.filter(name => ![...activationCases, ...capacityCases].includes(name));
// Each group builds isolated repos and checks the actual 0240 SQL blobs
// for the runtime, candidate and tools. Only the fixture budget changes.
const groupTimeout = 360_000;
function runCases(cases: string[], count: number) {
  const result = spawnSync('python3', [script, ...cases.map(name => `ActiveSlotChainTests.${name}`)], {
    encoding: 'utf8', timeout: groupTimeout,
  });
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  expect(result.stderr).toContain(`Ran ${count} tests`);
  expect(result.stderr).toContain('OK');
  const passed = [...result.stderr.matchAll(/^(test_\w+) \([^\n]+\) \.\.\. ok$/gm)].map(match => match[1]);
  expect(passed).toEqual(cases);
}

describe('offline Acceptance active-slot script chain', () => {
  it('runs real controllers, worker, verifier, explicit tool installation and rollback', () => {
    expect(allCases).toHaveLength(23);
    expect(new Set(allCases).size).toBe(23);
    expect(originalCases).toHaveLength(12);
    expect(activationCases).toHaveLength(8);
    expect(capacityCases).toHaveLength(3);
    expect([...originalCases, ...activationCases, ...capacityCases].sort()).toEqual([...allCases].sort());
    runCases(originalCases, 12);
  }, groupTimeout + 10_000);
  it('runs stage capacity rechecks and refusal through the original update controller', () => {
    runCases(capacityCases, 3);
  }, groupTimeout + 10_000);
  it('runs every added PM2 interruption and persistence case within the same bounded timeout', () => {
    runCases(activationCases, 8);
  }, groupTimeout + 10_000);
});
