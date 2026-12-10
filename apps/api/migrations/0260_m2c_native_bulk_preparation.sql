-- Add only the native order-scoped preparation and cutting handoff. The old
-- source task routes, formal publication and physical cutting writers are unchanged.
ALTER TABLE digital_production_task_access
 DROP CONSTRAINT digital_production_task_access_production_order_id_check,
 DROP CONSTRAINT digital_production_task_access_task_kind_check,
 DROP CONSTRAINT digital_production_task_access_check,
 ADD FOREIGN KEY(production_order_id,source_id) REFERENCES digital_production_orders(production_order_id,source_id),
 ADD CONSTRAINT digital_production_task_access_order_scope CHECK (
   (production_order_id IS NOT NULL)=(task_kind IN ('bulk_pattern','bulk_cutting'))),
 ADD CONSTRAINT digital_production_task_access_check CHECK(
   (task_kind='development_materials' AND required_role='development_clerk') OR
   (task_kind IN ('development_pattern','development_cutting','development_size_review','development_sewing','bulk_pattern') AND required_role='pattern_room_worker') OR
   (task_kind='development_tail_check' AND required_role='pattern_room_tail_inspector') OR
   (task_kind='development_confirmation' AND required_role='sample_designer') OR
   (task_kind='bulk_cutting' AND required_role='cutting_worker'));
ALTER TABLE digital_production_tasks DROP CONSTRAINT digital_production_tasks_route_version_check,
 ADD CONSTRAINT digital_production_tasks_route_version_check CHECK (
   route_version=1 OR (node_key IN ('bulk_pattern','bulk_cutting') AND route_version>0 AND route_version IS NOT NULL));

CREATE TABLE digital_bulk_preparations (
 preparation_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL, instruction_version integer NOT NULL,
 source_id uuid NOT NULL, source_round integer NOT NULL CHECK(source_round>0),
 preshrink text NOT NULL CHECK(preshrink IN ('需要预缩','无需预缩')),
 created_by uuid NOT NULL REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(production_order_id,instruction_version) REFERENCES digital_instruction_versions(production_order_id,version),
 FOREIGN KEY(production_order_id,source_id) REFERENCES digital_production_orders(production_order_id,source_id),
 UNIQUE(production_order_id,instruction_version,source_round)
);
CREATE TABLE digital_bulk_dispatch (
 preparation_id uuid PRIMARY KEY REFERENCES digital_bulk_preparations(preparation_id),
 version integer NOT NULL CHECK(version>0),
 pattern_worker_id uuid NOT NULL REFERENCES app_users(id), cutting_worker_id uuid REFERENCES app_users(id),
 changed_by uuid NOT NULL REFERENCES app_users(id), changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE digital_bulk_preparation_facts (
 fact_id uuid PRIMARY KEY, preparation_id uuid NOT NULL REFERENCES digital_bulk_preparations(preparation_id),
 kind text NOT NULL CHECK(kind IN ('纸样派交','纸样完成','唛架完成','无需预缩','裁床派发')),
 task_id uuid REFERENCES digital_production_tasks(task_id), actor_id uuid NOT NULL REFERENCES app_users(id),
 payload jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(payload)='object'),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(preparation_id,kind),
 CHECK ((kind='无需预缩')=(task_id IS NULL))
);
CREATE TRIGGER native_bulk_preparation_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_bulk_preparations
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER native_bulk_facts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_bulk_preparation_facts
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_bulk_preparations,digital_bulk_dispatch,digital_bulk_preparation_facts FROM PUBLIC;
