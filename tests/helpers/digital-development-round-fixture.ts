import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {arrangeTestRound} from "./development-arrangement-fixture.js";
import {taskResult} from "./development-task-result-fixture.js";
import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {expect} from 'vitest';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import type {DevelopmentRevision} from '@dx-rework/contracts/digital-development-rounds';
import {DevelopmentRoundService} from '../../apps/api/src/production-platform/development-round-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {materialReadiness} from '../../apps/api/src/production-platform/development-material-readiness.js';
import type {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import type {PatternRoomOrderService} from '../../apps/api/src/pattern-room/order-service.js';
export async function exerciseDevelopmentRounds(db:Pool,execution:DevelopmentExecutionService,root:TrustedActorContext,sourceId:string,workerId:string,patternRoundId:string,outsider:TrustedActorContext,native:PatternRoomOrderService,onFabricPieceConfirmed?:()=>Promise<void>){
 const rounds=new DevelopmentRoundService(db,true,native),forms=new DigitalDevelopmentService(db,true);
 const approveRemake=async()=>{
  const link=(await db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[sourceId])).rows[0];
  const order=await native.get(root,link.order_id),person=(await db.query('SELECT person_id FROM business_people WHERE app_user_id=$1 AND active',[workerId])).rows[0];
  expect(order.status).toBe('pending_assignment');
  await native.assign(root,order.orderId,{roundId:order.currentRoundId,version:order.version,personId:person.person_id,amount:'0'},randomUUID());
 };
 const original=await forms.read(root,sourceId),wages=async()=>Number((await db.query('SELECT count(*) AS n FROM pattern_room_segments WHERE round_id=$1 AND wage_eligible_at IS NOT NULL',[patternRoundId])).rows[0].n);
 const before=await wages();
 const versionTasks=async(round:number)=>(await execution.read(root,sourceId)).tasks.filter(task=>task.routeVersion===round);
 const act=async(round:number,kind:string,returned=false)=>{
  const available=await versionTasks(round),task=available.find(task=>task.taskKind===kind)!;
  expect(task,JSON.stringify({round,kind,available:available.map(t=>[t.taskKind,t.state])})).toBeDefined();
  return execution.route(root,sourceId,{...(kind==='development_sewing'?{attachmentIds:[await taskResult(db,execution,root,sourceId,task.taskId,'车板成果')]}:{}),taskId:task.taskId,result:returned?'退回':'通过',note:returned?'内部发现：领口车缝不平':'本轮完成',craftExecution:kind==='development_craft_dispatch'?'内部':null,nextAssigneeId:kind==='development_craft_dispatch'?workerId:null,sentDate:kind==='development_shipping'?businessNow().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'}):null,trackingNo:kind==='development_shipping'?'P08-TEST':null,...(returned?{returnNodes:['车板' as const],problemCategories:['车缝' as const]}:{})},randomUUID());
 };
 const board:DevelopmentRevision={basedOnRound:1,document:original.document!,origin:'内部发现',customerComment:'',internalProblem:'调整领口车缝',explanation:'保留客户原话',categories:['车缝'],affectedNodes:['车板'],outputKind:'整件样板'};
 if(onFabricPieceConfirmed){
  const revision:DevelopmentRevision={basedOnRound:1,document:{...original.document!,craft:'印花'},origin:'客户新增要求',customerComment:'只改胸前印花，先寄工艺布片',internalProblem:'',explanation:'保留客户原话',categories:['工艺'],affectedNodes:['工艺'],outputKind:'工艺布片'};
  await expect(rounds.save(outsider,sourceId,{expectedDraftVersion:0,revision},randomUUID())).rejects.toMatchObject({statusCode:404});
  const saved=await rounds.save(root,sourceId,{expectedDraftVersion:0,revision},randomUUID());
  expect((await forms.read(root,sourceId)).roundNumber).toBe(1);
  const key=randomUUID(),input={expectedDraftVersion:saved.draftVersion,basedOnRound:1};
  const outcomes=await Promise.allSettled([rounds.publish(root,sourceId,input,key),rounds.publish(root,sourceId,input,randomUUID())]);
  if(outcomes[0]!.status==='fulfilled')expect(await rounds.publish(root,sourceId,input,key)).toMatchObject({roundNumber:2});
  expect(outcomes.filter(item=>item.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(item=>item.status==='rejected')).toHaveLength(1);
  const current=await forms.read(root,sourceId);expect(current).toMatchObject({roundNumber:2,document:{craft:'印花'}});
  expect(await forms.read(root,sourceId,undefined,1)).toMatchObject({roundNumber:1,canEdit:false,document:{craft:'无'}});
  expect((await versionTasks(2)).some(task=>['development_sewing','development_tail_check','development_pattern'].includes(task.taskKind))).toBe(false);
  await arrangeTestRound(db,execution,root,sourceId,workerId);
  for(const kind of ['development_craft_dispatch','development_printing','development_craft_confirmation','development_confirmation','development_shipping'])await act(2,kind);
  await onFabricPieceConfirmed?.();
  expect(await wages()).toBe(before);
  // A fabric-piece round never produces a garment tail check or native handover.
  await expect(rounds.save(root,sourceId,{expectedDraftVersion:0,revision:{...board,basedOnRound:2,document:current.document!}},randomUUID()))
   .rejects.toMatchObject({statusCode:409,message:expect.stringContaining('第 2 轮还没完成出样')});
  expect((await forms.read(root,sourceId)).roundNumber).toBe(2);
  expect((await rounds.read(root,sourceId)).draft).toBeNull();
  await expect(db.query("UPDATE digital_development_rounds SET customer_comment='覆盖' WHERE source_id=$1 AND round_number=2",[sourceId])).rejects.toThrow();
  return;
 }
 const draft=await rounds.save(root,sourceId,{expectedDraftVersion:0,revision:board},randomUUID());
 await rounds.publish(root,sourceId,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
 expect((await materialReadiness(db,sourceId,2)).sewingReady).toBe(true);
 await approveRemake();
 await arrangeTestRound(db,execution,root,sourceId,workerId);
 if((await versionTasks(2)).some(task=>task.taskKind==='development_sewing_transfer'))await act(2,'development_sewing_transfer');
 expect((await versionTasks(2)).find(task=>task.taskKind==='development_sewing')).toMatchObject({state:'ready'});
 await act(2,'development_sewing');
 const oldTail=(await versionTasks(2)).find(task=>task.taskKind==='development_tail_check')!;
 await act(2,'development_tail_check',true);
 expect((await forms.read(root,sourceId)).roundNumber).toBe(3);
 const history=await rounds.read(root,sourceId);expect(history.rounds.at(-1)).toMatchObject({origin:'内部发现',customerComment:'',internalProblem:'内部发现：领口车缝不平'});
 expect(history.rounds.at(-1).inherited.development_pattern.roundNumber).toBe(1);
 await approveRemake();
 await arrangeTestRound(db,execution,root,sourceId,workerId);
 if((await versionTasks(3)).some(task=>task.taskKind==='development_sewing_transfer'))await act(3,'development_sewing_transfer');
 expect((await versionTasks(3)).find(task=>task.taskKind==='development_sewing')).toMatchObject({state:'ready'});
 await act(3,'development_sewing');
 const newTail=(await versionTasks(3)).find(task=>task.taskKind==='development_tail_check')!;
 expect(newTail.taskId).not.toBe(oldTail.taskId);expect(newTail).toMatchObject({state:'ready',slaHours:4});
 for(const kind of ['development_tail_check','development_confirmation','development_shipping'])await act(3,kind);
 const journeys=new DigitalJourneyQuery(db),currentJourney=await journeys.read(root,sourceId),historical=await journeys.read(root,sourceId,1);
 expect(currentJourney.selectedRound).toBe(3);expect(historical.selectedRound).toBe(1);
 const nodes=currentJourney.stages.flatMap(stage=>stage.nodes);
 expect(nodes.some(node=>node.round===1&&!node.current)).toBe(true);
 expect(nodes.find(node=>node.key==='development_pattern'&&node.current)).toMatchObject({state:'inherited',inheritedFrom:{round:1}});
 expect(nodes.filter(node=>node.key==='development_sewing'&&node.current)).toHaveLength(1);
 expect(await wages()).toBe(before);
 await expect(db.query("UPDATE digital_development_rounds SET customer_comment='覆盖' WHERE source_id=$1 AND round_number=2",[sourceId])).rejects.toThrow();
 // A new ordinary auxiliary with the same name as an arrived older trim must
 // receive a fresh check; the server also inserts 核配 into the revision route.
 const latest=await forms.read(root,sourceId),oldTrim=latest.document!.materials.find(row=>row.category==='辅料')!;
 const newTrim={...oldTrim,materialId:randomUUID(),auxiliaryKind:'普通辅料' as const};
 const next:DevelopmentRevision={...board,basedOnRound:3,document:{...latest.document!,materials:[...latest.document!.materials,newTrim]}};
 const nextDraft=await rounds.save(root,sourceId,{expectedDraftVersion:0,revision:next},randomUUID());
 await rounds.publish(root,sourceId,{expectedDraftVersion:nextDraft.draftVersion,basedOnRound:3},randomUUID());
 const nextState=await execution.read(root,sourceId);
 expect(nextState.tasks.find(task=>task.routeVersion===4&&task.taskKind==='development_materials')?.state).toBe('ready');
 expect(nextState.materialReadiness.find(row=>row.materialId===newTrim.materialId)).toMatchObject({available:false,verified:false,evidenceId:null});
 expect((await forms.read(root,sourceId)).materialEvents).toHaveLength(0);
}
