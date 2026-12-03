import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const original=await import(pathToFileURL(resolve('scripts/test-suite-plan.mjs')));
export const {STATIC_CHAIN_TESTS,postgresPlan,assertSuiteResults,executionFingerprint,assertExecutionReceipt}=original;
export function fullGatePostgresPlan(environment){
 const spec=JSON.parse(readFileSync(process.env.EXPERIMENT_PLAN,'utf8'));
 const complete=original.fullGatePostgresPlan(environment);
 assert.deepEqual(complete,spec.complete);
 const shard=spec.shards.find(s=>s.id===process.env.EXPERIMENT_LANE);
 assert(shard?.plan.length);
 for(const row of shard.plan)assert.deepEqual(complete.plan.find(r=>r.path===row.path),row);
 return {...complete,plan:shard.plan};
}
