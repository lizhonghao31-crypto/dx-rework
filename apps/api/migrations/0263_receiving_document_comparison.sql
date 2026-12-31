-- Actual receipts stay unchanged. Reconcile the delivery note on its own basis.
ALTER TABLE receiving_difference_resolutions
  ADD COLUMN comparison_quantity_snapshot bigint,
  DROP CONSTRAINT receiving_difference_resolutions_quantity_direction_check;

ALTER TABLE receiving_difference_resolutions
  ADD CONSTRAINT receiving_difference_resolutions_quantity_direction_check CHECK(
    (difference_type='receiving' AND packing_revision_id IS NULL AND packing_quantity_snapshot IS NULL
      AND (comparison_quantity_snapshot IS NULL OR comparison_quantity_snapshot>=0)
      AND difference_quantity_snapshot=coalesce(comparison_quantity_snapshot,actual_quantity_snapshot)-document_quantity_snapshot)
    OR
    (difference_type='packing' AND comparison_quantity_snapshot IS NULL AND packing_revision_id IS NOT NULL AND packing_quantity_snapshot IS NOT NULL
      AND difference_quantity_snapshot=packing_quantity_snapshot-actual_quantity_snapshot)
  ) NOT VALID;

CREATE OR REPLACE FUNCTION guard_receiving_difference_resolution_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_record operation_events%ROWTYPE; expected_capability text;
BEGIN
  expected_capability:='receiving:resolve_difference';
  PERFORM receiving_authorized_board_operator(NEW.handled_by,expected_capability);
  SELECT * INTO event_record FROM operation_events event
  WHERE event.event_id=NEW.operation_event_id
    AND event.request_id=NEW.request_id
    AND event.actor_id=NEW.handled_by
    AND event.authorization_capability=expected_capability
    AND event.action='receiving.difference.resolve'
    AND event.entity_type='receiving_batch'
    AND event.entity_id=NEW.receiving_batch_id::text;
  IF event_record.event_id IS NULL
     OR event_record.after_state->>'differenceType' IS DISTINCT FROM NEW.difference_type
     OR (event_record.after_state->>'resolutionId')::uuid IS DISTINCT FROM NEW.resolution_id
     OR (event_record.after_state->>'documentQuantity')::bigint IS DISTINCT FROM NEW.document_quantity_snapshot
     OR (event_record.after_state->>'actualQuantity')::bigint IS DISTINCT FROM NEW.actual_quantity_snapshot
     OR (event_record.after_state->>'packingRevisionId')::uuid IS DISTINCT FROM NEW.packing_revision_id
     OR (event_record.after_state->>'packingQuantity')::bigint IS DISTINCT FROM NEW.packing_quantity_snapshot
     OR (event_record.after_state->>'comparisonQuantity')::bigint IS DISTINCT FROM NEW.comparison_quantity_snapshot
     OR (event_record.after_state->>'differenceQuantity')::bigint IS DISTINCT FROM NEW.difference_quantity_snapshot
     OR event_record.after_state->>'result' IS DISTINCT FROM NEW.result
  THEN
    RAISE EXCEPTION 'difference resolution requires matching trusted event' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;

-- Preserve the physical receipt version used by the original QC and rework records.
CREATE OR REPLACE FUNCTION original_garment_qc_problem_quantity(check_id uuid, batch_id uuid, require_current boolean)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT (e.payload->>'quantity')::numeric - (e.payload->>'qualifiedQuantity')::numeric
    FROM digital_production_task_events e
    JOIN digital_production_child_lines scope ON scope.production_order_id=e.resource_id AND scope.module='receiving'
    JOIN receiving_receipts receipt ON receipt.receipt_id=scope.child_id AND receipt.receipt_id::text=e.payload->>'receiptId'
    JOIN receiving_batches batch ON batch.receiving_batch_id=receipt.receiving_batch_id
    LEFT JOIN LATERAL (
      SELECT coalesce(edit.after_state->>'receiptQuantityVersion',latest.correction_id::text) AS quantity_version,latest.actual_quantity
      FROM receiving_receipt_corrections latest
      JOIN operation_events edit ON edit.event_id=latest.operation_event_id
      WHERE latest.receipt_id=receipt.receipt_id ORDER BY latest.created_at DESC,latest.correction_id DESC LIMIT 1
    ) correction ON true
   WHERE e.event_id=check_id AND e.event_kind='garment_receipt_qc' AND e.resource_kind='order'
     AND batch.receiving_batch_id=batch_id
     AND jsonb_typeof(e.payload->'quantity')='number' AND jsonb_typeof(e.payload->'qualifiedQuantity')='number'
     AND (e.payload->>'qualifiedQuantity')::numeric>=0
     AND (e.payload->>'quantity')::numeric>(e.payload->>'qualifiedQuantity')::numeric
     AND btrim(e.payload->>'problem')<>''
     AND (NOT require_current OR (
       batch.deleted_at IS NULL
       AND NOT EXISTS(SELECT 1 FROM digital_order_closures closed WHERE closed.production_order_id=e.resource_id)
       AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle stopped WHERE stopped.state<>'active' AND
         (stopped.resource_kind='order' AND stopped.resource_id=e.resource_id OR stopped.resource_kind='source' AND
          stopped.resource_id=(SELECT o.source_id FROM digital_production_orders o WHERE o.production_order_id=e.resource_id)))
       AND e.payload->>'quantityVersion'=coalesce(correction.quantity_version,receipt.receipt_id::text)
       AND e.payload->'quantity'=to_jsonb(coalesce(correction.actual_quantity,receipt.actual_quantity)::bigint)
       AND NOT EXISTS (SELECT 1 FROM digital_production_task_events later
         WHERE later.resource_kind='order' AND later.resource_id=e.resource_id AND later.event_kind=e.event_kind
           AND later.payload->>'receiptId'=e.payload->>'receiptId'
           AND (later.recorded_at,later.event_id)>(e.recorded_at,e.event_id))
     ))
   GROUP BY e.event_id
  HAVING count(*)=1
$$;
