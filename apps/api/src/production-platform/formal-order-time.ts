import {createHash} from "node:crypto";
import {formalCompanyNodes,type FormalOrderCommand,type FormalOrderTimingSettings,type FormalTimingCheck} from "@dx-rework/contracts/first-development-formal";
import {digitalFormalPoNo,formalCommitmentFacts} from "@dx-rework/contracts/first-development-calendar";
import type {DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {FrozenOrderTimePlanSchema} from "@dx-rework/contracts/first-development-order-time";
import {fixedTimelineForward,orderTimeDependencyReserves,slaAnchorTime,type FixedTimelineWork,type SlaAnchor} from "./first-development-time-calendar.js";
import {firstDevelopmentForwardWorkRule,firstDevelopmentMaterialTiming} from "./first-development-order-time.js";

export type FormalSourceClock={id:string;snapshot:unknown;businessTime:{now:string}};
export type FormalProgress=Readonly<Record<string,{eventId:string;at:string}>>;
// PostgreSQL jsonb is free to reorder object keys. Bind acceptance to the
// facts, not JS insertion order, while retaining actual order in arrays.
const canonical=(value:unknown):unknown=>{
 if(Array.isArray(value))return value.map(canonical);
 if(value!==null&&typeof value==="object")
  return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>[k,canonical(v)]));
 return value;
};
export const formalHash=(value:unknown)=>createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");

type Work=FixedTimelineWork & {stage:number};
type SourceNode={id:string;parameterKey:string;stage:number;dependsOn:string[];includedIn?:string;includedPosition?:"start"|"end"};

/** Evaluate the original no-craft/no-wash prospective graph independently
 * for each PO. The developer plan is retained as observed facts/estimates,
 * never used as evidence that the formal order itself is on time.
 */
