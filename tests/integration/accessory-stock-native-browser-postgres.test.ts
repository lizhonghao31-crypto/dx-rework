import {productionMaterialFacts} from '../../apps/api/src/production-platform/production-statistics-materials.js';
import {factoryProductionScopes} from '../../apps/api/src/production-platform/factory-production-facts.js';
import {receiveFinishedBatch,verifySplitIssues} from '../helpers/production-issue-statistics.js';
import {priorPurchaseBalance} from '../../apps/api/src/production-platform/preparation-prior-purchases.js';
import {originalMaterialIssueHistory} from '../../apps/api/src/production-platform/warehouse-material-issue.js';
import {priorWarehouseReceipts} from '../../apps/api/src/production-platform/warehouse-receipt-projection.js';
import type {Page} from 'playwright-core';
import {approvedFixtureCost} from '../helpers/cost-approval-fixture.js';
import {AuxiliaryCatalogService} from '../../apps/api/src/access/auxiliary-catalog-service.js';
import {RootAuthority} from '../../apps/api/src/access/root-authority.js';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {it,expect,describe} from 'vitest';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {selectReceiptImage} from '../helpers/warehouse-receipt-file.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
import {captureTechnicalEnrollment} from '../../apps/api/src/production-platform/development-cycle-evidence.js';
import {publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {InitialCustomerOrderDraftSchema} from '@dx-rework/contracts/digital-production';
import {beijingCalendarDate,DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import type {ProductionReadinessState} from '@dx-rework/contracts/production-readiness';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
async function cancelItem(h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>,sourceId:string,name:string,approved=false){
 const f=h.f;
   // Finalized samples can exercise the original cancellation path only as Root.
   const detail=await h.open(approved?f.root.actorId:f.people['sample-designer']!.actorId,1150,{},'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
   try{
    detail.page.setDefaultTimeout(12000);
    const notice=detail.page.getByRole("region",{name:"站内提醒"}).getByRole("button",{name:"我知道了"});
    await detail.page.addLocatorHandler(notice,()=>notice.click());
    const panel=detail.page.getByRole('region',{name:'订单生产信息增减',exact:true});
    if(!await panel.evaluate(el=>el.hasAttribute('open')))await panel.locator('summary').first().click();
    await panel.locator('.production-amend-row').filter({hasText:name}).getByText('取消使用').click();
    const response=detail.page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/production-material'));
    await panel.getByText('确认取消',{exact:true}).click();
    const cancelled=await response;
    expect(cancelled.status(),await cancelled.text()).toBe(200);
   }finally{await detail.close();}
}
describe.skipIf(!url)('B5-B 库存跨单原入口',()=>{
 it('跟单两窗抢同一实收，原批收货、采购缺口与仓库可用量一致',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-stock-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,merchandiserWorkbench:true,workbenchNumberedCreation:true,accessCatalog:true});
 const {f,db}=h,designer=f.people['sample-designer']!,ie=f.people.ie!,paper=f.people['pattern-room-worker']!,merch=f.people.merchandiser!,warehouse=f.people.warehouse!;
 const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),quotes=new DigitalQuotationService(db,true);
 const service=new ProductionReadinessService(db);
 try{
  console.log('evidence',evidence);
  await prepareRewashSettings(f);
  const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-STOCK-F',supplierName:'TEST 原布厂',supplierType:'fabric',changeReason:'TEST 选商'}));
  const units={purchase:'个',stock:'个',usage:'个'};
  const catalog=new AuxiliaryCatalogService(db,new RootAuthority(db,'anchor-test','uat-root'));
  const entry=await catalog.create(f.root,{name:'TEST 滑扣',specification:'12mm',auxiliaryKind:'普通辅料',
   profile:{kind:'辅料',expense:'车缝辅料',color:'白',units,preferred:supplier.supplierId,offers:[{supplierId:supplier.supplierId,version:supplier.version,name:'TEST 原布厂',price:'0.35',units}]}
  },randomUUID());
  const create=async(pieces=80)=>{
  const style='TEST-USE-'+randomUUID().slice(0,8);
  const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const main={materialId:randomUUID(),category:'主布',fabricType:'梭织' as const,label:'主布',supplier:'TEST 原布厂',supplierReference:supplier,name:'TEST 棉',width:'150',weight:'200',composition:'棉',consumption:'',
   color:'黑',specification:'TEST40支',quantity:'',quantityUnit:'米',pricingUnit:'米',unitPrice:'12.8',requiredThisRound:true,available:true,expectedDate:null};
  const extra={...main,materialId:randomUUID(),expectedDate:beijingCalendarDate(new Date()),label:'辅料',category:'辅料',name:'TEST 滑扣',specification:'12mm',color:'白',unitPrice:'0.35',width:'',weight:'',composition:'',
   pricingUnit:'个',quantityUnit:'个',unitBasis:units,designerUsage:'1',expense:'车缝辅料',auxiliaryKind:'普通辅料',auxiliaryCatalog:{id:entry.id,version:1,usageUnit:'个'}};
  const doc=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),template:'上衣',quotationMode:'automatic_v1',
   materialUsageSource:'published_pattern',quantity:1,sizes:['M'],sampleSize:'M',sizeQuantities:[1],
   customerOrderDraft:{withOrder:false,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,
    primaryMerchandiserId:merch.actorId,salesSeries:'P04',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,lines:[{color:'',sizes:[{size:'',quantity:''}]}]})},
   measurements:[{name:'胸围',values:['50']}],files:[{attachmentId:await f.image(designer),kind:'款图'}],
   workbenchSheet:{version:1,styleName:'TEST 核价',brand:'TEST',referenceNote:'',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]},
   materials:[main,extra]});
  const draft=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
  const resource={kind:'source' as const,id:sourceId};
  const published=await forms.publish(designer,sourceId,draft.version,randomUUID());
  const connection=await db.connect();
  try{
   const event=(await connection.query("SELECT id FROM audit_events WHERE action='digital_source_created' AND entity_id=$1",[sourceId])).rows[0];
   await captureTechnicalEnrollment(connection,designer.actorId,sourceId,event.id);
  }finally{connection.release();}
  const read=()=>quotes.readSnapshot(designer,resource);
  const usage=[{materialId:main.materialId,unit:'米',consumption:'0.84'}];
  await read();
  await publishedTechnicalFixture(db,f.root,sourceId,doc,published.version,paper.actorId,undefined,undefined,1,usage);
  await forms.convertToPreorder(designer,sourceId,{customerCode:'PD',expectedRound:1,expectedVersion:published.version,materials:doc.materials.filter(x=>x.category!=="辅料")},randomUUID());
  const before=await read(),ieRow=before.rows.find(r=>r.assignment.priceRole==='ie_reviewer')!;
  await quotes.saveIePrice(ie,resource,ieRow.rowId,{expectedVersion:before.version,unitPrice:'15.50'},randomUUID());
  const created=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P04',requiresColorMatching:false,
   designStyleNo:style,orderDate:beijingCalendarDate(new Date()),primaryMerchandiserId:merch.actorId,productionPlanning:{craftSteps:[],preshrink:false},
   lines:[{formalPoNo:style+'-1',color:'黑',customerDeliveryDate:'2027-11-30',sizes:[{size:'M',quantity:pieces}]}]}),randomUUID(),sourceId);
  const target={kind:'order' as const,id:created.productionOrderId};
  const priced=await quotes.read(designer,resource);
  const confirmed=await quotes.confirm(designer,resource,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'56.50',
   amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'includes_tax',
   sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST B5 库存',workbenchPricing:{field:'customerUnitPrice',value:'50',tax:{basis:'includes_tax',rate:'13'}},
   confirmedAt:new Date(Date.now()-1000).toISOString()},randomUUID());
  const sent=await quotes.sendCosts(designer,resource,{expectedVersion:confirmed.version,confirmationVersion:confirmed.version,round:1,documentVersion:published.version,previousReview:null},randomUUID());
  await approvedFixtureCost(f,quotes,sent.costReviews![0]!.id);
  await service.assign(f.root,target,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 收货'},randomUUID());
  const state=()=>service.read(merch,target);
  const lineId=(await state()).lines[0]!.lineId;
  const post=(sheet:ProductionReadinessState,n:number,key:string=randomUUID(),at=new Date().toISOString())=>{
   const hand=sheet.facts.find(x=>x.kind==='design_handover')!;
   return service.record(merch,target,{kind:'material_investment',scopeRef:'whole',expectedVersion:sheet.facts.find(x=>x.kind==='material_investment')?.version??0,state:'ready',
    occurredAt:at,note:'TEST 真实采购',quantities:[{materialId:extra.materialId,lineId,name:extra.name,quantity:n,unit:'个'}],
    evidenceIds:[],sourceDocumentVersion:null,recipientId:null,purchaseBasis:sheet.purchasePlan!.basis,investmentAddition:{recordId:hand.recordId,version:hand.version}},key);
  };
  return {sourceId,style,target,lineId,extra,state,post};
  };
  type Created=Awaited<ReturnType<typeof create>>;
  const stock=(o:Created,sheet:ProductionReadinessState,n:number)=>({basis:sheet.purchasePlan!.basis,rows:[{materialId:o.extra.materialId,lineId:o.lineId,quantity:String(n)}]});
  const receipt=async(o:Created,n:number,version=0)=>{
   const work=(await service.warehouseReceiptWork(warehouse,o.target)).find(r=>r.materialId===o.extra.materialId)!;
   const body={kind:'accessories_ready' as const,scopeRef:work.scopeRef,materialId:o.extra.materialId,lineId:work.lineId,unit:work.basis.unit,
    supplierId:work.basis.supplierId,investment:work.purchase.original,materialFingerprint:work.basis.adoptedRef,expectedReceiptVersion:version,
    quantity:String(n),occurredAt:new Date().toISOString(),note:'TEST 实收',evidenceIds:[await f.image(warehouse)]};
   const result=await service.recordWarehouseReceiptBatch(warehouse,o.target,body,randomUUID());
   const row=result.history.find(x=>x.warehouseReceipt?.materialId===o.extra.materialId&&x.version===version+1)!;
   return {body,ref:{recordId:row.recordId,version:row.version}};
  };
  const first=await create();
  await first.post(await first.state(),180);
  await receipt(first,80);
  const spare=await receipt(first,100,1);
  const balance=async()=> (await service.stockList(warehouse)).find(l=>l.batch===spare.ref.recordId.slice(0,8)+' / 2')!;
  expect(await balance()).toMatchObject({onHand:'100',free:'100',held:'0'});
  await expect(service.stockList(designer)).rejects.toThrow();
  const orders=[await create(),await create()];
  const tabs=await Promise.all(orders.map(o=>h.open(merch.actorId,1200,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+o.style)));
  try{
   for(const {page} of tabs){
    page.setDefaultTimeout(12000);
    await page.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
    const stock=page.getByRole('region',{name:'采购清单'}).locator('tbody tr').filter({hasText:'TEST 滑扣'}).locator('.pp-stock');
    await stock.last().waitFor();
    expect(await stock.allTextContents()).toEqual(['100 个','0 个']);
    await page.getByRole('button',{name:'用库存',exact:true}).click();
    await page.getByRole('button',{name:'用 80 个',exact:true}).click();
    expect(await page.getByRole('region',{name:'辅料库存'}).innerText()).toContain('可用 100 个');
   }
   await tabs[0]!.page.getByRole('region',{name:'采购清单'}).screenshot({path:join(evidence,'before.png')});
   expect((await balance()).free).toBe('100');
   const before=await Promise.all(orders.map(o=>o.state()));
   const requests:string[]=[];
   const results=await Promise.all(tabs.map(async({page},i)=>{
    const [result]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/stock')&&r.request().method()==='POST'),page.getByRole('button',{name:'确认用库存'}).click()]);
    requests[i]=result.request().headers()['idempotency-key']!;return result.status();
   }));
   expect([...results].sort()).toEqual([200,409]);
   const loser=results.indexOf(409),page=tabs[loser]!.page;
   const win=1-loser,successful=orders[win]!,losing=orders[loser]!;
   const prior=before[win]!,use=stock(successful,prior,80);
   // This order uses another order's batch. It has no incoming purchase or factory task.
   expect(await service.warehouseReceiptWork(warehouse,successful.target)).toHaveLength(0);
   expect((await f.db.query("SELECT 1 FROM digital_production_task_access WHERE production_order_id=$1 AND task_kind='warehouse_dispatch'",[successful.target.id])).rowCount).toBe(0);
   const center=await h.open(warehouse.actorId,390,{},'/ui/digital-production?workspace=warehouse');
   try{
    const page=center.page;page.setDefaultTimeout(15000);
    await page.getByRole('searchbox',{name:'搜索订单、PO 或物料'}).fill(successful.style);
    await page.getByRole('button',{name:'搜索',exact:true}).click();
    await page.getByRole('region',{name:'仓库订单'}).getByText(successful.style,{exact:true}).click();
    expect(await page.getByRole('button',{name:/打开订单/}).count()).toBe(1);
    const ship=page.getByRole('link',{name:'寄料',exact:true});
    await ship.waitFor();
    expect(new URL((await ship.getAttribute('href'))!,page.url()).searchParams.get('bulk')).toBe(successful.target.id);
    expect(await page.getByRole('region',{name:'仓库订单'}).innerText()).toContain('80 个');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:join(evidence,'warehouse-held-only.png')});
    await ship.click();
    await page.getByRole('heading',{name:'寄料',exact:true}).waitFor();
   }finally{await center.close();}
   await expect(service.warehouseOrders(designer,{page:1,status:'open',search:successful.style})).rejects.toThrow();
   expect((await balance()).free).toBe('20');
   await service.stock(merch,successful.target,use,requests[win]!);
   await expect(service.stock(merch,successful.target,use,randomUUID())).rejects.toThrow('已留');
   await expect(service.stock(merch,successful.target,stock(successful,prior,70),requests[win]!)).rejects.toThrow('不同内容');
   await expect(successful.post(prior,80)).rejects.toThrow('已留');
   await expect(service.stock(designer,successful.target,use,randomUUID())).rejects.toThrow();
   await page.getByText(/现可用 20个/).first().waitFor();
   const input=page.getByLabel(/滑扣.*用库存/);
   expect(await input.inputValue()).toBe('80');
   await input.fill('20');
   const [ok]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/stock')&&r.request().method()==='POST'),page.getByRole('button',{name:'确认用库存'}).click()]);
   expect(ok.status(),await ok.text()).toBe(200);
   const row=(await orders[loser]!.state()).purchasePlan!.rows[1]!;
   expect(row).toMatchObject({remaining:'60',stock:{free:'0',held:'20'}});
   await page.getByRole('button',{name:'填入全部缺口'}).click();
   expect(await page.getByLabel('TEST 滑扣 · 本次采购量').inputValue()).toBe('60');
   await page.getByRole('region',{name:'采购清单'}).screenshot({path:join(evidence,'after.png')});
   console.log('06-01/02/03/07',results,row.stock);
   await expect(service.recordWarehouseReceiptBatch(warehouse,first.target,{...spare.body,expectedReceiptVersion:2,
    replaces:spare.ref,quantity:'70'},randomUUID())).rejects.toThrow('留用 100');
   await cancelItem(h,successful.sourceId,successful.extra.name,true);
   expect((await balance()).free).toBe('80');
   const lifecycle=new DigitalProductionTaskService(db);
   const control=async(o:Created,kind:'source'|'order',action:'cancel'|'pause'|'resume',key:string=randomUUID())=>
    lifecycle.controlResource(f.root,kind==='source'?{kind,id:o.sourceId}:o.target,action,'TEST 订单状态',key);
   await control(losing,'order','pause');
   expect((await balance()).free).toBe('80');
   await expect(service.stock(merch,losing.target,stock(losing,await losing.state(),20),randomUUID())).rejects.toThrow();
   await control(losing,'order','resume');
   expect((await balance()).held).toBe('20');
   const key=randomUUID();
   await control(losing,'order','cancel',key);await control(losing,'order','cancel',key);
   expect((await balance()).free).toBe('100');
   // Cancellation alone must release the 80 with no purchase or receipt.
   const cancel=await create(),cs=await cancel.state();
   await service.stock(merch,cancel.target,stock(cancel,cs,80),randomUUID());
   await cancelItem(h,cancel.sourceId,cancel.extra.name,true);
   expect((await balance()).free).toBe('100');
   expect((await cancel.state()).facts.some(x=>x.kind==='material_investment')).toBe(false);
   console.log('06-04/12/13/16',await balance());
   const debts=async()=>(await db.query(`select (select count(*) from rework_external_payables_actions) as payables,
    (select count(*) from sourcing_finance_reconciliations) as reconciled`)).rows[0];
   const priorDebts=await debts();
   const only=await create(100),fresh=await only.state();
   await service.stock(merch,only.target,stock(only,fresh,100),randomUUID());
   await expect(only.post(fresh,100)).rejects.toThrow('已留');
   expect((await only.state()).purchasePlan!.rows[1]).toMatchObject({invested:'0',remaining:'0',stock:{held:'100'}});
   expect((await only.state()).history.filter(x=>x.kind==='material_investment')).toHaveLength(0);
   await control(only,'order','cancel');
   const race=await create(100),rs=await race.state();
   const writes=await Promise.allSettled([service.stock(merch,race.target,stock(race,rs,100),randomUUID()),race.post(rs,100)]);
   expect(writes.filter(w=>w.status==='fulfilled')).toHaveLength(1);
   const current=(await race.state()).purchasePlan!.rows[1]!;
   expect(current.remaining).toBe('0');
   expect(Number(current.invested)+Number(current.stock!.held)).toBe(100);
   console.log('06-21 同一缺口100 并发采购和用库存',current.invested,current.stock!.held);
   await control(race,'order','cancel');
   const payFirst=await create(100),priorBuy=await payFirst.state();
   await payFirst.post(priorBuy,100);
   await expect(service.stock(merch,payFirst.target,stock(payFirst,priorBuy,100),randomUUID())).rejects.toThrow('已投');
   expect((await payFirst.state()).purchasePlan!.rows[1]).toMatchObject({invested:'100',remaining:'0',stock:{transit:'100',held:'0'}});
   const buy=await create(100),at=await buy.state();
   const purchaseTab=await h.open(merch.actorId,1200,{},'/ui/digital-production?workspace=merchandiser&kind=preparation&search='+buy.style);
   try{
    const pg=purchaseTab.page;
    pg.setDefaultTimeout(15000);
    await pg.reload();
    await pg.getByRole('button',{name:'办理本单投面辅料',exact:true}).click();
    expect(await pg.getByLabel('实际发生时间（北京时间）').count()).toBe(0);
    await pg.getByLabel('TEST 滑扣 · 本次采购量').fill('120');
    await pg.getByText('超过余量，请核对',{exact:true}).waitFor();
    const [posted]=await Promise.all([pg.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/materials')),
      pg.getByRole('button',{name:'登记本次投料',exact:true}).click()]);
    expect(posted.status(),await posted.text()).toBe(200);
    await service.record(merch,buy.target,posted.request().postDataJSON(),posted.request().headers()['idempotency-key']!);
   }finally{await purchaseTab.close();}
   const buying=await buy.state();
   expect(buying.history.filter(x=>x.kind==='material_investment')).toHaveLength(1);
   expect(buying.purchasePlan!.rows[1]).toMatchObject({invested:'120',remaining:'0',stock:{held:'0',transit:'120',free:'100'}});
   expect((await service.stockList(warehouse)).some(l=>l.onHand==='120')).toBe(false);
   await expect(service.stock(merch,buy.target,stock(buy,at,100),randomUUID())).rejects.toThrow();
   expect((await balance()).free).toBe('100');
   await receipt(buy,120);
   expect((await service.stockList(warehouse)).find(l=>l.onHand==='120')).toMatchObject({held:'100',free:'20'});
   const arrived=await buy.state();
   expect(arrived.history.filter(x=>x.kind==='accessories_ready')).toHaveLength(1);
   expect(arrived.purchasePlan!.rows[1]).toMatchObject({invested:'120',stock:{held:'100',transit:'0',free:'120'}});
   expect(await debts()).toEqual(priorDebts);
   console.log('06-21 实际采购仅一笔120，实收120，留100，新增可用20。核对原有应付与核账记录',priorDebts);
   const key2=randomUUID();
   await control(buy,'source','cancel',key2);await control(buy,'source','cancel',key2);
   expect((await service.stockList(warehouse)).find(l=>l.onHand==='120')).toMatchObject({held:'0',free:'120'});
   const late=await create();
   await late.post(await late.state(),10);
   await cancelItem(h,late.sourceId,late.extra.name,true);
   expect((await service.stockList(warehouse)).some(l=>l.onHand==='10')).toBe(false);
   await receipt(late,10);
   expect((await service.stockList(warehouse)).find(l=>l.onHand==='10')).toMatchObject({held:'0',free:'10'});
   console.log('06-18/21 原账未覆盖，无重复在途');
  }finally{await Promise.all(tabs.map(t=>t.close()));}
 }finally{await h.writeEvidence();await h.dispose();}
 },540000);
});
import {quotationExact} from '@dx-rework/contracts/digital-quotation';
import {stockUsage,stockLots,move,receiveLot} from '../../apps/api/src/production-platform/accessory-stock.js';
import {warehouseOriginalIssueFixture,warehouseReceiptSetup} from '../helpers/warehouse-original-issue-fixture.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
(url?it:it.skip)('款号唛沿普通辅料采购和收料，原发料页发30、原设计取消只释放50、原记录实收可用退回10',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-stock-issue-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,cutting:true,workbenchNumberedCreation:true,originalCraftRework:true,merchandiserWorkbench:true});
 const f=h.f;
 configureTimelineAdoption(f.db,'fixed_v2');
 try{
  console.log(evidence);
  const prepared=await warehouseOriginalIssueFixture(f,{sharedStock:true,singlePo:true,roleOnly:true,accessoryName:'TEST 款号唛'});
  const {id,warehouse,resource,batch,preparation,scope,bulk,now,sourceId}=prepared;
  await f.runtime.run(prepared.scene,f.root,()=>preparation.recordWarehouseReceiptBatch(warehouse,resource,{...batch,quantity:'100'},randomUUID()));
  expect(prepared.accessory).toMatchObject({category:'辅料',expense:'车缝辅料',name:'TEST 款号唛',designerUsage:'1'});
  const received=await f.runtime.run(prepared.scene,f.root,()=>preparation.read(warehouse,resource));
  expect(received.history.filter(row=>row.warehouseReceipt?.materialId===prepared.accessory.materialId)).toHaveLength(1);
  expect(received.history.some(row=>row.kind==='style_label_ready')).toBe(false);
  expect(received.canRecord).not.toContain('style_label_ready');
  // Keep the original handover and receipt evidence fixed while the ledger
  // moves from held to issued, cancelled and physically returned.
  const {work}=prepared;
  const original={name:work.name,...work.purchase.original,invested:work.purchase.invested.quantity,basis:work.basis,entry:work.purchase};
  const check=async(held:string,free:string,issued:string)=>{
   const [row]=await preparation.stockList(warehouse);
   const events=await originalMaterialIssueHistory(f.db,id),lots=await stockLots(f.db,{source:sourceId});
   expect(priorPurchaseBalance(original,received.history,events,now,[],lots))
    .toMatchObject({unit:'个',received:'100',issued,unissued:String(100-Number(issued))});
   console.log('原批余额',row);expect(row).toMatchObject({held,free,issued,onHand:String(100-Number(issued))});
  };
  await check('80','20','0');
  const po=(await bulk.read(warehouse,id)).cutting.lines[0]!.poNumber!;
  const center=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(po));
  try{
   const page=center.page;
   page.setDefaultTimeout(12000);
   await page.getByRole('heading',{name:'仓库中心'}).waitFor();
   const order=page.getByRole('button',{name:/打开订单/});
   await order.waitFor();
   expect(await order.count()).toBe(1);
   await order.press('Enter');
   await page.screenshot({path:join(evidence,'warehouse-orders.png')});
   await page.getByRole('link',{name:'收料',exact:true}).click();
   await page.getByRole('region',{name:'仓库实际收料'}).waitFor();
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await page.getByRole('heading',{name:'仓库中心'}).waitFor();
   expect(new URL(page.url()).searchParams.get('search')).toBe(po);
   await page.getByRole('link',{name:'验布',exact:true}).click();
   await page.getByRole('button',{name:'更正验布报告',exact:true}).waitFor();
   expect(await page.getByRole('button',{name:'允许继续使用',exact:true}).count()).toBe(0);
   expect((await bulk.read(warehouse,id)).tasks.find(task=>task.taskKind==='warehouse_preshrink')).toMatchObject({canExecute:true,assigneeId:null,unmetConditions:[]});
   await page.getByRole('button',{name:'返回仓库',exact:true}).click();
   await page.getByRole('heading',{name:'仓库中心'}).waitFor();
   await page.getByRole('link',{name:'寄料',exact:true}).click();
   await page.getByRole('heading',{name:'寄料',exact:true}).waitFor();
   await page.getByText('库存 100 个',{exact:true}).waitFor();
   await page.getByText('本单还需寄 80 个',{exact:true}).waitFor();
   await page.getByText('已寄出 0 个',{exact:true}).waitFor();
  }finally{await center.close();}
  const tab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive&status=completed&search='+encodeURIComponent(po));
  try{
   const page=tab.page;
   page.setDefaultTimeout(12000);
   await page.getByRole('button',{name:'物料库存',exact:true}).click();
   await page.getByRole('region',{name:'物料库存'}).getByText('可用 20 个',{exact:true}).waitFor();
   await page.screenshot({path:join(evidence,'stock.png')});
   await page.getByRole('button',{name:'待收料',exact:true}).click();
   const designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true);
   const opened=await forms.readDocument(designer,sourceId,undefined,true);
   await page.getByRole('row').filter({hasText:scope.name}).getByRole('link',{name:'本单发料',exact:true}).click();
   await page.getByRole('heading',{name:'寄料',exact:true}).waitFor();
   await page.getByRole('textbox',{name:/本次寄出（个）/}).fill('30');
   expect(await page.getByLabel('实际时间（北京时间）',{exact:true}).count()).toBe(0);
   const committed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/materials-dispatch'));
   await page.getByRole('button',{name:'保存本次寄料',exact:true}).click();
   const sent=await committed;
   expect(sent.status(),await sent.text()).toBe(200);
   await check('50','20','30');
   await page.getByText('库存 70 个',{exact:true}).waitFor();
   await page.getByText('本单还需寄 50 个',{exact:true}).waitFor();
   await page.getByText('已寄出 30 个',{exact:true}).waitFor();
   for(const width of [1363,390]){
    await page.setViewportSize({width,height:915});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:join(evidence,width===390?'sent-phone.png':'sent.png')});
    if(width===390){
     await page.getByRole('button',{name:'保存本次寄料',exact:true}).evaluate(button=>button.scrollIntoView({block:'center'}));
     await page.screenshot({path:join(evidence,'sent-phone-footer.png')});
    }
   }
   await page.setViewportSize({width:1165,height:960});
   await expect(forms.changeProductionMaterial(designer,sourceId,{action:'取消',materialId:prepared.accessory.materialId,
    expectedDocumentVersion:opened.version,roundNumber:1,lines:opened.productionChange!.lines,preview:opened.productionChange!.preview},randomUUID())).rejects.toThrow('已发 30');
   await cancelItem(h,sourceId,scope.name);
   await check('0','70','30');
   await expect(bulk.dispatchMaterials(warehouse,id,sent.request().postDataJSON(),randomUUID())).rejects.toThrow();
   await page.reload();
   await page.getByLabel('本次实收可用').fill('10');
   const registered=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/stock-return'));
   await page.getByRole('button',{name:'登记退回'}).click();
   const returned=await registered;expect(returned.status(),await returned.text()).toBe(200);
   await page.reload();
   await page.getByText(/已退 10 · 可退 20/).waitFor();
   await page.screenshot({path:join(evidence,'returned.png')});
   await check('0','80','20');
   const actual=stockUsage(await stockLots(f.db,{source:sourceId}),sourceId);
   expect(actual).toMatchObject([{issued:'20',cost:'7'}]);
   console.log('06-06 原仓库退料后实领成本',actual);
  }finally{await tab.close();}
 }finally{await h.writeEvidence();await h.dispose();}
},300000);

