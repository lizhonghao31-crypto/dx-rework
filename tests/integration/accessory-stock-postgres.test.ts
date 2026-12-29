import {warehouseDemands} from '../../apps/api/src/production-platform/warehouse-cost-demand.js';
import {productionMaterialIssues} from '../../apps/api/src/production-platform/production-material-issues.js';
import {productionMaterialFacts} from '../../apps/api/src/production-platform/production-statistics-materials.js';
import {materialStatistics} from '../../packages/domain/src/production-statistics.js';
import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {businessAnchorFixture,beforeAdvancePurchases,upgradeAdvancePurchases,installContractForms} from '../helpers/business-anchor-fixture.js';
import {quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';
import {stockBalances,stockLots,stockProduct,stockUsage,receiveLot,move,free} from '../../apps/api/src/production-platform/accessory-stock.js';
import {originalReceiptBalance,resizeStock,stockCoverage,stockNeed,attachStock} from '../../apps/api/src/production-platform/accessory-stock-plan.js';
import {returnStock,returnable} from '../../apps/api/src/production-platform/accessory-stock-issue.js';
import {materialDemand,purchaseItem,verifyPurchase} from '../../apps/api/src/production-platform/purchase-plan.js';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {PurchaseLine} from '@dx-rework/contracts/production-readiness';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('B5-B 固定实物、原批成本及生命周期',()=>{
 it('06-08/09/10/11/12/14/15/16/17/19/20 发退、缩量、调价和特殊结案按同一流水，不重算账',async()=>{
  const f=await businessAnchorFixture(url!);
  try{
   const at='2026-11-09T08:00:00.789Z',scene=await f.scene(at);
   await f.runtime.run(scene,f.root,async()=>{
    const ready=await f.bulkReady('无'),actor=f.root.actorId,sourceId=ready.sourceId;
    const db=await f.db.connect();
    const item={materialId:randomUUID(),name:'TEST 滑扣',color:'白',specification:'12 mm',category:'辅料',quantityUnit:'包',pricingUnit:'包',
     unitPrice:'35',supplier:'TEST 库存商',supplierReference:{supplierId:randomUUID(),version:1},designerUsage:'1',
     unitBasis:{purchase:'包',stock:'个',usage:'个',stockPerPurchase:'100'},auxiliaryCatalog:{id:randomUUID(),version:1,usageUnit:'个'}} as DevelopmentMaterial;
    const {materialId}=item,position={sourceId,materialId,lineId:randomUUID()},other={...position,lineId:randomUUID(),materialId:randomUUID()};
    const p=stockProduct(item)!,product={...p,at,proof:[],fingerprint:'test',recordId:randomUUID(),version:1};
    const target={...item,unitPrice:'32',supplier:'TEST 新商',supplierReference:{...item.supplierReference!,supplierId:randomUUID()},
      unitBasis:{...item.unitBasis!,stockPerPurchase:'80'}};
    const next=stockProduct(target)!;
    expect(next.sku).toBe(p.sku);
    for(const row of [{...item,color:'蓝'},{...item,specification:'13 mm'},{...item,auxiliaryCatalog:{...item.auxiliaryCatalog!,id:randomUUID()}}])
     expect(stockProduct(row)!.sku).not.toBe(p.sku);
    expect(stockProduct({...item,unitBasis:{...item.unitBasis!,stockPerPurchase:undefined}})).toBeUndefined();
    expect(stockProduct({...item,unitBasis:undefined})).toBeUndefined();
    expect(stockProduct({...item,auxiliaryCatalog:undefined})).toBeUndefined();
    try{
     await db.query('BEGIN');
     const id=await receiveLot(db,actor,{...other,sourceId,materialId:randomUUID()},product,'1');
     const read=async()=> (await stockLots(db,{lot:id},true))[0]!;
     const need=(n:number)=>stockNeed(item,[{lineId:position.lineId,quantity:n}]);
     const coverage=async(n:number)=>stockCoverage([await read()],next,sourceId,materialId,need(n),[]);
     // Two different rows cannot both draw 60. Force a write after one row,
     // then roll back the batch and prove that the old balance is intact.
     await db.query('SAVEPOINT all_rows');
     const lot=await read();
     await move(db,actor,lot,position,'hold',q('60'),{});
     await expect(move(db,actor,lot,other,'hold',q('60'),{})).rejects.toThrow('批次');
     await db.query('ROLLBACK TO all_rows');
     expect(free(await read())).toBe(q('100'));
     await move(db,actor,await read(),position,'hold',q('60'),{});
     await move(db,actor,await read(),other,'hold',q('40'),{});
     expect((await read()).allocations.map(a=>[a.materialId,a.lineId,a.held])).toEqual([
      [materialId,position.lineId,q('60')],[other.materialId,other.lineId,q('40')]]);
     await db.query('ROLLBACK TO all_rows');
     const hold=async()=>move(db,actor,await read(),position,'hold',q('80'),{});
     const issue=async()=>move(db,actor,await read(),position,'issue',q('30'),{at,eventId:randomUUID()});
     await hold();await resizeStock(db,actor,sourceId,materialId,undefined,[]);
     await expect(issue()).rejects.toThrow('批次');
     expect(free(await read())).toBe(q('100'));
     await hold();await issue();
     await expect(receiveLot(db,actor,position,{...product,version:2},'0.7',await read())).rejects.toThrow(/已发 30、留用 50/);
     await db.query('SAVEPOINT issued');
     await resizeStock(db,actor,sourceId,materialId,item,need(50));
     expect(await coverage(50)).toMatchObject({free:'50',held:'20',issued:'30'});
     await resizeStock(db,actor,sourceId,materialId,item,need(20));
     expect(await coverage(20)).toMatchObject({free:'70',held:'0',over:'10',cost:'10.5'});
     await db.query('ROLLBACK TO issued');
     const replacement={...target,materialId:randomUUID()};
     await resizeStock(db,actor,sourceId,materialId,replacement,need(80));
     expect(stockUsage([await read()],sourceId)).toMatchObject([{materialId:replacement.materialId,held:'50',issued:'30',cost:'10.5'}]);
     await resizeStock(db,actor,sourceId,replacement.materialId,{...replacement,color:'绿'},need(80));
     expect(free(await read())).toBe(q('70'));
     const back=returnable([await read()],sourceId)[0]!;
     const partial={issueId:back.issueId,expectedRemaining:'30',quantity:'20'};
     await expect(returnStock(db,actor,sourceId,{...partial,issueId:randomUUID()})).rejects.toThrow();
     await returnStock(db,actor,sourceId,partial);
     await expect(returnStock(db,actor,sourceId,partial)).rejects.toThrow();
     expect(free(await read())).toBe(q('90'));
     await db.query('ROLLBACK TO issued');
     await resizeStock(db,actor,sourceId,materialId,undefined,[]);
     expect(free(await read())).toBe(q('70'));
     await returnStock(db,actor,sourceId,{...partial,quantity:'10'});
     expect(stockUsage([await read()],sourceId)).toMatchObject([{issued:'20',held:'0',cost:'7'}]);
     // Change of supplier affects only new packs, never units already received.
     await db.query('ROLLBACK TO all_rows');
     await move(db,actor,await read(),position,'hold',q('100'),{});
     const lines=[{lineId:position.lineId,quantity:260,color:'白'}];
     const plan:PurchaseLine={...purchaseItem(target,true),...materialDemand({unit:'包',unitBasis:target.unitBasis,consumption:'1',unitPrice:'32'},lines,[])};
     attachStock(plan,await coverage(260),next);
     expect(plan).toMatchObject({remaining:'2',amount:'104'});
     const purchase={name:target.name,materialId,lineId:position.lineId,quantity:2,unit:'包'};
     expect(verifyPurchase({mode:'formal',rows:[plan],basis:'TEST',review:1,requests:[],total:'104',remainingCost:'64'},[purchase],[purchase])).toBe(true);
     const oddLines=[{...lines[0]!,quantity:261}];
     const odd:PurchaseLine={...purchaseItem(target,true),...materialDemand({unit:'包',unitBasis:target.unitBasis,consumption:'1',unitPrice:'32'},oddLines,[])};
     attachStock(odd,await coverage(261),next);
     expect(odd).toMatchObject({remaining:'2.0125',stock:{gap:'161',held:'100'}});
     expect(verifyPurchase({mode:'formal',rows:[odd],basis:'TEST',review:1,requests:[],total:'104.4',remainingCost:'64.4'},[purchase],[purchase])).toBe(false);
     expect(stockCoverage([await read()],next,sourceId,materialId,need(261),[purchase])).toMatchObject({gap:'1',transit:'160'});
     const second=await receiveLot(db,actor,position,{...product,...next,recordId:randomUUID()},'2');
     const current=(await stockLots(db,{lot:second},true))[0]!;
     await move(db,actor,current,position,'hold',q('160'),{});
     expect(stockCoverage([await read(),current],next,sourceId,materialId,need(261),[purchase])).toMatchObject({gap:'1',held:'260',transit:'0'});
     console.log('06-17 核价104.40，缺161个，理论2.0125包，实收2包后仍缺1个，旧批35元');
     await move(db,actor,await read(),position,'issue',q('100'),{at});
     await move(db,actor,current,position,'issue',q('160'),{at});
     expect(stockUsage(await stockLots(db,{source:sourceId}),sourceId)).toMatchObject([{issued:'260',cost:'99'}]);
     expect(current.product.factor).toBe('80');expect((await read()).product.price).toBe('35');
     await db.query('ROLLBACK TO all_rows');
     // An existing advance is not another receipt. A second delivery moves
     // quantity out of transit and the same issue must not remove credit.
     const each=stockProduct({...item,quantityUnit:'个',pricingUnit:'个',unitBasis:undefined,unitPrice:'0.35'})!;
     const advance=[{...purchase,quantity:30,unit:'个',lineId:null}];
     const state=async()=>stockCoverage(await stockLots(db,{source:sourceId}),each,sourceId,materialId,need(84),advance);
     const incoming=async(n:string)=>{
      const line=await receiveLot(db,actor,{...position,lineId:null},{...product,...each,recordId:randomUUID()},n);
      const l=(await stockLots(db,{lot:line},true))[0]!;
      await move(db,actor,l,position,'hold',q(n),{});
      return l;
     };
     const twenty=await incoming('20');
     expect(await state()).toMatchObject({held:'20',transit:'10',gap:'54'});
     await incoming('10');await move(db,actor,twenty,position,'issue',q('5'),{at});
     expect(await state()).toMatchObject({held:'25',issued:'5',transit:'0',gap:'54'});
     await db.query('COMMIT');
    }finally{await db.query('ROLLBACK');db.release();}
    const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0];
    const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
    await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
    const flow=new FactoryFlowService(f.db),state=await flow.read(f.root,ready.id);
    await flow.dispatch(f.people.warehouse!,ready.id,{expectedRevision:state.revision,occurredAt:at,supplierId:f.supplierId,note:'TEST 发厂'},randomUUID());
    const closure=new OrderClosureService(f.db),before=await closure.read(f.root,ready.id);
    expect(before.canClose).toBe(true);
    const key=randomUUID(),input={expectedRevision:before.revision,reason:'TEST 结案只释放未发辅料'};
    await closure.close(f.root,ready.id,input,key);await closure.close(f.root,ready.id,input,key);
    const rows=stockBalances(await stockLots(f.db,{source:sourceId}));
    expect(rows.every(r=>r.held==='0')).toBe(true);
    expect(rows.some(r=>r.issued==='5')).toBe(true);
   });
  }finally{await f.dispose();}
 },300000);
});

