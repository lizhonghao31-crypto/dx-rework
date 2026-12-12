import { recordC3ResourceBirth } from "./c3-resource-lifecycle.js";
import {randomUUID} from "node:crypto";
import type { Pool,PoolClient } from "pg";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {isRootActor} from "../access/business-authority.js";
import {canManageFirstDevelopment,firstDevelopmentActiveRole} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {ProductionOrderRootRepository} from "./order-root-repository.js";
import {beijingCalendarDate,customerOrderDateError,digitalFormalPoNo,formalCommitmentFacts,formalPoDateIssues} from "@dx-rework/contracts/first-development-calendar";
import {DevelopmentDocumentSchema,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {type FormalOrderCommand,type FormalOrderTimingSettings,type FormalTimingCheck,type FormalOrderReceipt} from "@dx-rework/contracts/first-development-formal";
import {formalHash,formalOrderTime,type FormalProgress} from "./formal-order-time.js";

type SourceRow={source_id:string;created_by:string;customer_code:string|null;design_style_no:string;
 temporary_style_no:string|null;version:number;document:DevelopmentDocument;plan_version_id:string;input_snapshot:unknown;business_time:{now:string}};
type StandardRow={standard_id:string;version:number;nodes:FormalOrderTimingSettings["nodes"]};
type RequestRow={request_id:string;source_id:string;requested_by:string;state:"pending"|"applied"|"withdrawn";version:1|2;
 command:FormalOrderCommand;submitted_check:FormalTimingCheck;fingerprint:string;reason:string;applied_order_id:string|null};
const fail=(message:string,code="FORMAL_ORDER_CONFLICT",status=409):never=>{throw new ApplicationError(code,message,status);};
const forbid=()=>fail("当前账号无权办理本单","FORBIDDEN",403);
const resourceMissing=()=>fail("正式下单来源不存在或不在授权范围","NOT_FOUND",404);
const timestamp=(now:()=>Date)=>now().toISOString();

export class FormalOrderService {
 constructor(private readonly database:Pool,private readonly now:()=>Date=()=>new Date(),
  private readonly recordC3LifecycleBirth=false){}
 private async transact<T>(write:boolean,work:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>) {
  const db=await this.database.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const value=await work(db,ledger);
   await db.query("COMMIT");return value;
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
 }
 private async audit(db:PoolClient,actor:TrustedActorContext,action:string,id:string,data:unknown) {
  const eventId=randomUUID();
  await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
   VALUES($1,$2,$3,$4,'digital_production',$5,$6)`,[eventId,actor.requestId,actor.actorId,action,id,JSON.stringify(data)]);
  return eventId;
 }
 private async root(db:PoolClient,a:TrustedActorContext){
  return isRootActor(a)&&(await db.query<{ok:boolean}>("SELECT access_is_root_actor($1) ok",[a.actorId])).rows[0]?.ok===true;
 }
 private async originalDesigner(db:PoolClient,a:TrustedActorContext,owner:string,lock=false){
  return await this.root(db,a)||Boolean(a.actorId===owner&&a.actorRoles.includes("sample_designer")&&
   a.authorizationCapabilities?.includes("pattern_room:orders:create")&&await firstDevelopmentActiveRole(db,a.actorId,"sample_designer",lock));
 }
 private async loadSource(db:PoolClient,id:string,lock=false) {
  return (await db.query<SourceRow>(`SELECT s.source_id,s.created_by,s.customer_code,s.design_style_no,s.temporary_style_no,d.version,d.document,
    p.plan_version_id,p.input_snapshot,p.business_time
   FROM digital_production_sources s JOIN digital_development_first_publications publication USING(source_id)
   JOIN digital_development_documents d USING(source_id) JOIN digital_order_time_plan_versions p USING(source_id)
   WHERE s.source_id=$1 AND d.status='published' AND s.design_style_no IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards gone WHERE gone.source_id=s.source_id)
   ${lock?"FOR SHARE OF s,d":""}`,[id])).rows[0]??resourceMissing();
 }
 private async currentStandard(db:PoolClient) {
  return (await db.query<StandardRow>("SELECT standard_id,version,nodes FROM digital_formal_order_standards ORDER BY version DESC LIMIT 1")).rows[0];
 }
 private async runCommand<T>(ledger:TaskLifecycleRepository,a:TrustedActorContext,name:string,key:string,input:unknown,f:()=>Promise<T>) {
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))fail("缺少有效操作标识","VALIDATION_ERROR",400);
  const hash=formalHash(input),original=await ledger.readReceipt(a.actorId,name,key);
  if(original){if(original.payload_hash!==hash)fail("同一操作标识不得用于不同资料");return original.response as T;}
  const result=await f();await ledger.appendReceipt(a.actorId,name,key,hash,result);
  return result;
 }
 readSettings(actor:TrustedActorContext){
  return this.transact(false,async db=>{
   if(!await canManageFirstDevelopment(db,actor))forbid();
   const s=await this.currentStandard(db);
   const customers=(await db.query(`SELECT code,name,default_merchandiser_id AS "defaultMerchandiserId"
    FROM digital_production_customers WHERE enabled ORDER BY code`)).rows;
   const merchandisers=(await db.query(`SELECT DISTINCT u.id,u.display_name AS name FROM app_users u
    JOIN user_role_assignments r ON r.user_id=u.id AND r.role_code='order_merchandiser' AND r.revoked_at IS NULL
    JOIN business_roles b ON b.role_code=r.role_code AND b.enabled
    JOIN identity_mappings i ON i.user_id=u.id AND i.active AND i.employed
    WHERE u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false) ORDER BY name,u.id`)).rows;
   const requests=(await db.query(`SELECT r.request_id AS id,o.design_style_no AS "styleNo" FROM digital_formal_order_time_requests r
    JOIN digital_production_sources o USING(source_id) WHERE r.state='pending' ORDER BY r.created_at,r.request_id LIMIT 50`)).rows;
   return {version:s?.version??0,nodes:s?.nodes??null,customers,merchandisers,requests,
    canSetDefault:await this.root(db,actor)||actor.actorRoles.includes("production_management")&&await firstDevelopmentActiveRole(db,actor.actorId,"production_management")};
  });
 }
 saveSettings(actor:TrustedActorContext,input:FormalOrderTimingSettings,key:string){
  return this.transact(true,async(db,ledger)=>{
   if(!await canManageFirstDevelopment(db,actor,true))forbid();
   return this.runCommand(ledger,actor,"formal-order-standard",key,input,async()=>{
    const version=(await this.currentStandard(db))?.version??0;
    if(version!==input.expectedVersion)fail("正式时效设置已更新，请刷新后重试");
    const id=randomUUID();
    await db.query("INSERT INTO digital_formal_order_standards(standard_id,version,nodes,created_by,reason) VALUES($1,$2,$3,$4,$5)",
     [id,version+1,JSON.stringify(input.nodes),actor.actorId,input.reason]);
    await this.audit(db,actor,"digital_formal_order_standard_published",id,{version:version+1,reason:input.reason});
    return {version:version+1};
   });
  });
 }
 setPrimary(actor:TrustedActorContext,code:string,merchandiserId:string,key:string){
  return this.transact(true,async(db,ledger)=>{
   if(!await this.root(db,actor)&&!(actor.actorRoles.includes("production_management")&&await firstDevelopmentActiveRole(db,actor.actorId,"production_management",true)))forbid();
   return this.runCommand(ledger,actor,"formal-order-default-merchandiser:"+code,key,{merchandiserId},async()=>{
    if(!await firstDevelopmentActiveRole(db,merchandiserId,"order_merchandiser",true))fail("主跟单须是当前在职有效订单跟单");
    const old=(await db.query("SELECT default_merchandiser_id FROM digital_production_customers WHERE enabled AND code=$1 FOR UPDATE",[code])).rows[0]??resourceMissing();
    await db.query("UPDATE digital_production_customers SET default_merchandiser_id=$2 WHERE code=$1",[code,merchandiserId]);
    await this.audit(db,actor,"digital_customer_default_merchandiser_changed",code,{before:old.default_merchandiser_id,after:merchandiserId});
    return {code,merchandiserId};
   });
  });
 }
 private async assess(db:PoolClient,source:SourceRow,input:FormalOrderCommand,lock=false){
  const order=input.order,draft=DevelopmentDocumentSchema.parse(source.document);
  const original=draft.customerOrderDraft?.order;
  if(source.version!==input.expectedSourceVersion||order.designStyleNo!==source.design_style_no||
     order.temporaryStyleNo!==source.temporary_style_no||source.customer_code&&order.customerCode!==source.customer_code||
     original&&(order.productGroup!==original.productGroup||order.salesYear!==original.salesYear||order.salesSeries!==original.salesSeries))
   fail("正式资料须沿用当前已发布开发来源、轮次、款号和品牌");
  if(draft.customerOrderDraft?.withOrder||draft.craft!=="无"||draft.craftSteps?.length||draft.washing!=="免洗")fail("此来源不属于本轮正式转换范围");
  const now=timestamp(this.now),date=customerOrderDateError(order.orderDate,beijingCalendarDate(new Date(now)));
  const issues=formalPoDateIssues(order.lines);
  if(date||issues.length)fail(date??issues.map(x=>x.message).join("；"),"VALIDATION_ERROR",400);
  // This is a new customer commitment, not a factory date or an actual delivery.
  // Old clients without the header may still supply one unambiguous PO date.
  const poDates=order.lines.map(line=>line.customerWarehouseArrivalDate===undefined?line.deliveryDate:line.customerWarehouseArrivalDate);
  const customerDate=order.contractDeliveryDate??poDates[0];
  if(!customerDate||poDates.some(value=>value!==customerDate))
   return fail("同一合同的 PO 必须共用客户合同交期，如是旧申请请撤回后重提","VALIDATION_ERROR",400);
  const brand=(await db.query<{default_merchandiser_id:string|null}>(`SELECT default_merchandiser_id FROM digital_production_customers
    WHERE code=$1 AND enabled AND $2=ANY(product_groups) ${lock?"FOR SHARE":""}`,[order.customerCode,order.productGroup])).rows[0];
  if(!brand?.default_merchandiser_id||!await firstDevelopmentActiveRole(db,brand.default_merchandiser_id,"order_merchandiser",lock))
   return fail("请有权管理人员从原设置为本客户选定有效主跟单");
  if(order.primaryMerchandiserId!==undefined&&order.primaryMerchandiserId!==brand.default_merchandiser_id) return forbid();
  const standard=await this.currentStandard(db)??fail("请先按原权限保存完整正式订单公司时效");
  const rows=(await db.query<{task_kind:string;eventId:string;at:Date}>(`SELECT DISTINCT ON (a.task_kind) a.task_kind,e.event_id AS "eventId",e.occurred_at AS at
    FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
    JOIN digital_production_task_events e ON e.task_id=t.task_id AND e.resource_id=a.source_id AND e.resource_kind='source'
    WHERE a.source_id=$1 AND t.route_version=1 AND t.state='completed' AND t.completed_at=e.occurred_at
      AND e.time_quality IN ('现场登记','已核实')
    ORDER BY a.task_kind,e.recorded_at DESC,e.event_id`,[source.source_id])).rows;
  const progress:FormalProgress=Object.fromEntries(rows.map(r=>[r.task_kind,{eventId:r.eventId,at:r.at.toISOString()}]));
  const time=formalOrderTime({sourceId:source.source_id,command:input,sourceClock:{id:source.plan_version_id,snapshot:source.input_snapshot,businessTime:source.business_time},
   document:draft,progress,standard:{id:standard.standard_id,version:standard.version,nodes:standard.nodes},now});
  const fingerprint=formalHash([time.check.fingerprint,brand.default_merchandiser_id]);
  return {check:{...time.check,fingerprint},snapshot:time.snapshot,standardId:standard.standard_id,merch:brand.default_merchandiser_id,customerDate};
 }
 async existing(db:PoolClient,id:string):Promise<(FormalOrderReceipt&{creationHash:string})|null> {
  const row=(await db.query<{productionOrderId:string;sourceId:string;sourceVersion:number;version:1;creationHash:string;lines:FormalOrderReceipt["lines"]}>(`
   SELECT o.production_order_id AS "productionOrderId",o.source_id AS "sourceId",o.source_version AS "sourceVersion",o.version,o.creation_hash AS "creationHash",
    (SELECT jsonb_agg(jsonb_build_object('lineId',l.line_id,'position',l.position,'poNumber',l.po_number,'color',l.color,
     'customerDate',l.customer_warehouse_arrival_date::text,'quantity',(SELECT sum(s.quantity)::int FROM digital_production_po_sizes s WHERE s.line_id=l.line_id))
     ORDER BY l.position) FROM digital_production_po_lines l WHERE l.production_order_id=o.production_order_id) AS lines
   FROM digital_production_orders o WHERE o.source_id=$1`,[id])).rows[0];
  return row??null;
 }
 private visible(value:FormalOrderReceipt&{creationHash:string}) {
  const {creationHash,...order}=value;void creationHash;return order;
 }
 context(actor:TrustedActorContext,id:string) {
  return this.transact(false,async db=>{
   const s=await this.loadSource(db,id);
   if(!await this.originalDesigner(db,actor,s.created_by))forbid();
   const row=await this.existing(db,id);
   const pending=(await db.query("SELECT request_id AS id,version FROM digital_formal_order_time_requests WHERE source_id=$1 AND state='pending'",[id])).rows[0]??null;
   return {sourceVersion:s.version,serverToday:beijingCalendarDate(this.now()),order:row?this.visible(row):null,pending};
  });
 }
 preview(actor:TrustedActorContext,id:string,input:FormalOrderCommand) {
  return this.transact(false,async db=>{
   const source=await this.loadSource(db,id);
   if(!await this.originalDesigner(db,actor,source.created_by))forbid();
   return (await this.assess(db,source,input)).check;
  });
 }
 private orderHash(input:FormalOrderCommand) {
  return formalHash([input.expectedSourceVersion,formalCommitmentFacts(input.order),input.order.productionPlanning]);
 }
 private async create(db:PoolClient,actor:TrustedActorContext,source:SourceRow,input:FormalOrderCommand,
  result:Awaited<ReturnType<FormalOrderService["assess"]>>,requestId:string|null) {
  const o=input.order,root=await new ProductionOrderRootRepository(db).create(source.created_by),id=root.productionOrderId;
  const created=await this.audit(db,actor,"digital_order_created",id,{sourceId:source.source_id,sourceVersion:source.version,
   formalFacts:formalCommitmentFacts(o),formalRequestId:requestId});
  const activation=await this.audit(db,actor,"digital_formal_order_time_activated",id,{sourcePlanId:source.plan_version_id,
   formalStandardId:result.standardId,approvalRequestId:requestId,fingerprint:result.check.fingerprint});
  await db.query(`INSERT INTO digital_production_orders(production_order_id,source_id,source_version,source_round,customer_code,product_group,
    design_style_no,temporary_style_no,order_date,contract_delivery_date,sales_year,sales_series,requires_color_matching,
    primary_merchandiser_id,created_by,creation_hash,creation_event_id,line_count)
   VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,[id,source.source_id,source.version,o.customerCode,o.productGroup,o.designStyleNo,
   o.temporaryStyleNo,o.orderDate,result.customerDate,o.salesYear??null,o.salesSeries??null,o.requiresColorMatching??null,result.merch,source.created_by,this.orderHash(input),created,o.lines.length]);
  if(this.recordC3LifecycleBirth)await recordC3ResourceBirth(db,"order",id,actor.actorId,created);
  for(const [index,line] of o.lines.entries()){
   const lineId=randomUUID(),answer=digitalFormalPoNo(line);
   await db.query(`INSERT INTO digital_production_po_lines(line_id,production_order_id,position,po_number,formal_style_no,temporary_style_no,color,color_foreign,delivery_date,
    customer_warehouse_arrival_date,size_count) VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10)`,
   [lineId,id,index+1,answer,line.temporaryStyleNo,line.color,line.colorForeign,line.deliveryDate,result.customerDate,line.sizes.length]);
   await db.query(`INSERT INTO digital_production_po_sizes(line_id,size,quantity)
    SELECT $1,z.size,z.quantity FROM jsonb_to_recordset($2::jsonb) z(size text,quantity integer)`,[lineId,JSON.stringify(line.sizes)]);
  }
  await db.query(`INSERT INTO digital_formal_order_time_plans(production_order_id,source_plan_id,standard_id,request_id,activation_event_id,plan)
   VALUES($1,$2,$3,$4,$5,$6)`,[id,source.plan_version_id,result.standardId,requestId,activation,JSON.stringify(result.snapshot)]);
  const quote=await db.query("UPDATE digital_quotation_documents SET production_order_id=$2 WHERE source_id=$1 AND production_order_id IS NULL",[source.source_id,id]);
  if(quote.rowCount!==1)fail("此开发单缺少原报价或已被绑定");
  // Original Release adoption belongs to this new order and its creation audit.
  // It neither runs for existing-order replays nor supplies material or publish evidence.
  await db.query(`INSERT INTO digital_preparation_rule_adoptions(adoption_id,resource_kind,resource_id,revision,rule_version,
    basis_revision,reason,standards,acknowledged_by,adopted_by,creation_event_id,business_time)
   VALUES($1,'order',$2,1,'production-readiness-20261101',$3,
    '新建档案采用本次产前规则；没有补造物料、批复或完成事实',$4,$5,$5,$6,$7)`,
   [randomUUID(),id,`creation:${created}`,JSON.stringify({draftMinutes:1440,finalMinutes:1440}),actor.actorId,created,
    JSON.stringify({now:result.snapshot.observedAt,scenarioId:null})]);
  return this.visible((await this.existing(db,source.source_id))!);
 }
 confirm(actor:TrustedActorContext,id:string,input:FormalOrderCommand,key:string) {
  return this.transact(true,async(db,ledger)=>{
   const s=await this.loadSource(db,id,true);
   if(!await this.originalDesigner(db,actor,s.created_by,true))forbid();
   return this.runCommand(ledger,actor,"confirm-source:"+id,key,input,async()=>{
    const original=await this.existing(db,id);
    if(original){
     if(original.creationHash!==this.orderHash(input))fail("此开发来源已确认，不能重复登记不同订单");
     return this.visible(original);
    }
    if((await db.query("SELECT 1 FROM digital_formal_order_time_requests WHERE source_id=$1 AND state='pending'",[id])).rowCount)
     fail("本单正式时效申请待办理，不能通过普通确认绕过审批");
    const evaluated=await this.assess(db,s,input,true);
    if(evaluated.check.feasibility!=="sufficient") return fail(
     evaluated.check.feasibility==="insufficient"?"正式时效不足，请提交原时效申请":"正式时效依据不齐，不能确认下单",
     evaluated.check.feasibility==="insufficient"?"ORDER_TIME_REQUEST_REQUIRED":"ORDER_TIME_INPUT_REQUIRED");
    return this.create(db,actor,s,input,evaluated,null);
   });
  });
 }
 request(actor:TrustedActorContext,id:string,input:FormalOrderCommand&{fingerprint:string;reason:string},key:string) {
  return this.transact(true,async(db,ledger)=>{
   const s=await this.loadSource(db,id,true);
   if(!await this.originalDesigner(db,actor,s.created_by,true))forbid();
   return this.runCommand(ledger,actor,"formal-order-time-request:"+id,key,input,async()=>{
    if(await this.existing(db,id))fail("原来源已经正式确认");
    const {fingerprint,reason,...command}=input,evaluated=await this.assess(db,s,command,true);
    if(evaluated.check.fingerprint!==fingerprint||evaluated.check.feasibility!=="insufficient")fail("正式时效已变化，须重新核算");
    if((await db.query("SELECT 1 FROM digital_formal_order_time_requests WHERE source_id=$1 AND state='pending'",[id])).rowCount)
     fail("已有待办的正式时效申请，请继续办理原申请");
    const requestId=randomUUID();
    await db.query(`INSERT INTO digital_formal_order_time_requests(request_id,source_id,requested_by,state,command,submitted_check,fingerprint,reason)
     VALUES($1,$2,$3,'pending',$4,$5,$6,$7)`,[requestId,id,actor.actorId,JSON.stringify(command),JSON.stringify(evaluated.check),fingerprint,reason]);
    await this.audit(db,actor,"digital_formal_order_time_requested",id,{requestId,fingerprint,reason});
    return {requestId,version:1};
   });
  });
 }
 readRequest(actor:TrustedActorContext,requestId:string){
  return this.transact(false,async db=>{
   const r=(await db.query<RequestRow>("SELECT * FROM digital_formal_order_time_requests WHERE request_id=$1",[requestId])).rows[0]??resourceMissing();
   const s=await this.loadSource(db,r.source_id),manager=await canManageFirstDevelopment(db,actor);
   if(!manager&&!await this.originalDesigner(db,actor,s.created_by))forbid();
   return {requestId,sourceId:r.source_id,version:r.version,state:r.state,reason:r.reason,check:r.submitted_check,
    canApply:manager&&r.state==="pending",canWithdraw:(manager||await this.originalDesigner(db,actor,s.created_by))&&r.state==="pending"};
  });
 }
 resolve(actor:TrustedActorContext,requestId:string,input:{expectedVersion:1;reason:string},key:string,action:"apply"|"withdraw"){
  return this.transact(true,async(db,ledger)=>{
   const r=(await db.query<RequestRow>("SELECT * FROM digital_formal_order_time_requests WHERE request_id=$1 FOR UPDATE",[requestId])).rows[0]??resourceMissing();
   const s=await this.loadSource(db,r.source_id,true),manager=await canManageFirstDevelopment(db,actor,true);
   if(!manager&&(action==="apply"||!await this.originalDesigner(db,actor,s.created_by,true)))forbid();
   return this.runCommand(ledger,actor,"formal-order-time-"+action+":"+requestId,key,input,async()=>{
    if(r.version!==input.expectedVersion||r.state!=="pending")fail("原审批申请已处理，请回读原结果");
    if(action==="withdraw"){
     await db.query(`UPDATE digital_formal_order_time_requests SET state='withdrawn',version=2,action_by=$2,action_at=CURRENT_TIMESTAMP WHERE request_id=$1`,[requestId,actor.actorId]);
     await this.audit(db,actor,"digital_formal_order_time_withdrawn",r.source_id,{requestId,reason:input.reason});
     return {state:"withdrawn" as const};
    }
    if(!await firstDevelopmentActiveRole(db,s.created_by,"sample_designer",true)&&r.requested_by===s.created_by)fail("原设计权限已失效");
    const evaluated=await this.assess(db,s,r.command,true);
    if(evaluated.check.fingerprint!==r.fingerprint||evaluated.check.feasibility==="unknown")fail("原正式时效依据已变化，不可旧批，请撤回后按当前资料重提");
    if(await this.existing(db,r.source_id))fail("原来源已经正式确认");
    const order=await this.create(db,actor,s,r.command,evaluated,requestId);
    await db.query(`UPDATE digital_formal_order_time_requests SET state='applied',version=2,applied_order_id=$2,action_by=$3,action_at=CURRENT_TIMESTAMP WHERE request_id=$1`,
      [requestId,order.productionOrderId,actor.actorId]);
    await this.audit(db,actor,"digital_formal_order_time_applied",r.source_id,{requestId,reason:input.reason,productionOrderId:order.productionOrderId});
    return {state:"applied" as const,order};
   });
  });
 }
}
