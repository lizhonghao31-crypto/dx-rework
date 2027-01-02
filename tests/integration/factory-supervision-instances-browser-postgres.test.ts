import {canLeaveProductionPanel} from '../../apps/web/src/production-reporting-page.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import type {QuotationAssembly} from '@dx-rework/contracts/digital-quotation';
import {beforeAdvancePurchases} from '../helpers/business-anchor-fixture.js';
import {bulkSlaEvidence} from '../../apps/api/src/production-platform/bulk-sla-evidence.js';
import {readSeriesPlanFacts} from '../../apps/api/src/production-platform/series-plan-facts.js';
import {ProductionTrials} from '../../apps/web/src/production-trials.js';
import {FactoryBatchPanel} from '../../apps/web/src/factory-batch-panel.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {preparationSupplement} from '../../apps/api/src/production-platform/preparation-todos.js';
import {fabricInspectionRefs} from '../../apps/web/src/bulk-fabric-panel.js';
import {bindFixtureCraftApprover,createCraftSupplier} from '../helpers/secondary-craft-approval-fixture.js';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import type {BrowserContext} from 'playwright';
import type {FakeObjectStorage} from '../../apps/api/src/tools/storage.js';
import pg from 'pg';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {SpecialCraftLibraryService} from '../../apps/api/src/production-platform/special-craft-library.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {readGarmentReworkSource} from '../../apps/api/src/production-platform/garment-quality.js';
import {garmentSlaEvidence} from '../../apps/api/src/production-platform/garment-sla-evidence.js';
import {SlaOrderService} from '../../apps/api/src/production-platform/sla-order-service.js';
import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {JourneyFilterSchema} from '@dx-rework/contracts/digital-production-journey';
import {craftStepIdentity,type CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import {CreateResponsibilityDraftSchema,CreateSupplierSchema,ResponsibilityDeterminationResponseSchema} from '@dx-rework/contracts';
import {FactoryLogisticsSchema} from '@dx-rework/contracts/factory-flow';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {warehouseOriginalIssueFixture} from '../helpers/warehouse-original-issue-fixture.js';
import {productionReadinessFixture,completeBulkRangeFixture} from '../helpers/production-readiness-fixture.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {MemberModuleBindingService} from '../../apps/api/src/access/member-module-binding-service.js';
import {warehouseFactories} from '../../apps/api/src/production-platform/warehouse-shipping.js';
import {readWarehouseCraftFactoryBasis} from '../../apps/api/src/production-platform/warehouse-craft-factory-basis.js';
import {lockCraftProblemForOriginalRework,readCurrentCraftProblem} from '../../apps/api/src/production-platform/quality-craft-problem-scope.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {ReworkInitiationService} from '../../apps/api/src/rework/service.js';
import {ReworkV2SubmissionService} from '../../apps/api/src/rework/v2-submission-service.js';
import {ensureWithinSourceReceivingActualQuantity} from '../../apps/api/src/rework/receiving-quantity-ceiling.js';
import {ProcessConfigurationService} from '../../apps/api/src/rework/process-configuration-service.js';
import {ProcessWorkerPlanService} from '../../apps/api/src/rework/process-worker-plan-service.js';
import {WorkReportingService} from '../../apps/api/src/rework/work-reporting-service.js';
import {WholeOrderReviewService} from '../../apps/api/src/rework/whole-order-review-service.js';
import {AuthorizedResponsibilityDeterminationService} from '../../apps/api/src/rework/responsibility-determination-authorized-service.js';
import {externalCraftRepairProgress} from '../../apps/api/src/production-platform/warehouse-craft-rework-return.js';
import {readQualityWarehouseCraftOccupation} from '../../apps/api/src/production-platform/quality-warehouse-craft-occupation.js';
import {ProductionReportingService} from '../../apps/api/src/sourcing/production-reporting-service.js';
import {ProductionClosureService} from '../../apps/api/src/sourcing/production-closure-service.js';
import {ReceivingService} from '../../apps/api/src/receiving/receiving-service.js';
import {pendingReceivingForAuthorizedOrders} from '../../apps/api/src/receiving/pending-receiving-original-allocation.js';
import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
async function routeIsolatedQualityPhotos(context:BrowserContext,storage:FakeObjectStorage,beforeStore?:()=>Promise<void>){
 await context.route('https://private.example.test/',async route=>{
  const request=route.request();
  if(request.method()!=='POST')return route.abort();
  const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
  const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer());
  const sha256=createHash('sha256').update(bytes).digest('hex');
  expect(storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
  expect(sha256).toBe(form.get('x-oss-meta-sha256'));
  await beforeStore?.();
  await storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
  await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
 });
 return {name:'TEST quality.png',mimeType:'image/png',buffer:await sharp({create:{width:25,height:25,channels:3,background:'blue'}}).png().toBuffer()};
}
(url?describe.sequential:describe.skip)('frozen double-special factory supervision through original App',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-factory-supervision-app-')),{fullApp:true,factoryReporting:true,cutting:true,workbenchNumberedCreation:true,originalCraftRework:true,merchandiserWorkbench:true});configureTimelineAdoption(h.f.db,'fixed_v2');});
 afterAll(async()=>{if(h){configureTimelineAdoption(h.f.db,'legacy');await h.writeEvidence();await h.dispose();}});
 it('opens the original ship sample task directly in the merchandiser workbench and hands off its actual PO once',async()=>{
  const f=h.f,original=await f.bulkReady('无'),flow=new FactoryFlowService(f.db);
  const before=await flow.read(original.primary,original.id);
  const task=before.tasks.find(t=>t.taskKind==='bulk_ship_sample')!;
  expect(before.canRecordShipSample).toBe(true);
  const tab=await h.open(original.primary.actorId,1363,{},'/ui/my-tasks'),page=tab.page;
  try{
   page.setDefaultTimeout(12000);
   const list=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/todos/merchandiser/current');
   await page.locator('nav[aria-label="主导航"]').getByRole('link',{name:'跟单工作区',exact:true}).click();
   const response=await list;expect(response.status()).toBe(200);
   expect((await response.json()).items).toContainEqual(expect.objectContaining({itemId:task.taskId,shipSample:true,originalOrderId:original.id}));
   const row=page.getByRole('button',{name:'寄船样',exact:true}).first();
   await row.click();
   const panel=page.getByRole('region',{name:'本单船样',exact:true});
   await panel.waitFor();
   await page.screenshot({path:join(h.evidence,'sample-pc.png'),fullPage:true});
   await page.setViewportSize({width:390,height:844});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   await panel.getByLabel('快递单号').fill('TEST-PR11-POST');
   await page.getByRole('button',{name:'返回跟单列表'}).click();
   await page.locator('[data-system-dialog-kind="confirm"]').getByRole('button',{name:'取消',exact:true}).click();
   expect(await panel.getByLabel('快递单号').inputValue()).toBe('TEST-PR11-POST');
   await page.screenshot({path:join(h.evidence,'sample-mobile.png'),fullPage:true});
   const started=businessNow().getTime();
   const [sent]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/orders/'+original.id+'/factory-flow/followup')&&r.request().method()==='POST'),
    panel.getByRole('button',{name:'记录已寄出'}).click()
   ]);
   expect(sent.status(),(await sent.text()).slice(0,160)).toBeLessThan(300);
   await panel.getByText(/已寄出 · .*TEST-PR11-POST/).waitFor();
   const saved=await flow.read(original.primary,original.id);
   expect(saved.shipSamples).toHaveLength(1);
   expect(sent.request().postDataJSON()).not.toHaveProperty('occurredAt');
   expect(Date.parse(saved.shipSamples![0]!.occurredAt!)).toBeGreaterThanOrEqual(started);
   const stamps=(await h.db.query("SELECT event_kind,occurred_at,time_quality FROM digital_production_task_events WHERE resource_id=$1 AND (event_kind='ship_sample_sent' OR task_id=$2 AND event_kind='completed')",[original.id,task.taskId])).rows;
   expect(stamps).toHaveLength(2);
   for(const stamp of stamps){expect(stamp.time_quality).toBe('现场登记');expect(stamp.occurred_at.toISOString()).toBe(saved.shipSamples![0]!.occurredAt);}
   expect(saved.shipSamples?.[0]?.lineIds).toEqual(before.lines.map(l=>l.lineId));
   expect(saved.tasks.find(t=>t.taskId===task.taskId)?.state).toBe('completed');
   await page.getByRole('button',{name:'返回跟单列表'}).click();
   await expect.poll(()=>page.getByRole('button',{name:'寄船样'}).count()).toBe(0);
  }finally{await tab.close();}
 });
 it('opens and records only the assigned original craft communication from the live merchandiser menu',async()=>{
  const f=h.f,original=await f.bulkReady('印花');
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[original.caseId])).rows[0]!;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await original.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db),sheet=await flow.read(f.root,original.id),task=sheet.tasks.find(row=>row.taskKind==='process_logistics')!;
  const assignee=Object.values(f.people).find(person=>person.actorId!==f.root.actorId&&person.actorRoles.includes(task.requiredRole))!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,task.taskId,assignee.actorId,randomUUID());
  const tab=await h.open(assignee.actorId,1165,{},'/ui/my-tasks');
  try{
   const originalList=tab.page.waitForResponse(response=>new URL(response.url()).pathname==='/api/todos/merchandiser/current');
   await tab.page.locator('nav[aria-label="主导航"]').getByRole('link',{name:'跟单工作区',exact:true}).click();
   const listed=await originalList;expect(listed.status(),await listed.text()).toBe(200);
   expect(await listed.json()).toMatchObject({craftOnly:true,items:[{itemId:task.taskId,craftCommunication:{taskId:task.taskId,
    orderId:original.id,preparationId:sheet.preparationId,stepRef:task.stepRef??null}}]});
   expect(await tab.page.getByRole('button',{name:'查订单',exact:true}).count()).toBe(0);
   await tab.page.getByRole('button',{name:'办理本项工艺沟通',exact:true}).click();
   const panel=tab.page.getByRole('region',{name:'本项工艺沟通',exact:true}),note='TEST only this exact physical craft scope';
   const input=panel.getByRole('textbox',{name:'本次沟通内容',exact:true});
   await input.fill(note);
   expect(await panel.getByText(/工艺发出|工艺回仓/).count()).toBe(0);
   const submissions:Array<{body:unknown;key:string|undefined}>=[];
   const path=`/orders/${original.id}/factory-flow/logistics`;
   await tab.page.route('**'+path,async route=>{
    if(route.request().method()!=='POST')return route.continue();
    submissions.push({body:route.request().postDataJSON(),key:route.request().headers()['idempotency-key']});
    if(submissions.length!==1)return route.continue();
    const real=await route.fetch();expect(real.status(),await real.text()).toBe(200);await route.abort('failed');
   });
   await panel.getByRole('button',{name:'记录沟通',exact:true}).click();
   await panel.getByRole('alert').waitFor();
   const sent=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/orders/${original.id}/factory-flow/logistics`));
   await panel.getByRole('button',{name:'使用原内容核对提交结果',exact:true}).click();
   const saved=await sent;expect(saved.status(),await saved.text()).toBe(200);
   expect(saved.request().postDataJSON()).not.toHaveProperty('occurredAt');
   expect(saved.request().postDataJSON()).toMatchObject({kind:'工艺沟通',note,...(task.stepRef?{stepRef:task.stepRef}:{})});
   expect(submissions).toEqual([submissions[0],submissions[0]]);expect(submissions[0]?.key).toBeTruthy();
   await panel.getByText(note,{exact:true}).waitFor();
   expect((await flow.read(f.root,original.id)).facts.map(fact=>fact.kind)).toEqual(['工艺沟通']);
   const wrong=await tab.context.request.get(h.base+`/api/digital-production/orders/${original.id}/factory-flow/workbench-communication?`+
    new URLSearchParams({taskId:randomUUID(),preparationId:sheet.preparationId!,...(task.stepRef?{stepRef:task.stepRef}:{})}));
   expect(wrong.status()).toBe(404);
  }finally{await tab.close();}
  const ordinary=await h.open(f.people.merchandiser!.actorId,1165,{},'/ui/my-tasks');
  try{
   const candidate=await ordinary.context.request.get(h.base+'/api/todos/merchandiser/current');
   expect(candidate.status(),await candidate.text()).toBe(200);
   expect((await candidate.json()).items.map((item:{itemId:string})=>item.itemId)).not.toContain(task.taskId);
   const denied=await ordinary.context.request.post(h.base+`/api/digital-production/orders/${original.id}/factory-flow/logistics`,{
    headers:{'idempotency-key':randomUUID()},data:{kind:'工艺沟通',note:'TEST other role',supplier:'',occurredAt:businessNow().toISOString(),
      expectedRevision:(await flow.read(f.root,original.id)).revision,...(task.stepRef?{stepRef:task.stepRef}:{})},
   });
   expect(denied.status()).toBe(403);
  }finally{await ordinary.close();}
 });
 it('uses one assigned QC to report production, inspect, read the board and complete and ship with 30 site photos',async()=>{
  const f=h.f,original=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:40}),qc=f.people.qc!,warehouse=f.people.warehouse!,flow=new FactoryFlowService(f.db);
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[original.caseId])).rows[0].cutting_order_id;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await original.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:40,attachmentIds:[await f.image(cutter)]},randomUUID());
  const before=await flow.read(f.root,original.id),occurredAt=businessNow().toISOString();
  await flow.dispatch(warehouse,original.id,{expectedRevision:before.revision,supplierId:f.supplierId,occurredAt,note:'TEST original factory dispatch'},randomUUID());
  const current=await flow.read(f.root,original.id),task=current.tasks.find(row=>row.taskKind==='factory_production_qc')!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,task.taskId,qc.actorId,randomUUID());
  const id=current.productionId!,reports=new ProductionReportingService(f.db);
  const tab=await h.open(qc.actorId,1363,{},'/ui/production-reporting/'+id);
  const page=tab.page;
  try{
   page.setDefaultTimeout(12000);
   const editor=page.locator('.qc-progress-editor');
   const notice={eventId:randomUUID(),title:'TEST 生产进度更新',actionable:true,context:{styleNo:'TEST',orderId:original.id,colors:['黑','蓝'],poNumbers:['TEST-1','TEST-2']},createdAt:new Date().toISOString(),route:{routeName:'cost_review',entityId:original.id,todoId:original.id}};
   await page.route('**/digital-production/notifications/**',r=>r.fulfill({headers:{'x-dx-rework-actor-id':qc.actorId},json:{notification:notice,remainingCount:1}}));
   await page.reload();
   await page.getByRole('region',{name:'站内提醒'}).getByText(notice.title).waitFor();
   await editor.waitFor();
   await routeIsolatedQualityPhotos(tab.context,f.storage);
   await page.screenshot({path:join(h.evidence,'qc-form-entry.png'),fullPage:true});
   expect(await editor.getByRole('button',{name:'需处理',exact:true}).count()).toBe(1);
   await editor.getByLabel('本次新增成品量（选填）').fill('6');
   expect(await editor.locator('input[max="100"]').count()).toBe(0);
   await editor.getByText('现场说明与关键事件',{exact:true}).click();
   await editor.getByRole('checkbox',{name:/首件事件/}).check();
   const files=await Promise.all(Array.from({length:31},async(_,i)=>({name:'TEST-'+i+'.png',mimeType:'image/png',buffer:await sharp({create:{width:35,height:35,channels:3,background:{r:i*7,g:24,b:122}}}).png().toBuffer()})));
   const upload=editor.getByLabel('本次现场照片',{exact:true});
   await upload.setInputFiles(files);await editor.getByText('每次最多30张照片').waitFor();
   await upload.setInputFiles(files.slice(0,30));
   await expect.poll(()=>editor.locator('.qc-progress-photos figure').count(),{timeout:50000}).toBe(30);
   await page.screenshot({path:join(h.evidence,'assigned-qc.png'),fullPage:true});
   const save=editor.getByRole('button',{name:'提交',exact:true});
   await expect.poll(()=>save.isEnabled(),{timeout:50000}).toBe(true);
   for (const width of [1363,1024,390]) {
    await page.setViewportSize({width,height:width===390?844:850});
    await save.evaluate(b=>b.scrollIntoView({block:'end',behavior:'instant'}));
    const hit=()=>save.evaluate(button=>{
      const r=button.getBoundingClientRect(),toast=document.querySelector('.digital-notification-toast')!,t=toast.getBoundingClientRect();
      return {pulse:getComputedStyle(toast).visibility==='visible',click:button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),clear:t.bottom<=r.top||r.bottom<=t.top||t.right<=r.left||r.right<=t.left};
    });
    await expect.poll(hit,{timeout:3000}).toEqual({pulse:true,click:true,clear:true});
    await save.click({trial:true,timeout:2300});
    await page.screenshot({path:join(h.evidence,'reminder-'+width+'.png')});
   }
   const progressStart=businessNow().getTime();
   const posted=page.waitForResponse(r=>r.url().endsWith('/qc-progress')&&r.request().method()==='POST');
   await save.click();const res=await posted;expect(res.ok(),await res.text()).toBe(true);
   expect(res.request().postDataJSON()).not.toHaveProperty('collectedAt');
   const record=(await h.db.query('SELECT collected_at FROM digital_qc_progress_records WHERE record_id=$1',[(await res.json()).recordId])).rows[0];
   expect(record.collected_at.getTime()).toBeGreaterThanOrEqual(progressStart);
   expect((await reports.detail(f.root,id)).order.completedQuantity).toBe(6);
   await editor.getByText(/已报 6 \/ 40 · 15%/).waitFor();
   const originalProgress=async()=>await (await tab.context.request.get(h.base+'/api/digital-production/orders/'+original.id+'/qc-progress')).json();
   const afterProduction=(await originalProgress()).executions[0];
   expect((await flow.read(qc,original.id)).productionChecks![0]!.inspected).toBe(false);
   expect(afterProduction.records[0].observations[0].outboundOpinion).toBeUndefined();
   expect(await page.getByRole('region',{name:'站内提醒'}).isVisible()).toBe(true);
   await page.setViewportSize({width:1363,height:850});
   await editor.getByLabel('办理内容').selectOption('photos');
   await editor.getByLabel('关联原进度').selectOption({index:1});
   await upload.setInputFiles(files[30]!);await expect.poll(()=>editor.locator('.qc-progress-photos figure').count()).toBe(1);
   const done=page.waitForResponse(r=>r.url().endsWith('/qc-progress')&&r.request().method()==='POST');
   await save.click();expect((await done).ok()).toBe(true);
   expect((await reports.detail(f.root,id)).order.completedQuantity).toBe(6);
   await expect.poll(()=>editor.getByLabel('办理内容').inputValue()).toBe('progress');
   expect((await originalProgress()).executions[0].lineClocks).toEqual(afterProduction.lineClocks);
   const plant=editor;
   const opinion=editor.getByRole('button',{name:'是',exact:true});
   await opinion.click();await opinion.click();expect(await opinion.getAttribute('aria-pressed')).toBe('false');
   await page.setViewportSize({width:390,height:844});
   await page.screenshot({path:join(h.evidence,'assigned-mobile.png'),fullPage:true});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   expect(await plant.locator('input[name="at"]').count()).toBe(0);
   await plant.getByRole('button',{name:'合格',exact:true}).click();await editor.getByRole('button',{name:'否',exact:true}).click();
   let activeOrder:string|null=id;
   const changedOrder=async()=>{activeOrder=null;return true;};
   expect(await canLeaveProductionPanel(new Set([changedOrder]),()=>activeOrder===id)).toBe(false);
   await page.getByRole('button',{name:'刷新',exact:true}).first().click();
   await page.locator('[data-system-dialog-kind="confirm"]').getByRole('button',{name:'取消',exact:true}).click();
   await editor.getByText('历史记录',{exact:true}).click();
   await editor.getByText('暂无检查记录。').waitFor();
   await editor.getByText('历史记录',{exact:true}).click();
   expect(await plant.getByRole('button',{name:'合格',exact:true}).getAttribute('aria-pressed')).toBe('true');
   const submittedAt=businessNow().getTime();
   await page.screenshot({path:join(h.evidence,'assigned-inspection.png'),fullPage:true});
   const [outcome]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/production-qc')&&r.request().method()==='POST'),
    save.click()]);
   expect(outcome.status(),(await outcome.text()).slice(0,200)).toBeLessThan(300);
   expect(outcome.request().postDataJSON()).not.toHaveProperty('occurredAt');
   const check=(await flow.read(qc,original.id)).productionChecks![0]!;
   expect(check).toMatchObject({result:'合格',completedQuality:'现场登记'});
   expect(Date.parse(check.completedAt!)).toBeGreaterThanOrEqual(submittedAt);
   await editor.getByText('质检已保存。',{exact:true}).waitFor();
   expect((await originalProgress()).executions[0].lineClocks).toEqual(afterProduction.lineClocks);
   expect((await reports.detail(f.root,id)).order.completedQuantity).toBe(6);
   expect((await flow.read(qc,original.id)).productionInspectionHistory![0]!.checks[0]!.outboundOpinion).toBe(false);
   await editor.getByText('完工与发货',{exact:true}).click();
   await page.screenshot({path:join(h.evidence,'assigned-completion.png'),fullPage:true});
   for(const [name,confirm,status] of [['生产完成','确认生产完成','production_completed'],['登记发货','确认已发货','shipped']] as const){
    expect(await page.getByRole('region',{name:'站内提醒'}).isVisible()).toBe(true);
    const action=page.getByRole('button',{name,exact:true});
    await action.waitFor({state:'attached'});
    if(!await action.isVisible())await editor.getByText('完工与发货',{exact:true}).click();
    await action.click();
    await page.getByRole('button',{name:confirm,exact:true}).click();
    await expect.poll(async()=>(await reports.detail(f.root,id)).order.status).toBe(status);
   }
   const logistics=(await flow.read(f.people.merchandiser!,original.id)).returnLogistics![0]!;
   const receiver={...warehouse,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
   const pending=await new ReceivingService(f.db).pending(receiver,{page:1,search:current.lines[0]!.poNumber,status:'open'});
   expect(pending.items.find(row=>row.identity.orderId===original.id)).toMatchObject({factoryShippedOn:logistics.shippedOn,
    expectedFactoryReturnDate:beijingCalendarDate(new Date(logistics.arrivalRange!.fromInclusive)),balance:{remaining:40}});
   await page.unroute('**/digital-production/notifications/**');
   await editor.getByText('历史记录',{exact:true}).click();
   await page.getByText(/生产历史（1 条）/).waitFor();
   await page.setViewportSize({width:390,height:844});
   await page.goto(new URL('/ui/production-dashboard',page.url()).href);
   const row=page.locator('.board-row').filter({has:page.locator('a[href*="'+id+'"]')}).first();
   await row.waitFor();expect(await row.locator('.board11-po').first().innerText()).toContain('15%');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   await page.screenshot({path:join(h.evidence,'assigned-board.png'),fullPage:true});
  }catch(e){
   await page.screenshot({path:join(h.evidence,'qc-error.png'),fullPage:true});
   throw new Error(String(e)+' '+(await page.locator('body').innerText()).slice(-1600)+' '+JSON.stringify(h.requests.filter(r=>r.status>=400).slice(-3)));
  }finally{await tab.close();}
 });
 it('pairs factory visits by exact PO and retries only the unconfirmed part after a rejection or lost response',async()=>{
  const f=h.f,original=await f.bulkReady('无',undefined,2,f.sourcing,{quantity:100}),qc=f.people.qc!,flow=new FactoryFlowService(f.db);
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  for(const cut of (await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[original.caseId])).rows)
   await original.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:100,attachmentIds:[await f.image(cutter)]},randomUUID());
  const before=await flow.read(f.root,original.id),occurredAt=businessNow().toISOString();
  await flow.dispatch(f.people.warehouse!,original.id,{expectedRevision:before.revision,supplierId:f.supplierId,occurredAt,note:'TEST original workshop dispatch'},randomUUID());
  const current=await flow.read(f.root,original.id),task=current.tasks.find(row=>row.taskKind==='factory_production_qc')!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,task.taskId,qc.actorId,randomUUID());
  const reports=new ProductionReportingService(f.db),id=current.productionId!;
  await reports.report(f.root,id,{position:1,businessDate:beijingCalendarDate(new Date(occurredAt)),quantity:84},randomUUID());
  const tab=await h.open(qc.actorId,1363,{},'/ui/my-tasks?q='+encodeURIComponent(task.identity!.designStyleNo)),page=tab.page;
  const progress:string[]=[],quality:string[]=[],uploads:string[]=[];
  try{
   page.setDefaultTimeout(12500);
   const editor=page.locator('.qc-visit-editor'),button=(name:string)=>editor.getByRole('button',{name,exact:true});
   await page.locator('a.my-todo-row[href*="'+task.taskId+'"]').first().click();
   await editor.getByText(/已报 84 \/ 100/).waitFor();
   expect(new URL(page.url()).pathname).toBe('/ui/production-reporting/'+id);
   const photo=await routeIsolatedQualityPhotos(tab.context,f.storage);
   page.on('request',r=>{if(r.url().endsWith('/upload-intents'))uploads.push(r.url());});
   await page.route('**/factory-flow/production-qc',async route=>{
    quality.push(route.request().headers()['idempotency-key']!);
    if(quality.length===1){
     // Same order and factory, different PO. The scoped image must make
     // the real inspection write roll back without consuming the key.
     const other=route.request().postDataJSON();
     other.checks[0].lineId=current.lines[1]!.lineId;
     const rejected=await route.fetch({postData:other});
     expect(rejected.status(),await rejected.text()).toBe(409);
     expect(await rejected.text()).toContain('检查图片不属于本厂本次 PO');
     return route.fulfill({response:rejected});
    }
    await route.continue();
   });
   await page.route('**/qc-progress',async route=>{
    if(route.request().method()!=='POST')return route.continue();
    progress.push(route.request().headers()['idempotency-key']!);
    if(progress.length!==2)return route.continue();
    // Lose the second PO's acknowledgement after the actual transaction commits.
    const saved=await route.fetch();expect(saved.status(),await saved.text()).toBe(200);
    await route.abort('failed');
   });
   const capture=async(stage:string)=>{
    for(const width of [1363,390]){
     await page.setViewportSize({width,height:844});await page.evaluate(()=>window.scrollTo(0,0));
     expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
     if(stage!=='report'){
      const main=button(stage==='both'?'提交':'重新保存');
      await main.click({trial:true});
      expect(await main.evaluate(button=>{
       const nav=document.querySelector('.mobile-primary-navigation')?.getBoundingClientRect();
       return !nav?.height||button.getBoundingClientRect().bottom<=nav.top;
      })).toBe(true);
      expect(await button('是').evaluate(el=>el.getBoundingClientRect().top===el.nextElementSibling?.getBoundingClientRect().top)).toBe(true);
      // Capture the complete long page at original width, keeping the live
      // fixed footer and mobile navigation below the last content row.
      const height=await page.evaluate(()=>Math.max(innerHeight,document.documentElement.scrollHeight));
      await page.setViewportSize({width,height});
     }
     await page.screenshot({path:join(h.evidence,'visit-'+stage+'-'+width+'.png'),fullPage:true});
    }
    await page.setViewportSize({width:390,height:844});
   };
   await editor.getByLabel('本次新增成品量（选填）').fill('16');
   await button('需处理').click();await editor.getByLabel('问题说明').fill('右袖口跳线，已通知车间。');await button('否').click();
   await editor.getByLabel('本次现场照片',{exact:true}).setInputFiles([photo,{...photo,name:'TEST work.png',
    buffer:await sharp({create:{width:25,height:25,channels:3,background:'green'}}).png().toBuffer()}]);
   await expect.poll(()=>button('提交').isEnabled()).toBe(true);
   await editor.getByLabel('质检报告图片（选填）',{exact:true}).setInputFiles({...photo,name:'TEST detail.png'});
   await expect.poll(()=>button('提交').isEnabled()).toBe(true);
   await capture('both');await button('提交').click();
   await editor.getByText('进度已保存，质检未保存。',{exact:true}).waitFor();
   await editor.getByText(/累计 100 件/).waitFor();
   expect((await reports.detail(f.root,id)).order.completedQuantity).toBe(100);
   expect((await flow.read(qc,original.id)).productionInspectionHistory).toHaveLength(0);
   await capture('retry');await button('重新保存').click();
   await editor.getByText('进度已保存，质检已保存。',{exact:true}).waitFor();
   expect(progress).toHaveLength(1);expect(quality).toEqual([progress[0],progress[0]]);expect(uploads).toHaveLength(3);
   const history=(await flow.read(qc,original.id)).productionInspectionHistory!;
   expect(history).toHaveLength(1);
   expect(history[0]).toMatchObject({submissionId:progress[0],productionId:id,factoryDecisionId:null,
    checks:[{lineId:current.lines[0]!.lineId,outboundOpinion:false,result:'需处理',problem:'右袖口跳线，已通知车间。'}]});
   expect(history[0]!.checks[0]!.attachmentIds).toHaveLength(1);
   await editor.getByText('历史记录',{exact:true}).click();
   await editor.getByText('是否同意出厂？否',{exact:true}).waitFor();
   expect(await editor.getByRole('link',{name:/查看现场照片/}).count()).toBe(2);
   expect(await editor.getByRole('link',{name:/查看原质检图片/}).count()).toBe(1);
   await page.getByRole('navigation',{name:'选择 PO'}).getByRole('button').nth(1).click();
   await editor.getByText(/已报 0 \/ 100/).waitFor();
   await editor.getByLabel('本次新增成品量（选填）').fill('5');await button('合格').click();await button('是').click();
   await button('提交').click();
   await editor.getByText('进度结果待核对，质检已保存。',{exact:true}).waitFor();
   expect((await reports.detail(f.root,id)).order.completedQuantity).toBe(105);
   await button('重新保存').click();
   await editor.getByText('进度已保存，质检已保存。',{exact:true}).waitFor();
   expect(progress).toHaveLength(3);expect(progress[2]).toBe(progress[1]);expect(quality).toHaveLength(3);
   expect(quality[2]).toBe(progress[1]);expect(progress[1]).not.toBe(progress[0]);
   expect((await reports.detail(f.root,id)).order.completedQuantity).toBe(105);
   const saved=(await flow.read(qc,original.id)).productionInspectionHistory!;
   expect(saved).toHaveLength(2);
   expect(saved.find(record=>record.submissionId===progress[1])!.checks[0]!.outboundOpinion).toBe(true);
   const records=await h.db.query('SELECT observations,cardinality(attachment_ids) AS photos FROM digital_qc_progress_records WHERE observations @> $1::jsonb',
    [JSON.stringify([{submissionId:progress[0]}])]);
   expect(records.rows).toMatchObject([{observations:[{lineId:current.lines[0]!.lineId,additionalFinishedQuantity:16}],photos:2}]);
   await page.goto(h.base+'/ui/digital-production?workspace=quality&kind=factory&status=completed&search='+encodeURIComponent(current.lines[0]!.poNumber!));
   await page.getByRole('button',{name:'查看报告',exact:true}).click();
   const report=page.locator('.qc-visit-history');await report.getByText('是否同意出厂？否',{exact:true}).waitFor();
   expect(await report.innerText()).toContain('右袖口跳线，已通知车间。');
   expect(await report.getByRole('link').count()).toBe(3);expect(await report.getByRole('button').count()).toBe(0);
   for(const link of await report.getByRole('link').all()){
    const url=new URL((await link.getAttribute('href'))!,h.base);
    const image=await tab.context.request.get(url.href,{maxRedirects:0});
    expect(image.status()).toBe(302);expect(image.headers()['location']).toMatch(/^https:\/\/private\.example\.test\//);
    if(url.pathname.includes('/production-qc/')){
     const wrong=url.href.replace(current.lines[0]!.lineId,current.lines[1]!.lineId);
     expect((await tab.context.request.get(wrong,{maxRedirects:0})).status()).toBe(404);
    }
   }
   await capture('report');
   // Keep the original multi-PO forms on this plant, with their original
   // save actions. A joint observation alone does not create production.
   const white=current.lines[1]!.lineId;
   await page.goto(h.base+'/ui/production-reporting/'+id+'?qcLine='+white);
   const selector=page.getByRole('navigation',{name:'选择 PO'});
   await selector.getByRole('button',{name:'同厂多 PO 合报'}).click();
   const group=page.locator('.qc-production-progress');
   await page.getByRole('button',{name:'保存工厂检查',exact:true}).waitFor();
   const chosen=group.getByRole('checkbox',{name:'本次记录这项PO'});
   await chosen.nth(0).check();await chosen.nth(1).check();
   await group.getByLabel('本次说明',{exact:true}).fill('TEST 同一厂单两项 PO 一次记录');
   const joint=page.waitForResponse(r=>r.url().endsWith('/qc-progress')&&r.request().method()==='POST');
   await group.getByRole('button',{name:'保存本次进度与照片',exact:true}).click();
   expect((await joint).ok()).toBe(true);
   expect((await joint).request().postDataJSON().observations).toHaveLength(2);
   await group.getByText('本次记录已保存。',{exact:true}).waitFor();
   await expect.poll(()=>chosen.nth(0).isEnabled()).toBe(true);
   await selector.getByRole('button').nth(1).click();
   await editor.getByText(/已报 5 \/ 100/).waitFor();
   expect((await reports.detail(f.root,id)).order.completedQuantity).toBe(105);

   // Lose both responses on the original plant before a partial transfer.
   const lost=new Map<string,{key:string;body:string}>();
   for(const path of ['/qc-progress','/factory-flow/production-qc']){
    await page.route('**'+path,async route=>{
     if(route.request().method()!=='POST')return route.fallback();
     const response=await route.fetch();
     expect(response.ok(),await response.text()).toBe(true);
     lost.set(path,{key:route.request().headers()['idempotency-key']!,body:route.request().postData()!});
     await route.abort('failed');
    },{times:1});
   }
   await editor.getByLabel('现场状态').selectOption('working');
   await button('合格').click();
   await button('提交').click();
   await editor.getByText('进度结果待核对，质检结果待核对。',{exact:true}).waitFor();
   expect(lost.size).toBe(2);
   // Transfer only the unfinished 95 white garments to another plant. The
   // original QC's draft and saved photos must not leak to that plant.
   const root={...f.root,authorizationCapability:'sourcing:view',authorizationCapabilities:[...(f.root.authorizationCapabilities??[]),'sourcing:view','sourcing:factory_change:request','sourcing:factory_change:verify','sourcing:owner:approve']};
   const name='TEST新厂'+randomUUID().slice(0,6);
   const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-QC-'+randomUUID().slice(0,6).toUpperCase(),supplierType:'factory',supplierName:name,address:'TEST',contractEntityName:'TEST factory',partyBRepresentative:'TEST',payeeName:'TEST',bankAccount:'TEST0001',bankName:'TEST',changeReason:'TEST真实余量转厂范围'}));
   await f.sourcing.requestFactoryChange({...root,authorizationCapability:'sourcing:factory_change:request'},original.caseId,{supplierId:supplier.supplierId,unitPrice:'12',changeReason:'TEST原厂白色5件保留，余95件转厂'},randomUUID());
   let transfer=(await f.sourcing.getCurrentFactoryChange(root,original.caseId)).item!;
   if(transfer.status==='pending_management'){
    await f.sourcing.decideFactoryChange({...root,authorizationCapability:'sourcing:factory_change:verify'},original.caseId,transfer.factoryChangeRequestId,{decision:'approved',verificationReason:'TEST总监核实余量及新厂排期'},randomUUID());
    transfer=(await f.sourcing.getCurrentFactoryChange(root,original.caseId)).item!;
   }
   if(transfer.status==='pending_owner')await f.sourcing.decideFactoryChange({...root,authorizationCapability:'sourcing:owner:approve'},original.caseId,transfer.factoryChangeRequestId,{decision:'approved',verificationReason:'TEST老板批准真实余量和合同价格'},randomUUID());
   await page.getByRole('button',{name:'刷新',exact:true}).first().click();
   await page.locator('[data-system-dialog-kind="confirm"]').getByRole('button',{name:'确认',exact:true}).click();
   await editor.getByText(/已报 5 \/ 5/).waitFor();
   const sent=new Map<string,{key:string;body:string}>();
   page.on('request',r=>{
    if(r.method()==='POST')for(const path of lost.keys())if(r.url().endsWith(path)){
     sent.set(path,{key:r.headers()['idempotency-key']!,body:r.postData()!});
    }
   });
   await button('重新保存').click();
   await editor.getByText('进度已保存，质检已保存。',{exact:true}).waitFor();
   expect(sent).toEqual(lost);
   expect((await reports.detail(f.root,id)).order.completedQuantity).toBe(105);
   const savedId=lost.get('/qc-progress')!.key;
   expect((await flow.read(qc,original.id)).productionInspectionHistory!.filter(r=>r.submissionId===savedId)).toHaveLength(1);
   const once=await h.db.query('SELECT 1 FROM digital_qc_progress_records WHERE observations @> $1::jsonb',[JSON.stringify([{submissionId:savedId}])]);
   expect(once.rowCount).toBe(1);
   await page.reload();await editor.getByText(/已报 5 \/ 5/).waitFor();
   const origin=page.waitForResponse(r=>r.url().endsWith('/qc-progress/upload-intents'));
   await editor.getByLabel('本次现场照片',{exact:true}).setInputFiles({...photo,name:'TEST old plant.png'});
   const imageId=(await (await origin).json()).attachmentId;
   await expect.poll(()=>button('提交').isEnabled()).toBe(true);
   const reuse=await tab.context.request.post(h.base+'/api/digital-production/orders/'+original.id+'/factory-flow/production-qc',{
    headers:{'idempotency-key':randomUUID()},data:{expectedRevision:(await flow.read(qc,original.id)).revision,
     factoryDecisionId:null,note:'',checks:[{lineId:white,result:'合格',problem:'',attachmentIds:[imageId]}]},
   });
   expect(reuse.status(),await reuse.text()).toBe(409);
   expect(await reuse.text()).toContain('进度照不能作为质检照');
   await page.getByRole('button',{name:'切换工厂'}).click();
   await page.getByRole('searchbox',{name:'搜索负责的生产单'}).fill(name);
   const incoming=page.locator('.qc11-aside>a').filter({hasText:name});
   await incoming.waitFor();expect(await incoming.getAttribute('href')).toContain('factoryDecisionId=');
   await incoming.click();await page.locator('[data-system-dialog-kind="confirm"]').getByRole('button',{name:'确认',exact:true}).click();
   await editor.getByText(/已报 0 \/ 95/).waitFor();
   expect(new URL(page.url()).searchParams.get('factoryDecisionId')).toBeTruthy();
   expect(await selector.innerText()).toContain(current.lines[1]!.poNumber!);
   expect(await editor.locator('figure').count()).toBe(0);
   expect(await button('是').getAttribute('aria-pressed')).toBe('false');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   await page.screenshot({path:join(h.evidence,'visit-split-390.png'),fullPage:true});
  }catch(cause){
   await page.screenshot({path:join(h.evidence,'visit-error.png'),fullPage:true});
   throw new Error(String(cause)+' '+(await page.locator('body').innerText()).slice(-1350)+' '+JSON.stringify(h.requests.filter(r=>r.status>=400).slice(-3)));
  }finally{await tab.close();}
 },testExecutionConfig.correctnessTimeoutMs*2);
 it('uses the original assigned quality form for an exact plant and receipt, and refuses a superseded receipt quantity',async()=>{
  const f=h.f,original=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:500}),qc=f.people.qc!,warehouse=f.people.warehouse!,flow=new FactoryFlowService(f.db);
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[original.caseId])).rows[0].cutting_order_id;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await original.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:500,attachmentIds:[await f.image(cutter)]},randomUUID());
  const before=await flow.read(f.root,original.id),occurredAt=businessNow().toISOString(),day=beijingCalendarDate(new Date(occurredAt));
  await flow.dispatch(warehouse,original.id,{expectedRevision:before.revision,supplierId:f.supplierId,occurredAt,note:'TEST original factory dispatch'},randomUUID());
  const current=await flow.read(f.root,original.id),task=current.tasks.find(row=>row.taskKind==='factory_production_qc')!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,task.taskId,qc.actorId,randomUUID());
  const production=current.productionId!,line=current.lines[0]!,style=task.identity!.designStyleNo;
  const reports=new ProductionReportingService(f.db);
  await reports.report(f.root,production,{position:1,businessDate:day,quantity:500},randomUUID());
  await reports.execute(f.root,production,'complete',{businessDate:day,confirmed:true},randomUUID());
  await reports.execute(f.root,production,'ship',{businessDate:day,confirmed:true},randomUUID());
  const receiving=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db));
  const receiver={...warehouse,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
  const intake=await receiving.create(receiver,{cuttingOrderId:cut,productionOrderId:production,factoryDecisionId:null,documentQuantity:280,actualQuantity:280,attachmentIds:[await f.image(receiver)]},randomUUID());
  const originalBalance=async()=>pendingReceivingForAuthorizedOrders(f.db,[original.id]);
  const balance=await originalBalance();
  expect(balance).toMatchObject([{expectedQuantity:500,balance:{received:280,remaining:220}}]);
  const service=new DigitalProductionTaskService(f.db);
  const directoryQuery={kind:'garment' as const,status:'open' as const,page:1,search:style??''};
  const receiptWindow=(await garmentSlaEvidence(f.db,original.id)).windows.find(row=>row.receiptId===intake.value.receiptId);
  const directoryReads=vi.spyOn(pg.Client.prototype,'query');
  try{
   const data=await service.qualityDirectory(qc,'garment',directoryQuery);
   expect(data).toMatchObject({total:1,items:[{id:intake.value.receiptId,dueAt:receiptWindow?.deadline??null,quantity:280,inspected:false}]});
   expect(await service.qualityDirectory(qc,'garment',{...directoryQuery,page:9})).toEqual({page:9,total:1,items:[]});
   expect(await service.qualityDirectory(qc,'garment',{...directoryQuery,search:randomUUID()})).toEqual({page:1,total:0,items:[]});
   const statements=directoryReads.mock.calls.map(([query])=>typeof query==='string'?query:'');
   expect(statements.filter(sql=>sql.includes('qualified_quantity')&&sql.includes('quantity.version'))).toHaveLength(2);
   expect(statements.filter(sql=>sql.includes("e.event_kind='sla_standard_applied'")&&sql.includes('ANY($1::uuid[])'))).toHaveLength(receiptWindow?.snapshotId?2:0);
   expect(statements.some(sql=>sql.includes('verification_event_id')||sql.includes('digital_production_po_sizes'))).toBe(false);
  }finally{directoryReads.mockRestore();}
  const pagePath=`/ui/digital-production?workspace=quality&kind=factory&search=${encodeURIComponent(style)}`;
  const tab=await h.open(qc.actorId,1165,{},pagePath);
  try{
   const plant=tab.page.getByRole('region',{name:'驻厂 QC 报告清单',exact:true}),plantLink=plant.getByRole('button',{name:'查看报告',exact:true});
   await plantLink.click();
   await tab.page.getByText('暂无检查记录。',{exact:true}).waitFor();
   expect(await tab.page.getByRole('button',{name:'提交',exact:true}).count()).toBe(0);
   const oldHref=h.base+'/ui/digital-production?'+new URLSearchParams({factory:original.id,factoryAction:'productionQc',qualityProduction:production,qualityDecision:'original',line:line.lineId,returnTo:pagePath});
   await tab.page.goto(oldHref);
   const plantForm=tab.page.locator('.qc-visit-editor');await plantForm.waitFor();
   expect(new URL(tab.page.url()).pathname).toBe('/ui/production-reporting/'+production);
   expect(new URL(tab.page.url()).searchParams.get('factoryDecisionId')).toBe(null);
   expect(new URL(tab.page.url()).searchParams.get('qcLine')).toBe(line.lineId);
   expect(await plantForm.getByRole('button',{name:'合格',exact:true}).count()).toBe(1);
   expect(await tab.page.getByRole('heading',{name:'大货洗水',exact:true}).count()).toBe(0);
   const beforePlant=(await f.db.query('SELECT count(*)::int AS count FROM rework_orders')).rows[0].count;
   const uploadStarted=Promise.withResolvers<void>(),uploadProceed=Promise.withResolvers<void>();
   const plantPhoto=await routeIsolatedQualityPhotos(tab.context,f.storage,()=>{uploadStarted.resolve();return uploadProceed.promise;});
   const plantBack=tab.page.getByRole('link',{name:'返回来源',exact:true});
   try{
    await plantForm.getByLabel('质检报告图片（选填）',{exact:true}).setInputFiles(plantPhoto);
    await uploadStarted.promise;
    await plantBack.click();
    expect(new URL(tab.page.url()).pathname).toBe('/ui/production-reporting/'+production);
    expect(await tab.page.locator('[data-system-dialog-kind="confirm"]').count()).toBe(0);
   }finally{uploadProceed.resolve();}
   await expect.poll(()=>plantForm.getByRole('button',{name:'提交',exact:true}).isEnabled()).toBe(true);
   await plantBack.click();
   const leave=tab.page.locator('[data-system-dialog-kind="confirm"]');
   await leave.getByText('本次生产进度、质量检查或照片尚未保存，离开会丢弃输入。是否离开？',{exact:true}).waitFor();
   await leave.getByRole('button',{name:'取消',exact:true}).click();
   await plantForm.getByRole('img',{name:plantPhoto.name,exact:true}).waitFor();
   await plantBack.click();
   await leave.getByRole('button',{name:'确认',exact:true}).click();
   await plantLink.waitFor();
   await tab.page.goto(oldHref);
   await plantForm.waitFor();
   expect(await plantForm.getByRole('img',{name:plantPhoto.name,exact:true}).count()).toBe(0);
   await tab.context.unroute('https://private.example.test/');
   const inspected=await tab.context.request.post(`${h.base}/api/digital-production/orders/${original.id}/factory-flow/production-qc`,{
    headers:{'idempotency-key':randomUUID()},data:{expectedRevision:(await flow.read(qc,original.id)).revision,
     occurredAt:businessNow().toISOString(),factoryDecisionId:null,note:'',
     checks:[{lineId:line.lineId,result:'需处理',problem:'TEST actual issue, fault quantity not established'}]},
   });
   expect(inspected.status(),await inspected.text()).toBe(200);
   const inspectedPlant=await inspected.json(),savedHistory=inspectedPlant.productionInspectionHistory[0];
   expect(inspectedPlant.productionChecks).toEqual([expect.objectContaining({lineId:line.lineId,productionId:production,
    result:'需处理',problem:'TEST actual issue, fault quantity not established'})]);
   expect(savedHistory).toMatchObject({productionId:production,factoryDecisionId:null,checks:[{lineId:line.lineId}]});
   expect(savedHistory.checks[0]).not.toHaveProperty('attachmentIds');
   expect(savedHistory.checks[0]).not.toHaveProperty('outboundOpinion');
   await tab.page.reload();
   await plantForm.getByText('历史记录',{exact:true}).click();
   const historyEntry=tab.page.getByText('工厂检查历史',{exact:true});
   await historyEntry.click();
   const history=historyEntry.locator('..');
   await history.getByText('TEST actual issue, fault quantity not established',{exact:false}).waitFor();
   expect(await history.innerText()).toContain(savedHistory.operator);
   expect(await history.innerText()).toContain(new Date(savedHistory.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}));
   expect(await tab.page.getByRole('button',{name:/返工/}).count()).toBe(0);
   expect((await f.db.query('SELECT count(*)::int AS count FROM rework_orders')).rows[0].count).toBe(beforePlant);
   await plantBack.click();
   await plant.getByText('没有符合条件的检查记录。',{exact:true}).waitFor();
   await tab.page.goto(h.base+pagePath+'&status=completed');
   await plantLink.click();
   await tab.page.getByText('TEST actual issue, fault quantity not established',{exact:true}).waitFor();
   expect(new URL(tab.page.url()).searchParams.get('search')).toBe(style);
   await tab.page.goto(h.base+pagePath.replace('kind=factory','kind=garment'));
   const queue=tab.page.getByRole('region',{name:'成衣到仓检查清单',exact:true}),row=queue.getByRole('row').filter({hasText:'280 件'});
   await row.getByRole('link',{name:'去检查',exact:true}).click();
   const firstLink=tab.page.url();
   expect(new URL(firstLink).searchParams.get('qualityReceipt')).toBe(intake.value.receiptId);
   expect(new URL(firstLink).searchParams.get('qualityQuantityVersion')).toBe(intake.value.receiptId);
   const inspect=tab.page.getByRole('region',{name:'本批原质检',exact:true});
   await inspect.getByText('280 件',{exact:true}).waitFor();
   expect(await inspect.getByLabel('本批合格数量',{exact:true}).count()).toBe(0);
   expect(await inspect.getByLabel('检查时间',{exact:true}).count()).toBe(0);
   // Preserve coverage of legacy reports with a quantified problem. A new
   // report on the corrected receipt below must never infer such a quantity.
   const result=await tab.context.request.post(h.base+'/api/digital-production/orders/'+original.id+'/closure/quality',{
    headers:{'idempotency-key':randomUUID()},data:{receiptId:intake.value.receiptId,quantityVersion:intake.value.receiptId,
     qualifiedQuantity:260,timeMode:'now',problem:'TEST twenty garments require attention'},
   });
   expect(result.status(),await result.text()).toBe(200);
   const checkedGarment={orderId:original.id,receiptId:intake.value.receiptId,quantityVersion:intake.value.receiptId,eventId:(await result.json()).eventId as string};
   // The generic fixture actor only carries production-view capabilities.
   // Use the real session for the separate rework role/capability checks.
   const session=(await (await tab.context.request.get(h.base+'/api/auth/me')).json()).user;
   expect(session.id).toBe(qc.actorId);
   expect(session.businessRoles).toContain('quality_control');
   expect(session.capabilities).toContain('rework:initiate');
   const initiator={...qc,actorRoles:session.businessRoles,authorizationCapabilities:session.capabilities,authorizationCapability:'rework:initiate'};
   await expect(readGarmentReworkSource(f.db,{...initiator,authorizationCapabilities:[]},checkedGarment)).rejects.toMatchObject({statusCode:403});
   await expect(readGarmentReworkSource(f.db,initiator,checkedGarment)).resolves.toMatchObject({receivingBatchId:intake.value.receivingBatchId,
    lineId:line.lineId,sourceEventId:checkedGarment.eventId,quantity:20});
   await expect(readGarmentReworkSource(f.db,warehouse,checkedGarment)).rejects.toMatchObject({statusCode:403});
   await expect(readGarmentReworkSource(f.db,initiator,{...checkedGarment,eventId:randomUUID()})).rejects.toMatchObject({statusCode:409});
   await tab.page.reload();
   await inspect.getByText('不合格 · 原检查合格 260 件',{exact:true}).waitFor();
   const draftResponse=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/rework-orders/garment-quality/drafts'));
   await inspect.getByRole('button',{name:'发起返工',exact:true}).click();
   const entered=await draftResponse;
   expect(entered.status(),await entered.text()).toBe(201);
   expect(entered.request().postDataJSON()).toEqual(checkedGarment);
   const draftKey=entered.request().headers()['idempotency-key']!;
   const draft=await entered.json();
   expect(draft).toMatchObject({receivingBatchId:intake.value.receivingBatchId,reworkQuantity:20,status:'draft'});
   await tab.page.waitForURL(url=>url.pathname==='/ui/qc/new'&&url.searchParams.get('draftId')===draft.reworkOrderId);
   await tab.page.getByText('280 件',{exact:true}).waitFor();
   const retry=await tab.context.request.post(`${h.base}/api/rework-orders/garment-quality/drafts`,{
    headers:{'idempotency-key':randomUUID()},data:checkedGarment,
   });
   expect(retry.status(),await retry.text()).toBe(201);
   expect(await retry.json()).toMatchObject({reworkOrderId:draft.reworkOrderId});
   const duplicate=await tab.context.request.post(`${h.base}/api/rework-orders/drafts`,{
    headers:{'idempotency-key':randomUUID()},data:{receivingBatchId:intake.value.receivingBatchId},
   });
   expect(duplicate.status()).toBe(409);
   expect((await f.db.query('SELECT source_garment_qc_event_id,rework_quantity FROM rework_orders WHERE rework_order_id=$1',[draft.reworkOrderId])).rows).toEqual([
    expect.objectContaining({source_garment_qc_event_id:checkedGarment.eventId,rework_quantity:20})]);
   // The inspection found 20 problems, but this receipt has 280 good garments.
   const checkReport=(quantity:number)=>ensureWithinSourceReceivingActualQuantity(f.db,draft.reworkOrderId,[{label:'实际返工',quantity}]);
   await expect(checkReport(21)).resolves.toBeUndefined();
   await expect(checkReport(280)).resolves.toBeUndefined();
   await expect(checkReport(281)).rejects.toMatchObject({statusCode:400});
   expect(await originalBalance()).toEqual(balance);
   const second=await receiving.createRepeated(receiver,{receivingBatchId:intake.value.receivingBatchId,cuttingOrderId:cut,productionOrderId:production,factoryDecisionId:null,source:'other_factory',documentQuantity:2,actualQuantity:2},randomUUID());
   await expect(readGarmentReworkSource(f.db,initiator,{...checkedGarment,receiptId:second.value.receiptId,quantityVersion:second.value.receiptId})).rejects.toMatchObject({statusCode:409});
   await tab.page.goto(firstLink);
   const continueDraft=inspect.getByRole('link',{name:'继续办理',exact:true});
   expect(new URL((await continueDraft.getAttribute('href'))!,tab.page.url()).searchParams.get('draftId')).toBe(draft.reworkOrderId);
   expect(await inspect.getByText('2 件',{exact:true}).count()).toBe(0);
   await inspect.getByRole('link',{name:'返回清单',exact:true}).click();
   const remaining=queue.getByRole('link',{name:'去检查',exact:true});
   expect(new URL((await remaining.getAttribute('href'))!,tab.page.url()).searchParams.get('qualityReceipt')).toBe(second.value.receiptId);
   const version=Number((await f.db.query('SELECT version FROM receiving_batches WHERE receiving_batch_id=$1',[intake.value.receivingBatchId])).rows[0].version);
   await receiving.correctReceipt({...f.root,authorizationCapability:'receiving:correct',authorizationCapabilities:['receiving:correct']},intake.value.receiptId,{expectedVersion:version,documentQuantity:280,actualQuantity:270,defectiveQuantity:0});
   await expect(readGarmentReworkSource(f.db,initiator,checkedGarment)).rejects.toMatchObject({statusCode:409});
   const staleDraft=await tab.context.request.post(`${h.base}/api/rework-orders/garment-quality/drafts`,{
    headers:{'idempotency-key':randomUUID()},data:checkedGarment,
   });
   expect(staleDraft.status()).toBe(409);
   const replay=await tab.context.request.post(`${h.base}/api/rework-orders/garment-quality/drafts`,{
    headers:{'idempotency-key':draftKey},data:checkedGarment,
   });
   expect(replay.status(),await replay.text()).toBe(201);
   expect(replay.headers()['idempotency-replayed']).toBe('true');
   expect((await replay.json()).reworkOrderId).toBe(draft.reworkOrderId);
   for(const action of ['submit','submit-v2']){
    const refused=await tab.context.request.post(`${h.base}/api/rework-orders/${draft.reworkOrderId}/${action}`,{
     headers:{'idempotency-key':randomUUID()},data:{expectedVersion:draft.version},
    });
    expect(refused.status(),await refused.text()).toBe(409);
    expect(await refused.text()).toContain('原检查或本批实收数量版本已变化');
   }
   expect((await f.db.query('SELECT status FROM rework_orders WHERE rework_order_id=$1',[draft.reworkOrderId])).rows[0]?.status).toBe('draft');
   await tab.page.goto(firstLink);
   await tab.page.getByRole('alert').filter({hasText:'本批实收或数量版本已变化'}).waitFor();
   expect(await inspect.getByRole('button',{name:/^(不)?合格$/}).count()).toBe(0);
   await inspect.getByRole('link',{name:'返回清单',exact:true}).click();
   await remaining.first().waitFor();
   await expect.poll(()=>remaining.count()).toBe(2);
   const refreshed=new URL((await remaining.filter({hasText:'去检查'}).first().getAttribute('href'))!,tab.page.url());
   const entries=await remaining.evaluateAll(links=>links.map(link=>(link as HTMLAnchorElement).href));
   expect(refreshed.searchParams.get('orderId')).toBe(original.id);
   const exact=entries.map(entry=>new URL(entry).searchParams).find(params=>params.get('qualityReceipt')===intake.value.receiptId)!;
   expect(exact.get('qualityQuantityVersion')).not.toBe(intake.value.receiptId);
   const cancel=await tab.context.request.post(`${h.base}/api/rework-orders/${draft.reworkOrderId}/cancel`,{
    headers:{'idempotency-key':randomUUID()},data:{expectedVersion:draft.version,reason:'TEST superseded original receipt revision'},
   });
   expect(cancel.status(),await cancel.text()).toBe(200);
   const refreshedEntry=entries.find(entry=>new URL(entry).searchParams.get('qualityReceipt')===intake.value.receiptId)!;
   // My tasks must reach the very same corrected receipt and quantity
   // version as the quality directory, leaving the second delivery alone.
   const myTasks=h.base+'/ui/my-tasks?module=digital_production&q='+encodeURIComponent(style);
   await tab.page.goto(myTasks);
   const arrivals=tab.page.locator('a.my-todo-row[href*="qualityReceipt="]');
   await arrivals.first().waitFor();
   await expect.poll(()=>arrivals.count()).toBe(2);
   const correctedTask=arrivals.filter({hasText:'本批实收270件'}),secondTask=arrivals.filter({hasText:'本批实收2件'});
   expect(await correctedTask.innerText()).toContain(line.color+' · 本批实收270件 · 到仓 '+new Date(intake.value.receivedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}));
   expect(await secondTask.getAttribute('href')).toContain('qualityReceipt='+second.value.receiptId);
   await correctedTask.click();
   for(const key of ['workspace','kind','qualityReceipt','qualityQuantityVersion']){
    expect(new URL(tab.page.url()).searchParams.get(key)).toBe(new URL(refreshedEntry).searchParams.get(key));
   }
   await inspect.getByText('270 件',{exact:true}).waitFor();
   await inspect.getByText('历史检查（1）',{exact:true}).click();
   await inspect.getByText('不合格 · 原检查合格 260 件',{exact:true}).waitFor();
   const upload=inspect.getByLabel('上传质检报告',{exact:true});
   await upload.setInputFiles(await routeIsolatedQualityPhotos(tab.context,f.storage));
   await inspect.getByText(/· 已上传/).waitFor();
   expect(await inspect.getByText('拍照或选择图片 · 1/10',{exact:true}).count()).toBe(1);
   await inspect.getByRole('button',{name:'不合格',exact:true}).click();
   await tab.page.getByText('是否发起返工？',{exact:true}).waitFor();
   const reportRecorded=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/quality/garment/receipts/'+intake.value.receiptId));
   const recoveredDraft=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/rework-orders/garment-quality/drafts'));
   await tab.page.getByRole('button',{name:'是',exact:true}).click();
   const reportResponse=await reportRecorded;
   expect(reportResponse.status(),await reportResponse.text()).toBe(200);
   const reportAttachmentId=reportResponse.request().postDataJSON().attachmentIds[0] as string;
   const reportEventId=(await reportResponse.json()).eventId as string;
   expect(reportEventId).not.toBe(checkedGarment.eventId);
   expect(reportResponse.request().postDataJSON()).toEqual({result:'unqualified',expectedEventId:checkedGarment.eventId,
    quantityVersion:exact.get('qualityQuantityVersion'),attachmentIds:[reportAttachmentId]});
   const recovered=await recoveredDraft;
   expect(recovered.status(),await recovered.text()).toBe(201);
   const active=await recovered.json();
   expect(active).toMatchObject({reworkQuantity:null,attachmentIds:[]});
   await tab.page.waitForURL(url=>url.pathname==='/ui/qc/new'&&url.searchParams.get('draftId')===active.reworkOrderId);
   await tab.page.getByText('已带入本次质检报告',{exact:true}).waitFor();
   expect(await tab.page.getByAltText('原质检报告 1',{exact:true}).getAttribute('src')).toContain('/history/'+reportEventId+'/attachments/'+reportAttachmentId);
   await tab.page.getByRole('radio',{name:'否',exact:true}).check();
   const submitted=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/rework-orders/${active.reworkOrderId}/submit-v2`));
   await tab.page.getByRole('button',{name:'提交返工',exact:true}).click();
   await tab.page.getByRole('button',{name:'确认',exact:true}).click();
   const submittedResponse=await submitted;
   expect(submittedResponse.status(),await submittedResponse.text()).toBe(200);
   expect(await submittedResponse.json()).toMatchObject({reworkOrderId:active.reworkOrderId,status:'pending_process_configuration',reworkQuantity:null,attachmentIds:[]});
   expect((await f.db.query('SELECT entity_type,entity_id FROM attachments WHERE attachment_id=$1',[reportAttachmentId])).rows).toEqual([
    {entity_type:'digital_garment_receipt_qc',entity_id:reportEventId}]);
   expect((await f.db.query('SELECT source_garment_qc_event_id,rework_quantity FROM rework_orders WHERE rework_order_id=$1',[active.reworkOrderId])).rows).toEqual([
    {source_garment_qc_event_id:reportEventId,rework_quantity:null}]);
   await tab.page.goto(myTasks);
   await secondTask.waitFor();
   expect(await arrivals.count()).toBe(1);
   expect(await secondTask.getAttribute('href')).toContain('qualityReceipt='+second.value.receiptId);
  }finally{await tab.close();}
 });
 it('reads before/after cutting and keeps each process/QC window through Journey, selector rebuild and authenticated rendering',async()=>{
  const f=h.f,steps:CraftStepChoice[]=[],library=new SpecialCraftLibraryService(f.db);
  for(const [index,name]of ['TEST A exact laser','TEST A exact stones'].entries()){
   const specialCraft=await library.save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:{minutes:60,calendar:'continuous',reminder:{enabled:true,percent:70}},bulk:{minutes:240*(index+1),calendar:'continuous',reminder:{enabled:false,percent:80}}}},randomUUID());
   steps.push({craftKind:'special',sequence:index+1,specialCraft});
  }
  const ready=await f.bulkReady('特殊工艺',undefined,1,f.sourcing,{quantity:100,craftSteps:steps}),journeys=new DigitalJourneyQuery(f.db);
  await expect(journeys.read(f.root,ready.id)).resolves.toMatchObject({orderId:ready.id});
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0];
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:100,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db);let state=await flow.read(f.root,ready.id);const lineId=state.lines[0]!.lineId;let prior:string|undefined;
  const qcPhotos:{stepRef:string;returnFactId:string;attachmentId:string}[]=[];
  const unchanged=async()=> (await f.db.query(`SELECT
   (SELECT count(*) FROM digital_factory_facts)::int AS facts,(SELECT count(*) FROM digital_factory_qc)::int AS qc,
   (SELECT count(*) FROM digital_production_tasks)::int AS tasks,(SELECT count(*) FROM digital_timeline_adoptions)::int AS adoptions,
   (SELECT count(*) FROM digital_timeline_order_routes)::int AS routes`)).rows;
  const verify=async()=>{
   const before=await unchanged(),sla=await new SlaOrderService(f.db).read(f.root,ready.id);expect(sla.status).toBe('planned');if(sla.status!=='planned')throw Error('TEST expected original plan');
   const route=sla.factory&&'evaluationRoute'in sla.factory?sla.factory.evaluationRoute:undefined;expect(route).toBeDefined();
   const exact=route!.route.filter(row=>row.phase==='logistics'||row.phase==='qc');expect(exact).toHaveLength(4);
   for(const row of exact){const node=sla.evaluationPlan.nodes.find(node=>node.id===row.nodeId)!;expect(node.applicable).toBe('yes');expect(sla.facts[row.nodeId]).toBeDefined();}
   const detail=await journeys.read(f.root,ready.id),listed=(await journeys.list(f.root,JourneyFilterSchema.parse({scope:'production',search:detail.designStyleNo}),true)).items.find(item=>item.orderId===ready.id)!;
   const nativeTasks=(await f.db.query(`SELECT t.task_id,t.state,a.task_kind,t.route_instance_id,p.route_ref,p.step_id,p.phase FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) LEFT JOIN digital_timeline_task_positions p USING(task_id) WHERE a.production_order_id=$1`,[ready.id])).rows;
   await writeFile(join(h.evidence,'factory-native-detail.json'),JSON.stringify({nativeTasks,detail,listed,exact},null,2));
   expect(detail.stages.flatMap(stage=>stage.nodes).filter(node=>node.current&&['process_logistics','bulk_qc'].includes(node.key))).toHaveLength(4);
   for(const item of [detail,listed])for(const row of exact){
    const task=(await f.db.query('SELECT task_id FROM digital_timeline_task_positions WHERE route_ref=$1 AND step_id=$2 AND phase=$3',[ready.preparationId,row.stepId,row.phase])).rows[0];
    expect(task).toBeDefined();const node=item.stages.flatMap(stage=>stage.nodes).find(node=>node.instanceId===task.task_id)!;
    expect(node.timing?.id).toBe(row.nodeId);expect(node.timings).toBeUndefined();
    const native=state.batchWindows!.find(window=>window.stepRef===row.stepId&&window.kind===(row.phase==='qc'?'bulk_qc':'process_logistics'))!;
    expect(node.timing?.actualStart).toBe(native.enteredAt);expect(node.timing?.actualEnd).toBe(native.completedAt);
    expect(node.timing?.windows).toEqual([expect.objectContaining({startedAt:native.enteredAt,deadline:native.dueAt,warningAt:native.warningAt,completedAt:native.completedAt,complete:native.complete,evidence:native.evidence})]);
    // The shared batch evaluator exposes the earliest OPEN D as its aggregate
    // target. Completed batches retain their own D in windows, never lose it or
    // replace it with the continuous legacy forecast or a formal P.
    expect(node.timing?.target.at).toBe(native.complete?null:native.dueAt);
    expect(node.timing?.label).toContain(state.craftSteps!.find(step=>step.stepId===row.stepId)!.specialCraft!.definition.name);
   }
   const client=await f.db.connect();try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');const model=await journeys.buildFactsWithClient(client,{kind:'order',id:ready.id},businessNow().toISOString());expect(model.sla.factoryInstances?.map(instance=>instance.nodeId)).toEqual(exact.map(row=>row.nodeId));await client.query('ROLLBACK');}finally{client.release();}
   expect(await unchanged()).toEqual(before);return {detail,exact};
  };
  await verify();
  for(const step of state.craftSteps!){
   await flow.logistics(f.root,ready.id,{expectedRevision:state.revision,stepRef:step.stepId,kind:'工艺发出',occurredAt:businessNow().toISOString(),supplier:'TEST frozen route',note:'TEST',lines:[{lineId,quantity:100}],...(prior?{fromReturnId:prior}:{})},randomUUID());
   state=await flow.read(f.root,ready.id);await verify();const send=state.facts.filter(fact=>fact.kind==='工艺发出'&&fact.payload.stepRef===step.stepId).at(-1)!;
   await flow.logistics(f.root,ready.id,{expectedRevision:state.revision,stepRef:step.stepId,kind:'工艺回仓',occurredAt:businessNow().toISOString(),supplier:'TEST',note:'TEST',sendFactId:send.factId,lines:[{lineId,quantity:100}]},randomUUID());
   state=await flow.read(f.root,ready.id);prior=state.facts.filter(fact=>fact.kind==='工艺回仓'&&fact.payload.stepRef===step.stepId).at(-1)!.factId;
   if(step.sequence===1){
    const attachmentId=await f.image(f.root);qcPhotos.push({stepRef:step.stepId,returnFactId:prior,attachmentId});
    await flow.qc(f.root,ready.id,{expectedRevision:state.revision,stepRef:step.stepId,returnFactId:prior,note:'TEST real original QC',checks:[{lineId,result:'合格',problem:'',treatment:'',attachmentIds:[attachmentId]}]},randomUUID());
   }else{
    const task=state.tasks.find(row=>row.taskKind==='bulk_qc'&&row.stepRef===step.stepId)!;
    const qc=f.people.qc!;
    const qualityTasks=new DigitalProductionTaskService(f.db);
    await qualityTasks.reassign(f.root,task.taskId,qc.actorId,randomUUID());
    const fullDetail=vi.spyOn(FactoryFlowService.prototype,'read');
    try{
     const options={kind:'craft' as const,status:'open' as const,page:1,search:''};
     const normal=await qualityTasks.qualityDirectory(qc,'craft',options);
     expect(normal.items).toEqual(expect.arrayContaining([expect.objectContaining({source:{kind:'craft',lineId,taskId:task.taskId,returnFactId:prior,stepRef:step.stepId}})]));
     expect(await qualityTasks.qualityDirectory(qc,'craft',{...options,search:'no matching '+randomUUID()})).toEqual({page:1,total:0,items:[]});
     expect(await qualityTasks.qualityDirectory(qc,'craft',{...options,page:100})).toEqual({page:100,total:normal.total,items:[]});
     expect(fullDetail).not.toHaveBeenCalled();
    }finally{fullDetail.mockRestore();}
    const legacy=await h.open(qc.actorId,1165,{},`/ui/digital-production?workspace=quality&kind=craft`);
    try{
     await legacy.page.locator(`a[href*="qualityReturn=${prior}"]`).filter({hasText:'办理本批检查'}).click();
     const panel=legacy.page.getByRole('region',{name:'本批原工艺检查',exact:true});
     await panel.getByRole('group',{name:'本批检查与放行',exact:true}).waitFor();
     expect(await panel.getByRole('textbox',{name:'本次实际检查片数',exact:true}).count()).toBe(0);
     await panel.getByRole('combobox',{name:/^检查结论/}).selectOption('合格');
     const picker=panel.getByLabel('检查照片（可选）',{exact:true});
     await legacy.page.screenshot({path:join(h.evidence,'craft-choose.png'),fullPage:true});
     expect.soft(await picker.evaluate(el=>el.getBoundingClientRect().width)).toBeLessThan(2);
     expect.soft(await panel.getByText('选择照片',{exact:true}).count()).toBe(1);
     const image=await routeIsolatedQualityPhotos(legacy.context,f.storage);
     const preview=panel.getByRole('img',{name:'待提交的检查照片',exact:true});
     await picker.setInputFiles(image);
     await preview.waitFor();
     await panel.getByRole('button',{name:'移除本次图片 1',exact:true}).click();
     await preview.waitFor({state:'detached'});
     const choose=panel.getByRole('button',{name:'选择照片',exact:true});
     const [dialog]=await Promise.all([legacy.page.waitForEvent('filechooser'),choose.click()]);
     await dialog.setFiles(image);
     await preview.waitFor();
     const response=legacy.page.waitForResponse(result=>result.request().method()==='POST'&&new URL(result.url()).pathname.endsWith(`/orders/${ready.id}/factory-flow/qc`));
     await panel.getByRole('button',{name:'保存本批检查',exact:true}).click();
     const saved=await response;expect(saved.status(),await saved.text()).toBe(200);
     const body=saved.request().postDataJSON();
     expect(body).toMatchObject({stepRef:step.stepId,returnFactId:prior,checks:[{lineId,result:'合格'}]});
     expect(body.checks[0]).not.toHaveProperty('quantityScope');
     qcPhotos.push({stepRef:step.stepId,returnFactId:prior,attachmentId:body.checks[0].attachmentIds[0]});
     await legacy.page.goto(h.base+'/ui/digital-production?workspace=quality&kind=craft&status=completed');
     const original=legacy.page.locator('.quality-row').filter({has:legacy.page.locator('a[href*="qualityReturn='+prior+'"]')});
     await original.getByText('本批检查合格',{exact:true}).waitFor();
     for(const width of [1363,390]){
      await legacy.page.setViewportSize({width,height:930});
      await legacy.page.screenshot({path:join(h.evidence,'craft-checked-'+width+'.png'),fullPage:true});
      const count=await original.locator('.quality-count').innerText();
      expect.soft(count).toContain('100 片');
      expect.soft(count).not.toMatch(/待核|合格/);
     }
    }finally{await legacy.close();}
   }
   state=await flow.read(f.root,ready.id);await verify();
  }
  const {detail}=await verify(),tab=await h.open(f.root.actorId,1165,{},'/ui/digital-cockpit?selected='+ready.id);
  try{
   const [first,second]=qcPhotos,check=state.checks.find(row=>row.returnFactId===first!.returnFactId)!;
   const original=`${h.base}/api/digital-production/orders/${ready.id}/factory-flow/original-attachments/`;
   const selected=new URLSearchParams({lineId,checkId:check.checkId,returnFactId:first!.returnFactId,stepRef:first!.stepRef});
   const exact=await tab.context.request.get(original+first!.attachmentId+'?'+selected,{maxRedirects:0});
   expect(exact.status()).toBe(302);expect(exact.headers()['cache-control']?.split(',').map(value=>value.trim())).toContain('no-store');
   expect((await tab.context.request.get(original+second!.attachmentId+'?'+selected,{maxRedirects:0})).status()).toBe(404);
   selected.set('stepRef',second!.stepRef);
   expect((await tab.context.request.get(original+first!.attachmentId+'?'+selected,{maxRedirects:0})).status()).toBe(404);
   await tab.page.getByRole('button',{name:'本单全部节点',exact:true}).click();
   for(const node of detail.stages.flatMap(stage=>stage.nodes).filter(node=>node.current&&['process_logistics','bulk_qc'].includes(node.key))){
    const row=tab.page.locator('.cockpit-node-summary').locator(`[id="journey-node-${node.instanceId}"]`);await row.waitFor();expect(await row.innerText()).toContain(node.label);
   }
   for(const step of state.craftSteps!)expect(await tab.page.locator('.cockpit-node-summary').innerText()).toContain(step.specialCraft!.definition.name);
   await tab.page.screenshot({path:join(h.evidence,'factory-supervision.png'),fullPage:true});
   expect(h.errors).toEqual([]);expect(detail.orderId).toBe(ready.id);
  }catch(error){await writeFile(join(h.evidence,'factory-supervision.html'),await tab.page.content());throw error;}finally{await tab.context.close();}
 });
 it('posts two exact warehouse craft stages in the original ledger and refuses quantities occupied for rework',async()=>{
  const f=h.f,warehouse=f.people.warehouse!,manager=f.people['production-management']!,maker=f.people['pattern-room-worker']!,library=new SpecialCraftLibraryService(f.db);
  const craftSteps:CraftStepChoice[]=[];
  for(const [index,name] of ['TEST warehouse laser','TEST warehouse stones'].entries()){
   const standard={minutes:120,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
   const specialCraft=await library.save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:standard,bulk:standard}},randomUUID());
   craftSteps.push({craftKind:'special',sequence:index+1,specialCraft});
  }
  const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:`TEST-WH-${randomUUID().slice(0,8).toUpperCase()}`,supplierType:'embroidery_washing',supplierName:'TEST second craft factory',address:'TEST',contractEntityName:'TEST',partyBRepresentative:'TEST',payeeName:'TEST',bankAccount:'TEST0002',bankName:'TEST',changeReason:'TEST warehouse native scoped factory'}));
  const cutQuantity=440,firstReturn=400,sameFactoryReturn=40,oldOccupied=20,secondSend=380,firstSecondReturn=80,problemReturn=300,
   problemPieces=20,outsidePieces=10,returnPortion=5,inspectedPieces=290,passedPieces=270,heldPieces=30;
  const factories=[await createCraftSupplier(f),supplier.supplierId];
  const craftOffers=Object.fromEntries(craftSteps.map((step,index)=>['craft:'+craftStepIdentity(step),
   {supplierId:factories[index]!,quantity:String(cutQuantity),unitPrice:'2'}]));
  const ready=await f.bulkReady('特殊工艺',undefined,1,f.sourcing,{quantity:cutQuantity,craftSteps,craftOffers});
  const resource={kind:'order' as const,id:ready.id},quoteService=new DigitalQuotationService(f.db,true);
  // Publication already assembled the two exact bulk rows. Inventing new IDs here
  // would address rows that do not survive quotation synchronization on submit.
  const quote=(await f.db.query<{assembly:QuotationAssembly}>('SELECT assembly FROM digital_quotation_documents WHERE production_order_id=$1',[ready.id])).rows[0]!;
  const rowIds=craftSteps.map(step=>{
   const matching=Object.entries(quote.assembly.rows).filter(([,ref])=>ref.kind==='craft'&&ref.stage==='bulk'&&
    ref.sourceRef==='craft:bulk:'+craftStepIdentity(step)&&ref.craftRef?.libraryVersion===step.specialCraft!.version);
   expect(matching).toHaveLength(1);
   return matching[0]![0];
  });
  for(const [index,rowId] of rowIds.entries()){
   const detail=await quoteService.readSecondaryCraft(maker,resource,rowId);
   expect(detail).toMatchObject({state:'approved',canEdit:false,supplier:{supplierId:factories[index]}});
   await expect(quoteService.writeSecondaryCraft(maker,resource,rowId,'submit',{mode:'outsourced',supplierId:factories[index]!,expectedVersion:detail.version,
    applicableQuantity:String(cutQuantity),unit:'件',unitPrice:'3',attachmentIds:[],note:'TEST postapproval'},randomUUID())).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
  }
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0];
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:cutQuantity,attachmentIds:[await f.image(cutter)]},randomUUID());
  let occupiedOrigin:string|null=null,known=true;
  const flow=new FactoryFlowService(f.db,async(client,scope)=>{
   if(!known)return null;
   if(scope.sourceFactId===occupiedOrigin&&occupiedOrigin){
    const fact=(await client.query('SELECT payload FROM digital_factory_facts WHERE fact_id=$1 AND preparation_id=$2',[occupiedOrigin,scope.preparationId])).rows[0];
    return fact?{...scope,lines:[{lineId:fact.payload.lines[0].lineId,quantity:oldOccupied}]}:null;
   }
   return {...scope,lines:[]};
  });
  const initial=await flow.read(f.root,ready.id),lineId=initial.lines[0]!.lineId,[first,second]=initial.craftSteps!;
  expect([first!.sequence,second!.sequence]).toEqual([1,2]);
  for(const [i,step] of initial.craftSteps!.entries())await expect(readWarehouseCraftFactoryBasis(f.db,ready.id,step,false)).resolves.toMatchObject({supplierId:factories[i],approvalRevision:1});
  const summary=await new BulkPreparationService(f.db).read(warehouse,ready.id,undefined,true);
  expect(summary.shipping?.factories).toContainEqual({kind:'TEST warehouse laser',name:expect.stringMatching(/^TEST craft /)});
  expect(summary.shipping?.factories).toContainEqual({kind:'TEST warehouse stones',name:'TEST second craft factory'});
  expect((await new BulkPreparationService(f.db).read(ready.primary,ready.id,undefined,true)).shipping).toBeUndefined();
  const command=async(stepRef:string,factoryId:string,kind:'send'|'return',sourceFactId:string|null,quantity:number)=>{
   const state=await flow.read(f.root,ready.id);
   const raw=(await f.db.query("SELECT p.task_id FROM digital_timeline_task_positions p JOIN digital_production_task_access a USING(task_id) WHERE p.route_ref=$1 AND p.step_id=$2 AND a.task_kind='process_logistics'",[ready.preparationId,stepRef])).rows[0];
   return {expectedRevision:state.revision,preparationId:ready.preparationId,taskId:raw.task_id as string,stepRef,factoryId,kind,sourceFactId,lines:[{lineId,quantity}],occurredAt:businessNow().toISOString(),note:'TEST original physical handover'};
  };
  const firstSend=await command(first!.stepId,factories[0]!,'send',null,cutQuantity),key=randomUUID();
  await expect(new FactoryFlowService(f.db).warehouseCraftMotion(warehouse,ready.id,firstSend,key)).rejects.toMatchObject({statusCode:409});
  await expect(flow.warehouseCraftMotion(warehouse,ready.id,{...firstSend,factoryId:factories[1]!},key)).rejects.toMatchObject({statusCode:409});
  await expect(flow.warehouseCraftMotion(manager,ready.id,firstSend,key)).rejects.toMatchObject({statusCode:403});
  known=false;await expect(flow.warehouseCraftMotion(warehouse,ready.id,firstSend,key)).rejects.toMatchObject({statusCode:409});known=true;
  const live=new FactoryFlowService(f.db,readQualityWarehouseCraftOccupation),warehouseStyle=(await f.db.query('SELECT design_style_no FROM digital_production_orders WHERE production_order_id=$1',[ready.id])).rows[0].design_style_no as string;
  await expect(live.warehouseCraftWork(manager,ready.id)).rejects.toMatchObject({statusCode:403});
  const entry=await h.open(warehouse.actorId,1165,{},`/ui/digital-production?workspace=warehouse&tab=craft&search=${encodeURIComponent(warehouseStyle)}`);
  let s1:Awaited<ReturnType<FactoryFlowService['warehouseCraftMotion']>>,wire:typeof firstSend,wireKey:string;
  try{
   await entry.page.getByRole('region',{name:'原仓库工艺收发',exact:true}).getByRole('link',{name:'进入原任务',exact:true}).click();
   await entry.page.getByRole('heading',{name:'仓库实际工艺收发',exact:true}).waitFor();
   const options=entry.page.getByRole('combobox',{name:'实际办理工艺与批次',exact:true});await options.click();
   await entry.page.getByRole('option').filter({hasText:'TEST warehouse laser'}).click();
   await entry.page.getByRole('group',{name:'登记本批实际发出',exact:true}).getByRole('textbox',{name:new RegExp(`可办 ${cutQuantity} 片`)}).fill(String(cutQuantity));
   expect(await entry.page.getByLabel('实际发生时间（北京时间）',{exact:true}).count()).toBe(0);
   const submittedAt=businessNow().getTime();
   await entry.page.getByRole('textbox',{name:'本次实际说明',exact:true}).fill('TEST 原仓库首批发出');
   const posted=entry.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/orders/${ready.id}/factory-flow/logistics`));
   await entry.page.getByRole('button',{name:'保存本批原收发',exact:true}).click();const response=await posted;
   expect(response.status(),await response.text()).toBe(200);
   const sent=response.request().postDataJSON();
   expect(sent).not.toHaveProperty('occurredAt');
   expect(sent).toMatchObject({kind:'工艺发出',stepRef:first!.stepId,warehouse:{taskId:firstSend.taskId,factoryId:factories[0]},lines:[{lineId,quantity:cutQuantity}]});
   s1=await response.json();wire={...firstSend,note:sent.note,occurredAt:sent.occurredAt,expectedRevision:sent.expectedRevision};
   expect(Date.parse(s1.facts.find(row=>row.kind==='工艺发出')!.occurredAt!)).toBeGreaterThanOrEqual(submittedAt);
   wireKey=response.request().headers()['idempotency-key']!;
   await entry.page.getByText('已保存原仓库收发记录。',{exact:true}).waitFor();
   await entry.page.getByRole('button',{name:'返回来源',exact:true}).click();
   await entry.page.getByRole('region',{name:'原仓库工艺收发',exact:true}).waitFor();
   expect(new URL(entry.page.url()).searchParams.get('search')).toBe(warehouseStyle);
  }finally{await entry.close();}
  const out1=s1.facts.find(row=>row.kind==='工艺发出')!;
  expect(out1.payload).toMatchObject({stepRef:first!.stepId,lines:[{lineId,quantity:cutQuantity}],warehouseMotion:{factoryId:factories[0],approvalRevision:1}});
  expect(await live.warehouseCraftMotion(warehouse,ready.id,wire,wireKey)).toEqual(s1);
  const receive=async(stepRef:string,factoryId:string,sendId:string,quantity:number)=>{
   const response=await flow.warehouseCraftMotion(warehouse,ready.id,await command(stepRef,factoryId,'return',sendId,quantity),randomUUID());
   return response.facts.filter(row=>row.kind==='工艺回仓').at(-1)!;
  };
  const in1=await receive(first!.stepId,factories[0]!,out1.factId,firstReturn);
  const in2=await receive(first!.stepId,factories[0]!,out1.factId,sameFactoryReturn);
  expect([in1,in2].map(row=>row.payload)).toEqual([firstReturn,sameFactoryReturn].map(quantity=>expect.objectContaining({sendFactId:out1.factId,lines:[{lineId,quantity}]})));
  for(const fact of [in1,in2])await flow.qc(f.root,ready.id,{expectedRevision:(await flow.read(f.root,ready.id)).revision,stepRef:first!.stepId,returnFactId:fact.factId,note:'TEST actual QC release',checks:[{lineId,result:'合格',problem:'',treatment:'',attachmentIds:[]}]},randomUUID());
  occupiedOrigin=in1.factId;
  const count=async()=>Number((await f.db.query('SELECT count(*) FROM digital_factory_facts WHERE preparation_id=$1',[ready.preparationId])).rows[0].count);
  const before=await count();
  await expect(flow.warehouseCraftMotion(warehouse,ready.id,await command(second!.stepId,factories[1]!,'send',in1.factId,secondSend+1),randomUUID())).rejects.toMatchObject({statusCode:409});
  expect(await count()).toBe(before);
  const s2=await flow.warehouseCraftMotion(warehouse,ready.id,await command(second!.stepId,factories[1]!,'send',in1.factId,secondSend),randomUUID());
  const out2=s2.facts.filter(row=>row.kind==='工艺发出').at(-1)!;
  expect(out2.payload).toMatchObject({stepRef:second!.stepId,fromReturnId:in1.factId,lines:[{lineId,quantity:secondSend}],warehouseMotion:{factoryId:factories[1]}});
  const in3=await receive(second!.stepId,factories[1]!,out2.factId,firstSecondReturn),in4=await receive(second!.stepId,factories[1]!,out2.factId,problemReturn);
  expect([in3,in4].map(row=>row.payload)).toEqual([firstSecondReturn,problemReturn].map(quantity=>expect.objectContaining({sendFactId:out2.factId,lines:[{lineId,quantity}]})));
  expect((await flow.read(f.root,ready.id)).inTransit).toBe(false);
  expect(await count()).toBe(before+3);
  const firstInspected=firstSecondReturn-oldOccupied;
  const qc=f.people.qc!,qcTask=(await f.db.query(`SELECT p.task_id FROM digital_timeline_task_positions p
   JOIN digital_production_task_access a USING(task_id) WHERE p.route_ref=$1 AND p.step_id=$2 AND a.task_kind='bulk_qc'`,[ready.preparationId,second!.stepId])).rows[0];
  const taskService=new DigitalProductionTaskService(f.db);
  await taskService.reassign(f.root,qcTask.task_id,qc.actorId,randomUUID());
  const qualityStyle=(await f.db.query('SELECT design_style_no FROM digital_production_orders WHERE production_order_id=$1',[ready.id])).rows[0].design_style_no as string;
  const qualityQuery={kind:'craft' as const,status:'open' as const,page:1,search:qualityStyle};
  const verifyOriginalDispatchLimit=async(returnFactId:string,maximum:number)=>{
   const warehousePage=await h.open(warehouse.actorId,1165,{},`/ui/digital-production?factory=${ready.id}&factoryAction=dispatch`);
   try{
    const pendingBatch=warehousePage.page.locator('#factory-dispatch select').filter({has:warehousePage.page.locator(`option[value="${returnFactId}"]`)});
    await pendingBatch.waitFor().catch(async error=>{throw new Error(await warehousePage.page.locator('main').innerText({timeout:1000}),{cause:error});});
    await pendingBatch.selectOption(returnFactId);
    const entry=warehousePage.page.getByRole('group',{name:'仓库实际发厂',exact:true});
    const input=entry.locator(`input[name="quantity:${lineId}"]`);
    expect(await input.getAttribute('max')).toBe(String(maximum));
    await entry.getByText(new RegExp(`可办 ${maximum}$`)).waitFor();
    await input.fill(String(maximum+1));
    expect(await input.evaluate((field:HTMLInputElement)=>field.validity.rangeOverflow)).toBe(true);
    await input.fill(String(maximum));
    expect(await input.evaluate((field:HTMLInputElement)=>field.validity.valid)).toBe(true);
   }finally{await warehousePage.close();}
  };
  const continuation=await h.open(qc.actorId,1165,{},'/ui/digital-production?workspace=quality&kind=craft');
  let dispatch:{expectedRevision:number;returnFactId:string;supplierId:string;occurredAt:string;note:string};
  occupiedOrigin=in3.factId;
  try{
   await continuation.page.locator('a[href*="qualityReturn='+in3.factId+'"]').filter({hasText:'办理本批检查'}).click();
   const panel=continuation.page.getByRole('region',{name:'本批原工艺检查',exact:true});
   const runCheck=async(quantity:number)=>{
    await panel.getByRole('textbox',{name:'本次实际检查片数',exact:true}).fill(String(quantity));
    await panel.getByRole('textbox',{name:'本次实际合格片数',exact:true}).fill(String(quantity));
    const response=continuation.page.waitForResponse(result=>result.request().method()==='POST'&&new URL(result.url()).pathname.endsWith('/orders/'+ready.id+'/factory-flow/qc'));
    await panel.getByRole('button',{name:'保存本批检查',exact:true}).click();
    const saved=await response;expect(saved.status(),await saved.text()).toBe(200);return saved;
   };
   const uploadStarted=Promise.withResolvers<void>(),uploadProceed=Promise.withResolvers<void>();
   const photo=await routeIsolatedQualityPhotos(continuation.context,f.storage,()=>{uploadStarted.resolve();return uploadProceed.promise;});
   try{
    await panel.getByLabel('上传质检报告图片',{exact:true}).setInputFiles(photo);
    await uploadStarted.promise;
    await continuation.page.locator('nav[aria-label="主导航"] a[href="/ui/my-tasks"]').click();
    expect(new URL(continuation.page.url()).searchParams.get('qualityReturn')).toBe(in3.factId);
    expect(await continuation.page.locator('[data-system-dialog-kind="confirm"]').count()).toBe(0);
   }finally{uploadProceed.resolve();}
   await panel.getByRole('img',{name:'待提交质检报告 1',exact:true}).waitFor();
   const firstResponse=await runCheck(firstInspected),firstPayload=firstResponse.request().postDataJSON();
   expect(firstPayload.checks[0].attachmentIds).toHaveLength(1);
   const firstInspection=await firstResponse.json(),firstCheck=firstInspection.checks.find((check:{returnFactId:string})=>check.returnFactId===in3.factId)!;
   const firstPhoto=firstPayload.checks[0].attachmentIds[0] as string;
   await panel.getByRole('img',{name:'待提交质检报告 1',exact:true}).waitFor({state:'hidden'});
   await panel.getByRole('link',{name:'查看原检查图片 1',exact:true}).waitFor();
   dispatch={expectedRevision:firstInspection.revision,returnFactId:in3.factId,supplierId:f.supplierId,occurredAt:businessNow().toISOString(),note:'TEST final accepted physical dispatch'};
   await verifyOriginalDispatchLimit(in3.factId,firstInspected);
   await expect(flow.dispatch(warehouse,ready.id,{...dispatch,lines:[{lineId,quantity:firstInspected+1}]},randomUUID())).rejects.toMatchObject({statusCode:409});
   expect(await count()).toBe(before+3);
   const result=await flow.dispatch(warehouse,ready.id,{...dispatch,lines:[{lineId,quantity:firstInspected}]},randomUUID());
   expect(result.facts.filter(row=>row.kind==='仓库实际发厂')).toEqual([expect.objectContaining({payload:expect.objectContaining({returnFactId:in3.factId,lines:[{lineId,quantity:firstInspected}]})})]);
   const partialDirectory=await taskService.qualityDirectory(qc,'craft',qualityQuery),pendingRow=partialDirectory.items.find(item=>item.source.kind==='craft'&&item.source.returnFactId===in3.factId)!;
   expect(pendingRow).toMatchObject({inspected:false,qualifiedQuantity:firstInspected,source:{returnFactId:in3.factId,taskId:qcTask.task_id}});
   const partialState=await live.read(qc,ready.id),continued={expectedRevision:partialState.revision,stepRef:second!.stepId,returnFactId:in3.factId,note:'TEST inspect only remaining pieces',checks:[{lineId,result:'合格' as const,problem:'',treatment:'',attachmentIds:[],
    quantityScope:{inspectedQuantity:oldOccupied+1,qualifiedQuantity:oldOccupied+1,problemQuantity:0,unit:'片' as const}}]};
   expect(partialState.batches?.find(row=>row.factId===in3.factId)?.rows[0]).toMatchObject({sent:firstInspected,uninspectedQuantity:oldOccupied,releasedAvailable:0});
   await expect(live.qc(qc,ready.id,continued,randomUUID())).rejects.toMatchObject({statusCode:409,message:expect.stringContaining('未检查')});
   await expect(f.db.query(`INSERT INTO digital_factory_qc(check_id,preparation_id,return_fact_id,line_id,result,problem,treatment,attachment_ids,checked_by,checked_at,quantity_scope)
    VALUES($1,$2,$3,$4,'合格','','','{}',$5,now(),$6)`,[randomUUID(),ready.preparationId,in3.factId,lineId,qc.actorId,continued.checks[0]!.quantityScope])).rejects.toMatchObject({code:'23514',message:expect.stringContaining('uninspected')});
   // The component survives this native read refresh. A remount would also
   // erase the broken draft and would not prove scoped acknowledgement.
   const refreshed=continuation.page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname.endsWith('/orders/'+ready.id+'/factory-flow'));
   await continuation.page.getByRole('button',{name:'刷新原检查',exact:true}).click();
   expect((await refreshed).status()).toBe(200);
   await panel.getByText('本批还有 '+oldOccupied+' 片未检查',{exact:true}).waitFor();
   const saved=await runCheck(oldOccupied);
   expect(saved.request().postDataJSON().checks[0].attachmentIds).toEqual([]);
   const after=await saved.json();
   expect(after.checks.filter((entry:{returnFactId:string})=>entry.returnFactId===in3.factId)).toEqual([firstCheck,expect.objectContaining({
    quantityScope:{inspectedQuantity:oldOccupied,qualifiedQuantity:oldOccupied,problemQuantity:0,unit:'片'}})]);
   expect((await f.db.query('SELECT entity_id FROM attachments WHERE attachment_id=$1',[firstPhoto])).rows[0]?.entity_id).toBe(firstCheck.checkId);
   expect(after.batches.find((batch:{factId:string})=>batch.factId===in3.factId).rows[0]).toMatchObject({
    sent:firstInspected,uninspectedQuantity:0,available:oldOccupied,releasedAvailable:oldOccupied});
   const responseKey=saved.request().headers()['idempotency-key']!;
   const repeated=await continuation.context.request.post(saved.url(),{headers:{'idempotency-key':responseKey},data:saved.request().postDataJSON()});
   expect(repeated.status(),await repeated.text()).toBe(200);
   expect((await repeated.json()).checks.filter((entry:{returnFactId:string})=>entry.returnFactId===in3.factId)).toHaveLength(2);
  }finally{await continuation.close();}
  const qualityWork=await taskService.qualityDirectory(qc,'craft',qualityQuery);
  expect(qualityWork).toMatchObject({page:1,items:[{source:{taskId:qcTask.task_id,returnFactId:in4.factId}}],total:1});
  expect(await taskService.qualityDirectory(qc,'craft',{...qualityQuery,page:2})).toEqual({page:2,items:[],total:1});
  await expect(taskService.qualityDirectory(warehouse,'craft',qualityQuery)).rejects.toMatchObject({statusCode:403});
  const qualityTab=await h.open(qc.actorId,1165,{},`/ui/digital-production?workspace=quality&kind=craft&search=${encodeURIComponent(qualityStyle)}`);
  try{
   await qualityTab.page.getByRole('heading',{name:'二次工艺回仓检查',exact:true}).waitFor();
   const queue=qualityTab.page.getByRole('region',{name:'工艺回仓质检原任务',exact:true});
   const open=queue.getByRole('link',{name:'办理本批检查',exact:true});
   await open.waitFor();
   for(const width of [1165,390]){
    await qualityTab.page.setViewportSize({width,height:900});
    await qualityTab.page.screenshot({path:join(h.evidence,'craft-'+width+'.png'),fullPage:true});
    const box=await open.boundingBox();
    expect(box!.width).toBeGreaterThan(70);
    expect(box!.height).toBeGreaterThanOrEqual(40);
    expect(box!.x+box!.width).toBeLessThanOrEqual(width);
   }
   const entry=new URL((await open.getAttribute('href'))!,qualityTab.page.url());
   expect(entry.searchParams.get('qualityTask')).toBe(qcTask.task_id);
   expect(entry.searchParams.get('qualityReturn')).toBe(in4.factId);
   expect(entry.searchParams.get('qualityStep')).toBe(second!.stepId);
   await open.click();
   await qualityTab.page.getByRole('region',{name:'本批原工艺检查',exact:true}).getByText(`本批实际回仓 ${problemReturn} 片`,{exact:true}).waitFor();
   expect(new URL(qualityTab.page.url()).searchParams.get('factory')).toBe(ready.id);
   await qualityTab.page.getByRole('button',{name:'返回来源',exact:true}).click();
   await open.waitFor();
   expect(new URL(qualityTab.page.url()).searchParams.get('search')).toBe(qualityStyle);
  }finally{await qualityTab.close();}
  const originalReportPhoto=await f.image(qc);
  const inspected={expectedRevision:(await flow.read(f.root,ready.id)).revision,stepRef:second!.stepId,returnFactId:in4.factId,note:'TEST count remaining physical return',
   checks:[{lineId,result:'需处理' as const,problem:'TEST twenty affected pieces',treatment:'',attachmentIds:[originalReportPhoto],
    quantityScope:{inspectedQuantity:inspectedPieces,qualifiedQuantity:passedPieces,problemQuantity:problemPieces,unit:'片' as const}}]};
  await expect(flow.qc(qc,ready.id,{...inspected,checks:[{...inspected.checks[0]!,quantityScope:{inspectedQuantity:problemReturn+1,qualifiedQuantity:problemReturn+1-problemPieces,problemQuantity:problemPieces,unit:'片'}}]},randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(flow.qc(warehouse,ready.id,inspected,randomUUID())).rejects.toMatchObject({statusCode:403});
  const counted=await flow.qc(qc,ready.id,inspected,randomUUID()),current=counted.checks.find(check=>check.returnFactId===in4.factId)!;
  expect(counted.batches?.find(batch=>batch.factId===in4.factId)?.rows).toMatchObject([{lineId,available:problemReturn,releasedAvailable:passedPieces}]);
  await verifyOriginalDispatchLimit(in4.factId,passedPieces);
  const locate={orderId:ready.id,preparationId:ready.preparationId,stepRef:second!.stepId,returnFactId:in4.factId,lineId,checkId:current.checkId};
  const disposition={orderId:ready.id,preparationId:ready.preparationId,stepRef:second!.stepId,sourceFactId:in4.factId};
  const dispositionClient=await f.db.connect();
  try{
   await expect(readQualityWarehouseCraftOccupation(dispositionClient,disposition)).resolves.toEqual({...disposition,lines:[{lineId,quantity:heldPieces}]});
   await expect(readQualityWarehouseCraftOccupation(dispositionClient,{...disposition,stepRef:first!.stepId})).resolves.toBeNull();
  }finally{dispositionClient.release();}
  await expect(readCurrentCraftProblem(f.db,locate)).resolves.toMatchObject({problemQuantity:problemPieces,qualifiedQuantity:passedPieces,actualReturned:problemReturn,sourceSendFactId:out2.factId,factoryId:factories[1]});
  await expect(readCurrentCraftProblem(f.db,{...locate,stepRef:first!.stepId})).resolves.toBeNull();
  const sourceTx=await f.db.connect();
  try{
   await sourceTx.query('BEGIN');
   await expect(lockCraftProblemForOriginalRework(sourceTx,warehouse,locate)).rejects.toMatchObject({statusCode:403});
   await expect(lockCraftProblemForOriginalRework(sourceTx,qc,locate)).resolves.toMatchObject({
    evidence:{checkId:current.checkId,problemQuantity:problemPieces,unit:'片'},source:{taskId:qcTask.task_id},
   });
   await expect(lockCraftProblemForOriginalRework(sourceTx,qc,{...locate,checkId:randomUUID()})).rejects.toMatchObject({statusCode:409});
  }finally{await sourceTx.query('ROLLBACK');sourceTx.release();}
  const rework=new ReworkInitiationService(f.db,'anchor-test');
  const qaActor={...qc,authorizationCapability:'rework:initiate',authorizationCapabilities:['rework:initiate']};
  const origin={scope:locate,execution:'factory' as const,quantity:outsidePieces};
  await expect(rework.createCraftDraft(qaActor,{...origin,quantity:problemPieces+1},randomUUID())).rejects.toMatchObject({statusCode:400});
  const qcEntry=await h.open(qc.actorId,1165,{},`/ui/digital-production?workspace=quality&status=completed&search=${encodeURIComponent(qualityStyle)}`);
  let entered:Awaited<ReturnType<ReworkInitiationService['createCraftDraft']>>;
  let startKey:string;
  try{
   const scopeRow=qcEntry.page.getByRole('row').filter({hasText:`${problemReturn} 片 /`});
   await scopeRow.getByRole('link',{name:'查看原检查',exact:true}).click();
   await qcEntry.page.getByRole('textbox',{name:'本次实际返工片数',exact:true}).fill(String(outsidePieces));
   const sent=qcEntry.page.waitForResponse(response=>new URL(response.url()).pathname==='/api/rework-orders/craft-quality/drafts'&&response.request().method()==='POST');
   await qcEntry.page.getByRole('button',{name:'打开原返工草稿',exact:true}).click();
   const issued=await sent;
   expect(issued.status(),await issued.text()).toBe(201);
   expect(issued.request().postDataJSON()).toEqual(origin);
   startKey=issued.request().headers()['idempotency-key']!;
   entered={value:await issued.json(),reused:false};
   await qcEntry.page.getByRole('link',{name:'查看原返工单',exact:true}).waitFor();
  }finally{await qcEntry.close();}
  const draftId=entered.value.reworkOrderId;
  expect(entered.value).toMatchObject({receivingBatchId:null,status:'draft',reworkQuantity:outsidePieces,
   processingFactory:{type:'supplier',supplierId:factories[1]},originalCraftQuality:{checkId:current.checkId,unit:'片',execution:'factory'}});
  expect(await rework.createCraftDraft(qaActor,origin,startKey)).toMatchObject({reused:true,value:{reworkOrderId:draftId}});
  expect((await rework.createCraftDraft(qaActor,origin,randomUUID())).value.reworkOrderId).toBe(draftId);
  await expect(ensureWithinSourceReceivingActualQuantity(f.db,draftId,[{label:'原报量',quantity:outsidePieces+1}])).rejects.toThrow(`原工艺问题范围 ${outsidePieces} 片`);
  await expect(ensureWithinSourceReceivingActualQuantity(f.db,draftId,[{label:'原报量',quantity:outsidePieces}])).resolves.toBeUndefined();
  expect((await f.db.query('SELECT count(*)::int AS count FROM rework_orders WHERE source_craft_qc_check_id=$1',[current.checkId])).rows[0].count).toBe(1);
  const submit=new ReworkV2SubmissionService(f.db,'anchor-test'),submitted=await submit.submit(qaActor,draftId,{expectedVersion:entered.value.version},randomUUID());
  expect(submitted.value).toMatchObject({status:'pending_process_configuration',reworkNo:expect.any(String),attachmentIds:[],
   originalCraftQuality:{checkId:current.checkId,unit:'片',execution:'factory'}});
  expect((await f.db.query('SELECT entity_type,entity_id FROM attachments WHERE attachment_id=$1',[originalReportPhoto])).rows[0])
   .toEqual({entity_type:'digital_factory_qc',entity_id:current.checkId});
  expect((await f.db.query("SELECT count(*)::int AS count FROM rework_work_reports WHERE rework_order_id=$1",[draftId])).rows[0].count).toBe(0);
  const pendingRepair={...await command(second!.stepId,factories[1]!,'send',in4.factId,outsidePieces),reworkId:draftId};
  const beforeRepair=await count();
  await expect(flow.warehouseCraftRepair(qaActor,ready.id,pendingRepair,randomUUID())).rejects.toMatchObject({statusCode:403});
  await expect(flow.warehouseCraftRepair(warehouse,ready.id,pendingRepair,randomUUID())).rejects.toThrow('原返工尚未进入实际执行');
  expect(await count()).toBe(beforeRepair);
  await expect(f.db.query(`INSERT INTO digital_factory_qc(check_id,preparation_id,return_fact_id,line_id,result,problem,treatment,
    attachment_ids,checked_by,checked_at) VALUES($1,$2,$3,$4,'合格','','','{}',$5,$6)`,
   [randomUUID(),ready.preparationId,in4.factId,lineId,qc.actorId,businessNow().toISOString()])).rejects.toMatchObject({code:'23514'});
  const countedDispatch={...dispatch,expectedRevision:counted.revision,returnFactId:in4.factId,occurredAt:businessNow().toISOString()};
  await expect(flow.dispatch(warehouse,ready.id,{...countedDispatch,lines:[{lineId,quantity:passedPieces+1}]},randomUUID())).rejects.toMatchObject({statusCode:409});
  const partial=await flow.dispatch(warehouse,ready.id,{...countedDispatch,lines:[{lineId,quantity:passedPieces}]},randomUUID());
  expect(partial.batches?.find(batch=>batch.factId===in4.factId)?.rows).toMatchObject([{lineId,sent:passedPieces,available:heldPieces,releasedAvailable:0}]);
  const tail={...f.people['tail-supervisor']!,authorizationCapability:'process:configure',authorizationCapabilities:['process:configure']},
   configuration=new ProcessConfigurationService(f.db),configuredFrom={expectedOrderVersion:submitted.value.version};
  await expect(configuration.activateExternalCraft(qaActor,draftId,configuredFrom,randomUUID())).rejects.toMatchObject({statusCode:403});
  const tailTab=await h.open(tail.actorId,1165,{},`/ui/tasks/${draftId}?node=process_configuration`);
  try{
   const button=tailTab.page.getByRole('button',{name:'确认原外厂返修',exact:true});
   await button.click();
   const response=tailTab.page.waitForResponse(result=>result.request().method()==='POST'&&result.url().includes(`/rework-orders/${draftId}/process-configuration/external-activate`));
   await tailTab.page.getByRole('button',{name:'确认',exact:true}).click();
   const committed=await response;
   expect(committed.status()).toBe(200);
   expect(await committed.json()).toMatchObject({reworkStatus:'in_progress',externalCraftOnly:true,configuration:{status:'approved',items:[{executionKind:'external_craft',plannedQuantity:outsidePieces,unitPrice:null}]}});
  }finally{await tailTab.close();}
  const activated=await configuration.get(tail,draftId);
  const nativeFlow=new FactoryFlowService(f.db,readQualityWarehouseCraftOccupation);
  const outsideSent={...await command(second!.stepId,factories[1]!,'send',in4.factId,outsidePieces),reworkId:draftId};
  const originalLogistics=(movement:typeof outsideSent)=>FactoryLogisticsSchema.parse({
   expectedRevision:movement.expectedRevision,kind:movement.kind==='send'?'工艺发出':'工艺回仓',
   stepRef:movement.stepRef,lines:movement.lines,occurredAt:movement.occurredAt,note:movement.note,
   ...(movement.kind==='send'?{fromReturnId:movement.sourceFactId}:{sendFactId:movement.sourceFactId}),
   warehouse:{taskId:movement.taskId,preparationId:movement.preparationId,factoryId:movement.factoryId,reworkId:movement.reworkId},
  });
  const repairKey=randomUUID(),outboundRepair=await nativeFlow.logistics(warehouse,ready.id,originalLogistics(outsideSent),repairKey);
  expect(await nativeFlow.warehouseCraftRepair(warehouse,ready.id,outsideSent,repairKey)).toEqual(outboundRepair);
  const sentRepair=outboundRepair.facts.at(-1)!;
  expect(sentRepair.payload).toMatchObject({stepRef:second!.stepId,fromReturnId:in4.factId,
   lines:[{lineId,quantity:outsidePieces}],
   warehouseMotion:{reworkId:draftId,checkId:current.checkId,factoryId:factories[1]}});
  await expect(flow.warehouseCraftMotion(warehouse,ready.id,
   await command(second!.stepId,factories[1]!,'return',sentRepair.factId,returnPortion),randomUUID())).rejects.toThrow('沿同一返工范围回仓');
  const repairScope={reworkId:draftId,originalReturnFactId:in4.factId,stepRef:second!.stepId,lineId,factoryId:factories[1]!,quantity:outsidePieces};
  const repairProgress=(sheet:typeof outboundRepair)=>externalCraftRepairProgress(repairScope,
   sheet.facts.map(item=>({fact_id:item.factId,kind:item.kind,occurred_at:item.occurredAt,payload:item.payload})));
  const recordReturn=async()=>nativeFlow.logistics(warehouse,ready.id,originalLogistics({
   ...await command(second!.stepId,factories[1]!,'return',sentRepair.factId,returnPortion),reworkId:draftId,
  }),randomUUID());
  const firstRepairReturn=await recordReturn();
  expect(repairProgress(firstRepairReturn)).toMatchObject({sent:outsidePieces,returned:returnPortion,remainingToReturn:returnPortion,physicalCompletedAt:null});
  expect(firstRepairReturn.facts.at(-1)?.payload).toMatchObject({lines:[{lineId,quantity:returnPortion}]});
  const followUp=(revision:number,returnFactId:string)=>({expectedRevision:revision,stepRef:second!.stepId,returnFactId,
   note:'TEST original repair reinspection',checks:[{lineId,result:'合格' as const,problem:'',treatment:'',attachmentIds:[],
    quantityScope:{inspectedQuantity:returnPortion,qualifiedQuantity:returnPortion,problemQuantity:0,unit:'片' as const}}]});
  const firstFact=firstRepairReturn.facts.at(-1)!;
  await expect(flow.qc(qc,ready.id,followUp(firstRepairReturn.revision,firstFact.factId),randomUUID())).rejects.toThrow('须同一范围全部实际回仓');
  const execution=new WorkReportingService(f.db),assigner={...tail,authorizationCapability:'work:assign',authorizationCapabilities:['work:assign']};
  const active=(await execution.list(assigner,draftId));
  expect(active).toMatchObject({reworkStatus:'in_progress',tasks:[],externalRepair:{requiredQuantity:outsidePieces,returnedQuantity:returnPortion,physicalCompletedAt:null}});
  const nextOrigin={...origin,continueAfterReworkId:draftId,quantity:problemPieces-outsidePieces};
  await expect(rework.createCraftDraft(qaActor,nextOrigin,randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(execution.completeExecution(assigner,draftId,{expectedOrderVersion:active.orderVersion},randomUUID())).rejects.toThrow('尚未全部实际回仓');
  const lastRepairReturn=await recordReturn(),lastFact=lastRepairReturn.facts.at(-1)!;
  expect(repairProgress(lastRepairReturn)).toMatchObject({sent:outsidePieces,returned:outsidePieces,remainingToReturn:0,physicalCompletedAt:lastFact.occurredAt});
  expect(lastFact.payload).toMatchObject({lines:[{lineId,quantity:returnPortion}]});
  expect(lastRepairReturn.batches?.find(batch=>batch.factId===lastFact.factId)?.rows).toMatchObject([{lineId,available:returnPortion,allowDispatch:false}]);
  await expect(execution.completeExecution(qaActor,draftId,{expectedOrderVersion:active.orderVersion},randomUUID())).rejects.toMatchObject({statusCode:403});
  const completedTab=await h.open(tail.actorId,1165,{},`/ui/tasks/${draftId}?node=work_reporting`);
  let n04Version:number;
  try{
   const result=completedTab.page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/rework-orders/${draftId}/work-tasks/complete`));
   await completedTab.page.getByRole('button',{name:'全部完成，进入节点05',exact:true}).click();
   const completed=await result,n04=await completed.json();
   expect(completed.status()).toBe(200);
   expect(n04).toMatchObject({reworkStatus:'pending_order_review',tasks:[],externalRepair:{requiredQuantity:outsidePieces,returnedQuantity:outsidePieces,physicalCompletedAt:lastFact.occurredAt}});
   n04Version=n04.orderVersion;
   const replay=await completedTab.context.request.post(`${h.base}/api/rework-orders/${draftId}/work-tasks/complete`,{
    headers:{'idempotency-key':completed.request().headers()['idempotency-key']!},data:{expectedOrderVersion:active.orderVersion},
   });
   expect(replay.headers()['idempotency-replayed']).toBe('true');
   expect(await replay.json()).toEqual(n04);
  }finally{await completedTab.close();}
  await expect(rework.createCraftDraft(qaActor,{...nextOrigin,continueAfterReworkId:randomUUID()},randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(rework.createCraftDraft(qaActor,{...nextOrigin,quantity:nextOrigin.quantity+1},randomUUID())).rejects.toMatchObject({statusCode:400});
  expect((await rework.createCraftDraft(qaActor,origin,randomUUID())).value.reworkOrderId).toBe(draftId);
  const repairTab=await h.open(qc.actorId,1165,{},`/ui/digital-production?workspace=quality&status=completed&search=${encodeURIComponent(qualityStyle)}`);
  let remainder:typeof entered.value;
  try{
   await repairTab.page.getByRole('row').filter({hasText:`${problemReturn} 片 /`}).getByRole('link',{name:'查看原检查',exact:true}).click();
   await repairTab.page.getByRole('group',{name:'续办本批剩余外厂返修',exact:true}).waitFor();
   await repairTab.page.getByRole('textbox',{name:'本次实际返工片数',exact:true}).fill(String(nextOrigin.quantity));
   const sent=repairTab.page.waitForResponse(response=>new URL(response.url()).pathname==='/api/rework-orders/craft-quality/drafts'&&response.request().method()==='POST');
   await repairTab.page.getByRole('button',{name:'打开原返工草稿',exact:true}).click();
   const issued=await sent;
   expect(issued.status(),await issued.text()).toBe(201);
   expect(issued.request().postDataJSON()).toEqual(nextOrigin);
   remainder=await issued.json();
  }finally{await repairTab.close();}
  const remainderId=remainder.reworkOrderId;
  expect(remainderId).not.toBe(draftId);
  expect((await rework.createCraftDraft(qaActor,nextOrigin,randomUUID())).value.reworkOrderId).toBe(remainderId);
  expect((await f.db.query(`SELECT rework_order_id,craft_rework_after_id,rework_quantity::int AS quantity FROM rework_orders
    WHERE source_craft_qc_check_id=$1 ORDER BY craft_rework_after_id NULLS FIRST`,[current.checkId])).rows).toEqual([
   {rework_order_id:draftId,craft_rework_after_id:null,quantity:outsidePieces},
   {rework_order_id:remainderId,craft_rework_after_id:draftId,quantity:nextOrigin.quantity},
  ]);
  const allocationClient=await f.db.connect();
  try{
   await allocationClient.query('BEGIN');
   const eventId=randomUUID(),requestId=randomUUID();
   const audit=await allocationClient.query(`INSERT INTO operation_events(event_id,request_id,actor_id,actor_roles,authorization_capability,
     action,entity_type,entity_id,before_state,after_state)
     SELECT $2,$3,actor_id,actor_roles,authorization_capability,'rework.draft.update',entity_type,entity_id,after_state,
       after_state||jsonb_build_object('reworkQuantity',$4::int,'version',$5::int)
     FROM operation_events WHERE entity_id=$1 AND action='rework.draft.create'`,
    [remainderId,eventId,requestId,nextOrigin.quantity+1,remainder.version+1]);
   expect(audit.rowCount).toBe(1);
   await allocationClient.query("SELECT set_config('dx_rework.rework_event_id',$1,true),set_config('dx_rework.rework_request_id',$2,true)",[eventId,requestId]);
   await expect(allocationClient.query(`UPDATE rework_orders SET rework_quantity=rework_quantity+1,version=version+1
     WHERE rework_order_id=$1`,[remainderId])).rejects.toMatchObject({code:'23514',message:'rework quantity exceeds unallocated original craft pieces'});
  }finally{await allocationClient.query('ROLLBACK');allocationClient.release();}
  const secondSubmission=await submit.submit(qaActor,remainderId,{expectedVersion:remainder.version},randomUUID());
  expect(secondSubmission.value).toMatchObject({status:'pending_process_configuration',attachmentIds:[],originalCraftQuality:{checkId:current.checkId,execution:'factory'}});
  await configuration.activateExternalCraft(tail,remainderId,{expectedOrderVersion:secondSubmission.value.version},randomUUID());
  const secondRepairSend=await nativeFlow.warehouseCraftRepair(warehouse,ready.id,{
   ...await command(second!.stepId,factories[1]!,'send',in4.factId,nextOrigin.quantity),reworkId:remainderId,
  },randomUUID());
  const secondSent=secondRepairSend.facts.at(-1)!;
  expect(secondSent.payload).toMatchObject({fromReturnId:in4.factId,warehouseMotion:{reworkId:remainderId,checkId:current.checkId}});
  const secondRepairReturn=await nativeFlow.warehouseCraftRepair(warehouse,ready.id,{
   ...await command(second!.stepId,factories[1]!,'return',secondSent.factId,nextOrigin.quantity),reworkId:remainderId,
  },randomUUID());
  const secondReturned=secondRepairReturn.facts.at(-1)!;
  expect(secondReturned.payload).toMatchObject({sendFactId:secondSent.factId,lines:[{lineId,quantity:nextOrigin.quantity}],warehouseMotion:{reworkId:remainderId}});
  await expect(execution.completeExecution(assigner,remainderId,{expectedOrderVersion:(await execution.list(assigner,remainderId)).orderVersion},randomUUID()))
   .resolves.toMatchObject({value:{reworkStatus:'pending_order_review',externalRepair:{requiredQuantity:nextOrigin.quantity,returnedQuantity:nextOrigin.quantity}}});
  await expect(rework.createCraftDraft(qaActor,{...nextOrigin,continueAfterReworkId:remainderId,quantity:1},randomUUID())).rejects.toMatchObject({statusCode:400});
  const review=new WholeOrderReviewService(f.db),tailReviewer={...tail,authorizationCapability:'submission:audit',authorizationCapabilities:['submission:audit']},
   ie={...f.people.ie!,authorizationCapability:'process:review',authorizationCapabilities:['process:review']};
  const approval={expectedOrderVersion:n04Version,temporaryCoefficients:[]};
  await expect(review.approve(ie,draftId,approval,randomUUID())).rejects.toMatchObject({statusCode:403});
  await expect(review.approve(tailReviewer,draftId,{...approval,processPrices:[{configurationItemId:activated.configuration!.items[0]!.configurationItemId,unitPrice:1}]},randomUUID())).rejects.toThrow('不包含本厂工序单价');
  const physical={requiredQuantity:outsidePieces,returnedQuantity:outsidePieces,physicalCompletedAt:lastFact.occurredAt};
  const confirmTab=await h.open(tail.actorId,1165,{},`/ui/tasks/${draftId}?node=whole_order_review`);
  let n05Version:number;
  try{
   await confirmTab.page.getByText(`实际回仓 ${outsidePieces} / ${outsidePieces} 片，无本厂计件工资。`,{exact:true}).waitFor();
   await confirmTab.page.getByRole('button',{name:'确认数量并提交 IE',exact:true}).click();
   const result=confirmTab.page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/rework-orders/${draftId}/whole-order-review/approve`));
   await confirmTab.page.getByRole('button',{name:'确认',exact:true}).click();
   const saved=await result;
   expect(saved.status()).toBe(200);
   const payload=await saved.json();
   expect(payload).toMatchObject({reworkStatus:'pending_final_quantity_ie_review',externalRepair:physical,
    finalConfirmation:{confirmationVersion:1,externalRepair:physical,prices:[],quantities:[]},reports:[]});
   n05Version=payload.orderVersion;
  }finally{await confirmTab.close();}
  await expect(review.reviewFinalQuantity(tailReviewer,draftId,{expectedOrderVersion:n05Version,decision:'approved'},randomUUID())).rejects.toMatchObject({statusCode:403});
  const returnedByIe=await review.reviewFinalQuantity(ie,draftId,{expectedOrderVersion:n05Version,decision:'rejected',reason:'TEST recheck exact outside count'},randomUUID());
  expect(returnedByIe.value).toMatchObject({reworkStatus:'pending_order_review',finalConfirmation:{status:'rejected',confirmationVersion:1,externalRepair:physical}});
  const again=await review.approve(tailReviewer,draftId,{...approval,expectedOrderVersion:returnedByIe.value.orderVersion},randomUUID());
  const ieTab=await h.open(ie.actorId,1165,{},`/ui/tasks/${draftId}?node=final_quantity_ie_review`);
  try{
   await ieTab.page.getByText(`实际回仓 ${outsidePieces} / ${outsidePieces} 片，无本厂计件工资。`,{exact:true}).waitFor();
   expect((await review.get(ie,draftId)).orderVersion).toBe(again.value.orderVersion);
   await ieTab.page.getByRole('button',{name:'通过',exact:true}).click();
   const result=ieTab.page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/rework-orders/${draftId}/whole-order-review/ie-review`));
   await ieTab.page.getByRole('button',{name:'确认',exact:true}).click();
   const ieApproved=await result;
   expect(ieApproved.status()).toBe(200);
   expect(await ieApproved.json()).toMatchObject({reworkStatus:'pending_responsibility_determination',finalConfirmation:{status:'approved',confirmationVersion:2,externalRepair:physical,prices:[],quantities:[]}});
  }finally{await ieTab.close();}
  expect((await f.db.query(`SELECT (SELECT count(*)::int FROM rework_work_reports WHERE rework_order_id=$1) AS reports,
    (SELECT count(*)::int FROM rework_wage_items WHERE rework_order_id=$1) AS wages`,[draftId])).rows[0]).toEqual({reports:0,wages:0});
  const latestRepairSheet=await flow.read(qc,ready.id),dispatchRepair={...dispatch,expectedRevision:latestRepairSheet.revision,
   returnFactId:lastFact.factId,occurredAt:businessNow().toISOString(),lines:[{lineId,quantity:returnPortion}]};
  await expect(flow.dispatch(warehouse,ready.id,dispatchRepair,randomUUID())).rejects.toMatchObject({statusCode:409});
  const rechecked=await flow.qc(qc,ready.id,followUp(latestRepairSheet.revision,lastFact.factId),randomUUID());
  expect(rechecked.batches?.find(batch=>batch.factId===lastFact.factId)?.rows).toMatchObject([{lineId,available:returnPortion,releasedAvailable:returnPortion}]);
  expect(rechecked.batches?.find(batch=>batch.factId===firstFact.factId)?.rows).toMatchObject([{lineId,available:returnPortion,allowDispatch:false}]);
  const sentAfterQc=await flow.dispatch(warehouse,ready.id,{...dispatchRepair,expectedRevision:rechecked.revision,occurredAt:businessNow().toISOString()},randomUUID());
  expect(sentAfterQc.facts.at(-1)).toMatchObject({kind:'仓库实际发厂',payload:{returnFactId:lastFact.factId,lines:[{lineId,quantity:returnPortion}]}});
  const responsibility=new AuthorizedResponsibilityDeterminationService(f.db),responsibilityHandler={...manager,
   authorizationCapability:'responsibility:determine',authorizationCapabilities:['responsibility:determine']};
  const target=ResponsibilityDeterminationResponseSchema.parse(await responsibility.get(responsibilityHandler,draftId));
  expect(target).toMatchObject({reworkStatus:'pending_responsibility_determination',canDetermine:true,sourceProcesses:[
   {configurationItemId:activated.configuration!.items[0]!.configurationItemId,executionKind:'external_craft',includedInResponsibility:true},
  ]});
  expect(Number(target.sourceProcesses[0]!.baseAmount)).toBe(0);
  const determination=await responsibility.saveDraft(responsibilityHandler,draftId,CreateResponsibilityDraftSchema.parse({
   expectedOrderVersion:target.orderVersion,expectedCurrentDeterminationVersion:null,handlerUserId:responsibilityHandler.actorId,
   reason:'TEST processing supplier responsibility without recorded charge',processes:[{configurationItemId:target.sourceProcesses[0]!.configurationItemId,multiplier:'1.000',
    allocations:[{responsibilityType:'processing_factory',shareBps:10000,multiplier:'1.200',supplierId:f.supplierId}]}],
  }),randomUUID());
  expect(Number(determination.value.determination?.calculationTotal)).toBe(0);
  const finalResponsibility=await responsibility.finalize(responsibilityHandler,draftId,{expectedOrderVersion:determination.value.orderVersion,
   expectedCurrentDeterminationVersion:determination.value.determination!.version},randomUUID());
  expect(ResponsibilityDeterminationResponseSchema.parse(finalResponsibility.value)).toMatchObject({reworkStatus:'completed',determination:{stage:'finalized'}});
  expect(Number(finalResponsibility.value.determination?.calculationTotal)).toBe(0);
  expect((await f.db.query("SELECT count(*)::int AS count FROM rework_work_tasks WHERE rework_order_id=$1",[draftId])).rows[0].count).toBe(0);
  expect((await f.db.query('SELECT count(*)::int AS count FROM receiving_batches WHERE cutting_order_id=$1',[cut.cutting_order_id])).rows[0].count).toBe(0);

  const firstQc=(await nativeFlow.read(f.root,ready.id)).tasks.find(row=>row.taskKind==='bulk_qc'&&row.stepRef===first!.stepId)!;
  await taskService.reassign(f.root,firstQc.taskId,qc.actorId,randomUUID());
  const internalPhoto=await f.image(qc);
  const internalCounted=await nativeFlow.qc(qc,ready.id,{expectedRevision:(await nativeFlow.read(qc,ready.id)).revision,
   stepRef:first!.stepId,returnFactId:in2.factId,note:'TEST actual internal issue',checks:[{lineId,result:'需处理',problem:'TEST internal repairs',treatment:'',
    attachmentIds:[internalPhoto],quantityScope:{inspectedQuantity:20,qualifiedQuantity:17,problemQuantity:3,unit:'片'}}]},randomUUID());
  const originalCheck=internalCounted.checks.filter(row=>row.returnFactId===in2.factId&&row.lineId===lineId).at(-1)!;
  const internalScope={...locate,stepRef:first!.stepId,returnFactId:in2.factId,checkId:originalCheck.checkId};
  const repair=await rework.createCraftDraft(qaActor,{scope:internalScope,execution:'internal',quantity:3},randomUUID());
  const internalId=repair.value.reworkOrderId;
  const afterAdditional=await nativeFlow.qc(qc,ready.id,{expectedRevision:(await nativeFlow.read(qc,ready.id)).revision,
   stepRef:first!.stepId,returnFactId:in2.factId,note:'TEST remaining inspection does not supersede the original problem',checks:[{lineId,result:'合格',problem:'',treatment:'',attachmentIds:[],
    quantityScope:{inspectedQuantity:20,qualifiedQuantity:20,problemQuantity:0,unit:'片'}}]},randomUUID());
  expect(afterAdditional.batches?.find(batch=>batch.factId===in2.factId)?.rows).toMatchObject([{uninspectedQuantity:0,releasedAvailable:37,result:'需处理'}]);
  await expect(readCurrentCraftProblem(f.db,internalScope)).resolves.toMatchObject({checkId:originalCheck.checkId,problemQuantity:3});
  const correctedDraft=await rework.updateDraft(qaActor,internalId,{expectedVersion:repair.value.version,tailInspectionRequired:false},randomUUID());
  const acceptedInternal=await submit.submit(qaActor,internalId,{expectedVersion:correctedDraft.value.version},randomUUID());
  expect(acceptedInternal.value).toMatchObject({reworkNo:expect.any(String),status:'pending_process_configuration',receivingBatchId:null,
   originalCraftQuality:{checkId:originalCheck.checkId,execution:'internal',unit:'片'}});
  const reinspect={expectedRevision:(await nativeFlow.read(qc,ready.id)).revision,stepRef:first!.stepId,returnFactId:in2.factId,
   internalReworkId:internalId,note:'TEST actual internal reinspection',checks:[{lineId,result:'合格' as const,problem:'',treatment:'',attachmentIds:[],
    quantityScope:{inspectedQuantity:3,qualifiedQuantity:3,problemQuantity:0,unit:'片' as const}}]};
  await expect(nativeFlow.qc(qc,ready.id,reinspect,randomUUID())).rejects.toThrow('未完成实际执行');
  const process=await f.access.createProcess({...f.root,authorizationCapability:'master_data:manage',authorizationCapabilities:['master_data:manage','access:admin']},
   {processCode:`TESTC${randomUUID().slice(0,7).toUpperCase()}`,processName:'TEST 原本厂裁片返工',pricingUnit:'piece',active:true,changeReason:'TEST original internal work'});
  const plan=new ProcessWorkerPlanService(f.db),internalConfig=await configuration.saveDraft(tail,internalId,{expectedOrderVersion:acceptedInternal.value.version,
   items:[{source:'catalog',processId:process.processId,executionKind:'worker',plannedQuantity:3,pricingUnit:'piece',unitPrice:1.25}]},randomUUID());
  const actualWorker=f.people['worker-a']!,person=(await f.db.query('SELECT person_id FROM business_people WHERE app_user_id=$1',[actualWorker.actorId])).rows[0].person_id;
  const nativeConfiguration=internalConfig.value.configuration!,processItem=nativeConfiguration.items[0]!;
  await plan.save(assigner,internalId,{expectedOrderVersion:internalConfig.value.orderVersion,configurationId:nativeConfiguration.configurationId,
   expectedConfigurationVersion:nativeConfiguration.configurationVersion,assignments:[{configurationItemId:processItem.configurationItemId,memberIds:[person]}]},randomUUID());
  const queued=await configuration.submit(tail,internalId,{expectedOrderVersion:internalConfig.value.orderVersion,expectedConfigurationVersion:nativeConfiguration.configurationVersion},randomUUID());
  const approved=await configuration.review(ie,internalId,{expectedOrderVersion:queued.value.orderVersion,
   expectedConfigurationVersion:queued.value.configuration!.configurationVersion,decision:'approved'},randomUUID());
  await plan.activateAfterIeApproval(internalId,approved.value.configuration!.configurationVersion,randomUUID());
  const activeInternal=await execution.list(assigner,internalId);
  expect(activeInternal).toMatchObject({reworkStatus:'in_progress',tasks:[{plannedQuantity:3}]});
  const work=await execution.submitReport({...actualWorker,authorizationCapability:'work:report',authorizationCapabilities:['work:report']},activeInternal.tasks[0]!.workTaskId,
   {expectedOrderVersion:activeInternal.orderVersion,actualQuantity:3,completedAt:businessNow().toISOString()},randomUUID());
  expect(work.value).toMatchObject({actualQuantity:3});
  expect((await f.db.query('SELECT submitted_by FROM rework_work_reports WHERE work_report_id=$1 AND rework_order_id=$2',
   [work.value.workReportId,internalId])).rows[0]).toEqual({submitted_by:actualWorker.actorId});
  expect((await execution.list(assigner,internalId)).reworkStatus).toBe('pending_order_review');
  expect((await nativeFlow.read(qc,ready.id)).batches?.find(batch=>batch.factId===in2.factId)?.rows).toMatchObject([{releasedAvailable:37}]);
  await expect(nativeFlow.qc(qc,ready.id,{...reinspect,internalReworkId:draftId},randomUUID())).rejects.toThrow('不属于本批');
  const internalUi=await h.open(qc.actorId,1165,{},`/ui/digital-production?workspace=quality&status=completed&search=${encodeURIComponent(qualityStyle)}`);
  let afterInternal:Awaited<ReturnType<FactoryFlowService['qc']>>;
  try{
   const row=internalUi.page.getByRole('row').filter({hasText:'40 片 /'});
   await row.getByRole('link',{name:'查看原检查',exact:true}).click();
   const reinspection=internalUi.page.getByRole('group',{name:'本厂返工已完成，待复检',exact:true});
   const intent=internalUi.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/orders/${ready.id}/factory-flow/upload-intents`));
   await reinspection.getByLabel('上传本次复检照片',{exact:true}).setInputFiles(await routeIsolatedQualityPhotos(internalUi.context,f.storage));
   const granted=await intent;expect(granted.status(),await granted.text()).toBe(200);
   const {attachmentId}=await granted.json();
   expect(granted.request().postDataJSON()).toMatchObject({qcScope:{preparationId:ready.preparationId,stepRef:first!.stepId,returnFactId:in2.factId,lineId}});
   await reinspection.getByRole('img',{name:'待提交的检查照片',exact:true}).waitFor();
   const confirmed=internalUi.page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/orders/${ready.id}/factory-flow/qc`)&&response.request().method()==='POST');
   await reinspection.getByRole('button',{name:'确认本批原返工复检合格',exact:true}).click();
   const response=await confirmed;
   expect(response.status(),await response.text()).toBe(200);
   expect(response.request().postDataJSON()).toMatchObject({internalReworkId:internalId,returnFactId:in2.factId,stepRef:first!.stepId,
    checks:[{lineId,attachmentIds:[attachmentId],quantityScope:{inspectedQuantity:3,qualifiedQuantity:3,problemQuantity:0,unit:'片'}}]});
   afterInternal=await response.json();
   const saved=afterInternal.checks.find(check=>check.supersedesCheckId===originalCheck.checkId)!;
   expect(saved.attachmentIds).toEqual([attachmentId]);
   expect((await f.db.query(`SELECT attachment.entity_type,attachment.entity_id,scope.preparation_id,scope.step_ref,scope.return_fact_id,scope.line_id,scope.uploader_id
    FROM attachments attachment JOIN digital_factory_qc_upload_scopes scope USING(attachment_id) WHERE attachment.attachment_id=$1`,[attachmentId])).rows).toEqual([{
    entity_type:'digital_factory_qc',entity_id:saved.checkId,preparation_id:ready.preparationId,step_ref:first!.stepId,
    return_fact_id:in2.factId,line_id:lineId,uploader_id:qc.actorId,
   }]);
   await expect.poll(()=>internalUi.page.getByText('实际已检 20 片 · 合格 20 片 · 问题 0 片',{exact:true}).count()).toBe(2);
  }finally{await internalUi.close();}
  expect(afterInternal.batches?.find(batch=>batch.factId===in2.factId)?.rows).toMatchObject([{releasedAvailable:40}]);
  expect(afterInternal.checks.filter(row=>row.returnFactId===in2.factId&&row.lineId===lineId)).toEqual(expect.arrayContaining([
   expect.objectContaining({checkId:originalCheck.checkId,result:'需处理',quantityScope:{inspectedQuantity:20,qualifiedQuantity:17,problemQuantity:3,unit:'片'}}),
   expect.objectContaining({result:'合格',supersedesCheckId:originalCheck.checkId,quantityScope:{inspectedQuantity:20,qualifiedQuantity:20,problemQuantity:0,unit:'片'}}),
  ]));
  expect((await f.db.query('SELECT count(*)::int AS count FROM rework_work_reports WHERE rework_order_id=$1',[internalId])).rows[0].count).toBe(1);
 },240_000);
 async function finishWarehousePreshrink(ready:{id:string},next:{preparationId:string|null}){
  const f=h.f,preparations=new BulkPreparationService(f.db);
  const preshrink=(await preparations.read(f.root,ready.id)).tasks.find(task=>task.taskKind==='warehouse_preshrink')!;
  const style=(await f.db.query('SELECT design_style_no FROM digital_production_orders WHERE production_order_id=$1',[ready.id])).rows[0].design_style_no as string;
  const tab=await h.open(f.people.warehouse!.actorId,1165,{},`/ui/digital-production?workspace=warehouse&tab=preshrink&search=${encodeURIComponent(style)}`);
  try{
   const queue=tab.page.getByRole('region',{name:'待预缩',exact:true}),open=queue.getByRole('link',{name:'进入原任务',exact:true});
   expect(new URL((await open.getAttribute('href'))!,tab.page.url()).searchParams.get('task')).toBe(preshrink.taskId);
   await tab.page.goto(h.base+'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(style));
   const shortcut=tab.page.getByRole('link',{name:'预缩',exact:true});
   expect(new URL((await shortcut.getAttribute('href'))!,tab.page.url()).searchParams.get('task')).toBe(preshrink.taskId);
   await shortcut.click();
   await tab.page.getByRole('heading',{name:'仓库预缩办理',exact:true}).waitFor();
   expect(await tab.page.locator('body').innerText()).not.toMatch(/高温测试|专业针织预缩|是否预缩/);
   const folder=await mkdtemp(join(tmpdir(),'dx-shrink-form-'));
   console.log('预缩页面',folder);
   await tab.page.getByRole('region',{name:'本单面料',exact:true}).waitFor();
   await tab.page.getByRole('button',{name:'预缩完成',exact:true}).waitFor();
   for(const width of [390,1363]){
    await tab.page.setViewportSize({width,height:915});
    expect(await tab.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await tab.page.screenshot({path:join(folder,'shrink-'+width+'.png'),fullPage:true});
   }
   const done=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/orders/${ready.id}/bulk-preparation/complete`));
   await tab.page.getByRole('button',{name:'预缩完成',exact:true}).click();
   const response=await done;expect(response.status(),await response.text()).toBe(200);
   expect(response.request().postDataJSON()).toMatchObject({preparationId:next.preparationId,kind:'预缩完成'});
   await tab.page.getByRole('button',{name:'返回来源',exact:true}).click();
   expect(new URL(tab.page.url()).searchParams.get('search')).toBe(style);
   expect(new URL((await shortcut.getAttribute('href'))!,tab.page.url()).searchParams.get('taskView')).toBe('read');
   await tab.page.goto(h.base+'/ui/digital-production?workspace=warehouse&tab=preshrink&search='+encodeURIComponent(style));
   await queue.getByText('没有符合当前授权和筛选的原仓库任务。',{exact:true}).waitFor();
   expect(new URL(tab.page.url()).searchParams.get('search')).toBe(style);
  }finally{await tab.close();}
 }
 it.each(['针织','梭织'] as const)('仓管从原待预缩办理 %s 后才放行原裁床',async fabricType=>{
  const f=h.f;
  const ready=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:10,stopBeforeCompletion:true,fabricType,preshrink:'无需预缩'});
  const sheet=await new ProductionInstructionService(f.db,true).read(ready.primary,ready.id,f.db,1);
  expect(sheet.document).toMatchObject({preshrink:'需要预缩',fabricType,fabrics:[{fabricType}]});
  const preparations=new BulkPreparationService(f.db);
  for(const kind of ['纸样完成','唛架完成'] as const)await completeBulkRangeFixture(f.db,f.people['pattern-room-worker']!,ready.id,ready.preparationId,kind);
  const before=await preparations.read(f.root,ready.id);
  expect(before.tasks.filter(row=>row.taskKind==='warehouse_preshrink')).toHaveLength(1);
  expect(before.tasks.some(row=>row.taskKind==='bulk_cutting')).toBe(false);
  await finishWarehousePreshrink(ready,before);
  const after=await preparations.read(f.root,ready.id);
  expect(after.tasks.filter(row=>row.taskKind==='bulk_cutting')).toHaveLength(1);
  console.log(fabricType,ready.id,sheet.document.preshrink,after.tasks.map(row=>[row.taskKind,row.taskId,row.state]));
 });
 it('counts appended preshrink once and binds the actual current task through the additional group handoff',async()=>{
  const f=h.f,special=await new SpecialCraftLibraryService(f.db).save(f.root,{id:null,expectedVersion:0,definition:{name:'TEST appended-preshrink craft',enabled:true,development:{minutes:60,calendar:'continuous',reminder:{enabled:false,percent:70}},bulk:{minutes:120,calendar:'continuous',reminder:{enabled:false,percent:70}}}},randomUUID());
  const ready=await f.bulkReady('特殊工艺',undefined,1,f.sourcing,{quantity:10,legacyExemption:true,preshrink:'无需预缩',craftSteps:[{craftKind:'special',sequence:1,specialCraft:special}]}),instruction=new ProductionInstructionService(f.db,true),before=await instruction.read(f.root,ready.id);
  const draft=await instruction.save(f.root,ready.id,{expectedVersion:before.version,orderVersion:before.currentOrderVersion,sourceRound:before.sourceRound,document:{...before.document,preshrink:'需要预缩'}},randomUUID());
  const basis=await productionReadinessFixture(f.db,f.root,ready.id,f.people['pattern-room-worker']!.actorId,f.people.warehouse!);
  await instruction.publish(f.root,ready.id,{expectedVersion:draft.version,orderVersion:draft.currentOrderVersion,expectedReadinessRevision:basis.revision},randomUUID());
  const preparations=new BulkPreparationService(f.db),next=await preparations.read(f.root,ready.id);
  expect(next.preparationId).not.toBe(ready.preparationId);
  await preparations.dispatch(f.people['development-clerk']!,ready.id,{expectedVersion:next.dispatch.version,patternWorkerId:f.people['pattern-room-worker']!.actorId,deliverPattern:true},randomUUID());
  for(const kind of ['纸样完成','唛架完成'] as const)await completeBulkRangeFixture(f.db,f.people['pattern-room-worker']!,ready.id,next.preparationId!,kind);
  await finishWarehousePreshrink(ready,next);
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  for(const cut of (await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows)await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
  const result=await new SlaOrderService(f.db).read(f.root,ready.id);expect(result.status).toBe('planned');if(result.status!=='planned')throw Error('TEST expected original SLA plan');
  const own=result.evaluationPlan.nodes.filter(node=>node.parameterKey==='warehouse_preshrink'&&node.applicable==='yes'&&node.countsProgress);expect(own).toHaveLength(1);
  expect(own[0]!.id).toBe('warehouse_preshrink:'+next.preparationId);expect(result.facts[own[0]!.id]).toEqual(result.facts.warehouse_preshrink);expect(result.facts[own[0]!.id]?.businessCompleted).toBe(true);
  expect(result.nodes.find(node=>node.id===own[0]!.id)).toMatchObject({actualEnd:result.facts.warehouse_preshrink!.completedAt,status:expect.stringMatching(/^completed_/)});
  expect(result.evaluationPlan.nodes.find(node=>node.id==='bulk_cutting')!.dependsOn).toContain(own[0]!.id);expect(result.evaluationPlan.nodes.find(node=>node.id==='bulk_cutting')!.dependsOn).not.toContain('warehouse_preshrink');
  const journey=await new DigitalJourneyQuery(f.db).read(f.root,ready.id),node=journey.stages.flatMap(stage=>stage.nodes).find(node=>node.current&&node.key==='warehouse_preshrink')!;
  expect(node.timing).toMatchObject({id:own[0]!.id,actualEnd:result.facts.warehouse_preshrink!.completedAt});expect(journey.supervision!.nodes.filter(node=>node.id.startsWith('warehouse_preshrink'))).toHaveLength(1);
 });
 it('enforces zero versus eight on the selected return and continues five plus seven counted pieces from the original overview',async()=>{
  const f=h.f,warehouse=f.people.warehouse!,qc=f.people.qc!,owner=f.people.owner!,maker=f.people['pattern-room-worker']!;
  await f.access.ensureOrganizationPolicy();
  const binding=(await f.db.query("SELECT user_id FROM business_module_owner_bindings WHERE member_key='wu_yunfeng'")).rows[0];
  const approver=binding?{id:binding.user_id as string}:await h.dedicated('owner_group','TEST scoped release approvals');
  if(!binding)await new MemberModuleBindingService(f.db).run(f.root.actorId,{li_zhonghao:owner.actorId,wu_yunfeng:approver.id,li_junyue:f.root.actorId},true);
  const standard={minutes:120,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
  const specialCraft=await new SpecialCraftLibraryService(f.db).save(f.root,{id:null,expectedVersion:0,
   definition:{name:'TEST same PO separate releases',enabled:true,development:standard,bulk:standard}},randomUUID());
  const step={craftKind:'special' as const,sequence:1,specialCraft},craftSupplierId=await createCraftSupplier(f);
  const ready=await f.bulkReady('特殊工艺',undefined,1,f.sourcing,{quantity:20,craftSteps:[step],
   craftOffers:{['craft:'+craftStepIdentity(step)]:{supplierId:craftSupplierId,quantity:'20',unitPrice:'2'}}});
  const quotes=new DigitalQuotationService(f.db,true),resource={kind:'order' as const,id:ready.id};
  const quote=(await f.db.query<{assembly:QuotationAssembly}>('SELECT assembly FROM digital_quotation_documents WHERE production_order_id=$1',[ready.id])).rows[0]!;
  const matching=Object.entries(quote.assembly.rows).filter(([,ref])=>ref.kind==='craft'&&ref.stage==='bulk'&&
   ref.sourceRef==='craft:bulk:'+craftStepIdentity(step)&&ref.craftRef?.libraryVersion===specialCraft.version);
  expect(matching).toHaveLength(1);
  const rowId=matching[0]![0];
  await expect(quotes.readSecondaryCraft(maker,resource,rowId)).resolves.toMatchObject({state:'approved',canEdit:false,supplier:{supplierId:craftSupplierId}});
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const cutting=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0]!;
  await ready.cutting.record(cutter,cutting.cutting_order_id,{pieceCount:1,actualCutCount:20,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db,readQualityWarehouseCraftOccupation),tasks=new DigitalProductionTaskService(f.db);
  const initial=await flow.read(f.root,ready.id),lineId=initial.lines[0]!.lineId,stepRef=initial.craftSteps![0]!.stepId;
  const movement=initial.tasks.find(task=>task.stepRef===stepRef&&task.taskKind==='process_logistics')!,
   check=initial.tasks.find(task=>task.stepRef===stepRef&&task.taskKind==='bulk_qc')!;
  await tasks.reassign(f.root,check.taskId,qc.actorId,randomUUID());
  const hand=async(kind:'send'|'return',previous:string|null,quantity:number)=>{
   const current=await flow.read(f.root,ready.id);
   const saved=await flow.warehouseCraftMotion(warehouse,ready.id,{expectedRevision:current.revision,preparationId:ready.preparationId,taskId:movement.taskId,
    stepRef,factoryId:craftSupplierId,kind,sourceFactId:previous,lines:[{lineId,quantity}],occurredAt:businessNow().toISOString(),note:'TEST true exact physical handoff'},randomUUID());
   return saved.facts.filter(row=>row.kind===(kind==='send'?'工艺发出':'工艺回仓')).at(-1)!.factId;
  };
  const issued=await hand('send',null,20),eight=await hand('return',issued,8),twelve=await hand('return',issued,12);
  const whole={expectedRevision:(await flow.read(qc,ready.id)).revision,stepRef,returnFactId:eight,checks:[{lineId,result:'合格' as const,problem:'',treatment:'',attachmentIds:[]}],note:'TEST whole eight retain legacy behavior'};
  await flow.qc(qc,ready.id,whole,randomUUID());
  const path=(action:string)=>`/ui/digital-production?factory=${ready.id}&factoryAction=${action}`;
  const api=`${h.base}/api/digital-production/orders/${ready.id}/factory-flow`;
  const send=await h.open(warehouse.actorId,1165,{},path('dispatch')),other=await h.open(warehouse.actorId,1165,{},path('dispatch'));
  const quality=await h.open(qc.actorId,1165,{},'/ui/digital-production?workspace=quality&kind=craft');
  const dispatch=(tab:typeof send,key:string,data:Record<string,unknown>)=>tab.context.request.post(api+'/dispatch',{headers:{'idempotency-key':key},data});
  const counts=async()=>(await flow.read(f.root,ready.id)).facts.filter(row=>row.kind==='仓库实际发厂');
  try{
   const select=send.page.locator('#factory-dispatch select').filter({has:send.page.locator(`option[value="${twelve}"]`)}),group=send.page.getByRole('group',{name:'仓库实际发厂',exact:true});
   const input=group.locator(`input[name="quantity:${lineId}"]`),confirm=group.getByRole('button',{name:'保存本批实际发厂',exact:true});
   await select.selectOption(twelve);
   await group.getByText('本批尚无经质检放行的可发片数',{exact:true}).waitFor();
   expect(await confirm.isDisabled()).toBe(true);
   const state=await flow.read(warehouse,ready.id),payload={expectedRevision:state.revision,supplierId:f.supplierId,note:'TEST zero cannot send'};
   expect((await dispatch(other,randomUUID(),{...payload,returnFactId:twelve,lines:[{lineId,quantity:1}]})).status()).toBe(409);
   expect(await counts()).toHaveLength(0);
   await select.selectOption(eight);
   await group.getByText(/可办 8$/).waitFor();
   expect(await confirm.isDisabled()).toBe(true);
   await input.fill('9');expect(await confirm.isDisabled()).toBe(true);
   await input.fill('8');expect(await confirm.isEnabled()).toBe(true);
   let racingResult:number|undefined;
   await send.page.route(api+'/dispatch',async route=>{
    const [real,racing]=await Promise.all([route.fetch(),dispatch(other,randomUUID(),route.request().postDataJSON())]);
    racingResult=racing.status();
    await route.fulfill({response:real});
   },{times:1});
   const [browser]=await Promise.all([send.page.waitForResponse(r=>r.url()===api+'/dispatch'&&r.request().method()==='POST'),confirm.click()]);
   expect([browser.status(),racingResult].sort()).toEqual([200,409]);
   expect(await counts()).toEqual([expect.objectContaining({payload:expect.objectContaining({returnFactId:eight,supplierId:f.supplierId,lines:[{lineId,quantity:8}]})})]);
   await quality.page.locator(`a[href*="qualityReturn=${twelve}"]`).filter({hasText:'办理本批检查'}).click();
   const q=quality.page.getByRole('region',{name:'本批原工艺检查',exact:true});
   await q.getByRole('textbox',{name:'本次实际检查片数',exact:true}).fill('5');
   await q.getByRole('textbox',{name:'本次实际合格片数',exact:true}).fill('5');
   const [first]=await Promise.all([quality.page.waitForResponse(r=>r.url()===api+'/qc'&&r.request().method()==='POST'),q.getByRole('button',{name:'保存本批检查',exact:true}).click()]);
   expect(first.status(),await first.text()).toBe(200);
   const partial=await first.json();
   await quality.page.goto(h.base+path('qc'));
   const qcGroup=quality.page.getByRole('group',{name:'本批检查与放行',exact:true});
   await quality.page.locator('#factory-qc select').filter({has:quality.page.locator(`option[value="${twelve}"]`)}).selectOption(twelve);
   await qcGroup.getByText('本批已检 5 片 · 本次最多可检 7 片',{exact:true}).waitFor();
   expect(await qcGroup.getByRole('combobox',{name:'检查结论',exact:true}).count()).toBe(0);
   const direct=(data:Record<string,unknown>)=>quality.context.request.post(api+'/qc',{headers:{'idempotency-key':randomUUID()},data});
   const countedCheck={lineId,result:'合格',problem:'',treatment:'',attachmentIds:[]};
   const checkRequest={expectedRevision:partial.revision,stepRef,returnFactId:twelve,note:''};
   expect((await direct({...checkRequest,checks:[countedCheck]})).status()).toBe(409);
   expect((await direct({...checkRequest,checks:[{...countedCheck,quantityScope:{inspectedQuantity:8,qualifiedQuantity:8,problemQuantity:0,unit:'片'}}]})).status()).toBe(409);
   const total=qcGroup.getByRole('textbox',{name:'本次实际检查片数',exact:true}),qualified=qcGroup.getByRole('textbox',{name:'本次实际合格片数',exact:true});
   await total.fill('8');await qualified.fill('8');
   const button=qcGroup.getByRole('button',{name:'保存本批检查',exact:true});
   await button.click();await qcGroup.getByRole('alert').getByText(/请填写本批检查和合格片数。有问题请说明。/).waitFor();
   await total.fill('7');await qualified.fill('7');
   const [approved]=await Promise.all([quality.page.waitForResponse(r=>r.url()===api+'/qc'&&r.request().method()==='POST'),button.click()]);
   expect(approved.status(),await approved.text()).toBe(200);
   expect(approved.request().postDataJSON()).toMatchObject({stepRef,returnFactId:twelve,checks:[{lineId,quantityScope:{inspectedQuantity:7,qualifiedQuantity:7,problemQuantity:0}}]});
   const repeated=await quality.context.request.post(api+'/qc',{headers:{'idempotency-key':approved.request().headers()['idempotency-key']!},data:approved.request().postDataJSON()});
   expect(repeated.status()).toBe(200);
   const read=await flow.read(qc,ready.id);
   expect(read.checks.filter(row=>row.returnFactId===twelve).map(row=>row.quantityScope?.inspectedQuantity)).toEqual([5,7]);
   await qcGroup.getByText('本批已检 12 片 · 已检完',{exact:true}).waitFor();
   await send.page.reload();await select.selectOption(twelve);await group.getByText(/可办 12$/).waitFor();
   await input.fill('12');
   const [last]=await Promise.all([send.page.waitForResponse(r=>r.url()===api+'/dispatch'&&r.request().method()==='POST'),confirm.click()]);
   expect(last.status(),await last.text()).toBe(200);
   expect((await counts()).map(row=>row.payload)).toEqual([eight,twelve].map((returnFactId,index)=>expect.objectContaining({returnFactId,stepRef,supplierId:f.supplierId,lines:[{lineId,quantity:index?12:8}]})));
  }finally{await Promise.all([send.close(),other.close(),quality.close()]);}
 },150_000);

 const splitFixture=async()=>{
  const f=h.f,cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const ready=await f.bulkReady('印绣花',undefined,2,f.sourcing,{legacyCaseBeforeCostReview:true,poQuantities:[40,60],poColors:['黑','蓝'],
   craftSteps:[{craftKind:'printing',sequence:1},{craftKind:'embroidery',sequence:2}]});
  const cuts=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[ready.caseId])).rows;
  for(const [index,cut] of cuts.entries())
   await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:[40,60][index]!,attachmentIds:[await f.image(cutter)]},randomUUID());
  const designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true);
  const read=()=>forms.readDocument(designer,ready.sourceId,undefined,true);
  return {ready,designer,forms,read};
 };
 it('S09 actual designer selects one PO to cancel without clearing the black production craft',async()=>{
  const {ready,designer,read}=await splitFixture();
  const entry=await read(),[black,blue]=entry.productionChange!.lines;
  expect(renderToStaticMarkup(createElement(ProductionTrials,{sheet:entry,changed:()=>{}}))).toContain('取消工艺');
  const tab=await h.open(designer.actorId,1230,{},'/ui/digital-production?workspace=designer&section=workspace&development='+ready.sourceId);
  try{
   const panel=tab.page.getByRole('region',{name:'订单生产信息增减',exact:true});
   await panel.locator('summary').first().click();
   await panel.locator('.production-amend-row').filter({hasText:'印花 · 生产使用中'}).getByRole('button',{name:'取消工艺'}).click();
   const choices=panel.getByRole('group',{name:'取消范围'});
   await choices.waitFor({timeout:5000});
   await choices.getByRole('checkbox',{name:/黑 40 件/}).uncheck();
   expect(await choices.getByRole('checkbox',{name:/蓝 60 件/}).isChecked()).toBe(true);
   const response=tab.page.waitForResponse(r=>r.url().endsWith('/development/production-craft')&&r.request().method()==='PUT');
   await panel.getByRole('button',{name:'确认取消工艺'}).click();
   const saved=await response;
   expect(saved.status(),await saved.text()).toBe(200);
   expect(saved.request().postDataJSON().lineIds).toEqual([blue!.lineId]);
   const after=await read();
   expect(after.productionChange!.craftRanges!.printing!.lines).toEqual([black]);
   expect(after.productionChange!.craftRanges!.embroidery).toBeUndefined();
  }finally{await tab.context.close();}
 });
 it('S09 actual logistics starts blue at embroidery while a true predecessor is still mandatory for black',async()=>{
  const {ready,designer,forms,read}=await splitFixture(),entry=await read();
  const f=h.f,{lines,preview}=entry.productionChange!,[black,blue]=lines;
  await forms.changeProductionCraft(designer,ready.sourceId,{action:'取消工艺',lines,preview,roundNumber:1,
   expectedDocumentVersion:entry.version,stepKey:'printing',lineIds:[blue!.lineId]},randomUUID());
  const flow=new FactoryFlowService(f.db,readQualityWarehouseCraftOccupation),tasks=new DigitalProductionTaskService(f.db);
  const user=f.people['embroidery-washing-merchandiser']!,state=await flow.read(f.root,ready.id),last=state.craftSteps![1]!;
  const task=state.tasks.find(t=>t.stepRef===last.stepId&&t.taskKind==='process_logistics')!;
  await tasks.reassign(f.root,task.taskId,user.actorId,randomUUID());
  const sheet=await flow.read(user,ready.id);
  const markup=renderToStaticMarkup(createElement(FactoryBatchPanel,{sheet,busy:false,paused:false,action:'logistics',fixedStepRef:last.stepId,
   save:async()=>{},photos:{upload:async()=>{},images:{},previews:{},failedUploads:{},uploading:{},uploadErrors:{},invalidPhotos:{},removePendingPhoto:()=>{},clearFailed:()=>{}}}));
  expect(markup).toContain('可发 60');
  const tab=await h.open(user.actorId,1165,{},'/ui/digital-production?factory='+ready.id+'&factoryAction=logistics');
  try{
   const {page}=tab;
   await page.getByLabel('办理工艺',{exact:true}).selectOption(last.stepId);
   const region=page.getByRole('group',{name:'工艺收发',exact:true});
   const save=region.getByRole('button',{name:'保存工艺记录',exact:true});
   await save.waitFor();
   expect(await save.isEnabled()).toBe(true);
   expect(await region.locator('input[name="quantity:'+black!.lineId+'"]').getAttribute('max')).toBe('0');
   await region.locator('input[name="quantity:'+blue!.lineId+'"]').fill('60');
   await region.getByLabel('工艺供应厂',{exact:true}).fill('TEST blue embroidery');
   expect(await region.getByLabel('实际时间（北京时间）',{exact:true}).count()).toBe(0);
   const response=page.waitForResponse(r=>r.url().endsWith('/factory-flow/logistics')&&r.request().method()==='POST');
   await save.click();
   const result=await response;
   expect(result.status(),await result.text()).toBe(200);
   expect(result.request().postDataJSON()).toMatchObject({stepRef:last.stepId,lines:[{lineId:blue!.lineId,quantity:60}]});
   const sent=(await flow.read(f.root,ready.id)).facts.filter(row=>row.kind==='工艺发出');
   expect(sent).toHaveLength(1);
   expect(sent[0]!.payload.lines).toEqual([{lineId:blue!.lineId,quantity:60}]);
  }finally{await tab.context.close();}
 });
 it('scopes original logistics and QC to the selected step and rejects a foreign or stale assignee',async()=>{
  const f=h.f,cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const ready=await f.bulkReady('印绣花',undefined,1,f.sourcing,{quantity:12,craftSteps:[{craftKind:'printing',sequence:1},{craftKind:'embroidery',sequence:2}]});
  const cutting=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0]!;
  await ready.cutting.record(cutter,cutting.cutting_order_id,{pieceCount:1,actualCutCount:12,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db,readQualityWarehouseCraftOccupation),taskService=new DigitalProductionTaskService(f.db);
  const state=await flow.read(f.root,ready.id),[first,second]=state.craftSteps!,lineId=state.lines[0]!.lineId;
  const logisticsA=f.people['embroidery-washing-merchandiser']!;
  const logisticsRole='embroidery_washing_merchandiser',originalRole=(await f.db.query('SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code=$2 AND revoked_at IS NULL',[logisticsA.actorId,logisticsRole])).rows[0]!.assignment_id as string;
  // This established policy allows just one active logistics role. Use
  // the actual personnel transfer, never disable the singleton protection.
  let logisticsB:Awaited<ReturnType<typeof h.dedicated>>|undefined;
  const qcA=f.people.qc!,qcB=await h.dedicated('quality_control');
  const stepTask=(stepRef:string,kind:string)=>state.tasks.find(task=>task.stepRef===stepRef&&task.taskKind===kind)!;
  const logA=stepTask(first!.stepId,'process_logistics'),logB=stepTask(second!.stepId,'process_logistics');
  const checkA=stepTask(first!.stepId,'bulk_qc'),checkB=stepTask(second!.stepId,'bulk_qc');
  for(const [task,assigned] of [[logA.taskId,logisticsA.actorId],[checkA.taskId,qcA.actorId],[checkB.taskId,qcB.id]] as const)
   await taskService.reassign(f.root,task,assigned,randomUUID());
  const path=(action:string)=>`/ui/digital-production?factory=${ready.id}&factoryAction=${action}`;
  const api=`${h.base}/api/digital-production/orders/${ready.id}/factory-flow`;
  const a=await h.open(logisticsA.actorId,1165,{},path('logistics'));
  let nextTab:typeof a|undefined;
  const qa=await h.open(qcA.actorId,1165,{},path('qc')),qb=await h.open(qcB.id,1165,{},path('qc'));
  const post=(tab:typeof a,suffix:string,data:Record<string,unknown>)=>tab.context.request.post(api+suffix,{headers:{'idempotency-key':randomUUID()},data});
  const selector=(tab:typeof a)=>tab.page.getByRole('combobox',{name:'办理工艺',exact:true});
  const saveMovement=async(tab:typeof a,stepRef:string,kind:'工艺发出'|'工艺回仓',prior?:string)=>{
   const region=tab.page.getByRole('group',{name:'工艺收发',exact:true});
   await region.getByRole('group',{name:'操作',exact:true}).waitFor({timeout:10000});
   expect(await region.getByRole('group',{name:'操作',exact:true}).getByRole('button').allTextContents()).toEqual(['工艺发出','工艺回仓','工艺沟通']);
   await region.getByRole('button',{name:kind,exact:true}).click();
   if(prior)await region.locator('select').filter({has:tab.page.locator(`option[value="${prior}"]`)}).selectOption(prior);
   await region.locator(`input[name="quantity:${lineId}"]`).fill('12');
   if(kind==='工艺发出')await region.getByLabel('工艺供应厂',{exact:true}).fill('TEST original craft factory');
   else expect(await region.innerText()).toContain('TEST original craft factory');
   expect(await region.getByLabel('实际时间（北京时间）',{exact:true}).count()).toBe(0);
   if(kind==='工艺发出'){
    for(const width of [1165,390]){
     await tab.page.setViewportSize({width,height:850});
     await region.getByLabel('工艺供应厂',{exact:true}).scrollIntoViewIfNeeded();
     expect(await tab.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
     await tab.page.screenshot({path:join(h.evidence,'pr11-craft-'+width+'.png')});
    }
    await tab.page.setViewportSize({width:1165,height:850});
   }
   const response=tab.page.waitForResponse(r=>r.url()===api+'/logistics'&&r.request().method()==='POST');
   await region.getByRole('button',{name:'保存工艺记录',exact:true}).click();
   const saved=await response;expect(saved.status(),await saved.text()).toBe(200);
   expect(saved.request().postDataJSON()).toMatchObject({stepRef,kind,lines:[{lineId,quantity:12}]});
   return (await saved.json()).facts.filter((fact:{kind:string})=>fact.kind===kind).at(-1);
  };
  const saveCheck=async(tab:typeof qa,stepRef:string,returned:string)=>{
   const panel=tab.page.getByRole('group',{name:'本批检查与放行',exact:true});
   await panel.getByRole('combobox',{name:/^检查结论/}).selectOption('合格');
   const response=tab.page.waitForResponse(r=>r.url()===api+'/qc'&&r.request().method()==='POST');
   await panel.getByRole('button',{name:'保存本批检查',exact:true}).click();
   const saved=await response;expect(saved.status(),await saved.text()).toBe(200);
   expect(saved.request().postDataJSON()).toMatchObject({stepRef,returnFactId:returned,checks:[{lineId,result:'合格'}]});
  };
  try{
   await selector(a).selectOption(second!.stepId);
   await a.page.getByText('当前派工不允许办理本道工艺收发，可查看原记录。',{exact:true}).waitFor();
   expect(await a.page.getByRole('button',{name:'保存工艺记录',exact:true}).count()).toBe(0);
   const movement={expectedRevision:state.revision,kind:'工艺沟通',occurredAt:businessNow().toISOString(),supplier:'',note:'TEST wrong fixed step'};
   expect((await post(a,'/logistics',{...movement,stepRef:second!.stepId})).status()).toBe(403);
   expect((await post(a,'/logistics',movement)).status()).toBe(409);
   expect((await flow.read(f.root,ready.id)).facts).toHaveLength(0);
   await a.page.goto(h.base+`/ui/digital-production?task=${logA.taskId}`);
   await a.page.getByRole('link',{name:'打开裁后工艺、QC与发厂办理'}).click();
   await a.page.getByRole('group',{name:'工艺收发',exact:true}).waitFor();
   expect(new URL(a.page.url()).searchParams.get('factoryStep')).toBe(first!.stepId);
   expect(await selector(a).count()).toBe(0);
   await a.page.getByRole('link',{name:'查看原实裁与产前事实',exact:true}).click();
   await expect.poll(()=>new URL(a.page.url()).searchParams.get('bulk')).toBe(ready.id);
   const back=new URL(new URL(a.page.url()).searchParams.get('returnTo')!,a.page.url());
   expect(back.searchParams.get('factoryStep')).toBe(first!.stepId);
   expect(back.searchParams.get('factoryTask')).toBe(logA.taskId);
   await a.page.getByRole('button',{name:'返回',exact:true}).click();
   await expect.poll(()=>new URL(a.page.url()).searchParams.get('factoryTask')).toBe(logA.taskId);
   expect(new URL(a.page.url()).searchParams.get('factoryStep')).toBe(first!.stepId);
   expect(await selector(a).count()).toBe(0);
   await saveMovement(a,first!.stepId,'工艺发出');
   const returnedA=await saveMovement(a,first!.stepId,'工艺回仓');
   await qa.page.reload();
   await selector(qa).selectOption(second!.stepId);
   await qa.page.getByText('当前派工不允许办理本道工艺检查，可查看原记录。',{exact:true}).waitFor();
   expect(await qa.page.getByRole('button',{name:'保存本批检查',exact:true}).count()).toBe(0);
   const present=await flow.read(f.root,ready.id);
   expect((await post(qa,'/qc',{expectedRevision:present.revision,stepRef:second!.stepId,returnFactId:returnedA.factId,checks:[{lineId,result:'合格'}]})).status()).toBe(403);
   await selector(qa).selectOption(first!.stepId);
   await saveCheck(qa,first!.stepId,returnedA.factId);
   await taskService.reassign(f.root,logB.taskId,logisticsA.actorId,randomUUID());
   const oldRevision=(await flow.read(f.root,ready.id)).revision;
   await f.access.revokeRole(h.admin,originalRole,'TEST original user transferred away from logistics');
   logisticsB=await h.dedicated(logisticsRole,'TEST next authorized craft merchandiser');
   await taskService.reassign(f.root,logB.taskId,logisticsB.id,randomUUID());
   expect([401,403,404]).toContain((await post(a,'/logistics',{...movement,expectedRevision:oldRevision,stepRef:second!.stepId})).status());
   expect((await flow.read(f.root,ready.id)).facts.filter(row=>row.payload.stepRef===second!.stepId)).toHaveLength(0);
   const b=nextTab=await h.open(logisticsB.id,1165,{},path('logistics'));
   await selector(b).selectOption(second!.stepId);
   await saveMovement(b,second!.stepId,'工艺发出',returnedA.factId);
   const returnedB=await saveMovement(b,second!.stepId,'工艺回仓');
   await qb.page.reload();
   await selector(qb).selectOption(second!.stepId);
   await saveCheck(qb,second!.stepId,returnedB.factId);
   expect((await flow.read(f.root,ready.id)).checks.map(row=>row.returnFactId)).toEqual([returnedA.factId,returnedB.factId]);
   const wrong=await qa.context.request.get(api);
   const snapshot=await wrong.json();
   expect(snapshot.craftPermissions).toEqual([{stepRef:first!.stepId,canLogistics:false,canQc:true},{stepRef:second!.stepId,canLogistics:false,canQc:false}]);
  }finally{
   await Promise.all([a.close(),nextTab?.close(),qa.close(),qb.close()]);
   if(logisticsB){
    await f.access.revokeRole(h.admin,logisticsB.assignmentId,'TEST restore fixture logistics role');
    await f.access.assignRole(h.admin,{userId:logisticsA.actorId,roleCode:logisticsRole,reason:'TEST restore fixture logistics role'});
   }
  }
 });

 it.each(['无','印花'] as const)('按岗位实裁未逐单指定师傅，末笔 PO 只交接一次，裁后工艺 %s',async craft=>{
  const f=h.f,cutter=f.people['cutting-worker']!,warehouse=f.people.warehouse!;
  const ready=await f.bulkReady(craft,undefined,2,f.sourcing,{teamCutting:true,poQuantities:[40,60],poColors:['黑','蓝']});
  const orders=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[ready.caseId])).rows;
  const flow=new FactoryFlowService(f.db);
  const counts=async()=> (await f.db.query(`SELECT
   (SELECT count(*)::int FROM digital_bulk_cutting_completions WHERE production_order_id=$1 AND completed_by=$2) AS completions,
   (SELECT count(*)::int FROM digital_production_task_events WHERE resource_id=$1 AND event_kind='cutting_scope_completed') AS scopes,
   (SELECT count(*)::int FROM digital_production_task_access WHERE production_order_id=$1 AND task_kind='warehouse_dispatch') AS dispatches`,
   [ready.id,cutter.actorId])).rows[0];
  expect(orders).toHaveLength(2);
  const steps=craft==='无'?[0,1]:[1,0];
  for(const [position,index] of steps.entries()){
   const id=orders[index].cutting_order_id,quantity=index===0?40:60;
   const tab=await h.open(cutter.actorId,1165,{},'/ui/cutting');
   try{
    const page=tab.page,photo=await routeIsolatedQualityPhotos(tab.context,f.storage);
    await page.locator('a[href*="/cutting/orders/'+id+'"]').click({timeout:10000});
    await page.getByLabel(/士啤片/).first().fill('1');
    await page.getByLabel(/实裁数/).first().fill(String(quantity));
    await page.locator('input[type=file]').setInputFiles(photo);
    const [saved]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/cutting/orders/'+id+'/records')),
     page.getByRole('button',{name:'提交登记',exact:true}).click()]);
    expect(saved.status(),saved.ok()?'':await saved.text()).toBe(201);
    const replay=await tab.context.request.fetch(saved.request());
    expect(replay.status()).toBe(201);
    expect(replay.headers()['idempotency-replayed']).toBe('true');
    const row=(await f.db.query('SELECT actual_cut_count::int,recorded_by,cardinality(attachment_ids) AS photos FROM cutting_records WHERE cutting_order_id=$1',[id])).rows;
    expect(row).toEqual([{actual_cut_count:quantity,recorded_by:cutter.actorId,photos:1}]);
    expect(await counts()).toEqual({completions:position,scopes:position+1,dispatches:position});
   }finally{await tab.close();}
  }
  // Completing the physical cuts does not give the cutter order-level access.
  await expect(flow.read(cutter,ready.id)).rejects.toMatchObject({statusCode:404});
  const state=await flow.read(warehouse,ready.id);
  expect(state.tasks.filter(t=>t.taskKind==='warehouse_dispatch')).toHaveLength(1);
  if(craft!=='无'){
   // Warehouse permissions intentionally exclude the handoffs to other roles.
   const tasks=await f.db.query(`SELECT task_kind FROM digital_production_task_access
    WHERE production_order_id=$1 AND task_kind IN ('process_logistics','bulk_qc') ORDER BY task_kind`,[ready.id]);
   expect(tasks.rows).toEqual([{task_kind:'bulk_qc'},{task_kind:'process_logistics'}]);
   expect(state.canPartialDispatch).toBe(false);
   return;
  }
  const tab=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(state.lines[0]!.poNumber!));
  try{
   const page=tab.page;
   await page.getByRole('button',{name:/打开订单/}).press('Enter');
   await page.getByRole('link',{name:'寄料',exact:true}).click();
   const work=page.getByRole('region',{name:'仓库实际发厂',exact:true});
   for(const line of state.lines)await work.locator('input[name="quantity:'+line.lineId+'"]').fill(line.color==='黑'?'40':'60');
   const [saved]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/factory-flow/dispatch')),
    page.getByRole('button',{name:'保存裁片寄出',exact:true}).click()]);
   expect(saved.status(),saved.ok()?'':await saved.text()).toBe(200);
   const after=await flow.read(ready.primary,ready.id);
   expect(after.batchTotals?.map(row=>row.sent)).toEqual([40,60]);
   expect(after.tasks.some(t=>t.taskKind==='factory_production_qc')).toBe(true);
  }finally{await tab.close();}
 });
 it('posts a real partial dispatch from the assigned warehouse task and reads the same fact from the original factory page',async()=>{
  const f=h.f,warehouse=f.people.warehouse!,ready=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:10});
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0];
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
  const original=await new FactoryFlowService(f.db).read(warehouse,ready.id),task=original.tasks.find(row=>row.taskKind==='warehouse_dispatch')!;
  const style=task.identity!.designStyleNo!;
  const tab=await h.open(warehouse.actorId,1165,{},`/ui/digital-production?workspace=warehouse&tab=dispatch&search=${encodeURIComponent(style)}`);
  try{
   const queue=tab.page.getByRole('region',{name:'待发料及发厂',exact:true}),open=queue.getByRole('link',{name:'进入原任务',exact:true});
   expect(new URL((await open.getAttribute('href'))!,tab.page.url()).searchParams.get('task')).toBe(task.taskId);
   await open.click();
   const work=tab.page.getByRole('region',{name:'仓库实际发厂',exact:true});await work.waitFor();
   expect(await work.getByRole('button',{name:/保存本批检查|保存工艺记录/}).count()).toBe(0);
   await work.locator(`input[name="quantity:${original.lines[0]!.lineId}"]`).fill('4');
   await work.getByRole('textbox',{name:'发厂说明',exact:true}).fill('TEST original warehouse first 4 pieces');
   const result=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/orders/${ready.id}/factory-flow/dispatch`));
   await work.getByRole('button',{name:'保存本批实际发厂',exact:true}).click();
   const response=await result;expect(response.status(),await response.text()).toBe(200);
   const repeated=await tab.page.request.fetch(response.request());
   expect(repeated.status(),(await repeated.text()).slice(0,180)).toBe(response.status());
   expect(response.request().postDataJSON()).toMatchObject({lines:[{lineId:original.lines[0]!.lineId,quantity:4}],supplierId:f.supplierId});
   await work.getByText(/裁片已发 4 \/ 应发 10/).waitFor();
   await work.getByRole('button',{name:'返回来源',exact:true}).click();
   await open.waitFor();expect(new URL(tab.page.url()).searchParams.get('search')).toBe(style);
   await tab.page.goto(`${h.base}/ui/digital-production?factory=${ready.id}&factoryAction=dispatch`);
   await tab.page.getByText(/裁片已发 4 \/ 应发 10/).waitFor();
   expect((await f.db.query("SELECT count(*)::int AS total FROM digital_factory_facts WHERE preparation_id=$1 AND kind='仓库实际发厂'",[original.preparationId])).rows[0].total).toBe(1);
   await tab.page.goto(`${h.base}/ui/digital-production?factory=${ready.id}`);
   const details=tab.page.getByRole('region',{name:'工厂流程资料',exact:true});
   await details.getByText(/已发 4 \/ 10 件/).waitFor({timeout:30000});
   expect(await details.innerText()).not.toContain('尚未实际发厂');
   const orders=h.base+'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(style);
   await tab.page.goto(orders);
   const card=tab.page.getByRole('button',{name:/打开订单/});
   await card.waitFor();expect(await card.count()).toBe(1);
   const shipping=tab.page.getByRole('link',{name:'寄料',exact:true});
   expect(new URL((await shipping.getAttribute('href'))!,tab.page.url()).searchParams.get('bulk')).toBe(ready.id);
   await tab.page.goto(orders+'&tab=dispatch');
   await open.click();
   await work.locator(`input[name="quantity:${original.lines[0]!.lineId}"]`).fill('6');
   await work.getByRole('textbox',{name:'发厂说明',exact:true}).fill('TEST warehouse final 6 pieces');
   const last=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/orders/${ready.id}/factory-flow/dispatch`));
   await work.getByRole('button',{name:'保存本批实际发厂',exact:true}).click();
   const saved=await last;expect(saved.status(),await saved.text()).toBe(200);
   const service=new ProductionReadinessService(f.db),query={page:1,search:style};
   const openOrders=await service.warehouseOrders(warehouse,{...query,status:'open'});
   const completed=await service.warehouseOrders(warehouse,{...query,status:'completed'});
   console.log('原仓管裁片发厂4+6',JSON.stringify({id:ready.id,openOrders,completed,
    balances:(await service.warehouseReceiptWork(warehouse,{kind:'order',id:ready.id})).map(item=>({material:item.name,balance:item.balance})),
    tasks:(await f.db.query("SELECT a.task_kind,t.task_id,t.state FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.production_order_id=$1 AND a.task_kind IN ('warehouse_dispatch','warehouse_preshrink')",[ready.id])).rows}));
   expect(openOrders.items.some(item=>item.resource.id===ready.id)).toBe(false);
   expect(completed.items.filter(item=>item.resource.id===ready.id)).toHaveLength(1);
   await tab.page.goto(orders);
   await tab.page.getByText('没有符合条件的订单。',{exact:true}).waitFor();
   await tab.page.getByRole('button',{name:'已完成',exact:true}).click();
   await tab.page.getByRole('searchbox',{name:'搜索订单、PO 或物料'}).fill(style);
   await tab.page.getByRole('button',{name:'搜索',exact:true}).click();
   await card.waitFor();expect(await card.count()).toBe(1);
   expect(new URL((await shipping.getAttribute('href'))!,tab.page.url()).searchParams.get('bulk')).toBe(ready.id);
  }finally{await tab.close();}
 });
 it('025 requires each actual PO receipt for whole pattern and marker completion',async()=>{
  const h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-split-print-')),{throughVersion:beforeAdvancePurchases,fullApp:true,cutting:true,
   workbenchNumberedCreation:true,orderTimeFlow:true,merchandiserWorkbench:true});
  configureTimelineAdoption(h.f.db,'fixed_v2');
  try{
  const f=h.f,p=await warehouseOriginalIssueFixture(f,{legacyPoHandover:true,splitPrint:true}),{id,preparation,warehouse,resource}=p;
  const worker=f.people['pattern-room-worker']!;
  const receive=async(index:number)=>f.runtime.run(p.scene,f.root,async()=>{
   const item=(await preparation.warehouseReceiptWork(warehouse,resource)).filter(row=>row.kind==='accessories_ready')
    .sort((a,b)=>Number(a.productionRequired!.quantity)-Number(b.productionRequired!.quantity))[index]!;
   const quantity=index?'120':'80';
   expect(item.productionRequired).toEqual({unit:'粒',quantity});
   await preparation.recordWarehouseReceiptBatch(warehouse,resource,{...p.originalBatch(item),quantity},randomUUID());
  });
  await receive(0);
  const check=async(kind:'纸样完成'|'唛架完成',allow:boolean)=>{
   const path=allow?'/ui/digital-production?task='+task.taskId:'/ui/digital-production?bulk='+id;
   const tab=await h.open(worker.actorId,1165,{},path);
   try{
    const page=tab.page;
    const form=page.locator('.preparation-range-action');
    if(allow){
     await form.getByRole('button',{name:kind,exact:true}).click({timeout:8000});
     for(const width of [1165,390]){
      await page.setViewportSize({width,height:850});
      await form.locator('textarea').scrollIntoViewIfNeeded();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
      await page.screenshot({path:join(h.evidence,'pr11-'+kind+'-'+width+'.png')});
     }
     await page.setViewportSize({width:1165,height:850});
    }else{
     await page.getByText('登记纸样 / 唛架实际准备范围',{exact:true}).click({timeout:6000});
     await form.locator('select').selectOption({label:kind});
    }
    await form.getByLabel('本项全部适用款色均已完成，且不再欠本项物料').check();
    await form.locator('textarea').fill('TEST 两色实际准备范围');
    const reply=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/bulk-preparation/complete'));
    await form.getByRole('button',{name:'确认整单'+kind}).click();
    const response=await reply;
    if(!allow){expect(response.status()).toBe(409);expect(await response.text()).toContain('尚有辅料未备齐');}
    else expect(response.status(),response.ok()?'':await response.text()).toBe(200);
   }finally{await tab.close();}
  };
  await check('纸样完成',false);
  const before=await p.bulk.read(worker,id);
  const task=before.tasks.find(row=>row.taskKind==='bulk_pattern')!;
  const partial={preparationId:p.ready.preparationId,kind:'纸样完成' as const,expectedReadinessRevision:before.readiness!.revision,
   range:{expectedVersion:0,lineIds:before.cutting.lines.map(line=>line.lineId),complete:false,pendingMaterialIds:[p.accessory.materialId],
    note:'TEST 先准备不受影响的部分',evidenceIds:[]}};
  await p.bulk.complete(worker,id,partial,randomUUID());
  expect((await preparationSupplement(f.db,task.taskId))?.ready).toBe(false);
  await receive(1);
  const {ready,bulk,now}=p;
  expect((await preparationSupplement(f.db,task.taskId))?.ready).toBe(true);
  await expect(bulk.complete(worker,id,{...partial,range:{...partial.range,expectedVersion:1}},randomUUID())).rejects.toThrow('实际物料或技术依据已变化');
  const work=(await preparation.warehouseReceiptWork(warehouse,resource)).filter(row=>row.kind==='accessories_ready');
  expect(work.map(row=>row.productionReceiptGap)).toEqual(['0','0']);
  const line=work[0]!;
  const receiptTab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?'+new URLSearchParams({
   materialOrder:id,warehouseReceipt:'1',warehouseMaterial:line.materialId,warehouseLine:line.lineId!,warehouseKind:line.kind,warehouseScope:line.scopeRef}));
  try{
   await receiptTab.page.getByText('生产需用：'+line.productionRequired!.quantity+' 粒',{exact:true}).waitFor({timeout:8000});
   expect(await receiptTab.page.getByText(/按生产需求还差|生产欠料|生产缺量/).count()).toBe(0);
  }finally{await receiptTab.close();}
  const service=new ProductionInstructionService(f.db,true);
  const contract=async()=>(await f.db.query('SELECT sourcing_contract_document_id,sourcing_approval_snapshot_id FROM sourcing_contract_documents WHERE sourcing_case_id=$1',[ready.caseId])).rows;
  const originalContract=await contract();expect(originalContract).toHaveLength(1);
  const original=await service.read(ready.primary,id);
  let beforeCut:Parameters<typeof bulk.dispatchMaterials>[2]|undefined;
  for(const line of original.order.lines){
   const materials=(await bulk.read(warehouse,id)).materials!;
   const items=materials.items.map(item=>{
    const option=item.issueOptions!.find(row=>row.lineId===line.lineId)!;
    const quantity=option.remaining;
    return {materialId:item.id,unit:option.unit,quantity:Number(quantity),scope:{lineId:line.lineId,scopeRef:option.scopeRef,
     allocations:[{receipt:option.lots[0]!.receipt,quantity}]}};
   });
   expect(items.map(item=>item.quantity)).toEqual(line.color==='黑'?[48,80]:[72,120]);
   beforeCut={instructionVersion:materials.instructionVersion!,supplierId:f.supplierId,occurredAt:now,note:'TEST 原页面',items:items.slice(0,1)};
   await bulk.dispatchMaterials(warehouse,id,{instructionVersion:materials.instructionVersion!,supplierId:f.supplierId,occurredAt:now,
    note:'TEST 分色发料',items},randomUUID());
  }
  await check('纸样完成',true);
  await check('唛架完成',true);
  await completeBulkRangeFixture(f.db,warehouse,id,ready.preparationId,'预缩完成');
  const ids=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[ready.caseId])).rows;
  const cut=async(index:number,count:number)=>{
   const cutId=ids[index].cutting_order_id,actor=f.people['cutting-worker']!;
   const tab=await h.open(actor.actorId,1165,{},'/ui/cutting/orders/'+cutId);
   try{
    const page=tab.page,photo=await routeIsolatedQualityPhotos(tab.context,f.storage);
    await page.getByLabel(/士啤片/).first().fill('1',{timeout:8000});
    if(index===1)await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:join(h.evidence,'pr11-cut-'+index+'.png'),fullPage:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.getByLabel(/实裁数/).first().fill(String(count));
    expect(await page.getByLabel(/批实用量/).count()).toBe(0);
    await page.locator('input[type=file]').setInputFiles(photo);
    const saved=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/cutting/orders/'+cutId+'/records'));
    await page.getByRole('button',{name:'提交登记',exact:true}).click({timeout:10000});
    const result=await saved;expect(result.status(),result.ok()?'':await result.text()).toBe(201);
   }finally{await tab.close();}
  };
  const workbook=async(finished:boolean)=>{
   const tab=await h.open(ready.primary.actorId,1165,{},'/ui/digital-production?instruction='+id);
   try{
    const page=tab.page,title='查看各 PO 实裁和工艺发出数量',context=tab.context;
    if(finished)await context.route('**/instruction/attachments/*',async route=>{
    if(route.request().method()!=='GET')return route.continue();
    const response=await route.fetch({maxRedirects:0});
    expect(response.status()).toBe(302);
    const target=new URL(response.headers().location!);
    expect(target.origin).toBe('https://private.example.test');
    const key=decodeURIComponent(target.pathname.slice(1));
    expect(f.storage.signed.some(g=>g.method==='GET'&&g.objectKey===key)).toBe(true);
    await route.fulfill({status:200,contentType:f.storage.objects.get(key)!.mimeType,body:Buffer.from(f.storage.objectBytes.get(key)!)});
   });

    await page.getByText(title,{exact:true}).click({timeout:10000});
    const progress=await page.locator('details.instruction-notice').filter({hasText:title}).innerText();
    expect(progress).toContain('已裁 40 · 未裁 0');
    expect(progress).toContain(finished?'已裁 60 · 未裁 0':'已裁 0 · 未裁 60');
    if(finished){
     expect(progress).toContain('印花 已发 10，未发 50');
     await page.getByRole('button',{name:'打印 / 保存 PDF',exact:true}).click();
     const frame=page.frameLocator('iframe[title="工厂制单正式稿"]');
     await frame.locator('section[data-name]').first().waitFor({timeout:8000});
     await frame.locator('img').first().waitFor({state:'attached',timeout:7000});
     await frame.locator('img').evaluateAll(nodes=>Promise.all(nodes.map(node=>(node as HTMLImageElement).decode())));
     await context.unrouteAll({behavior:'wait'});
     expect(await frame.locator('body').innerText()).not.toMatch(/已裁|工艺发出数量|客户交期|客户到仓日|2027-04-30|通讯录|内部用表/);
    }
   }finally{await tab.close();}
  };
  await cut(0,40);await workbook(false);
  expect((await bulk.read(warehouse,id)).cutting.completed).toBe(false);
  await cut(1,60);
  const cutSheet=await bulk.read(warehouse,id,undefined,true);
  expect(cutSheet.cutting.completed).toBe(true);
  expect(cutSheet.materials!.items.some(item=>item.kind==='fabric')).toBe(false);
  expect(cutSheet.materials!.items).toHaveLength(1);
  await expect(bulk.dispatchMaterials(warehouse,id,beforeCut!,randomUUID())).rejects.toThrow('本单已裁完');
  expect((await bulk.read(warehouse,id)).materials!.history).toEqual(cutSheet.materials!.history);
  const flow=new FactoryFlowService(f.db),tasks=new DigitalProductionTaskService(f.db),logistics=f.people['embroidery-washing-merchandiser']!;
  let state=await flow.read(f.root,id);
  await tasks.reassign(f.root,state.tasks.find(t=>t.taskKind==='process_logistics')!.taskId,logistics.actorId,randomUUID());
  state=await flow.read(f.root,id);
  const motion={stepRef:state.craftSteps![0]!.stepId,supplier:'TEST 印花',note:'',lines:[{lineId:original.order.lines[1]!.lineId,quantity:10}]};
  state=await flow.logistics(logistics,id,{...motion,expectedRevision:state.revision,kind:'工艺发出'},randomUUID());
  const inFlight=await service.read(ready.primary,id);
  expect(inFlight.executionLines).toMatchObject([{cut:40,processes:[{sent:0,remaining:40}]},{cut:60,processes:[{sent:10,remaining:50}]}]);
  const sent=state.facts.at(-1)!,returnStart=businessNow().getTime();
  const returned=await flow.logistics(logistics,id,{...motion,sendFactId:sent.factId,expectedRevision:state.revision,kind:'工艺回仓'},randomUUID());
  expect(Date.parse(returned.facts.at(-1)!.occurredAt!)).toBeGreaterThanOrEqual(Math.max(returnStart,Date.parse(sent.occurredAt!)));
  const done=await service.read(ready.primary,id);
  expect(done.executionLines).toEqual(inFlight.executionLines);
  await workbook(true);
  expect(await contract()).toEqual(originalContract);
  }finally{configureTimelineAdoption(h.f.db,'legacy');await h.writeEvidence();await h.dispose();}
 },120000);
 it('S07 records pieces and photos without fabric usage and leaves the original warehouse issues unchanged',async()=>{
  const f=h.f,ready=await f.bulkReady('无',undefined,2);
  const cuts=(await f.db.query(`SELECT c.cutting_order_id,c.approval_snapshot_id,l.line_id FROM cutting_orders c
   JOIN digital_production_child_lines l ON l.module='cutting' AND l.child_id=c.cutting_order_id
   WHERE c.sourcing_case_id=$1 ORDER BY c.sourcing_line_position`,[ready.caseId])).rows;
  expect(cuts).toHaveLength(2);
  const id=cuts[0].cutting_order_id,actor=f.people['cutting-worker']!,materialId=randomUUID(),reportId=randomUUID();
  // A controlled upstream issue sample. No insert into cutting, inventory,
  // financial or quality tables. S06 verifies the actual warehouse writer.
  const issue=async(lineId:string|null,quantity:string,approvalSnapshotId=cuts[0].approval_snapshot_id)=>{
   const receipt={recordId:randomUUID(),version:1},scopeRef=lineId??'whole';
   const item={name:'TEST 主布',unit:'米',materialId,quantity:Number(quantity),
    warehouseBasis:{lineId,scopeRef},warehouseDestination:{approvalSnapshotId},
    warehouseFabricReports:[{receipt,id:reportId,decisionId:null}],
    scope:{lineId,scopeRef,allocations:[{receipt,quantity}]}};
   await f.db.query(`INSERT INTO digital_production_task_events(event_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload)
    VALUES($1,'order',$2,'bulk_materials_dispatched',$3,$4,'补报未核实',$5)`,
    [randomUUID(),ready.id,f.people.warehouse!.actorId,new Date().toISOString(),{items:[item],note:'TEST S07 合成已发料凭据'}]);
  };
  await issue(cuts[0].line_id,'8');await issue(cuts[0].line_id,'7');
  await issue(cuts[1].line_id,'6');await issue(null,'30');await issue(cuts[0].line_id,'22',randomUUID());
  const reader={...actor,authorizationCapability:'cutting:orders:view',authorizationCapabilities:['cutting:orders:view','cutting:records:create']};
  const issues=async()=>(await f.db.query(`SELECT event_id,payload FROM digital_production_task_events
   WHERE resource_kind='order' AND resource_id=$1 AND event_kind='bulk_materials_dispatched' ORDER BY event_id`,[ready.id])).rows;
  const before=await issues();
  expect(before).toHaveLength(5);
  const first=await ready.cutting.get(reader,id);
  expect(first.canRecord,JSON.stringify(first.productionGate)).toBe(true);
  const tab=await h.open(actor.actorId,1165,{},'/ui/cutting');
  try{
   const page=tab.page,photo=await routeIsolatedQualityPhotos(tab.context,f.storage);
   await page.locator('a[href*="/cutting/orders/'+id+'"]').click({timeout:10000});
   await page.getByLabel(/士啤片/).first().fill('1');
   await page.getByLabel(/实裁数/).first().fill('10');
   await page.screenshot({path:join(h.evidence,'cutting-entry.png'),fullPage:true});
   expect(await page.getByLabel(/批实用量/).count()).toBe(0);
   expect(await page.getByText('本 PO 实裁用料').count()).toBe(0);
   expect(first.fabricLots).toBeUndefined();
   await page.locator('input[type=file]').setInputFiles(photo);
   const submit=page.getByRole('button',{name:'提交登记',exact:true});
   await expect.poll(()=>submit.isEnabled()).toBe(true);
   const saved=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/cutting/orders/'+id+'/records'));
   await submit.click();
   const response=await saved;expect(response.status(),await response.text()).toBe(201);
   const repeated=await page.request.fetch(response.request());
   expect(repeated.status(),(await repeated.text()).slice(0,180)).toBe(response.status());
   const input=response.request().postDataJSON();
   expect(input).toEqual({pieceCount:1,actualCutCount:10,attachmentIds:[expect.any(String)]});
   await page.reload();
   await page.getByRole('heading',{name:'实裁登记',exact:true}).waitFor();
   expect(await page.getByText(/实裁用料|实裁批次与用量/).count()).toBe(0);
   const stored=(await f.db.query(`SELECT e.after_state FROM cutting_records c
    JOIN operation_events e ON e.event_id=c.operation_event_id WHERE c.cutting_order_id=$1`,[id])).rows;
   expect(stored).toHaveLength(1);
   expect(stored[0].after_state).toMatchObject(input);
   expect(stored[0].after_state).not.toHaveProperty('fabricUse');
   expect(await issues()).toEqual(before);
   await page.goto(h.base+'/ui/cutting/orders/'+cuts[1].cutting_order_id);
   await page.getByLabel(/士啤片/).first().waitFor();
   expect(await page.getByLabel(/批实用量/).count()).toBe(0);
  }finally{await tab.close();}
 },120000);
 it('opens the assigned warehouse list by PO and sends one exact original accessory lot',async()=>{
  const f=h.f,prepared=await warehouseOriginalIssueFixture(f),{id,warehouse,resource,batch,preparation,scope,bulk}=prepared;
  const original=await f.runtime.run(prepared.scene,f.root,()=>preparation.recordWarehouseReceiptBatch(warehouse,resource,batch,randomUUID()));
  const receipt=original.history.find(row=>row.warehouseReceipt?.materialId===batch.materialId)!;
  expect(receipt?.warehouseReceipt).toMatchObject({kind:'accessories_ready',quantity:'500'});
  const po=(await bulk.read(warehouse,id)).cutting.lines[1]!.poNumber!;
  const list=`/ui/digital-production?workspace=warehouse&tab=receive&search=${encodeURIComponent(po)}`;
  const tab=await h.open(warehouse.actorId,1165,{},list);
  try{
   const page=tab.page,issue=page.getByRole('row').filter({hasText:scope.name}).getByRole('link',{name:'本单发料',exact:true});
   const row=page.locator('.shipping-item').filter({hasText:scope.name});
   const balance=async(quantity:number)=>{
    await row.getByText('本单还需寄 '+quantity+' 米',{exact:true}).waitFor();
    await row.getByText('已寄出 '+(500-quantity)+' 米',{exact:true}).waitFor();
    await row.getByText('库存 '+quantity+' 米',{exact:true}).waitFor();
   };
   const priorBalance=(quantity:number)=>page.locator('.bulk-fabric-fields').filter({hasText:scope.name})
    .getByText(`共享物料 · 采用需用 500 米 · 本范围可发 ${quantity} 米`,{exact:true});
   const accessoryInput=row.getByRole('textbox',{name:/本次寄出（米）/});
   await issue.click();
   await page.getByRole('heading',{name:'寄料',exact:true}).waitFor();
   expect(new URL(page.url()).searchParams.get('bulk')).toBe(id);
   await balance(500);
   const submitIssue=page.getByRole('button',{name:'保存本次寄料',exact:true});
   expect(await submitIssue.isDisabled()).toBe(true);
   await accessoryInput.fill('300');
   expect(await submitIssue.isEnabled()).toBe(true);
   expect(await page.getByLabel('实际时间（北京时间）',{exact:true}).count()).toBe(0);
   const committed=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/orders/${id}/bulk-preparation/materials-dispatch`));
   await page.getByRole('button',{name:'保存本次寄料',exact:true}).click();
   const response=await committed;expect(response.status(),await response.text()).toBe(200);
   expect(response.request().postDataJSON()).toMatchObject({supplierId:f.supplierId,items:[{materialId:scope.id,quantity:300,unit:'米',
    scope:{lineId:null,scopeRef:'whole',allocations:[{receipt:{recordId:receipt.recordId,version:receipt.version},quantity:'300'}]}}]});
   await balance(200);
   expect(await accessoryInput.inputValue()).toBe('');
   expect((await bulk.read(warehouse,id)).materials?.history).toMatchObject([{items:[{materialId:scope.id,quantity:300,unit:'米'}]}]);
   await page.getByRole('button',{name:'返回仓库',exact:true}).click();
   await issue.waitFor();
   expect(new URL(page.url()).searchParams.get('search')).toBe(po);
   await page.goto(`${h.base}/ui/digital-production?bulk=${id}`);
   await page.getByText('面辅料发出记录 · 1 次',{exact:true}).click();
   await priorBalance(200).waitFor();
  }finally{await tab.close();}
 });
 it('009 主布独立预缩，配布验布后续办同一任务，整单齐备才放开裁',async()=>{
  const f=h.f;
  const x=await warehouseOriginalIssueFixture(f,{fabricPurchase:true,secondFabric:true,roleOnly:true,waitingLining:true});
  const {bulk,warehouse,id,scene,resource,preparation,ready}=x;
  const order=await bulk.read(warehouse,id),style=order.reference!.designStyleNo!;
  const link='/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(style);
  const visit=async(width:number)=>{
   const tab=await h.open(warehouse.actorId,width,{},link);
   const p=tab.page;p.setDefaultTimeout(16000);
   await p.locator('article .wh-order strong').filter({hasText:style}).click();
   await p.getByRole('link',{name:'预缩',exact:true}).click();
   await p.getByRole('region',{name:'本单面料'}).waitFor();
   return tab;
  };
  const evidence=await mkdtemp(join(tmpdir(),'dx-009-shrink-'));
  console.log('009 evidence',evidence);
  const shrink=async(width:number,other:boolean)=>{
   const tab=await visit(width),p=tab.page;
   try{
    const panel=p.getByRole('region',{name:'本单面料'});
    const submit=p.getByRole('button',{name:'预缩完成',exact:true});
    console.log('仓管预缩',await panel.innerText(),await submit.count());
    await p.screenshot({path:join(evidence,width+'.png'),fullPage:true});
    expect(await submit.count()).toBe(1);
    if(other)expect(await panel.innerText()).toContain('已预缩');
    expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const [response]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/bulk-preparation/complete')&&r.request().method()==='POST'),submit.click()]);
    expect(response.status(),await response.text()).toBe(200);
    const result=await response.json();
    expect(result.facts.some((r:{kind:string})=>r.kind==='预缩完成')).toBe(other);
    await expect.poll(()=>submit.count()).toBe(0);
    console.log('预缩后',await panel.innerText(),result.tasks.map((task:{state:string})=>task.state));
    return response.request().postDataJSON();
   }finally{await tab.close();}
  };
  expect(order.fabric!.usable).toBe(false);
  const sent=await shrink(1363,false);
  await f.runtime.run(scene,f.root,async()=>{
   const work=(await preparation.warehouseReceiptWork(warehouse,resource)).find(r=>r.name.includes('配布'))!;
   await expect(bulk.complete(warehouse,id,{...sent,shrink:{...sent.shrink,materialId:work.materialId}},randomUUID())).rejects.toMatchObject({statusCode:409});
   await expect(bulk.complete(warehouse,id,sent,randomUUID())).rejects.toMatchObject({statusCode:409});
   const main=(await preparation.warehouseReceiptWork(warehouse,resource)).find(r=>r.materialId===sent.shrink.materialId)!;
   await preparation.recordWarehouseReceiptBatch(warehouse,resource,{...x.originalBatch(main),quantity:'5',expectedReceiptVersion:1,evidenceIds:[]},randomUUID());
   const snapshot=await bulk.read(f.root,id);
   expect(snapshot.shrinkLines).toMatchObject([{materialId:main.materialId,done:true}]);
   expect(snapshot.tasks.some(t=>t.taskKind==='bulk_cutting')).toBe(false);
   const received=await preparation.recordWarehouseReceiptBatch(warehouse,resource,{...x.originalBatch(work),quantity:'8'},randomUUID());
   const lot=received.history.find(m=>m.warehouseReceipt?.materialId===work.materialId)!;
   const current=await bulk.read(warehouse,id);
   expect(current.fabric!.usable).toBe(false);
   await bulk.reportFabric(warehouse,id,{expectedReportId:current.fabric!.report!.reportId,expectedReceiptVersion:0,material:work.name,
    arrivedAt:lot.occurredAt,inspectedAt:businessNow().toISOString(),result:'合格',note:'TEST 配布独立验布',
    receiptBatches:[{materialId:work.materialId,receipt:{recordId:lot.recordId,version:lot.version}}]},randomUUID());
   await expect(bulk.complete(warehouse,id,{...sent,shrink:undefined,expectedReadinessRevision:(await bulk.read(warehouse,id)).readiness!.revision},randomUUID())).rejects.toMatchObject({statusCode:409});
   await preparation.recordWarehouseReceiptBatch(warehouse,resource,x.batch,randomUUID());
   for(const kind of ['纸样完成','唛架完成'] as const)await completeBulkRangeFixture(f.db,f.people['pattern-room-worker']!,id,ready.preparationId,kind);
   expect((await bulk.read(f.root,id)).tasks.some(t=>t.taskKind==='bulk_cutting')).toBe(false);
  });
  await shrink(390,true);
  const after=await bulk.read(f.root,id);
  expect(after.tasks.filter(t=>t.taskKind==='warehouse_preshrink'&&t.state==='completed')).toHaveLength(1);
  expect(after.tasks.filter(t=>t.taskKind==='bulk_cutting')).toHaveLength(1);
  console.log('预缩完成，开裁任务',after.tasks.map(t=>[t.taskKind,t.state]));
 },270000);
 it('10-F saves an actual sampled roll sheet, prints the signed A4 and isolates the second fabric',async()=>{
  const scene=await h.f.scene('2026-11-19T04:20:00Z');
  const f={...h.f,scene:async()=>scene};
  const evidence=await mkdtemp(join(tmpdir(),'dx-10f-'));
  console.log('10F reports',evidence);
  const first='2026-11-19T04:20:00.000Z',second='2026-11-19T04:21:00.000Z';
  const sample=await warehouseOriginalIssueFixture(f,{fabricPurchase:true,secondFabric:true,investmentAt:first,
   exerciseFabric:async({service,bulk,warehouse,orderId})=>{
    const resource={kind:'order' as const,id:orderId};
    const fabrics=(await service.warehouseReceiptWork(warehouse,resource)).filter(row=>row.kind==='fabric_receipt');
    expect(fabrics).toHaveLength(2);
    for(const row of fabrics.sort((a,b)=>Number(a.name.includes('配布'))-Number(b.name.includes('配布')))){
     const other=row.name.includes('配布'),at=other?second:first;
     if(at===second)await f.advance(scene,second);
     await f.runtime.withObservation(scene,async()=>{
     for(const [expectedReceiptVersion,quantity] of (other?['8']:['30','80']).entries()){
      await service.recordWarehouseReceiptBatch(warehouse,resource,{kind:row.kind,scopeRef:row.scopeRef,
       materialId:row.materialId,lineId:row.lineId,unit:'米',supplierId:row.basis.supplierId,investment:row.purchase.original,
       materialFingerprint:row.basis.adoptedRef,expectedReceiptVersion,quantity,occurredAt:at,note:'TEST 各自实收',evidenceIds:[await f.image(warehouse)]},randomUUID());
     }
     const style=(await bulk.read(warehouse,orderId)).reference!.designStyleNo!;
     const tab=await h.open(warehouse.actorId,other?390:1363,{},'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(style),false,orderId);
     const page=tab.page;page.setDefaultTimeout(14000);
     try{
      await page.locator('article .wh-order strong').filter({hasText:style}).click();
      await page.getByRole('link',{name:'验布',exact:true}).click();
      const form=page.getByRole('group',{name:'验布报告',exact:true});
      if(other)await form.getByRole('checkbox',{name:/配布/}).check();
      const view=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
      const label=(name:string)=>form.getByLabel(name,{exact:true});
      const action=(name:RegExp)=>form.getByRole('button',{name});
      expect(await label('布号').inputValue()).toBe('');
      expect(await label('总匹数').inputValue()).toBe('');
      expect(await label('到仓时间（北京时间）').inputValue()).toBe(other?'2026-11-19T12:21':'2026-11-19T12:20');
      await label('布号').fill(other?'TEST 配布02':'TEST 主布01');
      await label('总匹数').fill(other?'1':'20');
      const source:Array<[number,number,number,Record<string,number>]>=other?[[3,8,182,{}]]:[[27.5, 46.2, 184, {"横纱/色档": 4, "破洞/破边": 24}], [23.5, 40.0, 183, {"抽纱": 4, "横纱/色档": 4, "破洞/破边": 20}], [26.2, 45.3, 183, {"抽纱": 8, "破洞/破边": 8}], [27.7, 47.0, 183, {"抽纱": 4, "破洞/破边": 8}], [22.1, 36.1, 183, {"抽纱": 6, "污渍": 12, "驳口": 4, "破洞/破边": 16}], [27.3, 46.2, 181, {"抽纱": 4, "破洞/破边": 16}], [26.6, 45.2, 183, {"擦伤": 8}], [25.7, 43.8, 183, {"横纱/色档": 4, "破洞/破边": 16}], [24.7, 43.0, 183, {"抽纱": 4, "横纱/色档": 4, "破洞/破边": 4}], [26.4, 45.5, 183, {"抽纱": 4, "破洞/破边": 12}]];
      for(const [i,[weight,metres,width,points]] of source.entries()){
       await action(/添加一匹/).click();
       await label('重量 kg').fill(String(weight));await label('客来 m').fill(String(metres));
       await label('实收 m').fill(String(metres));await label('布封 cm').fill(String(width));
       for(const [j,[key,score]] of Object.entries(points).entries()){
        await action(/加疵点/).click();await label('疵点 '+(j+1)).selectOption(key);
        await label(key+'分值').fill(String(score));
       }
       if(i===0&&!other)await form.getByRole('button',{name:'编辑第 1 匹',exact:true}).getByText('16.63%',{exact:true}).waitFor();
       if(other){
        expect(await view()).toBe(true);
        await form.locator('.fr-edit').evaluate(el=>el.scrollIntoView({block:'center'}));
        await page.screenshot({path:join(evidence,'roll-390.png')});
        await action(/^返回清单$/).click();
       }
      }
      if(!other){
       for(const expected of ['12.39%','198','438.3 m','257.7 kg'])await form.locator('.fr-stats').getByText(expected,{exact:true}).waitFor();
       await action(/编辑第 1 匹$/).click();await label('实收 m').fill('45.2');
       await form.locator('.fr-stats').getByText('-1 m',{exact:true}).waitFor();
       await form.locator('.fr-stats').getByText('12.39%',{exact:true}).waitFor();
       await label('实收 m').fill('46.2');
      }
      expect(await form.getByLabel('验布完成（北京时间）').count()).toBe(0);
      await action(/^合格$/).click();await form.getByLabel('检验情况').fill(other?'TEST 配布独立报告':'TEST 主布原报告');
      expect(await view()).toBe(true);
      if(!other)await page.screenshot({path:join(evidence,'roll-1363.png'),fullPage:true});
      const saved=page.waitForResponse(res=>res.url().endsWith('/fabric-report')&&res.request().method()==='POST');
      await action(/^保存验布报告$/).click();
      const response=await saved;expect(response.status(),(await response.text()).slice(0,230)).toBe(200);
      const replay=await page.request.fetch(response.request());
      expect(replay.status(),(await replay.text()).slice(0,130)).toBe(200);
      await page.reload();
      const preview=page.locator('.fr-preview').filter({hasText:other?'TEST 配布02':'TEST 主布01'});
      await preview.locator('summary').click();
      await preview.getByText(other?'TEST 配布独立报告':'TEST 主布原报告',{exact:false}).first().waitFor();
      expect(await view()).toBe(true);
      if(!other){
       await page.evaluate(()=>{
        const watch=new MutationObserver(()=>{
         const frame=document.querySelector<HTMLIFrameElement>('iframe.fr-print-frame');
         if(!frame)return;
         const copy=frame.contentDocument;
         if(copy?.querySelector('.fr-paper')){document.body.dataset.fabricPrint=copy.documentElement.outerHTML;watch.disconnect();}
        });
        watch.observe(document.body,{childList:true,subtree:true});
       });
       await preview.getByText('打印验布报告',{exact:true}).click();
       await page.waitForFunction(()=>Boolean(document.body.dataset.fabricPrint));
       const documentPage=await page.context().newPage();
       try{
        await documentPage.setContent(await page.evaluate(()=>document.body.dataset.fabricPrint!));
        const pdf=await documentPage.pdf({path:join(evidence,'roll.pdf'),preferCSSPageSize:true,printBackground:true});
        const loading=(await import('pdfjs-dist/legacy/build/pdf.mjs')).getDocument({data:new Uint8Array(pdf)});
        try{
         const doc=await loading.promise;expect(doc.numPages).toBe(1);
         const printed=await doc.getPage(1);expect(printed.view[2]).toBeGreaterThan(printed.view[3]!);
         const value=(await printed.getTextContent()).items.map(x=>'str'in x?x.str:'').join('').replace(/\s/g,'');
         for(const term of ['验布报告','12.39%','16.63%','257.7','438.3','198','TEST主布01','2026-11-19','TEST主布原报告'])expect(value).toContain(term);
         expect(value).not.toContain('127.95%');
        }finally{await loading.destroy();}
       }finally{await documentPage.close();}
      }
      const after=(await bulk.read(warehouse,orderId)).fabric!;
      expect(after.report?.worksheet?.rolls).toHaveLength(other?1:10);
      expect(after.report?.receiptBatches).toHaveLength(other?1:2);
      expect(after.report?.reportHeader?.inspector).toBeTruthy();
      expect(after.report?.arrivedAt).toBe(at);expect(after.warehouseInspection!.firstReceiptAt).toBe(first);
      expect(after.usable).toBe(other);
      const events=(await f.db.query("SELECT payload FROM digital_production_task_events WHERE resource_id=$1 AND event_kind='bulk_fabric_report' ORDER BY recorded_at",[orderId])).rows;
      expect(events).toHaveLength(other?2:1);
      expect(events[0]!.payload.worksheet.rolls).toHaveLength(10);
      if(other)await writeFile(join(evidence,'reports.json'),JSON.stringify(events));
     }catch(error){await page.screenshot({path:join(evidence,'error.png'),fullPage:true}).catch(()=>{});throw error;}
     finally{await tab.close();}
     });
    }
   }});
  const stock=await sample.preparation.warehouseFabricStock(sample.warehouse);
  expect(stock).toEqual(expect.arrayContaining([expect.objectContaining({remaining:'110',unit:'米'}),expect.objectContaining({remaining:'8',unit:'米'})]));
 },180000);
 it('R07 selects actual cloth evidence without carrying a main fabric result into the new lining',async()=>{
  const scene=await h.f.scene('2026-11-19T04:20:00Z');
  const f={...h.f,scene:async()=>scene};
  const evidence=await mkdtemp(join(tmpdir(),'dx-warehouse-fabric-'));
  console.log('仓库验布和库存',evidence);
  const first='2026-11-19T04:20:00.000Z',second='2026-11-19T04:21:00.000Z';
  const sample=await warehouseOriginalIssueFixture(f,{fabricPurchase:true,secondFabric:true,investmentAt:first,
   exerciseFabric:async({service,bulk,warehouse,orderId})=>{
    const resource={kind:'order' as const,id:orderId};
    const rows=(await service.warehouseReceiptWork(warehouse,resource)).filter(row=>row.kind==='fabric_receipt');
    expect(rows).toHaveLength(2);
    let prior:string|null=null;
    for(const row of rows.sort((a,b)=>Number(a.name.includes('配布'))-Number(b.name.includes('配布')))){
     const at=prior?second:first;
     if(at===second)await f.advance(scene,second);
     await f.runtime.withObservation(scene,async()=>{
     for(const [expectedReceiptVersion,quantity] of (prior?['8']:['22','30','78']).entries()){
      await service.recordWarehouseReceiptBatch(warehouse,resource,{kind:row.kind,scopeRef:row.scopeRef,
       materialId:row.materialId,lineId:row.lineId,unit:'米',supplierId:row.basis.supplierId,investment:row.purchase.original,
       materialFingerprint:row.basis.adoptedRef,expectedReceiptVersion,quantity,occurredAt:at,note:'TEST 各自实收',evidenceIds:[await f.image(warehouse)]},randomUUID());
     }
     const style=(await bulk.read(warehouse,orderId)).reference!.designStyleNo!;
     const tab=await h.open(warehouse.actorId,prior?390:1363,{},'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(style),false,orderId);
     try{
      const page=tab.page;page.setDefaultTimeout(15000);
      const order=page.getByRole('button',{name:'打开订单 '+style,exact:true});
      await order.press('Enter');
      expect(await page.getByRole('button',{name:/打开订单/}).count()).toBe(1);
      await page.getByRole('link',{name:'验布',exact:true}).click();
      await page.getByRole('heading',{name:'验布报告',exact:true}).waitFor();
      expect(new URL(page.url()).searchParams.get('bulk')).toBe(orderId);
      const report=page.getByRole('group',{name:'验布报告',exact:true});
      const main=report.getByRole('checkbox',{name:/TEST棉布/}),lining=report.getByRole('checkbox',{name:/配布/});
      const note=report.getByLabel('检验情况'),inspected=report.getByLabel('验布完成（北京时间）');
      const choice=(name:string)=>report.getByRole('button',{name,exact:true});
      const picked=()=>report.getByRole('group',{name:'检验结论'}).getByRole('button',{pressed:true}).allTextContents();
      const arrival=report.getByLabel('到仓时间（北京时间）',{exact:true});
      await arrival.waitFor();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      const local=prior?'2026-11-19T12:21':'2026-11-19T12:20';
      if(prior){
       await lining.check();
       expect.soft(await arrival.inputValue()).toBe(local);
       expect(await inspected.count()).toBe(0);expect(await picked()).toEqual([]);expect(await note.inputValue()).toBe('');
       await note.fill('TEST 新布未保存');await choice('不合格').click();expect(await picked()).toEqual(['不合格']);
       await lining.uncheck();await main.check();
       expect(await arrival.inputValue()).toBe('2026-11-19T12:20');
       expect(await note.inputValue()).toBe('TEST 主布原报告');expect(await picked()).toEqual(['合格']);
       await report.getByText('上次验布 2026-11-19 12:20').waitFor();
       await lining.check();
       expect(await note.inputValue()).toBe('');expect(await picked()).toEqual([]);
       await main.uncheck();expect(await inspected.count()).toBe(0);
      }
      expect.soft(await arrival.inputValue()).toBe(local);
      expect(await arrival.evaluate(node=>(node as HTMLInputElement).readOnly)).toBe(true);
      expect(await inspected.count()).toBe(0);await choice('合格').click();await note.fill(prior?'TEST 配布独立报告':'TEST 主布原报告');
      expect(await picked()).toEqual(['合格']);
      await report.getByText(prior?'8 米':'130 米',{exact:true}).waitFor();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      expect(await note.evaluate(field=>getComputedStyle(field).outlineOffset)).toBe('-2px');
      expect(await report.locator('.wh-fabric-arrival').evaluate(node=>node.getBoundingClientRect().height)).toBeLessThan(100);
      await page.screenshot({path:join(evidence,prior?'wh-fabric-mobile.png':'wh-fabric-desktop.png'),fullPage:true});
      const posted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/fabric-report'));
      await report.getByRole('button',{name:'保存验布报告',exact:true}).click();
      const response=await posted;expect(response.status(),(await response.text()).slice(0,200)).toBe(200);
      const payload=response.request().postDataJSON();
      const after=(await bulk.read(warehouse,orderId)).fabric!;
      const saved=(await f.db.query("SELECT payload FROM digital_production_task_events WHERE resource_id=$1 AND event_id=$2 AND event_kind='bulk_fabric_report'",[orderId,after.report!.reportId])).rows[0]!.payload;
      expect(payload).not.toHaveProperty('inspectedAt');
      expect(saved.inspectedAt).toBe(at);
      expect(saved.receiptBatches).toHaveLength(prior?1:3);
      expect(saved.receiptBatches).toEqual(payload.receiptBatches);
      for(const ref of saved.receiptBatches)expect(ref.materialId).toBe(row.materialId);
      expect.soft([payload.arrivedAt,saved.arrivedAt,after.report!.arrivedAt]).toEqual([at,at,at]);
      expect(after.warehouseInspection!.firstReceiptAt).toBe(first);
      expect(after.usable).toBe(Boolean(prior));
      if(prior){
       await expect(bulk.reportFabric(warehouse,orderId,{...payload,expectedReportId:after.report!.reportId,arrivedAt:first},randomUUID()))
        .rejects.toThrow('记录的到仓时间与原有效实收批次不符');
       const history=await bulk.documentHistory(warehouse,orderId);
       const reports=history.items.filter(item=>item.kind==='bulk_fabric_report');
       expect(reports).toHaveLength(2);
       expect(reports.find(item=>item.eventId===prior)?.payload).toMatchObject({arrivedAt:first,note:'TEST 主布原报告',result:'合格'});
       expect(reports.find(item=>item.eventId===after.report!.reportId)?.payload).toMatchObject({arrivedAt:second,note:'TEST 配布独立报告'});
       await page.reload();
       await page.getByText('面料验布 · 已合格',{exact:true}).waitFor();
       await page.getByRole('button',{name:'更正验布报告'}).click();
       await lining.check();
       expect(await arrival.inputValue()).toBe(local);
       expect(await note.inputValue()).toBe('TEST 配布独立报告');
       await lining.uncheck();await main.check();
       expect(await arrival.inputValue()).toBe('2026-11-19T12:20');
       expect(await note.inputValue()).toBe('TEST 主布原报告');
       await page.goto(h.base+'/ui/digital-production?workspace=warehouse');
       await page.getByRole('button',{name:'库存',exact:true}).click();
       const stock=page.getByRole('region',{name:'物料库存'});
       await stock.getByRole('searchbox',{name:'搜索库存'}).fill(style);
       await stock.getByText('在库 8 米',{exact:true}).waitFor();
       await stock.getByText('在库 130 米',{exact:true}).waitFor();
       expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
       expect(await stock.locator('.wh-stock-icon').evaluate(node=>{
        const icon=node.getBoundingClientRect(),field=node.parentElement!.querySelector('input')!.getBoundingClientRect();
        return Math.abs(icon.y+icon.height/2-field.y-field.height/2);
       })).toBeLessThan(6);
       await page.screenshot({path:join(evidence,'wh-stock-mobile.png'),fullPage:true});
       await page.setViewportSize({width:1363,height:915});
       expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
       expect(await stock.locator('.wh-stock-icon').evaluate(node=>{
        const icon=node.getBoundingClientRect(),field=node.parentElement!.querySelector('input')!.getBoundingClientRect();
        return Math.abs(icon.y+icon.height/2-field.y-field.height/2);
       })).toBeLessThan(6);
       await page.screenshot({path:join(evidence,'wh-stock-desktop.png'),fullPage:true});
       await stock.getByRole('searchbox',{name:'搜索库存'}).fill('配布');
       expect(await stock.getByText('在库 130 米',{exact:true}).count()).toBe(0);
       expect(await stock.getByText('在库 8 米',{exact:true}).count()).toBeGreaterThan(0);
      }
      prior=after.report!.reportId;
     }finally{await tab.close();}
     });
    }
   }});
  const fabrics=await sample.preparation.warehouseFabricStock(sample.warehouse);
  expect(fabrics).toEqual(expect.arrayContaining([expect.objectContaining({remaining:'130',unit:'米'}),expect.objectContaining({remaining:'8',unit:'米'})]));
  const actual=await sample.bulk.read(sample.warehouse,sample.id);
  expect(actual.fabric!.materialReports!.map(item=>item.note).sort()).toEqual(['TEST 主布原报告','TEST 配布独立报告'].sort());
  expect((await bulkSlaEvidence(f.db,sample.id)).facts.fabric_inspection).toMatchObject({startedAt:first,completedAt:second});
  const series=await readSeriesPlanFacts(f.db,sample.id,null,'PD');
  expect(series.facts.find(row=>row.key==='fabric_receipt'&&row.scopeRef==='whole')?.occurredAt).toBe(first);
 });
 // This case includes 101 sequential receipt writes before the browser correction.
 it('S06 saves one fabric report with more than 100 current receipts from the warehouse page',async()=>{
  const f=h.f,p=await warehouseOriginalIssueFixture(f,{fabricPurchase:true,firstFabricReceipt:'1'});
  await f.runtime.run(p.scene,p.warehouse,async()=>{
   for(let version=1;version<=100;version++)await p.preparation.recordWarehouseReceiptBatch(p.warehouse,p.resource,
    {...p.fabricBatch!,expectedReceiptVersion:version,quantity:'1'},randomUUID());
  });
  const prior=(await p.bulk.read(p.warehouse,p.id)).fabric!;
  expect(prior.warehouseInspection?.lots).toHaveLength(101);
  const lots=prior.warehouseInspection!.lots,other={...lots[0]!,materialId:randomUUID()};
  expect(fabricInspectionRefs([...lots,other]).map(row=>row.materialId)).toEqual([p.fabricBatch!.materialId,other.materialId]);
  expect(prior.materialReports?.[0]?.coveredReceipts).toHaveLength(101);
  const tab=await h.open(p.warehouse.actorId,1165,{},`/ui/digital-production?bulk=${p.id}`);
  try{
   const page=tab.page;await page.getByText('面料验布 · 已合格',{exact:true}).click();
   await page.getByRole('button',{name:'更正验布报告'}).click();
   const form=page.getByRole('group',{name:'验布报告',exact:true});
   expect(await form.getByRole('checkbox').count()).toBe(0);
   await form.getByRole('textbox',{name:'检验情况',exact:true}).fill('TEST 仅更正说明，实收不变');
   const posted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/fabric-report'));
   await form.getByRole('button',{name:'保存验布报告',exact:true}).click();
   const response=await posted;expect(response.status(),(await response.text()).slice(0,200)).toBe(200);
   const after=(await p.bulk.read(p.warehouse,p.id)).fabric!;
   expect(after.materialReports).toHaveLength(1);
   expect(after.materialReports![0]!.coveredReceipts).toHaveLength(101);
   expect(after.report!.reportId).not.toBe(prior.report!.reportId);
   expect(after.usable).toBe(true);
  }finally{await tab.close();}
 },240_000);
 it('lets the assigned warehouse record a failed report for a named actual fabric lot without authorizing its release',async()=>{
  const f=h.f,p=await warehouseOriginalIssueFixture(f,{fabricPurchase:true});
  // The fixture already received this lot and inspected it to publish the
  // instruction. Reinspect that exact lot rather than receiving it twice.
  const originalLots=async()=>(await p.preparation.read(p.warehouse,p.resource)).history.filter(row=>row.warehouseReceipt?.kind==='fabric_receipt'&&row.warehouseReceipt.materialId===p.fabricBatch!.materialId);
  const lots=await originalLots();expect(lots).toHaveLength(1);
  const actual=lots[0]!,prior=(await p.bulk.read(p.warehouse,p.id)).fabric!.report!;
  expect(prior).toMatchObject({result:'合格',receiptBatches:[{materialId:p.fabricBatch!.materialId,receipt:{recordId:actual.recordId,version:actual.version}}]});
  const tab=await h.open(p.warehouse.actorId,1165,{},`/ui/digital-production?bulk=${p.id}`);
  try{
   const page=tab.page;await page.getByText('面料验布 · 已合格',{exact:true}).click();
   await page.getByRole('button',{name:'更正验布报告'}).click();
   const report=page.getByRole('group',{name:'验布报告',exact:true});
   await report.getByText(/本单面料.*TEST棉布/).waitFor();
   expect(await report.getByRole('checkbox').count()).toBe(0);
   await report.getByRole('combobox').selectOption('不合格');
   await report.getByRole('textbox',{name:'检验情况',exact:true}).fill('TEST 当批面料未达到原质量要求');
   const committed=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/orders/${p.id}/bulk-preparation/fabric-report`));
   await report.getByRole('button',{name:'保存验布报告',exact:true}).click();
   const response=await committed;expect(response.status(),await response.text()).toBe(200);
   expect(response.request().postDataJSON()).toMatchObject({expectedReportId:prior.reportId,receiptBatches:[{materialId:p.fabricBatch!.materialId,receipt:{recordId:actual.recordId,version:actual.version}}],result:'不合格'});
   await page.getByText('面料验布 · 等待质量决定',{exact:true}).waitFor();
   expect(await page.getByRole('button',{name:'允许继续使用',exact:true}).count()).toBe(0);
   const after=await p.bulk.read(p.warehouse,p.id);
   expect(after.fabric).toMatchObject({usable:false,report:{result:'不合格'},decision:null});
   expect(after.materials?.items.find(item=>item.kind==='fabric')?.issueOptions).toEqual([]);
   const details=page.locator('details').filter({has:page.getByText(/^面辅料发出记录/)}).last();
   await details.locator('summary').first().click();
   await expect.poll(()=>details.getByRole('button',{name:'保存面辅料发出'}).isDisabled()).toBe(true);
   expect(await details.getByText(/暂无可发物料，请核对收料、验布和可发数量。/).isVisible()).toBe(true);
   expect((await originalLots()).map(row=>[row.recordId,row.version])).toEqual([[actual.recordId,actual.version]]);
  }finally{await tab.close();}
 });
 it('allows the warehouse supervisor to dispatch on the original receiver task, rejects stale pages and denies revoked roles',async()=>{
  const f=h.f,warehouse=f.people.warehouse!;
  const supervisor=await h.dedicated('warehouse_supervisor','TEST 仓库主管单岗');
  const ready=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:10,orderPlan:{requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:true}}});
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0]!;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db);
  const original=await flow.read(warehouse,ready.id),task=original.tasks.find(row=>row.taskKind==='warehouse_dispatch')!;
  const path='/ui/digital-production?workspace=warehouse&tab=dispatch&search='+encodeURIComponent(task.identity!.designStyleNo!);
  const tab=await h.open(supervisor.id,1165,{},path,true);
  try{
   const {page}=tab,api=h.base+'/api/digital-production/orders/'+ready.id+'/factory-flow/dispatch';
   const me=await tab.context.request.get(h.base+'/api/auth/me');
   expect((await me.json()).user.businessRoles).toEqual(['warehouse_supervisor']);
   const queue=page.getByRole('region',{name:'待发料及发厂',exact:true}),link=queue.getByRole('link',{name:'进入原任务',exact:true});
   const facts=async()=>Number((await f.db.query("SELECT count(*) FROM digital_factory_facts WHERE preparation_id=$1 AND kind='仓库实际发厂'",[original.preparationId])).rows[0].count);
   const post=(data:Record<string,unknown>,key:string)=>tab.context.request.post(api,{data,headers:{'idempotency-key':key}});
   const input={expectedRevision:original.revision,supplierId:f.supplierId,lines:[{lineId:original.lines[0]!.lineId,quantity:4}],note:'TEST warehouse'};
   await queue.waitFor();
   expect(task.assigneeId).toBe(warehouse.actorId);
   await link.waitFor();
   expect(await link.count()).toBe(1);
   const work=page.getByRole('region',{name:'仓库实际发厂',exact:true});
   const openOriginal=async()=>{
    expect(new URL((await link.getAttribute('href'))!,page.url()).searchParams.get('task')).toBe(task.taskId);
    await link.click();
    await work.locator('input[name="quantity:'+original.lines[0]!.lineId+'"]').fill('4');
    await work.getByRole('textbox',{name:'发厂说明',exact:true}).fill(input.note);
   };
   const submit=async()=>{
    const reply=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===api,{timeout:30000});
    await work.getByRole('button',{name:'保存本批实际发厂',exact:true}).click();
    return reply;
   };
   await openOriginal();
   expect(await facts()).toBe(0);
   const saved=await submit();
   expect(saved.status(),await saved.text()).toBe(200);
   await work.getByText(/裁片已发 4 \/ 应发 10/).waitFor();
   const sent=saved.request();
   const replay=await post(sent.postDataJSON(),sent.headers()['idempotency-key']!);
   expect(replay.status()).toBe(200);
   expect(await replay.json()).toEqual(await saved.json());
   expect(sent.postDataJSON().lines).toEqual(input.lines);
   const stale=await post(sent.postDataJSON(),randomUUID());
   expect(stale.status()).toBe(409);
   await f.access.revokeRole(h.admin,supervisor.assignmentId,'TEST warehouse supervisor no longer authorized');
   const denied=await post(sent.postDataJSON(),sent.headers()['idempotency-key']!);
   expect([401,403,404]).toContain(denied.status());
   expect(await facts()).toBe(1);
   expect((await flow.read(f.root,ready.id)).facts.filter(row=>row.kind==='仓库实际发厂')).toHaveLength(1);
  }finally{await tab.close();}
 });
 it('shows the approved embroidery supplier without prices or an in-house printer on the warehouse order',async()=>{
  const f=h.f,warehouse=f.people.warehouse!,maker=f.people['pattern-room-worker']!;
  const craftSteps:CraftStepChoice[]=[{craftKind:'printing',sequence:1},{craftKind:'embroidery',sequence:2}];
  const quote=new DigitalQuotationService(f.db,true),supplierId=await createCraftSupplier(f),service=new BulkPreparationService(f.db);
  const ready=await f.bulkReady('印绣花',undefined,1,f.sourcing,{craftSteps,orderPlan:{requiresColorMatching:false,productionPlanning:{craftSteps,preshrink:true}},
   beforeCostConfirmation:async id=>{
    const resource={kind:'order' as const,id};
    const {rows}=await f.db.query<{assembly:QuotationAssembly}>('SELECT assembly FROM digital_quotation_documents WHERE production_order_id=$1',[id]);
    const embroidery=Object.entries(rows[0]!.assembly.rows).find(([,ref])=>ref.sourceRef==='craft:embroidery')![0];
    const current=await quote.readSecondaryCraft(maker,resource,embroidery);
    expect(current.state).toBe('approved');
    const submit=await quote.writeSecondaryCraft(maker,resource,embroidery,'submit',{mode:'outsourced',supplierId,expectedVersion:current.version,
     applicableQuantity:null,unit:'件',unitPrice:'1',attachmentIds:[],note:'TEST external embroidery'},randomUUID());
    // No factory has been selected yet. The unapproved embroidery supplier must not appear.
    expect(await warehouseFactories(f.db,id,null)).toEqual([]);
    await quote.writeSecondaryCraft(await bindFixtureCraftApprover(f),resource,embroidery,'decision',{expectedVersion:submit.receipt.appliedVersion!,decision:'approved'},randomUUID());
   }});
  const factories=async()=>(await service.read(warehouse,ready.id,undefined,true)).shipping!.factories;
  const visible=await factories();
  expect(visible).toEqual([{kind:'加工厂',name:expect.any(String)},{kind:'绣花',name:expect.stringMatching(/^TEST craft /)}]);
  const tab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?bulk='+ready.id+'&warehouseMaterials=1');
  try{
   const reference=tab.page.getByRole('region',{name:'本单相关工厂'});
   await reference.getByText(visible[1]!.name,{exact:true}).waitFor();
   expect(await reference.locator('dt').allTextContents()).toEqual(['加工厂','绣花']);
   expect(await reference.locator('input,button,select').count()).toBe(0);
   expect(await reference.innerText()).not.toMatch(/价格|单价|元|电话|地址/);
   await tab.page.screenshot({path:join(h.evidence,'shipping-embroidery-desktop.png')});
  }finally{await tab.close();}
 });
 it('ships cut pieces inside the warehouse order and rejects a second submission from the old page',async()=>{
  const f=h.f,warehouse=f.people.warehouse!;
  const ready=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:10,orderPlan:{requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:true}}});
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0]!;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db),before=await flow.read(warehouse,ready.id);
  const path='/ui/digital-production?bulk='+ready.id+'&warehouseMaterials=1';
  const tab=await h.open(warehouse.actorId,390,{},path);
  try{
   const stale=await tab.context.newPage();
   await stale.goto(h.base+path);
   const {page}=tab,line=before.lines[0]!.lineId;
   for(const view of [page,stale]){
    view.setDefaultTimeout(12000);
    const factories=view.getByRole('region',{name:'本单相关工厂'});
    await factories.waitFor();
    expect(await factories.innerText()).toContain(before.supplierName!);
    expect(await view.getByRole('button',{name:/^(裁片|面辅料)$/}).count()).toBe(0);
    await view.getByRole('heading',{name:'面料',exact:true}).waitFor();
    const work=view.getByRole('region',{name:'仓库实际发厂',exact:true});
    const quantity=work.locator('input[name="quantity:'+line+'"]');
    await quantity.fill('4');
    await view.setViewportSize({width:1363,height:915});
    await work.getByText('本单还需寄 10 件',{exact:true}).waitFor();
    expect(await work.getByText('已寄出 0 件',{exact:true}).count()).toBe(1);
    if(view===page)await page.screenshot({path:join(h.evidence,'shipping-cut-desktop.png'),fullPage:true});
    await view.setViewportSize({width:390,height:844});
    expect(await quantity.inputValue()).toBe('4');
    expect(await work.getByText('工艺收发',{exact:true}).count()).toBe(0);
    expect(await view.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
   }
   const field=page.locator('.shipping-pieces .shipping-field');
   expect(await field.evaluate(row=>{
    const label=row.querySelector('.shipping-mobile')!,input=row.querySelector('input')!;
    return label.getBoundingClientRect().left+label.scrollWidth<=input.getBoundingClientRect().left;
   })).toBe(true);
   const savePiece=page.getByRole('button',{name:'保存裁片寄出',exact:true});
   await savePiece.evaluate(node=>node.scrollIntoView({block:'center'}));
   await page.screenshot({path:join(h.evidence,'shipping-cut-phone.png')});
   for(const [index,view] of [page,stale].entries()){
    const submit=view.getByRole('button',{name:'保存裁片寄出',exact:true});
    await submit.scrollIntoViewIfNeeded();
    const [saved]=await Promise.all([
     view.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/factory-flow/dispatch'),{timeout:30000}),
     submit.click()
    ]);
    expect(saved.status(),await saved.text()).toBe(index===0?200:409);
   }
   await page.getByText('本单还需寄 6 件',{exact:true}).waitFor();
   await page.getByText('已寄出 4 件',{exact:true}).waitFor();
   const after=await flow.read(f.root,ready.id);
   expect(after.facts.filter(row=>row.kind==='仓库实际发厂')).toHaveLength(1);
   expect(after.batchTotals).toMatchObject([{lineId:line,sent:4,remaining:6}]);
   await page.goto(h.base+'/ui/digital-production?factory='+ready.id+'&factoryAction=dispatch');
   await page.getByText(/裁片已发 4 \/ 应发 10/).waitFor();
   expect(after.tasks.some(t=>t.taskKind==='factory_production_qc')).toBe(true);
  }finally{await tab.close();}
 });
 it('retains 0240 first packing rights and only Root corrects on the original order board',async()=>{
  const f=h.f,warehouse=f.people.warehouse!,tail=f.people['tail-supervisor']!;
  const supervisor=await h.dedicated('warehouse_supervisor','TEST 仓库主管单岗');
  const packer=await h.dedicated('packing_worker','TEST 包装人员单岗');
  const make=async()=>{
   const ready=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:10,orderPlan:{requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:true}}});
   const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0]!.cutting_order_id;
   const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
   await ready.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
   const flow=new FactoryFlowService(f.db),state=await flow.read(warehouse,ready.id);
   const sent=await flow.dispatch(warehouse,ready.id,{expectedRevision:state.revision,supplierId:f.supplierId,note:'TEST original factory dispatch'},randomUUID());
   const day=beijingCalendarDate(businessNow()),production=sent.currentProduction!.productionId,reports=new ProductionReportingService(f.db);
   await reports.report(f.root,production,{position:1,businessDate:day,quantity:10},randomUUID());
   await reports.execute(f.root,production,'complete',{businessDate:day,confirmed:true},randomUUID());
   await reports.execute(f.root,production,'ship',{businessDate:day,confirmed:true},randomUUID());
   const receiving=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db));
   const receiver={...warehouse,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
   const intake=await receiving.create(receiver,{cuttingOrderId:cut,productionOrderId:production,factoryDecisionId:null,documentQuantity:10,actualQuantity:10,attachmentIds:[await f.image(receiver)]},randomUUID());
   const row=(await receiving.board(day,day,ready.input.lineItems[0]!.styleNo!)).rows.find(item=>item.receivingBatchId===intake.value.receivingBatchId)!;
   expect(row.packingQuantity).toBeNull();
   return row;
  };
  // Each role needs a fresh batch for a genuine first entry.
  const rows=[await make(),await make(),await make()];
  const tabs:Awaited<ReturnType<typeof h.open>>[]=[];
  const view=async(id:string)=>{
   const t=await h.open(id,1440,{},'/ui/orders',true);
   tabs.push(t);
   return t;
  };
  type Tab=Awaited<ReturnType<typeof view>>;
  const rowFor=(t:Tab,i:number)=>t.page.locator('.order-board-row').filter({hasText:rows[i]!.styleNo});
  const uri=(i:number)=>h.base+'/api/receiving/batches/'+rows[i]!.receivingBatchId+'/packing-revisions';
  const save=async(t:Tab,i:number,qty:number)=>{
   await t.page.reload();
   // The Root notification toast can cover this cell. Use the native button by keyboard.
   await rowFor(t,i).locator('.order-board-packing-button').press('Enter');
   const form=t.page.getByRole('form',{name:'录入装箱数量',exact:true});
   await form.getByRole('spinbutton').fill(String(qty));
   const pending=t.page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===uri(i));
   await form.getByRole('button',{name:'保存',exact:true}).click();
   const reply=await pending;
   expect(reply.status(),await reply.text()).toBe(201);
   const value=await reply.json();
   expect(value).toMatchObject({receivingBatchId:rows[i]!.receivingBatchId,packingQuantity:qty});
   await rowFor(t,i).locator('.order-board-row__packing').getByText(qty+'件',{exact:true}).waitFor();
   return value;
  };
  const deny=async(t:Tab,revision:string|null)=>{
   await t.page.reload();
   await rowFor(t,0).waitFor();
   expect(await rowFor(t,0).locator('.order-board-packing-button').count()).toBe(0);
   const result=await t.context.request.post(uri(0),{headers:{'idempotency-key':randomUUID()},data:{expectedVersion:rows[0]!.version,expectedPackingRevisionId:revision,packingQuantity:6}});
   expect(result.status(),await result.text()).toBe(403);
  };
  try{
   for(const id of [supervisor.id,warehouse.actorId]){
    const tab=await h.open(id,1440,{},'/ui/orders',true);
    try{await deny(tab,null);}finally{await tab.close();}
   }
   const pack=await view(packer.id),leader=await view(tail.actorId),root=await view(f.root.actorId);
   const first=await save(pack,0,7);
   await deny(pack,first.packingRevisionId);
   await deny(leader,first.packingRevisionId);
   const corrected=await save(root,0,8);
   const second=await save(leader,1,9),third=await save(root,2,10);
   const saved=(await f.db.query('SELECT packing_revision_id,recorded_by,packing_quantity::int FROM receiving_packing_revisions WHERE receiving_batch_id=ANY($1::uuid[]) ORDER BY packing_quantity',[rows.map(row=>row.receivingBatchId)])).rows;
   expect(saved).toEqual([first,corrected,second,third].map((r,i)=>({packing_revision_id:r.packingRevisionId,recorded_by:[packer.id,f.root.actorId,tail.actorId,f.root.actorId][i],packing_quantity:7+i})));
  }finally{for(const t of tabs)await t.close();}
 },240_000); // Three independent bulk orders and five role sessions share this test budget.
});
