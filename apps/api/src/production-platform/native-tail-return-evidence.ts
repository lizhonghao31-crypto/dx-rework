import type {PoolClient} from "pg";
import {z} from "zod";

export const NativeTailReturnNodes=["核配","纸样","裁板","工艺","车板","洗水"] as const;
export const NativeTailProblemCategories=["尺寸","版型","工艺","面料","辅料","车缝","洗水","其他"] as const;

const recordedReturn=z.object({
 note:z.string(),returnNodes:z.array(z.enum(NativeTailReturnNodes)).min(1),
 problemCategories:z.array(z.enum(NativeTailProblemCategories)).optional(),attachmentIds:z.array(z.uuid()),
});
export function tailReturnProblem(payload:unknown){
 const original=recordedReturn.parse(payload);
 return {note:original.note,returnNodes:original.returnNodes,
  problemCategories:original.problemCategories?.length?original.problemCategories:["其他" as const]};
}

/** Call only after authorizing the exact issue or its assigned successor.
 * Tail photos remain bound to the original inspection, not to board materials or customer comments. */
export async function tailReturnEvidence(db:Pick<PoolClient,"query">,source:string,tailTask:string,payload:unknown){
 const {attachmentIds}=recordedReturn.parse(payload);
 const photos=(await db.query<{attachmentId:string;name:string}>(`SELECT a.attachment_id "attachmentId",a.original_filename name
   FROM digital_development_upload_purposes p
   JOIN digital_development_attachment_bindings b ON b.attachment_id=p.attachment_id AND b.source_id=p.source_id
   JOIN attachments a ON a.attachment_id=b.attachment_id AND a.entity_type='digital_development' AND a.entity_id=b.source_id::text
   WHERE p.source_id=$1 AND p.task_id=$2 AND p.purpose='尾查照片' AND a.status='ready'
     AND a.mime_type IN ('image/jpeg','image/png','image/webp') AND a.attachment_id=ANY($3::uuid[])
   ORDER BY array_position($3::uuid[],a.attachment_id)`,[source,tailTask,attachmentIds])).rows;
 return {...tailReturnProblem(payload),photos};
}
