import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {GarmentInspectionSchema,type GarmentInspection,type GarmentInspectionInput,type GarmentReceiptDetail} from '@dx-rework/contracts/production-readiness';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {acceptanceBusinessContext,businessNow} from '../acceptance-clock/business-time.js';
import {ApplicationError} from '../platform/errors.js';
import {DigitalProductionAccessPolicy,digitalForbidden,digitalNotFound} from './access-policy.js';
import {garmentStyleImages,garmentStyleUrl,readGarmentReceipts} from './garment-receipt-source.js';
import {exactUnboundQualityPhotos,garmentReceiptQualityAttachment} from './original-quality-photo.js';
import {wholeOrderActiveSql} from './whole-order-visibility.js';

const conflict=():never=>{throw new ApplicationError('GARMENT_QUALITY_CONFLICT','本笔实收或检查已变化，请刷新原记录核对',409);};
async function source(db:PoolClient,actor:TrustedActorContext,receiptId:string){
 const [receipt]=await readGarmentReceipts(db,actor,{receiptId});
 return receipt??digitalNotFound();
}
async function inspections(db:PoolClient,orderId:string|null,receiptId:string):Promise<GarmentInspection[]>{
 const events=await db.query(`SELECT e.event_id,e.occurred_at,e.payload,u.display_name
  FROM digital_production_task_events e LEFT JOIN app_users u ON u.id=e.actor_id
  WHERE e.event_kind='garment_receipt_qc' AND e.payload->>'receiptId'=$1
   AND (e.resource_kind='order' AND e.resource_id=$2
    OR $2::uuid IS NULL AND e.resource_kind IS NULL AND e.resource_id IS NULL)
  ORDER BY e.recorded_at DESC,e.event_id DESC`,[receiptId,orderId]);
 return events.rows.map(({event_id,occurred_at,payload,display_name}):GarmentInspection=>({
  eventId:event_id,quantityVersion:payload.quantityVersion,operator:display_name,
  result:payload.result??(payload.qualifiedQuantity===payload.quantity?'qualified':'unqualified'),
  completedAt:occurred_at?.toISOString()??null,qualifiedQuantity:payload.qualifiedQuantity??null,
  problem:payload.problem??'',attachmentIds:payload.attachmentIds??[],
 }));
}

export class GarmentInspectionService{
 constructor(private readonly database:Pool){}
 private async query<T>(action:(db:PoolClient)=>Promise<T>){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const result=await action(db);
   await db.query('COMMIT');return result;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async detail(actor:TrustedActorContext,receiptId:string):Promise<GarmentReceiptDetail>{
  return this.query(async db=>{
   const row=await source(db,actor,receiptId),history=await inspections(db,row.orderId,receiptId);
   const images=await garmentStyleImages(db,[receiptId]);
   return {
    receiptId,orderId:row.orderId,batchId:row.batchId,quantityVersion:row.quantityVersion,styleNo:row.styleNo,
    poNumber:row.poNumber,color:row.color,factoryName:row.factoryName,merchandiserName:row.merchandiserName,
    receiptNumber:row.receiptNumber,styleImageUrl:garmentStyleUrl(receiptId,images),quantity:row.quantity,
    receivedAt:row.receivedAt,receivedDate:row.receivedDate,precision:row.precision,work:row.work,
    canRecord:row.canRecord,canInitiate:row.canInitiate,canResume:!!row.work?.canResume,
    inspection:row.inspected?history.find(item=>item.eventId===row.eventId)??null:null,history,previousEventId:row.eventId,
   };
  });
 }
 async authorizeUpload(actor:TrustedActorContext,receiptId:string,version:string){
  if(!isRootActor(actor)&&!actor.actorRoles.includes('quality_control'))return digitalForbidden();
  return this.query(async db=>{
   const row=await source(db,actor,receiptId);
   if(!row.canRecord||row.quantityVersion!==version)conflict();
  });
 }
 async canReadReport(actor:TrustedActorContext,receiptId:string,version:string,eventId:string,attachmentId:string){
  return this.query(async db=>{
   const row=await source(db,actor,receiptId);
   return Boolean((await db.query(`SELECT 1 FROM digital_production_task_events e
    JOIN attachments a ON a.entity_type=$6 AND a.entity_id=e.event_id::text
      AND a.status='ready' AND e.payload->'attachmentIds' ? a.attachment_id::text
    WHERE e.event_id=$1 AND e.event_kind='garment_receipt_qc' AND e.payload->>'receiptId'=$2
      AND e.payload->>'quantityVersion'=$3 AND a.attachment_id=$4
      AND (e.resource_kind='order' AND e.resource_id=$5
       OR $5::uuid IS NULL AND e.resource_kind IS NULL AND e.resource_id IS NULL)`,
   [eventId,receiptId,version,attachmentId,row.orderId,garmentReceiptQualityAttachment])).rowCount);
  });
 }
 async canReadStyle(actor:TrustedActorContext,receiptId:string,attachmentId:string){
  return this.query(async db=>{
   // A finishing supervisor can see the receipt's style, never the QC
   // documents. Reuse the precise native-receipt scope on that role.
   if(actor.actorRoles.includes('tail_supervisor')&&actor.authorizationCapabilities?.includes('process:configure')
      &&await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'tail_supervisor')){
    if(!(await db.query(`SELECT 1 FROM receiving_receipts r JOIN receiving_batches b USING(receiving_batch_id)
      LEFT JOIN digital_production_child_links l ON l.module='receiving' AND l.child_id=r.receipt_id
      WHERE r.receipt_id=$1 AND b.deleted_at IS NULL AND ${await wholeOrderActiveSql(db,'order','l.production_order_id')}
       AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM acceptance_sla_clock_resources x
        WHERE x.scenario_id=$2 AND x.resource_kind='order' AND x.resource_id=l.production_order_id))`,
     [receiptId,acceptanceBusinessContext()?.scenarioId??null])).rowCount)return false;
   }else await source(db,actor,receiptId);
   return (await garmentStyleImages(db,[receiptId])).get(receiptId)===attachmentId;
  });
 }

