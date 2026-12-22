import {todoDestination} from '@dx-rework/contracts/todo-destination';
import {writeFile} from 'node:fs/promises';
import {MemberModuleBindingService} from '../../apps/api/src/access/member-module-binding-service.js';
import {chooseDevelopmentCreation} from "./development-creation-browser-steps.js";
import type {CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import type {JourneyNode} from '@dx-rework/contracts/digital-production-journey';
import {OrderTimeSettingsService} from '../../apps/api/src/production-platform/order-time-settings-service.js';
import {prepareTimeFrameworkConfiguration} from '@dx-rework/contracts/order-time-settings';
import {r5OneHourConfiguration} from '../helpers/r5-order-time-fixture.js';
import {arrangementInput} from '../helpers/development-arrangement-fixture.js';
import {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import {acceptNativeCraftSample,exerciseDevelopmentSlaNative} from '../helpers/development-sla-native-fixture.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {productionReadinessFixture} from '../helpers/production-readiness-fixture.js';
import {DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DevelopmentRoundService} from '../../apps/api/src/production-platform/development-round-service.js';
import {publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {taskResult} from '../helpers/development-task-result-fixture.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import type {Page} from 'playwright-core';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {SpecialCraftLibraryService} from '../../apps/api/src/production-platform/special-craft-library.js';
import {approveFixtureCraftPrice,bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;

async function saveDraftAndReadReceipt(page:Page,sourceId:string,expectedVersion:number){
 const path=`/api/digital-production/sources/${sourceId}/development`;
 const [receipt]=await Promise.all([
  page.waitForResponse(response=>response.request().method()==='PUT'&&new URL(response.url()).pathname===path),
  page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click(),
 ]);
 const result=await receipt.json();
 expect(receipt.status(),result.error?.code).toBe(200);
 expect(receipt.request().postDataJSON()).toMatchObject({expectedVersion});
 expect(result).toMatchObject({sourceId,version:expectedVersion+1});
}

async function quotationWriteReceipt(page:Page,path:string,method:'PUT'|'POST',click:()=>Promise<void>){
 const [receipt]=await Promise.all([
  page.waitForResponse(response=>response.request().method()===method&&new URL(response.url()).pathname===path),
  click(),
 ]);
 const result=await receipt.json();
 expect(receipt.status(),result.error?.code).toBe(200);
 return {result,body:receipt.request().postDataJSON()};
}

async function submitCraftFromOriginalQuote(page:Page,name:string,amount:string,path:string){
 await page.getByRole('link',{name:`${name}报价与选厂`,exact:true}).click();
 await page.getByRole('textbox',{name:'工艺单价',exact:true}).fill(amount);
 return quotationWriteReceipt(page,path,'POST',()=>page.getByRole('button',{name:'提交工艺报价审批',exact:true}).click());
}

(url?describe:describe.skip)('special craft library original App settings',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'special-craft-ui-'+randomUUID()),{fullApp:true,orderTimeModel:true});});
 afterAll(async()=>{if(h){configureTimelineAdoption(h.db,'legacy');await h.writeEvidence();await h.dispose();}});
 it('keeps an outside-wash-only sample with its original clerk and releases tail check only after the actual return',async()=>{
  configureTimelineAdoption(h.db,'fixed_v2');
  const {f,db}=h,clerk=f.people['development-clerk']!,worker=f.people['pattern-room-worker']!;
  const execution=new DevelopmentExecutionService(db,true,h.patternOrders),authored=f.people['sample-designer']!;
  let nativeDispatch:string|null=null,nativeReceipt:string|null=null;
  const tab=await h.open(clerk.actorId,1165,{},'/ui/home');
  try{
   const [made]=await exerciseDevelopmentSlaNative(db,new TodoProjectionService(new TodoService(db)),f.root,worker.actorId,undefined,[['无','外洗']],{
    fixedCraftSteps:[],automaticQuotation:true,quotationAuthor:authored,
    async submitRoute({sourceId,kind,task,submitOriginal}){
     if(kind!=='development_washing_dispatch'&&kind!=='development_washing')return submitOriginal();
     expect(task).toMatchObject({state:'ready',assigneeId:clerk.actorId});
     const original=await execution.read(clerk,sourceId);
     expect(original.tasks.some(item=>item.taskKind==='development_tail_check'&&item.state==='ready')).toBe(false);
     expect(original.tasks.filter(item=>['development_craft_confirmation','development_craft_clerk_receipt'].includes(item.taskKind))).toHaveLength(0);
     const dispatch=kind==='development_washing_dispatch',endpoint=dispatch?'/execution/send-washing':'/execution/route';
     await tab.page.goto(`${h.base}/ui/digital-production?task=${task.taskId}&taskView=handle`);
     const [response]=await Promise.all([tab.page.waitForResponse(r=>r.url().endsWith(endpoint)&&r.request().method()==='POST'),
      tab.page.getByRole('button',{name:dispatch?'登记实际送洗':'完成并交出',exact:true}).click()]);
     expect(response.status(),await response.text()).toBe(200);
     expect(response.request().postDataJSON()).toMatchObject({taskId:task.taskId});
     if(dispatch)nativeDispatch=task.taskId;else nativeReceipt=task.taskId;
     const current=await execution.read(f.root,sourceId);
     expect(current.tasks.some(item=>item.taskKind==='development_tail_check'&&item.state==='ready')).toBe(!dispatch);
     expect(current.craftHandling??[]).toEqual([]);
     expect(current.tasks.filter(item=>['development_craft_confirmation','development_craft_clerk_receipt'].includes(item.taskKind))).toHaveLength(0);
     return response.json();
    },
   });
   expect(nativeDispatch).not.toBeNull();expect(nativeReceipt).not.toBeNull();expect(nativeReceipt).not.toBe(nativeDispatch);
   const provider=f.people['embroidery-washing-merchandiser']!,quotes=new DigitalQuotationService(db,true);
   const resource={kind:'source' as const,id:made!.sourceId},quote=await quotes.readSnapshot(authored,resource);
   const row=quote.rows.find(item=>item.name==='外洗')!;
   await quotes.save(authored,resource,{document:quote.document!,expectedVersion:quote.version,assignments:quote.assignments.map(value=>
    value.rowId===row.rowId?{...value,priceAssigneeId:provider.actorId}:value)},randomUUID());
   const browser=await h.open(provider.actorId,1165,{},'/ui/secondary-craft-quotation'),design=await h.open(authored.actorId,1165,{},'/ui/home');
   try{
    const href=`[href*="craft=${row.rowId}"]`,link=browser.page.locator(`a${href}`);
    await link.waitFor();
    await browser.page.getByRole('button',{name:'历史订单',exact:true}).click();
    await link.waitFor({state:'hidden'});
    const comment=await design.page.request.post(`${h.base}/api/digital-production/sources/${made!.sourceId}/execution/technical/comments`,{
     headers:{'idempotency-key':randomUUID()},data:{roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:true,decision:'approved',
      text:'TEST 纯外洗完工后实际客户认可',evidenceRefs:[],evidenceNote:'TEST 原样认可',occurredAt:null}});
    expect(comment.status(),await comment.text()).toBe(200);
    await browser.page.reload();
    await link.waitFor();
    await browser.page.getByRole('button',{name:'进行中的订单',exact:true}).click();
    await link.waitFor({state:'hidden'});
   }finally{await Promise.all([browser.close(),design.close()]);}
  }finally{await tab.close();}
 },90000);
 it('continues a real legacy combined print and embroidery task from its original design confirmation without inventing step receipts',async()=>{
  configureTimelineAdoption(h.db,'legacy');
  const {db,f}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const execution=new DevelopmentExecutionService(db,true,h.patternOrders),tab=await h.open(designer.actorId,1165,{},'/ui/home');
  let confirmed=false;
  try{
   await exerciseDevelopmentSlaNative(db,new TodoProjectionService(new TodoService(db)),f.root,worker.actorId,undefined,[['印绣花','免洗']],{
    quotationAuthor:designer,async submitRoute({sourceId,kind,task,submitOriginal}){
     if(kind!=='development_craft_confirmation')return submitOriginal();
     const before=await execution.read(designer,sourceId);
     expect(before.craftHandling??[]).toEqual([]);
     expect(before.tasks.filter(item=>item.taskKind==='development_print_embroidery')).toHaveLength(1);
     expect(before.tasks.filter(item=>['development_printing','development_embroidery','development_craft_clerk_receipt'].includes(item.taskKind))).toHaveLength(0);
     await tab.page.goto(`${h.base}/ui/digital-production?task=${task.taskId}&taskView=handle`);
     const [response]=await Promise.all([tab.page.waitForResponse(r=>r.url().endsWith('/execution/route')&&r.request().method()==='POST'),
      tab.page.getByRole('button',{name:'确认工艺并衔接车板',exact:true}).click()]);
     expect(response.status(),await response.text()).toBe(200);
     const readBack=await execution.read(f.root,sourceId);
     expect(readBack.tasks.find(item=>item.taskId===task.taskId)?.state).toBe('completed');
     expect(readBack.tasks.filter(item=>item.taskKind==='development_craft_clerk_receipt')).toHaveLength(0);
     expect(readBack.tasks.find(item=>item.taskKind==='development_sewing')?.state).toBe('pending');
     confirmed=true;return response.json();
    },
   });
   expect(confirmed).toBe(true);
  }finally{await tab.close();}
 },90000);
 it('S09 resumes the original independent cloth draft with its own customer and one publication',async()=>{
  configureTimelineAdoption(h.db,'fixed_v2');
  const {db,f}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const todo=new TodoProjectionService(new TodoService(db)),forms=new DigitalDevelopmentService(db,true);
  const [parent]=await exerciseDevelopmentSlaNative(db,todo,f.root,worker.actorId,undefined,[['无','免洗']],{fixedCraftSteps:[],automaticQuotation:true,quotationAuthor:designer,currentWorkbenchSheet:true});
  const parentSheet=await forms.read(designer,parent!.sourceId),rounds=new DevelopmentRoundService(db,true);
  const draft=await rounds.save(designer,parent!.sourceId,{expectedDraftVersion:0,revision:{basedOnRound:1,
   document:{...parentSheet.document!,craft:'印花',craftSteps:[{craftKind:'printing',sequence:1}]},
   origin:'未达原要求',customerComment:'TEST 客户要核对布片颜色',internalProblem:'',explanation:'TEST 原布片单',categories:['工艺'],affectedNodes:['工艺'],outputKind:'工艺布片'}},randomUUID());
  const {sourceId}=await rounds.publish(designer,parent!.sourceId,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
  const initial=await forms.read(designer,sourceId);
  expect(initial.revisionSource?.outputKind).toBe('工艺布片');
  expect(initial.customerCode).toBe('PD');
  const raw=initial.document!;
  await expect(forms.save(designer,sourceId,{expectedVersion:initial.version,
   document:{...raw,workbenchSheet:{...raw.workbenchSheet!,brand:'TEST-OTHER'}}},randomUUID())).rejects.toThrow('原客户');
  expect(raw.workbenchSheet!.styleName).toBe(parentSheet.document!.workbenchSheet!.styleName);
  const saved=await forms.save(designer,sourceId,{expectedVersion:initial.version,
   document:{...raw,workbenchSheet:{...raw.workbenchSheet!,styleName:''}}},randomUUID());
  await expect(forms.publish(designer,sourceId,saved.version,randomUUID())).rejects.toThrow(/品名|款名/);
  const tab=await h.open(designer.actorId,1165,{},`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
  try{
   const field=tab.page.getByRole('textbox',{name:/款式（品名）|款名（必填）/});
   await field.waitFor({timeout:5500});
   expect(await field.inputValue()).toBe('');
   expect(await tab.page.locator('#development-workbench-brand').count()).toBe(0);
   await field.fill('TEST 原布片品名');
   const result=tab.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes(sourceId)&&r.url().endsWith('/publish'),{timeout:12000});
   await tab.page.getByRole('button',{name:'发布开发单',exact:true}).click();
   const confirm=tab.page.getByRole('alertdialog').getByRole('button',{name:/确认|发布/}).last();
   if(await confirm.isVisible())await confirm.click();
   const response=await result;
   expect(response.status(),await response.text()).toBe(200);
  }finally{await tab.close();}
  const persisted=await forms.read(designer,sourceId);
  expect(persisted.status).toBe('published');
  expect(persisted.document!.workbenchSheet!.styleName).toBe('TEST 原布片品名');
  expect(persisted.customerCode).toBe('PD');
  const tasks=await new DevelopmentExecutionService(db,true).read(f.root,sourceId);
  expect(tasks.tasks.filter(t=>t.taskKind==='development_materials')).toHaveLength(1);
 },90000);
 it.each(['原回样','替换回样'] as const)('completes the last craft cloth receipt without releasing sewing, shipping or customer approval (%s)',async(path)=>{
  configureTimelineAdoption(h.db,'fixed_v2');
  const {db,f}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!,clerk=f.people['development-clerk']!;
  const todo=new TodoProjectionService(new TodoService(db)),forms=new DigitalDevelopmentService(db,true),execution=new DevelopmentExecutionService(db,true);
  const [parent]=await exerciseDevelopmentSlaNative(db,todo,f.root,worker.actorId,undefined,[['无','免洗']],{fixedCraftSteps:[],automaticQuotation:true,quotationAuthor:designer});
  const parentSheet=await forms.read(designer,parent!.sourceId),rounds=new DevelopmentRoundService(db,true);
  const draft=await rounds.save(designer,parent!.sourceId,{expectedDraftVersion:0,revision:{basedOnRound:1,
   document:{...parentSheet.document!,craft:'印花',craftSteps:[{craftKind:'printing',sequence:1}]},
   origin:'未达原要求',customerComment:'TEST 客户要核对布片颜色',internalProblem:'',explanation:'TEST 原布片单',categories:['工艺'],affectedNodes:['工艺'],outputKind:'工艺布片'}},randomUUID());
  const {sourceId}=await rounds.publish(designer,parent!.sourceId,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
  const initial=await forms.read(designer,sourceId),published=await forms.publish(designer,sourceId,initial.version,randomUUID());
  expect(sourceId).not.toBe(parent!.sourceId);expect(published.status).toBe('published');
  const read=()=>execution.read(f.root,sourceId);
  const material=published.document!.materials[0]!,checks=[{materialId:material.materialId,physical:true,quantity:true,color:true,specification:true}];
  const verification=(await execution.read(clerk,sourceId)).materialVerification!;
  await execution.saveMaterials(clerk,sourceId,{taskId:published.taskId!,expectedVersion:verification.version,expectedDocumentVersion:verification.documentVersion,
   note:'TEST 原布片实物齐备',result:'通过',entries:checks.map(item=>({...item,usage:'use',note:'',confirmedWith:''}))},randomUUID());
  await execution.check(clerk,sourceId,{taskId:published.taskId!,expectedVerificationVersion:verification.version+1,result:'通过',note:'TEST 核实布片',items:checks},randomUUID());
  await execution.arrange(clerk,sourceId,await arrangementInput(db,execution,clerk,sourceId,worker.actorId),randomUUID());
  const task=async(kind:string)=>(await read()).tasks.find(item=>item.taskKind===kind)!;
  const pattern=await task('development_pattern'),artifact=await publishedTechnicalFixture(db,f.root,sourceId,published.document!,published.version,worker.actorId);
  await execution.complete(f.root,sourceId,{taskId:pattern.taskId,note:'TEST 本轮纸样',attachmentIds:[],artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:'整款'}},randomUUID());
  await execution.complete(f.root,sourceId,{taskId:(await task('development_cutting')).taskId,note:'TEST 本轮工艺布片裁好',attachmentIds:[]},randomUUID());
  const position=await task('development_positioning');
  await execution.technicalEvidenceService().completePosition(designer,sourceId,{taskId:position.taskId,artifactSetId:artifact.artifactSetId,
   artifactVersion:artifact.version,attachmentIds:[await taskResult(db,execution,designer,sourceId,position.taskId,'定位图')],note:'TEST 工艺布片定位'},randomUUID());
  const route=(role:typeof designer,taskId:string,craftExecution:'内部'|null,attachmentIds:string[]=[])=>execution.route(role,sourceId,
   {taskId,result:'通过',note:'TEST 工艺布片',craftExecution,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds},randomUUID());
  await route(f.root,(await task('development_craft_dispatch')).taskId,'内部');
  const work=await task('development_printing'),quotes=new DigitalQuotationService(db,true),resource={kind:'source' as const,id:sourceId};
  const row=(await quotes.read(worker,resource)).rows.find(item=>item.name==='印花')!;
  await approveFixtureCraftPrice(quotes,worker,await bindFixtureCraftApprover(f),resource,row.rowId,'3');
  await route(worker,work.taskId,null,[await taskResult(db,execution,worker,sourceId,work.taskId,'工艺回样照片')]);
  let pending=await execution.read(designer,sourceId),sample=pending.craftHandling!.find(item=>item.workTaskId===work.taskId)!;
  if(path==='替换回样'){
   const original=sample;
   const redo=await execution.startCraftRework(designer,sourceId,{stepId:sample.stepId,sampleFactId:sample.sampleFactId,
    reviewTaskId:sample.reviewTaskId!,expectedDocumentVersion:pending.sheet.version,action:'return',problem:'TEST 原布片色差，仅重做本道',priceChoice:'keep'},randomUUID()) as {taskId:string};
   await route(worker,redo.taskId,null,[await taskResult(db,execution,worker,sourceId,redo.taskId,'工艺回样照片')]);
   pending=await execution.read(designer,sourceId);sample=pending.craftHandling!.find(item=>item.workTaskId===redo.taskId)!;
   expect(sample.sampleFactId).not.toBe(original.sampleFactId);
   expect(sample.stepId).toBe(original.stepId);
   expect(pending.tasks.find(item=>item.taskId===original.reviewTaskId)?.state).toBe('cancelled');
  }
  expect(sample.canConfirm).toBe(true);
  const confirm=()=>execution.confirmCraftSample(designer,sourceId,{taskId:sample.reviewTaskId!,stepId:sample.stepId,sampleFactId:sample.sampleFactId,
   expectedDocumentVersion:pending.sheet.version},randomUUID());
  const transferred=path==='原回样'?await (async()=>{
   const delegate=await h.dedicated('sample_designer','TEST 原工艺确认实际委派设计师');
   await new DigitalProductionTaskService(db).reassign(f.root,sample.reviewTaskId!,delegate.id,randomUUID());
   const review=await h.open(delegate.id,1165,{},'/ui/home');
   const response=await review.page.request.get(h.base+`/api/digital-production/sources/${sourceId}/execution`);
   expect(response.status(),await response.text()).toBe(200);
   const view=await response.json();
   expect(view.tasks.find((item:{taskId:string})=>item.taskId===work.taskId)).toBeUndefined();
   expect(view.craftHandling.find((item:{stepId:string})=>item.stepId===sample.stepId)).toMatchObject({sampleFactId:sample.sampleFactId,canConfirm:true});
   expect(view.craftCurrent?.find((item:{stepId:string})=>item.stepId===sample.stepId)).toMatchObject({
    taskId:sample.reviewTaskId,phase:'confirmation',sample:{sampleFactId:sample.sampleFactId,canConfirm:true}});
   const destination=todoDestination({routeName:'digital_development',entityId:sourceId,todoId:sample.reviewTaskId!,craftReviewStepId:sample.stepId});
   let releaseSample!:()=>void,reads=0;
   const held=new Promise<void>(resolve=>{releaseSample=resolve;});
   await review.page.route(`**/api/digital-production/sources/${sourceId}/execution`,async route=>{
    // Do not let the order claim a match until the shared execution snapshot arrives.
    if(route.request().method()==='GET'&&++reads===1)await held;
    return route.fallback();
   });
   try{
    // This fixture installs the source and execution routes; the existing
    // mixed-craft suite separately follows the visible link from My Tasks.
    await review.page.goto(new URL(destination,h.base).href);
    expect(new URL(review.page.url()).searchParams.get('craftReview')).toBe(sample.stepId);
    const fixedRow=review.page.locator(`[data-designer-craft-step="${sample.stepId}"]`);
    const area=review.page.getByRole('region',{name:'当前待办理',exact:true});
    const pending=area.getByText('正在核对原待办对应的工艺…',{exact:true});
    await pending.waitFor();
    await expect.poll(()=>pending.evaluate(node=>node===document.activeElement)).toBe(true);
    expect(await area.getByRole('region',{name:'印花',exact:true}).count()).toBe(1);
    expect(await area.getByRole('button',{name:'确认工艺并转交文员',exact:true}).count()).toBe(0);
    expect(await fixedRow.count()).toBe(0);
    releaseSample();
    await fixedRow.waitFor();
    expect(await fixedRow.innerText()).toContain('印花');
    const card=fixedRow.locator(`#craft-sample-${sample.stepId}`);
    await expect.poll(()=>card.evaluate(node=>node===document.activeElement)).toBe(true);
    await review.page.screenshot({path:join(h.evidence,'designer-original-printing-row-1165.png')});
    const [receipt]=await Promise.all([review.page.waitForResponse(r=>r.url().endsWith('/craft-samples/confirm')&&r.request().method()==='POST'),
     card.getByRole('button',{name:'确认工艺并转交文员',exact:true}).click()]);
    expect(receipt.status(),await receipt.text()).toBe(200);
    expect(receipt.request().postDataJSON()).toMatchObject({stepId:sample.stepId,sampleFactId:sample.sampleFactId,taskId:sample.reviewTaskId});
    return receipt.json() as ReturnType<typeof confirm>;
   }finally{releaseSample();await review.close();}
  })():await confirm();
  const getCustomer=async()=>(await execution.technicalEvidenceService().read(designer,sourceId,1,'整款')).comments;
  expect(await getCustomer()).toEqual([]);
  expect(await task('development_confirmation')).toMatchObject({state:'ready'});
  const beforeReceipt=await read();
  const shipping=beforeReceipt.tasks.filter(item=>item.taskKind==='development_shipping').map(item=>[item.taskId,item.state]);
  const tab=await h.open(clerk.actorId,1165,{},`/ui/digital-production?task=${transferred.receiptTaskId}`);
  try{
   const [receipt]=await Promise.all([tab.page.waitForResponse(r=>r.url().endsWith('/craft-samples/receive')&&r.request().method()==='POST'),
    tab.page.getByRole('button',{name:'确认实际收到本道回样',exact:true}).click()]);
   expect(receipt.status(),await receipt.text()).toBe(200);
   const current=await read();
   expect(current.tasks.filter(item=>['development_sewing','development_washing','development_tail_check'].includes(item.taskKind))).toEqual([]);
   expect(current.tasks.filter(item=>item.taskKind==='development_shipping').map(item=>[item.taskId,item.state])).toEqual(shipping);
   expect(current.shippingDisplay).toEqual(beforeReceipt.shippingDisplay);
   if(shipping[0])await expect(execution.route(designer,sourceId,{taskId:shipping[0][0]!,result:'通过',note:'TEST 实收不是寄样授权',
    craftExecution:null,nextAssigneeId:null,sentDate:'2026-11-01',trackingNo:'TEST-CLOTH-BLOCKED'},randomUUID())).rejects.toMatchObject({statusCode:409});
   expect(await getCustomer()).toEqual([]);
   expect(await task('development_confirmation')).toMatchObject({state:'ready'});
   expect(current.patternOrder).toBeNull();
  }finally{await tab.close();}
 },90000);
 it('saves independent stage settings and retains edits when switching tabs at1165px',async()=>{
  const {page,context}=await h.open(undefined,1165);try{
   await page.getByRole('tab',{name:'特殊工艺库',exact:true}).click();
   const panel=page.getByRole('tabpanel',{name:'特殊工艺库',exact:true});
   await panel.getByRole('button',{name:'新增工艺',exact:true}).click();
   await panel.getByLabel('工艺名称',{exact:true}).fill('TEST 激光及烫钻独立时效');
   await panel.getByLabel('开发样板允许用时（小时）',{exact:true}).fill('2');
   await panel.getByLabel('开发样板哪些天计时',{exact:true}).selectOption('continuous');
   await panel.getByLabel('大货允许用时（小时）',{exact:true}).fill('8');
   await panel.getByLabel('大货哪些天计时',{exact:true}).selectOption('beijing_sunday_excluded');
   await panel.getByRole('group',{name:'大货',exact:true}).getByLabel('提醒',{exact:true}).uncheck();
   await page.getByRole('tab',{name:'时效设置',exact:true}).click();
   await page.getByRole('tab',{name:'特殊工艺库',exact:true}).click();
   expect(await panel.getByLabel('大货允许用时（小时）',{exact:true}).inputValue()).toBe('8');
   await page.screenshot({path:join(h.evidence,'special-craft-edit-1165.png'),fullPage:true});
   await panel.getByRole('button',{name:'保存',exact:true}).click();
   await panel.getByText('已保存，已生效订单保持原设置。',{exact:true}).waitFor();
   const saved=await new SpecialCraftLibraryService(h.db).list(h.f.root);
   expect(saved.items).toHaveLength(1);expect(saved.items[0]!.definition).toMatchObject({development:{minutes:120,calendar:'continuous'},bulk:{minutes:480,calendar:'beijing_sunday_excluded',reminder:{enabled:false}}});
   await panel.getByRole('button',{name:'调整',exact:true}).click();await page.setViewportSize({width:650,height:900});
   expect(await panel.getByLabel('开发样板允许用时（小时）',{exact:true}).inputValue()).toBe('2');
   await page.screenshot({path:join(h.evidence,'special-craft-edit-650.png'),fullPage:true});
   // Existing mobile navigation expands the supply-chain group at650px.
   // Preserve its screenshot as a known shell limitation; do not force-click through it.
   await page.setViewportSize({width:1165,height:900});
   await panel.getByRole('button',{name:'取消',exact:true}).click();expect(h.errors).toEqual([]);
  }finally{await context.close();}
 });
 it('selects several special crafts with printing and retains their explicit order in the original source editor',async()=>{
  configureTimelineAdoption(h.db,'fixed_v2');
  const library=new SpecialCraftLibraryService(h.db),standard={minutes:120,calendar:'continuous' as const,reminder:{enabled:true,percent:70}};
  const items=[];
  for(const name of ['TEST UI激光','TEST UI烫钻'])items.push(await library.save(h.f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:standard,bulk:standard}},randomUUID()));
  const designer=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
  const source=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-SPECIAL-UI-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  await forms.save(designer,source.sourceId,{expectedVersion:0,document:initialDevelopmentDocument()},randomUUID());
  const {page,context}=await h.open(designer.actorId,1165,{},'/ui/digital-production?development='+source.sourceId);
  try{
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).waitFor();
   const craftChapter=page.getByRole('button',{name:'工艺要求',exact:true});
   await craftChapter.click();
   const group=page.getByRole('group',{name:'工艺',exact:true});
   await group.getByRole('group',{name:/^是否需要加工工艺/}).getByRole('button',{name:'需要',exact:true}).click();
   await group.getByRole('group',{name:'特殊工艺',exact:true}).getByRole('button',{name:'有',exact:true}).click();
   const selector=group.getByRole('combobox',{name:'选择具体特殊工艺',exact:true});
   for(const item of items){
    await selector.click();
    await page.getByRole('option',{name:item.definition.name,exact:true}).click();
   }
   await group.getByLabel('印花',{exact:true}).check();
   const stations=group.getByRole('list',{name:'工艺实际顺序',exact:true});
   await stations.getByRole('button',{name:'TEST UI烫钻前移',exact:true}).click();
   await expect.poll(()=>stations.locator('li > span').allTextContents()).toEqual(['TEST UI烫钻','TEST UI激光','印花']);
   await saveDraftAndReadReceipt(page,source.sourceId,1);
   const reopened=await forms.read(designer,source.sourceId);
   expect(reopened.version).toBe(2);
   const saved=reopened.document!.craftSteps!;
   expect(saved.map(step=>step.specialCraft?.definition.name??step.craftKind)).toEqual(['TEST UI烫钻','TEST UI激光','printing']);
   expect(saved.map(step=>step.sequence)).toEqual([1,2,3]);
   await page.reload();
   await craftChapter.click();
   await expect.poll(()=>stations.locator('li > span').allTextContents()).toEqual(['TEST UI烫钻','TEST UI激光','印花']);
   await page.screenshot({path:join(h.evidence,'special-craft-source-order-1165.png'),fullPage:true});
   expect(h.errors).toEqual([]);
  }finally{await context.close();}
 });

 it('keeps the same printing session authorized after another artisan starts a special craft',async()=>{
  configureTimelineAdoption(h.db,'fixed_v2');
  const f=h.f,worker=f.people['pattern-room-worker']!,other=await h.dedicated('pattern_room_worker');
  const approver=await bindFixtureCraftApprover(f),quotes=new DigitalQuotationService(f.db,true);
  const standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
  const craft=await new SpecialCraftLibraryService(h.db).save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST session special',enabled:true,development:standard,bulk:standard}},randomUUID());
  let session:Awaited<ReturnType<typeof h.open>>|undefined,foreign:Awaited<ReturnType<typeof h.open>>|undefined,dispatches=0,rowId='';
  try{
   const designer=f.people['sample-designer']!;
   await exerciseDevelopmentSlaNative(h.db,new TodoProjectionService(new TodoService(h.db)),f.root,worker.actorId,undefined,[['特殊工艺','免洗']],{automaticQuotation:true,
    quotationAuthor:designer,submitRoute:acceptNativeCraftSample(new DevelopmentExecutionService(h.db,true),designer,f.people['development-clerk']!),
    fixedCraftSteps:[{craftKind:'printing',sequence:1},{craftKind:'special',sequence:2,specialCraft:craft}],onRouteComplete:async(sourceId,kind)=>{
    if(kind!=='development_craft_dispatch')return;dispatches++;
    const path='/ui/digital-quotation?kind=source&id='+sourceId,api=h.base+'/api/digital-production/sources/'+sourceId+'/quotation';
    const resource={kind:'source' as const,id:sourceId};
    if(dispatches===1){
     session=await h.open(worker.actorId,1165,{},path);
     const q=await (await session.page.request.get(api)).json();
     rowId=q.rows.find((r:{name:string})=>r.name==='印花').rowId;
     const receipt=await submitCraftFromOriginalQuote(session.page,'印花','5',new URL(api+'/secondary-craft/'+rowId+'/submit').pathname);
     expect(receipt.result).toMatchObject({state:'submitted',receipt:{action:'submit',appliedVersion:1}});
     await quotes.writeSecondaryCraft(approver,resource,rowId,'decision',{expectedVersion:1,decision:'approved'},randomUUID());
     await expect.poll(async()=>{const current=await (await session!.page.request.get(api)).json();return current.rows.find((r:{rowId:string})=>r.rowId===rowId).unitPrice;}).toBe('5');
    }else{
     const pending=(await h.db.query("SELECT t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_printing' AND t.state='ready'",[sourceId])).rows[0];
     const execution=new DevelopmentExecutionService(h.db,true),input=await arrangementInput(h.db,execution,f.root,sourceId,worker.actorId);
     input.entries=input.entries.map(entry=>entry.expectedTask?.taskId===pending.task_id?{...entry,assigneeId:other.id,reason:'TEST separate special artisan'}:entry);
     await execution.arrange(f.root,sourceId,input,randomUUID());
     const q=await (await session!.page.request.get(api)).json();
     expect(q.rows.find((r:{rowId:string})=>r.rowId===rowId)).toMatchObject({unitPrice:'5',canEditPrice:false,secondaryCraftEntry:true});
     const priceInput={expectedVersion:1,mode:'in_house',supplierId:null,unitPrice:'6',unit:'件',applicableQuantity:null,note:'',attachmentIds:[]};
     const write=await session!.page.request.post(api+'/secondary-craft/'+rowId+'/submit',{headers:{'idempotency-key':randomUUID()},data:priceInput});
     expect(write.status(),await write.text()).toBe(200);
     foreign=await h.open(other.id,1165,{},path);
     await foreign.page.getByRole('link',{name:'TEST session special报价与选厂',exact:true}).waitFor();
     expect(await foreign.page.getByRole('link',{name:'印花报价与选厂',exact:true}).count()).toBe(0);
     const denied=await foreign.page.request.post(api+'/secondary-craft/'+rowId+'/submit',{headers:{'idempotency-key':randomUUID()},data:{...priceInput,expectedVersion:2,unitPrice:'99'}});
     expect(denied.status()).toBe(403);
     const foreignQuote=await (await foreign.page.request.get(api)).json(),ownRow=foreignQuote.rows.find((r:{name:string})=>r.name===craft.definition.name);
     const submitted=await submitCraftFromOriginalQuote(foreign.page,craft.definition.name,'4',new URL(api+'/secondary-craft/'+ownRow.rowId+'/submit').pathname);
     await quotes.writeSecondaryCraft(approver,resource,ownRow.rowId,'decision',{expectedVersion:submitted.result.receipt.appliedVersion,decision:'approved'},randomUUID());
    }
   }});expect(dispatches).toBe(2);
  }finally{await session?.context.close();await foreign?.context.close();}
 });

 it('keeps ordered frozen craft labels and each selected task cutoff in the original cockpit',async()=>{
  configureTimelineAdoption(h.db,'fixed_v2');
  const f=h.f,library=new SpecialCraftLibraryService(h.db),standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}},steps:CraftStepChoice[]=[{craftKind:'embroidery',sequence:1}];
  for(const [index,name] of ['TEST 座舱激光','TEST 座舱烫钻'].entries()){const saved=await library.save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:{...standard,minutes:60*(index+1)},bulk:standard}},randomUUID());steps.push({craftKind:'special',sequence:index+2,specialCraft:saved});}
  const created=await exerciseDevelopmentSlaNative(h.db,new TodoProjectionService(new TodoService(h.db)),f.root,f.people['pattern-room-worker']!.actorId,undefined,[['特殊工艺','免洗']],{fixedCraftSteps:steps}),sid=created[0]!.sourceId;
  const original=(await h.db.query(`SELECT t.task_id,p.step_id,p.route_position,r.entered_at,r.due_at FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) JOIN digital_timeline_task_positions p USING(task_id) JOIN LATERAL(SELECT entered_at,due_at FROM digital_production_deadline_revisions WHERE task_id=t.task_id ORDER BY revision_id DESC LIMIT 1)r ON true WHERE a.source_id=$1 AND p.phase='dispatch' ORDER BY p.route_position`,[sid])).rows;
  expect(original).toHaveLength(3);expect(new Set(original.map(r=>r.entered_at.toISOString())).size).toBe(3);
  const tab=await h.open(f.root.actorId,1165,{},'/ui/digital-cockpit?selected='+sid+'&expanded=development&focus='+original[0]!.task_id);
  try{
   for(const [index,native] of original.entries()){
    if(index)await tab.page.goto(h.base+'/ui/digital-cockpit?selected='+sid+'&expanded=development&focus='+native.task_id);
    await tab.page.locator('[data-view="order"][aria-busy="false"]').waitFor();
    const response=await tab.page.request.get(h.base+'/api/digital-production/journeys/'+sid+'?view=cockpit');expect(response.status()).toBe(200);
    const dto=await response.json(),node=dto.stages.flatMap((stage:{nodes:JourneyNode[]})=>stage.nodes).find((n:JourneyNode)=>n.instanceId===native.task_id);
    expect(node).toMatchObject({label:index===0?'发绣花（工艺1）':`发${steps[index]!.specialCraft!.definition.name}（工艺${index+1}）`,timing:{actualStart:native.entered_at.toISOString(),target:{at:native.due_at.toISOString()}}});
    const current=tab.page.locator('.journey-current-panel');await current.getByRole('heading',{level:2}).waitFor();expect(await current.getByRole('heading',{level:2}).innerText()).toContain('当前节点：'+node.label);
    expect(await tab.page.locator('.cockpit-current-summary').innerText()).not.toContain('自身截止');
    const currentDates=current.locator('.cockpit-node-current');
    const cutoff=new Date(native.due_at);
    expect(await currentDates.evaluate((panel, value)=>panel.innerText.includes(value.label)||[...panel.querySelectorAll('time')].some(time=>time.dateTime===value.at),
     {at:cutoff.toISOString(),label:cutoff.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})})).toBe(true);
    const link=current.getByRole('link',{name:'查看节点记录',exact:true});expect(await link.count()).toBe(1);expect(await link.getAttribute('href')).toContain(native.task_id);
   }
   await tab.page.screenshot({path:join(h.evidence,'craft-instance-cockpit-1165.png'),fullPage:true});expect(h.errors).toEqual([]);
  }finally{await tab.context.close();}
 });

 it('assigns a bulk-only craft and fills only that price through the original authenticated quotation page',async()=>{
  const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'special-craft-original-todos-'+randomUUID()),
   {fullApp:true,orderTimeModel:true,orderTimeFlow:true});
  try{
  configureTimelineAdoption(h.db,'fixed_v2');
  const f=h.f,worker=f.people['pattern-room-worker']!,quotes=new DigitalQuotationService(h.db,true);
  const created=await exerciseDevelopmentSlaNative(h.db,new TodoProjectionService(new TodoService(h.db)),f.root,worker.actorId,undefined,[['无','免洗']],{fixedCraftSteps:[],automaticQuotation:true,quotationAuthor:f.people['sample-designer']!,publishedConsumption:'1.5'});
  const resource={kind:'source' as const,id:created[0]!.sourceId};
  let q=await quotes.read(f.root,resource);
  q=await quotes.save(f.root,resource,{expectedVersion:q.version,document:q.document!,assignments:q.assignments.map(a=>q.rows.find(row=>row.rowId===a.rowId)?.name==='IE加工单价'?{...a,priceAssigneeId:f.people.ie!.actorId}:a)},randomUUID());
  const ieRow=q.rows.find(row=>row.section==='外发工序')!;
  const ieOnly=await quotes.fillRow(f.people.ie!,resource,ieRow.rowId,{expectedVersion:q.version,unitPrice:'10'},randomUUID());
  expect(ieOnly.rows.map(row=>row.rowId)).toEqual([ieRow.rowId]);
  q=await quotes.read(f.root,resource);
  expect(q.rows.find(row=>row.section==='主料')).toMatchObject({consumption:'1.5',unitPrice:'20',consumptionSource:{kind:'technical_artifact'}});
  await quotes.confirm(f.people['sample-designer']!,resource,{expectedVersion:q.version,customerCode:'PD',customerConfirmedTotal:'50',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST bulk-only UI',workbenchPricing:{field:'customerUnitPrice',value:'50'},confirmedAt:businessNow().toISOString()},randomUUID());
  const source=(await h.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[resource.id])).rows[0];
  const order=await new DigitalProductionIdentityService(h.db,true).createOrder(f.root,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:source.design_style_no,orderDate:'2026-11-13',primaryMerchandiserId:f.people.merchandiser!.actorId,lines:[{color:'黑',customerDeliveryDate:'2027-03-01',sizes:[{size:'M',quantity:100}]}]}),randomUUID(),resource.id);
  const standard={minutes:120,calendar:'continuous' as const,reminder:{enabled:true,percent:70}};
  const craft=await new SpecialCraftLibraryService(h.db).save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST 仅大货压花',enabled:true,development:standard,bulk:standard}},randomUUID());
  const sibling=await new SpecialCraftLibraryService(h.db).save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST 并列大货烫钻',enabled:true,development:standard,bulk:standard}},randomUUID());
  const instructions=new ProductionInstructionService(h.db,true),seed=await instructions.read(f.root,order.productionOrderId);
  const saved=await instructions.save(f.root,order.productionOrderId,{expectedVersion:0,orderVersion:seed.currentOrderVersion,sourceRound:1,document:{...seed.document,secondaryCraft:'特殊工艺',craftSteps:[{craftKind:'special',sequence:1,specialCraft:craft},{craftKind:'special',sequence:2,specialCraft:sibling}],styleName:'TEST bulk only UI',category:'上衣',preshrink:'不需预缩',date:'2026-11-13'}},randomUUID());
  const ready=await productionReadinessFixture(h.db,f.root,order.productionOrderId,worker.actorId,f.people.warehouse!);
  await instructions.publish(f.root,order.productionOrderId,{expectedVersion:saved.version,orderVersion:saved.currentOrderVersion,expectedReadinessRevision:ready.revision},randomUUID());
  const bulk={kind:'order' as const,id:order.productionOrderId},path='/ui/digital-quotation?kind=order&id='+order.productionOrderId;
  const api=`/api/digital-production/orders/${order.productionOrderId}/quotation`;
  const admin=await h.open(f.root.actorId,1165,{},path);
  try{
   await admin.page.getByLabel('TEST 仅大货压花价格负责人',{exact:true}).selectOption('pattern_room_worker:'+worker.actorId);
   await admin.page.getByLabel('TEST 并列大货烫钻价格负责人',{exact:true}).selectOption('pattern_room_worker:'+worker.actorId);
   const assigned=await quotationWriteReceipt(admin.page,api,'PUT',()=>admin.page.getByRole('button',{name:'保存报价',exact:true}).click());
   expect(assigned.result.commandReceipt).toMatchObject({action:'save',appliedVersion:assigned.body.expectedVersion+1});
   const stored=await quotes.read(f.root,bulk),row=stored.rows.find(value=>value.name==='TEST 仅大货压花');
   expect(row?.assignment.priceAssigneeId).toBe(worker.actorId);
   expect(row?.craftBasis).toMatchObject({stage:'bulk',libraryId:craft.id,libraryVersion:craft.version,stepId:null});
   const rowId=row!.rowId;
   const own=await h.open(worker.actorId,1165,{},path);
   try{
    expect(await own.page.getByLabel('IE加工单价负责单价',{exact:true}).count()).toBe(0);
    const other=stored.rows.find(value=>value.name===sibling.definition.name)!;
    const task=async(id:string)=>{
     const response=await own.page.request.get(h.base+'/api/todos/mine/'+id);
     return {status:response.status(),body:response.ok()?await response.json():null};
    };
    expect((await task(rowId)).status).toBe(200);
    expect((await task(other.rowId)).status).toBe(200);
    const action=`${api}/secondary-craft/${rowId}`;
    await own.page.getByRole('link',{name:'TEST 仅大货压花报价与选厂',exact:true}).click();
    const price=own.page.getByRole('textbox',{name:'工艺单价',exact:true});
    await price.fill('8');
    const draft=await quotationWriteReceipt(own.page,action+'/draft','PUT',()=>own.page.getByRole('button',{name:'保存工艺报价草稿',exact:true}).click());
    expect(draft.result).toMatchObject({state:'draft',receipt:{action:'draft',appliedVersion:1}});
    expect((await task(rowId)).status).toBe(200);
    const approverIdentity=await h.dedicated('owner_group','TEST exact first bulk craft approval');
    await new MemberModuleBindingService(h.db).run(f.root.actorId,{li_zhonghao:f.people.owner!.actorId,wu_yunfeng:approverIdentity.id,li_junyue:f.root.actorId},true);
    const approval={actorId:approverIdentity.id};
    const priced=await quotationWriteReceipt(own.page,action+'/submit','POST',()=>own.page.getByRole('button',{name:'提交工艺报价审批',exact:true}).click());
    expect(priced.body).toMatchObject({expectedVersion:1,mode:'in_house',unitPrice:'8',unit:'件'});
    expect(priced.result).toMatchObject({target:{rowId,stage:'bulk',scopeId:bulk.id,sourceVersion:saved.version},state:'submitted',receipt:{action:'submit',appliedVersion:2}});
    const approvalPage=await h.open(approval.actorId,1165,{},`/ui/secondary-craft-quotation?kind=order&id=${bulk.id}&craft=${rowId}`);
    try{
     const revision=async(number:number)=>(await h.db.query(`SELECT revision_id,approver_id FROM digital_secondary_craft_quote_revisions
      WHERE scope_id=$1 AND stage='bulk' AND row_id=$2 AND revision=$3`,[bulk.id,rowId,number])).rows[0];
     const first=await revision(2);expect(first.approver_id).toBe(approval.actorId);
     expect((await task(rowId)).status).toBe(404);
     expect((await task(other.rowId)).status).toBe(200);
     const approvalTodo=await approvalPage.page.request.get(h.base+'/api/todos/mine/'+first.revision_id);
     expect(approvalTodo.status(),await approvalTodo.text()).toBe(200);
     expect(JSON.stringify(await approvalTodo.json())).toContain('审批TEST 仅大货压花报价 v2');
     await approvalPage.page.getByRole('textbox',{name:'退回原因',exact:true}).fill('TEST 请复核部分工艺成本');
     const returned=await quotationWriteReceipt(approvalPage.page,action+'/decision','POST',()=>approvalPage.page.getByRole('button',{name:'退回本版工艺报价',exact:true}).click());
     expect(returned.body).toMatchObject({expectedVersion:2,decision:'returned'});
     expect((await task(rowId)).body?.orderContext?.status).toBe('工艺报价已退回，待原报价人修改');
     expect((await task(other.rowId)).status).toBe(200);
     await own.page.reload();
     await price.fill('9');
     const resubmitted=await quotationWriteReceipt(own.page,action+'/submit','POST',()=>own.page.getByRole('button',{name:'提交工艺报价审批',exact:true}).click());
     expect(resubmitted.result).toMatchObject({state:'submitted',receipt:{action:'submit',appliedVersion:3}});
     expect((await task(rowId)).status).toBe(404);
     expect((await revision(3)).approver_id).toBe(approval.actorId);
     const stale=await approvalPage.page.request.post(h.base+action+'/decision',{headers:{'idempotency-key':randomUUID()},
      data:{expectedVersion:2,decision:'approved'}});
     expect(stale.status()).toBe(409);
     await approvalPage.page.reload();
     await quotationWriteReceipt(approvalPage.page,action+'/decision','POST',()=>approvalPage.page.getByRole('button',{name:'批准本版工艺报价',exact:true}).click());
     const final=await quotes.read(f.root,bulk);
     expect(final.rows.find(value=>value.rowId===rowId)?.unitPrice).toBe('9');
     expect(final.rows.find(value=>value.rowId===other.rowId)?.unitPrice).toBe('');
     const events=(await h.db.query("SELECT count(*)::int AS count FROM digital_production_notification_events WHERE todo_id=$1 AND event_kind='special_craft_quotation'",[rowId])).rows;
     expect(events).toEqual([{count:1}]);
    }finally{await approvalPage.close();}
    await own.page.screenshot({path:join(h.evidence,'special-craft-bulk-price-1165.png'),fullPage:true});
    const assignment=(await h.db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='pattern_room_worker' AND revoked_at IS NULL",[worker.actorId])).rows[0];
    await f.access.assignRole(h.admin,{userId:worker.actorId,roleCode:'finance_read',reason:'TEST keep same session after craft role withdrawal'});
    await f.access.revokeRole(h.admin,assignment.assignment_id,'TEST bulk special craft current role withdrawal');
    const response=await own.page.request.get(h.base+api);
    expect([403,404]).toContain(response.status());
    expect([403,404]).toContain((await own.page.request.get(h.base+`${api}/secondary-craft/${rowId}`)).status());

   }finally{await own.context.close();}
   expect(h.errors).toEqual([]);
  }finally{await admin.context.close();}
  }finally{configureTimelineAdoption(h.db,'legacy');await h.writeEvidence();await h.dispose();}
 });

 it('keeps new managed drafts on the independent craft editor before plan adoption, after save and reopen',async()=>{
  const designer=h.f.people['sample-designer']!,identity=new DigitalProductionIdentityService(h.db,true),forms=new DigitalDevelopmentService(h.db,true);
  configureTimelineAdoption(h.db,'legacy');
  const old=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-OLD-DRAFT-'+randomUUID(),temporaryStyleNo:null,customerCode:null},randomUUID());
  await forms.save(designer,old.sourceId,{expectedVersion:0,document:initialDevelopmentDocument()},randomUUID());
  const settings=new OrderTimeSettingsService(h.db),current=await settings.read(h.f.root);
  await settings.save(h.f.root,{expectedVersion:current.version,values:prepareTimeFrameworkConfiguration(r5OneHourConfiguration())},randomUUID());
  expect((await forms.read(designer,old.sourceId)).timelineSchemaVersion).toBeUndefined();
  const standard={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
  const craft=await new SpecialCraftLibraryService(h.db).save(h.f.root,{id:null,expectedVersion:0,definition:{name:'TEST managed draft special',enabled:true,development:standard,bulk:standard}},randomUUID());
  const style='TEST-MANAGED-DRAFT-'+randomUUID(),tab=await h.open(designer.actorId,1165,{},'/ui/digital-production?workspace=designer&section=create');
  try{
   const page=tab.page;
   await page.getByRole('button',{name:'新建开发订单',exact:true}).click();
   await chooseDevelopmentCreation(page,'纯开发');
   await page.getByLabel('设计款号',{exact:true}).fill(style);
   expect(await page.locator('#development-workbench-brand').count()).toBe(0);
   for(const [field,option] of [[/^板类/,/^头版$/],[/^销售年份/,/^\d{4}/],[/^销售系列/,/^P/],[/^辅料是否需要对色/,/无需对色/]] as const){
    await page.getByRole('combobox',{name:field}).click();
    await page.getByRole('option',{name:option}).first().click();
   }
   const craftGroup=page.getByRole('group',{name:'工艺',exact:true});
   expect(await craftGroup.count()).toBe(0);
   await page.getByRole('button',{name:'下一步',exact:true}).click();
   await craftGroup.waitFor();
   await craftGroup.getByRole('button',{name:'需要',exact:true}).click();
   await craftGroup.getByLabel('印花',{exact:true}).check();
   await craftGroup.getByRole('group',{name:'特殊工艺',exact:true}).getByRole('button',{name:'有',exact:true}).click();
   await craftGroup.getByRole('combobox',{name:'选择具体特殊工艺',exact:true}).press('Enter');
   await page.getByRole('option',{name:craft.definition.name,exact:true}).click();
   for(const [index,name] of [ '印花',craft.definition.name ].entries()){
    await craftGroup.getByRole('combobox',{name:new RegExp('^第 '+(index+1)+' 站工艺')}).press('Enter');
    await page.getByRole('option',{name,exact:true}).click();
   }
   await page.getByRole('button',{name:'保存开发资料草稿',exact:true}).click();
   let id='';
   await expect.poll(async()=>{id=(await h.db.query('SELECT source_id FROM digital_production_sources WHERE design_style_no=$1',[style])).rows[0]?.source_id??'';return id?(await forms.read(designer,id)).version:0;}).toBe(1);
   const first=await forms.read(designer,id);
   expect(first.timelineSchemaVersion).toBe(2);expect(first.independentRevisions).toBe(false);
   expect(first.document!.craft).toBe('特殊工艺');
   expect(first.document!.craftOrderConfirmed).toBe(true);
   expect(first.document!.craftSteps!.map(s=>s.craftKind)).toEqual(['printing','special']);
   expect((await h.db.query('SELECT 1 FROM digital_development_sla_plans WHERE source_id=$1',[id])).rowCount).toBe(0);
   await expect.poll(()=>craftGroup.getByRole('combobox',{name:'选择具体特殊工艺',exact:true}).count()).toBe(1);
   expect(await page.getByRole('group',{name:'工艺',exact:true}).getByLabel('印花',{exact:true}).isChecked()).toBe(true);
   // Reopen the same saved draft through the designer's actual draft box.
   await page.getByRole('button',{name:'返回列表',exact:true}).click();
   await page.getByRole('region',{name:'开发草稿箱',exact:true}).getByRole('button',{name:style,exact:true}).click();
   const reopenedCraft=page.getByRole('group',{name:'工艺',exact:true});
   await reopenedCraft.waitFor(); // The saved wizard step must resume after the async source read.
   await page.locator('#development-prior-steps').getByText(style,{exact:true}).waitFor();
   expect(await reopenedCraft.getByLabel('印花',{exact:true}).isChecked()).toBe(true);
   const firstStation=reopenedCraft.getByRole('combobox',{name:/^第 1 站工艺/});
   const secondStation=reopenedCraft.getByRole('combobox',{name:/^第 2 站工艺/});
   await expect.poll(()=>firstStation.innerText()).toContain('印花');
   await expect.poll(()=>secondStation.innerText()).toContain(craft.definition.name);
   // Reopening can replace the station while the restored page settles. A
   // locator press here sent ArrowDown to BODY in the real Chromium trace.
   // Establish focus on the live control, then use the actual keyboard.
   await firstStation.scrollIntoViewIfNeeded();
   await expect.poll(()=>firstStation.evaluate(async(el:HTMLElement)=>{
    el.focus({preventScroll:true});
    await new Promise<void>(ready=>requestAnimationFrame(()=>requestAnimationFrame(()=>ready())));
    return el.isConnected&&document.activeElement===el;
   })).toBe(true);
   await page.keyboard.press('ArrowDown');
   await firstStation.and(page.locator('[aria-expanded="true"]')).waitFor();
   const listboxId=await firstStation.getAttribute('aria-controls');
   expect(listboxId).toBeTruthy();
   const nextOption=page.getByRole('listbox').and(page.locator(`[id=${JSON.stringify(listboxId)}]`))
    .getByRole('option',{name:craft.definition.name,exact:true});
   const optionId=await nextOption.getAttribute('id');
   expect(optionId).toBeTruthy();
   await page.keyboard.press('ArrowDown');
   await expect.poll(()=>firstStation.getAttribute('aria-activedescendant')).toBe(optionId);
   await page.keyboard.press('Enter');
   await expect.poll(()=>secondStation.innerText()).toContain('印花');
   await saveDraftAndReadReceipt(page,id,1);
   const reopened=await forms.read(designer,id);
   expect(reopened.version).toBe(2);
   expect(reopened.document!.craftSteps!.map(s=>s.craftKind)).toEqual(['special','printing']);
   expect(reopened.document!.craftSteps![0]!.specialCraft).toEqual(craft);
   // Copying specifications creates a new source; it does not inherit an old editor/version.
   const copy=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style+'-COPY',temporaryStyleNo:null,customerCode:null},randomUUID());
   const copied=await forms.save(designer,copy.sourceId,{expectedVersion:0,document:{...reopened.document!,orderDate:null}},randomUUID());
   expect(copied.timelineSchemaVersion).toBe(2);expect(copied.document!.craftSteps).toEqual(reopened.document!.craftSteps);
   const worker=h.f.people['pattern-room-worker']!;
   await expect(forms.read(worker,id)).rejects.toMatchObject({statusCode:404});
   await expect(forms.save(worker,id,{expectedVersion:2,document:reopened.document!},randomUUID())).rejects.toMatchObject({statusCode:404});
   const afterDeniedSave=await forms.read(designer,id);
   expect(afterDeniedSave.version).toBe(reopened.version);
   expect(afterDeniedSave.document?.craftSteps).toEqual(reopened.document!.craftSteps);
   expect((await forms.read(designer,old.sourceId)).timelineSchemaVersion).toBeUndefined();
   await page.screenshot({path:join(h.evidence,'managed-draft-reopened.png'),fullPage:true});
   expect(h.errors).toEqual([]);
  }catch(error){await writeFile(join(h.evidence,'managed-draft-failure.txt'),await tab.page.locator('body').innerText());throw error;}finally{await tab.context.close();}
 });

});

