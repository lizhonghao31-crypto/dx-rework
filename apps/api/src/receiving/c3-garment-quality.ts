import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import type { TodoResponse } from "@dx-rework/contracts";
import { memberCanWriteModule } from "../access/member-module-policy.js";
import { TaskLifecycleRepository } from "../production-platform/task-lifecycle-repository.js";
import { isRootActor } from "../access/business-authority.js";
import { firstDevelopmentActiveRole } from "../production-platform/first-development-settings.js";
import { ApplicationError } from "../platform/errors.js";
import { IdempotencyService, OperationEventRepository, type TrustedActorContext } from "../tools/repositories.js";

type DB = Pick<PoolClient,"query">;
type Receipt = {
  receiptId: string; eventId: string; orderId: string; lineId: string; orderNumber: string; poNumber: string;
  color: string; supplierName: string; supplierId:string; sourceId:string; cuttingOrderId: string; createdBy: string; merchandiserId: string;
  quantityVersion: string; quantity: number; receivedAt: Date; productionId: string; batchId:string; caseId:string; receivedDate:string|null; styleNo:string;
  result: InspectionResult|null;
  history?: InspectionResult[];
};
type InspectionResult={eventId?:string;quantity?:number;qualifiedQuantity:number;problem:string;occurredAt:string;
  recordedAt?:string;quantityVersion?:string;attachmentIds?:string[]};
export const C3GarmentInspectionInput = z.object({
  quantityVersion: z.uuid(), qualifiedQuantity: z.number().int().nonnegative(), problem: z.string().trim().max(2000),
  timeMode:z.enum(["now","reported"]).default("now"),occurredAt:z.iso.datetime({offset:true}).optional(),
  attachmentIds:z.array(z.uuid()).max(10).refine(ids=>new Set(ids).size===ids.length).default([]),
  reinspection:z.boolean().optional(),
}).strict().superRefine((value,ctx)=>{
  if(value.timeMode==="now"?value.occurredAt!==undefined:value.occurredAt===undefined)
    ctx.addIssue({code:"custom",path:["occurredAt"],message:"现场登记使用服务器时间，补报须填写实际完成时间"});
});
export const GarmentReworkSourceSchema=z.object({orderId:z.uuid(),receiptId:z.uuid(),quantityVersion:z.uuid(),eventId:z.uuid()}).strict();
export type GarmentReworkSource=z.infer<typeof GarmentReworkSourceSchema>;
// Without the authoritative lifecycle both creation and first submission stay disabled.
export type GarmentLifecycleScope=Readonly<{
  orderId:string;sourceId:string;
  inspection?:Readonly<{eventId:string;receiptId:string;quantityVersion:string}>;
}>;
export type GarmentReworkLifecycle=(db:DB,scope:GarmentLifecycleScope)=>Promise<"active"|"inactive"|"unknown">;
export const C3QualityLeadInput=z.object({expectedVersion:z.number().int().nonnegative(),qualityLeadId:z.uuid().nullable()}).strict();
export const c3ArrivalQualityPhoto="digital_garment_receipt_qc";
const conflict=(message:string):never=>{throw new ApplicationError("CONFLICT",message,409);};
const denied = (): never => { throw new ApplicationError("FORBIDDEN","当前岗位无权办理本批成衣到仓质检",403); };

// Match Release and c4_garment_problem: choose the last registration for this receipt
// before validating the effective quantity version. Business/report time can run backwards.
const inspectionResult="f.payload || jsonb_build_object('eventId',f.event_id,'occurredAt',f.occurred_at,'recordedAt',f.recorded_at)";
const inspectionReceipt=`f.resource_kind='order' AND f.resource_id=o.production_order_id AND f.event_kind='garment_receipt_qc'
    AND f.payload->>'receiptId'=r.receipt_id::text`;
