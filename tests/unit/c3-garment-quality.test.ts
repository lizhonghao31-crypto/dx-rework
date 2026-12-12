import { ReworkV2SubmissionService } from "../../apps/api/src/rework/v2-submission-service.js";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { IdempotencyService, TrustedActorContext } from "../../apps/api/src/tools/repositories.js";
import { C3GarmentQuality, C3GarmentInspectionInput, C3QualityLeadInput, GarmentReworkSourceSchema, type GarmentReworkLifecycle } from "../../apps/api/src/receiving/c3-garment-quality.js";

const version="d41c0433-f666-466c-85e6-2f808e772531";
const photo="d41c0433-f666-466c-85e6-2f808e772532";
const original={quantityVersion:version,qualifiedQuantity:1,problem:"接缝"};
describe("C3 原到仓质检命令",()=>{
 it("旧表单不带时间和图时仍登记现场时间",()=>{
  expect(C3GarmentInspectionInput.parse(original)).toEqual({...original,timeMode:"now",attachmentIds:[]});
 });
 it("原补报时间保留偏移，不能用无时区字符串",()=>{
  expect(C3GarmentInspectionInput.safeParse({...original,timeMode:"reported",occurredAt:"2026-12-10T15:30:00+08:00"}).success).toBe(true);
  expect(C3GarmentInspectionInput.safeParse({...original,timeMode:"reported",occurredAt:"2026-12-10T15:30:00"}).success).toBe(false);
  expect(C3GarmentInspectionInput.safeParse({...original,timeMode:"reported"}).success).toBe(false);
  expect(C3GarmentInspectionInput.safeParse({...original,timeMode:"now",occurredAt:"2026-12-10T15:30:00Z"}).success).toBe(false);
 });
 it("不接重复图片、超限或冒用正文订单身份",()=>{
  expect(C3GarmentInspectionInput.safeParse({...original,attachmentIds:[photo,photo]}).success).toBe(false);
  expect(C3GarmentInspectionInput.safeParse({...original,attachmentIds:Array.from({length:11},(_,i)=>`d41c0433-f666-466c-85e6-2f808e7725${(31+i).toString()}`)}).success).toBe(false);
  expect(C3GarmentInspectionInput.safeParse({...original,orderId:version}).success).toBe(false);
 });
 it("负责人只接受版本和用户引用，不从前端信任岗位或订单身份",()=>{
  expect(C3QualityLeadInput.parse({expectedVersion:2,qualityLeadId:null})).toEqual({expectedVersion:2,qualityLeadId:null});
  expect(C3QualityLeadInput.safeParse({expectedVersion:-1,qualityLeadId:photo}).success).toBe(false);
  expect(C3QualityLeadInput.safeParse({expectedVersion:2,qualityLeadId:photo,role:"quality_control"}).success).toBe(false);
 });
});

const id="c42ca9db-e44c-45e6-9309-f0618095a102";
const receipt={receiptId:id,eventId:"arrival-task",orderId:"order",orderNumber:"style",poNumber:"PO-1",
 quantity:2,quantityVersion:version,receivedAt:new Date("2026-12-10T08:00:00Z"),result:null};
const actor:TrustedActorContext={actorId:"member",actorRoles:["owner_group","quality_control"],
 authorizationCapability:"todo:view",authorizationCapabilities:["todo:view"],requestId:"policy-test"};

