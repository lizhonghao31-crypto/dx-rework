import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import type { TodoResponse } from "@dx-rework/contracts";
import { isRootActor } from "../access/business-authority.js";
import { firstDevelopmentActiveRole } from "../production-platform/first-development-settings.js";
import { ApplicationError } from "../platform/errors.js";
import { IdempotencyService, OperationEventRepository, type TrustedActorContext } from "../tools/repositories.js";

type DB = Pick<PoolClient,"query">;
type Receipt = {
  receiptId: string; eventId: string; orderId: string; lineId: string; orderNumber: string; poNumber: string;
  color: string; supplierName: string; cuttingOrderId: string; createdBy: string; merchandiserId: string;
  quantityVersion: string; quantity: number; receivedAt: Date; result: {qualifiedQuantity:number;problem:string;occurredAt:string}|null;
};
export const C3GarmentInspectionInput = z.object({
  quantityVersion: z.uuid(), qualifiedQuantity: z.number().int().nonnegative(), problem: z.string().trim().max(1000),
}).strict();
const denied = (): never => { throw new ApplicationError("FORBIDDEN","当前岗位无权办理本批成衣到仓质检",403); };

const sql = `SELECT r.receipt_id AS "receiptId",e.event_id AS "eventId",o.production_order_id AS "orderId",
  po.line_id AS "lineId",o.design_style_no AS "orderNumber",po.po_number AS "poNumber",po.color,
  production.supplier_name_snapshot AS "supplierName",r.cutting_order_id AS "cuttingOrderId",
  o.created_by AS "createdBy",o.primary_merchandiser_id AS "merchandiserId",
  coalesce(corrected.correction_id,r.receipt_id) AS "quantityVersion",coalesce(corrected.actual_quantity,r.actual_quantity)::int AS quantity,
  r.received_at AS "receivedAt", inspection.after_state AS result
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
 LEFT JOIN LATERAL (SELECT a.after_state FROM operation_events a WHERE a.entity_type='receiving_receipt'
   AND a.entity_id=r.receipt_id::text AND a.action='receiving.garment_quality.record'
   AND a.after_state->>'quantityVersion'=coalesce(corrected.correction_id,r.receipt_id)::text
   ORDER BY a.created_at DESC,a.event_id DESC LIMIT 1) inspection ON true
 WHERE b.deleted_at IS NULL AND coalesce(corrected.actual_quantity,r.actual_quantity)>0
 AND NOT EXISTS(SELECT 1 FROM sourcing_production_exclusions x WHERE x.production_order_id=production.production_order_id)`;

export class C3GarmentQuality {
  constructor(private readonly pool: Pool, private readonly enabled: boolean,
    private readonly events = new OperationEventRepository(), private readonly idempotency = new IdempotencyService()) {}
  private async role(db: DB, actor: TrustedActorContext, lock = false) {
    return this.enabled && (isRootActor(actor)
      || actor.actorRoles.includes("quality_control") && await firstDevelopmentActiveRole(db,actor.actorId,"quality_control",lock));
  }
  private async technicalScope(db: DB, actor: TrustedActorContext, receipt: Receipt) {
    if(isRootActor(actor))return true;
    // No blanket grant to a QC role. Preserve the Release's existing technical
    // readers available on this branch. An independent assigned QC requires the
    // original order-level scope/assignment, not a guessed default recipient.
    for (const role of ["owner_group","production_management","pmc","pattern_room_supervisor","development_clerk"]) {
      if(actor.actorRoles.includes(role)&&await firstDevelopmentActiveRole(db,actor.actorId,role))return true;
    }
    if(actor.actorId===receipt.createdBy && actor.actorRoles.includes("sample_designer") &&
      await firstDevelopmentActiveRole(db,actor.actorId,"sample_designer"))return true;
    return actor.actorId===receipt.merchandiserId && actor.actorRoles.includes("order_merchandiser") &&
      await firstDevelopmentActiveRole(db,actor.actorId,"order_merchandiser");
  }
  private async receipt(db: DB, receiptId: string) {
    return (await db.query<Receipt>(sql+" AND r.receipt_id=$1",[receiptId])).rows[0]??null;
  }
  private async authorizedReceipt(db: DB, actor: TrustedActorContext, id:string) {
    const receipt=await this.receipt(db,id);
    if(!receipt||!await this.technicalScope(db,actor,receipt))return denied();
    return receipt;
  }
  async read(actor: TrustedActorContext,id:string){
    if(!await this.role(this.pool,actor))return denied();
    const r=await this.authorizedReceipt(this.pool,actor,id);
    return { receiptId:r.receiptId,quantityVersion:r.quantityVersion,orderNumber:r.orderNumber,poNumber:r.poNumber,
      color:r.color,supplierName:r.supplierName,quantity:r.quantity,receivedAt:r.receivedAt,result:r.result };
  }
  async record(actor: TrustedActorContext,id:string,input:z.infer<typeof C3GarmentInspectionInput>,key:string) {
    const db=await this.pool.connect();
    try {
      await db.query("BEGIN");
      if(!await this.role(db,actor,true))return denied();
      const prior=await this.authorizedReceipt(db,actor,id);
      const hash=createHash("sha256").update(JSON.stringify([id,input])).digest("hex");
      const saved=await this.idempotency.execute(db,{scope:"receiving.garment_quality.record",actorKey:actor.actorId,key,requestHash:hash,
        expiresAt:new Date(Date.now()+86400000)},async()=>{
        // Share Main's existing original cutting-scope lock with corrections.
        await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`cutting:${prior.cuttingOrderId}`]);
        const current=await this.authorizedReceipt(db,actor,id);
        if(current.quantityVersion!==input.quantityVersion || current.result)
          throw new ApplicationError("CONFLICT","本批实收数量版本已变或已办理，请重新读取",409);
        if(input.qualifiedQuantity>current.quantity || (input.qualifiedQuantity<current.quantity&&!input.problem))
          throw new ApplicationError("VALIDATION_ERROR","核对本批实收，存在不合格时请填写具体问题",400);
        const now=(await db.query<{at:Date}>("SELECT CURRENT_TIMESTAMP AS at")).rows[0]!.at;
        if(now<current.receivedAt)throw new ApplicationError("CONFLICT","到仓质检不能早于原实收",409);
        const eventId=await this.events.append(db,actor,{
          action:"receiving.garment_quality.record",entityType:"receiving_receipt",entityId:id,
          after:{receiptId:id,orderId:current.orderId,lineId:current.lineId,quantity:current.quantity,...input,occurredAt:now.toISOString()},
        });
        return {statusCode:201,response:{eventId,receiptId:id,quantityVersion:input.quantityVersion}};
      });
      await db.query("COMMIT");return saved;
    }catch(error){await db.query("ROLLBACK");throw error;}
    finally{db.release();}
  }
  async todos(actor: TrustedActorContext, todoId?:string): Promise<TodoResponse[]> {
    if(!await this.role(this.pool,actor)||!actor.authorizationCapabilities?.includes("todo:view"))return [];
    const params=todoId?[todoId]:[];
    const rows=(await this.pool.query<Receipt>(sql+(todoId?" AND e.event_id=$1":"")+" ORDER BY r.received_at DESC,r.receipt_id",params)).rows;
    const pending:TodoResponse[]=[];
    for(const row of rows){
      if(row.result||!await this.technicalScope(this.pool,actor,row))continue;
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
