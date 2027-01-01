import {backfillDateSql} from './receiving-date.js';
import {deliveryNoteBasisSql} from './receiving-delivery-note.js';
import type {PoolClient} from 'pg';
export type RepeatedReceivingSource = "jiashun" | "other_factory";
export type ReceiptSource = "legacy" | "initial" | "backfill" | RepeatedReceivingSource;
export type ReceivingDifferenceType = "receiving" | "packing";
// Older resolutions predate comparison snapshots and used physical receipts.
export const RECEIVING_COMPARISON_MATCH_SQL = `
 COALESCE((to_jsonb(resolution)->>'comparison_quantity_snapshot')::bigint,resolution.actual_quantity_snapshot)=totals.comparison_quantity
 AND resolution.difference_quantity_snapshot=totals.comparison_quantity-totals.document_quantity`;
export const RECEIVING_GROUP_RESOLUTION_SCOPE_SQL = `EXISTS(
 SELECT 1 FROM scoped_batches resolution_batch
 WHERE resolution_batch.receiving_batch_id=resolution.receiving_batch_id
 AND resolution_batch.group_key=totals.group_key
)`;

/** Packing is one cumulative head per native cut/legacy-style group. The
 * operation batch is only the write source, not the cumulative scope. Native
 * writes hold the group lock and use clock_timestamp after taking that lock;
 * latest revision therefore retains Root decreases instead of MAX(quantity).
 * All consumers use the same active scoped_batches from the original query.
 */
export const RECEIVING_PACKING_SCOPE_UNRESOLVED_SQL="coalesce(packing.scope_unresolved,cardinality(packing_scope.merge_event_ids)>0)";
export const RECEIVING_GROUP_PACKING_JOIN_SQL = `LEFT JOIN LATERAL (
 SELECT coalesce(array_agg(merge_event.event_id::text ORDER BY merge_event.event_id::text),ARRAY[]::text[]) AS merge_event_ids
 FROM operation_events merge_event JOIN receiving_batches target ON merge_event.entity_id=target.receiving_batch_id::text
 WHERE totals.group_key LIKE 'style:%' AND merge_event.action='receiving.batch.merge' AND merge_event.entity_type='receiving_batch'
 AND coalesce('cut:'||target.cutting_order_id::text,'style:'||upper(btrim(target.style_no)))=totals.group_key
 AND EXISTS(SELECT 1 FROM receiving_batches source JOIN receiving_packing_revisions original USING(receiving_batch_id)
  WHERE source.receiving_batch_id::text=merge_event.after_state->>'sourceReceivingBatchId'
  AND (source.cutting_order_id IS NOT NULL OR 'style:'||upper(btrim(merge_event.after_state->'source'->>'styleNo'))<>totals.group_key))
) packing_scope ON true
LEFT JOIN LATERAL (
 SELECT head.packing_revision_id,head.receiving_batch_id,head.recorded_by,head.created_at,head.operation_event_id,head.packing_quantity AS source_quantity,
  CASE WHEN quality.complete THEN head.packing_quantity ELSE NULL END AS packing_quantity,
  CASE WHEN quality.complete THEN head.after_state->'packingActualTime' ELSE NULL END AS packing_actual_time,
  CASE WHEN quality.complete THEN head.after_state->'packingAllocations' ELSE NULL END AS packing_allocations,
  NOT quality.complete AS scope_unresolved
 FROM (
  SELECT revision.*,batch.deleted_at,batch.cutting_order_id,event.after_state,
   EXISTS(SELECT 1 FROM receiving_packing_revisions next JOIN receiving_batches next_batch USING(receiving_batch_id)
    JOIN operation_events next_event ON next_event.event_id=next.operation_event_id
    WHERE next_event.before_state->>'packingRevisionId'=revision.packing_revision_id::text
    AND coalesce('cut:'||next_batch.cutting_order_id::text,'style:'||upper(btrim(next_batch.style_no)))=totals.group_key) AS superseded
  FROM receiving_packing_revisions revision JOIN receiving_batches batch USING(receiving_batch_id)
  LEFT JOIN operation_events event ON event.event_id=revision.operation_event_id
  WHERE coalesce('cut:'||batch.cutting_order_id::text,'style:'||upper(btrim(batch.style_no)))=totals.group_key
  ORDER BY superseded ASC,revision.created_at DESC,revision.packing_revision_id DESC LIMIT 1
 ) head
 CROSS JOIN LATERAL(SELECT NOT head.superseded
  AND (head.deleted_at IS NULL OR EXISTS(
   SELECT 1 FROM operation_events merge_event JOIN receiving_batches target ON target.receiving_batch_id::text=merge_event.after_state->>'targetReceivingBatchId'
   WHERE merge_event.action='receiving.batch.merge' AND merge_event.after_state->>'sourceReceivingBatchId'=head.receiving_batch_id::text
   AND coalesce('cut:'||target.cutting_order_id::text,'style:'||upper(btrim(target.style_no)))=totals.group_key
   AND (head.cutting_order_id IS NOT NULL AND target.cutting_order_id=head.cutting_order_id OR head.cutting_order_id IS NULL AND target.cutting_order_id IS NULL AND 'style:'||upper(btrim(merge_event.after_state->'source'->>'styleNo'))=totals.group_key)
   AND EXISTS(SELECT 1 FROM receiving_batches active WHERE coalesce('cut:'||active.cutting_order_id::text,'style:'||upper(btrim(active.style_no)))=totals.group_key AND active.deleted_at IS NULL)))
  AND coalesce(head.after_state->'packingScopeMergeEventIds','[]'::jsonb)?&packing_scope.merge_event_ids AS complete) quality
) packing ON true`;

