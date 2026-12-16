import {createCraftSupplier} from '../helpers/secondary-craft-approval-fixture.js';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import {craftStepIdentity} from '@dx-rework/contracts/digital-craft';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {ProductionReportingService} from '../../apps/api/src/sourcing/production-reporting-service.js';
import {ProductionClosureService} from '../../apps/api/src/sourcing/production-closure-service.js';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';
import {SpecialCraftLibraryService} from '../../apps/api/src/production-platform/special-craft-library.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {MemberModuleBindingService} from '../../apps/api/src/access/member-module-binding-service.js';
import {readQualityWarehouseCraftOccupation} from '../../apps/api/src/production-platform/quality-warehouse-craft-occupation.js';
import {ReceivingService} from '../../apps/api/src/receiving/receiving-service.js';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)('original quality rework through the normal server',()=>{
 let h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
 beforeAll(async()=>{h=await supplychainSettingsBrowser(url!,await mkdtemp(join(tmpdir(),'dx-native-quality-routes-')),{fullApp:true,strictFactoryQcPhotos:true});configureTimelineAdoption(h.db,'fixed_v2');});
 afterAll(async()=>{if(h){try{await h.writeEvidence();}finally{await h.dispose();}}});
 it.each([false,true])('opens exact garment QC rework through normal API startup (second batch: %s)',async(secondBatch)=>{
  const f=h.f,order=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:500}),qc=f.people.qc!,warehouse=f.people.warehouse!;
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[order.caseId])).rows[0]!.cutting_order_id;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await order.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:500,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db),before=await flow.read(f.root,order.id),now=businessNow().toISOString(),day=beijingCalendarDate(businessNow());
  await flow.dispatch(warehouse,order.id,{expectedRevision:before.revision,supplierId:f.supplierId,occurredAt:now,note:'TEST original dispatch'},randomUUID());
  const sent=await flow.read(f.root,order.id),production=sent.productionId!,line=sent.lines[0]!,task=sent.tasks.find(row=>row.taskKind==='factory_production_qc')!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,task.taskId,qc.actorId,randomUUID());
  const reports=new ProductionReportingService(f.db);
  await reports.report(f.root,production,{position:1,businessDate:day,quantity:500},randomUUID());
  await reports.execute(f.root,production,'complete',{businessDate:day,confirmed:true},randomUUID());
  await reports.execute(f.root,production,'ship',{businessDate:day,confirmed:true},randomUUID());
  const receiving=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db)),closure=new OrderClosureService(f.db);
  const receiver={...warehouse,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
  const receipt=(await receiving.create(receiver,{cuttingOrderId:cut,productionOrderId:production,factoryDecisionId:null,documentQuantity:280,actualQuantity:280,attachmentIds:[await f.image(receiver)]},randomUUID())).value;
  const record=async(receiptId:string,qualifiedQuantity:number,problem:string)=>closure.recordQuality(qc,order.id,{receiptId,quantityVersion:receiptId,qualifiedQuantity,problem,timeMode:'now'},randomUUID());
  const checked=await record(receipt.receiptId,260,'TEST original twenty affected garments');
  let rest:Awaited<ReturnType<typeof record>>|undefined;
  if(secondBatch){
   const other=(await receiving.createRepeated(receiver,{receivingBatchId:receipt.receivingBatchId,cuttingOrderId:cut,productionOrderId:production,factoryDecisionId:null,source:'other_factory',documentQuantity:220,actualQuantity:220},randomUUID())).value;
   rest=await record(other.receiptId,220,'');
   const version=(await f.db.query('SELECT version FROM receiving_batches WHERE receiving_batch_id=$1',[receipt.receivingBatchId])).rows[0]!.version;
   await receiving.recordPacking({...f.root,authorizationCapability:'receiving:packing_manage'},
    {receivingBatchId:receipt.receivingBatchId,expectedVersion:version,expectedPackingRevisionId:null,packingQuantity:480,packingTime:{mode:'now'},
     packingAllocations:[{receiptId:receipt.receiptId,quantityVersion:receipt.receiptId,quantity:260,packingTime:{mode:'now'}},{receiptId:other.receiptId,quantityVersion:other.receiptId,quantity:220,packingTime:{mode:'now'}}]},randomUUID());
  }
  const facts=async()=>{
   const live=await closure.read(f.root,order.id);
   return {receipts:live.quality.map(row=>[row.receiptId,row.eventId,row.quantity,row.qualifiedQuantity]),
    intake:live.lines.map(row=>[row.actualQuantity,row.packingQuantity,row.packingAllocations]),factory:(await flow.read(f.root,order.id)).productionChecks};
  };
  const preserved=await facts();
  expect(preserved.intake[0]?.slice(0,2)).toEqual([secondBatch?500:280,secondBatch?480:0]);
  expect(preserved.receipts.map(row=>row.slice(2)).sort()).toEqual((secondBatch?[[280,260],[220,220]]:[[280,260]]).sort());
  const path='/api/rework-orders/garment-quality/drafts',body={orderId:order.id,receiptId:receipt.receiptId,quantityVersion:receipt.receiptId,eventId:checked.eventId};
  const directory=`/ui/digital-production?workspace=quality&kind=garment&status=completed&search=${encodeURIComponent(task.identity!.designStyleNo)}`;
  const tab=await h.open(qc.actorId,1165,{},directory,true);
  try{
   const entry=tab.page.getByRole('row').filter({hasText:'280 件'}).getByRole('link',{name:'查看原检查',exact:true});
   await entry.click();
   expect(new URL(tab.page.url()).searchParams.get('qualityReceipt')).toBe(receipt.receiptId);
   const inspect=tab.page.getByRole('region',{name:'本批成衣原返工',exact:true});
   const native=tab.page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===path);
   await inspect.getByRole('button',{name:'按本批问题发起返工',exact:true}).click();
   const result=await native;expect(result.status(),await result.text()).toBe(201);
   expect(result.request().postDataJSON()).toEqual(body);
   const key=result.request().headers()['idempotency-key']!,draft=await result.json();
   expect(draft).toMatchObject({receivingBatchId:receipt.receivingBatchId,reworkQuantity:20,status:'draft'});
   const detail=inspect.getByRole('link',{name:'查看原成衣返工单',exact:true});await detail.waitFor();
   const href=await detail.getAttribute('href');expect(href).toContain(`/ui/tasks/${draft.reworkOrderId}`);
   const post=(data:typeof body,idempotencyKey=randomUUID())=>tab.context.request.post(h.base+path,{headers:{'idempotency-key':idempotencyKey},data});
   const replay=await post(body,key);expect(replay.status()).toBe(201);expect(replay.headers()['idempotency-replayed']).toBe('true');
   expect((await replay.json()).reworkOrderId).toBe(draft.reworkOrderId);
   const duplicates=await Promise.all([post(body),post(body)]);
   for(const response of duplicates){expect(response.status()).toBe(201);expect((await response.json()).reworkOrderId).toBe(draft.reworkOrderId);}
   expect((await post({...body,eventId:randomUUID()},key)).status()).toBe(409);
   expect((await post({...body,quantityVersion:randomUUID()})).status()).toBe(409);
   if(rest)expect((await post({...body,receiptId:rest.receiptId,quantityVersion:rest.receiptId,eventId:rest.eventId})).status()).toBe(409);
   const links=(await f.db.query(`SELECT r.rework_order_id,r.source_garment_qc_event_id,r.source_receiving_batch_id,l.line_id
    FROM rework_orders r JOIN digital_production_child_lines l ON l.child_id=r.rework_order_id AND l.module='rework'
    WHERE l.production_order_id=$1`,[order.id])).rows;
   expect(links).toEqual([{rework_order_id:draft.reworkOrderId,source_garment_qc_event_id:checked.eventId,source_receiving_batch_id:receipt.receivingBatchId,line_id:line.lineId}]);
   expect(await facts()).toEqual(preserved);
   await tab.page.getByRole('button',{name:'返回来源',exact:true}).click();await entry.waitFor();
   expect(new URL(tab.page.url()).searchParams.get('search')).toBe(task.identity!.designStyleNo);
  }finally{await tab.close();}
  if(!secondBatch){
   const denied=await h.open(warehouse.actorId,1165,{},'/ui/my-tasks',true);
   try{expect((await denied.context.request.post(h.base+path,{headers:{'idempotency-key':randomUUID()},data:body})).status()).toBe(403);}
   finally{await denied.close();}
   const qcCapability=await h.dedicated('quality_control','TEST normal exact source revoke');
   await f.access.assignRole(h.admin,{userId:qcCapability.id,roleCode:'finance_read',reason:'TEST keep identity through QC revocation'});
   const originalScope=await h.open(qcCapability.id,1165,{},'/ui/my-tasks',true);
   try{
    await f.access.revokeRole(h.admin,qcCapability.assignmentId,'TEST same-cookie exact quality withdrawal');
    const withoutRole=await originalScope.context.request.post(h.base+path,{headers:{'idempotency-key':randomUUID()},data:body});
    expect(withoutRole.status()).toBe(403);
   }finally{await originalScope.close();}
  }
 });
 it('keeps the historical whole-order QC photo attached to its real unstepped return and PO',async()=>{
  const f=h.f,qc=f.people.qc!,quantity=40;
  configureTimelineAdoption(f.db,'legacy');
  try{
   const order=await f.bulkReady('印花',undefined,1,f.sourcing,{quantity,preshrink:'无需预缩'});
   // Seed the historical workflow marker before any cut/return/QC fact; all later actions use the original services.
   const client=await f.db.connect();
   try{
    await client.query('BEGIN');
    await client.query('ALTER TABLE digital_bulk_preparations DISABLE TRIGGER digital_bulk_preparation_immutable');
    const result=await client.query("UPDATE digital_bulk_preparations SET workflow_version=1,sla_snapshot_id=NULL,approval_snapshot_id=(SELECT sourcing_approval_snapshot_id FROM sourcing_approval_snapshots WHERE sourcing_case_id=$2 ORDER BY approved_at DESC LIMIT 1) WHERE preparation_id=$1",[order.preparationId,order.caseId]);
    expect(result.rowCount).toBe(1);
    await client.query('ALTER TABLE digital_bulk_preparations ENABLE TRIGGER digital_bulk_preparation_immutable');
    await client.query('COMMIT');
   }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
   const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[order.caseId])).rows[0]!.cutting_order_id;
   const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
   await order.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:quantity,attachmentIds:[await f.image(cutter)]},randomUUID());
   const flow=new FactoryFlowService(f.db),initial=await flow.read(f.root,order.id);
   expect(initial.batchMode).toBe(false);expect(initial.craftSteps).toBeUndefined();
   const moved=await flow.logistics(f.root,order.id,{expectedRevision:initial.revision,kind:'工艺发出',occurredAt:businessNow().toISOString(),supplier:'TEST original print',note:'TEST whole dispatch'},randomUUID());
   const returned=await flow.logistics(f.root,order.id,{expectedRevision:moved.revision,kind:'工艺回仓',occurredAt:businessNow().toISOString(),supplier:'TEST original print',note:'TEST whole return'},randomUUID());
   const returnFactId=returned.currentReturn!.factId,lineId=returned.lines[0]!.lineId;
   const task=returned.tasks.find(task=>task.taskKind==='bulk_qc')!;
   await new DigitalProductionTaskService(f.db).reassign(f.root,task.taskId,qc.actorId,randomUUID());
   const tab=await h.open(qc.actorId,1165,{},`/ui/digital-production?factory=${order.id}&factoryAction=qc&line=${lineId}`);
   try{
    await tab.context.route('https://private.example.test/**',async route=>{
     const form=await new Response(route.request().postDataBuffer(),{headers:{'content-type':route.request().headers()['content-type']!}}).formData();
     const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
     expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
     await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
     await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
    });
    const path=`/api/digital-production/orders/${order.id}/factory-flow`,response=(suffix:string)=>tab.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===path+suffix);
    const group=tab.page.getByRole('group',{name:'QC检查／复查',exact:true});
    await group.getByRole('combobox',{name:/^本次结论/}).selectOption('合格');
    await group.getByRole('button',{name:/^本单资料 · .*检查图片$/}).click();
    const documents=tab.page.getByRole('region',{name:'本单资料',exact:true});
    const upload=documents.getByLabel('可选图片',{exact:true});
    await upload.waitFor();
    const intent=response('/upload-intents');
    await upload.setInputFiles({name:'TEST historical quality.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
    const granted=await intent;expect(granted.status(),await granted.text()).toBe(200);
    const {attachmentId}=await granted.json(),intentBody=granted.request().postDataJSON();
    expect(intentBody.qcScope).toEqual({preparationId:order.preparationId,stepRef:null,returnFactId,lineId});
    expect((await tab.context.request.post(h.base+path+'/upload-intents',{data:{...intentBody,qcScope:{...intentBody.qcScope,stepRef:randomUUID()}}})).status()).toBe(403);
    await documents.getByRole('img',{name:'待提交的检查照片',exact:true}).waitFor();
    await documents.getByRole('button',{name:'返回来源',exact:true}).click();
    const posted=response('/qc');await group.getByRole('button',{name:'保存检查／复查',exact:true}).click();
    const saved=await posted;expect(saved.status(),await saved.text()).toBe(200);
    expect(saved.request().postDataJSON()).toMatchObject({returnFactId,checks:[{lineId,attachmentIds:[attachmentId]}]});
    const reality=await flow.read(qc,order.id),check=reality.checks.find(check=>check.returnFactId===returnFactId&&check.lineId===lineId)!;
    expect(check.attachmentIds).toEqual([attachmentId]);expect(reality.allQc).toBe(true);
    expect((await f.db.query('SELECT step_ref,return_fact_id,line_id FROM digital_factory_qc_upload_scopes WHERE attachment_id=$1',[attachmentId])).rows).toEqual([{step_ref:null,return_fact_id:returnFactId,line_id:lineId}]);
   }finally{await tab.close();}
  }finally{configureTimelineAdoption(f.db,'fixed_v2');}
 });
 it('opens original craft rework and keeps the exact physical QC scope and admission on normal startup',async()=>{
  const f=h.f,warehouse=f.people.warehouse!,qc=f.people.qc!,maker=f.people['pattern-room-worker']!,owner=f.people.owner!,quantity=100;
  const approver=await h.dedicated('owner_group','TEST exact craft approver');
  await f.access.ensureOrganizationPolicy();
  await new MemberModuleBindingService(f.db).run(f.root.actorId,{li_zhonghao:owner.actorId,wu_yunfeng:approver.id,li_junyue:f.root.actorId},true);
  const name='TEST original craft routing',rule={minutes:120,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
  const special=await new SpecialCraftLibraryService(f.db).save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:rule,bulk:rule}},randomUUID());
  const craftStep={craftKind:'special' as const,sequence:1,specialCraft:special},order=await f.bulkReady('特殊工艺',undefined,1,f.sourcing,{quantity,craftSteps:[craftStep]});
  // Initial quotation assembly/assignment is fixture setup; all later supplier,
  // approval, warehouse motion, QC and original draft commands are native.
  const rowId=randomUUID(),quote=(await f.db.query('SELECT document,assignments FROM digital_quotation_documents WHERE production_order_id=$1',[order.id])).rows[0]!;
  const existing=Object.fromEntries(quote.document.rows.map((row:{rowId:string})=>[row.rowId,{kind:'material',stage:'development',sourceRef:row.rowId}]));
  await f.db.query('UPDATE digital_quotation_documents SET assembly=$2,document=$3,assignments=$4 WHERE production_order_id=$1',[order.id,
   JSON.stringify({schemaVersion:1,sourceVersion:1,roundNumber:1,fingerprint:'TEST native draft startup basis',rows:{...existing,[rowId]:{kind:'craft',stage:'bulk',sourceRef:`craft:bulk:${craftStepIdentity(craftStep)}`,craftRef:{libraryId:special.id,libraryVersion:special.version}}}}),
   JSON.stringify({...quote.document,rows:[...quote.document.rows,{rowId,section:'外发工序',category:'工艺',name,specification:'TEST',unit:'件',supplier:'',consumption:'1',unitPrice:null}]}),
   JSON.stringify([...quote.assignments,{rowId,technicalAssigneeId:null,priceAssigneeId:maker.actorId,priceRole:'pattern_room_worker'}])]);
  const quotes=new DigitalQuotationService(f.db,true),scope={kind:'order' as const,id:order.id};
  const craftSupplierId=await createCraftSupplier(f);
  await quotes.writeSecondaryCraft(maker,scope,rowId,'submit',{mode:'outsourced',supplierId:craftSupplierId,expectedVersion:0,applicableQuantity:String(quantity),unit:'件',unitPrice:'2',attachmentIds:[],note:'TEST original authorized craft quote'},randomUUID());
  await quotes.writeSecondaryCraft({...owner,actorId:approver.id},scope,rowId,'decision',{expectedVersion:1,decision:'approved'},randomUUID());
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[order.caseId])).rows[0]!.cutting_order_id;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await order.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:quantity,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db,readQualityWarehouseCraftOccupation),initial=await flow.read(f.root,order.id),step=initial.craftSteps![0]!,lineId=initial.lines[0]!.lineId;
  const logistics=initial.tasks.find(task=>task.taskKind==='process_logistics'&&task.stepRef===step.stepId)!;
  const motion={preparationId:order.preparationId,taskId:logistics.taskId,stepRef:step.stepId,factoryId:craftSupplierId,lines:[{lineId,quantity}],occurredAt:businessNow().toISOString(),note:'TEST original returned craft pieces'};
  const sent=await flow.warehouseCraftMotion(warehouse,order.id,{...motion,kind:'send',sourceFactId:null,expectedRevision:initial.revision},randomUUID());
  const sendFact=sent.facts.find(fact=>fact.kind==='工艺发出')!;
  const moved=async(amount:number,revision:number)=>flow.warehouseCraftMotion(warehouse,order.id,{...motion,lines:[{lineId,quantity:amount}],
   kind:'return',sourceFactId:sendFact.factId,expectedRevision:revision},randomUUID());
  const first=await moved(40,sent.revision),second=await moved(40,first.revision),returned=await moved(20,second.revision);
  const returns=returned.facts.filter(fact=>fact.kind==='工艺回仓'),[a,b,returnedFact]=returns as [typeof returns[number],typeof returns[number],typeof returns[number]];
  const quality=(await flow.read(f.root,order.id)).tasks.find(task=>task.taskKind==='bulk_qc'&&task.stepRef===step.stepId)!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,quality.taskId,qc.actorId,randomUUID());
  const qcTab=await h.open(qc.actorId,1165,{},`/ui/digital-production?factory=${order.id}&factoryAction=qc`);
  let startUpload!:()=>void,allowUpload!:()=>void;
  const started=new Promise<void>(resolve=>{startUpload=resolve;}),released=new Promise<void>(resolve=>{allowUpload=resolve;});
  try{
   const page=qcTab.page,batch=page.locator('label').filter({hasText:'回仓批次'}).locator('select'),panel=page.getByRole('group',{name:'本批检查与放行'});
   const upload=panel.getByLabel('检查照片（可选）');
   const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
   await qcTab.context.route('https://private.example.test/**',async route=>{
    const request=route.request();if(request.method()!=='POST')return route.abort();
    const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
    const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
    expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
    await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
    if(file.name.includes('QC-A')){startUpload();await released;}
    await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
   });
   const path=`/api/digital-production/orders/${order.id}/factory-flow`;
   const response=(suffix:string)=>page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===path+suffix);
   const attach=(name:string)=>upload.setInputFiles({name,mimeType:'image/png',buffer:png});
   await batch.selectOption(a.factId);
   await panel.getByLabel('问题',{exact:true}).fill('TEST A 的问题不能切到 B');
   const intentA=response('/upload-intents');await attach('TEST-QC-A.png');
   const grantedA=await intentA;expect(grantedA.status(),await grantedA.text()).toBe(200);
   const photoA=(await grantedA.json()).attachmentId;
   await started;
   await batch.selectOption(b.factId);
   expect(await panel.getByLabel('问题',{exact:true}).inputValue()).toBe('');
   expect(await panel.getByAltText('待提交的检查照片').count()).toBe(0);
   const doneA=response('/attachments/'+photoA+'/finalize');allowUpload();expect((await doneA).status()).toBe(200);
   await batch.selectOption(a.factId);await panel.getByAltText('待提交的检查照片').waitFor();
   await batch.selectOption(b.factId);
   expect(await panel.getByAltText('待提交的检查照片').count()).toBe(0);
   const intentB=response('/upload-intents');await attach('TEST-QC-B.png');const grantedB=await intentB;expect(grantedB.status()).toBe(200);
   const photoB=(await grantedB.json()).attachmentId;await panel.getByAltText('待提交的检查照片').waitFor();
   const before=((await flow.read(f.root,order.id)).checks).length;
   const bad=await qcTab.context.request.post(h.base+path+'/qc',{headers:{'idempotency-key':randomUUID()},data:{expectedRevision:(await flow.read(f.root,order.id)).revision,
     stepRef:step.stepId,returnFactId:b.factId,note:'TEST no cross-batch writes',checks:[{lineId,result:'合格',attachmentIds:[photoB,photoA]}]}});
   expect(bad.status()).toBe(409);
   expect((await bad.json()).error.photos).toEqual([{attachmentId:photoA,lineId,reason:'wrong_scope'}]);
   await expect(flow.qc(qc,order.id,{expectedRevision:(await flow.read(f.root,order.id)).revision,stepRef:step.stepId,returnFactId:b.factId,note:'',
    checks:[{lineId,result:'合格',problem:'',treatment:'',attachmentIds:[photoA]}]},randomUUID()))
    .rejects.toMatchObject({statusCode:409,photos:[{attachmentId:photoA,lineId,reason:'wrong_scope'}]});
   expect((await flow.read(f.root,order.id)).checks).toHaveLength(before);
   const legacy=await f.image(qc);
   const untraceable=await qcTab.context.request.post(h.base+path+'/qc',{headers:{'idempotency-key':randomUUID()},data:{expectedRevision:(await flow.read(f.root,order.id)).revision,
    stepRef:step.stepId,returnFactId:b.factId,checks:[{lineId,result:'合格',attachmentIds:[photoB,legacy]}]}});
   expect(untraceable.status()).toBe(409);expect((await untraceable.json()).error.photos).toEqual([{attachmentId:legacy,lineId,reason:'untraceable'}]);
   expect((await flow.read(f.root,order.id)).checks).toHaveLength(before);
   const secondIntentB=response('/upload-intents');await attach('TEST-QC-B-old-context.png');const additional=(await (await secondIntentB).json()).attachmentId;
   await panel.getByAltText('待提交的检查照片').nth(1).waitFor();
   // Same form as an operator who still has one unfinished pre-upgrade file.
   // Remove only the staged origin; its actual bytes/owner and B's other origin remain intact.
   await f.db.query('DELETE FROM digital_factory_qc_upload_scopes WHERE attachment_id=$1',[additional]);
   await panel.locator('label').filter({hasText:'检查结论'}).locator('select').selectOption('合格');
   await panel.getByLabel('处理及后续安排',{exact:true}).fill('TEST B 的处理说明保持');
   const rejected=response('/qc');await panel.getByRole('button',{name:'保存本批检查'}).click();
   const notSaved=await rejected;expect(notSaved.status()).toBe(409);
   expect((await notSaved.json()).error.photos).toEqual([{attachmentId:additional,lineId,reason:'untraceable'}]);
   await panel.getByText('此图无法用于本批本行，请只移除此图并按需重选。',{exact:true}).waitFor();
   expect(await panel.getByLabel('处理及后续安排',{exact:true}).inputValue()).toBe('TEST B 的处理说明保持');
   await panel.getByRole('button',{name:'移除本次图片 2',exact:true}).click();
   const save=response('/qc');await panel.getByRole('button',{name:'保存本批检查'}).click();
   const accepted=await save;expect(accepted.status(),await accepted.text()).toBe(200);
   const request=accepted.request(),payload=request.postDataJSON();
   expect(payload).toMatchObject({returnFactId:b.factId,checks:[{lineId,attachmentIds:[photoB],treatment:'TEST B 的处理说明保持'}]});
   const original=(await accepted.json()).checks.find((item:{returnFactId:string})=>item.returnFactId===b.factId);
   expect(original).toMatchObject({lineId,attachmentIds:[photoB],result:'合格'});
   const stored=await f.db.query(`SELECT q.check_id,q.return_fact_id,q.line_id,a.entity_type,a.entity_id,s.return_fact_id AS upload_batch
    FROM digital_factory_qc q JOIN attachments a ON a.attachment_id=ANY(q.attachment_ids)
    JOIN digital_factory_qc_upload_scopes s USING(attachment_id) WHERE q.check_id=$1`,[original.checkId]);
   expect(stored.rows).toEqual([{check_id:original.checkId,return_fact_id:b.factId,line_id:lineId,entity_type:'digital_factory_qc',entity_id:original.checkId,upload_batch:b.factId}]);
   const replay=await qcTab.context.request.post(h.base+path+'/qc',{headers:{'idempotency-key':request.headers()['idempotency-key']!},data:payload});
   expect(replay.status()).toBe(200);expect((await flow.read(f.root,order.id)).checks).toHaveLength(before+1);
   const read=await qcTab.context.request.get(h.base+path+'/original-attachments/'+photoB+'?'+new URLSearchParams({
    checkId:original.checkId,returnFactId:b.factId,lineId,stepRef:step.stepId}),{maxRedirects:0});
   expect(read.status()).toBe(302);
   const state=await flow.read(f.root,order.id);
   await expect(flow.qc(qc,order.id,{expectedRevision:state.revision,stepRef:step.stepId,returnFactId:a.factId,note:'',
    checks:[{lineId,result:'合格',problem:'',treatment:'',attachmentIds:[photoA,photoB]}]},randomUUID())).rejects.toMatchObject({statusCode:409});
   const compatible=await flow.qc(qc,order.id,{expectedRevision:state.revision,stepRef:step.stepId,returnFactId:a.factId,note:'兼容旧暂存图',
    checks:[{lineId,result:'合格',problem:'',treatment:'',attachmentIds:[photoA,legacy]}]},randomUUID());
   expect(compatible.checks.find(item=>item.returnFactId===a.factId)?.attachmentIds).toEqual([photoA,legacy]);
   const exactRoute='/ui/digital-production?'+new URLSearchParams({factory:order.id,factoryAction:'qc',line:lineId,
    qualityReturn:returnedFact.factId,qualityStep:step.stepId,qualityTask:quality.taskId});
   await page.goto(h.base+exactRoute);
   const fixed=page.getByRole('region',{name:'本批原工艺检查',exact:true});
   await fixed.getByLabel('本次实际检查片数',{exact:true}).fill('20');
   await fixed.getByLabel('本次实际合格片数',{exact:true}).fill('0');
   await fixed.getByLabel('质量问题',{exact:true}).fill('TEST twenty affected pieces');
   const fixedIntent=response('/upload-intents');
   await fixed.getByLabel('上传质检报告图片',{exact:true}).setInputFiles({name:'TEST-QC-C-fixed.png',mimeType:'image/png',buffer:png});
   const fixedGrant=await fixedIntent;expect(fixedGrant.status(),await fixedGrant.text()).toBe(200);
   expect(fixedGrant.request().postDataJSON().qcScope).toEqual({preparationId:order.preparationId,stepRef:step.stepId,returnFactId:returnedFact.factId,lineId});
   const fixedPhoto=(await fixedGrant.json()).attachmentId;await fixed.getByAltText('待提交质检报告 1').waitFor();
   const exactSaved=response('/qc');await fixed.getByRole('button',{name:'保存本批检查',exact:true}).click();
   const checkedReply=await exactSaved;expect(checkedReply.status(),await checkedReply.text()).toBe(200);
   expect((await checkedReply.json()).checks.find((item:{returnFactId:string})=>item.returnFactId===returnedFact.factId))
    .toMatchObject({lineId,attachmentIds:[fixedPhoto],quantityScope:{inspectedQuantity:20,qualifiedQuantity:0,problemQuantity:20}});


  }finally{allowUpload();await qcTab.close();}
  const checked=await flow.read(f.root,order.id);
  const proof=checked.checks.find(row=>row.returnFactId===returnedFact.factId)!;
  const snapshot=async()=>{
   const detail=await flow.read(f.root,order.id);
   return {facts:detail.facts,checks:detail.checks,release:detail.batches?.find(batch=>batch.factId===returnedFact.factId)?.rows};
  };
  const before=await snapshot(),path='/api/rework-orders/craft-quality/drafts';
  const payload={scope:{orderId:order.id,preparationId:order.preparationId,stepRef:step.stepId,returnFactId:returnedFact.factId,lineId,checkId:proof.checkId},execution:'factory',quantity:20};
  const tab=await h.open(qc.actorId,1165,{},'/ui/digital-production?workspace=quality&kind=craft&status=completed',true);
  try{
   await tab.page.locator(`a[href*="qualityReturn=${returnedFact.factId}"]`).filter({hasText:'查看原检查'}).click();
   const panel=tab.page.getByRole('region',{name:'本批原工艺检查',exact:true});
   await panel.getByRole('textbox',{name:'本次实际返工片数',exact:true}).fill('20');
   const sentDraft=tab.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===path);
   await panel.getByRole('button',{name:'打开原返工草稿',exact:true}).click();
   const actual=await sentDraft;expect(actual.status(),await actual.text()).toBe(201);expect(actual.request().postDataJSON()).toEqual(payload);
   const body=await actual.json(),key=actual.request().headers()['idempotency-key']!;
   expect(body).toMatchObject({status:'draft',reworkQuantity:20,processingFactory:{type:'supplier',supplierId:craftSupplierId},originalCraftQuality:{checkId:proof.checkId,unit:'片',execution:'factory'}});
   await panel.getByRole('link',{name:'查看原返工单',exact:true}).waitFor();
   const post=(data:typeof payload,idempotencyKey=randomUUID())=>tab.context.request.post(h.base+path,{headers:{'idempotency-key':idempotencyKey},data});
   const replay=await post(payload,key);expect(replay.status()).toBe(201);expect(replay.headers()['idempotency-replayed']).toBe('true');
   expect((await replay.json()).reworkOrderId).toBe(body.reworkOrderId);
   expect((await post({...payload,scope:{...payload.scope,checkId:randomUUID()}})).status()).toBe(409);
   expect((await post({...payload,scope:{...payload.scope,stepRef:randomUUID()}})).status()).toBe(403);
   expect((await f.db.query('SELECT count(*)::int AS count FROM rework_orders WHERE source_craft_qc_check_id=$1',[proof.checkId])).rows[0]!.count).toBe(1);
   expect(await snapshot()).toEqual(before);
   const denied=await h.open(warehouse.actorId,1165,{},'/ui/my-tasks',true);
   try{expect((await denied.context.request.post(h.base+path,{headers:{'idempotency-key':randomUUID()},data:payload})).status()).toBe(403);}
   finally{await denied.close();}
  }finally{await tab.close();}
 });
});