 async record(actor:TrustedActorContext,receiptId:string,input:GarmentInspectionInput,key:string){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key)||!GarmentInspectionSchema.safeParse(input).success)
    throw new ApplicationError('VALIDATION_ERROR','请上传报告并选择本次检查结论',400);
  const command='garment-inspection:'+receiptId,payloadHash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const db=await this.database.connect();
  try{
   await db.query('BEGIN');
   await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
   if(!isRootActor(actor)&&(!actor.actorRoles.includes('quality_control')||
     !await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,'quality_control')))digitalForbidden();
   // Take the native correction lock before the final receipt/version read.
   await db.query(`SELECT b.receiving_batch_id FROM receiving_batches b JOIN receiving_receipts r USING(receiving_batch_id)
    WHERE r.receipt_id=$1 FOR SHARE OF b`,[receiptId]);
   const row=await source(db,actor,receiptId);
   const prior=(await db.query('SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',
    [actor.actorId,command,key])).rows[0];
   if(prior){if(prior.payload_hash!==payloadHash)conflict();await db.query('COMMIT');return prior.response;}
   if(!row.canRecord||row.quantityVersion!==input.quantityVersion||row.eventId!==input.expectedEventId)conflict();
   if(!await exactUnboundQualityPhotos(db,actor.actorId,input.attachmentIds))
    throw new ApplicationError('GARMENT_QUALITY_CONFLICT','检查报告须由本人上传且可用，不能借用其他记录的图片',409);
   const snapshot=row.orderId?(await db.query('SELECT snapshot_id FROM digital_sla_order_snapshots WHERE production_order_id=$1 ORDER BY revision DESC LIMIT 1',[row.orderId])).rows[0]:null;
   const eventId=randomUUID(),occurredAt=businessNow().toISOString();
   const payload={receiptId,quantityVersion:row.quantityVersion,quantity:row.quantity,result:input.result,
    attachmentIds:input.attachmentIds,snapshotId:snapshot?.snapshot_id??null};
   await db.query(`INSERT INTO digital_production_task_events(event_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload)
     VALUES($1,$2,$3,'garment_receipt_qc',$4,$5,'现场登记',$6)`,
    [eventId,row.orderId?'order':null,row.orderId,actor.actorId,occurredAt,JSON.stringify(payload)]);
   await db.query('UPDATE attachments SET entity_type=$1,entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=ANY($3::uuid[])',
    [garmentReceiptQualityAttachment,eventId,input.attachmentIds]);
   const response={receiptId,eventId};
   await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',
    [actor.actorId,command,key,payloadHash,JSON.stringify(response)]);
   await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
}