/** Authorized native cut groups, including an uncertain deleted source. No
 * receipt is invented just to make a group exist. */
export async function readNativePackingHeads(db:Pick<PoolClient,'query'>,cutIds:readonly string[]){
 if(!cutIds.length)return [];
 return (await db.query<{group_key:string;packing_revision_id:string|null;packing_quantity:string|null;packing_actual_time:unknown;packing_allocations:unknown;packing_recorded_at:Date|null;packing_scope_unresolved:boolean}>(`
  SELECT totals.group_key,packing.packing_revision_id,packing.packing_quantity,packing.packing_actual_time,packing.packing_allocations,
   coalesce((event.after_state->'acceptanceClock'->>'now')::timestamptz,packing.created_at) AS packing_recorded_at,
   ${RECEIVING_PACKING_SCOPE_UNRESOLVED_SQL} AS packing_scope_unresolved
  FROM unnest($1::uuid[]) requested(cutting_id) CROSS JOIN LATERAL(SELECT 'cut:'||requested.cutting_id::text AS group_key) totals
  ${RECEIVING_GROUP_PACKING_JOIN_SQL}
  LEFT JOIN operation_events event ON event.event_id=packing.operation_event_id`,[cutIds])).rows;
}

export type StyleOperationSnapshot = Readonly<{
  receivingBatchId: string;
  styleNo: string;
  version: number;
  documentQuantity: number;
  actualQuantity: number;
  comparisonQuantity: number;
  comparisonProven: boolean;
  packingRevisionId: string | null;
  packingQuantity: number | null;
  packingScopeMergeEventIds?:readonly string[];
  packingScopeUnresolved?:boolean;
  packingSourceQuantity?:number|null;
  receivingQuantityChangedAt: string | null;
  receivingQuantityRevision: string;
  actualQuantityChangedAt: string | null;
  actualQuantityRevision: string;
}>;

