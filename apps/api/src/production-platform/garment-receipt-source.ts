import type {PoolClient} from 'pg';
import type {FinishingReceipt,GarmentInspection} from '@dx-rework/contracts/production-readiness';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {acceptanceBusinessContext,businessScopeKey} from '../acceptance-clock/business-time.js';
import {receiptWorkStage} from '../rework/receipt-work-stage.js';
import {hasReceiptBinding} from '../rework/receipt-source-quantity.js';
import {receiptQuantityVersionSql} from '../receiving/receiving-delivery-note.js';
import {backfillDateSql} from '../receiving/receiving-date.js';
import {readNativeReceiptExceptions} from '../receiving/native-receipt-qualification.js';
import {digitalForbidden} from './access-policy.js';
import {readJourneySelectionAccess} from './journey-selection-access.js';
import {garmentInspectionTiming} from './garment-sla-evidence.js';
import {slaApplicationsByOrder} from './sla-applied-window.js';

type DB=Pick<PoolClient,'query'>;
type Candidate={
 order_id:string|null;receipt_id:string;receiving_batch_id:string;style_no:string;design_style_no:string|null;customer_code:string|null;
 line_id:string|null;po_number:string|null;color:string|null;supplier_id:string|null;supplier_name:string|null;
 merchandiser_id:string|null;merchandiser_name:string|null;closed:boolean;position:string;
};
type State={
 order_id:string|null;receipt_id:string;quantity:string;quantity_version:string;received_at:Date;received_date:string|null;
 inspected:boolean;event_id:string|null;result:GarmentInspection['result']|null;qualified_quantity:number|null;
 snapshot_id:string|null;rule_version:string;parameters_json:unknown;todo_id:string|null;created_at:Date;
 work_id:string|null;work_no:string|null;work_kind:'inhouse_finishing'|'qc_rework';work_status:string;creator:string|null;bound:string|null;
};