(url?it:it.skip)('辅料首批有单，补送五个无单，实收和库存按两批保留',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-warehouse-supplement-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,cutting:true,workbenchNumberedCreation:true,originalCraftRework:true,merchandiserWorkbench:true});
 const f=h.f;
 configureTimelineAdoption(f.db,'fixed_v2');
 try{
  console.log(evidence);
  const {warehouse,preparation,accessory,order,style,sourceId,scene}=await warehouseReceiptSetup(f,{sharedStock:'pattern',singlePo:true,accessoryQuantity:100});
  const id=order.productionOrderId,resource={kind:'order' as const,id};
  await f.runtime.run(scene,f.root,()=>preparation.assign(f.root,resource,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 预购转正式'} ,randomUUID()));
  const tab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive&search='+encodeURIComponent(style));
  const page=tab.page;
  try{
   page.setDefaultTimeout(10000);
   const queue=page.getByRole('region',{name:'待收料',exact:true});
   await queue.getByRole('row').filter({hasText:accessory.name}).getByRole('link',{name:'实际收料',exact:true}).click();
   const work=page.getByRole('region',{name:'仓库实际收料',exact:true});
   const save=work.getByRole('button',{name:'保存实际收料',exact:true});
   for(const amount of ['95','5']){
    await work.getByRole('textbox',{name:'本次数量（个）',exact:true}).fill(amount);
    expect(await work.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
    if(amount==='95'){
     expect(await save.isDisabled()).toBe(true);
     await selectReceiptImage(page,h);
    }else{
     expect(await save.isEnabled()).toBe(true);
     await work.getByText('收货单（选填）',{exact:true}).waitFor();
    }
    const [post]=await Promise.all([page.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),save.click()]);
    expect(post.status(),await post.text()).toBe(200);
    expect(post.request().postDataJSON().evidenceIds).toHaveLength(amount==='95'?1:0);
    await work.getByText(amount==='95'?/已实收：95 个/:/已实收：100 个/).waitFor();
    if(amount==='95')await page.reload();
   }
   const item=(await preparation.warehouseReceiptWork(warehouse,resource,true)).find(row=>row.materialId===accessory.materialId)!;
   expect(item.received?.quantity).toBe('100');
   expect(item.activeBatches.map(b=>[b.quantity.quantity,b.evidenceIds?.length]).sort()).toEqual([['5',0],['95',1]]);
   const lots=await stockLots(f.db,{source:sourceId});
   expect(lots).toHaveLength(2);
   expect(lots.map(l=>l.received).sort()).toEqual([quotationExact('5'),quotationExact('95')].sort());
   expect(lots.every(l=>l.events.length===1)).toBe(true);
   const rows=(await preparation.stockList(warehouse)).filter(l=>l.name===accessory.name);
   expect(rows.map(l=>l.onHand).sort()).toEqual(['5','95']);
   await page.screenshot({path:join(evidence,'supplement.png'),fullPage:true});
  }finally{await tab.close();}
 }finally{await h.writeEvidence();await h.dispose();}
},260000);

