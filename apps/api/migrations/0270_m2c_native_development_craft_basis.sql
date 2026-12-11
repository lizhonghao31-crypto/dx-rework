-- Source-only, append-only craft provenance. Existing quote, task and
-- development publications still own their original identities. No seed,
-- data copy, change to historical migration or change to admission.
-- Keep the original role pairs and use the same lifecycle task table.
ALTER TABLE digital_production_task_access DROP CONSTRAINT digital_production_task_access_check,
 ADD CONSTRAINT digital_production_task_access_check CHECK(
  (task_kind IN ('development_materials','development_craft_clerk_receipt') AND required_role='development_clerk') OR
  (task_kind IN ('development_pattern','development_cutting','development_size_review','development_sewing','bulk_pattern','development_patch',
    'development_printing','development_embroidery') AND required_role='pattern_room_worker') OR
  (task_kind IN ('development_tail_check','development_patch_tail_check') AND required_role='pattern_room_tail_inspector') OR
  (task_kind IN ('development_confirmation','development_craft_confirmation') AND required_role='sample_designer') OR
  (task_kind='bulk_cutting' AND required_role='cutting_worker') OR
  (task_kind='warehouse_preshrink' AND required_role='warehouse_receiver'));
ALTER TABLE digital_production_tasks DROP CONSTRAINT digital_production_tasks_route_version_check,
 ADD CONSTRAINT digital_production_tasks_route_version_check CHECK(
  route_version=1 OR (node_key IN ('bulk_pattern','bulk_cutting','warehouse_preshrink') AND route_version>0 AND route_version IS NOT NULL)
  OR (node_key IN ('development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation',
      'development_patch','development_patch_tail_check','development_printing','development_embroidery','development_craft_confirmation',
      'development_craft_clerk_receipt') AND route_version>1));
ALTER TABLE digital_development_upload_purposes DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(
  (purpose='面料报告' AND report_order_id IS NOT NULL AND report_instruction_version>0
   AND report_instruction_version IS NOT NULL AND report_source_version>0 AND report_source_version IS NOT NULL
   AND report_source_round>0 AND report_source_round IS NOT NULL AND report_material_id IS NOT NULL)
  OR (purpose IN ('纸样成果','车板成果','尾查照片','补做成果','工艺回样照片') AND report_order_id IS NULL
   AND report_instruction_version IS NULL AND report_source_version IS NULL AND report_source_round IS NULL AND report_material_id IS NULL));
ALTER TABLE digital_development_route_facts DROP CONSTRAINT digital_development_route_facts_kind_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN ('车板完成','尾查通过','最终设计确认','尾查退回','补做完成',
  '工艺完成','工艺转交文员','工艺文员实收','工艺接收前退回'));

CREATE TABLE digital_development_craft_steps (
 step_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_development_first_publications(source_id),
 round_number integer NOT NULL CHECK(round_number>0),
 document_version integer NOT NULL CHECK(document_version>0),
 position integer NOT NULL CHECK(position>0),
 step_key text NOT NULL CHECK(length(step_key) BETWEEN 1 AND 100),
 kind text NOT NULL CHECK(kind IN ('printing','embroidery','special','external_wash')),
 basis jsonb NOT NULL CHECK(jsonb_typeof(basis)='object'),
 quote_id uuid REFERENCES digital_quotation_documents(quote_id),
 quote_row_id uuid,
 CHECK((quote_id IS NULL)=(quote_row_id IS NULL)),
 CHECK((kind='external_wash')=(quote_id IS NULL)),
 CHECK(kind<>'external_wash' OR step_key='外洗'),
 UNIQUE(source_id,round_number,step_key),
 UNIQUE(source_id,round_number,position)
);

-- Original work and each independent redo use the same original step,
-- with a different task (not a reset of the old task or receipt).
CREATE TABLE digital_development_craft_attempts (
 attempt_id uuid PRIMARY KEY,
 step_id uuid NOT NULL REFERENCES digital_development_craft_steps(step_id),
 attempt_no integer NOT NULL CHECK(attempt_no>=0),
 work_task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),
 previous_sample_id uuid UNIQUE REFERENCES digital_development_route_facts(fact_id),
 price_choice text NOT NULL CHECK(price_choice IN ('initial','keep','requote')),
 original_decision_id uuid,
 restored_at timestamptz,
 settled_receipt_id uuid UNIQUE REFERENCES digital_development_route_facts(fact_id),
 ended_at timestamptz,
 UNIQUE(step_id,attempt_no),
 UNIQUE(attempt_id,step_id),
 CHECK((attempt_no=0)=(price_choice='initial')),
 CHECK((attempt_no=0)=(original_decision_id IS NULL)),
 CHECK((attempt_no=0)=(previous_sample_id IS NULL)),
 CHECK(restored_at IS NULL OR price_choice='requote'),
 CHECK(settled_receipt_id IS NULL OR ended_at IS NOT NULL)
);
CREATE UNIQUE INDEX digital_development_one_active_craft_attempt ON digital_development_craft_attempts(step_id) WHERE ended_at IS NULL;

