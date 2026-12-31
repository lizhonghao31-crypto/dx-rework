-- A conclusion belongs to an exact native receipt. Some original receipts
-- have no digital parent. Never synthesize an order or a failed quantity.
CREATE OR REPLACE FUNCTION garment_rework_has_original_report(check_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM digital_production_task_events e
    JOIN attachments a ON e.payload->'attachmentIds' ? a.attachment_id::text
      AND a.entity_type='digital_garment_receipt_qc' AND a.entity_id=e.event_id::text
    WHERE e.event_id=check_id AND e.event_kind='garment_receipt_qc'
      AND (e.resource_kind='order' OR (e.resource_kind IS NULL AND e.resource_id IS NULL
           AND e.payload->>'result'='unqualified'))
      AND a.status='ready' AND a.mime_type IN ('image/jpeg','image/png','image/webp')
  )
$$;

CREATE OR REPLACE FUNCTION guard_original_garment_quality_rework() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bound numeric;
DECLARE require_current boolean;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.source_garment_qc_event_id IS DISTINCT FROM OLD.source_garment_qc_event_id
    OR NEW.source_receiving_batch_id IS DISTINCT FROM OLD.source_receiving_batch_id) THEN
    RAISE EXCEPTION 'original garment quality source is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status IN ('cancelled','deleted') THEN RETURN NEW; END IF;
  require_current := TG_OP='INSERT' OR (OLD.status='draft' AND NEW.status<>'draft');
  IF require_current THEN
    PERFORM 1 FROM receiving_batches WHERE receiving_batch_id=NEW.source_receiving_batch_id FOR SHARE;
  END IF;
  IF EXISTS (
    SELECT 1 FROM digital_production_task_events e
    JOIN receiving_receipts r ON r.receipt_id=NEW.source_receipt_id AND r.receipt_id::text=e.payload->>'receiptId'
    JOIN receiving_batches b ON b.receiving_batch_id=r.receiving_batch_id
    LEFT JOIN digital_production_child_links l ON l.module='receiving' AND l.child_id=r.receipt_id
    LEFT JOIN LATERAL (
      SELECT coalesce(edit.after_state->>'receiptQuantityVersion',c.correction_id::text) AS version,c.actual_quantity
      FROM receiving_receipt_corrections c JOIN operation_events edit ON edit.event_id=c.operation_event_id
      WHERE c.receipt_id=r.receipt_id ORDER BY c.created_at DESC,c.correction_id DESC LIMIT 1
    ) correction ON true
    WHERE e.event_id=NEW.source_garment_qc_event_id AND e.event_kind='garment_receipt_qc'
      AND e.payload->>'result'='unqualified' AND NOT (e.payload ? 'qualifiedQuantity')
      AND b.receiving_batch_id=NEW.source_receiving_batch_id
      AND ((e.resource_kind='order' AND e.resource_id=l.production_order_id)
        OR (e.resource_kind IS NULL AND e.resource_id IS NULL AND l.production_order_id IS NULL))
      AND (NOT require_current OR (
        b.deleted_at IS NULL AND coalesce(correction.actual_quantity,r.actual_quantity)>0
        AND garment_rework_has_original_report(e.event_id)
        AND NOT EXISTS (SELECT 1 FROM digital_order_closures closed WHERE closed.production_order_id=e.resource_id)
        AND NOT EXISTS (SELECT 1 FROM digital_production_resource_lifecycle stopped WHERE stopped.state<>'active' AND
          (stopped.resource_kind='order' AND stopped.resource_id=e.resource_id OR stopped.resource_kind='source' AND
           stopped.resource_id=(SELECT o.source_id FROM digital_production_orders o WHERE o.production_order_id=e.resource_id)))
        AND e.payload->>'quantityVersion'=coalesce(correction.version,r.receipt_id::text)
        AND e.payload->'quantity'=to_jsonb(coalesce(correction.actual_quantity,r.actual_quantity)::bigint)
        AND NOT EXISTS (SELECT 1 FROM digital_production_task_events later
          WHERE later.event_kind=e.event_kind AND later.payload->>'receiptId'=e.payload->>'receiptId'
            AND (later.recorded_at,later.event_id)>(e.recorded_at,e.event_id))
      ))
  ) THEN RETURN NEW; END IF;
  -- Existing quantified inspections keep the original 0263 scope and cap.
  bound := original_garment_qc_problem_quantity(NEW.source_garment_qc_event_id,NEW.source_receiving_batch_id,require_current);
  IF bound IS NULL THEN
    RAISE EXCEPTION 'original garment quality source is missing or outdated' USING ERRCODE='23514';
  END IF;
  IF NEW.rework_quantity IS NULL OR NEW.rework_quantity<1 OR NEW.rework_quantity>bound THEN
    RAISE EXCEPTION 'rework quantity exceeds source garment QC issue quantity ceiling %',bound USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION rework_original_quantity_bound(target_order_id uuid)
RETURNS TABLE(quantity numeric,unit text) LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN orders.source_craft_qc_check_id IS NOT NULL THEN
    least(coalesce((check_row.quantity_scope->>'problemQuantity')::numeric,0),orders.rework_quantity)
    WHEN inspection.event_kind='garment_receipt_qc' AND inspection.payload->>'result'='unqualified' THEN
      rework_source_receiving_actual_quantity(orders.rework_order_id)
    WHEN orders.source_garment_qc_event_id IS NOT NULL THEN
      least(coalesce(original_garment_qc_problem_quantity(orders.source_garment_qc_event_id,orders.source_receiving_batch_id,false),0),
        orders.rework_quantity,rework_source_receiving_actual_quantity(orders.rework_order_id))
    ELSE rework_source_receiving_actual_quantity(orders.rework_order_id) END,
    CASE WHEN orders.source_craft_qc_check_id IS NOT NULL THEN '片' ELSE '件' END
  FROM rework_orders orders
  LEFT JOIN digital_factory_qc check_row ON check_row.check_id=orders.source_craft_qc_check_id
  LEFT JOIN digital_production_task_events inspection ON inspection.event_id=orders.source_garment_qc_event_id
  WHERE orders.rework_order_id=target_order_id AND orders.status<>'deleted'
$$;
