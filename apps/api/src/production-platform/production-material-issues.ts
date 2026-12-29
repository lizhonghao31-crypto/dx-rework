import type {PoolClient} from 'pg';
import type {BulkMaterialsDispatch} from '@dx-rework/contracts/bulk-preparation';
import {quotationAmount,quotationExact} from '@dx-rework/contracts/digital-quotation';
import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import type {StatisticsTime} from '@dx-rework/contracts/production-statistics';
import type {FactoryShare} from './warehouse-factory-shares.js';
import {sourcedInstructionMaterialId} from './warehouse-instruction-demand.js';

type Destination=FactoryShare['destination'];
type Approval=Destination&{executionId?:string|null;lineIds:string[];approvedAt:Date;name:string};
type Item=BulkMaterialsDispatch['items'][number]&{stock?:boolean;name:string;warehouseDestination?:Destination};
type Dispatch={event_id:string;source_id:string|null;occurred_at:Date|null;recorded_at:Date;time_quality:string;
 payload:{supplierId:string;instructionVersion:number;items:Item[]};document:Pick<InstructionDocument,'accessories'|'fabrics'|'category'>|null};
type Allocation={eventId:string;materialId:string;lineId:string;issueId:string;quantity:string;returned:string;returnIds:string[];
 receipt:{recordId:string;version:number;unit:string}};

// A header is the current order approval even when one of its items went back
// to the former factory. For legacy sends, require a single provable assignment
// at recording, not just a matching supplier name or today's factory.
export function issueApproval(approvals:readonly Approval[],item:Pick<Item,'scope'|'warehouseDestination'>,header:string,recordedAt:Date){
 const line=item.scope?.lineId,dest=item.warehouseDestination;
 const matches=approvals.filter(a=>(!line||a.lineIds.includes(line))&&(dest?
  a.sourcingCaseId===dest.sourcingCaseId&&a.sourcingDecisionId===dest.sourcingDecisionId&&
  a.approvalSnapshotId===dest.approvalSnapshotId&&a.supplierId===dest.supplierId:
  a.approvedAt<=recordedAt));
 return matches.length===1&&(dest||matches[0]!.supplierId===header)?matches[0]:undefined;
}

// Resolve against immutable movement identities. A later correction of the
// receipt or reassignment to another material must not move the original send.
async function allocations(db:PoolClient,sourceId:string,ids:string[]){
 return (await db.query<Allocation>(`SELECT issued.evidence->>'eventId' AS "eventId",issued.material_id AS "materialId",
  issued.line_id AS "lineId",issued.movement_id AS "issueId",issued.amount::text AS quantity,
  jsonb_build_object('recordId',receipt.evidence->'recordId','version',receipt.evidence->'version','unit',receipt.evidence->'unit') AS receipt,
  back.returned,back.ids AS "returnIds"
 FROM digital_accessory_movements issued
 JOIN LATERAL (SELECT r.evidence FROM digital_accessory_movements r
   WHERE r.sku=issued.sku AND r.lot_id=issued.lot_id AND r.kind='receipt' AND r.sequence<issued.sequence
   ORDER BY r.sequence DESC LIMIT 1) receipt ON true
 CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount),0)::text AS returned,coalesce(array_agg(r.movement_id ORDER BY r.sequence),'{}') AS ids
   FROM digital_accessory_movements r WHERE r.sku=issued.sku AND r.lot_id=issued.lot_id
   AND r.source_id=issued.source_id AND r.line_id=issued.line_id AND r.kind='return'
   AND r.evidence->>'issueId'=issued.movement_id::text) back
 WHERE issued.source_id=$1 AND issued.kind='issue' AND issued.evidence->>'eventId'=ANY($2::text[])
 ORDER BY issued.sequence`,[sourceId,ids])).rows;
}

function issueAmounts(item:Item,rows:Allocation[],refs:string[]){
 const grossQuantity=item.quantity;
 if(!item.stock)return {grossQuantity,returnedQuantity:0,effectiveQuantity:grossQuantity};
 const allocations=item.scope?.allocations;
 const unknown={grossQuantity,returnedQuantity:null,effectiveQuantity:null};
 if(!allocations?.length||allocations.length!==rows.length)return unknown;
 const remaining=new Map(allocations.map(a=>[a.receipt.recordId+':'+a.receipt.version,quotationExact(a.quantity)]));
 let gross=0n,returned=0n;
 for(const row of rows){
  const amount=quotationExact(row.quantity),back=quotationExact(row.returned);
  const key=row.receipt.recordId+':'+row.receipt.version;
  if(remaining.get(key)!==amount||row.receipt.unit!==item.unit||back>amount)return unknown;
  remaining.delete(key);
  gross+=amount;returned+=back;
  refs.push('issue:'+row.issueId,...row.returnIds.map(id=>'return:'+id));
 }
 if(gross!==quotationExact(String(grossQuantity)))return unknown;
 return {grossQuantity,returnedQuantity:Number(quotationAmount(returned)),effectiveQuantity:Number(quotationAmount(gross-returned))};
}