export function formalOrderTime(input:{
 sourceId:string;command:FormalOrderCommand;sourceClock:FormalSourceClock;progress:FormalProgress;
 document:Pick<DevelopmentDocument,"materials">;
 standard:{id:string;version:number;nodes:FormalOrderTimingSettings["nodes"]};now:string;
}) {
 const {sourceId,command,sourceClock,progress,standard,now,document}=input;
 const facts=formalCommitmentFacts(command.order);
 const source=sourceClock.snapshot as {plan:unknown;work:SourceNode[];scopes?:Array<{terminalIds:string[]}>};
 const old=FrozenOrderTimePlanSchema.parse(source.plan);
 if(old.company.framework||!Array.isArray(source.work)||!source.scopes?.[0]?.terminalIds.includes("development_confirmation"))
  throw Error("当前来源未采用本批支持的原首轮公司时效");
 const frozenRule=(key:string)=>old.overrides[key]??old.company.nodes[key];
 const sourceWork=new Map(source.work.map(work=>[work.id,work]));
 const {notBefore,missingAccessories,unknownFabric}=firstDevelopmentMaterialTiming(document.materials);
 // Forecast the same requirements as the original source, but a formal PO
 // cannot treat unconfirmed required material as sufficient (unlike early
 // development publication). Retained real completion wins in the scheduler.
 const materialBounds:Record<string,SlaAnchor>={...notBefore};
 if(unknownFabric.length)materialBounds.development_materials={precision:"unknown",reason:unknownFabric.join("、")+"的预计到料尚未登记"};
 if(missingAccessories.length)materialBounds.development_sewing={precision:"unknown",reason:missingAccessories.join("；")};
 const normalized={sourceId,sourceVersion:command.expectedSourceVersion,formalFacts:facts,
  productionPlanning:command.order.productionPlanning,sourcePlan:sourceClock.id,standardId:standard.id,
  standardVersion:standard.version,materialBounds,progress:Object.entries(progress).sort(([a],[b])=>a.localeCompare(b))};
 const coverage=new Set<string>(),plans=[];
 const known=new Map(formalCompanyNodes.map(([id,label,stage])=>[id,{label,stage}]));
 const anchor={precision:"instant" as const,value:now,source:"本次正式确认的拟生效时刻"};
 for(const [index,line] of command.order.lines.entries()){
  const date=(line.customerWarehouseArrivalDate===undefined?line.deliveryDate:line.customerWarehouseArrivalDate)!;
  const work:Work[]=source.work.filter(n=>n.id!=="development_shipping").map(n=>{
   const parent=n.includedIn?sourceWork.get(n.includedIn):undefined;
   return {id:"source:"+n.id,stage:n.stage,dependsOn:n.dependsOn.map(id=>"source:"+id),
    ...(n.includedIn?{includedIn:"source:"+n.includedIn,includedPosition:n.includedPosition}:{}),
    ...firstDevelopmentForwardWorkRule(frozenRule(n.parameterKey),n.includedIn?{rule:parent?frozenRule(parent.parameterKey):undefined}:undefined)};
  });
  const presence=new Set(work.map(w=>w.id));
  if(!presence.has("source:development_confirmation"))throw Error("缺少原开发确认路径");
  const add=(id:string,key:string,dependsOn:string[]=[])=>{
   const meta=known.get(key as typeof formalCompanyNodes[number][0]),rule=standard.nodes[key as keyof typeof standard.nodes];
   if(key!=="customer_confirmation"&&(!meta||!rule))throw Error("正式时效规则不完整");
   const minutes=rule?.minutes??(key==="customer_confirmation"?0:null);
   work.push({id,dependsOn,stage:meta?.stage??2,minutes,calendar:minutes===0?"continuous":rule?.calendar??null});
  };
  add("customer_confirmation","customer_confirmation");
  add("budget","budget",["customer_confirmation"]);
  add("production_sheet","production_sheet",["customer_confirmation","source:development_confirmation"]);
  add("bulk_pattern","bulk_pattern",["production_sheet"]);
  add("sourcing_ie","sourcing_ie",["budget"]);
  add("sourcing_selection","sourcing_selection",["sourcing_ie"]);
  add("sourcing_approval","sourcing_approval",["sourcing_selection"]);
  add("fabric_inspection","fabric_inspection");
  const shrink=command.order.productionPlanning?.preshrink===true;
  if(shrink)add("warehouse_preshrink","warehouse_preshrink",["fabric_inspection"]);
  add("bulk_cutting","bulk_cutting",["bulk_pattern",shrink?"warehouse_preshrink":"fabric_inspection","sourcing_approval"]);
  add("warehouse_accessories","warehouse_accessories");
  add("warehouse_dispatch","warehouse_dispatch",["bulk_cutting","sourcing_approval","warehouse_accessories"]);
  add("factory_work","factory_production_work",["warehouse_dispatch"]);
  add("factory_production","factory_production",["factory_work"]);
  add("return_logistics","return_logistics",["factory_production"]);
  add("garment_inspection","garment_inspection",["return_logistics"]);
  add("garment_packing","garment_packing",["garment_inspection"]);
  const actual=(id:string)=>id.startsWith("source:")?progress[id.slice(7)]:undefined;
  const byId=new Map(work.map(w=>[w.id,w]));
  const retains=Object.fromEntries(work.flatMap(w=>{
   const found=actual(w.id);
   return found&&Date.parse(found.at)<=Date.parse(now)?[[w.id,{id:w.id,start:slaAnchorTime({precision:"instant",value:found.at,source:"原在途实际完成"},"原事实"),
     end:slaAnchorTime({precision:"instant",value:found.at,source:"原在途实际完成"},"原事实")}]]:[];
  }));
  const graph=work.map(w=>({...w,dependencyReserves:old.company.stageBufferMinutes?
   orderTimeDependencyReserves(w,byId,old.company.stageBufferMinutes):{}}));
  // Historical facts stay in their original windows, but every outstanding
  // independent step is forecast no earlier than this formal decision.
  const originalBounds=Object.fromEntries(Object.entries(materialBounds).flatMap(([id,bound])=>{
   const key="source:"+id;
   return presence.has(key)?[[key,bound]]:[];
  }));
  const targets=fixedTimelineForward(graph,anchor,originalBounds,{retained:retains,minimumStart:anchor});
  const end=targets.find(x=>x.id==="garment_packing")!.end;
  for(const issue of end.reasons)coverage.add("PO "+(digitalFormalPoNo(line)??index+1)+"："+issue);
  const goal=slaAnchorTime({precision:"date",value:date,source:"本PO约定交货日期"},"客户交期");
  const late=end.at&&goal.at?Math.max(0,(Date.parse(end.at)-Date.parse(goal.at))/60000):null;
  const ship=standard.nodes.ship_sample_advance;
  plans.push({position:index+1,expectedEnd:end.at,goal:date,lateMinutes:late,shipSampleAdvanceDays:ship.kind==="offset"?ship.days:null,work:graph,targets});
 }
 const check:FormalTimingCheck={
  fingerprint:formalHash(normalized),
  feasibility:plans.some(p=>p.lateMinutes===null)?"unknown":plans.some(p=>p.lateMinutes!>0)?"insufficient":"sufficient",
  coverage:[...coverage],lines:plans.map(({position,expectedEnd,goal,lateMinutes})=>({position,expectedEnd,goal,lateMinutes})),
 };
 return {check,snapshot:{version:"formal-order-time-v1",basis:normalized,observedAt:now,sourceClock:sourceClock.id,company:standard,plans}};
}
