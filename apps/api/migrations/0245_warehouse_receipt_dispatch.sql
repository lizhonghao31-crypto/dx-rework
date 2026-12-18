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
