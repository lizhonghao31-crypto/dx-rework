import {createHash,randomUUID} from "node:crypto";
import type {PoolClient} from "pg";
import {isDevelopmentMaterialPlaceholder,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import type {PatternRoomOrderService} from "../pattern-room/order-service.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {createFirstDevelopmentClerkTask,resolveFirstDevelopmentClerk} from "./development-first-handoffs.js";
import {firstDevelopmentActiveRole,firstDevelopmentNumberSettings,readFirstDevelopmentFixedCutter} from "./first-development-settings.js";
import {fixedTimelineIdentity} from "./first-development-time-identity.js";
import {fixedTimelineTargets} from "./first-development-time-calendar.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {nativeCraftRequirementFingerprint,plannedNativeDevelopmentCraft} from "./native-development-craft-basis.js";
import type {buildFirstDevelopmentOrderTime} from "./first-development-order-time.js";

export type FirstDevelopmentPublicationDependencies=Readonly<{patternOrders:PatternRoomOrderService;recordC3LifecycleBirth?:boolean}>;
export const nativeFirstDevelopmentScope="development_through_paper_v1";
const digest=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const conflict=(message:string):never=>{throw new ApplicationError("DIGITAL_ORDER_NUMBER_CONFLICT",message,409);};
/** Original deferred native number binding. Only source identities are
 * possible in this pilot. Existing board numbers are checked on the original
 * board identity too. The transaction owns the source lock and counter. */
export async function bindPilotFirstDevelopmentNumber(db:PoolClient,sourceId:string,designerId:string,document:DevelopmentDocument) {
  const draft=document.customerOrderDraft;
  if(!draft||draft.order.designStyleNo||draft.withOrder) return conflict("请从当前未发号草稿发布，不能手填订单ID");
  const order=draft.order;
  await db.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('digital-order-number-settings',0))");
  const configured=(await db.query("SELECT values_json FROM digital_order_number_settings ORDER BY version DESC LIMIT 1")).rows[0];
  const values=configured?firstDevelopmentNumberSettings.parse(configured.values_json):null;
  const group=order.productGroup;
  const productCode=group==="男装"?"M":group==="女装"?"W":group==="男童"?values?.boys:values?.girls;
  const designerCode=values?.designers.find(v=>v.userId===designerId)?.code;
  if(!productCode||!designerCode||!order.salesYear)return conflict("请先补齐本单品牌、设计师代码、分组、年份或系列等发号资料");
  const customerCode=order.customerCode||null;
  let customerPrefix="DEV";
  if(customerCode){
    const found=await db.query("SELECT 1 FROM digital_production_customers WHERE code=$1 AND enabled AND $2=ANY(product_groups) FOR SHARE",[customerCode,group]);
    customerPrefix=customerCode.trim().toUpperCase();
    if(!found.rowCount||!(/^[A-Z][A-Z0-9-]{0,39}$/).test(customerPrefix)||customerPrefix==="DEV")return conflict("客户或产品分组不可用");
  }
  const salesSeries=order.salesSeries??null;
  const prefix=customerPrefix+productCode+designerCode+order.salesYear+(salesSeries??"P00");
  const components=JSON.stringify({customerCode,productGroup:group,designerId,salesYear:order.salesYear,salesSeries});
  for(;;){
    const count=(await db.query<{last_number:string}>(`INSERT INTO digital_order_number_series AS series
      (prefix,components,last_number) VALUES($1,$2,1) ON CONFLICT(prefix) DO UPDATE SET
      last_number=series.last_number+1 WHERE series.components=EXCLUDED.components RETURNING last_number`,
      [prefix,components])).rows[0];
    if(!count)return conflict("此编号前缀已用于其他资料组合，请核对设置");
    const number=prefix+"-"+count.last_number.padStart(3,"0"),key=number.toLowerCase();
    const occupied=await db.query(`SELECT 1 FROM digital_design_code_registry WHERE code_key=$1
      UNION ALL SELECT 1 FROM digital_order_number_claims WHERE code_key=$1
      UNION ALL SELECT 1 FROM pattern_room_orders WHERE translate(btrim(style_no),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')=$1 LIMIT 1`,[key]);
    if(occupied.rowCount)continue;
    const claim=await db.query("INSERT INTO digital_order_number_claims(code_key,source_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING code_key",[key,sourceId]);
    if(!claim.rowCount)continue;
    await db.query(`INSERT INTO digital_design_code_registry(code_key,source_id,code,created_by,workbench_generated_number)
      VALUES($1,$2,$3,$4,true)`,[key,sourceId,number,designerId]);
    const bound=await db.query(`UPDATE digital_production_sources SET design_style_no=$2,customer_code=$3
      WHERE source_id=$1 AND design_style_no IS NULL AND workbench_numbering_deferred`,[sourceId,number,customerCode]);
    if(!bound.rowCount)return conflict("开发档案已经发号，请重新读取原档案");
    return {number,customerCode,document:{...document,customerOrderDraft:{...draft,order:{...order,designStyleNo:number}}}};
  }
}