function qualityFixture({moduleWrite=true,lead=null as string|null,recorded=false,lifecycle,idempotency}:{moduleWrite?:boolean;lead?:string|null;recorded?:boolean;lifecycle?:GarmentReworkLifecycle;idempotency?:IdempotencyService}={}){
 const query=vi.fn(async(sql:string)=>{
  if(sql.includes("to_regclass"))return {rows:[{available:true}]};
  if(sql.includes("member_module_can_write"))return {rows:[{allowed:moduleWrite}]};
  if(sql.includes('SELECT 1 FROM app_users'))return {rowCount:1,rows:[{}]};
  if(sql.startsWith("SELECT quality_lead_id"))return {rows:lead?[{quality_lead_id:lead}]:[]};
  if(sql.includes("source_garment_qc_event_id' AS binding"))return {rows:[{binding:photo}]};
  if(sql.includes("FROM digital_production_task_events WHERE event_id=$1 AND event_kind='garment_receipt_qc'"))
    return {rows:[{orderId:"order",receiptId:id,quantityVersion:version,eventId:photo}]};
  if(sql.includes(' AS "receiptId"'))return {rows:[recorded?{...receipt,sourceId:"source",result:{eventId:photo,quantity:2,qualifiedQuantity:1,problem:"一件缝线"}}:receipt]};
  if(sql.includes("FROM digital_production_task_events WHERE event_id="))return {rowCount:1,rows:[{}]};
  if(sql==="BEGIN"||sql==="ROLLBACK"||sql==="COMMIT"||sql.includes("pg_advisory_xact_lock")||sql.startsWith("SELECT id FROM identity_mappings")
    ||sql.startsWith("SELECT 1 FROM")&&sql.endsWith("FOR UPDATE"))return {rows:[]};
  throw new Error("Unexpected database work");
 });
 const release=vi.fn();
 const pool={query,connect:async()=>({query,release})} as unknown as Pool;
 return {pool,service:new C3GarmentQuality(pool,true,undefined,idempotency,lifecycle),query,release};
}

describe("C3 到仓按原外发只读规则分开查看和办理",()=>{
 it("混合岗位只读查看和已有图片继续可读，但没有可办待办",async()=>{
  const {service}=qualityFixture({moduleWrite:false});
  expect(await service.read(actor,id)).toMatchObject({receiptId:id,canRecord:false});
  expect(await service.canReadPhoto(actor,id,"prior-event",photo)).toBe(true);
  expect(await service.todos(actor)).toEqual([]);
  expect(await service.todos(actor,"arrival-task")).toEqual([]);
 });
 it("只读时登记和附件授权都在生成任何业务写入前拒绝",async()=>{
  const {service,query,release}=qualityFixture({moduleWrite:false});
  await expect(service.authorizeUpload(actor,id,version)).rejects.toMatchObject({statusCode:403});
  await expect(service.record(actor,id,C3GarmentInspectionInput.parse(original),"request")).rejects.toMatchObject({statusCode:403});
  expect(query.mock.calls.some(([sql])=>sql.includes(' AS "receiptId"'))).toBe(false);
  expect(query).toHaveBeenCalledWith("ROLLBACK");
  expect(release).toHaveBeenCalledOnce();
 });
 it("已检查的原实收可另检，但不重开原待办、不把只读变成可办",async()=>{
  const writable=qualityFixture({recorded:true});
  expect(await writable.service.read(actor,id)).toMatchObject({canRecord:false,canReinspect:true,result:{qualifiedQuantity:1}});
  expect(await writable.service.todos(actor)).toEqual([]);
  await expect(writable.service.authorizeUpload(actor,id,version)).resolves.toBeUndefined();
  await expect(writable.service.authorizeUpload(actor,id,photo)).rejects.toMatchObject({statusCode:409});
  const readOnly=qualityFixture({recorded:true,moduleWrite:false});
  expect(await readOnly.service.read(actor,id)).toMatchObject({canReinspect:false,result:{qualifiedQuantity:1}});
  await expect(readOnly.service.authorizeUpload(actor,id,version)).rejects.toMatchObject({statusCode:403});
 });
 it("当前独立负责人和 Root 可办，另一独立 QC 不因角色读到未分派收货",async()=>{
  const {service}=qualityFixture({lead:actor.actorId});
  const qc={...actor,actorRoles:["quality_control"]};
  expect(await service.read(qc,id)).toMatchObject({canRecord:true});
  expect(await service.todos(qc)).toHaveLength(1);
  const other={...qc,actorId:"different"};
  await expect(service.read(other,id)).rejects.toMatchObject({statusCode:403});
  expect(await service.todos(other)).toEqual([]);
  const root=qualityFixture({moduleWrite:false});
  expect(await root.service.read({...actor,actorRoles:["root_superuser"]},id)).toMatchObject({canRecord:true});
  expect(root.query.mock.calls.some(([sql])=>sql.includes("member_module_can_write"))).toBe(false);
 });
});

