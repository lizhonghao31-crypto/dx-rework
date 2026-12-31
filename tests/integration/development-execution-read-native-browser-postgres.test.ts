import {quotationHistory} from '../helpers/quotation-history.js';
import {InitialCustomerOrderDraftSchema} from '@dx-rework/contracts/digital-production';
import {DevelopmentTechnicalService} from '../../apps/api/src/production-platform/development-technical-service.js';
import {accessoryReceiptFixture} from '../helpers/production-readiness-fixture.js';
import {BOARD_REVISION_STEPS} from '../../apps/web/src/development-revision-fields.js';
import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {randomUUID,createHash} from "node:crypto";
import sharp from 'sharp';
import PDFDocument from 'pdfkit';
import pg from 'pg';
import {createServer,type Server} from "node:http";
import {mkdtemp,mkdir,readFile,rm,writeFile} from "node:fs/promises";
import {join,resolve,extname} from "node:path";
import {tmpdir} from "node:os";
import {build} from "vite";
import type {Browser,Request as BrowserRequest,Route,chromium as Chromium} from "playwright-core";
import {loadConfig} from "@dx-rework/config";
import {buildApp} from "../../apps/api/src/app.js";
import {CuttingSourceService} from '../../apps/api/src/cutting/cutting-source-service.js';
import {ReceivingService} from '../../apps/api/src/receiving/receiving-service.js';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';
import {BulkPreparationService} from '../../apps/api/src/production-platform/bulk-preparation-service.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {BulkWashingService} from '../../apps/api/src/production-platform/bulk-washing-service.js';
import {QcProductionProgressService} from '../../apps/api/src/production-platform/qc-production-progress-service.js';
import {ReworkInitiationService} from '../../apps/api/src/rework/service.js';
import {ReworkBusinessDetailService} from '../../apps/api/src/rework/rework-business-detail-service.js';
import {SourcingContractReturnService} from '../../apps/api/src/sourcing/sourcing-contract-return-service.js';
import {ProductionReportingService} from '../../apps/api/src/sourcing/production-reporting-service.js';
import {ExportJobService} from '../../apps/api/src/tools/exports.js';
import {SubmitQcProgressSchema} from '@dx-rework/contracts/qc-production-progress';
import {AuthService} from "../../apps/api/src/auth/service.js";
import {PostgresAuthStore} from "../../apps/api/src/auth/postgres-store.js";
import {AcceptanceDingTalkProvider,mintAcceptanceLoginCode} from "../../apps/api/src/auth/acceptance-provider.js";
import {RootAuthority} from "../../apps/api/src/access/root-authority.js";
import {EmployeeAccessService} from "../../apps/api/src/access/employee-access-service.js";
import {DevelopmentExecutionService} from "../../apps/api/src/production-platform/development-execution-service.js";
import {DevelopmentRoundService} from "../../apps/api/src/production-platform/development-round-service.js";
import {DevelopmentAmendmentService} from '../../apps/api/src/production-platform/development-amendment-service.js';
import {DigitalJourneyQuery} from "../../apps/api/src/production-platform/journey-query.js";
import {JourneyFactRepository} from '../../apps/api/src/production-platform/journey-fact-repository.js';
import {DevelopmentWorkspaceQuery} from '../../apps/api/src/production-platform/development-workspace-query.js';
import {readDesignerBusinessRoots} from '../../apps/api/src/production-platform/development-workbench-business-roots.js';
import {DevelopmentWorkspaceFilterSchema} from '@dx-rework/contracts/digital-development-workspace';
import {DigitalProductionIdentityService} from "../../apps/api/src/production-platform/identity-service.js";
import {DigitalDevelopmentService} from "../../apps/api/src/production-platform/development-service.js";
import {developmentFullPdfName} from '../../apps/api/src/production-platform/development-full-pdf.js';
import {DevelopmentPrintSheetService} from "../../apps/api/src/production-platform/development-print-sheet-service.js";
import {DigitalProductionTaskService} from "../../apps/api/src/production-platform/task-service.js";
import {DigitalProductionAccessService} from "../../apps/api/src/production-platform/access-service.js";
import {DigitalProductionNotificationService} from "../../apps/api/src/production-platform/notification-service.js";
import {DigitalQuotationService} from "../../apps/api/src/production-platform/quotation-service.js";
import {DigitalBudgetService} from '../../apps/api/src/production-platform/budget-service.js';
import {OrderTimePlanRepository} from '../../apps/api/src/production-platform/order-time-plan-repository.js';
import {OrderTimeRequestService} from '../../apps/api/src/production-platform/order-time-request-service.js';
import {configureTimelineAdoption} from '../../apps/api/src/production-platform/fixed-timeline-mode.js';
import {orderTimeNativeExecutor} from '../../apps/api/src/production-platform/order-time-native-commands.js';
import {ProductionReadinessService} from '../../apps/api/src/production-platform/production-readiness-service.js';
import {DevelopmentDocumentSchema,type DevelopmentDocument,type DevelopmentSheet} from "@dx-rework/contracts/digital-development";
import {DigitalOrderCreateSchema} from '@dx-rework/contracts/digital-production';
import {DESIGNER_QUOTATION_STATUS_DISPLAY,type DesignerQuotationStatusCode,QuotationConfirmationSchema} from '@dx-rework/contracts/digital-quotation';
import {CreateSupplierSchema,type PackingTimeInput} from '@dx-rework/contracts';
import type {DevelopmentReturnIssue} from '@dx-rework/contracts/digital-development-amendments';
import {PatternRoomOrderService} from "../../apps/api/src/pattern-room/order-service.js";
import {PATTERN_HOURLY_PRICE_ID,PatternRoomPriceService} from "../../apps/api/src/pattern-room/price-service.js";
import {RootAwareTodoProjectionService} from "../../apps/api/src/todos/root-aware-projection-service.js";
import {TodoService} from "../../apps/api/src/todos/service.js";
import {exerciseDevelopmentSlaNative} from '../helpers/development-sla-native-fixture.js';
import {boardSampleGate} from '../../apps/api/src/production-platform/development-board-sample-gate.js';
import {captureTechnicalEnrollment} from '../../apps/api/src/production-platform/development-cycle-evidence.js';
import {publishedTechnicalFixture} from '../helpers/development-technical-fixture.js';
import {businessNow} from '../../apps/api/src/acceptance-clock/business-time.js';
import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import {arrangementInput,arrangeTestRound} from "../helpers/development-arrangement-fixture.js";
import {businessAnchorFixture} from "../helpers/business-anchor-fixture.js";
import {failedFrameworkWashingFixture,prepareRewashSettings} from '../helpers/order-time-rewash-fixture.js';
import {createHistoricalPatternFixture} from '../helpers/historical-pattern-fixture.js';
import {completeInspectionReport} from '../inspection-report-fixture.js';
import {initialDevelopmentDocument} from '../../apps/web/src/digital-development-editing.js';
import {DEVELOPMENT_PRINT_BASIS_CHANGED} from '../../apps/web/src/development-print-sheet-workspace.js';
import {testExecutionConfig} from "../../scripts/test-execution-config.mjs";
vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)("S1 development read through original App and native signed identity",()=>{
 let f:Awaited<ReturnType<typeof businessAnchorFixture>>,app:ReturnType<typeof buildApp>,browser:Browser,server:Server,output:string,base:string;
 let prepareDevelopment:(published?:boolean,accessoryId?:string,completeHandover?:boolean,nativeDraft?:boolean,stylePrefix?:string,shape?:(document:DevelopmentDocument)=>void,styleNo?:string,existingSourceId?:string)=>Promise<{id:string;materialId:string}>;
 let prepareHandling:(own?:{id:string;materialId:string},roles?:{cutter:string;sewer:string})=>Promise<{id:string;paperId:string;shippingId:string}>;
 let boardRounds:DevelopmentRoundService;
 let execution:DevelopmentExecutionService,employeeAccess:EmployeeAccessService,sourceId:string,paperId:string,foreignSourceId:string,foreignTaskId:string,draftId:string,commentSourceId:string,commentShippingId:string,uploadSourceId:string,uploadPaperId:string;
 let externalSourceId:string,externalTaskId:string,externalRequestId:string;
 const tokens=new Map<string,string>(),evidence=join(process.env.M01_SETTINGS_NATIVE_EVIDENCE??tmpdir(),"development-read");
 const readerRequests=new Map<string,Set<Promise<void>>>(),closedReaderSessions=new Set<string>();
 let loginRole:(role:string)=>Promise<string>;
 const path=(id:string)=>`/digital-production/sources/${id}/execution`;
 const get=(role:string,url:string)=>app.inject({method:"GET",url,headers:{cookie:"dx_rework_session="+tokens.get(role)}});
 beforeAll(async()=>{
  f=await businessAnchorFixture(url!);
  // Match the original full-schema technical fixture's current capability load.
  for(const actor of Object.values(f.people)){
   const rows=(await f.db.query('SELECT DISTINCT c.capability FROM user_role_assignments a JOIN role_capabilities c USING(role_code) WHERE a.user_id=$1 AND a.revoked_at IS NULL',[actor.actorId])).rows;
   actor.authorizationCapabilities=[...new Set([...(actor.authorizationCapabilities??[]),...rows.map(row=>row.capability as string)])];
  }
  const secret="TEST S1 development native browser ".repeat(3),root=new RootAuthority(f.db,"anchor-test","uat-root");
  const provider=new AcceptanceDingTalkProvider(f.db,"anchor-test",secret),store=new PostgresAuthStore(f.db,"anchor-test","uat-root");
  const auth=new AuthService(provider,store,"anchor-test",3600000,secret);
  loginRole=async role=>(await auth.loginMobile(mintAcceptanceLoginCode(role,secret))).token;
  employeeAccess=new EmployeeAccessService(f.db,"anchor-test",f.access,store,provider,{enabled:false,dingtalkUserId:undefined,secret:undefined},"uat-root");
  const config=loadConfig({NODE_ENV:"test",DATABASE_URL:url!,DINGTALK_CORP_ID:"anchor-test",DINGTALK_H5_APP_KEY:"TEST",DINGTALK_H5_APP_SECRET:secret,DINGTALK_WEB_CLIENT_ID:"TEST",DINGTALK_WEB_CLIENT_SECRET:secret,DINGTALK_QR_REDIRECT_URI:"https://architecture.invalid/auth/qr/callback",APP_BASE_PATH:"/",SESSION_SECRET:secret});
  const authenticate:typeof auth.authenticate=(token,context)=>auth.authenticate(token,context);
  const native=new PatternRoomOrderService(f.db,new RootAwareTodoProjectionService(new TodoService(f.db)),{ordersEnabled:true});
  const identity=new DigitalProductionIdentityService(f.db,true),forms=new DigitalDevelopmentService(f.db,true,native),tasks=new DigitalProductionTaskService(f.db);
  execution=new DevelopmentExecutionService(f.db,true,native,"TEST S1 preview secret not live");
  boardRounds=new DevelopmentRoundService(f.db,true,native);
  const prices=new PatternRoomPriceService(f.db),option=(await prices.options(f.root))[0]!,quote=await prices.quote(f.root,'category',option.priceId);
  const category=await prices.change(f.root,'category',option.priceId,{version:quote.version,amount:'10.000',enabled:true,reason:'TEST isolated S1 sample'},randomUUID());
  const designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const prepare=prepareDevelopment=async(published=true,accessoryId?:string,completeHandover=false,nativeDraft=false,stylePrefix='TEST-S1-',shape?:(document:DevelopmentDocument)=>void,styleNo?:string,existingSourceId?:string)=>{
   const source=existingSourceId?{sourceId:existingSourceId}:await identity.createSource(designer,{developmentType:'头版',designStyleNo:styleNo??stylePrefix+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID(),nativeDraft);
   const materialId=randomUUID(),photo=await f.image(designer);
   const document=DevelopmentDocumentSchema.parse({documentFormatVersion:2,sizeQuantities:[],template:'上衣',quantity:1,sampleSize:'',orderDate:null,returnDate:null,unit:'cm',sizes:[],measurements:[],interlining:'',placketInterlining:'',sewingThread:'',buttonholeThread:'',stitchDensity:'',washingIroning:'',packaging:'',formalSizes:'',casualSizes:'',mainLabel:false,mainLabelMethod:'',sizeLabel:false,careLabel:false,instructions:'TEST S1 原制作说明',craft:'无',washing:'免洗',materials:[{materialId,category:'主布',fabricType:'梭织' as const,label:'主布',supplier:'TEST',name:'TEST棉布',width:'150',weight:'200',composition:'棉',consumption:'',color:'黑',specification:'TEST40支',quantity:'1',requiredThisRound:true,available:true,expectedDate:null}],files:[{attachmentId:photo,kind:'款图'}]});
   document.patternCategoryId=category.priceId;
   if(completeHandover)document.materials[0]!.quantityUnit='米';
   // A native reserved draft declares the material only. Actual warehouse or
   // development-clerk availability must not be fabricated in its version.
   if(nativeDraft){
    document.materials[0]={...document.materials[0]!,category:'辅料',label:'辅料',name:'TEST 扣件',quantityUnit:'件',available:false,
     expectedDate:beijingCalendarDate(new Date(businessNow().getTime()+86400000))};
   }
   if(accessoryId)document.materials.push({...document.materials[0]!,materialId:accessoryId,category:'辅料',label:'TEST 必需纽扣',name:'TEST 必需纽扣',available:false,expectedDate:'2027-01-01'});
   shape?.(document);
   const saved=await forms.save(designer,source.sourceId,{expectedVersion:0,document},randomUUID(),document.materialSupplierCatalog===true);
   if(published)await forms.publish(designer,source.sourceId,saved.version,randomUUID(),{categoryId:category.priceId,priceVersion:category.version});
   return {id:source.sourceId,materialId};
  };
  prepareHandling=async(existing,roles)=>{
   const own=existing??await prepare(),id=own.id;
   const fixed=await execution.read(f.root,id);
   await execution.configureFixedCutting(f.root,id,{expectedVersion:fixed.fixedCutting?.version??0,assigneeId:roles?.cutter??worker.actorId,reason:'TEST native fixed cutter'},randomUUID());
   const before=await execution.read(f.root,id),check=before.tasks.find(t=>t.taskKind==='development_materials')!;
   const observed=before.materialVerification!;
   const checks=observed.entries.map(({materialId})=>({materialId,physical:true,quantity:true,color:true,specification:true}));
   const verified=await execution.saveMaterials(f.root,id,{taskId:check.taskId,expectedVersion:observed.version,expectedDocumentVersion:before.sheet.version,
    entries:checks.map(row=>({...row,usage:'use',note:'TEST actual clerk verification',confirmedWith:''})),note:'TEST S1 material verification',result:'通过'},randomUUID());
   await execution.check(f.root,id,{taskId:check.taskId,result:'通过',note:'TEST native material check',expectedVerificationVersion:verified.version,items:checks},randomUUID());
   if(roles){
    const plan=await arrangementInput(f.db,execution,f.root,id,worker.actorId);
    const assignment=plan.entries.find(entry=>entry.kind==='development_sewing')!;
    assignment.assigneeId=roles.sewer;assignment.reason='TEST 原总委派安排车板人员';
    await execution.arrange(f.root,id,plan,randomUUID());
   }else await arrangeTestRound(f.db,execution,f.root,id,worker.actorId);
   const state=await execution.read(f.root,id);return {id,paperId:state.tasks.find(t=>t.taskKind==='development_pattern')!.taskId,shippingId:state.tasks.find(t=>t.taskKind==='development_shipping')!.taskId};
  };
  const own=await prepareHandling();sourceId=own.id;paperId=own.paperId;
  const commentOwn=await prepareHandling();commentSourceId=commentOwn.id;commentShippingId=commentOwn.shippingId;
  const uploadOwn=await prepareHandling();uploadSourceId=uploadOwn.id;uploadPaperId=uploadOwn.paperId;
  const externalOwn=await prepareHandling();externalSourceId=externalOwn.id;
  const external=await execution.externalPattern(f.people['pattern-room-supervisor']!,externalSourceId,{action:'request',roundNumber:1,note:'TEST original external paper request'},randomUUID());
  externalTaskId=external.taskId;externalRequestId=external.requestId;
  foreignSourceId=(await prepare()).id;foreignTaskId=(await execution.read(f.root,foreignSourceId)).tasks.find(t=>t.taskKind==='development_materials')!.taskId;
  draftId=(await prepare(false)).id;
  app=buildApp({config,auth,checkDatabase:async()=>undefined,getAppliedSchemaHistory:async()=>null,access:{authenticate,root,service:f.access},patternRoomOrders:{authenticate,root,service:native,attachments:f.attachments},patternRoomPrices:{authenticate,root,service:prices},
   cutting:{authenticate,root,service:new CuttingSourceService(f.db),attachments:f.attachments},
   rework:{authenticate,root,service:new ReworkInitiationService(f.db,'anchor-test'),businessDetailService:new ReworkBusinessDetailService(f.db),attachments:f.attachments},
   sourcing:{authenticate,root,service:f.sourcing,contracts:f.contracts,reporting:new ProductionReportingService(f.db)},
   tools:{authenticate,isRootUser:id=>root.isRootUser(id),attachments:f.attachments,exports:new ExportJobService(f.db),
    canDownloadBoundAttachment:async(actor,binding)=>{
     if(binding.entityType==='receiving_difference_resolution')return binding.mimeType.startsWith('image/')&&(actor.actorRoles.length>0||await root.isRootUser(actor.actorId));
     return f.sourcing.canDownloadBoundAttachment({actorId:actor.actorId,actorRoles:actor.actorRoles,
      authorizationCapability:'sourcing:view',authorizationCapabilities:actor.capabilities,requestId:randomUUID()},binding);
    }},
   digitalIdentity:{authenticate,root,service:identity,creationEnabled:true,workbenchNumberedCreation:true,developmentQrBase:'https://architecture.invalid/',developmentService:forms,developmentRounds:boardRounds,developmentExecution:execution,developmentAttachments:f.attachments,readinessService:new ProductionReadinessService(f.db),bulkPreparationService:new BulkPreparationService(f.db),closureService:new OrderClosureService(f.db),factoryFlowService:new FactoryFlowService(f.db),bulkWashing:new BulkWashingService(f.db),qcProgress:new QcProductionProgressService(f.db),journeys:new DigitalJourneyQuery(f.db),quotationService:new DigitalQuotationService(f.db,true),budgetService:new DigitalBudgetService(f.db,true),taskService:tasks,accessService:new DigitalProductionAccessService(f.db),notificationService:new DigitalProductionNotificationService(f.db)}});await app.ready();
  for(const role of ['root','pattern-room-worker','worker-a','worker-b','pattern-room-supervisor','development-clerk'])tokens.set(role,(await auth.loginMobile(mintAcceptanceLoginCode(role,secret))).token);
  output=await mkdtemp(join(tmpdir(),"dx-development-read-native-"));const previous=process.env.NODE_ENV;
  try{process.env.NODE_ENV="production";await build({root:resolve("apps/web"),configFile:resolve("apps/web/vite.config.ts"),mode:"production",base:"/",build:{outDir:output,emptyOutDir:true}});}finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
  const html=await readFile(join(output,"index.html"));
  server=createServer(async(request,response)=>{
   const readerSession=typeof request.headers['x-test-original-reader']==='string'?request.headers['x-test-original-reader']:undefined;
   if(readerSession&&closedReaderSessions.has(readerSession)){response.writeHead(410);response.end();return;}
   let settle:(()=>void)|undefined;const active=readerSession?readerRequests.get(readerSession):undefined;
   if(active){let finish!:()=>void;const pending=new Promise<void>(done=>{finish=done;});active.add(pending);settle=()=>{active.delete(pending);finish();};}
   try{
   const path=request.url??"/";
   if(path.startsWith('/__test-storage?')){
    const query=new URL(path,'http://TEST.invalid').searchParams,key=query.get('key')!,bytes=f.storage.objectBytes.get(key);
    const disposition=query.get('disposition')==='attachment'?`attachment; filename*=UTF-8''${encodeURIComponent(query.get('filename')??'file')}`:'inline';
    response.writeHead(bytes?200:404,{'content-type':f.storage.objects.get(key)?.mimeType??'application/octet-stream','content-disposition':disposition});
    response.end(bytes?Buffer.from(bytes):undefined);return;
   }
   if(path.startsWith("/api/")){
    const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));const payload=Buffer.concat(chunks),headers={...request.headers,host:"architecture.invalid",origin:"https://architecture.invalid"};delete headers["content-length"];
    const reply=await app.inject({method:request.method as "GET"|"POST"|"PATCH"|"DELETE",url:path.slice(4),headers,...(payload.length?{payload}:{})});response.writeHead(reply.statusCode,reply.headers);response.end(reply.rawPayload);return;
   }
   if(path.startsWith("/assets/")){const asset=new URL(path,"http://TEST.invalid").pathname;if(!/^\/assets\/[A-Za-z0-9_.-]+$/.test(asset)){response.writeHead(400);response.end();return;}response.writeHead(200,{"content-type":extname(asset)===".css"?"text/css":"text/javascript"});response.end(await readFile(join(output,asset.slice(1))));return;}
   response.writeHead(200,{"content-type":"text/html;charset=utf-8"});response.end(html);
  }catch{response.writeHead(500);response.end();}finally{settle?.();}});
  await new Promise<void>(done=>server.listen(0,"127.0.0.1",done));const address=server.address();if(!address||typeof address==="string")throw Error("Owned native loopback required");base="http://127.0.0.1:"+address.port;
  const grant=f.storage.createDownloadGrant.bind(f.storage);
  f.storage.createDownloadGrant=async(key,options)=>({...await grant(key,options),downloadUrl:base+'/__test-storage?'+
   new URLSearchParams({key,disposition:options.disposition??'attachment',filename:options.filename})});
  const {chromium}:{chromium:typeof Chromium}=await import(process.env.PLAYWRIGHT_IMPORT??"playwright-core");browser=await chromium.launch({headless:true,...(process.env.M01_SETTINGS_BROWSER_EXECUTABLE?{executablePath:process.env.M01_SETTINGS_BROWSER_EXECUTABLE}:{}),args:["--no-sandbox"]});await mkdir(evidence,{recursive:true});
 });
 afterAll(async()=>{await browser?.close();if(server){server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));}await app?.close();await f?.dispose();if(output)await rm(output,{recursive:true,force:true});});

 it('R04 keeps a legacy designer pricing draft through a same-page production update',async()=>{
  const designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const id=randomUUID(),resource={kind:'source' as const,id};
  // Historical sources from before the designer pricing policy have no policy value.
  await f.db.query(`INSERT INTO digital_production_sources
   (source_id,created_by,development_type,design_style_no,customer_code,workbench_commercial_policy)
   VALUES ($1,$2,'头版',$3,'PD',NULL)`,[id,designer.actorId,'TEST-R04-'+id]);
  await prepareDevelopment(true,randomUUID(),false,false,'TEST-R04-',document=>{
   Object.assign(document.materials.at(-1)!,{quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',quantity:'100',samplePurpose:'车缝'});
  },undefined,id);
  const rowId=randomUUID();
  const draft=await quotationHistory(f.db).seed(designer,resource,{expectedVersion:0,document:{fabricType:'针织',productCategory:'上衣',monthSeries:'',date:'2026-11-08',currency:'人民币',
   rows:[{rowId,section:'主料',category:'',name:'TEST面料',specification:'40支',unit:'米',supplier:'TEST',consumption:'',unitPrice:'8'}],
   freight:'0',cm:'0',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'0',imageAttachmentIds:[],
  },assignments:[{rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:designer.actorId,priceRole:'sample_designer'}]});
  const priced=await quotationHistory(f.db).prior(worker,resource,rowId,{expectedVersion:draft.version,consumption:'1'});
  expect(priced.requiresWorkbenchPricing).toBeUndefined();
  const ctx=await browser.newContext({viewport:{width:1280,height:850}});
  try{
   await ctx.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(7000);
   await page.goto(base+'/ui/digital-production?workspace=designer&section=workspace&development='+id);
   const open=async(name:string)=>{
    const panel=page.getByRole('region',{name,exact:true});
    await panel.waitFor();if(!await panel.evaluate(el=>el.hasAttribute('open')))await panel.locator('summary').first().click();
    return panel;
   };
   const quote=await open('对客户报价表');
   const rate=quote.getByLabel('报价倍率（%）',{exact:true}),price=quote.getByLabel('对客户单价（元/件）',{exact:true});
   await rate.fill('125');
   const panel=await open('订单生产信息增减');
   await panel.getByText('补每件用量',{exact:true}).click();
   await panel.getByLabel('每件用量（粒）').fill('4');
   await panel.getByText('确认补每件用量',{exact:true}).click();
   await panel.getByText('已保存，已读取最新资料').waitFor();
   await open('对客户报价表');
   await rate.focus();expect(await rate.inputValue()).toBe('125');
   await quote.getByText(/生产资料已更新，当前输入已保留/).waitFor();
   await price.fill('19.57');
   await panel.locator('.production-amend-row').filter({hasText:'TEST 必需纽扣'}).getByText('取消使用').click();
   await panel.getByText('确认取消',{exact:true}).click();
   await panel.getByText('已保存，已读取最新资料').waitFor();
   await price.focus();expect(await price.inputValue()).toBe('19.57');
   expect((await new DigitalQuotationService(f.db,true).read(designer,resource)).confirmedVersion).toBeNull();
  }finally{await ctx.close();}
 },60000);
 it('R07 shows pause or cancellation before editing and rejects a stale designer form without new evidence',async()=>{
  const own=await prepareDevelopment(true,randomUUID(),false,false,'TEST-R07-',document=>{
   Object.assign(document.materials.at(-1)!,{quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',quantity:'100',samplePurpose:'车缝'});
  });
  const source={kind:'source' as const,id:own.id},tasks=new DigitalProductionTaskService(f.db);
  const forms=new DigitalDevelopmentService(f.db,true),read=()=>forms.read(f.people['sample-designer']!,own.id);
  const initial=await read();
  const ctx=await browser.newContext({viewport:{width:1280,height:850}});
  try{
   await ctx.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(12000);
   const panel=page.getByRole('region',{name:'订单生产信息增减',exact:true});
   const open=async()=>{
    await page.goto(base+'/ui/digital-production?workspace=designer&section=workspace&development='+own.id);
    await panel.waitFor();if(!await panel.evaluate(el=>el.hasAttribute('open')))await panel.locator('summary').first().click();
   };
   const locked=async(text:string)=>{
    await panel.getByText(text,{exact:true}).waitFor();
    expect(await panel.locator('input,textarea,button').count()).toBe(0);
    expect((await read()).version).toBe(initial.version);
   };
   await open();
   await panel.getByText('补每件用量',{exact:true}).click();
   await panel.getByLabel('每件用量（粒）').fill('4');
   await tasks.controlResource(f.root,source,'pause','TEST 同单暂停',randomUUID());
   const reply=page.waitForResponse(r=>r.url().endsWith('/development/production-material'));
   await panel.getByText('确认补每件用量',{exact:true}).click();
   expect((await reply).status()).toBe(409);
   await locked('订单已暂停，暂不能增减');
   await open();await locked('订单已暂停，暂不能增减');
   await tasks.controlResource(f.root,source,'resume','TEST 恢复',randomUUID());
   await open();await panel.getByText('补每件用量',{exact:true}).waitFor();
   await tasks.controlResource(f.root,source,'cancel','TEST 取消',randomUUID());
   await open();await locked('订单已取消，仅可查看');
   expect((await read()).document).toEqual(initial.document);
  }finally{await ctx.close();}
 });
 it('S08 published designer adjusts auxiliary usage and cancels on the original source, stale and cross-role commands preserve the new version',async()=>{
  const accessory=randomUUID();
  const own=await prepareDevelopment(true,accessory,false,false,'TEST-S08-',document=>{
   Object.assign(document.materials.at(-1)!,{quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',quantity:'100',samplePurpose:'车缝'});
  });
  const ctx=await browser.newContext({viewport:{width:1280,height:850}});
  try{
   await ctx.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(7000);
   const url=base+'/ui/digital-production?workspace=designer&section=workspace&development='+own.id;
   // Hold the actual initial panel read across a successful save.
   // Both the delayed reply and the post-save detail come from PostgreSQL.
   const detailUrl='**/sources/'+own.id+'/development';
   let reads=0,release=()=>{};
   const hold=new Promise<void>(resolve=>{release=resolve;});
   let captured:(v:number)=>void=()=>{};
   const openingVersion=new Promise<number>(resolve=>{captured=resolve;});
   let delayed:BrowserRequest|undefined;
   await page.route(detailUrl,async route=>{
    if(route.request().method()!=='GET'||++reads!==2)return route.continue();
    delayed=route.request();
    const original=await route.fetch();
    captured((await original.json()).version);
    await hold;
    await route.fulfill({response:original});
   });
   await page.goto(url);
   const panel=page.getByRole('region',{name:'订单生产信息增减',exact:true});
   const open=async()=>{
    await panel.waitFor();if(!await panel.evaluate(el=>el.hasAttribute('open')))await panel.locator('summary').first().click();
   };
   const route='/api/digital-production/sources/'+own.id+'/development/production-material';
   const forms=new DigitalDevelopmentService(f.db,true),actor=f.people['sample-designer']!;
   const initial=await forms.read(actor,own.id);
   await open();
   expect(await openingVersion).toBe(initial.version);
   expect(await panel.evaluate(el=>el.nextElementSibling?.querySelector('h2')?.textContent)).toBe('操作记录');
   await panel.getByText('补每件用量',{exact:true}).click();
   await panel.getByLabel('每件用量（粒）').fill('4');
   // Initial readers (including ?round=...) may still be in flight. Match
   // the first current-sheet request STARTED after the PUT response. Never
   // filter by status, body or expected version: a stale read must fail.
   const sourcePath=route.slice(0,route.lastIndexOf('/'));
   const postSaveReads=new WeakSet<BrowserRequest>();
   let acknowledged=false;
   page.on('request',request=>{
    if(acknowledged&&request.method()==='GET'&&request.url().endsWith(sourcePath))postSaveReads.add(request);
   });
   const [updated,detail]=await Promise.all([
    page.waitForResponse(r=>{
     if(r.request().method()!=='PUT'||!r.url().endsWith(route))return false;
     acknowledged=true;return true;
    }),
    page.waitForResponse(r=>postSaveReads.has(r.request())),
    panel.getByText('确认补每件用量',{exact:true}).click(),
   ]);
   expect(updated.status(),await updated.text()).toBe(200);
   expect(detail.status(),await detail.text()).toBe(200);
   const receiptVersion=(await updated.json()).version;
   expect(receiptVersion).toBeGreaterThan(initial.version);
   expect(await detail.json()).toMatchObject({sourceId:own.id,version:receiptVersion});
   const late=page.waitForResponse(r=>r.request()===delayed);
   release();
   expect((await (await late).json()).version).toBe(initial.version);
   await panel.getByText('已保存，已读取最新资料').waitFor();
   await panel.locator('.production-amend-row').filter({hasText:'TEST 必需纽扣'}).getByText(/每件 4粒/).waitFor();
   const inputs={expectedDocumentVersion:initial.version,roundNumber:1,lines:[],materialId:accessory,action:'取消' as const};
   await expect(forms.changeProductionMaterial(actor,own.id,inputs,randomUUID())).rejects.toThrow('已变化');
   const current=await forms.read(actor,own.id);
   expect(current.document!.materials.at(-1)).toMatchObject({materialId:accessory,designerUsage:'4',quantity:'100'});
   await expect(forms.changeProductionMaterial(f.people['pattern-room-worker']!,own.id,{...inputs,expectedDocumentVersion:current.version},randomUUID())).rejects.toThrow();
   await panel.locator('.production-amend-row').filter({hasText:'TEST 必需纽扣'}).getByText('取消使用').click();
   const receipt=page.waitForResponse(r=>r.url().endsWith(route));
   await panel.getByText('确认取消',{exact:true}).click();
   const removed=await receipt;expect(removed.status(),await removed.text()).toBe(200);
   const after=await forms.read(actor,own.id);
   expect(after.document!.materials.map(m=>m.materialId)).toEqual([own.materialId]);
   expect(after.roundNumber).toBe(1);
   expect((await f.db.query("SELECT count(*)::int n FROM digital_development_amendments WHERE source_id=$1 AND amendment_kind='designer_correction'",[own.id])).rows[0].n).toBe(2);
  } finally {await ctx.close();}
 },60000);
 it("S08 later additions keep the original sewing assignment without a second check or wage",async()=>{
  const designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const prepared=await prepareDevelopment(true,undefined,true,false,'TEST-S08-BOARD-',document=>{
   Object.assign(document,{sampleSize:'M',sizes:['M'],sizeQuantities:[1],measurements:[{name:'袖长',values:['6']}]});
  });
  const {id}=prepared,client=await f.db.connect();try{
   const event=(await client.query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[id])).rows[0]!;
   await captureTechnicalEnrollment(client,designer.actorId,id,event.id);
  }finally{client.release();}
  await prepareHandling(prepared);
  const initial=await execution.read(f.root,id);
  const paper=initial.tasks.find(t=>t.taskKind==='development_pattern')!;
  const artifact=await publishedTechnicalFixture(f.db,f.root,id,initial.sheet.document!,initial.sheet.version,worker.actorId,f.attachments,f.storage);
  if(!artifact)throw Error('TEST original paper requires a published artifact');
  await execution.complete(f.root,id,{taskId:paper.taskId,note:'TEST 原轮纸样',attachmentIds:[],artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:'整款'}},randomUUID());
  const cut=(await execution.read(f.root,id)).tasks.find(t=>t.taskKind==='development_cutting')!;
  await execution.complete(f.root,id,{taskId:cut.taskId,note:'TEST 原轮裁板',attachmentIds:[]},randomUUID());
  const forms=new DigitalDevelopmentService(f.db,true);
  const read=()=>execution.read(f.root,id);
  const sewing=(await read()).tasks.find(t=>t.taskKind==='development_sewing')!;
  expect(sewing.state).toBe('ready');
  const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-S8-W',supplierName:'TEST-S8-W',supplierType:'fabric',changeReason:'TEST 补料目录'}));
  const add=async(samplePurpose:'吊牌'|'包装'|'车缝')=>{
   const sheet=await forms.read(designer,id),material={...initial.sheet.document!.materials[0]!,category:'辅料' as const,materialId:randomUUID(),
    samplePurpose,supplierReference:supplier,supplier:'TEST-S8-W',available:false,color:'黑',name:'TEST '+samplePurpose,consumption:'',requiredThisRound:true,
    quantity:'100',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',designerHasMaterial:false,expectedDate:'2027-05-20'};
   await forms.changeProductionMaterial(designer,id,{roundNumber:1,expectedDocumentVersion:sheet.version,action:'增加',material,lineIds:[],lines:[]},randomUUID());
   return (await forms.read(designer,id)).document!.materials.at(-1)!.materialId;
  };
  const added=[await add('吊牌'),await add('包装')];
  expect((await read()).tasks.find(t=>t.taskId===sewing.taskId)?.state).toBe('ready');
  added.push(await add('车缝'));
  const held=await read();
  expect(held.tasks.find(t=>t.taskId===sewing.taskId)?.state).toBe('ready');
  expect(held.tasks.filter(t=>t.taskKind==='development_material_recheck'&&t.state==='ready')).toHaveLength(0);
  for(const materialId of added.reverse()){
   const sheet=await forms.read(designer,id);
   const input={roundNumber:1,expectedDocumentVersion:sheet.version,action:'取消' as const,materialId,lines:[]};
   const key=randomUUID(),result=await forms.changeProductionMaterial(designer,id,input,key);
   expect(await forms.changeProductionMaterial(designer,id,input,key)).toEqual(result);
   expect((await read()).tasks.filter(t=>t.taskKind==='development_sewing')).toMatchObject([{taskId:sewing.taskId,state:'ready'}]);
  }
  const end=await read();
  expect(end.tasks.filter(t=>t.taskKind==='development_material_recheck'&&t.state==='ready')).toHaveLength(0);
  expect(end.tasks.filter(t=>t.taskKind==='development_pattern'||t.taskKind==='development_cutting').every(t=>t.state==='completed')).toBe(true);
 },60000);
 it('S09 sends a parallel trial to its actual worker, returns a photo, adopts once and delivers the same piece to the clerk',async()=>{
  const designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const {id}=await prepareHandling(await prepareDevelopment(true,undefined,true,false,'TEST-S09-',document=>{document.quotationMode='automatic_v1';}));
  const role=async(key:string)=>{
   const ctx=await browser.newContext({viewport:{width:1230,height:850}});
   await ctx.addCookies([{name:'dx_rework_session',value:await loginRole(key),url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(8000);
   return page;
  };
  const page=await role('sample-designer'),maker=await role('pattern-room-worker'),clerk=await role('development-clerk');
  await maker.context().route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin===base||['data:','blob:'].includes(url.protocol))return route.continue();
   if(url.origin!=='https://private.example.test'||request.method()!=='POST')return route.abort();
   // Only the private object store is synthetic; intent, finalization, source
   // access, technical versions and completion use the original authenticated API.
   const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
   const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
   expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);expect(sha256).toBe(form.get('x-oss-meta-sha256'));
   await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
  });
  try{
   const panel=page.getByRole('region',{name:'订单生产信息增减',exact:true});
   const open=async()=>{
    await page.goto(base+'/ui/digital-production?workspace=designer&section=workspace&development='+id);
    await panel.locator('summary').first().click();
   };
   await open();
   await panel.getByRole('button',{name:'新增工艺'}).click();
   await panel.locator('select[name=worker]').selectOption(worker.actorId);
   await panel.locator('input[name=instructions]').fill('TEST 右袖印花');
   const issued=page.waitForResponse(r=>r.url().endsWith('/development/production-craft'));
   await panel.getByRole('button',{name:'发给师傅'}).click();
   const issue=await issued;
   expect(issue.status(),await issue.text()).toBe(200);
   const {taskId}=await issue.json();
   await panel.getByText(/印花 · 试做中/).waitFor();
   expect(await panel.getByText(/TEST 右袖印花/).count()).toBe(1);

   const work=await execution.read(worker,id);
   expect(work.tasks.find(t=>t.taskId===taskId)).toMatchObject({state:'ready',assigneeId:worker.actorId});
   expect(work.tasks.find(t=>t.taskKind==='development_pattern')?.state).toBe('ready');
   await maker.goto(base+'/ui/digital-production?task='+taskId+'&taskView=handle');
   await maker.getByText(/TEST 右袖印花/).first().waitFor();
   const image=await sharp({create:{width:32,height:32,channels:3,background:'#24a8d6'}}).png().toBuffer();
   await maker.getByLabel(/实际工艺回样照片/).setInputFiles({name:'TEST-return.png',mimeType:'image/png',buffer:image});
   await maker.getByText(/TEST-return.png/).first().waitFor();
   const done=maker.waitForResponse(r=>r.url().endsWith('/execution/route'));
   await maker.getByRole('button',{name:'完成并交出'}).click();
   const response=await done;
   expect(response.status(),await response.text()).toBe(200);
   await open();
   const imageUrl=await panel.getByRole('link',{name:'查看回样 1'}).getAttribute('href');
   expect((await page.request.get(new URL(imageUrl!,base).href)).status()).toBe(200);
   let failRead=false,writes=0;
   page.on('request',request=>{if(request.method()==='PUT'&&request.url().endsWith('/development/production-craft')){writes++;failRead=true;}});
   await page.route('**/sources/'+id+'/development*',async route=>{
    const request=route.request();
    if(failRead&&request.method()==='GET'&&new URL(request.url()).pathname.endsWith('/development')){
     failRead=false;return route.abort();
    }
    return route.continue();
   });
   const adopt=page.waitForResponse(r=>r.url().endsWith('/development/production-craft'));
   await panel.getByRole('button',{name:'采纳',exact:true}).click();
   const accepted=await adopt;
   expect(accepted.status(),await accepted.text()).toBe(200);
   await panel.getByText(/已保存.*暂未/).waitFor();
   expect(await panel.getByRole('button',{name:'采纳',exact:true}).count()).toBe(0);
   const readQuote=page.waitForResponse(r=>r.request().method()==='GET'&&r.url().endsWith('/sources/'+id+'/quotation'));
   const readHand=page.waitForResponse(r=>r.request().method()==='GET'&&r.url().endsWith('/sources/'+id+'/production-readiness'));
   await panel.getByRole('button',{name:'重新读取最新资料'}).click();
   await panel.getByText(/印花 · 已采纳 · 待文员实收/).waitFor();
   await panel.getByText(/印花 · 生产使用中/).waitFor();
   expect(await panel.getByRole('button',{name:'采纳',exact:true}).count()).toBe(0);
   const [quote,hand]=await Promise.all([readQuote,readHand]);
   expect(quote.status()).toBe(200);expect(hand.status()).toBe(200);
   expect(writes).toBe(1);
   const result=await execution.read(f.root,id);
   expect((await hand.json()).sourceDocumentVersion).toBe(result.sheet.version);
   expect(JSON.stringify((await quote.json()).rows)).toContain('印花');
   const receipts=result.tasks.filter(t=>t.taskKind==='development_craft_clerk_receipt');
   expect(receipts).toHaveLength(1);
   expect(receipts[0]).toMatchObject({state:'ready',assigneeId:f.people['development-clerk']!.actorId});
   await clerk.goto(base+'/ui/digital-production?task='+receipts[0]!.taskId+'&taskView=handle');
   const receive=clerk.waitForResponse(r=>r.url().endsWith('/execution/route'));
   await clerk.getByRole('button',{name:'确认收到试样'}).click();
   const received=await receive;
   expect(received.status(),await received.text()).toBe(200);
   const current=await new DigitalDevelopmentService(f.db,true).readDocument(designer,id,undefined,true);
   expect(current.productionChange!.trials).toMatchObject([{taskId,received:true,adopted:current.version}]);
   expect((await execution.read(f.root,id)).tasks.filter(t=>t.taskKind==='development_pattern')).toMatchObject([{state:'ready'}]);
  }finally{await Promise.all([page,maker,clerk].map(p=>p.context().close()));}
 },90000);
 it('S08 adds scoped auxiliary with actual supplier from the original designer panel without adding another clerk verification',async()=>{
  const {id}=await prepareHandling();
  const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-S8-UI',supplierName:'TEST-S8-UI',supplierType:'fabric',changeReason:'TEST 核料'}));
  const ctx=await browser.newContext({viewport:{width:1165,height:840}});
  try{
   await ctx.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(8000);
   await page.goto(base+'/ui/digital-production?workspace=designer&section=workspace&development='+id);
   const panel=page.getByRole('region',{name:'订单生产信息增减',exact:true});
   await panel.locator('summary').first().click();
   const take=async(key:string)=>{
    for(const width of [390,1165]){
     await page.setViewportSize({width,height:840});
     expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
     expect(await panel.innerText()).not.toContain('undefined');
     if(key==='add-trim')expect(await panel.getByLabel('辅料每件用量').evaluate(input=>{
      const box=input.getBoundingClientRect(),label=input.closest('label')!.getBoundingClientRect();
      return box.width>80&&box.left>=label.left-1&&box.right<=label.right+1;
     })).toBe(true);
     await panel.screenshot({path:join(evidence,key+'-'+width+'.png')});
    }
   };
   await panel.getByRole('button',{name:/^工艺\s*\d/}).click();
   expect(await panel.locator('.amend-item').count()).toBe(0);
   await panel.getByRole('button',{name:/^全部\s*\d/}).click();
   await take('materials');
   await panel.getByText('新增辅料',{exact:true}).click();
   await panel.locator('input[id$="-name"]').fill('TEST 黑纽扣');
   await panel.locator('input[id$="-specification"]').fill('12 mm');
   await panel.locator('input[id$="-color"]').fill('黑');
   await panel.locator('input[id$="-quantity"]').fill('100');
   await panel.getByRole('combobox',{name:/单位/}).evaluate(el=>el.scrollIntoView({block:'center'}));
   await panel.getByRole('combobox',{name:/单位/}).click();
   await page.getByRole('option',{name:'粒',exact:true}).click();
   await panel.getByRole('button',{name:'辅料 供应商',exact:true}).click();
   await page.getByRole('textbox',{name:'搜索面辅料供应商'}).fill('TEST-S8-UI');
   await page.getByRole('button',{name:'TEST-S8-UI · TEST-S8-UI'}).click();
   await panel.locator('input[id$="-unitPrice"]').fill('0.35');
   await panel.getByLabel('辅料每件用量').fill('4');
   await take('add-trim');
   await panel.getByRole('combobox',{name:/已有实物/}).evaluate(el=>el.scrollIntoView({block:'center'}));
   await panel.getByRole('combobox',{name:/已有实物/}).click();
   await page.getByRole('option',{name:'是',exact:true}).click();
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   const received=page.waitForResponse(r=>r.url().endsWith('/development/production-material'));
   await panel.getByRole('button',{name:'确认增加'}).click();
   const saved=await received;expect(saved.status(),await saved.text()).toBe(200);
   await panel.getByText('已保存，已读取最新资料').waitFor();
   await panel.locator('.production-amend-row').filter({hasText:'TEST 黑纽扣'}).waitFor();
   const read=await execution.read(f.root,id);
   expect(read.sheet.document!.materials.at(-1)).toMatchObject({name:'TEST 黑纽扣',supplierReference:supplier,quantity:'100',designerUsage:'4',unitPrice:'0.35',available:false});
   const checks=read.tasks.filter(t=>t.taskKind==='development_material_recheck'&&t.state==='ready');
   expect(checks).toHaveLength(0);
   expect(read.tasks.filter(t=>t.taskKind==='development_pattern')).toMatchObject([{state:'ready'}]);
   expect(read.supplementCheckTaskId).toBeNull();
  }finally{await ctx.close();}
 },60000);
 it('Acceptance R3 continues existing independent revision drafts with their original comment and recovers the same result',async()=>{
  const own=await prepareDevelopment(),designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true);
  const original=await forms.read(designer,own.id),image=await f.image(designer);
  await execution.recordUploadPurpose(designer,own.id,image,'客户评语依据');
  const authorToken=await loginRole('sample-designer');
  const post=(url:string,payload:object,key=randomUUID())=>app.inject({method:'POST',url,payload,
   headers:{cookie:`dx_rework_session=${authorToken}`,'idempotency-key':key}});
  const a=await post(`/digital-production/sources/${own.id}/execution/technical/comments`,{
   roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:false,decision:'changes_required',
   text:'TEST R3 真实回版依据',evidenceRefs:[image],evidenceNote:'TEST 客户已经提出具体调整',occurredAt:null});
  expect(a.statusCode,a.body).toBe(200);
  const originalComments=await execution.technicalEvidenceService().read(designer,own.id,1,'整款');
  expect(originalComments.comments.find(item=>item.commentId===a.json().commentId)).toMatchObject({text:'TEST R3 真实回版依据'});
  expect(original.document?.files.find(row=>row.attachmentId===image)).toBeUndefined();
  const historicalRevision={basedOnRound:1,origin:'客户新增要求',customerComment:'TEST R3 真实回版依据',internalProblem:'',explanation:'',categories:['其他'],
   affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板',document:original.document!,
   customerCommentRef:{sourceId:own.id,roundNumber:1,scopeRef:'整款',commentId:a.json().commentId,version:a.json().version}};
  const stageLegacy=async(sourceId:string,revision:object)=>{
   const stored=await app.inject({method:'PUT',url:`/digital-production/sources/${sourceId}/development/round-draft`,
    headers:{cookie:`dx_rework_session=${authorToken}`,'idempotency-key':randomUUID()},payload:{expectedDraftVersion:0,revision}});
   expect(stored.statusCode,stored.body).toBe(200);
  };
  await stageLegacy(own.id,historicalRevision);
  const author=await browser.newContext({viewport:{width:1165,height:747}});
  await author.addCookies([{name:'dx_rework_session',value:authorToken,url:base}]);
  const editor=await author.newPage(),outcome:string[]=[];
  const confirmed=new Map<string,unknown>();
  function buffered<T>(actualUrl:string):T{
   const value=confirmed.get(new URL(actualUrl).pathname);
   if(!value)throw Error('TEST 原复版请求未返回可核对回执');
   return value as T;
  }
  try{
   editor.setDefaultTimeout(7000);
   editor.on('response',response=>{const url=new URL(response.url());if(url.pathname.startsWith('/api/'))outcome.push(`${response.status()} ${url.pathname}`);});
   editor.on('pageerror',error=>outcome.push(error.message));
   // The real publication navigates away immediately. Buffer the exact
   // authenticated response before forwarding it to the original browser.
   await editor.route(url=>url.origin===base&&url.pathname.startsWith('/api/digital-production/sources/')&&/\/development\/round-(publish|draft)$/.test(url.pathname),async route=>{
    const browserRequest=route.request();
    if(!['POST','PUT'].includes(browserRequest.method()))return route.continue();
    const real=await route.fetch();confirmed.set(new URL(browserRequest.url()).pathname,await real.json());
    return route.fulfill({response:real});
   });
   await editor.goto(base+`/ui/digital-production?workspace=designer&section=workspace&area=customer&development=${own.id}`);
   await editor.getByText('TEST R3 真实回版依据',{exact:false}).first().waitFor();
   await editor.getByRole('button',{name:'编辑版单',exact:true}).click();
   await editor.getByLabel('制作说明（选填）',{exact:true}).fill('TEST R3 尚未保存的最终版本 B');
   const reply=editor.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/development/round-publish'));
   await editor.getByRole('button',{name:/正式发布本轮修改|发布复版|建立独立复版单/}).click();
   const result=await reply;
   expect(result.status()).toBe(200);
   const submission=buffered<{sourceId:string;roundNumber:number}>(result.url());
   expect(submission.sourceId).not.toBe(own.id);
   expect(await forms.read(designer,submission.sourceId,undefined,submission.roundNumber)).toMatchObject({
    status:'published',document:{instructions:'TEST R3 尚未保存的最终版本 B'}});
   expect((await forms.read(designer,own.id)).version).toBe(original.version);
   const request=result.request();
   const repeat=await post(`/digital-production/sources/${own.id}/development/round-publish`,request.postDataJSON());
   expect(repeat.statusCode,repeat.body).toBe(200);
   expect(repeat.json()).toMatchObject({sourceId:submission.sourceId,roundNumber:submission.roundNumber});
   const actual=await execution.technicalEvidenceService().read(designer,own.id,1,'整款');
   expect(actual.comments.find(row=>row.commentId===a.json().commentId)).toMatchObject({commentId:a.json().commentId});
   const adoptions=async()=>(await f.db.query(`SELECT source_id,round_number,adoption_number,previous_source_id,previous_round_number
    FROM digital_development_revision_comment_adoptions WHERE comment_id=$1 ORDER BY adoption_number`,[a.json().commentId])).rows;
   expect(await adoptions()).toEqual([{source_id:submission.sourceId,round_number:submission.roundNumber,
    adoption_number:1,previous_source_id:null,previous_round_number:null}]);
   const adopted=await forms.read(designer,submission.sourceId,undefined,submission.roundNumber);
   await stageLegacy(submission.sourceId,{...historicalRevision,basedOnRound:submission.roundNumber,document:adopted.document!,
    repeatOriginalComment:{sourceId:submission.sourceId,roundNumber:submission.roundNumber}});
   await editor.goto(base+`/ui/digital-production?workspace=designer&section=workspace&area=customer&development=${submission.sourceId}&round=${submission.roundNumber}`);
   const customer=editor.getByRole('region',{name:'客户意见',exact:true});
   await customer.getByRole('link',{name:'查看最新复版结果',exact:true}).waitFor();
   expect(await customer.getByRole('button',{name:'再次发起',exact:true}).count()).toBe(0);
   await editor.getByRole('button',{name:'编辑版单',exact:true}).click();
   const attachment=editor.getByRole('link',{name:'原意见附件 1',exact:true});
   const originalAttachment=`/api/digital-production/sources/${own.id}/development/attachments/${image}`;
   const childAttachment=originalAttachment.replace(own.id,submission.sourceId);
   const linkedAttachment=await attachment.getAttribute('href');
   expect(linkedAttachment).toBe(originalAttachment);
   const imageResponse=await author.request.get(new URL(linkedAttachment!,base).href);
   expect(imageResponse.status()).toBe(200);
   expect(imageResponse.headers()['content-type']).toContain('image/');
   expect((await author.request.get(base+childAttachment,{maxRedirects:0})).status()).toBe(403);
   await editor.getByLabel('制作说明（选填）',{exact:true}).fill('TEST R3 原评语第二次真实调整 C');
   const saving=editor.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith('/development/round-draft'));
   await editor.getByRole('button',{name:'保存草稿',exact:true}).click();
   const saved=await saving;
   expect(saved.status()).toBe(200);
   const savedDraft=buffered<{draftVersion:number}>(saved.url());
   await editor.reload();
   await editor.getByRole('button',{name:'编辑版单',exact:true}).click();
   expect(await editor.getByLabel('制作说明（选填）',{exact:true}).inputValue()).toBe('TEST R3 原评语第二次真实调整 C');
   expect(await attachment.getAttribute('href')).toBe(originalAttachment);
   const again=editor.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/development/round-publish'),{timeout:7000});
   await editor.getByRole('button',{name:/正式发布本轮修改|发布复版|建立独立复版单/}).click();
   const againResult=await again;
   expect(againResult.status()).toBe(200);
   expect(againResult.request().postDataJSON()).toMatchObject({publishCurrent:true,expectedDraftVersion:savedDraft.draftVersion,
    revision:{repeatOriginalComment:{sourceId:submission.sourceId,roundNumber:submission.roundNumber}}});
   const second=buffered<{sourceId:string;roundNumber:number}>(againResult.url());
   expect(second.sourceId).not.toBe(submission.sourceId);
   expect(second.sourceId).not.toBe(own.id);
   const secondSheet=await forms.read(designer,second.sourceId,undefined,second.roundNumber);
   expect(secondSheet).toMatchObject({
    status:'published',document:{instructions:'TEST R3 原评语第二次真实调整 C'}});
   const versionPath=`/api/digital-production/sources/${second.sourceId}/development/versions/${secondSheet.version}`;
   const roundQuery=`?round=${second.roundNumber}`;
   const printContext=await browser.newContext();
   try{
    await printContext.addCookies([{name:'dx_rework_session',value:await loginRole('pattern-room-supervisor'),url:base}]);
    const printed=await printContext.newPage();
    await printed.addInitScript(()=>{
     const watch=new MutationObserver(entries=>{for(const entry of entries)for(const node of entry.addedNodes){
      if(!(node instanceof HTMLIFrameElement)||node.title!=='版单 A4 打印预览'||!node.contentWindow)continue;
      node.contentWindow.print=()=>{
       const paper=node.contentDocument!;
       document.body.dataset.testRepeatedFeedback=JSON.stringify({text:paper.body.textContent,
        pages:[...paper.querySelectorAll<HTMLElement>('[data-print-document]')].map(item=>item.dataset.printDocument),
        images:[...paper.images].map(item=>({url:item.src,decoded:item.naturalWidth>0}))});
       node.contentWindow?.dispatchEvent(new Event('afterprint'));
      };
     }});
     watch.observe(document,{childList:true,subtree:true});
    });
    const exact=await printed.request.get(base+versionPath+roundQuery);
    expect(exact.status(),await exact.text()).toBe(200);
    expect(await exact.json()).not.toHaveProperty('printFeedback');
    const printRequests:string[]=[];printed.on('request',request=>printRequests.push(request.url()));
    await printed.goto(base+`/ui/digital-production?development=${second.sourceId}&round=${second.roundNumber}&developmentDocumentVersion=${secondSheet.version}`);
    await printed.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
    await expect.poll(()=>printed.locator('body').getAttribute('data-test-repeated-feedback')).toBeTruthy();
    const feedback=JSON.parse((await printed.locator('body').getAttribute('data-test-repeated-feedback'))!);
    expect(feedback.pages).toEqual(['版单']);
    expect(feedback.text).not.toMatch(/TEST R3 真实回版依据|客户评语单/);
    expect(feedback.images.some((file:{url:string})=>file.url.includes(image))).toBe(false);
    expect(printRequests.some(url=>url.includes(image))).toBe(false);
    const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const result=await printed.request.get(base+versionPath+'/pdf'+roundQuery);
    expect(result.status()).toBe(200);
    const versionBytes=await result.body();
    if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await writeFile(join(evidence,'development-full-revision-two.pdf'),versionBytes);
    const parsed=getDocument({data:new Uint8Array(versionBytes)});
    try{
     const pdf=await parsed.promise,first=await pdf.getPage(1);
     const firstText=(await first.getTextContent()).items.map(item=>'str' in item?item.str:'').join('').replace(/\s/g,'');
     expect(firstText).toContain('复版2·本单第1轮');
     expect(firstText).toContain('原开发轮次第1轮');
     expect(firstText).not.toContain('TESTR3真实回版依据');
    }finally{await parsed.destroy();}
   }finally{await printContext.close();}
   const replay=await post(`/digital-production/sources/${submission.sourceId}/development/round-publish`,againResult.request().postDataJSON());
   expect(replay.statusCode,replay.body).toBe(200);
   expect(replay.json()).toMatchObject({sourceId:second.sourceId,roundNumber:second.roundNumber});
   expect(await adoptions()).toEqual([{source_id:submission.sourceId,round_number:submission.roundNumber,
    adoption_number:1,previous_source_id:null,previous_round_number:null},{source_id:second.sourceId,round_number:second.roundNumber,
    adoption_number:2,previous_source_id:submission.sourceId,previous_round_number:submission.roundNumber}]);
   expect((await forms.read(designer,own.id)).version).toBe(original.version);
   expect((await forms.read(designer,submission.sourceId)).document?.instructions).toBe('TEST R3 尚未保存的最终版本 B');
  }catch(error){
   await writeFile(join(evidence,'r3-current-revision-failure.txt'),[...outcome,await editor.locator('body').innerText()].join('\n'));
   throw error;
  }finally{await author.close();}
 },30_000);

 it.each([false,true])('PR2 publishes the exact original board from feedback with frozen library disabled=%s',async(disabled)=>{
  const designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true),image=await f.image(designer);
  const {SpecialCraftLibraryService}=await import('../../apps/api/src/production-platform/special-craft-library.js');
  const library=new SpecialCraftLibraryService(f.db),specials=[];
  for(const baseName of ['TEST PR2 激光','TEST PR2 烫钻']){
   const name=baseName+(disabled?' frozen':'');
   specials.push(await library.save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,
    development:{minutes:30,calendar:'continuous',reminder:{enabled:false,percent:70}},
    bulk:{minutes:30,calendar:'continuous',reminder:{enabled:false,percent:70}}}},randomUUID()));
  }
  const own=await prepareDevelopment(false,undefined,false,false,'TEST-PR2-BOARD-',document=>{
   document.workbenchSheet={version:1,styleName:'TEST PR2 款式',brand:'TEST PR2',referenceNote:'',gender:'男装',
    boardType:'头版',processingSelected:true,sewingRows:[{rowId:randomUUID(),color:'黑',size:'M',quantity:1}]};
   document.craft='特殊工艺';
   document.craftSteps=[{craftKind:'printing',sequence:1},{craftKind:'embroidery',sequence:2},
    ...specials.map((specialCraft,index)=>({craftKind:'special' as const,sequence:index+3,specialCraft}))];
   document.templateConfirmed=true;
   document.materials[0]!.available=false;
  });
  // Seed the old stored publication in this isolated schema without disabling
  // immutability or claiming the old shape passes today's first-publication rules.
  const source={kind:'source' as const,id:own.id};
  const seed=await f.db.connect();
  try{
   await seed.query('BEGIN');
   const task=await new DigitalProductionTaskService(f.db).createWithClient(seed,f.root,{resource:source,kind:'development_materials',
    routeId:randomUUID(),routeVersion:1,occurrence:1,assigneeId:f.people['development-clerk']!.actorId});
   await seed.query("UPDATE digital_development_documents SET status='published',version=version+1,published_at=CURRENT_TIMESTAMP,task_id=$2 WHERE source_id=$1 AND status='draft'",[own.id,task.taskId]);
   await seed.query('COMMIT');
  }catch(error){await seed.query('ROLLBACK');throw error;}finally{seed.release();}
  const original=await forms.read(designer,own.id);
  expect(original.document).toMatchObject({sizes:[],sizeQuantities:[],quantity:1});
  expect(original.document?.craftOrderConfirmed).not.toBe(true);
  if(disabled){
   const frozen=specials[0]!;
   await library.save(f.root,{id:frozen.id,expectedVersion:frozen.version,definition:{...frozen.definition,enabled:false}},randomUUID());
   await expect(prepareDevelopment(false,undefined,false,false,'TEST-PR2-NEW-INVALID-',document=>{
    document.craft='特殊工艺';document.craftSteps=[{craftKind:'special',sequence:1,specialCraft:frozen}];
   })).rejects.toMatchObject({statusCode:409});
  }
  await execution.recordUploadPurpose(designer,own.id,image,'客户评语依据');
  const created=await execution.technicalEvidenceService().recordComment(designer,own.id,{
   roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:false,decision:'changes_required',
   text:'TEST PR2 客户要求只复板房',evidenceRefs:[image],evidenceNote:'TEST PR2 客户意见',occurredAt:null},randomUUID());
  const author=await browser.newContext({viewport:{width:1366,height:800}});
  const token=await loginRole('sample-designer');
  await author.addCookies([{name:'dx_rework_session',value:token,url:base}]);
  const editor=await author.newPage();
  try{
   const draft=await app.inject({method:'PUT',url:`/digital-production/sources/${own.id}/development/round-draft`,
    headers:{cookie:`dx_rework_session=${token}`,'idempotency-key':randomUUID()},payload:{expectedDraftVersion:0,revision:{
     basedOnRound:1,origin:'客户新增要求',customerComment:'TEST PR2 客户要求只复板房',internalProblem:'',explanation:'',categories:['其他'],
     affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板',document:original.document!,
     customerCommentRef:{sourceId:own.id,roundNumber:1,scopeRef:'整款',commentId:created.commentId,version:created.version}}}});
   expect(draft.statusCode,draft.body).toBe(200);
   let receipt='';
   await editor.route(url=>url.origin===base&&url.pathname.endsWith('/development/round-publish'),async route=>{
    const real=await route.fetch();receipt=await real.text();await route.fulfill({response:real});
   });
   await editor.goto(base+`/ui/digital-production?workspace=designer&section=workspace&area=customer&development=${own.id}`);
   await editor.getByText('TEST PR2 客户要求只复板房',{exact:false}).first().waitFor();
   await editor.getByRole('button',{name:'编辑版单',exact:true}).click();
   const response=editor.waitForResponse(value=>value.url().endsWith('/development/round-publish')&&value.request().method()==='POST',{timeout:10000});
   await editor.getByRole('button',{name:'建立独立复版单',exact:true}).click();
   const actual=await response,body=receipt;
   expect(actual.status(),body).toBe(200);
   const result=JSON.parse(body);
   expect(result).toMatchObject({roundNumber:1,status:'published'});
   expect(result.sourceId).not.toBe(own.id);
   expect(actual.request().postDataJSON()).toMatchObject({publishCurrent:true,expectedDraftVersion:1,expectedBasisVersion:original.version});
   expect((await forms.read(designer,result.sourceId)).document).toMatchObject({sizes:['M'],sizeQuantities:[1],quantity:1,craftSteps:original.document!.craftSteps});
   expect((await forms.read(designer,own.id)).document).toEqual(original.document);
   expect((await f.db.query("SELECT comment_id FROM digital_development_revision_comment_adoptions WHERE source_id=$1",[result.sourceId])).rows)
    .toEqual([{comment_id:created.commentId}]);
   expect((await f.db.query("SELECT task_kind FROM digital_production_task_access WHERE source_id=$1 AND task_kind LIKE 'development_craft%'",[result.sourceId])).rows).toEqual([]);
   expect((await f.db.query("SELECT count(*)::int AS count FROM digital_development_round_drafts WHERE source_id=$1",[own.id])).rows)
    .toEqual([{count:0}]);
   if(process.env.M01_SETTINGS_NATIVE_EVIDENCE){
    await editor.waitForURL(url=>url.searchParams.get('development')===result.sourceId);
    await editor.getByText('打板信息',{exact:true}).first().waitFor();
    await editor.screenshot({path:join(evidence,`pr2-board-published-${disabled?'frozen':'legacy'}.png`)});
   }
  }catch(error){await writeFile(join(evidence,'pr2-board-failure.txt'),await editor.locator('body').innerText());throw error;}
  finally{await author.close();}
 },90_000);

 it.each(['上衣','裤子','简版'] as const)('prints a complete single landscape A4 board from the original button: %s',async garment=>{
  const {DEVELOPMENT_MEASUREMENTS}=await import('@dx-rework/contracts/digital-development');
  const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const own=await prepareDevelopment(true,undefined,false,false,'TEST-T17-',document=>{
   document.instructions='T17 紧凑版单制作说明';
   document.materials[0]!.fabricType='梭织';document.materials[0]!.name='T17 原主布';
   if(garment==='简版')return;
   document.template=garment;
   document.sizes=garment==='裤子'?['M','L']:[];
   document.sizeQuantities=garment==='裤子'?[1,0]:[];
   document.measurements=DEVELOPMENT_MEASUREMENTS[garment].map(name=>({name,values:document.sizes.map(()=> '')}));
   document.workbenchSheet={version:1,styleName:'T17 开发版单',brand:'试验',gender:'男装',boardType:'头版',processingSelected:true,
    referenceNote:'',sewingRows:[{rowId:randomUUID(),color:'蓝',size:'M',quantity:1}]};
  },'T17-'+randomUUID().slice(0,8));
  const snapshots=new DigitalDevelopmentService(f.db,true);
  const sheet=await snapshots.read(f.people['sample-designer']!,own.id);
  const graph=await browser.newContext({viewport:{width:1165,height:840}});
  await graph.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await graph.newPage();
  try{
   await page.addInitScript(()=>{
    const observer=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){
     if(!(node instanceof HTMLIFrameElement)||node.title!=='版单 A4 打印预览'||!node.contentWindow)continue;
     node.contentWindow.print=()=>{
      const paper=node.contentDocument!;
      const image=paper.querySelector<HTMLImageElement>('[data-print-picture] img')!;
      const body=paper.body.cloneNode(true) as HTMLBodyElement;
      const canvas=paper.createElement('canvas');
      canvas.width=image.naturalWidth;
      canvas.height=image.naturalHeight;
      canvas.getContext('2d')!.drawImage(image,0,0);
      body.querySelector('img')!.src=canvas.toDataURL();
      document.body.dataset.originalA4=JSON.stringify({source:image.closest<HTMLElement>('[data-print-picture]')?.dataset.printPicture,body:body.outerHTML,head:paper.head.innerHTML,
       fits:[...paper.querySelectorAll('.development-print-page__content')].every(flow=>flow.scrollHeight<=flow.clientHeight+1)});
      node.contentWindow?.dispatchEvent(new Event('afterprint'));
     };
    }});
    observer.observe(document,{childList:true,subtree:true});
   });
   const requested:string[]=[];
   page.on('request',request=>requested.push(request.url()));
   await page.goto(base+`/ui/digital-production?development=${own.id}&round=1&developmentDocumentVersion=${sheet.version}`);
   await page.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   await page.getByRole('dialog',{name:'版单打印标注'}).getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   await page.waitForFunction(()=>document.body.dataset.originalA4||document.body.textContent?.includes('放不下一张横向 A4'),{},{timeout:15000});
   const handoff=await page.locator('body').getAttribute('data-original-a4');
   expect(handoff,await page.getByRole('alert').allTextContents()).toBeTruthy();
   const paper=JSON.parse(handoff!) as {source:string;head:string;body:string;fits:boolean};
   expect(paper.fits).toBe(true);
   const exactAttachment=sheet.document!.files[0]!.attachmentId;
   expect(paper.source).toBe(exactAttachment);
   expect(requested.some(url=>url.endsWith(`/versions/${sheet.version}/attachments/${exactAttachment}?round=1`))).toBe(true);
   // Headless Chromium uses its PDF engine on the exact prepared document.
   // Retain the original iframe's document mode and use its already-decoded pixels.
   const printPage=await graph.newPage();
   try{
    await printPage.setContent(`<html lang="zh-CN"><head>${paper.head}</head>${paper.body}</html>`);
    await printPage.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(image=>image.decode()));});
    const bytes=await printPage.pdf({preferCSSPageSize:true,printBackground:true});
    if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await writeFile(join(evidence,`t17-${garment}.pdf`),bytes);
    const loadingPdf=getDocument({data:new Uint8Array(bytes)});
    try{
     const pdf=await loadingPdf.promise;
     expect(pdf.numPages).toBe(1);
     const leaf=await pdf.getPage(1),width=leaf.view[2]-leaf.view[0],height=leaf.view[3]-leaf.view[1];
     expect(Math.abs(width-841.9)).toBeLessThan(2);
     expect(Math.abs(height-595.3)).toBeLessThan(2);
     const content=(await leaf.getTextContent()).items.map(item=>'str' in item?item.str:'').join('').normalize('NFKC');
     for(const field of ['尺寸项目','T17原主布','完整尺码、工艺、用料与原附件'])
      expect(content.replace(/\s/g,''),content).toContain(field);
     expect(content.replace(/\s/g,'')).toMatch(/第1\/1[页⻚]/);
     expect((await leaf.getOperatorList()).fnArray.filter(op=>op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject)).toHaveLength(1);
    }finally{await loadingPdf.destroy();}
   }finally{await printPage.close();}
  }finally{await graph.close();}
 },120_000);

 const longAccessorySpecification='聚酯纤维百分之九十八及氨纶百分之二，浅色衬布内侧采用防滑处理保留完整说明';
 const auxiliaryFixture=(document:DevelopmentDocument,count=5)=>{
  const base=document.materials[0]!;
  for(let index=0;index<count;index++)document.materials.push({...base,materialId:randomUUID(),category:'辅料',label:'辅料',requiredThisRound:false,
   name:index===4?'末行识别唛':index<2?'同名车缝辅料':'原辅料'+index,specification:index===3||count>5?longAccessorySpecification:'原规格'+index,consumption:`${index+1}件`});
 };
 it.each(['auxiliaries','other'] as const)('does not pass a partial landscape PDF to print if the complete board overflows: %s',async kind=>{
  const own=await prepareDevelopment(true,undefined,false,false,'TEST-A4-OVERFLOW-',document=>{
   auxiliaryFixture(document,kind==='auxiliaries'?36:5);
   if(kind==='other')document.instructions='制作要求保留原行\n'.repeat(85).trimEnd();
  });
  const forms=new DigitalDevelopmentService(f.db,true);
  const sheet=await forms.read(f.people['sample-designer']!,own.id);
  const context=await browser.newContext({viewport:{width:1165,height:840}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage();
  try{
   await page.addInitScript(()=>{
    const watcher=new MutationObserver(entries=>{for(const entry of entries)for(const node of entry.addedNodes){
     if(!(node instanceof HTMLIFrameElement)||node.title!=='版单 A4 打印预览'||!node.contentWindow)continue;
     node.contentWindow.print=()=>{document.body.dataset.testOverflowPrint='yes';};
    }});watcher.observe(document,{subtree:true,childList:true});
   });
   await page.goto(base+`/ui/digital-production?development=${own.id}&round=1&developmentDocumentVersion=${sheet.version}`);
   await page.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   const dialog=page.getByRole('dialog',{name:'版单打印标注'});
   const cause=kind==='auxiliaries'?'辅料明细放不下一张横向 A4':'版单内容放不下一张横向 A4';
   await expect.poll(()=>dialog.getByRole('alert').filter({hasText:cause}).count()).toBe(1);
   expect(await dialog.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).isEnabled()).toBe(false);
   expect(await dialog.locator('iframe').count()).toBe(0);
   expect(await page.locator('body').getAttribute('data-test-overflow-print')).toBeNull();
   expect((await f.db.query('SELECT count(*)::integer AS count FROM digital_development_print_sheets WHERE source_id=$1',[own.id])).rows[0]!.count).toBe(0);
  }finally{await context.close();}
 },120_000);

 it('downloads the exact full PDF from the original toolbar and overflow without modifying data or hiding too many rows',async()=>{
  const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const own=await prepareDevelopment(true,undefined,false,false,'TEST-FULL-DEVELOPMENT-',document=>{
   auxiliaryFixture(document,36);
   document.instructions='完整版原制作说明，仍需按发布资料操作。';
   document.sizes=['XS','S','M','L','XL','XXL','XXXL'];
   document.sizeQuantities=[0,0,1,0,0,0,0];
   document.measurements=[{name:'尺寸原末行',values:['17','18','19','20','21','22','23']}];
  });
  const forms=new DigitalDevelopmentService(f.db,true),designer=f.people['sample-designer']!,sheet=await forms.read(designer,own.id);
  const target=`/api/digital-production/sources/${own.id}/development/versions/${sheet.version}/pdf?round=1`;
  const file=sheet.document!.files[0]!.attachmentId;
  const object=(await f.db.query('SELECT object_key,mime_type,sha256 FROM attachments WHERE attachment_id=$1',[file])).rows[0]!;
  const sourceImage=await f.storage.readBytes(object.object_key,1024*1024);
  const record=async()=>(await f.db.query(`SELECT
     (SELECT to_jsonb(d) FROM digital_development_documents d WHERE d.source_id=$1) AS document,
     (SELECT count(*) FROM digital_development_print_sheets WHERE source_id=$1) AS sheets,
     (SELECT to_jsonb(a) FROM attachments a WHERE attachment_id=$2) AS original,
     (SELECT count(*) FROM digital_production_task_access WHERE source_id=$1) AS task_access,
     (SELECT count(*) FROM operation_events WHERE entity_id=$2::text AND action='attachment.download_grant_issued') AS grants`,[own.id,file])).rows[0]!;
  const context=await browser.newContext({viewport:{width:1165,height:840}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage();
  const normalize=(text:string)=>text.normalize('NFKC').replace(/\s/g,'');
  const inspect=async(bytes:Buffer)=>{
   const loading=getDocument({data:new Uint8Array(bytes)});
   try{
    const pdf=await loading.promise;
    expect(pdf.numPages).toBeGreaterThan(2);
    const pages=[];
    let images=0;
    for(let i=1;i<=pdf.numPages;i++){
     const leaf=await pdf.getPage(i);
     expect(leaf.view[3]-leaf.view[1]).toBeGreaterThan(840);
     expect(leaf.view[2]-leaf.view[0]).toBeLessThan(597);
     const text=normalize((await leaf.getTextContent()).items.map(item=>'str' in item?item.str:'').join(''));
     expect(text).toContain(normalize(sheet.designStyleNo));
     expect(text).toContain('第'+i+'/'+pdf.numPages);
     expect(text).toContain('以系统发布版为准');
     images+=(await leaf.getOperatorList()).fnArray.filter(op=>op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject).length;
     pages.push(text);
    }
    expect(images).toBe(1);
    const content=pages.join('');
    for(const phrase of ['完整版原制作说明','尺寸原末行','XXXL','原辅料35','36件',normalize(longAccessorySpecification)])expect(content).toContain(phrase);
    expect(pages.filter(text=>text.includes('品名/规格')).length).toBeGreaterThan(1);
    expect(content).not.toMatch(/客户评语单|原标注|续#\d+/);
   }finally{await loading.destroy();}
  };
  let changedFixture=false;
  try{
   await page.goto(base+`/ui/digital-production?development=${own.id}&round=1&developmentDocumentVersion=${sheet.version}`);
   const toolbar=page.locator('.development-pdf-actions');
   await toolbar.getByRole('button',{name:'下载完整版 PDF',exact:true}).waitFor();
   expect(await toolbar.getByRole('button').allTextContents()).toEqual(['打印/保存开发版 PDF','下载完整版 PDF']);
   await expect.poll(()=>toolbar.textContent()).toContain('单页横向 A4 · 板房做样');
   expect(await toolbar.textContent()).toContain('全部明细 · 可多页');
   // Opening the original screen can issue legitimate original image grants.
   // Record no-write proof after that screen is ready, before file download.
   await page.waitForFunction(()=>[...document.querySelectorAll<HTMLImageElement>('img')].every(img=>img.complete));
   const before=await record(),download=page.waitForEvent('download');
   const response=page.waitForResponse(res=>new URL(res.url()).pathname+new URL(res.url()).search===target&&res.request().method()==='GET');
   await toolbar.getByRole('button',{name:'下载完整版 PDF',exact:true}).click();
   const result=await response;
   expect(result.headers()['content-type']).toContain('application/pdf');
   expect(result.headers()['cache-control']).toBe('private, no-store');
   const receipt=await download;
   expect(receipt.suggestedFilename()).toBe(`${sheet.designStyleNo}-第1轮-v${sheet.version}-完整版.pdf`);
   const bytes=await readFile((await receipt.path())!);
   if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await writeFile(join(evidence,'development-full-multipage.pdf'),bytes);
   await inspect(bytes);
   expect(await record()).toEqual(before);

   await toolbar.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   const dialog=page.getByRole('dialog',{name:'版单打印标注'});
   await dialog.getByRole('alert').filter({hasText:'辅料明细放不下一张横向 A4'}).waitFor();
   const fallback=dialog.getByRole('button',{name:'下载完整版 PDF',exact:true});
   await fallback.waitFor();
   const viaAlert=page.waitForEvent('download');
   await fallback.click();
   expect((await viaAlert).suggestedFilename()).toBe(receipt.suggestedFilename());
   await dialog.getByRole('button',{name:'关闭',exact:true}).click();

   const unrelated=await loginRole('factory-payables');
   for(const method of ['HEAD','GET'] as const){
    const refused=await app.inject({method,url:target.slice(4),headers:{cookie:`dx_rework_session=${unrelated}`}});
    expect(refused.statusCode).toBe(404);
    expect(refused.headers['content-type']).not.toBe('application/pdf');
   }
   const noVersion=await context.request.get(base+target.replace(`/${sheet.version}/pdf`,'/99999/pdf'));
   expect(noVersion.status()).toBe(404);
   await f.storage.deleteObject(object.object_key);changedFixture=true;
   const bad=page.waitForResponse(res=>new URL(res.url()).pathname+new URL(res.url()).search===target&&res.request().method()==='GET');
   await toolbar.getByRole('button',{name:'下载完整版 PDF',exact:true}).click();
   const failed=await bad;
   expect(failed.status()).toBe(422);
   expect(failed.headers()['content-type']).not.toBe('application/pdf');
   await toolbar.getByRole('alert').filter({hasText:`第 1 轮 v${sheet.version} 的款图`}).waitFor();
   await f.storage.writeImmutable(object.object_key,sourceImage,{mimeType:object.mime_type,sha256:object.sha256});changedFixture=false;
   const recovered=page.waitForEvent('download');
   await toolbar.getByRole('button',{name:'下载完整版 PDF',exact:true}).click();
   expect((await recovered).suggestedFilename()).toBe(receipt.suggestedFilename());
  }finally{
   if(changedFixture)await f.storage.writeImmutable(object.object_key,sourceImage,{mimeType:object.mime_type,sha256:object.sha256});
   await context.close();
  }
 },180_000);

 it('downloads the complete portrait positioning image after its long shared craft caption',async()=>{
  const {getDocument,OPS,Util}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const {SpecialCraftLibraryService}=await import('../../apps/api/src/production-platform/special-craft-library.js');
  const designer=f.people['sample-designer']!,library=new SpecialCraftLibraryService(f.db),specials=[];
  const stage={minutes:30,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
  for(let i=1;i<=16;i++){
   const name=`第${i}道定位专用工序`+'原设计同版定位坐标与缝线边缘保留'.repeat(5).slice(0,65);
   specials.push(await library.save(f.root,{id:null,expectedVersion:0,definition:{name,enabled:true,development:stage,bulk:stage}},randomUUID()));
  }
  const attachmentId=randomUUID(),objectKey='test-full-pdf/'+attachmentId,filename='原竖幅定位样.png';
  const width=160,height=480;
  const data=await sharp({create:{width,height,channels:3,background:'#137bac'}}).png().toBuffer();
  const sha256=createHash('sha256').update(data).digest('hex');
  await f.storage.writeImmutable(objectKey,data,{mimeType:'image/png',sha256});
  await f.db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at) VALUES($1,$2,$3,'image/png',$4,$5,$6,'ready',CURRENT_TIMESTAMP)",
   [attachmentId,objectKey,filename,data.length,sha256,designer.actorId]);
  configureTimelineAdoption(f.db,'fixed_v2');
  const own=await prepareDevelopment(true,undefined,false,false,'TEST-FULL-CAPTION-',document=>{
   document.craft='特殊工艺';
   document.craftOrderConfirmed=true;
   document.craftSteps=specials.map((specialCraft,index)=>({craftKind:'special',sequence:index+1,specialCraft}));
   document.craftRequirements=specials.map(special=>({stepKey:`special:${special.id}:${special.version}`,part:'同幅定位样',specification:'',instructions:'',attachmentIds:[attachmentId]}));
   document.files.push({attachmentId,kind:'工艺开发板'});
  }).finally(()=>configureTimelineAdoption(f.db,'legacy'));
  const forms=new DigitalDevelopmentService(f.db,true),sheet=await forms.read(designer,own.id);
  const exact=await forms.publishedVersion(designer,own.id,1,sheet.version);
  const context=await browser.newContext({viewport:{width:1165,height:840}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage();
  try{
   await page.goto(base+`/ui/digital-production?development=${own.id}&round=1&developmentDocumentVersion=${sheet.version}`);
   const download=page.waitForEvent('download');
   await page.locator('.development-pdf-actions').getByRole('button',{name:'下载完整版 PDF',exact:true}).click();
   const receipt=await download;
   expect(receipt.suggestedFilename()).toBe(developmentFullPdfName(exact));
   const bytes=await readFile((await receipt.path())!);
   if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await writeFile(join(evidence,'development-full-portrait-caption.pdf'),bytes);
   const loading=getDocument({data:new Uint8Array(bytes)});
   try{
    const pdf=await loading.promise;
    let portraits=0,caption='';
    for(let i=1;i<=pdf.numPages;i++){
     const leaf=await pdf.getPage(i);
     const [, ,pageWidth,pageHeight]=leaf.view as [number,number,number,number];
     if(!caption.includes(filename))caption+=(await leaf.getTextContent()).items.map(item=>
      'str' in item&&item.transform[5]>49&&item.transform[5]<pageHeight-50?item.str:'').join('');
     const operators=await leaf.getOperatorList();
     const stack:number[][]=[];
     let matrix=[1,0,0,1,0,0];
     for(const [index,op] of operators.fnArray.entries()){
      const args=operators.argsArray[index]!;
      if(op===OPS.save)stack.push(matrix);
      if(op===OPS.restore)matrix=stack.pop()!;
      if(op===OPS.transform)matrix=Util.transform(matrix,args);
      if(op===OPS.paintImageXObject&&args[1]===width&&args[2]===height){
       portraits++;
       const [a,b,c,d,x,y]=matrix as [number,number,number,number,number,number];
       const xs=[x,x+a,x+c,x+a+c],ys=[y,y+b,y+d,y+b+d];
       expect(Math.min(...xs)).toBeGreaterThanOrEqual(31);
       expect(Math.max(...xs)).toBeLessThanOrEqual(pageWidth-31);
       expect(Math.min(...ys),'portrait bottom must stay above the footer').toBeGreaterThanOrEqual(49);
       expect(Math.max(...ys)).toBeLessThanOrEqual(pageHeight-31);
       expect(Math.max(...ys)-Math.min(...ys)).toBeGreaterThan(500);
       expect((Math.max(...xs)-Math.min(...xs))/(Math.max(...ys)-Math.min(...ys))).toBeCloseTo(width/height,4);
      }
     }
    }
    expect(portraits).toBe(1);
    const imageCaption=caption.split('二次工艺定位图')[1]!.split(filename)[0]!.replace(/\s/g,'');
    for(const special of specials)expect(imageCaption).toContain(special.definition.name);
   }finally{await loading.destroy();}
  }finally{await context.close();}
 },180_000);

 it('prints one to four original images in one A4 board and only creates a separately editable saved print sheet on Save',async()=>{
  const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const designer=f.people['sample-designer']!,files=[];
  for(const [width,height,background] of [[350,100,'red'],[100,240,'green'],[360,180,'blue'],[200,240,'yellow']] as const){
   const data=await sharp({create:{width,height,channels:3,background}}).png().toBuffer();
   const attachmentId=randomUUID(),objectKey='test-print-sheet/'+attachmentId,sha256=createHash('sha256').update(data).digest('hex');
   await f.storage.writeImmutable(objectKey,data,{mimeType:'image/png',sha256});
   await f.db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at) VALUES($1,$2,$3,'image/png',$4,$5,$6,'ready',CURRENT_TIMESTAMP)",
    [attachmentId,objectKey,`TEST-${background}.png`,data.length,sha256,designer.actorId]);
   files.push({attachmentId,kind:files.length===0?'款图' as const:'局部图' as const});
  }
  const own=await prepareDevelopment(true,undefined,false,false,'T-BOARD-',document=>{
   document.files=files;document.instructions='TEST 保存稿的原制作说明';document.materials[0]!.fabricType='梭织';document.materials[0]!.name='TEST 原主布';
   document.materials[0]!.unitPrice='91.234567';document.materials[0]!.pricingUnit='米';
   document.template='裤子';document.sizes=['M','L'];document.sizeQuantities=[1,0];
   document.measurements=[{name:'脚口',values:['23','']}];
   auxiliaryFixture(document);
  });
  const forms=new DigitalDevelopmentService(f.db,true),sheet=await forms.read(designer,own.id);
  const count=async()=>Number((await f.db.query('SELECT count(*) FROM digital_development_print_sheets WHERE source_id=$1',[own.id])).rows[0]!.count);
  const grants=async()=>Number((await f.db.query(
   "SELECT count(*) FROM operation_events WHERE actor_id=$1 AND action='attachment.download_grant_issued' AND entity_id=ANY($2::text[])",
   [designer.actorId,files.map(file=>file.attachmentId)])).rows[0]!.count);
  const context=await browser.newContext({viewport:{width:1400,height:1050}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage();
  try{
   await page.addInitScript(()=>{
    const watch=new MutationObserver(entries=>{for(const entry of entries)for(const iframe of entry.addedNodes){
     if(!(iframe instanceof HTMLIFrameElement)||iframe.title!=='版单 A4 打印预览'||!iframe.contentWindow)continue;
     iframe.contentWindow.print=()=>{
      const doc=iframe.contentDocument!,clone=doc.body.cloneNode(true) as HTMLBodyElement;
      [...doc.images].forEach((image,index)=>{
       const canvas=doc.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
       canvas.getContext('2d')!.drawImage(image,0,0);clone.querySelectorAll('img')[index]!.src=canvas.toDataURL();
      });
      document.body.dataset.t17SavedPrint=JSON.stringify({head:doc.head.innerHTML,body:clone.outerHTML,
       ids:[...doc.querySelectorAll<HTMLElement>('[data-print-picture]')].map(tile=>tile.dataset.printPicture),
       document:doc.querySelector('.development-print-page')?.getAttribute('data-print-document')});
     };
    }});watch.observe(document,{subtree:true,childList:true});
   });
   await page.goto(base+`/ui/digital-production?workspace=designer&section=workspace&development=${own.id}&round=1`);
   await page.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   const modal=page.getByRole('dialog',{name:'版单打印标注'}),print=modal.getByRole('button',{name:'打印/保存开发版 PDF',exact:true});
   await modal.waitFor();
   const frame=modal.frameLocator('iframe[title="版单 A4 打印预览"]').last();
   const tile=frame.locator('[data-print-picture]').first();
   await tile.waitFor();
   await modal.getByRole('button',{name:'文字',exact:true}).click();
   const image=frame.locator('.development-print-original-image').first();
   await image.scrollIntoViewIfNeeded();
   const textOrigin=await image.boundingBox();
   await page.mouse.click(textOrigin!.x+textOrigin!.width*.15,textOrigin!.y+textOrigin!.height*.17);
   const text=modal.locator('.development-print-inline-editor').getByRole('textbox',{name:'图上制作提示'});
   await text.waitFor({timeout:5000});
   const originalFrame=await modal.locator('iframe').last().elementHandle(),ime=await context.newCDPSession(page);
   await ime.send('Input.imeSetComposition',{text:'yu',selectionStart:2,selectionEnd:2});
   await ime.send('Input.imeSetComposition',{text:'yuan',selectionStart:4,selectionEnd:4});
   expect(await text.inputValue()).toBe('yuan');
   expect(await text.evaluate(node=>node===document.activeElement)).toBe(true);
   expect(await originalFrame!.evaluate(node=>node.isConnected)).toBe(true);
   await ime.send('Input.insertText',{text:'旧'});
   await page.keyboard.press('Shift+ArrowLeft');
   await ime.send('Input.imeSetComposition',{text:'yuan',selectionStart:4,selectionEnd:4});
   await ime.send('Input.insertText',{text:'原'});
   await page.keyboard.press('Home');await page.keyboard.type('TEST ');
   await page.keyboard.press('End');await ime.send('Input.insertText',{text:'标注'});
   expect(await text.inputValue()).toBe('TEST 原标注');
   if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await page.screenshot({path:join(evidence,'print-inline-composing-editor.png')});
   await modal.getByRole('button',{name:'完成文字',exact:true}).click();
   await ime.detach();
   if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await page.screenshot({path:join(evidence,'print-inline-designer.png')});
   await modal.getByRole('button',{name:'箭头',exact:true}).click();
   await image.scrollIntoViewIfNeeded();
   await expect.poll(()=>tile.evaluate(node=>getComputedStyle(node).cursor)).toBe('crosshair');
   const box=await image.boundingBox();
   expect(box).not.toBeNull();
   await page.mouse.move(box!.x+box!.width*.25,box!.y+box!.height*.35);
   await page.mouse.down();
   await page.mouse.move(box!.x+box!.width*.68,box!.y+box!.height*.72,{steps:4});
   await page.mouse.up();
   const arrowLine=frame.locator('line[marker-end]').first();
   await arrowLine.waitFor({timeout:5000});
   const oldTip=await arrowLine.getAttribute('x2');
   await modal.getByRole('button',{name:'移箭尖',exact:true}).click();
   const target=await image.boundingBox();
   await page.mouse.click(target!.x+target!.width*.42,target!.y+target!.height*.55);
   await expect.poll(()=>arrowLine.getAttribute('x2')).not.toBe(oldTip);
   const markElement=frame.locator('[data-print-mark]').first(),anchor=await markElement.evaluate(node=>{
    const mark=node as HTMLElement;return [mark.style.left,mark.style.top];
   });
   await modal.getByRole('button',{name:'整页',exact:true}).click();
   expect(await markElement.evaluate(node=>{const mark=node as HTMLElement;return [mark.style.left,mark.style.top];})).toEqual(anchor);
   await modal.getByRole('button',{name:'实际大小',exact:true}).click();
   await modal.getByLabel('本图标注').selectOption({label:'TEST 原标注'});
   await modal.getByLabel('字号').selectOption('14');
   await expect.poll(()=>markElement.evaluate(node=>(node as HTMLElement).style.fontSize)).toBe('14pt');
   await modal.getByLabel('字号').selectOption('11');
   await expect.poll(()=>markElement.evaluate(node=>(node as HTMLElement).style.fontSize)).toBe('11pt');
   for(let index=0;index<4;index++){
    if(index){
     await modal.getByRole('button',{name:'选图'}).click();
     const option=modal.getByRole('checkbox',{name:new RegExp(['red','green','blue','yellow'][index]!)});
     await option.click();
     await expect.poll(()=>option.isChecked()).toBe(true);
     await modal.getByRole('button',{name:'完成选图'}).click();
    }
    await expect.poll(()=>frame.locator('[data-print-picture]').count()).toBe(index+1);
    const tileAreas=await frame.locator('[data-print-picture]').evaluateAll(tiles=>tiles.map(tile=>{const b=tile.getBoundingClientRect();return b.width*b.height;}));
    expect(Math.max(...tileAreas)/Math.min(...tileAreas)).toBeLessThan(1.01);
    expect(await frame.locator('[data-print-mark]').evaluate(mark=>getComputedStyle(mark).color)).toBe('rgb(166, 25, 40)');
    const accessReceipts=await grants();
    expect(accessReceipts).toBeGreaterThan(0);
    await page.evaluate(()=>delete document.body.dataset.t17SavedPrint);
    await print.click();
    await page.waitForFunction(()=>Boolean(document.body.dataset.t17SavedPrint));
    expect(await grants()).toBe(accessReceipts);
    expect(await count()).toBe(0);
    const raw=JSON.parse((await page.locator('body').getAttribute('data-t17-saved-print'))!);
    expect(raw.ids).toEqual(files.slice(0,index+1).map(file=>file.attachmentId));
    expect(raw.document).toBe('版单');
    const pdfPage=await context.newPage();
    try{
     await pdfPage.setContent(`<html lang="zh-CN"><head>${raw.head}</head>${raw.body}</html>`);
     await pdfPage.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(image=>image.decode()));});
     const bytes=await pdfPage.pdf({preferCSSPageSize:true,printBackground:true});
     if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await writeFile(join(evidence,`print-annotations-${index+1}-images.pdf`),bytes);
     const loader=getDocument({data:new Uint8Array(bytes)});
     try{
      const pdf=await loader.promise;expect(pdf.numPages).toBe(1);
      const leaf=await pdf.getPage(1);
      expect(leaf.view[2]-leaf.view[0]).toBeGreaterThan(840);
      expect(leaf.view[3]-leaf.view[1]).toBeLessThan(597);
      expect((await leaf.getOperatorList()).fnArray.filter(op=>op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject)).toHaveLength(index+1);
      const extracted=(await leaf.getTextContent()).items.map(item=>'str' in item?item.str:'').join('').normalize('NFKC');
      expect(extracted).toContain('原标注');expect(extracted).toContain('原主布');
      const compact=extracted.replace(/\s/g,'');
      expect(compact.match(/同名[车⻋]缝辅料/g)??[]).toHaveLength(2);
      expect(compact).toContain(longAccessorySpecification.normalize('NFKC'));
      expect(compact).toContain('末行识别唛/原规格4/5件');
      expect(compact.indexOf(longAccessorySpecification.normalize('NFKC'))).toBeLessThan(compact.indexOf('末行识别唛'));
     }finally{await loader.destroy();}
    }finally{await pdfPage.close();}
   }
   expect(await count()).toBe(0);
   await modal.getByRole('button',{name:'前移',exact:true}).nth(3).click();
   await expect.poll(()=>frame.locator('[data-print-picture]').evaluateAll(elements=>elements.map(node=>node.getAttribute('data-print-picture'))))
    .toEqual([files[0]!.attachmentId,files[1]!.attachmentId,files[3]!.attachmentId,files[2]!.attachmentId]);
   await modal.getByRole('button',{name:'后移',exact:true}).nth(2).click();
   await expect.poll(()=>frame.locator('[data-print-picture]').evaluateAll(elements=>elements.map(node=>node.getAttribute('data-print-picture'))))
    .toEqual(files.map(file=>file.attachmentId));
   await modal.getByRole('button',{name:'移出本次打印',exact:true}).nth(3).click();
   await modal.getByRole('button',{name:'保存',exact:true}).click();
   await modal.getByRole('heading',{name:/^\d{8}-v1$/}).waitFor();
   expect(await count()).toBe(1);expect((await forms.read(designer,own.id)).version).toBe(sheet.version);
   await modal.getByRole('button',{name:'关闭',exact:true}).click();
   const designerDownload=page.waitForEvent('download');
   await page.getByRole('button',{name:'下载完整版 PDF',exact:true}).click();
   const fullBytes=await readFile((await (await designerDownload).path())!);
   if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await writeFile(join(evidence,'development-full-all-four.pdf'),fullBytes);
   const full=getDocument({data:new Uint8Array(fullBytes)});
   try{
    const pdf=await full.promise;
    let images=0,text='';
    for(let index=1;index<=pdf.numPages;index++){
     const leaf=await pdf.getPage(index);
     text+=(await leaf.getTextContent()).items.map(item=>'str' in item?item.str:'').join('');
     images+=(await leaf.getOperatorList()).fnArray.filter(op=>op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject).length;
    }
    expect(images).toBe(4);expect(text).toContain('91.234567');expect(text).not.toContain('原标注');
   }finally{await full.destroy();}
   expect(await count()).toBe(1);
   await page.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   await modal.waitFor();
   await modal.frameLocator('iframe').last().locator('[data-print-picture]').first().waitFor();
   expect(await modal.frameLocator('iframe').last().locator('[data-print-mark]').count()).toBe(0);
   await modal.getByRole('button',{name:'关闭',exact:true}).click();
   const reopened=await page.request.get(base+`/api/digital-production/sources/${own.id}/development/print-sheets`);
   expect(reopened.status()).toBe(200);
   const [archived]=(await reopened.json()).items;
   const stored=await page.request.get(base+`/api/digital-production/sources/${own.id}/development/print-sheets/${archived.sheetId}`);
   expect(stored.status()).toBe(200);
   expect(await stored.json()).toMatchObject({fileName:archived.fileName,layers:{images:[{attachmentId:files[0]!.attachmentId,marks:[{text:'TEST 原标注',size:11},{kind:'arrow',to:{x:expect.any(Number),y:expect.any(Number)}}]},
    ...files.slice(1,3).map(file=>({attachmentId:file.attachmentId,marks:[]}))]}});
   const sourcePath=`/api/digital-production/sources/${own.id}/development/print-sheets`;
   const foreign=await page.request.get(base+`/api/digital-production/sources/${foreignSourceId}/development/print-sheets/${archived.sheetId}`);
   expect(foreign.status()).toBe(404);
   await page.goto(base+`/ui/digital-production?workspace=designer&section=workspace&area=records&selected=${own.id}&development=${own.id}`);
   const directory=page.getByRole('region',{name:'已保存的开发单'});
   await page.getByRole('button',{name:'已保存的开发单 A4',exact:true}).click();
   const savedSheet=directory.getByRole('button',{name:archived.fileName,exact:true});
   await savedSheet.waitFor();
   expect(await savedSheet.locator('..').innerText()).toContain('本版保存稿');
   await savedSheet.click();
   await modal.frameLocator('iframe').last().locator('[data-print-mark]').waitFor();
   expect(await modal.frameLocator('iframe').last().locator(`[data-print-picture="${files[3]!.attachmentId}"]`).count()).toBe(0);
   await page.evaluate(()=>delete document.body.dataset.t17SavedPrint);
   await print.click();
   await page.waitForFunction(()=>Boolean(document.body.dataset.t17SavedPrint));
   const oldPaper=JSON.parse((await page.locator('body').getAttribute('data-t17-saved-print'))!);
   expect(oldPaper.ids).toEqual(files.slice(0,3).map(file=>file.attachmentId));
   const savedPage=await context.newPage();
   try{
    await savedPage.setContent(`<html lang="zh-CN"><head>${oldPaper.head}</head>${oldPaper.body}</html>`);
    await savedPage.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(image=>image.decode()));});
    const bytes=await savedPage.pdf({preferCSSPageSize:true,printBackground:true});
    if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await writeFile(join(evidence,'print-archived-exact.pdf'),bytes);
    const loader=getDocument({data:new Uint8Array(bytes)});
    try{
     const pdf=await loader.promise;expect(pdf.numPages).toBe(1);
     const leaf=await pdf.getPage(1);
     expect(leaf.view[2]-leaf.view[0]).toBeGreaterThan(840);
     expect((await leaf.getOperatorList()).fnArray.filter(op=>op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject)).toHaveLength(3);
     const content=(await leaf.getTextContent()).items.map(item=>'str' in item?item.str:'').join('').normalize('NFKC').replace(/\s/g,'');
     expect(content).toContain('TEST原标注');
     expect(content).toContain(longAccessorySpecification.normalize('NFKC'));
     expect(content).toContain('末行识别唛/原规格4/5件');
    }finally{await loader.destroy();}
   }finally{await savedPage.close();}
   expect(await count()).toBe(1);
   await modal.getByRole('button',{name:'选图'}).click();
   const originalFourth=modal.getByRole('checkbox',{name:/yellow/});
   await originalFourth.click();await expect.poll(()=>originalFourth.isChecked()).toBe(true);
   await modal.getByRole('button',{name:'完成选图'}).click();
   await modal.getByRole('button',{name:'图 1',exact:true}).click();
   await modal.getByLabel('本图标注').selectOption({label:'TEST 原标注'});
   await modal.getByRole('button',{name:'修改文字',exact:true}).click();
   await modal.getByRole('textbox',{name:'图上制作提示'}).fill('TEST 另存文字');
   await page.evaluate(()=>delete document.body.dataset.t17SavedPrint);
   await print.click();
   await expect.poll(()=>page.locator('body').getAttribute('data-t17-saved-print')).toContain('TEST 另存文字');
   expect(await count()).toBe(1);
   await modal.getByRole('button',{name:'保存',exact:true}).click();
   await modal.getByRole('heading',{name:/^\d{8}-v2$/}).waitFor();
   expect(await count()).toBe(2);
   expect(await frame.locator('[data-print-mark]').first().innerText()).toBe('TEST 另存文字');
   await modal.getByRole('button',{name:'修改文字',exact:true}).click();
   await modal.getByRole('textbox',{name:'图上制作提示'}).fill('TEST 同一编辑页再次另存');
   await modal.getByRole('button',{name:'保存',exact:true}).click();
   await modal.getByRole('heading',{name:/^\d{8}-v3$/}).waitFor();
   expect(await count()).toBe(3);
   expect(await (await page.request.get(base+sourcePath+'/'+archived.sheetId)).json()).toMatchObject({layers:{images:[{marks:[{text:'TEST 原标注'},expect.anything()]},
    ...files.slice(1,3).map(file=>({attachmentId:file.attachmentId,marks:[]}))]}});

   const uniqueWorker=async(alias:string)=>{
    const id=randomUUID();
    await f.db.query('INSERT INTO app_users(id,display_name,enabled) VALUES($1,$2,true)',[id,'TEST '+alias]);
    await f.db.query("INSERT INTO identity_mappings(id,user_id,provider,corp_id,provider_user_id,union_id,active,employed,last_verified_at) VALUES($1,$2,'dingtalk','anchor-test',$3,$4,true,true,now())",
     [randomUUID(),id,'uat-'+alias,'uat-union-'+alias]);
    await f.access.assignRole({...f.root,authorizationCapability:'access:admin'},{userId:id,roleCode:'pattern_room_worker',reason:'TEST explicit native worker'});
    return id;
   };
   const cutter=await uniqueWorker('t17-print-cutter'),sewer=await uniqueWorker('t17-print-sewer');
   const setup=await prepareHandling(own,{cutter,sewer}),maker=f.people['pattern-room-worker']!;
   const plot=Buffer.from('IN;SP1;PU0,0;PD100,100;PU;SP0;'),plotHash=createHash('sha256').update(plot).digest('hex');
   const upload=await f.attachments.createTechnicalPlotUploadIntent(maker,own.id,setup.paperId,
    {filename:'TEST-archive-paper.plt',mimeType:'application/octet-stream',sizeBytes:plot.length,sha256:plotHash});
   await execution.recordUploadPurpose(maker,own.id,upload.attachmentId,'纸样成果',setup.paperId);
   await f.storage.writeImmutable(upload.objectKey,plot,{mimeType:'application/octet-stream',sha256:plotHash});
   await f.attachments.finalize(maker,upload.attachmentId);
   const artifact=await execution.technicalEvidenceService().saveArtifact(maker,own.id,{
    taskId:setup.paperId,expectedDocumentVersion:sheet.version,expectedVersion:0,scopeRef:'整款',action:'publish',
    body:{pltAttachmentIds:[upload.attachmentId],consumptionRows:[{materialId:own.materialId,unit:'米',consumption:'1.25'}],
     baseSizeTable:{unit:'cm',baseSize:'M',sizes:['M'],measurements:[{pointId:randomUUID(),name:'胸围',tolerance:'±1',method:'平量',values:['48']}],
      gradingNote:'TEST 原纸样',templateRef:null},note:'TEST 原纸样',basedOnFinalComment:null},
   },randomUUID());
   await execution.complete(maker,own.id,{taskId:setup.paperId,note:'TEST 纸样',attachmentIds:[],
    artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:'整款'}},randomUUID());
   const cutting=(await execution.read(f.root,own.id)).tasks.find(task=>task.taskKind==='development_cutting')!;
   await execution.complete(f.root,own.id,{taskId:cutting.taskId,note:'TEST 真实裁板后继',attachmentIds:[]},randomUUID());
   const sewing=(await execution.read(f.root,own.id)).tasks.find(task=>task.taskKind==='development_sewing')!;
   for(const [role,taskId] of [['pattern-room-worker',setup.paperId],['t17-print-cutter',cutting.taskId],['t17-print-sewer',sewing.taskId]] as const){
    const workerBrowser=await browser.newContext({viewport:{width:1165,height:860}});
    try{
     await workerBrowser.addCookies([{name:'dx_rework_session',value:await loginRole(role),url:base}]);
     const view=await workerBrowser.newPage();
     await view.addInitScript(()=>{
      const observer=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){
       if(!(node instanceof HTMLIFrameElement)||node.title!=='版单 A4 打印预览'||!node.contentWindow)continue;
       node.contentWindow.print=()=>{document.body.dataset.t17WorkerPrint=node.contentDocument?.body.textContent??'';};
      }});observer.observe(document,{subtree:true,childList:true});
     });
     await view.goto(base+`/ui/digital-production?task=${taskId}&taskView=handle`);
     await view.getByRole('button',{name:'查看完整开发单',exact:true}).click();
     await view.getByRole('region',{name:'已保存的开发单'}).getByRole('button',{name:archived.fileName,exact:true}).click();
     const workerPrint=view.getByRole('dialog',{name:'版单打印标注'});
     expect(await workerPrint.getByRole('button',{name:'保存',exact:true}).count()).toBe(0);
     await workerPrint.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
     await expect.poll(()=>view.locator('body').getAttribute('data-t17-worker-print')).toContain('TEST 原标注');
     expect(await view.locator('body').getAttribute('data-t17-worker-print')).toContain(longAccessorySpecification);
     if(role==='pattern-room-worker'){
      const authorizedVersion=await view.request.get(base+`/api/digital-production/sources/${own.id}/development/versions/${sheet.version}/pdf?round=1`);
      expect(authorizedVersion.status()).toBe(200);
      const workerPdf=getDocument({data:new Uint8Array(await authorizedVersion.body())});
      try{
       const pdf=await workerPdf.promise;let text='';
       for(let i=1;i<=pdf.numPages;i++)text+=(await (await pdf.getPage(i)).getTextContent()).items.map(item=>'str' in item?item.str:'').join('');
       expect(text).toContain('末行识别唛');expect(text).not.toMatch(/91\.234567|目录参考价|原标注/);
      }finally{await workerPdf.destroy();}
     }
    }finally{await workerBrowser.close();}
   }
  }finally{
   await context.close();
   const previous=(await execution.read(f.root,own.id)).fixedCutting;
   if(previous?.assigneeId!==f.people['pattern-room-worker']!.actorId)
    await execution.configureFixedCutting(f.root,own.id,{expectedVersion:previous?.version??0,assigneeId:f.people['pattern-room-worker']!.actorId,reason:'TEST restore original shared fixed cutter'},randomUUID());
  }
 },150_000);

 it('blocks an open original print preview after same-session mother source access is revoked',async()=>{
  const designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true);
  const motherName='TEST-PRINT-MOTHER-'+randomUUID();
  const source=await new DigitalProductionIdentityService(f.db,true).createSource(f.root,{
   developmentType:'头版',designStyleNo:motherName,temporaryStyleNo:null,customerCode:'PD',
  },randomUUID());
  const mother=await forms.save(f.root,source.sourceId,{expectedVersion:0,document:DevelopmentDocumentSchema.parse({
   ...initialDevelopmentDocument(),documentFormatVersion:2,sizeQuantities:[],quantity:1,unit:'cm',sizes:[],measurements:[],
   craft:'无',washing:'免洗',materials:[],instructions:'TEST 原母单',files:[{attachmentId:await f.image(f.root),kind:'款图'}],
  })},randomUUID());
  await forms.publish(f.root,source.sourceId,mother.version,randomUUID());
  const child=await prepareDevelopment(),current=await forms.read(designer,child.id);
  // Create the published independent-order lineage fixture. The permission
  // changes below use the same signed App and original access service.
  await f.db.query(`INSERT INTO digital_development_revision_sources
   (source_id,parent_source_id,root_source_id,revision_number,parent_round,origin,customer_comment,explanation,categories,affected_nodes,output_kind,created_by)
   VALUES($1,$2,$2,1,1,'客户新增要求','TEST 已采用原制造意见','TEST 原复版出处',ARRAY['其他'],ARRAY['纸样','裁板','车板'],'整件样板',$3)`,[child.id,source.sourceId,designer.actorId]);
  const membership=await f.access.assignRole(f.root,{userId:designer.actorId,roleCode:'pmc',reason:'TEST temporary original mother reader'});
  let revoked=false;
  const browserSession=await browser.newContext({viewport:{width:1165,height:850}});
  try{
   await browserSession.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await browserSession.newPage();
   await page.addInitScript(()=>{
    const watcher=new MutationObserver(entries=>{for(const entry of entries)for(const node of entry.addedNodes){
     if(!(node instanceof HTMLIFrameElement)||node.title!=='版单 A4 打印预览'||!node.contentWindow)continue;
     node.contentWindow.print=()=>{document.body.dataset.t1154Printed='yes';};
    }});watcher.observe(document,{subtree:true,childList:true});
   });
   await page.goto(base+`/ui/digital-production?development=${child.id}&round=1&developmentDocumentVersion=${current.version}`);
   const opener=page.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}),modal=page.getByRole('dialog',{name:'版单打印标注'});
   await opener.click();
   const paper=modal.frameLocator('iframe').last().locator('body');
   await expect.poll(()=>paper.textContent()).toContain(motherName);
   const printableText=async()=>{
    const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const result=await page.request.get(base+`/api/digital-production/sources/${child.id}/development/versions/${current.version}/pdf?round=1`);
    expect(result.status()).toBe(200);
    const parsed=getDocument({data:new Uint8Array(await result.body())});
    try{
     const pdf=await parsed.promise;
     let text='';
     for(let i=1;i<=pdf.numPages;i++)text+=(await (await pdf.getPage(i)).getTextContent()).items.map(item=>'str' in item?item.str:'').join('');
     return text.replace(/\s/g,'');
    }finally{await parsed.destroy();}
   };
   expect(await printableText()).toContain('母单号'+motherName);
   await f.access.revokeRole(f.root,membership.assignmentId,'TEST revoke only the mother source reader');
   revoked=true;
   const noMother=await printableText();
   expect(noMother).not.toContain(motherName);
   expect(noMother).toContain('复版1·本单第1轮');
   expect(noMother).toContain('原开发轮次第1轮');
   const refreshed=page.waitForResponse(response=>response.url().includes(`/sources/${child.id}/development/print-sheets/basis?`)&&response.request().method()==='GET');
   const print=modal.getByRole('button',{name:'打印/保存开发版 PDF',exact:true});
   await print.click();
   const permittedChild=await refreshed;expect(permittedChild.status()).toBe(200);
   expect((await permittedChild.json()).snapshot.printRevision?.motherOrderNumber).toBeUndefined();
   await expect.poll(async()=>({printed:await page.locator('body').getAttribute('data-t1154-printed'),
    blocked:await modal.getByRole('alert').filter({hasText:DEVELOPMENT_PRINT_BASIS_CHANGED}).count()}),{timeout:4000})
    .toEqual({printed:null,blocked:1});
   await modal.getByRole('button',{name:'关闭',exact:true}).click();
   await opener.click();
   await paper.locator('[data-print-picture] img').waitFor();
   expect(await paper.textContent()).not.toContain(motherName);
   await modal.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   await expect.poll(()=>page.locator('body').getAttribute('data-t1154-printed')).toBe('yes');
   expect((await f.db.query('SELECT count(*)::integer AS count FROM digital_development_print_sheets WHERE source_id=$1',[child.id])).rows[0]!.count).toBe(0);
  }finally{
   await browserSession.close();
   if(!revoked)await f.access.revokeRole(f.root,membership.assignmentId,'TEST restore original mother reader ACL');
  }
 });

 it('saves and forks authorized print sheets on one original PostgreSQL connection without a lock or pool starvation',async()=>{
  const own=await prepareDevelopment(),designer=f.people['sample-designer']!;
  const known=await new DigitalDevelopmentService(f.db,true).read(designer,own.id);
  const constrained=new pg.Pool({...f.db.options,max:1,connectionTimeoutMillis:1500});
  try{
   expect((await constrained.query('SELECT current_schema() AS name')).rows[0]!.name)
    .toBe((await f.db.query('SELECT current_schema() AS name')).rows[0]!.name);
   const service=new DevelopmentPrintSheetService(constrained,new DigitalDevelopmentService(constrained,true));
   const basis=await service.basis(designer,own.id,1,known.version),image=basis.snapshot.document.files[0]!;
   const layers=(text:string)=>({areaHeight:208,images:[{attachmentId:image.attachmentId,width:1,height:1,
    marks:[{id:randomUUID(),kind:'text' as const,anchor:'image' as const,at:{x:.2,y:.3},text,size:11 as const}]}]});
   const input={round:1,documentVersion:known.version,basisToken:basis.basisToken,layers:layers('TEST 首份并发保存')},key=randomUUID();
   const [first,second]=await Promise.all([
    service.save(designer,own.id,input,key),
    service.save(designer,own.id,{...input,layers:layers('TEST 另一份并发保存')},randomUUID()),
   ]);
   expect(new Set([first.fileName.split('-').at(-1),second.fileName.split('-').at(-1)])).toEqual(new Set(['v1','v2']));
   expect(await service.save(designer,own.id,input,key)).toEqual(first);
   const previous=await service.read(designer,{sourceId:own.id},first.sheetId);
   const copied=await service.save(designer,own.id,{...input,parentSheetId:first.sheetId,basisToken:previous.basisToken,layers:layers('TEST 从已冻结原稿另存')},randomUUID());
   expect(copied.fileName).toMatch(/-v3$/);
   expect((await service.read(designer,{sourceId:own.id},first.sheetId)).layers).toEqual(previous.layers);
  }finally{await constrained.end();}
 });

 it('submits current edits to a retained revision draft and prints the original board without adopted feedback as the signed pattern role',async()=>{
  const own=await prepareDevelopment(),designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true);
  const original=await forms.read(designer,own.id),technical=execution.technicalEvidenceService();
  const imageA=await f.image(designer),imageA2=await f.image(designer),imageB=await f.image(designer);
  for(const image of [imageA,imageA2,imageB])await execution.recordUploadPurpose(designer,own.id,image,'客户评语依据');
  const authorToken=await loginRole('sample-designer');
  const post=(url:string,payload:object,key=randomUUID())=>app.inject({method:'POST',url,payload,
   headers:{cookie:`dx_rework_session=${authorToken}`,'idempotency-key':key}});
  const commentPath=`/digital-production/sources/${own.id}/execution/technical/comments`;
  const comment=(text:string,attachmentId:string,expectedVersion:number)=>({roundNumber:1,scopeRef:'整款',expectedVersion,isFinal:false,
   decision:'changes_required',text,evidenceRefs:[attachmentId],evidenceNote:'TEST 原客户修改意见',occurredAt:null});
  const a=await post(commentPath,{...comment('TEST 确认采用原评语 A',imageA,0),evidenceRefs:[imageA,imageA2]});
  expect(a.statusCode,a.body).toBe(200);
  const ref={sourceId:own.id,roundNumber:1,scopeRef:'整款',commentId:a.json().commentId,version:a.json().version};
  const current={expectedDraftVersion:0,basedOnRound:1,revision:{basedOnRound:1,origin:'客户新增要求',customerComment:'TEST 不采用表单伪造文字',internalProblem:'',
   customerCommentRef:ref,explanation:'TEST 当前未保存修改',categories:['尺寸'],affectedNodes:['纸样'],outputKind:'整件样板',
   document:{...original.document!,instructions:'TEST 本次未保存的制作说明'}}};
  const submitPath=`/digital-production/sources/${own.id}/development/round-publish`;
  const wrong=await post(submitPath,{...current,revision:{...current.revision,customerCommentRef:{...ref,scopeRef:'另一范围'}}});
  expect([400,409]).toContain(wrong.statusCode);
  const legacyDraft=await app.inject({method:'PUT',url:submitPath.replace('round-publish','round-draft'),
   headers:{cookie:`dx_rework_session=${authorToken}`,'idempotency-key':randomUUID()},payload:{expectedDraftVersion:0,
    revision:{...current.revision,document:original.document!}}});
  expect(legacyDraft.statusCode,legacyDraft.body).toBe(200);
  const author=await browser.newContext({viewport:{width:1165,height:840}});
  await author.addCookies([{name:'dx_rework_session',value:authorToken,url:base}]);
  const editor=await author.newPage(),writes:string[]=[];
  editor.on('request',request=>{if(request.method()==='PUT'||request.method()==='POST')writes.push(new URL(request.url()).pathname);});
  let submitted:{sourceId:string;roundNumber:number;status?:string};
  try{
   await editor.goto(base+`/ui/digital-production?workspace=designer&section=workspace&area=development&development=${own.id}`);
   await editor.getByRole('button',{name:'编辑版单',exact:true}).click();
   await editor.getByLabel('制作说明（选填）',{exact:true}).fill(current.revision.document.instructions);
   const requests:Array<{key:string|undefined;body:string|null}>=[];
   let storedStatus:number|undefined;
   let recoveredBody:typeof submitted|undefined;
   await editor.route(base+'/api'+submitPath,async route=>{
    requests.push({key:route.request().headers()['idempotency-key'],body:route.request().postData()});
    const real=await route.fetch();
    if(requests.length===1){storedStatus=real.status();return route.abort('failed');}
    // The successful original handler can immediately navigate to the new
    // order. Capture its genuine response before Chromium discards the body.
    recoveredBody=await real.json();
    return route.fulfill({response:real});
   });
   await editor.getByRole('button',{name:/建立独立复版单|正式发布本轮修改/}).click();
   const recover=editor.getByRole('button',{name:'使用原内容核对复版提交',exact:true});
   await recover.waitFor();
   expect(storedStatus).toBe(200);
   expect(requests).toHaveLength(1);
   const response=editor.waitForResponse(res=>new URL(res.url()).pathname==='/api'+submitPath&&res.request().method()==='POST');
   await recover.click();
   const result=await response;
   expect(result.status()).toBe(200);
   expect(requests).toHaveLength(2);expect(requests[1]).toEqual(requests[0]);
   if(!recoveredBody)throw Error('TEST 原回复版重试未读到真实服务端凭据');
   submitted=recoveredBody;
   expect(writes).not.toContain('/api'+submitPath.replace('round-publish','round-draft'));
   const payload=result.request().postDataJSON(),idem=result.request().headers()['idempotency-key']!;
   expect(payload).toMatchObject({expectedDraftVersion:1,publishCurrent:true,expectedBasisVersion:original.version,
    revision:{customerCommentRef:ref,document:{instructions:current.revision.document.instructions}}});
   expect(submitted.status).toBe('published');
   expect(idem).toBeTruthy();
   expect((await post(submitPath,payload,idem)).json()).toEqual(submitted);
   expect((await post(submitPath,payload)).json()).toEqual(submitted);
  }finally{await author.close();}
  const {sourceId:revisionId,roundNumber}=submitted;
  const other=await loginRole('root');
  const rootDuplicate=await app.inject({method:'POST',url:submitPath,payload:current,
   headers:{cookie:`dx_rework_session=${other}`,'idempotency-key':randomUUID()}});
  expect(rootDuplicate.statusCode).toBe(409);
  expect((await f.db.query('SELECT source_id FROM digital_development_revision_comment_adoptions WHERE comment_id=$1',[ref.commentId])).rows).toEqual([{source_id:revisionId}]);
  const old=await browser.newContext({viewport:{width:1165,height:840}});
  try{
   await old.addCookies([{name:'dx_rework_session',value:authorToken,url:base}]);
   const editor=await old.newPage();
   const historicalWrites:string[]=[];
   editor.on('request',request=>{if(['POST','PUT','PATCH'].includes(request.method())&&new URL(request.url()).pathname.endsWith('/development/round-draft'))historicalWrites.push(request.url());});
   await editor.goto(base+`/ui/digital-production?workspace=designer&section=workspace&area=customer&development=${own.id}`);
   const customer=editor.getByRole('region',{name:'客户意见',exact:true});
   const existing=customer.getByRole('link',{name:'查看复版结果',exact:true});
   await existing.waitFor({timeout:5000});
   expect(await existing.getAttribute('href')).toContain(`development=${revisionId}&round=${roundNumber}`);
   expect(await customer.getByRole('button',{name:/发起复版|再次发起/}).count()).toBe(0);
   await existing.click();
   await editor.waitForURL(url=>url.searchParams.get('development')===revisionId);
   expect(historicalWrites).toEqual([]);
  }finally{await old.close();}
  const b=await post(commentPath,comment('TEST 后录不能混入的评语 B',imageB,ref.version));
  expect(b.statusCode,b.body).toBe(200);
  expect((await technical.read(designer,own.id,1,'整款')).comments.map(row=>row.commentId)).toEqual(expect.arrayContaining([ref.commentId,b.json().commentId]));
  const saved=await forms.read(designer,revisionId,undefined,roundNumber);
  expect(saved).toMatchObject({document:{instructions:'TEST 本次未保存的制作说明'},status:'published'});
  const version=`/api/digital-production/sources/${revisionId}/development/versions/${saved.version}`;
  const context=await browser.newContext({viewport:{width:1165,height:840}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('pattern-room-supervisor'),url:base}]);
  const page=await context.newPage();
  try{
   await page.addInitScript(()=>{
    const watch=new MutationObserver(entries=>{for(const entry of entries)for(const node of entry.addedNodes){
     if(!(node instanceof HTMLIFrameElement)||node.title!=='版单 A4 打印预览'||!node.contentWindow)continue;
     node.contentWindow.print=()=>{
      const paper=node.contentDocument!;
      document.body.dataset.testExactRevisionPrint=JSON.stringify([...paper.querySelectorAll<HTMLElement>('.development-print-page')].map(sheet=>({
       document:sheet.dataset.printDocument,text:sheet.textContent,images:[...sheet.querySelectorAll('img')].map(img=>({url:img.src,decoded:img.naturalWidth>0})),
      })));
      node.contentWindow?.dispatchEvent(new Event('afterprint'));
     };
    }});
    watch.observe(document,{childList:true,subtree:true});
   });
   const snapshot=await page.request.get(base+version+`?round=${roundNumber}`);expect(snapshot.status(),await snapshot.text()).toBe(200);
   const exact=await snapshot.json();
   expect(exact.document.files.some((row:{attachmentId:string})=>[imageA,imageA2,imageB].includes(row.attachmentId))).toBe(false);
   expect(exact).not.toHaveProperty('printFeedback');
   const printRequests:string[]=[];page.on('request',request=>printRequests.push(request.url()));
   const wrongAttachment=await page.request.get(base+version+`/attachments/${imageB}?round=${roundNumber}`,{maxRedirects:0});
   expect(wrongAttachment.status()).toBe(404);
   const finance=await loginRole('factory-payables');
   expect((await app.inject({method:'GET',url:version.slice(4)+`/attachments/${imageA}?round=${roundNumber}`,
    headers:{cookie:`dx_rework_session=${finance}`}})).statusCode).toBe(404);
   await page.goto(base+`/ui/digital-production?development=${revisionId}&round=${roundNumber}&developmentDocumentVersion=${saved.version}`);
   await page.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   await expect.poll(()=>page.locator('body').getAttribute('data-test-exact-revision-print')).toBeTruthy();
   const printed=JSON.parse((await page.locator('body').getAttribute('data-test-exact-revision-print'))!) as Array<{document:string;text:string;images:Array<{url:string;decoded:boolean}>}>;
   expect(printed.map(row=>row.document)).toEqual(['版单']);
   expect(printed[0]?.text).not.toMatch(/TEST 确认采用原评语 A|TEST 后录不能混入的评语 B|客户评语单/);
   for(const image of [imageA,imageA2,imageB]){
    expect(JSON.stringify(printed)).not.toContain(image);
    expect(printRequests.some(url=>url.includes(image))).toBe(false);
   }
  }finally{await context.close();}
  // Searching only the published independent descendant must still count the
  // original authorized order, not relabel the revision as a new pure order.
  expect(revisionId).not.toBe(own.id);
  const pure=await app.inject({method:'GET',url:`/digital-production/workspaces/designer?layout=workbench&search=${own.id}&businessView=pure`,
   headers:{cookie:`dx_rework_session=${authorToken}`}});
  expect(pure.statusCode,pure.body).toBe(200);
  expect(pure.json().businessCounts).toEqual({pure:1,preorder:0,ordered:0,handover:0});
  const date=beijingCalendarDate(new Date(businessNow().getTime()+90*86400000));
  const confirmed=await post(`/digital-production/sources/${own.id}/confirm`,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
   designStyleNo:original.designStyleNo,orderDate:beijingCalendarDate(businessNow()),contractDeliveryDate:date,requiresColorMatching:false,
   productionPlanning:{craftSteps:[],preshrink:false},lines:[{formalPoNo:'TEST-REVISION-PO-'+randomUUID(),color:'黑',customerDeliveryDate:date,sizes:[{size:'M',quantity:2}]}]}));
  expect(confirmed.statusCode,confirmed.body).toBe(200);
  const onlyRevision=await app.inject({method:'GET',url:`/digital-production/workspaces/designer?layout=workbench&search=${revisionId}&businessView=ordered`,
   headers:{cookie:`dx_rework_session=${authorToken}`}});
  expect(onlyRevision.statusCode,onlyRevision.body).toBe(200);
  expect(onlyRevision.json().businessCounts).toEqual({pure:0,preorder:0,ordered:1,handover:0});
  expect(onlyRevision.json().items.map((row:{journey:{sourceId:string};business:{kind:string}})=>[row.journey.sourceId,row.business?.kind])).toEqual([[revisionId,'ordered']]);
 });

 it('allows two signed users racing one original comment to create only one revision',async()=>{
  const own=await prepareDevelopment(),designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true);
  const basePath=`/digital-production/sources/${own.id}`,author=await loginRole('sample-designer'),other=await loginRole('root');
  const post=(token:string,path:string,payload:object)=>app.inject({method:'POST',url:basePath+path,payload,
   headers:{cookie:`dx_rework_session=${token}`,'idempotency-key':randomUUID()}});
  const saved=await post(author,'/execution/technical/comments',{roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:false,
   decision:'changes_required',text:'TEST two signed users one comment',evidenceRefs:[],evidenceNote:'TEST original',occurredAt:null});
  expect(saved.statusCode,saved.body).toBe(200);
  const ref={sourceId:own.id,roundNumber:1,scopeRef:'整款',commentId:saved.json().commentId,version:saved.json().version};
  const sheet=await forms.read(designer,own.id);
  const input={expectedDraftVersion:0,basedOnRound:1,revision:{basedOnRound:1,origin:'客户新增要求',customerComment:'TEST original',
   internalProblem:'',explanation:'TEST two signed users',categories:['其他'],affectedNodes:BOARD_REVISION_STEPS,outputKind:'整件样板',
   document:sheet.document!,customerCommentRef:ref}};
  const answers=await Promise.all([post(author,'/development/round-publish',input),post(other,'/development/round-publish',input)]);
  expect(answers.map(result=>result.statusCode).sort(),answers.map(result=>result.body).join(' | ')).toEqual([200,409]);
  const revision=answers.find(result=>result.statusCode===200)!.json();
  expect((await f.db.query('SELECT source_id,round_number FROM digital_development_revision_comment_adoptions WHERE comment_id=$1',[ref.commentId])).rows)
   .toEqual([{source_id:revision.sourceId,round_number:revision.roundNumber}]);
 },90_000);

 it('C5 rejects cross-order revision comment and attachment access for real unrelated signed identities',async()=>{
  const designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true);
  const own=await prepareDevelopment(),foreign=await prepareDevelopment();
  const headers={cookie:`dx_rework_session=${await loginRole('sample-designer')}`};
  const post=(url:string,payload:object)=>app.inject({method:'POST',url,payload,headers:{...headers,'idempotency-key':randomUUID()}});
  async function original(sourceId:string,label:string){
   const imageId=await f.image(designer);
   await execution.recordUploadPurpose(designer,sourceId,imageId,'客户评语依据');
   const saved=await post(`/digital-production/sources/${sourceId}/execution/technical/comments`,{roundNumber:1,scopeRef:'整款',expectedVersion:0,
    isFinal:false,decision:'changes_required',text:label,evidenceRefs:[imageId],evidenceNote:'TEST 原客户修改意见',occurredAt:null});
   expect(saved.statusCode,saved.body).toBe(200);
   return {imageId,ref:{sourceId,roundNumber:1,scopeRef:'整款',commentId:saved.json().commentId,version:saved.json().version}};
  }
  const a=await original(own.id,'TEST 本单真实评语'),b=await original(foreign.id,'TEST 另一独立订单评语');
  const sheet=await forms.read(designer,own.id);
  const url=`/digital-production/sources/${own.id}/development/round-publish`;
  const submit=(ref:typeof a.ref)=>post(url,{expectedDraftVersion:0,basedOnRound:1,revision:{basedOnRound:1,origin:'客户新增要求',
   customerComment:'不能用本表单文字替代原评语',internalProblem:'',customerCommentRef:ref,explanation:'TEST 验证本单原评语范围',
   categories:['尺寸'],affectedNodes:['纸样'],outputKind:'整件样板',document:sheet.document!}});
  for(const ref of [b.ref,{...b.ref,sourceId:own.id}]){
   const wrong=await submit(ref);expect(wrong.statusCode).toBe(409);
   expect(wrong.body).not.toContain('TEST 另一独立订单评语');
  }
  expect((await f.db.query(`SELECT 1 FROM digital_development_revision_comment_adoptions WHERE based_on_source_id IN ($1,$2)`,[own.id,foreign.id])).rowCount).toBe(0);
  const published=await submit(a.ref);expect(published.statusCode,published.body).toBe(200);
  const {sourceId,roundNumber}=published.json();
  let revision=await forms.read(designer,sourceId,undefined,roundNumber);
  if(revision.status==='draft'){
   const categoryId=revision.document!.patternCategoryId!,price=await new PatternRoomPriceService(f.db).quote(f.root,'category',categoryId);
   const issued=await post(`/digital-production/sources/${sourceId}/development/publish`,{expectedVersion:revision.version,patternOrder:{categoryId,priceVersion:price.version}});
   expect(issued.statusCode,issued.body).toBe(200);revision=await forms.read(designer,sourceId,undefined,roundNumber);
  }
  const pattern=await loginRole('pattern-room-supervisor'),finance=await loginRole('factory-payables');
  const get=(path:string,token:string)=>app.inject({method:'GET',url:path,headers:{cookie:`dx_rework_session=${token}`}});
  const version=(id:string,v:number)=>`/digital-production/sources/${id}/development/versions/${v}`;
  const exact=version(sourceId,revision.version),foreignVersion=version(foreign.id,(await forms.read(designer,foreign.id)).version);
  const attachment=(path:string,imageId:string,round:number)=>`${path}/attachments/${imageId}?round=${round}`;
  const allowed=await get(`${exact}?round=${roundNumber}`,pattern);
  expect(allowed.statusCode,allowed.body).toBe(200);
  expect(allowed.json()).not.toHaveProperty('printFeedback');
  expect((await get(`${foreignVersion}?round=1`,pattern)).statusCode).toBe(200);
  const originalDownload=await get(`/digital-production/sources/${own.id}/development/attachments/${a.imageId}`,await loginRole('sample-designer'));
  expect(originalDownload.statusCode).toBe(302);expect(originalDownload.headers.location).toBeTruthy();
  const obsoletePrintDownload=await get(attachment(exact,a.imageId,roundNumber),pattern);
  expect(obsoletePrintDownload.statusCode).toBe(404);expect(obsoletePrintDownload.headers.location).toBeUndefined();
  for(const [path,token] of [[attachment(exact,b.imageId,roundNumber),pattern],[attachment(foreignVersion,a.imageId,1),pattern],
   [attachment(exact,a.imageId,roundNumber),finance],[`${exact}?round=${roundNumber}`,finance]] as const){
   const denied=await get(path,token);expect(denied.statusCode).toBe(404);expect(denied.headers.location).toBeUndefined();
   expect(denied.body).not.toMatch(/本单真实评语|另一独立订单评语|__test-storage/);
  }
 });

 it('displays long original filenames and downloads the exact versioned workbench attachments',async()=>{
  const designer=f.people['sample-designer']!,identity=new DigitalProductionIdentityService(f.db,true),forms=new DigitalDevelopmentService(f.db,true);
  const style='TEST-WORKBENCH-FILES-'+randomUUID(),{sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:style,temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const kinds=['款图','局部图','菲林','工艺开发板'] as const;
  const pdf=new PDFDocument(),parts:Buffer[]=[],buffer=new Promise<Buffer>((resolve,reject)=>{pdf.on('data',part=>parts.push(Buffer.from(part)));pdf.on('end',()=>resolve(Buffer.concat(parts)));pdf.on('error',reject);});
  pdf.text('TEST independent original craft attachment');pdf.end();
  const image=await sharp({create:{width:3,height:3,channels:3,background:'#aad7ee'}}).png().toBuffer();
  const saved=[];
  for(const kind of kinds){
   const isPdf=kind==='工艺开发板',bytes=isPdf?await buffer:image,attachmentId=randomUUID(),key=`TEST-workbench-files/${attachmentId}`;
   const name=`TEST ${kind} ${'准确读取原文件名并保留原附件'.repeat(4)}.${isPdf?'pdf':'png'}`,mimeType=isPdf?'application/pdf':'image/png',sha256=createHash('sha256').update(bytes).digest('hex');
   await f.storage.writeImmutable(key,bytes,{mimeType,sha256});
   await f.db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at) VALUES($1,$2,$3,$4,$5,$6,$7,'ready',CURRENT_TIMESTAMP)",[attachmentId,key,name,mimeType,bytes.length,sha256,designer.actorId]);
   saved.push({attachmentId,kind,name,bytes});
  }
  const doc=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),documentFormatVersion:2,sizeQuantities:[],template:'上衣',quantity:1,sampleSize:'',unit:'cm',sizes:[],measurements:[],
   craft:'印花',washing:'免洗',materials:[],files:saved.map(({attachmentId,kind})=>({attachmentId,kind})),instructions:'TEST 原附件版次'});
  let sheet=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());sheet=await forms.publish(designer,sourceId,sheet.version,randomUUID());
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  try{
   await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await context.newPage();page.setDefaultTimeout(12000);
   await page.goto(`${base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}&round=1`);
   const area=page.locator('#development-images'),labels=['主款图','局部图','二次工艺图','二次工艺定位图'];
   for(const [index,file] of saved.entries()){
    await area.getByRole('button',{name:`${labels[index]}（1）`,exact:true}).click();
    await area.getByText(file.name,{exact:true}).waitFor();
    expect(await area.locator('.attachment-name').count()).toBe(0);
    const download=await area.getByRole('link',{name:'下载原附件',exact:true}).getAttribute('href');
    expect(download).toContain(`/versions/${sheet.version}/attachments/${file.attachmentId}/download?round=1`);
    const url=new URL(download!,base).href,redirect=await context.request.get(url,{maxRedirects:0});
    expect(redirect.status()).toBe(302);expect(redirect.headers().location).toContain('disposition=attachment');
    const original=await context.request.get(url);expect(original.status()).toBe(200);expect(await original.body()).toEqual(file.bytes);
    const opener=index<2?area.getByRole('button',{name:`放大${labels[index]}`,exact:true}):area.getByRole('button',{name:'放大查看',exact:true});
    await opener.click();
    const gallery=page.getByRole('dialog',{name:`${labels[index]}原件`,exact:true});
    await gallery.waitFor();
    const realDownload=gallery.getByRole('link',{name:'下载原附件',exact:true});
    expect(new URL((await realDownload.getAttribute('href'))!,base).href).toBe(url);
    if(index===0){
     const waiting=page.waitForEvent('download');await realDownload.click();const file=await waiting;
     expect(await file.failure()).toBeNull();expect(await readFile((await file.path())!)).toEqual(saved[index]!.bytes);
    }
    await page.keyboard.press('Escape');await gallery.waitFor({state:'hidden'});
   }
   await page.goto(`${base}/ui/digital-production?development=${sourceId}&round=1&developmentDocumentVersion=${sheet.version}`);
   const archive=page.getByRole('region',{name:'开发原单精确版本',exact:true}).locator('#development-images');
   await archive.getByRole('button',{name:'菲林图（1）',exact:true}).click();
   await archive.getByRole('button',{name:'工艺开发板（1）',exact:true}).waitFor();
   const film=saved[2]!;
   expect(await archive.getByRole('button',{name:'二次工艺图（1）',exact:true}).count()).toBe(0);
   const filmLink=archive.getByRole('link',{name:'下载原附件',exact:true});
   expect(await filmLink.getAttribute('href')).toContain(`/versions/${sheet.version}/attachments/${film.attachmentId}/download?round=1`);
   const download=page.waitForEvent('download');await filmLink.click();const originalFilm=await download;
   expect(originalFilm.suggestedFilename()).toBe(film.name);
   expect(await readFile((await originalFilm.path())!)).toEqual(film.bytes);
   const foreign=(await prepareDevelopment()).id,foreignFile=(await forms.read(designer,foreign)).document!.files[0]!.attachmentId;
   const blocked=`${base}/api/digital-production/sources/${sourceId}/development/versions/${sheet.version}/attachments/${foreignFile}/download?round=1`;
   expect((await context.request.get(blocked,{maxRedirects:0})).status()).toBe(404);
   const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');
   const fullDownload=page.waitForEvent('download');
   await page.getByRole('region',{name:'开发原单精确版本',exact:true}).getByRole('button',{name:'下载完整版 PDF',exact:true}).click();
   const fullBytes=await readFile((await (await fullDownload).path())!);
   const loading=getDocument({data:new Uint8Array(fullBytes)});
   try{
    const document=await loading.promise;
    const pages=await Promise.all(Array.from({length:document.numPages},(_,i)=>document.getPage(i+1)));
    const operators=(await Promise.all(pages.map(leaf=>leaf.getOperatorList()))).flatMap(list=>list.fnArray);
    expect(operators.filter(op=>op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject)).toHaveLength(3);
    const originalPdf=saved[3]!;
    const annotations=(await Promise.all(pages.map(leaf=>leaf.getAnnotations()))).flat();
    const link=annotations.map(item=>item.url).find(url=>typeof url==='string'&&url.includes(`/versions/${sheet.version}/attachments/${originalPdf.attachmentId}/download?round=1`));
    expect(link).toBeTruthy();
    const samePath=new URL(link!);
    const originalAgain=await context.request.get(base+samePath.pathname+samePath.search);
    expect(await originalAgain.body()).toEqual(originalPdf.bytes);
   }finally{await loading.destroy();}
   await page.screenshot({path:join(evidence,'ui03-native-download-original.png'),fullPage:true});
  }finally{await context.close();}
 });

 it('shares one authorized quote result between the collapsed workbench heading and the same quote table',async()=>{
  const own=await prepareDevelopment();
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  try{
   await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await context.newPage();page.setDefaultTimeout(10000);
   const trace:string[]=[];
   page.on('pageerror',error=>trace.push(error.message));
   page.on('response',response=>{if(response.url().includes('/api/digital-production/'))trace.push(`${response.status()} ${new URL(response.url()).pathname}`);});
   const original=`${base}/api/digital-production/sources/${own.id}/quotation`;
   const observed:string[]=[];let shouldFail=false;
   await page.route(original,route=>{
    if(route.request().method()==='GET')observed.push(route.request().url());
    return shouldFail?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{code:'TEMPORARY',message:'TEST 原授权报价暂时读不到'}})}):route.continue();
   });
   const sourceResponse=()=>page.waitForResponse(response=>response.url()===original&&response.request().method()==='GET');
   const first=sourceResponse().catch(error=>error);await page.goto(`${base}/ui/digital-production?workspace=designer&section=workspace&development=${own.id}&round=1`);
   const response=await first;if(response instanceof Error){await writeFile(join(evidence,'ui03-quote-status-native-failure.txt'),[...trace,await page.locator('body').innerText()].join('\n'));throw response;}expect(response.status(),await response.text()).toBe(200);
   const sheet=await response.json();expect(sheet.designerStatus).toMatchObject({resource:{kind:'source',id:own.id},roundNumber:null,version:0,quoteId:null,state:'not_started'});
   const mapping=DESIGNER_QUOTATION_STATUS_DISPLAY[sheet.designerStatus.state as DesignerQuotationStatusCode];
   expect(mapping.label).not.toBe('客户已确认');
   const area=page.locator('details.designer-order-area:has(> #designer-order-quotation)');
   const headline=area.locator('summary .designer-order-area-status'),body=area.getByLabel('当前报价状态');
   await expect.poll(()=>headline.textContent()).toBe(mapping.label);
   expect(await headline.getAttribute('data-tone')).toBe(mapping.tone);
   expect(await area.evaluate(element=>(element as HTMLDetailsElement).open)).toBe(false);
   await area.getByRole('heading',{name:'对客户报价表',exact:true,level:2}).click();
   await body.getByText(mapping.label,{exact:true}).waitFor();expect(observed).toEqual([original]);
   shouldFail=true;const failed=sourceResponse();await area.getByRole('button',{name:'重新读取报价',exact:true}).click();expect((await failed).status()).toBe(503);
   await body.getByText('读取失败',{exact:true}).waitFor();await expect.poll(()=>headline.textContent()).toBe('读取失败');
   shouldFail=false;const recovered=sourceResponse();await area.getByRole('button',{name:'重新读取报价',exact:true}).click();expect((await recovered).status()).toBe(200);
   await body.getByText(mapping.label,{exact:true}).waitFor();await expect.poll(()=>headline.textContent()).toBe(mapping.label);
   expect(observed).toEqual([original,original,original]);
  }finally{await context.close();}
 });

 it('shows the actual blocked cutting reason to the cutter and leaves registration unavailable',async()=>{
  const ready=await f.bulkReady('无',undefined,1,f.sourcing,{stopBeforeCompletion:true,quantity:100});
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[ready.caseId])).rows[0]!;
  const context=await browser.newContext();
  try{
   await context.addCookies([{name:'dx_rework_session',value:await loginRole('cutting-worker'),url:base}]);
   const page=await context.newPage();page.setDefaultTimeout(12000);
   const response=page.waitForResponse(r=>r.url().endsWith('/api/cutting/orders/'+cut.cutting_order_id));
   await page.goto(base+'/ui/cutting/orders/'+cut.cutting_order_id);
   const item=await (await response).json();
   expect(item).toMatchObject({canRecord:false,productionGate:{ready:false}});
   expect(item.productionGate.reason).toBeTruthy();
   await page.getByText(/尚未登记实裁/).waitFor();
   expect(await page.locator('body').innerText()).toContain(item.productionGate.reason);
   expect(await page.getByRole('button',{name:'提交登记'}).count()).toBe(0);
  }finally{await context.close();}
 });
 it.each(['supply','legacy','catalog'])('takes returned materials from the workbench to the original task for %s resubmission',async mode=>{
  const designer=f.people['sample-designer']!,clerk=f.people['development-clerk']!,forms=new DigitalDevelopmentService(f.db,true);
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  try{
   await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await context.newPage();page.setDefaultTimeout(12000);
    const supplyOnly=mode==='supply';
    const vendor=(code:string)=>f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:code,supplierName:code,supplierType:'fabric',changeReason:'TEST 补料目录'}));
    const old=mode==='catalog'?await vendor('TEST-RETURN-OLD'):undefined;
    const next=mode==='catalog'?await vendor('TEST-RETURN-NEW'):undefined;
    const accessoryId=randomUUID();
    const own=old?await prepareDevelopment(true,accessoryId,true,false,'TEST-RETURN-',doc=>{
     doc.materialSupplierCatalog=true;doc.templateConfirmed=true;doc.sizeTableInitialized=true;doc.sizes=['M'];doc.sizeQuantities=[1];doc.sampleSize='M';doc.measurements=[{name:'胸围',values:['50']}];
     Object.assign(doc.materials[1]!,{supplier:'TEST-RETURN-OLD',supplierReference:old,quantity:'100',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.53'});
     Object.assign(doc.materials[0]!,{label:'主布 A',supplier:'TEST-RETURN-OLD',supplierReference:old,available:false,pricingUnit:'米',unitPrice:'11'});
    }):await prepareDevelopment(),sourceId=own.id;
    const before=await execution.read(clerk,sourceId),check=before.tasks.find(task=>task.taskKind==='development_materials')!;
    const label=supplyOnly?'TEST 原实物缺项':'TEST 原制作说明缺项';
    const issue:DevelopmentReturnIssue=supplyOnly?{materialId:own.materialId,field:'physical',reason:label}:{materialId:null,field:'instructions',reason:label};
    const entry={materialId:own.materialId,usage:'use' as const,physical:!supplyOnly,quantity:true,color:true,specification:true,note:label,confirmedWith:''};
    const entries=old?[entry,{...entry,materialId:accessoryId}]:[entry];
    const verified=await execution.saveMaterials(clerk,sourceId,{taskId:check.taskId,expectedVersion:before.materialVerification!.version,
     expectedDocumentVersion:before.sheet.version,entries,result:'缺项退回',returnIssues:[issue]},randomUUID());
    await execution.check(clerk,sourceId,{taskId:check.taskId,expectedVerificationVersion:verified.version,result:'缺项退回',note:label,returnIssues:[issue],
     items:entries.map(({materialId,physical,quantity,color,specification})=>({materialId,physical,quantity,color,specification}))},randomUUID());
    const supply=(await execution.read(designer,sourceId)).tasks.find(task=>task.taskKind==='development_material_supply'&&task.state==='ready')!;
    const beforeVersion=(await forms.read(designer,sourceId)).version;
    const baseLink=`${base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}&round=1`;
    await page.goto(baseLink);
    const current=page.getByRole('region',{name:'当前待办理',exact:true});
    await current.getByText(label,{exact:true}).waitFor();
    const detail=current.getByRole('link',{name:/查看退回详情/});
    expect(await detail.getAttribute('href')).toContain(supply.taskId);
    await detail.click();
    const editor=page.locator('.development-amendment-editor');
    await editor.getByText('原退回说明：'+label,{exact:true}).waitFor();
    const submit=()=>page.waitForResponse(event=>event.url().endsWith(`/sources/${sourceId}/development/amendment/submit`)&&event.request().method()==='POST');
    if(supplyOnly){
     const receipt=submit();await editor.getByRole('button',{name:/提交补料并交文员复核|补料已记录，交文员复核/}).click();
     const response=await receipt;expect(response.status(),await response.text()).toBe(200);
     expect((await forms.read(designer,sourceId)).version).toBe(beforeVersion);
     expect((await f.db.query('SELECT 1 FROM digital_development_amendment_drafts WHERE task_id=$1',[supply.taskId])).rowCount).toBe(0);
    }else{
     if(next){
      const choose=async(label:string)=>{
       await editor.getByRole('button',{name:'补正 '+label+' 供应方',exact:true}).click();
       await page.getByRole('textbox',{name:'搜索面辅料供应商'}).fill('TEST-RETURN-NEW');
       await page.getByRole('button',{name:'TEST-RETURN-NEW · TEST-RETURN-NEW'}).click();
      };
      await choose('主布 A');
      const fabricPrice=editor.getByLabel('核实供应商单价（元/米）');
      expect(await fabricPrice.inputValue()).toBe('');
      await fabricPrice.fill('12.80');
      await choose('TEST 必需纽扣');
      const price=editor.getByLabel('核实供应商单价（元/粒）');
      expect(await price.inputValue()).toBe('');
      await price.fill('0.37');
      for(const name of ['主布','配布','辅料']){
       await editor.getByRole('button',{name:'添加'+name+'资料'}).click();
       await choose(name);
       if(name==='主布'){
        await editor.getByRole('combobox',{name:'补正 主布 面料类型',exact:true}).selectOption('梭织');
        await editor.getByRole('textbox',{name:'补正 主布 品名',exact:true}).fill('TEST 补料棉');
        await editor.getByRole('textbox',{name:'补正 主布 规格',exact:true}).fill('40支');
        await editor.getByRole('textbox',{name:'补正 主布 成分',exact:true}).fill('棉');
       }else await editor.getByRole('button',{name:'移除尚未发布的材料资料'}).last().click();
      }
     }else expect(await editor.locator('input[id$="-supplier"]').count()).toBeGreaterThan(0);
     await editor.getByRole('textbox',{name:'制作说明',exact:true}).fill('TEST 此次实际补正的最新制作说明');
     await editor.getByRole('textbox',{name:'本次具体补正 / 澄清说明'}).fill('TEST 原文员退回后按核验要求补正');
     await editor.getByRole('button',{name:'保存补正草稿',exact:true}).click();
     await editor.getByText(/草稿已保存，正式资料未变/).waitFor();
     expect((await forms.read(designer,sourceId)).version).toBe(beforeVersion);
     if(next){
      await page.reload();
      await editor.getByRole('button',{name:'补正 主布 A 供应方',exact:true}).waitFor();
      expect(await editor.getByRole('button',{name:'补正 主布 A 供应方',exact:true}).innerText()).toContain('TEST-RETURN-NEW');
     }
     const receipt=submit();await editor.getByRole('button',{name:'提交补正并交文员复核',exact:true}).click();
     const response=await receipt;expect(response.status(),await response.text()).toBe(200);
     expect((await forms.read(designer,sourceId))).toMatchObject({version:beforeVersion+1,document:{instructions:'TEST 此次实际补正的最新制作说明'}});
    }
    const after=await execution.read(clerk,sourceId);
    expect(after.tasks).toEqual(expect.arrayContaining([expect.objectContaining({taskId:supply.taskId,state:'completed'}),
     expect.objectContaining({taskKind:'development_material_recheck',state:'ready',assigneeId:clerk.actorId})]));
    if(next){
     expect(after.sheet.document?.materials[0]).toMatchObject({supplier:'TEST-RETURN-NEW',supplierReference:{supplierId:next.supplierId,version:next.version}});
     expect(after.sheet.document?.materials[0]).not.toHaveProperty('unitPrice');
     expect((await forms.read(designer,sourceId)).document?.materials[0]).toMatchObject({supplierReference:next,unitPrice:'12.80',pricingUnit:'米'});
     expect(after.sheet.document?.materials[1]).not.toHaveProperty('unitPrice');
     expect((await forms.read(designer,sourceId)).document?.materials[1]).toMatchObject({materialId:accessoryId,supplierReference:next,unitPrice:'0.37',pricingUnit:'粒'});
     expect(after.sheet.document?.materials[2]).toMatchObject({name:'TEST 补料棉',fabricType:'梭织',supplierReference:{supplierId:next.supplierId,version:next.version}});
     const rechecks=after.tasks.filter(t=>t.taskKind==='development_material_recheck'&&t.state==='ready');
     expect(rechecks).toHaveLength(1);
     const mine=await new DigitalProductionNotificationService(f.db).todos(clerk);
     expect(mine.filter(t=>t.todoId===rechecks[0]!.taskId)).toHaveLength(1);
     const clerkContext=await browser.newContext();
     try{
      await clerkContext.addCookies([{name:'dx_rework_session',value:tokens.get('development-clerk')!,url:base}]);
      const view=await clerkContext.newPage();
      await view.goto(base+'/ui/digital-production?task='+rechecks[0]!.taskId+'&taskView=handle');
      await view.getByRole('button',{name:'保存核料输入',exact:true}).waitFor({timeout:12000});
     }finally{await clerkContext.close();}

    }
  }finally{await context.close();}
 });

 it('keeps the current designer correction in place and saves a same-round version without rewriting the original',async()=>{
  const designer=f.people['sample-designer']!,forms=new DigitalDevelopmentService(f.db,true),identity=new DigitalProductionIdentityService(f.db,true);
  const {sourceId}=await identity.createSource(designer,{developmentType:'头版',designStyleNo:'TEST-DESIGNER-CORRECTION-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID());
  const doc=DevelopmentDocumentSchema.parse({...initialDevelopmentDocument(),documentFormatVersion:2,sizeQuantities:[],template:'上衣',quantity:1,sampleSize:'',unit:'cm',sizes:[],measurements:[],craft:'无',washing:'免洗',materials:[],files:[],instructions:'TEST 不变的实际制作说明',workbenchSheet:{version:1,styleName:'原品名',brand:'原品牌',referenceNote:'原参考资料',gender:'男装',boardType:'头版',processingSelected:true,sewingRows:[]}});
  let saved=await forms.save(designer,sourceId,{expectedVersion:0,document:doc},randomUUID());
  saved=await forms.publish(designer,sourceId,saved.version,randomUUID());
  // An old form or a technical revision may still send the legacy field
  // before sample confirmation. Both writes must fail without consuming a version.
  await expect(forms.correctDesignerDocument(designer,sourceId,{roundNumber:1,expectedDocumentVersion:saved.version,
   brand:'TEST 换客户',reason:'TEST S10 旧版本订正'},randomUUID())).rejects.toThrow('不能从资料订正更换客户');
  await expect(boardRounds.save(designer,sourceId,{expectedDraftVersion:0,revision:{basedOnRound:1,
   document:{...saved.document!,workbenchSheet:{...saved.document!.workbenchSheet!,brand:'TEST 换客户'}},
   origin:'内部发现',customerComment:'',internalProblem:'TEST 复版误换客户',explanation:'TEST S10',
   categories:['工艺'],affectedNodes:['工艺'],outputKind:'工艺布片'}},randomUUID())).rejects.toThrow('复版不能更换已发布的客户');
  expect((await boardRounds.read(designer,sourceId)).draft).toBeNull();
  expect(await forms.readDocument(designer,sourceId,1,true)).toMatchObject({version:saved.version,customerCode:'PD',customerLabel:'原品牌 · PD · 客户待核'});
  const tasks=async()=>(await f.db.query('SELECT task_id,task_kind FROM digital_production_task_access WHERE source_id=$1 ORDER BY task_id',[sourceId])).rows;
  const beforeTasks=await tasks();
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  try{
   await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await context.newPage(),stale=await context.newPage();page.setDefaultTimeout(10000);stale.setDefaultTimeout(10000);
   const location=`${base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}&round=1`;
   const api=`${base}/api/digital-production/sources/${sourceId}/development`;
   const open=async(target:typeof page)=>{
    await target.getByRole('button',{name:'修改基本资料',exact:true}).click();
    const editor=target.getByRole('group',{name:'编辑开发单',exact:true});
    await editor.getByText(`第 1 轮 · v${saved.version} · 编辑中`,{exact:true}).waitFor();
    await target.locator('.dx-doc-toolbar').getByRole('button',{name:'保存修改',exact:true}).waitFor();return editor;
   };
   await page.goto(location);
   const canceled=await open(page);
   expect(await canceled.getByRole('textbox',{name:'款式（品名）'}).inputValue()).toBe('原品名');
   expect(await canceled.getByRole('textbox',{name:'品牌'}).count()).toBe(0);
   await page.getByRole('button',{name:'取消编辑',exact:true}).click();
   await page.getByRole('button',{name:'修改基本资料',exact:true}).waitFor();
   expect((await forms.read(designer,sourceId)).version).toBe(saved.version);
   await stale.goto(location);const old=await open(stale);
   const editor=await open(page);
   await page.getByRole('button',{name:'开发需求',exact:true}).click();
   expect(await editor.getByRole('textbox',{name:'参考款 / 版型说明'}).inputValue()).toBe('原参考资料');
   await editor.getByRole('textbox',{name:'款式（品名）'}).fill('新准确品名');
   expect(await editor.getByRole('textbox',{name:'品牌'}).count()).toBe(0);
   await editor.getByRole('textbox',{name:'参考款 / 版型说明'}).fill('新准确参考');
   await editor.getByRole('textbox',{name:'本次订正理由'}).fill('TEST 原位订正仅文字');
   await page.screenshot({path:join(evidence,'ui03-native-current-correction.png'),fullPage:true});
   const response=page.waitForResponse(event=>event.url()===`${api}/designer-correction`&&event.request().method()==='PUT');
   await page.getByRole('button',{name:'保存修改',exact:true}).click();
   expect((await response).status()).toBe(200);
   await page.getByText(`第 1 轮资料已更新至 v${saved.version+1}。`,{exact:true}).waitFor();
   expect(page.url()).toBe(location);
   const current=await (await context.request.get(api+'?round=1')).json();
   expect(current).toMatchObject({sourceId,roundNumber:1,latestRoundNumber:1,version:saved.version+1,designerCorrectionEditable:true,document:{instructions:doc.instructions,workbenchSheet:{styleName:'新准确品名',brand:'原品牌',referenceNote:'新准确参考'}}});
   const previous=await (await context.request.get(`${api}/versions/${saved.version}?round=1`)).json();
   expect(previous).toMatchObject({sourceId,roundNumber:1,documentVersion:saved.version,document:{workbenchSheet:doc.workbenchSheet}});
   await old.getByRole('textbox',{name:'款式（品名）'}).fill('并发旧页不能覆盖');
   await old.getByRole('textbox',{name:'本次订正理由'}).fill('TEST 旧页尝试订正');
   const blocked=stale.waitForResponse(event=>event.url()===`${api}/designer-correction`&&event.request().method()==='PUT');
   await stale.getByRole('button',{name:'保存修改',exact:true}).click();expect((await blocked).status()).toBe(409);
   await old.getByRole('alert').getByText('当前资料版本或轮次已变化',{exact:false}).waitFor();
   expect(await tasks()).toEqual(beforeTasks);
   const audit=(await f.db.query(`SELECT a.round_number,a.base_document_version,a.document_version,a.amendment_kind,a.task_id,a.reason,e.action,e.actor_id
     FROM digital_development_amendments a JOIN audit_events e ON e.id=a.correction_event_id WHERE source_id=$1`,[sourceId])).rows;
   expect(audit).toEqual([{round_number:1,base_document_version:saved.version,document_version:saved.version+1,amendment_kind:'designer_correction',task_id:null,reason:'TEST 原位订正仅文字',action:'development_designer_correction',actor_id:designer.actorId}]);
  }finally{await context.close();}
 });

 it('reads an exact original development revision as the real designer without editable controls, latest fallback or business writes',async()=>{
  const designer=f.people['sample-designer']!,clerk=f.people['development-clerk']!,forms=new DigitalDevelopmentService(f.db,true),amendments=new DevelopmentAmendmentService(f.db,true);
  const pdf=new PDFDocument({size:'A4'}),chunks:Buffer[]=[],finished=new Promise<Buffer>((done,reject)=>{pdf.on('data',chunk=>chunks.push(Buffer.from(chunk)));pdf.on('end',()=>done(Buffer.concat(chunks)));pdf.on('error',reject);});pdf.text('TEST original paper-pattern making record - generic PDF');pdf.end();
  const pdfBytes=await finished,pdfId=randomUUID(),pdfKey=`TEST-original-reader/${pdfId}`,pdfHash=createHash('sha256').update(pdfBytes).digest('hex');
  await f.storage.writeImmutable(pdfKey,pdfBytes,{mimeType:'application/pdf',sha256:pdfHash});
  await f.db.query("INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at) VALUES($1,$2,'TEST-legacy-original.pdf','application/pdf',$3,$4,$5,'ready',CURRENT_TIMESTAMP)",[pdfId,pdfKey,pdfBytes.length,pdfHash,designer.actorId]);
  const own=await prepareDevelopment(),originalImage=(await forms.read(designer,own.id)).document!.files[0]!.attachmentId;
  const native=new PatternRoomOrderService(f.db,new RootAwareTodoProjectionService(new TodoService(f.db)),{ordersEnabled:true});
  const link=(await f.db.query('SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1',[own.id])).rows[0]!;
  const adopted=await native.get(designer,link.order_id);
  expect(adopted.note).toBe('TEST S1 原制作说明');expect(adopted.attachments.map(file=>file.attachmentId)).toEqual([originalImage]);
  // An existing legacy shape has no technical PLT version. Its own generic PDF
  // remains an original PDF; it must not acquire another source/round's PLT.
  const legacyPdfId=pdfId;
  const price=(await f.db.query("SELECT price_id,version FROM pattern_room_prices WHERE kind='category' AND enabled AND amount IS NOT NULL LIMIT 1")).rows[0]!;
  const legacy=await createHistoricalPatternFixture(native,designer,{styleNo:'TEST-LEGACY-ORIGINAL-'+randomUUID(),categoryId:price.price_id,priceVersion:price.version,quantity:1,attachmentIds:[legacyPdfId],note:'TEST 历史纸样原说明'},randomUUID());
  const prices=new PatternRoomPriceService(f.db),hourly=await prices.quote(f.root,'hourly',PATTERN_HOURLY_PRICE_ID);
  const miscPrice=await prices.change(f.root,'hourly',PATTERN_HOURLY_PRICE_ID,{version:hourly.version,amount:'12.000',enabled:true,reason:'TEST 原杂事目录分页'},randomUUID());
  const miscInput={priceVersion:miscPrice.version,styleNo:adopted.styleNo,association:{kind:'source',id:own.id}};
  const linkedMisc=[];
  for(let index=1;index<=21;index++){
   linkedMisc.push(await native.createMisc(designer,{...miscInput,taskName:`TEST 原杂事 ${index}`,note:`TEST 本轮杂事原备注 ${index}`},randomUUID()));
  }
  const unrelatedMisc=await native.createMisc(designer,{...miscInput,association:undefined,styleNo:'',taskName:linkedMisc[0]!.taskName},randomUUID());
  const archiveContext=await browser.newContext({viewport:{width:1165,height:850}});
  let originalFileName:string,archiveRequest:{body:unknown;key:string};
  try{
   await archiveContext.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const maker=await archiveContext.newPage();
   await maker.goto(base+`/ui/digital-production?workspace=designer&section=workspace&development=${own.id}&round=1`);
   await maker.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   const modal=maker.getByRole('dialog',{name:'版单打印标注'});
   const save=maker.waitForResponse(response=>response.url().endsWith(`/sources/${own.id}/development/print-sheets`)&&response.request().method()==='POST');
   await modal.getByRole('button',{name:'保存',exact:true}).click();
   const saved=await save;expect(saved.status(),await saved.text()).toBe(200);
   const stored=await saved.json();originalFileName=stored.fileName;
   archiveRequest={body:saved.request().postDataJSON(),key:saved.request().headers()['idempotency-key']!};
   expect((await f.db.query('SELECT attachment_id FROM digital_development_print_sheet_files WHERE sheet_id=$1',[stored.sheetId])).rows).toEqual([{attachment_id:originalImage}]);
  }finally{await archiveContext.close();}
  const before=await execution.read(clerk,own.id),check=before.tasks.find(task=>task.taskKind==='development_materials')!;
  const entries=[{materialId:own.materialId,usage:'use' as const,physical:true,quantity:true,color:true,specification:false,note:'TEST原规格需补正',confirmedWith:''}],issues:DevelopmentReturnIssue[]=[{materialId:own.materialId,field:'specification',reason:'TEST原规格待更正'},{materialId:null,field:'files',reason:'TEST本轮附件资料待更正'},{materialId:null,field:'instructions',reason:'TEST制作说明待更正'}];
  const verified=await execution.saveMaterials(clerk,own.id,{taskId:check.taskId,expectedVersion:before.materialVerification!.version,expectedDocumentVersion:before.sheet.version,entries,result:'缺项退回',returnIssues:issues},randomUUID());
  await execution.check(clerk,own.id,{taskId:check.taskId,expectedVerificationVersion:verified.version,result:'缺项退回',note:'TEST真实文员退回规格',returnIssues:issues,items:entries.map(({materialId,physical,quantity,color,specification})=>({materialId,physical,quantity,color,specification}))},randomUUID());
  const supply=(await execution.read(designer,own.id)).tasks.find(task=>task.taskKind==='development_material_supply'&&task.state==='ready')!;
  const prior=await amendments.read(designer,own.id,supply.taskId),document=structuredClone(prior.document),newImage=await f.image(designer);document.materials[0]!.specification='TEST42支';document.instructions='TEST 新修订制作说明';document.files=[{attachmentId:newImage,kind:'款图'}];
  const draft=await amendments.save(designer,own.id,{taskId:supply.taskId,roundNumber:1,expectedDocumentVersion:prior.documentVersion,expectedDraftVersion:0,document,reason:'TEST仅更正原退回规格'},randomUUID());
  await amendments.submit(designer,own.id,{taskId:supply.taskId,roundNumber:1,expectedDocumentVersion:prior.documentVersion,expectedDraftVersion:draft.draftVersion},randomUUID());
  const authorCookie=`dx_rework_session=${await loginRole('sample-designer')}`;
  const savePath=`/digital-production/sources/${own.id}/development/print-sheets`;
  const oldSave=await app.inject({method:'POST',url:savePath,payload:JSON.stringify(archiveRequest!.body),
   headers:{cookie:authorCookie,'content-type':'application/json','idempotency-key':randomUUID()}});
  expect(oldSave.statusCode,oldSave.body).toBe(409);
  const replay=await app.inject({method:'POST',url:savePath,payload:JSON.stringify(archiveRequest!.body),
   headers:{cookie:authorCookie,'content-type':'application/json','idempotency-key':archiveRequest!.key}});
  expect(replay.statusCode,replay.body).toBe(200);
  expect(replay.json().fileName).toBe(originalFileName);
  expect((await f.db.query('SELECT count(*)::integer AS count FROM digital_development_print_sheets WHERE source_id=$1',[own.id])).rows[0]!.count).toBe(1);
  const current=await forms.read(designer,own.id),snapshot=await f.db.query('SELECT to_jsonb(d) AS value FROM digital_development_documents d WHERE source_id=$1',[own.id]);
  const readerSession=randomUUID(),active=new Set<Promise<void>>();
  const context=await browser.newContext({viewport:{width:1165,height:747},extraHTTPHeaders:{'x-test-original-reader':readerSession}});readerRequests.set(readerSession,active);
  await context.addInitScript(()=>{
   const replace=history.replaceState;
   history.replaceState=function(data,unused,url){
    const saved=(data as {dxInternalRestoreScroll?:{path:string;top:number}}|null)?.dxInternalRestoreScroll;
    // Record the original router's actual departure point, after route loading
    // preparation. A pre-click sample can precede pending old-page layout.
    if(saved?.path===location.pathname+location.search&&new URLSearchParams(location.search).get('workspace')==='designer')
     (window as unknown as {testOriginalDepartureTop:number}).testOriginalDepartureTop=saved.top;
    replace.call(this,data,unused,url);
   };
  });
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);const page=await context.newPage();page.setDefaultTimeout(12000);
  const writes:string[]=[],reads:string[]=[];page.on('request',request=>{const url=new URL(request.url());if(url.pathname.startsWith('/api/')){if(!['GET','HEAD','OPTIONS'].includes(request.method()))writes.push(request.method()+' '+url.pathname);else reads.push(url.pathname+url.search);}});
  const open=async(version:number)=>page.goto(base+`/ui/digital-production?development=${own.id}&round=1&developmentDocumentVersion=${version}`);
  const openFullPdf=async(scope:ReturnType<typeof page.locator>,version:number,include:string,exclude:string,outputName:string)=>{
   const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');
   const downloaded=page.waitForEvent('download');
   const path=`/api/digital-production/sources/${own.id}/development/versions/${version}/pdf`;
   const response=page.waitForResponse(res=>new URL(res.url()).pathname===path&&new URL(res.url()).search==='?round=1'&&res.request().method()==='GET');
   await scope.getByRole('button',{name:'下载完整版 PDF',exact:true}).click();
   expect((await response).status()).toBe(200);
   const file=await downloaded;
   expect(file.suggestedFilename()).toBe(`${current.designStyleNo}-第1轮-v${version}-完整版.pdf`);
   const bytes=await readFile((await file.path())!);
   if(process.env.M01_SETTINGS_NATIVE_EVIDENCE)await writeFile(join(evidence,outputName),bytes);
   const load=getDocument({data:new Uint8Array(bytes)});
   try{
    const pdf=await load.promise;
    const pages=await Promise.all(Array.from({length:pdf.numPages},(_,index)=>pdf.getPage(index+1)));
    const text=(await Promise.all(pages.map(leaf=>leaf.getTextContent()))).flatMap(content=>content.items.map(item=>'str' in item?item.str:'')).join('').normalize('NFKC').replace(/\s/g,'');
    expect(text).toContain(include);
    expect(text).not.toContain(exclude);
    const ops=(await Promise.all(pages.map(leaf=>leaf.getOperatorList()))).flatMap(value=>value.fnArray);
    expect(ops.filter(op=>op===OPS.paintImageXObject||op===OPS.paintInlineImageXObject)).toHaveLength(1);
    return bytes;
   }finally{await load.destroy();}
  };
  try{
   const workspace=base+`/ui/digital-production?${new URLSearchParams({workspace:'designer',section:'workspace',development:own.id,round:'1',area:'records',selected:own.id,page:'1'})}`;
   await page.goto(workspace);const firstOriginal=page.getByRole('region',{name:'开发资料原版本',exact:true}).getByRole('button',{name:`开发单 · 第1轮 · 资料版本 ${prior.documentVersion} · 已发布`,exact:true});await firstOriginal.waitFor();await firstOriginal.scrollIntoViewIfNeeded();
   const search=page.getByRole('region',{name:'本单原单据目录',exact:true}).getByLabel('搜索原单与版本',{exact:true});
   await search.fill('资料版本 '+prior.documentVersion);await firstOriginal.waitFor();
   await expect.poll(()=>new URL(page.url()).searchParams.get('originalSearch')).toBe('资料版本 '+prior.documentVersion);
   expect(reads.some(path=>/\/development\/versions\/\d+\?/.test(path))).toBe(false);
   await firstOriginal.click();const original=page.getByRole('region',{name:'开发原单精确版本',exact:true});await original.waitFor();const originalTop=await page.evaluate(()=>(window as unknown as {testOriginalDepartureTop:number}).testOriginalDepartureTop);expect(Number.isFinite(originalTop)).toBe(true);
   expect(await page.locator(`#development-${own.materialId}-specification`).textContent()).toBe('TEST40支');
   expect(await page.locator('.dx-doc-status').textContent()).toContain('资料版本 '+prior.documentVersion);
   const oldFile=`/sources/${own.id}/development/versions/${prior.documentVersion}/attachments/${originalImage}`;
   expect(await original.locator(`img[src*="${oldFile}"]`).count()).toBeGreaterThan(0);expect(await original.locator(`img[src*="${newImage}"]`).count()).toBe(0);
   // The authorized original entry prepares a real isolated A4 frame. Capture
   // the moment it requests native print, without opening a system dialog in CI.
   await page.evaluate(()=>{
    const watcher=new MutationObserver(entries=>{
     for(const entry of entries)for(const node of entry.addedNodes){
      if(!(node instanceof HTMLIFrameElement)||node.title!=="版单 A4 打印预览"||!node.contentWindow)continue;
      node.contentWindow.print=()=>{
       const paper=node.contentDocument!;
       document.body.setAttribute('data-test-original-print',JSON.stringify({
        pages:[...paper.querySelectorAll<HTMLElement>('.development-print-page')].map(sheet=>sheet.dataset.printDocument),
        images:[...paper.querySelectorAll('img')].map(img=>({url:img.src,id:img.closest<HTMLElement>('[data-print-picture]')?.dataset.printPicture,decoded:img.naturalWidth>0})),
        text:paper.body.textContent,
       }));
       node.contentWindow?.dispatchEvent(new Event('afterprint'));
      };
     }
    });
    watcher.observe(document.body,{childList:true,subtree:true});
   });
   await original.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   const historicPrint=page.getByRole('dialog',{name:'版单打印标注'});
   await historicPrint.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   await page.waitForFunction(()=>document.body.hasAttribute('data-test-original-print'));
   const printed=JSON.parse((await page.locator('body').getAttribute('data-test-original-print'))!) as {pages:string[];images:{url:string;id?:string;decoded:boolean}[];text:string};
   expect(printed.pages).toEqual(['版单']);
   expect(printed.images.some(image=>image.id===originalImage&&image.decoded)).toBe(true);
   expect(printed.images.some(image=>image.id===newImage||image.url.includes(newImage))).toBe(false);
   expect(printed.text).toContain('TEST S1 原制作说明');
   expect(printed.text).not.toContain('TEST 新修订制作说明');
   await historicPrint.getByRole('button',{name:'关闭',exact:true}).click();
   const download=original.getByRole('link',{name:'下载原附件',exact:true}).first();
   expect(await download.getAttribute('href')).toContain(oldFile+'/download?round=1');
   const downloaded=page.waitForEvent('download');
   await download.click();
   const originalDownload=await downloaded;
   expect(originalDownload.suggestedFilename()).toBe('TEST.png');
   const originalBytes=await readFile((await originalDownload.path())!);
   expect((await sharp(originalBytes).metadata()).format).toBe('png');
   const valid=await page.request.get(base+'/api/digital-production'+oldFile+'?round=1');
   expect(await valid.body()).toEqual(originalBytes);
   const oldPdf=await openFullPdf(original,prior.documentVersion,'TEST40支','TEST42支','development-full-original.pdf');

   expect(await page.locator('.order-document-layout > nav').count()).toBe(0);expect(await page.locator('input[type="file"]').count()).toBe(0);
   for(const name of ['保存草稿','发布开发单','发起实际修改 / 复版'])expect(await page.getByRole('button',{name,exact:true}).count()).toBe(0);
   await page.goBack();await firstOriginal.waitFor();await expect.poll(async()=>Math.abs(await page.evaluate(()=>window.scrollY)-originalTop)).toBeLessThanOrEqual(2);
   expect(new URL(page.url()).searchParams.get('selected')).toBe(own.id);expect(new URL(page.url()).searchParams.get('area')).toBe('records');
   expect(await search.inputValue()).toBe('资料版本 '+prior.documentVersion);
   const storedDirectory=page.getByRole('region',{name:'已保存的开发单'});
   await storedDirectory.getByRole('button',{name:originalFileName,exact:true}).click();
   const preserved=historicPrint.frameLocator('iframe').last();
   await preserved.locator(`[data-print-picture="${originalImage}"] img`).waitFor();
   expect(await preserved.locator(`[data-print-picture="${newImage}"]`).count()).toBe(0);
   expect(await preserved.locator('body').textContent()).toContain('TEST S1 原制作说明');
   expect(await preserved.locator('body').textContent()).not.toContain('TEST 新修订制作说明');
   const savedPath=base+`/api/digital-production/sources/${own.id}/development/print-sheets`;
   const [savedSheet]=(await (await page.request.get(savedPath)).json()).items;
   expect(await (await page.request.get(savedPath+'/'+savedSheet.sheetId)).json()).toMatchObject({snapshot:{document:{materials:[
    expect.objectContaining({materialId:own.materialId,specification:'TEST40支'}),
   ]}}});
   await historicPrint.getByRole('button',{name:'关闭',exact:true}).click();
   const singleDirectory=page.locator('details.designer-order-area:has(> #designer-order-records)');
   await singleDirectory.getByRole('heading',{name:'订单单据',exact:true}).waitFor();
   expect(await singleDirectory.count()).toBe(1);
   expect(await singleDirectory.evaluate(element=>(element as HTMLDetailsElement).open)).toBe(true);
   const stages=singleDirectory.getByRole('tablist',{name:'单据流程节点'});
   expect(await stages.getByRole('tab').allTextContents()).toEqual(['订单','开发','产前','开裁','工艺','生产','回货']);
   await stages.getByRole('tab',{name:'开发',exact:true}).click();
   const originalPattern=page.getByRole('button',{name:'打板执行单',exact:true});
   const relatedResponse=(number:string)=>page.waitForResponse(response=>{
    const url=new URL(response.url());
    return url.pathname==='/api/pattern-room/related-orders'&&url.searchParams.get('sourceId')===own.id&&(url.searchParams.get('page')??'1')===number;
   });
   const firstRelated=relatedResponse('1'),secondRelated=relatedResponse('2');
   await originalPattern.click();
   const [related,nextRelated]=await Promise.all([firstRelated,secondRelated]);
   expect(related.status(),await related.text()).toBe(200);
   expect(nextRelated.status(),await nextRelated.text()).toBe(200);
   const firstDirectory=await related.json(),secondDirectory=await nextRelated.json();
   expect(firstDirectory.nextPage).toBe(2);
   expect(secondDirectory.nextPage).toBeNull();
   const visibleIds=[...firstDirectory.items,...secondDirectory.items].map(item=>item.orderId).sort();
   expect(visibleIds).toEqual([link.order_id,...linkedMisc.map(item=>item.orderId)].sort());
   const patternLink=page.locator(`a[href*="/ui/pattern-room/orders/${link.order_id}"][href*="readOnly=history"]`);
   await patternLink.waitFor();
   expect(new URL((await patternLink.getAttribute('href'))!,page.url()).searchParams.get('round')).toBe(adopted.currentRoundId);
   await patternLink.click();await page.getByText('历史记录 · 只读',{exact:true}).waitFor();
   await page.getByText(adopted.note!,{exact:false}).first().waitFor();
   await page.goBack();await patternLink.waitFor();
   expect(new URL(page.url()).searchParams.get('originalCategory')).toBe('pattern');
   expect(new URL(page.url()).searchParams.get('development')).toBe(own.id);
   await page.getByRole('button',{name:'关联打板杂事单',exact:true}).click();
   const secondPageMisc=linkedMisc.find(item=>secondDirectory.items.some(entry=>entry.orderId===item.orderId))!;
   const miscLink=page.locator(`a[href*="/ui/pattern-room/orders/${secondPageMisc.orderId}"][href*="readOnly=history"]`);
   await miscLink.waitFor();
   expect(await page.locator(`a[href*="/ui/pattern-room/orders/${unrelatedMisc.orderId}"]`).count()).toBe(0);
   expect(new URL((await miscLink.getAttribute('href'))!,page.url()).searchParams.get('round')).toBe(secondPageMisc.currentRoundId);
   await miscLink.click();await page.getByText('历史记录 · 只读',{exact:true}).waitFor();
   await expect.poll(()=>page.locator('.page-heading h1').innerText()).toContain(secondPageMisc.taskName!);
   await page.getByText(`备注：${secondPageMisc.note}`,{exact:true}).waitFor();
   await page.getByRole('link',{name:'返回来源列表',exact:true}).click();await miscLink.waitFor();
   expect(new URL(page.url()).searchParams.get('originalCategory')).toBe('misc');
   expect(new URL(page.url()).searchParams.get('selected')).toBe(own.id);
   await singleDirectory.getByRole('button',{name:'查看更多 ›',exact:true}).click();
   const directoryChooser=page.getByRole('dialog',{name:'全部相关单据',exact:true});
   await directoryChooser.getByLabel('搜索单据类别',{exact:true}).fill('开发原单');
   await directoryChooser.getByRole('button',{name:'开发原单与轮次',exact:true}).click();
   await directoryChooser.waitFor({state:'hidden'});
   expect(new URL(page.url()).searchParams.get('originalCategory')).toBe('development');
   expect(await search.inputValue()).toBe('资料版本 '+prior.documentVersion);
   await firstOriginal.click();await original.waitFor();
   const width=await original.boundingBox();await page.getByRole('button',{name:'切换单据',exact:true}).click();const chooser=page.getByRole('dialog',{name:'切换单据',exact:true});await chooser.waitFor();
   await chooser.getByRole('button',{name:`开发单 · 第1轮 · 资料版本 ${current.version} · 已发布`,exact:true}).waitFor();
   expect((await original.boundingBox())?.width).toBe(width?.width);await page.keyboard.press('Escape');await chooser.waitFor({state:'hidden'});
   expect(await page.getByRole('button',{name:'切换单据',exact:true}).evaluate(element=>element===document.activeElement)).toBe(true);
   await page.getByRole('button',{name:'切换单据',exact:true}).click();await chooser.getByLabel('搜索原单与版本',{exact:true}).fill('资料版本 '+current.version);
   await expect.poll(()=>chooser.getByRole('button',{name:/开发单 · 第1轮/}).count()).toBe(1);
   await chooser.getByRole('button',{name:`开发单 · 第1轮 · 资料版本 ${current.version} · 已发布`,exact:true}).click();await chooser.waitFor({state:'hidden'});
   await expect.poll(()=>page.locator(`#development-${own.materialId}-specification`).textContent()).toBe('TEST42支');
   expect(await page.locator('.dx-doc-status').textContent()).toContain('资料版本 '+current.version);
   expect(await original.locator(`img[src*="/versions/${current.version}/attachments/${newImage}"]`).count()).toBeGreaterThan(0);expect(await original.locator(`img[src*="${originalImage}"]`).count()).toBe(0);
   await original.getByRole('button',{name:'打印/保存开发版 PDF',exact:true}).click();
   await historicPrint.frameLocator('iframe').last().locator(`[data-print-picture="${newImage}"] img`).waitFor();
   expect(await historicPrint.frameLocator('iframe').last().locator('[data-print-mark]').count()).toBe(0);
   await historicPrint.getByRole('button',{name:'关闭',exact:true}).click();
   const correctedPdf=await openFullPdf(original,current.version,'TEST42支','TEST40支','development-full-amendment.pdf');
   expect(correctedPdf.equals(oldPdf)).toBe(false);
   await page.goBack();await expect.poll(()=>page.locator(`#development-${own.materialId}-specification`).textContent()).toBe('TEST40支');
   expect((await native.get(designer,link.order_id)).note).toBe(adopted.note);expect((await native.get(designer,link.order_id)).attachments).toEqual(adopted.attachments);
   const currentUrl=new URL(page.url()),returnTo=currentUrl.pathname+currentUrl.search;
   const priorReads=reads.length;
   const legacyReply=page.waitForResponse(response=>new URL(response.url()).pathname===`/api/pattern-room/orders/${legacy.orderId}`&&response.request().method()==='GET');
   await page.goto(base+`/ui/pattern-room/orders/${legacy.orderId}?${new URLSearchParams({round:legacy.currentRoundId,readOnly:'history',returnTo})}`);
   const legacyResponse=await legacyReply;expect(legacyResponse.status()).toBe(200);expect(await legacyResponse.json()).toMatchObject({orderId:legacy.orderId,currentRoundId:legacy.currentRoundId});
   await expect.poll(()=>page.locator('.page-heading h1').innerText()).toContain(legacy.styleNo);await page.getByText(legacy.note!,{exact:false}).first().waitFor();
   expect(await page.getByText('TEST 新修订制作说明',{exact:false}).count()).toBe(0);
   const pdfReply=page.waitForResponse(response=>response.url().includes('/pattern-room/attachments/'+legacyPdfId+'/download')&&response.request().method()==='GET');
   await page.getByRole('button',{name:'预览 TEST-legacy-original.pdf',exact:true}).click();expect((await pdfReply).status()).toBe(302);
   const response=await context.request.get(base+'/api/pattern-room/attachments/'+legacyPdfId+'/download?mode=preview');expect(response.headers()['content-type']).toContain('application/pdf');expect(createHash('sha256').update(await response.body()).digest('hex')).toBe(pdfHash);
   const preview=page.getByRole('dialog',{name:'制作资料预览',exact:true});expect(await preview.locator('iframe[title="TEST-legacy-original.pdf"]').count()).toBe(1);await preview.getByRole('button',{name:'关闭',exact:true}).click();
   expect(reads.slice(priorReads).some(path=>path.includes('/technical/')||path.includes('.plt'))).toBe(false);expect((await native.get(designer,legacy.orderId)).attachments.map(file=>file.attachmentId)).toEqual([legacyPdfId]);
   expect(await page.locator('input[type="file"]').count()).toBe(0);expect(await page.getByRole('button',{name:'更新任务资料',exact:true}).count()).toBe(0);
   await page.getByRole('link',{name:'返回来源列表',exact:true}).click();await original.waitFor();expect(new URL(page.url()).searchParams.get('development')).toBe(own.id);expect(new URL(page.url()).searchParams.get('developmentDocumentVersion')).toBe(String(prior.documentVersion));
   await page.getByRole('button',{name:'返回来源',exact:true}).click();await firstOriginal.waitFor();expect(new URL(page.url()).searchParams.get('selected')).toBe(own.id);expect(new URL(page.url()).searchParams.get('area')).toBe('records');
   await open(current.version+100);await page.getByRole('alert').filter({hasText:'原记录不存在或当前不可见'}).waitFor();expect(await original.count()).toBe(0);
   expect(writes).toEqual([]);expect((await forms.read(designer,own.id)).version).toBe(current.version);
   expect((await f.db.query('SELECT to_jsonb(d) AS value FROM digital_development_documents d WHERE source_id=$1',[own.id])).rows).toEqual(snapshot.rows);
  }catch(error){await writeFile(join(evidence,'original-reader-failure.json'),JSON.stringify({url:page.url(),body:await page.locator('body').innerText(),position:await page.evaluate(()=>({actual:window.scrollY,departed:(window as unknown as {testOriginalDepartureTop?:number}).testOriginalDepartureTop,history:window.history.state})),reads,writes},null,2));throw error;}
  finally{closedReaderSessions.add(readerSession);await context.close();while(active.size)await Promise.allSettled([...active]);readerRequests.delete(readerSession);}
 });
 it("keeps native GET and QR scoped to this source and revalidates the same session after real role revocation or disabling",async()=>{
  const root=await get('root',path(sourceId));expect(root.statusCode).toBe(200);
  expect(root.json()).toMatchObject({qrAvailable:true,canDispatch:true,sheet:{sourceId,status:'published',roundNumber:1},fixedCutting:{valid:true},materialReadiness:[{available:true,verified:true}]});
  const draft=await get('root',path(draftId));expect(draft.statusCode).toBe(200);expect(draft.json()).toMatchObject({sheet:{status:'draft'},dispatch:null,tasks:[]});
  const worker=await get('pattern-room-worker',path(sourceId));expect(worker.statusCode).toBe(200);expect(worker.json().canDispatch).toBe(false);expect(worker.json().tasks.some((t:{taskId:string})=>t.taskId===paperId)).toBe(true);expect(worker.json().tasks.some((t:{taskKind:string})=>t.taskKind==='development_materials')).toBe(false);
  expect((await get('pattern-room-worker',path(foreignSourceId))).statusCode).toBe(404);
  for(const role of ['pattern-room-supervisor','development-clerk'])expect((await get(role,path(sourceId))).statusCode).toBe(200);
  const qr=await get('pattern-room-worker',path(sourceId)+`/tasks/${paperId}/qr`);expect(qr.statusCode).toBe(200);expect(qr.headers['content-type']).toContain('image/png');expect(qr.rawPayload.length).toBeGreaterThan(100);
  expect((await get('root',path(sourceId)+`/tasks/${foreignTaskId}/qr`)).statusCode).toBe(404);
  const token=tokens.get('pattern-room-worker'),assignment=(await f.db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='pattern_room_worker' AND revoked_at IS NULL",[f.people['pattern-room-worker']!.actorId])).rows[0]!;
  await f.access.revokeRole(f.root,assignment.assignment_id,'TEST S1 same-session role revocation');
  expect([401,403,404]).toContain((await get('pattern-room-worker',path(sourceId))).statusCode);expect(tokens.get('pattern-room-worker')).toBe(token);
  await employeeAccess.disableAccess(f.root,f.people['worker-a']!.actorId,'TEST S1 native Root disable');
  expect((await get('worker-a',path(sourceId))).statusCode).toBe(401);
  expect((await get('root',path(sourceId))).statusCode).toBe(200);
  await f.access.assignRole(f.root,{userId:f.people['pattern-room-worker']!.actorId,roleCode:'pattern_room_worker',reason:'TEST restore native assignment for the independent page case'});
 });
 it("renders original development documents, material facts and technical panel while retaining unsubmitted input across tabs",async()=>{
  const context=await browser.newContext({viewport:{width:1165,height:1003}});await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);const page=await context.newPage(),errors:string[]=[];page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));await context.route('**/*',route=>{const url=new URL(route.request().url());return url.origin===base||['data:','blob:'].includes(url.protocol)?route.continue():route.abort();});
  try{
   const ready=page.waitForResponse(response=>response.url().endsWith('/api'+path(sourceId))&&response.status()===200);
   await page.goto(base+`/ui/digital-production?task=${paperId}&taskView=handle`);await ready;
   await page.getByLabel('开发工序工作台',{exact:true}).waitFor();await page.getByText('TEST S1 原制作说明',{exact:true}).waitFor();
   await page.getByText('本轮技术资料与异常处理',{exact:true}).click();const technical=page.getByLabel('开发周期与技术依据',{exact:true});await technical.waitFor();
   await technical.getByLabel('原因',{exact:true}).fill('TEST S1 尚未提交的技术原因');
   await page.getByRole('button',{name:'本单资料',exact:true}).click();await page.getByRole('button',{name:'开发单',exact:true}).click();await page.locator('.order-document-container').waitFor();
   await page.getByRole('button',{name:'面辅料与检测报告',exact:true}).click();await page.locator('.order-document-container').getByText('TEST棉布',{exact:false}).first().waitFor();
   await page.locator('.order-document-container').getByRole('heading',{name:'面辅料与检测报告',exact:true}).waitFor();
   await page.locator('.order-document-container').getByText('主布 · 主布 · TEST40支 · 发布时已有实物',{exact:false}).waitFor();
   await page.screenshot({path:join(evidence,'development-materials-1165.png'),fullPage:true});
   await page.getByRole('button',{name:'当前办理',exact:true}).click();await technical.waitFor({state:'visible'});expect(await technical.getByLabel('原因',{exact:true}).inputValue()).toBe('TEST S1 尚未提交的技术原因');
   expect(errors).toEqual([]);await page.screenshot({path:join(evidence,'development-technical-1165.png'),fullPage:true});
  }catch(error){await page.screenshot({path:join(evidence,'failure.png'),fullPage:true});await writeFile(join(evidence,'failure-body.txt'),await page.locator('body').innerText());throw error;}finally{await context.close();}
 });
 it('clears only acknowledged paper and sewing uploads after native completion, retaining the real unsaved guard',async()=>{
  // The preceding authorization case deliberately revokes the old session's
  // role. Use a fresh native login after its audited role restoration.
  tokens.set('pattern-room-worker',await loginRole('pattern-room-worker'));
  const context=await browser.newContext({viewport:{width:1165,height:1003}});await context.addCookies([{name:'dx_rework_session',value:tokens.get('pattern-room-worker')!,url:base}]);const page=await context.newPage();page.setDefaultTimeout(12000);
  let artifactAttempt=0;
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin===base&&request.method()==='POST'&&url.pathname.endsWith('/technical/artifacts')){
    artifactAttempt++;
    if(artifactAttempt===1)return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:{message:'TEST临时拒绝，原输入保留'}})});
    if(artifactAttempt===2){expect((await route.fetch()).status()).toBe(200);return route.abort('failed');}
   }
   if(url.origin===base||['data:','blob:'].includes(url.protocol))return route.continue();
   if(url.origin!=='https://private.example.test'||request.method()!=='POST')return route.abort();
   // Only the private object store is synthetic; intent, finalization, source
   // access, technical versions and completion use the original authenticated API.
   const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
   const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
   expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);expect(sha256).toBe(form.get('x-oss-meta-sha256'));
   await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
  });
  const leavingBlocked=()=>page.evaluate(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;});
  try{
   const allowed=await get('pattern-room-worker',path(uploadSourceId));expect(allowed.statusCode,allowed.body).toBe(200);
   expect(allowed.json().tasks.find((task:{taskId:string})=>task.taskId===uploadPaperId)).toMatchObject({state:'ready',canExecute:true});
   await page.goto(base+`/ui/digital-production?task=${uploadPaperId}&taskView=handle`);await page.getByRole('heading',{name:'纸样三件套',exact:true}).waitFor();
   await page.getByLabel('选择PLT文件',{exact:true}).setInputFiles({name:'TEST-acknowledged-paper.plt',mimeType:'application/octet-stream',buffer:Buffer.from('IN;SP1;PU0,0;PD100,100;SP0;')});
   await expect.poll(()=>page.locator('.task-workbench-sample footer').innerText()).toContain('附件已上传，尚未随本次办理提交');expect(await leavingBlocked()).toBe(true);
   await page.getByLabel('第1项用量单位',{exact:true}).fill('米');await page.getByLabel('第1项单件用量',{exact:true}).fill('1.5');
   await page.getByLabel('尺码列（逗号或顿号分隔）',{exact:true}).fill('M');await page.getByLabel('基码',{exact:true}).selectOption('M');
   await page.getByRole('button',{name:'添加测量部位',exact:true}).click();await page.getByLabel('第1部位名称',{exact:true}).fill('胸围');await page.getByLabel('胸围 M',{exact:true}).fill('48');
   const rejected=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/technical/artifacts'));
   await page.getByRole('button',{name:'发布技术成果',exact:true}).click();expect((await rejected).status()).toBe(409);
   await page.getByRole('alert').filter({hasText:'TEST临时拒绝'}).waitFor();expect(await leavingBlocked()).toBe(true);expect(await page.getByText('已上传，尚未保存引用',{exact:false}).count()).toBe(1);
   await page.getByRole('button',{name:'发布技术成果',exact:true}).click();await page.getByRole('alert').filter({hasText:'尚未确认本次提交是否成功'}).waitFor();
   expect(await leavingBlocked()).toBe(true);expect(await page.getByText('已上传，尚未保存引用',{exact:false}).count()).toBe(1);
   const published=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/technical/artifacts'));
   await page.getByRole('button',{name:'重新读取办理状态',exact:true}).click();expect((await published).status()).toBe(200);
   await expect.poll(()=>page.locator('.task-workbench-sample footer').innerText()).not.toContain('尚未');
   await expect.poll(leavingBlocked).toBe(false);
   const complete=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/complete'));
   await page.getByRole('button',{name:'纸样完成，交给下一位',exact:true}).click();expect((await complete).status()).toBe(200);
   await expect.poll(()=>page.locator('.task-workbench-sample footer').innerText()).toContain('已完成');await expect.poll(leavingBlocked).toBe(false);
   const saved=await execution.read(f.people['pattern-room-worker']!,uploadSourceId),artifact=saved.technical!.artifacts.find(row=>row.status==='published')!;
   expect(saved.tasks.find(task=>task.taskId===uploadPaperId)?.state).toBe('completed');expect(artifact.body.pltAttachmentIds).toHaveLength(1);expect(artifact.body.consumptionRows[0]?.consumption).toBe('1.5');
   const original=(await f.db.query('SELECT status,object_key FROM attachments WHERE attachment_id=$1',[artifact.body.pltAttachmentIds[0]])).rows[0]!;
   expect(original.status).toBe('ready');expect(f.storage.objectBytes.has(original.object_key)).toBe(true);expect(f.storage.deleted).not.toContain(original.object_key);
   expect(saved.technical!.artifacts).toHaveLength(1);expect(artifactAttempt).toBe(3);
   await page.screenshot({path:join(evidence,'acknowledged-paper-1165.png'),fullPage:true});
   const cutting=saved.tasks.find(task=>task.taskKind==='development_cutting')!;
   await execution.complete(f.root,uploadSourceId,{taskId:cutting.taskId,note:'TEST original actual cutting predecessor',attachmentIds:[]},randomUUID());
   const sewing=(await execution.read(f.people['pattern-room-worker']!,uploadSourceId)).tasks.find(task=>task.taskKind==='development_sewing')!;
   expect(sewing).toMatchObject({state:'ready',canExecute:true});
   await page.goto(base+`/ui/digital-production?task=${sewing.taskId}&taskView=handle`);await page.getByRole('button',{name:'本单资料 · 车板成果上传',exact:true}).click();
   const photo=await sharp({create:{width:2,height:2,channels:3,background:'white'}}).png().toBuffer();
   await page.getByLabel('车板成果',{exact:true}).setInputFiles({name:'TEST-acknowledged-sewing.png',mimeType:'image/png',buffer:photo});
   await page.getByText('已上传，尚未保存引用',{exact:false}).waitFor();await page.getByRole('button',{name:'当前办理',exact:true}).click();
   await expect.poll(()=>page.locator('.task-workbench-sample footer').innerText()).toContain('附件已上传，尚未随本次办理提交');expect(await leavingBlocked()).toBe(true);
   const sewn=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/route'));
   await page.getByRole('button',{name:'车板完成，交给下一位',exact:true}).click();expect((await sewn).status()).toBe(200);
   await expect.poll(()=>page.locator('.task-workbench-sample footer').innerText()).toContain('已完成');await expect.poll(leavingBlocked).toBe(false);
   expect((await execution.read(f.root,uploadSourceId)).tasks.find(task=>task.taskId===sewing.taskId)?.state).toBe('completed');
   const author=await browser.newContext({viewport:{width:1165,height:747}});
   try{
    await author.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
    const source=await author.newPage();source.setDefaultTimeout(12000);
    const technicalHistory:string[]=[];
    source.on('request',request=>{
     const url=new URL(request.url());
     if(url.pathname===`/api/digital-production/sources/${uploadSourceId}/execution/technical/history`&&url.searchParams.get('kind')==='artifacts'){
      technicalHistory.push(url.searchParams.get('version')??'directory');
     }
    });
    await source.goto(base+'/ui/digital-production?'+new URLSearchParams({workspace:'designer',section:'workspace',development:uploadSourceId,
     area:'records',originalStage:'development',originalCategory:'development_plt'}));
    const directory=source.getByLabel('按阶段读取原单据',{exact:true});
    const href=directory.locator(`a[href*="originalTechnicalId=${artifact.artifactSetId}"]`);
    const loadedFile=directory.getByRole('link',{name:'PLT纸样原件 1',exact:true});
    await loadedFile.waitFor();
    expect(await loadedFile.getAttribute('href')).toContain(artifact.body.pltAttachmentIds[0]);
    expect(technicalHistory).toEqual(['directory',String(artifact.version)]);
    await directory.getByRole('button',{name:'尺寸表',exact:true}).click();
    await href.waitFor();
    expect(technicalHistory).toEqual(['directory',String(artifact.version)]);
    await directory.getByRole('button',{name:'纸样PLT',exact:true}).click();
    await loadedFile.waitFor();
    expect(technicalHistory).toEqual(['directory',String(artifact.version)]);
    await Promise.all([source.waitForURL(target=>target.searchParams.get('originalTechnicalId')===artifact.artifactSetId),href.click()]);
    const target=new URL(source.url());
    expect(target.searchParams.get('originalTechnicalVersion')).toBe(String(artifact.version));
    await source.getByRole('heading',{name:`原技术成果 · 第 1 轮 v${artifact.version} · 只读`,exact:true}).waitFor();
    const original=source.getByRole('link',{name:'PLT纸样原件 1',exact:true});
    expect(await original.getAttribute('href')).toContain(artifact.body.pltAttachmentIds[0]);
    await source.getByText('1.5 米',{exact:true}).waitFor();
    await source.getByText('胸围',{exact:true}).waitFor();
    expect(await source.getByRole('button',{name:'发布技术成果',exact:true}).count()).toBe(0);
    await source.getByRole('button',{name:'返回来源',exact:true}).click();await href.waitFor();
    expect(new URL(source.url()).searchParams.get('originalCategory')).toBe('development_plt');
    target.searchParams.set('originalTechnicalId',randomUUID());await source.goto(target.href);
    await source.getByRole('alert').filter({hasText:'找不到所选技术历史版本'}).waitFor();
    expect(await original.count()).toBe(0);
   }finally{await author.close();}
   await page.screenshot({path:join(evidence,'acknowledged-sewing-1165.png'),fullPage:true});
  }catch(error){await page.screenshot({path:join(evidence,'upload-state-failure.png'),fullPage:true});await writeFile(join(evidence,'upload-state-failure.txt'),await page.locator('body').innerText());throw error;}finally{await context.close();}
 });
 it('settles failed external-paper previews only after the original receipt and a fresh completed task, preserving uncertain submissions',async()=>{
  const context=await browser.newContext({viewport:{width:1165,height:1003}});await context.addCookies([{name:'dx_rework_session',value:tokens.get('pattern-room-supervisor')!,url:base}]);const page=await context.newPage();page.setDefaultTimeout(12000);
  let attempts=0,failNextRead=false,holdFinalPeople=false;const commands:Array<{key:string|undefined;body:unknown}>=[];
  let releaseFinalPeople!:()=>void,finalPeopleRequested!:()=>void;
  const finalPeopleHold=new Promise<void>(done=>{releaseFinalPeople=done;}),finalPeopleStarted=new Promise<void>(done=>{finalPeopleRequested=done;});
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(holdFinalPeople&&url.origin===base&&request.method()==='GET'&&url.pathname==='/api/digital-production/access/candidates'){
    finalPeopleRequested();await finalPeopleHold;return route.continue();
   }
   if(url.origin===base&&request.method()==='GET'&&url.pathname==='/api'+path(externalSourceId)&&failNextRead){failNextRead=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'TEST fresh execution read unavailable'}})});}
   if(url.origin===base&&request.method()==='POST'&&url.pathname==='/api'+path(externalSourceId)+'/external-pattern'){
    attempts++;commands.push({key:request.headers()['idempotency-key'],body:request.postDataJSON()});
    if(attempts===1)return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:{message:'TEST临时拒收，原附件保留'}})});
    if(attempts===2){expect((await route.fetch()).status()).toBe(200);return route.abort('failed');}
    if(attempts===3)failNextRead=true;
   }
   if(url.origin===base||['data:','blob:'].includes(url.protocol))return route.continue();
   if(url.origin!=='https://private.example.test'||request.method()!=='POST')return route.abort();
   // Only object storage transport and explicitly named failures are synthetic.
   // All successful intents, finalization, receipt, replay and reads use native services.
   const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
   const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
   expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);expect(sha256).toBe(form.get('x-oss-meta-sha256'));
   await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
  });
  const leavingBlocked=()=>page.evaluate(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;});
  try{
   await page.goto(base+`/ui/digital-production?task=${externalTaskId}&taskView=handle`);
   const upload=page.getByLabel('收到的纸样附件',{exact:true});await upload.waitFor();
   await upload.setInputFiles({name:'TEST-remove-rejected.plt',mimeType:'application/octet-stream',buffer:Buffer.from('IN;SP0;')});
   const remove=page.getByRole('button',{name:'移除失败附件 TEST-remove-rejected.plt',exact:true});await remove.waitFor();
   await remove.scrollIntoViewIfNeeded();await page.screenshot({path:join(evidence,'failed-external-paper-1165.png'),fullPage:true});
   await remove.click();await remove.waitFor({state:'detached'});expect(await page.getByRole('alert').count()).toBe(0);await expect.poll(leavingBlocked).toBe(false);
   const note=page.getByLabel('备注',{exact:true});await note.fill('TEST真实收到说明尚未提交');
   await upload.setInputFiles({name:'TEST-note-rejected.plt',mimeType:'application/octet-stream',buffer:Buffer.from('IN;SP0;')});
   const noteFailure=page.getByRole('button',{name:'移除失败附件 TEST-note-rejected.plt',exact:true});await noteFailure.waitFor();await noteFailure.click();await noteFailure.waitFor({state:'detached'});
   expect(await note.inputValue()).toBe('TEST真实收到说明尚未提交');expect(await leavingBlocked()).toBe(true);
   await upload.setInputFiles({name:'TEST-original-rejected.plt',mimeType:'application/octet-stream',buffer:Buffer.from('IN;SP0;')});
   await page.getByRole('button',{name:'移除失败附件 TEST-original-rejected.plt',exact:true}).waitFor();
   const png=await sharp({create:{width:2,height:2,channels:3,background:'white'}}).png().toBuffer();
   await upload.setInputFiles({name:'TEST-received-paper.png',mimeType:'image/png',buffer:png});
   await page.getByText('已上传，尚未保存引用',{exact:false}).waitFor();expect(await leavingBlocked()).toBe(true);
   const rejected=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/external-pattern'));
   await page.getByRole('button',{name:'记录已收到',exact:true}).click();expect((await rejected).status()).toBe(409);
   await page.getByRole('alert').filter({hasText:'TEST临时拒收'}).waitFor();expect(await page.getByText('已上传，尚未保存引用',{exact:false}).count()).toBe(1);
   await page.getByRole('button',{name:'移除失败附件 TEST-original-rejected.plt',exact:true}).waitFor();
   expect((await execution.read(f.root,externalSourceId)).externalPatterns.find(row=>row.requestId===externalRequestId)?.receivedAt).toBeNull();
   await page.getByRole('button',{name:'记录已收到',exact:true}).click();await page.getByRole('alert').filter({hasText:'尚未确认本次提交是否成功'}).waitFor();
   expect(await leavingBlocked()).toBe(true);expect(await page.getByText('已上传，尚未保存引用',{exact:false}).count()).toBe(1);
   const committed=await execution.read(f.root,externalSourceId);expect(committed.tasks.find(task=>task.taskId===externalTaskId)?.state).toBe('completed');
   // A later local failure is not part of the original submitted snapshot.
   await upload.setInputFiles({name:'TEST-later-rejected.plt',mimeType:'application/octet-stream',buffer:Buffer.from('IN;SP0;')});
   await page.getByRole('button',{name:'移除失败附件 TEST-later-rejected.plt',exact:true}).waitFor();
   await page.getByRole('button',{name:'重新读取办理状态',exact:true}).click();
   await page.getByRole('alert').filter({hasText:'本次办理已提交，但最新资料暂未读取到'}).waitFor();
   expect(await page.getByRole('button',{name:'移除失败附件 TEST-original-rejected.plt',exact:true}).count()).toBe(1);expect(await leavingBlocked()).toBe(true);
   holdFinalPeople=true;await page.getByRole('button',{name:'重新读取办理状态',exact:true}).click();
   await finalPeopleStarted;
   await page.getByText('本任务已完成',{exact:true}).waitFor();
   // Native task state renders before the original candidate read finishes.
   // Keep that read pending to prove completion feedback has not settled yet.
   const originalFailure=page.getByRole('button',{name:'移除失败附件 TEST-original-rejected.plt',exact:true});
   expect(await originalFailure.count()).toBe(1);expect(await page.getByRole('button',{name:'重新读取办理状态',exact:true}).isDisabled()).toBe(true);
   releaseFinalPeople();await originalFailure.waitFor({state:'detached'});
   expect(await page.getByRole('button',{name:'移除失败附件 TEST-original-rejected.plt',exact:true}).count()).toBe(0);
   const later=page.getByRole('button',{name:'移除失败附件 TEST-later-rejected.plt',exact:true});await later.waitFor();expect(await leavingBlocked()).toBe(true);
   await later.click();await later.waitFor({state:'detached'});await expect.poll(()=>page.locator('.task-workbench-sample footer').innerText()).toContain('已提交');await expect.poll(leavingBlocked).toBe(false);expect(attempts).toBe(3);
   expect(commands[1]!.key).toBeTruthy();expect(commands[2]).toEqual(commands[1]);
   const final=await execution.read(f.root,externalSourceId),record=final.externalPatterns.find(row=>row.requestId===externalRequestId)!;
   expect(record.receivedAt).toBeTruthy();expect(record.attachmentIds).toHaveLength(1);expect(final.externalPatterns).toHaveLength(1);
   const original=(await f.db.query('SELECT status,object_key FROM attachments WHERE attachment_id=$1',[record.attachmentIds[0]])).rows[0]!;
   expect(original.status).toBe('ready');expect(f.storage.objectBytes.has(original.object_key)).toBe(true);expect(f.storage.deleted).not.toContain(original.object_key);
   await page.setViewportSize({width:390,height:844});await page.screenshot({path:join(evidence,'completed-external-paper-390.png'),fullPage:true});
  }catch(error){await page.screenshot({path:join(evidence,'failed-preview-regression.png'),fullPage:true});await writeFile(join(evidence,'failed-preview-regression.txt'),await page.locator('body').innerText());await writeFile(join(evidence,'failed-preview-error.txt'),String(error));throw error;}finally{releaseFinalPeople();await context.close();}
 });
 it('R08 shows the designer the single-piece quantity and no review promise on original shipping',async()=>{
  const ctx=await browser.newContext({viewport:{width:1165,height:840}});
  try{
   await ctx.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(8000);
   await page.goto(base+'/ui/digital-production?workspace=designer&section=workspace&development='+commentSourceId);
   const panel=page.getByRole('region',{name:'订单生产信息增减',exact:true});
   await panel.locator('summary').first().click();
   await panel.getByText('新增面料',{exact:true}).click();
   expect.soft(await panel.innerText()).toContain('按单价和单件用量计算，不用采购总量');
   await page.goto(base+`/ui/digital-production?task=${commentShippingId}&taskView=handle`);
   await page.getByText('登记实际客户样板确认',{exact:true}).click();
   await page.getByText('客户评语与最终批复',{exact:true}).click();
   const kind=page.getByLabel('反馈性质',{exact:true});
   await kind.selectOption('final');
   expect(await kind.locator('option:checked').innerText()).toBe('本轮最终评语 / 批复');
   expect(await kind.inputValue()).toBe('final');
  }finally{await ctx.close();}
 });
 it('captures and supplements the original customer approval date in the authenticated App without creating another review',async()=>{
  const context=await browser.newContext({viewport:{width:1165,height:1003}});await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);const page=await context.newPage();page.setDefaultTimeout(12000);
  try{
   await page.goto(base+`/ui/digital-production?task=${commentShippingId}&taskView=handle`);
   await page.getByText('登记实际客户样板确认',{exact:true}).click();
   await page.getByText('客户评语与最终批复',{exact:true}).click();
   await page.getByLabel('反馈性质',{exact:true}).selectOption('final');
   expect(await page.getByLabel('客户实际反馈时间',{exact:true}).inputValue()).toBe('unknown');
   await page.getByLabel('评语原意',{exact:true}).fill('TEST original customer approval without an invented time');
   await page.getByLabel('确认依据与原记录位置',{exact:true}).fill('TEST original message location');
   const save=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/technical/comments'));
   await page.getByRole('button',{name:'保存客户评语',exact:true}).click();expect((await save).status()).toBe(200);
   const form=page.getByRole('form',{name:'补充客户批复时间第1版',exact:true});await form.waitFor();
   const before=(await f.db.query('SELECT * FROM digital_development_size_review_requests WHERE source_id=$1',[commentSourceId])).rows;expect(before).toHaveLength(0);
   await form.getByLabel('客户实际反馈日期',{exact:true}).fill('2026-11-09');
   await form.getByLabel('批复时间依据',{exact:true}).fill('TEST dated customer message, actual date only');
   const supplement=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/technical/comment-time'));
   await form.getByRole('button',{name:'保存批复时间',exact:true}).click();expect((await supplement).status()).toBe(200);
   await form.waitFor({state:'detached'});await page.getByText('第1版客户批复 · 实际发生：2026-11-09',{exact:false}).waitFor();
   expect((await f.db.query('SELECT * FROM digital_development_size_review_requests WHERE source_id=$1',[commentSourceId])).rows).toEqual(before);
   const facts=(await f.db.query('SELECT precision,occurred_at,occurred_date::text AS date FROM digital_development_comment_times WHERE source_id=$1',[commentSourceId])).rows;expect(facts).toEqual([{precision:'date',occurred_at:null,date:'2026-11-09'}]);
   await page.screenshot({path:join(evidence,'customer-approval-time-1165.png'),fullPage:true});
   const designer=await browser.newContext({viewport:{width:390,height:747}});
   try{
    await designer.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
    const workbench=await designer.newPage(),writes:string[]=[];
    workbench.on('request',request=>{
     if(request.method()!=='GET'&&new URL(request.url()).pathname.includes('/technical/comment'))
      writes.push(request.method());
    });
    await workbench.goto(base+`/ui/digital-production?workspace=designer&section=workspace&development=${commentSourceId}&area=customer`);
    const feedback=workbench.getByRole('region',{name:'客户意见',exact:true});
    await feedback.getByText('TEST original customer approval without an invented time',{exact:true}).waitFor();
    expect(await feedback.getByText(/实际发生：2026-11-09/).isVisible()).toBe(true);
    await feedback.getByRole('button',{name:'写评语…',exact:true}).click();
    expect(await feedback.getByRole('textbox',{name:'评语原意',exact:true}).isVisible()).toBe(true);
    expect(await workbench.getByText('录客户意见',{exact:true}).count()).toBe(0);
    expect(await workbench.getByText('客户评语与最终批复',{exact:true}).count()).toBe(0);
    expect(writes).toEqual([]);
    expect(await feedback.getByLabel('反馈性质',{exact:true}).count()).toBe(0);
    expect(await feedback.getByLabel('确认依据与原记录位置',{exact:true}).count()).toBe(0);
    expect(await feedback.getByLabel('客户实际反馈时间',{exact:true}).count()).toBe(0);
    const feedbackInput=feedback.getByRole('textbox',{name:'评语原意',exact:true});
    const commentPath=`/sources/${commentSourceId}/execution`;
    let breakRead=false,hasBrokenRead=false;
    await workbench.route(url=>url.pathname.endsWith(commentPath),async route=>{
     if(route.request().method()==='GET'&&breakRead&&!hasBrokenRead){
      hasBrokenRead=true;await route.fulfill({status:502,contentType:'application/json',body:'{}'});
     }else await route.continue();
    });
    const ordinaryText='TEST 本轮普通意见，不触发尺寸复核';
    await feedbackInput.fill(ordinaryText);breakRead=true;
    await feedback.getByRole('button',{name:'保存评语',exact:true}).click();
    const reload=workbench.getByRole('button',{name:'重试读取客户意见',exact:true});
    await reload.waitFor();expect(await feedbackInput.inputValue()).toBe(ordinaryText);expect(hasBrokenRead).toBe(true);
    expect(writes).toEqual(['POST']);
    const readComments=()=>f.db.query(`SELECT version,is_final,decision,text_value,occurred_at,recorded_at
      FROM digital_development_final_comments WHERE source_id=$1 ORDER BY version`,[commentSourceId]);
    const intermediate=(await readComments()).rows;expect(intermediate).toHaveLength(2);
    expect(intermediate[1]).toMatchObject({version:2,is_final:false,decision:'noted',text_value:ordinaryText,occurred_at:null,recorded_at:expect.any(Date)});
    expect((await f.db.query('SELECT * FROM digital_development_size_review_requests WHERE source_id=$1',[commentSourceId])).rows).toEqual(before);
    await reload.click();await feedback.getByText(ordinaryText,{exact:true}).waitFor();
    await feedback.getByRole('status').getByText('评语已保存',{exact:true}).waitFor();
    await feedbackInput.waitFor({state:'hidden'});expect(writes).toEqual(['POST']);

    const finalText='TEST 本轮最终批复，客户确实要求修改';
    await feedback.getByRole('button',{name:'登记新的最终批复',exact:true}).click();
    expect(await feedbackInput.inputValue()).toBe('');
    await feedbackInput.fill(finalText);
    const finalButton=feedback.getByRole('button',{name:'确认本轮最终批复',exact:true});
    await finalButton.click();
    let confirmation=workbench.getByRole('dialog',{name:'确认本轮最终批复',exact:true});
    await confirmation.getByRole('button',{name:'取消',exact:true}).click();
    await confirmation.waitFor({state:'hidden'});expect(await feedbackInput.inputValue()).toBe(finalText);expect(writes).toEqual(['POST']);
    await finalButton.click();confirmation=workbench.getByRole('dialog',{name:'确认本轮最终批复',exact:true});
    await confirmation.getByRole('button',{name:'客户要求修改',exact:true}).click();
    await feedback.getByText('本轮最终批复已登记',{exact:true}).waitFor();
    await feedback.getByText(finalText,{exact:true}).waitFor();
    const updated=(await readComments()).rows;
    expect(updated).toHaveLength(3);expect(updated.slice(0,2)).toEqual(intermediate);
    expect(updated[2]).toMatchObject({version:3,is_final:true,decision:'changes_required',text_value:finalText,occurred_at:null,recorded_at:expect.any(Date)});
    expect(writes).toEqual(['POST','POST']);
    expect((await f.db.query('SELECT final_comment_version FROM digital_development_size_review_requests WHERE source_id=$1 ORDER BY final_comment_version',[commentSourceId])).rows)
     .toEqual([]);
    const reviewsBefore=(await f.db.query('SELECT * FROM digital_development_size_review_requests WHERE source_id=$1 ORDER BY final_comment_version',[commentSourceId])).rows;
    for(let version=3;version<22;version++){
     const response=await app.inject({method:'POST',url:`/digital-production/sources/${commentSourceId}/execution/technical/comments`,
      headers:{cookie:`dx_rework_session=${tokens.get('root')!}`,'idempotency-key':randomUUID()},payload:{roundNumber:1,scopeRef:'整款',
       expectedVersion:version,isFinal:false,decision:'noted',text:`TEST 历史评语 ${version+1}`,evidenceRefs:[],evidenceNote:'TEST 原客户记录',occurredAt:null}});
     expect(response.statusCode,response.body).toBe(200);
    }
    await workbench.reload();
    const history=feedback.locator('details').filter({has:workbench.getByText('历史评语',{exact:true})});
    await history.locator('summary').first().click();
    await history.getByText('TEST 历史评语 21',{exact:true}).waitFor();
    expect(await feedback.getByText('TEST 历史评语 22',{exact:true}).isVisible()).toBe(true);
    expect(await history.getByText('TEST 历史评语 22',{exact:true}).count()).toBe(0);
    expect(await history.locator('article').count()).toBe(18);
    expect(await history.getByText('TEST original customer approval without an invented time',{exact:true}).count()).toBe(0);
    await history.getByRole('button',{name:'读取更早评语',exact:true}).click();
    await history.getByText('TEST original customer approval without an invented time',{exact:true}).waitFor();
    expect(await history.locator('article').count()).toBe(20);
    expect(await history.getByRole('heading',{name:/第 1 轮 · 最终批复/}).count()).toBe(1);
    expect(await history.getByText(/实际发生：2026-11-09/).isVisible()).toBe(true);
    expect((await f.db.query('SELECT * FROM digital_development_size_review_requests WHERE source_id=$1 ORDER BY final_comment_version',[commentSourceId])).rows).toEqual(reviewsBefore);
    expect(await feedback.locator(':scope > article').first().getByText(finalText,{exact:true}).isVisible()).toBe(true);
    await workbench.screenshot({path:join(evidence,'c5-customer-feedback-two-actions-390.png'),fullPage:true});
   }finally{await designer.close();}
  }catch(error){await page.screenshot({path:join(evidence,'customer-approval-time-failure.png'),fullPage:true});await writeFile(join(evidence,'customer-approval-time-failure-body.txt'),await page.locator('body').innerText());throw error;}finally{await context.close();}
 });
 it("records a date-only material occurrence through the original App without replacing its registration time",async()=>{
  const context=await browser.newContext({viewport:{width:1165,height:1003}});
  await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  await context.route('**/*',route=>{const url=new URL(route.request().url());return url.origin===base||['data:','blob:'].includes(url.protocol)?route.continue():route.abort();});
  try{
   // The task's "本单资料" is a reader. Use the original editable development
   // entry and its handling chapter for a material business operation.
   await page.goto(base+`/ui/digital-production?development=${sourceId}`);
   await page.getByRole('button',{name:'轮次与记录',exact:true}).click();
   const form=page.locator('.development-material-events');
   await form.getByLabel('实际发生时间').selectOption('date');
   await form.getByLabel('发生日期',{exact:true}).fill('2026-11-09');
   await form.getByLabel('说明',{exact:true}).fill('TEST R5 original App material occurrence');
   const result=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes(`/sources/${sourceId}/development/materials/`)&&response.url().endsWith('/events'));
   await form.getByRole('button',{name:'确认记录',exact:true}).click();
   const response=await result;expect(response.status()).toBe(200);
   expect(response.request().postDataJSON().actualTime).toEqual({precision:'date',date:'2026-11-09'});
   const sheet=await response.json() as DevelopmentSheet,actual=sheet.materialEvents.find(event=>event.note==='TEST R5 original App material occurrence')!;
   expect(actual).toMatchObject({occurredAt:null,occurredDate:'2026-11-09',timeQuality:'补报未核实'});
   expect(actual.createdAt).not.toBeNull();
   const stored=(await f.db.query('SELECT occurred_at,recorded_at,payload FROM digital_production_task_events WHERE event_id=$1 AND resource_id=$2',[actual.eventId,sourceId])).rows[0]!;
   expect(stored.occurred_at).toBeNull();expect(stored.recorded_at).not.toBeNull();
   expect(stored.payload.actualCompletedDate).toBe('2026-11-09');
  }catch(error){await page.screenshot({path:join(evidence,'occurrence-failure.png'),fullPage:true});await writeFile(join(evidence,'occurrence-failure-body.txt'),await page.locator('body').innerText());await writeFile(join(evidence,'occurrence-failure-controls.json'),JSON.stringify(await page.locator('.development-material-events select').evaluateAll(selects=>selects.map(select=>select.outerHTML))));throw error;}finally{await context.close();}
 });
 it('opens the eight approved workbench regions and returns from the authorized original task to the same order',async()=>{
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  const token=await loginRole('sample-designer');
  await context.addCookies([{name:'dx_rework_session',value:token,url:base}]);
  const page=await context.newPage(),requests:{method:string;path:string}[]=[];
  page.on('request',request=>requests.push({method:request.method(),path:new URL(request.url()).pathname}));
  const measureLayout=()=>page.evaluate(()=>{
   const box=(node:Element)=>{const {top,right,bottom,left}=node.getBoundingClientRect();return {top,right,bottom,left};};
   const area=(name:string)=>{
    const summary=document.getElementById('designer-order-'+name),card=summary?.parentElement,title=summary?.querySelector('h2');
    if(!card||!title)throw new Error('Missing designer workbench area: '+name);
    return {card:box(card),title:box(title)};
   };
   // Board progress can move all areas. Sample them in the same browser frame.
   return {width:innerWidth,height:innerHeight,scrollY,document:area('document'),customer:area('customer'),handover:area('handover')};
  });
  let releaseExecution=()=>{};
  const executionRead=new Promise<void>(resolve=>{releaseExecution=resolve;});
  try {
   // Keep the actual production read in flight so both the initial layout
   // and the layout after original progress arrives are exercised every run.
   await page.route(`**/api/digital-production/sources/${sourceId}/execution`,async route=>{
    if(route.request().method()==='GET')await executionRead;
    await route.continue();
   });
   const source=(await f.db.query('SELECT design_style_no FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0]!.design_style_no;
   const filters=new URLSearchParams({workspace:'designer',section:'workspace',search:source});
   const list=await app.inject({method:'GET',url:`/digital-production/workspaces/designer?layout=workbench&search=${source}&handling=waiting`,headers:{cookie:`dx_rework_session=${token}`}});
   expect(list.statusCode).toBe(200);
   expect(list.json()).toMatchObject({total:1,items:[{journey:{sourceId},handling:{complete:false,items:expect.arrayContaining([expect.objectContaining({id:paperId,kind:'waiting'})])}}]});
   await new JourneyFactRepository(f.db).buildOne({kind:'source',id:sourceId});
   const indexed=new DevelopmentWorkspaceQuery(new DigitalJourneyQuery(f.db,{listReadMode:'indexed'}),new DigitalProductionNotificationService(f.db));
   const matched=await indexed.designer(f.people['sample-designer']!,DevelopmentWorkspaceFilterSchema.parse({layout:'workbench',search:source,handling:'waiting'}));
   expect(matched.items.map(item=>item.handling)).toEqual(list.json().items.map((item:{handling:unknown})=>item.handling));
   expect(matched.total).toBe(1);
   const denied=await get('development-clerk',`/digital-production/workspaces/designer?layout=workbench&search=${source}`);
   expect(denied.statusCode).toBe(403);
   await page.goto(`${base}/ui/digital-production?${filters}`);
   const row=page.locator(`#development-open-${sourceId}`);
   const readinessResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/sources/${sourceId}/production-readiness`));
   await row.click();
   expect((await readinessResponse).status()).toBe(200);
   await page.getByRole('heading',{name:'款式（品名）未登记',exact:true}).waitFor();
   await page.locator('.designer-order-identity').getByText(`款号 ${source}`,{exact:true}).waitFor();
   expect(await page.getByRole('navigation',{name:'本单区域'}).count()).toBe(0);
   expect(await page.getByRole('region',{name:'当前办理',exact:true}).count()).toBe(0);
   expect(await page.getByRole('region',{name:'开发进度',exact:true}).count()).toBe(0);
   const headings=page.locator('.designer-order-area > summary > h2');
   const later=['对客户报价表','样衣寄出','订单单据','订单生产信息增减','操作记录'];
   const ordered=['开发单资料','交资料','客户评语',...later];
   expect(await headings.allTextContents()).toEqual(ordered);
   expect(await page.locator('.designer-order-area[open] > summary > h2').allTextContents()).toEqual(['开发单资料']);
   const assertStack=({width,height,document,customer,handover}:Awaited<ReturnType<typeof measureLayout>>,expectedWidth:number)=>{
    expect([width,height]).toEqual([expectedWidth,747]);
    for(const area of [handover,customer]){
     expect(Math.abs(area.card.left-document.card.left)).toBeLessThanOrEqual(2);
     expect(Math.abs(area.card.right-document.card.right)).toBeLessThanOrEqual(2);
     expect(Math.abs(area.title.left-document.title.left)).toBeLessThanOrEqual(2);
    }
    expect(document.card.bottom).toBeLessThan(handover.card.top);
    expect(handover.card.bottom).toBeLessThan(customer.card.top);
    expect(document.title.top).toBeLessThan(handover.title.top);
    expect(handover.title.top).toBeLessThan(customer.title.top);
   };
   const progress=page.getByRole('region',{name:'板房与工艺进度',exact:true});
   expect(await progress.count()).toBe(0);
   const beforeProgress=await measureLayout();
   assertStack(beforeProgress,1165);
   const executionResponse=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname.endsWith(`/sources/${sourceId}/execution`));
   releaseExecution();
   expect((await executionResponse).status()).toBe(200);
   await expect.poll(()=>page.locator('#designer-order-shipping .designer-order-area-status').innerText()).not.toBe('正在读取');
   expect(await progress.count()).toBe(0);
   const afterProgress=await measureLayout();
   assertStack(afterProgress,1165);
   await page.screenshot({path:join(evidence,'s1-designer-eight-regions-1165.png')});
   await page.setViewportSize({width:390,height:747});
   await expect.poll(()=>headings.allTextContents()).toEqual(ordered);
   const mobile=await measureLayout();
   assertStack(mobile,390);
   await writeFile(join(evidence,'s1-designer-layout-boxes.json'),JSON.stringify({beforeProgress,afterProgress,mobile},null,2));
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   const quotation=page.locator('details.designer-order-area:has(> #designer-order-quotation)');
   await quotation.locator(':scope > summary').click();
   await quotation.getByText('客户当前确认版：',{exact:false}).waitFor();
   const records=page.locator('details.designer-order-area:has(> #designer-order-records)');
   await records.locator(':scope > summary').click();
   expect(await quotation.evaluate(el=>(el as HTMLDetailsElement).open)).toBe(true);
   const originalDirectory=page.getByRole('region',{name:'本单原单据目录',exact:true});
   await originalDirectory.getByLabel('搜索原单与版本',{exact:true}).waitFor();
   const overviewPaths=[`/sources/${sourceId}/quotation`,`/sources/${sourceId}/production-readiness`,`/journeys/${sourceId}`];
   for(const path of overviewPaths)expect(requests.filter(request=>request.path.endsWith(path))).toHaveLength(1);
   await originalDirectory.getByLabel('搜索原单与版本',{exact:true}).fill('资料版本');
   await expect.poll(()=>new URL(page.url()).searchParams.get('originalSearch')).toBe('资料版本');
   await expect.poll(()=>originalDirectory.getByRole('status').filter({hasText:/^正在(?:读取|核对)/}).count()).toBe(0);
   expect(await originalDirectory.getByRole('navigation',{name:/版本分页/}).count()).toBe(0);
   await records.getByRole('tab',{name:'开发',exact:true}).click();
   await records.getByRole('button',{name:'本阶段关联原记录',exact:true}).click();
   const developmentRecords=records.getByRole('list',{name:'本阶段关联原记录',exact:true});
   const paperDocument=developmentRecords.locator(`a[href*="task=${paperId}"]`);
   const paperDocumentPath=new URL((await paperDocument.getAttribute('href'))!,page.url());
   expect(paperDocumentPath.searchParams.get('task')).toBe(paperId);
   expect(paperDocumentPath.searchParams.get('taskView')).toBe('read');
   const paperReturn=new URL(paperDocumentPath.searchParams.get('returnTo')!,page.url()).searchParams;
   expect(paperReturn.get('area')).toBe('records');
   expect(paperReturn.get('development')).toBe(sourceId);
   expect(paperReturn.get('originalStage')).toBe('development');
   expect(paperReturn.get('originalCategory')).toBe('related_records');
   expect(paperReturn.get('originalSearch')).toBe('资料版本');
   expect(new URL(page.url()).searchParams.get('originalSearch')).toBe('资料版本');
   for(const path of overviewPaths)expect(requests.filter(request=>request.path.endsWith(path))).toHaveLength(1);
   await paperDocument.click();
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await paperDocument.waitFor();
   expect(new URL(page.url()).searchParams.get('originalCategory')).toBe('related_records');
   expect(new URL(page.url()).searchParams.get('originalSearch')).toBe('资料版本');
   expect(new URL(page.url()).searchParams.get('development')).toBe(sourceId);
   expect(new URL(page.url()).searchParams.get('search')).toBe(source);
   // The explicit return opens and focuses the requested chapter. Other open
   // accordions are not part of that URL, so their height must not offset it.
   await expect.poll(()=>records.locator(':scope > summary').evaluate(heading=>{
    const box=heading.getBoundingClientRect();
    return document.activeElement===heading&&window.scrollY>0&&box.top>=0&&box.bottom<=window.innerHeight;
   })).toBe(true);
   await page.screenshot({path:join(evidence,'s1-designer-return-to-records-390.png')});
   // Old routed bookmarks stay valid, but land at the original document
   // instead of reconstructing a second general process/todo surface.
   const alias=new URL(page.url());alias.searchParams.set('area','development');
   await page.goto(alias.toString());
   await page.getByRole('heading',{name:'开发单资料',exact:true}).waitFor();
   await expect.poll(()=>page.evaluate(()=>document.activeElement?.id)).toBe('designer-order-document');
   const handover=page.locator('details.designer-order-area:has(> #designer-order-handover)');
   expect(await handover.evaluate(el=>(el as HTMLDetailsElement).open)).toBe(false);
   await handover.locator(':scope > summary').click();
   await handover.getByRole('button',{name:'保存原交接记录',exact:true}).waitFor();
   expect(await handover.getByText(/原设计资料交接/).count()).toBe(0);
   expect(requests.filter(request=>request.method!=='GET'&&request.path.startsWith(`/api/digital-production/sources/${sourceId}`))).toEqual([]);
  } catch(error){
   await page.screenshot({path:join(evidence,'s1-designer-layout-failure.png')}).catch(()=>undefined);
   const layout=await measureLayout().catch(()=>null);
   await writeFile(join(evidence,'s1-designer-layout-failure.json'),JSON.stringify(layout,null,2));
   throw error;
  } finally {releaseExecution();await context.close();}
 });
 // These three regressions need a genuinely handed-over first sample before testing
 // their separate material/technical read concerns. Use the same native route.
 const preparedBoardOutput=async(accessoryId?:string,history=false,beforeCut=false,automatic=false)=>{
  const designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const prepared=await prepareDevelopment(true,accessoryId,true,false,'TEST-S1-PUBLISHED-BOARD-',document=>{
   if(automatic){ document.quotationMode='automatic_v1';document.materialUsageSource='published_pattern';
    document.customerOrderDraft={withOrder:false,order:InitialCustomerOrderDraftSchema.parse({customerCode:'PD',productGroup:'男装',salesYear:2027,salesSeries:'P04',requiresColorMatching:false,designStyleNo:'',temporaryStyleNo:null,orderDate:'',contractDeliveryDate:null,lines:[{color:'',sizes:[{size:'',quantity:''}]}]})};
    Object.assign(document.materials[0]!,{pricingUnit:'米',unitPrice:'20'});}
   Object.assign(document,{sampleSize:'M',sizes:['M'],sizeQuantities:[1],measurements:[{name:'袖长',values:[history?'65':'6']}]});
  });
  const {id}=prepared;
  const client=await f.db.connect();try{
   const event=(await client.query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='digital_source_created'",[id])).rows[0]!;
   await captureTechnicalEnrollment(client,designer.actorId,id,event.id);
  }finally{client.release();}
  await prepareHandling(prepared);
  const initial=await execution.read(f.root,id),document=initial.sheet.document!;
  const task=async(kind:string)=>{
   const found=(await execution.read(f.root,id)).tasks.find(t=>t.routeVersion===1&&t.taskKind===kind);
   expect(found,kind).toMatchObject({routeVersion:1,state:'ready'});return found!;
  };
  const paper=await task('development_pattern');
  const artifact=await publishedTechnicalFixture(f.db,f.root,id,document,initial.sheet.version,worker.actorId,f.attachments,f.storage,1,
   history?document.materials.filter(m=>m.name.trim()).map(m=>({materialId:m.materialId,unit:'米',consumption:'1.44'})):undefined);
  if(!artifact)throw Error('TEST original paper requires a published artifact');
  await execution.complete(f.root,id,{taskId:paper.taskId,note:'TEST 原轮纸样',attachmentIds:[],artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:'整款'}},randomUUID());
  if(beforeCut)return {id,sheet:initial.sheet};
  await execution.complete(f.root,id,{taskId:(await task('development_cutting')).taskId,note:'TEST 原轮裁板',attachmentIds:[]},randomUUID());
  for(const kind of ['development_sewing','development_tail_check','development_confirmation']){
   const current=await task(kind),attachmentIds=[];
   if(kind!=='development_confirmation'){
    const idPhoto=await f.image(f.root);
    await execution.recordUploadPurpose(f.root,id,idPhoto,kind==='development_sewing'?'车板成果':'尾查照片',current.taskId);
    attachmentIds.push(idPhoto);
   }
   await execution.route(f.root,id,{taskId:current.taskId,result:'通过',note:'TEST 原轮实际完成与交接',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds,
    ...(kind==='development_tail_check'?{measurements:document.measurements}:{})},randomUUID());
  }
  expect(await boardSampleGate(f.db,id,1)).toEqual({roundNumber:1,ready:true,message:null});
  return {id,sheet:initial.sheet};
 };
 it.each([false,true])('R05A saves new fabric usage on the original completed pattern without another upload or quotation edit, before cut=%s',async(beforeCut)=>{
  const {id}=await preparedBoardOutput(undefined,true,beforeCut,true),worker=f.people['pattern-room-worker']!;
  const technical=new DevelopmentTechnicalService(f.db,true);
  const original=await execution.read(f.root,id),paper=original.tasks.find(t=>t.taskKind==='development_pattern')!;
  const before=(await technical.read(worker,id)).artifacts[0]!;
  const code=beforeCut?'TEST-RA-CUT':'TEST-RA-UI';
  await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:code,supplierName:code,supplierType:'fabric',changeReason:'TEST 核料'}));
  const ctx=await browser.newContext({viewport:{width:1165,height:840}});
  try{
   await ctx.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(8000);
   await page.goto(base+'/ui/digital-production?workspace=designer&section=workspace&development='+id);
   const panel=page.getByRole('region',{name:'订单生产信息增减',exact:true});
   await panel.locator('summary').first().click();
   await panel.getByText('新增面料',{exact:true}).click();
   await panel.getByRole('combobox',{name:/面料类型/}).selectOption('针织');
   await panel.locator('input[id$="-name"]').fill('TEST 黑配布');
   await panel.locator('input[id$="-specification"]').fill('40支');
   await panel.locator('input[id$="-color"]').fill('黑');
   await panel.locator('input[id$="-quantity"]').fill('100');
   await panel.getByRole('button',{name:'配布 供应商',exact:true}).click();
   await page.getByRole('textbox',{name:'搜索面辅料供应商'}).fill(code);
   await page.getByRole('button',{name:code+' · '+code}).click();
   await panel.locator('input[id$="-unitPrice"]').fill('8');
   for(const [field,value] of [['weight','200'],['composition','棉'],['width','150']] as const){const input=panel.locator('input[id$="-'+field+'"]');if(await input.count())await input.fill(value);}
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   const received=page.waitForResponse(r=>r.url().endsWith('/development/production-material'));
   await panel.getByRole('button',{name:'确认增加'}).click();
   const saved=await received;expect(saved.status(),await saved.text()).toBe(200);
   await panel.getByText('已保存，已读取最新资料').waitFor();
   await panel.locator('.production-amend-row').filter({hasText:'TEST 黑配布'}).waitFor();
  }finally{await ctx.close();}
  const read=await execution.read(f.root,id),newId=read.sheet.document!.materials.at(-1)!.materialId;
  expect(read.tasks.filter(t=>t.taskKind==='development_cutting')).toMatchObject([{state:beforeCut?'ready':'completed'}]);
  expect(read.tasks.filter(t=>t.taskKind==='development_material_recheck')).toHaveLength(0);
  const maker=await browser.newContext({viewport:{width:1165,height:840}});
  try{
   await maker.addCookies([{name:'dx_rework_session',value:await loginRole('pattern-room-worker'),url:base}]);
   const page=await maker.newPage();page.setDefaultTimeout(6500);
   await page.goto(base+'/ui/digital-production?task='+paper.taskId+'&taskView=read');
   const unit=page.getByLabel('TEST 黑配布 每件用量',{exact:true});
   await unit.fill('0.20');
   const taskCount=read.tasks.length;
   expect((await technical.read(f.people['sample-designer']!,id)).patternUsage).toBeUndefined();
   const pending=page.waitForResponse(res=>res.request().method()==='POST'&&res.url().endsWith('/technical/usages'));
   await page.getByRole('button',{name:'保存用量',exact:true}).click();
   const response=await pending;expect(response.status(),await response.text()).toBe(200);
   await page.getByText('单件用量已保存并生效').waitFor();
   const payload=response.request().postDataJSON();
   const key=response.request().headers()['idempotency-key']!;
   await expect(technical.saveUsages(f.people['sample-designer']!,id,payload,randomUUID())).rejects.toMatchObject({statusCode:403});
   await expect(technical.saveUsages(worker,id,payload,key)).resolves.toMatchObject({version:before.version+1});
   await expect(technical.saveUsages(worker,id,payload,randomUUID())).rejects.toMatchObject({statusCode:409});
   await page.reload();await unit.waitFor();
   expect(Number(await unit.inputValue())).toBe(0.2);
   await page.screenshot({path:join(evidence,'r05a-paper.png'),fullPage:true});
   const after=(await technical.read(worker,id)).artifacts[0]!;
   expect(after.version).toBe(before.version+1);
   expect((await execution.read(f.root,id)).tasks).toHaveLength(taskCount);
   expect(after.body.pltAttachmentIds).toEqual(before.body.pltAttachmentIds);
   expect(after.body.baseSizeTable).toEqual(before.body.baseSizeTable);
   expect(after.body.consumptionRows.find(row=>row.materialId===newId)).toMatchObject({unit:'米',consumption:'0.20'});
   const quote=(await f.db.query("SELECT * FROM digital_quotation_documents WHERE source_id=$1",[id])).rows[0];
   expect((await technical.read(worker,id)).effective?.reasonCodes).not.toContain('TECHNICAL_SOURCE_CHANGED');
   expect(quote.consumption_sources[newId]).toMatchObject({kind:'technical_artifact',artifactRef:{version:after.version,materialId:newId}});
   expect(quote.document.rows.find((r:{rowId:string})=>r.rowId===newId)).toMatchObject({consumption:'0.20',unitPrice:'8'});
   expect((await execution.read(f.root,id)).tasks.map(t=>t.taskId).sort()).toEqual(read.tasks.map(t=>t.taskId).sort());
  }finally{await maker.close();}
 });
 it('R03 the designer and actual paper worker save the same live size table without a review or another PLT',async()=>{
  const {id}=await preparedBoardOutput(undefined,true),designer=f.people['sample-designer']!,worker=f.people['pattern-room-worker']!;
  const original=await execution.read(f.root,id),paper=original.tasks.find(t=>t.taskKind==='development_pattern')!;
  const technical=new DevelopmentTechnicalService(f.db,true);
  const before=await technical.read(designer,id);
  await technical.recordComment(designer,id,{roundNumber:1,scopeRef:'整款',expectedVersion:0,isFinal:true,decision:'approved',
   text:'TEST 客户确认，无需更改',evidenceRefs:[],evidenceNote:'TEST 原客户批复',occurredAt:null},randomUUID());
  expect((await technical.read(worker,id)).effective?.state).toBe('effective');
  expect((await execution.read(f.root,id)).tasks.map(t=>t.taskId)).toEqual(original.tasks.map(t=>t.taskId));
  for(const [role,from,to,route] of [
   ['sample-designer','65','66',`workspace=designer&section=workspace&area=customer&development=${id}`],
   ['root','66','66.5',`task=${paper.taskId}&taskView=read`],
   ['pattern-room-worker','66.5','67',`task=${paper.taskId}&taskView=handle`],
  ] as const){
   const ctx=await browser.newContext();
   try{
    await ctx.addCookies([{name:'dx_rework_session',value:await loginRole(role),url:base}]);
    const page=await ctx.newPage();
    await page.goto(base+'/ui/digital-production?'+route);
    const editor=page.getByRole('region',{name:'本轮尺寸表',exact:true}),sleeve=editor.getByLabel('袖长 M',{exact:true});
    try{
     await sleeve.waitFor({timeout:6500});expect(await sleeve.inputValue()).toBe(from);
     await sleeve.fill(to);
     const save=page.waitForResponse(res=>res.request().method()==='POST'&&res.url().endsWith('/technical/sizes'),{timeout:8500});
     await editor.getByRole('button',{name:'保存尺寸',exact:true}).click({timeout:5000});
     const result=await save;expect(result.status(),await result.text()).toBe(200);
     await editor.getByText('尺寸已保存并生效').waitFor({timeout:7000});
     expect(await sleeve.inputValue()).toBe(to);
     await page.screenshot({path:join(evidence,'r03-'+role+'.png'),fullPage:true});
    }catch(error){console.log('R03',role,(await page.locator('body').innerText()).slice(-620));throw error;}
   }finally{await ctx.close();}
  }
  const after=await technical.read(designer,id);
  expect(after.currentSizes?.table.measurements[0]?.values).toEqual(['67']);
  expect(after.effective?.state).toBe('effective');expect(after.artifacts).toEqual(before.artifacts);
  expect(after.reviews).toEqual([]);
  const draft=await boardRounds.save(designer,id,{expectedDraftVersion:0,revision:{basedOnRound:1,document:original.sheet.document!,origin:'内部发现',
   customerComment:'',internalProblem:'TEST 只重做车缝',explanation:'TEST 沿用纸样',categories:['车缝'],affectedNodes:['车板'],outputKind:'整件样板'}},randomUUID());
  await boardRounds.publish(designer,id,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
  const inherited=await technical.read(worker,id,2);
  expect(inherited.currentSizes?.canEdit).toBe(true);
  expect(inherited.currentSizes?.table.measurements[0]?.values).toEqual(['67']);
  expect((await execution.read(f.root,id)).tasks.filter(t=>t.taskKind==='development_pattern')).toHaveLength(1);
  const ctx=await browser.newContext();
  try{
   await ctx.addCookies([{name:'dx_rework_session',value:await loginRole('pattern-room-worker'),url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(8000);
   await page.goto(base+'/ui/digital-production?task='+paper.taskId+'&taskView=read');
   const editor=page.getByRole('region',{name:'本轮尺寸表',exact:true});
   await editor.getByText('第 2 轮沿用本纸样，保存只修改第 2 轮尺寸。',{exact:true}).waitFor();
   await editor.getByLabel('袖长 M',{exact:true}).fill('68');
   const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/technical/sizes'));
   await editor.getByRole('button',{name:'保存尺寸',exact:true}).click();
   const saved=await result;expect(saved.status(),await saved.text()).toBe(200);
   expect(saved.request().postDataJSON().roundNumber).toBe(2);
   await editor.getByText('尺寸已保存并生效').waitFor();
   expect((await technical.read(worker,id,2)).currentSizes?.table.measurements[0]?.values).toEqual(['68']);
   expect((await technical.read(worker,id,1)).currentSizes).toMatchObject({canEdit:false,table:{measurements:[{values:['67']}]}});
  }finally{await ctx.close();}
 });
 // Three complete production fixtures and two signed browser identities share this case budget.
 it('opens exact native cutting, receiving, ship-sample, QC and production-report originals from the authorized workbench',async()=>{
  const ready=await f.bulkReady('无',undefined,1,f.sourcing,{accessory:true}),cutting=new CuttingSourceService(f.db);
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const [order]=await cutting.listSources({...f.root,authorizationCapability:'cutting:orders:view'}).then(result=>result.items.filter(item=>item.sourcingCaseId===ready.caseId));
  if(!order)throw Error('TEST cut must be linked to the original approved sourcing case');
  const originalPhoto=await f.image(cutter);
  await cutting.record(cutter,order.cuttingOrderId,{pieceCount:3,actualCutCount:10,attachmentIds:[originalPhoto]},randomUUID());
  const qcReady=await f.bulkReady('无'),[qcCut]=await cutting.listSources({...f.root,authorizationCapability:'cutting:orders:view'}).then(result=>result.items.filter(item=>item.sourcingCaseId===qcReady.caseId));
  if(!qcCut)throw Error('TEST QC shipment requires the original cutting order');
  await cutting.record(cutter,qcCut.cuttingOrderId,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
  const flow=new FactoryFlowService(f.db),warehouse=f.people.warehouse!,beforeDispatch=await flow.read(warehouse,qcReady.id);
  await flow.dispatch(warehouse,qcReady.id,{expectedRevision:beforeDispatch.revision,supplierId:f.supplierId,occurredAt:businessNow().toISOString(),note:'TEST original warehouse dispatch'},randomUUID());
  const qcService=new QcProductionProgressService(f.db),qc=f.people.qc!;
  const qcTask=(await flow.read(f.root,qcReady.id)).tasks.find(task=>task.taskKind==='factory_production_qc')!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,qcTask.taskId,qc.actorId,randomUUID());
  const qcExecution=(await qcService.read(qc,qcReady.id)).executions[0]!;
  const qcInput={factoryDecisionId:qcExecution.factoryDecisionId,expectedScopeRevision:qcExecution.scopeRevision};
  const firstQcPhoto=await f.image(qc);
  await qcService.registerUpload(qc,qcReady.id,qcExecution.factoryDecisionId,qcExecution.scopeRevision,firstQcPhoto);
  const observe=(revision:number,percent:number,note:string)=>qcService.submit(qc,qcReady.id,SubmitQcProgressSchema.parse({
   ...qcInput,submissionId:randomUUID(),kind:'progress',expectedProgressRevision:revision,collectedAt:businessNow().toISOString(),
   observations:[{lineId:qcExecution.lines[0]!.lineId,state:'working',cuttingPercent:percent,sewingPercent:null,ironingPercent:null,
    ...(revision===0?{additionalFinishedQuantity:2}:{})}],attachmentIds:revision===0?[firstQcPhoto]:[],note,
  }));
  const qcOriginal=await observe(0,35,'TEST 原现场进度');
  const photo=await f.image(qc);
  await qcService.registerUpload(qc,qcReady.id,qcExecution.factoryDecisionId,qcExecution.scopeRevision,photo);
  await qcService.submit(qc,qcReady.id,SubmitQcProgressSchema.parse({...qcInput,submissionId:randomUUID(),kind:'photos',
   expectedProgressRevision:1,relatedProgressRecordId:qcOriginal.recordId,collectedAt:null,observations:[],attachmentIds:[photo],note:'TEST 只补原次照片'}));
  const laterQc=await observe(2,70,'TEST 后来的独立进度');
  await cutting.correct({...f.root,authorizationCapability:'cutting:records:correct'},order.cuttingOrderId,{expectedVersion:1,pieceCount:5,actualCutCount:9,reason:'TEST 保留原裁数的订正'},randomUUID());
  const receiver={...f.people.warehouse!,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
  const receiving=new ReceivingService(f.db),receiptPhoto=await f.image(receiver);
  const receipt=(await receiving.create(receiver,{cuttingOrderId:order.cuttingOrderId,documentQuantity:8,actualQuantity:8,attachmentIds:[receiptPhoto]},randomUUID())).value;
  const date=beijingCalendarDate(businessNow());
  const [batch]=(await receiving.board(date,date,ready.input.lineItems[0]!.styleNo!)).rows;
  if(!batch||batch.receivingBatchId!==receipt.receivingBatchId)throw Error('TEST receiving must use the exact original batch');
  await receiving.correctReceipt({...f.root,authorizationCapability:'receiving:correct'},receipt.receiptId,{expectedVersion:batch.version,documentQuantity:8,actualQuantity:7,defectiveQuantity:1});
  const correctedReceipt=(await receiving.documentHistory(receipt.receivingBatchId)).corrections.find(item=>item.receiptId===receipt.receiptId)!;
  const closure=new OrderClosureService(f.db),quality=(await closure.read(f.root,ready.id)).quality!.find(item=>item.receiptId===receipt.receiptId)!;
  const garmentCheck=await closure.recordQuality(f.root,ready.id,{receiptId:quality.receiptId,quantityVersion:quality.quantityVersion,
   timeMode:'now',qualifiedQuantity:6,problem:'TEST 原成衣质量问题'},randomUUID());
  const currentBatch=async()=>{
   const row=(await receiving.board(date,date,ready.input.lineItems[0]!.styleNo!)).rows.find(item=>item.receivingBatchId===receipt.receivingBatchId);
   if(!row)throw Error('TEST original packing must match the received cutting batch');
   return row;
  };
  const pack=async(quantity:number,packingTime:PackingTimeInput)=>{
   const row=await currentBatch();
   return (await receiving.recordPacking({...f.root,authorizationCapability:'receiving:packing_manage'},{receivingBatchId:row.receivingBatchId,
    expectedVersion:row.version,expectedPackingRevisionId:row.packingRevisionId,packingQuantity:quantity,packingTime},randomUUID())).value;
  };
  const originalPacking=await pack(6,{mode:'date',value:date}),latestPacking=await pack(5,{mode:'unknown'}),differenceBatch=await currentBatch();
  const resolutionText='TEST 原装箱差异处理，保留实际数量';
  const resolutionPhoto=await f.image(ready.primary);
  const resolution=(await receiving.resolveDifference({...ready.primary,authorizationCapability:'receiving:resolve_difference'},{
   receivingBatchId:differenceBatch.receivingBatchId,expectedVersion:differenceBatch.version,expectedDocumentQuantity:differenceBatch.documentQuantity,
   expectedActualQuantity:differenceBatch.cumulativeActualQuantity,expectedPackingRevisionId:latestPacking.packingRevisionId,
   differenceType:'packing',result:resolutionText,attachmentIds:[resolutionPhoto],
  },randomUUID())).value;
  const preparation=new BulkPreparationService(f.db),preparationSheet=await preparation.read(warehouse,ready.id),materials=preparationSheet.materials!;
  const preshrink=preparationSheet.tasks.find(task=>task.taskKind==='warehouse_preshrink')!;
  expect(preshrink.state).toBe('completed');
  const allocation=await accessoryReceiptFixture(f.db,f.root,ready.id,warehouse,'粒',8,await f.image(warehouse));
  const issueNotes=['TEST 第一次实际发出','TEST 第二次实际发出'];
  for(const [index,note] of issueNotes.entries()){
   await preparation.dispatchMaterials(warehouse,ready.id,{instructionVersion:materials.instructionVersion!,supplierId:materials.supplierId!,
    occurredAt:businessNow().toISOString(),note,items:[{materialId:materials.items[0]!.id,quantity:index?5:3,unit:'粒',scope:allocation(index?5:3)}]},randomUUID());
  }
  const issues=(await preparation.read(warehouse,ready.id)).materials!.history;
  const issueIds=issueNotes.map(note=>issues.find(issue=>issue.note===note)!.eventId);
  const fabricHistory=await preparation.documentHistory(f.root,ready.id);
  expect(fabricHistory.items.every(item=>item.kind!=='bulk_materials_dispatched')).toBe(true);
  const fabricReport=fabricHistory.items.find(item=>item.kind==='bulk_fabric_report')!;
  expect(fabricReport.payload.note).toBe('TEST native quality prerequisite');
  const current=await flow.read(ready.primary,ready.id);
  const tracked=await flow.followup(ready.primary,ready.id,{expectedRevision:current.revision,kind:'船样寄出',lineIds:[current.lines[0]!.lineId],
   occurredAt:businessNow().toISOString(),trackingNumber:'TEST 真实船样 N01',note:'TEST 只读原件使用真实寄出事实'},randomUUID());
  const shipment=tracked.shipSamples?.find(item=>item.trackingNumber==='TEST 真实船样 N01');
  if(!shipment)throw Error('TEST ship-sample command must produce one exact original shipment');
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(25000);
  const source='/ui/digital-production?'+new URLSearchParams({workspace:'designer',section:'workspace',development:ready.sourceId,area:'records',originalStage:'cutting',originalCategory:'cutting'});
  try{
   await page.goto(base+source);
   const directory=page.getByLabel('按阶段读取原单据',{exact:true});
   await directory.getByRole('button',{name:'读取此记录',exact:true}).click();
   const openVersion=(version:number)=>directory.locator(`a[href*="cuttingVersion=${version}"]`).click();
   await openVersion(1);
   await page.getByRole('heading',{name:'原实裁登记',exact:true}).waitFor();
   const record=page.locator('.cutting-record-panel');
   expect(await record.getByText('10 件',{exact:true}).count()).toBe(1);
   expect(await record.getByText('9 件',{exact:true}).count()).toBe(0);
   const original=record.getByRole('link',{name:'TEST.png',exact:true});
   expect(await original.getAttribute('href')).toContain(originalPhoto);
   await expect.poll(()=>original.getByRole('img').evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
   expect(await record.getByRole('button',{name:'修正',exact:true}).count()).toBe(0);
   await page.locator('header a[href*="originalCategory=cutting"],a.dx-breadcrumb-back[href*="originalCategory=cutting"]').first().click();
   await directory.getByRole('button',{name:'读取此记录',exact:true}).click();
   await openVersion(2);
   await page.getByRole('heading',{name:'实裁修正 · 第 2 版',exact:true}).waitFor();
   expect(await record.getByText('9 件',{exact:true}).count()).toBe(1);
   expect(await record.getByText('TEST 保留原裁数的订正',{exact:true}).count()).toBe(1);
   expect(await record.getByRole('img').count()).toBe(0);
   const missing=new URL(page.url());missing.searchParams.set('cuttingVersion','99');await page.goto(missing.href);
   await page.getByRole('alert').filter({hasText:'找不到所选裁床原记录或版本'}).waitFor();
   expect(await record.count()).toBe(0);
   const receivingOrigin=new URL(source,base);receivingOrigin.searchParams.set('originalStage','receiving');receivingOrigin.searchParams.set('originalCategory','receiving');
   let receivingReads=0;
   const receivingHistory=(url:URL)=>url.pathname===`/api/digital-production/orders/${ready.id}/receipt-summary`&&url.searchParams.get('documentBindings')==='true';
   const captureDirectory=async(route:Route)=>{
    receivingReads++;
    if(receivingReads===1){await route.fulfill({status:503,json:{error:{message:'TEST 收货原单暂不可用'}}});return;}
    await route.continue();
   };
   await page.route(receivingHistory,captureDirectory);
   await page.goto(receivingOrigin.href);
   await directory.getByRole('button',{name:'重新读取收货原单',exact:true}).click();
   const originalReceiptLink=directory.locator(`a[href*="originalReceivingId=${receipt.receiptId}"]`);
   await originalReceiptLink.waitFor();
   await directory.getByRole('button',{name:'装箱与数量差异',exact:true}).click();
   await directory.locator(`a[href*="originalReceivingId=${originalPacking.packingRevisionId}"]`).waitFor();
   const selectOriginalStage=async(label:string)=>{
    await directory.getByRole('tab',{name:label,exact:true}).click();
   };
   await selectOriginalStage('开发');
   await directory.getByRole('button',{name:'尺寸表',exact:true}).click();
   await directory.getByRole('button',{name:'纸样PLT',exact:true}).waitFor();
   await selectOriginalStage('回货');
   await directory.getByRole('button',{name:'真实回货与成衣QC',exact:true}).click();
   await originalReceiptLink.waitFor();
   expect(receivingReads).toBe(2);
   await page.reload();
   await originalReceiptLink.waitFor();
   expect(receivingReads).toBe(3);
   await page.unroute(receivingHistory,captureDirectory);
   const otherReceiving=new URL(receivingOrigin.href);otherReceiving.searchParams.set('development',qcReady.sourceId);
   const [otherReceipt]=await Promise.all([
    page.waitForResponse(result=>new URL(result.url()).pathname===`/api/digital-production/orders/${qcReady.id}/receipt-summary`),
    page.goto(otherReceiving.href),
   ]);
   expect(otherReceipt.status()).toBe(200);
   expect((await otherReceipt.json()).orderId).toBe(qcReady.id);
   await directory.getByText('暂无相关收货原记录。',{exact:true}).waitFor();
   expect(await originalReceiptLink.count()).toBe(0);
   await page.goto(receivingOrigin.href);
   await page.getByText('原收货批次凭证',{exact:true}).click();
   expect(await directory.locator(`a[href*="${receiptPhoto}"]`).count()).toBe(1);
   await directory.locator(`a[href*="originalReceivingId=${receipt.receiptId}"]`).click();
   await page.getByRole('heading',{name:'原收货 · 只读',exact:true}).waitFor();
   expect(await page.locator('dd').allTextContents()).toEqual(['8 件','8 件','0 件']);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="originalReceivingId=${correctedReceipt.id}"]`).click();
   await page.getByRole('heading',{name:'收货更正 · 只读',exact:true}).waitFor();
   expect(await page.locator('dt').allTextContents()).toEqual(['原送货单','实收','次品','废片']);
   expect(await page.locator('dd').allTextContents()).toEqual(['8 件','7 件','1 件','0 片']);
   const selected=new URL(page.url());
   expect(selected.searchParams.get('order')).toBe(ready.id);
   expect(selected.searchParams.get('originalReceiving')).toBe('correction');
   expect(selected.searchParams.get('originalReceivingId')).toBe(correctedReceipt.id);
   expect(selected.searchParams.has('closure')).toBe(false);
   const signedDesigner=await browser.newContext();
   try{
    await signedDesigner.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
    const denied=await signedDesigner.newPage();denied.setDefaultTimeout(25000);
    const [refusal]=await Promise.all([denied.waitForResponse(result=>new URL(result.url()).pathname.endsWith('/receipt-summary')),denied.goto(selected.href)]);
    expect(refusal.status()).toBe(404);
    await denied.getByRole('alert').waitFor();expect(await denied.locator('dd').count()).toBe(0);
    const [directoryRefusal]=await Promise.all([
     denied.waitForResponse(result=>receivingHistory(new URL(result.url()))),denied.goto(receivingOrigin.href),
    ]);
    expect(directoryRefusal.status()).toBe(404);
    const deniedDirectory=denied.getByLabel('按阶段读取原单据',{exact:true});
    await deniedDirectory.getByRole('button',{name:'重新读取收货原单',exact:true}).waitFor();
    expect(await deniedDirectory.locator(`a[href*="originalReceivingId=${receipt.receiptId}"]`).count()).toBe(0);
    const bulkPath=`/api/digital-production/orders/${ready.id}/bulk-preparation`;
    const originalBulk=await signedDesigner.request.get(base+bulkPath);
    expect(originalBulk.status()).toBe(200);
    const allowedDispatch=(await originalBulk.json()).materials.history.find(event=>event.eventId===issueIds[0]);
    const selectedDispatch=await signedDesigner.request.get(base+bulkPath+`/history?eventId=${issueIds[0]}`);
    expect(selectedDispatch.status()).toBe(200);
    expect((await selectedDispatch.json()).items[0].payload).toEqual({note:allowedDispatch.note,items:allowedDispatch.items});
   }finally{await signedDesigner.close();}
   const warehouseIssuePath=`/digital-production/orders/${ready.id}/bulk-preparation`;
   const [originalDenied,issueDenied]=await Promise.all([
    get('worker-b',warehouseIssuePath),get('worker-b',warehouseIssuePath+`/history?eventId=${issueIds[0]}`),
   ]);
   expect([403,404]).toContain(originalDenied.statusCode);
   expect(issueDenied.statusCode).toBe(originalDenied.statusCode);
   const readEntry=(label:string)=>directory.getByText(label,{exact:true}).locator('..').getByRole('button',{name:'读取此记录',exact:true});
   await page.goto(receivingOrigin.href);
   await readEntry('到仓成衣检查历史（展开读取）').click();
   await directory.locator(`a[href*="originalEvent=${garmentCheck.eventId}"]`).click();
   await page.getByRole('heading',{name:'原到仓成衣检查 · 只读',exact:true}).waitFor();
   expect(await page.locator('dd').getByText('TEST 原成衣质量问题',{exact:true}).count()).toBe(1);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.getByText('到仓成衣检查历史（展开读取）',{exact:true}).waitFor();
   const packingOrigin=new URL(receivingOrigin.href);packingOrigin.searchParams.set('originalCategory','packing');
   await page.goto(packingOrigin.href);
   await directory.locator(`a[href*="originalReceivingId=${originalPacking.packingRevisionId}"]`).click();
   await page.getByRole('heading',{name:'装箱记录 · 只读',exact:true}).waitFor();
   expect(await page.locator('dd').allTextContents()).toEqual(['6 件']);
   await page.getByText(`${date}（仅日期）`,{exact:false}).waitFor();
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="originalReceivingId=${latestPacking.packingRevisionId}"]`).click();
   await page.getByRole('heading',{name:'装箱记录 · 只读',exact:true}).waitFor();
   expect(await page.locator('dd').allTextContents()).toEqual(['5 件']);
   await page.getByText('实际时间未登记',{exact:false}).waitFor();
   await page.getByText(/^登记时间 ·/).waitFor();
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="originalReceivingId=${resolution.resolutionId}"]`).click();
   await page.getByRole('heading',{name:'装箱差异处理 · 只读',exact:true}).waitFor();
   await page.getByText(resolutionText,{exact:true}).waitFor();
   await page.getByText('本次差异处理凭证',{exact:true}).click();
   const evidenceHref=await page.locator(`a[href*="${resolutionPhoto}"]`).getAttribute('href');
   const originalEvidence=await context.request.get(new URL(evidenceHref!,base).href);
   expect(originalEvidence.status()).toBe(200);expect((await sharp(await originalEvidence.body()).metadata()).width).toBeGreaterThan(0);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="originalReceivingId=${resolution.resolutionId}"]`).waitFor();
   expect(new URL(page.url()).searchParams.get('development')).toBe(ready.sourceId);
   const preparationOrigin=new URL(source,base);preparationOrigin.searchParams.set('originalStage','preparation');preparationOrigin.searchParams.set('originalCategory','preparation');
   await page.goto(preparationOrigin.href);
   const preshrinkLink=directory.locator(`a[href*="task=${preshrink.taskId}"][href*="taskView=read"]`);
   const taskPath=`/api/digital-production/tasks/${preshrink.taskId}`;
   const [preshrinkResponse]=await Promise.all([
    page.waitForResponse(response=>new URL(response.url()).pathname===taskPath),
    preshrinkLink.click(),
   ]);
   expect(preshrinkResponse.status()).toBe(200);
   expect(await preshrinkResponse.json()).toMatchObject({taskId:preshrink.taskId,orderId:ready.id,taskKind:'warehouse_preshrink',state:'completed'});
   await page.getByText('原任务记录 · 只读',{exact:true}).waitFor();
   await page.getByText('历史记录与核实',{exact:true}).click();
   await page.getByText(/^完成 · 发生/).waitFor();
   expect(await page.getByRole('link',{name:'打开大货产前办理',exact:true}).count()).toBe(0);
   const ungrantedTask=await get('worker-b',taskPath.replace('/api',''));
   expect([403,404]).toContain(ungrantedTask.statusCode);
   await page.getByRole('button',{name:'返回',exact:true}).click();
   await preshrinkLink.waitFor();
   expect(new URL(page.url()).searchParams.get('development')).toBe(ready.sourceId);
   const firstIssue=directory.locator(`a[href*="originalEvent=${issueIds[0]}"]`);
   await firstIssue.click();
   await page.getByRole('heading',{name:'原辅料发出记录 · 只读',exact:true}).waitFor();
   await page.getByText(issueNotes[0]!,{exact:true}).waitFor();
   expect(await page.getByText(issueNotes[1]!,{exact:true}).count()).toBe(0);
   expect(await page.locator('dd').getByText('3 粒',{exact:true}).count()).toBe(1);
   const foreignIssue=await context.request.get(base+`/api/digital-production/orders/${qcReady.id}/bulk-preparation/history?eventId=${issueIds[0]}`);
   expect(foreignIssue.status()).toBe(404);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await firstIssue.waitFor();
   expect(new URL(page.url()).searchParams.get('development')).toBe(ready.sourceId);
   await directory.locator(`a[href*="originalEvent=${issueIds[1]}"]`).click();
   await page.getByText(issueNotes[1]!,{exact:true}).waitFor();
   expect(await page.locator('dd').getByText('5 粒',{exact:true}).count()).toBe(1);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await readEntry('验布报告与质量决定历史').click();
   await directory.locator(`a[href*="originalEvent=${fabricReport.eventId}"]`).click();
   await page.getByRole('heading',{name:'原验布报告 · 只读',exact:true}).waitFor();
   await page.getByText('TEST native quality prerequisite',{exact:true}).waitFor();
   const wrongFamily=new URL(page.url());wrongFamily.searchParams.set('originalEvent',garmentCheck.eventId);
   const [outside]=await Promise.all([page.waitForResponse(response=>new URL(response.url()).searchParams.get('eventId')===garmentCheck.eventId),page.goto(wrongFamily.href)]);
   expect(outside.status()).toBe(404);
   await page.getByRole('alert').waitFor();
   const shipOrigin=new URL(source,base);shipOrigin.searchParams.set('originalStage','production');shipOrigin.searchParams.set('originalCategory','ship_sample');
   await page.goto(shipOrigin.href);
   await directory.locator(`a[href*="originalFactoryId=${shipment.eventId}"]`).click();
   await page.getByRole('heading',{name:'船样寄出 · 只读',exact:true}).waitFor();
   expect(await page.locator('dd').allTextContents()).toEqual(['TEST 真实船样 N01']);
   expect(await page.getByRole('button',{name:'记录已寄出',exact:true}).count()).toBe(0);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="originalFactoryId=${shipment.eventId}"]`).waitFor();
   expect(new URL(page.url()).searchParams.get('originalCategory')).toBe('ship_sample');
   const qcOrigin=new URL(source,base);qcOrigin.searchParams.set('development',qcReady.sourceId);qcOrigin.searchParams.set('originalStage','production');qcOrigin.searchParams.set('originalCategory','qc_progress');
   await page.goto(qcOrigin.href);
   await directory.locator(`a[href*="originalFactoryId=${qcOriginal.recordId}"]`).click();
   await page.getByRole('heading',{name:'QC进度 · 第 1 版 · 只读',exact:true}).waitFor();
   await page.getByText('TEST 原现场进度',{exact:true}).waitFor();
   expect(await page.getByText('TEST 后来的独立进度',{exact:true}).count()).toBe(0);
   await page.getByText('裁剪 35%',{exact:false}).waitFor();
   await page.getByText('TEST 只补原次照片',{exact:true}).waitFor();
   const qcPhoto=page.locator(`a[href*="${photo}"]`),photoHref=await qcPhoto.getAttribute('href');
   expect(await page.locator(`a[href*="${firstQcPhoto}"]`).count()).toBe(1);
   expect(photoHref).toContain(photo);
   const image=await context.request.get(new URL(photoHref!,base).href);
   expect(image.ok()).toBe(true);expect((await sharp(await image.body()).metadata()).width).toBeGreaterThan(0);
   const scopedQcUrl=new URL(page.url());
   expect(scopedQcUrl.searchParams.get('qcProductionId')).toBe(qcExecution.productionId);
   const wrongDecision=new URL(scopedQcUrl);wrongDecision.searchParams.set('qcDecisionId',randomUUID());
   await page.goto(wrongDecision.href);
   await page.getByRole('alert').filter({hasText:'找不到所选厂单的QC原记录或版本'}).waitFor();
   expect(await qcPhoto.count()).toBe(0);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="originalFactoryId=${laterQc.recordId}"]`).click();
   await page.getByRole('heading',{name:'QC进度 · 第 3 版 · 只读',exact:true}).waitFor();
   await page.getByText('TEST 后来的独立进度',{exact:true}).waitFor();
   expect(await qcPhoto.count()).toBe(0);
   const reportId=qcOriginal.reportIds[0];expect(reportId).toBeTruthy();
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await readEntry('本厂单原生产填报').click();
   const report=directory.locator(`a[href*="originalReport=${reportId}"]`);
   await report.click();
   await page.getByRole('heading',{name:'生产填报 · 第 1 版 · 只读',exact:true}).waitFor();
   await page.locator('dd').getByText('2 件',{exact:true}).waitFor();
   expect(new URL(page.url()).pathname).toBe(`/ui/production-reporting/${qcExecution.productionId}`);
   expect(await page.getByRole('button',{name:'保存上报',exact:true}).count()).toBe(0);
   expect(await page.getByRole('button',{name:'Root 修正',exact:true}).count()).toBe(0);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await readEntry('本厂单原生产填报').waitFor();
   const adopted=await preparedBoardOutput(),designer=f.people['sample-designer']!,primary=f.people.merchandiser!;
   const originalOrder=await new DigitalProductionIdentityService(f.db,true).createOrder(designer,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',
    designStyleNo:adopted.sheet.designStyleNo,orderDate:beijingCalendarDate(businessNow()),primaryMerchandiserId:primary.actorId,
    lines:[{formalPoNo:adopted.sheet.designStyleNo,color:'黑',customerDeliveryDate:'2027-03-01',sizes:[{size:'M',quantity:10}]}]}),randomUUID(),adopted.id);
   const adoptionReady=await f.bulkReady('无',undefined,1,f.sourcing,{stopBeforeCompletion:true,existingOrder:{orderId:originalOrder.productionOrderId,sourceId:adopted.id}});
   const beforeBasis=await new BulkPreparationService(f.db).read(f.root,adoptionReady.id);
   const frozen=beforeBasis.publishedBasis?.technicalArtifact;
   if(!frozen||frozen.roundNumber!==1)throw Error('TEST original instruction must have adopted a real round-one technical artifact');
   const historical=await new DigitalDevelopmentService(f.db,true).read(f.root,adoptionReady.sourceId);
   const rounds=boardRounds;
   const draft=await rounds.save(f.root,adoptionReady.sourceId,{expectedDraftVersion:0,revision:{basedOnRound:1,document:historical.document!,origin:'内部发现',
    customerComment:'',internalProblem:'TEST 第二轮修改纸样',explanation:'TEST 已发布制单只能打开原采用成果',categories:['版型'],
    affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板'}},randomUUID());
   await rounds.publish(f.root,adoptionReady.sourceId,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
   expect((await new DigitalDevelopmentService(f.db,true).read(f.root,adoptionReady.sourceId)).roundNumber).toBe(2);
   expect((await new BulkPreparationService(f.db).read(f.root,adoptionReady.id)).publishedBasis).toEqual(beforeBasis.publishedBasis);
   const technicalOrigin=new URL(preparationOrigin.href);technicalOrigin.searchParams.set('development',adoptionReady.sourceId);technicalOrigin.searchParams.set('originalCategory','technical');
   await page.goto(technicalOrigin.href);
   await readEntry('已发布制单第 1 版的采用资料 · 开发第 1 轮').click();
   const adoptedLink=directory.locator(`a[href*="originalTechnicalId=${frozen.id}"]`);
   const adoptedTarget=new URL((await adoptedLink.getAttribute('href'))!,base);
   expect(adoptedTarget.searchParams.get('round')).toBe('1');
   expect(adoptedTarget.searchParams.get('originalTechnicalVersion')).toBe(String(frozen.version));
   await adoptedLink.click();
   await page.getByRole('heading',{name:`原技术成果 · 第 1 轮 v${frozen.version} · 只读`,exact:true}).waitFor();
   await page.getByText('袖长',{exact:true}).waitFor();
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await readEntry('已发布制单第 1 版的采用资料 · 开发第 1 轮').waitFor();
   expect(new URL(page.url()).searchParams.get('development')).toBe(adoptionReady.sourceId);
  }finally{await context.close();}
 },180_000);

 it('opens the explicitly linked rework node and exact original revision without revealing ungranted history',async()=>{
  const ready=await f.bulkReady('无'),cutting=new CuttingSourceService(f.db);
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const [cut]=await cutting.listSources({...f.root,authorizationCapability:'cutting:orders:view'}).then(result=>result.items.filter(item=>item.sourcingCaseId===ready.caseId));
  if(!cut)throw Error('TEST rework requires its own original received order');
  await cutting.record(cutter,cut.cuttingOrderId,{pieceCount:1,actualCutCount:10,attachmentIds:[await f.image(cutter)]},randomUUID());
  const warehouse={...f.people.warehouse!,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
  const receipt=await new ReceivingService(f.db).create(warehouse,{cuttingOrderId:cut.cuttingOrderId,documentQuantity:10,actualQuantity:10,attachmentIds:[await f.image(warehouse)]},randomUUID());
  const qc={...f.people.qc!,authorizationCapability:'rework:initiate',authorizationCapabilities:['rework:initiate']};
  const initiation=new ReworkInitiationService(f.db,'anchor-test');
  const draft=await initiation.createDraft(qc,{receivingBatchId:receipt.value.receivingBatchId,
   styleNo:ready.input.lineItems[0]!.styleNo!,orderQuantity:10,merchandiserUserId:f.people.merchandiser!.actorId,
   processingFactory:{type:'supplier',supplierId:f.supplierId},tailInspectionRequired:false,inspectionReport:completeInspectionReport(),
   problemPart:'袖口',problemDescription:'TEST 原返工问题',reworkQuantity:10,attachmentIds:[await f.image(qc)]},randomUUID());
  const id=draft.value.reworkOrderId;
  await initiation.submit(qc,id,{expectedVersion:draft.value.version},randomUUID());
  const original=(await new ReworkBusinessDetailService(f.db).get(f.root,id,true)).originalNodeEntries?.find(entry=>entry.node==='initiation');
  if(!original)throw Error('TEST rework has no exact original initiation event');
  const denied=await app.inject({method:'GET',url:`/rework-orders/${id}/business-detail?originalNodes=true`,
   headers:{cookie:`dx_rework_session=${await loginRole('sample-designer')}`}});
  expect([403,404]).toContain(denied.statusCode);
  expect(denied.body).not.toContain(original.entryId);
  expect(denied.body).not.toContain('TEST 原返工问题');
  const baseline=await get('root',`/rework-orders/${id}/business-detail`);
  expect(baseline.statusCode).toBe(200);expect(baseline.json()).not.toHaveProperty('originalNodeEntries');
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  try{
   const source='/ui/digital-production?'+new URLSearchParams({workspace:'designer',section:'workspace',development:ready.sourceId,
    area:'records',originalStage:'receiving',originalCategory:'rework'});
   await page.goto(base+source);
   const directory=page.getByLabel('按阶段读取原单据',{exact:true});
   await directory.getByRole('button',{name:'读取此记录',exact:true}).click();
   const href=directory.locator(`a[href*="entryId=${original.entryId}"][href*="node=initiation"]`);
   const [response]=await Promise.all([page.waitForResponse(result=>new URL(result.url()).pathname.endsWith(`/rework-orders/${id}/history/initiation`)),href.click()]);
   expect(response.ok()).toBe(true);
   const detail=await response.json();
   expect(detail).toMatchObject({orderId:id,node:'initiation',entry:{id:original.entryId},
    fields:expect.arrayContaining([{label:'问题描述',value:'TEST 原返工问题'}])});
   const originalStyle=detail.fields.find((field:{label:string;value:string|null})=>field.label==='款号').value;
   expect(originalStyle.toLowerCase()).toBe(ready.input.lineItems[0]!.styleNo!.toLowerCase());
   const originalHeader=page.locator('.rework-history-readonly header');
   await originalHeader.getByText('历史节点 · 只读',{exact:true}).waitFor();
   await originalHeader.getByRole('heading',{name:originalStyle,exact:true}).waitFor();
   expect(new URL(page.url()).pathname).toBe(`/ui/tasks/${id}`);
   await page.getByRole('link',{name:'返回这张订单',exact:true}).click();
   await directory.getByRole('button',{name:'读取此记录',exact:true}).waitFor();
   const returned=new URL(page.url());
   expect(returned.searchParams.get('development')).toBe(ready.sourceId);
   expect(returned.searchParams.get('originalCategory')).toBe('rework');
  }finally{await context.close();}
 });

 it('opens the original approved contract PDF and its signed revision without borrowing the latest version',async()=>{
  const ready=await f.bulkReady('无'),root=f.root;
  const initial=(await f.contracts.getCurrent(root,ready.caseId)).item;
  if(!initial?.pdfAttachmentId)throw Error('TEST owner approval needs its original produced contract');
  const signedAttachment=await f.image(root),returns=new SourcingContractReturnService(f.db);
  const signed=await returns.submit(root,ready.caseId,[signedAttachment],randomUUID(),initial.sourcingContractDocumentId);
  expect(signed.versions).toEqual(expect.arrayContaining([expect.objectContaining({signedContractDocumentId:initial.sourcingContractDocumentId})]));
  const template=(await f.contracts.management.templates(root)).item;
  await f.contracts.management.saveTemplate(root,{...template,expectedVersion:template.templateVersion,
   terms:{...template.terms,payment:'TEST 修订合同付款条件'}},randomUUID());
  const preview=await f.contracts.management.previewInformation(root,ready.caseId);
  const revision=await f.contracts.management.refreshInformation(root,ready.caseId,preview,randomUUID());
  const current=(await f.contracts.generateIfReady(root,ready.caseId,revision)).item;
  expect(current?.contractVersion).toBe(initial.contractVersion+1);
  expect(current?.pdfAttachmentId).not.toBe(initial.pdfAttachmentId);
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
  const page=await context.newPage();// The cold directory loaded at 15.3s in the isolated browser. This test reads two full orders.
  page.setDefaultTimeout(30_000);
  try{
   const source='/ui/digital-production?'+new URLSearchParams({workspace:'designer',section:'workspace',development:ready.sourceId,
    area:'records',originalStage:'preparation',originalCategory:'contract'});
   await page.goto(base+source);
   const directory=page.getByLabel('按阶段读取原单据',{exact:true});
   await directory.locator(`a[href*="originalContract=${initial.sourcingContractDocumentId}"]`).click();
   await page.getByRole('heading',{name:`系统合同 · 第 ${initial.contractVersion} 版 · 只读`,exact:true}).waitFor();
   await page.getByText(initial.contractNumber,{exact:true}).waitFor();
   const pdfLink=page.getByRole('link',{name:'预览所选合同 PDF',exact:true}),pdfHref=await pdfLink.getAttribute('href');
   expect(pdfHref).toContain(initial.pdfAttachmentId);
   const response=await context.request.get(new URL(pdfHref!,base).href);
   expect(response.ok()).toBe(true);expect((await response.body()).subarray(0,4).toString()).toBe('%PDF');
   expect(await page.locator(`a[href*="${signedAttachment}"]`).count()).toBe(1);
   expect(await page.locator(`a[href*="${current!.pdfAttachmentId}"]`).count()).toBe(0);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="originalContract=${revision}"]`).click();
   await page.getByRole('heading',{name:`系统合同 · 第 ${current!.contractVersion} 版 · 只读`,exact:true}).waitFor();
   expect(await page.locator(`a[href*="${signedAttachment}"]`).count()).toBe(0);
   const other=new URL(page.url());other.searchParams.set('originalContract',randomUUID());await page.goto(other.href);
   await page.getByRole('alert').filter({hasText:'找不到所选合同版本'}).waitFor();
   expect(await pdfLink.count()).toBe(0);
   const factory=await f.access.createSupplier(root,CreateSupplierSchema.parse({supplierCode:'TEST-'+randomUUID().slice(0,8).toUpperCase(),supplierType:'factory',
    supplierName:'TEST 原转厂单据',address:'TEST',contractEntityName:'TEST',partyBRepresentative:'TEST',payeeName:'TEST',bankAccount:'TEST0010',bankName:'TEST',changeReason:'TEST 外发原单据'}));
   const requestReason='TEST 转厂只读时须保留的原申请理由';
   await f.sourcing.requestFactoryChange(f.people['production-management']!,ready.caseId,{supplierId:factory.supplierId,unitPrice:'6',changeReason:requestReason},randomUUID());
   const timeline=(await f.sourcing.listTimeline({...root,authorizationCapability:'sourcing:view'},ready.caseId)).items;
   const owner=timeline.find(record=>record.kind==='owner_decision')!,transfer=timeline.find(record=>record.kind==='factory_change_request')!;
   expect(transfer.reason).toBe(requestReason);
   const sourcingUrl=new URL(base+source);sourcingUrl.searchParams.set('originalCategory','sourcing_history');
   await page.goto(sourcingUrl.href);
   await directory.locator(`a[href*="entryId=${owner.entryId}"]`).click();
   await page.getByRole('heading',{name:'最终审批',exact:true}).first().waitFor();
   expect(new URL(page.url()).searchParams.get('entryId')).toBe(owner.entryId);
   await page.getByRole('link',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="relatedEntryId=${transfer.entryId}"]`).click();
   const selected=page.getByRole('region',{name:'所选外发记录',exact:true});
   await selected.getByText(requestReason,{exact:true}).waitFor();
   expect(new URL(page.url()).pathname.endsWith(ready.caseId)).toBe(true);
   await page.getByRole('link',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="relatedEntryId=${transfer.entryId}"]`).waitFor();
   expect(new URL(page.url()).searchParams.get('development')).toBe(ready.sourceId);
   const mismatch=new URL((await directory.locator(`a[href*="relatedEntryId=${transfer.entryId}"]`).getAttribute('href'))!,base);
   mismatch.searchParams.set('relatedEntryId',owner.entryId);await page.goto(mismatch.href);
   await page.getByRole('alert').filter({hasText:'找不到所选的外发原记录'}).waitFor();
   expect(await selected.count()).toBe(0);

   const financeReady=await f.bulkReady('无');
   const financeContract=(await f.contracts.getCurrent(root,financeReady.caseId)).item;
   expect(financeContract?.contractNumber).toBeTruthy();
   const finance=await loginRole('factory-payables'),management=await loginRole('production-management');
   const moneyPath=`/sourcing/cases/${financeReady.caseId}`;
   const submit=(token:string,path:string,payload:object)=>app.inject({
    method:'POST',url:moneyPath+path,payload,
    headers:{cookie:`dx_rework_session=${token}`,'idempotency-key':randomUUID()},
   });
   const reason='TEST 第一轮财务发现原合同总额差异';
   const difference=await submit(finance,'/finance-reconciliations',{expectedContractDocumentId:financeContract!.sourcingContractDocumentId,result:'difference',differenceFields:['total_amount'],differenceReason:reason});
   expect(difference.statusCode,difference.body).toBe(201);
   const reopen=await submit(management,'/exception-decisions',{resolution:'reconcile_again',resolutionReason:'TEST 回原财务重新核对'});
   expect(reopen.statusCode,reopen.body).toBe(201);
   const match=await submit(finance,'/finance-reconciliations',{expectedContractDocumentId:financeContract!.sourcingContractDocumentId,result:'match'});
   expect(match.statusCode,match.body).toBe(201);
   const reconciliations=(await f.sourcing.listTimeline({...root,authorizationCapability:'sourcing:view'},financeReady.caseId)).items.filter(record=>record.kind==='finance_reconciliation');
   expect(reconciliations.map(item=>[item.version,item.result])).toEqual([[1,'difference'],[2,'match']]);
   const [firstFinance,lastFinance]=reconciliations;
   const financeOrigin=new URL(sourcingUrl);
   financeOrigin.searchParams.set('development',financeReady.sourceId);
   await page.goto(financeOrigin.href);
   const financeLink=directory.locator(`a[href*="entryId=${firstFinance!.entryId}"]`);
   await financeLink.click();
   await page.getByText('正在回看：财务核对',{exact:true}).waitFor();
   const readValue=(label:string)=>page.getByText(label,{exact:true}).locator('..').locator('input, textarea').inputValue();
   expect(await readValue('核对结果')).toBe('发现不一致');
   expect(await readValue('核对说明')).toBe(reason);
   expect(await readValue('对应合同')).toBe(financeContract!.contractNumber);
   const exactHistory=moneyPath+`/history/finance?entryId=${firstFinance!.entryId}`;
   const [financeOriginal,ungrantedFinance,foreignFinance]=await Promise.all([
    app.inject({method:'GET',url:exactHistory,headers:{cookie:`dx_rework_session=${finance}`}}),
    get('worker-b',exactHistory),
    get('root',exactHistory.replace(financeReady.caseId,ready.caseId)),
   ]);
   expect(financeOriginal.statusCode).toBe(200);
   expect(financeOriginal.json()).toMatchObject({contractReference:financeContract!.contractNumber,entry:{entryId:firstFinance!.entryId,version:1,result:'difference',reason}});
   expect([403,404]).toContain(ungrantedFinance.statusCode);
   expect(foreignFinance.statusCode).toBe(404);
   await page.getByRole('link',{name:'返回来源',exact:true}).click();
   await financeLink.waitFor();
   expect(new URL(page.url()).searchParams.get('development')).toBe(financeReady.sourceId);
   expect(new URL(page.url()).searchParams.get('originalCategory')).toBe('sourcing_history');
   await directory.locator(`a[href*="entryId=${lastFinance!.entryId}"]`).click();
   await page.getByText('正在回看：财务核对',{exact:true}).waitFor();
   expect(await readValue('核对结果')).toBe('确认与合同一致');
   expect(await readValue('核对说明')).not.toBe(reason);
  }finally{await context.close();}
 },240_000);

 it('keeps the original sample handover receipt through a recipient change without affecting shipping or clocks',async()=>{
  const {id}=await prepareDevelopment(),designer=f.people['sample-designer']!,first=f.people.merchandiser!,second=f.people.ie!;
  const assignment=await f.access.assignRole(f.root,{userId:second.actorId,roleCode:'order_merchandiser',reason:'TEST alternate design handover recipient'});
  let assignmentActive=true;
  const token=await loginRole('sample-designer'),root=tokens.get('root')!;
  const endpoint=`/digital-production/sources/${id}/production-readiness`,sample=endpoint+'/sample-handover';
  const send=(method:'GET'|'POST',url:string,key:string,payload?:unknown,session=token)=>app.inject({method,url,
   headers:{cookie:`dx_rework_session=${session}`,'idempotency-key':key},...(payload?{payload}:{}),
  });
  const clockAndTasks=async()=>{
   const plans=(await f.db.query('SELECT to_jsonb(p) AS value FROM digital_development_sla_plans p WHERE source_id=$1 ORDER BY revision',[id])).rows;
   const tasks=(await f.db.query(`SELECT t.task_id,t.state,a.assignee_id,t.entered_at,t.completed_at,t.created_at
    FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 ORDER BY t.task_id`,[id])).rows;
   const events=(await f.db.query('SELECT event_id,event_kind,occurred_at,recorded_at FROM digital_production_task_events WHERE resource_id=$1 ORDER BY event_id',[id])).rows;
   return {plans,tasks,events};
  };
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  let releaseReceipt!:()=>void;
  const holdReceipt=new Promise<void>(resolve=>{releaseReceipt=resolve;});
  let releaseJourney!:()=>void;
  const holdJourney=new Promise<void>(resolve=>{releaseJourney=resolve;});
  try{
   const latest=await new DigitalDevelopmentService(f.db,true).read(designer,id);
   const body={round:latest.roundNumber!,documentVersion:latest.version,recipientId:first.actorId};
   const firstEvidence=await f.image(designer),secondEvidence=await f.image(designer);
   const selectRecipient=(recipientId:string,expectedVersion:number)=>send('POST',endpoint+'/materials',randomUUID(),{
    kind:'design_handover',state:'ready',scopeRef:'whole',expectedVersion,occurredAt:'2026-11-08T00:00:00Z',
    note:expectedVersion?'TEST 重新交接':'TEST 第一次交接', sourceDocumentVersion:latest.version,recipientId,
    evidenceIds:[expectedVersion?secondEvidence:firstEvidence],
   });
   const empty=await send('GET',sample,'');expect(empty.statusCode).toBe(200);
   expect(empty.json()).toMatchObject({recipient:null,canConfirm:false,current:null,history:[]});
   const firstShare=await selectRecipient(first.actorId,0);expect(firstShare.statusCode,firstShare.body).toBe(200);
   const before=await clockAndTasks();expect(before.tasks.length).toBeGreaterThan(0);
   const invalid=await send('POST',sample,randomUUID(),{...body,round:body.round+1});expect(invalid.statusCode).toBe(409);
   const otherRole=await send('POST',sample,randomUUID(),body,root);expect([403,404]).toContain(otherRole.statusCode);
   await context.addCookies([{name:'dx_rework_session',value:token,url:base}]);
   const page=await context.newPage();
   // Resolve a real in-flight directory read after the handover commits.
   const journey=(url:URL)=>url.pathname.endsWith('/journeys/'+id);
   const oldRead=page.waitForRequest(request=>journey(new URL(request.url())));
   await page.route(journey,async route=>{
    const response=await route.fetch();
    await holdJourney;
    await route.fulfill({response});
   },{times:1});
   await page.goto(`${base}/ui/digital-production?workspace=designer&section=workspace&development=${id}&area=handover`);
   const panel=page.getByRole('region',{name:'样衣交接',exact:true});
   const result=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(sample));
   const previous=await oldRead;
   // A committed receipt must be visible even if a follow-up read cannot finish.
   await panel.getByRole('button',{name:'确认已交样衣',exact:true}).waitFor();
   await page.route(url=>url.pathname.endsWith(sample),async route=>{
    if(route.request().method()==='GET')await holdReceipt;
    await route.continue();
   });
   await panel.getByRole('button',{name:'确认已交样衣',exact:true}).click();
   const submitted=await result;expect(submitted.status()).toBe(200);expect(submitted.request().postDataJSON()).toEqual(body);
   const freshRead=page.waitForResponse(response=>journey(new URL(response.url()))&&response.request().method()==='GET'&&response.request()!==previous);
   releaseJourney();
   const key=await submitted.request().headerValue('idempotency-key');expect(key).toBeTruthy();
   const firstReceipt=(await submitted.json()).receipt;
   expect(firstReceipt).toMatchObject({...body,confirmedBy:designer.actorId});
   const completed=panel.locator('[data-receipt="shared"]').filter({hasText:/已交样衣 ·/});
   await completed.waitFor();
   releaseReceipt();
   expect(await completed.innerText()).toContain(firstReceipt.recipientName??'接收跟单');
   const recipientToken=await loginRole('merchandiser');
   const inbox=await send('GET',endpoint,'',undefined,recipientToken);
   expect(inbox.statusCode,inbox.body).toBe(200);
   expect(inbox.json().sampleReceipt).toEqual({round:body.round,documentVersion:latest.version,
    confirmedByName:firstReceipt.confirmedByName,occurredAt:firstReceipt.occurredAt});
   const rejected=await send('POST',sample,randomUUID(),body,recipientToken);
   expect([403,404]).toContain(rejected.statusCode);
   await page.getByRole('button',{name:'已保存的开发单 A4',exact:true}).click();
   await page.getByRole('region',{name:'已保存的开发单',exact:true}).waitFor();
   expect((await freshRead).status()).toBe(200);
   await page.getByRole('button',{name:'客户样板确认',exact:true}).click();
   await page.locator('details[open]').filter({has:page.getByRole('heading',{name:'客户评语',exact:true})}).waitFor({timeout:5000});
   const repeat=await send('POST',sample,randomUUID(),body);expect(repeat.statusCode).toBe(200);expect(repeat.json().receipt).toEqual(firstReceipt);
   const reassigned=await selectRecipient(second.actorId,1);expect(reassigned.statusCode,reassigned.body).toBe(200);
   const afterReassignment=await send('GET',sample,'');expect(afterReassignment.json()).toMatchObject({recipient:{id:second.actorId},current:null,canConfirm:true,history:[firstReceipt]});
   const stale=await send('POST',sample,randomUUID(),body);expect(stale.statusCode).toBe(409);
   const retry=await send('POST',sample,key!,body);expect(retry.json()).toMatchObject({handover:{recipient:{id:second.actorId},current:null},receipt:firstReceipt});
   const secondBody={...body,recipientId:second.actorId};
   const secondResult=await send('POST',sample,randomUUID(),secondBody);
   expect(secondResult.statusCode).toBe(200);expect(secondResult.json().receipt.eventId).not.toBe(firstReceipt.eventId);
   expect(secondResult.json().handover.history.map((row:{recipientId:string})=>row.recipientId)).toEqual([second.actorId,first.actorId]);
   await f.access.revokeRole(f.root,assignment.assignmentId,'TEST remove the new recipient’s original role');
   assignmentActive=false;
   const revoked=await send('GET',sample,'');
   expect(revoked.json()).toMatchObject({recipient:null,current:null,canConfirm:false,history:[secondResult.json().receipt,firstReceipt]});
   const records=(await f.db.query("SELECT id FROM audit_events WHERE entity_type='digital_development_handover' AND entity_id=$1",[id])).rows;
   expect(records).toHaveLength(2);
   const initialHandover=firstShare.json().history.find((fact:{kind:string})=>fact.kind==='design_handover');
   expect(initialHandover).toMatchObject({version:1,recipientId:first.actorId,evidenceIds:[firstEvidence]});
   const source='/ui/digital-production?'+new URLSearchParams({workspace:'designer',section:'workspace',development:id,
    area:'records',originalStage:'preparation',originalCategory:'preparation'});
   await page.goto(base+source);
   const directory=page.getByLabel('按阶段读取原单据',{exact:true});
   await directory.locator(`a[href*="originalMaterial=${initialHandover.recordId}"][href*="originalMaterialVersion=1"]`).click();
   await page.getByRole('heading',{name:/第 1 版 · 只读/}).waitFor();
   await page.getByText('TEST 第一次交接',{exact:true}).waitFor();
   const signed=page.getByRole('link',{name:'原凭证 1',exact:true}),signedHref=await signed.getAttribute('href');
   expect(signedHref).toContain(firstEvidence);expect(signedHref).not.toContain(secondEvidence);
   const downloaded=await context.request.get(new URL(signedHref!,base).href);
   expect(downloaded.ok()).toBe(true);expect((await sharp(await downloaded.body()).metadata()).width).toBeGreaterThan(0);
   const wrongVersion=new URL(page.url());wrongVersion.searchParams.set('originalMaterialVersion','99');await page.goto(wrongVersion.href);
   await page.getByRole('alert').filter({hasText:'找不到所选物料原记录或版本'}).waitFor();
   expect(await signed.count()).toBe(0);
   await page.getByRole('button',{name:'返回来源',exact:true}).click();
   await directory.locator(`a[href*="originalMaterial=${initialHandover.recordId}"][href*="originalMaterialVersion=1"]`).waitFor();
   expect(await clockAndTasks()).toEqual(before);
  }finally{
   releaseReceipt();releaseJourney();
   await context.close();
   if(assignmentActive)await f.access.revokeRole(f.root,assignment.assignmentId,'TEST teardown alternate handover recipient');
  }
 });
 it('R02 records changed source-only materials only on actual sharing without an order',async()=>{
  const {id}=await prepareDevelopment(true,undefined,true),designer=f.people['sample-designer']!,recipient=f.people.merchandiser!;
  const forms=new DigitalDevelopmentService(f.db,true),source=await forms.read(designer,id);
  const readiness=new ProductionReadinessService(f.db),resource={kind:'source' as const,id};
  const token=await loginRole('sample-designer'),url=`/digital-production/sources/${id}/production-readiness/sample-handover`;
  const view=async()=>{
   const response=await app.inject({method:'GET',url,headers:{cookie:`dx_rework_session=${token}`}});
   expect(response.statusCode,response.body).toBe(200);
   return response.json();
  };
  const events=async()=> (await f.db.query(`SELECT id,after_state FROM audit_events WHERE entity_type='digital_development_handover'
   AND entity_id=$1 AND action='design_electronic_documents_shared' ORDER BY created_at,id`,[id])).rows;
  await readiness.record(designer,resource,{
   kind:'design_handover',state:'ready',scopeRef:'whole',expectedVersion:0,occurredAt:'2026-11-08T00:00:42Z',note:'TEST original design materials',
   sourceDocumentVersion:source.version,recipientId:recipient.actorId,evidenceIds:[],quantities:[],
  },randomUUID());
  expect((await view()).electronic).toEqual([
   expect.objectContaining({kind:'materials',state:'shared',version:source.version,receipt:expect.objectContaining({recipientId:recipient.actorId})}),
   expect.objectContaining({kind:'order_quantities',state:'not_applicable'}),expect.objectContaining({kind:'quotation',state:'incomplete'}),
  ]);
  expect(await events()).toEqual([]);
  const vendor=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-R2-S',supplierName:'TEST-R2-S',supplierType:'fabric',changeReason:'TEST 原选商'}));
  const item={materialId:randomUUID(),name:'TEST 黑纽扣',supplier:'TEST-R2-S',category:'辅料' as const,label:'纽扣',specification:'12 mm',
   color:'黑',consumption:'',quantity:'160',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',designerUsage:'4',supplierReference:vendor,
   width:'',weight:'',composition:'',expectedDate:null,available:false,designerHasMaterial:true,requiredThisRound:true,samplePurpose:'车缝' as const};
  const changed=await forms.changeProductionMaterial(designer,id,{expectedDocumentVersion:source.version,roundNumber:1,lines:[],lineIds:[],action:'增加',material:item},randomUUID());
  expect((await view()).electronic[0]).toMatchObject({state:'waiting_recipient',version:changed.version});
  const post=async(expectedVersion:number)=>{
   const response=await app.inject({method:'POST',url:url.replace('sample-handover','materials'),
    headers:{cookie:`dx_rework_session=${token}`,'idempotency-key':randomUUID()},payload:{
    kind:'design_handover',state:'ready',scopeRef:'whole',expectedVersion,occurredAt:'2026-11-08T00:00:42Z',note:'TEST 补充交接说明',
    sourceDocumentVersion:changed.version,recipientId:recipient.actorId,evidenceIds:[],quantities:[],
   }});
   expect(response.statusCode,response.body).toBeLessThan(300);
  };
  await post(1);
  const shared=await view();
  expect(shared.electronic[0]).toMatchObject({state:'shared',version:changed.version,receipt:{version:changed.version,recipientId:recipient.actorId}});
  expect(Date.parse(shared.electronic[0].receipt.at)).toBeGreaterThan(Date.parse('2026-11-08T00:00:42Z'));
  expect(shared.electronic[1]).toMatchObject({state:'not_applicable'});
  await post(2);
  expect((await view()).electronic).toEqual(shared.electronic);
  expect(await events()).toHaveLength(1);
 });
 it('R02 keeps the original sample and independent PO time while sharing changed materials without backdating',async()=>{
  const {id}=await prepareDevelopment(true,undefined,true),designer=f.people['sample-designer']!,recipient=f.people.merchandiser!;
  const forms=new DigitalDevelopmentService(f.db,true),source=await forms.read(designer,id);
  const readiness=new ProductionReadinessService(f.db),resource={kind:'source' as const,id};
  const token=await loginRole('sample-designer'),url=`/digital-production/sources/${id}/production-readiness/sample-handover`;
  const view=async()=>{
   const response=await app.inject({method:'GET',url,headers:{cookie:`dx_rework_session=${token}`}});
   expect(response.statusCode,response.body).toBe(200);
   return response.json();
  };
  const events=async()=> (await f.db.query(`SELECT id,after_state FROM audit_events WHERE entity_type='digital_development_handover'
   AND entity_id=$1 AND action='design_electronic_documents_shared' ORDER BY created_at,id`,[id])).rows;
  // An old page can still send an earlier date. The original handover is
  // timed at its first submission and survives later updates to the materials.
  const started=businessNow().getTime();
  await readiness.record(designer,resource,{
   kind:'design_handover',state:'ready',scopeRef:'whole',expectedVersion:0,occurredAt:'2026-11-08T00:00:42Z',note:'TEST original design materials',
   sourceDocumentVersion:source.version,recipientId:recipient.actorId,evidenceIds:[],quantities:[],
  },randomUUID());
  const submittedBy=businessNow().getTime();
  const first=await view(),originalAt=first.electronic[0].receipt.at;
  expect(Date.parse(originalAt)).toBeGreaterThanOrEqual(started);
  expect(Date.parse(originalAt)).toBeLessThanOrEqual(submittedBy);
  expect(originalAt).not.toBe('2026-11-08T00:00:42.000Z');
  expect(first.electronic).toEqual([
   expect.objectContaining({kind:'materials',state:'shared',version:source.version,receipt:expect.objectContaining({recipientId:recipient.actorId})}),
   expect.objectContaining({kind:'order_quantities',state:'not_applicable'}),expect.objectContaining({kind:'quotation',state:'incomplete'}),
  ]);
  expect(await events()).toEqual([]);
  await new DigitalProductionAccessService(f.db).setCustomerDefault(f.root,'PD',recipient.actorId);
  const order=await new DigitalProductionIdentityService(f.db,true).createOrder(designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:source.designStyleNo,orderDate:beijingCalendarDate(businessNow()),
   lines:[{formalPoNo:source.designStyleNo,color:'黑',customerDeliveryDate:beijingCalendarDate(new Date(businessNow().getTime()+60*86400000)),
    sizes:[{size:'M',quantity:40}]}],
  }),randomUUID(),id);
  expect((await view()).electronic[1]).toMatchObject({kind:'order_quantities',state:'shared',version:order.version,receipt:{recipientId:recipient.actorId,version:order.version}});
  expect((await view()).electronic[2]).toMatchObject({kind:'quotation',state:'incomplete',version:null});

  const before=await view(),sample=await readiness.confirmSampleHandover(designer,id,{round:before.round,documentVersion:before.documentVersion,recipientId:recipient.actorId},randomUUID());
  const scope=await forms.readDocument(designer,id,undefined,true),lines=scope.productionChange!.lines;
  const vendor=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:'TEST-R2-M',supplierName:'TEST-R2-M',supplierType:'fabric',changeReason:'TEST 原选商'}));
  const item={materialId:randomUUID(),name:'TEST 黑纽扣',supplier:'TEST-R2-M',category:'辅料' as const,label:'纽扣',specification:'12 mm',
   color:'黑',consumption:'',quantity:'160',quantityUnit:'粒',pricingUnit:'粒',unitPrice:'0.35',designerUsage:'4',supplierReference:vendor,
   width:'',weight:'',composition:'',expectedDate:null,available:false,designerHasMaterial:true,requiredThisRound:true,samplePurpose:'车缝' as const};
  const input={preview:scope.productionChange!.preview,expectedDocumentVersion:source.version,roundNumber:1,lines,lineIds:[lines[0]!.lineId],action:'增加' as const,material:item};

  const changed=await forms.changeProductionMaterial(designer,id,input,randomUUID());
  const context=await browser.newContext();
  try{
   await context.addCookies([{name:'dx_rework_session',value:token,url:base}]);
   const page=await context.newPage();
   await page.goto(`${base}/ui/digital-production?workspace=designer&section=workspace&development=${id}&area=handover`);
   const section=page.getByRole('region',{name:'交资料',exact:true});
   const correct=async(note:string)=>{
    await section.getByRole('button',{name:'核对已有交接并订正'}).click({timeout:8000});
    await section.getByLabel('本次情况 / 订正原因',{exact:true}).fill(note,{timeout:5000});
    const saved=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/production-readiness/materials'),{timeout:9000});
    await section.getByRole('button',{name:'保存原交接记录'}).click({timeout:5000});
    const response=await saved;expect(response.status(),await response.text()).toBe(200);
   };
   await correct('TEST R02 补原交接备注');
   const revised=await view(),receipt=revised.electronic[0].receipt;
   expect(revised.current).toEqual(sample.receipt);
   expect(revised.history).toHaveLength(1);
   expect(revised.electronic[1]).toEqual(before.electronic[1]);
   expect(revised.electronic[0]).toMatchObject({state:'shared',version:changed.version,receipt:{version:changed.version,recipientId:recipient.actorId}});
   expect(Date.parse(receipt.at)).toBeGreaterThanOrEqual(Date.parse(sample.receipt.occurredAt));
   const witness=(await events()).filter(e=>e.after_state.bases.some((b:{kind:string})=>b.kind==='materials'));
   expect(witness).toEqual([expect.objectContaining({id:receipt.id,after_state:expect.objectContaining({at:receipt.at})})]);
   const delivered=await readiness.read(recipient,{kind:'order',id:order.productionOrderId});
   expect(Date.parse(delivered.facts.find(fact=>fact.kind==='design_handover')!.occurredAt!)).toBeGreaterThanOrEqual(Date.parse(sample.receipt.occurredAt));
   expect(delivered.history.find(fact=>fact.kind==='design_handover'&&fact.version===1)?.occurredAt).toBe(originalAt);
   expect(delivered.facts.find(fact=>fact.kind==='design_handover')?.handoverMaterials).toContainEqual(expect.objectContaining({name:item.name,quantity:'160',productionLineIds:input.lineIds}));
   await page.reload();
   await correct('TEST R02 再次补充说明');
   expect((await view()).electronic).toEqual(revised.electronic);
   expect((await view()).current).toEqual(sample.receipt);
   const afterNote=await readiness.read(recipient,{kind:'order',id:order.productionOrderId});
   expect(afterNote.facts.find(fact=>fact.kind==='design_handover')!.occurredAt)
    .toBe(delivered.facts.find(fact=>fact.kind==='design_handover')!.occurredAt);
   expect(afterNote.history.find(fact=>fact.kind==='design_handover'&&fact.version===1)?.occurredAt).toBe(originalAt);
  }finally{await context.close();}
 });
 it('shares authoritative quantities and quotation versions only after the original authorized writes',async()=>{
  const {id}=await prepareDevelopment(true,undefined,true),designer=f.people['sample-designer']!,recipient=f.people.merchandiser!,worker=f.people['pattern-room-worker']!;
  const forms=new DigitalDevelopmentService(f.db,true),source=await forms.read(designer,id);
  const readiness=new ProductionReadinessService(f.db),resource={kind:'source' as const,id};
  const token=await loginRole('sample-designer'),url=`/digital-production/sources/${id}/production-readiness/sample-handover`;
  const view=async()=>{
   const response=await app.inject({method:'GET',url,headers:{cookie:`dx_rework_session=${token}`}});
   expect(response.statusCode,response.body).toBe(200);
   return response.json();
  };
  const events=async()=> (await f.db.query(`SELECT id,after_state FROM audit_events WHERE entity_type='digital_development_handover'
   AND entity_id=$1 AND action='design_electronic_documents_shared' ORDER BY created_at,id`,[id])).rows;
  await readiness.record(designer,resource,{
   kind:'design_handover',state:'ready',scopeRef:'whole',expectedVersion:0,occurredAt:'2026-11-08T00:00:00Z',note:'TEST original design materials',
   sourceDocumentVersion:source.version,recipientId:recipient.actorId,evidenceIds:[],quantities:[],
  },randomUUID());
  expect((await view()).electronic).toEqual([
   expect.objectContaining({kind:'materials',state:'shared',version:source.version,receipt:expect.objectContaining({recipientId:recipient.actorId})}),
   expect.objectContaining({kind:'order_quantities',state:'not_applicable'}),expect.objectContaining({kind:'quotation',state:'incomplete'}),
  ]);
  expect(await events()).toEqual([]);
  await new DigitalProductionAccessService(f.db).setCustomerDefault(f.root,'PD',recipient.actorId);
  const order=await new DigitalProductionIdentityService(f.db,true).createOrder(designer,DigitalOrderCreateSchema.parse({
   customerCode:'PD',productGroup:'男装',designStyleNo:source.designStyleNo,orderDate:beijingCalendarDate(businessNow()),
   lines:[{formalPoNo:source.designStyleNo,color:'黑',customerDeliveryDate:beijingCalendarDate(new Date(businessNow().getTime()+60*86400000)),
    sizes:[{size:'M',quantity:7},{size:'L',quantity:3}]}],
  }),randomUUID(),id);
  expect((await view()).electronic[1]).toMatchObject({kind:'order_quantities',state:'shared',version:order.version,receipt:{recipientId:recipient.actorId,version:order.version}});
  expect((await view()).electronic[2]).toMatchObject({kind:'quotation',state:'incomplete',version:null});
  const quotes=new DigitalQuotationService(f.db,true),rowId=randomUUID();
  const draft=await quotationHistory(f.db).seed(designer,resource,{expectedVersion:0,document:{fabricType:'针织',productCategory:'上衣',monthSeries:'',date:'2026-11-08',currency:'人民币',
   rows:[{rowId,section:'主料',category:'',name:'TEST面料',specification:'40支',unit:'米',supplier:'TEST',consumption:'',unitPrice:'8'}],
   freight:'0',cm:'0',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'0',imageAttachmentIds:[],
  },assignments:[{rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:designer.actorId,priceRole:'sample_designer'}]});
  const priced=await quotationHistory(f.db).prior(worker,resource,rowId,{expectedVersion:draft.version,consumption:'1'});
  expect((await view()).electronic[2]).toMatchObject({kind:'quotation',state:'incomplete',version:null});
  const confirmed=await quotes.confirm(designer,resource,QuotationConfirmationSchema.parse({
   expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'20',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',
   taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 真实业务确认入口及签名',workbenchPricing:{field:'customerUnitPrice',value:'20'},confirmedAt:'2026-11-08T00:00:00Z',
  }),randomUUID());
  expect((await view()).electronic[2]).toMatchObject({kind:'quotation',state:'shared',version:confirmed.confirmedVersion,receipt:{recipientId:recipient.actorId}});
  const history=await events();expect(history).toHaveLength(2);
  expect(history.flatMap(row=>row.after_state.bases).map(row=>[row.kind,row.id,row.version])).toEqual([
   ['order_quantities',order.productionOrderId,order.version],['quotation',confirmed.quoteId,confirmed.confirmedVersion],
  ]);
  await view();expect(await events()).toEqual(history);
 });
 it('lets the original designer update only the required accessory forecast from the workbench',async()=>{
  const accessoryId=randomUUID(),prepared=await prepareDevelopment(true,accessoryId);
  const context=await browser.newContext({viewport:{width:1165,height:1003}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage();
  try {
   await page.goto(`${base}/ui/digital-production?workspace=designer&section=workspace&development=${prepared.id}`);
   await page.getByRole('button',{name:'轮次与记录',exact:true}).click();
   const fabric=page.locator(`#material-${prepared.materialId}`),accessory=page.locator(`#material-${accessoryId}`);
   await fabric.waitFor();
   expect(await fabric.getByRole('button',{name:'修改辅料预计到料日期'}).count()).toBe(0);
   const edit=accessory.getByRole('button',{name:'修改辅料预计到料日期',exact:true});
   await edit.click();
   const date=accessory.getByLabel('辅料预计到料日期',{exact:true});
   expect(await date.inputValue()).toBe('2027-01-01');
   expect(await accessory.getByLabel('实际发生时间').count()).toBe(0);
   await date.fill('2027-01-03');
   const receipt=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith(`/materials/${accessoryId}/events`));
   await accessory.getByRole('button',{name:'保存预计日期',exact:true}).click();
   const response=await receipt;
   expect(response.status()).toBe(200);
   expect(response.request().postDataJSON()).toEqual({action:'修改预计日期',expectedRound:1,expectedVersion:2,expectedMaterialRevision:0,expectedDate:'2027-01-03',note:''});
   expect(await response.json()).toMatchObject({sourceId:prepared.id,materialEvents:[{materialId:accessoryId,action:'修改预计日期',expectedDate:'2027-01-03',occurredAt:null,occurredDate:null}]});
   await accessory.getByText('修改预计日期 · 2027-01-03',{exact:false}).waitFor();
   await expect.poll(()=>edit.evaluate(element=>element===document.activeElement)).toBe(true);
   await edit.click();
   expect(await date.inputValue()).toBe('2027-01-03');
   await accessory.getByRole('button',{name:'取消',exact:true}).click();
   await expect.poll(()=>edit.evaluate(element=>element===document.activeElement)).toBe(true);
  } finally {await context.close();}
 });
 it('keeps reserved draft facts and published revision edits separate from actual material receipt',async()=>{
  const actor=f.people['sample-designer']!,token=await loginRole('sample-designer');
  const identity=new DigitalProductionIdentityService(f.db,true);
  const {sourceId:draft}=await identity.createSource(actor,{developmentType:'头版',designStyleNo:'TEST-DRAFT-'+randomUUID(),temporaryStyleNo:null,customerCode:'PD'},randomUUID(),true);
  const command=(path:string,input:object)=>app.inject({method:'PUT',url:`/digital-production/sources/${path}`,headers:{cookie:`dx_rework_session=${token}`,'idempotency-key':randomUUID()},payload:input});
  const document=initialDevelopmentDocument(),fabric={...document.materials[0]!,fabricType:'梭织' as const,name:'TEST面料'};
  const accessory={...fabric,materialId:randomUUID(),category:'辅料' as const,label:'辅料',name:'TEST辅料',auxiliaryKind:'普通辅料' as const};
  const physical=await command(`${draft}/development`,{expectedVersion:0,document:{...document,materials:[{...fabric,available:true},accessory]}});
  expect(physical.statusCode).toBe(400);expect(physical.body).toContain('不能登记或改写实到');
  const fabricForecast=await command(`${draft}/development`,{expectedVersion:0,document:{...document,materials:[{...fabric,expectedDate:'2027-01-03'},accessory]}});
  expect(fabricForecast.statusCode).toBe(400);expect(fabricForecast.body).toContain('预计到料日期只可填在辅料资料');
  const response=await command(`${draft}/development`,{expectedVersion:0,document:{...document,materials:[fabric,{...accessory,expectedDate:'2027-01-03'}]}});
  expect(response.statusCode,response.body).toBe(200);
  expect(response.json()).toMatchObject({sourceId:draft,status:'draft',version:1,materialEvents:[],document:{materials:[{available:false,expectedDate:null},{available:false,expectedDate:'2027-01-03'}]}});
  const tally=await app.inject({method:'GET',url:'/digital-production/sources/drafts?view=count&search=TEST-DRAFT-',headers:{cookie:`dx_rework_session=${token}`}});
  expect(tally.statusCode).toBe(200);
  expect(tally.json()).toEqual({items:[],page:1,total:1,hasNext:false});
  const prepared=await preparedBoardOutput(randomUUID());
  const original=await new DigitalDevelopmentService(f.db,true).read(actor,prepared.id);
  const materials=original.document!.materials.map(material=>material.category==='辅料'?{...material,available:true}:material);
  const revise=await command(`${prepared.id}/development/round-draft`,{expectedDraftVersion:0,revision:{basedOnRound:1,document:{...original.document,materials},origin:'内部发现',customerComment:'',internalProblem:'TEST actual material stays with clerk',explanation:'TEST intact receipt',categories:['版型'],affectedNodes:['纸样'],outputKind:'整件样板'}});
  expect(revise.statusCode,revise.body).toBe(400);
  expect(revise.body).toContain('不能登记或改写实到');
  expect((await new DevelopmentRoundService(f.db,true).read(actor,prepared.id)).draft).toBeNull();
 });
 it('R06 original cutter cannot create extra paper tasks and releases one sewing task through the signed page',async()=>{
  tokens.set('pattern-room-worker',await loginRole('pattern-room-worker'));
  const {id}=await preparedBoardOutput(undefined,true,true);
  const state=await execution.read(f.root,id),cut=state.tasks.find(t=>t.taskKind==='development_cutting')!;
  const prior=state.technical!.artifacts.find(a=>a.status==='published')!;
  const actor=f.people['pattern-room-worker']!;
  const ctx=await browser.newContext({viewport:{width:1165,height:920}});
  try{
   await ctx.addCookies([{name:'dx_rework_session',value:tokens.get('pattern-room-worker')!,url:base}]);
   const page=await ctx.newPage();page.setDefaultTimeout(12000);
   const show=(taskId:string)=>page.goto(base+'/ui/digital-production?task='+taskId+'&taskView=handle');
   await show(cut.taskId);
   const submit=page.getByRole('button',{name:'裁板做好，交给下一位',exact:true});
   await submit.waitFor();
   expect(await page.getByRole('button',{name:'缺纸样资料'}).count()).toBe(0);
   const endpoint=base+'/api/digital-production/sources/'+id+'/execution/';
   for(const path of ['request-missing','request-missing','fill-missing']){
    const response=await page.request.post(endpoint+'technical/'+path,{headers:{'idempotency-key':randomUUID()},data:{
     taskId:cut.taskId,kind:'尺寸',detail:'袖口 M 码',version:prior.version,artifactSetId:prior.artifactSetId}});
    expect(response.status()).toBe(404);
   }
   const board=await get('pattern-room-supervisor','/digital-production/workspaces/pattern?scope=all&search='+encodeURIComponent(state.sheet.designStyleNo));
   expect(board.statusCode).toBe(200);
   expect(board.body).toContain(cut.taskId);
   expect(board.body).not.toContain('纸样补缺');
   await page.reload();
   await submit.waitFor();
   const saved=page.waitForResponse(r=>r.url().endsWith('/execution/complete')&&r.request().method()==='POST');
   await submit.click();
   const result=await saved;
   expect(result.status(),await result.text()).toBe(200);
   const final=await execution.read(f.root,id);
   expect(final.cuttingBasis?.filter(b=>b.taskId===cut.taskId).map(b=>b.version)).toEqual([prior.version]);
   expect(final.tasks.filter(t=>t.taskKind==='development_pattern')).toHaveLength(1);
   expect(final.tasks.filter(t=>t.taskKind==='development_sewing')).toHaveLength(1);
   expect((await execution.read(actor,id)).technical?.artifacts.find(a=>a.version===prior.version)?.body).toEqual(prior.body);
  }finally{await ctx.close();}
 });
 it('S11 keeps completed cutting on the adopted paper and excludes a later report from the earlier document',async()=>{
  const {id,sheet}=await preparedBoardOutput(undefined,true);
  const original=await execution.read(f.root,id),cut=original.tasks.find(t=>t.taskKind==='development_cutting')!;
  const before=original.technical!.artifacts.find(a=>a.status==='published')!;
  const changed=structuredClone(sheet.document!);changed.measurements[0]!.values=['72'];
  const draft=await boardRounds.save(f.root,id,{expectedDraftVersion:0,revision:{basedOnRound:1,document:changed,origin:'内部发现',
    customerComment:'',internalProblem:'TEST 新一轮尺寸',explanation:'TEST 实际采用不能随第二轮改变',categories:['版型'],
    affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板'}},randomUUID());
  await boardRounds.publish(f.root,id,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
  const later=await execution.read(f.root,id);
  expect(later.sheet.roundNumber).toBe(2);
  const file=await f.image(f.root);
  await execution.recordUploadPurpose(f.root,id,file,'面料报告');
  const {reportId}=await execution.report(f.root,id,{materialIds:[changed.materials[0]!.materialId],recommendation:'建议停用',note:'TEST 第二轮独有质量报告',attachmentIds:[file]},randomUUID()) as {reportId:string};
  const active=await execution.read(f.root,id);
  expect(active.fabricCases.some(r=>r.payload.note==='TEST 第二轮独有质量报告')).toBe(true);
  const held='面料停用／质量决定待处理';
  expect(active.materialReadiness.some(m=>m.missing.includes(held))).toBe(true);
  const originalMaterials=await new DigitalDevelopmentService(f.db,true).readDocument(f.root,id,1,true);
  expect(originalMaterials.materialReadiness?.some(m=>m.missing.includes(held))).toBe(false);
  const context=await browser.newContext({viewport:{width:1165,height:910}});
  try{
   await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
   const page=await context.newPage();page.setDefaultTimeout(12000);
   await page.goto(base+`/ui/digital-production?task=${cut.taskId}&taskView=read`);
   const panel=page.locator('.task-workbench-sample');
   await panel.getByText(/开发第 1 轮 · 资料版本/).first().waitFor();
   const text=await panel.textContent();
   expect.soft(text).toContain('袖长 · 65');
   expect.soft(text).toContain('1.44 米');
   expect.soft(await panel.locator('a').evaluateAll(links=>links.map(a=>a.href))).toEqual(expect.arrayContaining([expect.stringContaining(before.body.pltAttachmentIds[0]!)]));
   await page.getByRole('button',{name:'本单资料',exact:true}).click();
   await page.getByRole('button',{name:'面辅料与检测报告',exact:true}).click();
   const body=page.locator('.order-document-container');
   await body.getByRole('heading',{name:'面辅料与检测报告',exact:true}).waitFor();
   expect(await body.innerText()).not.toContain('TEST 第二轮独有质量报告');
   expect((await execution.read(f.root,id)).tasks.find(t=>t.taskId===cut.taskId)?.state).toBe('completed');
   const stop=await execution.decideFabric(f.root,id,{reportId,expectedDecisionId:null,decision:'停止使用',note:'TEST 保持质量拦截'},randomUUID());
   expect(stop).toBeTruthy();
   const stopped=await execution.read(f.root,id);
   expect(stopped.materialReadiness.some(m=>m.missing.includes(held))).toBe(true);
   await expect(execution.decideFabric(f.root,id,{reportId,expectedDecisionId:null,decision:'允许使用',note:'TEST 过时的准用'},randomUUID())).rejects.toThrow('新的决定');
   const prior=stopped.fabricCases.find(item=>item.reportId===reportId)!;
   await execution.decideFabric(f.root,id,{reportId,expectedDecisionId:prior.decisionId,decision:'允许使用',note:'TEST 核清后原报告准用'},randomUUID());
   expect((await execution.read(f.root,id)).materialReadiness.some(m=>m.missing.includes(held))).toBe(false);
  }finally{await context.close();}
 });
 it("inherits the original verified material occurrence when a new round explicitly retains the completed check",async()=>{
  const {id:sourceId}=await preparedBoardOutput();
  const old=await new DigitalDevelopmentService(f.db,true).read(f.root,sourceId);
  const check=(await f.db.query("SELECT t.task_id,t.completed_at FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_materials' AND t.route_version=1 AND t.state='completed'",[sourceId])).rows[0]!;
  expect(check).toBeDefined();expect(check.completed_at).not.toBeNull();
  const rounds=boardRounds;
  const draft=await rounds.save(f.root,sourceId,{expectedDraftVersion:0,revision:{basedOnRound:1,document:old.document!,origin:'内部发现',customerComment:'',internalProblem:'TEST only pattern changes; verified material check retained',explanation:'TEST preserve actual occurrence of inherited material',categories:['版型'],affectedNodes:['纸样'],outputKind:'整件样板'}},randomUUID());
  await rounds.publish(f.root,sourceId,{expectedDraftVersion:draft.draftVersion,basedOnRound:1},randomUUID());
  expect((await rounds.read(f.root,sourceId)).rounds[0]!.inherited.development_materials.taskId).toBe(check.task_id);
  const current=await new DigitalJourneyQuery(f.db).read(f.root,sourceId,2);
  const material=current.stages.flatMap(stage=>stage.nodes).find(node=>node.instanceId===`material:${old.document!.materials[0]!.materialId}:2`)!;
  expect(material).toMatchObject({state:'completed',round:2,actualAt:check.completed_at.toISOString(),actualQuality:'verified'});

  const context=await browser.newContext({viewport:{width:1165,height:1003}});
  await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
  const page=await context.newPage(),writes:string[]=[];
  page.on('request',request=>{if(request.method()!=='GET'&&new URL(request.url()).pathname.startsWith(`/api/digital-production/sources/${sourceId}/development`))writes.push(request.method());});
  try {
   const detail=`${base}/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`;
   const historical=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith(`/sources/${sourceId}/development`)&&new URL(response.url()).searchParams.get('round')==='1');
   await page.goto(`${detail}&round=1`);
   expect(await (await historical).json()).toMatchObject({sourceId,roundNumber:1,latestRoundNumber:2,version:old.version,canEdit:false,document:old.document});
   await page.getByRole('button',{name:'轮次与记录',exact:true}).click();
   expect(await page.getByLabel('查看轮次').inputValue()).toBe('1');
   expect(await page.getByRole('button',{name:/编辑版单|发起复版|继续复版|保存草稿/}).count()).toBe(0);
   await page.getByLabel('查看轮次').selectOption('2');
   await page.getByRole('button',{name:'发起复版',exact:true}).waitFor();
   expect(new URL(page.url()).searchParams.get('round')).toBe('2');
   expect(writes).toEqual([]);
  } finally {await context.close();}
 });
 it("R5 blocks publication during quote loading, failed or unconfigured reads and publishes with the recovered native quote",async()=>{
  const context=await browser.newContext({viewport:{width:1165,height:1003}});
  await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  let release!:()=>void;const held=new Promise<void>(done=>{release=done;});
  let mode:'loading'|'failed'|'unconfigured'|'ready'='loading',publishes=0;
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==base&&!['data:','blob:'].includes(url.protocol))return route.abort();
   if(request.method()==='POST'&&url.pathname.endsWith(`/sources/${draftId}/development/publish`))publishes++;
   if(/\/pattern-room\/category-options\/[^/]+\/quote$/.test(url.pathname)){
    if(mode==='loading')await held;
    if(mode==='failed'||mode==='unconfigured')return route.fulfill({status:mode==='failed'?503:409,contentType:'application/json',body:JSON.stringify({error:{code:mode==='failed'?'SERVICE_UNAVAILABLE':'PRICE_NOT_CONFIGURED',message:mode==='failed'?'TEST价格读取暂时失败':'TEST执行价尚未配置'}})});
   }
   return route.continue();
  });
  try{
   await page.goto(base+`/ui/digital-production?development=${draftId}`);
   await page.getByRole('button',{name:'打板信息',exact:true}).click();
   const publish=page.getByRole('button',{name:'发布开发单',exact:true}),refresh=page.getByRole('button',{name:'刷新价格',exact:true});
   await page.getByText('执行单价正在读取…',{exact:true}).waitFor();expect(await publish.isDisabled()).toBe(true);expect(publishes).toBe(0);
   mode='ready';release();await page.getByText('执行单价：10.000 元/件',{exact:true}).waitFor();await expect.poll(()=>publish.isEnabled()).toBe(true);
   mode='failed';await refresh.click();await page.getByRole('alert').filter({hasText:'TEST价格读取暂时失败'}).waitFor();expect(await publish.isDisabled()).toBe(true);expect(publishes).toBe(0);
   mode='unconfigured';await refresh.click();await page.getByRole('alert').filter({hasText:'TEST执行价尚未配置'}).waitFor();expect(await publish.isDisabled()).toBe(true);expect(publishes).toBe(0);
   mode='ready';await refresh.click();await page.getByText('执行单价：10.000 元/件',{exact:true}).waitFor();await expect.poll(()=>publish.isEnabled()).toBe(true);
   const response=page.waitForResponse(reply=>reply.request().method()==='POST'&&reply.url().endsWith(`/sources/${draftId}/development/publish`));await publish.click();
   const receipt=await response;expect(receipt.status(),await receipt.text()).toBe(200);expect(publishes).toBe(1);
   const native=(await f.db.query('SELECT o.status FROM digital_development_pattern_links l JOIN pattern_room_orders o USING(order_id) WHERE l.source_id=$1',[draftId])).rows;
   expect(native).toEqual([{status:'pending_assignment'}]);
  }catch(error){await page.screenshot({path:join(evidence,'quote-failure.png'),fullPage:true});await writeFile(join(evidence,'quote-failure-body.txt'),await page.locator('body').innerText());throw error;}
  finally{release();await context.close();}
 });
 it('restores an original completed occurrence without truncating seconds or milliseconds in the native correction form',async()=>{
  const tasks=new DigitalProductionTaskService(f.db),history=await tasks.history(f.root,uploadPaperId),completed=history.events.find(event=>event.kind==='completed')!;
  expect(completed.occurredAt).toBeTruthy();const originalAt=new Date(completed.occurredAt!).toISOString();
  const context=await browser.newContext({viewport:{width:1165,height:1000}});await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
  const page=await context.newPage();
  try{
   await page.goto(base+`/ui/digital-production?task=${uploadPaperId}&taskView=correct`);
   await page.getByText('任务状态、问题反馈与记录',{exact:true}).click();
   await page.getByText('历史记录与核实',{exact:true}).click();
   const form=page.locator('form').filter({has:page.locator(`input[name="reason"]`)}).filter({has:page.getByRole('button',{name:'填入原记录时间',exact:true})}).last();
   // Match the original immutable completion event, not a later correction.
   const original=page.locator('details > div').filter({has:page.locator('p').filter({hasText:/^完成 · 发生/})}).filter({has:page.locator('form input[name="reason"]')});
   const completionForm=await original.count()===1?original.locator('form'):form;
   const input=completionForm.locator('input[name="at"]');expect(await input.getAttribute('step')).toBe('0.001');
   await completionForm.locator('input[name="reason"]').fill('TEST explicitly mark original completion time unknown');
   let response=page.waitForResponse(reply=>reply.request().method()==='POST'&&reply.url().endsWith('/time-corrections'));
   await completionForm.getByRole('button',{name:'保存核实',exact:true}).click();expect((await response).status()).toBe(200);
   await expect.poll(async()=>(await tasks.read(f.root,uploadPaperId)).completedAt).toBeNull();
   await page.getByText('TEST explicitly mark original completion time unknown',{exact:true}).waitFor({state:'attached'});
   if(!await page.getByText('历史记录与核实',{exact:true}).isVisible())await page.getByText('任务状态、问题反馈与记录',{exact:true}).click();
   if(!await input.isVisible())await page.getByText('历史记录与核实',{exact:true}).click();
   await completionForm.getByRole('button',{name:'填入原记录时间',exact:true}).click();
   expect(new Date((await input.inputValue())+'+08:00').toISOString()).toBe(originalAt);
   await completionForm.locator('input[name="reason"]').fill('TEST restore the original occurrence with full precision');
   response=page.waitForResponse(reply=>reply.request().method()==='POST'&&reply.url().endsWith('/time-corrections'));
   await completionForm.getByRole('button',{name:'保存核实',exact:true}).click();expect((await response).status()).toBe(200);
   await expect.poll(async()=>(await tasks.read(f.root,uploadPaperId)).completedAt).toBe(originalAt);
   await page.getByText('TEST restore the original occurrence with full precision',{exact:true}).waitFor({state:'attached'});
   if(!await page.getByText('历史记录与核实',{exact:true}).isVisible())await page.getByText('任务状态、问题反馈与记录',{exact:true}).click();
   if(!await input.isVisible())await page.getByText('历史记录与核实',{exact:true}).click();
   const precise=new Date(Math.floor((Date.now()-2000)/1000)*1000+850).toISOString();
   // Chromium normalizes .850 to .85; this is identical precision, not truncation.
   await input.fill(new Date(Date.parse(precise)+8*3600000).toISOString().slice(0,-2));
   await completionForm.locator('input[name="reason"]').fill('TEST explicit .850 correction through the original input');
   await page.screenshot({path:join(evidence,'time-correction-precision-1165.png'),fullPage:true});
   response=page.waitForResponse(reply=>reply.request().method()==='POST'&&reply.url().endsWith('/time-corrections'));
   await completionForm.getByRole('button',{name:'保存核实',exact:true}).click();expect((await response).status()).toBe(200);
   await expect.poll(async()=>(await tasks.read(f.root,uploadPaperId)).completedAt).toBe(precise);
   const after=await tasks.history(f.root,uploadPaperId);expect(after.events.find(event=>event.eventId===completed.eventId)).toEqual(completed);
  }finally{await context.close();}
 });

 it('R01 ships the original task after the latest repair and its own designer confirmation',async()=>{
  const designer=f.people['sample-designer']!,context=await browser.newContext({viewport:{width:1165,height:1000}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);

  const worker=f.people['pattern-room-worker']!,technical=execution.technicalEvidenceService();
  configureTimelineAdoption(f.db,'fixed_v2');
  try{
   const [made]=await exerciseDevelopmentSlaNative(f.db,new RootAwareTodoProjectionService(new TodoService(f.db)),f.root,
    worker.actorId,undefined,[['无','免洗']],{fixedCraftSteps:[],quotationAuthor:designer,stopBeforeTail:true});
   const id=made!.sourceId;
   const ready=async(kind:string)=>(await execution.read(f.root,id)).tasks.find(t=>t.state==='ready'&&t.taskKind===kind)!;
   const task=await ready('development_shipping'),first=await ready('development_tail_check');
   const photo=async(taskId:string)=>{
    const image=await f.image(f.root);
    await execution.recordUploadPurpose(f.root,id,image,'尾查照片',taskId);
    return image;
   };
   await execution.route(f.root,id,{taskId:first.taskId,note:'',result:'退回',craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,attachmentIds:[await photo(first.taskId)]},randomUUID());
   for(const result of ['退回','通过'] as const){
    await technical.completePatch(worker,id,{taskId:(await ready('development_patch')).taskId,note:'',attachmentIds:[]},randomUUID());
    const tail=await ready('development_patch_tail_check'),image=await photo(tail.taskId);
    await technical.completePatch(f.root,id,{taskId:tail.taskId,note:'',result,attachmentIds:[image],reportAttachmentIds:[image]},randomUUID());
    const denied=await page.request.post(base+'/api/digital-production/sources/'+id+'/execution/route',{
     data:{taskId:task.taskId,result:'通过',sentDate:beijingCalendarDate(businessNow()),trackingNo:'TEST-TOO-EARLY',note:'',craftExecution:null,nextAssigneeId:null},
     headers:{'idempotency-key':randomUUID()},
    });
    expect(denied.status(),await denied.text()).toBe(409);
   }
   const confirm=await ready('development_patch_confirmation');
   await technical.completePatch(designer,id,{taskId:confirm.taskId,note:'TEST 已收件',attachmentIds:[]},randomUUID());
   const open=async(sourceId:string)=>{
    await page.goto(base+'/ui/digital-production?workspace=designer&section=workspace&development='+sourceId);
    return page.locator('details.designer-order-area:has(> #designer-order-shipping)');
   };
   const shipping=await open(made!.sourceId),date=beijingCalendarDate(businessNow()),tracking='TEST-PATCH-SHIPPING';
   await shipping.locator('summary').getByText('待寄出',{exact:true}).waitFor();
   await shipping.locator('summary').click();
   await shipping.getByLabel('实际寄出日期',{exact:false}).fill(date);
   await shipping.getByRole('textbox',{name:'快递号',exact:false}).fill(tracking);
   await shipping.locator('summary').click();await shipping.locator('summary').click();
   expect(await shipping.getByRole('textbox',{name:'快递号',exact:false}).inputValue()).toBe(tracking);
   const result=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/execution/route'));
   await shipping.getByRole('button',{name:'记录寄出',exact:true}).click();
   const receipt=await result;expect(receipt.status(),await receipt.text()).toBe(200);
   await shipping.locator('summary').getByText('已寄出',{exact:true}).waitFor();
   await shipping.getByText(tracking,{exact:true}).waitFor();
   const completed=await execution.read(f.root,made!.sourceId);
   const rows=completed.routeFacts.filter(fact=>fact.kind==='寄出'&&fact.taskId===task.taskId);
   expect(rows).toMatchObject([{routeVersion:1,payload:{sentDate:date,trackingNo:tracking},shippingActor:expect.any(String)}]);
   await page.screenshot({path:join(evidence,'r01-repair-shipping.png'),fullPage:true});
   expect(completed.tasks.filter(t=>t.taskKind==='development_shipping').map(t=>t.taskId)).toEqual([task.taskId]);
   expect(completed.routeFacts.filter(row=>row.kind==='寄出')).toHaveLength(1);
   expect((await f.db.query('SELECT count(*)::int n FROM pattern_room_segments s JOIN pattern_room_rounds r USING(round_id) WHERE r.order_id=$1 AND s.wage_eligible_at IS NOT NULL',[made!.orderId])).rows[0].n).toBe(1);
  }finally{configureTimelineAdoption(f.db,'legacy');await context.close();}
 });

 it('records the real sample dispatch from the designer detail without opening a second task',async()=>{
  const designer=f.people['sample-designer']!,context=await browser.newContext({viewport:{width:1165,height:1000}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const open=async(sourceId:string)=>{
   await page.goto(base+`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
   await page.getByRole('heading',{name:'本单资料',exact:true}).waitFor();
   return page.locator('details.designer-order-area:has(> #designer-order-shipping)');
  };
  let sawWaiting=false;
  configureTimelineAdoption(f.db,'fixed_v2');
  try{
   const [made]=await exerciseDevelopmentSlaNative(f.db,new RootAwareTodoProjectionService(new TodoService(f.db)),f.root,
    f.people['pattern-room-worker']!.actorId,undefined,[['无','免洗']],{fixedCraftSteps:[],quotationAuthor:designer,
     onRouteComplete:async(sourceId,kind)=>{
      if(kind!=='development_tail_check')return;
      expect((await f.db.query('SELECT route_schema_version FROM digital_development_sla_plans WHERE source_id=$1 ORDER BY revision DESC LIMIT 1',[sourceId])).rows[0].route_schema_version).toBe(2);
      const shipping=await open(sourceId);
      await shipping.locator('summary').getByText('待设计确认',{exact:true}).waitFor();
      const early=(await execution.read(f.root,sourceId)).tasks.find(task=>task.taskKind==='development_shipping')!;
      expect(early.state).toBe('ready');
      const denied=await page.request.post(base+`/api/digital-production/sources/${sourceId}/execution/route`,{
       data:{taskId:early.taskId,result:'通过',sentDate:beijingCalendarDate(businessNow()),trackingNo:'TEST-TOO-EARLY',note:'',craftExecution:null,nextAssigneeId:null},
       headers:{'idempotency-key':randomUUID()},
      });
      expect(denied.status(),await denied.text()).toBe(409);
      expect((await execution.read(f.root,sourceId)).routeFacts.filter(fact=>fact.kind==='寄出')).toEqual([]);
      expect(await shipping.evaluate(el=>(el as HTMLDetailsElement).open)).toBe(false);
      expect(await page.locator('details.designer-order-area:has(> #designer-order-document)').evaluate(el=>(el as HTMLDetailsElement).open)).toBe(true);
      sawWaiting=true;
     }});
   expect(sawWaiting).toBe(true);
   const original=await execution.read(f.root,made!.sourceId);
   const task=original.tasks.find(t=>t.taskKind==='development_shipping')!;
   expect(task).toMatchObject({state:'ready',routeVersion:1,assigneeId:designer.actorId});
   const origin={kind:'source' as const,id:made!.sourceId},tasks=new DigitalProductionTaskService(f.db);
   await tasks.controlResource(f.root,origin,'pause','TEST 原来源暂停后寄样同源显示',randomUUID());
   const paused=await open(made!.sourceId);
   await paused.locator('summary').getByText('已暂停',{exact:true}).waitFor();
   expect(await paused.getByRole('button',{name:'记录寄出',exact:true,includeHidden:true}).count()).toBe(0);
   await tasks.controlResource(f.root,origin,'resume','TEST 原来源恢复后办理原寄样',randomUUID());
   const shipping=await open(made!.sourceId),date=beijingCalendarDate(businessNow()),tracking='TEST-UI03-TRACKING';
   await shipping.locator('summary').getByText('待寄出',{exact:true}).waitFor();
   await shipping.locator('summary').click();
   await shipping.getByLabel('实际寄出日期',{exact:false}).fill(date);
   await shipping.getByRole('textbox',{name:'快递号',exact:false}).fill(tracking);
   await shipping.locator('summary').click();await shipping.locator('summary').click();
   expect(await shipping.getByRole('textbox',{name:'快递号',exact:false}).inputValue()).toBe(tracking);
   const result=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/execution/route'));
   await shipping.getByRole('button',{name:'记录寄出',exact:true}).click();
   const receipt=await result;expect(receipt.status(),await receipt.text()).toBe(200);
   await shipping.locator('summary').getByText('已寄出',{exact:true}).waitFor();
   await shipping.getByText(tracking,{exact:true}).waitFor();
   const completed=await execution.read(f.root,made!.sourceId);
   const rows=completed.routeFacts.filter(fact=>fact.kind==='寄出'&&fact.taskId===task.taskId);
   expect(rows).toMatchObject([{routeVersion:1,payload:{sentDate:date,trackingNo:tracking},shippingActor:expect.any(String)}]);
   await page.screenshot({path:join(evidence,'ui03-native-designer-shipping.png'),fullPage:true});
   const reader=await browser.newContext({viewport:{width:1165,height:1000}});
   try{
    await reader.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
    const view=await reader.newPage();view.setDefaultTimeout(12000);
    await view.goto(base+`/ui/digital-production?workspace=designer&section=workspace&development=${made!.sourceId}`);
    const area=view.locator('details.designer-order-area:has(> #designer-order-shipping)');
    await area.locator('summary').getByText('已寄出',{exact:true}).waitFor();await area.locator('summary').click();
    await area.getByText(tracking,{exact:true}).waitFor();
    expect(await area.getByRole('button',{name:'记录寄出',exact:true}).count()).toBe(0);
   }finally{await reader.close();}
   const search=completed.sheet.designStyleNo;
   const listResponse=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/workspaces/designer')&&new URL(response.url()).searchParams.get('search')===search);
   await page.goto(base+`/ui/digital-production?workspace=designer&section=workspace&search=${encodeURIComponent(search)}`);
   const response=await listResponse;
   expect(response.status(),await response.text()).toBe(200);
   const resultList=await response.json();
   expect(resultList.items.find((item:{journey:{sourceId:string}})=>item.journey.sourceId===made!.sourceId)?.business?.shipping)
    .toEqual({state:'sent',sentDate:date,trackingNo:tracking,round:1});
   const tableRow=page.getByRole('row').filter({hasText:search});
   await tableRow.getByText('已寄出',{exact:true}).waitFor();
   await tableRow.getByText(tracking,{exact:false}).waitFor();
   await page.screenshot({path:join(evidence,'ui03-native-designer-workspace.png'),fullPage:true});
  }catch(error){await writeFile(join(evidence,'ui03-shipping-failure.txt'),await page.locator('body').innerText());throw error;}
  finally{configureTimelineAdoption(f.db,'legacy');await context.close();}
 });

 it('keeps the original independent first-round shipping available for a legacy designer',async()=>{
  const {id}=await prepareDevelopment(),designer=f.people['sample-designer']!,context=await browser.newContext({viewport:{width:1165,height:1000}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  try{
   const original=await execution.read(designer,id),task=original.tasks.find(row=>row.taskKind==='development_shipping')!;
   expect(task).toMatchObject({state:'ready',routeVersion:1,assigneeId:designer.actorId});
   expect(original.tasks.some(row=>row.taskKind==='development_confirmation'&&row.state==='completed')).toBe(false);
   expect(original.shippingDisplay).toEqual({state:'ready'});
   await page.goto(base+`/ui/digital-production?workspace=designer&section=workspace&development=${id}`);
   const area=page.locator('details.designer-order-area:has(> #designer-order-shipping)');
   await area.locator('summary').getByText('待寄出',{exact:true}).waitFor();
   await area.locator('summary').click();
   const date=beijingCalendarDate(businessNow()),tracking='TEST-LEGACY-SHIP';
   await area.getByLabel('实际寄出日期',{exact:false}).fill(date);
   await area.getByRole('textbox',{name:'快递号',exact:false}).fill(tracking);
   await area.getByRole('button',{name:'记录寄出',exact:true}).click();
   await area.locator('summary').getByText('已寄出',{exact:true}).waitFor();
   const history=(await execution.read(designer,id)).routeFacts.filter(fact=>fact.kind==='寄出');
   expect(history).toMatchObject([{taskId:task.taskId,routeVersion:1,payload:{sentDate:date,trackingNo:tracking}}]);
  }finally{await context.close();}
 });

 it.each(['lost-ack','server-error'] as const)('recovers the original signed shipping submission with one receipt after %s',async(fault)=>{
  const designer=f.people['sample-designer']!;
  const [made]=await exerciseDevelopmentSlaNative(f.db,new RootAwareTodoProjectionService(new TodoService(f.db)),f.root,
   f.people['pattern-room-worker']!.actorId,undefined,[['无','免洗']],{fixedCraftSteps:[],quotationAuthor:designer});
  const sourceId=made!.sourceId,original=await execution.read(f.root,sourceId);
  const task=original.tasks.find(row=>row.taskKind==='development_shipping')!;
  expect(task).toMatchObject({state:'ready',routeVersion:1,assigneeId:designer.actorId});
  const context=await browser.newContext({viewport:{width:1165,height:900}});
  await context.addCookies([{name:'dx_rework_session',value:await loginRole('sample-designer'),url:base}]);
  const page=await context.newPage(),tracking='TEST-ORIGINAL-UI03-'+fault,date=beijingCalendarDate(businessNow());
  page.setDefaultTimeout(12000);
  const target=`/api/digital-production/sources/${sourceId}/execution/route`;
  const attempts:{key:string;body:unknown}[]=[];
  const stored=async()=> (await execution.read(f.root,sourceId)).routeFacts.filter(fact=>fact.kind==='寄出'&&fact.taskId===task.taskId);
  try{
   await page.goto(base+`/ui/digital-production?workspace=designer&section=workspace&development=${sourceId}`);
   const shipping=page.locator('details.designer-order-area:has(> #designer-order-shipping)');
   await shipping.locator('summary').getByText('待寄出',{exact:true}).waitFor();
   await shipping.locator('summary').click();
   await shipping.getByLabel('实际寄出日期',{exact:false}).fill(date);
   const input=shipping.getByRole('textbox',{name:'快递号',exact:false});
   await input.fill(tracking);
   await page.route(url=>url.pathname===target,async route=>{
    attempts.push({key:route.request().headers()['idempotency-key']??'',body:route.request().postDataJSON()});
    if(attempts.length!==1){await route.continue();return;}
    if(fault==='lost-ack'){
     const original=await route.fetch();expect(original.status(),await original.text()).toBe(200);
     await route.abort('failed');
    }else await route.fulfill({status:503,json:{error:{code:'TEST_SHIP_UNAVAILABLE',message:'TEST 原寄样服务响应丢失'}}});
   });
   await shipping.getByRole('button',{name:'记录寄出',exact:true}).click();
   const recheck=shipping.getByRole('button',{name:'用原内容核对寄样结果',exact:true});
   await recheck.waitFor();
   expect(attempts).toHaveLength(1);
   expect(await input.isDisabled()).toBe(true);
   expect(await input.inputValue()).toBe(tracking);
   expect(await stored()).toHaveLength(fault==='lost-ack'?1:0);
   await recheck.click();
   await expect.poll(()=>attempts.length,{timeout:5000}).toBe(2);
   await shipping.locator('summary').getByText('已寄出',{exact:true}).waitFor();
   await shipping.getByText(tracking,{exact:true}).waitFor();
   expect(attempts[0]?.key).toBeTruthy();
   expect(attempts[1]).toEqual(attempts[0]);
   expect(attempts[0]?.body).toMatchObject({taskId:task.taskId,sentDate:date,trackingNo:tracking});
   expect(await stored()).toMatchObject([{routeVersion:1,payload:{sentDate:date,trackingNo:tracking}}]);
   expect((await new DigitalProductionTaskService(f.db).history(f.root,task.taskId)).events.filter(event=>event.kind==='completed')).toHaveLength(1);
  }finally{await context.close();}
 });

 it('renders the real shipping date and native unknown then verified correction in the authenticated workbench',async()=>{
  const [made]=await exerciseDevelopmentSlaNative(f.db,new RootAwareTodoProjectionService(new TodoService(f.db)),f.root,f.people['pattern-room-worker']!.actorId,undefined,[['无','免洗']],{fixedCraftSteps:[],routeActualTime:kind=>kind==='development_confirmation'?{precision:'instant',at:businessNow().toISOString()}:undefined});
  const current=await execution.read(f.root,made!.sourceId),shipping=current.tasks.find(task=>task.taskKind==='development_shipping')!,date=beijingCalendarDate(businessNow());
  await execution.route(f.root,made!.sourceId,{taskId:shipping.taskId,result:'通过',note:'TEST actual date-only shipping',craftExecution:null,nextAssigneeId:null,sentDate:date,trackingNo:'TEST-NATIVE-DATE'},randomUUID());
  const tasks=new DigitalProductionTaskService(f.db),original=(await tasks.history(f.root,shipping.taskId)).events.find(event=>event.kind==='completed')!;
  const context=await browser.newContext({viewport:{width:1165,height:1000}});await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);const page=await context.newPage();
  const open=async(id=shipping.taskId)=>{await page.goto(base+`/ui/digital-production?task=${id}&taskView=read`);await page.locator('.task-workbench-sample>header').waitFor();};
  try{
   // The existing task's completion belongs to its own header; the separate
   // current-plan section also has a header and plan-revision metadata.
   const actual=page.locator('.task-workbench-sample>header small');
   const paper=current.tasks.find(task=>task.taskKind==='development_pattern')!,reported=current.tasks.find(task=>task.taskKind==='development_confirmation')!;
   await open(paper.taskId);expect((await tasks.read(f.root,paper.taskId)).actualCompletion?.quality).toBe('verified');expect(await actual.textContent()).not.toContain('待核');
   await open(reported.taskId);expect((await tasks.read(f.root,reported.taskId)).actualCompletion).toMatchObject({precision:'instant',quality:'unverified'});await expect.poll(()=>actual.textContent()).toContain('时间待核');
   await open();
   await expect.poll(()=>actual.textContent()).toContain(date+'（仅日期 · 时间待核）');expect(await actual.textContent()).not.toContain('00:00');
   await tasks.correctTime(f.root,shipping.taskId,{eventId:original.eventId,occurredAt:null,reason:'TEST explicit original unknown'},randomUUID());
   await open();await expect.poll(()=>actual.textContent()).toContain('实际完成 时间未知');
   const at=businessNow().toISOString();await tasks.correctTime(f.root,shipping.taskId,{eventId:original.eventId,occurredAt:at,reason:'TEST original actual verified'},randomUUID());
   await open();await expect.poll(()=>actual.textContent()).not.toContain('时间未知');expect(await actual.textContent()).not.toContain('待核');
   expect((await tasks.read(f.root,shipping.taskId)).actualCompletion).toMatchObject({precision:'instant',at,quality:'verified'});
   expect((await tasks.history(f.root,shipping.taskId)).events.filter(event=>event.kind==='completed')).toEqual([original]);
  }finally{await context.close();}
 });

 it('opens the exact native washing facts for a factory and a receiving batch without writing',async()=>{
  await prepareRewashSettings(f);
  const scenarios=[];
  for(const mode of ['factory','after_receipt'] as const){
   const subject=await failedFrameworkWashingFixture(f,mode);
   const read=()=>f.runtime.run(subject.scene,f.root,()=>subject.washing.read(f.root,subject.orderId));
   const before=await read(),scope=before.scopes.find(item=>item.mode===mode)!;
   const sourceId=(await new DigitalProductionIdentityService(f.db,true).read(f.root,subject.orderId)).sourceId;
   if(!sourceId)throw Error('TEST washing order must have its original development source');
   expect(scope.facts.some(item=>item.id===subject.inspectionId)).toBe(true);
   scenarios.push({mode,subject,read,before,scope,sourceId});
  }
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  await context.addCookies([{name:'dx_rework_session',value:tokens.get('root')!,url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const commands:string[]=[];
  page.on('request',request=>{
   const path=new URL(request.url()).pathname;
   if(path.endsWith('/bulk-washing')&&request.method()!=='GET')commands.push(request.method());
  });
  const logistics=await loginRole('embroidery-washing-merchandiser');
  try{
   for(const {mode,subject,read,before,scope,sourceId} of scenarios){
    const orderPath=`/digital-production/orders/${subject.orderId}/bulk-washing`;
    const origin='/ui/digital-production?'+new URLSearchParams({
     workspace:'designer',section:'workspace',development:sourceId,
     selected:sourceId,area:'records',originalStage:'post_cutting',originalCategory:'factory',
    });
    const [operatorScope,ungranted]=await Promise.all([
     app.inject({method:'GET',url:orderPath,headers:{cookie:`dx_rework_session=${logistics}`}}),
     get('worker-b',orderPath),
    ]);
    expect(operatorScope.statusCode).toBe(200);
    expect(operatorScope.json().scopes).toEqual(expect.arrayContaining([expect.objectContaining({scopeId:scope.scopeId})]));
    expect(operatorScope.json().scopes.some(item=>Object.hasOwn(item,'fee'))).toBe(false);
    expect([403,404]).toContain(ungranted.statusCode);
    await page.goto(base+origin);
    const directory=page.getByRole('region',{name:'洗水原记录',exact:true});
    const link=directory.locator(`a[href*="originalFactoryId=${subject.inspectionId}"]`);
    const href=new URL((await link.getAttribute('href'))!,base);
    expect(href.searchParams.get('factory')).toBe(subject.orderId);
    expect(href.searchParams.get('originalWashingScope')).toBe(scope.scopeId);
    await link.click();
    await page.getByRole('heading',{name:'洗后检查 · 只读',exact:true}).waitFor();
    expect(await page.locator('dd').allTextContents()).toEqual(expect.arrayContaining([scope.label,'2 件','1 件']));
    expect(await page.getByRole('button',{name:'保存',exact:true}).count()).toBe(0);
    await page.getByRole('button',{name:'返回来源',exact:true}).click();
    await link.waitFor();
    expect(new URL(page.url()).searchParams.get('selected')).toBe(sourceId);
    expect(new URL(page.url()).searchParams.get('originalCategory')).toBe('factory');
    const second=scenarios.find(item=>item.mode!==mode)!;
    href.searchParams.set('originalWashingScope',second.scope.scopeId);
    await page.goto(href.href);
    await page.getByRole('alert').filter({hasText:'找不到所选批次的洗水原记录'}).waitFor();
    expect(await page.locator('dd').count()).toBe(0);
    expect((await read()).scopes[0]!.facts).toEqual(before.scopes[0]!.facts);
   }
   expect(commands).toEqual([]);
  }finally{await context.close();}
 });
 it.each(['quotation-last','sample-last'] as const)('C5 completes the formal milestone only on four original receipts with confirmed C6 pricing and preserves history (%s)',async(last)=>{
  await prepareRewashSettings(f);
  const {id}=await prepareDevelopment(true,undefined,true,true),designer=f.people['sample-designer']!,first=f.people.merchandiser!,second=f.people.ie!;
  const worker=f.people['pattern-room-worker']!,source=await new DigitalDevelopmentService(f.db,true).read(designer,id);
  const token=await loginRole('sample-designer'),firstToken=await loginRole('merchandiser');
  const path=`/digital-production/sources/${id}`,sample=`${path}/production-readiness/sample-handover`,quote=`${path}/quotation`;
  const send=(method:'GET'|'POST'|'PUT',url:string,payload?:object,session=token,key=randomUUID())=>app.inject({method,url,
   headers:{cookie:`dx_rework_session=${session}`,'idempotency-key':key},...(payload?{payload}:{})});
  const body=async(response:Awaited<ReturnType<typeof send>>)=>{expect(response.statusCode,response.body).toBe(200);return response.json();};
  const view=async()=>body(await send('GET',sample));
  const evidenceId=await f.image(designer);
  const material=(recipientId:string,expectedVersion:number)=>({kind:'design_handover',state:'ready',scopeRef:'whole',expectedVersion,
   occurredAt:new Date(businessNow().getTime()-60_000).toISOString(),note:'TEST 原面辅料回执',sourceDocumentVersion:source.version,recipientId,evidenceIds:[evidenceId],quantities:[]});
  const receipt=(recipientId:string)=>({round:source.roundNumber!,documentVersion:source.version,recipientId});
  const record=async()=> (await f.db.query(`SELECT e.id,e.after_state,p.event_id,p.occurred_at FROM audit_events e
   JOIN digital_series_source_events p ON p.source_record_id=e.id WHERE e.action='design_formal_handover_completed' AND e.entity_id=$1`,[id])).rows;
  await body(await send('POST',`${path}/production-readiness/materials`,material(first.actorId,0)));
  let sampleKey=randomUUID();
  const early=last==='quotation-last'?await body(await send('POST',sample,receipt(first.actorId),token,sampleKey)):null;
  expect((await view()).formal).toBeUndefined();expect(await record()).toEqual([]);
  await new DigitalProductionAccessService(f.db).setCustomerDefault(f.root,'PD',first.actorId);
  const date=beijingCalendarDate(new Date(businessNow().getTime()+90*86400000));
  const formalInput=DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:source.designStyleNo,
   orderDate:beijingCalendarDate(businessNow()),contractDeliveryDate:date,requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:false},
   lines:[{formalPoNo:source.designStyleNo,color:'黑',customerDeliveryDate:date,sizes:[{size:'M',quantity:7},{size:'L',quantity:3}]}]});
  const order=last==='quotation-last'?await body(await send('POST',`${path}/confirm`,formalInput)):await (async()=>{
   const service=new OrderTimeRequestService(f.db,orderTimeNativeExecutor(f.db,true));
   const operation={kind:'confirm_order',sourceId:id,input:formalInput};
   const checked=await service.check(designer,operation);
   const requested=await service.submit(designer,{operation,fingerprint:checked.fingerprint,reason:'TEST 原审核路径确认客户订单'},randomUUID());
   const pending=await service.read(f.root,requested.requestId);
   const applied=await service.apply(f.root,pending.requestId,{expectedVersion:pending.version,fingerprint:pending.check.fingerprint,overrides:{},acceptLate:true},randomUUID());
   expect(applied.appliedBy?.id).toBe(f.root.actorId);
   return new DigitalProductionIdentityService(f.db,true).read(designer,applied.result!.orderId!);
  })();
  const orderId=order.productionOrderId as string;
  const designerList=`/digital-production/workspaces/designer?layout=workbench&search=${encodeURIComponent(source.designStyleNo)}`;
  const beforeKpis=await body(await send('GET',designerList));
  expect(beforeKpis.businessCounts).toEqual({pure:0,preorder:0,ordered:1,handover:0});
  const plan=async()=>new OrderTimePlanRepository(f.db).current({kind:'order',id:orderId});
  const beforePlan=await plan();expect(beforePlan).toBeTruthy();
  const sampleView=await view();expect(sampleView.formal).toEqual({currentComplete:false,historicalCompletion:null});
  if(early)expect(sampleView.current.eventId).toBe(early.receipt.eventId);else expect(sampleView.current).toBeNull();
  expect(sampleView.electronic.map((r:{state:string})=>r.state)).toEqual(['shared','shared','incomplete']);
  if(last==='sample-last'){
   const shared=(await f.db.query('SELECT actor_id FROM audit_events WHERE id=$1',[sampleView.electronic[1].receipt.id])).rows[0];
   expect(shared.actor_id).toBe(f.root.actorId);
  }
  expect((await f.db.query(`SELECT 1 FROM digital_series_source_events WHERE production_order_id=$1 AND node_key='design_handover' AND business_completed`,[orderId])).rowCount).toBe(0);
  const budget=`/digital-production/orders/${orderId}/cost-handoff`;
  expect((await body(await send('GET',budget,undefined,firstToken))).canEdit).toBe(false);
  const resource={kind:'source' as const,id},rowId=randomUUID(),saved=await quotationHistory(f.db).seed(designer,resource,{expectedVersion:0,document:{fabricType:'针织',productCategory:'上衣',monthSeries:'',date:null,currency:'人民币',
   rows:[{rowId,section:'主料',category:'',name:'TEST 面料',specification:'40支',unit:'米',supplier:'TEST',consumption:'',unitPrice:'8'}],
   freight:'0',cm:'0',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'0',imageAttachmentIds:[]},assignments:[{rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:designer.actorId,priceRole:'sample_designer'}]});
  const priced=await quotationHistory(f.db).prior(worker,resource,rowId,{expectedVersion:saved.version,consumption:'1'});
  const confirm={expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'20',amountScope:'per_piece',quantity:null,quantityUnit:'件',currency:'人民币',
   taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',
   evidenceNote:'TEST 真实报价交接',confirmedAt:new Date(businessNow().getTime()-1000).toISOString(),workbenchPricing:{field:'customerUnitPrice',value:'20'}};
  const quoteKey=randomUUID(),confirmed=await body(await send('POST',`${quote}/confirm`,confirm,token,quoteKey));
  if(last==='sample-last'){
   expect((await view()).formal).toEqual({currentComplete:false,historicalCompletion:null});expect(await record()).toEqual([]);
  }
  const originalSample=early??await (async()=>{
   const mobile=await browser.newContext({viewport:{width:390,height:747}});
   try{
    await mobile.addCookies([{name:'dx_rework_session',value:token,url:base}]);
    const page=await mobile.newPage();
    await page.goto(`${base}/ui/digital-production?workspace=designer&section=workspace&development=${id}&area=handover`);
    const section=page.getByRole('region',{name:'交资料',exact:true});
    const save=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===`/api${sample}`);
    await section.getByRole('button',{name:'确认已交样衣',exact:true}).click();
    const response=await save;
    expect(response.status(),await response.text()).toBe(200);
    expect(response.request().postDataJSON()).toEqual(receipt(first.actorId));
    sampleKey=response.request().headers()['idempotency-key']!;
    expect(sampleKey).toBeTruthy();
    await section.getByText('交资料—完成',{exact:true}).waitFor();
    await page.screenshot({path:join(evidence,'c5-formal-four-sample-last-390.png'),fullPage:true});
    return response.json();
   }finally{await mobile.close();}
  })();
  const after=await view(),original=(await record())[0]!;
  expect(after.formal).toMatchObject({currentComplete:true,historicalCompletion:{eventId:original.event_id}});
  const afterKpis=await body(await send('GET',designerList+'&businessView=handover'));
  expect(afterKpis.businessCounts).toEqual({pure:0,preorder:0,ordered:1,handover:1});
  expect(afterKpis.items.map((item:{journey:{orderId:string};business:unknown})=>[item.journey.orderId,item.business])).toEqual([
   [orderId,expect.objectContaining({kind:'ordered',handoverComplete:true})],
  ]);
  expect(original.after_state).toMatchObject({orderId,sourceId:id,sampleReceiptId:originalSample.receipt.eventId,recipientId:first.actorId,
   receipts:[{kind:'materials',version:source.version},{kind:'order_quantities',version:order.version},{kind:'quotation',version:confirmed.confirmedVersion}]});
  expect(original.occurred_at.toISOString()).toBe(last==='quotation-last'?after.electronic[2].receipt.at:originalSample.receipt.occurredAt);
  expect(await body(await send('GET',budget,undefined,firstToken))).toMatchObject({canEdit:false,canSubmitSourcing:false,document:null});
  await body(await send('POST',`${quote}/confirm`,confirm,token,quoteKey));
  await body(await send('POST',sample,receipt(first.actorId),token,sampleKey));
  expect(await record()).toEqual([original]);expect(await plan()).toEqual(beforePlan);
  // Simulate an unavailable original attachment in the isolated test schema,
  // without replacing any of the four original receipts or their history.
  await f.db.query("UPDATE attachments SET status='pending',ready_at=NULL WHERE attachment_id=$1",[evidenceId]);
  try{
   expect((await view()).formal).toEqual({...after.formal,currentComplete:false});
   expect((await body(await send('GET',designerList))).businessCounts.handover).toBe(0);
   expect(await record()).toEqual([original]);
  }finally{await f.db.query("UPDATE attachments SET status='ready',ready_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[evidenceId]);}
  const pageContext=await browser.newContext({viewport:{width:1165,height:900}});
  await pageContext.addCookies([{name:'dx_rework_session',value:token,url:base}]);
  try{
   const page=await pageContext.newPage();
   await page.goto(`${base}/ui/digital-production?workspace=designer&section=workspace&development=${id}`);
   const section=page.locator('details.designer-order-area:has(> #designer-order-handover)');
   await section.locator(':scope > summary').getByText('完成',{exact:true}).waitFor();
   expect(await section.evaluate(el=>(el as HTMLDetailsElement).open)).toBe(false);
   await section.locator(':scope > summary').click();
   await section.getByText('交资料—完成',{exact:true}).waitFor();
   await page.screenshot({path:join(evidence,`c5-formal-four-${last}.png`),fullPage:true});
  }finally{await pageContext.close();}
  const assignment=await f.access.assignRole(f.root,{userId:second.actorId,roleCode:'order_merchandiser',reason:'TEST new actual C5 recipient'});
  try{
   await new DigitalProductionAccessService(f.db).assignMerchandiser(f.root,orderId,second.actorId,order.version);
   const changed=await view();expect(changed.formal).toEqual({...after.formal,currentComplete:false});expect(changed.current).toBeNull();
   const changedKpis=await body(await send('GET',designerList+'&businessView=handover'));
   expect(changedKpis.businessCounts.handover).toBe(0);expect(changedKpis.items).toEqual([]);
   expect((await send('POST',sample,receipt(first.actorId))).statusCode).toBe(409);
   await body(await send('POST',`${path}/production-readiness/materials`,material(second.actorId,1)));
   expect((await view()).formal.currentComplete).toBe(false);
   const simultaneous=await Promise.all([send('POST',sample,receipt(second.actorId)),send('POST',sample,receipt(second.actorId))]);
   const final=await view();expect(simultaneous.map(r=>r.statusCode)).toEqual([200,200]);
   expect(simultaneous.map(r=>r.json().receipt.eventId)).toEqual([final.current.eventId,final.current.eventId]);
   expect(final.formal).toEqual(after.formal);expect(final.history).toHaveLength(2);
   if(last==='sample-last'){
    const revision=await body(await send('PUT',path+'/development/designer-correction',{
     roundNumber:source.roundNumber!,expectedDocumentVersion:source.version,reason:'TEST S13 更正文字',referenceNote:'TEST S13 只改说明'}));
    expect(revision.version).toBe(source.version+1);
    const same=await view();
    expect(same.current).toEqual(final.current);expect(same.history).toEqual(final.history);
    expect(same.canConfirm).toBe(false);expect(same.formal).toEqual(final.formal);
    expect((await send('POST',sample,receipt(second.actorId))).statusCode).toBe(409);
    expect((await body(await send('POST',sample,{...receipt(second.actorId),documentVersion:revision.version}))).receipt).toEqual(final.current);
   }
   expect((await body(await send('GET',designerList))).businessCounts.handover).toBe(1);
   expect(await record()).toEqual([original]);expect(await plan()).toEqual(beforePlan);
   await quotationHistory(f.db).prior(designer,resource,rowId,{expectedVersion:confirmed.version,unitPrice:'9'});
   const pendingQuote=await view();
   expect(pendingQuote.electronic[2]).toMatchObject({kind:'quotation',state:'incomplete'});
   expect(pendingQuote.formal).toEqual({...after.formal,currentComplete:false});
   expect((await body(await send('GET',designerList))).businessCounts.handover).toBe(0);
   expect(await record()).toEqual([original]);expect(await plan()).toEqual(beforePlan);
  }finally{await f.access.revokeRole(f.root,assignment.assignmentId,'TEST clean up C5 recipient');}
 });

 describe('formal designer handover paging',()=>{
  const roots:{id:string;sourceId:string;orderId:string}[]=[];
  const prefix='TEST-KPI50-';
  let token:string;
  const send=async(method:'GET'|'POST'|'PUT',url:string,payload?:object,session=token)=>{
   const reply=await app.inject({method,url,headers:{cookie:`dx_rework_session=${session}`,'idempotency-key':randomUUID()},...(payload?{payload}:{})});
   expect(reply.statusCode,reply.body).toBe(200);return reply.json();
  };
  async function populate(count:number){
   const designer=f.people['sample-designer']!,merch=f.people.merchandiser!,worker=f.people['pattern-room-worker']!;
   const form=new DigitalDevelopmentService(f.db,true),started=performance.now();
   // Use a historical price input. The original document, handover, formal order and C6
   // confirmation still use the app. Do not copy receipts, enrollment or series completion.
   for(let index=0;index<count;index++){
    const {id:sourceId}=await prepareDevelopment(true,undefined,true,true,prefix),source=await form.read(designer,sourceId);
    const path=`/digital-production/sources/${sourceId}`,sample=`${path}/production-readiness/sample-handover`,quote=`${path}/quotation`;
    const now=businessNow(),delivery=beijingCalendarDate(new Date(now.getTime()+90*86400000));
    await send('POST',`${path}/production-readiness/materials`,{kind:'design_handover',state:'ready',scopeRef:'whole',expectedVersion:0,
     occurredAt:new Date(now.getTime()-60_000).toISOString(),note:'TEST 原交接批读',sourceDocumentVersion:source.version,recipientId:merch.actorId,evidenceIds:[],quantities:[]});
    await send('POST',sample,{round:source.roundNumber!,documentVersion:source.version,recipientId:merch.actorId});
    const order=await send('POST',`${path}/confirm`,DigitalOrderCreateSchema.parse({customerCode:'PD',productGroup:'男装',designStyleNo:source.designStyleNo,
     orderDate:beijingCalendarDate(now),contractDeliveryDate:delivery,requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:false},
     lines:[{formalPoNo:source.designStyleNo,color:'黑',customerDeliveryDate:delivery,sizes:[{size:'M',quantity:7},{size:'L',quantity:3}]}]}));
    const resource={kind:'source' as const,id:sourceId},rowId=randomUUID(),saved=await quotationHistory(f.db).seed(designer,resource,{expectedVersion:0,document:{fabricType:'针织',productCategory:'上衣',monthSeries:'',date:null,currency:'人民币',
     rows:[{rowId,section:'主料',category:'',name:'TEST 面料',specification:'40支',unit:'米',supplier:'TEST',consumption:'',unitPrice:'8'}],
     freight:'0',cm:'0',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'0',imageAttachmentIds:[]},
     assignments:[{rowId,technicalAssigneeId:worker.actorId,priceAssigneeId:designer.actorId,priceRole:'sample_designer'}]});
    const priced=await quotationHistory(f.db).prior(worker,resource,rowId,{expectedVersion:saved.version,consumption:'1'});
    await send('POST',`${quote}/confirm`,{expectedVersion:priced.version,customerCode:'PD',customerConfirmedTotal:'20',amountScope:'per_piece',
     quantity:null,quantityUnit:'件',currency:'人民币',taxBasis:'excludes_tax',sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',
     templateVersion:'online-quotation-v1',evidenceNote:'TEST 原报价批读',confirmedAt:new Date(now.getTime()-1000).toISOString(),
     workbenchPricing:{field:'customerUnitPrice',value:'20'}});
    roots.push({id:sourceId,sourceId,orderId:order.productionOrderId});
   }
   console.info(`formal handover fixture contains ${roots.length} original orders (${Math.round(performance.now()-started)} ms for this batch)`);
  }
  // Keep the existing correctness budget on each fixture batch and separately
  // on the measured SQL/read assertions. Fifty real writes are not a page read.
  beforeAll(async()=>{
   await prepareRewashSettings(f);
   token=await loginRole('sample-designer');
   await new DigitalProductionAccessService(f.db).setCustomerDefault(f.root,'PD',f.people.merchandiser!.actorId);
   await populate(25);
  });
  beforeAll(()=>populate(25));
  it('batches 1, 15 and 50 real formal handovers before the first 15-row designer page, with exact bound scope',async()=>{
   const designer=f.people['sample-designer']!,readiness=new ProductionReadinessService(f.db);
   expect(roots).toHaveLength(50);
   for(const root of [roots[0]!,roots.at(-1)!]){
    expect((await readiness.sampleHandover(designer,root.sourceId)).formal?.currentComplete).toBe(true);
   }
   const client=await f.db.connect();
   try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const query=vi.spyOn(client,'query');
    const statementCounts:number[]=[];
    for(const size of [1,15,50]){
     query.mockClear();
     const selected=roots.slice(0,size),projection=await readDesignerBusinessRoots(client,designer,selected,readiness);
     expect(projection?.counts).toEqual({ordered:size,pure:0,preorder:0,handover:size});
     statementCounts.push(query.mock.calls.length);
     const inputs=query.mock.calls.map(([sql,values])=>({sql:String(sql),values:values as unknown as unknown[]|undefined}));
     const current=inputs.find(trace=>trace.sql.includes('current_documents AS'));
     expect(JSON.parse(current?.values?.[0] as string)).toEqual(expect.arrayContaining(selected.map(({sourceId,orderId})=>({sourceId,orderId}))));
     expect(JSON.parse(current?.values?.[0] as string)).toHaveLength(size);
     // Quantity, event and document reads bind the original document version.
     // The shared quotation reader binds the order and source, then checks the customer in SQL.
     const documentBatches=inputs.filter(trace=>trace.sql.includes('"originalVersion" integer'));
     const quotationBatches=inputs.filter(trace=>trace.sql.includes('JOIN digital_quotation_versions')&&trace.sql.includes('jsonb_to_recordset'));
     expect(documentBatches).toHaveLength(3);
     expect(quotationBatches).toHaveLength(1);
     const quoteScope=JSON.parse(quotationBatches[0]!.values?.[0] as string) as {orderId:string;sourceId:string}[];
     expect(quoteScope).toEqual(expect.arrayContaining(selected.map(({orderId,sourceId})=>({orderId,sourceId}))));
     const batches=[...documentBatches,...quotationBatches];
     expect(batches).toHaveLength(4);
     for(const {values} of batches){
      const bindings=JSON.parse(values?.[0] as string) as {orderId:string}[];
      expect(new Set(bindings.map(pair=>pair.orderId))).toEqual(new Set(selected.map(root=>root.orderId)));
      expect(bindings).toHaveLength(size);
     }
     expect(inputs.some(trace=>trace.sql.includes('SELECT m.*,u.display_name'))).toBe(false);
    }
    expect(new Set(statementCounts).size).toBe(1);
    expect(statementCounts[0]).toBeLessThan(25);
    console.info('formal handover snapshot SQL statements for 1/15/50:',statementCounts.join('/'));
    const stranger=await readDesignerBusinessRoots(client,f.people['worker-b']!,roots,readiness);
    expect(stranger?.counts.handover).toBe(0);
    query.mockRestore();
    await client.query('COMMIT');
   }finally{client.release();}
   const list=`/digital-production/workspaces/designer?layout=workbench&search=${prefix}&businessView=handover`;
   const readsStarted=performance.now(),first=await send('GET',list),second=await send('GET',list+'&page=2');
   console.info(`formal handover first two signed pages: ${Math.round(performance.now()-readsStarted)} ms`);
   expect(first.businessCounts).toEqual({pure:0,preorder:0,ordered:50,handover:50});
   expect(second.businessCounts).toEqual(first.businessCounts);
   expect(first.items).toHaveLength(15);expect(second.items).toHaveLength(15);
   const visible=[...first.items,...second.items].map(item=>item.journey.orderId);
   expect(new Set(visible).size).toBe(30);
   expect(visible.every(id=>roots.some(root=>root.orderId===id))).toBe(true);
  });
 });

});