/** Shared by the authorized PO and period reads, within the caller's snapshot. */
export async function productionMaterialIssues(db:PoolClient,orderId:string){
 const {rows}=await db.query<Dispatch>(`SELECT e.event_id,e.payload,e.occurred_at,e.recorded_at,e.time_quality,o.source_id,v.document
  FROM digital_production_task_events e JOIN digital_production_orders o ON o.production_order_id=e.resource_id
  LEFT JOIN digital_instruction_versions v ON v.production_order_id=o.production_order_id AND v.version::text=e.payload->>'instructionVersion'
  WHERE e.resource_kind='order' AND e.resource_id=$1 AND e.event_kind='bulk_materials_dispatched'
  ORDER BY e.recorded_at,e.event_id`,[orderId]);
 if(!rows.length)return [];
 const approvals=(await db.query<Approval>(`SELECT a.sourcing_case_id AS "sourcingCaseId",a.sourcing_decision_id AS "sourcingDecisionId",
  a.sourcing_approval_snapshot_id AS "approvalSnapshotId",a.supplier_id AS "supplierId",a.supplier_name_snapshot AS name,a.approved_at AS "approvedAt",
  sourcing_factory_execution_basis(a.sourcing_case_id,a.sourcing_decision_id) AS "executionId",
  array_agg(m.line_id) AS "lineIds"
  FROM digital_production_child_lines m JOIN sourcing_approval_snapshots a ON a.sourcing_case_id=m.child_id
  JOIN sourcing_approval_snapshot_lines l ON l.sourcing_approval_snapshot_id=a.sourcing_approval_snapshot_id AND m.child_line_key=l.position::text
  WHERE m.module='sourcing' AND m.production_order_id=$1 GROUP BY a.sourcing_approval_snapshot_id`,[orderId])).rows;
 const sourceId=rows[0]!.source_id,stockIds=rows.filter(r=>r.payload.items.some(i=>i.stock)).map(r=>r.event_id);
 const stock=sourceId&&stockIds.length?await allocations(db,sourceId,stockIds):[];
 const bound=stock.map(row=>({...row,instructionId:sourcedInstructionMaterialId(orderId,sourceId!,row.materialId)}));
 return rows.flatMap(event=>event.payload.items.map(item=>{
  const {materialId,unit}=item,{instructionVersion}=event.payload;
  const approval=issueApproval(approvals,item,event.payload.supplierId,event.recorded_at);
  // A pooled receipt has no PO key. Only the unique PO of its own
  // immutable approval can disambiguate it, never a current assignment.
  const lineId=item.scope?.lineId??(approval?.lineIds.length===1?approval.lineIds[0]!:null);
  const fabric=event.document?.fabrics?.find(r=>r.id===materialId);
  const accessory=event.document?.accessories?.find(r=>r.id===materialId);
  const type=fabric&&!accessory?'fabric':accessory&&!fabric?'accessory':'material';
  const ref='material-issue:'+event.event_id,sourceRefs=[ref,'instruction:'+orderId+':v'+instructionVersion];
  if(approval)sourceRefs.push('approval:'+approval.approvalSnapshotId,'decision:'+approval.sourcingDecisionId);
  const time:StatisticsTime=event.occurred_at?{at:event.occurred_at.toISOString(),date:null,precision:'instant',
   quality:['现场登记','已核实'].includes(event.time_quality)?'verified':'unverified',sourceRefs:[ref]}:
   {at:null,date:null,precision:'unknown',quality:'unknown',sourceRefs:[ref]};
  const amounts=issueAmounts(item,bound.filter(row=>row.eventId===event.event_id&&row.lineId===lineId&&row.instructionId===materialId),sourceRefs);
  return {id:event.event_id+':'+materialId,instructionVersion,materialId,lineId,unit,type,name:item.name,category:event.document?.category??null,
   factoryId:approval?.supplierId??null,factoryName:approval?.name,decisionId:approval?.sourcingDecisionId,executionId:approval?.executionId,
   scopeVersion:'instruction:'+instructionVersion+':approval:'+(approval?.approvalSnapshotId??'unmapped'),
   time,recordedAt:event.recorded_at.toISOString(),sourceRefs,...amounts};
 }));
}
