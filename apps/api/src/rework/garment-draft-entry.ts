import type {AssembledQuotation} from '../production-platform/quotation-assembly.js';
import {approvedSecondaryCraftRows,secondaryCraftReady} from '../production-platform/secondary-craft-quotation.js';
import {backfillDateSql} from '../receiving/receiving-date.js';
import type {PoolClient} from 'pg';
import type {ReworkOrderResponse} from '@dx-rework/contracts';
import {receiptTime} from '../production-platform/receiving-summary.js';
import {garmentStyleImages} from '../production-platform/garment-receipt-source.js';
import {ApplicationError} from '../platform/errors.js';

type DB=Pick<PoolClient,'query'>;

// Resolve the immutable inspection reference, never a style lookup or the
// latest photo of the order. The caller has already checked draft ownership.
export async function garmentDraftEntry(db:DB,workId:string):Promise<NonNullable<ReworkOrderResponse['garmentEntry']>>{
 const {rows}=await db.query(`SELECT r.receipt_id,r.receiving_batch_id,r.received_at,${backfillDateSql('r','creation')} received_date,creation.after_state,b.style_no,
     q.event_id,q.resource_id,q.payload->>'quantityVersion' version,(q.payload->>'quantity')::int quantity,
     ARRAY(SELECT img.attachment_id FROM attachments img
       WHERE img.entity_type='digital_garment_receipt_qc' AND img.entity_id=q.event_id::text
         AND img.status='ready' AND q.payload->'attachmentIds' ? img.attachment_id::text ORDER BY img.created_at,img.attachment_id) images,
     p.po_number,p.color,p.line_id,f.supplier_name_snapshot factory_name,u.display_name,
     o.source_id,washing.document#>>'{staff,logisticsId}' washing_staff
   FROM rework_orders w
   JOIN digital_production_task_events q ON q.event_id=w.source_garment_qc_event_id AND q.event_kind='garment_receipt_qc'
   JOIN receiving_receipts r ON r.receipt_id::text=q.payload->>'receiptId' AND r.receiving_batch_id=w.source_receiving_batch_id
   JOIN receiving_batches b USING(receiving_batch_id)
   JOIN operation_events creation ON creation.event_id=r.operation_event_id
   LEFT JOIN digital_production_child_lines l ON l.module='receiving' AND l.child_id=r.receipt_id
    AND l.production_order_id=q.resource_id AND l.child_line_key='record'
   LEFT JOIN digital_production_orders o ON o.production_order_id=l.production_order_id
   LEFT JOIN digital_production_po_lines p ON p.production_order_id=o.production_order_id AND p.line_id=l.line_id
   LEFT JOIN sourcing_effective_receipt_links link ON link.receipt_id=r.receipt_id
   LEFT JOIN sourcing_production_factory_orders f ON f.production_order_id=link.production_order_id
    AND f.factory_decision_id IS NOT DISTINCT FROM link.factory_decision_id
   LEFT JOIN digital_bulk_washing_plans washing ON washing.plan_id=p.bulk_washing_plan_id AND washing.line_id=p.line_id
   LEFT JOIN app_users u ON u.id=w.merchandiser_user_id
   WHERE w.rework_order_id=$1`,[workId]);
 const r=rows[0];
 if(rows.length!==1||!r)throw new ApplicationError('CONFLICT','无法核对这张返工单的原收货记录',409);
 const {receivedDate,receivedAt}=receiptTime(r.received_at,r.received_date?{backfilled:true,receivedDate:r.received_date}:r.after_state);
 const image=(await garmentStyleImages(db,[r.receipt_id])).get(r.receipt_id);
 return {receiptId:r.receipt_id,batchId:r.receiving_batch_id,orderId:r.resource_id,eventId:r.event_id,quantityVersion:r.version,
  styleNo:r.style_no,poNumber:r.po_number,color:r.color,factoryName:r.factory_name,merchandiserName:r.display_name,
  quantity:r.quantity,receivedDate,receivedAt,sourceImageAttachmentId:image??null,originalReportIds:r.images,
  ...r.line_id?await supplyDefaults(db,r.resource_id,r.source_id,r.line_id,r.washing_staff):{}};
}