// The production app shares a craft library within a test schema. A batch
// that intentionally creates two library entries must not change the exact
// library list or rank that the original settings test is proving.
(url?it:it.skip)('uses the native named step and receipt for embroidery and a two-special-craft batch',async()=>{
 const h=await supplychainSettingsBrowser(url!,join(process.env.RUNNER_TEMP??tmpdir(),'special-craft-isolated-batch-'+randomUUID()),{fullApp:true,orderTimeModel:true});
 try{
   configureTimelineAdoption(h.db,'fixed_v2');
   const {db,f}=h,designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!,clerk=f.people['development-clerk']!;
   const execution=new DevelopmentExecutionService(db,true,h.patternOrders),quotes=new DigitalQuotationService(db,true);
   const approvedBy=await bindFixtureCraftApprover(f),library=new SpecialCraftLibraryService(db);
   const timing={minutes:60,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
   const special=await Promise.all(['烫钻','激光'].map(name=>library.save(f.root,{id:null,expectedVersion:0,
    definition:{name:`TEST 本次 ${name}`,enabled:true,development:timing,bulk:timing}},randomUUID())));
   const names=['绣花',...special.map(record=>record.definition.name)];
   let index=0;
   const [fixture]=await exerciseDevelopmentSlaNative(db,new TodoProjectionService(new TodoService(db)),f.root,worker.actorId,undefined,[['特殊工艺','免洗']],{
    fixedCraftSteps:[{craftKind:'embroidery',sequence:1},...special.map((snapshot,offset)=>({craftKind:'special' as const,sequence:offset+2,specialCraft:snapshot}))],
    automaticQuotation:true,quotationAuthor:designer,submitRoute:acceptNativeCraftSample(execution,designer,clerk),
    async onRouteComplete(sourceId,kind){
     if(kind!=='development_craft_dispatch')return;
     const resource={kind:'source' as const,id:sourceId};
     const label=names[index++];
     const whole=await quotes.read(designer,resource);
     const row=whole.rows.find(value=>value.name===label);
     expect(whole.rows.map(value=>value.name)).toContain(label);
     expect(whole.assignments.find(value=>value.rowId===row?.rowId)?.priceAssigneeId).toBe(worker.actorId);
     await approveFixtureCraftPrice(quotes,worker,approvedBy,resource,row!.rowId,'3');
    },
   });
   const sourceId=fixture!.sourceId,resource={kind:'source' as const,id:sourceId};
   const original=(await execution.read(designer,sourceId)).craftHandling!;
   expect(original.map(item=>item.label).sort()).toEqual([...names].sort());
   expect(new Set(original.map(item=>item.stepId)).size).toBe(3);
   const order=`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`,base=h.base+`/api/digital-production/sources/${sourceId}/execution`;
   const [design,maker,receiving]=await Promise.all([h.open(designer.actorId,1165,{},order),h.open(worker.actorId,1165,{},'/ui/home'),h.open(clerk.actorId,1165,{},'/ui/home')]);
   const row=(stepId:string)=>design.page.locator(`[data-designer-craft-step="${stepId}"]`);
   const command=(path:string)=>design.page.waitForResponse(r=>r.url()===base+path&&r.request().method()==='POST');
   try{
    const embroidery=original.find(item=>item.label==='绣花')!;
    await row(embroidery.stepId).getByRole('button',{name:'发起工艺重做',exact:true}).click();
    await row(embroidery.stepId).getByRole('textbox',{name:'本道需要重做的问题',exact:true}).fill('TEST 只重做本道绣花');
    const single=command('/craft-reworks');
    await row(embroidery.stepId).getByRole('button',{name:'确认本道重做',exact:true}).click();
    const started=await single;expect(started.status(),await started.text()).toBe(200);
    const startedWork=await started.json();
    expect(startedWork.stepId).toBe(embroidery.stepId);
    await row(embroidery.stepId).getByText('重做 · 待制作',{exact:true}).waitFor();
    await design.page.getByRole('button',{name:'选择多道工艺重做',exact:true}).click();
    for(const name of names.slice(1))await design.page.getByRole('checkbox',{name,exact:true}).check();
    await design.page.getByRole('textbox',{name:'重做问题',exact:true}).fill('TEST 两道同类执行岗位使用自己的工序和回样');
    const batch=command('/craft-reworks');
    await design.page.getByRole('button',{name:'确认所选工艺重做',exact:true}).click();
    const submitted=await batch;expect(submitted.status(),await submitted.text()).toBe(200);
    const {items}=await submitted.json() as {items:Array<{taskId:string;stepId:string;reworkId:string}>};
    expect(items.map(item=>item.stepId).sort()).toEqual(original.filter(item=>item.label!=='绣花').map(item=>item.stepId).sort());
    const receipts:string[]=[];
    for(const work of [startedWork,...items]){
     const was=original.find(item=>item.stepId===work.stepId)!;
     await row(was.stepId).getByText('重做 · 待制作',{exact:true}).waitFor();
     expect(await row(was.stepId).getByRole('link',{name:'查看回样照片 1',exact:true}).count()).toBe(0);
     const photo=await taskResult(db,execution,worker,sourceId,work.taskId,'工艺回样照片');
     await maker.page.goto(h.base+`/ui/digital-production?task=${work.taskId}&taskView=handle`);
     const completed=await maker.page.request.post(base+'/route',{headers:{'idempotency-key':randomUUID()},
      data:{taskId:work.taskId,result:'通过',note:'TEST 师傅实际完成本次回样',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]}});
     expect(completed.status(),await completed.text()).toBe(200);
     const {reviewTaskId}=await completed.json();
     await design.page.goto(h.base+todoDestination({routeName:'digital_development',entityId:sourceId,todoId:reviewTaskId,craftReviewStepId:work.stepId}));
     await row(was.stepId).getByText('待设计确认',{exact:true}).waitFor();
     const current=(await execution.read(designer,sourceId)).craftCurrent!.find(item=>item.stepId===was.stepId)!;
     expect(current.sample).toMatchObject({label:was.label,workTaskId:work.taskId,reviewTaskId,photoIds:[photo]});
     expect(current.sample?.sampleFactId).not.toBe(was.sampleFactId);
     const confirmation=command('/craft-samples/confirm');
     await row(was.stepId).getByRole('button',{name:'确认工艺并转交文员',exact:true}).click();
     const moved=await confirmation;expect(moved.status(),await moved.text()).toBe(200);
     const {receiptTaskId}=await moved.json();
     await receiving.page.goto(h.base+`/ui/digital-production?task=${receiptTaskId}`);
     const acceptance=receiving.page.waitForResponse(r=>r.url()===base+'/craft-samples/receive'&&r.request().method()==='POST');
     await receiving.page.getByRole('button',{name:'确认实际收到本道回样',exact:true}).click();
     const received=await acceptance;expect(received.status(),await received.text()).toBe(200);
     receipts.push(receiptTaskId);
     await design.page.goto(h.base+order);
     await row(was.stepId).getByText('已实际接收',{exact:true}).waitFor();
    }
    const latest=await execution.read(designer,sourceId);
    expect(latest.routeFacts.filter(fact=>fact.kind==='工艺文员实收'&&receipts.includes(fact.taskId!))).toHaveLength(3);
    expect((await quotes.read(worker,resource)).rows.filter(item=>names.includes(item.name)).map(item=>item.unitPrice)).toEqual(['3','3','3']);
   }finally{await Promise.all([design.close(),maker.close(),receiving.close()]);}
 }finally{configureTimelineAdoption(h.db,'legacy');await h.writeEvidence();await h.dispose();}
},240_000);
