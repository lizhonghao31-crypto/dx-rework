-- A batch may have several receipts (even for the same note). Do not
-- manufacture a receipt identity for an old whole-batch order.
ALTER TABLE rework_orders ADD COLUMN source_receipt_id uuid REFERENCES receiving_receipts(receipt_id),
 ADD CONSTRAINT rework_receipt_requires_batch CHECK(source_receipt_id IS NULL OR source_receiving_batch_id IS NOT NULL);

CREATE FUNCTION rework_receipt_identity(work rework_orders)
RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT coalesce(($1).source_receipt_id,(
   SELECT r.receipt_id FROM digital_production_task_events e
   JOIN receiving_receipts r ON r.receipt_id::text=e.payload->>'receiptId'
   WHERE e.event_id=($1).source_garment_qc_event_id AND e.event_kind='garment_receipt_qc'
     AND r.receiving_batch_id=($1).source_receiving_batch_id
 ));
$$;

-- The API, process quantities and the database guards must use the same
-- source as the order detail. Keep the old batch adjustment only for work
-- without a receipt identity. Never charge a sibling receipt's correction.
CREATE OR REPLACE FUNCTION rework_source_receiving_actual_quantity(target_order_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN w.source_receiving_batch_id IS NULL THEN NULL
    WHEN source.id IS NULL THEN coalesce((
      SELECT coalesce(sum(r.actual_quantity),0)+b.actual_quantity_adjustment
      FROM receiving_batches b LEFT JOIN receiving_receipts r USING(receiving_batch_id)
      WHERE b.receiving_batch_id=w.source_receiving_batch_id
      GROUP BY b.receiving_batch_id
    ),0)
    ELSE coalesce((
      SELECT coalesce(c.actual_quantity,r.actual_quantity)
      FROM receiving_receipts r
      LEFT JOIN LATERAL (
        SELECT actual_quantity FROM receiving_receipt_corrections
        WHERE receipt_id=r.receipt_id ORDER BY created_at DESC,correction_id DESC LIMIT 1
      ) c ON true
      WHERE r.receipt_id=source.id AND r.receiving_batch_id=w.source_receiving_batch_id
    ),0)
  END::numeric
  FROM rework_orders w CROSS JOIN LATERAL (SELECT rework_receipt_identity(w) id) source
  WHERE w.rework_order_id=target_order_id AND w.status<>'deleted'
$$;

DROP INDEX rework_orders_active_receiving_batch_idx;
CREATE UNIQUE INDEX rework_orders_active_receiving_batch_idx ON rework_orders(source_receiving_batch_id)
 WHERE source_receiving_batch_id IS NOT NULL AND source_receipt_id IS NULL
 AND status NOT IN ('completed','cancelled','deleted');
CREATE UNIQUE INDEX rework_orders_active_receipt_idx ON rework_orders(source_receipt_id)
 WHERE source_receipt_id IS NOT NULL AND status NOT IN ('cancelled','deleted');
CREATE TRIGGER rework_receipt_binding_immutable BEFORE UPDATE OF source_receipt_id ON rework_orders
 FOR EACH ROW WHEN (OLD.source_receipt_id IS DISTINCT FROM NEW.source_receipt_id)
 EXECUTE FUNCTION reject_operation_event_mutation();

-- Preserve the original batch/style lock for all entry paths. An old order
-- without an exact source still reserves its whole batch.
CREATE OR REPLACE FUNCTION bind_rework_receiving_batch_on_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 batch_style text;
BEGIN
 IF NEW.source_receiving_batch_id IS NOT NULL THEN
   SELECT style_no INTO batch_style FROM receiving_batches
     WHERE receiving_batch_id=NEW.source_receiving_batch_id;
   IF batch_style IS NULL THEN
     RAISE EXCEPTION 'source receiving batch does not exist' USING ERRCODE='23503';
   END IF;
   PERFORM pg_advisory_xact_lock(hashtext(upper(btrim(batch_style))));
   IF NEW.style_no IS NULL OR upper(btrim(NEW.style_no))<>upper(btrim(batch_style)) THEN
     RAISE EXCEPTION 'source receiving batch style mismatch' USING ERRCODE='23514';
   END IF;
   IF NEW.source_receipt_id IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM receiving_receipts r WHERE r.receipt_id=NEW.source_receipt_id
       AND r.receiving_batch_id=NEW.source_receiving_batch_id
       AND (NEW.rework_kind='inhouse_finishing' OR EXISTS (
        SELECT 1 FROM digital_production_task_events e WHERE e.event_id=NEW.source_garment_qc_event_id
          AND e.event_kind='garment_receipt_qc' AND e.payload->>'receiptId'=r.receipt_id::text
       ))
   ) THEN RAISE EXCEPTION 'source receipt mismatch' USING ERRCODE='23514'; END IF;
   IF EXISTS (SELECT 1 FROM rework_orders w
     WHERE w.source_receiving_batch_id=NEW.source_receiving_batch_id AND w.status NOT IN ('cancelled','deleted')
       AND (NEW.source_receipt_id IS NULL OR rework_receipt_identity(w) IS NULL OR rework_receipt_identity(w)=NEW.source_receipt_id)
   ) THEN RAISE EXCEPTION 'source receiving batch already has active rework' USING ERRCODE='55000'; END IF;
  ELSIF NEW.style_no IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(upper(btrim(NEW.style_no))));

    SELECT batch.receiving_batch_id
    INTO NEW.source_receiving_batch_id
    FROM receiving_batches batch
    WHERE upper(btrim(batch.style_no))=upper(btrim(NEW.style_no))
      AND NOT EXISTS (
        SELECT 1
        FROM rework_orders completed_order
        WHERE completed_order.source_receiving_batch_id=batch.receiving_batch_id
          AND completed_order.status='completed'
      )
    ORDER BY batch.created_at DESC,batch.receiving_batch_id DESC
    LIMIT 1;

    IF NEW.source_receiving_batch_id IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM rework_orders active_order
         WHERE active_order.source_receiving_batch_id=NEW.source_receiving_batch_id
           AND active_order.status NOT IN ('completed','cancelled','deleted')
       )
    THEN
      RAISE EXCEPTION 'source receiving batch already has active rework'
        USING ERRCODE='55000';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
