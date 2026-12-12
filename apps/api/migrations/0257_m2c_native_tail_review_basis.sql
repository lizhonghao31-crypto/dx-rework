-- Release final customer comment, size review request, and adopted result.
-- Keep prior task constraints unchanged except for the new source-only paper review.
-- No backfill, recorded comment, new user grant, or imported data.
ALTER TABLE digital_production_task_access
 DROP CONSTRAINT digital_production_task_access_task_kind_check,
 DROP CONSTRAINT digital_production_task_access_check,
 ADD CONSTRAINT digital_production_task_access_task_kind_check CHECK(task_kind IN
   ('development_materials','development_pattern','development_cutting','development_size_review','development_sewing','development_tail_check','development_confirmation')),
 ADD CONSTRAINT digital_production_task_access_check CHECK(
   (task_kind='development_materials' AND required_role='development_clerk') OR
   (task_kind IN ('development_pattern','development_cutting','development_size_review','development_sewing') AND required_role='pattern_room_worker') OR
   (task_kind='development_tail_check' AND required_role='pattern_room_tail_inspector') OR
   (task_kind='development_confirmation' AND required_role='sample_designer'));
ALTER TABLE digital_development_upload_purposes
 DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(purpose IN ('纸样成果','车板成果','尾查照片'));
ALTER TABLE digital_development_route_facts
 DROP CONSTRAINT digital_development_route_facts_kind_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN ('车板完成','尾查通过'));
ALTER TABLE digital_production_tasks
 DROP CONSTRAINT digital_production_tasks_occurrence_check,
 ADD CONSTRAINT digital_production_tasks_occurrence_check CHECK(
   (node_key='development_size_review' AND occurrence>0) OR
   (node_key<>'development_size_review' AND occurrence=1));

CREATE TABLE digital_development_final_comments (
 comment_id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),scope_ref text NOT NULL CHECK(length(btrim(scope_ref)) BETWEEN 1 AND 100),
 version integer NOT NULL CHECK(version>0),is_final boolean NOT NULL,decision text NOT NULL CHECK(decision IN ('approved','changes_required') OR (NOT is_final AND decision='noted')),
 customer_code text,text_value text NOT NULL CHECK(length(btrim(text_value))>0),evidence_refs uuid[] NOT NULL,
 evidence_note text NOT NULL CHECK(length(btrim(evidence_note))>0),occurred_at timestamptz,recorded_at timestamptz NOT NULL,
 recorded_by uuid NOT NULL REFERENCES app_users(id),
 UNIQUE(source_id,round_number,scope_ref,version),UNIQUE(comment_id,source_id,round_number,scope_ref,version)
);
CREATE TABLE digital_development_size_review_requests (
 review_id uuid PRIMARY KEY,task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),
 source_id uuid NOT NULL,round_number integer NOT NULL,scope_ref text NOT NULL,
 final_comment_id uuid NOT NULL UNIQUE,final_comment_version integer NOT NULL,
 requested_artifact_set_id uuid,requested_artifact_version integer,requested_at timestamptz NOT NULL,
 FOREIGN KEY(final_comment_id,source_id,round_number,scope_ref,final_comment_version)
 REFERENCES digital_development_final_comments(comment_id,source_id,round_number,scope_ref,version),
 FOREIGN KEY(requested_artifact_set_id,requested_artifact_version) REFERENCES digital_development_artifact_versions(artifact_set_id,version),
 CHECK((requested_artifact_set_id IS NULL)=(requested_artifact_version IS NULL))
);
CREATE TABLE digital_development_size_review_results (
 review_id uuid PRIMARY KEY REFERENCES digital_development_size_review_requests(review_id),
 version integer NOT NULL DEFAULT 2 CHECK(version=2),decision text NOT NULL CHECK(decision IN ('reuse','revise')),
 artifact_set_id uuid NOT NULL,artifact_version integer NOT NULL,
 note text NOT NULL CHECK(length(btrim(note))>0),reviewed_by uuid NOT NULL REFERENCES app_users(id),reviewed_at timestamptz NOT NULL,
 FOREIGN KEY(artifact_set_id,artifact_version) REFERENCES digital_development_artifact_versions(artifact_set_id,version)
);
CREATE TRIGGER digital_development_final_comments_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON digital_development_final_comments FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_development_size_review_requests_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON digital_development_size_review_requests FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_development_size_review_results_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON digital_development_size_review_results FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_final_comments,digital_development_size_review_requests,digital_development_size_review_results FROM PUBLIC;
-- Time evidence supplements the original feedback; feedback/review identities remain immutable.
CREATE TABLE digital_development_comment_times (
 evidence_id uuid PRIMARY KEY,
 comment_id uuid NOT NULL UNIQUE,
 source_id uuid NOT NULL,
 round_number integer NOT NULL,
 scope_ref text NOT NULL,
 comment_version integer NOT NULL,
 FOREIGN KEY(comment_id,source_id,round_number,scope_ref,comment_version)
  REFERENCES digital_development_final_comments(comment_id,source_id,round_number,scope_ref,version),
 precision text NOT NULL CHECK(precision IN ('instant','date')),
 occurred_at timestamptz,
 occurred_date date,
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 2000),
 recorded_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL,
 CHECK((precision='instant' AND occurred_at IS NOT NULL AND occurred_date IS NULL) OR
       (precision='date' AND occurred_date IS NOT NULL AND occurred_at IS NULL)),
 CHECK(occurred_at IS NULL OR occurred_at<=recorded_at),
 CHECK(occurred_date IS NULL OR occurred_date<=(recorded_at AT TIME ZONE 'Asia/Shanghai')::date)
);
CREATE FUNCTION guard_development_comment_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM digital_development_final_comments c WHERE c.comment_id=NEW.comment_id
   AND (c.occurred_at IS NULL OR (NEW.precision='instant' AND NEW.occurred_at=c.occurred_at))) THEN
  RAISE EXCEPTION 'known original customer occurrence cannot be overridden' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER comment_time_scope BEFORE INSERT ON digital_development_comment_times
 FOR EACH ROW EXECUTE FUNCTION guard_development_comment_time();
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON digital_development_comment_times
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON digital_development_comment_times
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_comment_times FROM PUBLIC;
