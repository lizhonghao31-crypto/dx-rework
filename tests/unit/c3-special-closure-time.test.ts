import {installAcceptanceClockReader,withAcceptanceBusinessTime} from "../../apps/api/src/acceptance-clock/business-time.js";
import type {Pool} from "pg";
import {expect,it,vi} from "vitest";
import {C3SpecialClosurePersistence} from "../../apps/api/src/production-platform/c3-resource-lifecycle.js";

it("特殊结案保存本次业务时刻，不采用未清事项投影的数据库时间",async()=>{
 const orderId="d41c0433-f666-466c-85e6-2f808e772531",revision="a".repeat(64);
 const actor={actorId:"root",actorRoles:["root_superuser"],requestId:"time-test",authorizationCapability:"todo:view"};
 const projection={orderId,revision,canClose:true,outstanding:["到仓差异待核"],businessTime:"2026-01-01T00:00:00.000Z"};
 let stored:string|undefined;
 const client={release:vi.fn(),query:async(sql:string,args:unknown[])=>{
  if(sql.includes("access_is_root_actor"))return {rows:[{valid:true}]};
  if(sql.startsWith("SELECT 1 FROM digital_production_orders"))return {rows:[{}],rowCount:1};
  if(sql.includes("INSERT INTO digital_order_closures")){
   stored=args[6] as string;
   return {rows:[{closed_at:new Date(stored)}]};
  }
  return {rows:[],rowCount:0};
 }};
 const pool={connect:async()=>client} as unknown as Pool;
 const service=new C3SpecialClosurePersistence(pool,async()=>projection);
 const now="2026-12-12T01:00:10.000Z";
 vi.useFakeTimers({toFake:["Date"]});
 try{
  vi.setSystemTime(new Date(now));
  const result=await service.close(actor,orderId,{reason:"原差异核对后结案",expectedRevision:revision},"clock-write");
  expect(stored).toBe(now);
  expect(result.closedAt).toBe(now);
  const at={now:"2026-12-13T02:12:00.000Z",scenarioId:null,revision:0};
  const read=vi.fn(async()=>at);
  installAcceptanceClockReader(pool,{read});
  expect((await service.close(actor,orderId,{reason:"同一订单业务时钟",expectedRevision:revision},"scoped")).closedAt).toBe(at.now);
  expect(read).toHaveBeenCalledWith({kind:"order",id:orderId},client);
  const assertScope=vi.fn(async()=>{throw new Error("订单不属于该业务时钟范围");});
  await expect(withAcceptanceBusinessTime({time:at,assertScope},()=>service.close(actor,orderId,
   {reason:"不能借别单时间",expectedRevision:revision},"wrong-scope"))).rejects.toThrow("订单不属于该业务时钟范围");
  expect(assertScope).toHaveBeenCalledWith({kind:"order",id:orderId});
 }finally{vi.useRealTimers();}
});
