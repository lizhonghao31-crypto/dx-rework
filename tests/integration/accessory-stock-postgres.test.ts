import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';
import {stockBalances,stockLots,stockProduct,stockUsage,receiveLot,move,free} from '../../apps/api/src/production-platform/accessory-stock.js';
import {resizeStock,stockCoverage,stockNeed,attachStock} from '../../apps/api/src/production-platform/accessory-stock-plan.js';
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
