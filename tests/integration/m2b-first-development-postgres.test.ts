import {C3GarmentReceiving} from "../../apps/api/src/receiving/c3-garment-receiving.js";
import {projectC3Closure} from "../../apps/api/src/receiving/c3-closure-basis.js";
import {C3CompletedResourceControl,C3SpecialClosurePersistence,readC3ResourceLifecycle} from "../../apps/api/src/production-platform/c3-resource-lifecycle.js";
import {completeNativeDevelopmentCraft,confirmNativeDevelopmentCraft,receiveNativeDevelopmentCraft} from "../../apps/api/src/production-platform/native-development-craft-handoff.js";
import {captureNativeDevelopmentCraft,plannedNativeDevelopmentCraft,nativeCraftRequirementFingerprint} from "../../apps/api/src/production-platform/native-development-craft-basis.js";
import {nativeCraftWorkPrice,nativeCraftPreviousSamplePrice} from "../../apps/api/src/production-platform/native-development-craft-price.js";
import {C2NativeTechnicalReview} from "../../apps/api/src/production-platform/c2-native-technical-review.js";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FirstDevelopmentReservation, FirstDevelopmentNumberedDraftSchema } from "../../apps/api/src/production-platform/first-development-reservation.js";
import { DevelopmentDocumentSchema, firstDevelopmentMainFabricSpecIssues, type DevelopmentMaterial } from "@dx-rework/contracts/first-development-form";
import type { FirstInstructionDraft, SaveFirstInstructionDraft } from "@dx-rework/contracts/first-development-instruction";
import { formalCompanyNodes, type FormalOrderReceipt } from "@dx-rework/contracts/first-development-formal";
import { beijingCalendarDate } from "@dx-rework/contracts/first-development-calendar";
import { createFirstDevelopmentClerkTask, prepareFirstDevelopmentBoardTasks } from "../../apps/api/src/production-platform/development-first-handoffs.js";
import { technicalDocumentFingerprint } from "../../apps/api/src/production-platform/first-development-paper.js";
import { assertTestDatabaseTarget } from "../../scripts/test-database-safety.mjs";
import { createOwnedPostgresSchema, ownedPostgresSchema, releaseOwnedPostgresSchema } from "../helpers/owned-postgres-schema.js";

const testUrl = process.env.ACCEPTANCE_CLOCK_TEST_DATABASE_URL;
const withPostgres = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const corp = "m2b-isolated";
const sessionSecret = randomBytes(32).toString("hex");
const acceptanceSecret = randomBytes(32).toString("hex");
const root = randomUUID();
const candidate = randomUUID();
const retainedClerk = randomUUID();
const manager = randomUUID();
const secondClerk = randomUUID();
const cutter = randomUUID();
const revisionTailInspector = randomUUID();
const merchandiser = randomUUID();
const unrelatedMerchandiser = randomUUID();
const prefix = "/digital-production/sources/numbered-drafts";

async function loopbackPort() {
  const reservation = createServer();
  await new Promise<void>((resolve, reject) => {
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", resolve);
  });
  const address = reservation.address();
  if (!address || typeof address === "string") throw new Error("loopback port not found");
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  return address.port;
}

