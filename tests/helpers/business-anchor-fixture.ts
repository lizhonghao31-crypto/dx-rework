import {historicalSheet} from './legacy-preshrink-fixture.js';
import {secondaryCraftDecisionAuthorityReady} from '../../apps/api/src/production-platform/secondary-craft-approval-authority.js';
import {bindFixtureCraftApprover,prepareFixtureCraftApprover} from './secondary-craft-approval-fixture.js';
import { releaseManifest, releaseSqlUrl } from './release-history.mjs';
import {RootAuthority} from '../../apps/api/src/access/root-authority.js';
import {seenSourcingOwnerDecision} from './sourcing-owner-approval-fixture.js';
import type {CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import {productionReadinessFixture,completeBulkRangeFixture} from './production-readiness-fixture.js';
import {customerQuotationFixture} from './customer-quotation-fixture.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import sharp from 'sharp';
import {migrationExecutionSql} from '../../scripts/deploy/migration-execution-compatibility.mjs';
import {assertTestDatabaseTarget} from '../../scripts/test-database-safety.mjs';
import { ownedPostgresSchema, createOwnedPostgresSchema, releaseOwnedPostgresSchema } from './owned-postgres-schema.js';
import {verifyAcceptanceClockServer} from '../../apps/api/src/acceptance-clock/guard.js';
import {AcceptanceClockRuntime} from '../../apps/api/src/acceptance-clock/runtime.js';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {SlaConfigurationRepository} from '../../apps/api/src/production-platform/sla-configuration-repository.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {ProductionInstructionService} from '../../apps/api/src/production-platform/production-instruction-service.js';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {ProductionReportingService} from '../../apps/api/src/sourcing/production-reporting-service.js';
import {ProductionClosureService} from '../../apps/api/src/sourcing/production-closure-service.js';
import {CuttingService} from '../../apps/api/src/cutting/cutting-source-service.js';
import {SourcingService} from '../../apps/api/src/sourcing/sourcing-service.js';
import {SourcingContractService} from '../../apps/api/src/sourcing/sourcing-contract-service.js';
import {AccessMasterDataService} from '../../apps/api/src/access/service.js';
import {AttachmentService} from '../../apps/api/src/tools/attachments.js';
import {FakeObjectStorage} from '../../apps/api/src/tools/storage.js';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import {maintainAcceptanceCuttingWorker} from '../../scripts/acceptance/cutting-worker-maintenance.js';
import {DigitalOrderCreateSchema,beijingCalendarDate,type DigitalOrderInput} from '@dx-rework/contracts/digital-production';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {BudgetDocumentSchema,type BudgetRow} from '@dx-rework/contracts/digital-budget';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {ReceivingService} from '../../apps/api/src/receiving/receiving-service.js';
import {ReworkInitiationService} from '../../apps/api/src/rework/service.js';
import {ProcessConfigurationService} from '../../apps/api/src/rework/process-configuration-service.js';
import {ProcessWorkerPlanService} from '../../apps/api/src/rework/process-worker-plan-service.js';
import {WorkReportingService} from '../../apps/api/src/rework/work-reporting-service.js';
import {completeInspectionReport} from '../inspection-report-fixture.js';

/** Full current schema and original supported UAT seeder; no trigger or clock guards disabled. */
// Recreate an actual pre-0253 handover, then run the original workflow after upgrade.
export const beforeAdvancePurchases='0252_cost_sheet_reviews';
export async function upgradeAdvancePurchases(db:Awaited<ReturnType<typeof businessAnchorFixture>>['db']){
 const version='0253_advance_material_purchases';
 const sql=await readFile(new URL('../../apps/api/migrations/'+version+'.sql',import.meta.url),'utf8');
 await db.query(sql);
 await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[version,createHash('sha256').update(sql).digest('hex')]);
}
export async function businessAnchorFixture(url:string,options?:{throughVersion?:string}){
 await assertTestDatabaseTarget(url);
 const databaseTarget=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL===url&&url!==process.env.TEST_DATABASE_URL?'acceptance-clock':undefined;
 const schema=ownedPostgresSchema('business_anchors',databaseTarget),admin=new pg.Pool({connectionString:url});
 await createOwnedPostgresSchema(admin,schema);
 const db=new pg.Pool({connectionString:url,options:`-c search_path=${schema}`,application_name:schema,max:10,connectionTimeoutMillis:3000});
 const dispose=async()=>{await db.end();await releaseOwnedPostgresSchema(admin, schema);await admin.end();};
 try{
  const version=Number((await db.query('SHOW server_version_num')).rows[0].server_version_num);
  const frozenRelease=options?.throughVersion&&options.throughVersion!==beforeAdvancePurchases;
  const manifest=JSON.parse(await readFile(frozenRelease ? releaseManifest : new URL('../../apps/api/src/platform/migration-manifest.json',import.meta.url),'utf8'));
  if(options?.throughVersion&&!manifest.migrations.some((row:{version:string})=>row.version===options.throughVersion))throw Error('Exact historical fixture migration required');
  await db.query('CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum char(64) NOT NULL,applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for(const migration of manifest.migrations.filter((row:{version:string})=>!options?.throughVersion||row.version<=options.throughVersion)){const sql=await readFile(frozenRelease ? releaseSqlUrl(migration.version+".sql") : new URL(`../../apps/api/migrations/${migration.version}.sql`,import.meta.url),'utf8');await db.query(migrationExecutionSql({...migration,sql},version));await db.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[migration.version,migration.checksum]);}
  const scoped=new URL(url);scoped.searchParams.set('options',`-c search_path=${schema}`);
  const env={...process.env,DATABASE_URL:'',TEST_DATABASE_URL:url,NODE_ENV:'test',ACCEPTANCE_LAB_ENABLED:'true',ROOT_DINGTALK_USER_ID:'uat-root',DINGTALK_CORP_ID:'anchor-test',ACCEPTANCE_DATABASE_URL:scoped.toString()};
  await promisify(execFile)(process.execPath,['--import','tsx','scripts/acceptance/seed-role-users.ts'],{cwd:process.cwd(),env});
  await maintainAcceptanceCuttingWorker(db,env,['--apply',`--expected-user-id=${randomUUID()}`]);
  const people:Record<string,TrustedActorContext>={};
  for(const row of (await db.query(`SELECT i.user_id,i.provider_user_id,r.role_code FROM identity_mappings i JOIN user_role_assignments r ON r.user_id=i.user_id AND r.revoked_at IS NULL WHERE i.corp_id=$1`,[env.DINGTALK_CORP_ID])).rows){
   people[row.provider_user_id.slice(4)]={actorId:row.user_id,actorRoles:row.provider_user_id==='uat-root'?['root_superuser','owner_group']:[row.role_code],authorizationCapability:'digital_production:view',authorizationCapabilities:['digital_production:view','pattern_room:orders:create','sourcing:view','sourcing:inquiry:create','sourcing:price:quote','sourcing:decision:record','sourcing:owner:approve'],requestId:randomUUID()};
  }
  for(const [alias,capability] of Object.entries({'production-management':'sourcing:decision:record',owner:'sourcing:owner:approve',ie:'sourcing:price:quote',merchandiser:'sourcing:inquiry:create'}))people[alias]={...people[alias]!,authorizationCapability:capability};
  // Current installation intentionally contains no customer data. Only the
  // owned test schema needs the sample brand used by the original UI cases.
  if(!frozenRelease)await db.query("INSERT INTO digital_production_customers(code,name,product_groups) VALUES('PD','TEST 合成品牌',ARRAY['男装','女装'])");
  await db.query("UPDATE digital_production_customers SET default_merchandiser_id=$1 WHERE code='PD'",[people.merchandiser!.actorId]);
  const root=people.root!,runtime=new AcceptanceClockRuntime(db,await verifyAcceptanceClockServer(db,url,env),'TEST-only-business-anchor-'.repeat(3),true);
  const storage=new FakeObjectStorage(),attachments=new AttachmentService(db,storage,{prefix:'TEST',ttlSeconds:60,maxUploadBytes:1000000});
  const contracts=new SourcingContractService(db,attachments),rootAuthority=new RootAuthority(db,env.DINGTALK_CORP_ID,'uat-root');
  const sourcing=new SourcingService(db,undefined,undefined,undefined,contracts,undefined,rootAuthority);
  const access=new AccessMasterDataService(db,env.DINGTALK_CORP_ID);
  const supplier=await access.createSupplier(root,CreateSupplierSchema.parse({supplierCode:'TEST-ANCHOR-FACTORY',supplierType:'factory',supplierName:'TEST anchor factory',address:'TEST',contractEntityName:'TEST factory',partyBRepresentative:'TEST',payeeName:'TEST',bankAccount:'TEST0001',bankName:'TEST',changeReason:'TEST isolated native fixture'}));
  const craft=(await access.ensureCrafts(people['production-management']!,{craftNames:['TEST车缝']}))[0]!;
  const image=async(actor:TrustedActorContext,png?:Buffer)=>{
   const bytes=png??await sharp({create:{width:2,height:2,channels:3,background:'white'}}).png().toBuffer(),id=randomUUID(),key=`TEST-anchor/${id}`,hash=createHash('sha256').update(bytes).digest('hex');
   await storage.writeImmutable(key,bytes,{mimeType:'image/png',sha256:hash});
   await db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at) VALUES($1,$2,'TEST.png','image/png',$3,$4,$5,'ready',CURRENT_TIMESTAMP)",[id,key,bytes.length,hash,actor.actorId]);
   return id;
  };
  // Past time is an INITIAL condition in a new isolated scenario, never a change to old history.

  let craftApproverId:string|undefined;
  const scene=async(at:string)=>{
   // Time scenarios snapshot their isolated UAT identities on entry.
   // Leave member bindings untouched unless a scenario actually quotes a craft.
   if(!craftApproverId&&await secondaryCraftDecisionAuthorityReady(db))craftApproverId=await prepareFixtureCraftApprover({db,root,people,access});
   const id=randomUUID(),client=await db.connect();
   try{await client.query('BEGIN');const config=await new SlaConfigurationRepository(client).initialStandard(root.actorId);
    await client.query(`INSERT INTO acceptance_sla_clock_scenarios(scenario_id,name,corporation_id,initial_time,business_now,configuration_id,created_by,request_key) VALUES($1,'TEST native anchors',$2,$3,$3,$4,$5,$6)`,[id,env.DINGTALK_CORP_ID,at,config.configurationId,root.actorId,randomUUID()]);
    await client.query('COMMIT');return id;
   }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  };
  const advance=async(id:string,at:string)=>runtime.run(id,root,async()=>{const row=await runtime.repository.row(id);await runtime.repository.change(id,root.actorId,{expectedVersion:row.version,requestKey:randomUUID(),at});});
  const bulkReady=async(secondaryCraft:'无'|'印花'|'绣花'|'印绣花'|'特殊工艺',beforeCreate?:(input:Parameters<SourcingService['createCase']>[1],key:string,primary:TrustedActorContext)=>Promise<void>,poCount=1,sourcingCommands=sourcing,options?:{fabricType?:'针织'|'梭织';legacyExemption?:boolean;preshrink?:'需要预缩'|'无需预缩';budgetRows?:BudgetRow[];stopBeforeCompletion?:boolean;cuttingProcess?:'in_house'|'outsourced';accessory?:boolean;quantity?:number;orderPlan?:Required<Pick<DigitalOrderInput,'requiresColorMatching'|'productionPlanning'>>;poQuantities?:readonly number[];poColors?:readonly string[];primaryActor?:TrustedActorContext;designerActor?:TrustedActorContext;stylePrefix?:string;developmentReturnDate?:string;craftSteps?:CraftStepChoice[];existingOrder?:{orderId:string;sourceId:string};adoptSourceMaterials?:boolean;beforeInstructionPublish?:(orderId:string)=>Promise<void>;beforeSelection?:(orderId:string,caseId:string)=>Promise<void>;nativeFabric?:Parameters<typeof productionReadinessFixture>[5]})=>{
   const designer=options?.designerActor??people['sample-designer']!,primary=options?.primaryActor??people.merchandiser!,manager=people['production-management']!,owner=people.owner!,ie=people.ie!;
   const identity=new DigitalProductionIdentityService(db,true),forms=new DigitalDevelopmentService(db,true),bulk=new BulkPreparationService(db),instruction=new ProductionInstructionService(db,true),budget=new DigitalBudgetService(db,true);
   const style=`${options?.stylePrefix??'TEST-ANCHOR-'}${randomUUID()}`;
   const order=options?.existingOrder?await identity.read(designer,options.existingOrder.orderId):await identity.createOrder(designer,DigitalOrderCreateSchema.parse({...options?.orderPlan,customerCode:'PD',productGroup:'男装',designStyleNo:style,orderDate:beijingCalendarDate(businessNow()),primaryMerchandiserId:primary.actorId,lines:Array.from({length:poCount},(_,index)=>({formalPoNo:poCount===1?style:`${style}-${index+1}`,color:options?.poColors?.[index]??(index?'白':'黑'),customerDeliveryDate:'2027-03-01',sizes:[{size:'M',quantity:options?.poQuantities?.[index]??options?.quantity??10}]}))}),randomUUID());
   const id=order.productionOrderId,source=options?.existingOrder?{sourceId:options.existingOrder.sourceId}:await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
   const photo=options?.existingOrder?(await forms.read(designer,source.sourceId)).document!.files.find(file=>file.kind==='款图')!.attachmentId:await image(designer);
   // A representative full-chain case supplies its already completed native
   // source/order. Default downstream fixtures retain their labelled precondition.
   if(!options?.existingOrder){
   await identity.attachSource(designer,id,source.sourceId,randomUUID());
   const development=DevelopmentDocumentSchema.parse({documentFormatVersion:2,sizeQuantities:[1],template:'上衣',quantity:1,sampleSize:'M',orderDate:null,returnDate:options?.developmentReturnDate??null,unit:'inch',sizes:['M'],measurements:[{name:'袖长',values:['6']}],interlining:'',placketInterlining:'',sewingThread:'',buttonholeThread:'',stitchDensity:'',washingIroning:'',packaging:'',formalSizes:'',casualSizes:'',mainLabel:false,mainLabelMethod:'',sizeLabel:false,careLabel:false,instructions:'',craft:secondaryCraft,...(options?.craftSteps?{craftSteps:options.craftSteps}:{}),washing:'免洗',materials:[{materialId:randomUUID(),category:'主布',fabricType:options?.fabricType??'梭织',label:'主布',supplier:'TEST',name:'TEST真实主布',width:'150',weight:'200',composition:'棉',consumption:'1',color:'黑',specification:'TEST',quantity:'1',requiredThisRound:true,available:true,expectedDate:null},...(options?.accessory?[{materialId:randomUUID(),category:'辅料',label:'扣',name:'TEST纽扣',quantityUnit:'粒',pricingUnit:'粒',designerUsage:'1',part:'门襟',supplier:'TEST',width:'',weight:'',composition:'',quantity:'2',consumption:'1',color:'黑',specification:'TEST',requiredThisRound:true,available:true,expectedDate:null},{materialId:randomUUID(),category:'辅料',label:'款号唛',part:'领口',name:'TEST款号唛',quantityUnit:'枚',pricingUnit:'枚',designerUsage:'1',supplier:'TEST',width:'',weight:'',composition:'',quantity:'1',consumption:'1',color:'黑',specification:'TEST',requiredThisRound:true,available:true,expectedDate:null}]:[])],files:[{attachmentId:photo,kind:'款图'}]});
   const saved=await forms.save(designer,source.sourceId,{expectedVersion:0,document:development},randomUUID());await forms.publish(designer,source.sourceId,saved.version,randomUUID());
   // Development completion is a fixture precondition; the production path below uses native commands.
   await db.query("INSERT INTO digital_development_route_facts(fact_id,source_id,route_version,kind,payload,actor_id) VALUES($1,$2,1,'最终设计确认','{}',$3)",[randomUUID(),source.sourceId,designer.actorId]);
   }
   // This clock fixture performs a real warehouse preshrink action below; request it explicitly.
   const current=await identity.read(primary,id);
   // Fixtures declare the actual production scope on the design, not via a later merchandiser edit.
   const original=(await instruction.read(primary,id)).document;
   const sourceMaterials=options?.adoptSourceMaterials?original:null;
   await historicalSheet(options?.legacyExemption===true,async()=>{
   await instruction.save(primary,id,{expectedVersion:0,orderVersion:current.version,sourceRound:1,document:{...original,styleName:'TEST产前',category:'上衣',date:beijingCalendarDate(businessNow()),preshrink:options?.preshrink??'需要预缩',images:[{attachmentId:photo,kind:'款图',description:'TEST'}]}},randomUUID());const readyBasis=await productionReadinessFixture(db,root,id,people['pattern-room-worker']!.actorId,people.warehouse!,sourceMaterials||options?.nativeFabric?{...(sourceMaterials?{leaveAccessoriesForReceipt:true}:{}),...options?.nativeFabric}:undefined);await options?.beforeInstructionPublish?.(id);await instruction.publish(primary,id,{expectedVersion:1,orderVersion:current.version,expectedReadinessRevision:readyBasis.revision},randomUUID());
   });
   await bulk.dispatch(manager,id,{expectedVersion:0,patternWorkerId:people['pattern-room-worker']!.actorId,warehouseWorkerId:people.warehouse!.actorId,cuttingWorkerId:people['cutting-worker']!.actorId,deliverPattern:false},randomUUID());
   const existingIe=options?.adoptSourceMaterials||secondaryCraft!=='无'?{actor:ie,unitPrice:'5'}:undefined;
   const craftQuote=secondaryCraft!=='无'?{maker:people['pattern-room-worker']!,approver:await bindFixtureCraftApprover({db,root,people,access},craftApproverId)}:undefined;
   await customerQuotationFixture(db,root,id,undefined,designer,existingIe,craftQuote);
   const adoptedRows=existingIe?(await budget.read(primary,id)).document?.rows??[]:[];
   const budgetImage=await image(designer),budgetDoc=BudgetDocumentSchema.parse({fabricType:'梭织',productCategory:'上衣',date:beijingCalendarDate(businessNow()),currency:'人民币',monthSeries:'',rows:[...adoptedRows,...(options?.budgetRows??[])],freight:'0',cm:existingIe?'0':'5',salePrice:'',outsourcingScope:'车缝',outsourcingUnitPrice:'5',imageAttachmentIds:[budgetImage]});
   await budget.save(designer,id,{expectedVersion:1,document:budgetDoc},randomUUID());await budget.publish(primary,id,2,randomUUID());
   const prepared=await budget.prepareSourcing(primary,id,2,attachments);
   const input={gender:prepared.gender,styleName:prepared.styleName,deliveryDate:'2026-12-10',estimatedCutPieceSendDate:'2026-11-01',daxingUnitPrice:prepared.daxingUnitPrice,attachmentIds:prepared.images.map(i=>i.attachmentId),lineItems:prepared.lineItems.map(({lineId,styleNo,alternateStyleNo,color,quantity})=>({lineId,styleNo,alternateStyleNo,color,quantity,factoryDeliveryDate:'2026-12-10'})),digitalBudget:{productionOrderId:id,budgetVersion:prepared.budgetVersion,orderVersion:prepared.orderVersion}};
   const key=randomUUID();await beforeCreate?.(input,key,primary);
   const created=await sourcingCommands.createCase(primary,input,key),caseId=created.value.sourcingCaseId;
   const prices=input.lineItems.map((_,index)=>({position:index+1,unitPrice:'5'}));
   if(created.value.status==='pending_ie_quote')await sourcingCommands.quoteIePrice(ie,caseId,{linePrices:prices},randomUUID());
   else if(!existingIe||created.value.status!=='pending_management_decision'||!created.value.ieQuote?.adoptedFromBudget)
    throw Error('TEST original sourcing needs an explicit IE input or an exact adopted original IE quote');
   await options?.beforeSelection?.(id,caseId);
   await sourcingCommands.recordManagementDecision(manager,caseId,{supplierId:supplier.supplierId,craftIds:[craft.craftId],linePrices:prices,cuttingProcess:options?.cuttingProcess??'in_house'},randomUUID());
   await sourcingCommands.decideOwner(owner,caseId,await seenSourcingOwnerDecision(sourcingCommands,owner,caseId,{decision:'approved'}),randomUUID());
   // The final customer/size prerequisites were established before final publication above.
   await bulk.dispatch(people['development-clerk']!,id,{expectedVersion:1,patternWorkerId:people['pattern-room-worker']!.actorId,deliverPattern:true},randomUUID());
   {const fabric=(await bulk.read(people.warehouse!,id)).fabric;if(!fabric?.usable)throw Error('TEST final instruction prerequisite must retain actual usable fabric');}
   const sheet=await bulk.read(primary,id);
   if(!options?.stopBeforeCompletion)for(const kind of ['纸样完成','唛架完成',...(sheet.preshrink==='无需预缩'?[]:['预缩完成' as const])] as const)await completeBulkRangeFixture(db,kind==='预缩完成'?people.warehouse!:people['pattern-room-worker']!,id,sheet.preparationId!,kind);
   return {id,caseId,sourceId:source.sourceId,preparationId:sheet.preparationId!,input,key,cutting:new CuttingService(db),primary};
  };
  const reworkReady=async(poCount=1,onWaitingForIe?:(id:string)=>Promise<void>)=>{
   const ready=await bulkReady('无',undefined,poCount),cuts=(await db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[ready.caseId])).rows;
   const cutter={...people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
   for(const cut of cuts)await ready.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:10,attachmentIds:[await image(cutter)]},randomUUID());
   const warehouse={...people.warehouse!,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
   const flow=new FactoryFlowService(db),currentFlow=await flow.read(root,ready.id),now=businessNow().toISOString(),day=beijingCalendarDate(businessNow());
   const sent=await flow.dispatch(warehouse,ready.id,{expectedRevision:currentFlow.revision,occurredAt:now,supplierId:supplier.supplierId,note:'TEST original physical dispatch before return'},randomUUID());
   const productionId=sent.currentProduction!.productionId,reports=new ProductionReportingService(db);
   for(let position=1;position<=cuts.length;position++)await reports.report(root,productionId,{position,businessDate:day,quantity:10},randomUUID());
   await reports.execute(root,productionId,'complete',{businessDate:day,confirmed:true},randomUUID());
   await reports.execute(root,productionId,'ship',{businessDate:day,confirmed:true},randomUUID());
   const receipt=await new ReceivingService(db,undefined,undefined,new ProductionClosureService(db)).create(warehouse,{cuttingOrderId:cuts[0]!.cutting_order_id,
    productionOrderId:productionId,factoryDecisionId:null,documentQuantity:10,actualQuantity:10,attachmentIds:[await image(warehouse)]},randomUUID());
   const qc={...people.qc!,authorizationCapability:'rework:initiate',authorizationCapabilities:['rework:initiate']};
   const initiation=new ReworkInitiationService(db,env.DINGTALK_CORP_ID),configuration=new ProcessConfigurationService(db),plan=new ProcessWorkerPlanService(db),work=new WorkReportingService(db);
   const draft=await initiation.createDraft(qc,{receivingBatchId:receipt.value.receivingBatchId,styleNo:ready.input.lineItems[0]!.styleNo!,orderQuantity:10,merchandiserUserId:people.merchandiser!.actorId,processingFactory:{type:'supplier',supplierId:supplier.supplierId},tailInspectionRequired:false,inspectionReport:completeInspectionReport(),problemPart:'袖口',problemDescription:'TEST native clock',reworkQuantity:10,attachmentIds:[await image(qc)]},randomUUID());
   const submitted=await initiation.submit(qc,draft.value.reworkOrderId,{expectedVersion:draft.value.version},randomUUID());
   const id=submitted.value.reworkOrderId,master={...root,authorizationCapability:'master_data:manage',authorizationCapabilities:['master_data:manage','access:admin']};
   const process=await access.createProcess(master,{processCode:`TEST${randomUUID().slice(0,8).toUpperCase()}`,processName:'TEST修补',pricingUnit:'piece',active:true,changeReason:'TEST native clock'});
   const tail={...people['tail-supervisor']!,authorizationCapability:'process:configure',authorizationCapabilities:['process:configure','work:assign']};
   const saved=await configuration.saveDraft(tail,id,{expectedOrderVersion:submitted.value.version,items:[{source:'catalog',processId:process.processId,executionKind:'worker',plannedQuantity:10,pricingUnit:'piece',unitPrice:1}]},randomUUID());
   const own=(await db.query('SELECT person_id FROM business_people WHERE app_user_id=$1',[people['worker-a']!.actorId])).rows[0].person_id;
   const temporary=(await access.createPerson(master,{personType:'temporary',displayName:'TEST临时工',aliases:[],reason:'TEST native batch capability groups'})).personId;
   const assign={...tail,authorizationCapability:'work:assign'};
   await plan.save(assign,id,{expectedOrderVersion:saved.value.orderVersion,configurationId:saved.value.configuration!.configurationId,expectedConfigurationVersion:saved.value.configuration!.configurationVersion,assignments:[{configurationItemId:saved.value.configuration!.items[0]!.configurationItemId,memberIds:[own,temporary]}]},randomUUID());
   const queued=await configuration.submit(tail,id,{expectedOrderVersion:saved.value.orderVersion,expectedConfigurationVersion:saved.value.configuration!.configurationVersion},randomUUID());
   await onWaitingForIe?.(id);
   const ie={...people.ie!,authorizationCapability:'process:review',authorizationCapabilities:['process:review']};
   const approved=await configuration.review(ie,id,{expectedOrderVersion:queued.value.orderVersion,expectedConfigurationVersion:queued.value.configuration!.configurationVersion,decision:'approved'},randomUUID());
   await plan.activateAfterIeApproval(id,approved.value.configuration!.configurationVersion,randomUUID());
   const state=await work.list(assign,id),worker={...people['worker-a']!,authorizationCapability:'work:report',authorizationCapabilities:['work:report','work:report_for_worker']};
   const validFrom=new Date(Date.now()-1000).toISOString(),validUntil=new Date(Date.now()+86400000).toISOString();
   await access.createDelegation({...root,authorizationCapability:'access:admin'}, {grantorUserId:tail.actorId,granteeUserId:worker.actorId,capability:'work:report_for_worker',scopeType:'global',validFrom,validUntil,reason:'TEST temporary worker proxy'});
   return {ready,id,work,state,worker,own,temporary,assign};
  };
  return {db,people,root,runtime,storage,attachments,contracts,sourcing,access,image,scene,advance,bulkReady,reworkReady,supplierId:supplier.supplierId,dispose};
 }catch(error){await dispose();throw error;}
}