// Bound digital orders keep their existing object-level read range. Receipts
// without an order use the original active arrival and rework roles only.
export async function readGarmentReceipts(db:DB,actor:TrustedActorContext,filter:{search?:string;receiptId?:string;todoId?:string;forTodos?:boolean}){
 const candidates=(await db.query<Candidate>(`WITH original AS (
   SELECT r.receipt_id,r.receiving_batch_id,b.style_no,r.style_no AS receipt_style,
    row_number() OVER (PARTITION BY coalesce('cut:'||b.cutting_order_id::text,'style:'||upper(btrim(b.style_no)))
      ORDER BY r.received_at,r.receipt_id) AS position
   FROM receiving_receipts r JOIN receiving_batches b USING(receiving_batch_id)
   WHERE b.deleted_at IS NULL
  )
  SELECT r.*,o.production_order_id AS order_id,o.design_style_no,o.customer_code,p.line_id,p.po_number,p.color,
    o.primary_merchandiser_id AS merchandiser_id,person.display_name AS merchandiser_name,
    ship.supplier_id,ship.supplier_name_snapshot AS supplier_name,
    (closed.production_order_id IS NOT NULL OR EXISTS (SELECT 1 FROM digital_production_resource_lifecycle lifecycle
      WHERE lifecycle.state<>'active' AND (lifecycle.resource_kind='order' AND lifecycle.resource_id=o.production_order_id
       OR lifecycle.resource_kind='source' AND lifecycle.resource_id=o.source_id))) AS closed
  FROM original r
  LEFT JOIN digital_production_child_links link ON link.module='receiving' AND link.child_id=r.receipt_id
  LEFT JOIN digital_production_orders o ON o.production_order_id=link.production_order_id
  LEFT JOIN digital_production_child_lines m ON m.module='receiving' AND m.child_id=r.receipt_id
    AND m.production_order_id=o.production_order_id AND m.child_line_key='record'
  LEFT JOIN digital_production_po_lines p ON p.production_order_id=o.production_order_id AND p.line_id=m.line_id
  LEFT JOIN app_users person ON person.id=o.primary_merchandiser_id
  LEFT JOIN digital_order_closures closed ON closed.production_order_id=o.production_order_id
  LEFT JOIN sourcing_effective_receipt_links origin ON origin.receipt_id=r.receipt_id
  LEFT JOIN sourcing_production_factory_orders ship ON ship.production_order_id=origin.production_order_id
    AND ship.factory_decision_id IS NOT DISTINCT FROM origin.factory_decision_id
  WHERE ($1::uuid IS NULL OR EXISTS(SELECT 1 FROM acceptance_sla_clock_resources x
      WHERE x.scenario_id=$1 AND x.resource_kind='order' AND x.resource_id=o.production_order_id))
    AND ($2::uuid IS NULL OR r.receipt_id=$2)
    AND (NOT $4::boolean OR (p.line_id IS NOT NULL AND EXISTS(
      SELECT 1 FROM digital_production_task_events e WHERE e.resource_kind='order'
       AND e.resource_id=o.production_order_id AND e.event_kind='garment_receipt_registered'
       AND e.payload->>'receiptId'=r.receipt_id::text AND ($5::uuid IS NULL OR e.event_id=$5))))
    AND ($3='' OR EXISTS(SELECT 1 FROM unnest(ARRAY[r.style_no,r.receipt_style,o.design_style_no,o.customer_code,p.po_number,p.color,ship.supplier_name_snapshot]) field
      WHERE strpos(lower(field),lower($3))>0))`,[acceptanceBusinessContext()?.scenarioId??null,filter.receiptId??null,filter.search??'',filter.forTodos??false,filter.todoId??null])).rows;
 const scopes=[...new Set(candidates.flatMap(row=>row.order_id?[row.order_id]:[]))].map(id=>({kind:'order' as const,id}));
 const access=await readJourneySelectionAccess(db,actor,scopes);
 const active=(role:string)=>actor.actorRoles.includes(role)&&access.liveRoles.has(role);
 const inspector=isRootActor(actor)||active('quality_control'),owner=isRootActor(actor)||active('owner_group');
 if(filter.forTodos&&!inspector)return [];
 if(!owner&&!inspector)return digitalForbidden();
 const mayInitiate=owner||inspector&&(actor.authorizationCapabilities??[actor.authorizationCapability]).includes('rework:initiate');
 const authorized=candidates.filter(row=>!row.order_id||access.resources.get(businessScopeKey({kind:'order',id:row.order_id}))?.technical);
 const excluded=new Set((await readNativeReceiptExceptions(db,{batchIds:[...new Set(authorized.map(row=>row.receiving_batch_id))]})).map(row=>row.receiptId));
 const selected=authorized.filter(row=>!excluded.has(row.receipt_id));
 if(!selected.length)return [];
 const identity=await hasReceiptBinding(db)?'rework_receipt_identity(w)':'NULL::uuid';
 // The list, inbox and commands share the same native quantities. Neither a
 // registration event nor a timing plan is a prerequisite for inspection.
 const states=(await db.query<State>(`WITH candidates AS (
    SELECT DISTINCT * FROM unnest($1::uuid[],$2::uuid[]) AS scope(order_id,receipt_id)
   ), latest AS (
    SELECT DISTINCT ON (e.payload->>'receiptId') e.payload,e.event_id
    FROM digital_production_task_events e JOIN candidates scope ON e.payload->>'receiptId'=scope.receipt_id::text
      AND (e.resource_kind='order' AND e.resource_id=scope.order_id
       OR scope.order_id IS NULL AND e.resource_id IS NULL AND e.resource_kind IS NULL)
    WHERE e.event_kind='garment_receipt_qc'
    ORDER BY e.payload->>'receiptId',e.recorded_at DESC,e.event_id DESC
   ), registration AS (
    SELECT DISTINCT ON (scope.receipt_id) scope.receipt_id,e.event_id,e.recorded_at,s.snapshot_id,s.rule_version,s.parameters_json
    FROM candidates scope JOIN digital_production_task_events e ON e.resource_kind='order' AND e.resource_id=scope.order_id
      AND e.event_kind='garment_receipt_registered' AND e.payload->>'receiptId'=scope.receipt_id::text
    LEFT JOIN digital_sla_order_snapshots s ON s.snapshot_id::text=e.payload->>'snapshotId' AND s.production_order_id=scope.order_id
    ORDER BY scope.receipt_id,e.recorded_at,e.event_id
   )
   SELECT scope.order_id,r.receipt_id,r.received_at,${backfillDateSql('r','op')} AS received_date,
     snapshot.event_id AS todo_id,
     coalesce(snapshot.recorded_at,op.created_at) AS created_at,snapshot.snapshot_id,snapshot.rule_version,snapshot.parameters_json,
     quantity.value AS quantity,quantity.version AS quantity_version,q.event_id,
     coalesce(q.payload->>'quantityVersion'=quantity.version AND q.payload->'quantity'=to_jsonb(quantity.value),false) AS inspected,
     q.payload->>'result' AS result,q.payload->'qualifiedQuantity' AS qualified_quantity,
     work.rework_order_id AS work_id,work.status AS work_status,work.rework_kind AS work_kind,
     work.rework_no AS work_no,work.created_by AS creator,work.bound
   FROM candidates scope JOIN receiving_receipts r USING(receipt_id)
   JOIN operation_events op ON op.event_id=r.operation_event_id
   LEFT JOIN registration snapshot USING(receipt_id)
   LEFT JOIN latest q ON q.payload->>'receiptId'=r.receipt_id::text
   LEFT JOIN LATERAL (SELECT actual_quantity FROM receiving_receipt_corrections
     WHERE receipt_id=r.receipt_id ORDER BY created_at DESC,correction_id DESC LIMIT 1) c ON true
   CROSS JOIN LATERAL (SELECT coalesce(c.actual_quantity,r.actual_quantity)::bigint AS value,
     ${receiptQuantityVersionSql('r')} AS version) quantity
   LEFT JOIN LATERAL (
     SELECT w.rework_order_id,w.status,w.rework_kind,w.rework_no,w.created_by,${identity} AS bound
     FROM rework_orders w WHERE w.source_receiving_batch_id=r.receiving_batch_id
       AND w.status NOT IN ('cancelled','deleted') AND (${identity} IS NULL OR ${identity}=r.receipt_id)
     ORDER BY (${identity} IS NOT NULL) DESC,w.created_at DESC,w.rework_order_id DESC LIMIT 1
   ) work ON true
   WHERE ($3::uuid IS NULL OR snapshot.event_id=$3)`,
 [selected.map(row=>row.order_id),selected.map(row=>row.receipt_id),filter.todoId??null])).rows;
 const applications=await slaApplicationsByOrder(db,[...new Set(states.flatMap(row=>row.snapshot_id&&row.order_id?[row.order_id]:[]))]);
 const byId=new Map(selected.map(row=>[row.receipt_id,row]));
 return states.map(state=>{
  const row=byId.get(state.receipt_id)!;
  const quantity=Number(state.quantity),receivedAt=state.received_date?null:state.received_at.toISOString();
  const timing=garmentInspectionTiming(row.receipt_id,receivedAt,state.snapshot_id?{...state,snapshot_id:state.snapshot_id}:undefined,
   row.order_id?applications.get(row.order_id)??[]:[]);
  const qualifiedQuantity=state.inspected?state.qualified_quantity:null;
  const result=!state.inspected?null:state.result??(qualifiedQuantity===quantity?'qualified':'unqualified');
  const eligible=!row.closed&&quantity>0;
  const work:FinishingReceipt['work']=state.work_id?{
   stage:receiptWorkStage(state.work_kind,state.work_status),orderId:state.work_id,number:state.work_no,kind:state.work_kind,
   canResume:mayInitiate&&state.work_status==='draft'&&state.creator===actor.actorId&&state.work_kind==='qc_rework',
   wholeBatch:!state.bound,
  }:null;
  return {receiptId:row.receipt_id,batchId:row.receiving_batch_id,orderId:row.order_id,lineId:row.line_id,
   styleNo:row.style_no,designStyleNo:row.design_style_no??row.style_no,customerCode:row.customer_code,
   poNumber:row.po_number,color:row.color,factoryName:row.supplier_name,factoryId:row.supplier_id,
   merchandiserName:row.merchandiser_name,merchandiserId:row.merchandiser_id,receiptNumber:Number(row.position),
   receivedAt,receivedDate:state.received_date,precision:state.received_date?'date' as const:'instant' as const,
   quantity,quantityVersion:state.quantity_version,qualifiedQuantity,result,inspected:state.inspected,eventId:state.event_id,
   eligible,canRecord:eligible&&inspector&&(!state.inspected||!!state.result&&(!work||work.kind==='inhouse_finishing'||work.stage==='done')),
   canInitiate:eligible&&mayInitiate&&!work,work,
   dueAt:timing.deadline,warningAt:timing.warningAt,todoId:state.todo_id,createdAt:state.created_at.toISOString()};
 });
}