(url?it:it.skip)('转正式未有单件用量、未发布制单，仓管实收即入库，跟单制单继承原分类',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-warehouse-linked-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,cutting:true,workbenchNumberedCreation:true,originalCraftRework:true,merchandiserWorkbench:true});
 const f=h.f;
 configureTimelineAdoption(f.db,'fixed_v2');
 try{
  console.log(evidence);
  const {warehouse,preparation,primary,accessory,order,style,sourceId}=await warehouseReceiptSetup(f,{sharedStock:'pattern',singlePo:true,accessoryQuantity:160});
  const id=order.productionOrderId,resource={kind:'order' as const,id};
  expect((await preparation.read(f.root,resource)).responsibility.warehouseWorkerId).toBeNull();
  const tab=await h.open(warehouse.actorId,1165,{},'/ui/digital-production?workspace=warehouse&tab=receive&search='+encodeURIComponent(style));
  const page=tab.page;
  try{
   page.setDefaultTimeout(10000);
   const queue=page.getByRole('region',{name:'待收料',exact:true});
   await queue.getByRole('row').filter({hasText:accessory.name}).getByRole('link',{name:'实际收料',exact:true}).click();
   const work=page.getByRole('region',{name:'仓库实际收料',exact:true});
   await work.getByRole('textbox',{name:'本次数量（个）',exact:true}).fill('160');
   expect(await work.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
   await work.getByLabel('收料说明（选填）',{exact:true}).fill('TEST 原核准160');
   await selectReceiptImage(page,h);
   const [saved]=await Promise.all([page.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),
    work.getByRole('button',{name:'保存实际收料',exact:true}).click()]);
   expect(saved.status(),await saved.text()).toBe(200);
   const item=(await preparation.warehouseReceiptWork(warehouse,resource)).find(row=>row.materialId===accessory.materialId)!;
   expect(item).toMatchObject({purchase:{invested:{quantity:'160'}},received:{quantity:'160'},balance:{procurementRemaining:'0'}});
   expect((await preparation.read(warehouse,resource)).history.find(row=>row.warehouseReceipt?.materialId===accessory.materialId)?.recordedBy).toBe(warehouse.actorId);
   console.log('原采购、普通仓管原入口实收',item.purchase,item.received,item.balance);
   await page.screenshot({path:join(evidence,'receipt.png')});
   await page.goto(h.base+'/ui/digital-production?workspace=warehouse');
   await page.getByRole('button',{name:'库存',exact:true}).click();
   const stock=await preparation.stockList(warehouse);
   console.log('同一批库存',stock);
   expect(stock).toMatchObject([{name:accessory.name,onHand:'160',held:'0',free:'160'}]);
   await page.getByRole('region',{name:'物料库存'}).waitFor();
   await page.getByText('可用 160 个',{exact:true}).waitFor();
   await page.screenshot({path:join(evidence,'stock.png')});
  }catch(error){console.log(page.url(),(await page.locator('body').innerText()).slice(-950));throw error;}
  finally{await tab.close();}
  const mt=await h.open(primary.actorId,1260,{},'/ui/digital-production?order='+id);
  try{
   mt.page.setDefaultTimeout(12000);
   await mt.page.getByRole('link',{name:'大货制单与客户交期',exact:true}).waitFor();
   const read=mt.page.waitForResponse(r=>r.url().endsWith('/orders/'+id+'/instruction'));
   await mt.page.getByRole('link',{name:'大货制单与客户交期',exact:true}).click();
   const sheet=(await (await read).json()).document;
   console.log('原料明确车缝，制单原分类',sheet.accessories);
   expect(sheet.accessories[0].group).toBe('车缝');
   const open=mt.page.getByRole('button',{name:'工厂十表',exact:true});
   const tab=mt.page.getByRole('navigation',{name:'工厂制单目录'}).getByRole('button',{name:'辅料',exact:true});
   await open.click();await tab.click();
   const group=mt.page.getByLabel('分类 1',{exact:true});
   expect(await group.inputValue()).toBe('车缝');
   await mt.page.screenshot({path:join(evidence,'classification.png')});
   const saved=mt.page.waitForResponse(r=>r.url().endsWith('/orders/'+id+'/instruction')&&r.request().method()==='PUT');
   await group.selectOption('包装');
   const result=await saved;
   expect(result.status(),await result.text()).toBe(200);
   await mt.page.reload();
   await open.click();await tab.click();
   expect(await group.inputValue()).toBe('包装');
  }catch(error){console.log(mt.page.url(),(await mt.page.locator('body').innerText()).slice(-950));throw error;}
  finally{await mt.close();}
  await new DigitalProductionTaskService(f.db).controlResource(f.root,resource,'cancel','TEST 转正式后取消原单',randomUUID());
  expect(await preparation.stockList(warehouse)).toMatchObject([{onHand:'160',free:'160',held:'0',issued:'0'}]);
  expect((await stockLots(f.db,{source:sourceId}))[0]!.events).toHaveLength(1);
 }finally{await h.writeEvidence();await h.dispose();}
},300000);

