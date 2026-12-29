import {selectReceiptImage,serveTestStyleUpload} from '../helpers/warehouse-receipt-file.js';
import {FinanceCostReviews} from '../../apps/api/src/production-platform/cost-review.js';
import {DigitalProductionNotificationService} from '../../apps/api/src/production-platform/notification-service.js';
import { releaseMigrations, releaseSqlUrl } from '../helpers/release-history.mjs';
import {MemberModuleBindingService} from '../../apps/api/src/access/member-module-binding-service.js';
import {acceptNativeCraftSample,exerciseDevelopmentSlaNative} from '../helpers/development-sla-native-fixture.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {assembleQuotation} from '../../apps/api/src/production-platform/quotation-assembly.js';
import {todoDestination} from '@dx-rework/contracts/todo-destination';
import sharp from 'sharp';
import {legacyCraftPrompt} from '../../apps/web/src/development-craft-entry.js';
import {confirmedTechnicalFixture,publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {approveFixtureCraftPrice,bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {OrderTimeRequestRepository} from '../../apps/api/src/production-platform/order-time-request-repository.js';
import {observedBusinessTime} from '../../apps/api/src/acceptance-clock/business-time.js';
import {readPriorPurchases} from '../../apps/api/src/production-platform/preparation-prior-purchases.js';
import {deriveWarehouseReceiptWork} from '../../apps/api/src/production-platform/warehouse-receipt-projection.js';
import {handoverMaterialFingerprint,preparationInvestmentScope,preparationHash,appendPreparationMaterial,preparationContext} from '../../apps/api/src/production-platform/preparation-material-repository.js';
import {readCockpitMaterialActions} from '../../apps/api/src/production-platform/cockpit-actionable.js';
import {materialInvestmentTodos} from '../../apps/api/src/production-platform/preparation-todos.js';
import {warehouseReceiptCutover} from '../../apps/api/src/production-platform/warehouse-receipt-cutover-service.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {productionReadinessFixture} from '../helpers/production-readiness-fixture.js';
import {captureTechnicalEnrollment} from '../../apps/api/src/production-platform/development-cycle-evidence.js';
import {initialInstruction} from '@dx-rework/contracts/production-instruction';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {chooseDevelopmentCreation} from "./development-creation-browser-steps.js";
import {DEVELOPMENT_MEASUREMENTS} from '@dx-rework/contracts/digital-development';
import {DEVELOPMENT_ARRANGEABLE_KINDS,type DevelopmentArrangementInput} from '@dx-rework/contracts/development-arrangement';
import {mkdir,mkdtemp,readdir,readFile,writeFile} from 'node:fs/promises';
import type {Page,Response} from 'playwright-core';
import type {CreationDraftRecord} from '../../apps/web/src/development-creation-draft.js';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {supplychainSettingsBrowser,type SettingsBrowserFault} from '../acceptance/supplychain-settings-browser.js';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {r5RoleFixture} from '../helpers/r5-role-fixture.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {DevelopmentRoundService} from '../../apps/api/src/production-platform/development-round-service.js';
import {createIndependentDevelopmentRevision} from '../../apps/api/src/production-platform/development-revision-source.js';
import {PoCustomerDateService} from '../../apps/api/src/production-platform/po-customer-date-service.js';
import {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import {SpecialCraftLibraryService} from '../../apps/api/src/production-platform/special-craft-library.js';
import {PatternRoomPriceService} from '../../apps/api/src/pattern-room/price-service.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {DigitalOrderCreateSchema,InitialCustomerOrderDraftSchema,beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {orderTimeCreated,orderTimeCreatedMany} from '../../apps/api/src/production-platform/order-time-created.js';
import {OrderTimePlanRepository} from '../../apps/api/src/production-platform/order-time-plan-repository.js';
import {DigitalProductionAccessPolicy} from '../../apps/api/src/production-platform/access-policy.js';
import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {JourneyFactRepository} from '../../apps/api/src/production-platform/journey-fact-repository.js';
import {JourneyFilterSchema} from '@dx-rework/contracts/digital-production-journey';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
// Ordinary signed orders use the live service clock, without an Acceptance scene.
function expectSubmittedBetween(actual:string|null|undefined,start:number){
 const at=Date.parse(actual??'');
 expect(at).toBeGreaterThanOrEqual(start);
 expect(at).toBeLessThanOrEqual(Date.now());
}
const craftCoverageSteps=[{craftKind:'printing' as const,sequence:1},{craftKind:'embroidery' as const,sequence:2}];
async function expectReadOnlyDevelopmentCraft(page:Page,folder:string,entry:string){
 const craft=page.locator('.development-create #development-craft-requirements:visible .development-craft-facts');
 await craft.waitFor();
 expect(await craft.locator('ol li').allTextContents()).toEqual(['印花','绣花']);
 const requirements=craft.locator('..');
 expect(await requirements.locator('select,input,textarea,[role="combobox"],[aria-pressed]').count()).toBe(0);
 for(const width of [1440,1024,390]){
  await page.setViewportSize({width,height:860});
  const layout=await craft.evaluate(node=>{
   const el=node as HTMLElement,parent=el.parentElement!,row=el.querySelector('.development-creation-craft-row')!;
   return {width:el.getBoundingClientRect().width,parent:parent.clientWidth,scroll:el.scrollWidth,client:el.clientWidth,grid:getComputedStyle(row).gridTemplateColumns.split(' ').length};
  });
  expect(layout.width).toBeGreaterThan(layout.parent-36);
  expect(layout.scroll).toBeLessThanOrEqual(layout.client+1);
  expect(layout.grid).toBe(layout.client-32<640?1:2);
  await craft.screenshot({path:join(folder,entry+'-'+width+'.png')});
 }
 await page.setViewportSize({width:1165,height:860});
}
type BoardOutputBrowser=Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
async function boardOutputActors(h:BoardOutputBrowser){
 for(const actor of Object.values(h.f.people)){
  const rows=(await h.db.query('SELECT DISTINCT c.capability FROM user_role_assignments a JOIN role_capabilities c USING(role_code) WHERE a.user_id=$1 AND a.revoked_at IS NULL',[actor.actorId])).rows;
  actor.authorizationCapabilities=[...new Set([...(actor.authorizationCapabilities??[]),...rows.map(r=>r.capability as string)])];
 }
}
async function prepareBoardPaper(h:BoardOutputBrowser,sourceId:string,round:number){
 const root=h.f.root,worker=h.f.people['pattern-room-worker']!,clerk=h.f.people['development-clerk']!;
 const inspector=Object.values(h.f.people).find(p=>p.actorRoles.includes('pattern_room_tail_inspector'))!;
 const native=h.patternOrders!,execution=new DevelopmentExecutionService(h.db,true,native),tasks=new DigitalProductionTaskService(h.db);
 const nativeLink=(await h.db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[sourceId])).rows[0]!;
 const path=h.base+`/api/digital-production/sources/${sourceId}/execution`;
 const key=()=>({'idempotency-key':randomUUID()});
 const task=async(kind:string)=>(await execution.read(root,sourceId)).tasks.find(t=>t.taskKind===kind&&t.routeVersion===round)!;
 const send=async(tab:Awaited<ReturnType<BoardOutputBrowser['open']>>,endpoint:string,data:object)=>{
  const res=await tab.page.request.post(path+endpoint,{headers:key(),data});expect(res.status(),await res.text()).toBe(200);return res.json();
 };
 const state=await execution.read(root,sourceId);
 if(!state.fixedCutting?.valid)await execution.configureFixedCutting(root,sourceId,{expectedVersion:state.fixedCutting?.version??0,assigneeId:worker.actorId,reason:'TEST 原固定裁板岗'},randomUUID());
 const check=await task('development_materials');
 if(check&&check.state!=='completed'){
  if(check.assigneeId!==clerk.actorId)await tasks.reassign(root,check.taskId,clerk.actorId,randomUUID());
  const work=await execution.read(root,sourceId),items=work.sheet.document!.materials.filter(m=>m.name.trim()).map(m=>({materialId:m.materialId,physical:true,quantity:true,color:true,specification:true}));
  const saved=await execution.saveMaterials(clerk,sourceId,{taskId:check.taskId,expectedVersion:work.materialVerification!.version,expectedDocumentVersion:work.sheet.version,
   entries:items.map(item=>({...item,usage:'use',note:'TEST 核配真实材料',confirmedWith:''})),note:'TEST 实际核配',result:'通过'},randomUUID());
  await execution.check(clerk,sourceId,{taskId:check.taskId,expectedVerificationVersion:saved.version,result:'通过',note:'TEST 实际核配',items},randomUUID());
 }
 const order=await native.get(root,nativeLink.order_id);
 const plan=(await execution.read(root,sourceId)).arrangement!;
 if(round>1){
  expect(order.actions.assign).toBe(false);
  const first=order.rounds.find(row=>row.roundType==='initial')!;
  expect(first.agreedAmount).not.toBeNull();
  expect(order.rounds.find(row=>row.roundId===order.currentRoundId)?.agreedAmount).toBe(first.agreedAmount);
  const person=(await h.db.query('SELECT person_id FROM business_people WHERE app_user_id=$1',[worker.actorId])).rows[0]!;
  await expect(native.assign(root,nativeLink.order_id,{roundId:order.currentRoundId,version:order.version,personId:person.person_id,amount:'5'},randomUUID())).rejects.toMatchObject({statusCode:409});
  for(const kind of ['development_sewing','development_pattern','development_tail_check']){
   const row=plan.rows.find(line=>line.kind===kind);
   if(row)expect(row.assigneeId).toBe(kind==='development_tail_check'?inspector.actorId:worker.actorId);
  }
 }else await execution.arrange(root,sourceId,{roundNumber:round,expectedDocumentVersion:plan.documentVersion,expectedVersion:plan.version,management:'keep',managementReason:'',
  entries:plan.rows.filter(r=>(DEVELOPMENT_ARRANGEABLE_KINDS as readonly string[]).includes(r.kind)).map(r=>({kind:r.kind as DevelopmentArrangementInput['entries'][number]['kind'],
   assigneeId:r.editable&&r.requiredRole==='pattern_room_worker'?worker.actorId:r.editable&&r.requiredRole==='pattern_room_tail_inspector'?inspector.actorId:r.assigneeId,
   expectedTask:r.taskId?{taskId:r.taskId,state:r.state!,assigneeId:r.assigneeId}:null,reason:'TEST 原轮总委派'}))},randomUUID());
 const paper=await task('development_pattern');
 return {root,worker,clerk,inspector,native,execution,tasks,nativeLink,task,send,paper};
}
async function boardOutputSteps(h:BoardOutputBrowser,sourceId:string,round:number,designerTab:Awaited<ReturnType<BoardOutputBrowser['open']>>,printing=false,beforePaper?:(tab:Awaited<ReturnType<BoardOutputBrowser['open']>>,taskId:string)=>Promise<void>,cutFromTodo?:(page:Page,taskId:string)=>Promise<void>){
 const {root,worker,clerk,inspector,native,execution,tasks,nativeLink,task,send,paper}=await prepareBoardPaper(h,sourceId,round);
 const workerTab=await h.open(worker.actorId,1165,{},`/ui/digital-production?task=${paper.taskId}&taskView=handle`);
 const routeBase={note:'TEST 本轮本人办理',result:'通过',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null};
 try{
  await beforePaper?.(workerTab,paper.taskId);
  const doc=(await execution.read(root,sourceId)).sheet;
  const bytes=Buffer.from('IN;SP1;PU0,0;PD100,100;PU;SP0;'),sha256=createHash('sha256').update(bytes).digest('hex');
  const plt=await h.f.attachments.createTechnicalPlotUploadIntent(worker,sourceId,paper.taskId,{filename:'TEST-round.plt',mimeType:'application/octet-stream',sizeBytes:bytes.length,sha256});
  await execution.recordUploadPurpose(worker,sourceId,plt.attachmentId,'纸样成果',paper.taskId);
  await h.f.storage.writeImmutable(plt.objectKey,bytes,{mimeType:'application/octet-stream',sha256});await h.f.attachments.finalize(worker,plt.attachmentId);
  const values=doc.document!.measurements.map(m=>({name:m.name,values:m.values}));
  const artifact=await send(workerTab,'/technical/artifacts',{taskId:paper.taskId,expectedDocumentVersion:doc.version,expectedVersion:0,scopeRef:'整款',action:'publish',body:{
   pltAttachmentIds:[plt.attachmentId],consumptionRows:doc.document!.materials.filter(m=>m.category!=='辅料'&&m.name.trim()).map(m=>({materialId:m.materialId,unit:'米',consumption:'1'})),
   baseSizeTable:{unit:'cm',baseSize:'M',sizes:['M'],measurements:values.map(m=>({...m,pointId:randomUUID(),tolerance:'',method:''})),gradingNote:'TEST 本轮基码',templateRef:null},note:'TEST 实际纸样成果',basedOnFinalComment:null}});
  await send(workerTab,'/complete',{taskId:paper.taskId,attachmentIds:[],artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:'整款'},note:'TEST 原纸样完工'});
  const cutId=(await task('development_cutting')).taskId;
  if(cutFromTodo)await cutFromTodo(workerTab.page,cutId);
  else await send(workerTab,'/complete',{taskId:cutId,attachmentIds:[],note:'TEST 原裁板完工'});
  if(printing){
   const designer=h.f.people['sample-designer']!,resource={kind:'source' as const,id:sourceId},quote=new DigitalQuotationService(h.db,true);
   const row=(await quote.read(worker,resource)).rows.find(row=>row.name==='印花')!;
   await approveFixtureCraftPrice(quote,worker,await bindFixtureCraftApprover(h.f),resource,row.rowId,'3');
   const positioning=await task('development_positioning');
   if(positioning){
    const attachmentId=await h.f.image(designer);await execution.recordUploadPurpose(designer,sourceId,attachmentId,'定位图',positioning.taskId);
    await send(designerTab,'/technical/position',{taskId:positioning.taskId,artifactSetId:artifact.artifactSetId,artifactVersion:artifact.version,attachmentIds:[attachmentId],note:'TEST 本道实际定位'});
   }
   const dispatch=await task('development_craft_dispatch');
   await send(designerTab,'/route',{...routeBase,taskId:dispatch.taskId,craftExecution:'内部'});
   const print=await task('development_printing'),photo=await h.f.image(worker);
   await execution.recordUploadPurpose(worker,sourceId,photo,'工艺回样照片',print.taskId);
   await send(workerTab,'/route',{...routeBase,taskId:print.taskId,attachmentIds:[photo]});
   const review=await task('development_craft_confirmation'),sample=(await execution.read(designer,sourceId)).craftHandling?.find(row=>row.reviewTaskId===review.taskId);
   if(sample?.canConfirm){
    const current=await send(designerTab,'/craft-samples/confirm',{taskId:review.taskId,stepId:sample.stepId,sampleFactId:sample.sampleFactId,expectedDocumentVersion:doc.version});
    const receipt=(await execution.read(clerk,sourceId)).craftHandling!.find(row=>row.receiptTaskId===current.receiptTaskId)!;
    await execution.receiveCraftReworkSample(clerk,sourceId,{taskId:current.receiptTaskId,stepId:receipt.stepId,sampleFactId:receipt.sampleFactId,handoverFactId:receipt.handoverFactId!,note:'TEST 本人实收印花'},randomUUID());
   }else await send(designerTab,'/route',{...routeBase,taskId:review.taskId});
   const transfer=await task('development_sewing_transfer');
   if(transfer&&transfer.state!=='completed')await execution.route(clerk,sourceId,{...routeBase,result:'通过',taskId:transfer.taskId},randomUUID());
  }
  const sewing=await task('development_sewing');
  if(printing){
   const id=sewing.taskId,provider=new DigitalProductionNotificationService(h.db);
   const mine=async()=>(await provider.todos(worker)).filter(t=>t.todoId===id);
   expect(sewing.state).toBe('pending');
   expect(await mine()).toMatchObject([{taskTitle:'车板待接收',route:{entityId:id}}]);
   expect(await provider.todo(worker,id)).toMatchObject({taskTitle:'车板待接收'});
   const supervisor=h.f.people['pattern-room-supervisor']!;
   expect(await provider.todo(supervisor,id)).toBeNull();
   await expect(tasks.handover(supervisor,id,{note:''},randomUUID())).rejects.toMatchObject({statusCode:404});
   const board=await h.open(supervisor.actorId,1440,{},'/ui/digital-pattern-room');
   try{
    await board.page.locator('.pattern-task-card').filter({hasText:'待师傅接收'}).waitFor();
    const page=workerTab.page;
    await page.goto(h.base+'/ui/my-tasks');
    await page.getByText('车板待接收',{exact:true}).first().click();
    await page.waitForURL('**/*task='+id+'*');
    await page.getByText(/收到裁片后，由当前车板师傅在本任务确认接收/).first().waitFor();
    expect(await page.locator('input[name=note]').count()).toBe(0);
    const response=page.waitForResponse(r=>r.url().endsWith('/tasks/'+id+'/handover')&&r.request().method()==='POST');
    await page.getByRole('button',{name:'确认接收',exact:true}).click();
    expect((await response).status()).toBe(200);
    await page.getByText('实际接收已登记',{exact:true}).waitFor();
    const receipts=async()=>(await h.db.query(`SELECT event_id,occurred_at,actor_id FROM digital_production_task_events
     WHERE task_id=$1 AND event_kind='condition' AND payload->>'condition'='handover_received'`,[id])).rows;
    const first=await receipts();
    expect(first).toMatchObject([{actor_id:worker.actorId}]);
    // Another window has its own command key. The first receipt must remain authoritative.
    await tasks.handover(worker,id,{note:'TEST 车板实际收件'},randomUUID());
    expect(await receipts()).toEqual(first);
    expect(await task('development_sewing')).toMatchObject({taskId:id,state:'ready',enteredAt:sewing.enteredAt,dueAt:sewing.dueAt});
    expect(await mine()).toMatchObject([{taskTitle:'开发车板',route:{entityId:id}}]);
    await board.page.reload();
    await board.page.locator('.pattern-task-card').filter({hasText:'做车缝'}).waitFor();
    expect(await board.page.getByText('待师傅接收',{exact:true}).count()).toBe(0);
   }finally{await board.close();}
  }
  const photo=await h.f.image(worker);await execution.recordUploadPurpose(worker,sourceId,photo,'车板成果',sewing.taskId);
  await send(workerTab,'/route',{...routeBase,taskId:sewing.taskId,attachmentIds:[photo]});
  expect((await native.get(root,nativeLink.order_id)).status).toBe('pending_confirmation');
  return {tail:async()=>{
   const tail=await task('development_tail_check'),image=await h.f.image(inspector);
   await execution.recordUploadPurpose(inspector,sourceId,image,'尾查照片',tail.taskId);
   const tab=await h.open(inspector.actorId,1165,{},`/ui/digital-production?task=${tail.taskId}&taskView=handle`);
   try{await send(tab,'/route',{...routeBase,taskId:tail.taskId,attachmentIds:[image],measurements:values});}finally{await tab.close();}
  },handover:async()=>{
   await send(designerTab,'/route',{...routeBase,taskId:(await task('development_confirmation')).taskId});
   const state=await native.get(root,nativeLink.order_id);expect(state.status).toBe('completed');return state.currentRoundId;
  }};
 }finally{await workerTab.close();}
}
async function applyDraftTestMigrations(h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>,from:number){
 const migrationDir=releaseMigrations;
 const tail=(await readdir(migrationDir)).filter(m=>m.endsWith('.sql')&&Number(m.slice(0,4))>=from&&Number(m.slice(0,4))<=323).sort();
 expect(tail.at(-1)).toBe('0323_development_draft_discard_policy.sql');
 const db=await h.db.connect();
 try{
  await db.query('BEGIN');
  for(const migration of tail){
   const ddl=await readFile(new URL(migration,migrationDir),'utf8');
   await db.query(ddl);
   await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[migration.slice(0,-4),createHash('sha256').update(ddl).digest('hex')]);
  }
  await db.query('COMMIT');
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
async function inspectCreationControl(page:Page,selector:string){
 const session=await page.context().newCDPSession(page);
 try{
  await session.send('DOM.enable');await session.send('CSS.enable');
  const {root}=await session.send('DOM.getDocument');
  const {nodeId}=await session.send('DOM.querySelector',{nodeId:root.nodeId,selector});
  const [actual,values]=await Promise.all([session.send('CSS.getMatchedStylesForNode',{nodeId}),session.send('CSS.getComputedStyleForNode',{nodeId})]);
  const matched=actual.matchedCSSRules?.flatMap(rule=>rule.matchingSelectors.map(index=>rule.rule.selectorList.selectors[index]?.text))??[];
  expect(matched.some(text=>text?.includes('dx-production-refined')&&text.includes('.development-create-wizard'))).toBe(false);
  expect(matched.some(text=>text?.includes('.dx-doc-instruction')&&text.includes('[aria-invalid=true]'))).toBe(false);
  const computed=Object.fromEntries(values.computedStyle.filter(row=>['border-top-width','outline-style','box-shadow','opacity','cursor'].includes(row.name)).map(row=>[row.name,row.value]));
  const native=await page.locator(selector).evaluate(node=>({disabled:node.getAttribute('aria-disabled')??(node.hasAttribute('disabled')?'true':null),invalid:node.getAttribute('aria-invalid'),
   focused:document.activeElement===node,astryx:Boolean(node.closest('.dx-development-astryx-control,.astryx-selector'))}));
  expect(native.astryx).toBe(true);
  return {matched,computed,native};
 }finally{await session.detach();}
}
async function readLocalCreation(page:Page){
 return page.evaluate(()=>{
  const id=new URL(location.href).searchParams.get('creationDraft');
  for(const [key,value] of Object.entries(sessionStorage)){
   if(!key.startsWith('dx:development-creation:v1:'))continue;
   const wire=JSON.parse(value),active=wire.collectionVersion===1?wire.active:wire;
   if(active?.viewId===id)return active as CreationDraftRecord;
  }
  return null;
 });
}
async function expectDraftRows(page:Page,measurements:number,poColumns=1){
 expect(await page.getByText(/本页原草稿行身份不完整|本页草稿结构尚不能安全恢复/).count()).toBe(0);
 const snapshot=(await readLocalCreation(page))?.snapshot;
 expect(snapshot?.document.measurements).toHaveLength(measurements);
 expect(snapshot?.measurementIds).toHaveLength(measurements);
 expect(new Set(snapshot?.measurementIds).size).toBe(measurements);
 expect(snapshot?.poSizeIds).toHaveLength(poColumns);
 expect(new Set(snapshot?.poSizeIds).size).toBe(poColumns);
 return snapshot!;
}
async function openNewWizard(page:Page,label:'纯开发'|'已确认订单'|'预下单'='纯开发',garment:'上衣'|'裤子'='上衣',rush=false){
 await page.getByRole('button',{name:'新建开发订单',exact:true}).click();
 await chooseDevelopmentCreation(page,label,garment,rush);
}
async function changeGarment(page:Page,garment:'上衣'|'裤子',confirm?:boolean){
 const choice=page.getByRole('combobox',{name:/^衣类/});
 await choice.click();await page.getByRole('option',{name:garment==='上衣'?/^(上装|上衣)$/:/^(下装|裤子)$/}).click();
 if(confirm!==undefined){
  const warning=page.getByRole('alertdialog',{name:'更正衣类'});
  await warning.getByRole('button',{name:confirm?'确认更正':'取消',exact:true}).click();
  await warning.waitFor({state:'hidden'});
 }
}
async function fillRequiredWorkbenchSheet(page:Page){
 const styleName=page.getByRole('textbox',{name:/款式（品名）|款名（必填）/});
 const board=page.getByRole('combobox',{name:/^板类/});
 if(!await board.isVisible())return;
 if(await styleName.isVisible()&&!await styleName.inputValue())await styleName.fill('TEST 款名');
 expect(await page.locator('#development-workbench-brand').count()).toBe(0);
 for(const [prefix,prompt,option] of [[/^销售年份/,/请选择年份/,/^\d{4}/],[/^销售系列/,/请选择系列/,/^P/],[/^辅料是否需要对色/,/尚未确定/,/无需对色/]] as const){
  const select=page.getByRole('combobox',{name:prefix});
  if(await select.isVisible()&&prompt.test(await select.innerText())){
   await select.click();await page.getByRole('option',{name:option}).first().click();
  }
 }
 for(const [field,option] of [[board,'头版']] as const){
  if(!await field.isVisible())continue;
  if(await field.evaluate(el=>el instanceof HTMLSelectElement)){
   if(!await field.inputValue())await field.selectOption(option);
  }else if((await field.innerText()).trim()==='请选择'){
   await field.click();
   await page.getByRole('option',{name:option,exact:true}).click();
  }
 }
}
const fabricWidthField=(page:Page,category:'主布'|'配布')=>page.getByRole('region',{name:new RegExp(`^${category}(?: [A-Z])? \\d+$`)}).first();
async function fillOriginalFabricWidthSample(page:Page,category:'主布'|'配布',width:string,supplierOption?:string,added=false){
 const fabric=added?page.getByRole('region',{name:/^配布 \d+$/}).last():fabricWidthField(page,category);
 const input=(field:string)=>fabric.locator(`input[id$="-${field}"]`);
 await fabric.getByRole('combobox',{name:/面料类型/}).selectOption('梭织');
 await input('name').fill(`TEST 幅宽 ${category}`);
 await input('specification').fill('40支');
 await input('color').fill('黑');
 await input('quantity').fill('100');
 await input('composition').fill('棉');
 if(supplierOption){
  await fabric.getByRole('button',{name:/供应商$/}).click();
  await page.getByRole('button',{name:supplierOption,exact:true}).click();
 }else await input('supplier').fill('TEST 幅宽布行');
 const field=input('width');
 expect(await field.evaluate((el:HTMLInputElement)=>el.required||el.getAttribute('aria-required')==='true')).toBe(false);
 if(width)await field.fill(width);
 expect(await field.inputValue()).toBe(width);
 // Setting the supplier or material identity above clears the old price by design.
 await input('unitPrice').fill('1');
 return fabric;
}
async function fillRequiredCraft(page:Page){
 const needs=page.getByRole('group',{name:/^是否需要加工工艺/});
 if(await needs.isVisible()){
  if(!await needs.getByRole('button',{pressed:true}).count())await needs.getByRole('button',{name:'不需要',exact:true}).click();
  return;
 }
 const noCraft=page.getByRole('checkbox',{name:'无加工工艺'});
 if(await noCraft.isVisible())await noCraft.check();
 else {
  const craft=page.getByRole('combobox',{name:'工艺',exact:true});
  if(!await craft.isVisible())return;
  if(await craft.evaluate(element=>element.tagName==='SELECT')){if(!await craft.inputValue())await craft.selectOption('无');}
  else if((await craft.innerText()).trim()==='选择加工类型'){await craft.press('Enter');await page.getByRole('option',{name:'无',exact:true}).click();}
 }
}
async function wizardNext(page:Page,{fillRequirements=true}={}){
 await fillRequiredWorkbenchSheet(page);
 await fillRequiredCraft(page);
 const category=page.locator('.development-pattern-preparation [aria-haspopup="listbox"]').filter({visible:true});
 if(fillRequirements&&await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).isVisible()
    &&await category.isVisible()){
  const boardCount=page.getByRole('textbox',{name:'本轮打板数量',exact:true});
  if(await boardCount.count()){if(!await boardCount.inputValue())await boardCount.fill('1');}
  else{
   const making=page.getByRole('table',{name:'颜色尺码与制作件数',exact:true});
   if(!await making.getByRole('spinbutton').count())await page.getByRole('button',{name:'添加颜色尺码行',exact:true}).click();
   if(!await making.getByRole('textbox',{name:'第 1 行 颜色',exact:true}).inputValue()){
    await making.getByRole('textbox',{name:'第 1 行 颜色',exact:true}).fill('黑');
    await making.getByRole('textbox',{name:'第 1 行 尺码',exact:true}).fill('M');
    await making.getByRole('spinbutton',{name:'第 1 行 件数',exact:true}).fill('1');
   }
  }
  if(!(await page.getByText(/^执行单价：/).count())){
   await category.click();
   await page.getByRole('listbox').getByRole('option').filter({hasNotText:/^请选择$/}).first().click();
   await page.getByText(/^执行单价：/).waitFor();
  }
 }
 await page.getByRole('button',{name:'下一步',exact:true}).click();
}

(url?describe:describe.skip)('C2 G2 numbered preorder native entry',()=>{
 it('keeps a lost numbered reservation out of ordinary deletion and recovers the same source by the original key',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-ui01-numbered-lost-')),{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true,orderTimeModel:true});
  try{
   await prepareRewashSettings(h.f);
   const actor=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true);
   const style='TEST-UNRELATED-'+randomUUID(),temporary='TEST-LOST-'+randomUUID();
   await identity.createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:null},randomUUID(),true);
   const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
   try{
    const page=tab.page,path='/api/digital-production/sources/numbered-drafts',target='**'+path;
    await openNewWizard(page,'预下单');
    await page.getByRole('textbox',{name:'代用款号（选填）',exact:true}).fill(temporary);
    let created='',key='';
    await page.route(target,async route=>{
     const request=route.request();if(request.method()!=='POST'){await route.continue();return;}
     key=request.headers()['idempotency-key']!;
     const response=await route.fetch();expect(response.status(),await response.text()).toBe(200);
     created=(await response.json()).sourceId;
     await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_UI01_LOST_NUMBER_ACK',message:'TEST 已预留，回执丢失'}})});
    });
    await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'提交结果待核对'}).waitFor();
    await page.reload();
    await page.getByRole('heading',{name:'原创建提交结果待核对',exact:true}).waitFor();
    expect(created).toBeTruthy();expect(key).toBeTruthy();
    await page.unroute(target);
    const receiptTarget='**'+path+'/receipt';
    await page.route(receiptTarget,route=>route.abort('failed'));
    await page.getByRole('button',{name:'返回列表并保留资料',exact:true}).click();
    const box=page.getByRole('region',{name:'开发草稿箱',exact:true});
    await box.getByRole('button',{name:`删除草稿 ${style}`,exact:true}).waitFor();
    expect(await box.getByRole('button',{name:`删除草稿 ${temporary}`,exact:true}).count()).toBe(0);
    const server=await page.request.get(h.base+'/api/digital-production/sources/drafts');
    expect(await server.json()).toMatchObject({items:expect.arrayContaining([expect.objectContaining({sourceId:created,temporaryStyleNo:temporary,numbered:true,ownedByRequester:true})])});
    await page.unroute(receiptTarget);
    const background=page.waitForResponse(r=>r.url().endsWith(path+'/receipt')&&r.ok());
    await page.reload();
    expect(await (await background).json()).toMatchObject({sourceId:created});
    await box.getByRole('button',{name:`删除草稿 ${style}`,exact:true}).waitFor();
    expect(await box.getByRole('button',{name:`删除草稿 ${temporary}`,exact:true}).count()).toBe(0);
    await page.getByRole('region',{name:'原提交结果待核对',exact:true}).getByRole('button',{name:'核对原创建提交结果',exact:true}).click();
    const receipt=page.waitForResponse(r=>r.url().endsWith(path+'/receipt')&&r.ok());
    await page.getByRole('button',{name:'查上次结果',exact:true}).click();
    expect(await (await receipt).json()).toMatchObject({sourceId:created});
    const alternate=page.getByRole('textbox',{name:'代用款号（选填）',exact:true});
    await alternate.waitFor();expect(await alternate.inputValue()).toBe(temporary);
    const actual=h.requests.filter(row=>row.session===tab.session&&row.path===path&&row.method==='POST');
    expect(actual).toHaveLength(1);expect(actual[0]?.key).toBe(key);
    expect((await h.db.query('SELECT 1 FROM digital_development_draft_discards WHERE source_id=$1',[created])).rowCount).toBe(0);
   }catch(error){await writeFile(join(h.evidence,'ui01-lost-number-browser.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 });
 it('resumes an unnumbered draft, recovers preorder publication and formally confirms the same numbered source',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-c2-numbered-preorder-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,orderTimeModel:true,workbenchNumberedCreation:true,indexedJourneys:true});
  try{
   await prepareRewashSettings(h.f);
   const actor=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true);
   await h.db.query("INSERT INTO digital_production_customers(code,name,product_groups) VALUES('DRAFTBRANDA','TEST 原品牌 A',ARRAY['男装','女装','男童','女童'])");
   const supplier=await h.f.access.createSupplier(h.f.root,CreateSupplierSchema.parse({supplierCode:'TEST-C2-FABRIC',supplierName:'TEST G2 供应商',supplierType:'fabric',changeReason:'TEST C2 原目录取值'}));
   const otherSupplier=await h.f.access.createSupplier(h.f.root,CreateSupplierSchema.parse({supplierCode:'TEST-C2-OTHER',supplierName:'TEST G2 供应商其他类别',supplierType:'other',changeReason:'TEST C2 不得跨目录'}));
   await h.f.access.createSupplier(h.f.root,CreateSupplierSchema.parse({supplierCode:'TEST-C2-STOPPED',supplierName:'TEST G2 供应商已停用',supplierType:'fabric',active:false,changeReason:'TEST C2 不得新选停用档案'}));
   const settings=await identity.orderNumberSettings(h.f.root);
   await identity.saveOrderNumberSettings(h.f.root,{...settings.values,expectedVersion:settings.version,designers:[{userId:actor.actorId,code:'LH'}]},randomUUID());
   const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
   try{
    const page=tab.page;
    await openNewWizard(page,'预下单','上衣',true);
    expect(await page.getByRole('group',{name:/^是否需要加工工艺/}).count()).toBe(0);
    const code=page.getByRole('textbox',{name:'订单ID',exact:true});
    await code.waitFor();expect(await code.inputValue()).toBe('待生成');
    expect(await code.evaluate(node=>(node as HTMLInputElement).readOnly)).toBe(true);
    await page.getByRole('textbox',{name:/^款式（品名）/}).fill('TEST 预下单品名');
    await page.locator('#development-create-customer').getByRole('button',{name:/^客户/}).click();
    await page.getByRole('listbox',{name:'客户',exact:true}).getByRole('option',{name:/^DRAFTBRANDA ·/}).click();
    expect(await page.getByRole('textbox',{name:/^品牌/}).count()).toBe(0);
    expect(await page.getByRole('combobox',{name:/^板类/}).count()).toBe(0);
    const reservedResponse=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/sources/numbered-drafts'));
    const savedResponse=page.waitForResponse(r=>r.request().method()==='PUT'&&/\/sources\/[a-f0-9-]+\/development$/.test(new URL(r.url()).pathname));
    await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).click();
    const reserved=await reservedResponse;expect(reserved.status(),await reserved.text()).toBe(200);
    const {sourceId,orderNumber}=await reserved.json();expect(orderNumber).toBeNull();
    const businessList=async(view?:'preorder'|'ordered',search=sourceId)=>{
     const url=new URL(`/api/digital-production/workspaces/designer?layout=workbench&search=${encodeURIComponent(search)}${view?`&businessView=${view}`:''}`,page.url());
     const response=await page.request.get(url.href);expect(response.status(),await response.text()).toBe(200);return response.json();
    };
    const saved=await savedResponse;expect(saved.status(),await saved.text()).toBe(200);
    const originalDraft=await saved.json();
    expect(originalDraft).toMatchObject({sourceId,firstPublishNumbering:true,customerCode:null,document:{workbenchSheet:{brand:'TEST 原品牌 A'},customerOrderDraft:{order:{customerCode:'DRAFTBRANDA'}}}});
    await page.getByText(/^开发资料与订购草稿已保存/).waitFor();
    expect((await identity.developmentDrafts(actor,1,'')).items).toEqual(expect.arrayContaining([
     expect.objectContaining({sourceId,kind:'preorder',canDiscard:true}),
    ]));
    expect((await identity.developmentDrafts(actor,1,'',false,'followup')).items.map(item=>item.sourceId)).not.toContain(sourceId);
    expect((await businessList()).businessCounts).toEqual({pure:0,preorder:0,ordered:0,handover:0});
    expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
    expect((await h.db.query('SELECT 1 FROM digital_development_preorder_publications WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    await page.reload();await code.waitFor();expect(await code.inputValue()).toBe('待生成');
    await page.locator('#development-create-customer').getByRole('button',{name:/^客户/}).click();
    await page.getByRole('listbox',{name:'客户',exact:true}).getByRole('option',{name:/^PD ·/}).click();
    await page.getByRole('combobox',{name:/^销售年份/}).click();await page.getByRole('option',{name:/^\d{4}(?:\s|$)/}).first().click();
    await page.getByRole('combobox',{name:/^销售系列/}).click();await page.getByRole('option',{name:/^P02 ·/}).click();
    expect(await page.getByRole('textbox',{name:/单件用量|材料标记/}).count()).toBe(0);
    await page.getByRole('combobox',{name:/^辅料是否需要对色/}).click();
    await page.getByRole('option',{name:'无需对色（B路线）',exact:true}).click();
    const fabric=page.locator('.development-material-inline-row').first();
    await fabric.locator('input[id$="-color"]').fill('黑');
    await fabric.getByRole('combobox',{name:/面料类型/}).selectOption('梭织');
    await fabric.locator('input[id$="-name"]').fill('TEST G2 真实面料');
    await page.getByRole('textbox',{name:/^主布(?: A)? 规格/}).fill('TEST G2 原规格');
    await page.locator('.development-material-inline-row').first().locator('input[id$="-quantity"]').fill('500 米');
    const forbiddenSelection=await page.evaluate(async({id,reference})=>{
     const path=`/api/digital-production/sources/${id}/development`;
     const {version,document}=await (await fetch(path)).json();
     Object.assign(document.materials[0],{supplier:'TEST G2 供应商其他类别',supplierReference:reference});
     return (await fetch(path,{method:'PUT',headers:{'content-type':'application/json','idempotency-key':'test-c2-other-supplier'},body:JSON.stringify({expectedVersion:version,document})})).status;
    },{id:sourceId,reference:otherSupplier});
    expect(forbiddenSelection).toBe(409);
    const readSuppliers=page.waitForResponse(r=>r.ok()&&r.url().includes('/development/material-suppliers?'));
    await page.getByRole('button',{name:/^主布(?: A)? 供应商$/}).click();
    const supplierOptions=await (await readSuppliers).json();
    expect(supplierOptions.items).toContainEqual({...supplier,code:'TEST-C2-FABRIC',name:'TEST G2 供应商'});
    const supplierCodes=supplierOptions.items.map((option:{code:string})=>option.code);
    expect(supplierCodes).not.toContain('TEST-C2-OTHER');
    expect(supplierCodes).not.toContain('TEST-C2-STOPPED');
    await page.getByRole('button',{name:'TEST G2 供应商 · TEST-C2-FABRIC',exact:true}).click();
    await fabric.locator('input[id$="-quantity"]').fill('100');
    await fabric.locator('input[id$="-unitPrice"]').fill('11');
    const total=fabric.locator('[data-material-total]');
    await total.filter({hasText:'1100 元'}).waitFor();
    const style=await total.evaluate(el=>({color:getComputedStyle(el).color,weight:getComputedStyle(el).fontWeight}));
    const rgb=style.color.match(/\d+/g)!.map(Number);
    expect(rgb[1]).toBeGreaterThan(rgb[0]!);expect(Number(style.weight)).toBeGreaterThanOrEqual(700);
    await fabric.locator('input[id$="-quantity"]').fill('500 米');
    await page.getByRole('textbox',{name:/^主布(?: A)? 单价/}).fill('0.35');
    await page.locator('[data-material-total]').filter({hasText:'175 元'}).waitFor();
    const aux=page.locator('#development-preorder-auxiliary');
    await aux.getByRole('button',{name:/添加辅料/}).click();
    await aux.getByRole('textbox',{name:/^辅料 品名/}).fill('TEST G2 辅料计划');
    await aux.getByRole('combobox',{name:/^辅料 已有实物/}).click();
    await page.getByRole('option',{name:'否',exact:true}).click();
    await aux.locator('input[id$="-quantity"]').fill('2');
    expect(await aux.getByRole('textbox',{name:/款式颜色/}).count()).toBe(0);
    await aux.locator('input[id$="-color"]').fill('银色');
    await aux.getByRole('combobox',{name:/单位/}).click();
    await page.getByRole('option',{name:'个',exact:true}).click();
    await aux.getByRole('button',{name:'辅料 供应商',exact:true}).click();
    await page.getByRole('button',{name:'TEST G2 供应商 · TEST-C2-FABRIC',exact:true}).click();
    await aux.locator('input[id$="-unitPrice"]').fill('0.8');
    const planned=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/development`));
    await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).click();
    const planResponse=await planned;expect(planResponse.status(),await planResponse.text()).toBe(200);
    const {version:planVersion,document:planDocument}=await planResponse.json();
    const finalBrand=(await h.db.query("SELECT name FROM digital_production_customers WHERE code='PD'")).rows[0]!.name;
    expect(planVersion).toBeGreaterThan(originalDraft.version);
    expect(planDocument).toMatchObject({workbenchSheet:{brand:finalBrand,styleName:'TEST 预下单品名'},customerOrderDraft:{order:{customerCode:'PD',designStyleNo:'',primaryMerchandiserId:h.f.people.merchandiser!.actorId}}});
    expect(await code.inputValue()).toBe('待生成');
    const older=await page.request.put(h.base+`/api/digital-production/sources/${sourceId}/development`,{headers:{'idempotency-key':'test-c2-old-a-version'},data:{expectedVersion:originalDraft.version,document:originalDraft.document}});
    expect(older.status()).toBe(409);
    expect((await h.db.query('SELECT design_style_no,customer_code FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows)
      .toEqual([{design_style_no:null,customer_code:null}]);
    expect((await h.db.query('SELECT 1 FROM digital_order_number_claims WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    const auxPlan=planDocument.materials.find((item:{category:string})=>item.category==='辅料');
    expect(auxPlan).toMatchObject({designerHasMaterial:false,available:false,expectedDate:null});
    const route=`/api/digital-production/sources/${sourceId}/development/publish-preorder`,attempts:string[]=[];
    const incomplete=await page.evaluate(async({url,version})=>{
     const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json','idempotency-key':'test-c2-aux-plan-no-date'},body:JSON.stringify({expectedVersion:version})});
     return {status:response.status,text:await response.text()};
    },{url:route,version:planVersion});
    expect(incomplete.status).toBe(400);
    expect(JSON.parse(incomplete.text)).toMatchObject({error:{code:'VALIDATION_ERROR',message:expect.stringContaining('辅料选择了没有实物，请填写预计日期')}});
    expect(JSON.parse(incomplete.text).error.message).not.toContain('幅宽');
    expect((await h.db.query('SELECT 1 FROM digital_development_preorder_publications WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    const width=fabric.locator('input[id$="-width"]');
    expect(await width.inputValue()).toBe('');
    expect(await width.evaluate((el:HTMLInputElement)=>el.required||el.getAttribute('aria-required')==='true')).toBe(false);
    await width.fill('150 cm');
    const widthSaved=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/development`));
    await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).click();
    const withWidth=await widthSaved;
    expect(withWidth.status(),await withWidth.text()).toBe(200);
    const persistedWidth=await withWidth.json();
    expect(persistedWidth.document.materials[0].width).toBe('150 cm');
    await expect.poll(async()=>(await readLocalCreation(page))?.version).toBe(persistedWidth.version);
    await page.reload();
    await width.waitFor();
    expect(await width.inputValue()).toBe('150 cm');
    await width.clear();
    // Keep the real early arrival premise so publication does not need a time exception.
    await aux.locator(`#development-${auxPlan.materialId}-expectedDate`).fill('2027-01-06');
    await page.route('**'+route,async intercepted=>{
     attempts.push(intercepted.request().headers()['idempotency-key']??'');
     const response=await intercepted.fetch();
     if(response.ok())await intercepted.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_G2_LOST_ACK',message:'TEST 真实发布后回执丢失'}})});
     else await intercepted.fulfill({response});
    });
    const model=async()=>(await h.db.query(`SELECT m.selection_json->>'version' AS version,
     m.selection_integrity = md5(m.selection_json::text||m.selection_fingerprint) AS valid,
     m.source_version=m.applied_source_version AS applied,
     (SELECT count(*)::int FROM jsonb_array_elements(m.selection_json->'frames') f WHERE (f->>'from')::timestamptz<=clock_timestamp()) AS frames,
     EXISTS(SELECT 1 FROM digital_journey_fact_changes c WHERE c.resource_kind=m.resource_kind AND c.resource_id=m.resource_id) AS dirty,
     (SELECT error_code FROM digital_journey_fact_retries r WHERE r.resource_kind=m.resource_kind AND r.resource_id=m.resource_id) AS retry
     FROM digital_journey_fact_models m WHERE resource_kind='source' AND resource_id=$1`,[sourceId])).rows[0];
    expect(await model()).toBeUndefined();
    await page.getByRole('button',{name:'发布预下单',exact:true}).click();
    await page.getByText(/预下单发布结果尚未确定/).waitFor();
    expect(attempts).toHaveLength(1);
    const published=(await h.db.query('SELECT source_id,document_version,recipient_id,document FROM digital_development_preorder_publications WHERE source_id=$1',[sourceId])).rows;
    expect(published).toMatchObject([{source_id:sourceId,recipient_id:h.f.people.merchandiser!.actorId}]);
    const issuedAtPublication=(await h.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0]?.design_style_no;
    expect(published[0]!.document).toMatchObject({workbenchSheet:{brand:finalBrand},customerOrderDraft:{order:{designStyleNo:issuedAtPublication,customerCode:'PD'}}});
    await expect.poll(model,{timeout:30_000}).toMatchObject({version:'journey-selection-v2',valid:true,applied:true,frames:expect.any(Number),dirty:false,retry:null});
    const derived=await model(),visible=await businessList('preorder',issuedAtPublication);
    expect(derived.frames).toBeGreaterThan(0);
    await writeFile(join(evidence,'indexed-preorder-first-publication.json'),JSON.stringify({sourceId,issued:issuedAtPublication,mode:'indexed',derived,visible},null,2));
    expect(visible).toMatchObject({total:1,businessCounts:{pure:0,preorder:1,ordered:0,handover:0},items:[{journey:{sourceId},business:{kind:'preorder'}}]});
    expect(visible.freshness).toBeUndefined();
    expect(published[0]!.document.materials[0]).toMatchObject({width:'',supplier:'TEST G2 供应商',supplierReference:supplier,lineTotal:'175'});
    expect(published[0]!.document.materials.find((item:{category:string})=>item.category==='辅料')).toMatchObject({designerHasMaterial:false,available:false,expectedDate:'2027-01-06'});
    await page.reload();await page.getByRole('heading',{name:'原创建提交结果待核对',exact:true}).waitFor();
    const receipt=page.waitForResponse(r=>r.ok()&&r.url().includes('/submission-receipt?operation=publish_preorder'));
    await page.getByRole('button',{name:'查上次结果',exact:true}).click();
    expect(await (await receipt).json()).toMatchObject({status:'completed',operation:'publish_preorder',sourceId,documentVersion:published[0]!.document_version});
    await page.waitForURL(u=>u.searchParams.get('development')===sourceId);
    expect(attempts).toHaveLength(1);
    expect(h.requests.filter(row=>row.session===tab.session&&row.method==='POST'&&row.path.endsWith('/sources/numbered-drafts'))).toHaveLength(1);
    const issued=(await h.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0]?.design_style_no;
    expect(issued).toMatch(/^PDMLH\d{4}P02-\d+$/);
    for(const bucket of ['drafts','followup'] as const)
     expect(await identity.developmentDrafts(actor,1,issued,false,bucket)).toMatchObject({items:[],total:0});
    expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
    expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    const handover=(await h.db.query(`SELECT record_id,version,occurred_at FROM digital_preparation_material_versions WHERE resource_kind='source' AND resource_id=$1 AND kind='design_handover'`,[sourceId])).rows;
    expect(handover).toHaveLength(1);
    const warehouse=h.f.people.warehouse!,merch=h.f.people.merchandiser!,preparation=new ProductionReadinessService(h.db);
    const receivingSource={kind:'source' as const,id:sourceId},material=published[0]!.document.materials[0];
    await preparation.assign(h.f.root,receivingSource,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,
     colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST original warehouse for published X2 preorder'},randomUUID());
    const plan=(await preparation.read(merch,receivingSource)).purchasePlan!;
    const advance=await preparation.advance(merch,receivingSource,{basis:plan.basis,reason:'TEST 原预下单首次备料',
     rows:[{materialId:material.materialId,quantity:'500'}]},randomUUID());
    const finance=new FinanceCostReviews(h.db,true);
    expect(await finance.decideAdvance(h.f.root,advance.purchasePlan!.requests[0]!.id,{action:'approve'})).toMatchObject({status:'approved'});
    const procurement=await h.open(merch.actorId,1165,{},'/ui/my-tasks?q='+encodeURIComponent(issued));
    const purchase=await (async()=>{
     try{
      const task=procurement.page.locator('a.my-todo-row').filter({hasText:'投面辅料'});await task.waitFor();expect(await task.count()).toBe(1);
      await task.click();await procurement.page.waitForURL(address=>address.searchParams.get('materialSource')===sourceId);
      const form=procurement.page.getByRole('group',{name:'投面辅料',exact:true});
      expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
      await form.getByLabel(material.name+' · 本次采购量',{exact:true}).fill('500');
      await form.getByLabel('本次情况 / 订正原因').fill('TEST 由原跟单入口实际投料500米');
      const receipt=procurement.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/sources/${sourceId}/production-readiness/materials`));
      const postedAt=Date.now();
      await form.getByRole('button',{name:'登记本次投料'}).click();
      const response=await receipt;expect(response.status(),await response.text()).toBe(200);
      const initial:Awaited<ReturnType<ProductionReadinessService['read']>>=await response.json();
      const result=initial.facts.find(fact=>fact.kind==='material_investment')!;
      expect(response.request().postDataJSON()).not.toHaveProperty('occurredAt');
      expectSubmittedBetween(result.occurredAt,postedAt);
      expect(result).toMatchObject({version:1,recordedBy:merch.actorId,quantities:[{materialId:material.materialId,quantity:500,unit:'米'}]});
      return result;
     }finally{await procurement.close();}
    })();
    const purchaseSnapshot=async()=>(await h.db.query(`SELECT record_id,version,occurred_at,body FROM digital_preparation_material_versions
      WHERE resource_id=$1 AND kind='material_investment' ORDER BY version`,[sourceId])).rows;
    const originalPurchase=await purchaseSnapshot();
    expect(originalPurchase[0].occurred_at.toISOString()).toBe(purchase.occurredAt);
    await expect.poll(()=>businessList('preorder',issued),{timeout:30_000}).toMatchObject({total:1,items:[{journey:{sourceId}}]});
    const cockpit=async(scope:'production'|'development')=>{
     const response=await page.request.get(h.base+'/api/digital-production/journeys?'+new URLSearchParams({scope,search:issued}));
     expect(response.status(),await response.text()).toBe(200);return response.json();
    };
    expect(await cockpit('development')).toMatchObject({total:1,items:[{sourceId,orderId:null}]});
    expect(await cockpit('production')).toMatchObject({total:0,items:[]});
    // Perturb only the isolated read model, after proving it was built by the
    // background worker. A valid publication must not hide real corruption.
    const projection=(await h.db.query("UPDATE digital_journey_fact_models SET selection_integrity=repeat('0',32),selection_full_integrity=repeat('0',32) WHERE resource_kind='source' AND resource_id=$1 RETURNING resource_id",[sourceId])).rows;
    expect(projection).toHaveLength(1);
    try{
     expect(await businessList('preorder',issued)).toMatchObject({total:null,items:[],freshness:{failed:1}});
     expect(await businessList('ordered',issued)).toMatchObject({total:0,items:[]});
     const developed=await cockpit('development'),bulk=await cockpit('production');
     expect(developed).toMatchObject({total:null,summary:null,freshness:{failed:1}});
     expect(bulk).toMatchObject({total:0,summary:{all:0},items:[]});
     expect(bulk.freshness).toBeUndefined();expect(bulk.scopeCounts).toBeUndefined();
    }finally{await h.db.query("UPDATE digital_journey_fact_models SET selection_integrity=md5(selection_json::text||selection_fingerprint),selection_full_integrity=md5(selection_full_json::text||selection_fingerprint) WHERE resource_kind='source' AND resource_id=$1",[sourceId]);}
    const receiving=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive');
    try{
     await receiving.page.getByRole('heading',{name:'仓库中心',exact:true}).waitFor();
     const queue=receiving.page.getByRole('region',{name:'待收料',exact:true});
     await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料',exact:true}).fill(issued);
     await queue.getByRole('button',{name:'搜索',exact:true}).click();
     const open=queue.getByRole('link',{name:'实际收料',exact:true});
     await queue.getByRole('row').filter({has:receiving.page.getByRole('link',{name:'实际收料',exact:true})}).getByText('急单',{exact:true}).waitFor();
     const requested=new URL((await open.getAttribute('href'))!,receiving.page.url()).searchParams;
     expect(requested.get('materialSource')).toBe(sourceId);
     expect(requested.get('warehouseMaterial')).toBe(material.materialId);
     await open.click();
     const work=receiving.page.getByRole('region',{name:'仓库实际收料',exact:true});
     await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill('12');
     expect(await work.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
     await work.getByRole('textbox',{name:'收料说明（选填）',exact:true}).fill('TEST signed browser registers the first warehouse batch');
     await selectReceiptImage(receiving.page,h);
     const target=`/sources/${sourceId}/production-readiness/warehouse-receipts`,receiptKeys:string[]=[],requests:Record<string,unknown>[]=[];
     await receiving.page.route(url=>url.pathname.endsWith(target),async route=>{
      receiptKeys.push(route.request().headers()['idempotency-key']??'');
      requests.push(route.request().postDataJSON());
      if(receiptKeys.length===1){
       const result=await route.fetch();expect(result.status()).toBe(200);
       await route.abort('failed');
      }else await route.continue();
     });
     const receiptTimes=async()=>(await h.db.query<{occurred_at:Date}>(`SELECT occurred_at FROM digital_preparation_material_versions
       WHERE resource_id=$1 AND kind='fabric_receipt'`,[sourceId])).rows.map(row=>row.occurred_at.toISOString());
     const postedAt=Date.now();
     await work.getByRole('button',{name:'保存实际收料',exact:true}).click();
     const retry=work.getByRole('button',{name:'核对并重试原提交',exact:true});
     // The retry control can already be mounted (disabled) while the first POST is in flight.
     await work.getByText('结果待核对。请重试原提交，别另记一笔。',{exact:true}).waitFor();
     await retry.click({trial:true});
     const committed=await receiptTimes();
     expect(committed).toHaveLength(1);
     expectSubmittedBetween(committed[0],postedAt);
     expect(await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).inputValue()).toBe('12');
     await retry.click();
     await work.getByText(/已实收：12 米/).waitFor();
     expect(receiptKeys).toHaveLength(2);expect(receiptKeys[0]).toBeTruthy();expect(receiptKeys[1]).toBe(receiptKeys[0]);
     expect(requests[0]).not.toHaveProperty('occurredAt');
     expect(requests[1]).toEqual(requests[0]);
     expect(await receiptTimes()).toEqual(committed);
     expect(await work.getByText(/采购待收：488/).isVisible()).toBe(true);
     await receiving.page.setViewportSize({width:390,height:747});
     expect(await receiving.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
     await receiving.page.screenshot({path:join(evidence,'x3-warehouse-receipt-native-390.png'),fullPage:true});
     await work.getByRole('button',{name:'返回来源',exact:true}).click();
     await queue.getByText(/500 米 \/ 12 米 \/ 488 米/).waitFor();
     expect(new URL(receiving.page.url()).searchParams.get('search')).toBe(issued);
     expect(await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料',exact:true}).inputValue()).toBe(issued);
    }finally{await receiving.close();}
    expect((await h.db.query("SELECT count(*)::int AS n FROM digital_preparation_material_versions WHERE resource_id=$1 AND kind='fabric_receipt'",[sourceId])).rows[0]?.n).toBe(1);
    expect(await orderTimeCreated(h.db,receivingSource)).toBeNull();

    // Use the original deep link with an unavailable workspace list. Only
    // that read is faulted; the original sheet and writes remain native.
    let failedList=false;
    await page.route('**/api/digital-production/workspaces/designer?*',async route=>{
     failedList=true;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_LIST_UNAVAILABLE',message:'TEST 列表读取中断'}})});
    });
    await page.goto(h.base+'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
    await expect.poll(()=>failedList,{timeout:15000}).toBe(true);
    const summary=page.locator('header.designer-order-identity');
    await summary.getByText('当前状态 · 预下单',{exact:true}).waitFor();
    await summary.getByRole('button',{name:'客户确认下单',exact:true}).click();
    const formalForm=page.getByRole('region',{name:'客户评语',exact:true});
    await formalForm.getByRole('button',{name:'确认下单',exact:true}).waitFor();
    expect(await formalForm.getByRole('textbox',{name:'订单ID',exact:true}).inputValue()).toBe(issued);
    await formalForm.getByRole('textbox',{name:'PO 1 正式款号 / PO',exact:true}).fill(`${issued}-01`);
    await formalForm.getByRole('textbox',{name:'PO 1 颜色',exact:true}).fill('黑');
    await formalForm.getByRole('textbox',{name:'尺码列 1',exact:true}).fill('M');
    await formalForm.getByRole('textbox',{name:'PO 1 订购数量 1',exact:true}).fill('2');
    await formalForm.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).selectOption('known');
    expect(await formalForm.getByRole('combobox',{name:'大货是否预缩',exact:true}).count()).toBe(0);
    await formalForm.getByLabel('辅料是否需要对色',{exact:true}).selectOption('no');
    const originalPoDate=formalForm.locator('#development-po-date-1');
    await originalPoDate.fill('');
    await formalForm.getByRole('button',{name:'确认下单',exact:true}).click();
    const dateMissing=formalForm.getByRole('alert').filter({hasText:/PO 1.*请填写有效的客户交期/});
    await dateMissing.waitFor();
    expect(h.requests.some(request=>request.session===tab.session&&request.method==='POST'&&request.path.endsWith(`/sources/${sourceId}/confirm`))).toBe(false);
    await dateMissing.getByRole('button',{name:/定位需核实字段/}).click();
    await expect.poll(()=>originalPoDate.evaluate(node=>node===document.activeElement)).toBe(true);
    await originalPoDate.fill('2027-04-30');
    const confirmation=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/confirm`));
    await formalForm.getByRole('button',{name:'确认下单',exact:true}).click();
    const formal=await confirmation;expect(formal.status(),await formal.text()).toBe(200);
    const {productionOrderId}=await formal.json();
    await expect.poll(()=>businessList('ordered',issued),{timeout:30_000}).toMatchObject({total:1,businessCounts:{pure:0,preorder:0,ordered:1,handover:0},
      items:[{journey:{sourceId,orderId:productionOrderId},business:{kind:'ordered'}}]});
    expect(await businessList('preorder',issued)).toMatchObject({total:0,items:[]});
    const effective=await preparation.read(merch,{kind:'order',id:productionOrderId});
    expect(effective.facts).toEqual(expect.arrayContaining([expect.objectContaining({kind:'material_investment',valid:true,
      recordId:purchase.recordId,version:purchase.version,occurredAt:purchase.occurredAt,quantities:purchase.quantities})]));
    expect(await purchaseSnapshot()).toEqual(originalPurchase);
    expect((await h.db.query("SELECT 1 FROM digital_preparation_material_versions WHERE resource_id=$1 AND kind='material_investment'",[productionOrderId])).rowCount).toBe(0);
    expect((await h.db.query('SELECT production_order_id,design_style_no FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows).toEqual([{production_order_id:productionOrderId,design_style_no:issued}]);
    expect(await orderTimeCreated(h.db,{kind:'order',id:productionOrderId})).toBeTruthy();
    // The formal mother's own missing/invalid clock stays a failure even
    // though the same authorized source still has a valid preorder receipt.
    const clock=(await h.db.query("SELECT created_business_time FROM digital_order_time_subjects WHERE production_order_id=$1",[productionOrderId])).rows[0]!.created_business_time;
    await h.db.query("UPDATE digital_order_time_subjects SET created_business_time='{}' WHERE production_order_id=$1",[productionOrderId]);
    try{expect(await businessList('ordered',issued)).toMatchObject({total:null,items:[],freshness:{failed:1}});}
    finally{await h.db.query('UPDATE digital_order_time_subjects SET created_business_time=$2 WHERE production_order_id=$1',[productionOrderId,clock]);}
    await expect.poll(()=>businessList('ordered',issued),{timeout:30_000}).toMatchObject({total:1});
    expect((await h.db.query(`SELECT record_id,version,occurred_at FROM digital_preparation_material_versions WHERE resource_kind='source' AND resource_id=$1 AND kind='design_handover'`,[sourceId])).rows).toEqual(handover);
    const inherited=await h.open(warehouse.actorId,1165,{},`/ui/digital-production?workspace=warehouse&tab=receive&search=${encodeURIComponent(issued)}`);
    try{
     const queue=inherited.page.getByRole('region',{name:'待收料',exact:true});
     await queue.getByText(/500 米 \/ 12 米 \/ 488 米/).waitFor();
     const links=queue.getByRole('link',{name:'实际收料',exact:true});
     expect(await links.count()).toBe(1);
     const exact=new URL((await links.getAttribute('href'))!,inherited.page.url()).searchParams;
     expect(exact.get('materialOrder')).toBe(productionOrderId);
     expect(exact.has('materialSource')).toBe(false);
     await links.click();
     const formalReceipt=inherited.page.getByRole('region',{name:'仓库实际收料',exact:true});
     await formalReceipt.getByText(/已实收：12 米/).waitFor();
     expect((await h.db.query("SELECT resource_id,version FROM digital_preparation_material_versions WHERE resource_id=ANY($1::uuid[]) AND kind='fabric_receipt'",[[sourceId,productionOrderId]])).rows).toEqual([{resource_id:sourceId,version:1}]);
     await formalReceipt.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill('488');
     expect(await formalReceipt.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
     await formalReceipt.getByRole('textbox',{name:'收料说明（选填）',exact:true}).fill('TEST formal order receives the remaining quantity');
     await selectReceiptImage(inherited.page,h);
     const postedAt=Date.now();
     await formalReceipt.getByRole('button',{name:'保存实际收料',exact:true}).click();
     await formalReceipt.getByText(/已实收：500 米/).waitFor();
     await formalReceipt.getByRole('button',{name:'返回来源',exact:true}).click();
     await queue.getByText('没有符合授权及筛选的收料事项。',{exact:true}).waitFor();
     await queue.getByRole('combobox',{name:'收料状态',exact:true}).click();
     await inherited.page.getByRole('option',{name:'采购收足',exact:true}).click();
     await queue.getByText('采购已收足',{exact:true}).waitFor();
     const finished=queue.getByRole('link',{name:'查看原收料与订正',exact:true});
     expect(new URL((await finished.getAttribute('href'))!,inherited.page.url()).searchParams.get('materialOrder')).toBe(productionOrderId);
     expect((await h.db.query("SELECT resource_id,version,state FROM digital_preparation_material_versions WHERE resource_id=ANY($1::uuid[]) AND kind='fabric_receipt' ORDER BY version",[[sourceId,productionOrderId]])).rows).toEqual([
      {resource_id:sourceId,version:1,state:'partial'},{resource_id:sourceId,version:2,state:'partial'},
     ]);
     const lastReceipt=(await h.db.query<{occurred_at:Date}>("SELECT occurred_at FROM digital_preparation_material_versions WHERE resource_id=$1 AND kind='fabric_receipt' AND version=2",[sourceId])).rows[0];
     expectSubmittedBetween(lastReceipt?.occurred_at.toISOString(),postedAt);
    }finally{await inherited.close();}
    const receipts=async()=>(await h.db.query(`SELECT resource_id,record_id,version,occurred_at,body FROM digital_preparation_material_versions
      WHERE resource_id=ANY($1::uuid[]) AND kind='fabric_receipt' ORDER BY version`,[[sourceId,productionOrderId]])).rows;
    const originalReceipts=await receipts();
    expect(originalReceipts).toHaveLength(2);
    // Native pre-order: only the linked development sheet is unfinished.
    await page.unroute('**/api/digital-production/workspaces/designer?*');
    await page.goto(h.base+'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
    page.setDefaultTimeout(12000);
    const number=page.getByRole('textbox',{name:'订单ID',exact:true}).first();
    await number.waitFor();
    expect(await number.inputValue()).toBe(issued);
    expect(await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).count()).toBe(0);
    expect(await page.getByRole('button',{name:'返回预下单备料'}).count()).toBe(0);
    await serveTestStyleUpload(page,h);
    await fabric.locator('input[id$="-composition"]').fill('棉');
    const {default:sharp}=await import('sharp');
    await page.locator('#development-images input[type="file"]').setInputFiles({
     name:'TEST-034.png',mimeType:'image/png',buffer:await sharp({create:{width:50,height:43,channels:3,background:'#456577'}}).png().toBuffer(),
    });
    await page.getByRole('button',{name:'主款图（1）',exact:true}).waitFor();
    await wizardNext(page);
    await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).waitFor();
    await fillRequiredCraft(page);
    const making=page.getByRole('table',{name:'颜色尺码与制作件数',exact:true});
    if(!await making.getByRole('spinbutton').count())await page.getByRole('button',{name:'添加颜色尺码行',exact:true}).click();
    await making.getByRole('textbox',{name:'第 1 行 颜色',exact:true}).fill('黑');
    await making.getByRole('textbox',{name:'第 1 行 尺码',exact:true}).fill('M');
    await making.getByRole('spinbutton',{name:'第 1 行 件数',exact:true}).fill('1');
    await page.locator('.development-pattern-preparation [aria-haspopup="listbox"]').filter({visible:true}).click();
    await page.getByRole('listbox').getByRole('option').first().click();
    await page.getByText(/^执行单价：/).waitFor();
    const result=page.waitForResponse(r=>r.url().endsWith('/development/publish'));
    await page.getByRole('button',{name:'提交开发单',exact:true}).click();
    const response=await result;
    expect(response.status(),await response.text()).toBe(200);
    expect(await response.json()).toMatchObject({sourceId,productionOrderId,status:'published',designStyleNo:issued});
    expect(await purchaseSnapshot()).toEqual(originalPurchase);
    expect((await h.db.query('SELECT production_order_id FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows).toEqual([{production_order_id:productionOrderId}]);
    expect((await h.db.query('SELECT created_business_time FROM digital_order_time_subjects WHERE production_order_id=$1',[productionOrderId])).rows[0]?.created_business_time).toEqual(clock);
    expect(await receipts()).toEqual(originalReceipts);
    const clerk=h.f.people['development-clerk']!;
    const actual=await new DevelopmentExecutionService(h.db,true,h.patternOrders).read(clerk,sourceId);
    const checks=actual.tasks.filter(t=>t.taskKind==='development_materials');
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({state:'ready',assigneeId:clerk.actorId});
    const mine=await new DigitalProductionNotificationService(h.db).todos(clerk);
    expect(mine.filter(t=>t.todoId===checks[0]!.taskId)).toHaveLength(1);
    const verify=await h.open(clerk.actorId,1165,{},`/ui/digital-production?task=${checks[0]!.taskId}&taskView=handle`);
    try{await verify.page.getByRole('button',{name:'保存核料输入',exact:true}).waitFor({timeout:12000});}
    finally{await verify.close();}
    console.log('034 原单开发已发布',sourceId,issued,productionOrderId);
   }catch(error){
    const body=tab.page.locator('body');
    await writeFile(join(evidence,'preorder-entry-failure.txt'),await body.innerText());
    await writeFile(join(evidence,'preorder-entry-aria.yml'),await body.ariaSnapshot());
    throw error;
   }
   finally{await tab.context.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },240_000);
 it('034 publishes directly without a saved step and keeps both real receipt batches through costing and final investment',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-034-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,orderTimeModel:true,workbenchNumberedCreation:true,indexedJourneys:true,merchandiserWorkbench:true,accessCatalog:true,unifiedIeDirectory:true});
  try{
   await prepareRewashSettings(h.f);
   const actor=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true);
   const supplier=await h.f.access.createSupplier(h.f.root,CreateSupplierSchema.parse({supplierCode:'TEST-C2-FABRIC',supplierName:'TEST G2 供应商',supplierType:'fabric',changeReason:'TEST C2 原目录取值'}));
   const settings=await identity.orderNumberSettings(h.f.root);
   await identity.saveOrderNumberSettings(h.f.root,{...settings.values,expectedVersion:settings.version,designers:[{userId:actor.actorId,code:'LH'}]},randomUUID());
   const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
   try{
    const page=tab.page;
    await openNewWizard(page,'预下单','上衣',true);
    expect(await page.getByRole('group',{name:/^是否需要加工工艺/}).count()).toBe(0);
    const code=page.getByRole('textbox',{name:'订单ID',exact:true});
    await code.waitFor();expect(await code.inputValue()).toBe('待生成');
    expect(await code.evaluate(node=>(node as HTMLInputElement).readOnly)).toBe(true);
    await page.getByRole('textbox',{name:/^款式（品名）/}).fill('TEST 预下单品名');
    await page.locator('#development-create-customer').getByRole('button',{name:/^客户/}).click();
    await page.getByRole('listbox',{name:'客户',exact:true}).getByRole('option',{name:/^PD ·/}).click();
    await page.getByRole('combobox',{name:/^销售年份/}).click();await page.getByRole('option',{name:/^\d{4}(?:\s|$)/}).first().click();
    await page.getByRole('combobox',{name:/^销售系列/}).click();await page.getByRole('option',{name:/^P02 ·/}).click();
    expect(await page.getByRole('textbox',{name:/单件用量|材料标记/}).count()).toBe(0);
    await page.getByRole('combobox',{name:/^辅料是否需要对色/}).click();
    await page.getByRole('option',{name:'无需对色（B路线）',exact:true}).click();
    const fabric=page.locator('.development-material-inline-row').first();
    await fabric.locator('input[id$="-color"]').fill('黑');
    await fabric.getByRole('combobox',{name:/面料类型/}).selectOption('梭织');
    await fabric.locator('input[id$="-name"]').fill('TEST G2 真实面料');
    await page.getByRole('textbox',{name:/^主布(?: A)? 规格/}).fill('TEST G2 原规格');
    await page.getByRole('button',{name:/^主布(?: A)? 供应商$/}).click();
    await page.getByRole('button',{name:'TEST G2 供应商 · TEST-C2-FABRIC',exact:true}).click();

    page.setDefaultTimeout(20000);
    await fabric.locator('input[id$="-unitPrice"]').fill('12.80');
    const firstPublication=page.waitForResponse(r=>r.url().endsWith('/development/publish-preorder'),{timeout:12000});
    const reservedResponse=page.waitForResponse(r=>r.url().endsWith('/sources/numbered-drafts'),{timeout:12000});
    await page.getByRole('button',{name:'发布预下单',exact:true}).click();
    const {sourceId}=await (await reservedResponse).json();
    const issuedResponse=await firstPublication;
    expect(issuedResponse.status(),await issuedResponse.text()).toBe(200);
    const published=(await h.db.query('SELECT document FROM digital_development_preorder_publications WHERE source_id=$1',[sourceId])).rows;
    await page.waitForURL(u=>u.searchParams.get('development')===sourceId);
    const issued=(await h.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0]?.design_style_no;
    expect(issued).toMatch(/^PDMLH\d{4}P02-\d+$/);
    const handover=(await h.db.query(`SELECT record_id,version,occurred_at FROM digital_preparation_material_versions WHERE resource_kind='source' AND resource_id=$1 AND kind='design_handover'`,[sourceId])).rows;
    expect(handover).toHaveLength(1);
    const warehouse=h.f.people.warehouse!,merch=h.f.people.merchandiser!,preparation=new ProductionReadinessService(h.db);
    const receivingSource={kind:'source' as const,id:sourceId},material=published[0]!.document.materials[0];

    expect(published[0].document.customerOrderDraft.wizardStep).toBeUndefined();
    expect(published[0].document.workbenchSheet.boardType).toBeFalsy();
    expect(material).toMatchObject({quantity:'',composition:'',unitPrice:'12.80',supplierReference:supplier});
    console.log('034 原始预下单',issued,sourceId,evidence);
    await preparation.assign(h.f.root,receivingSource,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,
     colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST original warehouse for published X2 preorder'},randomUUID());
    const director=await h.dedicated('finance_director');
    const early=await h.open(merch.actorId,1240,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+issued);
    try{
     const p=early.page;p.setDefaultTimeout(14000);
     await p.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
     await p.getByRole('button',{name:'申请预投料',exact:true}).click();
     await p.getByRole('checkbox',{name:/TEST G2 真实面料/}).check();
     await p.getByLabel('申请数量 · '+material.name).fill('30');
     await p.getByLabel('提前投料原因').fill('TEST 原预下单首次备料');
     const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/advance-purchases')&&r.request().method()==='POST'),
      p.getByRole('button',{name:'提交财务',exact:true}).click()]);
     expect(r.status(),await r.text()).toBe(200);
     expect((await r.json()).purchasePlan.requests).toMatchObject([{total:'384',status:'pending'}]);
    }finally{await early.close();}
    const advance=await h.open(director.id,390,{},'/ui/my-tasks');
    try{
     const fp=advance.page;fp.setDefaultTimeout(14000);
     await fp.getByText('审核预投料联系单',{exact:false}).first().click();
     await fp.locator('.pp').getByText(/TEST 原预下单首次备料/).waitFor();
     const [r]=await Promise.all([fp.waitForResponse(x=>x.url().endsWith('/decision')),fp.getByRole('button',{name:'审核通过',exact:true}).click()]);
     expect(r.status(),await r.text()).toBe(200);
    }finally{await advance.close();}

    for(const n of ['20','10']){
     const proc=await h.open(merch.actorId,1165,{},'/ui/my-tasks?q='+encodeURIComponent(issued));
     try{
      const task=proc.page.locator('a.my-todo-row').filter({hasText:'投面辅料'});await task.waitFor();expect(await task.count()).toBe(1);
      await task.click();await proc.page.waitForURL(address=>address.searchParams.get('materialSource')===sourceId);
      const form=proc.page.getByRole('group',{name:'投面辅料',exact:true});
      expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
      await form.getByLabel(material.name+' · 本次采购量',{exact:true}).fill(n);
      await form.getByLabel('本次情况 / 订正原因').fill('TEST 由原跟单入口分次实际投料');
      const receipt=proc.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/sources/${sourceId}/production-readiness/materials`));
      const postedAt=Date.now();
      await form.getByRole('button',{name:'登记本次投料'}).click();
      const response=await receipt;expect(response.status(),await response.text()).toBe(200);
      expect(response.request().postDataJSON()).not.toHaveProperty('occurredAt');
      const saved:Awaited<ReturnType<ProductionReadinessService['read']>>=await response.json();
      expectSubmittedBetween(saved.facts.find(row=>row.kind==='material_investment')?.occurredAt,postedAt);
     }finally{await proc.close();}
    }
    const receive=async(n:string)=>{
     const receiving=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive');
     try{
      await receiving.page.getByRole('heading',{name:'仓库中心',exact:true}).waitFor();
      const queue=receiving.page.getByRole('region',{name:'待收料',exact:true});
      await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料',exact:true}).fill(issued);
      await queue.getByRole('button',{name:'搜索',exact:true}).click();
      if(n==='54'){
       await queue.getByText(/84 米 \/ 30 米 \/ 54 米/).waitFor();
       await receiving.page.screenshot({path:join(evidence,'warehouse.png'),fullPage:true});
      }
      const open=queue.getByRole('link',{name:'实际收料',exact:true});
      await open.click();
      const work=receiving.page.getByRole('region',{name:'仓库实际收料',exact:true});
      await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill(n);
      expect(await work.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
      await work.getByRole('textbox',{name:'收料说明（选填）',exact:true}).fill('TEST 分批签收 '+n+' 米');
      await selectReceiptImage(receiving.page,h);

      const received=receiving.page.waitForResponse(r=>r.url().endsWith('/warehouse-receipts')&&r.request().method()==='POST');
      await work.getByRole('button',{name:'保存实际收料',exact:true}).click();

      const receipt=await received;expect(receipt.status(),await receipt.text()).toBe(200);
      expect(receipt.request().postDataJSON()).not.toHaveProperty('occurredAt');
     }finally{await receiving.close();}
    };
    await receive('20');
    await receive('10');
    await page.goto(h.base+'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
    const summary=page.locator('header.designer-order-identity');
    await summary.getByText('当前状态 · 预下单',{exact:true}).waitFor();
    await summary.getByRole('button',{name:'客户确认下单',exact:true}).click();
    const formalForm=page.getByRole('region',{name:'客户评语',exact:true});
    await formalForm.getByRole('button',{name:'确认下单',exact:true}).waitFor();
    expect(await formalForm.getByRole('textbox',{name:'订单ID',exact:true}).inputValue()).toBe(issued);
    await formalForm.getByRole('textbox',{name:'PO 1 正式款号 / PO',exact:true}).fill(`${issued}-01`);
    await formalForm.getByRole('textbox',{name:'PO 1 颜色',exact:true}).fill('黑');
    await formalForm.getByRole('textbox',{name:'尺码列 1',exact:true}).fill('M');
    await formalForm.getByRole('textbox',{name:'PO 1 订购数量 1',exact:true}).fill('40');
    await formalForm.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).selectOption('known');
    expect(await formalForm.getByRole('combobox',{name:'大货是否预缩',exact:true}).count()).toBe(0);
    await formalForm.getByLabel('辅料是否需要对色',{exact:true}).selectOption('no');
    const originalPoDate=formalForm.locator('#development-po-date-1');
    await originalPoDate.fill('2027-04-30');

    await formalForm.getByRole('button',{name:'添加款色 / PO',exact:true}).click();
    await formalForm.getByRole('textbox',{name:'PO 2 正式款号 / PO',exact:true}).fill(issued+'-02');
    await formalForm.getByRole('textbox',{name:'PO 2 颜色',exact:true}).fill('蓝');
    await formalForm.getByRole('textbox',{name:'PO 2 订购数量 1',exact:true}).fill('60');
    await formalForm.locator('#development-po-date-2').fill('2027-04-30');
    const confirmation=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/confirm`));
    await formalForm.getByRole('button',{name:'确认下单',exact:true}).click();
    const formal=await confirmation;expect(formal.status(),await formal.text()).toBe(200);
    const {productionOrderId}=await formal.json();
    const clock=(await h.db.query("SELECT created_business_time FROM digital_order_time_subjects WHERE production_order_id=$1",[productionOrderId])).rows[0]!.created_business_time;
    const receipts=async()=>(await h.db.query(`SELECT resource_id,record_id,version,occurred_at,body FROM digital_preparation_material_versions
      WHERE resource_id=ANY($1::uuid[]) AND kind='fabric_receipt' ORDER BY version`,[[sourceId,productionOrderId]])).rows;
    const originalReceipts=await receipts();
    expect(originalReceipts).toHaveLength(2);
    // Native pre-order: only the linked development sheet is unfinished.
    await page.goto(h.base+'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
    page.setDefaultTimeout(12000);
    const number=page.getByRole('textbox',{name:'订单ID',exact:true}).first();
    await number.waitFor();
    expect(await number.inputValue()).toBe(issued);
    expect(await page.getByRole('button',{name:'保存预下单备料资料',exact:true}).count()).toBe(0);
    expect(await page.getByRole('button',{name:'返回预下单备料'}).count()).toBe(0);
    await serveTestStyleUpload(page,h);

    const target={kind:'order' as const,id:productionOrderId};
    const probe=async(stage:string)=>{
     const state=await preparation.read(merch,target);
     expect(state.facts.find(f=>f.kind==='design_handover')).toMatchObject({valid:true,version:1,recordId:handover[0].record_id});
     const received=await preparation.warehouseReceiptWork(warehouse,target);
     console.log('034',stage,productionOrderId,received.map(r=>[r.received,r.balance.procurementRemaining]));
     return received;
    };
    expect(await probe('转正')).toMatchObject([{received:{quantity:'30'}}]);
    expect(await page.getByRole('combobox',{name:/^板类/}).count()).toBe(1);
    const {default:sharp}=await import('sharp');
    await page.locator('#development-images input[type="file"]').setInputFiles({
     name:'TEST-034.png',mimeType:'image/png',buffer:await sharp({create:{width:50,height:43,channels:3,background:'#456577'}}).png().toBuffer(),
    });
    await page.getByRole('button',{name:'主款图（1）',exact:true}).waitFor();

    await page.locator('input[id$="-composition"]').first().fill('棉');
    const save=page.waitForResponse(r=>r.url().endsWith('/development')&&r.request().method()==='PUT',{timeout:11000});
    await page.getByRole('button',{name:/保存.*草稿/}).first().click();
    const saved=await save;expect(saved.status(),await saved.text()).toBe(200);
    expect(await probe('保存后')).toMatchObject([{received:{quantity:'30'}}]);
    await page.reload();await number.waitFor();
    await page.getByRole('combobox',{name:/^板类/}).waitFor();
    expect(await page.getByRole('combobox',{name:/^板类/}).count()).toBe(1);
    await page.screenshot({path:join(evidence,'resumed.png'),fullPage:true});
    await wizardNext(page);
    await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).waitFor();
    await fillRequiredCraft(page);
    const making=page.getByRole('table',{name:'颜色尺码与制作件数',exact:true});
    if(!await making.getByRole('spinbutton').count())await page.getByRole('button',{name:'添加颜色尺码行',exact:true}).click();
    await making.getByRole('textbox',{name:'第 1 行 颜色',exact:true}).fill('黑');
    await making.getByRole('textbox',{name:'第 1 行 尺码',exact:true}).fill('M');
    await making.getByRole('spinbutton',{name:'第 1 行 件数',exact:true}).fill('1');
    await page.locator('.development-pattern-preparation [aria-haspopup="listbox"]').filter({visible:true}).click();
    await page.getByRole('listbox').getByRole('option').first().click();
    await page.getByText(/^执行单价：/).waitFor();
    const result=page.waitForResponse(r=>r.url().endsWith('/development/publish'),{timeout:15000});
    await page.getByRole('button',{name:'提交开发单',exact:true}).click();
    const response=await result;
    expect(response.status(),await response.text()).toBe(200);
    expect(await response.json()).toMatchObject({sourceId,productionOrderId,status:'published',designStyleNo:issued});
    expect((await h.db.query('SELECT production_order_id FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows).toEqual([{production_order_id:productionOrderId}]);
    expect((await h.db.query('SELECT created_business_time FROM digital_order_time_subjects WHERE production_order_id=$1',[productionOrderId])).rows[0]?.created_business_time).toEqual(clock);
    expect(await receipts()).toEqual(originalReceipts);
    const clerk=h.f.people['development-clerk']!;
    const actual=await new DevelopmentExecutionService(h.db,true,h.patternOrders).read(clerk,sourceId);
    const checks=actual.tasks.filter(t=>t.taskKind==='development_materials');
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({state:'ready',assigneeId:clerk.actorId});
    const mine=await new DigitalProductionNotificationService(h.db).todos(clerk);
    expect(mine.filter(t=>t.todoId===checks[0]!.taskId)).toHaveLength(1);
    const verify=await h.open(clerk.actorId,1165,{},`/ui/digital-production?task=${checks[0]!.taskId}&taskView=handle`);
    try{await verify.page.getByRole('button',{name:'保存核料输入',exact:true}).waitFor({timeout:12000});}
    finally{await verify.close();}

    const readback=await probe('开发单发布后');
    expect(readback.find(x=>x.materialId===material.materialId)).toMatchObject({purchase:{invested:{quantity:'30'}},received:{quantity:'30'},balance:{procurementRemaining:'0'}});
    console.log('034 采购 30，实收 20+10，仓库待收 0，原账有效');
    console.log('034 原单开发已发布',sourceId,issued,productionOrderId);

    await boardOutputActors(h);
    const {worker,paper:task,send}=await prepareBoardPaper(h,sourceId,1);
    const paper=await h.open(worker.actorId,1165,{},`/ui/digital-production?task=${task.taskId}&taskView=handle`);
    try{
     paper.page.setDefaultTimeout(10000);
     await serveTestStyleUpload(paper.page,h);
     await paper.page.getByLabel('选择PLT文件').setInputFiles({name:'TEST-paper.plt',mimeType:'application/octet-stream',buffer:Buffer.from('IN;SP1;PU0,0;PD100,100;PU;SP0;')});
     await paper.page.getByText(/当前引用 1 个原件/).waitFor();
     await paper.page.getByLabel('第1项用量单位').fill('米');
     await paper.page.getByLabel('第1项单件用量').fill('0.84');
     await paper.page.getByLabel('基码',{exact:true}).selectOption('M');
     const table=paper.page.getByRole('region',{name:'技术基码尺寸表，可横向查看'});
     if(!await table.getByRole('row').nth(1).isVisible())await paper.page.getByRole('button',{name:/添加测量部位|添加部位/}).click();
     const measurements=table.locator('tbody tr');
     for(let i=0;i<await measurements.count();i++){
       const row=measurements.nth(i);
       if(!await row.getByLabel(`第${i+1}部位名称`).inputValue())await row.getByLabel(`第${i+1}部位名称`).fill('测量部位'+(i+1));
       await row.getByRole('textbox',{name:/ M$/}).fill('48');
     }
     const publishPaper=paper.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/technical/artifacts'));
     await paper.page.getByRole('button',{name:'发布技术成果',exact:true}).click();
     const posted=await publishPaper;expect(posted.status(),await posted.text()).toBe(200);
     const set=await posted.json();
     await send(paper,'/complete',{taskId:task.taskId,attachmentIds:[],artifactRef:{id:set.artifactSetId,version:set.version,scopeRef:'整款'},note:'TEST 原纸样完工'});
    }catch(error){console.log('纸样',(await paper.page.locator('body').innerText()).slice(-1200));throw error;}
    finally{await paper.close();}
    const ie=await h.open(h.f.people.ie!.actorId,1180,{},'/ui/ie-processing?search='+encodeURIComponent(issued));
    try{
     const p=ie.page;p.setDefaultTimeout(13000);
     await p.getByRole('link',{name:issued,exact:true}).click();
     await p.getByRole('textbox',{name:'加工单价',exact:true}).fill('15.50');
     await p.getByRole('textbox',{name:'尾部单价',exact:true}).fill('1');
     const [price]=await Promise.all([p.waitForResponse(r=>r.url().includes('/ie-price/')&&r.request().method()==='POST'),p.getByRole('button',{name:'保存加工单价'}).click()]);
     expect(price.status(),await price.text()).toBe(200);
    }catch(e){console.log('IE',await ie.page.locator('body').innerText());throw e;}finally{await ie.close();}
    await page.goto(h.base+'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
    const panel=page.getByRole('region',{name:'对客户报价表',exact:true});
    await panel.locator(':scope > summary').click();
    await panel.getByLabel('不含税价（元/件）',{exact:true}).fill('56');
    await panel.getByLabel('税率（%）',{exact:true}).fill('13');
    await panel.getByLabel('客户确认时间',{exact:true}).fill('2026-10-20T09:00');
    await panel.getByLabel('确认依据',{exact:true}).fill('TEST 原预下单转正核价');
    const [price]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/quotation/confirm')),
     panel.getByRole('button',{name:'客户确认报价',exact:true}).click()]);
    expect(price.status(),await price.text()).toBe(200);
    const [sent]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/cost-review')),
     panel.getByRole('button',{name:'提交财务审核',exact:true}).click()]);
    expect(sent.status(),await sent.text()).toBe(200);
    const first=(await sent.json()).costReviews[0];
    // 84 × 12.80 + 100 × (15.50 + 1 + 2.20). No rounding the unit cost first.
    expect(first).toMatchObject({net:'56',gross:'63.28',cost:'29.452',orderCost:'2945.2'});
    console.log('核价',first.id,first.orderCost,first.cost);
    const final=await bindFixtureCraftApprover(h.f);
    for(const [user,title,label,endpoint,expected] of [
     [director.id,'审核成本核价单','初审通过','decision','pending'],
     [final.actorId,'终审成本核价单','终审通过','final-decision','approved']
    ] as const){
     const review=await h.open(user,1240,{},'/ui/my-tasks');
     try{
      const fp=review.page;fp.setDefaultTimeout(12000);
      const work=fp.locator('.my-todo-row').filter({hasText:title+' · '+issued});
      await work.waitFor();expect(await work.count()).toBe(1);
      await work.getByText(title+' · '+issued,{exact:false}).first().click();
      const approve=fp.getByRole('button',{name:label,exact:true});
      await approve.waitFor();
      expect(fp.url()).toContain(first.id);
      await fp.screenshot({path:join(evidence,endpoint==='decision'?'finance.png':'owner.png'),fullPage:true});
      const [r]=await Promise.all([fp.waitForResponse(x=>x.url().endsWith('/cost-reviews/'+first.id+'/'+endpoint)),approve.click()]);
      expect(r.status(),await r.text()).toBe(200);
      expect(await r.json()).toMatchObject({id:first.id,status:expected,orderCost:first.orderCost});
     }catch(e){console.log(title,await review.page.locator('body').innerText());throw e;}finally{await review.close();}
    }
    const audited=await preparation.read(merch,target);
    console.log('采购清单',audited.purchasePlan?.rows.map(r=>[r.requested,r.invested,r.remaining,r.amount]));
    expect(audited.purchasePlan).toMatchObject({mode:'formal',remainingCost:'691.2',rows:[{requested:'84',invested:'30',remaining:'54',amount:'1075.2'}]});
    const buyer=await h.open(merch.actorId,1240,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+issued);
    const pp=buyer.page;pp.setDefaultTimeout(12000);
    try{
     await pp.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
     await pp.getByRole('button',{name:'填入全部缺口'}).click();
     expect(await pp.getByLabel(material.name+' · 本次采购量').inputValue()).toBe('54');
     await pp.getByLabel('本次情况 / 订正原因').fill('TEST 原预购抵扣后补投54米');
     await pp.screenshot({path:join(evidence,'purchase.png'),fullPage:true});
     const [r]=await Promise.all([pp.waitForResponse(x=>x.url().endsWith('/materials')&&x.request().method()==='POST'),
       pp.getByRole('button',{name:'登记本次投料',exact:true}).click()]);
     expect(r.status(),await r.text()).toBe(200);
     expect((await r.json()).purchasePlan).toMatchObject({remainingCost:'0',rows:[{requested:'84',invested:'84',remaining:'0'}]});
    }catch(e){console.log('跟单',await pp.locator('body').innerText());throw e;}finally{await buyer.close();}
    expect(await receipts()).toEqual(originalReceipts);
    expect(await probe('补投后')).toMatchObject([{received:{quantity:'30'},balance:{procurementRemaining:'54'}}]);
    await receive('54');
    expect(await probe('收足')).toMatchObject([{received:{quantity:'84'},balance:{procurementRemaining:'0'}}]);
    const complete=await receipts();
    expect(complete).toHaveLength(3);
    expect(complete.slice(0,2)).toEqual(originalReceipts);
   }catch(error){
    const body=tab.page.locator('body');
    await writeFile(join(evidence,'preorder-entry-failure.txt'),await body.innerText());
    await writeFile(join(evidence,'preorder-entry-aria.yml'),await body.ariaSnapshot());
    throw error;
   }
   finally{await tab.context.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },360_000);
 it('enforces each original development picture slot before upload without discarding the accepted files',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-development-four-picture-slots-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true});
  try{
   const actor=h.f.people['sample-designer']!;
   const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
   try{
    const page=tab.page;
    await openNewWizard(page,'纯开发');
    const images=page.locator('#development-images');
    const pixels=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
    const upload=images.locator('input[type="file"]');
    const groups=['主款图','局部图','二次工艺图','二次工艺定位图'];
    for(const [index,label] of groups.entries()){
     await images.getByRole('button',{name:`${label}（0）`,exact:true}).click();
     await upload.setInputFiles(Array.from({length:index===0?6:5},(_,i)=>({name:`TEST-print-${index}-${i+1}.png`,mimeType:'image/png',buffer:pixels})));
     await images.getByRole('button',{name:`${label}（5）`,exact:true}).waitFor();
     if(index===0)await page.getByText('主款图最多 5 个附件，原附件仍保留。',{exact:false}).waitFor();
    }
    for(const label of groups)expect(await images.getByRole('button',{name:`${label}（5）`,exact:true}).count()).toBe(1);
    expect(h.requests.filter(request=>request.session===tab.session&&['POST','PUT'].includes(request.method)&&/upload-intents|attachments.*finalize/.test(request.path))).toHaveLength(0);
   }finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 });
 it('numbers new pure and confirmed orders in their own X1 contexts, and submits the formal order with the issued identity',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-c2-numbered-creation-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,developmentPdf:true,orderTimeFlow:true,orderTimeModel:true,workbenchNumberedCreation:true});
  const entry='/ui/digital-production?workspace=designer&section=create';
  try{
   await prepareRewashSettings(h.f);
   const actor=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true);
   const {actor:previousMerchandiser}=await r5RoleFixture(h.db,h.f.access,h.f.root,'order_merchandiser');
   await h.db.query("INSERT INTO digital_production_customers(code,name,product_groups) VALUES('PA','TEST 合成品牌 PA',ARRAY['男装','女装'])");
   expect((await h.db.query("UPDATE digital_production_customers SET name='TEST 原正式品牌 A',product_groups=ARRAY['男装'],default_merchandiser_id=$1 WHERE code='PA'",[previousMerchandiser.actorId])).rowCount).toBe(1);
   const settings=await identity.orderNumberSettings(h.f.root);
   await identity.saveOrderNumberSettings(h.f.root,{...settings.values,expectedVersion:settings.version,designers:[{userId:actor.actorId,code:'LH'}]},randomUUID());
   const isReservation=(r:Response)=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/sources/numbered-drafts');
   const sourceWrite=(r:Response)=>r.request().method()==='PUT'&&/\/sources\/[a-f0-9-]+\/development$/.test(new URL(r.url()).pathname);
   const chooseYear=async(page:Page)=>{await page.getByRole('combobox',{name:/^销售年份/}).click();await page.getByRole('option',{name:/^\d{4}(?:\s|$)/}).first().click();};
   const pure=await h.open(actor.actorId,1165,{},entry);
   try{
    const {page}=pure;
    await openNewWizard(page,'纯开发','裤子');
    const orderId=page.getByRole('textbox',{name:'订单ID',exact:true});
    expect(await orderId.inputValue()).toBe('待生成');
    expect(await page.getByRole('textbox',{name:'设计款号',exact:true}).count()).toBe(0);
    const group=page.getByRole('combobox',{name:/^产品分组/});
    await group.click();await page.getByRole('option',{name:'女童',exact:true}).click();
    expect(await page.getByRole('textbox',{name:/^品牌/}).count()).toBe(0);
    const reserved=page.waitForResponse(isReservation),draft=page.waitForResponse(sourceWrite);
    await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
    const opened=await reserved;
    expect(opened.request().postDataJSON()).toMatchObject({numbering:{kind:'development',customerCode:null,salesSeries:null}});
    const {sourceId,orderNumber}=await opened.json();
    expect(orderNumber).toBeNull();
    const firstSave=await draft;
    expect(firstSave.status()).toBe(200);
    expect((await firstSave.json()).document).toMatchObject({workbenchSheet:{brand:'',gender:'女装'},customerOrderDraft:{order:{productGroup:'女童'}}});
    await page.getByText(/^开发资料与订购草稿已保存/).waitFor();
    await page.reload();await orderId.waitFor();expect(await orderId.inputValue()).toBe('待生成');
    expect(await page.getByRole('textbox',{name:/^品牌/}).count()).toBe(0);
    await group.click();await page.getByRole('option',{name:'男装',exact:true}).click();
    await chooseYear(page);
    const saved=page.waitForResponse(sourceWrite);
    await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
    const stored=await saved;expect(stored.status(),await stored.text()).toBe(200);
    expect(await stored.json()).toMatchObject({sourceId,status:'draft',numberedIdentity:{orderNumber:null},document:{customerOrderDraft:{withOrder:false,order:{designStyleNo:''}}}});
    expect(await orderId.inputValue()).toBe('待生成');
    expect((await h.db.query('SELECT 1 FROM digital_order_number_claims WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    expect(h.requests.filter(request=>request.session===pure.session&&request.method==='POST'&&request.path.endsWith('/draft-number'))).toHaveLength(0);
    expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
    expect(h.requests.filter(request=>request.session===pure.session&&request.method==='POST'&&request.path.endsWith('/sources/numbered-drafts'))).toHaveLength(1);
   }finally{await pure.context.close();}
   const formal=await h.open(actor.actorId,1165,{},entry);
   try{
    const {page}=formal;
    await openNewWizard(page,'已确认订单');
    expect(await page.getByRole('textbox',{name:'订单ID',exact:true}).inputValue()).toBe('待生成');
    await page.locator('#development-create-customer').getByRole('button',{name:/^客户/}).click();
    await page.getByRole('listbox',{name:'客户',exact:true}).getByRole('option',{name:/^PA ·/}).click();
    await chooseYear(page);
    await page.getByRole('combobox',{name:/^销售系列/}).click();await page.getByRole('option',{name:/^P02 ·/}).click();
    await page.getByRole('combobox',{name:/^辅料是否需要对色/}).click();
    await page.getByRole('option',{name:'无需对色（B路线）',exact:true}).click();
    await serveTestStyleUpload(page,h);
    // Exercise the app's exact-version attachment authorization before substituting
    // the fixture-only object transport. The in-memory bucket has no HTTP endpoint.
    await formal.context.route(/\/api\/digital-production\/sources\/[^/]+\/development\/(?:versions\/[^/]+\/)?attachments\/[^/?]+(?:\?[^#]*)?$/,async route=>{
     if(route.request().method()!=='GET')return route.continue();
     const reply=await route.fetch({maxRedirects:0});
     if(reply.status()!==302)return route.fulfill({response:reply});
     const location=new URL(reply.headers()['location']!);
     expect(location.origin).toBe('https://private.example.test');
     const objectKey=decodeURIComponent(location.pathname.slice(1));
     expect(h.f.storage.signed.some(grant=>grant.method==='GET'&&grant.objectKey===objectKey)).toBe(true);
     const asset=await h.f.storage.head(objectKey);
     return route.fulfill({status:200,body:Buffer.from(await h.f.storage.readBytes(objectKey,asset.sizeBytes)),contentType:asset.mimeType});
    });
    const {default:sharp}=await import('sharp');
    await page.locator('#development-images input[type="file"]').setInputFiles({
     name:'TEST-G2-formal-style.png',mimeType:'image/png',
     buffer:await sharp({create:{width:48,height:40,channels:3,background:'#475969'}}).png().toBuffer(),
    });
    await page.getByRole('button',{name:'主款图（1）',exact:true}).waitFor();
    await page.getByRole('button',{name:/添加辅料$/}).click();
    const zipper=page.getByRole('region',{name:/^辅料 \d+/}).last();
    await h.f.access.createSupplier(h.f.root,CreateSupplierSchema.parse({supplierCode:'TEST-ZIP',supplierName:'TEST 拉链供应商',supplierType:'fabric',changeReason:'原采购入口核验'}));
    await fillOriginalFabricWidthSample(page,'主布','','TEST 拉链供应商 · TEST-ZIP');
    await page.getByRole('button',{name:/添加配布$/}).click();
    await fillOriginalFabricWidthSample(page,'配布','130 cm','TEST 拉链供应商 · TEST-ZIP',true);
    await zipper.getByRole('button',{name:'辅料 供应商',exact:true}).click();
    await page.getByRole('button',{name:'TEST 拉链供应商 · TEST-ZIP',exact:true}).click();
    await zipper.locator('input[id$="-name"]').fill('银色拉链');
    await zipper.locator('input[id$="-color"]').fill('银色');
    await zipper.locator('input[id$="-quantity"]').fill('100');
    await zipper.getByRole('combobox',{name:/单位/}).click();
    await page.getByRole('option',{name:'条',exact:true}).click();
    await zipper.locator('input[id$="-unitPrice"]').fill('0.8');
    await zipper.getByLabel('辅料每件用量').fill('2');
    await zipper.getByRole('combobox',{name:/已有实物/}).click();
    await page.getByRole('option',{name:'是',exact:true}).click();
    await wizardNext(page);
    await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).waitFor();
    expect((await expectDraftRows(page,DEVELOPMENT_MEASUREMENTS.上衣.length)).document.sizeTableInitialized).toBe(true);
    const processing=page.getByRole('group',{name:/^是否需要加工工艺/});
    expect(await processing.count()).toBe(1);
    await processing.getByRole('button',{name:'需要',exact:true}).click();
    await processing.getByRole('button',{name:'不需要',exact:true}).click();
    expect(await processing.getByRole('button',{name:'不需要',exact:true}).getAttribute('aria-pressed')).toBe('true');
    const sewing=page.getByRole('table',{name:'颜色尺码与制作件数',exact:true});
    if(await sewing.isVisible()){
     await page.getByRole('button',{name:'添加颜色尺码行',exact:true}).click();
     await sewing.getByRole('textbox',{name:'第 1 行 颜色',exact:true}).fill('黑');
     await sewing.getByRole('textbox',{name:'第 1 行 尺码',exact:true}).fill('M');
     await sewing.getByRole('spinbutton',{name:'第 1 行 件数',exact:true}).fill('2');
    }
    const category=page.locator('.development-pattern-preparation [aria-haspopup="listbox"]').filter({visible:true});
    await category.click();
    await page.getByRole('listbox').getByRole('option').first().click();
    await page.getByText(/^执行单价：/).waitFor();
    await wizardNext(page);
    const originalPoIds=(await expectDraftRows(page,DEVELOPMENT_MEASUREMENTS.上衣.length)).poSizeIds;
    await page.getByRole('button',{name:'添加尺码列',exact:true}).click();
    await page.getByRole('textbox',{name:'尺码列 2',exact:true}).fill('L');
    await page.getByRole('textbox',{name:'PO 1 订购数量 2',exact:true}).fill('10');
    const expandedPo=await expectDraftRows(page,DEVELOPMENT_MEASUREMENTS.上衣.length,2);
    expect(expandedPo.poSizeIds[0]).toBe(originalPoIds[0]);
    expect(expandedPo.form.lines[0]?.sizes[1]).toEqual({size:'L',quantity:'10'});
    await page.getByRole('button',{name:/^删除尺码列 2$/}).click();
    await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
    expect((await expectDraftRows(page,DEVELOPMENT_MEASUREMENTS.上衣.length)).poSizeIds).toEqual(originalPoIds);
    await page.getByRole('textbox',{name:'PO 1 正式款号 / PO',exact:true}).fill('TEST-G2-FORMAL-PO');
    await page.getByRole('textbox',{name:'PO 1 颜色',exact:true}).fill('黑');
    await page.getByRole('textbox',{name:'尺码列 1',exact:true}).fill('M');
    const quantity=page.getByRole('textbox',{name:'PO 1 订购数量 1',exact:true});
    await quantity.fill('1.5');
    await page.locator('#development-quantity-error-0-0').waitFor();
    const invalid=await inspectCreationControl(page,'.development-quantity-field input[aria-invalid="true"]');
    expect(invalid.native).toMatchObject({invalid:'true',focused:true});
    expect(invalid.computed['border-top-width']).toBe('0px');
    expect(invalid.computed['outline-style']).toBe('none');
    await writeFile(join(evidence,'ui01-astryx-invalid-control.json'),JSON.stringify(invalid,null,2));
    await quantity.fill('2');
    await page.locator('#development-po-date-1').fill('2027-04-30');
    await page.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).selectOption('known');
    expect(await page.getByRole('combobox',{name:'大货是否预缩',exact:true}).count()).toBe(0);
    await page.getByRole('button',{name:'添加款色 / PO',exact:true}).click();
    await page.getByRole('textbox',{name:'PO 2 正式款号 / PO',exact:true}).fill('TEST-G2-FORMAL-PO-2');
    await page.getByRole('textbox',{name:'PO 2 颜色',exact:true}).fill('白');
    await page.getByRole('textbox',{name:'PO 2 订购数量 1',exact:true}).fill('3');
    const po2=page.locator('#development-po-date-2');
    await po2.fill('');
    await page.getByRole('button',{name:'提交并确认订单',exact:true}).click();
    const dates=page.getByRole('dialog').filter({hasText:'请填写有效的客户交期'});
    await dates.getByText(/PO 2.*客户交期/).first().waitFor();
    expect(h.requests.some(request=>request.session===formal.session&&request.method==='POST'&&request.path.endsWith('/sources/numbered-drafts'))).toBe(false);
    await dates.getByRole('button',{name:/去填写 PO 2/}).click();
    await expect.poll(()=>po2.evaluate(node=>node===document.activeElement)).toBe(true);
    await po2.fill('2027-05-02');
    const reserve=page.waitForResponse(isReservation);
    const firstSave=page.waitForResponse(sourceWrite);
    await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
    const opened=await reserve;
    expect(opened.request().postDataJSON()).toMatchObject({numbering:{kind:'formal',customerCode:'PA',salesSeries:'P02'}});
    const {sourceId,orderNumber:reservedNumber}=await opened.json();
    expect(reservedNumber).toBeNull();
    const savedA=await firstSave,modelA=await savedA.json();
    expect(savedA.status(),JSON.stringify(modelA)).toBe(200);
    expect(modelA).toMatchObject({sourceId,document:{workbenchSheet:{brand:'TEST 原正式品牌 A'},files:[{kind:'款图',attachmentId:expect.stringMatching(/^[a-f0-9-]{36}$/)}],customerOrderDraft:{order:{customerCode:'PA',designStyleNo:'',primaryMerchandiserId:previousMerchandiser.actorId}}}});
    expect(modelA.document.materials.filter((item:{name:string})=>item.name.startsWith('TEST 幅宽')).map((item:{width:string})=>item.width)).toEqual(['','130 cm']);
    await page.locator('#development-create-customer').getByRole('button',{name:/^客户/}).click();
    await page.getByRole('listbox',{name:'客户',exact:true}).getByRole('option',{name:/^PD ·/}).click();
    // Change only the isolated TEST customer master after the original page
    // selected its now-stale default. The actual designer saves via the app.
    const normalMerchandiser=h.f.people.merchandiser!.actorId;
    const setPdDefault=(id:string)=>h.db.query("UPDATE digital_production_customers SET default_merchandiser_id=$1,default_merchandiser_version=default_merchandiser_version+1 WHERE code='PD'",[id]);
    await setPdDefault(previousMerchandiser.actorId);
    const nextSave=page.waitForResponse(sourceWrite);
    await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
    const savedB=await nextSave,modelB=await savedB.json();
    expect(savedB.status(),JSON.stringify(modelB)).toBe(200);
    expect(savedB.request().postDataJSON().document.customerOrderDraft.order.primaryMerchandiserId).toBe(normalMerchandiser);
    expect(modelB).toMatchObject({sourceId,version:modelA.version+1,document:{
     files:modelA.document.files,materials:modelA.document.materials,measurements:modelA.document.measurements,
     workbenchSheet:{sewingRows:modelA.document.workbenchSheet.sewingRows},
     customerOrderDraft:{order:{customerCode:'PD',designStyleNo:'',primaryMerchandiserId:previousMerchandiser.actorId,lines:modelA.document.customerOrderDraft.order.lines}},
    }});
    expect((await h.db.query('SELECT 1 FROM digital_order_number_claims WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    await page.getByText(/^开发资料与订购草稿已保存/).waitFor();
    await page.reload();
    const brand=page.locator('#development-create-customer').getByRole('button',{name:/^客户/});
    await brand.waitFor();
    expect(await brand.innerText()).toContain('PD');
    expect(await po2.inputValue()).toBe('2027-05-02');
    const reopened=await expectDraftRows(page,DEVELOPMENT_MEASUREMENTS.上衣.length);
    expect(reopened.poSizeIds).toEqual(originalPoIds);
    expect(reopened.form.lines).toEqual(modelB.document.customerOrderDraft.order.lines);
    expect(reopened.document.materials.filter(item=>item.name.startsWith('TEST 幅宽')).map(item=>item.width)).toEqual(['','130 cm']);
    expect(await readLocalCreation(page)).toMatchObject({phase:'bound',sourceId,version:modelB.version});
    await page.screenshot({path:join(evidence,'formal-brand-b-reopened.png'),fullPage:true});
    await setPdDefault(normalMerchandiser);
    await po2.fill('2027-05-03');
    const savedBeforePublish=page.waitForResponse(sourceWrite);
    const publish=page.waitForResponse(r=>r.request().method()==='POST'&&/\/sources\/[a-f0-9-]+\/development\/publish$/.test(new URL(r.url()).pathname));
    const confirm=page.waitForResponse(r=>r.request().method()==='POST'&&/\/sources\/[a-f0-9-]+\/confirm$/.test(new URL(r.url()).pathname));
    await page.getByRole('button',{name:'提交并确认订单',exact:true}).click();
    const outgoing=await savedBeforePublish;
    expect(outgoing.request().postDataJSON().document.customerOrderDraft.order.primaryMerchandiserId).toBe(previousMerchandiser.actorId);
    expect(await outgoing.json()).toMatchObject({version:modelB.version+1,document:{customerOrderDraft:{order:{primaryMerchandiserId:normalMerchandiser}}}});
    const publication=await publish;expect(publication.status(),await publication.text()).toBe(200);
    const {designStyleNo:orderNumber}=await publication.json();
    expect(orderNumber).toMatch(/^PDMLH\d{4}P02-\d+$/);
    const response=await confirm;
    expect(response.url()).toContain(`/sources/${sourceId}/confirm`);
    expect(response.request().postDataJSON()).toMatchObject({designStyleNo:orderNumber,primaryMerchandiserId:normalMerchandiser,lines:[
     {formalPoNo:'TEST-G2-FORMAL-PO',customerDeliveryDate:'2027-04-30'},
     {formalPoNo:'TEST-G2-FORMAL-PO-2',customerDeliveryDate:'2027-05-03'},
    ]});
    expect(response.status(),await response.text()).toBe(200);
    const {productionOrderId}=await response.json();
    const forms=new DigitalDevelopmentService(h.db,true),design=await forms.read(actor,sourceId);
    const brandB=modelB.document.workbenchSheet.brand;
    const quote=await page.request.get(h.base+`/api/digital-production/orders/${productionOrderId}/quotation`);
    expect(quote.status(),await quote.text()).toBe(200);
    expect(await quote.json()).toMatchObject({customerCode:'PD',designStyleNo:orderNumber,sourceId,productionOrderId,quoteId:expect.any(String)});
    const directory=await page.request.get(h.base+'/api/digital-production/quotations');
    expect(directory.status()).toBe(404);
    const accessory=design.document!.materials.find(item=>item.name==='银色拉链')!;
    const worker=h.f.people['pattern-room-worker']!;
    const artifact=await publishedTechnicalFixture(h.db,h.f.root,sourceId,design.document!,design.version,worker.actorId,
      undefined,undefined,1,design.document!.materials.filter(m=>m.category!=='辅料'&&m.name).map(m=>({materialId:m.materialId,unit:'米',consumption:'1'})),'save');
    expect(accessory.designerUsage).toBe('2');
    const paperTask=(await h.db.query('SELECT task_id FROM digital_development_artifact_versions WHERE artifact_set_id=$1 AND version=$2',[artifact!.artifactSetId,artifact!.version])).rows[0].task_id;
    const paper=await h.open(worker.actorId,1165,{},`/ui/digital-production?task=${paperTask}&taskView=handle`);
    try{
      await paper.page.getByLabel('第1项单件用量').fill('1.2');
      expect(await paper.page.getByLabel('添加本单物料').innerText()).not.toContain('银色拉链');
      await paper.page.getByLabel('尺码列（逗号或顿号分隔）').fill('M');
      await paper.page.getByLabel('基码',{exact:true}).selectOption('M');
      const table=paper.page.getByRole('region',{name:'技术基码尺寸表，可横向查看'});
      if(!await table.getByRole('row').nth(1).isVisible())await paper.page.getByRole('button',{name:/添加测量部位|添加部位/}).click();
      const measurements=table.locator('tbody tr');
      for(let i=0;i<await measurements.count();i++){
        const row=measurements.nth(i);
        if(!await row.getByLabel(`第${i+1}部位名称`).inputValue())await row.getByLabel(`第${i+1}部位名称`).fill('测量部位'+(i+1));
        await row.getByRole('textbox',{name:/ M$/}).fill('48');
      }
      const response=paper.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/technical/artifacts'));
      await paper.page.getByRole('button',{name:'发布技术成果',exact:true}).click();
      const issued=await response;expect(issued.status(),await issued.text()).toBe(200);
    }finally{await paper.context.close();}
    const owner=(await identity.read(actor,productionOrderId)).primaryMerchandiserId!;
    expect(owner).toBe(normalMerchandiser);
    const instruction=await h.open(owner,1165,{},`/ui/digital-production?instruction=${productionOrderId}`);
    try{
      await instruction.page.getByRole('button',{name:/^车缝辅料/}).first().click();
      const value=instruction.page.getByLabel('辅料单件用量');
      await value.waitFor();expect(await value.textContent()).toBe('2');
    }finally{await instruction.context.close();}

    expect((await h.db.query('SELECT production_order_id,design_style_no FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows)
      .toEqual([{production_order_id:productionOrderId,design_style_no:orderNumber}]);
    expect((await h.db.query('SELECT source_id FROM digital_order_number_claims WHERE source_id=$1',[sourceId])).rows).toEqual([{source_id:sourceId}]);
    expect(design.document?.measurements).toEqual(modelB.document.measurements);
    const formalLines=(await identity.read(actor,productionOrderId)).lines;
    expect(formalLines.map(line=>({date:line.customerDeliveryDate,sizes:line.sizes}))).toEqual([
     {date:'2027-04-30',sizes:[{size:'M',quantity:2}]},{date:'2027-05-03',sizes:[{size:'M',quantity:3}]},
    ]);
    const prints=await page.evaluate(async sourceId=>{
     const path='/api/digital-production/sources/'+sourceId+'/development';
     const live=await fetch(path),current=await live.json();
     const exact=await fetch(path+'/versions/'+current.version+'?round='+current.roundNumber),history=await exact.json();
     return {live:live.status,exact:exact.status,current,history};
    },sourceId);
    expect(prints.live).toBe(200);expect(prints.exact).toBe(200);
    expect(prints.current).toMatchObject({sourceId,designStyleNo:orderNumber,numberedIdentity:{orderNumber}});
    expect(prints.history).toMatchObject({sourceId,roundNumber:prints.current.roundNumber,documentVersion:prints.current.version,
     designStyleNo:orderNumber,numberedIdentity:prints.current.numberedIdentity});
    expect(prints.history.document.materials.filter((item:{name:string})=>item.name.startsWith('TEST 幅宽')).map((item:{width:string})=>item.width)).toEqual(['','130 cm']);
    const workbench=`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`;
    const basicsPath=`/api/digital-production/sources/${sourceId}/development/workbench-basics`;
    const loadOriginal=()=>page.request.get(`${h.base}/api/digital-production/sources/${sourceId}/development/versions/${prints.current.version}?round=${prints.current.roundNumber}`);
    const snapshot=JSON.stringify(await (await loadOriginal()).json());
    const clockBefore=await orderTimeCreated(h.db,{kind:'order',id:productionOrderId});
    const fullOrder=()=>h.db.query('SELECT to_jsonb(t) AS record FROM digital_production_orders AS t WHERE production_order_id=$1',[productionOrderId]);
    const originalFormal=(await fullOrder()).rows;
    await page.goto(new URL(workbench,page.url()).href);
    const summary=page.locator('.designer-order-identity');
    await summary.getByText(orderNumber,{exact:true}).first().waitFor();
    expect(await summary.getByText(orderNumber,{exact:true}).count()).toBeGreaterThan(0);
    // Sales series is read from the sheet; the formal PO comes from the separate workspace read.
    await summary.getByText('P02',{exact:true}).waitFor({state:'visible'});
    const poTable=summary.getByRole('region',{name:'逐 PO 数量与交期',exact:true});
    await poTable.getByRole('cell',{name:'TEST-G2-FORMAL-PO',exact:true}).waitFor({state:'visible'});
    expect(await summary.getByRole('button',{name:'编辑基础信息',exact:true}).count()).toBe(0);
    await summary.getByText(`PD · ${brandB}`,{exact:true}).waitFor();
    const printActions=page.locator('.development-pdf-actions').first();
    await printActions.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
    const preview=page.getByRole('dialog',{name:'版单打印标注'});
    const sheetPreview=preview.frameLocator('iframe[title="版单 A4 打印预览"]').last();
    await sheetPreview.getByText(`PD · ${brandB}`,{exact:true}).first().waitFor();
    expect(await sheetPreview.getByText('TEST 原正式品牌 A',{exact:true}).count()).toBe(0);
    await page.screenshot({path:join(evidence,'formal-brand-b-a4.png')});
    await preview.getByRole('button',{name:'关闭',exact:true}).click();
    const download=page.waitForEvent('download');
    await printActions.getByRole('button',{name:'下载完整版 PDF',exact:true}).click();
    const receipt=await download;
    expect(receipt.suggestedFilename()).toContain(orderNumber);
    const bytes=await readFile((await receipt.path())!);
    await writeFile(join(evidence,'formal-brand-b-full.pdf'),bytes);
    const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loader=getDocument({data:new Uint8Array(bytes)});
    try{
     const pdf=await loader.promise,text=(await (await pdf.getPage(1)).getTextContent()).items.map(item=>'str'in item?item.str:'').join('');
     expect(text).toContain(brandB);
     expect(text).not.toContain('TEST 原正式品牌 A');
    }finally{await loader.destroy();}
    // The former popup is intentionally removed. Its original current-version
    // API remains the compatibility source for already-saved notes; this check
    // retains the old API's version, idempotency, permission and history proof.
    const idempotencyKey=randomUUID(),input={roundNumber:prints.current.roundNumber,documentVersion:prints.current.version,
     expectedRevision:0,brand:brandB,referenceNote:'TEST 基础备注原便签'};
    const forged=await page.request.put(h.base+basicsPath,{headers:{'idempotency-key':randomUUID()},data:{...input,brand:'TEST 基础品牌已更正'}});
    expect(forged.status()).toBe(409);
    const outcome=await page.request.put(h.base+basicsPath,{headers:{'idempotency-key':idempotencyKey},data:input});
    expect(outcome.status(),await outcome.text()).toBe(200);
    expect(await outcome.json()).toEqual({brand:brandB,referenceNote:'TEST 基础备注原便签',revision:1});
    await page.reload();await summary.getByText(`PD · ${brandB}`,{exact:true}).waitFor();
    expect(await summary.getByText(`PD · ${brandB}`,{exact:true}).isVisible()).toBe(true);
    const replay=await page.request.put(h.base+basicsPath,{headers:{'idempotency-key':idempotencyKey},data:input});
    expect(replay.status()).toBe(200);expect(await replay.json()).toEqual(await outcome.json());
    const stale=await page.request.put(h.base+basicsPath,{headers:{'idempotency-key':randomUUID()},data:{...input,brand:'TEST stale edit'}});
    expect(stale.status(),await stale.text()).toBe(409);
    for(const extra of [{orderDate:'2028-01-01'},{actualReceived:200},{materialUnitPrice:'1'},{expectedCost:'9'}]){
     const forbidden=await page.request.put(h.base+basicsPath,{headers:{'idempotency-key':randomUUID()},data:{...input,expectedRevision:1,...extra}});
     expect(forbidden.status()).toBe(400);
    }
    const unrelated=await h.open(h.f.people.warehouse!.actorId,1165,{},workbench);
    try{
     const denial=await unrelated.page.request.put(h.base+basicsPath,{headers:{'idempotency-key':randomUUID()},data:{...input,expectedRevision:1}});
     expect([403,404]).toContain(denial.status());
    }finally{await unrelated.close();}
    await page.reload();await summary.getByText('TEST 基础备注原便签',{exact:true}).waitFor();
    const nativeHistory=await loadOriginal();expect(nativeHistory.status()).toBe(200);expect(JSON.stringify(await nativeHistory.json())).toBe(snapshot);
    expect(await orderTimeCreated(h.db,{kind:'order',id:productionOrderId})).toEqual(clockBefore);
    expect((await fullOrder()).rows).toEqual(originalFormal);
    expect((await h.db.query("SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action='development_workbench_basics_saved'",[sourceId])).rows[0]?.n).toBe(1);
    await page.screenshot({path:join(evidence,'c5-workbench-basics.png'),fullPage:true});
    expect(h.requests.filter(request=>request.session===formal.session&&request.method==='POST'&&request.path.endsWith('/sources/numbered-drafts'))).toHaveLength(1);
   }catch(error){await writeFile(join(evidence,'formal-numbering-failure.txt'),await formal.page.locator('body').innerText());throw error;}
   finally{
    // The download is complete above, but reloading the workbench can still
    // issue original image requests. Drain the real route handlers before close.
    try{await formal.context.unrouteAll({behavior:'wait'});}
    finally{await formal.context.close();}
   }
  }finally{await h.writeEvidence();await h.dispose();}
 },150000);
});

(url?describe:describe.skip)('UI-01 upgrade of the exact legacy empty creation shell',()=>{
 it('recovers only the original eligible shell across 0316 to 0317 from the designer draft box',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-ui01-draft-upgrade-')),{fullApp:true,throughVersion:'0316_sourcing_contract_generation_attempts'});
  try{
   const designer=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true);
   const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),style='TEST-UI01-SHELL-'+randomUUID();
   // Match the original pre-0296 insertion, which omitted this field and
   // therefore retains NULL after the migration sets a default for new sources.
   // Never edit a source row or its evidence to force historical eligibility.
   await h.db.query('ALTER TABLE digital_production_sources ALTER COLUMN draft_reserved DROP DEFAULT');
   let legacy:Awaited<ReturnType<typeof identity.createSource>>;
   try{legacy=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:null},randomUUID());}
   finally{await h.db.query('ALTER TABLE digital_production_sources ALTER COLUMN draft_reserved SET DEFAULT false');}
   const sourceId=legacy.sourceId;
   const draft=await forms.save(designer,sourceId,{expectedVersion:0,document:initialDevelopmentDocument()},randomUUID());
   const original=async()=>(await h.db.query(`SELECT e.id,e.actor_id,l.is_draft,a.adoption_id,p.revision,p.route_nodes,p.plan_json->'anchors' AS anchors
    FROM digital_production_sources s JOIN digital_development_source_lifecycle l USING(source_id)
    JOIN audit_events e ON e.entity_id=s.source_id::text AND e.action='digital_source_created'
    JOIN digital_preparation_rule_adoptions a ON a.resource_kind='source' AND a.resource_id=s.source_id
    JOIN digital_development_sla_plans p ON p.source_id=s.source_id AND p.event_key=e.id::text
    WHERE s.source_id=$1`,[sourceId])).rows;
   const before=await original();
   expect(before).toEqual([{id:expect.any(String),actor_id:designer.actorId,is_draft:true,adoption_id:expect.any(String),revision:1,route_nodes:[],anchors:{}}]);
   const eligible=async()=>(await h.db.query('SELECT digital_development_draft_discardable($1,$2,$3) AS eligible',[sourceId,designer.actorId,draft.version])).rows[0]?.eligible;
   expect(await eligible()).toBe(false);
   const version='0317_development_draft_discard_ownership';
   const sql=await readFile(releaseSqlUrl(version+'.sql'),'utf8');
   const client=await h.db.connect();
   try{await client.query('BEGIN');await client.query(sql);await client.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[version,createHash('sha256').update(sql).digest('hex')]);await client.query('COMMIT');}
   catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
   expect(await eligible()).toBe(true);
   // Continue through the current schema before exercising the current App.
   await applyDraftTestMigrations(h,318);
   expect(await eligible()).toBe(true);
   const tab=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
   try{
    const box=tab.page.getByRole('region',{name:'开发草稿箱',exact:true});
    await box.getByRole('textbox',{name:'搜索草稿款号',exact:true}).fill(style);
    await box.getByRole('button',{name:`删除草稿 ${style}`,exact:true}).click();
    const response=tab.page.waitForResponse(r=>r.request().method()==='DELETE'&&r.url().endsWith(`/sources/${sourceId}/draft`));
    await tab.page.getByRole('alertdialog',{name:'删除开发草稿',exact:true}).getByRole('button',{name:'删除',exact:true}).click();
    const deleted=await response;expect(deleted.status(),await deleted.text()).toBe(200);
    await tab.page.getByText('开发草稿已删除。',{exact:true}).waitFor();
   }finally{await tab.close();}
   expect(await original()).toEqual(before);
   expect(await eligible()).toBe(false);
   await writeFile(join(h.evidence,'ui01-legacy-draft-facts.json'),JSON.stringify({sourceId,draftVersion:draft.version,owner:designer.actorId,
    lifecycle:'draft',historicalEvidence:['source_creation','initial_preparation_rule','sla_revision_1_no_route_no_anchors'],beforeEligible:false,afterMigrationEligible:true,deleteResult:200,originalRecordsUnchanged:true},null,2));
  }finally{await h.writeEvidence();await h.dispose();}
 });
});

(url?describe:describe.skip)('UI-02 effective development record can be corrected without inventing a clerk task',()=>{
 it('uses actual craft stations and one sewing input, retaining a saved two-by-two form',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-ui02-craft-stations-')),{fullApp:true,orderTimeFlow:true,orderTimeModel:true,workbenchNumberedCreation:true});
  try{
   await prepareRewashSettings(h.f);
   const actor=h.f.people['sample-designer']!,tab=await h.open(actor.actorId,1280,{},'/ui/digital-production?workspace=designer&section=create');
   try{
    const {page}=tab;await openNewWizard(page,'纯开发','裤子');
    await page.getByRole('combobox',{name:/^板类/}).click();
    expect(await page.getByRole('option',{name:'复版',exact:true}).count()).toBe(0);
    await page.getByRole('option',{name:'头版',exact:true}).click();
    await wizardNext(page);
    await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).waitFor();
    await page.getByRole('button',{name:'需要',exact:true}).click();
    await page.getByRole('checkbox',{name:'印花',exact:true}).check();
    await page.getByRole('checkbox',{name:'绣花',exact:true}).check();
    const station1=page.getByRole('combobox',{name:/^第 1 站工艺/}),station2=page.getByRole('combobox',{name:/^第 2 站工艺/});
    expect(await station1.innerText()).toContain('请选择');expect(await station2.innerText()).toContain('请选择');
    const making=page.getByRole('table',{name:'颜色尺码与制作件数',exact:true});
    await page.getByRole('button',{name:'添加颜色尺码行',exact:true}).click();
    await making.getByRole('textbox',{name:'第 1 行 颜色',exact:true}).fill('黑');
    await making.getByRole('textbox',{name:'第 1 行 尺码',exact:true}).fill('M');
    await making.getByRole('spinbutton',{name:'第 1 行 件数',exact:true}).fill('4');
    expect(await page.getByLabel('本轮打板总数量',{exact:true}).textContent()).toBe('4');
    expect(await page.getByRole('textbox',{name:'本轮打板数量',exact:true}).count()).toBe(0);
    const crop=page.locator('.development-making-grid > section');
    const positions=await crop.evaluateAll(cards=>cards.map(card=>{const box=card.getBoundingClientRect();return [box.x,box.y,box.width];}));
    expect(positions).toHaveLength(4);
    expect(positions[0]![0]).toBeLessThan(positions[1]![0]!);expect(positions[0]![1]).toBe(positions[1]![1]);
    expect(positions[2]![1]).toBe(positions[3]![1]);expect(positions[2]![1]).toBeGreaterThan(positions[0]![1]!);
    await station1.click();await page.getByRole('option',{name:'印花',exact:true}).click();
    await station2.click();await page.getByRole('option',{name:'绣花',exact:true}).click();
    const saving=page.waitForResponse(r=>r.request().method()==='PUT'&&/\/sources\/[a-f0-9-]+\/development$/.test(new URL(r.url()).pathname));
    await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
    const response=await saving;expect(response.status(),await response.text()).toBe(200);
    expect(await response.json()).toMatchObject({status:'draft',document:{craftOrderConfirmed:true,
     craftSteps:[{craftKind:'printing',sequence:1},{craftKind:'embroidery',sequence:2}],workbenchSheet:{sewingRows:[{color:'黑',size:'M',quantity:4}]}}});
    await page.getByText(/^开发资料与订购草稿已保存/).waitFor();
    await page.reload();await station1.waitFor();
    expect(await station1.innerText()).toContain('印花');expect(await station2.innerText()).toContain('绣花');
    expect(await making.getByRole('spinbutton',{name:'第 1 行 件数',exact:true}).inputValue()).toBe('4');
    await page.screenshot({path:join(h.evidence,'ui02-actual-craft-and-sewing.png'),fullPage:true});
   }catch(error){await writeFile(join(h.evidence,'ui02-craft-stations-failure.txt'),await tab.page.locator('body').innerText());throw error;}
   finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 });
 it('keeps the same pure development source through original preorder investment and formal conversion',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-order-type-conversion-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,orderTimeModel:true,workbenchNumberedCreation:true,merchandiserWorkbench:true});
  try{
   await prepareRewashSettings(h.f);
   const designer=h.f.people['sample-designer']!,merch=h.f.people.merchandiser!,root=h.f.root;
   const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),identity=new DigitalProductionIdentityService(h.db,true);
   const readiness=new ProductionReadinessService(h.db),instructions=new ProductionInstructionService(h.db,true),requests=h.orderTimeRequests!;
   const style='TEST-ORDER-TYPES-'+randomUUID(),scene=await h.f.scene('2026-11-19T04:00:00.000Z');
   await h.db.query("UPDATE digital_production_customers SET default_merchandiser_id=$1 WHERE code='PD'",[merch.actorId]);
   const {sourceId,published,retained,removed}=await h.f.runtime.run(scene,designer,async()=>{
    const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
    const document=initialDevelopmentDocument();
    const retained={...document.materials[0]!,materialId:randomUUID(),fabricType:'梭织' as const,name:'TEST 保留面料',quantity:'100',quantityUnit:'',supplier:'TEST 布行',specification:'40支',composition:'棉',color:'黑',width:''};
    const removed={...retained,materialId:randomUUID(),label:'配布 B',category:'配布' as const,fabricType:'梭织' as const,name:'TEST 移除面料'};
    const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
    const price=await new PatternRoomPriceService(h.db).quote(root,'category',category.price_id);
    const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:{
     ...document,craft:'印绣花',craftSteps:craftCoverageSteps,craftOrderConfirmed:true,quantity:1,materials:[retained,removed],files:[{attachmentId:await h.f.image(designer),kind:'款图'}],
     patternCategoryId:category.price_id,customerOrderDraft:{withOrder:false,order:InitialCustomerOrderDraftSchema.parse({
      customerCode:'PD',productGroup:'男装',designStyleNo:style,temporaryStyleNo:null,orderDate:'2026-11-19',contractDeliveryDate:null,
      lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}],
     })},
    }},randomUUID());
    const operation={kind:'development_publish' as const,sourceId,input:{expectedVersion:saved.version,patternOrder:{categoryId:category.price_id,priceVersion:price.version}}};
    const check=await requests.check(designer,operation);
    if(check.feasibility==='sufficient')await forms.publish(designer,sourceId,saved.version,randomUUID(),operation.input.patternOrder);
    else{
     const pending=await requests.submit(designer,{operation,fingerprint:check.fingerprint,reason:'TEST pure development publication'},randomUUID());
     const approved=await h.f.runtime.run(scene,root,()=>requests.apply(root,pending.requestId,{expectedVersion:pending.version,fingerprint:pending.check.fingerprint,acceptLate:true,overrides:{}},randomUUID()));
     expect(approved.state).toBe('applied');
    }
    return {sourceId,published:await forms.read(designer,sourceId),retained,removed};
   });
   const originalClock=await orderTimeCreated(h.db,{kind:'source',id:sourceId});
   const originalTasks=(await h.db.query("SELECT route_version,a.task_kind,t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 ORDER BY t.task_id",[sourceId])).rows;
   expect(originalClock).not.toBeNull();
   expect(originalTasks.length).toBeGreaterThan(0);
   await h.f.advance(scene,'2026-11-19T04:01:00.000Z');
   h.setCollectionScene(scene);
   const path=`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`;
   const tab=await h.open(designer.actorId,1440,{},path);
   try{
    const page=tab.page;
    await page.getByText('当前状态 · 纯开发',{exact:true}).waitFor();
    const open=page.getByRole('button',{name:'先投料，转预下单',exact:true});
    const panel=page.getByRole('region',{name:'先投料，转预下单',exact:true});
    const remove=async()=>{
     await panel.locator('section.development-material-inline-row').filter({hasText:removed.name}).getByRole('button',{name:'删除',exact:true}).click();
     await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
    };
    await open.click();await remove();
    await panel.getByRole('button',{name:'取消',exact:true}).click();
    expect((await h.db.query('SELECT 1 FROM digital_development_preorder_publications WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    expect((await forms.read(designer,sourceId)).document!.materials.map(m=>m.materialId)).toEqual([retained.materialId,removed.materialId]);
    await open.click();await remove();
    await panel.getByRole('textbox',{name:/投料数量/}).fill('96');
    await page.screenshot({path:join(evidence,'order-conversion-1440.png'),fullPage:true});
    await page.setViewportSize({width:390,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await page.screenshot({path:join(evidence,'order-conversion-390.png'),fullPage:true});
    await page.setViewportSize({width:1440,height:950});
    const pending=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/convert-to-preorder'));
    await panel.getByRole('button',{name:'确认转预下单',exact:true}).click();
    const response=await pending;expect(response.status(),await response.text()).toBe(200);
    expect(response.request().postDataJSON().materials).toMatchObject([{materialId:retained.materialId,quantity:'96',quantityUnit:'米'}]);
    const original=await response.json();
    expect(original).toMatchObject({sourceId,version:published.version});
    const key=response.request().headers()['idempotency-key']!;
    const replay=await tab.context.request.post(response.url(),{headers:{'idempotency-key':key},data:response.request().postDataJSON()});
    expect(replay.status(),await replay.text()).toBe(200);expect(await replay.json()).toEqual(original);
    const stale=await tab.context.request.post(response.url(),{headers:{'idempotency-key':randomUUID()},data:response.request().postDataJSON()});
    expect(stale.status()).toBe(409);
    await page.getByText('当前状态 · 预下单',{exact:true}).waitFor();
    expect((await forms.read(designer,sourceId)).document!.materials).toMatchObject([{materialId:retained.materialId,quantity:'96',quantityUnit:''}]);
    expect((await forms.publishedVersion(designer,sourceId,1,published.version)).document).toEqual(published.document);
    expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toEqual(originalClock);
    expect((await h.db.query("SELECT route_version,a.task_kind,t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 ORDER BY t.task_id",[sourceId])).rows).toEqual(originalTasks);
    expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
   }catch(error){await writeFile(join(evidence,'conversion-failure.txt'),await tab.page.locator('body').innerText());throw error;}
   finally{await tab.close();}
   await h.f.advance(scene,'2026-11-19T04:03:00.000Z');
   const work=await h.open(merch.actorId,1165,{},`/ui/digital-production?workspace=merchandiser&kind=preparation&search=${encodeURIComponent(style)}`);
   try{
    await work.page.getByRole('row').filter({hasText:style}).getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
    const form=work.page.getByRole('region',{name:'本单投面辅料',exact:true}).getByRole('group',{name:'投面辅料',exact:true});
    const materials=form.getByLabel('本次交接物料');
    await materials.selectOption(retained.materialId);
    expect(await materials.locator('option').allTextContents()).not.toContain(removed.name);
    await form.getByRole('combobox',{name:/^办理状态/}).selectOption('partial');
    expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
    await form.getByLabel('实际数量').fill('96');
    await form.getByLabel('单位',{exact:true}).fill('米');
    await form.getByLabel('本次情况 / 订正原因').fill('TEST 按确认清单实际投料');
    const saved=work.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/production-readiness/materials'));
    await form.getByRole('button',{name:'保存本项记录',exact:true}).click();
    const result=await saved;expect(result.status(),await result.text()).toBe(200);
    expect(result.request().postDataJSON()).not.toHaveProperty('occurredAt');
    expect(await result.json()).toMatchObject({facts:expect.arrayContaining([expect.objectContaining({kind:'material_investment',
     occurredAt:'2026-11-19T04:03:00.000Z',quantities:[expect.objectContaining({materialId:retained.materialId,quantity:96})]})])});
   }catch(error){await writeFile(join(evidence,'investment-failure.txt'),await work.page.locator('body').innerText());throw error;}
   finally{await work.close();}
   await h.f.advance(scene,'2026-11-19T04:04:00.000Z');
   const formalTab=await h.open(designer.actorId,1165,{},path);
   try{
    const page=formalTab.page;
    await page.getByRole('button',{name:'客户确认下单',exact:true}).click();
    await expectReadOnlyDevelopmentCraft(page,evidence,'preorder-conversion-craft');
    const form=page.getByRole('region',{name:'客户评语',exact:true});
    await form.getByRole('textbox',{name:'PO 1 正式款号 / PO',exact:true}).fill(style+'-PO');
    await form.getByRole('textbox',{name:'PO 1 颜色',exact:true}).fill('黑');
    await form.getByRole('textbox',{name:'尺码列 1',exact:true}).fill('M');
    await form.getByRole('textbox',{name:'PO 1 订购数量 1',exact:true}).fill('10');
    await form.locator('#development-po-date-1').fill('2027-04-30');
    await form.getByLabel('销售年份',{exact:true}).selectOption('2027');
    await form.getByLabel('销售系列',{exact:true}).selectOption('P03');
    await form.getByLabel('辅料是否需要对色',{exact:true}).selectOption('no');
    if(await form.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).isVisible()){
     await form.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).selectOption('known');
     expect(await form.getByRole('combobox',{name:'大货是否预缩',exact:true}).count()).toBe(0);
    }
    expect(await form.getByRole('button',{name:'保存开发资料草稿',exact:true}).count()).toBe(0);
    const check=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/order-time/check')&&r.request().postDataJSON().operation.kind==='confirm_order');
    const confirmed=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/confirm`)).catch(()=>null);
    await form.getByRole('button',{name:'确认下单',exact:true}).click();
    const checked=await check;expect(checked.status(),await checked.text()).toBe(200);
    const outcome=await checked.json();
    expect(['sufficient','insufficient','not_applicable'],JSON.stringify(outcome.coverage)).toContain(outcome.feasibility);
    if(outcome.feasibility==='insufficient'){
     await page.getByLabel('本单时效申请说明').fill('TEST 同一原单确认正式订单');
     const waiting=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/order-time/requests'));
     await page.getByRole('button',{name:'提交时效调整申请',exact:true}).click();
     const submitted=await waiting;expect(submitted.status(),await submitted.text()).toBe(200);
     const pending=await submitted.json();
     expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
     const approved=await h.f.runtime.run(scene,root,async()=>{
      const request=await requests.read(root,pending.requestId);
      return requests.apply(root,pending.requestId,{expectedVersion:request.version,fingerprint:request.check.fingerprint,acceptLate:true,overrides:{}},randomUUID());
     });
     expect(approved.state).toBe('applied');
    }else{
     const response=await confirmed;
     expect(response?.status(),await response?.text()).toBe(200);
    }
   }catch(error){await writeFile(join(evidence,'formal-conversion-failure.txt'),await formalTab.page.locator('body').innerText());throw error;}
   finally{await formalTab.close();}
   const rendered=await h.open(designer.actorId,1165,{},path);
   try{
    await rendered.page.getByText('当前状态 · 正式订单',{exact:true}).waitFor();
    const po=rendered.page.getByRole('region',{name:'逐 PO 数量与交期',exact:true});
    await po.getByText(style+'-PO',{exact:true}).waitFor();
    await po.getByText('M × 10',{exact:true}).waitFor();
    await po.getByText('2027-04-30',{exact:true}).waitFor();
    await rendered.page.screenshot({path:join(evidence,'order-conversion-formal.png'),fullPage:true});
   }finally{await rendered.close();}
   const confirmedOrders=(await h.db.query<{production_order_id:string;design_style_no:string}>('SELECT production_order_id,design_style_no FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows;
   expect(confirmedOrders).toMatchObject([{design_style_no:style}]);
   const confirm=confirmedOrders[0]!.production_order_id;
   expect((await forms.read(designer,sourceId)).document?.craftSteps).toEqual(craftCoverageSteps);
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toEqual(originalClock);
   expect(await orderTimeCreated(h.db,{kind:'order',id:confirm})).toMatchObject({at:'2026-11-19T04:04:00.000Z'});
   expect((await instructions.read(merch,confirm)).document.fabrics.map(row=>row.name)).toEqual([retained.name]);
   const current=await readiness.read(root,{kind:'order',id:confirm});
   expect(current.facts.find(fact=>fact.kind==='design_handover')?.handoverMaterials?.map(row=>row.materialId)).toEqual([retained.materialId]);
   expect(current.facts.find(fact=>fact.kind==='material_investment')?.quantities.map(row=>row.materialId)).toEqual([retained.materialId]);
   const warehouse=h.f.people.warehouse!;
   await h.f.runtime.run(scene,root,()=>readiness.assign(root,{kind:'order',id:confirm},{
    expectedVersion:0,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 原收料入口',
   },randomUUID()));
   const warehouseTab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive');
   try{
    const page=warehouseTab.page,queue=page.getByRole('region',{name:'待收料',exact:true});
    await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料'}).fill(style);
    const [receipt]=await Promise.all([page.waitForResponse(response=>response.url().includes('/warehouse/receipts?')&&response.url().includes(style)),
     queue.getByRole('button',{name:'搜索',exact:true}).click()]);
    expect(receipt.status(),await receipt.text()).toBe(200);
    expect((await receipt.json()).items).toMatchObject([{materialId:retained.materialId}]);
    expect(await queue.getByText(removed.name).count()).toBe(0);
    await queue.getByRole('link',{name:'实际收料',exact:true}).click();
    await page.getByRole('region',{name:'仓库实际收料',exact:true}).getByText(retained.name,{exact:false}).first().waitFor();
   }finally{await warehouseTab.close();}
   expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount).toBe(1);
  }finally{await h.writeEvidence();await h.dispose();}
 });
 it('fills missing procurement quantity from the original customer-order confirmation before submitting',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-ui02-original-conversion-')),{fullApp:true,developmentPdf:true,workbenchNumberedCreation:true});
  try{
   const designer=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
   const style='TEST-UI02-CONVERT-'+randomUUID(),{sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,
    temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument(),materialId=randomUUID(),craftBoard=await h.f.image(designer);
   Object.assign(doc,{craft:'印绣花',craftSteps:craftCoverageSteps,craftOrderConfirmed:true,templateConfirmed:true,sizeTableInitialized:true,quantity:2,documentFormatVersion:2,sizes:['M'],sizeQuantities:[2],measurements:[],
    craftRequirements:[{stepKey:'printing',part:'左幅',specification:'原规格',instructions:'转单只读原说明',attachmentIds:[craftBoard]}],
    workbenchSheet:{version:1,styleName:'TEST 开发品名',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',
     sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:2}]},files:[{attachmentId:await h.f.image(designer),kind:'款图'},{attachmentId:craftBoard,kind:'工艺开发板'}]});
   doc.materials=[{...doc.materials[0]!,materialId,fabricType:'梭织' as const,name:'TEST 原主料',specification:'40支',supplier:'原供应商',width:'150',composition:'棉'}];
   const buttonId=randomUUID();
   doc.materials.push({...doc.materials[0]!,category:'辅料',label:'纽扣',materialId:buttonId,name:'TEST 原纽扣',
    pricingUnit:'粒',unitPrice:'0.35',quantity:'',quantityUnit:''});
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   const published=await forms.publish(designer,sourceId,saved.version,randomUUID());
   await forms.saveWorkbenchBasics(designer,sourceId,{roundNumber:1,documentVersion:published.version,expectedRevision:0,brand:'TEST 原品牌',referenceNote:'TEST 原参考说明'},randomUUID());
   const tab=await h.open(designer.actorId,1165,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
   try{
    const {page}=tab;
    await page.locator('details.designer-order-area:has(> #designer-order-customer) > summary').click();
    await page.getByRole('button',{name:'客户确认下单',exact:true}).click();
    await expectReadOnlyDevelopmentCraft(page,h.evidence,'direct-conversion-craft');
    const craftLink=await page.getByRole('link',{name:'查看印花附件 1原件',exact:true}).getAttribute('href');
    expect(craftLink).toContain(`/sources/${sourceId}/development/versions/${published.version}/attachments/${craftBoard}?round=1`);
    expect((await page.request.get(new URL(craftLink!,page.url()).href,{maxRedirects:0})).status()).toBe(302);
    const form=page.getByRole('region',{name:'客户评语',exact:true}),submit=form.getByRole('button',{name:'确认下单',exact:true});
    const correction=form.getByRole('group',{name:'转正前补齐原开发资料',exact:true});
    await correction.waitFor();expect(await submit.isDisabled()).toBe(true);
    const mismatch=await page.request.put(h.base+`/api/digital-production/sources/${sourceId}/development/designer-correction`,{
     headers:{'idempotency-key':randomUUID()},data:{roundNumber:1,expectedDocumentVersion:published.version,
      materialQuantities:[{materialId:buttonId,quantity:'12',quantityUnit:'个'}],reason:'TEST 错误单位不得生成新版本'}});
    expect(mismatch.status()).toBe(409);
    expect(await mismatch.text()).toContain('原价单位与拟补单位不同');
    await correction.getByRole('textbox',{name:/TEST 原主料 备料数量/}).fill('500');
    await correction.getByRole('textbox',{name:/TEST 原纽扣 备料数量/}).fill('12');
    await correction.getByRole('combobox',{name:/TEST 原纽扣 数量单位/}).click();
    await page.getByRole('option',{name:'粒',exact:true}).click();
    await correction.getByRole('textbox',{name:/本次订正理由/}).fill('TEST 同一原材料补齐真实数量');
    const updated=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/designer-correction'));
    await correction.getByRole('button',{name:'保存本轮资料订正',exact:true}).click();
    const response=await updated;expect(response.status(),await response.text()).toBe(200);
    expect(response.request().postDataJSON()).toMatchObject({expectedDocumentVersion:published.version,materialQuantities:[{materialId,quantity:'500',quantityUnit:'米'},
      {materialId:buttonId,quantity:'12',quantityUnit:'粒'}]});
    await correction.waitFor({state:'hidden'});
    await form.getByRole('textbox',{name:'PO 1 正式款号 / PO',exact:true}).fill(style+'-PO');
    await form.getByRole('textbox',{name:'PO 1 颜色',exact:true}).fill('黑');
    await form.getByRole('textbox',{name:'尺码列 1',exact:true}).fill('M');
    await form.getByRole('textbox',{name:'PO 1 订购数量 1',exact:true}).fill('2');
    await form.locator('#development-po-date-1').fill('2027-04-30');
    await form.getByLabel('辅料是否需要对色',{exact:true}).selectOption('no');
    if(await form.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).isVisible()){
     await form.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).selectOption('known');
     expect(await form.getByRole('combobox',{name:'大货是否预缩',exact:true}).count()).toBe(0);
    }
    const confirmation=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/confirm`));
    await submit.click();
    const confirmed=await confirmation;expect(confirmed.status(),await confirmed.text()).toBe(200);
    expect(confirmed.request().postDataJSON()).not.toHaveProperty('craftSteps');
    expect(confirmed.request().postDataJSON()).not.toHaveProperty('craftRequirements');
    expect((await h.db.query('SELECT count(*)::int AS n FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows[0]?.n).toBe(1);
    expect((await forms.read(designer,sourceId)).document?.craftRequirements).toEqual(published.document?.craftRequirements);
    const exact=await forms.publishedVersion(designer,sourceId,1,published.version);
    expect(exact.document).toEqual(published.document);
    expect(exact.document.materials[1]).toMatchObject({quantity:'',quantityUnit:'',pricingUnit:'粒',unitPrice:'0.35'});
    expect(exact.document.materials[1]).not.toHaveProperty('lineTotal');
    expect(exact.document.materialSupplierCatalog).toBeUndefined();
    const current=await forms.read(designer,sourceId);
    expect(current).toMatchObject({roundNumber:1,version:published.version+1,document:{workbenchSheet:{referenceNote:'TEST 原参考说明'},
     materials:[{materialId,quantity:'500',quantityUnit:'米'},
      {materialId:buttonId,quantity:'12',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',lineTotal:'4.2'}],craftSteps:craftCoverageSteps,craftOrderConfirmed:true}});
    const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    for(const version of [published.version,current.version]){
     const pdf=await page.request.get(h.base+`/api/digital-production/sources/${sourceId}/development/versions/${version}/pdf?round=1`);
     expect(pdf.status(),pdf.ok()?undefined:await pdf.text()).toBe(200);
     const bytes=await pdf.body();
     await writeFile(join(h.evidence,`button-correction-v${version}.pdf`),bytes);
     const loader=getDocument({data:new Uint8Array(bytes)});
     try{
      const printed=await loader.promise,lines:string[]=[];
      for(let n=1;n<=printed.numPages;n++){
       const content=await (await printed.getPage(n)).getTextContent();
       lines.push(content.items.map(item=>'str'in item?item.str:'').join(''));
      }
      const text=lines.join('').replace(/\s+/g,'');
      expect(text).toContain('材料单价：0.35元/粒');
      if(version===published.version){
       expect(text).not.toContain('数量：12粒');
       expect(text).not.toContain('总价：');
      }else{
       expect(text).toContain('数量：12粒');
       expect(text).toContain('总价：4.2');
      }
     }finally{await loader.destroy();}
    }
   }catch(error){await writeFile(join(h.evidence,'ui02-original-conversion-failure.txt'),await tab.page.locator('body').innerText());throw error;}
   finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 });
 async function seedPriorUi02Publication(h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>,designer:Awaited<ReturnType<typeof supplychainSettingsBrowser>>['f']['root'],sourceId:string,version:number){
   // Isolated historical input: pre-UI-02 allowed an empty brand in this exact
   // shape. Seed the one prior publication from a draft without changing a
   // published row or asking today's new-publication guard to allow it.
   const client=await h.db.connect();
   try{
    await client.query('BEGIN');
    const {taskId}=await new DigitalProductionTaskService(h.db).createWithClient(client,designer,{resource:{kind:'source',id:sourceId},kind:'development_materials',routeId:randomUUID(),routeVersion:1,occurrence:1,assigneeId:h.f.people['development-clerk']!.actorId});
    expect((await client.query(`UPDATE digital_development_documents SET status='published',published_at=CURRENT_TIMESTAMP,task_id=$3,
     document=jsonb_set(document,'{workbenchSheet,brand}',to_jsonb(''::text)),version=version+1
     WHERE source_id=$1 AND version=$2 AND status='draft'`,[sourceId,version,taskId])).rowCount).toBe(1);
    await client.query('COMMIT');
   }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
 }
 it.each([true,false])('confirms the original legacy sheet with numbered creation=%s and the matching effective basics policy',async(enabled)=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-ui02-review-confirmation-')),{fullApp:true,workbenchNumberedCreation:enabled});
  try{
   const designer=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
   const style='TEST-UI02-EFFECTIVE-'+randomUUID(),{sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,
    temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument(),materialId=randomUUID();
   Object.assign(doc,{templateConfirmed:true,sizeTableInitialized:true,quantity:2,documentFormatVersion:2,sizes:['M'],sizeQuantities:[2],measurements:[],
    workbenchSheet:{version:1,styleName:'TEST 原品名',brand:'TEST 当前发布夹具前置',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',
     sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:2}]},files:[{attachmentId:await h.f.image(designer),kind:'款图'}]});
   doc.materials=[{...doc.materials[0]!,materialId,fabricType:'梭织' as const,name:'TEST 原主料',specification:'40支',supplier:'原供应商',width:'150',composition:'棉',
    ...(enabled?{quantity:'500',quantityUnit:'米'}:{})}];
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   await seedPriorUi02Publication(h,designer,sourceId,saved.version);
   const published=await forms.read(designer,sourceId);expect(published.document?.workbenchSheet?.brand).toBe('');
   const tab=await h.open(designer.actorId,1165,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
   try{
    const {page}=tab;
    const original=new URL(`/api/digital-production/sources/${sourceId}/development`,page.url()).href;
    const notes=await page.request.put(original+'/workbench-basics',{headers:{'idempotency-key':randomUUID()},
     data:{roundNumber:1,documentVersion:published.version,expectedRevision:0,brand:'TEST 已有效登记的品牌',referenceNote:'TEST 此版原登记说明'}});
    expect(notes.status(),await notes.text()).toBe(enabled?409:404);
    if(enabled){
     const read=await (await page.request.get(original)).json();
     expect(read.version).toBe(published.version);
     expect(read.document.workbenchSheet.brand).toBe('');
     expect(read.workbenchBasics).toBeUndefined();
     await page.reload();
    }
    const summary=page.locator('#designer-order-customer');
    if(enabled)await summary.click();
    else{
     let release=()=>{};
     const held=new Promise<void>(resolve=>{release=resolve;});
     const path='**/api/digital-production/access/options';
     await page.route(path,async route=>{await held;await route.continue();});
     try{await page.reload({waitUntil:'domcontentloaded'});await summary.click();
      expect(await summary.evaluate(element=>(element.parentElement as HTMLDetailsElement).open)).toBe(true);
     }finally{release();}
    }
    await page.getByRole('button',{name:'客户确认下单',exact:true}).click();
    const form=page.getByRole('region',{name:'客户评语',exact:true});
    await form.getByRole('textbox',{name:'PO 1 正式款号 / PO',exact:true}).fill(style+'-PO');
    await form.getByRole('textbox',{name:'PO 1 颜色',exact:true}).fill('黑');
    await form.getByRole('textbox',{name:'尺码列 1',exact:true}).fill('M');
    await form.getByRole('textbox',{name:'PO 1 订购数量 1',exact:true}).fill('2');
    await form.locator('#development-po-date-1').fill('2027-04-30');
    await form.getByLabel('辅料是否需要对色',{exact:true}).selectOption('no');
    if(await form.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).isVisible()){
     await form.getByRole('combobox',{name:'大货工艺是否确定',exact:true}).selectOption('known');
     expect(await form.getByRole('combobox',{name:'大货是否预缩',exact:true}).count()).toBe(0);
    }
    expect(await form.getByRole('group',{name:'转正前补齐原开发资料',exact:true}).count()).toBe(0);
    const confirmed=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/confirm`));
    await form.getByRole('button',{name:'确认下单',exact:true}).click();
    const response=await confirmed;expect(response.status(),await response.text()).toBe(200);
    expect((await forms.read(designer,sourceId)).version).toBe(published.version);
    expect((await h.db.query('SELECT count(*)::int AS n FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows[0]?.n).toBe(1);
    expect((await h.db.query('SELECT 1 FROM digital_development_amendments WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
   }catch(error){await writeFile(join(h.evidence,'original-review-confirmation-failure.txt'),await tab.page.locator('body').innerText());throw error;}
   finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 });
 it('corrects required original data through the published resume-confirmation page before creating the same order',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-ui02-review-resume-')),{fullApp:true,workbenchNumberedCreation:true});
  try{
   const designer=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
   const style='TEST-UI02-RESUME-'+randomUUID(),{sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument(),materialId=randomUUID();
   Object.assign(doc,{templateConfirmed:true,sizeTableInitialized:true,quantity:2,documentFormatVersion:2,sizes:['M'],sizeQuantities:[2],measurements:[],
    workbenchSheet:{version:1,styleName:'TEST 原续办品名',brand:'',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',
     sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:2}]},files:[{attachmentId:await h.f.image(designer),kind:'款图'}],
    customerOrderDraft:{withOrder:true,stage:'formal',order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:style,
     orderDate:'2026-11-25',temporaryStyleNo:null,contractDeliveryDate:null,lines:[{formalPoNo:style+'-PO',color:'黑',deliveryDate:null,
      customerDeliveryDate:'2027-04-30',sizes:[{size:'M',quantity:'2'}]}]})}});
   doc.materials=[{...doc.materials[0]!,materialId,fabricType:'梭织' as const,name:'TEST 原续办主料',specification:'40支',supplier:'原供应商',width:'150',composition:'棉'}];
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   await seedPriorUi02Publication(h,designer,sourceId,saved.version);
   const original=await forms.read(designer,sourceId);
   expect(original).toMatchObject({version:saved.version+1,status:'published',document:{customerOrderDraft:{withOrder:true},workbenchSheet:{brand:''}}});
   const tab=await h.open(designer.actorId,1165,{},`/ui/digital-production?development=${sourceId}`);
   try{
    const {page}=tab;page.setDefaultTimeout(12000);
    await page.getByRole('button',{name:'查看已发布资料、版本与办理',exact:true}).waitFor();
    const submit=page.getByRole('button',{name:'确认客户订单',exact:true}),editor=page.getByRole('group',{name:'转正前补齐原开发资料',exact:true});
    await editor.waitFor();expect(await submit.isDisabled()).toBe(true);
    expect(await editor.getByRole('textbox',{name:/^品牌/}).count()).toBe(0);
    await editor.getByRole('textbox',{name:/TEST 原续办主料 备料数量/}).fill('500');
    await editor.getByRole('textbox',{name:/本次订正理由/}).fill('TEST 由原续办入口补齐旧资料');
    const changed=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/development/designer-correction`));
    await editor.getByRole('button',{name:'保存本轮资料订正',exact:true}).click();
    const corrected=await changed;expect(corrected.status(),await corrected.text()).toBe(200);
    expect(corrected.request().postDataJSON()).toMatchObject({roundNumber:1,expectedDocumentVersion:original.version,materialQuantities:[{materialId,quantity:'500',quantityUnit:'米'}]});
    await editor.waitFor({state:'hidden'});
    const color=page.getByLabel('辅料是否需要对色',{exact:true});if(await color.count()&&!await color.isDisabled())await color.selectOption('no');
    const confirmed=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(`/sources/${sourceId}/confirm`));
    await submit.click();const response=await confirmed;expect(response.status(),await response.text()).toBe(200);
    expect((await h.db.query('SELECT count(*)::int AS n FROM digital_production_orders WHERE source_id=$1',[sourceId])).rows[0]?.n).toBe(1);
    expect((await forms.publishedVersion(designer,sourceId,1,original.version)).document).toEqual(original.document);
   }catch(error){await writeFile(join(h.evidence,'original-resume-confirmation-failure.txt'),await tab.page.locator('body').innerText());throw error;}
   finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 });
 it('locks basic writes only after customer approval and lets the original designer request just one PO date',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-final-customer-browser-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true});
  try{
   const designer=h.f.people['sample-designer']!,merch=h.f.people.merchandiser!,root=h.f.root;
   const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
   const style='TEST-CUSTOMER-LOCK-'+randomUUID(),{sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument();Object.assign(doc,{templateConfirmed:true,sizeTableInitialized:true,quantity:2,sizes:['M'],sizeQuantities:[2],measurements:[],materials:[],
    workbenchSheet:{version:1,styleName:'TEST 原品名',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'原版型',sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:2}]},
    files:[{attachmentId:await h.f.image(designer),kind:'款图'}]});
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   const published=await forms.publish(designer,sourceId,saved.version,randomUUID());
   // Attach the existing technical policy to the real source-creation event, without fabricating feedback or approval.
   const db=await h.db.connect();try{
    const event=(await db.query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[sourceId])).rows[0]!;
    await captureTechnicalEnrollment(db,designer.actorId,sourceId,event.id);
   }finally{db.release();}
   const now=new Date().toISOString(),day=beijingCalendarDate(new Date(now)),delivery=beijingCalendarDate(new Date(Date.now()+180*86400000)),newDate=beijingCalendarDate(new Date(Date.now()+183*86400000));
   const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:Number(day.slice(0,4)),salesSeries:'P03',
    requiresColorMatching:false,designStyleNo:style,orderDate:day,primaryMerchandiserId:merch.actorId,lines:['黑','白'].map((color,i)=>({formalPoNo:`${style}-PO${i+1}`,color,
     customerDeliveryDate:delivery,sizes:[{size:'M',quantity:1}]}))}),randomUUID(),sourceId);
   const parent=`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`;
   const tab=await h.open(designer.actorId,1440,{},parent),rootTab=await h.open(root.actorId,1165),other=await h.open((await h.dedicated('sample_designer')).id,1165);
   try{
    const path=h.base+`/api/digital-production/sources/${sourceId}`,key=()=>({'idempotency-key':randomUUID()});
    const base=h.base+`/api/digital-production/orders/${order.productionOrderId}/instruction`;
    const datePermission=async()=>{
     const read=await tab.page.request.get(base);expect(read.status(),await read.text()).toBe(200);return read.json();
    };
    const applicantPermission=()=>new PoCustomerDateService(h.db).read(designer,order.productionOrderId);
    const save=async(revision:number,referenceNote:string,brand='TEST 原品牌')=>tab.page.request.put(`${path}/development/workbench-basics`,{headers:key(),data:{roundNumber:1,documentVersion:published.version,expectedRevision:revision,brand,referenceNote}});
    const feedback=async(expectedVersion:number,isFinal:boolean,decision:string)=>{
     const actual=await tab.page.request.post(`${path}/execution/technical/comments`,{headers:key(),data:{roundNumber:1,scopeRef:'整款',expectedVersion,isFinal,decision,text:'TEST 原入口客户反馈',evidenceRefs:[],evidenceNote:'TEST 客户邮件',occurredAt:null}});
     expect(actual.status(),await actual.text()).toBe(200);return actual.json();
    };
    expect(await feedback(0,false,'noted')).toMatchObject({version:1,reviewTaskId:null});
    const forged=await save(0,'原说明','TEST 更换客户');
    expect(forged.status()).toBe(409);
    const before=await save(0,'TEST 普通评语后仍可修改');expect(before.status(),await before.text()).toBe(200);
    expect((await datePermission()).canRequestDate).toBe(false);
    await feedback(1,true,'changes_required');
    const change=await save(1,'TEST 要求修改后仍可改说明');expect(change.status(),await change.text()).toBe(200);
    const notApproved=await datePermission(),po=notApproved.customerPoDates[0];
    expect(notApproved.canRequestDate).toBe(false);
    expect(await applicantPermission()).toMatchObject({canRequestDate:false,canApproveDate:false});
    const early=await tab.page.request.post(base+'/date-requests',{headers:key(),data:{orderVersion:notApproved.currentOrderVersion,reason:'TEST 未经客户认可',changes:[{lineId:po.lineId,date:newDate,expectedVersion:po.version}]}});
    expect(early.status(),await early.text()).toBe(403);
    expect((await (await rootTab.page.request.get(base)).json()).canRequestDate).toBe(true);
    expect(await feedback(2,true,'approved')).toMatchObject({version:3,reviewTaskId:null});
    const stale=await save(2,'TEST 不得覆盖旧页面');expect(stale.status(),await stale.text()).toBe(409);
    const direct=await rootTab.page.request.put(`${path}/development/designer-correction`,{headers:key(),data:{roundNumber:1,expectedDocumentVersion:published.version,styleName:'TEST Root 不得绕过',materialQuantities:[],reason:'TEST 旧入口'}});
    expect(direct.status(),await direct.text()).toBe(409);
    const revision={basedOnRound:1,document:{...published.document,measurements:[{name:'袖长',values:['58']}],
     workbenchSheet:{...published.document!.workbenchSheet!,styleName:'TEST 不得藏改品名'}},origin:'客户新增要求',customerComment:'TEST 技术复版',internalProblem:'',explanation:'',categories:['尺寸'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板'};
    const hidden=await tab.page.request.put(`${path}/development/round-draft`,{headers:key(),data:{expectedDraftVersion:0,revision}});
    expect(hidden.status(),await hidden.text()).toBe(409);
    expect((await hidden.json()).error.message).toContain('订单基本资料不可修改');
    const legitimate=await tab.page.request.put(`${path}/development/round-draft`,{headers:key(),data:{expectedDraftVersion:0,revision:{...revision,document:{...revision.document,workbenchSheet:published.document!.workbenchSheet}}}});
    expect(legitimate.status(),await legitimate.text()).toBe(200);
    const revisionDraft=(await h.db.query('SELECT payload FROM digital_development_round_drafts WHERE source_id=$1',[sourceId])).rows[0]?.payload;
    expect(revisionDraft.document).toMatchObject({measurements:[{name:'袖长',values:['58']}],workbenchSheet:{styleName:'TEST 原品名',brand:'TEST 原品牌',referenceNote:'TEST 要求修改后仍可改说明'}});
    expect((await h.db.query("SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action='development_workbench_basics_saved'",[sourceId])).rows[0]?.n).toBe(2);
    await tab.page.reload();
    await tab.page.getByText('客户已最终确认，订单基本资料不可修改',{exact:true}).waitFor();
    expect(await tab.page.getByRole('button',{name:'修改基本资料',exact:true}).count()).toBe(0);
    await tab.page.screenshot({path:join(evidence,'basic-order-info-locked.png'),fullPage:true});
    const sheet=await datePermission();expect(sheet).toMatchObject({canRequestDate:true,canApproveDate:false,canEdit:false});
    expect(await applicantPermission()).toMatchObject({canRequestDate:true,canApproveDate:false});
    const [poA,poB]=sheet.customerPoDates;
    const data={orderVersion:sheet.currentOrderVersion,reason:'TEST 只申请 PO A',changes:[{lineId:poA.lineId,date:newDate,expectedVersion:poA.version}]};
    expect([403,404]).toContain((await other.page.request.post(base+'/date-requests',{data,headers:key()})).status());
    await tab.page.getByRole('link',{name:'申请变更客户交期',exact:true}).click();
    await tab.page.getByRole('checkbox',{name:`选择 ${poA.poNumber} ${poA.color}`,exact:true}).check();
    await tab.page.getByLabel('新客户交期',{exact:true}).fill(newDate);
    await tab.page.getByLabel('交期变更原因',{exact:true}).fill(data.reason);
    const submitting=tab.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/date-requests'));
    await tab.page.getByRole('button',{name:'申请所选 PO 变更',exact:true}).click();
    const request=await submitting;expect(request.status(),await request.text()).toBe(200);
    const pending=await request.json();expect(pending.customerPoDates).toEqual([poA,poB]);
    await tab.page.screenshot({path:join(evidence,'customer-po-date-pending.png'),fullPage:true});
    const item=pending.dateRequests.find((row:{status:string})=>row.status==='待批准');expect(item).toBeDefined();
    const decision=base+`/date-requests/${item.requestId}/decision`;
    expect((await tab.page.request.post(decision,{data:{approved:true},headers:key()})).status()).toBe(403);
    const manager=await h.open(h.f.people['production-management']!.actorId,1165);
    try{const approved=await manager.page.request.post(decision,{data:{approved:true},headers:key()});expect(approved.status(),await approved.text()).toBe(200);}
    finally{await manager.close();}
    const downstream=await identity.read(merch,order.productionOrderId);
    expect(downstream.lines.find(line=>line.lineId===poA.lineId)?.customerDeliveryDate).toBe(newDate);
    expect(downstream.lines.find(line=>line.lineId===poB.lineId)?.customerDeliveryDate).toBe(delivery);
    const dates=await (await tab.page.request.get(base)).json();
    expect(dates.customerPoDates).toEqual([{...poA,date:newDate,version:poA.version+1,source:'approved_customer_change'},poB]);
   }finally{await Promise.all([tab.close(),rootTab.close(),other.close()]);}
  }finally{await h.writeEvidence();await h.dispose();}
 });
 it('blocks the next board round until the exact previous sample passes tail check and internal handover',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-board-output-gate-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true});
  try{
   const designer=h.f.people['sample-designer']!,root=h.f.root;
   await boardOutputActors(h);
   const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
   const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-OUTPUT-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument();
   Object.assign(doc,{quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['48']}],
    workbenchSheet:{version:1,styleName:'TEST 按本轮出样',gender:'男装',boardType:'头版',brand:'TEST 原品牌',processingSelected:true,referenceNote:'',sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]},
    files:[{attachmentId:await h.f.image(designer),kind:'款图'}]});
   doc.materials=[{...doc.materials[0]!,fabricType:'梭织' as const,name:'TEST 样板主布',supplier:'TEST 原布行',quantity:'5',quantityUnit:'米',color:'黑',composition:'棉',width:'150',specification:'40支',requiredThisRound:true}];
   const draft=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   const category=(await h.db.query("SELECT price_id AS id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   await forms.publish(designer,sourceId,draft.version,randomUUID(),{categoryId:category.id,priceVersion:category.version});
   const policy=await h.db.connect();try{
    const event=(await policy.query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[sourceId])).rows[0]!;
    await captureTechnicalEnrollment(policy,designer.actorId,sourceId,event.id);
   }finally{policy.release();}
   const link=(await h.db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[sourceId])).rows[0]!;
   const tab=await h.open(designer.actorId,1440,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
   try{
    const page=tab.page,button=page.getByRole('button',{name:'发起复版',exact:true}),dialog=page.getByRole('dialog',{name:'复版编辑',exact:true});
    page.setDefaultTimeout(30000);
    await button.waitFor();
    if(await button.isEnabled()){
     await button.click();await dialog.waitFor();
     await dialog.getByLabel('本次修改说明',{exact:true}).fill('TEST 未出样不能派下一轮');
     const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/round-publish'));
     await dialog.getByRole('button',{name:'发布复版',exact:true}).click();const response=await result;
     const next=await forms.read(root,sourceId);
     const native=await h.patternOrders!.get(root,link.order_id);
     const receipt={status:response.status(),round:next.roundNumber,nativeStatus:native.status,nativeRounds:native.rounds.length};
     await writeFile(join(evidence,'original-premature-publication.json'),JSON.stringify(receipt));
     expect(receipt,'original browser published a new development round before the native handover').toMatchObject({status:409,round:1,nativeRounds:1});
    }
    const path=h.base+`/api/digital-production/sources/${sourceId}/development`,key=()=>({'idempotency-key':randomUUID()});
    const intent=(version:number,round:number,document:typeof doc)=>({basedOnRound:round,origin:'客户新增要求',
     customerComment:'',internalProblem:'',explanation:'',categories:['其他'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板',document,
     boardBrief:{basisVersion:version,note:'TEST 已知上一轮正式资料的复版说明',references:[],uploads:[]}});
    const counts=async()=>({
     development:(await h.db.query('SELECT round_number FROM digital_development_rounds WHERE source_id=$1 ORDER BY round_number',[sourceId])).rows.map(r=>r.round_number),
     native:(await h.patternOrders!.get(root,link.order_id)).rounds.length,
     waiting:(await h.db.query(`SELECT count(*)::int AS n FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
       WHERE a.source_id=$1 AND t.route_version>(SELECT coalesce(max(round_number),1) FROM digital_development_rounds WHERE source_id=$1)`,[sourceId])).rows[0].n});
    const blocked=async(round:number)=>{
     await button.waitFor();expect(await button.isDisabled()).toBe(true);
     await page.getByText(new RegExp(`第 ${round} 轮还没完成出样`)).waitFor();
    };
    await blocked(1);
    const currentBasis=await forms.read(designer,sourceId);
    const firstIntent=intent(currentBasis.version,1,currentBasis.document!);
    const firstWrite=await page.request.put(path+'/round-draft',{headers:key(),data:{expectedDraftVersion:0,revision:firstIntent}});
    expect(firstWrite.status(),await firstWrite.text()).toBe(409);
    const disguised=await page.request.put(path+'/round-draft',{headers:key(),data:{expectedDraftVersion:0,
     revision:{...firstIntent,boardBrief:undefined,origin:'内部发现',internalProblem:'TEST 手工路径不能冒充真实尾查退回'}}});
    expect(disguised.status(),await disguised.text()).toBe(409);
    expect(await counts()).toEqual({development:[],native:1,waiting:0});
    // Import only the already-existing historical draft shape. All new work, including release, goes via the real app.
    await h.db.query('INSERT INTO digital_development_round_drafts(source_id,version,based_on_round,payload,updated_by) VALUES($1,1,1,$2,$3)',[sourceId,JSON.stringify(firstIntent),designer.actorId]);
    await page.reload();await page.getByRole('button',{name:'继续复版',exact:true}).click();await dialog.waitFor();
    await page.screenshot({path:join(evidence,'round-1-retained-draft-blocked.png')});
    const retainedNote=dialog.getByRole('region',{name:'本次修改要求',exact:true}).locator('textarea');
    expect(await retainedNote.count(),await dialog.innerText()).toBe(1);
    expect(await retainedNote.inputValue()).toBe(firstIntent.boardBrief.note);
    expect(await dialog.getByRole('button',{name:'发布复版',exact:true}).isDisabled()).toBe(true);
    const oldDraft=await page.request.post(path+'/round-publish',{headers:key(),data:{expectedDraftVersion:1,basedOnRound:1}});
    expect(oldDraft.status(),await oldDraft.text()).toBe(409);
    expect((await h.db.query('SELECT version FROM digital_development_round_drafts WHERE source_id=$1',[sourceId])).rows).toEqual([{version:1}]);
    await dialog.getByRole('button',{name:'返回本单资料',exact:true}).click();
    const step1=await boardOutputSteps(h,sourceId,1,tab);
    let gate=await (await page.request.get(path+'/rounds')).json();expect(gate.boardSample).toMatchObject({roundNumber:1,ready:false,message:expect.stringContaining('尾查')});
    await step1.tail();gate=await (await page.request.get(path+'/rounds')).json();
    expect(gate.boardSample).toMatchObject({roundNumber:1,ready:false,message:expect.stringContaining('内部交接')});
    const ready1=await step1.handover();
    // A later catalogue price must never replace the actual first agreement.
    await new PatternRoomPriceService(h.db).change(root,'category',category.id,
      {version:category.version,amount:'23.000',enabled:true,reason:'TEST 复版前改目录价'},randomUUID());
    const publishRound=async(label:'发起复版'|'继续复版',previous:number)=>{
     await page.reload();await page.getByRole('button',{name:label,exact:true}).click();await dialog.waitFor();
     if(label==='发起复版')await dialog.getByLabel('本次修改说明',{exact:true}).fill(`TEST 正常制作轮 ${previous+1}`);
     const publication=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/round-publish'));
     await dialog.getByRole('button',{name:'发布复版',exact:true}).click();const response=await publication;
     expect(response.status(),await response.text()).toBe(200);expect(await response.json()).toMatchObject({sourceId,roundNumber:previous+1});
     const retry=await page.request.post(path+'/round-publish',{headers:{'idempotency-key':response.request().headers()['idempotency-key']!},data:response.request().postDataJSON()});
     expect(retry.status(),await retry.text()).toBe(200);expect(await retry.json()).toEqual(await response.json());
     const stale=await page.request.post(path+'/round-publish',{headers:key(),data:response.request().postDataJSON()});
     expect(stale.status(),await stale.text()).toBe(409);
     await dialog.waitFor({state:'hidden'});
    };
    await publishRound('继续复版',1);
    const order2=await h.patternOrders!.get(root,link.order_id);
    expect(order2.currentRoundId).not.toBe(ready1);expect(await counts()).toEqual({development:[2],native:2,waiting:0});
    await page.reload();await blocked(2);
    const round2=await forms.read(root,sourceId),nextIntent=intent(round2.version,2,round2.document!);
    const next=await page.request.put(path+'/round-draft',{headers:key(),data:{expectedDraftVersion:0,revision:nextIntent}});
    expect(next.status(),await next.text()).toBe(409);
    const old=await page.request.put(path+'/round-draft',{headers:key(),data:{expectedDraftVersion:0,revision:firstIntent}});
    expect(old.status(),await old.text()).toBe(409);
    await page.screenshot({path:join(evidence,'round-2-start-blocked.png')});
    const step2=await boardOutputSteps(h,sourceId,2,tab);
    await step2.tail();expect((await (await page.request.get(path+'/rounds')).json()).boardSample).toMatchObject({roundNumber:2,ready:false,message:expect.stringContaining('内部交接')});
    const ready2=await step2.handover();
    const amounts=(await h.db.query(`SELECT round_id,amount::text,wage_eligible_at IS NOT NULL AS eligible FROM pattern_room_segments
      WHERE round_id=ANY($1::uuid[])`,[[ready1,ready2]])).rows;
    expect(ready2).not.toBe(ready1);
    expect(amounts).toHaveLength(2);
    for(const id of [ready1,ready2])expect(amounts.find(r=>r.round_id===id)).toMatchObject({eligible:true,amount:'15.00000000'});
    expect((await h.db.query('SELECT 1 FROM digital_development_final_comments WHERE source_id=$1 AND is_final',[sourceId])).rowCount).toBe(0);
    await publishRound('发起复版',2);
    expect(await counts()).toEqual({development:[2,3],native:3,waiting:0});
    const third=await h.patternOrders!.get(h.f.root,link.order_id);
    expect(third.actions.assign).toBe(false);
    const latest=(await new DevelopmentExecutionService(h.db,true,h.patternOrders!).read(root,sourceId)).arrangement!;
    expect(latest.rows.find(row=>row.kind==='development_sewing')?.assigneeId).toBe(h.f.people['pattern-room-worker']!.actorId);
    expect(Number(third.rounds.find(r=>r.roundId===third.currentRoundId)?.agreedAmount)).toBe(15);
    const taskKinds=(await h.db.query(`SELECT DISTINCT a.task_kind FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
      WHERE a.source_id=$1 AND t.route_version>1`,[sourceId])).rows;
    expect(taskKinds.map(row=>row.task_kind)).not.toEqual(expect.arrayContaining(['development_shipping']));
    expect(taskKinds.every(row=>!/(craft|washing|shipping)/.test(row.task_kind))).toBe(true);
    const flow=new DevelopmentExecutionService(h.db,true,h.patternOrders!),worker=h.f.people['pattern-room-worker']!;
    const supplier=await h.f.access.createSupplier(root,CreateSupplierSchema.parse({supplierCode:'TEST-B3-R3',supplierName:'TEST 新里布行',supplierType:'fabric',changeReason:'TEST 第三轮新增'}));
    const thirdResult=await boardOutputSteps(h,sourceId,3,tab,false,undefined,async(maker,cutId)=>{
     maker.setDefaultTimeout(30000);
     const current=async()=>(await flow.read(root,sourceId)).tasks.filter(t=>t.routeVersion===3);
     const original=(await current()).find(t=>t.taskId===cutId)!;
     expect(original.state).toBe('ready');
     const basis=await forms.read(designer,sourceId);
     const material={...doc.materials[0]!,category:'配布' as const,fabricType:'梭织' as const,name:'TEST 黑色里布',supplier:'TEST 新里布行',supplierReference:supplier,
      consumption:'',available:false,requiredThisRound:true,pricingUnit:'米',unitPrice:'5',weight:'200'};
     await forms.changeProductionMaterial(designer,sourceId,{action:'增加',roundNumber:3,expectedDocumentVersion:basis.version,material,lineIds:[],lines:[]},randomUUID());
     const expectSame=async()=>{
      const rows=await current();
      expect(rows.filter(t=>t.taskKind==='development_cutting')).toMatchObject([{taskId:cutId,assigneeId:worker.actorId,state:'ready',enteredAt:original.enteredAt,dueAt:original.dueAt}]);
      expect(rows.filter(t=>['development_materials','development_material_recheck'].includes(t.taskKind))).toHaveLength(0);
     };
     await expectSame();
     // Restore the exact persisted pre-fix hold, then exercise the normal server scan twice.
     const client=await h.db.connect();
     try{
      await client.query("BEGIN");
      await new DigitalProductionTaskService(h.db).setConditionWithClient(client,designer,cutId,'materials_ready',false,undefined,'TEST 原版追加配布阻断');
      await client.query("COMMIT");
     }finally{client.release();}
     expect((await current()).find(t=>t.taskId===cutId)?.state).toBe('blocked');
     const inbox=new DigitalProductionNotificationService(h.db);
     await inbox.runOnce();await inbox.runOnce();await expectSame();
     const mine=(await inbox.todos(worker)).filter(t=>t.todoId===cutId);
     expect(mine).toHaveLength(1);
     const board=await h.open(h.f.people['pattern-room-supervisor']!.actorId,1440,{},'/ui/digital-pattern-room');
     try{
      await board.page.locator('.pattern-task-card').filter({hasText:'做裁板'}).waitFor();
      await board.page.screenshot({path:join(evidence,'b3-board-cut.png')});
      await maker.goto(h.base+'/ui/my-tasks');
      await maker.getByText(mine[0]!.taskTitle,{exact:true}).first().click();
      await maker.waitForURL('**/*task='+cutId+'*');
      await maker.getByRole('button',{name:'裁板做好，交给下一位',exact:true}).waitFor();
      expect(await maker.locator('body').innerText()).not.toContain('本轮材料使用情况待文员确认');
      expect((await flow.read(worker,sourceId)).materialReadiness.find(m=>m.handoffOnly)).toMatchObject({required:false,verified:false,available:false,missing:[]});
      await maker.screenshot({path:join(evidence,'b3-todo-cut.png')});
      const done=maker.waitForResponse(r=>r.url().endsWith('/execution/complete')&&r.request().method()==='POST');
      await maker.getByRole('button',{name:'裁板做好，交给下一位',exact:true}).click();
      const response=await done;expect(response.status(),await response.text()).toBe(200);
      await board.page.reload();
      await board.page.locator('.pattern-task-card').filter({hasText:'做车缝'}).waitFor();
      await board.page.screenshot({path:join(evidence,'b3-board-sewing.png')});
      expect((await current()).filter(t=>t.taskKind==='development_sewing')).toMatchObject([{state:'ready',assigneeId:worker.actorId}]);
      expect((await inbox.todos(worker)).filter(t=>t.todoId===cutId)).toHaveLength(0);
     }finally{await board.close();}
    });
    await thirdResult.tail();await thirdResult.handover();
    expect(await counts()).toEqual({development:[2,3],native:3,waiting:0});
    await writeFile(join(evidence,'same-source-rounds-confirmed.json'),JSON.stringify({sourceId,nativeOrderId:link.order_id,after:await counts()}));
   }finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },300_000);
 it('opens the original board revision with the latest saved ordinary feedback from the same order',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-board-ordinary-feedback-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true});
  try{
   await boardOutputActors(h);
   const designer=h.f.people['sample-designer']!;
   const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
   const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-FEEDBACK-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument();Object.assign(doc,{templateConfirmed:true,sizeTableInitialized:true,quantity:1,sampleSize:'M',sizes:['M'],sizeQuantities:[1],measurements:[{name:'袖长',values:['60']}],
    workbenchSheet:{version:1,styleName:'TEST 评语后直接复版',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]},files:[{attachmentId:await h.f.image(designer),kind:'款图'}]});
   doc.materials=[{...doc.materials[0]!,fabricType:'梭织' as const,name:'TEST 原主布',supplier:'TEST 来源布行',quantity:'100',quantityUnit:'米',width:'150',color:'黑',specification:'40支',composition:'棉'}];
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   const category=(await h.db.query("SELECT price_id AS id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   await forms.publish(designer,sourceId,saved.version,randomUUID(),{categoryId:category.id,priceVersion:category.version});
   const policy=await h.db.connect();try{
    const event=(await policy.query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[sourceId])).rows[0]!;
    await captureTechnicalEnrollment(policy,designer.actorId,sourceId,event.id);
   }finally{policy.release();}
   const tab=await h.open(designer.actorId,1440,{},`/ui/digital-production?workspace=designer&section=workspace&area=customer&development=${sourceId}`);
   try{
    const page=tab.page,source=h.base+`/api/digital-production/sources/${sourceId}`;
    const output=await boardOutputSteps(h,sourceId,1,tab);await output.tail();await output.handover();
    await page.reload();
    await tab.context.route('https://private.example.test/**',async route=>{
     const request=route.request();
     if(request.method()!=='POST')return route.abort();
     const payload=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
     const objectKey=String(payload.get('key')),file=payload.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
     const sha256=createHash('sha256').update(bytes).digest('hex');
     expect(h.f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===objectKey)).toBe(true);
     await h.f.storage.writeImmutable(objectKey,bytes,{mimeType:file.type,sha256});
     await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
    });
    // Keep authorization on the original endpoint; serve only the object
    // referred to by its successful signed redirect from the in-memory bucket.
    await tab.context.route(/\/development\/attachments\/[0-9a-f-]{36}$/,async route=>{
     if(route.request().method()!=='GET')return route.fallback();
     const response=await route.fetch({maxRedirects:0});
     if(response.status()!==302)return route.fulfill({response});
     const location=new URL(response.headers()['location']!);expect(location.origin).toBe('https://private.example.test');
     const objectKey=decodeURIComponent(location.pathname.slice(1)),asset=await h.f.storage.head(objectKey);
     expect(h.f.storage.signed.some(grant=>grant.method==='GET'&&grant.objectKey===objectKey)).toBe(true);
     return route.fulfill({status:200,body:Buffer.from(await h.f.storage.readBytes(objectKey,asset.sizeBytes)),contentType:asset.mimeType});
    });
    const bytes=Buffer.from(await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=24;canvas.height=24;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#6a9bce';ctx.fillRect(0,0,24,24);return canvas.toDataURL('image/png').split(',')[1]!;}),'base64');
    const dialog=page.getByRole('dialog',{name:'复版编辑',exact:true});
    const events:{round:number;name:string}[]=[];
    const readerNames=['archive','handover','journey'] as const;
    type Reader=typeof readerNames[number];
    const wave=()=>{
     let release!:()=>void,arrived!:()=>void;
     const held=new Promise<void>(resolve=>{release=resolve;}),ready=new Promise<void>(resolve=>{arrived=resolve;});
     return {held,ready,release,arrived,seen:new Set<Reader>()};
    };
    const waves=[wave(),wave(),wave()];
    const readerCounts={archive:0,handover:0,journey:0};
    const readerReceipts:{reader:Reader;wave:number;draftVersion:number;status:number;url:string}[]=[];
    const draftWrites:{expectedDraftVersion:number;key:string|null;status:number}[]=[];
    const api=h.base+'/api/digital-production/';
    let trackReaders=false;
    const draftRows=async()=>(await h.db.query('SELECT version FROM digital_development_round_drafts WHERE source_id=$1',[sourceId])).rows;
    const getReader=(url:URL):Reader|undefined=>url.pathname.endsWith('/workspaces/designer')&&url.searchParams.get('search')===sourceId?'archive':
     url.href===source+'/production-readiness/sample-handover'?'handover':url.pathname===`/api/digital-production/journeys/${sourceId}`?'journey':undefined;
    await page.route(url=>url.href.startsWith(api),async route=>{
     const request=route.request(),url=new URL(request.url());
     if(request.method()==='PUT'&&url.href===source+'/development/round-draft'){
      const response=await route.fetch();
      draftWrites.push({expectedDraftVersion:request.postDataJSON().expectedDraftVersion,key:(await request.allHeaders())['idempotency-key']??null,status:response.status()});
      return route.fulfill({response});
     }
     if(!trackReaders||request.method()!=='GET')return route.fallback();
     // The original feedback callback starts the three reads before the draft write.
     // Gate only the original revision's prerequisite GET, never its write or business data.
     if(url.href===source+'/development/rounds'&&draftWrites.length===0)await waves[0]!.ready;
     const reader=getReader(url);
     if(!reader)return route.fallback();
     const index=readerCounts[reader]++,batch=waves[index];
     const response=await route.fetch();
     readerReceipts.push({reader,wave:index,draftVersion:Number((await draftRows())[0]?.version??0),status:response.status(),url:url.pathname+url.search});
     if(batch){batch.seen.add(reader);if(batch.seen.size===readerNames.length)batch.arrived();if(index<2)await batch.held;}
     return route.fulfill({response});
    });
    const inspectReaders=async(file='board-draft-readbacks.json')=>{
     const status=await page.evaluate(()=>({archive:Array.from(document.querySelectorAll('[role=alert]')).find(node=>node.textContent?.includes('开发档案读取失败'))?.textContent?.trim()??null,
      handover:document.querySelector('#designer-order-handover .designer-order-area-status')?.textContent?.trim()??null,
      recordErrors:['records','history'].map(area=>document.getElementById(`designer-order-${area}`)?.parentElement?.querySelector('[role=alert]')?.textContent?.trim()??null)}));
     await writeFile(join(evidence,file),JSON.stringify({sourceId,readerReceipts,draftWrites,status,draftRows:await draftRows()},null,2));
     return status;
    };
    let stages=0;
    const run=async(index:number)=>{
     const title=`TEST 同单普通意见 ${index}`,name=`FEEDBACK-${index}.png`;
     const open=page.getByRole('button',{name:index===1?'发起复版':'继续复版',exact:true});
     await open.waitFor();
     await page.getByRole('button',{name:'写评语…',exact:true}).click();
     const finalize=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/finalize'));
     await page.getByLabel('补充依据',{exact:true}).setInputFiles({name,mimeType:'image/png',buffer:bytes});
     const finalized=await finalize;expect(finalized.status(),await finalized.text()).toBe(200);
     await page.getByText(name,{exact:true}).first().waitFor({state:'attached'});
     await page.getByRole('textbox',{name:'评语原意',exact:true}).fill(title);
     let release!:()=>void,started!:()=>void,observeRead!:(value:string)=>void,completed!:()=>void;
     const held=new Promise<void>(resolve=>{release=resolve;}),received=new Promise<void>(resolve=>{started=resolve;});
     const firstRead=new Promise<string>(resolve=>{observeRead=resolve;});
     const receiptForwarded=new Promise<void>(resolve=>{completed=resolve;});
     const onRequest=(r:{url():string;method():string})=>{
      if(r.method()==='GET'&&r.url()===source+'/development/rounds'){events.push({round:index,name:'read rounds'});observeRead('read');}
      if(r.method()==='PUT'&&r.url()===source+'/development/round-draft'){stages++;events.push({round:index,name:'stage draft'});}
     };
     page.on('request',onRequest);
     await page.route(source+'/execution/technical/comments',async route=>{
      if(route.request().method()!=='POST')return route.continue();
      expect(route.request().postDataJSON().evidenceRefs).toHaveLength(1);events.push({round:index,name:'ordinary feedback sent'});started();await held;
      const feedback=await route.fetch();expect(feedback.status(),await feedback.text()).toBe(200);
      events.push({round:index,name:'ordinary feedback committed'});if(index===1)trackReaders=true;await route.fulfill({response:feedback});completed();
     });
     let priorRead='';
     try{
      await page.getByRole('button',{name:'保存评语',exact:true}).click();await received;
      await open.click();
      priorRead=await Promise.race([firstRead,new Promise<string>(resolve=>setTimeout(()=>resolve('waiting'),400))]);
     }finally{release();}
     try{
      await receiptForwarded;
      await writeFile(join(evidence,`ordinary-feedback-${index}.json`),JSON.stringify({sourceId,priorRead,events,stages},null,2));
      await dialog.waitFor();
      if(index===1){
       await waves[0]!.ready;waves[0]!.release();
       await expect.poll(async()=>{
        const state=await inspectReaders();
        if(state.archive&&state.handover==='读取失败'&&state.recordErrors.every(error=>error?.includes('读取条件已变化'))){
         await page.screenshot({path:join(evidence,'board-draft-readbacks-failed.png')});
         return state;
        }
        return waves[1]!.seen.size;
       },{timeout:6000}).toBe(3);
      }
      await dialog.getByRole('button',{name:'引用评语图片',exact:true}).click();
      const choices=await dialog.getByRole('checkbox').evaluateAll(nodes=>nodes.map(node=>node.parentElement!.textContent!.trim()));
      await writeFile(join(evidence,`ordinary-feedback-${index}.json`),JSON.stringify({sourceId,priorRead,events,choices,stages},null,2));
      expect(priorRead).toBe('waiting');
      const currentChoice=dialog.getByRole('checkbox',{name,exact:true});
      await currentChoice.waitFor();
      expect(await currentChoice.locator('xpath=ancestor::fieldset[1]').locator('legend').innerText()).toContain('最新评语');
      if(index===2){
       expect(await dialog.getByRole('checkbox',{name:'FEEDBACK-1.png',exact:true}).locator('xpath=ancestor::fieldset[1]').locator('legend').innerText()).not.toContain('最新评语');
       await dialog.getByRole('button',{name,exact:true}).click();
       const image=dialog.getByRole('region',{name:'说明图原件',exact:true}).getByRole('img',{name,exact:true});
       await expect.poll(()=>image.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBe(24);
       await page.screenshot({path:join(evidence,'ordinary-feedback-opened-original.png')});
       await dialog.getByRole('button',{name:'返回选择图片',exact:true}).click();
      }
      await dialog.getByRole('checkbox',{name,exact:true}).check();
      await dialog.getByRole('button',{name:'引用所选图片',exact:true}).click();
      if(index===1){
       await dialog.getByLabel('本次修改说明',{exact:true}).fill('TEST 评语刷新保留已存复版说明');
       const edited=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url()===source+'/development/round-draft');
       await dialog.getByRole('button',{name:'保存草稿',exact:true}).click();
       const draft=await edited;expect(draft.status(),await draft.text()).toBe(200);
       waves[1]!.release();await waves[2]!.ready;
       trackReaders=false;
       await dialog.getByRole('button',{name:'返回本单资料',exact:true}).click();await dialog.waitFor({state:'hidden'});
       await open.waitFor({state:'hidden'});
       await page.getByRole('button',{name:'继续复版',exact:true}).waitFor();
       const handover=page.getByRole('region',{name:'交资料',exact:true});
       await handover.locator(':scope > summary').click();
       await handover.getByText('样衣交接',{exact:true}).waitFor();
       const records=page.getByRole('region',{name:'订单单据',exact:true});
       await records.locator(':scope > summary').click();
       await records.getByRole('region',{name:'本单原单据目录',exact:true}).waitFor();
       await expect.poll(inspectReaders).toMatchObject({archive:null,recordErrors:[null,null]});
       for(const reader of readerNames){
        expect(readerReceipts.filter(item=>item.reader===reader).map(item=>[item.wave,item.draftVersion,item.status])).toEqual([[0,0,200],[1,1,200],[2,2,200]]);
       }
       expect(draftWrites.map(({expectedDraftVersion,status})=>[expectedDraftVersion,status])).toEqual([[0,200],[1,200]]);
       expect(new Set(draftWrites.map(write=>write.key)).size).toBe(2);expect(draftWrites.every(write=>write.key)).toBe(true);
       expect(await draftRows()).toEqual([{version:2}]);
       await page.screenshot({path:join(evidence,'board-draft-readbacks-recovered.png')});
      }else{
       await dialog.getByText('评语引用 · FEEDBACK-1.png',{exact:true}).waitFor();
       expect(await dialog.locator('.development-board-note textarea').inputValue()).toBe('TEST 评语刷新保留已存复版说明');
       expect(stages).toBe(2); // first initiation and deliberate save, no second initiation
       await page.screenshot({path:join(evidence,'ordinary-feedback-resumed.png')});
      }
     }finally{waves.forEach(item=>item.release());page.off('request',onRequest);await page.unroute(source+'/execution/technical/comments');}
    };
    await run(1);await run(2);
    const current=await tab.page.request.get(source+'/execution/technical?roundNumber=1');
    expect(current.status(),await current.text()).toBe(200);
    expect((await current.json()).comments.map((c:{version:number;isFinal:boolean})=>[c.version,c.isFinal])).toEqual([[2,false],[1,false]]);
    expect((await h.db.query('SELECT count(*)::int AS n FROM digital_development_rounds WHERE source_id=$1 AND round_number>1',[sourceId])).rows[0].n).toBe(0);
    expect((await h.db.query('SELECT count(*)::int AS n FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND t.route_version>1',[sourceId])).rows[0].n).toBe(0);
    await dialog.getByRole('button',{name:'返回本单资料',exact:true}).click();
    await dialog.getByRole('button',{name:'放弃未保存修改',exact:true}).click();await dialog.waitFor({state:'hidden'});
    const unauthorized=await h.open(h.f.people.warehouse!.actorId,1165,{},'/ui/home');
    try{
     const denied=await unauthorized.page.request.get(source+'/production-readiness/sample-handover');
     expect(denied.status()).toBe(403);
     const injected:Reader[]=[];
     await page.route(url=>Boolean(getReader(url)),async route=>{
      if(route.request().method()!=='GET')return route.fallback();
      const reader=getReader(new URL(route.request().url()))!;injected.push(reader);
      if(reader==='handover')return route.fulfill({status:denied.status(),body:await denied.body(),contentType:'application/json'});
      if(reader==='archive')return route.abort('internetdisconnected');
      return route.fulfill({status:500,json:{error:{code:'TEST_JOURNEY_READ',message:'TEST 原记录读取暂时失败'}}});
     });
     await page.getByRole('button',{name:'写评语…',exact:true}).click();
     await page.getByRole('textbox',{name:'评语原意',exact:true}).fill('TEST 真读取失败不应消失');
     const [third]=await Promise.all([page.waitForResponse(response=>response.request().method()==='POST'&&response.url()===source+'/execution/technical/comments'),
      page.getByRole('button',{name:'保存评语',exact:true}).click()]);
     expect(third.status(),await third.text()).toBe(200);
     expect(third.request().postDataJSON()).toMatchObject({expectedVersion:2,isFinal:false,evidenceRefs:[]});
     const options=await page.request.get(source+'/development/rounds');
     expect(options.status(),await options.text()).toBe(200);
     const priorImages=(await options.json()).boardCommentImages;
     expect(priorImages).toHaveLength(2);
     expect(priorImages.every((image:{latestFeedback?:boolean})=>!image.latestFeedback)).toBe(true);
     await expect.poll(async()=>{
      const state=await inspectReaders('board-draft-failed-readbacks.json');
      return {injected:[...injected].sort(),archive:Boolean(state.archive)&&!state.archive?.includes('读取条件已变化'),handover:state.handover,recordErrors:state.recordErrors};
     }).toEqual({injected:[...readerNames].sort(),archive:true,handover:'读取失败',recordErrors:['服务暂时不可用：TEST 原记录读取暂时失败','服务暂时不可用：TEST 原记录读取暂时失败']});
     expect(injected.sort()).toEqual([...readerNames].sort());expect(draftWrites).toHaveLength(2);
     await writeFile(join(evidence,'board-draft-original-read-errors.json'),JSON.stringify({sourceId,...await inspectReaders('board-draft-failed-readbacks.json'),injected},null,2));
    }finally{await unauthorized.close();}
   }finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },180_000);
 it.each(['工艺先发','板房先发','重报后复版','草稿后复版','送审后复版','先改说明','重做后改说明'] as const)('keeps the exact original or replacement craft approval when the board advances: %s',async(ordering)=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-craft-board-completion-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true});
  try{
   await boardOutputActors(h);
   configureTimelineAdoption(h.db,'fixed_v2');
   const {f,db}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!,clerk=f.people['development-clerk']!;
   const execution=new DevelopmentExecutionService(db,true,h.patternOrders),quotes=new DigitalQuotationService(db,true);
   const approver=f.people.owner!,otherOwner=await h.dedicated('owner_group','TEST 非本次工艺审批人');
   await f.access.ensureOrganizationPolicy();
   await new MemberModuleBindingService(db).run(f.root.actorId,{li_zhonghao:otherOwner.id,wu_yunfeng:approver.actorId,li_junyue:f.root.actorId},true);
   const timing={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
   const label='TEST 原B工艺';
   const {definition,...special}=await new SpecialCraftLibraryService(db).save(f.root,{id:null,expectedVersion:0,
    definition:{name:label,enabled:true,development:timing,bulk:timing}},randomUUID());
   let priceStep=0;
   const [created]=await exerciseDevelopmentSlaNative(db,new TodoProjectionService(new TodoService(db)),f.root,worker.actorId,undefined,[['特殊工艺','免洗']],{
    automaticQuotation:true,quotationAuthor:designer,currentWorkbenchSheet:true,
    fixedCraftSteps:[{craftKind:'special',sequence:1,specialCraft:{definition,...special}},
     ...(ordering==='先改说明'?[{craftKind:'printing' as const,sequence:2}]:[])],
    submitRoute:acceptNativeCraftSample(execution,designer,clerk),
    async onRouteComplete(sourceId,kind){
     if(kind!=='development_craft_dispatch')return;
     const resource={kind:'source' as const,id:sourceId};
     const expected=priceStep++===0?label:'印花';
     const item=(await quotes.read(worker,resource)).rows.find(row=>row.name===expected)!;
     await approveFixtureCraftPrice(quotes,worker,approver,resource,item.rowId,'3.2');
    },
   });
   const sourceId=created!.sourceId,exec=h.base+`/api/digital-production/sources/${sourceId}/execution`;
   const tab=await h.open(designer.actorId,1165,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
   try{
    const page=tab.page,sample=(await execution.read(designer,sourceId)).craftHandling?.find(row=>row.label===label);
    expect(sample?.state).toBe('received');
    const stepId=sample!.stepId,step=page.locator(`[data-designer-craft-step="${stepId}"]`);
    const resource={kind:'source' as const,id:sourceId};
    const rowId=(await quotes.read(worker,resource)).rows.find(item=>item.name===label)!.rowId;
    const original=(await db.query(`SELECT d.decision_id,r.revision,r.payload,q.quote_id,r.row_id FROM digital_secondary_craft_quote_decisions d
      JOIN digital_secondary_craft_quote_revisions r USING(quote_id,row_id,revision) JOIN digital_quotation_documents q USING(quote_id)
      WHERE q.source_id=$1 AND d.row_id=$2 AND d.decision='approved'`,[sourceId,rowId])).rows[0];
    expect(original).toMatchObject({revision:1,payload:{unitPrice:'3.2',unit:'件'}});
    const go=async(round:number,task?:string)=>page.goto(h.base+`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}&round=${round}${task?`&todo=${task}&craftReview=${stepId}`:''}`);
    const publish=async(round:number)=>{
     await page.goto(h.base+`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
     const status=await page.request.get(exec.replace('/execution','/development/rounds'));
     const available=await status.json();
     expect(available.boardSample).toMatchObject({roundNumber:round-1,ready:true});
     try{await page.getByRole('button',{name:'发起复版',exact:true}).click({timeout:25_000});}
     catch(error){await writeFile(join(evidence,`board-${round}-body.txt`),await page.locator('body').innerText());throw error;}
     const modal=page.getByRole('dialog',{name:'复版编辑',exact:true});
     await modal.getByLabel('本次修改说明',{exact:true}).fill(`TEST 本次第 ${round} 轮`);
     if(round===3&&(ordering==='先改说明'||ordering==='重做后改说明'))
      await modal.getByRole('textbox',{name:label+'制作说明',exact:true}).fill('TEST 本道改制作说明，不是只换板房轮');
     const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/round-publish'));
     await modal.getByRole('button',{name:'发布复版',exact:true}).click();
     const saved=await response;expect(saved.status(),await saved.text()).toBe(200);
     expect(await saved.json()).toMatchObject({sourceId,roundNumber:round});
     await go(round);
    };
    await publish(2);
    const conn=await db.connect();
    try{
     await conn.query('BEGIN');
     await assembleQuotation(conn,sourceId,designer.actorId);
     await conn.query('COMMIT');
    }catch(error){await conn.query('ROLLBACK');throw error;}finally{conn.release();}
    const quoteRef=async()=> (await db.query('SELECT assembly,price_sources FROM digital_quotation_documents WHERE quote_id=$1',[original.quote_id])).rows[0];
    expect((await quoteRef()).assembly).toMatchObject({roundNumber:2,rows:{[original.row_id]:{craftRef:{stepId:null}}}});
    expect((await quoteRef()).price_sources[original.row_id].secondaryCraftDecisionId).toBe(original.decision_id);
    const r2=await boardOutputSteps(h,sourceId,2,tab);
    await r2.tail();await r2.handover();
    await go(2);
    const start=async()=>{
     await step.getByRole('button',{name:'发起工艺重做',exact:true}).click();
     await step.getByRole('textbox',{name:'本道需要重做的问题',exact:true}).fill('TEST 只办本道工艺');
     if(requote)await step.getByRole('radio',{name:'需要重新报价',exact:true}).check();
     const reply=page.waitForResponse(r=>r.url()===exec+'/craft-reworks'&&r.request().method()==='POST');
     await step.getByRole('button',{name:'确认本道重做',exact:true}).click();
     const saved=await reply;expect(saved.status(),await saved.text()).toBe(200);
     return saved.json();
    };
    const requote=ordering==='重报后复版'||ordering==='草稿后复版'||ordering==='送审后复版';
    let attempt=ordering==='板房先发'||ordering==='先改说明'?null:await start();
    const quoteUrl=exec.replace('/execution',`/quotation/secondary-craft/${original.row_id}`);
    const quotePath=`/ui/secondary-craft-quotation?kind=source&id=${sourceId}&craft=${original.row_id}`;
    const openRequote=async(tab:typeof page)=>{
     await tab.goto(h.base+'/ui/my-tasks');
     const path=todoDestination({routeName:'digital_secondary_craft_source',entityId:sourceId,todoId:attempt!.reworkId,craftRowId:original.row_id});
     await tab.locator(`a[href^="${path}"]`).click();
    };
    const assertBlocked=async(tab:typeof page)=>{
     const body=await (await tab.request.get(exec)).json();
     expect(body.craftCompletionBlocks??[]).toContainEqual(expect.objectContaining({taskId:attempt!.taskId}));
     const detail=await tab.request.get(quoteUrl);
     expect(detail.status(),await detail.text()).toBe(200);
     expect(await detail.json()).toMatchObject({display:{executionTaskId:attempt!.taskId,completionPriceBlocked:true}});
    };
    const makerQuote=requote?await h.open(worker.actorId,1165,{},'/ui/my-tasks'):null;
    let revision:number|null=null;
    const price='4.6';
    const savePrice=async(tab:typeof page,action:'draft'|'submit',fill:boolean)=>{
     const amount=tab.getByRole('textbox',{name:'工艺单价',exact:true});
     await amount.waitFor();
     if(fill)await amount.fill(price);
     else expect(await amount.inputValue()).toBe(price);
     const response=tab.waitForResponse(r=>r.url()===quoteUrl+'/'+action&&r.request().method()===(action==='draft'?'PUT':'POST'));
     await tab.getByRole('button',{name:action==='draft'?'保存工艺报价草稿':'提交工艺报价审批',exact:true}).click();
     const saved=await response;expect(saved.status(),await saved.text()).toBe(200);
     return (await saved.json()).receipt.appliedVersion as number;
    };
    let used=original;
    try{
     if(makerQuote){
      await openRequote(makerQuote.page);
      await assertBlocked(makerQuote.page);
      if(ordering!=='重报后复版'){
       await savePrice(makerQuote.page,'draft',true);
       await assertBlocked(makerQuote.page);
      }
      if(ordering==='送审后复版'){
       revision=await savePrice(makerQuote.page,'submit',false);
       await assertBlocked(makerQuote.page);
      }
     }
     await publish(3);
     if(ordering==='工艺先发')expect((await quoteRef()).assembly.roundNumber).toBe(2);
     if(ordering==='先改说明'){
      const current=await execution.read(designer,sourceId);
      expect(current.craftHandling?.find(item=>item.stepId===stepId)).toMatchObject({canStart:false,sampleFactId:sample!.sampleFactId,state:'received'});
      await step.getByText('已实际接收',{exact:true}).waitFor();
      expect(await step.getByRole('button',{name:'发起工艺重做',exact:true}).count()).toBe(0);
      const other=current.craftHandling?.find(item=>item.label==='印花');
      expect(other).toMatchObject({canStart:true,state:'received'});
      const old=await new DigitalDevelopmentService(db,true,h.patternOrders).read(designer,sourceId,db,1);
      for(const version of [old.version,current.sheet.version]){
       const selection={stepId,sampleFactId:sample!.sampleFactId};
       const common={expectedDocumentVersion:version,problem:'TEST 旧页仍不得绕开本道实变',priceChoice:'keep'};
       for(const data of [{...selection,...common,action:'start'},{samples:[{stepId:other!.stepId,sampleFactId:other!.sampleFactId},selection],...common}]){
        const denied=await page.request.post(exec+'/craft-reworks',{headers:{'idempotency-key':randomUUID()},data});
        expect(denied.status(),await denied.text()).toBe(409);
       }
      }
      expect((await db.query('SELECT rework_id FROM digital_development_craft_reworks WHERE source_id=$1',[sourceId])).rows).toHaveLength(0);
      return;
     }
     attempt??=await start();
     expect(attempt).toMatchObject({sourceId,stepId,taskId:expect.any(String),reworkId:expect.any(String)});
     expect((await db.query('SELECT original_decision_id,quote_row_id,task_id,step_id FROM digital_development_craft_reworks WHERE rework_id=$1',[attempt!.reworkId])).rows)
      .toEqual([{original_decision_id:original.decision_id,quote_row_id:original.row_id,task_id:attempt!.taskId,step_id:stepId}]);
     if(makerQuote){
      await assertBlocked(makerQuote.page);
      if(revision===null){
       await openRequote(makerQuote.page);
       if(ordering==='重报后复版'){
        await savePrice(makerQuote.page,'draft',true);
        await assertBlocked(makerQuote.page);
       }
       revision=await savePrice(makerQuote.page,'submit',false);
       await assertBlocked(makerQuote.page);
      }
      const submission=(await db.query('SELECT revision_id,round_number,source_version,craft_rework_id FROM digital_secondary_craft_quote_revisions WHERE quote_id=$1 AND row_id=$2 AND revision=$3',
       [original.quote_id,original.row_id,revision])).rows[0]!;
      expect(submission).toMatchObject({craft_rework_id:attempt!.reworkId,round_number:1});
      const owner=await h.open(approver.actorId,1165,{},'/ui/my-tasks');
      try{
       const path=todoDestination({routeName:'digital_secondary_craft_source',entityId:sourceId,todoId:submission.revision_id,craftRowId:original.row_id});
       await owner.page.locator(`a[href^="${path}"]`).click();
       const stale=await owner.page.request.post(quoteUrl+'/decision',{headers:{'idempotency-key':randomUUID()},
        data:{expectedVersion:revision-1,decision:'approved'}});
       expect(stale.status()).toBe(409);
       const reply=owner.page.waitForResponse(r=>r.url()===quoteUrl+'/decision'&&r.request().method()==='POST');
       await owner.page.getByRole('button',{name:'批准本版工艺报价',exact:true}).click();
       const settled=await reply;expect(settled.status(),await settled.text()).toBe(200);
       expect((await settled.json()).receipt.appliedVersion).toBe(revision);
      }finally{await owner.close();}
      used=(await db.query(`SELECT d.decision_id,r.revision,r.payload,r.craft_rework_id FROM digital_secondary_craft_quote_decisions d
       JOIN digital_secondary_craft_quote_revisions r USING(quote_id,row_id,revision) WHERE d.quote_id=$1 AND d.row_id=$2 AND d.revision=$3`,
       [original.quote_id,original.row_id,revision])).rows[0]!;
      expect(used).toMatchObject({craft_rework_id:attempt!.reworkId,payload:{unitPrice:price,unit:'件'}});
      expect(used.decision_id).not.toBe(original.decision_id);
      expect((await quoteRef()).price_sources[original.row_id]?.secondaryCraftDecisionId).toBe(used.decision_id);
      const events=(await db.query(`SELECT event_kind FROM digital_production_notification_events
       WHERE todo_id=ANY($1::uuid[]) ORDER BY event_kind`,[[attempt!.reworkId,submission.revision_id]])).rows;
      expect(events.filter(row=>['secondary_craft_approval','special_craft_quotation'].includes(row.event_kind)))
       .toEqual([{event_kind:'secondary_craft_approval'},{event_kind:'special_craft_quotation'}]);
      await makerQuote.page.goto(h.base+quotePath);
      const resumed=await makerQuote.page.request.get(quoteUrl);
      expect(await resumed.json()).toMatchObject({display:{executionTaskId:attempt!.taskId,completionPriceBlocked:false}});
     }
    }finally{await makerQuote?.close();}
    const work=await h.open(worker.actorId,1165,{},`/ui/digital-production?task=${attempt!.taskId}&taskView=handle`);
    try{
     const throughUI=ordering==='工艺先发';
     let photo:string;
     if(throughUI){
      await work.context.route('https://private.example.test/**',async route=>{
       const request=route.request();
       if(request.method()!=='POST')return route.abort();
       const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
       const objectKey=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
       const sha256=createHash('sha256').update(bytes).digest('hex');
       expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===objectKey)).toBe(true);
       expect(sha256).toBe(form.get('x-oss-meta-sha256'));
       await f.storage.writeImmutable(objectKey,bytes,{mimeType:file.type,sha256});
       await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
      });
      const png=await sharp({create:{width:48,height:38,channels:3,background:'#7d5750'}}).png().toBuffer();
      const finalize=work.page.waitForResponse(response=>response.request().method()==='POST'&&response.url().startsWith(exec+'/attachments/')&&response.url().endsWith('/finalize'));
      await work.page.getByLabel('实际工艺回样照片 *',{exact:true}).setInputFiles({name:'TEST-original-craft.png',mimeType:'image/png',buffer:png});
      const done=await finalize;
      expect(done.status(),await done.text()).toBe(200);
      photo=(await done.json()).attachmentId;
      expect(photo).toEqual(expect.any(String));
      await work.page.getByText('已上传，尚未保存引用',{exact:false}).waitFor();
     }else{
      photo=await f.image(worker);
      await execution.recordUploadPurpose(worker,sourceId,photo,'工艺回样照片',attempt!.taskId);
     }
     const read=await work.page.request.get(exec);
     const snapshot=await read.json();
     if(process.env.M01_SETTINGS_NATIVE_EVIDENCE){await mkdir(process.env.M01_SETTINGS_NATIVE_EVIDENCE,{recursive:true});
      await writeFile(join(process.env.M01_SETTINGS_NATIVE_EVIDENCE,`execution-${ordering}.json`),JSON.stringify({taskId:attempt!.taskId,reworkId:attempt!.reworkId,
       stepId,blocks:snapshot.craftCompletionBlocks,decisionId:used.decision_id,assemblyRound:(await quoteRef()).assembly.roundNumber},null,2));}
     const blocked=expect.objectContaining({taskId:attempt!.taskId});
     if(ordering==='重做后改说明')expect(snapshot.craftCompletionBlocks??[]).toContainEqual(blocked);
     else expect(snapshot.craftCompletionBlocks??[]).not.toContainEqual(blocked);
     let key=randomUUID(),command={taskId:attempt!.taskId,result:'通过',note:'TEST 原任务用原价报完工',craftExecution:null,
      nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]};
     const send=()=>work.page.request.post(exec+'/route',{headers:{'idempotency-key':key},data:command});
     let completed;
     if(throughUI){
      const foreign=await page.request.post(exec+'/route',{headers:{'idempotency-key':randomUUID()},data:command});
      expect(foreign.status()).toBe(404);
      const finish=work.page.getByRole('button',{name:'完成并交出',exact:true});
      await expect.poll(()=>finish.isEnabled()).toBe(true);
      await work.page.getByRole('textbox',{name:'办理备注',exact:true}).fill(command.note);
      const reply=work.page.waitForResponse(r=>r.url()===exec+'/route'&&r.request().method()==='POST');
      await finish.click();
      const response=await reply;
      key=(await response.request().allHeaders())['idempotency-key']!;
      command=response.request().postDataJSON();
      expect(command.attachmentIds).toEqual([photo]);
      completed=response;
     }else completed=await send();
     if(ordering==='重做后改说明'){
      expect(completed.status(),await completed.text()).toBe(409);
      expect((await execution.read(designer,sourceId)).routeFacts.filter(f=>f.taskId===attempt!.taskId&&f.kind==='工艺完成')).toHaveLength(0);
      const historical=await work.page.request.get(quoteUrl+'?version=1');
      expect(historical.status(),await historical.text()).toBe(200);
      expect(await historical.json()).toMatchObject({historical:true,canEdit:false,canDecide:false,draft:{unitPrice:'3.2'}});
      return;
     }
     expect(completed.status(),await completed.text()).toBe(200);
     const done=await completed.json();
     expect(await (await send()).json()).toEqual(done);
     await page.goto(h.base+todoDestination({routeName:'digital_development',entityId:sourceId,todoId:done.reviewTaskId,craftReviewStepId:stepId}));
     const confirmed=page.waitForResponse(r=>r.url()===exec+'/craft-samples/confirm'&&r.request().method()==='POST');
     await step.getByRole('button',{name:'确认工艺并转交文员',exact:true}).click();
     const review=await confirmed;expect(review.status(),await review.text()).toBe(200);
     const transfer=await review.json();
     const receipt=await h.open(clerk.actorId,1165,{},`/ui/digital-production?task=${transfer.receiptTaskId}`);
     try{
      const response=receipt.page.waitForResponse(r=>r.url()===exec+'/craft-samples/receive'&&r.request().method()==='POST');
      await receipt.page.getByRole('button',{name:'确认实际收到本道回样',exact:true}).click();
      const received=await response;expect(received.status(),await received.text()).toBe(200);
     }finally{await receipt.close();}
     const facts=(await execution.read(designer,sourceId)).routeFacts;
     expect(facts.filter(f=>f.taskId===attempt!.taskId&&f.kind==='工艺完成')).toEqual([expect.objectContaining({
      routeVersion:1,payload:expect.objectContaining({approvalId:used.decision_id,approvalRevision:used.revision,stepId,reworkId:attempt!.reworkId,attachmentIds:[photo]})})]);
     expect(facts.filter(f=>f.kind==='工艺文员实收').map(f=>f.taskId)).toEqual([sample!.receiptTaskId,transfer.receiptTaskId]);
    }finally{await work.close();}
   }finally{await tab.close();}
  }finally{configureTimelineAdoption(h.db,'legacy');await h.writeEvidence();await h.dispose();}
 },300_000);
 it('publishes a board revision on the original source and a separate original instruction version',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-board-revision-original-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true,patternRoomMaterials:true});
  try{
   await boardOutputActors(h);
   const designer=h.f.people['sample-designer']!,merch=h.f.people.merchandiser!;
   const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),instructions=new ProductionInstructionService(h.db,true);
   const style='TEST-BOARD-REVISION-'+randomUUID(),{sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument();Object.assign(doc,{templateConfirmed:true,sizeTableInitialized:true,quantity:2,sampleSize:'M',sizes:['M'],sizeQuantities:[2],measurements:[{name:'袖长',values:['60']}],
    workbenchSheet:{version:1,styleName:'TEST 同单复版',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'原版型',sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:2}]},
    files:[{attachmentId:await h.f.image(designer),kind:'款图'}]});
   doc.materials=[{...doc.materials[0]!,fabricType:'梭织' as const,name:'TEST 原主布',supplier:'TEST 来源布行',quantity:'100',quantityUnit:'米',width:'150',color:'黑',specification:'40支',composition:'棉'}];
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   const category=(await h.db.query("SELECT price_id AS id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const originals=await forms.publish(designer,sourceId,saved.version,randomUUID(),{categoryId:category.id,priceVersion:category.version});
   const policy=await h.db.connect();try{
    const event=(await policy.query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[sourceId])).rows[0]!;
    await captureTechnicalEnrollment(policy,designer.actorId,sourceId,event.id);
   }finally{policy.release();}
   const day=beijingCalendarDate(new Date()),delivery=beijingCalendarDate(new Date(Date.now()+180*86400000));
   const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:Number(day.slice(0,4)),salesSeries:'P03',
    requiresColorMatching:false,designStyleNo:style,orderDate:day,primaryMerchandiserId:merch.actorId,lines:[{formalPoNo:`${style}-01`,color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:2}]}]}),randomUUID(),sourceId);
   const initial=await instructions.read(merch,order.productionOrderId);
   const key=()=>({'idempotency-key':randomUUID()});
   const tab=await h.open(designer.actorId,1440,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
   const instructionTab=await h.open(merch.actorId,1165,{},`/ui/digital-production?instruction=${order.productionOrderId}`);
   try{
    const instructionUrl=h.base+`/api/digital-production/orders/${order.productionOrderId}/instruction`;
    const write=async(route:string,data:unknown,method='POST')=>{
     const update=await instructionTab.page.request.fetch(instructionUrl+route,{method,data,headers:key()});
     expect(update.status(),await update.text()).toBe(200);return update.json();
    };
    const current=async()=>{const read=await instructionTab.page.request.get(instructionUrl);expect(read.status(),await read.text()).toBe(200);return read.json();};
    const downstream=()=>new BulkPreparationService(h.db).gates(h.db,order.productionOrderId);
    const prepare=await write('',{expectedVersion:0,orderVersion:initial.currentOrderVersion,sourceRound:initial.sourceRound,
     document:{...initial.document,styleName:'TEST 原制单人工款名',category:'上衣',date:day,preshrink:'无需预缩'}},'PUT');
    const worker=h.f.people['pattern-room-worker']!,warehouse=h.f.people.warehouse!;
    const page=tab.page,dialog=page.getByRole('dialog',{name:'复版编辑',exact:true});
    const sourceUrl=h.base+`/api/digital-production/sources/${sourceId}`;
    const sample=await boardOutputSteps(h,sourceId,1,tab);await sample.tail();await sample.handover();
    const inheritedId=doc.files[0]!.attachmentId;
    const makeChild=async(parentId:string,document:typeof doc)=>{
     const client=await h.db.connect();
     let childId:string;
     try{
      await client.query('BEGIN');
      const independent=await createIndependentDevelopmentRevision(client,designer,parentId,{
       basedOnRound:1,document,origin:'未达原要求',customerComment:'TEST 独立子单沿用获准款图',
       internalProblem:'',explanation:'TEST 逐附件继承',categories:['版型'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板'});
      childId=independent.sourceId;
      await client.query('COMMIT');
     }catch(error){await client.query('ROLLBACK');throw error;}
     finally{client.release();}
     const child=await forms.read(designer,childId);
     return {childId,child};
    };
    const publishChild=(id:string,version:number)=>forms.publish(designer,id,version,randomUUID(),{categoryId:category.id,priceVersion:category.version});
    const {childId,child:childDraft}=await makeChild(sourceId,originals.document!);
    const publishedChild=await publishChild(childId,childDraft.version);
    const bindings=()=>h.db.query(`SELECT b.order_id,b.round_id,b.active,l.source_id FROM pattern_room_attachment_bindings b
     JOIN digital_development_pattern_links l USING(order_id) WHERE b.attachment_id=$1 ORDER BY b.bound_at,b.round_id`,[inheritedId]);
    const beforeBindings=(await bindings()).rows;
    expect(beforeBindings).toHaveLength(2);
    expect(new Set(beforeBindings.map(b=>b.source_id))).toEqual(new Set([sourceId,childId]));
    expect(beforeBindings.every(b=>b.active)).toBe(true);
    expect((await h.db.query('SELECT original_source_id FROM digital_development_inherited_files WHERE source_id=$1 AND attachment_id=$2',[childId,inheritedId])).rows)
     .toEqual([{original_source_id:sourceId}]);
    const native=h.patternOrders!,childNative=beforeBindings.find(row=>row.source_id===childId)!,
     parentNative=beforeBindings.find(row=>row.source_id===sourceId)!;
    const childWorker=await h.dedicated('pattern_room_worker','TEST 只接子单的板房师傅');
    const person=await h.f.access.createPerson({...h.admin,authorizationCapability:'master_data:manage'},{personType:'internal',appUserId:childWorker.id,displayName:'TEST 子单板房',aliases:[],reason:'TEST 子单原派工'});
    const assigned=await native.get(h.f.root,childNative.order_id);
    await native.assign(h.f.root,assigned.orderId,{roundId:assigned.currentRoundId,version:assigned.version,personId:person.personId},randomUUID());
    const boardMaterials=async(actorId:string,orderId:string,otherOrderId:string)=>{
     const original=`/ui/pattern-room/orders/${orderId}`;
     const session=await h.open(actorId,1165,{},original);
     const api=`${h.base}/api/pattern-room/attachments/${inheritedId}/download`;
     const capture=process.env.M01_SETTINGS_NATIVE_EVIDENCE;
     try{
      const ownRead=await session.page.request.get(`${h.base}/api/pattern-room/orders/${orderId}`);
      expect(ownRead.status(),await ownRead.text()).toBe(200);
      expect((await session.page.request.get(`${h.base}/api/pattern-room/orders/${otherOrderId}`)).status()).toBe(404);
      const attachment=(await ownRead.json()).attachments.find((item:{attachmentId:string})=>item.attachmentId===inheritedId)!;
      expect(attachment).toBeDefined();
      const file=(await h.db.query('SELECT object_key FROM attachments WHERE attachment_id=$1',[inheritedId])).rows[0]!;
      const bytes=h.f.storage.objectBytes.get(file.object_key)!;
      const requests:Array<{mode:string;status:number}>=[];
      await session.context.route(url=>url.pathname===new URL(api).pathname,async route=>{
       const response=await route.fetch({maxRedirects:0}),mode=new URL(route.request().url()).searchParams.get('mode')!;
       requests.push({mode,status:response.status()});
       if(response.status()!==302){await route.fulfill({response});return;}
       const target=new URL(response.headers().location!);
       expect(target.origin).toBe('https://private.example.test');
       expect(decodeURIComponent(target.pathname.slice(1))).toBe(file.object_key);
       await route.fulfill({status:200,body:Buffer.from(bytes),contentType:attachment.mimeType,
        ...(mode==='download'?{headers:{'content-disposition':'attachment; filename="TEST-board-original.png"'}}:{})});
      });
      await session.page.reload();
      const image=session.page.getByRole('button',{name:`预览 ${attachment.filename}`,exact:true});
      await image.scrollIntoViewIfNeeded();
      await expect.poll(()=>requests.find(result=>result.mode==='thumbnail')?.status).toBe(302);
      await expect.poll(()=>image.locator('img').evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await image.click();
      const preview=session.page.getByRole('dialog',{name:'制作资料预览',exact:true});
      await expect.poll(()=>requests.find(result=>result.mode==='preview')?.status).toBe(302);
      await expect.poll(()=>preview.getByRole('img',{name:attachment.filename,exact:true}).evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const [download]=await Promise.all([session.page.waitForEvent('download'),preview.getByRole('link',{name:'下载',exact:true}).click()]);
      expect(requests.find(result=>result.mode==='download')?.status).toBe(302);
      expect(await readFile((await download.path())!)).toEqual(Buffer.from(bytes));
     }finally{
      if(capture)await session.page.screenshot({path:join(capture,`scope-board-${orderId}.png`)});
      await session.close();
     }
    };
    await boardMaterials(worker.actorId,parentNative.order_id,childNative.order_id);
    await boardMaterials(childWorker.id,childNative.order_id,parentNative.order_id);
    const grandchild=await makeChild(childId,publishedChild.document!);
    await publishChild(grandchild.childId,grandchild.child.version);
    expect((await h.db.query(`SELECT revision.parent_source_id,revision.parent_round,file.original_source_id
     FROM digital_development_inherited_files file JOIN digital_development_revision_sources revision USING(source_id)
     WHERE file.source_id=$1 AND file.attachment_id=$2`,[grandchild.childId,inheritedId])).rows)
     .toEqual([{parent_source_id:childId,parent_round:1,original_source_id:sourceId}]);
    expect((await bindings()).rows.map(row=>row.source_id)).toEqual(expect.arrayContaining([sourceId,childId,grandchild.childId]));
    const ownImage=await h.f.image(designer);
    const sibling=await makeChild(sourceId,{...originals.document!,files:[]});
    const siblingDraft=await forms.save(designer,sibling.childId,{expectedVersion:sibling.child.version,
     document:{...sibling.child.document!,files:[{attachmentId:ownImage,kind:'款图'}]}},randomUUID());
    await publishChild(sibling.childId,siblingDraft.version);
    const newOrder=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style+'-UNRELATED',temporaryStyleNo:null,customerCode:'PD'},randomUUID());
    const unrelatedOriginal=await h.f.image(designer);
    const unrelatedDraft=await forms.save(designer,newOrder.sourceId,{expectedVersion:0,
     document:{...doc,files:[{attachmentId:unrelatedOriginal,kind:'款图'}]}},randomUUID());
    await publishChild(newOrder.sourceId,unrelatedDraft.version);
    const linked=async(id:string)=>(await h.db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[id])).rows[0]!.order_id as string;
    const siblingOrder=await linked(sibling.childId),otherOrder=await linked(newOrder.sourceId);
    const originalMaterials=async(orderId:string,ids:string[],status:number,treatment:'keep'|'reject',repeat=false)=>{
     const before=await native.get(designer,orderId);
     expect(before.actions.edit).toBe(true);
     const body={version:before.version,roundId:before.currentRoundId,styleNo:before.styleNo,requiredDate:before.requiredDate,
      customer:before.customer,sizeColor:before.sizeColor,referenceStyleNo:before.referenceStyleNo,variant:before.variant,note:before.note,attachmentIds:ids,reason:'TEST 原制作资料校验'};
     const headers=key();
     for(let i=0;i<(repeat?2:1);i++){
      const update=await page.request.post(`${h.base}/api/pattern-room/orders/${orderId}/materials`,{headers,data:body});
      expect(update.status(),await update.text()).toBe(status);
     }
     const after=await native.get(designer,orderId);
     expect(after.version).toBe(before.version+(treatment==='keep'?1:0));
     expect(after.currentRoundId).toBe(before.currentRoundId);
     if(treatment==='reject')expect(after.attachments).toEqual(before.attachments);
    };
    await originalMaterials(childNative.order_id,[inheritedId],200,'keep');
    await originalMaterials(siblingOrder,[ownImage,inheritedId],409,'reject',true);
    await originalMaterials(otherOrder,[unrelatedOriginal,inheritedId],409,'reject',true);
    expect((await h.db.query('SELECT 1 FROM digital_development_inherited_files WHERE source_id=$1 AND attachment_id=$2',[sibling.childId,inheritedId])).rowCount).toBe(0);



    const approved=await page.request.post(sourceUrl+'/execution/technical/comments',{headers:key(),data:{roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:true,
     decision:'approved',text:'TEST 客户最终认可原轮样板',evidenceRefs:[],evidenceNote:'TEST 原客户认可记录',occurredAt:null}});
    expect(approved.status(),await approved.text()).toBe(200);
    const ready=await productionReadinessFixture(h.db,h.f.root,order.productionOrderId,worker.actorId,warehouse);
    const first=await write('/publish',{expectedVersion:prepare.version,orderVersion:prepare.currentOrderVersion,expectedReadinessRevision:ready.revision});
    expect((await downstream()).instruction.document.measurements[0].values).toEqual(['60']);
    await page.reload();
    await page.getByText('客户已最终确认，订单基本资料不可修改',{exact:true}).waitFor();
    expect(await page.getByRole('button',{name:'修改基本资料',exact:true}).count()).toBe(0);
    const opened=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/round-draft'));
    await page.getByRole('button',{name:'发起复版',exact:true}).click();await dialog.waitFor();
    const openedResponse=await opened;expect(openedResponse.status(),await openedResponse.text()).toBe(200);
    const boardSave=openedResponse.request().postDataJSON();
    const hidden=await page.request.put(sourceUrl+'/development/round-draft',{headers:key(),data:{expectedDraftVersion:1,
     revision:{...boardSave.revision,document:{...boardSave.revision.document,
      workbenchSheet:{...boardSave.revision.document.workbenchSheet,styleName:'TEST 不得从新复版藏改品名'}}}}});
    expect(hidden.status(),await hidden.text()).toBe(409);
    expect((await hidden.json()).error.message).toContain('订单基本资料不可修改');
    await page.screenshot({path:join(evidence,'board-revision-editor-1440.png')});
    expect(await dialog.getByText('款图与制作说明',{exact:true}).count()).toBe(0);
    await dialog.getByRole('button',{name:'引用评语图片',exact:true}).click();
    await dialog.getByText('本单还没有已保存的评语图，可以返回上传新说明图。',{exact:true}).waitFor();
    await page.screenshot({path:join(evidence,'board-revision-image-picker-1440.png')});
    await dialog.getByRole('button',{name:'返回复版编辑',exact:true}).click();
    await dialog.getByLabel('本次修改说明',{exact:true}).fill('TEST 本轮袖长改短两厘米');
    await dialog.getByRole('textbox',{name:'袖长 M',exact:true}).fill('58');
    const draft=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/round-draft'));
    await dialog.getByRole('button',{name:'保存草稿',exact:true}).click();
    const draftResponse=await draft;expect(draftResponse.status(),await draftResponse.text()).toBe(200);
    await dialog.getByText('本轮复版草稿已保存',{exact:true}).waitFor();
    await dialog.getByRole('textbox',{name:'袖长 M',exact:true}).scrollIntoViewIfNeeded();
    await page.screenshot({path:join(evidence,'board-revision-fields-1440.png')});
    expect((await current()).document.measurements[0].values).toEqual(['60']);
    expect((await h.db.query('SELECT 1 FROM digital_development_rounds WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    await dialog.getByRole('button',{name:'返回本单资料',exact:true}).click();await dialog.waitFor({state:'hidden'});
    const manual=await current();
    const kept=await write('',{expectedVersion:manual.version,orderVersion:manual.currentOrderVersion,sourceRound:manual.sourceRound,
     document:{...manual.document,styleName:'TEST 草稿期间改的人工款名'}},'PUT');
    expect(kept.publishedVersion).toBe(first.publishedVersion);
    await page.setViewportSize({width:390,height:900});
    await page.getByRole('button',{name:'继续复版',exact:true}).click();await dialog.waitFor();
    expect(await dialog.getByRole('textbox',{name:'袖长 M',exact:true}).inputValue()).toBe('58');
    await expect.poll(()=>dialog.evaluate(node=>Math.round(node.getBoundingClientRect().width))).toBe(390);
    await page.screenshot({path:join(evidence,'board-revision-editor-390.png'),animations:'disabled'});
    await page.setViewportSize({width:1440,height:900});
    const publish=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/round-publish'));
    await dialog.getByRole('button',{name:'发布复版',exact:true}).click();
    const response=await publish;
    if(response.status()!==200){
     if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await page.screenshot({path:join(process.env.M01_SETTINGS_NATIVE_EVIDENCE,'pattern-original-native-publish-failure.png')});
     expect((await bindings()).rows.filter(row=>row.source_id===sourceId)).toEqual([parentNative]);
     expect((await h.db.query('SELECT 1 FROM digital_development_rounds WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    }
    expect(response.status(),await response.text()).toBe(200);expect(await response.json()).toMatchObject({sourceId,roundNumber:2});
    expect((await bindings()).rows).toEqual(expect.arrayContaining(beforeBindings));
    expect((await bindings()).rows.filter(row=>row.source_id===sourceId&&row.active)).toHaveLength(2);
    const next=await forms.read(designer,sourceId);expect(next).toMatchObject({version:originals.version+1,roundNumber:2,
     document:{files:doc.files,measurements:[{name:'袖长',values:['58']}],workbenchSheet:{styleName:'TEST 同单复版'}}});
    const currentDocument=await page.request.get(sourceUrl+'/development?round=2');
    expect(currentDocument.status(),await currentDocument.text()).toBe(200);
    const displayed=await currentDocument.json();
    expect(displayed).toMatchObject({roundNumber:2,version:next.version,workbenchBasicsLocked:true});
    expect(displayed.workbenchBasicsEditable).not.toBe(true);
    expect((await downstream()).instruction.document.measurements[0].values).toEqual(['60']);
    const stale=await instructionTab.page.request.put(instructionUrl,{headers:key(),data:{expectedVersion:kept.version,orderVersion:kept.currentOrderVersion,sourceRound:kept.sourceRound,document:kept.document}});
    expect(stale.status(),await stale.text()).toBe(409);
    const compared=await current();expect(compared.sourceComparison.proposed.measurements[0].values).toEqual(['58']);
    const reviewed=await write('/source-review',{expectedVersion:compared.version,orderVersion:compared.currentOrderVersion,sourceRound:2,sourceVersion:next.version,
     document:compared.document,decisions:compared.sourceComparison.groups.map((group:string)=>({group,action:'adopt'}))});
    expect(reviewed.document).toMatchObject({styleName:'TEST 草稿期间改的人工款名',measurements:[{name:'袖长',values:['58']}]});
    expect((await downstream()).instruction.document.measurements[0].values).toEqual(['60']);
    const nextSample=await boardOutputSteps(h,sourceId,2,tab);await nextSample.tail();await nextSample.handover();
    await confirmedTechnicalFixture(h.db,h.f.root,sourceId,next.document!,next.version,worker.actorId,undefined,undefined,2);
    const nextReady=await productionReadinessFixture(h.db,h.f.root,order.productionOrderId,worker.actorId,warehouse,{nativeFabric:async()=>{}});
    await write('/publish',{expectedVersion:reviewed.version,orderVersion:reviewed.currentOrderVersion,expectedDevelopmentBasis:reviewed.developmentBasis,expectedReadinessRevision:nextReady.revision});
    expect((await downstream()).instruction.document.measurements[0].values).toEqual(['58']);
    expect((await h.db.query('SELECT count(*)::int AS n FROM digital_instruction_documents WHERE production_order_id=$1',[order.productionOrderId])).rows[0]?.n).toBe(1);
    expect((await h.db.query("SELECT after_state FROM audit_events WHERE entity_id=$1 AND action='instruction_board_basis_published'",[order.productionOrderId])).rows[0]?.after_state)
     .toMatchObject({sourceId,sourceRound:2,sourceVersion:next.version,instructionVersion:reviewed.version});
    const thirdParty=await native.get(designer,otherOrder);
    await h.db.query(`INSERT INTO pattern_room_attachment_bindings(order_id,round_id,attachment_id,bound_by,reason,active)
     VALUES($1,$2,$3,$4,'TEST 受控隔离库内的异常历史绑定',false)`,[otherOrder,thirdParty.currentRoundId,inheritedId,designer.actorId]);
    await originalMaterials(childNative.order_id,[inheritedId],409,'reject');
    expect((await bindings()).rows).toContainEqual(expect.objectContaining({order_id:otherOrder,active:false}));

   }catch(error){await writeFile(join(evidence,'board-revision-failure.txt'),await tab.page.locator('body').innerText());throw error;}
   finally{await Promise.all([tab.close(),instructionTab.close()]);}
  }finally{await h.writeEvidence();await h.dispose();}
 },180_000);
 it('shows the assigned revision paper task documents without requesting unavailable production readiness',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-paper-task-documents-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true,developmentPdf:true});
  try{
   await boardOutputActors(h);
   const designer=h.f.people['sample-designer']!,worker=h.f.people['pattern-room-worker']!;
   const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
   const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-BOARD-DOCUMENTS-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument();Object.assign(doc,{templateConfirmed:true,sizeTableInitialized:true,quantity:1,sampleSize:'M',sizes:['M'],sizeQuantities:[1],measurements:[{name:'袖长',values:['60']}],
    workbenchSheet:{version:1,styleName:'TEST 复版纸样技术资料',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]},files:[{attachmentId:await h.f.image(designer),kind:'款图'}]});
   doc.materials=[{...doc.materials[0]!,fabricType:'梭织' as const,name:'TEST 原主布',supplier:'TEST 来源布行',quantity:'100',quantityUnit:'米',width:'150',color:'黑',specification:'40支',composition:'棉',unitPrice:'11',pricingUnit:'米'}];
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   const category=(await h.db.query("SELECT price_id AS id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   await forms.publish(designer,sourceId,saved.version,randomUUID(),{categoryId:category.id,priceVersion:category.version});
   const policy=await h.db.connect();try{
    const event=(await policy.query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[sourceId])).rows[0]!;
    await captureTechnicalEnrollment(policy,designer.actorId,sourceId,event.id);
   }finally{policy.release();}
   const route=`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`;
   const tab=await h.open(designer.actorId,1440,{},route);
   try{
    const source=h.base+`/api/digital-production/sources/${sourceId}`,readiness=source+'/production-readiness';
    const original=await boardOutputSteps(h,sourceId,1,tab);await original.tail();await original.handover();
    await tab.page.reload();
    const editor=tab.page.getByRole('dialog',{name:'复版编辑',exact:true});
    await tab.page.getByRole('button',{name:'发起复版',exact:true}).click();
    await editor.getByLabel('本次修改说明',{exact:true}).fill('TEST 复版纸样改边缘');
    const publishing=tab.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/round-publish'));
    await editor.getByRole('button',{name:'发布复版',exact:true}).click();
    const result=await publishing;expect(result.status(),await result.text()).toBe(200);await editor.waitFor({state:'hidden'});
    const checked=await boardOutputSteps(h,sourceId,2,tab,false,async(paperTab,taskId)=>{
     const page=paperTab.page,events:{url:string;status:number}[]=[];
     const paths=(url:string)=>url.includes('/api/digital-production/')&&(/\/development(?:\?|$)|\/production-readiness(?:\?|$)|\/documents(?:\?|$)|print-sheets|amendment\/history/).test(url);
     page.on('response',r=>{if(paths(r.url()))events.push({url:r.url(),status:r.status()});});
     await page.goto(h.base+'/ui/my-tasks');
     await page.locator(`a.my-todo-row[href*="task=${taskId}"]`).click();
     await page.getByText('TEST 复版纸样改边缘',{exact:true}).waitFor();
     const directory=page.waitForResponse(r=>r.url().endsWith(`/tasks/${taskId}/documents`));
     const development=page.waitForResponse(r=>r.url()===source+'/development?round=2');
     await page.getByRole('button',{name:'本单资料',exact:true}).click();
     const [directoryResponse,developmentResponse]=await Promise.all([directory,development]);
     for(const response of [directoryResponse,developmentResponse])expect(response.status(),await response.text()).toBe(200);
     expect((await directoryResponse.json()).development).toEqual({state:'published',id:sourceId,version:2,label:'本次采用'});
     const adopted=await developmentResponse.json();
     expect(adopted).toMatchObject({sourceId,roundNumber:2,document:{measurements:[{name:'袖长',values:['60']}]}});
     expect(adopted.document.files).toContainEqual(doc.files[0]);
     expect(adopted.document.materials[0]).toMatchObject({name:'TEST 原主布',specification:'40支'});
     expect(adopted.document.materials[0].unitPrice).toBeFalsy();
     await page.getByText('本轮原发布快照与资料修订记录',{exact:true}).waitFor();
     await page.getByText('本轮原发布快照与资料修订记录',{exact:true}).click();
     await page.getByRole('button',{name:'回到当前办理',exact:true}).waitFor();
     await page.waitForLoadState('networkidle');
     const forbidden=await paperTab.page.request.get(readiness);expect(forbidden.status()).toBe(403);
     const view=await h.open(designer.actorId,1165,{},`/ui/digital-production?task=${taskId}&taskView=handle`);
     try{
      const authDirectory=view.page.waitForResponse(r=>r.url().endsWith(`/tasks/${taskId}/documents`));
      const authorized=view.page.waitForResponse(r=>r.url()===readiness);
      await view.page.getByRole('button',{name:'本单资料',exact:true}).click();
      expect((await (await authDirectory).json()).development).toMatchObject({id:sourceId,version:2,sourceReadiness:true});
      const owner=await authorized;expect(owner.status(),await owner.text()).toBe(200);
      const designerSheet=await view.page.request.get(source+'/development?round=2');
      expect((await designerSheet.json()).document.materials[0].unitPrice).toBe('11');
      await view.page.getByText(/产前物料办理/).waitFor();
     }finally{await view.close();}
     const unrelated=await h.open(h.f.people.merchandiser!.actorId,1165,{},'/ui/my-tasks');
     try{
      const privateDirectory=await unrelated.page.request.get(h.base+`/api/digital-production/tasks/${taskId}/documents`);
      expect(privateDirectory.status()).toBe(404);
     }finally{await unrelated.close();}
     await writeFile(join(evidence,'paper-task-request-statuses.json'),JSON.stringify({sourceId,taskId,worker:worker.actorId,events,paperDirect:forbidden.status(),authorizedDesignerPanel:200},null,2));
     await page.screenshot({path:join(evidence,'paper-task-development-document.png')});
     expect(events.filter(r=>r.url===readiness)).toEqual([]);
     expect(events.filter(r=>r.status>=400)).toEqual([]);
     expect(await page.getByText(/产前物料办理/).count()).toBe(0);
     await page.getByRole('button',{name:'回到当前办理',exact:true}).click();
     await page.getByText('TEST 复版纸样改边缘',{exact:true}).waitFor();
    });
    await checked.tail();await checked.handover();
   }finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },180_000);
 it('keeps selected board reference originals on the exact task rather than in PDF or unselected feedback',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-board-revision-references-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true,developmentPdf:true});
  try{
   await boardOutputActors(h);
   const designer=h.f.people['sample-designer']!,root=h.f.root;
   const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),tasks=new DigitalProductionTaskService(h.db);
   const style='TEST-BOARD-REF-'+randomUUID(),{sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const doc=initialDevelopmentDocument(),materialId=doc.materials[0]!.materialId,craftBoard=await h.f.image(designer);
   Object.assign(doc,{craft:'印花',craftSteps:[craftCoverageSteps[0]],craftOrderConfirmed:true,craftRequirements:[{stepKey:'printing',part:'原部位',specification:'原规格',instructions:'原工艺说明',attachmentIds:[craftBoard]}],quantity:1,sampleSize:'M',sizes:['M'],sizeQuantities:[1],measurements:[{name:'袖长',values:['60']}],
    workbenchSheet:{version:1,styleName:'TEST 原款名',gender:'男装',boardType:'头版',brand:'TEST 原品牌',processingSelected:true,referenceNote:'',sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]},
    materials:[{...doc.materials[0]!,fabricType:'梭织' as const,name:'TEST 原主料',supplier:'TEST 原布行',quantity:'5',quantityUnit:'米',width:'150',color:'黑',composition:'棉',specification:'原样 40支',requiredThisRound:true}],
    files:[{attachmentId:await h.f.image(designer),kind:'款图'},{attachmentId:craftBoard,kind:'工艺开发板'}]});
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
   const category=(await h.db.query("SELECT price_id AS id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const published=await forms.publish(designer,sourceId,saved.version,randomUUID(),{categoryId:category.id,priceVersion:category.version});
   const policy=await h.db.connect();try{
    const event=(await policy.query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[sourceId])).rows[0]!;
    await captureTechnicalEnrollment(policy,designer.actorId,sourceId,event.id);
   }finally{policy.release();}
   const clerk=h.f.people['development-clerk']!,execution=new DevelopmentExecutionService(h.db,true,h.patternOrders);
   const beforeCheck=await execution.read(root,sourceId),check=beforeCheck.tasks.find(task=>task.taskKind==='development_materials')!;
   if(check.assigneeId!==clerk.actorId)await tasks.reassign(root,check.taskId,clerk.actorId,randomUUID());
   const originalFacts=[{materialId,physical:true,quantity:true,color:true,specification:true}];
   const verified=await execution.saveMaterials(clerk,sourceId,{taskId:check.taskId,expectedVersion:beforeCheck.materialVerification!.version,expectedDocumentVersion:published.version,
    entries:originalFacts.map(item=>({...item,usage:'use',note:'TEST 核配原料',confirmedWith:''})),note:'TEST 原核料通过',result:'通过'},randomUUID());
   await execution.check(clerk,sourceId,{taskId:check.taskId,expectedVerificationVersion:verified.version,result:'通过',note:'TEST 原核料通过',items:originalFacts},randomUUID());
   const {default:sharp}=await import('sharp');
   const mockImage=(background:string)=>sharp({create:{width:48,height:36,channels:3,background}}).png().toBuffer();
   const A=await mockImage('#6a9bce'), B=await mockImage('#543e52'), C=await mockImage('#80b959');
   const key=()=>({'idempotency-key':randomUUID()});
   const source=h.base+`/api/digital-production/sources/${sourceId}`,directory=source+'/development';
   const tab=await h.open(designer.actorId,1440,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
   const client=tab.page.request;
   try{
    const firstSample=await boardOutputSteps(h,sourceId,1,tab,true);await firstSample.tail();await firstSample.handover();
    const attachmentId=doc.files.find(file=>file.kind==='款图')!.attachmentId;
    const child=await h.db.connect();
    let childId:string;
    try{
     await child.query('BEGIN');
     childId=(await createIndependentDevelopmentRevision(child,designer,sourceId,{basedOnRound:1,document:published.document!,
      origin:'未达原要求',customerComment:'TEST 带评语复版对照子单',internalProblem:'',explanation:'TEST 合法继承本版原件',
      categories:['版型'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板'})).sourceId;
     await child.query('COMMIT');
    }catch(error){await child.query('ROLLBACK');throw error;}finally{child.release();}
    const inherited=await forms.read(designer,childId);
    await forms.publish(designer,childId,inherited.version,randomUUID(),{categoryId:category.id,priceVersion:category.version});
    const originalBindings=async()=>(await h.db.query(`SELECT link.source_id, b.order_id,b.round_id
     FROM pattern_room_attachment_bindings b JOIN digital_development_pattern_links link USING(order_id)
     WHERE b.attachment_id=$1 AND b.active ORDER BY b.order_id,b.round_id`,[attachmentId])).rows;
    const before=await originalBindings();
    expect(before).toHaveLength(2);
    expect(before.map(row=>row.source_id).sort()).toEqual([sourceId,childId].sort());
    await tab.page.reload();
    const issueImage=async(filename:string,bytes:Buffer)=>{
     const sha256=createHash('sha256').update(bytes).digest('hex');
     const intent=await client.post(source+'/execution/upload-intents',{headers:key(),data:{filename,mimeType:'image/png',sizeBytes:bytes.length,sha256,purpose:'客户评语依据'}});
     expect(intent.status(),await intent.text()).toBe(200);
     const {attachmentId,objectKey}=await intent.json();
     await h.f.storage.writeImmutable(objectKey,bytes,{mimeType:'image/png',sha256});
     const final=await client.post(source+`/execution/attachments/${attachmentId}/finalize`,{headers:key(),data:{}});
     expect(final.status(),await final.text()).toBe(200);return attachmentId as string;
    };
    const a=await issueImage('REFERENCE-A.png',A),c=await issueImage('UNSELECTED-C.png',C);
    const comment=await client.post(source+'/execution/technical/comments',{headers:key(),data:{roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:false,decision:'noted',
     text:'TEST 全部客户评语不转给板房',evidenceRefs:[a,c],evidenceNote:'TEST 两张原件只选 A',occurredAt:null}});
    expect(comment.status(),await comment.text()).toBe(200);
    const interceptDownload=(context:typeof tab.context)=>context.route(/\/api\/digital-production\/sources\/[^/]+\/development\/(?:board-brief\/uploads|rounds\/\d+\/board-basis\/attachments|attachments|versions\/\d+\/attachments)\/[^/?]+(?:\?[^#]*)?$/,async route=>{
     if(route.request().method()!=='GET')return route.continue();
     const reply=await route.fetch({maxRedirects:0});
     if(reply.status()!==302)return route.fulfill({response:reply});
     const location=new URL(reply.headers()['location']!);expect(location.origin).toBe('https://private.example.test');
     const objectKey=decodeURIComponent(location.pathname.slice(1)),asset=await h.f.storage.head(objectKey);
     expect(h.f.storage.signed.some(grant=>grant.method==='GET'&&grant.objectKey===objectKey)).toBe(true);
     await route.fulfill({status:200,body:Buffer.from(await h.f.storage.readBytes(objectKey,asset.sizeBytes)),contentType:asset.mimeType});
    });
    await tab.context.route('https://private.example.test/**',async route=>{
     const request=route.request();if(request.method()!=='POST')return route.abort();
     const payload=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
     const objectKey=String(payload.get('key')),file=payload.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
     const sha256=createHash('sha256').update(bytes).digest('hex');
     expect(h.f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===objectKey)).toBe(true);
     expect(sha256).toBe(payload.get('x-oss-meta-sha256'));
     await h.f.storage.writeImmutable(objectKey,bytes,{mimeType:file.type,sha256});
     await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
    });
    await interceptDownload(tab.context);
    const page=tab.page,modal=page.getByRole('dialog',{name:'复版编辑',exact:true});
    await page.getByRole('button',{name:'发起复版',exact:true}).click();
    const craftSection=modal.locator('#development-craft-requirements');
    const summary=craftSection.locator('.development-craft-facts');
    await summary.waitFor();
    expect(await summary.locator('ol li').allTextContents()).toEqual(['印花']);
    expect(await craftSection.locator('select,[role="combobox"],[aria-pressed],input[type="file"]').count()).toBe(0);
    expect(await craftSection.getByRole('link',{name:'查看印花附件 1原件'}).getAttribute('href')).toContain(craftBoard);
    for(const width of [1440,1024,390]){
     await page.setViewportSize({width,height:860});
     const box=await craftSection.evaluate(node=>({scroll:node.scrollWidth,client:node.clientWidth}));
     expect(box.scroll).toBeLessThanOrEqual(box.client+1);
     await craftSection.screenshot({path:join(evidence,'board-fixed-craft-'+width+'.png')});
    }
    await page.setViewportSize({width:1440,height:900});
    await craftSection.getByRole('textbox',{name:'印花制作说明',exact:true}).fill('TEST 复版只改这段工艺说明');

    await modal.getByRole('button',{name:'引用评语图片',exact:true}).click();
    await modal.getByRole('checkbox',{name:'REFERENCE-A.png',exact:true}).check();
    expect(await modal.getByRole('checkbox',{name:'UNSELECTED-C.png',exact:true}).isChecked()).toBe(false);
    await page.screenshot({path:join(evidence,'board-reference-picker-A-C.png')});
    await modal.getByRole('button',{name:'引用所选图片',exact:true}).click();
    await modal.getByLabel('本次修改说明',{exact:true}).fill('TEST 仅板房修改依据');
    const bUpload=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/board-brief/uploads'));
    await modal.getByLabel('上传新图',{exact:true}).setInputFiles({name:'BOARD-B.png',mimeType:'image/png',buffer:B});
    const uploaded=await bUpload;expect(uploaded.status(),await uploaded.text()).toBe(200);const {attachmentId:b}=await uploaded.json();
    await modal.getByText('本轮上传 · BOARD-B.png',{exact:true}).waitFor();
    const staged=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/round-draft'));
    await modal.getByRole('button',{name:'保存草稿',exact:true}).click();
    const draft=await staged;expect(draft.status(),await draft.text()).toBe(200);
    await modal.getByText('本轮复版草稿已保存',{exact:true}).waitFor();
    expect((await client.get(directory+`/attachments/${b}`,{maxRedirects:0})).status()).toBe(403);
    await modal.getByRole('button',{name:'返回本单资料',exact:true}).click();
    const savedDraft=await draft.json();
    const storedDraft=await client.get(directory+'/rounds');
    expect(storedDraft.status(),await storedDraft.text()).toBe(200);
    expect((await storedDraft.json()).draft).toMatchObject({version:savedDraft.draftVersion,payload:{document:{craft:'印花',craftSteps:[craftCoverageSteps[0]],files:doc.files,
     craftRequirements:[{stepKey:'printing',instructions:'TEST 复版只改这段工艺说明',attachmentIds:[craftBoard]}]}}});
    const correction=await client.put(directory+'/designer-correction',{headers:key(),data:{roundNumber:1,expectedDocumentVersion:published.version,styleName:'TEST 后到的正式品名',referenceNote:'TEST 已落账的原资料订正',reason:'TEST 草稿关闭后订正原正式资料'}});
    expect(correction.status(),await correction.text()).toBe(200);
    const amended=await correction.json();
    const stalePublication=await client.post(directory+'/round-publish',{headers:key(),data:{basedOnRound:1,expectedDraftVersion:savedDraft.draftVersion}});
    expect(stalePublication.status(),await stalePublication.text()).toBe(409);
    const rebaseBody={expectedDraftVersion:savedDraft.draftVersion,basedOnRound:1,expectedPreviousBasisVersion:published.version,expectedBasisVersion:amended.version};
    const wrong=await client.put(directory+'/round-draft',{headers:key(),data:{...rebaseBody,expectedBasisVersion:published.version}});
    expect(wrong.status(),await wrong.text()).toBe(409);
    await page.getByRole('button',{name:'继续复版',exact:true}).click();
    await modal.getByText(/同轮正式资料已更新至/).waitFor();
    const rebase=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/round-draft'));
    await modal.getByRole('button',{name:'按最新正式资料续办',exact:true}).click();
    const rebased=await rebase;expect(rebased.status(),await rebased.text()).toBe(200);
    expect(await rebased.json()).toMatchObject({version:savedDraft.draftVersion+1,payload:{boardBrief:{basisVersion:amended.version,note:'TEST 仅板房修改依据',uploads:[b]},document:{files:doc.files,workbenchSheet:{styleName:'TEST 后到的正式品名',brand:'TEST 原品牌'}}}});
    const retried=await client.put(directory+'/round-draft',{headers:{'idempotency-key':rebased.request().headers()['idempotency-key']!},data:rebaseBody});
    expect(await retried.json()).toEqual(await rebased.json());
    expect((await h.db.query('SELECT 1 FROM digital_development_rounds WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    expect((await forms.read(designer,sourceId)).version).toBe(amended.version);
    await modal.getByText('评语引用 · REFERENCE-A.png',{exact:true}).waitFor();
    expect(await modal.getByText(/UNSELECTED-C/).count()).toBe(0);
    expect(await craftSection.getByRole('textbox',{name:'印花制作说明',exact:true}).inputValue()).toBe('TEST 复版只改这段工艺说明');
    const originalCraftTasks=async()=> (await h.db.query(`SELECT t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
      WHERE a.source_id=$1 AND a.task_kind ~ '(craft|printing|embroidery|quotation)' ORDER BY t.task_id`,[sourceId])).rows;
    const beforeCraftTasks=await originalCraftTasks();
    await page.screenshot({path:join(evidence,'board-reference-selected-A-B.png')});
    const publishing=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/round-publish'));
    await modal.getByRole('button',{name:'发布复版',exact:true}).click();
    const committed=await publishing;expect(committed.status(),await committed.text()).toBe(200);
    expect(await originalBindings()).toEqual(expect.arrayContaining(before));
    expect((await originalBindings()).filter(row=>row.source_id===sourceId)).toHaveLength(2);
    const next=await forms.read(designer,sourceId);
    expect(next.document).toMatchObject({craft:'印花',craftSteps:[craftCoverageSteps[0]],files:doc.files,
     craftRequirements:[{stepKey:'printing',instructions:'TEST 复版只改这段工艺说明',attachmentIds:[craftBoard]}]});
    expect(await originalCraftTasks()).toEqual(beforeCraftTasks);
    expect(next).toMatchObject({roundNumber:2,version:amended.version+1,document:{files:doc.files,workbenchSheet:{styleName:'TEST 后到的正式品名',brand:'TEST 原品牌'}}});
    expect((await h.db.query('SELECT board_brief FROM digital_development_rounds WHERE source_id=$1 AND round_number=2',[sourceId])).rows[0]?.board_brief)
     .toMatchObject({basisVersion:amended.version,references:[{attachmentIds:[a]}],uploads:[b]});
    const active=await h.db.query(`SELECT t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
     WHERE a.source_id=$1 AND t.route_version=2 AND a.task_kind='development_pattern'`,[sourceId]);
    expect(active.rows).toHaveLength(1);const taskId=active.rows[0]!.task_id;
    const paperActor=await h.dedicated('pattern_room_worker','TEST 复版纸样账号'),reader=paperActor.id,cutter=(await h.dedicated('pattern_room_worker','TEST 复版裁板账号')).id,
     sewer=(await h.dedicated('pattern_room_worker','TEST 复版车板账号')).id;
    const nativeId=(await h.db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[sourceId])).rows[0]!.order_id;
    const activeOrder=await h.patternOrders!.get(root,nativeId);
    const {personId}=await h.f.access.createPerson({...root,authorizationCapability:'master_data:manage',authorizationCapabilities:['master_data:manage']},
     {personType:'internal',appUserId:sewer,displayName:'TEST 复版车板账号',aliases:[],reason:'TEST 原板房人员档案'});
    await expect(h.patternOrders!.assign(root,nativeId,{roundId:activeOrder.currentRoundId,version:activeOrder.version,personId,amount:'5'},randomUUID())).rejects.toMatchObject({statusCode:409});
    const beforePlanning=await execution.read(root,sourceId);
    if(beforePlanning.arrangement?.rows.some(line=>line.kind==='development_cutting'&&line.fixed))
     await execution.configureFixedCutting(root,sourceId,{expectedVersion:beforePlanning.fixedCutting?.version??0,assigneeId:cutter,reason:'TEST 原固定裁板岗位'},randomUUID());
    const state=await execution.read(root,sourceId),plan=state.arrangement!;
    const entries=plan.rows.filter(line=>(DEVELOPMENT_ARRANGEABLE_KINDS as readonly string[]).includes(line.kind)).map(line=>({
     kind:line.kind as DevelopmentArrangementInput['entries'][number]['kind'],assigneeId:line.kind==='development_pattern'?reader:line.kind==='development_cutting'&&!line.fixed?cutter:line.kind==='development_sewing'?sewer:line.assigneeId,
     expectedTask:line.taskId?{taskId:line.taskId,state:line.state!,assigneeId:line.assigneeId}:null,reason:'TEST 原总委派指定复版纸样'}));
    await execution.arrange(root,sourceId,{roundNumber:2,expectedDocumentVersion:next.version,expectedVersion:plan.version,management:'keep',managementReason:'',entries},randomUUID());
    const paper=await h.open(reader,1165,{},`/ui/digital-production?task=${taskId}&taskView=handle`);
    const outsider=await h.open((await h.dedicated('pattern_room_worker','TEST 未分派板房账号')).id,1165);
    const effectiveStyle='TEST 第 2 轮订正品名';
    let effectiveVersion=next.version;
    try{
     await interceptDownload(paper.context);
     await paper.page.reload();
     const task=directory+`/rounds/2/board-basis`,basisUrl=task+`?taskId=${taskId}`;
     const basis=await paper.page.request.get(basisUrl);
     expect(basis.status(),await basis.text()).toBe(200);
     const originalBasis=await basis.json();
     expect(originalBasis).toEqual({basis:{documentVersion:next.version,note:'TEST 仅板房修改依据',images:[
      {attachmentId:a,source:'评语引用',name:'REFERENCE-A.png',ready:true},{attachmentId:b,source:'本轮上传',name:'BOARD-B.png',ready:true}]}});
     await paper.page.getByRole('link',{name:'打开原图 REFERENCE-A.png',exact:true}).waitFor();

     // Correct the published second round via its original editor, not the draft
     // or a database update. The original selected images and task stay put.
     await page.getByRole('button',{name:'修改基本资料',exact:true}).click();
     const editor=page.getByRole('group',{name:'编辑开发单',exact:true});
     await editor.getByRole('textbox',{name:/^款式（品名）/}).fill(effectiveStyle);
     await editor.getByRole('textbox',{name:/本次订正理由/}).fill('TEST 同轮正式资料订正，不重发已派纸样');
     const correctRound=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/designer-correction'));
     await page.getByRole('button',{name:'保存修改',exact:true}).click();
     const receipt=await correctRound;expect(receipt.status(),await receipt.text()).toBe(200);
     expect(receipt.request().postDataJSON()).toMatchObject({roundNumber:2,expectedDocumentVersion:next.version,styleName:effectiveStyle});
     const corrected=await receipt.json();
     expect(corrected).toEqual({sourceId,roundNumber:2,version:next.version+1});
     effectiveVersion=corrected.version;
     await editor.waitFor({state:'hidden'});
     await page.reload();
     await page.getByText(effectiveStyle,{exact:true}).first().waitFor();
     expect((await forms.publishedVersion(designer,sourceId,2,next.version)).document).toEqual(next.document);
     expect((await forms.publishedVersion(designer,sourceId,2,effectiveVersion)).document).toMatchObject({files:doc.files,
      craftRequirements:[{attachmentIds:[craftBoard]}],workbenchSheet:{styleName:effectiveStyle}});
     expect((await h.db.query('SELECT document_version,board_brief FROM digital_development_rounds WHERE source_id=$1 AND round_number=2',[sourceId])).rows[0])
      .toMatchObject({document_version:next.version,board_brief:{basisVersion:amended.version,references:[{attachmentIds:[a]}],uploads:[b]}});
     expect((await execution.read(root,sourceId)).tasks.filter(t=>t.taskKind==='development_pattern'&&t.routeVersion===2).map(t=>t.taskId)).toEqual([taskId]);

     await paper.page.reload();
     await paper.page.getByText(`开发第 2 轮 · 资料版本 ${effectiveVersion}`,{exact:true}).waitFor();
     const refreshed=await paper.page.request.get(basisUrl);
     expect(refreshed.status(),await refreshed.text()).toBe(200);
     const currentBasis=await refreshed.json();
     await writeFile(join(evidence,'same-round-reference-versions.json'),JSON.stringify({sourceId,taskId,round:2,
      correction:{status:receipt.status(),prior:next.version,effective:effectiveVersion},basis:{status:refreshed.status(),version:currentBasis.basis.documentVersion},
      shown:await paper.page.locator('.task-workbench-handle aside').innerText()},null,2));
     expect(currentBasis).toEqual({basis:{...originalBasis.basis,documentVersion:effectiveVersion}});
     await paper.page.getByRole('link',{name:'打开原图 REFERENCE-A.png',exact:true}).waitFor();

     // Deliver the actual older response once, after the task now sees v5.
     let injected=0;
     await paper.page.route(basisUrl,async route=>{
      if(injected++===0)await route.fulfill({json:originalBasis});
      else await route.continue();
     });
     await paper.page.reload();
     await paper.page.getByText(`开发第 2 轮 · 资料版本 ${effectiveVersion}`,{exact:true}).waitFor();
     await paper.page.getByRole('link',{name:'打开原图 BOARD-B.png',exact:true}).waitFor();
     expect(injected).toBe(2);
     await paper.page.unroute(basisUrl);

     await paper.page.route(basisUrl,route=>route.fulfill({json:originalBasis}));
     await paper.page.reload();
     const mismatch=paper.page.getByRole('alert').filter({hasText:'当前制作资料与本轮已发布版本不符'});
     await mismatch.waitFor();
     expect(await paper.page.getByRole('link',{name:/打开原图 (REFERENCE-A|BOARD-B)/}).count()).toBe(0);
     await paper.page.unroute(basisUrl);
     await mismatch.getByRole('button',{name:'重读本轮修改依据',exact:true}).click();
     await paper.page.getByRole('link',{name:'打开原图 BOARD-B.png',exact:true}).waitFor();
     const files=task+'/attachments/';
     for(const id of [a,b])expect((await paper.page.request.get(files+id+`?taskId=${taskId}`,{maxRedirects:0})).status()).toBe(302);
     expect((await paper.page.request.get(files+c+`?taskId=${taskId}`,{maxRedirects:0})).status()).toBe(404);
     expect((await paper.page.request.get(directory+`/attachments/${c}`,{maxRedirects:0})).status()).toBe(403);
     const oldTechnical=await paper.page.request.get(source+'/execution/technical?roundNumber=1');
     expect(oldTechnical.status(),await oldTechnical.text()).toBe(200);
     expect((await oldTechnical.json()).comments).toEqual([]);
     expect((await paper.page.request.get(source+'/execution/technical/history?roundNumber=1&scopeRef=%E6%95%B4%E6%AC%BE&kind=comments')).status()).toBe(404);
     expect((await outsider.page.request.get(files+a+`?taskId=${taskId}`,{maxRedirects:0})).status()).toBe(404);
     expect((await paper.page.request.get(directory+`/rounds/1/board-basis?taskId=${taskId}`)).status()).toBe(404);
     const other=await identity.createSource(designer,{developmentType:'头版',designStyleNo:`TEST-BOARD-REF-OTHER-${randomUUID()}`,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
     expect((await paper.page.request.get(task.replace(sourceId,other.sourceId)+`?taskId=${taskId}`)).status()).toBe(404);
     await paper.page.getByRole('link',{name:'打开原图 REFERENCE-A.png',exact:true}).waitFor();
     await paper.page.getByRole('link',{name:'打开原图 BOARD-B.png',exact:true}).waitFor();
     for(const [name,id,original] of [['REFERENCE-A.png',a,A],['BOARD-B.png',b,B]] as const){
      const opened=paper.page.waitForEvent('popup');
      const download=paper.context.waitForEvent('response',{predicate:r=>r.url().includes('/board-basis/attachments/'+id)&&r.request().isNavigationRequest()});
      await paper.page.getByRole('link',{name:`打开原图 ${name}`,exact:true}).click();
      const popup=await opened;
      try{const response=await download;expect(response.status()).toBe(200);expect((await response.body()).equals(original)).toBe(true);}
      finally{await popup.close();}
     }
     await paper.page.screenshot({path:join(evidence,'actual-pattern-task-reference-images.png'),fullPage:true});
     const plt=Buffer.from('IN;SP1;PU0,0;PD25,25;SP0;'),sha256=createHash('sha256').update(plt).digest('hex');
     const plot=await paper.page.request.post(source+'/execution/upload-intents',{headers:key(),data:{filename:'TEST-board.plt',mimeType:'application/octet-stream',sizeBytes:plt.length,sha256,purpose:'纸样成果',taskId}});
     expect(plot.status(),await plot.text()).toBe(200);const intent=await plot.json();
     await h.f.storage.writeImmutable(intent.objectKey,plt,{mimeType:'application/octet-stream',sha256});
     const confirmed=await paper.page.request.post(source+`/execution/attachments/${intent.attachmentId}/finalize`,{headers:key(),data:{}});
     expect(confirmed.status(),await confirmed.text()).toBe(200);
     const artifact=await paper.page.request.post(source+'/execution/technical/artifacts',{headers:key(),data:{taskId,expectedDocumentVersion:effectiveVersion,expectedVersion:0,scopeRef:'整款',action:'publish',
      body:{pltAttachmentIds:[intent.attachmentId],consumptionRows:[{materialId,unit:'米',consumption:'1'}],baseSizeTable:{unit:'cm',baseSize:'M',sizes:['M'],measurements:[{pointId:randomUUID(),name:'袖长',values:['60'],tolerance:'',method:''}],gradingNote:'TEST 原纸样技术成果',templateRef:null},note:'TEST 真实签名纸样成果',basedOnFinalComment:null}}});
     expect(artifact.status(),await artifact.text()).toBe(200);const {artifactSetId,version}=await artifact.json();
     const work=await paper.page.request.post(source+'/execution/complete',{headers:key(),data:{taskId,note:'TEST 纸样实际完成',attachmentIds:[],artifactRef:{id:artifactSetId,version,scopeRef:'整款'}}});
     expect(work.status(),await work.text()).toBe(200);
     await h.f.access.revokeRole(root,paperActor.assignmentId,'TEST 撤回已办原纸样的板房身份');
     expect([401,403,404]).toContain((await paper.page.request.get(files+a+`?taskId=${taskId}`,{maxRedirects:0})).status());
    }catch(error){await writeFile(join(evidence,'pattern-reference-read-failure.txt'),await paper.page.locator('body').innerText());throw error;}
    finally{await Promise.all([paper.close(),outsider.close()]);}
    const openNext=async(kind:string,actorId:string)=>{
     const current=(await execution.read(root,sourceId)).tasks.find(task=>task.taskKind===kind&&task.routeVersion===2)!;
     expect(current.assigneeId).toBe(actorId);
     const tab=await h.open(actorId,1165,{},`/ui/digital-production?task=${current.taskId}&taskView=handle`);
     await interceptDownload(tab.context);await tab.page.reload();
     await tab.page.getByText(`开发第 2 轮 · 资料版本 ${effectiveVersion}`,{exact:true}).waitFor();
     const ownBasis=await tab.page.request.get(directory+`/rounds/2/board-basis?taskId=${current.taskId}`);
     expect(ownBasis.status(),await ownBasis.text()).toBe(200);
     expect(await ownBasis.json()).toMatchObject({basis:{documentVersion:effectiveVersion,images:[{attachmentId:a},{attachmentId:b}]}});
     await tab.page.getByRole('link',{name:'打开原图 REFERENCE-A.png',exact:true}).waitFor();
     await tab.page.getByRole('link',{name:'打开原图 BOARD-B.png',exact:true}).waitFor();
     await tab.page.screenshot({path:join(evidence,`${kind}-reference-images.png`),fullPage:true});
     return {taskId:current.taskId,tab};
    };
    const cut=await openNext('development_cutting',cutter);
    try{const done=await cut.tab.page.request.post(source+'/execution/complete',{headers:key(),data:{taskId:cut.taskId,note:'TEST 裁板实际完工',attachmentIds:[]}});expect(done.status(),await done.text()).toBe(200);}
    finally{await cut.tab.close();}
    const sewing=await openNext('development_sewing',sewer);
    await sewing.tab.close(); // The original file-read regression ends at opening the real sewing task.
    await page.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
    const preview=page.getByRole('dialog',{name:'版单打印标注'}),print=preview.frameLocator('iframe[title="版单 A4 打印预览"]').last();
    await print.getByText('袖长',{exact:true}).first().waitFor();
    expect(await print.getByText(/REFERENCE-A|BOARD-B|UNSELECTED-C|仅板房修改依据/).count()).toBe(0);
    await page.screenshot({path:join(evidence,'board-a4-original-preview.png')});
    await preview.getByRole('button',{name:'关闭',exact:true}).click();
    for(const [v,styleName] of [[next.version,'TEST 后到的正式品名'],[effectiveVersion,effectiveStyle]] as const){
     const pdf=await client.get(directory+`/versions/${v}/pdf?round=2`);
     expect(pdf.status(),pdf.status()===200?undefined:await pdf.text()).toBe(200);
     const bytes=await pdf.body();expect(bytes.subarray(0,4).toString()).toBe('%PDF');
     await writeFile(join(evidence,`board-official-round2-v${v}.pdf`),bytes);
     const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),loader=getDocument({data:new Uint8Array(bytes)});
     try{
      const printed=await loader.promise,first=await printed.getPage(1);
      const content=(await first.getTextContent()).items.map(item=>'str'in item?item.str:'').join('');
      expect(content).toContain(styleName);expect(content).not.toMatch(/REFERENCE-A|BOARD-B|UNSELECTED-C|仅板房修改依据/);
     }finally{await loader.destroy();}
    }
   }catch(error){await writeFile(join(evidence,'board-reference-failure.txt'),await tab.page.locator('body').innerText());throw error;}
   finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },180_000);
 it('uses the signed original development routes for precise same-round correction and retained old versions',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-ui02-native-correction-')),{fullApp:true,workbenchNumberedCreation:true});
  try{
   const designer=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true);
   const forms=new DigitalDevelopmentService(h.db,true),style='TEST-UI02-ORIGINAL-'+randomUUID();
   const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const original=initialDevelopmentDocument(),materialId=randomUUID();
   original.quantity=1;original.files=[{attachmentId:await h.f.image(designer),kind:'款图'}];
   original.materials=[{...original.materials[0]!,materialId,fabricType:'梭织' as const,name:'TEST 原主料',specification:'40支',supplier:'原供应商'}];
   const saved=await forms.save(designer,sourceId,{expectedVersion:0,document:original},randomUUID());
   const published=await forms.publish(designer,sourceId,saved.version,randomUUID());
   const taskCount=async()=>(await h.db.query('SELECT count(*)::int AS count FROM digital_production_task_access WHERE source_id=$1',[sourceId])).rows[0]!.count;
   const taskBefore=await taskCount(),tab=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
   try{
    const base=h.base+`/api/digital-production/sources/${sourceId}/development`,path=base+'/designer-correction';
    const args={roundNumber:1,expectedDocumentVersion:published.version,styleName:'TEST 新品名',brand:'',
     materialQuantities:[{materialId,quantity:'500.25',quantityUnit:'米'}],reason:'TEST 原位补齐真实备料资料'};
    const other=await h.open((await h.dedicated('sample_designer')).id,1165);
    try{expect([403,404]).toContain((await other.page.request.put(path,{data:args,headers:{'idempotency-key':randomUUID()}})).status());}
    finally{await other.close();}
    const key=randomUUID(),request=async(data= args,operation=key)=>tab.page.request.put(path,{data,headers:{'idempotency-key':operation}});
    // Use the current version and a fresh key to check the customer guard,
    // before either a stale version or a replay could mask an unauthorized edit.
    expect((await request({...args,brand:'TEST 真实品牌'},randomUUID())).status()).toBe(409);
    expect((await forms.read(designer,sourceId)).version).toBe(published.version);
    const exact=await request();expect(exact.status(),await exact.text()).toBe(200);
    const reply=await exact.json();expect(reply).toEqual({sourceId,roundNumber:1,version:published.version+1});
    expect(await (await request()).json()).toEqual(reply);
    expect((await request({...args,brand:'TEST 冲突变更'},randomUUID())).status()).toBe(409);
    const current=await tab.page.request.get(base+'?round=1');
    expect(current.status(),await current.text()).toBe(200);
    expect(await current.json()).toMatchObject({status:'published',version:reply.version,document:{workbenchSheet:{styleName:args.styleName,brand:args.brand},
     materials:[{materialId,quantity:'500.25',quantityUnit:'米'}]}});
    const history=await tab.page.request.get(base+'/versions/'+published.version+'?round=1');
    expect(history.status(),await history.text()).toBe(200);
    expect((await history.json()).document).toEqual(published.document);
    const revised=await tab.page.request.get(base+'/versions/'+reply.version+'?round=1');
    expect(revised.status(),await revised.text()).toBe(200);
    expect((await revised.json()).document.workbenchSheet.brand).toBe(args.brand);
    expect((await h.db.query(`SELECT amendment_kind,task_id,draft_version,base_document_version,document_version,published_by FROM digital_development_amendments
     WHERE source_id=$1`,[sourceId])).rows).toEqual([{amendment_kind:'designer_correction',task_id:null,draft_version:null,
     base_document_version:published.version,document_version:reply.version,published_by:designer.actorId}]);
    expect(await taskCount()).toBe(taskBefore);
   }finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 });
});

(url?describe.sequential:describe.skip)('original designer workspace parent and pure child draft across actual browser reload',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-pure-create-reload-')),{fullApp:true,orderTimeFlow:true,orderTimeModel:true});await prepareRewashSettings(h.f);});
 afterAll(async()=>{if(h){await h.writeEvidence();await h.dispose();}});
 it('keeps one creation draft panel and the old designer URL opens the work list',async()=>{
  const tab=await h.open(h.f.root.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const page=tab.page;
   await page.getByRole('heading',{name:'开发草稿箱',exact:true}).waitFor();
   expect(await page.getByRole('heading',{name:'开发草稿箱',exact:true}).count()).toBe(1);
   expect(await page.getByRole('button',{name:'新建开发订单',exact:true}).count()).toBe(1);
   expect(h.requests.filter(row=>row.session===tab.session&&row.path==='/api/digital-production/workspaces/designer')).toHaveLength(0);
   const drafts=page.getByRole('region',{name:'开发草稿箱',exact:true}),entry=page.getByRole('region',{name:'新建开发订单入口',exact:true});
   const bounds=async()=>{const [left,right]=await Promise.all([drafts.boundingBox(),entry.boundingBox()]);return {left:left!,right:right!};};
   const wide=await bounds();
   expect(wide.left.x+wide.left.width).toBeLessThan(wide.right.x);
   expect(Math.abs(wide.left.y-wide.right.y)).toBeLessThan(2);
   const search=page.getByRole('textbox',{name:'搜索草稿款号',exact:true});
   await search.focus();
   expect(await search.evaluate(input=>input===document.activeElement)).toBe(true);
   const cdp=await tab.context.newCDPSession(page);
   try{
    await cdp.send('DOM.enable');await cdp.send('CSS.enable');
    const doc=await cdp.send('DOM.getDocument');
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'.development-search-field input'});
    const [matching,computed]=await Promise.all([cdp.send('CSS.getMatchedStylesForNode',{nodeId}),cdp.send('CSS.getComputedStyleForNode',{nodeId})]);
    const matched=matching.matchedCSSRules?.map(rule=>rule.matchingSelectors.map(index=>rule.rule.selectorList.selectors[index]?.text))?.flat()??[];
    expect(matched.some(selector=>selector?.includes('dx-production-refined')&&selector.includes('.development-create-wizard'))).toBe(false);
    const read=(name:string)=>computed.computedStyle.find(item=>item.name===name)?.value;
    const control=await search.evaluate(input=>{
      const owner=input.closest('.dx-development-astryx-control')!;
      const read=(element:Element)=>{const style=getComputedStyle(element);return {classes:element.className,border:style.borderTopWidth,boxShadow:style.boxShadow,outline:style.outlineStyle};};
      return {owner:read(owner),input:read(input),label:owner.parentElement?.textContent};
    });
    expect(read('border-top-width')).toBe('0px');
    expect(control.owner.boxShadow!=='none'||control.owner.outline!=='none'||control.owner.border!=='0px').toBe(true);
    expect(JSON.stringify(control)).not.toMatch(/Required|Select a date|Choose file/);
    await writeFile(join(h.evidence,'ui01-creation-home-style.json'),JSON.stringify({wide,matched,control},null,2));
    await page.screenshot({path:join(h.evidence,'ui01-creation-home-wide.png')});
   }finally{await cdp.detach();}
   await page.setViewportSize({width:700,height:860});
   const narrow=await bounds();
   expect(narrow.left.y+narrow.left.height).toBeLessThan(narrow.right.y);
   await page.screenshot({path:join(h.evidence,'ui01-creation-home-narrow.png')});
   await page.setViewportSize({width:1165,height:900});
   const trigger=page.getByRole('button',{name:'新建开发订单',exact:true});
   await trigger.click();
   const types=page.getByRole('dialog',{name:'请选择创建类型'});
   await types.waitFor();
   expect(await types.getByRole('button',{name:/^(纯开发|已确认订单|预下单)$/}).allTextContents()).toEqual(['纯开发','已确认订单','预下单']);
   expect(await types.getByRole('button',{name:'进入建单',exact:true}).isDisabled()).toBe(true);
   await types.getByRole('button',{name:'纯开发',exact:true}).click();
   const disabledRush=types.getByRole('combobox',{name:/^急单/});
   expect(await disabledRush.isDisabled()).toBe(true);
   const disabled=await inspectCreationControl(page,`[id=${JSON.stringify(await disabledRush.getAttribute('id'))}]`);
   expect(disabled.native).toMatchObject({disabled:'true',focused:false});
   await writeFile(join(h.evidence,'ui01-astryx-disabled-control.json'),JSON.stringify(disabled,null,2));
   await types.getByRole('combobox',{name:/^衣类/}).click();
   await page.getByRole('option',{name:'下装',exact:true}).click();
   expect(await types.getByRole('button',{name:'进入建单',exact:true}).isDisabled()).toBe(true);
   expect(await page.getByRole('textbox',{name:'设计款号',exact:true}).count()).toBe(0);
   await types.getByRole('button',{name:'取消',exact:true}).click();
   await types.waitFor({state:'hidden'});
   expect(await trigger.evaluate(element=>element===document.activeElement)).toBe(true);
   const searched=page.waitForResponse(response=>{
    const url=new URL(response.url());
    return url.pathname.endsWith('/sources/drafts')&&url.searchParams.get('search')==='TEST-无草稿'&&response.ok();
   });
   await page.getByRole('textbox',{name:'搜索草稿款号',exact:true}).fill('TEST-无草稿');
   await searched;
   await page.goto(h.base+'/ui/digital-production?workspace=designer');
   const list=page.locator('.development-list-panel');
   await list.waitFor();
   expect(await list.getByRole('columnheader',{name:'款图 / 订单ID',exact:true}).count()).toBe(1);
   expect(await list.getByRole('columnheader',{name:'订单ID',exact:true}).count()).toBe(0);
   expect(await page.getByRole('heading',{name:'开发草稿箱',exact:true}).count()).toBe(0);
   expect(await page.getByRole('button',{name:'新建开发订单',exact:true}).count()).toBe(0);
   expect(await page.getByRole('columnheader',{name:'操作',exact:true}).count()).toBe(0);
  }finally{await tab.context.close();}
 });
 it('keeps explicit creation types and two local drafts separate through real workbench navigation as a designer',async()=>{
  const actor=h.f.people['sample-designer']!,entry='/ui/digital-production?workspace=designer&section=create';
  const tab=await h.open(actor.actorId,1165,{},entry),page=tab.page;
  const first='TEST-R1-PREORDER-'+randomUUID(),second='TEST-R1-DEVELOPMENT-'+randomUUID();
  const code=page.getByRole('textbox',{name:'设计款号',exact:true});
  try{
   await openNewWizard(page,'预下单');
   await code.fill(first);
   const material=page.locator('#development-materials .development-materials-inline');
   const images=page.locator('#development-images');
   const label=page.locator('#development-create-style');
   const check=page.getByRole('button',{name:'检查业务ID',exact:true});
   for(const width of [1165,1366,1440,1920]){
    await page.setViewportSize({width,height:900});
    const measurements=await Promise.all([images.boundingBox(),material.boundingBox(),label.boundingBox(),check.boundingBox()]);
    const [picture,table,input,button]=measurements;
    expect(picture&&table&&input&&button).toBeTruthy();
    expect(table!.y).toBeGreaterThan(picture!.y+picture!.height);
    expect(table!.x-picture!.x).toBeLessThan(40);
    expect(Math.abs((input!.y+input!.height/2)-(button!.y+button!.height/2))).toBeLessThan(3);
   }
   await page.setViewportSize({width:390,height:747});
   const rootFont=await page.evaluate(()=>{
    const size=parseFloat(getComputedStyle(document.documentElement).fontSize);
    document.documentElement.style.fontSize=(size*2)+'px';return size;
   });
   const saveDraft=page.getByRole('button',{name:'保存预下单备料资料',exact:true});
   await saveDraft.focus();
   const accessible=await saveDraft.evaluate(button=>({
    width:button.getBoundingClientRect().width,visible:button.scrollWidth<=button.clientWidth+1,
    pageFits:document.documentElement.scrollWidth<=innerWidth+1,focused:document.activeElement===button,
    rootFont:parseFloat(getComputedStyle(document.documentElement).fontSize),
    theme:!!button.closest('.dx-designer-astryx'),lang:document.documentElement.lang,
   }));
   expect(accessible).toMatchObject({visible:true,pageFits:true,focused:true,rootFont:rootFont*2,theme:true,lang:'zh-CN'});
   expect(accessible.width).toBeGreaterThan(0);
   await page.screenshot({path:join(h.evidence,'preorder-handovers-390-200pct.png'),fullPage:true});
   await page.evaluate(()=>document.documentElement.style.removeProperty('font-size'));
   await page.setViewportSize({width:1165,height:747});
   expect(await page.getByRole('group',{name:'附件分类'}).getByRole('button',{name:/菲林/}).count()).toBe(0);
   const firstView=new URL(page.url()).searchParams.get('creationDraft');
   expect(firstView).toMatch(/^[a-f0-9-]{36}$/);
   await page.getByRole('link',{name:'开发工作区',exact:true}).click();
   await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   await page.locator('.development-list-panel').waitFor();
   expect(await code.count()).toBe(0);
   await page.getByRole('link',{name:'创建开发单',exact:true}).click();
   await page.getByRole('heading',{name:'开发草稿箱',exact:true}).waitFor();
   expect(await code.count()).toBe(0);
   await openNewWizard(page,'纯开发');
   expect(await code.inputValue()).toBe('');
   await code.fill(second);
   const secondView=new URL(page.url()).searchParams.get('creationDraft');
   expect(secondView).not.toBe(firstView);
   await page.getByRole('button',{name:'返回列表',exact:true}).click();
   await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   const draftList=page.getByRole('region',{name:'开发草稿箱',exact:true}),draftSearch=page.getByRole('textbox',{name:'搜索草稿款号',exact:true});
   const firstDraft=draftList.getByRole('button',{name:`继续预下单草稿 · ${first}`,exact:true});
   const secondDraft=draftList.getByRole('button',{name:`继续纯开发草稿 · ${second}`,exact:true});
   await firstDraft.waitFor();await secondDraft.waitFor();
   expect(await page.locator('[aria-label="此标签页的草稿"]').count()).toBe(0);
   expect(await draftSearch.count()).toBe(1);
   const searched=page.waitForResponse(response=>{
    const url=new URL(response.url());return response.ok()&&url.pathname.endsWith('/sources/drafts')&&url.searchParams.get('search')===first;
   });
   await draftSearch.fill(first);await searched;
   await secondDraft.waitFor({state:'hidden'});
   expect(await firstDraft.isVisible()).toBe(true);
   await draftSearch.fill('');await secondDraft.waitFor();
   await firstDraft.click();
   expect(await code.inputValue()).toBe(first);
   expect(new URL(page.url()).searchParams.get('creationDraft')).toBe(firstView);
   await page.getByRole('button',{name:'返回列表',exact:true}).click();
   await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   await page.getByRole('button',{name:`继续纯开发草稿 · ${second}`,exact:true}).click();
   await page.reload();
   expect(await code.inputValue()).toBe(second);
   await page.getByRole('button',{name:'更换订单类型',exact:true}).click();
   await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   await chooseDevelopmentCreation(page,'已确认订单');
   expect(await code.inputValue()).toBe('');
   expect(await page.getByLabel('建单步骤').getByText('客户与交货',{exact:true}).count()).toBe(1);
   await page.getByRole('button',{name:'返回列表',exact:true}).click();
   await page.getByRole('button',{name:`继续纯开发草稿 · ${second}`,exact:true}).click();
   expect(await code.inputValue()).toBe(second);
   await page.goto(h.base+entry+'&creationDraft=wrong&creationDraft='+firstView);
   await page.getByText('草稿链接无效，请从草稿列表重新选择',{exact:true}).waitFor();
   expect(await code.count()).toBe(0);
   expect(h.requests.filter(row=>row.session===tab.session&&['POST','PUT'].includes(row.method)&&row.path.startsWith('/api/digital-production/sources'))).toEqual([]);
  }finally{await tab.context.close();}
 });
 it('initializes a new trouser draft and keeps a genuine browser storage failure actionable',async()=>{
  const actor=h.f.people['sample-designer']!,entry='/ui/digital-production?workspace=designer&section=create';
  const tab=await h.open(actor.actorId,1165,{},entry),page=tab.page;
  try{
   await openNewWizard(page,'纯开发','裤子');
   await page.getByRole('textbox',{name:'设计款号',exact:true}).fill('TEST-PANTS-CACHE-'+randomUUID());
   await wizardNext(page);
   await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).waitFor();
   const initialized=await expectDraftRows(page,DEVELOPMENT_MEASUREMENTS.裤子.length);
   expect(initialized.document.measurements.map(row=>row.name)).toEqual(DEVELOPMENT_MEASUREMENTS.裤子);
   await page.evaluate(()=>{
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
     if(this===sessionStorage&&key.startsWith('dx:development-creation:v1:'))throw new DOMException('TEST session store unavailable','QuotaExceededError');
     return write.call(this,key,value);
    };
    Object.defineProperty(window,'restoreDraftStorage',{value:()=>{Storage.prototype.setItem=write;}});
   });
   const section=page.locator('#development-sizes');
   if(!await section.isVisible())await page.locator('summary').filter({hasText:/^尺寸资料/}).click();
   const add=section.getByRole('button',{name:/^(?:＋\s*)?添加尺寸行$/});
   await add.click();
   const error=page.getByRole('alert').filter({hasText:'本页草稿未能保留'});
   await error.waitFor();
   const rows=section.getByRole('textbox',{name:/^尺寸项目 /});
   await rows.last().fill('测试保留的裤口');
   expect((await readLocalCreation(page))?.snapshot.measurementIds).toEqual(initialized.measurementIds);
   expect(h.requests.some(req=>req.session===tab.session&&['POST','PUT'].includes(req.method)&&req.path.includes('/sources'))).toBe(false);
   const retry=error.getByRole('button',{name:'重试保留本页资料',exact:true});
   await retry.click();
   expect(await error.isVisible()).toBe(true);
   await page.evaluate(()=>{const restore=Reflect.get(window,'restoreDraftStorage') as ()=>void;restore();});
   await retry.click();
   await error.waitFor({state:'hidden'});
   expect(await page.getByText('TEST session store unavailable',{exact:true}).count()).toBe(0);
   const retried=await expectDraftRows(page,initialized.measurementIds.length+1);
   expect(retried.measurementIds.slice(0,-1)).toEqual(initialized.measurementIds);
   expect(retried.document.measurements.at(-1)?.name).toBe('测试保留的裤口');
   // Older local drafts may have real rows but predate the initialization flag.
   // Restore that format from the same tab and keep the user's existing row IDs.
   await page.evaluate(()=>{
    const key=Object.keys(sessionStorage).find(key=>key.startsWith('dx:development-creation:v1:'))!;
    const stored=JSON.parse(sessionStorage.getItem(key)!);
    const current=stored.collectionVersion===1?stored.active:stored;
    delete current.snapshot.document.sizeTableInitialized;
    sessionStorage.setItem(key,JSON.stringify(stored));
   });
   await page.reload();
   await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).waitFor();
   const restored=await expectDraftRows(page,initialized.measurementIds.length+1);
   expect(restored.measurementIds).toEqual(retried.measurementIds);
   expect(restored.document.measurements).toEqual(retried.document.measurements);
   expect(restored.document.sizeTableInitialized).toBe(true);
   expect(h.requests.some(req=>req.session===tab.session&&['POST','PUT'].includes(req.method)&&req.path.includes('/sources'))).toBe(false);
  }finally{await tab.context.close();}
 });
 it('restores both garments after a real designer server save, including original values and an intentional deletion',async()=>{
  const actor=h.f.people['sample-designer']!,style='TEST-GARMENT-DRAFT-'+randomUUID(),entry='/ui/digital-production?workspace=designer&section=create';
  const first=await h.open(actor.actorId,1165,{},entry);
  async function openSizes(page:Page){
   await page.getByLabel('建单步骤').getByRole('heading',{name:'开发需求',exact:true}).waitFor();
   const section=page.locator('#development-sizes');
   await section.waitFor({state:'attached'});
   if(!await section.isVisible())await page.locator('summary').filter({hasText:/^尺寸资料/}).click();
   await section.waitFor();
   return section;
  }
  try{
   const page=first.page;
   await openNewWizard(page,'纯开发','上衣',true);
   await page.getByRole('textbox',{name:'设计款号',exact:true}).fill(style);
   await wizardNext(page);
   let table=await openSizes(page);
   const rows=table.getByRole('textbox',{name:/^尺寸项目 /});
   expect(await rows.evaluateAll(elements=>elements.map(element=>(element as HTMLInputElement).value))).toEqual(DEVELOPMENT_MEASUREMENTS.上衣);
   const originalIds=(await expectDraftRows(page,DEVELOPMENT_MEASUREMENTS.上衣.length)).measurementIds;
   await table.getByRole('button',{name:/^(?:＋\s*)?添加尺码列$/}).click();
   await table.getByRole('textbox',{name:'制作尺码列 1',exact:true}).fill('MT');
   await table.getByRole('textbox',{name:'衫长 MT',exact:true}).fill('62.5');
   await table.getByRole('button',{name:/^(?:＋\s*)?添加尺寸行$/}).click();
   await rows.last().fill('自定义袖口');
   await table.getByRole('textbox',{name:'自定义袖口 MT',exact:true}).fill('17.3');
   expect((await expectDraftRows(page,originalIds.length+1)).measurementIds.slice(0,-1)).toEqual(originalIds);
   await page.getByRole('button',{name:'上一步',exact:true}).click();
   await changeGarment(page,'裤子',false);
   expect(await page.getByRole('combobox',{name:/^衣类/}).innerText()).toContain('上装');
   await changeGarment(page,'裤子',true);
   await wizardNext(page);
   table=await openSizes(page);
   const pantsRows=table.getByRole('textbox',{name:/^尺寸项目 /});
   expect(await pantsRows.evaluateAll(elements=>elements.map(element=>(element as HTMLInputElement).value))).toEqual(DEVELOPMENT_MEASUREMENTS.裤子);
   const pantsIds=(await expectDraftRows(page,DEVELOPMENT_MEASUREMENTS.裤子.length)).measurementIds;
   await table.getByRole('button',{name:'删除尺寸行 1',exact:true}).click();
   await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   expect((await expectDraftRows(page,pantsIds.length-1)).measurementIds).toEqual(pantsIds.slice(1));
   const put=page.waitForResponse(response=>response.request().method()==='PUT'&&
    /\/sources\/[^/]+\/development$/.test(new URL(response.url()).pathname));
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const saved=await put;
   expect(saved.status(),await saved.text()).toBe(200);
   const {document:snapshot}=await saved.json();
   expect(snapshot).toMatchObject({template:'裤子',templateConfirmed:true,sizeTableInitialized:true,rush:true,sizes:[],customerOrderDraft:{wizardStep:2},
    alternateSizeDraft:{template:'上衣',sizes:['MT'],measurements:expect.arrayContaining([{name:'自定义袖口',values:['17.3']}])}});
   expect(snapshot.measurements.map((row:{name:string})=>row.name)).toEqual(DEVELOPMENT_MEASUREMENTS.裤子.slice(1));
  }finally{await first.context.close();}
  const resumed=await h.open(actor.actorId,1165,{},entry);
  try{
   const page=resumed.page;
   await page.getByRole('button',{name:style,exact:true}).click();
   let table=await openSizes(page);
   expect(await table.getByRole('textbox',{name:/^尺寸项目 /}).evaluateAll(elements=>elements.map(element=>(element as HTMLInputElement).value))).toEqual(DEVELOPMENT_MEASUREMENTS.裤子.slice(1));
   await page.getByRole('button',{name:'上一步',exact:true}).click();
   expect(await page.getByRole('combobox',{name:'急单',exact:true}).innerText()).toContain('是');
   await changeGarment(page,'上衣',true);
   await wizardNext(page);
   table=await openSizes(page);
   expect(await table.getByRole('textbox',{name:'制作尺码列 1',exact:true}).inputValue()).toBe('MT');
   expect(await table.getByRole('textbox',{name:'衫长 MT',exact:true}).inputValue()).toBe('62.5');
   expect(await table.getByRole('textbox',{name:'自定义袖口 MT',exact:true}).inputValue()).toBe('17.3');
   expect(h.requests.filter(request=>request.session===resumed.session&&['POST','PUT'].includes(request.method)&&request.path.includes('/sources'))).toEqual([]);
  }finally{await resumed.context.close();}
 });
 async function verifyCreationDetail(id:string,name:string,expected:Array<{label:string;at:string;target:string}>){
  const tab=await h.open(h.f.root.actorId,1165,{},'/ui/digital-cockpit?selected='+id);
  try{
   const page=tab.page;await page.setViewportSize({width:1165,height:747});
   const flow=page.getByRole('region',{name:'订单全流程'});await flow.waitFor();
   expect(await flow.locator('.cockpit-creation-events').count()).toBe(0);
   await page.locator('[data-identity-fact="created"] time').waitFor();
   const read=()=>page.evaluate(async id=>{
    const response=await fetch('/api/digital-production/journeys/'+encodeURIComponent(id)+'?view=cockpit');
    if(!response.ok)throw Error('Cannot verify original time facts: '+response.status);
    const value=await response.json();
    return {cockpitCreation:value.cockpitCreation,creationDetails:value.cockpitCreationDetails,supervision:value.supervision,fixedSchedule:value.fixedSchedule,visualProgress:value.visualProgress};
   },id);
   const before=await read(),nodes=page.getByRole('region',{name:'小流程明细'});
   for(const row of expected){
    const key=row.label==='创建纯开发'?'developmentCreatedAt':'orderCreatedAt';
    expect(before.cockpitCreation[key]).toBe(row.at);
   }
   const cardDate=page.locator('[data-identity-fact="created"] time');
   expect(await cardDate.getAttribute('datetime')).toBe(expected.at(-1)?.at);
   const identity=page.locator('[data-identity-fact="created"]');
   expect(await identity.getByText('创建人：',{exact:true}).count()).toBe(1);
   expect(await identity.locator('dd').last().innerText()).not.toMatch(/未记录|姓名未登记/);
   for(const entry of expected){
    const source=entry.label==='创建纯开发';
    const fact=before.creationDetails.find((detail:{subject:string})=>detail.subject===(source?'source':'order'));
    expect(fact.at).toBe(entry.at);
    const url=new URL(fact.record.url,page.url());
    expect(url.searchParams.get(source?'development':'instruction')).toBe(entry.target);
    if(source)expect(url.searchParams.get('round')).toBe('1');
   }
   // Only the original seven-stage view already has a creation stage. The
   // unchanged nine/eight view receives this same entry with its F3 grouping.
   if(!before.fixedSchedule?.framework){
    const currentHeading=page.getByRole('region',{name:'当前节点详情'}).getByRole('heading',{level:2});
    const priorHeading=await currentHeading.innerText();
    const creation=flow.getByRole('button',{name:'订单创建节点明细',exact:true});
    await creation.focus();await page.keyboard.press('Space');
    await creation.filter({visible:true}).waitFor();
    expect(await creation.getAttribute('aria-pressed')).toBe('true');
    expect(await currentHeading.innerText()).toBe(priorHeading);
    const records=nodes.locator('.cockpit-creation-records[aria-label="创建记录"]');
    const links=records.getByRole('link');
    expect(await links.allTextContents()).toEqual(expected.map(entry=>entry.label));
    for(const [index,entry] of expected.entries()){
     const source=entry.label==='创建纯开发',param=source?'development':'instruction';
     const outgoing=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(source?'/sources/'+entry.target+'/development':'/orders/'+entry.target+'/instruction')&&response.request().method()==='GET'&&response.ok());
     await links.nth(index).click();
     await page.waitForURL(url=>url.searchParams.get(param)===entry.target&&(!source||url.searchParams.get('round')==='1'));
     await outgoing;
     await page.getByRole('button',{name:'返回来源',exact:true}).click();
     await page.waitForURL(url=>url.searchParams.get('selected')===id&&url.searchParams.get('expanded')==='creation');
     await records.getByRole('link',{name:entry.label,exact:true}).waitFor();
     expect(await currentHeading.innerText()).toBe(priorHeading);
    }
   }
   await nodes.getByRole('button',{name:'本单全部节点',exact:true}).click();
   const removed=['创建产品开发','开发资料保存/发布','订购信息'];
   for(const label of removed)expect(await nodes.locator('.journey-node-toggle').filter({hasText:label}).count()).toBe(0);
   await nodes.getByRole('button',{name:/查看更多/}).click();
   const expanded=page.getByRole('dialog',{name:'全部节点明细'});await expanded.waitFor();
   for(const label of removed)expect(await expanded.locator('.journey-node-toggle').filter({hasText:label}).count()).toBe(0);
   await page.keyboard.press('Escape');await expanded.waitFor({state:'detached'});
   expect(await read()).toEqual(before);
   await page.screenshot({path:join(process.env.DX_COCKPIT_CREATION_EVIDENCE??h.evidence,'creation-flow-'+name+'.png')});
  }finally{await tab.context.close();}
 }
 it.each([['development','纯开发'],['certain_order','已确认订单'],['preorder','预下单']] as const)('restores %s parent intent, raw document/order input and original row identities with no command or writes',async(mode,label)=>{
  const before=Number((await h.db.query('SELECT count(*) FROM digital_production_sources')).rows[0].count),tab=await h.open(h.f.root.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());
   if(mode==='development'){
    await page.addInitScript(()=>Object.defineProperty(globalThis.crypto,'randomUUID',{value:undefined,configurable:true}));
    await page.reload();
    expect(await page.evaluate(()=>typeof globalThis.crypto.randomUUID)).toBe('undefined');
   }
   await openNewWizard(page,label);
   const style=page.locator('#development-create-style'),raw='  TEST pure '+mode+' raw  ';await style.fill(raw);
   const instructions=page.locator('#development-instructions');
   const text='  TEST 未提交制作说明 '+mode+'  ';await instructions.fill(text);
   let rowId:string|null=null;
   const step=page.locator('.development-creation-steps [aria-current="step"]');
   if(mode==='preorder'){
    expect(await page.getByLabel('尺寸模板',{exact:true}).count()).toBe(0);
    expect(await page.getByLabel('PO 1 颜色',{exact:true}).count()).toBe(0);
    await page.locator('#development-materials .development-material-inline-row').first().locator('input[id$="-quantity"]').fill('7.5米');
   }else{
    expect((await step.innerText()).trim()).toBe('开发单资料');
    expect(await page.locator('#development-sizes').count()).toBe(0);
    await wizardNext(page);
    expect(await step.innerText()).toContain('开发需求');
    rowId=await page.getByRole('textbox',{name:'尺寸项目 1',exact:true}).getAttribute('id');
    expect(rowId).toBeTruthy();
    if(mode==='certain_order'){
     await wizardNext(page);
     expect(await step.innerText()).toContain('客户与交货');
     await page.getByRole('textbox',{name:'PO 1 订购数量 1',exact:true}).fill('1.');
    }
   }
   const original=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('dx:development-creation:')).map(([,value])=>JSON.parse(value)));
   const wizardStep=mode==='preorder'?1:mode==='development'?2:3;
   expect(original).toHaveLength(1);expect(original[0]).toMatchObject({schemaVersion:1,phase:'draft',snapshot:{intent:mode==='development'?'development':'certain_order',preorder:mode==='preorder',wizardStep}});
   for(const field of ['sourceId','original','native','version','beforeVersion'])expect(original[0]).not.toHaveProperty(field);
   await page.reload();
   if(mode==='certain_order'){
    await step.waitFor();expect(await step.innerText()).toContain('客户与交货');
    const quantity=page.getByRole('textbox',{name:'PO 1 订购数量 1',exact:true});
    expect(await quantity.inputValue()).toBe('1.');
    await page.getByRole('button',{name:'提交并确认订单',exact:true}).click();
    await page.getByRole('alert').filter({hasText:/填写有误|请选择客户/}).waitFor();
    const validation=page.getByRole('dialog',{name:'提交并确认订单',exact:true});
    await validation.getByText(/填写有误|请选择客户/).waitFor();
    await validation.getByRole('button',{name:'关闭',exact:true}).click();
    await page.getByRole('button',{name:'上一步',exact:true}).click();
   }
   if(mode!=='preorder'){
    await step.waitFor();expect(await step.innerText()).toContain('开发需求');
    expect(await page.getByRole('textbox',{name:'尺寸项目 1',exact:true}).getAttribute('id')).toBe(rowId);
    await page.getByRole('button',{name:'上一步',exact:true}).click();
   }else expect(await page.locator('#development-materials .development-material-inline-row').first().locator('input[id$="-quantity"]').inputValue()).toBe('7.5米');
   await style.waitFor();expect(await style.inputValue()).toBe(raw);expect(await instructions.inputValue()).toBe(text);
   // Two original debounce periods must not turn hydration, quotes or other
   // readonly option refreshes into source/save/publish/confirm commands.
   await page.waitForTimeout(2700);const current=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('dx:development-creation:')).map(([,value])=>JSON.parse(value)));expect(current[0].viewId).toBe(original[0].viewId);expect(current[0].phase).toBe('draft');
   expect(h.requests.filter(row=>row.session===tab.session&&!['GET','HEAD'].includes(row.method)&&!row.path.includes('/notifications/'))).toEqual([]);expect(Number((await h.db.query('SELECT count(*) FROM digital_production_sources')).rows[0].count)).toBe(before);
   await page.screenshot({path:join(h.evidence,'pure-create-reload-'+mode+'.png'),fullPage:true});
  }catch(error){await writeFile(join(h.evidence,'pure-create-reload-'+mode+'-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it('discards ordinary drafts only for their owner or Root without deleting original evidence',async()=>{
  const actor=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true);
  const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),style='TEST-DRAFT-DISCARD-'+randomUUID();
  const input={developmentType:'头版' as const,designStyleNo:style,temporaryStyleNo:null,customerCode:null};
  const key=randomUUID(),{sourceId}=await identity.createSource(actor,input,key,true);
  const attachmentId=await h.f.image(actor);
  const saved=await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),files:[{attachmentId,kind:'款图'}]}},randomUUID());
  const crossDraft=await identity.createSource(actor,{...input,designStyleNo:style+'-ROOT'},randomUUID(),true);
  const foreign=await h.dedicated('sample_designer');
  const stranger=await h.open(foreign.id,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const denied=await stranger.context.request.delete(h.base+`/api/digital-production/sources/${crossDraft.sourceId}/draft`,
    {headers:{'idempotency-key':randomUUID()},data:{expectedVersion:0}});
   expect([403,404],await denied.text()).toContain(denied.status());
  }finally{await stranger.context.close();}
  const rootTab=await h.open(h.f.root.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   await rootTab.page.getByRole('button',{name:`删除草稿 ${style}-ROOT`,exact:true}).click();
   const deleting=rootTab.page.waitForResponse(response=>response.request().method()==='DELETE'&&new URL(response.url()).pathname.endsWith(`/sources/${crossDraft.sourceId}/draft`));
   await rootTab.page.getByRole('alertdialog',{name:'删除开发草稿',exact:true}).getByRole('button',{name:'删除',exact:true}).click();
   const deleted=await deleting;expect(deleted.status(),await deleted.text()).toBe(200);
   await rootTab.page.getByText('开发草稿已删除。',{exact:true}).waitFor();
   const evidence=(await h.db.query(`SELECT x.actor_id,e.actor_id AS audit_actor,e.after_state->>'ownerId' AS owner
     FROM digital_development_draft_discards x JOIN audit_events e ON e.id=x.audit_event_id WHERE x.source_id=$1`,[crossDraft.sourceId])).rows[0];
   expect(evidence).toEqual({actor_id:h.f.root.actorId,audit_actor:h.f.root.actorId,owner:actor.actorId});
  }finally{await rootTab.context.close();}
  await expect(identity.discardDevelopmentDraft(actor,sourceId,0,randomUUID())).rejects.toMatchObject({statusCode:409});
  const another=await identity.createSource(actor,{...input,designStyleNo:style+'-PUBLISHED'},randomUUID());
  await expect(identity.discardDevelopmentDraft(actor,another.sourceId,0,randomUUID())).rejects.toMatchObject({statusCode:409});
  const oldStyle=style+'-LEGACY-PREORDER',merch=h.f.people.merchandiser!,old=await identity.createSource(actor,{...input,designStyleNo:oldStyle,customerCode:'PD'},randomUUID(),true);
  const raw=initialDevelopmentDocument(),fabric={...raw.materials[0]!,materialId:randomUUID(),fabricType:'梭织' as const,name:'TEST 备料棉布',supplier:'TEST 布行',quantity:'100米',available:false};
  const preorder=await forms.save(actor,old.sourceId,{expectedVersion:0,document:{...raw,materials:[fabric],customerOrderDraft:{withOrder:true,stage:'preorder',order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:oldStyle,temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}]})}}},randomUUID());
  const readiness=new ProductionReadinessService(h.db),resource={kind:'source' as const,id:old.sourceId};
  await readiness.record(actor,resource,{kind:'design_handover',scopeRef:'whole',expectedVersion:0,state:'ready',occurredAt:new Date().toISOString(),note:'TEST 真交接',quantities:[],evidenceIds:[],sourceDocumentVersion:preorder.version,recipientId:merch.actorId},randomUUID());
  const invested=await readiness.record(merch,resource,{kind:'material_investment',scopeRef:'whole',expectedVersion:0,state:'ready',occurredAt:new Date().toISOString(),note:'TEST 真投料',quantities:[{lineId:null,materialId:fabric.materialId,name:fabric.name,quantity:100,unit:'米'}],evidenceIds:[],sourceDocumentVersion:null,recipientId:null},randomUUID());
  expect(invested.facts.find(fact=>fact.kind==='material_investment')).toMatchObject({state:'ready',valid:true});
  await expect(identity.discardDevelopmentDraft(actor,old.sourceId,preorder.version,randomUUID())).rejects.toMatchObject({statusCode:409});
  const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create'),page=tab.page;
  try{
   const open=page.getByRole('button',{name:style,exact:true}),remove=page.getByRole('button',{name:`删除草稿 ${style}`,exact:true});
   await open.waitFor();
   expect(await page.getByRole('button',{name:`删除草稿 ${oldStyle}`,exact:true}).count()).toBe(0);
   // Lose only the browser acknowledgement, not the actual signed DELETE.
   const path=`/api/digital-production/sources/${sourceId}/draft`,keys:string[]=[];
   await page.route('**'+path,async route=>{
    keys.push(route.request().headers()['idempotency-key']!);
    const response=await route.fetch();expect(response.status(),await response.text()).toBe(200);
    if(keys.length===1)await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_DISCARD_ACK_LOST',message:'TEST 原删除回执丢失'}})});
    else await route.fulfill({response});
   });
   const confirmDiscard=async()=>{
    await remove.click();
    await page.getByRole('alertdialog',{name:'删除开发草稿',exact:true}).getByRole('button',{name:'删除',exact:true}).click();
   };
   await confirmDiscard();
   await page.getByText('删除结果待核对，请刷新或重试原草稿删除。',{exact:true}).waitFor();
   expect(await open.isVisible()).toBe(true);
   await confirmDiscard();
   await page.getByText('开发草稿已删除。',{exact:true}).waitFor();
   await open.waitFor({state:'hidden'});
   expect(keys).toHaveLength(2);expect(keys[0]).toBe(keys[1]);
   expect((await h.db.query('SELECT source_id,draft_version FROM digital_development_draft_discards WHERE source_id=$1',[sourceId])).rows).toEqual([{source_id:sourceId,draft_version:saved.version}]);
   expect((await h.db.query('SELECT id FROM audit_events WHERE entity_id=$1 AND action=$2',[sourceId,'digital_development_draft_discarded'])).rowCount).toBe(1);
   expect((await h.db.query('SELECT source_id FROM digital_design_code_registry WHERE source_id=$1',[sourceId])).rowCount).toBe(1);
   expect((await h.db.query('SELECT attachment_id FROM digital_development_attachment_bindings WHERE source_id=$1',[sourceId])).rows).toEqual([{attachment_id:attachmentId}]);
   expect((await h.db.query('SELECT version FROM digital_development_documents WHERE source_id=$1',[sourceId])).rows).toEqual([{version:saved.version}]);
   await expect(forms.read(actor,sourceId)).rejects.toMatchObject({statusCode:404});
   const attemptDelete=(target:string,expectedVersion:number)=>page.evaluate(async({target,expectedVersion,key})=>{
    const response=await fetch(`/api/digital-production/sources/${target}/draft`,{method:'DELETE',headers:{'content-type':'application/json','idempotency-key':key},body:JSON.stringify({expectedVersion})});
    return {status:response.status,body:await response.text()};
   },{target,expectedVersion,key:randomUUID()});
   const racing=await identity.createSource(actor,{...input,designStyleNo:style+'-RACE'},randomUUID(),true);
   // This direct transaction fixture needs the same persisted capabilities as
   // the signed web actor. It does not grant another role or elevate to Root.
   const capabilities=(await h.db.query<{capability:string}>(`SELECT DISTINCT c.capability FROM user_role_assignments a
    JOIN role_capabilities c USING(role_code) WHERE a.user_id=$1 AND a.revoked_at IS NULL`,[actor.actorId])).rows;
   const publishActor={...actor,authorizationCapabilities:capabilities.map(row=>row.capability)};
   const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const {version:priceVersion}=await new PatternRoomPriceService(h.db).quote(publishActor,'category',category.price_id);
   const raceDraft=await forms.save(actor,racing.sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,patternCategoryId:category.price_id,
    files:[{attachmentId:await h.f.image(actor),kind:'款图'}]}},randomUUID());
   const publisher=await h.db.connect();let racingDelete:ReturnType<typeof attemptDelete>|undefined;
   try{
    await publisher.query('BEGIN');
    const processId=(await publisher.query('SELECT pg_backend_pid() AS id')).rows[0]!.id;
    const published=await forms.inTransaction(publisher).publish(publishActor,racing.sourceId,raceDraft.version,randomUUID(),{categoryId:category.price_id,priceVersion});
    expect(published.status).toBe('published');
    racingDelete=attemptDelete(racing.sourceId,raceDraft.version);
    await expect.poll(async()=>Boolean((await h.db.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
      WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting`,[processId])).rows[0]?.waiting),{timeout:8000}).toBe(true);
    await publisher.query('COMMIT');
    const conflict=await racingDelete;expect(conflict.status,conflict.body).toBe(409);
    expect((await forms.read(actor,racing.sourceId)).status).toBe('published');
   }finally{await publisher.query('ROLLBACK');publisher.release();if(racingDelete)await Promise.allSettled([racingDelete]);}
   const revokeDraft=await identity.createSource(actor,{...input,designStyleNo:style+'-REVOKED'},randomUUID(),true);
   const assignment=(await h.db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='sample_designer' AND revoked_at IS NULL",[actor.actorId])).rows[0]!;
   await h.f.access.revokeRole(h.f.root,assignment.assignment_id,'TEST 同一登录会话撤销设计师权限');
   try{
    const forbidden=await attemptDelete(revokeDraft.sourceId,0);
    expect([401,403,404],forbidden.body).toContain(forbidden.status);
   }finally{await h.f.access.assignRole(h.f.root,{userId:actor.actorId,roleCode:'sample_designer',reason:'TEST 恢复后续独立夹具资格'});}
   expect((await h.db.query('SELECT source_id FROM digital_development_draft_discards WHERE source_id=ANY($1::uuid[])',[[racing.sourceId,revokeDraft.sourceId]])).rowCount).toBe(0);
  }finally{await page.unrouteAll({behavior:'wait'});await tab.context.close();}
 });
 it('reuses the acknowledged source and current version when reopening a saved creation draft in the same tab and after reload',async()=>{
  const tab=await h.open(h.f.root.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create'),style='TEST-CREATION-SAVE-'+randomUUID();
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());await openNewWizard(page);await page.getByRole('textbox',{name:'设计款号',exact:true}).fill(style);
   await page.reload();await page.getByRole('textbox',{name:'设计款号',exact:true}).waitFor();
   const save=page.getByRole('button',{name:'保存开发资料草稿',exact:true}),saved=page.waitForResponse(response=>/\/sources\/[^/]+\/development$/.test(new URL(response.url()).pathname)&&response.request().method()==='PUT');
   await save.click();const reply=await saved;expect(reply.status(),await reply.text()).toBe(200);const sheet=await reply.json();
   await expect.poll(async()=>{const records=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('dx:development-creation:')).map(([,value])=>JSON.parse(value)));return records[0]?.phase;}).toBe('bound');
   const created=h.requests.filter(row=>row.session===tab.session&&row.path==='/api/digital-production/sources/drafts'&&row.method==='POST');expect(created).toHaveLength(1);
   expect((await h.db.query('SELECT source_id FROM digital_production_sources WHERE design_style_no=$1',[style])).rows).toEqual([{source_id:sheet.sourceId}]);
   const boundPath=`/api/digital-production/sources/${sheet.sourceId}/development`,countPuts=()=>h.requests.filter(row=>row.session===tab.session&&row.path===boundPath&&row.method==='PUT').length;
   const reopen=async()=>{await page.getByRole('button',{name:'返回列表',exact:true}).click();
    await page.getByRole('heading',{name:'开发草稿箱',exact:true}).waitFor();
    await page.getByRole('button',{name:style,exact:true}).click();
   };
   for(const [index,reload]of [false,true,false].entries()){
    if(reload)await page.reload();else await reopen();
    const field=page.getByRole('textbox',{name:'设计款号',exact:true});await field.waitFor();expect(await field.inputValue()).toBe(style);
    if(reload)await page.waitForTimeout(2700);
    const version=index+1;expect(countPuts()).toBe(version);
    const instructions=page.locator('#development-instructions'),details=instructions.locator('xpath=ancestor::details[1]');if(await details.count()&&!await details.evaluate(node=>(node as HTMLDetailsElement).open))await details.locator('summary').first().click();
    const text=`TEST explicit save after reopen ${version}`;await instructions.fill(text);
    const savedAgain=page.waitForResponse(response=>new URL(response.url()).pathname===boundPath&&response.request().method()==='PUT');await save.click();
    const result=await savedAgain;expect(result.status(),await result.text()).toBe(200);expect(result.request().postDataJSON().expectedVersion).toBe(version);
    expect((await h.db.query('SELECT version,document FROM digital_development_documents WHERE source_id=$1',[sheet.sourceId])).rows[0]).toMatchObject({version:version+1,document:{instructions:text}});
   }
   const unsaved=page.locator('#development-instructions'),section=unsaved.locator('xpath=ancestor::details[1]');
   if(await section.count()&&!await section.evaluate(node=>(node as HTMLDetailsElement).open))await section.locator('summary').first().click();
   await unsaved.fill('TEST unsaved input survives conflict');
   await page.getByRole('button',{name:'返回列表',exact:true}).click();
   await page.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click();
   const service=new DigitalDevelopmentService(h.db,true,h.patternOrders),latest=await service.read(h.f.root,sheet.sourceId);
   await service.save(h.f.root,sheet.sourceId,{expectedVersion:latest.version,document:{...latest.document!,instructions:'TEST newer authorized edit'}},randomUUID());
   await page.getByRole('region',{name:'开发草稿箱',exact:true}).getByRole('button',{name:style,exact:true}).click();
   await page.getByRole('alert').filter({hasText:'原开发档案版本已变化'}).waitFor();expect(await save.count()).toBe(0);expect(countPuts()).toBe(4);
   expect(h.requests.filter(row=>row.session===tab.session&&row.path==='/api/digital-production/sources/drafts'&&row.method==='POST')).toHaveLength(1);
   expect((await h.db.query('SELECT version,document FROM digital_development_documents WHERE source_id=$1',[sheet.sourceId])).rows[0]).toMatchObject({version:5,document:{instructions:'TEST newer authorized edit'}});
  }catch(error){await writeFile(join(h.evidence,'explicit-save-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it('restores a saved wizard step in a separate signed session without publishing or reserving again',async()=>{
  const designer=h.f.people['sample-designer']!,style='TEST-WIZARD-PROGRESS-'+randomUUID();
  const url='/ui/digital-production?workspace=designer&section=create';
  const start=await h.open(designer.actorId,1165,{},url);
  let sourceId:string;
  try{
   const page=start.page;
   await openNewWizard(page,'已确认订单','裤子',true);
   const rail=page.getByRole('list',{name:'建单进度',exact:true});
   const firstStep=rail.getByRole('button',{name:/开发单资料/}),orderStep=rail.getByRole('button',{name:/客户与交货/});
   expect(await orderStep.isDisabled()).toBe(true);
   const styleField=page.getByRole('textbox',{name:'设计款号',exact:true});
   await styleField.fill(style);
   await wizardNext(page);
   await wizardNext(page);
   await page.getByRole('textbox',{name:'PO 1 颜色',exact:true}).fill('TEST 蓝');
   await firstStep.press('Enter');
   await styleField.fill('');
   await orderStep.click();
   const missing=page.getByRole('dialog',{name:'下一步',exact:true});
   await missing.getByText('缺项 · 请填写设计款号',{exact:true}).waitFor();
   expect(await rail.locator('[aria-current="step"]').innerText()).toContain('开发单资料');
   await missing.getByRole('button',{name:'关闭',exact:true}).click();
   await styleField.fill(style);
   await orderStep.click();
   expect(await page.getByRole('textbox',{name:'PO 1 颜色',exact:true}).inputValue()).toBe('TEST 蓝');
   const receipt=page.waitForResponse(response=>/\/sources\/[^/]+\/development$/.test(new URL(response.url()).pathname)&&response.request().method()==='PUT');
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const response=await receipt;
   expect(response.status(),await response.text()).toBe(200);
   const draft=await response.json();
   sourceId=draft.sourceId;
   expect(draft).toMatchObject({status:'draft',publishedAt:null,productionOrderId:null,version:1,document:{
    template:'裤子',templateConfirmed:true,sizeTableInitialized:true,rush:true,sizes:['M'],
    measurements:DEVELOPMENT_MEASUREMENTS.裤子.map(name=>({name,values:['']})),
    customerOrderDraft:{withOrder:true,stage:'formal',wizardStep:3,order:{lines:[expect.objectContaining({color:'TEST 蓝'})]}},
   }});
  }finally{await start.context.close();}
  const resumed=await h.open(designer.actorId,1165,{},url);
  let releaseCalendar!:()=>void;
  const calendarHeld=new Promise<void>(resolve=>{releaseCalendar=resolve;});
  try{
   const page=resumed.page,step=page.locator('.development-creation-steps [aria-current="step"]');
   const optionsPath=`/api/digital-production/options?sourceId=${sourceId!}`;
   await page.route('**'+optionsPath,async route=>{await calendarHeld;await route.continue();});
   await page.getByRole('button',{name:style,exact:true}).click();
   expect(await step.innerText()).toContain('客户与交货');
   const poDate=page.locator('#development-po-date-1');
   expect(await poDate.getAttribute('min')).toBeNull();
   expect(await poDate.inputValue()).toBe('');
   const calendar=page.waitForResponse(response=>response.url().endsWith(optionsPath)&&response.ok());
   releaseCalendar();
   const {minimumInitialCustomerDate}=await (await calendar).json();
   await expect.poll(()=>poDate.getAttribute('min')).toBe(minimumInitialCustomerDate);
   expect(await poDate.inputValue()).toBe('');
   expect(await page.getByRole('textbox',{name:'PO 1 颜色',exact:true}).inputValue()).toBe('TEST 蓝');
   expect(await page.getByRole('dialog',{name:'请选择创建类型'}).count()).toBe(0);
   await page.getByRole('button',{name:'上一步',exact:true}).click();
   expect(await step.innerText()).toContain('开发需求');
   expect(h.requests.filter(row=>row.session===resumed.session&&['POST','PUT'].includes(row.method)&&row.path.includes('/sources'))).toEqual([]);
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId!})).toBeNull();
   expect((await h.db.query('SELECT version FROM digital_development_documents WHERE source_id=$1',[sourceId!])).rows).toEqual([{version:1}]);
  }finally{releaseCalendar();await resumed.context.close();}
  const direct=await h.open(designer.actorId,1165,{},'/ui/digital-production?development='+sourceId!);
  try{
   const step=direct.page.locator('.development-creation-steps [aria-current="step"]');
   expect(await step.innerText()).toContain('客户与交货');
   expect(await direct.page.getByRole('textbox',{name:'PO 1 颜色',exact:true}).inputValue()).toBe('TEST 蓝');
   expect(h.requests.filter(row=>row.session===direct.session&&['POST','PUT'].includes(row.method)&&row.path.includes('/sources'))).toEqual([]);
  }finally{await direct.context.close();}
 });
 it.each([['上衣',8,12],['裤子',6,10]] as const)('keeps the complete %s long sheet when locating, editing and reopening a hidden material',async(template,fabricCount,accessoryCount)=>{
  const actor=h.f.people['sample-designer']!,style='TEST-V7-LONG-'+randomUUID(),kind='digital-production?workspace=designer&section=create';
  const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const {sourceId}=await identity.createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const garment=initialDevelopmentDocument();
  const materials=Array.from({length:fabricCount+accessoryCount},(_,index)=>({
   ...garment.materials[0]!,materialId:randomUUID(),category:index<fabricCount?'主布' as const:'辅料' as const,...(index<fabricCount?{fabricType:'梭织' as const}:{}),
   label:'材料 '+(index+1),name:'TEST面辅料 '+(index+1),width:'150 cm',composition:'棉',supplier:index===fabricCount-1?'':'布行',
   color:'米白',garmentColor:'藏青',part:'前幅',quantity:'20',quantityUnit:'米',
  }));
  const bad=materials[fabricCount-1]!,sizes=template==='上衣'?['M','L','XL','2XL']:['S','M','L','XL','2XL'];
  const sewingRows=(template==='上衣'?['藏青','黄']:['藏青','米白','灰']).map((color,i)=>({rowId:randomUUID(),color,size:sizes[i]!,quantity:1}));
  const making=sizes.map((_,i)=>i<sewingRows.length?1:0);
  const files=await Promise.all(Array.from({length:6},async(_,index)=>({
   attachmentId:await h.f.image(actor),kind:index===0?'款图' as const:'局部图' as const,
  })));
  const order=InitialCustomerOrderDraftSchema.parse({
   customerCode:'PD',productGroup:'男装',salesYear:2026,salesSeries:'P01',requiresColorMatching:false,
   designStyleNo:style,orderDate:'2026-11-19',temporaryStyleNo:null,contractDeliveryDate:null,
   lines:[{formalPoNo:style+'-1',color:'藏青',deliveryDate:null,customerDeliveryDate:'2027-03-16',sizes:[{size:'M',quantity:'2'}]},
    {formalPoNo:style+'-2',color:'米白',deliveryDate:null,customerDeliveryDate:'2027-03-22',sizes:[{size:'XL',quantity:'3'}]}],
  });
  const before=await forms.save(actor,sourceId,{expectedVersion:0,document:{
   ...garment,template,quantity:sewingRows.length,sizes,sizeQuantities:making,
   measurements:DEVELOPMENT_MEASUREMENTS[template].map((name,index)=>({name,values:sizes.map((_,column)=>String((index+1)*10+column))})),
   materials:materials.map(row=>row.materialId===bad.materialId?{...row,sampleAttachmentId:files[1]!.attachmentId}:row),
   files,interlining:'朴料',placketInterlining:'门筒朴',sewingThread:'车缝线',buttonholeThread:'纽门线',stitchDensity:'12针',
   washing:'内洗',washingMethod:'原洗水要求',ironing:'整烫',packaging:'包装',mainLabel:true,mainLabelMethod:'主唛车法',sizeLabel:true,careLabel:true,
   workbenchSheet:{version:1,styleName:'长表测试',brand:'原品牌',gender:'男装',boardType:'产前版',processingSelected:true,referenceNote:'原参考备注',
    sewingRows},
   customerOrderDraft:{withOrder:true,stage:'formal',order,wizardStep:1},
  }},randomUUID());
  const tab=await h.open(actor.actorId,1165,{},'/ui/'+kind);
  try{
   const page=tab.page;
   await page.getByRole('button',{name:style,exact:true}).click();
   const docs=page.getByRole('heading',{name:'开发单资料',exact:true});
   await docs.waitFor();
   expect(await page.getByRole('searchbox',{name:'查找字段'}).count()).toBe(0);
   await changeGarment(page,template,true);
   const designCode=page.getByRole('textbox',{name:'设计款号',exact:true});
   const quantity=page.getByRole('spinbutton',{name:'第 1 行 件数',exact:true});
   const materials=page.locator('#development-materials .development-material-inline-row');
   for(const [width,height] of [[1165,747],[1440,900]] as const){
    await page.setViewportSize({width,height});
    expect(await designCode.evaluate(input=>[getComputedStyle(input).borderTopWidth,getComputedStyle(input.parentElement!).borderTopWidth])).toEqual(['0px','1px']);
    expect(await materials.count()).toBe(fabricCount+accessoryCount);
    expect(await materials.last().getByRole('textbox',{name:/品名/}).isVisible()).toBe(true);
    await page.screenshot({path:join(h.evidence,`c1-order-sheet-${template}-${width}.png`),fullPage:true});
   }
   await page.setViewportSize({width:1165,height:747});
   expect(await quantity.count()).toBe(0);
   const firstRow=page.locator('#development-'+bad.materialId+'-supplier');
   expect(await firstRow.count()).toBe(1);
   const next=page.getByRole('button',{name:'下一步',exact:true});
   await next.click();
   const validation=page.getByRole('dialog',{name:'下一步',exact:true});
   await validation.getByRole('button',{name:/^去填写 .*供应方/}).click();
   await validation.waitFor({state:'hidden'});
   await expect.poll(()=>firstRow.evaluate(el=>document.activeElement===el)).toBe(true);
   await firstRow.fill('补齐供应商');
   expect(await page.getByRole('combobox',{name:bad.label+' 实样图片',exact:true}).count()).toBe(0);
   await wizardNext(page);
   expect(await quantity.evaluate((input:HTMLInputElement)=>{
    const field=input.getBoundingClientRect(),cell=input.closest('td')!.getBoundingClientRect();
    return {frame:getComputedStyle(input).borderTopWidth,inside:field.left>=cell.left&&field.right<=cell.right+1,min:input.min,max:input.max};
   })).toEqual({frame:'1px',inside:true,min:'1',max:'100000'});
   expect(await page.getByRole('textbox',{name:/^针距/}).inputValue()).toBe('12针');
   await wizardNext(page);
   expect(await page.getByLabel('尺码列 1',{exact:true}).inputValue()).toBe('M');
   expect(await page.getByLabel('PO 2 尺码 1',{exact:true}).inputValue()).toBe('XL');
   expect(await page.locator('#development-po-date-2').inputValue()).toBe('2027-03-22');
   const saved=page.waitForResponse(response=>response.url().endsWith('/sources/'+sourceId+'/development')&&response.request().method()==='PUT');
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const response=await saved;expect(response.status(),await response.text()).toBe(200);
   const after=await response.json();
   const {materials:originalMaterials,customerOrderDraft:prevOrder,patternCategoryId,...originalSheet}=before.document!;
   const {materials:updatedMaterials,customerOrderDraft:nextOrder,patternCategoryId:chosenCategory,...updatedSheet}=after.document;
   expect(patternCategoryId).toBeFalsy();
   expect(updatedSheet).toEqual({...originalSheet,templateConfirmed:true,sizeTableInitialized:true});
   expect(chosenCategory).toBeTruthy();
   const expectedLines=prevOrder!.order!.lines.map(({deliveryDate,...line})=>{
    expect(deliveryDate).toBeNull();
    return line;
   });
   expect(nextOrder).toEqual({...prevOrder,order:{...prevOrder!.order,lines:expectedLines},wizardStep:3});
   expect(originalMaterials.find(row=>row.materialId===bad.materialId)?.sampleAttachmentId).toBe(files[1]!.attachmentId);
   expect(updatedMaterials).toEqual(originalMaterials.map(row=>row.materialId===bad.materialId?{...row,supplier:'补齐供应商'}:row));
   expect(after.document.materials).toHaveLength(fabricCount+accessoryCount);
   await page.reload();
   expect(await page.getByLabel('PO 2 尺码 1',{exact:true}).inputValue()).toBe('XL');
   expect(await page.locator('#development-po-date-2').inputValue()).toBe('2027-03-22');
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
  }finally{await tab.context.close();}
 });
 it('uses one responsive creation craft card and publishes only the selected stations and their original boards',async()=>{
  const actor=h.f.people['sample-designer']!,style='TEST-CRAFT-ONE-CARD-'+randomUUID();
  const standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:true,percent:70}};
  const special=await new SpecialCraftLibraryService(h.db).save(h.f.root,{id:null,expectedVersion:0,definition:{
   name:'TEST 长名称定位激光特殊工艺',enabled:true,development:standard,bulk:standard,
  }},randomUUID());
  const tab=await h.open(actor.actorId,1440,{},'/ui/digital-production?workspace=designer&section=create');
  const page=tab.page,card=page.getByRole('group',{name:'工艺',exact:true});
  const needs=card.getByRole('group',{name:/^是否需要加工工艺/});
  const specialToggle=card.getByRole('group',{name:'特殊工艺',exact:true});
  const specialPicker=card.getByRole('combobox',{name:'选择具体特殊工艺',exact:true});
  const printing=card.getByRole('checkbox',{name:'印花',exact:true}),embroidery=card.getByRole('checkbox',{name:'绣花',exact:true});
  const order=card.getByRole('group',{name:'工艺顺序',exact:true}),mainSubmit=page.getByRole('button',{name:'提交开发单',exact:true});
  const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  let sourceId='';
  const save=async()=>{
   const reply=page.waitForResponse(r=>r.request().method()==='PUT'&&/\/sources\/[^/]+\/development$/.test(new URL(r.url()).pathname));
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const response=await reply;expect(response.status(),await response.text()).toBe(200);
   const saved=await response.json() as Awaited<ReturnType<DigitalDevelopmentService['read']>>;
   expect(saved.sourceId).toBe(sourceId||saved.sourceId);
   sourceId=saved.sourceId;
   await page.getByText(/^开发资料与订购草稿已保存/).waitFor();
   return saved.document!;
  };
  const snap=async(state:string)=>{
   for(const width of [1440,1024,390]){
    await page.setViewportSize({width,height:width===390?1180:900});
    const measurements=await card.evaluate(el=>{
     const box=(node:Element)=>{const r=node.getBoundingClientRect();return {x:r.left,end:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
     const css=getComputedStyle(el),p=el.parentElement!,pcss=getComputedStyle(p),pb=box(p),inner=box(el);
     const n=(item:string)=>parseFloat(item);
     const pairs=[...el.querySelectorAll('.development-creation-craft-row')].flatMap(row=>{
      const pair=row.querySelector('.development-craft-pair');return pair?[{row:box(row),label:box(row.firstElementChild!),pair:box(pair),items:[...pair.children].map(box)}]:[];
     });
     const station=[...el.querySelectorAll('.development-creation-craft-station')].map(box);
     const special=el.querySelector('.development-craft-library-row .development-craft-selector');
     const indicators=[...el.querySelectorAll('.astryx-checkbox-indicator')].map(box);
     return {special:special?box(special):null,indicators,inner,parent:{left:pb.x+n(pcss.borderLeftWidth)+n(pcss.paddingLeft),right:pb.end-n(pcss.borderRightWidth)-n(pcss.paddingRight)},
      available:el.clientWidth-n(css.paddingLeft)-n(css.paddingRight),overflows:el.scrollWidth>el.clientWidth+1,wholePage:document.documentElement.scrollWidth<=innerWidth+1,pairs,station};
    });
    const near=(a:number,b:number)=>expect(Math.abs(a-b)).toBeLessThanOrEqual(2);
    near(measurements.inner.x,measurements.parent.left);near(measurements.inner.end,measurements.parent.right);
    expect(measurements.overflows).toBe(false);expect(measurements.wholePage).toBe(true);
    expect(measurements.pairs).toHaveLength(state==='default'||state==='none'?1:3);
    for(const {row,label,pair,items} of measurements.pairs){
     expect(items).toHaveLength(2);
     near(items[0]!.width,items[1]!.width);near(items[0]!.height,items[1]!.height);
     near(items[1]!.x-items[0]!.end,12);
     expect(items.every(item=>item.height>=40)).toBe(true);
     near(pair.end,row.end);near(pair.x,measurements.pairs[0]!.pair.x);
     if(measurements.available>=640){near(label.width,160);near(pair.x-label.end,12);}
     else {near(label.x,pair.x);near(pair.top-label.bottom,12);}
    }
    for(const glyph of measurements.indicators){near(glyph.width,18);near(glyph.height,18);}
    if(measurements.special){
     near(measurements.special.height,measurements.pairs[0]!.items[0]!.height);
     near(measurements.special.x,measurements.pairs[0]!.pair.x);
    }
    const [a,b]=measurements.station;
    if(a&&b){near(a.width,b.width);if(measurements.available>=640){near(a.top,b.top);near(b.x-a.end,12);}else{near(a.x,b.x);near(b.top-a.bottom,12);}}
    const evidenceDir=join(process.env.M01_SETTINGS_NATIVE_EVIDENCE??h.evidence,'craft-card');
    await mkdir(evidenceDir,{recursive:true});
    await writeFile(join(evidenceDir,`craft-${state}-${width}.json`),JSON.stringify(measurements,null,2));
    await card.screenshot({path:join(evidenceDir,`craft-${state}-${width}.png`),animations:'disabled'});
   }
   await page.setViewportSize({width:1440,height:900});
  };
  try{
   await openNewWizard(page,'纯开发');
   await page.getByRole('textbox',{name:'设计款号',exact:true}).fill(style);
   await fillOriginalFabricWidthSample(page,'主布','150 cm');
   const contrast=await fillOriginalFabricWidthSample(page,'配布','');
   const composition=contrast.locator('input[id$="-composition"]');
   await composition.clear();
   await fillRequiredWorkbenchSheet(page);
   await page.getByRole('button',{name:'下一步',exact:true}).click();
   const missingComposition=page.getByRole('dialog',{name:'下一步',exact:true});
   await missingComposition.getByText(/缺少成分/).first().waitFor();
   expect(await missingComposition.getByText(/缺少幅宽/).count()).toBe(0);
   await page.keyboard.press('Escape');
   await missingComposition.waitFor({state:'hidden'});
   await composition.fill('棉');
   await wizardNext(page);
   await card.waitFor();
   expect(await needs.getByRole('button',{pressed:true}).count()).toBe(0);
   expect(await printing.count()).toBe(0);
   await snap('default');
   await needs.getByRole('button',{name:'不需要',exact:true}).focus();
   await page.keyboard.press('Tab');
   await expect.poll(()=>needs.getByRole('button',{name:'需要',exact:true}).evaluate(el=>document.activeElement===el&&el.matches(':focus-visible'))).toBe(true);
   await page.keyboard.press('Enter');
   const required='请选择至少一道加工工艺';
   await card.getByText(required,{exact:true}).waitFor();
   const before=h.requests.length;
   await mainSubmit.click();
   const modal=page.getByRole('dialog',{name:'提交开发单',exact:true});
   await modal.getByText(new RegExp(required)).waitFor();
   expect(h.requests.slice(before).some(r=>r.method==='POST'&&r.path.endsWith('/development/publish'))).toBe(false);
   await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});
   const incomplete=await save();
   expect(incomplete).toMatchObject({craft:'无',workbenchSheet:{processingSelected:false}});
   expect(incomplete.materials.filter(item=>item.name.startsWith('TEST 幅宽')).map(item=>item.width)).toEqual(['150 cm','']);
   expect(incomplete.craftSteps??[]).toEqual([]);
   await page.getByRole('button',{name:'返回列表',exact:true}).click();
   await page.getByRole('region',{name:'开发草稿箱',exact:true}).getByRole('button',{name:style,exact:true}).click();
   await card.getByText(required,{exact:true}).waitFor();
   expect(await needs.getByRole('button',{name:'不需要',exact:true}).getAttribute('aria-pressed')).toBe('false');
   await needs.getByRole('button',{name:'不需要',exact:true}).click();
   await snap('none');
   expect(await save()).toMatchObject({craft:'无',craftSteps:[],workbenchSheet:{processingSelected:true}});

   await needs.getByRole('button',{name:'需要',exact:true}).click();
   await specialToggle.getByRole('button',{name:'有',exact:true}).click();
   await card.getByText('请选择具体特殊工艺',{exact:true}).waitFor();
   const addSpecial=async()=>{await specialPicker.press('Enter');await page.getByRole('option',{name:special.definition.name,exact:true}).click();};
   await addSpecial();
   expect(await order.count()).toBe(0);
   expect(await save()).toMatchObject({craft:'特殊工艺',craftSteps:[{craftKind:'special',sequence:1,specialCraft:{id:special.id,version:special.version}}]});
   await specialToggle.getByRole('button',{name:'无',exact:true}).click();
   await printing.check();
   expect(await specialPicker.count()).toBe(0);expect(await order.count()).toBe(0);
   await snap('printing');

   await specialToggle.getByRole('button',{name:'有',exact:true}).click();
   await addSpecial();
   const setStation=async(index:number,name:string)=>{
    await card.getByRole('combobox',{name:new RegExp('^第 '+index+' 站工艺')}).press('Enter');
    await page.getByRole('option',{name,exact:true}).click();
   };
   await setStation(1,special.definition.name);await setStation(2,'印花');
   await snap('ordered');

   // Upload different files from each original task selector. Only the TEST
   // bucket transport is substituted, not authentication, finalization or DB.
   await tab.context.route('https://private.example.test/**',async route=>{
    if(route.request().method()!=='POST')return route.abort();
    const req=route.request(),form=await new Response(req.postDataBuffer(),{headers:{'content-type':req.headers()['content-type']!}}).formData();
    const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
    const sha256=createHash('sha256').update(bytes).digest('hex');
    expect(h.f.storage.signed.some(item=>item.method==='POST'&&item.objectKey===key)).toBe(true);
    expect(sha256).toBe(form.get('x-oss-meta-sha256'));
    await h.f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
    await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
   });
   const {default:sharp}=await import('sharp');
   const attach=async(name:string,file:string,color:string)=>{
    const group=page.getByRole('group',{name,exact:true});
    await group.getByRole('textbox',{name:name+'制作说明',exact:true}).fill('TEST '+name+'要求');
    await group.locator('input[type="file"]').setInputFiles({name:file,mimeType:'image/png',buffer:await sharp({create:{width:20,height:22,channels:3,background:color}}).png().toBuffer()});
    await group.getByText(file,{exact:true}).first().waitFor();
   };
   await attach('印花','TEST-craft-printing.png','#122a40');
   await embroidery.check();
   expect(await page.getByRole('group',{name:'绣花',exact:true}).getByRole('combobox',{name:/引用已有工艺开发板/}).count()).toBe(0);
   await attach('绣花','TEST-craft-embroidery.png','#563a12');
   await attach(special.definition.name,'TEST-craft-special.png','#438a56');
   await setStation(1,'绣花');await setStation(2,special.definition.name);await setStation(3,'印花');
   await page.setViewportSize({width:390,height:900});
   const narrowStations=await card.locator('.development-creation-craft-station').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()));
   expect(narrowStations).toHaveLength(3);
   expect(narrowStations[1]!.y).toBeGreaterThan(narrowStations[0]!.y+narrowStations[0]!.height);
   expect(narrowStations[2]!.y).toBeGreaterThan(narrowStations[1]!.y+narrowStations[1]!.height);
   expect(narrowStations.map(row=>row.width)).toEqual([narrowStations[0]!.width,narrowStations[0]!.width,narrowStations[0]!.width]);
   await page.setViewportSize({width:1440,height:900});

   const three=await save();
   const byStep=(key:string)=>three.craftRequirements!.find(row=>row.stepKey===key)!;
   const printImage=byStep('printing').attachmentIds[0]!,embroideredImage=byStep('embroidery').attachmentIds[0]!;
   const specialRequirement=three.craftRequirements!.find(row=>row.stepKey.startsWith('special:'))!;
   expect(new Set([printImage,embroideredImage,...specialRequirement.attachmentIds]).size).toBe(3);
   expect(three.craftSteps!.map(step=>step.craftKind)).toEqual(['embroidery','special','printing']);
   await page.reload();await embroidery.waitFor();
   const confirmRemove=page.getByRole('alertdialog',{name:'取消工艺',exact:true});
   await embroidery.click();await confirmRemove.getByRole('button',{name:'取消',exact:true}).click();
   expect(await embroidery.isChecked()).toBe(true);
   expect(await page.getByRole('textbox',{name:'绣花制作说明',exact:true}).inputValue()).toBe('TEST 绣花要求');
   await embroidery.click();await confirmRemove.getByRole('button',{name:'确认取消工艺',exact:true}).click();
   await expect.poll(()=>embroidery.isChecked()).toBe(false);
   expect(await page.getByRole('group',{name:'绣花',exact:true}).count()).toBe(0);
   expect(await card.getByRole('combobox',{name:/^第 1 站工艺/}).innerText()).toContain('请选择');
   await setStation(1,'印花');await setStation(2,special.definition.name);
   const making=page.getByRole('table',{name:'颜色尺码与制作件数',exact:true});
   await page.getByRole('button',{name:'添加颜色尺码行',exact:true}).click();
   await making.getByRole('textbox',{name:'第 1 行 颜色',exact:true}).fill('黑');
   await making.getByRole('textbox',{name:'第 1 行 尺码',exact:true}).fill('M');
   await making.getByRole('spinbutton',{name:'第 1 行 件数',exact:true}).fill('1');
   await page.locator('.development-pattern-preparation [aria-haspopup="listbox"]').filter({visible:true}).click();
   await page.getByRole('listbox').getByRole('option').filter({hasNotText:/^请选择$/}).first().click();
   await page.getByText(/^执行单价：/).waitFor();
   const after=await save();
   expect(after.craftRequirements).toEqual([byStep('printing'),specialRequirement]);
   expect(after.files.map(file=>file.attachmentId)).not.toContain(embroideredImage);
   expect(after.files.map(file=>file.attachmentId)).toEqual([printImage,...specialRequirement.attachmentIds]);
   const detached=(await h.db.query('SELECT attachment_id,object_key,status FROM attachments WHERE attachment_id=$1',[embroideredImage])).rows[0];
   expect(detached).toMatchObject({attachment_id:embroideredImage,status:'ready'});
   expect((await h.f.storage.head(detached.object_key)).sizeBytes).toBeGreaterThan(0);
   await page.reload();
   await expect.poll(()=>card.getByRole('combobox',{name:/^第 1 站工艺/}).innerText()).toContain('印花');
   await expect.poll(()=>card.getByRole('combobox',{name:/^第 2 站工艺/}).innerText()).toContain(special.definition.name);
   await page.getByText(/^执行单价：/).waitFor();
   const publishResponse=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/sources/${sourceId}/development/publish`));
   await mainSubmit.click();
   const result=await Promise.race([publishResponse,page.getByRole('dialog',{name:'提交开发单',exact:true}).waitFor().then(async()=>{throw Error('原发布入口拒绝 '+await page.getByRole('dialog',{name:'提交开发单',exact:true}).innerText());})]);
   expect(result.status(),await result.text()).toBe(200);
   const published=await forms.read(actor,sourceId);
   expect(published).toMatchObject({status:'published',document:{craftOrderConfirmed:true,craftRequirements:after.craftRequirements}});
   expect(published.document!.materials.filter(item=>item.name.startsWith('TEST 幅宽')).map(item=>item.width)).toEqual(['150 cm','']);
   expect(published.document!.craftSteps!.map(step=>step.craftKind)).toEqual(['printing','special']);
   const steps=(await h.db.query('SELECT sequence,craft_kind,special_craft FROM digital_timeline_craft_steps WHERE source_id=$1 ORDER BY sequence',[sourceId])).rows;
   expect(steps).toMatchObject([{sequence:1,craft_kind:'printing',special_craft:null},{sequence:2,craft_kind:'special',special_craft:{id:special.id,version:special.version}}]);
   const historical=await page.request.get(h.base+`/api/digital-production/sources/${sourceId}/development/versions/${published.version}?round=${published.roundNumber}`);
   expect(historical.status(),await historical.text()).toBe(200);
   expect(await historical.json()).toMatchObject({document:{craftRequirements:after.craftRequirements}});
   await page.goto(h.base+`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}&round=${published.roundNumber}`);
   await page.locator('.designer-order-identity').waitFor();
   expect(await needs.count()).toBe(0);
  }catch(error){await writeFile(join(h.evidence,'craft-card-failure.txt'),await page.locator('body').innerText());throw error;}
  finally{await tab.close();}
 },160000);
 it.each(['late quote','changed price'])('reopens the original designer draft and guards publication against a %s',async mode=>{
  const actor=h.f.people['sample-designer']!,style='TEST-RETURN-PRICE-'+randomUUID();
  const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const {sourceId}=await new DigitalProductionIdentityService(h.db,true).createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const categories=await h.db.query(`SELECT price_id,name,unit,amount,version FROM pattern_room_prices
   WHERE kind='category' AND enabled AND amount IS NOT NULL ORDER BY (amount=15) DESC,sort_order,price_id LIMIT 1`);
  const [initial]=categories.rows;
  await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
   templateConfirmed:true,sizeTableInitialized:true,measurements:[{name:'胸围',values:['50']}],patternCategoryId:initial.price_id,
   files:[{attachmentId:await h.f.image(actor),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 补资料前',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',
    sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]}}},randomUUID());
  const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const {page}=tab,quotes:string[]=[];
   page.on('request',r=>{if(r.url().endsWith('/quote'))quotes.push(new URL(r.url()).pathname);});
   await page.getByRole('button',{name:style,exact:true}).click();
   await wizardNext(page);
   await page.getByText(/^执行单价：/).waitFor();
   const submit=page.getByRole('button',{name:'提交开发单',exact:true});
   const published:string[]=[];
   page.on('request',r=>{if(r.url().endsWith('/development/publish'))published.push(r.url())});
   await page.getByRole('button',{name:'上一步',exact:true}).click();
   const name=page.getByRole('textbox',{name:/款式（品名）|款名（必填）/});
   await name.fill('TEST 015 补完款名');
   let release!:()=>void; const hold=new Promise<void>(resolve=>{release=resolve;});
   let fetched=false;
   await page.route('**/category-options/*/quote',async route=>{
    const response=await route.fetch();fetched=true;await hold;await route.fulfill({response});
   });
   await wizardNext(page);
   try{
    await expect.poll(()=>fetched,{timeout:5000}).toBe(true);
    expect(await submit.isDisabled()).toBe(true);
    expect(await page.getByRole('button',{name:'保存开发资料草稿'}).isEnabled()).toBe(true);
    expect(published).toHaveLength(0);
   }finally{release();}
   await page.getByText(`执行单价：${initial.amount} 元/${initial.unit}`,{exact:true}).waitFor();
   expect(await submit.isEnabled()).toBe(true);
   const prices=new PatternRoomPriceService(h.db);
   const change=(version:number,amount:string)=>prices.change(h.f.root,'category',initial.price_id,{version,amount,enabled:true,reason:'TEST 真实调价与恢复'},randomUUID());
   const changed=mode==='changed price'?await change(initial.version,initial.amount==='16.000'?'17.000':'16.000'):null;
   try{
    const post=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/development/publish'));
    await submit.click();
    const result=await post;
    expect(published).toHaveLength(1);
    expect(result.request().postDataJSON().patternOrder).toEqual({categoryId:initial.price_id,priceVersion:initial.version});
    expect(result.status(),await result.text()).toBe(changed?409:200);
    expect(quotes).toHaveLength(2);
    if(changed){
     expect(await result.text()).toContain('执行价已调整');
     expect((await forms.read(actor,sourceId)).status).toBe('draft');
     expect((await h.db.query('SELECT 1 FROM digital_development_pattern_links WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
    }else{
     const clerk=h.f.people['development-clerk']!;
     const actual=await new DevelopmentExecutionService(h.db,true,h.patternOrders).read(clerk,sourceId);
     const checks=actual.tasks.filter(t=>t.taskKind==='development_materials');
     expect(checks).toHaveLength(1);
     expect(checks[0]).toMatchObject({state:'ready',assigneeId:clerk.actorId});
     const mine=await new DigitalProductionNotificationService(h.db).todos(clerk);
     expect(mine.filter(t=>t.todoId===checks[0]!.taskId)).toHaveLength(1);
     const verify=await h.open(clerk.actorId,1165,{},`/ui/digital-production?task=${checks[0]!.taskId}&taskView=handle`);
     try{await verify.page.getByRole('button',{name:'保存核料输入',exact:true}).waitFor({timeout:12000});}
     finally{await verify.close();}
    }
   }finally{if(changed)await change(changed.version,initial.amount);}
  }finally{await tab.close();}
 });
 it('keeps the current quote when the designer reselects the same category after a real switch',async()=>{
  const actor=h.f.people['sample-designer']!,style='TEST-RESELECT-'+randomUUID();
  const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const {sourceId}=await new DigitalProductionIdentityService(h.db,true).createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const categories=await h.db.query(`SELECT price_id,name,unit,amount,version FROM pattern_room_prices
   WHERE kind='category' AND enabled AND amount IS NOT NULL ORDER BY sort_order,price_id LIMIT 2`);
  const [initial,next]=categories.rows;
  await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
   templateConfirmed:true,sizeTableInitialized:true,measurements:[{name:'胸围',values:['50']}],patternCategoryId:initial.price_id,
   files:[{attachmentId:await h.f.image(actor),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 重选打板品类',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',
    sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]}}},randomUUID());
  const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const {page}=tab,quotes:string[]=[];
   page.on('request',r=>{if(r.url().endsWith('/quote'))quotes.push(new URL(r.url()).pathname);});
   await page.getByRole('button',{name:style,exact:true}).click();
   await wizardNext(page);
   await page.getByText(/^执行单价：/).waitFor();
   const select=async()=>{
    await page.locator('.development-pattern-preparation [aria-haspopup="listbox"]').filter({visible:true}).click();
    await page.getByRole('listbox').getByRole('option',{name:next.name,exact:true}).click();
   };
   await select();
   await page.getByRole('button',{name:'确认',exact:true}).click();
   await page.getByText(`执行单价：${next.amount} 元/${next.unit}`,{exact:true}).waitFor();
   const before=quotes.length;
   await select();
   const result=Promise.race([
    page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(`/sources/${sourceId}/development/publish`)),
    page.getByRole('dialog',{name:'提交开发单',exact:true}).waitFor().then(async()=>{throw Error(await page.getByRole('dialog',{name:'提交开发单',exact:true}).innerText());}),
   ]);
   await page.getByRole('button',{name:'提交开发单',exact:true}).click();
   const response=await result;
   expect(response.status(),await response.text()).toBe(200);
   expect(response.request().postDataJSON().patternOrder).toEqual({categoryId:next.price_id,priceVersion:next.version});
   expect(quotes).toHaveLength(before);
   expect((await h.db.query(`SELECT category_id,price_version,unit_price FROM digital_development_pattern_links
    JOIN pattern_room_rounds USING(order_id) WHERE source_id=$1`,[sourceId])).rows)
    .toEqual([{category_id:next.price_id,price_version:next.version,unit_price:next.amount}]);
  }finally{await tab.close();}
 });
 it('publishes outside washing alone from the designer wizard with its explicitly bound positioning board',async()=>{
  const actor=h.f.people['sample-designer']!,style='TEST-W1-WASH-'+randomUUID();
  const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const {sourceId}=await identity.createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
  const attachmentId=await h.f.image(actor),photo=await h.f.image(actor);
  const draft=await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),templateConfirmed:true,sizeTableInitialized:true,
   craft:'无',washing:'外洗',washingMethod:'TEST 原外厂洗',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],measurements:[{name:'胸围',values:['50']}],
   patternCategoryId:category.price_id,files:[{attachmentId:photo,kind:'款图'},{attachmentId,kind:'工艺开发板'}],
   workbenchSheet:{version:1,styleName:'只外洗定位',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',
    sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]},
  }},randomUUID());
  const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const {page}=tab;
   await page.getByRole('button',{name:style,exact:true}).click();
   await wizardNext(page);
   await page.getByText(/^执行单价：/).waitFor();
   const publishPath=`/sources/${sourceId}/development/publish`;
   const unbound=await page.request.post(h.base+'/api/digital-production'+publishPath,{headers:{'idempotency-key':randomUUID()},data:{expectedVersion:draft.version}});
   expect(unbound.status()).toBe(400);
   expect(await unbound.text()).toContain('工艺开发板须明确绑定到本版外洗要求');
   expect(await forms.read(actor,sourceId)).toMatchObject({status:'draft',version:draft.version});
   const washing=page.getByRole('group',{name:'外洗',exact:true});
   await washing.getByRole('combobox',{name:'外洗引用已有工艺开发板',exact:true}).click();
   await page.getByRole('option',{name:/^(?:TEST\.png|工艺开发板 1)$/}).click();
   const craftChoice=page.getByRole('group',{name:/^是否需要加工工艺/});
   await craftChoice.getByRole('button',{name:'需要',exact:true}).click();
   await craftChoice.getByRole('button',{name:'不需要',exact:true}).click();
   expect(await washing.getByRole('link',{name:'查看外洗附件 1原件',exact:true}).count()).toBe(1);
   const response=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(publishPath),{timeout:12000});
   const denied=page.getByRole('dialog',{name:'提交开发单',exact:true}).waitFor({timeout:12000})
    .then(async()=>{throw Error('原设计师发布被页面拒绝：'+await page.getByRole('dialog',{name:'提交开发单',exact:true}).innerText());});
   const outcome=Promise.race([response,denied]);
   await page.getByRole('button',{name:'提交开发单',exact:true}).click();
   const result=await outcome;
   expect(result.status(),await result.text()).toBe(200);
   const published=await forms.read(actor,sourceId);
   expect(published).toMatchObject({status:'published',document:{craft:'无',washing:'外洗',craftRequirements:[{stepKey:'外洗',attachmentIds:[attachmentId]}]}});
   expect((await h.db.query("SELECT 1 FROM audit_events WHERE entity_id=$1 AND action='development_publish'",[sourceId])).rowCount).toBe(1);
  }finally{await tab.close();}
 },90000);
 it('returns to the actual craft control when a workbench craft attachment blocks publication',async()=>{
  const actor=h.f.people['sample-designer']!,style='TEST-V7-CRAFT-LOCATOR-'+randomUUID();
  const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const {sourceId}=await identity.createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
  const file={attachmentId:await h.f.image(actor),kind:'工艺开发板' as const};
  await forms.save(actor,sourceId,{expectedVersion:0,document:{
   ...initialDevelopmentDocument(),quantity:1,patternCategoryId:category.price_id,files:[file],
   workbenchSheet:{version:1,styleName:'工艺定位',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]},
  }},randomUUID());
  const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const page=tab.page,steps=page.getByLabel('建单步骤');
   await page.getByRole('button',{name:style,exact:true}).click();
   expect(await page.locator('#development-craft-requirements').count()).toBe(0);
   const next=page.getByRole('button',{name:'下一步',exact:true});
   await next.click();
   const garmentValidation=page.getByRole('dialog',{name:'下一步',exact:true});
   await garmentValidation.getByText(/请在基本资料明确选择衣类$/).waitFor();
   await garmentValidation.getByRole('button',{name:'去填写 衣类',exact:true}).click();
   await garmentValidation.waitFor({state:'hidden'});
   await changeGarment(page,'上衣',true);
   await next.click();
   await steps.getByRole('heading',{name:'开发需求',exact:true}).waitFor();
   expect(await page.evaluate(()=>{
    const groups=['development-basic','development-craft-requirements','development-sizes','development-craft'].map(id=>document.getElementById(id));
    return groups.every((current,index)=>Boolean(current?.getClientRects().length)&&(!index||Boolean((groups[index-1]?.compareDocumentPosition(current!)??0)&Node.DOCUMENT_POSITION_FOLLOWING)));
   })).toBe(true);
   await page.getByText(/^执行单价：/).waitFor();
   const submit=page.getByRole('button',{name:'提交开发单',exact:true});
   const writes=()=>h.requests.filter(row=>row.session===tab.session&&['POST','PUT'].includes(row.method)&&row.path.includes('/sources'));
   const beforeSubmit=writes().length;
   await submit.click();
   const validation=page.getByRole('dialog',{name:'提交开发单',exact:true});
   await validation.getByText(/工艺开发板仅适用于印花或绣花/).waitFor();
   await page.keyboard.press('Escape');
   await validation.waitFor({state:'hidden'});
   await expect.poll(()=>submit.evaluate(el=>document.activeElement===el)).toBe(true);
   expect(writes()).toHaveLength(beforeSubmit);
   await submit.click();
   await validation.getByRole('button',{name:'去填写 工艺',exact:true}).click();
   const issue=page.getByRole('button',{name:'工艺：工艺开发板仅适用于印花或绣花',exact:true});
   await steps.getByRole('heading',{name:'开发需求',exact:true}).waitFor();
   const noCraft=page.getByRole('button',{name:'不需要',exact:true});
   await expect.poll(()=>noCraft.evaluate(el=>document.activeElement===el)).toBe(true);
   await page.getByRole('button',{name:'需要',exact:true}).click();
   await page.getByRole('checkbox',{name:'绣花',exact:true}).check();
   await issue.waitFor({state:'hidden'});
   const embroidery=page.getByRole('group',{name:'绣花',exact:true});
   await embroidery.getByRole('textbox',{name:'绣花部位',exact:true}).fill('左胸');
   await embroidery.getByRole('textbox',{name:'绣花规格 / 效果',exact:true}).fill('宽 6 cm');
   const existingBoard=embroidery.getByRole('combobox',{name:'绣花引用已有工艺开发板'});
   expect(await existingBoard.evaluate(element=>element.tagName)).toBe('BUTTON');
   await existingBoard.press('Enter');
   await page.getByRole('option',{name:/^(?:TEST\.png|工艺开发板 1)$/}).click();
   expect((await embroidery.getByRole('link',{name:'查看绣花附件 1原件'}).getAttribute('href'))).toContain('/'+file.attachmentId);
   await tab.context.route('https://private.example.test/**',async route=>{
    const request=route.request();
    if(request.method()!=='POST')return route.abort();
    // Substitute only the fixture's private object transport, using its signed key and real bytes.
    const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
    const key=String(form.get('key')),material=form.get('file') as File,bytes=new Uint8Array(await material.arrayBuffer());
    const sha256=createHash('sha256').update(bytes).digest('hex');
    expect(h.f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
    expect(sha256).toBe(form.get('x-oss-meta-sha256'));
    await h.f.storage.writeImmutable(key,bytes,{mimeType:material.type,sha256});
    await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
   });
   await embroidery.locator('input[type="file"]').setInputFiles({
    name:'TEST-embroidery-board.png',mimeType:'image/png',
    buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'),
   });
   await embroidery.getByText('TEST-embroidery-board.png',{exact:true}).first().waitFor();
   const saved=page.waitForResponse(response=>response.url().endsWith('/sources/'+sourceId+'/development')&&response.request().method()==='PUT');
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const result=await saved;expect(result.status(),await result.text()).toBe(200);
   const persisted=await result.json(),uploaded=persisted.document.files[1];
   expect(uploaded).toMatchObject({kind:'工艺开发板',attachmentId:expect.stringMatching(/^[a-f0-9-]{36}$/)});
   expect(uploaded.attachmentId).not.toBe(file.attachmentId);
   expect(persisted).toMatchObject({sourceId,status:'draft',document:{craft:'绣花',files:[file,uploaded],
    craftRequirements:[{stepKey:'embroidery',part:'左胸',specification:'宽 6 cm',instructions:'',attachmentIds:[file.attachmentId,uploaded.attachmentId]}],
   }});
   await page.reload();
   expect(await embroidery.getByRole('textbox',{name:'绣花部位',exact:true}).inputValue()).toBe('左胸');
   expect(await embroidery.getByRole('link',{name:'查看绣花附件 1原件'}).getAttribute('href')).toContain('/'+file.attachmentId);
   expect(await embroidery.getByRole('link',{name:'查看绣花附件 2原件'}).getAttribute('href')).toContain('/'+uploaded.attachmentId);
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
  }finally{await tab.context.close();}
 });
 it('keeps the actual old non-wizard draft and its unconfirmed craft, explanation and frozen attachment through save and reopen',async()=>{
  const designer=h.f.people['sample-designer']!,style='TEST-CRAFT-LEGACY-'+randomUUID();
  const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const doc=initialDevelopmentDocument(),board=await h.f.image(designer);
  const order=InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:style,orderDate:'2026-11-19',
   temporaryStyleNo:null,contractDeliveryDate:null,salesYear:2027,salesSeries:'P03',requiresColorMatching:false,
   lines:[{formalPoNo:style+'-PO',color:'黑',customerDeliveryDate:'2027-04-30',deliveryDate:null,sizes:[{size:'M',quantity:'2'}]}]});
  const first=await forms.save(designer,sourceId,{expectedVersion:0,document:{...doc,craft:'印绣花',craftSteps:craftCoverageSteps,
   files:[{attachmentId:board,kind:'工艺开发板'}],craftRequirements:[{stepKey:'printing',part:'左幅',specification:'旧规格',instructions:'旧说明',attachmentIds:[board]}],
   customerOrderDraft:{withOrder:true,stage:'formal',order},workbenchSheet:{version:1,styleName:'TEST 旧稿',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:false,referenceNote:'',sewingRows:[]}}},randomUUID());
  const emptyStyle='TEST-CRAFT-UNANSWERED-'+randomUUID();
  const {sourceId:emptyId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:emptyStyle,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  await forms.save(designer,emptyId,{expectedVersion:0,document:{...initialDevelopmentDocument(),
   workbenchSheet:{version:1,styleName:'TEST 未选工艺',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:false,referenceNote:'',sewingRows:[]}}},randomUUID());
  // The original dossier's resume form only uses the wizard when the saved draft already has a step.
  const route=(id:string)=>`/ui/digital-production?workspace=designer&section=workspace&development=${id}`;
  const tab=await h.open(designer.actorId,1440,{},route(sourceId));
  try{
   const page=tab.page;
   const area=page.locator('.development-create #development-craft-requirements:visible');
   const openCraft=async()=>{await page.getByRole('navigation',{name:'单据章节',exact:true}).getByRole('button',{name:'工艺要求',exact:true}).click();await area.waitFor();};
   await openCraft();
   expect(await page.getByLabel('建单步骤',{exact:true}).count()).toBe(0);
   expect(await page.getByLabel('无加工工艺',{exact:true}).count()).toBe(0);
   expect(await area.getByRole('button',{name:'需要',exact:true}).getAttribute('aria-pressed')).toBe('true');
   expect(await area.getByRole('checkbox',{name:'印花',exact:true}).isChecked()).toBe(true);
   expect(await area.getByRole('checkbox',{name:'绣花',exact:true}).isChecked()).toBe(true);
   await area.getByRole('textbox',{name:'印花制作说明',exact:true}).fill('TEST 旧稿从原入口保存');
   for(const width of [1440,1024,390]){
    await page.setViewportSize({width,height:860});
    const product=page.locator('.development-create .development-required-label').filter({hasText:'产品分组'}).first();
    expect(await product.locator('.development-required-label-tail .development-create-required').count()).toBe(1);
    expect(await area.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    await area.screenshot({path:join(h.evidence,'legacy-draft-craft-'+width+'.png')});
   }
   const save=async(id:string)=>{
    const receipt=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/sources/'+id+'/development'));
    await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
    const res=await receipt;expect(res.status(),await res.text()).toBe(200);
    await page.getByText('开发资料与订购草稿已保存，可返回列表后继续填写；发布和确认订单分别办理。',{exact:true}).waitFor();
    return res.json();
   };
   const saved=await save(sourceId);
   expect(saved).toMatchObject({sourceId,version:first.version+1,status:'draft',document:{craft:'印绣花',craftSteps:craftCoverageSteps,files:[{attachmentId:board,kind:'工艺开发板'}],
    craftRequirements:[{stepKey:'printing',part:'左幅',specification:'旧规格',instructions:'TEST 旧稿从原入口保存',attachmentIds:[board]}],
    workbenchSheet:{processingSelected:false}}});
   expect(saved.document.craftOrderConfirmed).not.toBe(true);
   expect(saved.document.customerOrderDraft.wizardStep).toBeUndefined();
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await page.goto(h.base+route(sourceId));await openCraft();
   expect(await area.getByRole('textbox',{name:'印花制作说明',exact:true}).inputValue()).toBe('TEST 旧稿从原入口保存');
   expect(await area.getByRole('link',{name:'查看印花附件 1原件'}).getAttribute('href')).toContain(board);
   await page.goto(h.base+route(emptyId));await openCraft();
   const no=area.getByRole('button',{name:'不需要',exact:true}),yes=area.getByRole('button',{name:'需要',exact:true});
   expect(await no.getAttribute('aria-pressed')).toBe('false');
   expect(await yes.getAttribute('aria-pressed')).toBe('false');
   expect((await save(emptyId)).document.workbenchSheet.processingSelected).toBe(false);
   await page.reload();await openCraft();
   expect(await no.getAttribute('aria-pressed')).toBe('false');
   await no.click();
   expect((await save(emptyId)).document.workbenchSheet.processingSelected).toBe(true);
   await page.reload();await openCraft();
   expect(await no.getAttribute('aria-pressed')).toBe('true');
  }catch(error){await writeFile(join(h.evidence,'legacy-craft-coverage-failure.txt'),await tab.page.locator('body').innerText());throw error;}
  finally{await tab.close();}
 });
 it('blocks a legacy publish while a newer craft choice is incomplete without blocking its draft save',async()=>{
  const designer=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const style='TEST-LEGACY-PENDING-CRAFT-'+randomUUID();
  const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
  await forms.save(designer,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,sizes:['M'],sizeQuantities:[1],sampleSize:'M',
   measurements:[{name:'胸围',values:['50']}],patternCategoryId:category.price_id,files:[{attachmentId:await h.f.image(designer),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 已登记不加工',brand:'TEST 原品牌',gender:'男装',boardType:'头版',processingSelected:true,referenceNote:'',
    sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]}}},randomUUID());
  const tab=await h.open(designer.actorId,1165,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
  try{
   const page=tab.page,nav=page.getByRole('navigation',{name:'单据章节',exact:true}),publish=page.getByRole('button',{name:'发布开发单',exact:true});
   const craft=()=>nav.getByRole('button',{name:'工艺要求',exact:true}).click();
   await nav.getByRole('button',{name:'打板信息',exact:true}).click();
   await page.getByText(/^执行单价：/).waitFor();
   await expect.poll(()=>publish.isEnabled(),{timeout:12000}).toBe(true);
   await craft();
   const area=page.locator('.development-create #development-craft-requirements:visible');
   const yes=area.getByRole('button',{name:'需要',exact:true}),no=area.getByRole('button',{name:'不需要',exact:true});
   expect(await no.getAttribute('aria-pressed')).toBe('true');
   await yes.click();
   // The toolbar is also reachable while another chapter is open.
   await nav.getByRole('button',{name:'款图与制作说明',exact:true}).click();
   const publishRequests=()=>h.requests.filter(row=>row.session===tab.session&&row.method==='POST'&&row.path.endsWith('/development/publish'));
   const before=publishRequests().length;
   await publish.click();
   const commonPrompt=legacyCraftPrompt('common');expect(commonPrompt).toBe('请选择至少一道加工工艺');
   await page.getByText(commonPrompt!,{exact:true}).waitFor();
   expect(publishRequests()).toHaveLength(before);
   await craft();
   const special=area.getByRole('group',{name:'特殊工艺',exact:true}).getByRole('button',{name:'有',exact:true});
   await special.click();
   await publish.click();
   const specialPrompt=legacyCraftPrompt('special');expect(specialPrompt).toBe('请选择具体特殊工艺');
   await page.getByRole('alert').filter({hasText:specialPrompt!}).waitFor();
   expect(publishRequests()).toHaveLength(before);
   const save=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith(`/sources/${sourceId}/development`));
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const receipt=await save;expect(receipt.status(),await receipt.text()).toBe(200);
   expect(await receipt.json()).toMatchObject({sourceId,status:'draft',document:{craft:'无',workbenchSheet:{processingSelected:true}}});
   await no.click();
   expect(await area.getByText('请选择具体特殊工艺',{exact:true}).count()).toBe(0);
   expect(await no.getAttribute('aria-pressed')).toBe('true');
  }catch(error){await writeFile(join(h.evidence,'legacy-craft-pending-failure.txt'),await tab.page.locator('body').innerText());throw error;}
  finally{await tab.close();}
 });
 it('opens two independent server drafts from a new authenticated browser session, retaining three PO rows and two original ready files',async()=>{
  const actor=h.f.root,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const styles=[`TEST-CABINET-A-${randomUUID()}`,`TEST-CABINET-B-${randomUUID()}`];
  const sourceIds:string[]=[],attachments=[await h.f.image(actor),await h.f.image(actor)];
  for(const [index,designStyleNo] of styles.entries()){
   const {sourceId}=await identity.createSource(actor,{developmentType:'头版',designStyleNo,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   sourceIds.push(sourceId);
   const order=InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo,orderDate:'2026-11-19',
    temporaryStyleNo:null,contractDeliveryDate:null,lines:Array.from({length:index===0?3:1},(_,line)=>({
     formalPoNo:`TEST-${index}-PO${line+1}`,color:['黑','白','灰'][line],deliveryDate:null,sizes:[{size:'M',quantity:String(line+1)}]
    }))});
   await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),templateConfirmed:true,sizeTableInitialized:true,instructions:`TEST independent ${index}`,
    customerOrderDraft:{withOrder:true,stage:'formal',order,wizardStep:3},files:index===0?attachments.map(attachmentId=>({attachmentId,kind:'款图' as const})):[]}},randomUUID());
  }
  const initialTab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  await initialTab.context.close();
  const {context,page,session}=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   await page.getByRole('heading',{name:'开发草稿箱',exact:true}).waitFor();
   for(const index of [0,1,0]){
    await page.getByRole('button',{name:styles[index]!,exact:true}).click();
    expect(await page.getByLabel('设计款号',{exact:true}).inputValue()).toBe(styles[index]);
    await page.getByLabel('建单步骤').getByRole('heading',{name:'客户与交货',exact:true}).waitFor();
    const po=page.getByRole('textbox',{name:/^PO \d+ 正式款号 \/ PO$/});
    expect(await po.count()).toBe(index===0?3:1);
    for(let line=0;line<await po.count();line++)expect(await po.nth(line).inputValue()).toBe(`TEST-${index}-PO${line+1}`);
    const sheet=await forms.read(actor,sourceIds[index]!);
    expect(sheet.version).toBe(1);expect(sheet.document!.files.map(file=>file.attachmentId)).toEqual(index===0?attachments:[]);
    if(index===0){
     const metadata=await page.evaluate(async({id,attachments})=>Promise.all(attachments.map(async attachment=>{
      const response=await fetch(`/api/digital-production/sources/${id}/development/attachments/${attachment}/metadata`);
      return {status:response.status,attachmentId:(await response.json()).attachmentId};
     })),{id:sourceIds[0]!,attachments});
     expect(metadata).toEqual(attachments.map(attachmentId=>({status:200,attachmentId})));
    }
    await page.getByRole('button',{name:'返回列表',exact:true}).click();
   }
   expect(h.requests.filter(row=>row.session===session&&['POST','PUT'].includes(row.method)&&row.path.includes('/sources'))).toEqual([]);
   const journeys=new DigitalJourneyQuery(h.db);
   for(const id of sourceIds)await expect(journeys.read(actor,id)).rejects.toMatchObject({statusCode:404});
   const clocks=await orderTimeCreatedMany(h.db,sourceIds.map(id=>({kind:'source',id})));
   expect([...clocks.values()]).toEqual([null,null]);
  }finally{await context.close();}
 });

 it('shows only one draft tab and lets the original designer delete a genuine returned application without removing its history',async()=>{
  const signedDesigner=h.f.people['sample-designer']!,manager=h.f.people['production-management']!,prefix='TEST-DRAFT-INBOX-'+randomUUID();
  const permissions=(await h.db.query<{capability:string}>(`SELECT DISTINCT c.capability FROM user_role_assignments a
    JOIN role_capabilities c USING(role_code) WHERE a.user_id=$1 AND a.revoked_at IS NULL`,[signedDesigner.actorId])).rows;
  const actor={...signedDesigner,authorizationCapabilities:permissions.map(row=>row.capability)};
  const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),requests=h.orderTimeRequests!;
  const scene=await h.f.scene('2026-11-19T05:00:00.000Z'),designStyleNo=prefix+'-退回';
  const prepared=await h.f.runtime.run(scene,actor,async()=>{
   for(let i=0;i<16;i++)await identity.createSource(actor,{developmentType:'头版',designStyleNo:prefix+'-草稿-'+i,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   const {sourceId}=await identity.createSource(actor,{developmentType:'头版',designStyleNo,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   const row=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const price=await new PatternRoomPriceService(h.db).quote(actor,'category',row.price_id);
   const draft=await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,
    files:[{attachmentId:await h.f.image(actor),kind:'款图'}],patternCategoryId:row.price_id}},randomUUID());
   const operation={kind:'development_publish' as const,sourceId,input:{expectedVersion:draft.version,patternOrder:{categoryId:row.price_id,priceVersion:price.version}}};
   const checked=await requests.check(actor,operation);
   const approval=await requests.submit(actor,{operation,fingerprint:checked.fingerprint,reason:'TEST 原发布时效待审'},randomUUID());
   return {sourceId,draft,approval};
  });
  h.setCollectionScene(scene);
  const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create&search='+encodeURIComponent(prefix));
  try{
   const {page}=tab,ordinary=page.getByRole('tab',{name:'草稿箱（16）',exact:true}),approvals=page.getByRole('tab',{name:'待审批-未发布（1）',exact:true});
   await ordinary.waitFor();await approvals.waitFor();
   expect(await page.getByRole('tabpanel').count()).toBe(1);
   const [left,right]=await Promise.all([ordinary.boundingBox(),approvals.boundingBox()]);
   expect(Math.abs(left!.y-right!.y)).toBeLessThan(2);
   expect(left!.x).toBeLessThan(right!.x);
   const listed=h.requests.filter(item=>item.session===tab.session&&item.path.includes('/sources/drafts?')&&new URL(item.path,h.base).searchParams.get('search')===prefix);
   expect(listed.filter(item=>item.path.includes('bucket=drafts'))).toHaveLength(1);
   expect(listed.filter(item=>item.path.includes('bucket=followup'))).toHaveLength(1);
   expect(listed.find(item=>item.path.includes('bucket=followup'))?.path).toContain('view=count');
   const measured=[];
   for(const width of [1165,1366]){
    await page.setViewportSize({width,height:747});
    for(const [selected,tabName] of [[approvals,'followup'],[ordinary,'drafts']] as const){
     await selected.click();
     await expect.poll(()=>selected.getAttribute('aria-selected')).toBe('true');
     const edges=await page.evaluate(()=>{
      const frame=(selector:string)=>document.querySelector(selector)!.getBoundingClientRect();
      const search=frame('.development-draft-search-control'),left=frame('#development-draft-tab'),right=frame('#development-approval-tab');
      return {viewport:innerWidth,vertical:Math.min(left.top,right.top)-search.bottom,horizontal:right.left-left.right,alignment:Math.abs(left.top-right.top)};
     });
     expect(edges.viewport).toBe(width);
     expect(Math.abs(edges.vertical-12)).toBeLessThanOrEqual(1);
     expect(Math.abs(edges.horizontal-8)).toBeLessThanOrEqual(1);
     expect(edges.alignment).toBeLessThanOrEqual(1);
     measured.push({tab:tabName,...edges});
    }
   }
   await writeFile(join(h.evidence,'draft-toolbar-actual-edges.json'),JSON.stringify(measured,null,2));
   await page.setViewportSize({width:1165,height:747});
   const search=page.getByRole('textbox',{name:'搜索草稿款号',exact:true});
   const delayed=prefix+'-过时',pattern=/\/sources\/drafts(?:\?|$)/;
   let restoreOld!:()=>void,oldArrived!:()=>void;
   const holdOld=new Promise<void>(resolve=>{restoreOld=resolve;}),oldRunning=new Promise<void>(resolve=>{oldArrived=resolve;});
   let countFault=true;
   await page.route(pattern,async route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get('search')===delayed&&params.get('bucket')==='drafts'){
     const response=await route.fetch();oldArrived();await holdOld;
     await route.fulfill({response}).catch(()=>undefined);
    }else if(countFault&&params.get('search')===designStyleNo&&params.get('view')==='count'){
     countFault=false;await route.fulfill({status:503,body:'TEST count unavailable'});
    }else await route.continue();
   });
   try{
    await search.fill(delayed);await oldRunning;
    await search.fill(designStyleNo);
    await page.getByRole('button',{name:'重试计数',exact:true}).waitFor();
    await page.getByRole('tab',{name:'待审批-未发布（—）',exact:true}).waitFor();
    await page.getByRole('button',{name:'重试计数',exact:true}).click();
    await approvals.waitFor();
    restoreOld();
    await page.getByRole('tab',{name:'草稿箱（0）',exact:true}).waitFor();
    await approvals.waitFor();
   }finally{restoreOld();await page.unroute(pattern);}
   await search.fill(prefix);await ordinary.waitFor();
   await page.getByRole('navigation',{name:'开发草稿分页'}).getByRole('button',{name:'下一页',exact:true}).click();
   await page.getByText('共 16 条 · 第 2 页',{exact:true}).waitFor();
   await approvals.click();
   const row=page.getByRole('row').filter({hasText:designStyleNo});
   await row.getByText('审批中',{exact:true}).waitFor();
   expect(await row.getByRole('button').count()).toBe(0);
   expect(await page.getByRole('tabpanel').count()).toBe(1);
   await ordinary.click();
   await page.getByText('共 16 条 · 第 2 页',{exact:true}).waitFor();
   await h.f.runtime.run(scene,manager,async()=>{
    await requests.close(manager,prepared.approval.requestId,{expectedVersion:prepared.approval.version,reason:'TEST 先核对真实交货日期'},randomUUID(),'returned');
   });
   await page.reload();
   await approvals.click();
   await row.getByText('已退回',{exact:true}).waitFor();
   await row.getByText('TEST 先核对真实交货日期',{exact:true}).waitFor();
   expect(await row.getByRole('link').count()).toBe(0);
   const deletion=row.getByRole('button',{name:`删除草稿 ${designStyleNo}`,exact:true});
   await deletion.click();
   const confirm=page.getByRole('alertdialog',{name:'删除开发草稿',exact:true});
   await confirm.getByText(/审批历史将保留/).waitFor();
   await confirm.getByRole('button',{name:'取消',exact:true}).click();
   expect(h.requests.filter(item=>item.session===tab.session&&item.method==='DELETE')).toEqual([]);
   await deletion.click();
   const result=page.waitForResponse(response=>response.request().method()==='DELETE'&&response.url().endsWith('/sources/'+prepared.sourceId+'/draft'));
   await confirm.getByRole('button',{name:'删除',exact:true}).click();
   const response=await result;expect(response.status(),await response.text()).toBe(200);
   expect(response.request().postDataJSON()).toEqual({expectedVersion:prepared.draft.version,approvalRequestId:prepared.approval.requestId,
    approvalVersion:prepared.approval.version+1});
   await page.getByText('开发草稿已删除。',{exact:true}).waitFor();
   await page.getByRole('tab',{name:'待审批-未发布（0）',exact:true}).waitFor();
   await ordinary.waitFor();
   expect(await row.count()).toBe(0);
   const oldSession=await tab.context.request.get(h.base+'/api/digital-production/order-time/requests/'+prepared.approval.requestId);
   expect(oldSession.status()).toBe(404);
   const history=(await h.db.query(`SELECT state,version,return_reason FROM digital_order_time_requests WHERE request_id=$1`,[prepared.approval.requestId])).rows;
   expect(history).toEqual([{state:'returned',version:prepared.approval.version+1,return_reason:'TEST 先核对真实交货日期'}]);
  }finally{await tab.close();h.setCollectionScene(undefined);}
 });
 it('submits, withdraws and discards a development draft with an automatic quotation without deleting its history',async()=>{
  const signed=h.f.people['sample-designer']!,prefix='TEST-DRAFT-WITHDRAW-'+randomUUID(),style=prefix+'-撤回';
  const permissions=(await h.db.query<{capability:string}>(`SELECT DISTINCT c.capability FROM user_role_assignments a
    JOIN role_capabilities c USING(role_code) WHERE a.user_id=$1 AND a.revoked_at IS NULL`,[signed.actorId])).rows;
  const actor={...signed,authorizationCapabilities:permissions.map(row=>row.capability)};
  const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const scene=await h.f.scene('2026-11-19T15:59:00.000Z');
  const prepared=await h.f.runtime.run(scene,actor,async()=>{
   await identity.createSource(actor,{developmentType:'头版',designStyleNo:prefix+'-普通',temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   const {sourceId}=await identity.createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const attachmentId=await h.f.image(actor);
   await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,
    templateConfirmed:true,sizeTableInitialized:true,returnDate:'2026-11-19',files:[{attachmentId,kind:'款图'}],
    patternCategoryId:category.price_id}},randomUUID());
   const quoteId=randomUUID(),materialRow=randomUUID(),ieRow=randomUUID();
   const row=(rowId:string,name:string,consumption:string)=>({rowId,section:'主料',category:'面料',name,specification:'',unit:'米',supplier:'',consumption,unitPrice:''});
   const document={fabricType:'',productCategory:'',monthSeries:'',date:null,currency:'人民币',rows:[row(materialRow,'原自动报价主布','1'),row(ieRow,'原加工报价','')],freight:'',cm:'',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'',imageAttachmentIds:[]};
   const assembly={schemaVersion:1,sourceVersion:1,roundNumber:1,fingerprint:'test-old-automatic',rows:{
    [materialRow]:{kind:'material',sourceRef:'material:original',basis:'original',stage:'development'},
    [ieRow]:{kind:'ie',sourceRef:'ie:processing',basis:'original',stage:'development'},
   }};
   return {sourceId,attachmentId,quoteId,ieRow,document,assembly};
  });
  const entry='/ui/digital-production?workspace=designer&section=create&search='+encodeURIComponent(prefix);
  h.setCollectionScene(scene);
  const tab=await h.open(actor.actorId,1165,{},entry);
  try{
   const {page}=tab;
   await page.getByRole('tab',{name:'草稿箱（2）',exact:true}).waitFor();
   await page.getByRole('button',{name:style,exact:true}).click();
   await page.getByRole('textbox',{name:'设计款号',exact:true}).waitFor();
   await wizardNext(page);
   await page.getByText(/^执行单价：/).waitFor();
   await fillRequiredCraft(page);
   await page.getByRole('button',{name:'提交开发单',exact:true}).click();
   await page.getByLabel('本单时效申请说明',{exact:true}).fill('TEST 本轮原设计师提出时效申请');
   // The App navigates immediately on success. Capture the real server body before
   // forwarding that same response, while it is still available to Chromium.
   const path='**/api/digital-production/order-time/requests';
   let submittedBody='';
   await page.route(path,async route=>{
    if(route.request().method()!=='POST'){await route.continue();return;}
    const response=await route.fetch({maxRedirects:0});
    submittedBody=await response.text();
    await route.fulfill({response});
   });
   const submit=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/order-time/requests'));
   await page.getByRole('button',{name:'提交时效调整申请',exact:true}).click();
   const submitted=await submit;expect(submitted.status(),submittedBody).toBe(200);
   const review=JSON.parse(submittedBody);expect(review).toMatchObject({state:'pending',operation:{kind:'development_publish',sourceId:prepared.sourceId}});
   const requestId:string=review.requestId,requestPath='/order-time/requests/'+requestId;
   await page.waitForURL(url=>url.searchParams.get('timeRequest')===requestId);
   const withdraw=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith(requestPath+'/withdraw'));
   await page.getByRole('button',{name:'撤回申请',exact:true}).click();
   const withdrawn=await withdraw;expect(withdrawn.status(),await withdrawn.text()).toBe(200);
   const closed=await withdrawn.json();expect(closed).toMatchObject({state:'withdrawn',version:review.version+1});
   await page.getByText('已保存本次处理。',{exact:true}).waitFor();
   // Match the retained automatic quotation on a withdrawn historical draft.
   const {quoteId,sourceId,document,assembly,ieRow}=prepared;
   await h.db.query(`INSERT INTO digital_quotation_documents(quote_id,source_id,version,document,assignments,assembly,updated_by)
    VALUES($1,$2,2,$3,$4,$5,$6)`,[quoteId,sourceId,JSON.stringify(document),JSON.stringify([
     {rowId:ieRow,priceRole:'ie_reviewer',priceAssigneeId:h.f.people.ie!.actorId,technicalAssigneeId:null},
     {rowId:document.rows[0]!.rowId,priceRole:'sample_designer',priceAssigneeId:actor.actorId,technicalAssigneeId:null},
   ]),JSON.stringify(assembly),actor.actorId]);


   const before=async()=>(await h.db.query(`SELECT to_jsonb(s) AS source,to_jsonb(d) AS draft,to_jsonb(n) AS number,to_jsonb(r) AS request,
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY request_version) FROM digital_order_time_request_events e WHERE e.request_id=r.request_id) AS history,
    (SELECT to_jsonb(a) FROM digital_development_attachment_bindings a WHERE a.source_id=s.source_id AND a.attachment_id=$3) AS attachment,
    (SELECT to_jsonb(q) FROM digital_quotation_documents q WHERE q.source_id=s.source_id) AS quotation
    FROM digital_production_sources s JOIN digital_development_documents d USING(source_id)
    JOIN digital_design_code_registry n USING(source_id) JOIN digital_order_time_requests r ON r.request_id=$2 WHERE s.source_id=$1`,
   [prepared.sourceId,requestId,prepared.attachmentId])).rows[0];
   const original=await before();
   expect(original).toMatchObject({draft:{status:'draft'},number:{code:style},attachment:{attachment_id:prepared.attachmentId},
    quotation:{quote_id:prepared.quoteId,version:2,confirmed_version:null},history:expect.arrayContaining([expect.objectContaining({request_version:review.version}),expect.objectContaining({request_version:closed.version})])});

   const api=h.base+'/api/digital-production',quotePath=api+'/sources/'+sourceId+'/quotation';
   const quotations=new DigitalQuotationService(h.db,true),ieActor=h.f.people.ie!;
   const ieList=(target?:{quoteId:string;rowId:string})=>h.f.runtime.run(scene,ieActor,
    ()=>quotations.ieProcessingDirectory(ieActor,{page:1,search:style,state:'all'},target));
   expect(quotations).not.toHaveProperty('list');
   // Native targeted processing entry and direct authorized price write.
   const ie=await h.open(h.f.people.ie!.actorId,1165,{},'/ui/digital-production');
   try{
    expect((await ieList({quoteId,rowId:ieRow})).items).toMatchObject([{quoteId,rowId:ieRow}]);
    expect(await ieList()).toMatchObject({total:1});
    await page.goto(h.base+entry);
    await page.getByRole('tab',{name:'草稿箱（1）',exact:true}).waitFor();
    await page.getByRole('tab',{name:'待审批-未发布（1）',exact:true}).click();
    const row=page.getByRole('row').filter({hasText:style});
    await row.getByText('已撤回',{exact:true}).waitFor();
    const discard=row.getByRole('button',{name:'删除草稿 '+style,exact:true});
    expect(await discard.count(), 'automatic quote v2 must not hide the original delete button').toBe(1);
    const confirm=page.getByRole('alertdialog',{name:'删除开发草稿',exact:true});
    await discard.click();await confirm.getByRole('button',{name:'取消',exact:true}).click();
    await confirm.waitFor({state:'hidden'});
    expect(h.requests.filter(item=>item.session===tab.session&&item.method==='DELETE')).toEqual([]);
    await row.getByText('已撤回',{exact:true}).waitFor();
    await discard.click();
    const deleted=page.waitForResponse(response=>response.request().method()==='DELETE'&&response.url().endsWith('/sources/'+prepared.sourceId+'/draft'));
    await confirm.getByRole('button',{name:'删除',exact:true}).click();
    const response=await deleted;expect(response.status(),await response.text()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({expectedVersion:original.draft.version,approvalRequestId:requestId,approvalVersion:closed.version});
    await page.getByText('开发草稿已删除。',{exact:true}).waitFor();
    await page.reload();
    await page.getByRole('tab',{name:'草稿箱（1）',exact:true}).waitFor();
    await page.getByRole('tab',{name:'待审批-未发布（0）',exact:true}).click();
    expect(await row.count()).toBe(0);
    expect((await tab.context.request.get(h.base+'/api/digital-production'+requestPath)).status()).toBe(404);
    const history=await h.f.runtime.run(scene,actor,()=>quotations.readSnapshot(actor,{kind:'source',id:sourceId}));
    expect(history).toMatchObject({version:2,canStructure:false,canConfirm:false,
     rows:expect.arrayContaining([expect.objectContaining({rowId:ieRow,canEditPrice:false})])});
    expect(await ieList({quoteId,rowId:ieRow})).toMatchObject({total:0,items:[]});
    expect(await ieList()).toMatchObject({total:0,items:[]});
    const price=await ie.context.request.post(quotePath+'/ie-price/'+ieRow,{headers:{'idempotency-key':randomUUID()},data:{expectedVersion:2,unitPrice:'10'}});
    expect(price.status(),await price.text()).toBe(410);
   }finally{await ie.close();}
   expect(await before()).toEqual(original);
   expect((await h.db.query(`SELECT (SELECT count(*)::int FROM digital_development_draft_discards WHERE source_id=$1) AS discards,
    (SELECT count(*)::int FROM audit_events WHERE entity_id=$1::text AND action='digital_development_draft_discarded') AS audits`,[prepared.sourceId])).rows[0])
    .toEqual({discards:1,audits:1});
  }catch(error){await writeFile(join(h.evidence,'withdrawn-draft-failure.txt'),await tab.page.locator('body').innerText());throw error;}
  finally{await tab.close();h.setCollectionScene(undefined);}
 });
 it('deletes a normal draft with ended historical approval only after active designer followup has ended',async()=>{
  const actor=h.f.people['sample-designer']!,scene=await h.f.scene('2026-11-19T15:59:00.000Z');
  const style='TEST-ORDINARY-OLD-APPROVAL-'+randomUUID(),identity=new DigitalProductionIdentityService(h.db,true);
  const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),repo=new OrderTimeRequestRepository(h.db);
  const record=await h.f.runtime.run(scene,actor,async()=>{
   const {sourceId}=await identity.createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   const category=(await h.db.query("SELECT price_id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const draft=await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,
    files:[{attachmentId:await h.f.image(actor),kind:'款图'}],patternCategoryId:category.price_id}},randomUUID());
   const check=await h.orderTimeRequests!.check(actor,{kind:'development_publish',sourceId,input:{expectedVersion:draft.version,
    patternOrder:{categoryId:category.price_id,priceVersion:category.version}}});
   // Use the repository to retain the shape/events of a historical non-publish
   // request on this source. Only the current signed DELETE is under test.
   const approval=await repo.create({operation:{kind:'arrangement',resource:{kind:'source',id:sourceId}},check,
    actorId:h.f.people['production-management']!.actorId,designerId:actor.actorId,reason:'TEST 来源原时效历史',needsDesigner:true,time:observedBusinessTime()});
   return {sourceId,draft,approval};
  });
  h.setCollectionScene(scene);
  const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create&search='+encodeURIComponent(style));
  try{
   const {page}=tab,api=h.base+'/api/digital-production/sources/'+record.sourceId+'/draft';
   const remove=page.getByRole('button',{name:'删除草稿 '+style,exact:true});
   await page.getByRole('button',{name:style,exact:true}).waitFor();
   await page.getByRole('tab',{name:'草稿箱（1）',exact:true}).waitFor();
   await page.getByRole('tab',{name:'待审批-未发布（0）',exact:true}).waitFor();
   expect(await remove.count()).toBe(0);
   const denied=await tab.context.request.delete(api,{headers:{'idempotency-key':randomUUID()},data:{expectedVersion:record.draft.version}});
   expect(denied.status(),await denied.text()).toBe(409);
   await h.f.runtime.run(scene,actor,()=>repo.close(record.approval,{expectedVersion:record.approval.version,
    actorId:actor.actorId,state:'withdrawn',time:observedBusinessTime()}));
   await page.reload();await remove.click();
   const deleted=page.waitForResponse(r=>r.request().method()==='DELETE'&&r.url()===api);
   await page.getByRole('alertdialog',{name:'删除开发草稿'}).getByRole('button',{name:'删除',exact:true}).click();
   const receipt=await deleted;expect(receipt.status(),await receipt.text()).toBe(200);
   expect(receipt.request().postDataJSON()).toEqual({expectedVersion:record.draft.version});
   await page.getByRole('tab',{name:'草稿箱（0）',exact:true}).waitFor();
   expect((await repo.read(record.approval.request_id))?.state).toBe('withdrawn');
   expect((await h.db.query('SELECT 1 FROM digital_order_time_request_events WHERE request_id=$1',[record.approval.request_id])).rowCount).toBe(2);
  }finally{await tab.close();h.setCollectionScene(undefined);}
 });
 it('retains original material records but closes the discarded source investment and projected todo',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-discard-original-material-')),
   {fullApp:true,throughVersion:'0302_digital_order_number_identity'});
  try{
   const actor=h.f.people['sample-designer']!,merch=h.f.people.merchandiser!,identity=new DigitalProductionIdentityService(h.db,true);
   const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),scene=await h.f.scene('2027-02-01T07:00:00.000Z');
   const style='TEST-DISCARDED-MATERIAL-'+randomUUID(),occurredAt='2027-02-01T06:00:00.000Z';
   const {sourceId,draft,investment}=await h.f.runtime.run(scene,actor,async()=>{
    const numbered=await identity.reserveNumberedDraft(actor,{developmentType:'头版',temporaryStyleNo:style,
     numbering:{kind:'preorder',customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P02'}},randomUUID());
    const sourceId=numbered.sourceId,resource={kind:'source' as const,id:sourceId},raw=initialDevelopmentDocument();
    const supplierName='TEST 原布行 '+style;
    const supplier=await h.f.access.createSupplier(h.f.root,CreateSupplierSchema.parse({supplierCode:'TEST-DISC-'+randomUUID().slice(0,8).toUpperCase(),
     supplierName,supplierType:'fabric',changeReason:'TEST 保留原供应方'}));
    const fabric={...raw.materials[0]!,materialId:randomUUID(),fabricType:'梭织' as const,name:'TEST 原主布',
     supplier:supplierName,supplierReference:supplier,quantity:'100',quantityUnit:'米'};
    const other={...fabric,materialId:randomUUID(),name:'TEST 原配布',category:'配布' as const};
    const draft=await forms.save(actor,sourceId,{expectedVersion:0,document:{...raw,materials:[fabric,other],customerOrderDraft:{withOrder:true,stage:'preorder',
     order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:'',temporaryStyleNo:style,
      primaryMerchandiserId:merch.actorId,orderDate:'',contractDeliveryDate:null,lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}]})}}},randomUUID());
    const context=await preparationContext(h.db,resource);
    // Retained pre-cutover native evidence, not an attempt to allow new writes
    // on current unissued numbered preorders. The real DB guards stay active.
    await appendPreparationMaterial(h.db,context,actor.actorId,{kind:'design_handover',scopeRef:'whole',expectedVersion:0,
     state:'ready',occurredAt,note:'TEST 原投料交接依据',quantities:[],evidenceIds:[],sourceDocumentVersion:draft.version,recipientId:merch.actorId});
    const investment={kind:'material_investment' as const,scopeRef:'whole',expectedVersion:0,state:'partial' as const,occurredAt,
     note:'TEST 原部分投料',quantities:[{lineId:null,materialId:fabric.materialId,name:fabric.name,quantity:20,unit:'米'}],
     evidenceIds:[],sourceDocumentVersion:null,recipientId:null};
    await appendPreparationMaterial(h.db,context,merch.actorId,investment);
    return {sourceId,draft,investment};
   });
   await applyDraftTestMigrations(h,303);
   const evidence=async()=>(await h.db.query('SELECT to_jsonb(m) AS body FROM digital_preparation_material_versions m WHERE resource_id=$1 ORDER BY kind,version',[sourceId])).rows;
   const before=await evidence();expect(before).toHaveLength(2);
   const todos=()=>h.f.runtime.run(scene,merch,()=>materialInvestmentTodos(h.db,merch));
   expect((await todos()).some(todo=>todo.route?.entityId===sourceId)).toBe(true);
   h.setCollectionScene(scene);
   const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create&search='+encodeURIComponent(style));
   const buyer=await h.open(merch.actorId,1165,{},'/ui/digital-production');
   try{
    await tab.page.getByRole('button',{name:'删除草稿 '+style,exact:true}).click();
    const deleted=tab.page.waitForResponse(r=>r.request().method()==='DELETE'&&r.url().endsWith('/sources/'+sourceId+'/draft'));
    await tab.page.getByRole('alertdialog',{name:'删除开发草稿'}).getByRole('button',{name:'删除',exact:true}).click();
    const response=await deleted;expect(response.status(),await response.text()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({expectedVersion:draft.version});
    const oldEntry=h.base+'/api/digital-production/sources/'+sourceId+'/production-readiness';
    const blocked=await buyer.context.request.post(oldEntry+'/materials',{headers:{'idempotency-key':randomUUID()},
     data:{...investment,expectedVersion:1,note:'TEST 作废之后从旧链接再投料'}});
    expect(blocked.status()).toBe(409);
    expect(await blocked.text()).toContain('开发来源已作废');
    expect((await todos()).some(todo=>todo.route?.entityId===sourceId)).toBe(false);
    expect(await evidence()).toEqual(before);
   }finally{await buyer.close();await tab.close();h.setCollectionScene(undefined);}
  }finally{await h.dispose();}
 });
 it('starts one effective clock at successful publication, rolls back a failed native pattern write, and preserves it through later order confirmation',async()=>{
  const actor=h.f.root,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const designStyleNo='TEST-FIRST-EFFECTIVE-'+randomUUID(),scene=await h.f.scene('2026-11-19T01:02:03.123Z');
  const input={developmentType:'头版' as const,designStyleNo,temporaryStyleNo:null,customerCode:'PD'},reserveKey=randomUUID();
  const sourceId=await h.f.runtime.run(scene,actor,async()=>{
   const {sourceId}=await identity.createSource(actor,input,reserveKey,true);
   expect(await identity.createSource(actor,input,reserveKey,true)).toEqual({sourceId});
   await expect(identity.createSource(actor,input,randomUUID(),true)).rejects.toThrow('已有开发档案');
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
   expect((await h.db.query("SELECT 1 FROM digital_preparation_rule_adoptions WHERE resource_kind='source' AND resource_id=$1",[sourceId])).rowCount).toBe(0);
   return sourceId;
  });
  const publication='2026-11-19T06:07:08.456Z';
  await h.f.advance(scene,publication);
  const returnedBasis=await h.f.runtime.run(scene,actor,async()=>{
   const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const price=await new PatternRoomPriceService(h.db).quote(actor,'category',category.price_id);
   const sheet=await forms.save(actor,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,
    files:[{attachmentId:await h.f.image(actor),kind:'款图'}],patternCategoryId:category.price_id}},randomUUID());
   const operation={kind:'development_publish' as const,sourceId,input:{expectedVersion:sheet.version,patternOrder:{categoryId:category.price_id,priceVersion:price.version}}};
   const requests=h.orderTimeRequests!;
   const check=await requests.check(actor,operation);
   const pending=await requests.submit(actor,{operation,fingerprint:check.fingerprint,reason:'TEST first publication requires this original decision'},randomUUID());
   expect(pending.state).toBe('pending');
   await expect(forms.publish(actor,sourceId,sheet.version,randomUUID(),operation.input.patternOrder)).rejects.toMatchObject({code:'ORDER_TIME_REQUEST_REQUIRED'});
   expect((await identity.developmentDrafts(actor,1,designStyleNo)).items).toEqual([]);
   expect((await identity.developmentDrafts(actor,1,designStyleNo,false,'followup')).items[0]).toMatchObject({sourceId,approvalState:'pending',canDiscard:false});
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
   const returned=await requests.close(actor,pending.requestId,{expectedVersion:pending.version,reason:'TEST return before original publication'},randomUUID(),'returned');
   expect(returned.state).toBe('returned');
   expect((await identity.developmentDrafts(actor,1,designStyleNo)).items).toEqual([]);
   expect((await identity.developmentDrafts(actor,1,designStyleNo,false,'followup')).items[0]).toMatchObject({sourceId,approvalState:'returned',canDiscard:true});
   return {sheet,category,price};
  });
  h.setCollectionScene(scene);
   const returnedTab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
   try{
    await returnedTab.page.getByRole('tab',{name:/待审批-未发布/}).click();
    const row=returnedTab.page.getByRole('row').filter({hasText:designStyleNo});
    await row.getByText('已退回',{exact:true}).waitFor();
    expect(await row.getByRole('link',{name:'查看原时效申请',exact:true}).count()).toBe(0);
    expect(await row.getByRole('button',{name:`删除草稿 ${designStyleNo}`,exact:true}).count()).toBe(1);
    await row.getByRole('button',{name:`继续编辑草稿 ${designStyleNo}`,exact:true}).click();
    const field=returnedTab.page.getByRole('textbox',{name:'设计款号',exact:true});
    await field.waitFor();expect(await field.inputValue()).toBe(designStyleNo);
    expect(await returnedTab.page.getByRole('button',{name:'保存开发资料草稿',exact:true}).count()).toBe(1);
   }finally{await returnedTab.close();h.setCollectionScene(undefined);}
  const saved=await h.f.runtime.run(scene,actor,async()=>{
   const {sheet,category,price}=returnedBasis;
   await expect(forms.publish(actor,sourceId,sheet.version,randomUUID(),{categoryId:category.price_id,priceVersion:price.version+1000})).rejects.toMatchObject({code:'PRICE_CHANGED'});
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
   expect(await new OrderTimePlanRepository(h.db).current({kind:'source',id:sourceId})).toBeNull();
   expect((await forms.read(actor,sourceId)).version).toBe(sheet.version);
   const valid={categoryId:category.price_id,priceVersion:price.version},key=randomUUID();
   const sameSource=await Promise.all([key,randomUUID()].map(id=>forms.publish(actor,sourceId,sheet.version,id,valid)));
   for(const value of sameSource)expect(value).toMatchObject({sourceId,version:sheet.version+1,publishedAt:publication});
   expect(await forms.publish(actor,sourceId,sheet.version,key,valid)).toEqual(sameSource[0]);
   expect((await h.db.query("SELECT count(*)::int AS n FROM audit_events WHERE action='digital_development_first_published' AND entity_id=$1",[sourceId])).rows[0]!.n).toBe(1);
   expect((await h.db.query("SELECT effective FROM digital_order_time_subjects WHERE source_id=$1",[sourceId])).rows).toEqual([{effective:true}]);
   const creation=await orderTimeCreated(h.db,{kind:'source',id:sourceId});
   expect(creation).toMatchObject({at:publication});
   const plan=await new OrderTimePlanRepository(h.db).current({kind:'source',id:sourceId});
   expect(plan).toBeTruthy();
   return {creation,plan};
  });
  h.setCollectionScene(scene);
  await verifyCreationDetail(sourceId,'development',[{label:'创建纯开发',at:publication,target:sourceId}]);
  const workList=await h.open(actor.actorId,1165,{},`/ui/digital-production?workspace=designer&section=workspace&search=${encodeURIComponent(designStyleNo)}`);
  try{
   const {page}=workList,link=page.locator(`#development-open-${sourceId}`);
   await link.waitFor();
   expect(await page.locator('style[data-designer-style="astryx-v0.7.16"]').count()).toBe(1);
   expect(await link.evaluate(element=>element.tagName)).toBe('A');
   const destination=new URL((await link.getAttribute('href'))!,page.url());
   expect(destination.searchParams.get('development')).toBe(sourceId);
   expect(destination.searchParams.get('search')).toBe(designStyleNo);
   await link.focus();
   await page.keyboard.press('Enter');
   await page.getByRole('heading',{name:'本单资料',exact:true}).waitFor();
   expect(new URL(page.url()).searchParams.get('development')).toBe(sourceId);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await link.waitFor();
   expect(new URL(page.url()).searchParams.get('search')).toBe(designStyleNo);
   await expect.poll(()=>link.evaluate(element=>document.activeElement===element)).toBe(true);
   const beforeOpen=h.requests.length;
   await link.click();
   await page.getByRole('button',{name:'发起复版',exact:true}).waitFor();
   expect(h.requests.slice(beforeOpen).filter(call=>call.session===workList.session&&['POST','PUT','PATCH'].includes(call.method)
    &&call.path.startsWith(`/api/digital-production/sources/${sourceId}/development`))).toEqual([]);
  }finally{await workList.context.close();}
  const rounds=new DevelopmentRoundService(h.db,true,h.patternOrders),originalSheet=await forms.read(actor,sourceId);
  const originalComment='TEST 原已保存客户评语';
  await h.f.runtime.run(scene,actor,()=>rounds.save(actor,sourceId,{expectedDraftVersion:0,revision:{basedOnRound:1,
    document:originalSheet.document!,origin:'客户新增要求',customerComment:originalComment,internalProblem:'',explanation:'TEST 保留原复版资料',
    categories:['其他'],affectedNodes:['车板'],outputKind:'整件样板'}},randomUUID()));
  const resume=await h.open(actor.actorId,1165,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
  try{
   const edit=resume.page.getByRole('button',{name:'编辑版单',exact:true});
   await edit.waitFor();
   expect(await edit.getAttribute('title')).toBe('继续修订草稿');
   await edit.click();
   await resume.page.locator('#development-revision').waitFor();
   expect(await resume.page.getByRole('textbox',{name:/客户原评语/}).inputValue()).toBe(originalComment);
   expect((await rounds.read(actor,sourceId)).draft.version).toBe(1);
   expect((await forms.read(actor,sourceId)).version).toBe(originalSheet.version);
  }finally{await resume.context.close();}
  const formal='2026-11-19T06:18:09.789Z';
  await h.f.advance(scene,formal);
  const created=await h.f.runtime.run(scene,actor,async()=>{
   const formalInput=DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo,temporaryStyleNo:null,
    orderDate:'2026-11-19',contractDeliveryDate:null,requiresColorMatching:false,salesYear:2027,salesSeries:'P03',
    productionPlanning:{craftSteps:[],preshrink:false},lines:[{formalPoNo:designStyleNo+'-PO',color:'黑',
     deliveryDate:null,customerDeliveryDate:'2027-03-01',sizes:[{size:'M',quantity:2}]}]});
   await expect(identity.createOrder(actor,{...formalInput,designStyleNo:'TEST-MISMATCH'},randomUUID(),sourceId)).rejects.toThrow();
   expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
   const key=randomUUID(),order=await identity.createOrder(actor,formalInput,key,sourceId);
   expect(await identity.createOrder(actor,formalInput,key,sourceId)).toEqual(order);
   expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount).toBe(1);
   expect(await orderTimeCreated(h.db,{kind:'order',id:order.productionOrderId})).toMatchObject({at:formal});
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toEqual(saved.creation);
   expect(await new OrderTimePlanRepository(h.db).current({kind:'source',id:sourceId})).toEqual(saved.plan);
   const directStyle='TEST-DIRECT-'+randomUUID();
   const direct=await identity.createOrder(actor,{...formalInput,designStyleNo:directStyle,
    lines:formalInput.lines.map(line=>({...line,formalPoNo:directStyle+'-PO'}))},randomUUID());
   expect(direct.sourceId).toBeNull();
   expect(await orderTimeCreated(h.db,{kind:'order',id:direct.productionOrderId})).toMatchObject({at:formal});
   return {converted:order.productionOrderId,direct:direct.productionOrderId};
  });
  await verifyCreationDetail(created.converted,'converted',[{label:'创建纯开发',at:publication,target:sourceId},{label:'创建正式订单',at:formal,target:created.converted}]);
  await verifyCreationDetail(created.direct,'direct',[{label:'创建正式订单',at:formal,target:created.direct}]);
  await h.f.runtime.run(scene,actor,async()=>{
   const designer=h.f.people['sample-designer']!,policy=new DigitalProductionAccessPolicy(h.db),query=new DigitalJourneyQuery(h.db);
   // Preserve a narrowly authorized historical association in this synthetic
   // schema. Production attachment commands intentionally enforce one creator.
   const original=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-SOURCE-ONLY-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const origin=await orderTimeCreated(h.db,{kind:'source',id:original.sourceId});
   expect(origin?.at).toBe(formal);
   const unlinked=await query.read(designer,original.sourceId,undefined,true);
   const projection=(journey:typeof unlinked)=>journey.stages.flatMap(stage=>stage.nodes).filter(node=>node.key!=='order_information')
    .map(node=>[node.instanceId,node.state,node.countsInProgress]);
   const sourceFact=(journey:typeof unlinked)=>journey.stages.flatMap(stage=>stage.nodes).find(node=>node.key==='order_information');
   expect(sourceFact(unlinked)).toMatchObject({actualAt:formal,records:[{domain:'source',id:original.sourceId}]});
   await h.db.query('UPDATE digital_production_orders SET source_id=$2 WHERE production_order_id=$1',[created.direct,original.sourceId]);
   expect(await policy.allowed(designer,'source',original.sourceId,'technical')).toBe(true);
   expect(await policy.allowed(designer,'order',created.direct,'technical')).toBe(false);
   const restricted=await query.read(designer,original.sourceId,undefined,true);
   expect(restricted.cockpitCreationDetails?.map(entry=>entry.subject)).toEqual(['source']);
   expect(sourceFact(restricted)).toMatchObject({actualAt:formal,records:[{domain:'source',id:original.sourceId}],countsInProgress:false});
   const scopedRaw=await query.read(designer,original.sourceId);
   expect(restricted.progress).toEqual(scopedRaw.progress);
   expect(projection(restricted)).toEqual(projection(scopedRaw));
  });

 });
 it('applies a real manager approval to publish and confirm a complete draft in one native transaction with both exact clocks',async()=>{
  const designer=h.f.people['sample-designer']!,manager=h.f.root;
  const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),requests=h.orderTimeRequests!;
  const designStyleNo='TEST-APPROVAL-FIRST-'+randomUUID(),scene=await h.f.scene('2026-11-19T01:30:00.000Z');
  const {pending,sourceId}=await h.f.runtime.run(scene,designer,async()=>{
   const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
   const category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
   const price=await new PatternRoomPriceService(h.db).quote(manager,'category',category.price_id);
   const order=InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo,temporaryStyleNo:null,
    orderDate:'2026-11-19',contractDeliveryDate:null,requiresColorMatching:false,salesYear:2027,salesSeries:'P03',
    lines:[{formalPoNo:designStyleNo+'-PO',color:'黑',deliveryDate:null,customerDeliveryDate:'2027-03-01',sizes:[{size:'M',quantity:'2'}]}]});
   const sheet=await forms.save(designer,sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,
    files:[{attachmentId:await h.f.image(designer),kind:'款图'}],patternCategoryId:category.price_id,
    customerOrderDraft:{withOrder:true,stage:'formal',order},productionPlanning:{craftSteps:[],preshrink:false}}},randomUUID());
   const operation={kind:'development_publish' as const,sourceId,input:{expectedVersion:sheet.version,patternOrder:{categoryId:category.price_id,priceVersion:price.version}}};
   const check=await requests.check(designer,operation);
   const pending=await requests.submit(designer,{operation,fingerprint:check.fingerprint,reason:'TEST native formal execution on manager approval'},randomUUID());
   expect(pending.state).toBe('pending');
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
   expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount).toBe(0);
   return {pending,sourceId};
  });
  const approvedAt='2026-11-19T04:15:25.555Z';
  await h.f.advance(scene,approvedAt);
  const orderId=await h.f.runtime.run(scene,manager,async()=>{
   const review=await requests.read(manager,pending.requestId),key=randomUUID();
   const input={expectedVersion:review.version,fingerprint:review.check.fingerprint,overrides:{},acceptLate:false};
   const applied=await requests.apply(manager,pending.requestId,input,key);
   expect(applied.state).toBe('applied');
   const orderId=applied.result?.orderId;
   expect(orderId).toBeTruthy();
   expect(await requests.apply(manager,pending.requestId,input,key)).toEqual(applied);
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toMatchObject({at:approvedAt});
   expect(await orderTimeCreated(h.db,{kind:'order',id:orderId!})).toMatchObject({at:approvedAt});
   expect((await h.db.query(`SELECT a.actor_id,a.after_state->>'createdBy' AS designer_id
    FROM digital_development_first_publications p JOIN audit_events a ON a.id=p.event_id WHERE p.source_id=$1`,[sourceId])).rows)
    .toEqual([{actor_id:manager.actorId,designer_id:designer.actorId}]);
   expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[sourceId])).rowCount).toBe(1);
   return orderId!;
  });
  h.setCollectionScene(scene);
  await verifyCreationDetail(orderId,'approved-formal',[{label:'创建正式订单',at:approvedAt,target:orderId}]);
  const detail=await h.f.runtime.run(scene,manager,()=>new DigitalJourneyQuery(h.db).read(manager,orderId,undefined,true));
  expect(detail.cockpitCreation).toEqual({developmentCreatedAt:approvedAt,orderCreatedAt:approvedAt,developmentPublishedWithOrder:true});
  const creator=(await h.db.query<{display_name:string}>('SELECT display_name FROM app_users WHERE id=$1',[designer.actorId])).rows[0]!.display_name;
  expect(designer.actorId).not.toBe(manager.actorId);
  expect(detail.cockpitCreationDetails?.map(entry=>entry.creator?.name)).toEqual([creator,creator]);

  const name=(await h.db.query<{display_name:string}>('SELECT display_name FROM app_users WHERE id=$1',[designer.actorId])).rows[0]!.display_name;
  expect(detail.cockpitCreationDetails).toMatchObject([
   {subject:'source',at:approvedAt,creator:{name},record:{id:sourceId}},
   {subject:'order',at:approvedAt,creator:{name},record:{id:orderId}}
  ]);
  const canonical=detail.stages.flatMap(stage=>stage.nodes).find(node=>node.key==='order_information');
  expect(canonical?.records[0]).toMatchObject({domain:'source',id:sourceId});
  expect(detail.cockpitCreationDetails?.find(entry=>entry.subject==='order')?.record)
   .toMatchObject({domain:'order',id:orderId});
  const otherScene=await h.f.scene('2026-11-18T09:00:00.000Z');
  await h.f.runtime.run(otherScene,manager,()=>identity.createSource(manager,{developmentType:'头版',designStyleNo:'TEST-OTHER-SCENE-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID()));
  // A collection uses the installed per-resource clock reader, just as the
  // original GET does. A single command scene cannot read its neighbors.
  {
   const repo=new JourneyFactRepository(h.db),query=new DigitalJourneyQuery(h.db,{listReadMode:'indexed'});
   const filter=JourneyFilterSchema.parse({scope:'production',search:designStyleNo});
   await repo.buildOne({kind:'order',id:orderId});
   const read=()=>query.list(manager,filter);
   expect(await read()).toMatchObject({total:1,items:[{orderId,sourceId}]});
   const original=(await h.db.query('SELECT created_business_time FROM digital_order_time_subjects WHERE production_order_id=$1',[orderId])).rows[0]!.created_business_time;
   await h.db.query("UPDATE digital_order_time_subjects SET created_business_time='{}' WHERE production_order_id=$1",[orderId]);
   try{
    expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toMatchObject({at:approvedAt});
    expect(await read()).toMatchObject({total:null,items:[],freshness:{failed:1}});
   }finally{await h.db.query('UPDATE digital_order_time_subjects SET created_business_time=$2 WHERE production_order_id=$1',[orderId,original]);}
   expect((await read()).total).toBe(1);
  }
 });

 it('reuses a legacy provisional identity without rewriting historical clocks and blocks an already frozen draft',async()=>{
  const legacy=await businessAnchorFixture(url!,{throughVersion:'0295_order_time_rewash_input'});
  try{
   const identity=new DigitalProductionIdentityService(legacy.db,true),forms=new DigitalDevelopmentService(legacy.db,true),actor=legacy.root;
   const source=async(prefix:string)=>(await identity.createSource(actor,{developmentType:'头版',
    designStyleNo:`TEST-${prefix}-${randomUUID()}`,temporaryStyleNo:null,customerCode:null},randomUUID())).sourceId;
   const save=async(id:string)=>forms.save(actor,id,{expectedVersion:0,document:{...initialDevelopmentDocument(),quantity:1,
    files:[{attachmentId:await legacy.image(actor),kind:'款图'}]}},randomUUID());
   const frozen=await source('FROZEN');const frozenDraft=await save(frozen);
   await prepareRewashSettings(legacy);
   const published=await source('HISTORICAL');const publishedDraft=await save(published);
   await forms.publish(actor,published,publishedDraft.version,randomUUID());
   const provisional=await source('PROVISIONAL');const pending=await save(provisional);
   const tables=['digital_development_sla_plans','digital_timeline_adoptions','digital_order_time_plan_versions','digital_order_time_subjects'];
   const snapshot=async(id:string)=>await Promise.all(tables.map(table=>legacy.db.query(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE source_id=$1 ORDER BY to_jsonb(t)::text`,[id]).then(result=>result.rows)));
   const beforePublished=await snapshot(published),beforeFrozen=await snapshot(frozen);
   const oldOrigin=await orderTimeCreated(legacy.db,{kind:'source',id:provisional});
   expect(oldOrigin).toBeTruthy();
   const migration=await readFile(releaseSqlUrl('0296_development_first_publication.sql'),'utf8');
   await legacy.db.query(migration);
   expect(await orderTimeCreated(legacy.db,{kind:'source',id:provisional})).toBeNull();
   expect(await orderTimeCreated(legacy.db,{kind:'source',id:frozen})).toBeNull();
   await expect(forms.publish(actor,frozen,frozenDraft.version,randomUUID())).rejects.toMatchObject({code:'DEVELOPMENT_DRAFT_TIMELINE_CONFLICT'});
   expect(await snapshot(frozen)).toEqual(beforeFrozen);
   const effective=await forms.publish(actor,provisional,pending.version,randomUUID());
   const newOrigin=await orderTimeCreated(legacy.db,{kind:'source',id:provisional});
   expect(newOrigin).toMatchObject({at:effective.publishedAt});
   expect(newOrigin?.evidence).not.toBe(oldOrigin?.evidence);
   expect((await legacy.db.query('SELECT creation_event_ref,created_business_time FROM digital_order_time_subjects WHERE source_id=$1',[provisional])).rows[0]).toMatchObject({
    creation_event_ref:oldOrigin?.evidence,created_business_time:{now:oldOrigin?.at}
   });
   expect(await snapshot(published)).toEqual(beforePublished);
  }finally{await legacy.dispose();}
 });

 it('saves the first document when a reservation is reopened on another Beijing calendar day',async()=>{
  const actor=h.f.root,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true,h.patternOrders);
  const designStyleNo='TEST-RESERVE-LATER-DAY-'+randomUUID();
  const {sourceId}=await identity.createSource(actor,{developmentType:'头版',designStyleNo,temporaryStyleNo:null,customerCode:null},randomUUID(),true);
  const reserved=await forms.read(actor,sourceId);
  expect(reserved.version).toBe(0);
  expect(reserved.developmentCreatedDate).toBeUndefined();
  const origin=reserved.draftDocumentDate!;
  expect(origin).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const later=new Date(Date.parse(origin)+86400000).toISOString().slice(0,10);
  const {page,context}=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   await page.route('**/api/digital-production/options*',async route=>{
    const response=await route.fetch(),body=await response.json();
    await route.fulfill({response,json:{...body,serverToday:later}});
   });
   await page.getByRole('heading',{name:'开发草稿箱',exact:true}).waitFor();
   await page.getByRole('button',{name:designStyleNo,exact:true}).click();
   const saved=page.waitForResponse(response=>response.url().endsWith(`/sources/${sourceId}/development`)&&response.request().method()==='PUT');
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   const response=await saved;
   expect(response.status(),await response.text()).toBe(200);
   expect(response.request().postDataJSON().document.orderDate).toBe(origin);
   expect((await forms.read(actor,sourceId)).document?.orderDate).toBe(origin);
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
  }finally{await page.unrouteAll({behavior:'wait'});await context.close();}
 });

 it('reads the authorized original reservation receipt when creation is paused and preserves the unknown command on browser reload',async()=>{
  const actor=h.f.root,style='TEST-PAUSED-RECEIPT-'+randomUUID(),tab=await h.open(actor.actorId,390,{},'/ui/digital-production?workspace=designer&section=create');
  const {page,session}=tab;
  try{
   await openNewWizard(page);
   await page.getByRole('textbox',{name:'设计款号',exact:true}).fill(style);
   let originalKey='',sourceId='';
   await page.route('**/api/digital-production/sources/drafts',async route=>{
    if(route.request().method()!=='POST'){await route.continue();return;}
    const response=await route.fetch();
    expect(response.status()).toBe(200);
    sourceId=(await response.json()).sourceId;originalKey=route.request().headers()['idempotency-key']!;
    await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_ACK_LOST',message:'TEST 原回执不可用'}})});
   });
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   await page.getByRole('alert').filter({hasText:'提交结果待核对'}).waitFor();
   const paused=new DigitalProductionIdentityService(h.db,false);
   expect(await paused.developmentDraftReceipt(actor,originalKey)).toEqual({sourceId});
   const designer=h.f.people['sample-designer']!;
   expect(await paused.developmentDraftReceipt(designer,originalKey)).toEqual({sourceId:null});
   const ownKey=randomUUID(),owned=await new DigitalProductionIdentityService(h.db,true).createSource(designer,{
    developmentType:'头版',designStyleNo:'TEST-EXISTING-READ-'+randomUUID(),temporaryStyleNo:null,customerCode:null},ownKey,true);
   const reader={...designer,authorizationCapabilities:['digital_production:view']};
   expect(await paused.developmentDraftReceipt(reader,ownKey)).toEqual(owned);
   expect((await new DigitalDevelopmentService(h.db,true).read(reader,owned.sourceId)).canEdit).toBe(false);
   const pausedForm=new DigitalDevelopmentService(h.db,false,h.patternOrders);
   expect((await pausedForm.read(actor,sourceId)).canEdit).toBe(false);
   await page.route('**/api/digital-production/options',async route=>{
    const response=await route.fetch();await route.fulfill({response,json:{...await response.json(),creationEnabled:false}});
   });
   await page.route('**/api/digital-production/sources/'+sourceId+'/development',async route=>{
    if(route.request().method()!=='GET'){await route.continue();return;}
    await route.fulfill({json:await pausedForm.read(actor,sourceId)});
   });
   await page.reload();
   await page.getByRole('heading',{name:'原创建提交结果待核对',exact:true}).waitFor();
   const checkReceipt=page.getByRole('button',{name:'查上次结果',exact:true});
   expect(await checkReceipt.evaluate(button=>{
    const scope=button.closest('.dx-designer-astryx');
    return Boolean(scope?.querySelector('style[data-designer-style="astryx-v0.7.16"]')&&
      getComputedStyle(button).getPropertyValue('--font-family-body').trim()&&document.documentElement.lang==='zh-CN');
   })).toBe(true);
   await checkReceipt.focus();
   await checkReceipt.press('Enter');
   await page.getByRole('alert').filter({hasText:'已核对原草稿回执。当前没有编辑权限'}).waitFor();
   expect(h.requests.filter(row=>row.session===session&&['POST','PUT'].includes(row.method)&&row.path.includes('/sources'))).toHaveLength(1);
   const reads=h.requests.filter(row=>row.session===session&&row.path==='/api/digital-production/sources/drafts/receipt');
   expect(reads).toHaveLength(1);expect(reads[0]?.key).toBe(originalKey);
   expect(await orderTimeCreated(h.db,{kind:'source',id:sourceId})).toBeNull();
  }finally{await page.unrouteAll({behavior:'wait'});await tab.context.close();}
 });

 it('retains an acknowledged-server but browser-unknown source creation across real reload without issuing a duplicate source command',async()=>{
  const tab=await h.open(h.f.root.actorId,390,{},'/ui/digital-production?workspace=designer&section=create'),style='TEST-CREATION-UNKNOWN-'+randomUUID();let attempts=0;
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());await openNewWizard(page);await page.getByRole('textbox',{name:'设计款号',exact:true}).fill(style);
   await page.route('**/api/digital-production/sources/drafts',async route=>{if(route.request().method()!=='POST'){await route.continue();return;}attempts++;const response=await route.fetch();expect(response.status(),await response.text()).toBe(200);await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_CREATE_ACK_LOST',message:'TEST 已创建但原回执丢失'}})});});
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();await page.getByRole('alert').filter({hasText:'提交结果待核对'}).waitFor();
   const prior=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('dx:development-creation:')).map(([,value])=>JSON.parse(value)));expect(prior[0]).toMatchObject({phase:'pending',sourceId:null,original:{path:'sources/drafts',method:'POST'}});expect(prior[0].original.key).toBeTruthy();
   await page.reload();await page.getByRole('heading',{name:'原创建提交结果待核对',exact:true}).waitFor();await page.waitForTimeout(2700);
   expect(await page.getByRole('textbox',{name:'设计款号',exact:true}).count()).toBe(0);
   const next=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('dx:development-creation:')).map(([,value])=>JSON.parse(value)));
   expect(next[0].original).toEqual(prior[0].original);expect(attempts).toBe(1);
   await page.getByRole('button',{name:'查上次结果',exact:true}).click();
   const restored=page.getByRole('textbox',{name:'设计款号',exact:true});await restored.waitFor();expect(await restored.inputValue()).toBe(style);
   const receipt=h.requests.filter(row=>row.session===tab.session&&row.method==='GET'&&row.path==='/api/digital-production/sources/drafts/receipt');
   expect(receipt).toHaveLength(1);expect(receipt[0]!.key).toBe(prior[0].original.key);
   expect((await h.db.query('SELECT source_id FROM digital_production_sources WHERE design_style_no=$1',[style])).rowCount).toBe(1);
   expect(h.requests.filter(row=>row.session===tab.session&&row.method==='PUT'&&row.path.includes('/development'))).toEqual([]);
  }catch(error){await writeFile(join(h.evidence,'unknown-create-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it.each(['publish','confirm'] as const)('restores native original %s after actual reload and confirms it by one original-key GET with no command replay',async operation=>{
  const actor=h.f.root,style='TEST-CREATION-'+operation+'-'+randomUUID(),source=await new DigitalProductionIdentityService(h.db,true).createSource(actor,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:operation==='confirm'?'PD':null},randomUUID());
  const forms=new DigitalDevelopmentService(h.db,true,h.patternOrders),category=(await h.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!,price=await new PatternRoomPriceService(h.db).quote(actor,'category',category.price_id);
  const now=new Date();
  const order=operation==='confirm'?InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:style,temporaryStyleNo:null,primaryMerchandiserId:h.f.people.merchandiser!.actorId,orderDate:beijingCalendarDate(now),contractDeliveryDate:null,requiresColorMatching:false,salesYear:2027,salesSeries:'P03',lines:[{formalPoNo:style+'-PO',color:'黑',deliveryDate:null,customerDeliveryDate:beijingCalendarDate(new Date(now.getTime()+180*86400000)),sizes:[{size:'M',quantity:'2'}]}]}):null;
  let sheet=await forms.save(actor,source.sourceId,{expectedVersion:0,document:{...initialDevelopmentDocument(),templateConfirmed:true,sizeTableInitialized:true,quantity:1,files:[{attachmentId:await h.f.image(actor),kind:'款图'}],patternCategoryId:category.price_id,...(order?{productionPlanning:{craftSteps:[],preshrink:false},customerOrderDraft:{withOrder:true,stage:'formal',order}}:{})}},randomUUID());
  if(operation==='confirm')sheet=await forms.publish(actor,source.sourceId,sheet.version,randomUUID(),{categoryId:category.price_id,priceVersion:price.version});
  const tab=await h.open(actor.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());await openNewWizard(page);await page.getByRole('textbox',{name:'设计款号',exact:true}).fill(style);
   // Isolated restoration fixture: the source/document are prepared by their
   // real services, and this is the same bound state following an acknowledged
   // original draft save. Publication and receipt lookup below are unmocked.
   await page.evaluate(({sheet,categoryId,priceVersion,order})=>{
    const key=Object.keys(sessionStorage).find(key=>key.startsWith('dx:development-creation:'))!,draft=JSON.parse(sessionStorage.getItem(key)!);
    draft.phase='bound';draft.sourceId=sheet.sourceId;draft.version=sheet.version;
    draft.snapshot.document=sheet.document;draft.snapshot.quantityInput='1';draft.snapshot.patternChoice={categoryId,priceVersion};
    draft.snapshot.measurementIds=sheet.document!.measurements.map(()=>crypto.randomUUID());
    if(order){draft.snapshot.intent='certain_order';draft.snapshot.form=order;draft.snapshot.poSizeIds=Array.from({length:Math.max(...order.lines.map(line=>line.sizes.length))},()=>crypto.randomUUID());}
    sessionStorage.setItem(key,JSON.stringify(draft));
   },{sheet,categoryId:category.price_id,priceVersion:price.version,order});
   await page.reload();await page.getByRole('textbox',{name:'设计款号',exact:true}).waitFor();await wizardNext(page);
   if(operation==='publish'){
    await page.getByText(/^执行单价：/).waitFor();
    await fillRequiredCraft(page);
    const making=page.getByRole('table',{name:'颜色尺码与制作件数',exact:true});
    expect(await making.count()).toBe(0);
   }else await wizardNext(page);
   const path=`/api/digital-production/sources/${source.sourceId}/${operation==='publish'?'development/publish':'confirm'}`,attempts:Array<{key:string|undefined;body:string|null}>=[];
   await page.route('**'+path,async route=>{attempts.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});const result=await route.fetch();expect(result.status(),await result.text()).toBe(200);await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEST_NATIVE_PUBLISH_ACK_LOST',message:'TEST 原发布已提交但回执丢失'}})});});
   await page.getByRole('button',{name:operation==='publish'?'提交开发单':'提交并确认订单',exact:true}).click();await page.getByRole('region',{name:'原提交结果待核对',exact:true}).waitFor();expect(attempts).toHaveLength(1);
   const pending=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('dx:development-creation:')).map(([,value])=>JSON.parse(value)));expect(pending[0]).toMatchObject({phase:'pending',sourceId:source.sourceId,native:{operation,sourceId:source.sourceId,key:attempts[0]!.key}});
   await page.reload();await page.getByRole('heading',{name:'原创建提交结果待核对',exact:true}).waitFor();await page.waitForTimeout(2700);expect(attempts).toHaveLength(1);
   await page.getByRole('button',{name:'查上次结果',exact:true}).click();await page.locator('.dx-doc-toolbar .dx-doc-status').filter({hasText:/^已发布 ·/}).waitFor();
   const lookups=h.requests.filter(row=>row.session===tab.session&&row.method==='GET'&&row.path.includes('/development/submission-receipt?'));expect(lookups).toHaveLength(1);expect(new URL(lookups[0]!.path,h.base).searchParams.get('key')).toBe(attempts[0]!.key);expect(new URL(lookups[0]!.path,h.base).searchParams.get('operation')).toBe(operation);expect(attempts).toHaveLength(1);
   expect((await forms.read(actor,source.sourceId)).status).toBe('published');expect((await h.db.query('SELECT 1 FROM digital_production_orders WHERE source_id=$1',[source.sourceId])).rowCount).toBe(operation==='confirm'?1:0);expect((await h.db.query("SELECT 1 FROM audit_events WHERE entity_id=$1 AND action='development_publish'",[source.sourceId])).rowCount).toBe(1);
   expect(await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith('dx:development-creation:')))).toEqual([]);
  }catch(error){await writeFile(join(h.evidence,'native-publish-reload-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
 it('preserves the minimal successful source acknowledgement when the following sheet read fails and resumes that same source on explicit save after reload',async()=>{
  const fault:SettingsBrowserFault={},tab=await h.open(h.f.root.actorId,1165,fault,'/ui/digital-production?workspace=designer&section=create'),style='TEST-CREATION-READ-FAIL-'+randomUUID();let sourceId='',creates=0;
  try{
   const page=tab.page;page.on('dialog',dialog=>void dialog.accept());await openNewWizard(page);await page.getByRole('textbox',{name:'设计款号',exact:true}).fill(style);
   await page.route('**/api/digital-production/sources/drafts',async route=>{if(route.request().method()!=='POST'){await route.continue();return;}creates++;const result=await route.fetch();expect(result.status(),await result.text()).toBe(200);sourceId=(await result.json()).sourceId;fault.readPath=`/api/digital-production/sources/${sourceId}/development`;fault.failRead=true;await route.fulfill({response:result});});
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();await page.getByRole('alert').filter({hasText:'TEST 设置读取暂时失败'}).waitFor();
   const stored=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('dx:development-creation:')).map(([,value])=>JSON.parse(value)));expect(stored[0]).toMatchObject({phase:'bound',sourceId,version:null});expect(stored[0]).not.toHaveProperty('original');
   await page.reload();await page.getByRole('textbox',{name:'设计款号',exact:true}).waitFor();await page.waitForTimeout(2700);expect(creates).toBe(1);
   const saved=page.waitForResponse(response=>new URL(response.url()).pathname===`/api/digital-production/sources/${sourceId}/development`&&response.request().method()==='PUT');await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();expect((await saved).status()).toBe(200);expect(creates).toBe(1);expect((await h.db.query('SELECT source_id FROM digital_production_sources WHERE design_style_no=$1',[style])).rows).toEqual([{source_id:sourceId}]);
  }catch(error){await writeFile(join(h.evidence,'source-known-followup-read-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });
});

(url?describe:describe.skip)('WH-01 original warehouse receipt reconciliation',()=>{
 it('keeps the two H1 receipts distinct through the assigned warehouse user and original batch panel',()=>compareBatches(false));
 it('S05 counts 26.9 and 0.1 only after approval and separates replacement colour from archived receipts',()=>compareBatches(true));
 async function compareBatches(fractional:boolean){
  const priorQuantity=fractional?26.9:300,newQuantity=fractional?'0.1':'20';
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-wh01-native-')),
   {fullApp:true,workbenchNumberedCreation:true});
  try{
   const now=new Date().toISOString(),scene=await h.f.scene(now),warehouse=h.f.people.warehouse!,merch=h.f.people.merchandiser!;
   const root=h.f.root,identity=new DigitalProductionIdentityService(h.db,true),readiness=new ProductionReadinessService(h.db);
   const instructions=new ProductionInstructionService(h.db,true);
   const po='TEST-WH01-PO-'+randomUUID(),style='TEST-WH01-'+randomUUID(),materialId=randomUUID();
   const orderDate=beijingCalendarDate(new Date(now)),delivery=beijingCalendarDate(new Date(Date.parse(now)+60*86400000));
   const baseline=await h.f.runtime.run(scene,root,async()=>{
    const order=await identity.createOrder(root,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
     designStyleNo:style,orderDate,salesYear:Number(orderDate.slice(0,4)),salesSeries:'P03',requiresColorMatching:false,
     primaryMerchandiserId:merch.actorId,lines:[{formalPoNo:po,color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:2}]}]}),randomUUID());
    const orderId=order.productionOrderId,resource={kind:'order' as const,id:orderId};
    const initial=await instructions.read(merch,orderId);
    const saved=await instructions.save(root,orderId,{expectedVersion:initial.version,orderVersion:initial.currentOrderVersion,
     document:{...initialInstruction(),secondaryCraft:'无',preshrink:'无需预缩',
      fabrics:[{id:materialId,name:'TEST 原 PO 主布',part:'本身',colors:{},remarks:''}]}},randomUUID());
    const common={scopeRef:'whole',expectedVersion:0,state:'ready' as const,occurredAt:now,sourceDocumentVersion:null,recipientId:null,evidenceIds:[]};
    const handover=await readiness.record(root,resource,{...common,kind:'design_handover',quantities:[],
     note:'TEST original handover',orderInstructionVersion:saved.version,recipientId:merch.actorId},randomUUID());
    const purchase={materialId,lineId:handover.lines[0]!.lineId,name:'TEST 原 PO 主布',quantity:520,unit:'米'};
    await readiness.record(merch,resource,{...common,kind:'material_investment',quantities:[purchase],note:'TEST original purchase'},randomUUID());
    await readiness.assign(root,resource,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,
     colorConfirmationRole:null,reason:'TEST actual assigned warehouse role'},randomUUID());
    const original=await readiness.record(warehouse,resource,{...common,kind:'fabric_receipt',state:'partial',
     quantities:[{...purchase,materialId:null,quantity:priorQuantity}],evidenceIds:[await h.f.image(warehouse)],note:'TEST old original'},randomUUID());
    const [item]=await readiness.warehouseReceiptWork(warehouse,resource);
    await readiness.recordWarehouseReceiptBatch(warehouse,resource,{kind:item!.kind,scopeRef:item!.scopeRef,materialId,lineId:item!.lineId,
     supplierId:item!.basis.supplierId,unit:'米',investment:item!.purchase.original,materialFingerprint:item!.basis.adoptedRef,
     expectedReceiptVersion:0,quantity:newQuantity,occurredAt:now,note:'TEST new original',evidenceIds:[await h.f.image(warehouse)]},randomUUID());
    return {orderId,original:original.facts.find(row=>row.kind==='fabric_receipt')!};
   });
   h.setCollectionScene(scene);
   const tab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive');
   try{
    const page=tab.page,queue=page.getByRole('region',{name:'待收料',exact:true});
    await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料'}).fill(po);
    await queue.getByRole('button',{name:'搜索',exact:true}).click();
    const [read]=await Promise.all([page.waitForResponse(response=>response.url().endsWith('/warehouse-receipt-work')),
     queue.getByRole('link',{name:'实际收料',exact:true}).click()]);
    expect(await read.json()).toMatchObject([{reconciliation:{verified:{quantity:newQuantity},pending:[{quantity:{quantity:String(priorQuantity)}}]}}]);
    const work=page.getByRole('region',{name:'仓库实际收料',exact:true});
    await work.getByRole('heading',{name:'仓库实际收料',exact:true}).waitFor();
    await work.getByText(fractional?/已核 0\.1 米，另有 26\.9 米待核/:/已核 20 米，另有 300 米待核/).waitFor();
    await work.getByRole('button',{name:'核对历史实收',exact:true}).click();
    const section=work.getByRole('region',{name:'历史实收核对',exact:true});
    const original=section.getByRole('link',{name:fractional?/原数量行 · 26\.9 米/:/原数量行 · 300 米/});
    expect(new URL((await original.getAttribute('href'))!,page.url()).searchParams.get('originalMaterial')).toBe(baseline.original.recordId);
    const [originalTab]=await Promise.all([tab.context.waitForEvent('page'),original.click()]);
    try{await originalTab.getByText(fractional?/26\.9 米/:/300 米/).waitFor();}finally{await originalTab.close();}
    const choose=async(label:string,option:RegExp)=>{
     await section.getByRole('combobox',{name:label,exact:true}).click();await page.getByRole('option',{name:option}).click();
    };
    await choose('核对哪个原数量行',fractional?/26\.9 米/:/300 米/);
    await choose('对照原批次',fractional?/0\.1 米/:/20 米/);
    await choose('认定批次关系',/^独立到货$/);
    await section.getByRole('button',{name:'引用原数量行凭证 1'}).click();
    await section.getByRole('button',{name:'引用对照批原凭证 1'}).click();
    await section.getByRole('textbox',{name:'原数量行凭证编号'}).fill('TEST-DN-LEGACY');
    await section.getByRole('textbox',{name:'原数量行明细行号'}).fill('1');
    await section.getByRole('textbox',{name:'对照批凭证编号'}).fill('TEST-DN-NATIVE');
    await section.getByRole('textbox',{name:'对照批明细行号'}).fill('1');
    await section.getByRole('textbox',{name:'核对说明或撤销原因'}).fill('TEST 核对两个不同批次，不新增收料');
    await section.getByRole('button',{name:'确认核对关系',exact:true}).click();
    await section.getByText(fractional?/对账试算：采购 520 米，实收 27 米，待收 493 米/:/对账试算：采购 520 米，实收 320 米，待收 200 米/).waitFor();
    await work.getByText(/已实收：实际数量待核/).waitFor();
    await page.reload();
    await work.getByRole('button',{name:'核对历史实收',exact:true}).click();
    await section.getByText(fractional?/实收 27 米，待收 493 米/:/实收 320 米，待收 200 米/).waitFor();
    expect((await h.db.query("SELECT count(*)::int AS n FROM digital_preparation_material_versions WHERE resource_id=$1 AND kind='fabric_receipt'",[baseline.orderId])).rows[0]!.n).toBe(2);
    if(fractional)await h.f.runtime.run(scene,root,async()=>{
     const resource={kind:'order' as const,id:baseline.orderId},sha='a'.repeat(40);
     const prior=await warehouseReceiptCutover(h.db,'status',sha,'test-operator',{resource});
     expect((await readiness.warehouseReceiptWork(warehouse,resource))[0]?.received).toBeNull();
     await warehouseReceiptCutover(h.db,'activate',sha,'test-operator',{resource,sourceId:prior.sourceId,
      expectedGeneration:prior.generation,requestId:randomUUID(),reason:'TEST 两笔原独立实收采用',
      scopes:prior.scopes.map(({key,investment,basisRevision})=>({key,investment,basisRevision}))});
     const summary=await readiness.read(merch,resource);
     expect(summary.purchaseProgress).toMatchObject([{materialId,received:{quantity:'27',unit:'米'},pending:'493'}]);
     expect(summary.warehouseReceiptFacts).toBeUndefined();
     expect(await readiness.warehouseReceiptWork(warehouse,resource)).toMatchObject([{received:{quantity:'27'},balance:{procurementRemaining:'493'}}]);
     expect((await readiness.warehouseReceipts(warehouse,{search:po,page:1})).items).toMatchObject([{received:{quantity:'27'}}]);
     // Archive against the actual original PO and persisted independent
     // reconciliation. A later handover is the only changed input.
     const held=summary.facts.find(row=>row.kind==='design_handover')!;
     const changed={...held,version:held.version+1,handoverMaterials:[],
      investmentScopeBasis:{...held.investmentScopeBasis!,handoverVersion:held.version+1,materialIds:[],materialFingerprints:{}}};
     const archived=await readPriorPurchases(h.db,baseline.orderId,summary.history,changed,now);
     expect(archived).toMatchObject([{materialId,invested:'520',received:'27',pending:'493'}]);
     const invalid=summary.history.map(fact=>fact.recordId===baseline.original.recordId?
      {...fact,valid:false,invalidReasons:['原收料凭证已失效']}:fact);
     expect(await readPriorPurchases(h.db,baseline.orderId,invalid,changed,now)).toMatchObject([{received:null,pending:null}]);
     // Reuse the stored native receipt's purchase references in a shared
     // source projection. The only physical difference is garment colour.
     const subject={kind:'source' as const,id:randomUUID()};
     const fabric={materialId,category:'主布' as const,fabricType:'梭织' as const,name:'TEST 原 PO 主布',quantity:'520',color:'本白',garmentColor:'黑',supplier:'',specification:''};
     const row=preparationInvestmentScope([fabric]).rows[0]!,hash=preparationHash(row);
     const old={...held,resource:subject,handoverMaterials:[fabric],investmentScopeBasis:{...held.investmentScopeBasis!,
      materialFingerprints:{[materialId]:hash}}};
     expect(handoverMaterialFingerprint(row,fabric,[old])).toBe(hash);
     const blue={...fabric,garmentColor:'蓝'},next=handoverMaterialFingerprint(row,blue,[old]);
     expect(next).not.toBe(hash);
     const nextBasis={...old.investmentScopeBasis,handoverVersion:changed.version,materialFingerprints:{[materialId]:next}};
     const replacement={...old,version:changed.version,handoverMaterials:[blue],investmentScopeBasis:nextBasis};
     const investment=summary.facts.find(fact=>fact.kind==='material_investment')!;
     const batch=summary.history.find(fact=>fact.warehouseReceipt)!;
     const oldBatch={...batch,resource:subject,warehouseReceipt:{...batch.warehouseReceipt!,lineId:null,materialFingerprint:hash,quantity:'500'},
      scopeRef:'warehouse-receipt/'+materialId+'/shared'};
     const shared={...investment,resource:subject,investmentScopeBasis:old.investmentScopeBasis,investmentQuantityOccurrences:undefined,
      investmentMaterialOccurrences:{[materialId]:{fingerprint:hash,occurredAt:now}},quantities:[{...investment.quantities[0]!,lineId:null}]};
     const fresh={...shared,version:investment.version+1,investmentScopeBasis:nextBasis,quantities:[{...shared.quantities[0]!,quantity:30}],
      investmentMaterialOccurrences:{[materialId]:{fingerprint:next,occurredAt:now}}};
     const history=[old,shared,oldBatch,replacement,fresh];
     expect(deriveWarehouseReceiptWork({facts:[old,shared],history,lines:[]},now)).toMatchObject([{received:{quantity:'500'}}]);
     expect(deriveWarehouseReceiptWork({facts:[replacement,fresh],history,lines:[]},now)).toMatchObject([
      {purchase:{invested:{quantity:'30'}},received:null,activeBatches:[]}]);
     expect(await readPriorPurchases(h.db,baseline.orderId,history,replacement,now)).toMatchObject([{received:'500',pending:'20'}]);
    });
    if(fractional){
     await page.goto(new URL('/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(po),page.url()).href);
     const recent=page.getByRole('region',{name:'最近记录',exact:true});
     await recent.waitFor();
     expect((await recent.locator('p').allTextContents()).sort()).toEqual(['TEST 原 PO 主布入库 0.1 米','TEST 原 PO 主布入库 26.9 米']);
     await page.getByRole('region',{name:'仓库订单',exact:true}).getByText(style,{exact:true}).click();
     await page.locator('.wh-list article[data-expanded=true]').waitFor();
    }
   }finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}

 }
});

(url?describe:describe.skip)('WH-02 original warehouse and fabric report pages',()=>{
 it.each([{ordered:104,early:'90',late:'3.6',total:'93.6',pending:'10.4'},{ordered:100,early:'30',late:'80',total:'110',pending:'0'}])(
 '09-F1 adds two actual purchases and files one fabric report after $early and $late metres',async({ordered,early,late,total,pending})=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-wh02-native-')),
   {fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true,orderTimeModel:true});
  const first='2026-11-26T17:05:00.000Z',second='2026-11-26T17:08:00.000Z';
  try{
   await prepareRewashSettings(h.f);
   const {warehouse,merchandiser:merch,'sample-designer':designer}=h.f.people;
   const root=h.f.root,scene=await h.f.scene(first),materialId=randomUUID(),style='TEST-WH02-'+randomUUID(),po=style+'-PO';
   const requests=h.orderTimeRequests!,readiness=new ProductionReadinessService(h.db),instructions=new ProductionInstructionService(h.db,true);
   const operation={kind:'direct_order' as const,route:{craftSteps:[],preshrink:false},input:DigitalOrderCreateSchema.parse({
    customerCode:'PD',productGroup:'男装',designStyleNo:style,orderDate:beijingCalendarDate(new Date(first)),
    salesYear:2027,salesSeries:'P03',requiresColorMatching:false,primaryMerchandiserId:merch!.actorId,
    lines:[{formalPoNo:po,color:'黑',customerDeliveryDate:'2027-06-21',sizes:[{size:'M',quantity:2}]}],
   })};
   const submitted=await h.f.runtime.run(scene,designer!,async()=>{
    const check=await requests.check(designer!,operation);
    return requests.submit(designer!,{operation,fingerprint:check.fingerprint,reason:'TEST actual original formal order path'},randomUUID());
   });
   const orderId=await h.f.runtime.run(scene,root,async()=>{
    const read=await requests.read(root,submitted.requestId);
    const applied=await requests.apply(root,read.requestId,{expectedVersion:read.version,fingerprint:read.check.fingerprint,acceptLate:true,overrides:{}},randomUUID());
    expect(applied.state).toBe('applied');return applied.result!.orderId!;
   });
   const resource={kind:'order' as const,id:orderId};
   const handoff=await h.f.runtime.run(scene,root,async()=>{
    const initial=await instructions.read(merch!,orderId);
    const saved=await instructions.save(root,orderId,{expectedVersion:initial.version,orderVersion:initial.currentOrderVersion,
     document:{...initialInstruction(),secondaryCraft:'无',preshrink:'无需预缩',
      fabrics:[{id:materialId,name:'TEST 单次验布',part:'本身',colors:{},remarks:''}]}},randomUUID());
    const common={scopeRef:'whole',expectedVersion:0,state:'ready' as const,occurredAt:first,sourceDocumentVersion:null,
     recipientId:null,evidenceIds:[]};
    const handover=await readiness.record(root,resource,{...common,kind:'design_handover',orderInstructionVersion:saved.version,
     recipientId:merch!.actorId,quantities:[],note:'TEST adopted original receipt handover'},randomUUID());
    await readiness.assign(root,resource,{expectedVersion:0,warehouseWorkerId:warehouse!.actorId,colorConfirmationWorkerId:null,
     colorConfirmationRole:null,reason:'TEST actual assigned warehouse operator'},randomUUID());
    return handover;
   });
   h.setCollectionScene(scene);
   const hand=handoff.facts.find(row=>row.kind==='design_handover')!;
   const check=async(count:number)=>{
    const todos=await h.f.runtime.run(scene,merch!,()=>materialInvestmentTodos(h.db,merch!,{todoId:hand.recordId}));
    expect(todos).toHaveLength(count);
    const db=await h.db.connect();
    try{
     await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
     const actions=await readCockpitMaterialActions(db,[{id:orderId,sourceId:null,orderId,asOf:first}]);
     expect(actions.get(orderId)?.filter(row=>row.missingObject==='投面辅料')??[]).toHaveLength(count);
    }finally{await db.query('ROLLBACK');db.release();}
   };
   const board=async(done:boolean)=>{
    const tab=await h.open(root.actorId,1165,{},'/ui/digital-cockpit?selected='+orderId);
    try{
     const page=tab.page,flow=page.locator('.cockpit-flow-panel .cockpit-stages');
     await flow.getByRole('button',{name:'大货产前准备节点明细',exact:true}).click({timeout:14000});
     const detail=page.getByRole('region',{name:'小流程明细',exact:true});
     await writeFile(join(h.evidence,'board-'+String(done)+'.txt'),await detail.innerText());
     await detail.screenshot({path:join(h.evidence,'board-'+String(done)+'.png')});
     const investment=detail.locator('.cockpit-stage-milestone').filter({hasText:'投面辅料'});
     expect(await investment.innerText()).toContain(done?'实际：2026-11-27':'实际：未完成');
    }catch(error){console.error((await tab.page.locator('body').innerText()).slice(-650));throw error;}finally{await tab.close();}
   };
   const buy=async(amount:string,status:string)=>{
    const tab=await h.open(merch!.actorId,1165,{},'/ui/my-tasks?q='+encodeURIComponent(style));
    try{
     const page=tab.page,task=page.locator('a.my-todo-row').filter({hasText:'投面辅料'});
     await task.click({timeout:10000});
     const form=page.getByRole('group',{name:'投面辅料',exact:true});
     await form.getByLabel('本次交接物料').selectOption(materialId);
     await form.getByLabel('对应款色').selectOption(handoff.lines[0]!.lineId);
     await form.getByRole('combobox',{name:/^办理状态/}).selectOption(status);
     await form.getByLabel('实际数量').fill(amount);
     await form.getByLabel('单位',{exact:true}).fill('米');
     expect(await form.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
     await form.getByLabel('本次情况 / 订正原因').fill('TEST 本批投料');
     const [posted]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/production-readiness/materials')),
      form.getByRole('button',{name:'保存本项记录'}).click()]);
     expect(posted.status(),await posted.text()).toBe(200);
     expect(posted.request().postDataJSON()).not.toHaveProperty('occurredAt');
     const fact=(await posted.json()).facts.find((row:{kind:string})=>row.kind==='material_investment');
     expect(fact.occurredAt).toBe(status==='partial'?first:'2026-11-26T17:06:00.000Z');
     return fact;
    }catch(e){console.error((await tab.page.locator('body').innerText()).slice(-900));throw e;}finally{await tab.close();}
   };
   const receive=async(amount:string,expectedAt:string)=>{
    const tab=await h.open(warehouse!.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive');
    try{
     const page=tab.page,queue=page.getByRole('region',{name:'待收料',exact:true});
     await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料'}).fill(po);
     await queue.getByRole('button',{name:'搜索',exact:true}).click();
     await queue.getByRole('link',{name:'实际收料',exact:true}).click();
     await page.getByLabel('本次数量（米）').fill(amount);
     expect(await page.getByLabel('实际收料时间（北京时间）').count()).toBe(0);
     await page.getByLabel('收料说明（选填）').fill('TEST 本批原料');
     await selectReceiptImage(page,h);
     const [posted]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/warehouse-receipts')),
      page.getByRole('button',{name:'保存实际收料'}).click()]);
     expect(posted.ok(),await posted.text()).toBe(true);
     expect(posted.request().postDataJSON()).not.toHaveProperty('occurredAt');
     const [item]=await h.f.runtime.run(scene,warehouse!,()=>readiness.warehouseReceiptWork(warehouse!,resource));
     expect(item?.activeBatches).toContainEqual(expect.objectContaining({occurredAt:expectedAt,quantity:{quantity:amount,unit:'米'}}));
    }catch(e){console.error((await tab.page.locator('body').innerText()).slice(-900));throw e;}finally{await tab.close();}
   };
   await check(1);
   const partial=await buy('94','partial');expect(partial.quantities[0].quantity).toBe(94);
   await check(1);
   await board(false);
   await receive(early,first);
   await h.f.advance(scene,'2026-11-26T17:06:00.000Z');
   const full=await buy(String(ordered-94),'ready');
   expect(full.quantities).toMatchObject([{quantity:ordered}]);
   await board(true);
   await check(0);
   await h.f.runtime.run(scene,root,async()=>{
    const [item]=await readiness.warehouseReceiptWork(warehouse!,resource);
    expect(item).toMatchObject({purchase:{investedAt:first,invested:{quantity:String(ordered)}},received:{quantity:early}});
    const original=full.quantities[0];
    for(const change of [{quantity:Number(early)-1},{unit:'码'},{lineId:null}]){
     await expect(readiness.record(merch!,resource,{kind:'material_investment',scopeRef:'whole',state:'ready',expectedVersion:2,
      occurredAt:first,note:'TEST 已收后禁止丢失实收',investmentQuantityCorrection:{index:0,previous:original},
      quantities:[{...original,...change}]},randomUUID())).rejects.toMatchObject({statusCode:409});
    }
    const sha='a'.repeat(40),prior=await warehouseReceiptCutover(h.db,'status',sha,'test-operator',{resource});
    await warehouseReceiptCutover(h.db,'activate',sha,'test-operator',{resource,sourceId:prior.sourceId,
     expectedGeneration:prior.generation,requestId:randomUUID(),reason:'TEST approved atomic cutover',
     scopes:prior.scopes.map(({key,investment,basisRevision})=>({key,investment,basisRevision}))});
   });
   await h.f.advance(scene,second);
   await receive(late,second);
   h.setCollectionScene(scene);
   const tab=await h.open(warehouse!.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive');
   try{
    const page=tab.page,queue=page.getByRole('region',{name:'待收料',exact:true});
    await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料'}).fill(po);
    const [found]=await Promise.all([page.waitForResponse(response=>response.url().includes('/warehouse/receipts?')&&response.url().includes(po)),
     queue.getByRole('button',{name:'搜索',exact:true}).click()]);
    expect(found.status(),await found.text()).toBe(200);
    if(pending!=='0'){
     expect((await found.json()).items).toMatchObject([{received:{quantity:total,unit:'米'},balance:{procurementRemaining:pending}}]);
     await queue.getByText(/104 米 \/ 93.6 米 \/ 10.4 米/).waitFor();
     await queue.getByRole('link',{name:'实际收料',exact:true}).click();
     await page.getByText(/已实收：93.6 米/).waitFor();
    }else{
     await h.f.runtime.run(scene,root,async()=>{
      const [item]=await readiness.warehouseReceiptWork(warehouse!,resource);
      expect(item).toMatchObject({purchase:{invested:{quantity:'100'}},received:{quantity:total},balance:{procurementRemaining:pending,excessReceived:'10'}});
     });
    }
    const count=async()=>Number((await h.db.query("SELECT count(*) AS n FROM digital_production_task_events WHERE resource_id=$1 AND event_kind='bulk_fabric_report'",[orderId])).rows[0].n);
    expect(await count()).toBe(0);
    await page.goto(h.base+'/ui/digital-production?bulk='+orderId);
    await page.getByText(/面料验布 · 已到仓，待验布/).click();
    const form=page.locator('.bulk-fabric-panel');
    expect(await form.getByLabel('到仓时间（北京时间）').inputValue()).toBe('2026-11-27T01:05');
    expect(await form.getByRole('checkbox').count()).toBe(0);
    await form.getByLabel('检验结论').selectOption('不合格');
    await form.getByLabel('检验情况').fill('TEST 不合格，禁止直接发布或开裁');
    expect(await form.getByLabel('验布完成（北京时间）').count()).toBe(0);
    const save=form.getByRole('button',{name:'保存验布报告',exact:true});
    const submission=()=>page.waitForResponse(r=>r.url().endsWith('/fabric-report')&&r.request().method()==='POST');
    const [accepted]=await Promise.all([submission(),save.click()]);
    expect(accepted.status(),await accepted.text()).toBe(200);
    expect(accepted.request().postDataJSON()).not.toHaveProperty('inspectedAt');
    expect((await accepted.json()).fabric).toMatchObject({usable:false,report:{
     result:'不合格',arrivedAt:first,inspectedAt:second,receiptBatches:[expect.any(Object),expect.any(Object)],
    }});
    expect(await count()).toBe(1);
    await page.reload();
    await page.getByText('面料验布 · 等待质量决定',{exact:true}).click();
    expect(await form.getByRole('button',{name:'保存验布报告'}).count()).toBe(0);
    expect(await count()).toBe(1);
   }finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 });
});

(url?describe:describe.skip)('D1 original pending cloth receipt with filtered lines',()=>{
 it('finds the 26th matching receipt after newer wrong material and PO envelopes, then posts the original third line once',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-warehouse-d1-native-')),
   {fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true,orderTimeModel:true});
  const when='2026-11-26T17:05:01.000Z';
  try{
   await prepareRewashSettings(h.f);
   const {warehouse,merchandiser:merch,'sample-designer':designer}=h.f.people;
   const root=h.f.root,scene=await h.f.scene(when),materialId=randomUUID(),otherMaterialId=randomUUID();
   const style='TEST-D1-'+randomUUID(),po=style+'-PO-A',otherPo=style+'-PO-B';
   const originalName='TEST D1 原选中面料',otherName='TEST D1 其他面料';
   const requests=h.orderTimeRequests!,readiness=new ProductionReadinessService(h.db),instructions=new ProductionInstructionService(h.db,true);
   const operation={kind:'direct_order' as const,route:{craftSteps:[],preshrink:false},input:DigitalOrderCreateSchema.parse({
    customerCode:'PD',productGroup:'男装',designStyleNo:style,orderDate:beijingCalendarDate(new Date(when)),
    salesYear:2027,salesSeries:'P03',requiresColorMatching:false,primaryMerchandiserId:merch!.actorId,
    lines:[po,otherPo].map((formalPoNo,index)=>({formalPoNo,color:index?'白':'黑',customerDeliveryDate:'2027-06-21',sizes:[{size:'M',quantity:12}]})),
   })};
   const submitted=await h.f.runtime.run(scene,designer!,async()=>{
    const check=await requests.check(designer!,operation);
    return requests.submit(designer!,{operation,fingerprint:check.fingerprint,reason:'TEST approved original D1 formal order'},randomUUID());
   });
   const orderId=await h.f.runtime.run(scene,root,async()=>{
    const request=await requests.read(root,submitted.requestId);
    const accepted=await requests.apply(root,request.requestId,{expectedVersion:request.version,fingerprint:request.check.fingerprint,acceptLate:true,overrides:{}},randomUUID());
    expect(accepted.state).toBe('applied');return accepted.result!.orderId!;
   });
   const targetKey=randomUUID(),resource={kind:'order' as const,id:orderId};
   const material=(id:string,name:string)=>({id,name,part:'本身',colors:{},remarks:''});
   const {attachmentId,targetNote,initialReceiptVersions,scope}=await h.f.runtime.run(scene,root,async()=>{
    const initial=await instructions.read(merch!,orderId);
    const saved=await instructions.save(root,orderId,{expectedVersion:initial.version,orderVersion:initial.currentOrderVersion,
     document:{...initialInstruction(),secondaryCraft:'无',preshrink:'无需预缩',fabrics:[material(materialId,originalName),material(otherMaterialId,otherName)]}},randomUUID());
    const common={scopeRef:'whole',expectedVersion:0,state:'ready' as const,occurredAt:when,sourceDocumentVersion:null,recipientId:null,evidenceIds:[]};
    const handover=await readiness.record(root,resource,{...common,kind:'design_handover',orderInstructionVersion:saved.version,
     recipientId:merch!.actorId,quantities:[],note:'TEST D1 original design handover'},randomUUID());
    const lineId=handover.lines.find(line=>line.color==='黑')!.lineId;
    const otherLine=handover.lines.find(line=>line.color==='白')!.lineId;
    const row=(mid:string,line:string,name:string,quantity:number)=>({materialId:mid,lineId:line,name,quantity,unit:'米' as const});
    const original=(n:number)=>row(materialId,lineId,originalName,n);
    const wrongMaterial=row(otherMaterialId,lineId,otherName,1),wrongPo=row(materialId,otherLine,originalName,1);
    await readiness.record(merch!,resource,{...common,kind:'material_investment',note:'TEST D1 three actual purchase items',
     quantities:[original(104),{...wrongMaterial,quantity:104},{...wrongPo,quantity:104}]},randomUUID());
    await readiness.assign(root,resource,{expectedVersion:0,warehouseWorkerId:warehouse!.actorId,colorConfirmationWorkerId:null,
     colorConfirmationRole:null,reason:'TEST original assigned warehouse identity to resume D1'},randomUUID());
    const sha='a'.repeat(40),prior=await warehouseReceiptCutover(h.db,'status',sha,'test-operator',{resource});
    await warehouseReceiptCutover(h.db,'activate',sha,'test-operator',{resource,sourceId:prior.sourceId,expectedGeneration:prior.generation,
     requestId:randomUUID(),reason:'TEST D1 active original physical receipt scope',scopes:prior.scopes.map(({key,investment,basisRevision})=>({key,investment,basisRevision}))});
    const scope=(await readiness.warehouseReceiptWork(warehouse!,resource)).find(item=>item.materialId===materialId&&item.lineId===lineId)!;
    expect(scope.scopeRef).toBe('whole');
    const attachmentId=await h.f.image(warehouse!),targetNote='TEST-D1-oldest-exact-envelope';
    const old=async(quantities:ReturnType<typeof row>[],note:string,legacyKey:string,scopeRef='whole',owner=warehouse!)=>{
     const accepted=await readiness.record(owner,resource,{...common,kind:'fabric_receipt',state:'partial',scopeRef,
      quantities,note,evidenceIds:[attachmentId]},legacyKey);
     expect(accepted.warehouseReceiptPending).toEqual({resource,key:legacyKey});
    };
    await old([wrongMaterial,{...original(2),name:'TEST 原凭证起初的第二行'},original(3)],targetNote,targetKey);
    await readiness.recordWarehouseReceiptBatch(warehouse!,resource,{kind:'fabric_receipt',scopeRef:scope.scopeRef,
     materialId,lineId,supplierId:scope.basis.supplierId,unit:'米',investment:scope.purchase.original,materialFingerprint:scope.basis.adoptedRef,
     expectedReceiptVersion:scope.receiptVersion,continuesReceipt:{resource,key:targetKey,rowIndex:1},
     receiptEvidenceLine:{attachmentId,documentNumber:'TEST-D1-ORIGINAL',line:'2'},
     quantity:'2',occurredAt:when,note:'TEST D1 original second quantity was posted',evidenceIds:[attachmentId]},randomUUID());
    expect((await readiness.warehouseReceiptWork(warehouse!,resource)).find(item=>item.materialId===materialId&&item.lineId===lineId))
     .toMatchObject({receiptVersion:scope.receiptVersion+1,received:{quantity:'2',unit:'米'}});
    for(let i=1;i<=25;i++)await old([original(1)],`TEST-D1-matching-${i}`,randomUUID());
    for(let i=1;i<=9;i++)await old(i<=3?[wrongMaterial]:i<=6?[wrongPo]:[original(1)],`TEST-D1-outside-${i}`,randomUUID(),i>6?'fixture-other-supplied-scope':'whole');
    await old([original(1)],'TEST-D1-other-actor',randomUUID(),'whole',root);
    const initialReceiptVersions=(await h.db.query("SELECT count(*)::int AS n FROM digital_preparation_material_versions WHERE resource_id=$1 AND kind='fabric_receipt'",[orderId])).rows[0]!.n;
    return {attachmentId,targetNote,initialReceiptVersions,scope};
   });
   // Resuming a previously accepted delivery line must not redate it.
   await h.f.advance(scene,'2026-11-26T17:15:37.000Z');
   h.setCollectionScene(scene);
   const tab=await h.open(warehouse!.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive');
   try{
    const page=tab.page,queue=page.getByRole('region',{name:'待收料',exact:true});
    await queue.getByRole('textbox',{name:'搜索订单ID、PO 或物料'}).fill(po);
    const [found]=await Promise.all([page.waitForResponse(response=>response.url().includes('/warehouse/receipts?')&&response.url().includes(po)),
     queue.getByRole('button',{name:'搜索',exact:true}).click()]);
    expect(found.status(),await found.text()).toBe(200);
    await queue.getByRole('row').filter({hasText:originalName}).getByRole('link',{name:'实际收料',exact:true}).click();
    const work=page.getByRole('region',{name:'仓库实际收料',exact:true}),pending=work.getByRole('region',{name:'原未过账收布',exact:true});
    const single=pending.getByRole('button',{name:'继续这笔原提交',exact:true});
    await single.first().waitFor();
    expect(await single.count()).toBe(25);
    expect(await pending.getByText(/TEST-D1-(outside|other-actor)/).count()).toBe(0);
    expect(await pending.getByText(targetNote,{exact:false}).count()).toBe(0);
    await pending.getByRole('button',{name:'下一页待续办',exact:true}).click();
    await pending.getByText(targetNote,{exact:false}).waitFor();
    expect(await pending.getByRole('button',{name:/继续原第/}).count()).toBe(1);
    await pending.getByRole('button',{name:'继续原第 3 行',exact:true}).click();
    expect(await work.getByRole('textbox',{name:'收料说明（选填）'}).inputValue()).toBe(targetNote);
    expect(await work.getByRole('textbox',{name:'本次数量（米）',exact:true}).inputValue()).toBe('3');
    await work.getByRole('textbox',{name:'原收货凭证号',exact:true}).fill('TEST-D1-ORIGINAL');
    await work.getByRole('textbox',{name:'原收货凭证明细行',exact:true}).fill('3');
    const [written]=await Promise.all([page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/warehouse-receipts')),
     work.getByRole('button',{name:'保存实际收料',exact:true}).click()]);
    expect(written.status(),await written.text()).toBe(200);
    const request=written.request(),payload=request.postDataJSON();
    expect(payload).not.toHaveProperty('occurredAt');
    expect(payload).toMatchObject({continuesReceipt:{resource,key:targetKey,rowIndex:2},quantity:'3',scopeRef:scope.scopeRef,
     materialId,lineId:scope.lineId,receiptEvidenceLine:{attachmentId,documentNumber:'TEST-D1-ORIGINAL',line:'3'}});
    const key=(await request.allHeaders())['idempotency-key'];expect(key).toBeTruthy();
    const replay=await page.request.post(request.url(),{headers:{'idempotency-key':key!},data:payload});
    expect(replay.status(),await replay.text()).toBe(200);
    expect(await replay.json()).toEqual(await written.json());
    const repeatWithNewKey=await page.request.post(request.url(),{headers:{'idempotency-key':randomUUID()},data:payload});
    expect(repeatWithNewKey.status()).toBe(409);
    const quantities=await h.db.query("SELECT command, response->>'rowIndex' AS ordinal FROM digital_production_commands WHERE actor_id=$1 AND key=$2 AND command LIKE '%:fabric-receipt-resumed-row:%' ORDER BY ordinal",[warehouse!.actorId,targetKey]);
    expect(quantities.rows.map(row=>row.ordinal)).toEqual(['1','2']);
    expect((await h.db.query("SELECT count(*)::int AS n FROM digital_preparation_material_versions WHERE resource_id=$1 AND kind='fabric_receipt'",[orderId])).rows[0]!.n).toBe(initialReceiptVersions+1);
    await work.getByText(/已实收：5 米/).waitFor();
    const batches=await h.f.runtime.run(scene,warehouse!,()=>readiness.warehouseReceiptWork(warehouse!,resource));
    const resumed=batches.find(item=>item.materialId===materialId&&item.lineId===scope.lineId);
    expect(resumed?.activeBatches).toHaveLength(2);
    expect(resumed?.activeBatches.find(row=>row.quantity.quantity==='3')?.occurredAt).toBe(when);
   }finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },180_000);
});

(url?describe:describe.skip)('original design style image gallery',()=>{
 it('replaces a selected image at the real preorder draft limit and preserves the published originals',async()=>{
  const evidence=await mkdtemp(join(tmpdir(),'dx-style-gallery-'));
  const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,workbenchNumberedCreation:true,orderTimeFlow:true,orderTimeModel:true});
  try{
   await prepareRewashSettings(h.f);
   const designer=h.f.people['sample-designer']!,tab=await h.open(designer.actorId,1440,{},'/ui/digital-production?workspace=designer&section=create');
   const page=tab.page;
   try{
    let uploadFailure=false;
    await tab.context.route('https://private.example.test/**',async route=>{
     const req=route.request();if(req.method()!=='POST')return route.abort();
     if(uploadFailure){uploadFailure=false;return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'}});}
     const form=await new Response(req.postDataBuffer(),{headers:{'content-type':req.headers()['content-type']!}}).formData();
     const objectKey=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
     const sha256=createHash('sha256').update(bytes).digest('hex');
     expect(h.f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===objectKey)).toBe(true);
     await h.f.storage.writeImmutable(objectKey,bytes,{mimeType:file.type,sha256});
     await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
    });
    await tab.context.route(/\/development\/(?:versions\/\d+\/)?attachments\/[0-9a-f-]{36}(?:\?[^#]*)?$/,async route=>{
     if(route.request().method()!=='GET')return route.fallback();
     const response=await route.fetch({maxRedirects:0});
     if(response.status()!==302)return route.fulfill({response});
     const placement=new URL(response.headers().location!);
     expect(placement.origin).toBe('https://private.example.test');
     const key=decodeURIComponent(placement.pathname.slice(1)),object=await h.f.storage.head(key);
     expect(h.f.storage.signed.some(grant=>grant.method==='GET'&&grant.objectKey===key)).toBe(true);
     return route.fulfill({status:200,contentType:object.mimeType,body:Buffer.from(await h.f.storage.readBytes(key,object.sizeBytes))});
    });
    await page.getByRole('button',{name:'新建开发订单',exact:true}).click();
    await chooseDevelopmentCreation(page,'预下单');
    const style='TEST-GALLERY-'+randomUUID().slice(0,8);
    await page.getByRole('textbox',{name:'代用款号（选填）',exact:true}).fill(style);
    const region=page.locator('#development-images'),upload=region.locator('input[type=file]'),save=page.getByRole('button',{name:'保存预下单备料资料',exact:true});
    const sourceReceipt=(r:{url():string;request():{method():string};ok():boolean})=>r.ok()&&r.request().method()==='PUT'&&/\/sources\/[0-9a-f-]{36}\/development$/.test(r.url());
    const files=await Promise.all([[800,450],[360,600],[240,900],[640,475],[450,500]].map(async([width,height],i)=>({name:`TEST-gallery-${i+1}.png`,mimeType:'image/png',
     buffer:await sharp({create:{width:width!,height:height!,channels:3,background:['#309161','#24554a','#515395','#843b77','#41506f'][i]!}}).png().toBuffer()})));
    await upload.setInputFiles(files);await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    const [firstWrite]=await Promise.all([page.waitForResponse(sourceReceipt),save.click()]);
    const first=await firstWrite.json();
    const sourceId=first.sourceId as string,original=first.document.files.map((f:{attachmentId:string})=>f.attachmentId) as string[];
    expect(original).toHaveLength(5);
    await page.reload();await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    for(const [index,ratio] of [[1,800/450],[2,360/600],[3,240/900]] as const){
     await region.getByRole('button',{name:`查看主款图 ${index}`,exact:true}).click();
     const image=region.locator('.development-main-picture img');
     await expect.poll(()=>image.evaluate(img=>{const i=img as HTMLImageElement;return i.naturalWidth/i.naturalHeight;})).toBeCloseTo(ratio,1);
     const layout=await image.evaluate(img=>{
      const asset=img.getBoundingClientRect(),parent=img.closest('.development-main-picture')!.getBoundingClientRect(),rail=img.closest('.development-picture-layout')!.querySelector('.development-thumbnails')!.getBoundingClientRect();
      return {contained:getComputedStyle(img).objectFit==='contain'&&asset.height<=parent.height+1&&asset.width<=parent.width+1,right:rail.left>=parent.right-1,height:parent.height};
     });
     expect(layout).toMatchObject({contained:true,right:true});expect(layout.height).toBeGreaterThanOrEqual(360);
    }
    await region.getByRole('button',{name:'放大主款图',exact:true}).click();
    const zoom=page.getByRole('dialog',{name:/查看|原图|主款图/});
    await zoom.locator('img').waitFor();await page.keyboard.press('Escape');await zoom.waitFor({state:'hidden'});
    await region.screenshot({path:join(evidence,'gallery-edit-1440.png')});
    await page.setViewportSize({width:390,height:840});
    expect(await region.locator('.development-thumbnails').evaluate(rail=>rail.getBoundingClientRect().top>=rail.closest('.development-picture-layout')!.querySelector('.development-main-picture')!.getBoundingClientRect().bottom)).toBe(true);
    await region.screenshot({path:join(evidence,'gallery-edit-390.png')});
    await region.getByRole('button',{name:'删除此图',exact:true}).click();
    await region.getByRole('button',{name:'主款图（4）',exact:true}).waitFor();
    expect(await region.getByRole('button',{name:'查看主款图 3',exact:true}).getAttribute('aria-pressed')).toBe('true');
    await upload.setInputFiles(files[2]!);await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    await region.getByRole('textbox',{name:'制作说明（选填）',exact:true}).fill('TEST 原预下单同笔替换与制作说明');
    const [replaced]=await Promise.all([page.waitForResponse(sourceReceipt),save.click()]);
    const updated=await replaced.json();
    expect(updated).toMatchObject({sourceId,document:{instructions:'TEST 原预下单同笔替换与制作说明'}});
    const kept=updated.document.files.map((f:{attachmentId:string;kind:string})=>{expect(f.kind).toBe('款图');return f.attachmentId;}) as string[];
    expect(kept.slice(0,4)).toEqual(original.filter((_,index)=>index!==2));expect(kept).toHaveLength(5);expect(kept[4]).not.toBe(original[2]);
    await page.reload();await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    const reread=await page.request.get(`${h.base}/api/digital-production/sources/${sourceId}/development`);
    expect((await reread.json()).document.files.map((f:{attachmentId:string})=>f.attachmentId)).toEqual(kept);
    await region.getByRole('button',{name:'查看主款图 5',exact:true}).click();
    await region.getByRole('button',{name:'删除此图',exact:true}).click();
    await upload.setInputFiles({...files[2]!,name:'TEST-rejected-gallery.png'});
    await region.getByRole('button',{name:'主款图（5）',exact:true}).waitFor();
    uploadFailure=true;
    await save.click();
    await expect.poll(()=>uploadFailure).toBe(false);
    const errorDialog=page.locator('[data-system-dialog-kind=business-error]');
    await errorDialog.waitFor();
    await errorDialog.getByRole('button',{name:'关闭',exact:true}).click();
    const failedSave=await page.request.get(`${h.base}/api/digital-production/sources/${sourceId}/development`);
    expect((await failedSave.json()).document.files.map((f:{attachmentId:string})=>f.attachmentId)).toEqual(kept);
    const current=await failedSave.json();
    const materials=current.document.materials.map((row:object,index:number)=>index?row:{...row,sampleAttachmentId:kept[4]});
    const localDetail=current.document.files.map((file:{attachmentId:string;kind:string})=>file.attachmentId===kept[4]?{...file,kind:'局部图'}:file);
    const bind=await page.request.put(`${h.base}/api/digital-production/sources/${sourceId}/development`,
     {headers:{'idempotency-key':randomUUID()},data:{expectedVersion:current.version,document:{...current.document,materials,files:localDetail}}});
    expect(bind.status(),await bind.text()).toBe(200);
    await page.evaluate(()=>{window.localStorage.clear();window.sessionStorage.clear();});
    await page.goto(`${h.base}/ui/digital-production?workspace=designer&section=create`);
    await page.getByRole('button',{name:style,exact:true}).click();
    await region.getByRole('button',{name:'局部图（1）',exact:true}).waitFor();
    const remove=region.getByRole('button',{name:'删除此图',exact:true});
    const dialog=page.getByRole('dialog',{name:'确认操作',exact:true});
    await region.getByRole('button',{name:'局部图（1）',exact:true}).click();
    await remove.click();
    await dialog.getByText('移除此附件也会解除材料或工艺对它的引用，确定移除？',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'取消',exact:true}).click();
    await region.getByRole('button',{name:'局部图（1）',exact:true}).waitFor();
    await remove.click();
    await dialog.getByRole('button',{name:'确认',exact:true}).click();
    await region.getByRole('button',{name:'局部图（0）',exact:true}).waitFor();
    await region.getByText('尚未上传局部图',{exact:true}).waitFor();
    const [receipt]=await Promise.all([page.waitForResponse(sourceReceipt),save.click()]);
    const detached=await receipt.json();
    expect(detached.sourceId).toBe(sourceId);expect(detached.document.materials[0].sampleAttachmentId).toBeNull();
    expect(detached.document.files.map((f:{attachmentId:string})=>f.attachmentId)).toEqual(kept.slice(0,4));
    await page.reload();await region.getByRole('button',{name:'局部图（0）',exact:true}).waitFor();
    await writeFile(join(evidence,'gallery-linked-cancel-confirm.json'),JSON.stringify({sourceId,originalAttachment:kept[4],savedCount:4},null,2));
    const identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
    const published=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-GALLERY-LIVE-'+randomUUID().slice(0,8),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
    const originalLive=await h.f.image(designer),doc=initialDevelopmentDocument();
    Object.assign(doc,{templateConfirmed:true,sizeTableInitialized:true,quantity:1,sampleSize:'M',sizes:['M'],sizeQuantities:[1],
     measurements:[{name:'袖长',values:['60']}],files:[{attachmentId:originalLive,kind:'款图'}]});
    doc.materials=[{...doc.materials[0]!,fabricType:'梭织' as const,name:'TEST 主布',supplier:'TEST 来源',quantity:'100',quantityUnit:'米',width:'150',color:'黑',specification:'40支',composition:'棉'}];
    const saved=await forms.save(designer,published.sourceId,{expectedVersion:0,document:doc},randomUUID());
    await forms.publish(designer,published.sourceId,saved.version,randomUUID());
    await page.goto(`${h.base}/ui/digital-production?workspace=designer&section=workspace&development=${published.sourceId}&round=1`);
    const live=page.locator('#development-images');await live.waitFor();
    expect(await live.getByRole('button',{name:'删除此图',exact:true}).count()).toBe(0);
    const img=live.locator('.development-main-picture img');
    await expect.poll(()=>img.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const storedOriginal=await page.request.get(`${h.base}/api/digital-production/sources/${published.sourceId}/development`,{params:{round:1}});
    expect((await storedOriginal.json()).document.files).toEqual([{attachmentId:originalLive,kind:'款图'}]);
    await writeFile(join(evidence,'same-preorder-gallery-save.json'),JSON.stringify({sourceId,original,kept,published:published.sourceId},null,2));
   }catch(error){await page.screenshot({path:join(evidence,'gallery-failure.png')}).catch(()=>undefined);throw error;}
   finally{await tab.close();}
  }finally{await h.writeEvidence();await h.dispose();}
 },240_000);
});
