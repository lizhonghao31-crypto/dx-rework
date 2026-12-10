-- Native development sample fixed cutting, sewing, and original tail handoff.
ALTER TABLE digital_development_execution_facts
 DROP CONSTRAINT digital_development_execution_facts_kind_check,
 ADD CONSTRAINT digital_development_execution_facts_kind_check CHECK(kind IN ('核配通过','纸样完成','裁板完成'));
-- Narrow native first-round sewing evidence and a dormant tail-check role.
-- No role assignments to users, no history, wage or bulk-cutting data writes.
ALTER TABLE digital_development_upload_purposes
 DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(purpose IN ('纸样成果','车板成果'));
ALTER TABLE digital_production_task_access
 DROP CONSTRAINT digital_production_task_access_task_kind_check,
 DROP CONSTRAINT digital_production_task_access_check,
 ADD CONSTRAINT digital_production_task_access_task_kind_check CHECK(task_kind IN
   ('development_materials','development_pattern','development_cutting','development_sewing','development_tail_check')),
 ADD CONSTRAINT digital_production_task_access_check CHECK(
   (task_kind='development_materials' AND required_role='development_clerk') OR
   (task_kind IN ('development_pattern','development_cutting','development_sewing') AND required_role='pattern_room_worker') OR
   (task_kind='development_tail_check' AND required_role='pattern_room_tail_inspector'));

ALTER TABLE business_roles DISABLE TRIGGER business_roles_no_insert;
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
INSERT INTO business_roles(role_code,display_name,description) VALUES
 ('pattern_room_tail_inspector','板房尾查','指定样板尾查任务；不授予大货QC或旧返工整查权限');
INSERT INTO role_capabilities(role_code,capability) VALUES
 ('pattern_room_tail_inspector','todo:view'),('pattern_room_tail_inspector','tools:user');
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
ALTER TABLE business_roles ENABLE TRIGGER business_roles_no_insert;

CREATE TABLE digital_development_route_facts (
 fact_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 route_version integer NOT NULL CHECK(route_version=1),
 kind text NOT NULL CHECK(kind IN ('车板完成')),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 sequence bigint GENERATED ALWAYS AS IDENTITY,
 UNIQUE(task_id,kind)
);
CREATE INDEX digital_development_route_history ON digital_development_route_facts(source_id,sequence);
CREATE TRIGGER digital_development_route_history_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_route_facts
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_route_facts FROM PUBLIC;
