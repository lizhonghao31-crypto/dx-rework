-- Allow an intentional new inspection of the same receipt/quantity version.
-- The order is the immutable registration order, not the reported business time.
DROP INDEX public.digital_arrival_quality_quantity_version;
CREATE INDEX digital_arrival_quality_receipt_registration ON public.digital_production_task_events
 (resource_id,(payload->>'receiptId'),recorded_at DESC,event_id DESC)
 WHERE resource_kind='order' AND event_kind='garment_receipt_qc';
