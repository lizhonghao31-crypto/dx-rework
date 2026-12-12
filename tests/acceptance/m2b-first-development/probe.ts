import {FirstInstructionDraftService} from "../../../apps/api/src/production-platform/first-instruction-draft.ts";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {pathToFileURL} from "node:url";
import {verifyC1ReviewScope} from "./c1-review-scope.ts";
import {join} from "node:path";
import { createHmac, randomUUID, randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import pg from "pg";
import {AttachmentService} from "../../../apps/api/src/tools/attachments.ts";
import {SourcingProductionService} from "../../../apps/api/src/sourcing/sourcing-production-service.ts";
import {RootAuthority} from "../../../apps/api/src/access/root-authority.ts";
import {SourcingService} from "../../../apps/api/src/sourcing/sourcing-service.ts";
import type * as SourcingAnalysisModule from "../../../apps/api/src/sourcing/sourcing-analysis.ts";
import {SourcingContractService} from "../../../apps/api/src/sourcing/sourcing-contract-service.ts";
import {SourcingContractReturnService} from "../../../apps/api/src/sourcing/sourcing-contract-return-service.ts";
import {ExportJobService} from "../../../apps/api/src/tools/exports.ts";
import {CuttingService} from "../../../apps/api/src/cutting/cutting-source-service.ts";
import {FormalOrderService} from "../../../apps/api/src/production-platform/formal-order-service.ts";
import {FormalCommercialService} from "../../../apps/api/src/production-platform/formal-commercial-service.ts";
import {readC1SourcingBasis,validateC1SourcingSubmission} from "../../../apps/api/src/production-platform/c1-sourcing-basis.ts";
import {FirstDevelopmentPaper} from "../../../apps/api/src/production-platform/first-development-paper.ts";
import {loopbackPaperStorage} from "./first-design-loopback-storage.ts";
import { loadConfig } from "@dx-rework/config";
import { buildApp } from "../../../apps/api/src/app.ts";
import { PostgresAuthStore } from "../../../apps/api/src/auth/postgres-store.ts";
import {AcceptanceDingTalkProvider} from "../../../apps/api/src/auth/acceptance-provider.ts";
import { AuthService } from "../../../apps/api/src/auth/service.ts";
import { AccessMasterDataService } from "../../../apps/api/src/access/service.ts";
import {FirstDevelopmentSettings} from "../../../apps/api/src/production-platform/first-development-settings.ts";
import { FirstDevelopmentReservation } from "../../../apps/api/src/production-platform/first-development-reservation.ts";
import { FirstDevelopmentDraftRepository } from "../../../apps/api/src/production-platform/first-development-draft-repository.ts";
import {PatternRoomPriceService} from "../../../apps/api/src/pattern-room/price-service.ts";
import {PatternRoomOrderService} from "../../../apps/api/src/pattern-room/order-service.ts";
import {TodoProjectionService} from "../../../apps/api/src/todos/projection-service.ts";
import {FirstDevelopmentClerk} from "../../../apps/api/src/production-platform/first-development-clerk.ts";
import {FirstDevelopmentTodoProvider} from "../../../apps/api/src/production-platform/first-development-todos.ts";
import {TodoService} from "../../../apps/api/src/todos/service.ts";
import {currentFirstDevelopmentCompanyStandard} from "../../../apps/api/src/production-platform/first-development-order-time.ts";
import type { FastifyInstance } from "fastify";
import { CreateSupplierSchema } from "@dx-rework/contracts";
import {OperationEventRepository} from "../../../apps/api/src/tools/repositories.ts";

const port=Number(process.env.M2B_SOURCE_PG_PORT);
assert.ok(Number.isInteger(port)&&port>=45000&&port<59000);
const dbName="m2b_review_browser_test";
const dsn=process.env.TEST_DATABASE_URL??"";
assert.equal(new URL(dsn).hostname,"127.0.0.1");
assert.equal(new URL(dsn).port,String(port));
const db=new pg.Pool({connectionString:dsn,max:6});
const row=async(sql:string,args:unknown[]=[])=>(await db.query(sql,args)).rows[0];
const corp="M2B-FORMAL-SOURCE-LOCAL-ONLY";
const secret=randomBytes(32).toString("hex");
const origin="http://127.0.0.1:"+process.env.M2B_LOCAL_WEB_PORT;
const base="/digital-production/sources/numbered-drafts";
// C1 basis mode first runs the exact same original formal-budget browser flow.
const c1StopReplay=process.env.M2B_VERIFY_C1_STOP_REPLAY==="1";
const c1Write=c1StopReplay||process.env.M2B_VERIFY_C1_WRITE==="1";
const c1Basis=process.env.M2B_VERIFY_C1_BASIS==="1";
const c1CuttingGuard=process.env.M2B_VERIFY_C1_CUTTING_GUARD==="1";
const c1ReviewScope=process.env.M2B_VERIFY_C1_REVIEW_SCOPE==="1";
const c1Review2=process.env.M2B_VERIFY_C1_REVIEW2==="1";
assert.ok(!c1Review2||c1ReviewScope);
assert.ok(!c1ReviewScope||(c1Write&&!c1StopReplay&&!c1CuttingGuard&&!c1Basis));
assert.ok(!c1CuttingGuard||(c1Write&&!c1StopReplay&&!c1Basis));
assert.ok(!c1Write||!c1Basis);
const formal=process.env.M2B_BROWSER_CASE==="formal-budget";
assert.ok((!c1Basis&&!c1StopReplay)||formal);
const names=["root","designer","other","worker","clerk","supervisor","cutter","manager","noRole","ie","merch","owner","bulkCutter","finance","otherMerch",...(c1ReviewScope?["financeRead","financeDirector"] as const:[])] as const;
const ids=Object.fromEntries(names.map(n=>[n,randomUUID()])) as Record<typeof names[number],string>;
const tokens=new Map<typeof names[number],string>();
const apps:FastifyInstance[]=[];
let storage:Awaited<ReturnType<typeof loopbackPaperStorage>>|undefined;
const evidence:Record<string,unknown>={};
const code=(x:unknown,value:string)=>(x as {code?:string}).code===value;
try{
  const env=await row(`SELECT inet_server_addr()='127.0.0.1'::inet loopback, current_database() db,current_user,
    current_setting('server_version') version,r.rolsuper,r.rolbypassrls,
    shobj_description(d.oid,'pg_database') marker FROM pg_roles r,pg_database d
    WHERE r.rolname=current_user AND d.datname=current_database()`);
  assert.deepEqual(env,{loopback:true,db:dbName,current_user:"m2b_source_app",version:"16.13",rolsuper:false,rolbypassrls:false,marker:"dx-rework-isolated-test-v1"});
  evidence.database=env;
  assert.equal((await row("SELECT count(*)::int n FROM schema_migrations")).n,254);
  assert.equal((await row("SELECT count(*)::int n FROM digital_instruction_documents")).n,0);
  assert.equal((await row("SELECT count(*)::int n FROM digital_production_sources")).n,0);
  assert.equal((await row("SELECT count(*)::int n FROM digital_production_customers")).n,0);
  const namesNoWrites=await db.query(`SELECT relname,
      has_table_privilege('m2b_no_access',oid,'SELECT') public_read,
      has_table_privilege('m2b_no_access',oid,'INSERT') public_write
    FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[])
    ORDER BY relname`,[["digital_production_sources","digital_production_commands","digital_development_documents",
      "digital_development_pattern_links","digital_development_attachment_bindings","digital_development_first_publications","digital_instruction_documents"]]);
  assert.equal(namesNoWrites.rows.length,7);
  assert.ok(namesNoWrites.rows.every(r=>r.public_read===false&&r.public_write===false));
  evidence.acl=namesNoWrites.rows;
  for (const name of names) {
    await db.query("INSERT INTO app_users(id,display_name,enabled) VALUES($1,$2,true)",[ids[name],`合成${name}`]);
    await db.query(`INSERT INTO identity_mappings(id,user_id,provider,corp_id,provider_user_id,union_id,active,employed,last_verified_at)
      VALUES(gen_random_uuid(),$1,'dingtalk',$2,$3,$4,true,true,now())`,[ids[name],corp,`uat-${name}`,`uat-union-${name}`]);
    const token=randomUUID(); tokens.set(name,token);
    await db.query(`INSERT INTO auth_sessions(id,user_id,token_hash,expires_at)
      VALUES(gen_random_uuid(),$1,$2,now()+interval '30 minutes')`,[ids[name],createHmac("sha256",secret).update(token).digest("hex")]);
  }
  await db.query("INSERT INTO access_security_policy(policy_key,dingtalk_corp_id) VALUES('primary',$1)",[corp]);
  await db.query("INSERT INTO owner_bootstrap_consumptions(singleton,user_id,provider_user_id,corp_id) VALUES(true,$1,'uat-root',$2)",[ids.root,corp]);
  const root={actorId:ids.root,actorRoles:["root_superuser"],authorizationCapability:"access:roles:write",requestId:randomUUID()};
  const grants=new AccessMasterDataService(db,corp,undefined,true);
  await grants.assignRole(root,{userId:ids.designer,roleCode:"sample_designer",reason:"isolated native role fixture"});
  await grants.assignRole(root,{userId:ids.other,roleCode:"sample_designer",reason:"isolated native role fixture"});
  await grants.assignRole(root,{userId:ids.worker,roleCode:"pattern_room_worker",reason:"isolated native role fixture"});
  await grants.assignRole(root,{userId:ids.clerk,roleCode:"development_clerk",reason:"isolated first publication native clerk"});
  await grants.assignRole(root,{userId:ids.supervisor,roleCode:"pattern_room_supervisor",reason:"isolated native board initial dispatch"});
  await grants.assignRole(root,{userId:ids.cutter,roleCode:"pattern_room_worker",reason:"isolated original fixed first cutter"});
  await grants.assignRole(root,{userId:ids.manager,roleCode:"production_management",reason:"isolated original approval role"});
  if(formal){
    await grants.assignRole(root,{userId:ids.ie,roleCode:"ie_reviewer",reason:"isolated original formal IE"});
    await grants.assignRole(root,{userId:ids.merch,roleCode:"order_merchandiser",reason:"isolated original formal primary merchandiser"});
  }
  if(c1ReviewScope){
    await grants.assignRole(root,{userId:ids.financeRead,roleCode:"finance_read",reason:"isolated C1 finance read parity"});
    await grants.assignRole(root,{userId:ids.financeDirector,roleCode:"finance_director",reason:"isolated C1 director comparison"});
  }
  if(c1Write) {
    const seed=await db.connect();
    try {
      await seed.query("BEGIN");
      await seed.query(`SELECT set_config('dx_rework.owner_bootstrap_enabled','true',true),
        set_config('dx_rework.owner_bootstrap_event_id',$1,true),set_config('dx_rework.owner_bootstrap_request_id',$2,true)`,[randomUUID(),randomUUID()]);
      await seed.query(`INSERT INTO user_role_assignments(assignment_id,user_id,role_code,granted_by,grant_reason)
        VALUES($1,$2,'owner_group',$2,'isolated owner bootstrap fixture')`,[randomUUID(),ids.root]);
      await seed.query("COMMIT");
    }catch(error){await seed.query("ROLLBACK");throw error;}finally{seed.release();}
    await grants.assignRole({...root,actorRoles:["root_superuser","owner_group"]},{userId:ids.owner,roleCode:"owner_group",reason:"isolated original owner approval"});
    await grants.assignRole(root,{userId:ids.bulkCutter,roleCode:"cutting_supervisor",reason:"isolated original cutting role"});
    await grants.assignRole(root,{userId:ids.finance,roleCode:"factory_payables",reason:"isolated original finance role"});
    await grants.assignRole(root,{userId:ids.otherMerch,roleCode:"order_merchandiser",reason:"isolated other buyer merch"});
    await grants.createSupplier({...root,authorizationCapability:"supplier_profile:write"},CreateSupplierSchema.parse({
      supplierCode:"C1-PILOT-LAB",supplierName:"合成C1加工厂",supplierType:"factory",active:true,notes:"",
      supportedCrafts:["车缝"],dailyCapacity:100,address:"合成地址",contractEntityName:"合成C1加工厂",
      partyBRepresentative:"合成签字人",payeeName:"合成收款",bankAccount:"622202",bankName:"合成银行",changeReason:"isolated C1 proof",
    }));
  }
  const labSecret=randomBytes(32).toString("hex");
  const auth=new AuthService(new AcceptanceDingTalkProvider(db,corp,labSecret),
    new PostgresAuthStore(db,corp,"uat-root"),corp,30*60_000,secret);
  const config=loadConfig({NODE_ENV:"test",DATABASE_URL:dsn,DINGTALK_CORP_ID:corp,DINGTALK_H5_APP_KEY:"local",DINGTALK_H5_APP_SECRET:"local",
   DINGTALK_WEB_CLIENT_ID:"local",DINGTALK_WEB_CLIENT_SECRET:"local",DINGTALK_QR_REDIRECT_URI:`${origin}/auth/qr/relay`,SESSION_SECRET:secret});
  const dependencies={config,auth,checkDatabase:async()=>{await db.query("SELECT 1");},getAppliedSchemaHistory:async()=>(await db.query("SELECT version,checksum FROM schema_migrations ORDER BY version")).rows};
  const todoService=new TodoService(db);
  const ordinaryTodo={service:todoService,authenticate:(token:string|undefined)=>auth.authenticate(token)};
  const off=buildApp({...dependencies,todos:ordinaryTodo});
  const nativeTasks=new FirstDevelopmentTodoProvider(db);
  const digitalTodo={...ordinaryTodo,service:new TodoService(db,undefined,undefined,undefined,nativeTasks)};
  apps.push(off);
  let mode:"accepting"|"stopped"="accepting";
  const source=new FirstDevelopmentReservation(db,{
    async mode(){return mode;},
    // This test exercises the no-company-standard case only. Do not use this
    // as evidence of new company time activation or as an application default.
    async acceptsNewOrderTime(client){return Boolean(await currentFirstDevelopmentCompanyStandard(client));},
  },()=>new Date("2027-01-09T15:30:00.000Z"),{patternOrders:new PatternRoomOrderService(db,new TodoProjectionService(todoService),{ordersEnabled:true})});
  assert.match(process.env.M2B_PRIVATE_OBJECT_DIR??"",/^\/tmp\/m2bsource\.[0-9A-Za-z]+\/objects$/);
  storage=await loopbackPaperStorage(process.env.M2B_PRIVATE_OBJECT_DIR!,origin);
  const files=new AttachmentService(db,storage.store,{prefix:"m2b-local-only",ttlSeconds:120,maxUploadBytes:256*1024});
  const formalClock=()=>new Date("2027-01-09T17:00:00.000Z");
  const projection=new TodoProjectionService(todoService);
  const contracts=new SourcingContractService(db,files,undefined,undefined,projection);
  const sourcing=new SourcingService(db,undefined,undefined,projection,contracts,undefined,c1Write);
  const rootAuthority=new RootAuthority(db,corp,"uat-root");
  const c1Runtime=c1Write?{
    access:{authenticate:ordinaryTodo.authenticate,service:grants,root:rootAuthority},
    sourcing:{service:sourcing,authenticate:ordinaryTodo.authenticate,contracts,contractReturns:new SourcingContractReturnService(db),production:new SourcingProductionService(db),root:rootAuthority},
    cutting:{service:new CuttingService(db),authenticate:ordinaryTodo.authenticate,attachments:files,root:rootAuthority},
    tools:{authenticate:ordinaryTodo.authenticate,attachments:files,exports:new ExportJobService(db),
      canDownloadBoundAttachment:async(actor:Parameters<NonNullable<NonNullable<Parameters<typeof buildApp>[0]["tools"]>["canDownloadBoundAttachment"]>>[0],binding:Parameters<NonNullable<NonNullable<Parameters<typeof buildApp>[0]["tools"]>["canDownloadBoundAttachment"]>>[1])=>
        sourcing.canDownloadScopedAttachment({actorId:actor.actorId,actorRoles:actor.actorRoles,requestId:randomUUID(),
          authorizationCapability:"sourcing:view",authorizationCapabilities:actor.capabilities},binding)},
  }:{};

  const on=buildApp({...dependencies,...c1Runtime,todos:digitalTodo,patternRoomPrices:{service:new PatternRoomPriceService(db),authenticate:ordinaryTodo.authenticate},firstDevelopmentReservation:{...(formal?{formal:{orders:new FormalOrderService(db,formalClock),commercial:new FormalCommercialService(db,formalClock,c1Write),instruction:new FirstInstructionDraftService(db)}}:{}),get mode(){return mode;},service:source,settings:new FirstDevelopmentSettings(db),nativeTasks,attachments:files,paper:new FirstDevelopmentPaper(db,()=>new Date("2027-01-09T16:30:00.000Z")),clerk:new FirstDevelopmentClerk(db,()=>new Date("2027-01-09T16:00:00.000Z")),authenticate:(token:string|undefined)=>auth.authenticate(token)}});
  apps.push(on);
  if(c1Write) on.post<{Body:{orderId:string;edit:boolean}}>("/c1-isolated-fixture/basis",async req=>{
    assert.equal((await auth.authenticate(req.headers.cookie?.match(/dx_rework_session=([^;]+)/)?.[1])).id,ids.merch);
    const result=await db.query(`UPDATE digital_budget_documents d
      SET document=CASE WHEN $2::boolean THEN jsonb_set(v.document,'{outsourcingUnitPrice}',to_jsonb('12.6'::text)) ELSE v.document END
      FROM digital_budget_versions v WHERE d.production_order_id=$1 AND v.production_order_id=d.production_order_id AND v.version=d.version`,
      [req.body.orderId,req.body.edit]);
    assert.equal(result.rowCount,1);
    return await row("SELECT (SELECT count(*)::int FROM sourcing_cases) cases,(SELECT count(*)::int FROM sourcing_contract_documents) contracts,(SELECT count(*)::int FROM cutting_orders) cutting,(SELECT count(*)::int FROM message_outbox) queued");
  });


  const input={developmentType:"头版",temporaryStyleNo:"LOCAL-M2B-SOURCE",numbering:{kind:"development",customerCode:null,productGroup:"男装",salesYear:2027,salesSeries:"P02"}};
  const http=async(app:FastifyInstance,name:typeof names[number],method:"GET"|"POST"|"PUT",url:string,key:string,body?:unknown)=>{
    const response=await app.inject({method,url,headers:{cookie:`dx_rework_session=${tokens.get(name)}`,"idempotency-key":key,...(method!=="GET"?{origin}: {})},
      ...(body!==undefined?{payload:body as Record<string,unknown>}: {})});
    return {status:response.statusCode,body:response.json(),cache:response.headers["cache-control"]};
  };
  assert.equal((await http(off,"designer","POST",base,"source-off-key",input)).status,404);
  assert.equal((await http(off,"designer","GET",base+"/receipt","source-off-key")).status,404);
  assert.equal((await http(on,"worker","POST",base,"source-worker-key",input)).status,403);
  assert.equal((await http(on,"designer","POST",base,"source-foreign-kind",{...input,numbering:{...input.numbering,kind:"formal"}})).status,403);
  assert.equal((await http(on,"designer","POST",base,"source-invalid-key",{...input,sourceId:randomUUID()})).status,400);
  const both=await Promise.all([http(on,"designer","POST",base,"source-repeated-key",input),http(on,"designer","POST",base,"source-repeated-key",input)]);
  assert.equal(both[0].status,200);
  assert.deepEqual(both[1].body,both[0].body);
  const sourceId=both[0].body.sourceId;
  assert.ok(sourceId);
  assert.equal(both[0].body.orderNumber,null);
  const own=await http(on,"designer","GET",base+"/receipt","source-repeated-key");
  const other=await http(on,"other","GET",base+"/receipt","source-repeated-key");
  assert.deepEqual(own.body,{sourceId,orderNumber:null});
  assert.deepEqual(other.body,{sourceId:null,orderNumber:null});
  assert.equal(own.cache,"private, no-store");
  assert.equal((await http(on,"designer","POST",base,"source-repeated-key",{...input,temporaryStyleNo:"modified payload"})).status,409);
  mode="stopped";
  const stopped=await http(on,"designer","POST",base,"source-stopped-key",input);
  assert.equal(stopped.status,409);
  assert.equal(stopped.body.error.code,"DEVELOPMENT_INTAKE_STOPPED");
  assert.deepEqual((await http(on,"designer","POST",base,"source-repeated-key",input)).body,both[0].body);
  const before=await row(`SELECT s.created_by,s.design_style_no,l.is_draft,l.first_event_id,
   (SELECT count(*)::int FROM digital_production_sources) sources,
   (SELECT count(*)::int FROM digital_production_commands) receipts,
   (SELECT count(*)::int FROM audit_events WHERE action='digital_source_draft_reserved' AND entity_id=s.source_id::text) audit,
   (SELECT count(*)::int FROM digital_order_number_claims) claims,
   (SELECT count(*)::int FROM digital_production_tasks) tasks,
   (SELECT count(*)::int FROM digital_development_pattern_links) links
   FROM digital_production_sources s JOIN digital_development_source_lifecycle l USING(source_id) WHERE s.source_id=$1`,[sourceId]);
  assert.deepEqual(before,{created_by:ids.designer,design_style_no:null,is_draft:true,first_event_id:null,sources:1,receipts:1,audit:1,claims:0,tasks:0,links:0});
  evidence.sourceReceipt={off:[404,404],roles:[403,403],unexpectedInput:400,bothSame:true,otherHidden:true,changedPayload:409,stoppedNew:409,replayedWhileStopped:true,...before};

  // Exercise the formal migration's commit constraint with a deliberate broken
  // SQL transaction, not an invented business publication endpoint.
  const ownFile="90df0000-0000-4000-8000-000000000001";
  const foreignFile="90df0000-0000-4000-8000-000000000002";
  for (const [id,u] of [[ownFile,ids.designer],[foreignFile,ids.other]]) {
    await db.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at)
      VALUES($1,$2,'scope.png','image/png',1,repeat('1',64),$3,'ready',CURRENT_TIMESTAMP)`,[id,`isolated/scope/${id}`,u]);
  }
  const designer={actorId:ids.designer,actorRoles:["sample_designer"],authorizationCapability:"pattern_room:orders:create",requestId:randomUUID()};
  const provided={customerOrderDraft:{order:{customerCode:"",designStyleNo:""}},files:[{attachmentId:ownFile,kind:"款图"}]};
  const withDraft=async(actor:typeof designer,version:number,document:typeof provided)=>{
    const c=await db.connect();
    try {
      await c.query("BEGIN");
      const saved=await new FirstDevelopmentDraftRepository(c).saveValidated(actor,sourceId,version,document);
      await c.query("COMMIT");
      return saved;
    } catch(error) {await c.query("ROLLBACK");throw error;}
    finally {c.release();}
  };
  await assert.rejects(()=>withDraft(designer,0,{...provided,files:[...provided.files,{attachmentId:foreignFile,kind:"款图"}]}),
    error=>code(error,"FORBIDDEN"));
  const rejected=await row(`SELECT (SELECT count(*)::int FROM digital_development_documents) drafts,
    (SELECT count(*)::int FROM digital_development_attachment_bindings) files,
    (SELECT entity_type FROM attachments WHERE attachment_id=$1) first_attachment_entity`,[ownFile]);
  assert.deepEqual(rejected,{drafts:0,files:0,first_attachment_entity:null});
  await assert.rejects(()=>withDraft({...designer,actorId:ids.other},0,provided),error=>code(error,"NOT_FOUND"));
  const approved=await withDraft(designer,0,provided);
  assert.deepEqual(approved,{version:1,status:"draft",document:provided});
  await assert.rejects(()=>withDraft(designer,0,provided),error=>code(error,"DEVELOPMENT_CONFLICT"));
  const saved=await row(`SELECT d.version,d.status,a.entity_id,a.entity_type,b.bound_by,
    (SELECT count(*)::int FROM digital_development_attachment_bindings) file_count
    FROM digital_development_documents d JOIN digital_development_attachment_bindings b USING(source_id)
    JOIN attachments a USING(attachment_id) WHERE d.source_id=$1`,[sourceId]);
  assert.deepEqual(saved,{version:1,status:"draft",entity_id:sourceId,entity_type:"digital_development",bound_by:ids.designer,file_count:1});
  evidence.draftStorage={saved,stale:409,crossOwner:404,foreignFile:403,noPartialRows:rejected,httpSaveMounted:false};
  console.log("M2B_FORMAL_SOURCE_DRAFT_STORAGE_REAL_PG_PASS");
  const client=await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO digital_design_code_registry(code_key,source_id,code,created_by) VALUES('devmtst2027p02-001',$1,'DEVMTST2027P02-001',$2)",[sourceId,ids.designer]);
    await client.query("INSERT INTO digital_order_number_claims(code_key,source_id) VALUES('devmtst2027p02-001',$1)",[sourceId]);
    await client.query("UPDATE digital_production_sources SET design_style_no='DEVMTST2027P02-001' WHERE source_id=$1",[sourceId]);
    assert.equal((await client.query("SELECT design_style_no FROM digital_production_sources WHERE source_id=$1",[sourceId])).rows[0].design_style_no,"DEVMTST2027P02-001");
    await assert.rejects(()=>client.query("COMMIT"),error=>code(error,"23514")&&String(error).includes("original board must commit"));
  } finally { await client.query("ROLLBACK"); client.release(); }
  const after=await row(`SELECT design_style_no,
    (SELECT count(*)::int FROM digital_order_number_claims) claims,
    (SELECT count(*)::int FROM digital_design_code_registry) codes,
    (SELECT count(*)::int FROM digital_development_first_publications) publications,
    (SELECT count(*)::int FROM digital_development_pattern_links) links FROM digital_production_sources WHERE source_id=$1`,[sourceId]);
  assert.deepEqual(after,{design_style_no:null,claims:0,codes:0,publications:0,links:0});
  evidence.partialNumberCommitRejected=after;
  const boxPath="/digital-production/sources/drafts";
  const box=async(name:typeof names[number],kind:"drafts"|"followup",extra="")=>{
    const response=await http(on,name,"GET",`${boxPath}?bucket=${kind}${extra}`,"native-draft-box");
    assert.equal(response.status,200,response.body);
    assert.equal(response.cache,"private, no-store");
    return response.body;
  };
  assert.equal((await http(off,"designer","GET",boxPath,"native-draft-box-off")).status,404);
  assert.equal((await http(on,"worker","GET",boxPath,"native-draft-box-role")).status,403);
  const dormantBefore=await box("designer","drafts");
  assert.equal(dormantBefore.total,1);
  assert.equal(dormantBefore.items[0].sourceId,sourceId);
  assert.equal(dormantBefore.items[0].approvalState,null);
  assert.equal(dormantBefore.items[0].canDiscard,true);
  assert.equal((await box("other","drafts")).total,0);
  assert.equal((await box("designer","drafts","&search=%25")).total,0);
  assert.deepEqual(await box("designer","drafts","&view=count"),{items:[],page:1,total:1,hasNext:false});
  assert.equal((await box("designer","followup")).total,0);
  const requestId=randomUUID(), operation={kind:"development_publish",sourceId,input:{expectedVersion:1}};
  const requestSql=`INSERT INTO digital_order_time_requests(request_id,source_id,state,requested_by,designer_id,
    operation_json,company_snapshot,submitted_versions,submitted_fingerprint,reason)
    VALUES($1,$2,'pending',$3,$4,$5,'{}','{}',repeat('2',64),'local isolated approval fixture')`;
  await assert.rejects(()=>db.query(requestSql,[requestId,sourceId,ids.designer,ids.other,JSON.stringify(operation)]),error=>code(error,"23503"));
  await assert.rejects(()=>db.query(requestSql,[requestId,sourceId,ids.designer,ids.designer,JSON.stringify({...operation,sourceId:randomUUID()})]),
    error=>code(error,"23514"));
  await db.query(requestSql,[requestId,sourceId,ids.designer,ids.designer,JSON.stringify(operation)]);
  await assert.rejects(()=>db.query(requestSql,[randomUUID(),sourceId,ids.designer,ids.designer,JSON.stringify(operation)]),
    error=>code(error,"23505"));
  const selectedAfter=await box("designer","followup");
  assert.equal(selectedAfter.total,1);
  assert.equal((await box("designer","drafts")).total,0);
  assert.equal((await box("other","followup")).total,0);
  assert.deepEqual({id:selectedAfter.items[0].approvalRequestId,version:selectedAfter.items[0].approvalVersion,
    state:selectedAfter.items[0].approvalState,discard:selectedAfter.items[0].canDiscard,reason:selectedAfter.items[0].approvalReturnReason},
    {id:requestId,version:1,state:"pending",discard:false,reason:null});
  // These state changes are isolated fixture writes, never an enabled approval
  // mutation endpoint. Each read must use its original approval state/token.
  await db.query("UPDATE digital_order_time_requests SET state='needs_designer',version=2,updated_at=CURRENT_TIMESTAMP WHERE request_id=$1",[requestId]);
  const assigned=(await box("designer","followup")).items[0];
  assert.equal(assigned.approvalState,"needs_designer");
  assert.equal(assigned.approvalVersion,2);
  assert.equal(assigned.canDiscard,false);
  await db.query("UPDATE digital_order_time_requests SET state='returned',version=3,return_reason='合成退回原因',updated_at=CURRENT_TIMESTAMP WHERE request_id=$1",[requestId]);
  const returned=(await box("designer","followup")).items[0];
  assert.equal(returned.approvalVersion,3);
  assert.equal(returned.approvalReturnReason,"合成退回原因");
  assert.equal(returned.canDiscard,true);
  const unchanged=await row(`SELECT d.version,d.status,s.design_style_no,(SELECT count(*)::int FROM digital_production_tasks) tasks,
     (SELECT count(*)::int FROM digital_development_pattern_links) links
    FROM digital_development_documents d JOIN digital_production_sources s USING(source_id) WHERE d.source_id=$1`,[sourceId]);
  assert.deepEqual(unchanged,{version:1,status:"draft",design_style_no:null,tasks:0,links:0});
  const audit=randomUUID();
  await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
   VALUES($1,$2,$3,'digital_development_draft_discarded','digital_production',$4,'{"discarded":true}')`,[audit,randomUUID(),ids.designer,sourceId]);
  await db.query("INSERT INTO digital_development_draft_discards(source_id,actor_id,draft_version,audit_event_id) VALUES($1,$2,1,$3)",[sourceId,ids.designer,audit]);
  const hidden=await box("designer","followup");
  assert.equal(hidden.total,0);
  assert.equal((await box("designer","drafts")).total,0);
  assert.equal((await http(on,"designer","GET",base+"/receipt","source-repeated-key")).body.sourceId,null);
  assert.equal((await http(on,"designer","POST",base,"source-repeated-key",input)).status,403);
  await assert.rejects(()=>withDraft(designer,1,provided),error=>code(error,"NOT_FOUND"));
  assert.equal((await row("SELECT count(*)::int n FROM digital_development_documents WHERE source_id=$1",[sourceId])).n,1);
  evidence.draftBox={off:404,wrongRole:403,normal:dormantBefore.total,wrongOwner:0,
    pending:{state:"pending",approvalVersion:1,canDiscard:false},needsDesigner:{state:assigned.approvalState,approvalVersion:assigned.approvalVersion,canDiscard:assigned.canDiscard},
    returned:{state:returned.approvalState,approvalVersion:returned.approvalVersion,canDiscard:returned.canDiscard,reason:returned.approvalReturnReason},
    hiddenAfterTombstone:true,stoppedReceiptDidNotResurrect:true,unchanged};
  console.log("M2B_FORMAL_DRAFT_BOX_NATIVE_ROUTE_PASS");
  await grants.createSupplier(root,CreateSupplierSchema.parse({supplierCode:"M2B-DRAFT-LOCAL",
    supplierType:"fabric",supplierName:"合成春款主布供应商",changeReason:"local-only original supplier contract"}));
  mode="accepting";
  const cat=randomUUID();
  await db.query(`INSERT INTO pattern_room_prices(price_id,code,kind,name,unit,amount,enabled,version,sort_order,updated_by)
    VALUES($1,'M2B-PILOT-FIRST','category','合成首发板房品类','件',7.25,true,1,999,$2)`,[cat,ids.root]);
  await db.query(`INSERT INTO pattern_room_price_history(price_id,version,amount,enabled,reason,changed_by)
    VALUES($1,1,7.25,true,'仅隔离合成的原板房价版本历史',$2)`,[cat,ids.root]);
  let stoppedApiPort:number|undefined;
  if(c1StopReplay) {
    // The real application wiring presents an intake switch set at process start.
    // Use a second, stopped instance against the same isolated database.
    const stopped=new SourcingService(db,undefined,undefined,projection,contracts);
    const stoppedApp=buildApp({...dependencies,...c1Runtime,todos:digitalTodo,sourcing:{...c1Runtime.sourcing!,service:stopped}});
    stoppedApp.get("/c1-isolated-fixture/replay-counts",async req=>{
      assert.equal((await auth.authenticate(req.headers.cookie?.match(/dx_rework_session=([^;]+)/)?.[1])).id,ids.merch);
      return row("SELECT (SELECT count(*)::int FROM sourcing_cases) cases,(SELECT count(*)::int FROM digital_sourcing_budget_bindings) bindings,(SELECT count(*)::int FROM idempotency_records WHERE scope='sourcing.case.create') receipts");
    });
    // Synthetic, audited end-of-test fixture. Narrow the same merchant to
    // read-only, without granting a new role or changing either intake switch.
    stoppedApp.post("/c1-isolated-fixture/replay-read-only",async req=>{
      assert.equal((await auth.authenticate(req.headers.cookie?.match(/dx_rework_session=([^;]+)/)?.[1])).id,ids.root);
      const client=await db.connect();
      try {
        await client.query("BEGIN");
        const bindings={li_zhonghao:ids.owner,wu_yunfeng:ids.merch,li_junyue:ids.root};
        const eventId=await new OperationEventRepository().append(client,
          {actorId:ids.root,actorRoles:["root_superuser"],authorizationCapability:"master_data:manage",requestId:randomUUID()},
          {action:"access.member_module.bind",entityType:"business_module_owner_bindings",entityId:"0915",after:bindings,reason:"isolated same actor replay authorization fixture"});
        for(const [key,id] of Object.entries(bindings))await client.query(
          "INSERT INTO business_module_owner_bindings(member_key,user_id,operation_event_id) VALUES($1,$2,$3)",[key,id,eventId]);
        await client.query("COMMIT");
        return {readOnly:true};
      }catch(error){await client.query("ROLLBACK");throw error;}
      finally{client.release();}
    });
    apps.push(stoppedApp);
    stoppedApiPort=Number(new URL(await stoppedApp.listen({host:"127.0.0.1",port:0})).port);
  }
  const address=await on.listen({host:"127.0.0.1",port:0});
  const payload={apiPort:Number(new URL(address).port),stoppedApiPort,...(c1StopReplay?{root:tokens.get("root")}:{ }),clerk:tokens.get("clerk"),worker:tokens.get("worker"),
    cutter:tokens.get("cutter"),designer:tokens.get("designer"),manager:tokens.get("manager"),noRole:tokens.get("noRole"),other:tokens.get("other"),ie:tokens.get("ie"),merch:tokens.get("merch"),owner:tokens.get("owner"),bulkCutter:tokens.get("bulkCutter"),finance:tokens.get("finance"),otherMerch:tokens.get("otherMerch"),categoryId:cat};
  await new Promise<void>((resolve,reject)=>{
    const browser=spawn("python3",["-B","tests/acceptance/m2b-first-development/browser.py"],{stdio:["pipe","pipe","inherit"]});
    browser.on("error",reject);
    let got="";
    browser.stdout.on("data",part=>{
      got+=String(part);
      const lines=got.split("\n");got=lines.pop()??"";
      for(const line of lines){
        if(line==="M2B_CONTROL_STOP_INTAKE")mode="stopped";
        if(line==="M2B_CONTROL_REOPEN_ISOLATED_NEXT_CASE")mode="accepting";
        if(/^(M2B|C1)_.*_PASS$/.test(line))console.log(line);
      }
    });
    browser.on("exit",(status)=>status===0?resolve():reject(new Error("real origin Chromium exited "+status)));
    browser.stdin.end(JSON.stringify(payload));
  });
  if(c1StopReplay){
    const final=await row(`SELECT (SELECT count(*)::int FROM sourcing_cases) cases,
      (SELECT count(*)::int FROM digital_sourcing_budget_bindings) bindings,
      (SELECT count(*)::int FROM digital_sourcing_po_bindings) po,
      (SELECT count(*)::int FROM idempotency_records WHERE scope='sourcing.case.create' AND status='completed') receipts,
      (SELECT count(*)::int FROM idempotency_records WHERE scope='sourcing.case.create') creation_records,
      (SELECT count(*)::int FROM sourcing_decisions) decisions,
      (SELECT count(*)::int FROM current_sourcing_cases WHERE status='pending_owner_approval') awaiting_owner,
      (SELECT count(*)::int FROM sourcing_approval_snapshots) owner_approvals,
      (SELECT count(*)::int FROM sourcing_contract_documents) contracts,
      (SELECT count(*)::int FROM cutting_orders) cutting,
      (SELECT count(*)::int FROM message_outbox WHERE status<>'pending' OR attempts<>0 OR sent_at IS NOT NULL) notifications_delivered`);
    assert.deepEqual(final,{cases:1,bindings:1,po:2,receipts:1,creation_records:1,decisions:1,awaiting_owner:1,owner_approvals:0,contracts:0,cutting:0,notifications_delivered:0});
    evidence.c1StoppedReplayPg=final;
    console.log("C1_STOPPED_RECEIPT_ONE_BINDING_AND_REAL_NEXT_ROLE_PASS");
  }
  if(c1CuttingGuard){
    const report=JSON.parse(await readFile(join(process.env.M2B_LOCAL_EVIDENCE_DIR!, "browser-evidence.json"),"utf8")).c1CuttingGuard;
    const final=await row(`SELECT
      (SELECT count(*)::int FROM cutting_orders WHERE sourcing_case_id=$1) orders,
      (SELECT count(*)::int FROM cutting_records WHERE cutting_order_id IN (SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1)) actuals,
      (SELECT count(*)::int FROM operation_events WHERE action='cutting.record.create'
        AND entity_id IN (SELECT cutting_order_id::text FROM cutting_orders WHERE sourcing_case_id=$1)) audited,
      (SELECT count(*)::int FROM cutting_records c JOIN attachments a ON a.entity_type='cutting_record' AND a.entity_id=c.cutting_record_id::text
        WHERE c.cutting_order_id IN (SELECT cutting_order_id FROM cutting_orders WHERE sourcing_case_id=$1)) photos,
      (SELECT count(*)::int FROM sourcing_contract_return_submissions WHERE sourcing_case_id=$1) signatures,
      (SELECT count(*)::int FROM receiving_receipts) receipts,
      (SELECT count(*)::int FROM receiving_batches) batches,
      (SELECT count(*)::int FROM idempotency_records WHERE scope='cutting.record.create') record_idempotency,
      to_regclass('digital_instruction_versions') IS NOT NULL AS formal_instruction_table,
      (SELECT count(*)::int FROM message_outbox WHERE status<>'pending' OR attempts<>0 OR sent_at IS NOT NULL) delivered`,
      [report.sourcingCaseId]);
    if(process.env.M2B_VERIFY_C2_INSTRUCTION_DRAFT==="1"){
     const browser=JSON.parse(await readFile(join(process.env.M2B_LOCAL_EVIDENCE_DIR!,"browser-evidence.json"),"utf8")).c2InstructionDraft;
     const state=await row(`SELECT
      (SELECT version FROM digital_instruction_documents WHERE production_order_id=$1) AS version,
      (SELECT document->>'preshrink' FROM digital_instruction_documents WHERE production_order_id=$1) AS preshrink,
      (SELECT count(*)::int FROM audit_events WHERE entity_type='digital_instruction' AND entity_id=$1::text AND action='save') AS saves,
      (SELECT count(*)::int FROM audit_events WHERE entity_type='digital_instruction' AND entity_id=$1::text AND action='publish') AS publications,
      (SELECT count(*)::int FROM digital_production_commands WHERE command='instruction:'||$1::text||':save') AS receipts,
      (SELECT count(*)::int FROM cutting_records) AS cuts`,[browser.orderId]);
     assert.deepEqual(state,{version:1,preshrink:"需要预缩",saves:1,publications:0,receipts:1,cuts:0});
     evidence.c2InstructionDraft={...browser,...state};
    }
    evidence.c1CuttingGuard={...report,...final};
    assert.deepEqual(final,{orders:2,actuals:0,audited:0,photos:0,signatures:1,receipts:0,batches:0,record_idempotency:0,formal_instruction_table:false,delivered:0});
    assert.deepEqual([report.detailCanRecord,report.uploadHttp,report.recordHttp,report.code,report.readbackStatus],
      [false,403,409,"INVALID_STATE_TRANSITION","pending"]);
    console.log("C1_REAL_CUTTING_HANDOFF_READ_ONLY_AND_NO_PG_WRITE_PASS");
  }
  if(c1ReviewScope){
    const report=JSON.parse(await readFile(join(process.env.M2B_LOCAL_EVIDENCE_DIR!,"browser-evidence.json"),"utf8")).c1ReviewFixture;
    const baselinePath=process.env.C1_REVIEW_BASELINE_SERVICE;
    let original:undefined|{app:FastifyInstance;service:SourcingService};
    if(baselinePath){
      assert.ok(baselinePath.startsWith("/workspace/scratch/")&&baselinePath.endsWith("/apps/api/src/sourcing/sourcing-service.ts"));
      const {SourcingService:Previous}=await import(pathToFileURL(baselinePath).href) as {SourcingService:typeof SourcingService};
      const prior=new Previous(db,undefined,undefined,projection,contracts,undefined,true);
      const app=buildApp({...dependencies,...c1Runtime,
        sourcing:{...c1Runtime.sourcing!,service:prior},
        tools:{...c1Runtime.tools!,canDownloadBoundAttachment:async(a,b)=>
          prior.canDownloadScopedAttachment({actorId:a.actorId,actorRoles:a.actorRoles,authorizationCapability:"sourcing:view",
            authorizationCapabilities:a.capabilities,requestId:randomUUID()},b)}});
      apps.push(app);original={app,service:prior};
    }
    const review2Path=process.env.C1_REVIEW2_BASELINE_ROOT;
    let beforeSecondReview;
    if(c1Review2&&review2Path){
      assert.ok(review2Path.startsWith("/workspace/scratch/")&&review2Path.endsWith("/prefixed"));
      const {SourcingService:Previous}=await import(pathToFileURL(join(review2Path,"apps/api/src/sourcing/sourcing-service.ts")).href) as {SourcingService:typeof SourcingService};
      const {readQuoteAnalysis}=await import(
        pathToFileURL(join(review2Path,"apps/api/src/sourcing/sourcing-analysis.ts")).href
      ) as typeof SourcingAnalysisModule;
      beforeSecondReview={service:new Previous(db,undefined,undefined,projection,contracts,undefined,true),readQuoteAnalysis};
    }
    evidence.c1ReviewScope=await verifyC1ReviewScope({db,on,sourcing,http,report,merchId:ids.merch,original,beforeSecondReview});
    console.log("C1_REVIEW1_FINANCE_SCOPE_AND_MANUAL_IDENTITY_REAL_PG_PASS");
  }
  if(!c1StopReplay&&!c1CuttingGuard&&!c1ReviewScope&&process.env.M2B_BROWSER_CASE!=="pagination") {
  const actual=await row(`SELECT s.source_id,s.design_style_no,d.status,d.version,d.document,
    (SELECT count(*)::int FROM digital_development_first_publications WHERE source_id=s.source_id) publications,
    (SELECT count(*)::int FROM digital_order_number_claims WHERE source_id=s.source_id) claims,
    (SELECT count(*)::int FROM digital_order_time_plan_versions WHERE source_id=s.source_id) frozen,
    (SELECT count(*)::int FROM digital_quotation_documents WHERE source_id=s.source_id) quotes,
    (SELECT count(*)::int FROM digital_development_pattern_links WHERE source_id=s.source_id) boards,
    (SELECT count(*)::int FROM digital_development_artifact_versions WHERE source_id=s.source_id AND status='published') artifact,
    (SELECT count(*)::int FROM digital_development_execution_facts WHERE source_id=s.source_id AND kind='纸样完成') paper,
    (SELECT count(*)::int FROM message_outbox) external_outbox,
    (SELECT jsonb_agg(jsonb_build_array(a.task_kind,t.state,a.assignee_id::text) ORDER BY a.task_kind)
       FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id) WHERE a.source_id=s.source_id) tasks,
    (SELECT jsonb_agg(jsonb_build_object('mime',f.mime_type,'size',f.size_bytes::int,'hash',f.sha256,'state',f.status))
       FROM digital_development_attachment_bindings b JOIN attachments f USING(attachment_id) WHERE b.source_id=s.source_id) files
    FROM digital_production_sources s JOIN digital_development_documents d USING(source_id)
    WHERE s.temporary_style_no='DOC-BROWSER-FIRST'`);
  assert.equal(actual.status,"published");assert.equal(actual.version,3);assert.equal(actual.design_style_no,"PILOTMTT2027P02-001");
  for(const f of ["publications","claims","frozen","quotes","boards","artifact","paper"])assert.equal(actual[f],1,f);
  assert.deepEqual(actual.tasks,[["development_cutting","ready",ids.cutter],["development_materials","completed",ids.clerk],["development_pattern","completed",ids.worker]]);
  if(!c1Write)assert.equal(actual.external_outbox,0);
  assert.equal(actual.files.length,2);
  assert.deepEqual(actual.files.map((f:{mime:string})=>f.mime).sort(),["application/octet-stream","image/png"]);
  assert.ok(actual.files.every((f:{state:string;size:number;hash:string})=>f.state==="ready"&&f.size>0&&f.hash.length===64));
  evidence.authenticDesignPublication=actual;
  if(formal){
   const result=await row(`SELECT
     (SELECT count(*)::int FROM digital_production_orders WHERE source_id=$1) AS orders,
     (SELECT count(*)::int FROM digital_order_number_claims WHERE source_id=$1) AS numbers,
     (SELECT count(*)::int FROM digital_production_po_lines WHERE production_order_id=o.production_order_id) AS po,
     (SELECT sum(s.quantity)::int FROM digital_production_po_lines l JOIN digital_production_po_sizes s USING(line_id) WHERE l.production_order_id=o.production_order_id) AS pieces,
     (SELECT count(*)::int FROM digital_formal_order_time_plans WHERE production_order_id=o.production_order_id) AS plans,
     (SELECT count(*)::int FROM digital_budget_versions WHERE production_order_id=o.production_order_id) AS budgets,
     (SELECT count(*)::int FROM digital_budget_preparations WHERE production_order_id=o.production_order_id) AS preparation,
     (SELECT count(*)::int FROM sourcing_cases) AS sourcing,
     (SELECT count(*)::int FROM message_outbox) AS notifications,
     b.document->>'outsourcingUnitPrice' AS "unitPrice", b.budget_comparable_total::text AS comparable
    FROM digital_production_orders o JOIN digital_budget_versions b USING(production_order_id) WHERE o.source_id=$1`,[actual.source_id]);
   assert.deepEqual(result,{orders:1,numbers:1,po:2,pieces:7,plans:1,budgets:1,preparation:1,sourcing:c1Write?1:0,notifications:c1Write?actual.external_outbox:0,unitPrice:"12.5",comparable:"18.125000000000"});
   evidence.formalCommercialFacts=result;
   const dates=await row(`SELECT o.contract_delivery_date::text AS "contractDate",
      (SELECT jsonb_agg(jsonb_build_object('position',l.position,'po',l.po_number,
         'customerDate',l.customer_warehouse_arrival_date::text,'deliveryAlias',l.delivery_date::text) ORDER BY l.position)
        FROM digital_production_po_lines l WHERE l.production_order_id=o.production_order_id) AS lines
    FROM digital_production_orders o WHERE o.source_id=$1`,[actual.source_id]);
   const expectedCustomerDate="2027-04-20";
   assert.deepEqual(dates,{contractDate:expectedCustomerDate,lines:[1,2].map(position=>({
     position,po:"FORMAL-SYNTHETIC-"+position,customerDate:expectedCustomerDate,deliveryAlias:expectedCustomerDate
   }))});
   evidence.formalContractCustomerDatePg=dates;
   console.log("M2B_FORMAL_CONTRACT_AND_PO_CUSTOMER_DATE_PG_PASS");
   if(c1Write){
    const facts=await row(`SELECT s.sourcing_case_id,b.budget_version,b.quote_version,e.quoted_by,e.unit_price::text,
      (SELECT jsonb_agg(jsonb_build_array(p.position,l.po_number,l.color,p.factory_delivery_date::text,l.customer_warehouse_arrival_date::text) ORDER BY p.position)
       FROM digital_sourcing_po_bindings p JOIN digital_production_po_lines l USING(line_id) WHERE p.sourcing_case_id=s.sourcing_case_id) po,
      (SELECT count(*)::int FROM sourcing_contract_documents d WHERE d.sourcing_case_id=s.sourcing_case_id AND d.status='ready') docs,
      (SELECT count(*)::int FROM sourcing_contract_return_submissions r WHERE r.sourcing_case_id=s.sourcing_case_id) signatures,
      (SELECT count(*)::int FROM cutting_orders c WHERE c.sourcing_case_id=s.sourcing_case_id) cuts
      FROM digital_sourcing_budget_bindings b JOIN sourcing_cases s USING(sourcing_case_id)
      JOIN sourcing_ie_quotes e ON e.adopted_digital_budget_case_id=s.sourcing_case_id`);
    assert.equal(facts.quoted_by,ids.ie);assert.equal(Number(facts.unit_price),12.5);
    assert.equal(facts.docs,1);assert.equal(facts.signatures,1);assert.equal(facts.cuts,2);
    const frozen=await row(`SELECT d.sourcing_contract_document_id,d.approval_snapshot->'lines' lines,d.approval_snapshot->>'totalAmount' amount,
      d.pdf_sha256,(SELECT count(*)::int FROM sourcing_approval_snapshots a WHERE a.sourcing_case_id=d.sourcing_case_id) approvals,
      (SELECT count(*)::int FROM sourcing_contract_return_submissions r
       WHERE r.sourcing_contract_document_id=d.sourcing_contract_document_id) exact_returns
      FROM sourcing_contract_documents d WHERE d.sourcing_case_id=$1 AND d.status='ready'`,[facts.sourcing_case_id]);
    assert.deepEqual(frozen.lines.map((l:{styleNo:string;quantity:number;factoryDeliveryDate:string;unitPrice:string})=>[l.styleNo,l.quantity,l.factoryDeliveryDate,Number(l.unitPrice)]),
      [["FORMAL-SYNTHETIC-1",3,"2027-04-18",12.5],["FORMAL-SYNTHETIC-2",4,"2027-04-19",12.5]]);
    assert.equal(Number(frozen.amount),87.5);assert.equal(frozen.approvals,1);assert.equal(frozen.exact_returns,1);assert.match(frozen.pdf_sha256,/^[a-f0-9]{64}$/);
    const notification=await row(`SELECT count(*)::int AS queued,
      count(*) FILTER(WHERE o.status='pending' AND o.attempts=0 AND o.sent_at IS NULL AND o.claimed_at IS NULL
       AND o.aggregate_type='rework_todo' AND (t.entity_id=$1 OR t.entity_id=$2))::int AS "scopedUnsent"
      FROM message_outbox o LEFT JOIN rework_todos t ON t.todo_id::text=o.aggregate_id`,
      [facts.sourcing_case_id,frozen.sourcing_contract_document_id]);
    assert.ok(notification.queued>0);
    assert.equal(notification.queued,actual.external_outbox);
    assert.equal(notification.queued,notification.scopedUnsent);
    const stoppedSourcing=new SourcingService(db,undefined,undefined,projection,contracts);
    const stopped=buildApp({...dependencies,...c1Runtime,sourcing:{...c1Runtime.sourcing!,service:stoppedSourcing}});
    apps.push(stopped);
    assert.equal((await http(stopped,"merch","GET","/sourcing/digital-budgets/"+(await row(
      "SELECT production_order_id FROM digital_sourcing_budget_bindings WHERE sourcing_case_id=$1",[facts.sourcing_case_id],
    )).production_order_id,"c1-stopped-read")).status,404);
    assert.equal((await http(stopped,"merch","GET","/sourcing/cases/"+facts.sourcing_case_id,"c1-stopped-original-detail")).status,200);
    evidence.c1Write={...facts,frozen,notification,stopNewKeepsOriginalCase:true};
   }

   if(c1Basis) {
    const order=await row("SELECT production_order_id FROM digital_production_orders WHERE source_id=$1",[actual.source_id]);
    const merch={actorId:ids.merch,actorRoles:["order_merchandiser"],authorizationCapability:"sourcing:inquiry:create",requestId:randomUUID()};
    const client=await db.connect();
    try {
     await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
     const basis=await readC1SourcingBasis(client,merch,order.production_order_id);
     assert.equal(basis.sourceId,actual.source_id);
     assert.equal(basis.ie.unitPrice,"12.5");assert.equal(basis.ie.actorId,ids.ie);
     assert.equal(basis.budgetComparableTotal,"18.125");
     assert.equal(basis.lines.length,2);assert.equal(basis.lines.reduce((n,line)=>n+line.quantity,0),7);
     assert.equal(new Set(basis.lines.map(line=>line.lineId)).size,2);
     assert.equal(new Set(basis.lines.map(line=>line.poNumber)).size,2);
     assert.deepEqual(basis.lines.map(line=>[line.poNumber,line.color,line.quantity,line.customerDeliveryDate]),[
       ["FORMAL-SYNTHETIC-1","蓝色",3,"2027-04-20"],["FORMAL-SYNTHETIC-2","绿色",4,"2027-04-20"],
     ]);
     await assert.rejects(readC1SourcingBasis(client,{...merch,actorId:ids.other},order.production_order_id),{statusCode:404});
     await assert.rejects(readC1SourcingBasis(client,{...merch,authorizationCapability:"sourcing:view"},order.production_order_id),{statusCode:404});
     await client.query("COMMIT");
     const po=basis.lines.map((line,index)=>({...line,factoryDeliveryDate:["2027-04-18","2027-04-19"][index]!}));
     const from="2027-04-17";
     const draft={estimatedCutPieceSendDate:from,lines:po};
     await client.query("BEGIN");
     assert.deepEqual((await validateC1SourcingSubmission(client,merch,basis.reference,draft)).lines,po);
     await assert.rejects(validateC1SourcingSubmission(client,merch,{...basis.reference,quoteVersion:basis.reference.quoteVersion-1},draft),{statusCode:409});
     await assert.rejects(validateC1SourcingSubmission(client,merch,basis.reference,{...draft,lines:[...po].reverse()}),{statusCode:409});
     await assert.rejects(validateC1SourcingSubmission(client,merch,basis.reference,{...draft,lines:po.slice(0,1)}),{statusCode:409});
     await assert.rejects(validateC1SourcingSubmission(client,merch,basis.reference,{...draft,lines:po.map((line,i)=>i===0?{...line,quantity:line.quantity+1}:line)}),{statusCode:409});
     await assert.rejects(validateC1SourcingSubmission(client,merch,basis.reference,{...draft,lines:po.map((line,i)=>i===0?{...line,factoryDeliveryDate:"2099-01-01"}:line)}),{statusCode:409});
     // A changed live pointer with the same version must not pass. The current
     // product intentionally does not edit published budgets; this is fault
     // injection in the private PG transaction, not a second business API.
     assert.equal((await client.query("UPDATE digital_budget_documents SET document=jsonb_set(document,'{outsourcingUnitPrice}',to_jsonb('12.6'::text)) WHERE production_order_id=$1",[order.production_order_id])).rowCount,1);
     await assert.rejects(validateC1SourcingSubmission(client,merch,basis.reference,draft),{statusCode:409});
     await client.query("ROLLBACK");
     await client.query("BEGIN");
     assert.equal((await client.query("UPDATE digital_quotation_documents SET document=jsonb_set(document,'{date}',to_jsonb('2027-01-10'::text)) WHERE production_order_id=$1 AND document->>'date' IS DISTINCT FROM '2027-01-10'",[order.production_order_id])).rowCount,1);
     await assert.rejects(validateC1SourcingSubmission(client,merch,basis.reference,draft),{statusCode:409});
     await client.query("ROLLBACK");
     await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
     assert.deepEqual(await readC1SourcingBasis(client,merch,order.production_order_id),basis);
     await client.query("COMMIT");
     const sideEffects=await row("SELECT (SELECT count(*)::int FROM sourcing_cases) cases,(SELECT count(*)::int FROM sourcing_contract_documents) contracts,(SELECT count(*)::int FROM cutting_orders) cutting");
     assert.deepEqual(sideEffects,{cases:0,contracts:0,cutting:0});
     evidence.c1SourcingBasis={version:basis.reference,unit:12.5,budgetComparableTotal:basis.budgetComparableTotal,
       originalPo:po,authority:"assigned merch accepted; other actor and read-only capability rejected",
       rejected:["version","swappedPO","partialPO","quantity","factoryDate","changedLiveBudget","changedLiveQuote"],sideEffects,
       boundary:"original browser ends at published budget; basis function on same isolated database; private fault injections rolled back"};
     console.log("C1_SOURCING_BASIS_READ_REAL_FORMAL_BROWSER_BUDGET_AND_PG_NEGATIVES_PASS");
    } finally {
     await client.query("ROLLBACK");
     client.release();
    }
   }
   const floors=await row(`SELECT p.plan FROM digital_formal_order_time_plans p
     JOIN digital_production_orders o USING(production_order_id) WHERE o.source_id=$1`,[actual.source_id]);
   const forecast=floors.plan.plans[0].targets as {id:string;start:{at:string};end:{at:string}}[];
   const projectedCutting=forecast.find(t=>t.id==="source:development_cutting")!.start.at;
   const historicalPattern=forecast.find(t=>t.id==="source:development_pattern")!.end.at;
   assert.equal(historicalPattern,"2027-01-09T16:30:00.000Z");
   assert.ok(Date.parse(projectedCutting)>=Date.parse(floors.plan.observedAt));
   assert.ok(Date.parse(historicalPattern)<Date.parse(floors.plan.observedAt));
   evidence.formalRemainingTime={projectedCutting,historicalPattern,observedAt:floors.plan.observedAt};
   console.log("C1_REVIEW_REMAINING_WORK_FLOOR_WITH_HISTORICAL_FACTS_PASS");
   const sewing=floors.plan.plans[0].work.find((w:{id:string})=>w.id==="source:development_sewing");
   const included=floors.plan.plans[0].work.find((w:{id:string})=>w.id==="source:development_sewing_transfer");
   const parentTarget=forecast.find(t=>t.id===sewing.id)!,transferTarget=forecast.find(t=>t.id===included.id)!;
   const oldPlan=await row("SELECT input_snapshot->'plan'->'company'->'nodes' AS rules FROM digital_order_time_plan_versions WHERE source_id=$1",[actual.source_id]);
   assert.equal(oldPlan.rules.development_sewing.calendar,"beijing_sunday_excluded");
   assert.equal(oldPlan.rules.development_sewing_transfer.calendar,"continuous");
   assert.equal(included.calendar,sewing.calendar);
   assert.equal(included.minutes,0);
   assert.equal(transferTarget.start.at,parentTarget.start.at);
   assert.equal(transferTarget.end.at,parentTarget.start.at);
   evidence.formalMixedCalendar={originalSewing:oldPlan.rules.development_sewing.calendar,
    originalTransfer:oldPlan.rules.development_sewing_transfer.calendar,usedTransferCalendar:included.calendar,transferMinutes:included.minutes};
   console.log("C1_REVIEW2_FORMAL_MIXED_CALENDARS_PARENT_WINDOW_REAL_PG_PASS");
   const unchanged=await row(`SELECT u->>'pricingUnit' AS "originalUnit",u->>'unitPrice' AS "originalPrice",
    (SELECT count(*)::int FROM audit_events WHERE action='digital_formal_material_unit' AND entity_id=$1::uuid::text) corrections,
    (SELECT count(*)::int FROM digital_quotation_versions q JOIN digital_production_orders o USING(production_order_id)
     WHERE o.source_id=$1 AND EXISTS(SELECT 1 FROM jsonb_array_elements(q.document->'rows') item
     WHERE item->>'name'='原测试面料' AND item->>'unit'='公斤' AND item->>'unitPrice'='3.5' AND item->>'consumption'='1.25')) AS "frozenQuote"
    FROM digital_development_documents d CROSS JOIN LATERAL jsonb_array_elements(d.document->'materials') u
    WHERE d.source_id=$1 AND u->>'name'='原测试面料'`,[actual.source_id]);
   assert.ok(unchanged.originalUnit===null||unchanged.originalUnit==="");
   assert.deepEqual({price:unchanged.originalPrice,corrections:unchanged.corrections,frozenQuote:unchanged.frozenQuote},{price:"3.5",corrections:1,frozenQuote:1});
   evidence.formalMaterialUnitProof=unchanged;
   const applied=await row("SELECT count(*)::int n FROM digital_formal_order_time_requests WHERE state='applied'");
   assert.equal(applied.n,2);
   const future=await row(`SELECT s.source_id,r.state,r.action_by AS applied_by,r.requested_by,d.document,
    p.plan,(SELECT count(*)::int FROM digital_production_orders o2 WHERE o2.source_id=s.source_id) AS orders,
    (SELECT count(*)::int FROM digital_formal_order_time_plans p2 WHERE p2.production_order_id=o.production_order_id) AS plans,
    (SELECT count(*)::int FROM digital_budget_versions b WHERE b.production_order_id=o.production_order_id) AS budgets
    FROM digital_production_sources s JOIN digital_development_documents d USING(source_id)
    JOIN digital_production_orders o USING(source_id) JOIN digital_formal_order_time_plans p USING(production_order_id)
    JOIN digital_formal_order_time_requests r USING(source_id) WHERE s.temporary_style_no='DOC-BROWSER-FUTURE-MATERIAL'`);
   assert.equal(future.state,"applied");assert.equal(future.applied_by,ids.manager);assert.equal(future.requested_by,ids.designer);
   const expectedMaterial=future.document.materials.find((m:{name:string})=>m.name==="原测试辅料").expectedDate;
   const futurePlan=future.plan.plans[0],due=futurePlan.goal;
   assert.equal(expectedMaterial,"2028-01-01");assert.equal(due,"2027-12-15");
   assert.ok(Date.parse(futurePlan.expectedEnd)>=Date.parse(expectedMaterial));
   assert.ok(futurePlan.lateMinutes>0);
   assert.deepEqual({orders:future.orders,plans:future.plans,budgets:future.budgets},{orders:1,plans:1,budgets:0});
   evidence.formalFutureMaterial={expectedMaterial,due,forecastEnd:futurePlan.expectedEnd,lateMinutes:futurePlan.lateMinutes,
    orders:future.orders,plans:future.plans,budgets:future.budgets,state:future.state};
   console.log("C1_REVIEW2_FUTURE_MATERIAL_APPROVED_UNIQUE_FORMAL_ORDER_REAL_PG_PASS");
  }
  console.log("M2B_NATIVE_DESIGN_BROWSER_THROUGH_UNIQUE_CUTTER_PASS");
  const approval=await row(`SELECT r.state,r.version,r.applied_by,r.requested_by,r.result_late_minutes,r.applied_plan_id,
    s.design_style_no,d.version AS document_version,d.status,
    (SELECT count(*)::int FROM digital_development_first_publications WHERE source_id=s.source_id) publications,
    (SELECT count(*)::int FROM digital_quotation_documents WHERE source_id=s.source_id) quotes,
    (SELECT count(*)::int FROM digital_order_time_plan_versions WHERE source_id=s.source_id) plans,
    (SELECT count(*)::int FROM digital_production_task_access WHERE source_id=s.source_id) native_tasks,
    (SELECT count(*)::int FROM audit_events a WHERE a.entity_id=s.source_id::text AND a.action='order_time_activated' AND a.actor_id=r.applied_by) approval_events,
    (SELECT count(*)::int FROM message_outbox) external_outbox
    FROM digital_order_time_requests r JOIN digital_production_sources s USING(source_id)
    JOIN digital_development_documents d USING(source_id) WHERE s.temporary_style_no='DOC-BROWSER-LATE' AND r.state='applied'`);
  assert.equal(approval.state,"applied");assert.equal(approval.version,2);
  assert.equal(approval.applied_by,ids.manager);assert.equal(approval.requested_by,ids.designer);
  assert.equal(approval.design_style_no,"PILOTMTT2027P02-002");assert.equal(approval.status,"published");assert.equal(approval.document_version,4);
  assert.ok(approval.result_late_minutes>0);assert.ok(approval.applied_plan_id);
  for(const f of ["publications","quotes","plans","native_tasks","approval_events"])assert.equal(approval[f],1,f);
  // No additional native development notifications after the already checked C1-only queue.
  assert.equal(approval.external_outbox,c1Write?actual.external_outbox:0);
  const history=(await db.query(`SELECT state,count(*)::int n FROM digital_order_time_requests r
    JOIN digital_production_sources s USING(source_id) WHERE s.temporary_style_no='DOC-BROWSER-LATE' GROUP BY state ORDER BY state`)).rows;
  assert.deepEqual(history,[{state:"applied",n:1},{state:"withdrawn",n:1}]);
  evidence.shortLeadOriginalApplied=approval;
  evidence.shortLeadApprovalHistory=history;
  console.log("M2B_NATIVE_ORIGINAL_APPROVAL_APPLIED_NO_DIRECT_BYPASS");
  }
} catch(error) {
  evidence.failure=String(error);
  console.error(error);
  process.exitCode=1;
} finally {
  await Promise.all(apps.map(app=>app.close()));
  await storage?.close();
  await db.end();
  await writeFile(join(process.env.M2B_LOCAL_EVIDENCE_DIR!, "evidence.json"),JSON.stringify(evidence,null,2)+"\n");
}
