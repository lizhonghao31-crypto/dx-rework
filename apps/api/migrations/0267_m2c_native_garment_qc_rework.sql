-- An original arrival check is the sole source for its new native QC rework.
-- No backfill and no lifecycle state or Release child-line materialization.
ALTER TABLE rework_orders
 ADD COLUMN source_garment_qc_event_id uuid REFERENCES digital_production_task_events(event_id),
 ADD CONSTRAINT native_garment_rework_scope CHECK (source_garment_qc_event_id IS NULL OR
   (source_receiving_batch_id IS NOT NULL AND rework_kind='qc_rework'));

CREATE FUNCTION c4_native_receiving_batch(batch_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
  SELECT 1 FROM receiving_receipts r JOIN operation_events audit ON audit.event_id=r.operation_event_id
  JOIN sourcing_production_receipt_links link ON link.receipt_id=r.receipt_id AND link.operation_event_id=audit.event_id
  WHERE r.receiving_batch_id=batch_id AND audit.action='receiving.receipt.create'
   AND audit.after_state#>>'{garmentReceiptScope,executionId}'=link.production_order_id::text
   AND audit.after_state#>>'{garmentReceiptScope,lineId}' IS NOT NULL
 )
$$;

CREATE FUNCTION c4_garment_problem(check_id uuid,batch_id uuid,require_current boolean)
RETURNS TABLE(problem_quantity numeric,supplier_id uuid) LANGUAGE sql STABLE AS $$
 SELECT (q.payload->>'quantity')::numeric-(q.payload->>'qualifiedQuantity')::numeric,prod.supplier_id
 FROM digital_production_task_events q
 JOIN digital_production_orders o ON o.production_order_id=q.resource_id
 JOIN receiving_receipts r ON r.receipt_id::text=q.payload->>'receiptId'
 JOIN receiving_batches b ON b.receiving_batch_id=r.receiving_batch_id
 JOIN operation_events a ON a.event_id=r.operation_event_id AND a.action='receiving.receipt.create'
 JOIN digital_sourcing_po_bindings po ON po.production_order_id=o.production_order_id
  AND po.line_id::text=a.after_state#>>'{garmentReceiptScope,lineId}'
 JOIN sourcing_cases sc ON sc.sourcing_case_id=po.sourcing_case_id
 JOIN cutting_orders cut ON cut.cutting_order_id=r.cutting_order_id AND cut.cutting_order_id=b.cutting_order_id
  AND cut.sourcing_case_id=sc.sourcing_case_id AND cut.sourcing_line_position=po.position
 JOIN sourcing_production_receipt_links link ON link.receipt_id=r.receipt_id AND link.operation_event_id=a.event_id
 JOIN sourcing_production_orders prod ON prod.production_order_id=link.production_order_id
  AND prod.sourcing_case_id=sc.sourcing_case_id
  AND prod.operation_event_id::text=a.after_state#>>'{garmentReceiptScope,dispatchEventId}'
  AND prod.supplier_id::text=a.after_state#>>'{garmentReceiptScope,supplierId}'
 LEFT JOIN LATERAL (SELECT c.correction_id,c.actual_quantity FROM receiving_receipt_corrections c
  WHERE c.receipt_id=r.receipt_id ORDER BY c.created_at DESC,c.correction_id DESC LIMIT 1) corr ON true
 WHERE q.event_id=check_id AND q.resource_kind='order' AND q.event_kind='garment_receipt_qc'
  AND b.receiving_batch_id=batch_id AND a.after_state#>>'{garmentReceiptScope,orderId}'=o.production_order_id::text
  AND a.after_state#>>'{garmentReceiptScope,executionId}'=prod.production_order_id::text
  AND CASE WHEN jsonb_typeof(q.payload->'quantity')='number' AND jsonb_typeof(q.payload->'qualifiedQuantity')='number'
    THEN (q.payload->>'qualifiedQuantity')::numeric>=0 AND (q.payload->>'quantity')::numeric>(q.payload->>'qualifiedQuantity')::numeric
    ELSE false END
  AND nullif(btrim(q.payload->>'problem'),'') IS NOT NULL
  AND (NOT require_current OR (
    b.deleted_at IS NULL AND sc.deleted_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM sourcing_production_exclusions x WHERE x.production_order_id=prod.production_order_id)
    AND q.payload->>'quantityVersion'=coalesce(corr.correction_id,r.receipt_id)::text
    AND q.payload->'quantity'=to_jsonb(coalesce(corr.actual_quantity,r.actual_quantity)::bigint)
    AND NOT EXISTS(SELECT 1 FROM digital_production_task_events newer
      WHERE newer.resource_kind='order' AND newer.resource_id=q.resource_id AND newer.event_kind=q.event_kind
        AND newer.payload->>'receiptId'=q.payload->>'receiptId'
        AND (newer.recorded_at,newer.event_id)>(q.recorded_at,q.event_id))))
$$;

