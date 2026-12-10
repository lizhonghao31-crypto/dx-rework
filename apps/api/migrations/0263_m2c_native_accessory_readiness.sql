-- Keep original source handover/investment append rules. Extend the same
-- journal to the whole-order warehouse accessory fact, and adopt Release's
-- separate append-only range for partial paper/marker work.
ALTER TABLE digital_preparation_material_versions
 DROP CONSTRAINT digital_preparation_material_versions_resource_kind_check,
 DROP CONSTRAINT digital_preparation_material_versions_resource_id_fkey,
 DROP CONSTRAINT digital_preparation_material_versions_kind_check,
 ADD CHECK ((resource_kind='source' AND kind IN ('design_handover','material_investment'))
  OR (resource_kind='order' AND kind='accessories_ready' AND resource_id=production_order_id));

CREATE OR REPLACE FUNCTION guard_c2_material_append() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prev digital_preparation_material_versions;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'preparation-material:' || NEW.resource_kind || ':' || NEW.resource_id || ':' || NEW.kind || ':whole', 0));
  IF NEW.resource_kind='source' THEN
    IF NOT EXISTS (
      SELECT 1 FROM digital_production_orders o
      JOIN digital_preparation_rule_adoptions a ON a.resource_kind='order' AND a.resource_id=o.production_order_id
        AND a.creation_event_id=o.creation_event_id AND a.rule_version='production-readiness-20261101'
      JOIN digital_development_first_publications f ON f.source_id=o.source_id
      JOIN digital_development_documents d ON d.source_id=o.source_id
      WHERE o.production_order_id=NEW.production_order_id AND o.source_id=NEW.resource_id AND o.source_round=1
        AND d.status='published' AND d.version=o.source_version
        AND NEW.body #>> '{investmentScopeBasis,sourceDocumentVersion}'=d.version::text
    ) THEN RAISE EXCEPTION 'material evidence needs its adopted order and published source version' USING ERRCODE='23514'; END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM digital_production_orders o
      JOIN digital_instruction_documents d USING(production_order_id)
      JOIN digital_instruction_versions v ON v.production_order_id=o.production_order_id AND v.version=d.published_version
      JOIN digital_instruction_preparation_bases b ON b.production_order_id=v.production_order_id AND b.instruction_version=v.version
      WHERE o.production_order_id=NEW.production_order_id AND d.source_round=o.source_round AND d.source_version=o.source_version
        AND NEW.body->>'instructionVersion'=v.version::text AND NEW.body->>'sourceVersion'=o.source_version::text
        AND NEW.body->>'basis' ~ '^[a-f0-9]{64}$'
    ) THEN RAISE EXCEPTION 'accessories need the order and its published instruction basis' USING ERRCODE='23514'; END IF;
  END IF;
  SELECT * INTO prev FROM digital_preparation_material_versions
  WHERE resource_kind=NEW.resource_kind AND resource_id=NEW.resource_id AND kind=NEW.kind AND scope_ref='whole'
  ORDER BY version DESC LIMIT 1;
  IF NEW.version<>COALESCE(prev.version,0)+1 OR (prev.record_id IS NOT NULL AND prev.record_id<>NEW.record_id)
  THEN RAISE EXCEPTION 'material evidence must append the same record' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE TABLE digital_bulk_work_ranges (
 range_id uuid PRIMARY KEY,preparation_id uuid NOT NULL REFERENCES digital_bulk_preparations(preparation_id),
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),kind text NOT NULL CHECK(kind IN ('纸样完成','唛架完成')),
 version integer NOT NULL CHECK(version>0),line_ids uuid[] NOT NULL CHECK(cardinality(line_ids)>0),
 complete boolean NOT NULL,pending_material_ids uuid[] NOT NULL,
 note text NOT NULL,evidence_ids uuid[] NOT NULL DEFAULT '{}',basis_json jsonb NOT NULL,actor_id uuid NOT NULL REFERENCES app_users(id),
 occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(preparation_id,kind,version),CHECK(NOT complete OR cardinality(pending_material_ids)=0)
);
CREATE TRIGGER native_bulk_ranges_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_bulk_work_ranges
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_bulk_work_ranges FROM PUBLIC;
