import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {SaveProcessConfigurationSchema} from '@dx-rework/contracts';
import {ProcessConfigurationService} from '../../apps/api/src/rework/process-configuration-service.js';
import {ProcessWorkerPlanService} from '../../apps/api/src/rework/process-worker-plan-service.js';
import {WholeOrderReviewService} from '../../apps/api/src/rework/whole-order-review-service.js';
import {ensureWithinSourceReceivingActualQuantity,sourceReceivingActualQuantity} from '../../apps/api/src/rework/receiving-quantity-ceiling.js';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {once} from 'node:events';
import type {Page} from 'playwright-core';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {start,verifyReceipt027} from '../acceptance/garment-rework-report-browser.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {ProductionDashboardService} from '../../apps/api/src/sourcing/production-dashboard-service.js';
import {ProductionReportingService} from '../../apps/api/src/sourcing/production-reporting-service.js';
import {ProductionClosureService} from '../../apps/api/src/sourcing/production-closure-service.js';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';
import {ReceivingService} from '../../apps/api/src/receiving/receiving-service.js';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';

vi.setConfig({testTimeout:Math.max(testExecutionConfig.correctnessTimeoutMs,180000),hookTimeout:Math.max(testExecutionConfig.correctnessTimeoutMs,180000)});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)('per-receipt finishing and garment quality',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>,evidence:string;
 beforeAll(async()=>{
  evidence=process.env.M01_SETTINGS_NATIVE_EVIDENCE??await mkdtemp(join(tmpdir(),'dx-receipt-work-'));
  await mkdir(evidence,{recursive:true});
  h=await supplychainSettingsBrowser(url!,await mkdtemp(join(evidence,'dx-receipt-app-')),{fullApp:true,strictFactoryQcPhotos:true,reworkTodos:true,workbenchNumberedCreation:true,cutting:true,originalCraftRework:true,merchandiserWorkbench:true});
  configureTimelineAdoption(h.db,'fixed_v2');
 });
 afterAll(async()=>{if(h){try{await h.writeEvidence();}finally{await h.dispose();}}});
 async function fixture(verify027=false){
  const f=h.f,o=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:120,compactStyle:true});
  const flow=new FactoryFlowService(f.db),reports=new ProductionReportingService(f.db),warehouse=f.people.warehouse!;
  const service=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db));
  const receiver={...warehouse,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[o.caseId])).rows[0]!.cutting_order_id;
  await o.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:120,attachmentIds:[await f.image(cutter)]},randomUUID());
  const state=await flow.read(f.root,o.id);
  await flow.dispatch(warehouse,o.id,{expectedRevision:state.revision,supplierId:f.supplierId,occurredAt:businessNow().toISOString(),note:'TEST original dispatch'},randomUUID());
  const sent=await flow.read(f.root,o.id),production=sent.productionId!,task=sent.tasks.find(row=>row.taskKind==='factory_production_qc')!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,task.taskId,f.people.qc!.actorId,randomUUID());
  await reports.report(f.root,production,{position:1,businessDate:beijingCalendarDate(businessNow()),quantity:100},randomUUID());
  const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-'+randomUUID().slice(0,8).toUpperCase(),supplierType:'factory',supplierName:'TEST 另一家厂'+randomUUID().slice(0,4),address:'TEST',contractEntityName:'TEST',partyBRepresentative:'TEST',payeeName:'TEST',bankAccount:'TEST0002',bankName:'TEST',changeReason:'TEST separate receipts'}));
  await f.sourcing.requestFactoryChange(f.people['production-management']!,o.caseId,{supplierId:supplier.supplierId,unitPrice:'6',changeReason:'TEST 20 to another factory'},randomUUID());
  const request=(await f.sourcing.getCurrentFactoryChange({...f.root,authorizationCapability:'sourcing:view'},o.caseId)).item!;
  const changed=await f.sourcing.decideFactoryChange(f.people.owner!,o.caseId,request.factoryChangeRequestId,{decision:'approved',verificationReason:'TEST separate receipts'},randomUUID());
  const decision=changed.value.decision!.sourcingDecisionId;
  await reports.report(f.root,production,{position:1,factoryDecisionId:decision,businessDate:beijingCalendarDate(businessNow()),quantity:20},randomUUID());
  for(const id of [null,decision])for(const action of ['complete','ship'] as const)
   await reports.execute(f.root,production,action,{factoryDecisionId:id,businessDate:beijingCalendarDate(businessNow()),confirmed:true},randomUUID());
  const common={cuttingOrderId:cut,productionOrderId:production,factoryDecisionId:null,defectiveQuantity:0,wasteQuantity:0,deliveryNoteBasis:'excluding_defects' as const};
  const a=(await service.create(receiver,{...common,deliveryNoteBasis:'including_defects',defectiveQuantity:verify027?0:2,wasteQuantity:1,documentQuantity:100,actualQuantity:verify027?4:60,attachmentIds:[await f.image(receiver)]},randomUUID())).value;
  const receivingBatchId=a.receivingBatchId;
  const b=(await service.createRepeated(receiver,{...common,deliveryNoteBasis:undefined,receivingBatchId,source:'jiashun',deliveryNoteReceiptId:a.receiptId,actualQuantity:verify027?96:40,wasteQuantity:2},randomUUID())).value;
  const c=(await service.createRepeated(receiver,{...common,receivingBatchId,source:'other_factory',factoryDecisionId:decision,documentQuantity:verify027?4:20,actualQuantity:verify027?4:20,
    ...(verify027?{deliveryNoteBasis:'including_defects' as const,defectiveQuantity:1}:{})},randomUUID())).value;
  return {orderId:o.id,po:sent.lines[0]!.poNumber,style:task.identity!.designStyleNo,receivingBatchId,receipts:[a,b,c].map(r=>r.receiptId),supplier:supplier.supplierId};
 }
 it('loads supervisor progress alongside the order, distinguishes loading, failure and no tasks, and keeps IE pre-count independent',async()=>{
  const id=await start(h,false), url='/ui/tasks/'+id;
  const tab=await h.open(h.f.people['tail-supervisor']!.actorId,1165,{},'/ui/my-tasks',true),{page}=tab;
  page.setDefaultTimeout(15000);
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  let requests=0;
  const indicatorSources:string[]=[];
  try{
   // The previous task list can finish its own indicator request during navigation.
   page.on('request',r=>{if(r.url().includes('/todos/mine/indicator'))indicatorSources.push(new URL(r.frame().url()).pathname);});
   await page.route('**/'+id+'/work-tasks',async route=>{
    requests++;
    const data=await route.fetch();
    if(requests===1){await held;await route.fulfill({response:data});}
    else if(requests===2)await route.fulfill({response:data});
    else if(requests===3)await route.fulfill({status:503,json:{error:{message:'TEST 进度暂不可读'}}});
    else await route.fulfill({json:{...await data.json(),tasks:[]}});
   });
   await page.goto(h.base+url);
   await page.locator('.rework-detail-core-facts').waitFor();
   await expect.poll(()=>requests).toBe(1);
   expect.soft(await page.locator('body').innerText()).not.toMatch(/暂无返工任务|未完成 0|已完成 0/);
   release();
   await page.locator('.n04-progress-summary').waitFor();
   await page.getByText('2人',{exact:true}).first().waitFor();
   expect.soft(requests).toBe(1);
   expect.soft(indicatorSources.filter(path=>path===url),indicatorSources.join(',')).toEqual([url]);
   await checkProgressPeople(page,'返工');
   // Returning to the same order after a partial report must read live progress again,
   // even when the version of the order did not change.
   const steps=page.locator('.rework-workflow__desktop-grid');
   await steps.locator('a.is-future').first().click();
   await page.locator('.n04-progress-summary').waitFor({state:'detached'});
   await steps.locator('a.is-current').first().click();
   await page.locator('.n04-progress-summary').waitFor();
   expect(requests).toBe(2);
   await page.reload();
   await page.getByText(/TEST 进度暂不可读|任务进度读取失败/).first().waitFor();
   expect.soft(await page.locator('body').innerText()).not.toMatch(/暂无返工任务|未完成 0|已完成 0/);
   await page.reload();
   await page.getByText('暂无返工任务。',{exact:true}).waitFor();
  }finally{release();await tab.close();}
  const ie=await h.open(h.f.people.ie!.actorId,390,{},'/ui/my-tasks',true);
  try{
   const calls:string[]=[];
   ie.page.on('request',r=>{if(r.url().endsWith('/work-tasks'))calls.push(r.url());});
   await ie.page.goto(h.base+url);
   await ie.page.getByRole('button',{name:'IE预核',exact:true}).first().waitFor({timeout:15000});
   await ie.page.getByRole('button',{name:'IE预核',exact:true}).first().click();
   await ie.page.getByRole('spinbutton',{name:/预核数量/}).fill('2');
   await ie.page.locator('.n04-ie-precount-confirm').click();
   await ie.page.locator('.n04-ie-precount-latest').filter({hasText:'2件'}).waitFor({timeout:15000});
   expect.soft(calls).toEqual([]);
   expect.soft(await ie.page.locator('.n04-progress-summary').count()).toBe(0);
  }finally{await ie.close();}
 });
 it('027 keeps old numeric QC and new conclusion-only reports separate in one PO and pays each original piece once',async()=>{
  const {orderId,receivingBatchId,receipts,supplier}=await fixture(true);
  await verifyReceipt027(h,orderId,receivingBatchId,receipts[0]!,receipts[2]!,supplier);
 });
 it.each([false,true])('opens the exact receipt report and submits the existing rework form without counting qualified pieces (replacement %s)',async(replace)=>{
  const {orderId,receipts,style}=await fixture(),qc=h.f.people.qc!,receiptId=receipts[0]!;
  const directory='/ui/digital-production?workspace=quality&kind=garment&status=all&search='+encodeURIComponent(style);
  const tab=await h.open(qc.actorId,1363,{},'/ui/my-tasks'),page=tab.page;
  // Keep real authorization and HTTP redirects. Serve only the signed TEST
  // bytes on loopback so a navigation can cancel a thumbnail like a real GET.
  const storage=h.f.storage,issued=new Map<string,string>();
  const images=createServer((req,res)=>{
   const key=issued.get(req.url??''),bytes=key&&storage.objectBytes.get(key);
   if(req.method!=='GET'||!key||!bytes){res.writeHead(404);res.end();return;}
   res.writeHead(200,{'content-type':storage.objects.get(key)!.mimeType});
   res.end(Buffer.from(bytes));
  });
  images.listen(0,'127.0.0.1');
  await once(images,'listening');
  const address=images.address();
  if(!address||typeof address==='string')throw Error('Missing TEST image port');
  const original=storage.createDownloadGrant.bind(storage);
  const grants=vi.spyOn(storage,'createDownloadGrant').mockImplementation(async(key,options)=>{
   const grant=await original(key,options),target=new URL(grant.downloadUrl);
   if(target.origin!=='https://private.example.test'||decodeURIComponent(target.pathname.slice(1))!==key
     ||!storage.signed.some(g=>g.method==='GET'&&g.objectKey===key))throw Error('Missing original image grant');
   const path='/'+randomUUID();
   issued.set(path,key);
   return {...grant,downloadUrl:'http://127.0.0.1:'+address.port+path};
  });
  try{
   page.setDefaultTimeout(30000);
   await page.goto(h.base+directory);
   const row=page.locator('a[href*="qualityReceipt='+receiptId+'"]');
   await row.first().waitFor();
   await page.screenshot({path:join(evidence,'arrival-list.png')});
   await row.first().click();
   await page.locator('input[type=file]').first().waitFor({state:'attached'});
   await expect.poll(()=>page.getByAltText('源订单款图').evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
   await capture(page,'arrival-check');
   await page.screenshot({path:join(evidence,'arrival-check.png')});
   expect(await page.getByLabel('上传质检报告').count()).toBe(1);
   expect(await page.getByLabel(/合格数量|合格件数/).count()).toBe(0);
   const report=async(name:string,background:string)=>{
    const data=await page.evaluate(([label,color])=>{
     const canvas=document.createElement('canvas');
     canvas.width=520;canvas.height=216;
     const ctx=canvas.getContext('2d')!;
     ctx.fillStyle=color!;ctx.fillRect(0,0,520,216);
     ctx.fillStyle='white';ctx.font='22px sans-serif';ctx.fillText('TEST  /  A05',32,60);
     ctx.font='bold 40px sans-serif';ctx.fillText(label!,32,144);
     return canvas.toDataURL('image/png').split(',')[1]!;
    },[name,background]);
    return {name,mimeType:'image/png',buffer:Buffer.from(data,'base64')};
   };
   const file=await report('report.png','#125684');
   const selected=replace?await report('replacement.png','#914414'):file;
   await tab.context.route('https://private.example.test/**',async route=>{
    const request=route.request();if(request.method()!=='POST')return route.abort();
    const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
    const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
    expect(h.f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
    await h.f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
    await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
   });
   await page.getByLabel('上传质检报告').setInputFiles(file);
   await page.getByRole('button',{name:'不合格',exact:true}).click();
   const opened=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/rework-orders/garment-quality/drafts'));
   await page.getByRole('button',{name:'是',exact:true}).click();
   const response=await opened;
   expect(response.status()).toBe(201);
   expect(response.request().postDataJSON()).toMatchObject({orderId,receiptId});
   await page.getByRole('button',{name:'提交返工',exact:true}).waitFor();
   await page.getByText('已带入本次质检报告',{exact:true}).waitFor();
   const draft={reworkOrderId:new URL(page.url()).searchParams.get('draftId')!};
   await expect.poll(()=>page.getByAltText('原质检报告 1').evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
   const granted=h.requests.filter(r=>r.session===tab.session&&r.method==='GET'&&r.status===302&&r.path.includes('/quality/garment/receipts/'+receiptId+'/'));
   expect(granted.some(r=>r.path.includes('/style/'))).toBe(true);
   expect(granted.some(r=>r.path.includes('/history/')&&r.path.includes('/attachments/'))).toBe(true);
   if(replace){
    await page.locator('.rework-v2-upload input').setInputFiles(selected);
    await page.locator('.rework-v2-image-grid img').first().waitFor();
   }
   await page.getByRole('radio',{name:'否',exact:true}).check();
   await capture(page,'rework-reported');
   const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/'+draft.reworkOrderId+'/submit-v2'));
   await page.getByRole('button',{name:'提交返工',exact:true}).click();
   await page.locator('[data-system-dialog-kind="confirm"] button').last().click();
   const submittedResponse=await submitted;
   expect(submittedResponse.status()).toBe(200);
   await page.waitForURL(url=>url.searchParams.get('kind')==='garment'&&url.searchParams.get('search')===style&&url.searchParams.get('status')==='all');
   for(const [n,id] of receipts.slice(1).entries()){
    await page.locator('a[href*="qualityReceipt='+id+'"]').first().click();
    await page.getByLabel('上传质检报告').setInputFiles(await report('TEST-check-'+n+'.png','#275d4c'));
    await page.getByRole('button',{name:n?'不合格':'合格',exact:true}).click();
    if(n)await page.getByRole('button',{name:'否',exact:true}).click();
    await page.waitForURL(url=>url.searchParams.get('kind')==='garment'&&url.searchParams.get('search')===style&&url.searchParams.get('status')==='all');
   }
   const proof=await h.db.query("SELECT payload->>'receiptId' receipt,payload->>'result' result,payload ? 'qualifiedQuantity' numeric_check FROM digital_production_task_events WHERE resource_id=$1 AND event_kind='garment_receipt_qc'",[orderId]);
   expect(proof.rows).toHaveLength(3);
   expect(proof.rows).toEqual(expect.arrayContaining(receipts.map((receipt,i)=>({receipt,result:i===1?'qualified':'unqualified',numeric_check:false}))));
   const tail=await h.open(h.f.people['tail-supervisor']!.actorId,1165,{},'/ui/tasks/'+draft.reworkOrderId);
   try{
    const supervisor=tail.page;
    if(!replace){
     const line=supervisor.locator('.process-worker-line').first();
     await line.waitFor();
     expect(await line.innerText()).toContain('返工人员');
     expect(await supervisor.locator('.rework-detail-single-piece-total').innerText()).toContain('单件返工总价');
    }
    const expected=await h.db.query("SELECT source_garment_qc_event_id AS event, q.payload->'attachmentIds'->>0 AS photo FROM rework_orders w JOIN digital_production_task_events q ON q.event_id=w.source_garment_qc_event_id WHERE w.rework_order_id=$1",[draft.reworkOrderId]);
    const originalId=expected.rows[0]!.photo;
    const own=await h.db.query("SELECT attachment_id FROM attachments WHERE entity_type='rework_order' AND entity_id=$1 AND status='ready'",[draft.reworkOrderId]);
    expect(own.rows).toHaveLength(replace?1:0);
    const photo=replace?own.rows[0]!.attachment_id:originalId;
    expect(photo).toBeTruthy();
    const checkReport=async(tag:string)=>{
     await supervisor.locator('.rework-detail-images').first().waitFor();
     if(replace)tag+='-replacement';
     await capture(supervisor,tag);
     const card=supervisor.getByRole('button',{name:replace?'放大查看 replacement.png':'放大查看 report.png',exact:true});
     if(replace)expect(await supervisor.locator('.rework-detail-image-card img[src*="'+originalId+'"]').count()).toBe(0);
     expect(await card.count()).toBe(1);
     expect(await card.locator('img').getAttribute('src')).toContain(photo);
     if(!tag.startsWith('tail-history')){
      const preview=card.locator('img');
      await expect.poll(()=>preview.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      expect.soft(await preview.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(320);
      const small=await tail.context.request.get(await preview.evaluate(el=>(el as HTMLImageElement).src),{maxRedirects:0});
      expect.soft(small.status()).toBe(200);
      expect.soft(small.headers()['content-type']).toContain('image/webp');
      const unrelated=await h.open(h.f.people['worker-b']!.actorId,390,{},'/ui/my-tasks',true);
      try{
       const forbidden=await unrelated.context.request.get(small.url(),{maxRedirects:0});
       expect([403,404]).toContain(forbidden.status());
      }finally{await unrelated.close();}
     }
     const download=await tail.context.request.get(h.base+'/api/tools/attachments/'+photo+'/download?mode=preview');
     expect(download.status(),download.ok()?undefined:await download.text()).toBe(200);
     expect((await download.body()).equals(selected.buffer)).toBe(true);
     await card.click();
     const image=supervisor.locator('.rework-image-modal img').first();
     await expect.poll(()=>image.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
     await supervisor.screenshot({path:join(evidence,tag+'-open.png')});
     await supervisor.locator('.rework-image-modal').getByRole('button',{name:'关闭',exact:true}).click();
    };
    await checkReport('tail-original');
    await supervisor.setViewportSize({width:1363,height:960});
    await supervisor.locator('a[href*="node=initiation"][href*="view=node-history"]:visible').first().click();
    await checkReport('tail-history');
    expect(await supervisor.getByText('1 份报告',{exact:true}).count()).toBe(1);
    const other=await h.db.query("SELECT payload->'attachmentIds'->>0 AS photo FROM digital_production_task_events WHERE resource_id=$1 AND event_kind='garment_receipt_qc' AND event_id<>$2",[orderId,expected.rows[0]!.event]);
    expect(other.rows).toHaveLength(2);
    for(const row of [...other.rows,...(replace?[{photo:originalId}]:[])]){
     const blocked=await tail.context.request.get(h.base+'/api/tools/attachments/'+row.photo+'/download?mode=preview',{maxRedirects:0});
     expect([403,404]).toContain(blocked.status());
     const small=await tail.context.request.get(h.base+'/api/tools/attachments/'+row.photo+'/rework/'+draft.reworkOrderId+'/preview',{maxRedirects:0});
     expect([403,404]).toContain(small.status());
    }
   }finally{await tail.close();}
   if(!replace){
    const board=await h.open(h.f.people['tail-supervisor']!.actorId,1165,{},'/ui/orders',true);
    try{await checkBoardReturn(board.page,receiptId,draft.reworkOrderId,'正在返工');}
    finally{await board.close();}
   }
   const sheet=await new OrderClosureService(h.db).read(h.f.root,orderId);
   expect(sheet.lines[0]!.reworks.map(r=>r.receiptId)).toEqual([receiptId]);
   const persisted=await h.db.query('SELECT status,tail_inspection_required,rework_quantity FROM rework_orders WHERE rework_order_id=$1',[draft.reworkOrderId]);
   expect(persisted.rows).toEqual([{status:'pending_process_configuration',tail_inspection_required:false,rework_quantity:null}]);
   if(!replace)await checkWorkTodo(draft.reworkOrderId,'tail-supervisor','返工');
  }finally{
   try{await tab.context.unrouteAll({behavior:'wait'});}
   finally{
    grants.mockRestore();
    images.close();
    images.closeAllConnections();
    await tab.close();
   }
  }
 });
 it('opens both inspected receipts independently and protects against replay and reinspection',async()=>{
  const f=h.f,qc=f.people.qc!,closure=new OrderClosureService(f.db);
  const {orderId,receipts,style}=await fixture();
  const directory=h.base+'/ui/digital-production?workspace=quality&kind=garment&status=all&search='+encodeURIComponent(style);
  const record=async(receiptId:string,qualifiedQuantity:number)=>closure.recordQuality(qc,orderId,{receiptId,quantityVersion:receiptId,qualifiedQuantity,problem:'TEST quality',timeMode:'now'},randomUUID());
  const tab=await h.open(qc.actorId,1165,{},'/ui/my-tasks',true);
  const page=tab.page;
  page.setDefaultTimeout(30000);
  try{
   const drafts=[];
   expect((await tab.context.request.get(h.base+'/api/rework-orders/finishing/receipts')).status()).toBe(403);
   for(const [index,receiptId] of receipts.entries()){
    const {eventId}=await record(receiptId,[50,32,17][index]!);
    const body={orderId,receiptId,quantityVersion:receiptId,eventId};
    await page.goto(directory);
    const link=page.locator('a[href*="qualityReceipt='+receiptId+'"]');
    await link.waitFor();expect(await link.innerText()).toBe('查看记录');
    if(index===0){
     await capture(page,'arrival');
     expect(await page.locator('.desktop-navigation a[href*="kind=finishing"]').count()).toBe(0);
     expect(await page.locator('.quality-count').filter({hasText:'问题 10 件'}).count()).toBe(0);
     const root=await h.open(f.root.actorId,1165,{},directory.slice(h.base.length),true);
     try{
      await root.page.locator('a[href*="qualityReceipt='+receiptId+'"]').waitFor();
      const group=root.page.locator('.desktop-navigation details').filter({has:root.page.locator('summary strong',{hasText:'质量中心'})});
      expect(await group.count()).toBe(1);
      expect(await group.locator('a').count()).toBe(4);
      expect(await group.locator('[aria-current=page]').innerText()).toContain('成衣到仓检查');
      expect(await root.page.locator('.quality-tabs button').count()).toBe(0);
      await capture(root.page,'quality-all');
      await root.page.setViewportSize({width:390,height:844});
      const drawer=root.page.locator('.mobile-primary-navigation__more');
      await drawer.locator('summary[aria-label="更多导航"]').click();
      const mobile=drawer.locator('details').filter({has:root.page.locator('summary strong',{hasText:'质量中心'})});
      expect(await mobile.locator('a').count()).toBe(4);
      await expect.poll(()=>mobile.locator('a[aria-current=page] .dx-nav-item').evaluate(a=>getComputedStyle(a).backgroundColor)).toBe('rgb(19, 86, 205)');
      await mobile.locator('summary').scrollIntoViewIfNeeded();
      await root.page.screenshot({path:join(evidence,'menu-390.png')});
      await mobile.locator('a[href*="kind=finishing"]').click();
      await root.page.getByRole('region',{name:'本厂做尾清单'}).waitFor();
      expect(new URL(root.page.url()).searchParams.get('kind')).toBe('finishing');
      await root.page.setViewportSize({width:1363,height:900});
      await group.locator('a[href*="kind=factory"]').click();
      await root.page.getByRole('region',{name:'驻厂 QC 报告清单'}).waitFor();
      await group.locator('a[href*="kind=craft"]').click();
      await root.page.getByRole('region',{name:'工艺回仓质检原任务'}).waitFor();
      await group.locator('a[href*="kind=garment"]').click();
      await root.page.getByRole('region',{name:'成衣到仓检查清单'}).waitFor();
     }finally{await root.close();}
    }
    const opened=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/rework-orders/garment-quality/drafts'));
    await page.getByRole('row').filter({has:link}).getByRole('button',{name:'发起返工',exact:true}).click();
    const response=await opened;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).toEqual(body);
    await page.waitForURL(url=>url.pathname==='/ui/qc/new'&&url.searchParams.has('draftId'));
    const draftId=new URL(page.url()).searchParams.get('draftId')!;
    const saved=await h.db.query('SELECT rework_quantity FROM rework_orders WHERE rework_order_id=$1 AND source_garment_qc_event_id=$2',[draftId,eventId]);
    expect(saved.rowCount).toBe(1);
    drafts.push({reworkOrderId:draftId,reworkQuantity:saved.rows[0].rework_quantity});
    const replay=await tab.context.request.post(h.base+'/api/rework-orders/garment-quality/drafts',{headers:{'idempotency-key':randomUUID()},data:body});
    expect((await replay.json()).reworkOrderId).toBe(drafts[index].reworkOrderId);
   }
   expect(drafts.map(x=>x.reworkQuantity)).toEqual([10,8,3]);
   const sheet=await closure.read(f.root,orderId);
   expect(sheet.lines[0]!.reworks.map(w=>w.receiptId).sort()).toEqual([...receipts].sort());
   expect(sheet.lines[0]!.actualQuantity).toBe(120);
   expect(sheet.lines[0]!.documentQuantity).toBe(120);
   const receiptId=receipts[0]!;
   const {eventId}=await record(receiptId,49);
   const retry=await tab.context.request.post(h.base+'/api/rework-orders/garment-quality/drafts',{headers:{'idempotency-key':randomUUID()},data:{orderId,receiptId,quantityVersion:receiptId,eventId}});
   expect(retry.status(),await retry.text()).toBe(409);
   await page.goto(directory);
   await page.locator('a[href*="qualityReceipt='+receiptId+'"]').click();
   await page.getByRole('link',{name:'继续办理'}).waitFor();
   expect(await page.getByRole('button',{name:'按本批问题发起返工'}).count()).toBe(0);
   const warehouse=await h.open(f.people.warehouse!.actorId,1165,{},'/ui/orders',true);
   try{
    const board=warehouse.page;
    board.setDefaultTimeout(30000);
    const searched=board.waitForResponse(r=>new URL(r.url()).pathname==='/api/receiving/board'&&new URL(r.url()).searchParams.get('q')===style);
    await board.getByPlaceholder('快速搜索款号').fill(style);
    expect((await searched).status()).toBe(200);
    await board.locator('.order-board-item').filter({hasText:style}).getByRole('button',{name:/第3次收货/}).click();
    await board.getByRole('link',{name:'待收货',exact:true}).waitFor();
    await board.getByRole('link',{name:'＋ 仓库收货',exact:true}).waitFor();
    expect(await board.locator('.order-board-history__entry').count()).toBe(3);
    expect(await board.locator('.order-board-history__entry').first().innerText()).toContain('返工草稿');
    await capture(board,'warehouse');
   }finally{await warehouse.close();}
  }finally{await tab.close();}
 });

 async function checkBoardReturn(page:Page,receiptId:string,id:string,label:'正在返工'|'做尾结束'){
  const notice=page.locator('body:not(:has(.system-dialog-backdrop))').getByRole('button',{name:'我知道了',exact:true});
  await page.addLocatorHandler(notice,async()=>{await notice.click();});
  const style=(await h.db.query('SELECT style_no FROM receiving_receipts WHERE receipt_id=$1',[receiptId])).rows[0].style_no;
  const day=beijingCalendarDate(new Date(Date.now()-86400000));
  const search=page.getByPlaceholder('快速搜索款号'),start=page.getByLabel('开始日期');
  for(const browserBack of [false,true]){
   await page.setViewportSize({width:browserBack?390:1165,height:1050});
   await page.goto(h.base+'/ui/orders');
   await start.fill(day);
   const loaded=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/receiving/board')&&new URL(r.url()).searchParams.get('q')===style);
   await search.fill(style);
   const response=await loaded;
   expect(response.status(),response.ok()?'':await response.text()).toBe(200);
   // Response headers can arrive while the previous, unfiltered board is still mounted.
   await page.waitForFunction(expected=>{
    const styles=document.querySelectorAll('.order-board-row__style-line > strong');
    return styles.length===1&&styles[0]?.textContent===expected;
   },style);
   const order=page.locator('.order-board-item').filter({has:page.getByText(style,{exact:true})});
   await order.getByRole('button',{name:/第3次收货/}).click();
   const link=order.locator('.order-board-history__entry').getByRole('link',{name:label,exact:true});
   expect(await link.getAttribute('href')).toContain(id);
   await link.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
   await link.click();
   const back=page.getByRole('link',{name:'返回来源列表',exact:true}).first();
   await back.waitFor();
   if(browserBack)await page.goBack();else await back.click();
   await search.waitFor();
   await page.getByText(style,{exact:true}).first().waitFor();
   await page.screenshot({path:join(evidence,'board-'+label+'-'+(browserBack?'back':'link')+'.png'),fullPage:true});
   expect.soft(await search.inputValue()).toBe(style);
   expect.soft(await start.inputValue()).toBe(day);
  }
 }
 async function capture(page:Page,tag:string){
  const dismiss=page.getByRole('button',{name:'我知道了',exact:true});
  // Acknowledging one receipt immediately claims the next. Its button has the
  // same name, so waiting for a global hidden state races the next reminder.
  for(let n=0;n<20&&await dismiss.isVisible();n++){
   const [ack]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/acknowledge')),
    dismiss.click(),
   ]);
   expect(ack.ok()).toBe(true);
   await page.waitForFunction(()=>!document.querySelector('.digital-notification-toast button:disabled'));
  }
  expect(await dismiss.isVisible()).toBe(false);
  for(const width of [1165,390]){
   await page.setViewportSize({width,height:width===390?1350:980});
   if(tag==='warehouse'){
    const [pending,create]=await page.locator('.order-board-receiving-link').evaluateAll(links=>links.map(link=>link.getBoundingClientRect().toJSON()));
    expect(create.left-pending.right).toBeGreaterThanOrEqual(6);
    if(width===390)expect(await page.locator('.order-board-filters input[type=date]').evaluateAll(inputs=>new Set(inputs.map(input=>input.getBoundingClientRect().top)).size)).toBe(1);
   }
   if(tag==='warehouse'||tag==='board')await page.setViewportSize({width,height:await page.evaluate(()=>document.documentElement.scrollHeight)});
   await page.screenshot({path:join(evidence,tag+'-'+width+'.png'),fullPage:true});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  }
 }
 async function checkWorkTodo(id:string,role:'tail-supervisor'|'ie',kind:'做尾'|'返工'){
  const {rework_no:no,style_no:style}=(await h.db.query('SELECT rework_no,style_no FROM rework_orders WHERE rework_order_id=$1',[id])).rows[0];
  const tab=await h.open(h.f.people[role]!.actorId,1165,{},'/ui/my-tasks?q='+encodeURIComponent(style),true);
  try{
   const p=tab.page;
   const link=p.locator('a.my-todo-row').filter({hasText:no});
   await link.waitFor({timeout:15000});
   const title=await link.locator('h2').innerText();
   expect.soft(title).toContain(kind);
   expect.soft(await link.innerText()).toContain(kind+'单');
   if(role==='tail-supervisor')expect.soft(await link.locator('.my-todo-metrics').innerText()).toContain('配置'+kind+'工序');
   if(kind==='做尾')expect.soft(await link.innerText()).not.toContain('返工');
   await capture(p,'todo-'+role+'-'+kind);
   for(const word of ['做尾','返工']){
    const result=await tab.context.request.get(h.base+'/api/todos/mine?q='+encodeURIComponent('配置或审核'+word+'工序'));
    expect(result.ok()).toBe(true);
    expect.soft((await result.json()).todos.some((t:{orderContext?:{reworkNo:string}})=>t.orderContext?.reworkNo===no)).toBe(word===kind);
   }
   await link.click();
   await p.locator('.rework-detail-core-facts').waitFor({timeout:16000});
   expect(await p.locator('.rework-detail-core-facts').innerText()).toContain(kind==='做尾'?'本厂做尾':'QC返工');
  }finally{await tab.close();}
 }
 async function checkProgressPeople(page:Page,kind:'做尾'|'返工'){
  const toggle=page.locator('.n04-process-group__expander').first();
  if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
  const people=page.locator('.n04-worker-row').first();
  expect.soft(await people.innerText()).toContain(kind+'人员');
 }
 async function activateTail(id:string,workerKey:'worker-a'|'worker-b',plannedQuantity:number,unitPrice:number,check?:(stage:string|null)=>Promise<void>){
  const {db,f}=h,config=new ProcessConfigurationService(db,undefined,undefined,undefined,new TodoProjectionService(new TodoService(db))),plan=new ProcessWorkerPlanService(db);
  const tail={...f.people['tail-supervisor']!,authorizationCapability:'process:configure',authorizationCapabilities:['process:configure','work:assign']};
  const ie={...f.people.ie!,authorizationCapability:'process:review',authorizationCapabilities:['process:review']};
  const worker=f.people[workerKey]!;
  const person=(await db.query('SELECT person_id FROM business_people WHERE app_user_id=$1',[worker.actorId])).rows[0].person_id;
  const version=(await db.query('SELECT version FROM rework_orders WHERE rework_order_id=$1',[id])).rows[0].version;
  const saved=await config.saveDraft(tail,id,SaveProcessConfigurationSchema.parse({expectedOrderVersion:version,items:[
   {source:'custom',customProcessName:'整理',plannedQuantity,pricingUnit:'piece',unitPrice},
  ]}),randomUUID());
  const active=saved.value.configuration!,configurationItemId=active.items[0]!.configurationItemId;
  const expected={expectedOrderVersion:saved.value.orderVersion,expectedConfigurationVersion:active.configurationVersion};
  const assign={...tail,authorizationCapability:'work:assign'};
  await plan.save(assign,id,{...expected,configurationId:active.configurationId,assignments:[{configurationItemId,memberIds:[person]}]},randomUUID());
  const queued=await config.submit(tail,id,expected,randomUUID());
  if(check){
   await check(null);
   await checkWorkTodo(id,'ie','做尾');
   // Inspect the real IE confirmation without changing the staged activation checks below.
   const reviewer=await h.open(ie.actorId,1165,{},'/ui/tasks/'+id,true);
   try{
    const price=reviewer.page;
    await price.getByRole('button',{name:'核价通过',exact:true}).click();
    const dialog=price.locator('[data-system-dialog-kind="confirm"]');
    await dialog.waitFor();
    expect(await dialog.innerText()).toContain('立即开始做尾');
    expect(await price.locator('.rework-detail-single-piece-total').innerText()).toContain('单件做尾总价');
    for(const width of [1165,390]){
     await price.setViewportSize({width,height:980});
     await price.screenshot({path:join(evidence,'ie-finishing-'+width+'.png'),fullPage:true});
    }
    await dialog.locator('button').first().click();
   }finally{await reviewer.close();}
  }
  const approved=await config.review(ie,id,{expectedOrderVersion:queued.value.orderVersion,expectedConfigurationVersion:queued.value.configuration!.configurationVersion,decision:'approved'},randomUUID());
  await check?.(null);
  await plan.activateAfterIeApproval(id,approved.value.configuration!.configurationVersion,randomUUID());
  return {tail,ie,worker,configurationItemId};
 }
 // Advance only the split factory's 20. The two other receipts must stay unstarted.
 async function exerciseTail(id:string,check:(stage:string|null)=>Promise<void>){
  const {db}=h;
  const {tail,ie,worker,configurationItemId}=await activateTail(id,'worker-a',20,1,check);
  await check('正在做尾');
  const supervisor=await h.open(tail.actorId,1165,{},'/ui/tasks/'+id,true);
  try{
   await checkProgressPeople(supervisor.page,'做尾');
   await supervisor.page.screenshot({path:join(evidence,'finishing-progress.png'),fullPage:true});
  }finally{await supervisor.close();}
  const mobile=await h.open(worker.actorId,390,{},'/ui/frontline/tasks?kind=worker&rework='+id,true);
  try{
   const {page}=mobile;
   await page.getByRole('button',{name:'我已完工&上数'}).click();
   const dialog=page.locator('.work-reporting-dialog [role="dialog"]');
   await dialog.getByRole('spinbutton').fill('20');
   expect.soft(await dialog.getAttribute('aria-label')).toBe('做尾执行报数');
   expect.soft(await dialog.innerText()).toContain('返回做尾');
   await page.screenshot({path:join(evidence,'finishing-report.png'),fullPage:true});
   const post=page.waitForResponse(r=>r.request().method()==='POST'&&/\/work-tasks\/[^/]+\/reports$/.test(r.url()));
   await dialog.getByRole('button',{name:'确认',exact:true}).click();
   const result=await post;
   expect(result.status(),await result.text()).toBe(201);
   expect(result.request().postDataJSON().actualQuantity).toBe(20);
  }finally{await mobile.close();}
  const review=new WholeOrderReviewService(db),auditor={...tail,authorizationCapability:'submission:audit',authorizationCapabilities:['submission:audit']};
  const pending=await review.get(auditor,id);
  expect(pending.reworkStatus).toBe('pending_order_review');
  const confirm=await review.approve(auditor,id,{expectedOrderVersion:pending.orderVersion,
   finalQuantities:[{configurationItemId,finalConfirmedQuantity:20}],processPrices:[{configurationItemId,unitPrice:1}],temporaryCoefficients:[]},randomUUID());
  await check('待 IE 核量');
  const finish=await review.reviewFinalQuantity(ie,id,{expectedOrderVersion:confirm.value.orderVersion,decision:'approved'},randomUUID());
  expect(finish.value.reworkStatus).toBe('completed');
  await check('已完成');
  const history=await h.open(tail.actorId,1165,{},'/ui/tasks/'+id+'?view=node-history&node=work_reporting',true);
  try{
   await checkProgressPeople(history.page,'做尾');
   const text=await history.page.locator('.rework-history').innerText();
   expect.soft(await history.page.getByText('做尾执行',{exact:true}).count()).toBe(1);
   expect.soft(text).not.toMatch(/返工执行|返工人员/);
   await history.page.screenshot({path:join(evidence,'finishing-history.png'),fullPage:true});
  }finally{await history.close();}
 }
 it('tail supervisor opens the exact receipt without needing QC; the other notes and factory remain independent',async()=>{
  const f=h.f,tail=f.people['tail-supervisor']!;
  const {orderId,po,receipts,receivingBatchId,supplier}=await fixture();
  const directory='/ui/digital-production?workspace=quality&kind=finishing&search='+encodeURIComponent(po!);
  const tab=await h.open(tail.actorId,1165,{},directory,true),page=tab.page;
  page.setDefaultTimeout(30000);
  try{
   const list=page.getByRole('region',{name:'本厂做尾清单',exact:true});
   for(const [i,receipt] of receipts.entries()){
    if(i>0)await page.goto(h.base+directory+(i===2?'&status=open':''));
    const link=list.locator('a[href*="receiptId='+receipt+'"]');
    await link.waitFor();
    expect(await link.innerText()).toBe('本厂做尾');
    if(i===0){
     expect(await list.getByRole('link',{name:'本厂做尾',exact:true}).count()).toBe(3);
     await capture(page,'tail');
     expect((await tab.context.request.get(h.base+'/api/digital-production/quality/directory/garment')).status()).toBe(403);
    }
    const loaded=page.waitForResponse(r=>r.url().includes('finishing/receiving-entry/'));
    await link.click();
    const entry=await loaded;
    expect(entry.status(),await entry.text()).toBe(200);
    expect(await entry.json()).toMatchObject({processingFactorySupplierId:i===2?supplier:f.supplierId});
    await page.getByText(/已从源订单|已从订单回货/).waitFor();
    if(i===0){
     await page.getByText(/本笔实收 60 件/).waitFor();
     await capture(page,'tail-form');
     // A transport interruption after draft creation must resume that exact work.
     await page.route('**/finishing/submit-v2',route=>route.abort(),{times:1});
    }
    const interrupted=i===0?page.waitForEvent('requestfailed',req=>req.method()==='POST'&&req.url().endsWith('/finishing/submit-v2')):null;
    const posted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/finishing/drafts'));
    await page.getByRole('button',{name:'提交做尾',exact:true}).click();
    await page.locator('[data-system-dialog-kind="confirm"] button').last().click();
    const draft=await posted;
    expect(draft.status(),await draft.text()).toBe(201);
    expect(draft.request().postDataJSON()).toMatchObject({receiptId:receipt,receivingBatchId});
    const {reworkOrderId}=await draft.json();
    if(i===0){
     // The draft response can arrive before the intentionally failed submit. Do
     // not leave the form until the failed request has actually been observed.
     const failure=await interrupted!;
     expect(failure.url()).toContain('/'+reworkOrderId+'/finishing/submit-v2');
     await page.getByRole('button',{name:'提交做尾',exact:true}).waitFor();
     await page.goto(h.base+directory);
     await link.filter({hasText:'继续办理'}).click();
     await page.getByText('已恢复这笔收货的做尾草稿').waitFor();
     await page.getByRole('button',{name:'提交做尾',exact:true}).click();
     await page.locator('[data-system-dialog-kind="confirm"] button').last().click();
    }
    await page.waitForURL(url=>url.pathname==='/ui/tasks/'+reworkOrderId,{waitUntil:'domcontentloaded'});
    await expect.poll(async()=> (await f.db.query('SELECT status FROM rework_orders WHERE source_receipt_id=$1 AND rework_order_id=$2',[receipt,reworkOrderId])).rows[0]?.status).toBe('pending_process_configuration');
    const back=page.getByRole('link',{name:'返回来源列表',exact:true}).first();
    await back.waitFor();
    const form=page.locator('.process-worker-line').first();
    await form.waitFor();
    expect(await form.innerText()).toContain('做尾人员');
    expect(await form.innerText()).not.toContain('返工');
    expect(await page.locator('.rework-detail-core-facts').innerText()).toContain('做尾工序');
    expect(await page.locator('.rework-detail-single-piece-total').innerText()).toContain('单件做尾总价');
    if(i===1)await capture(page,'tail-after-create');
    await back.click();
    await page.waitForURL(url=>!url.pathname.startsWith('/ui/tasks/'));
    const origin=new URL(page.url());
    expect(origin.searchParams.get('kind')).toBe('finishing');
    expect(origin.searchParams.get('search')).toBe(po);
    expect(await list.getByRole('searchbox').inputValue()).toBe(po);
    expect(await list.getByRole('combobox').inputValue()).toBe(i===2?'open':'all');
    if(i===1){
     await list.locator('a[href*="/ui/tasks/'+reworkOrderId+'"]').waitFor();
     await capture(page,'tail-new-return');
    }
    const detail=await tab.context.request.get(h.base+'/api/rework-orders/'+reworkOrderId+'/business-detail');
    expect(detail.status(),await detail.text()).toBe(200);
    expect(await detail.json()).toMatchObject({sourceReceivingActualQuantity:[60,40,20][i],defectiveQuantity:{receiving:[2,0,0][i]}});
    const actual=[60,40,20][i]!;
    const bounds=await f.db.query('SELECT rework_source_receiving_actual_quantity($1)::int AS source,quantity::int AS maximum FROM rework_original_quantity_bound($1)',[reworkOrderId]);
    expect(bounds.rows).toEqual([{source:actual,maximum:actual}]);
    const check=(quantity:number)=>ensureWithinSourceReceivingActualQuantity(f.db,reworkOrderId,[{label:'工序数量',quantity}]);
    expect(await sourceReceivingActualQuantity(f.db,reworkOrderId)).toBe(actual);
    await check(actual);
    await expect(check(actual+1)).rejects.toMatchObject({code:'VALIDATION_ERROR'});
    if(i===0){
     const post=(body:object)=>tab.context.request.post(h.base+'/api/rework-orders/finishing/drafts',{headers:{'idempotency-key':randomUUID()},data:body});
     const body=draft.request().postDataJSON();
     const duplicate=await post(body);
     expect(duplicate.status()).toBe(409);
     expect.soft(await duplicate.text()).toContain('已有做尾单');
     const reopen=await tab.context.request.get(entry.url());
     expect(reopen.status()).toBe(409);
     expect.soft(await reopen.text()).toContain('已有做尾单');
     expect((await post({...body,receiptId:receipts[2]})).status()).toBe(409);
    }
   }
   const analysis=await new ProductionDashboardService(f.db,new ProductionReportingService(f.db)).analysis(f.root,{q:po});
   expect(analysis.summary.qualityOrderCount).toBe(3);
   expect(analysis.items.map(i=>i.quality?.ambiguousBatchCount)).toEqual([0,0]);
   expect(analysis.items.find(i=>i.order.supplierId===supplier)?.quality?.reworkOrderCount).toBe(1);
   expect(analysis.items.find(i=>i.order.supplierId===f.supplierId)?.quality?.reworkOrderCount).toBe(2);
   const sheet=await new OrderClosureService(f.db).read(f.root,orderId);
   expect(sheet.lines[0]!.reworks).toHaveLength(3);
   expect(sheet.quality.every(q=>!q.inspected)).toBe(true);
   await page.goto(h.base+'/ui/orders?receivingBatchId='+receivingBatchId);
   await page.getByRole('button',{name:/第3次收货/}).click();
   const entries=page.locator('.order-board-history__entry');
   expect(await page.locator('.order-board-item').getByRole('link',{name:/发起返工|本厂做尾/}).count()).toBe(0);
   expect(await page.locator('.order-board-row__defective').innerText()).toContain('2 件 / 3 片');
   expect(await entries.count()).toBe(3);
   expect(await entries.nth(0).innerText()).toContain('少收40件');
   expect(await entries.nth(0).innerText()).toContain('含次品，不含废片');
   expect(await entries.nth(1).innerText()).toContain('沿用第 1 次送货单');
   expect(await entries.nth(1).innerText()).toContain('累计实收 100件');
   expect(await entries.nth(2).innerText()).toContain('TEST 另一家厂');
   expect(await entries.nth(2).innerText()).toContain('累计实收 120件');
   expect(await entries.getByRole('link',{name:'待配置工序'}).count()).toBe(3);
   expect(await entries.getByText('正在做尾').count()).toBe(0);
   await capture(page,'board');
   await page.goto(h.base+directory);
   await list.getByRole('link',{name:'查看原单'}).first().waitFor();
   expect(await list.getByRole('link',{name:'查看原单'}).count()).toBe(3);
   expect(await list.getByText('待配置工序',{exact:true}).count()).toBe(3);
   await capture(page,'tail-config');
   const id=(await f.db.query('SELECT rework_order_id FROM rework_orders WHERE source_receipt_id=$1',[receipts[2]])).rows[0].rework_order_id;
   await list.locator('a[href*="/ui/tasks/'+id+'"]').click();
   await page.getByRole('link',{name:'返回来源列表',exact:true}).first().click();
   await list.getByRole('link',{name:'查看原单'}).first().waitFor();
   expect(new URL(page.url()).searchParams.get('search')).toBe(po);
   await checkWorkTodo(id,'tail-supervisor','做尾');
   let pricing=true;
   await exerciseTail(id,async stage=>{
    await page.goto(h.base+directory);
    const item=list.getByRole('row').filter({has:page.locator('a[href*="/ui/tasks/'+id+'"]')});
    await item.waitFor();
    expect(await list.getByText('待配置工序',{exact:true}).count()).toBe(2);
    if(!stage){
     expect(await item.locator('.dx-badge').count()).toBe(0);
     if(pricing){
      pricing=false;
      await page.setViewportSize({width:1165,height:980});
      const act=item.getByRole('link',{name:'查看原单'});
      const header=list.getByRole('columnheader',{name:'操作'});
      expect.soft(await act.evaluate(el=>el.getBoundingClientRect().left)).toBeGreaterThanOrEqual(await header.evaluate(el=>el.getBoundingClientRect().left)-1);
      await capture(page,'pending-ie');
     }
     return;
    }
    await item.getByText(stage,{exact:true}).waitFor();
    expect(await item.locator('.dx-badge--'+(stage==='已完成'?'success':stage==='待 IE 核量'?'warning':'danger')).count()).toBe(1);
    await capture(page,stage==='已完成'?'tail-done':stage==='待 IE 核量'?'tail-check':'tail-active');
   });
   expect(await page.locator('.desktop-navigation a[href*="workspace=quality"]').count()).toBe(1);
   await checkBoardReturn(page,receipts[2]!,id,'做尾结束');
   await page.goto(h.base+'/ui/digital-production?workspace=quality&kind=garment');
   await page.getByText('无权查看此模块。',{exact:true}).waitFor();
   expect(await list.count()).toBe(0);
   await page.goto(h.base+'/ui/digital-production?workspace=quality');
   await list.waitFor();
  }finally{await tab.close();}
 });
 it('refreshes remaining frontline orders and shows approved finishing prices from the first history render',async()=>{
  const {f,db}=h,{po,receipts}=await fixture();
  const directory='/ui/digital-production?workspace=quality&kind=finishing&search='+encodeURIComponent(po!);
  const supervisor=await h.open(f.people['tail-supervisor']!.actorId,1165,{},directory,true);
  const jobs:{id:string;no:string}[]=[];
  try{
   const {page}=supervisor;
   const notice=page.locator('body:not(:has(.system-dialog-backdrop))').getByRole('button',{name:'我知道了',exact:true});
   await page.addLocatorHandler(notice,async()=>{await notice.click();});
   for(const receipt of receipts){
    await page.goto(h.base+directory);
    await page.locator('a[href*="receiptId='+receipt+'"]').click();
    await page.getByText(/已从源订单|已从订单回货/).waitFor();
    await page.getByRole('button',{name:'提交做尾',exact:true}).click();
    await page.locator('[data-system-dialog-kind="confirm"] button').last().click();
    await page.waitForURL(url=>url.pathname.includes('/ui/tasks/'));
    const id=new URL(page.url()).pathname.split('/').pop()!;
    await activateTail(id,'worker-b',1,1.5);
    jobs.push({id,no:(await db.query('SELECT rework_no FROM rework_orders WHERE rework_order_id=$1',[id])).rows[0].rework_no});
   }
   const mobile=await h.open(f.people['worker-b']!.actorId,390,{},'/ui/frontline/tasks?kind=worker',true);
   try{
    const worker=mobile.page,list=worker.locator('.frontline-task-list');
    for(const [index,job] of jobs.slice(0,2).entries()){
     await list.getByText(job.no,{exact:true}).click();
     await worker.getByRole('button',{name:'我已完工&上数'}).click();
     const dialog=worker.locator('.work-reporting-dialog [role="dialog"]');
     await dialog.getByRole('spinbutton').fill('1');
     const post=worker.waitForResponse(r=>r.request().method()==='POST'&&/\/work-tasks\/[^/]+\/reports$/.test(r.url()));
     await dialog.getByRole('button',{name:'确认',exact:true}).click();
     const response=await post;
     expect(response.status(),await response.text()).toBe(201);
     await worker.getByText(/项已全部报完/).waitFor();
     await worker.locator('.frontline-work-task').getByText('已完成',{exact:true}).first().waitFor();
     expect.soft(await worker.locator('.frontline-work-context').innerText()).toContain('已完成');
     await worker.screenshot({path:join(evidence,'reported-'+index+'.png'),fullPage:true});
     await worker.getByRole('button',{name:/返回任务/}).click();
     await list.getByText(jobs[2]!.no,{exact:true}).waitFor();
     for(const done of jobs.slice(0,index+1))expect.soft(await list.innerText()).not.toContain(done.no);
     await worker.screenshot({path:join(evidence,'remaining-'+index+'.png'),fullPage:true});
    }
   }finally{await mobile.close();}
   const ie=await h.open(f.people.ie!.actorId,1165,{},'/ui/my-tasks',true);
   try{
    for(const {id,no} of jobs.slice(0,2)){
     for(const isIe of [false,true]){
      const view=isIe?ie.page:page;
      if(isIe){
       await page.goto(h.base+directory);
       const row=page.getByRole('row').filter({hasText:no});
       await row.getByRole('link',{name:'查看原单'}).waitFor();
       expect.soft(await row.innerText()).toContain('待 IE 核量');
       await page.screenshot({path:join(evidence,no+'-list.png'),fullPage:true});
       await view.goto(h.base+'/ui/my-tasks');
       const todo=view.locator('.my-todo-row').filter({hasText:no}).first();
       await todo.waitFor();
       expect.soft(await todo.locator('h2').innerText()).toContain('复核做尾数量');
       await view.screenshot({path:join(evidence,no+'-todo.png'),fullPage:true});
      }
      await view.goto(h.base+'/ui/tasks/'+id+'?node='+(isIe?'final_quantity_ie_review':'whole_order_review'));
      const submit=view.getByRole('button',{name:isIe?'通过':'确认数量并提交 IE',exact:true});
      await submit.waitFor();
      if(!isIe){
       const price=view.locator('.quantity-process-price input').first();
       await price.fill('0');
       await view.locator('.quantity-review-heading').getByText('存在异常').waitFor();
       expect(await submit.getAttribute('data-ready')).toBe('false');
       await price.fill('1.50');
       await view.locator('.quantity-review-heading').getByText('全部可确认').waitFor();
      }
      const post=view.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/whole-order-review/'+(isIe?'ie-review':'approve')));
      await submit.click();
      await view.getByRole('button',{name:'确认',exact:true}).click();
      const response=await post;
      expect(response.status(),await response.text()).toBe(200);
     }
    }
   }finally{await ie.close();}
   await page.addInitScript(()=>{
    new MutationObserver(changes=>{
     if(document.querySelector('.quantity-review-heading')?.textContent?.includes('存在异常')||
       changes.some(c=>c.oldValue==='存在异常'))document.documentElement.dataset.falseAlarm='yes';
    }).observe(document,{childList:true,subtree:true,characterData:true,characterDataOldValue:true});
   });
   for(const node of ['whole_order_review','final_quantity_ie_review']){
    await page.goto(h.base+'/ui/tasks/'+jobs[0]!.id+'?view=node-history&node='+node);
    await page.locator('.quantity-review-heading').getByText('全部可确认').waitFor();
    expect.soft(await page.locator('html').getAttribute('data-false-alarm')).toBeNull();
    expect.soft(await page.locator('.quantity-review-heading').innerText()).not.toContain('可改');
    if(node==='whole_order_review')expect(await page.locator('.quantity-process-price__copy').innerText()).toContain('IE 核准单价 ¥1.5');
    expect.soft(await page.locator('.whole-order-review-flow').innerText()).not.toMatch(/N0[3-6]|返工/);
    await page.screenshot({path:join(evidence,node+'.png'),fullPage:true});
   }
   const wages=await db.query('SELECT rework_order_id,actual_quantity_snapshot::int quantity,payable_amount::float8 amount FROM rework_wage_items WHERE rework_order_id=ANY($1::uuid[])',[jobs.map(j=>j.id)]);
   expect(wages.rows).toHaveLength(2);
   for(const {id} of jobs.slice(0,2))expect(wages.rows).toContainEqual({rework_order_id:id,quantity:1,amount:1.5});
  }finally{await supervisor.close();}
 });

});