async function warehouseLayout(page:Page,columns:2|4){
 const actions=page.locator('.wh-actions:visible > *');
 const positions=await actions.evaluateAll(cards=>cards.map(card=>{
  const {x,y}=card.getBoundingClientRect();
  return [Math.round(x),Math.round(y)];
 }));
 expect(positions).toHaveLength(4);
 expect(new Set(positions.map(([x])=>x)).size).toBe(columns);
 expect(new Set(positions.map(([,y])=>y)).size).toBe(4/columns);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 console.log('仓库四项操作',page.viewportSize(),positions);
}

(url?it:it.skip)('仓库首页原桌面导航直达，不按采购或已留量标收齐，收料保持原批次',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-stock-gap-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,cutting:true,workbenchNumberedCreation:true,merchandiserWorkbench:true});
 const f=h.f;
 configureTimelineAdoption(f.db,'fixed_v2');
 try{
  const {id,warehouse,resource,batch,preparation,bulk,scene,sourceId,now}=await warehouseOriginalIssueFixture(f,{
   sharedStock:true,singlePo:true,accessoryQuantity:60,fabricPurchaseQuantity:500});
  await f.runtime.run(scene,f.root,()=>preparation.recordWarehouseReceiptBatch(warehouse,resource,{...batch,quantity:'60'},randomUUID()));
  const items=await preparation.warehouseReceiptWork(warehouse,resource);
  console.log('订单实收与制单',items.map(x=>[x.kind,x.received,x.productionRequired,x.balance.procurementRemaining,x.productionReceiptGap]));
  expect(items.every(x=>x.balance.procurementRemaining==='0')).toBe(true);
  expect(items.find(x=>x.materialId===batch.materialId)).toMatchObject({productionReceiptGap:'20'});
  const po=(await bulk.read(warehouse,id)).cutting.lines[0]!.poNumber!;
  const center=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&tab=receive');
  try{
   const page=center.page,order=page.getByRole('button',{name:/打开订单/});
   page.setDefaultTimeout(15000);
   const nav=page.getByRole('navigation',{name:'桌面端主导航',exact:true});
   await page.getByRole('heading',{name:'仓库中心',exact:true}).waitFor();
   await nav.waitFor();
   const link=nav.locator('a[href="/ui/digital-production?workspace=warehouse"]');
   expect(await link.count(),'普通仓管桌面仓库中心').toBe(1);
   await link.click();
   await page.getByRole('searchbox',{name:'搜索订单、PO 或物料'}).fill(po);
   await page.getByRole('button',{name:'搜索',exact:true}).click();
   await order.waitFor({timeout:15000});
   const label=await page.locator('article').filter({has:order}).innerText();
   console.log('原单仓管',label);
   expect(label).not.toMatch(/待收齐|已收齐/);
   await warehouseLayout(page,4);
   const recent=page.getByRole('region',{name:'最近记录',exact:true});
   expect(await recent.innerText()).toContain('TEST 滑扣入库 60 个');
   expect(await page.locator('.wh-side .wh-po').innerText()).toContain('黑 80 件');
   await page.screenshot({path:join(evidence,'desktop-center.png')});
   // Controlled cross-order stock. Reuse the batch identity but supply 20
   // through a different material origin. Own holds must not count twice.
   const [original]=await stockLots(f.db,{source:sourceId});
   const target={sourceId,materialId:batch.materialId,lineId:items.find(x=>x.materialId===batch.materialId)!.lineId};
   const lotId=await receiveLot(f.db,warehouse.actorId,{...target,materialId:randomUUID()},
    {...original!.product,at:now,proof:[],recordId:randomUUID(),version:1,fingerprint:'other'},'20');
   const [lot]=await stockLots(f.db,{lot:lotId});
   for(const [quantity,expected] of [['19','19'],['1','20']] as const){
    await move(f.db,f.root.actorId,lot!,target,'hold',quotationExact(quantity),{});
    await page.reload();
    await order.waitFor({timeout:15000});
    const updated=await page.locator('article').filter({has:order}).innerText();
    expect(updated).not.toMatch(/待收齐|已收齐/);
    expect(updated).toContain('已留');
    expect((await stockLots(f.db,{lot:lotId}))[0]!.held).toBe(quotationExact(expected));
   }
   await order.press('Enter');
   await page.getByRole('link',{name:'收料',exact:true}).click();
   const work=page.getByRole('region',{name:'仓库实际收料',exact:true});
   await work.getByRole('textbox',{name:/本次数量/}).waitFor();
   for(const width of [1363,390]){
    await page.setViewportSize({width,height:915});
    await page.screenshot({path:join(evidence,'receipt-'+width+'.png')});
    if(width===390){
     await work.locator('button[type=submit]').evaluate(button=>button.scrollIntoView({block:'center'}));
     await page.screenshot({path:join(evidence,'receipt-footer-390.png')});
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   }
   expect(await work.innerText()).not.toMatch(/待收齐|已收齐/);
   const choose=async(name:string)=>{
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),work.getByRole('button',{name,exact:true}).click()]);
    await picker.setFiles([]);
    return picker.element();
   };
   expect(await (await choose('拍照')).getAttribute('capture')).toBe('environment');
   expect(await (await choose('选图片或 PDF')).getAttribute('id')).toBe('warehouse-delivery-note');
   await selectReceiptImage(page,h);
   await work.getByRole('button',{name:'移除',exact:true}).click();
   expect(await work.getByText('TEST-warehouse-receipt.png · 已就绪',{exact:true}).count()).toBe(0);
  }finally{await center.close();}
 }finally{await h.writeEvidence();await h.dispose();}
},260000);

