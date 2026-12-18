-- A receipt references the actual execution. Shipment reporting is optional
-- for a verified warehouse dispatch. Retain the transfer FK, unique receipt,
-- immutable audit and the pre-existing check on historical shipment links.
ALTER TABLE sourcing_production_receipt_links
  ADD CONSTRAINT sourcing_production_receipt_order_fk
    FOREIGN KEY (production_order_id) REFERENCES sourcing_production_orders(production_order_id),
  DROP CONSTRAINT sourcing_production_receipt_factory_shipment;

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
            JOIN digital_factory_routes route USING(production_order_id)
            JOIN digital_factory_facts f USING(preparation_id)
            JOIN sourcing_approval_snapshots approved
              ON approved.sourcing_approval_snapshot_id::text=f.payload#>>'{dispatchEvidence,approvalSnapshotId}'
             AND approved.sourcing_case_id::text=f.payload#>>'{dispatchEvidence,sourcingCaseId}'
             AND approved.sourcing_decision_id::text=f.payload#>>'{dispatchEvidence,sourcingDecisionId}'
             AND approved.supplier_id::text=f.payload->>'supplierId'
            CROSS JOIN LATERAL jsonb_array_elements(f.payload#>'{dispatchEvidence,cuts}') lot
            JOIN cutting_orders cut ON cut.cutting_order_id::text=lot->>'cuttingOrderId'
            JOIN digital_production_child_lines allocation
              ON allocation.module='production' AND allocation.child_id=NEW.production_order_id
             AND allocation.production_order_id=link.production_order_id
             AND allocation.line_id::text=lot->>'lineId' AND allocation.child_line_key=cut.sourcing_line_position::text
            WHERE link.module='production' AND link.child_id=NEW.production_order_id
              AND approved.sourcing_case_id=production.sourcing_case_id AND approved.supplier_id=production.supplier_id
              AND production.sourcing_decision_id=sourcing_factory_execution_basis(approved.sourcing_case_id,approved.sourcing_decision_id)
              AND cut.cutting_order_id=receipt.cutting_order_id AND (lot->>'quantity')::int>0
              AND f.kind='仓库实际发厂' AND f.occurred_at<=receipt.received_at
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

-- Keep the greater of reported output and effective warehouse receipts for
-- each execution and PO. The quantities overlap. Do not create a report.
CREATE OR REPLACE FUNCTION sourcing_factory_remaining_lines(case_id uuid,decision_id uuid)
RETURNS TABLE("position" integer,planned_quantity integer,completed_quantity integer,quantity integer) LANGUAGE sql STABLE AS $$
 SELECT line.position,line.quantity,retained.units,GREATEST(line.quantity-retained.units,0)::integer
 FROM sourcing_production_orders production
 CROSS JOIN LATERAL (SELECT sourcing_factory_execution_basis(case_id,decision_id) AS id) basis
 CROSS JOIN LATERAL sourcing_factory_execution_lines(production.production_order_id,basis.id) line
 CROSS JOIN LATERAL (
   SELECT GREATEST(line.completed_quantity,
     LEAST(line.quantity,COALESCE(sum(COALESCE(correction.actual_quantity,receipt.actual_quantity)),0)))::integer AS units
   FROM sourcing_production_receipt_links original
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
 SELECT line.position,line.quantity,0,line.quantity FROM current_sourcing_case_lines line
 WHERE line.sourcing_case_id=case_id AND NOT EXISTS(SELECT 1 FROM sourcing_production_orders WHERE sourcing_case_id=case_id);
$$;

CREATE OR REPLACE FUNCTION guard_sourcing_factory_transfer_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE transfer sourcing_production_factory_transfers%ROWTYPE; expected record;
BEGIN
 SELECT * INTO transfer FROM sourcing_production_factory_transfers WHERE factory_decision_id=NEW.factory_decision_id;
 PERFORM 1 FROM sourcing_production_orders WHERE production_order_id=transfer.production_order_id FOR UPDATE;
 SELECT line.* INTO expected FROM sourcing_production_orders production
 CROSS JOIN LATERAL sourcing_factory_remaining_lines(production.sourcing_case_id,transfer.from_decision_id) line
 WHERE production.production_order_id=transfer.production_order_id AND line.position=NEW.position;
 IF expected.position IS NULL OR NEW.retained_quantity IS DISTINCT FROM expected.completed_quantity
 OR NEW.retained_quantity+NEW.transferred_quantity IS DISTINCT FROM expected.planned_quantity
 OR NOT (NEW.transferred_quantity=0 OR EXISTS(SELECT 1 FROM sourcing_decision_lines line
   WHERE sourcing_decision_id=NEW.factory_decision_id AND position=NEW.position AND quantity=NEW.transferred_quantity))
 THEN RAISE EXCEPTION 'factory allocation must preserve completed quantities by stable source position' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- Single and batch corrections both append to this ledger. Lock before
-- reading a transfer, including when no transfer has yet been committed.
CREATE FUNCTION guard_warehouse_transfer_correction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source record; retained integer; effective bigint;
BEGIN
 SELECT production.production_order_id AS id, production.sourcing_case_id AS sourcing,
        COALESCE(original.factory_decision_id,production.sourcing_decision_id) AS basis,
        cut.sourcing_line_position AS pos
 INTO source
 FROM sourcing_production_receipt_links original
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
 FROM sourcing_production_receipt_links original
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
CREATE TRIGGER warehouse_transfer_correction BEFORE INSERT ON receiving_receipt_corrections
FOR EACH ROW EXECUTE FUNCTION guard_warehouse_transfer_correction();