const activeClerk=(db:PoolClient,id:string)=>firstDevelopmentActiveRole(db,id,"development_clerk",true);
export async function prepareFirstDevelopmentHandoff(db:PoolClient){
  const clerk=await resolveFirstDevelopmentClerk(db,id=>activeClerk(db,id));
  const cutter=await readFirstDevelopmentFixedCutter(db,true);
  if(!cutter.valid||!cutter.assigneeId)
    throw new ApplicationError("DEVELOPMENT_PILOT_SETTINGS","请先由授权管理人在首轮开发样板设置保存有效的固定裁板师傅，尚未发号",409);
  return clerk;
}

export async function writeOriginalFirstClerk(db:PoolClient,actor:TrustedActorContext,sourceId:string,now:string,clerkId:string|null){
  return createFirstDevelopmentClerkTask(db,actor,{
    async createWithClient(client,acting,input){
      if(client!==db||input.resource.id!==sourceId||input.kind!=="development_materials"||input.routeVersion!==1||input.occurrence!==1)
        throw Error("First development lifecycle scope drift");
      const taskId=randomUUID(),ledger=new TaskLifecycleRepository(client);
      await client.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
        VALUES($1,$2,'development_materials','development_clerk',$3,$4)`,[taskId,sourceId,input.assigneeId,acting.actorId]);
      await ledger.insertTask(taskId,input.kind,input.routeId,input.routeVersion,input.occurrence);
      await ledger.addCondition(taskId,"business_recorded","completion");
      await ledger.appendEvent({actorId:acting.actorId,taskId,resource:input.resource,kind:"created",occurredAt:now,quality:"现场登记",payload:{},corrects:null});
      await ledger.appendEvent({actorId:acting.actorId,taskId,resource:input.resource,kind:"ready",occurredAt:now,quality:"现场登记",payload:{},corrects:null});
      await ledger.markReady(taskId,now,"现场登记",null);
      return {taskId};
    },
    async setConditionWithClient(){throw Error("This first-publication adapter does not set an execution condition");},
  },(userId,role)=>role==="development_clerk"?activeClerk(db,userId):Promise.resolve(false),sourceId,randomUUID(),clerkId);
}

/** Native automatic-v1 initial rows only. No technical result exists on
 * first publish, so consumption remains unknown and IE has no assignee. */
export async function writeInitialAutomaticQuotation(db:PoolClient,input:{
  sourceId:string;designerId:string;actorId:string;document:DevelopmentDocument;version:number;now:string;
}){
  const {sourceId,designerId,actorId,document,version,now}=input;
  const technicalFingerprint=digest({unit:document.unit,sizes:document.sizes,measurements:document.measurements,craft:document.craft,washing:document.washing,
    interlining:document.interlining,placketInterlining:document.placketInterlining,stitchDensity:document.stitchDensity,
    materials:document.materials.map(m=>({id:m.materialId,category:m.category,name:m.name,specification:m.specification,
      width:m.width,weight:m.weight,composition:m.composition,color:m.color})).sort((a,b)=>a.id.localeCompare(b.id))});
  const priceSources:Record<string,unknown>={},refs:Record<string,unknown>={};
  const assignments:Array<{rowId:string;technicalAssigneeId:null;priceAssigneeId:string|null;priceRole:string}>=[];
  const rows=document.materials.filter(m=>!isDevelopmentMaterialPlaceholder(m)).map(m=>{
    const id=m.materialId,unit=m.pricingUnit??'',unitPrice=m.unitPrice??'';
    if(unitPrice&&unit)priceSources[id]={actorId,role:"development_document",version,recordedAt:now};
    refs[id]={kind:"material",sourceRef:id,basis:digest([id,m.name,m.specification,unit,technicalFingerprint,null]),
      dependencyVersion:2,stage:"development",artifactRevision:"",priceBasis:digest([unitPrice,unit,id,m.name,m.specification,m.supplier])};
    assignments.push({rowId:id,technicalAssigneeId:null,priceAssigneeId:designerId,priceRole:"sample_designer"});
    return {rowId:id,section:m.category==="辅料"?"辅料":"主料",category:String(m.category),name:m.name,
      specification:m.specification,unit,supplier:m.supplier,consumption:"",unitPrice};
  });
  const ieKey="ie:processing",key=digest([sourceId,ieKey]),ieId=`${key.slice(0,8)}-${key.slice(8,12)}-5${key.slice(13,16)}-a${key.slice(17,20)}-${key.slice(20,32)}`;
  rows.push({rowId:ieId,section:"外发工序",category:"IE加工",name:"IE加工单价",specification:"",unit:"件",supplier:"",consumption:"1",unitPrice:""});
  refs[ieId]={kind:"ie",sourceRef:ieKey,basis:digest([ieKey,technicalFingerprint,null]),dependencyVersion:2,stage:"development"};
  assignments.push({rowId:ieId,technicalAssigneeId:null,priceAssigneeId:null,priceRole:"ie_reviewer"});
  const plans=plannedNativeDevelopmentCraft(document);
  if(!plans)return conflict("工艺项目与原制作要求不一致");
  for(const step of plans){
    const sourceRef=step.catalogId?"craft:special:"+step.catalogId:"craft:"+step.key;
    const key=digest([sourceId,sourceRef]);
    const rowId=`${key.slice(0,8)}-${key.slice(8,12)}-5${key.slice(13,16)}-a${key.slice(17,20)}-${key.slice(20,32)}`;
    rows.push({rowId,section:"外发工序",category:"工艺",name:step.label,specification:"",unit:"件",supplier:"",consumption:"1",unitPrice:""});
    refs[rowId]={kind:"craft",sourceRef,basis:nativeCraftRequirementFingerprint(step),dependencyVersion:2,stage:"development",
      ...(step.catalogId?{craftRef:{libraryId:step.catalogId,libraryVersion:step.catalogVersion,stepId:null}}:{})};
    assignments.push({rowId,technicalAssigneeId:null,priceAssigneeId:null,priceRole:step.kind==="external_wash"?"embroidery_washing_merchandiser":"pattern_room_worker"});
  }
  const output={fabricType:"",productCategory:document.template,monthSeries:"",date:document.orderDate,currency:"人民币",
    rows,freight:"0",cm:"0",salePrice:"",outsourcingScope:"",outsourcingUnitPrice:"",imageAttachmentIds:[]};
  const assembly={schemaVersion:1,sourceVersion:version,roundNumber:1,fingerprint:digest([output,assignments,refs]),rows:refs};
  await db.query(`INSERT INTO digital_quotation_documents(quote_id,source_id,version,document,assignments,consumption_sources,price_sources,assembly,updated_by)
    VALUES($1,$2,1,$3,$4,'{}',$5,$6,$7)`,[randomUUID(),sourceId,JSON.stringify(output),JSON.stringify(assignments),
    JSON.stringify(priceSources),JSON.stringify(assembly),actorId]);
}

export async function freezeInitialFirstDevelopmentTime(db:PoolClient,input:{
  sourceId:string;actor:TrustedActorContext;designerId:string;time:{now:string;scenarioId:null;revision:0};
  timing:ReturnType<typeof buildFirstDevelopmentOrderTime>;
  approval?:{requestId:string;requestVersion:number;requestedBy:string};
}){
  const {sourceId,actor,designerId,time,timing}=input;
  const eventId=randomUUID();
  await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
    VALUES($1,$2,$3,'order_time_activated','digital_production',$4,$5)`,
  [eventId,actor.requestId,actor.actorId,sourceId,JSON.stringify({automatic:!input.approval,designerId,...input.approval,plan:timing.snapshot.plan,lateMinutes:timing.check.lateMinutes})]);
  const sourceEventRef="audit_events:"+eventId;
  const targets=fixedTimelineTargets(timing.adopted,timing.scope.goals,{preserveUnknown:true});
  const frozen={[timing.scope.scopeRef]:Object.fromEntries(targets.map(t=>[t.id,t]))};
  const planId=randomUUID();
  await db.query(`INSERT INTO digital_order_time_plan_versions
    (plan_version_id,resource_kind,source_id,revision,input_snapshot,fixed_targets,identity_hash,change_kind,source_event_ref,activation_event_id,business_time,created_by,request_key)
    VALUES($1,'source',$2,1,$3,$4,$5,'initial',$6,$7,$8,$9,$10)`,
  [planId,sourceId,JSON.stringify(timing.snapshot),JSON.stringify(frozen),fixedTimelineIdentity({input:timing.snapshot,targets:frozen}),sourceEventRef,eventId,JSON.stringify(time),actor.actorId,input.approval?`order-time-request:${input.approval.requestId}:${input.approval.requestVersion}`:"order-time-native:"+eventId]);
  return planId;
}