async function supplyDefaults(db:DB,order:string,source:string|null,line:string,staff:string|null){
 // Do not deduce a supplier from a free-form name. Count all distinct
 // references before testing the current catalog, not only active ones.
 const washing=source?await approvedWashingSupplier(db,order,source,line):null;
 const {rows}=await db.query<{kind:'fabricSupplierId'|'embroiderySupplierId'|'washingSupplierId';id:string}>(`
  WITH handover AS (
   SELECT body FROM digital_preparation_material_versions WHERE kind='design_handover' AND scope_ref='whole'
   AND ((resource_kind='order' AND resource_id=$1) OR (resource_kind='source' AND resource_id=$2))
   ORDER BY recorded_at DESC,version DESC,record_id LIMIT 1
  ), refs AS (
   SELECT 'washingSupplierId' kind,$4::text id
   UNION ALL
   SELECT 'fabricSupplierId' kind, m->>'supplierId' id FROM handover
    CROSS JOIN LATERAL jsonb_array_elements(body->'handoverMaterials') m
    WHERE (NOT(m ? 'productionLineIds') OR m->'productionLineIds' ? $3::text)
   UNION ALL
   SELECT 'embroiderySupplierId',x.payload#>>'{warehouseMotion,factoryId}'
   FROM digital_factory_routes route JOIN digital_factory_facts x USING(preparation_id)
   WHERE route.production_order_id=$1 AND x.kind='工艺回仓'
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(x.payload->'lines') row WHERE row->>'lineId'=$3::text)
  ), unique_refs AS (
   SELECT kind,min(id) id FROM refs WHERE id IS NOT NULL GROUP BY kind HAVING count(DISTINCT id)=1
  )
  SELECT refs.kind,s.supplier_id id FROM unique_refs refs JOIN current_supplier_catalog s ON s.supplier_id::text=refs.id
    AND s.active AND s.supplier_type=CASE WHEN refs.kind='fabricSupplierId' THEN 'fabric' ELSE 'embroidery_washing' END`,[order,source,line,washing]);
 return {...Object.fromEntries(rows.map(r=>[r.kind,r.id])),...staff?{embroideryMerchandiserUserId:staff}:{}};
}

// Washing is quoted for the development source. Accept only this order's
// adopted approval and, for a split price, the exact PO on that approval.
async function approvedWashingSupplier(db:DB,order:string,source:string,line:string){
 const {rows}=await db.query<AssembledQuotation>(`SELECT * FROM digital_quotation_documents
  WHERE production_order_id=$1 AND source_id=$2 AND assembly IS NOT NULL`,[order,source]);
 const quote=rows[0];
 if(rows.length!==1||!quote?.assembly)return null;
 const matches=Object.entries(quote.assembly.rows).filter(([,ref])=>ref.kind==='craft'&&ref.stage==='development'
  &&['craft:外洗','craft:内洗'].includes(ref.sourceRef));
 if(matches.length!==1||!await secondaryCraftReady(db))return null;
 const rowId=matches[0]![0],approved=(await approvedSecondaryCraftRows(db,quote,false)).confirmed.get(rowId);
 if(!approved)return null;
 const found=await db.query<{supplier_id:string}>(`SELECT r.supplier_id FROM digital_secondary_craft_quote_revisions r
  JOIN digital_secondary_craft_quote_decisions d USING(quote_id,row_id,revision)
  WHERE r.quote_id=$1 AND r.row_id=$2 AND r.revision=$3 AND d.decision_id=$4 AND d.decision='approved'
   AND r.stage='development' AND r.scope_id=$5 AND r.supplier_id IS NOT NULL
   AND (r.payload->'poPrices' IS NULL OR EXISTS(SELECT 1 FROM jsonb_array_elements(r.payload->'poPrices') po
    WHERE po->>'lineId'=$6))`,[quote.quote_id,rowId,approved.revision,approved.decisionId,source,line]);
 return found.rows.length===1?found.rows[0]!.supplier_id:null;
}
