-- Physical movements are immutable. A later approved factory transfer
-- changes who returns the outstanding units of that PO, not who sent them.
-- Both the pending board and the receipt constraint use this projection.
CREATE FUNCTION sourcing_receiving_dispatches(masters uuid[], follow_transfers boolean DEFAULT true)
RETURNS TABLE(master_id uuid, fact_id uuid, dispatched_at timestamptz, production_id uuid,
 factory_id uuid, cut_id uuid, line_id uuid, units integer, eligible_at timestamptz)
LANGUAGE sql STABLE AS $$
WITH RECURSIVE sent AS (
 SELECT route.production_order_id master_id, f.fact_id, f.sequence, f.occurred_at,
  execution.production_order_id production_id, execution.sourcing_decision_id sender, execution.factory_decision_id sent_factory,
  cut.cutting_order_id cut_id, cut.sourcing_line_position pos, po.line_id, (lot->>'quantity')::int qty
  FROM digital_factory_routes route JOIN digital_factory_facts f USING(preparation_id)
  JOIN digital_production_child_links link ON link.production_order_id=route.production_order_id AND link.module='production'
  CROSS JOIN LATERAL jsonb_array_elements(f.payload#>'{dispatchEvidence,cuts}') lot
  JOIN sourcing_approval_snapshots sent_approval ON sent_approval.sourcing_approval_snapshot_id::text=coalesce(lot#>>'{factory,approvalId}',f.payload#>>'{dispatchEvidence,approvalSnapshotId}')
   AND sent_approval.sourcing_case_id::text=f.payload#>>'{dispatchEvidence,sourcingCaseId}'
   AND sent_approval.sourcing_decision_id::text=coalesce(lot#>>'{factory,decisionId}',f.payload#>>'{dispatchEvidence,sourcingDecisionId}')
   AND sent_approval.supplier_id::text=coalesce(lot#>>'{factory,supplierId}',f.payload->>'supplierId')
  JOIN sourcing_production_factory_orders execution ON execution.production_order_id=link.child_id
   AND execution.sourcing_case_id=sent_approval.sourcing_case_id AND execution.supplier_id=sent_approval.supplier_id
   AND execution.sourcing_decision_id=sourcing_factory_execution_basis(sent_approval.sourcing_case_id,sent_approval.sourcing_decision_id)
  JOIN digital_production_po_lines po ON po.production_order_id=route.production_order_id AND po.line_id::text=lot->>'lineId'
  JOIN cutting_orders cut ON cut.sourcing_case_id=execution.sourcing_case_id AND cut.cutting_order_id::text=lot->>'cuttingOrderId'
  JOIN digital_production_child_lines allocation ON allocation.module='production' AND allocation.child_id=execution.production_order_id
   AND allocation.production_order_id=route.production_order_id AND allocation.line_id=po.line_id AND allocation.child_line_key=cut.sourcing_line_position::text
  WHERE route.production_order_id=ANY(masters) AND f.kind='仓库实际发厂' AND f.occurred_at IS NOT NULL
     AND (lot->>'quantity')::int>0
   AND (NOT (lot ? 'factory') OR EXISTS(
     SELECT 1 FROM sourcing_approval_snapshot_lines line JOIN sourcing_contract_documents doc USING(sourcing_approval_snapshot_id)
     WHERE line.sourcing_approval_snapshot_id=sent_approval.sourcing_approval_snapshot_id AND line.position=cut.sourcing_line_position
       AND doc.sourcing_contract_document_id::text=lot#>>'{factory,contractId}' AND doc.status='ready'))
), trips AS (
 SELECT *, sum(qty) OVER (PARTITION BY production_id,cut_id,sender ORDER BY sequence,fact_id) AS sent_end
 FROM sent WHERE follow_transfers
), totals AS (
 SELECT production_id,cut_id,sender,max(sent_end) AS qty FROM trips GROUP BY production_id,cut_id,sender
), chain AS (
 -- [first_unit, first_unit + retained) stays with each execution. A later
 -- direct trip starts beyond both the retained units and all earlier trips.
 SELECT s.production_id,s.cut_id,s.pos,p.sourcing_decision_id AS owner_id,NULL::uuid factory_id,
  0::bigint first_unit,0::bigint sent_start,NULL::timestamptz moved_at,0 depth
 FROM (SELECT DISTINCT production_id,cut_id,pos FROM sent WHERE follow_transfers) s
 JOIN sourcing_production_orders p ON p.production_order_id=s.production_id
 UNION ALL
 SELECT c.production_id,c.cut_id,c.pos,t.factory_decision_id,t.factory_decision_id,
  c.first_unit+l.retained_quantity,
  greatest(c.first_unit+l.retained_quantity,c.sent_start+coalesce(total.qty,0)),
  coalesce((event.after_state#>>'{acceptanceClock,now}')::timestamptz,t.effective_at),c.depth+1
 FROM chain c
 JOIN sourcing_production_factory_transfers t ON t.production_order_id=c.production_id AND t.from_decision_id=c.owner_id
 JOIN sourcing_production_factory_transfer_lines l ON l.factory_decision_id=t.factory_decision_id AND l.position=c.pos AND l.transferred_quantity>0
 JOIN operation_events event ON event.event_id=t.operation_event_id
 LEFT JOIN totals total ON total.production_id=c.production_id AND total.cut_id=c.cut_id AND total.sender=c.owner_id
), ranges AS (
 SELECT *,lead(first_unit) OVER (PARTITION BY production_id,cut_id ORDER BY first_unit,depth) AS after_last
 FROM chain
)
SELECT master_id,fact_id,occurred_at,production_id,factory_id,cut_id,line_id,qty,eligible_at FROM (
 SELECT s.master_id,s.fact_id,s.occurred_at,s.production_id,s.sent_factory AS factory_id,s.cut_id,s.line_id,
  s.qty,s.occurred_at AS eligible_at,s.sequence,s.pos,0 AS depth FROM sent s WHERE NOT follow_transfers
 UNION ALL
 SELECT s.master_id,s.fact_id,s.occurred_at,s.production_id,dest.factory_id,s.cut_id,s.line_id,
 piece.qty::integer,greatest(s.occurred_at,dest.moved_at),s.sequence,s.pos,dest.depth
FROM trips s
JOIN chain origin ON origin.production_id=s.production_id AND origin.cut_id=s.cut_id AND origin.owner_id=s.sender
JOIN ranges dest ON dest.production_id=s.production_id AND dest.cut_id=s.cut_id AND dest.depth>=origin.depth
CROSS JOIN LATERAL (SELECT least(origin.sent_start+s.sent_end,dest.after_last)
 - greatest(origin.sent_start+s.sent_end-s.qty,dest.first_unit) AS qty) piece
WHERE piece.qty>0
) movements ORDER BY master_id,sequence,pos,depth;
$$;

CREATE OR REPLACE FUNCTION guard_sourcing_production_receipt_link()
RETURNS trigger LANGUAGE plpgsql AS $production_receipt$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM receiving_receipts receipt
    JOIN sourcing_production_factory_orders production
      ON production.production_order_id=NEW.production_order_id AND production.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id
    JOIN operation_events event
      ON event.event_id=NEW.operation_event_id
    WHERE receipt.receipt_id=NEW.receipt_id
      AND receipt.operation_event_id=NEW.operation_event_id
      AND (
        -- Keep the historical shipment path for orders without a digital dispatch.
        EXISTS (
          SELECT 1 FROM sourcing_production_shipments shipment
          WHERE shipment.production_order_id=NEW.production_order_id
            AND shipment.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id
            AND (receipt.received_at AT TIME ZONE 'Asia/Shanghai')::date>=shipment.shipped_on
        )
        OR (
          receipt.cutting_order_id IS NOT NULL
          AND event.after_state->>'productionOrderId'=NEW.production_order_id::text
          AND EXISTS (
            SELECT 1 FROM digital_production_child_links link
            CROSS JOIN LATERAL sourcing_receiving_dispatches(ARRAY[link.production_order_id]) d
            WHERE link.module='production' AND link.child_id=NEW.production_order_id
              AND d.production_id=NEW.production_order_id AND d.cut_id=receipt.cutting_order_id
              AND d.factory_id IS NOT DISTINCT FROM NEW.factory_decision_id AND d.eligible_at<=receipt.received_at
          )
        )
      )
      AND event.action='receiving.receipt.create'
      AND event.entity_type='receiving_receipt'
      AND event.entity_id=NEW.receipt_id::text
      AND event.after_state->>'factoryDecisionId' IS NOT DISTINCT FROM NEW.factory_decision_id::text
      AND (
        (
          receipt.cutting_order_id IS NULL
          AND EXISTS(SELECT 1 FROM sourcing_factory_execution_lines(production.production_order_id,production.sourcing_decision_id) allocation WHERE allocation.position=1 AND allocation.quantity>0)
          AND EXISTS (
            SELECT 1
            FROM sourcing_style_aliases alias
            WHERE alias.sourcing_case_id=production.sourcing_case_id
              AND alias.position=1
              AND upper(btrim(alias.style_no))=upper(btrim(receipt.style_no))
          )
          AND event.after_state->>'productionOrderId'=NEW.production_order_id::text
        )
        OR
        (
          receipt.cutting_order_id IS NOT NULL
          AND event.after_state->>'cuttingOrderId'=receipt.cutting_order_id::text
          AND EXISTS (
            SELECT 1
            FROM cutting_orders cutting
            JOIN sourcing_style_aliases alias
              ON alias.sourcing_case_id=cutting.sourcing_case_id
             AND alias.position=cutting.sourcing_line_position
            WHERE cutting.cutting_order_id=receipt.cutting_order_id
              AND cutting.sourcing_case_id=production.sourcing_case_id
              AND EXISTS(SELECT 1 FROM sourcing_factory_execution_lines(production.production_order_id,production.sourcing_decision_id) allocation WHERE allocation.position=cutting.sourcing_line_position AND allocation.quantity>0)
              AND upper(btrim(alias.style_no))=upper(btrim(receipt.style_no))
          )
          AND NOT EXISTS (
            SELECT 1
            FROM sourcing_production_exclusions exclusion
            WHERE exclusion.production_order_id=production.production_order_id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'receipt link must match dispatched production source and actual receipt audit'
      USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$production_receipt$;

-- Keep one search row per cut. The factory selector resolves any split.
CREATE OR REPLACE VIEW current_cutting_style_options AS
SELECT eligible.*,
       count(*) OVER (PARTITION BY eligible.normalized_formal_style_no) AS style_conflict_count
FROM (
  SELECT cutting.cutting_order_id,cutting.sourcing_case_id,
         cutting.sourcing_line_position,
         line.formal_style_no,
         lower(btrim(line.formal_style_no)) AS normalized_formal_style_no,
         line.color,
         current_record.actual_cut_count,
         CASE WHEN owners.n>0 THEN owners.supplier_id ELSE COALESCE(decision.supplier_id,snapshot.supplier_id) END AS supplier_id,
         COALESCE(owners.label,decision.supplier_name_snapshot,snapshot.supplier_name_snapshot) AS supplier_name
  FROM cutting_orders cutting
  JOIN sourcing_cases source_case
    ON source_case.sourcing_case_id=cutting.sourcing_case_id
   AND source_case.deleted_at IS NULL
  JOIN current_sourcing_case_lines line
    ON line.sourcing_case_id=cutting.sourcing_case_id
   AND line.position=cutting.sourcing_line_position
  JOIN current_cutting_records current_record
    ON current_record.cutting_order_id=cutting.cutting_order_id
  JOIN sourcing_approval_snapshots snapshot
    ON snapshot.sourcing_approval_snapshot_id=cutting.approval_snapshot_id
  LEFT JOIN LATERAL (
    SELECT current_decision.supplier_id,current_decision.supplier_name_snapshot
    FROM sourcing_decisions current_decision
    WHERE current_decision.sourcing_case_id=cutting.sourcing_case_id
    ORDER BY current_decision.decision_version DESC
    LIMIT 1
  ) decision ON true
  LEFT JOIN LATERAL (
    SELECT count(*) AS n, CASE WHEN count(*)=1 THEN (array_agg(p.supplier_id))[1] END AS supplier_id,
      CASE WHEN count(*)>1 THEN '多厂' ELSE min(p.supplier_name_snapshot) END AS label
    FROM sourcing_production_factory_orders p
    JOIN sourcing_factory_execution_lines(p.production_order_id,p.sourcing_decision_id) share
      ON share.position=cutting.sourcing_line_position AND share.quantity>0
    WHERE p.sourcing_case_id=cutting.sourcing_case_id
      AND EXISTS(SELECT 1 FROM sourcing_production_factory_transfers t WHERE t.production_order_id=p.production_order_id)
  ) owners ON true
  WHERE line.formal_style_no IS NOT NULL
    AND btrim(line.formal_style_no)<>''
) eligible;
