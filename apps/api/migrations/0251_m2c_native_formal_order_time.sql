-- Separate formal conversion plan. The source's already adopted clock and
-- development requests are left unchanged; no migration directly enrolls an order.
CREATE TABLE digital_formal_order_standards (
 standard_id uuid PRIMARY KEY,version integer NOT NULL UNIQUE CHECK(version>0),
 nodes jsonb NOT NULL CHECK(jsonb_typeof(nodes)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 300)
);
CREATE TABLE digital_formal_order_time_requests (
 request_id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES digital_development_first_publications(source_id),
 requested_by uuid NOT NULL REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 state text NOT NULL CHECK(state IN ('pending','applied','withdrawn')),
 version integer NOT NULL DEFAULT 1 CHECK(version IN (1,2)),
 command jsonb NOT NULL CHECK(jsonb_typeof(command)='object'),submitted_check jsonb NOT NULL CHECK(jsonb_typeof(submitted_check)='object'),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 applied_order_id uuid UNIQUE REFERENCES digital_production_orders(production_order_id),
 action_by uuid REFERENCES app_users(id),action_at timestamptz,
 CHECK((state='pending')=(version=1)),
 CHECK((state='applied')=(applied_order_id IS NOT NULL)),
 CHECK((state='pending')=(action_by IS NULL AND action_at IS NULL))
);
CREATE UNIQUE INDEX digital_formal_order_time_one_pending ON digital_formal_order_time_requests(source_id) WHERE state='pending';
CREATE TABLE digital_formal_order_time_plans (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 source_plan_id uuid NOT NULL REFERENCES digital_order_time_plan_versions(plan_version_id),
 standard_id uuid NOT NULL REFERENCES digital_formal_order_standards(standard_id),
 request_id uuid UNIQUE REFERENCES digital_formal_order_time_requests(request_id),
 activation_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object' AND (plan->>'version'='formal-order-time-v1') IS TRUE)
);
CREATE TRIGGER digital_formal_order_standard_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_formal_order_standards
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_formal_order_plan_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_formal_order_time_plans
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE FUNCTION guard_formal_order_time_request_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.state='pending' AND NEW.state IN ('applied','withdrawn') AND NEW.version=2
    AND (to_jsonb(OLD)-ARRAY['state','version','applied_order_id','action_by','action_at'])=
        (to_jsonb(NEW)-ARRAY['state','version','applied_order_id','action_by','action_at'])
 THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'formal order time request history is immutable' USING ERRCODE='55000';
END $$;
CREATE TRIGGER digital_formal_order_request_history BEFORE UPDATE OR DELETE ON digital_formal_order_time_requests
 FOR EACH ROW EXECUTE FUNCTION guard_formal_order_time_request_history();
CREATE TRIGGER digital_formal_order_request_no_truncate BEFORE TRUNCATE ON digital_formal_order_time_requests
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE FUNCTION require_formal_order_time_and_source_quote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM digital_formal_order_time_plans p
   JOIN digital_order_time_plan_versions s ON s.plan_version_id=p.source_plan_id AND s.source_id=NEW.source_id
   JOIN audit_events a ON a.id=p.activation_event_id AND a.entity_id=NEW.production_order_id::text
   JOIN digital_quotation_documents q ON q.production_order_id=NEW.production_order_id AND q.source_id=NEW.source_id
   WHERE p.production_order_id=NEW.production_order_id AND a.action='digital_formal_order_time_activated'
  AND (p.request_id IS NULL OR EXISTS(SELECT 1 FROM digital_formal_order_time_requests r
   WHERE r.request_id=p.request_id AND r.source_id=NEW.source_id AND r.applied_order_id=NEW.production_order_id AND r.state='applied')))
 THEN RAISE EXCEPTION 'formal order requires committed native time and the original quotation' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER digital_formal_order_time_required AFTER INSERT ON digital_production_orders
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_formal_order_time_and_source_quote();
REVOKE ALL ON digital_formal_order_standards,digital_formal_order_time_requests,digital_formal_order_time_plans FROM PUBLIC;
