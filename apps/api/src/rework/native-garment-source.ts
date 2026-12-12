import type { PoolClient } from 'pg';
import type { C3GarmentQuality, GarmentReworkSource } from '../receiving/c3-garment-quality.js';
import { ApplicationError } from '../platform/errors.js';
import type { TrustedActorContext } from '../tools/repositories.js';

type DB=Pick<PoolClient,'query'>;
export async function lockBoundGarmentSource(db:PoolClient,actor:TrustedActorContext,id:string,quality:C3GarmentQuality,mode:"submit"|"replay"){
  // Read before the rework row lock so C3/corrections and this command use
  // the original lock order, then the caller locks the draft and its version.
  const binding=(await db.query<{binding:string|null}>(`SELECT to_jsonb(r)->>'source_garment_qc_event_id' AS binding
    FROM rework_orders r WHERE r.rework_order_id=$1 AND (r.created_by=$2 OR $3)`,
    [id,actor.actorId,actor.actorRoles.includes('root_superuser')])).rows[0]?.binding;
  if(!binding)return null;
  const source=(await db.query<GarmentReworkSource>(`SELECT resource_id AS "orderId",payload->>'receiptId' AS "receiptId",
    payload->>'quantityVersion' AS "quantityVersion", event_id AS "eventId"
    FROM digital_production_task_events WHERE event_id=$1 AND event_kind='garment_receipt_qc' AND resource_kind='order'`,[binding])).rows[0];
  if(!source)throw new ApplicationError('CONFLICT','成衣原返工状态或来源不可核验',409);
  if(mode==="replay")await quality.authorizeReworkReplay(db,actor,source);
  else await quality.lockReworkSource(db,actor,source);
  return binding;
}

export async function originalGarmentImage(db:DB,eventId?:string|null){
  return Boolean(eventId&&(await db.query<{ready:boolean}>('SELECT c4_garment_rework_has_original_image($1) AS ready',[eventId])).rows[0]?.ready);
}
