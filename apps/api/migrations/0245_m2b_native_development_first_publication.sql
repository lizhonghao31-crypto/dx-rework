-- Source-only part of native first publish. No user role bindings or live settings.
CREATE TABLE digital_order_number_settings (
  version integer PRIMARY KEY CHECK (version > 0),
  values_json jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER digital_order_number_settings_immutable BEFORE UPDATE OR DELETE ON digital_order_number_settings
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_order_number_series (
  prefix text PRIMARY KEY,
  components jsonb NOT NULL,
  last_number bigint NOT NULL CHECK (last_number > 0)
);

CREATE FUNCTION guard_digital_order_number_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF TG_TABLE_NAME='digital_order_number_claims' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME='digital_order_number_series'
       AND (to_jsonb(NEW)-'last_number')=(to_jsonb(OLD)-'last_number')
       AND (to_jsonb(NEW)->>'last_number')::bigint=(to_jsonb(OLD)->>'last_number')::bigint+1 THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'order number history is immutable' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER digital_order_number_series_guard BEFORE UPDATE OR DELETE ON digital_order_number_series
 FOR EACH ROW EXECUTE FUNCTION guard_digital_order_number_history();
CREATE TRIGGER digital_order_number_settings_no_truncate BEFORE TRUNCATE ON digital_order_number_settings
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_order_number_series_no_truncate BEFORE TRUNCATE ON digital_order_number_series
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- The original role identity and its in-app task permission. No grants to
-- people, changes to old roles, tools or whole-module permissions.
ALTER TABLE business_roles DISABLE TRIGGER business_roles_no_insert;
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
INSERT INTO business_roles(role_code,display_name,description) VALUES
 ('development_clerk','开发文员','数字生产核配、日常任务改派、交接及洗水登记；不授予预算、工资或大货QC权限');
INSERT INTO role_capabilities(role_code,capability) VALUES ('development_clerk','todo:view');
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
ALTER TABLE business_roles ENABLE TRIGGER business_roles_no_insert;

CREATE TABLE digital_production_task_conditions (
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 condition_key text NOT NULL, stage text NOT NULL DEFAULT 'activation' CHECK(stage IN ('activation','completion')), satisfied boolean NOT NULL DEFAULT false, occurred_at timestamptz,
 PRIMARY KEY(task_id,condition_key)
);
CREATE TABLE digital_production_task_events (
 event_id uuid PRIMARY KEY, task_id uuid REFERENCES digital_production_tasks(task_id),
 resource_kind text CHECK(resource_kind IN ('order','source')), resource_id uuid,
 event_kind text NOT NULL, actor_id uuid NOT NULL REFERENCES app_users(id),
 occurred_at timestamptz, recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 time_quality text NOT NULL CHECK(time_quality IN ('现场登记','补报未核实','已核实','缺失')),
 corrects_event_id uuid REFERENCES digital_production_task_events(event_id), payload jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX digital_task_events_task_idx ON digital_production_task_events(task_id,recorded_at,event_id);
CREATE TABLE digital_production_event_intents (
 event_id uuid PRIMARY KEY REFERENCES digital_production_task_events(event_id),
 task_id uuid REFERENCES digital_production_tasks(task_id),
 event_kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 notification_policy text NOT NULL DEFAULT 'IN_APP_ONLY' CHECK(notification_policy='IN_APP_ONLY')
);
ALTER TABLE digital_production_task_events ADD CONSTRAINT first_development_task_event_scope
 CHECK (resource_kind='source' AND resource_id IS NOT NULL AND task_id IS NOT NULL);
ALTER TABLE digital_production_task_events ADD FOREIGN KEY(resource_id) REFERENCES digital_production_sources(source_id);
CREATE TRIGGER digital_task_event_history BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_production_task_events
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_event_intent_history BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_production_event_intents
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- Native source-shaped quote basis, not a confirmation or permission.
CREATE TABLE digital_quotation_documents (
 quote_id uuid PRIMARY KEY, source_id uuid NOT NULL UNIQUE REFERENCES digital_development_first_publications(source_id),
 production_order_id uuid CHECK(production_order_id IS NULL),
 version integer NOT NULL CHECK(version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 assignments jsonb NOT NULL CHECK(jsonb_typeof(assignments)='array'),
 consumption_sources jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(consumption_sources)='object'),
 price_sources jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(price_sources)='object'),
 confirmed_version integer CHECK(confirmed_version IS NULL),
 assembly jsonb NOT NULL CHECK(jsonb_typeof(assembly)='object'),
 updated_by uuid NOT NULL REFERENCES app_users(id), updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER digital_first_development_quote_basis_retained BEFORE DELETE OR TRUNCATE ON digital_quotation_documents
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_order_time_subjects (
 resource_kind text NOT NULL CHECK(resource_kind='source'),
 source_id uuid PRIMARY KEY REFERENCES digital_development_first_publications(source_id),
 production_order_id uuid CHECK(production_order_id IS NULL),
 effective boolean NOT NULL CHECK(effective),
 created_business_time jsonb NOT NULL CHECK(jsonb_typeof(created_business_time)='object'),
 creation_event_ref text NOT NULL UNIQUE,
 production_route jsonb CHECK(production_route IS NULL),
 created_by uuid NOT NULL REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER digital_order_time_subject_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_order_time_subjects
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- Original source-shaped initial adoption. Publication and a separately
-- recorded activation event must already be present in the same transaction.
CREATE TABLE digital_order_time_plan_versions (
 plan_version_id uuid PRIMARY KEY, resource_kind text NOT NULL CHECK(resource_kind='source'),
 source_id uuid NOT NULL UNIQUE REFERENCES digital_development_first_publications(source_id),
 production_order_id uuid CHECK(production_order_id IS NULL),
 revision integer NOT NULL CHECK(revision=1),
 input_snapshot jsonb NOT NULL CHECK((input_snapshot->>'version'='order-time-input-v1') IS TRUE),
 fixed_targets jsonb NOT NULL CHECK(jsonb_typeof(fixed_targets)='object'),
 identity_hash text NOT NULL CHECK(identity_hash ~ '^[0-9a-f]{64}$'),
 change_kind text NOT NULL CHECK(change_kind='initial'),
 source_event_ref text NOT NULL UNIQUE, activation_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 request_key text NOT NULL UNIQUE CHECK(length(request_key) BETWEEN 1 AND 200),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(source_event_ref='audit_events:'||activation_event_id)
);
CREATE TRIGGER digital_order_time_plan_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_order_time_plan_versions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE FUNCTION require_first_development_commercial_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(
   SELECT 1 FROM digital_development_documents d
    JOIN digital_quotation_documents q USING(source_id)
    JOIN digital_order_time_plan_versions p USING(source_id)
    JOIN audit_events a ON a.id=p.activation_event_id
    JOIN digital_order_time_subjects subject USING(source_id)
    JOIN digital_production_tasks t ON t.task_id=d.task_id AND t.node_key='development_materials'
   WHERE d.source_id=NEW.source_id AND q.assembly->>'roundNumber'='1'
    AND q.assembly->>'sourceVersion'=d.version::text AND a.action='order_time_activated'
    AND a.entity_id=NEW.source_id::text AND t.route_version=1 AND t.state='ready'
    AND t.entered_at=(NEW.business_time->>'now')::timestamptz AND p.business_time=NEW.business_time
    AND subject.created_business_time=NEW.business_time AND subject.creation_event_ref='audit_events:'||NEW.event_id
 ) THEN RAISE EXCEPTION 'native first development must commit quote, clock and original clerk task' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER digital_first_development_commercial_time
 AFTER INSERT ON digital_development_first_publications DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION require_first_development_commercial_time();
REVOKE ALL ON digital_order_number_settings,digital_order_number_series,digital_quotation_documents,
 digital_order_time_plan_versions,digital_order_time_subjects,digital_production_task_events,digital_production_event_intents,digital_production_task_conditions FROM PUBLIC;
