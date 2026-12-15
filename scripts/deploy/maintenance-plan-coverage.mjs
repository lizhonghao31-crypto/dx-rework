import { lstatSync, readFileSync } from 'node:fs';

function readPlans(path) {
  if (!lstatSync(path).isFile()) throw Error('MIGRATION_PLAN_REQUIRED: expected a regular plan file');
  return JSON.parse(readFileSync(path, 'utf8'));
}

// Applied rows need no new plan. Each source must cover the pending
// subsequence exactly once, in execution order, with the original digest.
function select(pending, path, source) {
  const plans = readPlans(path);
  const versions = new Set(pending.map(row => row.version));
  const selected = plans.filter(plan => versions.has(plan.version));
  for (const [i,row] of pending.entries()) {
    if (selected[i]?.version !== row.version || selected[i].checksum !== row.checksum) {
      throw Error('MIGRATION_PLAN_REQUIRED: '+source+' '+row.version+'; running service untouched');
    }
  }
  if (selected.length !== pending.length)
    throw Error('MIGRATION_PLAN_REQUIRED: '+source+' duplicate pending entry; running service untouched');
  return selected;
}

export function pendingPlans(pending, source) {
  if (pending.length) select(pending, source+'/scripts/deploy/main-maintenance-plans.json', 'candidate');
  return select(pending, new URL('./main-maintenance-plans.json', import.meta.url), 'installed');
}
