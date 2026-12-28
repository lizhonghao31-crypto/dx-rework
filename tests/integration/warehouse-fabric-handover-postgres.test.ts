import {randomUUID} from 'node:crypto';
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
import {businessAnchorFixture,beforeAdvancePurchases,upgradeAdvancePurchases,installContractForms} from '../helpers/business-anchor-fixture.js';
import {prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {numberedDevelopmentSheetFixture} from '../helpers/numbered-development-document-fixture.js';
import {warehouseFabricLines} from '../../apps/web/src/warehouse-fabric-lines.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';

const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
it.runIf(url)('037 preserves unaffected main and lining receipts and reports before a new handover, not a supplier replacement',async()=>{
 // Original formal order before mandatory costing. Exercise current readers after upgrade.
 const f=await businessAnchorFixture(url!,{throughVersion:beforeAdvancePurchases});
 try{
  const {db,root}=f,warehouse=f.people.warehouse!,primary=f.people.merchandiser!;
  const capabilities=(await db.query<{capability:string}>("SELECT capability FROM role_capabilities WHERE role_code='sample_designer'")).rows.map(row=>row.capability);
  const designer={...f.people['sample-designer']!,authorizationCapabilities:capabilities};
  const identity=new DigitalProductionIdentityService(db,true),service=new ProductionReadinessService(db),bulk=new BulkPreparationService(db);
  const forms=new DigitalDevelopmentService(db,true,new PatternRoomOrderService(db,new TodoProjectionService(new TodoService(db)),{ordersEnabled:true}));
  await prepareRewashSettings(f);
  const settings=await identity.orderNumberSettings(root);
  await identity.saveOrderNumberSettings(root,{...settings.values,expectedVersion:settings.version,designers:[{userId:designer.actorId,code:'LH'}]},randomUUID());
  const at='2026-11-19T04:00:00.000Z',scene=await f.scene(at);
  await f.runtime.run(scene,root,async()=>{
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
    designStyleNo:published.designStyleNo,orderDate:'2026-11-19',primaryMerchandiserId:primary.actorId,requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:false},
    lines:['黑','蓝'].map((color,i)=>({formalPoNo:'TEST-037-'+i,color,customerDeliveryDate:'2027-05-31',sizes:[{size:'M',quantity:i?60:40}]}))}),randomUUID(),sourceId);
   const resource={kind:'order' as const,id:order.productionOrderId};
   const common={state:'ready' as const,scopeRef:'whole',expectedVersion:0,occurredAt:at,note:'TEST 原单',evidenceIds:[]};
   const state=await service.record(designer,resource,{...common,kind:'design_handover',quantities:[],sourceDocumentVersion:published.version,recipientId:primary.actorId},randomUUID());
   const handover=state.facts.find(row=>row.kind==='design_handover')!;
   expect(handover.investmentScopeBasis?.preorder).toBeFalsy();
   const black=state.lines[0]!.lineId;
   await service.assign(root,resource,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST 仓管'},randomUUID());
   await service.record(primary,resource,{...common,kind:'material_investment',sourceDocumentVersion:null,recipientId:null,
    investmentAddition:{recordId:handover.recordId,version:handover.version},quantities:[main,lining].map((m,i)=>({
     name:m.name,materialId:m.materialId,lineId:i?black:null,quantity:Number(m.quantity),unit:'米'}))},randomUUID());
   await upgradeAdvancePurchases(db);
   await installContractForms(db);
   const work=()=>service.warehouseReceiptWork(warehouse,resource);
   const original=await work();
   expect(original).toHaveLength(2);
   expect(original.find(row=>row.materialId===main.materialId)).toMatchObject({lineId:null,purchase:{invested:{quantity:'84'}}});
   expect(original.find(row=>row.materialId===lining.materialId)).toMatchObject({lineId:black,purchase:{invested:{quantity:'8'}}});
   let prior:string|null=null;
   for(const item of original){
    const saved=await service.recordWarehouseReceiptBatch(warehouse,resource,{kind:'fabric_receipt',scopeRef:'whole',materialId:item.materialId,lineId:item.lineId,
     unit:'米',supplierId:item.basis.supplierId,investment:item.purchase.original,materialFingerprint:item.basis.adoptedRef,expectedReceiptVersion:0,
     quantity:item.purchase.invested!.quantity,occurredAt:at,note:'TEST 真实收料',evidenceIds:[await f.image(warehouse)]},randomUUID());
    const lot=saved.history.find(row=>row.warehouseReceipt?.materialId===item.materialId)!;
    const report=await bulk.reportFabric(warehouse,resource.id,{expectedReportId:prior,expectedReceiptVersion:0,material:item.name,arrivedAt:at,inspectedAt:at,
     receiptBatches:[{materialId:item.materialId,lineId:item.lineId,receipt:{recordId:lot.recordId,version:lot.version}}],result:'合格',note:'TEST 原报告'},randomUUID());
    prior=report.fabric!.report!.reportId;
   }
   const reports=async()=>(await bulk.read(warehouse,resource.id)).fabric!;
   const before=await reports(),rows=await work();
   expect(before.usable).toBe(true);
   expect(before.materialReports).toHaveLength(2);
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
   expect(after.warehouseInspection?.firstReceiptAt).toBe(at);
   const changed=await forms.readDocument(designer,sourceId,undefined,true),next=changed.productionChange!;
   await forms.changeProductionMaterial(designer,sourceId,{action:'更换',preview:next.preview,expectedDocumentVersion:changed.version,roundNumber:1,
    lines:next.lines,lineIds:next.lines.map(l=>l.lineId),materialId:main.materialId,
    material:{...main,supplier:'TEST-B',supplierReference:await vendor('TEST-B')}},randomUUID());
   expect(await work()).toEqual(rows.filter(row=>row.materialId===lining.materialId));
   const stale=rows.find(row=>row.materialId===main.materialId)!;
   await expect(service.recordWarehouseReceiptBatch(warehouse,resource,{kind:'fabric_receipt',scopeRef:'whole',materialId:main.materialId,lineId:null,
    unit:'米',supplierId:stale.basis.supplierId,investment:stale.purchase.original,materialFingerprint:stale.basis.adoptedRef,
    expectedReceiptVersion:1,quantity:'1',occurredAt:at,note:'TEST 更换供应商后旧页不可再登记',evidenceIds:[]},randomUUID())).rejects.toMatchObject({statusCode:409});
   const replaced=await reports();
   expect(replaced.usable).toBe(false);
   expect(replaced.materialReports).toEqual(before.materialReports?.filter(row=>row.material===lining.name));
  });
 }finally{await f.dispose();}
},testExecutionConfig.correctnessTimeoutMs);
