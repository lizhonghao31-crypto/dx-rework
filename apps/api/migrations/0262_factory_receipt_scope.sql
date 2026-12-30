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

-- No inferred backfill. A reviewed repair of a legacy misattribution records
-- its evidence separately from the original immutable receipt and event.
CREATE TABLE sourcing_receipt_factory_repairs (
 receipt_id uuid PRIMARY KEY REFERENCES sourcing_production_receipt_links(receipt_id),
 factory_decision_id uuid NOT NULL REFERENCES sourcing_production_factory_transfers(factory_decision_id),
 evidence text NOT NULL CHECK (length(btrim(evidence))>0),
 recorded_by name NOT NULL DEFAULT session_user,
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE OR REPLACE VIEW sourcing_effective_receipt_links AS
 SELECT original.receipt_id,original.production_order_id,original.operation_event_id,original.linked_at,
  coalesce(fix.factory_decision_id,original.factory_decision_id) AS factory_decision_id
 FROM sourcing_production_receipt_links original
 LEFT JOIN sourcing_receipt_factory_repairs fix USING(receipt_id);

-- With separate migration and application roles, retain the existing
-- receipt reader's SELECT only. A single-role installation owns the view.
DO $access$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles account WHERE account.rolname='dx_rework_acceptance_app'
   AND has_table_privilege(account.oid,'sourcing_production_receipt_links'::regclass,'SELECT')) THEN
  GRANT SELECT ON sourcing_effective_receipt_links TO dx_rework_acceptance_app;
 END IF;
END $access$;

CREATE FUNCTION guard_receipt_factory_repair() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target record;
BEGIN
 -- Maintenance only. No application action, implicit reassignment or change to a settled share.
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=TG_RELID AND pg_has_role(current_user,relowner,'USAGE'))
 THEN RAISE EXCEPTION 'receipt attribution repair requires relation owner' USING ERRCODE='42501'; END IF;
 SELECT p.production_order_id,p.sourcing_case_id,root.production_order_id master_id,r.received_at,r.cutting_order_id,
        r.actual_quantity,cut.sourcing_line_position pos INTO target
 FROM sourcing_production_receipt_links l
 JOIN sourcing_production_orders p USING(production_order_id)
 JOIN receiving_receipts r USING(receipt_id)
 JOIN receiving_batches b ON b.receiving_batch_id=r.receiving_batch_id AND b.deleted_at IS NULL
 JOIN cutting_orders cut ON cut.cutting_order_id=r.cutting_order_id AND cut.sourcing_case_id=p.sourcing_case_id
 JOIN digital_production_child_links root ON root.module='production' AND root.child_id=p.production_order_id
 JOIN sourcing_production_factory_transfers t ON t.production_order_id=p.production_order_id
  AND t.factory_decision_id=NEW.factory_decision_id AND t.from_decision_id=p.sourcing_decision_id AND t.effective_at<=l.linked_at
 WHERE l.receipt_id=NEW.receipt_id AND l.factory_decision_id IS NULL
 FOR UPDATE OF p,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'original receipt and transfer do not match'; END IF;
 IF EXISTS(SELECT 1 FROM receiving_receipt_corrections WHERE receipt_id=NEW.receipt_id)
 OR EXISTS(SELECT 1 FROM digital_production_task_events WHERE resource_id=target.master_id
    AND event_kind='garment_receipt_qc' AND payload->>'receiptId'=NEW.receipt_id::text)
 OR EXISTS(SELECT 1 FROM digital_order_closures WHERE production_order_id=target.master_id)
 OR NOT EXISTS(SELECT 1 FROM sourcing_receiving_dispatches(ARRAY[target.master_id]) d
    WHERE d.production_id=target.production_order_id AND d.factory_id=NEW.factory_decision_id
    AND d.cut_id=target.cutting_order_id AND d.eligible_at<=target.received_at)
 OR NOT EXISTS(SELECT 1 FROM sourcing_factory_execution_lines(target.production_order_id,NEW.factory_decision_id) x
   WHERE x.position=target.pos AND x.quantity>=target.actual_quantity
    AND NOT EXISTS(SELECT 1 FROM sourcing_effective_receipt_links l JOIN receiving_receipts r USING(receipt_id)
     JOIN receiving_batches b USING(receiving_batch_id) WHERE l.production_order_id=target.production_order_id
      AND l.factory_decision_id=NEW.factory_decision_id AND r.cutting_order_id=target.cutting_order_id AND b.deleted_at IS NULL))
 THEN RAISE EXCEPTION 'receipt cannot be safely attributed to this transfer' USING ERRCODE='23514'; END IF;
 NEW.recorded_by:=session_user;
 NEW.recorded_at:=statement_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER sourcing_receipt_repair_guard BEFORE INSERT ON sourcing_receipt_factory_repairs
 FOR EACH ROW EXECUTE FUNCTION guard_receipt_factory_repair();
CREATE TRIGGER sourcing_receipt_repair_immutable BEFORE UPDATE OR DELETE ON sourcing_receipt_factory_repairs
 FOR EACH ROW EXECUTE FUNCTION reject_operation_event_mutation();
CREATE TRIGGER sourcing_receipt_repair_no_truncate BEFORE TRUNCATE ON sourcing_receipt_factory_repairs
 FOR EACH STATEMENT EXECUTE FUNCTION reject_operation_event_mutation();

