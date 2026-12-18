import {randomUUID} from 'node:crypto';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {DigitalAnalysisQuery} from '../../apps/api/src/production-platform/reporting-query.js';
import {DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {DigitalAnalysisFilterSchema} from '@dx-rework/contracts/digital-production-analysis';
import {unzipSync} from 'fflate';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
function originalSheet(book:ReturnType<typeof unzipSync>,name:string){
 const workbook=Buffer.from(book['xl/workbook.xml']!).toString(),sheet=workbook.match(new RegExp('<sheet\\s[^>]*name="'+name+'"[^>]*/>'))?.[0],relation=sheet?.match(/r:id="([^"]+)"/)?.[1],rels=Buffer.from(book['xl/_rels/workbook.xml.rels']!).toString(),target=rels.match(new RegExp('<Relationship\\s[^>]*Id="'+relation+'"[^>]*Target="([^"]+)"'))?.[1];
 expect(relation,'original named worksheet '+name).toBeTruthy();expect(target).toBeTruthy();return Buffer.from(book['xl/'+target]!).toString();
}

(url?describe.sequential:describe.skip)('M01 P11 original task assignment, handling and saved collaboration facts',()=>{
 let f:Awaited<ReturnType<typeof businessAnchorFixture>>,query:DigitalAnalysisQuery,tasks:DigitalProductionTaskService;
 beforeAll(async()=>{
  f=await businessAnchorFixture(url!);
  // This test exercises an existing legacy task policy. The new installation
  // has no production_sheet policy. Use the original 0220 row in this schema.
  await f.db.query(`INSERT INTO digital_production_deadline_policies(node_key,version,label,sla_seconds,warning_ratio)
    SELECT 'production_sheet',1,'制单编制',NULL,0.8 WHERE NOT EXISTS
      (SELECT 1 FROM digital_production_deadline_policies WHERE node_key='production_sheet')`);
  query=new DigitalAnalysisQuery(f.db);tasks=new DigitalProductionTaskService(f.db);
 });
 afterAll(async()=>{await f?.dispose();});
 async function make(primaryMerchandiserId=f.people.merchandiser!.actorId){
  const policy=(await tasks.policies(f.root)).find(policy=>policy.nodeKey==='production_sheet')!;await tasks.changePolicy(f.root,'production_sheet',{expectedVersion:policy.version,slaHours:24,warningRatio:policy.warningRatio,note:'TEST original one-day standard before new scene and task'},randomUUID());
  const scene=await f.scene('2027-11-01T09:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work),identity=new DigitalProductionIdentityService(f.db,true),order=await run(()=>identity.createOrder(f.root,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:'TEST-COLLAB-'+randomUUID(),orderDate:'2027-11-01',primaryMerchandiserId,lines:[{formalPoNo:'TEST-COLLAB-PO-'+randomUUID(),color:'TEST黑',customerDeliveryDate:'2028-01-31',sizes:[{size:'M',quantity:1}]}]}),randomUUID())),id=order.productionOrderId,lineId=order.lines[0]!.lineId;
  // Original internal fixed-task adapter creates the fixture; no SQL task,
  // assignee, event, completion, deadline or identity fabrication.
  const created=await run(async()=>{const client=await f.db.connect();try{await client.query('BEGIN');const value=await tasks.createWithClient(client,f.root,{resource:{kind:'order',id},kind:'production_sheet',routeId:id,routeVersion:1,occurrence:1,assigneeId:f.people.merchandiser!.actorId});await client.query('COMMIT');return value;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}});
  const other=f.people['worker-b']!,grantRoot={...f.root,authorizationCapability:'access:admin',authorizationCapabilities:['access:admin']};await f.access.assignRole(grantRoot,{userId:other.actorId,roleCode:'order_merchandiser',reason:'TEST original alternative task assignee'});
  const filters=DigitalAnalysisFilterSchema.parse({from:'2027-11-01',to:'2027-11-30',view:'production',lineId,collaboration:true});return {scene,run,id,lineId,taskId:created.taskId,other,filters};
 }
 it('keeps original A intervals, current B load and actual Root completion separate without creating personal fault',async()=>{
  const s=await make();await f.advance(s.scene,'2027-11-03T09:00:00+08:00');await s.run(()=>tasks.reassign(f.root,s.taskId,s.other.actorId,randomUUID()));
  const current=await s.run(()=>query.production(f.root,s.filters)),task=current.collaboration!.tasks.find(task=>task.taskId===s.taskId)!;expect(task.currentAssignee!.id).toBe(s.other.actorId);expect(task.currentLoad).toBe(true);expect(task.deadline).toBe('2027-11-02T01:00:00.000Z');expect(task.assigneeAtDeadline!.id).toBe(f.people.merchandiser!.actorId);expect(task.intervals.map(interval=>[interval.person?.id,interval.from,interval.to])).toEqual([[f.people.merchandiser!.actorId,'2027-11-01T01:00:00.000Z','2027-11-03T01:00:00.000Z'],[s.other.actorId,'2027-11-03T01:00:00.000Z',null]]);expect(task.unknown).toEqual([]);
  const loaded=current.collaboration!.summary.find(row=>row.person.id===s.other.actorId&&row.nodeKey==='production_sheet')!;expect(loaded).toMatchObject({currentTasks:1,currentOverdueTasks:1,currentDeadlineUnknownTasks:0,currentTaskIds:[s.taskId],currentOverdueTaskIds:[s.taskId]});expect(current.collaboration!.summary.filter(row=>row.person.id===f.people.merchandiser!.actorId&&row.nodeKey==='production_sheet').every(row=>row.currentTasks===0&&row.currentOverdueTasks===0)).toBe(true);expect(current.collaboration!.nodeSummary.find(row=>row.nodeKey==='production_sheet')).toMatchObject({currentTasks:1,currentOverdueTasks:1,currentTaskIds:[s.taskId]});
  const loadBook=unzipSync(await s.run(()=>query.export(f.root,{...s.filters,snapshotId:current.snapshotId})));expect(originalSheet(loadBook,'当前节点负荷')).toContain(s.taskId);expect(originalSheet(loadBook,'负荷与明确经办')).toContain(s.other.actorId);
  await f.advance(s.scene,'2027-11-04T09:00:00+08:00');await s.run(async()=>{const client=await f.db.connect();try{await client.query('BEGIN');await tasks.setConditionWithClient(client,f.root,s.taskId,'business_recorded',true,undefined,'TEST original internal business adapter fixture');await tasks.completeWithClient(client,f.root,s.taskId,{note:'TEST actual Root submits, assignee unchanged'},randomUUID());await client.query('COMMIT');}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}});
  const next=await s.run(()=>query.production(f.root,s.filters)),completed=next.collaboration!.tasks.find(task=>task.taskId===s.taskId)!;expect(completed.currentLoad).toBe(false);expect(next.collaboration!.summary.find(row=>row.person.id===s.other.actorId&&row.nodeKey==='production_sheet')).toMatchObject({currentTasks:0,currentOverdueTasks:0,currentTaskIds:[],currentOverdueTaskIds:[]});expect(completed.assigneeAtDeadline!.id).toBe(f.people.merchandiser!.actorId);expect(completed.currentAssignee!.id).toBe(s.other.actorId);expect(completed.handlers.find(handler=>handler.kind==='completed')!.person.id).toBe(f.root.actorId);expect(completed.intervals).toEqual(task.intervals);expect(next.collaboration!.personalResponsibility.available).toBe(false);expect(next.collaboration!.summary.every(row=>row.problemTaskRate===null)).toBe(true);
  const retained=await s.run(()=>query.production(f.root,{...s.filters,snapshotId:current.snapshotId}));expect(retained.collaboration).toEqual(current.collaboration);expect('collaborationSources' in retained).toBe(false);
  const workbook=unzipSync(await s.run(()=>query.export(f.root,{...s.filters,snapshotId:next.snapshotId})));expect(Buffer.from(workbook['xl/workbook.xml']!).toString()).toContain('原主办接续');expect(originalSheet(workbook,'原实际办理记录')).toContain(f.root.actorId);expect(Buffer.from(workbook['xl/workbook.xml']!).toString()).not.toMatch(/工资|扣款/);
 });
 it('applies effective known and unknown completion corrections while retaining the original submitting actor and saved result',async()=>{
  const s=await make();await f.advance(s.scene,'2027-11-04T09:00:00+08:00');
  await s.run(async()=>{const client=await f.db.connect();try{await client.query('BEGIN');await tasks.setConditionWithClient(client,f.root,s.taskId,'business_recorded',true,undefined,'TEST original completion adapter');await tasks.completeWithClient(client,f.root,s.taskId,{note:'TEST original Root submission'},randomUUID());await client.query('COMMIT');}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}});
  const original=await s.run(()=>query.production(f.root,s.filters)),handler=original.collaboration!.tasks.find(task=>task.taskId===s.taskId)!.handlers.find(event=>event.kind==='completed')!,owner=f.people.owner!;
  expect(handler).toMatchObject({person:{id:f.root.actorId},occurredAt:'2027-11-04T01:00:00.000Z',verified:true});
  await s.run(()=>tasks.correctTime(owner,s.taskId,{eventId:handler.eventId,occurredAt:'2027-11-03T01:00:00.000Z',reason:'TEST original manager corrects effective completion'},randomUUID()));
  const known=await s.run(()=>query.production(f.root,s.filters)),knownHandlers=known.collaboration!.tasks.find(task=>task.taskId===s.taskId)!.handlers;
  expect(knownHandlers).toEqual([{...handler,occurredAt:'2027-11-03T01:00:00.000Z',verified:true}]);
  let book=unzipSync(await s.run(()=>query.export(f.root,{...s.filters,snapshotId:known.snapshotId}))),sheet=originalSheet(book,'原实际办理记录');expect(sheet).toContain('2027-11-03T01:00:00.000Z');expect(sheet).not.toContain('2027-11-04T01:00:00.000Z');expect(sheet).toContain(f.root.actorId);expect(sheet).not.toContain(owner.actorId);
  await s.run(()=>tasks.correctTime(owner,s.taskId,{eventId:handler.eventId,occurredAt:null,reason:'TEST explicitly unknown effective completion'},randomUUID()));
  const unknown=await s.run(()=>query.production(f.root,s.filters));expect(unknown.collaboration!.tasks.find(task=>task.taskId===s.taskId)!.handlers).toEqual([{...handler,occurredAt:null,verified:false}]);
  book=unzipSync(await s.run(()=>query.export(f.root,{...s.filters,snapshotId:unknown.snapshotId})));sheet=originalSheet(book,'原实际办理记录');expect(sheet).toContain('缺业务发生');expect(sheet).toContain('未核');expect(sheet).not.toContain('2027-11-03T01:00:00.000Z');expect(sheet).not.toContain('2027-11-04T01:00:00.000Z');expect(sheet).toContain(handler.recordedAt);expect(sheet).toContain(f.root.actorId);
  const retained=await s.run(()=>query.production(f.root,{...s.filters,snapshotId:original.snapshotId}));expect(retained.collaboration).toEqual(original.collaboration);
 });
 it('limits personnel history to original management readers while retaining the ordinary authorized PO read',async()=>{
  const id=randomUUID(),grantRoot={...f.root,authorizationCapability:'access:admin',authorizationCapabilities:['access:admin']};await f.db.query('INSERT INTO app_users(id,display_name,enabled) VALUES($1,$2,true)',[id,'TEST dedicated personnel negative reader']);await f.db.query("INSERT INTO identity_mappings(id,user_id,provider,corp_id,provider_user_id,union_id,active,employed,last_verified_at) VALUES($1,$2,'dingtalk','anchor-test',$3,$4,true,true,CURRENT_TIMESTAMP)",[randomUUID(),id,'uat-personnel-'+id,'uat-union-personnel-'+id]);for(const roleCode of ['finance_read','order_merchandiser'])await f.access.assignRole(grantRoot,{userId:id,roleCode,reason:'TEST dedicated original PO reader without management personnel scope'});const s=await make(id),merchandiser={actorId:id,actorRoles:['finance_read','order_merchandiser'],requestId:randomUUID(),authorizationCapability:'report:view',authorizationCapabilities:['report:view']};
  const ordinary=await s.run(()=>query.production(merchandiser,{...s.filters,collaboration:false}));expect(ordinary.canReadCollaboration).toBe(false);expect(ordinary.collaboration).toBeUndefined();
  await expect(s.run(()=>query.production(merchandiser,s.filters))).rejects.toMatchObject({statusCode:403});
  const allowed=await s.run(()=>query.production(f.root,s.filters));expect(allowed.canReadCollaboration).toBe(true);expect(allowed.collaboration!.tasks.find(task=>task.taskId===s.taskId)).toMatchObject({deadlinePending:true,assigneeAtDeadline:null});expect(JSON.stringify(allowed.collaboration)).not.toMatch(/"(?:amount|wage|unitPrice|cost|phone|mobile)"/);expect('collaborationSources' in allowed).toBe(false);const filtered=await s.run(()=>query.production(f.root,{...s.filters,salesYear:2027}));expect(filtered.collaboration!.scopeUnknown.map(row=>row.orderId)).toEqual([s.id]);expect(filtered.collaboration!.tasks).toEqual([]);
 });
 it('deduplicates original issue episodes while preserving actual reporting and resolution actors',async()=>{
  const s=await make();await s.run(()=>tasks.feedback(f.root,s.taskId,'TEST first issue',true,randomUUID()));await s.run(()=>tasks.feedback(f.root,s.taskId,'TEST clear original issue',false,randomUUID()));await s.run(()=>tasks.feedback(f.root,s.taskId,'TEST next issue',true,randomUUID()));
  const result=await s.run(()=>query.production(f.root,s.filters)),task=result.collaboration!.tasks.find(task=>task.taskId===s.taskId)!;expect(task.problems).toHaveLength(2);expect(result.collaboration!.globalProblemCount).toBe(2);expect(task.problems.every(problem=>problem.involved.map(person=>person.id).includes(f.root.actorId))).toBe(true);expect(result.collaboration!.summary.find(row=>row.person.id===f.root.actorId&&row.nodeKey==='production_sheet')).toMatchObject({involvedProblems:2,involvedTasks:1,problemTaskRate:null});expect(task.problems.map(problem=>problem.state).sort()).toEqual(['current','resolved']);
 });
});
