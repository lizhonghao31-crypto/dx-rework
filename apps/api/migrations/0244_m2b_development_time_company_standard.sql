-- Native company standard source used by the read-only first development preflight.
-- No initial values, role changes, backfill, company setting routes or plan freeze.
CREATE TABLE digital_order_time_standards (
 standard_id uuid PRIMARY KEY,
 version integer NOT NULL UNIQUE CHECK(version>0),
 standard_json jsonb NOT NULL CHECK(jsonb_typeof(standard_json)='object'),
 source_standard_id uuid REFERENCES digital_order_time_standards(standard_id),
 source_reference text,
 created_by uuid NOT NULL REFERENCES app_users(id),
 request_key text NOT NULL UNIQUE CHECK(length(request_key) BETWEEN 1 AND 200),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER digital_order_time_standard_immutable BEFORE UPDATE OR DELETE ON digital_order_time_standards
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_order_time_standard_no_truncate BEFORE TRUNCATE ON digital_order_time_standards
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_order_time_standards FROM PUBLIC;
