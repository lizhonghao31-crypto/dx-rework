import * as businessTime from '../../apps/api/src/acceptance-clock/business-time.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';
import {CreateSupplierSchema} from '@dx-rework/contracts';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';
import {registerProductionClosureRoutes} from "../../apps/api/src/sourcing/production-closure-routes.js";
import {GarmentQualityService,garmentQuality} from "../../apps/api/src/production-platform/garment-quality.js";
import {ReworkInitiationService} from "../../apps/api/src/rework/service.js";
import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {createHash,randomUUID} from "node:crypto";
import sharp from 'sharp';
import {createServer,type Server} from "node:http";
import {mkdtemp,mkdir,readFile,rm,writeFile} from "node:fs/promises";
import {join,resolve,extname} from "node:path";
import {tmpdir} from "node:os";
import {build} from "vite";
import type {Browser,chromium as Chromium} from "playwright-core";
import {loadConfig} from "@dx-rework/config";
import {buildApp} from "../../apps/api/src/app.js";
import {AuthService} from "../../apps/api/src/auth/service.js";
import {PostgresAuthStore} from "../../apps/api/src/auth/postgres-store.js";
import {AcceptanceDingTalkProvider,mintAcceptanceLoginCode} from "../../apps/api/src/auth/acceptance-provider.js";
import {RootAuthority} from "../../apps/api/src/access/root-authority.js";
import {ReceivingService} from "../../apps/api/src/receiving/receiving-service.js";
import {ProductionClosureService} from '../../apps/api/src/sourcing/production-closure-service.js';
import {ProductionReportingService} from '../../apps/api/src/sourcing/production-reporting-service.js';
import {FactoryFlowService} from '../../apps/api/src/production-platform/factory-flow-service.js';
import {ExportJobService} from '../../apps/api/src/tools/exports.js';
import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import {businessAnchorFixture} from "../helpers/business-anchor-fixture.js";
import {testExecutionConfig} from "../../scripts/test-execution-config.mjs";
vi.setConfig({testTimeout:testExecutionConfig.correctnessTimeoutMs,hookTimeout:testExecutionConfig.correctnessTimeoutMs});
const url=process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL??process.env.TEST_DATABASE_URL;
(url?describe.sequential:describe.skip)("architecture F4 receiving through production App and native signed TEST identity",()=>{
 let f:Awaited<ReturnType<typeof businessAnchorFixture>>,app:ReturnType<typeof buildApp>,browser:Browser,server:Server,output:string,base:string;
 let loginTail:()=>Promise<void>;
 const ids:string[]=[],tokens=new Map<string,string>(),evidence=join(process.env.M01_SETTINGS_NATIVE_EVIDENCE??tmpdir(),"receiving-board");
 const open=async(index:number,role="root",width=1165)=>{
  const context=await browser.newContext({viewport:{width,height:1003}});await context.addCookies([{name:"dx_rework_session",value:tokens.get(role)!,url:base}]);
  const page=await context.newPage();page.setDefaultTimeout(12000);await page.goto(base+"/ui/orders?receivingBatchId="+ids[index]+"&returnTo=/ui/receiving");await page.locator(".order-board-row").waitFor();return {context,page};
 };
 beforeAll(async()=>{
  f=await businessAnchorFixture(url!);const secret="TEST architecture receiving native browser ".repeat(3),root=new RootAuthority(f.db,"anchor-test","uat-root");
  const auth=new AuthService(new AcceptanceDingTalkProvider(f.db,"anchor-test",secret),new PostgresAuthStore(f.db,"anchor-test","uat-root"),"anchor-test",3600000,secret);
  const config=loadConfig({NODE_ENV:"test",DATABASE_URL:url!,DINGTALK_CORP_ID:"anchor-test",DINGTALK_H5_APP_KEY:"TEST",DINGTALK_H5_APP_SECRET:secret,DINGTALK_WEB_CLIENT_ID:"TEST",DINGTALK_WEB_CLIENT_SECRET:secret,DINGTALK_QR_REDIRECT_URI:"https://architecture.invalid/auth/qr/callback",APP_BASE_PATH:"/",SESSION_SECRET:secret});
  const authenticate:typeof auth.authenticate=(token,context)=>auth.authenticate(token,context);
  // Native command creates isolated historical style-only receipts; this TEST
  // service option does not change runtime production configuration or routes.
  const receiving=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db),{allowLegacyStyleInput:true});
  app=buildApp({config,auth,checkDatabase:async()=>undefined,getAppliedSchemaHistory:async()=>null,access:{authenticate,root,service:f.access},receiving:{authenticate,root,service:receiving},rework:{authenticate,root,service:new ReworkInitiationService(f.db,"anchor-test")},
   tools:{authenticate,isRootUser:id=>root.isRootUser(id),attachments:f.attachments,exports:new ExportJobService(f.db),canDownloadBoundAttachment:(actor,binding)=>receiving.canDownloadBoundAttachment(actor,binding)}});
  registerProductionClosureRoutes(app,{authenticate,root,service:new ProductionClosureService(f.db,root)});await app.ready();
  for(const role of ["root","warehouse","tail-supervisor","merchandiser"])tokens.set(role,(await auth.loginMobile(mintAcceptanceLoginCode(role,secret))).token);
  loginTail=async()=>{ tokens.set("tail-supervisor",(await auth.loginMobile(mintAcceptanceLoginCode("tail-supervisor",secret))).token); };
  const warehouse={...f.people.warehouse!,authorizationCapability:"receiving:create",authorizationCapabilities:["receiving:create"]};
  for(let index=0;index<4;index++){
   const receipt=await receiving.create(warehouse,{styleNo:"TEST-ARCH-F4-"+index+"-"+randomUUID(),documentQuantity:10,actualQuantity:9,attachmentIds:[await f.image(warehouse)]},randomUUID());ids.push(receipt.value.receivingBatchId);
  }
  output=await mkdtemp(join(tmpdir(),"dx-receiving-board-native-"));const previous=process.env.NODE_ENV;
  try{process.env.NODE_ENV="production";await build({root:resolve("apps/web"),configFile:resolve("apps/web/vite.config.ts"),mode:"production",base:"/",build:{outDir:output,emptyOutDir:true}});}finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
  const html=await readFile(join(output,"index.html"));
  server=createServer(async(request,response)=>{try{
   const path=request.url??"/";
   if(path.startsWith("/api/")){
    const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));const payload=Buffer.concat(chunks),headers={...request.headers,host:"architecture.invalid",origin:"https://architecture.invalid"};delete headers["content-length"];
    const reply=await app.inject({method:request.method as "GET"|"POST"|"PATCH"|"DELETE",url:path.slice(4),headers,...(payload.length?{payload}:{})});response.writeHead(reply.statusCode,reply.headers);response.end(reply.rawPayload);return;
   }
   if(path.startsWith("/assets/")){const asset=new URL(path,"http://TEST.invalid").pathname;if(!/^\/assets\/[A-Za-z0-9_.-]+$/.test(asset)){response.writeHead(400);response.end();return;}response.writeHead(200,{"content-type":extname(asset)===".css"?"text/css":"text/javascript"});response.end(await readFile(join(output,asset.slice(1))));return;}
   response.writeHead(200,{"content-type":"text/html;charset=utf-8"});response.end(html);
  }catch{response.writeHead(500);response.end();}});
  await new Promise<void>(done=>server.listen(0,"127.0.0.1",done));const address=server.address();if(!address||typeof address==="string")throw Error("Owned native loopback required");base="http://127.0.0.1:"+address.port;
  const {chromium}:{chromium:typeof Chromium}=await import(process.env.PLAYWRIGHT_IMPORT??"playwright-core");browser=await chromium.launch({headless:true,...(process.env.M01_SETTINGS_BROWSER_EXECUTABLE?{executablePath:process.env.M01_SETTINGS_BROWSER_EXECUTABLE}:{}),args:["--no-sandbox"]});await mkdir(evidence,{recursive:true});
 });
 afterAll(async()=>{await browser?.close();if(server){server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));}await app?.close();await f?.dispose();if(output)await rm(output,{recursive:true,force:true});});
 it("recovers one committed packing after closing its unknown dialog without permitting another command",async()=>{
  const {context,page}=await open(0);try{
   const posts:Array<{body:string|null;key:string|null}>=[];
   await page.route("**/api/receiving/batches/"+ids[0]+"/packing-revisions",async route=>{
    posts.push({body:route.request().postData(),key:route.request().headers()["idempotency-key"]??null});const response=await route.fetch();expect(response.status()).toBe(201);
    if(posts.length===1)await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{message:"TEST committed packing lost receipt"}})});else await route.fulfill({response});
   });
   expect(await page.locator(".order-board-row").count()).toBe(1);expect(await page.getByLabel("开始日期",{exact:true}).count()).toBe(0);expect(await page.getByRole("link",{name:"返回仓库收货",exact:true}).count()).toBe(1);
   await page.getByRole("button",{name:"录入",exact:true}).click();await page.getByLabel("当前累计已装箱数量",{exact:true}).fill("9");await page.getByRole("button",{name:"保存",exact:true}).click();await page.getByRole("button",{name:"使用原内容核对提交结果",exact:true}).waitFor();
   await page.getByRole("dialog").getByRole("button",{name:"取消",exact:true}).click();await page.locator(".order-board-root-actions--desktop").getByRole("button",{name:"修改",exact:true}).click();expect(await page.getByRole("dialog").count()).toBe(0);expect(posts).toHaveLength(1);
   await page.getByRole("button",{name:"使用原内容核对提交结果",exact:true}).click();await page.getByText("原提交已确认保存",{exact:false}).waitFor();expect(posts).toHaveLength(2);expect(posts[1]).toEqual(posts[0]);
   expect((await f.db.query("SELECT count(*)::int n FROM receiving_packing_revisions WHERE receiving_batch_id=$1",[ids[0]])).rows[0].n).toBe(1);await page.screenshot({path:join(evidence,"native-packing-recovered-1165.png"),fullPage:true});
  }finally{await context.close();}
 });
 it("records date precision in the original packing dialog and keeps quantity corrections without an invented actual time",async()=>{
  const {context,page}=await open(0);try{
   await page.locator('.order-board-packing-button').filter({hasText:'修改'}).click();
   const dialog=page.getByRole('dialog');expect(await dialog.getByLabel('实际装箱时间',{exact:true}).inputValue()).toBe('unknown');
   await dialog.getByLabel('实际装箱时间',{exact:true}).selectOption('date');const date='2026-01-01';await dialog.getByLabel('实际装箱日期',{exact:true}).fill(date);
   await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.waitFor({state:'hidden'});
   let saved=(await f.db.query("SELECT event.after_state->'packingActualTime' actual FROM receiving_packing_revisions revision JOIN operation_events event ON event.event_id=revision.operation_event_id WHERE revision.receiving_batch_id=$1 ORDER BY revision.created_at DESC LIMIT 1",[ids[0]])).rows[0]!.actual;
   expect(saved).toEqual({precision:'date',date});await page.getByText('实际 '+date,{exact:true}).waitFor();
   await page.locator('.order-board-packing-button').filter({hasText:'修改'}).click();expect(await dialog.getByLabel('实际装箱时间',{exact:true}).inputValue()).toBe('unknown');
   await dialog.getByLabel('当前累计已装箱数量',{exact:true}).fill('8');await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.waitFor({state:'hidden'});
   saved=(await f.db.query("SELECT event.after_state->'packingActualTime' actual FROM receiving_packing_revisions revision JOIN operation_events event ON event.event_id=revision.operation_event_id WHERE revision.receiving_batch_id=$1 ORDER BY revision.created_at DESC LIMIT 1",[ids[0]])).rows[0]!.actual;expect(saved).toEqual({precision:'unknown'});
  }finally{await context.close();}
 });
 it("keeps native difference recovery reachable inside the modal and does not treat a GET as its receipt",async()=>{
  const {context,page}=await open(1);try{
   const posts:Array<{body:string|null;key:string|null}>=[];
   await page.route("**/api/receiving/batches/"+ids[1]+"/difference-resolutions",async route=>{
    posts.push({body:route.request().postData(),key:route.request().headers()["idempotency-key"]??null});const response=await route.fetch();expect(response.status()).toBe(201);
    if(posts.length===1)await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{message:"TEST committed difference lost receipt"}})});else await route.fulfill({response});
   });
   await page.getByRole("button",{name:"去处理",exact:true}).click();await page.getByLabel("处理结果",{exact:true}).fill("TEST native difference result");await page.getByRole("button",{name:"提交处理",exact:true}).click();const dialog=page.getByRole("dialog");await dialog.getByRole("button",{name:"使用原内容核对提交结果",exact:true}).waitFor();
   const read=page.waitForResponse(response=>new URL(response.url()).pathname==="/api/receiving/board"&&response.status()===200);await dialog.getByRole("button",{name:"仅重新读取回货记录",exact:true}).click();await read;expect(posts).toHaveLength(1);expect(await dialog.count()).toBe(1);
   await dialog.getByRole("button",{name:"使用原内容核对提交结果",exact:true}).click();await page.getByText("原提交已确认保存",{exact:false}).waitFor();expect(posts).toHaveLength(2);expect(posts[1]).toEqual(posts[0]);expect(await page.getByRole("dialog").count()).toBe(0);
   expect((await f.db.query("SELECT count(*)::int n FROM receiving_difference_resolutions WHERE receiving_batch_id=$1",[ids[1]])).rows[0].n).toBe(1);await page.screenshot({path:join(evidence,"native-difference-recovered-1165.png"),fullPage:true});
  }finally{await context.close();}
 });
 it("exposes a single original receipt correction while preserving provenance, original facts and role isolation",async()=>{
  const {context,page}=await open(2);try{
   const original=(await f.db.query('SELECT * FROM receiving_receipts WHERE receiving_batch_id=$1',[ids[2]])).rows[0];
   await page.getByRole('button',{name:/第1次收货/}).click();await page.getByRole('button',{name:'修正本次',exact:true}).click();
   const dialog=page.getByRole('dialog');expect(await dialog.getByText('收货来源：首次收货（沿用原记录）',{exact:true}).count()).toBe(1);
   expect(await dialog.getByRole('combobox').count()).toBe(0);
   await dialog.getByLabel('本次实际收货数量',{exact:true}).fill('0');
   const saved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/receiving/receipts/'+original.receipt_id+'/corrections'&&response.request().method()==='POST');
   await dialog.getByRole('button',{name:'保存修正',exact:true}).click();expect((await saved).status()).toBe(200);await dialog.waitFor({state:'hidden'});
   expect((await f.db.query('SELECT * FROM receiving_receipts WHERE receipt_id=$1',[original.receipt_id])).rows[0]).toEqual(original);
   const correction=(await f.db.query('SELECT receiving_source,actual_quantity FROM receiving_receipt_corrections WHERE receipt_id=$1',[original.receipt_id])).rows[0];expect(correction).toEqual({receiving_source:'initial',actual_quantity:'0'});
   await page.setViewportSize({width:390,height:1003});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }finally{await context.close();}
  const warehouse=await open(2,'warehouse');try{await warehouse.page.getByRole('button',{name:/第1次收货/}).click();expect(await warehouse.page.getByRole('button',{name:'修正本次',exact:true}).count()).toBe(0);}finally{await warehouse.context.close();}
 });
 it.each([
   {title:"发起返工",kind:null,endpoint:"receiving-entry"},
   {title:"本厂做尾",kind:"inhouse_finishing",endpoint:"finishing/receiving-entry"},
 ])("removes $title on the board but keeps existing links with the exact batch id",async ({title,kind,endpoint})=>{
  const {context,page}=await open(0);
  try {
   const batchId=ids[0]!;
   const body=page.waitForResponse(response=>
    new URL(response.url()).pathname===`/api/rework-orders/${endpoint}/${batchId}`&&response.request().method()==="GET");
   expect(await page.getByRole("link",{name:title,exact:true}).count()).toBe(0);
   await page.goto(base+"/ui/qc/new?receivingBatchId="+batchId+(kind?"&kind="+kind:""));
   await page.getByRole("heading",{name:title,exact:true}).waitFor();
   const opened=new URL(page.url());
   expect(opened.pathname).toBe("/ui/qc/new");
   expect(opened.searchParams.get("receivingBatchId")).toBe(batchId);
   expect(opened.searchParams.get("kind")).toBe(kind);
   const response=await body;
   expect(response.status()).toBe(200);
   expect(await response.json()).toMatchObject({receivingBatchId:batchId});
  }finally{await context.close();}
 });
 it("retains the real warehouse role and exact-batch return path without exposing Root or merchandiser actions",async()=>{
  const {context,page}=await open(0,"warehouse",1440);try{
   expect(await page.locator(".order-board-row").count()).toBe(1);expect(await page.locator(".order-board-root-actions").count()).toBe(0);expect(await page.getByRole("button",{name:"去处理",exact:true}).count()).toBe(0);expect(await page.getByRole("link",{name:"＋ 仓库收货",exact:true}).count()).toBe(1);
   expect((await page.request.get(base+"/api/auth/me")).status()).toBe(200);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);await page.screenshot({path:join(evidence,"native-warehouse-1440.png"),fullPage:true});
  }finally{await context.close();}
 });
 const bindReceiptStorage=async(context:Awaited<ReturnType<typeof open>>['context'])=>{
   await context.route('https://private.example.test/**',async route=>{
    const request=route.request();
    if(request.method()!=='POST')return route.abort();
    const form=await new Response(request.postDataBuffer(),{headers:{'content-type':request.headers()['content-type']!}}).formData();
    const key=String(form.get('key')),file=form.get('file') as File,bytes=new Uint8Array(await file.arrayBuffer()),sha256=createHash('sha256').update(bytes).digest('hex');
    expect(f.storage.signed.some(grant=>grant.method==='POST'&&grant.objectKey===key)).toBe(true);
    expect(sha256).toBe(form.get('x-oss-meta-sha256'));await f.storage.writeImmutable(key,bytes,{mimeType:file.type,sha256});
    await route.fulfill({status:204,headers:{'access-control-allow-origin':'*'}});
   });
 };
 it('reconciles a 757-piece receipt through the warehouse and the original difference action',async()=>{
  const o=await f.bulkReady('无',undefined,1,undefined,{quantity:757}),factory=new FactoryFlowService(f.db),warehouse=f.people.warehouse!;
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[o.caseId])).rows[0].cutting_order_id;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await o.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:757,attachmentIds:[await f.image(cutter)]},randomUUID());
  const state=await factory.read(f.root,o.id),now=new Date();
  await factory.dispatch(warehouse,o.id,{expectedRevision:state.revision,supplierId:f.supplierId,occurredAt:now.toISOString(),note:'TEST original shipment for pending receiving'},randomUUID());
  const {page,context}=await open(1,'warehouse',390);
  try{
   await bindReceiptStorage(context);
   await page.getByRole('link',{name:'＋ 仓库收货',exact:true}).click();
   await page.getByRole('button',{name:'点击收货',exact:true}).click();
   const style=(await f.db.query('SELECT formal_style_no FROM current_cutting_style_options WHERE cutting_order_id=$1',[cut])).rows[0].formal_style_no;
   const options=page.waitForResponse(r=>r.url().includes('/production-closure/expected-receipts?')&&new URL(r.url()).searchParams.get('cuttingOrderId')===cut);
   await page.locator('input[type=search]').fill(style);
   expect((await options).status()).toBe(200);
   for(const deliveryNoteBasis of [undefined,'unknown']){
    const invalid=await page.request.post(base+'/api/receiving/receipts',{headers:{'idempotency-key':randomUUID()},data:{
     cuttingOrderId:cut,documentQuantity:757,deliveryNoteBasis,goodQuantity:741,defectiveQuantity:16,wasteQuantity:0}});
    expect(invalid.status(),await invalid.text()).toBe(400);
    expect(await invalid.text()).toContain('请选择送货单包含项');
   }
   await page.getByLabel('送货单数量',{exact:true}).fill('757');
   expect(await page.getByRole('radio').count()).toBe(4);
   await page.getByRole('radio',{name:'都不包含',exact:true}).check();
   const good=page.getByLabel('正品数量',{exact:true}),bad=page.getByLabel('次品数量',{exact:true});
   expect(await good.inputValue()).toBe('757');
   await bad.fill('16');
   expect(await good.inputValue()).toBe('757');
   await page.setViewportSize({width:1363,height:936});
   await page.screenshot({path:join(evidence,'757-extra-defects-desktop.png'),fullPage:true});
   await page.setViewportSize({width:390,height:1003});
   expect(await page.locator('.receiving-result').innerText()).toMatch(/773[\s\S]+757/);
   await page.getByRole('radio',{name:'次品',exact:true}).check();
   expect(await good.inputValue()).toBe('741');
   await page.screenshot({path:join(evidence,'757-included-phone.png'),fullPage:true});
   await page.getByRole('button',{name:'按总数填',exact:true}).click();
   expect(await page.getByLabel('实际收货数量').inputValue()).toBe('757');
   await page.getByRole('button',{name:'按正品填',exact:true}).click();
   await good.fill('740');
   await page.getByRole('radio',{name:'都不包含',exact:true}).check();
   expect(await good.inputValue()).toBe('740');
   await page.getByLabel('正品数量',{exact:true}).fill('741');
   await page.getByLabel('次品数量',{exact:true}).fill('16');
   await page.getByLabel('废布数量',{exact:true}).fill('0');
   await page.locator('input[type=file]').setInputFiles({name:'TEST-slip.png',mimeType:'image/png',buffer:await sharp({create:{width:28,height:21,channels:3,background:'white'}}).png().toBuffer()});
   await page.screenshot({path:join(evidence,'delivery-note-390.png'),fullPage:true});
   const posted=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/receiving/receipts'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'提交收货',exact:true}).click();
   const receipt=await posted;expect(receipt.status(),await receipt.text()).toBe(201);
   const result=await receipt.json();expect(result).toMatchObject({actualQuantity:757,defectiveQuantity:16,differenceQuantity:-16});
   const responsible=await open(ids.push(result.receivingBatchId)-1,'merchandiser');
   try{
    const next=responsible.page;
    await next.getByRole('button',{name:'去处理',exact:true}).click();
    await next.getByLabel('处理结果',{exact:true}).fill('核对原单少16件');
    await bindReceiptStorage(responsible.context);
    const picker=next.locator('.order-board-difference-evidence input[type=file]');
    const choosing=next.waitForEvent('filechooser');
    await next.getByRole('button',{name:'选择图片',exact:true}).click();
    await (await choosing).setFiles({name:'TEST-difference.png',mimeType:'image/png',buffer:await sharp({create:{width:28,height:22,channels:3,background:'red'}}).png().toBuffer()});
    await next.getByAltText('TEST-difference.png').waitFor();
    await next.screenshot({path:join(evidence,'difference-file.png'),fullPage:true});
    expect(await picker.isVisible()).toBe(false);
    expect(await next.getByText('已选 1/3 张',{exact:true}).count()).toBe(1);
    await next.setViewportSize({width:390,height:844});
    await next.screenshot({path:join(evidence,'difference-file-mobile.png'),fullPage:true});
    expect(await next.getByRole('dialog').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    await next.getByRole('button',{name:'移除',exact:true}).click();
    expect(await next.getByText('已选 0/3 张',{exact:true}).count()).toBe(1);
    expect(await next.getByAltText('TEST-difference.png').count()).toBe(0);
    await picker.setInputFiles({name:'TEST-difference.png',mimeType:'image/png',buffer:await sharp({create:{width:28,height:22,channels:3,background:'red'}}).png().toBuffer()});
    const resolved=next.waitForResponse(r=>r.url().includes('/difference-resolutions')&&r.request().method()==='POST');
    await next.getByRole('button',{name:'提交处理',exact:true}).click();
    const saved=await resolved;expect(saved.status(),await saved.text()).toBe(201);
    expect((await f.db.query('SELECT actual_quantity_snapshot::int a,document_quantity_snapshot::int d,difference_quantity_snapshot::int delta FROM receiving_difference_resolutions WHERE receiving_batch_id=$1',[result.receivingBatchId])).rows).toEqual([{a:757,d:757,delta:-16}]);
    await next.reload();await next.locator('.order-board-row').waitFor();
    expect(await next.getByRole('button',{name:'去处理',exact:true}).count()).toBe(0);
   }finally{await responsible.context.close();}
  }finally{await context.close();}
 });
 it.each([[757,400],[25,10]])('handles a fully received cut of %i, a stale original note and an actual extra delivery',async(quantity,initial)=>{
  const rest=quantity-initial;
  const o=await f.bulkReady('无',undefined,1,undefined,{quantity}),factory=new FactoryFlowService(f.db),warehouse=f.people.warehouse!;
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[o.caseId])).rows[0].cutting_order_id;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await o.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:quantity,attachmentIds:[await f.image(cutter)]},randomUUID());
  const state=await factory.read(f.root,o.id),po=state.lines[0]!.poNumber;
  await factory.dispatch(warehouse,o.id,{expectedRevision:state.revision,supplierId:f.supplierId,occurredAt:new Date().toISOString(),note:'TEST two arrivals'},randomUUID());
  const service=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db));
  const receiver={...warehouse,authorizationCapability:"receiving:create",authorizationCapabilities:["receiving:create"]};
  const first=(await service.create(receiver,{cuttingOrderId:cut,documentQuantity:quantity,actualQuantity:initial,defectiveQuantity:0,wasteQuantity:0,
    deliveryNoteBasis:'excluding_defects',attachmentIds:[await f.image(warehouse)]},randomUUID())).value;
  const {context,page}=await open(0,'warehouse',1363);
  try{
   const choose=async()=>{await page.goto(base+'/ui/orders?view=pending&status=all');
    await page.getByRole('textbox',{name:'订单ID、PO 或工厂'}).fill(po);
    await page.getByRole('button',{name:'搜索',exact:true}).click();
    const row=page.getByRole('row').filter({hasText:po});
    await row.getByRole('link',{name:/收货|补收/}).click();
    await page.getByRole('button',{name:'嘉顺收货',exact:true}).click();
   };
   const add=async()=>{const req=page.waitForResponse(r=>r.url().endsWith('/receiving/repeat-receipts')&&r.request().method()==='POST');
    await page.getByRole('button',{name:'提交多次收货',exact:true}).click();
    const result=await req;expect(result.status(),await result.text()).toBe(201);return result;};
   await choose();
   const good=page.getByLabel('正品数量',{exact:true});
   expect(await good.inputValue()).toBe(String(rest));
   await page.screenshot({path:join(evidence,'repeat-'+rest+'.png'),fullPage:true});
   const other=await context.newPage();
   await other.goto(page.url());
   await other.getByRole('button',{name:'嘉顺收货',exact:true}).click();
   expect(await other.getByLabel('正品数量',{exact:true}).inputValue()).toBe(String(rest));
   const posted=await add(),request=posted.request();
   expect(request.postDataJSON()).toMatchObject({deliveryNoteReceiptId:first.receiptId,goodQuantity:rest});
   const again=async(key:string)=>page.request.post(request.url(),{data:request.postDataJSON(),headers:{'idempotency-key':key}});
   expect((await (await again(request.headers()['idempotency-key']!)).json()).receiptId).toBe((await posted.json()).receiptId);
   const old=other.waitForResponse(r=>r.url().endsWith('/receiving/repeat-receipts')&&r.request().method()==='POST');
   await other.getByRole('button',{name:'提交多次收货',exact:true}).click();
   const rejected=await old;expect(rejected.status(),await rejected.text()).toBe(409);
   expect(await rejected.text()).toContain('原单已更新');
   await other.close();
   await choose();expect(await good.inputValue()).toBe('');
   await good.fill('1');await add();
   await page.getByText(/超收 1 件/).first().waitFor();
   expect(await page.getByText(new RegExp('待收 '+rest+' 件')).count()).toBe(0);
   const row=(await service.pending(receiver,{page:1,search:po,status:'all'})).items.find(r=>r.poNumber===po);
   expect(row).toMatchObject({expectedQuantity:quantity,balance:{received:quantity+1,remaining:0,difference:1}});
   expect((await garmentQuality(f.db,o.id)).map(r=>r.quantity).sort((a,b)=>a-b)).toEqual([1,rest,initial].sort((a,b)=>a-b));
  }finally{await context.close();}
 },120000);
 it('keeps cumulative defects with actuals at the selected date in the board and Excel, including split days',async()=>{
  const receiving=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db),{allowLegacyStyleInput:true});
  const warehouse={...f.people.warehouse!,authorizationCapability:"receiving:create",authorizationCapabilities:["receiving:create"]};
  const styleNo='TEST-016-'+randomUUID().slice(0,8).toUpperCase();
  const today=beijingCalendarDate(new Date()),yesterday=beijingCalendarDate(new Date(Date.now()-86400000));
  for(const day of [yesterday,yesterday,today]){
   const old=day===yesterday;
   await receiving.create(warehouse,{styleNo,documentQuantity:old?10:2,actualQuantity:old?10:2,defectiveQuantity:old?1:0,
    wasteQuantity:old?1:0,deliveryNoteBasis:'including_defects',...(old?{receivedDate:day}:{}),attachmentIds:[await f.image(warehouse)]},randomUUID());
  }
  const {context,page}=await open(0,'merchandiser');
  try{
   await page.goto(base+'/ui/orders');
   const row=page.locator('.order-board-row').filter({has:page.getByText(styleNo,{exact:true})});
   await row.waitFor();
   await page.screenshot({path:join(evidence,'016-date.png'),fullPage:true});
   expect.soft(await row.locator('.order-board-row__defective strong').innerText()).toBe('2 件 / 2 片');
   expect(await row.locator('.order-board-row__actual strong').innerText()).toContain('22');
   const file=join(evidence,'016-date.xlsx');
   const exporting=await open(0,'root');
   try{
    await exporting.page.goto(base+'/ui/orders');
    await exporting.page.getByText(styleNo,{exact:true}).waitFor();
    const download=exporting.page.waitForEvent('download');
    await exporting.page.locator('.order-board-export-button').click();
    await (await download).saveAs(file);
   }finally{await exporting.context.close();}
   const {readSheet}=await import('read-excel-file/node');
   const data=await readSheet(file,'订单汇总');
   expect.soft(data.find(v=>v[0]===styleNo)?.slice(5,7)).toEqual([22,2]);
   const historical=await receiving.board(yesterday,yesterday),current=await receiving.board(today,today);
   expect(historical.rows.find(r=>r.styleNo===styleNo)).toMatchObject({cumulativeActualQuantity:20,cumulativeDefectiveQuantity:2,defectiveQuantity:2,wasteQuantity:2});
   expect(current.rows.find(r=>r.styleNo===styleNo)).toMatchObject({actualQuantity:2,cumulativeActualQuantity:22,defectiveQuantity:0,wasteQuantity:2});
   const reading=page.waitForResponse(r=>new URL(r.url()).searchParams.get('q')===styleNo);
   await page.getByPlaceholder('快速搜索款号').fill(styleNo);
   expect((await reading).ok()).toBe(true);
   await expect.poll(()=>row.locator('.order-board-row__defective strong').innerText()).toBe('2 件 / 2 片');
   await row.getByRole('button',{name:/第3次收货/}).click();
   expect(await page.locator('.order-board-history__entry').count()).toBe(3);
  }finally{await context.close();}
 });
 it('agrees on five receipts across the correction date, style search, board and Excel',async()=>{
  const receiving=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db),{allowLegacyStyleInput:true});
  const warehouse={...f.people.warehouse!,authorizationCapability:"receiving:create",authorizationCapabilities:["receiving:create"]};
  const styleNo='TEST-027-'+randomUUID().slice(0,8).toUpperCase();
  const today=beijingCalendarDate(new Date()),yesterday=beijingCalendarDate(new Date(Date.now()-86400000));
  let receivingBatchId='';
  for(const [index,actual] of [10,10,6,4,4].entries()){
   const facts={actualQuantity:actual,documentQuantity:actual,defectiveQuantity:index<3?1:0,
    wasteQuantity:1,deliveryNoteBasis:'including_defects' as const,attachmentIds:[await f.image(warehouse)]};
   if(index<3){
    const result=await receiving.create(warehouse,{styleNo,...facts,...(index<2?{receivedDate:yesterday}:{})},randomUUID());
    receivingBatchId=result.value.receivingBatchId;
   }else await receiving.createRepeated(warehouse,{...facts,receivingBatchId,source:'other_factory'},randomUUID());
  }
  const {context,page}=await open(0);
  try{
   await page.goto(base+'/ui/orders');
   const row=page.locator('.order-board-row').filter({has:page.getByText(styleNo,{exact:true})});
   await row.getByRole('button',{name:/第5次收货/}).click();
   await page.locator('.order-board-history__entry').filter({hasText:'第1次收货'}).getByRole('button',{name:'修正本次'}).click();
   const dialog=page.getByRole('dialog');
   await dialog.getByLabel('本次次品数量').fill('2');
   const saved=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/corrections')&&r.request().method()==='POST');
   await dialog.getByRole('button',{name:'保存修正',exact:true}).click();
   expect((await saved).status()).toBe(200);
   const {readSheet}=await import('read-excel-file/node');
   for(const [tag,query] of [['date',''],['style',styleNo]] as const){
    await page.goto(base+'/ui/orders');
    if(query){
     const loaded=page.waitForResponse(r=>new URL(r.url()).searchParams.get('q')===query);
     await page.getByPlaceholder('快速搜索款号').fill(query);
     expect((await loaded).ok()).toBe(true);
    }
    await row.waitFor();
    expect.soft(await row.locator('.order-board-row__defective strong').innerText()).toBe('4 件 / 5 片');
    expect(await row.locator('.order-board-row__actual strong').innerText()).toContain('34');
    await page.screenshot({path:join(evidence,'027-'+tag+'.png'),fullPage:true});
    const file=join(evidence,'027-'+tag+'.xlsx'),download=page.waitForEvent('download');
    await page.locator('.order-board-export-button').click();
    await (await download).saveAs(file);
    const summary=(await readSheet(file,'订单汇总')).find(r=>r[0]===styleNo)!;
    expect.soft([summary[5],summary[6],summary[21]]).toEqual([34,4,5]);
    const details=(await readSheet(file,'收货明细')).filter(r=>r[0]===styleNo);
    expect(details).toHaveLength(5);
    expect([4,5,12].map(k=>details.reduce((total,r)=>total+Number(r[k]),0))).toEqual([34,4,5]);
   }
   const old=(await receiving.board(yesterday,yesterday)).rows.find(r=>r.styleNo===styleNo);
   expect(old).toMatchObject({cumulativeActualQuantity:20,cumulativeDefectiveQuantity:2,defectiveQuantity:2,wasteQuantity:2});
   const current=(await receiving.board(today,today)).rows.find(r=>r.styleNo===styleNo);
   expect(current).toMatchObject({actualQuantity:14,defectiveQuantity:2,cumulativeActualQuantity:34,cumulativeDefectiveQuantity:4,wasteQuantity:5});
  }finally{await context.close();}
 });
 it('exports the effective comparison and real receipts separately for excluded defects and mixed notes',async()=>{
  const receiving=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db),{allowLegacyStyleInput:true});
  const warehouse={...f.people.warehouse!,authorizationCapability:"receiving:create",authorizationCapabilities:["receiving:create"]};
  const key='TEST-XLSX-'+randomUUID().slice(0,8).toUpperCase();
  const first=await receiving.create(warehouse,{styleNo:key+'-SINGLE',documentQuantity:757,actualQuantity:757,
   defectiveQuantity:16,wasteQuantity:0,deliveryNoteBasis:'excluding_defects',attachmentIds:[await f.image(warehouse)]},randomUUID());
  const mixed=await receiving.create(warehouse,{styleNo:key+'-MIXED',documentQuantity:100,actualQuantity:100,
   defectiveQuantity:3,wasteQuantity:2,deliveryNoteBasis:'including_defects',attachmentIds:[await f.image(warehouse)]},randomUUID());
  const second=await receiving.createRepeated(warehouse,{receivingBatchId:mixed.value.receivingBatchId,source:'other_factory',
   documentQuantity:97,actualQuantity:100,defectiveQuantity:3,wasteQuantity:1,deliveryNoteBasis:'excluding_defects'},randomUUID());
  const {context,page}=await open(ids.push(first.value.receivingBatchId)-1,'root',1440);
  try{
   await page.locator('.order-board-root-actions--desktop').getByRole('button',{name:'修改',exact:true}).click();
   const edit=page.getByRole('dialog'),replacement=edit.locator('input[type=file]');
   await replacement.setInputFiles({name:'TEST-replacement.png',mimeType:'image/png',buffer:await sharp({create:{width:20,height:20,channels:3,background:'blue'}}).png().toBuffer()});
   await edit.getByText('已选 1/3 张',{exact:true}).waitFor();
   for(const width of [1363,390]){
    await page.setViewportSize({width,height:936});
    const summary=edit.locator('p[aria-live]').filter({hasText:'本次核对'});
    await summary.waitFor();
    expect.soft(await summary.evaluate(el=>{
     const range=document.createRange();range.selectNodeContents(el);
     return new Set([...range.getClientRects()].filter(rect=>rect.width>1).map(rect=>Math.round(rect.top))).size;
    })).toBe(1);
    await page.screenshot({path:join(evidence,'root-correction-'+width+'.png')});
   }
   await page.setViewportSize({width:1440,height:1003});
   expect(await replacement.isVisible()).toBe(false);
   await edit.getByRole('button',{name:'移除',exact:true}).click();
   await edit.getByText('不选择新图则保留当前图片。',{exact:true}).waitFor();
   await edit.getByRole('button',{name:'取消',exact:true}).click();
   await page.goto(base+'/ui/orders');
   const fetched=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/receiving/board'&&new URL(r.url()).searchParams.get('q')===key);
   await page.getByPlaceholder('快速搜索款号').fill(key);
   expect((await fetched).status()).toBe(200);
   await page.getByText(key+'-MIXED',{exact:true}).waitFor();
   const downloading=page.waitForEvent("download");
   await page.locator(".order-board-export-button").click();
   const workbook=join(evidence,'delivery-note-review.xlsx');
   await (await downloading).saveAs(workbook);
   const {readSheet}=await import('read-excel-file/node');
   const summary=await readSheet(workbook,'订单汇总'),details=await readSheet(workbook,'收货明细');
   expect(details.slice(3).map(row=>row[2])).toEqual(['首次收货','其他工厂','首次收货']);
   expect(details[2]?.at(-1)).toBe('实际加工厂');
   expect(details.slice(3).map(row=>row.at(-1))).toEqual(['未确认','未确认','未确认']);
   expect(summary.slice(3).map(row=>[row[0],...row.slice(4,8),...row.slice(20,22)])).toEqual([
    [key+'-SINGLE',757,757,16,-16,741,0],[key+'-MIXED',197,200,6,0,197,3],
   ]);
   expect(details.slice(3).map(row=>[row[0],row[3],row[4],row[7],...row.slice(10,14)])).toEqual([
    [key+'-SINGLE',757,757,-16,'都不包含',741,0,741],
    [key+'-MIXED',97,100,0,'都不包含',97,1,97],[key+'-MIXED',100,100,0,'次品',97,2,100],
   ]);
   await page.getByRole('button',{name:/第2次收货/}).click();
   await page.locator('.order-board-history__entry').filter({hasText:'第2次收货'}).getByRole('button',{name:'修正本次'}).click();
   const dialog=page.getByRole('dialog');
   await dialog.getByRole('radio',{name:'次品+废布',exact:true}).check();
   await dialog.getByLabel('废布数量',{exact:true}).fill('2');
   const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/receiving/receipts/'+second.value.receiptId+'/corrections');
   await dialog.getByRole('button',{name:'保存修正',exact:true}).click();
   expect((await saved).status()).toBe(200);
   const today=beijingCalendarDate(new Date()),yesterday=beijingCalendarDate(new Date(Date.now()-86400000));
   await receiving.create(warehouse,{styleNo:key+'-MIXED',documentQuantity:10,actualQuantity:10,receivedDate:yesterday,
    defectiveQuantity:1,wasteQuantity:0,deliveryNoteBasis:'including_defects',attachmentIds:[await f.image(warehouse)]},randomUUID());
   const board=await receiving.board(today,today,key+'-MIXED');
   expect(board.rows[0]).toMatchObject({documentQuantity:207,cumulativeActualQuantity:210,comparisonQuantity:212,differenceQuantity:5});
   expect(board.rows[0]!.receivingHistory).toMatchObject([
    {receiptId:second.value.receiptId,documentQuantity:207,comparisonQuantity:102,differenceQuantity:5},
    {receiptId:mixed.value.receiptId,documentQuantity:110,comparisonQuantity:100,differenceQuantity:0},
    {documentQuantity:10,comparisonQuantity:10,differenceQuantity:0}
   ]);
   const revised=await page.request.get(base+'/api/receiving/board/export?q='+encodeURIComponent(key+'-MIXED'));
   expect(revised.ok()).toBe(true);
   const revisedBook=await revised.body(),rows=await readSheet(revisedBook,'收货明细');
   expect(rows.slice(3).map(row=>row[2])).toEqual(['其他工厂','首次收货','历史补录']);
   expect.soft(rows.at(-1)?.[9]).toBe(yesterday);
   expect(Date.parse(String(rows.at(-2)?.[9]))).toBe(Date.parse(mixed.value.receivedAt));
   await writeFile(join(evidence,'historical-receipt.xlsx'),revisedBook);
   expect.soft(board.rows[0]!.receivingHistory.at(-1)?.receivedAt).toBe(yesterday);
   await page.goto(base+'/ui/orders?receivingBatchId='+mixed.value.receivingBatchId+'&returnTo=/ui/receiving');
   const batch=page.locator('.order-board-item').filter({has:page.getByText(key+'-MIXED',{exact:true})});
   await batch.getByRole('button',{name:/第3次收货/}).click();
   const backfill=batch.locator('.order-board-history__entry').filter({hasText:'历史补录'});
   await backfill.waitFor();
   expect.soft(await backfill.locator('time').getAttribute('datetime')).toBe(yesterday);
   expect(await backfill.locator('time').innerText()).toBe(yesterday);
   await page.screenshot({path:join(evidence,'historical-receipt.png'),fullPage:true});
  }finally{await context.close();}
 });
 const receivePending=async(shipped:boolean,role="warehouse",fromCut=false,over=false,backfill=false)=>{
  const quantity=over?40:10;
  const o=await f.bulkReady('无',undefined,1,undefined,{quantity}),factory=new FactoryFlowService(f.db),reporting=new ProductionReportingService(f.db),warehouse=f.people.warehouse!;
  const cut=(await f.db.query('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1',[o.caseId])).rows[0].cutting_order_id;
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  await o.cutting.record(cutter,cut,{pieceCount:1,actualCutCount:quantity,attachmentIds:[await f.image(cutter)]},randomUUID());
  const state=await factory.read(f.root,o.id),po=state.lines[0]!.poNumber,now=new Date(),day=beijingCalendarDate(now);
  await factory.dispatch(warehouse,o.id,{expectedRevision:state.revision,supplierId:f.supplierId,occurredAt:now.toISOString(),note:'TEST original shipment for pending receiving'},randomUUID());
  const productionId=(await f.db.query('SELECT production_order_id FROM sourcing_production_orders WHERE sourcing_case_id=$1',[o.caseId])).rows[0].production_order_id;
  if(shipped){
  await reporting.report(f.root,productionId,{position:1,quantity:10,businessDate:day},randomUUID());
  await reporting.execute(f.root,productionId,'complete',{businessDate:day,confirmed:true},randomUUID());
  await reporting.execute(f.root,productionId,'ship',{businessDate:day,confirmed:true},randomUUID());
  }
  const {context,page}=await open(0,role);
  try{
   await bindReceiptStorage(context);
   if(fromCut){
    const style=(await f.db.query('SELECT formal_style_no FROM current_cutting_style_options WHERE cutting_order_id=$1',[cut])).rows[0].formal_style_no;
    // Observe the next business day. The actual dispatch remains on the selected day.
    const tomorrow=new Date(now.getTime()+86400000);
    if(backfill)await page.clock.setFixedTime(tomorrow);
    await page.getByRole('link',{name:'＋ 仓库收货',exact:true}).click();
    await page.getByRole('button',{name:backfill?'补录':'点击收货',exact:true}).click();
    if(backfill)expect(await page.getByLabel('收货日期').inputValue()).toBe(day);
    const options=page.waitForResponse(r=>r.url().includes('/production-closure/expected-receipts?')&&new URL(r.url()).searchParams.get('cuttingOrderId')===cut);
    await page.locator('input[type=search]').fill(style);
    const result=await options;
    expect(result.status(),await result.text()).toBe(200);
    expect((await result.json()).items).toMatchObject([{productionOrderId:productionId,cuttingOrderIds:[cut]}]);
    expect((await page.request.get(base+'/api/production-closure/expected-receipts')).status()).toBe(200);
    await page.getByLabel('送货单数量',{exact:true}).fill(over?'60':'4');
    await page.getByRole('radio',{name:'都不包含',exact:true}).check();
   await page.getByRole('button',{name:'按总数填',exact:true}).click();
   await page.getByLabel('实际收货数量',{exact:true}).fill(over?'60':'4');
    await page.locator('input[type=file]').setInputFiles({name:'TEST-cut.png',mimeType:'image/png',buffer:await sharp({create:{width:26,height:20,channels:3,background:'blue'}}).png().toBuffer()});
    const posted=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/receiving/receipts'&&r.request().method()==='POST');
    const clock=backfill?vi.spyOn(businessTime,'businessNow').mockReturnValue(tomorrow):null;
    const receipt=await (async()=>{
     try{
      await page.getByRole('button',{name:backfill?'提交补录':'提交收货',exact:true}).click();
      return await posted;
     }finally{clock?.mockRestore();}
    })();
    expect(receipt.status(),await receipt.text()).toBe(201);
    const resultReceipt=await receipt.json();
    expect(resultReceipt.receivedBy).toBe(f.people[role]!.actorId);
    expect(receipt.request().postDataJSON()).toMatchObject({cuttingOrderId:cut,actualQuantity:4});
    const quality=await garmentQuality(f.db,o.id);
    expect(quality).toMatchObject([{receiptId:resultReceipt.receiptId,quantity:4}]);
    if(backfill){
     expect(resultReceipt.receivedAt).toBe(day);
     const event=(await f.db.query(`SELECT e.after_state,r.received_at,e.created_at
       FROM receiving_receipts r JOIN operation_events e ON e.event_id=r.operation_event_id WHERE receipt_id=$1`,[resultReceipt.receiptId])).rows[0];
     expect(event.after_state).toMatchObject({backfilled:true,receivedDate:day,productionOrderId:productionId,factoryDecisionId:null});
     expect(beijingCalendarDate(event.received_at)).toBe(day);
     expect(event.created_at.getTime()).toBeGreaterThanOrEqual(now.getTime());
     expect(quality[0]).toMatchObject({receivedAt:null,receivedDate:day,precision:'date'});
     expect((await new ProductionClosureService(f.db).receiptSummary(f.root,productionId,null)).shipment?.receipts)
       .toMatchObject([{receiptId:resultReceipt.receiptId,receivedAt:day}]);
     const summary=await page.request.get(base+'/api/receiving/analysis?startDate='+day+'&endDate='+day+'&q='+encodeURIComponent(style));
     expect(summary.status()).toBe(200);
     expect((await summary.json()).items.flatMap((r:{receipts:unknown[]})=>r.receipts))
       .toContainEqual(expect.objectContaining({receiptId:resultReceipt.receiptId,receivedAt:day}));
     await page.goto(base+'/ui/orders?receivingBatchId='+resultReceipt.receivingBatchId);
     await page.getByRole('button',{name:/第1次收货/}).click();
     expect(await page.locator('.order-board-history__entry time').innerText()).toBe(day);
     await page.screenshot({path:join(evidence,'warehouse-backfill.png'),fullPage:true});
    }
    return;
   }
   await page.getByRole('link',{name:'待收货',exact:true}).click();
   await page.getByRole('textbox',{name:'订单ID、PO 或工厂',exact:true}).fill(po);
   await page.getByRole('button',{name:'搜索',exact:true}).click();
   const row=page.getByRole('row').filter({hasText:po});await row.getByText(`${quantity} 件 / 0 件 / ${quantity} 件`,{exact:true}).waitFor();
   if(!shipped)expect.soft(await row.innerText()).toContain('未登记发货');
   await row.getByRole('link',{name:'收货',exact:true}).click();
   await page.getByText('已锁定原收货范围',{exact:false}).waitFor();
   if(over)for(const width of [1363,390]){
    await page.setViewportSize({width,height:936});
    expect.soft(await page.getByRole('link',{name:'查看订单回货',exact:true}).count()).toBe(1);
    await page.screenshot({path:join(evidence,'receiving-link-'+width+'.png')});
   }
   await page.setViewportSize({width:1165,height:1003});
   expect(await page.getByLabel('正式款号',{exact:true}).isDisabled()).toBe(true);
   expect(await page.getByLabel('正品数量',{exact:true}).inputValue()).toBe('');
   await page.getByLabel('送货单数量',{exact:true}).fill(over?'60':'4');await page.getByRole('radio',{name:'都不包含',exact:true}).check();
   await page.getByRole('button',{name:'按总数填',exact:true}).click();
   await page.getByLabel('实际收货数量',{exact:true}).fill(over?'60':'4');
   await page.locator('input[type=file]').setInputFiles({name:'TEST-original-receipt.png',mimeType:'image/png',buffer:await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer()});
   const posted=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/receiving/receipts'&&response.request().method()==='POST');
   await page.getByRole('button',{name:'提交收货',exact:true}).click();const response=await posted;expect(response.status(),await response.text()).toBe(201);
   if(over){
    expect(await response.json()).toMatchObject({actualQuantity:60,differenceQuantity:0,balance:{expected:40,received:60}});
    await page.getByText(/待收 0 件 · 超收 20 件/).waitFor();
    expect(await page.getByText(/待收 40 件/).count()).toBe(0);
    expect((await garmentQuality(f.db,o.id)).map(r=>r.quantity)).toEqual([60]);
    await page.screenshot({path:join(evidence,'first-60-for-40.png'),fullPage:true});
    const path=base+'/ui/orders?view=pending&q='+encodeURIComponent(po);
    await page.goto(path);
    await page.getByText(/当前筛选下没有|超收 20 件/).first().waitFor();
    expect.soft(await row.count()).toBe(0);
    await page.screenshot({path:join(evidence,'open-after-60.png')});
    await page.goto(path+'&status=all');await row.getByText('超收 20 件').waitFor();
    expect(await row.getByRole('link',{name:'补收',exact:true}).count()).toBe(1);
    await page.screenshot({path:join(evidence,'all-after-60.png')});
    return;
   }
   expect((await response.json()).receivedBy).toBe(f.people[role]!.actorId);
   expect(response.request().postDataJSON()).toMatchObject({cuttingOrderId:cut,productionOrderId:productionId,factoryDecisionId:null,actualQuantity:4,pendingAllocation:expect.any(String)});
   await page.getByRole('link',{name:'返回待收货',exact:true}).click();
   await row.getByText('10 件 / 4 件 / 6 件',{exact:true}).waitFor();
   if(!shipped)expect.soft(await row.innerText()).toContain('未登记发货');
   await expect.poll(()=>row.getByRole('link',{name:'收货',exact:true}).evaluate(node=>document.activeElement===node)).toBe(true);
   await row.getByRole('link',{name:'收货',exact:true}).press('Enter');
   await page.getByRole('button',{name:'其他工厂收货',exact:true}).click();
   const notes=page.getByLabel('本次使用的送货单',{exact:true});
   if(await notes.count())await notes.selectOption('new');
   await page.getByLabel('本次送货单数量',{exact:true}).fill('3');await page.getByRole('radio',{name:'都不包含',exact:true}).check();
   await page.getByRole('button',{name:'按总数填',exact:true}).click();
   await page.getByLabel('实际收货数量',{exact:true}).fill('3');
   const repeat=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/receiving/repeat-receipts'&&res.request().method()==='POST');
   await page.getByRole('button',{name:'提交多次收货',exact:true}).click();const repeatResult=await repeat;
   expect(repeatResult.status(),await repeatResult.text()).toBe(201);
   expect(repeatResult.request().postDataJSON()).toMatchObject({cuttingOrderId:cut,productionOrderId:productionId,factoryDecisionId:null,actualQuantity:3,receivingBatchId:(await response.json()).receivingBatchId});
   await page.getByRole('link',{name:'返回待收货',exact:true}).click();
   await row.getByText('10 件 / 7 件 / 3 件',{exact:true}).waitFor();
   await page.screenshot({path:join(evidence,role==="tail-supervisor"?"tail-receipt.png":shipped?'native-pending-receipt-1165.png':'warehouse-direct-receipt.png'),fullPage:true});
   await page.setViewportSize({width:390,height:1003});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   expect(await row.getByRole('link',{name:'收货',exact:true}).count()).toBe(1);
   const facts=await f.db.query(`SELECT
     (SELECT count(*)::int FROM sourcing_production_shipments WHERE production_order_id=$1) shipments,
     (SELECT count(*)::int FROM sourcing_production_receipt_links WHERE production_order_id=$1) receipts`,[productionId]);
   expect(facts.rows[0]).toEqual({shipments:shipped?1:0,receipts:2});
   if(role==="tail-supervisor"){
    const rows=await f.db.query(`SELECT r.receipt_id,r.received_by,r.actual_quantity,e.actor_roles
      FROM sourcing_production_receipt_links l JOIN receiving_receipts r USING(receipt_id)
      JOIN operation_events e ON e.event_id=r.operation_event_id WHERE l.production_order_id=$1 ORDER BY r.actual_quantity DESC`,[productionId]);
    expect(rows.rows.map(r=>[r.received_by,r.actual_quantity,r.actor_roles])).toEqual([4,3].map(n=>[f.people[role]!.actorId,n,["tail_supervisor","warehouse_receiver"]]));
    expect((await garmentQuality(f.db,o.id)).map(r=>[r.receiptId,r.quantity]).sort()).toEqual(rows.rows.map(r=>[r.receipt_id,r.actual_quantity]).sort());
    expect(await page.locator(".order-board-root-actions").count()).toBe(0);
   }
  }finally{await context.close();}
 };
 it('preserves a warehouse backfill date through production, analysis and quality',()=>receivePending(true,'warehouse',true,false,true));
 it('shows actual first over-receipt without the old pending number',()=>receivePending(false,'warehouse',false,true));
 it('keeps a post-dispatch split by PO and factory from warehouse style search to pending returns, logistics and quality',async()=>{
  const o=await f.bulkReady('无',undefined,2,undefined,{poQuantities:[40,60],poColors:['黑','蓝']});
  const flow=new FactoryFlowService(f.db),reports=new ProductionReportingService(f.db),warehouse=f.people.warehouse!;
  const production=new ProductionClosureService(f.db),service=new ReceivingService(f.db,undefined,undefined,production);
  const receiver={...warehouse,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
  const cutter={...f.people['cutting-worker']!,authorizationCapability:'cutting:records:create',authorizationCapabilities:['cutting:records:create']};
  const cuts=(await f.db.query<{cutting_order_id:string}>('SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1 ORDER BY sourcing_line_position',[o.caseId])).rows;
  for(const [index,cut] of cuts.entries())await o.cutting.record(cutter,cut.cutting_order_id,{pieceCount:1,actualCutCount:index?60:40,attachmentIds:[await f.image(cutter)]},randomUUID());
  const cut=cuts[0]!.cutting_order_id,state=await flow.read(f.root,o.id),po=state.lines[0]!.poNumber,day=beijingCalendarDate(new Date());
  // Both POs went to the original factory. Only the outstanding black 20 transfer, with no second dispatch.
  const black=state.lines[0]!.lineId;
  await flow.dispatch(warehouse,o.id,{expectedRevision:state.revision,supplierId:f.supplierId,occurredAt:new Date().toISOString(),note:'TEST original shipment',lines:[{lineId:black,quantity:4}]},randomUUID());
  await flow.dispatch(warehouse,o.id,{expectedRevision:(await flow.read(f.root,o.id)).revision,supplierId:f.supplierId,occurredAt:new Date().toISOString(),note:'TEST remaining shipment',lines:[{lineId:black,quantity:36},{lineId:state.lines[1]!.lineId,quantity:60}]},randomUUID());
  const productionId=(await f.db.query('SELECT production_order_id FROM sourcing_production_orders WHERE sourcing_case_id=$1',[o.caseId])).rows[0].production_order_id;
  const blue=await service.create(receiver,{cuttingOrderId:cuts[1]!.cutting_order_id,productionOrderId:productionId,factoryDecisionId:null,documentQuantity:10,actualQuantity:10,attachmentIds:[await f.image(receiver)]},randomUUID());
  for(const [position,quantity] of [[1,20],[2,60]] as const)await reports.report(f.root,productionId,{position,businessDate:day,quantity},randomUUID());
  const supplier=await f.access.createSupplier(f.root,CreateSupplierSchema.parse({supplierCode:`TEST-${randomUUID().slice(0,8).toUpperCase()}`,supplierType:'factory',supplierName:'TEST split after dispatch',address:'TEST',contractEntityName:'TEST',partyBRepresentative:'TEST',payeeName:'TEST',bankAccount:'TEST0002',bankName:'TEST',changeReason:'TEST receipt factory isolation'}));
  await f.sourcing.requestFactoryChange(f.people['production-management']!,o.caseId,{supplierId:supplier.supplierId,unitPrice:'6',changeReason:'TEST transfer remaining black'},randomUUID());
  const request=(await f.sourcing.getCurrentFactoryChange({...f.root,authorizationCapability:'sourcing:view'},o.caseId)).item!;
  expect(request.proposedQuantity).toBe(20);expect(Number(request.proposedTotalAmount)).toBe(120);
  const changed=await f.sourcing.decideFactoryChange(f.people.owner!,o.caseId,request.factoryChangeRequestId,{decision:'approved',verificationReason:'TEST receipt split scope'},randomUUID());
  const factoryDecisionId=changed.value.decision!.sourcingDecisionId;
  await reports.report(f.root,productionId,{position:1,factoryDecisionId,businessDate:day,quantity:20},randomUUID());
  for(const id of [null,factoryDecisionId])for(const action of ['complete','ship'] as const)
   await reports.execute(f.root,productionId,action,{factoryDecisionId:id,businessDate:day,confirmed:true},randomUUID());
  const qcTask=(await flow.read(f.root,o.id)).tasks.find(t=>t.taskKind==='factory_production_qc')!;
  await new DigitalProductionTaskService(f.db).reassign(f.root,qcTask.taskId,f.people.qc!.actorId,randomUUID());
  const logistics=async()=>(await flow.read(f.people.merchandiser!,o.id)).returnLogistics!;
  const prior=await logistics();
  expect(prior.find(w=>w.factoryDecisionId===factoryDecisionId)).toMatchObject({hasReceived:false,shippedOn:day});
  const style=(await f.db.query('SELECT formal_style_no FROM current_cutting_style_options WHERE cutting_order_id=$1',[cut])).rows[0].formal_style_no;
  const {context,page}=await open(0,'warehouse');
  try{
   await bindReceiptStorage(context);
   await page.getByRole('link',{name:'＋ 仓库收货',exact:true}).click();
   await page.getByRole('button',{name:'点击收货',exact:true}).click();
   const options=page.waitForResponse(r=>r.url().includes('/production-closure/expected-receipts?')&&new URL(r.url()).searchParams.get('cuttingOrderId')===cut);
   await page.locator('input[type=search]').fill(style);
   const result=await options;expect(result.status(),await result.text()).toBe(200);
   const {items}=await result.json();
   await page.getByLabel('送货单数量',{exact:true}).fill('20');
   await page.getByRole('radio',{name:'都不包含',exact:true}).check();
   await page.getByRole('button',{name:'按总数填',exact:true}).click();
   await page.getByLabel('实际收货数量',{exact:true}).fill('20');
   await page.locator('input[type=file]').setInputFiles({name:'TEST-split-receipt.png',mimeType:'image/png',buffer:await sharp({create:{width:26,height:20,channels:3,background:'blue'}}).png().toBuffer()});
   const factoryChoice=page.getByRole('combobox',{name:'本次到货加工厂',exact:true});
   await factoryChoice.waitFor();
   expect(await page.getByRole('button',{name:'提交收货',exact:true}).isDisabled()).toBe(true);
   await factoryChoice.click();
   await page.getByRole('option',{name:/TEST split after dispatch/}).click();
   const caption=page.locator('.receiving-factory-detail');
   expect(await caption.innerText()).toContain('应回 20 件');
   expect(await caption.innerText()).toContain(items.find((r:{factoryDecisionId:string|null})=>r.factoryDecisionId===factoryDecisionId).contractNumber);
   await factoryChoice.click();
   await page.getByRole('option',{name:/TEST anchor factory/}).click();
   expect(await page.getByLabel('送货单数量',{exact:true}).inputValue()).toBe('');
   await factoryChoice.click();
   await page.getByRole('option',{name:/TEST split after dispatch/}).click();
   expect(await page.getByLabel('实际收货数量',{exact:true}).inputValue()).toBe('20');
   await page.setViewportSize({width:390,height:1003});
   expect(await caption.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
   await page.screenshot({path:join(evidence,'factory-phone.png'),fullPage:true});
   await page.setViewportSize({width:1363,height:936});
   await page.screenshot({path:join(evidence,'post-dispatch-split.png'),fullPage:true});
   const posted=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/receiving/receipts'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'提交收货',exact:true}).click();
   const receipt=await posted;expect(receipt.status(),await receipt.text()).toBe(201);
   const {receiptId,receivingBatchId}=await receipt.json();
   const linked=(await f.db.query(`SELECT l.production_order_id,l.factory_decision_id,e.after_state->>'factoryDecisionId' AS event_factory,r.actual_quantity
    FROM receiving_receipts r JOIN sourcing_production_receipt_links l USING(receipt_id) JOIN operation_events e ON e.event_id=r.operation_event_id WHERE r.receipt_id=$1`,[receiptId])).rows;
   expect(linked).toEqual([{production_order_id:productionId,factory_decision_id:factoryDecisionId,event_factory:factoryDecisionId,actual_quantity:20}]);
   expect(receipt.request().postDataJSON()).toMatchObject({cuttingOrderId:cut,productionOrderId:productionId,factoryDecisionId,actualQuantity:20});
   expect(items).toHaveLength(2);
   const after=await logistics();
   expect(after.find(w=>w.factoryDecisionId===factoryDecisionId)).toMatchObject({hasReceived:true,shippedOn:day});
   expect(after.find(w=>!w.factoryDecisionId)).toEqual(prior.find(w=>!w.factoryDecisionId));
   const closure=new OrderClosureService(f.db);
   expect((await closure.read(f.root,o.id)).collection).toMatchObject({expected:100,received:30,remaining:70});
   const inspection=await garmentQuality(f.db,o.id);
   expect(inspection.map(r=>[r.receiptId,r.quantity]).sort()).toEqual([[blue.value.receiptId,10],[receiptId,20]].sort());
   await new GarmentQualityService(f.db).record(f.people.qc!,o.id,{receiptId,quantityVersion:inspection.find(r=>r.receiptId===receiptId)!.quantityVersion,qualifiedQuantity:20,problem:'',timeMode:'now'},randomUUID());
   await expect(service.createRepeated(receiver,{receivingBatchId,cuttingOrderId:cut,productionOrderId:productionId,
     factoryDecisionId:null,source:'other_factory',deliveryNoteReceiptId:receiptId,actualQuantity:1,wasteQuantity:0},randomUUID()))
     .rejects.toMatchObject({statusCode:409,message:'请重新选择本厂的原送货单'});
   const list=await service.pending(receiver,{page:1,search:po,status:'all'});
   expect(list.total).toBe(2);
   expect(list.items.find(row=>!row.factoryDecisionId)).toMatchObject({expectedQuantity:20,balance:{actualDispatched:20,received:0,remaining:20}});
   expect(list.items.find(row=>row.factoryDecisionId===factoryDecisionId)).toMatchObject({expectedQuantity:20,balance:{actualDispatched:20,received:20,remaining:0}});
   // An old form without a factory cannot silently consume the original factory's remaining 20.
   await expect(service.createRepeated(receiver,{cuttingOrderId:cut,receivingBatchId,source:'other_factory',documentQuantity:20,actualQuantity:20},randomUUID())).rejects.toMatchObject({statusCode:409});
   const all=page.getByRole('row').filter({hasText:po}),original=all.filter({hasText:'TEST anchor factory'}),split=all.filter({hasText:'TEST split after dispatch'});
   await page.goto(base+'/ui/orders?view=pending&status=all');
   await page.getByRole('textbox',{name:'订单ID、PO 或工厂',exact:true}).fill(po.slice(0,-2));
   await page.getByRole('button',{name:'搜索',exact:true}).click();
   await original.getByText('20 件 / 0 件 / 20 件',{exact:true}).waitFor();
   await split.getByText('20 件 / 20 件 / 0 件',{exact:true}).waitFor();
   await page.getByRole('row').filter({hasText:state.lines[1]!.poNumber}).getByText('60 件 / 10 件 / 50 件',{exact:true}).waitFor();
   await page.screenshot({path:join(evidence,'post-dispatch-pending.png'),fullPage:true});
   const blueRow=page.getByRole('row').filter({hasText:state.lines[1]!.poNumber});
   const range=prior.find(w=>!w.factoryDecisionId)!.arrivalRange!;
   const arrival=beijingCalendarDate(new Date(range.fromInclusive));
   expect.soft(await original.innerText()).toContain(day+'\n'+arrival);
   expect.soft(await blueRow.innerText()).toContain(day+'\n'+arrival);
   expect.soft(await split.innerText()).toContain(day+'\n已到仓');
   await original.getByRole('link',{name:'收货',exact:true}).click();
   await page.getByRole('button',{name:'其他工厂收货',exact:true}).click();
   const notes=page.getByLabel('本次使用的送货单',{exact:true});
   if(await notes.count())await notes.selectOption('new');
   await page.getByLabel('本次送货单数量',{exact:true}).fill('20');await page.getByRole('radio',{name:'都不包含',exact:true}).check();
   await page.getByRole('button',{name:'按总数填',exact:true}).click();
   await page.getByLabel('实际收货数量',{exact:true}).fill('20');
   const next=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/receiving/repeat-receipts'&&r.request().method()==='POST');
   await page.getByRole('button',{name:'提交多次收货',exact:true}).click();
   const repeat=await next;expect(repeat.status(),await repeat.text()).toBe(201);
   expect(repeat.request().postDataJSON()).toMatchObject({cuttingOrderId:cut,productionOrderId:productionId,factoryDecisionId:null,actualQuantity:20,receivingBatchId});
   const originalReceipt=(await repeat.json()).receiptId;
   await page.getByRole('link',{name:'返回待收货',exact:true}).click();
   await original.getByText('20 件 / 20 件 / 0 件',{exact:true}).waitFor();
   await split.getByText('20 件 / 20 件 / 0 件',{exact:true}).waitFor();
   expect((await production.receiptSummary(f.root,productionId,null)).shipment?.receipts.map(r=>r.receiptId).sort()).toEqual([blue.value.receiptId,originalReceipt].sort());
   expect((await production.receiptSummary(f.root,productionId,factoryDecisionId)).shipment?.receipts.map(r=>r.receiptId)).toEqual([receiptId]);
   const final=await closure.read(f.root,o.id);
   expect(final.collection).toMatchObject({expected:100,received:50,remaining:50});
   expect(final.quality.find(r=>r.receiptId===receiptId)).toMatchObject({inspected:true,qualifiedQuantity:20,supplierName:'TEST split after dispatch'});
   expect(final.quality.find(r=>r.receiptId===originalReceipt)).toMatchObject({inspected:false,quantity:20,supplierName:'TEST anchor factory'});
   const exporter=await open(ids.push(receivingBatchId)-1,'root',1440);
   try{
    const workbook=await exporter.page.request.get(base+'/api/receiving/board/export?q='+encodeURIComponent(style));
    expect(workbook.status()).toBe(200);
    const {readSheet}=await import('read-excel-file/node');
    const details=await readSheet(await workbook.body(),'收货明细');
    expect(details.slice(3).map(row=>[row[2],row[4],row.at(-1)])).toEqual([
     ['其他工厂',20,'TEST anchor factory'],['首次收货',20,'TEST split after dispatch'],
    ]);
   }finally{await exporter.context.close();}
   const settlements=await f.db.query('SELECT quantity,total_amount FROM sourcing_execution_settlements($1) ORDER BY decision_version',[o.caseId]);
   expect(settlements.rows.map(row=>[Number(row.quantity),Number(row.total_amount)])).toEqual([[80,400],[20,120]]);
  }finally{await context.close();}
 });
 it("requires a warehouse role for a tail supervisor from the order board through receipt and quality",async()=>{
  const role="tail-supervisor",userId=f.people[role]!.actorId;
  const {context,page}=await open(0,role);
  try{
   expect(await page.getByRole("link",{name:"＋ 仓库收货",exact:true}).count()).toBe(0);
   expect(await page.getByRole("link",{name:"待收货",exact:true}).count()).toBe(0);
   for(const path of ["receiving/pending","receiving/cutting-options","production-closure/expected-receipts",
    "production-closure/expected-receipts?cuttingOrderId="+randomUUID()]){
    expect((await page.request.get(base+"/api/"+path)).status()).toBe(403);
   }
  }finally{await context.close();}
  const admin={...f.root,authorizationCapability:"access:admin",requestId:randomUUID()};
  await f.access.assignRole(admin,{userId,roleCode:"warehouse_receiver",reason:"TEST dual role"});
  const assignment=(await f.db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='warehouse_receiver' AND revoked_at IS NULL",[userId])).rows[0].assignment_id;
  try{
   await loginTail();
   await receivePending(false,role,true);
   await receivePending(false,role);
  }finally{
   await f.access.revokeRole({...admin,requestId:randomUUID()},assignment,"TEST end dual role");
  }
  const stale=await browser.newContext();
  try{
   await stale.addCookies([{name:"dx_rework_session",value:tokens.get(role)!,url:base}]);
   // This session still has tail duties. Only warehouse actions are forbidden.
   expect((await stale.request.get(base+"/api/receiving/pending")).status()).toBe(403);
   const me=await stale.request.get(base+"/api/auth/me");
   expect((await me.json()).user.businessRoles).toEqual(["tail_supervisor"]);
  }finally{await stale.close();}
  await loginTail();
 });
 it('does not grant warehouse creation to an isolated packing worker',async()=>{
  const role='tail-supervisor',userId=f.people[role]!.actorId;
  const admin={...f.root,authorizationCapability:"access:admin",requestId:randomUUID()};
  const assignment=async(code:string)=>(await f.db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code=$2 AND revoked_at IS NULL",[userId,code])).rows[0].assignment_id;
  await f.access.assignRole(admin,{userId,roleCode:'packing_worker',reason:'TEST isolated packing'});
  try{
   await f.access.revokeRole({...admin,requestId:randomUUID()},await assignment('tail_supervisor'),'TEST isolate packing role');
   await loginTail();
   const {context,page}=await open(0,role);
   try {
    expect((await (await page.request.get(base+'/api/auth/me')).json()).user.businessRoles).toEqual(['packing_worker']);
    expect(await page.getByRole('link',{name:'＋ 仓库收货',exact:true}).count()).toBe(0);
    expect((await page.request.get(base+'/api/receiving/pending')).status()).toBe(403);
    const attempt=await page.request.post(base+'/api/receiving/receipts',{headers:{'idempotency-key':randomUUID()},data:{
      styleNo:'TEST-packing-denied',documentQuantity:10,deliveryNoteBasis:'including_defects',goodQuantity:9,defectiveQuantity:1,wasteQuantity:0}});
    expect(attempt.status(),await attempt.text()).toBe(403);
   }finally{await context.close();}
  }finally{
   await f.access.assignRole({...admin,requestId:randomUUID()},{userId,roleCode:'tail_supervisor',reason:'TEST restore original role'});
   await f.access.revokeRole({...admin,requestId:randomUUID()},await assignment('packing_worker'),'TEST end packing role');
   await loginTail();
  }
 });
 it('opens the actual pending factory scope and receives against the pinned original picking identity as warehouse',()=>receivePending(true));
 it('receives two warehouse lots without a factory shipment or completion record',()=>receivePending(false));
 it('records explicit receipt allocations in the original warehouse packing dialog and restores them for Root review at desktop and narrow widths',async()=>{
  const receiving=new ReceivingService(f.db,undefined,undefined,undefined,{allowLegacyStyleInput:true}),warehouse={...f.people.warehouse!,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
  await receiving.createRepeated(warehouse,{receivingBatchId:ids[3]!,source:'jiashun',actualQuantity:1,defectiveQuantity:0},randomUUID());
  const reader=await open(3,'warehouse',390);
  try{expect(await reader.page.getByRole('button',{name:'录入',exact:true}).count()).toBe(0);}finally{await reader.context.close();}
  const tab=await open(3,'tail-supervisor',390);
  try{
   const {page}=tab;await page.getByRole('button',{name:'录入',exact:true}).click();const dialog=page.getByRole('dialog');
   await dialog.getByLabel('当前累计已装箱数量',{exact:true}).fill('10');
   await dialog.getByText('只记录总量，无法确定各批完成时间。',{exact:true}).waitFor();
   await dialog.getByRole('checkbox',{name:'明确本次累计装箱对应的收货批次',exact:true}).check();
   await dialog.getByText('各批数量加起来要等于累计装箱数。原记录会自动带入。',{exact:true}).waitFor();
   expect(await dialog.getByText('只记录总量，无法确定各批完成时间。',{exact:true}).count()).toBe(0);
   await dialog.getByLabel('第1笔装箱数量',{exact:true}).fill('9');await dialog.getByLabel('第2笔装箱数量',{exact:true}).fill('1');
   for(const n of [1,2])await dialog.getByLabel(`第${n}笔装箱时间`,{exact:true}).selectOption('same');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   const toggle=dialog.getByRole('checkbox',{name:'明确本次累计装箱对应的收货批次',exact:true});const box=await toggle.boundingBox();expect(box!.width).toBeLessThanOrEqual(20);
   await page.screenshot({path:join(evidence,'native-packing-receipt-allocation-dialog-390.png'),fullPage:true});
   const saved=page.waitForResponse(response=>response.url().endsWith('/packing-revisions')&&response.request().method()==='POST');
   await dialog.getByRole('button',{name:'保存',exact:true}).click();expect((await saved).status()).toBe(201);await dialog.waitFor({state:'hidden'});
   const facts=(await f.db.query("SELECT event.after_state FROM receiving_packing_revisions revision JOIN operation_events event ON event.event_id=revision.operation_event_id WHERE revision.receiving_batch_id=$1 ORDER BY revision.created_at DESC LIMIT 1",[ids[3]])).rows[0]!.after_state;
   expect(facts.packingAllocations).toHaveLength(2);expect(facts.packingAllocations.reduce((sum:number,row:{quantity:number})=>sum+row.quantity,0)).toBe(10);
   expect(facts.packingAllocations.every((row:{actualTime:unknown})=>JSON.stringify(row.actualTime)===JSON.stringify(facts.packingActualTime))).toBe(true);
   await page.screenshot({path:join(evidence,'native-packing-receipt-allocation-390.png'),fullPage:true});
  }finally{await tab.context.close();}
  const review=await open(3,'root',1165);try{
   await review.page.locator('.order-board-packing-button').filter({hasText:'修改'}).click();const dialog=review.page.getByRole('dialog');
   expect(await dialog.getByRole('checkbox',{name:'明确本次累计装箱对应的收货批次',exact:true}).isChecked()).toBe(true);
   expect(await dialog.getByLabel('第1笔装箱数量',{exact:true}).inputValue()).toBe('9');expect(await dialog.getByLabel('第2笔装箱数量',{exact:true}).inputValue()).toBe('1');
   expect(await dialog.getByLabel('第1笔装箱时间',{exact:true}).inputValue()).toBe('instant');
   expect(await dialog.getByLabel('第1笔实际装箱时间（北京时间）',{exact:true}).inputValue()).not.toBe('');
   expect(await review.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);await review.page.screenshot({path:join(evidence,'native-packing-receipt-allocation-1165.png'),fullPage:true});
  }finally{await review.context.close();}
 });
});