describe("C3 首检与复检在同键重放之后分流",()=>{
 it("原首检键回放不受已检查状态阻挡，无标识和 false 都保留旧请求哈希",async()=>{
  const originalInput=C3GarmentInspectionInput.parse(original);
  const originalAck={statusCode:201,response:{eventId:photo,receiptId:id,quantityVersion:version},reused:true};
  const execute=vi.fn(async()=>originalAck);
  const {service}=qualityFixture({recorded:true,idempotency:{execute} as unknown as IdempotencyService});
  const hash=createHash("sha256").update(JSON.stringify([id,originalInput])).digest("hex");
  for(const input of [originalInput,C3GarmentInspectionInput.parse({...original,reinspection:false})]){
   await expect(service.record(actor,id,input,"existing-first")).resolves.toEqual(originalAck);
   expect(execute).toHaveBeenLastCalledWith(expect.anything(),expect.objectContaining({requestHash:hash,expiresAt:expect.any(Date)}),expect.any(Function));
  }
 });
 it("已有有效首检时拒绝无标识的新键，仍以首检动作选择原回执期限",async()=>{
  const execute=vi.fn((_,_options:{expiresAt:Date},work:()=>Promise<unknown>)=>work());
  const {service}=qualityFixture({recorded:true,idempotency:{execute} as unknown as IdempotencyService});
  await expect(service.record(actor,id,C3GarmentInspectionInput.parse(original),"different-first"))
   .rejects.toMatchObject({statusCode:409,message:expect.stringContaining("本批已登记首检")});
  expect(execute.mock.calls[0]![1].expiresAt.getTime()).toBeLessThan(Date.now()+2*86400000);
 });
 it("没有有效首检时拒绝新复检，仍以显式复检动作选择长期回执期限",async()=>{
  const execute=vi.fn((_,_options:{expiresAt:Date},work:()=>Promise<unknown>)=>work());
  const {service}=qualityFixture({idempotency:{execute} as unknown as IdempotencyService});
  await expect(service.record(actor,id,C3GarmentInspectionInput.parse({...original,reinspection:true}),"different-reinspection"))
   .rejects.toMatchObject({statusCode:409,message:expect.stringContaining("不能发起复检")});
  expect(execute.mock.calls[0]![1].expiresAt.getUTCFullYear()).toBe(9999);
 });
});

