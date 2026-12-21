-- Extend an existing business role only. No employee assignments or receipt rewrites.
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
INSERT INTO role_capabilities(role_code, capability)
VALUES ('tail_supervisor', 'receiving:create')
ON CONFLICT DO NOTHING;
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;

-- Keep the original 0278 shipment, PO, actor and audit checks for linked receipts.
CREATE OR REPLACE FUNCTION guard_sourcing_production_receipt_link()
RETURNS trigger LANGUAGE plpgsql AS $production_receipt$
BEGIN
  -- A pre-existing C2 native order is already admitted by its own exact order
  -- and dispatch identity. The older supplier pilot remains unchanged below.
  IF EXISTS (SELECT 1 FROM operation_events e WHERE e.event_id=NEW.operation_event_id
             AND e.after_state ? 'garmentReceiptScope') THEN
    IF NOT EXISTS (
      SELECT 1 FROM receiving_receipts receipt
      JOIN receiving_batches batch USING(receiving_batch_id)
      JOIN cutting_orders cut ON cut.cutting_order_id=receipt.cutting_order_id
      JOIN digital_sourcing_po_bindings bind ON bind.sourcing_case_id=cut.sourcing_case_id AND bind.position=cut.sourcing_line_position
      JOIN digital_production_orders master ON master.production_order_id=bind.production_order_id
      JOIN digital_preparation_rule_adoptions adopted ON adopted.resource_kind='order'
       AND adopted.resource_id=master.production_order_id AND adopted.creation_event_id=master.creation_event_id
       AND adopted.rule_version='production-readiness-20261101' AND adopted.revision=1
      JOIN sourcing_cases source ON source.sourcing_case_id=bind.sourcing_case_id AND source.deleted_at IS NULL
      JOIN sourcing_production_orders production ON production.sourcing_case_id=source.sourcing_case_id
       AND production.production_order_id=NEW.production_order_id
      JOIN sourcing_production_lines factory ON factory.production_order_id=production.production_order_id
       AND factory.position=bind.position AND factory.quantity>0
      JOIN sourcing_production_shipments ship ON ship.production_order_id=production.production_order_id AND ship.recorded_quantity>0
      JOIN operation_events dispatch ON dispatch.event_id=production.operation_event_id AND dispatch.action='sourcing.production.dispatch'
       AND dispatch.entity_type='sourcing_production_order' AND dispatch.entity_id=production.production_order_id::text
       AND dispatch.after_state#>>'{nativeDispatch,orderId}'=master.production_order_id::text
      JOIN operation_events event ON event.event_id=NEW.operation_event_id AND event.event_id=receipt.operation_event_id
      WHERE receipt.receipt_id=NEW.receipt_id AND batch.deleted_at IS NULL
       AND batch.cutting_order_id=cut.cutting_order_id AND (receipt.received_at AT TIME ZONE 'Asia/Shanghai')::date>=ship.shipped_on
       AND receipt.received_at>=production.dispatched_at AND ship.shipped_on>=(production.dispatched_at AT TIME ZONE 'Asia/Shanghai')::date
       AND event.action='receiving.receipt.create' AND event.entity_type='receiving_receipt'
       AND event.entity_id=receipt.receipt_id::text AND event.actor_id=receipt.received_by
       AND event.authorization_capability='receiving:create'
       AND (event.actor_roles @> ARRAY['root_superuser']::text[] OR event.actor_roles @> ARRAY['warehouse_receiver']::text[]
            OR event.actor_roles @> ARRAY['warehouse_supervisor']::text[]
            OR event.actor_roles @> ARRAY['tail_supervisor']::text[])
       AND event.after_state#>>'{garmentReceiptScope,orderId}'=master.production_order_id::text
       AND event.after_state#>>'{garmentReceiptScope,executionId}'=production.production_order_id::text
       AND event.after_state#>>'{garmentReceiptScope,supplierId}'=production.supplier_id::text
       AND event.after_state#>>'{garmentReceiptScope,lineId}'=bind.line_id::text
       AND event.after_state#>>'{garmentReceiptScope,cuttingOrderId}'=cut.cutting_order_id::text
       AND event.after_state#>>'{garmentReceiptScope,dispatchEventId}'=dispatch.event_id::text
       AND event.after_state#>>'{garmentReceiptScope,shipmentEventId}'=ship.operation_event_id::text
       AND EXISTS (
        SELECT 1 FROM sourcing_production_transitions transition
        WHERE transition.production_order_id=production.production_order_id AND transition.status='shipped'
         AND transition.operation_event_id=ship.operation_event_id AND transition.business_date=ship.shipped_on)
       AND 1=(
        SELECT count(*) FROM jsonb_array_elements(dispatch.after_state#>'{nativeDispatch,lines}') sent
        JOIN cutting_records original ON original.cutting_order_id=cut.cutting_order_id AND original.cutting_record_id::text=sent->>'cuttingRecordId'
        WHERE sent->>'lineId'=bind.line_id::text AND sent->>'position'=bind.position::text AND (sent->>'quantity')::int>0)
       AND NOT EXISTS (SELECT 1 FROM sourcing_production_exclusions excluded WHERE excluded.production_order_id=production.production_order_id)
    ) THEN
      RAISE EXCEPTION 'native garment receipt requires matching original PO, warehouse dispatch, shipped factory execution and audit'
        USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM receiving_receipts receipt
    JOIN sourcing_production_shipments shipment
      ON shipment.production_order_id=NEW.production_order_id
    JOIN sourcing_production_orders production
      ON production.production_order_id=shipment.production_order_id
    JOIN operation_events event
      ON event.event_id=NEW.operation_event_id
    WHERE receipt.receipt_id=NEW.receipt_id
      AND receipt.operation_event_id=NEW.operation_event_id
      AND (receipt.received_at AT TIME ZONE 'Asia/Shanghai')::date>=shipment.shipped_on
      AND event.action='receiving.receipt.create'
      AND event.entity_type='receiving_receipt'
      AND event.entity_id=NEW.receipt_id::text
      AND (
        (
          receipt.cutting_order_id IS NULL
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
              AND upper(btrim(alias.style_no))=upper(btrim(receipt.style_no))
          )
          AND EXISTS (
            SELECT 1
            FROM sourcing_production_pilots pilot
            WHERE pilot.supplier_id=production.supplier_id
              AND pilot.enabled=true
          )
          AND NOT EXISTS (
            SELECT 1
            FROM sourcing_production_exclusions exclusion
            WHERE exclusion.production_order_id=production.production_order_id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'receipt link must match shipped production source and actual receipt audit'
      USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$production_receipt$;