describe.runIf(Boolean(url))('原仓管历史凭证',()=>{
it('仓库首页共享预购转黑 PO 后仍可查原两批实收，不套入新范围',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-shared-history-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,cutting:true,workbenchNumberedCreation:true,merchandiserWorkbench:true});
 const f=h.f;
 configureTimelineAdoption(f.db,'fixed_v2');
 try{
  const {warehouse,preparation,accessory,order,style,sourceId,scene,design,designer,patternOrder}=await warehouseReceiptSetup(f,{
   sharedStock:true,singlePo:true,accessoryQuantity:60,accessoryPreorder:true,
   beforeFormalization:async({warehouse})=>{
    const tab=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&tab=receive');
    try{
     const page=tab.page;
     page.setDefaultTimeout(15000);
     await page.getByRole('region',{name:'待收料',exact:true}).getByRole('row').filter({hasText:'TEST 滑扣'}).getByRole('link',{name:'实际收料',exact:true}).click();
     const work=page.getByRole('region',{name:'仓库实际收料',exact:true});
     for(const n of [1,2]){
      await work.getByRole('textbox',{name:'本次数量（个）',exact:true}).fill(n===1?'29':'30');
      expect(await work.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
      await selectReceiptImage(page,h);
      const [saved]=await Promise.all([page.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),
       work.getByRole('button',{name:'保存实际收料',exact:true}).click()]);
      expect(saved.status(),await saved.text()).toBe(200);
      await work.getByText('实收记录（'+n+'）',{exact:true}).waitFor();
     }
     await work.getByRole('combobox',{name:/新增收料或订正批次/}).click();
     await page.getByRole('option',{name:/订正第 .*29 个/}).click();
     await work.getByRole('textbox',{name:'本次数量（个）',exact:true}).fill('30');
     await work.getByRole('textbox',{name:'订正原因'}).fill('TEST 实收订正，沿用原收货单');
     const [corrected]=await Promise.all([page.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),
      work.getByRole('button',{name:'保存本次订正',exact:true}).click()]);
     expect(corrected.status(),await corrected.text()).toBe(200);
     expect(corrected.request().postDataJSON().evidenceIds??[]).toEqual([]);
     await work.getByText('实收记录（2）',{exact:true}).waitFor();
     await page.screenshot({path:join(evidence,'original.png')});
    }finally{await tab.close();}
   }});
  const resource={kind:'order' as const,id:order.productionOrderId};
  await f.runtime.run(scene,f.root,async()=>{
   const previous=await design.read(designer,sourceId);
   const updated=await design.save(designer,sourceId,{expectedVersion:previous.version,document:{...previous.document!,
    materials:previous.document!.materials.map(row=>row.materialId===accessory.materialId?{...row,garmentColor:'黑'}:row)}},randomUUID());
   await design.publish(designer,sourceId,updated.version,randomUUID(),patternOrder);
  });
  const rows=await preparation.warehouseReceiptWork(warehouse,resource);
  const state=await preparation.read(warehouse,resource);
  const ledger=state.history.filter(r=>r.warehouseReceipt?.materialId===accessory.materialId);
  const corrected=ledger.find(r=>r.warehouseReceipt?.replaces);
  const ref=corrected!.warehouseReceipt!.replaces!;
  const original=ledger.find(r=>r.recordId===ref.recordId&&r.version===ref.version)!;
  expect(original.evidenceIds).toHaveLength(1);
  expect(corrected!.evidenceIds).toEqual([]);
  const history=priorWarehouseReceipts(ledger,rows,state.lines);
  expect(history).toHaveLength(2);
  expect(history.find(r=>r.ref.recordId===corrected!.recordId&&r.ref.version===corrected!.version))
   .toMatchObject({quantity:{quantity:'30'},evidenceIds:original.evidenceIds});
  const before=await stockLots(f.db,{source:sourceId});
  console.log('转正式',style,rows.map(x=>[x.lineId,x.name,x.received]),before.map(x=>x.id));
  expect(rows).toHaveLength(0);
  expect(before.map(row=>[row.owner.lineId,row.received])).toEqual([[null,quotationExact('30')],[null,quotationExact('30')]]);
  await expect(preparation.warehouseOrderReceipts(designer,resource)).rejects.toMatchObject({code:'FORBIDDEN'});
  const result=await preparation.warehouseOrders(warehouse,{page:1,status:'open',search:accessory.name});
  expect(result.items).toMatchObject([{number:style,receipts:0,hasReceiptHistory:true}]);
  const tab=await h.open(warehouse.actorId,390,{},'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(style));
  try{
   const page=tab.page;
   page.setDefaultTimeout(15000);
   await page.locator('article .wh-order strong').filter({hasText:style}).click();
   await page.getByRole('link',{name:'收料',exact:true}).waitFor();
   await warehouseLayout(page,2);
   const opening=await page.locator('article').first().innerText();
   console.log('收料入口',opening);
   expect(opening).not.toMatch(/待收齐|已收齐|面辅料、裁片/);
   await page.screenshot({path:join(evidence,'mobile.png')});
   await page.getByRole('link',{name:'收料',exact:true}).click();
   const panel=page.getByRole('region',{name:'仓库实际收料',exact:true});
   await panel.getByText('原实收记录（2）',{exact:true}).waitFor();
   expect(await panel.getByRole('button',{name:'保存实际收料'}).count()).toBe(0);
   expect(await panel.getByText(/TEST 滑扣.*共享物料.*30 个/).count()).toBe(2);
   const receipts=panel.getByRole('link',{name:'收货单 1'});
   expect(await receipts.count()).toBe(2);
   for(const receipt of await receipts.all()){
    const response=await page.request.get(new URL((await receipt.getAttribute('href'))!,page.url()).href,{maxRedirects:0});
    expect(response.status()).toBe(302);
   }
   console.log('原批次读回',await panel.innerText());
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:join(evidence,'history.png')});
  }finally{await tab.close();}
  expect(await stockLots(f.db,{source:sourceId})).toEqual(before);
 }finally{await h.writeEvidence();await h.dispose();}
},260000);
});

