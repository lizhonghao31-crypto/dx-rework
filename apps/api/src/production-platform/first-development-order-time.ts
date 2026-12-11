import {createHash} from "node:crypto";
import type {PoolClient} from "pg";
import {isDevelopmentMaterialPlaceholder,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {FrozenOrderTimePlanSchema,OrderTimeStandardSchema,OrderTimeCheckResultSchema,
  type FirstDevelopmentOrderTimeOperation,type OrderTimeCheckResult,type OrderTimeRule} from "@dx-rework/contracts/first-development-order-time";
import {plannedNativeDevelopmentCraft} from "./native-development-craft-basis.js";
import {ApplicationError} from "../platform/errors.js";
import {assessRemainingScope,fixedTimelineForward,orderTimeDependencyReserves,slaAnchorTime,
  type FixedTimelineWork,type SlaAnchor} from "./first-development-time-calendar.js";

export async function currentFirstDevelopmentCompanyStandard(db:Pick<PoolClient,"query">) {
  const row=(await db.query<{version:number;standard_json:unknown}>(
    "SELECT version,standard_json FROM digital_order_time_standards ORDER BY version DESC LIMIT 1")).rows[0];
  if (!row) return null;
  const company=OrderTimeStandardSchema.parse(row.standard_json);
  if(company.revision!==row.version) throw Error("公司时效登记版本与内容不一致");
  return company;
}

const originalStages=[
  ["order_creation","建单",1],
  ["development_materials","文员核配委派",2],
  ["development_pattern","开发纸样",2],
  ["development_cutting","固定裁板",2],
  ["development_sewing","开发车板",2],
  ["development_tail_check","最终尾查",2],
  ["development_confirmation","设计确认",2],
] as const;
const materialNode="development_materials";
const sewing="development_sewing";
const accessoryNode="development_accessories";
const confirmation="development_confirmation";

/** Keep the original round-one applicability and required arrival anchors. */
export function firstDevelopmentMaterialTiming(materials:DevelopmentDocument["materials"]){
  const waiting=materials.filter(material=>material.requiredThisRound&&!material.available&&!isDevelopmentMaterialPlaceholder(material));
  const fabric=waiting.filter(material=>material.category!=="辅料");
  const accessories=waiting.filter(material=>material.category==="辅料"&&material.designerHasMaterial===false);
  const missingAccessories=accessories.filter(material=>!material.expectedDate).map(material=>`${material.name||material.label}选择了没有实物，请填写预计日期`);
  const unknownFabric=fabric.filter(material=>!material.expectedDate).map(material=>material.name||material.label);
  const notBefore:Record<string,SlaAnchor>={};
  const bound=(id:string,materials:typeof waiting,source:string)=>{
    const value=materials.flatMap(material=>material.expectedDate?[material.expectedDate]:[]).sort().at(-1);
    if(value)notBefore[id]={precision:"date",value,source};
  };
  bound(materialNode,fabric,"本单已登记的最晚面料预计");
  bound(sewing,accessories,"本单已登记的最晚辅料预计，实际车板仍以文员补核为准");
  return {notBefore,missingAccessories,unknownFabric};
}

/** Included transfers project inside the effective parent's calendar, not a second span. */
export function firstDevelopmentForwardWorkRule(rule:OrderTimeRule|null|undefined,includedParent?:{rule:OrderTimeRule|null|undefined}){
  const minutes=rule?.kind==="supervision"?0:rule?.minutes??null;
  return {minutes:includedParent?0:minutes,calendar:includedParent?includedParent.rule?.calendar??null:
    minutes===0?"continuous" as const:rule?.calendar??null};
}

/** The native development_publish projection for a fresh round-one source
 * with no formal order, craft, wash, retained plan or execution clock. As in
 * the shared loader, included sewing transfer never adds a second span;
 * required accessories are a parallel prerequisite, and a missing sample
 * return date is optional only for independent development. */
export function buildFirstDevelopmentOrderTime(input:{
  operation:FirstDevelopmentOrderTimeOperation;
  document:DevelopmentDocument;
  company:NonNullable<Awaited<ReturnType<typeof currentFirstDevelopmentCompanyStandard>>>;
  observedAt:string;
  canApply:boolean;
}){
  const {operation,document,company,observedAt}=input;
  if(document.quotationMode!=="automatic_v1"||!document.customerOrderDraft
      ||document.customerOrderDraft.withOrder||document.customerOrderDraft.stage==="preorder"
      ||document.washing!=="免洗"&&(document.washing!=="外洗"||document.craft!=="无"||Boolean(document.craftSteps?.length))) {
    throw new ApplicationError("DEVELOPMENT_PILOT_SCOPE","当前只核算本阶段纯开发首轮样板",403);
  }
  const plan=FrozenOrderTimePlanSchema.parse({version:"order-time-plan-v1",company,overrides:{},revision:1});
  const identity=`source:${operation.sourceId}:round:1`;
  const workStages:ReadonlyArray<readonly [string,string,number]>=[
    ...originalStages,
    ...(document.materials.some(material=>material.category==="辅料"&&material.requiredThisRound)?[[accessoryNode,"开发辅料实收",2] as const]:[]),
    ["development_sewing_transfer","转车板",2],
  ];
  const work=workStages.map(([id,label,stage],index)=>{
    const transfer=id==="development_sewing_transfer",dependsOn=index&&id!==accessoryNode&&!transfer?[originalStages[index-1]![0] as string]:[];
    if(id===sewing&&workStages.some(([id])=>id===accessoryNode))dependsOn.push(accessoryNode);
    if(id===accessoryNode)dependsOn.push("order_creation");
    const rule=plan.company.nodes[id];
    return {id,label,stage,parameterKey:id,dependsOn,
      canonicalWorkRef:id==="order_creation"?`creation:source:${operation.sourceId}`:`${identity}:work:${id}`,
      ...(transfer?{includedIn:sewing,includedPosition:"start" as "start"|"end"}:{}),rule:rule??null};
  });
  const steps=plannedNativeDevelopmentCraft(document);
  if(!steps)throw new ApplicationError("DEVELOPMENT_CRAFT_BASIS_CONFLICT","工艺项目与原制作要求不一致",409);
  let prior:string="development_cutting";
  for(const step of steps){
    if(step.kind==="external_wash")continue;
    const id="development_craft:"+step.key;
    const parameterKey=step.catalogId?"development_special_"+step.catalogId.replaceAll("-",""):"development_"+step.kind;
    const catalog=document.craftSteps?.find(s=>s.specialCraft?.id===step.catalogId)?.specialCraft?.definition.development;
    const rule:OrderTimeRule|null=plan.company.nodes[parameterKey]??(catalog&&catalog.minutes!==null&&catalog.calendar!==null
      ?{kind:"work",minutes:catalog.minutes,calendar:catalog.calendar,reminder:catalog.reminder}:null);
    for(const [key,label,position] of [["development_craft_dispatch","发工艺","start"],["development_craft_return","回收工艺","end"]] as const){
      work.push({id:id+":"+key,label:step.label+" · "+label,stage:2,parameterKey:key,dependsOn:[],
        canonicalWorkRef:`${identity}:work:${id}:${key}`,includedIn:id,includedPosition:position,rule:plan.company.nodes[key]??null});
    }
    work.push({id,label:step.label,stage:2,parameterKey,dependsOn:[prior],canonicalWorkRef:`${identity}:work:${id}`,rule});
    prior=id;
  }
  if(prior!=="development_cutting"){
    const row=work.find(value=>value.id===sewing)!;
    row.dependsOn=row.dependsOn.map(id=>id==="development_cutting"?prior:id);
  }
  if(document.washing==="外洗"){
    const tail=work.find(value=>value.id==="development_tail_check")!;
    tail.dependsOn=["development_washing"];
    for(const [id,label,dependsOn] of [
      ["development_pre_wash_check","洗前实测",[sewing]],["development_washing","外洗",["development_pre_wash_check"]],
    ] as const){
      work.push({id,parameterKey:id,label,stage:2,dependsOn:[...dependsOn],canonicalWorkRef:`${identity}:work:${id}`,
        rule:plan.company.nodes[id]??null});
    }
    const id="development_washing_dispatch";
    work.push({id,parameterKey:id,label:"送洗",stage:2,dependsOn:[],canonicalWorkRef:`${identity}:work:${id}`,
      rule:plan.company.nodes[id]??null,includedIn:"development_washing",includedPosition:"start"});
  }
  const byId=new Map(work.map(node=>[node.id,node]));
  const schedule:FixedTimelineWork[]=work.map(({id,dependsOn,stage,rule,...node})=>{
    if(rule&&(rule.kind==="included")!==Boolean("includedIn"in node))throw Error("内含交接必须沿真实所属窗口，不能重复计入路径");
    const includedParent="includedIn"in node&&node.includedIn?{rule:byId.get(node.includedIn)?.rule}:undefined;
    return {id,dependsOn,...firstDevelopmentForwardWorkRule(rule,includedParent),
      ...("includedIn"in node&&node.includedIn?{includedIn:node.includedIn,includedPosition:node.includedPosition}:{}),
      ...(plan.company.stageBufferMinutes?{dependencyReserves:orderTimeDependencyReserves({stage,dependsOn},byId,plan.company.stageBufferMinutes)}:{})};
  });
  const {notBefore,missingAccessories,unknownFabric}=firstDevelopmentMaterialTiming(document.materials);
  const customerGoal:SlaAnchor=document.returnDate?
    {precision:"date",value:document.returnDate,source:"本单已填写的客户或样板日期"}:
    {precision:"unknown",reason:"请填写样板要求完成日"};
  const arranged=fixedTimelineForward(schedule,{precision:"instant",value:observedAt,source:"当前进度演算，不是真实完成"},notBefore);
  const end=arranged.find(node=>node.id===confirmation)!.end;
  const issues=arranged.filter(node=>schedule.find(work=>work.id===node.id)?.includedIn===undefined)
    .flatMap(node=>[...node.start.reasons,...node.end.reasons].map(reason=>`${byId.get(node.id)!.label}：${reason}`));
  const assessed=assessRemainingScope({complete:missingAccessories.length===0,missing:missingAccessories},
    {scopeRef:identity,customerGoal},{now:observedAt},[end],issues,!document.returnDate);
  const goal=slaAnchorTime(customerGoal,"客户交期");
  const allowUnconfirmed=unknownFabric.length>0&&["not_applicable","sufficient"].includes(assessed.feasibility);
  const rows=work.map(({id,parameterKey,label,stage,rule,...row})=>({
    id,parameterKey,label,stage,rule,originalRule:rule,begun:false,preserveBegun:false,includedIn:row.includedIn??null,
  }));
  rows.push({id:"setting:development_cycle_normal",parameterKey:"development_cycle_normal",label:"普通开发周期",
    stage:2,rule:company.nodes.development_cycle_normal??null,originalRule:company.nodes.development_cycle_normal??null,begun:false,preserveBegun:false,includedIn:null});
  const customerDates=[{po:"样板",date:document.returnDate}];
  const sourceVersion={operation,sourceId:operation.sourceId,orderId:null,orderVersion:null,documentVersion:operation.input.expectedVersion,
    round:1,planRevision:0,companyReference:company.reference,customerDates,materialBounds:notBefore,workFacts:[],
    materialSupply:{expected:[],...(unknownFabric.length?{unconfirmedFabric:unknownFabric}:{})}};
  const fingerprint=createHash("sha256").update(JSON.stringify({operation:sourceVersion,company,work,
    scopes:[{scopeRef:identity,customerGoal}],scenario:null,revision:0})).digest("hex");
  const check=OrderTimeCheckResultSchema.parse({enabled:true,fingerprint,resource:{kind:"source",id:operation.sourceId},
    styleNo:"",customerDates,plan,rows,coverage:[...assessed.coverage,...(unknownFabric.length?
      [`${unknownFabric.join("、")}的实际到料待跟单核实，板房核配仍以原文员确认实物为准`]:[])],
    feasibility:allowUnconfirmed?"unknown":assessed.feasibility,availableMinutes:goal.at?(Date.parse(goal.at)-Date.parse(observedAt))/60000:null,
    requiredMinutes:assessed.requiredSpanMinutes,lateMinutes:allowUnconfirmed?null:assessed.lateMinutes,expectedEnd:assessed.expectedEnd?.at??null,
    forecastQuality:assessed.feasibility==="unknown"?"unknown":unknownFabric.length?"lower_bound":"conditional",
    ...(allowUnconfirmed?{publicationMayProceedWithUnconfirmedFabric:true}:{}),
    canRequest:true,canApply:input.canApply,sourceVersion,
  });
  const scope={scopeRef:identity,lineId:null,customerDateVersion:1,terminalIds:[confirmation],customerGoalIds:[],
    customerGoal,goals:{[confirmation]:customerGoal}};
  const snapshot={version:"order-time-input-v1",plan,work:work.map(({id,parameterKey,stage,dependsOn,canonicalWorkRef,includedIn,includedPosition})=>({
    id,parameterKey,stage,dependsOn,canonicalWorkRef,...(includedIn?{includedIn,includedPosition}:{})})),scopes:[scope],
    route:{complete:missingAccessories.length===0,missing:missingAccessories}};
  // Freeze raw included duration for backward B; only the preflight forward
  // projection zeros an already included handoff to avoid double counting.
  const adopted=schedule.map(node=>node.includedIn?{...node,minutes:byId.get(node.id)?.rule?.minutes??null}:node);
  return {check,snapshot,scope,adopted};
}

export function checkFirstDevelopmentOrderTime(input:Parameters<typeof buildFirstDevelopmentOrderTime>[0]):OrderTimeCheckResult{
  return buildFirstDevelopmentOrderTime(input).check;
}

/** Native automatic first publication guard. The future publish transaction
 * must re-evaluate using its own locked draft, not trust the preflight result. */
export function assertFirstDevelopmentTimeCanPublish(check:OrderTimeCheckResult) {
  if(check.feasibility==="unknown"&&!check.publicationMayProceedWithUnconfirmedFabric)
    throw new ApplicationError("ORDER_TIME_INPUT_REQUIRED",check.coverage.join("；")||"请先补齐本单适用流程及必要时间",409);
  if(check.feasibility==="insufficient")
    throw new ApplicationError("ORDER_TIME_REQUEST_REQUIRED","按本单实际流程计算，现有时间不足，请提交本单时效申请",409);
}
