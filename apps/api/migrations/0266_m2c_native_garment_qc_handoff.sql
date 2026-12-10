-- Only the existing order-level QC lead and the Release arrival inspection
-- fact. No in-factory supervision, production grants or historical facts.
CREATE TABLE digital_qc_supervision_settings (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL CHECK(version>0),
 quality_lead_id uuid REFERENCES app_users(id),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 audit_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 PRIMARY KEY(production_order_id,version)
);
CREATE TRIGGER digital_qc_supervision_history BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_qc_supervision_settings
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- Keep the exact source FK and shape of development events. Only the one
-- named, order-scoped arrival fact can use the new order FK.
ALTER TABLE digital_production_task_events
 DROP CONSTRAINT first_development_task_event_scope,
 DROP CONSTRAINT digital_production_task_events_resource_id_fkey,
 ADD COLUMN native_source_ref uuid GENERATED ALWAYS AS (CASE WHEN resource_kind='source' THEN resource_id END) STORED REFERENCES digital_production_sources(source_id),
 ADD COLUMN native_order_ref uuid GENERATED ALWAYS AS (CASE WHEN resource_kind='order' THEN resource_id END) STORED REFERENCES digital_production_orders(production_order_id),
 ADD CONSTRAINT native_task_event_scope CHECK (
   resource_kind IS NOT NULL AND resource_id IS NOT NULL AND
   ((resource_kind='source' AND task_id IS NOT NULL AND event_kind<>'garment_receipt_qc')
    OR (resource_kind='order' AND event_kind='garment_receipt_qc' AND task_id IS NULL AND corrects_event_id IS NULL
      AND occurred_at IS NOT NULL AND time_quality IN ('现场登记','补报未核实')
      AND jsonb_typeof(payload->'receiptId') IS NOT DISTINCT FROM 'string'
      AND jsonb_typeof(payload->'quantityVersion') IS NOT DISTINCT FROM 'string'))
 );
CREATE UNIQUE INDEX digital_arrival_quality_quantity_version ON digital_production_task_events
 (resource_id,(payload->>'receiptId'),(payload->>'quantityVersion'))
 WHERE resource_kind='order' AND event_kind='garment_receipt_qc';
