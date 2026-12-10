-- Original-source design handover and actual investment. No receipt or quality
-- facts, historical backfill, imported samples or role changes.
CREATE TABLE digital_preparation_material_versions (
  record_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
  resource_kind text NOT NULL CHECK (resource_kind = 'source'),
  resource_id uuid NOT NULL REFERENCES digital_development_first_publications(source_id),
  kind text NOT NULL CHECK (kind IN ('design_handover', 'material_investment')),
  scope_ref text NOT NULL CHECK (scope_ref = 'whole'),
  state text NOT NULL CHECK (state IN ('ready', 'partial')),
  occurred_at timestamptz NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  actor_id uuid NOT NULL REFERENCES app_users(id),
  recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (record_id, version),
  UNIQUE (resource_kind, resource_id, kind, scope_ref, version)
);

CREATE FUNCTION guard_c2_material_append() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prev digital_preparation_material_versions;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'preparation-material:source:' || NEW.resource_id || ':' || NEW.kind || ':whole', 0));

  IF NOT EXISTS (
    SELECT 1
    FROM digital_production_orders o
    JOIN digital_preparation_rule_adoptions a
      ON a.resource_kind = 'order' AND a.resource_id = o.production_order_id
     AND a.creation_event_id = o.creation_event_id
     AND a.rule_version = 'production-readiness-20261101'
    JOIN digital_development_documents d ON d.source_id = o.source_id
    WHERE o.production_order_id = NEW.production_order_id
      AND o.source_id = NEW.resource_id AND o.source_round = 1
      AND d.status = 'published' AND d.version = o.source_version
      AND NEW.body #>> '{investmentScopeBasis,sourceDocumentVersion}' = d.version::text
  ) THEN
    RAISE EXCEPTION 'material evidence needs its adopted order and published source version'
      USING ERRCODE = '23514';
  END IF;

  SELECT * INTO prev FROM digital_preparation_material_versions
  WHERE resource_id = NEW.resource_id AND kind = NEW.kind AND scope_ref = 'whole'
  ORDER BY version DESC LIMIT 1;

  IF NEW.version <> COALESCE(prev.version, 0) + 1
     OR (prev.record_id IS NOT NULL AND prev.record_id <> NEW.record_id) THEN
    RAISE EXCEPTION 'material evidence must append the same record'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER c2_material_append BEFORE INSERT
  ON digital_preparation_material_versions FOR EACH ROW
  EXECUTE FUNCTION guard_c2_material_append();

CREATE TRIGGER c2_material_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
  ON digital_preparation_material_versions FOR EACH STATEMENT
  EXECUTE FUNCTION guard_production_order_root_immutable();

REVOKE ALL ON digital_preparation_material_versions FROM PUBLIC;

-- Append only native formal-order facts. No legacy receipt, instruction or cut
-- is rewritten or advanced by accepting one of these facts.
CREATE TABLE digital_preparation_responsibilities (
  production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
  version integer NOT NULL CHECK (version > 0),
  warehouse_worker_id uuid REFERENCES app_users(id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  actor_id uuid NOT NULL REFERENCES app_users(id),
  recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (production_order_id, version)
);

CREATE TABLE digital_warehouse_fabric_receipts (
  receipt_id uuid PRIMARY KEY,
  production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
  investment_id uuid NOT NULL,
  investment_version integer NOT NULL,
  material_id uuid NOT NULL,
  line_id uuid,
  scope_fingerprint text NOT NULL CHECK (scope_fingerprint ~ '^[a-f0-9]{64}$'),
  version integer NOT NULL CHECK (version > 0),
  quantity numeric NOT NULL CHECK (quantity > 0 AND quantity <= 10000000),
  unit text NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 20),
  occurred_at timestamptz NOT NULL,
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 1000),
  actor_id uuid NOT NULL REFERENCES app_users(id),
  recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (investment_id, investment_version) REFERENCES digital_preparation_material_versions(record_id, version),
  FOREIGN KEY (production_order_id, line_id) REFERENCES digital_production_po_lines(production_order_id, line_id),
  UNIQUE NULLS NOT DISTINCT (production_order_id, investment_id, material_id, line_id, scope_fingerprint, version)
);

CREATE TABLE digital_bulk_fabric_reports (
  report_id uuid PRIMARY KEY,
  production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
  version integer NOT NULL CHECK (version > 0),
  basis_revision text NOT NULL CHECK (basis_revision ~ '^[a-f0-9]{64}$'),
  receipt_batches jsonb NOT NULL CHECK (jsonb_typeof(receipt_batches) = 'array' AND jsonb_array_length(receipt_batches) > 0),
  inspected_at timestamptz NOT NULL,
  result text NOT NULL CHECK (result IN ('合格', '不合格')),
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 1000),
  actor_id uuid NOT NULL REFERENCES app_users(id),
  recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (production_order_id, version)
);

CREATE TRIGGER c2_warehouse_responsibility_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
  ON digital_preparation_responsibilities FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER c2_warehouse_fabric_receipt_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
  ON digital_warehouse_fabric_receipts FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER c2_bulk_fabric_report_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
  ON digital_bulk_fabric_reports FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_preparation_responsibilities, digital_warehouse_fabric_receipts, digital_bulk_fabric_reports FROM PUBLIC;
