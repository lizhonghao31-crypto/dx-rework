-- Narrow native cutting prerequisites. No fabric receipts, inventory or
-- finished-goods intake change. Each original PO has its own label stream.
CREATE TABLE digital_development_technical_material_decisions (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),
 material_id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 high_temperature_required boolean,
 basis text NOT NULL CHECK(length(btrim(basis))>0),
 supplier_evidence_ids uuid[] NOT NULL,
 warp_shrink_percent numeric(18,6) CHECK(warp_shrink_percent BETWEEN 0 AND 100),
 weft_shrink_percent numeric(18,6) CHECK(weft_shrink_percent BETWEEN 0 AND 100),
 created_by uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(source_id,round_number,material_id,version)
);
CREATE TABLE digital_bulk_cutting_label_readiness (
 label_id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 production_order_id uuid NOT NULL, line_id uuid NOT NULL,
 basis_hash text NOT NULL CHECK(basis_hash ~ '^[0-9a-f]{64}$'),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000000),
 state text NOT NULL CHECK(state IN ('ready','partial')),
 occurred_at timestamptz NOT NULL,
 note text NOT NULL CHECK(length(btrim(note))>0),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 PRIMARY KEY(label_id,version),
 UNIQUE(production_order_id,line_id,version),
 FOREIGN KEY(production_order_id,line_id) REFERENCES digital_production_po_lines(production_order_id,line_id)
);
CREATE TRIGGER native_technical_material_decisions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON digital_development_technical_material_decisions FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER native_cutting_labels_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON digital_bulk_cutting_label_readiness FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_technical_material_decisions,digital_bulk_cutting_label_readiness FROM PUBLIC;