-- Use the same proven receipt owner when computing transferable and corrected quantities.
CREATE OR REPLACE FUNCTION sourcing_factory_remaining_lines(case_id uuid,decision_id uuid)
RETURNS TABLE("position" integer,planned_quantity integer,completed_quantity integer,quantity integer) LANGUAGE sql STABLE AS $$
 SELECT line.position,line.quantity,retained.units,GREATEST(line.quantity-retained.units,0)::integer
 FROM sourcing_production_orders production
 CROSS JOIN LATERAL (SELECT sourcing_factory_execution_basis(case_id,decision_id) AS id) basis
 CROSS JOIN LATERAL sourcing_factory_execution_lines(production.production_order_id,basis.id) line
 CROSS JOIN LATERAL (
   SELECT GREATEST(line.completed_quantity,
     LEAST(line.quantity,COALESCE(sum(COALESCE(correction.actual_quantity,receipt.actual_quantity)),0)))::integer AS units
   FROM sourcing_effective_receipt_links original
   JOIN receiving_receipts receipt USING(receipt_id)
   JOIN receiving_batches batch ON batch.receiving_batch_id=receipt.receiving_batch_id AND batch.deleted_at IS NULL
   JOIN cutting_orders cut ON cut.cutting_order_id=receipt.cutting_order_id
     AND cut.sourcing_case_id=case_id AND cut.sourcing_line_position=line.position
   LEFT JOIN LATERAL (
     SELECT actual_quantity FROM receiving_receipt_corrections
     WHERE receipt_id=receipt.receipt_id ORDER BY created_at DESC,correction_id DESC LIMIT 1
   ) correction ON true
   WHERE original.production_order_id=production.production_order_id
     AND COALESCE(original.factory_decision_id,production.sourcing_decision_id)=basis.id
     AND EXISTS (
       SELECT 1 FROM digital_production_child_lines actual
       JOIN digital_production_child_lines cutting USING(production_order_id,line_id)
       JOIN digital_production_child_links execution USING(production_order_id)
       WHERE actual.module='receiving' AND actual.child_id=receipt.receipt_id
         AND cutting.module='cutting' AND cutting.child_id=cut.cutting_order_id
         AND execution.module='production' AND execution.child_id=production.production_order_id
     )
 ) retained
 WHERE production.sourcing_case_id=case_id
 UNION ALL
 SELECT line.position,line.quantity,0,line.quantity FROM sourcing_decision_lines line
 WHERE line.sourcing_case_id=case_id AND line.sourcing_decision_id=decision_id AND NOT EXISTS(SELECT 1 FROM sourcing_production_orders WHERE sourcing_case_id=case_id);
$$;

CREATE OR REPLACE FUNCTION guard_warehouse_transfer_correction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source record; retained integer; effective bigint;
BEGIN
 SELECT production.production_order_id AS id, production.sourcing_case_id AS sourcing,
        COALESCE(original.factory_decision_id,production.sourcing_decision_id) AS basis,
        cut.sourcing_line_position AS pos
 INTO source
 FROM sourcing_effective_receipt_links original
 JOIN sourcing_production_orders production USING(production_order_id)
 JOIN receiving_receipts receipt USING(receipt_id)
 JOIN cutting_orders cut ON cut.cutting_order_id=receipt.cutting_order_id
 WHERE original.receipt_id=NEW.receipt_id AND EXISTS (
   SELECT 1 FROM digital_production_child_links execution
   WHERE execution.module='production' AND execution.child_id=production.production_order_id
 ) FOR UPDATE OF production;
 IF NOT FOUND THEN RETURN NEW; END IF;

 SELECT line.retained_quantity INTO retained FROM sourcing_production_factory_transfers transfer
 JOIN sourcing_production_factory_transfer_lines line USING(factory_decision_id)
 WHERE transfer.production_order_id=source.id AND transfer.from_decision_id=source.basis
   AND line.position=source.pos;
 IF NOT FOUND THEN RETURN NEW; END IF;

 SELECT sum(CASE WHEN receipt.receipt_id=NEW.receipt_id THEN NEW.actual_quantity
                 ELSE COALESCE(correction.actual_quantity,receipt.actual_quantity) END)
 INTO effective
 FROM sourcing_effective_receipt_links original
 JOIN sourcing_production_orders production USING(production_order_id)
 JOIN receiving_receipts receipt USING(receipt_id)
 JOIN receiving_batches batch ON batch.receiving_batch_id=receipt.receiving_batch_id AND batch.deleted_at IS NULL
 JOIN cutting_orders cut ON cut.cutting_order_id=receipt.cutting_order_id
   AND cut.sourcing_case_id=source.sourcing AND cut.sourcing_line_position=source.pos
 LEFT JOIN LATERAL (
   SELECT actual_quantity FROM receiving_receipt_corrections
   WHERE receipt_id=receipt.receipt_id ORDER BY created_at DESC,correction_id DESC LIMIT 1
 ) correction ON true
 WHERE original.production_order_id=source.id
   AND COALESCE(original.factory_decision_id,production.sourcing_decision_id)=source.basis;
 IF effective>retained THEN
   RAISE EXCEPTION 'warehouse receipt exceeds retained allocation'
     USING ERRCODE='23514', CONSTRAINT='warehouse_receipt_transfer_quantity';
 END IF;
 RETURN NEW;
END $$;
