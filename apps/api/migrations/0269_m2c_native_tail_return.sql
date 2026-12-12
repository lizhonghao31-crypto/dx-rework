-- Append evidence for an admitted development tail return; no historical reclassification.
ALTER TABLE digital_production_task_access DROP CONSTRAINT digital_production_task_access_check,
 ADD CONSTRAINT digital_production_task_access_check CHECK(
  (task_kind='development_materials' AND required_role='development_clerk') OR
  (task_kind IN ('development_pattern','development_cutting','development_size_review','development_sewing','bulk_pattern','development_patch') AND required_role='pattern_room_worker') OR
  (task_kind IN ('development_tail_check','development_patch_tail_check') AND required_role='pattern_room_tail_inspector') OR
  (task_kind='development_confirmation' AND required_role='sample_designer') OR
  (task_kind='bulk_cutting' AND required_role='cutting_worker') OR
  (task_kind='warehouse_preshrink' AND required_role='warehouse_receiver'));
ALTER TABLE digital_production_tasks DROP CONSTRAINT digital_production_tasks_route_version_check,
 ADD CONSTRAINT digital_production_tasks_route_version_check CHECK(
  route_version=1 OR (node_key IN ('bulk_pattern','bulk_cutting','warehouse_preshrink') AND route_version>0 AND route_version IS NOT NULL)
  OR (node_key IN ('development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation','development_patch','development_patch_tail_check') AND route_version>1));
ALTER TABLE digital_development_upload_purposes DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(
  (purpose='面料报告' AND report_order_id IS NOT NULL AND report_instruction_version>0
   AND report_instruction_version IS NOT NULL AND report_source_version>0 AND report_source_version IS NOT NULL
   AND report_source_round>0 AND report_source_round IS NOT NULL AND report_material_id IS NOT NULL)
  OR (purpose IN ('纸样成果','车板成果','尾查照片','补做成果') AND report_order_id IS NULL
   AND report_instruction_version IS NULL AND report_source_version IS NULL AND report_source_round IS NULL AND report_material_id IS NULL));
ALTER TABLE digital_development_route_facts DROP CONSTRAINT digital_development_route_facts_kind_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN ('车板完成','尾查通过','最终设计确认','尾查退回','补做完成'));

CREATE TABLE digital_development_patch_issues (
 issue_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 tail_task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),
 tail_fact_id uuid NOT NULL UNIQUE REFERENCES digital_development_route_facts(fact_id),
 round_number integer NOT NULL CHECK(round_number>0),
 document_version integer NOT NULL CHECK(document_version>0),
 native_order_id uuid NOT NULL REFERENCES pattern_room_orders(order_id),
 previous_native_round_id uuid NOT NULL,
 FOREIGN KEY(previous_native_round_id,native_order_id) REFERENCES pattern_room_rounds(round_id,order_id),
 UNIQUE(issue_id,native_order_id)
);
CREATE TABLE digital_development_patch_decisions (
 issue_id uuid PRIMARY KEY,
 native_order_id uuid NOT NULL,
 native_round_id uuid NOT NULL UNIQUE,
 decision text NOT NULL CHECK(decision IN ('patch','new_round')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 2000),
 decided_by uuid NOT NULL REFERENCES app_users(id),
 decided_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(issue_id,native_order_id) REFERENCES digital_development_patch_issues(issue_id,native_order_id),
 FOREIGN KEY(native_round_id,native_order_id) REFERENCES pattern_room_rounds(round_id,order_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE digital_development_patch_tasks (
 issue_id uuid NOT NULL REFERENCES digital_development_patch_decisions(issue_id),
 purpose text NOT NULL CHECK(purpose IN ('work','tail','confirmation')),
 task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),
 PRIMARY KEY(issue_id,purpose)
);
CREATE TRIGGER immutable_patch_issues BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_patch_issues
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER immutable_patch_decisions BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_patch_decisions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER immutable_patch_tasks BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_patch_tasks
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_patch_issues,digital_development_patch_decisions,digital_development_patch_tasks FROM PUBLIC;
