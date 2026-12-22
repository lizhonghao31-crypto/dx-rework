import {DevelopmentTechnicalService} from '../../apps/api/src/production-platform/development-technical-service.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {trialEvent} from '../../apps/api/src/production-platform/production-trial-service.js';
import {developmentCraftContinuity} from '../../apps/api/src/production-platform/development-board-craft-continuity.js';
import {DevelopmentRoundService} from '../../apps/api/src/production-platform/development-round-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {PatternRoomOrderService} from '../../apps/api/src/pattern-room/order-service.js';
import {developmentSlaEvidence} from '../../apps/api/src/production-platform/development-sla-evidence.js';
import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {JourneyFilterSchema} from '@dx-rework/contracts/digital-production-journey';
import {JOURNEY_FACT_CALCULATION_VERSION} from '../../apps/api/src/production-platform/journey-fact-model.js';
import {JourneyFactRepository} from '../../apps/api/src/production-platform/journey-fact-repository.js';
import {arrangementInput} from '../helpers/development-arrangement-fixture.js';
import {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import {DevelopmentRouteService} from '../../apps/api/src/production-platform/development-route-service.js';
import {productionReadinessFixture} from '../helpers/production-readiness-fixture.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import {randomUUID} from 'node:crypto';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {createCraftSupplier,approveFixtureCraftPrice,bindFixtureCraftApprover,submitFixtureCraftPrice} from '../helpers/secondary-craft-approval-fixture.js';
import {inheritedCraftPriceOrigin} from '../../apps/api/src/production-platform/quotation-assembly.js';
import {acceptNativeCraftSample,exerciseDevelopmentSlaNative} from '../helpers/development-sla-native-fixture.js';
import {taskResult} from '../helpers/development-task-result-fixture.js';
import {publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {SpecialCraftLibraryService} from '../../apps/api/src/production-platform/special-craft-library.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {FixedTimelineAdoptionRepository} from '../../apps/api/src/production-platform/fixed-timeline-adoptions.js';
import {DigitalProductionNotificationService} from '../../apps/api/src/production-platform/notification-service.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {approvedSecondaryCraftRows} from '../../apps/api/src/production-platform/secondary-craft-quotation.js';
import {restoreOriginalCraftPrice} from '../../apps/api/src/production-platform/secondary-craft-rework-basis.js';
import type {AssembledQuotation} from '../../apps/api/src/production-platform/quotation-assembly.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import type {CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import type {DigitalTask} from '@dx-rework/contracts/digital-production-tasks';

/** Existing cost and deadline checks now reach the same real prerequisite
 * used by a newly published automatic order, not a synthetic receipt. */
function originalCraftPrerequisites(f:Awaited<ReturnType<typeof businessAnchorFixture>>,prices:Readonly<Record<string,string>>={}){
 const designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!,clerk=f.people['development-clerk']!;
 const execution=new DevelopmentExecutionService(f.db,true),quotes=new DigitalQuotationService(f.db,true);
 const accept=acceptNativeCraftSample(execution,designer,clerk);
 return async(step:{sourceId:string;kind:string;task:DigitalTask;submitOriginal:()=>Promise<unknown>})=>{
  const {sourceId,kind,task}=step;
  if(Object.keys(prices).length&&['development_printing','development_embroidery'].includes(kind)){
   const resource={kind:'source' as const,id:sourceId},view=await quotes.read(worker,resource);
   const matches=view.rows.filter(row=>prices[row.name]!==undefined&&(row.craftBasis?.stepId?row.craftBasis.stepId===task.stepRef:task.label.includes(row.name)));
   expect(matches).toHaveLength(1);
   const row=matches[0]!;
   await approveFixtureCraftPrice(quotes,worker,await bindFixtureCraftApprover(f),resource,row.rowId,prices[row.name]!);
  }
  return accept(step);
 };
}

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)('special crafts through original development commands',()=>{
 let f:Awaited<ReturnType<typeof businessAnchorFixture>>;
 beforeAll(async()=>{f=await businessAnchorFixture(url!);configureTimelineAdoption(f.db,'fixed_v2');});
 afterAll(async()=>{if(f){configureTimelineAdoption(f.db,'legacy');await f.dispose();}});
 async function verifyNativeCraftRoute(order:'board first'|'craft first'){
  const clerk=f.people['development-clerk']!;
  const authorized=async(actor:TrustedActorContext)=>({...actor,authorizationCapabilities:(await f.db.query<{capability:string}>(
   'SELECT DISTINCT c.capability FROM user_role_assignments a JOIN role_capabilities c USING(role_code) WHERE a.user_id=$1 AND a.revoked_at IS NULL',
   [actor.actorId])).rows.map(row=>row.capability)});
  const [designer,worker]=await Promise.all([authorized(f.people['sample-designer']!),authorized(f.people['pattern-room-worker']!)]);
  const craftDesigner=order==='craft first'?f.root:designer,craftClerk=order==='craft first'?f.root:clerk;
  const todos=new TodoProjectionService(new TodoService(f.db)),native=new PatternRoomOrderService(f.db,todos,{ordersEnabled:true});
  const execution=new DevelopmentExecutionService(f.db,true,native),quotes=new DigitalQuotationService(f.db,true),notices=new DigitalProductionNotificationService(f.db);
  const approver=await bindFixtureCraftApprover(f),standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
  const craft=await new SpecialCraftLibraryService(f.db).save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST 实样烫钻',enabled:true,development:standard,bulk:standard}},randomUUID());
  const receipts:string[]=[];
  const original=await exerciseDevelopmentSlaNative(f.db,todos,f.root,worker.actorId,undefined,[['特殊工艺',order==='board first'?'外洗':'免洗']],{
   fixedCraftSteps:[{craftKind:'embroidery',sequence:1},{craftKind:'special',sequence:2,specialCraft:craft}],automaticQuotation:true,quotationAuthor:designer,currentWorkbenchSheet:true,
   async submitRoute({sourceId,kind,task,submitOriginal}){
    const resource={kind:'source' as const,id:sourceId};
    if(kind==='development_printing'||kind==='development_embroidery'){
     const current=await quotes.read(worker,resource),row=current.rows.find(item=>kind==='development_embroidery'?item.name==='绣花':item.name==='TEST 实样烫钻')!;
     await expect(submitOriginal()).rejects.toMatchObject({statusCode:409});
     await approveFixtureCraftPrice(quotes,worker,approver,resource,row.rowId,kind==='development_embroidery'?'2':'3');
    }
    if(kind!=='development_craft_confirmation')return submitOriginal();
    const state=await execution.read(designer,sourceId),sample=state.craftHandling?.find(item=>item.reviewTaskId===task.taskId);
    if(!sample)throw Error('TEST 原样板确认任务没有准确工艺回样');
    expect(sample.canConfirm).toBe(true);expect(sample.canReturn).toBe(true);
    await expect(submitOriginal()).rejects.toMatchObject({statusCode:409});
    if(order==='craft first'&&!receipts.length){
     expect(f.root.actorRoles).not.toContain('sample_designer');expect(f.root.actorRoles).not.toContain('development_clerk');
     const sla=async()=>(await developmentSlaEvidence(f.db,sourceId,{now:businessNow().toISOString(),scenarioId:null,revision:0}))!;
     const originalWindow=(await sla()).facts.development_embroidery!;
     expect(originalWindow.businessCompleted).toBe(false);
     const again=await execution.startCraftRework(craftDesigner,sourceId,{stepId:sample.stepId,sampleFactId:sample.sampleFactId,
      reviewTaskId:task.taskId,expectedDocumentVersion:state.sheet.version,action:'return',problem:'TEST 原首道回样有问题，只重做本道',priceChoice:'keep'},randomUUID()) as {taskId:string};
     const photo=await taskResult(f.db,execution,worker,sourceId,again.taskId,'工艺回样照片');
     await execution.route(worker,sourceId,{taskId:again.taskId,result:'通过',note:'TEST 首道替换样制作完成',craftExecution:null,nextAssigneeId:null,
      sentDate:null,trackingNo:null,attachmentIds:[photo]},randomUUID());
     const review=await execution.read(designer,sourceId),replaced=review.craftHandling?.find(item=>item.workTaskId===again.taskId);
     if(!replaced?.reviewTaskId)throw Error('TEST 首道重做后没有产生实际回样');
     expect((await execution.read(f.root,sourceId)).craftHandling?.find(item=>item.sampleFactId===replaced.sampleFactId)).toMatchObject({canConfirm:true,canReturn:true});
     const forwarded=await execution.confirmCraftSample(craftDesigner,sourceId,{taskId:replaced.reviewTaskId,stepId:replaced.stepId,sampleFactId:replaced.sampleFactId,
      expectedDocumentVersion:review.sheet.version},randomUUID());
     const before=await execution.read(clerk,sourceId),handover=before.craftHandling?.find(item=>item.receiptTaskId===forwarded.receiptTaskId);
     if(!handover?.handoverFactId)throw Error('TEST 首道替换样未进入文员原实收');
     expect(before.tasks.filter(value=>value.taskKind==='development_craft_dispatch').map(value=>value.state)).toEqual(['completed']);
     expect(before.tasks.some(value=>value.taskKind==='development_sewing')).toBe(false);
     expect((await sla()).facts.development_embroidery?.businessCompleted).toBe(false);
     const receipt={taskId:forwarded.receiptTaskId,stepId:replaced.stepId,sampleFactId:replaced.sampleFactId,
      handoverFactId:handover.handoverFactId,note:'TEST 实际收到本道替换样，不代收下一道'},key=randomUUID();
     expect((await execution.read(f.root,sourceId)).craftHandling?.find(item=>item.sampleFactId===replaced.sampleFactId)).toMatchObject({canReceive:true});
     const posted=await execution.receiveCraftReworkSample(craftClerk,sourceId,receipt,key);
     expect(await execution.receiveCraftReworkSample(craftClerk,sourceId,receipt,key)).toEqual(posted);
     const after=await execution.read(f.root,sourceId);
     expect(after.tasks.find(value=>value.taskId===task.taskId)?.state).toBe('cancelled');
     expect(after.tasks.find(value=>value.taskId===forwarded.receiptTaskId)?.state).toBe('completed');
     const successors=after.tasks.filter(value=>value.taskKind==='development_craft_dispatch'&&value.state==='ready');
     expect(successors).toHaveLength(1);
     expect(successors[0]!.stepRef).not.toBe(sample.stepId);
     expect(after.tasks.some(value=>value.taskKind==='development_sewing')).toBe(false);
     const evidence=await sla(),receiptTask=after.tasks.find(value=>value.taskId===forwarded.receiptTaskId)!;
     expect(evidence.facts.development_embroidery).toMatchObject({businessCompleted:true,completedAt:receiptTask.completedAt,startedAt:originalWindow.startedAt});
     expect(evidence.facts.development_craft_return).toMatchObject({businessCompleted:true,completedAt:receiptTask.completedAt});
     expect(evidence.originalFacts.development_embroidery?.businessCompleted).toBe(false);
     expect(evidence.instances.find(value=>value.taskId===task.taskId)).toMatchObject({state:'cancelled',fact:{businessCompleted:false}});
     expect((await f.db.query(`SELECT kind,payload->>'sampleFactId' AS sample FROM digital_development_route_facts
      WHERE source_id=$1 AND kind='工艺文员实收'`,[sourceId])).rows).toEqual([{kind:'工艺文员实收',sample:replaced.sampleFactId}]);
     receipts.push(replaced.sampleFactId);
     return forwarded;
    }
    const reviewKey=randomUUID(),review={taskId:task.taskId,stepId:sample.stepId,sampleFactId:sample.sampleFactId,expectedDocumentVersion:state.sheet.version};
    const sent=await execution.confirmCraftSample(craftDesigner,sourceId,review,reviewKey);
    expect(await execution.confirmCraftSample(craftDesigner,sourceId,review,reviewKey)).toEqual(sent);
    const waiting=await execution.read(clerk,sourceId),handover=waiting.craftHandling?.find(item=>item.sampleFactId===sample.sampleFactId);
    if(!handover)throw Error('TEST 文员未读回本次确认产生的转交');
    expect(handover).toMatchObject({state:'handover',canReceive:true,reviewTaskId:task.taskId});
    expect(waiting.tasks.filter(item=>item.taskKind==='development_craft_dispatch')).toHaveLength(receipts.length+1);
    expect(waiting.tasks.some(item=>item.taskKind==='development_sewing')).toBe(false);
    const receipt={taskId:handover.receiptTaskId!,handoverFactId:handover.handoverFactId!,stepId:handover.stepId,sampleFactId:handover.sampleFactId,note:'TEST 本道实物已收'};
    await expect(execution.receiveCraftReworkSample(designer,sourceId,receipt,randomUUID())).rejects.toMatchObject({statusCode:403});
    const receiptKey=randomUUID(),posted=await execution.receiveCraftReworkSample(craftClerk,sourceId,receipt,receiptKey);
    expect(await execution.receiveCraftReworkSample(craftClerk,sourceId,receipt,receiptKey)).toEqual(posted);
    receipts.push(handover.sampleFactId);
    return sent;
   },
  });
  const sourceId=original[0]!.sourceId,resource={kind:'source' as const,id:sourceId};
  expect(new Set(receipts).size).toBe(2);
  if(order==='board first'){
   const tasks=(await execution.read(f.root,sourceId)).tasks,washing=tasks.find(task=>task.taskKind==='development_washing')!,tail=tasks.find(task=>task.taskKind==='development_tail_check')!;
   const clock=(await f.db.query<{entered_at:Date|null}>(`SELECT entered_at FROM digital_production_deadline_revisions
    WHERE task_id=$1 ORDER BY revision_id DESC LIMIT 1`,[tail.taskId])).rows[0];
   expect(washing.completedAt).toBeTruthy();
   expect(clock?.entered_at?.toISOString()).toBe(washing.completedAt);
  }
  const old=await execution.read(designer,sourceId),samples=old.craftHandling??[];
  expect(samples).toHaveLength(2);
  const stones=samples.find(item=>item.label==='TEST 实样烫钻')!;
  expect(stones).toMatchObject({state:'received',canStart:true,canReturn:false});
  const originalQuote=await quotes.read(worker,resource),ink=originalQuote.rows.find(item=>item.name==='绣花')!;
  const originalInk=await quotes.readSecondaryCraft(worker,resource,ink.rowId);
  const board=async()=>{
   const text='TEST 客户只改此次板房纸样与尺寸';
   const comment=await execution.technicalEvidenceService().recordComment(designer,sourceId,{roundNumber:1,scopeRef:'整款',
    expectedVersion:0,isFinal:false,decision:'changes_required',text,evidenceRefs:[],
    evidenceNote:'TEST 独立板房复版',occurredAt:null},randomUUID());
   const price=(await f.db.query('SELECT price_id,version FROM pattern_room_prices WHERE kind=\'category\' AND enabled ORDER BY price_id LIMIT 1')).rows[0]!;
   const before=await f.db.query(`SELECT rework_id,task_id FROM digital_development_craft_reworks WHERE source_id=$1 ORDER BY rework_id`,[sourceId]);
   const rounds=new DevelopmentRoundService(f.db,true,native);
   const current=await execution.read(designer,sourceId),result=await rounds.publish(designer,sourceId,{expectedDraftVersion:0,
    basedOnRound:1,publishCurrent:true,expectedBasisVersion:current.sheet.version,patternOrder:{categoryId:price.price_id,priceVersion:price.version},
    revision:{basedOnRound:1,origin:'客户新增要求',customerComment:text,internalProblem:'',explanation:'TEST 独立重做全部板房三步',
     categories:['尺寸'],affectedNodes:['纸样'],outputKind:'整件样板',document:current.sheet.document!,
     customerCommentRef:{sourceId,roundNumber:1,scopeRef:'整款',commentId:comment.commentId,version:comment.version}}},randomUUID());
   expect(result).toMatchObject({status:'published',roundNumber:1});
   expect(result.sourceId).not.toBe(sourceId);
   expect((await f.db.query('SELECT parent_source_id,affected_nodes,board_only FROM digital_development_revision_sources WHERE source_id=$1',[result.sourceId])).rows)
    .toEqual([{parent_source_id:sourceId,affected_nodes:['纸样','裁板','车板'],board_only:true}]);
   const boardId=result.sourceId,read=()=>execution.read(f.root,boardId),state=await read(),materials=state.sheet.document!.materials;
   const checks=materials.map(item=>({materialId:item.materialId,physical:true,quantity:true,color:true,specification:true}));
   const verification=(await execution.read(clerk,boardId)).materialVerification!,intake=state.tasks.find(task=>task.taskKind==='development_materials')!;
   await execution.saveMaterials(clerk,boardId,{taskId:intake.taskId,expectedDocumentVersion:verification.documentVersion,expectedVersion:verification.version,
    note:'TEST 板房本轮实物核配',result:'通过',entries:checks.map(item=>({...item,usage:'use',note:'',confirmedWith:''}))},randomUUID());
   await execution.check(clerk,boardId,{taskId:intake.taskId,expectedVerificationVersion:verification.version+1,result:'通过',note:'TEST 板房材料齐备',items:checks},randomUUID());
   await execution.arrange(clerk,boardId,await arrangementInput(f.db,execution,clerk,boardId,worker.actorId),randomUUID());
   const pattern=(await read()).tasks.find(task=>task.taskKind==='development_pattern')!;
   const artifact=await publishedTechnicalFixture(f.db,f.root,boardId,state.sheet.document!,state.sheet.version,worker.actorId);
   await execution.complete(f.root,boardId,{taskId:pattern.taskId,note:'TEST 新轮纸样',attachmentIds:[],
    artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:'整款'}},randomUUID());
   const cutting=(await read()).tasks.find(task=>task.taskKind==='development_cutting')!;
   await execution.complete(f.root,boardId,{taskId:cutting.taskId,note:'TEST 新轮裁板',attachmentIds:[]},randomUUID());
   const sewing=(await read()).tasks.find(task=>task.taskKind==='development_sewing')!;
   const sewingPhoto=await taskResult(f.db,execution,worker,boardId,sewing.taskId,'车板成果');
   const started=vi.spyOn(DevelopmentRouteService.prototype,'startRound');
   try{
    await execution.route(worker,boardId,{taskId:sewing.taskId,result:'通过',note:'TEST 新轮车板完成',craftExecution:null,nextAssigneeId:null,
     sentDate:null,trackingNo:null,attachmentIds:[sewingPhoto]},randomUUID());
    expect(started.mock.calls.map(([, ,source,kind])=>[source,kind])).toEqual([[boardId,'development_tail_check']]);
   }finally{started.mockRestore();}
   const tasks=(await read()).tasks;
   expect(tasks.filter(task=>[pattern.taskId,cutting.taskId,sewing.taskId].includes(task.taskId)).map(task=>task.state)).toEqual(['completed','completed','completed']);
   expect(tasks.filter(task=>/^development_(craft|printing|embroidery)/.test(task.taskKind))).toHaveLength(0);
   if(order==='board first'){
    expect(tasks.filter(task=>task.taskKind.includes('wash'))).toHaveLength(0);
    const tail=tasks.find(task=>task.taskKind==='development_tail_check')!;
    const actualSewing=tasks.find(task=>task.taskId===sewing.taskId)!;
    const tailDeadline=(await f.db.query<{entered_at:Date|null;due_at:Date|null}>(`SELECT entered_at,due_at FROM digital_production_deadline_revisions
     WHERE task_id=$1 ORDER BY revision_id DESC LIMIT 1`,[tail.taskId])).rows[0];
    expect(tail.state).toBe('ready');expect(actualSewing.completedAt).toBeTruthy();
    expect(tailDeadline?.entered_at?.toISOString()).toBe(actualSewing.completedAt);
    expect(tailDeadline?.due_at?.getTime()).toBeGreaterThan(new Date(actualSewing.completedAt!).getTime());
    expect((await read()).boardRevisionTail).toBe(true);
    const tailPhoto=await taskResult(f.db,execution,f.root,boardId,tail.taskId,'尾查照片');
    await execution.route(f.root,boardId,{taskId:tail.taskId,result:'通过',note:'TEST 无洗水的新板房尾查',craftExecution:null,nextAssigneeId:null,
     sentDate:null,trackingNo:null,attachmentIds:[tailPhoto],measurements:[{name:'胸围',values:['50']}]},randomUUID());
    const phases=(await f.db.query(`SELECT kind,payload->'inspection'->>'phase' AS phase FROM digital_development_route_facts
     WHERE source_id=$1 AND kind IN ('洗水送出','洗水完成','尾查通过')`,[boardId])).rows;
    expect(phases).toEqual([{kind:'尾查通过',phase:'尾查'}]);
   }
   expect((await f.db.query(`SELECT rework_id,task_id FROM digital_development_craft_reworks WHERE source_id=ANY($1) ORDER BY rework_id`,[[sourceId,boardId]])).rows).toEqual(before.rows);
   expect((await quotes.readSecondaryCraft(worker,resource,ink.rowId)).draft).toEqual(originalInk.draft);
  };
  if(order==='board first')await board();
  const requestKey=randomUUID(),rework={stepId:stones.stepId,sampleFactId:stones.sampleFactId,expectedDocumentVersion:old.sheet.version,
   action:'start' as const,problem:'TEST 仅本道加钻需要报价',priceChoice:'requote' as const};
  const saved=await execution.startCraftRework(designer,sourceId,rework,requestKey) as {taskId:string;reworkId:string};
  expect(await execution.startCraftRework(designer,sourceId,rework,requestKey)).toEqual(saved);
  const updated=await execution.read(f.root,sourceId),work=updated.tasks.find(item=>item.taskId===saved.taskId)!;
  expect(work).toMatchObject({state:'ready',stepRef:stones.stepId});
  expect(updated.sheet.roundNumber).toBe(old.sheet.roundNumber);
  expect(updated.tasks.filter(item=>item.taskKind==='development_sewing').map(task=>task.taskId)).toEqual(old.tasks.filter(item=>item.taskKind==='development_sewing').map(task=>task.taskId));
  expect((await notices.todos(worker)).filter(item=>item.todoId===saved.reworkId)).toHaveLength(1);
  if(order==='craft first'){
   await board();
   expect((await execution.read(worker,sourceId)).tasks.find(item=>item.taskId===saved.taskId)).toMatchObject({state:'ready',canExecute:true});
   expect((await notices.todos(worker)).filter(item=>item.todoId===saved.reworkId)).toHaveLength(1);
  }
  const candidate=(await quotes.read(worker,resource)).rows.find(item=>item.name==='TEST 实样烫钻')!;
  expect(await quotes.readSecondaryCraft(worker,resource,candidate.rowId)).toMatchObject({state:'pending',canEdit:true});
  const photo=await taskResult(f.db,execution,worker,sourceId,work.taskId,'工艺回样照片');
  const finish={taskId:work.taskId,result:'通过' as const,note:'TEST 本道实样已做完',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]};
  await expect(execution.route(worker,sourceId,finish,randomUUID())).rejects.toMatchObject({statusCode:409});
  await approveFixtureCraftPrice(quotes,worker,approver,resource,candidate.rowId,'4');
  expect((await notices.todos(worker)).filter(item=>item.todoId===saved.reworkId)).toHaveLength(0);
  expect(await execution.route(worker,sourceId,finish,randomUUID())).toMatchObject({taskId:work.taskId,receiverName:expect.any(String)});
  const open=await execution.read(designer,sourceId),sample=open.craftHandling?.find(item=>item.workTaskId===work.taskId);
  if(!sample)throw Error('TEST 独立重做回样未回到设计师原工作区');
  expect(sample).toMatchObject({stepId:stones.stepId,state:'review',photoIds:[photo],canConfirm:true});
  expect((await notices.todos(designer)).find(item=>item.todoId===sample.reviewTaskId)?.route).toMatchObject({routeName:'digital_development',entityId:sourceId,craftReviewStepId:stones.stepId});
  const sent=await execution.confirmCraftSample(designer,sourceId,{taskId:sample.reviewTaskId!,stepId:sample.stepId,
   sampleFactId:sample.sampleFactId,expectedDocumentVersion:open.sheet.version},randomUUID());
  const handover=(await execution.read(clerk,sourceId)).craftHandling?.find(item=>item.receiptTaskId===sent.receiptTaskId);
  if(!handover)throw Error('TEST 独立重做的文员实收未产生');
  await execution.receiveCraftReworkSample(clerk,sourceId,{taskId:sent.receiptTaskId,stepId:sample.stepId,sampleFactId:sample.sampleFactId,
   handoverFactId:handover.handoverFactId!,note:'TEST 重做后的烫钻已实际接收'},randomUUID());
  const received=await execution.read(designer,sourceId);
  expect(received.craftHandling?.find(item=>item.sampleFactId===sample.sampleFactId)?.state).toBe('received');
  if(order==='board first'){
   const retry=await execution.startCraftRework(designer,sourceId,{stepId:sample.stepId,sampleFactId:sample.sampleFactId,
    expectedDocumentVersion:received.sheet.version,action:'start',problem:'TEST 本道可恢复原批准，不造新审批',priceChoice:'requote'},randomUUID()) as {taskId:string;reworkId:string;version:number};
   const proposed=await submitFixtureCraftPrice(quotes,worker,resource,candidate.rowId,'5');
   await expect(execution.keepCraftPrice(designer,sourceId,retry.reworkId,retry.version,randomUUID())).rejects.toMatchObject({statusCode:409});
   await quotes.writeSecondaryCraft(approver,resource,candidate.rowId,'decision',{decision:'returned',expectedVersion:proposed,reason:'TEST 建议保留原批准'},randomUUID());
   const oldApproval=await quotes.readSecondaryCraft(worker,resource,candidate.rowId);
   expect(oldApproval).toMatchObject({state:'returned',draft:{unitPrice:'5'}});
   const keepKey=randomUUID(),kept=await execution.keepCraftPrice(f.root,sourceId,retry.reworkId,retry.version,keepKey);
   expect(await execution.keepCraftPrice(f.root,sourceId,retry.reworkId,retry.version,keepKey)).toEqual(kept);
   expect((await f.db.query('SELECT price_restored_by FROM digital_development_craft_reworks WHERE rework_id=$1',[retry.reworkId])).rows)
    .toEqual([{price_restored_by:f.root.actorId}]);
   expect(await quotes.readSecondaryCraft(worker,resource,candidate.rowId)).toMatchObject({state:'approved',keptOriginalPrice:true,draft:{unitPrice:'4'},version:proposed});
   expect(await quotes.readSecondaryCraft(worker,resource,candidate.rowId,{version:proposed})).toMatchObject({historical:true,state:'returned',draft:{unitPrice:'5'}});
   const retryPhoto=await taskResult(f.db,execution,worker,sourceId,retry.taskId,'工艺回样照片');
   await execution.route(worker,sourceId,{...finish,taskId:retry.taskId,attachmentIds:[retryPhoto]},randomUUID());
   const reviewing=await execution.read(designer,sourceId),newSample=reviewing.craftHandling?.find(item=>item.workTaskId===retry.taskId);
   if(!newSample?.reviewTaskId)throw Error('TEST 恢复原价后的工艺回样未找到');
   const pending=await execution.confirmCraftSample(designer,sourceId,{taskId:newSample.reviewTaskId,stepId:newSample.stepId,
    sampleFactId:newSample.sampleFactId,expectedDocumentVersion:reviewing.sheet.version},randomUUID());
   const current=await execution.read(designer,sourceId),outgoing=current.craftHandling?.find(item=>item.receiptTaskId===pending.receiptTaskId);
   if(!outgoing?.handoverFactId||!outgoing.reviewTaskId)throw Error('TEST 未找到实收前可退回的同笔样板');
   expect(outgoing.canReturn).toBe(true);
   const outcomes=await Promise.allSettled([
    execution.startCraftRework(designer,sourceId,{stepId:outgoing.stepId,sampleFactId:outgoing.sampleFactId,reviewTaskId:outgoing.reviewTaskId,
     expectedDocumentVersion:current.sheet.version,expectedHandoverFactId:outgoing.handoverFactId,action:'return',problem:'TEST 实收前原问题需再做',priceChoice:'keep'},randomUUID()),
    execution.receiveCraftReworkSample(clerk,sourceId,{taskId:pending.receiptTaskId,stepId:outgoing.stepId,sampleFactId:outgoing.sampleFactId,
     handoverFactId:outgoing.handoverFactId,note:'TEST 实物已经由文员接到'},randomUUID()),
   ]);
   expect(outcomes.filter(result=>result.status==='fulfilled')).toHaveLength(1);
   const terminal=(await f.db.query(`SELECT kind FROM digital_development_route_facts WHERE source_id=$1 AND payload->>'handoverFactId'=$2
    AND kind IN ('工艺文员实收','工艺接收前退回')`,[sourceId,outgoing.handoverFactId])).rows;
   expect(terminal).toEqual([{kind:outcomes[0]!.status==='fulfilled'?'工艺接收前退回':'工艺文员实收'}]);
  }
 }
 it('keeps separate signed craft samples, receipts and independent requotes on the original native route (board first)',async()=>{
  await verifyNativeCraftRoute('board first');
 },90000);
 it('keeps separate signed craft samples, receipts and independent requotes on the original native route (craft first)',async()=>{
  await verifyNativeCraftRoute('craft first');
 },90000);
 it('assigns and completes multiple distinct special tasks through dispatch, work and return confirmation',async()=>{
  const craftSupplierId=await createCraftSupplier(f);
  const library=new SpecialCraftLibraryService(f.db),steps:CraftStepChoice[]=[];
  for(const [index,name]of ['TEST 激光','TEST 烫钻'].entries()){
   const saved=await library.save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:{minutes:60*(index+1),calendar:'continuous',reminder:{enabled:true,percent:70}},bulk:{minutes:240*(index+1),calendar:'continuous',reminder:{enabled:false,percent:80}}}},randomUUID());
   steps.push({craftKind:'special',sequence:index+1,specialCraft:saved});
  }
  const created=await exerciseDevelopmentSlaNative(f.db,new TodoProjectionService(new TodoService(f.db)),f.root,f.people['pattern-room-worker']!.actorId,undefined,[['特殊工艺','免洗']],{fixedCraftSteps:steps,automaticQuotation:true,quotationAuthor:f.people['sample-designer']!,publishedConsumption:'1.5',
   submitRoute:originalCraftPrerequisites(f,{'TEST 激光':'3','TEST 烫钻':'4'}),onRouteComplete:async(sourceId,kind)=>{
   if(kind!=='development_craft_dispatch')return;
   const pending=(await f.db.query("SELECT t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_printing' AND t.state='ready'",[sourceId])).rows[0];
   const todos=await new DigitalProductionNotificationService(f.db).todos(f.people['pattern-room-worker']!);
   const own=todos.find(todo=>todo.todoId===pending.task_id);expect(own).toBeDefined();
   expect(own!.taskTitle).toMatch(/TEST 激光|TEST 烫钻/);
  }});
  const saved=(await new FixedTimelineAdoptionRepository(f.db).existing({kind:'source',id:created[0]!.sourceId},1))!;
  expect(saved.input.craftSteps?.map(step=>step.specialCraft?.definition.name)).toEqual(['TEST 激光','TEST 烫钻']);
  // Both native rich detail and the compact list must retain the captured
  // task/step windows; comparing to native rows detects a shared last-kind R/D.
  const journey=new DigitalJourneyQuery(f.db),sid=created[0]!.sourceId;
  const nativeRows=(await f.db.query(`SELECT t.task_id,a.task_kind,t.entered_at,r.due_at,p.step_id,p.phase
    FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
    JOIN digital_timeline_task_positions p USING(task_id)
    LEFT JOIN LATERAL(SELECT due_at FROM digital_production_deadline_revisions WHERE task_id=t.task_id ORDER BY revision_id DESC LIMIT 1)r ON true
    WHERE a.source_id=$1 AND p.phase IN ('dispatch','work','confirmation') ORDER BY p.route_position`,[sid])).rows;
  const detail=await journey.read(f.root,sid),listed=(await journey.list(f.root,JourneyFilterSchema.parse({scope:'development',search:detail.designStyleNo}),true)).items.find(item=>item.sourceId===sid)!;
  for(const item of [detail,listed]){
   const nodes=item.stages.flatMap(stage=>stage.nodes).filter(node=>nativeRows.some(row=>row.task_id===node.instanceId));
   expect(nodes.map(node=>node.instanceId)).toEqual(nativeRows.map(row=>row.task_id));
   for(const row of nativeRows){const node=nodes.find(node=>node.instanceId===row.task_id)!;expect(node.timing?.actualStart).toBe(row.entered_at.toISOString());expect(node.timing?.target.at).toBe(row.due_at.toISOString());expect(node.label).toContain(row.step_id===nativeRows[0]!.step_id?'TEST 激光':'TEST 烫钻');}
  }
  // The original fact builder must carry each instance and invalidate the old
  // calculation version; projection storage must never erase step identity.
  const client=await f.db.connect();try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');const model=await journey.buildFactsWithClient(client,{kind:'source',id:sid},businessNow().toISOString());expect(model.sla.instances?.filter(instance=>instance.stepRef!==null).map(instance=>instance.taskId).sort()).toEqual(nativeRows.map(row=>row.task_id).sort());
   for(const instance of model.sla.instances??[])expect(model.tasks.some(task=>task.id===instance.taskId&&task.sourceId===instance.sourceId&&task.routeVersion===instance.round&&task.routeInstanceId===instance.routeRef)).toBe(true);
   await client.query('ROLLBACK');}finally{client.release();}
  await new JourneyFactRepository(f.db).buildOne({kind:'source',id:sid});
  expect((await f.db.query('SELECT calculation_version FROM digital_journey_fact_models WHERE resource_kind=$1 AND resource_id=$2',['source',sid])).rows[0]?.calculation_version).toBe(JOURNEY_FACT_CALCULATION_VERSION);
  const quotes=new DigitalQuotationService(f.db,true),resource={kind:'source' as const,id:created[0]!.sourceId},worker=f.people['pattern-room-worker']!;
  const approver=await bindFixtureCraftApprover(f);
  let quote=await quotes.read(worker,resource);
  const own=quote.rows.filter(row=>row.name==='TEST 激光'||row.name==='TEST 烫钻');
  expect(own).toHaveLength(2);expect(own.map(row=>row.craftBasis)).toEqual(steps.map(step=>({stage:'development',libraryId:step.specialCraft!.id,libraryVersion:1,stepId:expect.any(String)})));expect(own.every(row=>!row.canEditPrice&&row.secondaryCraftEntry&&row.assignment.priceAssigneeId===worker.actorId)).toBe(true);
  for(const [index,row]of own.entries()){
   if(index===0)await approveFixtureCraftPrice(quotes,worker,approver,resource,row.rowId,'3');
   else{
    const basis=await quotes.readSecondaryCraft(worker,resource,row.rowId);
    const submitted=await quotes.writeSecondaryCraft(worker,resource,row.rowId,'submit',{expectedVersion:basis.version,
     mode:'outsourced',supplierId:craftSupplierId,unit:'件',unitPrice:'4',applicableQuantity:null,note:'TEST outsourced stones',attachmentIds:basis.target.attachmentIds},randomUUID());
    await quotes.writeSecondaryCraft(approver,resource,row.rowId,'decision',{decision:'approved',expectedVersion:submitted.receipt.appliedVersion},randomUUID());
   }
   quote=await quotes.read(worker,resource);
  }
  expect(quote.rows.filter(row=>own.some(own=>own.rowId===row.rowId)).map(row=>row.unitPrice)).toEqual(['3','4']);
  expect(quote.rows.some(row=>row.name==='IE加工单价')).toBe(false);
  const ie=(await quotes.read(f.root,resource)).rows.find(row=>row.name==='IE加工单价')!;
  await expect(quotes.fillRow(worker,resource,ie.rowId,{expectedVersion:quote.version,unitPrice:'99'},randomUUID())).rejects.toMatchObject({statusCode:403});

  // Confirmed quote provenance follows the original conversion, without folding
  // special-craft fees into the separate garment-factory contract price.
  let full=await quotes.read(f.root,resource);
  full=await quotes.save(f.root,resource,{expectedVersion:full.version,document:full.document!,assignments:full.assignments.map(a=>a.rowId===ie.rowId?{...a,priceAssigneeId:f.people.ie!.actorId}:a)},randomUUID());
  const ieOnly=await quotes.fillRow(f.people.ie!,resource,ie.rowId,{expectedVersion:full.version,unitPrice:'10'},randomUUID());
  expect(ieOnly.rows.map(row=>row.rowId)).toEqual([ie.rowId]);
  full=await quotes.read(f.root,resource);
  expect(full.rows.find(row=>row.section==='主料')).toMatchObject({consumption:'1.5',unitPrice:'20',consumptionSource:{kind:'technical_artifact'}});
  expect(full.complete).toBe(true);
  const confirmedVersion=full.version;
  await quotes.confirm(f.people['sample-designer']!,resource,{expectedVersion:confirmedVersion,customerCode:'PD',customerConfirmedTotal:'50',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST customer confirmed 50; cost 47',workbenchPricing:{field:'customerUnitPrice',value:'50'},confirmedAt:businessNow().toISOString()},randomUUID());
  const identity=new DigitalProductionIdentityService(f.db,true),source=(await f.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[resource.id])).rows[0];
  const order=await identity.createOrder(f.root,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:source.design_style_no,orderDate:'2026-11-13',primaryMerchandiserId:f.people.merchandiser!.actorId,lines:[{color:'黑',customerDeliveryDate:'2027-03-01',sizes:[{size:'M',quantity:100}]}]}),randomUUID(),resource.id);
  const budget=await new DigitalBudgetService(f.db,true).read(f.root,order.productionOrderId);
  expect(budget.comparison).toMatchObject({quoteVersion:confirmedVersion,budgetComparableTotal:'47',confirmedQuoteTotal:'50'});
  expect(budget.document!.outsourcingUnitPrice).toBe('10'); // Original confirmed IE price only, not the special-craft fees.
  expect(budget.document!.rows.filter(row=>own.some(value=>value.rowId===row.rowId)).map(row=>row.unitPrice)).toEqual(['3','4']);
  const first=steps[0]!.specialCraft!;
  await library.save(f.root,{id:first.id,expectedVersion:first.version,definition:{...first.definition,name:'TEST renamed',enabled:false}},randomUUID());
  const history=await quotes.read(f.root,resource,undefined,confirmedVersion);
  expect(history.rows.filter(row=>row.craftBasis).map(row=>[row.name,row.unitPrice,row.craftBasis!.libraryVersion])).toEqual([['TEST 激光','3',1],['TEST 烫钻','4',1]]);
  expect((await new DigitalBudgetService(f.db,true).read(f.root,order.productionOrderId)).document).toEqual(budget.document);
  const frozenJourney=await journey.read(f.root,order.productionOrderId);expect(frozenJourney.stages.flatMap(stage=>stage.nodes).find(node=>node.instanceId===nativeRows[0]!.task_id)?.label).toContain('TEST 激光');expect(JSON.stringify(frozenJourney.stages)).not.toContain('TEST renamed');

  const designer=f.people['sample-designer']!,design=new DigitalDevelopmentService(f.db,true),originalDocument=await design.read(designer,sid);
  const corrected=await design.correctDesignerDocument(designer,sid,{roundNumber:1,expectedDocumentVersion:originalDocument.version,
   reason:'TEST cosmetic workbench correction, original craft is unchanged',styleName:'TEST corrected style label',referenceNote:'TEST original 3 and 4 kept'},randomUUID());
  expect(corrected.version).toBeGreaterThan(originalDocument.version);
  expect((await f.db.query("SELECT assembly->>'sourceVersion' AS version FROM digital_quotation_documents WHERE source_id=$1",[sid])).rows[0]?.version).toBe(String(corrected.version));
  const instructions=new ProductionInstructionService(f.db,true),seed=await instructions.read(f.root,order.productionOrderId);
  expect(seed.document.craftSteps?.[0]?.specialCraft).toEqual(first);
  const bulkOnly=await library.save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST 仅大货压花',enabled:true,development:{minutes:30,calendar:'continuous',reminder:{enabled:false,percent:70}},bulk:{minutes:90,calendar:'continuous',reminder:{enabled:true,percent:70}}}},randomUUID());
  const instruction=await instructions.save(f.root,order.productionOrderId,{expectedVersion:0,orderVersion:seed.currentOrderVersion,sourceRound:1,document:{...seed.document,secondaryCraft:'特殊工艺',craftSteps:[...steps,{craftKind:'special',sequence:3,specialCraft:bulkOnly}],styleName:'TEST frozen source',category:'上衣',preshrink:'不需预缩',date:'2026-11-13'}},randomUUID());
  const readyBasis=await productionReadinessFixture(f.db,f.root,order.productionOrderId,worker.actorId,f.people.warehouse!);
  const published=await instructions.publish(f.root,order.productionOrderId,{expectedVersion:instruction.version,orderVersion:instruction.currentOrderVersion,expectedReadinessRevision:readyBasis.revision},randomUUID());
  expect(published.publishedVersion).toBe(instruction.version);
  expect(published.document.craftSteps?.[0]?.specialCraft).toEqual(first);
  const merch=f.people.merchandiser!;
  const original=await instructions.read(merch,order.productionOrderId);
  const annotation=await instructions.save(merch,order.productionOrderId,{expectedVersion:original.version,
   orderVersion:original.currentOrderVersion,sourceRound:original.sourceRound!,document:{...original.document,remarks:'TEST 仅增加出货说明'}},randomUUID());
  expect(annotation.sourceComparison).toBeUndefined();
  expect(annotation.document.craftSteps).toEqual(published.document.craftSteps);
  await expect(instructions.save(merch,order.productionOrderId,{expectedVersion:annotation.version,orderVersion:annotation.currentOrderVersion,
   sourceRound:1,document:{...annotation.document,craftSteps:steps}},randomUUID())).rejects.toMatchObject({code:'INSTRUCTION_CONFLICT'});


  // The two exact adopted craft steps keep the development decisions. A
  // genuinely new step is still separately assigned and quoted on bulk.
  const bulkResource={kind:'order' as const,id:order.productionOrderId};
  let bulkQuote=await quotes.read(f.root,bulkResource);
  const bulkRows=bulkQuote.rows.filter(row=>row.craftBasis?.stage==='bulk');
  expect(bulkRows).toHaveLength(3);
  expect(bulkRows.map(row=>[row.name,row.unitPrice,row.assignment.priceAssigneeId])).toEqual([['TEST 激光','3',null],['TEST 烫钻','4',null],['TEST 仅大货压花','',null]]);
  const inheritedDecisions=await f.db.query(`SELECT bulk.value->>'secondaryCraftDecisionId' AS adopted,prior.value->'priceSource'->>'secondaryCraftDecisionId' AS original
   FROM digital_quotation_documents q, LATERAL jsonb_each(q.price_sources) bulk, LATERAL jsonb_each(q.assembly->'priorCraftRows') prior
   WHERE q.source_id=$1 AND bulk.value#>>'{craftPriceOrigin,rowId}'=prior.key`,[sid]);
  expect(inheritedDecisions.rows).toHaveLength(2);expect(inheritedDecisions.rows.every(row=>row.adopted===row.original&&row.adopted)).toBe(true);
  const selectedBases=(await f.db.query(`SELECT price.value->'craftPriceOrigin' AS origin FROM digital_quotation_documents q,
   LATERAL jsonb_each(q.price_sources) price WHERE q.source_id=$1 AND price.value ? 'craftPriceOrigin'`,[sid])).rows;
  expect(selectedBases.map(row=>row.origin)).toEqual(expect.arrayContaining([expect.objectContaining({kind:'instruction',sourceVersion:originalDocument.version,designVersion:corrected.version})]));
  const inherited=bulkRows.find(row=>row.name==='TEST 激光')!;
  const outsourced=bulkRows.find(row=>row.name==='TEST 烫钻')!;
  const currentBulk=(await f.db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE production_order_id=$1',[order.productionOrderId])).rows[0]!;
  expect(inheritedCraftPriceOrigin(currentBulk,inherited.rowId)).toMatchObject({kind:'instruction',scopeId:sid,sourceVersion:originalDocument.version});
  expect(inheritedCraftPriceOrigin(currentBulk,bulkRows.find(row=>row.name==='TEST 仅大货压花')!.rowId)).toBeUndefined();
  expect(await quotes.readSecondaryCraft(designer,bulkResource,inherited.rowId)).toMatchObject({
   target:{rowId:inherited.rowId,scopeId:order.productionOrderId,stage:'bulk',sourceVersion:instruction.version},
   state:'approved',version:0,canEdit:false,canDecide:false,draft:{unitPrice:'3',unit:'件'},
  });
  await expect(quotes.writeSecondaryCraft(designer,bulkResource,inherited.rowId,'draft',{
   expectedVersion:0,mode:'in_house',supplierId:null,unitPrice:'99',unit:'件',applicableQuantity:null,note:'',attachmentIds:[],
  },randomUUID())).rejects.toMatchObject({statusCode:403});

  expect(bulkQuote.priorCraftRows?.map(value=>[value.row.name,value.row.unitPrice])).toEqual(expect.arrayContaining([['TEST 激光','3'],['TEST 烫钻','4']]));
  await expect(quotes.save(f.root,bulkResource,{expectedVersion:bulkQuote.version,document:bulkQuote.document!,assignments:bulkQuote.assignments.map(a=>bulkRows.some(row=>row.rowId===a.rowId)?{...a,priceAssigneeId:f.people.ie!.actorId}:a)},randomUUID())).rejects.toMatchObject({statusCode:409});
  bulkQuote=await quotes.save(f.root,bulkResource,{expectedVersion:bulkQuote.version,document:bulkQuote.document!,assignments:bulkQuote.assignments.map(a=>bulkRows.some(row=>row.rowId===a.rowId)?{...a,priceAssigneeId:worker.actorId}:a)},randomUUID());
  const appliedDetail=await quotes.readSecondaryCraft(worker,bulkResource,inherited.rowId);
  expect(appliedDetail).toMatchObject({state:'approved',version:0,canEdit:true,canDecide:false,draft:{unitPrice:'3'}});
  expect(appliedDetail.versions).toHaveLength(1);
  expect(await quotes.readSecondaryCraft(worker,bulkResource,inherited.rowId,{version:appliedDetail.versions![0]})).toMatchObject({
   historical:true,canEdit:false,canDecide:false,state:'approved',draft:{unitPrice:'3'},
  });
  expect(await quotes.readSecondaryCraft(worker,bulkResource,outsourced.rowId)).toMatchObject({state:'approved',supplier:{supplierId:craftSupplierId},draft:{mode:'outsourced',unitPrice:'4'}});
  const directory=await quotes.secondaryCraftDirectory(worker);
  expect(directory.items.find(item=>item.resource.id===order.productionOrderId&&item.rowId===inherited.rowId)).toMatchObject({state:'approved',savedPricing:{amount:'3',unit:'件'}});
  const notifications=new DigitalProductionNotificationService(f.db);
  const newCraft=bulkRows.find(row=>row.name==='TEST 仅大货压花')!;
  expect((await notifications.todos(worker)).filter(todo=>bulkRows.some(row=>row.rowId===todo.todoId)).map(todo=>todo.todoId)).toEqual([newCraft.rowId]);
  const ownBulk=await quotes.read(worker,bulkResource);
  expect(ownBulk.rows.some(value=>value.name==='IE加工单价')).toBe(false);
  await approveFixtureCraftPrice(quotes,worker,approver,bulkResource,newCraft.rowId,'11');
  expect((await notifications.todos(worker)).filter(todo=>bulkRows.some(row=>row.rowId===todo.todoId))).toHaveLength(0);
  expect((await quotes.read(f.root,bulkResource)).complete).toBe(true);
  expect((await new DigitalBudgetService(f.db,true).read(f.root,order.productionOrderId)).document).toEqual(budget.document);
  expect((await quotes.read(f.root,resource,undefined,confirmedVersion)).rows.filter(row=>row.craftBasis).map(row=>row.unitPrice)).toEqual(['3','4']);
  const pricedBulk=await quotes.read(f.root,bulkResource);
  await quotes.confirm(f.people['sample-designer']!,bulkResource,{expectedVersion:pricedBulk.version,customerCode:'PD',customerConfirmedTotal:'70',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST bulk customer confirmed 70; cost 58',workbenchPricing:{field:'customerUnitPrice',value:'70'},confirmedAt:businessNow().toISOString()},randomUUID());
  const budgets=new DigitalBudgetService(f.db,true);
  // No external case is linked. A genuine cost change on confirmation now
  // advances the working budget automatically. The old basis above must
  // survive until that confirmation, and cannot be written back afterwards.
  const currentBudget=await budgets.read(f.root,order.productionOrderId);
  expect(currentBudget).toMatchObject({status:'draft',version:budget.version+1,
   comparison:{quoteVersion:pricedBulk.version,budgetComparableTotal:'58',confirmedQuoteTotal:'70'}});
  expect(currentBudget.document).toEqual({...budget.document!,salePrice:'70',rows:pricedBulk.document!.rows});
  expect(currentBudget.document!.outsourcingUnitPrice).toBe('10');
  expect(currentBudget.document!.rows.filter(row=>bulkRows.some(craft=>craft.rowId===row.rowId)).map(row=>row.unitPrice)).toEqual(['3','4','11']);
  expect((await budgets.read(f.root,order.productionOrderId)).version).toBe(currentBudget.version);
  await expect(budgets.adoptQuotation(f.root,order.productionOrderId,{expectedVersion:budget.version,sourceQuoteVersion:pricedBulk.version},randomUUID())).rejects.toMatchObject({statusCode:409});
  expect((await quotes.read(f.root,resource,undefined,confirmedVersion)).rows.filter(row=>row.craftBasis).map(row=>row.unitPrice)).toEqual(['3','4']);
  // Already current: a second adoption of these exact costs must not create another draft.
  await expect(budgets.adoptQuotation(f.root,order.productionOrderId,{expectedVersion:currentBudget.version,sourceQuoteVersion:pricedBulk.version},randomUUID()))
   .rejects.toMatchObject({code:'BUDGET_CONFLICT',statusCode:409});
  const adoptedBudget=await budgets.read(f.root,order.productionOrderId);
  expect(adoptedBudget.version).toBe(currentBudget.version);
  expect(adoptedBudget.document).toEqual(currentBudget.document);
  const revisedBudget=await budgets.save(f.root,order.productionOrderId,{expectedVersion:adoptedBudget.version,document:pricedBulk.document!},randomUUID());
  expect(revisedBudget.comparison).toMatchObject({quoteVersion:pricedBulk.version,budgetComparableTotal:'58',confirmedQuoteTotal:'70'});
  expect(revisedBudget.document!.outsourcingUnitPrice).toBe('10');
  expect(revisedBudget.document!.rows.filter(row=>bulkRows.some(craft=>craft.rowId===row.rowId)).map(row=>row.unitPrice)).toEqual(['3','4','11']);


  const rows=(await f.db.query("SELECT t.state,a.assignee_id,p.step_id,p.phase FROM digital_timeline_task_positions p JOIN digital_production_tasks t USING(task_id) JOIN digital_production_task_access a USING(task_id) WHERE p.adoption_id=$1 AND p.phase IN ('dispatch','work','confirmation') ORDER BY p.route_position",[saved.adoptionId])).rows;
  expect(rows).toHaveLength(6);expect(rows.every(row=>row.state==='completed')).toBe(true);
  expect(new Set(rows.filter(row=>row.phase==='work').map(row=>row.step_id)).size).toBe(2);
  expect(rows.filter(row=>row.phase==='work').map(row=>row.assignee_id)).toEqual([f.people['pattern-room-worker']!.actorId,f.people['pattern-room-worker']!.actorId]);
 });
 it('binds candidate quotation revisions only to their exact independent physical rework',async()=>{
  const standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}},library=new SpecialCraftLibraryService(f.db);
  const printing:CraftStepChoice={craftKind:'printing',sequence:1};
  const stones=await library.save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST stones rework quote',enabled:true,development:standard,bulk:standard}},randomUUID());
  const worker=f.people['pattern-room-worker']!,designer=f.people['sample-designer']!,approver=await bindFixtureCraftApprover(f),routing=new TodoProjectionService(new TodoService(f.db));
  const created=await exerciseDevelopmentSlaNative(f.db,routing,f.root,worker.actorId,undefined,[['特殊工艺','免洗']],{fixedCraftSteps:[printing,{craftKind:'special',sequence:2,specialCraft:stones}],automaticQuotation:true,quotationAuthor:designer,publishedConsumption:'1',
   submitRoute:originalCraftPrerequisites(f,{'印花':'2','TEST stones rework quote':'3'})});
  const resource={kind:'source' as const,id:created[0]!.sourceId},quotes=new DigitalQuotationService(f.db,true);
  const view=await quotes.read(worker,resource),stonesRow=view.rows.find(row=>row.name==='TEST stones rework quote')!,printRow=view.rows.find(row=>row.name==='印花')!;
  const readQuote=async()=>(await f.db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE source_id=$1',[resource.id])).rows[0]!;
  const applied=async()=>(await approvedSecondaryCraftRows(f.db,await readQuote(),false)).confirmed;
  const earliest=(await applied()).get(stonesRow.rowId)!,printApproval=(await applied()).get(printRow.rowId)!;
  await submitFixtureCraftPrice(quotes,worker,resource,stonesRow.rowId,'');
  expect((await applied()).get(stonesRow.rowId)).toBeUndefined();
  expect((await quotes.readSecondaryCraft(worker,resource,stonesRow.rowId,{version:earliest.revision})).draft?.unitPrice).toBe('3');
  // Finish the standalone candidate at the same price before starting a
  // separate physical attempt. It must have its actual original work task,
  // not the obsolete C-phase fixture row with no task binding.
  await approveFixtureCraftPrice(quotes,worker,approver,resource,stonesRow.rowId,'3');
  const original=(await applied()).get(stonesRow.rowId)!;
  expect(original.revision).toBeGreaterThan(earliest.revision);
  const exec=new DevelopmentExecutionService(f.db,true),design=await exec.read(designer,resource.id);
  const step=stonesRow.craftBasis!.stepId!,sample=design.craftHandling?.find(item=>item.stepId===step&&item.state==='received');
  if(!sample)throw Error('An exact original received sample is required');
  const {reworkId:rework,taskId,version}=await exec.startCraftRework(designer,resource.id,{stepId:step,sampleFactId:sample.sampleFactId,
   expectedDocumentVersion:design.sheet.version,action:'start',problem:'TEST missing stones',priceChoice:'requote'},randomUUID());
  expect((await exec.read(worker,resource.id)).tasks.find(item=>item.taskId===taskId)).toMatchObject({stepRef:step,state:'ready'});
  expect((await applied()).get(stonesRow.rowId)).toBeUndefined();
  expect((await applied()).get(printRow.rowId)).toEqual(printApproval);
  const restore={sourceId:resource.id,reworkId:rework,expectedVersion:version,actorId:designer.actorId,decisionId:original.decisionId};
  const v=await submitFixtureCraftPrice(quotes,worker,resource,stonesRow.rowId,'4');
  expect(await restoreOriginalCraftPrice(f.db,restore)).toBeUndefined();
  await quotes.writeSecondaryCraft(approver,resource,stonesRow.rowId,'decision',{decision:'returned',expectedVersion:v,reason:'TEST correct quotation notes'},randomUUID());
  expect((await applied()).get(stonesRow.rowId)).toBeUndefined();
  const alternate=await f.db.connect();
  try{
   await alternate.query('BEGIN');
   expect(await restoreOriginalCraftPrice(alternate,{...restore,expectedVersion:version+1})).toBeUndefined();
   expect(await restoreOriginalCraftPrice(alternate,restore)).toBe(version+1);
   expect((await approvedSecondaryCraftRows(alternate,await readQuote(),false)).confirmed.get(stonesRow.rowId)).toEqual(original);
   expect(await restoreOriginalCraftPrice(alternate,restore)).toBeUndefined();
   // Roll back the alternate path so the same saved return also exercises re-submission below.
   await alternate.query('ROLLBACK');
  }finally{alternate.release();}
  const v2=await submitFixtureCraftPrice(quotes,worker,resource,stonesRow.rowId,'4');
  const op=randomUUID();
  const saved=await quotes.writeSecondaryCraft(approver,resource,stonesRow.rowId,'decision',{decision:'approved',expectedVersion:v2},op);
  const repeated=await quotes.writeSecondaryCraft(approver,resource,stonesRow.rowId,'decision',{decision:'approved',expectedVersion:v2},op);
  expect(repeated.receipt).toEqual(saved.receipt);
  const approved=(await applied()).get(stonesRow.rowId)!;
  expect(approved.decisionId).not.toBe(original.decisionId);expect(approved.revision).toBe(v2);
  expect((await applied()).get(printRow.rowId)).toEqual(printApproval);
  const proof=(await f.db.query('SELECT quote_id,row_id,revision,craft_rework_id FROM digital_secondary_craft_quote_revisions WHERE craft_rework_id=$1 ORDER BY revision',[rework])).rows;
  expect(proof.map(row=>[row.row_id,row.revision,row.craft_rework_id])).toEqual([[stonesRow.rowId,v,rework],[stonesRow.rowId,v2,rework]]);
  expect((await quotes.readSecondaryCraft(worker,resource,stonesRow.rowId,{version:original.revision})).draft?.unitPrice).toBe('3');
 });
 it('retains explicitly adopted craft completion when a real later round redoes only sewing',async()=>{
  const standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}},library=new SpecialCraftLibraryService(f.db),craft=await library.save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST inherited special',enabled:true,development:standard,bulk:standard}},randomUUID());
  const worker=f.people['pattern-room-worker']!,designer=f.people['sample-designer']!,quotes=new DigitalQuotationService(f.db,true);
  const created=await exerciseDevelopmentSlaNative(f.db,new TodoProjectionService(new TodoService(f.db)),f.root,worker.actorId,undefined,[['特殊工艺','免洗']],{fixedCraftSteps:[{craftKind:'embroidery',sequence:1},{craftKind:'special',sequence:2,specialCraft:craft}],automaticQuotation:true,quotationAuthor:designer,currentWorkbenchSheet:true,
   submitRoute:originalCraftPrerequisites(f,{'绣花':'2','TEST inherited special':'5'})}),sid=created[0]!.sourceId;
  const resource={kind:'source' as const,id:sid},original=await quotes.read(worker,resource),row=original.rows.find(value=>value.name==='TEST inherited special')!;
  const ink=original.rows.find(value=>value.name==='绣花')!;
  const previous=(await f.db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE source_id=$1',[sid])).rows[0]!;
  const decision=previous.price_sources[row.rowId]!.secondaryCraftDecisionId;
  expect(decision).toBeTruthy();
  const beforeBoard=new DigitalDevelopmentService(f.db,true),current=await beforeBoard.read(designer,sid);
  const correction=await beforeBoard.correctDesignerDocument(designer,sid,{roundNumber:1,expectedDocumentVersion:current.version,
   reason:'TEST noncommercial style wording before board publication',styleName:'TEST board wording fixed'},randomUUID());
  expect(correction.version).toBeGreaterThan(current.version);
  const exec=new DevelopmentExecutionService(f.db,true),clerk=f.people['development-clerk']!,design=await exec.read(designer,sid);
  const oldSample=design.craftHandling?.find(item=>item.stepId===row.craftBasis?.stepId);
  if(!oldSample)throw Error('TEST 原同源工艺回样未读到');
  const independent=await exec.startCraftRework(designer,sid,{stepId:oldSample.stepId,sampleFactId:oldSample.sampleFactId,
   expectedDocumentVersion:design.sheet.version,action:'start',problem:'TEST 本轮板房复版前已有本道独立重做',priceChoice:'keep'},randomUUID()) as {taskId:string;reworkId:string};
  const time=()=>({now:businessNow().toISOString(),scenarioId:null,revision:0}),before=(await developmentSlaEvidence(f.db,sid,time()))!;
  const forms=new DigitalDevelopmentService(f.db,true),sheet=await forms.read(f.root,sid),native=new PatternRoomOrderService(f.db,new TodoProjectionService(new TodoService(f.db)),{ordersEnabled:true}),rounds=new DevelopmentRoundService(f.db,true,native);
  const draft=await rounds.save(f.root,sid,{expectedDraftVersion:0,revision:{basedOnRound:1,document:sheet.document!,origin:'内部发现',customerComment:'',internalProblem:'TEST only sewing redo',explanation:'TEST preserve original craft facts',categories:['车缝'],affectedNodes:['车板'],outputKind:'整件样板'}},randomUUID());
  const sameSource=await rounds.publish(f.root,sid,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
  expect(sameSource).toMatchObject({sourceId:sid,roundNumber:2});
  expect((await exec.read(worker,sid)).tasks.find(item=>item.taskId===independent.taskId)).toMatchObject({state:'ready',canExecute:true,stepRef:oldSample.stepId});
  const latestQuote=(await f.db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE source_id=$1',[sid])).rows[0]!;
  expect(latestQuote.assembly?.roundNumber).toBe(2);
  expect(latestQuote.document.rows.find(value=>value.rowId===row.rowId)?.unitPrice).toBe('5');
  expect(latestQuote.price_sources[row.rowId]).toMatchObject({secondaryCraftDecisionId:decision,craftPriceOrigin:{kind:'board',scopeId:sid,round:1,sourceVersion:current.version,stepId:row.craftBasis?.stepId}});
  const retained=(await approvedSecondaryCraftRows(f.db,latestQuote,false)).confirmed;
  expect(retained.get(row.rowId)?.decisionId).toBe(decision);
  expect(retained.get(ink.rowId)?.decisionId).toBe(previous.price_sources[ink.rowId]!.secondaryCraftDecisionId);
  expect(latestQuote.document.rows.find(value=>value.rowId===ink.rowId)?.unitPrice).toBe('2');
  const adopted=(await f.db.query('SELECT inherited,route_nodes FROM digital_development_rounds WHERE source_id=$1 AND round_number=2',[sid])).rows[0];
  expect(adopted.route_nodes).not.toContain('development_printing');expect(adopted.inherited.development_printing).toMatchObject({taskId:expect.any(String),roundNumber:1});
  expect(await developmentCraftContinuity(f.db,sid,oldSample.stepId,1,2)).toBe(true);
  expect(await developmentCraftContinuity(f.db,sid,randomUUID(),1,2)).toBe(false);
  expect(await developmentCraftContinuity(f.db,randomUUID(),oldSample.stepId,1,2)).toBe(false);
  const after=(await developmentSlaEvidence(f.db,sid,time()))!;
  for(const key of ['development_printing','development_embroidery','development_craft_return']){expect(after.facts[key]).toMatchObject({businessCompleted:true,completedAt:before.facts[key]!.completedAt});expect(after.facts[key]!.evidence).toContain('adopted:development-round:'+sid+':2');}
  for(const key of Object.keys(before.originalFacts).filter(key=>/^(development_printing|development_embroidery|development_craft_dispatch|development_craft_return)(:|$)/.test(key)))expect(after.originalFacts[key]).toEqual(before.originalFacts[key]);
  for(const old of before.instances)expect(after.instances.find(instance=>instance.taskId===old.taskId&&instance.round===old.round)).toEqual(old);
  const newInstances=after.instances.filter(instance=>!before.instances.some(old=>old.taskId===instance.taskId));
  expect(newInstances).toHaveLength(1);expect(newInstances[0]).toMatchObject({sourceId:sid,taskKind:'development_sewing',round:2,stepRef:null});
  const sewing=(await f.db.query(`SELECT t.entered_at AS physical_entered_at,r.entered_at,r.due_at FROM digital_production_tasks t
   LEFT JOIN LATERAL(SELECT entered_at,due_at FROM digital_production_deadline_revisions WHERE task_id=t.task_id ORDER BY revision_id DESC LIMIT 1)r ON true WHERE t.task_id=$1`,[newInstances[0]!.taskId])).rows[0]!;
  // The new round's organization window can precede physical assignment.
  // Match its own captured revision, never a prior round or the task's null handover.
  expect(sewing.physical_entered_at).toBeNull();expect(sewing.entered_at).toBeInstanceOf(Date);expect(sewing.due_at).toBeInstanceOf(Date);
  expect(newInstances[0]!.fact.startedAt).toBe(sewing.entered_at.toISOString());expect(newInstances[0]!.deadline.at).toBe(sewing.due_at.toISOString());
  const journeyAfter=await new DigitalJourneyQuery(f.db).read(f.root,sid);expect(journeyAfter.stages.flatMap(stage=>stage.nodes).find(node=>node.key==='development_printing'&&node.current)).toMatchObject({state:'inherited',label:'TEST inherited special（工艺2）'});
  const photo=await taskResult(f.db,exec,worker,sid,independent.taskId,'工艺回样照片');
  const complete=await exec.route(worker,sid,{taskId:independent.taskId,result:'通过',note:'TEST 板房已进第二轮，原工艺仍可交出',
   craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]},randomUUID());
  const currentDesign=await exec.read(designer,sid),newSample=currentDesign.craftHandling?.find(item=>item.workTaskId===independent.taskId);
  if(!newSample?.reviewTaskId)throw Error('TEST 同源换轮后的工艺回样没回到原设计师');
  expect(complete).toMatchObject({taskId:independent.taskId,reviewTaskId:newSample.reviewTaskId});
  const moved=await exec.confirmCraftSample(designer,sid,{taskId:newSample.reviewTaskId,stepId:newSample.stepId,sampleFactId:newSample.sampleFactId,
   expectedDocumentVersion:currentDesign.sheet.version},randomUUID());
  const collected=(await exec.read(clerk,sid)).craftHandling?.find(item=>item.receiptTaskId===moved.receiptTaskId);
  if(!collected?.handoverFactId)throw Error('TEST 同源换轮后的原工艺未产生准确实收');
  await exec.receiveCraftReworkSample(clerk,sid,{taskId:moved.receiptTaskId,stepId:newSample.stepId,sampleFactId:newSample.sampleFactId,
   handoverFactId:collected.handoverFactId,note:'TEST 板房换轮后仍按原工艺任务收样'},randomUUID());
 });

 it('keeps built-in printing price and permissions when different artisans start special steps',async()=>{
  const worker=f.people['pattern-room-worker']!,other={...worker,actorId:randomUUID()};
  await f.db.query("INSERT INTO app_users(id,display_name,enabled) VALUES($1,'TEST special quote artisan',true)",[other.actorId]);
  await f.db.query("INSERT INTO identity_mappings(id,user_id,provider,corp_id,provider_user_id,union_id,active,employed,last_verified_at) VALUES($1,$2,'dingtalk','anchor-test',$3,$4,true,true,CURRENT_TIMESTAMP)",[randomUUID(),other.actorId,'uat-special-'+other.actorId,'uat-special-union-'+other.actorId]);
  await f.access.assignRole({...f.root,authorizationCapability:'access:admin',authorizationCapabilities:['access:admin']},{userId:other.actorId,roleCode:'pattern_room_worker',reason:'TEST isolated craft identity'});
  const library=new SpecialCraftLibraryService(f.db),steps:CraftStepChoice[]=[{craftKind:'printing',sequence:1}];
  for(const [index,name]of ['TEST independent laser','TEST independent stones'].entries()){
   const saved=await library.save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:{minutes:60,calendar:'continuous',reminder:{enabled:false,percent:70}},bulk:{minutes:120,calendar:'continuous',reminder:{enabled:false,percent:70}}}},randomUUID());
   steps.push({craftKind:'special',sequence:index+2,specialCraft:saved});
  }
  const quotes=new DigitalQuotationService(f.db,true),approver=await bindFixtureCraftApprover(f);let dispatches=0,printingId='';
  await exerciseDevelopmentSlaNative(f.db,new TodoProjectionService(new TodoService(f.db)),f.root,worker.actorId,undefined,[['特殊工艺','免洗']],{fixedCraftSteps:steps,automaticQuotation:true,
   quotationAuthor:f.people['sample-designer']!,submitRoute:originalCraftPrerequisites(f),onRouteComplete:async(sourceId,kind)=>{
   if(kind!=='development_craft_dispatch')return;
   const resource={kind:'source' as const,id:sourceId};dispatches++;
   if(dispatches===1){
    const quote=await quotes.read(worker,resource),printing=quote.rows.find(row=>row.name==='印花')!;printingId=printing.rowId;
    expect(printing).toMatchObject({canEditPrice:false,secondaryCraftEntry:true});
    await approveFixtureCraftPrice(quotes,worker,approver,resource,printingId,'5');
   }else{
    const pending=(await f.db.query("SELECT t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_printing' AND t.state='ready'",[sourceId])).rows[0];
    const execution=new DevelopmentExecutionService(f.db,true),input=await arrangementInput(f.db,execution,f.root,sourceId,worker.actorId);
    input.entries=input.entries.map(entry=>entry.expectedTask?.taskId===pending.task_id?{...entry,assigneeId:other.actorId,reason:'TEST separate special artisan'}:entry);
    await execution.arrange(f.root,sourceId,input,randomUUID());
    const own=await quotes.read(worker,resource),foreign=await quotes.read(other,resource);
    expect(own.rows.find(row=>row.rowId===printingId)).toMatchObject({unitPrice:'5',canEditPrice:false,secondaryCraftEntry:true,assignment:{priceAssigneeId:worker.actorId}});
    expect(foreign.rows.some(row=>row.rowId===printingId&&(row.canEditPrice||row.secondaryCraftEntry))).toBe(false);
    await expect(quotes.fillRow(other,resource,printingId,{expectedVersion:foreign.version,unitPrice:'99'},randomUUID())).rejects.toMatchObject({statusCode:403});
    const special=foreign.rows.find(row=>row.name===steps[dispatches-1]!.specialCraft!.definition.name)!;
    expect(special).toMatchObject({canEditPrice:false,secondaryCraftEntry:true});
    await approveFixtureCraftPrice(quotes,other,approver,resource,special.rowId,String(dispatches));
    expect((await quotes.read(worker,resource)).rows.find(row=>row.rowId===printingId)?.unitPrice).toBe('5');
   }
  }});
  expect(dispatches).toBe(3);
 });
 async function returnedEmbroidery(ready:Awaited<ReturnType<typeof f.bulkReady>>,replace?:string){
  const designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const forms=new DigitalDevelopmentService(f.db,true),source=ready.sourceId;
  const initial=await forms.readDocument(designer,source,undefined,true);
  // The downstream fixture has a manual quote. Seed only the parallel task and
  // its original request, then use the worker return and designer adoption.
  const db=await f.db.connect(),tasks=new DigitalProductionTaskService(f.db);
  const step={craftKind:'embroidery' as const,sequence:1},routeId=randomUUID();
  let taskId:string;
  try{
   await db.query('BEGIN');
   const work=await tasks.createWithClient(db,designer,{resource:{kind:'source',id:source},kind:'development_embroidery',
    parallelSample:step,assigneeId:worker.actorId,routeId,routeVersion:1,occurrence:1});
   taskId=work.taskId;
   await trialEvent(db,designer,source,taskId,'工艺试做',{workerId:worker.actorId,execution:'内部',step,round:1,
    sourceVersion:initial.version,instructions:'TEST 绣花回样',replace});
   await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
  const execution=new DevelopmentExecutionService(f.db,true);
  const photo=await taskResult(f.db,execution,worker,source,taskId,'工艺回样照片');
  await execution.route(worker,source,{taskId,attachmentIds:[photo],note:'TEST',result:'通过',craftExecution:null,
   nextAssigneeId:null,sentDate:null,trackingNo:null},randomUUID());
  return {designer,forms,source,initial,taskId,...initial.productionChange!};
 }
 it('S09 hands the adopted embroidery to a new instruction before cutting and cannot cut against stale printing',async()=>{
  const ready=await f.bulkReady('印花',undefined,1,f.sourcing,{quantity:40,craftSteps:[{craftKind:'printing',sequence:1}]});
  const {designer,forms,source,initial,lines,preview,taskId}=await returnedEmbroidery(ready,'printing');
  const {cutting_order_id:cut}=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0];
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await forms.changeProductionCraft(designer,source,{action:'采纳',lines,preview,roundNumber:1,
   expectedDocumentVersion:initial.version,taskId},randomUUID());
  const instructions=new ProductionInstructionService(f.db,true);
  const current=await instructions.read(ready.primary,ready.id);
  const change=current.sourceComparison!;
  expect(change.groups).toContain('craft');
  expect(change.proposed.secondaryCraft).toBe('绣花');
  await expect(ready.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:40,attachmentIds:[await f.image(cutter)]},randomUUID()))
   .rejects.toThrow('已采纳的工艺与当前开裁路线不一致');
  const reviewed=await instructions.reviewSource(ready.primary,ready.id,{expectedVersion:current.version,orderVersion:current.currentOrderVersion,
   sourceRound:change.sourceRound,sourceVersion:change.sourceVersion,document:current.document,
   decisions:change.groups.map(group=>({group,action:'adopt' as const}))},randomUUID());
  const tech=new DevelopmentTechnicalService(f.db,true),state=await tech.read(f.root,source,1);
  expect(state.effective?.state).toBe('effective');
  expect(state.reviews).toEqual([]);
  expect(state.artifacts.filter(row=>row.status==='published')).toHaveLength(1);
  expect(state.comments.filter(row=>row.isFinal)).toHaveLength(1);
  const basis=await new ProductionReadinessService(f.db).read(f.root,{kind:'order',id:ready.id});
  const released=await instructions.publish(ready.primary,ready.id,{expectedVersion:reviewed.version,orderVersion:reviewed.currentOrderVersion,expectedReadinessRevision:basis.revision},randomUUID());
  expect(released.document.secondaryCraft).toBe('绣花');
  const adopted=(await f.db.query(`SELECT p.instruction_version,t.craft_kind FROM digital_bulk_preparations p
   JOIN digital_timeline_craft_steps t ON t.route_ref=p.preparation_id WHERE p.production_order_id=$1 ORDER BY p.instruction_version`,[ready.id])).rows;
  expect(adopted.map(r=>r.craft_kind)).toEqual(['printing','embroidery']);
  // A subsequent customer measurement edit applies immediately, with no change to the archived release.
  const money=async()=>({
   quote:(await f.db.query('SELECT * FROM digital_quotation_documents WHERE source_id=$1 OR production_order_id=$2 ORDER BY quote_id',[source,ready.id])).rows,
   budget:(await f.db.query('SELECT * FROM digital_budget_versions WHERE production_order_id=$1 ORDER BY version',[ready.id])).rows,
  });
  const priorMoney=await money();
  expect(priorMoney.quote.length).toBeGreaterThan(0);
  expect(priorMoney.budget.length).toBeGreaterThan(0);
  const size=(await tech.read(designer,source,1)).currentSizes!;
  expect(size.canEdit).toBe(true);
  const table=structuredClone(size.table);
  table.measurements[0]!.values[0]='63.5';
  await tech.saveSizes(designer,source,{roundNumber:1,documentVersion:(await forms.read(designer,source)).version,
   expectedRevision:size.revision,artifactSetId:size.artifactSetId,artifactVersion:size.artifactVersion,table},randomUUID());
  const updated=await instructions.read(ready.primary,ready.id),proposal=updated.sourceComparison!;
  expect(proposal.proposed.measurements[0]!.values[0]).toBe('63.5');
  const next=await instructions.reviewSource(ready.primary,ready.id,{expectedVersion:updated.version,orderVersion:updated.currentOrderVersion,
   sourceRound:proposal.sourceRound,sourceVersion:proposal.sourceVersion,document:updated.document,
   decisions:proposal.groups.map(group=>({group,action:'adopt' as const}))},randomUUID());
  const revised=await instructions.publish(ready.primary,ready.id,{expectedVersion:next.version,orderVersion:next.currentOrderVersion,
   expectedReadinessRevision:(await new ProductionReadinessService(f.db).read(f.root,{kind:'order',id:ready.id})).revision},randomUUID());
  expect(revised.document.measurements[0]!.values[0]).toBe('63.5');
  const old=await instructions.read(ready.primary,ready.id,f.db,released.version);
  expect(old.document.measurements).toEqual(released.document.measurements);
  expect(old.document.measurements[0]!.values[0]).not.toBe('63.5');
  expect(await money()).toEqual(priorMoney);
 });
 it('S09 requires a new craft route even when the display name remains special craft',async()=>{
  const library=new SpecialCraftLibraryService(f.db);
  const specialCraft=await library.save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST 布片烫画',enabled:true,
   development:{minutes:60,calendar:'continuous',reminder:{enabled:true,percent:70}},
   bulk:{minutes:240,calendar:'continuous',reminder:{enabled:true,percent:70}}}},randomUUID());
  const ready=await f.bulkReady('特殊工艺',undefined,1,f.sourcing,{quantity:40,craftSteps:[{craftKind:'special',sequence:1,specialCraft}]});
  const {designer,forms,source,initial,lines,preview,taskId}=await returnedEmbroidery(ready);
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0].cutting_order_id;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await forms.changeProductionCraft(designer,source,{action:'采纳',lines,preview,roundNumber:1,
   expectedDocumentVersion:initial.version,taskId},randomUUID());
  expect((await forms.readDocument(designer,source,undefined,true)).document!.craft).toBe('特殊工艺');
  await expect(ready.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:40,attachmentIds:[await f.image(cutter)]},randomUUID()))
    .rejects.toThrow('工艺');
  expect((await f.db.query('SELECT 1 FROM cutting_records WHERE cutting_order_id=$1',[cut])).rowCount).toBe(0);
 });
 it('S09 keeps the cut factory route, quotation and QC gate intact when a returned trial would replace printing with embroidery',async()=>{
  const ready=await f.bulkReady('印花',undefined,1,f.sourcing,{quantity:40,craftSteps:[{craftKind:'printing',sequence:1}]});
  const {cutting_order_id:cut}=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0];
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await ready.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:40,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db),read=()=>flow.read(f.root,ready.id);
  const state=await read();
  expect(state.craftSteps?.map(s=>s.craftKind)).toEqual(['printing']);
  const {designer,forms,source,initial,lines,preview,taskId}=await returnedEmbroidery(ready,'printing');
  const prices=new DigitalQuotationService(f.db,true),resource={kind:'order' as const,id:ready.id};
  const before=await prices.read(designer,resource);
  await expect(forms.changeProductionCraft(designer,source,{action:'采纳',lines,preview,roundNumber:1,
   expectedDocumentVersion:initial.version,taskId},randomUUID())).rejects.toThrow('已实裁');
  const doc=await forms.readDocument(designer,source,undefined,true);
  expect(doc.version).toBe(initial.version);
  expect(doc.document!.craft).toBe('印花');
  expect((await prices.read(designer,resource)).version).toBe(before.version);
  expect((await f.db.query("SELECT event_id FROM digital_production_task_events WHERE task_id=$1 AND event_kind='试做采纳'",[taskId])).rowCount).toBe(0);
  const after=await read();
  expect(after.craftSteps).toEqual(state.craftSteps);
  expect(after.directLimits?.some(l=>l.remaining>0)).not.toBe(true);
  await expect(flow.dispatch(f.root,ready.id,{expectedRevision:after.revision,nonCraft:true,
   lines:[{lineId:lines[0]!.lineId,quantity:1}],supplierId:f.supplierId,note:'TEST no bypass'},randomUUID())).rejects.toMatchObject({statusCode:409});
 });
 it('S09 scopes warehouse logistics and final QC to each PO after the designer cancels only unstarted work',async()=>{
  const sequence=['printing','embroidery'] as const;
  const ready=await f.bulkReady('印绣花',undefined,3,f.sourcing,{poQuantities:[40,60,10],poColors:['黑','白','灰'],craftSteps:sequence.map((craftKind,index)=>({craftKind,sequence:index+1}))});
  expect((await f.contracts.getCurrent(f.root,ready.caseId)).item?.status).toBe('ready');
  const cuts=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[ready.caseId])).rows;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  for(const [index,cut] of cuts.entries())await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:[40,60,10][index]!,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db),tasks=new DigitalProductionTaskService(f.db),read=()=>flow.read(f.root,ready.id);
  const assigned=(await f.db.query("SELECT a.task_id,a.required_role FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id) WHERE a.production_order_id=$1 AND a.task_kind IN ('process_logistics','bulk_qc')",[ready.id])).rows;
  for(const task of assigned){const person=Object.values(f.people).find(person=>person.actorRoles.includes(task.required_role));expect(person).toBeDefined();await tasks.reassign(f.root,task.task_id,person!.actorId,randomUUID());}
  let state=await read();expect(state.routeSchemaVersion).toBe(2);expect(state.craftSteps?.map(step=>step.craftKind)).toEqual(sequence);
  const [first,last]=state.craftSteps!;
  const move=async(stepRef:string,kind:'工艺发出'|'工艺回仓',extra:Record<string,unknown>={})=>{state=await read();await flow.logistics(f.root,ready.id,{expectedRevision:state.revision,stepRef,kind,occurredAt:businessNow().toISOString(),supplier:'TEST actual craft',note:'TEST',...extra} as Parameters<FactoryFlowService['logistics']>[2],randomUUID());state=await read();return state.facts.filter(fact=>fact.kind===kind&&fact.payload.stepRef===stepRef).at(-1)!.factId;};

  const designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true);
  const cancel=async(stepKey:string,omit:number[])=>{
   const doc=await forms.readDocument(designer,ready.sourceId,undefined,true);
   const {lines,preview}=doc.productionChange!;
   await forms.changeProductionCraft(designer,ready.sourceId,{action:'取消工艺',lines,preview,roundNumber:1,
    expectedDocumentVersion:doc.version,stepKey,lineIds:omit.map(index=>lines[index]!.lineId)},randomUUID());
   return lines;
  };
  const lines=await cancel('printing',[1,2]);
  await cancel('embroidery',[0,2]);
  state=await read();
  const black=lines[0]!.lineId,white=lines[1]!.lineId,plain=lines[2]!.lineId;
  expect(state.directLimits).toEqual([{lineId:plain,remaining:10}]);
  const dispatch=async(lineId:string,quantity:number,returnFactId?:string)=>{
   const now=await read();
   return flow.dispatch(f.root,ready.id,{expectedRevision:now.revision,...(returnFactId?{returnFactId}:{nonCraft:true}),
    lines:[{lineId,quantity}],supplierId:f.supplierId,note:'TEST only this PO'},randomUUID());
  };
  await expect(dispatch(black,1)).rejects.toMatchObject({statusCode:409});
  await dispatch(plain,10);
  await expect(dispatch(plain,1)).rejects.toMatchObject({statusCode:409});
  for(const [step,lineId,quantity] of [[last!,white,60],[first!,black,40]] as const){
   const send=await move(step.stepId,'工艺发出',{lines:[{lineId,quantity}]});
   const ret=await move(step.stepId,'工艺回仓',{sendFactId:send,lines:[{lineId,quantity}]});
   await expect(dispatch(lineId,1,ret)).rejects.toMatchObject({statusCode:409});
   state=await read();
   await flow.qc(f.root,ready.id,{expectedRevision:state.revision,stepRef:step.stepId,returnFactId:ret,note:'TEST',
    checks:[{lineId,result:'合格',problem:'',treatment:'',attachmentIds:[]}]},randomUUID());
   await dispatch(lineId,quantity,ret);
  }
  state=await read();
  expect(state.dispatched).toBe(true);
  expect(state.batchTotals?.map(l=>l.remaining)).toEqual([0,0,0]);
  expect(state.facts.filter(fact=>fact.kind==='仓库实际发厂')).toHaveLength(3);
 });
 it('keeps separate bulk clocks and permits dispatch only after the final craft return passes QC',async()=>{
  const library=new SpecialCraftLibraryService(f.db),steps:CraftStepChoice[]=[];
  for(const [index,name]of ['TEST 大货激光','TEST 大货烫钻'].entries()){
   const saved=await library.save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:{minutes:60,calendar:'continuous',reminder:{enabled:true,percent:70}},bulk:{minutes:240*(index+1),calendar:'continuous',reminder:{enabled:false,percent:80}}}},randomUUID());
   steps.push({craftKind:'special',sequence:index+1,specialCraft:saved});
  }
  const ready=await f.bulkReady('特殊工艺',undefined,1,f.sourcing,{quantity:100,craftSteps:steps});
  const cuts=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[ready.caseId])).rows;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  for(const cut of cuts)await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:100,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db),tasks=new DigitalProductionTaskService(f.db),read=()=>flow.read(f.root,ready.id);
  const assigned=(await f.db.query("SELECT a.task_id,a.required_role FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id) WHERE a.production_order_id=$1 AND a.task_kind IN ('process_logistics','bulk_qc')",[ready.id])).rows;
  for(const task of assigned){const person=Object.values(f.people).find(person=>person.actorRoles.includes(task.required_role));expect(person).toBeDefined();await tasks.reassign(f.root,task.task_id,person!.actorId,randomUUID());}
  let state=await read();expect(state.craftSteps?.map(step=>step.specialCraft?.definition.name)).toEqual(['TEST 大货激光','TEST 大货烫钻']);
  const lineId=state.lines[0]!.lineId;let prior:string|undefined;
  for(const [index,step]of state.craftSteps!.entries()){
   state=await read();const sendKey=randomUUID(),input={expectedRevision:state.revision,stepRef:step.stepId,kind:'工艺发出' as const,occurredAt:businessNow().toISOString(),supplier:'TEST actual special craft',note:'TEST',lines:[{lineId,quantity:100}],...(prior?{fromReturnId:prior}:{})};
   await flow.logistics(f.root,ready.id,input,sendKey);await flow.logistics(f.root,ready.id,input,sendKey);
   state=await read();const send=state.facts.filter(fact=>fact.kind==='工艺发出'&&fact.payload.stepRef===step.stepId).at(-1)!;
   expect(state.batchWindows?.find(window=>window.stepRef===step.stepId&&window.kind==='process_logistics')).toMatchObject({minutes:240*(index+1),notificationEnabled:false});
   await flow.logistics(f.root,ready.id,{expectedRevision:state.revision,stepRef:step.stepId,kind:'工艺回仓',occurredAt:businessNow().toISOString(),supplier:'TEST',note:'TEST',sendFactId:send.factId,lines:[{lineId,quantity:100}]},randomUUID());
   state=await read();prior=state.facts.filter(fact=>fact.kind==='工艺回仓'&&fact.payload.stepRef===step.stepId).at(-1)!.factId;
   await expect(flow.dispatch(f.root,ready.id,{expectedRevision:state.revision,returnFactId:prior,lines:[{lineId,quantity:1}],supplierId:f.supplierId,note:'TEST no QC'},randomUUID())).rejects.toMatchObject({statusCode:409});
   await flow.qc(f.root,ready.id,{expectedRevision:state.revision,stepRef:step.stepId,returnFactId:prior,note:'TEST',checks:[{lineId,result:'合格',problem:'',treatment:'',attachmentIds:[]}]},randomUUID());
   if(index===0){state=await read();await expect(flow.dispatch(f.root,ready.id,{expectedRevision:state.revision,returnFactId:prior,lines:[{lineId,quantity:1}],supplierId:f.supplierId,note:'TEST intermediate'},randomUUID())).rejects.toMatchObject({statusCode:409});}
  }
  state=await read();await flow.dispatch(f.root,ready.id,{expectedRevision:state.revision,returnFactId:prior!,lines:[{lineId,quantity:100}],supplierId:f.supplierId,note:'TEST terminal'},randomUUID());
  state=await read();expect(state.batchTotals![0]).toMatchObject({quantity:100,sent:100,remaining:0});expect(state.dispatched).toBe(true);
 });

});