CREATE TABLE digital_development_craft_quote_revisions (
 step_id uuid NOT NULL REFERENCES digital_development_craft_steps(step_id),
 revision integer NOT NULL CHECK(revision>0),
 attempt_id uuid NOT NULL,
 basis_hash text NOT NULL CHECK(basis_hash ~ '^[0-9a-f]{64}$'),
 quoted_by uuid NOT NULL REFERENCES app_users(id),
 submitted_to uuid REFERENCES app_users(id),
 unit_price numeric(16,6) CHECK(unit_price>=0),
 supplier_id uuid,
 supplier_version integer CHECK(supplier_version>0),
 recorded_at timestamptz NOT NULL,
 FOREIGN KEY(attempt_id,step_id) REFERENCES digital_development_craft_attempts(attempt_id,step_id),
 CHECK((supplier_id IS NULL)=(supplier_version IS NULL)),
 CHECK(submitted_to IS NULL OR unit_price IS NOT NULL),
 PRIMARY KEY(step_id,revision)
);

CREATE TABLE digital_development_craft_quote_decisions (
 decision_id uuid PRIMARY KEY,
 step_id uuid NOT NULL,
 revision integer NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approved','returned')),
 decided_by uuid NOT NULL REFERENCES app_users(id),
 decision_authority text NOT NULL CHECK(decision_authority IN ('wu_yunfeng','root_superuser')),
 decided_at timestamptz NOT NULL,
 UNIQUE(step_id,revision),
 UNIQUE(decision_id,step_id),
 FOREIGN KEY(step_id,revision) REFERENCES digital_development_craft_quote_revisions(step_id,revision)
);
ALTER TABLE digital_development_craft_attempts
 ADD FOREIGN KEY(original_decision_id,step_id) REFERENCES digital_development_craft_quote_decisions(decision_id,step_id);