describe("C4 原检查边界",()=>{
 it("未接原生命周期或返回未知/禁办时不向客户端投影入口，Root 也不例外",async()=>{
  const root={...actor,actorRoles:["root_superuser"]};
  const defaultService=qualityFixture({recorded:true}).service;
  expect(defaultService.garmentReworkConfigured).toBe(false);
  expect(await defaultService.read(root,id)).not.toHaveProperty("originalRework");
  for(const state of ["unknown","inactive"] as const){
   const {service}=qualityFixture({recorded:true,lifecycle:async()=>state});
   expect(await service.read(root,id)).not.toHaveProperty("originalRework");
  }
 });
 it("原业务停办时能查原图，但不能复检、上传或通过旧请求新建返工",async()=>{
  const {service,pool}=qualityFixture({recorded:true,lead:actor.actorId,lifecycle:async()=>"inactive"});
  expect(await service.read(actor,id)).toMatchObject({result:{eventId:photo},canRecord:false,canReinspect:false});
  expect(await service.canReadPhoto(actor,id,photo,photo)).toBe(true);
  await expect(service.authorizeUpload(actor,id,version)).rejects.toMatchObject({statusCode:409});
  const client=await pool.connect();
  try {
   await expect(service.lockReworkSource(client,actor,{receiptId:id,orderId:"order",quantityVersion:version,eventId:photo}))
    .rejects.toMatchObject({statusCode:409});
  } finally {client.release();}
 });
 it("权威状态可办但 sourcing 只读时保留检查，不给发起权限",async()=>{
  const lifecycle:GarmentReworkLifecycle=vi.fn(async()=>"active" as const);
  const denied=qualityFixture({moduleWrite:false,recorded:true,lead:actor.actorId,lifecycle}).service;
  expect(await denied.read(actor,id)).toMatchObject({result:{qualifiedQuantity:1}});
  expect(await denied.read(actor,id)).not.toHaveProperty("originalRework");
  const allowed=qualityFixture({recorded:true,lead:actor.actorId,lifecycle}).service;
  expect(await allowed.read(actor,id)).toMatchObject({originalRework:{receiptId:id,quantityVersion:version,eventId:photo,maximum:1}});
  expect(lifecycle).toHaveBeenCalledWith(expect.anything(),{orderId:"order",sourceId:"source",
    inspection:{eventId:photo,receiptId:id,quantityVersion:version}});
 });
 it("原入口只信检查身份，禁止前端指定件数和工厂",()=>{
  const proof={orderId:id,receiptId:version,quantityVersion:version,eventId:photo};
  expect(GarmentReworkSourceSchema.safeParse(proof).success).toBe(true);
  expect(GarmentReworkSourceSchema.safeParse({...proof,quantity:2,supplierId:id}).success).toBe(false);
 });
});

describe("到仓业务停办时的提交边界",()=>{
 it.each([false,true])("旧页面提交仍核状态，原键按原回执重放，复检标识 %s",async recorded=>{
  const originalAck={statusCode:201,response:{eventId:photo,receiptId:id,quantityVersion:version}};
  const execute=vi.fn((_:unknown,input:{key:string},work:()=>Promise<unknown>)=>
   input.key==="replay"?Promise.resolve(originalAck):work());
  const {service,query}=qualityFixture({recorded,lead:actor.actorId,lifecycle:async()=>"inactive",
   idempotency:{execute} as unknown as IdempotencyService});
  const input=C3GarmentInspectionInput.parse({...original,reinspection:recorded});
  await expect(service.record(actor,id,input,"stale-page")).rejects.toMatchObject({
   statusCode:409,message:expect.stringContaining("已暂停、取消或结案"),
  });
  await expect(service.record(actor,id,input,"replay")).resolves.toEqual(originalAck);
  expect(query.mock.calls.some(([sql])=>sql.includes("INSERT INTO digital_production_task_events"))).toBe(false);
 });
});

describe("成衣返工首次送审回执",()=>{
 const submitter={...actor,authorizationCapability:"rework:initiate"};
 const saved={reworkOrderId:version,version:4,status:"pending_process_configuration"};
 function replay(moduleWrite:boolean,recorded:boolean) {
  const lifecycle=vi.fn(async()=>"inactive" as const);
  const {pool,service}=qualityFixture({moduleWrite,recorded,lifecycle});
  const execute=vi.fn(async()=>({statusCode:200,response:saved,reused:true}));
  const submission=new ReworkV2SubmissionService(pool,"isolated",{execute} as unknown as IdempotencyService,
    undefined,undefined,undefined,service);
  return {lifecycle,run:()=>submission.submit(submitter,version,{expectedVersion:3},"original")};
 }
 it("原回执不重验当前结案或已变化的检查，仍核同账号原岗位和模块写权限",async()=>{
  for(const recorded of [true,false]){
   const {run,lifecycle}=replay(true,recorded);
   await expect(run()).resolves.toEqual({value:saved,reused:true});
   expect(lifecycle).not.toHaveBeenCalled();
  }
  await expect(replay(false,true).run()).rejects.toMatchObject({statusCode:403});
 });
});
