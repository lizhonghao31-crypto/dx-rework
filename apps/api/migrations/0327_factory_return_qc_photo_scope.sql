-- Immutable origin of a not-yet-bound craft-return QC attachment.
-- Existing saved inspections still resolve images through their original QC facts.
CREATE TABLE digital_factory_qc_upload_scopes(
 attachment_id uuid PRIMARY KEY REFERENCES attachments(attachment_id) ON DELETE CASCADE,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 preparation_id uuid NOT NULL REFERENCES digital_factory_routes(preparation_id),
 step_ref uuid REFERENCES digital_timeline_craft_steps(step_id),
 return_fact_id uuid NOT NULL REFERENCES digital_factory_facts(fact_id),
 line_id uuid NOT NULL REFERENCES digital_production_po_lines(line_id),
 uploader_id uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