const receiptQuery = (withHistory=false, packingRead=false) => `SELECT r.receipt_id AS "receiptId",e.event_id AS "eventId",o.production_order_id AS "orderId",
  upper(btrim(b.style_no)) AS "styleNo",po.line_id AS "lineId",o.design_style_no AS "orderNumber",po.po_number AS "poNumber",po.color,
  production.supplier_name_snapshot AS "supplierName",production.supplier_id AS "supplierId",o.source_id AS "sourceId",r.cutting_order_id AS "cuttingOrderId",
  o.created_by AS "createdBy",o.primary_merchandiser_id AS "merchandiserId",
  coalesce(corrected.correction_id,r.receipt_id) AS "quantityVersion",coalesce(corrected.actual_quantity,r.actual_quantity)::int AS quantity,
  production.production_order_id AS "productionId",b.receiving_batch_id AS "batchId",source.sourcing_case_id AS "caseId",
  r.received_at AS "receivedAt", CASE WHEN e.after_state->'backfilled'='true'::jsonb THEN e.after_state->>'receivedDate' END AS "receivedDate",
  CASE WHEN fact.event_id IS NULL THEN inspection.after_state
       WHEN fact.result->>'quantityVersion'=coalesce(corrected.correction_id,r.receipt_id)::text
        AND fact.result->'quantity'=to_jsonb(coalesce(corrected.actual_quantity,r.actual_quantity)::bigint)
       THEN fact.result END AS result${packingRead ? `,fact.event_id IS NOT NULL AS "hasStructuredFact"` : ""}${withHistory ? `,
  coalesce((SELECT jsonb_agg(${inspectionResult} ORDER BY f.recorded_at DESC,f.event_id DESC)
    FROM digital_production_task_events f WHERE ${inspectionReceipt}),'[]'::jsonb) AS history` : ""}
 FROM receiving_receipts r JOIN receiving_batches b USING(receiving_batch_id)
 JOIN operation_events e ON e.event_id=r.operation_event_id AND e.action='receiving.receipt.create'
 JOIN digital_production_orders o ON o.production_order_id::text=e.after_state#>>'{garmentReceiptScope,orderId}'
 JOIN digital_sourcing_po_bindings binding ON binding.production_order_id=o.production_order_id AND binding.line_id::text=e.after_state#>>'{garmentReceiptScope,lineId}'
 JOIN digital_production_po_lines po ON po.production_order_id=o.production_order_id AND po.line_id=binding.line_id
 JOIN sourcing_cases source ON source.sourcing_case_id=binding.sourcing_case_id AND source.deleted_at IS NULL
 JOIN cutting_orders cut ON cut.cutting_order_id=r.cutting_order_id AND cut.cutting_order_id=b.cutting_order_id
   AND cut.sourcing_case_id=binding.sourcing_case_id AND cut.sourcing_line_position=binding.position
 JOIN sourcing_production_receipt_links link ON link.receipt_id=r.receipt_id AND link.operation_event_id=e.event_id
 JOIN sourcing_production_orders production ON production.production_order_id=link.production_order_id AND production.sourcing_case_id=source.sourcing_case_id
   AND production.production_order_id::text=e.after_state#>>'{garmentReceiptScope,executionId}'
   AND production.supplier_id::text=e.after_state#>>'{garmentReceiptScope,supplierId}'
   AND production.operation_event_id::text=e.after_state#>>'{garmentReceiptScope,dispatchEventId}'
 JOIN sourcing_production_shipments ship ON ship.production_order_id=production.production_order_id AND ship.recorded_quantity>0
   AND ship.operation_event_id::text=e.after_state#>>'{garmentReceiptScope,shipmentEventId}'
 LEFT JOIN LATERAL (SELECT c.correction_id,c.actual_quantity FROM receiving_receipt_corrections c WHERE c.receipt_id=r.receipt_id
   ORDER BY c.created_at DESC,c.correction_id DESC LIMIT 1) corrected ON true
 LEFT JOIN LATERAL (SELECT f.event_id,${inspectionResult} AS result
   FROM digital_production_task_events f WHERE ${inspectionReceipt}
   ORDER BY f.recorded_at DESC,f.event_id DESC LIMIT 1) fact ON true
 LEFT JOIN LATERAL (SELECT a.after_state FROM operation_events a WHERE a.entity_type='receiving_receipt'
   AND a.entity_id=r.receipt_id::text AND a.action='receiving.garment_quality.record'
   AND a.after_state->>'quantityVersion'=coalesce(corrected.correction_id,r.receipt_id)::text
   ORDER BY a.created_at DESC,a.event_id DESC LIMIT 1) inspection ON true
 WHERE b.deleted_at IS NULL AND coalesce(corrected.actual_quantity,r.actual_quantity)${packingRead ? ">=0" : ">0"}
 AND NOT EXISTS(SELECT 1 FROM sourcing_production_exclusions x WHERE x.production_order_id=production.production_order_id)`;