CREATE FUNCTION guard_native_development_craft_basis() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='digital_development_craft_steps' THEN
  IF NOT EXISTS(
    SELECT 1 FROM digital_development_documents original WHERE NEW.round_number=1
      AND original.source_id=NEW.source_id AND original.version=NEW.document_version AND original.status='published'
    UNION ALL SELECT 1 FROM digital_development_rounds revision WHERE NEW.round_number>1
      AND revision.source_id=NEW.source_id AND revision.round_number=NEW.round_number AND revision.document_version=NEW.document_version
  ) OR NEW.quote_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM digital_quotation_documents q WHERE q.quote_id=NEW.quote_id AND q.source_id=NEW.source_id
     AND q.production_order_id IS NULL
     AND q.assembly->'rows'->(NEW.quote_row_id::text)->>'kind'='craft'
     AND q.assembly->'rows'->(NEW.quote_row_id::text)->>'stage'='development'
     AND q.assembly->'rows'->(NEW.quote_row_id::text)->>'sourceRef'=
      ('craft:'||CASE WHEN NEW.kind='special' THEN regexp_replace(NEW.step_key,':[0-9]+$','') ELSE NEW.step_key END)
  ) THEN RAISE EXCEPTION 'craft step has no exact published source and pricing row' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='digital_development_craft_attempts' THEN
  IF NOT EXISTS(SELECT 1 FROM digital_development_craft_steps s JOIN digital_production_task_access a
     ON a.source_id=s.source_id AND a.production_order_id IS NULL
    JOIN digital_production_tasks t ON t.task_id=a.task_id AND t.route_version=s.round_number
      AND t.route_instance_id=NEW.attempt_id
    WHERE s.step_id=NEW.step_id AND s.quote_id IS NOT NULL AND t.task_id=NEW.work_task_id
      AND t.node_key=CASE s.kind WHEN 'embroidery' THEN 'development_embroidery'
        ELSE 'development_printing' END)
   THEN RAISE EXCEPTION 'craft attempt is not the original same-source work task' USING ERRCODE='23514'; END IF;
  IF NEW.original_decision_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM digital_development_craft_quote_decisions d
    WHERE d.decision_id=NEW.original_decision_id AND d.step_id=NEW.step_id AND d.decision='approved')
   THEN RAISE EXCEPTION 'craft attempt must retain an approved decision for its exact step' USING ERRCODE='23514'; END IF;
  IF NEW.previous_sample_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM digital_development_route_facts f
     JOIN digital_development_craft_attempts prior ON prior.work_task_id=f.task_id AND prior.step_id=NEW.step_id
     JOIN digital_development_craft_steps s ON s.step_id=prior.step_id AND s.source_id=f.source_id AND s.round_number=f.route_version
     WHERE f.fact_id=NEW.previous_sample_id AND f.kind='工艺完成' AND f.payload->>'stepId'=s.step_id::text
       AND f.payload->>'reworkId'=prior.attempt_id::text AND f.payload->>'approvalId'=NEW.original_decision_id::text)
   THEN RAISE EXCEPTION 'craft attempt must point to the original sample and applied decision' USING ERRCODE='23514'; END IF;
  IF NEW.settled_receipt_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM digital_development_route_facts r
     JOIN digital_development_craft_steps s ON s.step_id=NEW.step_id AND s.source_id=r.source_id AND s.round_number=r.route_version
     WHERE r.fact_id=NEW.settled_receipt_id AND r.kind='工艺文员实收' AND r.payload->>'stepId'=s.step_id::text
       AND r.payload->>'reworkId'=NEW.attempt_id::text)
   THEN RAISE EXCEPTION 'craft receipt belongs to a different operation' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND (
    (to_jsonb(OLD)-ARRAY['restored_at','ended_at','settled_receipt_id']) IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['restored_at','ended_at','settled_receipt_id'])
     OR OLD.ended_at IS NOT NULL OR OLD.restored_at IS NOT NULL AND NEW.restored_at IS DISTINCT FROM OLD.restored_at
   ) THEN RAISE EXCEPTION 'craft attempt provenance is immutable' USING ERRCODE='55000'; END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM digital_development_craft_quote_revisions q
   WHERE q.step_id=NEW.step_id AND q.revision=NEW.revision AND q.submitted_to IS NOT NULL
     AND (NEW.decision_authority='root_superuser' AND access_is_root_actor(NEW.decided_by)
       OR NEW.decision_authority='wu_yunfeng' AND (q.submitted_to=NEW.decided_by OR access_is_root_actor(q.submitted_to)))) THEN
   RAISE EXCEPTION 'craft price decision must address the submitted revision and recipient' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER native_development_craft_step_identity BEFORE INSERT ON digital_development_craft_steps
 FOR EACH ROW EXECUTE FUNCTION guard_native_development_craft_basis();
CREATE TRIGGER native_development_craft_attempt_identity BEFORE INSERT OR UPDATE ON digital_development_craft_attempts
 FOR EACH ROW EXECUTE FUNCTION guard_native_development_craft_basis();
CREATE TRIGGER native_development_craft_decision_identity BEFORE INSERT ON digital_development_craft_quote_decisions
 FOR EACH ROW EXECUTE FUNCTION guard_native_development_craft_basis();

CREATE TRIGGER immutable_native_craft_step BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_craft_steps
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER retained_native_craft_attempt BEFORE DELETE OR TRUNCATE ON digital_development_craft_attempts
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER immutable_native_craft_quote_revision BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_craft_quote_revisions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER immutable_native_craft_quote_decision BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_craft_quote_decisions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_craft_steps,digital_development_craft_attempts,
 digital_development_craft_quote_revisions,digital_development_craft_quote_decisions FROM PUBLIC;

CREATE TABLE digital_development_craft_task_positions (
 task_id uuid PRIMARY KEY REFERENCES digital_production_tasks(task_id),
 attempt_id uuid NOT NULL REFERENCES digital_development_craft_attempts(attempt_id),
 phase text NOT NULL CHECK(phase IN ('work','confirmation','receipt')),
 UNIQUE(attempt_id,phase)
);
CREATE FUNCTION guard_native_craft_task_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM digital_development_craft_attempts w JOIN digital_development_craft_steps s USING(step_id)
    JOIN digital_production_tasks t ON t.task_id=NEW.task_id AND t.route_instance_id=w.attempt_id AND t.route_version=s.round_number
    JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=s.source_id AND a.production_order_id IS NULL AND a.task_kind=t.node_key
    WHERE w.attempt_id=NEW.attempt_id AND (
     NEW.phase='work' AND t.task_id=w.work_task_id
     OR NEW.phase='confirmation' AND t.node_key='development_craft_confirmation'
     OR NEW.phase='receipt' AND t.node_key='development_craft_clerk_receipt'
    )) THEN RAISE EXCEPTION 'craft position has no matching phase and source-task' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER native_development_craft_position_identity BEFORE INSERT ON digital_development_craft_task_positions
 FOR EACH ROW EXECUTE FUNCTION guard_native_craft_task_position();
