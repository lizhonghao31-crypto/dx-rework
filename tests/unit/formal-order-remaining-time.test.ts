import {describe,expect,it} from "vitest";
import {formalOrderTime} from "../../apps/api/src/production-platform/formal-order-time.js";
import {formalCompanyNodes,FormalOrderCommandSchema,FormalOrderTimingSettingsSchema} from "../../packages/contracts/src/first-development/formal-order.js";

const reminder={enabled:false,percent:70};
const now="2026-12-09T08:00:00.000Z";
const completed="2026-12-01T08:00:00.000Z";
const rule=(kind:"work"|"event",minutes:number)=>({kind,minutes,calendar:"continuous",reminder});
const sourceClock={id:"original-source-clock",businessTime:{now:completed},snapshot:{
 plan:{version:"order-time-plan-v1",revision:1,overrides:{},company:{version:"order-time-standard-v1",
  reference:"source-clock",revision:1,stageBufferMinutes:0,nodes:{
   development_materials:rule("work",60),development_pattern:rule("work",2880),development_confirmation:rule("event",0),
 }}},
 work:[
  {id:"development_materials",parameterKey:"development_materials",stage:2,dependsOn:[]},
  {id:"development_pattern",parameterKey:"development_pattern",stage:2,dependsOn:["development_materials"]},
  {id:"development_confirmation",parameterKey:"development_confirmation",stage:2,dependsOn:["development_pattern"]},
 ],scopes:[{terminalIds:["development_confirmation"]}],
}};
const standard={id:"original-formal-clock",version:1,nodes:FormalOrderTimingSettingsSchema.parse({
 expectedVersion:0,reason:"当前真实依赖保留",
 nodes:Object.fromEntries(formalCompanyNodes.map(([id,,,kind])=>[id,{kind,minutes:kind==="work"||kind==="forecast"?1:0,calendar:"continuous",reminder,
  ...(kind==="offset"?{days:1}:{})}])),
}).nodes};
const command=(due:string)=>FormalOrderCommandSchema.parse({expectedSourceVersion:3,order:{
 customerCode:"SYNTHETIC",productGroup:"男装",designStyleNo:"FORMAL-PO-1",orderDate:"2026-12-09",
 requiresColorMatching:false,productionPlanning:{craftSteps:[],preshrink:false},
 lines:[{formalPoNo:"PO-01",color:"蓝色",deliveryDate:due,sizes:[{size:"M",quantity:3}]}],
}});
const calc=(date:string)=>formalOrderTime({sourceId:"original-source",sourceClock,now,standard,command:command(date),
 progress:{development_materials:{eventId:"first-saved-material-event",at:completed}}});

describe("formal PO remaining work",()=>{
 it("blocks a tight PO when unfinished pattern work follows a historical material completion",()=>{
  const result=calc("2026-12-10");
  expect(result.check.feasibility).toBe("insufficient");
  expect(result.check.lines[0]?.expectedEnd).toBe("2026-12-11T08:08:00.000Z");
 });
 it("keeps the real historical material observation and original frozen source plan without moving unfinished work into the past",()=>{
  const original=structuredClone(sourceClock.snapshot);
  const result=calc("2026-12-15"),targets=result.snapshot.plans[0]!.targets;
  expect(result.check.feasibility).toBe("sufficient");
  expect(targets.find(x=>x.id==="source:development_materials")?.end.at).toBe(completed);
  expect(targets.find(x=>x.id==="source:development_pattern")?.start.at).toBe(now);
  expect(sourceClock.snapshot).toEqual(original);
  expect(result.snapshot.basis.progress).toEqual([["development_materials",{eventId:"first-saved-material-event",at:completed}]]);
 });
});
