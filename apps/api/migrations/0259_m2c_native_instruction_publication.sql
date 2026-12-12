-- Immutable Release instruction publication and preparation basis, not a readiness fact.
-- No backfill, publication, imported record, or changes to historic migrations.
CREATE TABLE digital_instruction_versions (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL, order_version integer NOT NULL, document jsonb NOT NULL,
 order_snapshot jsonb NOT NULL, source_round integer,
 source_version integer NOT NULL CHECK (source_version>0),
 published_by uuid NOT NULL REFERENCES app_users(id), published_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(production_order_id,version)
);
CREATE TRIGGER digital_instruction_versions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_instruction_versions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
ALTER TABLE digital_instruction_documents
 ADD COLUMN published_version integer CHECK(published_version>0 AND published_version<=version),
 ADD CONSTRAINT digital_instruction_published_snapshot
  FOREIGN KEY (production_order_id,published_version)
  REFERENCES digital_instruction_versions(production_order_id,version)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE digital_instruction_preparation_bases (
 production_order_id uuid NOT NULL,instruction_version integer NOT NULL,
 readiness_revision text NOT NULL,technical_revision text NOT NULL,basis_json jsonb NOT NULL,
 PRIMARY KEY(production_order_id,instruction_version),
 FOREIGN KEY(production_order_id,instruction_version) REFERENCES digital_instruction_versions(production_order_id,version)
);
CREATE TRIGGER digital_instruction_preparation_bases_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON digital_instruction_preparation_bases FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_instruction_versions,digital_instruction_preparation_bases FROM PUBLIC;
