import {receiptQuantityVersionSql} from '../receiving/receiving-delivery-note.js';
import {PackingAllocationsSchema} from '@dx-rework/contracts';
import type {Pool,PoolClient} from 'pg';
import {bulkWashingInstalled,washingCoverageValidSql,washingRequiredSql} from './bulk-washing-coverage.js';
import type {ClosureLine,ReceiptQualityFact} from '@dx-rework/contracts/order-closure';
import {readNativeReceiptExceptions} from '../receiving/native-receipt-qualification.js';

export type PackingQualityCoverage={received:number;inspected:number;qualified:number};
type PackingLine=Pick<ClosureLine,'lineId'|'actualQuantity'|'packingQuantity'|'cutScope'|'packingAllocations'>;
type ReceiptLimits=Record<string,{version:string;qualified:number|null}>;

// A named receipt must stand on its own. Never borrow spare QC coverage from
// another receipt or silently switch to a corrected receipt version.
function allocationGap(packed:number|null,allocations:PackingLine['packingAllocations'],limits:ReceiptLimits){
 if(!allocations)return null;
 if(new Set(allocations.map(a=>a.receiptId)).size!==allocations.length||allocations.reduce((n,a)=>n+a.quantity,0)!==packed)
  return {kind:'stale'} as const;
 for(const a of allocations){
  const limit=limits[a.receiptId];
  if(!limit||limit.version!==a.quantityVersion||limit.qualified===null)return {kind:'stale'} as const;
  if(a.quantity>limit.qualified)return {kind:'short',receiptId:a.receiptId,packed:a.quantity,qualified:limit.qualified} as const;
 }
 return null;
}

/** A cumulative packing count is not a new quality result or an allocation of
 * individual garments. Keep the recorded count and expose unknown delivery
 * when the effective receipt/QC scope cannot cover it; never cap it to QC. */
export function effectivePackingQuantity(packed:number|null,received:number,quality:PackingQualityCoverage|null):number|null{
 if(packed===null)return null;
 if(packed===0)return 0;
 if(!quality||quality.received!==received||quality.inspected>received||quality.qualified>quality.inspected
  ||packed>received||packed>quality.qualified)return null;
 return packed;
}
// An inspection opinion is not a quantity. Only legacy numeric checks constrain
// a receipt further than its own physical quantity (and any washing coverage).
export function usesReceiptForPacking(check:ReceiptQualityFact){
 return (!check.inspected&&check.eventId===null&&!check.priorInspection)
  ||(check.inspected&&check.qualifiedQuantity===null&&!!check.result);
}
export function receiptPackingLimit(check:ReceiptQualityFact){
 return usesReceiptForPacking(check)?check.quantity:check.inspected?check.qualifiedQuantity??0:0;
}
export function packingQualityCoverage(line:PackingLine,quality:readonly ReceiptQualityFact[]|undefined,washing?:ReadonlyMap<string,number|null>){
 const checks=[...new Map((quality??[]).filter(check=>check.lineId===line.lineId).map(check=>[check.receiptId,check])).values()];
 // Zero is an effective native correction, not missing positive quality. Keep
 // its original row visible, but it has no current pieces requiring washing.
 const effective=checks.filter(check=>check.quantity>0);
 const qualified=(check:ReceiptQualityFact)=>Math.min(receiptPackingLimit(check),washing?.get(check.receiptId)??check.quantity);
 const eligible=(check:ReceiptQualityFact)=>check.inspected||usesReceiptForPacking(check);
 const totals=quality===undefined||effective.some(check=>washing?.has(check.receiptId)&&washing.get(check.receiptId)===null)?null:{received:effective.reduce((sum,check)=>sum+check.quantity,0),
  inspected:effective.filter(eligible).reduce((sum,check)=>sum+check.quantity,0),
  qualified:effective.filter(eligible).reduce((sum,check)=>sum+qualified(check),0)};
 const gap=line.packingAllocations?allocationGap(line.packingQuantity,line.packingAllocations,
  Object.fromEntries(effective.map(check=>[check.receiptId,{version:check.quantityVersion,
   qualified:eligible(check)&&washing?.get(check.receiptId)!==null?qualified(check):null}]))):null;
 return {checks,totals,gap,effectiveQuantity:line.cutScope==='unresolved'||gap?null:effectivePackingQuantity(line.packingQuantity,line.actualQuantity,totals)};
}

/** Same native receipt, latest quantity correction and latest receipt-QC event
 * as garmentQuality(). Only quantity facts leave this query, after callers
 * have authorized the complete order set. No Journey or SLA per-order load. */