import {completeBulkRangeFixture} from '../helpers/production-readiness-fixture.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {ProductionReportingService} from '../../apps/api/src/sourcing/production-reporting-service.js';

(url?it:it.skip)('10-C 同一 PO 分厂按实做份额发同一库存批次，旧页面和最后两页不能超发',()=>splitStock(false),200000);
(url?it:it.skip)('分厂补寄 37 退 7，按原 PO、工厂及批次核对净寄、生产统计与原版导出',()=>splitStock(true),300000);
describe.skipIf(!url)('原发料与同厂改价',()=>{
 it('同厂改价前后仓库各寄一笔，保留两次批准且同一执行范围不重复计需求',async()=>{
  await splitStock(true,async({bulk,scene,id},h)=>{
   const {f}=h;
   const db=await f.db.connect();
   try{
    await f.runtime.run(scene,f.root,async()=>{
     const gates=await bulk.gates(db,id);
     const [allocation]=await factoryProductionScopes(db,id);
     expect(gates.approval!.sourcing_decision_id).not.toBe(allocation!.sourcing_decision_id);
     const data=await productionMaterialFacts(db,id,gates);
     const items=data.forPo(allocation!.line_id!,100,[{factoryId:f.supplierId,factoryName:'TEST 原厂',quantity:100,current:true,
      version:allocation!.sourcing_decision_id,scopeId:'original',sourceRefs:[]}]).filter(item=>item.kind.startsWith('辅料'));
     expect(items.map(row=>[row.required,row.events.map(x=>x.effectiveQuantity)])).toEqual([[400,[120,40]]]);
     expect(new Set(items[0]!.events.flatMap(e=>e.sourceRefs.filter(x=>x.startsWith('approval:')))).size).toBe(2);
    });
   }finally{db.release();}
  });
 },300000);
});
async function splitStock(withReturns:boolean,checkRevision?:(prepared:Awaited<ReturnType<typeof warehouseOriginalIssueFixture>>,
 h:Awaited<ReturnType<typeof supplychainSettingsBrowser>>)=>Promise<void>){
 const evidence=process.env.M01_SETTINGS_NATIVE_EVIDENCE??await mkdtemp(join(tmpdir(),'dx-stock-split-'));
 const h=await supplychainSettingsBrowser(url!,evidence,{productionStatistics:withReturns,fullApp:true,orderTimeFlow:true,cutting:true,workbenchNumberedCreation:true,originalCraftRework:true,merchandiserWorkbench:true});
 const f=h.f;
 configureTimelineAdoption(f.db,'fixed_v2');
 try{
  const prepared=await warehouseOriginalIssueFixture(f,{sharedStock:true,singlePo:true,splitFactory:true,accessoryQuantity:400,roleOnly:true});
  const {ready,id,warehouse,resource,batch,preparation,scope,bulk,now}=prepared;
  await f.runtime.run(prepared.scene,f.root,async()=>{
   await preparation.recordWarehouseReceiptBatch(warehouse,resource,{...batch,quantity:'400'},randomUUID());
   for(const kind of ['纸样完成','唛架完成'] as const)await completeBulkRangeFixture(f.db,f.people['pattern-room-worker']!,id,ready.preparationId,kind);
  });
  const sheet=await bulk.read(warehouse,id);
  expect(sheet.dispatch.warehouseWorkerId).toBeNull();
  expect(sheet.tasks.find(t=>t.taskKind==='warehouse_preshrink')).toMatchObject({assigneeId:null,canExecute:true,state:'ready'});
  const center=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(sheet.cutting.lines[0]!.poNumber!));
  try{
   const page=center.page;
   page.setDefaultTimeout(15000);
   await page.getByRole('button',{name:/打开订单/}).press('Enter');
   await page.getByRole('link',{name:'预缩',exact:true}).click();
   await page.getByRole('button',{name:'预缩完成',exact:true}).waitFor();
   const [saved]=await Promise.all([page.waitForResponse(x=>x.url().endsWith('/complete')&&x.request().method()==='POST'),
    page.getByRole('button',{name:'预缩完成',exact:true}).click()]);
   expect(saved.status(),await saved.text()).toBe(200);
  }finally{await center.close();}
  const po=sheet.cutting.lines[0]!.poNumber!;
  const open=async()=>{
   const tab=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&search='+encodeURIComponent(po));
   const page=tab.page;
   page.setDefaultTimeout(15000);
   await page.getByRole('button',{name:/打开订单/}).press('Enter');
   await page.getByRole('link',{name:'寄料',exact:true}).click();
   await page.getByRole('heading',{name:'寄料',exact:true}).waitFor();
   return tab;
  };
  if(withReturns){
   const cloth=await open();
   try{
    const page=cloth.page;
    await page.getByRole('textbox',{name:/本次寄出（米）/}).fill('3');
    expect(await page.getByLabel('实际时间（北京时间）',{exact:true}).count()).toBe(0);
    const postedAt=new Date(Date.parse(now)+30*60000).toISOString();
    await f.advance(prepared.scene,postedAt);
    const [issued]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/materials-dispatch')),
     page.getByRole('button',{name:'保存本次寄料',exact:true}).click()]);
    expect(issued.status(),await issued.text()).toBe(200);
    expect(issued.request().postDataJSON()).not.toHaveProperty('occurredAt');
    await f.advance(prepared.scene,new Date(Date.parse(postedAt)+60000).toISOString());
    const replay=await page.request.fetch(issued.request());expect(replay.status(),await replay.text()).toBe(200);
    const issuedRows=await f.db.query(`SELECT occurred_at,time_quality,payload->>'occurredAt' AS actual
     FROM digital_production_task_events WHERE resource_kind='order' AND resource_id=$1 AND event_kind='bulk_materials_dispatched'`,[id]);
    expect(issuedRows.rows).toEqual([{occurred_at:new Date(postedAt),time_quality:'现场登记',actual:postedAt}]);
   }finally{await cloth.close();}
  }
  await f.runtime.run(prepared.scene,f.root,async()=>{
   expect((await bulk.read(warehouse,id)).tasks.find(t=>t.taskKind==='warehouse_preshrink')).toMatchObject({state:'completed'});
   const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0];
   const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
   await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:100,attachmentIds:[await f.image(cutter)]},randomUUID());
   const flow=new FactoryFlowService(f.db),state=await flow.read(warehouse,id);
   const sent=await flow.dispatch(warehouse,id,{expectedRevision:state.revision,supplierId:f.supplierId,note:'TEST 仓库实际发厂'},randomUUID());
   await new ProductionReportingService(f.db).report(f.root,sent.currentProduction!.productionId,{position:1,quantity:40,businessDate:beijingCalendarDate(new Date(now))},randomUUID());
   if(withReturns)await receiveFinishedBatch(f,prepared,cut.cutting_order_id,sent.currentProduction!.productionId);
  });
  const send=async(tab:Awaited<ReturnType<typeof open>>,count:number,plant?:RegExp)=>{
   const page=tab.page;
   if(plant){
    await page.getByLabel(/发料范围/).first().click();
    await page.getByRole('option',{name:plant}).click();
   }
   await page.getByRole('textbox',{name:/本次寄出（粒）/}).fill(String(count));
   expect(await page.getByLabel('实际时间（北京时间）',{exact:true}).count()).toBe(0);
   const posted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/materials-dispatch'));void posted.catch(()=>{});
   await page.getByRole('button',{name:'保存辅料寄出',exact:true}).click();
   return posted;
  };
  const initial=await open();
  const res=await send(initial,120);expect(res.ok(),await res.text()).toBe(true);
  await initial.close();
  if(checkRevision){
   await f.runtime.run(prepared.scene,f.root,async()=>{
    const contract=(await f.contracts.getCurrent(f.root,ready.caseId)).item!;
    const prior=(await bulk.gates(f.db,id)).approval.sourcing_decision_id;
    await f.sourcing.requestPriceReapplication(f.people['production-management']!,ready.caseId,
     {unitPrice:'8.90',changeReason:'TEST 寄后同厂改价',expectedDecisionId:prior,expectedContractDocumentId:contract.sourcingContractDocumentId},randomUUID());
    const request=(await f.sourcing.getCurrentPriceReapplication({...f.root,authorizationCapability:'sourcing:view'},ready.caseId)).item!;
    if(request.status==='pending')await f.sourcing.decidePriceReapplication(f.people.owner!,ready.caseId,request.priceRequestId,
     {decision:'approved',verificationReason:'TEST 原厂续寄'},randomUUID());
   });
   const revised=await open();
   try{
    const after=await send(revised,40);expect(after.ok(),await after.text()).toBe(true);
   }finally{await revised.close();}
   await checkRevision(prepared,h);
   return;
  }
  const stale=await open();
  await stale.page.getByRole("textbox",{name:/本次寄出（粒）/}).waitFor();
  const incoming=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-B-'+randomUUID().slice(0,8).toUpperCase(),supplierType:'factory',supplierName:'TEST 接厂',address:'TEST',contractEntityName:'TEST 新厂',partyBRepresentative:'TEST',payeeName:'TEST',bankAccount:'TEST01',bankName:'TEST',changeReason:'TEST 本单分厂'}));
  await f.runtime.run(prepared.scene,f.root,async()=>{
   const owner={...f.people.owner!,authorizationCapability:'sourcing:owner:approve'};
   await f.sourcing.requestFactoryChange(owner,ready.caseId,{supplierId:incoming.supplierId,unitPrice:'9',changeReason:'TEST 余60件转厂'},randomUUID());
  });
  const options=async()=>(await bulk.read(warehouse,id)).materials!.items.find(i=>i.id===scope.id)!.issueOptions!;
  const balances=async()=>(await options()).map(o=>[o.required,o.reference?.sent,o.remaining]).sort();
  expect(await balances()).toEqual([['160','120','40'],['240','0','240']]);
  expect((await send(stale,60)).ok()).toBe(false);
  await stale.close();
  const tab=await open();
  await tab.page.getByText(/应寄 160 · 已寄 120 · 可寄 40/).waitFor();
  await tab.page.getByText(/应寄 240 · 已寄 0 · 可寄 240/).waitFor();
  await tab.page.screenshot({path:join(evidence,'10-C-factory-shares.png')});
  const prices=async()=>(await f.db.query(`SELECT a.supplier_id,l.position,l.unit_price,l.total_amount
   FROM sourcing_approval_snapshots a JOIN sourcing_approval_snapshot_lines l USING(sourcing_approval_snapshot_id)
   WHERE a.sourcing_case_id=$1 ORDER BY a.decision_version,l.position`,[ready.caseId])).rows;
  const approved=withReturns?await prices():[];
  if(withReturns)await verifySplitIssues(h,prepared,incoming.supplierId,true);
  const first=await send(tab,80,/接厂/);expect(first.ok(),await first.text()).toBe(true);
  await tab.close();
  expect(await balances()).toEqual([['160','120','40'],['240','80','160']]);
  const old=await open();
  const second=await send(old,withReturns?37:40,/TEST anchor factory/);expect(second.ok(),await second.text()).toBe(true);
  await old.close();
  if(withReturns){
   expect(await balances()).toEqual([['160','157','3'],['240','80','160']]);
   const returns=await open();
   try{
    const row=returns.page.locator('.shipping-returns').filter({hasText:'可退 120 粒'});
    await row.getByLabel('本次实收可用').fill('7');
    const [saved]=await Promise.all([returns.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/stock-return')),
     row.getByRole('button',{name:'登记退回'}).click()]);
    expect(saved.status(),await saved.text()).toBe(200);
    await returns.page.getByText(/应寄 160 · 已寄 150 · 可寄 10/).waitFor();
    await returns.page.screenshot({path:join(evidence,'split-return.png'),fullPage:true});
   }finally{await returns.close();}
   expect(await balances()).toEqual([['160','150','10'],['240','80','160']]);
   expect((await preparation.stockList(warehouse))[0]).toMatchObject({onHand:'170',issued:'230',held:'163',returned:'7'});
   await verifySplitIssues(h,prepared,incoming.supplierId);
   expect(approved.map(p=>p.supplier_id)).toEqual([f.supplierId,incoming.supplierId]);
   expect(await prices()).toEqual(approved);
   return;
  }
  expect(await balances()).toEqual([['160','160','0'],['240','80','160']]);
  // Each session needs a distinct single-use login code. Race the shipments below.
  const tabs=[await open(),await open()];
  const result=await Promise.all(tabs.map(t=>send(t,160,/接厂/)));
  expect(result.filter(r=>r.ok())).toHaveLength(1);
  await Promise.all(tabs.map(t=>t.close()));
  expect(await balances()).toEqual([['160','160','0'],['240','240','0']]);
  expect((await preparation.stockList(warehouse))[0]).toMatchObject({onHand:'0',issued:'400',held:'0'});
 }finally{await h.writeEvidence();await h.dispose();}
}

