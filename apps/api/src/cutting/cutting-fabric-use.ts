import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import type {CreateCuttingRecord,CuttingOrderDetail} from '@dx-rework/contracts';
import {BulkMaterialIssueAllocationSchema} from '@dx-rework/contracts/bulk-preparation';
import {ApplicationError} from '../platform/errors.js';

type Db=Pick<PoolClient,'query'>;
type DisplayLot=NonNullable<CuttingOrderDetail['fabricLots']>[number];
type Lot=DisplayLot&{eventId:string;lineId:string;receipt:z.infer<typeof BulkMaterialIssueAllocationSchema>['receipt'];reportId:string;decisionId:string|null};
const issue=z.object({
 materialId:z.uuid(),name:z.string(),unit:z.string(),
 warehouseBasis:z.object({lineId:z.uuid().nullable(),scopeRef:z.string()}),
 warehouseDestination:z.object({approvalSnapshotId:z.uuid()}),
 scope:z.object({lineId:z.uuid().nullable(),scopeRef:z.string(),allocations:z.array(BulkMaterialIssueAllocationSchema)}),
 warehouseFabricReports:z.array(z.object({receipt:BulkMaterialIssueAllocationSchema.shape.receipt,id:z.uuid(),decisionId:z.uuid().nullable()})),
});
type Issue={event_id:string;occurred_at:Date;payload:{items:unknown[]}};
export type CutScope={line_id:string;approval_snapshot_id:string;single:boolean};

export function issuedFabricLots(scope:CutScope,events:Issue[]):Lot[]{
 const lots:Lot[]=[],counts=new Map<string,number>();
 for(const event of events)for(const [index,item] of event.payload.items.entries()){
  const parsed=issue.safeParse(item);
  if(!parsed.success)continue;
  const {warehouseBasis,warehouseDestination,scope:input,name,unit,materialId,warehouseFabricReports}=parsed.data;
  if(warehouseDestination.approvalSnapshotId!==scope.approval_snapshot_id||warehouseBasis.lineId!==input.lineId||
    warehouseBasis.scopeRef!==input.scopeRef||(input.lineId===null?!scope.single:input.lineId!==scope.line_id))continue;
  for(const [part,{receipt,quantity}] of input.allocations.entries()){
   const report=warehouseFabricReports.find(row=>row.receipt.recordId===receipt.recordId&&row.receipt.version===receipt.version&&
    row.receipt.quantityRowKey===receipt.quantityRowKey);
   if(!report)continue;
   const key=createHash('sha256').update(JSON.stringify([scope.line_id,event.event_id,index,part])).digest('hex');
   const batchNumber=(counts.get(materialId)??0)+1;
   counts.set(materialId,batchNumber);
   lots.push({key,name,batchNumber,materialId,unit,issued:quantity,issuedAt:event.occurred_at.toISOString(),receiptVersion:receipt.version,
    eventId:event.event_id,lineId:scope.line_id,receipt,reportId:report.id,decisionId:report.decisionId});
  }
 }
 return lots;
}

// Never infer use from a purchase or inspection. A shared issue cannot be
// attributed to any specific PO once there are multiple lines.
export async function readIssuedFabric(db:Db,orderId:string,cuttingOrderId:string){
 const scope=(await db.query<CutScope>(`SELECT l.line_id,c.approval_snapshot_id,
   (SELECT count(*)=1 FROM digital_production_po_lines WHERE production_order_id=$1) AS single
  FROM digital_production_child_lines l JOIN cutting_orders c ON c.cutting_order_id=l.child_id
  WHERE l.production_order_id=$1 AND l.module='cutting' AND l.child_id=$2 AND l.child_line_key='record'
   AND EXISTS (SELECT 1 FROM digital_production_child_lines src WHERE src.module='sourcing'
    AND src.production_order_id=$1 AND src.line_id=l.line_id AND src.child_id=c.sourcing_case_id
    AND src.child_line_key=c.sourcing_line_position::text)
   AND NOT EXISTS (SELECT 1 FROM digital_production_child_lines sibling WHERE sibling.module='cutting'
    AND sibling.production_order_id=$1 AND sibling.line_id=l.line_id AND sibling.child_id<>l.child_id)`,[orderId,cuttingOrderId])).rows;
 if(scope.length!==1)return [];
 const events=await db.query<Issue>(`SELECT event_id,occurred_at,payload FROM digital_production_task_events
  WHERE resource_kind='order' AND resource_id=$1 AND event_kind='bulk_materials_dispatched'
  ORDER BY recorded_at,event_id`,[orderId]);
 return issuedFabricLots(scope[0]!,events.rows);
}
export function displayLot({key,materialId,name,batchNumber,unit,issued,issuedAt,receiptVersion,used}:DisplayLot):DisplayLot{
 return {key,materialId,name,batchNumber,unit,issued,issuedAt,receiptVersion,...(used?{used}:{})};
}
export async function recordedFabric(db:Db,recordId:string){
 const stored=(await db.query<{lots:Lot[]|null}>(`SELECT e.after_state->'fabricUse' AS lots FROM cutting_records r
   JOIN operation_events e ON e.event_id=r.operation_event_id WHERE r.cutting_record_id=$1`,[recordId])).rows[0];
 return stored?.lots?.map(displayLot)??[];
}
const invalid=(message:string):never=>{throw new ApplicationError('INVALID_STATE_TRANSITION',message,409);};
export function captureFabricUse(lots:Lot[],input:CreateCuttingRecord['fabricUse']){
 const available=new Map(lots.map(lot=>[lot.key,lot]));
 const required=new Set(lots.map(lot=>lot.materialId));
 const used=(input??[]).map(row=>{
  const lot=available.get(row.key)??invalid('请按本单、本 PO 实际发料批次登记，不可重复或跨单领用');
  if(!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,6})?$/.test(row.quantity)||Number(row.quantity)<=0||Number(row.quantity)>Number(lot.issued))
   invalid(lot.name+'本批用量应大于零且不超过已发 '+lot.issued+' '+lot.unit);
  required.delete(lot.materialId);
  available.delete(row.key);
  return {...lot,used:row.quantity};
 });
 if(required.size)invalid('请核对每种已发面料的实际领用批次和用量');
 return used;
}
