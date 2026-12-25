-- Requests and decisions authorize purchasing. Actual purchases remain in the
-- original preparation ledger, with their existing receipt and correction keys.
CREATE TABLE digital_advance_requests (
 request_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 revision integer NOT NULL CHECK (revision > 0),
 submitted_by uuid NOT NULL REFERENCES app_users(id),
 submitted_at timestamptz NOT NULL,
 snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
 UNIQUE(source_id,revision)
);
CREATE TABLE digital_advance_decisions (
 request_id uuid PRIMARY KEY REFERENCES digital_advance_requests(request_id),
 decided_by uuid NOT NULL REFERENCES app_users(id),
 decided_at timestamptz NOT NULL,
 return_reason text CHECK (return_reason IS NULL OR length(trim(return_reason)) BETWEEN 1 AND 500)
);
CREATE TRIGGER digital_advance_requests_immutable BEFORE UPDATE OR DELETE ON digital_advance_requests
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_advance_decisions_immutable BEFORE UPDATE OR DELETE ON digital_advance_decisions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