(url?it:it.skip)('仓库中心原单四项办理、只移除失败的补收凭证、保留切单前输入与原始实收',async()=>{
 const evidence=await mkdtemp(join(tmpdir(),'dx-wh-surface-'));
 console.log('仓库工作区',evidence);
 const h=await supplychainSettingsBrowser(url!,evidence,{fullApp:true,orderTimeFlow:true,cutting:true,workbenchNumberedCreation:true,merchandiserWorkbench:true});
 const f=h.f;
 configureTimelineAdoption(f.db,'fixed_v2');
 try{
  const {id,warehouse,resource,batch,preparation,bulk,scene}=await warehouseOriginalIssueFixture(f,{sharedStock:true,singlePo:true});
  const po=(await bulk.read(warehouse,id)).cutting.lines[0]!.poNumber!;
  const other=await f.runtime.run(scene,f.root,async()=>{
   const ready=await f.bulkReady('无',undefined,1,f.sourcing,{quantity:10,stopBeforeCompletion:true,fabricType:'梭织',
    orderPlan:{requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:true}}});
   for(const kind of ['纸样完成','唛架完成'] as const)await completeBulkRangeFixture(f.db,f.people['pattern-room-worker']!,ready.id,ready.preparationId,kind);
   return ready;
  });
  const otherPo=(await bulk.read(warehouse,other.id)).cutting.lines[0]!.poNumber!;
  const tab=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse');
  const page=tab.page;
  page.setDefaultTimeout(25000);
  try{
   const search=page.getByRole('searchbox',{name:'搜索订单、PO 或物料'});
   const list=page.getByRole('region',{name:'仓库订单',exact:true});
   const work=page.getByRole('region',{name:'仓库实际收料',exact:true});
   await search.fill(po);
   await page.getByRole('button',{name:'搜索',exact:true}).click();
   await list.getByRole('button',{name:/打开订单/}).waitFor();
   await page.getByRole('link',{name:'收料',exact:true}).click();
   await work.getByRole('combobox',{name:'原投料范围'}).click();
   await page.getByRole('option',{name:/TEST 滑扣/}).click();
   const amount=work.getByRole('textbox',{name:/本次数量/}),at=work.getByLabel('实际收料时间（北京时间）');
   const memo=work.getByRole('textbox',{name:/收料说明/});
   const commit=work.getByRole('button',{name:/^(保存实际收料|保存本次订正)$/});
   const fail=async()=>{
    await work.locator('#warehouse-delivery-note').setInputFiles({name:'TEST-empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
    await work.getByText(/文件为空/).waitFor();
    expect(await commit.isDisabled()).toBe(true);
   };
   const remove=work.getByRole('button',{name:'移除未上传文件',exact:true});
   await amount.fill('95');
   expect(await at.count()).toBe(0);
   expect(await commit.isDisabled()).toBe(true);
   await fail();
   await remove.click();
   expect(await amount.inputValue()).toBe('95');
   expect(await commit.isDisabled()).toBe(true);
   await selectReceiptImage(page,h);
   const [initial]=await Promise.all([page.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),commit.click()]);
   expect(initial.status(),await initial.text()).toBe(200);
   const proof=initial.request().postDataJSON().evidenceIds;
   expect(proof).toHaveLength(1);
   await work.getByText(/已实收：95 个/).waitFor();
   await amount.fill('5');
   expect(await at.count()).toBe(0);
   await work.getByText('补充说明（选填）',{exact:true}).click();
   await memo.fill('TEST 原批补送');
   await fail();
   await page.screenshot({path:join(evidence,'failed.png'),fullPage:true});
   console.log('补收附件失败',await list.isVisible(),await remove.count(),await commit.isDisabled());
   expect(await list.isVisible()).toBe(true);
   const aligned=async()=>{
    const selected=list.locator('article[data-selected=true]');
    await selected.waitFor();
    const left=await selected.boundingBox(),right=await page.locator('.wh-work').boundingBox();
    expect(left!.x+left!.width).toBeLessThan(right!.x);
    expect(await list.innerText()).not.toMatch(/待收齐|已收齐|采购金额|单价|¥/);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   };
   await aligned();
   const filter=async(query:string)=>{
    await search.fill(query);
    await page.getByRole('button',{name:'搜索',exact:true}).click();
   };
   const heading=page.locator('.wh-working .wh-head');
   const originalWidth=(await heading.boundingBox())!.width;
   await filter('TEST-no-such-order');
   await list.getByText('没有符合条件的订单。').waitFor();
   expect(await amount.inputValue()).toBe('5');
   await filter(otherPo);
   // Click the visible card like the warehouse operator. The button inside
   // ClickableCard is a screen-reader target under the text.
   const otherOrder=list.locator('article .wh-order strong').filter({hasText:otherPo});
   await otherOrder.waitFor();
   expect((await heading.boundingBox())!.width).toBe(originalWidth);
   expect(await list.locator('article[data-selected=true]').count()).toBe(0);
   await otherOrder.click();
   await page.getByRole('button',{name:'取消',exact:true}).click();
   expect(new URL(page.url()).searchParams.get('materialOrder')).toBe(id);
   await filter(po);
   await aligned();
   expect(await remove.count()).toBe(1);
   await remove.click();
   expect(await commit.isEnabled()).toBe(true);
   expect(await amount.inputValue()).toBe('5');
   expect(await at.count()).toBe(0);
   expect(await memo.inputValue()).toBe('TEST 原批补送');
   const [saved]=await Promise.all([page.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),commit.click()]);
   expect(saved.status(),await saved.text()).toBe(200);
   expect(saved.request().postDataJSON()).toMatchObject({quantity:'5',evidenceIds:[],note:'TEST 原批补送'});
   await work.getByText(/已实收：100 个/).waitFor();
   const rows=(await preparation.warehouseOrderReceipts(warehouse,resource)).items;
   const batches=rows.find(x=>x.materialId===batch.materialId)!.activeBatches;
   expect(batches).toHaveLength(2);
   expect(batches.find(x=>x.quantity.quantity==='95')?.evidenceIds).toEqual(proof);
   expect(batches.find(x=>x.quantity.quantity==='5')?.evidenceIds).toEqual([]);
   expect((await preparation.stockList(warehouse)).reduce((sum,x)=>sum+Number(x.onHand),0)).toBe(100);
   await work.getByRole('combobox',{name:/新增收料或订正批次/}).click();
   await page.getByRole('option',{name:/订正第 .*95 个/}).click();
   const reason=work.getByRole('textbox',{name:'订正原因'});
   await amount.fill('94');
   const originalTime=(await preparation.warehouseOrderReceipts(warehouse,resource)).items.find(x=>x.materialId===batch.materialId)!.activeBatches.find(x=>x.quantity.quantity==='95')!.occurredAt;
   await reason.fill('TEST 订正首批，凭证不变');
   await selectReceiptImage(page,h);
   await fail();
   await remove.click();
   expect(await amount.inputValue()).toBe('94');
   expect(await at.count()).toBe(0);
   expect(await reason.inputValue()).toBe('TEST 订正首批，凭证不变');
   await work.getByText('TEST-warehouse-receipt.png · 已就绪',{exact:true}).waitFor();
   await work.getByRole('button',{name:'移除',exact:true}).click();
   const [corrected]=await Promise.all([page.waitForResponse(x=>x.url().endsWith('/warehouse-receipts')&&x.request().method()==='POST'),
    work.getByRole('button',{name:'保存本次订正',exact:true}).click()]);
   expect(corrected.status(),await corrected.text()).toBe(200);
   expect(corrected.request().postDataJSON().evidenceIds).toEqual([]);
   await work.getByText(/已实收：99 个/).waitFor();
   const original=await preparation.warehouseOrderReceipts(warehouse,resource);
   expect(original.items.find(x=>x.materialId===batch.materialId)!.received?.quantity).toBe('99');
   const correctedBatches=original.items.find(x=>x.materialId===batch.materialId)!.activeBatches;
   expect(correctedBatches.find(x=>x.quantity.quantity==='94')).toMatchObject({evidenceIds:proof,occurredAt:originalTime});
   expect(correctedBatches.find(x=>x.quantity.quantity==='5')?.evidenceIds).toEqual([]);
   expect((await preparation.stockList(warehouse)).reduce((sum,x)=>sum+Number(x.onHand),0)).toBe(99);
   await page.setViewportSize({width:390,height:844});
   expect(await list.isVisible()).toBe(false);
   expect(await work.isVisible()).toBe(true);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:join(evidence,'receipt-mobile.png')});
   await work.getByRole('button',{name:'返回来源',exact:true}).click();
   await page.locator('.wh-inline').getByRole('link',{name:'验布',exact:true}).waitFor();
   expect(await search.inputValue()).toBe(po);
   await page.screenshot({path:join(evidence,'orders-mobile.png')});
   await page.setViewportSize({width:1363,height:915});
   await page.getByRole('link',{name:'验布',exact:true}).click();
   await page.getByRole('heading',{name:'验布报告',exact:true}).waitFor();
   await aligned();
   await page.getByRole('button',{name:'更正验布报告'}).click();
   const inspection=page.getByLabel('检验情况');
   await inspection.fill('TEST 保留原检验');
   await page.screenshot({path:join(evidence,'fabric.png'),fullPage:true});
   await page.getByRole('button',{name:'库存',exact:true}).click();
   await page.getByRole('button',{name:'取消',exact:true}).click();
   expect(await inspection.inputValue()).toBe('TEST 保留原检验');
   await page.getByRole('button',{name:'返回仓库',exact:true}).click();
   await page.getByRole('button',{name:'确认',exact:true}).click();
   await page.getByRole('link',{name:'寄料',exact:true}).click();
   await page.getByRole('heading',{name:'寄料',exact:true}).waitFor();
   await page.getByRole('region',{name:'本单相关工厂'}).waitFor();
   await aligned();
   const ship=page.getByRole('textbox',{name:/本次寄出（个）/}).first();
   await ship.fill('3');
   await page.screenshot({path:join(evidence,'ship-selected.png'),fullPage:true});
   await page.setViewportSize({width:390,height:520});
   expect(await list.isVisible()).toBe(false);
   await ship.focus();
   expect(await ship.inputValue()).toBe('3');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:join(evidence,'ship-mobile.png')});
   await page.setViewportSize({width:1363,height:915});
   await aligned();
   await filter(otherPo);
   await otherOrder.click();
   await page.getByRole('button',{name:'取消',exact:true}).click();
   expect(await ship.inputValue()).toBe('3');
   await page.screenshot({path:join(evidence,'shipping.png')});
   await otherOrder.click();
   await page.getByRole('button',{name:'确认',exact:true}).click();
   await page.getByRole('link',{name:'预缩',exact:true}).click();
   await page.getByRole('heading',{name:'仓库预缩办理',exact:true}).waitFor();
   await aligned();
   expect(await search.inputValue()).toBe(otherPo);
   expect(await page.getByRole('textbox',{name:/本次寄出（个）/}).count()).toBe(0);
   await page.screenshot({path:join(evidence,'shrink.png')});
   await page.goBack();
   await page.getByRole('link',{name:'预缩',exact:true}).waitFor();
   expect(new URL(page.url()).searchParams.get('focus')).toBe(other.id);
   expect(await search.inputValue()).toBe(otherPo);
   await page.getByRole('button',{name:'库存',exact:true}).click();
   const stock=page.getByRole('region',{name:'物料库存',exact:true});
   await stock.getByRole('searchbox').fill('滑扣');
   await stock.getByText('在库 94 个',{exact:true}).waitFor();
   expect(await stock.innerText()).not.toMatch(/单价|¥|采购金额/);
   await page.getByRole('button',{name:'进行中',exact:true}).click();
   await page.getByRole('link',{name:'预缩',exact:true}).waitFor();
   expect(await search.inputValue()).toBe(otherPo);
   expect(new URL(page.url()).searchParams.get('focus')).toBe(other.id);
   console.log('仓库原单实收',id,'95+5→94+5，核库存及原凭证；另一单',other.id,'预缩');
  }catch(e){await page.screenshot({path:join(evidence,'failure.png')}).catch(()=>{});console.log(page.url(),(await page.locator('body').innerText()).slice(-800));throw e;}
  finally{await tab.close();}
 }finally{await h.writeEvidence();await h.dispose();}
},360000);