// Call only after authorizing the specific receipt(s). A report or an
// unrelated attachment on the same order is never a style photograph.
export async function garmentStyleImages(db:DB,receiptIds:readonly string[]):Promise<Map<string,string>>{
 if(!receiptIds.length)return new Map();
 const images=await db.query<{receipt_id:string;attachment_id:string}>(`
   SELECT r.receipt_id,image.attachment_id
   FROM receiving_receipts r JOIN receiving_batches b USING(receiving_batch_id)
   LEFT JOIN digital_production_child_links l ON l.module='receiving' AND l.child_id=r.receipt_id
   LEFT JOIN digital_production_orders o ON o.production_order_id=l.production_order_id
   LEFT JOIN digital_instruction_documents head ON head.production_order_id=o.production_order_id
   LEFT JOIN digital_instruction_versions v ON v.production_order_id=head.production_order_id AND v.version=head.published_version
   LEFT JOIN digital_development_amended_current_documents d ON d.source_id=o.source_id AND d.status='published'
   LEFT JOIN cutting_orders cut ON cut.cutting_order_id=r.cutting_order_id
   LEFT JOIN current_sourcing_case_lines line ON line.sourcing_case_id=cut.sourcing_case_id AND line.position=cut.sourcing_line_position
   CROSS JOIN LATERAL (
     SELECT a.attachment_id FROM (
       SELECT 1 AS priority,n,file->>'attachmentId' AS id FROM jsonb_array_elements(
         CASE WHEN jsonb_typeof(v.document->'images')='array' THEN v.document->'images' ELSE '[]'::jsonb END
       ) WITH ORDINALITY f(file,n) WHERE file->>'kind'='款图'
       UNION ALL SELECT 2,1,line.image_attachment_id::text
       UNION ALL SELECT 3,n,file->>'attachmentId' FROM jsonb_array_elements(
         CASE WHEN jsonb_typeof(d.document->'files')='array' THEN d.document->'files' ELSE '[]'::jsonb END
       ) WITH ORDINALITY f(file,n) WHERE file->>'kind'='款图'
     ) candidate JOIN attachments a ON a.attachment_id::text=candidate.id AND a.status='ready'
       AND a.mime_type IN ('image/jpeg','image/png','image/webp')
     WHERE candidate.priority<>2 OR (a.entity_type='sourcing_case' AND a.entity_id=cut.sourcing_case_id::text)
     ORDER BY candidate.priority,candidate.n LIMIT 1
   ) image
   WHERE r.receipt_id=ANY($1::uuid[]) AND b.deleted_at IS NULL`,[receiptIds]);
 return new Map(images.rows.map(row=>[row.receipt_id,row.attachment_id]));
}
export function garmentStyleUrl(receiptId:string,images:ReadonlyMap<string,string>){
 const id=images.get(receiptId);
 return id?`/api/digital-production/quality/garment/receipts/${receiptId}/style/${id}`:null;
}
