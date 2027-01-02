import {AuxiliaryCatalogService} from '../../apps/api/src/access/auxiliary-catalog-service.js';
import {RootAuthority} from '../../apps/api/src/access/root-authority.js';
import {publishedTechnicalArtifact} from '../../apps/api/src/production-platform/development-technical-repository.js';
import {publishedTechnicalFixture,legacyPatternRows} from './development-technical-fixture.js';
import {numberedDevelopmentSheetFixture} from './numbered-development-document-fixture.js';
import {randomUUID} from 'node:crypto';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {beijingCalendarDate,DigitalOrderCreateSchema,InitialCustomerOrderDraftSchema} from '@dx-rework/contracts/digital-production';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import type {PreparationResource,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import {PatternRoomOrderService} from '../../apps/api/src/pattern-room/order-service.js';
import {PatternRoomPriceService} from '../../apps/api/src/pattern-room/price-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {OrderTimeSettingsService} from '../../apps/api/src/production-platform/order-time-settings-service.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {FinanceCostReviews} from '../../apps/api/src/production-platform/cost-review.js';
import {installContractForms,upgradeAdvancePurchases,type businessAnchorFixture} from './business-anchor-fixture.js';
import {prepareRewashSettings} from './order-time-rewash-fixture.js';
import type {NativeTestFabricFixture} from './production-readiness-fixture.js';

/** Actual publishes, assignment, approval and original investment. Caller
 * chooses when to exercise the warehouse's first real incoming batch. */
export async function warehouseReceiptSetup(f:Awaited<ReturnType<typeof businessAnchorFixture>>,options?:{roleOnly?:boolean;accessoryPreorder?:boolean;legacyPoHandover?:boolean;splitPrint?:boolean;singlePo?:boolean;fabricPurchase?:boolean;receiptBeforeFormal?:boolean;
 splitFactory?:boolean;pack80?:boolean;sharedStock?:boolean|'pattern';accessoryName?:string;laterPattern?:boolean;accessoryQuantity?:number;expense?:'车缝辅料'|'尾部辅料';secondFabric?:boolean;waitingLining?:boolean;investmentAt?:string;fabricPurchaseQuantity?:number;firstFabricReceipt?:string;exerciseFabric?:NativeTestFabricFixture;
 onPreorderPage?:(warehouse:TrustedActorContext)=>Promise<void>;
 beforeFormalization?:(fixture:{source:PreparationResource;preparation:ProductionReadinessService;
  warehouse:TrustedActorContext;item:WarehouseReceiptWorkItem;now:string})=>Promise<void>}){
 await prepareRewashSettings(f);
 const root=f.root,warehouse=f.people.warehouse!,primary=f.people.merchandiser!;
 const capabilities=(await f.db.query<{capability:string}>("SELECT capability FROM role_capabilities WHERE role_code='sample_designer'")).rows.map(row=>row.capability);
 const designer={...f.people['sample-designer']!,authorizationCapabilities:capabilities};
 const patternOrders=new PatternRoomOrderService(f.db,new TodoProjectionService(new TodoService(f.db)),{ordersEnabled:true});
 const identity=new DigitalProductionIdentityService(f.db,true),design=new DigitalDevelopmentService(f.db,true,patternOrders);
 const preparation=new ProductionReadinessService(f.db),bulk=new BulkPreparationService(f.db);
 const standard=new OrderTimeSettingsService(f.db,true,true),current=await standard.read(root),purchase=current.current.nodes.material_investment;
 if(purchase?.kind!=='event')throw Error('TEST needs real purchase configuration');
 await standard.save(root,{expectedVersion:current.version,values:{...current.current,nodes:{...current.current.nodes,
  material_investment:{...purchase,accessoriesLeadTime:{minutes:1440,calendar:'continuous'}}}}},randomUUID());
 const settings=await identity.orderNumberSettings(root);
 await identity.saveOrderNumberSettings(root,{...settings.values,expectedVersion:settings.version,designers:[{userId:designer.actorId,code:'LH'}]},randomUUID());
 const scene=await f.scene('2026-11-19T04:00:00Z');
 const result=await f.runtime.run(scene,root,async()=>{
  const photo=await f.image(designer),suffix=randomUUID().slice(0,8).toUpperCase(),supplierName=`TEST 定量供应商 ${suffix}`;
  const supplier=await f.access.createSupplier(root,CreateSupplierSchema.parse({supplierCode:`TEST-X3-ISSUE-${suffix}`,supplierName,supplierType:'fabric',changeReason:'TEST original material source'}));
  const {sourceId}=await identity.reserveNumberedDraft(designer,{developmentType:'头版',temporaryStyleNo:null,
   numbering:{kind:'preorder',customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P02'}},randomUUID());
  const source={kind:'source' as const,id:sourceId},category=(await f.db.query("SELECT price_id FROM pattern_room_prices WHERE kind='category' AND enabled ORDER BY price_id LIMIT 1")).rows[0]!;
  const price=await new PatternRoomPriceService(f.db).quote(root,'category',category.price_id);
  const doc=DevelopmentDocumentSchema.parse({documentFormatVersion:2,sizeQuantities:[1],template:'上衣',quantity:1,sampleSize:'M',orderDate:null,returnDate:null,
   interlining:'',placketInterlining:'',sewingThread:'',buttonholeThread:'',stitchDensity:'',washingIroning:'',packaging:'',formalSizes:'',casualSizes:'',mainLabel:false,
   mainLabelMethod:'',sizeLabel:false,careLabel:false,instructions:'',sizes:['M'],measurements:[{name:'胸围',values:['48']}],unit:'cm',craft:'无',washing:'免洗',materials:[],files:[{attachmentId:photo,kind:'款图'}]});
  const material={materialId:randomUUID(),category:'主布' as const,fabricType:'梭织' as const,label:'主布',name:'TEST棉布',supplier:supplierName,supplierReference:supplier,
   unitPrice:'1',quantityUnit:'米',pricingUnit:'米',specification:'TEST',quantity:'1',width:'150',weight:'200',composition:'棉',color:'黑',consumption:'1',requiredThisRound:false,available:false,expectedDate:null};
  const fabrics=options?.secondFabric?[material,{...material,materialId:randomUUID(),category:'配布' as const,fabricType:'梭织' as const,label:'配布',name:'TEST 配布'}]:[material];
  const accessory={...material,materialId:randomUUID(),category:'辅料' as const,label:'腰部用绳',name:'TEST 腰绳',...(options?.sharedStock==='pattern'?{}:{designerUsage:'1'}),quantity:'520',quantityUnit:'米',expectedDate:'2026-11-20',requiredThisRound:true};
  if(options?.sharedStock){
   const expense=options.expense??'车缝辅料';
   const unit=options.splitFactory||options.pack80?'粒':'个',units=options.pack80?
    {purchase:'包',stock:unit,usage:unit,stockPerPurchase:'80'}:{purchase:unit,stock:unit,usage:unit};
   const catalog=new AuxiliaryCatalogService(f.db,new RootAuthority(f.db,'anchor-test','uat-root'));
   const entry=await catalog.create(root,{name:options.accessoryName??'TEST 滑扣',specification:'12mm',auxiliaryKind:'普通辅料',
    profile:{kind:'辅料',expense,color:'白',units,preferred:supplier.supplierId,offers:[{supplierId:supplier.supplierId,version:supplier.version,name:supplierName,price:options.pack80?'28':'0.35',units}]}
   },randomUUID());
   Object.assign(accessory,{name:entry.name,label:'辅料',quantity:'100',quantityUnit:unit,pricingUnit:unit,color:'白',unitPrice:'0.35',specification:'12mm',
    unitBasis:units,expense,auxiliaryKind:'普通辅料',auxiliaryCatalog:{id:entry.id,version:1,usageUnit:unit}});
   if(options.pack80)Object.assign(accessory,{quantityUnit:'包',pricingUnit:'包',unitPrice:'28',designerUsage:'2',quantity:'1',consumption:'2'});
   if(options.splitFactory)Object.assign(accessory,{designerUsage:'4',quantity:'400',consumption:'4'});
  }
  const split=options?.splitPrint,steps=split?[{craftKind:'printing' as const,sequence:1}]:[];
  if(split)Object.assign(accessory,{quantity:'200',quantityUnit:'粒',pricingUnit:'粒',consumption:'2',designerUsage:'2',name:'TEST 纽扣'});
  const draft=await design.save(designer,sourceId,{expectedVersion:0,document:{...doc,...(split?{craft:'印花' as const,craftSteps:steps}:{}),workbenchSheet:numberedDevelopmentSheetFixture('TEST 真实批次版单',true),patternCategoryId:category.price_id,materials:[...fabrics,accessory],
   productionPlanning:{craftSteps:steps,preshrink:false},customerOrderDraft:{withOrder:true,stage:'preorder',order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',
    salesYear:2027,salesSeries:'P02',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,primaryMerchandiserId:primary.actorId,lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}]})}}},randomUUID());
  await design.publishPreorder(designer,sourceId,draft.version,randomUUID());
  // The two historical PO cases need a genuine pre-0253 handover. All
  // later operations (including their purchases) run on the upgraded schema.
  if(options?.legacyPoHandover){
   await upgradeAdvancePurchases(f.db);
   await installContractForms(f.db);
  }
  const patternOrder={categoryId:category.price_id,priceVersion:price.version};
  const style=(options?.accessoryPreorder?await design.read(designer,sourceId):await design.publish(designer,sourceId,draft.version,randomUUID(),patternOrder)).designStyleNo;
  const now=businessNow().toISOString();
  if(!split){
   const quantities=[{lineId:null,materialId:accessory.materialId,name:accessory.name,quantity:options?.accessoryQuantity??(options?.sharedStock?100:520),unit:accessory.quantityUnit},
    ...(options?.accessoryPreorder?[]:fabrics).map(row=>({lineId:null,materialId:row.materialId,name:row.name,quantity:options?.fabricPurchaseQuantity??520,unit:'米'}))];
   const investment={kind:'material_investment' as const,scopeRef:'whole',expectedVersion:0,occurredAt:options?.investmentAt??now,
    note:'TEST procurement is not available stock',quantities,evidenceIds:[],sourceDocumentVersion:null,recipientId:null};
   if(options?.legacyPoHandover){
    await preparation.record(primary,source,{...investment,state:'partial'},randomUUID());
   }else{
    const plan=(await preparation.read(primary,source)).purchasePlan!;
    const request=await preparation.advance(primary,source,{basis:plan.basis,reason:'TEST warehouse purchase',
     rows:quantities.map(q=>({materialId:q.materialId,quantity:String(q.quantity)}))},randomUUID());
    await new FinanceCostReviews(f.db,true).decideAdvance(root,request.purchasePlan!.requests[0]!.id,{action:'approve'});
    const approved=await preparation.read(primary,source);
    const handover=approved.facts.find(row=>row.kind==='design_handover'&&row.scopeRef==='whole')!;
    await preparation.record(primary,source,{...investment,state:'ready',purchaseBasis:approved.purchasePlan!.basis,
     investmentAddition:{recordId:handover.recordId,version:handover.version}},randomUUID());
   }
  }
  const signedReceipt=await f.image(warehouse);
  const originalBatch=(task:Awaited<ReturnType<typeof preparation.warehouseReceiptWork>>[number])=>({kind:task.kind,scopeRef:task.scopeRef,materialId:task.materialId,lineId:task.lineId,unit:task.basis.unit,supplierId:task.basis.supplierId,
   investment:task.purchase.original,materialFingerprint:task.basis.adoptedRef,expectedReceiptVersion:0,quantity:'500',occurredAt:now,
   note:'TEST original physical batch',evidenceIds:[signedReceipt]});
  let preorderReceipt:null|{recordId:string;version:number}=null;
  if(options?.receiptBeforeFormal||options?.beforeFormalization||options?.onPreorderPage)await preparation.assign(root,source,{expectedVersion:0,warehouseWorkerId:warehouse.actorId,colorConfirmationWorkerId:null,colorConfirmationRole:null,reason:'TEST source warehouse assignment before formalization'},randomUUID());
  if(options?.beforeFormalization){
   const item=(await preparation.warehouseReceiptWork(warehouse,source)).find(row=>row.materialId===material.materialId)!;
   await options.beforeFormalization({source,preparation,warehouse,item,now});
  }
  if(options?.receiptBeforeFormal){
   const work=(await preparation.warehouseReceiptWork(warehouse,source)).find(row=>row.materialId===accessory.materialId)!;
   const saved=await preparation.recordWarehouseReceiptBatch(warehouse,source,options.sharedStock==='pattern'?{...originalBatch(work),quantity:'80'}:originalBatch(work),randomUUID());
   const fact=saved.history.find(row=>row.warehouseReceipt?.materialId===accessory.materialId);
   if(!fact?.valid)throw Error('TEST source receipt must be valid before the formal instruction');
   preorderReceipt={recordId:fact.recordId,version:fact.version};
  }
  const formalize=async()=>{
   const order=await identity.createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P02',designStyleNo:style,orderDate:beijingCalendarDate(businessNow()),
    requiresColorMatching:false,productionPlanning:{craftSteps:steps,preshrink:false},primaryMerchandiserId:primary.actorId,
    lines:[{formalPoNo:style+'-PO1',color:'黑',customerDeliveryDate:'2027-04-30',sizes:[{size:'M',quantity:split?40:options?.splitFactory?100:options?.sharedStock?80:options?.singlePo?500:300}]},
     ...options?.singlePo?[]:[{formalPoNo:style+'-PO2',color:split?'蓝':'白',customerDeliveryDate:'2027-04-30',sizes:[{size:'M',quantity:split?60:200}]}]]}),randomUUID(),sourceId);
   return {patternOrder,scene,root,warehouse,preparation,primary,bulk,designer,design,sourceId,source,accessory,material,originalBatch,preorderReceipt,style,order,split,now};
  };
  return options?.onPreorderPage?{open:options.onPreorderPage,formalize}:formalize();
 });
 if(!("open" in result))return result;
 // Real HTTP writes acquire their own scenario clock. Never hold its lock across a browser action.
 await result.open(warehouse);
 return f.runtime.run(scene,root,result.formalize);
}