import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {warehouseOriginalIssueFixture,warehouseReceiptSetup} from '../helpers/warehouse-original-issue-fixture.js';
import {accessoriesReady,productionReadiness} from '../../apps/api/src/production-platform/production-readiness-repository.js';

it.skipIf(!url)('06-19 0253 实收50已发10，升级后原批剩40和库存30可分别发，不能重复使用',async()=>{
 const f=await businessAnchorFixture(url!,{throughVersion:beforeAdvancePurchases});
 try{
  await upgradeAdvancePurchases(f.db);
  // Use today's contract forms for the real factory approval while the
  // receipt ledger remains at 0253 until the first issue below.
  await installContractForms(f.db);
  const {scene,id,sourceId,warehouse,bulk,preparation,scope,resource,batch,accessory,now,instructionVersion}=await warehouseOriginalIssueFixture(f,{singlePo:true,sharedStock:true});
  await f.runtime.run(scene,f.root,async()=>{
   const options=async()=>(await bulk.read(warehouse,id)).materials!.items.find(row=>row.id===scope.id)!.issueOptions!;
   const send=(option:Awaited<ReturnType<typeof options>>[number],quantity:number)=>bulk.dispatchMaterials(warehouse,id,{
    supplierId:f.supplierId,instructionVersion,occurredAt:now,note:'TEST 原批和实际库存分开发料',items:[{materialId:scope.id,quantity,unit:'个',
     scope:{scopeRef:option.scopeRef,lineId:option.lineId,allocations:[{receipt:option.lots[0]!.receipt,quantity:String(quantity)}]}}]},randomUUID());
   await preparation.recordWarehouseReceiptBatch(warehouse,resource,{...batch,quantity:'50'},randomUUID());
   const first=(await options())[0]!;
   expect(first.remaining).toBe('50');
   await send(first,10);
   const v='0254_accessory_stock';
   const sql=await readFile(new URL('../../apps/api/migrations/'+v+'.sql',import.meta.url),'utf8');
   await f.db.query(sql);
   await f.db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[v,createHash('sha256').update(sql).digest('hex')]);
   const state=await productionReadiness(f.db,id);
   const lineId=state.context.lines[0]!.line_id;
   const product=stockProduct(accessory as DevelopmentMaterial)!;
   const position={sourceId,materialId:accessory.materialId,lineId};
   const lotId=await receiveLot(f.db,warehouse.actorId,{...position,materialId:randomUUID()},{...product,at:now,proof:[],recordId:randomUUID(),version:1,fingerprint:'other'},'100');
   const demand=stockNeed(accessory as DevelopmentMaterial,[{lineId,quantity:80}]);
   const coverage=stockCoverage([],product,sourceId,accessory.materialId,demand,[{materialId:accessory.materialId,lineId:null,name:accessory.name,quantity:50,unit:'个'}]);
   const received=await preparation.warehouseReceiptWork(warehouse,resource);
   expect(originalReceiptBalance(coverage,[],product,sourceId,accessory.materialId,received)).toMatchObject({gap:'30',originalReceived:'50',transit:'0'});
   const reserve=async(n:string)=>move(f.db,f.root.actorId,(await stockLots(f.db,{lot:lotId}))[0]!,position,'hold',q(n),{});
   await reserve('29');
   expect(await accessoriesReady(f.db,state,[scope.id])).toBe(false);
   await reserve('1');
   const list=await options();
   expect(list.map(o=>o.remaining).sort()).toEqual(['30','40']);
   expect(await accessoriesReady(f.db,state,[scope.id])).toBe(true);
   const prior=list.find(o=>o.scopeRef===first.scopeRef)!,reserved=list.find(o=>o.scopeRef!==first.scopeRef)!;
   expect(prior.lots[0]!.receipt).toEqual(first.lots[0]!.receipt);
   await expect(send(prior,41)).rejects.toThrow();
   await send(prior,40);await send(reserved,30);
   await expect(send(prior,1)).rejects.toThrow();
   expect((await options()).every(o=>o.remaining==='0')).toBe(true);
   expect(await accessoriesReady(f.db,state,[scope.id])).toBe(true);
   expect(stockUsage(await stockLots(f.db,{source:sourceId}),sourceId)).toMatchObject([{issued:'30',held:'0',cost:'10.5'}]);
   console.log('06-19 跨版原50已发10，补留29未齐、30齐，旧40和新30均已发，余0');
  });
 }finally{await f.dispose();}
},300000);

