import { describe, expect, it } from "vitest";
import { C3GarmentInspectionInput, C3QualityLeadInput } from "../../apps/api/src/receiving/c3-garment-quality.js";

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