CREATE FUNCTION guard_native_garment_qc_rework() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE proof record;
DECLARE is_current boolean;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.source_garment_qc_event_id IS DISTINCT FROM OLD.source_garment_qc_event_id
   OR (OLD.source_garment_qc_event_id IS NOT NULL AND NEW.source_receiving_batch_id IS DISTINCT FROM OLD.source_receiving_batch_id)) THEN
  RAISE EXCEPTION 'original garment quality source is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.source_garment_qc_event_id IS NULL THEN
  IF NEW.rework_kind='qc_rework' AND NEW.source_receiving_batch_id IS NOT NULL
   AND (TG_OP='INSERT' OR NEW.source_receiving_batch_id IS DISTINCT FROM OLD.source_receiving_batch_id)
   AND c4_native_receiving_batch(NEW.source_receiving_batch_id) THEN
    RAISE EXCEPTION 'native garment QC must use the original check' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF NEW.status IN ('cancelled','deleted') THEN RETURN NEW; END IF;
 is_current := TG_OP='INSERT' OR (OLD.status='draft' AND NEW.status<>'draft');
 IF is_current THEN
  PERFORM 1 FROM receiving_batches WHERE receiving_batch_id=NEW.source_receiving_batch_id FOR UPDATE;
 END IF;
 IF TG_OP='INSERT' AND EXISTS(SELECT 1 FROM rework_orders existing
   WHERE existing.source_receiving_batch_id=NEW.source_receiving_batch_id AND existing.status NOT IN ('cancelled','deleted')) THEN
  RAISE EXCEPTION 'garment receiving batch already has original rework' USING ERRCODE='55000';
 END IF;
 SELECT * INTO STRICT proof FROM c4_garment_problem(NEW.source_garment_qc_event_id,NEW.source_receiving_batch_id,is_current);
 IF NEW.rework_quantity IS NULL OR NEW.rework_quantity<1 OR NEW.rework_quantity>proof.problem_quantity
   OR NEW.processing_factory_type IS DISTINCT FROM 'supplier' OR NEW.processing_factory_supplier_id IS DISTINCT FROM proof.supplier_id THEN
  RAISE EXCEPTION 'garment rework quantity or factory differs from original check' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'original garment quality source is missing, ambiguous or outdated' USING ERRCODE='23514';
END
$$;
CREATE TRIGGER rework_native_garment_qc BEFORE INSERT OR UPDATE OF source_garment_qc_event_id,source_receiving_batch_id,
 status,rework_quantity,processing_factory_type,processing_factory_supplier_id ON rework_orders
 FOR EACH ROW EXECUTE FUNCTION guard_native_garment_qc_rework();

CREATE FUNCTION c4_garment_rework_has_original_image(check_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT 1 FROM digital_production_task_events q
  JOIN attachments a ON q.payload->'attachmentIds' ? a.attachment_id::text
   AND a.entity_type='digital_garment_receipt_qc' AND a.entity_id=q.event_id::text
  WHERE q.event_id=check_id AND q.event_kind='garment_receipt_qc' AND q.resource_kind='order'
   AND a.status='ready' AND a.mime_type IN ('image/jpeg','image/png','image/webp'))
$$;

CREATE OR REPLACE FUNCTION guard_rework_submission_requires_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status='draft' AND NEW.status='pending_process_configuration' AND NEW.rework_kind='qc_rework'
  AND NOT c4_garment_rework_has_original_image(NEW.source_garment_qc_event_id)
  AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.entity_type='rework_order' AND a.entity_id=NEW.rework_order_id::text
   AND a.status='ready' AND a.mime_type IN ('image/jpeg','image/png','image/webp')) THEN
  RAISE EXCEPTION 'N01 submission requires at least one ready rework image' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION rework_source_receiving_actual_quantity(target_order_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$
 SELECT CASE
  WHEN orders.source_garment_qc_event_id IS NOT NULL THEN least(orders.rework_quantity,COALESCE(receiving.actual_quantity,0),
   coalesce((SELECT proof.problem_quantity FROM c4_garment_problem(orders.source_garment_qc_event_id,orders.source_receiving_batch_id,false) proof),0))
  WHEN orders.source_receiving_batch_id IS NULL THEN NULL
  ELSE COALESCE(receiving.actual_quantity,0) END
 FROM rework_orders orders
 LEFT JOIN LATERAL (
  SELECT (COALESCE(sum(receipt.actual_quantity),0)+batch.actual_quantity_adjustment)::numeric AS actual_quantity
  FROM receiving_batches batch LEFT JOIN receiving_receipts receipt ON receipt.receiving_batch_id=batch.receiving_batch_id
  WHERE batch.receiving_batch_id=orders.source_receiving_batch_id GROUP BY batch.receiving_batch_id
 ) receiving ON true
 WHERE orders.rework_order_id=target_order_id AND orders.status<>'deleted'
$$;

CREATE OR REPLACE FUNCTION rework_craft_quantity_ceiling(target_order_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN target.source_garment_qc_event_id IS NOT NULL THEN rework_source_receiving_actual_quantity(target_order_id)
   ELSE COALESCE(target.rework_quantity,rework_source_receiving_actual_quantity(target_order_id)) END
 FROM rework_orders target WHERE target.rework_order_id=target_order_id
  AND target.special_process_type='other_craft' AND target.rework_kind='qc_rework'
  AND target.status<>'deleted' AND (target.rework_quantity IS NOT NULL OR EXISTS(
    SELECT 1 FROM receiving_batches batch WHERE batch.receiving_batch_id=target.source_receiving_batch_id
      AND batch.deleted_at IS NULL))
$$;