/** Scalar coverage only; caller must authorize the production read and pass its
 * exact cutting IDs. Reuse C3's original receipt identity and last-registration
 * / current quantity version selection, without its legacy audit fallback.
 * Correcting a receipt to zero keeps its identity for the existing physical
 * packing row, but contributes no inspected or qualified pieces. */
export async function readC3PackingReceiptFacts(db: DB, cutIds: readonly string[]) {
  if (!cutIds.length) return [];
  return (await db.query<{
    receiptId: string; orderId: string; productionId: string; lineId: string; poNumber: string;
    cuttingOrderId: string; quantity: number; qualifiedQuantity: number | null;
  }>(`SELECT "receiptId","orderId","productionId","lineId","poNumber","cuttingOrderId",quantity,
    CASE WHEN quantity>0 AND "hasStructuredFact" AND result->>'quantityVersion'="quantityVersion"::text
      AND result->'quantity'=to_jsonb(quantity)
      AND jsonb_typeof(result->'qualifiedQuantity')='number'
     THEN CASE WHEN (result->>'qualifiedQuantity')::numeric BETWEEN 0 AND quantity
      AND trunc((result->>'qualifiedQuantity')::numeric)=(result->>'qualifiedQuantity')::numeric
      THEN (result->>'qualifiedQuantity')::int END END AS "qualifiedQuantity"
    FROM (${receiptQuery(false,true)} AND cut.cutting_order_id=ANY($1::uuid[])) receipt`,[cutIds])).rows;
}

export async function hasC3Arrival(db:DB,orderId:string){
  return Boolean((await db.query(receiptQuery(false,true)+" AND o.production_order_id=$1 LIMIT 1",[orderId])).rowCount);
}

