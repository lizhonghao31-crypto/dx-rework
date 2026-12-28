import {randomUUID} from 'node:crypto';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import {BulkWashingService} from '../../apps/api/src/production-platform/bulk-washing-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {adoptBulkWashingWithClient} from '../../apps/api/src/production-platform/bulk-washing-repository.js';
import {ReceivingService} from '../../apps/api/src/receiving/receiving-service.js';
import {GarmentQualityService,garmentQuality} from '../../apps/api/src/production-platform/garment-quality.js';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {bindFixtureCraftApprover} from '../helpers/secondary-craft-approval-fixture.js';
import {calculateBudget,type BudgetRow} from '@dx-rework/contracts/digital-budget';
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe:describe.skip)('washing prices use the adopted finance decision',()=>{
 let f:Awaited<ReturnType<typeof businessAnchorFixture>>,handoff:DigitalBudgetService,wash:BulkWashingService;
 beforeAll(async()=>{f=await businessAnchorFixture(url!);handoff=new DigitalBudgetService(f.db,true);wash=new BulkWashingService(f.db);});
 afterAll(async()=>{await f?.dispose();});
 const fee=():BudgetRow=>({rowId:randomUUID(),section:'外发工序',category:'洗水',name:'内洗',specification:'',unit:'件',supplier:'',consumption:'1',unitPrice:'2'});
 const arrange=async(orderId:string,lineId:string)=>{
  const duration={minutes:60,calendar:'continuous' as const,reminder:{enabled:true,percent:70}},db=await f.db.connect();
  try{await db.query('BEGIN');await adoptBulkWashingWithClient(db,f.root,orderId,lineId,0,{arrangement:{mode:'after_receipt',reference:'TEST original adopted time',revision:1,accounting:'additional',washing:duration,inspection:duration},staff:{logisticsId:f.people['embroidery-washing-merchandiser']!.actorId,inspectorId:f.people.qc!.actorId},fee:{kind:'pending'},sourceRef:'TEST adopted washing'});await db.query('COMMIT');}finally{db.release();}
 };
 const receive=async(ready:Awaited<ReturnType<typeof f.bulkReady>>)=>{
  const rows=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[ready.caseId])).rows;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const warehouse={...f.people.warehouse!,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
  expect(rows).toHaveLength(ready.input.lineItems.length);
  for(const [i,r] of rows.entries()){
   const count=ready.input.lineItems[i]!.quantity;
   await ready.cutting.record(cutter,r.cutting_order_id,{pieceCount:1,actualCutCount:count,attachmentIds:[await f.image(cutter)]},randomUUID());
  }
  for(const [i,r] of rows.entries()){
   const count=ready.input.lineItems[i]!.quantity;
   await new ReceivingService(f.db).create(warehouse,{cuttingOrderId:r.cutting_order_id,documentQuantity:count,actualQuantity:count,attachmentIds:[await f.image(warehouse)]},randomUUID());
  }
 };
 const setup=async(hasFee=true,beforeCostConfirmation?:(orderId:string)=>Promise<void>)=>{
  const ready=await f.bulkReady('无',undefined,1,undefined,{quantity:4,budgetRows:hasFee?[fee()]:[],...(beforeCostConfirmation?{beforeCostConfirmation}:{})}),orderId=ready.id;
  const lineId=ready.input.lineItems[0]!.lineId!;
  await arrange(orderId,lineId);await receive(ready);
  return {ready,orderId,lineId,primary:f.people.merchandiser!};
 };
 const history=async(id:string)=>(await f.db.query(`SELECT r.snapshot,d.* FROM digital_cost_reviews r JOIN digital_cost_decisions d USING(review_id)
    JOIN digital_production_orders o ON o.source_id=r.source_id WHERE o.production_order_id=$1 ORDER BY r.revision`,[id])).rows;
 const change=async(id:string)=>{
  const quotes=new DigitalQuotationService(f.db,true),resource={kind:'order' as const,id};
  const rows:BudgetRow[]=(await history(id))[0]?.snapshot.rows??(await quotes.read(f.root,resource)).document!.rows;
  const row=rows.find(r=>r.name==='内洗')!;
  const maker=f.people['embroidery-washing-merchandiser']!;
  const q=await quotes.readSecondaryCraft(maker,resource,row.rowId);
  return {quotes,resource,maker,row,body:{expectedVersion:q.version,mode:'in_house' as const,supplierId:null,unit:'件',unitPrice:'3',
    applicableQuantity:null,note:'TEST 洗水更正',attachmentIds:[]}};
 };
 it('S04 keeps original IE and the frozen wash fee after a newer role draft is rejected',async()=>{
  const {orderId,primary}=await setup(),original=await history(orderId);
  const {quotes,maker,row,resource,body}=await change(orderId);
  expect((await quotes.readSecondaryCraft(maker,resource,row.rowId)).canEdit).toBe(false);
  await expect(quotes.writeSecondaryCraft(maker,resource,row.rowId,'draft',body,randomUUID())).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
  expect((await wash.read(f.root,orderId)).scopes[0]!.fee).toMatchObject({unitPrice:'2',version:1});
  expect((await handoff.read(primary,orderId)).canSubmitSourcing).toBe(false);
  expect(await history(orderId)).toEqual(original);
 });
 it('S04 keeps both approved PO prices and the contracted IE independent',async()=>{
  const ready=await f.bulkReady('无',undefined,2,undefined,{poQuantities:[40,60],budgetRows:[fee()],washingPrices:['2','3']});
  const original=(await history(ready.id))[0].snapshot;
  expect(original.rows.find((r:BudgetRow)=>r.name==='内洗').poPrices.map((p:{unitPrice:string})=>p.unitPrice)).toEqual(['2','3']);
  for(const l of ready.input.lineItems)await arrange(ready.id,l.lineId!);
  await receive(ready);
  const scopes=(await wash.read(f.root,ready.id)).scopes;
  const prices=ready.input.lineItems.map(l=>scopes.find(s=>s.lineId===l.lineId)!.fee);
  expect(prices).toMatchObject([{unitPrice:'2'},{unitPrice:'3'}]);
  expect(prices.reduce((sum,r,i)=>sum+(r?.state==='referenced'?Number(r.unitPrice):NaN)*ready.input.lineItems[i]!.quantity,0)).toBe(260);
  expect(Number(ready.input.daxingUnitPrice)).toBe(5);
 });
 it('S03 prevents a merchandiser changing the price, supplier or adopted row',async()=>{
  const {orderId,primary}=await setup(),original=await history(orderId);
  const {quotes,row,resource,body}=await change(orderId);
  await expect(quotes.writeSecondaryCraft(primary,resource,row.rowId,'submit',body,randomUUID())).rejects.toMatchObject({statusCode:403});
  expect(await history(orderId)).toEqual(original);
  expect((await wash.read(f.root,orderId)).scopes[0]!.fee).toMatchObject({rowId:row.rowId,unitPrice:'2'});
 });
 it('does not rewrite contract, finance, original quote or started clocks on a new quotation',async()=>{
  const {orderId,ready}=await setup();
  const old=await history(orderId);
  const sourcing=(await f.db.query('SELECT to_jsonb(c) AS body FROM sourcing_cases c WHERE sourcing_case_id=$1',[ready.caseId])).rows;
  const preparation=(await f.db.query("SELECT * FROM digital_production_task_access WHERE production_order_id=$1 AND task_kind='sourcing_preparation' ORDER BY task_id",[orderId])).rows;
  const receipt=(await garmentQuality(f.db,orderId))[0]!;await new GarmentQualityService(f.db).record(f.root,orderId,{receiptId:receipt.receiptId,quantityVersion:receipt.quantityVersion,qualifiedQuantity:4,occurredAt:new Date().toISOString(),problem:''},randomUUID());
  const washing=new BulkWashingService(f.db),scope=(await washing.read(f.root,orderId)).scopes[0]!;
  await washing.record(f.people['embroidery-washing-merchandiser']!,orderId,{kind:'send',planId:scope.planId,scopeId:scope.scopeId,quantityVersion:scope.quantityVersion,expectedRevision:0,quantity:1,occurredAt:new Date().toISOString(),note:'TEST original actual wash'},randomUUID());
  const before=(await washing.read(f.root,orderId)).scopes[0]!;
  const {quotes,maker,row,resource,body}=await change(orderId);
  await expect(quotes.writeSecondaryCraft(maker,resource,row.rowId,'submit',body,randomUUID())).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
  await expect(quotes.writeSecondaryCraft(await bindFixtureCraftApprover(f),resource,row.rowId,'decision',
    {decision:'approved',expectedVersion:body.expectedVersion},randomUUID())).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
  expect(await history(orderId)).toEqual(old);
  expect((await f.db.query('SELECT to_jsonb(c) AS body FROM sourcing_cases c WHERE sourcing_case_id=$1',[ready.caseId])).rows).toEqual(sourcing);
  expect((await f.db.query("SELECT * FROM digital_production_task_access WHERE production_order_id=$1 AND task_kind='sourcing_preparation' ORDER BY task_id",[orderId])).rows).toEqual(preparation);
  const after=(await washing.read(f.root,orderId)).scopes[0]!;
  expect(after.windows).toEqual(before.windows);expect(after.planId).toBe(before.planId);
  expect(after.fee).toEqual(before.fee);
  expect(after.fee).toMatchObject({state:'referenced',version:1,unitPrice:'2',consumption:'1'});
 });
 it('one pending sourcing task only, no second washing task, original price, original assignee',async()=>{
  const r=await f.costReady('无',1,{budgetRows:[fee()]});
  const tasks=async()=>(await f.db.query(`SELECT t.* FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
    WHERE a.production_order_id=$1 AND a.task_kind='sourcing_preparation'`,[r.id])).rows;
  const before=await tasks();expect(before).toHaveLength(1);
  expect((await handoff.read(r.primary,r.id)).canSubmitSourcing).toBe(true);
  expect(await tasks()).toEqual(before);
 });
 it('a new quote cannot silently reprice an approved charge or create a new budget',async()=>{
  const {orderId}=await setup(),original=await history(orderId);
  const {quotes,row,resource,body,maker}=await change(orderId);
  await expect(quotes.writeSecondaryCraft(maker,resource,row.rowId,'submit',body,randomUUID())).rejects.toMatchObject({code:'COST_SHEET_LOCKED'});
  expect((await f.db.query('SELECT 1 FROM digital_cost_history WHERE production_order_id=$1',[orderId])).rows).toEqual([]);
  expect(await history(orderId)).toEqual(original);
  expect((await wash.read(f.root,orderId)).scopes[0]!.fee).toMatchObject({unitPrice:'2'});
 });
 it('serializes competing wash submissions and replays only the winning input',async()=>{
  // The same two role submissions race while the quotation is still editable.
  // Approval freezes the winner. Both stale pages must then fail to reprice it.
  const {orderId}=await setup(true,async id=>{
   const {quotes,row,resource,body,maker}=await change(id);
   const keys=[randomUUID(),randomUUID()];
   const attempt=(i:number)=>quotes.writeSecondaryCraft(maker,resource,row.rowId,'submit',body,keys[i]!);
   const results=await Promise.allSettled([attempt(0),attempt(1)]);
   const win=results.findIndex(r=>r.status==='fulfilled');
   expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
   expect(results[1-win]).toMatchObject({status:'rejected',reason:{statusCode:409}});
   const submitted=await attempt(win);
   await expect(quotes.writeSecondaryCraft(maker,resource,row.rowId,'submit',{...body,unitPrice:'4'},keys[win]!)).rejects.toMatchObject({statusCode:409});
   await quotes.writeSecondaryCraft(await bindFixtureCraftApprover(f),resource,row.rowId,'decision',
    {decision:'approved',expectedVersion:submitted.receipt.appliedVersion!},randomUUID());
  });
  const {quotes,row,resource,body,maker}=await change(orderId);
  expect(row.unitPrice).toBe('3');
  const attempts=await Promise.allSettled([1,2].map(()=>quotes.writeSecondaryCraft(maker,resource,row.rowId,'submit',{...body,unitPrice:'4'},randomUUID())));
  expect(attempts).toMatchObject([1,2].map(()=>({status:'rejected',reason:{code:'COST_SHEET_LOCKED'}})));
  expect(await history(orderId)).toHaveLength(1);
 });
 it('S03 exposes only the adopted expense and keeps other cost fields private',async()=>{
  const {orderId}=await setup();
  const active=await wash.read(f.root,orderId);
  expect(active.scopes[0]!.fee).toMatchObject({unitPrice:'2',version:1});
  const hidden=await wash.read(f.people['embroidery-washing-merchandiser']!,orderId);
  expect(hidden.scopes[0]).not.toHaveProperty('fee');
  expect(JSON.stringify(hidden)).not.toContain('salePrice');
  const snapshot=(await history(orderId))[0].snapshot;
  expect(calculateBudget({rows:snapshot.rows,freight:'',cm:'',salePrice:'',currency:'人民币',fabricType:'',productCategory:'',date:null,monthSeries:'',outsourcingScope:'',outsourcingUnitPrice:'',imageAttachmentIds:[]}).cost).toBe(snapshot.cost);
 });
 it('a missing charge stays pending, never guessed or added through a wash plan',async()=>{
  const {orderId,lineId}=await setup(false);
  const {document}=(await f.db.query('SELECT document FROM digital_bulk_washing_plans WHERE production_order_id=$1',[orderId])).rows[0];
  const client=await f.db.connect();
  try{
   await client.query('BEGIN');
   await expect(adoptBulkWashingWithClient(client,f.root,orderId,lineId,1,{...document,fee:{kind:'budget_row',version:1,rowId:randomUUID()}},'TEST invalid')).rejects.toMatchObject({statusCode:409});
  }finally{await client.query('ROLLBACK');client.release();}
  expect((await wash.read(f.root,orderId)).scopes[0]!.fee).toEqual({state:'pending'});
 });
});