describe.skipIf(!url)('原批按纸样采用的单件用量发料',()=>{
 it('06-19 原纸样用量的目录辅料在制单后实收80，按PO发80且拒绝重复发料',async()=>{
  await checkPatternReceipt(false);
 },300000);
 it('06-19 原纸样用量的目录辅料在转正前实收80，原收据可发80且拒绝重复发料',async()=>{
  await checkPatternReceipt(true);
 },300000);
 it('06-19 原纸样用量第二版才采用，先收80后留80，重复发布不重留',async()=>{
  await checkPatternReceipt(false,true);
 },300000);
});

import {OrderTimeRequestService} from '../../apps/api/src/production-platform/order-time-request-service.js';
import {orderTimeNativeExecutor} from '../../apps/api/src/production-platform/order-time-native-commands.js';
import {legacyPatternRows} from '../helpers/development-technical-fixture.js';
import {publishedTechnicalArtifact} from '../../apps/api/src/production-platform/development-technical-repository.js';

async function checkPatternReceipt(receiptBeforeFormal:boolean,laterPattern=false){
 const f=await businessAnchorFixture(url!);
 try{
  const {scene,id,sourceId,warehouse,bulk,preparation,scope,resource,batch,accessory,now,instructionVersion:first,primary}=await warehouseOriginalIssueFixture(f,{singlePo:true,sharedStock:'pattern',receiptBeforeFormal,laterPattern});
  await f.runtime.run(scene,f.root,async()=>{
   expect(accessory.designerUsage).toBeUndefined();
   expect(batch.lineId).toBeNull();
   if(!receiptBeforeFormal)await preparation.recordWarehouseReceiptBatch(warehouse,resource,{...batch,quantity:'80'},randomUUID());
   let instructionVersion=first;
   if(laterPattern){
    expect((await stockLots(f.db,{source:sourceId}))[0]!.allocations).toHaveLength(0);
    const art=(await publishedTechnicalArtifact(f.db,sourceId,1))!.artifact;
    await legacyPatternRows(f.db,art.artifactSetId,art.version,[...art.body.consumptionRows,
     {materialId:accessory.materialId,unit:'个',consumption:'1'}]);
    const sheets=new ProductionInstructionService(f.db,true);
    for(const name of ['TEST 新增用量','TEST 只修改名称']){
     const sheet=await sheets.read(primary,id);
     const next=await sheets.save(primary,id,{expectedVersion:sheet.version,orderVersion:sheet.currentOrderVersion,
      expectedDevelopmentBasis:sheet.developmentBasis,document:{...sheet.document,styleName:name}},randomUUID());
     const operation={kind:'instruction_publish' as const,orderId:id,input:{expectedVersion:next.version,
      orderVersion:next.currentOrderVersion,expectedDevelopmentBasis:next.developmentBasis,expectedReadinessRevision:next.readiness?.revision}};
     const requests=new OrderTimeRequestService(f.db,orderTimeNativeExecutor(f.db,true));
     const check=await requests.check(primary,operation);
     if(check.feasibility==='insufficient'){
      const manager=f.people['production-management']!,designer=f.people['sample-designer']!;
      const change=await requests.submit(primary,{operation,fingerprint:check.fingerprint,reason:'TEST 补录原用量'},randomUUID());
      const design=await requests.read(designer,change.requestId);
      await requests.resubmit(designer,change.requestId,{expectedVersion:design.version,operation:design.operation,
       fingerprint:design.check.fingerprint,reason:'TEST 采用原纸样资料'},randomUUID());
      const review=await requests.read(manager,change.requestId);
      await requests.apply(manager,change.requestId,{expectedVersion:review.version,
       fingerprint:review.check.fingerprint,overrides:{},acceptLate:true},randomUUID());
     }else await sheets.publish(primary,id,operation.input,randomUUID());
     expect((await sheets.read(primary,id)).publishedVersion).toBe(++instructionVersion);
     expect((await stockLots(f.db,{source:sourceId}))[0]!.allocations).toMatchObject([{held:q('80')}]);
    }
   }
   const lots=await stockLots(f.db,{source:sourceId});
   expect(lots).toHaveLength(1);
   expect(lots[0]!.allocations).toMatchObject([{lineId:expect.any(String),held:q('80')}]);
   const options=async()=>(await bulk.read(warehouse,id)).materials!.items.find(row=>row.id===scope.id)!.issueOptions!;
   const list=await options();
   expect(list.map(o=>o.remaining)).toEqual(['80']);
   const option=list[0]!;
   expect(await accessoriesReady(f.db,await productionReadiness(f.db,id),[scope.id])).toBe(true);
   const send=()=>bulk.dispatchMaterials(warehouse,id,{supplierId:f.supplierId,instructionVersion,occurredAt:now,note:'TEST 原纸样核定用量',
    items:[{materialId:scope.id,quantity:80,unit:'个',scope:{scopeRef:option.scopeRef,lineId:option.lineId,
     allocations:[{receipt:option.lots[0]!.receipt,quantity:'80'}]}}]},randomUUID());
   await send();
   await expect(send()).rejects.toThrow();
   expect((await options()).every(o=>o.remaining==='0')).toBe(true);
  });
 }finally{await f.dispose();}
}

