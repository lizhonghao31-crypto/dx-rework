import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,existsSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {testExecutionConfig} from '../test-execution-config.mjs';
const active=['AGENTS.md','docs/governance/chatgpt-codex-construction-workflow-v1.0.md','docs/governance/github-actions-usage-policy-v1.0.md','docs/governance/review-first-final-head-20261027.md','docs/governance/construction-evidence-v1.md','docs/governance/runtime-compatibility-and-safety.md','docs/governance/final-closeout-v1.md'];
test('active rules have real references and no old task pauses, minute reporting or Gate-before-Review',()=>{
 for(const p of active){const s=readFileSync(p,'utf8');for(const forbidden of ['不推进 #882','不恢复 PR04','每分钟必须','每 1 分钟','main 是唯一事实来源','Gate 全绿后再 Review'])assert.ok(!s.includes(forbidden),p+': '+forbidden);
 for(const[,ref]of s.matchAll(/`((?:scripts|docs)\/[a-zA-Z0-9_./-]+\.(?:mjs|md|json))`/g))assert.ok(existsSync(ref),p+' missing '+ref);
 }
});
test('worker values have one runtime source and both configurations consume it',()=>{
 assert.deepEqual(testExecutionConfig.workers,{nonDatabase:1,postgres:1,longCorrectness:2});
 for(const p of ['vitest.config.ts','vitest.postgres-immediate.config.ts','vitest.business-chain.config.ts']){const s=readFileSync(p,'utf8');assert.ok(s.includes('test-execution-config.mjs'));assert.ok(s.includes('testExecutionConfig.workers'));assert.ok(!/maxWorkers:\s*\d/.test(s));}
 for(const p of ['.github/workflows/ci.yml','.github/workflows/full-gate.yml']){const s=readFileSync(p,'utf8');assert.ok(s.includes('node-version-file: .node-version'));assert.ok(!/--maxWorkers|--max-workers|VITEST_MAX_THREADS/.test(s));assert.ok(s.includes('construction-evidence.mjs verify-change'));}
});

test('domain documents retain business rules but do not revive main-only or retired SSP execution',()=>{
 const sample=readFileSync('docs/requirements/sample-system-migration-v1.0.md','utf8'),sourcing=readFileSync('docs/requirements/sourcing-supplier-production-v1.0.md','utf8');assert.ok(!sample.includes('施工时最新main为唯一代码金标准'));assert.ok(sample.includes('当前施工基线按根AGENTS'));assert.ok(sourcing.includes('历史SSP阶段施工计划'));assert.ok(!sourcing.includes('Codex Review 只能在最终 intended Head 的适用门禁全绿后'));
 const budget=readFileSync('docs/governance/github-actions-usage-policy-v1.0.md','utf8');
 const evidence=readFileSync('docs/governance/construction-evidence-v1.md','utf8');
 assert.ok(budget.includes('同一Head最多重试一次'));assert.ok(evidence.includes('仅当生成器或其输入相关变动时'));assert.ok(evidence.includes('只有归因不明时'));
});

test('root paths and live migrated anchors are reachable while keeping their original policy assertions',()=>{
 const root=readFileSync('AGENTS.md','utf8');
 const sections=new Map();
 for(const p of active)sections.set(p,readFileSync(p,'utf8'));
 const anchor=heading=>heading.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu,'').replace(/ /g,'-');
 const rootLinks=[...root.matchAll(/\[[^\]]+\]\((docs\/[^)#]+)(?:#([^)]+))?\)/g)];
 assert.equal(rootLinks.filter(m=>m[1].startsWith('docs/requirements/')||m[1].startsWith('docs/ui/')).length,6);
 for(const p of active)for(const [,rel,hash]of sections.get(p).matchAll(/\[[^\]]+\]\(((?:docs\/|\.\.\/|[\w.-]+\.md)[^)#]*)(?:#([^)]+))?\)/g)){
  const target=resolve(dirname(p),rel);
  assert.ok(existsSync(target),p+' missing '+rel);
  if(hash)assert.ok([...readFileSync(target,'utf8').matchAll(/^#{1,6} (.+)$/gm)].some(m=>anchor(m[1])===hash),p+' missing heading '+rel+'#'+hash);
 }
 const combined=[...sections.values()].join('\n');
 for(const rule of ['至少一轮、最多两轮','不等第三轮','affected_entries','不能拿 Lab 切换造成的会话失效','不复制SQL让release过门禁',
  '仅当生成器或其输入相关变动时','只有归因不明时','同一Head最多重试一次',
  '受管并行重型schema由worker明确交回','顶层真实静态导入','不默认增加 runner','不自动恢复','最新明确批准'])assert.ok(combined.includes(rule),rule);
 assert.match(root,/首次 Light 与必要 GitHub Codex Review 并行/);
 assert.doesNotMatch(root,/全绿后再 Review/);
});