export const packingQualityCoverageSql=(ordersParameter:'$1'|'$5',washing=false,except?:'$2'|'$13')=>`WITH current_receipt_quality AS (
 SELECT DISTINCT l.production_order_id,l.line_id,r.receipt_id,
  coalesce(c.actual_quantity,r.actual_quantity)::bigint AS quantity,
  ${receiptQuantityVersionSql('r')} AS quantity_version,q.payload${washing?`,${washingRequiredSql('po')} AS washing_required,
 CASE WHEN w.plan_id=po.bulk_washing_plan_id AND ${washingCoverageValidSql('w',receiptQuantityVersionSql('r'))} THEN w.qualified ELSE NULL END AS washing_qualified`:''}
 FROM digital_production_child_lines l JOIN receiving_receipts r ON r.receipt_id=l.child_id
 JOIN receiving_batches b USING(receiving_batch_id)
 ${washing?'JOIN digital_production_po_lines po ON po.line_id=l.line_id LEFT JOIN digital_bulk_washing_receipt_coverage w ON w.receipt_id=r.receipt_id':''}
 LEFT JOIN LATERAL(SELECT correction_id,actual_quantity FROM receiving_receipt_corrections
  WHERE receipt_id=r.receipt_id ORDER BY created_at DESC,correction_id DESC LIMIT 1)c ON true
 LEFT JOIN LATERAL(SELECT payload FROM digital_production_task_events
  WHERE resource_kind='order' AND resource_id=l.production_order_id AND event_kind='garment_receipt_qc'
   AND payload->>'receiptId'=r.receipt_id::text ORDER BY recorded_at DESC,event_id DESC LIMIT 1)q ON true
 WHERE l.module='receiving' AND l.production_order_id=ANY(${ordersParameter}::uuid[]) AND b.deleted_at IS NULL
 ${except?`AND r.receipt_id<>ALL(${except}::uuid[])`:''}
), checked_receipt_quality AS (
 SELECT *,payload IS NULL OR coalesce(payload->>'quantityVersion'=quantity_version AND payload->'quantity'=to_jsonb(quantity)
  AND CASE WHEN jsonb_typeof(payload->'qualifiedQuantity')='number'
   THEN (payload->>'qualifiedQuantity')::numeric BETWEEN 0 AND quantity
    AND trunc((payload->>'qualifiedQuantity')::numeric)=(payload->>'qualifiedQuantity')::numeric
   ELSE payload->>'result' IN ('qualified','unqualified') AND NOT (payload ? 'qualifiedQuantity') END,false) AS inspected FROM current_receipt_quality
), receipt_limits AS (
 SELECT *,CASE WHEN inspected AND quantity>0 THEN ${washing?"least(coalesce((payload->>'qualifiedQuantity')::numeric,quantity),CASE WHEN washing_required THEN washing_qualified ELSE quantity END)":"coalesce((payload->>'qualifiedQuantity')::numeric,quantity)"} END AS allowed
 FROM checked_receipt_quality
)
SELECT production_order_id,line_id,sum(quantity)::text AS received,
 sum(CASE WHEN inspected THEN quantity ELSE 0 END)::text AS inspected,
 ${washing?'CASE WHEN bool_or(quantity>0 AND washing_required AND washing_qualified IS NULL) THEN NULL ELSE coalesce(sum(allowed),0)::text END':'coalesce(sum(allowed),0)::text'} AS qualified,
 jsonb_object_agg(receipt_id::text,jsonb_build_object('version',quantity_version,'qualified',allowed)) AS limits
FROM receipt_limits GROUP BY production_order_id,line_id`;

/** The debt query stays set-based, matching allocationGap for the same native packing head. */
export const allocationCoveredSql=`CASE WHEN packed.packing_allocations IS NULL THEN true
 WHEN jsonb_typeof(packed.packing_allocations)='array' THEN (
  SELECT count(*)=count(DISTINCT part->>'receiptId') AND sum((part->>'quantity')::numeric)=packed.packing_quantity
   AND bool_and(coalesce(quality.limits->(part->>'receiptId')->>'version'=part->>'quantityVersion'
    AND (part->>'quantity')::numeric<=(quality.limits->(part->>'receiptId')->>'qualified')::numeric,false))
  FROM jsonb_array_elements(packed.packing_allocations) part
 ) ELSE false END`;

export async function readPackingQualityCoverage(db:Pick<Pool|PoolClient,'query'>,orderIds:readonly string[],except?:readonly string[],
 heads?:ReadonlyMap<string,{packing_quantity:string|null;packing_allocations:unknown}>){
 const result=new Map<string,PackingQualityCoverage>();if(!orderIds.length)return result;
 const excluded=[...new Set(except??(await readNativeReceiptExceptions(db,{orderIds})).map(row=>row.receiptId))];
 const rows=(await db.query(packingQualityCoverageSql('$1',await bulkWashingInstalled(db),'$2'),[orderIds,excluded])).rows;
 for(const row of rows){
  if(row.qualified===null)continue;
  const head=heads?.get(row.line_id);
  if(head?.packing_allocations!=null){
   const parsed=PackingAllocationsSchema.safeParse(head.packing_allocations);
   if(!parsed.success||allocationGap(Number(head.packing_quantity),parsed.data,row.limits))continue;
  }
  result.set(row.line_id,{received:Number(row.received),inspected:Number(row.inspected),qualified:Number(row.qualified)});
 }
 return result;
}
/** The debt counters stay scalar SQL, using the same effective QC totals and
 * the same conditions as effectivePackingQuantity (covered by PG cases). */
export const effectivePackingQuantitySql=(packed:string,received:string,inspected:string,qualified:string,coverageReceived=received)=>
 `CASE WHEN ${packed}=0 THEN 0 WHEN ${packed} IS NULL OR ${received} IS NULL
  OR ${coverageReceived} IS NULL OR ${coverageReceived}<>${received}
  OR ${qualified} IS NULL OR ${inspected}>${received} OR ${qualified}>${inspected}
  OR ${packed}>${received} OR ${packed}>${qualified} THEN NULL ELSE ${packed} END`;