import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {appendPreparationMaterial,preparationContext} from '../../apps/api/src/production-platform/preparation-material-repository.js';
import {warehouseReceiptScope} from '../../apps/api/src/production-platform/warehouse-receipt-projection.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';

it.skipIf(!url)('0257 原单已取消只补有效订正批次，回退与重复执行不改采购和财务记录',async()=>{
 const f=await businessAnchorFixture(url!);
 try{
  const {warehouse,preparation,sourceId,order,accessory,scene,now,primary}=await warehouseReceiptSetup(f,{singlePo:true,sharedStock:'pattern',accessoryQuantity:160,expense:'尾部辅料'});
  await f.runtime.run(scene,f.root,async()=>{
   const resource={kind:'order' as const,id:order.productionOrderId};
   await preparation.assign(f.root,resource,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 旧仓收据'},randomUUID());
   const draft=await new ProductionInstructionService(f.db,true).read(primary,order.productionOrderId);
   expect(draft.document.accessories).toMatchObject([{name:accessory.name,group:'包装'}]);
   const work=(await preparation.warehouseReceiptWork(warehouse,resource)).find(item=>item.materialId===accessory.materialId)!;
   const context=await preparationContext(f.db,resource);
   const {kind,materialId,lineId,basis}=work;
   // Persist through the original receipt writer alone as in 0255, when
   // the stock projection was skipped for missing pattern usage.
   const receipt=(quantity:number,replaces?:{recordId:string;version:number})=>appendPreparationMaterial(f.db,context,warehouse.actorId,
    {kind,scopeRef:warehouseReceiptScope(materialId,lineId),state:'partial',expectedVersion:replaces?.version??0,occurredAt:now,
     note:'TEST 旧入库收据',quantities:[{materialId,lineId,name:accessory.name,quantity,unit:basis.unit}],evidenceIds:[],recipientId:null,sourceDocumentVersion:null},
    {target:basis.resource,evidence:{kind,materialId,lineId,unit:basis.unit,scopeRef:work.scopeRef,supplierId:basis.supplierId,
     investment:work.purchase.original,materialFingerprint:basis.adoptedRef,quantity:String(quantity),...(replaces?{replaces}:{})}});
   const effective=await receipt(160,await receipt(159));
   await new DigitalProductionTaskService(f.db).controlResource(f.root,resource,'cancel','TEST 取消原订单',randomUUID());
   const prior=async()=> (await f.db.query(`SELECT (SELECT count(*) FROM digital_preparation_material_versions) AS records,
    (SELECT count(*) FROM rework_external_payables_actions) AS payables,(SELECT count(*) FROM sourcing_finance_reconciliations) AS reconciled`)).rows[0];
   const version='0257_accessory_receipt_stock';
   const sql=await readFile(new URL('../../apps/api/migrations/'+version+'.sql',import.meta.url),'utf8');
   const baseline=await prior();
   const client=await f.db.connect();
   try{
    await client.query('BEGIN');
    expect((await client.query(sql)).rowCount).toBe(1);
    expect((await stockLots(client,{source:sourceId}))[0]!.product).toMatchObject({...effective,price:'0.35'});
   }finally{await client.query('ROLLBACK');client.release();}
   expect(await stockLots(f.db,{source:sourceId})).toEqual([]);
   expect((await f.db.query(sql)).rowCount).toBe(1);
   expect((await f.db.query(sql)).rowCount).toBe(0);
   expect(await preparation.stockList(warehouse)).toMatchObject([{batch:effective.recordId.slice(0,8)+' / 2',free:'160',onHand:'160',held:'0',issued:'0'}]);
   expect(await prior()).toEqual(baseline);
   console.log('原账未变，回退再补一次，重放零笔',baseline,effective);
  });
 }finally{await f.dispose();}
},300000);


describe.skipIf(!url)('寄料统计的实际审核范围',()=>{
 it('同厂同 PO 原批 1 包加库存 80 粒按原包装合计 160 粒，只覆盖一次需求',async()=>{
  const f=await businessAnchorFixture(url!,{throughVersion:beforeAdvancePurchases});
  try{
   await upgradeAdvancePurchases(f.db);
   await installContractForms(f.db);
   const o=await warehouseOriginalIssueFixture(f,{singlePo:true,sharedStock:true,pack80:true,accessoryQuantity:1});
   const {scene,id,sourceId,warehouse,bulk,preparation,scope,resource,batch,accessory,now,instructionVersion}=o;
   await f.runtime.run(scene,f.root,async()=>{
    const options=async()=>(await bulk.read(warehouse,id)).materials!.items.find(r=>r.id===scope.id)!.issueOptions!;
    const send=async(unit:string,quantity:number)=>{
     const selection=(await options()).find(x=>x.unit===unit)!;
     expect(selection).toBeDefined();
     await bulk.dispatchMaterials(warehouse,id,{supplierId:f.supplierId,instructionVersion,occurredAt:now,note:'TEST 跨版本发料',
      items:[{materialId:scope.id,quantity,unit,scope:{scopeRef:selection.scopeRef,lineId:selection.lineId,allocations:[
       {receipt:selection.lots[0]!.receipt,quantity:String(quantity)}]}}]},randomUUID());
    };
    await preparation.recordWarehouseReceiptBatch(warehouse,resource,{...batch,quantity:'1'},randomUUID());
    await send('包',1);
    const v='0254_accessory_stock',sql=await readFile(new URL('../../apps/api/migrations/'+v+'.sql',import.meta.url),'utf8');
    await f.db.query(sql);
    await f.db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[v,createHash('sha256').update(sql).digest('hex')]);
    const lineId=(await productionReadiness(f.db,id)).context.lines[0]!.line_id;
    const position={sourceId,materialId:accessory.materialId,lineId};
    const product=stockProduct(accessory as DevelopmentMaterial)!;
    const lotId=await receiveLot(f.db,warehouse.actorId,{...position,materialId:randomUUID()},
     {...product,at:now,proof:[],recordId:randomUUID(),version:1,fingerprint:'other'},'1');
    await move(f.db,f.root.actorId,(await stockLots(f.db,{lot:lotId}))[0]!,position,'hold',q('80'),{});
    await send('粒',80);
    const db=await f.db.connect();
    try{
     const gates=await bulk.gates(db,id),facts=await productionMaterialFacts(db,id,gates);
     const approval=gates.approval!;
     const rows=await productionMaterialIssues(db,id),basis=(await warehouseDemands(db,[id],'issue')).get(id)!;
     expect(basis.demand.rows.find(r=>r.instructionMaterialId===scope.id)?.unitBasis).toMatchObject({purchase:'包',stock:'粒',stockPerPurchase:'80'});
     expect(rows.map(r=>[r.unit,r.grossQuantity])).toEqual([['包',1],['粒',80]]);
     const list=facts.forPo(lineId,80,[{scopeId:'test',factoryId:f.supplierId,factoryName:'TEST 原厂',version:approval.sourcing_decision_id,
      current:true,quantity:80,sourceRefs:[]}]).filter(row=>row.kind.startsWith('辅料'));
     expect(list.map(materialStatistics)).toMatchObject([{requirement:{required:160,unit:'粒'},state:'complete',effectiveQuantity:160}]);
     expect(list[0]!.events).toHaveLength(2);
     expect(list[0]!.events[0]).toMatchObject({originalUnit:'包',originalQuantity:1,effectiveQuantity:80});
    }finally{db.release();}
   });
  }finally{await f.dispose();}
 },300000);
});
