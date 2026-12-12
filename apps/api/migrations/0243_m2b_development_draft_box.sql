-- Source-only approval and discard facts for the original first-development
-- draft box. Empty structures only. No backfill, actors, grants or approvals.
CREATE UNIQUE INDEX digital_first_development_source_owner
 ON digital_production_sources(source_id,created_by);

ALTER TABLE digital_production_customers ADD COLUMN default_merchandiser_id uuid REFERENCES app_users(id);

CREATE TABLE digital_order_time_requests (
 request_id uuid PRIMARY KEY,
 source_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('needs_designer','pending','returned','withdrawn')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 requested_by uuid NOT NULL REFERENCES app_users(id),
 designer_id uuid NOT NULL REFERENCES app_users(id),
 operation_json jsonb NOT NULL CHECK(jsonb_typeof(operation_json)='object'),
 company_snapshot jsonb NOT NULL CHECK(jsonb_typeof(company_snapshot)='object'),
 submitted_versions jsonb NOT NULL CHECK(jsonb_typeof(submitted_versions)='object'),
 submitted_fingerprint char(64) NOT NULL CHECK(submitted_fingerprint ~ '^[0-9a-f]{64}$'),
 reason text NOT NULL, return_reason text,
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(source_id,designer_id) REFERENCES digital_production_sources(source_id,created_by),
 CHECK((operation_json->>'kind'='development_publish' AND operation_json->>'sourceId'=source_id::text) IS TRUE)
);
CREATE INDEX digital_order_time_pending_source
 ON digital_order_time_requests(source_id,state,created_at DESC);
CREATE UNIQUE INDEX digital_order_time_one_open_source
 ON digital_order_time_requests(source_id) WHERE state IN ('needs_designer','pending');

CREATE TABLE digital_development_draft_discards (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 draft_version integer NOT NULL CHECK(draft_version>=0),
 audit_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 discarded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER digital_development_draft_discard_immutable
 BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_draft_discards
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- Preserve native 0323 bucket, approval token and discard eligibility as separate
-- facts. First-scope sources allow only this tombstone; no whole-order deletion.
CREATE FUNCTION digital_development_draft_box_snapshot(target uuid)
RETURNS TABLE(owner_id uuid,draft_version integer,updated_at timestamptz,in_followup boolean,
 approval_state text,approval_id uuid,approval_version integer,return_reason text,can_discard boolean)
LANGUAGE sql STABLE AS $$
 SELECT s.created_by,coalesce(d.version,0),
  CASE WHEN bucket.followup THEN coalesce(busy.updated_at,latest.updated_at) ELSE coalesce(d.updated_at,s.created_at) END,
  bucket.followup,coalesce(busy.state,CASE WHEN bucket.followup THEN latest.state END),
  CASE WHEN bucket.followup THEN latest.request_id END,
  CASE WHEN bucket.followup THEN latest.version END,
  CASE WHEN bucket.followup AND busy.request_id IS NULL THEN latest.return_reason END,
  busy.request_id IS NULL
 FROM digital_production_sources s JOIN digital_development_source_lifecycle l USING(source_id)
 LEFT JOIN digital_development_documents d USING(source_id)
 LEFT JOIN LATERAL (
  SELECT r.request_id,r.state,r.updated_at FROM digital_order_time_requests r
  WHERE r.source_id=s.source_id AND r.state IN ('pending','needs_designer') LIMIT 1
 ) busy ON true
 LEFT JOIN LATERAL (
  SELECT r.request_id,r.state,r.version,r.updated_at,r.return_reason FROM digital_order_time_requests r
  WHERE r.source_id=s.source_id AND r.operation_json->>'kind'='development_publish'
  ORDER BY r.created_at DESC,r.request_id DESC LIMIT 1
 ) latest ON true
 CROSS JOIN LATERAL (SELECT coalesce(d.status='draft'
  AND d.document#>>'{customerOrderDraft,stage}' IS DISTINCT FROM 'preorder'
  AND latest.state IN ('pending','returned','withdrawn','needs_designer'),false) AS followup) bucket
 WHERE s.source_id=target AND l.is_draft AND s.workbench_generated_number AND s.workbench_numbering_deferred
  AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards gone WHERE gone.source_id=s.source_id)
  AND (d.source_id IS NULL OR d.status='draft' AND d.published_at IS NULL AND d.task_id IS NULL)
$$;
