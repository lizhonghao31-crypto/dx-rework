import type {PoolClient} from "pg";
import type {TrustedActorContext} from "../tools/repositories.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";

type DB=Pick<PoolClient,"query">;
type Actor=TrustedActorContext;
type Photo={attachmentId:string;filename:string};
type ScopedRow={
 lineId:string;poNumber:string|null;cuttingRecordId:string;cuttingOrderId:string;
 pieceCount:number;actualCutCount:number;recordedByName:string;recordedAt:Date;
 sourceVersion:number;sourceRound:number;instructionVersion:number;photos:Photo[];
};

export async function activeC2WarehouseRole(db:DB,actor:Actor,lock=false){
 for(const role of ["warehouse_receiver","warehouse_supervisor"]){
  if(actor.actorRoles.includes(role)&&await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return true;
 }
 return false;
}

async function isAssignedWarehouse(db:DB,actor:Actor,orderId:string){
 const assigned=(await db.query<{warehouse_worker_id:string|null}>(
  "SELECT warehouse_worker_id FROM digital_preparation_responsibilities WHERE production_order_id=$1 ORDER BY version DESC LIMIT 1",
  [orderId])).rows[0];
 return assigned?.warehouse_worker_id===actor.actorId&&await activeC2WarehouseRole(db,actor);
}

/** The warehouse read window is scoped to a mother order, never the cutting
 * directory. Only completed physical rows with their immutable stage-6
 * published basis appear. Retain current original cutting corrections. */
export async function readC2WarehouseCutting(db:DB,orderId:string,lineId?:string){
 return (await db.query<ScopedRow>(`SELECT po.line_id AS "lineId",po.po_number AS "poNumber",r.cutting_record_id AS "cuttingRecordId",
    c.cutting_order_id AS "cuttingOrderId",actual.piece_count::int AS "pieceCount",actual.actual_cut_count::int AS "actualCutCount",
    recorder.display_name AS "recordedByName",r.recorded_at AS "recordedAt",v.source_round AS "sourceRound",
    v.version AS "instructionVersion",e.after_state#>'{preparation,sourceVersion}' AS "sourceVersion",
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('attachmentId',a.attachment_id,'filename',a.original_filename) ORDER BY original.position)
      FROM unnest(r.attachment_ids) WITH ORDINALITY original(attachment_id,position)
      JOIN attachments a USING(attachment_id)
      WHERE a.status='ready' AND a.entity_type='cutting_record' AND a.entity_id=r.cutting_record_id::text
       AND a.mime_type IN ('image/jpeg','image/png','image/webp')
    ),'[]'::jsonb) AS photos
   FROM digital_production_orders o
   JOIN digital_sourcing_po_bindings b ON b.production_order_id=o.production_order_id
   JOIN digital_production_po_lines po ON po.line_id=b.line_id AND po.production_order_id=o.production_order_id
   JOIN cutting_orders c ON c.sourcing_case_id=b.sourcing_case_id AND c.sourcing_line_position=b.position
   JOIN sourcing_cases s ON s.sourcing_case_id=c.sourcing_case_id AND s.deleted_at IS NULL
   JOIN cutting_records r ON r.cutting_order_id=c.cutting_order_id
   JOIN current_cutting_records actual ON actual.cutting_record_id=r.cutting_record_id AND actual.cutting_order_id=c.cutting_order_id
   JOIN operation_events e ON e.event_id=r.operation_event_id AND e.action='cutting.record.create' AND e.entity_type='cutting_order'
    AND e.entity_id=c.cutting_order_id::text AND e.actor_id=r.recorded_by
    AND e.after_state#>>'{preparation,productionOrderId}'=o.production_order_id::text
    AND e.after_state#>>'{preparation,sourceId}'=o.source_id::text
    AND e.after_state#>>'{preparation,lineId}'=po.line_id::text
    AND e.after_state#>>'{preparation,approvalId}'=c.approval_snapshot_id::text
    AND jsonb_typeof(e.after_state#>'{preparation,sourceVersion}')='number'
   JOIN digital_instruction_versions v ON v.production_order_id=o.production_order_id
    AND v.version::text=e.after_state#>>'{preparation,instructionVersion}'
    AND v.source_round::text=e.after_state#>>'{preparation,sourceRound}'
   JOIN digital_instruction_preparation_bases original_basis ON original_basis.production_order_id=o.production_order_id
    AND original_basis.instruction_version=v.version AND original_basis.technical_revision=e.after_state#>>'{preparation,technicalRevision}'
   JOIN digital_bulk_preparations p ON p.production_order_id=o.production_order_id AND p.source_id=o.source_id
    AND p.instruction_version=v.version AND p.source_round=v.source_round
   JOIN digital_production_tasks t ON t.route_instance_id=p.preparation_id AND t.node_key='bulk_cutting'
    AND t.task_id::text=e.after_state#>>'{preparation,taskId}'
   JOIN app_users recorder ON recorder.id=r.recorded_by
   WHERE o.production_order_id=$1 AND ($2::uuid IS NULL OR po.line_id=$2)
   ORDER BY po.position`,[orderId,lineId??null])).rows;
}

export async function canReadC2WarehouseCuttingPhoto(db:DB,actor:Actor,scope:{warehouseOrderId:string;warehouseLineId:string},
 binding:Readonly<{attachmentId:string;entityType:string;entityId:string;mimeType:string}>){
 if(binding.entityType!=="cutting_record"||!binding.mimeType.startsWith("image/")||
    !await isAssignedWarehouse(db,actor,scope.warehouseOrderId))return false;
 const rows=await readC2WarehouseCutting(db,scope.warehouseOrderId,scope.warehouseLineId);
 return rows.some(row=>row.cuttingRecordId===binding.entityId&&row.photos.some(photo=>photo.attachmentId===binding.attachmentId));
}
