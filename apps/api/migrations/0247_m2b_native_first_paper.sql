-- First technical artifact versions only. No historical or identity writes.
ALTER TABLE attachments DROP CONSTRAINT attachments_mime_type_check,
 ADD CONSTRAINT attachments_mime_type_check CHECK(mime_type IN ('image/jpeg','image/png','image/webp','application/pdf','application/octet-stream'));
ALTER TABLE digital_development_execution_facts DROP CONSTRAINT digital_development_execution_facts_kind_check,
 ADD CONSTRAINT digital_development_execution_facts_kind_check CHECK(kind IN ('核配通过','纸样完成'));
CREATE TABLE digital_development_upload_purposes (
 attachment_id uuid PRIMARY KEY REFERENCES attachments(attachment_id) ON DELETE CASCADE,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 purpose text NOT NULL CHECK(purpose='纸样成果'),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER digital_m2b_plot_purpose_no_update BEFORE UPDATE ON digital_development_upload_purposes
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TABLE digital_development_artifact_heads (
 artifact_set_id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number=1),scope_ref text NOT NULL CHECK(scope_ref='整款'),
 current_version integer NOT NULL CHECK(current_version>0),published_version integer CHECK(published_version>0 AND published_version<=current_version),
 UNIQUE(source_id,round_number,scope_ref),UNIQUE(artifact_set_id,source_id,round_number,scope_ref)
);
CREATE TABLE digital_development_artifact_versions (
 artifact_set_id uuid NOT NULL REFERENCES digital_development_artifact_heads(artifact_set_id),version integer NOT NULL CHECK(version>0),
 source_id uuid NOT NULL,round_number integer NOT NULL,scope_ref text NOT NULL,
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),status text NOT NULL CHECK(status IN ('draft','published')),
 document_version integer NOT NULL CHECK(document_version>0),document_fingerprint char(64) NOT NULL,
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object'),created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL,recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(artifact_set_id,version),FOREIGN KEY(artifact_set_id,source_id,round_number,scope_ref)
 REFERENCES digital_development_artifact_heads(artifact_set_id,source_id,round_number,scope_ref)
);
ALTER TABLE digital_development_artifact_heads ADD CONSTRAINT development_artifact_current_version
 FOREIGN KEY(artifact_set_id,current_version) REFERENCES digital_development_artifact_versions(artifact_set_id,version) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE digital_development_artifact_heads ADD CONSTRAINT development_artifact_published_version
 FOREIGN KEY(artifact_set_id,published_version) REFERENCES digital_development_artifact_versions(artifact_set_id,version) DEFERRABLE INITIALLY DEFERRED;
CREATE TRIGGER digital_artifact_version_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_artifact_versions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_artifact_heads_no_delete BEFORE DELETE OR TRUNCATE ON digital_development_artifact_heads
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_development_upload_purposes,digital_development_artifact_heads,digital_development_artifact_versions FROM PUBLIC;