async function settled(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>(resolve => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await Promise.race([exited, delay(8_000, undefined, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
    throw new Error("isolated API failed graceful shutdown");
  }
}

withPostgres("M2B normal startup and isolated role boundary", () => {
  if (!testUrl) throw new Error("M2B requires the canonical marked Acceptance-clock test database");
  const schema = ownedPostgresSchema("m2b_first_development", "acceptance-clock");
  const scopedUrl = new URL(testUrl!);
  scopedUrl.searchParams.set("options", "-c search_path=" + schema);
  const admin = new pg.Pool({ connectionString: testUrl });
  const db = new pg.Pool({ connectionString: scopedUrl.href });
  let schemaCreated = false;
  const tokens = new Map<string, string>();
  const tail=randomUUID(),warehouse=randomUUID(),pack=randomUUID();

  async function user(id: string, alias: string, roles: string[]) {
    await db.query("INSERT INTO app_users(id,display_name,enabled) VALUES($1,$2,true)", [id, alias]);
    await db.query(`INSERT INTO identity_mappings(id,user_id,provider,corp_id,provider_user_id,union_id,active,employed,last_verified_at)
       VALUES($1,$2,'dingtalk',$3,$4,$5,true,true,CURRENT_TIMESTAMP)`, [randomUUID(), id, corp, "uat-" + alias, "uat-union-" + alias]);
    for (const role of roles) {
      await db.query("INSERT INTO user_role_assignments(assignment_id,user_id,role_code,granted_by,grant_reason) VALUES($1,$2,$3,$4,'M2B synthetic fixture')",
        [randomUUID(), id, role, root]);
    }
    await issueTestSession(id);
  }

  async function issueTestSession(id:string) {
    const token = randomBytes(32).toString("hex");
    tokens.set(id, token);
    await db.query("INSERT INTO auth_sessions(id,token_hash,user_id,expires_at) VALUES($1,$2,$3,CURRENT_TIMESTAMP+interval '30 minutes')",
      [randomUUID(), createHmac("sha256", sessionSecret).update(token).digest("hex"), id]);
  }

  beforeAll(async () => {
    const loopbackHosts = ["127.0.0.1", "localhost"];
    expect(loopbackHosts).toContain(scopedUrl.hostname);
    expect(loopbackHosts).toContain(new pg.Client({ connectionString: testUrl }).host);
    // A published port may forward the local client to a container-side listener.
    await assertTestDatabaseTarget(testUrl, admin);
    await createOwnedPostgresSchema(admin, schema);
    schemaCreated = true;
    await db.query("CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum char(64) NOT NULL,applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    const manifest = JSON.parse(await readFile(new URL("../../apps/api/src/platform/migration-manifest.json", import.meta.url), "utf8")) as { migrations: Array<{ version: string; checksum: string }> };
    for (const entry of manifest.migrations) {
      await db.query(await readFile(new URL("../../apps/api/migrations/" + entry.version + ".sql", import.meta.url), "utf8"));
      await db.query("INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)", [entry.version, entry.checksum]);
    }
    await user(root, "root", ["owner_group"]);
    await db.query("INSERT INTO owner_bootstrap_consumptions(singleton,user_id,provider_user_id,corp_id) VALUES(true,$1,'uat-root',$2)", [root, corp]);
    await user(tail,"receiving-tail",["tail_supervisor"]);
    await user(warehouse,"receiving-warehouse",["warehouse_receiver"]);
    await user(pack,"receiving-pack",["packing_worker"]);
    await user(candidate, "m2b-test-candidate", ["sample_designer"]);
    await user(retainedClerk, "m2b-retained-clerk", ["development_clerk"]);
    await user(manager, "m2b-configuration-manager", ["production_management"]);
    await user(secondClerk, "m2b-second-clerk", ["development_clerk"]);
    await user(cutter, "m2b-cutter", ["pattern_room_worker"]);
    await user(revisionTailInspector, "c2-revision-tail-inspector", ["pattern_room_tail_inspector"]);
    await user(merchandiser, "c2-primary-merchandiser", ["order_merchandiser"]);
    await user(unrelatedMerchandiser, "c2-unrelated-merchandiser", ["order_merchandiser"]);
  });

  afterAll(async () => {
    await db.end();
    if (schemaCreated) await releaseOwnedPostgresSchema(admin, schema);
    await admin.end();
  });

  async function withApi(mode: "accepting" | "stopped" | undefined, run: (origin: string, browserOrigin: string) => Promise<void>, formal = false, webPort?: number, publication = false, c3Warehouse = false, cuttingDownstream = false) {
    const port = await loopbackPort();
    const origin = "http://127.0.0.1:" + port;
    const browserOrigin = webPort === undefined ? origin : "http://127.0.0.1:" + webPort;
    const child = spawn(process.execPath, ["--import", "tsx", "apps/api/src/server.ts"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, TSX_DISABLE_CACHE: process.env.TSX_DISABLE_CACHE, NODE_ENV: "test", HOST: "127.0.0.1", PORT: String(port),
        DATABASE_URL: scopedUrl.href, ROOT_DINGTALK_USER_ID: "uat-root", SESSION_SECRET: sessionSecret,
        ACCEPTANCE_LAB_ENABLED: "true", ACCEPTANCE_LAB_SECRET: acceptanceSecret,
        DINGTALK_CORP_ID: corp, DINGTALK_H5_APP_KEY: "isolated", DINGTALK_H5_APP_SECRET: "isolated",
        DINGTALK_WEB_CLIENT_ID: "isolated", DINGTALK_WEB_CLIENT_SECRET: "isolated",
        DINGTALK_QR_REDIRECT_URI: browserOrigin + "/auth/qr/callback", LOG_LEVEL: "warn",
        ...(mode ? { FIRST_DEVELOPMENT_PILOT_MODE: mode } : {}),
        ...(formal ? { FIRST_FORMAL_ORDER_PILOT_ENABLED: "true" } : {}),
        ...(publication ? { FIRST_INSTRUCTION_PUBLISH_PILOT_ENABLED: "true" } : {}),
        ...(c3Warehouse ? { FIRST_WAREHOUSE_ARRIVAL_QUALITY_PILOT_ENABLED: "true" } : {}),
        ...(cuttingDownstream ? { FIRST_CUTTING_DOWNSTREAM_PILOT_ENABLED: "true" } : {}),
      },
    });
    const failures: string[] = [];
    for (const stream of [child.stdout, child.stderr]) stream?.on("data", (part: Buffer) => {
      if (failures.length < 20) failures.push(String(part));
    });
    try {
      let ready = false;
      for (let count = 0; count < 180 && child.exitCode === null; count++) {
        const live = await fetch(origin + "/health/live", { signal: AbortSignal.timeout(400) }).catch(() => undefined);
        if (live?.ok) { ready = true; break; }
        await delay(100);
      }
      if (!ready) {
        const scrubbed = failures.join("").replaceAll(scopedUrl.href, "[test database]").replaceAll(sessionSecret, "[test session secret]").replaceAll(acceptanceSecret, "[test lab secret]");
        throw new Error("isolated normal API did not start: " + scrubbed.slice(-2400));
      }
      await run(origin, browserOrigin);
    } finally { await settled(child); }
  }

  function request(origin: string, id: string, path: string, body?: unknown, idempotencyKey?: string, method = body === undefined ? "GET" : "POST", browserOrigin = origin) {
    return fetch(origin + path, {
      method,
      headers: { cookie: "dx_rework_session=" + tokens.get(id), origin: browserOrigin, ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(3_000),
    });
  }

  it("default off hides the pilot role and rejects both supported grant entries without removing an existing assignment", async () => {
    await withApi(undefined, async origin => {
      const roles = await request(origin, root, "/access/roles");
      expect(roles.status).toBe(200);
      expect.soft(await roles.json()).not.toEqual(expect.arrayContaining([expect.objectContaining({ roleCode: "development_clerk" })]));
      expect((await request(origin, candidate, prefix)).status).toBe(404);
      const legacy = await request(origin, retainedClerk, "/access/me");
      expect(legacy.status).toBe(200);
      expect((await legacy.json()).businessRoles).toContain("development_clerk");
      const grant = { roleCode: "development_clerk", reason: "M2B synthetic permission regression" };
      expect.soft((await request(origin, root, "/access/role-assignments", { userId: candidate, ...grant })).status).toBe(403);
      expect.soft((await request(origin, root, "/employee-access/employees/" + candidate + "/roles", grant)).status).toBe(403);
    });
  });

  it("normal startup in accepting and stopped modes mounts the scoped API, not the test composition", async () => {
    for (const mode of ["accepting", "stopped"] as const) {
      await withApi(mode, async origin => {
        const response = await request(origin, candidate, "/digital-production/pilot-state");
        expect.soft(response.status).toBe(200);
        if (response.ok) expect(await response.json()).toEqual({ mode });
      });
    }
  });

  it("keeps legacy role assignments through real directory sync and rejects PLT on the old generic upload", async () => {
    await withApi(undefined, async origin => {
      const readRoles = async () => (await db.query("SELECT user_id,role_code,revoked_at FROM user_role_assignments ORDER BY user_id,role_code")).rows;
      const existing = await readRoles();
      expect((await request(origin, root, "/employee-access/directory/sync", {})).status).toBe(200);
      expect(await readRoles()).toEqual(existing);
      const genericUpload = await request(origin, candidate, "/tools/attachments/upload-intents", {
        filename: "sample.plt", mimeType: "application/octet-stream", sizeBytes: 8, sha256: "a".repeat(64),
      });
      expect(genericUpload.status).toBe(400);
      expect((await db.query("SELECT count(*)::int total FROM attachments")).rows[0].total).toBe(0);
    });
  });

  function pilotFixtureSettings(){
    const work={kind:"work",minutes:60,calendar:"beijing_sunday_excluded",reminder:{enabled:true,percent:70}};
    const event={kind:"event",minutes:0,calendar:null,reminder:{enabled:false,percent:70}};
    return {expectedVersion:0,reason:"M2B synthetic configuration audit",values:{
      time:{stageBufferMinutes:30,nodes:{order_creation:event,development_materials:work,development_pattern:work,development_cutting:work,
        development_sewing:work,development_tail_check:work,development_confirmation:event,
        development_sewing_transfer:{...work,kind:"included"},development_cycle_normal:{...work,kind:"supervision"}}},
      numbering:{boys:null,girls:null,designers:[{userId:candidate,code:"TT"}]},cutterId:cutter,
      newBrand:{code:"M2BT",name:"隔离合成专用品牌",productGroups:["男装"]},
    }};
  }

  it("exposes an authorized setup path with empty migrated settings, never in default OFF", async () => {
    const route = "/digital-production/pilot-settings";
    await withApi(undefined, async origin => {
      expect((await request(origin, manager, route)).status).toBe(404);
    });
    await withApi("accepting", async origin => {
      const setup = await request(origin, manager, route);
      expect.soft(setup.status).toBe(200);
      if (setup.ok) expect(await setup.json()).toMatchObject({ version: 0, values: null });
      expect.soft((await request(origin, candidate, route)).status).toBe(403);
      expect.soft((await request(origin, retainedClerk, route)).status).toBe(403);
      const body=pilotFixtureSettings();
      const key="m2b-pilot-setup-integration";
      expect((await request(origin, candidate, route, body, key)).status).toBe(403);
      const wrongCutter={...body,values:{...body.values,cutterId:candidate}};
      expect((await request(origin, manager, route, wrongCutter, key)).status).toBe(409);
      expect((await db.query("SELECT count(*)::int n FROM digital_production_customers")).rows[0].n).toBe(0);
      const saved=await request(origin,manager,route,body,key);
      expect(saved.status).toBe(200);
      expect(await saved.json()).toEqual({version:1});
      expect(await (await request(origin,manager,route,body,key)).json()).toEqual({version:1});
      expect((await request(origin,manager,route,body,"m2b-stale-setup")).status).toBe(409);
      expect(await (await request(origin,manager,route)).json()).toMatchObject({version:1,values:{cutterId:cutter}});
      const receipt=(await db.query(`SELECT actor_id,audit.after_state->>'version' AS version,count(*)::int amount
        FROM audit_events audit WHERE action='digital_first_development_setup' GROUP BY 1,2`)).rows;
      expect(receipt).toEqual([{actor_id:manager,version:"1",amount:1}]);
    });
  }, 45_000);

  it("creates one unassigned material-check task for zero or several clerks and never re-resolves explicit null", async () => {
    const client = await db.connect();
    const actor = { actorId: candidate, actorRoles: ["sample_designer"], requestId: randomUUID(), authorizationCapability: "pattern_room:orders:create" };
    const assignees: Array<string | null> = [];
    const task = { async createWithClient(_client: typeof client, _actor: typeof actor, input: { assigneeId: string | null }) {
      assignees.push(input.assigneeId); return { taskId: randomUUID() };
    }, async setConditionWithClient() { return true; } };
    let lookups=0;
    const create = (active: string[], resolved?:string|null) => createFirstDevelopmentClerkTask(client, actor, task,
      async id => { lookups++; return active.includes(id); }, randomUUID(), randomUUID(), resolved);
    try {
      await client.query("BEGIN");
      await expect.soft(create([])).resolves.toHaveProperty("taskId");
      await expect.soft(create([retainedClerk, secondClerk])).resolves.toHaveProperty("taskId");
      await expect(create([retainedClerk])).resolves.toHaveProperty("taskId");
      const prior=lookups;
      await expect.soft(create([retainedClerk],null)).resolves.toHaveProperty("taskId");
      expect.soft(lookups).toBe(prior);
      expect(assignees).toEqual([null,null,retainedClerk,null]);
    } finally { await client.query("ROLLBACK"); client.release(); }
  });

  it("names a populated main fabric without requiring untouched rows or other categories to supply a specification", () => {
    const template:DevelopmentMaterial={materialId:randomUUID(),category:"主布",label:"主布 A",name:"",supplier:"",
      specification:"",color:"",quantity:"",width:"",weight:"",composition:"",consumption:"",available:false,
      requiredThisRound:false,expectedDate:null};
    const main={...template,materialId:randomUUID(),name:"测试本轮主布",specification:" "};
    const lining={...template,materialId:randomUUID(),category:"配布" as const,name:"原配布"};
    const auxiliary={...template,materialId:randomUUID(),category:"辅料" as const,name:"原辅料"};
    expect(firstDevelopmentMainFabricSpecIssues({materials:[template,main,lining,auxiliary]})).toEqual([
      {materialId:main.materialId,field:"specification",message:expect.stringContaining("测试本轮主布）缺少规格")},
    ]);
    expect(firstDevelopmentMainFabricSpecIssues({materials:[template,{...main,specification:"40支"},lining,auxiliary]})).toEqual([]);
  });

  it("refuses an invalid fixed cutter before any first-round successor is created", async () => {
    const client=await db.connect();
    const actor={actorId:retainedClerk,actorRoles:["development_clerk"],requestId:randomUUID(),authorizationCapability:"todo:view"};
    const pending:Array<{assigneeId:string|null;kind:string;predecessors?:string[]}>=[],paperId=randomUUID();
    const task={async createWithClient(_client:typeof client,_actor:typeof actor,row:(typeof pending)[number]){
      pending.push(row);return {taskId:paperId};
    },async setConditionWithClient(){return true;}};
    const input={sourceId:randomUUID(),routeId:randomUUID(),authorizingTaskId:randomUUID(),roundNumber:1,
      dispatch:undefined,clerkReceiptRequired:true};
    try{
      await expect(prepareFirstDevelopmentBoardTasks(client,actor,task,async()=>false,
        {...input,fixedCutter:{assigneeId:cutter,valid:false}})).rejects.toMatchObject({code:"DEVELOPMENT_EXECUTION_CONFLICT"});
      expect(pending).toEqual([]);
      await prepareFirstDevelopmentBoardTasks(client,actor,task,async()=>true,{...input,fixedCutter:{assigneeId:cutter,valid:true}});
      expect(pending.map(({kind,assigneeId,predecessors})=>({kind,assigneeId,predecessors}))).toEqual([
        {kind:"development_pattern",assigneeId:null,predecessors:[input.authorizingTaskId]},
        {kind:"development_cutting",assigneeId:cutter,predecessors:[paperId]},
      ]);
    }finally{client.release();}
  });

  it("uses identity-first row lock ordering when the same design session refreshes", async () => {
    const writer=await db.connect();
    const url=new URL(scopedUrl);
    url.searchParams.set("application_name","m2b-review-identity-lock");
    const contender=new pg.Pool({connectionString:url.href});
    const reservation=new FirstDevelopmentReservation(contender,{async mode(){return "accepting";},async acceptsNewOrderTime(){return false;}});
    let pending:Promise<{sourceId:string;orderNumber:string|null}|Error>|undefined;
    try{
      await writer.query("BEGIN");
      const identity=(await writer.query<{pid:number}>("SELECT pg_backend_pid() pid")).rows[0]!;
      await writer.query("SELECT id FROM identity_mappings WHERE user_id=$1 FOR UPDATE",[candidate]);
      const actor={actorId:candidate,actorRoles:["sample_designer"],authorizationCapability:"pattern_room:orders:create",requestId:randomUUID()};
      const reserve=FirstDevelopmentNumberedDraftSchema.parse({developmentType:"头版",temporaryStyleNo:"M2B-IDENTITY-LOCK",
        numbering:{kind:"development",customerCode:null,productGroup:"男装",salesYear:2027,salesSeries:"P02"}});
      pending=reservation.reserve(actor,reserve,"m2b-identity-lock-order").catch(error=>error);
      let blocking=false;
      for(let attempt=0;attempt<80&&!blocking;attempt++){
        blocking=Boolean((await db.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))",
          ["m2b-review-identity-lock",identity.pid])).rowCount);
        if(!blocking)await delay(25);
      }
      expect(blocking).toBe(true);
      // Same physical order as auth refresh: first identity, then app user.
      await writer.query("UPDATE app_users SET updated_at=updated_at WHERE id=$1",[candidate]);
      await writer.query("COMMIT");
      expect(await pending).toEqual({sourceId:expect.any(String),orderNumber:null});
    }finally{
      await writer.query("ROLLBACK");
      await pending;
      writer.release();
      await contender.end();
    }
  }, 15_000);

  it("does not mistake an unnumbered draft for an accepted case when intake stops", async () => {
    const draft = {
      developmentType: "头版", temporaryStyleNo: "NATIVE-M2B-SYNTHETIC",
      numbering: { kind: "development", customerCode: null, productGroup: "男装", salesYear: 2027, salesSeries: "P02" },
    };
    let prepared: { sourceId: string; orderNumber: string | null } | undefined;
    await withApi("accepting", async origin => {
      const response = await request(origin, candidate, prefix, draft, "m2b-acceptance-draft");
      expect(response.status).toBe(200);
      prepared = await response.json();
      expect(prepared).toMatchObject({ sourceId: expect.any(String), orderNumber: null });
    });
    await withApi("stopped", async origin => {
      expect((await request(origin, candidate, prefix, draft, "m2b-stop-new-draft")).status).toBe(409);
      const receipt = await request(origin, candidate, prefix, draft, "m2b-acceptance-draft");
      expect(receipt.status).toBe(200);
      expect(await receipt.json()).toEqual(prepared);
      const staff = await request(origin, retainedClerk, "/access/me");
      expect(staff.status).toBe(200);
      expect((await staff.json()).businessRoles).toContain("development_clerk");
    });
    expect((await db.query("SELECT count(*)::int total FROM digital_production_tasks")).rows[0].total).toBe(0);
    expect((await db.query("SELECT count(*)::int total FROM digital_order_number_claims")).rows[0].total).toBe(0);
  });

  it.each([
    {label:"ordinary craft",temp:"M4-ORIGINAL-CRAFT-DRAFT",craft:"印花",washing:"免洗",washingMethod:"",steps:[{craftKind:"printing",sequence:1}],requirements:[{stepKey:"printing",part:"左胸",specification:"5cm",instructions:"沿原版",attachmentIds:[]}]},
    {label:"external wash",temp:"M4-ORIGINAL-WASH-DRAFT",craft:"无",washing:"外洗",washingMethod:"普通水洗",steps:[],requirements:[]},
    {label:"printing and external wash",temp:"M4-PRINT-WASH-DRAFT",craft:"印花",washing:"外洗",washingMethod:"普通水洗",steps:[{craftKind:"printing",sequence:1}],requirements:[{stepKey:"printing",part:"左胸",specification:"5cm",instructions:"沿原版",attachmentIds:[]}]},
  ])("keeps the original numbered $label draft without a task or admission after stop",async({temp,craft,washing,washingMethod,steps,requirements})=>{
    const key="m4-original-draft-"+temp.toLowerCase();
    const input={developmentType:"头版",temporaryStyleNo:temp,
      numbering:{kind:"development",customerCode:null,productGroup:"男装",salesYear:2027,salesSeries:"P02"}};
    let source="";
    const document=DevelopmentDocumentSchema.parse({
      template:"上衣",quantity:1,sampleSize:"M",orderDate:"2027-01-09",returnDate:"2027-04-20",
      unit:"cm",sizes:["M"],measurements:[{name:"胸围",values:["98"]}],craft,washing,washingMethod,
      craftSteps:steps,craftRequirements:requirements,
      interlining:"",placketInterlining:"",sewingThread:"",buttonholeThread:"",stitchDensity:"",washingIroning:"",packaging:"",
      formalSizes:"M",casualSizes:"",mainLabel:false,mainLabelMethod:"",sizeLabel:false,careLabel:false,instructions:"",
      materials:[],files:[],customerOrderDraft:{withOrder:false,order:{
       customerCode:"",productGroup:"男装",designStyleNo:"",temporaryStyleNo:temp,salesYear:2027,salesSeries:"P02",
       orderDate:"2027-01-09",contractDeliveryDate:null,lines:[{poNumber:null,formalStyleNo:null,temporaryStyleNo:null,color:"蓝色",
       colorForeign:null,deliveryDate:null,sizes:[{size:"M",quantity:"1"}]}]}}
    });
    await withApi("accepting",async origin=>{
      const reserved=await request(origin,candidate,prefix,input,key+"-reserve");
      expect(reserved.status).toBe(200);
      source=(await reserved.json()).sourceId;
      const path="/digital-production/sources/"+source+"/development";
      const opened=await request(origin,candidate,path);
      expect(opened.status).toBe(200);
      const draftDate=(await opened.json()).draftDocumentDate;
      expect(draftDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for(let i=0;i<2;i++){
        const result=await request(origin,candidate,path,{expectedVersion:0,document:{...document,orderDate:draftDate}},key+"-save","PUT");
        expect(result.status,await result.clone().text()).toBe(200);
        expect(await result.json()).toMatchObject({sourceId:source,version:1,status:"draft",document:{craft,washing,craftSteps:document.craftSteps,craftRequirements:document.craftRequirements}});
      }
      expect([403,404]).toContain((await request(origin,retainedClerk,path)).status);
    });
    expect((await db.query(`SELECT COUNT(*)::int AS n FROM digital_production_task_access WHERE source_id=$1`,[source])).rows[0]).toEqual({n:0});
    expect((await db.query(`SELECT COUNT(*)::int AS n FROM digital_development_first_publications WHERE source_id=$1`,[source])).rows[0]).toEqual({n:0});
    await withApi("stopped",async origin=>{
      const path="/digital-production/sources/"+source+"/development";
      expect((await request(origin,candidate,prefix,input,key+"-stop-new")).status).toBe(409);
      const result=await request(origin,candidate,path);
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({sourceId:source,version:1,status:"draft",document:{craft,washing}});
      expect((await request(origin,retainedClerk,"/digital-production/sources/"+source+"/execution/craft-handoff/"+randomUUID())).status).toBe(404);
      expect((await request(origin,retainedClerk,"/digital-production/sources/"+source+"/execution/washing/"+randomUUID())).status).toBe(404);
    });
  },45_000);

  async function seedInstructionOrder(merchant: string, preConfirmation = false, revision = false, pureTail: boolean | "changes" | "board" | "return" | "foreign" = false, unassignedClerk = false, craftFixture?:{quoteId:string;rowId:string;foreign?:boolean;positioning?:boolean}, isolatedFixture?: { tag: string; client: pg.PoolClient }) {
    const singletonTag = isolatedFixture?.tag;
    const source = randomUUID(), order = randomUUID(), task = randomUUID(), route = randomUUID();
    const board = randomUUID(), round = randomUUID(), plan = randomUUID(), standard = randomUUID();
    const pureReviewSuffix=pureTail==="changes"?"57":pureTail==="return"?"14":pureTail==="board"?"16":pureTail==="foreign"?"16FOREIGN":"";
    const style = singletonTag ? "C2-"+singletonTag : craftFixture ? (craftFixture.positioning?"C2-SYNTHETIC-POSITION":craftFixture.foreign?"C2-SYNTHETIC-CRAFT-FOREIGN":"C2-SYNTHETIC-CRAFT") : unassignedClerk ? "M2B-STOPPED-CLERK-DISPATCH" : pureTail ? "M2B-STOPPED-TAIL-001"+pureReviewSuffix : revision ? "C2-REVISION-001" : preConfirmation ? "C2-PREPARATION-NEW" : "C2-CANONICAL-001";
    const customer = singletonTag ? "SYNTHETIC"+singletonTag : craftFixture ? (craftFixture.positioning?"C2SYNTHETICPOSITION":craftFixture.foreign?"C2SYNTHETICCRAFTFOREIGN":"C2SYNTHETICCRAFT") : unassignedClerk ? "M2BCLERKDISPATCH" : pureTail ? "M2BSTOPPEDTAIL"+pureReviewSuffix : revision ? "C2REVISION" : preConfirmation ? "C2PREPARATION" : "C2CANONICAL", date = "2027-04-20";
    const time = { now: craftFixture?.positioning?new Date(Date.now()-180_000).toISOString():"2027-01-09T15:30:00.000Z", scenarioId: null, revision: 0 };
    const orderDraft = { customerCode: customer, productGroup: "男装", designStyleNo: "", temporaryStyleNo: null,
      orderDate: "2027-01-09", contractDeliveryDate: null, lines: [{
        poNumber: null, formalStyleNo: null, temporaryStyleNo: null, color: "蓝色", colorForeign: null,
        deliveryDate: null, sizes: [{ size: "M", quantity: "3" }],
      }] };
    const main:DevelopmentMaterial={materialId:randomUUID(),category:"主布",label:"原主布",name:"原主布",supplier:"隔离",
      width:"",weight:"",composition:"",consumption:"",quantity:"",color:"",specification:"原规格",requiredThisRound:true,available:true,expectedDate:null};
    const document = DevelopmentDocumentSchema.parse({
      template: "上衣", quantity: 7, sampleSize: "M", orderDate: "2027-01-09", returnDate: date,
      unit: "cm", sizes: ["M"], measurements: [{ name: "胸围", values: ["88"] }],
      interlining: "", placketInterlining: "", sewingThread: "", buttonholeThread: "",
      stitchDensity: "", washingIroning: "", packaging: "", formalSizes: "M", casualSizes: "",
      mainLabel: false, mainLabelMethod: "", sizeLabel: false, careLabel: false,
      instructions: "C2 original development source", craft: craftFixture?"印花":"无", washing: "免洗", materials: pureTail==="changes"||pureTail==="board"||pureTail==="return"?[main]:[], files: [],
      customerOrderDraft: { withOrder: false, order: orderDraft },
    });
    const reminder = { enabled: false, percent: 70 };
    const sourceNodes = { development_materials: { kind: "work", minutes: 60, calendar: "continuous", reminder },
      development_confirmation: { kind: "event", minutes: 0, calendar: "continuous", reminder } };
    const clockInput = { version: "order-time-input-v1", plan: { version: "order-time-plan-v1", revision: 1, overrides: {},
      company: { version: "order-time-standard-v1", reference: "c2-isolated-source-clock", revision: 1, stageBufferMinutes: 0, nodes: sourceNodes } },
      work: [{ id: "development_materials", parameterKey: "development_materials", stage: 2, dependsOn: [] },
        { id: "development_confirmation", parameterKey: "development_confirmation", stage: 2, dependsOn: [pureTail ? "development_tail_check" : "development_materials"] }],
      scopes: [{ terminalIds: ["development_confirmation"] }] };
    const client = isolatedFixture?.client ?? await db.connect();
    // Only an upstream synthetic source is staged for a new confirmation. The
    // other case retains its pre-existing formal-order fixture for draft-only tests.
    try {
      if (!isolatedFixture) await client.query("BEGIN");
      const audit = async (action: string, subject: string, after: unknown = {}) => {
        const id = randomUUID();
        await client.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
          VALUES($1,$2,$3,$4,'digital_production',$5,$6)`, [id, randomUUID(), candidate, action, subject, JSON.stringify(after)]);
        return id;
      };
      await client.query(`INSERT INTO digital_production_customers(code,name,product_groups,default_merchandiser_id)
        VALUES($1,'C2 synthetic customer',ARRAY['男装'],$2)`, [customer, merchant]);
      await client.query("INSERT INTO digital_production_sources(source_id,created_by,development_type) VALUES($1,$2,'头版')", [source, candidate]);
      await client.query(`INSERT INTO digital_development_documents(source_id,version,status,document,updated_by)
        VALUES($1,1,'draft',$2,$3)`, [source, JSON.stringify(document), candidate]);
      await client.query("INSERT INTO digital_design_code_registry(code_key,source_id,code,created_by) VALUES(lower($2),$1,$2,$3)", [source, style, candidate]);
      await client.query("INSERT INTO digital_order_number_claims(code_key,source_id) VALUES(lower($2),$1)", [source, style]);
      await client.query("UPDATE digital_production_sources SET design_style_no=$2,customer_code=$3 WHERE source_id=$1", [source, style, customer]);
      const publication = await audit("digital_development_first_published", source,
        { businessTime: time, createdBy: candidate, workflowScope: "development_through_paper_v1" });
      const clock = await audit("order_time_activated", source);
      await client.query("INSERT INTO digital_development_first_publications(source_id,event_id,business_time) VALUES($1,$2,$3)", [source, publication, time]);
      await client.query(`INSERT INTO digital_order_time_subjects(resource_kind,source_id,effective,created_business_time,creation_event_ref,created_by)
        VALUES('source',$1,true,$2,$3,$4)`, [source, time, "audit_events:" + publication, candidate]);
      await client.query(`INSERT INTO digital_order_time_plan_versions(plan_version_id,resource_kind,source_id,revision,input_snapshot,
        fixed_targets,identity_hash,change_kind,source_event_ref,activation_event_id,business_time,created_by,request_key)
        VALUES($1,'source',$2,1,$3,'{}',repeat('a',64),'initial',$4,$5,$6,$7,$8)`,
      [plan, source, clockInput, "audit_events:" + clock, clock, time, candidate, "c2-source-clock:" + source]);
      await client.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
        VALUES($1,$2,'development_materials','development_clerk',$3,$4)`, [task, source, unassignedClerk?null:retainedClerk, candidate]);
      await client.query(`INSERT INTO digital_production_tasks(task_id,node_key,state,route_version,occurrence,route_instance_id,entered_at)
        VALUES($1,'development_materials','ready',1,1,$2,$3)`, [task, route, time.now]);
      await client.query(`INSERT INTO pattern_room_orders(order_id,status,current_round_id,created_by,creator_name,style_no)
        VALUES($1,'pending_assignment',$2,$3,'Synthetic designer',$4)`, [board, round, candidate, style]);
      const price = await client.query(`INSERT INTO pattern_room_rounds(round_id,order_id,status,category_id,price_version,
        category_name,unit,unit_price,quantity,agreed_amount,requested_by)
        SELECT $1,$2,'pending_assignment',p.price_id,p.version,p.name,p.unit,p.amount,1,p.amount,$3
        FROM pattern_room_prices p JOIN pattern_room_price_history h USING(price_id,version)
        WHERE p.kind='category' AND p.enabled ORDER BY p.sort_order LIMIT 1`, [round, board, candidate]);
      expect(price.rowCount).toBe(1);
      await client.query("INSERT INTO digital_development_pattern_links(source_id,order_id,linked_by) VALUES($1,$2,$3)", [source, board, candidate]);
      await client.query(`UPDATE digital_development_documents SET status='published',version=2,published_at=$2,task_id=$3,document=$4
        WHERE source_id=$1`, [source, time.now, task, JSON.stringify({ ...document,
        customerOrderDraft: { withOrder: false, order: { ...orderDraft, designStyleNo: style } } })]);
      await client.query(`INSERT INTO digital_quotation_documents(quote_id,source_id,version,document,assignments,assembly,updated_by)
        VALUES($1,$2,1,$4,$5,$6,$3)`, [craftFixture?.quoteId??randomUUID(), source, candidate,
        craftFixture?{rows:[{rowId:craftFixture.rowId,unit:"件",unitPrice:""}]}:{},
        JSON.stringify(craftFixture?[{rowId:craftFixture.rowId,technicalAssigneeId:null,priceAssigneeId:cutter,priceRole:"pattern_room_worker"}]:[]),
        {roundNumber:1,sourceVersion:2,...(craftFixture?{rows:{[craftFixture.rowId]:{kind:"craft",stage:"development",sourceRef:"craft:printing",basis:"fixture"}}}:{})}]);
      if (preConfirmation) {
        // This is upstream fixture data only (prior development publication).
        // Neither formal confirmation nor preparation adoption is fixture-written.
        await client.query(`INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response)
          VALUES($1,$2,'fixture-upstream-publication',repeat('c',64),$3)`, [candidate, "development:" + source + ":publish", {
          sourceId: source, productionOrderId: null, designStyleNo: style, temporaryStyleNo: null, customerCode: customer,
          developmentType: "头版", designerName: "C2 synthetic designer", version: 2, status: "published",
          document: { ...document, customerOrderDraft: { withOrder: false, order: { ...orderDraft, designStyleNo: style } } },
          publishedAt: time.now, taskId: task, canEdit: false, canRevise: false, roundNumber: 1, latestRoundNumber: 1,
          revisionSource: null, independentRevisions: false, materialEvents: [], materialReadiness: [],
          numberedIdentity: { orderNumber: style }, firstPublishNumbering: true, orderTimeEnabled: true, timelineSchemaVersion: 2,
        }]);
        if (!isolatedFixture) await client.query("COMMIT");
        return { order: null, source, date, style, customer };
      }
      await client.query("INSERT INTO production_order_roots(production_order_id,workflow_generation,created_by) VALUES($1,'digital_production_v1',$2)", [order, candidate]);
      const created = await audit("digital_order_created", order);
      const activated = await audit("digital_formal_order_time_activated", order);
      await client.query(`INSERT INTO digital_production_orders(production_order_id,source_id,source_version,source_round,customer_code,
        product_group,design_style_no,order_date,contract_delivery_date,primary_merchandiser_id,created_by,creation_hash,creation_event_id,line_count)
        VALUES($1,$2,2,1,$3,'男装',$4,'2027-01-09',$5,$6,$7,repeat('b',64),$8,2)`,
      [order, source, customer, style, date, merchant, candidate, created]);
      await client.query(`INSERT INTO digital_formal_order_standards(standard_id,version,nodes,created_by,reason)
        VALUES($1,coalesce((SELECT max(version) FROM digital_formal_order_standards),0)+1,'{}',$2,'C2 isolated order fixture')`, [standard, manager]);
      await client.query(`INSERT INTO digital_formal_order_time_plans(production_order_id,source_plan_id,standard_id,activation_event_id,plan)
        VALUES($1,$2,$3,$4,'{"version":"formal-order-time-v1"}')`, [order, plan, standard, activated]);
      await client.query("UPDATE digital_quotation_documents SET production_order_id=$1 WHERE source_id=$2", [order, source]);
      for (const [position, po, color, quantity] of [[1, "CANONICAL-PO-1", "蓝色", 3], [2, "CANONICAL-PO-2", "绿色", 4]] as const) {
        const line = randomUUID();
        await client.query(`INSERT INTO digital_production_po_lines(line_id,production_order_id,position,po_number,formal_style_no,
          color,customer_warehouse_arrival_date,size_count) VALUES($1,$2,$3,$4,$4,$5,$6,1)`, [line, order, position, po, color, date]);
        await client.query("INSERT INTO digital_production_po_sizes(line_id,size,quantity) VALUES($1,'M',$2)", [line, quantity]);
      }
      if (!isolatedFixture) await client.query("COMMIT");
      return { order, source, date, style, customer };
    } catch (error) {
      if (!isolatedFixture) await client.query("ROLLBACK");
      throw error;
    } finally {
      if (!isolatedFixture) client.release();
    }
  }

  it("pins development craft work and successive prices to the same published step, adopted approval and receipt", async () => {
    const quoteId=randomUUID(),rowId=randomUUID(),bogusStepId=randomUUID();
    const seeded=await seedInstructionOrder(merchandiser,true,false,false,false,{quoteId,rowId});
    const other=await seedInstructionOrder(merchandiser,true,false,false,false,{quoteId:randomUUID(),rowId:randomUUID(),foreign:true});
    const client=await db.connect();
    const at="2027-01-10T07:00:00.000Z";
    try{
      await client.query("BEGIN");
      await client.query("INSERT INTO access_security_policy(policy_key,dingtalk_corp_id) VALUES('primary',$1) ON CONFLICT DO NOTHING",[corp]);
      expect((await client.query("SELECT access_is_root_actor($1) AS allowed",[root])).rows[0]?.allowed).toBe(true);
      const original=(await client.query<{document:DevelopmentDocument}>(
        "SELECT document FROM digital_development_documents WHERE source_id=$1",[seeded.source])).rows[0]!.document;
      const basis=plannedNativeDevelopmentCraft(original)![0]!;
      const hash=nativeCraftRequirementFingerprint(basis);
      const reject=async (run:()=>Promise<unknown>,code="23514")=>{
        await client.query("SAVEPOINT bad_craft");
        try{await expect(run()).rejects.toMatchObject({code});}
        finally{await client.query("ROLLBACK TO SAVEPOINT bad_craft");await client.query("RELEASE SAVEPOINT bad_craft");}
      };
      const capture=(source:string,row:string)=>client.query(`INSERT INTO digital_development_craft_steps
        (step_id,source_id,round_number,document_version,position,step_key,kind,basis,quote_id,quote_row_id)
        VALUES($1,$2,1,2,1,'printing','printing',$3,$4,$5)`,[bogusStepId,source,basis,quoteId,row]);
      await reject(()=>capture(other.source,rowId));
      await reject(()=>capture(seeded.source,randomUUID()));
      const captured=await captureNativeDevelopmentCraft(client,seeded.source,2);
      expect(captured).toHaveLength(1);
      expect(captured[0]).toMatchObject({basis,quoteRowId:rowId});
      expect(await captureNativeDevelopmentCraft(client,seeded.source,2)).toEqual(captured);
      const stepId=captured[0]!.stepId;
      await reject(()=>client.query("UPDATE digital_development_craft_steps SET position=2 WHERE step_id=$1",[stepId]),"55000");

      const makeTask=async (attemptId:string,phase:"work"|"confirmation"|"receipt",source=seeded.source)=>{
        const task=randomUUID();
        const [kind,role,id]=phase==="work"?["development_printing","pattern_room_worker",cutter]:
          phase==="confirmation"?["development_craft_confirmation","sample_designer",candidate]:
          ["development_craft_clerk_receipt","development_clerk",retainedClerk];
        await client.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
          VALUES($1,$2,$3,$4,$5,$5)`,[task,source,kind,role,id]);
        await client.query(`INSERT INTO digital_production_tasks(task_id,node_key,route_version,occurrence,state,route_instance_id)
          VALUES($1,$2,1,1,'ready',$3)`,[task,kind,attemptId]);
        return task;
      };
      const addAttempt=async (n:number,choice:"initial"|"keep"|"requote",previousSample?:string,previousPrice?:string)=>{
        const attempt=randomUUID(),task=await makeTask(attempt,"work");
        await client.query(`INSERT INTO digital_development_craft_attempts
          (attempt_id,step_id,attempt_no,work_task_id,previous_sample_id,price_choice,original_decision_id)
          VALUES($1,$2,$3,$4,$5,$6,$7)`,[attempt,stepId,n,task,previousSample??null,choice,previousPrice??null]);
        await client.query("INSERT INTO digital_development_craft_task_positions VALUES($1,$2,'work')",[task,attempt]);
        return {attempt,task,identity:{sourceId:seeded.source,stepId,workTaskId:task}};
      };
      const revise=async (attempt:string,rev:number,amount:string,submitted:boolean,supplier?:string)=>{
        await client.query(`INSERT INTO digital_development_craft_quote_revisions
          (step_id,revision,attempt_id,basis_hash,quoted_by,submitted_to,unit_price,recorded_at,supplier_id,supplier_version,mode)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $9::uuid IS NOT NULL THEN 1 END,CASE WHEN $9::uuid IS NOT NULL THEN 'outsourced' ELSE 'in_house' END)`,
          [stepId,rev,attempt,hash,cutter,submitted?root:null,amount,at,supplier??null]);
      };
      const approve=async (rev:number,price:string)=>{
        const decision=randomUUID();
        await client.query(`INSERT INTO digital_development_craft_quote_decisions
          (decision_id,step_id,revision,decision,decided_by,decision_authority,decided_at)
          VALUES($1,$2,$3,'approved',$4,'root_superuser',$5)`,[decision,stepId,rev,root,at]);
        await client.query(`UPDATE digital_quotation_documents SET version=version+1,
          document=jsonb_set(document,'{rows,0,unitPrice}',to_jsonb($2::text)),
          price_sources=jsonb_build_object($3::text,jsonb_build_object('secondaryCraftDecisionId',$4::uuid))
          WHERE quote_id=$1`,[quoteId,price,rowId,decision]);
        return decision;
      };
      const fact=async (task:string,kind:string,body:Record<string,string>,actor:string)=>{
        const id=randomUUID();
        await client.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
           VALUES($1,$2,$3,1,$4,$5,$6)`,[id,seeded.source,task,kind,body,actor]);
        return id;
      };
      const actor=(id:string,role:string)=>({actorId:id,actorRoles:[role],authorizationCapability:"todo:view",
        authorizationCapabilities:["todo:view"],requestId:randomUUID()});
      await client.query(`INSERT INTO digital_development_material_verifications
        (source_id,round_number,version,document_version,task_id,entries,applied_entries,changed_by)
        SELECT source_id,1,1,version,task_id,'[]','[]',$2 FROM digital_development_documents WHERE source_id=$1`,[seeded.source,retainedClerk]);
      const settle=async (work:Awaited<ReturnType<typeof addAttempt>>,approval:string)=>{
        await client.query(`INSERT INTO digital_production_task_conditions(task_id,condition_key,stage)
          VALUES($1,'business_recorded','completion')`,[work.task]);
        const photo=randomUUID();
        await client.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at)
          VALUES($1,$2,'synthetic-craft.png','image/png',1,repeat('a',64),$3,'ready',$4)`,[photo,"synthetic/"+photo,cutter,at]);
        await client.query(`INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose)
          VALUES($1,$2,$3,'工艺回样照片')`,[photo,seeded.source,work.task]);
        const params={db:client,actor:actor(cutter,"pattern_room_worker"),source:seeded.source,key:randomUUID(),now:at,
          input:{taskId:work.task,stepId,note:"原本道完工",attachmentIds:[photo]}};
        await expect(completeNativeDevelopmentCraft({...params,actor:actor(retainedClerk,"development_clerk")})).rejects.toMatchObject({statusCode:404});
        const completed=await completeNativeDevelopmentCraft(params);
        expect(completed).toMatchObject({taskId:work.task,approvalId:approval});
        expect(await completeNativeDevelopmentCraft(params)).toEqual(completed);
        const handoverParams={...params,key:randomUUID(),actor:actor(candidate,"sample_designer"),
          input:{taskId:completed.reviewTaskId,stepId,note:"原设计确认",sampleFactId:completed.sampleFactId}};
        await expect(confirmNativeDevelopmentCraft({...handoverParams,input:{...handoverParams.input,sampleFactId:randomUUID()}})).rejects.toMatchObject({statusCode:409});
        const handed=await confirmNativeDevelopmentCraft(handoverParams);
        const receiptParams={...params,key:randomUUID(),actor:actor(retainedClerk,"development_clerk"),
          input:{taskId:handed.receiptTaskId,stepId,sampleFactId:completed.sampleFactId,handoverFactId:handed.handoverFactId,note:"原文员实收"}};
        const result=await receiveNativeDevelopmentCraft(receiptParams);
        expect(await receiveNativeDevelopmentCraft(receiptParams)).toEqual(result);
        await reject(()=>fact(handed.receiptTaskId,"工艺接收前退回",{stepId,reworkId:work.attempt,
          sampleFactId:completed.sampleFactId,handoverFactId:handed.handoverFactId},candidate),"23505");
        expect((await client.query(`SELECT attachment_id FROM digital_development_attachment_bindings
          WHERE source_id=$1 AND attachment_id=$2`,[seeded.source,photo])).rows).toEqual([{attachment_id:photo}]);
        return completed.sampleFactId;
      };

      const initial=await addAttempt(0,"initial");
      const wrong=await makeTask(randomUUID(),"receipt",other.source);
      await reject(()=>client.query("INSERT INTO digital_development_craft_task_positions VALUES($1,$2,'receipt')",[wrong,initial.attempt]));
      await revise(initial.attempt,1,"3.70",true);
      expect(await nativeCraftWorkPrice(client,initial.identity)).toBeNull();
      const firstApproval=await approve(1,"3.70");
      expect(await nativeCraftWorkPrice(client,initial.identity)).toMatchObject({decisionId:firstApproval,revision:1,unitPrice:"3.700000"});
      const board=(await client.query<{order_id:string;current_round_id:string;task_id:string}>(`SELECT o.order_id,o.current_round_id,d.task_id
        FROM digital_development_pattern_links l JOIN pattern_room_orders o USING(order_id)
        JOIN digital_development_documents d USING(source_id) WHERE l.source_id=$1`,[seeded.source])).rows[0]!;
      const boardRevision=async (round:number,document:DevelopmentDocument,marker=true)=>{
        const nativeRound=randomUUID();
        await client.query(`INSERT INTO pattern_room_rounds(round_id,order_id,round_type,round_index,status,category_id,price_version,category_name,
          unit,unit_price,quantity,agreed_amount,requested_by,request_reason,reason_category)
         SELECT $1,order_id,'rework',NULL,'pending_assignment',category_id,price_version,'打板返工','轮',NULL,NULL,NULL,
          requested_by,'本地合成版房复版','customer_change'
         FROM pattern_room_rounds WHERE round_id=$2`,[nativeRound,board.current_round_id]);
        await client.query(`INSERT INTO digital_development_rounds(source_id,round_number,based_on_round,document_version,basis_version,
          document,board_brief,route_id,native_order_id,native_round_id,material_task_id,created_by,published_at)
         VALUES($1,$2,$2-1,$2+1,$2,$3,'{}',$4,$5,$6,$7,$8,$9)`,[seeded.source,round,document,randomUUID(),board.order_id,nativeRound,board.task_id,candidate,at]);
        if(marker)await client.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
          VALUES($1,$2,$3,'development_round_published','digital_development',$4,$5)`,
         [randomUUID(),randomUUID(),candidate,seeded.source,{roundNumber:round,documentVersion:round+1,nativeRoundId:nativeRound,sameOrderBoardRevision:true}]);
      };
      // Changes only to the pattern instruction don't replace B's work task or price.
      await boardRevision(2,{...original,instructions:"只改板房胸围"});
      expect(await nativeCraftWorkPrice(client,initial.identity)).toMatchObject({decisionId:firstApproval,revision:1});
      await client.query("SAVEPOINT changed_craft");
      await boardRevision(3,{...original,craftRequirements:[{stepKey:"printing",part:"袖",specification:"新增要求",instructions:"改印花范围",attachmentIds:[]}]});
      expect(await nativeCraftWorkPrice(client,initial.identity)).toBeNull();
      await client.query("ROLLBACK TO SAVEPOINT changed_craft");
      await client.query("SAVEPOINT unproved_round");
      await boardRevision(3,original,false);
      expect(await nativeCraftWorkPrice(client,initial.identity)).toBeNull();
      await client.query("ROLLBACK TO SAVEPOINT unproved_round");
      expect(await nativeCraftWorkPrice(client,{...initial.identity,sourceId:other.source})).toBeNull();
      const firstSample=await settle(initial,firstApproval);
      expect(await nativeCraftPreviousSamplePrice(client,initial.identity,firstSample)).toMatchObject({decisionId:firstApproval});


      await client.query("SAVEPOINT returned_requote");
      const returned=await addAttempt(1,"requote",firstSample,firstApproval);
      await revise(returned.attempt,2,"8.90",true);
      expect(await nativeCraftPreviousSamplePrice(client,initial.identity,firstSample)).toBeNull();
      await client.query(`INSERT INTO digital_development_craft_quote_decisions
         (decision_id,step_id,revision,decision,decided_by,decision_authority,decided_at,reason)
         VALUES($1,$2,2,'returned',$3,'root_superuser',$4,'隔离样本原报价退回')`,[randomUUID(),stepId,root,at]);
      await client.query("UPDATE digital_development_craft_attempts SET restored_at=$2 WHERE attempt_id=$1",[returned.attempt,at]);
      expect(await nativeCraftWorkPrice(client,returned.identity)).toMatchObject({decisionId:firstApproval});
      const receivedReturned=await settle(returned,firstApproval);
      expect(await nativeCraftPreviousSamplePrice(client,returned.identity,receivedReturned)).toMatchObject({decisionId:firstApproval,unitPrice:"3.700000"});
      await client.query("ROLLBACK TO SAVEPOINT returned_requote");

      const restored=await addAttempt(1,"requote",firstSample,firstApproval);
      await revise(restored.attempt,2,"8.90",false);
      await reject(()=>approve(2,"8.90"));
      expect(await nativeCraftWorkPrice(client,restored.identity)).toBeNull();
      await client.query("UPDATE digital_development_craft_attempts SET restored_at=$2 WHERE attempt_id=$1",[restored.attempt,at]);
      expect(await nativeCraftWorkPrice(client,restored.identity)).toMatchObject({decisionId:firstApproval});
      const restoredSample=await settle(restored,firstApproval);
      expect(await nativeCraftPreviousSamplePrice(client,restored.identity,restoredSample)).toMatchObject({decisionId:firstApproval});
      expect(await nativeCraftPreviousSamplePrice(client,restored.identity,firstSample)).toBeNull();

      await client.query("SAVEPOINT keep_branch");
      const keptAgain=await addAttempt(2,"keep",restoredSample,firstApproval);
      expect(await nativeCraftWorkPrice(client,keptAgain.identity)).toMatchObject({decisionId:firstApproval,unitPrice:"3.700000"});
      await client.query("ROLLBACK TO SAVEPOINT keep_branch");
      const replacement=await addAttempt(2,"requote",restoredSample,firstApproval);
      const supplier=randomUUID();
      await client.query("INSERT INTO supplier_catalog_items(supplier_id,supplier_code,supplier_type) VALUES($1,'TEST-1224-FACTORY','factory')",[supplier]);
      const supplierRevision=async(version:number,active:boolean,crafts:string[])=>{
        await client.query(`SELECT set_config('dx_rework.supplier_version_event_id',$1,true),
          set_config('dx_rework.supplier_version_request_id',$2,true),
          set_config('dx_rework.supplier_version_authorization_capability','supplier_profile:write',true)`,[randomUUID(),randomUUID()]);
        await client.query(`INSERT INTO supplier_catalog_versions
          (supplier_id,version,supplier_name,active,contact_phone,notes,supported_crafts,change_reason,changed_by)
          VALUES($1,$2,'合成 #1224 工艺厂',$3,$4,$5,$6,'隔离版本回归',$7)`,
          [supplier,version,active,"000001"+version,"隔离备注 "+version,crafts,root]);
      };
      await supplierRevision(1,true,["印花"]);
      await revise(replacement.attempt,3,"4.10",true,supplier);
      await reject(()=>fact(replacement.task,"工艺完成",{stepId,reworkId:replacement.attempt,approvalId:firstApproval},cutter));
      expect(await nativeCraftWorkPrice(client,replacement.identity)).toBeNull();
      const newApproval=await approve(3,"4.10");
      expect(await nativeCraftWorkPrice(client,replacement.identity)).toMatchObject({decisionId:newApproval,revision:3,unitPrice:"4.100000"});
      // Contact-only changes must not strand the approved external work.
      await supplierRevision(2,true,["印花"]);
      expect(await nativeCraftWorkPrice(client,replacement.identity)).toMatchObject({decisionId:newApproval,revision:3,unitPrice:"4.100000"});
      await client.query("SAVEPOINT lost_factory_eligibility");
      await supplierRevision(3,false,["印花"]);
      expect(await nativeCraftWorkPrice(client,replacement.identity)).toBeNull();
      await supplierRevision(4,true,["印花"]);
      expect(await nativeCraftWorkPrice(client,replacement.identity)).toBeNull();
      await client.query("ROLLBACK TO SAVEPOINT lost_factory_eligibility");
      await client.query("SAVEPOINT different_business_profile");
      await supplierRevision(3,true,["绣花"]);
      expect(await nativeCraftWorkPrice(client,replacement.identity)).toBeNull();
      await client.query("ROLLBACK TO SAVEPOINT different_business_profile");
      await settle(replacement,newApproval);
      expect((await client.query(`SELECT r.supplier_id,r.supplier_version,d.decision_id FROM digital_development_craft_quote_revisions r
        JOIN digital_development_craft_quote_decisions d USING(step_id,revision) WHERE r.step_id=$1 AND r.revision=3`,[stepId])).rows)
        .toEqual([{supplier_id:supplier,supplier_version:1,decision_id:newApproval}]);
      expect((await client.query(`SELECT revision,unit_price::text AS price,submitted_to IS NOT NULL AS submitted
        FROM digital_development_craft_quote_revisions WHERE step_id=$1 ORDER BY revision`,[stepId])).rows).toEqual([
        {revision:1,price:"3.700000",submitted:true},{revision:2,price:"8.900000",submitted:false},{revision:3,price:"4.100000",submitted:true},
      ]);
    }finally{await client.query("ROLLBACK");client.release();}
  });

  it("appends a genuine second arrival inspection without replacing the first or ordering by reported time",async()=>{
    const formalStandards=async()=> (await db.query(
      "SELECT standard_id,version,nodes,reason FROM digital_formal_order_standards ORDER BY version")).rows;
    const before=await formalStandards();
    const client=await db.connect();
    try{
      // This fixture's order references a synthetic formal standard. Keep it
      // invisible to the later C2 test that sets up the first company standard.
      await client.query("BEGIN");
      const {order}=await seedInstructionOrder(merchandiser,false,false,false,false,undefined,{tag:"QC58",client});
      const receipt=randomUUID(),next=randomUUID(),first=randomUUID();
      const event=async(id:string,qualified:number,occurred:string,registered:string)=>client.query(`
        INSERT INTO digital_production_task_events (event_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload,recorded_at)
        VALUES($1,'order',$2,'garment_receipt_qc',$3,$4,'补报未核实',$5,$6)`,
       [id,order,revisionTailInspector,occurred,{receiptId:receipt,quantityVersion:receipt,quantity:2,qualifiedQuantity:qualified,
         problem:qualified<2?"合成初检一件开线":"",attachmentIds:[]},registered]);
      await event(first,1,"2027-01-10T06:45:00Z","2027-01-10T06:50:00Z");
      await event(next,2,"2027-01-10T06:35:00Z","2027-01-10T06:55:00Z");
      const events=await client.query(`SELECT event_id,payload->'qualifiedQuantity' AS qualified FROM digital_production_task_events
        WHERE resource_kind='order' AND event_kind='garment_receipt_qc' AND resource_id=$1 AND payload->>'receiptId'=$2
        ORDER BY recorded_at DESC,event_id DESC`,[order,receipt]);
      expect(events.rows).toEqual([{event_id:next,qualified:2},{event_id:first,qualified:1}]);
    }finally{
      try{await client.query("ROLLBACK");}
      finally{client.release();}
    }
    expect(await formalStandards()).toEqual(before);
  });

  it("uses the same published clerk task for authorized assignment after stopping, without self-claim or duplicates", async () => {
    const {source,style}=await seedInstructionOrder(merchandiser,true,false,false,true);
    const task=(await db.query<{task_id:string}>("SELECT task_id FROM digital_development_documents WHERE source_id=$1",[source])).rows[0]!.task_id;
    const path="/digital-production/tasks/"+task;
    const before=async()=> (await db.query(`SELECT a.assignee_id,t.state,
      (SELECT count(*)::int FROM digital_production_task_access WHERE source_id=$1 AND task_kind='development_materials') AS tasks,
      (SELECT count(*)::int FROM digital_production_task_events WHERE task_id=t.task_id AND event_kind='reassigned') AS dispatches,
      (SELECT count(*)::int FROM digital_quotation_documents WHERE source_id=$1) AS quotes,
      (SELECT count(*)::int FROM digital_order_time_plan_versions WHERE source_id=$1) AS plans
      FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id) WHERE t.task_id=$2`,[source,task])).rows[0];
    expect(await before()).toEqual({assignee_id:null,state:"ready",tasks:1,dispatches:0,quotes:1,plans:1});
    await withApi("stopped",async origin=>{
      const managerTask=await request(origin,manager,path);
      expect(managerTask.status).toBe(200);
      expect(await managerTask.json()).toMatchObject({taskId:task,sourceId:source,dispatchOnly:true,canExecute:false,identity:{designStyleNo:style}});
      for(const who of [retainedClerk,secondClerk,unrelatedMerchandiser]){
        expect((await request(origin,who,path)).status).toBe(404);
        expect((await request(origin,who,path+"/reassign",{assigneeId:who},"pr07-self-claim")).status).toBe(404);
      }
      expect((await request(origin,manager,path+"/reassign",{assigneeId:cutter},"pr07-wrong-role")).status).toBe(409);
      const otherPath="/digital-production/tasks/"+randomUUID()+"/reassign";
      expect((await request(origin,manager,otherPath,{assigneeId:retainedClerk},"pr07-wrong-task")).status).toBe(404);
      for(const key of ["pr07-dispatch","pr07-dispatch"]){
        const result=await request(origin,manager,path+"/reassign",{assigneeId:retainedClerk},key);
        expect(result.status).toBe(200);
        expect(await result.json()).toEqual({taskId:task,assigneeId:retainedClerk});
      }
      expect((await request(origin,manager,path+"/reassign",{assigneeId:secondClerk},"pr07-dispatch")).status).toBe(409);
      expect((await request(origin,manager,path+"/reassign",{assigneeId:secondClerk},"pr07-late-change")).status).toBe(409);
      expect((await request(origin,secondClerk,path)).status).toBe(404);
      const clerkTask=await request(origin,retainedClerk,path);
      expect(clerkTask.status).toBe(200);
      expect(await clerkTask.json()).toMatchObject({taskId:task,sourceId:source,canExecute:true,assigneeId:retainedClerk});
    });
    expect(await before()).toEqual({assignee_id:retainedClerk,state:"ready",tasks:1,dispatches:1,quotes:1,plans:1});
  },30_000);

  async function confirmInChromium(origin: string, sourceId: string, due: string, webPort: number | undefined) {
    const dir = process.env.DX_C2_ADOPTION_BROWSER_EVIDENCE;
    if (!dir || !webPort) return null;
    const script = fileURLToPath(new URL("../acceptance/m2b-first-development/c2_preparation_adoption.py", import.meta.url));
    const browser = spawn("python3", [script], { stdio: ["pipe", "pipe", "inherit"],
      env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: "1", DX_C2_ADOPTION_BROWSER_EVIDENCE: dir } });
    const chunks: Buffer[] = [];
    browser.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    try {
      const exited = new Promise<void>((resolve, reject) => {
        browser.once("error", reject);
        browser.once("exit", (code) => code === 0 ? resolve() : reject(Error(`C2 Chromium exited ${code}`)));
      });
      browser.stdin.end(JSON.stringify({ origin, webPort, sourceId, due, session: tokens.get(candidate) }));
      await exited;
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as { order: FormalOrderReceipt; command: unknown; key: string };
    } finally { await settled(browser); }
  }

  it("C3 read-only sourcing managers retain closure reads but cannot stop or close an order",async()=>{
    const pool=new pg.Pool({connectionString:scopedUrl.href,max:1});
    const order=randomUUID(),source=randomUUID(),revision="a".repeat(64);
    const actor={actorId:manager,actorRoles:["production_management"],requestId:randomUUID(),authorizationCapability:"digital_production:view"};
    try{
      // Session-local inputs only. Use the installed role and module-policy functions.
      for(const name of ["business_module_owner_bindings","digital_production_orders","digital_production_sources","digital_development_first_publications"])
        await pool.query(`CREATE TEMP TABLE ${name} AS SELECT * FROM ${name} WITH NO DATA`);
      await pool.query("INSERT INTO business_module_owner_bindings(member_key,user_id) VALUES('wu_yunfeng',$1)",[manager]);
      await pool.query("INSERT INTO digital_production_sources(source_id,created_by) VALUES($1,$2)",[source,candidate]);
      await pool.query("INSERT INTO digital_development_first_publications(source_id) VALUES($1)",[source]);
      await pool.query("INSERT INTO digital_production_orders(production_order_id,source_id) VALUES($1,$2)",[order,source]);
      expect((await pool.query("SELECT member_module_can_write($1,'sourcing') AS allowed",[manager])).rows[0].allowed).toBe(false);
      const control=new C3CompletedResourceControl(pool,async()=>false);
      const closure=new C3SpecialClosurePersistence(pool,async()=>({orderId:order,revision,canClose:false,outstanding:[]}));
      expect((await closure.read(actor,order)).orderId).toBe(order);
      for(const resource of [{kind:"order",id:order},{kind:"source",id:source}] as const)
        await expect.soft(control.control(actor,resource,"pause","只读管理岗不可停办","read-only")).rejects.toMatchObject({statusCode:403});
      await expect(closure.close(actor,order,{reason:"只读管理岗不可结案",expectedRevision:revision},"read-only")).rejects.toMatchObject({statusCode:403});
    }finally{await pool.end();}
  },30_000);

  it("C3 receiving rechecks the exact source and closure under lock even with an old selection",async()=>{
    const client=await db.connect();
    const [order,execution,supplier,line,cut,source,caseId,event,record,snapshot,shipment,creation]=[
      randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID(),
      randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID()] as const;
    const scope=JSON.stringify([order,execution,supplier,line,cut]);
    const input={scope,cuttingOrderId:cut,receivedDate:null};
    const actor={actorId:root,actorRoles:["root_superuser"],requestId:randomUUID(),authorizationCapability:"receiving:create"};
    const receiving=new C3GarmentReceiving(db,true);
    const admit=()=>receiving.admit(client,actor,input,null);
    try{
      await client.query("BEGIN");
      // Single issued PO, immutable dispatch and actual shipment. No production facts are changed.
      for(const name of ["digital_sourcing_po_bindings","digital_production_orders","digital_preparation_rule_adoptions",
        "digital_production_po_lines","sourcing_cases","sourcing_production_orders","sourcing_production_lines",
        "sourcing_approval_snapshot_lines","cutting_orders","current_cutting_style_options","operation_events",
        "sourcing_production_transitions","cutting_records","sourcing_production_shipments","digital_production_resource_lifecycle","digital_order_closures"])
        await client.query(`CREATE TEMP TABLE ${name} ON COMMIT DROP AS SELECT * FROM ${name} WITH NO DATA`);
      await client.query("INSERT INTO digital_sourcing_po_bindings(production_order_id,line_id,sourcing_case_id,position) VALUES($1,$2,$3,1)",[order,line,caseId]);
      await client.query("INSERT INTO digital_production_orders(production_order_id,source_id,creation_event_id) VALUES($1,$2,$3)",[order,source,creation]);
      await client.query(`INSERT INTO digital_preparation_rule_adoptions(resource_kind,resource_id,creation_event_id,rule_version,revision)
        VALUES('order',$1,$2,'production-readiness-20261101',1)`,[order,creation]);
      await client.query("INSERT INTO digital_production_po_lines(production_order_id,line_id) VALUES($1,$2)",[order,line]);
      await client.query("INSERT INTO sourcing_cases(sourcing_case_id) VALUES($1)",[caseId]);
      await client.query(`INSERT INTO sourcing_production_orders(sourcing_case_id,production_order_id,supplier_id,sourcing_approval_snapshot_id,operation_event_id,dispatched_at)
        VALUES($1,$2,$3,$4,$5,now())`,[caseId,execution,supplier,snapshot,event]);
      await client.query("INSERT INTO sourcing_production_lines(production_order_id,position,quantity) VALUES($1,1,3)",[execution]);
      await client.query("INSERT INTO sourcing_approval_snapshot_lines(sourcing_approval_snapshot_id,position,quantity) VALUES($1,1,3)",[snapshot]);
      await client.query("INSERT INTO cutting_orders(cutting_order_id,sourcing_case_id,sourcing_line_position) VALUES($1,$2,1)",[cut,caseId]);
      await client.query("INSERT INTO current_cutting_style_options(cutting_order_id,actual_cut_count) VALUES($1,3)",[cut]);
      await client.query("INSERT INTO cutting_records(cutting_order_id,cutting_record_id) VALUES($1,$2)",[cut,record]);
      await client.query(`INSERT INTO operation_events(event_id,action,entity_id,entity_type,after_state)
        VALUES($1,'sourcing.production.dispatch',$2,'sourcing_production_order',jsonb_build_object('nativeDispatch',
          jsonb_build_object('orderId',$3::uuid,'occurredAt',now(),'lines',$4::jsonb)))`,
        [event,execution,order,JSON.stringify([{lineId:line,position:1,quantity:3,cuttingRecordId:record}])]);
      await client.query(`INSERT INTO sourcing_production_transitions(production_order_id,sequence,operation_event_id,status)
        VALUES($1,1,$2,'in_production'),($1,2,$3,'shipped')`,[execution,event,shipment]);
      await client.query(`INSERT INTO sourcing_production_shipments(production_order_id,operation_event_id,recorded_quantity,shipped_on)
        VALUES($1,$2,3,(now() AT TIME ZONE 'Asia/Shanghai')::date)`,[execution,shipment]);
      await client.query("INSERT INTO digital_order_closures(production_order_id) VALUES($1)",[randomUUID()]);
      const supervisor={...actor,actorId:tail,actorRoles:["tail_supervisor"],authorizationCapabilities:["receiving:create"]};
      await expect(receiving.admit(client,supervisor,input,null)).rejects.toMatchObject({statusCode:403});
      const receiver={...supervisor,actorId:warehouse,actorRoles:["warehouse_receiver"]};
      expect(await receiving.admit(client,receiver,input,null)).toMatchObject({lineId:line});
      await expect(receiving.admit(client,{...receiver,authorizationCapabilities:[]},input,null)).rejects.toMatchObject({statusCode:403});
      await expect(receiving.admit(client,{...receiver,actorId:pack},input,null)).rejects.toMatchObject({statusCode:403});
      expect(await admit()).toMatchObject({lineId:line});
      await client.query("INSERT INTO digital_production_resource_lifecycle(source_id,state) VALUES($1,'paused')",[source]);
      await expect.soft(admit()).rejects.toMatchObject({statusCode:409});
      await client.query("UPDATE digital_production_resource_lifecycle SET state='active'");
      expect(await admit()).toMatchObject({lineId:line});
      await client.query("INSERT INTO digital_production_resource_lifecycle(order_id,state) VALUES($1,'cancelled')",[order]);
      await expect.soft(admit()).rejects.toMatchObject({statusCode:409});
      await client.query("DELETE FROM digital_production_resource_lifecycle");
      await client.query("INSERT INTO digital_order_closures(production_order_id) VALUES($1)",[order]);
      await expect(admit()).rejects.toMatchObject({statusCode:409});
    }finally{await client.query("ROLLBACK");client.release();}
  },30_000);

  it("C3 legacy rework requires the original publication, order audit and this receipt check, with stops taking priority",async()=>{
    const client=await db.connect();
    const orderId=randomUUID(),sourceId=randomUUID(),eventId=randomUUID(),receiptId=randomUUID();
    const scope={orderId,sourceId,inspection:{eventId,receiptId,quantityVersion:receiptId}};
    const read=()=>readC3ResourceLifecycle(client,scope);
    try{
      await client.query("BEGIN");
      // Projection-only fixtures isolate missing and mismatched historical evidence.
      // No changes to the suite's actual append-only audit or QC tables.
      for(const name of ["digital_production_orders","digital_development_first_publications","audit_events",
        "digital_production_resource_lifecycle","digital_order_closures","digital_production_task_events"]){
        await client.query(`CREATE TEMP TABLE ${name} ON COMMIT DROP AS SELECT * FROM ${name} WITH NO DATA`);
      }
      const publication=randomUUID(),creation=randomUUID();
      await client.query("INSERT INTO digital_production_orders(production_order_id,source_id,creation_event_id,created_by,source_version) VALUES($1,$2,$3,$4,3)",
        [orderId,sourceId,creation,candidate]);
      await client.query("INSERT INTO digital_development_first_publications(source_id,event_id) VALUES($1,$2)",[sourceId,publication]);
      await client.query(`INSERT INTO digital_production_task_events(event_id,resource_kind,resource_id,event_kind,payload)
        VALUES($1,'order',$2,'garment_receipt_qc',$3)`,[eventId,orderId,{receiptId,quantityVersion:receiptId}]);
      const audit=async(id:string,action:string,subject:string,details:object)=>client.query(`INSERT INTO audit_events
        (id,actor_id,entity_type,entity_id,action,after_state) VALUES($1,$2,'digital_production',$3,$4,$5)`,
      [id,candidate,subject,action,details]);
      await audit(publication,"digital_development_first_published",sourceId,{createdBy:candidate,workflowScope:"development_through_paper_v1"});
      expect(await read()).toBe("unknown");
      await audit(creation,"digital_order_created",orderId,{sourceId,sourceVersion:3});
      expect(await read()).toBe("active");
      expect(await readC3ResourceLifecycle(client,{orderId,sourceId})).toBe("unknown");
      expect(await readC3ResourceLifecycle(client,{...scope,sourceId:randomUUID()})).toBe("unknown");
      for(const field of ["eventId","receiptId","quantityVersion"]){
        expect(await readC3ResourceLifecycle(client,{...scope,inspection:{...scope.inspection,[field]:randomUUID()}})).toBe("unknown");
      }
      for(const id of [publication,creation]){
        await client.query("SAVEPOINT valid_audits");
        await client.query("UPDATE audit_events SET entity_id=$1 WHERE id=$2",[randomUUID(),id]);
        expect(await read()).toBe("unknown");
        await client.query("DELETE FROM audit_events WHERE id=$1",[id]);
        expect(await read()).toBe("unknown");
        await client.query("ROLLBACK TO valid_audits");
      }
      await client.query("INSERT INTO digital_production_resource_lifecycle(source_id,state) VALUES($1,'paused')",[sourceId]);
      expect(await read()).toBe("inactive");
      await client.query("UPDATE digital_production_resource_lifecycle SET state='active'");
      expect(await read()).toBe("active");
      await client.query("INSERT INTO digital_production_resource_lifecycle(order_id,state) VALUES($1,'cancelled')",[orderId]);
      expect(await read()).toBe("inactive");
      await client.query("DELETE FROM digital_production_resource_lifecycle");
      await client.query("INSERT INTO digital_order_closures(production_order_id) VALUES($1)",[orderId]);
      expect(await read()).toBe("inactive");
    }finally{await client.query("ROLLBACK");client.release();}
  },30_000);

  it("C2 normal formal confirmation, stopped publication, and publication-only merchant lookup", async () => {
    const { source, style, customer } = await seedInstructionOrder(merchandiser, true);
    const base = "/digital-production/sources/" + source;
    const now = new Date();
    const orderDate = beijingCalendarDate(now);
    const due = beijingCalendarDate(new Date(+now + 60 * 86_400_000));
    const command = { expectedSourceVersion: 2, order: { customerCode: customer, productGroup: "男装", designStyleNo: style,
      orderDate, contractDeliveryDate: due, requiresColorMatching: false, productionPlanning: { craftSteps: [], preshrink: false },
      lines: [{ formalPoNo: "FORMAL-SYNTHETIC-1", color: "蓝色", deliveryDate: due, sizes: [{ size: "M", quantity: 3 }] },
        { formalPoNo: "FORMAL-SYNTHETIC-2", color: "绿色", deliveryDate: due, sizes: [{ size: "M", quantity: 4 }] }] } };
    const poNumbers=command.order.lines.map(line=>line.formalPoNo);
    const lookup=(page:number)=>"/todos/merchandiser/orders?"+new URLSearchParams({search:poNumbers[1]!,page:String(page)});
    const legacyLookup="/sourcing/cases?"+new URLSearchParams({q:poNumbers[1]!,status:"pending",page:"1"});
    let originalLegacyListing:unknown;
    let formalOrderId="";
    let orderSnapshot:FirstInstructionDraft["order"]|undefined;
    const instructionPath=()=>"/digital-production/orders/"+formalOrderId+"/instruction";
    const publishedPath=(version:number)=>instructionPath()+"/published?version="+version;
    const expectDirectory=async(origin:string,who:string,page:number,publishedVersion:number|null,total:number)=>{
      const result=await request(origin,who,lookup(page));
      expect.soft(result.status,`merchant lookup page ${page} / expected total ${total}`).toBe(200);
      if(result.ok)expect(await result.json()).toEqual({page,pageSize:15,total,
        items:page===1&&total?[{orderId:formalOrderId,orderNumber:style,poNumbers,publishedVersion}]:[]});
    };
    const absence = async () => (await db.query(`SELECT
      (SELECT count(*)::int FROM digital_production_orders WHERE source_id=$1) AS orders,
      (SELECT count(*)::int FROM digital_production_tasks) AS tasks,
      (SELECT count(*)::int FROM cutting_orders) AS cutting,
      (SELECT count(*)::int FROM receiving_receipts) AS receiving,
      (SELECT count(*)::int FROM digital_warehouse_fabric_receipts r JOIN digital_production_orders o USING(production_order_id) WHERE o.source_id=$1) AS fabric,
      (SELECT count(*)::int FROM digital_instruction_versions i JOIN digital_production_orders o USING(production_order_id) WHERE o.source_id=$1) AS publication`, [source])).rows[0];
    const before = await absence();
    expect(before).toMatchObject({ orders: 0, fabric: 0, publication: 0 });
    await withApi(undefined, async origin => {
      expect((await request(origin, candidate, base + "/formal-order")).status).toBe(404);
      const legacy=await request(origin,merchandiser,legacyLookup);
      expect(legacy.status).toBe(200);
      originalLegacyListing=await legacy.json();
    });
    const webPort = process.env.DX_C2_ADOPTION_BROWSER_EVIDENCE ? await loopbackPort() : undefined;
    await withApi("accepting", async (origin, browserOrigin) => {
      const call = (id: string, path: string, body?: unknown, key?: string, method?: string) =>
        request(origin, id, path, body, key, method, browserOrigin);
      const settings = await call(manager, "/digital-production/formal-order-settings", { expectedVersion: 0,
        reason: "原入口隔离正式时效设置", nodes: Object.fromEntries(formalCompanyNodes.map(([id, , , kind]) => [id, { kind,
          minutes: kind === "work" || kind === "forecast" ? 60 : 0, calendar: "continuous", reminder: { enabled: false, percent: 70 },
          ...(kind === "offset" ? { days: 1 } : {}),
        }])) }, "c2-adoption-formal-clock", "PUT");
      expect(settings.status).toBe(200);
      const preview = await call(candidate, base + "/formal-order/check", command);
      expect(preview.status).toBe(200);
      expect(await preview.json()).toMatchObject({ feasibility: "sufficient" });
      expect((await call(unrelatedMerchandiser, base + "/confirm", command, "c2-adoption-denied")).status).toBe(403);
      expect(await absence()).toEqual(before);
      const chromium = await confirmInChromium(origin, source, due, webPort);
      const submitted = chromium?.command ?? command;
      const key = chromium?.key ?? "c2-adoption-confirmed";
      const response = chromium ? null : await call(candidate, base + "/confirm", submitted, key);
      if (response) expect(response.status).toBe(200);
      const order = chromium?.order ?? await response!.json() as FormalOrderReceipt;
      formalOrderId=order.productionOrderId;
      expect(order.sourceId).toBe(source);
      expect(order.lines.map(line => line.quantity)).toEqual([3, 4]);
      const table = (await db.query("SELECT to_regclass('digital_preparation_rule_adoptions') IS NOT NULL AS registered")).rows[0]?.registered;
      expect(table, "normal confirmation cannot produce the original preparation adoption on the old schema").toBe(true);
      const rows = async () => (await db.query(`SELECT a.resource_id,a.revision,a.rule_version,a.basis_revision,a.business_time,
        a.standards, a.adopted_by,a.acknowledged_by,e.action,e.actor_id,e.id AS event_id,
        (SELECT count(*)::int FROM digital_instruction_documents WHERE production_order_id=o.production_order_id) AS drafts
        FROM digital_preparation_rule_adoptions a JOIN digital_production_orders o ON o.production_order_id=a.resource_id
        JOIN audit_events e ON e.id=a.creation_event_id AND e.id=o.creation_event_id WHERE a.resource_id=$1`, [order.productionOrderId])).rows;
      const first = await rows();
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({ resource_id: order.productionOrderId, revision: 1, rule_version: "production-readiness-20261101",
        basis_revision: "creation:" + first[0].event_id, adopted_by: candidate, acknowledged_by: candidate,
        actor_id: candidate, action: "digital_order_created", standards: { draftMinutes: 1440, finalMinutes: 1440 }, drafts: 0 });
      for (const id of [key, "c2-adoption-retry"]) {
        const replay = await call(candidate, base + "/confirm", submitted, id);
        expect(replay.status).toBe(200);
        expect(await replay.json()).toEqual(order);
      }
      await expect(db.query(`INSERT INTO digital_preparation_rule_adoptions(adoption_id,resource_kind,resource_id,revision,rule_version,
        basis_revision,reason,standards,acknowledged_by,adopted_by,creation_event_id,business_time)
        SELECT $2,a.resource_kind,a.resource_id,a.revision,a.rule_version,'creation:'||p.activation_event_id::text,a.reason,
          a.standards,a.acknowledged_by,a.adopted_by,p.activation_event_id,a.business_time
        FROM digital_preparation_rule_adoptions a JOIN digital_formal_order_time_plans p ON p.production_order_id=a.resource_id
        WHERE a.resource_id=$1`, [order.productionOrderId, randomUUID()])).rejects.toMatchObject({ code: "23514" });
      await expect(db.query("UPDATE digital_preparation_rule_adoptions SET reason='invalid overwrite' WHERE resource_id=$1",
        [order.productionOrderId])).rejects.toMatchObject({ code: "55000" });
      const instruction = "/digital-production/orders/" + order.productionOrderId + "/instruction";
      expect((await call(merchandiser, instruction + "/publish", {}, "not-open")).status).toBe(404);
      const preparation=await call(manager, "/digital-production/orders/" + order.productionOrderId + "/bulk-preparation");
      expect(preparation.status).toBe(200);
      expect(await preparation.json()).not.toHaveProperty("publishedInstruction");
      expect(await rows()).toEqual(first);
      // Birth is signed by the actual formal confirmation above. The source
      // fixture existed before the flag; it must not acquire invented state.
      const authority=(await db.query(`SELECT resource_kind,resource_id,state,change_event_id FROM digital_production_resource_lifecycle
        WHERE resource_id IN ($1,$2) ORDER BY resource_kind`,[formalOrderId,source])).rows;
      expect(authority).toEqual([{resource_kind:"order",resource_id:formalOrderId,state:"active",change_event_id:first[0].event_id}]);
      expect(await readC3ResourceLifecycle(db,{orderId:formalOrderId,sourceId:source})).toBe("unknown");
      expect(await readC3ResourceLifecycle(db,{orderId:formalOrderId,sourceId:randomUUID()})).toBe("unknown");
      await expect(db.query(`INSERT INTO digital_production_resource_lifecycle(resource_kind,resource_id,state,changed_by,change_event_id,reason)
        VALUES('source',$1,'active',$2,$3,'不得挪用同单正式建单证据')`,[source,candidate,first[0].event_id]))
        .rejects.toMatchObject({code:"23514"});
      expect((await request(origin,manager,"/digital-production/lifecycle/order/"+formalOrderId,{action:"pause",reason:"不能提前开放公共办理"},"still-unregistered")).status).toBe(404);
      const after = await absence();
      expect(after).toEqual({ ...before, orders: 1 });
      if (chromium && process.env.DX_C2_ADOPTION_BROWSER_EVIDENCE) {
        await writeFile(join(process.env.DX_C2_ADOPTION_BROWSER_EVIDENCE, "original-formal-order-postgres.json"),
          JSON.stringify({ order, adoption: first[0], before, after, originalReplay: true,
            foreignAuditRejected: true, updateRejected: true, publishingAndReadbackClosed: true }, null, 2) + "\n", { mode: 0o600 });
      }
    }, true, webPort, false, true);
    await withApi("accepting",async origin=>{
      expect(formalOrderId).not.toBe("");
      const path="/digital-production/orders/"+formalOrderId+"/instruction";
      const view=await (await request(origin,merchandiser,path)).json() as FirstInstructionDraft;
      expect(view.readiness?.finalReasons).toContain("本单尚无当前实际收布的验布报告");
      expect(view.readiness?.finalReasons).toContain("本轮尾查、客户最终认可及有效技术尺寸复核未齐");
      const body:SaveFirstInstructionDraft={expectedVersion:view.version,orderVersion:view.order.version,
        sourceRound:view.sourceRound,expectedDevelopmentBasis:view.developmentBasis,document:view.document};
      const saved=await request(origin,merchandiser,path,body,"fresh-before-inspection","PUT");
      expect(saved.status).toBe(200);
      const draft=await saved.json() as FirstInstructionDraft;
      const rejected=await request(origin,merchandiser,path+"/publish",{expectedVersion:draft.version,
        orderVersion:draft.order.version,expectedDevelopmentBasis:draft.developmentBasis,
        expectedReadinessRevision:draft.readiness?.revision,expectedPatternRevision:null},"no-effective-inspection");
      expect(rejected.status).toBe(409);
      expect(await rejected.text()).toContain("本单尚无当前实际收布的验布报告");
      expect(await absence()).toEqual({...before,orders:1});
      const counts=(await db.query(`SELECT
        (SELECT count(*)::int FROM digital_instruction_versions WHERE production_order_id=$1) as snapshots,
        (SELECT count(*)::int FROM digital_instruction_preparation_bases WHERE production_order_id=$1) as basis,
        (SELECT count(*)::int FROM digital_production_commands WHERE command=$2) as receipts`,
        [formalOrderId,"instruction:"+formalOrderId+":publish"])).rows[0];
      expect(counts).toEqual({snapshots:0,basis:0,receipts:0});
      const next=await request(origin,manager,"/digital-production/orders/"+formalOrderId+"/bulk-preparation");
      expect(next.status).toBe(200);
      expect(await next.json()).toMatchObject({publishedInstruction:null});
    },true,undefined,true);

    await withApi("stopped",async origin=>{
      const path="/digital-production/orders/"+formalOrderId+"/instruction";
      const draft=await (await request(origin,merchandiser,path)).json() as FirstInstructionDraft;
      expect(draft).toMatchObject({version:1,publishedVersion:null,readiness:{technicalRevision:null}});
      orderSnapshot=draft.order;
      await expectDirectory(origin,merchandiser,1,null,1);
      expect((await request(origin,merchandiser,publishedPath(1))).status).toBe(404);
      expect(draft.readiness?.finalReasons).toContain("本轮尾查、客户最终认可及有效技术尺寸复核未齐");
      const input={expectedVersion:draft.version,orderVersion:draft.order.version,
        expectedDevelopmentBasis:draft.developmentBasis,expectedReadinessRevision:draft.readiness?.revision,expectedPatternRevision:null};
      const rejected=await request(origin,merchandiser,path+"/publish",input,"stopped-missing-readiness");
      expect(rejected.status).toBe(409);
      expect(await rejected.text()).toContain("本单尚无当前实际收布的验布报告");
      expect((await request(origin,unrelatedMerchandiser,path+"/publish",input,"stopped-unrelated")).status).toBe(404);
      const absentTask=randomUUID();
      const scopedReview={taskId:absentTask,expectedReviewVersion:1,finalCommentId:randomUUID(),finalCommentVersion:1,
        decision:"reuse",artifactSetId:randomUUID(),artifactVersion:1,note:"No original stopped review task"};
      // A valid body reaches the scoped reader; merely sending an invalid empty
      // body would not prove that the original assigned task is required.
      expect((await request(origin,cutter,base+"/execution/technical/size-reviews/"+absentTask)).status).toBe(404);
      expect((await request(origin,cutter,base+"/execution/technical/size-review",scopedReview,"stopped-no-original-review")).status).toBe(404);
      expect((await request(origin,candidate,base+"/execution/technical/comments")).status).toBe(404);
      const missingTailApproval={roundNumber:1,scopeRef:"整款",expectedVersion:0,isFinal:true,decision:"approved",
        text:"Cannot approve without the original confirmation task",evidenceRefs:[],evidenceNote:"Actual tail not complete",occurredAt:null};
      expect((await request(origin,candidate,base+"/execution/technical/comments",missingTailApproval,"stopped-no-original-confirmation")).status).toBe(404);
      expect(await absence()).toEqual({...before,orders:1});
    },true,undefined,true);

    // Stage an existing published snapshot, independently of the missing-readiness
    // write case above. The original Chromium scenario publishes the first
    // version through the merchant entry after stopping intake.
    const instruction="/digital-production/orders/"+formalOrderId+"/instruction";
    const bulk="/digital-production/orders/"+formalOrderId+"/bulk-preparation";
    const draft=await db.query(`SELECT document FROM digital_instruction_documents WHERE production_order_id=$1`,[formalOrderId]);
    expect(draft.rowCount).toBe(1);
    const official={...draft.rows[0].document,remarks:"正式制单 V1"};
    const order=orderSnapshot!;
    expect(order.productionOrderId).toBe(formalOrderId);
    const basis={sourceId:source};
    await db.query(`INSERT INTO digital_instruction_versions
      (production_order_id,version,order_version,document,order_snapshot,source_round,source_version,published_by)
      VALUES($1,1,1,$2,$3,1,2,$4)`,[formalOrderId,official,order,merchandiser]);
    await db.query(`INSERT INTO digital_instruction_preparation_bases
      (production_order_id,instruction_version,readiness_revision,technical_revision,basis_json)
      VALUES($1,1,'fixture-readiness','fixture-technical',$2)`,[formalOrderId,basis]);
    await db.query(`UPDATE digital_instruction_documents SET version=2,published_version=1,document=$2
      WHERE production_order_id=$1`,[formalOrderId,{...official,remarks:"未发布草稿 V2"}]);
    expect((await db.query(`SELECT count(*)::int AS total FROM digital_production_tasks t
      JOIN digital_production_task_access a USING(task_id)
      WHERE (a.production_order_id=$1 OR a.source_id=$2) AND a.assignee_id=$3 AND t.state='ready'`,
    [formalOrderId,source,merchandiser])).rows[0].total).toBe(0);
    await withApi(undefined,async origin=>{
      expect((await request(origin,merchandiser,lookup(1))).status).toBe(404);
      expect((await request(origin,merchandiser,publishedPath(1))).status).toBe(404);
      const oldDashboard=await request(origin,merchandiser,"/production-dashboard");
      expect(oldDashboard.status).toBe(200);
      expect(await oldDashboard.json()).not.toHaveProperty("scope");
      expect.soft((await request(origin,merchandiser,"/production-dashboard?motherOrderId="+formalOrderId)).status,
        "OFF must close the scoped production reader").toBe(404);
    },true);
    await withApi("stopped",async origin=>{
      const motherPath="/production-dashboard?motherOrderId="+formalOrderId;
      const mother=await request(origin,merchandiser,motherPath);
      expect(mother.status,"admitted formal mother without a production execution must be legitimately empty").toBe(200);
      expect(await mother.json()).toMatchObject({
        scope:{motherOrderId:formalOrderId,orderNumber:style,factories:[]},items:[],suppliers:[],events:[],totalCount:0,
        counts:{inProduction:0,completed:0,shipped:0,attention:0},
      });
      expect((await request(origin,unrelatedMerchandiser,motherPath)).status).toBe(404);
      expect((await request(origin,merchandiser,"/production-dashboard?motherOrderId=")).status).toBe(400);
      await expectDirectory(origin,merchandiser,1,1,1);
      await expectDirectory(origin,merchandiser,2,1,1);
      await expectDirectory(origin,unrelatedMerchandiser,1,null,0);
      const publication=await request(origin,merchandiser,publishedPath(1));
      expect.soft(publication.status,"owner can read the official snapshot for the order found by PO").toBe(200);
      if(publication.ok)expect(await publication.json()).toEqual({
        order,version:1,publishedVersion:1,sourceRound:1,developmentBasis:source+":1:2",canEdit:false,document:official,
      });
      expect((await request(origin,merchandiser,publishedPath(2))).status).toBe(404);
      expect((await request(origin,unrelatedMerchandiser,publishedPath(1))).status).toBe(404);
      const legacy=await request(origin,merchandiser,legacyLookup);
      expect(legacy.status).toBe(200);
      expect(await legacy.json()).toEqual(originalLegacyListing);
      const read=await request(origin,manager,bulk);
      expect(read.status).toBe(200);
      expect((await read.json()).publishedInstruction).toEqual({version:1,sourceRound:1,sourceVersion:2,document:official,order,basis});
      const unrelated=await request(origin,unrelatedMerchandiser,bulk);
      expect(unrelated.status).toBe(403);
      expect(await unrelated.json()).not.toHaveProperty("publishedInstruction");
      const stoppedDraft=await (await request(origin,merchandiser,instruction)).json() as FirstInstructionDraft;
      expect(stoppedDraft).toMatchObject({
        version:2,publishedVersion:1,document:{remarks:"未发布草稿 V2"},
      });
      expect(stoppedDraft).not.toHaveProperty("readiness");
      expect((await request(origin,merchandiser,instruction+"/publish",{
        expectedVersion:2,orderVersion:stoppedDraft.order.version,expectedDevelopmentBasis:stoppedDraft.developmentBasis,
        expectedReadinessRevision:"0".repeat(64),expectedPatternRevision:null,
      },"stopped-cannot-republish")).status).toBe(404);
      expect((await db.query(`SELECT version FROM digital_instruction_versions WHERE production_order_id=$1`,[formalOrderId])).rows)
        .toEqual([{version:1}]);
    },true,undefined,true);

    // At this point original order tasks are all terminal/absent. This
    // exercises the guarded write primitive, without exposing the general
    // Release route before its open-task activation and closure projection.
    const scope={orderId:formalOrderId,sourceId:source};
    const resource={kind:"order",id:formalOrderId} as const;
    const actor=(actorId:string,role:string)=>({actorId,actorRoles:[role],requestId:randomUUID(),authorizationCapability:"sourcing:view"});
    const writes=new C3CompletedResourceControl(db);
    const unrelated=actor(unrelatedMerchandiser,"order_merchandiser"),lead=actor(manager,"production_management");
    const own=actor(merchandiser,"order_merchandiser");
    expect(await readC3ResourceLifecycle(db,scope)).toBe("unknown");
    await expect(writes.control(lead,resource,"resume","缺少原暂停不能直接恢复","no-signed-pause"))
      .rejects.toMatchObject({statusCode:409});
    expect(await readC3ResourceLifecycle(db,scope)).toBe("unknown");
    await expect(writes.control(unrelated,resource,"pause","错单跟单拒绝","c3-denied")).rejects.toMatchObject({statusCode:403});
    expect(await writes.control(lead,resource,"pause","原晚段暂停","c3-pause")).toEqual({...resource,state:"paused"});
    expect(await writes.control(lead,resource,"pause","原晚段暂停","c3-pause")).toEqual({...resource,state:"paused"});
    await expect(writes.control(lead,resource,"pause","不允许同键变更原因","c3-pause")).rejects.toMatchObject({statusCode:409});
    expect(await readC3ResourceLifecycle(db,scope)).toBe("inactive");
    expect(await writes.control(own,resource,"resume","原跟单恢复","c3-resume")).toEqual({...resource,state:"active"});
    expect(await readC3ResourceLifecycle(db,scope)).toBe("unknown");
    expect(await writes.control(lead,resource,"cancel","原晚段取消","c3-cancel")).toEqual({...resource,state:"cancelled"});
    await expect(writes.control(lead,resource,"resume","终态不能恢复","c3-terminal")).rejects.toMatchObject({statusCode:409});
    expect(await readC3ResourceLifecycle(db,scope)).toBe("inactive");
    // This order has no eligible native dispatch or C3 receipt.
    // A genuine manager with no original proof must not produce a terminal fact.
    const closure=new C3SpecialClosurePersistence(db,projectC3Closure);
    await expect(closure.close(own,formalOrderId,{reason:"无权原跟单",expectedRevision:"a".repeat(64)},"deny-close"))
      .rejects.toMatchObject({statusCode:403});
    await expect(closure.close(lead,formalOrderId,{reason:"必须先核原结案依据",expectedRevision:"a".repeat(64)},"no-closure-basis"))
      .rejects.toMatchObject({statusCode:409});
    expect((await db.query("SELECT 1 FROM digital_order_closures WHERE production_order_id=$1",[formalOrderId])).rowCount).toBe(0);
    const rejected=await db.connect();
    try{
      await rejected.query("BEGIN");
      const forgedAudit=randomUUID(),revision="a".repeat(64),reason="隔离反例：无权角色直接写结案";
      const missing=["原实收未齐"];
      await rejected.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
        VALUES($1,$2,$3,'digital.order.special_close','digital_production_order',$4,$5)`,
        [forgedAudit,randomUUID(),merchandiser,formalOrderId,JSON.stringify({revision,reason,outstanding:missing})]);
      await expect(rejected.query(`INSERT INTO digital_order_closures(production_order_id,reason,outstanding,source_revision,closed_by,audit_event_id)
        VALUES($1,$2,$3,$4,$5,$6)`,[formalOrderId,reason,JSON.stringify(missing),revision,merchandiser,forgedAudit]))
        .rejects.toMatchObject({code:"42501"});
    }finally{await rejected.query("ROLLBACK");rejected.release();}
    expect((await db.query("SELECT 1 FROM digital_order_closures WHERE production_order_id=$1",[formalOrderId])).rowCount).toBe(0);
    expect((await db.query(`SELECT action FROM audit_events WHERE entity_id=$1
      AND action LIKE 'digital.resource.lifecycle.%' ORDER BY action`,[formalOrderId])).rows)
      .toEqual(["cancel","pause","resume"].map(action=>({action:"digital.resource.lifecycle."+action})));
  }, 90_000);

  async function seedStoppedPureTail(branch: true | "changes" | "board" | "return" | "foreign" | "position"){
    const craft=branch==="position"?{quoteId:randomUUID(),rowId:randomUUID(),positioning:true}:undefined;
    const { source } = await seedInstructionOrder(merchandiser, true, false, branch==="position"?false:branch,false,craft);
    if(craft)await captureNativeDevelopmentCraft(db,source,2);
    const paper = randomUUID(), sewing = randomUUID(), tail = randomUUID(), artifact = randomUUID();
    const plot = randomUUID(), photo = randomUUID(), at = branch==="position"?new Date(Date.now()-120_000).toISOString():"2027-01-10T00:00:00.000Z";
    const initial = await db.connect();
    try {
      await initial.query("BEGIN");
      const { document, task_id: materials, route_instance_id: route } = (await initial.query(`
        SELECT d.document,d.task_id,t.route_instance_id FROM digital_development_documents d
        JOIN digital_production_tasks t USING(task_id) WHERE d.source_id=$1`, [source])).rows[0];
      // The suite seeds only completed upstream prerequisites and the ready
      // photo. Tail completion and designer approval are exclusively real API writes.
      await initial.query(`UPDATE digital_production_tasks SET state='completed',completed_at=$2,
        completed_quality='现场登记',terminal_recorded_at=$2 WHERE task_id=$1`, [materials,at]);
      for (const [task, kind, role, assignee, state] of [
        [paper,"development_pattern","pattern_room_worker",cutter,"completed"],
        [sewing,"development_sewing","pattern_room_worker",cutter,"completed"],
        [tail,"development_tail_check","pattern_room_tail_inspector",revisionTailInspector,"ready"],
      ]) {
        await initial.query(`INSERT INTO digital_production_task_access
          (task_id,source_id,task_kind,required_role,assignee_id,created_by) VALUES($1,$2,$3,$4,$5,$6)`,
        [task,source,kind,role,assignee,candidate]);
        await initial.query(`INSERT INTO digital_production_tasks(task_id,node_key,state,route_version,occurrence,route_instance_id,entered_at,completed_at)
          VALUES($1,$2,$3,1,1,$4,$5,CASE WHEN $3='completed' THEN $5::timestamptz END)`, [task,kind,state,route,at]);
      }
      await initial.query("INSERT INTO digital_production_task_dependencies(task_id,predecessor_id) VALUES($1,$2)",[tail,sewing]);
      await initial.query("INSERT INTO digital_production_task_conditions(task_id,condition_key,stage) VALUES($1,'business_recorded','completion')",[tail]);
      let nativeRoundId:string|undefined;
      if(branch==="board"||branch==="return"){
        const native=(await initial.query<{order_id:string;current_round_id:string}>(`SELECT o.order_id,o.current_round_id
          FROM digital_development_pattern_links l JOIN pattern_room_orders o USING(order_id) WHERE l.source_id=$1`,[source])).rows[0]!;
        nativeRoundId=native.current_round_id;
        const person=(await initial.query<{person_id:string}>(
          "SELECT person_id FROM business_people WHERE app_user_id=$1 AND active AND person_type='internal'",[cutter])).rows[0]!;
        expect(person?.person_id).toBeTruthy();
        await initial.query("UPDATE pattern_room_orders SET status='pending_confirmation' WHERE order_id=$1",[native.order_id]);
        await initial.query(`UPDATE pattern_room_rounds SET status='pending_confirmation',assigned_at=$2,assigned_by=$3,completed_at=$2 WHERE round_id=$1`,
          [nativeRoundId,at,manager]);
        await initial.query(`INSERT INTO pattern_room_segments(segment_id,round_id,segment_index,person_id,worker_user_id,worker_name,person_type,amount,started_at,ended_at,worker_completed_at)
          SELECT $1,round_id,1,$2,$3,'隔离纸样工人','internal',agreed_amount,$4,$4,$4 FROM pattern_room_rounds WHERE round_id=$5`,
          [randomUUID(),person.person_id,cutter,at,nativeRoundId]);
        // Native node rows use the database clock. The development task fixture above uses the simulated business date.
        await initial.query(`INSERT INTO pattern_room_node_times(node_id,round_id,stage,entered_at)
          VALUES($1,$2,'pending_confirmation',CURRENT_TIMESTAMP-interval '1 minute')`,[randomUUID(),nativeRoundId]);
        await initial.query(`INSERT INTO operation_events(event_id,request_id,actor_id,actor_roles,authorization_capability,action,entity_type,entity_id,after_state)
          VALUES($1,$2,$3,ARRAY['sample_designer'],'pattern_room:orders:create','pattern_room.order.submitted','pattern_room_order',$4,$5)`,
          [randomUUID(),randomUUID(),candidate,native.order_id,JSON.stringify({orderId:native.order_id,roundId:nativeRoundId,
            value:{developmentSourceId:source,developmentRound:1}})]);
        await initial.query(`INSERT INTO digital_development_material_verifications(source_id,round_number,document_version,version,
          task_id,entries,applied_entries,changed_by) VALUES($1,1,2,1,$2,'[]','[]',$3)`,[source,materials,retainedClerk]);
        await initial.query("INSERT INTO digital_production_task_dependencies(task_id,predecessor_id) VALUES($1,$2)",[paper,materials]);
      }
      await initial.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
        VALUES($1,$2,$3,1,'车板完成',$4,$5)`,[randomUUID(),source,sewing,JSON.stringify(nativeRoundId?{nativeRoundId}:{}),cutter]);
      for (const [id,task,mime,u,kind,bound] of [[plot,paper,"application/octet-stream",cutter,"纸样成果",true],
        [photo,tail,"image/png",revisionTailInspector,"尾查照片",false]] as const) {
        await initial.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,
          uploaded_by,entity_type,entity_id,status,ready_at)
          VALUES($1,$2,CASE WHEN $5 THEN 'synthetic-tail54.plt' ELSE 'synthetic-tail54.png' END,$3,24,repeat('a',64),$4,CASE WHEN $5 THEN 'digital_development' END,
          CASE WHEN $5 THEN $6 END,'ready',$7)`,[id,"isolated/"+id,mime,u,bound,source,at]);
        if(bound)await initial.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",[id,source,u]);
        await initial.query("INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose) VALUES($1,$2,$3,$4)",[id,source,task,kind]);
      }
      await initial.query(`INSERT INTO digital_development_artifact_heads
        (artifact_set_id,source_id,round_number,scope_ref,current_version,published_version) VALUES($1,$2,1,'整款',1,1)`,[artifact,source]);
      const material=DevelopmentDocumentSchema.parse(document).materials[0];
      const body = {baseSizeTable:{unit:"cm",sizes:["M"],baseSize:"M",gradingNote:"",templateRef:null,
        measurements:[{pointId:randomUUID(),name:"胸围",method:"平量",tolerance:"0.5",values:["98"]}]},
        consumptionRows:material?[{materialId:material.materialId,unit:"米",consumption:"1.5"}]:[],pltAttachmentIds:[plot],basedOnFinalComment:null,note:""};
      await initial.query(`INSERT INTO digital_development_artifact_versions
        (artifact_set_id,version,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,body,created_by,created_at)
        VALUES($1,1,$2,1,'整款',$3,'published',2,$4,$5,$6,$7)`,
      [artifact,source,paper,technicalDocumentFingerprint(DevelopmentDocumentSchema.parse(document)),body,cutter,at]);
      await initial.query("COMMIT");
    } catch (error) { await initial.query("ROLLBACK"); throw error; } finally { initial.release(); }

    const path = "/digital-production/sources/" + source + "/execution";
    const payload = { taskId: tail, result: "通过", note: "本轮原样衣实际尾查", attachmentIds: [photo],
      measurements:[{name:"胸围",values:["98"]}],expectedArtifact:{id:artifact,version:1},
      craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,actualTime:{precision:"unknown"} };
    return {source,path,payload,tail,artifact,plot,paper};
  }

  it("lets only the original designer use a saved PDF on the same original positioning task",async()=>{
    const {source,path,artifact,paper}=await seedStoppedPureTail("position");
    const task=randomUUID(),file=randomUUID(),route=randomUUID();
    const at=new Date(Date.now()-60_000).toISOString();
    await db.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
      VALUES($1,$2,'development_positioning','sample_designer',$3,$3)`,[task,source,candidate]);
    await db.query(`INSERT INTO digital_production_tasks(task_id,node_key,state,route_version,occurrence,route_instance_id,entered_at,entered_quality)
      VALUES($1,'development_positioning','ready',1,1,$2,$3,'现场登记')`,[task,route,at]);
    await db.query("INSERT INTO digital_production_task_dependencies(task_id,predecessor_id) VALUES($1,$2)",[task,paper]);
    await db.query("INSERT INTO digital_production_task_conditions(task_id,condition_key,stage) VALUES($1,'business_recorded','completion')",[task]);
    await db.query(`INSERT INTO digital_development_execution_facts(fact_id,source_id,task_id,kind,payload,actor_id)
      VALUES($1,$2,$3,'纸样完成',$4,$5)`,[randomUUID(),source,paper,{artifactRef:{id:artifact,version:1}},cutter]);
    await withApi("stopped",async origin=>{
      const url=path+"/craft-handoff/"+task;
      expect((await request(origin,cutter,url)).status).toBe(404);
      const original=await request(origin,candidate,url);
      expect(original.status).toBe(200);
      const view=await original.json();
      expect(view).toMatchObject({taskId:task,artifact:{id:artifact,version:1},images:[],staged:[],steps:[{label:"印花"}]});
      const step=view.steps[0].id;
      // This fixture represents the ready original bytes after object-store verification. Playwright covers the real upload.
      await db.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at)
        VALUES($1,$2,'synthetic-position.pdf','application/pdf',100,repeat('a',64),$3,'ready',$4)`,[file,"isolated/"+file,candidate,at]);
      await db.query(`INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose)
        VALUES($1,$2,$3,'定位图')`,[file,source,task]);
      expect(await (await request(origin,candidate,url)).json()).toMatchObject({staged:[{id:file,name:"synthetic-position.pdf"}]});
      const submit=path+"/craft-position/complete";
      const input={taskId:task,artifactSetId:artifact,artifactVersion:1,note:"补本道原定位文件",attachmentIds:[file]};
      expect((await request(origin,candidate,submit,{...input,uploadedPositioning:[{attachmentId:file,stepId:randomUUID()}]},"wrong-step")).status).toBe(409);
      expect((await request(origin,cutter,submit,{...input,uploadedPositioning:[{attachmentId:file,stepId:step}]},"wrong-role")).status).toBe(404);
      const scoped={...input,uploadedPositioning:[{attachmentId:file,stepId:step}]};
      const completed=await request(origin,candidate,submit,scoped,"same-positioning");
      expect(completed.status,await completed.clone().text()).toBe(200);
      const receipt=await completed.json();
      expect(await (await request(origin,candidate,submit,scoped,"same-positioning")).json()).toEqual(receipt);
      const stored=await db.query(`SELECT f.payload FROM digital_development_route_facts f
        JOIN digital_development_attachment_bindings b ON b.source_id=f.source_id AND b.attachment_id=$3
        WHERE f.source_id=$1 AND f.task_id=$2 AND f.kind='定位图确认'`,[source,task,file]);
      expect(stored.rows).toMatchObject([{payload:{documentVersion:2,attachmentIds:[file],stepAttachments:{[step]:[file]}}}]);
    });
  },45_000);

  it("stopped pure development lets the assigned original tail and designer continue without a formal order", async () => {
    const {source,path,payload,tail,artifact}=await seedStoppedPureTail(true);
    const approval = {roundNumber:1,scopeRef:"整款",expectedVersion:0,isFinal:true,decision:"approved",
      text:"隔离客户认可",evidenceRefs:[],evidenceNote:"原设计师登记",occurredAt:null};
    await withApi("stopped", async origin => {
      expect((await request(origin,revisionTailInspector,"/digital-production/tasks/"+tail)).status).toBe(200);
      const basis=await request(origin,revisionTailInspector,path+"/tail-check/"+tail);
      expect(basis.status,"assigned inspector can read the same task that appeared in My Tasks").toBe(200);
      expect(await basis.json()).toMatchObject({sourceId:source,taskId:tail,canSubmit:true,measurementBasis:{artifact:{id:artifact,version:1}}});
      expect((await request(origin,cutter,path+"/tail-check/"+tail)).status).toBe(404);
      expect((await request(origin,revisionTailInspector,path.replace(source,randomUUID())+"/tail-check/"+tail)).status).toBe(404);
      expect((await request(origin,revisionTailInspector,path+"/route",{...payload,result:"退回"},"not-open")).status).toBe(400);
      const response=await request(origin,revisionTailInspector,path+"/route",payload,"same-original-tail");
      expect(response.status).toBe(200);
      const saved=await response.json();
      expect(saved).toMatchObject({taskId:tail,state:"completed",nextTaskId:expect.any(String)});
      expect(await (await request(origin,revisionTailInspector,path+"/route",payload,"same-original-tail")).json()).toEqual(saved);
      const designer=await request(origin,candidate,"/digital-production/tasks/"+saved.nextTaskId);
      expect(await designer.json()).toMatchObject({taskId:saved.nextTaskId,sourceId:source,routeVersion:1,assigneeId:candidate});
      expect((await request(origin,manager,path+"/technical/comments",approval,"not-assigned")).status).toBe(403);
      const final=await request(origin,candidate,path+"/technical/comments",approval,"original-designer");
      expect(final.status).toBe(200);
      const approved=await final.json();
      expect(await (await request(origin,candidate,path+"/technical/comments",approval,"original-designer")).json()).toEqual(approved);
      const review=await request(origin,cutter,path+"/technical/size-reviews/"+approved.reviewTaskId);
      expect(await review.json()).toMatchObject({taskId:approved.reviewTaskId,canReuse:true,comment:{commentId:approved.commentId}});
      expect((await request(origin,candidate,path+"/technical/comments",{...approval,decision:"changes_required"},"not-a-new-first-comment")).status).toBe(409);
      const done=await request(origin,cutter,path+"/technical/size-review",{taskId:approved.reviewTaskId,expectedReviewVersion:1,
        finalCommentId:approved.commentId,finalCommentVersion:1,decision:"reuse",artifactSetId:artifact,artifactVersion:1,note:"原普通尾查后的有效纸样"},
        "original-ordinary-first-review");
      expect(done.status,await done.clone().text()).toBe(200);
      const {customer_code:customerCode}=(await db.query("SELECT customer_code FROM digital_production_sources WHERE source_id=$1",[source])).rows[0];
      const {fact_id:tailFactId}=(await db.query("SELECT fact_id FROM digital_development_route_facts WHERE task_id=$1 AND kind='尾查通过'",[tail])).rows[0];
      expect(await C2NativeTechnicalReview.effectiveInstructionBasis(db,source,1,2,customerCode))
        .toMatchObject({state:"effective",sourceId:source,tailFactId});
    });
    expect((await db.query(`SELECT
      (SELECT count(*)::int FROM digital_development_route_facts WHERE source_id=$1 AND kind='尾查通过') AS tail,
      (SELECT count(*)::int FROM digital_production_task_access WHERE source_id=$1 AND task_kind='development_confirmation') AS confirmation,
      (SELECT count(*)::int FROM digital_development_final_comments WHERE source_id=$1) AS approval,
      (SELECT count(*)::int FROM digital_development_size_review_requests WHERE source_id=$1) AS review,
      (SELECT count(*)::int FROM digital_production_orders WHERE source_id=$1) AS formal`,[source])).rows[0])
      .toEqual({tail:1,confirmation:1,approval:1,review:1,formal:0});
  },90_000);

  it("records an admitted stopped tail return only once and does not deliver an early designer confirmation", async () => {
    const present=(await db.query("SELECT 1 FROM business_people WHERE app_user_id=$1 AND active AND person_type='internal'",[cutter])).rowCount;
    if(!present)await withApi("stopped",async origin=>{
      const add=await request(origin,root,"/master-data/people",{personType:"internal",appUserId:cutter,displayName:"隔离纸样工人",reason:"尾查退回隔离前置"});
      expect(add.status,await add.clone().text()).toBe(201);
    });
    const {source,path,payload,tail}=await seedStoppedPureTail("return");
    const input={...payload,result:"退回",note:"原尾查记录车缝问题",returnNodes:["车板"],problemCategories:["车缝"]};
    await withApi("stopped",async origin=>{
      const before=await request(origin,revisionTailInspector,path+"/tail-check/"+tail);
      expect(before.status,await before.clone().text()).toBe(200);
      expect(await before.json()).toMatchObject({state:"ready",canReturn:true});
      expect((await request(origin,cutter,path+"/route",input,"tail-return-wrong-role")).status).toBe(404);
      const response=await request(origin,revisionTailInspector,path+"/route",input,"original-tail-return");
      expect(response.status,await response.clone().text()).toBe(200);
      const receipt=await response.json();
      expect(receipt).toMatchObject({taskId:tail,state:"completed",nextTaskId:null});
      expect(await (await request(origin,revisionTailInspector,path+"/route",input,"original-tail-return")).json()).toEqual(receipt);
      const after=await request(origin,revisionTailInspector,path+"/tail-check/"+tail);
      expect(await after.json()).toMatchObject({state:"completed",result:{result:"退回"}});
      const rows=await db.query(`SELECT
        (SELECT count(*)::int FROM digital_development_patch_issues WHERE source_id=$1 AND tail_task_id=$2) issues,
        (SELECT count(*)::int FROM digital_development_route_facts WHERE source_id=$1 AND task_id=$2 AND kind='尾查退回') returns,
        (SELECT count(*)::int FROM digital_production_task_access WHERE source_id=$1 AND task_kind='development_confirmation') confirmation,
        (SELECT count(*)::int FROM digital_development_rounds WHERE source_id=$1) rounds`,[source,tail]);
      expect(rows.rows).toEqual([{issues:1,returns:1,confirmation:0,rounds:0}]);

      const supervisor=randomUUID();
      await user(supervisor,"tail-return-evidence-supervisor",[]);
      const grant=await request(origin,root,"/access/role-assignments",{userId:supervisor,roleCode:"pattern_room_supervisor",reason:"尾查依据隔离复验"});
      expect(grant.status,await grant.clone().text()).toBe(201);
      const {assignment_id:assignmentId}=(await db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='pattern_room_supervisor' AND revoked_at IS NULL",[supervisor])).rows[0];
      try{
        const {order_id:orderId}=(await db.query("SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1",[source])).rows[0];
        const original="/pattern-room/orders/"+orderId,returns=original+"/development-tail-return";
        const photo=payload.attachmentIds[0];
        const evidence={note:input.note,returnNodes:input.returnNodes,problemCategories:input.problemCategories,
          photos:[{attachmentId:photo,name:"synthetic-tail54.png"}]};
        const forSupervisor=await request(origin,supervisor,returns);
        expect(forSupervisor.status,await forSupervisor.clone().text()).toBe(200);
        expect(await forSupervisor.json()).toMatchObject([{issueId:receipt.issueId,tailReturn:evidence}]);
        expect((await request(origin,cutter,returns+"/"+receipt.issueId+"/photos/"+photo)).status).toBe(404);
        expect((await request(origin,supervisor,returns+"/"+receipt.issueId+"/photos/"+randomUUID())).status).toBe(404);
        const judge=await request(origin,supervisor,returns,{issueId:receipt.issueId,expectedVersion:1,decision:"patch",
          reusableArtifacts:true,reason:"原尺寸有效，补车缝"},"confirm-tail-return-scope");
        expect(judge.status,await judge.clone().text()).toBe(200);
        const work=await judge.json();
        expect(work).toMatchObject({roundNumber:1,decision:"patch"});
        const native=await (await request(origin,supervisor,original)).json();
        const {person_id:personId}=(await db.query("SELECT person_id FROM business_people WHERE app_user_id=$1 AND active AND person_type='internal'",[cutter])).rows[0];
        const assign=await request(origin,supervisor,original+"/assign",{roundId:native.currentRoundId,version:native.version,personId,amount:"18"},"assign-evidence-work");
        expect(assign.status,await assign.clone().text()).toBe(200);
        const workerUrl=path+"/tail-patch/work/"+work.taskId;
        const forWorker=await request(origin,cutter,workerUrl);
        expect(forWorker.status,await forWorker.clone().text()).toBe(200);
        expect(await forWorker.json()).toMatchObject({roundNumber:1,taskId:work.taskId,tailReturn:evidence});
        expect((await request(origin,retainedClerk,workerUrl+"/return-photos/"+photo)).status).toBe(404);
        expect((await request(origin,cutter,workerUrl+"/return-photos/"+randomUUID())).status).toBe(404);
        const facts=await db.query(`SELECT after_state->'value' value FROM operation_events WHERE action='pattern_room.order.rework_requested'
          AND entity_id=$1 AND after_state->>'roundId'=$2`,[orderId,native.currentRoundId]);
        expect(facts.rows).toMatchObject([{value:{tailIssueId:receipt.issueId,developmentNodes:input.returnNodes,
          developmentProblems:input.problemCategories,developmentProblem:input.note,attachments:expect.not.arrayContaining([photo])}}]);

        // Continue the same existing roles, without creating or publishing any formal order.
        const {customer_code:customerCode}=(await db.query("SELECT customer_code FROM digital_production_sources WHERE source_id=$1",[source])).rows[0];
        const basis=()=>C2NativeTechnicalReview.effectiveInstructionBasis(db,source,1,2,customerCode);
        const pending={state:"pending",sourceId:source,roundNumber:1};
        expect(await basis()).toEqual(pending);
        const stagedPhoto=async(taskId:string,who:string,purpose:string)=>{
          const id=randomUUID();
          await db.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at)
            VALUES($1,$2,'synthetic-patch-primary.png','image/png',24,repeat('a',64),$3,'ready',CURRENT_TIMESTAMP)`,[id,"isolated/"+id,who]);
          await db.query("INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose) VALUES($1,$2,$3,$4)",
            [id,source,taskId,purpose]);
          return id;
        };
        const refuseWithoutSuccessor=async(who:string,taskId:string,photoId:string,purpose:string,submit:()=>Promise<Response>)=>{
          const employee="/employee-access/employees/"+who;
          const stopped=await request(origin,root,employee+"/disable",{reason:"隔离测试原后岗临时失效"});
          expect(stopped.status,await stopped.clone().text()).toBe(204);
          try{
            const refused=await submit();
            expect(refused.status,await refused.clone().text()).toBe(409);
            const still=(await db.query(`SELECT t.state,a.entity_id,
              (SELECT count(*)::int FROM digital_development_route_facts f WHERE f.task_id=t.task_id) facts,
              (SELECT count(*)::int FROM digital_development_patch_tasks p WHERE p.issue_id=$3 AND p.purpose=$4) successors
              FROM digital_production_tasks t CROSS JOIN attachments a WHERE t.task_id=$1 AND a.attachment_id=$2`,
              [taskId,photoId,receipt.issueId,purpose])).rows[0];
            expect(still).toEqual({state:"ready",entity_id:null,facts:0,successors:0});
          }finally{
            const restored=await request(origin,root,employee+"/restore",{reason:"隔离测试原后岗恢复"});
            expect(restored.status,await restored.clone().text()).toBe(204);
            // The real disable command revoked the old session. The isolated test resumes with a fresh session for the same person.
            const token=randomBytes(32).toString("hex");
            tokens.set(who,token);
            await db.query("INSERT INTO auth_sessions(id,token_hash,user_id,expires_at) VALUES($1,$2,$3,CURRENT_TIMESTAMP+interval '30 minutes')",
              [randomUUID(),createHmac("sha256",sessionSecret).update(token).digest("hex"),who]);
          }
        };
        const workPhoto=await stagedPhoto(work.taskId,cutter,"补做成果");
        const submitWork=()=>request(origin,cutter,workerUrl,{taskId:work.taskId,note:"只补原车缝",attachmentIds:[workPhoto]},"complete-evidence-work");
        await refuseWithoutSuccessor(revisionTailInspector,work.taskId,workPhoto,"tail",submitWork);
        const workDone=await submitWork();
        expect(workDone.status,await workDone.clone().text()).toBe(200);
        const {nextTaskId:recheckId}=await workDone.json();
        const inspectPhoto=await stagedPhoto(recheckId,revisionTailInspector,"尾查照片");
        const submitReinspection=()=>request(origin,revisionTailInspector,path+"/tail-patch/tail/"+recheckId,
          {taskId:recheckId,note:"同轮原尾查复检通过",attachmentIds:[inspectPhoto],
            measurements:payload.measurements,expectedArtifact:payload.expectedArtifact},"complete-evidence-reinspection");
        await refuseWithoutSuccessor(candidate,recheckId,inspectPhoto,"confirmation",submitReinspection);
        const recheck=await submitReinspection();
        expect(recheck.status,await recheck.clone().text()).toBe(200);
        const {nextTaskId:confirmationId}=await recheck.json();
        const internal=await request(origin,candidate,path+"/design-confirmation",
          {taskId:confirmationId,roundNumber:1,documentVersion:2,note:"同轮内部交接已完成"},"complete-evidence-confirmation");
        expect(internal.status,await internal.clone().text()).toBe(200);
        const approval=await request(origin,candidate,path+"/technical/comments",
          {roundNumber:1,scopeRef:"整款",expectedVersion:0,isFinal:true,decision:"approved",text:"原客户实际认可补做结果",
            evidenceRefs:[],evidenceNote:"按原设计岗登记",occurredAt:null},"approve-evidence-after-reinspection");
        expect(approval.status,await approval.clone().text()).toBe(200);
        const {reviewTaskId,commentId}=await approval.json();
        expect(await basis()).toEqual(pending);
        const technical=await request(origin,cutter,path+"/technical/size-review",
          {taskId:reviewTaskId,expectedReviewVersion:1,finalCommentId:commentId,finalCommentVersion:1,decision:"reuse",
            artifactSetId:payload.expectedArtifact.id,artifactVersion:payload.expectedArtifact.version,note:"原技术岗沿用同轮有效资料"},
          "complete-size-review-after-reinspection");
        expect(technical.status,await technical.clone().text()).toBe(200);
        const {reviewId,version:reviewVersion}=await technical.json();
        const {fact_id:tailFactId}=(await db.query("SELECT fact_id FROM digital_development_route_facts WHERE source_id=$1 AND task_id=$2 AND kind='尾查通过'",
          [source,recheckId])).rows[0];
        expect(await basis()).toEqual({state:"effective",sourceId:source,roundNumber:1,tailFactId,finalComment:{id:commentId,version:1},
          review:{id:reviewId,version:reviewVersion},artifact:payload.expectedArtifact});
        const mismatch=await db.connect();
        try{
          await mismatch.query("BEGIN");
          const unlinked=randomUUID();
          await mismatch.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
            VALUES($1,$2,'development_patch_tail_check','pattern_room_tail_inspector',$3,$3)`,[unlinked,source,revisionTailInspector]);
          await mismatch.query(`INSERT INTO digital_production_tasks(task_id,route_instance_id,node_key,state,route_version,occurrence)
            VALUES($1,$2,'development_patch_tail_check','completed',1,1)`,[unlinked,randomUUID()]);
          // Equal-looking pass fields and inspector do not make a different task the issue-linked reinspection.
          await mismatch.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
            SELECT $1,source_id,$2,route_version,kind,payload,actor_id FROM digital_development_route_facts WHERE fact_id=$3`,
            [randomUUID(),unlinked,tailFactId]);
          expect(await C2NativeTechnicalReview.effectiveInstructionBasis(mismatch,source,1,2,customerCode)).toEqual(pending);
        }finally{await mismatch.query("ROLLBACK");mismatch.release();}
        expect((await db.query("SELECT 1 FROM digital_production_orders WHERE source_id=$1",[source])).rowCount).toBe(0);
      }finally{
        const revoke=await request(origin,root,"/access/role-assignments/"+assignmentId,{reason:"隔离复验完成"},undefined,"DELETE");
        expect(revoke.status,await revoke.clone().text()).toBe(204);
      }
    });
  },90_000);

  it("publishes one native same-order board revision only after real internal handoff, without consuming the original customer opinion",async()=>{
    const supervisor=randomUUID();
    await user(supervisor,"board-revision-supervisor",[]);
    await withApi("stopped",async origin=>{
      const grant=await request(origin,root,"/access/role-assignments",{userId:supervisor,roleCode:"pattern_room_supervisor",reason:"原板房主管隔离复验"});
      expect(grant.status,await grant.clone().text()).toBe(201);
      const hasPerson=(await db.query("SELECT 1 FROM business_people WHERE app_user_id=$1 AND active AND person_type='internal'",[cutter])).rowCount;
      if(!hasPerson){
        const add=await request(origin,root,"/master-data/people",{personType:"internal",appUserId:cutter,displayName:"隔离纸样工人",reason:"纸样任务隔离复验"});
        expect(add.status,await add.clone().text()).toBe(201);
      }
    });
    if(!(await db.query("SELECT 1 FROM digital_development_fixed_cutting LIMIT 1")).rowCount){
      await withApi("accepting",async origin=>{
        const setup=await request(origin,manager,"/digital-production/pilot-settings",pilotFixtureSettings(),"board-canonical-cutter");
        expect(setup.status,await setup.clone().text()).toBe(200);
      });
    }
    const {source,path,payload,paper,plot}=await seedStoppedPureTail("board");
    const foreign=await seedStoppedPureTail("foreign");
    const roundPath=`/digital-production/sources/${source}/development`;
    const draft={basedOnRound:1,basisVersion:2,expectedDraftVersion:0,brief:{note:"本轮重做说明",instructions:"制".repeat(1000),references:[] as unknown[]}};
    await withApi("stopped",async origin=>{
      const tail=await request(origin,revisionTailInspector,path+"/route",payload,"board-original-tail");
      expect(tail.status).toBe(200);
      const {nextTaskId}=await tail.json();
      expect(await (await request(origin,candidate,roundPath+"/rounds")).json()).toMatchObject({roundNumber:1,canStart:false});
      expect((await request(origin,candidate,roundPath+"/round-draft",draft,"no-handoff","PUT")).status).toBe(409);
      const original={taskId:nextTaskId,roundNumber:1,documentVersion:2,note:"原设计师真实完成内部交接"};
      expect((await request(origin,cutter,path+"/design-confirmation",original,"wrong-worker")).status).toBe(404);
      const confirmed=await request(origin,candidate,path+"/design-confirmation",original,"confirmed-once");
      expect(confirmed.status,await confirmed.clone().text()).toBe(200);
      expect(await (await request(origin,candidate,path+"/design-confirmation",original,"confirmed-once")).json()).toEqual(await confirmed.json());
      const opinion=await request(origin,candidate,path+"/technical/comments",{roundNumber:1,scopeRef:"整款",expectedVersion:0,
        isFinal:true,decision:"approved",text:"客户另行实际认可",evidenceRefs:payload.attachmentIds,evidenceNote:"原评语附件",occurredAt:null},"opinion-after-handoff");
      expect(opinion.status,await opinion.clone().text()).toBe(200);
      const {commentId}=await opinion.json();
      const ref={commentId,commentVersion:1,roundNumber:1,attachmentId:payload.attachmentIds[0]};
      const overLimit=await request(origin,candidate,roundPath+"/round-draft",{
        ...draft,brief:{...draft.brief,instructions:"制".repeat(1001)},
      },"overlong-revision-instructions","PUT");
      expect(overLimit.status,await overLimit.clone().text()).toBe(400);
      expect(await (await request(origin,candidate,roundPath+"/rounds")).json()).toMatchObject({draft:null});

      expect((await request(origin,candidate,roundPath+"/round-draft",{...draft,brief:{...draft.brief,references:[{...ref,attachmentId:plot}]}},"unlisted-ref","PUT")).status).toBe(409);
      const foreignTail=await request(origin,revisionTailInspector,foreign.path+"/route",foreign.payload,"foreign-tail");
      expect(foreignTail.status,await foreignTail.clone().text()).toBe(200);
      const foreignOpinion=await request(origin,candidate,foreign.path+"/technical/comments",{roundNumber:1,scopeRef:"整款",expectedVersion:0,
        isFinal:true,decision:"approved",text:"另一单的合法客户认可",evidenceRefs:foreign.payload.attachmentIds,evidenceNote:"另一单原图",occurredAt:null},"foreign-opinion");
      expect(foreignOpinion.status,await foreignOpinion.clone().text()).toBe(200);
      const foreignRef={...ref,commentId:(await foreignOpinion.json()).commentId,attachmentId:foreign.payload.attachmentIds[0]};
      const foreignDraft=await request(origin,candidate,roundPath+"/round-draft",{...draft,brief:{...draft.brief,references:[foreignRef]}},"foreign-ref","PUT");
      expect(foreignDraft.status).toBe(409);
      expect((await request(origin,candidate,roundPath+"/round-draft",{...draft,brief:{...draft.brief,references:[ref]}},"board-draft","PUT")).status).toBe(200);
      const input={basedOnRound:1,basisVersion:2,expectedDraftVersion:1};
      const publication=await request(origin,candidate,roundPath+"/round-publish",input,"board-publish");
      expect(publication.status,await publication.clone().text()).toBe(200);
      const created=await publication.json();
      expect(created).toMatchObject({sourceId:source,roundNumber:2,documentVersion:3});
      expect(await (await request(origin,candidate,roundPath+"/round-publish",input,"board-publish")).json()).toEqual(created);
      expect((await request(origin,candidate,roundPath+"/round-publish",input,"board-stale-new-key")).status).toBe(409);
      const arrange=roundPath+"/rounds/2/arrangement",assignment={...created,assigneeId:cutter};
      const {taskId,roundNumber,documentVersion,assigneeId}=assignment;
      expect((await request(origin,retainedClerk,arrange,{taskId,roundNumber,documentVersion,assigneeId},"board-paper","PUT")).status).toBe(200);
      const scope=roundPath+"/rounds/2/board-basis?taskId="+taskId;
      const normalBoardBasis=await (await request(origin,cutter,scope)).json();
      expect(normalBoardBasis).toMatchObject({taskId,sourceId:source,roundNumber:2,documentVersion:3,
        referenceImages:[{attachmentId:ref.attachmentId}],document:{instructions:draft.brief.instructions}});
      expect(normalBoardBasis).not.toHaveProperty("tailReturn");
      expect((await request(origin,retainedClerk,scope)).status).toBe(404);
      expect((await request(origin,cutter,scope.replace("/rounds/2/","/rounds/3/"))).status).toBe(404);
      expect(await (await request(origin,cutter,path+"/technical?taskId="+paper)).json()).toMatchObject({sheet:{sourceId:source,roundNumber:1,version:2}});
      // Stage only the native tail handoff premise. The browser proof drives actual cutting/sewing.
      const tailId=randomUUID();
      await db.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,created_by)
        VALUES($1,$2,'development_tail_check','pattern_room_tail_inspector',$3)`,[tailId,source,cutter]);
      await db.query(`INSERT INTO digital_production_tasks(task_id,node_key,route_instance_id,route_version,occurrence)
        SELECT $1,'development_tail_check',route_id,round_number,1 FROM digital_development_rounds
        WHERE source_id=$2 AND round_number=2`,[tailId,source]);
      await db.query("INSERT INTO digital_production_task_conditions(task_id,condition_key,stage) VALUES($1,'washing_finished','activation')",[tailId]);
      const tailPath=arrange+"?taskId="+tailId, taskPath="/digital-production/tasks/"+tailId;
      const tailSet={taskId:tailId,roundNumber,documentVersion,assigneeId:revisionTailInspector};
      expect(await (await request(origin,retainedClerk,taskPath)).json()).toMatchObject({taskId:tailId,routeVersion:2,boardArrangement:true});
      expect(await (await request(origin,retainedClerk,tailPath)).json()).toMatchObject({taskId:tailId,documentVersion,
        candidates:[{id:revisionTailInspector}]});
      expect((await request(origin,secondClerk,tailPath)).status).toBe(404);
      expect((await request(origin,secondClerk,arrange,tailSet,"other-clerk","PUT")).status).toBe(404);
      expect((await request(origin,retainedClerk,arrange,tailSet,"before-ready","PUT")).status).toBe(409);
      await db.query("UPDATE digital_production_task_conditions SET satisfied=true,occurred_at=CURRENT_TIMESTAMP WHERE task_id=$1 AND condition_key='washing_finished'",[tailId]);
      expect((await request(origin,retainedClerk,arrange,{...tailSet,assigneeId:cutter},"wrong-tail-role","PUT")).status).toBe(409);
      const assigned=await request(origin,retainedClerk,arrange,tailSet,"same-r2-tail","PUT");
      expect(assigned.status,await assigned.clone().text()).toBe(200);
      expect(await (await request(origin,retainedClerk,arrange,tailSet,"same-r2-tail","PUT")).json()).toEqual(await assigned.json());
      expect(await (await request(origin,revisionTailInspector,taskPath)).json()).toMatchObject({taskId:tailId,sourceId:source,routeVersion:2,state:"ready"});
      expect((await request(origin,retainedClerk,arrange,tailSet,"already-sent","PUT")).status).toBe(409);

    });
    expect((await db.query(`SELECT a.task_kind,t.route_version FROM digital_production_tasks t
       JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND t.route_version=2 ORDER BY a.task_kind`,[source])).rows)
      .toEqual([{task_kind:"development_cutting",route_version:2},{task_kind:"development_pattern",route_version:2},{task_kind:"development_tail_check",route_version:2}]);
    expect((await db.query("SELECT round_number,document_version FROM digital_development_rounds WHERE source_id=$1",[source])).rows)
      .toEqual([{round_number:2,document_version:3}]);
  }, 120_000);

  it("stopped pure development records a new first changes-required and hands off its original paper revision", async () => {
    const {source,path,payload,artifact,plot}=await seedStoppedPureTail("changes");
    const comments=path+"/technical/comments", writeReview=path+"/technical/size-review";
    const change={roundNumber:1,scopeRef:"整款",expectedVersion:0,isFinal:true,decision:"changes_required",
      text:"本轮客户实际要求修改胸围",evidenceRefs:[],evidenceNote:"原设计师登记",occurredAt:null};
    await withApi("stopped",async origin=>{
      const tail=await request(origin,revisionTailInspector,path+"/route",payload,"57-ready-confirmation");
      expect(tail.status).toBe(200);
      const {nextTaskId}=await tail.json();
      expect(await (await request(origin,candidate,"/digital-production/tasks/"+nextTaskId)).json()).toMatchObject({sourceId:source,state:"ready"});
      const response=await request(origin,candidate,comments,change,"57-first-changes");
      expect(response.status,"original designer can newly record the first pure stopped changes_required").toBe(200);
      const opened=await response.json();
      expect(opened).toMatchObject({version:1,commentId:expect.any(String),reviewTaskId:expect.any(String)});
      expect(await (await request(origin,candidate,comments,change,"57-first-changes")).json()).toEqual(opened);
      expect((await request(origin,candidate,comments,{...change,text:"不得覆盖原记录"},"57-first-changes")).status).toBe(409);
      expect((await request(origin,candidate,comments,{...change,expectedVersion:1},"57-repeat-new-key")).status).toBe(409);
      expect((await request(origin,manager,comments,change,"57-wrong-designer")).status).toBe(403);
      expect((await request(origin,candidate,comments,{...change,roundNumber:2},"57-wrong-round")).status).toBe(400);
      expect((await request(origin,candidate,comments,{...change,isFinal:false,decision:"noted"},"57-no-ordinary-comment")).status).toBe(404);
      const approval={...change,expectedVersion:1,decision:"approved",text:"客户实际复批修订后的纸样"};
      expect((await request(origin,candidate,comments,approval,"57-early-approval")).status).toBe(409);
      const rpath=path+"/technical/size-reviews/"+opened.reviewTaskId;
      const todo=await request(origin,cutter,"/todos/mine?module=digital_production");
      expect(todo.status).toBe(200);
      expect(JSON.stringify(await todo.json())).toContain(opened.reviewTaskId);
      expect((await request(origin,revisionTailInspector,rpath)).status).toBe(404);
      expect((await request(origin,cutter,rpath.replace(source,randomUUID()))).status).toBe(404);
      const initial=await (await request(origin,cutter,rpath)).json();
      expect(initial).toMatchObject({taskId:opened.reviewTaskId,canReuse:false,comment:{commentId:opened.commentId,decision:"changes_required"},
        candidate:{artifactSetId:artifact,version:1,pltAttachmentIds:[plot]},revisionBasis:{artifactSetId:artifact,version:1}});
      const use={taskId:opened.reviewTaskId,expectedReviewVersion:1,finalCommentId:opened.commentId,
        finalCommentVersion:1,decision:"reuse",artifactSetId:artifact,artifactVersion:1,note:"不能冒用旧纸样"};
      expect((await request(origin,cutter,writeReview,use,"57-false-reuse")).status).toBe(409);
      const current=initial.revision.body;
      const pub={taskId:opened.reviewTaskId,expectedDocumentVersion:2,expectedVersion:1,scopeRef:"整款",action:"publish",
        body:{...current,basedOnFinalComment:{id:opened.commentId,version:1}}};
      const revisePath=path+"/technical/artifacts";
      const changedMeasure=(value:string)=>({...pub,body:{...pub.body,baseSizeTable:{...current.baseSizeTable,
        measurements:current.baseSizeTable.measurements.map((row:{values:string[]})=>({...row,values:[value]}))}}});
      const noChange=await request(origin,cutter,revisePath,changedMeasure("98.00"),"57-noop-revision");
      expect(noChange.status).toBe(409);
      expect((await noChange.json()).error.message).toContain("实际修改");
      const v2=await request(origin,cutter,revisePath,changedMeasure("100"),"57-real-revision");
      expect(v2.status).toBe(200);
      expect(await v2.json()).toMatchObject({artifactSetId:artifact,version:2,status:"published"});
      expect((await request(origin,candidate,comments,approval,"57-before-revision-completed")).status).toBe(409);
      expect(await (await request(origin,cutter,rpath)).json()).toMatchObject({candidate:{version:2},revisionBasis:{version:1},
        revision:{publishedForTask:true}});
      const adopted=await request(origin,cutter,writeReview,{...use,decision:"revise",artifactVersion:2,note:"实际改为100，交原设计师复批"},"57-revision-complete");
      expect(adopted.status).toBe(200);
      expect(await (await request(origin,candidate,comments)).json()).toMatchObject({canRecordApproval:true,canRecordChangesRequired:false});
      const second=await request(origin,candidate,comments,approval,"57-client-reapproval");
      expect(second.status).toBe(200);
      const approved=await second.json();
      expect(approved.version).toBe(2);
      expect(approved.reviewTaskId).not.toBe(opened.reviewTaskId);
      expect(await (await request(origin,cutter,rpath)).json()).toMatchObject({used:{version:2},revisionBasis:{version:1},result:{decision:"revise"}});
      const r2=path+"/technical/size-reviews/"+approved.reviewTaskId;
      expect(await (await request(origin,cutter,r2)).json()).toMatchObject({canReuse:true,candidate:{version:2},comment:{commentId:approved.commentId}});
      expect((await request(origin,cutter,writeReview,{...use,taskId:approved.reviewTaskId,finalCommentId:approved.commentId,
        finalCommentVersion:2},"57-old-artifact")).status).toBe(409);
      const final=await request(origin,cutter,writeReview,{...use,taskId:approved.reviewTaskId,finalCommentId:approved.commentId,
        finalCommentVersion:2,artifactVersion:2,note:"按原复批采用胸围100"},"57-adopt-reviewed");
      expect(final.status).toBe(200);
      expect(await final.json()).toMatchObject({adoptedArtifactVersion:2});
      expect(await (await request(origin,candidate,comments,change,"57-first-changes")).json()).toEqual(opened);
    });
    expect((await db.query(`SELECT
      (SELECT count(*)::int FROM digital_development_final_comments WHERE source_id=$1) AS comments,
      (SELECT count(*)::int FROM digital_development_size_review_requests WHERE source_id=$1) AS reviews,
      (SELECT count(*)::int FROM digital_development_artifact_versions WHERE source_id=$1) AS artifact_versions,
      (SELECT count(*)::int FROM digital_production_orders WHERE source_id=$1) AS formal`,[source])).rows[0])
      .toEqual({comments:2,reviews:2,artifact_versions:2,formal:0});
  },90_000);

  it("C2 keeps the original changes-required review actionable and refuses reapproval before revision", async () => {
    const { order, source } = await seedInstructionOrder(merchandiser, false, true);
    const paper = randomUUID(), tail = randomUUID(), confirmation = randomUUID();
    const artifact = randomUUID(), plot = randomUUID();
    const clock = "2027-01-10T00:00:00.000Z";

    // Seed only the established prerequisites in this suite's isolated schema.
    // The original changes-required feedback and assigned review are written by
    // the accepting API below, not constructed by the fixture.
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const { document, route_instance_id: route } = (await client.query(`SELECT d.document,t.route_instance_id
        FROM digital_development_documents d JOIN digital_production_tasks t USING(task_id) WHERE d.source_id=$1`, [source])).rows[0];
      await client.query(`INSERT INTO digital_preparation_rule_adoptions
        (adoption_id,resource_kind,resource_id,revision,rule_version,basis_revision,reason,standards,
         acknowledged_by,adopted_by,creation_event_id,business_time)
        SELECT $1,'order',o.production_order_id,1,'production-readiness-20261101','creation:'||e.id::text,
          'C2 isolated current adoption','{"draftMinutes":1440,"finalMinutes":1440}',e.actor_id,e.actor_id,e.id,jsonb_build_object('now',$3::text)
        FROM digital_production_orders o JOIN audit_events e ON e.id=o.creation_event_id WHERE o.production_order_id=$2`,
      [randomUUID(), order, clock]);
      for (const [id, kind, role, assignee, state] of [
        [paper, "development_pattern", "pattern_room_worker", cutter, "completed"],
        [tail, "development_tail_check", "pattern_room_tail_inspector", revisionTailInspector, "completed"],
        [confirmation, "development_confirmation", "sample_designer", candidate, "ready"],
      ]) {
        await client.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
          VALUES($1,$2,$3,$4,$5,$6)`, [id, source, kind, role, assignee, candidate]);
        await client.query(`INSERT INTO digital_production_tasks
          (task_id,node_key,state,route_version,occurrence,route_instance_id,entered_at,completed_at)
          VALUES($1,$2,$3,1,1,$4,$5,CASE WHEN $3='completed' THEN $5::timestamptz ELSE NULL END)`, [id, kind, state, route, clock]);
      }
      await client.query("INSERT INTO digital_production_task_dependencies(task_id,predecessor_id) VALUES($1,$2)", [confirmation, tail]);
      await client.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,
        uploaded_by,entity_type,entity_id,status,ready_at)
        VALUES($1,$2,'synthetic-original.plt','application/octet-stream',24,repeat('a',64),$3,'digital_development',$4,'ready',$5)`,
      [plot, "isolated-test/" + plot, cutter, source, clock]);
      await client.query(`INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by)
        VALUES($1,$2,$3)`, [plot, source, cutter]);
      await client.query(`INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose)
        VALUES($1,$2,$3,'纸样成果')`, [plot, source, paper]);
      await client.query(`INSERT INTO digital_development_artifact_heads
        (artifact_set_id,source_id,round_number,scope_ref,current_version,published_version) VALUES($1,$2,1,'整款',1,1)`,
      [artifact, source]);
      const body = { baseSizeTable: { unit: "cm", sizes: ["M"], baseSize: "M", gradingNote: "", templateRef: null,
        measurements: [{ pointId: randomUUID(), name: "胸围", method: "平量", tolerance: "0.5", values: ["98"] }] },
        consumptionRows: [], pltAttachmentIds: [plot], basedOnFinalComment: null, note: "" };
      await client.query(`INSERT INTO digital_development_artifact_versions
        (artifact_set_id,version,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,body,created_by,created_at)
        VALUES($1,1,$2,1,'整款',$3,'published',2,$4,$5,$6,$7)`,
      [artifact, source, paper, technicalDocumentFingerprint(DevelopmentDocumentSchema.parse(document)), body, cutter, clock]);
      await client.query(`INSERT INTO digital_development_route_facts
        (fact_id,source_id,task_id,route_version,kind,payload,actor_id) VALUES($1,$2,$3,1,'尾查通过',$4,$5)`,
      [randomUUID(), source, tail, { inspection: { artifactRef: { id: artifact, version: 1 } } }, revisionTailInspector]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }

    const path = "/digital-production/sources/" + source + "/execution/technical";
    const feedback = { roundNumber: 1, scopeRef: "整款", expectedVersion: 0, isFinal: true, decision: "changes_required",
      text: "客户要求先修改胸围", evidenceRefs: [], evidenceNote: "隔离回归", occurredAt: null };
    let original: { commentId: string; version: number; reviewTaskId: string };
    await withApi("accepting", async origin => {
      const response = await request(origin, candidate, path + "/comments", feedback, "revision-original-feedback");
      expect(response.status, "the original designer actually records changes-required before intake stops").toBe(200);
      original = await response.json() as typeof original;
      expect(original).toMatchObject({ commentId: expect.any(String), version: 1, reviewTaskId: expect.any(String) });
    }, true, undefined, true);
    const { commentId, version, reviewTaskId } = original!;
    const state = async () => (await db.query(`SELECT t.state,a.assignee_id,r.decision,
      (SELECT count(*)::int FROM digital_development_size_review_requests WHERE source_id=q.source_id) AS reviews,
      (SELECT count(*)::int FROM digital_development_final_comments WHERE source_id=q.source_id AND decision='approved') AS approvals
      FROM digital_development_size_review_requests q JOIN digital_production_tasks t USING(task_id)
      JOIN digital_production_task_access a USING(task_id) LEFT JOIN digital_development_size_review_results r USING(review_id)
      WHERE q.task_id=$1 AND q.final_comment_id=$2`, [reviewTaskId, commentId])).rows[0];
    const unchanged = { state: "ready", assignee_id: cutter, decision: null, reviews: 1, approvals: 0 };
    expect(await state()).toEqual(unchanged);

    // Check stopped first. The old accepting service could incorrectly write
    // both a reuse result and another approval. Soft assertions retain both
    // observations on that red run instead of stopping at the first response.
    for (const mode of ["stopped", "accepting"] as const) {
      await withApi(mode, async origin => {
        const reuse = await request(origin, cutter, path + "/size-review", { taskId: reviewTaskId, expectedReviewVersion: 1,
          finalCommentId: commentId, finalCommentVersion: version, decision: "reuse", artifactSetId: artifact,
          artifactVersion: 1, note: "旧纸样不可用于结掉待改版任务" }, mode + "-wrong-reuse");
        expect.soft(reuse.status, mode + ": original task refuses reuse of the old paper").toBe(409);
        expect.soft(await state(), mode + ": wrong reuse must not complete the assigned task or write a result").toEqual(unchanged);

        const approval = await request(origin, candidate, path + "/comments", { ...feedback, expectedVersion: version,
          decision: "approved", text: "不能在任务实际改版前登记客户复批" }, mode + "-premature-reapproval");
        expect.soft(approval.status, mode + ": original designer cannot reapprove before a real revision").toBe(409);
        expect.soft(await state(), mode + ": no new approval or substitute task").toEqual(unchanged);

        const read = await request(origin, cutter, path + "/size-reviews/" + reviewTaskId);
        expect.soft(read.status, mode + ": the original review remains visible to its assignee").toBe(200);
        if (read.ok) expect.soft(await read.json(), mode + ": original review remains actionable only as a revision").toMatchObject({
          sourceId: source, taskId: reviewTaskId, comment: { commentId, version, decision: "changes_required" },
          canReuse: false, result: null, revision: { expectedVersion: 1, publishedForTask: false },
        });
      }, true, undefined, true);
    }
  }, 90_000);

  it("C2 canonical API saves authorized instruction drafts once without publishing or releasing cutting", async () => {
    const { order, source, date } = await seedInstructionOrder(merchandiser);
    expect(order).not.toBeNull();
    expect((await db.query("SELECT count(*)::int AS count FROM digital_preparation_rule_adoptions WHERE resource_id=$1", [order])).rows[0].count).toBe(0);
    const path = "/digital-production/orders/" + order + "/instruction";
    const command = "instruction:" + order + ":save", key = "c2-canonical-save";
    const readState = async () => (await db.query(`SELECT
      (SELECT count(*)::int FROM digital_instruction_documents WHERE production_order_id=$1) AS drafts,
      (SELECT count(*)::int FROM digital_production_commands WHERE command=$2) AS receipts,
      (SELECT count(*)::int FROM audit_events WHERE entity_type='digital_instruction' AND action='save' AND entity_id=$1::text) AS saves,
      (SELECT count(*)::int FROM digital_production_tasks) AS tasks,
      (SELECT count(*)::int FROM sourcing_cases) AS sourcing,
      (SELECT count(*)::int FROM cutting_orders) AS cutting,
      (SELECT count(*)::int FROM cutting_records) AS actuals,
      (SELECT count(*)::int FROM receiving_receipts) AS receiving,
      (SELECT count(*)::int FROM message_outbox) AS outbox,
      (SELECT count(*)::int FROM digital_instruction_versions WHERE production_order_id=$1) AS publications`, [order, command])).rows[0];
    const before = await readState();
    expect(before).toMatchObject({ drafts: 0, receipts: 0, saves: 0, cutting: 0, actuals: 0, publications: 0 });
    await withApi(undefined, async origin => {
      expect((await request(origin, merchandiser, path)).status).toBe(404);
    });
    await withApi("accepting", async origin => {
      const initial = await request(origin, merchandiser, path);
      expect(initial.status).toBe(200);
      const draft = await initial.json() as FirstInstructionDraft;
      expect(draft).toMatchObject({ version: 0, publishedVersion: null, canEdit: true,
        order: { productionOrderId: order, contractDeliveryDate: date, lines: [
          { poNumber: "CANONICAL-PO-1", color: "蓝色", quantity: 3 },
          { poNumber: "CANONICAL-PO-2", color: "绿色", quantity: 4 },
        ] },
      });
      expect(draft.developmentBasis).toBe(source + ":1:2");
      const body: SaveFirstInstructionDraft = { expectedVersion: draft.version, orderVersion: draft.order.version,
        sourceRound: draft.sourceRound, expectedDevelopmentBasis: draft.developmentBasis,
        document: { ...draft.document, styleName: "Canonical instruction", preshrink: "需要预缩" } };
      const put = (who: string, input: SaveFirstInstructionDraft, token = key) => request(origin, who, path, input, token, "PUT");
      expect((await request(origin, unrelatedMerchandiser, path)).status).toBe(404);
      expect((await put(unrelatedMerchandiser, body)).status).toBe(404);
      expect((await put(merchandiser, { ...body, expectedDevelopmentBasis: source + ":1:1" }, "c2-obsolete-source")).status).toBe(409);
      expect(await readState()).toEqual(before);

      const saved = await put(merchandiser, body);
      expect(saved.status).toBe(200);
      const written = await saved.json();
      expect(written).toMatchObject({ version: 1, publishedVersion: null, order: draft.order, document: body.document });
      const replay = await put(merchandiser, body);
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual(written);
      expect((await put(merchandiser, { ...body, document: { ...body.document, styleName: "Different payload" } })).status).toBe(409);
      expect((await put(merchandiser, body, "c2-stale-draft")).status).toBe(409);
      const reopened = await request(origin, merchandiser, path);
      expect(reopened.status).toBe(200);
      expect(await reopened.json()).toEqual(written);
    }, true);
    expect(await readState()).toEqual({ ...before, drafts: 1, receipts: 1, saves: 1 });
    expect((await db.query("SELECT count(*)::int AS count FROM digital_preparation_rule_adoptions WHERE resource_id=$1", [order])).rows[0].count).toBe(0);
    expect((await db.query(`SELECT version,source_round,source_version,updated_by FROM digital_instruction_documents
      WHERE production_order_id=$1`, [order])).rows).toEqual([
      { version: 1, source_round: 1, source_version: 2, updated_by: merchandiser },
    ]);
    // This test alone starts two normal API processes and commits its prerequisite.
  }, 90_000);

  it("requires a warehouse assignment for a tail supervisor and checks revocation on the same session", async () => {
    await withApi("accepting",async origin=>{
      const styleNo="TEST-TAIL-"+randomUUID().slice(0,8).toUpperCase();
      const attach=randomUUID();
      await db.query(`INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by,status,ready_at)
        VALUES($1,$2,'TEST.png','image/png',100,$3,$4,'ready',CURRENT_TIMESTAMP)`,[attach,"TEST/"+attach,"a".repeat(64),tail]);
      const paths=["/receiving/cutting-options?q=TEST","/receiving/repeat-options?q=TEST","/receiving/pending?page=1"];
      for(const path of paths){
        expect((await request(origin,tail,path)).status).toBe(403);
        const view=await request(origin,warehouse,path);
        expect(view.status,await view.clone().text()).toBe(200);
        expect((await request(origin,pack,path)).status).toBe(403);
      }
      const data={styleNo,documentQuantity:10,goodQuantity:3,defectiveQuantity:1,attachmentIds:[attach]};
      expect((await request(origin,pack,"/receiving/receipts",data,randomUUID())).status).toBe(403);
      expect((await request(origin,tail,"/receiving/receipts",data,randomUUID())).status).toBe(403);
      const grant=await request(origin,root,"/access/role-assignments",{userId:tail,roleCode:"warehouse_receiver",reason:"TEST dual role"});
      expect(grant.status,await grant.clone().text()).toBe(201);
      const assignment=(await db.query("SELECT assignment_id FROM user_role_assignments WHERE user_id=$1 AND role_code='warehouse_receiver' AND revoked_at IS NULL",[tail])).rows[0].assignment_id;
      await issueTestSession(tail);
      for(const path of paths)expect((await request(origin,tail,path)).status).toBe(200);
      const key=randomUUID();
      const first=await request(origin,tail,"/receiving/receipts",data,key);
      expect(first.status,await first.clone().text()).toBe(201);
      const {receivingBatchId,receiptId}=await first.json();
      const again=await request(origin,tail,"/receiving/receipts",data,key);
      expect(again.headers.get("idempotency-replayed")).toBe("true");
      for(const [id,count] of [[warehouse,4],[tail,2]] as const){
        const next=await request(origin,id,"/receiving/repeat-receipts",{source:"other_factory",receivingBatchId,deliveryNoteReceiptId:receiptId,goodQuantity:count,defectiveQuantity:0},randomUUID());
        expect(next.status,await next.clone().text()).toBe(201);
      }
      const facts=(await db.query(`SELECT r.received_by,e.actor_roles,r.actual_quantity FROM receiving_receipts r
       JOIN operation_events e ON e.event_id=r.operation_event_id WHERE r.receiving_batch_id=$1 ORDER BY r.received_at`,[receivingBatchId])).rows;
      expect(facts).toEqual([{received_by:tail,actor_roles:["tail_supervisor","warehouse_receiver"],actual_quantity:4},
        {received_by:warehouse,actor_roles:["warehouse_receiver"],actual_quantity:4},
        {received_by:tail,actor_roles:["tail_supervisor","warehouse_receiver"],actual_quantity:2}]);
      expect((await request(origin,tail,"/receiving/board/export")).status).toBe(403);
      expect((await request(origin,tail,"/receiving/receipts/"+receiptId+"/corrections",{},randomUUID())).status).toBe(403);
      expect((await request(origin,tail,"/receiving/batches/"+receivingBatchId+"/difference-resolutions",{differenceType:"receiving",result:"TEST",expectedVersion:3,expectedDocumentQuantity:10,expectedActualQuantity:10},randomUUID())).status).toBe(403);
      const revoke=await request(origin,root,"/access/role-assignments/"+assignment,{reason:"TEST end role"},undefined,"DELETE");
      expect(revoke.status,await revoke.clone().text()).toBe(204);
      // Only the warehouse assignment ended. The same session still has its original tail role.
      expect((await request(origin,tail,"/receiving/receipts",data,randomUUID())).status).toBe(403);
      const remaining=(await db.query("SELECT assignment_id,role_code FROM user_role_assignments WHERE user_id=$1 AND revoked_at IS NULL",[tail])).rows;
      expect(remaining.map(r=>r.role_code)).toEqual(["tail_supervisor"]);
      const last=await request(origin,root,"/access/role-assignments/"+remaining[0].assignment_id,{reason:"TEST end last role"},undefined,"DELETE");
      expect(last.status).toBe(204);
      expect((await request(origin,tail,"/receiving/receipts",data,randomUUID())).status).toBe(401);
    },true,undefined,true,true,true);
  },30_000);
});