export class C3GarmentQuality {
  constructor(private readonly pool: Pool, private readonly enabled: boolean,
    private readonly events = new OperationEventRepository(), private readonly idempotency = new IdempotencyService(),
    private readonly reworkLifecycle?:GarmentReworkLifecycle) {}
  get garmentReworkConfigured(){return this.enabled&&this.reworkLifecycle!==undefined;}
  private async canStartRework(db:DB,actor:TrustedActorContext,r:Receipt){
    return this.garmentReworkConfigured&&!!r.result?.eventId&&r.result.quantity===r.quantity
      &&r.result.qualifiedQuantity<r.quantity&&Boolean(r.result.problem.trim())&&await this.writeAllowed(db,actor)
      &&await this.reworkLifecycle?.(db,{orderId:r.orderId,sourceId:r.sourceId,
        inspection:{eventId:r.result.eventId,receiptId:r.receiptId,quantityVersion:r.quantityVersion}})==="active";
  }
  private async lockReworkActor(db:PoolClient,actor:TrustedActorContext){
    if(!this.garmentReworkConfigured)return conflict("成衣原返工入口未启用");
    await new TaskLifecycleRepository(db).holdLifecycleLock();
    if(!await this.role(db,actor,true)||!await this.writeAllowed(db,actor))return denied();
  }
  async authorizeReworkReplay(db:PoolClient,actor:TrustedActorContext,input:GarmentReworkSource){
    await this.lockReworkActor(db,actor);
    // Retain the original receipt and access boundary even after a correction
    // to zero. A completed submission does not need a currently open defect.
    const original=(await db.query<Receipt>(receiptQuery(false,true)+" AND r.receipt_id=$1",[input.receiptId])).rows[0];
    if(!original||original.orderId!==input.orderId||!await this.technicalScope(db,actor,original))return denied();
  }
  async lockReworkSource(db:PoolClient,actor:TrustedActorContext,input:GarmentReworkSource){
    await this.lockReworkActor(db,actor);
    const prior=await this.authorizedReceipt(db,actor,input.receiptId);
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`cutting:${prior.cuttingOrderId}`]);
    await db.query("SELECT 1 FROM sourcing_cases WHERE sourcing_case_id=$1 FOR UPDATE",[prior.caseId]);
    await db.query("SELECT 1 FROM sourcing_production_orders WHERE production_order_id=$1 FOR UPDATE",[prior.productionId]);
    await db.query("SELECT 1 FROM receiving_receipts WHERE receipt_id=$1 FOR UPDATE",[prior.receiptId]);
    await db.query("SELECT 1 FROM receiving_batches WHERE receiving_batch_id=$1 FOR UPDATE",[prior.batchId]);
    const current=await this.authorizedReceipt(db,actor,input.receiptId);
    if(current.orderId!==input.orderId||current.quantityVersion!==input.quantityVersion||current.result?.eventId!==input.eventId
      ||!await this.canStartRework(db,actor,current))return conflict("原质检、数量版本或订单办理状态已变化，请重新读取");
    const proof=(await db.query<{problem_quantity:string}>("SELECT problem_quantity::text FROM c4_garment_problem($1,$2,true)",
      [input.eventId,current.batchId])).rows;
    if(proof.length!==1||Number(proof[0]?.problem_quantity)!==current.quantity-current.result.qualifiedQuantity)
      return conflict("没有可核对的本批有效原质检事实");
    return {...current,problem:current.result.problem,problemQuantity:Number(proof[0]!.problem_quantity)};
  }
  private async role(db: DB, actor: TrustedActorContext, lock = false) {
    return this.enabled && (isRootActor(actor)
      || actor.actorRoles.includes("quality_control") && await firstDevelopmentActiveRole(db,actor.actorId,"quality_control",lock));
  }
  private async writeAllowed(db: DB, actor: TrustedActorContext) {
    // A valid QC role and technical scope grant reads, not an override of
    // the account's external-production module restriction.
    return isRootActor(actor)||await memberCanWriteModule(db,actor.actorId,"sourcing");
  }
  private async technicalScope(db: DB, actor: TrustedActorContext, receipt: Receipt) {
    if(isRootActor(actor))return true;
    if((await db.query("SELECT quality_lead_id FROM digital_qc_supervision_settings WHERE production_order_id=$1 ORDER BY version DESC LIMIT 1",[receipt.orderId])).rows[0]?.quality_lead_id===actor.actorId)return true;
    // No blanket grant to a QC role. Preserve the Release's existing technical
    // readers available on this branch.
    for (const role of ["owner_group","production_management","pmc","pattern_room_supervisor","development_clerk"]) {
      if(actor.actorRoles.includes(role)&&await firstDevelopmentActiveRole(db,actor.actorId,role))return true;
    }
    if(actor.actorId===receipt.createdBy && actor.actorRoles.includes("sample_designer") &&
      await firstDevelopmentActiveRole(db,actor.actorId,"sample_designer"))return true;
    return actor.actorId===receipt.merchandiserId && actor.actorRoles.includes("order_merchandiser") &&
      await firstDevelopmentActiveRole(db,actor.actorId,"order_merchandiser");
  }
  private async manager(db:DB,actor:TrustedActorContext,lock=false){
    if(!this.enabled)return false;
    if(isRootActor(actor))return true;
    if(!await memberCanWriteModule(db,actor.actorId,"sourcing"))return false;
    for(const role of ["owner_group","production_management"])
      if(actor.actorRoles.includes(role)&&await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return true;
    return false;
  }
  private async eligibleOrder(db:DB,id:string) {
    const found=await db.query(`SELECT 1 FROM digital_sourcing_po_bindings binding
      JOIN sourcing_cases source ON source.sourcing_case_id=binding.sourcing_case_id AND source.deleted_at IS NULL
      JOIN sourcing_production_orders production ON production.sourcing_case_id=source.sourcing_case_id
       AND production.operation_event_id IS NOT NULL
      JOIN operation_events dispatch ON dispatch.event_id=production.operation_event_id AND dispatch.action='sourcing.production.dispatch'
       AND dispatch.after_state#>>'{nativeDispatch,orderId}'=binding.production_order_id::text
     WHERE binding.production_order_id=$1 AND NOT EXISTS(SELECT 1 FROM sourcing_production_exclusions x
       WHERE x.production_order_id=production.production_order_id) LIMIT 1`,[id]);
    if(!found.rowCount)return denied();
  }
  private async lead(db:DB,id:string){
    const row=(await db.query<{version:number;qualityLeadId:string|null}>(`SELECT version,quality_lead_id AS "qualityLeadId"
      FROM digital_qc_supervision_settings WHERE production_order_id=$1 ORDER BY version DESC LIMIT 1`,[id])).rows[0];
    return row??{version:0,qualityLeadId:null};
  }
  async settings(actor:TrustedActorContext,id:string){
    if(!await this.manager(this.pool,actor))return denied();
    await this.eligibleOrder(this.pool,id);
    const users=(await this.pool.query<{id:string;displayName:string}>(`SELECT DISTINCT u.id,u.display_name AS "displayName" FROM app_users u
      JOIN user_role_assignments a ON a.user_id=u.id AND a.role_code='quality_control' AND a.revoked_at IS NULL
      JOIN business_roles r ON r.role_code=a.role_code AND r.enabled
      WHERE u.enabled AND NOT u.manual_access_disabled AND member_module_can_write(u.id,'sourcing')
        AND EXISTS(SELECT 1 FROM identity_mappings m WHERE m.user_id=u.id AND m.active AND m.employed)
      ORDER BY "displayName",u.id`)).rows;
    return {...await this.lead(this.pool,id),users};
  }
  async assign(actor:TrustedActorContext,id:string,input:z.infer<typeof C3QualityLeadInput>,key:string){
    const db=await this.pool.connect();
    try{
      await db.query("BEGIN");
      await new TaskLifecycleRepository(db).holdLifecycleLock();
      if(!await this.manager(db,actor,true))return denied();
      await this.eligibleOrder(db,id);
      const saved=await this.idempotency.execute(db,{scope:"digital.qc.settings",actorKey:actor.actorId,key,
        requestHash:createHash("sha256").update(JSON.stringify([id,input])).digest("hex"),expiresAt:new Date(Date.now()+86400000)},async()=>{
        if((await this.lead(db,id)).version!==input.expectedVersion)conflict("质检负责人配置已变化，请重新读取");
        if(input.qualityLeadId&&(!await firstDevelopmentActiveRole(db,input.qualityLeadId,"quality_control",true)
          ||!await memberCanWriteModule(db,input.qualityLeadId,"sourcing")))conflict("只能指定在职、有原岗位权限的 QC");
        const auditId=randomUUID(),version=input.expectedVersion+1;
        await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
          VALUES($1,$2,$3,'digital.qc.settings','digital_production_order',$4,$5)`,[auditId,actor.requestId,actor.actorId,id,JSON.stringify(input)]);
        await db.query(`INSERT INTO digital_qc_supervision_settings(production_order_id,version,quality_lead_id,changed_by,audit_id)
          VALUES($1,$2,$3,$4,$5)`,[id,version,input.qualityLeadId,actor.actorId,auditId]);
        return {statusCode:200,response:{version,qualityLeadId:input.qualityLeadId,committed:true}};
      });
      await db.query("COMMIT");return saved.response;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }
  private async receipt(db: DB, receiptId: string, withHistory=false) {
    return (await db.query<Receipt>(receiptQuery(withHistory)+" AND r.receipt_id=$1",[receiptId])).rows[0]??null;
  }
  private async authorizedReceipt(db: DB, actor: TrustedActorContext, id:string, withHistory=false) {
    const receipt=await this.receipt(db,id,withHistory);
    if(!receipt||!await this.technicalScope(db,actor,receipt))return denied();
    return receipt;
  }
  private async stopped(db:DB,r:Receipt) {
    return await this.reworkLifecycle?.(db,{orderId:r.orderId,sourceId:r.sourceId})==="inactive";
  }
  async authorizeUpload(actor:TrustedActorContext,id:string,quantityVersion:string){
    if(!await this.role(this.pool,actor)||!await this.writeAllowed(this.pool,actor))return denied();
    const r=await this.authorizedReceipt(this.pool,actor,id);
    if(await this.stopped(this.pool,r))conflict("订单或开发来源已暂停、取消或结案");
    if(r.quantityVersion!==quantityVersion)conflict("本批实收数量版本已变，请重新读取");
  }
  async canReadPhoto(actor:TrustedActorContext,id:string,eventId:string,attachmentId:string){
    if(!await this.role(this.pool,actor))return false;
    const receipt=await this.receipt(this.pool,id);
    return Boolean(receipt&&await this.technicalScope(this.pool,actor,receipt)&&(await this.pool.query(`SELECT 1
      FROM digital_production_task_events WHERE event_id=$1 AND resource_kind='order' AND resource_id=$2
       AND event_kind='garment_receipt_qc' AND payload->>'receiptId'=$3 AND payload->'attachmentIds' ? $4`,
    [eventId,receipt.orderId,receipt.receiptId,attachmentId])).rowCount);
  }
  async read(actor: TrustedActorContext,id:string){
    if(!await this.role(this.pool,actor))return denied();
    const r=await this.authorizedReceipt(this.pool,actor,id,true);
    const writable=await this.writeAllowed(this.pool,actor)&&!await this.stopped(this.pool,r);
    return { receiptId:r.receiptId,viewerId:actor.actorId,quantityVersion:r.quantityVersion,orderNumber:r.orderNumber,poNumber:r.poNumber,
      color:r.color,supplierName:r.supplierName,quantity:r.quantity,receivedAt:r.receivedDate?null:r.receivedAt,receivedDate:r.receivedDate,
      result:r.result,canRecord:!r.result&&writable,canReinspect:!!r.result&&writable,
      history:(r.history??[]).filter(entry=>entry.eventId!==r.result?.eventId),
      ...(await this.canStartRework(this.pool,actor,r)?{originalRework:{orderId:r.orderId,receiptId:r.receiptId,
        quantityVersion:r.quantityVersion,eventId:r.result!.eventId!,maximum:r.quantity-r.result!.qualifiedQuantity}}:{}) };
  }
  async record(actor: TrustedActorContext,id:string,input:z.infer<typeof C3GarmentInspectionInput>,key:string) {
    const db=await this.pool.connect();
    try {
      await db.query("BEGIN");
      await new TaskLifecycleRepository(db).holdLifecycleLock();
      // Check the live account policy after locking the effective QC role,
      // before even serving an idempotent response from an older session.
      if(!await this.role(db,actor,true)||!await this.writeAllowed(db,actor))return denied();
      const prior=await this.authorizedReceipt(db,actor,id);
      const {reinspection,...inspection}=input;
      // Missing/false intent is the original first-inspection request, including its hash.
      const hash=createHash("sha256").update(JSON.stringify([id,reinspection?input:inspection])).digest("hex");
      const saved=await this.idempotency.execute(db,{scope:"receiving.garment_quality.record",actorKey:actor.actorId,key,requestHash:hash,
        // An explicit reinspection must not be appended again if its receipt was lost on an earlier day.
        expiresAt:reinspection?new Date("9999-12-31T00:00:00Z"):new Date(Date.now()+86400000)},async()=>{
        // Share Main's existing original cutting-scope lock with corrections.
        await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`cutting:${prior.cuttingOrderId}`]);
        // Exclusion and original receipt removal cannot race a signed inspection.
        await db.query("SELECT 1 FROM sourcing_cases WHERE sourcing_case_id=$1 FOR UPDATE",[prior.caseId]);
        await db.query("SELECT 1 FROM sourcing_production_orders WHERE production_order_id=$1 FOR UPDATE",[prior.productionId]);
        await db.query("SELECT 1 FROM receiving_receipts WHERE receipt_id=$1 FOR UPDATE",[id]);
        await db.query("SELECT 1 FROM receiving_batches WHERE receiving_batch_id=$1 FOR UPDATE",[prior.batchId]);
        const current=await this.authorizedReceipt(db,actor,id);
        if(await this.stopped(db,current))conflict("订单或开发来源已暂停、取消或结案");
        if(current.quantityVersion!==input.quantityVersion)
          throw new ApplicationError("CONFLICT","本批实收数量版本已变，请重新读取",409);
        // Only a new write reaches this guard, under the existing receipt locks.
        if(!reinspection&&current.result)conflict("本批已登记首检，请重新读取后选择再次检查");
        if(reinspection&&!current.result)conflict("本批尚未登记有效首检，不能发起复检");
        if(input.qualifiedQuantity>current.quantity || (input.qualifiedQuantity<current.quantity&&!input.problem))
          throw new ApplicationError("VALIDATION_ERROR","核对本批实收，存在不合格时请填写具体问题",400);
        const now=(await db.query<{at:Date}>("SELECT clock_timestamp() AS at")).rows[0]!.at;
        const when=input.timeMode==="now"?now.getTime():Date.parse(input.occurredAt??"");
        if(!Number.isFinite(when)||when<(current.receivedDate?Date.parse(`${current.receivedDate}T00:00:00+08:00`):current.receivedAt.getTime())||when>now.getTime())
          conflict("检查完成时间不能早于到仓范围或晚于当前时间");
        const occurredAt=new Date(when).toISOString();
        if(input.attachmentIds.length){
          const photos=await db.query(`SELECT attachment_id FROM attachments
            WHERE attachment_id=ANY($1::uuid[]) AND uploaded_by=$2 AND status='ready'
             AND entity_type IS NULL AND entity_id IS NULL AND mime_type IN ('image/jpeg','image/png','image/webp')
            ORDER BY attachment_id FOR UPDATE`,[input.attachmentIds,actor.actorId]);
          if(photos.rowCount!==input.attachmentIds.length)conflict("检查图片须由本人上传并可用，不可引用他人或已绑定图片");
        }
        const eventId=randomUUID(),payload={receiptId:id,quantityVersion:input.quantityVersion,
          quantity:current.quantity,qualifiedQuantity:input.qualifiedQuantity,problem:input.problem,
          timeMode:input.timeMode,occurredAt,attachmentIds:input.attachmentIds,snapshotId:null};
        await db.query(`INSERT INTO digital_production_task_events(event_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload,recorded_at)
          VALUES($1,'order',$2,'garment_receipt_qc',$3,$4,$5,$6,clock_timestamp())`,
        [eventId,current.orderId,actor.actorId,occurredAt,input.timeMode==="now"?"现场登记":"补报未核实",JSON.stringify(payload)]);
        if(input.attachmentIds.length)await db.query("UPDATE attachments SET entity_type=$1,entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=ANY($3::uuid[])",
          [c3ArrivalQualityPhoto,eventId,input.attachmentIds]);
        await this.events.append(db,actor,{
          action:"receiving.garment_quality.record",entityType:"receiving_receipt",entityId:id,
          after:{...payload,eventId,orderId:current.orderId,lineId:current.lineId},
        });
        return {statusCode:201,response:{eventId,receiptId:id,quantityVersion:input.quantityVersion}};
      });
      await db.query("COMMIT");return saved;
    }catch(error){await db.query("ROLLBACK");throw error;}
    finally{db.release();}
  }
  async todos(actor: TrustedActorContext, todoId?:string): Promise<TodoResponse[]> {
    if(!actor.authorizationCapabilities?.includes("todo:view")||!await this.role(this.pool,actor)||!await this.writeAllowed(this.pool,actor))return [];
    const params=todoId?[todoId]:[];
    const rows=(await this.pool.query<Receipt>(receiptQuery()+(todoId?" AND e.event_id=$1":"")+" ORDER BY r.received_at DESC,r.receipt_id",params)).rows;
    const pending:TodoResponse[]=[];
    for(const row of rows){
      if(row.result||!await this.technicalScope(this.pool,actor,row)||await this.stopped(this.pool,row))continue;
      const now=row.receivedAt.toISOString();
      pending.push({todoId:row.eventId,sourceEventId:row.eventId,sourceAction:"receiving.receipt.create",
        category:"digital_garment_quality",taskTitle:"办理成衣到仓质检",todoType:"business_action",
        entityType:"receiving_receipt",entityId:row.receiptId,recipientUserId:actor.actorId,requiredRole:"quality_control",requiredCapability:null,
        route:{routeName:"garment_receipt_quality",entityId:row.receiptId,todoId:row.eventId},
        policyKey:null,dueAt:null,reminderCount:0,status:"pending",blockedReason:null,
        orderContext:{orderNo:row.orderNumber,reworkNo:null,styleNo:row.poNumber,supplierName:row.supplierName,status:`本批实收 ${row.quantity} 件`,updatedAt:now},
        unread:true,version:1,createdAt:now,updatedAt:now});
    }
    return pending;
  }
}