export async function warehouseOriginalIssueFixture(f:Awaited<ReturnType<typeof businessAnchorFixture>>,options?:Parameters<typeof warehouseReceiptSetup>[1]){
 const {scene,root,warehouse,preparation,primary,bulk,designer,design,sourceId,source,accessory,material,originalBatch,preorderReceipt,order,split,now}=await warehouseReceiptSetup(f,options);
 return f.runtime.run(scene,root,async()=>{
  if(split){
   const published=await design.read(designer,sourceId);
   await publishedTechnicalFixture(f.db,root,sourceId,published.document!,published.version,f.people['pattern-room-worker']!.actorId,
    undefined,undefined,1,[{materialId:material.materialId,unit:'米',consumption:'1.2'}]);
   const info=await preparation.read(primary,source);
   await preparation.record(primary,source,{kind:'material_investment',scopeRef:'whole',expectedVersion:0,state:'ready',occurredAt:now,
    note:'TEST 按两条原PO投料',quantities:info.lines.flatMap(line=>[
     {lineId:line.lineId,materialId:material.materialId,name:material.name,quantity:line.orderQuantity*1.2,unit:'米'},
     {lineId:line.lineId,materialId:accessory.materialId,name:accessory.name,quantity:line.orderQuantity*2,unit:'粒'}]),
    evidenceIds:[],sourceDocumentVersion:null,recipientId:null},randomUUID());
  }
  if(options?.sharedStock==='pattern'){
   const published=await design.read(designer,sourceId);
   await publishedTechnicalFixture(f.db,root,sourceId,published.document!,published.version,f.people['pattern-room-worker']!.actorId);
   const artifact=(await publishedTechnicalArtifact(f.db,sourceId,1))!.artifact;
   if(!options.laterPattern)await legacyPatternRows(f.db,artifact.artifactSetId,artifact.version,[...artifact.body.consumptionRows,
    {materialId:accessory.materialId,unit:'个',consumption:'1'}]);
  }
  const ready=await f.bulkReady(split?'印花':'无',undefined,options?.singlePo?1:2,f.sourcing,{stopBeforeCompletion:true,waitingLining:options?.waitingLining===true,preshrink:options?.roleOnly?'需要预缩':'无需预缩',designerActor:designer,
   existingOrder:{orderId:order.productionOrderId,sourceId},adoptSourceMaterials:true,nativeFabric:{roleOnly:options?.roleOnly,nativeFabric:options?.exerciseFabric??(async({service,bulk,warehouse,orderId})=>{
    const resource={kind:'order' as const,id:orderId};
    if(split){
     const fabricLots=[];
     for(const item of (await service.warehouseReceiptWork(warehouse,resource)).filter(row=>row.materialId===material.materialId)){
      const saved=await service.recordWarehouseReceiptBatch(warehouse,resource,{...originalBatch(item),quantity:item.purchase.invested!.quantity},randomUUID());
      const lot=saved.history.find(m=>m.warehouseReceipt?.materialId===material.materialId&&m.warehouseReceipt.lineId===item.lineId)!;
      fabricLots.push({materialId:material.materialId,lineId:item.lineId,receipt:{recordId:lot.recordId,version:lot.version}});
     }
     await bulk.reportFabric(warehouse,orderId,{expectedReportId:null,expectedReceiptVersion:0,material:material.name,
      arrivedAt:now,inspectedAt:businessNow().toISOString(),result:'合格',note:'TEST 两PO同料一份报告',receiptBatches:fabricLots},randomUUID());
     return;
    }
    const work=(await service.warehouseReceiptWork(warehouse,resource)).find(row=>row.materialId===material.materialId)!;
    const state=await service.recordWarehouseReceiptBatch(warehouse,resource,{...originalBatch(work),quantity:options?.firstFabricReceipt??originalBatch(work).quantity},randomUUID());
    const lot=state.history.find(row=>row.warehouseReceipt?.materialId===material.materialId)!;
    const activeBasis=options?.beforeFormalization?(await bulk.read(warehouse,orderId)).fabric?.warehouseInspection?.basisRevision:undefined;
    await bulk.reportFabric(warehouse,orderId,{expectedReportId:null,expectedReceiptVersion:0,...(activeBasis?{expectedWarehouseBasisRevision:activeBasis}:{}),material:material.name,
     arrivedAt:lot.occurredAt,inspectedAt:businessNow().toISOString(),result:'合格',note:'TEST real scoped lot inspection',
     receiptBatches:[{materialId:material.materialId,receipt:{recordId:lot.recordId,version:lot.version}}]},randomUUID());
   })}});
  const {id}=ready,resource={kind:'order' as const,id};
  const before=await bulk.read(warehouse,id),scoped=before.materials!.items.find(item=>item.name===accessory.name)!;
  const tasks=await preparation.warehouseReceiptWork(warehouse,resource),work=tasks.find(item=>item.materialId===accessory.materialId)!;
  const batch=originalBatch(work),fabric=tasks.find(item=>item.materialId===material.materialId);
  return {ready,originalBatch,scene,id,sourceId,warehouse,primary,bulk,preparation,scope:scoped,resource,batch,work,accessory,now,instructionVersion:before.instructionVersion!,
   fabricBatch:options?.fabricPurchase&&fabric?originalBatch(fabric):null,preorderReceipt};
 });
}
