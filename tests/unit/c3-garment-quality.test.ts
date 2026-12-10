import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { TrustedActorContext } from "../../apps/api/src/tools/repositories.js";
import { C3GarmentQuality, C3GarmentInspectionInput, C3QualityLeadInput } from "../../apps/api/src/receiving/c3-garment-quality.js";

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

function qualityFixture({moduleWrite=true,lead=null as string|null}={}){
 const query=vi.fn(async(sql:string)=>{
  if(sql.includes("to_regclass"))return {rows:[{available:true}]};
  if(sql.includes("member_module_can_write"))return {rows:[{allowed:moduleWrite}]};
  if(sql.includes('SELECT 1 FROM app_users'))return {rowCount:1,rows:[{}]};
  if(sql.startsWith("SELECT quality_lead_id"))return {rows:lead?[{quality_lead_id:lead}]:[]};
  if(sql.includes(' AS "receiptId"'))return {rows:[receipt]};
  if(sql.includes("FROM digital_production_task_events WHERE event_id="))return {rowCount:1,rows:[{}]};
  if(sql==="BEGIN"||sql==="ROLLBACK"||sql.includes("pg_advisory_xact_lock")||sql.startsWith("SELECT id FROM identity_mappings"))return {rows:[]};
  throw new Error("Unexpected database work");
 });
 const release=vi.fn();
 const pool={query,connect:async()=>({query,release})} as unknown as Pool;
 return {service:new C3GarmentQuality(pool,true),query,release};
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
