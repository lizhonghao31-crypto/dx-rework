import {quotationHistory} from '../helpers/quotation-history.js';
import {priorSizeRequest,priorSizeResult} from '../helpers/development-technical-fixture.js';
import {initialTailSubmission} from '../../apps/web/src/development-tail-form.js';
import {DevelopmentRouteService} from '../../apps/api/src/production-platform/development-route-service.js';
import {OrderTimeSettingsService} from '../../apps/api/src/production-platform/order-time-settings-service.js';
import {OrderTimeRequestService} from '../../apps/api/src/production-platform/order-time-request-service.js';
import {orderTimeNativeExecutor} from '../../apps/api/src/production-platform/order-time-native-commands.js';
import {historicalBoardPublicationFixture} from '../helpers/historical-board-publication-fixture.js';
import {boardSampleGate} from '../../apps/api/src/production-platform/development-board-sample-gate.js';
import {continuingNativeCraftTasks} from '../../apps/api/src/production-platform/development-board-craft-continuity.js';
import {nativeCraftWorkApproval} from '../../apps/api/src/production-platform/development-native-craft-handover.js';
import {taskResult} from '../helpers/development-task-result-fixture.js';
import {numberedDevelopmentSheetFixture} from '../helpers/numbered-development-document-fixture.js';
import {developmentNativeFacts} from '../../apps/api/src/production-platform/development-sla-evidence.js';
import {readDevelopmentOrderRush} from '../../apps/api/src/production-platform/development-order-rush.js';
import {receivedDevelopmentAccessories} from '../../apps/api/src/production-platform/development-accessory-receipts.js';
import {journeyTaskSummaries} from '../../apps/api/src/production-platform/journey-task-summary.js';
import {readSeriesPlanFacts} from '../../apps/api/src/production-platform/series-plan-facts.js';
import {execFileSync} from 'node:child_process';
import {technicalDocumentFingerprint} from '../../apps/api/src/production-platform/development-technical-repository.js';
import {readDevelopmentRevisionCommentBasis} from '../../apps/api/src/production-platform/development-revision-comment-basis.js';
import {QuotationConfirmationSchema} from '@dx-rework/contracts/digital-quotation';
import {calculateBudget} from '@dx-rework/contracts/digital-budget';
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import Fastify from 'fastify';
import PDFDocument from 'pdfkit';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {AttachmentService} from '../../apps/api/src/tools/attachments.js';
import {AcceptanceObjectStorage,registerAcceptanceStorageRoutes} from '../../apps/api/src/tools/acceptance-storage.js';
import {registerDevelopmentRoutes} from '../../apps/api/src/production-platform/development-routes.js';
import {ApplicationError} from '../../apps/api/src/platform/errors.js';
import {registerDevelopmentExecutionRoutes} from '../../apps/api/src/production-platform/development-execution-routes.js';
import {readDevelopmentRevisionPlan} from '../../apps/api/src/production-platform/development-round-plan.js';
import {DevelopmentRoundService} from '../../apps/api/src/production-platform/development-round-service.js';
import {activeOriginalBoardTasks} from '../../apps/api/src/production-platform/development-execution-read.js';
import {DigitalQuotationService} from '../../apps/api/src/production-platform/quotation-service.js';
import {AuxiliaryCatalogService} from '../../apps/api/src/access/auxiliary-catalog-service.js';
import {RootAuthority} from '../../apps/api/src/access/root-authority.js';
import {SlaConfigurationRepository} from '../../apps/api/src/production-platform/sla-configuration-repository.js';
import {developmentSlaPlan} from '../../apps/api/src/production-platform/development-sla-enrollment.js';
import {SlaOrderService} from '../../apps/api/src/production-platform/sla-order-service.js';
import {SlaCalculationService} from '../../apps/api/src/production-platform/sla-calculation-service.js';
import {ContextBusinessClock,businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {DigitalOrderCreateSchema,InitialCustomerOrderDraftSchema,beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import {randomUUID,createHash} from 'node:crypto';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {businessAnchorFixture} from '../helpers/business-anchor-fixture.js';
import {DigitalProductionIdentityService} from '../../apps/api/src/production-platform/identity-service.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {DevelopmentExecutionService} from '../../apps/api/src/production-platform/development-execution-service.js';
import {recordedPaperCut,type DevelopmentTechnicalService} from '../../apps/api/src/production-platform/development-technical-service.js';
import {completedCuttingBasis} from '../../apps/api/src/production-platform/development-cutting-basis.js';
import {createDigitalTaskAccess} from '../../apps/api/src/production-platform/task-access-repository.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {DigitalJourneyQuery} from '../../apps/api/src/production-platform/journey-query.js';
import {JourneyFactRepository} from '../../apps/api/src/production-platform/journey-fact-repository.js';
import {DevelopmentWorkspaceQuery} from '../../apps/api/src/production-platform/development-workspace-query.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {projectCockpitHome} from '../../apps/api/src/production-platform/journey-home-projection.js';
import {PatternRoomOrderService} from '../../apps/api/src/pattern-room/order-service.js';
import {PatternRoomPriceService} from '../../apps/api/src/pattern-room/price-service.js';
import {RootAwareTodoProjectionService} from '../../apps/api/src/todos/root-aware-projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {registerTodoRoutes} from '../../apps/api/src/todos/routes.js';
import {DigitalProductionNotificationService} from '../../apps/api/src/production-platform/notification-service.js';
import {CreateSupplierSchema,TodoListResponseSchema} from '@dx-rework/contracts';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {DevelopmentWorkspaceFilterSchema,PatternWorkspaceFilterSchema} from '@dx-rework/contracts/digital-development-workspace';
import {JourneyFilterSchema} from '@dx-rework/contracts/digital-production-journey';
import type {TechnicalArtifactBody,SaveTechnicalArtifact,RecordFinalComment} from '@dx-rework/contracts/digital-development-technical';
import {DEVELOPMENT_ARRANGEABLE_KINDS} from '@dx-rework/contracts/development-arrangement';
import {nativeTaskReadiness} from '../../apps/api/src/production-platform/task-readiness-facts.js';
import {ManagementReportingService} from '../../apps/api/src/reporting/management-reporting-service.js';
import {ReportQuerySchema} from '@dx-rework/contracts/reporting';
import {arrangementInput,arrangeTestRound} from '../helpers/development-arrangement-fixture.js';
import {developmentNativeRound} from '../../apps/api/src/production-platform/development-native-round.js';
import {developmentNativeRoute} from '../../apps/api/src/production-platform/development-native-route.js';
import {FixedTimelineAdoptionRepository} from '../../apps/api/src/production-platform/fixed-timeline-adoptions.js';
import {OrderTimePlanRepository} from '../../apps/api/src/production-platform/order-time-plan-repository.js';
import {approveFixtureCraftPrice,bindFixtureCraftApprover,submitFixtureCraftPrice} from '../helpers/secondary-craft-approval-fixture.js';

// This fixture exercises the real Acceptance business clock and original UAT
// initializer, so use the existing clock-test database rather than the CI app DB.
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe:describe.skip)('approved development technical evidence on complete native schema',()=>{
 let f:Awaited<ReturnType<typeof businessAnchorFixture>>,identity:DigitalProductionIdentityService,forms:DigitalDevelopmentService,execution:DevelopmentExecutionService,technical:DevelopmentTechnicalService,tasks:DigitalProductionTaskService;
 let native:PatternRoomOrderService;
 let category:{categoryId:string;priceVersion:number};
 const person=(key:string)=>f.people[key]??(()=>{throw Error(`Missing native fixture role ${key}`);})();
 beforeAll(async()=>{
  f=await businessAnchorFixture(url!);
  for(const p of Object.values(f.people)){
   const rows=(await f.db.query('SELECT DISTINCT c.capability FROM user_role_assignments a JOIN role_capabilities c USING(role_code) WHERE a.user_id=$1 AND a.revoked_at IS NULL',[p.actorId])).rows;
   p.authorizationCapabilities=[...new Set([...(p.authorizationCapabilities??[]),...rows.map(r=>r.capability as string)])];
  }
  native=new PatternRoomOrderService(f.db,new RootAwareTodoProjectionService(new TodoService(f.db)),{ordersEnabled:true});
  identity=new DigitalProductionIdentityService(f.db,true);forms=new DigitalDevelopmentService(f.db,true,native);
  execution=new DevelopmentExecutionService(f.db,true,native,'TEST-technical-preview-secret-not-live');technical=execution.technicalEvidenceService();tasks=new DigitalProductionTaskService(f.db);
  const prices=new PatternRoomPriceService(f.db),option=(await prices.options(f.root))[0]!;
  const quote=await prices.quote(f.root,'category',option.priceId),changed=await prices.change(f.root,'category',option.priceId,{version:quote.version,amount:'10.000',enabled:true,reason:'TEST isolated technical sample'},randomUUID());
  category={categoryId:changed.priceId,priceVersion:changed.version};
 });
 afterAll(async()=>{await f?.dispose();});
 const prepare=async(craft:'无'|'印花'|'印绣花'='无',options:{automatic?:boolean;missingPricingUnit?:boolean;missingAccessory?:boolean;twoMissingAccessories?:boolean;useClerk?:boolean;assignSewing?:boolean;withoutNative?:boolean;workbenchSheet?:boolean;catalogReferencePrice?:boolean;numberedPreorder?:boolean;washing?:'外洗';rush?:boolean}={})=>{
  const designer=person('sample-designer'),worker=person('pattern-room-worker'),materialId=randomUUID();
  if(options.numberedPreorder){
   const settings=await identity.orderNumberSettings(f.root);
   await identity.saveOrderNumberSettings(f.root,{...settings.values,expectedVersion:settings.version,designers:[{userId:designer.actorId,code:'LH'}]},randomUUID());
  }
  const created=options.numberedPreorder?await identity.reserveNumberedDraft(designer,{developmentType:'头版',temporaryStyleNo:null,
   numbering:{kind:'preorder',customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P04'}},randomUUID())
   :await identity.createSource(designer,{developmentType:'头版',designStyleNo:`TEST-TECH-${randomUUID()}`,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const sourceId=created.sourceId,photo=await f.image(designer);
  const document=DevelopmentDocumentSchema.parse({documentFormatVersion:2,sizeQuantities:[],template:'上衣',quantity:1,sampleSize:'',orderDate:null,returnDate:null,unit:'cm',sizes:[],measurements:[],...(options.rush===undefined?{}:{rush:options.rush}),
   interlining:'',placketInterlining:'',sewingThread:'',buttonholeThread:'',stitchDensity:'',washingIroning:'',packaging:'',formalSizes:'',casualSizes:'',mainLabel:false,mainLabelMethod:'',sizeLabel:false,careLabel:false,instructions:'TEST technical garment',craft,washing:options.washing??'免洗',
   materials:[{materialId,category:'主布',label:'主布',supplier:'TEST',name:'TEST棉布',width:'150',weight:'200',composition:'棉',consumption:'',color:'黑',specification:'TEST40支',quantity:'1',requiredThisRound:true,available:!options.numberedPreorder,expectedDate:null}],files:[{attachmentId:photo,kind:'款图'}]});
  if(craft==='印绣花'){
   document.craftSteps=[{craftKind:'printing',sequence:1},{craftKind:'embroidery',sequence:2}];
   document.craftOrderConfirmed=true;
  }
  const accessoryIds=(options.twoMissingAccessories?['纽扣','拉链']:options.missingAccessory?['纽扣']:[]).map(name=>{
   const materialId=randomUUID();
   document.materials.push({...document.materials[0]!,materialId,category:'辅料',label:`TEST必要${name}`,name,available:false,expectedDate:'2027-01-01'});
   return materialId;
  });
  const accessoryId=accessoryIds[0]??null;
  if(options.catalogReferencePrice){
   const material=document.materials.find(row=>row.materialId===accessoryId)!;
   const catalog=new AuxiliaryCatalogService(f.db,new RootAuthority(f.db,'anchor-test','uat-root'));
   const entry=await catalog.create(designer,{name:`TEST 参考辅料 ${randomUUID()}`,specification:material.specification,auxiliaryKind:'普通辅料',profile:{kind:'辅料',expense:'车缝辅料',units:{purchase:'件',stock:'件',usage:'件'},offers:[]},referencePricing:{amount:'99',unit:'件'}},randomUUID());
   material.name=entry.name;material.designerUsage='1';material.expense='车缝辅料';material.unitBasis=entry.profile!.units;material.quantityUnit='件';
   material.auxiliaryCatalog={id:entry.id,version:entry.version,referencePricing:entry.referencePricing??null};
  }
  if(options.automatic){document.quotationMode='automatic_v1';document.materials=document.materials.map(m=>({...m,pricingUnit:m.category==='辅料'?'件':options.missingPricingUnit?'':'米',unitPrice:m.category==='辅料'?'2':'20'}));}
  if(options.workbenchSheet)document.workbenchSheet={
   version:1,styleName:"TEST 新版无技术尺码",gender:"男装",boardType:"头版",brand:"",processingSelected:true,referenceNote:"",
   sewingRows:[{rowId:randomUUID(),color:"蓝",size:"",quantity:null}],
  };
  if(options.numberedPreorder&&'orderNumber'in created){
   document.workbenchSheet=numberedDevelopmentSheetFixture('TEST 预下单沿用技术资料',true);
   document.sizes=['M'];document.sizeQuantities=[1];document.sampleSize='M';
   const supplier='TEST 预下单技术资料供应商 '+randomUUID().slice(0,8);
   const supplierReference=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({
    supplierCode:'TEST-TP-'+randomUUID().slice(0,8).toUpperCase(),supplierName:supplier,supplierType:'fabric',changeReason:'TEST 预下单采用有效供应商目录',
   }));
   document.materials=document.materials.map(material=>({...material,supplier,supplierReference,unitPrice:material.unitPrice||'1',pricingUnit:material.pricingUnit||'米',quantityUnit:material.quantityUnit||'米'}));
   document.customerOrderDraft={withOrder:true,stage:'preorder',order:InitialCustomerOrderDraftSchema.parse({
    customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P04',requiresColorMatching:false,designStyleNo:created.orderNumber??'',temporaryStyleNo:null,primaryMerchandiserId:person('merchandiser').actorId,
    orderDate:'',contractDeliveryDate:null,lines:[{color:'',deliveryDate:null,sizes:[{size:'',quantity:''}]}]})};
  }
  const saved=await forms.save(designer,sourceId,{expectedVersion:0,document},randomUUID());
  if(options.numberedPreorder)await forms.publishPreorder(designer,sourceId,saved.version,randomUUID());
  if(options.withoutNative)await new DigitalDevelopmentService(f.db,true).publish(designer,sourceId,saved.version,randomUUID());
  else await forms.publish(designer,sourceId,saved.version,randomUUID(),category);
  const fixed=await execution.read(f.root,sourceId);
  if(!fixed.fixedCutting?.valid)await execution.configureFixedCutting(f.root,sourceId,{expectedVersion:fixed.fixedCutting?.version??0,assigneeId:worker.actorId,reason:'TEST fixed cutter'},randomUUID());
  const checkedState=await execution.read(f.root,sourceId),check=checkedState.tasks.find(t=>t.taskKind==='development_materials')!;
  const clerk=options.useClerk?person('development-clerk'):f.root;
  if(options.useClerk&&check.assigneeId!==clerk.actorId)await tasks.reassign(f.root,check.taskId,clerk.actorId,randomUUID());
  const items=[{materialId,physical:true,quantity:true,color:true,specification:true},...accessoryIds.map(materialId=>({materialId,physical:false,quantity:true,color:true,specification:true}))];
  const savedVerification=await execution.saveMaterials(clerk,sourceId,{taskId:check.taskId,expectedVersion:checkedState.materialVerification!.version,expectedDocumentVersion:checkedState.sheet.version,
   entries:items.map(item=>({...item,usage:'use',note:item.physical?'TEST真实使用':'TEST必要辅料待到，原规则允许先纸样裁板',confirmedWith:item.physical?'':'TEST设计师确认'})),note:'TEST actual clerk verification',result:'通过'},randomUUID());
  await execution.check(clerk,sourceId,{taskId:check.taskId,result:'通过',note:'TEST actual material verification',expectedVerificationVersion:savedVerification.version,items},randomUUID());
  const state=await execution.read(f.root,sourceId),arrangement=state.arrangement!;
  await execution.arrange(f.root,sourceId,{roundNumber:1,expectedDocumentVersion:state.sheet.version,expectedVersion:arrangement.version,management:'keep',managementReason:'',entries:arrangement.rows.filter(r=>(DEVELOPMENT_ARRANGEABLE_KINDS as readonly string[]).includes(r.kind)).map(r=>({kind:r.kind as typeof DEVELOPMENT_ARRANGEABLE_KINDS[number],assigneeId:r.kind==='development_sewing'&&options.assignSewing===false?null:r.editable&&r.requiredRole==='pattern_room_worker'?worker.actorId:r.editable&&r.requiredRole==='pattern_room_tail_inspector'?Object.values(f.people).find(p=>p.actorRoles.includes('pattern_room_tail_inspector'))!.actorId:r.assigneeId,expectedTask:r.taskId?{taskId:r.taskId,state:r.state!,assigneeId:r.assigneeId}:null,reason:'TEST explicit current worker'}))},randomUUID());
  const paper=(await execution.read(worker,sourceId)).tasks.find(t=>t.taskKind==='development_pattern')!;
  return {sourceId,materialId,accessoryId,accessoryIds,designer,worker,paper,checkTaskId:check.taskId,publishedAt:(await forms.read(f.root,sourceId)).publishedAt,documentVersion:(await forms.read(worker,sourceId)).version};
 };
 const plot=async(p:Awaited<ReturnType<typeof prepare>>,taskId=p.paper.taskId)=>{
  const bytes=Buffer.from('IN;SP1;PU0,0;PD100,100;PU;SP0;'),sha256=createHash('sha256').update(bytes).digest('hex');
  const intent=await f.attachments.createTechnicalPlotUploadIntent(p.worker,p.sourceId,taskId,{filename:'TEST-paper.plt',mimeType:'application/octet-stream',sizeBytes:bytes.length,sha256});
  await execution.recordUploadPurpose(p.worker,p.sourceId,intent.attachmentId,'纸样成果',taskId);
  await f.storage.writeImmutable(intent.objectKey,bytes,{mimeType:'application/octet-stream',sha256});
  await f.attachments.finalize(p.worker,intent.attachmentId);return intent.attachmentId;
 };
 const artifact=async(p:Awaited<ReturnType<typeof prepare>>,overrides:Partial<SaveTechnicalArtifact>={})=>{
  const body:TechnicalArtifactBody={pltAttachmentIds:[await plot(p,overrides.taskId)],consumptionRows:[{materialId:p.materialId,unit:'米',consumption:'1.250000'}],baseSizeTable:{unit:'cm',baseSize:'M',sizes:['M'],measurements:[{pointId:randomUUID(),name:'胸围',tolerance:'±1',method:'平量',values:['48']}],gradingNote:'TEST explicit grading note',templateRef:null},note:'TEST三件套',basedOnFinalComment:null};
  return technical.saveArtifact(p.worker,p.sourceId,{taskId:p.paper.taskId,expectedDocumentVersion:p.documentVersion,expectedVersion:0,scopeRef:'整款',action:'publish',body,...overrides},randomUUID());
 };
 const comment=(version=0,isFinal=true):RecordFinalComment=>({roundNumber:1,scopeRef:'整款',expectedVersion:version,isFinal,decision:'approved',text:'TEST客户最终批复',evidenceRefs:[],evidenceNote:'TEST客户邮件文字记录，非报价确认',occurredAt:null});

 const checkBoardTask=async(sourceId:string,taskId:string,group:string,visible=true)=>{
  const manager=person('pattern-room-supervisor');
  const sheet=await forms.readDocument(f.root,sourceId);
  const repo=new JourneyFactRepository(f.db),scope={kind:'source' as const,id:sourceId};
  await repo.buildOne(scope);
  // Other scenarios in this suite may still be queued. Require this order's own index to be current.
  const db=await f.db.connect();
  try{
   const {items}=await repo.readSelectionsWithClient(db,[scope],new Date().toISOString());
   expect([...items.values()].map(item=>item.status)).toEqual(['ready']);
  }finally{db.release();}
  for(const listReadMode of ['legacy','indexed'] as const){
   const workspace=new DevelopmentWorkspaceQuery(new DigitalJourneyQuery(f.db,{listReadMode}));
   const board=await workspace.pattern(manager,PatternWorkspaceFilterSchema.parse({scope:'all',search:sheet.designStyleNo}));
   expect(board.detailFailures,listReadMode).toBeUndefined();
   const cards=board.items.filter(item=>item.node.instanceId===taskId);
   expect(cards,listReadMode).toHaveLength(visible?1:0);
   expect(board.boardPreview?.filter(item=>item.node.instanceId===taskId),listReadMode).toHaveLength(visible?1:0);
   if(visible)expect(cards[0]).toMatchObject({sourceId,group,node:{current:true}});
  }
 };
 it('resolves every deferred preorder handoff before any company standard is published',async()=>{
  // A numbered preorder may be the first order. Never initialize the standard for this check.
  const required=[
   'development_materials','development_material_supply','development_material_recheck',
   'development_pattern','development_external_pattern','development_cutting','development_positioning',
   'development_craft_dispatch','development_printing','development_embroidery',
   'development_craft_confirmation','development_craft_clerk_receipt','development_sewing',
   'development_pre_wash_check','development_washing_dispatch','development_washing',
   'development_tail_check','development_confirmation','development_shipping','development_size_review',
   'development_patch','development_patch_tail_check','development_patch_confirmation',
  ];
  expect((await f.db.query('SELECT 1 FROM digital_sla_configurations')).rowCount).toBe(0);
  const missing=await f.db.query(`SELECT kind FROM unnest($1::text[]) AS required(kind)
    WHERE NOT EXISTS (SELECT FROM digital_production_deadline_policies p WHERE p.node_key=kind)
    ORDER BY kind`,[required]);
  expect(missing.rows.map(row=>row.kind)).toEqual([]);
 });
 it('keeps the original technical artifact and pre-wash route on a numbered preorder without adopting an SLA',async()=>{
  const p=await prepare('无',{numberedPreorder:true,useClerk:true,washing:'外洗'}),source={kind:'source' as const,id:p.sourceId};
  expect(p.paper).toMatchObject({state:'ready',dueAt:null,warningAt:null,slaHours:null,deadlineHint:'预下单暂不考核'});
  expect(await new DigitalProductionNotificationService(f.db).todo(p.worker,p.paper.taskId)).toMatchObject({dueAt:null,timing:{status:'not_assessed',reason:'预下单暂不考核'}});
  expect(await technical.read(p.worker,p.sourceId)).toMatchObject({enrolled:true,cycle:null});
  const published=await artifact(p);
  await execution.complete(p.worker,p.sourceId,{taskId:p.paper.taskId,attachmentIds:[],
   artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'},note:'TEST 原纸样三件套完成'},randomUUID());
  const workflow=await execution.read(f.root,p.sourceId);
  expect(workflow).toMatchObject({slaEnrolled:false,deferredTechnicalWorkflow:true});
  expect(workflow.technical.artifacts).toEqual(expect.arrayContaining([expect.objectContaining({artifactSetId:published.artifactSetId,version:published.version})]));
  const route=await developmentNativeRoute(f.db,p.sourceId,1);
  expect(route?.input.route?.map(position=>position.kind)).toEqual(['development_materials','development_pattern','development_cutting',
   'development_sewing','development_pre_wash_check','development_washing_dispatch','development_washing','development_tail_check','development_confirmation']);
  const cut=workflow.tasks.find(task=>task.taskKind==='development_cutting')!;
  await execution.complete(p.worker,p.sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST 原裁板完成'},randomUUID());
  const sewn=(await execution.read(p.worker,p.sourceId)).tasks.find(task=>task.taskKind==='development_sewing')!;
  const photo=await f.image(p.worker);
  await execution.recordUploadPurpose(p.worker,p.sourceId,photo,'车板成果',sewn.taskId);
  const routeAction={note:'TEST原工序',result:'通过' as const,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null};
  await execution.route(p.worker,p.sourceId,{...routeAction,taskId:sewn.taskId,attachmentIds:[photo]},randomUUID());
  const inspector=Object.values(f.people).find(actor=>actor.actorRoles.includes('pattern_room_tail_inspector'))!;
  const prewash=(await execution.read(inspector,p.sourceId)).tasks.find(task=>task.taskKind==='development_pre_wash_check')!;
  expect(prewash).toMatchObject({state:'ready',canExecute:true,dueAt:null,warningAt:null});
  await checkBoardTask(p.sourceId,prewash.taskId,'washing');
  await expect(execution.route(inspector,p.sourceId,{...routeAction,taskId:prewash.taskId},randomUUID()))
   .rejects.toMatchObject({statusCode:409,message:'请按本轮开发单的测量部位和尺码填写实际尺寸'});
  await execution.route(inspector,p.sourceId,{...routeAction,taskId:prewash.taskId,measurements:[{name:'胸围',values:['48']}]},randomUUID());
  const washed=await execution.read(inspector,p.sourceId);
  expect(washed.routeFacts.find(fact=>fact.taskId===prewash.taskId)).toMatchObject({kind:'洗前检查',payload:{
   inspection:{phase:'洗前',unit:'cm',sizes:['M'],measurements:[{name:'胸围',values:['48']}],artifactRef:{id:published.artifactSetId,version:published.version}}}});
  expect(await new FixedTimelineAdoptionRepository(f.db).existing(source,1)).toBeNull();
  expect(await developmentSlaPlan(f.db,p.sourceId)).toBeNull();
  expect(await new OrderTimePlanRepository(f.db).current(source)).toBeNull();
 });


 it('R05A preserves the completed positioning drawing through usage-only saves until original craft dispatch',async()=>{
  const p=await prepare('印绣花',{numberedPreorder:true,automatic:true,useClerk:true});
  const worker=p.worker,designer=p.designer;
  const data=()=>execution.read(f.root,p.sourceId);
  const task=async(kind:string,round=1)=>(await data()).tasks.filter(t=>t.taskKind===kind&&t.routeVersion===round).at(-1)!;
  expect(await developmentSlaPlan(f.db,p.sourceId)).toBeNull();
  const oldRoute=await developmentNativeRoute(f.db,p.sourceId,1);
  expect(oldRoute?.input.craftSteps?.map(step=>step.craftKind)).toEqual(['printing','embroidery']);
  const published=await artifact(p);
  await execution.complete(worker,p.sourceId,{taskId:p.paper.taskId,attachmentIds:[],
   artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'},note:'TEST PR2 原纸样'},randomUUID());
  await execution.complete(worker,p.sourceId,{taskId:(await task('development_cutting')).taskId,attachmentIds:[],note:'TEST PR2 原裁板'},randomUUID());
  const positioning=await task('development_positioning');
  await technical.completePosition(designer,p.sourceId,{taskId:positioning.taskId,artifactSetId:published.artifactSetId,artifactVersion:published.version,
   attachmentIds:[await taskResult(f.db,execution,designer,p.sourceId,positioning.taskId,'定位图')],note:'TEST PR2 原定位'},randomUUID());
  for(const version of [1,2]){
   const view=await technical.read(worker,p.sourceId);
   const usage=view.patternUsage!;
   const result=await technical.saveUsages(worker,p.sourceId,{roundNumber:1,documentVersion:p.documentVersion,
    artifactSetId:published.artifactSetId,artifactVersion:version,taskId:usage.taskId,expectedRevision:0,
    consumptionRows:usage.rows.map(row=>({materialId:row.materialId,unit:row.unit,consumption:version===1?'1.20':'1.15'}))},randomUUID());
   expect(result.version).toBe(version+1);
  }
  expect((await data()).tasks.filter(t=>t.taskKind==='development_positioning').map(t=>t.taskId)).toEqual([positioning.taskId]);
  await execution.route(designer,p.sourceId,{taskId:(await task('development_craft_dispatch')).taskId,result:'通过',note:'TEST 原定位图发工艺',
   craftExecution:'内部',nextAssigneeId:null,sentDate:null,trackingNo:null},randomUUID());
  expect((await task('development_printing')).state).toBe('ready');
 });

 async function verifyBoardCraftOrder(order:'工艺先办'|'板房先发'|'重报送审后复板'|'原首报待批先复板'){
  const p=await prepare('印绣花',{numberedPreorder:true,automatic:true,useClerk:true});
  const clerk=person('development-clerk'),worker=p.worker,designer=p.designer,resource={kind:'source' as const,id:p.sourceId};
  const data=()=>execution.read(f.root,p.sourceId);
  const task=async(kind:string,round=1)=>(await data()).tasks.filter(t=>t.taskKind===kind&&t.routeVersion===round).at(-1)!;
  expect(await developmentSlaPlan(f.db,p.sourceId)).toBeNull();
  const oldRoute=await developmentNativeRoute(f.db,p.sourceId,1);
  expect(oldRoute?.input.craftSteps?.map(step=>step.craftKind)).toEqual(['printing','embroidery']);
  const published=await artifact(p);
  await execution.complete(worker,p.sourceId,{taskId:p.paper.taskId,attachmentIds:[],
   artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'},note:'TEST PR2 原纸样'},randomUUID());
  await execution.complete(worker,p.sourceId,{taskId:(await task('development_cutting')).taskId,attachmentIds:[],note:'TEST PR2 原裁板'},randomUUID());
  const positioning=await task('development_positioning');
  await technical.completePosition(designer,p.sourceId,{taskId:positioning.taskId,artifactSetId:published.artifactSetId,artifactVersion:published.version,
   attachmentIds:[await taskResult(f.db,execution,designer,p.sourceId,positioning.taskId,'定位图')],note:'TEST PR2 原定位'},randomUUID());
  const q=new DigitalQuotationService(f.db,true),approver=await bindFixtureCraftApprover(f);
  const quote=await q.read(worker,resource);
  const pendingFirst=order==='原首报待批先复板',embroideryRow=quote.rows.find(row=>row.name==='绣花')!;
  await approveFixtureCraftPrice(q,worker,approver,resource,quote.rows.find(row=>row.name==='印花')!.rowId,'3');
  const firstQuoteEdition=pendingFirst?await submitFixtureCraftPrice(q,worker,resource,embroideryRow.rowId,'3'):null;
  if(!pendingFirst)await approveFixtureCraftPrice(q,worker,approver,resource,embroideryRow.rowId,'3');
  const route=async(actor:typeof worker,id:string,kind:'dispatch'|'work')=>execution.route(actor,p.sourceId,{
   taskId:id,result:'通过',note:'TEST PR2 原岗位',craftExecution:kind==='dispatch'?'内部':null,nextAssigneeId:null,sentDate:null,trackingNo:null,
   ...(kind==='work'?{attachmentIds:[await taskResult(f.db,execution,actor,p.sourceId,id,'工艺回样照片')]}:{})},randomUUID());
  await route(designer,(await task('development_craft_dispatch')).taskId,'dispatch');
  const first=await task('development_printing');
  await route(worker,first.taskId,'work');
  const firstReview=await task('development_craft_confirmation');
  const handling=async(id:string)=>(await execution.read(designer,p.sourceId)).craftHandling!.find(item=>item.reviewTaskId===id)!;
  const firstSample=await handling(firstReview.taskId);
  const confirm=async(id:string,version:number)=>{
   const sample=await handling(id);
   expect(sample?.canConfirm).toBe(true);
   return execution.confirmCraftSample(designer,p.sourceId,{taskId:id,stepId:sample.stepId,sampleFactId:sample.sampleFactId,expectedDocumentVersion:version},randomUUID());
  };
  const receive=async(id:string)=>{
   const sample=(await execution.read(clerk,p.sourceId)).craftHandling!.find(item=>item.receiptTaskId===id)!;
   expect(sample?.canReceive).toBe(true);
   const input={taskId:id,stepId:sample.stepId,sampleFactId:sample.sampleFactId,handoverFactId:sample.handoverFactId!,note:'TEST PR2 本人实收'},key=randomUUID();
   const saved=await execution.receiveCraftReworkSample(clerk,p.sourceId,input,key);
   expect(await execution.receiveCraftReworkSample(clerk,p.sourceId,input,key)).toEqual(saved);
   await expect(execution.receiveCraftReworkSample(clerk,p.sourceId,input,randomUUID())).rejects.toMatchObject({statusCode:409});
   return (await f.db.query("SELECT route_version FROM digital_development_route_facts WHERE kind='工艺文员实收' AND task_id=$1",[id])).rows;
  };
  const start=async(review:string,expectedDocumentVersion:number,priceChoice:'keep'|'requote'='keep')=>{
   const sample=await handling(review);
   return execution.startCraftRework(designer,p.sourceId,{stepId:sample.stepId,sampleFactId:sample.sampleFactId,reviewTaskId:review,
    action:'return',expectedDocumentVersion,priceChoice,problem:'TEST PR2 只重做本道'},randomUUID());
  };
  const submittedBeforeBoard=order==='重报送审后复板';
  const printingRow=quote.rows.find(item=>item.name==='印花')!;
  const replacement=order==='板房先发'||pendingFirst?null:await start(firstReview.taskId,p.documentVersion,submittedBeforeBoard?'requote':'keep');
  const edition=submittedBeforeBoard?await submitFixtureCraftPrice(q,worker,resource,printingRow.rowId,'4'):null;
  const originalReceipt=replacement?null:(await confirm(firstReview.taskId,p.documentVersion)).receiptTaskId;
  const originalBefore=await forms.read(designer,p.sourceId);
  const feedback=await technical.recordComment(designer,p.sourceId,{roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:false,
   decision:'changes_required',text:'TEST PR2 原客户评语仅复板房',evidenceRefs:[],evidenceNote:'TEST 客户实际要求',occurredAt:null},randomUUID());
  const board=await historicalBoardPublicationFixture(f.db,designer,p.sourceId,{basedOnRound:1,origin:'未达原要求',customerComment:'TEST PR2 原客户评语仅复板房',
    internalProblem:'',explanation:'TEST PR2 当前正式直发',categories:['其他'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板',
    document:originalBefore.document!,customerCommentRef:{sourceId:p.sourceId,roundNumber:1,scopeRef:'整款',commentId:feedback.commentId,version:feedback.version}});
  expect(board).toMatchObject({sourceId:p.sourceId,roundNumber:2});
  const newBoard=await developmentNativeRoute(f.db,p.sourceId,2),current=await forms.read(designer,p.sourceId);
  expect(newBoard?.input.route?.map(position=>position.kind)).toEqual(['development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation']);
  expect((await f.db.query('SELECT route_id,board_only,based_on_round FROM digital_development_rounds WHERE source_id=$1 AND round_number=2',[p.sourceId])).rows)
   .toEqual([{route_id:newBoard?.input.sourceVersions.routeRef,board_only:true,based_on_round:1}]);
  const pocket=await data();
  expect(pocket.activeCraftTaskIds).toContain(replacement?.taskId??originalReceipt);
  if(replacement){
   if(edition!==null){
    await expect(route(worker,replacement.taskId,'work')).rejects.toMatchObject({statusCode:409});
    const pending=await q.readSecondaryCraft(approver,resource,printingRow.rowId);
    expect(pending).toMatchObject({version:edition,state:'submitted',canDecide:true,target:{round:1,sourceVersion:p.documentVersion}});
    await q.writeSecondaryCraft(approver,resource,printingRow.rowId,'decision',{decision:'approved',expectedVersion:edition},randomUUID());
   }
   await route(worker,replacement.taskId,'work');
   const actual=(await data()).craftHandling!.find(item=>item.stepId===firstSample.stepId)!;
   expect(actual.sampleFactId).not.toBe(firstSample.sampleFactId);
   const sent=await confirm(actual.reviewTaskId!,current.version);
   expect(await receive(sent.receiptTaskId!)).toEqual([{route_version:1}]);
  }else{
   expect(await receive(originalReceipt!)).toEqual([{route_version:1}]);
  }
  const inherited=await execution.read(designer,p.sourceId);
  const originalReadback=inherited.craftHandling?.find(item=>item.stepId===firstSample.stepId);
  expect(originalReadback).toMatchObject({state:'received',canStart:true,photoIds:[expect.any(String)]});
  expect(inherited.activeCraftTaskIds??[]).not.toContain(originalReadback!.workTaskId);
  expect(inherited.inheritedCraftTaskIds??[]).toContain(originalReadback!.workTaskId);
  const next=await task('development_craft_dispatch');
  expect(next).toMatchObject({routeVersion:1,stepRef:oldRoute!.input.craftSteps![1]!.stepId,state:'ready'});
  await route(designer,next.taskId,'dispatch');
  const second=await task('development_embroidery');
  if(firstQuoteEdition!==null){
   await expect(route(worker,second.taskId,'work')).rejects.toMatchObject({statusCode:409});
   const waiting=await q.readSecondaryCraft(approver,resource,embroideryRow.rowId);
   expect(waiting).toMatchObject({version:firstQuoteEdition,state:'submitted',canDecide:true,target:{round:1,sourceVersion:p.documentVersion}});
   await q.writeSecondaryCraft(approver,resource,embroideryRow.rowId,'decision',{decision:'approved',expectedVersion:firstQuoteEdition},randomUUID());
   const checkDb=await f.db.connect();
   try{
    await checkDb.query('BEGIN');
    expect(await nativeCraftWorkApproval(checkDb,p.sourceId,second.taskId,1)).toMatchObject({managed:true,approval:{rowId:embroideryRow.rowId,revision:firstQuoteEdition,decisionId:expect.any(String)}});
    await checkDb.query('ROLLBACK');
   }finally{checkDb.release();}
  }
  await route(worker,second.taskId,'work');
  expect((await tasks.read(designer,second.taskId)).label).toContain('绣花');
  const secondReview=await task('development_craft_confirmation');
  if(order==='板房先发'){
   const newTry=await start(secondReview.taskId,current.version,'requote');
   expect((await tasks.read(worker,newTry.taskId)).label).toContain('绣花');
   await expect(route(worker,newTry.taskId,'work')).rejects.toMatchObject({statusCode:409});
   const row=quote.rows.find(item=>item.name==='绣花')!;
   await approveFixtureCraftPrice(q,worker,approver,resource,row.rowId,'4');
   await route(worker,newTry.taskId,'work');
  }
  const finalReview=await task('development_craft_confirmation');
  const sent=await confirm(finalReview.taskId,p.documentVersion);
  expect(await receive(sent.receiptTaskId!)).toEqual([{route_version:1}]);
  const downstream=await data();
  expect(downstream.tasks.filter(t=>t.taskKind==='development_sewing'||t.taskKind==='development_sewing_transfer')).toEqual([]);
  expect(downstream.tasks.some(t=>t.routeVersion===2&&t.taskKind==='development_pattern')).toBe(true);
  expect(downstream.tasks.filter(t=>t.routeVersion===2&&t.taskKind.startsWith('development_craft'))).toEqual([]);
  expect((await tasks.read(clerk,sent.receiptTaskId!)).label).toContain('绣花');
  expect(downstream.routeFacts.filter(item=>item.kind==='工艺文员实收').map(item=>item.routeVersion)).toEqual([1,1]);
  const finalQuote=await q.read(worker,resource);
  expect(finalQuote.rows.find(row=>row.name==='绣花')?.unitPrice).toBe(order==='板房先发'?'4':'3');
  expect(finalQuote.rows.find(row=>row.name==='印花')?.unitPrice).toBe(submittedBeforeBoard?'4':'3');
 }
 it.each(['工艺先办','重报送审后复板'] as const)('PR2 keeps the exact original craft after a previously published same-source board on a numbered preorder: %s',verifyBoardCraftOrder,120_000);
 it('PR2 keeps the exact original craft after a previously published same-source board on a numbered preorder: 板房先发',async()=>{
  await verifyBoardCraftOrder('板房先发');
 },120_000);
 it('PR2 keeps the pending first native approval tied to its original task through a historically published board revision',()=>verifyBoardCraftOrder('原首报待批先复板'),120_000);

 it('PR2 retains the exact unfinished positioning dependency of the original craft dispatch after a historically published board revision',async()=>{
  const p=await prepare('印花',{numberedPreorder:true,automatic:true,useClerk:true}),designer=p.designer,worker=p.worker;
  const published=await artifact(p);
  await execution.complete(worker,p.sourceId,{taskId:p.paper.taskId,attachmentIds:[],
   artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'},note:'TEST PR2 原轮纸样'},randomUUID());
  const cutting=(await execution.read(worker,p.sourceId)).tasks.find(t=>t.taskKind==='development_cutting')!;
  await execution.complete(worker,p.sourceId,{taskId:cutting.taskId,attachmentIds:[],note:'TEST PR2 原轮裁板'},randomUUID());
  const before=await execution.read(designer,p.sourceId);
  const positioning=before.tasks.find(t=>t.taskKind==='development_positioning')!;
  const dispatch=before.tasks.find(t=>t.taskKind==='development_craft_dispatch')!;
  expect(positioning).toMatchObject({state:'ready',canExecute:true,routeVersion:1});
  expect(dispatch).toMatchObject({state:'pending',canExecute:true,routeVersion:1});
  const originalLink=await f.db.query('SELECT 1 FROM digital_production_task_dependencies WHERE task_id=$1 AND predecessor_id=$2',[dispatch.taskId,positioning.taskId]);
  expect(originalLink.rowCount).toBe(1);
  const quoteService=new DigitalQuotationService(f.db,true),resource={kind:'source' as const,id:p.sourceId};
  const quoteRow=(await quoteService.read(worker,resource)).rows.find(row=>row.name==='印花')!;
  await approveFixtureCraftPrice(quoteService,worker,await bindFixtureCraftApprover(f),resource,quoteRow.rowId,'3');
  const comment=await technical.recordComment(designer,p.sourceId,{roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:false,
   decision:'changes_required',text:'TEST PR2 只改板房，原定位继续办理',evidenceRefs:[],evidenceNote:'TEST 原意见',occurredAt:null},randomUUID());
  expect(await historicalBoardPublicationFixture(f.db,designer,p.sourceId,{
    basedOnRound:1,origin:'未达原要求',customerComment:'TEST PR2 只改板房，原定位继续办理',internalProblem:'',explanation:'TEST 正式直发',
    categories:['其他'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板',document:before.sheet.document!,
    customerCommentRef:{sourceId:p.sourceId,roundNumber:1,scopeRef:'整款',commentId:comment.commentId,version:comment.version},
  })).toMatchObject({sourceId:p.sourceId,roundNumber:2});
  const after=await execution.read(designer,p.sourceId);
  expect(after.tasks.find(t=>t.taskId===positioning.taskId)).toMatchObject({state:'ready',routeVersion:1});
  expect(after.activeCraftTaskIds).toEqual(expect.arrayContaining([positioning.taskId,dispatch.taskId]));
  expect(after.tasks.filter(t=>t.taskKind==='development_positioning')).toHaveLength(1);
  const db=await f.db.connect();
  try{expect((await continuingNativeCraftTasks(db,p.sourceId,1)).map(t=>t.task_id)).toEqual(expect.arrayContaining([positioning.taskId,dispatch.taskId]));}
  finally{db.release();}
  const submit={taskId:dispatch.taskId,note:'TEST 本道实际发工艺',result:'通过' as const,craftExecution:'内部' as const,nextAssigneeId:null,sentDate:null,trackingNo:null};
  await expect(execution.route(designer,p.sourceId,submit,randomUUID())).rejects.toMatchObject({statusCode:409});
  const locationId=await taskResult(f.db,execution,designer,p.sourceId,positioning.taskId,'定位图');
  await technical.completePosition(designer,p.sourceId,{taskId:positioning.taskId,artifactSetId:published.artifactSetId,artifactVersion:published.version,
   attachmentIds:[locationId],note:'TEST 原轮真实定位'},randomUUID());
  expect((await tasks.read(designer,dispatch.taskId)).state).toBe('ready');
  await execution.route(designer,p.sourceId,submit,randomUUID());
  const handling=await execution.read(worker,p.sourceId),print=handling.tasks.find(t=>t.taskKind==='development_printing')!;
  expect(print).toMatchObject({routeVersion:1,state:'ready',canExecute:true});
  expect(handling.tasks.filter(t=>t.routeVersion===2&&['development_positioning','development_craft_dispatch','development_printing'].includes(t.taskKind))).toEqual([]);
  const photo=await taskResult(f.db,execution,worker,p.sourceId,print.taskId,'工艺回样照片');
  await execution.route(worker,p.sourceId,{...submit,taskId:print.taskId,craftExecution:null,attachmentIds:[photo]},randomUUID());
  const facts=(await execution.read(designer,p.sourceId)).routeFacts;
  expect(facts.filter(row=>['定位图确认','发工艺','工艺完成'].includes(row.kind)).map(row=>[row.kind,row.routeVersion]))
   .toEqual([['定位图确认',1],['发工艺',1],['工艺完成',1]]);
 },120_000);

 it('corrects only the commercial unit after real technical completion, preserving original work and frozen financial versions',async()=>{
  const p=await prepare('印花',{automatic:true,missingPricingUnit:true}),resource={kind:'source' as const,id:p.sourceId},quotes=new DigitalQuotationService(f.db,true),published=await artifact(p);
  await execution.complete(p.worker,p.sourceId,{taskId:p.paper.taskId,attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'},note:'TEST original paper completed before commercial correction'},randomUUID());
  const final=await technical.recordComment(p.designer,p.sourceId,comment(),randomUUID());
  expect(final.reviewTaskId).toBeNull();
  const sourceBefore=await forms.read(f.root,p.sourceId),technicalBefore=await technical.read(p.worker,p.sourceId);
  const tasksBefore=(await execution.read(f.root,p.sourceId)).tasks.map(({taskId,state,enteredAt,dueAt,completedAt})=>({taskId,state,enteredAt,dueAt,completedAt}));
  let q=await quotes.read(p.designer,resource);const ie=q.document!.rows.find(row=>row.name==='IE加工单价')!,craft=q.document!.rows.find(row=>row.name==='印花')!;
  q=await quotes.saveIePrice(person('ie'),resource,ie.rowId,{expectedVersion:q.version,unitPrice:'10'},randomUUID());
  const approver=await bindFixtureCraftApprover(f);
  await approveFixtureCraftPrice(quotes,p.worker,approver,resource,craft.rowId,'3');
  q=await quotes.read(p.designer,resource);
  await expect(quotes.saveIePrice(p.designer,resource,p.materialId,{expectedVersion:q.version,unitPrice:'22'},randomUUID())).rejects.toMatchObject({statusCode:403});
  // An existing privileged correction must still survive a unit-only change.
  await quotationHistory(f.db).prior(f.root,resource,p.materialId,{expectedVersion:q.version,unitPrice:'22'});
  q=await quotes.read(p.designer,resource);
  expect(q.rows.find(row=>row.rowId===p.materialId)).toMatchObject({unit:'',consumption:'',unitPrice:'22',canEditPricingUnit:true});
  await expect(quotes.correctPricingUnit(p.worker,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'米'},randomUUID())).rejects.toMatchObject({statusCode:403});
  await expect(quotes.correctPricingUnit(p.designer,resource,craft.rowId,{expectedVersion:q.version,pricingUnit:'米'},randomUUID())).rejects.toMatchObject({statusCode:409});
  const input={expectedVersion:q.version,pricingUnit:'米'},key=randomUUID();
  q=await quotes.correctPricingUnit(p.designer,resource,p.materialId,input,key);expect(q.complete).toBe(true);
  expect(q.rows.find(row=>row.rowId===p.materialId)).toMatchObject({unit:'米',consumption:'1.250000',unitPrice:'22',pricingUnitSource:{sourceUnit:'',version:q.version}});
  expect(calculateBudget(q.document!).cost).toBe('40.5');expect((await quotes.correctPricingUnit(p.designer,resource,p.materialId,input,key)).version).toBe(q.version);
  await expect(quotes.correctPricingUnit(p.designer,resource,p.materialId,{...input,pricingUnit:'码'},key)).rejects.toMatchObject({statusCode:409});
  expect((await f.db.query("SELECT count(*)::int AS count FROM audit_events WHERE action='quotation_material_unit_corrected' AND entity_id=$1",[q.quoteId])).rows[0].count).toBe(1);
  // Optional local exact-commit probe reads this real new-format sample and
  // writes another row through the selected rollback reader/writer. CI still
  // executes every business assertion without an external checkout dependency.
  if(process.env.QUOTATION_UNIT_COMPAT_PROBE){
   const schema=(await f.db.query('SELECT current_schema() AS schema')).rows[0].schema;
   const proof=JSON.parse(execFileSync('node_modules/.bin/tsx',[process.env.QUOTATION_UNIT_COMPAT_PROBE],{input:JSON.stringify({schema,designer:p.designer,ie:person('ie'),resource,materialId:p.materialId,ieId:ie.rowId}),encoding:'utf8',env:process.env}));
   expect(proof).toMatchObject({commit:'29bd292878db2bfd0c86cf7850bb4a43ad6fd2dd',readNewUnit:true,preservedAfterNativeDifferentRowWrite:true});console.log('QUOTATION_UNIT_ROLLBACK_PROOF='+JSON.stringify(proof));
   q=await quotes.read(p.designer,resource);q=await quotes.saveIePrice(person('ie'),resource,ie.rowId,{expectedVersion:q.version,unitPrice:'10'},randomUUID());
  }
  const sourceAfter=await forms.read(f.root,p.sourceId);expect(sourceAfter.document).toEqual(sourceBefore.document);expect(sourceAfter.version).toBe(sourceBefore.version);
  expect((await technical.read(p.worker,p.sourceId)).artifacts).toEqual(technicalBefore.artifacts);expect((await technical.read(p.worker,p.sourceId)).effective).toEqual(technicalBefore.effective);
  expect((await execution.read(f.root,p.sourceId)).tasks.map(({taskId,state,enteredAt,dueAt,completedAt})=>({taskId,state,enteredAt,dueAt,completedAt}))).toEqual(tasksBefore);
  const frozen=q.version;await quotes.confirm(p.designer,resource,QuotationConfirmationSchema.parse({expectedVersion:frozen,customerCode:'PD',customerConfirmedTotal:'50',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST real customer confirmation separate from commercial correction',workbenchPricing:{field:'customerUnitPrice',value:'50'},confirmedAt:businessNow().toISOString()}),randomUUID());
  const order=await identity.createOrder(p.designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:sourceAfter.designStyleNo,temporaryStyleNo:null,orderDate:'2026-10-20',lines:[{color:'黑',sizes:[{size:'M',quantity:10}],deliveryDate:'2027-03-01'}]}),randomUUID(),p.sourceId),budgets=new DigitalBudgetService(f.db,true),budgetBefore=await budgets.read(f.root,order.productionOrderId);
  q=await quotes.read(p.designer,resource);
  await expect(quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'码',unitPrice:'0'} as never,randomUUID())).rejects.toThrow();
  q=await quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'码'},randomUUID());
  expect(q.complete).toBe(false);expect(q.rows.find(row=>row.rowId===p.materialId)).toMatchObject({unit:'码',unitPrice:'22',consumption:''});
  expect(q.rows.filter(row=>row.rowId!==p.materialId).map(row=>row.unitPrice)).toEqual(['10','3']);
  q=await quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'米'},randomUUID());
  expect(q.rows.find(row=>row.rowId===p.materialId)).toMatchObject({unit:'米',unitPrice:'22',consumption:'1.250000'});
  q=await quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'米'},randomUUID());expect(q.rows.find(row=>row.rowId===p.materialId)?.consumption).toBe('1.250000');
  expect((await quotes.read(p.designer,resource,undefined,frozen)).document!.rows.find(row=>row.rowId===p.materialId)).toMatchObject({unit:'米',consumption:'1.250000',unitPrice:'22'});
  expect((await budgets.read(f.root,order.productionOrderId)).document).toEqual(budgetBefore.document);
 });


 for(const hasArtifact of [false,true])it(`R05C corrects only the pricing unit and adopts matching paper usage (formal=${hasArtifact})`,async()=>{
  const p=await prepare('无',{automatic:true,missingPricingUnit:true}),resource={kind:'source' as const,id:p.sourceId},quotes=new DigitalQuotationService(f.db,true),published=hasArtifact?await artifact(p):null;
  let q=await quotes.read(p.designer,resource);const ie=q.document!.rows.find(row=>row.name==='IE加工单价')!;
  const before=q.version;
  await expect(quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:before,pricingUnit:'米',consumption:'2'} as never,randomUUID())).rejects.toThrow();
  expect((await quotes.read(p.designer,resource)).version).toBe(before);
  q=await quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:before,pricingUnit:'米'},randomUUID());
  expect(q.rows.find(row=>row.rowId===p.materialId)).toMatchObject({unit:'米',unitPrice:'20',consumption:published?'1.250000':''});
  await expect(quotes.saveIePrice(person('ie'),resource,ie.rowId,{expectedVersion:before,unitPrice:'10'},randomUUID())).rejects.toMatchObject({statusCode:409});
  if(process.env.QUOTATION_UNIT_COMPAT_PROBE){
   const schema=(await f.db.query('SELECT current_schema() AS schema')).rows[0].schema;
   const proof=JSON.parse(execFileSync('node_modules/.bin/tsx',[process.env.QUOTATION_UNIT_COMPAT_PROBE],{input:JSON.stringify({schema,designer:p.designer,ie:person('ie'),resource,materialId:p.materialId,ieId:ie.rowId,expectedConsumption:published?'1.250000':'',expectedPrice:'20'}),encoding:'utf8',env:process.env}));
   expect(proof).toMatchObject({commit:'29bd292878db2bfd0c86cf7850bb4a43ad6fd2dd',readNewUnit:true,preservedAfterNativeDifferentRowWrite:true});console.log('QUOTATION_UNIT_MANUAL_ROLLBACK_PROOF='+JSON.stringify(proof));q=await quotes.read(p.designer,resource);
  }
  q=await quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'码'},randomUUID());
  expect(q.rows.find(row=>row.rowId===p.materialId)).toMatchObject({consumption:'',consumptionSource:null});
  await expect(quotes.correctPricingUnit(f.root,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'米',consumption:'3'} as never,randomUUID())).rejects.toThrow();
  q=await quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'米'},randomUUID());
  expect(q.rows.find(row=>row.rowId===p.materialId)?.consumption).toBe(published?'1.250000':'');
 });

 it('serializes commercial unit correction and denies foreign or revoked designers without adopting another unit',async()=>{
  const p=await prepare('无',{automatic:true,missingPricingUnit:true}),quotes=new DigitalQuotationService(f.db,true),resource={kind:'source' as const,id:p.sourceId};await artifact(p);
  let q=await quotes.read(p.designer,resource);const version=q.version;
  const attempts=await Promise.allSettled(['米','码'].map(pricingUnit=>quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:version,pricingUnit},randomUUID())));
  expect(attempts.filter(result=>result.status==='fulfilled')).toHaveLength(1);expect(attempts.find(result=>result.status==='rejected')).toMatchObject({reason:{statusCode:409}});
  q=await quotes.read(p.designer,resource);expect(q.version).toBe(version+1);
  await expect(quotes.correctPricingUnit(person('worker-a'),resource,p.materialId,{expectedVersion:q.version,pricingUnit:'米'},randomUUID())).rejects.toMatchObject({statusCode:404});
  await f.db.query("UPDATE identity_mappings SET employed=false WHERE user_id=$1",[p.designer.actorId]);
  try{await expect(quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:q.version,pricingUnit:'米'},randomUUID())).rejects.toMatchObject({statusCode:404});}finally{await f.db.query('UPDATE identity_mappings SET employed=true WHERE user_id=$1',[p.designer.actorId]);}
  expect((await quotes.read(p.designer,resource)).version).toBe(q.version);
 });

 it('PR03 assembles exact native materials, formal consumption, IE and assigned craft; freezes confirmed budgets across later source changes',async()=>{
  const p=await prepare('印花',{automatic:true,missingAccessory:true,catalogReferencePrice:true}),resource={kind:'source' as const,id:p.sourceId},quotes=new DigitalQuotationService(f.db,true);
  let q=await quotes.read(p.designer,resource);
  expect(q.automatic).toBe(true);expect(q.complete).toBe(false);
  expect(q.document!.rows).toHaveLength(4);
  const ie=q.document!.rows.find(r=>r.name==='IE加工单价')!,craft=q.document!.rows.find(r=>r.name==='印花')!;
  const own=await quotes.read(p.worker,resource);expect(own.document).toBeNull();expect(own.rows.find(r=>r.rowId===p.materialId)!.unitPrice).toBeNull();
  expect(own.rows.find(r=>r.rowId===craft.rowId)).toMatchObject({canEditPrice:false,secondaryCraftEntry:true});
  const technicalDocument=(await forms.read(p.worker,p.sourceId)).document!;
  expect(technicalDocument.materials.every(m=>m.unitPrice===undefined)).toBe(true);
  const adopted=(await forms.read(p.designer,p.sourceId)).document!.materials.find(row=>row.materialId===p.accessoryId)!;
  expect(adopted).toMatchObject({unitPrice:'2',auxiliaryCatalog:{referencePricing:{amount:'99',unit:'件'}}});
  expect(technicalDocument.materials.find(row=>row.materialId===p.accessoryId)?.auxiliaryCatalog).toEqual({id:adopted.auxiliaryCatalog!.id,version:adopted.auxiliaryCatalog!.version});
  q=await quotationHistory(f.db).prior(p.worker,resource,p.materialId,{expectedVersion:q.version,consumption:'1.5'});
  expect(q.rows.find(r=>r.rowId===p.accessoryId)?.consumptionSource?.kind).toBe('designer_usage');
  q=await quotes.saveIePrice(person('ie'),resource,ie.rowId,{expectedVersion:q.version,unitPrice:'10'},randomUUID());
  const approver=await bindFixtureCraftApprover(f);
  await approveFixtureCraftPrice(quotes,p.worker,approver,resource,craft.rowId,'3');
  q=await quotes.read(p.designer,resource);expect(q.complete).toBe(true);expect(calculateBudget(q.document!).cost).toBe('45');
  expect(q.workbenchReadiness).toMatchObject({canConfirm:false,canMeasure:false,reasons:expect.arrayContaining(['待正式纸样技术成果'])});
  expect(await quotes.workbenchPreview(p.designer,resource)).toMatchObject({readiness:q.workbenchReadiness});
  expect(q.rows.find(row=>row.rowId===craft.rowId)).toMatchObject({technicalUsage:'not_applicable'});
  expect(q.rows.find(row=>row.rowId===ie.rowId)).toMatchObject({technicalUsage:'not_applicable'});
  expect(q.rows.find(row=>row.rowId===p.materialId)).toMatchObject({technicalUsage:'required'});
  await expect(quotes.saveIePrice(person('ie'),resource,ie.rowId,{expectedVersion:q.version,consumption:'2'} as never,randomUUID())).rejects.toThrow();
  const terms={customerCode:'PD',customerConfirmedTotal:'45',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:'TEST independently confirmed 45, not assumed from cost',workbenchPricing:{field:'customerUnitPrice',value:'45'},confirmedAt:businessNow().toISOString()};
  await expect(quotes.confirm(p.designer,resource,QuotationConfirmationSchema.parse({...terms,expectedVersion:q.version}),randomUUID())).rejects.toMatchObject({statusCode:409});
  const body:TechnicalArtifactBody={pltAttachmentIds:[await plot(p)],consumptionRows:[{materialId:p.materialId,unit:'米',consumption:'1.5'}],baseSizeTable:{unit:'cm',baseSize:'M',sizes:['M'],measurements:[{pointId:randomUUID(),name:'胸围',tolerance:'±1',method:'平量',values:['48']}],gradingNote:'TEST current independently published technical basis',templateRef:null},note:'TEST actual confirmed technical version',basedOnFinalComment:null};
  await expect(artifact(p,{body:{...body,consumptionRows:[...body.consumptionRows,{materialId:p.accessoryId!,unit:'件',consumption:'1'}]}})).rejects.toThrow('纸样只登记本轮面料');
  const originalArtifact=await artifact(p,{body});
  q=await quotes.read(p.designer,resource);expect(calculateBudget(q.document!).cost).toBe('45');
  expect(q.workbenchReadiness).toEqual({canConfirm:true,canMeasure:true,reasons:[]});
  // An open return from before material-price entry was retired remains an
  // audit record. An actual IE price review on the same draft must still block.
  const retired=randomUUID(),reason='TEST 旧辅料价格退回';
  await f.db.query(`INSERT INTO digital_quotation_line_reviews
   (review_id,quote_id,round_number,row_id,field,return_quote_version,reason,return_actor,return_at,recipient_id)
   VALUES ($1,$2,1,$3,'unitPrice',$4,$5,$6,CURRENT_TIMESTAMP,$6)`,
   [retired,q.quoteId,p.accessoryId,q.version,reason,p.designer.actorId]);
  expect((await quotes.workbenchPreview(p.designer,resource)).readiness.canConfirm).toBe(true);
  const review={action:'return',rowId:p.accessoryId!,field:'unitPrice',expectedRound:1,expectedFieldVersion:null,reason} as const;
  await expect(quotes.reviewWorkbenchLine(p.designer,resource,review,randomUUID())).rejects.toMatchObject({statusCode:409});
  const currentIe=async()=>Number((await f.db.query("SELECT price_sources->$2::text->>'version' AS v FROM digital_quotation_documents WHERE quote_id=$1",[q.quoteId,ie.rowId])).rows[0].v);
  await quotes.reviewWorkbenchLine(p.designer,resource,{...review,rowId:ie.rowId,expectedFieldVersion:await currentIe(),reason:'TEST 核对 IE'},randomUUID());
  const pending=await quotes.workbenchPreview(p.designer,resource);
  expect(pending.reviews.map(r=>r.rowId)).toEqual([ie.rowId]);
  expect(pending.readiness.canConfirm).toBe(false);
  await expect(quotes.confirm(p.designer,resource,QuotationConfirmationSchema.parse({...terms,expectedVersion:q.version}),randomUUID())).rejects.toMatchObject({statusCode:409});
  await quotes.saveIePrice(person('ie'),resource,ie.rowId,{expectedVersion:q.version,unitPrice:'10'},randomUUID());
  const active={reviewId:pending.reviews[0]!.reviewId,expectedFieldVersion:await currentIe()};
  await quotes.reviewWorkbenchLine(person('ie'),resource,{...active,action:'resubmit'},randomUUID());
  await quotes.reviewWorkbenchLine(p.designer,resource,{...active,action:'resolve'},randomUUID());
  q=await quotes.read(p.designer,resource);
  expect(q.workbenchReadiness?.canConfirm).toBe(true);
  const confirmation=QuotationConfirmationSchema.parse({...terms,expectedVersion:q.version});
  const confirmedVersion=q.version;
  const simultaneous=await Promise.allSettled([quotes.confirm(p.designer,resource,confirmation,randomUUID()),quotes.confirm(p.designer,resource,confirmation,randomUUID())]);
  expect(simultaneous.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect((await f.db.query('SELECT version FROM digital_quotation_versions WHERE quote_id=$1',[q.quoteId])).rows).toHaveLength(1);
  expect((await f.db.query('SELECT reason,resolve_at,resubmit_at FROM digital_quotation_line_reviews WHERE review_id=$1',[retired])).rows)
   .toEqual([{reason,resolve_at:null,resubmit_at:null}]);
  const order=await identity.createOrder(p.designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:(await forms.read(p.designer,p.sourceId)).designStyleNo,temporaryStyleNo:null,orderDate:'2026-10-20',lines:[{color:'黑',sizes:[{size:'M',quantity:10}],deliveryDate:'2027-03-01'}]}),randomUUID(),p.sourceId);
  const budgets=new DigitalBudgetService(f.db,true),originalBudget=await budgets.read(f.root,order.productionOrderId);
  expect(originalBudget).toMatchObject({document:null,version:0,canSubmitSourcing:false});
  expect(calculateBudget((await quotes.read(p.designer,resource,undefined,confirmedVersion)).document!).cost).toBe('45');
  q=await quotes.read(p.designer,resource);const priceKey=randomUUID(),priceInput={expectedVersion:q.version,unitPrice:'22'};
  await expect(quotes.saveIePrice(p.designer,resource,p.materialId,priceInput,priceKey)).rejects.toMatchObject({statusCode:403});
  await expect(quotes.saveIePrice(p.designer,{kind:'order',id:order.productionOrderId},p.accessoryId!,priceInput,randomUUID())).rejects.toMatchObject({statusCode:403});
  q=await quotationHistory(f.db).prior(f.root,resource,p.materialId,priceInput);
  const version=q.version;expect(calculateBudget(q.document!).cost).toBe('48');
  await expect(quotes.saveIePrice(f.root,resource,p.materialId,priceInput,priceKey)).rejects.toMatchObject({statusCode:403});expect((await quotes.read(p.designer,resource)).version).toBe(version);
  await expect(quotes.confirm(p.designer,resource,{...confirmation,expectedVersion:confirmedVersion},randomUUID())).rejects.toMatchObject({statusCode:409});
  await artifact(p,{expectedVersion:originalArtifact.version,body:{...body,pltAttachmentIds:[await plot(p)],
   consumptionRows:[{materialId:p.materialId,unit:'米',consumption:'1.6'}],note:'TEST new source version'}});
  q=await quotes.read(p.designer,resource);expect(calculateBudget(q.document!).cost).toBe('50.2');
  await approveFixtureCraftPrice(quotes,p.worker,approver,resource,craft.rowId,'5');
  q=await quotes.read(p.designer,resource);expect(calculateBudget(q.document!).cost).toBe('52.2');
  const preserved=await quotes.read(p.designer,resource,undefined,confirmedVersion);expect(calculateBudget(preserved.document!).cost).toBe('45');
  expect((await budgets.read(f.root,order.productionOrderId)).document).toEqual(originalBudget.document);
  await submitFixtureCraftPrice(quotes,p.worker,resource,craft.rowId,'');
  q=await quotes.read(p.designer,resource);
  expect(q.craftApprovalState).toBe('waiting');
  await expect(quotes.confirm(p.designer,resource,{...confirmation,expectedVersion:q.version},randomUUID())).rejects.toMatchObject({statusCode:409});
  await approveFixtureCraftPrice(quotes,p.worker,approver,resource,craft.rowId,'0');
  q=await quotes.read(p.designer,resource);expect(q.complete).toBe(true);expect(calculateBudget(q.document!).cost).toBe('47.2');
  const before=q.version;await quotes.read(p.designer,resource);expect((await quotes.read(p.designer,resource)).version).toBe(before);
 });

 it('B3 keeps a legacy published accessory through fabric-only corrections without accepting user accessory edits',async()=>{
  const p=await prepare('无',{automatic:true,missingAccessory:true});
  const quotes=new DigitalQuotationService(f.db,true),resource={kind:'source' as const,id:p.sourceId};
  const published=await artifact(p);
  const old={materialId:p.accessoryId!,unit:'件',consumption:'3'};
  // The prior release allowed a technical accessory. Seed only this old
  // immutable version, then use the original services for all subsequent actions.
  await f.db.query(`INSERT INTO digital_development_artifact_versions
   (artifact_set_id,version,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,body,created_by,created_at)
   SELECT artifact_set_id,2,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,
    jsonb_set(body,'{consumptionRows}',(body->'consumptionRows')||$2::jsonb),created_by,created_at
   FROM digital_development_artifact_versions WHERE artifact_set_id=$1 AND version=1`,[published.artifactSetId,JSON.stringify([old])]);
  await f.db.query('UPDATE digital_development_artifact_heads SET current_version=2,published_version=2 WHERE artifact_set_id=$1',[published.artifactSetId]);
  const republished=await artifact(p,{expectedVersion:2});
  expect(republished.version).toBe(3);
  await execution.complete(p.worker,p.sourceId,{taskId:p.paper.taskId,attachmentIds:[],note:'TEST 原纸样',
   artifactRef:{id:published.artifactSetId,version:3,scopeRef:'整款'}},randomUUID());
  const state=await technical.read(p.worker,p.sourceId),usage=state.patternUsage!;
  expect(usage.rows.map(r=>r.materialId)).toEqual([p.materialId]);
  const input={roundNumber:1,documentVersion:p.documentVersion,artifactSetId:published.artifactSetId,artifactVersion:3,
   taskId:usage.taskId,expectedRevision:0,consumptionRows:[{materialId:p.materialId,unit:'米',consumption:'1.60'}]};
  await expect(technical.saveUsages(p.worker,p.sourceId,{...input,consumptionRows:[...input.consumptionRows,{...old,consumption:'9'}]},randomUUID())).rejects.toMatchObject({statusCode:409});
  const saved=await technical.saveUsages(p.worker,p.sourceId,input,randomUUID());
  expect(saved.version).toBe(4);
  const after=await technical.read(p.worker,p.sourceId);
  for(const v of [2,3,4])expect(after.artifacts.find(a=>a.version===v)?.body.consumptionRows).toContainEqual(old);
  const q=await quotes.read(p.designer,resource);
  expect(q.costSheet).toBeUndefined();
  expect(q.document!.rows.find(r=>r.rowId===p.accessoryId)?.consumption).toBe('3');
  expect(q.document!.rows.find(r=>r.rowId===p.materialId)?.consumption).toBe('1.60');
 });

 it('PR03 rejects cross-source/stale inputs, withdraws superseded formal consumption and keeps unpublished artifact drafts out',async()=>{
  const p=await prepare('无',{automatic:true}),resource={kind:'source' as const,id:p.sourceId},quotes=new DigitalQuotationService(f.db,true);
  const v1=await artifact(p);let q=await quotes.read(p.designer,resource);
  expect(q.document!.rows.find(r=>r.rowId===p.materialId)!.consumption).toBe('1.250000');
  const price=q.version;
  const body:TechnicalArtifactBody={pltAttachmentIds:[await plot(p)],consumptionRows:[{materialId:p.materialId,unit:'码',consumption:'1.25'}],baseSizeTable:{unit:'cm',baseSize:'M',sizes:['M'],measurements:[{pointId:randomUUID(),name:'胸围',tolerance:'±1',method:'平量',values:['48']}],gradingNote:'TEST',templateRef:null},note:'TEST consumption withdrawn',basedOnFinalComment:null};
  await artifact(p,{expectedVersion:v1.version,action:'save',body});
  expect((await quotes.read(p.designer,resource)).version).toBe(price);
  await artifact(p,{expectedVersion:v1.version+1,body});q=await quotes.read(p.designer,resource);
  expect(q.document!.rows.find(r=>r.rowId===p.materialId)!.consumption).toBe('');expect(q.complete).toBe(false);
  await expect(quotes.correctPricingUnit(p.designer,resource,p.materialId,{expectedVersion:price,pricingUnit:'码'},randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(quotes.saveIePrice(person('ie'),resource,p.materialId,{expectedVersion:q.version,unitPrice:'1'},randomUUID())).rejects.toMatchObject({statusCode:404});
  await expect(quotes.saveIePrice(person('ie'),resource,randomUUID(),{expectedVersion:q.version,unitPrice:'1'},randomUUID())).rejects.toMatchObject({statusCode:404});
  expect((await quotes.read(p.designer,resource)).version).toBe(q.version);
  const other=await prepare('无',{automatic:true});
  await expect(quotes.correctPricingUnit(p.designer,resource,other.materialId,{expectedVersion:q.version,pricingUnit:'码'},randomUUID())).rejects.toMatchObject({statusCode:404});
 });

 it('PR03 follows saved source price/reordering/withdrawal exactly once, without matching by name',async()=>{
  const p=await prepare('无',{automatic:true,missingAccessory:true}),original=(await forms.read(p.designer,p.sourceId)).document!;
  const source=await identity.createSource(p.designer,{developmentType:'头版',designStyleNo:'TEST-QUOTE-SOURCE-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},quotes=new DigitalQuotationService(f.db,true);
  let saved=await forms.save(p.designer,source.sourceId,{expectedVersion:0,document:{...original,orderDate:null,files:[]}},randomUUID());
  let q=await quotes.read(p.designer,resource);
  q=await quotationHistory(f.db).seed(p.designer,resource,{expectedVersion:q.version,document:q.document!,assignments:q.assignments.map(a=>a.priceRole==='ie_reviewer'?a:{...a,technicalAssigneeId:p.worker.actorId})});
  q=await quotationHistory(f.db).prior(p.worker,resource,p.materialId,{expectedVersion:q.version,consumption:'1.5'});
  q=await quotationHistory(f.db).prior(p.worker,resource,p.accessoryId!,{expectedVersion:q.version,consumption:'1'});
  const ie=q.rows.find(r=>r.assignment.priceRole==='ie_reviewer')??(await quotes.read(p.designer,resource)).rows.find(r=>r.assignment.priceRole==='ie_reviewer')!;
  q=await quotes.saveIePrice(person('ie'),resource,ie.rowId,{expectedVersion:q.version,unitPrice:'10'},randomUUID());
  const before=await quotes.read(p.designer,resource);expect(calculateBudget(before.document!).cost).toBe('42');
  const current=(await forms.read(p.designer,source.sourceId)).document!,key=randomUUID();
  const changed={expectedVersion:saved.version,document:{...current,materials:[...current.materials].reverse().map(m=>m.materialId===p.materialId?{...m,unitPrice:'22'}:m)}};
  saved=await forms.save(p.designer,source.sourceId,changed,key);q=await quotes.read(p.designer,resource);
  expect(calculateBudget(q.document!).cost).toBe('45');expect(q.document!.rows.find(r=>r.rowId===p.materialId)!.consumption).toBe('1.5');
  const version=q.version;await forms.save(p.designer,source.sourceId,changed,key);expect((await quotes.read(p.designer,resource)).version).toBe(version);
  await expect(forms.save(p.designer,source.sourceId,{...changed,expectedVersion:saved.version-1},randomUUID())).rejects.toMatchObject({statusCode:409});
  saved=await forms.save(p.designer,source.sourceId,{expectedVersion:saved.version,document:{...changed.document,materials:changed.document.materials.map(m=>m.materialId===p.materialId?{...m,unitPrice:''}:m)}},randomUUID());
  q=await quotes.read(p.designer,resource);expect(q.complete).toBe(false);expect(q.document!.rows.find(r=>r.rowId===p.materialId)!.unitPrice).toBe('');
  await forms.save(p.designer,source.sourceId,{expectedVersion:saved.version,document:{...changed.document,materials:changed.document.materials.map(m=>m.materialId===p.materialId?{...m,unitPrice:'0'}:m)}},randomUUID());
  q=await quotes.read(p.designer,resource);expect(q.complete).toBe(true);expect(calculateBudget(q.document!).cost).toBe('12');
 });

 it('quotation dependencies preserve unrelated prices and consumption across legacy upgrade, craft additions/removals and quantity edits',async()=>{
  const p=await prepare('无',{automatic:true}),original=(await forms.read(p.designer,p.sourceId)).document!;
  const source=await identity.createSource(p.designer,{developmentType:'头版',designStyleNo:'TEST-QUOTE-DEPS-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const resource={kind:'source' as const,id:source.sourceId},quotes=new DigitalQuotationService(f.db,true);
  let document={...original,orderDate:null,files:[]},saved=await forms.save(p.designer,source.sourceId,{expectedVersion:0,document},randomUUID());
  let q=await quotes.read(p.designer,resource);
  q=await quotationHistory(f.db).seed(p.designer,resource,{expectedVersion:q.version,document:q.document!,assignments:q.assignments.map(a=>a.priceRole==='ie_reviewer'?a:{...a,technicalAssigneeId:p.worker.actorId})});
  q=await quotationHistory(f.db).prior(p.worker,resource,p.materialId,{expectedVersion:q.version,consumption:'1.5'});
  q=await quotes.read(p.designer,resource);
  const ie=q.rows.find(r=>r.assignment.priceRole==='ie_reviewer')!;
  q=await quotes.saveIePrice(person('ie'),resource,ie.rowId,{expectedVersion:q.version,unitPrice:'10'},randomUUID());
  // Recreate the genuinely deployed v1 provenance, not an invented new basis.
  const row=(await f.db.query('SELECT assembly,assignments FROM digital_quotation_documents WHERE source_id=$1',[source.sourceId])).rows[0];
  const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
  for(const [id,ref] of Object.entries(row.assembly.rows) as Array<[string,{kind:string;sourceRef:string;basis:string;dependencyVersion?:number}]>){
   delete ref.dependencyVersion;
   const assigned=row.assignments.find((a:{rowId:string})=>a.rowId===id);
   ref.basis=ref.kind==='material'?hash([1,id,document.materials[0]!.name,document.materials[0]!.specification,'米',technicalDocumentFingerprint(document),assigned.technicalAssigneeId])
    :hash([1,ref.sourceRef,technicalDocumentFingerprint(document),null,assigned.priceAssigneeId]);
  }
  await f.db.query('UPDATE digital_quotation_documents SET assembly=$2 WHERE source_id=$1',[source.sourceId,JSON.stringify(row.assembly)]);
  document={...document,craft:'印花'};
  saved=await forms.save(p.designer,source.sourceId,{expectedVersion:saved.version,document},randomUUID());
  q=await quotes.read(p.designer,resource);
  expect(q.document!.rows.find(r=>r.rowId===p.materialId)!.consumption).toBe('1.5');
  expect(q.document!.rows.find(r=>r.rowId===ie.rowId)!.unitPrice).toBe('10');
  const printing=q.document!.rows.find(r=>r.name==='印花')!;expect(printing.unitPrice).toBe('');
  // Supply the existing native assignment fixture; quote commands cannot assign crafts.
  await f.db.query(`INSERT INTO digital_development_round_arrangements(source_id,round_number,version,entries,manager_id,changed_by,document_version)
   VALUES($1,1,1,$2,$3,$3,$4)`,[source.sourceId,JSON.stringify({development_printing:p.worker.actorId}),f.root.actorId,saved.version]);
  saved=await forms.save(p.designer,source.sourceId,{expectedVersion:saved.version,document},randomUUID());
  q=await quotes.read(p.designer,resource);
  await expect(quotes.readSecondaryCraft(p.worker,resource,printing.rowId)).rejects.toMatchObject({statusCode:404});
  q=await quotationHistory(f.db).prior(p.worker,resource,printing.rowId,{expectedVersion:q.version,unitPrice:'5'});
  q=await quotationHistory(f.db).prior(p.worker,resource,p.materialId,{expectedVersion:q.version,consumption:'2'});
  q=await quotes.read(p.designer,resource);expect(calculateBudget(q.document!).cost).toBe('55');
  expect(q.document!.rows.find(r=>r.rowId===ie.rowId)!.unitPrice).toBe('10');
  expect(q.document!.rows.find(r=>r.rowId===printing.rowId)!.unitPrice).toBe('5');
  document={...document,craft:'印绣花'};
  saved=await forms.save(p.designer,source.sourceId,{expectedVersion:saved.version,document},randomUUID());
  q=await quotes.read(p.designer,resource);
  expect(q.document!.rows.find(r=>r.rowId===printing.rowId)!.unitPrice).toBe('5');
  expect(q.document!.rows.find(r=>r.name==='绣花')!.unitPrice).toBe('');
  expect(q.document!.rows.find(r=>r.rowId===p.materialId)!.consumption).toBe('2');
  expect(q.document!.rows.find(r=>r.rowId===ie.rowId)!.unitPrice).toBe('10');
  document={...document,craft:'绣花'};
  saved=await forms.save(p.designer,source.sourceId,{expectedVersion:saved.version,document},randomUUID());
  q=await quotes.read(p.designer,resource);expect(q.document!.rows.some(r=>r.rowId===printing.rowId)).toBe(false);
  document={...document,craft:'印绣花'};
  await forms.save(p.designer,source.sourceId,{expectedVersion:saved.version,document},randomUUID());
  q=await quotes.read(p.designer,resource);expect(q.document!.rows.find(r=>r.rowId===printing.rowId)!.unitPrice).toBe('');
  expect(q.document!.rows.find(r=>r.rowId===ie.rowId)!.unitPrice).toBe('10');
  expect(q.document!.rows.find(r=>r.rowId===p.materialId)!.consumption).toBe('2');
 });

 it('P01 captures sewing readiness at actual late-material verification before assignment and retains correction/restore history',async()=>{
  const scene=await f.scene('2026-11-09T08:00:00.000Z');
  const run=<T,>(action:()=>Promise<T>)=>f.runtime.run(scene,f.root,action);
  const p=await run(async()=>{
   const current=await prepare('无',{missingAccessory:true,assignSewing:false}),published=await artifact(current);
   await execution.complete(current.worker,current.sourceId,{taskId:current.paper.taskId,attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'},note:'TEST paper'},randomUUID());
   const cut=(await execution.read(f.root,current.sourceId)).tasks.find(t=>t.taskKind==='development_cutting')!;
   await execution.complete(current.worker,current.sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST cut before accessories'},randomUUID());
   return current;
  });
  const sewingId=(await run(()=>execution.read(f.root,p.sourceId))).tasks.find(t=>t.taskKind==='development_sewing')!.taskId;
  const readiness=async()=>(await nativeTaskReadiness(f.db,[sewingId])).get(sewingId)!;
  expect(await readiness()).toMatchObject({tracked:true,eventId:null,firstReadyAt:null});
  await f.advance(scene,'2026-11-09T09:00:00.000Z');
  await run(async()=>{
   const sheet=await forms.read(p.designer,p.sourceId);
   await expect(forms.materialEvent(p.designer,p.sourceId,p.accessoryId!,{expectedRound:1,expectedVersion:sheet.version,expectedMaterialRevision:0,action:'到货',expectedDate:null,note:'TEST designer delivery is not clerk verification'},randomUUID())).rejects.toMatchObject({statusCode:403});
   expect((await forms.read(p.designer,p.sourceId)).materialEvents).toEqual(sheet.materialEvents);
   await execution.read(f.root,p.sourceId);await execution.read(f.root,p.sourceId);
  });
  expect(await readiness()).toMatchObject({eventId:null,firstReadyAt:null});
  await f.advance(scene,'2026-11-09T12:00:00.000Z');
  await run(async()=>{
   const check=await execution.supplementCheck(f.root,p.sourceId,p.checkTaskId,randomUUID()),state=await execution.read(f.root,p.sourceId);
   const entries=[p.materialId,p.accessoryId!].map(materialId=>({materialId,usage:'use' as const,physical:true,quantity:true,color:true,specification:true,note:'TEST clerk confirms physical availability now',confirmedWith:''}));
   const saved=await execution.saveMaterials(f.root,p.sourceId,{taskId:check.taskId,expectedVersion:state.materialVerification!.version,expectedDocumentVersion:state.sheet.version,entries,note:'TEST full current material conjunction',result:'通过'},randomUUID());
   await execution.check(f.root,p.sourceId,{taskId:check.taskId,result:'通过',expectedVerificationVersion:saved.version,note:'TEST late auxiliary verified',items:entries.map(({materialId,physical,quantity,color,specification})=>({materialId,physical,quantity,color,specification}))},randomUUID());
  });
  const first=await readiness();expect(first).toMatchObject({tracked:true,firstReadyAt:'2026-11-09T12:00:00.000Z',quality:'现场登记'});expect(first.eventId).toBeTruthy();
  expect((await f.db.query('SELECT assignee_id FROM digital_production_task_access WHERE task_id=$1',[sewingId])).rows[0].assignee_id).toBeNull();
  expect((await f.db.query('SELECT 1 FROM digital_production_event_intents WHERE event_id=$1',[first.eventId])).rowCount).toBe(0);
  await f.advance(scene,'2026-11-09T13:00:00.000Z');
  await run(async()=>{
   const state=await execution.read(f.root,p.sourceId),arrangement=state.arrangement!;
   await execution.arrange(f.root,p.sourceId,{roundNumber:1,expectedDocumentVersion:state.sheet.version,expectedVersion:arrangement.version,management:'keep',managementReason:'',entries:arrangement.rows.map(row=>({kind:row.kind as typeof DEVELOPMENT_ARRANGEABLE_KINDS[number],assigneeId:row.kind==='development_sewing'?p.worker.actorId:row.assigneeId,expectedTask:row.taskId?{taskId:row.taskId,state:row.state!,assigneeId:row.assigneeId}:null,reason:'TEST assign after already ready'}))},randomUUID());
   expect((await tasks.read(f.root,sewingId)).enteredAt).toBe(first.firstReadyAt);
   await expect(tasks.correctTime(p.worker,sewingId,{eventId:first.eventId!,occurredAt:null,reason:'TEST worker cannot change readiness'},randomUUID())).rejects.toMatchObject({statusCode:403});
   await tasks.controlResource(f.root,{kind:'source',id:p.sourceId},'pause','TEST ordinary pause',randomUUID());
   await tasks.controlResource(f.root,{kind:'source',id:p.sourceId},'resume','TEST ordinary restore',randomUUID());
  });
  expect(await readiness()).toEqual(first);
  await run(()=>tasks.correctTime(f.root,sewingId,{eventId:first.eventId!,occurredAt:null,reason:'TEST authorized original occurrence is explicitly unknown'},randomUUID()));
  await run(async()=>{
   await tasks.controlResource(f.root,{kind:'source',id:p.sourceId},'pause','TEST pause after explicit unknown',randomUUID());
   await tasks.controlResource(f.root,{kind:'source',id:p.sourceId},'resume','TEST restoring does not manufacture missing readiness',randomUUID());
  });
  expect(await readiness()).toMatchObject({eventId:first.eventId,firstReadyAt:null,quality:'缺失'});
  expect((await f.db.query("SELECT 1 FROM digital_production_task_events WHERE task_id=$1 AND payload->'nativeReadiness'->>'version'='1'",[sewingId])).rowCount).toBe(1);
 });

 it('applies the actual0268schema and keeps source creation sizes optional',async()=>{
  const p=await prepare();expect(p.paper.state).toBe('ready');
  const read=await technical.read(p.designer,p.sourceId);expect(read.enrolled).toBe(true);expect(read.cycle?.allowedSeconds).toBe(7*86400);
  expect((await forms.read(p.designer,p.sourceId)).document?.sizes).toEqual([]);
  await expect(execution.complete(p.worker,p.sourceId,{taskId:p.paper.taskId,note:'图片不等于PLT',attachmentIds:[]},randomUUID())).rejects.toMatchObject({statusCode:409});
  expect((await tasks.read(p.worker,p.paper.taskId)).state).toBe('ready');
 });
 it('keeps the new workbench sample rows independent of optional technical sizes and real PLT completion',async()=>{
  const p=await prepare('无',{workbenchSheet:true});
  const sheet=await forms.read(p.designer,p.sourceId);
  expect(sheet).toMatchObject({status:'published',document:{sizes:[],sizeQuantities:[],workbenchSheet:{sewingRows:[{color:'蓝',size:'',quantity:null}]}}});
  expect(p.paper.state).toBe('ready');
  await expect(execution.complete(p.worker,p.sourceId,{taskId:p.paper.taskId,note:'TEST 尚未提交PLT',attachmentIds:[]},randomUUID())).rejects.toMatchObject({statusCode:409});
  expect((await tasks.read(p.worker,p.paper.taskId)).state).toBe('ready');
 });
 it('R06 each required publication item blocks the original pattern before cutting, then complete material releases once',async()=>{
  const p=await prepare('无');
  const body:TechnicalArtifactBody={pltAttachmentIds:[await plot(p)],consumptionRows:[{materialId:p.materialId,unit:'米',consumption:'1.250000'}],baseSizeTable:{unit:'cm',baseSize:'M',sizes:['M'],measurements:[{pointId:randomUUID(),name:'胸围',tolerance:'±1',method:'平量',values:['48']}],gradingNote:'TEST 原尺寸',templateRef:null},note:'TEST三件套',basedOnFinalComment:null};
  for(const partial of [{pltAttachmentIds:[]},{consumptionRows:[]},{baseSizeTable:{...body.baseSizeTable,measurements:[]}}]){
   await expect(technical.saveArtifact(p.worker,p.sourceId,{taskId:p.paper.taskId,expectedDocumentVersion:p.documentVersion,expectedVersion:0,scopeRef:'整款',action:'publish',body:{...body,...partial}},randomUUID())).rejects.toThrow();
   const state=await execution.read(f.root,p.sourceId);
   expect(state.technical?.artifacts.filter(a=>a.status==='published')).toHaveLength(0);
   expect(state.tasks.some(t=>t.taskKind==='development_cutting'&&t.state==='ready')).toBe(false);
  }
  const published=await artifact(p,{body});
  await execution.complete(p.worker,p.sourceId,{taskId:p.paper.taskId,note:'TEST 完整',attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'}},randomUUID());
  expect((await execution.read(f.root,p.sourceId)).tasks.filter(t=>t.taskKind==='development_cutting'&&t.state==='ready')).toHaveLength(1);
 });
 async function exerciseOriginalPaper(deferred:boolean){
  const p=await prepare('无',deferred?{numberedPreorder:true,useClerk:true,washing:'外洗'}:{}),published=await artifact(p);
  const {sourceId,worker}=p;
  await execution.complete(worker,sourceId,{taskId:p.paper.taskId,note:'TEST 纸样',attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'}},randomUUID());
  const original=await execution.read(f.root,sourceId);
  const cut=original.tasks.find(t=>t.taskKind==='development_cutting')!;
  const positions=()=>f.db.query('SELECT task_id,route_position FROM digital_timeline_task_positions WHERE task_id=ANY($1::uuid[]) ORDER BY route_position',[[p.paper.taskId,cut.taskId]]);
  const before=await positions();
  expect(before.rowCount).toBe(deferred?2:0);
  expect(original.tasks.filter(t=>t.taskKind==='development_pattern')).toHaveLength(1);
  expect((await positions()).rows).toEqual(before.rows);
  expect((await execution.read(worker,sourceId)).tasks.find(t=>t.taskId===cut.taskId)?.state).toBe('ready');
  await execution.complete(worker,sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST 原裁板完成'},randomUUID());
  expect((await execution.read(f.root,sourceId)).tasks.filter(t=>t.taskKind==='development_sewing'&&t.state==='ready')).toHaveLength(1);
  if(!deferred){
   const client=await f.db.connect();
   try{
    await client.query('BEGIN');
    const setup={resource:{kind:'source' as const,id:sourceId},routeId:randomUUID(),routeVersion:2,kind:'development_pattern' as const,assigneeId:worker.actorId,occurrence:2};
    const second=await tasks.createWithClient(client,f.root,setup);
    expect(second.taskId).not.toBe(p.paper.taskId);
    await expect(tasks.createWithClient(client,f.root,setup)).rejects.toThrow('本轮该节点任务已经存在');
   }finally{await client.query('ROLLBACK');client.release();}
  }
 }
 it('R06 reads the exact paper used by a completed cut and reserves its historical occurrence on the next round',async()=>{
  const p=await prepare('无'),published=await artifact(p),{sourceId,worker}=p;
  const ref={id:published.artifactSetId,version:published.version,scopeRef:'整款'};
  await execution.complete(worker,sourceId,{taskId:p.paper.taskId,note:'TEST 纸样',attachmentIds:[],artifactRef:ref},randomUUID());
  const cut=(await execution.read(worker,sourceId)).tasks.find(t=>t.taskKind==='development_cutting')!;
  await execution.complete(worker,sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST 原裁板完成'},randomUUID());
  const db=await f.db.connect();
  try{
   await db.query('BEGIN');
   const basis=()=>completedCuttingBasis(db,sourceId,[cut.taskId]);
   expect(await basis()).toMatchObject([{taskId:cut.taskId,...ref}]);
   // Archived pre-removal records only. No request or completion endpoint is restored.
   const prior=await createDigitalTaskAccess(db,f.root,{kind:'development_pattern',sourceId,assigneeId:worker.actorId});
   await db.query(`INSERT INTO digital_production_tasks(task_id,node_key,route_instance_id,route_version,occurrence,state,completed_at)
    SELECT $1,node_key,route_instance_id,route_version,2,'completed',completed_at FROM digital_production_tasks WHERE task_id=$2`,[prior,p.paper.taskId]);
   await db.query(`INSERT INTO digital_production_task_events(event_id,task_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload)
    VALUES($1,$2,'source',$3,'纸样资料补缺',$4,now(),'现场登记',$5)`,[randomUUID(),prior,sourceId,worker.actorId,{cutId:cut.taskId}]);
   const adopted={...ref,version:ref.version+1};
   await db.query(`INSERT INTO digital_development_artifact_versions(artifact_set_id,version,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,body,created_by,created_at)
    SELECT artifact_set_id,version+1,source_id,round_number,scope_ref,$1,status,document_version,document_fingerprint,body,created_by,created_at
    FROM digital_development_artifact_versions WHERE artifact_set_id=$2 AND version=$3`,[prior,ref.id,ref.version]);
   await db.query(`INSERT INTO digital_development_execution_facts(fact_id,source_id,task_id,kind,payload,actor_id)
    VALUES($1,$2,$3,'纸样完成',$4,$5)`,[randomUUID(),sourceId,prior,{taskId:prior,artifactRef:adopted,cutId:cut.taskId},worker.actorId]);
   expect(await basis()).toMatchObject([{taskId:cut.taskId,...adopted,round:1,inherited:false}]);
   const setup={resource:{kind:'source' as const,id:sourceId},routeId:randomUUID(),routeVersion:2,kind:'development_pattern' as const,assigneeId:worker.actorId,occurrence:2};
   const next=await tasks.createWithClient(db,f.root,setup);
   expect((await db.query('SELECT route_version,occurrence FROM digital_production_tasks WHERE task_id=$1',[next.taskId])).rows)
    .toEqual([{route_version:2,occurrence:3}]);
   await expect(tasks.createWithClient(db,f.root,setup)).rejects.toThrow('本轮该节点任务已经存在');
  }finally{await db.query('ROLLBACK');db.release();}
 });
 it('R06 original completion returns an existing paper task to its recorded cut without creating another task',async()=>{
  const p=await prepare('无'),published=await artifact(p),{sourceId,worker}=p;
  await execution.complete(worker,sourceId,{taskId:p.paper.taskId,note:'TEST 纸样',attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'}},randomUUID());
  const cut=(await execution.read(worker,sourceId)).tasks.find(t=>t.taskKind==='development_cutting')!;
  const db=await f.db.connect();
  let prior:string;
  try{
   await db.query('BEGIN');
   const route=(await db.query('SELECT route_instance_id FROM digital_production_tasks WHERE task_id=$1',[cut.taskId])).rows[0];
   await tasks.setConditionWithClient(db,f.root,cut.taskId,'handover_received',false,undefined,'TEST recorded handover');
   prior=(await tasks.createWithClient(db,f.root,{resource:{kind:'source',id:sourceId},kind:'development_pattern',routeId:route.route_instance_id,routeVersion:1,assigneeId:worker.actorId,occurrence:2})).taskId;
   await db.query(`INSERT INTO digital_production_task_events(event_id,task_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload)
    VALUES($1,$2,'source',$3,'纸样资料补缺',$4,now(),'现场登记',$5)`,[randomUUID(),prior,sourceId,worker.actorId,{cutId:cut.taskId}]);
   await tasks.setConditionWithClient(db,f.root,prior,'materials_ready',true,undefined);
   await tasks.setConditionWithClient(db,f.root,prior,'handover_received',true,undefined);
   expect(await recordedPaperCut(db,sourceId,prior)).toBe(cut.taskId);
   expect(await recordedPaperCut(db,sourceId,p.paper.taskId)).toBeNull();
   await db.query('COMMIT');
  }catch(err){await db.query('ROLLBACK');throw err;}finally{db.release();}
  const before=await execution.read(worker,sourceId);
  expect(before.tasks.find(t=>t.taskId===cut.taskId)?.state).toBe('blocked');
  const newer=await artifact(p,{taskId:prior,expectedVersion:published.version});
  const ref={id:newer.artifactSetId,version:newer.version,scopeRef:'整款'};
  await execution.complete(worker,sourceId,{taskId:prior,note:'TEST 原纸样交接',attachmentIds:[],artifactRef:ref},randomUUID());
  const after=await execution.read(worker,sourceId);
  expect(after.tasks.map(t=>t.taskId).sort()).toEqual(before.tasks.map(t=>t.taskId).sort());
  expect(after.tasks.find(t=>t.taskId===cut.taskId)?.state).toBe('ready');
  await execution.complete(worker,sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST 裁板完成'},randomUUID());
  expect(await completedCuttingBasis(f.db,sourceId,[cut.taskId])).toMatchObject([{taskId:cut.taskId,...ref}]);
  expect((await execution.read(f.root,sourceId)).tasks.filter(t=>t.taskKind==='development_sewing'&&t.state==='ready')).toHaveLength(1);
 });
 it("R06 cutting preserves both frozen positions (deferred true)",async()=>{
  await exerciseOriginalPaper(true);
 });
 it("R06 cutting leaves a genuine next round available (deferred false)",async()=>{
  await exerciseOriginalPaper(false);
 });
 it("R06 original cutting keeps the completed positioning and supports dispatch",async()=>{
  const p=await prepare('印花'),published=await artifact(p);
  const {sourceId,designer,worker}=p;
  await execution.complete(worker,sourceId,{taskId:p.paper.taskId,note:'TEST 纸样',attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'}},randomUUID());
  const original=await execution.read(f.root,sourceId);
  const cut=original.tasks.find(t=>t.taskKind==='development_cutting')!;
  const position=original.tasks.find(t=>t.taskKind==='development_positioning')!;
  const confirm=async(taskId:string,artifactVersion:number)=>{
   const attachmentId=await taskResult(f.db,execution,designer,sourceId,taskId,'定位图');
   await technical.completePosition(designer,sourceId,{taskId,artifactSetId:published.artifactSetId,artifactVersion,attachmentIds:[attachmentId],note:'TEST 定位确认'},randomUUID());
  };
  await confirm(position.taskId,published.version);
  await execution.complete(worker,sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST 原裁板完成'},randomUUID());
  const updated=await execution.read(designer,sourceId);
  const renewed=updated.tasks.filter(t=>t.taskKind==='development_positioning'&&t.state==='ready');
  expect(renewed).toHaveLength(0);expect(updated.tasks.filter(t=>t.taskKind==='development_positioning')).toHaveLength(1);
  const dispatch=updated.tasks.find(t=>t.taskKind==='development_craft_dispatch')!;
  const submit={taskId:dispatch.taskId,note:'TEST 定位后发工艺',result:'通过' as const,craftExecution:'内部' as const,nextAssigneeId:null,sentDate:null,trackingNo:null};
  await execution.route(designer,sourceId,submit,randomUUID());
  expect((await execution.read(worker,sourceId)).tasks.filter(t=>t.taskKind==='development_printing'&&t.state==='ready')).toHaveLength(1);
 });
 it('publishes real scopedPLT+usage+base sizes, forbids foreign files and releases cutting parallel to design positioning',async()=>{
  const p=await prepare('印花'),published=await artifact(p);
  const input={taskId:p.paper.taskId,note:'TEST actual paper complete',attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'}},key=randomUUID();
  await execution.complete(p.worker,p.sourceId,input,key);await execution.complete(p.worker,p.sourceId,input,key);
  const read=await execution.read(f.root,p.sourceId);expect(read.tasks.find(t=>t.taskKind==='development_cutting')?.state).toBe('ready');
  expect(read.tasks.find(t=>t.taskKind==='development_positioning')?.state).toBe('ready');
  await checkBoardTask(p.sourceId,read.tasks.find(t=>t.taskKind==='development_positioning')!.taskId,'craft',false);
  expect(read.facts.filter(r=>r.kind==='纸样完成')).toHaveLength(1);
  const plt=(await technical.read(p.worker,p.sourceId)).artifacts[0]!.body.pltAttachmentIds[0]!;
  expect(await forms.canDownload(p.designer,p.sourceId,plt)).toBe(true);
  await f.attachments.createDownloadIntent(p.designer,plt,row=>forms.canDownload(p.designer,p.sourceId,row.attachmentId),'inline');
  await expect(f.attachments.createDownloadIntent(person('qc'),plt,async()=>false)).rejects.toMatchObject({statusCode:403});
  const other=await prepare(),foreign=(await technical.read(p.worker,p.sourceId)).artifacts[0]!;
  await expect(artifact(other,{body:{...foreign.body,consumptionRows:[{materialId:other.materialId,unit:'米',consumption:'1'}]}})).rejects.toMatchObject({statusCode:403});
 });
 it('R03 ordinary and repeated final feedback never dispatch a sizing job, only approved feedback releases technical evidence',async()=>{
  const p=await prepare();await artifact(p);
  const intermediate=await technical.recordComment(p.designer,p.sourceId,comment(0,false),randomUUID());
  expect(intermediate.reviewTaskId).toBeNull();
  expect((await technical.read(p.worker,p.sourceId)).effective?.state).toBe('pending_customer');
  for(const version of [1,2]){
   const final=await technical.recordComment(p.designer,p.sourceId,comment(version),randomUUID());
   expect(final.reviewTaskId).toBeNull();
   expect((await technical.read(p.worker,p.sourceId)).effective).toMatchObject({state:'effective',reviewRef:null,finalCommentRef:{id:final.commentId}});
  }
  const calculation=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development'}});
  expect(calculation.current.rows.filter(row=>row.id.startsWith('final-comment:')||row.id==='final_comment_review')).toEqual([]);
  expect((await execution.read(f.root,p.sourceId)).tasks.filter(t=>t.taskKind==='development_size_review')).toEqual([]);
  await technical.recordComment(p.designer,p.sourceId,{...comment(3),decision:'changes_required'},randomUUID());
  expect((await technical.read(p.worker,p.sourceId)).effective?.reasonCodes).toContain('CUSTOMER_CHANGES_REQUIRED');
 });
 it('keeps the active final comment visible after more than100intermediate comments',async()=>{
  const p=await prepare();await artifact(p);const final=await technical.recordComment(p.designer,p.sourceId,comment(),randomUUID());
  for(let version=1;version<=100;version++)await technical.recordComment(p.designer,p.sourceId,comment(version,false),randomUUID());
  const state=await technical.read(p.worker,p.sourceId);
  expect(state.comments.find(c=>c.commentId===final.commentId)).toMatchObject({isFinal:true,version:1,reviewTaskId:final.reviewTaskId});
  expect(state.effective?.finalCommentRef).toEqual({id:final.commentId,version:1});
  expect((await technical.read(p.worker,p.sourceId)).effective?.state).toBe('effective');
 });
 it('Final10 projects explicit customer occurrence through the effective technical reference and clears it when that reference changes',async()=>{
  const scene=await f.scene('2026-10-20T12:00:00.000Z');
  await f.runtime.run(scene,f.root,async()=>{
   const p=await prepare();await artifact(p);const occurredAt='2026-10-20T10:00:00.000Z';
   await technical.recordComment(p.designer,p.sourceId,{...comment(),occurredAt},randomUUID());
   const style=(await f.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[p.sourceId])).rows[0].design_style_no;
   const order=await identity.createOrder(f.root,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:style,temporaryStyleNo:null,orderDate:'2026-10-20',lines:[{poNumber:'TEST-CUSTOMER-OCCURRENCE',color:'黑',sizes:[{size:'M',quantity:10}],deliveryDate:'2027-03-01'}]}),randomUUID(),p.sourceId);
   const journey=new DigitalJourneyQuery(f.db),read=async()=>(await journey.read(f.root,order.productionOrderId,undefined,true)).stages.flatMap(stage=>stage.nodes).find(node=>node.key==='customer_sample'&&node.current)!;
   expect(await read()).toMatchObject({state:'completed',actualAt:occurredAt,actualQuality:'unverified',completionResult:'unknown'});
   await technical.recordComment(p.designer,p.sourceId,comment(1),randomUUID());
   expect(await read()).toMatchObject({state:'completed',actualAt:null,actualQuality:'missing'});
  });
 });
 it('supplements only the original missing customer occurrence, preserving completed review, technical facts, authorization and date precision',async()=>{
  const scene=await f.scene('2026-11-15T04:00:00.000Z');
  await f.runtime.run(scene,f.root,async()=>{
   const p=await prepare();await artifact(p);const final=await technical.recordComment(p.designer,p.sourceId,comment(),randomUUID());
   final.reviewTaskId=await priorSizeRequest(f.db,p.designer,final.commentId);
   await priorSizeResult(f.db,p.worker,final.reviewTaskId!,'TEST completed before time supplement');
   const original=(await f.db.query('SELECT * FROM digital_development_final_comments WHERE comment_id=$1',[final.commentId])).rows;
   const review=(await tasks.read(f.root,final.reviewTaskId!)),validity=(await technical.read(p.worker,p.sourceId)).effective;
   const body={commentId:final.commentId,commentVersion:final.version,actualTime:{precision:'date' as const,date:'2026-11-14'},note:'TEST original dated customer message'},keys=[randomUUID(),randomUUID()];
   await expect(technical.supplementCommentTime(p.worker,p.sourceId,body,randomUUID())).rejects.toMatchObject({statusCode:403});
   await expect(technical.supplementCommentTime(p.designer,p.sourceId,{...body,commentVersion:99},randomUUID())).rejects.toMatchObject({statusCode:409});
   await expect(technical.supplementCommentTime(p.designer,p.sourceId,{...body,actualTime:{precision:'date',date:'2026-11-16'}},randomUUID())).rejects.toMatchObject({statusCode:409});
   const attempted=await Promise.allSettled(keys.map(key=>technical.supplementCommentTime(p.designer,p.sourceId,body,key)));
   expect(attempted.filter(value=>value.status==='fulfilled')).toHaveLength(1);expect(attempted.filter(value=>value.status==='rejected')).toHaveLength(1);
   const winner=attempted.findIndex(value=>value.status==='fulfilled');
   expect(await technical.supplementCommentTime(p.designer,p.sourceId,body,keys[winner]!)).toEqual((attempted[winner] as PromiseFulfilledResult<unknown>).value);
   expect((await f.db.query('SELECT * FROM digital_development_final_comments WHERE comment_id=$1',[final.commentId])).rows).toEqual(original);
   expect(await tasks.read(f.root,final.reviewTaskId!)).toEqual(review);expect((await technical.read(p.worker,p.sourceId)).effective).toEqual(validity);
   expect((await f.db.query('SELECT 1 FROM digital_development_size_review_requests WHERE final_comment_id=$1',[final.commentId])).rowCount).toBe(1);
   expect((await technical.read(p.designer,p.sourceId)).comments.find(row=>row.commentId===final.commentId)).toMatchObject({occurredAt:null,occurredDate:'2026-11-14',timeEvidence:{note:body.note,recordedAt:'2026-11-15T04:00:00.000Z'}});
   const history=await technical.history(p.designer,p.sourceId,{roundNumber:1,scopeRef:'整款',kind:'comments',version:final.version});expect(history.items[0]).toMatchObject({occurredAt:null,occurredDate:'2026-11-14'});
   const style=(await f.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[p.sourceId])).rows[0].design_style_no;
   const order=await identity.createOrder(f.root,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',requiresColorMatching:false,designStyleNo:style,orderDate:'2026-11-15',lines:[{poNumber:'TEST dated approval',color:'黑',customerDeliveryDate:'2027-03-15',sizes:[{size:'M',quantity:10}]}]}),randomUUID(),p.sourceId);
   const node=(await new DigitalJourneyQuery(f.db).read(f.root,order.productionOrderId,undefined,true)).stages.flatMap(stage=>stage.nodes).find(row=>row.key==='customer_sample'&&row.current)!;
   expect(node).toMatchObject({state:'completed',actualAt:null,actualDate:'2026-11-14',actualQuality:'unverified'});
   const facts=await readSeriesPlanFacts(f.db,order.productionOrderId,p.sourceId,'PD',1);expect(facts.facts.find(row=>row.key==='client_sample_approval')).toMatchObject({completed:true,occurredAt:null,occurredDate:'2026-11-14',precision:'date'});
   await expect(f.db.query("UPDATE digital_development_comment_times SET occurred_date='2026-11-13' WHERE comment_id=$1",[final.commentId])).rejects.toThrow();
   await expect(technical.supplementCommentTime(p.designer,p.sourceId,{...body,actualTime:{precision:'instant',at:'2026-11-14T03:00:00Z'}},randomUUID())).rejects.toMatchObject({statusCode:409});
  });
 });
 it('records date/current customer occurrences at their original action without inventing missing or changing review registration clocks',async()=>{
  const scene=await f.scene('2026-11-15T04:00:00.000Z');await f.runtime.run(scene,f.root,async()=>{
   const p=await prepare();
   const dated=await technical.recordComment(p.designer,p.sourceId,{...comment(),actualTime:{precision:'date',date:'2026-11-14'}},randomUUID());
   const first=(await technical.read(p.designer,p.sourceId)).comments.find(row=>row.commentId===dated.commentId)!;
   expect(first).toMatchObject({occurredAt:null,occurredDate:'2026-11-14',recordedAt:'2026-11-15T04:00:00.000Z'});
   expect(dated.reviewTaskId).toBeNull();
   const now=await technical.recordComment(p.designer,p.sourceId,{...comment(1),actualTime:{precision:'current'}},randomUUID());
   expect((await technical.read(p.designer,p.sourceId)).comments.find(row=>row.commentId===now.commentId)).toMatchObject({occurredAt:'2026-11-15T04:00:00.000Z',occurredDate:null});
  });
 });
 it('keeps exact review registration before assignment and for historical unverified activation without changing facts',async()=>{
  const scene=await f.scene('2026-11-15T04:00:00.000Z');await f.runtime.run(scene,f.root,async()=>{
   const p=await prepare();
   // Dedicated source fixture: no eligible historical paper recipient remains.
   await f.db.query('UPDATE digital_production_task_access SET assignee_id=NULL WHERE task_id=$1',[p.paper.taskId]);
   const final=await technical.recordComment(p.designer,p.sourceId,{...comment(),actualTime:{precision:'date',date:'2026-11-14'}},randomUUID()),id=await priorSizeRequest(f.db,p.designer,final.commentId);
   const request=(await f.db.query('SELECT * FROM digital_development_size_review_requests WHERE task_id=$1',[id])).rows;
   const expected={enteredAt:'2026-11-15T04:00:00.000Z',dueAt:'2026-11-16T04:00:00.000Z',slaHours:24};
   expect(await tasks.read(f.root,id)).toMatchObject({...expected,state:'pending',assigneeId:null});
   expect((await journeyTaskSummaries(f.db,[id])).get(id)).toMatchObject(expected);
   expect((await developmentNativeFacts(f.db,p.sourceId,{now:'2026-11-15T04:00:00.000Z',scenarioId:scene,revision:1}))[`development_size_review:task:${id}`]).toMatchObject({startedAt:expected.enteredAt,businessCompleted:false});
   await expect(tasks.reassign(f.root,id,p.worker.actorId,randomUUID())).rejects.toThrow('原尺寸复核已停用');
   expect(await tasks.read(f.root,id)).toMatchObject({...expected,state:'pending',canExecute:false,canManage:false,canCorrect:false,canControl:false});
   // Precise historical row fixture models the previous explicit-at creator;
   // original request and task events remain immutable and independently read.
   await f.db.query("UPDATE digital_production_tasks SET entered_quality='补报未核实' WHERE task_id=$1",[id]);
   const events=(await tasks.history(f.root,id)).events;
   expect(await tasks.read(f.root,id)).toMatchObject({...expected,timeQuality:'现场登记'});
   expect((await journeyTaskSummaries(f.db,[id])).get(id)).toMatchObject({...expected,timeQuality:'现场登记'});
   expect((await f.db.query('SELECT * FROM digital_development_size_review_requests WHERE task_id=$1',[id])).rows).toEqual(request);
   expect((await tasks.history(f.root,id)).events).toEqual(events);
   expect((await f.db.query('SELECT entered_quality FROM digital_production_tasks WHERE task_id=$1',[id])).rows[0].entered_quality).toBe('补报未核实');
  });
 });
 it('R05C adopts current paper evidence directly and rejects manual artifact selection, including a foreign source',async()=>{
  const p=await prepare('无',{automatic:true}),published=await artifact(p),quotes=new DigitalQuotationService(f.db,true),resource={kind:'source' as const,id:p.sourceId};
  const before=await quotes.read(p.designer,resource);
  const row=before.rows.find(r=>r.rowId===p.materialId)!;
  expect(row).toMatchObject({consumption:'1.250000',consumptionSource:{kind:'technical_artifact',artifactRef:{id:published.artifactSetId}}});
  expect(before).not.toHaveProperty('technicalConsumptionOptions');
  const other=await prepare(),foreign=await artifact(other);
  for(const document of [published,foreign]){
   await expect(quotes.correctPricingUnit(f.root,resource,p.materialId,{expectedVersion:before.version,pricingUnit:'米',
    artifactConsumption:{id:document.artifactSetId,version:document.version,materialId:p.materialId}} as never,randomUUID())).rejects.toThrow();
  }
  expect((await quotes.read(p.designer,resource)).version).toBe(before.version);
  const old=await technical.read(p.worker,p.sourceId),body={...old.artifacts[0]!.body,consumptionRows:[{materialId:p.materialId,unit:'米',consumption:'2'}]};
  await technical.saveArtifact(p.worker,p.sourceId,{taskId:p.paper.taskId,expectedDocumentVersion:p.documentVersion,expectedVersion:published.version,scopeRef:'整款',action:'publish',body},randomUUID());
  expect((await quotes.read(p.designer,resource)).rows.find(r=>r.rowId===p.materialId)?.consumption).toBe('2');
 });
 it('does not let workers approve urgency; approval keeps the publication anchor and original history',async()=>{
  const p=await prepare(),before=await technical.read(p.designer,p.sourceId);
  await technical.urgent(p.designer,p.sourceId,{roundNumber:1,expectedRevision:0,action:'request',reason:'TEST真实加急'},randomUUID());
  await expect(technical.urgent(p.worker,p.sourceId,{roundNumber:1,expectedRevision:1,action:'approve',reason:'无权代批'},randomUUID())).rejects.toMatchObject({statusCode:403});
  await technical.urgent(person('production-management'),p.sourceId,{roundNumber:1,expectedRevision:1,action:'approve',reason:'TEST供应链总监审批板房加急'},randomUUID());
  const after=await technical.read(p.designer,p.sourceId);expect(after.cycle?.allowedSeconds).toBe(5*86400);expect(after.cycle?.publishedAt).toBe(before.cycle?.publishedAt);
 });
 it('C2 shows the published rush marker through authorized task and exact formal-order links, without applying SLA urgency',async()=>{
  const p=await prepare('无',{rush:true}),published=await forms.readDocument(p.designer,p.sourceId);
  expect(published.orderRush).toBe(true);
  expect((await technical.read(p.designer,p.sourceId)).cycle).toMatchObject({mode:'normal',urgentState:'none'});
  const originalTask=await tasks.read(p.worker,p.paper.taskId);
  const view=await tasks.readWorkItem(p.worker,p.paper.taskId);
  expect(view).toMatchObject({orderRush:true,taskId:originalTask.taskId,priority:originalTask.priority,dueAt:originalTask.dueAt,enteredAt:originalTask.enteredAt});
  await expect(tasks.readWorkItem(person('worker-b'),p.paper.taskId)).rejects.toMatchObject({statusCode:404});
  await new JourneyFactRepository(f.db).buildOne({kind:'source',id:p.sourceId});
  for(const listReadMode of ['legacy','indexed'] as const){
   const workspace=new DevelopmentWorkspaceQuery(new DigitalJourneyQuery(f.db,{listReadMode}));
   const board=await workspace.pattern(p.worker,PatternWorkspaceFilterSchema.parse({search:published.designStyleNo}));
   expect(board.items.find(item=>item.node.instanceId===p.paper.taskId)).toMatchObject({sourceId:p.sourceId,orderRush:true});
   const design=await workspace.designer(p.designer,DevelopmentWorkspaceFilterSchema.parse({search:published.designStyleNo,layout:'workbench'}));
   expect(design.items.find(item=>item.journey.sourceId===p.sourceId)).toMatchObject({orderRush:true});
  }

  const draft=await identity.createSource(p.designer,{developmentType:'头版',designStyleNo:`TEST-RUSH-DRAFT-${randomUUID()}`,temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const saved=await forms.save(p.designer,draft.sourceId,{expectedVersion:0,document:{...published.document!,materials:[],files:[],orderDate:null}},randomUUID());
  expect(saved.document?.rush).toBe(true);
  expect((await forms.readDocument(p.designer,draft.sourceId)).orderRush).toBeUndefined();
  const formal=await identity.createOrder(p.designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:published.designStyleNo,temporaryStyleNo:null,orderDate:'2026-10-20',
   lines:[{poNumber:'TEST-RUSH-BLUE',color:'蓝',sizes:[{size:'M',quantity:1}],deliveryDate:'2027-03-01'},
    {poNumber:'TEST-RUSH-GREEN',color:'绿',sizes:[{size:'M',quantity:1}],deliveryDate:'2027-03-02'}],
  }),randomUUID(),p.sourceId);
  const client=await f.db.connect();
  try{
   const flags=await readDevelopmentOrderRush(client,[
    {sourceId:p.sourceId,orderId:formal.productionOrderId},{sourceId:draft.sourceId,orderId:null},{sourceId:p.sourceId,orderId:randomUUID()},
   ]);
   expect(flags).toEqual(new Set([`order:${formal.productionOrderId}`]));
  }finally{client.release();}

  const bulk=new BulkPreparationService(f.db);
  await bulk.dispatch(f.root,formal.productionOrderId,{expectedVersion:0,patternWorkerId:p.worker.actorId,deliverPattern:false},randomUUID());
  const cardFilter={page:1,search:published.designStyleNo,scope:'all' as const};
  const [originalCards,cards]=await Promise.all([bulk.workroom(f.root,cardFilter),bulk.workroomCards(f.root,cardFilter)]);
  expect(cards.total).toBe(originalCards.total);
  expect(cards.items.map(item=>item.orderId)).toEqual(originalCards.items.map(item=>item.orderId));
  expect(cards.items.find(item=>item.orderId===formal.productionOrderId)).toMatchObject({orderRush:true,card:{lines:[{poNumber:'TEST-RUSH-BLUE'},{poNumber:'TEST-RUSH-GREEN'}]}});
  await expect(bulk.workroomCards(p.worker,cardFilter)).rejects.toMatchObject({statusCode:403});

  await new JourneyFactRepository(f.db).buildOne({kind:'order',id:formal.productionOrderId});
  const filter=JourneyFilterSchema.parse({scope:'production',search:published.designStyleNo});
  for(const listReadMode of ['legacy','indexed'] as const){
   const journeys=new DigitalJourneyQuery(f.db,{listReadMode});
   const original=await journeys.list(f.root,filter);
   const home=projectCockpitHome(await journeys.list(f.root,filter,false,undefined,{withOrderRush:true}));
   expect(home.summary).toEqual(original.summary);
   expect(home.total).toBe(original.total);
   expect(home.items.map(item=>item.id)).toEqual(original.items.map(item=>item.id));
   expect(home.items.find(item=>item.orderId===formal.productionOrderId)?.orderRush).toBe(true);
  }
 });
 it('C2 marks published urgent orders on authorized central todo pages and search without changing tasks or deadlines',async()=>{
  const [urgent,ordinary]=[await prepare('无',{rush:true}),await prepare('无',{rush:false})];
  const urgentStyle=(await forms.read(urgent.designer,urgent.sourceId)).designStyleNo;
  const normalStyle=(await forms.read(ordinary.designer,ordinary.sourceId)).designStyleNo;
  const provider=new DigitalProductionNotificationService(f.db),todos=new TodoService(f.db,undefined,undefined,undefined,provider);
  const app=Fastify(),sessions={worker:urgent.worker,peer:person('worker-b')};
  registerTodoRoutes(app,{service:todos,authenticate:async token=>{
   const viewer=token==='worker'||token==='peer'?sessions[token]:null;
   if(!viewer)throw new ApplicationError('UNAUTHORIZED','TEST login required',401);
   return {id:viewer.actorId,displayName:'TEST signed worker',businessRoles:viewer.actorRoles,capabilities:viewer.authorizationCapabilities!};
  }});
  const query=async(token:keyof typeof sessions,style?:string,page=1)=>{
   const response=await app.inject({method:'GET',url:`/todos/mine?module=digital_production&page=${page}${style?`&q=${encodeURIComponent(style)}`:''}`,headers:{cookie:`dx_rework_session=${token}`}});
   expect(response.statusCode,response.body).toBe(200);
   return TodoListResponseSchema.parse(response.json());
  };
  try{
   const firstPage=await query('worker');
   const originalIds=(await provider.todoSelections(urgent.worker)).map(t=>t.key.todoId);
   expect(firstPage.pageSize).toBe(15);
   const pages=new Map([[1,firstPage]]);
   const assertPage=(result:typeof firstPage,number:number)=>{
    expect(result).toMatchObject({page:number,totalCount:originalIds.length,totalPages:Math.ceil(originalIds.length/15),moduleCounts:{digital_production:originalIds.length}});
    expect(result.todos.map(t=>t.todoId)).toEqual(originalIds.slice((number-1)*15,number*15));
   };
   assertPage(firstPage,1);
   // This suite shares a worker across earlier cases, so newly created tasks
   // are not necessarily on the first page of their original deadline order.
   const moduleItem=async(id:string)=>{
    const index=originalIds.indexOf(id);
    expect(index).toBeGreaterThanOrEqual(0);
    const number=Math.floor(index/15)+1;
    const result=pages.get(number)??await query('worker',undefined,number);
    pages.set(number,result);
    assertPage(result,number);
    const item=result.todos.find(t=>t.todoId===id);
    expect(item).toBeDefined();
    return item!;
   };
   expect(await moduleItem(urgent.paper.taskId)).toMatchObject({orderRush:true});
   expect((await moduleItem(ordinary.paper.taskId)).orderRush).toBeUndefined();
   const searched=(await query('worker',urgentStyle)).todos.find(t=>t.todoId===urgent.paper.taskId)!;
   const original=await provider.todo(urgent.worker,urgent.paper.taskId);
   expect(searched).toMatchObject({status:original!.status,dueAt:original!.dueAt,route:original!.route,contentToken:original!.contentToken,orderRush:true});
   const notUrgent=(await query('worker',normalStyle)).todos.find(t=>t.todoId===ordinary.paper.taskId);
   expect(notUrgent).toBeDefined();
   expect(notUrgent?.orderRush).toBeUndefined();
   expect((await query('peer',urgentStyle)).todos).toEqual([]);
  }finally{await app.close();}
 });
 const sampleToTail=async(options:Parameters<typeof prepare>[1]={})=>{
  const p=await prepare('无',options),published=await artifact(p);
  await execution.complete(p.worker,p.sourceId,{taskId:p.paper.taskId,attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'},note:'TEST actual paper'},randomUUID());
  const cut=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.taskKind==='development_cutting')!;
  await execution.complete(p.worker,p.sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST actual cut'},randomUUID());
  const sewing=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.taskKind==='development_sewing')!;
  const photo=await f.image(p.worker);await execution.recordUploadPurpose(p.worker,p.sourceId,photo,'车板成果',sewing.taskId);
  await execution.route(p.worker,p.sourceId,{taskId:sewing.taskId,note:'TEST实际车板完成',result:'通过',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]},randomUUID());
  const tail=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.taskKind==='development_tail_check')!;
  return {...p,tail};
 };
 it('M05 lets paper and cutting proceed, then releases sewing only after the clerk submits both required accessories',async()=>{
  const p=await prepare('无',{twoMissingAccessories:true,useClerk:true}),clerk=person('development-clerk');
  const accessoryReadiness=async()=>{
   const state=await execution.read(p.designer,p.sourceId);
   return p.accessoryIds.map(id=>state.materialReadiness.find(material=>material.materialId===id)?.available);
  };
  expect(await accessoryReadiness()).toEqual([false,false]);
  expect(p.paper.state).toBe('ready');
  const published=await artifact(p);
  await execution.complete(p.worker,p.sourceId,{taskId:p.paper.taskId,attachmentIds:[],artifactRef:{id:published.artifactSetId,version:published.version,scopeRef:'整款'},note:'TEST actual paper before accessories'},randomUUID());
  const cut=(await execution.read(p.worker,p.sourceId)).tasks.find(t=>t.taskKind==='development_cutting')!;
  expect(cut.state).toBe('ready');
  await execution.complete(p.worker,p.sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST actual cutting before accessories'},randomUUID());
  const sewing=(await execution.read(p.worker,p.sourceId)).tasks.find(t=>t.taskKind==='development_sewing')!;
  const readSewing=()=>tasks.read(p.worker,sewing.taskId);
  const [firstAccessory,secondAccessory]=p.accessoryIds;
  const received=async()=>receivedDevelopmentAccessories(f.db,p.sourceId,1,(await forms.read(p.designer,p.sourceId)).document!);
  const materialBlockers=(task:Awaited<ReturnType<typeof readSewing>>)=>task.unmetConditions.map(item=>item.condition).filter(key=>key.startsWith('materials_ready:')).sort();
  const waiting=await readSewing();
  expect(waiting.state).toBe('pending');
  expect(materialBlockers(waiting)).toEqual([`materials_ready:${firstAccessory}`,`materials_ready:${secondAccessory}`].sort());
  const forecast={expectedRound:1,expectedVersion:p.documentVersion,expectedMaterialRevision:0,action:'修改预计日期' as const,expectedDate:'2027-01-02',note:'TEST辅料未到，更新预计'};
  await expect(forms.materialEvent(p.designer,p.sourceId,secondAccessory!,{...forecast,expectedRound:2},randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(forms.materialEvent(p.designer,p.sourceId,p.materialId,forecast,randomUUID())).rejects.toThrow('仅可修改辅料预计到料日期');
  expect((await forms.read(p.designer,p.sourceId)).materialEvents).toEqual([]);
  const forecasted=await forms.materialEvent(p.designer,p.sourceId,secondAccessory!,forecast,randomUUID());
  expect(forecasted.materialEvents).toEqual([expect.objectContaining({materialId:secondAccessory,action:'修改预计日期',expectedDate:'2027-01-02',occurredAt:null,occurredDate:null})]);
  expect(await accessoryReadiness()).toEqual([false,false]);
  const afterDate=await readSewing();
  expect(afterDate.state).toBe('pending');
  expect(materialBlockers(afterDate)).toEqual(materialBlockers(waiting));

  const initial=await tasks.read(clerk,p.checkTaskId),notices=new DigitalProductionNotificationService(f.db);
  expect(initial.dueAt).not.toBeNull();
  const saveSupplement=async(priorTaskId:string,arrived:readonly string[])=>{
   const check=await execution.supplementCheck(clerk,p.sourceId,priorTaskId,randomUUID());
   expect(await execution.supplementCheck(clerk,p.sourceId,priorTaskId,randomUUID())).toEqual(check);
   expect(await tasks.read(clerk,check.taskId)).toMatchObject({state:'ready',dueAt:null,warningAt:null,deadlineMode:'unlimited',deadlineHint:'本轮辅料补收不单独计时'});
   const preview=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development'}});
   expect(preview.current.rows.find(row=>row.id==='accessory-receipt:'+check.taskId)).toMatchObject({kind:'unlimited',minutes:null,independent:true});
   expect(await notices.todo(clerk,check.taskId)).toMatchObject({dueAt:null,timing:{status:'unlimited'}});
   expect(await notices.todo(p.designer,check.taskId)).toBeNull();
   const state=await execution.read(clerk,p.sourceId);
   const items=[p.materialId,firstAccessory!,secondAccessory!].map(materialId=>({materialId,physical:materialId===p.materialId||arrived.includes(materialId),quantity:true,color:true,specification:true}));
   const note='TEST文员核对本轮材料，仍未到的辅料按原预计跟进';
   const input={taskId:check.taskId,expectedDocumentVersion:state.sheet.version,expectedVersion:state.materialVerification!.version,entries:items.map(item=>({...item,usage:'use' as const,note,confirmedWith:''})),note,result:'通过'};
   const newReceipt=arrived.find(id=>!state.materialReadiness?.find(material=>material.materialId===id)?.available)!;
   expect(state.materialVerification?.bulkRules?.find(row=>row.materialId===newReceipt)?.checks.physical).toMatchObject({canSelect:false,knownConflict:false});
   await expect(execution.saveMaterials(p.designer,p.sourceId,input,randomUUID())).rejects.toMatchObject({statusCode:404});
   await expect(execution.saveMaterials(clerk,p.sourceId,{...input,bulkChecks:[{materialId:newReceipt,field:'physical'}]},randomUUID())).rejects.toThrow('请逐项核实实物');
   const saved=await execution.saveMaterials(clerk,p.sourceId,input,randomUUID());
   return {taskId:check.taskId,submit:()=>execution.check(clerk,p.sourceId,{taskId:check.taskId,expectedVerificationVersion:saved.version,items,note,result:'通过'},randomUUID())};
  };
  const first=await saveSupplement(p.checkTaskId,[firstAccessory!]);
  expect(await accessoryReadiness()).toEqual([false,false]);
  expect(await received()).toEqual(new Set());
  await first.submit();
  expect(await accessoryReadiness()).toEqual([true,false]);
  expect(await received()).toEqual(new Set([firstAccessory]));
  const partiallyReady=await readSewing();
  expect(partiallyReady.state).toBe('pending');
  expect(materialBlockers(partiallyReady)).toEqual([`materials_ready:${secondAccessory}`]);

  // A later addition neither creates a new check nor clears the initial sewing debt.
  const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-LATER',supplierName:'TEST 新供方',supplierType:'fabric',changeReason:'TEST 线下交接'}));
  const beforeAdd=await forms.read(p.designer,p.sourceId);
  const material={...beforeAdd.document!.materials[0]!,materialId:randomUUID(),category:'辅料' as const,samplePurpose:'车缝' as const,
   name:'TEST 后加滑扣',supplierReference:supplier,supplier:'TEST 新供方',available:false,consumption:'',requiredThisRound:true,
   quantity:'100',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',designerHasMaterial:false,expectedDate:'2027-05-20'};
  await forms.changeProductionMaterial(p.designer,p.sourceId,{action:'增加',roundNumber:1,expectedDocumentVersion:beforeAdd.version,material,lineIds:[],lines:[]},randomUUID());
  await notices.runOnce();
  expect((await execution.read(clerk,p.sourceId)).tasks.filter(t=>t.taskKind==='development_material_recheck'&&t.state!=='completed')).toEqual([]);
  expect(materialBlockers(await readSewing())).toEqual([`materials_ready:${secondAccessory}`]);
  const second=await saveSupplement(first.taskId,[firstAccessory!,secondAccessory!]);
  expect(await accessoryReadiness()).toEqual([true,false]);
  expect(await received()).toEqual(new Set([firstAccessory]));
  expect((await readSewing()).state).toBe('pending');
  await second.submit();
  expect(await tasks.read(clerk,p.checkTaskId)).toMatchObject({enteredAt:initial.enteredAt,dueAt:initial.dueAt,completedAt:initial.completedAt});
  for(const receipt of [first,second]){
   const revisions=await f.db.query('SELECT due_at,warning_at,sla_basis FROM digital_production_deadline_revisions WHERE task_id=$1',[receipt.taskId]);
   expect(revisions.rows.length).toBeGreaterThan(0);
   for(const revision of revisions.rows)expect(revision).toMatchObject({due_at:null,warning_at:null,sla_basis:{parameterKey:'development_accessories',seconds:null,notificationEnabled:false}});
  }
  expect(await accessoryReadiness()).toEqual([true,true]);
  expect(await received()).toEqual(new Set([firstAccessory,secondAccessory]));
  expect(await readSewing()).toMatchObject({state:'ready',assigneeId:p.worker.actorId});
  const photo=await f.image(p.worker);
  await execution.recordUploadPurpose(p.worker,p.sourceId,photo,'车板成果',sewing.taskId);
  await execution.route(p.worker,p.sourceId,{taskId:sewing.taskId,note:'TEST actual sewing after both accessory checks',result:'通过',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]},randomUUID());
  expect((await readSewing()).state).toBe('completed');
  // An explicitly inherited receipt may enable a later paper round without
  // replacing the original round's timed check or starting before publication.
  const firstDocument=await forms.read(p.designer,p.sourceId);
  const revision={basedOnRound:1,document:{...firstDocument.document!,instructions:'TEST 新一轮重做纸样，沿用实收'},origin:'客户新增要求' as const,customerComment:'',internalProblem:'',explanation:'',
   categories:['尺寸' as const],affectedNodes:['纸样' as const,'裁板' as const,'车板' as const],outputKind:'整件样板' as const,
   boardBrief:{basisVersion:firstDocument.version,note:'TEST 原轮材料已齐',references:[],uploads:[]}};
  expect((await readDevelopmentRevisionPlan(f.db,p.sourceId,revision,firstDocument.document!)).inherited.development_materials?.taskId).toBe(second.taskId);
  await historicalBoardPublicationFixture(f.db,p.designer,p.sourceId,revision);
  const paper=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.routeVersion===2&&t.taskKind==='development_pattern')!;
  const publishedAt=(await f.db.query('SELECT published_at FROM digital_development_rounds WHERE source_id=$1 AND round_number=2',[p.sourceId])).rows[0].published_at.toISOString();
  expect(paper.enteredAt).toBe(publishedAt);
  expect(paper.dueAt).not.toBeNull();
 });
 it('PR03 retains completed material verification on a supervisor sewing-only remake while prices stay hidden and persisted',async()=>{
  const p=await sampleToTail({automatic:true}),supervisor=person('pattern-room-supervisor');
  const before=await forms.read(p.designer,p.sourceId),hidden=await forms.read(supervisor,p.sourceId);
  expect(hidden.canEdit).toBe(false);expect(hidden.document!.materials[0]!.unitPrice).toBeUndefined();
  const revision={basedOnRound:1,document:before.document!,origin:'内部发现' as const,customerComment:'',internalProblem:'TEST只重做车缝',explanation:'TEST不变的材料不能重新核配',categories:['车缝' as const],affectedNodes:['车板' as const],outputKind:'整件样板' as const};
  // The preview and native publication use this same reader; price-only
  // differences must not reopen physical work or mutate the saved document.
  const preview=await readDevelopmentRevisionPlan(f.db,p.sourceId,revision,hidden.document!);
  expect(preview.affectedNodes).not.toContain('核配');expect(preview.inherited.development_materials?.taskId).toBe(p.checkTaskId);
  const repriced=structuredClone(revision);repriced.document.materials[0]!.unitPrice='21';
  expect((await readDevelopmentRevisionPlan(f.db,p.sourceId,repriced,before.document!)).route).not.toContain('development_materials');
  const changed=structuredClone(revision);changed.document.materials[0]!.width='155';
  expect((await readDevelopmentRevisionPlan(f.db,p.sourceId,changed,before.document!)).route).toContain('development_materials');
  const orderId=(await f.db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[p.sourceId])).rows[0].order_id;
  const pending=await native.get(supervisor,orderId);
  await expect(native.requestRework(supervisor,orderId,{version:pending.version,roundId:pending.currentRoundId,
   reason:'TEST 不得绕过原尾查',reasonCategory:'other',attachmentIds:[],developmentNodes:['车板'],developmentProblems:['车缝'],
   developmentMaking:{expectedDocumentVersion:p.documentVersion,quantities:[1]}},randomUUID())).rejects.toMatchObject({statusCode:409});
  await confirmSample(p);
  const order=await native.get(supervisor,orderId),key=randomUUID(),input={version:order.version,roundId:order.currentRoundId,reason:'TEST仅车缝返工',reasonCategory:'other',attachmentIds:[],developmentNodes:['车板'],developmentProblems:['车缝'],developmentMaking:{expectedDocumentVersion:p.documentVersion,quantities:[1]}};
  await native.requestRework(supervisor,orderId,input,key);await native.requestRework(supervisor,orderId,input,key);
  const recorded=(await f.db.query('SELECT document,route_nodes,inherited,affected_nodes FROM digital_development_rounds WHERE source_id=$1 AND round_number=2',[p.sourceId])).rows[0];
  expect(recorded.route_nodes).not.toContain('development_materials');expect(recorded.affected_nodes).not.toContain('核配');
  expect(recorded.inherited.development_materials).toMatchObject({taskId:p.checkTaskId,roundNumber:1});
  expect(recorded.document.materials[0]).toMatchObject({materialId:p.materialId,unitPrice:'20'});
  expect((await forms.read(p.designer,p.sourceId)).document!.materials[0]!.unitPrice).toBe('20');
  expect((await forms.read(supervisor,p.sourceId)).document!.materials[0]!.unitPrice).toBeUndefined();
  expect((await f.db.query("SELECT count(*)::int n FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id) WHERE a.source_id=$1 AND t.route_version=2 AND a.task_kind IN ('development_materials','development_material_recheck')",[p.sourceId])).rows[0].n).toBe(0);
 });
 it('R5 binds a newly submitted first native order to the actual later development round, without inventing a historical link',async()=>{
  const p=await prepare('无',{withoutNative:true}),old=await forms.read(p.designer,p.sourceId);
  expect((await forms.readDocument(p.designer,p.sourceId)).printTiming).toBeUndefined();
  await historicalBoardPublicationFixture(f.db,p.designer,p.sourceId,{basedOnRound:1,document:old.document!,origin:'内部发现',customerComment:'',internalProblem:'TEST首个原执行尚未生成前的历史复版',explanation:'TEST真实首次衔接',categories:['版型'],affectedNodes:['纸样'],outputKind:'整件样板'},false);
  const created=await execution.patternOrder(p.designer,p.sourceId,category,randomUUID()),order=await native.get(p.designer,created.orderId);
  const client=await f.db.connect();try{
   expect(await developmentNativeRound(client,p.sourceId,2)).toBe(order.currentRoundId);
   expect(await developmentNativeRound(client,p.sourceId,1)).toBeNull();
  }finally{client.release();}
  expect(order.rounds).toHaveLength(1);expect(order.status).toBe('pending_assignment');
  expect((await forms.publishedVersion(p.designer,p.sourceId,1,old.version)).printTiming).toBeUndefined();
  const current=await forms.readDocument(p.designer,p.sourceId,2);
  expect(current.printTiming).toMatchObject({executionRoundId:order.currentRoundId,dispatchedOn:beijingCalendarDate()});
  expect(current.printTiming?.returnedOn).toBeUndefined();
 });
 const confirmSample=async(p:Awaited<ReturnType<typeof sampleToTail>>)=>{
  const current=(await forms.read(f.root,p.sourceId)).roundNumber??1;
  const tail=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.taskKind==='development_tail_check'&&t.routeVersion===current)!;
  const photo=await f.image(f.root);await execution.recordUploadPurpose(f.root,p.sourceId,photo,'尾查照片',tail.taskId);
  await execution.route(f.root,p.sourceId,{taskId:tail.taskId,note:'TEST真实尾查通过',result:'通过',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo],measurements:[{name:'胸围',values:['48']}]},randomUUID());
  const confirmation=(await execution.read(p.designer,p.sourceId)).tasks.find(t=>t.taskKind==='development_confirmation'&&t.routeVersion===current)!;
  const input={taskId:confirmation.taskId,note:'TEST设计师实际确认本轮',result:'通过' as const,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null},key=randomUUID();
  await execution.route(p.designer,p.sourceId,input,key);await execution.route(p.designer,p.sourceId,input,key);
 };
 it('finishes a still-current original paper and native sewing before the published board revision acquires its own execution',async()=>{
  const p=await prepare('无',{useClerk:true}),initial=await forms.read(p.designer,p.sourceId);
  const orderId=(await f.db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[p.sourceId])).rows[0].order_id;
  const oldNative=await native.get(f.root,orderId);
  const revision={basedOnRound:1,document:{...initial.document!,instructions:'TEST 本轮独立修改说明'},origin:'客户新增要求' as const,customerComment:'',internalProblem:'',explanation:'',
   categories:['尺寸' as const],affectedNodes:['纸样' as const,'裁板' as const,'车板' as const],outputKind:'整件样板' as const,
   boardBrief:{basisVersion:initial.version,note:'TEST 仍用原单独立办理',references:[],uploads:[]}};
  expect(await historicalBoardPublicationFixture(f.db,p.designer,p.sourceId,revision)).toMatchObject({sourceId:p.sourceId,roundNumber:2});
  const latest=await forms.read(p.designer,p.sourceId);
  expect(await developmentNativeRound(f.db,p.sourceId,2)).toBeNull();
  expect((await native.get(f.root,orderId)).currentRoundId).toBe(oldNative.currentRoundId);
  const readTask=async(kind:string,round:number)=>(await execution.read(f.root,p.sourceId)).tasks.find(task=>task.taskKind===kind&&task.routeVersion===round)!;
  const taskInput={note:'TEST 原工序本人提交',result:'通过' as const,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null};
  const finishPaper=async(paper:Awaited<ReturnType<typeof readTask>>,documentVersion:number)=>{
   const own=await artifact({...p,paper,documentVersion});
   const load={taskId:paper.taskId,attachmentIds:[],artifactRef:{id:own.artifactSetId,version:own.version,scopeRef:'整款'},note:'TEST 按任务原版实际完工'};
   const key=randomUUID();await execution.complete(p.worker,p.sourceId,load,key);await execution.complete(p.worker,p.sourceId,load,key);
   return own;
  };
  const nextPaper=await readTask('development_pattern',2);
  const prior=await finishPaper(p.paper,initial.version);
  expect((await readTask('development_pattern',2)).state).toBe(nextPaper.state);
  await execution.complete(p.worker,p.sourceId,{taskId:(await readTask('development_cutting',1)).taskId,attachmentIds:[],note:'TEST 原裁板完成'},randomUUID());
  const sewOld=await readTask('development_sewing',1),oldPhoto=await f.image(p.worker);
  await execution.recordUploadPurpose(p.worker,p.sourceId,oldPhoto,'车板成果',sewOld.taskId);
  await execution.route(p.worker,p.sourceId,{...taskInput,taskId:sewOld.taskId,attachmentIds:[oldPhoto]},randomUUID());
  expect((await native.get(f.root,orderId)).status).toBe('pending_confirmation');
  expect(await developmentNativeRound(f.db,p.sourceId,2)).toBeNull();
  const tail=await readTask('development_tail_check',1),tailPhoto=await f.image(f.root);
  const tailWork=await execution.read(f.root,p.sourceId);
  expect(tailWork.activeBoardTaskIds).toContain(tail.taskId);
  expect(await activeOriginalBoardTasks(f.db,p.sourceId,2,tailWork.tasks)).toMatchObject({activeBoardTaskIds:expect.arrayContaining([tail.taskId]),activeBoardTailTaskIds:[]});
  await execution.recordUploadPurpose(f.root,p.sourceId,tailPhoto,'尾查照片',tail.taskId);
  await execution.route(f.root,p.sourceId,{...taskInput,taskId:tail.taskId,attachmentIds:[tailPhoto],measurements:[{name:'胸围',values:['48']}]},randomUUID());
  const closing=await readTask('development_confirmation',1);
  expect((await execution.read(p.designer,p.sourceId)).activeBoardTaskIds).toContain(closing.taskId);
  await execution.route(p.designer,p.sourceId,{...taskInput,taskId:closing.taskId},randomUUID());
  const activated=await native.get(f.root,orderId);
  expect(activated.currentRoundId).not.toBe(oldNative.currentRoundId);expect(activated.status).toBe('pending_assignment');
  expect(await developmentNativeRound(f.db,p.sourceId,2)).toBe(activated.currentRoundId);
  expect((await native.get(f.root,orderId)).orderId).toBe(orderId);
  const personId=(await f.db.query('SELECT person_id FROM business_people WHERE app_user_id=$1',[p.worker.actorId])).rows[0].person_id;
  await native.assign(f.root,orderId,{roundId:activated.currentRoundId,version:activated.version,personId,amount:'5'},randomUUID());
  await arrangeTestRound(f.db,execution,f.root,p.sourceId,p.worker.actorId);
  const made=await finishPaper(await readTask('development_pattern',2),latest.version);
  expect(made.artifactSetId).not.toBe(prior.artifactSetId);
  await execution.complete(p.worker,p.sourceId,{taskId:(await readTask('development_cutting',2)).taskId,attachmentIds:[],note:'TEST 新轮裁板完成'},randomUUID());
  const sewn=await readTask('development_sewing',2),photo=await f.image(p.worker);
  await execution.recordUploadPurpose(p.worker,p.sourceId,photo,'车板成果',sewn.taskId);
  await execution.route(p.worker,p.sourceId,{...taskInput,taskId:sewn.taskId,attachmentIds:[photo]},randomUUID());
  expect((await readTask('development_sewing',2)).state).toBe('completed');
  const links=(await f.db.query("SELECT route_version,payload->>'nativeRoundId' AS native FROM digital_development_route_facts WHERE source_id=$1 AND kind='车板完成' ORDER BY route_version",[p.sourceId])).rows;
  expect(links).toEqual([{route_version:1,native:oldNative.currentRoundId},{route_version:2,native:activated.currentRoundId}]);
  expect((await f.db.query("SELECT a.task_kind FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND t.route_version=2 AND a.task_kind IN ('development_shipping','development_craft_dispatch','development_washing')",[p.sourceId])).rowCount).toBe(0);
 },120_000);
 it('C2 print uses the original board dispatch and the designer’s trusted return on different business dates',async()=>{
  const scene=await f.scene('2026-11-14T15:30:00.000Z');
  const run=<T>(fn:()=>Promise<T>)=>f.runtime.run(scene,f.root,fn);
  const p=await run(()=>sampleToTail()),initial=await run(()=>forms.readDocument(p.designer,p.sourceId));
  expect(initial.printTiming).toMatchObject({dispatchedOn:'2026-11-14',dispatchedDocumentVersion:initial.version});
  expect(initial.printTiming?.returnedOn).toBeUndefined();
  // The tail/board was already completed or is awaiting inspection. Only the
  // later signed designer confirmation supplies the return fact.
  await f.advance(scene,'2026-11-15T16:15:00.000Z');
  await run(()=>confirmSample(p));
  const [current,original]=await run(()=>Promise.all([forms.readDocument(p.designer,p.sourceId),forms.publishedVersion(p.designer,p.sourceId,1,initial.version)]));
  expect(current.printTiming).toEqual({...initial.printTiming,returnedOn:'2026-11-16'});
  expect(original.printTiming).toEqual(current.printTiming);
  await expect(run(()=>forms.publishedVersion(p.designer,p.sourceId,2,initial.version))).rejects.toMatchObject({statusCode:404});
  await expect(run(()=>forms.publishedVersion(person('worker-b'),p.sourceId,1,initial.version))).rejects.toMatchObject({statusCode:404});
  const completed=(await f.db.query(`SELECT e.event_id,e.task_id FROM digital_production_task_events e
   JOIN digital_production_task_access a USING(task_id) WHERE e.resource_kind='source' AND e.resource_id=$1
   AND e.event_kind='completed' AND a.task_kind='development_confirmation'`,[p.sourceId])).rows[0];
  await run(()=>tasks.correctTime(f.root,completed.task_id,{eventId:completed.event_id,occurredAt:null,reason:'TEST无可信收板时间'},randomUUID()));
  expect((await run(()=>forms.readDocument(p.designer,p.sourceId))).printTiming).toEqual(initial.printTiming);
  await f.advance(scene,'2026-11-16T16:15:00.000Z');
  await run(()=>tasks.correctTime(f.root,completed.task_id,{
   eventId:completed.event_id,occurredAt:'2026-11-16T16:00:00.000Z',reason:'TEST核实同一份实物确认时间',
  },randomUUID()));
  expect((await run(()=>forms.publishedVersion(p.designer,p.sourceId,1,initial.version))).printTiming).toEqual({...initial.printTiming,returnedOn:'2026-11-17'});
 });
 it.each([{confirmFirst:true,amount:'7',total:'17.00',reasonLength:2000},{confirmFirst:false,amount:'0',total:'10.00',reasonLength:2001},{confirmFirst:true,amount:'7',total:'17.00',reasonLength:4000}])('R5 creates a separate native whole remake and uses only its explicitly approved amount ($amount, revision $reasonLength)',async({confirmFirst,amount,total,reasonLength})=>{
  const p=await sampleToTail();if(confirmFirst)await confirmSample(p);
  const orderId=(await f.db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[p.sourceId])).rows[0].order_id;
  const initial=(await native.get(f.root,orderId)).currentRoundId;
  const rounds=new DevelopmentRoundService(f.db,true,native),old=await forms.read(p.designer,p.sourceId);
  const revision={basedOnRound:1,document:{...old.document!,instructions:'TEST第二轮实际制作说明，保留完整修订资料'},origin:'内部发现' as const,customerComment:'',internalProblem:'改'.repeat(reasonLength),explanation:'TEST独立制作，不借旧工资',categories:['车缝' as const],affectedNodes:['裁板' as const,'车板' as const],outputKind:'整件样板' as const};
  if(!confirmFirst){
   await expect(rounds.save(p.designer,p.sourceId,{expectedDraftVersion:0,revision},randomUUID())).rejects.toMatchObject({statusCode:409});
   expect((await native.get(f.root,orderId)).currentRoundId).toBe(initial);
   await confirmSample(p);
  }
  const saved=await rounds.save(p.designer,p.sourceId,{expectedDraftVersion:0,revision},randomUUID()),key=randomUUID(),input={expectedDraftVersion:saved.draftVersion,basedOnRound:1};
  await rounds.publish(p.designer,p.sourceId,input,key);await rounds.publish(p.designer,p.sourceId,input,key);
  let order=await native.get(f.root,orderId);expect(order.currentRoundId).not.toBe(initial);const remake=order.currentRoundId;
  expect(order.status).toBe('pending_assignment');
  const newPrint=await forms.readDocument(p.designer,p.sourceId,2);
  expect(newPrint.printTiming).toMatchObject({executionRoundId:remake,dispatchedDocumentVersion:newPrint.version});
  expect((await forms.read(p.designer,p.sourceId)).document!.instructions).toBe(revision.document.instructions);
  expect((await f.db.query('SELECT request_reason FROM pattern_room_rounds WHERE round_id=$1',[remake])).rows[0].request_reason).toBe(revision.internalProblem.slice(0,2000));
  expect((await f.db.query('SELECT internal_problem,explanation FROM digital_development_rounds WHERE source_id=$1 AND round_number=2',[p.sourceId])).rows[0]).toEqual({internal_problem:revision.internalProblem,explanation:revision.explanation});
  expect((await f.db.query('SELECT round_type,agreed_amount FROM pattern_room_rounds WHERE round_id=$1',[remake])).rows[0]).toEqual({round_type:'rework',agreed_amount:null});
  const personId=(await f.db.query('SELECT person_id FROM business_people WHERE app_user_id=$1',[p.worker.actorId])).rows[0].person_id;
  await expect(native.assign(f.root,orderId,{roundId:remake,version:order.version,personId},randomUUID())).rejects.toMatchObject({statusCode:400});
  order=await native.assign(f.root,orderId,{roundId:remake,version:order.version,personId,amount},randomUUID());
  await arrangeTestRound(f.db,execution,f.root,p.sourceId,p.worker.actorId);
  const cut=(await execution.read(p.worker,p.sourceId)).tasks.find(t=>t.taskKind==='development_cutting'&&t.routeVersion===2)!;
  await execution.complete(p.worker,p.sourceId,{taskId:cut.taskId,attachmentIds:[],note:'TEST第二轮实际裁板'},randomUUID());
  const sewing=(await execution.read(p.worker,p.sourceId)).tasks.find(t=>t.taskKind==='development_sewing'&&t.routeVersion===2)!,photo=await f.image(p.worker);
  await execution.recordUploadPurpose(p.worker,p.sourceId,photo,'车板成果',sewing.taskId);
  const sewInput={taskId:sewing.taskId,note:'TEST第二轮实际车板',result:'通过' as const,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]},sewKey=randomUUID();
  await execution.route(p.worker,p.sourceId,sewInput,sewKey);await execution.route(p.worker,p.sourceId,sewInput,sewKey);
  expect((await f.db.query('SELECT count(*)::int n FROM pattern_room_segments WHERE round_id=$1 AND wage_eligible_at IS NOT NULL',[remake])).rows[0].n).toBe(0);
  await confirmSample(p);
  const rows=(await f.db.query('SELECT round_id,amount::text,wage_eligible_at FROM pattern_room_segments WHERE round_id=ANY($1::uuid[]) ORDER BY round_id',[[initial,remake]])).rows;
  expect(rows).toHaveLength(2);expect(Number(rows.find(row=>row.round_id===initial).amount)).toBe(10);expect(Number(rows.find(row=>row.round_id===remake).amount)).toBe(Number(amount));
  expect(rows.find(row=>row.round_id===initial).wage_eligible_at).not.toBeNull();
  expect(rows.find(row=>row.round_id===remake).wage_eligible_at===null).toBe(amount==='0');
  expect((await forms.publishedVersion(p.designer,p.sourceId,2,newPrint.version)).printTiming).toMatchObject({
   executionRoundId:remake,dispatchedDocumentVersion:newPrint.version,returnedOn:beijingCalendarDate(),
  });
  // The original release no longer relies on the second confirmation to fill
  // first-round native timing: both rounds record their own actual receipt.
  const first=(await forms.publishedVersion(p.designer,p.sourceId,1,old.version)).printTiming;
  expect(first?.executionRoundId).toBe(initial);
  expect(first?.returnedOn).toBe(beijingCalendarDate());
  const facts=(await f.db.query("SELECT route_version,kind,payload->>'nativeRoundId' native_id FROM digital_development_route_facts WHERE source_id=$1 AND route_version=2 AND kind IN ('车板完成','最终设计确认')",[p.sourceId])).rows;
  expect(facts).toHaveLength(2);expect(facts.every(row=>row.native_id===remake)).toBe(true);
  const reporting=new ManagementReportingService(f.db),query=ReportQuerySchema.parse({from:'2026-01-01',to:'2026-12-31',q:old.designStyleNo,limit:100});
  const page=await reporting.report(f.root,'wages',query,1),exported=await reporting.exportData(f.root,'wages',query);
  expect(page.rows).toHaveLength(amount==='0'?1:2);expect(exported.data.rows).toHaveLength(page.rows.length);
  expect(page.totals).toEqual(exported.data.totals);expect(page.totals.wageAmount).toBe(total);
 });
 it('records the initial tail form time without turning an unknown or date-only inspection into a live event',async()=>{
  for(const mode of ['unknown','date','instant','current']){
   const p=await sampleToTail(),taskId=p.tail.taskId;
   const image=await f.image(f.root);
   await execution.recordUploadPurpose(f.root,p.sourceId,image,'尾查照片',taskId);
   const form=new FormData();
   form.set('actualTimeMode',mode);
   const at=businessNow().toISOString(),date=beijingCalendarDate(new Date(at));
   if(mode==='date')form.set('actualDate',date);
   if(mode==='instant')form.set('actualAt',new Date(Date.parse(at)+8*3600000).toISOString().slice(0,-1));
   const request=initialTailSubmission(form,{taskId,result:'通过',note:'',attachmentIds:[image],reportAttachmentIds:[]});
   await execution.route(f.root,p.sourceId,request,randomUUID());
   const fact=(await f.db.query("SELECT payload FROM digital_development_route_facts WHERE task_id=$1 AND kind='尾查通过'",[taskId])).rows[0].payload;
   expect(fact).toMatchObject({actualCompletedAt:mode==='instant'?at:mode==='current'?expect.any(String):null,
    actualCompletedDate:mode==='date'?date:null,timeQuality:mode==='current'?'现场登记':mode==='unknown'?'缺失':'补报未核实'});
  }
 });
 it('keeps report images separate from inspection photos on the same tail without manual measurements or a note',async()=>{
  const s=await sampleToTail(),taskId=s.tail.taskId;
  const report=await f.image(f.root),photo=await f.image(f.root);
  for(const id of [report,photo])await execution.recordUploadPurpose(f.root,s.sourceId,id,'尾查照片',taskId);
  const input={taskId,note:'',result:'通过' as const,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo,report],reportAttachmentIds:[report]};
  await expect(execution.route(f.root,s.sourceId,{...input,attachmentIds:[]},randomUUID())).rejects.toThrow();
  await expect(execution.route(f.root,s.sourceId,{...input,reportAttachmentIds:[randomUUID()]},randomUUID())).rejects.toThrow();
  await execution.route(f.root,s.sourceId,input,randomUUID());
  const view=await execution.read(s.designer,s.sourceId);
  const tail=view.routeFacts.find(row=>row.taskId===taskId)!;
  expect(tail.payload).toMatchObject({attachmentIds:[photo,report],reportAttachmentIds:[report],note:''});
  expect(tail.payload.inspection).toBeUndefined();
  expect(view.tasks.find(row=>row.taskKind==='development_confirmation')).toMatchObject({state:'ready',assigneeId:s.designer.actorId});
 });
 it('directly returns to the actual maker, supports supervisor transfer and repeated inspection without another wage',async()=>{
  const manager=person('pattern-room-supervisor'),provider=new DigitalProductionNotificationService(f.db);
  const master={...f.root,authorizationCapability:'access:admin',authorizationCapabilities:['access:admin','master_data:manage']};
  const peer=person('worker-b'),other={...peer,actorRoles:[...peer.actorRoles,'pattern_room_worker']};
  const extra=await f.access.assignRole(master,{userId:other.actorId,roleCode:'pattern_room_worker',reason:'TEST second qualified maker'});
  try{
  const p=await sampleToTail(),photo=await f.image(f.root);
  await execution.recordUploadPurpose(f.root,p.sourceId,photo,'尾查照片',p.tail.taskId);
  const back={taskId:p.tail.taskId,note:'',result:'退回' as const,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]};
  await expect(execution.route(f.root,p.sourceId,{...back,nextAssigneeId:other.actorId},randomUUID())).rejects.toThrow();
  const key=randomUUID();
  await execution.route(f.root,p.sourceId,back,key);
  await execution.route(f.root,p.sourceId,back,key);
  const issue=(await technical.read(manager,p.sourceId)).patches[0]!;
  expect(issue.decision).toBeNull();expect(issue.workTaskId).toBeTruthy();
  const workId=issue.workTaskId!;
  const snapshot=async()=> (await f.db.query('SELECT r.round_id,segment_id,person_id,amount::text FROM pattern_room_segments s JOIN pattern_room_rounds r USING(round_id) WHERE r.order_id=$1',[issue.nativeOrderId])).rows;
  const original=await snapshot();expect(original).toHaveLength(1);
  const search=(await forms.read(manager,p.sourceId)).designStyleNo;
  const board=async(kind:string|null,id?:string)=>{
   await new JourneyFactRepository(f.db).buildOne({kind:'source',id:p.sourceId});
   for(const listReadMode of ['legacy','indexed'] as const){
    const ws=new DevelopmentWorkspaceQuery(new DigitalJourneyQuery(f.db,{listReadMode}));
    const result=await ws.pattern(manager,PatternWorkspaceFilterSchema.parse({scope:'all',lane:'check',search}));
    const items=result.items.filter(row=>row.sourceId===p.sourceId);
    expect(items.map(row=>row.node.key)).toEqual(kind?[kind]:[]);
    expect(result.boardPreview?.filter(row=>row.sourceId===p.sourceId)).toEqual(items);
    if(id)expect(items[0]!.node.owner?.id).toBe(id);
   }
  };
  await board('development_patch',p.worker.actorId);
  expect(await provider.todo(manager,issue.issueId)).toBeNull();
  expect(await provider.todo(p.worker,workId)).toMatchObject({taskTitle:'退回补做'});
  expect(await provider.todo(person('development-clerk'),workId)).toBeNull();
  expect((await provider.todoCounts(p.worker)).totalCount).toBe((await provider.todos(p.worker)).length);
  const resource={kind:'source' as const,id:p.sourceId};
  await tasks.controlResource(f.root,resource,'pause','TEST pause',randomUUID());
  await expect(technical.completePatch(p.worker,p.sourceId,{taskId:workId,note:'',attachmentIds:[]},randomUUID())).rejects.toThrow();
  await tasks.controlResource(f.root,resource,'resume','TEST resume',randomUUID());
  for(const denied of [p.designer,person('development-clerk'),p.worker,p.tail.assigneeId&&Object.values(f.people).find(a=>a.actorId===p.tail.assigneeId)!].filter(Boolean)){
   await expect(tasks.reassign(denied as typeof p.worker,workId,other.actorId,randomUUID())).rejects.toThrow();
  }
  await tasks.reassign(manager,workId,other.actorId,randomUUID());
  expect(await provider.todo(p.worker,workId)).toBeNull();
  expect(await provider.todo(other,workId)).toMatchObject({recipientUserId:other.actorId});
  await board('development_patch',other.actorId);
  await expect(technical.completePatch(p.worker,p.sourceId,{taskId:workId,note:'',attachmentIds:[]},randomUUID())).rejects.toThrow();
  for(const result of ['退回','通过']){
   const patch=(await execution.read(other,p.sourceId)).tasks.filter(t=>t.taskKind==='development_patch'&&t.state==='ready');
   expect(patch).toHaveLength(1);expect(patch[0]!.assigneeId).toBe(other.actorId);
   const id=patch[0]!.taskId;
   const actions=await Promise.allSettled([randomUUID(),randomUUID()].map(k=>technical.completePatch(other,p.sourceId,{taskId:id,note:'',attachmentIds:[]},k)));
   expect(actions.filter(a=>a.status==='fulfilled')).toHaveLength(1);
   const done=(await tasks.read(f.root,id)).completedAt!;
   const tail=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch_tail_check'&&t.state==='ready')!;
   expect(tail).toMatchObject({enteredAt:done,warningAt:new Date(Date.parse(done)+21*60000).toISOString(),dueAt:new Date(Date.parse(done)+30*60000).toISOString()});
   await board('development_patch_tail_check');
   const image=await f.image(f.root);await execution.recordUploadPurpose(f.root,p.sourceId,image,'尾查照片',tail.taskId);
   await technical.completePatch(f.root,p.sourceId,{taskId:tail.taskId,note:'',result,attachmentIds:[image],reportAttachmentIds:[image]},randomUUID());
   expect((await boardSampleGate(f.db,p.sourceId,1)).ready).toBe(false);
   if(result==='退回')await board('development_patch',other.actorId);
  }
  await board('development_patch_confirmation');
  const confirmation=(await execution.read(p.designer,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch_confirmation')!;
  const input={taskId:confirmation.taskId,note:'TEST确认',attachmentIds:[]},confirmKey=randomUUID();
  await technical.completePatch(p.designer,p.sourceId,input,confirmKey);await technical.completePatch(p.designer,p.sourceId,input,confirmKey);
  expect(await boardSampleGate(f.db,p.sourceId,1)).toMatchObject({ready:true});
  expect((await forms.read(f.root,p.sourceId)).roundNumber).toBe(1);
  await board(null);
  expect(await snapshot()).toEqual(original);
  expect((await f.db.query('SELECT count(*)::int n FROM pattern_room_segments WHERE round_id=$1 AND wage_eligible_at IS NOT NULL',[original[0].round_id])).rows[0].n).toBe(1);
  }finally{await f.access.revokeRole(master,extra.assignmentId,'TEST restore worker');}
 });
 // Before the upgrade a return stopped after the fact and issue. Construct that
 // historical boundary without exposing a way to bypass today's routing API.
 const oldReturn=async()=>{
  const p=await sampleToTail(),photo=await f.image(f.root),issueId=randomUUID();
  await execution.recordUploadPurpose(f.root,p.sourceId,photo,'尾查照片',p.tail.taskId);
  const payload={taskId:p.tail.taskId,note:'TEST historical tail',result:'退回' as const,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo],measurements:[{name:'胸围',values:['48']}]};
  const db=await f.db.connect();
  try{
   await db.query('BEGIN');
   await new DevelopmentRouteService(f.db,native).complete(db,f.root,p.sourceId,payload,randomUUID());
   await db.query('INSERT INTO digital_development_patch_issues(issue_id,source_id,round_number,tail_task_id,payload,created_by,created_at) VALUES($1,$2,1,$3,$4,$5,CURRENT_TIMESTAMP)',[issueId,p.sourceId,p.tail.taskId,JSON.stringify(payload),f.root.actorId]);
   await db.query('COMMIT');
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  return {p,issue:(await technical.read(f.root,p.sourceId)).patches[0]!};
 };
 it('resumes a historical undecided return from the original maker inbox exactly once with no pricing or extra round',async()=>{
  const {p,issue}=await oldReturn(),manager=person('pattern-room-supervisor'),provider=new DigitalProductionNotificationService(f.db);
  const actor=p.worker;
  const pending=await provider.todo(actor,issue.issueId);
  expect(pending).toMatchObject({taskTitle:'旧单退回待补做',recipientUserId:actor.actorId});
  expect(await provider.todo(manager,issue.issueId)).toBeNull();
  expect(await provider.todo(p.designer,issue.issueId)).toBeNull();
  const app=Fastify();
  registerTodoRoutes(app,{service:new TodoService(f.db,undefined,undefined,undefined,provider),authenticate:async()=>({
   id:actor.actorId,displayName:'TEST original maker',businessRoles:actor.actorRoles,capabilities:actor.authorizationCapabilities??[],
  })});
  const search=(await forms.read(actor,p.sourceId)).designStyleNo;
  const response=await app.inject({method:'GET',url:`/todos/mine?module=digital_production&q=${encodeURIComponent(search)}`,headers:{cookie:'dx_rework_session=test'}});
  expect(response.statusCode).toBe(200);
  expect(TodoListResponseSchema.parse(response.json()).todos.some(t=>t.todoId===issue.issueId)).toBe(true);
  await app.close();
  const decision={issueId:issue.issueId,expectedVersion:1,decision:'patch',reusableArtifacts:true,reason:'TEST old URL'};
  await expect(technical.decidePatch(p.designer,p.sourceId,decision,randomUUID())).rejects.toMatchObject({statusCode:403});
  await expect(technical.decidePatch(manager,p.sourceId,decision,randomUUID())).rejects.toMatchObject({statusCode:409});
  await expect(technical.resumePatch(p.designer,p.sourceId,issue.issueId,randomUUID())).rejects.toThrow();
  const resource={kind:'source' as const,id:p.sourceId};
  await tasks.controlResource(f.root,resource,'pause','TEST paused old order',randomUUID());
  expect(await provider.todo(actor,issue.issueId)).toBeNull();
  await expect(technical.resumePatch(actor,p.sourceId,issue.issueId,randomUUID())).rejects.toMatchObject({statusCode:409});
  await tasks.controlResource(f.root,resource,'resume','TEST restore original issue',randomUUID());
  expect(await provider.todo(actor,issue.issueId)).toBeTruthy();
  const actions=await Promise.allSettled([randomUUID(),randomUUID()].map(id=>technical.resumePatch(actor,p.sourceId,issue.issueId,id)));
  expect(actions.filter(a=>a.status==='fulfilled')).toHaveLength(1);
  expect(actions.find(a=>a.status==='rejected')?.reason).toMatchObject({statusCode:409});
  expect(await provider.todo(actor,issue.issueId)).toBeNull();
  const work=(await execution.read(actor,p.sourceId)).tasks.filter(t=>t.taskKind==='development_patch');
  expect(work).toMatchObject([{state:'ready',assigneeId:actor.actorId}]);
  expect(await provider.todo(actor,work[0]!.taskId)).toBeTruthy();
  expect((await native.get(manager,issue.nativeOrderId!)).status).toBe('pending_confirmation');
  await technical.completePatch(actor,p.sourceId,{taskId:work[0]!.taskId,note:'',attachmentIds:[]},randomUUID());
  expect((await execution.read(f.root,p.sourceId)).tasks.filter(t=>t.taskKind==='development_patch_tail_check')).toMatchObject([{state:'ready'}]);
 });
 // Preserve the previous priced, already-dispatched work and its wage history,
 // including Root's native exception. No live user action can create this fixture.
 const legacyPaidPatch=async(recipient:'worker'|'root')=>{
  const {p,issue}=await oldReturn(),db=await f.db.connect();
  try{
   await db.query('BEGIN');
   const order=await native.get(f.root,issue.nativeOrderId!);
   await db.query("INSERT INTO digital_development_patch_decisions(issue_id,decision,reusable_artifacts,reason,decided_by,decided_at) VALUES($1,'patch',true,'TEST historical approval',$2,CURRENT_TIMESTAMP)",[issue.issueId,f.root.actorId]);
   await native.inTransaction(db).requestDevelopmentPatch(f.root,order.orderId,{roundId:order.currentRoundId,version:order.version,reason:'TEST historic dispatch',reasonCategory:'workmanship',attachmentIds:[],developmentNodes:['车板'],developmentProblems:['其他']},randomUUID(),issue.issueId);
   const route=(await db.query('SELECT route_instance_id FROM digital_production_tasks WHERE task_id=$1',[issue.tailTaskId])).rows[0];
   const work=await tasks.createWithClient(db,f.root,{resource:{kind:'source',id:p.sourceId},kind:'development_patch',routeId:route.route_instance_id,routeVersion:1,occurrence:1,assigneeId:null,predecessors:[issue.tailTaskId],conditions:['pattern_assignment_ready']});
   await db.query("INSERT INTO digital_development_patch_tasks(issue_id,purpose,task_id) VALUES($1,'work',$2)",[issue.issueId,work.taskId]);
   await db.query('COMMIT');
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  let order=await native.get(f.root,issue.nativeOrderId!);expect(order.status).toBe('pending_assignment');
  const executor=recipient==='root'?f.root:p.worker;
  const existing=(await f.db.query('SELECT person_id FROM business_people WHERE app_user_id=$1 AND active',[executor.actorId])).rows[0];
  const workerPerson=existing?.person_id??(await f.access.createPerson({...f.root,authorizationCapability:'master_data:manage'},
   {personType:'internal',appUserId:executor.actorId,displayName:'TEST Root补片本人',aliases:[],reason:'TEST native Root self-work'})).personId;
  order=await native.assign(f.root,order.orderId,{roundId:order.currentRoundId,version:order.version,personId:workerPerson,amount:'3'},randomUUID());
  const patch=(await execution.read(executor,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch')!;expect(patch.state).toBe('ready');
  return {p,executor,patch,order};
 };
 it.each(['worker','root'] as const)('keeps an already priced legacy repair intact when its recheck is returned directly and later handed over (%s)',async recipient=>{
  const {p,executor,patch,order}=await legacyPaidPatch(recipient);
  const photo=await f.image(executor);
  await execution.recordUploadPurpose(executor,p.sourceId,photo,'补做成果',patch.taskId);
  await technical.completePatch(executor,p.sourceId,{taskId:patch.taskId,note:'TEST旧单补做完成',attachmentIds:[photo]},randomUUID());
  for(const result of ['退回','通过']){
   const tail=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch_tail_check'&&t.state==='ready')!;
   const evidence=await f.image(f.root);
   await execution.recordUploadPurpose(f.root,p.sourceId,evidence,'尾查照片',tail.taskId);
   await technical.completePatch(f.root,p.sourceId,{taskId:tail.taskId,result,note:'',attachmentIds:[evidence]},randomUUID());
   if(result==='退回'){
    const work=(await execution.read(executor,p.sourceId)).tasks.filter(t=>t.taskKind==='development_patch'&&t.state==='ready');
    expect(work).toHaveLength(1);expect(work[0]!.assigneeId).toBe(executor.actorId);
    if(recipient==='root'){
     expect((await f.db.query("SELECT 1 FROM user_role_assignments WHERE user_id=$1 AND role_code='pattern_room_worker' AND revoked_at IS NULL",[executor.actorId])).rowCount).toBe(0);
     await expect(technical.completePatch(p.worker,p.sourceId,{taskId:work[0]!.taskId,note:'',attachmentIds:[]},randomUUID())).rejects.toThrow();
    }
    await technical.completePatch(executor,p.sourceId,{taskId:work[0]!.taskId,note:'',attachmentIds:[]},randomUUID());
   }
  }
  expect(await boardSampleGate(f.db,p.sourceId,1)).toMatchObject({ready:false,message:expect.stringContaining('内部交接')});
  const confirm=(await execution.read(p.designer,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch_confirmation')!;
  await technical.completePatch(p.designer,p.sourceId,{taskId:confirm.taskId,note:'TEST设计收件',attachmentIds:[]},randomUUID());
  expect(await boardSampleGate(f.db,p.sourceId,1)).toMatchObject({ready:true});
  expect((await native.get(f.root,order.orderId)).currentRoundId).toBe(order.currentRoundId);
  const wages=(await f.db.query('SELECT amount::text,wage_eligible_at FROM pattern_room_segments WHERE round_id=$1',[order.currentRoundId])).rows;
  expect(wages).toHaveLength(1);expect(Number(wages[0].amount)).toBe(3);expect(wages[0].wage_eligible_at).not.toBeNull();
 });
 it.each(['worker','root'] as const)('retains a historically priced execution, authorization and original wage (%s)',async recipient=>{
  const {p,executor,patch,order}=await legacyPaidPatch(recipient);
  const pendingCalculation=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development'}});expect(pendingCalculation.current.rows.find(row=>row.id===`patch-task:${patch.taskId}`)).toMatchObject({kind:'unknown',minutes:null,start:{at:patch.enteredAt},end:{at:null,reasons:['未设置本岗位时限，暂不判逾期']}});
  expect(patch).toMatchObject({deadlineHint:'未设置本岗位时限，暂不判逾期',dueAt:null});
  const recorded=(await tasks.history(f.root,patch.taskId)).revisions.at(-1);
  expect(recorded).toMatchObject({dueAt:null,deadlineHint:patch.deadlineHint});
  expect(recorded).not.toHaveProperty('sla_basis');
  const personal=await new DigitalProductionNotificationService(f.db).todo(executor,patch.taskId);
  if(recipient==='root')expect(personal).toBeNull();
  else expect(personal).toMatchObject({timing:{status:'unknown',reason:patch.deadlineHint}});
  if(recipient==='root')expect((await f.db.query("SELECT count(*)::int n FROM user_role_assignments WHERE user_id=$1 AND role_code='pattern_room_worker' AND revoked_at IS NULL",[f.root.actorId])).rows[0].n).toBe(0);
  await expect(tasks.reassign(f.root,patch.taskId,p.worker.actorId,randomUUID())).rejects.toMatchObject({statusCode:409});
  const workPhoto=await f.image(executor);await execution.recordUploadPurpose(executor,p.sourceId,workPhoto,'补做成果',patch.taskId);
  await technical.completePatch(executor,p.sourceId,{taskId:patch.taskId,note:'TEST实际新增补片完成',attachmentIds:[workPhoto]},randomUUID());
  const tail=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch_tail_check')!,tailPhoto=await f.image(f.root);await execution.recordUploadPurpose(f.root,p.sourceId,tailPhoto,'尾查照片',tail.taskId);
  const done=(await tasks.read(f.root,patch.taskId)).completedAt!;
  expect(tail).toMatchObject({state:'ready',enteredAt:done,warningAt:new Date(Date.parse(done)+21*60000).toISOString(),dueAt:new Date(Date.parse(done)+30*60000).toISOString()});
  const tailCalculation=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development'}});expect(tailCalculation.current.rows.find(row=>row.id===`patch-task:${tail.taskId}`)).toMatchObject({kind:'duration',minutes:30});
  await technical.completePatch(f.root,p.sourceId,{taskId:tail.taskId,note:'TEST补做尾查合格',attachmentIds:[tailPhoto],measurements:[{name:'胸围',values:['48']}]},randomUUID());
  expect(await boardSampleGate(f.db,p.sourceId,1)).toMatchObject({ready:false,message:expect.stringContaining('内部交接')});
  expect((await f.db.query('SELECT count(*)::int n FROM pattern_room_segments WHERE round_id=$1 AND wage_eligible_at IS NOT NULL',[order.currentRoundId])).rows[0].n).toBe(0);
  const confirmation=(await execution.read(p.designer,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch_confirmation')!;
  const confirmInput={taskId:confirmation.taskId,note:'TEST设计实际收到本次补做',attachmentIds:[]},confirmKey=randomUUID();await technical.completePatch(p.designer,p.sourceId,confirmInput,confirmKey);await technical.completePatch(p.designer,p.sourceId,confirmInput,confirmKey);
  expect(await boardSampleGate(f.db,p.sourceId,1)).toMatchObject({ready:true});
  expect((await forms.read(f.root,p.sourceId)).roundNumber).toBe(1);
  const wages=(await f.db.query('SELECT amount::text,wage_eligible_at FROM pattern_room_segments WHERE round_id=$1',[order.currentRoundId])).rows;expect(wages).toHaveLength(1);expect(Number(wages[0].amount)).toBe(3);expect(wages[0].wage_eligible_at).not.toBeNull();
  expect((await technical.read(f.root,p.sourceId)).cycle?.completedAt).not.toBeNull();
 });
 it('rejects an internal revision with changed technical basis and no paper path before cancelling the old round',async()=>{
  const p=await sampleToTail({automatic:true}),rounds=new DevelopmentRoundService(f.db,true,native),old=await forms.read(p.designer,p.sourceId),document=structuredClone(old.document!);
  await confirmSample(p);
  document.materials[0]!.width='155';
  const revision={basedOnRound:1,document,origin:'内部发现' as const,customerComment:'',internalProblem:'TEST主料规格改变须重核技术成果',explanation:'TEST preserve old work on rejection',categories:['面料' as const],affectedNodes:['车板' as const],outputKind:'整件样板' as const};
  const draft=await rounds.save(p.designer,p.sourceId,{expectedDraftVersion:0,revision},randomUUID());
  await expect(rounds.publish(p.designer,p.sourceId,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID())).rejects.toMatchObject({statusCode:409});
  expect((await forms.read(p.designer,p.sourceId)).roundNumber).toBe(1);expect((await tasks.read(f.root,p.tail.taskId)).state).toBe('completed');
  expect((await rounds.read(p.designer,p.sourceId)).draft?.version).toBe(draft.draftVersion);
  expect((await f.db.query('SELECT count(*)::int n FROM digital_development_rounds WHERE source_id=$1',[p.sourceId])).rows[0].n).toBe(0);
  const next=await rounds.save(p.designer,p.sourceId,{expectedDraftVersion:draft.draftVersion,revision:{...revision,affectedNodes:['纸样','裁板','车板']}},randomUUID());
  await rounds.publish(p.designer,p.sourceId,{expectedDraftVersion:next.draftVersion,basedOnRound:1},randomUUID());
  expect((await forms.read(p.designer,p.sourceId)).roundNumber).toBe(2);
  const finalRound=(await rounds.read(p.designer,p.sourceId)).rounds.at(-1)!;
  expect(finalRound.routeNodes).toContain('development_pattern');expect(finalRound.routeNodes).toContain('development_materials');
  const revised=(await forms.read(p.designer,p.sourceId)).document!.materials[0]!;
  expect(revised.materialId).not.toBe(p.materialId);expect(revised.width).toBe('155');expect(revised.unitPrice).toBe('20');
  expect((await forms.read(p.worker,p.sourceId)).document!.materials[0]!.unitPrice).toBeUndefined();
 });
 const startPatch=async()=>{
  const p=await sampleToTail(),photo=await f.image(f.root);
  await execution.recordUploadPurpose(f.root,p.sourceId,photo,'尾查照片',p.tail.taskId);
  await execution.route(f.root,p.sourceId,{taskId:p.tail.taskId,note:'',result:'退回',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[photo]},randomUUID());
  const patch=(await execution.read(p.worker,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch')!;
  expect(patch.state).toBe('ready');
  return {p,patch,executor:p.worker};
 };
 it('leaves a passing tail alone and returns to the maker even without a supervisor',async()=>{
  const manager=person('pattern-room-supervisor'),provider=new DigitalProductionNotificationService(f.db);
  const normal=await sampleToTail();await confirmSample(normal);
  expect((await technical.read(manager,normal.sourceId)).patches).toEqual([]);
  expect((await provider.todos(manager)).some(t=>t.route.entityId===normal.tail.taskId)).toBe(false);
  const {p,patch}=await startPatch();
  const master={...f.root,authorizationCapability:'access:admin',authorizationCapabilities:['access:admin','master_data:manage']};
  const roleCode='pattern_room_supervisor';
  const assignment=(await f.db.query('SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code=$2 AND revoked_at IS NULL',[manager.actorId,roleCode])).rows[0];
  await f.access.revokeRole(master,assignment.assignment_id,'TEST supervisor change');
  try{
   expect(await provider.todo(manager,patch.taskId)).toBeNull();
   expect(await provider.todo(p.worker,patch.taskId)).toMatchObject({recipientUserId:p.worker.actorId});
   await expect(tasks.reassign(manager,patch.taskId,p.worker.actorId,randomUUID())).rejects.toThrow();
  }finally{await f.access.assignRole(master,{userId:manager.actorId,roleCode,reason:'TEST restore supervisor'});}
  await tasks.controlResource(f.root,{kind:'source',id:p.sourceId},'cancel','TEST cancel returned order',randomUUID());
  expect(await provider.todo(p.worker,patch.taskId)).toBeNull();
 });
 it('rejects the previous new-round decision and keeps a single original execution',async()=>{
  const {p,patch}=await startPatch(),issue=(await technical.read(f.root,p.sourceId)).patches[0]!;
  await expect(technical.decidePatch(f.root,p.sourceId,{issueId:issue.issueId,expectedVersion:1,decision:'new_round',making:{expectedDocumentVersion:p.documentVersion,quantities:[1]},reusableArtifacts:false,reason:'TEST stale link'},randomUUID())).rejects.toMatchObject({statusCode:409});
  expect((await forms.read(f.root,p.sourceId)).roundNumber).toBe(1);
  expect((await native.get(f.root,issue.nativeOrderId!)).status).toBe('pending_confirmation');
  expect((await f.db.query('SELECT count(*)::int n FROM digital_development_cycle_rounds WHERE source_id=$1',[p.sourceId])).rows[0].n).toBe(1);
  expect((await f.db.query('SELECT count(*)::int n FROM pattern_room_rounds WHERE order_id=$1',[issue.nativeOrderId])).rows[0].n).toBe(1);
  expect(await new DigitalProductionNotificationService(f.db).todo(p.worker,patch.taskId)).toBeTruthy();
 });
 it('excludes only actual external-paper departure to receipt, never the earlier request timestamp',async()=>{
  const scene=await f.scene('2026-10-24T00:00:00Z');let p:Awaited<ReturnType<typeof prepare>>,request:{requestId:string;taskId:string};
  await f.runtime.run(scene,f.root,async()=>{p=await prepare();});
  const supervisor=person('pattern-room-supervisor');
  await f.advance(scene,'2026-10-24T01:00:00Z');await f.runtime.run(scene,f.root,async()=>{request=await execution.externalPattern(supervisor,p.sourceId,{action:'request',roundNumber:1,note:'TEST真实发出请求'},randomUUID());expect((await technical.read(f.root,p.sourceId)).cycle?.state).toBe('unrated');});
  await checkBoardTask(p!.sourceId,request!.taskId,'pattern');
  await f.advance(scene,'2026-10-24T01:15:00Z');await f.runtime.run(scene,f.root,async()=>{await technical.externalPaperInterval(supervisor,p.sourceId,{requestId:request.requestId,expectedVersion:0,departedAt:businessNow().toISOString(),note:'TEST实际将原件交外部处理'},randomUUID());});
  await f.advance(scene,'2026-10-24T02:15:00Z');await f.runtime.run(scene,f.root,async()=>{const cycle=(await technical.read(f.root,p.sourceId)).cycle!;expect(cycle.excludedSeconds).toBe(3600);expect(cycle.internalSeconds).toBe(4500);const calculation=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development'}});expect(calculation.current.rows.find(row=>row.id==='development_cycle')!.end.at).toBeNull();});
  await f.advance(scene,'2026-10-24T02:45:00Z');await f.runtime.run(scene,f.root,async()=>{const image=await f.image(supervisor);await execution.recordUploadPurpose(supervisor,p.sourceId,image,'外部纸样');await execution.externalPattern(supervisor,p.sourceId,{action:'receive',requestId:request.requestId,note:'TEST实际收到',attachmentIds:[image]},randomUUID());});
  await f.advance(scene,'2026-10-24T03:00:00Z');await f.runtime.run(scene,f.root,async()=>{const cycle=(await technical.read(f.root,p.sourceId)).cycle!;expect(cycle.excludedSeconds).toBe(5400);expect(cycle.internalSeconds).toBe(5400);
   const calculation=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development'}});expect(calculation.current.rows.find(row=>row.id==='development_cycle')!.end.at).toBe(cycle.dueAt);
   const event=(await f.db.query("SELECT event_id FROM digital_production_task_events WHERE task_id=$1 AND event_kind='completed' ORDER BY recorded_at DESC LIMIT 1",[request.taskId])).rows[0];
   await tasks.correctTime(f.root,request.taskId,{eventId:event.event_id,occurredAt:null,reason:'TEST收到时间暂不能核实'},randomUUID());expect((await technical.read(f.root,p.sourceId)).cycle?.state).toBe('unrated');const unknownCalculation=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development'}});expect(unknownCalculation.current.rows.find(row=>row.id===`external-pattern:${request.requestId}`)!.end.at).toBeNull();
   await tasks.correctTime(f.root,request.taskId,{eventId:event.event_id,occurredAt:'2026-10-24T02:45:00Z',reason:'TEST实际收到已核实'},randomUUID());expect((await technical.read(f.root,p.sourceId)).cycle?.excludedSeconds).toBe(5400);
   const correction={requestId:request.requestId,expectedVersion:1,departedAt:'2026-10-24T01:45:00Z',note:'TEST主管核实首次交出时间录错，保留原v1'};
   await expect(technical.externalPaperInterval(p.worker,p.sourceId,correction,randomUUID())).rejects.toMatchObject({statusCode:403});
   const outcomes=await Promise.allSettled([technical.externalPaperInterval(supervisor,p.sourceId,correction,randomUUID()),technical.externalPaperInterval(supervisor,p.sourceId,correction,randomUUID())]);
   expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(r=>r.status==='rejected')).toHaveLength(1);
   expect((await technical.read(f.root,p.sourceId)).cycle?.excludedSeconds).toBe(3600);
   const unknown={requestId:request.requestId,expectedVersion:2,departedAt:null,note:'TEST发现真实交出时间暂无依据，明确未知'},unknownKey=randomUUID();
   await technical.externalPaperInterval(supervisor,p.sourceId,unknown,unknownKey);await technical.externalPaperInterval(supervisor,p.sourceId,unknown,unknownKey);
   expect((await technical.read(f.root,p.sourceId)).cycle?.state).toBe('unrated');expect((await tasks.read(f.root,request.taskId)).state).toBe('completed');
   await expect(technical.externalPaperInterval(supervisor,p.sourceId,correction,randomUUID())).rejects.toMatchObject({statusCode:409});
   await technical.externalPaperInterval(supervisor,p.sourceId,{requestId:request.requestId,expectedVersion:3,departedAt:'2026-10-24T01:15:00Z',note:'TEST取得原交出依据后核实恢复'},randomUUID());
   expect((await technical.read(f.root,p.sourceId)).cycle?.excludedSeconds).toBe(5400);
   const history=(await f.db.query('SELECT version,departed_at,time_quality FROM digital_development_external_intervals WHERE interval_id=$1 ORDER BY version',[request.requestId])).rows;
   expect(history.map(r=>[r.version,r.time_quality])).toEqual([[1,'现场登记'],[2,'已核实'],[3,'缺失'],[4,'已核实']]);expect(history[2].departed_at).toBeNull();
   const projection=(await execution.read(supervisor,p.sourceId)).externalPatterns.find(r=>r.requestId===request.requestId)!;
   expect(projection.intervalVersion).toBe(4);expect(projection.departureHistory).toHaveLength(4);
   await expect(f.db.query("UPDATE digital_development_external_intervals SET evidence_note='overwrite' WHERE interval_id=$1",[request.requestId])).rejects.toThrow();
  });
 });
 it('S07 binds high temperature and shrinkage decisions to the actual pattern assignee while retaining supervisor authority',async()=>{
  const master={...f.root,authorizationCapability:'access:admin',authorizationCapabilities:['access:admin','master_data:manage']};
  const p=await prepare(),peer=p.designer,other={...peer,actorRoles:[...peer.actorRoles,'pattern_room_worker']};
  const extra=await f.access.assignRole(master,{userId:other.actorId,roleCode:'pattern_room_worker',reason:'TEST S07 isolated reassignment'});
  try{
   const input={roundNumber:1,materialId:p.materialId,expectedVersion:0,highTemperatureRequired:null,basis:'TEST 尚未核实',supplierEvidenceIds:[],warpShrinkPercent:null,weftShrinkPercent:null};
   const assign=async(swap:boolean)=>{
    const form=await arrangementInput(f.db,execution,f.root,p.sourceId,p.worker.actorId);
    await execution.arrange(f.root,p.sourceId,{...form,entries:form.entries.filter(row=>(DEVELOPMENT_ARRANGEABLE_KINDS as readonly string[]).includes(row.kind))
     .map(row=>({...row,assigneeId:row.kind===(swap?'development_pattern':'development_sewing')?other.actorId:row.assigneeId,reason:'TEST S07 两位师傅分别派纸样和车板'}))},randomUUID());
   };
   await assign(false);
   const firstKey=randomUUID();
   await expect(technical.saveMaterialDecision(other,p.sourceId,input,randomUUID())).rejects.toMatchObject({statusCode:403});
   expect((await technical.read(other,p.sourceId)).canRecordMaterialDecision).toBe(false);
   expect((await technical.read(p.worker,p.sourceId)).canRecordMaterialDecision).toBe(true);
   expect((await technical.saveMaterialDecision(p.worker,p.sourceId,input,firstKey)).version).toBe(1);
   await assign(true);
   await expect(technical.saveMaterialDecision(p.worker,p.sourceId,input,firstKey)).rejects.toMatchObject({statusCode:403});
   expect((await technical.read(other,p.sourceId)).canRecordMaterialDecision).toBe(true);
   expect((await technical.saveMaterialDecision(other,p.sourceId,{...input,expectedVersion:1},randomUUID())).version).toBe(2);
   expect((await technical.saveMaterialDecision(person('pattern-room-supervisor'),p.sourceId,{...input,expectedVersion:2},randomUUID())).version).toBe(3);
  }finally{await f.access.revokeRole(master,extra.assignmentId,'TEST restore isolated worker');}
 });
 it('rejects a claimed final fabric before the first actual sample and records unknown high-temperature applicability explicitly',async()=>{
  const p=await prepare();await expect(technical.savePreparationBasis(p.designer,p.sourceId,{roundNumber:1,expectedVersion:0,basis:'first_development',finalFabric:true,finalCraft:false,sampleEvidenceIds:[],customerFabricEvidenceIds:[],note:'TEST不能抢先确认'},randomUUID())).rejects.toMatchObject({statusCode:409});
  await technical.saveMaterialDecision(p.worker,p.sourceId,{roundNumber:1,materialId:p.materialId,expectedVersion:0,highTemperatureRequired:null,basis:'TEST供应商纸面尚未明确，保留未知',supplierEvidenceIds:[],warpShrinkPercent:null,weftShrinkPercent:null},randomUUID());
  expect((await technical.read(p.worker,p.sourceId)).materialDecisions[0]?.highTemperatureRequired).toBeNull();
 });
 it('R03 serializes concurrent comments and size edits without mutating pattern files, usage or the original approval',async()=>{
  const p=await prepare();await artifact(p);
  const comments=await Promise.allSettled([1,2].map(()=>technical.recordComment(p.designer,p.sourceId,comment(),randomUUID())));
  expect(comments.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(comments.filter(r=>r.status==='rejected')).toHaveLength(1);
  const state=await technical.read(p.worker,p.sourceId),prior=state.currentSizes!,table=structuredClone(prior.table);
  expect(prior.canEdit).toBe(true);
  table.measurements[0]!.values[0]='50.5';
  const input={roundNumber:1,documentVersion:p.documentVersion,expectedRevision:0,table,artifactSetId:prior.artifactSetId,artifactVersion:prior.artifactVersion};
  const submit=(actor:typeof p.designer,data:unknown,key=randomUUID())=>technical.saveSizes(actor,p.sourceId,data,key);
  await expect(submit(p.designer,{...input,consumptionRows:[]})).rejects.toThrow();
  await expect(submit(p.designer,{...input,table:{...table,measurements:[]}})).rejects.toThrow();
  await expect(submit(person('merchandiser'),input)).rejects.toMatchObject({statusCode:404});
  const key=randomUUID();
  expect(await submit(p.designer,input,key)).toEqual({revision:1});
  expect(await submit(p.designer,input,key)).toEqual({revision:1});
  await expect(submit(p.worker,input)).rejects.toMatchObject({statusCode:409});
  const after=await technical.read(p.worker,p.sourceId);
  expect(after.artifacts).toEqual(state.artifacts);expect(after.comments).toEqual(state.comments);
  expect(after.currentSizes).toMatchObject({revision:1,table});
  expect(after.effective?.revision).not.toBe(state.effective?.revision);
  expect(after.effective?.state).toBe('effective');
  await submit(p.worker,{...input,expectedRevision:1,table:prior.table});
  expect((await technical.read(p.designer,p.sourceId)).currentSizes).toMatchObject({revision:2,table:prior.table});
  const admin=await technical.read(f.root,p.sourceId);
  expect(admin.currentSizes).toMatchObject({canEdit:true,revision:2});
  await expect(submit(f.root,input)).rejects.toMatchObject({statusCode:409});
  const override={...input,expectedRevision:2};
  await expect(submit(f.root,{...override,consumptionRows:[]})).rejects.toThrow();
  expect(await submit(f.root,override)).toEqual({revision:3});
  expect((await technical.read(p.designer,p.sourceId)).currentSizes).toMatchObject({revision:3,table});
  const audited=await f.db.query(`SELECT actor_id FROM audit_events WHERE action='development_pattern_sizes_saved'
   AND entity_id=$1 AND after_state->>'revision'='3'`,[p.sourceId]);
  expect(audited.rows).toEqual([{actor_id:f.root.actorId}]);
  expect((await technical.read(f.root,p.sourceId)).artifacts).toEqual(state.artifacts);
 });
 it('publishes scoped new-source cycle defaults without rewriting an already-enrolled source or original global catalog',async()=>{
  const p=await prepare(),settings=technical.settingsService(),before=await technical.read(p.designer,p.sourceId),standard=await settings.read(f.root),draft={expectedVersion:standard.version,values:{...standard.values,normalDays:8},reason:'TEST未来新开发采用8天，原单不变'};
  await expect(settings.preview(p.worker,draft)).rejects.toMatchObject({statusCode:403});
  const preview=await settings.preview(f.root,draft),key=randomUUID(),input={...draft,previewToken:preview.token};await settings.publish(f.root,input,key);await settings.publish(f.root,input,key);
  expect((await technical.read(p.designer,p.sourceId)).cycle?.allowedSeconds).toBe(before.cycle?.allowedSeconds);
  const next=await prepare();expect((await technical.read(next.designer,next.sourceId)).cycle?.allowedSeconds).toBe(8*86400);
 });
 it('converts a source without resetting its frozen standard or copying original actual evidence',async()=>{
  const scene=await f.scene('2026-10-23T00:00:00Z');
  let p:Awaited<ReturnType<typeof prepare>>,id:string,sourcePlan:Awaited<ReturnType<typeof developmentSlaPlan>>;
  await f.runtime.run(scene,f.root,async()=>{
   p=await prepare();id=p.sourceId;
    sourcePlan=await developmentSlaPlan(f.db,id);
    });
    const db=await f.db.connect();try{
      await db.query('BEGIN');const repo=new SlaConfigurationRepository(db),current=(await repo.current())!;
      await repo.publish({expectedVersion:current.version,values:{...current.values,development_materials:{kind:'duration',minutes:360}},actorId:f.root.actorId,reason:'TEST new orders only',requestKey:randomUUID()});
      await db.query('COMMIT');
    }finally{db.release();}
    await f.advance(scene,'2026-10-23T01:00:00Z');
    await f.runtime.run(scene,f.root,async()=>{
    const style=(await f.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[id])).rows[0].design_style_no;
    const input=DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:style,temporaryStyleNo:null,orderDate:beijingCalendarDate(businessNow()),lines:[{color:'黑',sizes:[{size:'M',quantity:2000}],deliveryDate:'2027-03-01'}]});
    const key=randomUUID(),order=await identity.createOrder(f.root,input,key,id);
    expect((await identity.createOrder(f.root,input,key,id)).productionOrderId).toBe(order.productionOrderId);
    const snapshotClient=await f.db.connect();
    let snapshot;try{snapshot=await new SlaConfigurationRepository(snapshotClient).orderSnapshot(order.productionOrderId);}finally{snapshotClient.release();}
    expect(snapshot!.configurationId).toBe(sourcePlan.configuration_id);
    expect(snapshot!.snapshot.parameters.development_materials!.value).toEqual(sourcePlan.parameters_json.development_materials.value);
    const sla=new SlaOrderService(f.db,new ContextBusinessClock()),read=await sla.read(f.root,order.productionOrderId);
    expect(read.status).toBe('planned');if(read.status!=='planned')throw new Error('missing plan');
    const completed=(await f.db.query('SELECT completed_at FROM digital_production_tasks WHERE task_id=$1',[p.checkTaskId])).rows[0].completed_at.toISOString();
    expect(read.nodes.find(n=>n.id==='development_materials')).toMatchObject({actualStart:p.publishedAt,actualEnd:completed});
    expect(read.nodes.find(n=>n.id==='development_pattern')).toMatchObject({actualStart:completed});
    expect(read.development!.facts.development_materials!.evidence).toContain(p.checkTaskId);
    expect((await f.db.query("SELECT count(*)::int n FROM digital_sla_node_facts WHERE production_order_id=$1 AND node_id LIKE 'development_%'",[order.productionOrderId])).rows[0].n).toBe(0);
    const originalPlan=structuredClone(read.original);
    // Historical second-ledger copies must not mask an original-business correction.
    await f.db.query(`INSERT INTO digital_sla_node_facts(fact_id,production_order_id,node_id,revision,plan_id,fact_json,business_time,created_by,reason,request_key)
      VALUES($1,$2,'development_materials',1,$3,$4,$5,$6,'legacy compatibility fixture',$7)`,
      [randomUUID(),order.productionOrderId,read.original.planId,JSON.stringify(read.development!.facts.development_materials),JSON.stringify(await new ContextBusinessClock().read({kind:'order',id:order.productionOrderId})),f.root.actorId,randomUUID()]);
    const completionEvent=(await f.db.query("SELECT event_id FROM digital_production_task_events WHERE task_id=$1 AND event_kind='completed' ORDER BY recorded_at DESC LIMIT 1",[p.checkTaskId])).rows[0].event_id;
    const tasks=new DigitalProductionTaskService(f.db);
    const corrected=await tasks.correctTime(f.root,p.checkTaskId,{eventId:completionEvent,occurredAt:null,reason:'TEST original time unknown'},randomUUID());
    const unknown=await sla.read(f.root,order.productionOrderId);
    if(unknown.status!=='planned')throw new Error('missing plan');
    expect(unknown.nodes.find(n=>n.id==='development_materials')!.actualEnd).toBeNull();
    expect(unknown.nodes.find(n=>n.id==='development_materials')).toMatchObject({status:'completed_unrated',planOverdue:false});
    expect(unknown.progress).toEqual(read.progress);
    expect((await tasks.read(f.root,p.checkTaskId)).state).toBe('completed');
    expect(unknown.development!.facts.development_materials!.evidence).toContain(corrected.eventId);
    expect(unknown.original).toEqual(originalPlan);
    await tasks.correctTime(f.root,p.checkTaskId,{eventId:completionEvent,occurredAt:completed,reason:'TEST verified original time'},randomUUID());
    const restored=await sla.read(f.root,order.productionOrderId);
    if(restored.status!=='planned')throw new Error('missing plan');
    expect(restored.nodes.find(n=>n.id==='development_materials')!.actualEnd).toBe(completed);
    expect(restored.original).toEqual(originalPlan);
    expect((await f.db.query("SELECT count(*)::int n FROM digital_sla_node_facts WHERE production_order_id=$1",[order.productionOrderId])).rows[0].n).toBe(1);
    expect((await f.db.query("SELECT count(*)::int n FROM digital_production_task_events WHERE task_id=$1 AND corrects_event_id=$2",[p.checkTaskId,completionEvent])).rows[0].n).toBe(2);
    await expect(sla.read(person('qc'),order.productionOrderId)).rejects.toMatchObject({statusCode:404});
    await expect(new SlaOrderService(f.db,{read:async()=>({now:businessNow().toISOString(),scenarioId:null,revision:0})}).read(f.root,order.productionOrderId)).rejects.toThrow('scope mismatch');

    });
 });
 it('R5 distinguishes an authorized unenrolled old directory from a missing exact version and an unauthorized source',async()=>{
  const designer=person('sample-designer'),created={sourceId:randomUUID()};
  // Explicit old-source fixture: current createSource correctly enrolls new
  // sources. Do not delete that immutable enrollment or disable its trigger.
  await f.db.query("INSERT INTO digital_production_sources(source_id,created_by,development_type,design_style_no,customer_code)VALUES($1,$2,'头版',$3,'PD')",[created.sourceId,designer.actorId,`TEST-OLD-DIRECTORY-${randomUUID()}`]);
  const document=DevelopmentDocumentSchema.parse({template:'上衣',quantity:1,sampleSize:'M',orderDate:null,returnDate:null,unit:'cm',sizes:['M'],measurements:[{name:'胸围',values:['48']}],interlining:'',placketInterlining:'',sewingThread:'',buttonholeThread:'',stitchDensity:'',washingIroning:'',packaging:'',formalSizes:'',casualSizes:'',mainLabel:false,mainLabelMethod:'',sizeLabel:false,careLabel:false,instructions:'TEST historical source document',craft:'无',washing:'免洗',materials:[],files:[{attachmentId:await f.image(designer),kind:'款图'}]});
  await forms.save(designer,created.sourceId,{expectedVersion:0,document},randomUUID());
  for(const kind of ['artifacts','comments'] as const){
   const input={roundNumber:1,scopeRef:'整款',kind,view:'directory' as const};
   expect(await technical.history(designer,created.sourceId,input)).toMatchObject({sourceId:created.sourceId,roundNumber:1,enrolled:false,items:[],contextAvailable:false});
   await expect(technical.history(designer,created.sourceId,{...input,version:1})).rejects.toMatchObject({statusCode:404});
   await expect(technical.history(person('qc'),created.sourceId,input)).rejects.toMatchObject({statusCode:404});
  }
 });
 it('serves bounded technical directory metadata and exact historic bodies without a latest fallback',async()=>{
  const p=await prepare(),first=await artifact(p),original=(await technical.read(p.worker,p.sourceId)).artifacts[0]!;
  for(let version=1;version<=21;version++)await technical.saveArtifact(p.worker,p.sourceId,{taskId:p.paper.taskId,expectedDocumentVersion:p.documentVersion,expectedVersion:version,scopeRef:'整款',action:'save',body:{...original.body,note:`TEST directory draft ${version+1}`}},randomUUID());
  const query={roundNumber:1,scopeRef:'整款',kind:'artifacts' as const,view:'directory' as const},page=await technical.history(p.worker,p.sourceId,query);
  expect(page.items).toHaveLength(20);expect(page.nextBeforeVersion).toBe(3);expect(page.items.every(v=>!Object.hasOwn(v,'body'))).toBe(true);
  expect(page.adoptedArtifact).toMatchObject({artifactSetId:first.artifactSetId,version:1,roundNumber:1});
  const old=await technical.history(p.worker,p.sourceId,{...query,beforeVersion:page.nextBeforeVersion!});expect(old.items.map(v=>v.version)).toEqual([2,1]);expect(old.nextBeforeVersion).toBeNull();
  const exact=await technical.history(p.worker,p.sourceId,{roundNumber:1,scopeRef:'整款',kind:'artifacts',version:1});expect(exact.items).toHaveLength(1);expect(exact.items[0]).toMatchObject({artifactSetId:first.artifactSetId,version:1,body:original.body});
  await expect(technical.history(p.worker,p.sourceId,{...query,version:99999})).rejects.toMatchObject({statusCode:404});
  await expect(technical.history(person('qc'),p.sourceId,query)).rejects.toMatchObject({statusCode:404}); // Original source reader deliberately hides inaccessible resource existence.
  expect((await technical.read(p.worker,p.sourceId)).effective?.artifactRef).toEqual(page.effective?.artifactRef);
  const app=Fastify(),deps={service:identity,creationEnabled:true,authenticate:async(token:string|undefined)=>{if(token!=='worker')throw new ApplicationError('UNAUTHORIZED','TEST login required',401);return {id:p.worker.actorId,displayName:'TEST paper worker',businessRoles:p.worker.actorRoles,capabilities:['digital_production:view']};}};
  app.setErrorHandler((e,_r,reply)=>{const error=e as ApplicationError;void reply.code(error.statusCode??500).send({code:error.code,message:error.message});});registerDevelopmentExecutionRoutes(app,deps,execution,f.attachments);await app.ready();
  try{const base=`/digital-production/sources/${p.sourceId}/execution/technical/history?roundNumber=1&kind=artifacts`,headers={cookie:'dx_rework_session=worker'};
   expect((await app.inject({method:'GET',url:base+'&view=directory'})).statusCode).toBe(401);const metadata=await app.inject({method:'GET',url:base+'&view=directory',headers});expect(metadata.statusCode).toBe(200);expect(metadata.json().items.every((v:unknown)=>!Object.hasOwn(v as object,'body'))).toBe(true);
   const original=await app.inject({method:'GET',url:base+'&version=1',headers});expect(original.statusCode).toBe(200);expect(original.json().items[0].body.pltAttachmentIds).toHaveLength(1);
   expect((await app.inject({method:'GET',url:base+'&version=1&beforeVersion=2',headers})).statusCode).toBe(400);expect((await app.inject({method:'GET',url:base+'&version=2147483648',headers})).statusCode).toBe(400);
   expect((await app.inject({method:'GET',url:base+`&version=1&adoptedArtifactId=${randomUUID()}`,headers})).statusCode).toBe(404);
  }finally{await app.close();}

 });

 it('reads the exact originally adopted customer template after a newer version exists under original technical permissions',async()=>{
  const p=await prepare();await artifact(p);const original=(await technical.read(p.worker,p.sourceId)).artifacts[0]!,settings=technical.settingsService(),templateId=randomUUID(),table={...original.body.baseSizeTable,templateRef:null};
  await settings.saveTemplate(p.worker,{templateId,expectedVersion:0,body:{customerCode:'PD',name:'TEST原模板',table,note:'TEST原确认v1'},reason:'TEST客户初版'},randomUUID());
  await technical.saveArtifact(p.worker,p.sourceId,{taskId:p.paper.taskId,expectedDocumentVersion:p.documentVersion,expectedVersion:1,scopeRef:'整款',action:'publish',body:{...original.body,baseSizeTable:{...table,templateRef:{id:templateId,version:1}}}},randomUUID());
  await settings.saveTemplate(p.worker,{templateId,expectedVersion:1,body:{customerCode:'PD',name:'TEST原模板',table:{...table,measurements:table.measurements.map(m=>({...m,values:['52']}))},note:'TEST后续v2'},reason:'TEST后续新版'},randomUUID());
  expect((await settings.templates(p.worker,'PD')).items.find(t=>t.templateId===templateId)?.version).toBe(2);
  const adopted=await technical.history(p.worker,p.sourceId,{roundNumber:1,scopeRef:'整款',kind:'artifacts',version:2}),ref=('body' in adopted.items[0]! ? adopted.items[0].body as TechnicalArtifactBody:null)!.baseSizeTable.templateRef!;
  expect(ref).toEqual({id:templateId,version:1});const exact=await settings.templateVersion(p.worker,ref.id,ref.version);expect(exact.version).toBe(1);expect(exact.body.table.measurements[0].values).toEqual(['48']);
  expect((await settings.templateVersion(f.root,ref.id,ref.version)).version).toBe(1);await expect(settings.templateVersion(p.designer,ref.id,ref.version)).rejects.toMatchObject({statusCode:403});await expect(settings.templateVersion(person('qc'),ref.id,ref.version)).rejects.toMatchObject({statusCode:403});await expect(settings.templateVersion(p.worker,templateId,9999)).rejects.toMatchObject({statusCode:404});
  const app=Fastify(),deps={service:identity,creationEnabled:true,authenticate:async(token:string|undefined)=>{const who=token==='worker'?p.worker:token==='designer'?p.designer:null;if(!who)throw new ApplicationError('UNAUTHORIZED','TEST login required',401);return {id:who.actorId,displayName:'TEST template read',businessRoles:who.actorRoles,capabilities:['digital_production:view']};}};
  app.setErrorHandler((e,_r,reply)=>{const error=e as ApplicationError;void reply.code(error.statusCode??500).send({code:error.code,message:error.message});});registerDevelopmentExecutionRoutes(app,deps,execution,f.attachments);await app.ready();
  try{const url=`/digital-production/technical-size-templates/${templateId}/versions/1`,headers={cookie:'dx_rework_session=worker'},exact=await app.inject({method:'GET',url,headers});expect(exact.statusCode).toBe(200);expect(exact.headers['cache-control']).toBe('no-store');expect(exact.json().version).toBe(1);expect((await app.inject({method:'GET',url})).statusCode).toBe(401);expect((await app.inject({method:'GET',url,headers:{cookie:'dx_rework_session=designer'}})).statusCode).toBe(403);expect((await app.inject({method:'GET',url:url.replace('/versions/1','/versions/0'),headers})).statusCode).toBe(400);expect((await app.inject({method:'GET',url:url.replace('/versions/1','/versions/9999'),headers})).statusCode).toBe(404);}finally{await app.close();}
 });
 it('keeps the exact adopted comment and picture IDs after a later customer comment instead of reading the newest entry',async()=>{
  const p=await prepare(),attachmentA=await f.image(p.designer),attachmentB=await f.image(p.designer);
  await execution.recordUploadPurpose(p.designer,p.sourceId,attachmentA,'客户评语依据');
  await execution.recordUploadPurpose(p.designer,p.sourceId,attachmentB,'客户评语依据');
  const a=await technical.recordComment(p.designer,p.sourceId,{...comment(0,false),text:'TEST 原用评语 A',evidenceRefs:[attachmentA]},randomUUID());
  const ref={sourceId:p.sourceId,roundNumber:1,scopeRef:'整款',commentId:a.commentId,version:a.version};
  const first=await readDevelopmentRevisionCommentBasis(f.db,ref);
  expect(first).toMatchObject({ref,text:'TEST 原用评语 A',evidenceRefs:[attachmentA],final:false});
  const b=await technical.recordComment(p.designer,p.sourceId,{...comment(a.version,false),text:'TEST 后录评语 B',evidenceRefs:[attachmentB]},randomUUID());
  expect(await readDevelopmentRevisionCommentBasis(f.db,ref)).toEqual(first);
  expect(await readDevelopmentRevisionCommentBasis(f.db,{...ref,commentId:b.commentId,version:b.version})).toMatchObject({text:'TEST 后录评语 B',evidenceRefs:[attachmentB]});
  for(const different of [{version:b.version},{roundNumber:2},{scopeRef:'另一工艺'},{sourceId:randomUUID()}])
   expect(await readDevelopmentRevisionCommentBasis(f.db,{...ref,...different})).toBeNull();
  await expect(readDevelopmentRevisionCommentBasis(f.db,{...ref,version:2_147_483_648})).rejects.toMatchObject({name:'ZodError'});
 });

 it('P03-06: retrieves complete original PNG PDF and PLT bytes through native source authorization and private storage grants',async()=>{
  const p=await prepare();await artifact(p);
  const plotId=(await technical.read(p.worker,p.sourceId)).artifacts[0]!.body.pltAttachmentIds[0]!,imageId=(await forms.read(p.designer,p.sourceId)).document!.files.find(f=>f.kind==='款图')!.attachmentId;
  const pdfBytes=await new Promise<Buffer>((resolve,reject)=>{const pdf=new PDFDocument(),chunks:Buffer[]=[];pdf.on('data',(chunk:Buffer)=>chunks.push(chunk));pdf.on('error',reject);pdf.on('end',()=>resolve(Buffer.concat(chunks)));pdf.text('TEST P03 complete original PDF');pdf.end();});
  const pdfHash=createHash('sha256').update(pdfBytes).digest('hex'),intent=await f.attachments.createUploadIntent(p.designer,{filename:'TEST-original.pdf',mimeType:'application/pdf',sizeBytes:pdfBytes.length,sha256:pdfHash});
  await execution.recordUploadPurpose(p.designer,p.sourceId,intent.attachmentId,'客户评语依据');await f.storage.writeImmutable(intent.objectKey,pdfBytes,{mimeType:'application/pdf',sha256:pdfHash});await f.attachments.finalize(p.designer,intent.attachmentId);
  await technical.recordComment(p.designer,p.sourceId,{...comment(0,false),evidenceRefs:[intent.attachmentId]},randomUUID());
  const directory=await mkdtemp(join(tmpdir(),'dx-p03-private-bytes-')),storage=new AcceptanceObjectStorage(directory,'http://test','TEST-private-byte-grants-not-live'),app=Fastify();
  try{
   for(const row of (await f.db.query('SELECT attachment_id,object_key,mime_type,sha256 FROM attachments WHERE attachment_id=ANY($1::uuid[])',[[imageId,intent.attachmentId,plotId]])).rows){const bytes=f.storage.objectBytes.get(row.object_key);expect(bytes).toBeDefined();await storage.writeImmutable(row.object_key,bytes!,{mimeType:row.mime_type,sha256:row.sha256});}
   const attachments=new AttachmentService(f.db,storage,{prefix:'TEST',ttlSeconds:60,maxUploadBytes:1000000});
   app.setErrorHandler((e,_r,reply)=>{const error=e as ApplicationError;void reply.code(error.statusCode??500).send({code:error.code,message:error.message});});
   registerDevelopmentRoutes(app,{service:identity,creationEnabled:true,authenticate:async token=>{const who=token==='designer'?p.designer:token==='qc'?person('qc'):null;if(!who)throw new ApplicationError('UNAUTHORIZED','TEST login required',401);return {id:who.actorId,displayName:'TEST private source reader',businessRoles:who.actorRoles,capabilities:who.authorizationCapabilities!};}},forms,attachments);
   registerAcceptanceStorageRoutes(app,storage);await app.ready();
   for(const [id,mime] of [[imageId,'image/png'],[intent.attachmentId,'application/pdf'],[plotId,'application/octet-stream']] as const){
    const path=`/digital-production/sources/${p.sourceId}/development/attachments/${id}`,response=await app.inject({method:'GET',url:path,headers:{cookie:'dx_rework_session=designer'}});expect(response.statusCode).toBe(302);
    const target=new URL(response.headers.location!),download=await app.inject({method:'GET',url:target.pathname+target.search});expect(download.statusCode).toBe(200);expect(download.headers['content-type']).toContain(mime);expect(download.headers['cache-control']).toContain('no-store');
    const original=(await f.db.query('SELECT object_key,sha256,size_bytes FROM attachments WHERE attachment_id=$1',[id])).rows[0];
    expect(download.rawPayload.byteLength).toBe(Number(original.size_bytes));expect(createHash('sha256').update(download.rawPayload).digest('hex')).toBe(original.sha256);expect(download.rawPayload).toEqual(Buffer.from(f.storage.objectBytes.get(original.object_key)!));
    if(mime==='application/pdf')expect(download.rawPayload.toString('latin1')).toContain('/Type /Catalog');
    if(mime==='application/octet-stream')expect(download.rawPayload.toString()).toBe('IN;SP1;PU0,0;PD100,100;PU;SP0;');
    expect((await app.inject({method:'GET',url:path})).statusCode).toBe(401);expect((await app.inject({method:'GET',url:path,headers:{cookie:'dx_rework_session=qc'}})).statusCode).toBe(404);
   }
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
 });
 it('reads only the proven inherited artifact from the selected child round and rejects arbitrary artifact IDs',async()=>{
  const p=await sampleToTail(),rounds=new DevelopmentRoundService(f.db,true,native),old=await forms.read(p.designer,p.sourceId);
  await confirmSample(p);
  const size=(await technical.read(p.designer,p.sourceId,1)).currentSizes!,table=structuredClone(size.table);
  table.measurements[0]!.values[0]='65.25';
  await technical.saveSizes(p.designer,p.sourceId,{roundNumber:1,documentVersion:old.version,artifactSetId:size.artifactSetId,
   artifactVersion:size.artifactVersion,expectedRevision:size.revision,table},randomUUID());
  const draft=await rounds.save(p.designer,p.sourceId,{expectedDraftVersion:0,revision:{basedOnRound:1,document:old.document!,origin:'内部发现',customerComment:'',internalProblem:'TEST仅重做车缝，技术成果仍可复用',explanation:'TEST原生复版继承',categories:['车缝'],affectedNodes:['车板'],outputKind:'整件样板'}},randomUUID());
  await rounds.publish(p.designer,p.sourceId,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
  const child=(await technical.read(p.designer,p.sourceId,2)).currentSizes!;
  expect(child.table).toEqual(table);
  expect(child.artifactSetId).toBe(size.artifactSetId);
  const edited=structuredClone(table);edited.measurements[0]!.values[0]='66';
  await technical.saveSizes(p.designer,p.sourceId,{roundNumber:2,documentVersion:(await forms.read(p.designer,p.sourceId)).version,
   artifactSetId:child.artifactSetId,artifactVersion:child.artifactVersion,expectedRevision:child.revision,table:edited},randomUUID());
  expect((await technical.read(p.designer,p.sourceId,1)).currentSizes?.table).toEqual(table);
  expect((await technical.read(p.designer,p.sourceId,2)).currentSizes?.table).toEqual(edited);
  const published=(await f.db.query('SELECT published_at FROM digital_development_rounds WHERE source_id=$1 AND round_number=2',[p.sourceId])).rows[0];
  const projected=await new DigitalJourneyQuery(f.db).read(f.root,p.sourceId,undefined,true),adopted=projected.stages.flatMap(stage=>stage.nodes).filter(node=>node.current&&node.state==='inherited'&&node.progressApplicability==='applicable');
  expect(adopted.length).toBeGreaterThan(0);
  for(const node of adopted){expect(node.inheritedResult).toMatchObject({adoptedAt:new Date(published.published_at).toISOString(),adoptedRound:2,adoptionSourceRef:`development-round:${p.sourceId}:2`});expect(node.actualAt).toBeNull();}
  const metadata=await technical.history(p.designer,p.sourceId,{roundNumber:2,scopeRef:'整款',kind:'artifacts',view:'directory'});expect(metadata.items).toEqual([]);expect(metadata.adoptedArtifact).toMatchObject({sourceId:p.sourceId,roundNumber:1,viaSourceId:p.sourceId,viaRoundNumber:2});
  const calculation=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development',round:2}});expect(calculation.context.identity.round).toBe(2);expect(calculation.current.rows.some(row=>row.id==='development_pattern')).toBe(false);expect(calculation.current.rows.some(row=>row.id==='development_sewing')).toBe(true);
  const inherited=metadata.adoptedArtifact!,detail=await technical.history(p.designer,p.sourceId,{roundNumber:2,scopeRef:'整款',kind:'artifacts',version:inherited.version,adoptedArtifactId:inherited.artifactSetId});expect(detail.items[0]).toMatchObject({roundNumber:1,artifactSetId:inherited.artifactSetId});expect(Object.hasOwn(detail.items[0]!,'body')).toBe(true);
  const directory=await technical.history(p.designer,p.sourceId,{roundNumber:2,scopeRef:'整款',kind:'artifacts',version:inherited.version,adoptedArtifactId:inherited.artifactSetId,view:'directory'});
  const recorded=(await f.db.query('SELECT created_at FROM digital_development_artifact_inheritances WHERE source_id=$1 AND round_number=2 AND scope_ref=$2',[p.sourceId,'整款'])).rows[0];
  expect(directory.items[0]).toMatchObject({artifactSetId:inherited.artifactSetId,version:inherited.version,roundNumber:1,viaSourceId:p.sourceId,viaRoundNumber:2,inheritedAt:new Date(recorded.created_at).toISOString()});expect(Object.hasOwn(directory.items[0]!,'body')).toBe(false);
  expect(metadata.adoptedArtifact?.inheritedAt).toBe(new Date(recorded.created_at).toISOString());
  await expect(technical.history(p.designer,p.sourceId,{roundNumber:2,scopeRef:'整款',kind:'artifacts',version:inherited.version,adoptedArtifactId:randomUUID(),view:'directory'})).rejects.toMatchObject({statusCode:404});
  const app=Fastify();app.setErrorHandler((e,_r,reply)=>{const error=e as ApplicationError;void reply.code(error.statusCode??500).send({code:error.code,message:error.message});});
  registerDevelopmentExecutionRoutes(app,{service:identity,creationEnabled:true,authenticate:async token=>{if(token!=='designer')throw new ApplicationError('UNAUTHORIZED','TEST login required',401);return {id:p.designer.actorId,displayName:'TEST original designer',businessRoles:p.designer.actorRoles,capabilities:['digital_production:view']};}},execution,f.attachments);await app.ready();
  try{const path=`/digital-production/sources/${p.sourceId}/execution/technical/history?roundNumber=2&scopeRef=${encodeURIComponent('整款')}&kind=artifacts&version=${inherited.version}&adoptedArtifactId=${inherited.artifactSetId}&view=directory`,headers={cookie:'dx_rework_session=designer'},response=await app.inject({method:'GET',url:path,headers});expect(response.statusCode).toBe(200);expect(response.json().items[0].inheritedAt).toBe(new Date(recorded.created_at).toISOString());expect(Object.hasOwn(response.json().items[0],'body')).toBe(false);expect((await app.inject({method:'GET',url:path})).statusCode).toBe(401);expect((await app.inject({method:'GET',url:path.replace(inherited.artifactSetId,randomUUID()),headers})).statusCode).toBe(404);}finally{await app.close();}
  await expect(technical.history(p.designer,p.sourceId,{roundNumber:2,scopeRef:'整款',kind:'artifacts',version:inherited.version,adoptedArtifactId:randomUUID()})).rejects.toMatchObject({statusCode:404});
  const unchanged=await technical.history(p.designer,p.sourceId,{roundNumber:2,scopeRef:'整款',kind:'artifacts',view:'directory'});expect(unchanged.effective).toEqual(metadata.effective);
 });
 it.each([true,false])('starts the patch tail at completion and retains the adopted calendar and reminders (warning %s)',async enabled=>{
  const settings=new OrderTimeSettingsService(f.db,true,false),current=await settings.read(f.root);
  const rule={kind:'work' as const,minutes:50,calendar:'beijing_sunday_excluded' as const,reminder:{enabled,percent:60}};
  await settings.save(f.root,{expectedVersion:current.version,values:{...current.current,nodes:{...current.current.nodes,development_tail_check:rule}}},randomUUID());
  const at='2027-01-09T15:50:00.000Z',scene=await f.scene(at);
  const inspector=Object.values(f.people).find(p=>p.actorRoles.includes('pattern_room_tail_inspector'))!;
  const notices=new DigitalProductionNotificationService(f.db);
  const expected={enteredAt:at,warningAt:'2027-01-10T16:20:00.000Z',dueAt:'2027-01-10T16:40:00.000Z'};
  const {tailId,workId,sourceId}=await f.runtime.run(scene,f.root,async()=>{
   const {p,patch,executor}=await startPatch();
   const requests=new OrderTimeRequestService(f.db,orderTimeNativeExecutor(f.db,true)),resource={kind:'source' as const,id:p.sourceId};
   const overrides={development_tail_check:rule},check=await requests.check(f.root,{kind:'arrangement',resource},overrides);
   await requests.arrange(f.root,{resource,fingerprint:check.fingerprint,overrides,acceptLate:true},randomUUID());
   const photo=await f.image(executor);await execution.recordUploadPurpose(executor,p.sourceId,photo,'补做成果',patch.taskId);
   const input={taskId:patch.taskId,note:'TEST actual patch work',attachmentIds:[photo]},key=randomUUID();
   await technical.completePatch(executor,p.sourceId,input,key);
   await technical.completePatch(executor,p.sourceId,input,key);
   const tails=(await execution.read(inspector,p.sourceId)).tasks.filter(t=>t.taskKind==='development_patch_tail_check');
   expect(tails).toHaveLength(1);
   const tailId=tails[0]!.taskId;
   expect(tails[0]).toMatchObject({...expected,state:'ready',canExecute:true});
   expect(await notices.todo(inspector,tailId)).toMatchObject({dueAt:expected.dueAt,timing:{status:'normal',warningAt:expected.warningAt}});
   expect(await notices.todo(executor,tailId)).toBeNull();
   const windows=await f.db.query('SELECT sla_basis FROM digital_production_deadline_revisions WHERE task_id=$1',[tailId]);
   expect(windows.rows).toHaveLength(1);
   expect(windows.rows[0].sla_basis).toMatchObject({seconds:3000,calendarRef:rule.calendar,warningRatio:0.6,notificationEnabled:enabled,orderTimePlanRef:expect.any(String)});
   const preview=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:p.sourceId,range:'development'}});
   expect(preview.current.rows.find(row=>row.id==='patch-task:'+tailId)).toMatchObject({
    start:{at},end:{at:expected.dueAt},calendar:rule.calendar,minutes:rule.minutes,
   });
   return {tailId,workId:patch.taskId,sourceId:p.sourceId};
  });
  for(const [when,status] of [['2027-01-10T02:00:00.000Z','normal'],['2027-01-10T16:21:00.000Z','warning'],['2027-01-10T16:41:00.000Z','overdue']] as const){
   await f.advance(scene,when);
   await f.runtime.run(scene,f.root,async()=>{
    await notices.runOnce();await notices.runOnce();
    expect(await notices.todo(inspector,tailId)).toMatchObject({dueAt:expected.dueAt,timing:{status}});
    const alerts=await f.db.query("SELECT event_kind FROM digital_production_notification_events WHERE task_id=$1 AND event_kind IN ('warning','overdue') ORDER BY event_kind",[tailId]);
    const kinds=status==='normal'?[]:status==='warning'?['warning']:['overdue','warning'];
    expect(alerts.rows.map(row=>row.event_kind)).toEqual(kinds.filter(kind=>enabled||kind!=='warning'));
   });
  }
  await f.runtime.run(scene,f.root,async()=>{
   const completion=(await tasks.history(f.root,workId)).events.find(e=>e.kind==='completed')!;
   for(const occurredAt of [null,at]){
    await tasks.correctTime(f.root,workId,{eventId:completion.eventId,occurredAt,reason:'TEST 核实补做完成时间'},randomUUID());
    expect(await tasks.read(inspector,tailId)).toMatchObject(occurredAt?expected:{enteredAt:null,dueAt:null,warningAt:null,deadlineHint:'缺少可信起算时间，暂不判逾期'});
    const preview=await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id:sourceId,range:'development'}});
    expect(preview.current.rows.find(row=>row.id==='patch-task:'+tailId)).toMatchObject({start:{at:occurredAt},end:{at:occurredAt?expected.dueAt:null}});
   }
   const photo=await f.image(inspector);await execution.recordUploadPurpose(inspector,sourceId,photo,'尾查照片',tailId);
   await technical.completePatch(inspector,sourceId,{taskId:tailId,note:'TEST补做尾查合格',attachmentIds:[photo],measurements:[{name:'胸围',values:['48']}]},randomUUID());
   expect(await tasks.read(inspector,tailId)).toMatchObject({...expected,state:'completed'});
  });
 });

 it('reads each adopted role window after a default edit and distinguishes an explicit unlimited policy',async()=>{
  const change=async(slaHours:number|null)=>{
   for(const key of ['development_patch','development_patch_confirmation']){
    const prior=(await f.db.query('SELECT version FROM digital_production_deadline_policies WHERE node_key=$1 ORDER BY version DESC LIMIT 1',[key])).rows[0];
    await tasks.changePolicy(f.root,key,{expectedVersion:prior.version,slaHours,warningRatio:0.6,note:'TEST 核实本轮采用的岗位时限'},randomUUID());
   }
  };
  const notices=new DigitalProductionNotificationService(f.db);
  const row=async(id:string,taskId:string)=>(await new SlaCalculationService(f.db).preview(f.root,{selection:{mode:'instance',kind:'source',id,range:'development'}})).current.rows.find(r=>r.id==='patch-task:'+taskId);
  await change(1.5);
  const {p,patch,executor}=await startPatch();
  const check=async(task:typeof patch)=>{
   const dueAt=new Date(Date.parse(task.enteredAt!)+90*60000).toISOString();
   expect(task).toMatchObject({dueAt,slaHours:1.5,warningAt:new Date(Date.parse(task.enteredAt!)+54*60000).toISOString()});
   expect(await row(p.sourceId,task.taskId)).toMatchObject({kind:'duration',minutes:90,start:{at:task.enteredAt},end:{at:dueAt}});
  };
  await check(patch);
  expect(await notices.todo(executor,patch.taskId)).toMatchObject({dueAt:patch.dueAt,timing:{status:'normal',warningAt:patch.warningAt}});
  const workPhoto=await f.image(executor);await execution.recordUploadPurpose(executor,p.sourceId,workPhoto,'补做成果',patch.taskId);
  await technical.completePatch(executor,p.sourceId,{taskId:patch.taskId,note:'TEST 完成补做',attachmentIds:[workPhoto]},randomUUID());
  const tail=(await execution.read(f.root,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch_tail_check')!,photo=await f.image(f.root);
  await execution.recordUploadPurpose(f.root,p.sourceId,photo,'尾查照片',tail.taskId);
  await technical.completePatch(f.root,p.sourceId,{taskId:tail.taskId,note:'TEST补做尾查合格',attachmentIds:[photo],measurements:[{name:'胸围',values:['48']}]},randomUUID());
  const confirmation=(await execution.read(p.designer,p.sourceId)).tasks.find(t=>t.taskKind==='development_patch_confirmation')!;
  await check(confirmation);
  await change(null);
  expect(await tasks.read(p.designer,confirmation.taskId)).toMatchObject({deadlineMode:'unlimited',dueAt:null,enteredAt:confirmation.enteredAt});
  expect(await row(p.sourceId,confirmation.taskId)).toMatchObject({kind:'unlimited',minutes:null,start:{at:confirmation.enteredAt}});
  expect(await row(p.sourceId,patch.taskId)).toMatchObject({minutes:90,basis:'actual',end:{at:tail.enteredAt}});
  const next=await startPatch();
  expect(next.patch).toMatchObject({deadlineMode:'unlimited',dueAt:null,warningAt:null});
  expect(await notices.todo(next.executor,next.patch.taskId)).toMatchObject({timing:{status:'unlimited'}});
  expect(await row(next.p.sourceId,next.patch.taskId)).toMatchObject({kind:'unlimited',minutes:null});
 });

});
