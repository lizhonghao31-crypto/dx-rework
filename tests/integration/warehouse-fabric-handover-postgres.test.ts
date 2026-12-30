import {readSeriesPlanFacts} from '../../apps/api/src/production-platform/series-plan-facts.js';
import {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {expect,it} from 'vitest';
import {testExecutionConfig} from '../../scripts/test-execution-config.mjs';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {DigitalOrderCreateSchema,InitialCustomerOrderDraftSchema} from '@dx-rework/contracts/digital-production';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {PatternRoomOrderService} from '../../apps/api/src/pattern-room/order-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {beforeAdvancePurchases,upgradeAdvancePurchases} from '../helpers/business-anchor-fixture.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {numberedDevelopmentSheetFixture} from '../helpers/numbered-development-document-fixture.js';
import {warehouseFabricLines} from '../../apps/web/src/warehouse-fabric-lines.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
async function receiptScenario(sharedLining:boolean){
 // Original formal order before mandatory costing. Exercise current readers after upgrade.
 const dir=await mkdtemp(join(tmpdir(),'dx-warehouse-continuity-'));
 const h=await supplychainSettingsBrowser(url!,dir,{fullApp:true,orderTimeFlow:true,orderTimeModel:true,merchandiserWorkbench:true,
  workbenchNumberedCreation:true,accessCatalog:true,throughVersion:beforeAdvancePurchases});
 const f=h.f;
 try{
  const {db,root}=f,warehouse=f.people.warehouse!,primary=f.people.merchandiser!;
  const capabilities=(await db.query<{capability:string}>("SELECT capability FROM role_capabilities WHERE role_code='sample_designer'")).rows.map(row=>row.capability);
  const designer={...f.people['sample-designer']!,authorizationCapabilities:capabilities};
  const identity=new DigitalProductionIdentityService(db,true),service=new ProductionReadinessService(db),bulk=new BulkPreparationService(db);
  const forms=new DigitalDevelopmentService(db,true,new PatternRoomOrderService(db,new TodoProjectionService(new TodoService(db)),{ordersEnabled:true}));
  await prepareRewashSettings(f);
  const settings=await identity.orderNumberSettings(root);
  await identity.saveOrderNumberSettings(root,{...settings.values,expectedVersion:settings.version,designers:[{userId:designer.actorId,code:'LH'}]},randomUUID());
  const at=new Date(Date.now()-2000).toISOString();
   const vendor=(name:string)=>f.access.createSupplier(root,CreateSupplierSchema.parse({supplierCode:'TEST-'+name,supplierName:name,supplierType:'fabric',changeReason:'TEST 原始供应商'}));
   const supplier=await vendor('TEST-A');
   const {sourceId}=await identity.reserveNumberedDraft(designer,{developmentType:'头版',temporaryStyleNo:null,
    numbering:{kind:'development',customerCode:null,productGroup:'男装',salesYear:2027,salesSeries:'P03'}},randomUUID());
   const price=(await db.query("SELECT price_id,version FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0];
   const main={materialId:randomUUID(),name:'TEST原主布',category:'主布' as const,label:'主布',fabricType:'梭织' as const,supplier:'TEST-A',supplierReference:supplier,
    unitPrice:'12.5',quantityUnit:'米',pricingUnit:'米',specification:'40支',quantity:'84',width:'150',weight:'200',composition:'棉',color:'黑',consumption:'',requiredThisRound:true,available:false,expectedDate:null};
   const lining={...main,materialId:randomUUID(),name:'TEST黑配布',category:'配布' as const,label:'配布',garmentColor:'黑',quantity:'8',unitPrice:'5'};
   const document=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),quantity:1,sampleSize:'M',sizes:['M'],sizeQuantities:[1],
    measurements:[{name:'胸围',values:['50']}],workbenchSheet:numberedDevelopmentSheetFixture('TEST 原单',true),patternCategoryId:price.price_id,
    materials:[main,lining],files:[{kind:'款图',attachmentId:await f.image(designer)}],
    customerOrderDraft:{withOrder:false,stage:'formal',order:InitialCustomerOrderDraftSchema.parse({customerCode:'',productGroup:'男装',salesYear:2027,salesSeries:'P03',
     requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}]})}});
   const draft=await forms.save(designer,sourceId,{expectedVersion:0,document},randomUUID());
   const published=await forms.publish(designer,sourceId,draft.version,randomUUID(),{categoryId:price.price_id,priceVersion:price.version});
   const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P03',
    designStyleNo:published.designStyleNo,orderDate:new Date().toISOString().slice(0,10),primaryMerchandiserId:primary.actorId,requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:false},
    lines:['黑','蓝'].map((color,i)=>({formalPoNo:'TEST-037-'+i,color,customerDeliveryDate:'2027-05-31',sizes:[{size:'M',quantity:i?60:40}]}))}),randomUUID(),sourceId);
   const resource={kind:'order' as const,id:order.productionOrderId};
   const common={state:'ready' as const,scopeRef:'whole',expectedVersion:0,note:'TEST 原单',evidenceIds:[]};
   const state=await service.record(designer,resource,{...common,kind:'design_handover',quantities:[],sourceDocumentVersion:published.version,recipientId:primary.actorId},randomUUID());
   const handover=state.facts.find(row=>row.kind==='design_handover')!;
   expect(handover.investmentScopeBasis?.preorder).toBeFalsy();
   const black=state.lines[0]!.lineId;
   // There was no personal assignment before this purchase. The warehouse role must find both rows.
   await service.record(primary,resource,{...common,kind:'material_investment',sourceDocumentVersion:null,recipientId:null,
    investmentAddition:{recordId:handover.recordId,version:handover.version},quantities:[main,lining].map((m,i)=>({
     name:m.name,materialId:m.materialId,lineId:i&&!sharedLining?black:null,quantity:Number(m.quantity),unit:'米'}))},randomUUID());
   await upgradeAdvancePurchases(db);
   for(const step of ['0254_accessory_stock','0255_cost_handoff','0256_cost_owner_review','0257_accessory_receipt_stock','0258_retire_budget','0259_sourcing_po_terms','0260_factory_tax_contract','0261_assigned_qc_execution','0262_factory_receipt_scope']){
    const change=await readFile(new URL('../../apps/api/migrations/'+step+'.sql',import.meta.url),'utf8');
    await db.query(change);
    await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[step,createHash('sha256').update(change).digest('hex')]);
   }
   const work=()=>service.warehouseReceiptWork(warehouse,resource);
   const scopeQuantities=(values:Awaited<ReturnType<typeof work>>)=>values.map(r=>r.received?.quantity).sort();
   const original=await work();
   expect(original).toHaveLength(2);
   expect(original.find(row=>row.materialId===main.materialId)).toMatchObject({lineId:null,purchase:{invested:{quantity:'84'}}});
   expect(original.find(row=>row.materialId===lining.materialId)).toMatchObject({lineId:sharedLining?null:black,purchase:{invested:{quantity:'8'}}});
   let prior:string|null=null,firstReceipt:string|undefined;
   for(const id of [lining.materialId,main.materialId]){
    const item=original.find(r=>r.materialId===id)!;
    const saved=await service.recordWarehouseReceiptBatch(warehouse,resource,{kind:'fabric_receipt',scopeRef:'whole',materialId:item.materialId,lineId:item.lineId,
     unit:'米',supplierId:item.basis.supplierId,investment:item.purchase.original,materialFingerprint:item.basis.adoptedRef,expectedReceiptVersion:0,
     quantity:item.purchase.invested!.quantity,note:'TEST 真实收料',evidenceIds:[await f.image(warehouse)]},randomUUID());
    const lot=saved.history.find(row=>row.warehouseReceipt?.materialId===item.materialId)!;
    if(id===lining.materialId){
     firstReceipt=lot.occurredAt!;
     expect(Date.parse(firstReceipt)).toBeGreaterThan(Date.parse(at));
     expect(saved.draftWindow.startedAt).toBe(firstReceipt);
     const guide=await h.open(primary.actorId,1290,{},'/ui/my-tasks');
     try{
      await guide.page.getByText('大货制单',{exact:true}).first().waitFor({timeout:8000});
      const response=await guide.page.evaluate(async()=>JSON.stringify(await (await fetch('/api/todos/mine?q=&page=1')).json()));
      expect(response).toContain('完成制单草稿');
      expect(response).not.toContain('主料已到仓');
     }finally{await guide.close();}
     const plan=(await readSeriesPlanFacts(db,resource.id,sourceId,'PD')).facts;
     for(const scopeRef of ['whole','po:'+black])expect(plan).toContainEqual(expect.objectContaining({
      key:'fabric_receipt',scopeRef,completed:true,occurredAt:firstReceipt,
     }));
     expect(plan.some(row=>row.key==='fabric_receipt'&&row.scopeRef==='po:'+state.lines[1]!.lineId&&row.completed)).toBe(false);
     expect((await bulk.read(warehouse,resource.id)).fabric!.usable).toBe(false);
     if(sharedLining)return;
    }
    const report=await bulk.reportFabric(warehouse,resource.id,{expectedReportId:prior,expectedReceiptVersion:0,material:item.name,arrivedAt:lot.occurredAt,
     receiptBatches:[{materialId:item.materialId,lineId:item.lineId,receipt:{recordId:lot.recordId,version:lot.version}}],result:'合格',note:'TEST 原报告'},randomUUID());
    prior=report.fabric!.report!.reportId;
   }
   const reports=async()=>(await bulk.read(warehouse,resource.id)).fabric!;
   const before=await reports(),rows=await work();
   expect(before.usable).toBe(true);
   expect(before.materialReports).toHaveLength(2);
   const verifyDesigner=async(amount:string,replaced=false)=>{
    const detail=await h.open(designer.actorId,1200,{},'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
    try{
     const page=detail.page;page.setDefaultTimeout(9000);
     const panel=page.getByRole('region',{name:'订单生产信息增减',exact:true});
     if(!await panel.evaluate(el=>el.hasAttribute('open')))await panel.locator('summary').first().click();
     const row=(name:string)=>panel.locator('.production-amend-row').filter({hasText:name});
     expect(await row(lining.name).innerText()).toContain('实收 '+amount+' 米');
     expect(await row(main.name).innerText()).toContain(replaced?'暂无采购记录':'实收 84 米');
    }finally{await detail.close();}
   };
   expect(scopeQuantities(await work())).toEqual(['8','84']);
   const source=await forms.readDocument(designer,sourceId,undefined,true),scope=source.productionChange!;
   const button={materialId:randomUUID(),name:'TEST 蓝纽扣',supplier:'TEST-A',category:'辅料' as const,label:'纽扣',specification:'12 mm',
    color:'蓝',consumption:'',quantity:'240',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',designerUsage:'4',supplierReference:supplier,
    width:'',weight:'',composition:'',expectedDate:null,available:false,designerHasMaterial:true,requiredThisRound:true,samplePurpose:'车缝' as const};
   await forms.changeProductionMaterial(designer,sourceId,{action:'增加',preview:scope.preview,expectedDocumentVersion:published.version,roundNumber:1,
    lines:scope.lines,lineIds:[scope.lines[1]!.lineId],material:button},randomUUID());
   expect((await service.read(primary,resource)).facts.find(row=>row.kind==='design_handover')?.valid).toBe(false);
   expect(await work()).toEqual(rows);
   expect((await service.warehouseReceipts(warehouse,{status:'completed',search:'TEST-037',page:1})).total).toBe(2);
   const shrink=await bulk.read(warehouse,resource.id),after=shrink.fabric!;
   expect(warehouseFabricLines(shrink).map(row=>[row.name,row.amount,row.scope])).toEqual(expect.arrayContaining([
    [main.name,'84 米','全部 PO'],[lining.name,'8 米','黑 PO'],
   ]));
   expect(after.materialReports).toEqual(before.materialReports);
   expect(after.usable).toBe(true);
   expect(after.warehouseInspection?.lots).toEqual(before.warehouseInspection?.lots);
   expect(after.warehouseInspection?.firstReceiptAt).toBe(firstReceipt);
   await verifyDesigner('8');
   const item=rows.find(r=>r.materialId===lining.materialId)!;
   const add={kind:'fabric_receipt' as const,scopeRef:'whole',materialId:lining.materialId,lineId:item.lineId,
    unit:'米',supplierId:item.basis.supplierId,investment:item.purchase.original,materialFingerprint:item.basis.adoptedRef,expectedReceiptVersion:1,
    quantity:'1',note:'TEST 补送1米',evidenceIds:[]};
   const operator=await h.open(warehouse.actorId,1363,{},'/ui/digital-production?workspace=warehouse&search=TEST-037');
   try{
    const page=operator.page;page.setDefaultTimeout(12000);
    await page.getByRole('button',{name:/打开订单/}).first().press('Enter');
    await page.getByRole('link',{name:'收料',exact:true}).click();
    const region=page.getByRole('region',{name:'仓库实际收料'});
    await region.locator('.wh-receipt-form').waitFor();
    await region.getByRole('combobox',{name:'原投料范围'}).first().click();
    await page.getByRole('option',{name:/TEST黑配布/}).first().click();
    await region.getByRole('textbox',{name:'本次数量（米）',exact:true}).fill('1');
    expect(await region.getByLabel('实际收料时间（北京时间）',{exact:true}).count()).toBe(0);
    const [posted]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/warehouse-receipts')&&r.request().method()==='POST'),
     region.locator('button[type=submit]').click()]);
    expect(posted.status()).toBe(200);
    await region.getByText(/已实收：9/).first().waitFor();
    const request=posted.request();
    const replay=await page.request.post(request.url(),{headers:{'idempotency-key':request.headers()['idempotency-key']!},data:request.postDataJSON()});
    expect(replay.status()).toBe(200);
   }finally{await operator.close();}
   expect(scopeQuantities(await work())).toEqual(['84','9']);
   await expect(service.recordWarehouseReceiptBatch(warehouse,resource,add,randomUUID())).rejects.toMatchObject({statusCode:409});
   await service.recordWarehouseReceiptBatch(warehouse,resource,{...add,expectedReceiptVersion:2,replaces:item.activeBatches[0]!.ref,
    quantity:'6',note:'实际首批6米'},randomUUID());
   expect(scopeQuantities(await work())).toEqual(['7','84']);
   const corrected=await work();
   expect((await service.read(primary,resource)).purchaseProgress?.find(r=>r.name===lining.name)?.received?.quantity).toBe('7');
   expect((await forms.readDocument(designer,sourceId,undefined,true)).productionChange?.purchases).toContainEqual(
    expect.objectContaining({materialId:lining.materialId,lineId:black,received:'7'}));
   const changed=await forms.readDocument(designer,sourceId,undefined,true),next=changed.productionChange!;
   await forms.changeProductionMaterial(designer,sourceId,{action:'更换',preview:next.preview,expectedDocumentVersion:changed.version,roundNumber:1,
    lines:next.lines,lineIds:next.lines.map(l=>l.lineId),materialId:main.materialId,
    material:{...main,supplier:'TEST-B',supplierReference:await vendor('TEST-B')}},randomUUID());
   expect(await work()).toEqual(corrected.filter(row=>row.materialId===lining.materialId));
   const stale=rows.find(row=>row.materialId===main.materialId)!;
   await expect(service.recordWarehouseReceiptBatch(warehouse,resource,{kind:'fabric_receipt',scopeRef:'whole',materialId:main.materialId,lineId:null,
    unit:'米',supplierId:stale.basis.supplierId,investment:stale.purchase.original,materialFingerprint:stale.basis.adoptedRef,
    expectedReceiptVersion:1,quantity:'1',note:'TEST 更换供应商后旧页不可再登记',evidenceIds:[]},randomUUID())).rejects.toMatchObject({statusCode:409});
   const replaced=await reports();
   expect(replaced.usable).toBe(false);
   expect(replaced.materialReports).toHaveLength(1);
   const same=replaced.materialReports![0]!;
   expect(same.reportId).toBe(before.materialReports!.find(row=>row.material===lining.name)!.reportId);
   expect(same.coveredReceipts.map(c=>c.receipt.version).sort()).toEqual([2,3]);
   await verifyDesigner('7',true);
   const stock=await service.warehouseFabricStock(warehouse);
   expect(stock.map(r=>[r.material,r.supplier,r.remaining]).sort()).toEqual([[main.name,'TEST-A','84'],[lining.name,'TEST-A','7']].sort());
 }finally{await h.dispose();await rm(dir,{recursive:true,force:true});}
}

it.runIf(url)('037 preserves unaffected main and lining receipts and reports before a new handover, not a supplier replacement',()=>receiptScenario(false),testExecutionConfig.correctnessTimeoutMs);
it.runIf(url)('旧共享黑配布不计蓝 PO',()=>receiptScenario(true),testExecutionConfig.correctnessTimeoutMs);
