-- First-round native material check and assignment structures. No identities or data copied.
-- Clerk facts are separate from designer documents; historical checks are untouched.
CREATE TABLE digital_development_material_verifications (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number=1),
 version integer NOT NULL CHECK(version>0),
 document_version integer NOT NULL CHECK(document_version>0),
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 entries jsonb NOT NULL CHECK(jsonb_typeof(entries)='array'),
 applied_entries jsonb CHECK(applied_entries IS NULL OR jsonb_typeof(applied_entries)='array'),
 draft_note text NOT NULL DEFAULT '',
 draft_result text NOT NULL DEFAULT '通过' CHECK(draft_result IN ('通过','缺项退回')),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(source_id,round_number)
);
CREATE TRIGGER digital_development_material_verifications_no_delete
 BEFORE DELETE ON digital_development_material_verifications
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
ALTER TABLE digital_development_material_verifications ADD COLUMN draft_return_issues jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(draft_return_issues)='array');
CREATE TABLE digital_development_execution_facts (
 fact_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 kind text NOT NULL CHECK(kind IN ('核配通过')),
 payload jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 sequence bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX digital_development_execution_history ON digital_development_execution_facts(source_id,sequence);
CREATE UNIQUE INDEX digital_development_one_work_fact ON digital_development_execution_facts(task_id,kind) WHERE kind IN ('核配通过','缺项退回','纸样完成','裁板完成');
CREATE TRIGGER digital_development_execution_history_immutable BEFORE UPDATE OR DELETE ON digital_development_execution_facts
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- Current-round plans are separate from immutable task/work/payroll history.
-- No historical plan, assignee, timestamp or wage is backfilled.
CREATE TABLE digital_development_round_arrangements (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number=1),
 document_version integer NOT NULL CHECK(document_version>0),
 version integer NOT NULL CHECK(version>0),
 entries jsonb NOT NULL CHECK(jsonb_typeof(entries)='object'),
 manager_id uuid REFERENCES app_users(id),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(source_id,round_number)
);
CREATE TRIGGER digital_development_round_arrangements_no_delete
 BEFORE DELETE ON digital_development_round_arrangements
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TABLE digital_production_task_dependencies (
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 predecessor_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 PRIMARY KEY(task_id,predecessor_id), CHECK(task_id<>predecessor_id)
);
CREATE TABLE digital_development_fixed_cutting (
 version integer PRIMARY KEY CHECK(version>0),
 worker_id uuid NOT NULL REFERENCES app_users(id),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reason text NOT NULL CHECK(length(btrim(reason))>0)
);
CREATE TRIGGER digital_first_fixed_cutter_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_fixed_cutting
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_first_verification_no_truncate BEFORE TRUNCATE ON digital_development_material_verifications
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_material_verifications,digital_development_execution_facts,
 digital_development_round_arrangements,digital_production_task_dependencies,digital_development_fixed_cutting FROM PUBLIC;
