import {GarmentInspectionService} from '../../apps/api/src/production-platform/garment-inspection-service.js';
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
import {ReceivingService} from '../../apps/api/src/receiving/receiving-service.js';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DeliveryCalendarQuery} from '../../apps/api/src/production-platform/delivery-calendar-query.js';
import {DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {DeliveryCalendarFiltersSchema} from '@dx-rework/contracts/delivery-calendar';
import type {PackingTimeInput} from '@dx-rework/contracts';
import {JourneyFactRepository} from '../../apps/api/src/production-platform/journey-fact-repository.js';
import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {JourneyFilterSchema} from '@dx-rework/contracts/digital-production-journey';
import {ProductionStatisticsQuery} from '../../apps/api/src/production-platform/production-statistics-query.js';
import {DigitalAnalysisFilterSchema} from '@dx-rework/contracts/digital-production-analysis';
import {packingSlaEvidence} from '../../apps/api/src/production-platform/packing-sla-evidence.js';
import {readPackingQualityCoverage,effectivePackingQuantity,effectivePackingQuantitySql} from '../../apps/api/src/production-platform/packing-quality-coverage.js';

vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)('effective native packing across receiving batches',()=>{
 let f:Awaited<ReturnType<typeof businessAnchorFixture>>,receiving:ReceivingService,closure:OrderClosureService;
 beforeAll(async()=>{f=await businessAnchorFixture(url!);receiving=new ReceivingService(f.db);closure=new OrderClosureService(f.db);});
 afterAll(async()=>{await f?.dispose();});
 const packer=()=>({...f.root,authorizationCapability:'receiving:packing_manage',authorizationCapabilities:['receiving:packing_manage']});
 const corrector=()=>({...f.root,authorizationCapability:'receiving:correct',authorizationCapabilities:['receiving:correct']});
 const receiver=()=>({...f.people.warehouse!,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']});
 const row=async(id:string)=>(await receiving.board('2026-11-01','2026-11-30','','all',1,15,id)).rows[0]!;
 const pack=async(id:string,quantity:number,packingTime?:PackingTimeInput)=>{const current=await row(id);return receiving.recordPacking(packer(),{receivingBatchId:id,expectedVersion:current.version,expectedPackingRevisionId:current.packingRevisionId,packingQuantity:quantity,...(packingTime?{packingTime}:{})},randomUUID());};
 const ready=async(quantity=100)=>{
  const made=await f.bulkReady('无',undefined,1,f.sourcing,{quantity,accessory:true});
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[made.caseId])).rows[0]!.cutting_order_id as string;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await made.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:quantity,attachmentIds:[await f.image(cutter)]},randomUUID());
  return {...made,cut};
 };
 it('keeps 80 through a new empty batch, then100 and a Root decrease90 in all original readers, without inventing A',async()=>{
  const scene=await f.scene('2026-11-09T08:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work);
  const made=await run(ready),identity=new DigitalProductionIdentityService(f.db,true),order=await run(()=>identity.read(f.root,made.id));
  const filters=DeliveryCalendarFiltersSchema.parse({search:order.designStyleNo}),due=order.lines[0]!.customerDeliveryDate!,calendar=new DeliveryCalendarQuery(f.db);
  const day=()=>calendar.day(f.root,filters,due);
  const before=await run(day);expect(before.items[0]!.rawPackedQty).toBe(0);expect(before.daySummary.pendingQty).toBe(100);
  expect((await f.db.query('SELECT count(*)::int n FROM receiving_packing_revisions')).rows[0]!.n).toBe(0);
  const first=(await run(async()=>receiving.create({...f.root,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']},{cuttingOrderId:made.cut,documentQuantity:80,actualQuantity:80,receivedDate:'2026-11-08',attachmentIds:[await f.image(f.root)]},randomUUID()))).value;
  await run(async()=>{const q=(await closure.read(f.root,made.id)).quality!.find(q=>q.receiptId===first.receiptId)!;await closure.recordQuality(f.root,made.id,{receiptId:q.receiptId,quantityVersion:q.quantityVersion,occurredAt:'2026-11-09T08:00:00+08:00',qualifiedQuantity:q.quantity,problem:''},randomUUID());});
  await run(()=>pack(first.receivingBatchId,80));const stale=await run(()=>row(first.receivingBatchId));
  const second=(await run(async()=>receiving.create(receiver(),{cuttingOrderId:made.cut,documentQuantity:20,actualQuantity:20,attachmentIds:[await f.image(receiver())]},randomUUID()))).value;
  await run(async()=>{const q=(await closure.read(f.root,made.id)).quality!.find(q=>q.receiptId===second.receiptId)!;await closure.recordQuality(f.root,made.id,{receiptId:q.receiptId,quantityVersion:q.quantityVersion,occurredAt:'2026-11-09T08:00:00+08:00',qualifiedQuantity:q.quantity,problem:''},randomUUID());});
  expect(second.receivingBatchId).not.toBe(first.receivingBatchId);
  expect((await run(()=>row(second.receivingBatchId))).packingQuantity).toBe(80);const style=(await run(()=>row(second.receivingBatchId))).styleNo;expect((await run(()=>receiving.board('2026-11-01','2026-11-30',style,'all'))).totalCount).toBe(1);expect((await run(()=>receiving.board('2026-11-01','2026-11-30',style,'missing_packing'))).totalCount).toBe(0);
  expect((await run(()=>closure.read(f.root,made.id))).lines[0]!.packingQuantity).toBe(80);
  expect((await run(day)).daySummary).toMatchObject({orderedQty:100,packedQty:80,pendingQty:20});
  await run(()=>pack(second.receivingBatchId,100));
  await expect(run(()=>receiving.recordPacking(packer(),{receivingBatchId:first.receivingBatchId,expectedVersion:stale.version,expectedPackingRevisionId:stale.packingRevisionId,packingQuantity:90},randomUUID()))).rejects.toMatchObject({statusCode:409});
  const current=await run(()=>row(second.receivingBatchId));
  await expect(run(()=>receiving.recordPacking({...receiver(),authorizationCapability:'receiving:packing_manage',authorizationCapabilities:['receiving:packing_manage']},{receivingBatchId:second.receivingBatchId,expectedVersion:current.version,expectedPackingRevisionId:current.packingRevisionId,packingQuantity:90},randomUUID()))).rejects.toMatchObject({statusCode:403});
  const input={receivingBatchId:second.receivingBatchId,expectedVersion:current.version,expectedPackingRevisionId:current.packingRevisionId,packingQuantity:90},key=randomUUID();
  await run(()=>receiving.recordPacking(packer(),input,key));await run(()=>receiving.recordPacking(packer(),input,key));
  const sheet=await run(()=>closure.read(f.root,made.id));expect(sheet.lines).toHaveLength(1);expect(sheet.lines[0]).toMatchObject({orderedQuantity:100,packingQuantity:90});
  expect((await run(()=>row(first.receivingBatchId))).packingQuantity).toBe(90);
  expect((await run(day)).daySummary).toMatchObject({orderedQty:100,packedQty:90,pendingQty:10});const analysis=await run(async()=>receiving.analysis(packer(),{startDate:'2026-11-01',endDate:'2026-11-30',q:(await row(second.receivingBatchId)).styleNo}));expect(analysis.items[0]).toMatchObject({packingQuantity:'90',packingDifference:'-10'});
  const debt=await run(()=>calendar.day(f.root,filters,'2099-01-01'));expect(debt.overdueAsOfTodaySummary.pendingQty!+debt.pendingBeforeSelectedNotYetOverdueSummary.pendingQty!).toBe(10);
  expect((await f.db.query('SELECT count(*)::int n FROM receiving_packing_revisions')).rows[0]!.n).toBe(3);
  expect(packingSlaEvidence(sheet).facts['garment_packing:'+order.lines[0]!.lineId]?.completedAt).toBeUndefined();
  // Removing a source receipt is not evidence that packing was revoked. Keep
  // its head identity unknown, never resurrect80 or fabricate a new zero.
  const removing=await run(()=>row(second.receivingBatchId));await run(()=>receiving.deleteBatch(corrector(),second.receivingBatchId,removing.version));
  expect(await run(()=>row(first.receivingBatchId))).toMatchObject({packingRevisionId:sheet.lines[0]!.packingRevisionId,packingQuantity:null,packingScopeUnresolved:true});
  expect((await run(day)).daySummary).toMatchObject({packedQty:null,pendingQty:null,unknownQuantityPoCount:1});
  expect((await run(()=>closure.read(f.root,made.id))).collection).toMatchObject({shipmentQuantity:null,unknownPackingLineCount:1});
  const statistics=await run(()=>new ProductionStatisticsQuery(f.db).list(f.root,DigitalAnalysisFilterSchema.parse({from:'2026-11-09',to:'2026-11-09',view:'production',lineId:order.lines[0]!.lineId})));
  expect(statistics.result.rows[0]).toMatchObject({line:{packing:null},remaining:null,quantityComplete:null});expect(statistics.result.metrics.packed.value).toBeNull();expect(statistics.result.unknown.some(value=>value.key==='packed'&&value.lineId===order.lines[0]!.lineId)).toBe(true);
  await run(()=>pack(first.receivingBatchId,80));expect((await run(day)).daySummary).toMatchObject({packedQty:80,pendingQty:20});
  const last=await run(()=>row(first.receivingBatchId));await run(()=>receiving.deleteBatch(corrector(),first.receivingBatchId,last.version));
  expect((await run(day)).daySummary).toMatchObject({packedQty:null,pendingQty:null,unknownQuantityPoCount:1});

 });
 it('records actual packing both before and after a receipt inspection without inferring any passed-piece count',async()=>{
  const scene=await f.scene('2026-11-11T08:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work);
  await run(async()=>{
   const made=await ready(24),intake=(await receiving.create(receiver(),{cuttingOrderId:made.cut,documentQuantity:24,actualQuantity:24,attachmentIds:[await f.image(receiver())]},randomUUID())).value;
   const check=async()=>{
    const sheet=await closure.read(f.root,made.id);
    const line=sheet.lines[0]!;
    expect(line).toMatchObject({actualQuantity:24,packingQuantity:24,effectivePackingQuantity:24});
    expect(sheet.collection?.shipmentQuantity).toBe(24);
    const limits=await readPackingQualityCoverage(f.db,[made.id]);
    expect(effectivePackingQuantity(24,24,limits.get(line.lineId)??null)).toBe(24);
    return sheet.quality![0]!;
   };
   await pack(intake.receivingBatchId,24,{mode:'now'});
   const receipt=await check();
   expect(receipt.inspected).toBe(false);
   const service=new GarmentInspectionService(f.db);
   const body={quantityVersion:receipt.quantityVersion,expectedEventId:null,result:'unqualified' as const,attachmentIds:[await f.image(f.root)]};
   const key=randomUUID(),saved=await service.record(f.root,receipt.receiptId,body,key);
   expect(await service.record(f.root,receipt.receiptId,body,key)).toEqual(saved);
   expect(await check()).toMatchObject({result:'unqualified',inspected:true,qualifiedQuantity:null});
   await expect(service.record(f.root,receipt.receiptId,body,randomUUID())).rejects.toMatchObject({statusCode:409});
   await service.record(f.root,receipt.receiptId,{...body,expectedEventId:saved.eventId,result:'qualified',attachmentIds:[await f.image(f.root)]},randomUUID());
   expect(await check()).toMatchObject({result:'qualified',inspected:true,qualifiedQuantity:null});
  });
 });
 it('keeps actual instant/date distinct from recording and does not turn pre-QC packing into a later actual completion',async()=>{
  const scene=await f.scene('2026-11-10T08:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work),made=await run(ready);
  const receipt=(await run(async()=>receiving.create(receiver(),{cuttingOrderId:made.cut,documentQuantity:100,actualQuantity:100,attachmentIds:[await f.image(receiver())]},randomUUID()))).value;
  await run(()=>pack(receipt.receivingBatchId,100,{mode:'now'}));
  await f.advance(scene,'2026-11-10T09:00:00+08:00');
  await run(async()=>{const sheet=await closure.read(f.root,made.id),quality=sheet.quality![0]!;await closure.recordQuality(f.root,made.id,{receiptId:quality.receiptId,quantityVersion:quality.quantityVersion,occurredAt:'2026-11-10T09:00:00+08:00',qualifiedQuantity:quality.quantity,problem:''},randomUUID());});
  let sheet=await run(()=>closure.read(f.root,made.id));const fact=()=>packingSlaEvidence(sheet).facts['garment_packing:'+sheet.lines[0]!.lineId]!;
  expect(fact().businessCompleted).toBe(true);expect(fact().completedAt).toBeUndefined();
  await f.advance(scene,'2026-11-10T10:00:00+08:00');await run(()=>pack(receipt.receivingBatchId,100,{mode:'instant',value:'2026-11-10T09:30:00+08:00'}));
  sheet=await run(()=>closure.read(f.root,made.id));expect(fact().completedAt).toBe('2026-11-10T01:30:00.000Z');expect(sheet.lines[0]!.packingRecordedAt).toBe('2026-11-10T02:00:00.000Z');
  const physical=await run(()=>new DigitalJourneyQuery(f.db).read(f.root,made.id,undefined,true));
  expect(sheet.stage).toBe('等待回货与装箱');expect(physical.stages.flatMap(stage=>stage.nodes).find(node=>node.key==='packing')).toMatchObject({state:'completed',actualAt:'2026-11-10T01:30:00.000Z',actualQuality:'unverified',completesOrder:false});expect(physical.display?.mainState).not.toBe('completed');
  expect(physical.businessProgress?.requirements.find(row=>row.key==='packing')).toMatchObject({applicability:'applicable',completed:true});
  await run(()=>pack(receipt.receivingBatchId,100,{mode:'date',value:'2026-11-10'}));sheet=await run(()=>closure.read(f.root,made.id));expect(fact().completedAt).toBeUndefined();expect(fact().completedDate).toBe('2026-11-10');
  const dated=await run(()=>new DigitalJourneyQuery(f.db).read(f.root,made.id,undefined,true));expect(dated.stages.flatMap(stage=>stage.nodes).find(node=>node.key==='packing')).toMatchObject({state:'completed',actualAt:null,actualDate:'2026-11-10',completesOrder:false});
  expect(dated.businessProgress?.requirements.find(row=>row.key==='packing')).toMatchObject({applicability:'applicable',completed:true});
  const stored=await run(()=>new JourneyFactRepository(f.db).buildOne({kind:'order',id:made.id}));
  expect(stored.model.nodes.find(node=>node.key==='packing')).toMatchObject({state:'completed',actualAt:null,actualDate:'2026-11-10',completesOrder:false});
  const indexed=new DigitalJourneyQuery(f.db,{listReadMode:'indexed'});
  for(const node of [undefined,'packing']){
   // A list observes each native resource's guarded clock. It must not borrow
   // this one order's request ALS for the fixture's other independent scenes.
   const result=await indexed.list(f.root,JourneyFilterSchema.parse({scope:'production',search:dated.designStyleNo,kpi:'completed',...(node?{node}:{})}));
   expect(result.total).toBe(0);expect(result.items).toEqual([]);
  }
  await run(()=>pack(receipt.receivingBatchId,90));sheet=await run(()=>closure.read(f.root,made.id));expect(fact().businessCompleted).toBe(false);expect(fact().completedAt).toBeUndefined();expect(fact().completedDate).toBeUndefined();
 });
 it('retains an ambiguous TEST cut reference as unknown and counts each PO demand once',async()=>{
  const scene=await f.scene('2026-11-11T08:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work);
  const made=await run(()=>f.bulkReady('无',undefined,2,f.sourcing,{quantity:100}));
  const identity=new DigitalProductionIdentityService(f.db,true),order=await run(()=>identity.read(f.root,made.id));
  const second=(await f.db.query("SELECT child_id FROM digital_production_child_lines WHERE production_order_id=$1 AND line_id=$2 AND module='cutting'",[made.id,order.lines[1]!.lineId])).rows[0]!.child_id;
  const originalCut=(await f.db.query("SELECT child_id FROM digital_production_child_lines WHERE production_order_id=$1 AND line_id=$2 AND module='cutting'",[made.id,order.lines[0]!.lineId])).rows[0]!.child_id;
  await run(async()=>{const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};await made.cutting.record(cutter,originalCut,{pieceCount:1,actualCutCount:100,attachmentIds:[await f.image(cutter)]},randomUUID());await receiving.create(receiver(),{cuttingOrderId:originalCut,documentQuantity:100,actualQuantity:100,attachmentIds:[await f.image(receiver())]},randomUUID());});
  // Deliberately malformed extra historical reference in this isolated TEST
  // schema. It is not a claimed native disjoint-allocation business command.
  await f.db.query("INSERT INTO digital_production_child_lines(module,child_id,child_line_key,production_order_id,line_id) VALUES('cutting',$1,'TEST-ambiguous-scope',$2,$3)",[second,made.id,order.lines[0]!.lineId]);
  const sheet=await run(()=>closure.read(f.root,made.id));expect(sheet.lines).toHaveLength(2);expect(sheet.lines.reduce((n,line)=>n+line.orderedQuantity,0)).toBe(200);
  expect(sheet.lines[0]).toMatchObject({cutScope:'unresolved',cuttingId:null,packingQuantity:null,actualQuantity:100});expect(sheet.outstanding.join('；')).toContain('原开裁范围尚不能唯一对应本PO');
  const filters=DeliveryCalendarFiltersSchema.parse({search:order.designStyleNo}),day=await run(()=>new DeliveryCalendarQuery(f.db).day(f.root,filters,order.lines[0]!.customerDeliveryDate!));
  expect(day.total).toBe(2);expect(day.daySummary).toMatchObject({orderedQty:200,packedQty:null,unknownQuantityPoCount:1});
  expect(day.items.find(row=>row.lineId===order.lines[0]!.lineId)!.rawPackedQty).toBeNull();expect(day.items.find(row=>row.lineId===order.lines[1]!.lineId)!.rawPackedQty).toBe(0);
 });
 it('proves native no-cut/no-receipt zero without a packing revision and keeps a matching unconfirmed legacy source unknown',async()=>{
  const scene=await f.scene('2026-11-12T08:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work),po='TEST-ZERO-'+randomUUID();
  const made=await run(()=>new DigitalProductionIdentityService(f.db,true).createOrder(f.root,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:'TEST-ZERO-'+randomUUID(),orderDate:'2026-11-12',primaryMerchandiserId:f.people.merchandiser!.actorId,lines:[{formalPoNo:po,color:'蓝',customerDeliveryDate:'2027-02-01',sizes:[{size:'M',quantity:2}]}]}),randomUUID()));
  const count=Number((await f.db.query('SELECT count(*)::int n FROM receiving_packing_revisions')).rows[0]!.n),calendar=new DeliveryCalendarQuery(f.db),filters=DeliveryCalendarFiltersSchema.parse({search:made.designStyleNo});
  const day=await run(()=>calendar.day(f.root,filters,'2027-02-01'));expect(day.items[0]).toMatchObject({orderedQty:2,packedQty:0,pendingQty:2,packingRevision:null});
  expect((await run(()=>closure.read(f.root,made.productionOrderId))).collection).toMatchObject({shipmentQuantity:0,shipmentStatus:'尚无装箱记录'});
  expect((await f.db.query('SELECT count(*)::int n FROM receiving_packing_revisions')).rows[0]!.n).toBe(count);
  const repository=new JourneyFactRepository(f.db),scope={kind:'order' as const,id:made.productionOrderId};await run(()=>repository.buildOne(scope));
  const stored=()=>run(async()=>{const client=await f.db.connect();try{return await repository.readStoredWithClient(client,scope);}finally{client.release();}});
  expect((await stored()).status).toBe('ready');
  const legacy=new ReceivingService(f.db,undefined,undefined,undefined,{allowLegacyStyleInput:true});
  const receipt=(await run(async()=>legacy.create(receiver(),{styleNo:po,documentQuantity:2,actualQuantity:2,attachmentIds:[await f.image(receiver())]},randomUUID()))).value;
  expect((await stored()).status).toBe('pending');await run(()=>repository.buildOne(scope));expect((await stored()).model!.quantities!.lines[0]!.packed).toBeNull();
  const uncertain=await run(()=>calendar.day(f.root,filters,'2027-02-01'));expect(uncertain.items[0]!.rawPackedQty).toBeNull();expect(uncertain.daySummary.unknownQuantityPoCount).toBe(1);
  const original=await run(()=>row(receipt.receivingBatchId));await run(()=>legacy.deleteBatch(corrector(),receipt.receivingBatchId,original.version));expect((await stored()).status).toBe('pending');await run(()=>repository.buildOne(scope));expect((await stored()).model!.quantities!.lines[0]!.packed).toBe(0);
 });
 it('keeps two original legacy packing scopes unresolved after a typo merge until Root confirms one new current cumulative value',async()=>{
  const scene=await f.scene('2026-11-13T08:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work),legacy=new ReceivingService(f.db,undefined,undefined,undefined,{allowLegacyStyleInput:true});
  const create=(styleNo:string)=>run(async()=>legacy.create(receiver(),{styleNo,documentQuantity:10,actualQuantity:9,attachmentIds:[await f.image(receiver())]},randomUUID()));
  const first=(await create('TEST-MERGE-A-'+randomUUID())).value,second=(await create('TEST-MERGE-B-'+randomUUID())).value;
  const record=async(id:string,quantity:number)=>{const current=await row(id);return legacy.recordPacking(packer(),{receivingBatchId:id,expectedVersion:current.version,expectedPackingRevisionId:current.packingRevisionId,packingQuantity:quantity},randomUUID());};
  await run(()=>record(first.receivingBatchId,8));await run(()=>record(second.receivingBatchId,9));
  const source=await run(()=>row(first.receivingBatchId)),target=await run(()=>row(second.receivingBatchId));
  await run(()=>legacy.correctBatch(corrector(),first.receivingBatchId,{expectedVersion:source.version,styleNo:target.styleNo,documentQuantity:10,actualQuantity:9,defectiveQuantity:0}));
  const merged=await run(()=>row(second.receivingBatchId));expect(merged).toMatchObject({packingQuantity:null,packingScopeUnresolved:true});
  await expect(run(()=>legacy.recordPacking({...receiver(),authorizationCapability:'receiving:packing_manage',authorizationCapabilities:['receiving:packing_manage']},{receivingBatchId:merged.receivingBatchId,expectedVersion:merged.version,expectedPackingRevisionId:merged.packingRevisionId,packingQuantity:17},randomUUID()))).rejects.toMatchObject({statusCode:403});
  await run(()=>record(second.receivingBatchId,17));expect(await run(()=>row(second.receivingBatchId))).toMatchObject({packingQuantity:17,packingScopeUnresolved:false});
 });

 it('keeps recorded four distinct from unknown qualified delivery, and refreshes the stored facts after a real QC correction',async()=>{
  const scene=await f.scene('2026-11-14T08:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work),made=await run(()=>ready(4));
  const first=(await run(async()=>receiving.create(receiver(),{cuttingOrderId:made.cut,documentQuantity:4,actualQuantity:2,attachmentIds:[await f.image(receiver())]},randomUUID()))).value;
  const second=(await run(()=>receiving.createRepeated(receiver(),{cuttingOrderId:made.cut,receivingBatchId:first.receivingBatchId,source:'jiashun',actualQuantity:2,defectiveQuantity:0},randomUUID()))).value;
  const inspect=async(receiptId:string,qualifiedQuantity:number)=>run(async()=>{
   const q=(await closure.read(f.root,made.id)).quality!.find(q=>q.receiptId===receiptId)!;
   return closure.recordQuality(f.root,made.id,{receiptId,quantityVersion:q.quantityVersion,qualifiedQuantity,occurredAt:'2026-11-14T08:00:00+08:00',problem:qualifiedQuantity===2?'':'TEST一件需处理'},randomUUID());
  });
  await inspect(first.receiptId,1);await inspect(second.receiptId,2);await run(()=>pack(second.receivingBatchId,4,{mode:'now'}));
  const sheet=await run(()=>closure.read(f.root,made.id)),line=sheet.lines[0]!;
  expect(line).toMatchObject({orderedQuantity:4,actualQuantity:4,packingQuantity:4,effectivePackingQuantity:null});
  expect(sheet.stage).toBe('等待回货与装箱');expect(sheet.outstanding.join('；')).toContain('有效合格3');
  expect(sheet.collection!.shipmentQuantity).toBeNull();expect(packingSlaEvidence(sheet).facts['garment_packing:'+line.lineId]?.businessCompleted).toBe(false);
  const identity=await run(()=>new DigitalProductionIdentityService(f.db,true).read(f.root,made.id));
  const calendar=new DeliveryCalendarQuery(f.db),filters=DeliveryCalendarFiltersSchema.parse({search:identity.designStyleNo}),due=identity.lines[0]!.customerDeliveryDate!;
  const day=await run(()=>calendar.day(f.root,filters,due));expect(day.items[0]).toMatchObject({rawPackedQty:4,effectivePackedQty:null,packedQty:null,pendingQty:null,riskStatus:'unknown'});
  expect(day.daySummary).toMatchObject({orderedQty:4,packedQty:null,pendingQty:null,unknownQuantityPoCount:1});
  expect((await run(()=>readPackingQualityCoverage(f.db,[made.id]))).get(line.lineId)).toEqual({received:4,inspected:4,qualified:3});
  const repository=new JourneyFactRepository(f.db),scope={kind:'order' as const,id:made.id};await run(()=>repository.buildOne(scope));
  const stored=()=>run(async()=>{const client=await f.db.connect();try{return await repository.readStoredWithClient(client,scope);}finally{client.release();}});
  const before=await stored();expect(before.status).toBe('ready');expect(before.model!.quantities!.lines[0]!).toMatchObject({packed:4,effectivePacked:null,remainingShipment:null});
  await inspect(first.receiptId,2);expect((await stored()).status).toBe('pending');
  await run(()=>repository.buildOne(scope));const updated=await stored();expect(updated.status).toBe('ready');expect(updated.model!.quantities!.lines[0]!).toMatchObject({packed:4,effectivePacked:4,remainingShipment:0});
  expect((await run(()=>closure.read(f.root,made.id))).collection!.shipmentQuantity).toBe(4);
  const fresh=await run(()=>calendar.day(f.root,filters,due));expect(fresh.daySummary).toMatchObject({orderedQty:4,packedQty:4,pendingQty:0,unknownQuantityPoCount:0});
  expect((await run(()=>row(second.receivingBatchId))).packingQuantity).toBe(4);
  // A cumulative edit cannot choose which of two real receipts was wrong.
  // Reject it, then correct the identified receipt through the original path;
  // its previous QC cannot silently certify the revised quantity version.
  const current=await run(()=>row(second.receivingBatchId));
  await expect(run(()=>receiving.correctBatch(corrector(),second.receivingBatchId,{expectedVersion:current.version,styleNo:current.styleNo,documentQuantity:4,actualQuantity:3,defectiveQuantity:0}))).rejects.toMatchObject({statusCode:409,message:expect.stringContaining('多笔收货')});
  expect((await run(()=>closure.read(f.root,made.id))).lines[0]).toMatchObject({actualQuantity:4,effectivePackingQuantity:4});
  const receipt=(await f.db.query('SELECT document_quantity FROM receiving_receipts WHERE receipt_id=$1',[second.receiptId])).rows[0]!;
  await run(()=>receiving.correctReceipt(corrector(),second.receiptId,{expectedVersion:current.version,documentQuantity:Number(receipt.document_quantity),actualQuantity:1,defectiveQuantity:0}));
  expect((await run(()=>closure.read(f.root,made.id))).lines[0]).toMatchObject({actualQuantity:3,packingQuantity:4,effectivePackingQuantity:null});
  expect(Number((await f.db.query('SELECT actual_quantity FROM receiving_receipts WHERE receipt_id=$1',[second.receiptId])).rows[0].actual_quantity)).toBe(2);
  const corrected=await run(()=>calendar.day(f.root,filters,due));
  expect(corrected.items[0]).toMatchObject({rawPackedQty:4,effectivePackedQty:null,packedQty:null,pendingQty:null,riskStatus:'unknown'});
  expect(corrected.daySummary).toMatchObject({packedQty:null,pendingQty:null,unknownQuantityPoCount:1});
  const debt=await run(()=>calendar.month(f.root,filters,'2099-01',undefined,'2099-01-01'));
  expect(debt.relatedQuantityUnknownPoCount).toBe(1);
 });

 it('keeps the original packed sixty when its own receipt QC drops to fifty and recovers, without borrowing forty from another batch',async()=>{
  const scene=await f.scene('2026-11-15T08:00:00+08:00'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work);
  const made=await run(()=>f.bulkReady('无',undefined,2,f.sourcing,{quantity:100}));
  const order=await run(()=>new DigitalProductionIdentityService(f.db,true).read(f.root,made.id));
  const [line,other]=order.lines;
  const receipt=async(lineId:string,actualQuantity:number)=>run(async()=>{
   const cut=(await f.db.query("SELECT child_id FROM digital_production_child_lines WHERE production_order_id=$1 AND line_id=$2 AND module='cutting'",[made.id,lineId])).rows[0]!.child_id;
   const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
   await made.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:100,attachmentIds:[await f.image(cutter)]},randomUUID());
   return {...(await receiving.create(receiver(),{cuttingOrderId:cut,documentQuantity:100,actualQuantity,attachmentIds:[await f.image(receiver())]},randomUUID())).value,cut};
  });
  const inspect=(receiptId:string,qualifiedQuantity:number)=>run(()=>closure.recordQuality(f.root,made.id,{receiptId,quantityVersion:receiptId,timeMode:'now',qualifiedQuantity,problem:qualifiedQuantity===50?'TEST ten cases':''},randomUUID()));
  const first=await receipt(line!.lineId,60),unrelated=await receipt(other!.lineId,100);
  const second=(await run(()=>receiving.createRepeated(receiver(),{receivingBatchId:first.receivingBatchId,cuttingOrderId:first.cut,source:'jiashun',actualQuantity:40,defectiveQuantity:0},randomUUID()))).value;
  await inspect(first.receiptId,60);await inspect(second.receiptId,40);await inspect(unrelated.receiptId,100);
  await run(()=>pack(unrelated.receivingBatchId,100,{mode:'now'}));
  const current=await run(()=>row(second.receivingBatchId));
  await run(()=>receiving.recordPacking(packer(),{receivingBatchId:current.receivingBatchId,expectedVersion:current.version,expectedPackingRevisionId:current.packingRevisionId,packingQuantity:60,packingTime:{mode:'now'},packingAllocations:[{receiptId:first.receiptId,quantityVersion:first.receiptId,quantity:60,packingTime:{mode:'now'}}]},randomUUID()));
  const evidence=async()=>(await f.db.query('SELECT packing_revision_id,packing_quantity,recorded_by,created_at FROM receiving_packing_revisions WHERE receiving_batch_id=$1',[current.receivingBatchId])).rows;
  const original=await evidence();expect(original).toHaveLength(1);
  const calendar=new DeliveryCalendarQuery(f.db),filters=DeliveryCalendarFiltersSchema.parse({search:order.designStyleNo}),due=line!.customerDeliveryDate!;
  const verify=async(effective:number|null)=>run(async()=>{
   const view=await closure.read(f.root,made.id);
   expect.soft(view.lines[0]).toMatchObject({actualQuantity:100,packingQuantity:60,effectivePackingQuantity:effective});
   expect(view.lines[1]).toMatchObject({actualQuantity:100,packingQuantity:100,effectivePackingQuantity:100});
   expect.soft(view.collection!.shipmentQuantity).toBe(effective===null?null:160);
   if(effective===null)expect.soft(view.outstanding.join('；')).toContain('有效合格50');
   const day=await calendar.day(f.root,filters,due);
   expect.soft(day.items.find(item=>item.lineId===line!.lineId)).toMatchObject({rawPackedQty:60,effectivePackedQty:effective});
   expect.soft((await calendar.month(f.root,filters,'2099-01',undefined,'2099-01-01')).relatedQuantityUnknownPoCount).toBe(effective===null?1:0);
   const stats=await new ProductionStatisticsQuery(f.db).list(f.root,DigitalAnalysisFilterSchema.parse({from:'2026-11-15',to:'2026-11-15',view:'production',lineId:line!.lineId}));
   expect.soft(stats.result.rows[0]?.line).toMatchObject({packing:60,effectivePacking:effective});
   expect.soft(stats.result.metrics.packed.value).toBe(effective);
   const stored=await new JourneyFactRepository(f.db).buildOne({kind:'order',id:made.id});
   expect.soft(stored.model.quantities?.lines.find(item=>item.lineId===line!.lineId)).toMatchObject({packed:60,effectivePacked:effective,remainingShipment:effective===null?null:40});
   expect(await evidence()).toEqual(original);
  });
  await verify(60);await f.advance(scene,'2026-11-15T01:00:00.000Z');await inspect(first.receiptId,50);await verify(null);
  await f.advance(scene,'2026-11-15T02:00:00.000Z');await inspect(first.receiptId,60);await verify(60);
 });

 it('uses identical scalar delivery quantities in SQL debt counters and the current PO reader',async()=>{
  const cases:Array<{packed:number|null;received:number|null;inspected:number|null;qualified:number|null;expected:number|null}>=[
   {packed:0,received:null,inspected:null,qualified:null,expected:0},
   {packed:4,received:4,inspected:4,qualified:3,expected:null},
   {packed:4,received:4,inspected:4,qualified:4,expected:4},
   {packed:4,received:4,inspected:2,qualified:2,expected:null},
   {packed:4,received:3,inspected:3,qualified:3,expected:null},
   {packed:null,received:4,inspected:4,qualified:4,expected:null},
  ];
  for(const value of cases){
   const sql=(await f.db.query(`SELECT ${effectivePackingQuantitySql('$1::numeric','$2::numeric','$3::numeric','$4::numeric')} AS quantity`,[value.packed,value.received,value.inspected,value.qualified])).rows[0]!.quantity;
   expect(sql===null?null:Number(sql)).toBe(value.expected);
   expect(effectivePackingQuantity(value.packed,value.received??0,value.received===null?null:{received:value.received,inspected:value.inspected!,qualified:value.qualified!})).toBe(value.expected);
  }
 });

 it('separates a proven whole-PO readiness from explicit receipt packing, retains unverified time and survives quantity correction',async()=>{
  const scene=await f.scene('2026-11-21T00:00:00.000Z'),run=<T>(work:()=>Promise<T>)=>f.runtime.run(scene,f.root,work),made=await run(()=>ready(4));
  const first=(await run(async()=>receiving.create(receiver(),{cuttingOrderId:made.cut,documentQuantity:4,actualQuantity:2,attachmentIds:[await f.image(receiver())]},randomUUID()))).value;
  const quality=async(receiptId:string)=>(await run(()=>closure.read(f.root,made.id))).quality!.find(q=>q.receiptId===receiptId)!;
  const q1=await quality(first.receiptId);
  await run(()=>closure.recordQuality(f.root,made.id,{receiptId:q1.receiptId,quantityVersion:q1.quantityVersion,timeMode:'now',qualifiedQuantity:2,problem:''},randomUUID()));
  expect((await run(()=>closure.read(f.root,made.id))).lines[0]!.packingReadiness!.whole.state).toBe('not_ready');
  await f.advance(scene,'2026-11-21T01:00:00.000Z');
  const second=(await run(()=>receiving.createRepeated(receiver(),{receivingBatchId:first.receivingBatchId,cuttingOrderId:made.cut,source:'jiashun',actualQuantity:2,defectiveQuantity:0},randomUUID()))).value;
  const q2=await quality(second.receiptId),reportedAt='2026-11-21T01:00:00.000Z';
  await run(()=>closure.recordQuality(f.root,made.id,{receiptId:q2.receiptId,quantityVersion:q2.quantityVersion,occurredAt:reportedAt,qualifiedQuantity:2,problem:''},randomUUID()));
  const reported=await quality(second.receiptId);expect(reported.timeQuality).toBe('补报未核实');
  await f.advance(scene,'2026-11-21T02:00:00.000Z');await run(()=>pack(second.receivingBatchId,4,{mode:'now'}));
  const pending=await run(()=>closure.read(f.root,made.id));expect(pending.lines[0]!.packingReadiness!.whole).toMatchObject({state:'unknown',ready:{precision:'unknown'}});
  expect(packingSlaEvidence(pending).facts['garment_packing:'+pending.lines[0]!.lineId]).toMatchObject({businessCompleted:true,completedAt:'2026-11-21T02:00:00.000Z'});
  expect(packingSlaEvidence(pending).facts['garment_packing:'+pending.lines[0]!.lineId]!.startedAt).toBeUndefined();
  const verify={receiptId:reported.receiptId,quantityVersion:reported.quantityVersion,eventId:reported.eventId!,occurredAt:reportedAt,reason:'TEST verified original receipt inspection, no new QC result'},key=randomUUID();
  // This QC has no native assignment on the order: preserve the original
  // non-disclosing object denial before the separate Root-only time action.
  await expect(run(()=>closure.verifyQualityTime(f.people.qc!,made.id,verify,key))).rejects.toMatchObject({statusCode:404});
  const verified=await run(()=>closure.verifyQualityTime(f.root,made.id,verify,key));expect(await run(()=>closure.verifyQualityTime(f.root,made.id,verify,key))).toEqual(verified);
  const known=await run(()=>closure.read(f.root,made.id)),line=known.lines[0]!;
  expect(line.packingReadiness!.whole).toMatchObject({scope:'whole_po',state:'ready',ready:{precision:'instant',at:reportedAt}});
  const whole=packingSlaEvidence(known).facts['garment_packing:'+line.lineId]!;expect(whole).toMatchObject({startedAt:reportedAt,completedAt:'2026-11-21T02:00:00.000Z'});expect(whole.batchWindows).toBeUndefined();
  expect((await f.db.query('SELECT time_quality,occurred_at FROM digital_production_task_events WHERE event_id=$1',[reported.eventId])).rows[0]).toMatchObject({time_quality:'补报未核实',occurred_at:new Date(reportedAt)});
  const current=await run(()=>row(second.receivingBatchId)),allocations=[{receiptId:q1.receiptId,quantityVersion:q1.quantityVersion,quantity:2,packingTime:{mode:'instant' as const,value:'2026-11-21T00:30:00.123Z'}},{receiptId:q2.receiptId,quantityVersion:q2.quantityVersion,quantity:2,packingTime:{mode:'instant' as const,value:'2026-11-21T02:00:00.000Z'}}];
  const body={receivingBatchId:current.receivingBatchId,expectedVersion:current.version,expectedPackingRevisionId:current.packingRevisionId,packingQuantity:4,packingTime:{mode:'now' as const},packingAllocations:allocations},packingKey=randomUUID();
  await expect(run(()=>receiving.recordPacking(receiver(),body,packingKey))).rejects.toMatchObject({statusCode:403});
  await run(()=>receiving.recordPacking(packer(),body,packingKey));expect((await run(()=>receiving.recordPacking(packer(),body,packingKey))).reused).toBe(true);
  const allocated=await run(()=>closure.read(f.root,made.id)),facts=packingSlaEvidence(allocated).facts['garment_packing:'+line.lineId]!;
  expect(facts.batchCoverageComplete).toBe(true);expect(facts.batchWindows!.map(window=>[window.startedAt,window.completedAt]).sort()).toEqual([['2026-11-21T00:00:00.000Z','2026-11-21T00:30:00.123Z'],[reportedAt,'2026-11-21T02:00:00.000Z']]);
  expect((await run(()=>row(second.receivingBatchId))).packingAllocations).toHaveLength(2);
  const other=await run(()=>ready(2)),foreign=(await run(async()=>receiving.create(receiver(),{cuttingOrderId:other.cut,documentQuantity:2,actualQuantity:2,attachmentIds:[await f.image(receiver())]},randomUUID()))).value;
  const originalCurrent=await run(()=>row(second.receivingBatchId));
  await expect(run(()=>receiving.recordPacking(packer(),{...body,expectedVersion:originalCurrent.version,expectedPackingRevisionId:originalCurrent.packingRevisionId,packingAllocations:[{...allocations[0]!,receiptId:foreign.receiptId,quantityVersion:foreign.receiptId},allocations[1]!]},randomUUID()))).rejects.toMatchObject({statusCode:409,message:expect.stringContaining('不属于本款／PO')});
  expect((await run(()=>row(second.receivingBatchId))).packingRevisionId).toBe(originalCurrent.packingRevisionId);
  await f.advance(scene,'2026-11-21T03:00:00.000Z');
  await run(()=>closure.recordQuality(f.root,made.id,{receiptId:q2.receiptId,quantityVersion:q2.quantityVersion,timeMode:'now',qualifiedQuantity:2,problem:'TEST repeated full pass does not reset the already-open packing window'},randomUUID()));
  expect((await run(()=>closure.read(f.root,made.id))).lines[0]!.packingReadiness!.whole.ready).toEqual({precision:'instant',at:reportedAt});
  const changed=await run(()=>row(second.receivingBatchId)),original=(await f.db.query('SELECT document_quantity FROM receiving_receipts WHERE receipt_id=$1',[second.receiptId])).rows[0];
  await run(()=>receiving.correctReceipt(corrector(),second.receiptId,{expectedVersion:changed.version,documentQuantity:Number(original.document_quantity),actualQuantity:1,defectiveQuantity:0}));
  const stale=await run(()=>closure.read(f.root,made.id)),staleFact=packingSlaEvidence(stale).facts['garment_packing:'+line.lineId]!;
  expect(staleFact).toMatchObject({businessCompleted:false,batchCoverageComplete:false});expect(staleFact.completedAt).toBeUndefined();
  const fresh=await run(()=>row(second.receivingBatchId));
  await expect(run(()=>receiving.recordPacking(packer(),{...body,expectedVersion:fresh.version,expectedPackingRevisionId:fresh.packingRevisionId},randomUUID()))).rejects.toMatchObject({statusCode:409});
  expect((await f.db.query('SELECT count(*)::int AS count FROM receiving_packing_revisions WHERE receiving_batch_id=$1',[second.receivingBatchId])).rows[0].count).toBe(2);
 });

});