export const receiptRevisionCutoff = "$3::text<>'' OR revision.created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')";
// Reuse the declaring receipt's choice even after a correction. Unknown historical
// notes keep the original actual-based difference without inferring a choice.
// Shared native aggregation; the digital adapter changes only the exact-ID scope.
const receivingBoardBaseSql = (scope: string, except?:'$5'|'$13') => {
 // A mixed batch's old aggregate adjustment includes excluded receipts and
 // cannot prove an effective physical quantity. Use only retained corrections.
 // Keep comments outside the statement so Journey can recognize the read-only CTE.
 // Before 0138 corrections were batch-only. Remove already revised deltas as
 // of the selected day, without assigning a residual across multiple old notes.
 // Legacy split deliveries share a base. Explicit notes have separate bases.
 // Root merges retain the surviving batch amount once.
 const actualAdjustment=except?`CASE WHEN mixed.receiving_batch_id IS NOT NULL THEN COALESCE(adjustments.all_actual_adjustment,0)
  ELSE batch.actual_quantity_adjustment END`:'batch.actual_quantity_adjustment';
 const defectiveAdjustment=except?`CASE WHEN mixed.receiving_batch_id IS NOT NULL THEN COALESCE(adjustments.all_defective_adjustment,0)
  ELSE batch.defective_quantity_adjustment END`:'batch.defective_quantity_adjustment';
 return `WITH scoped_groups AS (${scope}), scoped_batches AS (
         SELECT batch.receiving_batch_id,
                scope.group_key,
                scope.style_key,
                batch.cutting_order_id
         FROM receiving_batches batch
         JOIN scoped_groups scope
           ON scope.group_key=COALESCE('cut:'||batch.cutting_order_id::text,
             'style:'||upper(btrim(batch.style_no)))
         WHERE batch.deleted_at IS NULL
       )${except?`, mixed_batches AS (
         SELECT DISTINCT receipt.receiving_batch_id FROM receiving_receipts receipt JOIN scoped_batches scope USING(receiving_batch_id)
         WHERE receipt.receipt_id=ANY(${except}::uuid[])
       ), retained_corrections AS (
         SELECT receipt.receiving_batch_id,event.event_id,event.created_at,
                correction.actual_quantity-lag(correction.actual_quantity,1,receipt.actual_quantity::bigint) OVER history AS actual_delta,
                correction.defective_quantity-lag(correction.defective_quantity,1,receipt.defective_quantity::bigint) OVER history AS defective_delta,
                correction.document_quantity-lag(correction.document_quantity,1,receipt.document_quantity::bigint) OVER history AS document_delta
         FROM mixed_batches JOIN receiving_receipts receipt USING(receiving_batch_id)
         JOIN receiving_receipt_corrections correction USING(receipt_id)
         JOIN operation_events event ON event.event_id=correction.operation_event_id
         WHERE receipt.receipt_id<>ALL(${except}::uuid[])
         WINDOW history AS (PARTITION BY receipt.receipt_id ORDER BY correction.created_at,correction.correction_id)
       )`:''}, adjustment_events AS (
         SELECT scope.receiving_batch_id,event.created_at,
           CASE WHEN event.action='receiving.batch.merge' THEN (event.after_state->>'actualQuantityAdjustment')::bigint
            ELSE (event.after_state->>'actualQuantity')::bigint-(event.before_state->>'actualQuantity')::bigint END AS actual_delta,
           CASE WHEN event.action='receiving.batch.merge' THEN (event.after_state->>'defectiveQuantityAdjustment')::bigint
            ELSE (event.after_state->>'defectiveQuantity')::bigint-(event.before_state->>'defectiveQuantity')::bigint END AS defective_delta,
           (event.after_state->>'documentQuantity')::bigint-(event.before_state->>'documentQuantity')::bigint AS document_delta
         FROM operation_events event JOIN scoped_batches scope ON scope.receiving_batch_id=event.entity_id::uuid
         WHERE event.action IN ('receiving.batch.correct','receiving.batch.merge') AND event.entity_type='receiving_batch'
           ${except?'AND NOT EXISTS(SELECT 1 FROM mixed_batches mixed WHERE mixed.receiving_batch_id=scope.receiving_batch_id)':''}
         ${except?`UNION ALL SELECT receiving_batch_id,created_at,actual_delta,defective_delta,0::bigint FROM retained_corrections`:''}
       ), correction_adjustments AS (
         SELECT event.receiving_batch_id,
                COALESCE(sum(event.actual_delta) FILTER (
                  WHERE event.created_at<($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
                ),0)::bigint AS prior_actual_adjustment,
                COALESCE(sum(event.actual_delta) FILTER (
                  WHERE event.created_at>=($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
                    AND event.created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                ),0)::bigint AS period_actual_adjustment,
                COALESCE(sum(event.actual_delta) FILTER (
                  WHERE event.created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                ),0)::bigint AS through_end_actual_adjustment,
                COALESCE(sum(event.actual_delta),0)::bigint AS all_actual_adjustment,
                COALESCE(sum(event.defective_delta),0)::bigint AS all_defective_adjustment,
                COALESCE(sum(event.defective_delta) FILTER (
                  WHERE event.created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                ),0)::bigint AS through_end_defective_adjustment,
                COALESCE(sum(event.document_delta) FILTER (
                  WHERE event.created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                ),0)::bigint AS through_end_document_adjustment,
                COALESCE(sum(event.document_delta),0)::bigint AS all_document_adjustment,
                COALESCE(sum(event.defective_delta) FILTER (
                  WHERE event.created_at>=($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
                    AND event.created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                ),0)::bigint AS period_defective_adjustment
         FROM adjustment_events event
         GROUP BY event.receiving_batch_id
       ), receipt_versions AS (
         SELECT r.*,coalesce(revision.actual_quantity,r.actual_quantity)::bigint AS revised_actual,
                coalesce(revision.defective_quantity,r.defective_quantity)::bigint AS revised_defective,
                coalesce(revision.document_quantity,r.document_quantity)::bigint AS effective_document,
                coalesce(revision.receiving_source,r.receiving_source) AS effective_source,
                revision.correction_id,
                coalesce(correction.after_state#>>'{receiptAfter,wasteQuantity}',correction.after_state->>'wasteQuantity',
                  event.after_state->>'wasteQuantity')::bigint AS waste_quantity,
                event.after_state->>'deliveryNoteReceiptId' AS note_ref,
                ${backfillDateSql('r','event')} AS received_date,
                row_number() OVER (PARTITION BY r.receiving_batch_id ORDER BY r.received_at,r.receipt_id)=1 AS first_in_batch,
                coalesce(event.after_state->>'deliveryNoteBasis','unknown')<>'unknown' AS explicit_note,
                ${deliveryNoteBasisSql("r","event",receiptRevisionCutoff)} AS declared_basis,
                ($3::text<>'' OR r.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')) AS through_end
         FROM receiving_receipts r JOIN scoped_batches scope USING(receiving_batch_id)
         LEFT JOIN operation_events event ON event.event_id=r.operation_event_id
         LEFT JOIN LATERAL (
           SELECT revision.* FROM receiving_receipt_corrections revision
           WHERE revision.receipt_id=r.receipt_id AND (${receiptRevisionCutoff})
           ORDER BY revision.created_at DESC,revision.correction_id DESC LIMIT 1
         ) revision ON true
         LEFT JOIN operation_events correction ON correction.event_id=revision.operation_event_id
       ), legacy_remainders AS (
         SELECT r.receiving_batch_id,
           count(*) FILTER (WHERE NOT r.explicit_note AND r.note_ref IS NULL) AS originals,
           (${actualAdjustment})-sum(r.revised_actual-r.actual_quantity)
             -CASE WHEN $3::text='' THEN coalesce(adjustments.all_actual_adjustment-adjustments.through_end_actual_adjustment,0) ELSE 0 END AS actual,
           (${defectiveAdjustment})-sum(r.revised_defective-r.defective_quantity)
             -CASE WHEN $3::text='' THEN coalesce(adjustments.all_defective_adjustment-adjustments.through_end_defective_adjustment,0) ELSE 0 END AS defective
         FROM receipt_versions r JOIN receiving_batches batch USING(receiving_batch_id)
         LEFT JOIN correction_adjustments adjustments USING(receiving_batch_id)
         ${except?'LEFT JOIN mixed_batches mixed USING(receiving_batch_id)':''}
         WHERE r.through_end ${except?`AND r.receipt_id<>ALL(${except}::uuid[])`:''}
         GROUP BY r.receiving_batch_id,batch.receiving_batch_id,adjustments.all_actual_adjustment,adjustments.through_end_actual_adjustment,
           adjustments.all_defective_adjustment,adjustments.through_end_defective_adjustment${except?',mixed.receiving_batch_id':''}
         HAVING bool_or(NOT r.explicit_note AND r.note_ref IS NULL AND r.correction_id IS NULL)
       ), receipt_facts AS (
         SELECT r.*,(r.revised_actual+coalesce(legacy.actual,0))::bigint AS effective_actual,
           (r.revised_defective+coalesce(legacy.defective,0))::bigint AS effective_defective
         FROM receipt_versions r LEFT JOIN legacy_remainders legacy ON legacy.receiving_batch_id=r.receiving_batch_id
           AND legacy.originals=1 AND NOT r.explicit_note AND r.note_ref IS NULL AND r.correction_id IS NULL AND r.through_end
       ), delivery_receipts AS (
         SELECT fact.*,coalesce(note.declared_basis,'unknown') AS basis,
            CASE WHEN note.declared_basis IN ('including_waste','including_both')
                   THEN coalesce(fact.waste_quantity,0) ELSE 0 END
            -CASE WHEN note.declared_basis IN ('excluding_defects','including_waste')
                   THEN fact.effective_defective ELSE 0 END AS comparison_delta
         FROM receipt_facts fact
         LEFT JOIN receipt_facts note ON note.receiving_batch_id=fact.receiving_batch_id
          AND note.receipt_id::text=coalesce(fact.note_ref,fact.receipt_id::text)
          AND note.note_ref IS NULL AND note.through_end
       ), batch_amounts AS (
         SELECT r.receiving_batch_id,
                scope.group_key,
                scope.style_key,
                scope.cutting_order_id,
                bool_or(r.first_in_batch AND r.explicit_note) AS explicit_base,
                (
                  CASE WHEN $3::text<>'' THEN batch.delivery_note_quantity
                    ELSE batch.delivery_note_quantity
                      -COALESCE(adjustments.all_document_adjustment,0)
                      +COALESCE(adjustments.through_end_document_adjustment,0)
                  END
                  -COALESCE(sum(r.effective_document) FILTER (
                    WHERE r.effective_source='other_factory' AND r.note_ref IS NULL
                      AND NOT r.first_in_batch
                  ),0)
                )::bigint AS base_document_quantity,
                COALESCE(sum(r.effective_document) FILTER (
                  WHERE r.effective_source='other_factory' AND r.note_ref IS NULL
                    AND NOT r.first_in_batch AND r.through_end
                ),0)::bigint AS other_factory_document_increment,
                coalesce(sum(r.comparison_delta) FILTER (WHERE r.through_end),0)::bigint AS comparison_delta,
                bool_and(r.basis IN ('including_defects','excluding_defects') OR
                   (r.basis IN ('including_waste','including_both') AND r.waste_quantity IS NOT NULL))
                   FILTER (WHERE r.through_end) AS comparison_proven,
                sum(r.waste_quantity) FILTER (WHERE r.through_end)::bigint AS waste_quantity,
                min(r.received_at) AS first_received_at,
                max(r.received_at) AS last_all_received_at,
                max(r.received_at) FILTER (
                  WHERE $3::text<>''
                     OR r.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                ) AS last_through_end_received_at,
                CASE WHEN $3::text<>'' THEN 0
                  ELSE (
                    COALESCE(sum(r.actual_quantity) FILTER (
                      WHERE r.received_at<($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
                    ),0)
                    +COALESCE(adjustments.prior_actual_adjustment,0)
                    +(${actualAdjustment})-COALESCE(adjustments.all_actual_adjustment,0)
                  )
                END::bigint AS prior_actual_quantity,
                CASE WHEN $3::text<>'' THEN
                  sum(r.actual_quantity)+(${actualAdjustment})
                ELSE
                  COALESCE(sum(r.actual_quantity) FILTER (
                    WHERE r.received_at>=($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
                      AND r.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                  ),0)+COALESCE(adjustments.period_actual_adjustment,0)
                END::bigint AS actual_quantity,
                CASE WHEN $3::text<>'' THEN
                  sum(r.defective_quantity)+(${defectiveAdjustment})
                ELSE
                  COALESCE(sum(r.defective_quantity) FILTER (
                    WHERE r.received_at>=($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
                      AND r.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                  ),0)+COALESCE(adjustments.period_defective_adjustment,0)
                END::bigint AS defective_quantity,
                (sum(r.actual_quantity)+(${actualAdjustment}))::bigint AS current_actual_quantity,
                (sum(r.defective_quantity)+(${defectiveAdjustment}))::bigint AS current_defective_quantity,
                CASE WHEN $3::text<>'' THEN
                  sum(r.actual_quantity)+(${actualAdjustment})
                ELSE
                  COALESCE(sum(r.actual_quantity) FILTER (
                    WHERE r.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                  ),0)
                  +COALESCE(adjustments.through_end_actual_adjustment,0)
                  +(${actualAdjustment})-COALESCE(adjustments.all_actual_adjustment,0)
                END::bigint AS cumulative_actual_quantity,
                CASE WHEN $3::text<>'' THEN
                  sum(r.defective_quantity)+(${defectiveAdjustment})
                ELSE
                  COALESCE(sum(r.defective_quantity) FILTER (
                    WHERE r.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                  ),0)
                  +COALESCE(adjustments.through_end_defective_adjustment,0)
                  +(${defectiveAdjustment})-COALESCE(adjustments.all_defective_adjustment,0)
                END::bigint AS cumulative_defective_quantity,
                (count(*) FILTER (
                  WHERE $3::text<>''
                     OR r.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                ))::bigint AS receipt_count,
                max(r.received_at) FILTER (
                  WHERE $3::text<>''
                     OR (
                       r.received_at>=($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
                       AND r.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
                     )
                ) AS last_received_at,
                batch.version
         FROM delivery_receipts r
         JOIN scoped_batches scope
           ON scope.receiving_batch_id=r.receiving_batch_id
         JOIN receiving_batches batch
           ON batch.receiving_batch_id=r.receiving_batch_id
          AND batch.deleted_at IS NULL
         LEFT JOIN correction_adjustments adjustments
           ON adjustments.receiving_batch_id=r.receiving_batch_id
         ${except?'LEFT JOIN mixed_batches mixed ON mixed.receiving_batch_id=r.receiving_batch_id':''}
         ${except?`WHERE r.receipt_id<>ALL(${except}::uuid[])`:''}
         GROUP BY r.receiving_batch_id,batch.receiving_batch_id,
                  scope.group_key,scope.style_key,scope.cutting_order_id,
                  adjustments.prior_actual_adjustment,adjustments.period_actual_adjustment,
                  adjustments.through_end_actual_adjustment,adjustments.all_actual_adjustment,
                  adjustments.through_end_document_adjustment,adjustments.all_document_adjustment,
                  adjustments.period_defective_adjustment,adjustments.through_end_defective_adjustment,adjustments.all_defective_adjustment
                  ${except?',mixed.receiving_batch_id':''}
       ), batch_totals AS (
         SELECT amounts.*,CASE WHEN amounts.last_through_end_received_at IS NOT NULL AND
          (amounts.explicit_base OR row_number() OVER (PARTITION BY amounts.group_key,amounts.explicit_base
            ORDER BY amounts.first_received_at,amounts.receiving_batch_id)=1)
           THEN amounts.base_document_quantity ELSE 0 END AS counted_base_document
         FROM batch_amounts amounts
       ), quantity_changes AS (
         SELECT scope.group_key,event.event_id::text AS change_id,event.created_at AS changed_at,
           CASE WHEN receipt.actual_quantity<>0 THEN event.created_at END AS actual_changed_at
         FROM receiving_receipts receipt JOIN scoped_batches scope USING(receiving_batch_id)
         JOIN operation_events event ON event.event_id=receipt.operation_event_id
         WHERE (receipt.actual_quantity<>0 OR (receipt.document_quantity<>0 AND (
           receipt.receiving_source='other_factory' OR receipt.receipt_id=(SELECT first.receipt_id
             FROM receiving_receipts first WHERE first.receiving_batch_id=receipt.receiving_batch_id ORDER BY first.received_at,first.receipt_id LIMIT 1))))
           ${except?`AND receipt.receipt_id<>ALL(${except}::uuid[])`:''}
         UNION ALL
         SELECT scope.group_key,event.event_id::text,event.created_at,CASE WHEN event.action='receiving.batch.merge'
           OR event.after_state->'actualQuantity' IS DISTINCT FROM event.before_state->'actualQuantity' THEN event.created_at END
         FROM operation_events event JOIN scoped_batches scope ON scope.receiving_batch_id=event.entity_id::uuid
         WHERE event.entity_type='receiving_batch' AND event.action IN ('receiving.batch.correct','receiving.batch.merge')
           AND (event.action='receiving.batch.merge'
             OR event.after_state->'actualQuantity' IS DISTINCT FROM event.before_state->'actualQuantity'
             OR event.after_state->'documentQuantity' IS DISTINCT FROM event.before_state->'documentQuantity'
             OR (event.after_state?'wasteQuantity' AND
               (event.after_state->'wasteQuantity' IS DISTINCT FROM event.before_state->'wasteQuantity'
               OR event.after_state->'defectiveQuantity' IS DISTINCT FROM event.before_state->'defectiveQuantity'))
             OR (event.after_state#>'{receiptAfter,wasteQuantity}' IS NOT NULL AND
               (event.after_state#>'{receiptAfter,wasteQuantity}' IS DISTINCT FROM event.after_state#>'{receiptBefore,wasteQuantity}'
               OR event.after_state->'defectiveQuantity' IS DISTINCT FROM event.before_state->'defectiveQuantity')))
           ${except?'AND NOT EXISTS(SELECT 1 FROM mixed_batches mixed WHERE mixed.receiving_batch_id=scope.receiving_batch_id)':''}
         ${except?`UNION ALL
         SELECT scope.group_key,retained.event_id::text,retained.created_at,CASE WHEN retained.actual_delta<>0 THEN retained.created_at END
         FROM retained_corrections retained JOIN scoped_batches scope USING(receiving_batch_id)
         WHERE retained.actual_delta<>0 OR retained.document_delta<>0`:''}
         UNION ALL
         SELECT scope.group_key,event.event_id::text,event.created_at,NULL::timestamptz
         FROM delivery_receipts receipt JOIN scoped_batches scope USING(receiving_batch_id)
         JOIN operation_events event ON event.entity_type='receiving_receipt' AND event.entity_id=receipt.receipt_id::text
           AND event.action='receiving.delivery_note.basis_correct'
         ${except?`WHERE receipt.receipt_id<>ALL(${except}::uuid[])`:''}
         UNION ALL
         SELECT scope.group_key,event.event_id::text,event.created_at,
           CASE WHEN (event.before_state->>'actualQuantity')::bigint<>0 THEN event.created_at END
         FROM receiving_batches tombstone JOIN scoped_groups scope
           ON scope.group_key=COALESCE('cut:'||tombstone.cutting_order_id::text,'style:'||upper(btrim(tombstone.style_no)))
         JOIN operation_events event ON event.entity_id=tombstone.receiving_batch_id::text
           AND event.entity_type='receiving_batch' AND event.action='receiving.batch.delete'
         WHERE tombstone.deleted_at IS NOT NULL
       ), style_totals AS (
         SELECT totals.group_key,totals.style_key,
                sum(totals.counted_base_document+totals.other_factory_document_increment)::bigint AS document_quantity,
                sum(totals.cumulative_actual_quantity+totals.comparison_delta)::bigint AS comparison_quantity,
                bool_and(totals.comparison_proven) AS comparison_proven,
                sum(totals.waste_quantity)::bigint AS waste_quantity,
                sum(totals.prior_actual_quantity)::bigint AS prior_actual_quantity,
                sum(totals.actual_quantity)::bigint AS actual_quantity,
                sum(totals.defective_quantity)::bigint AS defective_quantity,
                sum(totals.cumulative_defective_quantity)::bigint AS cumulative_defective_quantity,
                sum(totals.current_actual_quantity)::bigint AS current_actual_quantity,
                sum(totals.current_defective_quantity)::bigint AS current_defective_quantity,
                sum(totals.cumulative_actual_quantity)::bigint AS cumulative_actual_quantity,
                sum(totals.receipt_count)::bigint AS receipt_count,
                count(*)::bigint AS batch_count,
                max(totals.last_received_at) AS last_received_at,
                (SELECT max(change.changed_at) FROM quantity_changes change WHERE change.group_key=totals.group_key
                  AND ($3<>'' OR change.changed_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))) AS receiving_quantity_changed_at,
                (SELECT max(change.actual_changed_at) FROM quantity_changes change WHERE change.group_key=totals.group_key
                  AND ($3<>'' OR change.changed_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))) AS actual_quantity_changed_at,
                (SELECT md5(COALESCE(string_agg(change.change_id,',' ORDER BY change.change_id),'')) FROM quantity_changes change
                  WHERE change.group_key=totals.group_key AND ($3<>'' OR change.changed_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))) AS receiving_quantity_revision,
                (SELECT md5(COALESCE(string_agg(change.change_id,',' ORDER BY change.change_id),'')) FROM quantity_changes change
                  WHERE change.group_key=totals.group_key AND change.actual_changed_at IS NOT NULL
                    AND ($3<>'' OR change.changed_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))) AS actual_quantity_revision
         FROM batch_totals totals
         GROUP BY totals.group_key,totals.style_key
       )`;
};
export const RECEIVING_BOARD_BASE_SQL = receivingBoardBaseSql(`
         SELECT DISTINCT
                COALESCE('cut:'||batch.cutting_order_id::text,
                  'style:'||upper(btrim(batch.style_no))) AS group_key,
                upper(btrim(batch.style_no)) AS style_key
         FROM receiving_receipts receipt
         JOIN receiving_batches batch
           ON batch.receiving_batch_id=receipt.receiving_batch_id
          AND batch.deleted_at IS NULL
         WHERE (
           $3::text<>''
           AND strpos(upper(btrim(batch.style_no)),$3)>0
         ) OR (
           $3::text=''
           AND receipt.received_at>=($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
           AND receipt.received_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
         )
`);
// Same per-receipt corrections and declaring note as the board, limited to the chosen batches.
export const RECEIVING_NOTE_OPTIONS_SQL = receivingBoardBaseSql(`
 SELECT DISTINCT COALESCE('cut:'||batch.cutting_order_id::text,'style:'||upper(btrim(batch.style_no))) AS group_key,
 upper(btrim(batch.style_no)) AS style_key FROM receiving_batches batch
 WHERE batch.receiving_batch_id=ANY($3::text::uuid[]) AND batch.deleted_at IS NULL
`);

export const RECEIVING_BATCH_BOARD_BASE_SQL = receivingBoardBaseSql(`
 SELECT COALESCE('cut:'||batch.cutting_order_id::text,'style:'||upper(btrim(batch.style_no))) AS group_key,
 upper(btrim(batch.style_no)) AS style_key FROM receiving_batches batch
 WHERE batch.receiving_batch_id=$3::text::uuid AND batch.deleted_at IS NULL
`);
export const digitalReceivingBaseSql = (except?:'$5'|'$13')=>receivingBoardBaseSql(`
 SELECT DISTINCT 'cut:'||batch.cutting_order_id::text AS group_key,
                 'cut:'||batch.cutting_order_id::text AS style_key
 FROM receiving_batches batch JOIN receiving_receipts receipt USING(receiving_batch_id)
 WHERE batch.deleted_at IS NULL AND batch.cutting_order_id=ANY($4::uuid[])
 `,except);
export const DIGITAL_RECEIVING_BASE_SQL=digitalReceivingBaseSql();