CREATE TRIGGER immutable_native_craft_position BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_craft_task_positions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_craft_task_positions FROM PUBLIC;

CREATE FUNCTION guard_native_craft_route_fact() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind IN ('工艺完成','工艺转交文员','工艺文员实收','工艺接收前退回') AND NOT EXISTS(
   SELECT 1 FROM digital_development_craft_task_positions p
   JOIN digital_development_craft_attempts w USING(attempt_id) JOIN digital_development_craft_steps s USING(step_id)
   WHERE p.task_id=NEW.task_id AND s.source_id=NEW.source_id AND s.round_number=NEW.route_version
    AND NEW.payload->>'stepId'=s.step_id::text AND NEW.payload->>'reworkId'=w.attempt_id::text
    AND CASE WHEN NEW.kind='工艺完成' THEN p.phase='work' AND EXISTS(
     SELECT 1 FROM digital_development_craft_quote_decisions d JOIN digital_development_craft_quote_revisions q USING(step_id,revision)
     WHERE d.step_id=s.step_id AND d.decision_id::text=NEW.payload->>'approvalId' AND d.decision='approved'
      AND (CASE WHEN w.price_choice='initial' OR w.price_choice='requote' AND w.restored_at IS NULL
       THEN q.attempt_id=w.attempt_id ELSE d.decision_id=w.original_decision_id END)
     ) ELSE p.phase='receipt' AND EXISTS(
      SELECT 1 FROM digital_development_route_facts actual
      WHERE actual.task_id=w.work_task_id AND actual.source_id=s.source_id AND actual.route_version=s.round_number
       AND actual.kind='工艺完成' AND actual.fact_id::text=NEW.payload->>'sampleFactId')
      AND (CASE WHEN NEW.kind='工艺转交文员' THEN EXISTS(
       SELECT 1 FROM digital_development_craft_task_positions review JOIN digital_production_tasks t USING(task_id)
       WHERE review.attempt_id=w.attempt_id AND review.phase='confirmation'
        AND review.task_id::text=NEW.payload->>'reviewTaskId' AND t.state='completed')
       ELSE EXISTS(SELECT 1 FROM digital_development_route_facts h
       WHERE h.task_id=NEW.task_id AND h.source_id=s.source_id AND h.route_version=s.round_number AND h.kind='工艺转交文员'
        AND h.fact_id::text=NEW.payload->>'handoverFactId' AND h.payload->>'sampleFactId'=NEW.payload->>'sampleFactId') END)
     END
  ) THEN RAISE EXCEPTION 'craft fact lacks exact source, work, price or sample' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER native_development_craft_route_fact_identity BEFORE INSERT ON digital_development_route_facts
 FOR EACH ROW EXECUTE FUNCTION guard_native_craft_route_fact();
CREATE UNIQUE INDEX native_development_one_craft_handoff_outcome ON digital_development_route_facts(task_id)
 WHERE kind IN ('工艺文员实收','工艺接收前退回');

CREATE OR REPLACE FUNCTION guard_native_development_board_round() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='digital_production_tasks' THEN
  IF NEW.route_version>1 AND NEW.node_key IN ('development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation')
    AND NOT EXISTS(SELECT 1 FROM digital_development_rounds r JOIN digital_production_task_access a ON a.source_id=r.source_id
      WHERE r.route_id=NEW.route_instance_id AND r.round_number=NEW.route_version AND a.task_id=NEW.task_id
        AND a.task_kind=NEW.node_key AND a.production_order_id IS NULL) THEN
   RAISE EXCEPTION 'development task lacks exact board round' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='digital_development_artifact_heads' THEN
  IF NEW.round_number>1 AND NOT EXISTS(SELECT 1 FROM digital_development_rounds r WHERE r.source_id=NEW.source_id AND r.round_number=NEW.round_number) THEN
   RAISE EXCEPTION 'paper artifact lacks exact board round' USING ERRCODE='23514';
  END IF;
 ELSIF NEW.kind NOT IN ('工艺完成','工艺转交文员','工艺文员实收','工艺接收前退回') AND NEW.route_version>1 AND NOT EXISTS(SELECT 1 FROM digital_development_rounds r
     JOIN digital_production_task_access a ON a.source_id=r.source_id
     JOIN digital_production_tasks t ON t.task_id=a.task_id AND t.route_instance_id=r.route_id
     WHERE r.source_id=NEW.source_id AND r.round_number=NEW.route_version
       AND t.route_version=NEW.route_version AND a.task_id=NEW.task_id) THEN
  RAISE EXCEPTION 'board event lacks exact source task and round' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
