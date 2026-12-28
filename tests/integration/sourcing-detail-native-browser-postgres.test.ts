import {matchesContractReturnReceipt} from "../../apps/web/src/sourcing-contract-return-upload.js";
import {SourcingContractReturnService} from "../../apps/api/src/sourcing/sourcing-contract-return-service.js";
import {appendKnownJpegTrailer} from "../fixtures/jpeg-known-trailer.js";
import {CreateSupplierSchema} from "@dx-rework/contracts";
import {ProductionReportingService} from "../../apps/api/src/sourcing/production-reporting-service.js";
import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {createHash,randomUUID} from "node:crypto";
import {createServer,type Server} from "node:http";
import {mkdtemp,mkdir,readFile,writeFile,rm} from "node:fs/promises";
import {join,resolve,extname} from "node:path";
import {tmpdir} from "node:os";
import {build} from "vite";
import sharp from "sharp";
import type {Browser,Page,chromium as Chromium} from "playwright-core";
import {loadConfig} from "@dx-rework/config";
import {buildApp} from "../../apps/api/src/app.js";
import {AuthService} from "../../apps/api/src/auth/service.js";
import {PostgresAuthStore} from "../../apps/api/src/auth/postgres-store.js";
import {AcceptanceDingTalkProvider,mintAcceptanceLoginCode} from "../../apps/api/src/auth/acceptance-provider.js";
import {RootAuthority} from "../../apps/api/src/access/root-authority.js";
import {ExportJobService} from "../../apps/api/src/tools/exports.js";
import {AcceptanceObjectStorage,registerAcceptanceStorageRoutes} from "../../apps/api/src/tools/acceptance-storage.js";
import {AttachmentService} from "../../apps/api/src/tools/attachments.js";
import {SourcingProductionService} from "../../apps/api/src/sourcing/sourcing-production-service.js";
import {SourcingService} from "../../apps/api/src/sourcing/sourcing-service.js";
import {ManagementReportingService} from "../../apps/api/src/reporting/management-reporting-service.js";
import {ReportExportService} from "../../apps/api/src/reporting/report-export-service.js";
import {ProcessConfigurationService} from "../../apps/api/src/rework/process-configuration-service.js";
import {ProcessWorkerPlanService} from "../../apps/api/src/rework/process-worker-plan-service.js";
import {TodoService} from "../../apps/api/src/todos/service.js";
import {TodoProjectionService} from "../../apps/api/src/todos/projection-service.js";
import {businessAnchorFixture} from "../helpers/business-anchor-fixture.js";
import {decideSeenSourcingOwner} from "../helpers/sourcing-owner-approval-fixture.js";
import {testExecutionConfig} from "../../scripts/test-execution-config.mjs";
vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)("architecture C sourcing through production App and native signed TEST identity",()=>{
 let receiptOnly=false,objects:string;
 let financeToken:string, managerToken:string, retiredMerch:()=>Promise<string>;
 let f:Awaited<ReturnType<typeof businessAnchorFixture>>,app:ReturnType<typeof buildApp>,browser:Browser,server:Server,output:string,base:string,token:string,ieToken:string,ownerToken:string,merchToken:string,approvalService:SourcingService;
 const ids:string[]=[],styles:string[]=[],evidence=join(process.env.M01_SETTINGS_NATIVE_EVIDENCE??tmpdir(),"sourcing-detail");
 const open=async(index:number,width=1165)=>{
  const context=await browser.newContext({viewport:{width,height:1003}});await context.addCookies([{name:"dx_rework_session",value:token,url:base}]);
  const page=await context.newPage(),errors:string[]=[];page.on("pageerror",error=>errors.push(String(error)));page.setDefaultTimeout(12000);
  page.on("response",response=>{if(response.url().includes("/api/")&&response.status()>=400)errors.push(response.status()+" "+new URL(response.url()).pathname);});
  try{await page.goto(base+"/ui/sourcing/orders/"+ids[index]);await page.locator(".sourcing-workflow-rail").waitFor();await page.locator("fieldset.sourcing-submission-fields:enabled").waitFor();return {context,page};}
  catch(error){const body=await page.locator("body").innerText();await writeFile(join(evidence,"open-failure-"+index+".json"),JSON.stringify({errors,body}));await page.screenshot({path:join(evidence,"open-failure-"+index+".png"),fullPage:true});await context.close();throw Error(String(error)+"\n"+JSON.stringify({errors,body:body.slice(0,1800)}));}
 };
 const dismiss=async(page:Page)=>{await page.getByRole("dialog").getByRole("button",{name:"知道了",exact:true}).click();};
 beforeAll(async()=>{
  f=await businessAnchorFixture(url!);const secret="TEST architecture sourcing native browser ".repeat(3),root=new RootAuthority(f.db,"anchor-test","uat-root");
  const auth=new AuthService(new AcceptanceDingTalkProvider(f.db,"anchor-test",secret),new PostgresAuthStore(f.db,"anchor-test","uat-root"),"anchor-test",3600000,secret);
  const config=loadConfig({NODE_ENV:"test",DATABASE_URL:url!,DINGTALK_CORP_ID:"anchor-test",DINGTALK_H5_APP_KEY:"TEST",DINGTALK_H5_APP_SECRET:secret,DINGTALK_WEB_CLIENT_ID:"TEST",DINGTALK_WEB_CLIENT_SECRET:secret,DINGTALK_QR_REDIRECT_URI:"https://architecture.invalid/auth/qr/callback",APP_BASE_PATH:"/",SESSION_SECRET:secret});
  const authenticate:typeof auth.authenticate=async (token,context)=>{
   const signed=await auth.authenticate(token,context);
   if(!receiptOnly||token!==merchToken)return signed;
   return {...signed,capabilities:signed.capabilities.filter(value=>value!=='supplier_contract_data:read')};
  };
  const photoGrants=new Map<string,{key:string;expiresAt:string}>();
  const grant=f.storage.createDownloadGrant.bind(f.storage);
  f.storage.createDownloadGrant=async(key,options)=>{
   const original=await grant(key,options),id=randomUUID();
   photoGrants.set(id,{key,expiresAt:original.expiresAt});
   return {...original,downloadUrl:base+"/api/__sourcing-photo-test-storage/"+id};
  };
  // Same signed multipart POST, local private store and download route as Acceptance.
  // Only pre-existing fixture photos and generated PDFs still use the fixture store.
  server=createServer();
  await new Promise<void>(done=>server.listen(0,"127.0.0.1",done));const address=server.address();if(!address||typeof address==="string")throw Error("Native test loopback required");base="http://127.0.0.1:"+address.port;
  objects=await mkdtemp(join(tmpdir(),"dx-return-storage-"));
  const storage=new AcceptanceObjectStorage(objects,base,secret);
  const download=storage.createDownloadGrant.bind(storage);
  storage.createDownloadGrant=(key,options)=>f.storage.objects.has(key)?f.storage.createDownloadGrant(key,options):download(key,options);
  const reporting=new ManagementReportingService(f.db);
  const todos=new TodoService(f.db);
  approvalService=new SourcingService(f.db,undefined,undefined,new TodoProjectionService(todos),f.contracts,undefined,root);
  app=buildApp({config,auth,checkDatabase:async()=>undefined,getAppliedSchemaHistory:async()=>null,access:{authenticate,root,service:f.access},
   sourcing:{authenticate,root,service:approvalService,contracts:f.contracts,production:new SourcingProductionService(f.db),contractReturns:new SourcingContractReturnService(f.db)},
   todos:{authenticate,root,service:todos,merchandiserWorkbench:true},
   reporting:{authenticate,root,service:reporting,exportService:new ReportExportService(reporting,f.db,"TEST-ie-center")},
   processConfiguration:{authenticate,root,service:new ProcessConfigurationService(f.db),workerPlan:new ProcessWorkerPlanService(f.db)},
   tools:{authenticate,isRootUser:id=>root.isRootUser(id),attachments:new AttachmentService(f.db,storage,{prefix:'TEST-anchor',ttlSeconds:60,maxUploadBytes:20*1024*1024}),exports:new ExportJobService(f.db),
    canDownloadBoundAttachment:(actor,binding)=>Promise.resolve(f.sourcing.canDownloadBoundAttachment({
     actorId:actor.actorId,actorRoles:actor.actorRoles,authorizationCapability:"sourcing:view",
     authorizationCapabilities:actor.capabilities,requestId:"TEST-sourcing-attachment-download",
    },binding)),
   },
  });
  registerAcceptanceStorageRoutes(app,storage);
  await app.ready();token=(await auth.loginMobile(mintAcceptanceLoginCode("root",secret))).token;
  const ieIdentity=(await f.db.query("SELECT provider_user_id FROM identity_mappings WHERE user_id=$1 AND corp_id='anchor-test' AND active AND employed",[f.people.ie!.actorId])).rows[0]?.provider_user_id;
  expect(ieIdentity).toMatch(/^uat-/);
  ieToken=(await auth.loginMobile(mintAcceptanceLoginCode(ieIdentity.slice(4),secret))).token;
  const ownerIdentity=(await f.db.query("SELECT provider_user_id FROM identity_mappings WHERE user_id=$1 AND corp_id='anchor-test' AND active AND employed",[f.people.owner!.actorId])).rows[0]?.provider_user_id;
  expect(ownerIdentity).toMatch(/^uat-/);
  ownerToken=(await auth.loginMobile(mintAcceptanceLoginCode(ownerIdentity.slice(4),secret))).token;
  const merchIdentity=(await f.db.query("SELECT provider_user_id FROM identity_mappings WHERE user_id=$1 AND corp_id='anchor-test' AND active AND employed",[f.people.merchandiser!.actorId])).rows[0]?.provider_user_id;
  expect(merchIdentity).toMatch(/^uat-/);
  merchToken=(await auth.loginMobile(mintAcceptanceLoginCode(merchIdentity.slice(4),secret))).token;
  retiredMerch=async()=>{
    const result=await auth.loginMobile(mintAcceptanceLoginCode(merchIdentity.slice(4),secret));
    await auth.logout(result.token);return result.token;
  };
  managerToken=(await auth.loginMobile(mintAcceptanceLoginCode("production-management",secret))).token;
  financeToken=(await auth.loginMobile(mintAcceptanceLoginCode("factory-payables",secret))).token;
  for(let index=0;index<3;index++){
   const style="TEST-ARCH-C-"+index+"-"+randomUUID();styles.push(style);
   const created=await f.sourcing.createCase(f.people.merchandiser!,{gender:"男装",styleName:"TEST详情隔离",deliveryDate:"2026-12-20",estimatedCutPieceSendDate:"2026-11-10",daxingUnitPrice:"5",attachmentIds:[await f.image(f.people.merchandiser!)],lineItems:[{styleNo:style,color:"黑",quantity:10}]},randomUUID());
   ids.push(created.value.sourcingCaseId);
   if(index===0)await f.sourcing.quoteIePrice(f.people.ie!,ids[index]!,{linePrices:[{position:1,unitPrice:"5"}]},randomUUID());
  }
  output=await mkdtemp(join(tmpdir(),"dx-sourcing-detail-native-"));const previous=process.env.NODE_ENV;
  try{process.env.NODE_ENV="production";await build({root:resolve("apps/web"),configFile:resolve("apps/web/vite.config.ts"),mode:"production",base:"/",build:{outDir:output,emptyOutDir:true}});}finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
  const html=await readFile(join(output,"index.html"));
  server.on("request",async(request,response)=>{try{
   const path=request.url??"/";
   const photoPath="/api/__sourcing-photo-test-storage/";
   if(path.startsWith(photoPath)){
    const grant=photoGrants.get(path.slice(photoPath.length));
    if(!grant||Date.parse(grant.expiresAt)<=Date.now()){response.writeHead(403);response.end();return;}
    const metadata=await f.storage.head(grant.key),bytes=await f.storage.readBytes(grant.key,1000000);
    response.writeHead(200,{"content-type":metadata.mimeType,"cache-control":"no-store"});
    response.end(Buffer.from(bytes));return;
   }
   if(path.startsWith("/api/")||path.startsWith("/acceptance-files/")){
    const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));const payload=Buffer.concat(chunks);
    const headers={...request.headers,host:"architecture.invalid",origin:"https://architecture.invalid"};delete headers["content-length"];
    const reply=await app.inject({method:request.method as "GET"|"POST"|"PUT"|"DELETE",url:path.startsWith("/api/")?path.slice(4):path,headers,...(payload.length?{payload}: {})});response.writeHead(reply.statusCode,reply.headers);response.end(reply.rawPayload);return;
   }
   if(path.startsWith("/assets/")){const asset=new URL(path,"http://TEST.invalid").pathname;if(!/^\/assets\/[A-Za-z0-9_.-]+$/.test(asset)){response.writeHead(400);response.end();return;}response.writeHead(200,{"content-type":extname(asset)===".css"?"text/css":"text/javascript"});response.end(await readFile(join(output,asset.slice(1))));return;}
   response.writeHead(200,{"content-type":"text/html;charset=utf-8"});response.end(html);
  }catch{response.writeHead(500);response.end();}});
  const {chromium}:{chromium:typeof Chromium}=await import(process.env.PLAYWRIGHT_IMPORT??"playwright-core");browser=await chromium.launch({headless:true,...(process.env.M01_SETTINGS_BROWSER_EXECUTABLE?{executablePath:process.env.M01_SETTINGS_BROWSER_EXECUTABLE}:{}),args:["--no-sandbox"]});await mkdir(evidence,{recursive:true});
 });
 afterAll(async()=>{await browser?.close();if(server){server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));}await app?.close();await f?.dispose();if(output)await rm(output,{recursive:true,force:true});if(objects)await rm(objects,{recursive:true,force:true});});
 it("10-A retains the price-change return label in the original merchandiser queue",async()=>{
   const manager=f.people["production-management"]!,stamp=randomUUID().slice(0,8);
   const craft=(await f.access.ensureCrafts(manager,{craftNames:["TEST车缝"]}))[0]!;
   const prices=[{position:1,unitPrice:"12"}];
   const id=(await approvalService.createCase(f.people.merchandiser!,{gender:"男装",styleName:"TEST调价对照",
     deliveryDate:"2026-12-20",estimatedCutPieceSendDate:"2026-11-10",daxingUnitPrice:"12",
     lineItems:[{styleNo:"TEST-PR-"+stamp,color:"黑",quantity:10}]},randomUUID())).value.sourcingCaseId;
   await approvalService.quoteIePrice(f.people.ie!,id,{linePrices:prices},randomUUID());
   await approvalService.recordManagementDecision(manager,id,{linePrices:prices,craftIds:[craft.craftId],supplierId:f.supplierId,cuttingProcess:"in_house"},randomUUID());
   await decideSeenSourcingOwner(approvalService,f.people.owner!,id,{decision:"approved"},randomUUID());
   const old=(await f.contracts.getCurrent(f.root,id)).item!;
   await approvalService.requestPriceReapplication(manager,id,{unitPrice:"11",changeReason:"TEST只改单价",
     expectedDecisionId:(await f.sourcing.getCase({...manager,authorizationCapability:"sourcing:view"},id)).decision!.sourcingDecisionId,
     expectedContractDocumentId:old.sourcingContractDocumentId},randomUUID());
   const current=(await f.contracts.getCurrent(f.root,id)).item!;
   const queue=await browser.newPage();
   try{
     await queue.context().addCookies([{name:"dx_rework_session",value:merchToken,url:base}]);
     await queue.goto(base+"/ui/my-tasks?module=sourcing");
     const task=queue.locator(`a.my-todo-row[href*="/sourcing/orders/${id}"]`).filter({hasText:"调价合同待签回"});
     expect(await task.locator("p").first().innerText()).toContain("调价合同 V"+current.contractVersion);
     await queue.screenshot({path:join(evidence,"10-A-price-todo.png"),fullPage:true});
   }finally{await queue.context().close();}
 });

 it("02 changes only the active split PO before reconciliation and preserves both tax templates",async()=>{
   const manager=f.people["production-management"]!, owner=f.people.owner!,stamp=randomUUID().slice(0,8);
   const {caseId:id}=await f.bulkReady("无",undefined,2,approvalService,{poQuantities:[40,60],poColors:["黑","蓝"],stopBeforeCompletion:true});
   const original=(await f.contracts.getCurrent(manager,id)).item!;
   const incoming=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:"TEST-02-"+stamp.toUpperCase(),supplierType:"factory",supplierName:"TEST tax "+stamp,address:"TEST",contractEntityName:"TEST tax",partyBRepresentative:"TEST",payeeName:"TEST",bankAccount:"TEST01",bankName:"TEST",changeReason:"TEST 蓝款转厂"}));
   const decision=(await f.sourcing.getCase({...manager,authorizationCapability:"sourcing:view"},id)).decision!;
   await approvalService.requestFactoryChange(manager,id,{supplierId:incoming.supplierId,taxIncluded:true,unitPrice:"6",
     selectedPositions:[2],linePrices:[{position:2,quantity:60,unitPrice:"6"}],expectedDecisionId:decision.sourcingDecisionId,changeReason:"TEST 蓝款转厂"},randomUUID());
   const proposal=(await approvalService.getCurrentFactoryChange({...manager,authorizationCapability:"sourcing:view"},id)).item!;
   await approvalService.decideFactoryChange(owner,id,proposal.factoryChangeRequestId,{decision:"approved",verificationReason:"TEST 仅蓝色转厂"},randomUUID());
   const before=await f.contracts.getCurrent(manager,id);
   expect(before.schedule).toMatchObject({canRequest:true,poDates:[{position:2,date:"2026-12-10"}]});
   const go=async(value:string)=>{
     const page=await browser.newPage({viewport:{width:1363,height:936}});page.setDefaultTimeout(12000);
     await page.context().addCookies([{name:"dx_rework_session",value,url:base}]);
     await page.goto(base+"/ui/sourcing/orders/"+id);
     await page.locator(".sc-list .sc-row").nth(1).waitFor();
     return page;
   };
   const manage=await go(managerToken),ledger=await go(financeToken);
   try{
     const former=ledger.getByRole("heading",{name:"旧厂生产份额核对"}).locator("..");
     await former.getByRole("button",{name:"确认本厂一致"}).click();
     await former.getByText("本厂核对已记录").waitFor();
     await manage.reload();
     await manage.getByRole("button",{name:"修改交期",exact:true}).click();
     expect(await manage.getByLabel(/工厂交货日/).count()).toBe(1);
     await manage.getByLabel(/蓝.*工厂交货日/).fill("2026-12-12");
     await manage.getByLabel("改期原因").fill("TEST 蓝色工厂交期");
     const changing=manage.waitForResponse(r=>r.url().endsWith(id+"/contract/schedule-dates")&&r.request().method()==="POST");
     await manage.getByRole("button",{name:"保存并生成新合同"}).click();
     const changed=await changing;expect(changed.status(),await changed.text()).toBe(200);
     const after=await f.contracts.getCurrent(manager,id);
     expect(after.item).toMatchObject({contractVersion:before.item!.contractVersion+1,status:"ready"});
     const pdfs=[];
     for(const [index,doc] of [original,before.item!,after.item!].entries()){
       const key=(await f.db.query("SELECT object_key FROM attachments WHERE attachment_id=$1",[doc.pdfAttachmentId])).rows[0].object_key;
       const pdf=await f.storage.readBytes(key,5_000_000);
       const {getDocument}=await import("pdfjs-dist/legacy/build/pdf.mjs");
       const loading=getDocument({data:new Uint8Array(pdf)});
       try{
         const text=(await (await (await loading.promise).getPage(1)).getTextContent()).items.map(item=>"str" in item?item.str:"").join("").replace(/\s/g,"");
         expect(text).toContain(index?"（含税）":"（不含税）");
         expect(text).toContain(index?"广州市传麒制衣有限公司":"广州市达兴服装制造有限公司");
         expect(text).toContain(index?"360元":"500元");
         expect(text).toContain(index===2?"2026-12-12":"2026-12-10");
         expect(text).toContain("甲乙双方各负责一程运费");
         pdfs.push({version:doc.contractVersion,sha256:createHash("sha256").update(pdf).digest("hex")});
         await writeFile(join(evidence,"02-V"+doc.contractVersion+".pdf"),pdf);
       }finally{await loading.destroy();}
     }
     const state=(await f.sourcing.getCase({...manager,authorizationCapability:"sourcing:view"},id));
     expect(state.lineItems.map(line=>line.factoryDeliveryDate)).toEqual(["2026-12-10","2026-12-12"]);
     await ledger.reload();
     await ledger.getByRole("button",{name:"确认与合同一致",exact:true}).click();
     await ledger.getByText("与合同一致，订单已归档").first().waitFor();
     await manage.reload();await manage.locator(".sc-row").nth(1).waitFor();
     expect(await manage.getByRole("button",{name:"修改交期",exact:true}).count()).toBe(0);
     const receipts=(await f.db.query("SELECT contract_version,actual_quantity,actual_total_amount FROM sourcing_finance_reconciliations WHERE sourcing_case_id=$1 ORDER BY reconciliation_version",[id])).rows;
     expect(receipts.map(r=>[r.contract_version,r.actual_quantity,r.actual_total_amount])).toEqual([[1,40,"200.00"],[3,60,"360.00"]]);
     await writeFile(join(evidence,"02-split.json"),JSON.stringify({id,pdfs,receipts}));
   }finally{await manage.context().close();await ledger.context().close();}
 },180000);
 it("10-E keeps original style and contract editing controls beside returns",async()=>{
   const previous=process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT;
   process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT="2020-01-01T00:00:00Z";
   try{
   const manager=f.people["production-management"]!, merch=f.people.merchandiser!, owner=f.people.owner!;
   const stamp=randomUUID().slice(0,8);

   const craft=(await f.access.ensureCrafts(manager,{craftNames:["TEST车缝"]}))[0]!;
   const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
   const date=(days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10);
   const prices=[{position:1,unitPrice:"15"},{position:2,unitPrice:"10"}];
   const order=await approvalService.createCase(merch,{gender:"男装",styleName:"TEST 交期与分厂",deliveryDate:date(10),
    estimatedCutPieceSendDate:day,daxingUnitPrice:"15",lineItems:[{styleNo:"TEST-BK-"+stamp,color:"黑",quantity:40},{styleNo:"TEST-BL-"+stamp,color:"蓝",quantity:60}]},randomUUID());
   const id=order.value.sourcingCaseId;
   await approvalService.quoteIePrice(f.people.ie!,id,{linePrices:prices},randomUUID());
   await approvalService.recordManagementDecision(manager,id,{linePrices:prices,craftIds:[craft.craftId],supplierId:f.supplierId,cuttingProcess:"in_house"},randomUUID());
   await decideSeenSourcingOwner(approvalService,owner,id,{decision:"approved"},randomUUID());
   const old=(await f.contracts.getCurrent(f.root,id)).item!;
   const goto=async(value:string,width:number)=>{
     const ctx=await browser.newContext({viewport:{width,height:900}});
     await ctx.addCookies([{name:"dx_rework_session",value,url:base}]);
     const page=await ctx.newPage();
     page.setDefaultTimeout(25000);
     await page.goto(base+"/ui/sourcing/orders/"+id);
     await page.locator(".sourcing-workflow-rail").waitFor({state:"attached"});
     return page;
   };

   const merchPage=await goto(merchToken,1363);
   const action=(page:typeof merchPage,name:string)=>page.getByRole("button",{name,exact:true});
   const save=async(page:typeof merchPage,name:string,route:string)=>{
     const wait=page.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith(id+route),{timeout:18000});
     await action(page,name).click();const res=await wait;
     expect(res.status(),await res.text()).toBeLessThan(300);
   };
   const style="TEST-NEW-"+stamp;
   try{
     await action(merchPage,"修改款号").click();
     await merchPage.locator(".sourcing-style-editor input").first().fill(style+"-first");
     await save(merchPage,"保存款号","/styles");
     await merchPage.locator(".sourcing-style-editor").waitFor({state:"detached"});
     await merchPage.reload();
     await action(merchPage,"修改款号").click();
     expect(await merchPage.locator(".sourcing-style-editor input").first().inputValue()).toBe(style+"-first");
     await merchPage.locator(".sourcing-style-editor").getByText("取消",{exact:true}).click();
     await action(merchPage,"更新合同信息").click();
     await action(merchPage,"更新供应商以及合同信息").waitFor();
     expect(await action(merchPage,"修改合同内容").count()).toBe(0);
     await merchPage.reload();
     const proof=await sharp({create:{width:6,height:6,channels:3,background:"#204060"}}).png().toBuffer();
     const pick=merchPage.locator('input[multiple][accept*=".jpg"][accept*=".pdf"]').first();
     const saved=merchPage.waitForResponse(r=>r.url().endsWith(id+"/contract-return")&&r.request().method()==="POST");
     await pick.setInputFiles({name:"TEST original signature.png",mimeType:"image/png",buffer:proof});
     const receipt=await (await saved).json();
     expect(receipt).toMatchObject({currentContractReturned:true,signedContractVersion:2});
     await action(merchPage,"修改款号").click();
     await merchPage.locator(".sourcing-style-editor input").first().fill(style);
     await save(merchPage,"保存款号","/styles");
     await merchPage.locator(".sourcing-style-editor").waitFor({state:"detached"});
     await merchPage.reload();
     const updated=await new SourcingContractReturnService(f.db).get({...f.root,authorizationCapability:"sourcing:view"},id);
     expect(updated).toMatchObject({currentContractReturned:false,contractReturnedAt:receipt.contractReturnedAt,
       contractReturnDueAt:receipt.contractReturnDueAt,signedContractVersion:2});
     await merchPage.getByText("本版本 V3 无回签记录",{exact:true}).waitFor();
     expect.soft(await merchPage.locator(".sourcing-contract-return-facts summary").innerText()).toContain("本轮首次回签 · V2");
     const list=await merchPage.context().newPage();
     await list.goto(base+"/ui/sourcing/pending?q="+style);
     const row=list.locator(".sourcing-order-card__merchant").first();
     expect.soft(await row.innerText()).toContain("V3 未回签");
     expect.soft(await row.innerText()).toContain("本轮");
     await list.screenshot({path:join(evidence,"02-list.png")});
     await list.close();
     await merchPage.screenshot({path:join(evidence,"02-version.png"),fullPage:true});
   }finally{await merchPage.context().close();}
   const admin=await goto(token,390);
   try{
     const edit=async()=>{
       await action(admin,"更新合同信息").click();
       await action(admin,"修改合同内容").click();
       const note=admin.locator("dialog[open] textarea").first();
       await note.waitFor();return note;
     };
     const message="TEST 合同附记 "+stamp, note=await edit();await note.fill(message);
     await save(admin,"预览合同","/contract/content/preview");
     await admin.getByText("打开修改后的 PDF 预览",{exact:true}).waitFor();
     await save(admin,"保存并生成新版合同","/contract/content");
     await admin.locator("dialog[open] textarea").first().waitFor({state:"detached"});
     await admin.reload();expect(await (await edit()).inputValue()).toBe(message);
     const next=(await f.contracts.getCurrent(f.root,id)).item!;
     expect(next.contractVersion).toBeGreaterThan(old.contractVersion);
     expect(next.pdfAttachmentId).not.toBe(old.pdfAttachmentId);
     const state=await new SourcingContractReturnService(f.db).get({...f.root,authorizationCapability:"sourcing:view"},id);
     expect(state.activeContracts?.find(d=>d.documentId===next.sourcingContractDocumentId)?.lines).toEqual([
       {styleNo:style,color:"黑",quantity:40},{styleNo:"TEST-BL-"+stamp,color:"蓝",quantity:60}]);
     await writeFile(join(evidence,"original-controls.json"),JSON.stringify({id,style,before:old.contractVersion,after:next.contractVersion,message}));
   }finally{await admin.context().close();}
   }finally{if(previous===undefined)delete process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT;else process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT=previous;}
 },180000);

 it("10-C changes one colour and factory scope, returns and approves on mobile",async()=>{
   const manager=f.people["production-management"]!, merch=f.people.merchandiser!, owner=f.people.owner!;
   const stamp=randomUUID().slice(0,8);
   const viewer={...manager,authorizationCapability:"sourcing:view"};
   const craft=(await f.access.ensureCrafts(manager,{craftNames:["TEST车缝"]}))[0]!;
   const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
   const date=(days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10);
   const prices=[{position:1,unitPrice:"15"},{position:2,unitPrice:"10"}];
   const order=await approvalService.createCase(merch,{gender:"男装",styleName:"TEST 交期与分厂",deliveryDate:date(10),
    estimatedCutPieceSendDate:day,daxingUnitPrice:"15",lineItems:[{styleNo:"TEST-BK-"+stamp,color:"黑",quantity:40},{styleNo:"TEST-BL-"+stamp,color:"蓝",quantity:60}]},randomUUID());
   const id=order.value.sourcingCaseId;
   await approvalService.quoteIePrice(f.people.ie!,id,{linePrices:prices},randomUUID());
   await approvalService.recordManagementDecision(manager,id,{linePrices:prices,craftIds:[craft.craftId],supplierId:f.supplierId,cuttingProcess:"in_house"},randomUUID());
   await decideSeenSourcingOwner(approvalService,owner,id,{decision:"approved"},randomUUID());
   const old=(await f.contracts.getCurrent(f.root,id)).item!;
   const goto=async(value:string,width:number)=>{
     const ctx=await browser.newContext({viewport:{width,height:900}});
     await ctx.addCookies([{name:"dx_rework_session",value,url:base}]);
     const page=await ctx.newPage();
     page.setDefaultTimeout(25000);
     await page.goto(base+"/ui/sourcing/orders/"+id);
     await page.locator(".sourcing-workflow-rail").waitFor({state:"attached"});
     return page;
   };
   const editor=await goto(managerToken,1363);
   const form=editor.getByRole("region",{name:"价格重新申请"});
   try{
     await form.getByRole("button",{name:"调价与工序"}).click();
     await form.getByLabel(/本次单价 .*蓝/).fill("11");
     await form.getByRole("button",{name:"＋ 新增承包工序"}).click();
     await form.getByLabel("承包工序 2").fill("包装");
     await form.getByLabel("重新申请原因").fill("TEST 仅蓝增加包装费用");
     await editor.screenshot({path:join(evidence,"10-C-price.png"),fullPage:true});
     for(const approve of [false,true]){
       if(approve){
         await editor.reload();
         await form.getByRole("button",{name:"调价与工序"}).click();
         expect(await form.getByLabel(/本次单价 .*蓝/).inputValue()).toBe("11");
         expect(await form.getByLabel("承包工序 2").inputValue()).toBe("包装");
       }
       const post=editor.waitForResponse(r=>r.url().endsWith("/price-reapplications")&&r.request().method()==="POST");
       await form.getByRole("button",{name:"提交价格申请"}).click();
       const res=await post;expect(res.ok(),await res.text()).toBe(true);
       const page=await goto(ownerToken,approve?320:390);
       try{
         const panel=page.getByRole("region",{name:"价格重新申请"});
         await panel.getByText(/增加 60.00 元 · 合计/).waitFor();
         const above=await panel.getByText(/仅蓝增加包装费用/).boundingBox();
         expect(above!.y).toBeLessThan(600);
         expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
         await panel.getByLabel("处理说明").fill("TEST "+(approve?"批准":"请核实工序"));
         await page.screenshot({path:join(evidence,"10-C-price-owner-"+(approve?320:390)+".png")});
         const response=page.waitForResponse(r=>r.url().endsWith("/decision")&&r.request().method()==="POST");
         await panel.getByRole("button",{name:approve?"批准调价":"退回申请"}).click();
         const reply=await response;expect(reply.ok(),await reply.text()).toBe(true);
       }finally{await page.context().close();}
       const current=await f.sourcing.getCase(viewer,id);
       expect(current.decision!.totalAmount).toBe(approve?"1260.00":"1200.00");
       expect(current.decision!.linePrices.map(l=>Number(l.unitPrice))).toEqual([15,approve?11:10]);
       expect(current.approvalSnapshot!.processes).toEqual(approve?["TEST车缝","包装"]:["TEST车缝"]);
       expect(current.ieQuote!.linePrices.map(l=>Number(l.unitPrice))).toEqual([15,10]);
     }
     const latest=(await f.contracts.getCurrent(f.root,id)).item!;
     expect(latest).toMatchObject({status:"ready",contractVersion:old.contractVersion+1});
   }finally{await editor.context().close();}
 });
 it("10-D keeps separate Root template histories in the original settings and preview",async()=>{
   const ctx=await browser.newContext({viewport:{width:1180,height:880}});
   await ctx.addCookies([{name:"dx_rework_session",value:token,url:base}]);
   const page=await ctx.newPage();
   page.setDefaultTimeout(20000);
   try{
     await page.goto(base+"/ui/contract-template");
     const selector=page.getByLabel(/合同类型/),name=page.getByLabel(/模板名称/),party=page.getByLabel(/甲方名称/);
     const untaxed=await name.inputValue(),legal=await party.inputValue();
     await selector.selectOption("yes");
     expect(await party.inputValue()).toBe("广州市传麒制衣有限公司");
     expect(await party.isEditable()).toBe(false);
     await name.fill("TEST 含税模板");
     const preview=page.waitForResponse(r=>r.url().endsWith("/contract-template/preview")&&r.request().method()==="POST");
     await page.getByRole("button",{name:"生成预览"}).click();
     const binary=await preview;expect(binary.ok()).toBe(true);
     expect(binary.headers()["content-type"]).toContain("application/pdf");
     const signature=await page.locator(".contract-template-actions a").evaluate(async link=>{
       const data=await (await fetch((link as HTMLAnchorElement).href)).blob();
       return data.slice(0,5).text();
     });
     expect(signature).toBe("%PDF-");
     const save=page.waitForResponse(r=>r.url().endsWith("/contract-template")&&r.request().method()==="POST");
     await page.getByRole("button",{name:"保存生效"}).click();
     const res=await save;expect(res.ok(),await res.text()).toBe(true);
     const result=await res.json();expect(result.taxed.item.templateName).toBe("TEST 含税模板");
     await page.reload();
     expect(await name.inputValue()).toBe(untaxed);expect(await party.inputValue()).toBe(legal);
     await selector.selectOption("yes");
     expect(await name.inputValue()).toBe("TEST 含税模板");
     expect(await page.getByLabel(/模板版本/).locator("option").count()).toBeGreaterThan(1);
     await page.screenshot({path:join(evidence,"10-D-settings.png"),fullPage:true});
   }finally{await ctx.close();}
 });
 it.each(["mixed","uniform","selected","before"])("10-A %s reschedules from the manager detail and checks both shares from the finance detail",async(mode)=>{
   const manager=f.people["production-management"]!, merch=f.people.merchandiser!, owner=f.people.owner!;
   const stamp=randomUUID().slice(0,8);
   const viewer={...manager,authorizationCapability:"sourcing:view"};
   const craft=(await f.access.ensureCrafts(manager,{craftNames:["TEST车缝"]}))[0]!;
   const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
   const date=(days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10);
   const prices=[{position:1,unitPrice:"15"},{position:2,unitPrice:"10"}];
   const order=await approvalService.createCase(merch,{gender:"男装",styleName:"TEST 交期与分厂",deliveryDate:date(10),
    estimatedCutPieceSendDate:day,daxingUnitPrice:"15",lineItems:[{styleNo:"TEST-BK-"+stamp,color:"黑",quantity:40},{styleNo:"TEST-BL-"+stamp,color:"蓝",quantity:60}]},randomUUID());
   const id=order.value.sourcingCaseId,path="/api/sourcing/cases/"+id;
   await approvalService.quoteIePrice(f.people.ie!,id,{linePrices:prices},randomUUID());
   const goto=async(value:string,width:number)=>{
     const ctx=await browser.newContext({viewport:{width,height:900}});
     await ctx.addCookies([{name:"dx_rework_session",value,url:base}]);
     const page=await ctx.newPage();
     page.setDefaultTimeout(25000);
     await page.goto(base+"/ui/sourcing/orders/"+id);
     await page.locator(".sourcing-workflow-rail").waitFor({state:"attached"});
     return page;
   };
   const checkLayout=async(page:Page,file:string)=>{
     expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
     await page.screenshot({path:join(evidence,"10-A-"+file+".png"),fullPage:true});
   };
   const contractFile=async(attachment:string,tag:string)=>{
     const row=(await f.db.query("SELECT object_key FROM attachments WHERE attachment_id=$1",[attachment])).rows[0]!;
     const pdf=await f.storage.readBytes(row.object_key,5_000_000);
     expect(Buffer.from(pdf).subarray(0,4).toString()).toBe("%PDF");
     const {getDocument}=await import("pdfjs-dist/legacy/build/pdf.mjs");
     const loading=getDocument({data:new Uint8Array(pdf)});
     try{
       const doc=await loading.promise;
       const content=(await Promise.all(Array.from({length:doc.numPages},async(_,i)=>
         (await (await doc.getPage(i+1)).getTextContent()).items.map(item=>"str" in item?item.str:"").join("")))).join("").replace(/\s/g,"");
       const tax=tag!=="tax-next";
       expect(content).toContain(tax?"（含税）":"（不含税）");
       expect(content.includes("广州市传麒制衣有限公司")).toBe(tax);
       expect(content).toContain(tax?"1,200元":"440元");
       if(tax)expect(content).toContain("收到对应发票后付款");
       else expect(content).not.toContain("收到对应发票后付款");
     }finally{await loading.destroy();}
     await writeFile(join(evidence,tag+".pdf"),pdf);
   };
   if(mode==="selected"){
     const selectPage=await goto(managerToken,1363);
     try{
       const form=selectPage.locator("fieldset.sourcing-submission-fields:enabled");
       await form.getByRole("combobox").and(selectPage.locator("input")).first().fill("TEST anchor factory");
       await form.getByRole("option",{name:/TEST anchor factory/}).first().click();
       const tax=form.getByLabel("是否含税",{exact:true});
       expect(await tax.inputValue()).toBe("no");
       await tax.selectOption("yes");
       await form.getByLabel("第 1 项工艺",{exact:true}).fill("TEST车缝");
       await form.getByLabel(/裁床工序/).selectOption("in_house");
       await form.getByLabel(/选厂.*说明/).fill("TEST 含税成交，保持原承包范围");
       await checkLayout(selectPage,"tax-manager");
       const posted=selectPage.waitForResponse(r=>r.url().endsWith("/management-decisions")&&r.request().method()==="POST");
       await form.getByRole("button",{name:"提交调价与选厂"}).click();
       const response=await posted;
       expect(response.ok(),await response.text()).toBe(true);
     }catch(error){console.info("TEST manager",(await selectPage.locator("body").innerText()).slice(-900));throw error;}finally{await selectPage.context().close();}
     const phone=await goto(ownerToken,390);
     try{
       await phone.getByText(/本厂合同.*含税.*广州市传麒制衣有限公司/).first().waitFor();
       await checkLayout(phone,"tax-owner");
       const decision=phone.waitForResponse(r=>r.url().endsWith("/owner-decisions")&&r.request().method()==="POST");
       await phone.getByRole("button",{name:"批准方案"}).click();
       const response=await decision;expect(response.ok(),await response.text()).toBe(true);
     }finally{await phone.context().close();}
   }else{
     await approvalService.recordManagementDecision(manager,id,{linePrices:prices,craftIds:[craft.craftId],supplierId:f.supplierId,cuttingProcess:"in_house"},randomUUID());
     await decideSeenSourcingOwner(approvalService,owner,id,{decision:"approved"},randomUUID());
   }
   const old=(await f.contracts.getCurrent(f.root,id)).item!;
   if(mode==="selected")await contractFile(old.pdfAttachmentId!,"tax-first");
   const stale=await goto(financeToken,1180);
   const managerPage=await goto(managerToken,390);
   try{
     const match={name:"确认与合同一致",exact:true};
     await stale.getByRole("button",match).waitFor();
     await managerPage.getByRole("button",{name:"修改交期",exact:true}).click();
     await managerPage.getByLabel("要求交货日期",{exact:true}).fill(date(12));
     await managerPage.getByLabel("改期原因",{exact:true}).fill("TEST同一工厂顺延两天");
     await checkLayout(managerPage,"schedule");
     const posted=managerPage.waitForResponse(r=>r.url().endsWith(path+"/contract/schedule-dates")&&r.request().method()==="POST");
     await managerPage.getByRole("button",{name:"保存并生成新合同"}).click();
     const response=await posted;
     expect(response.status(),await response.text()).toBe(200);
     const next=(await response.json()).item;
     expect(next.contractVersion).toBe(old.contractVersion+1);
     expect(next.status).toBe("ready");
     await managerPage.getByText(next.contractNumber,{exact:true}).first().waitFor();
     const current=await f.sourcing.getCase(viewer,id);
     expect(current.deliveryDate).toBe(date(12));
     expect(current.decision?.totalAmount).toBe("1200.00");
     const locked=stale.waitForResponse(r=>r.url().endsWith(path+"/finance-reconciliations"));
     await stale.getByRole("button",match).click();
     expect((await locked).status()).toBe(409);
     expect((await f.db.query("SELECT 1 FROM sourcing_finance_reconciliations WHERE sourcing_case_id=$1",[id])).rowCount).toBe(0);
     const handover=await goto(merchToken,1165);
     try{
       expect(await handover.getByRole("button",{name:"修改交期",exact:true}).count()).toBe(0);
       await handover.getByText(next.contractNumber,{exact:true}).first().waitFor();
       const denied=await handover.request.post(base+path+"/contract/schedule-dates",{data:{},headers:{"idempotency-key":randomUUID()}});
       expect(denied.status()).toBe(403);
       const tasks=(await f.db.query("SELECT recipient_user_id FROM rework_todos WHERE entity_id=$1 AND category='sourcing_schedule_contract_return' AND status='pending'",[id])).rows;
       expect(tasks).toEqual([{recipient_user_id:merch.actorId}]);
       await checkLayout(handover,"handover");
       if(mode==="uniform"){
         await handover.goto(base+"/ui/my-tasks?module=sourcing");
         const task=handover.locator(`a.my-todo-row[href*="/sourcing/orders/${id}"]`).filter({hasText:"改期合同待签回"});
         await task.waitFor();
         expect.soft(await task.locator("p").first().innerText()).toContain("改期合同 V"+next.contractVersion);
         await checkLayout(handover,"schedule-todo");
         await task.click();
         await handover.getByText(next.contractNumber,{exact:true}).first().waitFor();
       }
     }finally{await handover.context().close();}
     const incoming=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:"TEST-N-"+stamp.toUpperCase(),supplierType:"factory",supplierName:"TEST incoming "+stamp,address:"TEST",contractEntityName:"TEST new",partyBRepresentative:"TEST",payeeName:"TEST",bankAccount:"TEST01",bankName:"TEST",changeReason:"TEST 本单分厂"}));
     if(mode==="before"){
       const decision=current.decision!.sourcingDecisionId;
       await approvalService.requestFactoryChange(manager,id,{supplierId:incoming.supplierId,unitPrice:"9",selectedPositions:[2],
        linePrices:[{position:2,quantity:60,unitPrice:"9"}],expectedDecisionId:decision,changeReason:"开工前仅转蓝色"},randomUUID());
       const updated=(await f.contracts.getCurrent(f.root,id)).item!;
       expect(updated.status).toBe("ready");
       expect(updated.contractVersion).toBe(next.contractVersion+1);
       const split=async()=> (await f.db.query("SELECT execution_id,quantity,total_amount::text,lines FROM sourcing_execution_settlements($1) ORDER BY decision_version",[id])).rows;
       const before=await split();
       expect(before.map(x=>[x.quantity,x.total_amount,x.lines[0].position])).toEqual([[40,"600.00",1],[60,"540.00",2]]);
       await managerPage.reload();
       await managerPage.locator(".po-sentence").first().waitFor();
       const first=await new SourcingProductionService(f.db).dispatch(f.root,id,{sourcingContractDocumentId:updated.sourcingContractDocumentId,confirmed:true},randomUUID());
       expect(await split()).toEqual(before);
       const reporting=new ProductionReportingService(f.db);
       await reporting.report(f.root,first.value.productionOrderId,{position:1,quantity:40,businessDate:day},randomUUID());
       await reporting.report(f.root,first.value.productionOrderId,{factoryDecisionId:before[1].execution_id,position:2,quantity:60,businessDate:day},randomUUID());
       expect(await split()).toEqual(before);
       return;
     }
     const dispatched=await new SourcingProductionService(f.db).dispatch(f.root,id,{sourcingContractDocumentId:next.sourcingContractDocumentId,confirmed:true},randomUUID());
     const reporting=new ProductionReportingService(f.db);
     for(const [position,quantity] of [[1,10],[2,20]] as const)
       await reporting.report(f.root,dispatched.value.productionOrderId,{position,quantity,businessDate:day},randomUUID());
     await stale.reload();
     await stale.getByRole("button",match).waitFor();
     if(mode!=="uniform"){
       // No bypass fixture: use the real form and the owner approval page.
       await managerPage.reload();
       const form=managerPage.getByRole("region",{name:"订单转厂"});
       await form.getByRole("button",{name:"订单转厂"}).click();
       await form.getByRole("combobox").and(managerPage.locator("input")).first().fill("TEST incoming "+stamp);
       await form.getByRole("option",{name:/TEST incoming/}).first().click();
       if(mode==="selected"){
         expect(await form.getByLabel("是否含税",{exact:true}).inputValue()).toBe("no");
         await form.getByLabel(/转出 .*黑/).uncheck();
         await form.getByRole("button",{name:/添加工序/}).click();
         await form.getByLabel("工序名称").fill("包装装袋");
         await form.getByLabel("工序名称").press("Enter");
       }else await form.getByLabel(/新加工单价 .*黑/).fill("14");
       await form.getByLabel(/新加工单价 .*蓝/).fill("11");
       await form.getByLabel("转厂原因").fill("TEST 蓝涨黑降，余量按厂核对");
       await checkLayout(managerPage,mode+"-transfer");
       if(mode==="selected"){
         await managerPage.setViewportSize({width:1180,height:852});
         await checkLayout(managerPage,"selected-transfer-wide");
       }
       const post=managerPage.waitForResponse(r=>r.url().endsWith(path+"/factory-changes/management"));
       await form.getByRole("button",{name:"提交转厂"}).click();
       const requested=await post;
       expect(requested.ok(),await requested.text()).toBe(true);
       const mobile=await goto(ownerToken,360);
       try{
         const approval=mobile.getByRole("region",{name:"订单转厂"});
         await approval.getByText(/10 → 11/).waitFor();
         await approval.getByLabel("审批说明").fill("TEST 确认两行余量及金额");
         await checkLayout(mobile,mode+"-owner-transfer");
         const approve=mobile.waitForResponse(r=>r.url().endsWith("/owner-decision"));
         await approval.getByRole("button",{name:"批准转厂"}).click();
         const res=await approve;expect(res.ok(),await res.text()).toBe(true);
       }finally{await mobile.context().close();}
       const approved=(await f.contracts.getCurrent(f.root,id)).item!;
       expect(approved?.status).toBe("ready");
       expect(approved?.contractVersion).toBe(next.contractVersion+1);
       if(mode==="selected"){
         await contractFile(next.pdfAttachmentId,"tax-schedule");
         await contractFile(approved.pdfAttachmentId!,"tax-next");
         const receipt=await stale.request.get(base+path+"/factory-settlements");expect(receipt.status()).toBe(200);
         const settled=await receipt.json();
         expect(settled.items).toEqual(expect.arrayContaining([
           expect.objectContaining({currentFactory:false,taxIncluded:true,partyAName:"广州市传麒制衣有限公司",totalAmount:"800.00"}),
           expect.objectContaining({currentFactory:true,taxIncluded:false,totalAmount:"440.00"})
         ]));
       }
     }else{
     await approvalService.requestFactoryChange(manager,id,{supplierId:incoming.supplierId,unitPrice:"11",changeReason:"TEST 转厂余量"},randomUUID());
     const proposal=(await approvalService.getCurrentFactoryChange(viewer,id)).item!;
     if(proposal.status==="pending_owner")await approvalService.decideFactoryChange(owner,id,proposal.factoryChangeRequestId,{decision:"approved",verificationReason:"TEST只转余量"},randomUUID());
     }
     const outdated=stale.waitForResponse(r=>r.url().endsWith(path+"/finance-reconciliations"));
     await stale.getByRole("button",match).click();
     expect((await outdated).status()).toBe(409);
     expect((await f.db.query("SELECT 1 FROM sourcing_finance_reconciliations WHERE sourcing_case_id=$1",[id])).rowCount).toBe(0);
     await stale.reload();
     const former=stale.getByRole("heading",{name:"旧厂生产份额核对"}).locator("..");
     if(mode==="selected")await former.getByText(/含税.*广州市传麒制衣有限公司/).first().waitFor();
     await former.getByText(mode==="selected"?/800[.]00/:/350[.]00/).first().waitFor();
     for(const amount of [mode==="selected"?"600.00":"150.00","200.00"])expect(await former.innerText()).toContain(amount);
     if(mode==="mixed"){
       const financial=await stale.locator("body").innerText();
       for(const amount of ["420.00","440.00","860.00"])expect(financial).toContain(amount);
     }
     if(mode==="selected"){
       await managerPage.reload();
       const sentence=managerPage.locator(".po-sentence").first();
       await sentence.waitFor();
       expect(await sentence.innerText()).toMatch(/黑.*40.*蓝.*20.*incoming.*蓝.*40.*1,?240/);
       await checkLayout(managerPage,"selected-sentence");
       const approvals=(await f.db.query("SELECT processes,quantity,sourcing_decision_id FROM sourcing_approval_snapshots WHERE sourcing_case_id=$1 ORDER BY decision_version",[id])).rows;
       expect(approvals.at(-1).processes).toContain("包装装袋");
       expect(approvals[0].processes).not.toContain("包装装袋");
       const productionId=dispatched.value.productionOrderId;
       await reporting.report(f.root,productionId,{position:1,quantity:30,businessDate:day},randomUUID());
       await reporting.report(f.root,productionId,{factoryDecisionId:approvals.at(-1).sourcing_decision_id,position:2,quantity:40,businessDate:day},randomUUID());
       const lines=await f.db.query(`SELECT p.decision_version,l.position,l.quantity,l.completed_quantity,p.processes FROM sourcing_production_factory_orders p
        CROSS JOIN LATERAL sourcing_factory_execution_lines(p.production_order_id,p.sourcing_decision_id) l
        WHERE p.production_order_id=$1 AND l.quantity>0 ORDER BY p.decision_version,l.position`,[productionId]);
       expect(lines.rows.map(l=>[l.position,l.quantity,l.completed_quantity])).toEqual([[1,40,40],[2,20,20],[2,40,40]]);
       expect(lines.rows.at(-1).processes).toContain("包装装袋");
       await writeFile(join(evidence,"selected-production.json"),JSON.stringify({id,lines:lines.rows,approvals}));
     }
     await checkLayout(stale,mode+"-split");
     await former.getByRole("button",{name:"确认本厂一致"}).click();
     await former.getByText("本厂核对已记录").waitFor();
     const receipts=async()=> (await f.db.query("SELECT * FROM sourcing_finance_reconciliations WHERE sourcing_case_id=$1 ORDER BY reconciliation_version",[id])).rows;
     const oldReceipt=(await receipts())[0];
     if(mode==="uniform"){
       const queue=await browser.newPage();
       try{
         await queue.context().addCookies([{name:"dx_rework_session",value:merchToken,url:base}]);
         await queue.goto(base+"/ui/my-tasks?module=sourcing");
         const transfer=queue.locator(`a.my-todo-row[href*="/sourcing/orders/${id}"]`).filter({hasText:"转厂合同待签回"});
         expect(await transfer.innerText()).toContain("新加工厂");
         await checkLayout(queue,"transfer-todo");
       }finally{await queue.context().close();}
       await managerPage.reload();
       await managerPage.getByRole("button",{name:"修改交期",exact:true}).click();
       await managerPage.getByLabel("要求交货日期",{exact:true}).fill(date(13));
       await managerPage.getByLabel("改期原因",{exact:true}).fill("TEST原厂已核，只顺延新厂");
       const change=managerPage.waitForResponse(r=>r.url().endsWith(path+"/contract/schedule-dates")&&r.request().method()==="POST");
       await managerPage.getByRole("button",{name:"保存并生成新合同"}).click();
       const revised=await change;
       expect(revised.status(),await revised.text()).toBe(200);
       expect((await revised.json()).item).toMatchObject({status:"ready",contractVersion:next.contractVersion+2});
       expect(await receipts()).toEqual([oldReceipt]);
       await stale.reload();
       await stale.getByRole("button",match).waitFor();
     }
     await stale.getByRole("button",match).click();
     await stale.getByText("与合同一致，订单已归档").first().waitFor();
     const saved=(await f.db.query("SELECT sourcing_reconciliation_id,sourcing_case_id,sourcing_contract_document_id,contract_version,actual_quantity,actual_total_amount,approved_lines FROM sourcing_finance_reconciliations WHERE sourcing_case_id=$1 ORDER BY reconciliation_version",[id])).rows;
     expect(saved.map(row=>[row.actual_quantity,row.actual_total_amount,row.approved_lines.map((line:{totalAmount:string})=>line.totalAmount)]))
       .toEqual(mode==="selected"?[[60,"800.00",["600.00","200.00"]],[40,"440.00",["440.00"]]]:[[30,"350.00",["150.00","200.00"]],mode==="mixed"?[70,"860.00",["420.00","440.00"]]:[70,"770.00",["330.00","440.00"]]]);
     expect(saved.map(row=>[row.sourcing_case_id,row.contract_version])).toEqual([[id,next.contractVersion],[id,next.contractVersion+(mode==="uniform"?2:1)]]);
     expect(saved[0].sourcing_contract_document_id).toBe(next.sourcingContractDocumentId);
     if(mode==="selected")await writeFile(join(evidence,"selected-reconciled.json"),JSON.stringify({id,saved}));
     if(mode==="mixed"){
       const totals=await f.db.query("SELECT sum(actual_quantity)::int units,sum(actual_total_amount) amount FROM sourcing_finance_reconciliations WHERE sourcing_case_id=$1",[id]);
       expect(totals.rows).toEqual([{units:100,amount:"1210.00"}]);
       await writeFile(join(evidence,"10-A-both.json"),JSON.stringify({id,saved,totals:totals.rows},null,2));
     }
     expect((await f.sourcing.getCase(viewer,id)).status).toBe("closed");
     await stale.goto(base+"/ui/sourcing/orders/"+id+"?view=node-history&node=finance&entryId="+saved[0].sourcing_reconciliation_id);
     await stale.getByText("本次核对金额",{exact:true}).waitFor();
     const historical=await stale.locator(".sourcing-node-history").innerText();
     expect(historical).toContain(mode==="selected"?"800":"350");
     expect(historical).toContain(mode==="selected"?"600.00":"150.00");
     expect(historical).toContain("200.00");
     await checkLayout(stale,"historical");
     if(mode==="selected"){
       expect(historical).toContain("含税 · 甲方 广州市传麒制衣有限公司");
       await stale.goto(base+"/ui/sourcing/orders/"+id+"?view=node-history&node=finance&entryId="+saved[1].sourcing_reconciliation_id);
       await stale.getByText("本次核对金额",{exact:true}).waitFor();
       const nextHistory=await stale.locator(".sourcing-node-history").innerText();
       expect(nextHistory).toContain("不含税 · 甲方 广州市达兴服装制造有限公司");
       expect(nextHistory).toContain("440.00");
       // 10-E: both active factories own a different PDF. Use the normal
       // merchandiser view and signed object-store transport for both files.
       const signedPage=await goto(merchToken,1180);
       try{
         const sent:Array<{path:string,status:number,time:string,requestId:string|undefined}>=[];
         signedPage.on("response",r=>{
           if(r.request().method()==="POST")sent.push({path:new URL(r.url()).pathname,status:r.status(),time:new Date().toISOString(),requestId:r.headers()["x-request-id"]});
         });
         const originals:Buffer[]=[];
         const grid=signedPage.locator(".sc-list");
         await grid.waitFor({timeout:12000});
         expect(await grid.locator(".sc-row").count()).toBe(2);
         for(const [i,width] of [1180,390].entries()){
           await signedPage.setViewportSize({width,height:910});
           const row=grid.locator(".sc-row").nth(i);
           expect(await row.innerText()).toContain(i===0?"800.00":"440.00");
           await row.getByRole("button",{name:/回传 V/}).click();
           const panel=signedPage.getByRole("dialog",{name:"合同回传"}),card=panel.locator(".sc-signed");
           await card.waitFor();
           expect(await card.innerText()).toContain(i===0?"800.00":"440.00");
           expect(await card.innerText()).toContain(i===0?"含税":"不含税");
           expect(await card.innerText()).toContain(i===0?"黑":"蓝");
           expect(await card.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
           await signedPage.screenshot({path:join(evidence,"return-"+width+".png")});
           const name="TEST-signed-factory-"+i+".png";
           const buffer=await sharp({create:{width:12,height:12,channels:3,background:i?"#248674":"#253645"}}).png().toBuffer();
           originals.push(buffer);
           const receipt=signedPage.waitForResponse(res=>res.url().endsWith(path+"/contract-return")&&res.request().method()==="POST");
           await panel.locator("input[type=file]").setInputFiles({name,mimeType:"image/png",buffer});
           const response=await receipt;expect(response.status(),await response.text()).toBeLessThan(300);
           const result=await response.json();
           expect(result.activeContracts.map((d:{uploadedFileCount:number})=>d.uploadedFileCount)).toEqual([1,i]);
           expect(result.currentContractReturned).toBe(i===1);
           await card.getByText(name,{exact:true}).waitFor();
           await signedPage.screenshot({path:join(evidence,"return-saved-"+width+".png")});
           await panel.getByRole("button",{name:"返回订单",exact:true}).click();
           await row.getByText("已回签",{exact:true}).waitFor();
         }
         await signedPage.reload();
         await grid.locator(".sc-status.signed").nth(1).waitFor();
         await grid.getByText("原合同及回签记录",{exact:true}).click();
         for(const i of [0,1]){
           const link=grid.getByText("TEST-signed-factory-"+i+".png",{exact:true});await link.waitFor();
           const download=await signedPage.request.get(new URL((await link.getAttribute("href"))!,base).href);
           expect(download.status()).toBe(200);
           expect(await download.body()).toEqual(originals[i]);
         }
         expect(sent.filter(r=>r.path==="/acceptance-files/upload").map(r=>r.status)).toEqual([204,204]);
         await writeFile(join(evidence,"02-transfers.json"),JSON.stringify({id,sent}));
         const dbRows=(await f.db.query(`SELECT s.sourcing_contract_document_id AS id,a.original_filename AS name
           FROM sourcing_contract_return_submissions s JOIN sourcing_contract_return_attachments l USING(submission_id)
           JOIN attachments a USING(attachment_id) WHERE s.sourcing_case_id=$1 ORDER BY s.revision`,[id])).rows;
         expect(dbRows).toEqual(saved.map((entry,i)=>({id:entry.sourcing_contract_document_id,name:"TEST-signed-factory-"+i+".png"})));
         const url=await grid.getByText("TEST-signed-factory-1.png",{exact:true}).getAttribute("href");
         expect(url).toContain("/download?mode=preview");
         const direct=async(value:string)=>{
           const ctx=await browser.newContext();
           try{
             await ctx.addCookies([{name:"dx_rework_session",value,url:base}]);
             return (await ctx.request.get(new URL(url!,base).href,{maxRedirects:0})).status();
           }finally{await ctx.close();}
         };
         const reads=await Promise.all([direct(merchToken),direct(ieToken),direct(await retiredMerch())]);
         expect(reads[0]).toBeGreaterThanOrEqual(200);expect(reads[0]).toBeLessThan(400);
         expect(reads.slice(1)).toEqual([403,401]);
         await writeFile(join(evidence,"return-versions.json"),JSON.stringify({id,dbRows,reads}));
         // The finance viewer can read the linked copies but must not see a full
         // quota warning because editing is unavailable to this role.
         const view=await goto(financeToken,1180);
         try{
           const open=async(page:Page)=>{
             await page.getByRole("button",{name:"查看 V2 回签",exact:true}).click();
             const panel=page.getByRole("dialog",{name:"合同回传"});
             await panel.locator(".sc-signed").waitFor();return panel;
           };
           const add=async(n:number)=>{
             const panel=await open(signedPage),name="TEST-"+n+"-signed.jpg";
             const buffer=appendKnownJpegTrailer(await sharp({create:{width:12,height:12,channels:3,background:n===2?"#214130":"#235611"}}).jpeg().toBuffer());
             await panel.locator("input[type=file]").setInputFiles({name,mimeType:"image/jpeg",buffer});
             const link=panel.getByRole("link",{name:new RegExp(name)});await link.waitFor();
             expect(await (await signedPage.request.get(new URL((await link.getAttribute("href"))!,base).href)).body()).toEqual(buffer);
             await panel.getByRole("button",{name:"返回订单",exact:true}).click();
             await view.reload();const readOnly=await open(view);
             await readOnly.getByText(n+" / 3 份",{exact:true}).waitFor();
             expect(await readOnly.locator("input[type=file]").count()).toBe(0);
             expect.soft((await readOnly.innerText()).includes("本版已达上传上限")).toBe(n===3);
             await view.screenshot({path:join(evidence,"02-readonly-"+n+".png")});
           };
           await add(2);await add(3);
           const result=await (await view.request.get(base+path+"/contract-return")).json();
           expect(result.activeContracts.map((d:{uploadedFileCount:number})=>d.uploadedFileCount)).toEqual([3,1]);
         }finally{await view.context().close();}
       }finally{await signedPage.context().close();}
     }
     if(mode==="uniform"){
       expect((await receipts())[0]).toEqual(oldReceipt);
       await stale.goto(base+"/ui/sourcing/orders/"+id+"?view=node-history&node=finance&entryId="+saved[1].sourcing_reconciliation_id);
       await stale.getByText("本次核对金额",{exact:true}).waitFor();
       const second=await stale.locator(".sourcing-node-history").innerText();
       expect.soft(second).toContain("本次核账明细");
       expect.soft(second).not.toContain("旧厂逐款核对明细");
       await checkLayout(stale,"current-receipt");
       const desktop=await goto(managerToken,1280);
       try{
         const rows=desktop.locator(".order-layout-line-items table:visible").first();
         await rows.waitFor();
         expect.soft(await rows.innerText()).toContain("本厂承接数量");
         for(const [style,ordered,assigned,total] of [["BK",40,30,"330.00"],["BL",60,40,"440.00"],["合计",100,70,"770.00"]] as const){
           const row=await rows.locator("tr").filter({hasText:style==="合计"?style:"TEST-"+style+"-"+stamp}).first().innerText();
           expect.soft(row).toContain(ordered+" 件");
           expect.soft(row).toContain(assigned+" 件");
           expect.soft(row).toContain(total);
         }
         expect(await desktop.getByRole("button",{name:"修改交期",exact:true}).count()).toBe(0);
         expect((await f.contracts.getCurrent(manager,id)).schedule?.canRequest).toBe(false);
         const summary=await desktop.locator(".sourcing-key-facts").first().innerText();
         expect(summary).toContain("本厂份额 IE 金额");
         expect(summary).toContain("850");
         await checkLayout(desktop,"allocated");
         await desktop.setViewportSize({width:390,height:844});
         const cards=desktop.locator(".order-layout-line-items .dx-facts-cards:visible").first();
         expect(await cards.innerText()).toContain("本厂承接数量");
         expect(await cards.innerText()).toContain("70 件");
         await checkLayout(desktop,"allocated-mobile");
         await writeFile(join(evidence,"10-A-preserved.json"),JSON.stringify({id,saved,oldUnchanged:true},null,2));
       }finally{await desktop.context().close();}
     }
   }catch(error){
     for(const page of [managerPage,stale])console.info("10-A visible", (await page.locator("body").innerText()).slice(-550));
     throw error;
   }finally{await stale.context().close();await managerPage.context().close();}
 },300000);
 it("uses the original versioned contract receipt from the signed merchandiser workbench and retries the same write",async()=>{
  const previous=process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT;
  process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT='2020-01-01T00:00:00Z';
  const merch=f.people.merchandiser!,manager=f.people['production-management']!,owner=f.people.owner!,style=`TEST-X6-${randomUUID()}`;
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  await context.addCookies([{name:'dx_rework_session',value:merchToken,url:base}]);
  try{
   const craft=(await f.access.ensureCrafts(manager,{craftNames:['TEST X6 industrial sewing']}))[0]!,prices=[{position:1,unitPrice:'5'}];
   const order=await approvalService.createCase(merch,{gender:'男装',styleName:'TEST X6 original contract',deliveryDate:'2026-12-20',
    estimatedCutPieceSendDate:'2026-11-10',daxingUnitPrice:'5',lineItems:[{styleNo:style,color:'黑',quantity:10}]},randomUUID());
   const id=order.value.sourcingCaseId;
   await approvalService.quoteIePrice(f.people.ie!,id,{linePrices:prices},randomUUID());
   await approvalService.recordManagementDecision(manager,id,{linePrices:prices,craftIds:[craft.craftId],supplierId:f.supplierId,cuttingProcess:'in_house'},randomUUID());
   await decideSeenSourcingOwner(approvalService,owner,id,{decision:'approved'},randomUUID());
   const path=`/api/sourcing/cases/${id}/contract-return`;
   const page=await context.newPage();page.setDefaultTimeout(12000);
   const state=await context.request.get(base+path);expect(state.status(),await state.text()).toBe(200);
   const before=await state.json();expect(before).toMatchObject({canUpload:true,currentContractReturned:false,currentContractDocumentId:expect.any(String)});
   const documentId=before.currentContractDocumentId;
   let transfers=0,failAt=0;
   await page.route(base+'/acceptance-files/upload',route=>++transfers===failAt?route.fulfill({status:503}):route.continue());
   const attempts:Array<{body:unknown;key:string|undefined}>=[];
   let readLost=false;
   await page.route('**'+path,async route=>{
    if(route.request().method()==='GET'&&readLost){readLost=false;return route.abort('failed');}
    if(route.request().method()!=='POST')return route.continue();
    attempts.push({body:route.request().postDataJSON(),key:route.request().headers()['idempotency-key']});
    if(attempts.length===2)return route.continue();
    const accepted=await route.fetch();expect(accepted.status(),await accepted.text()).toBe(200);
    readLost=attempts.length===1;
    await route.abort('failed');
   });
   const home=`${base}/ui/digital-production?workspace=merchandiser&kind=sourcing&search=${encodeURIComponent(style)}`;
   await page.goto(home);const list=page.getByRole('region',{name:'待我办理',exact:true});
   await list.getByRole('button',{name:'办理本单回签',exact:true}).click();
   const summary=page.getByRole('region',{name:'本单摘要',exact:true});
   await summary.getByText(/工厂 TEST anchor factory/).waitFor();
   const panel=page.getByRole('region',{name:'本单合同回传',exact:true});
   await panel.getByRole('link',{name:'下载本版合同',exact:true}).waitFor();
   expect(new URL(page.url()).searchParams.get('search')).toBe(style);
   const image=await sharp({create:{width:2,height:2,channels:3,background:'#164e63'}}).png().toBuffer();
   await panel.locator('input[type=file]').setInputFiles({name:'TEST original X6 signing.png',mimeType:'image/png',buffer:image});
   await panel.getByRole('alert').waitFor();
   expect(attempts,`transfers=${transfers}; ${await panel.getByRole('alert').innerText()}`).toHaveLength(1);
   await panel.getByRole('button',{name:'核对同一次回签',exact:true}).click();
   await panel.getByRole('status').filter({hasText:'本版回签已保存。'}).waitFor();
   expect(attempts).toHaveLength(2);expect(attempts[0]).toEqual(attempts[1]);expect(transfers).toBe(1);
   expect(attempts[0]?.body).toMatchObject({expectedContractDocumentId:documentId,attachmentIds:[expect.any(String)]});
   const stored=await (await context.request.get(base+path)).json();
   expect(stored).toMatchObject({currentContractDocumentId:documentId,currentContractReturned:true,uploadedFileCount:1,
    versions:[{revision:1,signedContractDocumentId:documentId,attachments:[{filename:'TEST original X6 signing.png'}]}]});
   await panel.getByRole('button',{name:'返回跟单列表',exact:true}).click();
   await list.getByText('没有符合条件的事项。',{exact:true}).waitFor();
   await expect.poll(()=>page.evaluate(()=>document.activeElement?.textContent)).toBe('待我办理');
   expect(new URL(page.url()).searchParams.get('search')).toBe(style);
   await page.goto(base+`/ui/sourcing/orders/${id}?section=contract-return`);
   await page.getByRole('link',{name:'查看 V1 回签合同',exact:true}).waitFor();
   expect((await (await context.request.get(base+path)).json()).contractReturnedAt).toBe(stored.contractReturnedAt);
   // An interrupted second transfer must not persist or resume the earlier file.
   const pick=page.locator('input[multiple][accept*=".jpg"][accept*=".pdf"]').first();
   const png={name:'TEST new image.png',mimeType:'image/png',buffer:image};
   const jpg={name:'TEST trailer.jpg',mimeType:'image/jpeg',buffer:appendKnownJpegTrailer(
     await sharp({create:{width:8,height:8,channels:3,background:'#c03070'}}).jpeg().toBuffer())};
   const batch=[png,jpg];
   failAt=3;
   await pick.setInputFiles(batch);
   await page.getByRole('alert').filter({hasText:/重新选择/}).waitFor();
   expect(await page.getByRole('button',{name:'重试上传',exact:true}).count()).toBe(0);
   expect(attempts).toHaveLength(2);
   expect((await (await context.request.get(base+path)).json()).uploadedFileCount).toBe(1);
   await page.getByRole('link',{name:'查看 V1 回签合同',exact:true}).waitFor();
   await pick.setInputFiles([...batch,png]);
   await page.getByRole('alert').filter({hasText:/最多保存 3 份/}).waitFor();
   expect(transfers).toBe(3);
   await pick.setInputFiles(batch);
   const last=page.getByRole('link',{name:'查看第 3 个文件',exact:true}).first();
   await last.waitFor();
   expect(transfers).toBe(5);
   expect(attempts).toHaveLength(3);
   const result=await (await context.request.get(base+path)).json();
   expect(result).toMatchObject({uploadedFileCount:3,canUpload:false,contractReturnedAt:stored.contractReturnedAt});
   expect(result.attachments[0].attachmentId).toBe(stored.attachments[0].attachmentId);
   expect(await page.getByRole('button',{name:'补传回签合同'}).count()).toBe(0);
   const bytes=await context.request.get(new URL((await last.getAttribute("href"))!,base).href);
   expect(bytes.status()).toBe(200);expect(await bytes.body()).toEqual(jpg.buffer);
   await writeFile(join(evidence,'jpg-receipt.json'),JSON.stringify({id,transfers,posts:attempts.length,stored:result.uploadedFileCount,
    digest:createHash('sha256').update(await bytes.body()).digest('hex'),verified:true}));
  }finally{await context.close();if(previous===undefined)delete process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT;else process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT=previous;}
 });
 it('10-E accepts the actual write receipt without granting signed file visibility',async()=>{
  const previous=process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT;
  process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT='2020-01-01T00:00:00Z';
  const merch=f.people.merchandiser!,manager=f.people['production-management']!,owner=f.people.owner!,style=`TEST-X6-WRITE-${randomUUID()}`;
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  await context.addCookies([{name:'dx_rework_session',value:merchToken,url:base}]);
  try{
   const craft=(await f.access.ensureCrafts(manager,{craftNames:['TEST X6 quota sewing']}))[0]!,prices=[{position:1,unitPrice:'5'}];
   const order=await approvalService.createCase(merch,{gender:'男装',styleName:'TEST X6 quota contract',deliveryDate:'2026-12-20',
    estimatedCutPieceSendDate:'2026-11-10',daxingUnitPrice:'5',lineItems:[{styleNo:style,color:'黑',quantity:10}]},randomUUID());
   const id=order.value.sourcingCaseId,path=`/api/sourcing/cases/${id}/contract-return`;
   await approvalService.quoteIePrice(f.people.ie!,id,{linePrices:prices},randomUUID());
   await approvalService.recordManagementDecision(manager,id,{linePrices:prices,craftIds:[craft.craftId],supplierId:f.supplierId,cuttingProcess:'in_house'},randomUUID());
   await decideSeenSourcingOwner(approvalService,owner,id,{decision:'approved'},randomUUID());
   receiptOnly=true;
   const before=await (await context.request.get(base+path)).json();
   expect(before).toMatchObject({canUpload:true,uploadedFileCount:0,currentContractDocumentId:expect.any(String)});

   const page=await context.newPage();page.setDefaultTimeout(12000);
   await page.goto(base+`/ui/sourcing/orders/${id}?section=contract-return`);
   const pick=page.locator('input[multiple][accept*=".jpg"][accept*=".pdf"]').first();
   const image=await sharp({create:{width:12,height:9,channels:3,background:'blue'}}).png().toBuffer();
   const waitPost=()=>page.waitForResponse(res=>res.url().endsWith(path)&&res.request().method()==="POST");
   const post=waitPost();
   await pick.setInputFiles({name:"TEST restricted.png",mimeType:"image/png",buffer:image});
   const response=await post;expect(response.status(),await response.text()).toBe(200);
   const written=await response.json();
   expect(written).toMatchObject({uploadedFileCount:1,canUpload:true,attachments:[],history:[]});
   await page.getByRole('button',{name:'补传回签合同',exact:true,disabled:false}).waitFor({timeout:6000});
   expect(await page.getByRole('button',{name:'重试保存',exact:true}).count()).toBe(0);
   const key=response.request().headers()['idempotency-key']!;
   expect(written.savedRequestId).toBe(key);
   const original={...response.request().postDataJSON(),key};
   expect(matchesContractReturnReceipt(written,original)).toBe(true);
   expect(matchesContractReturnReceipt(written,{...original,key:randomUUID()})).toBe(false);
   const replay=await context.request.post(base+path,{headers:{'idempotency-key':key},data:response.request().postDataJSON()});
   expect(replay.status()).toBe(200);
   expect(await replay.json()).toMatchObject({savedRequestId:key,uploadedFileCount:1,attachments:[],history:[]});
   const view=await (await context.request.get(base+path)).json();
   expect(view).toMatchObject({attachments:[],history:[]});
   expect(view).not.toHaveProperty('savedRequestId');
   expect((await f.db.query('SELECT count(*)::int AS n FROM sourcing_contract_return_submissions WHERE sourcing_case_id=$1',[id])).rows[0].n).toBe(1);
  }finally{
   receiptOnly=false;await context.close();
   if(previous===undefined)delete process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT;else process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT=previous;
  }
 },180000);

 it('releases a confirmed quota rejection in a stale signed contract tab and accepts a smaller replacement',async()=>{
  const previous=process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT;
  process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT='2020-01-01T00:00:00Z';
  const merch=f.people.merchandiser!,manager=f.people['production-management']!,owner=f.people.owner!,style=`TEST-X6-QUOTA-${randomUUID()}`;
  const context=await browser.newContext({viewport:{width:1165,height:747}});
  await context.addCookies([{name:'dx_rework_session',value:merchToken,url:base}]);
  try{
   const craft=(await f.access.ensureCrafts(manager,{craftNames:['TEST X6 quota sewing']}))[0]!,prices=[{position:1,unitPrice:'5'}];
   const order=await approvalService.createCase(merch,{gender:'男装',styleName:'TEST X6 quota contract',deliveryDate:'2026-12-20',
    estimatedCutPieceSendDate:'2026-11-10',daxingUnitPrice:'5',lineItems:[{styleNo:style,color:'黑',quantity:10}]},randomUUID());
   const id=order.value.sourcingCaseId,path=`/api/sourcing/cases/${id}/contract-return`;
   await approvalService.quoteIePrice(f.people.ie!,id,{linePrices:prices},randomUUID());
   await approvalService.recordManagementDecision(manager,id,{linePrices:prices,craftIds:[craft.craftId],supplierId:f.supplierId,cuttingProcess:'in_house'},randomUUID());
   await decideSeenSourcingOwner(approvalService,owner,id,{decision:'approved'},randomUUID());
   const before=await (await context.request.get(base+path)).json();
   expect(before).toMatchObject({canUpload:true,uploadedFileCount:0,currentContractDocumentId:expect.any(String)});
   const documentId=before.currentContractDocumentId;
   const openPanel=async()=>{
    const page=await context.newPage();page.setDefaultTimeout(15000);
    await page.goto(`${base}/ui/digital-production?workspace=merchandiser&kind=sourcing&search=${encodeURIComponent(style)}`);
    await page.getByRole('button',{name:'办理本单回签',exact:true}).click();
    const panel=page.getByRole('region',{name:'本单合同回传',exact:true});
    await panel.getByRole('button',{name:'上传本版回签',exact:true}).waitFor();
    return {page,panel};
   };
   const first=await openPanel(),second=await openPanel();
   // Each stale tab now transfers more than 10 MiB via the real multipart
   // handler before it can attempt the quota-checked contract write.
   const requests:Array<{path:string,status:number,at:string}>=[];
   context.on("response",r=>{
    const route=new URL(r.url()).pathname;
    if(r.request().method()==="POST" && (route===path||route==="/acceptance-files/upload"||route.startsWith("/api/tools/attachments/")))
      requests.push({path:route,status:r.status(),at:new Date().toISOString()});
   });
   const choose=async(tab:typeof first,name:string,buffer:Buffer)=>{
    try{
     const [response]=await Promise.all([
      tab.page.waitForResponse(reply=>reply.request().method()==='POST'&&new URL(reply.url()).pathname===path,{timeout:60000}),
      tab.panel.locator('input[type=file]').setInputFiles({name,mimeType:'image/png',buffer},{timeout:60000}),
     ]);
     return response;
    }finally{
     await writeFile(join(evidence,'02-quota.json'),JSON.stringify({id,requests}));
    }
   };
   const large=await sharp({create:{width:2048,height:2048,channels:3,background:'#165f79'}}).png({compressionLevel:0}).toBuffer();
   const another=await sharp({create:{width:2048,height:2048,channels:3,background:'#8b4211'}}).png({compressionLevel:0}).toBuffer();
   expect(large.length).toBeGreaterThan(10*1024*1024);expect(another.length).toBeGreaterThan(10*1024*1024);
   expect(Math.max(large.length,another.length)).toBeLessThan(20*1024*1024);
   const firstSaved=await choose(first,'TEST first signed copy.png',large);expect(firstSaved.status(),await firstSaved.text()).toBe(200);
   const original=await firstSaved.json();
   const denied=await choose(second,'TEST stale oversized copy.png',another);
   expect(denied.status(),await denied.text()).toBe(400);
   expect(await denied.json()).toMatchObject({error:{code:'VALIDATION_ERROR',message:expect.stringContaining('20 MB')}});
   await second.panel.getByRole('alert').filter({hasText:'20 MB'}).waitFor();
   expect(await second.panel.getByRole('button',{name:'核对同一次回签',exact:true}).count()).toBe(0);
   expect(await second.panel.getByRole('button',{name:'返回跟单列表',exact:true}).isEnabled()).toBe(true);
   await second.panel.getByRole('button',{name:'补传本版回签',exact:true}).waitFor();
   const replacement=await sharp({create:{width:2,height:2,channels:3,background:'#337044'}}).png().toBuffer();
   const saved=await choose(second,'TEST smaller corrected copy.png',replacement);expect(saved.status(),await saved.text()).toBe(200);
   await second.panel.getByRole('status').filter({hasText:'本版回签已保存。'}).waitFor();
   const latest=await (await context.request.get(base+path)).json();
   expect(latest).toMatchObject({currentContractDocumentId:documentId,uploadedFileCount:2,contractReturnedAt:original.contractReturnedAt});
   const filenames=latest.versions.flatMap((version:{signedContractDocumentId:string;attachments:{filename:string}[]})=>
    version.signedContractDocumentId===documentId?version.attachments.map(file=>file.filename):[]);
   expect(filenames.sort()).toEqual(['TEST first signed copy.png','TEST smaller corrected copy.png']);
   expect(denied.request().headers()['idempotency-key']).not.toBe(saved.request().headers()['idempotency-key']);
  }finally{await context.close();if(previous===undefined)delete process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT;else process.env.CONTRACT_RETURN_MONITOR_ENABLED_AT=previous;}
 },240000);
 it("shows authorized sourcing facts while records are pending or failed, then recovers without writes",async()=>{
  const context=await browser.newContext({viewport:{width:1165,height:1003}});
  await context.addCookies([{name:"dx_rework_session",value:token,url:base}]);
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  const casePath="/api/sourcing/cases/"+ids[1];
  const reads:string[]=[],writes:string[]=[];
  page.on("request",request=>{
   const path=new URL(request.url()).pathname;
   if(path!==casePath&&!path.startsWith(casePath+"/"))return;
   if(request.method()==="GET")reads.push(path.slice(casePath.length));else writes.push(request.method());
  });
  let release!:()=>void;
  const delay=new Promise<void>(done=>{release=done;});
  await page.route("**"+casePath+"/detail-sections*",async route=>{
   await delay;
   await route.fulfill({status:503,contentType:"application/json",
    body:JSON.stringify({error:{message:"TEST 附属记录暂不可用"}})});
  });
  try{
   await page.goto(base+"/ui/sourcing/orders/"+ids[1]);
   const facts=page.getByLabel("外发定价选厂订单核心信息");
   await facts.waitFor();
   expect(await facts.textContent()).toContain("10 件");
   expect(await facts.textContent()).toContain("2026-12-20");
   expect(await page.getByRole("link",{name:"返回订单列表",exact:true}).isVisible()).toBe(true);
   expect(await page.getByRole("button",{name:"提交 IE 逐款价格",exact:true}).count()).toBe(0);
   release();
   await page.getByRole("alert").filter({hasText:"TEST 附属记录暂不可用"}).waitFor();
   expect(await facts.isVisible()).toBe(true);
   expect(await page.getByRole("button",{name:"提交 IE 逐款价格",exact:true}).count()).toBe(0);
   await page.getByRole("button",{name:"重新读取图片、时间线和转厂记录",exact:true}).click();
   await page.locator("fieldset.sourcing-submission-fields:enabled").waitFor();
   expect(await facts.isVisible()).toBe(true);
   expect(reads.filter(path=>path==="")).toHaveLength(3);
   for(const endpoint of ["/contract","/dispatch","/contract-return"]){
    expect(reads.filter(path=>path===endpoint)).toHaveLength(2);
   }
   for(const endpoint of ["/detail-sections","/attachments","/timeline","/factory-changes/current"]){
    expect(reads.filter(path=>path===endpoint)).toHaveLength(1);
   }
   expect(writes).toEqual([]);
  }finally{release();await context.close();}
 });
 it("shows only the current order photo before dispatch finishes and keeps actions unavailable",async()=>{
  const context=await browser.newContext({viewport:{width:1165,height:1003}});
  await context.addCookies([{name:"dx_rework_session",value:token,url:base}]);
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  const casePath="/api/sourcing/cases/"+ids[1];
  const otherCase=ids[2]!;
  const photos=await f.db.query<{attachment_id:string;entity_id:string}>(
   "SELECT attachment_id,entity_id FROM attachments WHERE entity_type='sourcing_case' AND entity_id=ANY($1::text[])",
   [[ids[1],otherCase]],
  );
  const currentPhoto=photos.rows.find(row=>row.entity_id===ids[1])!;
  const otherPhoto=photos.rows.find(row=>row.entity_id===otherCase)!;
  expect(currentPhoto.attachment_id).not.toBe(otherPhoto.attachment_id);
  let release!:()=>void;
  const delayed=new Promise<void>(done=>{release=done;});
  const writes:string[]=[];
  page.on("request",request=>{
   if(new URL(request.url()).pathname.startsWith(casePath)&&request.method()!=="GET")writes.push(request.method());
  });
  await page.route("**"+casePath+"/dispatch",async route=>{await delayed;await route.continue();});
  try{
   await page.goto(base+"/ui/sourcing/orders/"+ids[1]);
   const gallery=page.getByLabel("订单图片",{exact:true});
   await gallery.waitFor();
   const image=gallery.getByRole("img");
   expect(await image.getAttribute("src")).toContain(currentPhoto.attachment_id);
   expect(await image.getAttribute("src")).not.toContain(otherPhoto.attachment_id);
   await expect.poll(()=>image.evaluate(element=>(element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
   await gallery.getByRole("button",{name:/放大查看/}).click();
   const dialog=page.getByRole("dialog").filter({has:page.getByRole("link",{name:"下载原图",exact:true})});
   await dialog.waitFor();
   expect(await dialog.getByRole("img").getAttribute("src")).toContain(currentPhoto.attachment_id);
   expect(await page.locator("fieldset.sourcing-submission-fields:enabled").count()).toBe(0);
   release();
   await page.locator("fieldset.sourcing-submission-fields:enabled").waitFor();
   expect(writes).toEqual([]);
  }finally{release();await context.close();}
 });
 it("preserves manual prices on the natural current to history to current path with no writable history forms",async()=>{
  const {context,page}=await open(0,1440);try{
   const input=page.locator('[aria-label="供应链总监逐款价格"] input').first();await input.focus();await input.fill("");expect(await input.inputValue()).toBe("");const timeOrigin=await page.evaluate(()=>performance.timeOrigin);await page.getByLabel("选厂/调价说明",{exact:false}).fill("TEST保留人工意见");
   await page.locator("a.sourcing-workflow-step").filter({hasText:"跟单创建订单"}).click();await page.locator(".sourcing-node-history").waitFor();
   expect(await page.locator(".sourcing-node-history input:not([readonly]),.sourcing-node-history form,.sourcing-node-history input[type=file]").count()).toBe(0);
   await page.getByRole("link",{name:"返回当前节点",exact:true}).click();await page.locator('[aria-label="供应链总监逐款价格"] input').first().waitFor();await page.locator("fieldset.sourcing-submission-fields:enabled").waitFor();
   expect(await page.evaluate(()=>performance.timeOrigin)).toBe(timeOrigin);expect(await page.getByLabel("选厂/调价说明",{exact:false}).inputValue()).toBe("TEST保留人工意见");expect(await input.inputValue()).toBe("");
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);await page.screenshot({path:join(evidence,"native-current-history-current-1440.png"),fullPage:true});
  }finally{await context.close();}
 });
 it("recovers a genuinely committed quote after a controlled lost receipt using the original body and idempotency key",async()=>{
  const {context,page}=await open(1);try{
   const posts:{body:string|null;key:string|null}[]=[];
   await page.route("**/api/sourcing/cases/"+ids[1]+"/ie-quotes",async route=>{
    posts.push({body:route.request().postData(),key:route.request().headers()["idempotency-key"]??null});const response=await route.fetch();
    if(posts.length===1){expect(response.status()).toBe(201);await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{code:"TEST_RECEIPT_LOST",message:"TEST提交后回执丢失"}})});}else await route.fulfill({response});
   });
   await page.locator('[aria-label="IE逐款价格"] input').first().fill("5");await page.getByRole("button",{name:"提交 IE 逐款价格",exact:true}).click();await dismiss(page);
   expect(await page.getByRole("button",{name:"核对上次提交结果",exact:true}).count()).toBe(1);
   await page.getByRole("link",{name:"返回订单列表",exact:true}).click();await page.getByRole("dialog",{name:"提交结果待确认"}).waitFor();await dismiss(page);expect(page.url()).toContain(ids[1]);
   await page.getByRole("button",{name:"核对上次提交结果",exact:true}).click();await page.getByRole("dialog",{name:"提交成功"}).waitFor();await dismiss(page);
   expect(posts).toHaveLength(2);expect(posts[1]).toEqual(posts[0]);expect((await f.db.query("SELECT count(*)::int n FROM sourcing_ie_quotes WHERE sourcing_case_id=$1",[ids[1]])).rows[0].n).toBe(1);
   await page.screenshot({path:join(evidence,"native-original-request-recovered-1165.png"),fullPage:true});
  }finally{await context.close();}
 });
 it("opens the authorized original outside processing quote in the IE center and returns to the same search after saving",async()=>{
  const style="TEST-IE-CENTER-"+randomUUID();
  const merch=f.people.merchandiser!;
  const {value:record}=await f.sourcing.createCase(merch,{gender:"男装",styleName:"TEST核价中心",deliveryDate:"2026-12-20",
    estimatedCutPieceSendDate:"2026-11-10",daxingUnitPrice:"5",attachmentIds:[await f.image(merch)],
    lineItems:[{styleNo:style,color:"黑",quantity:10}]},randomUUID());
  const context=await browser.newContext({viewport:{width:1165,height:1003}});
  try{
   await context.addCookies([{name:"dx_rework_session",value:ieToken,url:base}]);
   const page=await context.newPage();page.setDefaultTimeout(12000);
   await page.goto(base+"/ui/sourcing/pending");
   // Wait for the authenticated order page before expanding the sidebar. The
   // initial navigation shell is replaced when the signed route finishes loading.
   await page.locator('.sourcing-search').getByLabel('关键词搜索',{exact:true}).waitFor();
   const desktop=page.getByLabel('桌面端主导航',{exact:true});
   const group=desktop.locator('details').filter({has:page.getByText('产品开发打板',{exact:true})});
   if(await group.getAttribute('open')===null)await group.locator('summary').click();
   const center=group.locator('a[href="/ui/ie-processing?directory=unified"]').filter({hasText:"IE 报价与核价中心"});
   await center.click();
   await page.waitForURL(url=>url.pathname.endsWith('/ui/ie-processing')&&url.searchParams.get('directory')==='unified');
   await page.getByRole('region',{name:'IE 报价与核价目录',exact:true}).waitFor();
   // The sidebar now opens the unified directory, while the former sourcing
   // tab remains an independently supported legacy bookmark.
   await page.goto(base+'/ui/ie-processing?channel=sourcing&search=&page=1');
   await page.getByRole("textbox",{name:"搜索外发款号或单号",exact:true}).fill(style);
   await page.getByRole("button",{name:"搜索",exact:true}).click();
   await page.getByRole("link",{name:record.erpOrderNo,exact:true}).click();
   expect(new URL(page.url()).searchParams.get("caseId")).toBe(record.sourcingCaseId);
   const editor=page.locator('[aria-label="IE逐款价格"] input').first();
   await editor.fill("6.25");
   const submit=page.waitForResponse(response=>response.url().endsWith(`/sourcing/cases/${record.sourcingCaseId}/ie-quotes`)
     &&response.request().method()==="POST");
   await page.getByRole("button",{name:"提交 IE 逐款价格",exact:true}).click();
   expect((await submit).status()).toBe(201);
   await dismiss(page);
   const stored=await f.db.query("SELECT count(*)::int AS total FROM sourcing_ie_quotes WHERE sourcing_case_id=$1 AND quoted_by=$2",
    [record.sourcingCaseId,f.people.ie!.actorId]);
   expect(stored.rows[0].total).toBe(1);
   await page.getByRole("link",{name:"返回 IE 报价与核价中心",exact:true}).click();
   expect(new URL(page.url()).searchParams.get("search")).toBe(style);
   await page.getByText("暂无该条件下待核价的外发单。",{exact:true}).waitFor();
   await expect.poll(()=>page.getByRole("textbox",{name:"搜索外发款号或单号",exact:true})
    .evaluate(node=>node===document.activeElement)).toBe(true);
   const historyResponse=page.waitForResponse(response=>{
    const url=new URL(response.url());
    return url.pathname.endsWith('/sourcing/cases')&&url.searchParams.get('stage')==='ie_history';
   });
   await page.getByRole('combobox',{name:'外发核价范围'}).click();
   await page.getByRole('option',{name:'已办理记录',exact:true}).click();
   const listed=await historyResponse;
   expect(listed.status()).toBe(200);
   expect(await listed.json()).toMatchObject({totalCount:1,items:[{sourcingCaseId:record.sourcingCaseId,
    status:'pending_management_decision',ieQuote:{quotedBy:f.people.ie!.actorId}}]});
   await page.getByRole('link',{name:record.erpOrderNo,exact:true}).click();
   await page.getByRole('group',{name:'款式明细横向滚动'}).waitFor();
   expect(await page.getByRole('group',{name:'款式明细横向滚动'}).innerText()).toContain('6.25');
   expect(await page.getByRole('button',{name:'提交 IE 逐款价格',exact:true}).count()).toBe(0);
   await page.getByRole('link',{name:'返回 IE 报价与核价中心',exact:true}).click();
   await expect.poll(()=>page.getByRole('link',{name:record.erpOrderNo,exact:true}).evaluate(node=>node===document.activeElement)).toBe(true);
   expect(new URL(page.url()).searchParams.get('view')).toBe('history');
  }finally{await context.close();}
 });
 it("reaches the exact original rework queue row as the signed IE and returns to the same filtered queue",async()=>{
  await f.reworkReady(1,async id=>{
   const row=(await f.db.query("SELECT rework_no FROM rework_orders WHERE rework_order_id=$1",[id])).rows[0];
   expect(row.rework_no).toBeTruthy();
   const context=await browser.newContext({viewport:{width:1165,height:1003}});
   try{
    await context.addCookies([{name:"dx_rework_session",value:ieToken,url:base}]);
    const page=await context.newPage();page.setDefaultTimeout(12000);
    await page.goto(base+"/ui/ie-processing");
    await page.getByRole("link",{name:"返工核价与复核",exact:true}).click();
    await page.getByRole("textbox",{name:"搜索款号或原业务单号",exact:true}).fill(row.rework_no);
    await page.getByRole("button",{name:"搜索",exact:true}).click();
    const original=page.getByRole("link",{name:row.rework_no,exact:true});
    const [response]=await Promise.all([
     page.waitForResponse(value=>value.request().method()==="GET"&&new URL(value.url()).pathname.endsWith(`/rework-orders/${id}/process-configuration`)),
     original.click(),
    ]);
    const detail=new URL(page.url());
    expect(detail.pathname).toBe("/ui/process-configuration");
    expect(detail.searchParams.get("rework")).toBe(id);
    expect(response.status()).toBe(200);
    await page.setViewportSize({width:390,height:844});
    expect(await page.locator(".mobile-primary-navigation").count()).toBe(0);
    await page.getByRole("link",{name:"返回 IE 报价与核价中心",exact:true}).click();
    await original.waitFor();
    await expect.poll(()=>original.evaluate(node=>node===document.activeElement)).toBe(true);
    expect(new URL(page.url()).searchParams.get("search")).toBe(row.rework_no);
    expect(new URL(page.url()).searchParams.get("queue")).toBe("pending_ie_review");
    detail.searchParams.delete("ieReturn");
    const originalRead=page.waitForResponse(value=>value.request().method()==="GET"
      &&new URL(value.url()).pathname.endsWith(`/rework-orders/${id}/process-configuration`));
    await page.goto(detail.href);
    expect((await originalRead).status()).toBe(200);
    expect(await page.getByRole("link",{name:"返回 IE 报价与核价中心",exact:true}).count()).toBe(0);
    expect(await page.locator(".mobile-primary-navigation").count()).toBe(0);
   }finally{await context.close();}
  });
 });
 it("does not carry a price proposal to another order along the original list and detail navigation",async()=>{
  const {context,page}=await open(2);try{
   await page.locator('[aria-label="IE逐款价格"] input').first().fill("7.25");await page.getByRole("link",{name:"返回订单列表",exact:true}).click();
   const dialog=page.getByRole("dialog");await dialog.waitFor();await dialog.getByRole("button",{name:"取消",exact:true}).click();expect(page.url()).toContain(ids[2]);
   await page.getByRole("link",{name:"返回订单列表",exact:true}).click();await dialog.getByRole("button",{name:"确认",exact:true}).click();
   await page.locator(`a[href*="/ui/sourcing/orders/${ids[0]}"]`).first().click();await page.locator('[aria-label="供应链总监逐款价格"] input').first().waitFor();await page.locator("fieldset.sourcing-submission-fields:enabled").waitFor();
   expect(await page.locator('[aria-label="供应链总监逐款价格"] input').first().inputValue()).toBe("5");expect((await page.request.get(base+"/api/auth/me")).status()).toBe(200);
  }finally{await context.close();}
 });
 it("recovers the native return modal internally after a committed response is lost, with exactly one transition",async()=>{
  const {context,page}=await open(0);try{
   const posts:{body:string|null;key:string|null}[]=[];
   await page.route("**/api/sourcing/cases/"+ids[0]+"/return-to-merchandiser",async route=>{
    posts.push({body:route.request().postData(),key:route.request().headers()["idempotency-key"]??null});const response=await route.fetch();
    if(posts.length===1){expect(response.status()).toBe(200);await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{code:"TEST_RETURN_RECEIPT_LOST",message:"TEST退回回执丢失"}})});}else await route.fulfill({response});
   });
   await page.getByRole("button",{name:"退回跟单修改",exact:true}).click();const modal=page.getByRole("dialog",{name:"退回跟单修改",exact:true});
   await modal.getByLabel("退回原因 *",{exact:true}).fill("TEST原退回请求");await modal.getByRole("button",{name:"确认退回",exact:true}).click();await dismiss(page);
   const recovery=modal.getByRole("button",{name:"核对上次提交结果",exact:true});await recovery.waitFor();expect(await recovery.isEnabled()).toBe(true);expect(await modal.locator("textarea").isDisabled()).toBe(true);
   await page.screenshot({path:join(evidence,"native-return-modal-recovery-1165.png"),fullPage:true});await recovery.click();await modal.waitFor({state:"hidden"});await page.getByText("退回原因：TEST原退回请求",{exact:false}).waitFor();
   expect(posts).toHaveLength(2);expect(posts[1]).toEqual(posts[0]);expect((await f.db.query("SELECT count(*)::int n FROM sourcing_case_transitions WHERE sourcing_case_id=$1 AND business_action='returned_to_merchandiser'",[ids[0]])).rows[0].n).toBe(1);
  }finally{await context.close();}
 });
 it("recovers the native budget-correction modal internally with the same request and one stored correction",async()=>{
  const {context,page}=await open(2);try{
   const posts:{body:string|null;key:string|null}[]=[];
   await page.route("**/api/sourcing/cases/"+ids[2]+"/budget-price-corrections",async route=>{
    posts.push({body:route.request().postData(),key:route.request().headers()["idempotency-key"]??null});const response=await route.fetch();
    if(posts.length===1){expect(response.status()).toBe(200);await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{code:"TEST_BUDGET_RECEIPT_LOST",message:"TEST预算更正回执丢失"}})});}else await route.fulfill({response});
   });
   await page.getByText("查看订单款式、交期与预算",{exact:true}).click();await page.getByRole("button",{name:"更正",exact:true}).click();const modal=page.getByRole("dialog",{name:"更正预算价",exact:true});
   await modal.getByLabel("新预算价",{exact:true}).fill("10.8");await modal.getByLabel("更正原因",{exact:true}).fill("TEST原预算更正请求");await modal.getByRole("button",{name:"确认更正",exact:true}).click();await dismiss(page);
   const recovery=modal.getByRole("button",{name:"核对上次提交结果",exact:true});await recovery.waitFor();expect(await recovery.isEnabled()).toBe(true);expect(await modal.getByLabel("新预算价",{exact:true}).isDisabled()).toBe(true);
   await page.screenshot({path:join(evidence,"native-budget-modal-recovery-1165.png"),fullPage:true});await recovery.click();await modal.waitFor({state:"hidden"});
   expect(posts).toHaveLength(2);expect(posts[1]).toEqual(posts[0]);expect((await f.db.query("SELECT count(*)::int n FROM sourcing_budget_price_corrections WHERE sourcing_case_id=$1",[ids[2]])).rows[0].n).toBe(1);
   expect((await f.db.query("SELECT new_unit_price::text price FROM sourcing_budget_price_corrections WHERE sourcing_case_id=$1",[ids[2]])).rows[0].price).toBe("10.8000");
  }finally{await context.close();}
 });

 it("freezes the actual pending owner view and restores the exact committed approval before recovering a failed read",async()=>{
  const merch=f.people.merchandiser!,manager=f.people["production-management"]!,owner=f.people.owner!,prices=[{position:1,unitPrice:"5"}];
  const craft=(await f.access.ensureCrafts(manager,{craftNames:["TEST车缝"]}))[0]!;
  const pending=async()=>{
   const created=await approvalService.createCase(merch,{gender:"男装",styleName:"TEST同版老板审批",deliveryDate:"2026-12-20",
    estimatedCutPieceSendDate:"2026-11-10",daxingUnitPrice:"5",attachmentIds:[await f.image(merch)],
    lineItems:[{styleNo:"TEST-SEEN-OWNER-"+randomUUID(),color:"黑",quantity:10}]},randomUUID());
   const id=created.value.sourcingCaseId;
   await approvalService.quoteIePrice(f.people.ie!,id,{linePrices:prices},randomUUID());
   await approvalService.recordManagementDecision(manager,id,{linePrices:prices,craftIds:[craft.craftId],supplierId:f.supplierId,cuttingProcess:"in_house"},randomUUID());
   return id;
  };
  const context=await browser.newContext({viewport:{width:1165,height:1003}});
  await context.addCookies([{name:"dx_rework_session",value:ownerToken,url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const approve=page.getByRole("button",{name:"批准方案",exact:true});
  const waitApproval=async(id:string)=>{
   await page.goto(base+"/ui/sourcing/orders/"+id+"?node=owner");
   await expect.poll(()=>approve.isEnabled()).toBe(true);
  };
  try{
   const id=await pending();
   const openCaseFrom=async(path:string)=>{
    await page.goto(base+path);
    await page.locator(`a[href*="/ui/sourcing/orders/${id}"]`).first().click();
    await page.waitForURL(url=>url.pathname===`/ui/sourcing/orders/${id}`);
    await expect.poll(()=>approve.isEnabled()).toBe(true);
   };
   await openCaseFrom("/ui/sourcing/pending");
   await openCaseFrom("/ui/my-tasks?module=sourcing");
   await waitApproval(id);
   const budget=page.locator(".sourcing-budget-price-value").first();
   expect(Number((await budget.textContent())?.replace(/[^\d.]/g,""))).toBe(5);
   const returnButton=page.getByRole("button",{name:"退回跟单修改",exact:true});
   await returnButton.click();
   const reason="TEST 保留这条人工意见";
   const dialog=page.getByRole("dialog",{name:"退回跟单修改",exact:true});
   await dialog.getByRole("textbox").fill(reason);
   await f.sourcing.correctBudgetPrice({...f.root,authorizationCapability:"sourcing:inquiry:create"},id,{daxingUnitPrice:"6",reason:"TEST 合法更正"},randomUUID());
   const stale=page.waitForResponse(response=>response.request().method()==="POST"&&new URL(response.url()).pathname===`/api/sourcing/cases/${id}/return-to-merchandiser`);
   await dialog.getByRole("button",{name:"确认退回",exact:true}).click();
   expect((await stale).status()).toBe(409);
   await page.getByText("审批内容已更新，请刷新后重新核对",{exact:true}).waitFor();
   expect(await approve.isDisabled()).toBe(true);
   expect((await f.sourcing.getCase({...owner,authorizationCapability:"sourcing:view"},id)).status).toBe("pending_owner_approval");
   await page.getByRole("button",{name:"重新读取订单",exact:true}).click();
   await expect.poll(()=>approve.isEnabled()).toBe(true);
   expect(Number((await budget.textContent())?.replace(/[^\d.]/g,""))).toBe(6);
   await returnButton.click();
   expect(await dialog.getByRole("textbox").inputValue()).toBe(reason);
   await dialog.getByRole("button",{name:"取消",exact:true}).click();

   const next=await pending();
   const posts:{body:string|null;key:string|null;status:number;replayed:string|undefined}[]=[];
   let failRead=false;
   await page.route(url=>url.pathname===`/api/sourcing/cases/${next}/detail-sections`&&url.searchParams.get("ownerReview")==="1",async route=>{
    if(!failRead)return route.continue();
    failRead=false;
    await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{code:"TEST_READ_FAILED",message:"TEST 提交成功后读取暂不可用"}})});
   });
   await page.route("**/api/sourcing/cases/"+next+"/owner-decisions",async route=>{
    const response=await route.fetch();
    posts.push({body:route.request().postData(),key:route.request().headers()["idempotency-key"]??null,status:response.status(),replayed:response.headers()["idempotency-replayed"]});
    if(posts.length===1){
     return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{code:"TEST_RECEIPT_LOST",message:"TEST 原批准已提交但回执丢失"}})});
    }
    failRead=true;
    return route.fulfill({response});
   });
   await waitApproval(next);
   await approve.click();await dismiss(page);
   expect(await approve.isDisabled()).toBe(true);
   const pendingReadFailure=page.waitForResponse(response=>new URL(response.url()).pathname===`/api/sourcing/cases/${next}/detail-sections`&&response.status()===503);
   await page.getByRole("button",{name:"核对上次提交结果",exact:true}).click();
   expect((await pendingReadFailure).status()).toBe(503);
   const confirmedReadWarning=page.getByText("已提交成功，刷新失败，请重新读取",{exact:true});
   await confirmedReadWarning.waitFor();
   const successfulRead=page.waitForResponse(response=>new URL(response.url()).pathname===`/api/sourcing/cases/${next}/detail-sections`&&response.status()===200);
   await page.getByRole("button",{name:"重新读取订单",exact:true}).click();
   await successfulRead;
   await confirmedReadWarning.waitFor({state:"hidden"});
   expect(posts).toHaveLength(2);
   expect(posts[0]).toMatchObject({status:201});
   expect(posts[1]).toMatchObject({body:posts[0]!.body,key:posts[0]!.key,status:201,replayed:"true"});
   expect(JSON.parse(posts[0]!.body!)).toMatchObject({decision:"approved",expectedApprovalBasis:expect.stringMatching(/^[a-f0-9]{64}$/)});
   expect((await f.db.query("SELECT decision FROM sourcing_owner_decisions WHERE sourcing_case_id=$1",[next])).rows).toEqual([{decision:"approved"}]);
   expect(await page.getByRole("button",{name:"核对上次提交结果",exact:true}).count()).toBe(0);
  }finally{await context.close();}
 });
});
