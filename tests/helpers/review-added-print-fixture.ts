import {randomUUID} from 'node:crypto';
import {expect} from 'vitest';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import type {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import type {businessAnchorFixture} from './business-anchor-fixture.js';

type Scenario=Awaited<ReturnType<typeof businessAnchorFixture>>;
export async function reviewAddedPrintFixture(f:Scenario,instruction:ProductionInstructionService,orderId:string,sourceId:string,designer:Scenario['root'],editor:Scenario['root']){
  const originalSheet=await new DigitalDevelopmentService(f.db,true).read(designer,sourceId);
  // Like the original completed-design precondition in bulkReady, this
  // is an existing published historical round. Exercise the actual change
  // review, instruction publication and dispatch, not a new board job.
  await f.db.query(`INSERT INTO digital_development_rounds(source_id,round_number,based_on_round,document_version,document,origin,customer_comment,
    internal_problem,explanation,categories,affected_nodes,output_kind,route_nodes,inherited,route_id,created_by)
   VALUES($1,2,1,$2,$3,'客户新增要求','TEST 增印花','','TEST',ARRAY['工艺'],ARRAY['纸样'],'整件样板',
    ARRAY['development_materials','development_pattern'],'{}',$4,$5)`,
   [sourceId,originalSheet.version+1,JSON.stringify({...originalSheet.document!,craft:'印花',craftSteps:[{craftKind:'printing',sequence:1}]}),randomUUID(),designer.actorId]);
  await f.db.query("INSERT INTO digital_development_route_facts(fact_id,source_id,route_version,kind,payload,actor_id) VALUES($1,$2,2,'最终设计确认','{}',$3)",[randomUUID(),sourceId,designer.actorId]);
  const updated=await instruction.read(editor,orderId),comparison=updated.sourceComparison!;
  expect(comparison.groups).toContain('craft');
  await instruction.reviewSource(editor,orderId,{expectedVersion:updated.version,orderVersion:updated.currentOrderVersion,
   sourceRound:comparison.sourceRound,sourceVersion:comparison.sourceVersion,document:updated.document,
   decisions:comparison.groups.map(group=>({group,action:'adopt' as const}))},randomUUID());
}
