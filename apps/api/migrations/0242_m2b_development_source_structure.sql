-- First-development source and original board linkage only. All new
-- relations are empty. No Release business rows, roles, grants or ledger.
CREATE TABLE digital_production_sources (
 source_id uuid PRIMARY KEY, created_by uuid NOT NULL REFERENCES app_users(id),
 development_type text NOT NULL CHECK(development_type IN ('头版','开发板')),
 design_style_no text CHECK(length(btrim(design_style_no)) BETWEEN 1 AND 100),
 temporary_style_no text, customer_code text REFERENCES digital_production_customers(code),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 draft_reserved boolean NOT NULL DEFAULT true,
 workbench_generated_number boolean NOT NULL DEFAULT true,
 workbench_numbering_deferred boolean NOT NULL DEFAULT true,
 order_time_managed boolean NOT NULL DEFAULT false,
 CONSTRAINT digital_source_is_first_deferred_development
   CHECK(draft_reserved AND workbench_generated_number AND workbench_numbering_deferred)
);
CREATE INDEX digital_production_sources_creator_idx ON digital_production_sources(created_by,created_at DESC,source_id);

CREATE TABLE digital_production_commands (
 actor_id uuid NOT NULL REFERENCES app_users(id), command text NOT NULL, key text NOT NULL,
 payload_hash text NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(actor_id,command,key)
);
CREATE TRIGGER digital_production_commands_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_production_commands
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_design_code_registry (
 code_key text PRIMARY KEY CHECK(length(code_key) BETWEEN 1 AND 100),
 source_id uuid NOT NULL UNIQUE REFERENCES digital_production_sources(source_id),
 code text NOT NULL CHECK(length(btrim(code)) BETWEEN 1 AND 100),
 created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 workbench_generated_number boolean NOT NULL DEFAULT true,
 UNIQUE(code_key,source_id),
 CHECK(workbench_generated_number),
 CHECK(code_key=translate(btrim(code),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))
);
CREATE TRIGGER digital_design_code_registry_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_design_code_registry
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_order_number_claims (
 code_key text PRIMARY KEY,
 source_id uuid NOT NULL UNIQUE REFERENCES digital_production_sources(source_id),
 FOREIGN KEY(code_key,source_id) REFERENCES digital_design_code_registry(code_key,source_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TRIGGER digital_order_number_claim_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_order_number_claims
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- Only source tasks exist here. No empty formal-order table pretending to be
-- an order identity. The unused column cannot point anywhere in this scope.
CREATE TABLE digital_production_task_access (
 task_id uuid PRIMARY KEY, production_order_id uuid CHECK(production_order_id IS NULL),
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 task_kind text NOT NULL CHECK(task_kind IN ('development_materials','development_pattern','development_cutting')),
 required_role text NOT NULL REFERENCES business_roles(role_code),
 assignee_id uuid REFERENCES app_users(id), created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(task_id,task_kind),
 CHECK((task_kind='development_materials' AND required_role='development_clerk') OR
       (task_kind IN ('development_pattern','development_cutting') AND required_role='pattern_room_worker'))
);
CREATE INDEX digital_task_source_access_idx ON digital_production_task_access(source_id,assignee_id);
CREATE FUNCTION digital_task_access_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR (to_jsonb(OLD)-'assignee_id') IS DISTINCT FROM (to_jsonb(NEW)-'assignee_id') THEN
   RAISE EXCEPTION 'task identity is immutable' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER digital_task_access_identity BEFORE UPDATE OR DELETE ON digital_production_task_access
 FOR EACH ROW EXECUTE FUNCTION digital_task_access_identity_guard();

CREATE TABLE digital_production_tasks (
 task_id uuid PRIMARY KEY REFERENCES digital_production_task_access(task_id),
 node_key text NOT NULL, FOREIGN KEY(task_id,node_key) REFERENCES digital_production_task_access(task_id,task_kind),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready','blocked','completed','cancelled')),
 route_version integer NOT NULL CHECK(route_version=1), occurrence integer NOT NULL CHECK(occurrence=1),
 route_instance_id uuid NOT NULL,
 entered_at timestamptz, entered_quality text NOT NULL DEFAULT '缺失' CHECK(entered_quality IN ('现场登记','补报未核实','已核实','缺失')),
 completed_at timestamptz, completed_quality text NOT NULL DEFAULT '缺失' CHECK(completed_quality IN ('现场登记','补报未核实','已核实','缺失')),
 terminal_recorded_at timestamptz, blocked_reason text,
 baseline_clock_id uuid CHECK(baseline_clock_id IS NULL),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(completed_at IS NULL OR entered_at IS NULL OR completed_at>=entered_at),
 UNIQUE(route_instance_id,node_key,occurrence)
);

CREATE TABLE digital_development_documents (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 version integer NOT NULL CHECK(version>0), status text NOT NULL CHECK(status IN ('draft','published')),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'), published_at timestamptz,
 task_id uuid REFERENCES digital_production_tasks(task_id),
 updated_by uuid NOT NULL REFERENCES app_users(id), updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((status='published')=(published_at IS NOT NULL)), CHECK((status='published')=(task_id IS NOT NULL))
);
CREATE FUNCTION guard_digital_development_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status='published' OR TG_OP='DELETE' OR NEW.source_id IS DISTINCT FROM OLD.source_id THEN
  RAISE EXCEPTION 'development document provenance is immutable' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER digital_development_publication_immutable BEFORE UPDATE OR DELETE ON digital_development_documents
 FOR EACH ROW EXECUTE FUNCTION guard_digital_development_publication();
CREATE TRIGGER digital_development_no_truncate BEFORE TRUNCATE ON digital_development_documents
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_development_attachment_bindings (
 attachment_id uuid PRIMARY KEY REFERENCES attachments(attachment_id),
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 bound_by uuid NOT NULL REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER digital_development_attachment_history BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_attachment_bindings
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_development_first_publications (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object')
);
CREATE TRIGGER digital_development_first_publication_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_first_publications
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE VIEW digital_development_source_lifecycle AS
 SELECT s.source_id,p.event_id AS first_event_id,p.business_time AS first_business_time,
   p.source_id IS NULL AND s.draft_reserved AS is_draft
 FROM digital_production_sources s LEFT JOIN digital_development_first_publications p USING(source_id);

CREATE TABLE digital_development_pattern_links (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 order_id uuid NOT NULL UNIQUE REFERENCES pattern_room_orders(order_id),
 linked_by uuid NOT NULL REFERENCES app_users(id), linked_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER digital_development_pattern_link_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_pattern_links
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE FUNCTION guard_digital_source_number_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.design_style_no IS NULL AND NEW.customer_code IS NULL THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'first development source must start unnumbered' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND OLD.design_style_no IS NULL AND NEW.design_style_no IS NOT NULL AND OLD.customer_code IS NULL
    AND (to_jsonb(OLD)-ARRAY['design_style_no','customer_code'])=(to_jsonb(NEW)-ARRAY['design_style_no','customer_code'])
    AND EXISTS(SELECT 1 FROM digital_design_code_registry r JOIN digital_order_number_claims c USING(code_key,source_id)
       WHERE r.source_id=OLD.source_id AND r.code=NEW.design_style_no AND r.created_by=OLD.created_by)
    AND EXISTS(SELECT 1 FROM digital_development_source_lifecycle l WHERE l.source_id=OLD.source_id AND l.is_draft)
    AND EXISTS(SELECT 1 FROM digital_development_documents d WHERE d.source_id=OLD.source_id AND d.status='draft'
       AND nullif(d.document#>>'{customerOrderDraft,order,customerCode}','') IS NOT DISTINCT FROM NEW.customer_code
       AND d.document#>>'{customerOrderDraft,order,designStyleNo}'='') THEN
  RETURN NEW;
 END IF;
 RAISE EXCEPTION 'production identity is immutable' USING ERRCODE='55000';
END $$;
CREATE TRIGGER digital_source_identity_guard BEFORE INSERT OR UPDATE OR DELETE ON digital_production_sources
 FOR EACH ROW EXECUTE FUNCTION guard_digital_source_number_binding();

-- Commit a number only together with same-source first publication, original
-- clerk task and board link. Non-sample branches have no admission here.
CREATE FUNCTION require_deferred_number_first_publication() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_key uuid;
BEGIN
 source_key:=NEW.source_id;
 IF NOT EXISTS (
  SELECT 1 FROM digital_production_sources s JOIN digital_development_documents d USING(source_id)
  JOIN digital_development_first_publications p USING(source_id)
  JOIN audit_events e ON e.id=p.event_id
  JOIN digital_development_pattern_links link USING(source_id)
  JOIN digital_production_task_access a ON a.task_id=d.task_id AND a.source_id=s.source_id AND a.task_kind='development_materials'
  WHERE s.source_id=source_key AND s.design_style_no IS NOT NULL AND d.status='published'
    AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text
    AND e.after_state->>'createdBy'=s.created_by::text
    AND e.after_state->>'workflowScope'='development_through_paper_v1'
    AND e.after_state->'businessTime'=p.business_time
    AND d.document#>>'{customerOrderDraft,order,designStyleNo}'=s.design_style_no
    AND nullif(d.document#>>'{customerOrderDraft,order,customerCode}','') IS NOT DISTINCT FROM s.customer_code
 ) THEN RAISE EXCEPTION 'deferred first number and original board must commit with native publication' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER digital_deferred_number_first_publication
 AFTER UPDATE ON digital_production_sources DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION require_deferred_number_first_publication();
CREATE CONSTRAINT TRIGGER digital_first_publication_complete
 AFTER INSERT ON digital_development_first_publications DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION require_deferred_number_first_publication();
CREATE CONSTRAINT TRIGGER digital_board_link_requires_first_publication
 AFTER INSERT ON digital_development_pattern_links DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION require_deferred_number_first_publication();
CREATE CONSTRAINT TRIGGER digital_published_document_requires_first_publication
 AFTER INSERT OR UPDATE ON digital_development_documents DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW WHEN (NEW.status='published') EXECUTE FUNCTION require_deferred_number_first_publication();
